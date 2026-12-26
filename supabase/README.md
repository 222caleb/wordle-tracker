# Database — multi-tenant migration

Phase 1 of turning the family tracker into a product. These migrations create
the multi-league model **alongside** the existing tables. Nothing is dropped or
altered, so the live site keeps working the whole way through.

## Run order

Paste each file into the Supabase SQL editor, in order:

1. `0001_schema.sql` — tables, indexes, puzzle-date functions
2. `0002_rls.sql` — row level security, helper functions, join/claim functions
3. `0003_backfill.sql` — migrates the family league across
4. `0004_verify.sql` — read-only check that the backfill is faithful

`0004` is a single query returning one row per check. Every row must read `OK`
in the `status` column. It compares per-player point totals and game counts
between the legacy `scores` table and the new `entries` table, confirms the
puzzle-date epoch, and confirms the duplicate rows the anon key could never
delete (Caleb's puzzles 1989 and 1990) collapsed to one entry each.

Then verify the lockdown from outside the database:

```bash
python3 supabase/verify_rls.py
```

It uses the public anon key and asserts every new table refuses to leak. Before
the migrations are applied it exits 2 with "Migration not applied yet", so a
clean run is itself the signal that `0001`–`0003` landed.

## If something goes wrong

```sql
-- supabase/migrations/0099_rollback.sql
```

Drops only the new objects. `scores`, `avatars` and `congrats` are never touched
by any migration here, so rollback returns you exactly to the current state.

Because the whole set is additive and reversible, running it against the live
project is low risk. If you'd rather be cautious, create a second free Supabase
project and run it there first.

## The two decisions baked in

**Entries belong to people, not leagues.** `entries` has no `league_id`. A league
reads its members' entries for puzzles inside its season window, so one
submission counts in every league you're in. Adding `league_id` later would mean
re-submitting per league — this is the hard-to-reverse choice.

**Dates come from puzzle numbers.** `month`/`year` are gone. `games.epoch_date`
plus `puzzle_no` derives the real date (Wordle #0 = 2021-06-19, verified against
this league's data). That permanently kills the late-submission-lands-in-the-
wrong-month bug.

## What the backfill does

- Creates five profiles as unclaimed **ghosts** (`auth_id` is NULL), carrying
  over their DiceBear avatars
- Creates the `family-wordle` league with Caleb as owner
- Creates Season 1 (Apr 1 – Nov 30 2026) and Season 2 (Dec 1 2026 – May 31 2027)
  as real date ranges
- Copies every score, **deduped by newest row per player+puzzle** — the same rule
  the client already applies. This permanently resolves the duplicate rows for
  Caleb's puzzles 1989/1990 that the anon key could not delete: the corrected
  copies have higher ids, so the stale ones are simply never carried over.

It sets `scoring_mode = 'total'` and `min_games_pct = 0` deliberately, to
reproduce today's rules exactly so migrating does not retroactively change who
won which month. Switch to `par_vs_field` with a participation threshold for a
*future* season.

## Ghost members

A ghost is a competitor with scores but no account. League admins can post
entries on their behalf (`can_write_entries_for`). When that person is invited,
`claim_ghost(code, ghost_id)` moves the ghost's entries onto their real profile
and retires the ghost — so they inherit their history instead of starting empty.

## Security note

The anon key in `js/config.js` can currently INSERT scores as any player into the
legacy `scores` table. That is why `verify_rls.py` exists: every new table must
refuse that same key. Do not point the app at the new tables until it passes.
