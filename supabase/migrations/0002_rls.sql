-- =====================================================================
-- 0002_rls.sql — row level security
--
-- Today the public anon key shipped in js/config.js can INSERT scores for
-- any player. That is acceptable for one family site and a data breach
-- for a multi-tenant product. These policies close it.
--
-- The helper functions are SECURITY DEFINER on purpose: a policy on
-- memberships that itself queries memberships recurses infinitely. Running
-- the lookup as the definer bypasses RLS inside the function and breaks
-- the cycle. This is the single most common way Supabase RLS goes wrong.
-- =====================================================================

-- ---------------------------------------------------------------------
-- helpers
-- ---------------------------------------------------------------------

-- The caller's profile, or NULL when signed out.
create or replace function public.current_profile_id()
returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.profiles where auth_id = auth.uid();
$$;

create or replace function public.is_league_member(p_league uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from public.memberships m
    join public.profiles p on p.id = m.profile_id
    where m.league_id = p_league
      and p.auth_id   = auth.uid()
      and m.status   <> 'left'
  );
$$;

create or replace function public.is_league_admin(p_league uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from public.memberships m
    join public.profiles p on p.id = m.profile_id
    where m.league_id = p_league
      and p.auth_id   = auth.uid()
      and m.role      in ('owner','admin')
      and m.status   <> 'left'
  );
$$;

-- Do I share at least one league with this profile? Gates who can read
-- whose entries and display names.
create or replace function public.shares_league_with(p_profile uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from public.memberships mine
    join public.profiles   me     on me.id = mine.profile_id and me.auth_id = auth.uid()
    join public.memberships theirs on theirs.league_id = mine.league_id
    where theirs.profile_id = p_profile
  );
$$;

