-- =====================================================================
-- 0004_verify.sql — confirm the backfill is faithful
--
-- One query, one result grid. Every row must read OK.
-- Read only: this changes nothing.
-- =====================================================================

with legacy_dedup as (
  -- Same dedupe rule the client applies: newest row wins per player+puzzle.
  select distinct on (s.player, (s."puzzleNum")::int)
    s.player                                               as player,
    (s."puzzleNum")::int                                   as pn,
    case when s.score = 'X' then 7 else s.score::int end    as val
  from public.scores s
  where s."puzzleNum" ~ '^[0-9]+$'
    and (s.score = 'X' or s.score ~ '^[1-6]$')
  order by s.player, (s."puzzleNum")::int, s.id desc
),
legacy_tot as (
  select player, sum(val) as total, count(*) as games
  from legacy_dedup group by player
),
new_tot as (
  select p.display_name                              as player,
         sum(coalesce(e.guesses, g.fail_value))      as total,
         count(*)                                    as games
  from public.entries  e
  join public.profiles p on p.id = e.profile_id
  join public.games    g on g.id = e.game_id
  group by p.display_name
)
select check_name, detail, status from (

  -- 1. every legacy row made it across exactly once
  select 1 as ord,
         'row count'::text as check_name,
         ((select count(*) from legacy_dedup)::text || ' legacy  ->  '
          || (select count(*) from public.entries)::text || ' migrated')::text as detail,
         (case when (select count(*) from legacy_dedup) = (select count(*) from public.entries)
               then 'OK' else 'MISMATCH' end)::text as status

  union all

  -- 2. per-player totals are identical
  select 2,
         ('totals: ' || l.player)::text,
         (l.total::text || ' pts / ' || l.games::text || ' games   ->   '
          || n.total::text || ' pts / ' || n.games::text || ' games')::text,
         (case when l.total = n.total and l.games = n.games
               then 'OK' else 'MISMATCH' end)::text
  from legacy_tot l
  join new_tot    n on n.player = l.player

  union all

  -- 3. the epoch resolves real dates
  select 3,
         'puzzle dates'::text,
         ('1961=' || public.puzzle_date('wordle',1961)::text
          || '  1997=' || public.puzzle_date('wordle',1997)::text
          || '  2015=' || public.puzzle_date('wordle',2015)::text)::text,
         (case when public.puzzle_date('wordle',1961) = date '2026-11-01'
                and public.puzzle_date('wordle',1997) = date '2026-12-07'
                and public.puzzle_date('wordle',2015) = date '2026-12-25'
               then 'OK' else 'MISMATCH' end)::text

  union all

  -- 4. the league exists
  select 4,
         'league'::text,
         coalesce((select name from public.leagues where slug = 'family-wordle'), '(none)')::text,
         (case when exists (select 1 from public.leagues where slug = 'family-wordle')
               then 'OK' else 'MISSING' end)::text

  union all

  -- 5. five members, all ghosts until claimed
  select 5,
         'members'::text,
         ((select count(*) from public.memberships m
             join public.leagues l on l.id = m.league_id
            where l.slug = 'family-wordle')::text || ' members, '
          || (select count(*) from public.memberships m
                join public.leagues l on l.id = m.league_id
               where l.slug = 'family-wordle' and m.status = 'ghost')::text || ' unclaimed')::text,
         (case when (select count(*) from public.memberships m
                       join public.leagues l on l.id = m.league_id
                      where l.slug = 'family-wordle') = 5
               then 'OK' else 'CHECK' end)::text

  union all

  -- 6. both seasons, as real date ranges
  select 6,
         'seasons'::text,
         coalesce((select string_agg(s.name || ' ' || s.starts_on::text || '..' || s.ends_on::text,
                                     '  |  ' order by s.starts_on)
                     from public.seasons s
                     join public.leagues l on l.id = s.league_id
                    where l.slug = 'family-wordle'), '(none)')::text,
         (case when (select count(*) from public.seasons s
                       join public.leagues l on l.id = s.league_id
                      where l.slug = 'family-wordle') = 2
               then 'OK' else 'CHECK' end)::text

  union all

  -- 7. the duplicate rows the anon key could never delete are now gone.
  --    Caleb's puzzles 1989 and 1990 must appear exactly once each.
  select 7,
         'caleb 1989/1990 deduped'::text,
         ((select count(*) from public.entries e
             join public.profiles p on p.id = e.profile_id
            where p.handle = 'caleb' and e.puzzle_no in (1989,1990))::text
          || ' entries (expect 2)')::text,
         (case when (select count(*) from public.entries e
                       join public.profiles p on p.id = e.profile_id
                      where p.handle = 'caleb' and e.puzzle_no in (1989,1990)) = 2
               then 'OK' else 'MISMATCH' end)::text

  union all

  -- 8. nothing orphaned
  select 8,
         'no orphan entries'::text,
         ((select count(*) from public.entries e
            where not exists (select 1 from public.profiles p where p.id = e.profile_id))::text
          || ' orphans')::text,
         (case when (select count(*) from public.entries e
                      where not exists (select 1 from public.profiles p where p.id = e.profile_id)) = 0
               then 'OK' else 'MISMATCH' end)::text

) checks
order by ord, check_name;
