// =============================================
//  League Padel — Pickup Match Scheduler & RSVPs
// =============================================
//  Lets any signed-in member post a Padel match at The Sports Haus or
//  Ox Ridge, posts it on the main page, and pings the league via Web Push.
//
//  Dynamic court math:
//    - First 4 players fill Court 1.
//    - Players 5–7 go on the waitlist (building Court 2).
//    - Player 8 locks in Court 2 (and pings the organizer!), and so on.

import { supabase, escapeHtml as esc } from './supabase-client.js?v=f799637d'
import { toISODate } from './season-weeks.js?v=610c1ada'

export const PADEL_LOCATIONS = ['The Sports Haus', 'Ox Ridge']

export const PADEL_TIME_SLOTS = [
  '7:00 AM', '7:30 AM', '8:00 AM', '8:30 AM', '9:00 AM', '9:30 AM',
  '10:00 AM', '10:30 AM', '11:00 AM', '11:30 AM', '12:00 PM', '12:30 PM',
  '1:00 PM', '1:30 PM', '2:00 PM', '2:30 PM', '3:00 PM', '3:30 PM',
  '4:00 PM', '4:30 PM', '5:00 PM', '5:30 PM', '6:00 PM', '6:30 PM',
  '7:00 PM', '7:30 PM', '8:00 PM', '8:30 PM', '9:00 PM',
]

/**
 * Formats a YYYY-MM-DD date string as "Fri, Jan 2" in local calendar time.
 */
export function formatPadelDate(iso) {
  if (!iso) return ''
  const [y, m, d] = String(iso).split('-').map(Number)
  if (!y || !m || !d) return String(iso)
  return new Date(y, m - 1, d).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  })
}

/**
 * Computes court assignments and waitlist counts for a Padel pickup game.
 *
 * `rsvps`: array of `{ member_id, created_at }`
 * `extraGuests`: 0, 1, or 2 players already confirmed by the organizer
 * `nameById`: `{ [memberId]: fullName }`
 * `organizerId`: optional member_id so organizer's extra guest slots sit right
 *   beside them in Court 1.
 */
export function computePadelCourtState(rsvps = [], extraGuests = 0, nameById = {}, organizerId = null) {
  const guests = Math.max(0, Math.min(2, Number(extraGuests) || 0))
  const ordered = [...(rsvps || [])].sort((a, b) =>
    String(a.created_at || '').localeCompare(String(b.created_at || ''))
  )

  const slots = []
  let insertedGuests = false
  for (const r of ordered) {
    const name = nameById[r.member_id] || 'Member'
    slots.push({ memberId: r.member_id, name, isGuest: false })
    if (!insertedGuests && guests > 0 && (!organizerId || r.member_id === organizerId)) {
      for (let g = 1; g <= guests; g++) {
        slots.push({ memberId: null, name: `${name}'s +${g}`, isGuest: true })
      }
      insertedGuests = true
    }
  }
  if (!insertedGuests && guests > 0) {
    for (let g = 1; g <= guests; g++) {
      slots.push({ memberId: null, name: `Guest ${g}`, isGuest: true })
    }
  }

  const total = slots.length
  const fullCourts = Math.floor(total / 4)
  const waitlistCount = total % 4
  const nextCourtNo = fullCourts + 1
  const neededForNext = 4 - waitlistCount

  const courts = []
  for (let c = 0; c < fullCourts; c++) {
    courts.push({
      courtNo: c + 1,
      players: slots.slice(c * 4, c * 4 + 4),
    })
  }
  const waitlist = waitlistCount > 0 ? slots.slice(fullCourts * 4) : []

  let badgeText
  let badgeKind
  if (total < 4) {
    const open = 4 - total
    badgeText = `${total} of 4 in · ${open} spot${open === 1 ? '' : 's'} open`
    badgeKind = 'open'
  } else if (waitlistCount === 0) {
    badgeText = fullCourts === 1
      ? 'Court 1 Full (4/4)'
      : `${fullCourts} Courts Full (${total}/${total})`
    badgeKind = 'full'
  } else {
    badgeText = `${fullCourts} Court${fullCourts > 1 ? 's' : ''} Full + ${waitlistCount} on Waitlist`
    badgeKind = 'multi'
  }

  return {
    total,
    fullCourts,
    waitlistCount,
    nextCourtNo,
    neededForNext,
    courts,
    waitlist,
    badgeText,
    badgeKind,
  }
}

