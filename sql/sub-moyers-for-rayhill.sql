-- =====================================================================
--  Monday 14 December 2026 — Moyers subs in for Rayhill on Court 2
--
--  Rayhill dropped out. Moyers takes his seat and nothing else on the
--  card moves: Courts 1, 3 and 4 are untouched, and so are the two bets
--  on Courts 3 and 4.
--
--    Court 2   Adams & Rayhill  vs  Dolan & Dolcetti
--           -> Adams & Moyers   vs  Dolan & Dolcetti
--
--  Moyers is a guest with three matches this season, under
--  MIN_SEED_MATCHES, so js/scheduler.js values him at his admin rating
--  of 5.85 rather than his average. That is close to Rayhill's 6.46,
--  which is why dropping him straight into the seat barely moves the
--  court: sides 12.26 v 13.21, a gap of 0.95.
--
--  The three ways to split Adams, Moyers, Dolan and Dolcetti score:
--
--    Adams & Moyers   vs Dolan & Dolcetti   -10.06   gap 0.95
--    Adams & Dolcetti vs Dolan & Moyers     -27.57   gap 2.15
--    Adams & Dolan    vs Moyers & Dolcetti  -76.58   gap 3.28
--
--  Grills took the first. It carries two repeats -- Adams partnered
--  Moyers four weeks ago, and played Dolcetti six weeks ago -- and the
--  other two carry fewer, the third none at all, but both wreck the
--  balance to get there. 0.95 is the only gap of the three anywhere
--  near the free band.
--
--  Also considered and declined: redoing Court 1 as well, which scores
--  6 points better across the card and would have voided no additional
--  bet, Court 1 being the one court nobody had bet on. It needed six
--  people told instead of one.
--
--  No guest row and no member_seasons row are needed. Moyers has
--  already played three times this season without one -- guests come
--  through on match rows alone.
--
--  THE BET. Baum had $5 to win $10 on side 2, posted at 12:48pm today,
--  priced against Adams & Rayhill. Rayhill is not playing, so the court
--  he priced no longer exists and the offer is voided. Nothing was
--  matched -- no wager_fills rows -- so nobody is owed anything. Step 1
--  says so out loud if that has changed by the time you run it: it does
--  not abort, because the void has to happen either way, but you would
--  want to tell whoever took it.
--
--  Run in the Supabase SQL editor: Dashboard -> SQL Editor -> New query.
--  Safe to run twice -- every write is guarded on Rayhill still being in
--  the seat, so a second run does nothing.
-- =====================================================================

BEGIN;

-- 1. Say so if anybody has matched a pick on this court. Not fatal, but
--    it changes who you owe an explanation to.
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n
    FROM wager_fills f
    JOIN wager_offers o ON o.id = f.offer_id
    JOIN scheduled_courts c ON c.id = o.court_id
   WHERE c.played_on = '2026-12-14'
     AND c.court_no  = 2
     AND c.status   <> 'void';
  IF n > 0 THEN
    RAISE WARNING
      '% matched pick(s) on Court 2 are being voided with the court. '
      'Nobody is owed money, but tell them.', n;
  END IF;
END $$;

-- 2. Void the picks first, while the court is still findable. Same two
--    writes void_court() makes -- that function is admin-only via
--    auth_is_admin(), which has no JWT to read in the SQL editor.
UPDATE wager_offers
   SET status = 'void'
 WHERE court_id IN (
   SELECT c.id FROM scheduled_courts c
    WHERE c.played_on = '2026-12-14'
      AND c.court_no  = 2
      AND c.status   <> 'void'
      AND c.t1p2 = (SELECT id FROM members WHERE full_name = 'Rayhill'))
   AND status <> 'void';

-- 3. Then the court. Voided rather than deleted so the void pick keeps
--    pointing at the pairing it was actually made on.
UPDATE scheduled_courts
   SET status = 'void'
 WHERE played_on = '2026-12-14'
   AND court_no  = 2
   AND status   <> 'void'
   AND t1p2 = (SELECT id FROM members WHERE full_name = 'Rayhill');

