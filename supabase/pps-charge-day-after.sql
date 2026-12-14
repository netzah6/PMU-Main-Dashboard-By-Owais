-- PPS: a visit is billable only from the DAY AFTER the appointment, in the
-- artist's own time (owner, 12/14/2026): "we only want to charge the
-- permanent makeup artist the day after, so we can know it is a session done
-- for sure". Before this, a deposit visit turned "past_due" (billable) the
-- minute its start time passed, so the Monday 10 AM Pacific auto-charge (and
-- the Charge button) billed visits that were starting that same morning.
-- Example: Mary Roh (Tara Edge), appointment Mon 12/07 1:00 PM Eastern,
-- charged by the auto-charge Mon 12/07 10:00 AM Pacific — the exact start
-- minute. She had cancelled the day before; it ended as a no-show.
--
-- What changes:
--   * past_due needs the appointment's LOCAL day to be over. Same-day visits
--     stay "upcoming" until the next day, so every billing path (Ready count,
--     Charge button, Monday auto-charge) waits a day.
--   * The local day comes from the appointment's own GHL start time, which
--     carries the studio's UTC offset ("2026-12-07T13:00:00-05:00"). When the
--     offset is missing (old rows), Hawaii time (-10:00) is used: the latest
--     midnight in the US, so it never bills early.
--   * Nothing else moves: "Session Done" / 5-star (the artist marked it done)
--     is still billable at once, and cancelled / no-show / invalid still never
--     bill.
--
-- Views are re-created from their LIVE definitions (12/14/2026); the only
-- additions are the start_raw column at the END of ppa_deposit_appointment
-- and ppa_deposit_facts, and the day-over check in ppa_deposit_billing.

create or replace function pps_visit_day_over(st timestamptz, raw text, at_ts timestamptz default now())
returns boolean language sql stable as $$
  select case when st is null then false else
    ((st at time zone 'UTC') + o.off)::date < ((at_ts at time zone 'UTC') + o.off)::date end
  from (select case when coalesce(raw, '') ~ '[+-][0-9]{2}:[0-9]{2}$'
                    then right(raw, 6)::interval else interval '-10:00' end as off) o
$$;

create or replace view ppa_deposit_appointment as
 SELECT DISTINCT ON (r.appt_id) r.appt_id,
    cm.owner_key,
    a.start_time,
    a.status AS appt_status,
    a.title,
    (a.raw ->> 'startTime'::text) AS start_raw
   FROM (((ppa_deposit_rows r
     JOIN ( SELECT lower(regexp_replace(COALESCE((clients_master.data ->> 'Business Name'::text), ''::text), '[^a-zA-Z0-9]'::text, ''::text, 'g'::text)) AS biz_norm,
            lower(TRIM(BOTH FROM (clients_master.data ->> 'Owner Full Name'::text))) AS owner_key
           FROM clients_master
          WHERE (COALESCE((clients_master.data ->> 'Business Name'::text), ''::text) <> ''::text)) cm ON ((cm.biz_norm = r.biz_norm)))
     JOIN ghl_contacts c ON (((c.owner_key = cm.owner_key) AND ppa_dep_contact_match(r.email, r.contact_name, c.email, c.contact_name))))
     JOIN ghl_appointments a ON ((a.contact_id = c.id)))
  ORDER BY r.appt_id, a.start_time DESC NULLS LAST;

