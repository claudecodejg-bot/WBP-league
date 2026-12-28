// =============================================
//  Match Scheduler — pairing generation logic
// =============================================

import { supabase, fetchAllMatches } from './supabase-client.js?v=f799637d'
import { SEASON_START, CURRENT_SEASON, MIN_SEED_MATCHES } from './config.js?v=7a8a0411'
import { upcomingWeeks, toISODate } from './season-weeks.js?v=80c92ad0'
import { computeCurrentSeasonStats, isWinner } from './scoring.js?v=887a6963'

// ── Tuning ───────────────────────────────────
// These were chosen by replaying all 21 seasons of real match history and
// measuring the result; see the commit that introduced them. The numbers
// that matter: back-to-back opponent rematches fell from 141 to 57 across
// those seasons, and badly lopsided courts from 42 to 16.

const ITERATIONS    = 2000   // random starts to draw from
const LOCAL_STARTS  = 20     // how many of them get the swap search
const WANT_OPTIONS  = 3      // distinct schedules to offer the admin

// Variety. A meeting n weeks before the night being scheduled costs
// 1 + RECENCY_K/n, so one last week costs 4 and one six weeks ago 1.5.
// Every meeting still costs at least 1, which keeps total familiarity
// falling as before; the surcharge is what makes the algorithm reach for
// the OLDEST repeat when a repeat cannot be avoided. Flat counts, which is
// what this used before, cannot tell last Monday from October.
const RECENCY_K      = 3
const PARTNER_WEIGHT = 3
const OPP_WEIGHT     = 1.4

// Balance, as a soft constraint rather than a linear cost. The first
// BALANCE_FREE rating points of team difference are treated as noise --
// nobody can feel 0.3 of a point, and letting it be priced at all meant
// the old formula would buy a rematch with it. Past that the penalty is
// squared, so a genuinely lopsided court is expensive.
const BALANCE_FREE  = 0.4
const BALANCE_STEEP = 9

// ── Date helpers ────────────────────────────

function getMonday(date) {
  const d   = new Date(date)
  const day = d.getDay()
  const diff = d.getDate() - day + (day === 0 ? -6 : 1)
  d.setDate(diff)
  d.setHours(0, 0, 0, 0)
  return d
}

function toISO(date) {
  return toISODate(date)
}

// Whole weeks from an ISO date to the Monday being scheduled. Never less
// than 1, so a meeting earlier the same week is priced as a fresh one.
function weeksSince(weekStart, isoDate) {
  const gap = (getMonday(weekStart) - new Date(isoDate + 'T12:00:00')) / 604800000
  return Math.max(1, Math.round(gap))
}

export function formatWeekLabel(monday) {
  return monday.toLocaleDateString('en-US', { month: 'long', day: 'numeric' })
}

export function getUpcomingWeeks() {
  // Deliberately the same window the availability page collects for.
  // Offering a week nobody was asked about would just yield an empty
  // schedule, so both read from season-weeks.js.
  return upcomingWeeks()
}

// ── Data fetching ────────────────────────────

async function getAvailableMembers(weekStart) {
  const { data, error } = await supabase
    .from('availability')
    .select('member_id, members(full_name)')
    .eq('week_start', toISO(weekStart))
    .eq('is_available', true)

  if (error) throw new Error('Failed to fetch availability: ' + error.message)
  return (data || [])
    .map(r => ({ id: r.member_id, name: r.members?.full_name || '' }))
    .filter(m => m.name)
}

// Count how many matches each member played this season (keyed by member UUID)
/**
 * Everyone who could be added as a sub: guests, former members, and current
 * members who didn't mark themselves available. Grouped so the picker can
 * show the most likely candidates first.
 */
export async function getSubCandidates() {
  const [membersRes, seasonsRes] = await Promise.all([
    supabase.from('members').select('id, full_name, is_guest').order('full_name'),
    supabase.from('member_seasons').select('member_id').eq('season', CURRENT_SEASON)
  ])
  if (membersRes.error) throw new Error('Failed to load members: ' + membersRes.error.message)

  const current = new Set((seasonsRes.data || []).map(r => r.member_id))
  const groups = { 'Guests': [], 'Former Members': [], 'Members': [] }

  for (const m of membersRes.data || []) {
    if (m.full_name === 'Forfeit') continue
    if (m.is_guest) groups['Guests'].push(m)
    else if (current.has(m.id)) groups['Members'].push(m)
    else groups['Former Members'].push(m)
  }
  return groups
}

