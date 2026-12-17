import { IZender } from "../../backend/types/validate.types"
import xhr from "../helper/xhr"
import processClient from "../main/processClient"

// Polling event realtime lintas instance.
// WebSocket tetap jalur utama untuk event se-instance. Polling ini mengambil
// event yang dititipkan server ke bus event karena pengirim dan penerima
// berada di instance Vercel berbeda, lalu menjalankannya persis seperti
// event WebSocket. Hasilnya pesan dan notifikasi masuk tanpa refresh.
let started = false
let cursor = 0
let polling = false
let timer: number | undefined
let emptyStreak = 0
let socketConnected = true
const seenKeys = new Set<string>()

export function markRealtimeSeen(key?: string): void {
  if (!key) return
  seenKeys.add(key)
  if (seenKeys.size > 500) {
    const first = seenKeys.values().next().value as string | undefined
    if (first) seenKeys.delete(first)
  }
}

async function poll(): Promise<void> {
  if (polling) return
  polling = true
  try {
    const res = await xhr.get(`/x/account/events?since=${cursor}`, 15000).catch(() => null)
    const events = (res?.data?.events || []) as Array<{ ts: number; data: IZender }>
    for (const event of events) {
      if (event.ts > cursor) cursor = event.ts
      const key = event.data?.key ? String(event.data.key) : ""
      if (key && seenKeys.has(key)) continue
      markRealtimeSeen(key)
      // Offer panggilan lama tidak boleh membunyikan dering basi.
      if (event.data?.type === "offer" && Date.now() - event.ts > 45000) continue
      if (event.data?.type) processClient.run(event.data.type, event.data)
    }
    const serverTime = Number(res?.data?.serverTime || 0)
    if (!events.length && serverTime > cursor && cursor === 0) cursor = serverTime
    emptyStreak = events.length ? 0 : emptyStreak + 1
  } finally {
    polling = false
  }
}

// Jadwal adaptif: layar aktif tetap cepat (1,2 dtk, naik ke 2 dtk hanya
// setelah beberapa poll kosong berturut-turut; WebSocket tetap jalur utama
// se-instance). Layar tersembunyi turun ke 15 dtk agar HP tidak terus
// membangunkan jaringan/CPU; begitu kembali terlihat langsung poll.
function nextDelay(): number {
  if (document.hidden) return 15000
  // Saat WebSocket putus, polling adalah jalur utama: tetap cepat agar
  // chat/panggilan tidak terasa berhenti. Saat socket sehat, adaptif.
  if (!socketConnected) return 1200
  return emptyStreak >= 4 ? 2000 : 1200
}
function schedule(): void {
  if (timer) window.clearTimeout(timer)
  timer = window.setTimeout(() => void tick(), nextDelay())
}
async function tick(): Promise<void> {
  await poll()
  schedule()
}
function wake(): void {
  emptyStreak = 0
  if (!polling) void tick()
  else schedule()
}

export function wakeRealtime(): void {
  if (started) wake()
}

export function setRealtimeSocketConnected(connected: boolean): void {
  if (socketConnected === connected) return
  socketConnected = connected
  if (started) wake()
}

export function startRealtime(): void {
  if (started) {
    wake()
    return
  }
  started = true
  // Ambil event beberapa detik terakhir untuk menutup celah saat login,
  // duplikat disaring dengan key event.
  cursor = Date.now() - 10000
  void tick()
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") wake()
    else schedule()
  })
  window.addEventListener("focus", wake)
  window.addEventListener("online", wake)
}
