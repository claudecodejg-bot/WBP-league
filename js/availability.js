// =============================================
//  Availability page logic
// =============================================

import { supabase, escapeHtml } from './supabase-client.js?v=f799637d'
import { CURRENT_SEASON, CANCELED_NIGHTS } from './config.js?v=e40fbdd9'
import { upcomingWeeks, isUnofficialWeek, toISODate } from './season-weeks.js?v=2e23cd94'

// Remember the options each tally container was rendered with ({ limit, copy })
// so post-save refreshes preserve member limits and admin Copy buttons.
const _tallyOpts = new WeakMap()

/**
 * Formats a Date as local YYYY-MM-DD for Supabase queries.
 * (Using toISOString() shifts UTC+ timezones back to Sunday.)
 */
function toISO(date) {
  return toISODate(date)
}

/**
 * Returns a human-readable label for a week starting on `monday`.
 * e.g. "Week of Mar 3 – Mar 9"
 */
function weekLabel(monday) {
  const opts = { month: 'long', day: 'numeric' }
  return monday.toLocaleDateString('en-US', opts)
}

export async function loadAvailability(memberId, isAdmin) {
  const container = document.getElementById('availability-container')
  const weeks = upcomingWeeks().filter(d => !CANCELED_NIGHTS.includes(toISO(d)))
  const weekKeys = weeks.map(toISO)

  // Load existing availability responses for this member
  const { data: existing, error } = await supabase
    .from('availability')
    .select('week_start, is_available, note')
    .eq('member_id', memberId)
    .in('week_start', weekKeys)

  if (error) {
    container.innerHTML = '<div class="alert alert-error">Failed to load availability. Please try again.</div>'
    return
  }

  const existingMap = Object.fromEntries(
    (existing || []).map(r => [r.week_start, r])
  )

  let html = `
    <div class="avail-actions">
      <button class="btn-mark-all" id="mark-all-btn">✓ Mark All Semester Weeks Available</button>
    </div>
  `
  // Build each week separately so the later ones can be tucked behind a
  // toggle — twelve cards at once made the page a long scroll.
  const weekCards = weeks.map(monday => {
    const key = toISO(monday)
    const current = existingMap[key]
    const isAvail = current?.is_available ?? null
    const note    = current?.note ?? ''

    return `
      <div class="availability-week card">
        <div class="week-header">
          <div class="week-date-label">${weekLabel(monday)}</div>
          ${isUnofficialWeek(monday) ? '<span class="week-tag-unofficial">Warm-up</span>' : ''}
        </div>
        <div class="avail-toggle">
          <button class="avail-btn ${isAvail === true ? 'selected-yes' : ''}"
                  data-week="${key}" data-val="yes">
            ✓ Available
          </button>
          <button class="avail-btn ${isAvail === false ? 'selected-no' : ''}"
                  data-week="${key}" data-val="no">
            ✗ Not Available
          </button>
        </div>
        <textarea class="avail-note hidden" id="note-${key}" rows="2"
                  placeholder="Optional note (e.g. can only do mornings)">${escapeHtml(note)}</textarea>
      </div>
    `
  })

  // First few weeks open; the rest behind a toggle. The hidden cards are
  // still in the page, so Save and "Mark All Available" cover every week
  // whether or not the section is open.
  const VISIBLE_WEEKS = 1
  html += weekCards.slice(0, VISIBLE_WEEKS).join('')

  const laterCards = weekCards.slice(VISIBLE_WEEKS)
  if (laterCards.length > 0) {
    const lastLabel = weekLabel(weeks[weeks.length - 1])
    html += `
      <details class="more-weeks">
        <summary class="more-weeks-summary">
          <span class="more-weeks-chevron" aria-hidden="true">&#9660;</span>
          <span class="more-weeks-text">
            <span class="mw-closed">
              Show ${laterCards.length} more week${laterCards.length !== 1 ? 's' : ''} (The Myles Ridder Option)
              <span class="more-weeks-hint">&mdash; through ${lastLabel}. Open this to set your availability for the rest of the dates.</span>
            </span>
            <span class="mw-open">Hide the later weeks</span>
          </span>
        </summary>
        <div class="more-weeks-body">${laterCards.join('')}</div>
      </details>
    `
  }

  html += `
    <div id="save-status" class="avail-save-status" aria-live="polite"></div>
  `
  container.innerHTML = html

  const statusEl = document.getElementById('save-status')

  function showStatus(text, kind) {
    statusEl.textContent = text
    statusEl.className = 'avail-save-status' + (kind ? ' is-' + kind : '')
  }

  // ── Auto-save ─────────────────────────────────────────────────────────
  // Every change saves by itself, so there is no Save button to find. Taps
  // are batched: "Mark All Available" fires twelve changes at once and must
  // not become twelve round trips.
  let saveTimer = null
  let saving    = false
  let queued    = false

  function collectAnswers() {
    const rows = []
    for (const monday of weeks) {
      const key = toISO(monday)
      const chosen = container.querySelector(
        `.avail-btn[data-week="${key}"].selected-yes, .avail-btn[data-week="${key}"].selected-no`)
      if (!chosen) continue
      rows.push({
        member_id:    memberId,
        week_start:   key,
        is_available: chosen.dataset.val === 'yes',
        note:         document.getElementById(`note-${key}`)?.value.trim() || null
      })
    }
    return rows
  }

  async function saveNow() {
    if (saving) { queued = true; return }   // a save is in flight; fold into it
    const rows = collectAnswers()
    if (rows.length === 0) return

    saving = true
    showStatus('Saving…', 'saving')

    const { error } = await supabase
      .from('availability')
      .upsert(rows, { onConflict: 'member_id,week_start' })

    saving = false

    if (error) {
      showStatus('Could not save — check your connection. Your choices are still on screen.', 'error')
    } else {
      showStatus('Saved', 'saved')
      const tally = document.getElementById('tally-container')
      if (tally) await loadAvailabilityTally(tally, _tallyOpts.get(tally))
    }

    if (queued) { queued = false; saveNow() }
  }

  // Short delay so a run of taps becomes one save.
  function scheduleSave(delay = 700) {
    showStatus('Saving…', 'saving')
    clearTimeout(saveTimer)
    saveTimer = setTimeout(saveNow, delay)
  }

  // Typing a note saves too, but on a longer delay so it isn't sent per key.
  container.querySelectorAll('.avail-note').forEach(el =>
    el.addEventListener('input', () => scheduleSave(1200)))

  // Show note field when "Available" is selected
  container.querySelectorAll('.avail-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const week = btn.dataset.week
      const val  = btn.dataset.val
      container.querySelectorAll(`.avail-btn[data-week="${week}"]`).forEach(b => {
        b.classList.remove('selected-yes', 'selected-no')
      })
      btn.classList.add(val === 'yes' ? 'selected-yes' : 'selected-no')
      const noteEl = document.getElementById(`note-${week}`)
      if (val === 'yes') noteEl.classList.remove('hidden')
      else noteEl.classList.add('hidden')
      scheduleSave()
    })
    if (btn.dataset.val === 'yes' && btn.classList.contains('selected-yes')) {
      document.getElementById(`note-${btn.dataset.week}`)?.classList.remove('hidden')
    }
  })

  // Mark All Available — one save for the lot.
  document.getElementById('mark-all-btn').addEventListener('click', () => {
    container.querySelectorAll('.avail-btn[data-val="yes"]').forEach(btn => btn.click())
  })

  // A save may still be pending when the page is closed; flush it.
  window.addEventListener('pagehide', () => {
    if (saveTimer) { clearTimeout(saveTimer); saveNow() }
  })
}

