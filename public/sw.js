self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting())
})

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim())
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
