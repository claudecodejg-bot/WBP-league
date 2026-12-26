#!/usr/bin/env python3
"""
Snapshot the league database to JSON files in backups/.

Why this exists: the Supabase free tier has no automatic backups, and every
result entered through the admin UI since the original import lives only in
that database. These snapshots are committed to git, so every run becomes a
restore point and you can diff any two dates.

Only PUBLICLY READABLE columns are fetched, using the same publishable key
already shipped in the site's JavaScript. That is deliberate: the repo is
public, and the database's row-level security blocks this key from reading
member emails, admin flags and availability notes. The backup therefore
cannot leak anything that isn't already visible on the website.

NOT covered (would need the secret key, and isn't worth putting one in CI):
  - member emails, auth_id, is_admin
  - the availability table (RLS blocks the public key by design)
  - reminder_log (RLS on with no policies; nothing historical in it anyway)
  - Supabase Auth login accounts (not a table; can't be dumped this way)
"""

import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.request

BASE = "https://htmrvfkaudpevmzgteyh.supabase.co/rest/v1"
KEY = os.environ.get(
    "SUPABASE_ANON_KEY",
    "sb_publishable_9MZLbcTj078P71YXuvO4SA_qW4tF0KF",
)
OUT_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "backups")

# Tables that should never suddenly lose large chunks of history. An admin
# might legitimately delete a mistyped match or merge a duplicate member, so
# a tiny drop is tolerated; a sudden wipe or a truncated query is not.
# (scheduled_matches is intentionally NOT here: admins delete finished nights.)
APPEND_MOSTLY_TABLES = {
    "matches",
    "members",
    "member_seasons",
    "season_awards",
    "vinnys",
    "wager_offers",
    "wager_fills",
    "wager_counters",
    "scheduled_courts",
    "settle_marks",
}
MAX_ALLOWED_DROP = 2
MAX_ALLOWED_DROP_RATIO = 0.10  # 10%

# table -> (select clause, sort key for stable output)
# Stable sorting matters: without it row order can shift between runs and
# produce noisy diffs that look like data changes when nothing changed.
TABLES = {
    "matches":           ("*", "id"),
    "member_seasons":    ("*", "id"),
    "scheduled_matches": ("*", "id"),
    # Who went out after a match night. Added once members could record
    # these themselves: a night is saved by clearing it and re-inserting,
    # so any signed-in member can wipe one. This is the only snapshot
    # standing behind that.
    "vinnys":            ("*", "id"),
    # Restricted on purpose — these are the only member columns the public
    # key can read, and the only ones safe for a public repo.
    "members":           ("id,full_name,is_guest", "id"),
    # Per-season awards (homie weeks, Vinny's nights). Historical back to
    # 2023-24 and entered by hand, so there is no spreadsheet to re-import
    # from if a row is lost. Added 29 Nov 2026 — it had been missing from
    # the snapshot since the script was written.
    "season_awards":     ("*", "id"),
    # The wagers board. Peer-to-peer, poster-chosen odds, and the only
    # record of who owed whom on a given Monday. Cleared by admins when a
    # tab is settled, which makes the snapshot the only history there is.
    "wager_offers":      ("*", "id"),
    "wager_fills":       ("*", "id"),
    "wager_counters":    ("*", "id"),
    "settle_marks":      ("*", "id"),
    # Court assignments by member id. scheduled_matches above stores the
    # same night as names; this is the copy the wagers board reads, and the
    # two are edited together.
    "scheduled_courts":  ("*", "id"),
}

PAGE = 1000  # PostgREST caps a single response at 1000 rows


