-- 11/29/2026 leak fix 4: "She cancels or moves by text, reminders keep coming".
-- An hourly job (src/lib/cancel-by-text.ts, cron /api/cron/cancel-by-text)
-- reads new texts from clients with a confirmed booking in the next 14 days.
-- A model decides still_coming / cancel / move / calendar_wrong / unclear.
-- On a clear change of DAY, more than 2 hours ahead, with all her future
-- bookings on that one day, she is taken out of the "CC - Bookings
-- Appointment Confirmation + Reminders" workflow (the appointment itself is
-- never changed), the artist is told through the GHL tag
-- "client-change-request", and an Alerts-tab card (type client_change) is
-- filed. ONE stop and ONE artist text per booking (appointment id + start
-- time); an earlier "artist only" for a booking can still become a stop.
--
-- One row per hourly decision for one client (all her new texts together):
--   action none     = still coming / unclear / nothing to do (kept so each text is read once;
--                     a claim given back before anything changed in GHL is set to none with
--                     message_ids [] so her texts are read again)
--          watch    = watch mode (pilot): card only, nothing changed in GHL (never takes the
--                     booking's slot, so the switch to "act" can still act on it)
--          alert    = the artist is told, reminders stay (same day, < 2 h, bookings on 2+ days)
--          stopped  = reminders stopped + the artist told (not twice if an alert row told them)
--          repeat   = she texted again about a booking already handled
--   status claimed  = taken before acting in GHL. A run cut off mid-way leaves it claimed:
--                     the next run files a card ("check by hand") and sets it failed —
--                     never redone by itself
--          done | failed
create table if not exists public.cancel_by_text_events (
  id             bigserial primary key,
  location_id    text not null,
  contact_id     text not null,
  message_id     text not null,                 -- her first new text in this decision
  message_ids    jsonb not null default '[]',   -- every new text read in this decision (never read twice)
  texts          jsonb,                          -- her new texts (trimmed), for the review
  answer         text check (answer in ('still_coming', 'cancel', 'move', 'calendar_wrong', 'unclear')),
  same_day       boolean,
  quote          text,
  why            text,
  action         text not null check (action in ('none', 'watch', 'alert', 'stopped', 'repeat')),
  status         text not null default 'done' check (status in ('claimed', 'done', 'failed')),
  reason         text,
  appointment_id text,
  booking_start  timestamptz,
  booking_key    text,                           -- appointment id @ start (a moved booking is a new key)
  dnd            boolean,
  workflows      jsonb,                          -- leaveWorkflows result: found / removed / failed
  owner_result   text,                           -- ensureContactOwner note
  tag_result     text,                           -- client-change-request tag note
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
-- One "alert" and one "stopped" per booking, ever (the claim before acting
-- relies on this). Watch rows are not in it.
create unique index if not exists cancel_by_text_one_action
  on public.cancel_by_text_events (booking_key, action)
  where action in ('alert', 'stopped');
-- Claims left behind by a run that was cut off (read at the start of each run).
create index if not exists cancel_by_text_claimed
  on public.cancel_by_text_events (created_at)
  where status = 'claimed';
create index if not exists cancel_by_text_contact on public.cancel_by_text_events (contact_id, created_at desc);
create index if not exists cancel_by_text_created on public.cancel_by_text_events (created_at);
alter table public.cancel_by_text_events enable row level security;
-- No policies: only the service role (the cron, admin-gated routes) reads or writes.

-- The switch, OFF. When switched on it starts in "watch" mode (cards only).
-- Pilot: set "studios" to the 5 pilot location ids; null = every studio not skipped.
-- Read strictly: only a real true turns enabled / includePaused on, and a
-- studios value that is not a list of location ids runs on NO studio.
insert into public.app_settings (key, value, updated_at)
values ('cancel_by_text', '{"enabled": false, "mode": "watch", "studios": null, "includePaused": false, "startAt": null}'::jsonb, now())
on conflict (key) do nothing;

-- This feature's own skip list (location ids), next to address_check_skip
-- (the keep-out list, read too): the 2 studios whose reminders are OFF on
-- purpose (appointment reminders study 11/28). A real run refuses while this
-- row is missing.
--   ckGCT7olSu7fMmrGVNMj = Archery Brow Bar
--   2yjo9pYT9Fsaz3CQvk8J = Tonni Petty PMU Artistry
insert into public.app_settings (key, value, updated_at)
-- Owner 11/29/2026: Tonni Petty is included in everything → removed (applied without her).
values ('cancel_by_text_skip', '["ckGCT7olSu7fMmrGVNMj"]'::jsonb, now())
on conflict (key) do nothing;

-- Optional: studios with TWO CC workflows on different calendars.
-- { "<workflowId>": ["<calendarId>"] } — narrows the removal to the visit's
-- calendar. Without an entry the job leaves every CC workflow of that studio
-- (safe: it only stops when all her future bookings are one visit).
insert into public.app_settings (key, value, updated_at)
values ('cancel_by_text_cc_calendars', '{}'::jsonb, now())
on conflict (key) do nothing;
