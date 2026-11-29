-- 11/29/2026 (owner approved the text): "your time has passed — pick a new
-- time" text, leak 3 "Missed booking, no follow-up". ONE text per person,
-- ever, the day after her picked time passed up to 3 days after, Mon–Sat
-- 10 AM–6 PM her time, to funnel leads still unpaid and not booked. 50/50 by a
-- salted phone hash ("rebook-sms-v1"): the held-back side is recorded and gets
-- nothing. Ships OFF (app_settings "rebook_sms"). See src/lib/rebook-sms.ts.
--
-- A row is enrolled "pending" once her newest time has passed; every check
-- then runs for BOTH sides at the same moment — text side → "sent", held-back
-- side → "held". Any other status is the reason she got nothing (final).
create table if not exists public.rebook_sms_people (
  contact_id    text primary key,
  location_id   text not null,
  slug          text not null,
  lead_id       bigint,                            -- her newest onebox_leads row at enrolment
  phone         text,
  phone10       text,                              -- last 10 digits: once per PERSON (a second contact of the same phone is never enrolled)
  arm           text not null check (arm in ('sms', 'hold')),
  picked_at     timestamptz not null,              -- her newest pick
  slot_at       timestamptz not null,              -- the passed time (at the decision: the one the text names)
  status        text not null default 'pending',   -- pending | sent | held | send_failed | check_failed | paused | <skip reason: paid, booked, stage, artist_text, goodbye_text, too_late, …>
  reason        text,                              -- detail of the skip / why it waits (stage name, tag, "recent_texts", …)
  due_at        timestamptz,                       -- next look (pending only)
  attempts      int not null default 0,
  decided_at    timestamptz,                       -- passed every check: the moment the text went (held-back side: would have)
  sent_at       timestamptz,
  message_id    text,                              -- GHL message id of the text
  text          text,                              -- the exact text sent
  version       text,                              -- the studio's version on Clients Master at the decision (v3, v2.3)
  ai_studio     boolean,                           -- CloseBot was on there (the AI was put back on after the text)
  ai_restore    text,                              -- ok | ok_no_shutoff_seen | artist_took_over | replied_during_restore | failed
  ai_restore_at timestamptz,
  clicked_at    timestamptz,                       -- first open of the ?via=rebook link
  error         text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists rebook_sms_people_due on public.rebook_sms_people (due_at) where status = 'pending';
create index if not exists rebook_sms_people_phone10 on public.rebook_sms_people (phone10);
create index if not exists rebook_sms_people_sent on public.rebook_sms_people (sent_at) where status = 'sent';
alter table public.rebook_sms_people enable row level security;
-- No policies: only the service role (the cron, the click route) reads or writes.

-- The switch, OFF (the code also treats a missing row as off). versions = the
-- Clients Master versions that get it (owner: start with V3 + V2.3).
insert into public.app_settings (key, value, updated_at)
values ('rebook_sms', '{"enabled": false, "startAt": null, "versions": ["v3", "v2.3"]}'::jsonb, now())
on conflict (key) do nothing;

-- This text's own skip list (location ids), on top of address_check_skip
-- (13 keep-out studios + the two the owner keeps out of every change).
-- Until the owner says otherwise: the two studios that asked for no
-- reminders, and the one whose real calendar lives outside GHL (so a booking
-- there is invisible to us). The cron refuses to send while this row is missing.
insert into public.app_settings (key, value, updated_at)
-- Owner 11/29/2026: Tonni Petty is included in everything → removed from this list.
values ('rebook_sms_skip', '["ckGCT7olSu7fMmrGVNMj", "M7lyCUCYrqaxGlMU7Kvd"]'::jsonb, now())
on conflict (key) do nothing;
