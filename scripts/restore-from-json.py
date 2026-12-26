#!/usr/bin/env python3
"""
Generate a single PostgreSQL restore script from a JSON backup folder.

Works on BOTH:
  - backups/                     (the public git snapshot)
  - ~/.../WBP-League-Backups/... (a full export-everything.py folder)

Why this exists: JSON files are easy to diff in git, but restoring 11-13
foreign-key-linked tables by hand is slow and error-prone. This script emits
one transaction-wrapped, idempotent SQL file (ON CONFLICT DO NOTHING) in the
exact dependency order the schema requires — including inserting historical
wagers BEFORE matches so the `no_picks_after_result` trigger does not reject
them.

Usage:
    # From the public backups/ snapshot:
    python3 scripts/restore-from-json.py --output /tmp/wbp-restore.sql

    # From a full export-everything.py directory:
    python3 scripts/restore-from-json.py --input ~/wbp-league-backup/2026-12-25 \
                                         --output ~/wbp-league-backup/2026-12-25/restore.sql

    # Restoring into the SAME Supabase project where auth.users still exist:
    python3 scripts/restore-from-json.py --input ... --include-auth-id --output ...
"""

import argparse
import datetime
import json
import pathlib
import sys

REPO = pathlib.Path(__file__).resolve().parent.parent

# Exact load order:
#   1. members first (every other table references members.id)
#   2. scheduled_courts and all wager tables BEFORE matches!
#      no-betting-deadline.sql installs BEFORE INSERT triggers on wager_offers,
#      wager_fills and wager_counters that reject inserts when a matching row
#      already exists in `matches`. Loading wagers before matches lets every
#      historical bet restore cleanly with triggers intact.
TABLE_ORDER = [
    "members",
    "member_seasons",
    "scheduled_matches",
    "scheduled_courts",
    "wager_offers",
    "wager_fills",
    "wager_counters",
    "settle_marks",
    "matches",
    "season_awards",
    "vinnys",
    "availability",
    "reminder_log",
]

# Columns known to be JSONB in Postgres.
JSONB_COLUMNS = {
    ("scheduled_matches", "courts"),
}


def sql_ident(name):
    return '"' + str(name).replace('"', '""') + '"'


def sql_literal(table, col, value):
    if value is None:
        return "NULL"
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (int, float)):
        return str(value)
    if (table, col) in JSONB_COLUMNS or isinstance(value, (dict, list)):
        encoded = json.dumps(value, ensure_ascii=False, sort_keys=True)
        return "'" + encoded.replace("'", "''") + "'::jsonb"
    text = str(value)
    return "'" + text.replace("'", "''") + "'"


def prepare_rows(table, rows, include_auth_id=False):
    """Normalize rows for safe restore into a fresh or existing database."""
    out = []
    synthesized_emails = 0
    stripped_auth_ids = 0

    for raw in rows:
        row = dict(raw)
        if table == "members":
            # members.email is NOT NULL UNIQUE in setup.sql. Public backups
            # deliberately omit emails; synthesize deterministic placeholders
            # so the restore succeeds cleanly and emails can be re-linked later.
            if not row.get("email"):
                row["email"] = f"restored-{row['id']}@placeholder.local"
                synthesized_emails += 1
            # members.auth_id references auth.users(id). In a brand-new
            # Supabase project those auth UUIDs do not exist yet, so drop
            # auth_id unless the caller explicitly asked to keep it.
            if "auth_id" in row and not include_auth_id:
                if row["auth_id"] is not None:
                    stripped_auth_ids += 1
                row["auth_id"] = None
        out.append(row)

    return out, synthesized_emails, stripped_auth_ids


