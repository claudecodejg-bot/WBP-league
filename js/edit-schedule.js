// =============================================
//  Admin in-app schedule editor
// =============================================
//  Lets an admin move a court's club/time, sub in a fill-in, or swap two
//  players between courts right from a phone — replacing the Monday-afternoon
//  one-off SQL scripts (move-courts-1-2-to-msx.sql, sub-moyers-for-rayhill.sql,
//  swap-drake-dolcetti.sql).
//
//  Every write goes through the atomic `update_scheduled_night` Postgres RPC
//  (see add-edit-schedule-rpc.sql), which keeps `scheduled_courts` and
//  `scheduled_matches` in sync and only voids wagers on courts whose players
//  actually changed.

import { supabase, escapeHtml as esc } from './supabase-client.js?v=f799637d'
import { CURRENT_SEASON } from './config.js?v=e40fbdd9'

export const LOCATIONS = ['Woodway CC', 'Wee Burn', 'MSX', 'Ox Ridge', 'CCD']

function pairKey(a, b) {
  if (!a || !b) return null
  return a < b ? `${a}|${b}` : `${b}|${a}`
}

function normStr(v, fallback) {
  const s = String(v ?? '').trim()
  return s || fallback
}

/**
 * Pure diff & validation helper comparing an admin's pending edits against the
 * live courts on the server. Drives both the live impact preview banner and
 * unit tests.
 *
 * `wagerStatsByCourtId` maps court.id -> { offers: number, fills: number }
 * (counting non-void, non-cancelled offers and their matched fills).
 */
export function analyzeScheduleEdits(originalCourts, editedCourts, wagerStatsByCourtId = {}) {
  const origByNo = new Map((originalCourts || []).map(c => [Number(c.court_no), c]))

  const venueChangedCourts  = []
  const playerChangedCourts = []
  const incompleteCourts    = []
  const playerCounts        = new Map()

  let offersToVoid = 0
  let fillsToVoid  = 0
  let untouchedLiveOffers = 0
  let untouchedLiveFills  = 0

  for (const ed of (editedCourts || [])) {
    const no = Number(ed.court_no)
    const seats = [ed.t1p1, ed.t1p2, ed.t2p1, ed.t2p2]
    if (seats.some(id => !id)) {
      incompleteCourts.push(no)
    }
    for (const id of seats) {
      if (!id) continue
      playerCounts.set(id, (playerCounts.get(id) || 0) + 1)
    }

    const orig = origByNo.get(no)
    const stats = (orig && wagerStatsByCourtId[orig.id]) || { offers: 0, fills: 0 }

    if (!orig) {
      playerChangedCourts.push(no)
      continue
    }

    // Must match side 1 with side 1 and side 2 with side 2 (same rule as
    // update_scheduled_night): flipping side 1 and side 2 would invert every
    // wager_offers.side on that court.
    const samePairs =
      pairKey(orig.t1p1, orig.t1p2) === pairKey(ed.t1p1, ed.t1p2) &&
      pairKey(orig.t2p1, orig.t2p2) === pairKey(ed.t2p1, ed.t2p2)

    if (!samePairs) {
      playerChangedCourts.push(no)
      offersToVoid += stats.offers || 0
      fillsToVoid  += stats.fills  || 0
    } else {
      untouchedLiveOffers += stats.offers || 0
      untouchedLiveFills  += stats.fills  || 0
      const oldLoc  = normStr(orig.location,   'Woodway CC')
      const newLoc  = normStr(ed.location,     'Woodway CC')
      const oldTime = normStr(orig.start_time ?? orig.time, '7:00 PM')
      const newTime = normStr(ed.time ?? ed.start_time,     '7:00 PM')
      if (oldLoc !== newLoc || oldTime !== newTime) {
        venueChangedCourts.push(no)
      }
    }
  }

  const origPlayers = new Set()
  for (const c of (originalCourts || [])) {
    for (const id of [c.t1p1, c.t1p2, c.t2p1, c.t2p2]) if (id) origPlayers.add(id)
  }
  const newPlayers = new Set(playerCounts.keys())

  const droppedPlayerIds   = [...origPlayers].filter(id => !newPlayers.has(id))
  const addedPlayerIds     = [...newPlayers].filter(id => !origPlayers.has(id))
  const duplicatePlayerIds = [...playerCounts.entries()]
    .filter(([, n]) => n > 1)
    .map(([id]) => id)

  return {
    venueChangedCourts,
    playerChangedCourts,
    incompleteCourts,
    duplicatePlayerIds,
    droppedPlayerIds,
    addedPlayerIds,
    offersToVoid,
    fillsToVoid,
    untouchedLiveOffers,
    untouchedLiveFills,
    hasChanges: venueChangedCourts.length > 0 || playerChangedCourts.length > 0,
    valid: incompleteCourts.length === 0 && duplicatePlayerIds.length === 0
  }
}

