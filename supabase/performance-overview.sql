-- performance_overview: follow a client's replacement Facebook ad account
-- automatically (owner request 2026-12-06).
--
-- APPLY ORDER (SQL editor, one file at a time):
--   1. supabase/acct-norm.sql            (the shared family-key function)
--   2. supabase/performance-overview.sql (this file)
--   3. supabase/deposit-overview.sql     (Cost / Deposit tab, same rule)
-- UNDO ORDER: supabase/performance-overview-prev.sql, then
--   supabase/deposit-overview-prev.sql (exact previous definitions, read live
--   on 2026-12-06). public.acct_norm can stay; nothing else depends on it.
-- The page.tsx change in the same commit needs no revert: it only reads an
-- optional "acct" field on a campaign, which the old view never sends.
--
-- WHY: when a Facebook ad account gets disabled, the team opens a new one with
-- the same name plus a dot ("Blossom Beauty" -> "Blossom Beauty."). Clients
-- Master still holds the old name, the old account stays in campaign_spent
-- (all-time tab) forever, and the view kept pointing at the dead account:
-- CPL $0.00, budget $0, no status, no campaigns (Blossom Beauty, row 619).
--
-- WHAT CHANGED (only the account / business-name matching; paused, override
-- and tracked-campaign logic are untouched):
--   * Account FAMILY key = public.acct_norm(name): lowercase, runs of spaces
--     inside the name shrink to one space, and punctuation/spaces added at
--     the START or END of the name are removed. So "Blossom Beauty",
--     "Blossom Beauty." and " Blossom Beauty. " are one family. A dot or
--     other punctuation in the MIDDLE is not followed ("Blossom.Beauty" is a
--     different name), and letters are never dropped, so "Bella Ink" vs
--     "Bella Ink LLC" or "...XXXX" retired names stay separate.
--   * The per-account CTEs (tracked_rows .. camps) are byte-for-byte the old
--     ones. New CTEs (fam_pick, fam, fcamps) roll them up per family.
--   * Spend and leads for 7 / 14 / 30 days are summed over every account in
--     the family (a disabled account just adds 0 for days after it died).
--   * spent_all (all-time spend) = TOTAL of every account in the family, so
--     a renamed client keeps its full history.
--   * Budget, status, paused flag and the campaign list come from the
--     family's "front" account(s): ACTIVE in the 7-day tab first, then any
--     other open status in the 7-day tab. A DISABLED old account therefore
--     never doubles the budget or hides the new status. When EVERY account
--     in the family is dead (no ACTIVE / open account), only ONE account is
--     used (most 7-day spend, then 30-day, then all-time, then name), like
--     the old one-account view.
--   * acct_key stays a REAL raw account key (the main front account),
--     because Campaigns toggles save campaign_overrides under it. A campaign
--     from a second front account carries its own "acct".
--   * The same "Business Name -> ad account" fallback as before, but by
--     family instead of exact text.
--   * Lead counts (l3..l30) match leads_master Business Name by the same
--     family key, so Business Name spacing and edge punctuation are also
--     normalized there: leads under "Blossom Beauty" and "Blossom Beauty."
--     add up. Leads are first summed per raw name, then per family (fast).
--   * A family with ONE account gives exactly the old numbers.
--
-- Same output columns, names, types and order as before (CREATE OR REPLACE
-- works; client_health_base keeps working). No reloptions on this view, and
-- CREATE OR REPLACE keeps the existing grants.
CREATE OR REPLACE VIEW public.performance_overview AS
 WITH lc AS MATERIALIZED (
         -- Pre-aggregate by the raw Business Name key first (perf_lead_counts
         -- has one row per name per day, ~25k rows), THEN fold the few hundred
         -- names into families, so acct_norm runs once per name, not per row.
         -- MATERIALIZED stops the planner from pushing the final
         -- "lc.biz <> ''" test down onto every perf_lead_counts row.
         SELECT public.acct_norm(x.biz) AS biz,
            sum(x.l3)::bigint AS l3,
            sum(x.l7)::bigint AS l7,
            sum(x.l14)::bigint AS l14,
            sum(x.l30)::bigint AS l30
           FROM ( SELECT p.biz,
                    sum(p.n) FILTER (WHERE p.d >= (CURRENT_DATE - '3 days'::interval)) AS l3,
                    sum(p.n) FILTER (WHERE p.d >= (CURRENT_DATE - '7 days'::interval)) AS l7,
                    sum(p.n) FILTER (WHERE p.d >= (CURRENT_DATE - '14 days'::interval)) AS l14,
                    sum(p.n) FILTER (WHERE p.d >= (CURRENT_DATE - '30 days'::interval)) AS l30
                   FROM perf_lead_counts p
                  GROUP BY p.biz) x
          GROUP BY (public.acct_norm(x.biz))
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
        ), acct_fam AS MATERIALIZED (
         -- Family key of every known account, computed once per account.
         -- MATERIALIZED so the "fam <> ''" test below is not pushed down onto
         -- every tracked_rows row.
         SELECT k.acct,
            public.acct_norm(k.acct) AS fam
           FROM known k
        ), fam_pick AS (
         -- One row per Facebook ad account we have data for, with its family
         -- key, its tier (1 = ACTIVE in the 7-day tab, 2 = other open status
         -- in the 7-day tab, 3 = everything else, e.g. DISABLED or only in the
         -- 30-day / all-time tabs) and rn = 1 for the family's main account
         -- (best tier, then most 7-day spend, 30-day spend, all-time spend,
         -- then name). "front" = every account of the best tier when that
         -- tier is 1 or 2; when EVERY account in the family is tier 3 (all
         -- dead) only the main account is front, so a dead family never sums
         -- budgets or merges campaign lists of several accounts.
         SELECT r.acct,
            r.fam,
            r.tier,
            r.rn = 1 OR r.tier < 3 AND r.tier = r.best_tier AS front,
            r.rn
           FROM ( SELECT a.acct,
                    a.fam,
                    a.tier,
                    min(a.tier) OVER (PARTITION BY a.fam) AS best_tier,
                    row_number() OVER (PARTITION BY a.fam ORDER BY a.tier, (COALESCE(c7.spent, 0::numeric)) DESC, (COALESCE(c30.spent, 0::numeric)) DESC, (COALESCE(csall.spent_all, 0::numeric)) DESC, a.acct) AS rn
                   FROM ( SELECT k.acct,
                            k.fam,
                                CASE
                                    WHEN upper(s.acct_status) = 'ACTIVE'::text THEN 1
                                    WHEN s.acct IS NOT NULL AND (upper(COALESCE(s.acct_status, ''::text)) <> ALL (ARRAY['DISABLED'::text, 'CLOSED'::text, 'PENDING_CLOSURE'::text, 'ANY_CLOSED'::text])) THEN 2
                                    ELSE 3
                                END AS tier
                           FROM acct_fam k
                             LEFT JOIN acctstatus s ON s.acct = k.acct) a
                     LEFT JOIN c7 ON c7.acct = a.acct
                     LEFT JOIN c30 ON c30.acct = a.acct
                     LEFT JOIN csall ON csall.acct = a.acct
                  WHERE a.fam <> ''::text) r
        ), fam AS (
         -- Per family: 7/14/30-day spend + leads and all-time spend = SUM of
         -- every account in the family (old disabled accounts add 0 for the
         -- days after they died; spent_all is the family's true all-time
         -- total). Budget and paused flag = front account(s) only. Status and
         -- acct_key = the main account (rn = 1).
         SELECT p.fam,
            max(p.acct) FILTER (WHERE p.rn = 1) AS acct,
            max(s.acct_status) FILTER (WHERE p.rn = 1) AS acct_status,
            sum(c7.spent) AS spent7,
            sum(c7.leads) AS leads7,
            sum(c14.spent) AS spent14,
            sum(c14.leads) AS leads14,
            sum(c30.spent) AS spent30,
            sum(c30.leads) AS leads30,
            sum(csall.spent_all) AS spent_all,
            sum(bud.budget) FILTER (WHERE p.front) AS budget,
            sum(pstat.n_tracked) FILTER (WHERE p.front) AS n_tracked,
            bool_or(pstat.any_active) FILTER (WHERE p.front) AS any_active
           FROM fam_pick p
             LEFT JOIN acctstatus s ON s.acct = p.acct
             LEFT JOIN c7 ON c7.acct = p.acct
             LEFT JOIN c14 ON c14.acct = p.acct
             LEFT JOIN c30 ON c30.acct = p.acct
             LEFT JOIN csall ON csall.acct = p.acct
             LEFT JOIN bud ON bud.acct = p.acct
             LEFT JOIN pstat ON pstat.acct = p.acct
          GROUP BY p.fam
        ), fcamps AS (
         -- Campaign list of the front account(s), same order as before
         -- (included first, then name). A campaign from a second front account
         -- carries "acct" so its toggle saves under the right account.
         SELECT p.fam,
            jsonb_agg(
                CASE
                    WHEN p.rn = 1 THEN e.elem
                    ELSE e.elem || jsonb_build_object('acct', p.acct)
                END ORDER BY ((e.elem ->> 'included'::text)::boolean) DESC, (e.elem ->> 'name'::text), p.rn, e.ord) AS campaigns
           FROM fam_pick p
             JOIN camps c ON c.acct = p.acct
             CROSS JOIN LATERAL jsonb_array_elements(c.campaigns) WITH ORDINALITY e(elem, ord)
          WHERE p.front
          GROUP BY p.fam
        ), base0 AS (
         SELECT cm.sheet_row,
            cm.data,
            lower(TRIM(BOTH FROM COALESCE(NULLIF(cm.data ->> 'Ad account Name'::text, ''::text), NULLIF(cm.data ->> 'Ad Account Name'::text, ''::text), cm.data ->> 'Business Name'::text))) AS ad_key,
            lower(TRIM(BOTH FROM COALESCE(cm.data ->> 'Business Name'::text, ''::text))) AS biz_key,
            public.acct_norm(COALESCE(NULLIF(cm.data ->> 'Ad account Name'::text, ''::text), NULLIF(cm.data ->> 'Ad Account Name'::text, ''::text), cm.data ->> 'Business Name'::text)) AS ad_fam,
            public.acct_norm(cm.data ->> 'Business Name'::text) AS biz_fam
           FROM clients_master cm
          WHERE lower(COALESCE(cm.data ->> 'col_1'::text, ''::text)) = ANY (ARRAY['live'::text, 'paused'::text])
        ), base AS MATERIALIZED (
         -- Same rule as before, by family: use the Ad account Name family
         -- unless only the Business Name family has Facebook data.
         -- MATERIALIZED: the family keys are computed once per client row
         -- instead of once per join below.
         SELECT b1.sheet_row,
            b1.data,
                CASE
                    WHEN b1.use_ad THEN b1.ad_fam
                    ELSE b1.biz_fam
                END AS fam_key,
                CASE
                    WHEN b1.use_ad THEN b1.ad_key
                    ELSE b1.biz_key
                END AS raw_key,
            b1.biz_fam
           FROM ( SELECT b0.sheet_row,
                    b0.data,
                    b0.ad_key,
                    b0.biz_key,
                    b0.ad_fam,
                    b0.biz_fam,
                    (EXISTS ( SELECT 1
                           FROM fam f
                          WHERE f.fam = b0.ad_fam)) OR NOT (EXISTS ( SELECT 1
                           FROM fam f
                          WHERE f.fam = b0.biz_fam)) AS use_ad
                   FROM base0 b0) b1
        )
 SELECT b.sheet_row,
    b.data ->> 'col_1'::text AS client_status,
    b.data ->> 'Owner Full Name'::text AS owner_name,
    COALESCE(NULLIF(b.data ->> 'Ad account Name'::text, ''::text), NULLIF(b.data ->> 'Ad Account Name'::text, ''::text), b.data ->> 'Business Name'::text) AS ad_account_name,
    COALESCE(f.budget, 0::numeric) AS daily_budget,
    b.data ->> 'Assigned'::text AS assigned,
    b.data ->> 'Media Buyer'::text AS media_buyer,
    b.data ->> 'PMU Services'::text AS pmu_services,
    f.acct_status AS campaign_status,
    bk.booking_pct,
    COALESCE(lc.l3, 0::bigint) AS l3,
    COALESCE(lc.l7, 0::bigint) AS l7,
    COALESCE(lc.l14, 0::bigint) AS l14,
    COALESCE(lc.l30, 0::bigint) AS l30,
        CASE
            WHEN COALESCE(f.leads14, 0::numeric) > 0::numeric THEN round(f.spent14 / f.leads14, 2)
            ELSE NULL::numeric
        END AS cpl14,
        CASE
            WHEN COALESCE(f.leads7, 0::numeric) > 0::numeric THEN round(f.spent7 / f.leads7, 2)
            ELSE NULL::numeric
        END AS cpl7,
    round(COALESCE(f.spent14, 0::numeric), 2) AS spent14,
    round(COALESCE(f.spent7, 0::numeric), 2) AS spent7,
    round(COALESCE(f.spent_all, 0::numeric), 2) AS spent_all,
    bk.sessions_done,
    bk.last_strategy,
    COALESCE(fc.campaigns, '[]'::jsonb) AS campaigns,
    COALESCE(f.acct, b.raw_key) AS acct_key,
        CASE
            WHEN COALESCE(f.leads30, 0::numeric) > 0::numeric THEN round(f.spent30 / f.leads30, 2)
            ELSE NULL::numeric
        END AS cpl30,
    COALESCE(f.n_tracked > 0::numeric AND NOT f.any_active, false) AS campaign_paused,
    b.data ->> 'Business Name'::text AS business_name
   FROM base b
     LEFT JOIN lc ON lc.biz = b.biz_fam AND lc.biz <> ''::text
     LEFT JOIN fam f ON f.fam = b.fam_key
     LEFT JOIN fcamps fc ON fc.fam = b.fam_key
     LEFT JOIN bk ON bk.nm = lower(TRIM(BOTH FROM b.data ->> 'Owner Full Name'::text));
