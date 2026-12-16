import { clientsClaim } from 'workbox-core'
import { cleanupOutdatedCaches, matchPrecache, precacheAndRoute } from 'workbox-precaching'
import { registerRoute } from 'workbox-routing'
import { CacheFirst, NetworkFirst } from 'workbox-strategies'
import { ExpirationPlugin } from 'workbox-expiration'

clientsClaim()
cleanupOutdatedCaches()

const pageStrategy = new NetworkFirst({
  cacheName: 'workbills-pages',
  networkTimeoutSeconds: 3,
  plugins: [
    new ExpirationPlugin({
      maxEntries: 50,
      maxAgeSeconds: 60 * 60 * 24 * 7,
    }),
  ],
})

// Match navigations BEFORE precacheAndRoute so opening "/" or "/app" online
// immediately fetches the latest index.html while still falling back offline.
registerRoute(
  ({ request }) => request.mode === 'navigate' || request.destination === 'document',
  async args => {
    try {
      const response = await pageStrategy.handle(args)
      if (response) return response
    } catch {
      // Fall through to precached shell when offline
    }
    return (await matchPrecache('/index.html')) || Response.error()
  },
)

precacheAndRoute(self.__WB_MANIFEST)

registerRoute(
  /^https:\/\/fonts\.(?:googleapis|gstatic)\.com\/.*/i,
  new CacheFirst({
    cacheName: 'workbills-fonts',
    plugins: [
      new ExpirationPlugin({
        maxEntries: 20,
        maxAgeSeconds: 60 * 60 * 24 * 365,
      }),
    ],
  }),
)

self.addEventListener('sync', event => {
  if (event.tag !== 'workbills-offline-sync') return
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clients => {
      clients.forEach(client => client.postMessage({ type: 'WB_OFFLINE_SYNC' }))
    }),
  )
})

self.addEventListener('message', event => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting()
})