// ── UI State ─────────────────────────────────────────────────────────────

let _container = null
let _member = null
let _bannerMsg = ''
let _bannerKind = 'info'

function defaultTomorrowISO() {
  const d = new Date()
  d.setDate(d.getDate() + 1)
  return toISODate(d)
}

function getOrCreateModal() {
  let dlg = document.getElementById('padel-modal')
  if (dlg) return dlg

  dlg = document.createElement('dialog')
  dlg.id = 'padel-modal'
  dlg.className = 'padel-modal'
  dlg.innerHTML = `
    <div class="padel-modal-head">
      <div>
        <div class="padel-modal-title">&#127934; Schedule a League Padel Match</div>
        <div class="padel-modal-sub">Posts to the home page and pings members with phone alerts on.</div>
      </div>
      <button type="button" class="padel-modal-close" id="padel-close" aria-label="Close">&times;</button>
    </div>
    <form id="padel-form" class="padel-modal-body">
      <div id="padel-form-err" class="alert alert-error hidden"></div>

      <div class="form-group">
        <label for="padel-date">Date</label>
        <input type="date" id="padel-date" required>
      </div>

      <div class="form-group">
        <label for="padel-time">Time</label>
        <select id="padel-time" required>
          ${PADEL_TIME_SLOTS.map(t => `<option value="${t}"${t === '6:00 PM' ? ' selected' : ''}>${t}</option>`).join('')}
        </select>
      </div>

      <div class="form-group">
        <label for="padel-location">Location</label>
        <select id="padel-location" required>
          ${PADEL_LOCATIONS.map(loc => `<option value="${esc(loc)}">${esc(loc)}</option>`).join('')}
        </select>
      </div>

      <div class="form-group">
        <label for="padel-guests">Already In</label>
        <select id="padel-guests">
          <option value="0">Just me (1 of 4)</option>
          <option value="1">Me + 1 already in (2 of 4)</option>
          <option value="2">Me + 2 already in (3 of 4)</option>
        </select>
      </div>

      <div class="form-group" style="margin-bottom:0.5rem;">
        <label for="padel-note">Note <span style="font-weight:400;color:var(--gray-600);">(optional)</span></label>
        <input type="text" id="padel-note" maxlength="140" placeholder="e.g. Court already booked, or gauging interest">
      </div>

      <div class="padel-modal-foot">
        <button type="button" class="btn btn-secondary" id="padel-cancel">Cancel</button>
        <button type="submit" class="btn btn-primary" id="padel-submit">&#128276; Post &amp; Alert League</button>
      </div>
    </form>
  `
  document.body.appendChild(dlg)

  const close = () => dlg.close()
  dlg.querySelector('#padel-close').addEventListener('click', close)
  dlg.querySelector('#padel-cancel').addEventListener('click', close)
  dlg.addEventListener('click', e => { if (e.target === dlg) close() })

  dlg.querySelector('#padel-form').addEventListener('submit', handleCreateSubmit)
  return dlg
}

function openCreateModal() {
  if (!_member) {
    window.location.href = 'login.html?next=index.html'
    return
  }
  const dlg = getOrCreateModal()
  const today = toISODate(new Date())
  const dateEl = dlg.querySelector('#padel-date')
  dateEl.min = today
  dateEl.value = defaultTomorrowISO()
  dlg.querySelector('#padel-time').value = '6:00 PM'
  dlg.querySelector('#padel-location').value = PADEL_LOCATIONS[0]
  dlg.querySelector('#padel-guests').value = '0'
  dlg.querySelector('#padel-note').value = ''
  const errEl = dlg.querySelector('#padel-form-err')
  errEl.textContent = ''
  errEl.classList.add('hidden')
  dlg.showModal()
}

