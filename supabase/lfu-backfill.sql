-- 12/05/2026 (owner approved): older open B2C leads (signed up 08/25 →
-- 11/28/2026 00:24Z) join the long follow-up. Per studio, two GHL workflow
-- copies send the approved texts; the daily job /api/cron/lfu-backfill only
-- adds ONE tag per lead on the day her next text is due ("lfu older
-- 30|45|60|80|100" or "lfu quiet 75|100"). See src/lib/lfu-backfill.ts.
-- One row per contact the build read: planned → tagged, or skipped / expired
-- with the reason. Switch: app_settings "lfu_backfill", default OFF.
create table if not exists public.lfu_backfill_rows (
  id              bigserial primary key,
  loc             text not null,                -- GHL location id
  contact_id      text not null,
  track           text check (track is null or track in ('never', 'replied')),  -- never replied → N; replied, then quiet → Q
  date_added      timestamptz,                  -- her sign-up
  last_inbound_at timestamptz,                  -- her last text / call / DM (replied only)
  anchor_on       date,                         -- studio day her text days count from: sign-up (never) / last reply (replied)
  milestone       int,                          -- 30 45 60 80 100 (never) / 75 100 (replied)
  tag             text,                         -- the tag the job adds
  due_on          date,                         -- studio day she gets tagged (Mon–Sat, off the skip dates)
  status          text not null check (status in ('planned', 'tagged', 'skipped', 'expired')),
  reason          text,                         -- skipped / expired / waiting: why
  said_no_reason  text,                         -- the "no" found in her own messages
  model_verdict   text,                         -- replied leads: the model's read of the thread ("send: …" / "no: …")
  model_msg_id    text,                         -- newest message when the model read it (cache key)
  attempts        int not null default 0,       -- tag tries that failed
  tagged_at       timestamptz,
  text_at         timestamptz,                  -- proof: our text went out after the tag
  replied_at      timestamptz,                  -- proof: she replied to it
  ai_answered_at  timestamptz,                  -- proof: the AI (CloseBot) answered her
  phone10         text,                         -- last 10 digits of her phone: one tag per number per studio
  tag_try_at      timestamptz,                  -- last tag POST with an unknown outcome (5xx / timeout): counts toward that day's cap
  built_at        timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (loc, contact_id)
);
-- 12/05 review fixes: added after the first version of this file (safe if the table already exists).
alter table public.lfu_backfill_rows add column if not exists phone10 text;
alter table public.lfu_backfill_rows add column if not exists tag_try_at timestamptz;
create index if not exists lfu_backfill_rows_due on public.lfu_backfill_rows (loc, status, due_on);
create index if not exists lfu_backfill_rows_phone on public.lfu_backfill_rows (loc, phone10) where phone10 is not null;
create index if not exists lfu_backfill_rows_tagged on public.lfu_backfill_rows (tagged_at) where status = 'tagged';
alter table public.lfu_backfill_rows enable row level security;
revoke all on public.lfu_backfill_rows from anon, authenticated;
-- No policies: only the service role (the cron, admin-gated routes) reads or writes.

-- The switch, OFF (the code also treats a missing row as off, with the same defaults).
-- "verified" (per studio, filled by us ONLY after the R3 read-back of that
-- studio's N / Q copies): {"<loc>": {"nId": "...", "nVersion": 3, "qId": "...",
-- "qVersion": 3, "at": "<ISO time>"}}. The daily job refuses a studio unless
-- the live GHL workflow list shows that exact id, published, same version.
insert into public.app_settings (key, value, updated_at)
values ('lfu_backfill', '{
  "enabled": false,
  "studios": [],
  "cap_per_studio_day": 15,
  "first_day_cap": 5,
  "groups": ["never"],
  "cutoff": "2026-11-28T00:24:00Z",
  "min_signup": "2026-08-25",
  "grace_days": 7,
  "skip_dates": ["12-24", "12-25", "12-31", "01-01"],
  "alert_days": 14,
  "verified": {}
}'::jsonb, now())
on conflict (key) do nothing;