def build_restore_sql(input_dir, include_auth_id=False):
    input_dir = pathlib.Path(input_dir).resolve()
    if not input_dir.is_dir():
        raise FileNotFoundError(f"Backup directory not found: {input_dir}")

    lines = [
        "-- =====================================================================",
        "--  WBP Paddle Tennis League — Generated Restore SQL",
        f"--  Generated: {datetime.datetime.now().astimezone().isoformat()}",
        f"--  Source:    {input_dir.name}",
        "--",
        "--  Safe to run inside the Supabase SQL Editor or via psql.",
        "--  Wrapped in a transaction (all-or-nothing) with ON CONFLICT DO NOTHING",
        "--  so existing rows are never overwritten.",
        "--",
        "--  Note: assumes the schema (tables, constraints, views, RPCs) already",
        "--  exists. For a complete schema+data backup, see BACKUP-GUIDE.md.",
        "-- =====================================================================",
        "",
        "BEGIN;",
        "",
    ]

    summary = {}
    notes = []

    for table in TABLE_ORDER:
        path = input_dir / f"{table}.json"
        if not path.exists():
            continue
        raw_rows = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(raw_rows, list):
            raise ValueError(f"{path.name}: expected a JSON list")

        rows, synth_emails, stripped_auth = prepare_rows(
            table, raw_rows, include_auth_id=include_auth_id
        )
        summary[table] = len(rows)

        if synth_emails:
            notes.append(
                f"members: synthesized placeholder emails for {synth_emails} row(s) "
                "(public snapshot omits emails; re-link real emails/auth_ids after restore)."
            )
        if stripped_auth:
            notes.append(
                f"members: cleared auth_id on {stripped_auth} row(s) so restore works "
                "on a fresh Supabase project (pass --include-auth-id to keep them)."
            )

        lines.append(f"-- ---- {table} ({len(rows)} row{'s' if len(rows) != 1 else ''}) ----")
        if not rows:
            lines.append("")
            continue

        # Union of keys across all rows in this table, deterministic order.
        cols = sorted({k for r in rows for k in r.keys()})
        col_list = ", ".join(sql_ident(c) for c in cols)

        for r in rows:
            vals = ", ".join(sql_literal(table, c, r.get(c)) for c in cols)
            lines.append(
                f"INSERT INTO public.{sql_ident(table)} ({col_list}) "
                f"VALUES ({vals}) ON CONFLICT DO NOTHING;"
            )
        lines.append("")

    lines.append("COMMIT;")
    lines.append("")
    lines.append("-- ---- Verify restored row counts ----")
    verify_parts = [
        f"SELECT '{t}' AS table_name, count(*) AS rows FROM public.{sql_ident(t)}"
        for t in summary
    ]
    if verify_parts:
        lines.append("\nUNION ALL\n".join(verify_parts) + "\nORDER BY table_name;")
        lines.append("")

    if notes:
        header_notes = ["-- NOTES:"] + [f"--   * {n}" for n in notes] + [""]
        # Insert notes right after the banner, before BEGIN;
        idx = lines.index("BEGIN;")
        lines = lines[:idx] + header_notes + lines[idx:]

    return "\n".join(lines), summary, notes


def main():
    ap = argparse.ArgumentParser(
        description="Generate an FK-ordered PostgreSQL restore script from JSON backups."
    )
    ap.add_argument(
        "--input", "-i",
        default=str(REPO / "backups"),
        help="Directory containing *.json table dumps (default: backups/)",
    )
    ap.add_argument(
        "--output", "-o",
        default=None,
        help="Output .sql file path (default: print to stdout)",
    )
    ap.add_argument(
        "--include-auth-id",
        action="store_true",
        help="Keep members.auth_id values (only use if auth.users already exist in target DB)",
    )
    args = ap.parse_args()

    sql_text, summary, notes = build_restore_sql(
        args.input, include_auth_id=args.include_auth_id
    )

    if args.output:
        out_path = pathlib.Path(args.output).expanduser().resolve()
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(sql_text, encoding="utf-8")
        total = sum(summary.values())
        print(f"Wrote {out_path} ({total} rows across {len(summary)} tables)")
        for n in notes:
            print(f"  note: {n}")
    else:
        sys.stdout.write(sql_text)

    return 0


if __name__ == "__main__":
    sys.exit(main())