/**
 * Returns this season's members — everyone with a member_seasons row for
 * CURRENT_SEASON.
 *
 * (There used to be a hard-coded exception here re-adding Rockman, who had
 * no 2025-26 outings and so no member_seasons row. He is a full member for
 * 2026-27, so the roster table is now the single source of truth.)
 */
async function getCurrentSeasonMembers() {
  const seasonRes = await supabase
    .from('member_seasons').select('member_id').eq('season', CURRENT_SEASON)
  const ids = (seasonRes.data || []).map(r => r.member_id)
  const { data } = await supabase
    .from('members').select('id, full_name').in('id', ids).order('full_name')
  return data || []
}

/**
 * The block of text behind the admin Copy button, written to be pasted
 * straight into a group text. No markup, short labels, and the people who
 * have not answered come last so they are the line your thumb lands on.
 *
 * A group with nobody in it still gets its line -- "Out (0)" is worth
 * knowing, and a line that silently vanishes makes the paste look wrong.
 */
export function reminderText(label, yesNames, noNames, pendingNames) {
  // Commas normally, because that is how a list reads in a text message --
  // but some names carry their own comma ("Jonson, R."), and three of those
  // separated by commas is unreadable. Switch separators only when one
  // turns up, so the usual case stays plain.
  const join = names =>
    names.join(names.some(n => n.includes(',')) ? ' \u00b7 ' : ', ')
  const line = (tag, names) =>
    `${tag} (${names.length})${names.length ? ': ' + join(names) : ''}`
  return [
    `WBP availability — week of ${label}`,
    '',
    line('In', yesNames),
    line('Out', noNames),
    line('No reply', pendingNames)
  ].join('\n')
}

