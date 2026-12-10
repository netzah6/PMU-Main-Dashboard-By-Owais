-- Pay-per-appointment onboarding on our own pages (owner, 12/10/2026):
-- "our own onboarding link that actually tracks how many videos our clients
-- actually watched". One personal link per GHL contact (agency account):
--   book.pmu-care.com/welcome/<contactId>/<step 1-10>
-- The page writes here through /api/welcome (service role); the dashboard
-- reads through /api/onboarding/ppa-videos. No client policies.

-- One row per client. steps = {"1": {"opened": iso, "done": iso}, ...};
-- videos = {"price": {"pct": 0-100, "at": iso}, "tracey": {...}, ...}.
-- pct is the share of the video she really PLAYED (skipping ahead does not
-- count), so 90%+ means watched.
create table if not exists public.ppa_onboarding (
  contact_id        text primary key,
  name              text,
  email             text,
  phone             text,
  is_test           boolean not null default false,
  first_seen_at     timestamptz not null default now(),
  last_seen_at      timestamptz not null default now(),
  visits            integer not null default 0,
  steps             jsonb not null default '{}'::jsonb,
  videos            jsonb not null default '{}'::jsonb,
  launch_call_at    timestamptz,          -- from the GHL Launch Call calendar
  launch_booked_at  timestamptz,          -- when we first saw it booked
  launch_checked_at timestamptz,
  reminder_sent_at  timestamptz,          -- interview reminder (text + email)
  coach_note_at     timestamptz           -- morning-of-call note to the coach
);
create index if not exists ppa_onboarding_last_seen_idx on public.ppa_onboarding (last_seen_at desc);
alter table public.ppa_onboarding enable row level security; -- service role only

-- Raw log, for checking what a page really sent.
create table if not exists public.ppa_onboarding_events (
  id         bigserial primary key,
  contact_id text not null,
  at         timestamptz not null default now(),
  kind       text not null,               -- open | done | video
  step       integer,
  video      text,
  pct        integer
);
create index if not exists ppa_onboarding_events_contact_idx on public.ppa_onboarding_events (contact_id, at desc);
alter table public.ppa_onboarding_events enable row level security; -- service role only

-- Interview follow-up ships OFF (owner approves the words first):
--   app_settings ppa_interview_followup = {"on": false}
insert into public.app_settings (key, value, updated_at)
values ('ppa_interview_followup', '{"on": false}'::jsonb, now())
on conflict (key) do nothing;

-- Our own copy of the onboarding videos (the new price video first).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('onboarding-videos', 'onboarding-videos', true, 524288000, array['video/mp4', 'image/jpeg', 'image/png'])
on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
