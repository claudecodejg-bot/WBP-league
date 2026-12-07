-- =====================================================================
--  Monday 7 December 2026 — Ridder subs in for Dolcetti on Court 3
--
--  Dolcetti pulled out. Ridder is a full 2026-27 member with 7 matches
--  this season, so no guest row and no sub rating are needed — the
--  scheduler already has a real average for him (6.25).
--
--  The four on the court become Grills, Baum, Luecke, Ridder. The
--  pairing algorithm in js/scheduler.js scores them:
--
--    Grills & Ridder vs Baum & Luecke    -3.40   sides 11.64 v 11.27
--    Grills & Baum   vs Ridder & Luecke  -4.79   sides 11.05 v 11.85
--    Grills & Luecke vs Baum & Ridder   -10.68   sides 10.99 v 11.92
--
--  Grills chose the second: Ridder takes Dolcetti's seat and the teams
--  are otherwise left alone. It loses to the algorithm's pick on balance
--  (gap 0.80 against 0.37) and on the all-time record of Ridder & Luecke
--  as partners (1-9, so a -0.40 bonus), but it beats it on variety —
--  nobody in it has partnered anybody else this season. 0.80 is still
--  inside the scheduler's green band.
--
--  Courts 1 and 2 are untouched, and so are the bets on them.
--
--  Court 3's two open offers (Grills $10 and Baum $15, both even money
--  on side 1) are voided. Side 1 is still Grills & Baum, but they were
--  priced against Dolcetti & Luecke at 10.85 and the other side of the
--  net is now Ridder & Luecke at 11.85 — a point stronger, and a
--  different match. Nothing was matched, so nobody is owed anything.
--
--  Run in the Supabase SQL editor: Dashboard -> SQL Editor -> New query.
--  Safe to run more than once — every step is guarded on Dolcetti still
--  being on the court, so a second run does nothing.
-- =====================================================================

BEGIN;

-- 1. The names the home page and score entry read. courts is a jsonb
--    array; index 2 is Court 3. Only team2 changes — team1 is still
--    Grills & Baum.
UPDATE scheduled_matches
   SET courts = jsonb_set(courts, '{2,team2}', '["Ridder", "Luecke"]'::jsonb)
 WHERE played_on = '2026-12-07'
   AND courts->2->'team2' @> '["Dolcetti"]'::jsonb;

-- 2. Strike the old court off the book. Same two writes void_court()
--    makes — that function is admin-only via auth_is_admin(), which has
--    no JWT to read in the SQL editor, so this does it by hand.
--
--    2a. The picks first, while the court is still findable.
UPDATE wager_offers
   SET status = 'void'
 WHERE court_id IN (
   SELECT c.id FROM scheduled_courts c
    WHERE c.played_on = '2026-12-07'
      AND c.court_no  = 3
      AND c.status   <> 'void'
      AND (SELECT id FROM members WHERE full_name = 'Dolcetti')
          IN (c.t1p1, c.t1p2, c.t2p1, c.t2p2));

--    2b. Then the court. It is voided rather than deleted so the picks
--        keep pointing at the pairing they were actually made on.
UPDATE scheduled_courts c
   SET status = 'void'
 WHERE c.played_on = '2026-12-07'
   AND c.court_no  = 3
   AND c.status   <> 'void'
   AND (SELECT id FROM members WHERE full_name = 'Dolcetti')
       IN (c.t1p1, c.t1p2, c.t2p1, c.t2p2);

-- 3. The new Court 3, so the board reopens on the pairing that will
--    actually be played. Location, start time and closing time are
--    carried across from the row just voided rather than retyped.
--    The partial unique index on (played_on, court_no) ignores void
--    rows, so the old one and this one can both sit there.
INSERT INTO scheduled_courts (
  season, played_on, week_label, court_no,
  t1p1, t1p2, t2p1, t2p2,
  location, start_time, closes_at)
SELECT old.season, old.played_on, old.week_label, old.court_no,
       (SELECT id FROM members WHERE full_name = 'Grills'),
       (SELECT id FROM members WHERE full_name = 'Baum'),
       (SELECT id FROM members WHERE full_name = 'Ridder'),
       (SELECT id FROM members WHERE full_name = 'Luecke'),
       old.location, old.start_time, old.closes_at
  FROM scheduled_courts old
 WHERE old.played_on = '2026-12-07'
   AND old.court_no  = 3
   AND old.status    = 'void'
   AND (SELECT id FROM members WHERE full_name = 'Dolcetti')
       IN (old.t1p1, old.t1p2, old.t2p1, old.t2p2)
   AND NOT EXISTS (SELECT 1 FROM scheduled_courts
                    WHERE played_on = '2026-12-07'
                      AND court_no  = 3
                      AND status   <> 'void');

-- 4. Housekeeping, same as the Drake swap in October: Dolcetti said yes
--    for tonight, so the availability tally still counts him. Only
--    touches a row that already exists. Ridder's own answer is left
--    exactly as he set it.
UPDATE availability
   SET is_available = false
 WHERE week_start = '2026-12-07'
   AND member_id = (SELECT id FROM members WHERE full_name = 'Dolcetti');

COMMIT;

-- ── Verify ───────────────────────────────────────────────────────────

-- Expect Court 3 as Grills & Baum vs Ridder & Luecke, 1 and 2 unchanged.
SELECT jsonb_pretty(courts) AS courts
  FROM scheduled_matches
 WHERE played_on = '2026-12-07';

-- Expect four rows: courts 1 and 2 open, the old court 3 void, and a new
-- court 3 open with Ridder in it.
SELECT c.court_no, c.status,
       m1.full_name || ' & ' || m2.full_name AS team1,
       m3.full_name || ' & ' || m4.full_name AS team2
  FROM scheduled_courts c
  JOIN members m1 ON m1.id = c.t1p1
  JOIN members m2 ON m2.id = c.t1p2
  JOIN members m3 ON m3.id = c.t2p1
  JOIN members m4 ON m4.id = c.t2p2
 WHERE c.played_on = '2026-12-07'
 ORDER BY c.court_no, c.status;

-- Expect 2 void offers (Grills $10, Baum $15) and no live ones on the old
-- court. Courts 1 and 2 must not appear.
SELECT m.full_name, o.risk_cents, o.win_cents, o.status
  FROM wager_offers o
  JOIN members m ON m.id = o.offered_by
  JOIN scheduled_courts c ON c.id = o.court_id
 WHERE c.played_on = '2026-12-07' AND c.court_no = 3
 ORDER BY o.created_at;

-- Expect 0. Nothing on court 3 was ever matched, so nothing is owed.
SELECT count(*) AS matched_picks_struck_off
  FROM wager_fills f
  JOIN wager_offers o ON o.id = f.offer_id
  JOIN scheduled_courts c ON c.id = o.court_id
 WHERE c.played_on = '2026-12-07' AND c.court_no = 3;
