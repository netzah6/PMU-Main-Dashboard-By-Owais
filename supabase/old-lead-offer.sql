-- 12/16/2026 task #93 (owner approved words + 5 studios, Front Desk 12/16 02:04):
-- old-lead offer texts ("Database Reactivation", coach Cameron style).
-- Text 1 with the studio's own offer, text 2 the next studio day if she has
-- not replied. One row per lead ever. Ships OFF (app_settings "old_lead_offer").
-- See src/lib/old-lead-offer.ts.
create table if not exists public.old_lead_offer_people (
  location_id   text not null,
  contact_id    text not null,
  status        text not null,                    -- text1 | done | skipped | send_failed
  reason        text,                             -- skip reason / why done (replied, no next day, …)
  text1_at      timestamptz,
  text1_msg_id  text,
  text1_body    text,
  text2_at      timestamptz,
  text2_msg_id  text,
  text2_body    text,
  ai_restore    text,                             -- keepAiOn result after the last text
  error         text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  primary key (location_id, contact_id)
);
create index if not exists old_lead_offer_text1 on public.old_lead_offer_people (location_id, text1_at);
create index if not exists old_lead_offer_open on public.old_lead_offer_people (status) where status = 'text1';
alter table public.old_lead_offer_people enable row level security;
-- No policies: only the service role (the cron) reads and writes it.