async function handleCreateSubmit(e) {
  e.preventDefault()
  const dlg = document.getElementById('padel-modal')
  const errEl = dlg.querySelector('#padel-form-err')
  const submitBtn = dlg.querySelector('#padel-submit')

  const played_on = dlg.querySelector('#padel-date').value
  const start_time = dlg.querySelector('#padel-time').value
  const location = dlg.querySelector('#padel-location').value
  const extra_guests = parseInt(dlg.querySelector('#padel-guests').value, 10) || 0
  const note = dlg.querySelector('#padel-note').value.trim() || null

  if (!played_on || !start_time || !PADEL_LOCATIONS.includes(location)) {
    errEl.textContent = 'Please pick a date, time, and location.'
    errEl.classList.remove('hidden')
    return
  }

  submitBtn.disabled = true
  submitBtn.textContent = 'Posting…'
  errEl.classList.add('hidden')

  try {
    const { data: game, error: insErr } = await supabase
      .from('padel_games')
      .insert({
        created_by: _member.id,
        played_on,
        start_time,
        location,
        extra_guests,
        note,
      })
      .select('id')
      .single()

    if (insErr || !game) {
      throw new Error(insErr?.message || 'Could not save Padel match.')
    }

    const { error: rsvpErr } = await supabase
      .from('padel_rsvps')
      .insert({ game_id: game.id, member_id: _member.id })

    if (rsvpErr) {
      throw new Error(rsvpErr.message || 'Game created, but failed to add you as organizer.')
    }

    // Best-effort push notification to subscribed league members
    let alertNote = ''
    try {
      const { data: pushData, error: pushErr } = await supabase.functions.invoke('send-push', {
        body: { kind: 'padel_new', game_id: game.id },
      })
      if (!pushErr && pushData?.ok) {
        const count = pushData.unique_members ?? pushData.sent ?? 0
        alertNote = count > 0
          ? ` Alert sent to ${count} ${count === 1 ? 'member' : 'members'}.`
          : ' (No other phones have alerts turned on yet.)'
      }
    } catch { /* non-fatal — game is already live on the home page */ }

    dlg.close()
    _bannerMsg = `Padel match posted for ${formatPadelDate(played_on)} at ${start_time}!${alertNote}`
    _bannerKind = 'success'
    await refreshPadelSection()
  } catch (err) {
    errEl.textContent = err.message || 'Could not post Padel match.'
    errEl.classList.remove('hidden')
  } finally {
    submitBtn.disabled = false
    submitBtn.textContent = '\u{1F514} Post & Alert League'
  }
}

async function handleJoin(game, currentTotal, btn) {
  if (!_member) {
    window.location.href = 'login.html?next=index.html'
    return
  }
  btn.disabled = true
  btn.textContent = 'Saving…'
  try {
    const { error } = await supabase
      .from('padel_rsvps')
      .insert({ game_id: game.id, member_id: _member.id })
    if (error && error.code !== '23505') throw error

    const newTotal = currentTotal + 1
    if (newTotal >= 4 && newTotal % 4 === 0) {
      // Notify organizer that a 4-player court just filled!
      supabase.functions.invoke('send-push', {
        body: { kind: 'padel_full', game_id: game.id },
      }).catch(() => {})
    }
    _bannerMsg = newTotal >= 4 && newTotal % 4 === 0
      ? `You're in — Court ${newTotal / 4} is now FULL!`
      : `You're in for ${formatPadelDate(game.played_on)} at ${game.start_time}!`
    _bannerKind = 'success'
    await refreshPadelSection()
  } catch (err) {
    _bannerMsg = err.message || 'Could not join this Padel match.'
    _bannerKind = 'error'
    await refreshPadelSection()
  }
}

async function handleLeave(game, btn) {
  if (!_member) return
  btn.disabled = true
  btn.textContent = 'Updating…'
  try {
    const { error } = await supabase
      .from('padel_rsvps')
      .delete()
      .eq('game_id', game.id)
      .eq('member_id', _member.id)
    if (error) throw error
    _bannerMsg = `Removed you from ${formatPadelDate(game.played_on)} Padel.`
    _bannerKind = 'info'
    await refreshPadelSection()
  } catch (err) {
    _bannerMsg = err.message || 'Could not drop out.'
    _bannerKind = 'error'
    await refreshPadelSection()
  }
}

