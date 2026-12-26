# WBP League — Backup & Restore Guide

This site uses a **3-2-1 backup strategy** (3 copies, across 3 independent providers, with automated daily snapshots and zero monthly cost):

| Layer | What it captures | Frequency | Where it lives |
|---|---|---|---|
| **1. Public git snapshot** (`scripts/backup-data.py`) | All 11 public tables (`matches`, `members` names, `member_seasons`, `season_awards`, `vinnys`, wagers, schedules) | **Daily** (commits only when changed) | `backups/*.json` in this repo |
| **2. Weekly Excel archive email** (`scripts/email-history-archive.py`) | Human-readable `.xlsx` workbook (matches, season summaries, rosters, awards, Vinny's, wagers) | **Every Tuesday morning** (after Monday paddle) | Your email inbox (via Resend) |
| **3. Private full `pg_dump`** (`scripts/private-backup-repo/full-backup.yml`) | **Everything:** full `public` schema (tables, constraints, views, RLS policies, triggers, RPCs) + ALL data (including `availability`, member emails, `sub_rating`) + `auth_users` | **Daily** | A separate **private** GitHub repo (`wbp-league-backups`) |
| **4. Manual local + iCloud export** (`scripts/export-everything.py`) | Full JSON + `.xlsx` + `restore.sql` written directly to iCloud Drive (or `~/wbp-league-backup/`) | Whenever you want a local copy | Your Mac / iCloud Drive |

---

## One-Time Setup (5 minutes)

### A. Enable the weekly backup email
You already have `RESEND_API_KEY` configured in this repository's GitHub Secrets. Add one more secret:

1. Go to this repo on GitHub → **Settings → Secrets and variables → Actions**.
2. Click **New repository secret**.
3. Name: `BACKUP_EMAIL_TO`
4. Value: your email address (or comma-separated addresses if you want a co-admin copied too).
5. Test it anytime under **Actions → Weekly backup email → Run workflow**.

### B. Set up the private full `pg_dump` backup repo
This captures your live database **schema, views, RLS policies, RPC functions, triggers, and private tables** (`availability`, member emails, `sub_rating`) automatically every day:

1. On GitHub, create a new **Private** repository named `wbp-league-backups` (initialize with a README).
2. Add a file at `.github/workflows/full-backup.yml` and paste the contents of `scripts/private-backup-repo/full-backup.yml`.
3. In **Supabase Dashboard → Connect → Session pooler**, copy the IPv4 PostgreSQL connection string (`postgresql://postgres.<ref>:<password>@aws-0-....pooler.supabase.com:5432/postgres`).
   - *Important:* use the **Session pooler** string (port `5432`, IPv4), not the IPv6-only direct host, because GitHub Actions runners are IPv4-only.
4. In `wbp-league-backups` → **Settings → Secrets and variables → Actions**, add:
   - `SUPABASE_DB_URL` = the Session pooler connection string above
   - `SUPABASE_SECRET_KEY` = your Supabase secret key *(optional, also backs up `auth-users.json`)*
5. Go to **Actions → Full Supabase Backup → Run workflow** to verify your first full dump commits cleanly to `latest/`.

---

## Manual Full Export Anytime (Mac / iCloud)

Run in Terminal (uses `read -s` so the key never enters shell history):

```zsh
read -s "SB_SECRET?Supabase secret key: " && echo
SB_SECRET="$SB_SECRET" python3 scripts/export-everything.py
unset SB_SECRET
```

By default on macOS, this writes to your iCloud Drive (`~/Library/Mobile Documents/com~apple~CloudDocs/WBP-League-Backups/<today>/`, falling back to `~/wbp-league-backup/<today>/`) and automatically creates:
- All 13 table JSON dumps + `auth_users.json` + `manifest.json`
- `WBP-league-history-<today>.xlsx` (human-readable workbook)
- `restore.sql` (single-file, FK-ordered SQL restore script)

---

## How to Restore

### Option 1 — Full disaster recovery from the private `pg_dump` (fastest)
If you ever need to stand up a brand-new Supabase project from scratch:

```zsh
psql "$NEW_SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f latest/public-full.sql
```

That restores **every table, constraint, index, view, RLS policy, trigger, RPC function, and row** in one command. Then re-invite your 16 members in Supabase Auth (using the emails saved in `latest/auth-users.json` / `members`) and link `members.auth_id` to their new `auth.users.id`.

### Option 2 — Restore data from JSON (`backups/` or `export-everything.py`)
Generate a single transaction-wrapped, FK- and trigger-safe SQL file:

```zsh
# From the public git snapshot:
python3 scripts/restore-from-json.py --output /tmp/wbp-restore.sql

# Or from a full export-everything.py folder:
python3 scripts/restore-from-json.py \
  --input ~/wbp-league-backup/2026-12-25 \
  --output /tmp/wbp-restore.sql
```

Then run `/tmp/wbp-restore.sql` in the Supabase SQL Editor (or with `psql`). It runs inside `BEGIN ... COMMIT` with `ON CONFLICT DO NOTHING`, so it is safe to re-run and will never overwrite existing rows.

---

## Built-In Safety Guards

- **Loud CI alerts:** `.github/workflows/keep-supabase-awake.yml` pings Supabase first, then runs `backup-data.py` *without* `continue-on-error`—if anything fails, GitHub emails you.
- **Row-drop protection:** `backup-data.py` compares new row counts against the previous `backups/manifest.json` and refuses to overwrite `backups/` if a historical table unexpectedly drops to 0 or shrinks sharply (pass `--allow-drop` only if you intentionally deleted rows).
