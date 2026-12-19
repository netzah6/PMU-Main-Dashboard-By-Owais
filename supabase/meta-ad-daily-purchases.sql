-- Facebook's own website purchase count per ad per day (Task 135b, owner yes 12/19/2026).
-- Filled by the nightly read (src/lib/ad-stats.ts); shown next to our own deposit count.
alter table public.meta_ad_daily add column if not exists purchases numeric not null default 0;
