-- UNDO file for supabase/performance-overview.sql.
-- This is the live definition of public.performance_overview as it was on
-- 2026-12-06, read with pg_get_viewdef('performance_overview'::regclass, true)
-- before the "ad account family" change. Run it in the SQL editor to go back.
-- (Only difference from the raw pg_get_viewdef text: the btrim() character
-- list near the end is written as E' \n\r\t' instead of real newline/CR/tab.)
-- Same columns, so CREATE OR REPLACE works and client_health_base keeps working.
CREATE OR REPLACE VIEW public.performance_overview AS
 WITH lc AS (
         SELECT p.biz,
            sum(p.n) FILTER (WHERE p.d >= (CURRENT_DATE - '3 days'::interval))::bigint AS l3,
            sum(p.n) FILTER (WHERE p.d >= (CURRENT_DATE - '7 days'::interval))::bigint AS l7,
            sum(p.n) FILTER (WHERE p.d >= (CURRENT_DATE - '14 days'::interval))::bigint AS l14,
            sum(p.n) FILTER (WHERE p.d >= (CURRENT_DATE - '30 days'::interval))::bigint AS l30
           FROM perf_lead_counts p
          GROUP BY p.biz
        ), tracked_rows AS (
         SELECT lower(TRIM(BOTH FROM t.data ->> 'Account name'::text)) AS acct,
            regexp_replace(lower(COALESCE(t.data ->> 'Campaign name'::text, ''::text)), '[^a-z0-9]'::text, ''::text, 'g'::text) AS cnorm,
            lower(COALESCE(t.data ->> 'Campaign configured status'::text, ''::text)) = 'active'::text AS cs_active,
            NULL::boolean AS recent
           FROM campaign_spent t
        UNION ALL
         SELECT lower(TRIM(BOTH FROM t.data ->> 'Account name'::text)) AS lower,
            regexp_replace(lower(COALESCE(t.data ->> 'Campaign name'::text, ''::text)), '[^a-z0-9]'::text, ''::text, 'g'::text) AS regexp_replace,
            NULL::boolean AS bool,
                CASE
                    WHEN (t.data ->> 'Amount spent'::text) ~ '^-?\d+(\.\d+)?$'::text THEN ((t.data ->> 'Amount spent'::text)::numeric) > 0::numeric
                    ELSE false
                END AS "case"
           FROM cpl_7days t
        UNION ALL
         SELECT lower(TRIM(BOTH FROM t.data ->> 'Account name'::text)) AS lower,
            regexp_replace(lower(COALESCE(t.data ->> 'Campaign name'::text, ''::text)), '[^a-z0-9]'::text, ''::text, 'g'::text) AS regexp_replace,
            NULL::boolean AS bool,
            false
           FROM cpl_14days t
        UNION ALL
         SELECT lower(TRIM(BOTH FROM t.data ->> 'Account name'::text)) AS lower,
            regexp_replace(lower(COALESCE(t.data ->> 'Campaign name'::text, ''::text)), '[^a-z0-9]'::text, ''::text, 'g'::text) AS regexp_replace,
            NULL::boolean AS bool,
            false
           FROM cpl_30days t
        ), known AS (
         SELECT DISTINCT tracked_rows.acct
           FROM tracked_rows
          WHERE tracked_rows.acct IS NOT NULL AND tracked_rows.acct <> ''::text
        ), incl AS (
         SELECT r.acct,
            r.cnorm,
            COALESCE(bool_or(r.cs_active), bool_or(r.recent), false) AS is_active
           FROM tracked_rows r
          WHERE r.acct <> ''::text AND (EXISTS ( SELECT 1
                   FROM tracked_campaigns tc
                  WHERE tc.pattern <> ''::text AND POSITION((tc.pattern) IN (r.cnorm)) > 0))
          GROUP BY r.acct, r.cnorm
        ), eff AS (
         SELECT i.acct,
            i.cnorm,
            i.is_active,
            COALESCE(o.include, i.is_active) AS included
           FROM incl i
             LEFT JOIN campaign_overrides o ON o.account_key = i.acct AND o.campaign_norm = i.cnorm
        ), c7 AS (
         SELECT lower(TRIM(BOTH FROM t.data ->> 'Account name'::text)) AS acct,
            sum(
                CASE
                    WHEN (t.data ->> 'Amount spent'::text) ~ '^-?\d+(\.\d+)?$'::text THEN (t.data ->> 'Amount spent'::text)::numeric
                    ELSE 0::numeric
                END) AS spent,
            sum(
                CASE
                    WHEN (t.data ->> 'Website leads'::text) ~ '^\d+(\.\d+)?$'::text THEN (t.data ->> 'Website leads'::text)::numeric
                    ELSE 0::numeric
                END) AS leads
           FROM cpl_7days t
             JOIN eff e ON e.acct = lower(TRIM(BOTH FROM t.data ->> 'Account name'::text)) AND e.cnorm = regexp_replace(lower(COALESCE(t.data ->> 'Campaign name'::text, ''::text)), '[^a-z0-9]'::text, ''::text, 'g'::text)
          WHERE e.included
          GROUP BY (lower(TRIM(BOTH FROM t.data ->> 'Account name'::text)))
        ), bud AS (
         SELECT lower(TRIM(BOTH FROM t.data ->> 'Account name'::text)) AS acct,
            sum(
                CASE
                    WHEN (t.data ->> 'Daily budget'::text) ~ '^-?\d+(\.\d+)?$'::text THEN (t.data ->> 'Daily budget'::text)::numeric
                    ELSE 0::numeric
                END) AS budget
           FROM cpl_7days t
             JOIN eff e ON e.acct = lower(TRIM(BOTH FROM t.data ->> 'Account name'::text)) AND e.cnorm = regexp_replace(lower(COALESCE(t.data ->> 'Campaign name'::text, ''::text)), '[^a-z0-9]'::text, ''::text, 'g'::text)
          GROUP BY (lower(TRIM(BOTH FROM t.data ->> 'Account name'::text)))
        ), pstat AS (
         SELECT eff.acct,
            bool_or(eff.is_active) AS any_active,
            count(*) AS n_tracked
           FROM eff
          GROUP BY eff.acct
        ), c14 AS (
         SELECT lower(TRIM(BOTH FROM t.data ->> 'Account name'::text)) AS acct,
            sum(
                CASE
                    WHEN (t.data ->> 'Amount spent'::text) ~ '^-?\d+(\.\d+)?$'::text THEN (t.data ->> 'Amount spent'::text)::numeric
                    ELSE 0::numeric
                END) AS spent,
            sum(
                CASE
                    WHEN (t.data ->> 'Website leads'::text) ~ '^\d+(\.\d+)?$'::text THEN (t.data ->> 'Website leads'::text)::numeric
                    ELSE 0::numeric
                END) AS leads
           FROM cpl_14days t
             JOIN eff e ON e.acct = lower(TRIM(BOTH FROM t.data ->> 'Account name'::text)) AND e.cnorm = regexp_replace(lower(COALESCE(t.data ->> 'Campaign name'::text, ''::text)), '[^a-z0-9]'::text, ''::text, 'g'::text)
          WHERE e.included
          GROUP BY (lower(TRIM(BOTH FROM t.data ->> 'Account name'::text)))
        ), c30 AS (
         SELECT lower(TRIM(BOTH FROM t.data ->> 'Account name'::text)) AS acct,
            sum(
                CASE
                    WHEN (t.data ->> 'Amount spent'::text) ~ '^-?\d+(\.\d+)?$'::text THEN (t.data ->> 'Amount spent'::text)::numeric
                    ELSE 0::numeric
                END) AS spent,
            sum(
                CASE
                    WHEN (t.data ->> 'Website leads'::text) ~ '^\d+(\.\d+)?$'::text THEN (t.data ->> 'Website leads'::text)::numeric
                    ELSE 0::numeric
                END) AS leads
           FROM cpl_30days t
             JOIN eff e ON e.acct = lower(TRIM(BOTH FROM t.data ->> 'Account name'::text)) AND e.cnorm = regexp_replace(lower(COALESCE(t.data ->> 'Campaign name'::text, ''::text)), '[^a-z0-9]'::text, ''::text, 'g'::text)
          WHERE e.included
          GROUP BY (lower(TRIM(BOTH FROM t.data ->> 'Account name'::text)))
        ), acctstatus AS (
         SELECT lower(TRIM(BOTH FROM cpl_7days.data ->> 'Account name'::text)) AS acct,
            mode() WITHIN GROUP (ORDER BY (NULLIF(cpl_7days.data ->> 'Account status'::text, ''::text))) AS acct_status
           FROM cpl_7days
          WHERE COALESCE(cpl_7days.data ->> 'Account name'::text, ''::text) <> ''::text
          GROUP BY (lower(TRIM(BOTH FROM cpl_7days.data ->> 'Account name'::text)))
        ), csall AS (
         SELECT lower(TRIM(BOTH FROM t.data ->> 'Account name'::text)) AS acct,
            sum(
                CASE
                    WHEN (t.data ->> 'Amount spent'::text) ~ '^-?\d+(\.\d+)?$'::text THEN (t.data ->> 'Amount spent'::text)::numeric
                    ELSE 0::numeric
                END) AS spent_all
           FROM campaign_spent t
          WHERE COALESCE(t.data ->> 'Account name'::text, ''::text) <> ''::text AND (EXISTS ( SELECT 1
                   FROM tracked_campaigns tc
                  WHERE tc.pattern <> ''::text AND POSITION((tc.pattern) IN (regexp_replace(lower(COALESCE(t.data ->> 'Campaign name'::text, ''::text)), '[^a-z0-9]'::text, ''::text, 'g'::text))) > 0))
          GROUP BY (lower(TRIM(BOTH FROM t.data ->> 'Account name'::text)))
        ), camps AS (
         SELECT z.acct,
            jsonb_agg(jsonb_build_object('name', z.raw, 'norm', z.cnorm, 'budget', z.budget, 'spent', z.spent, 'active', z.is_active, 'included', z.included) ORDER BY z.included DESC, z.raw) AS campaigns
           FROM ( SELECT lower(TRIM(BOTH FROM t.data ->> 'Account name'::text)) AS acct,
                    t.data ->> 'Campaign name'::text AS raw,
                    regexp_replace(lower(COALESCE(t.data ->> 'Campaign name'::text, ''::text)), '[^a-z0-9]'::text, ''::text, 'g'::text) AS cnorm,
                        CASE
                            WHEN (t.data ->> 'Daily budget'::text) ~ '^-?\d+(\.\d+)?$'::text THEN (t.data ->> 'Daily budget'::text)::numeric
                            ELSE NULL::numeric
                        END AS budget,
                        CASE
                            WHEN (t.data ->> 'Amount spent'::text) ~ '^-?\d+(\.\d+)?$'::text THEN (t.data ->> 'Amount spent'::text)::numeric
                            ELSE NULL::numeric
                        END AS spent,
                    e.is_active,
                    e.included
                   FROM cpl_7days t
                     JOIN eff e ON e.acct = lower(TRIM(BOTH FROM t.data ->> 'Account name'::text)) AND e.cnorm = regexp_replace(lower(COALESCE(t.data ->> 'Campaign name'::text, ''::text)), '[^a-z0-9]'::text, ''::text, 'g'::text)) z
          GROUP BY z.acct
        ), bk AS (
         SELECT DISTINCT ON ((lower(TRIM(BOTH FROM performance_tracking.data ->> 'Name'::text)))) lower(TRIM(BOTH FROM performance_tracking.data ->> 'Name'::text)) AS nm,
                CASE
                    WHEN (performance_tracking.data ->> 'Booking %'::text) ~ '^-?\d+(\.\d+)?$'::text THEN (performance_tracking.data ->> 'Booking %'::text)::numeric
                    ELSE NULL::numeric
                END AS booking_pct,
            NULLIF(performance_tracking.data ->> 'Sessions Done?'::text, ''::text) AS sessions_done,
            NULLIF(performance_tracking.data ->> 'Last Strategy?'::text, ''::text) AS last_strategy
           FROM performance_tracking
          WHERE COALESCE(performance_tracking.data ->> 'Name'::text, ''::text) <> ''::text
          ORDER BY (lower(TRIM(BOTH FROM performance_tracking.data ->> 'Name'::text))), (
                CASE
                    WHEN (performance_tracking.data ->> 'Date'::text) ~ '^\d{1,2}/\d{1,2}/\d{4}$'::text AND split_part(performance_tracking.data ->> 'Date'::text, '/'::text, 1)::integer > 12 AND split_part(performance_tracking.data ->> 'Date'::text, '/'::text, 2)::integer <= 12 THEN to_date(performance_tracking.data ->> 'Date'::text, 'DD/MM/YYYY'::text)
                    WHEN (performance_tracking.data ->> 'Date'::text) ~ '^\d{1,2}/\d{1,2}/\d{4}$'::text AND split_part(performance_tracking.data ->> 'Date'::text, '/'::text, 1)::integer <= 12 THEN to_date(performance_tracking.data ->> 'Date'::text, 'MM/DD/YYYY'::text)
                    ELSE NULL::date
                END) DESC NULLS LAST
        ), base0 AS (
         SELECT cm.sheet_row,
            cm.data,
            lower(TRIM(BOTH FROM COALESCE(NULLIF(cm.data ->> 'Ad account Name'::text, ''::text), NULLIF(cm.data ->> 'Ad Account Name'::text, ''::text), cm.data ->> 'Business Name'::text))) AS ad_key,
            lower(TRIM(BOTH FROM COALESCE(cm.data ->> 'Business Name'::text, ''::text))) AS biz_key
           FROM clients_master cm
          WHERE lower(COALESCE(cm.data ->> 'col_1'::text, ''::text)) = ANY (ARRAY['live'::text, 'paused'::text])
        ), base AS (
         SELECT b0.sheet_row,
            b0.data,
                CASE
                    WHEN (EXISTS ( SELECT 1
                       FROM known k
                      WHERE k.acct = b0.ad_key)) OR NOT (EXISTS ( SELECT 1
                       FROM known k
                      WHERE k.acct = b0.biz_key)) THEN b0.ad_key
                    ELSE b0.biz_key
                END AS acct_key
           FROM base0 b0
        )
 SELECT b.sheet_row,
    b.data ->> 'col_1'::text AS client_status,
    b.data ->> 'Owner Full Name'::text AS owner_name,
    COALESCE(NULLIF(b.data ->> 'Ad account Name'::text, ''::text), NULLIF(b.data ->> 'Ad Account Name'::text, ''::text), b.data ->> 'Business Name'::text) AS ad_account_name,
    COALESCE(bud.budget, 0::numeric) AS daily_budget,
    b.data ->> 'Assigned'::text AS assigned,
    b.data ->> 'Media Buyer'::text AS media_buyer,
    b.data ->> 'PMU Services'::text AS pmu_services,
    acctstatus.acct_status AS campaign_status,
    bk.booking_pct,
    COALESCE(lc.l3, 0::bigint) AS l3,
    COALESCE(lc.l7, 0::bigint) AS l7,
    COALESCE(lc.l14, 0::bigint) AS l14,
    COALESCE(lc.l30, 0::bigint) AS l30,
        CASE
            WHEN COALESCE(c14.leads, 0::numeric) > 0::numeric THEN round(c14.spent / c14.leads, 2)
            ELSE NULL::numeric
        END AS cpl14,
        CASE
            WHEN COALESCE(c7.leads, 0::numeric) > 0::numeric THEN round(c7.spent / c7.leads, 2)
            ELSE NULL::numeric
        END AS cpl7,
    round(COALESCE(c14.spent, 0::numeric), 2) AS spent14,
    round(COALESCE(c7.spent, 0::numeric), 2) AS spent7,
    round(COALESCE(csall.spent_all, 0::numeric), 2) AS spent_all,
    bk.sessions_done,
    bk.last_strategy,
    COALESCE(camps.campaigns, '[]'::jsonb) AS campaigns,
    b.acct_key,
        CASE
            WHEN COALESCE(c30.leads, 0::numeric) > 0::numeric THEN round(c30.spent / c30.leads, 2)
            ELSE NULL::numeric
        END AS cpl30,
    COALESCE(pstat.n_tracked > 0 AND NOT pstat.any_active, false) AS campaign_paused,
    b.data ->> 'Business Name'::text AS business_name
   FROM base b
     LEFT JOIN lc ON lc.biz = lower(btrim(b.data ->> 'Business Name'::text, E' \n\r\t'::text))
     LEFT JOIN c7 ON c7.acct = b.acct_key
     LEFT JOIN bud ON bud.acct = b.acct_key
     LEFT JOIN pstat ON pstat.acct = b.acct_key
     LEFT JOIN c14 ON c14.acct = b.acct_key
     LEFT JOIN c30 ON c30.acct = b.acct_key
     LEFT JOIN acctstatus ON acctstatus.acct = b.acct_key
     LEFT JOIN csall ON csall.acct = b.acct_key
     LEFT JOIN camps ON camps.acct = b.acct_key
     LEFT JOIN bk ON bk.nm = lower(TRIM(BOTH FROM b.data ->> 'Owner Full Name'::text));
