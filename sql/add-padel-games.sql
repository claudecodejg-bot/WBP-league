-- ============================================================
--  WBP League — League Padel Pickup Games
-- ============================================================
--  Run once in Supabase SQL Editor:
--    https://supabase.com/dashboard/project/htmrvfkaudpevmzgteyh/sql/new
--
--  Creates:
--    1. public.padel_games — open pickup games posted by members
--       at The Sports Haus or Ox Ridge.
--    2. public.padel_rsvps — ordered signups (FIFO) so the first 4
--       fill Court 1, the next 4 spin up Court 2, etc.
--
--  Designed cleanly so future Padel match scores & rankings can
--  reference padel_games.id directly.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.padel_games (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by   uuid        NOT NULL REFERENCES public.members(id) ON DELETE CASCADE,
  played_on    date        NOT NULL,
  start_time   text        NOT NULL,
  location     text        NOT NULL CHECK (location IN ('The Sports Haus', 'Ox Ridge')),
  extra_guests smallint    NOT NULL DEFAULT 0 CHECK (extra_guests BETWEEN 0 AND 2),
  note         text,
  status       text        NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'canceled')),
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS padel_games_upcoming_idx
  ON public.padel_games (played_on, created_at)
  WHERE status = 'open';

CREATE TABLE IF NOT EXISTS public.padel_rsvps (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id     uuid        NOT NULL REFERENCES public.padel_games(id) ON DELETE CASCADE,
  member_id   uuid        NOT NULL REFERENCES public.members(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (game_id, member_id)
);

CREATE INDEX IF NOT EXISTS padel_rsvps_game_idx
  ON public.padel_rsvps (game_id, created_at);

-- ── Row Level Security ──────────────────────────────────────────────────

ALTER TABLE public.padel_games ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.padel_rsvps ENABLE ROW LEVEL SECURITY;

-- Anyone visiting the site can view open Padel games & who is in.
DROP POLICY IF EXISTS "Public read padel games" ON public.padel_games;
CREATE POLICY "Public read padel games"
  ON public.padel_games FOR SELECT
  USING (true);

-- Any signed-in league member can post a new Padel game under their own member_id.
DROP POLICY IF EXISTS "Members create padel games" ON public.padel_games;
CREATE POLICY "Members create padel games"
  ON public.padel_games FOR INSERT
  WITH CHECK (
    created_by = (SELECT id FROM public.members WHERE auth_id = auth.uid() LIMIT 1)
  );

-- Organizer or admin can update/cancel a Padel game.
DROP POLICY IF EXISTS "Organizer or admin updates padel games" ON public.padel_games;
CREATE POLICY "Organizer or admin updates padel games"
  ON public.padel_games FOR UPDATE
  USING (
    created_by = (SELECT id FROM public.members WHERE auth_id = auth.uid() LIMIT 1)
    OR EXISTS (SELECT 1 FROM public.members WHERE auth_id = auth.uid() AND is_admin = true)
  )
  WITH CHECK (
    created_by = (SELECT id FROM public.members WHERE auth_id = auth.uid() LIMIT 1)
    OR EXISTS (SELECT 1 FROM public.members WHERE auth_id = auth.uid() AND is_admin = true)
  );

-- Public read on RSVPs so the home page shows who is in / waitlist order.
DROP POLICY IF EXISTS "Public read padel rsvps" ON public.padel_rsvps;
CREATE POLICY "Public read padel rsvps"
  ON public.padel_rsvps FOR SELECT
  USING (true);

-- Any signed-in member can RSVP themselves into an open game.
DROP POLICY IF EXISTS "Members join padel games" ON public.padel_rsvps;
CREATE POLICY "Members join padel games"
  ON public.padel_rsvps FOR INSERT
  WITH CHECK (
    member_id = (SELECT id FROM public.members WHERE auth_id = auth.uid() LIMIT 1)
    AND EXISTS (
      SELECT 1 FROM public.padel_games g
      WHERE g.id = game_id AND g.status = 'open'
    )
  );

-- A member can drop themselves out; organizer or admin can also remove an RSVP.
DROP POLICY IF EXISTS "Members leave padel games" ON public.padel_rsvps;
CREATE POLICY "Members leave padel games"
  ON public.padel_rsvps FOR DELETE
  USING (
    member_id = (SELECT id FROM public.members WHERE auth_id = auth.uid() LIMIT 1)
    OR EXISTS (
      SELECT 1 FROM public.padel_games g
      WHERE g.id = game_id
        AND g.created_by = (SELECT id FROM public.members WHERE auth_id = auth.uid() LIMIT 1)
    )
    OR EXISTS (SELECT 1 FROM public.members WHERE auth_id = auth.uid() AND is_admin = true)
  );

-- Verify tables exist
SELECT table_name
FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_name IN ('padel_games', 'padel_rsvps')
ORDER BY table_name;