async function handleCancelGame(game, btn) {
  const ok = window.confirm(
    `Cancel the ${formatPadelDate(game.played_on)} (${game.start_time}) Padel match at ${game.location}?`
  )
  if (!ok) return
  btn.disabled = true
  btn.textContent = 'Canceling…'
  try {
    const { error } = await supabase
      .from('padel_games')
      .update({ status: 'canceled' })
      .eq('id', game.id)
    if (error) throw error
    _bannerMsg = 'Padel match canceled.'
    _bannerKind = 'info'
    await refreshPadelSection()
  } catch (err) {
    _bannerMsg = err.message || 'Could not cancel match.'
    _bannerKind = 'error'
    await refreshPadelSection()
  }
}

function renderGameCard(game, rsvps, nameById) {
  const st = computePadelCourtState(rsvps, game.extra_guests, nameById, game.created_by)
  const organizerName = nameById[game.created_by] || 'Member'
  const isIn = !!(_member && rsvps.some(r => r.member_id === _member.id))
  const isOrganizer = !!(_member && _member.id === game.created_by)
  const canCancel = isOrganizer || !!_member?.is_admin

  const courtsHtml = st.courts.map(c => `
    <div class="padel-roster-line padel-roster-full">
      <span class="padel-roster-tag">&#10003; Court ${c.courtNo}</span>
      <span>${c.players.map(p => esc(p.name)).join(', ')}</span>
    </div>`).join('')

  let formingHtml = ''
  if (st.fullCourts === 0) {
    formingHtml = `
      <div class="padel-roster-line">
        <span class="padel-roster-tag">In (${st.total}/4)</span>
        <span>${st.waitlist.map(p => esc(p.name)).join(', ')}</span>
      </div>`
  } else if (st.waitlistCount > 0) {
    formingHtml = `
      <div class="padel-roster-line padel-roster-wait">
        <span class="padel-roster-tag">Waitlist &rarr; Court ${st.nextCourtNo}</span>
        <span>${st.waitlist.map(p => esc(p.name)).join(', ')} <em>(${st.neededForNext} more makes Court ${st.nextCourtNo})</em></span>
      </div>`
  }

  let actionHtml = ''
  if (!_member) {
    actionHtml = `<a href="login.html?next=index.html" class="padel-signin-link">Sign in to join &rarr;</a>`
  } else if (!isIn) {
    let joinLabel = '&#10003; I&rsquo;m In'
    if (st.fullCourts >= 1 && st.waitlistCount === 0) {
      joinLabel = `+ Join Waitlist (Court ${st.nextCourtNo})`
    } else if (st.fullCourts >= 1) {
      joinLabel = `&#10003; Join Waitlist (${st.neededForNext} left for Court ${st.nextCourtNo})`
    }
    actionHtml = `<button type="button" class="btn btn-primary btn-sm padel-join-btn" data-game="${esc(game.id)}">${joinLabel}</button>`
  } else if (!isOrganizer) {
    actionHtml = `<span class="padel-you-in">&#10003; You&rsquo;re in</span>
      <button type="button" class="btn btn-secondary btn-sm padel-leave-btn" data-game="${esc(game.id)}">Drop Out</button>`
  } else {
    actionHtml = `<span class="padel-you-in">&#10003; Hosting</span>`
  }

  const cancelHtml = canCancel
    ? `<button type="button" class="padel-cancel-link" data-cancel-game="${esc(game.id)}">Cancel match</button>`
    : ''

  return `
    <div class="padel-game-card">
      <div class="padel-game-top">
        <div class="padel-game-when">
          <strong>${esc(formatPadelDate(game.played_on))}</strong>
          <span class="padel-dot">&middot;</span>
          <span>${esc(game.start_time)}</span>
        </div>
        <span class="padel-loc-pill">${esc(game.location)}</span>
      </div>

      <div class="padel-game-status-row">
        <span class="padel-badge padel-badge-${st.badgeKind}">${esc(st.badgeText)}</span>
        <span class="padel-host">Posted by ${esc(organizerName)}</span>
      </div>

      ${game.note ? `<div class="padel-game-note">&ldquo;${esc(game.note)}&rdquo;</div>` : ''}

      <div class="padel-roster">
        ${courtsHtml}
        ${formingHtml}
      </div>

      <div class="padel-game-actions">
        <div class="padel-game-actions-left">${actionHtml}</div>
        ${cancelHtml}
      </div>
    </div>`
}

