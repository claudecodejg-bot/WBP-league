// =============================================
//  Scoring calculations — shared across pages
// =============================================

import { MIN_SEED_MATCHES, MIN_RANKED_MATCHES } from './config.js?v=9754fcfe'

/**
 * Determines if team1 won based on head-to-head set comparison.
 * Wins the match by winning 2 out of 3 sets (more games in a set = win that set).
 */
export function isWinner(t1s1, t1s2, t1s3, t2s1, t2s2, t2s3) {
  const sets = [[t1s1, t2s1], [t1s2, t2s2]]
  if (t1s3 != null && t2s3 != null) sets.push([t1s3, t2s3])
  const setsWon = sets.filter(([a, b]) => a != null && b != null && a > b).length
  return setsWon >= 2
}

/**
 * Orients a match so the winning side comes first.
 *
 * Results read better won-side-first — "6-1, 6-1" rather than "1-6, 1-6"
 * from the losers' point of view. Which team is team1 is an artefact of
 * how the scheduler happened to write the court, and means nothing.
 *
 * Returns { decided, t1won, sets } where sets are [winnerGames, loserGames]
 * pairs. If neither side won two sets the match is not decided — a part-
 * entered or abandoned match — and the original order is kept, because
 * there is no winner to put first.
 */
export function winnerFirst(m) {
  const t1won = isWinner(m.team1_set1, m.team1_set2, m.team1_set3,
                         m.team2_set1, m.team2_set2, m.team2_set3)
  const t2won = isWinner(m.team2_set1, m.team2_set2, m.team2_set3,
                         m.team1_set1, m.team1_set2, m.team1_set3)
  const decided = t1won !== t2won

  const raw = [
    [m.team1_set1, m.team2_set1],
    [m.team1_set2, m.team2_set2],
    [m.team1_set3, m.team2_set3]
  ].filter(([a, b]) => a != null && b != null)

  const flip = decided && !t1won
  return {
    decided,
    t1won,
    // true when the display should show team2 first
    flip,
    sets: raw.map(([a, b]) => (flip ? [b, a] : [a, b]))
  }
}

/**
 * Adjusts a single set score for scoring purposes:
 * - 7-6 (tiebreak): winner gets 6, loser gets 5.5
 * - 7-x (won with 7, not a tiebreak): capped at 6
 * - All other scores: unchanged
 */
function adjustedSetScore(myScore, oppScore) {
  if (myScore == null || oppScore == null) return null
  if (myScore === 7 && oppScore === 6) return 6    // tiebreak win
  if (myScore === 6 && oppScore === 7) return 5.5  // tiebreak loss
  if (myScore === 7) return 6                       // won with 7 (e.g. 7-5), cap at 6
  return myScore
}

/**
 * Calculates the per-match score for team1.
 * Set scores are adjusted for 7s before averaging.
 * Win:  average of adjusted set scores + 2 bonus points
 * Loss: average of adjusted set scores
 */
export function matchScore(t1s1, t1s2, t1s3, t2s1, t2s2, t2s3) {
  const adj = [
    adjustedSetScore(t1s1, t2s1),
    adjustedSetScore(t1s2, t2s2),
    adjustedSetScore(t1s3, t2s3)
  ].filter(s => s != null)
  if (adj.length === 0) return null
  const avg = adj.reduce((a, b) => a + b, 0) / adj.length
  const won = isWinner(t1s1, t1s2, t1s3, t2s1, t2s2, t2s3)
  return won ? avg + 2 : avg
}

/**
 * Computes the season average from an array of per-match scores.
 * Formula: AVERAGE − (MAX + MIN − 2×AVERAGE) / COUNT
 * Matches your spreadsheet formula exactly.
 */
export function seasonAverage(scores) {
  const valid = scores.filter(s => s != null)
  if (valid.length === 0) return null
  if (valid.length === 1) return valid[0]
  const n   = valid.length
  const sum = valid.reduce((a, b) => a + b, 0)
  const avg = sum / n
  const max = Math.max(...valid)
  const min = Math.min(...valid)
  return avg - (max + min - 2 * avg) / n
}

