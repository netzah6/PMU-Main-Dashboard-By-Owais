-- Per-ad spend (one row per ad per day) and status/budget snapshot, filled
-- once a night by /api/cron/ad-stats with the read-only AdsReader key
-- (owner 12/06/2026). Service role only.
create table if not exists meta_ad_daily (
  ad_id text not null,
  day date not null,
  account_id text,
  campaign_id text,
  adset_id text,
  spend numeric not null default 0,
  impressions integer not null default 0,
  clicks integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (ad_id, day)
);
create index if not exists meta_ad_daily_campaign_day on meta_ad_daily (campaign_id, day);

create table if not exists meta_ad_status (
  ad_id text primary key,
  account_id text,
  ad_name text,
  status text,
  issues text,
  adset_id text,
  adset_name text,
  adset_status text,
  adset_daily_budget numeric,
  adset_lifetime_budget numeric,
  campaign_id text,
  campaign_name text,
  campaign_status text,
  campaign_daily_budget numeric,
  campaign_lifetime_budget numeric,
  updated_at timestamptz not null default now()
);
create index if not exists meta_ad_status_campaign on meta_ad_status (campaign_id);

create table if not exists meta_ad_accounts (
  account_id text primary key,
  name text,
  account_status integer,
  disable_reason integer,
  first_filled_at timestamptz,
  checked_at timestamptz
);

alter table meta_ad_daily enable row level security;
alter table meta_ad_status enable row level security;
alter table meta_ad_accounts enable row level security;

-- Owner 12/08/2026: cost per lead from Facebook's own numbers, not the sheet.
-- Facebook's website lead count per ad per day (action
-- offsite_conversion.fb_pixel_lead = the sheet's "Website leads").
-- NULL = that day was not read with the lead count yet.
-- Applied on the live database 12/08/2026 (migration meta_ad_daily_leads).
alter table public.meta_ad_daily add column if not exists leads numeric;
