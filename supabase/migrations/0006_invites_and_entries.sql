-- =====================================================================
-- 0006_invites_and_entries.sql
--
-- 1. Closes a multi-tenant hole in the invites read policy.
-- 2. my_leagues(), so the client can find out which league it is in
--    without a join the policies make awkward.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 1. invites_read was `to authenticated using (true)`.
--
--    That let ANY signed-in user list EVERY invite code in the database,
--    for every league, including leagues they have nothing to do with.
--    Since redeem_invite only needs a code, that is a straight path into
--    any league on the instance: sign up, read the table, join whatever
--    you like. Fine for one family, a breach for a product.
--
--    Restricting this breaks nothing about joining. redeem_invite,
--    claim_ghost, claimable_members and invite_league_name are all
--    SECURITY DEFINER, so a code someone was legitimately given still
--    works. You just cannot go fishing for codes you were never sent.
-- ---------------------------------------------------------------------
drop policy if exists invites_read on public.invites;

create policy invites_read on public.invites
  for select using (public.is_league_admin(league_id));

-- ---------------------------------------------------------------------
-- 2. Which leagues am I in?
--
--    memberships_read already allows this, but the client needs the
--    league row alongside its own role, and doing that as a nested
--    select against two RLS-protected tables is needlessly fragile.
-- ---------------------------------------------------------------------
create or replace function public.my_leagues()
returns table (
  league_id uuid,
  name      text,
  slug      text,
  role      text,
  status    text,
  is_admin  boolean
)
language sql stable security definer set search_path = public as $$
  select l.id,
         l.name,
         l.slug,
         m.role,
         m.status,
         (m.role in ('owner','admin'))
  from public.memberships m
  join public.leagues  l on l.id = m.league_id
  join public.profiles p on p.id = m.profile_id
  where p.auth_id = auth.uid()
    and m.status <> 'left'
  order by l.name;
$$;

revoke all on function public.my_leagues() from public;
grant execute on function public.my_leagues() to authenticated;

-- ---------------------------------------------------------------------
-- 3. The league roster, for mapping a display name to a profile id.
--    Used by the dual-write path while the app still submits by name.
-- ---------------------------------------------------------------------
create or replace function public.league_roster(p_league uuid)
returns table (
  profile_id   uuid,
  display_name text,
  handle       text,
  status       text
)
language sql stable security definer set search_path = public as $$
  select p.id, p.display_name, p.handle, m.status
  from public.memberships m
  join public.profiles p on p.id = m.profile_id
  where m.league_id = p_league
    and m.status   <> 'left'
    and public.is_league_member(p_league)
  order by p.display_name;
$$;

revoke all on function public.league_roster(uuid) from public;
grant execute on function public.league_roster(uuid) to authenticated;

commit;
