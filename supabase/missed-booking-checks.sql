-- One row per sales appointment the daily "next call not booked" check judged
-- (src/lib/missed-booking-check.ts). status: booked | client | no_talk | ok |
-- waiting (agreed to talk on due_date) | alerted.
create table if not exists public.missed_booking_checks (
  appt_id      text primary key,
  contact_id   text not null,
  contact_name text,
  calendar     text,
  appt_start   timestamptz,
  status       text not null,
  verdict      text,
  what         text,
  quote        text,
  due_date     date,
  alerted_at   timestamptz,
  checked_at   timestamptz not null default now()
);
create index if not exists missed_booking_checks_waiting on public.missed_booking_checks (due_date) where status = 'waiting';
alter table public.missed_booking_checks enable row level security;
revoke all on public.missed_booking_checks from anon, authenticated;
