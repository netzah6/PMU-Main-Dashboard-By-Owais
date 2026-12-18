-- Client app · "Ask for a Google review" (owner, 12/16/2026, task #94).
--
-- client_review_listing: the Google listing the ARTIST HERSELF confirmed in
-- her app ("Yes, I confirm this is my Google My Business account"). The
-- review link is built only from this row, never from the funnel's stored
-- place (that one can be a neighbour's listing).
create table if not exists public.client_review_listing (
  owner_key text primary key,
  place_id text not null,
  name text not null,
  address text,
  rating numeric,
  review_count integer,            -- her Google total when she confirmed (start of "new reviews")
  confirmed_at timestamptz not null default now(),
  confirmed_by text not null,      -- 'client' or 'team:<email>'
  current_count integer,           -- her Google total now (read once a day)
  current_rating numeric,
  current_at timestamptz
);

-- client_review_asks: one row per finished visit she asked about.
-- Text 1 goes at the tap; text 2 goes 48 h later only if the link was not opened.
create table if not exists public.client_review_asks (
  id uuid primary key default gen_random_uuid(),
  owner_key text not null,
  visit_ref text not null,         -- one-way code of the visit (same as the app's "ref")
  location_id text not null,
  contact_id text not null,
  client_name text,
  code text not null unique,       -- the link's own code: book.pmu-care.com/<slug>/<code>/review
  slug text,
  place_id text not null,
  asked_at timestamptz not null default now(),
  asked_by text not null,          -- 'client' or 'team:<email>'
  text1_status text not null default 'sending',   -- sending / sent / failed / dry_run
  text1_error text,
  text1_msg_id text,
  opened_at timestamptz,
  opens integer not null default 0,
  text2_status text,               -- null = not due yet; sent / failed / skipped_opened / skipped_no_count / dry_run
  text2_at timestamptz,
  text2_error text,
  unique (owner_key, visit_ref)
);
create index if not exists client_review_asks_text2_due
  on public.client_review_asks (asked_at) where text2_status is null and text1_status = 'sent';

-- Server only (service key). No browser reads or writes.
alter table public.client_review_listing enable row level security;
alter table public.client_review_asks enable row level security;
revoke all on public.client_review_listing from anon, authenticated;
revoke all on public.client_review_asks from anon, authenticated;

-- Master switch for the texts, OFF until the owner says so:
-- app_settings key 'client_review_ask' → {"sendEnabled": false}
insert into public.app_settings (key, value, updated_by)
values ('client_review_ask', '{"sendEnabled": false}'::jsonb, 'dana')
on conflict (key) do nothing;