// ── Match history cache ──────────────────────
// All 800+ matches are fetched ONCE per page load and shared across the
// sub-ratings panel, the sit-out picker, outing counts, and pairing generation.
// Deduplicates concurrent in-flight requests too (e.g. when switching weeks).
let _matchesPromise = null
const MATCH_SELECT =
  'id, season, team1_player1, team1_player2, team2_player1, team2_player2,' +
  'team1_set1, team1_set2, team1_set3,' +
  'team2_set1, team2_set2, team2_set3,' +
  'played_on'

async function getCachedAllMatches() {
  if (!_matchesPromise) {
    _matchesPromise = fetchAllMatches({ select: MATCH_SELECT }).then(res => {
      if (res.error) {
        _matchesPromise = null   // allow retry on next attempt
        throw new Error('Failed to fetch match history: ' + res.error.message)
      }
      return res.data || []
    }).catch(err => {
      _matchesPromise = null
      throw err
    })
  }
  return _matchesPromise
}

async function getSeasonOutings(memberIds) {
  const allMatches = await getCachedAllMatches()
  const outings = {}
  memberIds.forEach(id => { outings[id] = 0 })

  for (const m of allMatches) {
    if (m.played_on < SEASON_START) continue
    for (const p of [m.team1_player1, m.team1_player2, m.team2_player1, m.team2_player2]) {
      if (Object.prototype.hasOwnProperty.call(outings, p)) outings[p]++
    }
  }
  return outings
}

// Fetch ALL match history + scores; build partner/opp matrices (UUID-keyed)
// and compute each playing player's season average.
/**
 * The number the scheduler balances on.
 *
 * An admin-set rating outranks a season average built on fewer than
 * MIN_SEED_MATCHES matches. A sub who has played once has an average
 * made of a single result — Song came out at 8.00 and Moyers at 4.23
 * off one night each — which says far less than a considered rating.
 * Once they have played enough for the average to mean something, their
 * actual results take over and the rating stops being consulted.
 */
function effectiveScore(stats, rating) {
  if (rating != null && stats.matchesPlayed < MIN_SEED_MATCHES) return rating
  return stats.seasonAvg ?? rating ?? null
}

async function buildHistoryAndScores(playerIds, subRatings = {}) {
  const allMatches = await getCachedAllMatches()

  const idSet         = new Set(playerIds)
  const partnerCount  = {}   // { id: { id: count } }      — for the admin display
  const oppCount      = {}   // { id: { id: count } }      — for the admin display
  const partnerDates  = {}   // { id: { id: [ISO, ...] } } — drives the pairing
  const oppDates      = {}   // { id: { id: [ISO, ...] } } — drives the pairing
  const partnerRecord = {}   // { id: { id: { wins, losses } } }
  const curMatches    = []
  const priorMatches  = []

  // Helpers
  const incMatrix = (matrix, a, b) => {
    if (!idSet.has(a) || !idSet.has(b)) return
    if (!matrix[a]) matrix[a] = {}
    if (!matrix[b]) matrix[b] = {}
    matrix[a][b] = (matrix[a][b] || 0) + 1
    matrix[b][a] = (matrix[b][a] || 0) + 1
  }

  // The same thing, but keeping WHEN rather than just how many. The counts
  // above are what the scheduler page prints; these are what the pairing
  // algorithm reads, because a repeat's age is now part of its cost.
  const addDate = (matrix, a, b, when) => {
    if (!idSet.has(a) || !idSet.has(b)) return
    if (!matrix[a]) matrix[a] = {}
    if (!matrix[b]) matrix[b] = {}
    ;(matrix[a][b] ||= []).push(when)
    ;(matrix[b][a] ||= []).push(when)
  }

  const incRecord = (matrix, a, b, won) => {
    if (!idSet.has(a) || !idSet.has(b)) return
    if (!matrix[a]) matrix[a] = {}
    if (!matrix[b]) matrix[b] = {}
    if (!matrix[a][b]) matrix[a][b] = { wins: 0, losses: 0 }
    if (!matrix[b][a]) matrix[b][a] = { wins: 0, losses: 0 }
    if (won) { matrix[a][b].wins++;  matrix[b][a].wins++  }
    else     { matrix[a][b].losses++; matrix[b][a].losses++ }
  }

  for (const m of (allMatches || [])) {
    const isCurrent = m.played_on >= SEASON_START
    if (isCurrent) curMatches.push(m)
    else           priorMatches.push(m)

    const t1    = [m.team1_player1, m.team1_player2]
    const t2    = [m.team2_player1, m.team2_player2]
    const t1Won = isWinner(
      m.team1_set1, m.team1_set2, m.team1_set3,
      m.team2_set1, m.team2_set2, m.team2_set3
    )

    // partnerCount / oppCount: current season only (drives the pairing algorithm)
    if (isCurrent) {
      incMatrix(partnerCount, t1[0], t1[1])
      incMatrix(partnerCount, t2[0], t2[1])
      for (const a of t1) for (const b of t2) incMatrix(oppCount, a, b)

      addDate(partnerDates, t1[0], t1[1], m.played_on)
      addDate(partnerDates, t2[0], t2[1], m.played_on)
      for (const a of t1) for (const b of t2) addDate(oppDates, a, b, m.played_on)
    }

    // partnerRecord: all-time history (drives the W/L display)
    incRecord(partnerRecord, t1[0], t1[1],  t1Won)
    incRecord(partnerRecord, t2[0], t2[1], !t1Won)
  }

  const scores = {}
  for (const id of playerIds) {
    const stats = computeCurrentSeasonStats(id, curMatches, priorMatches)
    scores[id]  = effectiveScore(stats, subRatings[id])
  }

  return { partnerCount, oppCount, partnerDates, oppDates, partnerRecord, scores }
}

