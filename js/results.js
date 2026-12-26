// =============================================
//  Results page logic
// =============================================

import { supabase, connectionErrorHtml, escapeHtml } from './supabase-client.js?v=2d21059e'
import { CURRENT_SEASON } from './config.js?v=9754fcfe'
import { isWinner, matchScore, fmt, winnerFirst } from './scoring.js?v=022219bb'

// Members + all matches are fetched once and cached, so switching seasons
// re-renders instantly from memory. Pass { refresh: true } after inserting
// a match so the new result shows up.
let _cache = null   // { memberMap, matches } — matches ordered played_on desc

// Who entered a result is shown to the admin only. Not a secret — it sits
// in a column the API will hand to anyone who asks — but it is there so
// Grills knows who to go to about a wrong score, and that is nobody else's
// business on the page.
let _showEnteredBy = false
export function showEnteredBy(on) { _showEnteredBy = on }

// Correcting a score is the admin's alone — the UPDATE policy on matches
// is guarded by auth_is_admin(), so this flag only decides whether the
// button is drawn. Someone who forges it still gets nothing from the
// database.
let _canCorrect = false
export function showCorrectButtons(on) { _canCorrect = on }

// A match whose result is already in but wrong. The button carries the id
// and the six set scores, so the page can fill the form without going back
// to the database for a row it already has.
function correctButton(m) {
  if (!_canCorrect) return ''
  return `<div class="match-correct">
    <button type="button" class="btn btn-sm btn-secondary" data-correct="${m.id}">Correct score</button>
  </div>`
}

