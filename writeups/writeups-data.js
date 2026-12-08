// =============================================
//  The write-ups — one match night each, newest first
// =============================================
//  A hand-written account of a night, and the photograph it happened on.
//  This file is the whole archive: writeups.html prints all of them, and
//  the home page shows the newest one while it is still the current news.
//  Adding a new one is adding an entry at the TOP of this array. There is
//  nothing to take down and nothing to move afterwards.
//
//  WHEN THE HOME PAGE DROPS ONE
//  The newest write-up sits on the home page until the next week's
//  pairings are posted -- that is what makes it last week's news -- or
//  until it is MAX_AGE_DAYS old, whichever comes first. The age backstop
//  is there so a write-up posted on the last Monday of the season is not
//  still the lead item in July, when no new pairings are ever coming.
//  See js/writeups.js, which decides this, and the home page's panel.
//
//  FIELDS
//    played_on  the night it is about, YYYY-MM-DD. Drives the ordering
//               and the comparison against the posted schedule.
//    kicker     small caps line above the title. Optional.
//    title      the heading.
//    body       an array of paragraphs.
//    photo      { src, width, height, alt, caption } -- printed below the
//               words at full strength, not used as a background.
//               Resize to about 1400px wide before committing, in line
//               with the rest of the site's pictures:
//                 sips -Z 1400 -s format jpeg -s formatOptions 50 in.jpg --out writeups/YYYY-MM-DD.jpg
//    footer     optional small italic sign-off.
//
//  Everything is escaped before it is written to the page, so no HTML --
//  plain text, apostrophes and quotation marks included.

export const WRITEUPS = [
  {
    played_on: '2026-12-07',
    kicker:    'From the Clubhouse',
    title:     'Monday, December 7',
    photo: {
      src:     'writeups/2026-12-07.jpg',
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
]
