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
export const BREAKING_NEWS = null

// ── This week's write-up ─────────────────────────────────────────
// A hand-written account of a match night, on a photograph of it, standing
// in for the home page's own recap of the night. One-off by design: while
// this is here the banner's "X beat Y 6-4, 6-3" summary is suppressed, and
// the day `until` passes BOTH this panel and that suppression end on their
// own, with nobody having to remember. The written word and the generated
// one saying the same thing twice on one page is the failure mode.
//
// To take it down early, or to go back to the generated recap: set this to
// null. The photograph in banners/ and the .writeup rules in css/style.css
// can then be deleted at leisure, or left for the next one.
//
// `body` is an array of paragraphs; `until` is the last day it shows,
// inclusive, in the viewer's own timezone. Everything is escaped before it
// is written, so no HTML — plain text, apostrophes and quotes included.
//
// `photo` is a picture of the night, printed below the words at full
// strength with its caption under it. It is not the panel's background:
// behind the words the league's own photographs rotate, the same set and
// the same way as the banner at the top of the page. A photograph worth
// looking at should not be read through.
export const WEEKLY_WRITEUP = {
  until:   '2026-12-13',
  kicker:  'From the Clubhouse',
  title:   'Monday, December 7',
  photo: {
    src:     'banners/night-2026-12-07.jpg',
    width:   1400,
    height:  646,
    alt:     'A night match under the lights at Wee Burn: two players at the net, two back on the baseline.',
    caption: 'Adams and Napolitano battling McGurren and Rayhill'
  },
  body: [
    `There was a little banter at Vinny's last night asking for a periodic write-up. Well, last night was a prime opportunity to highlight a fantastic night of paddle.`,

    `Starting on my court — Jay and I came out rolling and confident, only to be met by the immovable force of Luecke and Ridder. Ridder was solid all around, as usual, and Luecke played some of the best paddle I have seen him play. The highlight was him ripping three consecutive two-handed backhands right up the middle, winning the point on the third. It was impressive. They were victorious 6-4, 6-4.`,

    `The other two courts gave us the yin and the yang: one of the shortest matches of the night and one of the longest. We came off around 8:20 and court three was still going, Adams and Napolitano battling McGurren and Rayhill. It was so tense in the third set that from the Wee Burn clubhouse it almost looked like they were playing in slow motion, every shot placed with that much care to close the match out.`,

    `Dom and Benny found themselves at 5-3 in the third, and Benny promptly went down love-40 — then went supercharged, firing off his super spin serves to bring it back to deuce and win the match 6-3 in the third. Rumor has it Ben was on some sort of performance enhancing drug, his game was that on fire. Although there were allegations of hallucinating: he claimed Rayhill hit the ball twice on a winner down the middle, when in reality it was a classic Adams ginzu that shot at Brian's racquet and he was still able to get it down the middle. Everybody was wondering what Benny was on. On fire is all that was.`,

    `Finally, over on court 1, Brown and Rockman faced off against Walsh and Dolan. It was the shortest match of the night — they had all retired to the clubhouse by about 7:45, leaving the rest of us wondering what kind of carnage had ensued out there. Let's just say there were some displays of dominance, and Devo set the pace.`,

    `You would think Dolan would be the one setting Devo straight on strategy, but it turns out it was Devo setting Dolan straight, with the following: "Dolan, none of this spinny shots or slice trick shots! I want solid paddle out of you. If you try one of those trick cutters, I'm driving the next four consecutive balls I get!" Supposedly it worked. Dolan even admitted that on a couple of shots he was tempted to go for the trick cutters and just went solid down the middle instead — which proved the winning strategy, as the two took it 6-4, 6-3.`,

    `Great night of paddle, followed up by an excellent evening at Vinny's. Next week is looking promising: we currently have 13 available with two still unaccounted for. Maybe this is the week we get to four courts. Let's make it happen.`
  ]
}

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
export const HOLIDAY_BANNER = null
