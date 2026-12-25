import { kel } from "../helper/kel"
import sdate from "../helper/sdate"
import xhr from "../helper/xhr"
import db from "./db"

// Status online sungguhan di frontend:
// - heartbeat ke server tiap 30 detik (tab terbuka = online),
// - polling status teman tiap 30 detik, keduanya jeda saat tersembunyi,
// - event WebSocket "presence" untuk update instan se-instance.
// Titik hijau = online, abu-abu = offline.
export interface PresenceInfo {
  online: boolean
  lastSeen?: number
}

const state = new Map<string, PresenceInfo>()
let started = false
let heartbeatTimer: number | undefined
let pollTimer: number | undefined

export function presenceText(info?: PresenceInfo): string {
  if (info?.online) return "Online"
  if (!info?.lastSeen) return "Offline"
  const ts = info.lastSeen
  const diff = Date.now() - ts
  if (diff < 60000) return "Terakhir terlihat baru saja"
  if (sdate.sameday(Date.now(), ts)) return `Terakhir terlihat ${sdate.time(ts)}`
  if (sdate.sameday(Date.now() - 86400000, ts)) return `Terakhir terlihat kemarin ${sdate.time(ts)}`
  return `Terakhir terlihat ${sdate.datetime(ts)}`
}

export function knownPresence(uid: string): PresenceInfo {
  return state.get(uid) || { online: false }
}

export function presenceDot(uid: string): HTMLSpanElement {
  const dot = kel("span", "presence-dot")
  dot.dataset.presenceUid = uid
  dot.title = presenceText(knownPresence(uid))
  if (knownPresence(uid).online) dot.classList.add("online")
  return dot
}

export function applyPresence(uid: string, online: boolean, lastSeen?: number): void {
  const prev = state.get(uid)
  const info: PresenceInfo = { online, lastSeen: lastSeen || prev?.lastSeen }
  state.set(uid, info)
  // Polling status sering mengembalikan nilai yang sama; lewati sentuhan
  // DOM dan loop daftar chat bila tidak ada perubahan berarti.
  if (prev && prev.online === online && Math.abs((info.lastSeen || 0) - (prev.lastSeen || 0)) < 30000) return
  document.querySelectorAll<HTMLElement>(`[data-presence-uid="${uid}"]`).forEach((dot) => {
    dot.classList.toggle("online", online)
    dot.title = presenceText(info)
  })
  document.querySelectorAll<HTMLElement>(`[data-presence-text="${uid}"]`).forEach((el) => {
    el.innerText = el.dataset.mood ? `${presenceText(info)} · ${el.dataset.mood}` : presenceText(info)
    el.classList.toggle("is-online", online)
    el.classList.toggle("is-offline", !online)
  })
  db.c.forEach((chat) => {
    chat.u.forEach((usr) => {
      if (usr.id === uid) {
        usr.online = online
        if (info.lastSeen) usr.lastSeen = info.lastSeen
      }
    })
    if (chat.r.type === "user" && chat.r.id === uid) {
      chat.r.online = online
      if (info.lastSeen) chat.r.lastSeen = info.lastSeen
    }
  })
  db.me.req?.forEach((usr) => {
    if (usr.id === uid) {
      usr.online = online
      if (info.lastSeen) usr.lastSeen = info.lastSeen
    }
  })
}

function seedFromDb(): void {
  db.c.forEach((chat) => {
    chat.u.forEach((usr) => {
      if (typeof usr.online === "boolean") applyPresence(usr.id, usr.online, usr.lastSeen)
    })
    if (chat.r.type === "user" && typeof chat.r.online === "boolean") {
      applyPresence(chat.r.id, chat.r.online, chat.r.lastSeen)
    }
  })
}

function collectIds(): string[] {
  const ids = new Set<string>()
  db.c.forEach((chat) => chat.u.forEach((usr) => ids.add(usr.id)))
  db.me.req?.forEach((usr) => ids.add(usr.id))
  document.querySelectorAll<HTMLElement>("[data-presence-uid]").forEach((el) => {
    if (el.dataset.presenceUid) ids.add(el.dataset.presenceUid)
  })
  ids.delete(db.me.id)
  return [...ids].slice(0, 100)
}

async function heartbeat(): Promise<void> {
  if (document.visibilityState === "hidden") return
  await xhr.post("/x/account/presence", { state: "online" }).catch(() => null)
}

async function poll(): Promise<void> {
  if (document.visibilityState === "hidden") return
  const ids = collectIds()
  if (!ids.length) return
  const res = await xhr.get(`/x/account/presence?ids=${encodeURIComponent(ids.join(","))}`).catch(() => null)
  const presence = res?.data?.presence as { [uid: string]: PresenceInfo } | undefined
  if (!presence) return
  Object.entries(presence).forEach(([uid, info]) => applyPresence(uid, Boolean(info.online), info.lastSeen))
}

function sendOffline(): void {
  try {
    const body = JSON.stringify({ state: "offline" })
    if (navigator.sendBeacon) {
      navigator.sendBeacon("/x/account/presence", new Blob([body], { type: "application/json" }))
    } else {
      void fetch("/x/account/presence", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        keepalive: true
      })
    }
  } catch {
    // Abaikan: jendela heartbeat server akan menandai offline sendiri.
  }
}

export function startPresence(): void {
  seedFromDb()
  if (started) {
    void heartbeat()
    void poll()
    return
  }
  started = true
  void heartbeat()
  void poll()
  // Jendela online server 90 dtk: heartbeat 30 dtk aman dari flicker
  // offline, status 30 dtk cukup (event WebSocket memberi update
  // instan se-instance). Interval dilonggarkan demi hemat CPU Vercel.
  heartbeatTimer = window.setInterval(() => void heartbeat(), 30000)
  pollTimer = window.setInterval(() => void poll(), 30000)
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      void heartbeat()
      void poll()
    }
  })
  window.addEventListener("pagehide", sendOffline)
}

export function stopPresenceTimers(): void {
  if (heartbeatTimer) window.clearInterval(heartbeatTimer)
  if (pollTimer) window.clearInterval(pollTimer)
  started = false
}

export function refreshPresence(): void {
  if (!started) return
  void heartbeat()
  void poll()
}