-- 4. The new Court 2, so the board reopens on the pairing that will
--    actually be played. The partial unique index on
--    (played_on, court_no) ignores void rows, so both can sit there.
INSERT INTO scheduled_courts (
  season, played_on, week_label, court_no,
  t1p1, t1p2, t2p1, t2p2, location, start_time, closes_at)
SELECT old.season, old.played_on, old.week_label, old.court_no,
       old.t1p1,
       (SELECT id FROM members WHERE full_name = 'Moyers'),
       old.t2p1, old.t2p2,
       old.location, old.start_time, old.closes_at
  FROM scheduled_courts old
 WHERE old.played_on = '2026-12-14'
   AND old.court_no  = 2
   AND old.status    = 'void'
   AND old.t1p2 = (SELECT id FROM members WHERE full_name = 'Rayhill')
   AND NOT EXISTS (SELECT 1 FROM scheduled_courts
                    WHERE played_on = '2026-12-14'
                      AND court_no  = 2
                      AND status   <> 'void');

-- 5. The names the home page and score entry read. courts is a jsonb
--    array in court order; index 1 is Court 2. team2 is unchanged.
UPDATE scheduled_matches
   SET courts = jsonb_set(courts, '{1,team1}', '["Adams", "Moyers"]'::jsonb)
 WHERE played_on = '2026-12-14'
   AND courts->1->'team1' @> '["Rayhill"]'::jsonb;

-- 6. Rayhill said yes for Monday, so the availability tally still counts
--    him. Only touches a row that already exists. Moyers' own answer is
--    left exactly as he set it.
UPDATE availability
   SET is_available = false
 WHERE week_start = '2026-12-14'
   AND member_id = (SELECT id FROM members WHERE full_name = 'Rayhill');

COMMIT;

-- ── Verify ───────────────────────────────────────────────────────────

-- Expect Court 2 team1 = Adams & Moyers; 1, 3 and 4 exactly as before.
SELECT jsonb_pretty(courts) AS courts
  FROM scheduled_matches
 WHERE played_on = '2026-12-14';

-- Expect five rows: courts 1, 3, 4 open, the old court 2 void, and a new
-- court 2 open with Moyers in it. If this disagrees with the json above,
-- the two tables have drifted apart.
SELECT c.court_no, c.status,
       m1.full_name || ' & ' || m2.full_name AS team1,
       m3.full_name || ' & ' || m4.full_name AS team2
  FROM scheduled_courts c
  JOIN members m1 ON m1.id = c.t1p1
  JOIN members m2 ON m2.id = c.t1p2
  JOIN members m3 ON m3.id = c.t2p1
  JOIN members m4 ON m4.id = c.t2p2
 WHERE c.played_on = '2026-12-14'
 ORDER BY c.court_no, c.status;

-- Expect Baum's $5/$10 as the only row, status void. Courts 3 and 4 must
-- not appear -- if they do, their bets were voided too.
SELECT m.full_name, o.risk_cents, o.win_cents, o.status
  FROM wager_offers o
  JOIN members m ON m.id = o.offered_by
  JOIN scheduled_courts c ON c.id = o.court_id
 WHERE c.played_on = '2026-12-14' AND c.court_no = 2
 ORDER BY o.created_at;

-- Expect 2: Baum's picks on Courts 3 and 4, still live and untouched.
SELECT count(*) AS live_offers_left_this_week
  FROM wager_offers o
  JOIN scheduled_courts c ON c.id = o.court_id
 WHERE c.played_on = '2026-12-14' AND o.status = 'open';

-- Expect 0. Nothing on Court 2 was ever matched.
SELECT count(*) AS matched_picks_struck_off
  FROM wager_fills f
  JOIN wager_offers o ON o.id = f.offer_id
  JOIN scheduled_courts c ON c.id = o.court_id
 WHERE c.played_on = '2026-12-14' AND c.court_no = 2;
