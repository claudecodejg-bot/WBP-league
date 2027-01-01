// =============================================
//  WBP League — Automated Verification Suite
//  Zero dependencies; run with: node --test
// =============================================

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import module from 'node:module'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

// Stub the remote esm.sh Supabase import so pure helper functions exported from
// modules that also import supabase-client.js (e.g. settle.js, vinnys.js,
// wager-awards.js) can be unit-tested offline without touching production code.
module.registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('https://esm.sh/@supabase/supabase-js')) {
      return { url: 'wbp:supabase-stub', shortCircuit: true }
    }
    return nextResolve(specifier, context)
  },
  load(url, context, nextLoad) {
    if (url === 'wbp:supabase-stub') {
      return {
        format: 'module',
        source: `
          export function createClient() {
            const client = {
              _mockRows: null,
              from(table) {
                const state = { table, orders: [] }
                const q = {
                  select() { return q },
                  order(col, opts) { state.orders.push({ col, opts }); return q },
                  async range(from, to) {
                    if (!client._mockRows) throw new Error('offline stub')
                    const all = client._mockRows[table] || []
                    return { data: all.slice(from, to + 1), error: null }
                  }
                }
                return q
              }
            }
            return client
          }
        `,
        shortCircuit: true
      }
    }
    return nextLoad(url, context)
  }
})

const importMod = rel => import(pathToFileURL(path.join(ROOT, rel)).href)

const scoring     = await importMod('js/scoring.js')
const seasonWeeks = await importMod('js/season-weeks.js')
const settle      = await importMod('js/settle.js')
const vinnys      = await importMod('js/vinnys.js')
const wagerAwards  = await importMod('js/wager-awards.js')
const editSchedule = await importMod('js/edit-schedule.js')
const push         = await importMod('js/push.js')
const padel        = await importMod('js/padel.js')
const calendar     = await importMod('js/calendar.js')
const playerStats  = await importMod('js/player-stats.js')
const supaClient   = await importMod('js/supabase-client.js')
const config       = await importMod('js/config.js')

// ── 1. Scoring rules ─────────────────────────────────────────────────────

test('isWinner and winnerFirst handle straight sets, 3-setters, and unfinished matches', () => {
  assert.equal(scoring.isWinner(6, 6, null, 3, 4, null), true)
  assert.equal(scoring.isWinner(3, 4, null, 6, 6, null), false)
  assert.equal(scoring.isWinner(4, 6, 6, 6, 3, 2), true)

  // Team 2 won — winnerFirst flips so winner is first
  const wf = scoring.winnerFirst({
    team1_set1: 2, team1_set2: 6, team1_set3: 3,
    team2_set1: 6, team2_set2: 4, team2_set3: 6
  })
  assert.equal(wf.decided, true)
  assert.equal(wf.flip, true)
  assert.deepEqual(wf.sets, [[6, 2], [4, 6], [6, 3]])

  // Unfinished 1-1 — undecided, keeps original order
  const unfin = scoring.winnerFirst({
    team1_set1: 6, team1_set2: 3, team1_set3: null,
    team2_set1: 4, team2_set2: 6, team2_set3: null
  })
  assert.equal(unfin.decided, false)
  assert.equal(unfin.flip, false)
})

test('matchScore adjusts 7-6 tiebreaks (6 / 5.5) and caps 7-5 at 6', () => {
  // 6-0, 6-0 win -> avg 6 + 2 bonus = 8.00
  assert.equal(scoring.matchScore(6, 6, null, 0, 0, null), 8)
  // 7-6, 7-5 win -> adjusted [6, 6], avg 6 + 2 = 8.00
  assert.equal(scoring.matchScore(7, 7, null, 6, 5, null), 8)
  // 6-7, 5-7 loss -> adjusted [5.5, 5], avg 5.25 (no bonus)
  assert.equal(scoring.matchScore(6, 5, null, 7, 7, null), 5.25)
  // Unscored match -> null
  assert.equal(scoring.matchScore(null, null, null, null, null, null), null)
})

