// =============================================
//  League configuration — single source of truth
//  Update these once per season instead of editing
//  every page individually.
// =============================================

// The active season, in the format stored in the database
// (matches.season and member_seasons.season).
export const CURRENT_SEASON = '2026-27'

// First day of the current season (YYYY-MM-DD string). Used by the
// scheduler to scope "this season" match history. This is the first
// Monday that counts — the September/early-October warm-ups are played
// off the record and are deliberately outside it.
export const SEASON_START = '2026-10-12'

// Last day of the current season. Availability and the scheduler
// stop showing weeks after this date. (Last Monday of March 2027.)
export const SEASON_END = new Date('2027-03-29T23:59:59')

// ── Availability window ─────────────────────────────────────────────────
// Which Mondays the availability page collects responses for right now.
// The season runs through March, but we only ask people to commit a few
// weeks ahead. Extend AVAILABILITY_END when you want the next block of
// weeks to open up.
export const AVAILABILITY_START = '2026-10-12'
export const AVAILABILITY_END   = '2027-03-15'   // opened to mid-March, 8 Dec 2026

// The hour on match night when tonight stops being a night to put your name
// down for. Matches start at 7; by 8 the courts are settled and whoever is
// playing is already on them, so asking is pointless and the tally beside it
// is reading out a night in progress. Local time, 24-hour.
export const AVAILABILITY_CUTOFF_HOUR = 20

// Weeks played before the season officially counts. Matches in these weeks
// are warm-ups; we still collect availability so courts can be organised.
// Listed as YYYY-MM-DD Mondays.
export const UNOFFICIAL_WEEKS = ['2026-09-21', '2026-09-28', '2026-10-05']

// ── Season opener ───────────────────────────────────────────────────────
// Drives the countdown on the home page. Play starts 21 September, but the
// first three Mondays are warm-ups, so this counts down to the first match
// that actually goes on the record: 7pm, Monday 12 October.
export const NEXT_SEASON_LABEL = '2026-27'
export const NEXT_SEASON_START = new Date('2026-10-12T19:00:00')

// ── First-place eligibility ─────────────────────────────────────────────
// To hold top spot a player must have played at least 4 matches and have
// played within the past 6 weeks. That check is dormant until this date:
// early in the season nobody has four matches yet, so applying it would
// demote leaders for no meaningful reason. From January it starts to mean
// something — by then anyone near the top has had a full run of Mondays.
export const ELIGIBILITY_START = new Date('2027-01-01T00:00:00')

// ── Holding top spot ────────────────────────────────────────────────────
// How many matches a player needs before they can sit at the top of a
// table. One good night should not win a season: a guest filling in once
// and taking their only match 6-0 6-0 scores a perfect 8.00, which was
// leaving one-match players on top of finished seasons for ever.
export const MIN_RANKED_MATCHES = 4

// ── Seeding a new season ────────────────────────────────────────────────
// How many matches a season must contain before its final rank is trusted
// as a player's carry-over seed. A one- or two-match season says very
// little: Napolitano finished 2025-26 on 2.61 from three matches, having
// won the championship. Below this threshold we walk back to the most
// recent season with enough matches to mean something.
export const MIN_SEED_MATCHES = 4

// ── Breaking news ───────────────────────────────────────────────────────
// A loud temporary panel on the home page, between the season banner and
// the courts. Deliberately one constant and not markup: it goes up and
// comes down by editing this object, and setting it to null removes it
// from the page entirely with nothing left behind to find later.
//
// `body` is an array of paragraphs. `footer` is the small italic
// sign-off. Everything is escaped before it is written, so no HTML.
export const BREAKING_NEWS = {
  theme:    'announce',
  kicker:   'Happy New Year · New Feature',
  headline: 'Schedule a League Padel Match!',
  sub:      'Now Live on WBP League',
  body: [
    'Happy New Year, fellas! A few of us have been playing Padel, so we\u2019ve added a pickup-game scheduler right here on the home page.',
    'Tap \u201cSchedule a League Padel Match\u201d below, pick a date, time, and club (The Sports Haus or Ox Ridge), and it posts straight to the site and sends a phone alert to the league.',
    'The first 4 players lock in Court 1 \u2014 and if 4 more join the waitlist, we spin up Court 2 (and so on). Make sure to tap \u201cEnable Alerts\u201d below so you get pinged when games pop up!'
  ],
  cta:    { label: 'Go to League Padel \u2193', href: '#padel-games' },
  footer: 'See you on the courts in 2027!'
}

// Dates (YYYY-MM-DD) whose scheduled night was canceled so pairings and
// betting boards for that night stay hidden even if a schedule row exists.
export const CANCELED_NIGHTS = ['2026-12-14', '2026-12-28']

// ── The write-ups ─────────────────────────────────────────────
// They used to live here as a single WEEKLY_WRITEUP that had to be taken
// down by hand. They are now an archive in writeups/writeups-data.js, and
// the home page shows whichever one is still current. Nothing about them
// belongs in this file, which is season settings.


// ── Holiday banner ──────────────────────────────────────────────────────
// A seasonal image across the top of the home page, directly under the
// season panel. Same deal as BREAKING_NEWS above: it goes up and comes
// down by editing this object, and setting it to null removes it from
// the page entirely. `alt` is read aloud by screen readers and shown if
// the image fails to load, so it describes the picture rather than
// repeating the greeting.
//
// `until` is the last day it appears, inclusive, in the viewer's own
// timezone. It takes itself down overnight with nobody doing anything,
// which is the point: a banner that needs a human or a scheduler to
// remember it is a banner still up at Christmas. After that date the
// panel stops rendering and this whole object, the image in banners/ and
// the .holiday rules in css/style.css can be deleted at leisure.
// `portrait` is for a photograph taller than it is wide: it is held to a
// column down the middle of the page instead of running full width, so a
// phone picture does not push the whole home page off the screen.
//
// `hotspot` is optional and puts one tappable spot on the picture. x and
// y are percentages of the image rather than pixels, so the spot stays
// where it was put at every screen size. `says` is what pops out of it.
//
// To take this down: set the whole thing back to null. The picture in
// banners/ and the .holiday rules in css/style.css can then be deleted
// at leisure.
// Taken down 1 Dec 2026 at the owner's request, and the picture deleted
// from banners/. The .holiday rules in css/style.css and the renderer in
// index.html stay put, so the next one is this object again:
//
//   export const HOLIDAY_BANNER = {
//     src: 'banners/whatever.jpg',
//     alt: 'describe the picture, not the greeting',
//     caption: 'Merry Christmas from the WBP League',
//     until: '2026-12-26',
//     portrait: true,          // taller than it is wide
//     width: 693, height: 1500,
//     hotspot: { x: 50, y: 62, label: 'Tap the jersey', says: 'something' }
//   }
export const HOLIDAY_BANNER = {
  src:      'banners/palm-desert-2026.jpg',
  alt:      'Sunny desert golf course collage reading Happy Holidays from Palm Desert! Best, The Commish',
  portrait: true,
  width:    1000,
  height:   1778
}

// ── Web Push Notifications (Phone App Alerts) ───────────────────────────
// Public VAPID key (safe to publish). The matching private key lives ONLY
// in Supabase Edge Function Secrets (VAPID_PRIVATE_KEY), never in git.
export const PUSH_VAPID_PUBLIC_KEY =
  'BANpN7N4MC9HIum1SaMUDZUqHtQ1vDsjlHmg1_CSQZeCo_kUJoR-uSQfMjplKhBEndcFua3lFF91pe_rrZMrr8g'
