// =============================================
//  Calendar export (.ics) for a scheduled court
// =============================================
//  Generates a standards-compliant RFC 5545 iCalendar file for one match
//  night court so a member can tap once on their phone and drop the club,
//  start time, and four players straight into Apple/Google/Outlook Calendar.

const DEFAULT_DURATION_MINS = 90

/**
 * Parses a human time string like "7:00 PM", "7:30pm", or "19:00" into
 * { hour, minute } in 24-hour clock. Defaults to 19:00 (7:00 PM).
 */
export function parseTime12(raw) {
  const s = String(raw || '').trim()
  const m = s.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i)
  if (!m) return { hour: 19, minute: 0 }
  let hour = parseInt(m[1], 10)
  const minute = m[2] ? parseInt(m[2], 10) : 0
  const mer = m[3]?.toLowerCase()
  if (mer === 'pm' && hour < 12) hour += 12
  if (mer === 'am' && hour === 12) hour = 0
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return { hour: 19, minute: 0 }
  return { hour, minute }
}

function icsEscape(str) {
  return String(str ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
}

function pad2(n) {
  return String(n).padStart(2, '0')
}

function formatLocalStamp(y, m, d, hour, minute) {
  return `${y}${pad2(m)}${pad2(d)}T${pad2(hour)}${pad2(minute)}00`
}

/**
 * Builds an RFC 5545 .ics calendar file string for one scheduled court.
 * Uses America/New_York local wall time with a compact VTIMEZONE block so
 * Apple Calendar, Google Calendar, and Outlook all place it at the exact
 * league start time regardless of viewer timezone.
 */
export function buildCourtIcs({
  playedOn,
  courtNo = 1,
  location = 'Woodway CC',
  time = '7:00 PM',
  team1 = [],
  team2 = [],
  durationMins = DEFAULT_DURATION_MINS
}) {
  const [y, mo, da] = String(playedOn || '').split('-').map(Number)
  if (!y || !mo || !da) throw new Error('Invalid playedOn date')

  const { hour, minute } = parseTime12(time)
  const totalStart = hour * 60 + minute
  const totalEnd   = totalStart + durationMins
  const endDate    = new Date(Date.UTC(y, mo - 1, da, 0, totalEnd, 0))
  const ey = endDate.getUTCFullYear()
  const em = endDate.getUTCMonth() + 1
  const ed = endDate.getUTCDate()
  const eh = endDate.getUTCHours()
  const en = endDate.getUTCMinutes()

  const startStr = formatLocalStamp(y, mo, da, hour, minute)
  const endStr   = formatLocalStamp(ey, em, ed, eh, en)
  const stampUtc = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')

  const loc = String(location || 'Woodway CC').trim() || 'Woodway CC'
  const t1  = (team1 || []).filter(Boolean).join(' & ')
  const t2  = (team2 || []).filter(Boolean).join(' & ')
  const matchup = t1 && t2 ? `${t1} vs ${t2}` : 'WBP Paddle Match'

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//WBP League//Paddle Tennis Schedule//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VTIMEZONE',
    'TZID:America/New_York',
    'BEGIN:DAYLIGHT',
    'TZOFFSETFROM:-0500',
    'TZOFFSETTO:-0400',
    'TZNAME:EDT',
    'DTSTART:19700308T020000',
    'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU',
    'END:DAYLIGHT',
    'BEGIN:STANDARD',
    'TZOFFSETFROM:-0400',
    'TZOFFSETTO:-0500',
    'TZNAME:EST',
    'DTSTART:19701101T020000',
    'RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU',
    'END:STANDARD',
    'END:VTIMEZONE',
    'BEGIN:VEVENT',
    `UID:wbp-${playedOn}-court-${courtNo}@wbpleague.com`,
    `DTSTAMP:${stampUtc}`,
    `DTSTART;TZID=America/New_York:${startStr}`,
    `DTEND;TZID=America/New_York:${endStr}`,
    `SUMMARY:${icsEscape(`WBP Paddle — Court ${courtNo} (${loc})`)}`,
    `LOCATION:${icsEscape(`${loc}, Darien, CT`)}`,
    `DESCRIPTION:${icsEscape(`${matchup}\nhttps://wbpleague.com/`)}`,
    'END:VEVENT',
    'END:VCALENDAR',
    ''
  ]
  return lines.join('\r\n')
}

