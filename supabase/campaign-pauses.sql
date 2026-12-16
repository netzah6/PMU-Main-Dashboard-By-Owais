-- Pause dates for one Facebook campaign (owner yes 12/16/2026, task #96).
-- Performance tab → Campaigns → "Pause dates…" next to the on/off switch.
-- One open pause per campaign. The 30-minute timer (/api/cron/campaign-pauses)
-- turns the campaign off at 8 AM client time on off_on and back on at 8 AM
-- on back_on, through the same switch (every Facebook change is also in
-- fb_campaign_switch_log). history = every action on this pause (set,
-- change, cancel, off, on, failures), newest last.
create table if not exists public.campaign_pauses (
  id bigserial primary key,
  campaign_id text not null,
  account_id text not null,
  campaign_name text,
  client text,
  sheet_row integer,
  tz text not null,
  off_on date not null,
  back_on date not null,
  -- scheduled → paused → done; or cancelled / ended_by_hand / failed (gave up) / skipped (client not Live)
  status text not null default 'scheduled'
    check (status in ('scheduled', 'paused', 'done', 'cancelled', 'ended_by_hand', 'failed', 'skipped')),
  was_off_already boolean not null default false,
  off_at timestamptz,
  on_at timestamptz,
  tries integer not null default 0,
  last_error text,
  set_by text not null,
  history jsonb not null default '[]'::jsonb,
  lock_until timestamptz,          -- the timer is switching it right now (3 min)
  pending_step text,               -- 'off' / 'on' sent to Facebook, save not finished yet
  alerted text,                    -- step already texted about (one text per step)
  headsup_sent boolean not null default false,
  off_at_set boolean,              -- campaign was already off when the pause was set
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (back_on > off_on)
);

create unique index if not exists campaign_pauses_one_open
  on public.campaign_pauses (campaign_id) where status in ('scheduled', 'paused');

-- Server only (service key). No browser reads or writes.
alter table public.campaign_pauses enable row level security;
revoke all on public.campaign_pauses from anon, authenticated;