/**
 * Copies text, trying the modern clipboard first.
 *
 * Safari refuses the async clipboard outside a handful of contexts, and it
 * is the browser most likely to be in play here -- this gets used on a
 * phone, standing on a paddle court. The textarea route is the fallback,
 * and returning false lets the caller put the text on screen to copy by
 * hand rather than leave a dead button.
 */
async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch { /* fall through */ }

  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.setAttribute('readonly', '')
    ta.style.cssText = 'position:fixed;top:-1000px;opacity:0;'
    document.body.appendChild(ta)
    ta.select()
    ta.setSelectionRange(0, text.length)
    const ok = document.execCommand('copy')
    document.body.removeChild(ta)
    return ok
  } catch {
    return false
  }
}

/**
 * Tally view: shown to all members — aggregate counts + names per week.
 */
/**
 * The league tally. Members see only the coming week — enough to know who
 * is in on Monday, without publishing everyone's answers for the next
 * three months. Admin passes no limit and gets the lot.
 */
export async function loadAvailabilityTally(container, opts) {
  const effective = opts !== undefined ? opts : (_tallyOpts.get(container) || {})
  _tallyOpts.set(container, effective)
  const { limit = null, copy = false } = effective
  const activeWeeks = upcomingWeeks().filter(d => !CANCELED_NIGHTS.includes(toISO(d)))
  const weeks = limit ? activeWeeks.slice(0, limit) : activeWeeks
  const weekKeys = weeks.map(toISO)

  const members = await getCurrentSeasonMembers()
  const memberMap = Object.fromEntries(members.map(m => [m.id, m.full_name]))

  const { data: avail, error } = await supabase
    .from('availability')
    .select('member_id, week_start, is_available')
    .in('week_start', weekKeys)
    .in('member_id', members.map(m => m.id))

  if (error) {
    container.innerHTML = '<div class="alert alert-error">Failed to load tally.</div>'
    return
  }

  let html = `<h2 class="tally-title">${weeks.length === 1 ? 'Who&rsquo;s In This Week' : 'League Availability'}</h2>`
  // weekKey -> the text its Copy button puts on the clipboard.
  const copyTexts = {}
  for (const monday of weeks) {
    const key = toISO(monday)
    const weekAvail = (avail || []).filter(a => a.week_start === key)
    const yesNames     = weekAvail.filter(a =>  a.is_available).map(a => memberMap[a.member_id]).filter(Boolean).sort()
    const noNames      = weekAvail.filter(a => !a.is_available).map(a => memberMap[a.member_id]).filter(Boolean).sort()
    const respondedIds = new Set(weekAvail.map(a => a.member_id))
    const pendingNames = members.filter(m => !respondedIds.has(m.id)).map(m => m.full_name).sort()

    if (copy) copyTexts[key] = reminderText(weekLabel(monday), yesNames, noNames, pendingNames)

    html += `
      <div class="tally-week card">
        <div class="tally-week-head">
          <div class="tally-week-label">${weekLabel(monday)}</div>
          ${copy ? `<button type="button" class="btn btn-secondary btn-sm tally-copy-btn"
                            data-week="${key}">Copy for text</button>` : ''}
        </div>
        <div class="tally-rows">
          <div class="tally-yes">✓ ${yesNames.length} available${yesNames.length ? ': ' + yesNames.map(escapeHtml).join(', ') : ''}</div>
          ${noNames.length ? `<div class="tally-no">✗ ${noNames.length} not available: ${noNames.map(escapeHtml).join(', ')}</div>` : ''}
          ${pendingNames.length ? `<div class="tally-pending">? ${pendingNames.length} no response: ${pendingNames.map(escapeHtml).join(', ')}</div>` : ''}
        </div>
      </div>
    `
  }
  container.innerHTML = html

  // ── Copy for text (admin) ────────────────────────────────────────────
  container.querySelectorAll('.tally-copy-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const text = copyTexts[btn.dataset.week]
      if (!text) return
      const ok = await copyText(text)
      const label = btn.textContent
      btn.textContent = ok ? '✓ Copied' : 'Copy failed'
      btn.disabled = true

      // Neither clipboard route worked -- put the text on the page so it
      // can still be selected rather than leaving him stuck.
      if (!ok) {
        const card = btn.closest('.tally-week')
        if (card && !card.querySelector('.tally-copy-fallback')) {
          const ta = document.createElement('textarea')
          ta.className = 'tally-copy-fallback'
          ta.rows = 5
          ta.readOnly = true
          ta.value = text
          card.appendChild(ta)
          ta.select()
        }
      }

      setTimeout(() => { btn.textContent = label; btn.disabled = false }, 2000)
    })
  })
}

/**
 * Admin view: loads all members' availability for upcoming weeks,
 * with editable dropdowns so admin can set availability on behalf of members.
 */
