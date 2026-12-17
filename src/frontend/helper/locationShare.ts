import xhr from "./xhr"
import { ILocationF } from "../types/db.types"

// Sharelock: lokasi hanya diambil saat pengguna menekan kirim /
// memulai live location. Tidak ada pelacakan diam-diam.
export function getCurrentLocation(): Promise<ILocationF> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error("HP/browser ini tidak mendukung akses lokasi."))
      return
    }
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        resolve({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          acc: pos.coords.accuracy || undefined,
          ts: Date.now()
        }),
      (err) => {
        if (err.code === err.PERMISSION_DENIED)
          reject(new Error("Izin lokasi ditolak. Aktifkan izin lokasi untuk Rik Free Chat di pengaturan HP/browser, lalu coba lagi."))
        else if (err.code === err.TIMEOUT)
          reject(new Error("Lokasi belum ketemu. Pastikan GPS/lokasi HP menyala, lalu coba lagi di tempat yang lebih terbuka."))
        else reject(new Error("Lokasi tidak bisa diambil sekarang. Pastikan GPS/lokasi HP menyala, lalu coba lagi."))
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 }
    )
  })
}

type LiveSession = {
  roomtype: string
  roomid: string
  messageId: string
  liveUntil: number
}
const KEY = "rik_live_locations"
const watchers = new Map<string, { watchId: number; timer: number; session: LiveSession; lastSent: number; lastLat: number; lastLng: number }>()

function loadSessions(): LiveSession[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) || "[]")
    return Array.isArray(list) ? list.filter((s) => s && s.liveUntil > Date.now()) : []
  } catch {
    return []
  }
}
function saveSessions(): void {
  try {
    const list = [...watchers.values()].map((w) => w.session)
    if (list.length) localStorage.setItem(KEY, JSON.stringify(list))
    else localStorage.removeItem(KEY)
  } catch {
    // abaikan
  }
}

async function postUpdate(session: LiveSession, body: Record<string, unknown>): Promise<boolean> {
  if (!session.messageId || session.messageId.startsWith("tmp")) return false
  const res = await xhr.post(`/x/room/location/${session.roomtype}/${session.roomid}/${session.messageId}`, body).catch(() => null)
  return Boolean(res?.ok)
}

function distanceM(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const r = 6371000
  const dLat = ((lat2 - lat1) * Math.PI) / 180
  const dLng = ((lng2 - lng1) * Math.PI) / 180
  const a = Math.sin(dLat / 2) ** 2 + Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2
  return 2 * r * Math.asin(Math.sqrt(a))
}

export function startLiveLocation(session: LiveSession, getMessageId?: () => string): void {
  if (!navigator.geolocation || session.liveUntil <= Date.now()) return
  stopWatcher(session.messageId, false)
  const state = { watchId: 0, timer: 0, session, lastSent: 0, lastLat: 0, lastLng: 0 }
  const tick = () => {
    if (Date.now() >= session.liveUntil) {
      void stopLiveLocation(session.messageId, true)
      return
    }
    if (getMessageId) session.messageId = getMessageId()
  }
  state.timer = window.setInterval(tick, 5000)
  state.watchId = navigator.geolocation.watchPosition(
    (pos) => {
      if (getMessageId) session.messageId = getMessageId()
      const now = Date.now()
      const moved = distanceM(state.lastLat, state.lastLng, pos.coords.latitude, pos.coords.longitude)
      // Kirim tiap 15 detik, atau lebih cepat bila bergerak jauh.
      if (now - state.lastSent < 15000 && moved < 50) return
      state.lastSent = now
      state.lastLat = pos.coords.latitude
      state.lastLng = pos.coords.longitude
      void postUpdate(session, { lat: pos.coords.latitude, lng: pos.coords.longitude, acc: pos.coords.accuracy || undefined })
    },
    () => {
      // Izin dicabut / GPS mati di tengah live: berhenti diam-diam,
      // kartu akan menunjukkan live berakhir saat waktunya habis.
    },
    { enableHighAccuracy: true, timeout: 20000, maximumAge: 10000 }
  )
  watchers.set(session.messageId, state)
  saveSessions()
}

function stopWatcher(messageId: string, save = true): void {
  const state = watchers.get(messageId)
  if (!state) return
  navigator.geolocation?.clearWatch(state.watchId)
  window.clearInterval(state.timer)
  watchers.delete(messageId)
  if (save) saveSessions()
}

export async function stopLiveLocation(messageId: string, expired = false): Promise<void> {
  const state = watchers.get(messageId)
  const session = state?.session || loadSessions().find((s) => s.messageId === messageId)
  stopWatcher(messageId)
  // Sesi tersimpan tanpa watcher (mis. setelah relog) juga dibersihkan.
  try {
    const rest = loadSessions().filter((s) => s.messageId !== messageId)
    if (rest.length) localStorage.setItem(KEY, JSON.stringify(rest))
    else if (!watchers.size) localStorage.removeItem(KEY)
  } catch {
    // abaikan
  }
  if (session && !expired) await postUpdate(session, { stop: true })
  else if (session && expired) await postUpdate(session, { stop: true })
}

export function isLiveActive(messageId: string): boolean {
  return watchers.has(messageId) || loadSessions().some((s) => s.messageId === messageId)
}

// Setelah aplikasi dibuka lagi, lanjutkan live location yang belum habis
// (izin lokasi yang sudah diberikan tidak diminta ulang).
export function resumeLiveLocations(): void {
  loadSessions().forEach((session) => startLiveLocation(session))
}