/**
 * Formats a number to 2 decimal places, or '—' if null.
 */
export function fmt(value) {
  if (value == null) return '—'
  return Number(value).toFixed(2)
}

/**
 * Internal helper: returns scored match entries for a member sorted by
 * played_on date ascending. Each entry: { score, won, played_on }.
 */
function getPlayerMatchEntries(memberId, matches) {
  const entries = []
  for (const m of matches) {
    const onTeam1 = m.team1_player1 === memberId || m.team1_player2 === memberId
    const onTeam2 = m.team2_player1 === memberId || m.team2_player2 === memberId
    if (!onTeam1 && !onTeam2) continue
    let score, won
    if (onTeam1) {
      score = matchScore(m.team1_set1, m.team1_set2, m.team1_set3, m.team2_set1, m.team2_set2, m.team2_set3)
      won   = isWinner(m.team1_set1, m.team1_set2, m.team1_set3, m.team2_set1, m.team2_set2, m.team2_set3)
    } else {
      score = matchScore(m.team2_set1, m.team2_set2, m.team2_set3, m.team1_set1, m.team1_set2, m.team1_set3)
      won   = isWinner(m.team2_set1, m.team2_set2, m.team2_set3, m.team1_set1, m.team1_set2, m.team1_set3)
    }
    if (score == null) continue
    entries.push({ score, won, played_on: m.played_on })
  }
  return entries.sort((a, b) => (a.played_on < b.played_on ? -1 : a.played_on > b.played_on ? 1 : 0))
}

/**
 * Returns the season average a player finished on in the most recent season
 * they actually played, or null if they have no history at all.
 *
 * "Most recent season they played" rather than simply "last season" so that
 * someone who missed a year — injury, travel — is seeded from the last time
 * they were on court instead of being treated as a newcomer.
 */
export function priorSeasonRank(memberId, priorMatches) {
  const played = priorMatches.filter(m =>
    m.team1_player1 === memberId || m.team1_player2 === memberId ||
    m.team2_player1 === memberId || m.team2_player2 === memberId
  )
  if (played.length === 0) return null

  // Season labels are YYYY-YY, so a plain sort then reverse gives newest first.
  const seasons = [...new Set(played.map(m => m.season))].sort().reverse()

  // Walk back to the most recent season with enough matches to be meaningful.
  // A season of one or two games can sit far from a player's real level —
  // Napolitano won the 2026 championship yet finished 2025-26 on 2.61 from
  // three matches.
  for (const season of seasons) {
    const stats = computeMemberStats(memberId, played.filter(m => m.season === season))
    if (stats.matchesPlayed >= MIN_SEED_MATCHES) return stats.seasonAvg
  }

  // Nobody qualifies — fall back to the most recent season they played at
  // all, which is the best available signal.
  return computeMemberStats(memberId, played.filter(m => m.season === seasons[0])).seasonAvg
}

/**
 * Computes current-season stats, easing players in from last season's rank.
 *
 * A player carries their previous rank into the new season and sheds it one
 * match at a time. With a prior rank of 7, a first-week score of 6 is
 * averaged as [7, 7, 7, 6]; after a second match of 5 it becomes [7, 7, 6, 5];
 * and once four matches are in the padding is gone entirely and the average
 * is purely this season's results.
 *
 * The seed is the player's FINAL RANK from their last season played — not
 * their last four individual match scores, which can sit far from where they
 * actually finished.
 *
 * matchesPlayed / wins / losses always reflect the current season only.
 */
