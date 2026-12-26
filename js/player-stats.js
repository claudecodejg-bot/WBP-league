// =============================================
//  Pure player & 2v2 court analytics helpers
//  Shared by player.html and matchups.html.
// =============================================

import { CURRENT_SEASON, ELIGIBILITY_START } from './config.js?v=9754fcfe'
import {
  computeMemberStats,
  computeCurrentSeasonStats,
  applyEligibility,
  isWinner,
  matchScore
} from './scoring.js?v=022219bb'

const NOT_A_PERSON = 'Forfeit'

/**
 * Chronological (oldest-first) scored match history for one member.
 * Each item carries everything needed for sparkline tooltips and highlights.
 */
export function playerMatchHistory(memberId, matches, nameById = {}) {
  const out = []
  for (const m of (matches || [])) {
    const onTeam1 = m.team1_player1 === memberId || m.team1_player2 === memberId
    const onTeam2 = m.team2_player1 === memberId || m.team2_player2 === memberId
    if (!onTeam1 && !onTeam2) continue

    const [s1, s2, s3, o1, o2, o3] = onTeam1
      ? [m.team1_set1, m.team1_set2, m.team1_set3, m.team2_set1, m.team2_set2, m.team2_set3]
      : [m.team2_set1, m.team2_set2, m.team2_set3, m.team1_set1, m.team1_set2, m.team1_set3]

    const score = matchScore(s1, s2, s3, o1, o2, o3)
    if (score == null) continue
    const won = isWinner(s1, s2, s3, o1, o2, o3)

    const partnerId = onTeam1
      ? (m.team1_player1 === memberId ? m.team1_player2 : m.team1_player1)
      : (m.team2_player1 === memberId ? m.team2_player2 : m.team2_player1)
    const oppIds = onTeam1
      ? [m.team2_player1, m.team2_player2].filter(Boolean)
      : [m.team1_player1, m.team1_player2].filter(Boolean)

    const sets = []
    if (s1 != null && o1 != null) sets.push(`${s1}–${o1}`)
    if (s2 != null && o2 != null) sets.push(`${s2}–${o2}`)
    if (s3 != null && o3 != null) sets.push(`${s3}–${o3}`)

    out.push({
      id: m.id,
      playedOn: m.played_on || '',
      weekLabel: m.week_label || '',
      season: m.season || '',
      partnerId: partnerId || null,
      partnerName: (partnerId && nameById[partnerId]) || '—',
      oppIds,
      oppNames: oppIds.map(id => nameById[id] || '?'),
      won,
      score,
      sets: sets.join(', '),
      isThreeSet: s3 != null && o3 != null
    })
  }
  return out.sort((a, b) => (a.playedOn < b.playedOn ? -1 : a.playedOn > b.playedOn ? 1 : 0))
}

/**
 * Computes 3-set clutch record, Best Partner, and Toughest Opponent (Nemesis)
 * for one member across `matches`.
 */
export function playerHighlights(memberId, matches, nameById = {}, { minGames = 2 } = {}) {
  const history = playerMatchHistory(memberId, matches, nameById)

  const threeSet = { wins: 0, losses: 0, played: 0 }
  const partners = new Map()
  const opps     = new Map()

  const bump = (map, id, won) => {
    if (!id) return
    const nm = nameById[id]
    if (!nm || nm === NOT_A_PERSON) return
    let r = map.get(id)
    if (!r) { r = { id, name: nm, wins: 0, losses: 0 }; map.set(id, r) }
    if (won) r.wins++
    else r.losses++
  }

  for (const h of history) {
    if (h.isThreeSet) {
      threeSet.played++
      if (h.won) threeSet.wins++
      else threeSet.losses++
    }
    bump(partners, h.partnerId, h.won)
    for (const oid of h.oppIds) bump(opps, oid, h.won)
  }

  const finalize = map => [...map.values()].map(r => {
    const played = r.wins + r.losses
    return { ...r, played, winPct: played ? r.wins / played : 0 }
  })

  const partnerRows = finalize(partners)
  const partnerPool = partnerRows.filter(r => r.played >= minGames)
  const bestPool    = partnerPool.length ? partnerPool : partnerRows
  const bestPartner = bestPool
    .filter(r => r.wins > 0)
    .sort((a, b) => b.winPct - a.winPct || b.played - a.played || a.name.localeCompare(b.name))[0] || null

  const oppRows = finalize(opps).filter(r => r.losses > 0)
  const oppPool = oppRows.filter(r => r.played >= minGames)
  const nemPool = oppPool.length ? oppPool : oppRows
  const nemesis = nemPool
    .sort((a, b) => a.winPct - b.winPct || b.losses - a.losses || a.name.localeCompare(b.name))[0] || null

  return { history, threeSet, bestPartner, nemesis }
}

/**
 * Computes a player's rank within their standings group for `season`
 * ('all' or a specific season label like '2026-27'), mirroring standings.html.
 */
