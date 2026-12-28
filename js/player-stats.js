// =============================================
//  Pure player & 2v2 court analytics helpers
//  Shared by player.html and matchups.html.
// =============================================

import { CURRENT_SEASON, ELIGIBILITY_START } from './config.js?v=20af7d94'
import {
  computeMemberStats,
  computeCurrentSeasonStats,
  applyEligibility,
  isWinner,
  matchScore
} from './scoring.js?v=e8cfd47b'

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