// A line under the card naming whoever typed the result in. Rows from
// before the log have no name to show, so they get nothing rather than an
// "unknown" that looks like a fault.
function enteredByLine(m) {
  if (!_showEnteredBy || !m.entered_by) return ''
  const name = _cache?.memberMap[m.entered_by]
  if (!name) return ''
  const when = m.created_at
    ? new Date(m.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
    : null
  return `<div class="match-entered-by">Entered by ${escapeHtml(name)}${when ? ` on ${when}` : ''}</div>`
}

/**
 * The match played on `on` that `who` was in, or null.
 *
 * A match id would be the obvious key, but the betting side has none:
 * scheduled_courts joins to matches on the date and the two pairs of
 * players (see v_court_results), and it does not carry the id through.
 * Nobody plays two courts on one night, so a date and ONE of the four
 * names picks out the same single match without any new SQL to run.
 *
 * Only useful once loadResults has filled the cache.
 */
export function findMatch(on, who) {
  if (!_cache || !on || !who) return null
  return _cache.matches.find(m =>
    m.played_on === on &&
    (m.team1_player1 === who || m.team1_player2 === who ||
     m.team2_player1 === who || m.team2_player2 === who)) || null
}

/**
 * A player's name from the cached member list. _members on the page itself
 * is filtered to the current season, so it cannot name anyone in an older
 * result; this map holds everybody.
 */
export function memberName(id) {
  return (_cache && _cache.memberMap[id]) || '?'
}

/** One cached match by id, for the correct-score form. */
export function matchById(id) {
  return _cache ? _cache.matches.find(m => m.id === id) || null : null
}

/** Seasons present in the cached match data, newest first. */
export function knownSeasons() {
  return _cache ? [...new Set(_cache.matches.map(m => m.season))].sort().reverse() : []
}

export async function loadResults(season = CURRENT_SEASON, { refresh = false } = {}) {
  const container = document.getElementById('results-container')
  if (refresh) _cache = null

  if (!_cache) {
    container.innerHTML = '<div class="loading-state"><div class="spinner"></div> Loading results…</div>'

    let membersRes, matchesRes
    try {
      [membersRes, matchesRes] = await Promise.all([
        supabase.from('members').select('id, full_name'),
        supabase.from('matches').select('*').order('played_on', { ascending: false })
      ])
    } catch (err) {
      container.innerHTML = connectionErrorHtml()
      return
    }

    if (membersRes.error || matchesRes.error) {
      container.innerHTML = '<div class="alert alert-error">Failed to load results. Please try again.</div>'
      return
    }

    _cache = {
      memberMap: Object.fromEntries(membersRes.data.map(m => [m.id, m.full_name])),
      matches: matchesRes.data
    }
  }

  const memberMap = _cache.memberMap
  const matches = season === 'all'
    ? _cache.matches
    : _cache.matches.filter(m => m.season === season)

  if (matches.length === 0) {
    container.innerHTML = '<p style="color:var(--gray-600);text-align:center;padding:2rem;">No results yet.</p>'
    return
  }

  // Group by key — include season prefix when viewing Entire History
  const weeks = {}
  for (const m of matches) {
    const key = season === 'all' ? `${m.season} — ${m.week_label}` : m.week_label
    if (!weeks[key]) weeks[key] = []
    weeks[key].push(m)
  }

  let html = ''

  for (const [weekLabel, weekMatches] of Object.entries(weeks)) {
    const date = new Date(weekMatches[0].played_on + 'T00:00:00')
    const dateStr = date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
    html += `<div class="week-section"><div class="week-label">${escapeHtml(weekLabel)} &mdash; ${dateStr}</div>`

    for (const m of weekMatches) {
      const t1won = isWinner(m.team1_set1, m.team1_set2, m.team1_set3, m.team2_set1, m.team2_set2, m.team2_set3)
      const t2won = isWinner(m.team2_set1, m.team2_set2, m.team2_set3, m.team1_set1, m.team1_set2, m.team1_set3)

      const t1score = matchScore(m.team1_set1, m.team1_set2, m.team1_set3, m.team2_set1, m.team2_set2, m.team2_set3)
      const t2score = matchScore(m.team2_set1, m.team2_set2, m.team2_set3, m.team1_set1, m.team1_set2, m.team1_set3)

      const t1names = [
        m.team1_player1 && memberMap[m.team1_player1] ? `<a href="player.html?id=${m.team1_player1}" class="player-link">${escapeHtml(memberMap[m.team1_player1])}</a>` : null,
        m.team1_player2 && memberMap[m.team1_player2] ? `<a href="player.html?id=${m.team1_player2}" class="player-link">${escapeHtml(memberMap[m.team1_player2])}</a>` : null
      ].filter(Boolean).join(' &amp; ')
      const t2names = [
        m.team2_player1 && memberMap[m.team2_player1] ? `<a href="player.html?id=${m.team2_player1}" class="player-link">${escapeHtml(memberMap[m.team2_player1])}</a>` : null,
        m.team2_player2 && memberMap[m.team2_player2] ? `<a href="player.html?id=${m.team2_player2}" class="player-link">${escapeHtml(memberMap[m.team2_player2])}</a>` : null
      ].filter(Boolean).join(' &amp; ')

      // Winner on the left, scores from their side: "6-3, 6-4", never
      // "3-6, 4-6". An undecided match keeps the order it was entered in.
      const { flip, sets: oriented } = winnerFirst(m)
      const setStr = oriented.map(([a, b]) => `${a}–${b}`).join(', ')

      const left   = flip ? { names: t2names, score: t2score, won: t2won }
                          : { names: t1names, score: t1score, won: t1won }
      const right  = flip ? { names: t1names, score: t1score, won: t1won }
                          : { names: t2names, score: t2score, won: t2won }

      html += `
        <div class="match-card" id="m-${m.id}">
          <div class="match-team ${left.won ? 'team-won' : 'team-lost'}">
            ${left.won ? '<div class="winner-label">Winner</div>' : ''}
            <div class="match-team-names">${left.names}</div>
            <div class="match-team-score">Match score: ${fmt(left.score)}</div>
          </div>
          <div class="match-score-center">
            <div class="match-sets" style="font-size:0.95rem;font-weight:600;">${setStr}</div>
          </div>
          <div class="match-team team-right ${right.won ? 'team-won' : 'team-lost'}">
            ${right.won ? '<div class="winner-label">Winner</div>' : ''}
            <div class="match-team-names">${right.names}</div>
            <div class="match-team-score">Match score: ${fmt(right.score)}</div>
          </div>
          ${enteredByLine(m)}
          ${correctButton(m)}
        </div>
      `
    }

    html += '</div>'
  }

  container.innerHTML = html
}