export function playerSeasonRank(memberId, season, allMatches, allMembers, memberSeasons, { now = new Date() } = {}) {
  const isAll  = season === 'all'
  const isLive = season === CURRENT_SEASON
  const scoped = isAll ? allMatches : allMatches.filter(m => m.season === season)
  const prior  = allMatches.filter(m => m.season !== CURRENT_SEASON)

  const refSeason = isAll ? CURRENT_SEASON : season
  const activeIds = new Set(memberSeasons.filter(ms => ms.season === refSeason).map(ms => ms.member_id))
  const everIds   = new Set(memberSeasons.map(ms => ms.member_id))

  const target = allMembers.find(m => m.id === memberId)
  if (!target) return null

  const isGuest  = !!target.is_guest
  const isActive = !isGuest && activeIds.has(memberId)

  const groupMembers = allMembers.filter(m => {
    if (m.full_name === NOT_A_PERSON) return false
    if (isGuest) return !!m.is_guest
    if (isAll)   return !m.is_guest && everIds.has(m.id)
    if (isActive) return !m.is_guest && activeIds.has(m.id)
    return !m.is_guest && !activeIds.has(m.id) && everIds.has(m.id)
  })

  let rows = groupMembers.map(m => {
    const stats = isLive
      ? computeCurrentSeasonStats(m.id, scoped, prior)
      : computeMemberStats(m.id, scoped)
    return { id: m.id, name: m.full_name, ...stats }
  }).filter(r => r.matchesPlayed > 0)

  rows.sort((a, b) => {
    const avA = a.seasonAvg ?? -Infinity
    const avB = b.seasonAvg ?? -Infinity
    if (avB !== avA) return avB - avA
    return b.wins - a.wins
  })

  const shouldJudge = !isGuest && (isAll || !isLive || now.getTime() >= ELIGIBILITY_START.getTime())
  if (shouldJudge) {
    rows = applyEligibility(rows, { live: isLive, now }).data
  }

  const idx = rows.findIndex(r => r.id === memberId)
  if (idx === -1) return null
  return { rank: idx + 1, total: rows.length }
}

/**
 * 2v2 "Build a Court" previewer calculations.
 * Given Team 1 [a, b] and Team 2 [c, d], returns current ratings, team totals,
 * rating diff, partner records, and all four head-to-head opponent records.
 */
export function courtPreviewStats([a, b], [c, d], {
  currentMatches = [],
  priorMatches = [],
  allMatches = [],
  nameById = {}
} = {}) {
  const players = [a, b, c, d]
  const ratings = {}
  for (const id of players) {
    const stats = computeCurrentSeasonStats(id, currentMatches, priorMatches)
    ratings[id] = stats.seasonAvg
  }

  const team1Total = (ratings[a] ?? 5) + (ratings[b] ?? 5)
  const team2Total = (ratings[c] ?? 5) + (ratings[d] ?? 5)
  const diff = Math.abs(team1Total - team2Total)

  function partnerRec(p1, p2, list) {
    let wins = 0, losses = 0
    for (const m of list) {
      const t1 = (m.team1_player1 === p1 && m.team1_player2 === p2) ||
                 (m.team1_player1 === p2 && m.team1_player2 === p1)
      const t2 = (m.team2_player1 === p1 && m.team2_player2 === p2) ||
                 (m.team2_player1 === p2 && m.team2_player2 === p1)
      if (!t1 && !t2) continue
      const score = t1
        ? matchScore(m.team1_set1, m.team1_set2, m.team1_set3, m.team2_set1, m.team2_set2, m.team2_set3)
        : matchScore(m.team2_set1, m.team2_set2, m.team2_set3, m.team1_set1, m.team1_set2, m.team1_set3)
      if (score == null) continue
      const won = t1
        ? isWinner(m.team1_set1, m.team1_set2, m.team1_set3, m.team2_set1, m.team2_set2, m.team2_set3)
        : isWinner(m.team2_set1, m.team2_set2, m.team2_set3, m.team1_set1, m.team1_set2, m.team1_set3)
      if (won) wins++
      else losses++
    }
    return { wins, losses, played: wins + losses }
  }

  function oppRec(p1, p2, list) {
    let aWins = 0, bWins = 0
    for (const m of list) {
      const p1On1 = m.team1_player1 === p1 || m.team1_player2 === p1
      const p1On2 = m.team2_player1 === p1 || m.team2_player2 === p1
      const p2On1 = m.team1_player1 === p2 || m.team1_player2 === p2
      const p2On2 = m.team2_player1 === p2 || m.team2_player2 === p2
      const opposed = (p1On1 && p2On2) || (p1On2 && p2On1)
      if (!opposed) continue
      const score = p1On1
        ? matchScore(m.team1_set1, m.team1_set2, m.team1_set3, m.team2_set1, m.team2_set2, m.team2_set3)
        : matchScore(m.team2_set1, m.team2_set2, m.team2_set3, m.team1_set1, m.team1_set2, m.team1_set3)
      if (score == null) continue
      const p1Won = p1On1
        ? isWinner(m.team1_set1, m.team1_set2, m.team1_set3, m.team2_set1, m.team2_set2, m.team2_set3)
        : isWinner(m.team2_set1, m.team2_set2, m.team2_set3, m.team1_set1, m.team1_set2, m.team1_set3)
      if (p1Won) aWins++
      else bWins++
    }
    return { aWins, bWins, played: aWins + bWins }
  }

  const h2h = [[a, c], [a, d], [b, c], [b, d]].map(([x, y]) => {
    const all = oppRec(x, y, allMatches)
    const cur = oppRec(x, y, currentMatches)
    return {
      a: x, b: y,
      aName: nameById[x] || '?',
      bName: nameById[y] || '?',
      aWins: all.aWins,
      bWins: all.bWins,
      played: all.played,
      seasonAWins: cur.aWins,
      seasonBWins: cur.bWins
    }
  })

  return {
    ratings,
    team1Total,
    team2Total,
    diff,
    team1Record: { allTime: partnerRec(a, b, allMatches), season: partnerRec(a, b, currentMatches) },
    team2Record: { allTime: partnerRec(c, d, allMatches), season: partnerRec(c, d, currentMatches) },
    h2h
  }
}
