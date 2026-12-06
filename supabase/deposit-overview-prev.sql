-- UNDO file for supabase/deposit-overview.sql.
-- This is the live definition of public.deposit_overview as it was on
-- 2026-12-06, read with pg_get_viewdef('deposit_overview'::regclass, true)
-- before the "ad account family" change (md5 of that text:
-- 7a1b43490b683ffde345e5b0b524fb7d; the text below the CREATE line is the
-- same, byte for byte). Run it in the SQL editor to go back.
-- Same columns, so CREATE OR REPLACE works and cpd_issues keeps working;
-- CREATE OR REPLACE keeps the existing grants (no reloptions on this view).
CREATE OR REPLACE VIEW public.deposit_overview AS
 WITH bizset AS MATERIALIZED (
         SELECT DISTINCT lower(ws_trim(clients_master.data ->> 'Business Name'::text)) AS biz
           FROM clients_master
          WHERE (lower(COALESCE(clients_master.data ->> 'Version'::text, ''::text)) ~~ '%v3%'::text OR lower(COALESCE(clients_master.data ->> 'Version'::text, ''::text)) ~~ '%v2.3%'::text) AND (lower(COALESCE(clients_master.data ->> 'col_1'::text, ''::text)) = ANY (ARRAY['live'::text, 'paused'::text])) AND COALESCE(clients_master.data ->> 'Business Name'::text, ''::text) <> ''::text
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
        ), dep AS MATERIALIZED (
         SELECT x.biz,
            count(DISTINCT x.contact) FILTER (WHERE x.d >= (CURRENT_DATE - '3 days'::interval)) AS d3,
            count(DISTINCT x.contact) FILTER (WHERE x.d >= (CURRENT_DATE - '7 days'::interval)) AS d7,
            count(DISTINCT x.contact) FILTER (WHERE x.d >= (CURRENT_DATE - '14 days'::interval)) AS d14,
            count(DISTINCT x.contact) FILTER (WHERE x.d >= (CURRENT_DATE - '30 days'::interval)) AS d30,
            count(DISTINCT x.contact) AS deposits_all
           FROM ( SELECT lower(ws_trim(dp.data ->> 'Business Name'::text)) AS biz,
                    COALESCE(NULLIF(lower(ws_trim(dp.data ->> 'Email'::text)), ''::text), NULLIF(lower(ws_trim(dp.data ->> 'Full Name'::text)), ''::text), 'row:'::text || (dp.data ->> 'row_number'::text)) AS contact,
                        CASE
                            WHEN (dp.data ->> 'Date'::text) ~ '^\d{1,2}/\d{1,2}/\d{4}$'::text AND split_part(dp.data ->> 'Date'::text, '/'::text, 2)::integer <= 12 THEN to_date(dp.data ->> 'Date'::text, 'DD/MM/YYYY'::text)
                            ELSE NULL::date
                        END AS d
                   FROM deposits dp
                     JOIN bizset bs ON bs.biz = lower(ws_trim(dp.data ->> 'Business Name'::text))) x
          WHERE x.d IS NOT NULL
          GROUP BY x.biz
        ), lwin AS MATERIALIZED (
         SELECT x.biz,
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
                     JOIN bizset bs ON bs.biz = lower(ws_trim(lm.data ->> 'Business Name'::text))) x
          WHERE x.d IS NOT NULL
          GROUP BY x.biz
        ), pr AS MATERIALIZED (
         SELECT lower(ws_trim(v3_pricing.data ->> 'OWNER/BUSINESS'::text)) AS k,
            NULLIF(ws_trim(v3_pricing.data ->> 'ORIGINAL PRICE'::text), ''::text) AS original_price,
            NULLIF(ws_trim(v3_pricing.data ->> 'DISCOUNTED PRICE'::text), ''::text) AS discounted_price,
            NULLIF(ws_trim(v3_pricing.data ->> 'OFFER'::text), ''::text) AS offer
           FROM v3_pricing
          WHERE COALESCE(v3_pricing.data ->> 'OWNER/BUSINESS'::text, ''::text) <> ''::text
        ), base AS MATERIALIZED (
         SELECT cm.sheet_row,
            cm.data,
            lower(ws_trim(COALESCE(NULLIF(cm.data ->> 'Ad account Name'::text, ''::text), NULLIF(cm.data ->> 'Ad Account Name'::text, ''::text), cm.data ->> 'Business Name'::text))) AS acct_key
           FROM clients_master cm
          WHERE (lower(COALESCE(cm.data ->> 'Version'::text, ''::text)) ~~ '%v3%'::text OR lower(COALESCE(cm.data ->> 'Version'::text, ''::text)) ~~ '%v2.3%'::text) AND (lower(COALESCE(cm.data ->> 'col_1'::text, ''::text)) = ANY (ARRAY['live'::text, 'paused'::text]))
        )
 SELECT b.sheet_row,
    b.data ->> 'col_1'::text AS client_status,
    b.data ->> 'Owner Full Name'::text AS owner_name,
    COALESCE(NULLIF(b.data ->> 'Ad account Name'::text, ''::text), NULLIF(b.data ->> 'Ad Account Name'::text, ''::text), b.data ->> 'Business Name'::text) AS ad_account_name,
    b.data ->> 'Version'::text AS version,
    b.data ->> 'Assigned'::text AS assigned,
    b.data ->> 'Media Buyer'::text AS media_buyer,
    COALESCE(spend7.budget, 0::numeric) AS daily_budget,
    COALESCE(dep.d3, 0::bigint) AS d3,
    COALESCE(dep.d7, 0::bigint) AS d7,
    COALESCE(dep.d14, 0::bigint) AS d14,
    COALESCE(dep.d30, 0::bigint) AS d30,
    round(COALESCE(spend7.spent, 0::numeric), 2) AS spent7,
    round(COALESCE(spend14.spent, 0::numeric), 2) AS spent14,
    round(COALESCE(spend30.spent, 0::numeric), 2) AS spent30,
        CASE
            WHEN COALESCE(dep.d7, 0::bigint) > 0 THEN round(COALESCE(spend7.spent, 0::numeric) / dep.d7::numeric, 2)
            ELSE NULL::numeric
        END AS cpd7,
        CASE
            WHEN COALESCE(dep.d14, 0::bigint) > 0 THEN round(COALESCE(spend14.spent, 0::numeric) / dep.d14::numeric, 2)
            ELSE NULL::numeric
        END AS cpd14,
        CASE
            WHEN COALESCE(dep.d30, 0::bigint) > 0 THEN round(COALESCE(spend30.spent, 0::numeric) / dep.d30::numeric, 2)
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
     LEFT JOIN dep ON dep.biz = lower(ws_trim(b.data ->> 'Business Name'::text))
     LEFT JOIN lwin ON lwin.biz = lower(ws_trim(b.data ->> 'Business Name'::text))
     LEFT JOIN spend7 ON spend7.acct = b.acct_key
     LEFT JOIN spend14 ON spend14.acct = b.acct_key
     LEFT JOIN spend30 ON spend30.acct = b.acct_key
     LEFT JOIN pr ON pr.k = lower(ws_trim(b.data ->> 'Owner Full Name'::text)) OR pr.k = lower(ws_trim(b.data ->> 'Business Name'::text))
     LEFT JOIN client_offers co ON co.owner_key = lower(ws_trim(b.data ->> 'Owner Full Name'::text)) OR co.owner_key = lower(ws_trim(b.data ->> 'Business Name'::text));
