// =============================================
//  Write-ups — one renderer, two places to put it
// =============================================
//  The home page shows the newest write-up while it is still the current
//  news; writeups.html prints the lot. Both draw the same panel from the
//  same function, so an archived write-up is not a second, slightly
//  different rendering of the one that was on the front page.
//
//  The only difference is the photograph behind the words. On the home
//  page the panel sits over the league's rotating banner shots, started
//  by the page itself; in the archive it keeps its plain gradient, since
//  a dozen cross-fading panels down one page is a fairground, not a
//  record. The picture of the night is printed below the words either
//  way, which is the point of it.

import { escapeHtml as esc } from './supabase-client.js?v=2d21059e'
import { WRITEUPS } from '../writeups/writeups-data.js?v=1e6b95b3'

export { WRITEUPS }

/**
 * How long a write-up can lead the home page with no newer pairings
 * posted. The normal way one steps down is the next week's schedule going
 * up; this is the backstop for when that never happens -- the last
 * write-up of a season would otherwise still be the lead item in July.
 */
export const MAX_AGE_DAYS = 21

/** Local YYYY-MM-DD, matching the rest of the site's date handling. */
function today() {
  const d = new Date()
  const pad = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** Newest first, whatever order the file happens to be written in. */
export function allWriteups() {
  return [...WRITEUPS].sort((a, b) => (a.played_on < b.played_on ? 1 : -1))
}

/**
 * The write-up the home page should lead with, or null.
 *
 * `latestScheduledOn` is the most recent night the scheduler has posted,
 * or null if nothing is up. A night newer than the write-up means the
 * league has moved on: the write-up is last week's news and belongs in
 * the archive rather than at the top of the front page.
 *
 * Passing undefined -- "we have not looked yet" -- returns null, so the
 * panel is never drawn and then pulled away a moment later.
 */
export function currentWriteup(latestScheduledOn) {
  if (latestScheduledOn === undefined) return null

  const w = allWriteups()[0]
  if (!w) return null

  if (latestScheduledOn && latestScheduledOn > w.played_on) return null

  const age = (Date.parse(today() + 'T12:00:00') -
               Date.parse(w.played_on + 'T12:00:00')) / 86400000
  if (age > MAX_AGE_DAYS) return null

  return w
}

/**
 * One write-up as a panel. `link` adds the line through to the archive,
 * which the home page wants and the archive itself does not.
 */
export function writeupHtml(w, { link = false } = {}) {
  return `
    <section class="writeup">
      <div class="writeup-inner">
        ${w.kicker ? `<div class="writeup-kicker">${esc(w.kicker)}</div>` : ''}
        ${w.title  ? `<h2 class="writeup-title">${esc(w.title)}</h2>` : ''}
        ${(w.body || []).map(t => `<p class="writeup-body">${esc(t)}</p>`).join('')}
        ${w.photo?.src ? `
          <figure class="writeup-figure">
            <img class="writeup-photo" src="${esc(w.photo.src)}"
                 alt="${esc(w.photo.alt || '')}"
                 width="${Number(w.photo.width) || 1400}"
                 height="${Number(w.photo.height) || 646}"
                 loading="lazy" decoding="async">
            ${w.photo.caption ? `<figcaption class="writeup-caption">${esc(w.photo.caption)}</figcaption>` : ''}
          </figure>` : ''}
        ${w.footer ? `<p class="writeup-footer">${esc(w.footer)}</p>` : ''}
        ${link && allWriteups().length > 1
          ? `<p class="writeup-more"><a href="writeups.html">Past write-ups &rarr;</a></p>`
          : ''}
      </div>
    </section>`
}
