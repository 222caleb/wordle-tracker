-- =====================================================================
-- 0003_backfill.sql — migrate the existing family league
--
-- Reads the legacy tables (scores, avatars) and writes the new model.
-- Legacy tables are READ ONLY here; nothing is modified or dropped, so
-- the current site keeps running throughout and this can be re-run.
--
-- Idempotent: every insert is ON CONFLICT DO NOTHING, so running it twice
-- changes nothing the second time.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 1. Profiles for the five existing players, as unclaimed ghosts.
--    auth_id stays NULL until each person signs in and claims themselves.
-- ---------------------------------------------------------------------
insert into public.profiles (display_name, handle)
select distinct s.player, lower(s.player)
from public.scores s
where s.player is not null
on conflict (handle) do nothing;

-- Carry over their DiceBear avatars.
update public.profiles p
set avatar_config = a.config
from public.avatars a
where lower(a.player) = p.handle
  and p.avatar_config is null;

-- ---------------------------------------------------------------------
-- 2. The league itself.
--
--    scoring_mode is set to 'total' and min_games_pct to 0 ON PURPOSE:
--    those reproduce the existing rules exactly, so migrating does not
--    retroactively rewrite who won which month. Switch to par_vs_field
--    and a participation threshold for the NEXT season, not this one.
-- ---------------------------------------------------------------------
insert into public.leagues (name, slug, owner_id, timezone, scoring_mode, missed_day_rule, min_games_pct)
select
  'Family Wordle',
  'family-wordle',
  p.id,
  'UTC',          -- set this to the family's real timezone
  'total',
  'fail_value',
  0
from public.profiles p
where p.handle = 'caleb'
on conflict (slug) do nothing;

insert into public.league_games (league_id, game_id)
select l.id, 'wordle' from public.leagues l where l.slug = 'family-wordle'
on conflict do nothing;

-- ---------------------------------------------------------------------
-- 3. Memberships. Everyone is a ghost until they claim their profile;
--    Caleb is owner so the league has an administrator from the start.
-- ---------------------------------------------------------------------
insert into public.memberships (league_id, profile_id, role, status)
select
  l.id,
  p.id,
  case when p.handle = 'caleb' then 'owner' else 'member' end,
  'ghost'
from public.leagues l
cross join public.profiles p
where l.slug = 'family-wordle'
  and p.handle in (select distinct lower(player) from public.scores)
on conflict (league_id, profile_id) do nothing;

-- ---------------------------------------------------------------------
-- 4. Seasons, as real date ranges.
--    Season 1: Apr 1 - Nov 30 2026 (complete, Daniel won with 4)
--    Season 2: Dec 1 2026 - May 31 2027 (live)
-- ---------------------------------------------------------------------
insert into public.seasons (league_id, name, starts_on, ends_on, prize_label)
select l.id, 'Season 1', date '2026-04-01', date '2026-11-30', '$100 grand prize'
from public.leagues l where l.slug = 'family-wordle'
  and not exists (
    select 1 from public.seasons s where s.league_id = l.id and s.name = 'Season 1'
  );

insert into public.seasons (league_id, name, starts_on, ends_on, prize_label)
select l.id, 'Season 2', date '2026-12-01', date '2027-05-31', '$100 grand prize'
from public.leagues l where l.slug = 'family-wordle'
  and not exists (
    select 1 from public.seasons s where s.league_id = l.id and s.name = 'Season 2'
  );

-- ---------------------------------------------------------------------
-- 5. Entries.
--
--    DISTINCT ON picks the newest legacy row per (player, puzzle) by
--    descending id, which is exactly the dedupe rule the client already
--    applies. This permanently resolves the duplicate rows for Caleb's
--    puzzles 1989 and 1990 that the anon key could not delete: the
--    corrected copies have higher ids, so they win and the stale ones are
--    simply never carried over.
--
--    month/year are intentionally NOT migrated. puzzle_no plus
--    games.epoch_date derives the date, which is what stops a late
--    submission from landing in the wrong month ever again.
-- ---------------------------------------------------------------------
insert into public.entries (profile_id, game_id, puzzle_no, guesses, solved, created_at)
select distinct on (p.id, (s."puzzleNum")::integer)
  p.id,
  'wordle',
  (s."puzzleNum")::integer,
  case when s.score = 'X' then null else s.score::smallint end,
  (s.score <> 'X'),
  to_timestamp(s.id / 1000.0)
from public.scores s
join public.profiles p on p.handle = lower(s.player)
where s."puzzleNum" ~ '^[0-9]+$'
  and (s.score = 'X' or s.score ~ '^[1-6]$')
order by p.id, (s."puzzleNum")::integer, s.id desc
on conflict (profile_id, game_id, puzzle_no) do nothing;

commit;

-- ---------------------------------------------------------------------
-- Verification — run after committing. All three should report OK.
-- ---------------------------------------------------------------------

-- a) Every legacy player/puzzle pair made it across exactly once.
select
  (select count(distinct (player, "puzzleNum")) from public.scores
     where "puzzleNum" ~ '^[0-9]+$' and (score = 'X' or score ~ '^[1-6]$')) as legacy_unique,
  (select count(*) from public.entries)                                     as migrated,
  case when (select count(distinct (player, "puzzleNum")) from public.scores
               where "puzzleNum" ~ '^[0-9]+$' and (score = 'X' or score ~ '^[1-6]$'))
          = (select count(*) from public.entries)
       then 'OK' else 'MISMATCH' end                                        as status;

-- b) Per-player totals match the legacy data, deduped the same way.
with legacy as (
  select distinct on (s.player, (s."puzzleNum")::int)
    s.player, (s."puzzleNum")::int as pn,
    case when s.score = 'X' then 7 else s.score::int end as val
  from public.scores s
  where s."puzzleNum" ~ '^[0-9]+$' and (s.score = 'X' or s.score ~ '^[1-6]$')
  order by s.player, (s."puzzleNum")::int, s.id desc
),
new as (
  select p.display_name as player, sum(coalesce(e.guesses, g.fail_value)) as total, count(*) as games
  from public.entries e
  join public.profiles p on p.id = e.profile_id
  join public.games    g on g.id = e.game_id
  group by p.display_name
)
select
  l.player,
  sum(l.val) as legacy_total, count(*) as legacy_games,
  n.total    as new_total,    n.games   as new_games,
  case when sum(l.val) = n.total and count(*) = n.games then 'OK' else 'MISMATCH' end as status
from legacy l
join new n on n.player = l.player
group by l.player, n.total, n.games
order by l.player;

-- c) Puzzle dates resolve correctly through the epoch.
select
  public.puzzle_date('wordle', 1961) as should_be_2026_11_01,
  public.puzzle_date('wordle', 1997) as should_be_2026_12_07,
  public.puzzle_date('wordle', 2015) as should_be_2026_12_25,
  case when public.puzzle_date('wordle', 1961) = date '2026-11-01'
        and public.puzzle_date('wordle', 1997) = date '2026-12-07'
        and public.puzzle_date('wordle', 2015) = date '2026-12-25'
       then 'OK' else 'MISMATCH' end as status;
