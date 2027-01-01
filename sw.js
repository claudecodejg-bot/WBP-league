// =============================================
//  Service worker — installability & push alerts
// =============================================
// Handles two jobs:
//   1. Installability (Android/Chrome require a fetch handler for the
//      "Install app" prompt). It deliberately caches NOTHING — standings,
//      results, and availability change every week, and serving stale data
//      would be worse than showing nothing.
//   2. Web Push notifications — displays league announcements and court
//      postings on the lock screen and opens the right page when tapped.

self.addEventListener('install', () => self.skipWaiting())

self.addEventListener('activate', event => event.waitUntil(self.clients.claim()))

self.addEventListener('fetch', () => {
  // No respondWith() — every request goes straight to the network.
})

self.addEventListener('push', event => {
  let data = {
    title: 'WBP League',
    body: 'New update from Weed Beach Paddle.',
    url: 'index.html',
    tag: 'wbp-alert',
  }

  if (event.data) {
    try {
      const parsed = event.data.json()
      if (parsed && typeof parsed === 'object') {
        data = { ...data, ...parsed }
      }
    } catch {
      const text = event.data.text()
      if (text) data.body = text
    }
  }

  event.waitUntil(
    self.registration.showNotification(data.title || 'WBP League', {
      body: data.body || '',
      icon: 'icons/icon-192.png',
      badge: 'icons/icon-192.png',
      tag: data.tag || 'wbp-alert',
      data: { url: data.url || 'index.html' },
    })
  )
})

self.addEventListener('notificationclick', event => {
  event.notification.close()

  const rawUrl = event.notification?.data?.url || 'index.html'
  const safePath = /^[a-z0-9_-]+\.html(\?[a-z0-9_=&%-]*)?(#[a-z0-9_-]+)?$/i.test(rawUrl)
    ? rawUrl
    : 'index.html'
  const targetUrl = new URL(safePath, self.registration.scope).href

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clientList => {
      for (const client of clientList) {
        if (client.url.startsWith(self.registration.scope) && 'focus' in client) {
          if ('navigate' in client) {
            return client.navigate(targetUrl).then(c => (c ? c.focus() : client.focus()))
          }
          return client.focus()
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl)
      }
    })
  )
})
