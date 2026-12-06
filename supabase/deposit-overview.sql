-- deposit_overview (Cost / Deposit tab): follow a client's replacement
-- Facebook ad account automatically, with the SAME rule as
-- performance_overview (owner request 2026-12-06). This view also feeds the
-- CPD brief (src/lib/cpd-brief.ts), the CEO plan (src/lib/ceo-plan.ts) and the
-- funnel timeline (src/lib/funnel-timeline.ts, where a 0 budget reads as
-- "$0 (ads off)"), and cpd_issues (reads only owner/prices/version, which do
-- not change here).
--
-- APPLY ORDER (SQL editor, one file at a time):
--   1. supabase/acct-norm.sql            (the shared family-key function)
--   2. supabase/performance-overview.sql
--   3. supabase/deposit-overview.sql     (this file)
-- UNDO ORDER: supabase/performance-overview-prev.sql, then
--   supabase/deposit-overview-prev.sql (exact previous definitions, read live
--   on 2026-12-06). public.acct_norm can stay; nothing else depends on it.
-- The page.tsx change in the same commit needs no revert: it only reads an
-- optional "acct" field on a campaign, which the old view never sends.
--
-- WHY: when a Facebook ad account gets disabled, the team opens a new one with
-- the same name plus a dot ("Blossom Beauty" -> "Blossom Beauty."). This view
-- matched the EXACT name only, and had no Business Name fallback, so the tab
-- showed $0 spend / $0 budget for Blossom Beauty (row 619) and for 5 more
-- Live clients whose Facebook account carries their Business Name while
-- Clients Master holds another ad account name (rows 117, 224, 571, 673, 683),
-- even though the Performance tab showed their spend.
--
-- WHAT CHANGED (only the account / business-name matching; tracked-campaign,
-- override, price and offer logic are untouched):
--   * Account FAMILY key = public.acct_norm(name): lowercase, runs of spaces
--     inside the name shrink to one space, and punctuation/spaces added at
--     the START or END of the name are removed. A dot or other punctuation in
--     the MIDDLE is not followed, and letters are never dropped.
--   * The per-account CTEs (incl, eff, spend7, spend14, spend30) are
--     byte-for-byte the old ones. New CTEs roll them up per family:
--     csall (all-time tracked spend, only used to pick the main account),
--     acctstatus + known (same tiers as performance_overview), fam_pick, fam.
--   * 7 / 14 / 30-day spend = SUM over every account in the family.
--   * Daily budget = the family's "front" account(s): ACTIVE in the 7-day tab
--     first, then any other open status in the 7-day tab. When EVERY account
--     in the family is dead, only ONE account is used (most 7-day spend, then
--     30-day, then all-time, then name), like the old one-account view.
--     Same rule as performance_overview, so both tabs agree.
--   * NEW: the same "Business Name -> ad account" fallback as
--     performance_overview: use the Ad account Name family unless only the
--     Business Name family has Facebook data.
--   * Deposit counts (d3..d30, deposits_all) and lead counts (l3..l30,
--     leads_all) match the Business Name by family too, so Business Name
--     spacing and edge punctuation are normalized there as well ("Pretty's
--     Brows and Ink." deposits now count for "Pretty's Brows and Ink").
--     Leads are first counted per raw name, then per family; deposits keep
--     count(DISTINCT payer) across the whole family.
--   * A family with ONE account and plain names gives exactly the old numbers.
--
-- Same 29 output columns, names, types and order as before (CREATE OR REPLACE
-- works; cpd_issues keeps working). No reloptions on this view, and
-- CREATE OR REPLACE keeps the existing grants.
CREATE OR REPLACE VIEW public.deposit_overview AS
 WITH bizfam AS MATERIALIZED (
         SELECT DISTINCT public.acct_norm(clients_master.data ->> 'Business Name'::text) AS fam
           FROM clients_master
          WHERE (lower(COALESCE(clients_master.data ->> 'Version'::text, ''::text)) ~~ '%v3%'::text OR lower(COALESCE(clients_master.data ->> 'Version'::text, ''::text)) ~~ '%v2.3%'::text) AND (lower(COALESCE(clients_master.data ->> 'col_1'::text, ''::text)) = ANY (ARRAY['live'::text, 'paused'::text])) AND public.acct_norm(clients_master.data ->> 'Business Name'::text) <> ''::text
        ), incl AS MATERIALIZED (
         SELECT lower(ws_trim(cm2.data ->> 'Account name'::text)) AS acct,
            regexp_replace(lower(COALESCE(cm2.data ->> 'Campaign name'::text, ''::text)), '[^a-z0-9]'::text, ''::text, 'g'::text) AS cnorm,
            bool_or(lower(COALESCE(cm2.data ->> 'Campaign configured status'::text, ''::text)) = 'active'::text) AS is_active
           FROM campaign_spent cm2
          WHERE (EXISTS ( SELECT 1
                   FROM tracked_campaigns tc
                  WHERE tc.pattern <> ''::text AND POSITION((tc.pattern) IN (regexp_replace(lower(COALESCE(cm2.data ->> 'Campaign name'::text, ''::text)), '[^a-z0-9]'::text, ''::text, 'g'::text))) > 0))
          GROUP BY (lower(ws_trim(cm2.data ->> 'Account name'::text))), (regexp_replace(lower(COALESCE(cm2.data ->> 'Campaign name'::text, ''::text)), '[^a-z0-9]'::text, ''::text, 'g'::text))
        ), eff AS MATERIALIZED (
         SELECT i.acct,
            i.cnorm,
            COALESCE(o.include, i.is_active) AS included
           FROM incl i
             LEFT JOIN campaign_overrides o ON o.account_key = i.acct AND o.campaign_norm = i.cnorm
        ), spend7 AS MATERIALIZED (
         SELECT lower(ws_trim(t.data ->> 'Account name'::text)) AS acct,
            sum(
                CASE
                    WHEN (t.data ->> 'Amount spent'::text) ~ '^-?\d+(\.\d+)?$'::text THEN (t.data ->> 'Amount spent'::text)::numeric
                    ELSE 0::numeric
                END) AS spent,
            sum(
                CASE
                    WHEN (t.data ->> 'Daily budget'::text) ~ '^-?\d+(\.\d+)?$'::text THEN (t.data ->> 'Daily budget'::text)::numeric
                    ELSE 0::numeric
                END) AS budget
           FROM cpl_7days t
             JOIN eff e ON e.acct = lower(ws_trim(t.data ->> 'Account name'::text)) AND e.cnorm = regexp_replace(lower(COALESCE(t.data ->> 'Campaign name'::text, ''::text)), '[^a-z0-9]'::text, ''::text, 'g'::text)
          WHERE e.included
          GROUP BY (lower(ws_trim(t.data ->> 'Account name'::text)))
        ), spend14 AS MATERIALIZED (
         SELECT lower(ws_trim(t.data ->> 'Account name'::text)) AS acct,
            sum(
                CASE
                    WHEN (t.data ->> 'Amount spent'::text) ~ '^-?\d+(\.\d+)?$'::text THEN (t.data ->> 'Amount spent'::text)::numeric
                    ELSE 0::numeric
                END) AS spent
           FROM cpl_14days t
             JOIN eff e ON e.acct = lower(ws_trim(t.data ->> 'Account name'::text)) AND e.cnorm = regexp_replace(lower(COALESCE(t.data ->> 'Campaign name'::text, ''::text)), '[^a-z0-9]'::text, ''::text, 'g'::text)
          WHERE e.included
          GROUP BY (lower(ws_trim(t.data ->> 'Account name'::text)))
        ), spend30 AS MATERIALIZED (
         SELECT lower(ws_trim(t.data ->> 'Account name'::text)) AS acct,
            sum(
                CASE
                    WHEN (t.data ->> 'Amount spent'::text) ~ '^-?\d+(\.\d+)?$'::text THEN (t.data ->> 'Amount spent'::text)::numeric
                    ELSE 0::numeric
                END) AS spent
           FROM cpl_30days t
             JOIN eff e ON e.acct = lower(ws_trim(t.data ->> 'Account name'::text)) AND e.cnorm = regexp_replace(lower(COALESCE(t.data ->> 'Campaign name'::text, ''::text)), '[^a-z0-9]'::text, ''::text, 'g'::text)
          WHERE e.included
          GROUP BY (lower(ws_trim(t.data ->> 'Account name'::text)))
        ), csall AS MATERIALIZED (
         SELECT i.acct,
            sum(
                CASE
                    WHEN (t.data ->> 'Amount spent'::text) ~ '^-?\d+(\.\d+)?$'::text THEN (t.data ->> 'Amount spent'::text)::numeric
                    ELSE 0::numeric
                END) AS spent_all
           FROM campaign_spent t
             JOIN incl i ON i.acct = lower(ws_trim(t.data ->> 'Account name'::text)) AND i.cnorm = regexp_replace(lower(COALESCE(t.data ->> 'Campaign name'::text, ''::text)), '[^a-z0-9]'::text, ''::text, 'g'::text)
          GROUP BY i.acct
        ), acctstatus AS MATERIALIZED (
         SELECT lower(ws_trim(cpl_7days.data ->> 'Account name'::text)) AS acct,
            mode() WITHIN GROUP (ORDER BY (NULLIF(cpl_7days.data ->> 'Account status'::text, ''::text))) AS acct_status
           FROM cpl_7days
          WHERE COALESCE(cpl_7days.data ->> 'Account name'::text, ''::text) <> ''::text
          GROUP BY (lower(ws_trim(cpl_7days.data ->> 'Account name'::text)))
        ), known AS MATERIALIZED (
         SELECT k.acct
           FROM ( SELECT lower(ws_trim(t.data ->> 'Account name'::text)) AS acct
                   FROM campaign_spent t
                UNION
                 SELECT lower(ws_trim(t.data ->> 'Account name'::text)) AS lower
                   FROM cpl_7days t
                UNION
                 SELECT lower(ws_trim(t.data ->> 'Account name'::text)) AS lower
                   FROM cpl_14days t
                UNION
                 SELECT lower(ws_trim(t.data ->> 'Account name'::text)) AS lower
                   FROM cpl_30days t) k
          WHERE k.acct IS NOT NULL AND k.acct <> ''::text
        ), acct_fam AS MATERIALIZED (
         SELECT k.acct,
            public.acct_norm(k.acct) AS fam
           FROM known k
        ), fam_pick AS MATERIALIZED (
         SELECT r.acct,
            r.fam,
            r.rn = 1 OR r.tier < 3 AND r.tier = r.best_tier AS front
           FROM ( SELECT a.acct,
                    a.fam,
                    a.tier,
                    min(a.tier) OVER (PARTITION BY a.fam) AS best_tier,
                    row_number() OVER (PARTITION BY a.fam ORDER BY a.tier, (COALESCE(spend7.spent, 0::numeric)) DESC, (COALESCE(spend30.spent, 0::numeric)) DESC, (COALESCE(csall.spent_all, 0::numeric)) DESC, a.acct) AS rn
                   FROM ( SELECT k.acct,
                            k.fam,
                                CASE
                                    WHEN upper(s.acct_status) = 'ACTIVE'::text THEN 1
                                    WHEN s.acct IS NOT NULL AND (upper(COALESCE(s.acct_status, ''::text)) <> ALL (ARRAY['DISABLED'::text, 'CLOSED'::text, 'PENDING_CLOSURE'::text, 'ANY_CLOSED'::text])) THEN 2
                                    ELSE 3
                                END AS tier
                           FROM acct_fam k
                             LEFT JOIN acctstatus s ON s.acct = k.acct) a
                     LEFT JOIN spend7 ON spend7.acct = a.acct
                     LEFT JOIN spend30 ON spend30.acct = a.acct
                     LEFT JOIN csall ON csall.acct = a.acct
                  WHERE a.fam <> ''::text) r
        ), fam AS MATERIALIZED (
         SELECT p.fam,
            sum(spend7.spent) AS spent7,
            sum(spend14.spent) AS spent14,
            sum(spend30.spent) AS spent30,
            sum(spend7.budget) FILTER (WHERE p.front) AS budget
           FROM fam_pick p
             LEFT JOIN spend7 ON spend7.acct = p.acct
             LEFT JOIN spend14 ON spend14.acct = p.acct
             LEFT JOIN spend30 ON spend30.acct = p.acct
          GROUP BY p.fam
        ), dx AS MATERIALIZED (
         SELECT x.biz,
            x.contact,
            x.d
           FROM ( SELECT lower(ws_trim(dp.data ->> 'Business Name'::text)) AS biz,
                    COALESCE(NULLIF(lower(ws_trim(dp.data ->> 'Email'::text)), ''::text), NULLIF(lower(ws_trim(dp.data ->> 'Full Name'::text)), ''::text), 'row:'::text || (dp.data ->> 'row_number'::text)) AS contact,
                        CASE
                            WHEN (dp.data ->> 'Date'::text) ~ '^\d{1,2}/\d{1,2}/\d{4}$'::text AND split_part(dp.data ->> 'Date'::text, '/'::text, 2)::integer <= 12 THEN to_date(dp.data ->> 'Date'::text, 'DD/MM/YYYY'::text)
                            ELSE NULL::date
                        END AS d
                   FROM deposits dp) x
          WHERE x.d IS NOT NULL
        ), dxfam AS MATERIALIZED (
         -- One family key per distinct deposit Business Name. MATERIALIZED so
         -- acct_norm runs once per name and the join below compares stored
         -- text (whatever join type the planner picks).
         SELECT dx.biz,
            public.acct_norm(dx.biz) AS fam
           FROM dx
          GROUP BY dx.biz
        ), dep AS MATERIALIZED (
         SELECT bf.fam AS biz,
            count(DISTINCT x.contact) FILTER (WHERE x.d >= (CURRENT_DATE - '3 days'::interval)) AS d3,
            count(DISTINCT x.contact) FILTER (WHERE x.d >= (CURRENT_DATE - '7 days'::interval)) AS d7,
            count(DISTINCT x.contact) FILTER (WHERE x.d >= (CURRENT_DATE - '14 days'::interval)) AS d14,
            count(DISTINCT x.contact) FILTER (WHERE x.d >= (CURRENT_DATE - '30 days'::interval)) AS d30,
            count(DISTINCT x.contact) AS deposits_all
           FROM dx x
             JOIN dxfam s ON s.biz = x.biz
             JOIN bizfam bf ON bf.fam = s.fam
          GROUP BY bf.fam
        ), lraw AS MATERIALIZED (
         -- Leads counted per raw Business Name first (acct_norm then runs once
         -- per name, not once per lead row). MATERIALIZED so the join to bizfam
         -- in lwin compares stored text, not the regex once per pair.
         -- OFFSET 0 keeps the lead date parsed ONCE per row; without it
         -- Postgres re-parses it inside every FILTER (5 times per row).
         SELECT x.biz,
            public.acct_norm(x.biz) AS fam,
            count(*) FILTER (WHERE x.d >= (CURRENT_DATE - '3 days'::interval)) AS l3,
            count(*) FILTER (WHERE x.d >= (CURRENT_DATE - '7 days'::interval)) AS l7,
            count(*) FILTER (WHERE x.d >= (CURRENT_DATE - '14 days'::interval)) AS l14,
            count(*) FILTER (WHERE x.d >= (CURRENT_DATE - '30 days'::interval)) AS l30,
            count(*) AS leads_all
           FROM ( SELECT lower(ws_trim(lm.data ->> 'Business Name'::text)) AS biz,
                        CASE
                            WHEN (lm.data ->> 'col_6'::text) ~ '^\d{1,2}/\d{1,2}/\d{4}$'::text AND split_part(lm.data ->> 'col_6'::text, '/'::text, 2)::integer <= 12 THEN to_date(lm.data ->> 'col_6'::text, 'DD/MM/YYYY'::text)
                            WHEN (lm.data ->> 'Date'::text) ~ '^\d{1,2}/\d{1,2}/\d{4}$'::text AND split_part(lm.data ->> 'Date'::text, '/'::text, 2)::integer <= 12 THEN to_date(lm.data ->> 'Date'::text, 'DD/MM/YYYY'::text)
                            ELSE NULL::date
                        END AS d
                   FROM leads_master lm
                 OFFSET 0) x
          WHERE x.d IS NOT NULL
          GROUP BY x.biz
        ), lwin AS MATERIALIZED (
         SELECT bf.fam AS biz,
            sum(r.l3)::bigint AS l3,
            sum(r.l7)::bigint AS l7,
            sum(r.l14)::bigint AS l14,
            sum(r.l30)::bigint AS l30,
            sum(r.leads_all)::bigint AS leads_all
           FROM lraw r
             JOIN bizfam bf ON bf.fam = r.fam
          GROUP BY bf.fam
        ), pr AS MATERIALIZED (
         SELECT lower(ws_trim(v3_pricing.data ->> 'OWNER/BUSINESS'::text)) AS k,
            NULLIF(ws_trim(v3_pricing.data ->> 'ORIGINAL PRICE'::text), ''::text) AS original_price,
            NULLIF(ws_trim(v3_pricing.data ->> 'DISCOUNTED PRICE'::text), ''::text) AS discounted_price,
            NULLIF(ws_trim(v3_pricing.data ->> 'OFFER'::text), ''::text) AS offer
           FROM v3_pricing
          WHERE COALESCE(v3_pricing.data ->> 'OWNER/BUSINESS'::text, ''::text) <> ''::text
        ), base AS MATERIALIZED (
         SELECT b0.sheet_row,
            b0.data,
                CASE
                    WHEN (EXISTS ( SELECT 1
                       FROM fam f
                      WHERE f.fam = b0.ad_fam)) OR NOT (EXISTS ( SELECT 1
                       FROM fam f
                      WHERE f.fam = b0.biz_fam)) THEN b0.ad_fam
                    ELSE b0.biz_fam
                END AS fam_key,
            b0.biz_fam
           FROM ( SELECT cm.sheet_row,
                    cm.data,
                    public.acct_norm(COALESCE(NULLIF(cm.data ->> 'Ad account Name'::text, ''::text), NULLIF(cm.data ->> 'Ad Account Name'::text, ''::text), cm.data ->> 'Business Name'::text)) AS ad_fam,
                    public.acct_norm(cm.data ->> 'Business Name'::text) AS biz_fam
                   FROM clients_master cm
                  WHERE (lower(COALESCE(cm.data ->> 'Version'::text, ''::text)) ~~ '%v3%'::text OR lower(COALESCE(cm.data ->> 'Version'::text, ''::text)) ~~ '%v2.3%'::text) AND (lower(COALESCE(cm.data ->> 'col_1'::text, ''::text)) = ANY (ARRAY['live'::text, 'paused'::text]))) b0
        )
 SELECT b.sheet_row,
    b.data ->> 'col_1'::text AS client_status,
    b.data ->> 'Owner Full Name'::text AS owner_name,
    COALESCE(NULLIF(b.data ->> 'Ad account Name'::text, ''::text), NULLIF(b.data ->> 'Ad Account Name'::text, ''::text), b.data ->> 'Business Name'::text) AS ad_account_name,
    b.data ->> 'Version'::text AS version,
    b.data ->> 'Assigned'::text AS assigned,
    b.data ->> 'Media Buyer'::text AS media_buyer,
    COALESCE(f.budget, 0::numeric) AS daily_budget,
    COALESCE(dep.d3, 0::bigint) AS d3,
    COALESCE(dep.d7, 0::bigint) AS d7,
    COALESCE(dep.d14, 0::bigint) AS d14,
    COALESCE(dep.d30, 0::bigint) AS d30,
    round(COALESCE(f.spent7, 0::numeric), 2) AS spent7,
    round(COALESCE(f.spent14, 0::numeric), 2) AS spent14,
    round(COALESCE(f.spent30, 0::numeric), 2) AS spent30,
        CASE
            WHEN COALESCE(dep.d7, 0::bigint) > 0 THEN round(COALESCE(f.spent7, 0::numeric) / dep.d7::numeric, 2)
            ELSE NULL::numeric
        END AS cpd7,
        CASE
            WHEN COALESCE(dep.d14, 0::bigint) > 0 THEN round(COALESCE(f.spent14, 0::numeric) / dep.d14::numeric, 2)
            ELSE NULL::numeric
        END AS cpd14,
        CASE
            WHEN COALESCE(dep.d30, 0::bigint) > 0 THEN round(COALESCE(f.spent30, 0::numeric) / dep.d30::numeric, 2)
            ELSE NULL::numeric
        END AS cpd30,
    COALESCE(co.original_price, pr.original_price) AS original_price,
    COALESCE(co.discounted_price, pr.discounted_price) AS discounted_price,
    pr.offer,
    co.offer AS current_offer,
    COALESCE(lwin.leads_all, 0::bigint) AS leads_all,
    COALESCE(dep.deposits_all, 0::bigint) AS deposits_all,
    co.deposit_amount,
    COALESCE(lwin.l14, 0::bigint) AS l14,
    COALESCE(lwin.l30, 0::bigint) AS l30,
    COALESCE(lwin.l3, 0::bigint) AS l3,
    COALESCE(lwin.l7, 0::bigint) AS l7
   FROM base b
     LEFT JOIN dep ON dep.biz = b.biz_fam
     LEFT JOIN lwin ON lwin.biz = b.biz_fam
     LEFT JOIN fam f ON f.fam = b.fam_key
     LEFT JOIN pr ON pr.k = lower(ws_trim(b.data ->> 'Owner Full Name'::text)) OR pr.k = lower(ws_trim(b.data ->> 'Business Name'::text))
     LEFT JOIN client_offers co ON co.owner_key = lower(ws_trim(b.data ->> 'Owner Full Name'::text)) OR co.owner_key = lower(ws_trim(b.data ->> 'Business Name'::text));
