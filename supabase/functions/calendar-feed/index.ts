// ============================================================
//  WBP League — Supabase Edge Function: calendar-feed
// ============================================================
//  Returns a subscribable RFC 5545 iCalendar (.ics / webcal://) feed
//  containing ONLY one member's scheduled matches:
//    1. Monday paddle courts they are scheduled to play (from scheduled_courts,
//       excluding void courts and canceled_nights)
//    2. League Padel matches they have joined (from padel_games + padel_rsvps)
//
//  Usage:
//    GET /functions/v1/calendar-feed?member=<member-uuid>
//
//  No custom secrets required — SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY
//  are injected automatically by Supabase. Turn OFF "Verify JWT" in the
//  function's Details tab so Apple/Google/Outlook Calendar can poll it.
// ============================================================

import { createClient } from 'npm:@supabase/supabase-js@2'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DEFAULT_DURATION_MINS = 90

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

function icsEscape(str: unknown): string {
  return String(str ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
}

function parseTime12(raw: unknown): { hour: number; minute: number } {
  const s = String(raw || '').trim()
  const m = s.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i)
  if (!m) return { hour: 19, minute: 0 }
  let hour = parseInt(m[1], 10)
  const minute = m[2] ? parseInt(m[2], 10) : 0
  const mer = m[3]?.toLowerCase()
  if (mer === 'pm' && hour < 12) hour += 12
  if (mer === 'am' && hour === 12) hour = 0
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return { hour: 19, minute: 0 }
  return { hour, minute }
}

function localStamp(y: number, m: number, d: number, hour: number, minute: number): string {
  return `${y}${pad2(m)}${pad2(d)}T${pad2(hour)}${pad2(minute)}00`
}

function eventTimestamps(playedOn: string, timeStr: string | null, durationMins = DEFAULT_DURATION_MINS) {
  const [y, mo, da] = String(playedOn || '').split('-').map(Number)
  if (!y || !mo || !da) return null
  const { hour, minute } = parseTime12(timeStr)
  const totalEnd = hour * 60 + minute + durationMins
  const endDate = new Date(Date.UTC(y, mo - 1, da, 0, totalEnd, 0))
  return {
    start: localStamp(y, mo, da, hour, minute),
    end: localStamp(
      endDate.getUTCFullYear(),
      endDate.getUTCMonth() + 1,
      endDate.getUTCDate(),
      endDate.getUTCHours(),
      endDate.getUTCMinutes(),
    ),
  }
}