// ── Pairing algorithm ────────────────────────

// How familiar a pair is, with recent meetings counted much more heavily.
// Every meeting adds at least 1, so playing someone five times still costs
// more than playing them once; the RECENCY_K/gap surcharge is what decides
// WHICH unavoidable repeat to pick, and it always picks the oldest.
function familiarity(dates, a, b, weekStart) {
  const when = (dates[a] && dates[a][b]) || []
  let total = 0
  for (const date of when) {
    total += 1 + RECENCY_K / weeksSince(weekStart, date)
  }
  return total
}

// Score one court — higher is better (more variety, fairer teams).
function scoreCourt([[a, b], [c, d]], ctx) {
  const { partnerDates, oppDates, scores, weekStart } = ctx
  let score = 0

  score -= familiarity(partnerDates, a, b, weekStart) * PARTNER_WEIGHT
  score -= familiarity(partnerDates, c, d, weekStart) * PARTNER_WEIGHT
  for (const x of [a, b]) {
    for (const y of [c, d]) {
      score -= familiarity(oppDates, x, y, weekStart) * OPP_WEIGHT
    }
  }

  // Imbalance below BALANCE_FREE is free; past it the cost is squared.
  const sa = scores[a] ?? 5, sb = scores[b] ?? 5
  const sc = scores[c] ?? 5, sd = scores[d] ?? 5
  const over = Math.max(0, Math.abs((sa + sb) - (sc + sd)) - BALANCE_FREE)
  score -= over * over * BALANCE_STEEP

  // There is deliberately no bonus for pairs with a good record together.
  // It used to be here, worth up to ±2, and it pulled against the whole
  // point of this function: it rewarded reuniting a winning partnership.
  // Replaying the seasons with it removed cost nothing on variety and
  // slightly IMPROVED balance, so it is gone.
  return score
}

const scoreCourts = (courts, ctx) =>
  courts.reduce((t, c) => t + scoreCourt(c, ctx), 0)

// For 4 players, choose the best of the 3 possible pairings
function bestPairing(players, ctx) {
  const [a, b, c, d] = players
  const options = [
    [[a, b], [c, d]],
    [[a, c], [b, d]],
    [[a, d], [b, c]]
  ]
  let best = null, bestScore = -Infinity
  for (const opt of options) {
    const s = scoreCourt(opt, ctx)
    if (s > bestScore) { bestScore = s; best = opt }
  }
  return { pairing: best, score: bestScore }
}

// Improve a whole schedule by swapping two players between courts, taking
// the best swap available and repeating until none helps.
//
// This exists for four courts. Sixteen players split into four groups
// 2,627,625 ways against 5,775 for twelve, so random sampling alone goes
// from covering a tenth of the space to a five-thousandth of it, and it
// shows: over a simulated 20-week season of 16-player nights, sampling
// alone left 13 back-to-back rematches and sampling plus this left 6.
// Restarting it from the best LOCAL_STARTS samples leaves 0-2, and costs
// about 450 ms for sixteen players.
//
// For two or three courts it earns much less — sampling was already
// finding near-optimal schedules there, and solving those nights by brute
// force changed nothing measurable. It runs anyway: it is cheap at that
// size and one code path is worth more than the microseconds.
function improveBySwapping(courts, ctx) {
  let current = courts.map(([t1, t2]) => [[...t1], [...t2]])

  for (;;) {
    const base = scoreCourts(current, ctx)
    let bestGain = 1e-9, bestNext = null

    const slots = current.flatMap((court, ci) =>
      [[ci, 0, 0], [ci, 0, 1], [ci, 1, 0], [ci, 1, 1]])

    for (let i = 0; i < slots.length; i++) {
      for (let j = i + 1; j < slots.length; j++) {
        const [ci, ti, pi] = slots[i]
        const [cj, tj, pj] = slots[j]
        if (ci === cj) continue      // swapping within a court is a re-split

        const trial = current.map(([t1, t2]) => [[...t1], [...t2]])
        const held = trial[ci][ti][pi]
        trial[ci][ti][pi] = trial[cj][tj][pj]
        trial[cj][tj][pj] = held

        // Both touched courts get re-split optimally for their new four.
        for (const c of [ci, cj]) {
          trial[c] = bestPairing([...trial[c][0], ...trial[c][1]], ctx).pairing
        }

        const gain = scoreCourts(trial, ctx) - base
        if (gain > bestGain) { bestGain = gain; bestNext = trial }
      }
    }

    if (!bestNext) return current
    current = bestNext
  }
}

