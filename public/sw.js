self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting())
})

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== "rik-shell-v3").map((k) => caches.delete(k)))).then(() => self.clients.claim())
  )
})

// Mode offline: simpan kulit aplikasi (halaman /app + bundle) supaya
// aplikasi tetap terbuka tanpa internet dan pesan bisa masuk antrean.
// Data/API (/x/, /file/) tidak pernah dicache.
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url)
  if (event.request.method !== "GET" || url.origin !== self.location.origin) return
  if (url.pathname.startsWith("/x/") || url.pathname.startsWith("/file/")) return
  // Halaman iklan Adsterra tidak boleh dicache sebagai kulit aplikasi.
  if (url.pathname === "/adsterra-visitors.html") return
  const isShell = event.request.mode === "navigate" || url.pathname.startsWith("/bundle/") || url.pathname.startsWith("/assets/") || url.pathname.startsWith("/locales/")
  if (!isShell) return
  event.respondWith(
    caches.open("rik-shell-v3").then(async (cache) => {
      try {
        const fresh = await fetch(event.request, { cache: "no-store", credentials: "same-origin" })
        if (fresh.ok) cache.put(event.request.mode === "navigate" ? "/app" : event.request, fresh.clone())
        return fresh
      } catch (e) {
        const cached = await cache.match(event.request.mode === "navigate" ? "/app" : event.request)
        if (cached) return cached
        throw e
      }
    })
  )
})

self.addEventListener("push", (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch (e) {
    data = { body: event.data ? event.data.text() : "" }
  }
  const title = data.title || "RIK FREE CHAT"
  const options = {
    body: data.body || "Ada pemberitahuan baru.",
    icon: data.icon || "/web-app-manifest-192x192.png",
    badge: data.badge || "/favicon-96x96.png",
    tag: data.tag || "rikfreechat",
    renotify: true,
    timestamp: data.ts || Date.now(),
    data: { url: data.url || "/app" }
  }
  event.waitUntil(self.registration.showNotification(title, options))
})

self.addEventListener("notificationclick", (event) => {
  event.notification.close()
  const target = (event.notification.data && event.notification.data.url) || "/app"
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        const url = new URL(client.url)
        if (url.origin === self.location.origin) {
          if ("navigate" in client) client.navigate(target)
          return client.focus()
        }
      }
      return self.clients.openWindow(target)
    })
  )
})

self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(
    fetch("/x/notifications/vapid-public-key", { credentials: "same-origin" })
      .then((res) => res.json())
      .then((res) => {
        const publicKey = res && res.data && res.data.publicKey
        if (!publicKey) return null
        const padding = "=".repeat((4 - (publicKey.length % 4)) % 4)
        const base64 = (publicKey + padding).replace(/-/g, "+").replace(/_/g, "/")
        const raw = atob(base64)
        const key = new Uint8Array(raw.length)
        for (let i = 0; i < raw.length; i++) key[i] = raw.charCodeAt(i)
        return self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
      })
      .then((sub) => {
        if (!sub) return null
        return fetch("/x/notifications/subscribe", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ subscription: sub.toJSON() })
        })
      })
      .catch(() => null)
  )
})
