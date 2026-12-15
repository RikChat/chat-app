import crypto from "crypto"
import webpush from "web-push"
import cfg from "./cfg"
import db from "./db"
import { fetchPresence } from "./presence"
import { NotificationEventB, PushSubscriptionB } from "../types/db.types"

type NotifyInput = Omit<NotificationEventB, "id" | "ts">

let vapidReady = false
let cachedPublicKey = ""

function base64url(buf: Buffer): string {
  return buf.toString("base64url")
}

function derivedVapidKeys(): { publicKey: string; privateKey: string } {
  const secret = cfg.SESSION_SECRET || process.env.BLOB_READ_WRITE_TOKEN || "rikfreechat-dev-secret-change-me"
  const digest = crypto.createHmac("sha256", secret).update("rik-free-chat-vapid-v1").digest()
  const order = BigInt("0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551")
  let scalar = (BigInt(`0x${digest.toString("hex")}`) % (order - BigInt(1))) + BigInt(1)
  const privateBytes = Buffer.alloc(32)
  for (let i = 31; i >= 0; i--) {
    privateBytes[i] = Number(scalar & BigInt(0xff))
    scalar >>= BigInt(8)
  }
  const ecdh = crypto.createECDH("prime256v1")
  ecdh.setPrivateKey(privateBytes)
  return {
    publicKey: base64url(ecdh.getPublicKey(undefined, "uncompressed")),
    privateKey: base64url(privateBytes)
  }
}

function ensureVapid(): string {
  if (vapidReady) return cachedPublicKey
  const keys =
    cfg.VAPID_PUBLIC_KEY && cfg.VAPID_PRIVATE_KEY
      ? { publicKey: cfg.VAPID_PUBLIC_KEY, privateKey: cfg.VAPID_PRIVATE_KEY }
      : derivedVapidKeys()
  webpush.setVapidDetails(cfg.VAPID_SUBJECT || "mailto:admin@rikfreechat.app", keys.publicKey, keys.privateKey)
  cachedPublicKey = keys.publicKey
  vapidReady = true
  return cachedPublicKey
}

export function vapidPublicKey(): string {
  return ensureVapid()
}

function validSubscription(input: unknown): PushSubscriptionB | null {
  const sub = input as Partial<PushSubscriptionB> | null
  if (!sub || typeof sub.endpoint !== "string" || !sub.keys) return null
  try {
    const url = new URL(sub.endpoint)
    if (url.protocol !== "https:") return null
  } catch {
    return null
  }
  if (typeof sub.keys.p256dh !== "string" || typeof sub.keys.auth !== "string") return null
  if (sub.keys.p256dh.length < 40 || sub.keys.auth.length < 10) return null
  return {
    endpoint: sub.endpoint,
    expirationTime: typeof sub.expirationTime === "number" ? sub.expirationTime : null,
    keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth }
  }
}

export function addPushSubscription(uid: string, input: unknown): boolean {
  const sub = validSubscription(input)
  if (!sub || !db.ref.u[uid]) return false
  const current = db.ref.u[uid].push || []
  db.ref.u[uid].push = [...current.filter((item) => item.endpoint !== sub.endpoint), sub].slice(-10)
  db.save("u")
  return true
}

export function removePushSubscription(uid: string, endpoint: unknown): boolean {
  if (!db.ref.u[uid] || typeof endpoint !== "string") return false
  db.ref.u[uid].push = (db.ref.u[uid].push || []).filter((item) => item.endpoint !== endpoint)
  db.save("u")
  return true
}

export function notificationEvents(uid: string, since: number): NotificationEventB[] {
  if (!db.ref.n) db.ref.n = {}
  return (db.ref.n[uid] || []).filter((event) => event.ts > since).slice(-50)
}

async function sendWebPush(uid: string, event: NotificationEventB): Promise<void> {
  const subs = db.ref.u[uid]?.push || []
  if (!subs.length) return
  ensureVapid()
  const payload = JSON.stringify({
    title: event.title,
    body: event.body,
    url: event.url,
    tag: event.tag,
    icon: "/web-app-manifest-192x192.png",
    badge: "/favicon-96x96.png",
    ts: event.ts
  })
  const dead = new Set<string>()
  await Promise.all(
    subs.map(async (sub) => {
      try {
        await webpush.sendNotification(sub, payload, {
          TTL: event.kind === "call" ? 60 : 60 * 60 * 24,
          urgency: event.kind === "call" || event.kind === "message" ? "high" : "normal"
        })
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode
        if (status === 404 || status === 410) dead.add(sub.endpoint)
        else console.error("web push gagal:", status || (err instanceof Error ? err.message : err))
      }
    })
  )
  if (dead.size && db.ref.u[uid]) {
    db.ref.u[uid].push = (db.ref.u[uid].push || []).filter((sub) => !dead.has(sub.endpoint))
    db.save("u")
  }
}

export async function notifyUser(uid: string, input: NotifyInput, forceWebPush = false): Promise<NotificationEventB | null> {
  if (!uid || !db.ref.u[uid]) return null
  if (!db.ref.n) db.ref.n = {}
  const event: NotificationEventB = {
    ...input,
    title: input.title.slice(0, 90),
    body: input.body.slice(0, 180),
    url: input.url.startsWith("/") ? input.url : "/app",
    id: `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
    ts: Date.now()
  }
  db.ref.n[uid] = [...(db.ref.n[uid] || []), event].slice(-100)
  db.save("n")

  // Heartbeat hanya berjalan saat tab/aplikasi terlihat. Bila penerima
  // sedang membuka aplikasi, toast in-app sudah cukup dan Web Push
  // dilewati agar tidak dobel. Event tetap disimpan untuk aplikasi Android,
  // yang menyaring sendiri saat aplikasi sedang di depan.
  let online = false
  if (!forceWebPush) {
    try {
      online = Boolean((await fetchPresence([uid]))[uid]?.online)
    } catch {
      online = false
    }
  }
  if (forceWebPush || !online) await sendWebPush(uid, event)
  return event
}
