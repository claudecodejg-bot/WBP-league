-- =====================================================================
--  Let the admin correct a score
--
--  allow-members-enter-scores.sql already created the two policies for
--  this -- "Admins change match results" and "Admins remove match
--  results" -- and its own header says only an admin can edit or delete
--  a result once it is in. But the grant line beneath them reads:
--
--      grant select, insert on public.matches to authenticated;
--
--  Table grants sit in FRONT of row-level security, so a role with no
--  UPDATE grant never reaches the policy that would have allowed it.
--  Both policies have therefore been unreachable since the day they were
--  written, and the Delete button on the admin page has been dead the
--  whole time. A wrong score could only be fixed by hand in SQL.
--
--  This adds the missing grants. It does NOT widen who may do it: the
--  policies still call auth_is_admin(), so a signed-in member who is not
--  an admin gets nothing new. Entering a result stays open to everyone.
--
--  Safe to re-run.
-- =====================================================================

begin;

-- The policies, recreated rather than assumed. A .sql file sitting in the
-- repo is no proof it was ever run against this database.
drop policy if exists "Admins change match results"  on public.matches;
create policy "Admins change match results" on public.matches
  for update to authenticated
  using (public.auth_is_admin()) with check (public.auth_is_admin());

drop policy if exists "Admins remove match results"  on public.matches;
create policy "Admins remove match results" on public.matches
  for delete to authenticated
  using (public.auth_is_admin());

-- The missing half.
grant select, insert, update, delete on public.matches to authenticated;

commit;

-- ---------------------------------------------------------------------
--  VERIFY -- run this after the COMMIT and read both results
-- ---------------------------------------------------------------------

-- 1. Expect four rows: INSERT, SELECT, UPDATE, DELETE.
select privilege_type
  from information_schema.role_table_grants
 where table_schema = 'public'
   and table_name   = 'matches'
   and grantee      = 'authenticated'
 order by privilege_type;

-- 2. Expect the update and delete policies, both guarded by auth_is_admin.
select polname,
       case polcmd when 'w' then 'UPDATE' when 'd' then 'DELETE'
                   when 'a' then 'INSERT' when 'r' then 'SELECT' else polcmd end as cmd
  from pg_policy
 where polrelid = 'public.matches'::regclass
 order by cmd, polname;
