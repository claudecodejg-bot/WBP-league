// =============================================
//  Web Push Notifications — client helpers
// =============================================
// Lets signed-in members opt their phone or desktop into WBP League
// push alerts (lock-screen notifications via the service worker).
//
// Platform notes:
//   - Android Chrome & desktop browsers support PushManager directly.
//   - iOS / iPadOS (16.4+) ONLY expose PushManager after the site has
//     been added to the Home Screen and opened from that icon.

import { supabase, escapeHtml as esc } from './supabase-client.js?v=f799637d'
import { PUSH_VAPID_PUBLIC_KEY } from './config.js?v=5aa34992'

const DISMISS_KEY  = 'wbpPushPromptDismissedAt'
const DISMISS_DAYS = 14

/**
 * Decodes a URL-safe Base64 VAPID public key into the Uint8Array expected
 * by `PushManager.subscribe({ applicationServerKey })`.
 */
export function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64  = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const raw = typeof atob === 'function'
    ? atob(base64)
    : Buffer.from(base64, 'base64').toString('binary')
  const out = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

/**
 * Validates that an alert destination is a relative same-site HTML page.
 */
export function safeAlertUrl(raw) {
  if (typeof raw !== 'string') return 'index.html'
  const trimmed = raw.trim()
  return /^[a-z0-9_-]+\.html(\?[a-z0-9_=&%-]*)?(#[a-z0-9_-]+)?$/i.test(trimmed) ? trimmed : 'index.html'
}

function defaultEnv() {
  const ua = typeof navigator !== 'undefined' ? (navigator.userAgent || '') : ''
  const isIOS = /iphone|ipad|ipod/i.test(ua) ||
    (typeof navigator !== 'undefined' && navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  const isStandalone = typeof window !== 'undefined' && (
    window.matchMedia?.('(display-mode: standalone)')?.matches ||
    window.navigator?.standalone === true
  )
  return {
    serviceWorker: typeof navigator !== 'undefined' && 'serviceWorker' in navigator,
    pushManager:   typeof window !== 'undefined' && 'PushManager' in window,
    notification:  typeof window !== 'undefined' && 'Notification' in window,
    permission:    typeof Notification !== 'undefined' ? Notification.permission : 'default',
    isIOS,
    isStandalone,
  }
}

/**
 * Pure platform capability check.
 * Returns: 'ready' | 'ios_needs_install' | 'denied' | 'unsupported'
 */
export function detectPushSupport(env = defaultEnv()) {
  if (env.isIOS && !env.isStandalone) return 'ios_needs_install'
  if (!env.serviceWorker || !env.pushManager || !env.notification) return 'unsupported'
  if (env.permission === 'denied') return 'denied'
  return 'ready'
}

async function ensureServiceWorker() {
  if (!('serviceWorker' in navigator)) return null
  const existing = await navigator.serviceWorker.getRegistration()
  if (!existing) {
    await navigator.serviceWorker.register('sw.js')
  }
  return navigator.serviceWorker.ready
}

export async function getLocalSubscription() {
  if (detectPushSupport() !== 'ready') return null
  try {
    const reg = await ensureServiceWorker()
    if (!reg?.pushManager) return null
    return await reg.pushManager.getSubscription()
  } catch {
    return null
  }
}

async function saveSubscriptionToDb(memberId, sub) {
  const json = sub.toJSON()
  const endpoint = json?.endpoint
  const p256dh   = json?.keys?.p256dh
  const auth     = json?.keys?.auth
  if (!endpoint || !p256dh || !auth) {
    throw new Error('Browser returned an incomplete push subscription.')
  }

  const { error } = await supabase
    .from('push_subscriptions')
    .upsert(
      {
        member_id:  memberId,
        endpoint,
        p256dh,
        auth,
        user_agent: (navigator.userAgent || '').slice(0, 240),
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'endpoint' }
    )

  if (error) {
    if (error.code === '42P01' || /push_subscriptions/i.test(error.message || '')) {
      throw new Error('Push alerts table not installed in Supabase yet.')
    }
    throw new Error(error.message || 'Could not save alert subscription.')
  }
}

/**
 * Requests Notification permission, subscribes this device via Web Push,
 * and saves the endpoint under the signed-in member's account.
 */
export async function subscribeDevice(memberId) {
  if (!PUSH_VAPID_PUBLIC_KEY) {
    throw new Error('Push alerts are not configured yet.')
  }
  const support = detectPushSupport()
  if (support === 'ios_needs_install') {
    throw new Error('On iPhone, add WBP League to your Home Screen first, then open it from the icon.')
  }
  if (support === 'unsupported') {
    throw new Error('This browser does not support push notifications.')
  }

  const permission = await Notification.requestPermission()
  if (permission !== 'granted') {
    throw new Error('Notifications were blocked. You can allow them in your browser/phone settings.')
  }

  const reg = await ensureServiceWorker()
  if (!reg?.pushManager) {
    throw new Error('Service worker is not ready yet. Reload and try again.')
  }

  let sub = await reg.pushManager.getSubscription()
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(PUSH_VAPID_PUBLIC_KEY),
    })
  }

  await saveSubscriptionToDb(memberId, sub)
  return sub
}

