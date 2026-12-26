#!/usr/bin/env python3
"""
Build one human-readable .xlsx from the JSON snapshot in backups/.

The JSON files are the real backup (machine-restorable, diffable in git).
This is the companion a person can actually open: member ids resolved to
names, scores laid out as a scoreline, one tab per table, sorted oldest
first. Nothing here is a source of truth -- it is generated from the JSON,
so it is gitignored and safe to delete. Refresh it with:

    python3 scripts/backup-data.py && python3 scripts/make-history-archive.py

Written to the repo ROOT on purpose. The keep-alive Action runs
`git add backups/`, and a generated binary landing there would get
committed on every snapshot.
"""
import argparse, json, os, sys
from collections import defaultdict
from datetime import date
from openpyxl import Workbook
from openpyxl.styles import Font, Alignment, PatternFill
from openpyxl.utils import get_column_letter

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def build_workbook(backup_dir, out_path):
    """Build the human-readable .xlsx archive from JSON files in backup_dir."""
    def load(t, required=True):
        p = os.path.join(backup_dir, t + ".json")
        if not os.path.exists(p):
            if required:
                raise FileNotFoundError(f"Missing {p}")
            return []
        return json.load(open(p, encoding="utf-8"))

    members = {m["id"]: m for m in load("members")}

    def name(mid):
        if not mid:
            return ""
        m = members.get(mid)
        return m["full_name"] if m else "(unknown: %s)" % mid[:8]

    HEAD = Font(bold=True, color="FFFFFF")
    FILL = PatternFill("solid", fgColor="2F4858")

    def sheet(wb, title, headers, rows, widths=None, freeze="A2"):
        ws = wb.create_sheet(title)
        ws.append(headers)
        for c in ws[1]:
            c.font, c.fill = HEAD, FILL
            c.alignment = Alignment(vertical="center")
        for r in rows:
            ws.append(r)
        ws.freeze_panes = freeze
        ws.auto_filter.ref = ws.dimensions
        for i, h in enumerate(headers, 1):
            w = (widths or {}).get(h)
            if not w:
                longest = max([len(str(h))] + [len(str(r[i - 1])) for r in rows[:400]] or [0])
                w = min(max(longest + 2, 9), 42)
            ws.column_dimensions[get_column_letter(i)].width = w
        return ws

    wb = Workbook()
    wb.remove(wb.active)

    # ---- Matches -----------------------------------------------------------
    def scoreline(m):
        parts = []
        for s in (1, 2, 3):
            a, b = m.get("team1_set%d" % s), m.get("team2_set%d" % s)
            if a is None and b is None:
                continue
            parts.append("%s-%s" % ("" if a is None else a, "" if b is None else b))
        return " ".join(parts)

    def sets_won(m):
        w1 = w2 = 0
        for s in (1, 2, 3):
            a, b = m.get("team1_set%d" % s), m.get("team2_set%d" % s)
            if a is None or b is None:
                continue
            if a > b:
                w1 += 1
            elif b > a:
                w2 += 1
        return w1, w2

    mt = sorted(load("matches"), key=lambda m: (m.get("played_on") or "", m.get("season") or ""))
    rows = []
    for m in mt:
        w1, w2 = sets_won(m)
        g1 = sum(m.get("team1_set%d" % s) or 0 for s in (1, 2, 3))
        g2 = sum(m.get("team2_set%d" % s) or 0 for s in (1, 2, 3))
        rows.append([
            m.get("season", ""), m.get("played_on", ""), m.get("week_label", ""),
            name(m.get("team1_player1")), name(m.get("team1_player2")),
            name(m.get("team2_player1")), name(m.get("team2_player2")),
            scoreline(m), w1, w2, g1, g2,
            "Team 1" if w1 > w2 else ("Team 2" if w2 > w1 else "tie/unfinished"),
            m.get("id", ""),
        ])
    sheet(wb, "Matches",
          ["Season", "Played on", "Week", "T1 player 1", "T1 player 2", "T2 player 1",
           "T2 player 2", "Score", "T1 sets", "T2 sets", "T1 games", "T2 games", "Winner", "Row id"],
          rows, widths={"Row id": 38, "Score": 16})

    # ---- Season summary ---------------------------------------------------
    per = defaultdict(lambda: {"matches": 0, "first": "", "last": "", "players": set()})
    for m in mt:
        s = per[m.get("season", "")]
        s["matches"] += 1
        d = m.get("played_on") or ""
        if d:
            s["first"] = min(s["first"] or d, d)
            s["last"] = max(s["last"], d)
        for k in ("team1_player1", "team1_player2", "team2_player1", "team2_player2"):
            if m.get(k):
                s["players"].add(m[k])
    roster = defaultdict(set)
    for r in load("member_seasons"):
        roster[r["season"]].add(r["member_id"])
    rows = [[s, v["matches"], len(v["players"]), len(roster.get(s, ())), v["first"], v["last"]]
            for s, v in sorted(per.items())]
    rows.append(["TOTAL", sum(v["matches"] for v in per.values()), "", "", "", ""])
    ws = sheet(wb, "Season summary",
               ["Season", "Matches", "Players who played", "Roster size", "First match", "Last match"], rows)
    for c in ws[ws.max_row]:
        c.font = Font(bold=True)

    # ---- Season awards ----------------------------------------------------
    rows = sorted(([a.get("season", ""), name(a.get("member_id")), a.get("homie_weeks"),
                    a.get("vinnys_nights"), a.get("id", "")] for a in load("season_awards", required=False)),
                  key=lambda r: (r[0], r[1]))
    sheet(wb, "Season awards",
          ["Season", "Member", "Homie weeks", "Vinny's nights", "Row id"], rows,
          widths={"Row id": 38})

    # ---- Rosters ----------------------------------------------------------
    rows = sorted(([r["season"], name(r["member_id"]),
                    "guest" if members.get(r["member_id"], {}).get("is_guest") else "member"]
                   for r in load("member_seasons")), key=lambda r: (r[0], r[1]))
    sheet(wb, "Rosters by season", ["Season", "Member", "Status"], rows)

    # ---- Vinny's ----------------------------------------------------------
    rows = sorted(([v.get("played_on", ""), name(v.get("member_id")), name(v.get("recorded_by")),
                    (v.get("created_at") or "")[:19].replace("T", " ")]
                   for v in load("vinnys", required=False)), key=lambda r: (r[0], r[1]))
    sheet(wb, "Vinny's nights", ["Match night", "Member", "Recorded by", "Recorded at"], rows)

    # ---- Members ----------------------------------------------------------
    seasons_of = defaultdict(list)
    for r in load("member_seasons"):
        seasons_of[r["member_id"]].append(r["season"])
    played = defaultdict(int)
    for m in mt:
        for k in ("team1_player1", "team1_player2", "team2_player1", "team2_player2"):
            if m.get(k):
                played[m[k]] += 1
    rows = sorted(([m["full_name"], "guest" if m.get("is_guest") else "member",
                    len(seasons_of.get(m["id"], [])), played.get(m["id"], 0),
                    min(seasons_of[m["id"]]) if seasons_of.get(m["id"]) else "",
                    max(seasons_of[m["id"]]) if seasons_of.get(m["id"]) else "",
                    m["id"]] for m in members.values()), key=lambda r: r[0])
    sheet(wb, "Members", ["Name", "Status", "Seasons on a roster", "Matches played",
                          "First season", "Last season", "Row id"], rows,
          widths={"Row id": 38})

    # ---- Wagers -----------------------------------------------------------
    courts = {c["id"]: c for c in load("scheduled_courts", required=False)}

    def court_of(cid):
        c = courts.get(cid)
        if not c:
            return ("", "", "(court no longer scheduled)")
        t1 = "%s & %s" % (name(c.get("t1p1")), name(c.get("t1p2")))
        t2 = "%s & %s" % (name(c.get("t2p1")), name(c.get("t2p2")))
        return (c.get("played_on", ""), c.get("court_no", ""), "%s v %s" % (t1, t2))

    def dollars(cents):
        return "" if cents is None else round(cents / 100.0, 2)

    offers_list = load("wager_offers", required=False)
    offers = {o["id"]: o for o in offers_list}

    rows = []
    for o in sorted(offers_list, key=lambda o: (o.get("created_at") or "")):
        night, court_no, matchup = court_of(o.get("court_id"))
        rows.append([(o.get("created_at") or "")[:19].replace("T", " "),
                     o.get("season", ""), night, court_no, matchup,
                     name(o.get("offered_by")),
                     "Team %s" % o.get("side") if o.get("side") else "",
                     dollars(o.get("risk_cents")), dollars(o.get("win_cents")),
                     dollars(o.get("risk_open_cents")), dollars(o.get("win_open_cents")),
                     o.get("status", ""), o.get("id", "")])
    sheet(wb, "Wager offers",
          ["Posted at", "Season", "Match night", "Court", "Matchup", "Offered by",
           "Backing", "Risk $", "To win $", "Risk unfilled $", "Win unfilled $",
           "Status", "Row id"],
          rows, widths={"Row id": 38, "Matchup": 40})

    rows = []
    for f in sorted(load("wager_fills", required=False), key=lambda f: (f.get("created_at") or "")):
        o = offers.get(f.get("offer_id"), {})
        night, court_no, matchup = court_of(o.get("court_id"))
        rows.append([(f.get("created_at") or "")[:19].replace("T", " "),
                     night, court_no, matchup,
                     name(o.get("offered_by")),
                     "Team %s" % o.get("side") if o.get("side") else "",
                     name(f.get("taker")),
                     dollars(f.get("poster_risk_cents")),
                     dollars(f.get("taker_risk_cents")),
                     f.get("offer_id", "")])
    sheet(wb, "Wager fills",
          ["Filled at", "Match night", "Court", "Matchup", "Offered by", "Poster backing",
           "Taken by", "Poster risk $", "Taker risk $", "Offer id"],
          rows, widths={"Offer id": 38, "Matchup": 40})

    rows = []
    for c in sorted(load("wager_counters", required=False), key=lambda c: (c.get("created_at") or "")):
        o = offers.get(c.get("offer_id"), {})
        night, court_no, matchup = court_of(o.get("court_id"))
        rows.append([(c.get("created_at") or "")[:19].replace("T", " "),
                     night, court_no, matchup,
                     name(c.get("countered_by")),
                     dollars(c.get("risk_cents")), dollars(c.get("win_cents")),
                     c.get("status", ""),
                     (c.get("resolved_at") or "")[:19].replace("T", " "),
                     c.get("offer_id", "")])
    sheet(wb, "Wager counters",
          ["Countered at", "Match night", "Court", "Matchup", "Countered by",
           "Risk $", "To win $", "Status", "Resolved at", "Offer id"],
          rows, widths={"Offer id": 38, "Matchup": 40})

    # ---- Scheduled courts -------------------------------------------------
    rows = []
    for c in sorted(courts.values(), key=lambda c: (c.get("played_on") or "", c.get("court_no") or 0)):
        rows.append([c.get("played_on", ""), c.get("court_no", ""), c.get("location", ""),
                     c.get("start_time", ""),
                     "%s & %s" % (name(c.get("t1p1")), name(c.get("t1p2"))),
                     "%s & %s" % (name(c.get("t2p1")), name(c.get("t2p2"))),
                     c.get("status", ""), (c.get("closes_at") or "")[:19].replace("T", " "),
                     c.get("id", "")])
    sheet(wb, "Scheduled courts",
          ["Match night", "Court", "Location", "Start", "Team 1", "Team 2",
           "Status", "Betting closes", "Row id"],
          rows, widths={"Row id": 38})

    # ---- Readme (first tab) -----------------------------------------------
    ws = wb.create_sheet("Readme", 0)
    manifest_file = os.path.join(backup_dir, "manifest.json")
    snap = json.load(open(manifest_file, encoding="utf-8")) if os.path.exists(manifest_file) else {"tables": {}}
    lines = [
        ("WBP Paddle Tennis League — full history archive", True),
        ("", False),
        ("Generated %s from the JSON snapshot in %s." % (date.today().isoformat(), os.path.basename(backup_dir)), False),
        ("Everything here is derived. The restorable backup is the JSON / SQL, not this file.", False),
        ("", False),
        ("WHAT IS IN THE SNAPSHOT", True),
    ] + [("    %-20s %5d rows" % (t, n), False) for t, n in sorted(snap.get("tables", {}).items())] + [
        ("", False),
        ("HOW THE BACKUP WORKS", True),
        ("    A GitHub Action snapshots public tables to backups/*.json daily and commits", False),
        ("    whenever data changes. Each commit is a restore point in git history.", False),
        ("    Script: scripts/backup-data.py   Workflow: .github/workflows/keep-supabase-awake.yml", False),
        ("    See BACKUP-GUIDE.md for the full pg_dump backup and restore steps.", False),
        ("", False),
        ("TABS", True),
        ("    Matches             every match ever recorded, %d rows, oldest first" % len(mt), False),
        ("    Season summary      match and roster counts per season", False),
        ("    Season awards       homie weeks and Vinny's nights by season", False),
        ("    Rosters by season   who was on the roster each year", False),
        ("    Vinny's nights      who went out after a match night", False),
        ("    Members             every player, with span and match count", False),
        ("    Wager offers/fills/counters, Scheduled courts", False),
        ("                        the ROCK Bottom Wagers board.", False),
    ]
    for text, bold in lines:
        ws.append([text])
        if bold:
            ws.cell(ws.max_row, 1).font = Font(bold=True, size=12)
    ws.column_dimensions["A"].width = 96
    ws["A1"].font = Font(bold=True, size=14)

    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    wb.save(out_path)
    return out_path, wb.sheetnames


def main():
    ap = argparse.ArgumentParser(description="Build human-readable Excel history archive from JSON backup.")
    ap.add_argument("--input", "-i", default=os.path.join(REPO, "backups"),
                    help="Folder containing JSON table backups (default: backups/)")
    ap.add_argument("--output", "-o",
                    default=os.path.join(REPO, "WBP-league-history-%s.xlsx" % date.today().isoformat()),
                    help="Output .xlsx path (default: repo root WBP-league-history-YYYY-MM-DD.xlsx)")
    args = ap.parse_args()

    out, tabs = build_workbook(args.input, args.output)
    print("wrote", out)
    print("tabs:", ", ".join(tabs))
    return 0


if __name__ == "__main__":
    sys.exit(main())
