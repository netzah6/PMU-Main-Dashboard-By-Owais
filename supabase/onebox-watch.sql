-- How far each anonymous visitor got on the artist page and its video
-- (owner yes 01/01/2027, INBOX 467). No name, phone or email. Applied 01/01/2027.
create table if not exists public.onebox_watch (
  slug text not null,
  visitor_id text not null,
  created_at timestamptz not null default now(),
  path text check (path in ('quick','discovery')),
  survey_at timestamptz,
  video_at timestamptz,
  play_at timestamptz,
  max_sec integer not null default 0 check (max_sec between 0 and 3600),
  booked_at timestamptz,
  skip boolean not null default false,
  primary key (slug, visitor_id)
);
alter table public.onebox_watch enable row level security;
revoke all on public.onebox_watch from anon, authenticated;
grant select, insert, update, delete on public.onebox_watch to service_role;
