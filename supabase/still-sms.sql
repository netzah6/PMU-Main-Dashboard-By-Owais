-- 12/05/2026 (pay-step study, idea 1 — the owner approves the exact words
-- before the switch goes on): the next-day "Still want your time?" text. ONE
-- text per person, ever, 44–72 hours after her first pick, Mon–Sat
-- 10 AM–6 PM her time, to funnel leads still unpaid, not booked and who never
-- wrote back, whose time is still at least 12 hours ahead, in V3 studios where
-- CloseBot is on.
-- 50/50 by a salted phone hash ("still-sms-v1"): the held-back side is
-- recorded and gets nothing. Ships OFF (app_settings "still_sms"). See
-- src/lib/still-sms.ts.
--
-- A row is enrolled "pending" the first time her pick is seen (her pick moment
-- is fixed then: opening any pay link re-stamps onebox_leads.picked_time_at);
-- 44 h later every check runs for BOTH sides at the same moment — text side →
-- "sent", held-back side → "held". Any other status is the reason she got
-- nothing (final).
create table if not exists public.still_sms_people (
  contact_id    text primary key,
  location_id   text not null,
  slug          text not null,
  lead_id       bigint,                            -- her newest onebox_leads row at enrolment
  phone         text,
  phone10       text,                              -- last 10 digits: once per PERSON (a second contact of the same phone is never enrolled)
  arm           text not null check (arm in ('sms', 'hold')),
  picked_at     timestamptz not null,              -- her first pick of this visit, fixed at enrolment (the window is 44–72 h after it)
  slot_at       timestamptz,                       -- her picked time (at the decision: the one the text names)
  status        text not null default 'pending',   -- pending | sent | held | send_failed | check_failed | paused | <skip reason: paid, booked, replied, not_v3, ai_hold, stage, artist_text, time_passed, too_late, …>
  reason        text,                              -- detail of the skip / why it waits (stage name, tag, "recent_texts", …)
  due_at        timestamptz,                       -- next look (pending only)
  attempts      int not null default 0,
  decided_at    timestamptz,                       -- passed every check: the moment the text went (held-back side: would have)
  sent_at       timestamptz,
  message_id    text,                              -- GHL message id of the text
  text          text,                              -- the exact text sent
  version       text,                              -- the studio's version on Clients Master at the decision (v3)
  ai_restore    text,                              -- ok | ok_no_shutoff_seen | artist_took_over | replied_during_restore | failed
  ai_restore_at timestamptz,
  clicked_at    timestamptz,                       -- first open of the ?via=still link
  error         text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists still_sms_people_due on public.still_sms_people (due_at) where status = 'pending';
create index if not exists still_sms_people_phone10 on public.still_sms_people (phone10);
create index if not exists still_sms_people_sent on public.still_sms_people (sent_at) where status = 'sent';
alter table public.still_sms_people enable row level security;
-- No policies: only the service role (the cron, the click route) reads or writes.

-- The switch, OFF (the code also treats a missing row as off). versions = the
-- Clients Master versions that get it (start: V3 only).
insert into public.app_settings (key, value, updated_at)
values ('still_sms', '{"enabled": false, "startAt": null, "versions": ["v3"]}'::jsonb, now())
on conflict (key) do nothing;

-- This text's own skip list (location ids), on top of address_check_skip
-- (the keep-out studios). Same two as the re-book text: the studios that
-- asked for no reminders / whose real calendar lives outside GHL. The cron
-- refuses to send while this row is missing.
insert into public.app_settings (key, value, updated_at)
values ('still_sms_skip', '["ckGCT7olSu7fMmrGVNMj", "M7lyCUCYrqaxGlMU7Kvd"]'::jsonb, now())
on conflict (key) do nothing;
