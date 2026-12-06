-- 12/06/2026 (owner): "time reply" test. A new lead who picked a time and then
-- answers the survey's first text gets, on half of the leads, one fixed text
-- with the time she picked + her own pay link (sent by the studio's GHL
-- survey, never by the dashboard). The dashboard only flips the coin at her
-- FIRST pick (tag time-reply-new / time-reply-same), closes the 60-minute
-- window (tag time-reply-done) and reads her thread once for the comparison.
-- See src/lib/time-reply.ts. Ships OFF (app_settings "time_reply").
create table if not exists public.time_reply_people (
  contact_id     text primary key,
  location_id    text not null,
  slug           text not null,
  lead_id        bigint,                          -- her newest onebox_leads row at the pick
  phone          text,                            -- the coin's input; kept for the same-phone paid check
  arm            text not null check (arm in ('new', 'same')),
  picked_at      timestamptz not null,            -- her FIRST pick (the coin tag went on then)
  close_at       timestamptz not null,            -- picked_at + 60 min: the window ends
  closed_at      timestamptz,                     -- "time-reply-done" confirmed on her contact
  closed_by      text,                            -- window | paid | heal | pick_sms | gone
  close_tries    int not null default 0,
  read_at        timestamptz,                     -- her thread was read (once, after the window)
  first_reply_at timestamptz,                     -- her first incoming message after the pick
  in_window      boolean,                         -- that answer came before close_at
  got_new_text   boolean,                         -- a text with her ?via=reply link went out
  new_text_at    timestamptz,
  clicked_at     timestamptz,                     -- first open of the ?via=reply link
  error          text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index if not exists time_reply_people_open on public.time_reply_people (close_at) where closed_at is null;
create index if not exists time_reply_people_unread on public.time_reply_people (close_at) where read_at is null;
alter table public.time_reply_people enable row level security;
-- No policies: only the service role (the funnel's submit route, admin-gated API routes, the cron) reads or writes.

-- The switch, OFF, with no studio listed (the code also treats a missing row as off).
insert into public.app_settings (key, value, updated_at)
values ('time_reply', '{"enabled": false, "startAt": null, "studios": []}'::jsonb, now())
on conflict (key) do nothing;
