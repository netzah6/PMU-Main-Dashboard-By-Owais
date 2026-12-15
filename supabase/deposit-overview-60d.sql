-- Performance tab: "Conv% 60" replaces "Conv% 14" (owner yes 12/15/2026).
-- Adds two columns at the END of deposit_overview, counted exactly like
-- d30 / l30 (same deposits rows, same Leads Master rows, same name matching):
--   d60 = distinct payers in the last 60 days
--   l60 = leads in the last 60 days
-- Nothing else in the view changes. Run once in the SQL editor.

do $$
declare def text; n int;
begin
  def := pg_get_viewdef('public.deposit_overview'::regclass, true);
  if position('AS d60' in def) > 0 then raise notice 'already has d60'; return; end if;

  -- each piece must be there exactly once, or stop without changing anything
  foreach n in array array[
    (length(def) - length(replace(def, 'count(DISTINCT x.contact) AS deposits_all', ''))) / length('count(DISTINCT x.contact) AS deposits_all'),
    (length(def) - length(replace(def, 'count(*) AS leads_all', ''))) / length('count(*) AS leads_all'),
    (length(def) - length(replace(def, 'sum(r.leads_all)::bigint AS leads_all', ''))) / length('sum(r.leads_all)::bigint AS leads_all'),
    (length(def) - length(replace(def, 'COALESCE(lwin.l7, 0::bigint) AS l7', ''))) / length('COALESCE(lwin.l7, 0::bigint) AS l7')
  ] loop
    if n <> 1 then raise exception 'deposit_overview changed shape; not touched'; end if;
  end loop;

  def := replace(def, 'count(DISTINCT x.contact) AS deposits_all',
    'count(DISTINCT x.contact) FILTER (WHERE x.d >= (CURRENT_DATE - ''60 days''::interval)) AS d60, count(DISTINCT x.contact) AS deposits_all');
  def := replace(def, 'count(*) AS leads_all',
    'count(*) FILTER (WHERE x.d >= (CURRENT_DATE - ''60 days''::interval)) AS l60, count(*) AS leads_all');
  def := replace(def, 'sum(r.leads_all)::bigint AS leads_all',
    'sum(r.l60)::bigint AS l60, sum(r.leads_all)::bigint AS leads_all');
  def := replace(def, 'COALESCE(lwin.l7, 0::bigint) AS l7',
    'COALESCE(lwin.l7, 0::bigint) AS l7, COALESCE(dep.d60, 0::bigint) AS d60, COALESCE(lwin.l60, 0::bigint) AS l60');

  execute 'create or replace view public.deposit_overview as ' || def;
end $$;

-- Verify (same studio, d30/l30 unchanged, d60 >= d30, l60 >= l30):
-- select owner_name, d30, l30, d60, l60 from deposit_overview order by l60 desc limit 5;
-- Undo: not needed — the 2 extra columns harm nothing. To hide Conv% 60,
-- revert the dashboard PR; without these columns the cell shows "—".
