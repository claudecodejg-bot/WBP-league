#!/usr/bin/env python3
"""
Export EVERYTHING to a folder outside this repo.

This is the "I want a copy of all of it" backup, as opposed to
scripts/backup-data.py, which runs in CI every few days with the public key
and commits a safe subset to backups/ in this repo.

The difference is the key. Run with the Supabase SECRET key, this sees:

  - every table the API exposes, including ones the repo never created
  - the columns RLS hides from the public key: member emails, auth_id,
    is_admin
  - the availability table and reminder_log, which the public key cannot
    read at all
  - the login accounts in Supabase Auth, via the admin API, which is not a
    table and cannot be reached through PostgREST

WHY IT WRITES OUTSIDE THE REPO, AND REFUSES TO DO OTHERWISE
This output contains member email addresses. This repository is PUBLIC.
Those two facts have exactly one safe arrangement, so the script resolves
the output path and stops if it lands anywhere inside the repo. There is no
flag to override that.

USAGE -- in your own Terminal, so the key never reaches a transcript.
This machine runs zsh, where the prompt goes inside the variable name
("read -p" in zsh means read from a coprocess, not prompt):

    read -s "SB_SECRET?Supabase secret key: " && echo
    SB_SECRET="$SB_SECRET" python3 scripts/export-everything.py
    unset SB_SECRET

In bash the first line is instead:

    read -s -p "Supabase secret key: " SB_SECRET && echo

Optional first argument: where to write. Defaults to iCloud Drive on macOS
(~/Library/Mobile Documents/com~apple~CloudDocs/WBP-League-Backups/<today>/)
when available, otherwise ~/wbp-league-backup/<today>/.

Also generates a ready-to-run restore.sql and a human-readable .xlsx archive
right inside the export folder alongside the JSON files.

Running it with the publishable key instead is allowed and harmless -- you
just get the public subset, and the private tables come back empty or
refused, which the summary reports honestly rather than hiding.
"""

import datetime
import importlib.util
import json
import os
import pathlib
import sys
import urllib.error
import urllib.request

BASE = "https://htmrvfkaudpevmzgteyh.supabase.co"
REST = BASE + "/rest/v1"
PAGE = 1000          # PostgREST caps a single response at 1000 rows
TIMEOUT = 60

REPO = pathlib.Path(__file__).resolve().parent.parent


def get(url, key, bearer=False):
    headers = {"apikey": key, "Accept": "application/json"}
    if bearer:
        headers["Authorization"] = "Bearer " + key
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=TIMEOUT) as resp:
        return json.load(resp)


# Every table the API exposes, confirmed on 9 Dec 2026 by probing each name
# (200 or 403 = exists, 404 = does not). NOT discovered at run time: Supabase
# has the OpenAPI document at the REST root locked down on this project --
# it answers 401 to the publishable key -- and PostgREST will not run the
# catalogue query that scripts/revoke-truncate.sql uses.
#
# A hardcoded list is a thing to forget, so the script does not pretend
# otherwise: it prints the one query that proves the list is still complete,
# and records the list it used in the manifest. If that query returns a name
# that is not here, add it.
TABLES = [
    "availability",
    "matches",
    "member_seasons",
    "members",
    "reminder_log",
    "scheduled_courts",
    "scheduled_matches",
    "season_awards",
    "settle_marks",
    "vinnys",
    "wager_counters",
    "wager_fills",
    "wager_offers",
]

COMPLETENESS_CHECK = """
-- Paste into the Supabase SQL editor. Every name it returns should appear
-- in TABLES in scripts/export-everything.py. Any extra is a table the
-- export is silently missing.
select tablename from pg_tables where schemaname = 'public' order by 1;
"""


def fetch_all(table, key, order_by="id"):
    """
    Every row, paging through PostgREST's 1000-row ceiling.

    Sorted so that two exports of unchanged data are byte-identical and a
    diff between them means something. Most tables here have an `id`; the
    ones that do not answer 400 to ordering by it, and are then fetched
    unordered rather than not at all.
    """
    rows, offset = [], 0
    order = f"&order={order_by}" if order_by else ""
    while True:
        url = f"{REST}/{table}?select=*{order}&limit={PAGE}&offset={offset}"
        try:
            batch = get(url, key)
        except urllib.error.HTTPError as e:
            if e.code == 400 and order:
                return fetch_all(table, key, order_by=None)
            raise
        if not isinstance(batch, list):
            raise RuntimeError(f"unexpected response: {str(batch)[:200]}")
        rows.extend(batch)
        if len(batch) < PAGE:
            return rows
        offset += PAGE