/**
 * Unsubscribes this device locally and removes its endpoint from Supabase.
 */
export async function unsubscribeDevice() {
  const sub = await getLocalSubscription()
  if (!sub) return
  const endpoint = sub.endpoint
  await sub.unsubscribe().catch(() => {})
  if (endpoint) {
    await supabase.from('push_subscriptions').delete().eq('endpoint', endpoint)
  }
}

function wasPromptDismissed() {
  try {
    const at = localStorage.getItem(DISMISS_KEY)
    if (!at) return false
    return (Date.now() - parseInt(at, 10)) < DISMISS_DAYS * 86400000
  } catch {
    return false
  }
}

function dismissPrompt() {
  try { localStorage.setItem(DISMISS_KEY, String(Date.now())) } catch {}
}

/**
 * Renders the home-page Phone Alerts card for a signed-in member.
 * Shows an opt-in CTA when off, iOS Home Screen instructions if opened
 * in mobile Safari, or a quiet status strip when already subscribed.
 */
export async function renderHomePushCard(container, member) {
  if (!container || !member || !PUSH_VAPID_PUBLIC_KEY) return

  const support = detectPushSupport()
  if (support === 'unsupported') {
    container.innerHTML = ''
    return
  }

  // If already subscribed on this device, keep the DB row fresh silently
  // and show a minimal one-line status strip.
  const existing = support === 'ready' ? await getLocalSubscription() : null
  if (existing) {
    // Best-effort silent refresh in case member switched accounts on this phone
    saveSubscriptionToDb(member.id, existing).catch(() => {})
    container.innerHTML = `
      <div class="push-status-strip">
        <span>&#128276; Phone alerts are <strong>on</strong> for this device.</span>
        <button type="button" class="push-link-btn" id="home-push-off">Turn off</button>
      </div>`
    container.querySelector('#home-push-off')?.addEventListener('click', async btn => {
      const el = btn.currentTarget
      el.disabled = true
      el.textContent = 'Turning off…'
      await unsubscribeDevice()
      try { localStorage.removeItem(DISMISS_KEY) } catch {}
      renderHomePushCard(container, member)
    })
    return
  }

  if (wasPromptDismissed()) {
    container.innerHTML = `
      <div class="push-status-strip">
        <span>&#128276; Phone alerts are off.</span>
        <button type="button" class="push-link-btn" id="home-push-reopen">Turn on</button>
      </div>`
    container.querySelector('#home-push-reopen')?.addEventListener('click', () => {
      try { localStorage.removeItem(DISMISS_KEY) } catch {}
      renderHomePushCard(container, member)
    })
    return
  }

  if (support === 'ios_needs_install') {
    container.innerHTML = `
      <div class="push-card">
        <div class="push-card-icon" aria-hidden="true">&#128276;</div>
        <div class="push-card-body">
          <div class="push-card-title">Get phone alerts for courts &amp; league news</div>
          <div class="push-card-sub">On iPhone, tap <strong>Share &rarr; Add to Home Screen</strong> first, then open WBP League from your Home Screen to turn on alerts.</div>
        </div>
        <button type="button" class="push-dismiss-btn" id="home-push-dismiss" aria-label="Dismiss">&times;</button>
      </div>`
    container.querySelector('#home-push-dismiss')?.addEventListener('click', () => {
      dismissPrompt()
      renderHomePushCard(container, member)
    })
    return
  }

  if (support === 'denied') {
    container.innerHTML = `
      <div class="push-status-strip">
        <span>&#128277; Notifications are blocked in this browser&rsquo;s settings.</span>
      </div>`
    return
  }

  // Ready to subscribe
  container.innerHTML = `
    <div class="push-card">
      <div class="push-card-icon" aria-hidden="true">&#128276;</div>
      <div class="push-card-body">
        <div class="push-card-title">Turn on phone alerts</div>
        <div class="push-card-sub">Get a quick pop-up when Monday courts are posted or there&rsquo;s league news.</div>
        <div class="push-card-msg" id="home-push-msg"></div>
      </div>
      <div class="push-card-actions">
        <button type="button" class="btn btn-primary push-enable-btn" id="home-push-on">Enable Alerts</button>
        <button type="button" class="push-dismiss-btn" id="home-push-dismiss" aria-label="Not now">&times;</button>
      </div>
    </div>`

  const msgEl = container.querySelector('#home-push-msg')
  container.querySelector('#home-push-dismiss')?.addEventListener('click', () => {
    dismissPrompt()
    renderHomePushCard(container, member)
  })
  container.querySelector('#home-push-on')?.addEventListener('click', async e => {
    const btn = e.currentTarget
    btn.disabled = true
    btn.textContent = 'Enabling…'
    msgEl.textContent = ''
    try {
      await subscribeDevice(member.id)
      renderHomePushCard(container, member)
    } catch (err) {
      btn.disabled = false
      btn.textContent = 'Enable Alerts'
      msgEl.textContent = err.message || 'Could not enable alerts.'
    }
  })
}
