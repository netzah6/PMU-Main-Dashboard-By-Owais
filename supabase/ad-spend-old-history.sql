-- Old ad spend history, saved ONCE from the Google Sheet (owner 12/09/2026,
-- Task 22: "save it once from the sheet before anything is switched").
--
-- Facebook gives about 37 months of spend, and nothing for ad accounts our
-- reader no longer sees (closed / replaced accounts, studios not connected).
-- The Google Sheet ("Facebook Campaign Stats", all-time tab) had all of it and
-- is going away.
--
-- 1) ad_spend_old_history: per ad account name family (public.acct_norm, the
--    same key src/lib/ad-account-status.ts acctFamily gives), ONE frozen
--    number:
--      extra = the sheet's all-time spend of our tracked campaigns on the
--              freeze day MINUS what Facebook gives up to that same day
--              (0 when the gap is under $50 or under 2%; the whole sheet
--              total when Facebook has no ad account of that family).
--    From then on  Spent (All) = Facebook's all-time spend + extra
--    (src/lib/ad-cpl.ts). Filled once by scripts/fill-ad-spend-old-history.mts.
--
-- 2) sheet_frozen_*: a plain copy of the four sheet tables as they were on the
--    freeze day, so the raw lines (every campaign of every ad account, also
--    ex-clients) stay with us after the sheet is deleted. Nothing reads them.
--
-- Service role only (row level security on, no policy).

create table if not exists public.ad_spend_old_history (
  fam text primary key,
  sheet_total numeric not null,
  fb_total numeric,
  extra numeric not null default 0,
  through date not null,
  created_at timestamptz not null default now()
);
alter table public.ad_spend_old_history enable row level security;

create table if not exists public.sheet_frozen_campaign_spent as select *, now() as frozen_at from public.campaign_spent;
create table if not exists public.sheet_frozen_cpl_7days as select *, now() as frozen_at from public.cpl_7days;
create table if not exists public.sheet_frozen_cpl_14days as select *, now() as frozen_at from public.cpl_14days;
create table if not exists public.sheet_frozen_cpl_30days as select *, now() as frozen_at from public.cpl_30days;
alter table public.sheet_frozen_campaign_spent enable row level security;
alter table public.sheet_frozen_cpl_7days enable row level security;
alter table public.sheet_frozen_cpl_14days enable row level security;
alter table public.sheet_frozen_cpl_30days enable row level security;