create or replace view ppa_deposit_facts as
 SELECT DISTINCT ON (r.appt_id) r.appt_id,
    cm.owner_key,
    s.stage_name,
    COALESCE(s.is_session_done, false) AS is_session_done,
    COALESCE(s.is_five_star, false) AS is_five_star,
    s."position",
    ap.start_time,
    ap.appt_status,
    ap.start_raw
   FROM (((ppa_deposit_rows r
     JOIN ( SELECT lower(regexp_replace(COALESCE((clients_master.data ->> 'Business Name'::text), ''::text), '[^a-zA-Z0-9]'::text, ''::text, 'g'::text)) AS biz_norm,
            lower(TRIM(BOTH FROM (clients_master.data ->> 'Owner Full Name'::text))) AS owner_key
           FROM clients_master
          WHERE (COALESCE((clients_master.data ->> 'Business Name'::text), ''::text) <> ''::text)) cm ON ((cm.biz_norm = r.biz_norm)))
     LEFT JOIN ppa_deposit_stage s ON ((s.appt_id = r.appt_id)))
     LEFT JOIN ppa_deposit_appointment ap ON ((ap.appt_id = r.appt_id)))
  ORDER BY r.appt_id, ap.start_time DESC NULLS LAST;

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
                    WHEN ((cfg.pps_start IS NOT NULL) AND (COALESCE(f.start_time, ( SELECT pps_parse_date(r.deposit_date) AS pps_parse_date
                       FROM ppa_deposit_rows r
                      WHERE (r.appt_id = f.appt_id)
                     LIMIT 1)) < cfg.pps_start)) THEN 'before_start'::text
                    WHEN (f.appt_id IN ( SELECT rd.appt_id
                       FROM ppa_refunded_deposits rd)) THEN 'refunded'::text
                    WHEN (f.is_session_done OR f.is_five_star) THEN 'served'::text
                    WHEN ((f.start_time IS NOT NULL) AND (lower(COALESCE(f.appt_status, ''::text)) ~ 'cancel|noshow|no-show|invalid'::text)) THEN 'noshow'::text
                    WHEN (f.stage_name ~* 'declin'::text) THEN 'declining'::text
                    -- Not billable until the visit's local day is over (12/14/2026).
                    WHEN ((f.start_time IS NOT NULL) AND NOT pps_visit_day_over(f.start_time, f.start_raw)) THEN 'upcoming'::text
                    WHEN (f.start_time IS NOT NULL) THEN 'past_due'::text
                    ELSE 'no_appt'::text
                END AS status0
           FROM (ppa_deposit_facts f
             LEFT JOIN ppa_config cfg ON ((cfg.owner_key = f.owner_key)))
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
            ROW((NOT COALESCE(ch.charged, false)), COALESCE(ch.excluded, false),
                CASE b_1.status0
                    WHEN 'served'::text THEN 0
                    WHEN 'past_due'::text THEN 0
                    WHEN 'upcoming'::text THEN 1
                    ELSE 2
                END, COALESCE(l.dep_at, 'infinity'::timestamp with time zone), b_1.appt_id) AS rk
           FROM ((base b_1
             JOIN lead l ON ((l.appt_id = b_1.appt_id)))
             LEFT JOIN ppa_charges ch ON ((ch.appt_id = b_1.appt_id)))
          WHERE ((b_1.start_time IS NOT NULL) AND (b_1.status0 <> ALL (ARRAY['before_start'::text, 'refunded'::text])))
        ), dup AS (
         SELECT DISTINCT me.appt_id
           FROM (cand me
             JOIN cand o ON (((o.owner_key = me.owner_key) AND (o.start_time = me.start_time) AND (o.appt_id <> me.appt_id) AND (((me.nm <> ''::text) AND (o.nm = me.nm)) OR ((me.em <> ''::text) AND (o.em = me.em))))))
          WHERE (o.rk < me.rk)
        ), xdup AS (
         SELECT s.appt_id
           FROM ((ppa_same_visit_rows s
             JOIN base b_1 ON ((b_1.appt_id = s.appt_id)))
             LEFT JOIN ppa_charges ch ON ((ch.appt_id = s.appt_id)))
          WHERE ((b_1.status0 = ANY (ARRAY['served'::text, 'past_due'::text])) AND (NOT COALESCE(ch.charged, false)))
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
            WHEN ((appt_id IN ( SELECT dup.appt_id
               FROM dup)) OR (appt_id IN ( SELECT xdup.appt_id
               FROM xdup))) THEN 'duplicate'::text
            ELSE status0
        END AS charge_status
   FROM base b;
