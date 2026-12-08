-- =====================================================================
--  Take TRUNCATE away from the roles reachable over the internet
--
--  Supabase's default privileges grant ALL on every table in `public` to
--  both `anon` and `authenticated`. ALL is seven privileges, and the
--  three nobody ever thinks about are TRUNCATE, REFERENCES and TRIGGER.
--
--  TRUNCATE is the one that matters: **row-level security does not apply
--  to it**. Every policy on `matches` could be perfect and a single
--  TRUNCATE would still empty the table. The same is true of members,
--  availability, scheduled_matches and vinnys.
--
--  add-picks.sql already closed this on wager_offers and wager_fills, by
--  revoking ALL and granting back just select. Nothing else was ever
--  done, so the rest of the schema still has it.
--
--  Not reachable today: PostgREST offers no way to issue a TRUNCATE, so
--  this is a latent hole rather than a live one. It is worth closing
--  because it costs nothing and does not depend on PostgREST never
--  gaining the feature.
--
--  On VIEWS the three privileges are close to meaningless -- Postgres
--  refuses TRUNCATE on a view whatever the grant says, and a foreign key
--  cannot reference one, so only TRIGGER means anything, and creating a
--  trigger needs DDL that PostgREST does not expose. They are revoked
--  anyway, because the tidy state is the one you can verify.
--
--  This revokes ONLY those three privileges. SELECT, INSERT, UPDATE and
--  DELETE are left exactly as they are on every table, so no policy, no
--  page and no RPC changes behaviour. That is deliberate: `revoke all`
--  followed by re-granting is how you take the site down by forgetting
--  one grant.
--
--  Run in the Supabase SQL editor. Safe to re-run.
-- =====================================================================

begin;

-- Driven off the catalogue rather than a hand-written list: this schema
-- has tables the repo never creates (matches, members, availability,
-- scheduled_matches, vinnys, member_seasons, reminder_log all predate it
-- or were made in the dashboard), and a list is a thing to forget.
--
-- pg_class, not pg_tables. The first run of this file used pg_tables and
-- left every view behind -- GRANT ALL hands a view the same seven table
-- privileges, and information_schema.role_table_grants reports views, so
-- the verify query below came back with v_court_results, v_pick_results
-- and the three settle views still listed. Nothing was actually exposed
-- by that (see the note at the top), but a verify that cannot reach zero
-- is a verify nobody reads twice.
--
--   r = table, p = partitioned table, v = view,
--   m = materialized view, f = foreign table
do $$
declare
  r record;
begin
  for r in
    select c.relname
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public'
       and c.relkind in ('r', 'p', 'v', 'm', 'f')
  loop
    execute format(
      'revoke truncate, references, trigger on public.%I from anon, authenticated',
      r.relname);
  end loop;
end $$;

-- And so a table made tomorrow doesn't arrive holding it again. "TABLES"
-- here covers views too. This applies to objects created by the role
-- running this statement, which in the SQL editor is the same role the
-- dashboard creates tables as.
alter default privileges in schema public
  revoke truncate, references, trigger on tables from anon, authenticated;

commit;

-- ---------------------------------------------------------------------
--  VERIFY
-- ---------------------------------------------------------------------

-- 1. Expect ZERO rows. Any row here is a table still handing TRUNCATE,
--    REFERENCES or TRIGGER to a role reachable from the internet.
select table_name, grantee, privilege_type
  from information_schema.role_table_grants
 where table_schema = 'public'
   and grantee in ('anon', 'authenticated')
   and privilege_type in ('TRUNCATE', 'REFERENCES', 'TRIGGER')
 order by table_name, grantee, privilege_type;

-- 2. The reads and writes the site actually needs, untouched. Expect
--    anon SELECT on the public tables, and authenticated with its
--    INSERT/UPDATE/DELETE where it had them before.
select table_name, grantee, string_agg(privilege_type, ', ' order by privilege_type) as privs
  from information_schema.role_table_grants
 where table_schema = 'public'
   and grantee in ('anon', 'authenticated')
 group by table_name, grantee
 order by table_name, grantee;
