// =============================================
//  Admin panel logic
// =============================================

import { supabase, escapeHtml as esc } from './supabase-client.js?v=f799637d'
import { CURRENT_SEASON } from './config.js?v=5f518368'
import { isWinner, matchScore, fmt } from './scoring.js?v=8b5b9a86'
import { loadAdminAvailability } from './availability.js?v=13eacdcb'
import { toISODate } from './season-weeks.js?v=78683e31'
import { initPushAdmin } from './push-admin.js?v=1cf6cb75'

let allMembers = []

export async function initAdmin(adminMember) {
  initPushAdmin(document.getElementById('admin-push-container'), adminMember)

  // Load members for dropdowns
  const { data, error } = await supabase
    .from('members')
    .select('id, full_name')
    .order('full_name')

  if (error || !data) {
    document.getElementById('admin-container').innerHTML =
      '<div class="alert alert-error">Failed to load member list.</div>'
    return
  }
  allMembers = data

  renderMatchForm()
  renderRecentMatches()
  loadAdminAvailability(document.getElementById('admin-avail-container'))
}

// ----- Match Entry Form -----

function memberOptions(excludeIds = []) {
  return allMembers
    .filter(m => !excludeIds.includes(m.id))
    .map(m => `<option value="${esc(m.id)}">${esc(m.full_name)}</option>`)
    .join('')
}

function renderMatchForm() {
  const container = document.getElementById('match-form-container')
  const opts = allMembers.map(m => `<option value="${esc(m.id)}">${esc(m.full_name)}</option>`).join('')

  container.innerHTML = `
    <div id="form-alert" class="alert hidden"></div>

    <div class="form-group">
      <label for="week-label">Week Label</label>
      <input type="text" id="week-label" placeholder="e.g. Week of Mar 3" required>
    </div>

    <div class="form-group">
      <label for="played-on">Date Played</label>
      <input type="date" id="played-on" required value="${toISODate(new Date())}">
    </div>

    <div class="admin-grid" style="margin-bottom:1rem;">
      <div class="team-block">
        <div class="team-block-title">Team 1</div>
        <div class="form-group">
          <label>Player 1</label>
          <select id="t1p1"><option value="">— select —</option>${opts}</select>
        </div>
        <div class="form-group">
          <label>Player 2</label>
          <select id="t1p2"><option value="">— select —</option>${opts}</select>
        </div>
        <div class="form-group">
          <label>Set Scores (games won per set)</label>
          <div class="set-scores-group">
            <div>
              <label style="font-size:0.78rem;color:var(--gray-600)">Set 1</label>
              <input type="number" id="t1s1" min="0" max="7" placeholder="0–7">
            </div>
            <div>
              <label style="font-size:0.78rem;color:var(--gray-600)">Set 2</label>
              <input type="number" id="t1s2" min="0" max="7" placeholder="0–7">
            </div>
            <div>
              <label style="font-size:0.78rem;color:var(--gray-600)">Set 3 (if played)</label>
              <input type="number" id="t1s3" min="0" max="7" placeholder="optional">
            </div>
          </div>
        </div>
      </div>

      <div class="team-block">
        <div class="team-block-title">Team 2</div>
        <div class="form-group">
          <label>Player 1</label>
          <select id="t2p1"><option value="">— select —</option>${opts}</select>
        </div>
        <div class="form-group">
          <label>Player 2</label>
          <select id="t2p2"><option value="">— select —</option>${opts}</select>
        </div>
        <div class="form-group">
          <label>Set Scores (games won per set)</label>
          <div class="set-scores-group">
            <div>
              <label style="font-size:0.78rem;color:var(--gray-600)">Set 1</label>
              <input type="number" id="t2s1" min="0" max="7" placeholder="0–7">
            </div>
            <div>
              <label style="font-size:0.78rem;color:var(--gray-600)">Set 2</label>
              <input type="number" id="t2s2" min="0" max="7" placeholder="0–7">
            </div>
            <div>
              <label style="font-size:0.78rem;color:var(--gray-600)">Set 3 (if played)</label>
              <input type="number" id="t2s3" min="0" max="7" placeholder="optional">
            </div>
          </div>
        </div>
      </div>
    </div>

    <div id="score-preview" class="alert alert-info hidden"></div>

    <button class="btn btn-primary" id="submit-match-btn" style="width:100%">Save Match Result</button>
  `

  // Live preview of computed scores
  const previewInputs = ['t1s1','t1s2','t1s3','t2s1','t2s2','t2s3']
  previewInputs.forEach(id => {
    document.getElementById(id)?.addEventListener('input', updateScorePreview)
  })

  document.getElementById('submit-match-btn').addEventListener('click', submitMatch)
}