/** Triggers a browser download / iOS Calendar open for one scheduled court. */
export function downloadCourtIcs(opts) {
  const ics  = buildCourtIcs(opts)
  const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' })
  const url  = URL.createObjectURL(blob)
  const a    = document.createElement('a')
  a.href     = url
  a.download = `wbp-${opts.playedOn}-court-${opts.courtNo || 1}.ics`
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const CALENDAR_FEED_HOST = 'htmrvfkaudpevmzgteyh.supabase.co'

/**
 * Builds personal "My Matches" subscribable calendar URLs for one member.
 */
export function calendarFeedUrls(memberId) {
  const id = encodeURIComponent(String(memberId || '').trim())
  const path = `${CALENDAR_FEED_HOST}/functions/v1/calendar-feed?member=${id}`
  const httpsUrl  = `https://${path}`
  const webcalUrl = `webcal://${path}`
  const googleUrl = `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcalUrl)}`
  return { httpsUrl, webcalUrl, googleUrl }
}

function getOrCreateCalModal(member) {
  let dlg = document.getElementById('cal-feed-modal')
  if (dlg) dlg.remove()

  const { httpsUrl, webcalUrl } = calendarFeedUrls(member.id)

  dlg = document.createElement('dialog')
  dlg.id = 'cal-feed-modal'
  dlg.className = 'padel-modal'
  dlg.innerHTML = `
    <div class="padel-modal-head">
      <div>
        <div class="padel-modal-title">&#128197; Subscribe to My Matches</div>
        <div class="padel-modal-sub">Auto-syncs your scheduled Monday courts &amp; League Padel matches.</div>
      </div>
      <button type="button" class="padel-modal-close" id="cal-feed-close" aria-label="Close">&times;</button>
    </div>
    <div class="padel-modal-body">
      <p class="cal-feed-desc">
        Only <strong>your</strong> matches appear on your calendar, and any time, club, or sub changes update automatically.
      </p>
      <div class="cal-feed-btns">
        <a href="${webcalUrl}" class="btn btn-primary cal-feed-btn">
          &#127822; Apple Calendar (iPhone / Mac)
        </a>
        <button type="button" class="btn btn-secondary cal-feed-btn" id="cal-feed-copy">
          &#128203; Copy Calendar Feed URL (Google / Outlook)
        </button>
      </div>
      <div class="cal-feed-copied" id="cal-feed-copied" aria-live="polite"></div>
      <div class="cal-feed-note">
        <strong>Google Calendar (Android / Gmail):</strong>
        <ol class="push-steps" style="margin-top:0.35rem;margin-bottom:0.65rem;">
          <li>Tap <strong>Copy Calendar Feed URL</strong> above.</li>
          <li>On a computer, open <strong>calendar.google.com</strong> (on Android, use a Chrome <strong>Incognito tab</strong> with <strong>Desktop site</strong> checked).</li>
          <li>Go to <strong>&#9881; Settings &rarr; Add calendar &rarr; From URL</strong>, paste the link, and tap <strong>Add calendar</strong>.</li>
          <li>In the Google Calendar app, open <strong>Settings &rarr; Show more</strong>, tap <strong>WBP League</strong>, and turn <strong>Sync</strong> ON.</li>
        </ol>
        <strong>Outlook (Work / Personal):</strong>
        <ol class="push-steps" style="margin-top:0.35rem;">
          <li>Tap <strong>Copy Calendar Feed URL</strong> above.</li>
          <li>In a browser, open <strong>outlook.office.com</strong> (work) or <strong>outlook.live.com</strong> (personal) and go to <strong>Calendar</strong>.</li>
          <li>Click <strong>Add calendar &rarr; Subscribe from web</strong>, paste the link, name it <strong>WBP League</strong>, and click <strong>Import</strong> &mdash; it syncs automatically to the Outlook phone app.</li>
        </ol>
      </div>
    </div>
  `
  document.body.appendChild(dlg)

  const close = () => dlg.close()
  dlg.querySelector('#cal-feed-close').addEventListener('click', close)
  dlg.addEventListener('click', e => { if (e.target === dlg) close() })

  const copyBtn = dlg.querySelector('#cal-feed-copy')
  const copiedEl = dlg.querySelector('#cal-feed-copied')
  copyBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(httpsUrl)
      copiedEl.textContent = '\u2713 Link copied! Paste it into Outlook or Google Calendar \u2192 From URL.'
    } catch {
      window.prompt('Copy your personal calendar feed URL:', httpsUrl)
    }
  })

  return dlg
}

/**
 * Renders a compact "Auto-sync my matches to calendar" strip on the home page
 * for a signed-in member.
 */
export function renderCalendarFeedStrip(container, member) {
  if (!container || !member?.id) return
  container.innerHTML = `
    <div class="push-status-strip">
      <span>&#128197; Auto-sync <strong>my matches</strong> to your phone calendar.</span>
      <button type="button" class="push-link-btn" id="home-cal-subscribe">Subscribe</button>
    </div>`
  container.querySelector('#home-cal-subscribe')?.addEventListener('click', () => {
    getOrCreateCalModal(member).showModal()
  })
}
