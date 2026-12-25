// Status online sungguhan: peta memori per instance, tanpa dependensi
// supaya aman diimpor dari helper/profile tanpa siklus modul.
// Kebenaran lintas instance Vercel ada di presence.ts (file kecil Blob).
export interface PresenceInfo {
  online: boolean
  lastSeen?: number
}

// 90 detik: heartbeat frontend tiap 30 detik, jadi user tidak flicker
// offline di antara heartbeat (hemat CPU Vercel).
export const ONLINE_WINDOW_MS = 90000

const store = new Map<string, { ts: number; offline?: boolean }>()

export function presenceTouch(uid: string): boolean {
  const prev = store.get(uid)
  const wasOnline = Boolean(prev && !prev.offline && Date.now() - prev.ts < ONLINE_WINDOW_MS)
  store.set(uid, { ts: Date.now() })
  return !wasOnline
}

export function presenceLeave(uid: string): boolean {
  const prev = store.get(uid)
  const wasOnline = Boolean(prev && !prev.offline && Date.now() - prev.ts < ONLINE_WINDOW_MS)
  store.set(uid, { ts: Date.now(), offline: true })
  return wasOnline
}

export function presenceOf(uid: string): PresenceInfo {
  const entry = store.get(uid)
  if (!entry) return { online: false }
  const online = !entry.offline && Date.now() - entry.ts < ONLINE_WINDOW_MS
  return { online, lastSeen: entry.ts }
}

export function presenceSeed(uid: string, ts: number, offline: boolean): void {
  const prev = store.get(uid)
  if (!prev || ts > prev.ts) store.set(uid, { ts, offline })
}