function getNum(id) {
  const val = document.getElementById(id)?.value
  if (val === '' || val === null || val === undefined) return null
  const n = parseInt(val, 10)
  return isNaN(n) ? null : n
}

function updateScorePreview() {
  const t1s1 = getNum('t1s1'), t1s2 = getNum('t1s2'), t1s3 = getNum('t1s3')
  const t2s1 = getNum('t2s1'), t2s2 = getNum('t2s2'), t2s3 = getNum('t2s3')

  if (t1s1 === null || t1s2 === null || t2s1 === null || t2s2 === null) return

  const t1score = matchScore(t1s1, t1s2, t1s3, t2s1, t2s2, t2s3)
  const t2score = matchScore(t2s1, t2s2, t2s3, t1s1, t1s2, t1s3)
  const t1won   = isWinner(t1s1, t1s2, t1s3, t2s1, t2s2, t2s3)
  const t2won   = isWinner(t2s1, t2s2, t2s3, t1s1, t1s2, t1s3)

  const preview = document.getElementById('score-preview')
  preview.classList.remove('hidden')
  preview.innerHTML = `
    <strong>Score preview:</strong>
    Team 1 → <strong>${fmt(t1score)}</strong> ${t1won ? '(WIN ✓)' : '(loss)'}
    &nbsp;|&nbsp;
    Team 2 → <strong>${fmt(t2score)}</strong> ${t2won ? '(WIN ✓)' : '(loss)'}
  `
}

async function submitMatch() {
  const alertEl = document.getElementById('form-alert')
  alertEl.classList.add('hidden')

  const weekLabel = document.getElementById('week-label').value.trim()
  const playedOn  = document.getElementById('played-on').value
  const t1p1 = document.getElementById('t1p1').value
  const t1p2 = document.getElementById('t1p2').value
  const t2p1 = document.getElementById('t2p1').value
  const t2p2 = document.getElementById('t2p2').value
  const t1s1 = getNum('t1s1'), t1s2 = getNum('t1s2'), t1s3 = getNum('t1s3')
  const t2s1 = getNum('t2s1'), t2s2 = getNum('t2s2'), t2s3 = getNum('t2s3')

  // Validate
  if (!weekLabel) return showFormError('Please enter a week label.')
  if (!playedOn)  return showFormError('Please enter the date played.')
  if (!t1p1 || !t1p2) return showFormError('Please select both players for Team 1.')
  if (!t2p1 || !t2p2) return showFormError('Please select both players for Team 2.')
  if (new Set([t1p1, t1p2, t2p1, t2p2]).size !== 4)
    return showFormError('Each player can only appear once per match.')
  if (t1s1 === null || t1s2 === null || t2s1 === null || t2s2 === null)
    return showFormError('Please enter at least Sets 1 and 2 for both teams.')

  const btn = document.getElementById('submit-match-btn')
  btn.disabled = true
  btn.textContent = 'Saving…'

  const { error } = await supabase.from('matches').insert({
    week_label: weekLabel,
    played_on:  playedOn,
    season: CURRENT_SEASON,
    team1_player1: t1p1, team1_player2: t1p2,
    team2_player1: t2p1, team2_player2: t2p2,
    team1_set1: t1s1, team1_set2: t1s2, team1_set3: t1s3,
    team2_set1: t2s1, team2_set2: t2s2, team2_set3: t2s3
  })

  btn.disabled = false
  btn.textContent = 'Save Match Result'

  if (error) {
    showFormError('Error saving match. Please try again.')
    return
  }

  // Success — clear scores, show message
  alertEl.textContent = 'Match saved successfully!'
  alertEl.className = 'alert alert-success'
  alertEl.classList.remove('hidden')
  ;['t1s1','t1s2','t1s3','t2s1','t2s2','t2s3'].forEach(id => {
    const el = document.getElementById(id)
    if (el) el.value = ''
  })
  document.getElementById('score-preview').classList.add('hidden')
  renderRecentMatches()
}

function showFormError(msg) {
  const alertEl = document.getElementById('form-alert')
  alertEl.textContent = msg
  alertEl.className = 'alert alert-error'
  alertEl.classList.remove('hidden')
}

// ----- Recent Matches -----

// Held so the edit row can be built without another round trip, and so
// Cancel can put the original numbers back.
let _recent = []
// The id of the match currently open for editing, or null.
let _editing = null

function teamNames(m, side) {
  const map = Object.fromEntries(allMembers.map(x => [x.id, x.full_name]))
  return [map[m[`team${side}_player1`]], map[m[`team${side}_player2`]]]
    .filter(Boolean).join(' & ')
}

function setsLabel(m) {
  const out = []
  for (const n of [1, 2, 3]) {
    if (m[`team1_set${n}`] !== null) out.push(`${m[`team1_set${n}`]}–${m[`team2_set${n}`]}`)
  }
  return out.join(', ')
}