test('seasonAverage matches league spreadsheet formula', () => {
  assert.equal(scoring.seasonAverage([]), null)
  assert.equal(scoring.seasonAverage([7]), 7)
  // [4, 6, 8]: avg = 6, max+min-2*avg = 12-12 = 0 -> 6
  assert.equal(scoring.seasonAverage([4, 6, 8]), 6)
  // [2, 6, 6, 6]: avg = 5, max+min-2*avg = 8-10 = -2 -> 5 - (-2/4) = 5.5
  assert.equal(scoring.seasonAverage([2, 6, 6, 6]), 5.5)
})

test('computeMemberStats and computeCurrentSeasonStats both return matchScores oldest-first', () => {
  // Intentionally pass matches in DESC order (matching Supabase query order)
  const descMatches = [
    {
      season: '2026-27', played_on: '2026-10-26',
      team1_player1: 'A', team1_player2: 'B', team2_player1: 'C', team2_player2: 'D',
      team1_set1: 6, team1_set2: 6, team1_set3: null,
      team2_set1: 0, team2_set2: 0, team2_set3: null // score = 8
    },
    {
      season: '2026-27', played_on: '2026-10-19',
      team1_player1: 'A', team1_player2: 'B', team2_player1: 'C', team2_player2: 'D',
      team1_set1: 3, team1_set2: 3, team1_set3: null,
      team2_set1: 6, team2_set2: 6, team2_set3: null // score = 3
    },
    {
      season: '2026-27', played_on: '2026-10-12',
      team1_player1: 'A', team1_player2: 'B', team2_player1: 'C', team2_player2: 'D',
      team1_set1: 1, team1_set2: 1, team1_set3: null,
      team2_set1: 6, team2_set2: 6, team2_set3: null // score = 1
    }
  ]

  const memStats = scoring.computeMemberStats('A', descMatches)
  const curStats = scoring.computeCurrentSeasonStats('A', descMatches, [])

  assert.deepEqual(memStats.matchScores, [1, 3, 8])
  assert.deepEqual(curStats.matchScores, [1, 3, 8])
  assert.equal(memStats.lastPlayed, '2026-10-26')
  assert.equal(curStats.lastPlayed, '2026-10-26')
})

test('applyEligibility promotes first eligible leader and records skipped reasons', () => {
  const now = new Date('2027-02-01T12:00:00')
  const rows = [
    { name: 'OneTimer', matchesPlayed: 1, lastPlayed: '2027-01-25', seasonAvg: 8.0 },
    { name: 'Rusty',    matchesPlayed: 5, lastPlayed: '2026-11-01', seasonAvg: 7.5 },
    { name: 'Active',   matchesPlayed: 6, lastPlayed: '2027-01-25', seasonAvg: 7.1 },
    { name: 'Fourth',   matchesPlayed: 6, lastPlayed: '2027-01-25', seasonAvg: 6.5 }
  ]

  const { data, skipped } = scoring.applyEligibility(rows, { live: true, now })
  assert.equal(data[0].name, 'Active')
  assert.equal(data[1].name, 'OneTimer')
  assert.equal(data[1].ineligibleFirst, true)
  assert.equal(data[2].name, 'Rusty')
  assert.equal(data[2].ineligibleFirst, true)
  assert.equal(skipped.length, 2)

  // Finished season (live: false) ignores recency — Rusty has 5 matches and wins
  const past = scoring.applyEligibility(rows, { live: false, now })
  assert.equal(past.data[0].name, 'Rusty')
  assert.equal(past.skipped.length, 1)
})

// ── 2. Settle court-to-match matching ────────────────────────────────────

test('findMatchingResult requires exact played_on date and exact partnerships', () => {
  const court = {
    id: 'c1', played_on: '2026-11-16',
    t1p1: 'A', t1p2: 'B', t2p1: 'C', t2p2: 'D'
  }
  const wrongDate = {
    id: 'm1', played_on: '2026-10-19',
    team1_player1: 'A', team1_player2: 'B', team2_player1: 'C', team2_player2: 'D'
  }
  const swappedPartners = {
    id: 'm2', played_on: '2026-11-16',
    team1_player1: 'A', team1_player2: 'C', team2_player1: 'B', team2_player2: 'D'
  }
  const exactReversedSides = {
    id: 'm3', played_on: '2026-11-16',
    team1_player1: 'D', team1_player2: 'C', team2_player1: 'B', team2_player2: 'A'
  }

  assert.equal(settle.findMatchingResult(court, [wrongDate, swappedPartners]), null)
  assert.equal(
    settle.findMatchingResult(court, [wrongDate, swappedPartners, exactReversedSides])?.id,
    'm3'
  )
})

