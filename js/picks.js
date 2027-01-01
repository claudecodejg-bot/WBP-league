// =============================================
//  Picks — the peer-to-peer book for a night's courts
// =============================================
//  Someone offers a side at a price; anyone else takes the other side for
//  part or all of it. Play money, carried on a running tab on settle.html
//  until somebody says it has been paid.
//
//  THE PRICE HAS TWO NUMBERS
//
//  An offer says what the poster risks and what the poster wins. "Risk $5
//  to win $10" is 2-1. The taker's end is the exact mirror — risk $10 to
//  win $5 — so there is no third number anywhere in this file and the two
//  ends cannot disagree about the price.
//
//  Everything is in CENTS. A half fill of 2-1 on $5 is $2.50, and a number
//  that can land on a half dollar has no business being stored in whole
//  ones. Only money() and centsFrom() know about dollars.
//
//  NO BANKROLL
//
//  Nothing is held and no balance is checked. A pick is a promise between
//  two people, and after each Monday settle.html works out who owes whom.
//  So the only limits are per-offer: $1–$100 to risk, $1–$500 to win, and
//  odds inside 10-1 either way. Those are enforced in add-picks.sql — the
//  error messages shown below come straight from it.
//
//  Every write goes through an RPC. None of these tables accept an insert
//  from the browser, on purpose: "enough left on the offer, before the
//  court closes, not against your own team" needs a row lock and two
//  tables in one transaction, which no RLS policy can express.

import { supabase, escapeHtml, connectionErrorHtml } from './supabase-client.js?v=f799637d'
import { CURRENT_SEASON, CANCELED_NIGHTS } from './config.js?v=5aa34992'
import { fetchWagerAwards, wagerRows, wagerBoards } from './wager-awards.js?v=f62dfc68'

let _container = null
let _member    = null          // { id, full_name, is_admin } or null when signed out

let _courts   = []
let _offers   = []
let _fills    = []
let _results  = {}             // court_id -> winning_side (1, 2 or null)
let _nameById = {}
let _awards   = { picks: [], nets: [] }   // the three season titles
let _counters = []             // pending answers to open offers
let _counterOpen = null        // offer id whose counter form is showing
let _levels   = {}             // key -> one price level on the open board
let _levelsByCourt = {}        // court id -> its levels, biggest market first

