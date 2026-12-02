-- PPS: do not bill clients the artist added herself (12/02/2026, owner rule).
--
-- One studio's charge list held 7 "shows" that were the artist's own returning clients:
-- she typed them into her phone app and booked them by hand. GHL records who made
-- a contact in contact.createdBy (MOBILE_USER = phone app, WEB_USER = web app).
-- Our funnel, survey, ad forms and inbound texts never create contacts that way.
--
-- Owner: past charges stay as they are; the rule applies from 12/03/2026 on.
--
-- ghl_contacts.raw comes from the contacts search, which leaves createdBy out, and
-- the ingest overwrites raw - so who-made-it lives in its own table, filled by
-- ingestAppointments() (src/lib/ppa.ts) with one GET /contacts/{id} per contact.

create table if not exists public.ghl_contact_origin (
  contact_id        text primary key,
  location_id       text,
  created_by_source text,          -- MOBILE_USER, WEB_USER, SURVEY, CONVERSATIONS, INTEGRATION ...
  created_by_name   text,          -- the person, when a user made it
  checked_at        timestamptz not null default now()
);
alter table public.ghl_contact_origin enable row level security;
revoke all on public.ghl_contact_origin from anon, authenticated;

-- Contacts on calendar / done-stage rows from the cutoff on that have no origin yet.
create or replace function public.ppa_contact_origin_missing()
returns table(contact_id text, location_id text)
language sql stable security definer
as $$
  select distinct a.contact_id, a.location_id
  from ghl_appointments a
  where a.contact_id is not null and a.location_id is not null
    and a.start_time >= '2026-12-03 00:00:00+00'
    and not exists (select 1 from ghl_contact_origin g where g.contact_id = a.contact_id)
  union
  select distinct o.contact_id, o.location_id
  from ghl_opportunities o
  where o.contact_id is not null and o.location_id is not null
    and o.last_stage_change_at >= '2026-12-03 00:00:00+00'
    and not exists (select 1 from ghl_contact_origin g where g.contact_id = o.contact_id);
$$;
revoke all on function public.ppa_contact_origin_missing() from anon, authenticated;

create or replace view public.ppa_artist_added_contacts as
  select contact_id from public.ghl_contact_origin
  where created_by_source in ('MOBILE_USER', 'WEB_USER');
revoke all on public.ppa_artist_added_contacts from anon, authenticated;

-- Same view bodies as before + one rule: from the cutoff, skip artist-added
-- contacts unless that row was already charged.
create or replace view public.ppa_calendar_booked as
 SELECT DISTINCT ON (a.contact_id) 'cal:'::text || a.id AS appt_id,
    a.owner_key, a.contact_id, a.start_time, a.status, a.title, c.contact_name, c.email
   FROM ghl_appointments a
     LEFT JOIN ghl_contacts c ON c.id = a.contact_id
     LEFT JOIN ppa_config cfg ON cfg.owner_key = a.owner_key
  WHERE a.start_time >= '2026-08-01 00:00:00+00'::timestamp with time zone
    AND (cfg.pps_start IS NULL OR a.start_time >= cfg.pps_start)
    AND COALESCE(a.status, ''::text) ~* '^(confirmed|showed|new)$'::text
    AND NOT (EXISTS ( SELECT 1 FROM ppa_deposit_contacts_mv dc WHERE dc.contact_id = a.contact_id))
    AND (NOT (EXISTS ( SELECT 1 FROM ghl_opportunities o
             JOIN ghl_stage_map m ON m.location_id = o.location_id AND m.stage_id = o.stage_id
          WHERE o.contact_id = a.contact_id AND (m.stage_name ~* 'session[[:space:]]*(done|complete)'::text OR m.stage_name ~* '(5|five)[[:space:]]*star|google[[:space:]]*review'::text)))
      OR ('cal:'::text || a.id IN ( SELECT ch.appt_id FROM ppa_charges ch WHERE ch.charged)))
    AND (NOT (EXISTS ( SELECT 1 FROM ppa_chat_billed_contacts b WHERE b.contact_id = a.contact_id))
      OR (EXISTS ( SELECT 1 FROM ppa_charges own WHERE own.appt_id = ('cal:'::text || a.id) AND own.charged)))
    AND (a.start_time < '2026-12-03 00:00:00+00'::timestamp with time zone
      OR NOT (EXISTS ( SELECT 1 FROM ppa_artist_added_contacts x WHERE x.contact_id = a.contact_id))
      OR (EXISTS ( SELECT 1 FROM ppa_charges own WHERE own.appt_id = ('cal:'::text || a.id) AND own.charged)))
  ORDER BY a.contact_id, a.start_time;

create or replace view public.ppa_selfbooked as
 SELECT 'opp:'::text || o.id AS appt_id,
    o.owner_key, o.id AS opp_id, o.contact_id,
    COALESCE(NULLIF(c.contact_name, ''::text), NULLIF(o.name, ''::text), o.raw #>> '{contact,name}'::text[], o.raw #>> '{contact,phone}'::text[]) AS contact_name,
    COALESCE(NULLIF(c.email, ''::text), o.raw #>> '{contact,email}'::text[], o.raw #>> '{contact,phone}'::text[]) AS email,
    m.stage_name,
    o.last_stage_change_at AS done_at
   FROM ghl_opportunities o
     JOIN ghl_stage_map m ON m.location_id = o.location_id AND m.stage_id = o.stage_id
     LEFT JOIN ghl_contacts c ON c.id = o.contact_id
     LEFT JOIN ppa_config cfg ON cfg.owner_key = o.owner_key
  WHERE (m.stage_name ~* 'session[[:space:]]*(done|complete)'::text OR m.stage_name ~* '(5|five)[[:space:]]*star|google[[:space:]]*review'::text
      OR ('opp:'::text || o.id IN ( SELECT ch.appt_id FROM ppa_charges ch WHERE ch.charged)))
    AND o.contact_id IS NOT NULL
    AND o.last_stage_change_at >= '2026-08-01 00:00:00+00'::timestamp with time zone
    AND (cfg.pps_start IS NULL OR o.last_stage_change_at >= cfg.pps_start)
    AND NOT (EXISTS ( SELECT 1 FROM ppa_deposit_contacts_mv dc WHERE dc.contact_id = o.contact_id))
    AND (NOT (EXISTS ( SELECT 1 FROM ppa_chat_billed_contacts b WHERE b.contact_id = o.contact_id))
      OR (EXISTS ( SELECT 1 FROM ppa_charges own WHERE own.appt_id = ('opp:'::text || o.id) AND own.charged)))
    AND (o.last_stage_change_at < '2026-12-03 00:00:00+00'::timestamp with time zone
      OR NOT (EXISTS ( SELECT 1 FROM ppa_artist_added_contacts x WHERE x.contact_id = o.contact_id))
      OR (EXISTS ( SELECT 1 FROM ppa_charges own WHERE own.appt_id = ('opp:'::text || o.id) AND own.charged)));

revoke all on public.ppa_selfbooked, public.ppa_calendar_booked from anon, authenticated;
