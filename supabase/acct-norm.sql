-- public.acct_norm(text): the "ad account family" key (owner request
-- 2026-12-06). APPLY THIS FILE FIRST: performance-overview.sql and
-- deposit-overview.sql both call it.
--
-- WHY: when a Facebook ad account gets disabled, the team opens a new one with
-- the same name plus a dot ("Blossom Beauty" -> "Blossom Beauty."). Both
-- dashboard views now treat every name with the same family key as ONE client.
--
-- RULE: lowercase, runs of whitespace (spaces, tabs, new lines) inside the name
-- become one space, then every character that is not a letter or digit is
-- removed from the START and the END of the name. So "Blossom Beauty",
-- "Blossom Beauty.", " Blossom  Beauty. " and "Blossom Beauty" followed by an
-- invisible direction mark are one family. Punctuation in the MIDDLE of the
-- name is kept (only runs of spaces there shrink to one space), so
-- "Blossom.Beauty" or "Bella Ink LLC" stay separate names.
-- NULL gives '' (callers skip the empty key).
--
-- Written so Postgres can INLINE it (plain SQL, one expression, IMMUTABLE, not
-- STRICT, no SET clause): the views then run exactly the expression below, with
-- no per-row function-call cost. A "SET search_path" clause (the
-- public.health_biz pattern) would block inlining, so instead every call in
-- the body is schema-qualified with pg_catalog, which gives the same
-- protection against a hostile search_path.
--
-- Grants: the two views are not security_invoker, but Postgres checks EXECUTE
-- on functions against the role that queries the view. The dashboard reads the
-- views as authenticated (browser) and service_role (API routes); anon has no
-- access to either view, so it does not get this function either.
--
-- Re-runnable. The UNDO files for the two views do not use this function, so
-- it can stay after an undo (or: drop function public.acct_norm(text); after
-- both views are back on their -prev definitions).
create or replace function public.acct_norm(t text) returns text
language sql immutable parallel safe as $$
  select pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.lower(coalesce(t, '')), '\s+', ' ', 'g'), '^[^[:alnum:]]+|[^[:alnum:]]+$', '', 'g')
$$;

revoke execute on function public.acct_norm(text) from public, anon;
grant execute on function public.acct_norm(text) to authenticated, service_role;
