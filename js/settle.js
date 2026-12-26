// =============================================
//  Settle up — the running tab, and the log behind it
// =============================================
//  The tab RUNS. Monday's picks are added to what was already owed, and
//  it keeps running until an admin says the money has changed hands —
//  which writes a date to settle_marks and nothing else. The picks are
//  never touched, so a clearing made by mistake can be taken back and
//  every number comes straight back.
//
//  Nothing else here is a write. The money arithmetic is all in SQL —
//  v_pick_results, v_settle_week, v_court_results in add-picks.sql — so
//  this file sums already-settled numbers and never computes one. Two
//  implementations of the same rule is one too many.
//
//  PAIRWISE, NOT MINIMAL
//
//  The transfers are per pair of people, deliberately not the smallest
//  set of payments that would clear the board. Debt simplification
//  produces fewer payments and confusing ones — "why am I paying Dolan
//  when I bet against Ridder?" Everyone can check a pairwise number
//  against the picks they remember making, which matters more here than
//  saving a Venmo. Over several weeks it matters more still, because the
//  log below has to agree with it line by line.

import { supabase, escapeHtml, connectionErrorHtml } from './supabase-client.js?v=2d21059e'
import { CURRENT_SEASON } from './config.js?v=9754fcfe'

let _container = null
let _member    = null

let _pairs      = []           // v_settle_week, every night of the season
let _memberNets = []           // v_settle_week_member
let _season     = []           // v_settle_season
let _picks      = []           // v_pick_results — the log
let _courts     = {}           // court_id -> scheduled_courts row
let _nameById   = {}
let _nights     = []           // nights with settled money, newest first
let _scores     = {}           // court_id -> { winners, losers, sets }

// The last night that counts as paid, or null if the tab has never been
// cleared. _marksOk is false when settle_marks is not in the database
// yet, which is the window between this file shipping and the SQL being
// run: the page has to carry on rather than show a connection error.
let _settledThrough = null
let _marksOk        = false

let _showAll = false           // include already-settled nights in the log

// Which transfers on the tab are opened up to show the bets behind them,
// as "a|b" keys. Held here rather than in the DOM because every action on
// this page redraws the whole container, and an open panel should survive
// somebody else's night being cleared.
let _openPairs = new Set()

function name(id) {
  return _nameById[id] || 'Unknown'
}

