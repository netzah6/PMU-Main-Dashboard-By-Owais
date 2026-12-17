-- "PPA since" = the day the client was BOOKED, not the visit day (owner, 12/17/2026).
--
-- Owner's words: "it only billing a client that we actually book them after that
-- date. If the PPS billing starts on December 1st and we book the client on
-- November 28th, that will not count. If that client booked on December 1st, then
-- it will count."
--
-- Before: the start date was compared with the VISIT date (deposit visits:
-- appointment start, or deposit date with no appointment; calendar visits:
-- appointment start; self-booked: the day the lead reached "session done").
-- So booked 11/28 for a 12/05 visit was billed.
--
-- Now, day level (booked ON the start day counts):
--   * deposit visits  → booked day = the day the deposit was paid (the booking
--     is real only with a deposit; a later re-booking of the same client does not
--     make her a new booking).
--   * calendar visits (no deposit) → the day the appointment was made in GHL.
--   * self-booked (session done, no deposit) → the day the appointment of that
--     visit was made; with no appointment on record, the old date (session done)
--     is kept, so nothing is dropped without proof.
-- Blank "PPA since" still means: bill all time. Nothing else changes.
--
-- Rebuilt from the LIVE definitions of 12/17/2026; only the start-date lines change.

-- Day of a GHL appointment's creation (raw dateAdded), UTC day.
create or replace function pps_appt_made_day(raw jsonb, fallback timestamptz)
returns date language sql stable as $$
  select coalesce(
    case when coalesce(raw->>'dateAdded','') <> '' then ((raw->>'dateAdded')::timestamptz)::date end,
    fallback::date)
$$;

-- 1) Deposit visits: before_start when the deposit was paid before the start day.
create or replace view ppa_deposit_billing as
 WITH base AS (
         SELECT f.appt_id,
            f.owner_key,
            f.stage_name,
            f.is_session_done,
            f.is_five_star,
            f."position",
            f.start_time,
            f.appt_status,
                CASE
                    WHEN cfg.pps_start IS NOT NULL AND COALESCE(( SELECT pps_parse_date(r.deposit_date) AS pps_parse_date
                       FROM ppa_deposit_rows r
                      WHERE r.appt_id = f.appt_id
                     LIMIT 1), f.start_time)::date < cfg.pps_start::date THEN 'before_start'::text
                    WHEN (f.appt_id IN ( SELECT rd.appt_id
                       FROM ppa_refunded_deposits rd)) THEN 'refunded'::text
                    WHEN f.is_session_done OR f.is_five_star THEN 'served'::text
                    WHEN f.start_time IS NOT NULL AND lower(COALESCE(f.appt_status, ''::text)) ~ 'cancel|noshow|no-show|invalid'::text THEN 'noshow'::text
                    WHEN f.stage_name ~* 'declin'::text THEN 'declining'::text
                    WHEN f.start_time IS NOT NULL AND
                    CASE
                        WHEN f.start_time > (now() - '24:00:00'::interval) THEN NOT pps_visit_day_over(f.start_time, ( SELECT a.raw ->> 'startTime'::text
                           FROM ghl_appointments a
                          WHERE a.owner_key = f.owner_key AND a.start_time = f.start_time
                          ORDER BY a.synced_at DESC NULLS LAST
                         LIMIT 1))
                        ELSE false
                    END THEN 'upcoming'::text
                    WHEN f.start_time IS NOT NULL THEN 'past_due'::text
                    ELSE 'no_appt'::text
                END AS status0
           FROM ppa_deposit_facts f
             LEFT JOIN ppa_config cfg ON cfg.owner_key = f.owner_key
        ), lead AS (
         SELECT DISTINCT ON (r.appt_id) r.appt_id,
            lower(btrim(COALESCE(r.contact_name, ''::text))) AS nm,
            lower(btrim(COALESCE(r.email, ''::text))) AS em,
            pps_parse_date(r.deposit_date) AS dep_at
           FROM ppa_deposit_rows r
          ORDER BY r.appt_id
        ), cand AS (
         SELECT b_1.appt_id,
            b_1.owner_key,
            b_1.start_time,
            l.nm,
            l.em,
            ROW(NOT COALESCE(ch.charged, false), COALESCE(ch.excluded, false),
                CASE b_1.status0
                    WHEN 'served'::text THEN 0
                    WHEN 'past_due'::text THEN 0
                    WHEN 'upcoming'::text THEN 1
                    ELSE 2
                END, COALESCE(l.dep_at, 'infinity'::timestamp with time zone), b_1.appt_id) AS rk
           FROM base b_1
             JOIN lead l ON l.appt_id = b_1.appt_id
             LEFT JOIN ppa_charges ch ON ch.appt_id = b_1.appt_id
          WHERE b_1.start_time IS NOT NULL AND (b_1.status0 <> ALL (ARRAY['before_start'::text, 'refunded'::text]))
        ), dup AS (
         SELECT DISTINCT me.appt_id
           FROM cand me
             JOIN cand o ON o.owner_key = me.owner_key AND o.start_time = me.start_time AND o.appt_id <> me.appt_id AND (me.nm <> ''::text AND o.nm = me.nm OR me.em <> ''::text AND o.em = me.em)
          WHERE o.rk < me.rk
        ), xdup AS (
         SELECT s.appt_id
           FROM ppa_same_visit_rows s
             JOIN base b_1 ON b_1.appt_id = s.appt_id
             LEFT JOIN ppa_charges ch ON ch.appt_id = s.appt_id
          WHERE (b_1.status0 = ANY (ARRAY['served'::text, 'past_due'::text])) AND NOT COALESCE(ch.charged, false)
        )
 SELECT appt_id,
    owner_key,
    stage_name,
    is_session_done,
    is_five_star,
    "position",
    start_time,
    appt_status,
        CASE
            WHEN (appt_id IN ( SELECT dup.appt_id
               FROM dup)) OR (appt_id IN ( SELECT xdup.appt_id
               FROM xdup)) THEN 'duplicate'::text
            ELSE status0
        END AS charge_status
   FROM base b;