def fetch_all(table, select, retries=3):
    """Fetch every row, paging through PostgREST's 1000-row limit."""
    rows, offset = [], 0
    while True:
        url = f"{BASE}/{table}?select={select}&order=id&limit={PAGE}&offset={offset}"
        last_err = None
        batch = None
        for attempt in range(1, retries + 1):
            req = urllib.request.Request(url, headers={"apikey": KEY, "Accept": "application/json"})
            try:
                with urllib.request.urlopen(req, timeout=45) as resp:
                    batch = json.load(resp)
                break
            except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError) as e:
                last_err = e
                if attempt < retries:
                    time.sleep(2 * attempt)
        if batch is None:
            raise last_err
        if not isinstance(batch, list):
            raise RuntimeError(f"{table}: unexpected response {str(batch)[:200]}")
        rows.extend(batch)
        if len(batch) < PAGE:
            return rows
        offset += PAGE


def check_regressions(prev_counts, new_counts):
    """Return a list of suspicious row-count drops against the last snapshot."""
    problems = []
    for table in sorted(APPEND_MOSTLY_TABLES):
        prev = prev_counts.get(table)
        curr = new_counts.get(table)
        if prev is None or curr is None or prev == 0:
            continue
        drop = prev - curr
        if drop <= 0:
            continue
        if curr == 0:
            problems.append(f"{table}: dropped from {prev} to 0 rows")
        elif drop > MAX_ALLOWED_DROP and (drop / prev) > MAX_ALLOWED_DROP_RATIO:
            problems.append(f"{table}: dropped from {prev} to {curr} rows (-{drop})")
    return problems


def main():
    ap = argparse.ArgumentParser(description="Snapshot public WBP League tables to backups/.")
    ap.add_argument(
        "--allow-drop",
        action="store_true",
        help="Write snapshot even if a historical table shrank significantly.",
    )
    args = ap.parse_args()

    os.makedirs(OUT_DIR, exist_ok=True)
    manifest_path = os.path.join(OUT_DIR, "manifest.json")
    prev_counts = {}
    if os.path.exists(manifest_path):
        try:
            prev_counts = json.load(open(manifest_path, encoding="utf-8")).get("tables", {})
        except Exception:
            prev_counts = {}

    fetched, summary, failed = {}, {}, []

    # Fetch everything into memory first so a failed table or tripped drop-guard
    # never leaves backups/ half-updated.
    for table, (select, sort_key) in TABLES.items():
        try:
            rows = fetch_all(table, select)
        except (urllib.error.URLError, urllib.error.HTTPError, RuntimeError, TimeoutError) as e:
            print(f"FAIL  {table}: {e}", file=sys.stderr)
            failed.append(table)
            continue

        rows.sort(key=lambda r: str(r.get(sort_key, "")))
        fetched[table] = rows
        summary[table] = len(rows)
        print(f"ok    {table}: {len(rows)} rows")

    if failed:
        # Non-zero exit turns the GitHub Action red, which emails the owner.
        print(f"\n{len(failed)} table(s) failed: {', '.join(failed)}", file=sys.stderr)
        print("Existing backups/ left untouched.", file=sys.stderr)
        return 1

    if not args.allow_drop:
        problems = check_regressions(prev_counts, summary)
        if problems:
            print("\nREFUSING TO OVERWRITE BACKUP — unexpected row drop detected:", file=sys.stderr)
            for p in problems:
                print(f"  - {p}", file=sys.stderr)
            print("If this deletion was intentional, re-run with --allow-drop.", file=sys.stderr)
            return 1

    for table, rows in fetched.items():
        path = os.path.join(OUT_DIR, f"{table}.json")
        with open(path, "w", encoding="utf-8") as f:
            json.dump(rows, f, indent=2, sort_keys=True, ensure_ascii=False)
            f.write("\n")

    # A manifest makes it obvious at a glance what the snapshot holds.
    # Deliberately no timestamp — git already records when each snapshot was
    # taken, and a changing timestamp would create a commit on every run even
    # when the data is identical.
    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump({"tables": summary, "source": BASE}, f, indent=2, sort_keys=True)
        f.write("\n")

    print(f"\nSnapshot complete: {sum(summary.values())} rows across {len(summary)} tables.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
