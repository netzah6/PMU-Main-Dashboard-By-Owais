-- Alerts box "Deposits not reaching the visit bills" (owner yes 12/19/2026, Task 146).
-- Read only: paid deposits of known clients that are missing from the billing
-- copy (ppa_deposit_facts), counted by deposit day. The sheet writes the
-- deposit day as DD/MM/YYYY (sometimes YYYY-MM-DD).
create or replace function public.ppa_facts_gap(p_since date)
returns table (day date, deposits int, missing int)
language sql stable security definer set search_path = public as $$
  with r as (
    select r.appt_id,
      case when r.deposit_date ~ '^\d{1,2}/\d{1,2}/\d{4}' then to_date(substring(r.deposit_date from '^\d{1,2}/\d{1,2}/\d{4}'), 'DD/MM/YYYY')
           when r.deposit_date ~ '^\d{4}-\d{2}-\d{2}' then left(r.deposit_date, 10)::date end as d
    from ppa_deposit_rows r
    where exists (select 1 from clients_master cm
      where coalesce(cm.data->>'Business Name', '') <> ''
        and lower(regexp_replace(cm.data->>'Business Name', '[^a-zA-Z0-9]', '', 'g')) = r.biz_norm)
  )
  select d, count(*)::int, count(*) filter (where not exists (select 1 from ppa_deposit_facts f where f.appt_id = r.appt_id))::int
  from r where d >= p_since and d <= current_date group by d order by d;
$$;
revoke all on function public.ppa_facts_gap(date) from public, anon, authenticated;
grant execute on function public.ppa_facts_gap(date) to service_role;
