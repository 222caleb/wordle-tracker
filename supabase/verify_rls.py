#!/usr/bin/env python3
"""
Verify the new tables are locked down to anonymous callers.

Run AFTER applying 0001/0002/0003. Uses the same public anon key that ships
in js/config.js -- the one that can currently insert scores as any player
into the legacy table. Every new table must refuse it.

    python3 supabase/verify_rls.py
"""

import json
import sys
import urllib.error
import urllib.request

URL = "https://shwwzovanprmfesgaerr.supabase.co"
ANON = (
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9."
    "eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InNod3d6b3ZhbnBybWZlc2dhZXJyIiwicm9sZSI6"
    "ImFub24iLCJpYXQiOjE3NzUwNjcwNDEsImV4cCI6MjA5MDY0MzA0MX0."
    "Q3I-EkjE9B6gpikVnhNEyhdkxbjtYCIe7iFreueAV6o"
)
H = {"apikey": ANON, "Authorization": f"Bearer {ANON}", "Content-Type": "application/json"}

PASS, FAIL = [], []


def call(method, path, body=None):
    """Returns (status, payload_text)."""
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(f"{URL}/rest/v1/{path}", data=data, headers=H, method=method)
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, r.read().decode()
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()
    except Exception as e:  # network / DNS
        return 0, str(e)


def check(label, condition, detail=""):
    (PASS if condition else FAIL).append(label)
    print(f"  {'PASS' if condition else 'FAIL'}  {label}")
    if not condition and detail:
        print(f"        {detail}")


def rows(payload):
    try:
        v = json.loads(payload)
        return v if isinstance(v, list) else None
    except Exception:
        return None


# Is the migration applied at all? A 404 here means the tables do not exist,
# which is a different thing from them being locked down.
probe_status, probe_body = call("GET", "games?select=id&limit=1")
if probe_status == 404 or "PGRST205" in probe_body:
    print("Migration not applied yet — public.games does not exist.")
    print("Run supabase/migrations/0001_schema.sql, 0002_rls.sql and")
    print("0003_backfill.sql in the Supabase SQL editor, then re-run this.")
    sys.exit(2)

print("Anonymous access to the NEW tables\n")

# games is deliberately public reference data
status, body = call("GET", "games?select=id,name,epoch_date")
got = rows(body)
check("games is readable (public reference data)", status == 200 and got is not None,
      f"status={status} body={body[:160]}")
if got:
    wordle = next((g for g in got if g["id"] == "wordle"), None)
    check("wordle epoch is 2021-06-19",
          bool(wordle) and wordle.get("epoch_date") == "2021-06-19",
          f"got {wordle}")

# everything else must return zero rows to an anonymous caller
for table in ("profiles", "leagues", "memberships", "entries", "seasons", "league_games"):
    status, body = call("GET", f"{table}?select=*&limit=5")
    got = rows(body)
    leaked = got if got else []
    missing = status == 404 or "PGRST205" in body
    check(f"{table} leaks nothing to anon",
          (not missing) and status in (200, 401, 403) and len(leaked) == 0,
          f"TABLE MISSING - migration incomplete" if missing
          else f"status={status} returned {len(leaked)} rows: {body[:200]}")

print("\nAnonymous writes must be refused\n")

# the exact attack the legacy table still allows
status, body = call("POST", "entries", [{
    "profile_id": "00000000-0000-0000-0000-000000000000",
    "game_id": "wordle",
    "puzzle_no": 999999,
    "guesses": 1,
    "solved": True,
}])
check("anon cannot INSERT an entry", status not in (200, 201),
      f"status={status} body={body[:200]} -- THIS IS THE BUG THE MIGRATION EXISTS TO FIX")

status, body = call("POST", "leagues", [{"name": "hijack", "slug": "hijack-test",
                                         "owner_id": "00000000-0000-0000-0000-000000000000"}])
check("anon cannot INSERT a league", status not in (200, 201), f"status={status} body={body[:200]}")

status, body = call("POST", "profiles", [{"display_name": "hijack", "handle": "hijack-test"}])
check("anon cannot INSERT a profile", status not in (200, 201), f"status={status} body={body[:200]}")

status, body = call("DELETE", "entries?puzzle_no=eq.999999")
# A blocked DELETE returns 204 having matched zero rows, which is fine.
# What matters is that nothing was actually inserted above.
status2, body2 = call("GET", "entries?select=id&puzzle_no=eq.999999")
check("no test row survived in entries", (rows(body2) or []) == [],
      f"found rows: {body2[:200]}")

print()
print(f"{len(PASS)} passed, {len(FAIL)} failed")
if FAIL:
    print("\nFailed:")
    for f in FAIL:
        print(f"  - {f}")
    print("\nIf 'games is readable' failed, the migration has not been applied yet.")
sys.exit(1 if FAIL else 0)