export async function loadAdminAvailability(container) {
  const weeks = upcomingWeeks().filter(d => !CANCELED_NIGHTS.includes(toISO(d)))
  const weekKeys = weeks.map(toISO)

  const [members, availRes] = await Promise.all([
    getCurrentSeasonMembers(),
    supabase.from('availability').select('member_id, week_start, is_available, note').in('week_start', weekKeys)
  ])

  if (availRes.error) {
    container.innerHTML += '<div class="alert alert-error">Failed to load availability data.</div>'
    return
  }

  const availMap = {}
  for (const a of (availRes.data || [])) {
    availMap[`${a.member_id}_${a.week_start}`] = a
  }

  // A column per week. At three weeks the table fitted; at fourteen it does
  // not, so it scrolls sideways inside its own box rather than crushing
  // every column or pushing the whole page wider than the screen.
  let html = `
    <div class="avail-grid-scroll">
    <table class="avail-grid">
      <thead>
        <tr>
          <th>Player</th>
          ${weeks.map(w => `<th>${weekLabel(w)}</th>`).join('')}
        </tr>
      </thead>
      <tbody>
  `

  for (const m of members) {
    html += `<tr><td class="avail-grid-name">${escapeHtml(m.full_name)}</td>`
    for (const monday of weeks) {
      const wk  = toISO(monday)
      const key = `${m.id}_${wk}`
      const a   = availMap[key]
      const val = !a ? '' : (a.is_available ? 'yes' : 'no')
      html += `
        <td>
          <select class="admin-avail-select"
                  data-member="${m.id}"
                  data-week="${wk}"
                  data-original="${val}">
            <option value=""   ${val === ''    ? 'selected' : ''}>—</option>
            <option value="yes" ${val === 'yes' ? 'selected' : ''}>✓ Yes</option>
            <option value="no"  ${val === 'no'  ? 'selected' : ''}>✗ No</option>
          </select>
        </td>`
    }
    html += '</tr>'
  }

  html += `</tbody></table>
    </div>
    <div style="margin-top:1rem;display:flex;align-items:center;gap:1rem;flex-wrap:wrap;">
      <button class="btn btn-primary" id="admin-avail-save">Save Changes</button>
      <span id="admin-avail-status" class="alert hidden" style="margin:0;padding:0.35rem 0.75rem;"></span>
    </div>`

  container.innerHTML += html

  document.getElementById('admin-avail-save').addEventListener('click', async () => {
    const btn    = document.getElementById('admin-avail-save')
    const status = document.getElementById('admin-avail-status')
    btn.disabled    = true
    btn.textContent = 'Saving…'
    status.classList.add('hidden')

    const selects = container.querySelectorAll('.admin-avail-select')
    const upserts = []
    const deletes = []  // { member_id, week_start } rows to remove

    for (const sel of selects) {
      const memberId  = sel.dataset.member
      const weekStart = sel.dataset.week
      const original  = sel.dataset.original
      const current   = sel.value

      if (current === original) continue  // no change

      if (current === '') {
        deletes.push({ memberId, weekStart })
      } else {
        upserts.push({
          member_id:    memberId,
          week_start:   weekStart,
          is_available: current === 'yes',
          // Preserve any note the member already wrote rather than wiping it.
          note:         availMap[`${memberId}_${weekStart}`]?.note ?? null
        })
      }
    }

    if (upserts.length === 0 && deletes.length === 0) {
      status.textContent = 'No changes to save.'
      status.className   = 'alert alert-info'
      status.classList.remove('hidden')
      btn.disabled    = false
      btn.textContent = 'Save Changes'
      return
    }

    let err = null

    if (upserts.length > 0) {
      const { error } = await supabase
        .from('availability')
        .upsert(upserts, { onConflict: 'member_id,week_start' })
      if (error) err = error
    }

    for (const d of deletes) {
      if (err) break
      const { error } = await supabase
        .from('availability')
        .delete()
        .eq('member_id', d.memberId)
        .eq('week_start', d.weekStart)
      if (error) err = error
    }

    if (err) {
      status.textContent = 'Error saving: ' + err.message
      status.className   = 'alert alert-error'
    } else {
      // Update original values so re-saving doesn't re-send
      selects.forEach(sel => { sel.dataset.original = sel.value })
      status.textContent = `Saved ${upserts.length + deletes.length} change${upserts.length + deletes.length !== 1 ? 's' : ''}.`
      status.className   = 'alert alert-success'
      // Refresh the tally, keeping admin options ({ copy: true }) intact.
      const tallyContainer = document.getElementById('tally-container')
      if (tallyContainer) await loadAvailabilityTally(tallyContainer, _tallyOpts.get(tallyContainer))
    }

    status.classList.remove('hidden')
    btn.disabled    = false
    btn.textContent = 'Save Changes'
  })
}