/** YYYY-MM-DD for today, local time — not UTC, which is a day ahead at night. */
function todayISO() {
  const d   = new Date()
  const pad = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** "Monday, November 16" — parsed as local, so it can't slip back a day. */
function prettyDate(iso) {
  const [y, m, d] = String(iso).split('-').map(Number)
  if (!y || !m || !d) return String(iso ?? '')
  return new Date(y, m - 1, d).toLocaleDateString('en-US',
    { weekday: 'long', month: 'long', day: 'numeric' })
}

function name(id) {
  return _nameById[id] || 'Unknown'
}

function pair(a, b) {
  return `${name(a)} & ${name(b)}`
}

function sideNames(court, side) {
  return side === 1 ? pair(court.t1p1, court.t1p2) : pair(court.t2p1, court.t2p2)
}

/**
 * A court is shut once its status moves on or once it has a result.
 *
 * There is deliberately no clock here any more. The board used to shut at
 * first serve, which meant a price could not be put up at 7:05 while the
 * first game was being warmed up — and nobody in this league bets once
 * play has started anyway. What does still shut it is the score going in:
 * results land hours after play, and until one exists there is nothing to
 * know. post_offer and take_offer enforce the same rule, so this is the
 * display of that rule, not the rule itself.
 */
function isClosed(court) {
  return court.status !== 'open' || _results[court.id] != null
}

/** Which side the signed-in member is playing on this court, or null. */
function mySide(court) {
  if (!_member) return null
  if (_member.id === court.t1p1 || _member.id === court.t1p2) return 1
  if (_member.id === court.t2p1 || _member.id === court.t2p2) return 2
  return null
}

// ── Money ───────────────────────────────────────────────────────────────

/** Cents to a readable dollar amount. Whole dollars lose the ".00". */
function money(cents) {
  const n = Number(cents) / 100
  return '$' + (Number.isInteger(n)
    ? n.toLocaleString()
    : n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
}

/** Reads a dollar input as whole cents, or null if it isn't a usable amount. */
function centsFrom(id) {
  const raw = document.getElementById(id)?.value
  if (raw == null) return null
  const n = parseFloat(String(raw).replace(/[$,\s]/g, ''))
  if (!Number.isFinite(n) || n <= 0) return null
  return Math.round(n * 100)
}

function gcd(a, b) {
  while (b) { [a, b] = [b, a % b] }
  return a
}

/**
 * "2-1", "3-2", "even money" — the shape people actually say out loud.
 * Falls back to a decimal against 1 when the whole-number ratio would be
 * something nobody could read, like 47-13.
 */
function oddsLabel(riskCents, winCents) {
  if (!riskCents || !winCents) return ''
  if (riskCents === winCents) return 'even money'

  const g = gcd(riskCents, winCents)
  const a = winCents  / g           // what you win
  const b = riskCents / g           // what you risk
  if (a <= 20 && b <= 20) return `${a}-${b}`

  const trim = x => String(Number(x.toFixed(2)))
  return winCents > riskCents
    ? `${trim(winCents / riskCents)}-1`
    : `1-${trim(riskCents / winCents)}`
}

// ── Data ────────────────────────────────────────────────────────────────

async function fetchAll() {
  const today = todayISO()

  // Courts still to come, plus tonight's — which may already have a result.
  // The season titles ride along: fetchWagerAwards never throws and
  // returns empty on failure, so a title strip that cannot be built
  // costs the board nothing.
  const [courtsRes, membersRes, awards] = await Promise.all([
    supabase.from('scheduled_courts')
      .select('id, season, played_on, week_label, court_no, t1p1, t1p2, t2p1, t2p2, location, start_time, status')
      .gte('played_on', today)
      .neq('status', 'void')
      .order('played_on', { ascending: true })
      .order('court_no',  { ascending: true }),
    supabase.from('members').select('id, full_name'),
    fetchWagerAwards(CURRENT_SEASON)
  ])

  if (courtsRes.error)  throw courtsRes.error
  if (membersRes.error) throw membersRes.error

  _awards = awards

  _courts   = (courtsRes.data || []).filter(c => !CANCELED_NIGHTS.includes(c.played_on))
  _nameById = Object.fromEntries((membersRes.data || []).map(m => [m.id, m.full_name]))

  const courtIds = _courts.map(c => c.id)
  _offers   = []
  _fills    = []
  _counters = []
  _results  = {}
  if (courtIds.length === 0) return

  // The winner is derived from `matches` rather than stored, so it is read
  // the same way as everything else — see v_court_results in add-picks.sql.
  const [offersRes, resultsRes] = await Promise.all([
    supabase.from('wager_offers')
      .select('id, court_id, offered_by, side, risk_cents, win_cents, risk_open_cents, win_open_cents, status, created_at')
      .in('court_id', courtIds)
      .neq('status', 'void')
      // Pulled-back offers are left off the board entirely. cancel_offer
      // only leaves 'cancelled' when nothing was ever matched, so such a
      // row has no fills hanging off it and nobody owes anybody over it —
      // it is just noise between the picks that still stand. An offer
      // pulled back after a PART fill is marked 'filled', not 'cancelled',
      // so it stays: those matched picks are real and still settle.
      .neq('status', 'cancelled')
      .order('created_at', { ascending: true }),
    supabase.from('v_court_results')
      .select('court_id, winning_side')
      .in('court_id', courtIds)
  ])
  if (offersRes.error)  throw offersRes.error
  if (resultsRes.error) throw resultsRes.error

  _offers  = offersRes.data || []
  _results = Object.fromEntries((resultsRes.data || []).map(r => [r.court_id, r.winning_side]))

  const offerIds = _offers.map(o => o.id)
  if (offerIds.length === 0) return

  // Counters are only ever read as "what is still waiting on somebody",
  // so the resolved ones stay on the server. A board that has never had
  // the migration run answers 404 rather than erroring the whole page —
  // the rest of the picks still work without counters.
  const [fillsRes, countersRes] = await Promise.all([
    supabase.from('wager_fills')
      .select('id, offer_id, taker, poster_risk_cents, taker_risk_cents, created_at')
      .in('offer_id', offerIds)
      .order('created_at', { ascending: true }),
    supabase.from('wager_counters')
      .select('id, offer_id, countered_by, risk_cents, win_cents, status, created_at')
      .in('offer_id', offerIds)
      .eq('status', 'pending')
      .order('created_at', { ascending: true })
  ])
  if (fillsRes.error) throw fillsRes.error
  _fills = fillsRes.data || []
  _counters = countersRes.error ? [] : (countersRes.data || [])
}

// ── Render ──────────────────────────────────────────────────────────────

function renderSignedOutNote() {
  const el = document.getElementById('picks-note')
  if (!el) return
  el.innerHTML = _member ? '' : `<p class="picks-note">
    Anyone can read the board. <a href="login.html?next=picks.html">Sign in</a> to make a pick.</p>`
}

/**
 * THE BOOK, at the top of the page: every price still open, and then
 * every bet already struck.
 *
 * BOTH ARE GROUPED BY COURT, and the courts run in their own order, 1 to
 * 4. A member picks the MATCH first and the price second, so the court
 * is the heading and the prices sit under it. What it is not is one flat
 * list sorted by the size of the market -- that is a bookmaker's order,
 * and it had members hunting through five lines to find the two that
 * belonged to the court they cared about.
 *
 * The court cards below carry the posting panels and nothing else. They
 * must not also list prices: the same bet printed twice on one screen
 * reads as two bets, and two elements answering to take-amt-<key> is how
 * the wrong number gets read off the wrong input.
 */
function renderLive() {
  const el = document.getElementById('picks-live')
  if (!el) return
  // Nothing going is a state worth saying out loud. An empty space under
  // the titles reads as the page having failed to load, and the money
  // from the night just gone still has to change hands — so when the
  // board has nothing live on it, it points at Settle Up instead.
  const live = renderOpenBoard() + renderAcceptedBoard()
  el.innerHTML = renderJump() + renderTitles() + (live || renderSettled())
}

/** A court with a score in. Its bets are decided and the board is done
 *  with them; what is owed is Settle Up's business from here. */
function isResolved(court) {
  return _results[court.id] != null
}

/**
 * Shown only when nothing is open and nothing is still riding, and only
 * when the night that just went has bets behind it — with no action at
 * all there is nothing to settle and the pointer would be noise.
 */
function renderSettled() {
  const byOffer = Object.fromEntries(_offers.map(o => [o.id, o]))
  const done = _fills
    .map(f => byOffer[f.offer_id])
    .map(o => o && _courts.find(c => c.id === o.court_id))
    .filter(c => c && isResolved(c))

  if (!done.length) return ''

  const night = done.map(c => c.played_on).sort().pop()

  return `
    <section class="picks-settled">
      <h2 class="picks-settled-title">${escapeHtml(prettyDate(night))} is in the books</h2>
      <p class="picks-settled-sub">${done.length} wager${done.length === 1 ? '' : 's'}
        decided. Nothing open until the next courts go up.</p>
      <a class="picks-settled-cta" href="settle.html">See who owes what &rarr;</a>
    </section>`
}

/**
 * The three season titles, in one line directly under Place your bets
 * and above the boards, linking to the full tables on the standings
 * page. Up there it is read on the way to the money rather than after
 * it, which is the point of having titles at all.
 *
 * Deliberately quiet: it is the one thing up here that is not an action,
 * and the lit boxes below it already have the eye. It is also always drawn,
 * even with every title vacant — "Up for grabs" on all three is the most
 * encouraging state this strip can be in, and hiding it then would hide
 * it exactly when it has the most work to do.
 */
function renderTitles() {
  const rows = wagerRows(_awards, _nameById)
  const { king, action, maker } = wagerBoards(rows)

  const item = (icon, label, board, fmt) => {
    const held = board.leaders.length > 0
    return `<span class="title-strip-item">
      <span class="title-strip-icon" aria-hidden="true">${icon}</span>
      <span class="title-strip-label">${label}</span>
      <span class="title-strip-who${held ? '' : ' title-strip-open'}">${
        held ? board.leaders.map(r => escapeHtml(r.name)).join(' & ') : 'Up for grabs'}</span>
      ${held ? `<span class="title-strip-stat">${fmt(board.leaders)}</span>` : ''}
    </span>`
  }

  return `<a class="title-strip" href="standings.html#wagers">
    ${item('\u{1F451}', 'Wager King',   king,   ls => '+' + money(ls[0].won))}
    ${item('\u{1F3B2}', 'Most Action',  action, ls => money(ls[0].action) + ' matched')}
    ${item('\u{1F4E3}', 'Market Maker', maker,  ls => ls.length === 1
      ? money(ls[0].made) + ' of action'
      // Tied holders share a count but not the money behind it.
      : `${ls[0].offers} market${ls[0].offers === 1 ? '' : 's'} each`)}
    <span class="title-strip-go">Season titles &rarr;</span>
  </a>`
}

/** Courts still taking prices, soonest first. */
function openCourts() {
  return _courts.filter(c => !isClosed(c))
}

/**
 * The heading over one court's group on the board. More than one Monday
 * on the board at once makes "Court 2" ambiguous, so the date joins it.
 * With a single night it would be noise on every group.
 */
function courtLabel(court) {
  const nights = new Set(_courts.map(c => c.played_on))
  const where  = `Court ${court.court_no}`
  return nights.size > 1
    ? `${escapeHtml(prettyDate(court.played_on))} &middot; ${where}`
    : where
}


/** Down to the first court you can actually post on. */
function renderJump() {
  if (!_member) return ''
  const first = openCourts()[0]
  if (!first) return ''

  return `<a class="picks-jump" href="#court-${escapeHtml(first.id)}">
    <span class="picks-jump-dot" aria-hidden="true"></span>
    Place your bets
    <span class="picks-jump-arrow" aria-hidden="true">&darr;</span>
  </a>`
}

/**
 * The counters hanging off one offer.
 *
 * Three audiences and three different things to show:
 *   - the poster sees every pending answer, with Accept and Decline
 *   - a counterer sees their own, and can take it back
 *   - everyone else sees nothing; an answer is between two people
 *
 * A counter's numbers are the COUNTERER's end, which is also the end the
 * reader of this line cares about in both cases: the poster needs to
 * know what he is being asked to lay, so his own side is spelled out too.
 */
function renderThread(offer, court, mine, mineCounter, pending) {
  if (!_member) return ''

  if (mine) {
    if (!pending.length) return ''
    return `<div class="live-thread">
      <p class="live-thread-head">${pending.length}
        ${pending.length === 1 ? 'counter' : 'counters'} waiting on you</p>
      ${pending.map(c => `
        <div class="live-thread-row">
          <span class="live-thread-who">${escapeHtml(name(c.countered_by))}</span>
          <span class="live-thread-terms">wants ${money(c.risk_cents)} to win ${money(c.win_cents)}</span>
          <span class="live-thread-mine">you'd risk ${money(c.win_cents)} to win ${money(c.risk_cents)}
            <span class="pick-odds">${escapeHtml(oddsLabel(c.win_cents, c.risk_cents))}</span>
          </span>
          <span class="live-thread-act">
            <button class="btn btn-sm btn-primary" data-accept="${c.id}">Accept</button>
            <button class="btn btn-sm btn-ghost" data-close-counter="${c.id}">Decline</button>
          </span>
        </div>`).join('')}
    </div>`
  }

  if (_counterOpen === offer.id) {
    // Their stake at even money. Countering is nearly always "I'll take
    // that bet, but not at those odds", and the mirroring makes a single
    // typed number mean exactly that.
    const start = (offer.win_open_cents / 100).toFixed(2).replace(/\.00$/, '')
    return `<div class="live-thread live-thread-form">
      <p class="live-thread-head">Your price to ${escapeHtml(name(offer.offered_by))}</p>
      <div class="live-counter-row">
        <label class="sr-only" for="ctr-risk-${offer.id}">You risk</label>
        <span class="live-counter-label">I risk $</span>
        <span class="pick-stepper">
          <button type="button" class="pick-step" data-step="down" data-target="ctr-risk-${offer.id}" tabindex="-1">&minus;</button>
          <input type="number" id="ctr-risk-${offer.id}" class="pick-amt" data-ctr="${offer.id}"
                 min="0" max="100" step="5" value="${start}" inputmode="decimal">
          <button type="button" class="pick-step" data-step="up" data-target="ctr-risk-${offer.id}" tabindex="-1">+</button>
        </span>
        <label class="sr-only" for="ctr-win-${offer.id}">You win</label>
        <span class="live-counter-label">to win $</span>
        <span class="pick-stepper">
          <button type="button" class="pick-step" data-step="down" data-target="ctr-win-${offer.id}" tabindex="-1">&minus;</button>
          <input type="number" id="ctr-win-${offer.id}" class="pick-amt" data-ctr="${offer.id}"
                 min="0" max="500" step="5" value="${start}" inputmode="decimal">
          <button type="button" class="pick-step" data-step="up" data-target="ctr-win-${offer.id}" tabindex="-1">+</button>
        </span>
      </div>
      <p class="live-counter-preview" id="ctr-preview-${offer.id}"></p>
      <span class="live-thread-act">
        <button class="btn btn-sm btn-primary" data-send-counter="${offer.id}">Send counter</button>
        <button class="btn btn-sm btn-ghost" data-cancel-counter="1">Never mind</button>
      </span>
    </div>`
  }

  if (mineCounter) {
    return `<div class="live-thread">
      <div class="live-thread-row">
        <span class="live-thread-who">Your counter</span>
        <span class="live-thread-terms">${money(mineCounter.risk_cents)} to win ${money(mineCounter.win_cents)}
          <span class="pick-odds">${escapeHtml(oddsLabel(mineCounter.risk_cents, mineCounter.win_cents))}</span>
        </span>
        <span class="live-thread-mine">waiting on ${escapeHtml(name(offer.offered_by))}</span>
        <span class="live-thread-act">
          <button class="btn btn-sm btn-ghost" data-close-counter="${mineCounter.id}">Take it back</button>
        </span>
      </div>
    </div>`
  }

  return ''
}

/**
 * Open prices.
 *
 * ONE LINE PER MARKET, NOT ONE PER OFFER.
 *
 * Two men can put the same side up at the same price, and until now the
 * board printed that as two bets. It is not two bets — it is one bet with
 * twenty-five dollars behind it instead of fifteen, and whoever takes it
 * does not care whose dollars arrive first. So offers that agree on the
 * court, the side and the PRICE are drawn as a single line carrying the
 * whole of it, with the makers listed underneath in the order they put it
 * up. That list is the depth: how much is really there, and who is good
 * for it.
 *
 * Price, not amount, is what makes two offers the same. $15 to win $15
 * and $10 to win $10 are both even money, so they stack; $10 to win $20
 * is a different market and keeps its own line. The key is the price in
 * lowest terms, which is why a 2-1 posted as $5/$10 and a 2-1 posted as
 * $20/$40 land together.
 *
 * Taking one hits the makers in turn, first man up first — see onTake.
 *
 * Uncapped on purpose: this is the ONLY place a bet can be taken, so a
 * cap would hide money that is genuinely going.
 *
 * ONE PASS, ONE PLACE. Building is separate from drawing because the
 * board needs the levels keyed by COURT -- a member picks the match
 * first and the price second -- while _levels stays keyed by price, which
 * is what the Take and Pull back handlers look a level up by.
 *
 * The thing that must not come back is the same bet printed twice on one
 * screen: it reads as two bets, and two inputs answering to
 * take-amt-<key> is how the wrong number gets read off the wrong box.
 * Each level is built once here and drawn once, in its court's group.
 */
function buildLevels() {
  const live = _offers
    .filter(o => o.status === 'open' && o.win_open_cents > 0)
    .map(o => ({ offer: o, court: _courts.find(c => c.id === o.court_id) }))
    .filter(x => x.court && !isClosed(x.court))

  // _offers comes back oldest first and nothing above reorders it, so the
  // offers inside a level are already in the order they were posted —
  // which is the order they get hit in. Keep it that way.
  _levels = {}
  const keys = []
  for (const { offer, court } of live) {
    const g   = gcd(offer.risk_cents, offer.win_cents)
    const key = `${offer.court_id}-${offer.side}-${offer.risk_cents / g}x${offer.win_cents / g}`
    if (!_levels[key]) {
      _levels[key] = { key, court, side: offer.side, offers: [] }
      keys.push(key)
    }
    _levels[key].offers.push(offer)
  }

  const levels = keys.map(k => _levels[k])
  for (const lv of levels) {
    // Every figure on this card is the TAKER's: his risk is the open half
    // of what the makers stand to win, and the other way about. Summed
    // across the level, so the headline is what is actually available.
    lv.risk = lv.offers.reduce((n, o) => n + o.win_open_cents,  0)
    lv.win  = lv.offers.reduce((n, o) => n + o.risk_open_cents, 0)

    // Your own money is in the line but is not yours to take.
    lv.mine     = _member ? lv.offers.filter(o => o.offered_by === _member.id) : []
    lv.takeable = _member ? lv.offers.filter(o => o.offered_by !== _member.id) : lv.offers.slice()
    lv.takeRisk = lv.takeable.reduce((n, o) => n + o.win_open_cents,  0)
    lv.takeWin  = lv.takeable.reduce((n, o) => n + o.risk_open_cents, 0)
  }
  // Biggest market first, but only against the others on its own court.
  const byCourt = {}
  for (const lv of levels.sort((a, b) => b.risk - a.risk)) {
    (byCourt[lv.court.id] ||= []).push(lv)
  }
  return byCourt
}

/** One price level: what is on offer, who is behind it, and the controls. */
function renderLevel(lv) {
    const court      = lv.court
    const takingSide = lv.side === 1 ? 2 : 1
    const myTeam     = mySide(court)
    // Playing this court? You can only ever be on your own team.
    const blocked    = myTeam !== null && myTeam !== takingSide
    // Nobody else in it. Then it is not a market, it is your bet, and it
    // reads the way it always did: your side, your stake, your odds.
    const allMine    = lv.mine.length === lv.offers.length

    // One row per TURN IN THE QUEUE, not per offer and not per man. A
    // man who posted the same price twice running is one row with one
    // number: printing him twice is the very thing this board stopped
    // doing. But a man who posted, was followed by somebody else, and
    // then posted again is genuinely in the queue twice, and rolling
    // those together would move his second helping up in front of the
    // man who beat him to it — the card would then promise an order the
    // money does not actually go in.
    const depth = []
    for (const o of lv.offers) {
      const last = depth[depth.length - 1]
      if (last && last.id === o.offered_by) {
        last.risk += o.win_open_cents
        last.win  += o.risk_open_cents
      } else {
        depth.push({ id: o.offered_by, risk: o.win_open_cents, win: o.risk_open_cents })
      }
    }
    // Your money can be in two places in the queue, but there is only one
    // thing to do about it, so only the first of your rows carries the
    // button — it pulls back all of it.
    const firstMine = _member ? depth.findIndex(d => d.id === _member.id) : -1
    const makers    = new Set(lv.offers.map(o => o.offered_by)).size

    // Answers still waiting on somebody. The poster sees all of them;
    // everyone else sees only their own, because a counter is a private
    // negotiation between two people even on a public board.
    // A counter is with a MAN, not with a market, so it goes to whoever
    // is at the front of the queue — the one your money would reach.
    const front       = lv.takeable[0]
    const mineCounter = _member && front &&
      _counters.find(c => c.offer_id === front.id && c.countered_by === _member.id)

    const dflt = (lv.takeRisk / 100).toFixed(2).replace(/\.00$/, '')

    let action = ''
    if (allMine) {
      // No "yours" note beside the button any more -- the tag at the top
      // of the card and the card's own colour both say so already, and
      // three sayings of one fact is two too many.
      action = `<span class="live-bet-act">
        <button class="btn btn-sm btn-secondary" data-cancel-level="${lv.key}">Pull back</button>
      </span>`
    } else if (blocked) {
      action = `<span class="live-bet-note">You're on the other side</span>`
    } else if (_member && lv.takeRisk > 0) {
      action = `<span class="live-bet-act">
        <label class="sr-only" for="take-amt-${lv.key}">Amount to risk</label>
        <span class="live-bet-dollar">$</span>
        <span class="pick-stepper">
          <button type="button" class="pick-step" data-step="down" data-target="take-amt-${lv.key}"
                  aria-label="Risk less" tabindex="-1">&minus;</button>
          <input type="number" id="take-amt-${lv.key}" class="pick-amt"
                 min="0" step="5" max="${dflt}" value="${dflt}" inputmode="decimal">
          <button type="button" class="pick-step" data-step="up" data-target="take-amt-${lv.key}"
                  aria-label="Risk more" tabindex="-1">+</button>
        </span>
        <button class="btn btn-sm btn-primary" data-take="${lv.key}">Take it</button>
        ${mineCounter || !front ? '' :
          `<button class="btn btn-sm btn-ghost" data-counter="${front.id}">Counter</button>`}
      </span>`
    }

    // Naming one team was ambiguous: "Luecke & Jonson" next to a price
    // reads as easily as the side being bet ON as the side being bet
    // AGAINST. Both ends, labelled, leaves nothing to infer.
    const yours    = sideNames(court, allMine ? lv.side : takingSide)
    const theirs   = sideNames(court, allMine ? takingSide : lv.side)
    const showRisk = allMine ? lv.win  : lv.risk
    const showWin  = allMine ? lv.risk : lv.win

    // With one maker his name rides on the court line, where it has always
    // been. With more than one there is a queue, and a queue needs to be
    // drawn: how much is behind the price and in what order it gets hit.
    const stack = depth.length < 2 ? '' : `
      <span class="live-bet-depth">
        <span class="live-bet-depth-head">${makers} makers &middot; first in, first out</span>
        ${depth.map((d, i) => {
          const me = _member && d.id === _member.id
          // Every amount in this column is a TAKER's, so that the column
          // adds up to the price above it. On your own row that is the
          // wrong way round -- at 2-1 the man who laid $10 would read
          // "$20" against his own name -- so your end is written out
          // underneath, which is the figure you want before pulling back
          // anyway.
          return `<span class="live-bet-depth-row${me ? ' live-bet-depth-mine' : ''}">
            <span class="live-bet-depth-who">${me ? 'You' : escapeHtml(name(d.id))}
              ${me ? `<span class="live-bet-depth-yours">yours: ${
                money(d.win)} to win ${money(d.risk)}</span>` : ''}
            </span>
            <span class="live-bet-depth-amt">${money(d.risk)}</span>
            ${i === firstMine ? `<button class="btn btn-sm btn-secondary"
                       data-cancel-level="${lv.key}">Pull back</button>` : ''}
          </span>`
        }).join('')}
      </span>`

    // WHAT THE BET IS, NOT WHAT TO DO ABOUT IT. The line used to open
    // "You take Ridder & Walsh" / "You're on Adams & Moyers", which put
    // the reader in the bet before he had decided anything and read
    // differently depending on who was looking. "Ridder & Walsh to win"
    // is the same fact for everybody. Which end is yours is carried by
    // the tag and the card's colour instead.
    return `<li class="live-bet">
      <div class="live-bet-card${allMine ? ' live-bet-mine' : ''}">
        <span class="live-bet-tag${allMine ? ' live-bet-tag-mine' : ''}">${
          allMine ? 'Your offer' : 'Open'}</span>
        <span class="live-bet-team">
          ${escapeHtml(yours)}<span class="live-bet-towin">to win</span>
        </span>
        <span class="live-bet-against">vs ${escapeHtml(theirs)}</span>
        <span class="live-bet-price">${money(showRisk)} to win ${money(showWin)}</span>
        <span class="pick-odds">${escapeHtml(oddsLabel(showRisk, showWin))}</span>
        ${depth.length === 1 && !allMine
          ? `<span class="live-bet-from">from ${escapeHtml(name(depth[0].id))}</span>`
          : ''}
        ${stack}
        ${action}
        ${lv.offers.map(o => renderThread(
            o, court,
            !!(_member && o.offered_by === _member.id),
            _member && _counters.find(c => c.offer_id === o.id && c.countered_by === _member.id),
            _counters.filter(c => c.offer_id === o.id)
          )).join('')}
      </div>
    </li>`
}

/**
 * Everything still open, one group a court.
 *
 * Walks _courts rather than the levels, so the groups come out in court
 * order — _courts is already sorted by night and then court number, and
 * that is the order the night itself runs in. Inside a group the biggest
 * market is still first; buildLevels sorted them that way.
 *
 * A court nobody has posted on gets no group at all. An empty band
 * under a court number says less than the court's absence does, and on a
 * quiet night it would be four of them.
 */
function renderOpenBoard() {
  const groups = _courts
    .map(court => ({ court, levels: _levelsByCourt[court.id] || [] }))
    .filter(g => g.levels.length)

  // A box of chasing lights around the words "nothing available" is
  // worse than no box.
  if (!groups.length) return ''

  const lines = groups.reduce((n, g) => n + g.levels.length, 0)

  const body = groups.map(({ court, levels }) => `
    <div class="live-board-group">
      <h3 class="live-board-group-title">
        ${courtLabel(court)}
        <span class="live-board-group-match">${escapeHtml(sideNames(court, 1))}
          vs ${escapeHtml(sideNames(court, 2))}</span>
      </h3>
      <ul class="live-board-list">${levels.map(renderLevel).join('')}</ul>
    </div>`).join('')

  return `
    <section class="live-board">
      <div class="live-board-inner">
        <h2 class="live-board-title">
          <span class="live-board-dot" aria-hidden="true"></span>
          Up for grabs
          <span class="live-board-count">${lines} going</span>
        </h2>
        ${body}
      </div>
    </section>`
}

/**
 * The bets already struck on one court, as rows of two men facing each
 * other.
 *
 * ONE ROW PER PAIR OF MEN, not per fill. Taking a bit more of the same
 * man's price writes a second fill, and that printed as a second row --
 * "Grills to win $8" above "Grills to win $4" against the same Adams,
 * which is one bet shown as two. They are added instead. Different
 * prices add fine: a row says what that man collects if his side wins,
 * and $8 of it at 4-5 and $4 at even money is still $12 off the same
 * man.
 *
 * The key is ordered by SIDE, so two men who also have a bet the other
 * way round on the same court keep their own row. Those are opposed
 * positions and adding them would cancel out real money.
 *
 * ONE FIGURE A MAN, NOT TWO. What you risk IS what the man across from
 * you is playing to win, so each man carries only what he collects and
 * his stake is read off the other column.
 */
function acceptedPairs(court) {
  if (isResolved(court)) return []
  const byOffer = Object.fromEntries(_offers.map(o => [o.id, o]))
  const inCourt = _fills
    .map(f => {
      const offer = byOffer[f.offer_id]
      return offer && offer.court_id === court.id ? { fill: f, offer } : null
    })
    .filter(Boolean)
  if (!inCourt.length) return []

    const bets = []
  const pairs = new Map()
  for (const { fill, offer } of inCourt) {
    const poster = { id: offer.offered_by, side: offer.side,     win: fill.taker_risk_cents }
    const taker  = { id: fill.taker,       side: 3 - offer.side, win: fill.poster_risk_cents }
    const [left, right] = poster.side === 1 ? [poster, taker] : [taker, poster]

    const key = `${left.id}|${right.id}`
    const at  = pairs.get(key)
    if (at) {
      at[0].win += left.win
      at[1].win += right.win
    } else {
      // _fills comes back oldest first, so a pair sits where their
      // first bet together put them.
      const row = [{ id: left.id, win: left.win }, { id: right.id, win: right.win }]
      pairs.set(key, row)
      bets.push(row)
    }
  }
  return bets
}

/** One court's struck bets as a facing grid: its two teams named once,
 *  and under them a row for each pair of men. */
function h2hGrid(court, bets) {
  const man = (m, sep) => `<span class="h2h-man${sep}${
    _member && m.id === _member.id ? ' h2h-mine' : ''}">
    <span class="h2h-who">${escapeHtml(name(m.id))}</span>
    <span class="h2h-win">to win ${money(m.win)}</span>
  </span>`

  // What a whole side collects between them. Only worth a line where
  // more than one man is on it — above a single row it just repeats
  // that row. Kept short: "between them" wrapped onto two lines in
  // half the width of a phone, which cost more height than the figure
  // was worth.
  const totals = [0, 1].map(i => bets.reduce((n, b) => n + b[i].win, 0))
  const foot = bets.length < 2 ? '' : `
    <span class="h2h-tot">${money(totals[0])} in all</span>
    <span class="h2h-rule" aria-hidden="true"></span>
    <span class="h2h-tot">${money(totals[1])} in all</span>`

  return `<div class="h2h">
    <span class="h2h-team">${escapeHtml(sideNames(court, 1))}</span>
    <span class="h2h-vs">vs</span>
    <span class="h2h-team">${escapeHtml(sideNames(court, 2))}</span>
    ${bets.map(([left, right], i) => {
      // A rule between bets, but not above the first one — the team
      // names are already its lid.
      const sep = i === 0 ? '' : ' h2h-sep'
      return `${man(left, sep)}
        <span class="h2h-rule" aria-hidden="true"></span>
        ${man(right, sep)}`
    }).join('')}
    ${foot}
  </div>`
}

/**
 * Bets already struck, under the open board and in their own livery.
 * Navy where the open board is charcoal and the posting panels are
 * green: lit boxes on one page only work if no two are the same colour.
 *
 * Grouped by court the same way, walking _courts, so the two halves of
 * the book read in the same order. acceptedPairs drops a court whose
 * score is in — its bets are decided and Settle Up has them from there.
 */
function renderAcceptedBoard() {
  const groups = _courts
    .map(court => ({ court, bets: acceptedPairs(court) }))
    .filter(g => g.bets.length)

  if (!groups.length) return ''

  // What the headline counts. It has to be the lines the reader can see,
  // not the fills behind them: two bites of the same man on one court are
  // drawn as one line, so counting fills made the board say three above
  // two rows.
  const lines = groups.reduce((n, g) => n + g.bets.length, 0)

  const body = groups.map(({ court, bets }) => `
    <div class="live-board-group">
      <h3 class="live-board-group-title">${courtLabel(court)}</h3>
      ${h2hGrid(court, bets)}
    </div>`).join('')

  return `
    <section class="live-board live-board-taken">
      <div class="live-board-inner">
        <h2 class="live-board-title">
          <span class="live-board-dot" aria-hidden="true"></span>
          Accepted wagers!
          <span class="live-board-count">${lines} on the line</span>
        </h2>
        ${body}
      </div>
    </section>`
}

/**
 * One "I risk $ [-] 5 [+]" control.
 *
 * The buttons exist because the native spinner is two 7px arrows stacked
 * in the corner of the box -- findable if you know it is there, invisible
 * otherwise, and impossible on a phone. These say what they do. The
 * native spinner is hidden in CSS so there is only one way to step.
 *
 * The number sits between them and is centred: with the buttons either
 * side, a left-aligned figure drifts away from the control that changes
 * it.
 */
function amountField(id, courtId, text, srLabel, max) {
  return `<div class="pick-field">
    <span class="pick-field-name">${escapeHtml(text)}</span>
    <span class="pick-dollar">$</span>
    <label class="sr-only" for="${id}">${escapeHtml(srLabel)}</label>
    <span class="pick-stepper">
      <button type="button" class="pick-step" data-step="down" data-target="${id}"
              aria-label="${escapeHtml(srLabel)}: less" tabindex="-1">&minus;</button>
      <input type="number" id="${id}" class="pick-amt" data-preview="${courtId}"
             min="0" max="${max}" step="5" value="5" inputmode="decimal">
      <button type="button" class="pick-step" data-step="up" data-target="${id}"
              aria-label="${escapeHtml(srLabel)}: more" tabindex="-1">+</button>
    </span>
  </div>`
}

/**
 * The form for putting a side up. Two amounts rather than an odds box:
 *
 * The boxes open at $5 and the arrows move in fives, because nobody
 * posts $5.01. Any amount can still be typed -- the arrows are a
 * convenience, not a constraint, and the real limits ($1-$100 to risk,
 * $1-$500 to win, inside 10-1) are check constraints in add-picks.sql.
 *
 * min is 0, not 1, because min doubles as the stepping base: min="1"
 * would make the arrows run 1, 6, 11. Zero keeps them on clean fives
 * and still stops the down arrow going negative.
 *
 * "risk 5 to win 10" is how the price gets said out loud, and it cannot be
 * read the wrong way round the way a bare "2-1" can.
 */
function renderOfferForm(court, myTeam) {
  const sides = [1, 2].filter(side => myTeam === null || myTeam === side)

  return `<div class="pick-new">
    <div class="pick-new-inner">
      <div class="pick-new-row">
        <span class="pick-new-label">
          <span class="pick-new-dot" aria-hidden="true"></span>
          Place your bets!
        </span>
        ${amountField(`post-risk-${court.id}`, court.id, 'I risk', 'Amount to risk', 100)}
        ${amountField(`post-win-${court.id}`,  court.id, 'to win', 'Amount to win',  500)}
        <span class="pick-new-on">on</span>
        ${sides.map(side => `
          <button class="btn btn-sm btn-outline" data-post="${court.id}" data-side="${side}">
            ${escapeHtml(sideNames(court, side))}
          </button>`).join('')}
      </div>
      <p class="pick-preview" id="post-preview-${court.id}"></p>
      <p class="pick-counter-note" id="counter-note-${court.id}" hidden></p>
      <p class="pick-posted" id="posted-${court.id}" hidden></p>
      ${myTeam !== null
        ? `<p class="pick-new-note">You're playing &mdash; you can only back your own team.</p>`
        : ''}
    </div>
  </div>`
}

/** Spells out both ends of the price being typed, so nobody has to guess. */
function updatePreview(courtId) {
  const el = document.getElementById(`post-preview-${courtId}`)
  if (!el) return

  const risk = centsFrom(`post-risk-${courtId}`)
  const win  = centsFrom(`post-win-${courtId}`)
  if (!risk || !win) { el.textContent = ''; return }

  const odds = oddsLabel(risk, win)
  el.textContent =
    `${odds === 'even money' ? 'Even money' : odds} — win ${money(win)} or pay ${money(risk)}.` +
    ` They risk ${money(win)} to win ${money(risk)}.`
}

/**
 * A court card is now only two things: who is playing, and the panel
 * where you put a price up. The prices themselves — open and accepted
 * alike — live in the board at the top of the page. They used to be in
 * both places, and the same bet printed twice on one screen reads as
 * two bets.
 */
function renderCourt(court) {
  const closed  = isClosed(court)
  const myTeam  = mySide(court)
  const won     = _results[court.id] ?? null

  // Dim the side that lost rather than only crowning the winner, so a
  // finished court reads at a glance without anybody doing the names.
  const teams = [1, 2].map(side => {
    const outcome = won === null ? '' : (won === side ? ' pick-team-won' : ' pick-team-lost')
    return `<span class="pick-team${outcome}">${escapeHtml(sideNames(court, side))}</span>`
  }).join('<span class="pick-vs">vs</span>')

  // Nothing is printed about closing time, because there is none: a court
  // is open until its score is in. "final" and "closed" are states, not
  // deadlines.
  let state
  if (won !== null) {
    // Not "X won": the winning name is marked and the loser is dimmed,
    // so saying it here would be a third printing of the same fact.
    state = ' &middot; <strong>final</strong>'
  } else if (closed) {
    state = ' &middot; <strong>closed</strong>'
  } else {
    state = ''
  }

  return `
    <article class="pick-court${closed ? ' pick-court-closed' : ''}"
             id="court-${escapeHtml(court.id)}">
      <header class="pick-court-head">
        <h3>Court ${court.court_no}</h3>
        <span class="pick-court-meta">
          ${escapeHtml(court.start_time || '')}${court.location ? ' &middot; ' + escapeHtml(court.location) : ''}${state}
        </span>
      </header>
      <p class="pick-court-teams">${teams}</p>
      ${(!closed && _member) ? renderOfferForm(court, myTeam) : ''}
    </article>`
}

/**
 * "Week 6 · Monday, November 16" — unless the label IS the date, which is
 * what the scheduler actually writes ("Monday, November 16, 2026"). Adding
 * the date beside that one printed it twice and read as a bug, which is
 * how it was found: on the live board, with the first real week on it.
 */
function nightHeading(night) {
  const label  = String(night.week_label || '').trim()
  const pretty = prettyDate(night.played_on)
  const key    = t => t.toLowerCase().replace(/[^a-z0-9]+/g, '')

  if (!label)                      return escapeHtml(pretty)
  if (key(label).includes(key(pretty))) return escapeHtml(label)

  return escapeHtml(label) +
    `<span class="pick-night-date">${escapeHtml(pretty)}</span>`
}

function render() {
  renderSignedOutNote()
  // Before renderLive: the board is drawn out of this, and it also
  // decides whether anything is going at all or the page should point at
  // Settle Up instead.
  _levelsByCourt = buildLevels()
  renderLive()

  if (!_courts.length) {
    _container.innerHTML = `
      <div class="empty-state">
        <p>No courts on the board yet.</p>
        <p class="pick-empty">Picks open as soon as the pairings for the next Monday are posted.</p>
      </div>`
    return
  }

  // Group by night. Usually one, but a schedule posted two weeks out works.
  const nights = []
  for (const court of _courts) {
    let night = nights.find(n => n.played_on === court.played_on)
    if (!night) {
      night = { played_on: court.played_on, week_label: court.week_label, courts: [] }
      nights.push(night)
    }
    night.courts.push(court)
  }

  _container.innerHTML = nights.map(night => `
    <section class="pick-night">
      <h2 class="pick-night-title">${nightHeading(night)}</h2>
      ${night.courts.map(renderCourt).join('')}
    </section>`).join('')

  for (const court of _courts) updatePreview(court.id)
}

// ── Actions ─────────────────────────────────────────────────────────────

async function refresh() {
  await fetchAll()
  render()
}

/**
 * Answer someone's price with your own.
 *
 * Opening the form is a render, not a DOM edit: every other thing on this
 * page redraws from state, and a form poked into the card by hand would
 * vanish the next time anything refreshed.
 */
function onCounter(offerId) {
  _counterOpen = offerId
  render()
  const box = document.getElementById(`ctr-risk-${offerId}`)
  if (box) { box.focus(); box.select() }
  updateCounterPreview(offerId)
}

/** Spells out both ends of the price being proposed. */
function updateCounterPreview(offerId) {
  const el = document.getElementById(`ctr-preview-${offerId}`)
  if (!el) return
  const risk = centsFrom(`ctr-risk-${offerId}`)
  const win  = centsFrom(`ctr-win-${offerId}`)
  if (!risk || !win) { el.textContent = ''; return }
  const odds = oddsLabel(risk, win)
  el.textContent =
    `${odds === 'even money' ? 'Even money' : odds} — you win ${money(win)} or pay ${money(risk)}.` +
    ` They risk ${money(win)} to win ${money(risk)}.`
}

function notifyWager(kind, extra) {
  supabase.functions.invoke('send-push', {
    body: { kind, ...extra }
  }).catch(() => {})
}

async function onSendCounter(offerId) {
  const risk = centsFrom(`ctr-risk-${offerId}`)
  const win  = centsFrom(`ctr-win-${offerId}`)
  if (!risk) return flash('Put in what you want to risk.')
  if (!win)  return flash('Put in what you want to win.')

  const { data: counterId, error } = await supabase.rpc('counter_offer', {
    p_offer_id:   offerId,
    p_risk_cents: risk,
    p_win_cents:  win
  })
  if (error) return flash(error.message)

  if (counterId) notifyWager('wager_counter', { counter_id: counterId })
  _counterOpen = null
  flash(`Counter sent — ${money(risk)} to win ${money(win)}. It is on them now.`, 'success')
  await refresh()
}

async function onAcceptCounter(counterId) {
  const { error } = await supabase.rpc('accept_counter', { p_counter_id: counterId })
  if (error) return flash(error.message)
  notifyWager('wager_counter_accepted', { counter_id: counterId })
  flash('Done — that one is matched.', 'success')
  await refresh()
}

async function onCloseCounter(counterId) {
  const { data, error } = await supabase.rpc('close_counter', { p_counter_id: counterId })
  if (error) return flash(error.message)
  flash(data === 'withdrawn' ? 'Counter taken back.' : 'Counter declined.', 'success')
  await refresh()
}

/** Shows a short message above the board and clears it after a moment. */
function flash(message, kind = 'error') {
  const el = document.getElementById('picks-flash')
  if (!el) return
  el.className   = `alert alert-${kind}`
  el.textContent = message
  el.hidden      = false
  window.clearTimeout(flash._t)
  flash._t = window.setTimeout(() => { el.hidden = true }, 7000)
}

/**
 * Confirmation where the eye already is.
 *
 * flash() writes to #picks-flash at the very top of the page. Posting
 * happens at a court card, which on a three-court night is a screen or
 * two below it -- so the confirmation appeared somewhere nobody was
 * looking and the click read as having done nothing.
 *
 * Called after refresh(), never before: the re-render replaces the whole
 * court card, and a message written first goes with it.
 */
function postedFlash(courtId, message) {
  const el = document.getElementById(`posted-${courtId}`)
  if (!el) return
  el.textContent = message
  el.hidden = false
  // Restart the animation on a second post to the same court, which it
  // would otherwise skip entirely.
  el.classList.remove('is-in')
  void el.offsetWidth
  el.classList.add('is-in')
  window.clearTimeout(postedFlash._t)
  postedFlash._t = window.setTimeout(() => { el.hidden = true }, 9000)
}

async function onPost(courtId, side) {
  const risk = centsFrom(`post-risk-${courtId}`)
  const win  = centsFrom(`post-win-${courtId}`)
  if (!risk) return flash('Put in what you want to risk.')
  if (!win)  return flash('Put in what you want to win.')

  const { data: offerId, error } = await supabase.rpc('post_offer', {
    p_court_id:   courtId,
    p_side:       side,
    p_risk_cents: risk,
    p_win_cents:  win
  })
  if (error) return flash(error.message)

  if (offerId) notifyWager('wager_new', { offer_id: offerId })

  const said = risk === win
    ? `Up at even money — ${money(risk)}. Somebody has to take it now.`
    : `Up at ${oddsLabel(risk, win)} — you risk ${money(risk)} to win ${money(win)}.`

  flash(said, 'success')
  await refresh()
  // After the re-render, so it survives it.
  postedFlash(courtId, `Bet posted! ${said}`)
}

/**
 * Take a market — not an offer.
 *
 * The line on the board is one price with several men behind it, so one
 * tap can be several bets. They get hit in the order they were posted:
 * the man who made the price first gets filled first, and only what he
 * cannot cover rolls to the next. That is the whole reason the queue is
 * drawn on the card — it has to be the order the money actually goes in.
 *
 * One take_offer call per maker, each its own locked transaction, rather
 * than one call that walks the book. Nothing is lost by that: a maker who
 * was emptied by somebody else a second ago just raises, and the ask
 * carries on down the queue to the next man. Which is exactly what should
 * happen — it is the price you came for, not the person.
 *
 * So an error only matters if NOTHING went on. If a dollar was matched,
 * the news is what was matched.
 */
async function onTake(key) {
  const level = _levels[key]
  if (!level) return flash('That price has gone.')

  const asked = centsFrom(`take-amt-${key}`)
  if (!asked) return flash('Put in what you want to risk.')

  let left   = asked
  let risked = 0
  let toWin  = 0
  let failed = null
  const hit  = []

  for (const offer of level.takeable) {
    // The floor take_offer itself enforces. Below it there is nothing to
    // ask for, and asking anyway only earns an exception.
    if (left < 100) break

    const { data, error } = await supabase.rpc('take_offer', {
      p_offer_id:   offer.id,
      p_risk_cents: left
    })
    if (error) { failed = error; continue }

    const r = Number(data?.taker_risk_cents ?? 0)
    if (r <= 0) continue
    risked += r
    toWin  += Number(data?.poster_risk_cents ?? 0)
    left   -= r
    hit.push(name(offer.offered_by))
    notifyWager('wager_taken', { offer_id: offer.id })
  }

  if (risked === 0) return flash(failed?.message || 'Nothing left on that price.')

  // Short of the ask for two different reasons, and they do not read the
  // same. Either the price ran out of men -- worth saying -- or there is
  // still money there and the last few cents of the ask were below the
  // dollar take_offer will deal in, which is not news.
  const ranOut = left >= 100

  // Against whom, in the order they were hit — and each man once, since
  // a maker with two offers at this price is still one bet to you.
  const who = [...new Set(hit)]
  const vs  = who.length === 1
    ? ` with ${who[0]}`
    : ` across ${who.slice(0, -1).join(', ')} and ${who[who.length - 1]}`

  // take_offer fills whatever is left rather than failing, and absorbs a
  // sub-dollar sliver rather than leaving it, so what went on can differ
  // from what was asked for in either direction. Say what happened.
  flash(risked === asked
    ? `You're on — risking ${money(risked)} to win ${money(toWin)}${vs}.`
    : ranOut
      ? `${money(risked)} was all that was there, so that's what you're on for — risking ${money(risked)} to win ${money(toWin)}${vs}.`
      : `You're on for ${money(risked)} — risking ${money(risked)} to win ${money(toWin)}${vs}.`, 'success')
  await refresh()
}

