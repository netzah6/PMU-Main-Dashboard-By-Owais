-- onebox_active_clients: Clients Master row ↔ one-box funnel.
-- Owner 12/07/2026: some funnels never showed on Performance because the
-- names differ a little ("Eye Select Beauty" vs "Eye Select Beauty LLC",
-- "Bare Lacquer" vs "Bare Lacquer Brows Lashes."). Exact name match first
-- (as before); a funnel with no exact match then takes ONE loose match:
-- same name without LLC/Inc/Co/The…, or the same owner full name, or one
-- name starting with the other (at least 8 letters). Live/paused sheet rows only
-- for the loose step, so offboarded twins never win. An owner who already
-- has an exact-name funnel is never given a second one here.
create or replace view onebox_active_clients as
with oc as (
  select slug, client_name, status, nullif(trim(config->>'ownerName'), '') as owner_cfg,
         regexp_replace(lower(client_name), '[^a-z0-9]', '', 'g') as n_exact,
         regexp_replace(regexp_replace(lower(client_name), '\m(llc|pllc|inc|co|corp|ltd|the)\M', '', 'g'), '[^a-z0-9]', '', 'g') as n_loose
  from onebox_clients
  where slug <> all (array['demo-v3', 'pmu-bookings'])
), cm as (
  select trim(data->>'Owner Full Name') as owner_name,
         lower(coalesce(data->>'col_1', '')) as st,
         regexp_replace(lower(data->>'Business Name'), '[^a-z0-9]', '', 'g') as n_exact,
         regexp_replace(regexp_replace(lower(data->>'Business Name'), '\m(llc|pllc|inc|co|corp|ltd|the)\M', '', 'g'), '[^a-z0-9]', '', 'g') as n_loose
  from clients_master
), exact as (
  select cm.owner_name, oc.client_name as business_name, oc.slug, oc.status as onebox_status
  from oc join cm on cm.n_exact = oc.n_exact
), loose as (
  select distinct on (oc.slug) cm.owner_name, oc.client_name as business_name, oc.slug, oc.status as onebox_status
  from oc join cm on cm.st in ('live', 'paused') and (
       (cm.n_loose <> '' and cm.n_loose = oc.n_loose)
    or (oc.owner_cfg is not null and lower(cm.owner_name) = lower(oc.owner_cfg))
    or (length(oc.n_loose) >= 8 and length(cm.n_loose) >= 8 and (cm.n_loose like oc.n_loose || '%' or oc.n_loose like cm.n_loose || '%')))
  where not exists (select 1 from exact e where e.slug = oc.slug)
    -- an owner who already has a funnel by exact name keeps that one (second studios stay apart)
    and not exists (select 1 from exact e where lower(e.owner_name) = lower(cm.owner_name))
  order by oc.slug,
    case when cm.n_loose = oc.n_loose then 0 when lower(cm.owner_name) = lower(oc.owner_cfg) then 1 else 2 end,
    case cm.st when 'live' then 0 else 1 end
)
select owner_name, business_name, slug, onebox_status from exact
union all
select owner_name, business_name, slug, onebox_status from loose;
