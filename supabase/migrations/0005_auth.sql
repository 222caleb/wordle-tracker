-- =====================================================================
-- 0005_auth.sql — sign-up plumbing and a corrected claim_ghost
--
-- Three things:
--   1. A trigger so every new auth user gets a profile. Without it
--      current_profile_id() is NULL and BOTH redeem_invite and
--      claim_ghost raise 'not signed in' for a user who is plainly
--      signed in.
--   2. claimable_members(), so an invite screen can show "who are you?"
--      before the caller is a member of anything.
--   3. A rewritten claim_ghost. The 0002 version has four bugs; see the
--      comment block above the function.
--
-- Safe to re-run.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 1. Every auth user gets a profile, automatically.
--
--    handle is left NULL on purpose. It is UNIQUE, and deriving one from
--    the email would collide ('caleb@a.com' and 'caleb@b.com'). Postgres
--    allows many NULLs in a unique column, so this scales. The claim
--    flow hands the caller a real handle; everyone else can set one later.
-- ---------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (auth_id, display_name)
  values (
    new.id,
    coalesce(
      nullif(new.raw_user_meta_data ->> 'display_name', ''),
      split_part(new.email, '@', 1)
    )
  )
  on conflict (auth_id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Backfill: anyone who signed up before this trigger existed. Covers the
-- existing shared admin account.
insert into public.profiles (auth_id, display_name)
select u.id, split_part(u.email, '@', 1)
from auth.users u
where not exists (select 1 from public.profiles p where p.auth_id = u.id)
on conflict (auth_id) do nothing;

-- ---------------------------------------------------------------------
-- 2. Who can I claim with this code?
--
--    SECURITY DEFINER because the caller is not yet a member of the
--    league, so profiles_read and memberships_read both correctly deny
--    them. Returns display names only -- never auth_id, never email.
--    Holding a valid invite code IS the authorization to see the roster;
--    that is what an invite is for.
-- ---------------------------------------------------------------------
create or replace function public.claimable_members(p_code text)
returns table (profile_id uuid, display_name text, entry_count bigint)
language sql stable security definer set search_path = public as $$
  select p.id,
         p.display_name,
         (select count(*) from public.entries e where e.profile_id = p.id)
  from public.invites     i
  join public.memberships m on m.league_id = i.league_id
  join public.profiles    p on p.id = m.profile_id
  where i.code    = p_code
    and m.status  = 'ghost'
    and p.auth_id is null
    and (i.expires_at is null or i.expires_at > now())
  order by p.display_name;
$$;

revoke all on function public.claimable_members(text) from public;
grant execute on function public.claimable_members(text) to anon, authenticated;

-- Same, for the league's name, so the invite screen can say what you are
-- being invited to.
create or replace function public.invite_league_name(p_code text)
returns text
language sql stable security definer set search_path = public as $$
  select l.name
  from public.invites i
  join public.leagues l on l.id = i.league_id
  where i.code = p_code
    and (i.expires_at is null or i.expires_at > now())
    and (i.max_uses  is null or i.uses < i.max_uses);
$$;

revoke all on function public.invite_league_name(text) from public;
grant execute on function public.invite_league_name(text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. claim_ghost, corrected.
--
-- The 0002 version moved the ghost's entries onto the caller's profile
-- and then deleted the ghost. That loses four things:
--
--   (a) AVATAR AND HANDLE. avatar_config and handle live on the GHOST
--       row (0003 copies the DiceBear config there). Deleting the ghost
--       throws both away, so Nana claims her account and her avatar
--       vanishes.
--
--   (b) IT FREES THE HANDLE, WHICH LETS 0003 RESURRECT THE GHOST. The
--       backfill guards on `on conflict (handle) do nothing`. With
--       handle 'nana' deleted, a re-run recreates the ghost profile AND
--       re-inserts every one of its entries from the legacy table --
--       because the entries unique key is (profile_id, game_id,
--       puzzle_no) and the profile_id is new. Every score counts twice.
--       I told you re-running 0003 was safe; with the old claim_ghost in
--       place that was only true until someone claimed.
--
--   (c) It can violate the entries unique key outright. If the caller
--       posted today's Wordle before claiming, moving the ghost's rows
--       onto them collides and the whole claim aborts.
--
--   (d) It never increments invites.uses, so max_uses is unenforced for
--       claims.
--
-- The fix inverts the direction: instead of moving history onto the new
-- account, hand the EXISTING profile to the new auth user. Nothing about
-- the historical record moves, so there is nothing to collide and
-- nothing to lose.
-- ---------------------------------------------------------------------
create or replace function public.claim_ghost(p_code text, p_ghost uuid)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_invite public.invites%rowtype;
  v_mine   uuid;
  v_uid    uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not signed in';
  end if;

  v_mine := public.current_profile_id();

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

  if not exists (
    select 1
    from public.memberships m
    join public.profiles p on p.id = m.profile_id
    where m.league_id  = v_invite.league_id
      and m.profile_id = p_ghost
      and m.status     = 'ghost'
      and p.auth_id   is null
  ) then
    raise exception 'that member is not claimable';
  end if;

  -- Carry across anything the caller posted before claiming. The ghost's
  -- row wins a collision: it is the historical record, and an admin
  -- posted it deliberately.
  if v_mine is not null and v_mine <> p_ghost then
    delete from public.entries mine
    where mine.profile_id = v_mine
      and exists (
        select 1 from public.entries g
        where g.profile_id = p_ghost
          and g.game_id    = mine.game_id
          and g.puzzle_no  = mine.puzzle_no
      );

    update public.entries set profile_id = p_ghost where profile_id = v_mine;

    -- Free the unique auth_id BEFORE reassigning it, and drop the
    -- now-empty placeholder profile. Entries cascade on profile delete,
    -- which is exactly why the update above has to come first.
    delete from public.memberships where profile_id = v_mine;
    delete from public.profiles    where id         = v_mine;
  end if;

  -- Hand the existing profile, with its avatar, handle and whole history,
  -- to the caller.
  update public.profiles set auth_id = v_uid where id = p_ghost;

  update public.memberships
     set status = 'active'
   where league_id  = v_invite.league_id
     and profile_id = p_ghost;

  update public.invites set uses = uses + 1 where code = p_code;

  return v_invite.league_id;
end;
$$;

revoke all on function public.claim_ghost(text, uuid) from public;
grant execute on function public.claim_ghost(text, uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 4. Invite creation, for league admins.
--    Readable codes: no 0/O/1/I, so they survive being read aloud.
-- ---------------------------------------------------------------------
create or replace function public.create_invite(
  p_league   uuid,
  p_max_uses integer default null,
  p_days     integer default null
)
returns text
language plpgsql security definer set search_path = public as $$
declare
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_code text;
begin
  if not public.is_league_admin(p_league) then
    raise exception 'not an admin of that league';
  end if;

  loop
    v_code := '';
    for i in 1..8 loop
      v_code := v_code || substr(v_alphabet, 1 + floor(random() * length(v_alphabet))::int, 1);
    end loop;
    exit when not exists (select 1 from public.invites where code = v_code);
  end loop;

  insert into public.invites (code, league_id, created_by, max_uses, expires_at)
  values (
    v_code,
    p_league,
    public.current_profile_id(),
    p_max_uses,
    case when p_days is null then null else now() + (p_days || ' days')::interval end
  );

  return v_code;
end;
$$;

revoke all on function public.create_invite(uuid, integer, integer) from public;
grant execute on function public.create_invite(uuid, integer, integer) to authenticated;

commit;