/**
 * Pull back your own money out of a price line. Your own, and only the
 * part nobody has taken — anything matched is a bet somebody else is
 * holding and stays live.
 *
 * A line can hold more than one of your offers (nothing stops a man
 * posting the same price twice), and they went up as one number, so they
 * come down as one too.
 */
async function onCancel(key) {
  const level = _levels[key]
  if (!level || !level.mine.length) return flash('Nothing of yours left there.')

  let back   = 0
  let failed = null
  for (const offer of level.mine) {
    const { data, error } = await supabase.rpc('cancel_offer', { p_offer_id: offer.id })
    if (error) { failed = error; continue }
    back += Number(data) || 0
  }

  if (back === 0 && failed) return flash(failed.message)

  flash(back > 0
    ? `Pulled back the ${money(back)} nobody had taken. Anything already matched stays live.`
    : 'Nothing left to pull back.', 'success')
  await refresh()
}

// ── Entry point ─────────────────────────────────────────────────────────

/**
 * Renders the board into `container`. `member` is the signed-in member or
 * null — the board is readable either way, which is the point: the guys who
 * aren't playing are half the action.
 */
export async function loadPicks(container, member) {
  _container = container
  _member    = member || null

  try {
    await fetchAll()
    render()
  } catch (err) {
    _container.innerHTML = connectionErrorHtml()
    return
  }

  // Prevents accidental double-taps on mobile from firing duplicate RPCs
  // while a post, take, cancel, or counter mutation is still in flight.
  let _busy = false
  async function runAction(btn, fn) {
    if (_busy) return
    _busy = true
    if (btn) btn.disabled = true
    try {
      await fn()
    } finally {
      _busy = false
      if (btn && btn.isConnected) btn.disabled = false
    }
  }

  // On the DOCUMENT, not on the container. The board is two separate
  // elements — the Take, Pull back and Counter buttons live in
  // #picks-live at the top of the page, the posting panels in
  // #picks-container below — and a listener bound to one of them
  // silently ignores every click in the other. Delegating from the
  // document covers both, survives every re-render without rebinding, and
  // does not have to be revisited the next time something moves between
  // the two elements, which is exactly what went wrong before.
  document.addEventListener('click', async event => {
    const step    = event.target.closest('[data-step]')
    const counter = event.target.closest('[data-counter]')
    const sendCtr = event.target.closest('[data-send-counter]')
    const killCtr = event.target.closest('[data-cancel-counter]')
    const accept  = event.target.closest('[data-accept]')
    const closeC  = event.target.closest('[data-close-counter]')
    const post   = event.target.closest('[data-post]')
    const take   = event.target.closest('[data-take]')
    const cancel = event.target.closest('[data-cancel-level]')

    if (step) {
      event.preventDefault()
      const box = document.getElementById(step.dataset.target)
      if (box) {
        // stepUp/stepDown already respect min, max and step, and snap an
        // off-step amount onto the grid rather than refusing to move: a
        // typed $7.50 steps up to $10. An empty box throws, which is the
        // one case worth guarding.
        try { step.dataset.step === 'up' ? box.stepUp() : box.stepDown() }
        catch (err) { box.value = '5' }
        // Dispatched, not called directly, so the mirroring and the
        // preview see it exactly as they would a keystroke.
        box.dispatchEvent(new Event('input', { bubbles: true }))
      }
    }
    if (counter) { event.preventDefault(); onCounter(counter.dataset.counter) }
    if (sendCtr) { event.preventDefault(); await runAction(sendCtr, () => onSendCounter(sendCtr.dataset.sendCounter)) }
    if (killCtr) { event.preventDefault(); _counterOpen = null; render() }
    if (accept)  { event.preventDefault(); await runAction(accept,  () => onAcceptCounter(accept.dataset.accept)) }
    if (closeC)  { event.preventDefault(); await runAction(closeC,  () => onCloseCounter(closeC.dataset.closeCounter)) }
    if (post)   { event.preventDefault(); await runAction(post,   () => onPost(post.dataset.post, Number(post.dataset.side))) }
    if (take)   { event.preventDefault(); await runAction(take,   () => onTake(take.dataset.take)) }
    if (cancel) { event.preventDefault(); await runAction(cancel, () => onCancel(cancel.dataset.cancelLevel)) }
  })

  document.addEventListener('input', event => {
    const field = event.target.closest('[data-preview]')
    if (!field) return
    const courtId = field.dataset.preview

    // "To win" follows "I risk" until the poster takes charge of it.
    // Most prices put up here are even money, so typing 10 into the risk
    // box and having to type 10 again next door was the common case
    // doing the most work. Touching the win box once stops it following
    // for good -- anything else would overwrite a price mid-thought.
    //
    // The flag lives on the element rather than in a variable because
    // the panel is rebuilt wholesale on every render; a fresh input is
    // a fresh intention, and its value has gone back to the default
    // anyway.
    if (field.id === `post-win-${courtId}`) {
      field.dataset.touched = '1'
    } else if (field.id === `post-risk-${courtId}`) {
      const win = document.getElementById(`post-win-${courtId}`)
      if (win && win.dataset.touched !== '1') win.value = field.value
    }

    updatePreview(courtId)
  })

  // The counter form is the same two boxes with the same habits.
  document.addEventListener('input', event => {
    const field = event.target.closest('[data-ctr]')
    if (!field) return
    const offerId = field.dataset.ctr

    if (field.id === `ctr-win-${offerId}`) {
      field.dataset.touched = '1'
    } else if (field.id === `ctr-risk-${offerId}`) {
      const win = document.getElementById(`ctr-win-${offerId}`)
      if (win && win.dataset.touched !== '1') win.value = field.value
    }

    updateCounterPreview(offerId)
  })
}
