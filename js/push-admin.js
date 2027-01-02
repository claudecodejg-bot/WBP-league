// =============================================
//  Admin Panel — Send Phone Alerts (Web Push)
// =============================================

import { supabase, escapeHtml as esc } from './supabase-client.js?v=f799637d'
import { CURRENT_SEASON } from './config.js?v=e40fbdd9'
import { upcomingWeeks, toISODate } from './season-weeks.js?v=2e23cd94'
import {
  detectPushSupport,
  getLocalSubscription,
  subscribeDevice,
  unsubscribeDevice,
  safeAlertUrl,
} from './push.js?v=d8ddd63f'

const TEMPLATES = {
  courts: {
    label: 'Courts Posted',
    title: 'Monday Courts Are Posted',
    body:  'Check your court, partner, and start time on WBP League.',
    url:   'index.html',
  },
  padel: {
    label: 'Padel Court Posted',
    title: 'Padel Court Is Posted!',
    body:  'A League Padel match is open — tap to sign up if you want to play!',
    url:   'index.html#padel-games',
  },
  availability: {
    label: 'Set Availability',
    title: 'Set Your Availability',
    body:  'Please let us know if you can play this coming Monday.',
    url:   'availability.html',
  },
  results: {
    label: 'Results Up',
    title: 'Match Results Are In',
    body:  'Scores and updated standings are live on WBP League.',
    url:   'results.html',
  },
  writeup: {
    label: 'Weekly Write-up',
    title: 'New Weekly Write-up',
    body:  'Read the latest match night recap on WBP League.',
    url:   'writeups.html',
  },
}

const DEST_PAGES = [
  ['index.html',             'Home (Courts)'],
  ['index.html#padel-games', 'League Padel'],
  ['availability.html',      'Availability'],
  ['results.html',           'Results'],
  ['standings.html',         'Standings'],
  ['picks.html',             'ROCK Wagers'],
  ['writeups.html',          'Write-ups'],
]

function shortWhen(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) +
    ' · ' + d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
}

function audienceLabel(code) {
  return {
    test_self:     'Test (Self)',
    all:           'All Subscribed',
    playing_next:  'Playing Next Night',
    missing_avail: 'Missing Availability',
    padel_new:              'Padel (Match Posted)',
    padel_full:             'Padel (Court Full)',
    wager_new:              'ROCK Wager (New Offer)',
    wager_taken:            'ROCK Wager (Accepted)',
    wager_counter:          'ROCK Wager (Counter)',
    wager_counter_accepted: 'ROCK Wager (Counter Accepted)',
  }[code] || code
}