async function renderRecentMatches() {
  const container = document.getElementById('recent-matches-container')
  container.innerHTML = '<div class="loading-state"><div class="spinner"></div> Loading…</div>'

  const { data: matches, error } = await supabase
    .from('matches')
    .select('*')
    .order('played_on', { ascending: false })
    .limit(10)

  if (error) {
    container.innerHTML = '<div class="alert alert-error">Failed to load recent matches.</div>'
    return
  }

  _recent = matches || []
  if (!_recent.length) {
    container.innerHTML = '<p style="color:var(--gray-600);font-size:0.9rem;">No matches yet.</p>'
    return
  }

  drawTable()
}

/**
 * Redraws the table from _recent. Separate from the fetch so that opening
 * and closing the editor does not go back to the database — the row being
 * edited is already on screen, and a refetch would make Cancel feel slow
 * and could reorder the table under the cursor.
 */
function drawTable() {
  const rows = _recent.map(m =>
    m.id === _editing ? editRow(m) : readRow(m)
  ).join('')

  document.getElementById('recent-matches-container').innerHTML = `
    <div id="recent-alert" class="alert hidden"></div>
    <div class="admin-table-wrap">
    <table style="width:100%;border-collapse:collapse;font-size:0.85rem;">
      <thead>
        <tr style="background:var(--green-dark);color:#fff;">
          <th style="padding:0.5rem 0.75rem;text-align:left;">Week</th>
          <th style="padding:0.5rem 0.75rem;text-align:left;">Team 1</th>
          <th style="padding:0.5rem 0.75rem;text-align:center;">Sets</th>
          <th style="padding:0.5rem 0.75rem;text-align:left;">Team 2</th>
          <th style="padding:0.5rem 0.75rem;text-align:center;">Action</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
    </div>`
}

function readRow(m) {
  const busy = _editing !== null   // one editor at a time
  return `
    <tr style="border-bottom:1px solid var(--gray-200);">
      <td style="padding:0.5rem 0.75rem;">${esc(m.week_label)}</td>
      <td style="padding:0.5rem 0.75rem;">${esc(teamNames(m, 1))}</td>
      <td style="padding:0.5rem 0.75rem;text-align:center;">${esc(setsLabel(m))}</td>
      <td style="padding:0.5rem 0.75rem;">${esc(teamNames(m, 2))}</td>
      <td style="padding:0.5rem 0.75rem;text-align:center;white-space:nowrap;">
        <button class="btn btn-secondary" style="padding:0.25rem 0.65rem;font-size:0.8rem;"
                onclick="editMatch('${esc(m.id)}')"${busy ? ' disabled' : ''}>Edit</button>
        <button class="btn btn-danger" style="padding:0.25rem 0.65rem;font-size:0.8rem;margin-left:0.25rem;"
                onclick="deleteMatch('${esc(m.id)}')"${busy ? ' disabled' : ''}>Delete</button>
      </td>
    </tr>`
}

/**
 * The editor takes the whole width rather than squeezing six number boxes
 * into the Sets column: this page gets opened on a phone at the club, and
 * a 40px-wide input is not something you can hit with a thumb.
 *
 * Scores only. The players, the date and the week label are what the match
 * IS -- getting one of those wrong means the row is for the wrong match,
 * and the honest fix is Delete and re-enter, not a quiet rewrite.
 */
function editRow(m) {
  // The visible label is for the stacked phone layout; the flex header
  // above covers the wide one, where repeating it on every row is noise.
  const box = (id, n, val) => `
    <label><span class="lbl">Set ${n}</span>
      <input type="number" id="${id}" min="0" max="7" inputmode="numeric"
             value="${val === null ? '' : val}"></label>`

  const line = (label, side) => `
    <div class="score-edit-row">
      <span class="score-edit-name">${esc(label)}</span>
      ${box(`e${side}s1`, 1, m[`team${side}_set1`])}
      ${box(`e${side}s2`, 2, m[`team${side}_set2`])}
      ${box(`e${side}s3`, 3, m[`team${side}_set3`])}
    </div>`

  return `
    <tr style="border-bottom:1px solid var(--gray-200);background:var(--gray-100);">
      <td colspan="5" style="padding:0.85rem 0.75rem;">
        <div style="font-size:0.78rem;color:var(--gray-600);margin-bottom:0.5rem;">
          ${esc(m.week_label)} &middot; ${esc(m.played_on)} &middot; correcting set scores
        </div>

        <div class="score-edit-head">
          <span class="score-edit-name"></span>
          <span>Set 1</span><span>Set 2</span><span>Set 3</span>
        </div>

        ${line(teamNames(m, 1), 1)}
        ${line(teamNames(m, 2), 2)}

        <div id="edit-preview" style="font-size:0.8rem;color:var(--gray-600);margin:0.5rem 0;"></div>

        <button class="btn btn-primary" id="save-edit-btn"
                style="padding:0.35rem 1rem;font-size:0.85rem;">Save</button>
        <button class="btn btn-secondary" style="padding:0.35rem 1rem;font-size:0.85rem;margin-left:0.4rem;"
                onclick="cancelEditMatch()">Cancel</button>
      </td>
    </tr>`
}