-- 2) Calendar visits (no deposit): the day the appointment was made.
create or replace view ppa_calendar_booked as
 SELECT DISTINCT ON (a.contact_id) 'cal:'::text || a.id AS appt_id,
    a.owner_key,
    a.contact_id,
    a.start_time,
    a.status,
    a.title,
    c.contact_name,
    c.email
   FROM ghl_appointments a
     LEFT JOIN ghl_contacts c ON c.id = a.contact_id
     LEFT JOIN ppa_config cfg ON cfg.owner_key = a.owner_key
  WHERE a.start_time >= '2026-08-01 00:00:00+00'::timestamp with time zone AND (cfg.pps_start IS NULL OR pps_appt_made_day(a.raw, a.start_time) >= cfg.pps_start::date) AND COALESCE(a.status, ''::text) ~* '^(confirmed|showed|new)$'::text AND NOT (EXISTS ( SELECT 1
           FROM ppa_deposit_contacts_mv dc
          WHERE dc.contact_id = a.contact_id)) AND (NOT (EXISTS ( SELECT 1
           FROM ghl_opportunities o
             JOIN ghl_stage_map m ON m.location_id = o.location_id AND m.stage_id = o.stage_id
          WHERE o.contact_id = a.contact_id AND (m.stage_name ~* 'session[[:space:]]*(done|complete)'::text OR m.stage_name ~* '(5|five)[[:space:]]*star|google[[:space:]]*review'::text))) OR ('cal:'::text || a.id IN ( SELECT ch.appt_id
           FROM ppa_charges ch
          WHERE ch.charged))) AND (NOT (EXISTS ( SELECT 1
           FROM ppa_chat_billed_contacts b
          WHERE b.contact_id = a.contact_id)) OR (EXISTS ( SELECT 1
           FROM ppa_charges own
          WHERE own.appt_id = ('cal:'::text || a.id) AND own.charged))) AND (a.start_time < '2026-12-03 00:00:00+00'::timestamp with time zone OR NOT (EXISTS ( SELECT 1
           FROM ppa_artist_added_contacts x
          WHERE x.contact_id = a.contact_id)) OR (EXISTS ( SELECT 1
           FROM ppa_charges own
          WHERE own.appt_id = ('cal:'::text || a.id) AND own.charged)))
  ORDER BY a.contact_id, a.start_time;

-- 3) Self-booked (session done, no deposit): the day that visit's appointment was
--    made (latest appointment starting no later than a day after "done"); with
--    no appointment on record, the session-done day as before.
create or replace view ppa_selfbooked as
 SELECT 'opp:'::text || o.id AS appt_id,
    o.owner_key,
    o.id AS opp_id,
    o.contact_id,
    COALESCE(NULLIF(c.contact_name, ''::text), NULLIF(o.name, ''::text), o.raw #>> '{contact,name}'::text[], o.raw #>> '{contact,phone}'::text[]) AS contact_name,
    COALESCE(NULLIF(c.email, ''::text), o.raw #>> '{contact,email}'::text[], o.raw #>> '{contact,phone}'::text[]) AS email,
    m.stage_name,
    o.last_stage_change_at AS done_at
   FROM ghl_opportunities o
     JOIN ghl_stage_map m ON m.location_id = o.location_id AND m.stage_id = o.stage_id
     LEFT JOIN ghl_contacts c ON c.id = o.contact_id
     LEFT JOIN ppa_config cfg ON cfg.owner_key = o.owner_key
  WHERE (m.stage_name ~* 'session[[:space:]]*(done|complete)'::text OR m.stage_name ~* '(5|five)[[:space:]]*star|google[[:space:]]*review'::text OR ('opp:'::text || o.id IN ( SELECT ch.appt_id
           FROM ppa_charges ch
          WHERE ch.charged))) AND o.contact_id IS NOT NULL AND o.last_stage_change_at >= '2026-08-01 00:00:00+00'::timestamp with time zone AND (cfg.pps_start IS NULL OR COALESCE(( SELECT pps_appt_made_day(a.raw, a.start_time)
           FROM ghl_appointments a
          WHERE a.contact_id = o.contact_id AND a.start_time <= (o.last_stage_change_at + '1 day'::interval)
          ORDER BY a.start_time DESC
         LIMIT 1), o.last_stage_change_at::date) >= cfg.pps_start::date) AND NOT (EXISTS ( SELECT 1
           FROM ppa_deposit_contacts_mv dc
          WHERE dc.contact_id = o.contact_id)) AND (NOT (EXISTS ( SELECT 1
           FROM ppa_chat_billed_contacts b
          WHERE b.contact_id = o.contact_id)) OR (EXISTS ( SELECT 1
           FROM ppa_charges own
          WHERE own.appt_id = ('opp:'::text || o.id) AND own.charged))) AND (o.last_stage_change_at < '2026-12-03 00:00:00+00'::timestamp with time zone OR NOT (EXISTS ( SELECT 1
           FROM ppa_artist_added_contacts x
          WHERE x.contact_id = o.contact_id)) OR (EXISTS ( SELECT 1
           FROM ppa_charges own
          WHERE own.appt_id = ('opp:'::text || o.id) AND own.charged)));