export function computeCurrentSeasonStats(memberId, currentSeasonMatches, priorMatches) {
  const cur       = getPlayerMatchEntries(memberId, currentSeasonMatches)
  const wins      = cur.filter(e => e.won).length
  const losses    = cur.filter(e => !e.won).length
  const curScores = cur.map(e => e.score)

  let avgScores = curScores
  let seedRank  = null

  if (curScores.length < 4) {
    seedRank = priorSeasonRank(memberId, priorMatches)
    if (seedRank != null) {
      const needed = 4 - curScores.length
      avgScores = [...Array(needed).fill(seedRank), ...curScores]
    }
    // A player with no history at all is simply ranked on what they've played.
  }

  return {
    memberId,
    matchesPlayed: curScores.length,
    wins,
    losses,
    // Always chronological (oldest first), regardless of query order.
    matchScores:   curScores,
    lastPlayed:    cur.length ? cur[cur.length - 1].played_on : null,
    seasonAvg:     seasonAverage(avgScores),
    // True while last season's rank is still propping up the average.
    usingRolling4: curScores.length < 4 && seedRank != null,
    seedRank
  }
}

/**
 * Given all matches and a member id, computes that member's stats.
 * matchScores is always returned oldest-first (chronological), matching
 * computeCurrentSeasonStats().
 */
export function computeMemberStats(memberId, matches) {
  const entries = getPlayerMatchEntries(memberId, matches)
  const scores  = entries.map(e => e.score)
  const wins    = entries.filter(e => e.won).length
  const losses  = entries.length - wins

  return {
    memberId,
    matchesPlayed: scores.length,
    wins,
    losses,
    matchScores: scores,
    lastPlayed:  entries.length ? entries[entries.length - 1].played_on : null,
    seasonAvg:   seasonAverage(scores)
  }
}

/**
 * First-place eligibility rule shared by Standings and the home page.
 *
 * Topping a table takes at least MIN_RANKED_MATCHES matches, in finished
 * seasons as much as in live ones. `live` also requires a match within the
 * past 6 weeks (42 days).
 *
 * Returns null if eligible, or { name, reasons[] } if not.
 */
export function firstPlaceIneligibility(player, { live = false, now = new Date() } = {}) {
  const reasons = []
  if (player.matchesPlayed < MIN_RANKED_MATCHES) {
    const n = player.matchesPlayed
    reasons.push(`played only ${n} match${n !== 1 ? 'es' : ''}` +
                 ` (minimum ${MIN_RANKED_MATCHES} to hold top spot)`)
  }
  if (live) {
    const sixWeeksAgo = new Date(now)
    sixWeeksAgo.setDate(sixWeeksAgo.getDate() - 42)
    const lastDate = player.lastPlayed ? new Date(player.lastPlayed + 'T00:00:00') : null
    if (!lastDate || lastDate < sixWeeksAgo) {
      const weeksAgo = lastDate ? Math.floor((now.getTime() - lastDate.getTime()) / (7 * 86400000)) : null
      reasons.push(weeksAgo != null
        ? `last played ${weeksAgo} week${weeksAgo !== 1 ? 's' : ''} ago (must have played within the past 6 weeks)`
        : 'has not played this season')
    }
  }
  return reasons.length === 0 ? null : { name: player.name, reasons }
}

/**
 * Promotes the first eligible player to the top, marking everyone stepped over.
 * Returns { data, skipped } where skipped is an array of { name, reasons[] }.
 */
export function applyEligibility(data, { live = false, now = new Date() } = {}) {
  if (data.length < 2) return { data, skipped: [] }

  const skipped = []
  let winner = -1
  for (let i = 0; i < data.length; i++) {
    const why = firstPlaceIneligibility(data[i], { live, now })
    if (!why) { winner = i; break }
    skipped.push(why)
  }

  // Nobody qualifies — leave the order alone rather than moving one ineligible
  // player above another.
  if (winner <= 0) return { data, skipped: [] }

  return {
    data: [
      data[winner],
      ...data.slice(0, winner).map(s => ({ ...s, ineligibleFirst: true })),
      ...data.slice(winner + 1)
    ],
    skipped
  }
}