async function refreshPadelSection() {
  if (!_container) return
  const today = toISODate(new Date())

  const [gamesRes, membersRes] = await Promise.all([
    supabase
      .from('padel_games')
      .select('id, created_by, played_on, start_time, location, extra_guests, note, status, created_at')
      .eq('status', 'open')
      .gte('played_on', today)
      .order('played_on', { ascending: true })
      .order('created_at', { ascending: true }),
    supabase
      .from('members')
      .select('id, full_name'),
  ])

  // Graceful fallback if SQL migration hasn't been run in Supabase yet
  if (gamesRes.error) {
    if (gamesRes.error.code === '42P01' || /padel_games/i.test(gamesRes.error.message || '')) {
      _container.innerHTML = ''
      return
    }
    _container.innerHTML = ''
    return
  }

  const games = gamesRes.data || []
  const nameById = Object.fromEntries((membersRes.data || []).map(m => [m.id, m.full_name]))

  let rsvpsByGame = {}
  if (games.length > 0) {
    const { data: rsvps } = await supabase
      .from('padel_rsvps')
      .select('game_id, member_id, created_at')
      .in('game_id', games.map(g => g.id))
      .order('created_at', { ascending: true })

    for (const r of (rsvps || [])) {
      ;(rsvpsByGame[r.game_id] ||= []).push(r)
    }
  }

  const bannerHtml = _bannerMsg
    ? `<div class="alert alert-${_bannerKind}" style="margin-bottom:0.85rem;">${esc(_bannerMsg)}</div>`
    : ''

  const listHtml = games.length === 0
    ? `<div class="padel-empty">
        No open Padel matches right now &mdash; tap <strong>Schedule a League Padel Match</strong> to post a time at The Sports Haus or Ox Ridge and ping the league.
      </div>`
    : `<div class="padel-list">${games.map(g => renderGameCard(g, rsvpsByGame[g.id] || [], nameById)).join('')}</div>`

  _container.innerHTML = `
    <section id="padel-games" class="padel-section">
      <div class="padel-header">
        <div class="padel-title-wrap">
          <span class="padel-pill">Padel</span>
          <h2 class="padel-heading">League Padel Matches</h2>
        </div>
        <button type="button" class="btn btn-primary btn-sm padel-schedule-btn" id="padel-schedule-btn">
          + Schedule a League Padel Match
        </button>
      </div>
      ${bannerHtml}
      ${listHtml}
    </section>
  `

  _container.querySelector('#padel-schedule-btn')?.addEventListener('click', openCreateModal)

  const gameById = Object.fromEntries(games.map(g => [g.id, g]))
  _container.querySelectorAll('.padel-join-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const g = gameById[btn.dataset.game]
      if (!g) return
      const curTotal = (rsvpsByGame[g.id]?.length || 0) + (g.extra_guests || 0)
      handleJoin(g, curTotal, btn)
    })
  })
  _container.querySelectorAll('.padel-leave-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const g = gameById[btn.dataset.game]
      if (g) handleLeave(g, btn)
    })
  })
  _container.querySelectorAll('[data-cancel-game]').forEach(btn => {
    btn.addEventListener('click', () => {
      const g = gameById[btn.dataset.cancelGame]
      if (g) handleCancelGame(g, btn)
    })
  })
}

/**
 * Initializes or refreshes the League Padel pickup section on the home page.
 * Can be called immediately on load (member = null) and again once auth
 * resolves so buttons switch from "Sign in" to "I'm In" / "Schedule".
 */
export function renderPadelSection(container, member) {
  _container = container
  _member = member || null
  return refreshPadelSection()
}
