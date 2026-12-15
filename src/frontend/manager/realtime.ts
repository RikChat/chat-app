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
    const res = await xhr.get(`/x/account/events?since=${cursor}`).catch(() => null)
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
  } finally {
    polling = false
  }
}

export function startRealtime(): void {
  if (started) {
    void poll()
    return
  }
  started = true
  // Ambil event beberapa detik terakhir untuk menutup celah saat login,
  // duplikat disaring dengan key event.
  cursor = Date.now() - 10000
  void poll()
  window.setInterval(() => void poll(), 1200)
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void poll()
  })
  window.addEventListener("focus", () => void poll())
  window.addEventListener("online", () => void poll())
}