function money(cents) {
  const n = Math.abs(Number(cents)) / 100
  return '$' + (Number.isInteger(n)
    ? n.toLocaleString()
    : n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
}

/** A date string as "Mon, Nov 10" — parsed as local, not UTC. */
function prettyDate(iso) {
  const [y, m, d] = String(iso).split('-').map(Number)
  if (!y || !m || !d) return String(iso ?? '')
  return new Date(y, m - 1, d).toLocaleDateString('en-US',
    { weekday: 'short', month: 'short', day: 'numeric' })
}

function todayISO() {
  const d   = new Date()
  const pad = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/**
 * Is this night on the open tab? ISO dates compare correctly as strings,
 * so no Date objects and no timezone to get wrong.
 */
function isOpen(playedOn) {
  return !_settledThrough || String(playedOn) > _settledThrough
}

/** The two names on one side of a court. */
function sideNames(court, side) {
  if (!court) return ''
  return side === 1
    ? `${name(court.t1p1)} & ${name(court.t1p2)}`
    : `${name(court.t2p1)} & ${name(court.t2p2)}`
}

// ── Data ────────────────────────────────────────────────────────────────

async function fetchAll() {
  const [pairsRes, netsRes, seasonRes, membersRes, picksRes, courtsRes, marksRes, matchesRes] =
    await Promise.all([
      supabase.from('v_settle_week')
        .select('played_on, a, b, a_name, b_name, a_net_cents')
        .eq('season', CURRENT_SEASON),
      supabase.from('v_settle_week_member')
        .select('played_on, member_id, net_cents')
        .eq('season', CURRENT_SEASON),
      supabase.from('v_settle_season')
        .select('member_id, net_cents, nights')
        .eq('season', CURRENT_SEASON),
      supabase.from('members').select('id, full_name'),
      // Every matched pick of the season — the log, and the source of
      // the "waiting on a result" list, which is the same rows with no
      // winner on them.
      supabase.from('v_pick_results')
        .select('fill_id, court_id, played_on, court_no, poster, taker, poster_side, ' +
                'poster_risk_cents, taker_risk_cents, winner, amount_cents')
        .eq('season', CURRENT_SEASON)
        .order('played_on', { ascending: false }),
      // For the side a taker actually backed and the night it was played.
      // played_on is needed so _scores matches the exact night, not an earlier
      // match between the same four players.
      supabase.from('scheduled_courts')
        .select('id, played_on, t1p1, t1p2, t2p1, t2p2')
        .eq('season', CURRENT_SEASON),
      supabase.from('settle_marks')
        .select('settled_through, created_at')
        .eq('season', CURRENT_SEASON)
        .order('settled_through', { ascending: false })
        .limit(1),
      // The scores themselves. v_pick_results says WHICH side won, which
      // is all settlement needs, but a reader checking a bet had to open
      // the results page to see 6-4 1-6 2-6 and come back.
      supabase.from('matches')
        .select('played_on, team1_player1, team1_player2, team2_player1, team2_player2, ' +
                'team1_set1, team1_set2, team1_set3, team2_set1, team2_set2, team2_set3')
        .eq('season', CURRENT_SEASON)
    ])

  for (const res of [pairsRes, netsRes, seasonRes, membersRes, picksRes, courtsRes]) {
    if (res.error) throw res.error
  }

  _pairs      = pairsRes.data   || []
  _memberNets = netsRes.data    || []
  _season     = seasonRes.data  || []
  _picks      = picksRes.data   || []
  _nameById   = Object.fromEntries((membersRes.data || []).map(m => [m.id, m.full_name]))
  _courts     = Object.fromEntries((courtsRes.data  || []).map(c => [c.id, c]))

  // Deliberately NOT fatal. If add-settle-marks.sql has not been run the
  // table is missing and this errors; the tab then simply runs from the
  // start of the season, which is the right answer for a league that has
  // never cleared it.
  _marksOk = !marksRes.error
  _settledThrough = _marksOk ? (marksRes.data?.[0]?.settled_through ?? null) : null

  _nights = [...new Set(_memberNets.map(r => r.played_on))].sort().reverse()

  // A court and a match are tied together by the date AND the exact two
  // partnerships (mirroring v_court_results in add-picks.sql), never by court
  // number or an unordered 4-player set. A night with a substitution or
  // swapped partners simply finds nothing rather than attaching the wrong
  // score to a bet.
  _scores = {}
  if (!matchesRes.error) {
    const allMatches = matchesRes.data || []
    for (const c of Object.values(_courts)) {
      const hit = findMatchingResult(c, allMatches)
      if (hit) _scores[c.id] = scoreLine(hit)
    }
  }
}

/**
 * Finds the recorded match corresponding to a scheduled court: same date and
 * exact same two partnerships (either team1/team2 orientation), matching
 * v_court_results in add-picks.sql.
 */
export function findMatchingResult(court, matches) {
  if (!court || !court.played_on) return null
  const pairKey = (a, b) => (a && b ? [a, b].sort().join('|') : null)
  const ct1 = pairKey(court.t1p1, court.t1p2)
  const ct2 = pairKey(court.t2p1, court.t2p2)
  if (!ct1 || !ct2) return null

  return (matches || []).find(m => {
    if (m.played_on !== court.played_on) return false
    const mt1 = pairKey(m.team1_player1, m.team1_player2)
    const mt2 = pairKey(m.team2_player1, m.team2_player2)
    return (mt1 === ct1 && mt2 === ct2) || (mt1 === ct2 && mt2 === ct1)
  }) || null
}

/**
 * A match as "who beat whom, and by what", winners first.
 *
 * Sets are flipped to the winners' point of view: a bet is checked
 * against the team that won, and 6-4 1-6 2-6 read from the losing side
 * is the kind of thing that makes somebody think they won.
 */
function scoreLine(m) {
  const setsFor = (a, b) => [1, 2, 3]
    .map(i => [m[`team${a}_set${i}`], m[`team${b}_set${i}`]])
    .filter(([x, y]) => x != null && y != null)
  const won = (a, b) => setsFor(a, b).filter(([x, y]) => x > y).length >= 2

  const t1 = won(1, 2), t2 = won(2, 1)
  if (t1 === t2) return null                 // part-entered or abandoned

  const [w, l] = t1 ? [1, 2] : [2, 1]
  return {
    winners: [m[`team${w}_player1`], m[`team${w}_player2`]],
    losers:  [m[`team${l}_player1`], m[`team${l}_player2`]],
    sets: setsFor(w, l).map(([x, y]) => `${x}-${y}`).join(', ')
  }
}

/**
 * Two takes of the same man's price on the same court are one bet as far
 * as who owes what goes, and two identical rows stacked on each other
 * read as the page printing the same bet twice. Used by the log and by
 * the breakdown under a transfer, so the two cannot drift apart.
 */
function mergePicks(picks) {
  const merged = []
  for (const p of [...picks].sort((x, y) => (x.court_no || 0) - (y.court_no || 0))) {
    const same = merged.find(m =>
      m.court_id    === p.court_id &&
      m.taker       === p.taker &&
      m.poster      === p.poster &&
      m.poster_side === p.poster_side &&
      m.winner      === p.winner)
    if (!same) { merged.push({ ...p }); continue }
    // Two prices from the same man on the same side add up, whether or
    // not they were the same price: the pair of figures stays true as a
    // total even when it is no longer a single quoted price.
    same.taker_risk_cents  += p.taker_risk_cents  || 0
    same.poster_risk_cents += p.poster_risk_cents || 0
    // null on a pick with no result yet, and null + null is 0 rather
    // than null — which would print as "+$0" the moment one landed.
    same.amount_cents       = (same.amount_cents ?? 0) + (p.amount_cents ?? 0)
  }
  return merged
}

/** Matched picks on a night that has been and gone with no result. */
function unresolved() {
  const today = todayISO()
  return _picks.filter(p => p.winner === null && p.played_on < today)
}

// ── The tab ─────────────────────────────────────────────────────────────

/**
 * Every open night's pairwise totals added together.
 *
 * v_settle_week drops a pair that came out level on a given night, which
 * is safe to sum over: a dropped row would have contributed nothing.
 * A pair that is level ACROSS the weeks has to be dropped here instead,
 * or the tab would list a transfer of nothing.
 */
function runningPairs() {
  const byPair = new Map()

  for (const p of _pairs) {
    if (!isOpen(p.played_on)) continue
    const key = `${p.a}|${p.b}`
    const row = byPair.get(key)
    if (row) row.a_net_cents += p.a_net_cents
    else byPair.set(key, { ...p })
  }

  return [...byPair.values()].filter(p => p.a_net_cents !== 0)
}

/** Each player's net over the open nights. */
function runningNets() {
  const byMember = new Map()
  for (const r of _memberNets) {
    if (!isOpen(r.played_on)) continue
    byMember.set(r.member_id, (byMember.get(r.member_id) || 0) + r.net_cents)
  }
  return [...byMember.entries()].map(([member_id, net_cents]) => ({ member_id, net_cents }))
}

function openNights() {
  return _nights.filter(isOpen)
}

/**
 * The bets behind one pairwise transfer.
 *
 * The figure on the tab comes out of SQL (v_settle_week); these rows come
 * out of a different view (v_pick_results). This does NOT recompute the
 * transfer — it lists what went into it and then checks the two agree,
 * because a breakdown that quietly disagrees with the number above it is
 * worse than no breakdown at all.
 */
function renderBreakdown(pair, id) {
  const { a, b, a_net_cents } = pair
  // a_net_cents positive means b pays a.
  const payee = a_net_cents > 0 ? a : b
  const payer = a_net_cents > 0 ? b : a

  const between = _picks.filter(p =>
    isOpen(p.played_on) &&
    ((p.poster === a && p.taker === b) || (p.poster === b && p.taker === a)))

  const settled = mergePicks(between.filter(p => p.winner !== null))
    .sort((x, y) => (x.played_on < y.played_on ? 1 : x.played_on > y.played_on ? -1
                     : (x.court_no || 0) - (y.court_no || 0)))
  const riding  = mergePicks(between.filter(p => p.winner === null))

  if (!settled.length) {
    return `<div class="settle-breakdown" id="${id}">
      <p class="settle-breakdown-empty">No settled bets between these two on the open
        tab. The figure above comes from the league's own totals.</p>
    </div>`
  }

  const rows = settled.map(p => {
    const court     = _courts[p.court_id]
    // A taker always backs the opposite side to the poster, so the side
    // each man was on comes off poster_side alone.
    const takerSide = p.poster_side === 1 ? 2 : 1

    // Written about the man who collected, the same as the log: the
    // subject is the winner and the team named is HIS team. Reading
    // "Baum +$5" off a line that began with Grills was leaving people to
    // work out which way round it went.
    const subject   = p.winner
    const subjSide  = subject === p.taker ? takerSide : p.poster_side
    const backed    = sideNames(court, subjSide)
    const against   = sideNames(court, subjSide === 1 ? 2 : 1)

    // His own money the right way round. The view stores both figures
    // the taker's way, so a poster's line reads them swapped.
    const risk      = subject === p.taker ? p.taker_risk_cents  : p.poster_risk_cents
    const toWin     = subject === p.taker ? p.poster_risk_cents : p.taker_risk_cents

    // Green when the bet went the way of the man being paid, red when it
    // pushed the other way. Named rather than signed: "+$5" in a list of
    // two people is a question, not an answer.
    const won   = p.winner === payee
    const stake = `${money(risk)} to win ${money(toWin)}`

    // The court's own score, winners first. When it is there it names the
    // opponent too, so the bet line does not print the same pair twice;
    // when the match has not been tied to a result the bet line has to
    // say who the opponent was itself.
    const sc = _scores[p.court_id]
    const scoreHtml = sc
      ? `<span class="settle-breakdown-score">${
          escapeHtml(sc.winners.map(name).join(' & '))} beat ${
          escapeHtml(sc.losers.map(name).join(' & '))}
          <span class="settle-breakdown-sets">${escapeHtml(sc.sets)}</span></span>`
      : ''

    return `<li class="settle-breakdown-row">
      <span class="settle-breakdown-when">${escapeHtml(prettyDate(p.played_on))}
        <span class="settle-breakdown-court">C${p.court_no ?? '?'}</span></span>
      <span class="settle-breakdown-what">
        <span class="settle-breakdown-bet">${escapeHtml(name(subject))}
          <b>won</b>${
          backed ? ` on <strong>${escapeHtml(backed)}</strong>` : ''}${
          (!sc && against) ? ` v <strong>${escapeHtml(against)}</strong>` : ''},
          ${stake}</span>
        ${scoreHtml}
      </span>
      <span class="settle-breakdown-amt ${won ? 'settle-up' : 'settle-down'}">${
        escapeHtml(name(p.winner))} +${money(p.amount_cents)}</span>
    </li>`
  }).join('')

  // Signed toward the payee, so it should land on the transfer exactly.
  const net = settled.reduce((t, p) =>
    t + (p.winner === payee ? 1 : -1) * Math.abs(p.amount_cents || 0), 0)
  const agrees = net === Math.abs(a_net_cents)

  const foot = agrees
    ? `<p class="settle-breakdown-sum">${settled.length} bet${
        settled.length === 1 ? '' : 's'} &middot;
        <strong>${money(net)} to ${escapeHtml(name(payee))}</strong></p>`
    // Deliberately loud. The two views disagreeing is a real bug, and the
    // one number nobody should be asked to trust is the one on the screen
    // that has stopped matching its own evidence.
    : `<p class="settle-breakdown-sum settle-breakdown-off">These rows come to
        ${money(net)}, not ${money(a_net_cents)}. Trust the total above and tell
        Grills &mdash; something is out of step.</p>`

  const pending = riding.length
    ? `<p class="settle-breakdown-riding">${riding.length} more
        ${riding.length === 1 ? 'bet is' : 'bets are'} still riding between these two,
        so this figure can still move.</p>`
    : ''

  return `<div class="settle-breakdown" id="${id}">
    <ul class="settle-breakdown-list">${rows}</ul>
    ${foot}
    ${pending}
  </div>`
}

function renderTab() {
  const nights = openNights()
  const rows   = runningPairs()

  const since = _settledThrough
    ? `Since ${escapeHtml(prettyDate(_settledThrough))}`
    : 'Everything so far'
  const count = nights.length === 1 ? '1 night' : `${nights.length} nights`

  let body
  if (!nights.length) {
    // Two different nothings. Before the first result of the season there
    // is nothing to settle; after a clearing there is nothing LEFT. Saying
    // "since the tab was cleared" when it never has been is a small lie
    // that makes the whole page look like it is guessing.
    body = `<p class="settle-empty">${_settledThrough
      ? 'All square. Nothing has been played since the tab was cleared.'
      : 'Nothing has settled yet. This fills in once a Monday has a score on it.'}</p>`
  } else if (!rows.length) {
    body = `<p class="settle-empty">Everyone has come out level &mdash; nothing to move.</p>`
  } else {
    // Biggest first: the ones people will actually talk about.
    const sorted = [...rows].sort((x, y) =>
      Math.abs(y.a_net_cents) - Math.abs(x.a_net_cents))

    body = `<ul class="settle-transfers">${sorted.map((p, i) => {
      // a_net_cents positive means b pays a.
      const payer = p.a_net_cents > 0 ? p.b_name : p.a_name
      const payee = p.a_net_cents > 0 ? p.a_name : p.b_name
      const mine  = _member && (p.a === _member.id || p.b === _member.id)
      const key   = `${p.a}|${p.b}`
      const open  = _openPairs.has(key)
      const panel = `settle-bd-${i}`
      return `<li class="settle-transfer-item">
        <button type="button"
                class="settle-transfer${mine ? ' settle-transfer-mine' : ''}${
                  open ? ' settle-transfer-open' : ''}"
                data-pair="${escapeHtml(key)}"
                aria-expanded="${open}" aria-controls="${panel}">
          <span class="settle-payer">${escapeHtml(payer)}</span>
          <span class="settle-arrow" aria-hidden="true">&rarr;</span>
          <span class="settle-payee">${escapeHtml(payee)}</span>
          <strong class="settle-amount">${money(p.a_net_cents)}</strong>
          <span class="settle-caret" aria-hidden="true">&#9662;</span>
        </button>
        ${open ? renderBreakdown(p, panel) : ''}
      </li>`
    }).join('')}</ul>`
  }

  // Only an admin, only once there is a night to clear, and only when the
  // table is actually there to write to.
  const canClear = _member?.is_admin && _marksOk && nights.length > 0
  const clearBtn = canClear
    ? `<button class="btn btn-sm btn-secondary" data-paid="${escapeHtml(nights[0])}">
         Everyone&rsquo;s paid up
       </button>`
    : ''
  const undoBtn = (_member?.is_admin && _marksOk && _settledThrough)
    ? `<button class="btn-link" data-unmark="1">Undo last clearing</button>`
    : ''

  return `<section class="settle-section">
    <div class="settle-head">
      <h2>The tab</h2>
      <span class="settle-since">${since}${nights.length ? ` &middot; ${count}` : ''}</span>
    </div>
    ${body}
    ${renderStandings()}
    ${(clearBtn || undoBtn)
      ? `<div class="settle-actions">${clearBtn}${undoBtn}</div>`
      : ''}
  </section>`
}

/** Where everyone stands on the open tab — the "am I up?" glance. */
function renderStandings() {
  const rows = runningNets()
    .filter(r => r.net_cents !== 0)
    .sort((x, y) => y.net_cents - x.net_cents)

  if (!rows.length) return ''

  return `<table class="data-table settle-table">
    <thead><tr><th>Player</th><th class="num">On the tab</th></tr></thead>
    <tbody>${rows.map(r => `<tr${_member && r.member_id === _member.id ? ' class="settle-row-mine"' : ''}>
      <td>${escapeHtml(name(r.member_id))}</td>
      <td class="num ${r.net_cents > 0 ? 'settle-up' : 'settle-down'}">
        ${r.net_cents > 0 ? '+' : '&minus;'}${money(r.net_cents)}
      </td></tr>`).join('')}</tbody>
  </table>`
}

// ── The log ─────────────────────────────────────────────────────────────

/**
 * Every matched pick, newest night first. This is the evidence behind
 * the tab: each line is one bet, and the amounts on it add up to the
 * transfers above.
 *
 * A taker always backs the opposite side to the poster, so the side is
 * derived rather than stored — there is no third place for it to be
 * wrong.
 */
function renderLog() {
  const settledNights = _nights.filter(n => !isOpen(n))
  const picks = _picks.filter(p => _showAll || isOpen(p.played_on))

  // Built before the empty check, not inside the branch that draws rows:
  // the moment the tab is cleared every night is hidden, and a toggle that
  // only exists when something is showing is a door that locks behind you.
  const toggle = settledNights.length
    ? `<button class="btn-link" data-showall="${_showAll ? '0' : '1'}">
         ${_showAll
           ? 'Hide settled nights'
           : `Show the ${settledNights.length} settled night${settledNights.length === 1 ? '' : 's'}`}
       </button>`
    : ''

  if (!picks.length) {
    return `<section class="settle-section">
      <div class="settle-head"><h2>The log</h2>${toggle}</div>
      <p class="settle-empty">${settledNights.length
        ? 'Every night so far is settled.'
        : 'No picks have been matched yet.'}</p>
    </section>`
  }

  // Group by night, newest first.
  const nights = []
  for (const p of picks) {
    let night = nights.find(n => n.played_on === p.played_on)
    if (!night) { night = { played_on: p.played_on, picks: [] }; nights.push(night) }
    night.picks.push(p)
  }
  nights.sort((x, y) => (x.played_on < y.played_on ? 1 : -1))

  const body = nights.map(night => {
    const settled = !isOpen(night.played_on)
    const rows = mergePicks(night.picks)
      .map(p => {
        const court      = _courts[p.court_id]
        // A taker always backs the opposite side to the poster, so the
        // side each man was on comes off poster_side alone.
        const takerSide  = p.poster_side === 1 ? 2 : 1

        // Every settled line is written about the man who collected, so
        // the subject is the winner and the side named is HIS side --
        // "Baum won on Baum & Ridder", never "Grills lost on" the team
        // he happened to be against. A bet still riding has no winner to
        // write about yet, so that one stays on the man who took it.
        const settledRow = p.winner !== null
        const subject    = settledRow ? p.winner : p.taker
        const subjSide   = subject === p.taker ? takerSide : p.poster_side
        const backed     = sideNames(court, subjSide)
        const against    = sideNames(court, subjSide === 1 ? 2 : 1)

        // His own money the right way round: what he put up, and what it
        // brought him. The view stores both figures the taker's way, so
        // a poster's line reads them swapped.
        const risk  = subject === p.taker ? p.taker_risk_cents  : p.poster_risk_cents
        const toWin = subject === p.taker ? p.poster_risk_cents : p.taker_risk_cents

        // The team somebody backed, linked to the match itself on the
        // results page. By night plus one of the players, not a match
        // id: the betting tables join to matches on the date and the two
        // pairs of names, and never carry an id across.
        //
        // Only once there is a result to go and look at. A bet still
        // riding has no match page to land on.
        // The date comes off the pick, not the court: the courts query
        // asks for the four players and nothing else.
        const backedHtml = !backed ? ''
          : (p.winner !== null && p.played_on && court?.t1p1)
            ? ` on <a class="settle-log-team" href="results.html?on=${
                encodeURIComponent(p.played_on)}&amp;who=${
                encodeURIComponent(court.t1p1)}">${escapeHtml(backed)}</a>`
            : ` on <strong>${escapeHtml(backed)}</strong>`

        // Who collects comes first and who pays comes second, because
        // that is the order the question gets asked in: not "what did
        // McGurren back" but "who is up, and off whom".
        const loser = settledRow
          ? (p.winner === p.taker ? p.poster : p.taker)
          : null

        // Green on every settled line, because every one of them is now
        // written about the man it was a gain for. The old red marked a
        // poster's win rather than a loss, which said nothing to anybody
        // reading it.
        const out = settledRow
          ? `<span class="settle-log-out settle-up">
               ${escapeHtml(name(p.winner))} +${money(p.amount_cents)}</span>`
          // A pick on a Monday still to come is riding, not stuck. Only
          // one on a night that has been and gone is waiting on anything,
          // and that is the case the panel above is about.
          : `<span class="settle-log-out settle-log-pending">${
              p.played_on >= todayISO() ? 'riding' : 'no result yet'}</span>`

        // The court's actual score, so a bet can be checked without
        // opening the results page and coming back. When it is there it
        // names the opponent as well, so the bet line above does not
        // print the same pair of men twice.
        const sc = _scores[p.court_id]
        const scoreHtml = !sc ? '' : `
          <span class="settle-log-score">
            ${escapeHtml(sc.winners.map(name).join(' & '))} beat
            ${escapeHtml(sc.losers.map(name).join(' & '))}
            <span class="settle-log-sets">${escapeHtml(sc.sets)}</span>
          </span>`

        // The bet in the same words as the panel under a transfer on the
        // tab: the man who took the price, his own verb, the team he was
        // on, and what it cost him. One bet reading two ways depending on
        // which half of the page it was seen in is what this fixes.
        const bet = settledRow
          ? `${escapeHtml(name(subject))} <b>won</b>${backedHtml}${
             (!sc && against) ? ` v <strong>${escapeHtml(against)}</strong>` : ''},
             ${money(risk)} to win ${money(toWin)}`
          // Nothing has happened yet, so he gets no verb — and the other
          // end of it still needs naming here, because the "from X" above
          // only appears once there is a loser.
          : `${escapeHtml(name(p.taker))}${backedHtml},
             ${money(p.taker_risk_cents)} to win ${money(p.poster_risk_cents)},
             v ${escapeHtml(name(p.poster))}`

        const mine = _member && (p.taker === _member.id || p.poster === _member.id)
        return `<li class="settle-log-row${mine ? ' settle-log-mine' : ''}">
          <span class="settle-log-court">C${p.court_no ?? '?'}</span>
          <span class="settle-log-main">
            <span class="settle-log-line">
              ${out}
              ${loser ? `<span class="settle-log-from">from
                  <strong>${escapeHtml(name(loser))}</strong></span>` : ''}
            </span>
            <span class="settle-log-what">${bet}</span>
            ${scoreHtml}
          </span>
        </li>`
      }).join('')

    return `<div class="settle-log-night${settled ? ' settle-log-night-settled' : ''}">
      <h3 class="settle-log-date">${escapeHtml(prettyDate(night.played_on))}${
        settled ? ' <span class="settle-log-paid">paid</span>' : ''}</h3>
      <ul class="settle-log-list">${rows}</ul>
    </div>`
  }).join('')

  return `<section class="settle-section">
    <div class="settle-head">
      <h2>The log</h2>
      ${toggle}
    </div>
    ${body}
  </section>`
}

// ── The rest of the page ────────────────────────────────────────────────

function renderSeason() {
  if (!_season.length) return ''
  const rows = [..._season].sort((x, y) => y.net_cents - x.net_cents)

  return `<section class="settle-section">
    <h2>Season so far</h2>
    <p class="settle-sub">Every night of ${escapeHtml(CURRENT_SEASON)}, paid or not.
      Clearing the tab squares the debt; it doesn't erase the scoreboard.</p>
    <table class="data-table settle-table">
      <thead><tr><th>Player</th><th class="num">Nights</th><th class="num">Net</th></tr></thead>
      <tbody>${rows.map(r => `<tr${_member && r.member_id === _member.id ? ' class="settle-row-mine"' : ''}>
        <td>${escapeHtml(name(r.member_id))}</td>
        <td class="num">${r.nights}</td>
        <td class="num ${r.net_cents > 0 ? 'settle-up' : r.net_cents < 0 ? 'settle-down' : ''}">
          ${r.net_cents > 0 ? '+' : r.net_cents < 0 ? '&minus;' : ''}${money(r.net_cents)}
        </td></tr>`).join('')}</tbody>
    </table>
  </section>`
}

/**
 * Courts that were played but whose picks cannot be settled, because no
 * recorded match has the same four players in the same two partnerships.
 * A fill-in does this, and so does the same four swapping partners.
 * Voiding is the honest answer — the picks were made on a pairing that
 * did not take the court — and only an admin can.
 */
function renderUnresolved() {
  const open = unresolved()
  if (!open.length) return ''

  const courts = new Map()
  for (const r of open) {
    if (!courts.has(r.court_id)) courts.set(r.court_id, { ...r, picks: 0 })
    courts.get(r.court_id).picks += 1
  }

  return `<section class="settle-section settle-unresolved">
    <h2>Waiting on a result</h2>
    <p class="settle-sub">
      These courts have picks on them but no recorded result with the same
      four players in the same two partnerships &mdash; a fill-in, or the
      pairs swapped at the courts. They are not on the tab. Once a score is
      entered for the pairing people actually bet on they settle themselves;
      if that pairing never took the court, it needs voiding.
    </p>
    <ul class="settle-open-list">
      ${[...courts.values()].map(c => `<li>
        <span>${escapeHtml(prettyDate(c.played_on))} &middot; Court ${c.court_no}
          &middot; ${c.picks} pick${c.picks === 1 ? '' : 's'}</span>
        ${_member?.is_admin
          ? `<button class="btn btn-sm btn-secondary" data-void="${c.court_id}">Void it</button>`
          : ''}
      </li>`).join('')}
    </ul>
  </section>`
}

function render() {
  if (!_nights.length && !_picks.length) {
    _container.innerHTML = `
      <div class="empty-state">
        <p>Nothing on the tab yet.</p>
        <p class="settle-empty">This fills in after the first Monday with picks on
          the <a href="picks.html">board</a>.</p>
      </div>`
    return
  }

  _container.innerHTML = `
    ${renderTab()}
    ${renderUnresolved()}
    ${renderLog()}
    ${renderSeason()}`
}

// ── Actions ─────────────────────────────────────────────────────────────

function flash(message, kind = 'error') {
  const el = document.getElementById('settle-flash')
  if (!el) return
  el.className   = `alert alert-${kind}`
  el.textContent = message
  el.hidden      = false
  window.clearTimeout(flash._t)
  flash._t = window.setTimeout(() => { el.hidden = true }, 7000)
}

async function onVoid(courtId) {
  const { data, error } = await supabase.rpc('void_court', { p_court_id: courtId })
  if (error) return flash(error.message)

  const n = Number(data)
  flash(`Voided. ${n} pick${n === 1 ? '' : 's'} struck off — nobody owes anybody on that court.`,
        'success')
  await refresh()
}

async function onMarkPaid(through) {
  // A court with no result yet is not on the tab. Clear past it and it
  // never will be: a score entered next week lands on a night that is
  // already marked paid, and that money silently disappears instead of
  // appearing on anyone's total. So the clearing waits — and the way
  // out of it is one click away in the panel above, which is exactly
  // what Void it is for.
  const stuck = unresolved().filter(p => p.played_on <= through)
  if (stuck.length) {
    const courts = new Set(stuck.map(p => p.court_id))
    return flash(
      `${courts.size} court${courts.size === 1 ? '' : 's'} up there still ` +
      `${courts.size === 1 ? 'has' : 'have'} picks with no result — ` +
      `${stuck.length} of them. Enter the score or void the court first, or that ` +
      `money never lands on anybody's tab.`)
  }

  const nights = openNights()
  if (!confirm(
    `Clear the tab through ${prettyDate(through)}?\n\n` +
    `${nights.length} night${nights.length === 1 ? '' : 's'} come off the running total. ` +
    `No picks are changed, and this can be undone.`)) return

  const { error } = await supabase.rpc('settle_mark_paid', {
    p_season:  CURRENT_SEASON,
    p_through: through
  })
  if (error) return flash(error.message)

  flash(`Cleared through ${prettyDate(through)}. The tab starts again from the next Monday.`,
        'success')
  await refresh()
}

async function onUnmark() {
  const { data, error } = await supabase.rpc('settle_unmark', { p_season: CURRENT_SEASON })
  if (error) return flash(error.message)

  flash(data
    ? `Put back. The tab runs from after ${prettyDate(data)} again.`
    : 'Put back. The tab runs from the start of the season again.', 'success')
  await refresh()
}

async function refresh() {
  await fetchAll()
  render()
}

// ── Entry point ─────────────────────────────────────────────────────────

export async function loadSettle(container, member) {
  _container = container
  _member    = member || null

  try {
    await fetchAll()
    render()
  } catch (err) {
    _container.innerHTML = connectionErrorHtml()
    return
  }

  // One delegated listener for the whole page, so it survives every
  // re-render without rebinding.
  _container.addEventListener('click', async event => {
    const kill    = event.target.closest('[data-void]')
    const paid    = event.target.closest('[data-paid]')
    const unmark  = event.target.closest('[data-unmark]')
    const showall = event.target.closest('[data-showall]')
    const pair    = event.target.closest('[data-pair]')

    if (kill)   { event.preventDefault(); await onVoid(kill.dataset.void) }
    if (paid)   { event.preventDefault(); await onMarkPaid(paid.dataset.paid) }
    if (unmark) { event.preventDefault(); await onUnmark() }
    if (showall) {
      event.preventDefault()
      _showAll = showall.dataset.showall === '1'
      render()
    }
    if (pair) {
      event.preventDefault()
      const key = pair.dataset.pair
      if (_openPairs.has(key)) _openPairs.delete(key)
      else _openPairs.add(key)
      render()
      // The whole container is redrawn, so the button the user just
      // pressed is a different element now. Put focus back on its
      // replacement or a keyboard lands at the top of the page.
      _container.querySelector(`[data-pair="${CSS.escape(key)}"]`)?.focus()
    }
  })
}
