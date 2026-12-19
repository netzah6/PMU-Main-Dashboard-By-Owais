-- Task 133 (owner 12/18/2026): a studio's timeline shows every change made to
-- her account. Booking-page versions, the ads switch and pause dates already
-- have their own tables; this adds what we did not record before:
--   - who saved a booking page from the dashboard (kind 'page_edit', exact time)
--   - once a day: her AI setup, her calendars, her automations (kinds 'ai',
--     'calendar', 'automation'). A change made by hand in GHL / CloseBot is seen
--     the next day: `at_from` – `at` is the window it happened in.

-- Last seen state per studio account and kind (one row each, replaced daily).
create table if not exists public.account_snapshots (
  location_id text not null,
  kind text not null,                 -- 'ai' / 'calendar' / 'automation'
  hash text not null,
  state jsonb not null,
  taken_at timestamptz not null default now(),
  first_at timestamptz not null default now(),  -- recording of this kind started
  primary key (location_id, kind)
);

-- One row per recorded change.
create table if not exists public.account_changes (
  id bigint generated always as identity primary key,
  location_id text,
  slug text,
  kind text not null,                 -- 'page_edit' / 'ai' / 'calendar' / 'automation'
  at timestamptz not null,            -- when we saw it (exact for page_edit)
  at_from timestamptz,                -- earliest it can have happened (null = exact)
  title text not null,
  items jsonb not null default '[]',  -- [{label, from, to}]
  who text,                           -- null = not known (changed outside the dashboard)
  created_at timestamptz not null default now()
);
create index if not exists account_changes_slug_at on public.account_changes (slug, at);
create index if not exists account_changes_loc_at on public.account_changes (location_id, at);

-- Server only (service key). No browser reads or writes.
alter table public.account_snapshots enable row level security;
alter table public.account_changes enable row level security;
revoke all on public.account_snapshots from anon, authenticated;
revoke all on public.account_changes from anon, authenticated;