export async function initPushAdmin(container, adminMember) {
  if (!container || !adminMember) return

  const todayISO = toISODate(new Date())
  const weeks = upcomingWeeks()
  const nextMonday = weeks[0] || null

  const [
    membersRes,
    rosterRes,
    subsRes,
    upcomingRes,
    availRes,
    logsRes,
  ] = await Promise.all([
    supabase.from('members').select('id, full_name, is_guest').order('full_name'),
    supabase.from('member_seasons').select('member_id').eq('season', CURRENT_SEASON),
    supabase.from('push_subscriptions').select('id, member_id, updated_at'),
    supabase.from('matches')
      .select('played_on, team1_player1, team1_player2, team2_player1, team2_player2')
      .gte('played_on', todayISO)
      .is('team1_set1', null)
      .order('played_on', { ascending: true }),
    nextMonday
      ? supabase.from('availability').select('member_id').eq('week_start', nextMonday)
      : Promise.resolve({ data: [], error: null }),
    supabase.from('push_announcements')
      .select('id, title, body, audience, sent_count, failed_count, created_at')
      .order('created_at', { ascending: false })
      .limit(5),
  ])

  // Graceful message if the SQL migration hasn't been run in Supabase yet
  if (subsRes.error && (subsRes.error.code === '42P01' || /push_subscriptions/i.test(subsRes.error.message || ''))) {
    container.innerHTML = `
      <div class="alert alert-info">
        Phone alerts aren&rsquo;t activated in Supabase yet. Run <code>sql/add-push-notifications.sql</code>
        in Supabase SQL Editor and deploy the <code>send-push</code> Edge Function to enable this panel.
      </div>`
    return
  }

  const allMembers  = membersRes.data || []
  const nameById    = Object.fromEntries(allMembers.map(m => [m.id, m.full_name]))
  const rosterIds   = new Set((rosterRes.data || []).map(r => r.member_id))
  const activeRoster = allMembers.filter(m => !m.is_guest && rosterIds.has(m.id))

  const subs        = subsRes.data || []
  const subMemberIds = new Set(subs.map(s => s.member_id))

  // Players on the next scheduled night
  const upcomingRows = upcomingRes.data || []
  const nextPlayedOn = upcomingRows[0]?.played_on || null
  const playingNextIds = new Set()
  if (nextPlayedOn) {
    upcomingRows.filter(m => m.played_on === nextPlayedOn).forEach(m => {
      ;[m.team1_player1, m.team1_player2, m.team2_player1, m.team2_player2]
        .filter(Boolean).forEach(id => playingNextIds.add(id))
    })
  }
  const playingNextSubIds = [...playingNextIds].filter(id => subMemberIds.has(id))

  // Active members who haven't set availability for next Monday
  const answeredIds = new Set((availRes.data || []).map(a => a.member_id))
  const missingAvailSubIds = activeRoster
    .map(m => m.id)
    .filter(id => !answeredIds.has(id) && subMemberIds.has(id))

  const subscribedRoster = activeRoster.filter(m => subMemberIds.has(m.id))
  const unsubscribedRoster = activeRoster.filter(m => !subMemberIds.has(m.id))
  const selfSubscribed = subMemberIds.has(adminMember.id)

  // Local device subscription status (so admin can opt this phone in right here)
  const localSupport = detectPushSupport()
  const localSub = localSupport === 'ready' ? await getLocalSubscription() : null

  const deviceBannerHtml = (() => {
    if (localSub) {
      return `
        <div class="push-device-row push-device-on">
          <span>&#9989; This device is subscribed to alerts.</span>
          <button type="button" class="push-link-btn" id="admin-device-off">Turn off</button>
        </div>`
    }
    if (localSupport === 'ios_needs_install') {
      return `
        <div class="push-device-row">
          <span>&#128241; To receive test alerts on this iPhone, add WBP League to your Home Screen first, then open it from the icon.</span>
        </div>`
    }
    if (localSupport === 'denied') {
      return `
        <div class="push-device-row">
          <span>&#128277; Notifications are blocked in this browser&rsquo;s settings.</span>
        </div>`
    }
    if (localSupport === 'ready') {
      return `
        <div class="push-device-row">
          <span>&#128276; Want to test alerts on this device first?</span>
          <button type="button" class="btn btn-secondary" id="admin-device-on" style="padding:0.35rem 0.75rem;font-size:0.82rem;">Enable on This Device</button>
        </div>`
    }
    return ''
  })()

  const tplChips = Object.entries(TEMPLATES).map(([key, t]) =>
    `<button type="button" class="push-tpl-chip" data-tpl="${key}">${esc(t.label)}</button>`
  ).join('')

  const destOptions = DEST_PAGES.map(([val, lbl]) =>
    `<option value="${val}">${esc(lbl)}</option>`
  ).join('')

  const logs = logsRes.data || []
  const logsHtml = logs.length === 0
    ? '<p class="push-log-empty">No alerts sent yet.</p>'
    : `<div class="push-log-list">${logs.map(l => `
        <div class="push-log-row">
          <div class="push-log-main">
            <strong>${esc(l.title)}</strong>
            <span class="push-log-body">${esc(l.body)}</span>
          </div>
          <div class="push-log-meta">
            <span>${esc(audienceLabel(l.audience))}</span>
            <span>&middot; ${l.sent_count} sent${l.failed_count ? `, ${l.failed_count} failed` : ''}</span>
            <span>&middot; ${esc(shortWhen(l.created_at))}</span>
          </div>
        </div>`).join('')}</div>`

  container.innerHTML = `
    ${deviceBannerHtml}

    <div class="push-sub-summary">
      <div>
        <strong>${subscribedRoster.length} of ${activeRoster.length}</strong> active members have alerts enabled
        <span class="push-sub-devices">(${subs.length} ${subs.length === 1 ? 'device' : 'devices'} total)</span>
      </div>
      <details class="push-sub-details">
        <summary>Who&rsquo;s subscribed?</summary>
        <div class="push-sub-lists">
          <div><strong>On (${subscribedRoster.length}):</strong> ${subscribedRoster.length ? subscribedRoster.map(m => esc(m.full_name)).join(', ') : 'None yet'}</div>
          <div><strong>Not yet (${unsubscribedRoster.length}):</strong> ${unsubscribedRoster.length ? unsubscribedRoster.map(m => esc(m.full_name)).join(', ') : 'Everyone is in!'}</div>
        </div>
      </details>
    </div>

    <div id="push-send-alert" class="alert hidden"></div>

    <div class="push-tpl-row">
      <span class="push-tpl-lbl">Quick fill:</span>
      ${tplChips}
    </div>

    <div class="form-group">
      <label for="push-audience">Send To</label>
      <select id="push-audience">
        <option value="test_self">Just Me — Test (${selfSubscribed ? 'subscribed' : 'enable on this device first'})</option>
        <option value="all">All Subscribed Members (${subMemberIds.size} ${subMemberIds.size === 1 ? 'member' : 'members'})</option>
        <option value="playing_next"${playingNextSubIds.length === 0 ? ' disabled' : ''}>Playing Next Scheduled Night${nextPlayedOn ? ` (${nextPlayedOn})` : ''} — ${playingNextSubIds.length} subscribed</option>
        <option value="missing_avail"${missingAvailSubIds.length === 0 ? ' disabled' : ''}>Haven&rsquo;t Set Availability${nextMonday ? ` (${nextMonday})` : ''} — ${missingAvailSubIds.length} subscribed</option>
      </select>
    </div>

    <div class="form-group">
      <label for="push-title">Alert Title</label>
      <input type="text" id="push-title" maxlength="100" placeholder="e.g. Monday Courts Are Posted">
    </div>

    <div class="form-group">
      <label for="push-body">Message</label>
      <textarea id="push-body" rows="3" maxlength="500" placeholder="Short message that pops up on members' phones…"></textarea>
    </div>

    <div class="form-group">
      <label for="push-url">Opens When Tapped</label>
      <select id="push-url">${destOptions}</select>
    </div>

    <button type="button" class="btn btn-primary" id="push-send-btn" style="width:100%">
      &#128276; Send Phone Alert
    </button>

    <div class="push-log-wrap">
      <div class="push-log-head">Recent Alerts</div>
      ${logsHtml}
    </div>
  `

  // Wire local device opt-in/out buttons
  container.querySelector('#admin-device-on')?.addEventListener('click', async e => {
    const btn = e.currentTarget
    btn.disabled = true
    btn.textContent = 'Enabling…'
    try {
      await subscribeDevice(adminMember.id)
      initPushAdmin(container, adminMember)
    } catch (err) {
      btn.disabled = false
      btn.textContent = 'Enable on This Device'
      showAlert(err.message || 'Could not enable alerts on this device.', 'error')
    }
  })

  container.querySelector('#admin-device-off')?.addEventListener('click', async e => {
    e.currentTarget.disabled = true
    await unsubscribeDevice()
    initPushAdmin(container, adminMember)
  })

  const alertEl  = container.querySelector('#push-send-alert')
  const titleEl  = container.querySelector('#push-title')
  const bodyEl   = container.querySelector('#push-body')
  const urlEl    = container.querySelector('#push-url')
  const audEl    = container.querySelector('#push-audience')
  const sendBtn  = container.querySelector('#push-send-btn')

  function showAlert(msg, type = 'info') {
    alertEl.textContent = msg
    alertEl.className = `alert alert-${type}`
  }

  function applyTemplate(key) {
    const t = TEMPLATES[key]
    if (!t) return
    titleEl.value = t.title
    bodyEl.value  = t.body
    urlEl.value   = t.url
  }

  container.querySelectorAll('.push-tpl-chip').forEach(btn => {
    btn.addEventListener('click', () => applyTemplate(btn.dataset.tpl))
  })

  // Support deep link from Scheduler (?alert=courts)
  const preset = new URLSearchParams(window.location.search).get('alert')
  if (preset && TEMPLATES[preset]) {
    applyTemplate(preset)
    if (preset === 'courts' && subMemberIds.size > 0) audEl.value = 'all'
    container.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  sendBtn.addEventListener('click', async () => {
    const title    = titleEl.value.trim()
    const body     = bodyEl.value.trim()
    const url      = safeAlertUrl(urlEl.value)
    const audience = audEl.value

    if (!title || !body) {
      showAlert('Enter both an alert title and a message first.', 'error')
      return
    }

    let memberIds = null
    let targetDesc = 'yourself (test)'
    if (audience === 'all') {
      targetDesc = `all ${subMemberIds.size} subscribed member(s)`
    } else if (audience === 'playing_next') {
      memberIds = playingNextSubIds
      targetDesc = `${playingNextSubIds.length} subscribed player(s) on ${nextPlayedOn}`
    } else if (audience === 'missing_avail') {
      memberIds = missingAvailSubIds
      targetDesc = `${missingAvailSubIds.length} member(s) who haven't set availability`
    }

    if (audience !== 'test_self') {
      const ok = window.confirm(`Send this phone alert to ${targetDesc}?\n\n"${title}"\n${body}`)
      if (!ok) return
    }

    sendBtn.disabled = true
    sendBtn.textContent = 'Sending…'
    alertEl.classList.add('hidden')

    try {
      const reqBody = { title, body, url, audience }
      if (memberIds !== null) reqBody.member_ids = memberIds

      const { data, error } = await supabase.functions.invoke('send-push', { body: reqBody })

      if (error) {
        let detail = error.message || 'Failed to reach send-push function.'
        try {
          const errJson = await error.context?.json?.()
          if (errJson?.error) detail = errJson.error
        } catch {}
        throw new Error(detail)
      }

      if (data?.error) throw new Error(data.error)

      const sent   = data?.sent ?? 0
      const failed = data?.failed ?? 0
      const pruned = data?.pruned ?? 0

      if (sent === 0 && failed === 0) {
        showAlert('No subscribed devices matched that audience. Make sure alerts are enabled on at least one device first.', 'info')
      } else {
        let msg = `Sent to ${sent} ${sent === 1 ? 'device' : 'devices'}`
        if (data?.unique_members) msg += ` (${data.unique_members} ${data.unique_members === 1 ? 'member' : 'members'})`
        if (failed > 0) msg += ` · ${failed} failed`
        if (pruned > 0) msg += ` (${pruned} expired cleaned up)`
        msg += '.'
        showAlert(msg, failed > 0 && sent === 0 ? 'error' : 'success')
        titleEl.value = ''
        bodyEl.value  = ''
        // Refresh log & counts after a brief moment
        setTimeout(() => initPushAdmin(container, adminMember), 1400)
      }
    } catch (err) {
      showAlert(err.message || 'Could not send phone alert.', 'error')
    } finally {
      sendBtn.disabled = false
      sendBtn.textContent = '\u{1F514} Send Phone Alert'
    }
  })

  // Keep nameById referenced for future custom targeting
  void nameById
}
