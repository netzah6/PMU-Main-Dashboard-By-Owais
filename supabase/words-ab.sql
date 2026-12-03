-- 12/03/2026 (owner): AI sales words A/B test on the slay CloseBot flow.
-- Half of NEW slay leads get "special offer / complimentary / investment" (B),
-- the other half keep today's words "promo / free / price" (A). The flow
-- splits a new chat on the phone's last digit (0-4 = B) and tags the contact
-- words-b / words-a. One row per tagged lead, filled hourly by
-- /api/cron/words-ab (read only in GHL); the Funnels tab card reads it.
-- Nothing runs until app_settings "words_ab_start" ({ "at": ISO }) is written
-- by hand at the CloseBot go-live, with "at" = the PUBLISH moment (not the
-- time the key is typed). See src/lib/words-ab.ts.
create table if not exists public.words_ab_results (
  contact_id   text primary key,                 -- GHL contact id
  location_id  text not null,                    -- GHL sub-account (slay studio)
  arm          text not null check (arm in ('a', 'b', 'both')), -- her words tag (both = the split ran twice, a split-check miss)
  phone_last   text,                             -- last digit of her phone (split check; null = no phone, left out of the numbers)
  seen_at      timestamptz not null,             -- first time the hourly read saw her tag
  entered_at   timestamptz not null,             -- when she joined: her first text after the studio's last full read, else seen_at
  offer_made   boolean not null default false,   -- carries the "offer made" tag (the AI sent the promo text)
  booked       boolean not null default false,   -- booked or confirmed within 8 days of entered_at
  paid         boolean not null default false,   -- "has been confirmed" within 8 days AND the "fanbasis buyer" tag (PR #1301 rule)
  confirmed_at timestamptz,                      -- the first "has been confirmed" text inside the 8 days
  checked_at   timestamptz not null default now(),
  final        boolean not null default false,   -- paid, or past the 8 days and read once after (or given up unread 2 days later): no more reads; counts in the main number once 8 days old
  created_at   timestamptz not null default now()
);
create index if not exists words_ab_results_open on public.words_ab_results (final, checked_at);
alter table public.words_ab_results enable row level security;
revoke all on table public.words_ab_results from anon, authenticated;
-- No policies: only the service role (the cron and the card's API route) reads or writes.
