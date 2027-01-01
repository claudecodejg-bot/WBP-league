// ============================================================
//  WBP League — Supabase Edge Function: send-push
// ============================================================
//  Sends Web Push notifications to subscribed WBP League members.
//
//  Supports two modes:
//    1. Admin announcements (default): requires caller.is_admin = true.
//    2. Member Padel alerts (kind = 'padel_new' | 'padel_full'):
//       any signed-in member can trigger server-verified notifications
//       when posting a new Padel match or filling a 4-player court.
//
//  Required Supabase Edge Function Secrets:
//    VAPID_PUBLIC_KEY   — matches PUSH_VAPID_PUBLIC_KEY in js/config.js
//    VAPID_PRIVATE_KEY  — kept secret in Supabase only
//    VAPID_SUBJECT      — e.g. mailto:alerts@wbpleague.com
// ============================================================

import { createClient } from 'npm:@supabase/supabase-js@2'
import webpush from 'npm:web-push@3.6.7'

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  })
}

function safeRelativeUrl(raw: unknown): string {
  if (typeof raw !== 'string') return 'index.html'
  const trimmed = raw.trim()
  if (/^[a-z0-9_-]+\.html(\?[a-z0-9_=&%-]*)?(#[a-z0-9_-]+)?$/i.test(trimmed)) return trimmed
  return 'index.html'
}

function formatShortDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  if (!y || !m || !d) return iso
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0))
  return dt.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  })
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS })
  }
  if (req.method !== 'POST') {
    return json({ error: 'Method not allowed' }, 405)
  }

  // ── Verify caller is a signed-in WBP League member ──────────────────
  const authHeader = req.headers.get('Authorization') || ''
  const token = authHeader.replace(/^Bearer\s+/i, '').trim()
  if (!token) {
    return json({ error: 'Missing authorization token.' }, 401)
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const serviceKey  = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!supabaseUrl || !serviceKey) {
    return json({ error: 'Server missing Supabase environment variables.' }, 500)
  }

  const adminClient = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  const { data: userData, error: userErr } = await adminClient.auth.getUser(token)
  if (userErr || !userData?.user) {
    return json({ error: 'Invalid or expired sign-in session.' }, 401)
  }

  const { data: caller, error: callerErr } = await adminClient
    .from('members')
    .select('id, full_name, is_admin')
    .eq('auth_id', userData.user.id)
    .single()

  if (callerErr || !caller) {
    return json({ error: 'Member account not found.' }, 403)
  }

  // ── Configure VAPID keys ────────────────────────────────────────────
  const vapidPublic  = Deno.env.get('VAPID_PUBLIC_KEY')?.trim()
  const vapidPrivate = Deno.env.get('VAPID_PRIVATE_KEY')?.trim()
  const vapidSubject = Deno.env.get('VAPID_SUBJECT')?.trim() || 'mailto:alerts@wbpleague.com'

  if (!vapidPublic || !vapidPrivate) {
    return json({ error: 'Push notifications are not configured yet (missing VAPID secrets).' }, 500)
  }

  webpush.setVapidDetails(vapidSubject, vapidPublic, vapidPrivate)

  // ── Parse request payload ───────────────────────────────────────────
  let payload: Record<string, unknown>
  try {
    payload = await req.json()
  } catch {
    return json({ error: 'Invalid JSON request body.' }, 400)
  }

  const kind = typeof payload.kind === 'string' ? payload.kind.trim() : 'admin'

  let title = ''
  let body  = ''
  let url   = 'index.html'
  let audience = 'all'
  let subs: Array<{ id: string; member_id: string; endpoint: string; p256dh: string; auth: string }> = []

  // ── Mode A: Member Padel alerts (server-verified against DB) ────────
  if (kind === 'padel_new' || kind === 'padel_full') {
    const gameId = typeof payload.game_id === 'string' ? payload.game_id.trim() : ''
    if (!gameId) {
      return json({ error: 'Missing game_id.' }, 400)
    }

    const { data: game, error: gameErr } = await adminClient
      .from('padel_games')
      .select('id, created_by, played_on, start_time, location, extra_guests, note, status, created_at')
      .eq('id', gameId)
      .single()

    if (gameErr || !game || game.status !== 'open') {
      return json({ error: 'Open Padel game not found.' }, 404)
    }

    const { data: rsvps } = await adminClient
      .from('padel_rsvps')
      .select('member_id')
      .eq('game_id', game.id)

    const rsvpIds = (rsvps || []).map((r) => r.member_id)
    const total = rsvpIds.length + (game.extra_guests || 0)
    const whenLabel = `${formatShortDate(game.played_on)} at ${game.start_time}`
    url = 'index.html#padel-games'

    if (kind === 'padel_new') {
      // Only the organizer (or an admin) can broadcast a newly created game,
      // and only within 10 minutes of creating it to prevent re-trigger spam.
      const ageMs = Date.now() - new Date(game.created_at).getTime()
      if (caller.id !== game.created_by && !caller.is_admin) {
        return json({ error: 'Only the match organizer can send this alert.' }, 403)
      }
      if (ageMs > 10 * 60 * 1000) {
        return json({ error: 'Alert window expired for this game.' }, 400)
      }

      const spotsOpen = Math.max(1, 4 - total)
      const spotText = `${spotsOpen} spot${spotsOpen === 1 ? '' : 's'} open`
      const noteSuffix = game.note ? ` — "${game.note.slice(0, 90)}"` : ''

      title = `Padel Match — ${game.location}`
      body  = `${caller.full_name} wants to play ${whenLabel} (${spotText})${noteSuffix}. Tap to jump in!`
      audience = 'padel_new'

      // Ping everyone subscribed EXCEPT the organizer who just posted it
      const { data: foundSubs, error: subErr } = await adminClient
        .from('push_subscriptions')
        .select('id, member_id, endpoint, p256dh, auth')
        .neq('member_id', game.created_by)

      if (subErr) return json({ error: `Failed to load subscriptions: ${subErr.message}` }, 500)
      subs = foundSubs || []
    } else {
      // padel_full: triggered when a member joins and completes a 4-player court
      if (!rsvpIds.includes(caller.id)) {
        return json({ error: 'Caller is not in this Padel game.' }, 403)
      }
      if (total < 4 || total % 4 !== 0) {
        return json({ ok: true, sent: 0, failed: 0, pruned: 0, total_devices: 0, unique_members: 0 })
      }
      // Don't ping the organizer if they're the one who just tapped
      if (caller.id === game.created_by) {
        return json({ ok: true, sent: 0, failed: 0, pruned: 0, total_devices: 0, unique_members: 0 })
      }

      const courtCount = total / 4
      title = courtCount === 1
        ? `Padel Court Full! (${total}/${total})`
        : `${courtCount} Padel Courts Full! (${total}/${total})`
      body  = `${caller.full_name} just filled Court ${courtCount} for ${whenLabel} at ${game.location}.`
      audience = 'padel_full'

      const { data: foundSubs, error: subErr } = await adminClient
        .from('push_subscriptions')
        .select('id, member_id, endpoint, p256dh, auth')
        .eq('member_id', game.created_by)

      if (subErr) return json({ error: `Failed to load subscriptions: ${subErr.message}` }, 500)
      subs = foundSubs || []
    }
  } else {
    // ── Mode B: Admin announcement ────────────────────────────────────
    if (!caller.is_admin) {
      return json({ error: 'Admin access required.' }, 403)
    }

    title = typeof payload.title === 'string' ? payload.title.trim().slice(0, 100) : ''
    body  = typeof payload.body  === 'string' ? payload.body.trim().slice(0, 500)  : ''
    url   = safeRelativeUrl(payload.url)
    audience = typeof payload.audience === 'string' ? payload.audience.trim() : 'all'
    const requestedIds = Array.isArray(payload.member_ids)
      ? payload.member_ids.filter((id): id is string => typeof id === 'string' && id.length > 0)
      : null

    if (!title || !body) {
      return json({ error: 'Both a title and message body are required.' }, 400)
    }

    let query = adminClient
      .from('push_subscriptions')
      .select('id, member_id, endpoint, p256dh, auth')

    if (audience === 'test_self') {
      query = query.eq('member_id', caller.id)
    } else if (requestedIds !== null) {
      if (requestedIds.length === 0) {
        return json({ ok: true, sent: 0, failed: 0, pruned: 0, total_devices: 0, unique_members: 0 })
      }
      query = query.in('member_id', requestedIds)
    }

    const { data: foundSubs, error: subErr } = await query
    if (subErr) {
      return json({ error: `Failed to load subscriptions: ${subErr.message}` }, 500)
    }
    subs = foundSubs || []
  }

  if (subs.length === 0) {
    return json({ ok: true, sent: 0, failed: 0, pruned: 0, total_devices: 0, unique_members: 0 })
  }

  // ── Deliver push notifications in parallel ──────────────────────────
  const messageJson = JSON.stringify({
    title,
    body,
    url,
    tag: `wbp-${audience}-${Date.now()}`,
  })

  let sent = 0
  let failed = 0
  const expiredIds: string[] = []
  const deliveredMembers = new Set<string>()
  const errors: string[] = []

  await Promise.allSettled(
    subs.map(async (sub) => {
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth },
          },
          messageJson,
          { TTL: 86400, urgency: 'high' },
        )
        sent++
        deliveredMembers.add(sub.member_id)
      } catch (err: unknown) {
        failed++
        const statusCode = (err as { statusCode?: number })?.statusCode
        if (statusCode === 404 || statusCode === 410) {
          expiredIds.push(sub.id)
        } else {
          const msg = (err as { message?: string })?.message || String(err)
          if (errors.length < 3) errors.push(`${statusCode || 'err'}: ${msg}`)
        }
      }
    }),
  )

  if (expiredIds.length > 0) {
    await adminClient.from('push_subscriptions').delete().in('id', expiredIds)
  }

  await adminClient.from('push_announcements').insert({
    title,
    body,
    url,
    audience,
    sent_by: caller.id,
    sent_count: sent,
    failed_count: failed,
  })

  return json({
    ok: true,
    sent,
    failed,
    pruned: expiredIds.length,
    total_devices: subs.length,
    unique_members: deliveredMembers.size,
    errors: errors.length ? errors : undefined,
  })
})