function daysAgoISO(days: number): string {
  const d = new Date(Date.now() - days * 86400000)
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', {
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
      },
    })
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return new Response('Method not allowed', { status: 405 })
  }

  const reqUrl = new URL(req.url)
  const memberId = (reqUrl.searchParams.get('member') || '').trim()
  if (!UUID_RE.test(memberId)) {
    return new Response('Missing or invalid ?member= parameter.', { status: 400 })
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const serviceKey  = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!supabaseUrl || !serviceKey) {
    return new Response('Server misconfigured.', { status: 500 })
  }

  const db = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  const cutoff = daysAgoISO(30)

  const [membersRes, canceledRes, courtsRes, myPadelRes] = await Promise.all([
    db.from('members').select('id, full_name'),
    db.from('canceled_nights').select('played_on'),
    db.from('scheduled_courts')
      .select('id, played_on, week_label, court_no, t1p1, t1p2, t2p1, t2p2, location, start_time, status')
      .neq('status', 'void')
      .gte('played_on', cutoff)
      .or(`t1p1.eq.${memberId},t1p2.eq.${memberId},t2p1.eq.${memberId},t2p2.eq.${memberId}`)
      .order('played_on', { ascending: true }),
    db.from('padel_rsvps')
      .select('game_id')
      .eq('member_id', memberId),
  ])

  if (membersRes.error) {
    return new Response('Failed to load members.', { status: 500 })
  }

  const nameById = Object.fromEntries(
    (membersRes.data || []).map((m) => [m.id, m.full_name]),
  )
  const memberName = nameById[memberId]
  if (!memberName) {
    return new Response('Member not found.', { status: 404 })
  }

  const canceledSet = new Set(
    (canceledRes.error ? [] : (canceledRes.data || [])).map((r) => r.played_on),
  )

  const stampUtc = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')

  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//WBP League//My Matches Calendar//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${icsEscape(`WBP League — ${memberName}`)}`,
    'X-WR-TIMEZONE:America/New_York',
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
    'X-PUBLISHED-TTL:PT1H',
    'BEGIN:VTIMEZONE',
    'TZID:America/New_York',
    'BEGIN:DAYLIGHT',
    'TZOFFSETFROM:-0500',
    'TZOFFSETTO:-0400',
    'TZNAME:EDT',
    'DTSTART:19700308T020000',
    'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU',
    'END:DAYLIGHT',
    'BEGIN:STANDARD',
    'TZOFFSETFROM:-0400',
    'TZOFFSETTO:-0500',
    'TZNAME:EST',
    'DTSTART:19701101T020000',
    'RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU',
    'END:STANDARD',
    'END:VTIMEZONE',
  ]

  // ── 1. Monday League Paddle courts for this member ──────────────────
  const myCourts = (courtsRes.data || []).filter((c) => !canceledSet.has(c.played_on))
  for (const c of myCourts) {
    const ts = eventTimestamps(c.played_on, c.start_time, DEFAULT_DURATION_MINS)
    if (!ts) continue

    const loc = String(c.location || 'Woodway CC').trim() || 'Woodway CC'
    const t1 = [c.t1p1, c.t1p2].map((id) => nameById[id] || '?').join(' & ')
    const t2 = [c.t2p1, c.t2p2].map((id) => nameById[id] || '?').join(' & ')
    const descParts = [
      `${t1} vs ${t2}`,
      c.week_label ? c.week_label : null,
      'https://wbpleague.com/',
    ].filter(Boolean)

    lines.push(
      'BEGIN:VEVENT',
      `UID:wbp-paddle-${c.id}@wbpleague.com`,
      `DTSTAMP:${stampUtc}`,
      `DTSTART;TZID=America/New_York:${ts.start}`,
      `DTEND;TZID=America/New_York:${ts.end}`,
      `SUMMARY:${icsEscape(`WBP Paddle — Court ${c.court_no} (${loc})`)}`,
      `LOCATION:${icsEscape(`${loc}, Darien, CT`)}`,
      `DESCRIPTION:${icsEscape(descParts.join('\n'))}`,
      'END:VEVENT',
    )
  }

  // ── 2. League Padel matches this member joined ──────────────────────
  const padelGameIds = (myPadelRes.error ? [] : (myPadelRes.data || [])).map((r) => r.game_id)
  if (padelGameIds.length > 0) {
    const [gamesRes, allRsvpsRes] = await Promise.all([
      db.from('padel_games')
        .select('id, created_by, played_on, start_time, location, extra_guests, note, status')
        .in('id', padelGameIds)
        .eq('status', 'open')
        .gte('played_on', cutoff)
        .order('played_on', { ascending: true }),
      db.from('padel_rsvps')
        .select('game_id, member_id, created_at')
        .in('game_id', padelGameIds)
        .order('created_at', { ascending: true }),
    ])

    const rsvpsByGame: Record<string, string[]> = {}
    for (const r of (allRsvpsRes.data || [])) {
      ;(rsvpsByGame[r.game_id] ||= []).push(nameById[r.member_id] || 'Member')
    }

    for (const g of (gamesRes.data || [])) {
      const ts = eventTimestamps(g.played_on, g.start_time, DEFAULT_DURATION_MINS)
      if (!ts) continue

      const players = [...(rsvpsByGame[g.id] || [])]
      const total = players.length + (g.extra_guests || 0)
      const guestNote = g.extra_guests ? ` (+${g.extra_guests} guest${g.extra_guests > 1 ? 's' : ''})` : ''
      const descParts = [
        `Players (${total}): ${players.join(', ')}${guestNote}`,
        g.note ? `Note: ${g.note}` : null,
        'https://wbpleague.com/#padel-games',
      ].filter(Boolean)

      lines.push(
        'BEGIN:VEVENT',
        `UID:wbp-padel-${g.id}@wbpleague.com`,
        `DTSTAMP:${stampUtc}`,
        `DTSTART;TZID=America/New_York:${ts.start}`,
        `DTEND;TZID=America/New_York:${ts.end}`,
        `SUMMARY:${icsEscape(`WBP Padel — ${g.location}`)}`,
        `LOCATION:${icsEscape(g.location)}`,
        `DESCRIPTION:${icsEscape(descParts.join('\n'))}`,
        'END:VEVENT',
      )
    }
  }

  lines.push('END:VCALENDAR', '')
  const body = lines.join('\r\n')

  return new Response(req.method === 'HEAD' ? null : body, {
    status: 200,
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': 'inline; filename="wbp-my-matches.ics"',
      'Cache-Control': 'public, max-age=300',
      'Access-Control-Allow-Origin': '*',
    },
  })
})
