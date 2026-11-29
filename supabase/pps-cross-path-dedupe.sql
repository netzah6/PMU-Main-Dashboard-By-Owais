-- One lead, one bill ACROSS billing paths (owner rules 09/01/2026 "initial
-- session only, touch-ups never bill" and 11/04/2026 "one lead, one bill";
-- bug proven 11/29/2026).
-- APPLIED 11/29/2026 (owner OK) as migration pps_cross_path_dedupe. Ready-to-charge list identical before/after (1,418 rows, 150 owners).
--
-- A lead can show up in several billing paths over time: calendar
-- (cal:<appt>), self-booked / Session Done (opp:<opp>), deposit (d_<hash>) and
-- chat (chat:<conversation>, chat:dc:<opp>). The chat rule (pps-chat-dedupe.sql)
-- only knew CHAT bills, so a lead billed on the calendar or as self-booked came
-- back as a new, unbilled row on another path:
--   * calendar charge, then the deposit row matched the lead later: 6 visits
--     billed twice on 11/09 (Square paid both times);
--   * calendar charge 11/23, then Session Done 11/25: re-listed (voided by hand
--     11/29);
--   * chat bill + the deposit row of the same (rescheduled) booking: billed
--     twice in one Square payment on 10/26.
-- Live GHL check 11/29: each of those leads has ONE real appointment, and it is
-- the appointment that was already billed.
--
-- Rule:
--   * A lead with a live bill (ppa_charges charged and not voided) on the
--     calendar, self-booked or chat path gets no OTHER calendar or self-booked
--     row (the chat rule, widened from chat bills to every bill). Her later
--     appointments are touch-ups or second appointments, which never bill
--     (the calendar view has always billed only a lead's first appointment).
--   * Her deposit row is the same visit when the deposit was paid on or before
--     the time the bill covers (the later of the charge time and the billed
--     appointment's start; for a chat bill the day after the chat-booked date).
--     Such a served / past-due, uncharged deposit becomes 'duplicate', which no
--     path charges. A deposit paid AFTER the bill is a new paid booking and
--     still bills once ("deposits bill once each").
--   * A charged calendar or self-booked row stays in its view when the lead
--     later moves stage (Session Done, or out of Session Done). Before, the
--     wrong re-listed row was the only thing that kept her in these views, and
--     the AI session check and the "Booked in chat" panel read the views to
--     skip leads already billed.
-- Voiding the bill brings the other rows back, as before.
-- Already-charged rows never change: history stays, nothing is credited.
--
-- Dry run 11/29/2026 (read-only, all owners): ready to charge 1,418 before and
-- after, 0 owners change, 0 deposit status changes. Only 3 already-decided rows
-- move: one charged calendar row and one charged self-booked row come back
-- into their lists, and the hand-voided re-listed self-booked row leaves its
-- list. Replayed on history it stops exactly the 7 visits paid twice and the
-- 11/25 re-listed row. Speed (EXPLAIN ANALYZE): calendar + self-booked 1.0 s
-- (2.1 s today), deposit view 0.29 s (0.15 s today).
--
-- Columns and their order are unchanged in every replaced view, so
-- ppa_billing_summary, the billing tab, the drill-down, the Charge button, the
-- Monday auto-charge, the AI session check and the chat panel keep working.
-- create or replace keeps their grants.

-- 1) Every live bill of a lead on the calendar, self-booked or chat path, with
--    the time it covers. A few dozen rows, joined by primary key.
create or replace view ppa_billed_shows as
  select c.appt_id, c.owner_key, a.contact_id,
         coalesce(c.charged_at, c.updated_at) as billed_at,
         greatest(coalesce(c.charged_at, c.updated_at), a.start_time) as covered_until
    from ppa_charges c
    join ghl_appointments a on a.id = substr(c.appt_id, 5)
   where c.appt_id like 'cal:%' and c.charged and not coalesce(c.excluded, false) and a.contact_id is not null
  union all
  select c.appt_id, c.owner_key, o.contact_id,
         coalesce(c.charged_at, c.updated_at), coalesce(c.charged_at, c.updated_at)
    from ppa_charges c
    join ghl_opportunities o on o.id = substr(c.appt_id, 5)
   where c.appt_id like 'opp:%' and c.charged and not coalesce(c.excluded, false) and o.contact_id is not null
  union all
  -- chat bill: the lead from its chat flag, else from the conversation itself
  -- (a bill made by hand has no flag)
  select c.appt_id, c.owner_key, coalesce(f.contact_id, g.contact_id),
         coalesce(c.charged_at, c.updated_at),
         greatest(coalesce(c.charged_at, c.updated_at), (f.detected_date + 1)::timestamptz)
    from ppa_charges c
    left join ppa_chat_flags f on f.conversation_id = substr(c.appt_id, 6)
    left join ghl_conversations g on g.id = substr(c.appt_id, 6)
   where c.appt_id like 'chat:%' and c.appt_id not like 'chat:dc:%'
     and c.charged and not coalesce(c.excluded, false)
     and coalesce(f.contact_id, g.contact_id) is not null
  union all
  select c.appt_id, c.owner_key, o.contact_id,
         coalesce(c.charged_at, c.updated_at), coalesce(c.charged_at, c.updated_at)
    from ppa_charges c
    join ghl_opportunities o on o.id = substr(c.appt_id, 9)
   where c.appt_id like 'chat:dc:%' and c.charged and not coalesce(c.excluded, false) and o.contact_id is not null;
-- Server only, like the other billing views (ppa-views-lockdown.sql).
revoke all on ppa_billed_shows from anon, authenticated;

-- 2) Leads already billed. Same name and column as before (the AI session
--    check reads it to skip leads already billed), now every path, not only
--    chat. The calendar and self-booked views use it below.
create or replace view ppa_chat_billed_contacts as
  select distinct b.contact_id from ppa_billed_shows b;