/**
 * Checks if `playedOn` (YYYY-MM-DD) already has live scheduled_courts rows.
 * Used by scheduler.html to offer "Edit Existing Schedule" before regenerating.
 */
export async function fetchLiveNightSummary(playedOn) {
  if (!playedOn) return null
  const { data, error } = await supabase
    .from('scheduled_courts')
    .select('id, court_no, location, start_time, week_label')
    .eq('played_on', playedOn)
    .neq('status', 'void')
    .order('court_no', { ascending: true })
  if (error || !data || data.length === 0) return null
  return {
    playedOn,
    courtCount: data.length,
    weekLabel: data[0].week_label || ''
  }
}

function prettyNight(iso) {
  const [y, m, d] = String(iso || '').split('-').map(Number)
  if (!y || !m || !d) return String(iso || '')
  return new Date(y, m - 1, d).toLocaleDateString('en-US', {
    weekday: 'long', month: 'long', day: 'numeric'
  })
}

function ensureDialog() {
  let dlg = document.getElementById('edit-sched-dialog')
  if (dlg) return dlg

  dlg = document.createElement('dialog')
  dlg.id = 'edit-sched-dialog'
  dlg.className = 'edit-sched-dialog'
  dlg.setAttribute('aria-labelledby', 'edit-sched-title')
  dlg.innerHTML = `
    <div class="edit-sched-head">
      <div>
        <h2 id="edit-sched-title" class="edit-sched-title">Edit Schedule</h2>
        <p id="edit-sched-sub" class="edit-sched-sub"></p>
      </div>
      <button type="button" class="modal-close-btn" id="edit-sched-close" aria-label="Close">&times;</button>
    </div>
    <div id="edit-sched-body" class="edit-sched-body"></div>
    <div id="edit-sched-foot" class="edit-sched-foot"></div>
  `
  document.body.appendChild(dlg)

  dlg.querySelector('#edit-sched-close').addEventListener('click', () => dlg.close())
  dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close() })
  return dlg
}

/**
 * Opens the admin "Edit Courts" modal for `playedOn` (YYYY-MM-DD).
 * Calls `onSaved(summary)` after a successful save so the host page can redraw.
 */