// ── 3. Local date formatting ─────────────────────────────────────────────

test('toISODate formats local calendar date without UTC drift', () => {
  const localMidnight = new Date(2026, 9, 12, 0, 0, 0) // Oct 12 2026 00:00 local
  assert.equal(seasonWeeks.toISODate(localMidnight), '2026-10-12')
  const localLateNight = new Date(2026, 9, 12, 23, 59, 0) // Oct 12 2026 23:59 local
  assert.equal(seasonWeeks.toISODate(localLateNight), '2026-10-12')
})

// ── 4. Wager awards & Vinny's helpers ────────────────────────────────────

test('wagerRows and wagerBoards rank King, Action, and Market Maker accurately', () => {
  const picks = [
    { offer_id: 'o1', poster: 'A', taker: 'B', poster_risk_cents: 1000, taker_risk_cents: 1000 },
    { offer_id: 'o2', poster: 'A', taker: 'C', poster_risk_cents: 500,  taker_risk_cents: 1000 }
  ]
  const nets = [
    { member_id: 'A', net_cents: 2000 },
    { member_id: 'B', net_cents: -1000 },
    { member_id: 'C', net_cents: -1000 }
  ]
  const rows = wagerAwards.wagerRows({ picks, nets }, { A: 'Alice', B: 'Bob', C: 'Carl' })
  const boards = wagerAwards.wagerBoards(rows)

  assert.equal(boards.king.leaders[0].name, 'Alice')
  assert.equal(boards.action.leaders[0].name, 'Alice')
  assert.equal(boards.maker.leaders[0].name, 'Alice')
  assert.equal(boards.maker.leaders[0].offers, 2)
  assert.equal(wagerAwards.money(1250), '$12.50')
  assert.equal(wagerAwards.money(2000), '$20')
})

test('vinnys allTimeBoard prefers recorded totals over night rows and filters Forfeit', () => {
  const built = vinnys.allTimeBoard({
    nightRows: [
      { played_on: '2025-11-01', member_id: 'A' }, // covered by recorded 2025-26 -> ignored
      { played_on: '2026-11-02', member_id: 'A' }, // 2026-27 -> counted (+1)
      { played_on: '2026-11-02', member_id: 'F' }  // Forfeit -> filtered out
    ],
    recorded: [
      { season: '2025-26', member_id: 'A', vinnys_nights: 5 }
    ],
    seasonByDate: { '2025-11-01': '2025-26', '2026-11-02': '2026-27' },
    nameById: { A: 'Alice', F: 'Forfeit' }
  })
  assert.deepEqual(built.board, [{ id: 'A', nights: 6, name: 'Alice' }])
  assert.deepEqual(built.seasons, ['2025-26', '2026-27'])
})

// ── 5. Real league history replay (backups/matches.json) ─────────────────

test('real backups/matches.json replays cleanly with valid averages and chronological scores', () => {
  const matches = JSON.parse(fs.readFileSync(path.join(ROOT, 'backups/matches.json'), 'utf8'))
  const members = JSON.parse(fs.readFileSync(path.join(ROOT, 'backups/members.json'), 'utf8'))
  assert.ok(matches.length >= 800, `expected 800+ historical matches, got ${matches.length}`)

  const current = matches.filter(m => m.season === config.CURRENT_SEASON)
  const prior   = matches.filter(m => m.season !== config.CURRENT_SEASON)

  // Check DESC-ordered copy mirrors how player.html and standings.html load matches
  const descCurrent = [...current].sort((a, b) => b.played_on.localeCompare(a.played_on))

  for (const m of members) {
    const stats = scoring.computeCurrentSeasonStats(m.id, descCurrent, prior)
    assert.equal(stats.matchScores.length, stats.matchesPlayed)
    assert.equal(stats.wins + stats.losses, stats.matchesPlayed)
    if (stats.seasonAvg !== null) {
      assert.ok(Number.isFinite(stats.seasonAvg), `non-finite avg for ${m.full_name}`)
      assert.ok(stats.seasonAvg >= 0 && stats.seasonAvg <= 8, `out-of-range avg for ${m.full_name}: ${stats.seasonAvg}`)
    }
  }
})

