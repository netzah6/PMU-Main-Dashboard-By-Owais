-- Leads who typed their phone on a booking page but left before the email step
-- (owner 12/18/2026, Task 135: 805 of 7,118 page leads in 30 days were in GHL but
-- not in onebox_leads; 10 of them later paid in the AI chat). Kept apart from
-- onebox_leads so no existing screen, count or automation changes. Read only by
-- the Performance ad rows, and only while app_settings "partial_leads".count is on.
create table if not exists public.onebox_partial_leads (
  id bigserial primary key,
  slug text not null,
  location_id text,
  full_name text,
  phone text not null,
  answers jsonb,
  click jsonb,
  ghl_contact_id text,
  created_at timestamptz not null default now()
);
create index if not exists onebox_partial_leads_slug_created on public.onebox_partial_leads (slug, created_at);
alter table public.onebox_partial_leads enable row level security;
-- No policies: service role only (same as onebox_leads writes).