def fetch_auth_users(key):
    """
    The login accounts. Not a table -- the auth schema is not exposed
    through PostgREST -- so this goes through the admin API, which only the
    secret key can open.
    """
    users, page = [], 1
    while True:
        batch = get(f"{BASE}/auth/v1/admin/users?page={page}&per_page=200",
                    key, bearer=True)
        got = batch.get("users", batch) if isinstance(batch, dict) else batch
        if not got:
            return users
        users.extend(got)
        if len(got) < 200:
            return users
        page += 1


def default_backup_root():
    icloud = pathlib.Path.home() / "Library" / "Mobile Documents" / "com~apple~CloudDocs"
    if icloud.is_dir():
        return icloud / "WBP-League-Backups"
    return pathlib.Path.home() / "wbp-league-backup"


def load_helper(script_name):
    path = REPO / "scripts" / script_name
    spec = importlib.util.spec_from_file_location(path.stem.replace("-", "_"), path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def main():
    key = os.environ.get("SB_SECRET") or os.environ.get("SUPABASE_KEY")
    if not key:
        sys.exit("SB_SECRET is not set. See the usage note at the top of this file.")

    today = datetime.date.today().isoformat()
    target = pathlib.Path(sys.argv[1]).expanduser() if len(sys.argv) > 1 \
        else default_backup_root() / today
    target = target.resolve()

    # The one refusal. This output holds member emails; the repo is public.
    if target == REPO or REPO in target.parents or target in REPO.parents:
        sys.exit(f"Refusing to write inside the repository ({target}).\n"
                 f"This export contains member emails and the repo is public.\n"
                 f"Pick a path outside {REPO}.")

    target.mkdir(parents=True, exist_ok=True)

    print(f"Exporting {len(TABLES)} tables from {REST}\n")

    counts, refused = {}, {}

    for table in TABLES:
        try:
            rows = fetch_all(table, key)
        except urllib.error.HTTPError as e:
            # A refusal is information, not a crash: with the public key the
            # private tables are meant to fail, and the summary should say so
            # rather than leave a silently missing file.
            refused[table] = f"HTTP {e.code}"
            print(f"  refused  {table:<22} HTTP {e.code}")
            continue
        except (urllib.error.URLError, RuntimeError, TimeoutError) as e:
            refused[table] = str(e)
            print(f"  FAILED   {table:<22} {e}")
            continue

        (target / f"{table}.json").write_text(
            json.dumps(rows, indent=2, sort_keys=True, default=str) + "\n")
        counts[table] = len(rows)
        print(f"  {len(rows):>6} rows  {table}")

    try:
        users = fetch_auth_users(key)
        (target / "auth_users.json").write_text(
            json.dumps(users, indent=2, sort_keys=True, default=str) + "\n")
        counts["auth_users"] = len(users)
        print(f"  {len(users):>6} rows  auth_users (login accounts)")
    except (urllib.error.HTTPError, urllib.error.URLError, TimeoutError) as e:
        refused["auth_users"] = str(e)
        print(f"  refused  auth_users             {e} "
              f"(expected unless you used the secret key)")

    (target / "manifest.json").write_text(json.dumps({
        "exported_at": datetime.datetime.now().astimezone().isoformat(),
        "source": BASE,
        "tables": counts,
        "not_exported": refused,
        "tables_attempted": TABLES,
    }, indent=2, sort_keys=True) + "\n")

    (target / "READ-ME-FIRST.txt").write_text(
        "WBP League database export\n"
        f"Taken {datetime.datetime.now().astimezone().isoformat()}\n\n"
        "This folder contains member EMAIL ADDRESSES and login accounts.\n"
        "Do not commit it to the WBP-league repository, which is public,\n"
        "and do not put it anywhere shared.\n\n"
        "manifest.json lists what was exported and what was refused.\n")

    # Companion outputs right inside the export folder:
    #   1) restore.sql — single-file FK- and trigger-safe Postgres restore
    #   2) WBP-league-history-<today>.xlsx — human-readable workbook
    try:
        restore_mod = load_helper("restore-from-json.py")
        sql_text, _, _ = restore_mod.build_restore_sql(target, include_auth_id=False)
        (target / "restore.sql").write_text(sql_text, encoding="utf-8")
        print(f"  wrote    restore.sql")
    except Exception as e:
        print(f"  skipped  restore.sql ({e})")

    try:
        archive_mod = load_helper("make-history-archive.py")
        xlsx_path = target / f"WBP-league-history-{today}.xlsx"
        archive_mod.build_workbook(str(target), str(xlsx_path))
        print(f"  wrote    {xlsx_path.name}")
    except Exception as e:
        print(f"  skipped  .xlsx archive ({e})")

    total = sum(counts.values())
    print(f"\n{total} rows across {len(counts)} files -> {target}")
    if refused:
        print(f"Not exported: {', '.join(sorted(refused))}")
        print("With the publishable key that is expected. With the secret key it is not.")
    print(COMPLETENESS_CHECK)


if __name__ == "__main__":
    main()
