#!/usr/bin/env python3
"""
Email a fresh Excel archive of the WBP League database as an off-site backup.

Why this exists: backups/*.json lives in GitHub and the live data lives in
Supabase. Emailing the ~100 KB .xlsx workbook once a week (Tuesday morning,
after Monday night's scores are in) puts a third, human-readable copy in your
email archive — completely independent of both Supabase and GitHub.

PRIVACY: this repo is public, so Action logs are public. Recipient addresses
come from BACKUP_EMAIL_TO (a GitHub Secret) and are never printed.

Environment:
  RESEND_API_KEY   required unless --dry-run
  BACKUP_EMAIL_TO  required unless --dry-run (comma-separated if multiple)

Usage:
  python3 scripts/email-history-archive.py --dry-run
  python3 scripts/email-history-archive.py
"""

import argparse
import base64
import datetime as dt
import importlib.util
import json
import os
import pathlib
import sys
import tempfile
import urllib.error
import urllib.request

RESEND_URL = "https://api.resend.com/emails"
SENDER = "WBP League Backups <noreply@wbpleague.com>"
USER_AGENT = "wbp-league-backups/1.0 (+https://wbpleague.com)"

REPO = pathlib.Path(__file__).resolve().parent.parent


def load_archive_builder():
    path = REPO / "scripts" / "make-history-archive.py"
    spec = importlib.util.spec_from_file_location("make_history_archive", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod.build_workbook


def send_with_attachment(api_key, recipients, subject, html, text, filename, file_bytes):
    payload = {
        "from": SENDER,
        "to": recipients,
        "subject": subject,
        "html": html,
        "text": text,
        "attachments": [
            {
                "filename": filename,
                "content": base64.b64encode(file_bytes).decode("ascii"),
            }
        ],
    }
    req = urllib.request.Request(
        RESEND_URL,
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Authorization": "Bearer " + api_key,
            "Content-Type": "application/json",
            "User-Agent": USER_AGENT,
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=45) as resp:
        return json.load(resp)


def main():
    ap = argparse.ArgumentParser(description="Build and email the weekly WBP League Excel backup.")
    ap.add_argument("--input", "-i", default=str(REPO / "backups"),
                    help="Directory containing JSON backups (default: backups/)")
    ap.add_argument("--dry-run", action="store_true",
                    help="Build the workbook and verify payload without sending email.")
    args = ap.parse_args()

    backup_dir = pathlib.Path(args.input).resolve()
    manifest_path = backup_dir / "manifest.json"
    if not manifest_path.exists():
        sys.exit(f"No manifest.json found in {backup_dir}")

    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    counts = manifest.get("tables", {})
    today = dt.date.today().isoformat()
    filename = f"WBP-league-history-{today}.xlsx"

    build_workbook = load_archive_builder()
    with tempfile.TemporaryDirectory() as tmp:
        out_path = pathlib.Path(tmp) / filename
        _, tabs = build_workbook(str(backup_dir), str(out_path))
        file_bytes = out_path.read_bytes()

    matches_n = counts.get("matches", 0)
    members_n = counts.get("members", 0)
    total_rows = sum(counts.values())
    size_kb = len(file_bytes) / 1024

    subject = f"WBP League Weekly Backup — {today} ({matches_n} matches)"
    summary_rows = "".join(
        f"<tr><td style='padding:2px 12px 2px 0;font-family:monospace;'>{t}</td>"
        f"<td style='padding:2px 0;text-align:right;font-family:monospace;'>{n}</td></tr>"
        for t, n in sorted(counts.items())
    )
    html = f"""\
<div style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;
            font-size:14px;line-height:1.5;color:#1a1a1a;max-width:520px;">
  <p>Attached is this week's WBP Paddle Tennis League archive (<strong>{filename}</strong>,
     {size_kb:.0f} KB, {len(tabs)} tabs).</p>
  <p><strong>{total_rows:,} total rows</strong> ({matches_n} matches, {members_n} members/guests):</p>
  <table style="border-collapse:collapse;margin:0.5rem 0 1rem;">{summary_rows}</table>
  <p style="color:#4a4a4a;font-size:12px;">
    This is your off-site Excel copy. Machine-restorable JSON snapshots live in
    <code>backups/</code> in git, and can be converted to SQL with
    <code>scripts/restore-from-json.py</code>.
  </p>
</div>"""

    text_lines = [
        f"WBP League Weekly Backup — {today}",
        f"Attachment: {filename} ({size_kb:.0f} KB, {len(tabs)} tabs)",
        f"Total: {total_rows} rows",
        "",
    ] + [f"  {t:<20} {n:>5}" for t, n in sorted(counts.items())]
    text = "\n".join(text_lines)

    print(f"Built {filename}: {size_kb:.1f} KB, {len(tabs)} tabs, {total_rows} rows")

    if args.dry_run:
        print("Dry run — email not sent.")
        print(f"Subject: {subject}")
        return 0

    api_key = os.environ.get("RESEND_API_KEY", "").strip()
    raw_to = os.environ.get("BACKUP_EMAIL_TO", "").strip()
    recipients = [a.strip() for a in raw_to.split(",") if a.strip()]

    if not recipients:
        print("BACKUP_EMAIL_TO secret is not set — skipping email send.")
        print("Add BACKUP_EMAIL_TO in GitHub Repo Settings -> Secrets -> Actions to enable weekly emails.")
        return 0
    if not api_key:
        sys.exit("RESEND_API_KEY is not set.")

    try:
        send_with_attachment(api_key, recipients, subject, html, text, filename, file_bytes)
    except urllib.error.HTTPError as e:
        sys.exit(f"Resend API failed: HTTP {e.code} {e.read().decode()[:300]}")

    print(f"Sent weekly backup archive to {len(recipients)} recipient(s).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
