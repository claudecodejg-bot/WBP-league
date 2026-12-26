-- ============================================================
--  WBP League — Web Push Notifications (Phone App Alerts)
-- ============================================================
--  Run this once in Supabase SQL Editor:
--    https://supabase.com/dashboard/project/htmrvfkaudpevmzgteyh/sql/new
--
--  Creates two tables:
--    1. push_subscriptions — each opted-in phone/browser endpoint,
--       tied to the signed-in member so admins can target everyone,
--       players on next Monday's courts, or missing availability.
--    2. push_announcements — audit log of alerts sent from Admin.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id   uuid        NOT NULL REFERENCES public.members(id) ON DELETE CASCADE,
  endpoint    text        NOT NULL UNIQUE,
  p256dh      text        NOT NULL,
  auth        text        NOT NULL,
  user_agent  text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS push_subscriptions_member_idx
  ON public.push_subscriptions (member_id);

CREATE TABLE IF NOT EXISTS public.push_announcements (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  title        text        NOT NULL,
  body         text        NOT NULL,
  url          text        NOT NULL DEFAULT 'index.html',
  audience     text        NOT NULL DEFAULT 'all',
  sent_by      uuid        REFERENCES public.members(id) ON DELETE SET NULL,
  sent_count   integer     NOT NULL DEFAULT 0,
  failed_count integer     NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now()
);

-- ── Row Level Security ──────────────────────────────────────────────────

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_announcements ENABLE ROW LEVEL SECURITY;

-- Members manage only their own device subscriptions.
DROP POLICY IF EXISTS "Members read own push subscriptions" ON public.push_subscriptions;
CREATE POLICY "Members read own push subscriptions"
  ON public.push_subscriptions FOR SELECT
  USING (
    member_id = (SELECT id FROM public.members WHERE auth_id = auth.uid() LIMIT 1)
    OR EXISTS (SELECT 1 FROM public.members WHERE auth_id = auth.uid() AND is_admin = true)
  );

DROP POLICY IF EXISTS "Members insert own push subscriptions" ON public.push_subscriptions;
CREATE POLICY "Members insert own push subscriptions"
  ON public.push_subscriptions FOR INSERT
  WITH CHECK (
    member_id = (SELECT id FROM public.members WHERE auth_id = auth.uid() LIMIT 1)
  );

DROP POLICY IF EXISTS "Members update own push subscriptions" ON public.push_subscriptions;
CREATE POLICY "Members update own push subscriptions"
  ON public.push_subscriptions FOR UPDATE
  USING (
    member_id = (SELECT id FROM public.members WHERE auth_id = auth.uid() LIMIT 1)
  )
  WITH CHECK (
    member_id = (SELECT id FROM public.members WHERE auth_id = auth.uid() LIMIT 1)
  );

DROP POLICY IF EXISTS "Members delete own push subscriptions" ON public.push_subscriptions;
CREATE POLICY "Members delete own push subscriptions"
  ON public.push_subscriptions FOR DELETE
  USING (
    member_id = (SELECT id FROM public.members WHERE auth_id = auth.uid() LIMIT 1)
  );

-- Only admins can view the sent announcements log (Edge Function writes with service role).
DROP POLICY IF EXISTS "Admins read push announcements" ON public.push_announcements;
CREATE POLICY "Admins read push announcements"
  ON public.push_announcements FOR SELECT
  USING (
    EXISTS (SELECT 1 FROM public.members WHERE auth_id = auth.uid() AND is_admin = true)
  );

-- Verify tables exist
SELECT table_name
FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_name IN ('push_subscriptions', 'push_announcements')
ORDER BY table_name;
