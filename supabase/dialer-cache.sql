-- Power dialer saved list (11/30/2026). Jennifer got "Unexpected token 'A'…"
-- because building the call lists live from GHL sometimes took longer than the
-- server limit (GHL's call history alone took 30–128 s that day). Now the
-- built lists are kept here: the Dialer page opens from this saved copy at
-- once, and a background job refreshes it. `calls` keeps the last 45 days of
-- call history so a refresh only reads the newest calls from GHL.
-- `building_since` is a simple lock so two refreshes never run together;
-- `last_error` leaves a trace when a refresh fails. Service role only.
create table if not exists public.dialer_cache (
  key text primary key,
  data jsonb,
  calls jsonb,
  calls_from timestamptz,   -- the saved call history is complete back to this time
  built_at timestamptz,
  building_since timestamptz,
  last_error text,
  last_error_at timestamptz
);
alter table public.dialer_cache enable row level security;
revoke all on public.dialer_cache from anon, authenticated;
insert into public.dialer_cache (key) values ('lists') on conflict (key) do nothing;
-- Added the same day (table already existed by then):
alter table public.dialer_cache add column if not exists calls_from timestamptz;