// ── 5b. Admin schedule edit impact analyzer ──────────────────────────────

test('analyzeScheduleEdits distinguishes venue moves, subs, swaps, and duplicates', () => {
  const orig = [
    { id: 'c1', court_no: 1, t1p1: 'P1', t1p2: 'P2', t2p1: 'P3', t2p2: 'P4', location: 'Woodway CC', start_time: '7:00 PM' },
    { id: 'c2', court_no: 2, t1p1: 'P5', t1p2: 'P6', t2p1: 'P7', t2p2: 'P8', location: 'Woodway CC', start_time: '7:00 PM' }
  ]
  const wagers = {
    c1: { offers: 2, fills: 1 },
    c2: { offers: 1, fills: 1 }
  }

  // 1) Venue-only move on Court 1: zero wagers voided, all 3 offers stay live
  const venueEdit = [
    { ...orig[0], location: 'MSX', time: '7:00 PM' },
    { ...orig[1], time: '7:00 PM' }
  ]
  const d1 = editSchedule.analyzeScheduleEdits(orig, venueEdit, wagers)
  assert.equal(d1.valid, true)
  assert.equal(d1.hasChanges, true)
  assert.deepEqual(d1.venueChangedCourts, [1])
  assert.deepEqual(d1.playerChangedCourts, [])
  assert.equal(d1.offersToVoid, 0)
  assert.equal(d1.fillsToVoid, 0)
  assert.equal(d1.untouchedLiveOffers, 3)

  // 2) Subbing P9 in for P6 on Court 2: only Court 2 wagers voided, P6 dropped
  const subEdit = [
    { ...orig[0], time: '7:00 PM' },
    { ...orig[1], t1p2: 'P9', time: '7:00 PM' }
  ]
  const d2 = editSchedule.analyzeScheduleEdits(orig, subEdit, wagers)
  assert.equal(d2.valid, true)
  assert.deepEqual(d2.playerChangedCourts, [2])
  assert.deepEqual(d2.droppedPlayerIds, ['P6'])
  assert.deepEqual(d2.addedPlayerIds, ['P9'])
  assert.equal(d2.offersToVoid, 1)
  assert.equal(d2.fillsToVoid, 1)
  assert.equal(d2.untouchedLiveOffers, 2)

  // 3) Cross-court swap between P2 and P8: both courts change, nobody dropped
  const swapEdit = [
    { ...orig[0], t1p2: 'P8', time: '7:00 PM' },
    { ...orig[1], t2p2: 'P2', time: '7:00 PM' }
  ]
  const d3 = editSchedule.analyzeScheduleEdits(orig, swapEdit, wagers)
  assert.equal(d3.valid, true)
  assert.deepEqual(d3.playerChangedCourts, [1, 2])
  assert.deepEqual(d3.droppedPlayerIds, [])
  assert.equal(d3.offersToVoid, 3)

  // 4) Reordering partners inside the same team is a no-op
  const partnerOrderEdit = [
    { ...orig[0], t1p1: 'P2', t1p2: 'P1', time: '7:00 PM' },
    { ...orig[1], time: '7:00 PM' }
  ]
  const d4 = editSchedule.analyzeScheduleEdits(orig, partnerOrderEdit, wagers)
  assert.equal(d4.hasChanges, false)
  assert.equal(d4.offersToVoid, 0)

  // 5) Duplicate player across courts is rejected
  const dupEdit = [
    { ...orig[0], time: '7:00 PM' },
    { ...orig[1], t1p1: 'P1', time: '7:00 PM' }
  ]
  const d5 = editSchedule.analyzeScheduleEdits(orig, dupEdit, wagers)
  assert.equal(d5.valid, false)
  assert.deepEqual(d5.duplicatePlayerIds, ['P1'])
})

