-- =====================================================================
--  Monday 14 December 2026 — Drake and Dolcetti change courts
--
--  Grills' call, not the algorithm's: Drake moves from Court 2 to
--  Court 4 and Dolcetti the other way. Everyone still plays, the same
--  16 are out, and Courts 1 and 3 are untouched.
--
--    Court 2   Adams & Rayhill  vs  Dolan & Drake
--           -> Adams & Rayhill  vs  Dolan & Dolcetti
--    Court 4   McGurren & Dolcetti  vs  Rockman & Grills
--           -> McGurren & Drake     vs  Rockman & Grills
--
--  What it costs, by js/scheduler.js scoring the card as saved (-10.08)
--  against the card after this change (-12.18):
--
--    one extra opponent repeat, Adams v Dolcetti, who last met six
--    weeks ago -- (1 + 3/6) * 1.4 = 2.10, and nothing else
--
--  No partner repeats are created, nothing is a back-to-back, and both
--  courts stay inside BALANCE_FREE (gaps 0.09 -> 0.34 and 0.11 -> 0.14),
--  so the teams are no less even than they were. Drake is rated 5.00
--  here rather than the 7.33 his single match this season averages,
--  because MIN_SEED_MATCHES holds his admin rating in front until he
--  has played four.
--
--  WHY THIS EDITS IN PLACE, unlike sub-ridder-for-dolcetti.sql, which
--  voided the court and inserted a new one: nothing is priced on any
--  Dec 14 court -- zero rows in wager_offers -- so there is no bet whose
--  pairing has to be preserved. Step 1 asserts that is still true at the
--  moment you run it, and aborts the whole transaction if someone has
--  posted in the meantime. If it does abort, go back to the void-and-
--  reinsert pattern in sub-ridder-for-dolcetti.sql instead.
--
--  Availability is deliberately untouched: both men are playing.
--
--  Run in the Supabase SQL editor: Dashboard -> SQL Editor -> New query.
--  Safe to run twice -- every write is guarded on the old man still
--  being in the seat, so a second run changes nothing.
-- =====================================================================

BEGIN;

-- 1. Refuse to touch a court that anybody has bet on. There were no
--    offers when this was written; this is the check that it is still
--    so, because the board is open and bets can land at any time.
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n
    FROM wager_offers o
    JOIN scheduled_courts c ON c.id = o.court_id
   WHERE c.played_on = '2026-12-14'
     AND c.court_no IN (2, 4)
     AND o.status <> 'void';
  IF n > 0 THEN
    RAISE EXCEPTION
      'Aborting: % live offer(s) on Court 2 or 4 for 2026-12-14. '
      'Swapping players under a posted bet changes what was priced -- '
      'use the void-and-reinsert pattern in sub-ridder-for-dolcetti.sql.', n;
  END IF;
END $$;

-- 2. The names the home page and score entry read. courts is a jsonb
--    array in court order: index 1 is Court 2, index 3 is Court 4.
--    Only one team on each court changes.
UPDATE scheduled_matches
   SET courts = jsonb_set(courts, '{1,team2}', '["Dolan", "Dolcetti"]'::jsonb)
 WHERE played_on = '2026-12-14'
   AND courts->1->'team2' @> '["Drake"]'::jsonb;

UPDATE scheduled_matches
   SET courts = jsonb_set(courts, '{3,team1}', '["McGurren", "Drake"]'::jsonb)
 WHERE played_on = '2026-12-14'
   AND courts->3->'team1' @> '["Dolcetti"]'::jsonb;

-- 3. The ids the wager board reads. These two tables are separate and
--    neither derives from the other, so both have to move or the board
--    shows a pairing the home page does not.
UPDATE scheduled_courts
   SET t2p2 = (SELECT id FROM members WHERE full_name = 'Dolcetti')
 WHERE played_on = '2026-12-14'
   AND court_no  = 2
   AND t2p2      = (SELECT id FROM members WHERE full_name = 'Drake');

UPDATE scheduled_courts
   SET t1p2 = (SELECT id FROM members WHERE full_name = 'Drake')
 WHERE played_on = '2026-12-14'
   AND court_no  = 4
   AND t1p2      = (SELECT id FROM members WHERE full_name = 'Dolcetti');

COMMIT;

-- ── Verify ───────────────────────────────────────────────────────────

-- Expect Court 2 team2 = Dolan & Dolcetti, Court 4 team1 = McGurren &
-- Drake, Courts 1 and 3 exactly as they were.
SELECT jsonb_pretty(courts) AS courts
  FROM scheduled_matches
 WHERE played_on = '2026-12-14';

-- Expect four open courts, and the same two pairings as above. If this
-- disagrees with the json, the two tables have drifted apart.
SELECT c.court_no, c.status,
       m1.full_name || ' & ' || m2.full_name AS team1,
       m3.full_name || ' & ' || m4.full_name AS team2
  FROM scheduled_courts c
  JOIN members m1 ON m1.id = c.t1p1
  JOIN members m2 ON m2.id = c.t1p2
  JOIN members m3 ON m3.id = c.t2p1
  JOIN members m4 ON m4.id = c.t2p2
 WHERE c.played_on = '2026-12-14'
 ORDER BY c.court_no;

-- Expect 0. Nothing should be priced on this week yet.
SELECT count(*) AS live_offers_this_week
  FROM wager_offers o
  JOIN scheduled_courts c ON c.id = o.court_id
 WHERE c.played_on = '2026-12-14' AND o.status <> 'void';
