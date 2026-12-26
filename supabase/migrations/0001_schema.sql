-- =====================================================================
-- 0001_schema.sql — multi-tenant foundation
--
-- ADDITIVE AND NON-DESTRUCTIVE. Creates the new model alongside the
-- existing single-league tables (scores, avatars, congrats). Nothing is
-- dropped or altered, so the current site keeps working untouched while
-- the new model is verified.
--
-- Run order: 0001_schema -> 0002_rls -> 0003_backfill
-- Roll back with 0099_rollback.sql
-- =====================================================================

-- ---------------------------------------------------------------------
-- games
-- Each supported puzzle, plus the epoch that converts a puzzle number
-- into a calendar date. Wordle #0 = 2021-06-19, verified against this
-- league's own data (#1930 = Oct 1 2026, #1961 = Nov 1 2026,
-- #1997 = Dec 7 2026, #2015 = Dec 25 2026).
-- ---------------------------------------------------------------------
create table if not exists public.games (
  id          text primary key,              -- 'wordle', 'connections', ...
  name        text        not null,
  epoch_date  date        not null,          -- calendar date of puzzle #0
  max_guesses smallint,                      -- 6 for Wordle; null if N/A
  fail_value  smallint    not null,          -- scoring value of an unsolved puzzle
  created_at  timestamptz not null default now()
);

insert into public.games (id, name, epoch_date, max_guesses, fail_value)
values ('wordle', 'Wordle', date '2021-06-19', 6, 7)
on conflict (id) do nothing;

-- Puzzle number <-> calendar date. These replace the stored month/year
-- columns, which is the bug class that caused late submissions to land
-- in the wrong month.
create or replace function public.puzzle_date(p_game text, p_puzzle integer)
returns date language sql stable as $$
  select g.epoch_date + p_puzzle from public.games g where g.id = p_game;
$$;

create or replace function public.puzzle_no_on(p_game text, p_date date)
returns integer language sql stable as $$
  select (p_date - g.epoch_date)::integer from public.games g where g.id = p_game;
$$;

-- ---------------------------------------------------------------------
-- profiles
-- A competitor. Deliberately decoupled from auth.users: auth_id is NULL
-- for "ghost" members whose scores exist but who have not created an
-- account yet. That is how a commissioner runs a league for relatives
-- who will never sign up, and how the existing five players migrate
-- before anyone claims them.
-- ---------------------------------------------------------------------
create table if not exists public.profiles (
  id            uuid primary key default gen_random_uuid(),
  auth_id       uuid unique references auth.users(id) on delete set null,
  handle        text unique,
  display_name  text        not null,
  avatar_config jsonb,
  created_at    timestamptz not null default now()
);

create index if not exists profiles_auth_idx on public.profiles (auth_id);

-- ---------------------------------------------------------------------
-- leagues
-- ---------------------------------------------------------------------
create table if not exists public.leagues (
  id              uuid primary key default gen_random_uuid(),
  name            text        not null,
  slug            text        unique,
  owner_id        uuid        not null references public.profiles(id) on delete restrict,
  -- Used for submission deadlines. Set per league; UTC is a neutral default.
  timezone        text        not null default 'UTC',
  scoring_mode    text        not null default 'par_vs_field'
                  check (scoring_mode in ('total','average','par_vs_field','match_play','elo')),
  missed_day_rule text        not null default 'fail_value'
                  check (missed_day_rule in ('fail_value','worst_plus_one','excluded')),
  -- Percentage of a season's puzzles you must play to qualify for the
  -- title. This is what actually stops absence from being rewarded.
  min_games_pct   smallint    not null default 80 check (min_games_pct between 0 and 100),
  created_at      timestamptz not null default now()
);

-- Which puzzles a league competes on.
create table if not exists public.league_games (
  league_id uuid not null references public.leagues(id) on delete cascade,
  game_id   text not null references public.games(id)   on delete restrict,
  primary key (league_id, game_id)
);

-- ---------------------------------------------------------------------
-- memberships
-- ---------------------------------------------------------------------
create table if not exists public.memberships (
  league_id  uuid        not null references public.leagues(id)  on delete cascade,
  profile_id uuid        not null references public.profiles(id) on delete cascade,
  nickname   text,                            -- per-league display override
  role       text        not null default 'member' check (role in ('owner','admin','member')),
  status     text        not null default 'active' check (status in ('active','ghost','left')),
  joined_at  timestamptz not null default now(),
  primary key (league_id, profile_id)
);

create index if not exists memberships_profile_idx on public.memberships (profile_id);

-- ---------------------------------------------------------------------
-- seasons
-- Date ranges rather than month indices, so a season crossing a new year
-- (Dec 2026 - May 2027) needs no special handling.
-- ---------------------------------------------------------------------
create table if not exists public.seasons (
  id          uuid primary key default gen_random_uuid(),
  league_id   uuid        not null references public.leagues(id) on delete cascade,
  name        text        not null,
  starts_on   date        not null,
  ends_on     date        not null,
  prize_label text,                           -- TEXT ONLY. Never process payments.
  created_at  timestamptz not null default now(),
  check (ends_on >= starts_on)
);

create index if not exists seasons_league_idx on public.seasons (league_id, starts_on);

-- ---------------------------------------------------------------------
-- entries  (the former "scores")
--
-- THE LOAD-BEARING DECISION: there is no league_id here. An entry
-- belongs to the PERSON. A league reads its members' entries for the
-- puzzles inside its season window, so you submit a puzzle once and it
-- counts in every league you belong to. Putting league_id on this table
-- would force one submission per league, and is very painful to undo.
-- ---------------------------------------------------------------------
create table if not exists public.entries (
  id         uuid primary key default gen_random_uuid(),
  profile_id uuid        not null references public.profiles(id) on delete cascade,
  game_id    text        not null references public.games(id)    on delete restrict,
  puzzle_no  integer     not null,
  guesses    smallint,                        -- NULL = did not solve
  solved     boolean     not null,
  raw_share  text,                            -- verbatim paste: disputes + grid analytics
  grid       text,                            -- extracted emoji grid
  created_at timestamptz not null default now(),
  -- Makes duplicate submissions impossible at the source. The old table
  -- only checked this client side, against whatever rows happened to load.
  unique (profile_id, game_id, puzzle_no),
  check (guesses is null or guesses > 0)
);

create index if not exists entries_game_puzzle_idx on public.entries (game_id, puzzle_no);
create index if not exists entries_profile_idx     on public.entries (profile_id, game_id, puzzle_no);

-- ---------------------------------------------------------------------
-- invites
-- ---------------------------------------------------------------------
create table if not exists public.invites (
  code       text primary key,
  league_id  uuid        not null references public.leagues(id)  on delete cascade,
  created_by uuid        not null references public.profiles(id) on delete cascade,
  expires_at timestamptz,
  max_uses   integer,
  uses       integer     not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists invites_league_idx on public.invites (league_id);
