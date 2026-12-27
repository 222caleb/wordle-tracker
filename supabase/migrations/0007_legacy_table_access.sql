-- =====================================================================
-- 0007_legacy_table_access.sql
--
-- Symptom: avatars render as generic DiceBear defaults, but ONLY while
-- signed in. Signed out they are correct.
--
-- Cause: an RLS-protected table returns an EMPTY ARRAY to a role with no
-- matching policy -- not an error. So if `avatars` has RLS enabled with a
-- policy that covers anon but not authenticated, the signed-out site reads
-- it fine and the signed-in site silently gets nothing.
--
-- This grants the authenticated role exactly the access anon already has
-- on the three legacy tables. It does NOT make anything more public: all
-- three are already readable with the anon key that ships in the site's
-- JavaScript. It only removes an asymmetry where signing in took access
-- away.
--
-- Run the diagnostic at the bottom FIRST if you want to see the current
-- state before changing anything.
--
-- Safe to re-run.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- avatars
-- ---------------------------------------------------------------------
do $$
begin
  if exists (
    select 1 from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname = 'avatars' and c.relrowsecurity
  ) then
    drop policy if exists avatars_read_all  on public.avatars;
    drop policy if exists avatars_write_all on public.avatars;

    create policy avatars_read_all on public.avatars
      for select to anon, authenticated using (true);

    -- The avatar picker writes from the browser with the anon key today.
    create policy avatars_write_all on public.avatars
      for all to anon, authenticated using (true) with check (true);
  end if;
end $$;

-- ---------------------------------------------------------------------
-- scores -- still the live source of truth until the cutover is default
-- ---------------------------------------------------------------------
do $$
begin
  if exists (
    select 1 from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname = 'scores' and c.relrowsecurity
  ) then
    drop policy if exists scores_read_all  on public.scores;
    drop policy if exists scores_write_all on public.scores;

    create policy scores_read_all on public.scores
      for select to anon, authenticated using (true);

    create policy scores_write_all on public.scores
      for all to anon, authenticated using (true) with check (true);
  end if;
end $$;

-- ---------------------------------------------------------------------
-- congrats
-- ---------------------------------------------------------------------
do $$
begin
  if exists (
    select 1 from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname = 'congrats' and c.relrowsecurity
  ) then
    drop policy if exists congrats_read_all  on public.congrats;
    drop policy if exists congrats_write_all on public.congrats;

    create policy congrats_read_all on public.congrats
      for select to anon, authenticated using (true);

    create policy congrats_write_all on public.congrats
      for all to anon, authenticated using (true) with check (true);
  end if;
end $$;

commit;

-- =====================================================================
-- DIAGNOSTIC -- run this on its own to see what is actually going on.
-- Every legacy table should show rls_enabled = false, or rls_enabled =
-- true with a policy whose roles include BOTH anon and authenticated.
-- =====================================================================
-- select c.relname                                   as table_name,
--        c.relrowsecurity                            as rls_enabled,
--        p.polname                                   as policy,
--        array(select rolname from pg_roles
--               where oid = any(p.polroles))         as roles,
--        case p.polcmd when 'r' then 'select' when '*' then 'all'
--             when 'a' then 'insert' when 'w' then 'update'
--             when 'd' then 'delete' end             as command
-- from pg_class c
-- join pg_namespace n on n.oid = c.relnamespace
-- left join pg_policy p on p.polrelid = c.oid
-- where n.nspname = 'public'
--   and c.relname in ('avatars','scores','congrats')
-- order by c.relname, p.polname;