export async function openEditScheduleModal(playedOn, { onSaved } = {}) {
  const dlg  = ensureDialog()
  const sub  = dlg.querySelector('#edit-sched-sub')
  const body = dlg.querySelector('#edit-sched-body')
  const foot = dlg.querySelector('#edit-sched-foot')

  sub.textContent = prettyNight(playedOn)
  body.innerHTML = '<div class="loading-state"><div class="spinner"></div> Loading courts…</div>'
  foot.innerHTML = '<button type="button" class="btn btn-secondary" id="es-cancel">Cancel</button>'
  foot.querySelector('#es-cancel').addEventListener('click', () => dlg.close())

  if (!dlg.open) dlg.showModal()

  // Load live courts, members, current roster, and wager exposure in parallel.
  const [courtsRes, membersRes, seasonsRes] = await Promise.all([
    supabase.from('scheduled_courts')
      .select('id, season, played_on, week_label, court_no, t1p1, t1p2, t2p1, t2p2, location, start_time, status')
      .eq('played_on', playedOn)
      .neq('status', 'void')
      .order('court_no', { ascending: true }),
    supabase.from('members')
      .select('id, full_name, is_guest')
      .order('full_name'),
    supabase.from('member_seasons')
      .select('member_id')
      .eq('season', CURRENT_SEASON)
  ])

  if (courtsRes.error || membersRes.error) {
    body.innerHTML = '<div class="alert alert-error">Could not load schedule data. Check your connection and try again.</div>'
    return
  }

  const origCourts = courtsRes.data || []
  if (origCourts.length === 0) {
    body.innerHTML = '<div class="alert alert-info">No editable courts found for this night in <code>scheduled_courts</code>. Re-save the schedule from the Scheduler page first.</div>'
    return
  }

  // Fetch live wager offers & fills for these courts so the preview warns accurately.
  const courtIds = origCourts.map(c => c.id)
  const wagerStats = {}
  const offersRes = await supabase.from('wager_offers')
    .select('id, court_id, status')
    .in('court_id', courtIds)
    .neq('status', 'void')
    .neq('status', 'cancelled')

  if (!offersRes.error && offersRes.data?.length) {
    const offerIds = offersRes.data.map(o => o.id)
    const fillsRes = await supabase.from('wager_fills')
      .select('id, offer_id')
      .in('offer_id', offerIds)
    const fillsByOffer = {}
    for (const f of (fillsRes.data || [])) {
      fillsByOffer[f.offer_id] = (fillsByOffer[f.offer_id] || 0) + 1
    }
    for (const o of offersRes.data) {
      const s = (wagerStats[o.court_id] ||= { offers: 0, fills: 0 })
      s.offers += 1
      s.fills  += fillsByOffer[o.id] || 0
    }
  }

  const allMembers = (membersRes.data || []).filter(m => m.full_name !== 'Forfeit')
  const nameById   = Object.fromEntries(allMembers.map(m => [m.id, m.full_name]))
  const rosterSet  = new Set((seasonsRes.data || []).map(r => r.member_id))

  const groups = [
    { label: 'Current Roster', list: allMembers.filter(m => !m.is_guest && rosterSet.has(m.id)) },
    { label: 'Guests',         list: allMembers.filter(m => m.is_guest) },
    { label: 'Former Members', list: allMembers.filter(m => !m.is_guest && !rosterSet.has(m.id)) }
  ].filter(g => g.list.length > 0)

  // Editable working copy of the courts
  const state = origCourts.map(c => ({
    id:       c.id,
    court_no: c.court_no,
    t1p1:     c.t1p1,
    t1p2:     c.t1p2,
    t2p1:     c.t2p1,
    t2p2:     c.t2p2,
    location: normStr(c.location, 'Woodway CC'),
    time:     normStr(c.start_time, '7:00 PM')
  }))

  let markDroppedUnavail = true

  function playerOptionsHtml(selectedId) {
    return groups.map(g => `
      <optgroup label="${esc(g.label)}">
        ${g.list.map(m =>
          `<option value="${esc(m.id)}"${m.id === selectedId ? ' selected' : ''}>${esc(m.full_name)}</option>`
        ).join('')}
      </optgroup>`).join('')
  }

  function locationOptionsHtml(currentLoc) {
    const locs = LOCATIONS.includes(currentLoc) ? LOCATIONS : [currentLoc, ...LOCATIONS]
    return locs.map(loc =>
      `<option value="${esc(loc)}"${loc === currentLoc ? ' selected' : ''}>${esc(loc)}</option>`
    ).join('')
  }

  function renderForm() {
    // Current players in the lineup for the quick-swap dropdowns
    const activeIds = state.flatMap(c => [c.t1p1, c.t1p2, c.t2p1, c.t2p2]).filter(Boolean)
    const uniqueActive = [...new Set(activeIds)]
      .sort((a, b) => (nameById[a] || '').localeCompare(nameById[b] || ''))
    const swapOpts = '<option value="">— player —</option>' + uniqueActive.map(id =>
      `<option value="${esc(id)}">${esc(nameById[id] || '?')}</option>`
    ).join('')

    const courtCards = state.map((c, idx) => {
      const ws = wagerStats[c.id]
      const wagerTag = ws && ws.offers > 0
        ? `<span class="es-wager-tag">${ws.offers} wager${ws.offers !== 1 ? 's' : ''}${
            ws.fills ? ` · ${ws.fills} matched` : ''}</span>`
        : ''

      return `
        <div class="es-court-card" data-court-idx="${idx}">
          <div class="es-court-head">
            <span class="es-court-num">Court ${c.court_no}</span>
            ${wagerTag}
          </div>
          <div class="es-meta-row">
            <label class="es-field">
              <span>Club</span>
              <select class="form-input es-loc" data-idx="${idx}">
                ${locationOptionsHtml(c.location)}
              </select>
            </label>
            <label class="es-field">
              <span>Time</span>
              <input type="text" class="form-input es-time" data-idx="${idx}"
                     value="${esc(c.time)}" placeholder="7:00 PM">
            </label>
          </div>
          <div class="es-teams-grid">
            <div class="es-team-col">
              <div class="es-team-lbl">Team 1</div>
              <select class="form-input es-player" data-idx="${idx}" data-slot="t1p1" aria-label="Court ${c.court_no} Team 1 Player 1">
                ${playerOptionsHtml(c.t1p1)}
              </select>
              <select class="form-input es-player" data-idx="${idx}" data-slot="t1p2" aria-label="Court ${c.court_no} Team 1 Player 2">
                ${playerOptionsHtml(c.t1p2)}
              </select>
            </div>
            <div class="es-team-col">
              <div class="es-team-lbl">Team 2</div>
              <select class="form-input es-player" data-idx="${idx}" data-slot="t2p1" aria-label="Court ${c.court_no} Team 2 Player 1">
                ${playerOptionsHtml(c.t2p1)}
              </select>
              <select class="form-input es-player" data-idx="${idx}" data-slot="t2p2" aria-label="Court ${c.court_no} Team 2 Player 2">
                ${playerOptionsHtml(c.t2p2)}
              </select>
            </div>
          </div>
        </div>`
    }).join('')

    body.innerHTML = `
      <div id="es-error" class="alert alert-error hidden"></div>

      <div class="es-tools">
        <div class="es-tool-row">
          <label for="es-move-all">Move all courts:</label>
          <select id="es-move-all" class="form-input es-tool-select">
            <option value="">— pick club —</option>
            ${LOCATIONS.map(l => `<option value="${esc(l)}">${esc(l)}</option>`).join('')}
          </select>
        </div>
        <div class="es-tool-row">
          <label>Quick swap:</label>
          <div class="es-swap-controls">
            <select id="es-swap-a" class="form-input es-tool-select" aria-label="First player to swap">${swapOpts}</select>
            <span class="es-swap-icon" aria-hidden="true">&#8644;</span>
            <select id="es-swap-b" class="form-input es-tool-select" aria-label="Second player to swap">${swapOpts}</select>
            <button type="button" id="es-swap-btn" class="btn btn-secondary btn-sm">Swap</button>
          </div>
        </div>
      </div>

      <div class="es-courts-list">${courtCards}</div>
      <div id="es-impact" class="es-impact"></div>
      <div id="es-dropped-wrap"></div>
    `

    foot.innerHTML = `
      <button type="button" class="btn btn-secondary" id="es-cancel">Cancel</button>
      <button type="button" class="btn btn-primary"   id="es-save" disabled>Save Changes</button>
    `

    body.querySelector('#es-move-all').addEventListener('change', e => {
      if (!e.target.value) return
      const loc = e.target.value
      state.forEach(c => { c.location = loc })
      renderForm()
    })

    body.querySelector('#es-swap-btn').addEventListener('click', () => {
      const a = body.querySelector('#es-swap-a').value
      const b = body.querySelector('#es-swap-b').value
      if (!a || !b || a === b) return
      for (const c of state) {
        for (const slot of ['t1p1', 't1p2', 't2p1', 't2p2']) {
          if (c[slot] === a) c[slot] = b
          else if (c[slot] === b) c[slot] = a
        }
      }
      renderForm()
    })

    body.querySelectorAll('.es-loc').forEach(sel => {
      sel.addEventListener('change', () => {
        state[Number(sel.dataset.idx)].location = sel.value
        updateImpact()
      })
    })
    body.querySelectorAll('.es-time').forEach(inp => {
      inp.addEventListener('input', () => {
        state[Number(inp.dataset.idx)].time = inp.value
        updateImpact()
      })
    })
    body.querySelectorAll('.es-player').forEach(sel => {
      sel.addEventListener('change', () => {
        state[Number(sel.dataset.idx)][sel.dataset.slot] = sel.value
        updateImpact()
      })
    })

    foot.querySelector('#es-cancel').addEventListener('click', () => dlg.close())
    foot.querySelector('#es-save').addEventListener('click', saveEdits)

    updateImpact()
  }

  function updateImpact() {
    const impactEl  = body.querySelector('#es-impact')
    const droppedEl = body.querySelector('#es-dropped-wrap')
    const saveBtn   = foot.querySelector('#es-save')
    const diff      = analyzeScheduleEdits(origCourts, state, wagerStats)

    // Render dropped-player availability checkbox if someone was subbed out.
    if (diff.droppedPlayerIds.length > 0) {
      const names = diff.droppedPlayerIds.map(id => esc(nameById[id] || '?')).join(', ')
      droppedEl.innerHTML = `
        <label class="es-dropped-opt">
          <input type="checkbox" id="es-mark-unavail"${markDroppedUnavail ? ' checked' : ''}>
          <span>Mark <strong>${names}</strong> unavailable in availability tally for ${esc(prettyNight(playedOn))}</span>
        </label>`
      droppedEl.querySelector('#es-mark-unavail').addEventListener('change', e => {
        markDroppedUnavail = e.target.checked
      })
    } else {
      droppedEl.innerHTML = ''
    }

    if (!diff.valid) {
      const msgs = []
      if (diff.duplicatePlayerIds.length) {
        const dups = diff.duplicatePlayerIds.map(id => esc(nameById[id] || '?')).join(', ')
        msgs.push(`Duplicate player: <strong>${dups}</strong> appears in more than one seat.`)
      }
      if (diff.incompleteCourts.length) {
        msgs.push(`Court ${diff.incompleteCourts.join(', ')} is missing a player.`)
      }
      impactEl.className = 'es-impact es-impact-error'
      impactEl.innerHTML = msgs.join(' ')
      saveBtn.disabled = true
      return
    }

    if (!diff.hasChanges) {
      impactEl.className = 'es-impact es-impact-idle'
      impactEl.textContent = 'No changes yet. Edit any club, time, or player above.'
      saveBtn.disabled = true
      return
    }

    const parts = []
    if (diff.venueChangedCourts.length) {
      const list = diff.venueChangedCourts.map(n => `Court ${n}`).join(', ')
      parts.push(`<strong>Venue/time updated</strong> on ${list}.`)
    }
    if (diff.playerChangedCourts.length) {
      const list = diff.playerChangedCourts.map(n => `Court ${n}`).join(', ')
      if (diff.offersToVoid > 0) {
        parts.push(
          `<strong>Players changed</strong> on ${list} &mdash; ` +
          `<strong>${diff.offersToVoid} wager offer${diff.offersToVoid !== 1 ? 's' : ''}` +
          `${diff.fillsToVoid ? ` (${diff.fillsToVoid} matched)` : ''} will be voided</strong> on ` +
          `${diff.playerChangedCourts.length === 1 ? 'that court' : 'those courts'}.`
        )
      } else {
        parts.push(`<strong>Players changed</strong> on ${list} (no live wagers on ${diff.playerChangedCourts.length === 1 ? 'that court' : 'those courts'}).`)
      }
    }

    if (diff.untouchedLiveOffers > 0) {
      parts.push(`${diff.untouchedLiveOffers} wager${diff.untouchedLiveOffers !== 1 ? 's' : ''} on untouched courts stay live.`)
    } else if (diff.playerChangedCourts.length === 0) {
      parts.push('All wagers stay live.')
    }

    impactEl.className = diff.offersToVoid > 0
      ? 'es-impact es-impact-warn'
      : 'es-impact es-impact-ok'
    impactEl.innerHTML = parts.join(' ')
    saveBtn.disabled = false
  }

  async function saveEdits() {
    const errEl   = body.querySelector('#es-error')
    const saveBtn = foot.querySelector('#es-save')
    errEl.classList.add('hidden')

    const diff = analyzeScheduleEdits(origCourts, state, wagerStats)
    if (!diff.valid || !diff.hasChanges) return

    if (diff.fillsToVoid > 0) {
      const ok = confirm(
        `This change will void ${diff.fillsToVoid} matched bet${diff.fillsToVoid !== 1 ? 's' : ''} ` +
        `on Court ${diff.playerChangedCourts.join(', ')}.\n\n` +
        `Untouched courts stay live. Save anyway?`
      )
      if (!ok) return
    }

    saveBtn.disabled = true
    saveBtn.textContent = 'Saving…'

    const payload = state.map(c => ({
      court_no: c.court_no,
      t1p1:     c.t1p1,
      t1p2:     c.t1p2,
      t2p1:     c.t2p1,
      t2p2:     c.t2p2,
      location: normStr(c.location, 'Woodway CC'),
      time:     normStr(c.time, '7:00 PM')
    }))

    const { data, error } = await supabase.rpc('update_scheduled_night', {
      p_played_on:        playedOn,
      p_courts:           payload,
      p_mark_unavailable: markDroppedUnavail ? diff.droppedPlayerIds : []
    })

    saveBtn.disabled = false
    saveBtn.textContent = 'Save Changes'

    if (error) {
      const msg = /update_scheduled_night|does not exist|404/i.test(error.message || '')
        ? 'The update_scheduled_night database function is not installed yet — run sql/add-edit-schedule-rpc.sql in the Supabase SQL Editor first.'
        : 'Could not save changes: ' + error.message
      errEl.textContent = msg
      errEl.classList.remove('hidden')
      return
    }

    dlg.close()
    if (typeof onSaved === 'function') await onSaved(data)
  }

  renderForm()
}