// ── 5c. Calendar (.ics) export & paginated row fetcher ──────────────────

test('parseTime12 and buildCourtIcs produce valid RFC 5545 VEVENT output', () => {
  assert.deepEqual(calendar.parseTime12('7:00 PM'), { hour: 19, minute: 0 })
  assert.deepEqual(calendar.parseTime12('7:30pm'),  { hour: 19, minute: 30 })
  assert.deepEqual(calendar.parseTime12('12:00 PM'), { hour: 12, minute: 0 })
  assert.deepEqual(calendar.parseTime12('bad'),     { hour: 19, minute: 0 })

  const ics = calendar.buildCourtIcs({
    playedOn: '2026-12-28',
    courtNo:  2,
    location: 'MSX',
    time:     '7:00 PM',
    team1:    ['Adams', 'Jonson, R.'],
    team2:    ['Dolan', 'Ridder']
  })
  assert.ok(ics.includes('\r\n'), 'ICS must use CRLF line endings')
  assert.ok(ics.includes('DTSTART;TZID=America/New_York:20261228T190000'))
  assert.ok(ics.includes('DTEND;TZID=America/New_York:20261228T203000'))
  assert.ok(ics.includes('SUMMARY:WBP Paddle — Court 2 (MSX)'))
  assert.ok(ics.includes('LOCATION:MSX\\, Darien\\, CT'))
  assert.ok(ics.includes('Adams & Jonson\\, R. vs Dolan & Ridder'))

  const urls = calendar.calendarFeedUrls('11111111-2222-3333-4444-555555555555')
  assert.equal(
    urls.httpsUrl,
    'https://htmrvfkaudpevmzgteyh.supabase.co/functions/v1/calendar-feed?member=11111111-2222-3333-4444-555555555555'
  )
  assert.ok(urls.webcalUrl.startsWith('webcal://htmrvfkaudpevmzgteyh.supabase.co/functions/v1/calendar-feed?member='))
  assert.ok(urls.googleUrl.startsWith('https://calendar.google.com/calendar/r?cid=webcal%3A%2F%2F'))
})

test('fetchAllRows pages cleanly past PostgREST 1,000-row ceiling', async () => {
  const total = 2350
  supaClient.supabase._mockRows = {
    matches: Array.from({ length: total }, (_, i) => ({ id: i + 1, played_on: '2026-12-28' }))
  }
  try {
    const res = await supaClient.fetchAllMatches()
    assert.equal(res.error, null)
    assert.equal(res.data.length, total)
    assert.equal(res.data[0].id, 1)
    assert.equal(res.data[total - 1].id, total)
  } finally {
    supaClient.supabase._mockRows = null
  }
})

test('playerHighlights and playerSeasonRank compute accurately', () => {
  const names = { A: 'Alice', B: 'Bob', C: 'Carl', D: 'Dave' }
  const matches = [
    {
      id: 'm1', season: '2026-27', played_on: '2026-10-12', week_label: 'Week 1',
      team1_player1: 'A', team1_player2: 'B', team2_player1: 'C', team2_player2: 'D',
      team1_set1: 6, team1_set2: 4, team1_set3: 6,
      team2_set1: 3, team2_set2: 6, team2_set3: 2
    },
    {
      id: 'm2', season: '2026-27', played_on: '2026-10-19', week_label: 'Week 2',
      team1_player1: 'A', team1_player2: 'B', team2_player1: 'C', team2_player2: 'D',
      team1_set1: 6, team1_set2: 6, team1_set3: null,
      team2_set1: 2, team2_set2: 3, team2_set3: null
    },
    {
      id: 'm3', season: '2026-27', played_on: '2026-10-26', week_label: 'Week 3',
      team1_player1: 'A', team1_player2: 'C', team2_player1: 'B', team2_player2: 'D',
      team1_set1: 3, team1_set2: 6, team1_set3: 4,
      team2_set1: 6, team2_set2: 4, team2_set3: 6
    }
  ]

  const hl = playerStats.playerHighlights('A', matches, names)
  assert.deepEqual(hl.threeSet, { wins: 1, losses: 1, played: 2 })
  assert.equal(hl.bestPartner.id, 'B')
  assert.equal(hl.bestPartner.wins, 2)
  assert.equal(hl.nemesis.id, 'D')

  const members = [
    { id: 'A', full_name: 'Alice', is_guest: false },
    { id: 'B', full_name: 'Bob',   is_guest: false },
    { id: 'C', full_name: 'Carl',  is_guest: false },
    { id: 'D', full_name: 'Dave',  is_guest: false }
  ]
  const memberSeasons = members.map(m => ({ member_id: m.id, season: '2026-27' }))
  const rankB = playerStats.playerSeasonRank('B', '2026-27', matches, members, memberSeasons, {
    now: new Date('2026-11-01T12:00:00')
  })
  assert.deepEqual(rankB, { rank: 1, total: 4 })
})

