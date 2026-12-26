-- =====================================================================
-- 0099_rollback.sql — undo 0001/0002/0003
--
-- Drops ONLY the new multi-tenant objects. The legacy tables (scores,
-- avatars, congrats) are never touched by any migration in this set, so
-- rolling back returns you exactly to the pre-migration state with the
-- live site unaffected.
--
-- Safe to run if the migration goes sideways during verification.
-- =====================================================================

begin;

drop function if exists public.claim_ghost(text, uuid);
drop function if exists public.redeem_invite(text);
drop function if exists public.can_write_entries_for(uuid);
drop function if exists public.shares_league_with(uuid);
drop function if exists public.is_league_admin(uuid);
drop function if exists public.is_league_member(uuid);
drop function if exists public.current_profile_id();
drop function if exists public.puzzle_no_on(text, date);
drop function if exists public.puzzle_date(text, integer);

-- Order matters: children before parents.
drop table if exists public.invites      cascade;
drop table if exists public.entries      cascade;
drop table if exists public.seasons      cascade;
drop table if exists public.memberships  cascade;
drop table if exists public.league_games cascade;
drop table if exists public.leagues      cascade;
drop table if exists public.profiles     cascade;
drop table if exists public.games        cascade;

commit;