revoke all on ppa_chat_billed_contacts from anon, authenticated;

-- 3) Deposit rows that are the same visit as a show billed on another path:
--    same lead (ppa_dep_contact_match, email or name, same studio) and the
--    deposit was paid on or before the time the bill covers.
--    covered_by = the bill (for audits).
create or replace view ppa_same_visit_rows as
  select r.appt_id, b.appt_id as covered_by
    from ppa_billed_shows b
    join ghl_contacts gc on gc.id = b.contact_id
    join ppa_deposit_facts f on f.owner_key = gc.owner_key
    join (select distinct on (x.appt_id) x.appt_id, x.contact_name, x.email, x.deposit_date
            from ppa_deposit_rows x order by x.appt_id) r on r.appt_id = f.appt_id
   where ppa_dep_contact_match(r.email, r.contact_name, gc.email, gc.contact_name)
     and coalesce(pps_parse_date(r.deposit_date), f.start_time) <= b.covered_until;
revoke all on ppa_same_visit_rows from anon, authenticated;

-- 4) Self-booked (Session Done) rows: body of pps-chat-dedupe.sql. One change:
--    a charged row stays when the lead leaves the Session Done / 5-star stage.
create or replace view ppa_selfbooked as
  select ('opp:'::text || o.id) as appt_id,
    o.owner_key,
    o.id as opp_id,
    o.contact_id,
    coalesce(nullif(c.contact_name, ''::text), nullif(o.name, ''::text), (o.raw #>> '{contact,name}'::text[]), (o.raw #>> '{contact,phone}'::text[])) as contact_name,
    coalesce(nullif(c.email, ''::text), (o.raw #>> '{contact,email}'::text[]), (o.raw #>> '{contact,phone}'::text[])) as email,
    m.stage_name,
    o.last_stage_change_at as done_at
  from ghl_opportunities o
    join ghl_stage_map m on m.location_id = o.location_id and m.stage_id = o.stage_id
    left join ghl_contacts c on c.id = o.contact_id
    left join ppa_config cfg on cfg.owner_key = o.owner_key
  where (m.stage_name ~* 'session[[:space:]]*(done|complete)'::text or m.stage_name ~* '(5|five)[[:space:]]*star|google[[:space:]]*review'::text
         or ('opp:' || o.id) in (select ch.appt_id from ppa_charges ch where ch.charged))
    and o.contact_id is not null
    and o.last_stage_change_at >= '2026-08-01 00:00:00+00'::timestamptz
    and (cfg.pps_start is null or o.last_stage_change_at >= cfg.pps_start)
    and not exists (select 1 from ppa_deposit_contacts_mv dc where dc.contact_id = o.contact_id)
    and (
      not exists (select 1 from ppa_chat_billed_contacts b where b.contact_id = o.contact_id)
      or exists (select 1 from ppa_charges own where own.appt_id = 'opp:' || o.id and own.charged)
    );

-- 5) Calendar rows: body of pps-chat-dedupe.sql. One change: a charged row
--    stays when the lead moves to Session Done / 5 stars.
create or replace view ppa_calendar_booked as
  select distinct on (a.contact_id) ('cal:'::text || a.id) as appt_id,
    a.owner_key,
    a.contact_id,
    a.start_time,
    a.status,
    a.title,
    c.contact_name,
    c.email
  from ghl_appointments a
    left join ghl_contacts c on c.id = a.contact_id
    left join ppa_config cfg on cfg.owner_key = a.owner_key
  where a.start_time >= '2026-08-01 00:00:00+00'::timestamptz
    and (cfg.pps_start is null or a.start_time >= cfg.pps_start)
    and coalesce(a.status, ''::text) ~* '^(confirmed|showed|new)$'::text
    and not exists (select 1 from ppa_deposit_contacts_mv dc where dc.contact_id = a.contact_id)
    and (
      not exists (
        select 1 from ghl_opportunities o
          join ghl_stage_map m on m.location_id = o.location_id and m.stage_id = o.stage_id
        where o.contact_id = a.contact_id
          and (m.stage_name ~* 'session[[:space:]]*(done|complete)'::text or m.stage_name ~* '(5|five)[[:space:]]*star|google[[:space:]]*review'::text)
      )
      or ('cal:' || a.id) in (select ch.appt_id from ppa_charges ch where ch.charged)
    )
    and (
      not exists (select 1 from ppa_chat_billed_contacts b where b.contact_id = a.contact_id)
      or exists (select 1 from ppa_charges own where own.appt_id = 'cal:' || a.id and own.charged)
    )
  order by a.contact_id, a.start_time;

-- 6) Deposit rows: body of pps-one-fee-per-visit.sql + xdup. A served / past-due
--    deposit that is not charged and is the same visit as a show billed on the
--    calendar, self-booked or chat path becomes 'duplicate'.
create or replace view ppa_deposit_billing as
 WITH base AS (
   SELECT f.appt_id, f.owner_key, f.stage_name, f.is_session_done, f.is_five_star, f."position", f.start_time, f.appt_status,
     CASE
       WHEN cfg.pps_start IS NOT NULL
        AND COALESCE(f.start_time, (SELECT pps_parse_date(r.deposit_date) FROM ppa_deposit_rows r WHERE r.appt_id = f.appt_id LIMIT 1)) < cfg.pps_start
         THEN 'before_start'::text
       WHEN f.appt_id IN (SELECT rd.appt_id FROM ppa_refunded_deposits rd) THEN 'refunded'::text
       WHEN (f.is_session_done OR f.is_five_star) THEN 'served'::text
       WHEN ((f.start_time IS NOT NULL) AND (lower(COALESCE(f.appt_status, ''::text)) ~ 'cancel|noshow|no-show|invalid'::text)) THEN 'noshow'::text
       WHEN (f.stage_name ~* 'declin'::text) THEN 'declining'::text
       WHEN ((f.start_time IS NOT NULL) AND (f.start_time > now())) THEN 'upcoming'::text
       WHEN ((f.start_time IS NOT NULL) AND (f.start_time <= now())) THEN 'past_due'::text
       ELSE 'no_appt'::text
     END AS status0
   FROM ppa_deposit_facts f
   LEFT JOIN ppa_config cfg ON cfg.owner_key = f.owner_key
 ), lead AS (
   SELECT DISTINCT ON (r.appt_id) r.appt_id,
          lower(btrim(COALESCE(r.contact_name, ''))) AS nm,
          lower(btrim(COALESCE(r.email, ''))) AS em,
          pps_parse_date(r.deposit_date) AS dep_at
     FROM ppa_deposit_rows r
    ORDER BY r.appt_id
 ), cand AS (
   SELECT b.appt_id, b.owner_key, b.start_time, l.nm, l.em,
          ROW(NOT COALESCE(ch.charged, false), COALESCE(ch.excluded, false),
              CASE b.status0 WHEN 'served' THEN 0 WHEN 'past_due' THEN 0 WHEN 'upcoming' THEN 1 ELSE 2 END,
              COALESCE(l.dep_at, 'infinity'::timestamptz), b.appt_id) AS rk
     FROM base b
     JOIN lead l ON l.appt_id = b.appt_id
     LEFT JOIN ppa_charges ch ON ch.appt_id = b.appt_id
    WHERE b.start_time IS NOT NULL
      AND b.status0 NOT IN ('before_start', 'refunded')
 ), dup AS (
   SELECT DISTINCT me.appt_id
     FROM cand me
     JOIN cand o ON o.owner_key = me.owner_key AND o.start_time = me.start_time AND o.appt_id <> me.appt_id
                AND ((me.nm <> '' AND o.nm = me.nm) OR (me.em <> '' AND o.em = me.em))
    WHERE o.rk < me.rk
 ), xdup AS (
   SELECT s.appt_id
     FROM ppa_same_visit_rows s
     JOIN base b ON b.appt_id = s.appt_id
     LEFT JOIN ppa_charges ch ON ch.appt_id = s.appt_id
    WHERE b.status0 IN ('served', 'past_due')
      AND NOT COALESCE(ch.charged, false)
 )
 SELECT b.appt_id, b.owner_key, b.stage_name, b.is_session_done, b.is_five_star, b."position", b.start_time, b.appt_status,
        CASE WHEN b.appt_id IN (SELECT appt_id FROM dup) OR b.appt_id IN (SELECT appt_id FROM xdup) THEN 'duplicate'::text
             ELSE b.status0 END AS charge_status
   FROM base b;

-- Views stay server and signed-in only (see views-access-grants.sql).
revoke all on public.ppa_deposit_billing from anon;