test('web push VAPID key, URL validation, and platform detection work accurately', () => {
  const keyBytes = push.urlBase64ToUint8Array(config.PUSH_VAPID_PUBLIC_KEY)
  assert.equal(keyBytes.length, 65, 'VAPID public key must decode to 65-byte uncompressed P-256 point')
  assert.equal(keyBytes[0], 4, 'uncompressed EC point must start with 0x04')

  assert.equal(push.safeAlertUrl('index.html'), 'index.html')
  assert.equal(push.safeAlertUrl('index.html#padel-games'), 'index.html#padel-games')
  assert.equal(push.safeAlertUrl('admin.html?alert=courts'), 'admin.html?alert=courts')
  assert.equal(push.safeAlertUrl('https://evil.example/phish'), 'index.html')
  assert.equal(push.safeAlertUrl('javascript:alert(1)'), 'index.html')

  assert.equal(push.detectPushSupport({
    serviceWorker: true, pushManager: true, notification: true,
    permission: 'default', isIOS: false, isStandalone: false
  }), 'ready')
  assert.equal(push.detectPushSupport({
    serviceWorker: true, pushManager: false, notification: false,
    permission: 'default', isIOS: true, isStandalone: false
  }), 'ios_needs_install')
  assert.equal(push.detectPushSupport({
    serviceWorker: true, pushManager: true, notification: true,
    permission: 'denied', isIOS: false, isStandalone: true
  }), 'denied')
  assert.equal(push.detectPushSupport({
    serviceWorker: false, pushManager: false, notification: false,
    permission: 'default', isIOS: false, isStandalone: false
  }), 'unsupported')
})

test('padel pickup court math handles open spots, full courts, waitlist, and 2-court rollovers', () => {
  assert.deepEqual(padel.PADEL_LOCATIONS, ['The Sports Haus', 'Ox Ridge'])

  const names = {
    p1: 'Dolan', p2: 'Ridder', p3: 'Adams', p4: 'Luecke',
    p5: 'Smith', p6: 'Jones',  p7: 'Brown', p8: 'Clark',
  }
  const makeRsvps = ids => ids.map((id, i) => ({
    member_id: id,
    created_at: `2027-01-01T12:0${i}:00Z`
  }))

  // 1) Organizer alone -> 1 of 4
  const s1 = padel.computePadelCourtState(makeRsvps(['p1']), 0, names, 'p1')
  assert.equal(s1.total, 1)
  assert.equal(s1.fullCourts, 0)
  assert.equal(s1.waitlistCount, 1)
  assert.equal(s1.badgeKind, 'open')
  assert.match(s1.badgeText, /1 of 4/)

  // 2) Organizer + 2 already in + 1 signup -> Court 1 Full (4/4)
  const s2 = padel.computePadelCourtState(makeRsvps(['p1', 'p2']), 2, names, 'p1')
  assert.equal(s2.total, 4)
  assert.equal(s2.fullCourts, 1)
  assert.equal(s2.waitlistCount, 0)
  assert.equal(s2.neededForNext, 4)
  assert.equal(s2.courts.length, 1)
  assert.equal(s2.badgeText, 'Court 1 Full (4/4)')

  // 3) 5 players -> 1 Court Full + 1 on Waitlist (3 left for Court 2)
  const s3 = padel.computePadelCourtState(makeRsvps(['p1', 'p2', 'p3', 'p4', 'p5']), 0, names, 'p1')
  assert.equal(s3.fullCourts, 1)
  assert.equal(s3.waitlistCount, 1)
  assert.equal(s3.nextCourtNo, 2)
  assert.equal(s3.neededForNext, 3)
  assert.equal(s3.badgeKind, 'multi')

  // 4) 8 players -> 2 Courts Full (8/8)
  const s4 = padel.computePadelCourtState(makeRsvps(['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8']), 0, names, 'p1')
  assert.equal(s4.fullCourts, 2)
  assert.equal(s4.waitlistCount, 0)
  assert.equal(s4.courts.length, 2)
  assert.equal(s4.badgeText, '2 Courts Full (8/8)')
})