-- May I write entries for this profile? True for my own profile, and for
-- GHOST members of leagues I administer, so a commissioner can post on
-- behalf of relatives who have not signed up. Deliberately does NOT allow
-- admins to write for members who have claimed their own account.
create or replace function public.can_write_entries_for(p_profile uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select
    exists (
      select 1 from public.profiles
      where id = p_profile and auth_id = auth.uid()
    )
    or exists (
      select 1
      from public.memberships ghost
      join public.memberships mine on mine.league_id = ghost.league_id
      join public.profiles    me   on me.id = mine.profile_id and me.auth_id = auth.uid()
      where ghost.profile_id = p_profile
        and ghost.status     = 'ghost'
        and mine.role        in ('owner','admin')
        and mine.status     <> 'left'
    );
$$;

-- ---------------------------------------------------------------------
-- enable RLS everywhere
-- ---------------------------------------------------------------------
alter table public.games        enable row level security;
alter table public.profiles     enable row level security;
alter table public.leagues      enable row level security;
alter table public.league_games enable row level security;
alter table public.memberships  enable row level security;
alter table public.seasons      enable row level security;
alter table public.entries      enable row level security;
alter table public.invites      enable row level security;

-- ---------------------------------------------------------------------
-- games — public reference data, read only
-- ---------------------------------------------------------------------
drop policy if exists games_read on public.games;
create policy games_read on public.games
  for select using (true);

-- ---------------------------------------------------------------------
-- profiles
-- ---------------------------------------------------------------------
drop policy if exists profiles_read       on public.profiles;
drop policy if exists profiles_insert_self on public.profiles;
drop policy if exists profiles_update_self on public.profiles;

create policy profiles_read on public.profiles
  for select using (
    auth_id = auth.uid()
    or public.shares_league_with(id)
  );

create policy profiles_insert_self on public.profiles
  for insert with check (auth_id = auth.uid());

create policy profiles_update_self on public.profiles
  for update using (auth_id = auth.uid())
            with check (auth_id = auth.uid());

-- ---------------------------------------------------------------------
-- leagues
-- ---------------------------------------------------------------------
drop policy if exists leagues_read   on public.leagues;
drop policy if exists leagues_insert on public.leagues;
drop policy if exists leagues_update on public.leagues;
drop policy if exists leagues_delete on public.leagues;

create policy leagues_read on public.leagues
  for select using (public.is_league_member(id));

create policy leagues_insert on public.leagues
  for insert with check (owner_id = public.current_profile_id());

create policy leagues_update on public.leagues
  for update using (public.is_league_admin(id))
            with check (public.is_league_admin(id));

create policy leagues_delete on public.leagues
  for delete using (owner_id = public.current_profile_id());

-- ---------------------------------------------------------------------
-- league_games
-- ---------------------------------------------------------------------
drop policy if exists league_games_read  on public.league_games;
drop policy if exists league_games_write on public.league_games;

create policy league_games_read on public.league_games
  for select using (public.is_league_member(league_id));

create policy league_games_write on public.league_games
  for all using (public.is_league_admin(league_id))
          with check (public.is_league_admin(league_id));

-- ---------------------------------------------------------------------
-- memberships
-- Members can see the roster. Only admins change it, except that anyone
-- may remove themselves.
-- ---------------------------------------------------------------------
drop policy if exists memberships_read   on public.memberships;
drop policy if exists memberships_write  on public.memberships;
drop policy if exists memberships_leave  on public.memberships;

create policy memberships_read on public.memberships
  for select using (public.is_league_member(league_id));

create policy memberships_write on public.memberships
  for all using (public.is_league_admin(league_id))
          with check (public.is_league_admin(league_id));

create policy memberships_leave on public.memberships
  for delete using (profile_id = public.current_profile_id());

-- ---------------------------------------------------------------------
-- seasons
-- ---------------------------------------------------------------------
drop policy if exists seasons_read  on public.seasons;
drop policy if exists seasons_write on public.seasons;

create policy seasons_read on public.seasons
  for select using (public.is_league_member(league_id));

create policy seasons_write on public.seasons
  for all using (public.is_league_admin(league_id))
          with check (public.is_league_admin(league_id));

-- ---------------------------------------------------------------------
-- entries
-- Read: your own, plus anyone you share a league with.
-- Write: your own, plus ghosts in leagues you administer.
-- ---------------------------------------------------------------------
drop policy if exists entries_read   on public.entries;
drop policy if exists entries_insert on public.entries;
drop policy if exists entries_update on public.entries;
drop policy if exists entries_delete on public.entries;

create policy entries_read on public.entries
  for select using (
    profile_id = public.current_profile_id()
    or public.shares_league_with(profile_id)
  );

create policy entries_insert on public.entries
  for insert with check (public.can_write_entries_for(profile_id));

create policy entries_update on public.entries
  for update using (public.can_write_entries_for(profile_id))
            with check (public.can_write_entries_for(profile_id));

create policy entries_delete on public.entries
  for delete using (public.can_write_entries_for(profile_id));

-- ---------------------------------------------------------------------
-- invites
-- Anyone signed in may read an invite BY ITS CODE in order to join, so
-- reads are intentionally open to authenticated users. The code is the
-- secret; treat it like one (expiry + max_uses are enforced in the join
-- function, not here).
-- ---------------------------------------------------------------------
drop policy if exists invites_read  on public.invites;
drop policy if exists invites_write on public.invites;

create policy invites_read on public.invites
  for select to authenticated using (true);

create policy invites_write on public.invites
  for all using (public.is_league_admin(league_id))
          with check (public.is_league_admin(league_id));

-- ---------------------------------------------------------------------
-- redeem_invite — the join path
-- SECURITY DEFINER because joining necessarily inserts a membership row
-- for a league the caller is not yet a member of, which every policy
-- above correctly forbids.
-- ---------------------------------------------------------------------
create or replace function public.redeem_invite(p_code text)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_invite  public.invites%rowtype;
  v_profile uuid;
begin
  v_profile := public.current_profile_id();
  if v_profile is null then
    raise exception 'not signed in';
  end if;

  select * into v_invite from public.invites where code = p_code;
  if not found then
    raise exception 'invalid invite code';
  end if;
  if v_invite.expires_at is not null and v_invite.expires_at < now() then
    raise exception 'invite expired';
  end if;
  if v_invite.max_uses is not null and v_invite.uses >= v_invite.max_uses then
    raise exception 'invite already used up';
  end if;

  insert into public.memberships (league_id, profile_id, role, status)
  values (v_invite.league_id, v_profile, 'member', 'active')
  on conflict (league_id, profile_id)
    do update set status = 'active';

  update public.invites set uses = uses + 1 where code = p_code;

  return v_invite.league_id;
end;
$$;

revoke all on function public.redeem_invite(text) from public;
grant execute on function public.redeem_invite(text) to authenticated;

-- ---------------------------------------------------------------------
-- claim_ghost — let an invited relative take over their existing scores
-- instead of starting empty.
-- ---------------------------------------------------------------------
create or replace function public.claim_ghost(p_code text, p_ghost uuid)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_invite public.invites%rowtype;
  v_mine   uuid;
begin
  v_mine := public.current_profile_id();
  if v_mine is null then
    raise exception 'not signed in';
  end if;

  select * into v_invite from public.invites where code = p_code;
  if not found then
    raise exception 'invalid invite code';
  end if;

  -- The ghost must actually be an unclaimed member of that league.
  if not exists (
    select 1
    from public.memberships m
    join public.profiles p on p.id = m.profile_id
    where m.league_id = v_invite.league_id
      and m.profile_id = p_ghost
      and m.status = 'ghost'
      and p.auth_id is null
  ) then
    raise exception 'that member is not claimable';
  end if;

  -- Move the ghost's entries onto the caller, then retire the ghost.
  update public.entries set profile_id = v_mine where profile_id = p_ghost;

  insert into public.memberships (league_id, profile_id, role, status)
  values (v_invite.league_id, v_mine, 'member', 'active')
  on conflict (league_id, profile_id) do update set status = 'active';

  delete from public.memberships where profile_id = p_ghost;
  delete from public.profiles    where id         = p_ghost;

  return v_invite.league_id;
end;
$$;

revoke all on function public.claim_ghost(text, uuid) from public;
grant execute on function public.claim_ghost(text, uuid) to authenticated;
