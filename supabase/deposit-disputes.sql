-- Bank disputes (chargebacks) on Commas deposits (owner, 11/29/2026).
-- Filled by the Commas dispute.created / dispute.updated webhook
-- (/api/webhooks/commas-dispute) and, for disputes opened before the
-- webhook existed, a one-time import from the Commas Resolution Center.
-- A payment with an OPEN dispute can't be refunded — the bank decides.
create table if not exists public.deposit_disputes (
  id            text primary key,            -- Commas dispute public id (hashid), or "import:<email>:<date>" for the first import
  dispute_id    text,                        -- processor id (dp_…)
  status        text not null,               -- needs_response | under_review | warning_needs_response | won | lost | lost_rdr | warning_closed
  reason        text,
  amount        numeric,
  dispute_fee   numeric,
  buyer_name    text,
  buyer_email   text,
  item_id       text,                        -- deposit product id
  item_title    text,                        -- "Owner - Business"
  due_by        timestamptz,
  disputed_at   timestamptz,
  paid_at       timestamptz,
  source        text not null default 'webhook',
  raw           jsonb,
  updated_at    timestamptz not null default now()
);
create index if not exists deposit_disputes_email_idx on public.deposit_disputes (lower(buyer_email));
alter table public.deposit_disputes enable row level security;
-- Reads go through /api/disputes (service role). No direct client access.