// ── 6. Static site & syntax sanity checks ────────────────────────────────

test('HTML and JS files have no ghost spinner classes, UTC date bugs, or broken local references', () => {
  const htmlFiles = fs.readdirSync(ROOT).filter(f => f.endsWith('.html')).sort()
  const jsFiles   = fs.readdirSync(path.join(ROOT, 'js')).filter(f => f.endsWith('.js')).sort()

  for (const f of htmlFiles) {
    const text = fs.readFileSync(path.join(ROOT, f), 'utf8')
    assert.ok(!text.includes('loading-spinner'), `${f} still references undefined .loading-spinner`)
    assert.ok(!text.includes("toISOString().split('T')[0]"), `${f} still uses UTC toISOString() date slicing`)

    // Strip inline <script> bodies before scanning HTML href/src attributes so
    // JS template strings like src="${esc(b.src)}" aren't treated as paths.
    const markupOnly = text.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, tag =>
      tag.match(/^<script\b[^>]*>/i)[0] + '</script>'
    )
    for (const m of markupOnly.matchAll(/(?:href|src)="([^"#?]+)(?:\?[^"]*)?"/g)) {
      const ref = m[1]
      if (!ref || /^(https?:|mailto:|data:|javascript:|#)/i.test(ref)) continue
      assert.ok(fs.existsSync(path.join(ROOT, ref)), `${f} references missing local file: ${ref}`)
    }

    // Syntax-check every inline <script type="module"> block with Node
    for (const m of text.matchAll(/<script\s+type="module">([\s\S]*?)<\/script>/gi)) {
      const src = m[1]
      const tmp = path.join('/tmp', `wbp-syntax-${f}.mjs`)
      fs.writeFileSync(tmp, src, 'utf8')
      try {
        execFileSync(process.execPath, ['--check', tmp], { stdio: 'pipe' })
      } finally {
        fs.unlinkSync(tmp)
      }
    }
  }

  for (const f of jsFiles) {
    const full = path.join(ROOT, 'js', f)
    const text = fs.readFileSync(full, 'utf8')
    assert.ok(!text.includes("toISOString().split('T')[0]"), `js/${f} still uses UTC toISOString() date slicing`)
    // Syntax check every JS file with node --check
    execFileSync(process.execPath, ['--check', full], { stdio: 'pipe' })
  }

  // Syntax-check service worker too
  execFileSync(process.execPath, ['--check', path.join(ROOT, 'sw.js')], { stdio: 'pipe' })

  // No personal Gmail addresses committed in public SQL files
  const sqlDir = path.join(ROOT, 'sql')
  if (fs.existsSync(sqlDir)) {
    for (const f of fs.readdirSync(sqlDir).filter(f => f.endsWith('.sql'))) {
      const sqlText = fs.readFileSync(path.join(sqlDir, f), 'utf8')
      assert.ok(!/@gmail\.com/i.test(sqlText), `sql/${f} contains a personal @gmail.com address`)
    }
  }

  // stamp-assets.py must report 0 files needing updates
  const stampOut = execFileSync('python3', [path.join(ROOT, 'scripts/stamp-assets.py')], { encoding: 'utf8' })
  assert.match(stampOut, /0 file\(s\) updated/, `asset fingerprints are out of date:\n${stampOut}`)
})
