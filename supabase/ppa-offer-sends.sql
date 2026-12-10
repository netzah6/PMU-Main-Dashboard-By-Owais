-- 12/10/2026 (owner): "Pay per appointment offer" page. The owner ticks people
-- from Chloe's 12/09 list and presses "Send to the AI": each ticked contact is
-- added to the agency GHL automation "PPA AI: didn't close → pay per
-- appointment" (413aad69…), which sends a fixed first text and adds the label
-- "ppa ai on" so the CloseBot AI "PPA Closer" answers her replies.
-- One row per send (who, when, by whom). Add-only: nothing in the app updates
-- a row after the send result is written, and nothing deletes. See
-- src/lib/ppa-offer.ts.
create table if not exists public.ppa_offer_sends (
  id           bigserial primary key,
  contact_id   text not null,                   -- agency GHL contact id
  contact_name text,
  sent_by      text not null,                   -- dashboard user email who pressed Send
  sent_at      timestamptz not null default now(),
  workflow_id  text not null,                   -- GHL automation the contact was added to
  status       text not null check (status in ('sending', 'ok', 'failed')),
  detail       text,                            -- GHL answer when it failed
  is_test      boolean not null default false,  -- test contact (not one of the 96)
  checks       jsonb                             -- what the live re-check saw just before the send
);
-- A real person can be sent only once (a failed try can be retried).
create unique index if not exists ppa_offer_sends_once
  on public.ppa_offer_sends (contact_id) where status in ('sending', 'ok') and not is_test;
alter table public.ppa_offer_sends enable row level security;
revoke all on table public.ppa_offer_sends from anon, authenticated;
-- No policies: only the service role (the page's API route) reads or writes.
