-- 11/29/2026 (owner): ONE confirmation email to the client right after she
-- books on the funnel (date, time, address, calendar buttons). No reminder
-- emails — reminders stay by text. One row per appointment: the row is
-- claimed BEFORE the email goes out, so a retry of the booking (the paid-
-- deposit safety net calls the same route) can never send it twice.
create table if not exists public.booking_confirm_emails (
  appointment_id text primary key,
  location_id    text not null,
  contact_id     text,
  slug           text not null,
  status         text not null default 'claimed',  -- claimed | sent | skipped | failed
  reason         text,                              -- why skipped / failed (no_email, email_dnd, not_found, HTTP …)
  subject        text,
  sent_at        timestamptz,
  created_at     timestamptz not null default now()
);
create index if not exists booking_confirm_emails_loc on public.booking_confirm_emails (location_id, created_at desc);
alter table public.booking_confirm_emails enable row level security;
revoke all on public.booking_confirm_emails from anon, authenticated;
-- No policies: only the service role (the booking route) reads or writes.

-- Switch (off until the owner approves the email) and the do-not-send list.
insert into public.app_settings (key, value)
values ('booking_confirm_email', '{"enabled": false}'::jsonb)
on conflict (key) do nothing;