// Fisher-Yates shuffle
function shuffle(arr) {
  const a = [...arr]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

// Canonical key for deduplication
function assignmentKey(courts) {
  return courts
    .map(([t1, t2]) => {
      const s1 = [...t1].sort().join('+')
      const s2 = [...t2].sort().join('+')
      return [s1, s2].sort().join(' vs ')
    })
    .sort()
    .join(' | ')
}

function generateOptions(playerIds, ctx) {
  const numCourts = Math.floor(playerIds.length / 4)
  const seen      = new Map()   // assignmentKey -> { courts, score }

  const consider = (courts, score) => {
    const key = assignmentKey(courts)
    if (!seen.has(key)) seen.set(key, { courts, score })
  }

  // Draw random schedules, then run the swap search on the most promising
  // ones. Sampling alone finds a good schedule for two or three courts but
  // not for four; the swap search is what closes that gap, and restarting
  // it from different places is what stops it settling for a local best.
  const starts = []
  for (let iter = 0; iter < ITERATIONS; iter++) {
    const shuffled = shuffle(playerIds)
    const courts   = []
    let totalScore = 0

    for (let i = 0; i < numCourts; i++) {
      const { pairing, score } = bestPairing(shuffled.slice(i * 4, i * 4 + 4), ctx)
      courts.push(pairing)
      totalScore += score
    }

    consider(courts, totalScore)
    starts.push({ courts, score: totalScore })
  }

  starts.sort((a, b) => b.score - a.score)
  for (const start of starts.slice(0, LOCAL_STARTS)) {
    const improved = improveBySwapping(start.courts, ctx)
    consider(improved, scoreCourts(improved, ctx))
  }

  // Best first. The admin sees the top few, and they are genuinely
  // different schedules rather than three shuffles of the same one.
  return [...seen.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, WANT_OPTIONS)
}

// ── Sit-out logic ─────────────────────────────

function determinePlayers(available, outings, forcedSitOutIds = []) {
  // Anyone the admin has stood down comes out first. Someone offering to
  // step aside is a decision about the night, not something to work out
  // from outing counts.
  const forcedSet  = new Set(forcedSitOutIds)
  const stoodDown  = available.filter(p => forcedSet.has(p.id))
  const rest       = available.filter(p => !forcedSet.has(p.id))

  const numCourts  = Math.floor(rest.length / 4)
  const numPlaying = numCourts * 4
  const numSitOut  = rest.length - numPlaying

  if (numSitOut === 0) {
    return { playing: rest, sittingOut: stoodDown, forced: stoodDown, tiebreakUsed: false }
  }

  // Of those left, most outings this season sit out. Pre-shuffle with
  // Fisher-Yates so ties are broken uniformly (Math.random() inside .sort()
  // is biased and non-transitive), then sort stably by outing count.
  const sorted = shuffle(rest).sort((a, b) =>
    (outings[b.id] || 0) - (outings[a.id] || 0)
  )

  const autoSitOut = sorted.slice(0, numSitOut)
  const playing    = sorted.slice(numSitOut)

  const boundaryCount = outings[sorted[numSitOut - 1]?.id] || 0
  const nextCount     = outings[sorted[numSitOut]?.id]     || 0
  const tiebreakUsed  = boundaryCount === nextCount

  return {
    playing,
    sittingOut: [...stoodDown, ...autoSitOut],
    forced: stoodDown,
    tiebreakUsed
  }
}

// ── Main export ───────────────────────────────

/**
 * @param {Date}     weekStart
 * @param {string[]} subIds  Members added by hand to fill out the courts —
 *                           guests or anyone who didn't mark availability.
 */
/** Admin-set ratings, { id: number }, for players who have one. */
async function getSubRatings(ids) {
  if (ids.length === 0) return {}
  const { data, error } = await supabase
    .from('members').select('id, sub_rating').in('id', ids)
  // A missing column (migration not run yet) must not break scheduling —
  // without ratings the algorithm behaves exactly as it did before.
  if (error) return {}
  const out = {}
  for (const r of (data || [])) {
    if (r.sub_rating !== null && r.sub_rating !== undefined) out[r.id] = Number(r.sub_rating)
  }
  return out
}

/**
 * Everyone in this week's pool with the number the scheduler will use for
 * them, and where it came from. Drives the ratings panel: the admin needs
 * to see the real spread before deciding where a sub sits in it.
 */
export async function getPoolRatings(weekStart, subIds = []) {
  const responded = await getAvailableMembers(weekStart)
  const have = new Set(responded.map(m => m.id))
  let subs = []
  const wanted = subIds.filter(id => !have.has(id))
  if (wanted.length > 0) {
    const { data } = await supabase
      .from('members').select('id, full_name').in('id', wanted)
    subs = (data || []).map(m => ({ id: m.id, name: m.full_name, isSub: true }))
  }

  const pool = [...responded, ...subs]
  const ids  = pool.map(p => p.id)
  if (ids.length === 0) return []

  const [allMatches, ratings] = await Promise.all([
    getCachedAllMatches(),
    getSubRatings(ids)
  ])
  const cur   = allMatches.filter(m => m.played_on >= SEASON_START)
  const prior = allMatches.filter(m => m.played_on <  SEASON_START)

  return pool.map(p => {
    const stats  = computeCurrentSeasonStats(p.id, cur, prior)
    const rating = ratings[p.id] ?? null
    // Same rule the algorithm uses, so the ladder cannot promise one
    // number and the pairings quietly use another.
    const effective = effectiveScore(stats, rating)
    return {
      id: p.id,
      name: p.name,
      isSub: !!p.isSub,
      seasonAvg: stats.seasonAvg ?? null,
      matchesPlayed: stats.matchesPlayed,
      subRating: rating,
      effective,
      // True when the admin's rating is what is being used.
      usingRating: rating != null && effective === rating
    }
  }).sort((a, b) => (b.effective ?? -Infinity) - (a.effective ?? -Infinity))
}

/** Store a rating. Admin-only at the database level. */
export async function saveSubRating(memberId, rating) {
  const value = rating === '' || rating === null ? null : Number(rating)
  const { error } = await supabase
    .from('members').update({ sub_rating: value }).eq('id', memberId)
  if (error) throw new Error('Could not save rating: ' + error.message)
}

export async function generateSchedule(weekStart, subIds = [], sitOutIds = []) {
  const responded = await getAvailableMembers(weekStart)

  // Subs join the pool. Anyone who also marked themselves available is
  // already in the list, so skip them rather than double-count.
  let subs = []
  if (subIds.length > 0) {
    const have = new Set(responded.map(m => m.id))
    const wanted = subIds.filter(id => !have.has(id))
    if (wanted.length > 0) {
      const { data, error } = await supabase
        .from('members').select('id, full_name').in('id', wanted)
      if (error) throw new Error('Failed to load subs: ' + error.message)
      subs = (data || []).map(m => ({ id: m.id, name: m.full_name, isSub: true }))
    }
  }

  const available = [...responded, ...subs]

  if (available.length === 0) {
    return { error: 'No availability responses yet for this week.' }
  }
  if (available.length < 4) {
    return { error: `Only ${available.length} player(s) available — need at least 4 to schedule a court. Add subs to fill a court.` }
  }

  const memberIds = available.map(m => m.id)
  const outings   = await getSeasonOutings(memberIds)

  const { playing, sittingOut, forced, tiebreakUsed } = determinePlayers(available, outings, sitOutIds)

  const playerIds = playing.map(p => p.id)
  const subRatings = await getSubRatings(playerIds)
  const { partnerCount, oppCount, partnerDates, oppDates, partnerRecord, scores } =
    await buildHistoryAndScores(playerIds, subRatings)

  const options = generateOptions(playerIds,
    { partnerDates, oppDates, scores, weekStart })

  const idToName = Object.fromEntries(available.map(m => [m.id, m.name]))

  return {
    weekStart,
    available,
    responded,
    subs,
    playing,
    sittingOut,
    forced,
    tiebreakUsed,
    outings,
    options,
    idToName,
    scores,
    partnerCount,
    oppCount,
    partnerDates,
    oppDates,
    partnerRecord
  }
}
