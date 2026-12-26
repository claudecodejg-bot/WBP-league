// ============================================================
//  WBP League — Supabase Edge Function: send-push
// ============================================================
//  Sends Web Push notifications to subscribed WBP League members.
//
//  Required Supabase Edge Function Secrets:
//    VAPID_PUBLIC_KEY   — matches PUSH_VAPID_PUBLIC_KEY in js/config.js
//    VAPID_PRIVATE_KEY  — kept secret in Supabase only
//    VAPID_SUBJECT      — e.g. mailto:alerts@wbpleague.com
//
//  SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided
//  automatically by Supabase to every Edge Function.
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
  if (/^[a-z0-9_-]+\.html(\?[a-z0-9_=&%-]*)?$/i.test(trimmed)) return trimmed
  return 'index.html'
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS })
  }
  if (req.method !== 'POST') {
    return json({ error: 'Method not allowed' }, 405)
  }

  // ── Verify caller is a signed-in WBP League admin ───────────────────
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

  if (callerErr || !caller?.is_admin) {
    return json({ error: 'Admin access required.' }, 403)
  }

  // ── Configure VAPID keys ────────────────────────────────────────────
  const vapidPublic  = Deno.env.get('VAPID_PUBLIC_KEY')?.trim()
  const vapidPrivate = Deno.env.get('VAPID_PRIVATE_KEY')?.trim()
  const vapidSubject = Deno.env.get('VAPID_SUBJECT')?.trim() || 'mailto:alerts@wbpleague.com'

  if (!vapidPublic || !vapidPrivate) {
    return json({ error: 'Push notifications are not configured yet (missing VAPID secrets).' }, 500)
  }

  webpush.setVapidDetails(vapidSubject, vapidPublic, vapidPrivate)

  // ── Validate request payload ────────────────────────────────────────
  let payload: Record<string, unknown>
  try {
    payload = await req.json()
  } catch {
    return json({ error: 'Invalid JSON request body.' }, 400)
  }

  const title = typeof payload.title === 'string' ? payload.title.trim().slice(0, 100) : ''
  const body  = typeof payload.body  === 'string' ? payload.body.trim().slice(0, 500)  : ''
  const url   = safeRelativeUrl(payload.url)
  const audience = typeof payload.audience === 'string' ? payload.audience.trim() : 'all'
  const requestedIds = Array.isArray(payload.member_ids)
    ? payload.member_ids.filter((id): id is string => typeof id === 'string' && id.length > 0)
    : null

  if (!title || !body) {
    return json({ error: 'Both a title and message body are required.' }, 400)
  }

  // ── Fetch matching subscriptions ────────────────────────────────────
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

  const { data: subs, error: subErr } = await query
  if (subErr) {
    return json({ error: `Failed to load subscriptions: ${subErr.message}` }, 500)
  }

  if (!subs || subs.length === 0) {
    return json({ ok: true, sent: 0, failed: 0, pruned: 0, total_devices: 0, unique_members: 0 })
  }

  // ── Deliver push notifications in parallel ──────────────────────────
  const messageJson = JSON.stringify({
    title,
    body,
    url,
    tag: `wbp-${Date.now()}`,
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

  // Prune dead endpoints (uninstalled app / revoked permission)
  if (expiredIds.length > 0) {
    await adminClient.from('push_subscriptions').delete().in('id', expiredIds)
  }

  // Record in announcements audit log (skip logging empty failures? No, log all attempts)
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