function recentAlert(msg, kind) {
  const el = document.getElementById('recent-alert')
  if (!el) return
  el.textContent = msg
  el.className = 'alert alert-' + kind
  el.classList.remove('hidden')
}

// Exposed globally for inline onclick
window.editMatch = function (id) {
  _editing = id
  drawTable()

  const refresh = () => {
    const m = _recent.find(x => x.id === id)
    const v = i => getNum(i)
    const p = document.getElementById('edit-preview')
    if (!p) return
    const a = [v('e1s1'), v('e1s2'), v('e1s3')]
    const b = [v('e2s1'), v('e2s2'), v('e2s3')]
    if (a[0] === null || a[1] === null || b[0] === null || b[1] === null) {
      p.textContent = ''
      return
    }
    const won = isWinner(a[0], a[1], a[2], b[0], b[1], b[2])
    p.innerHTML = `Winner: <strong>${esc(teamNames(m, won ? 1 : 2))}</strong>` +
      ` &middot; ${fmt(matchScore(a[0], a[1], a[2], b[0], b[1], b[2]))}` +
      ` v ${fmt(matchScore(b[0], b[1], b[2], a[0], a[1], a[2]))}`
  }

  ;['e1s1','e1s2','e1s3','e2s1','e2s2','e2s3'].forEach(i =>
    document.getElementById(i)?.addEventListener('input', refresh))
  document.getElementById('save-edit-btn')?.addEventListener('click', () => saveEdit(id))
  refresh()
  document.getElementById('e1s1')?.focus()
}

window.cancelEditMatch = function () {
  _editing = null
  drawTable()
}

async function saveEdit(id) {
  const t1 = [getNum('e1s1'), getNum('e1s2'), getNum('e1s3')]
  const t2 = [getNum('e2s1'), getNum('e2s2'), getNum('e2s3')]

  if (t1[0] === null || t1[1] === null || t2[0] === null || t2[1] === null)
    return recentAlert('Sets 1 and 2 are required for both teams.', 'error')
  if ([...t1, ...t2].some(n => n !== null && (n < 0 || n > 7)))
    return recentAlert('Game counts must be between 0 and 7.', 'error')
  // A third set belongs to both teams or neither. Half of one would make
  // isWinner() read the match as still unfinished.
  if ((t1[2] === null) !== (t2[2] === null))
    return recentAlert('Enter set 3 for both teams, or leave it blank for both.', 'error')

  const btn = document.getElementById('save-edit-btn')
  if (btn) { btn.disabled = true; btn.textContent = 'Saving…' }

  const { data, error } = await supabase
    .from('matches')
    .update({
      team1_set1: t1[0], team1_set2: t1[1], team1_set3: t1[2],
      team2_set1: t2[0], team2_set2: t2[1], team2_set3: t2[2]
    })
    .eq('id', id)
    .select()

  if (btn) { btn.disabled = false; btn.textContent = 'Save' }

  if (error) {
    // Surfaced verbatim: the likely failure here is a missing UPDATE grant
    // on matches, and "something went wrong" would send whoever reads it
    // hunting in the wrong place.
    return recentAlert('Could not save: ' + error.message, 'error')
  }
  // RLS can refuse an update by matching no rows rather than by raising,
  // so an empty result is a silent "not allowed", not a success.
  if (!data || !data.length) {
    return recentAlert('Nothing was saved — the database refused the change. ' +
      'Check that you are signed in as an admin.', 'error')
  }

  _recent = _recent.map(m => (m.id === id ? data[0] : m))
  _editing = null
  drawTable()
  recentAlert('Score corrected.', 'success')
}

window.deleteMatch = async function (id) {
  if (!confirm('Delete this match? This cannot be undone.')) return
  const { data, error } = await supabase.from('matches').delete().eq('id', id).select()
  if (error) return recentAlert('Could not delete: ' + error.message, 'error')
  if (!data || !data.length) {
    return recentAlert('Nothing was deleted — the database refused the change. ' +
      'Check that you are signed in as an admin.', 'error')
  }
  _recent = _recent.filter(m => m.id !== id)
  _editing = null
  drawTable()
  recentAlert('Match deleted.', 'success')
}
