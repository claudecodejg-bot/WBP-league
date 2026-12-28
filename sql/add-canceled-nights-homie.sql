-- =====================================================================
--  Paddle Homie Award — credit availability on canceled nights
--
--  Previously, paddle_homie(season) only counted weeks that had rows in
--  `matches`. When a Monday is canceled due to weather (e.g. storm on
--  2026-12-28), no matches are ever recorded for that date, so players
--  who had marked themselves available lost Paddle Homie credit for it.
--
--  This migration:
--    1. Adds `public.canceled_nights` to record canceled Mondays by
--       season (seeded with Monday, Dec 28, 2026 — Storm).
--    2. Updates `public.paddle_homie(p_season)` so its eligible weeks
--       include both nights played AND canceled nights (on or before
--       today in Eastern Time).
--
--  Safe to re-run in Supabase SQL Editor:
--    https://supabase.com/dashboard/project/htmrvfkaudpevmzgteyh/sql/new
-- =====================================================================

CREATE TABLE IF NOT EXISTS public.canceled_nights (
  season     text        NOT NULL,
  played_on  date        PRIMARY KEY,
  reason     text,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.canceled_nights ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public read canceled nights" ON public.canceled_nights;
CREATE POLICY "Public read canceled nights"
  ON public.canceled_nights FOR SELECT
  USING (true);

DROP POLICY IF EXISTS "Admins manage canceled nights" ON public.canceled_nights;
CREATE POLICY "Admins manage canceled nights"
  ON public.canceled_nights FOR ALL
  USING (
    EXISTS (SELECT 1 FROM public.members WHERE auth_id = auth.uid() AND is_admin = true)
  )
  WITH CHECK (
    EXISTS (SELECT 1 FROM public.members WHERE auth_id = auth.uid() AND is_admin = true)
  );

-- Record 2026-27 canceled Mondays (Dec 14 and Dec 28)
INSERT INTO public.canceled_nights (season, played_on, reason)
VALUES
  ('2026-27', '2026-12-14', 'Canceled'),
  ('2026-27', '2026-12-28', 'Storm')
ON CONFLICT (played_on) DO NOTHING;

-- Update paddle_homie() to include canceled nights
DROP FUNCTION IF EXISTS public.paddle_homie(text);

CREATE FUNCTION public.paddle_homie(p_season text)
RETURNS TABLE (member_id uuid, weeks_available int)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  WITH recorded AS (
    -- Years before the availability table: totals kept by hand.
    SELECT a.member_id, a.homie_weeks::int AS weeks_available
    FROM season_awards a
    WHERE a.season = p_season AND a.homie_weeks IS NOT NULL
  ),
  weeks AS (
    -- Nights actually played this season...
    SELECT DISTINCT played_on AS wk FROM matches WHERE season = p_season
    UNION
    -- ...plus canceled nights on or before today (ET) so players who
    -- marked themselves available still get Paddle Homie credit.
    SELECT played_on AS wk
    FROM canceled_nights
    WHERE season = p_season
      AND played_on <= (now() AT TIME ZONE 'America/New_York')::date
  ),
  has_availability AS (
    -- Did anyone answer the form at all in this season?
    SELECT EXISTS (
      SELECT 1 FROM availability av
      WHERE av.week_start IN (SELECT wk FROM weeks)
    ) AS yes
  ),
  avail AS (
    SELECT a.week_start AS wk, a.member_id
    FROM availability a
    WHERE a.is_available = true
      AND a.week_start IN (SELECT wk FROM weeks)
  ),
  answered AS (
    SELECT DISTINCT wk FROM avail
  ),
  played AS (
    -- Only for a season that has availability data: a single unanswered
    -- played night inside it credits whoever played that night.
    SELECT m.played_on AS wk, p.pid AS member_id
    FROM matches m
    CROSS JOIN LATERAL (VALUES (m.team1_player1), (m.team1_player2),
                               (m.team2_player1), (m.team2_player2)) AS p(pid)
    WHERE m.season = p_season
      AND p.pid IS NOT NULL
      AND m.played_on NOT IN (SELECT wk FROM answered)
      AND (SELECT yes FROM has_availability)
  ),
  credited AS (
    SELECT wk, member_id FROM avail
    UNION
    SELECT wk, member_id FROM played
  ),
  live AS (
    SELECT c.member_id, count(DISTINCT c.wk)::int AS weeks_available
    FROM credited c
    JOIN members mem ON mem.id = c.member_id AND mem.is_guest = false
    JOIN member_seasons ms ON ms.member_id = c.member_id AND ms.season = p_season
    GROUP BY c.member_id
  )
  -- Recorded totals win outright; live figures only where there are none.
  SELECT r.member_id, r.weeks_available FROM recorded r
  UNION ALL
  SELECT l.member_id, l.weeks_available FROM live l
  WHERE NOT EXISTS (SELECT 1 FROM recorded);
$$;

REVOKE ALL ON FUNCTION public.paddle_homie(text) FROM public;
GRANT EXECUTE ON FUNCTION public.paddle_homie(text) TO anon, authenticated;

-- ── Verify: live 2026-27 Paddle Homie leaderboard (now includes Dec 28) ──
SELECT m.full_name, h.weeks_available
  FROM public.paddle_homie('2026-27') h
  JOIN members m ON m.id = h.member_id
 ORDER BY h.weeks_available DESC, m.full_name;
