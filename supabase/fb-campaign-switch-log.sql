-- Task 71 (12/15/2026): log of every on/off switch of a Facebook campaign or single ad from the Performance tab.
-- Written by the server only (service key); no policies = no browser access.
create table if not exists public.fb_campaign_switch_log (
  id bigserial primary key,
  kind text not null default 'campaign', -- campaign | ad
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  who text not null,
  client text,
  account_id text not null,
  campaign_id text not null,
  campaign_name text,
  ad_id text,   -- kind = ad only
  ad_name text,
  from_status text not null,
  to_status text not null,
  result text not null default 'sending', -- sending | done | refused | not_applied | unconfirmed
  read_back text,
  error text
);
create index if not exists fb_campaign_switch_log_campaign on public.fb_campaign_switch_log (campaign_id, created_at desc);
alter table public.fb_campaign_switch_log enable row level security;
create index if not exists fb_campaign_switch_log_ad on public.fb_campaign_switch_log (ad_id, created_at desc);

-- 12/16/2026 (#97): the switch is open to Client Success Coaches (role "editor")
-- and Media Buyers (role "media_buyer") too; every row says the person's role.
alter table public.fb_campaign_switch_log add column if not exists who_role text;
