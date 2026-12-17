import xhr from "./xhr"
import { IWritterF } from "../types/message.types"

// Mode offline: pesan yang gagal terkirim karena tidak ada internet
// disimpan di perangkat (localStorage) dan dikirim otomatis begitu
// koneksi kembali, seperti WhatsApp. Antrean bertahan walau aplikasi
// ditutup dan dibuka lagi.
export type QueuedMessage = { roomtype: string; roomid: string; payload: IWritterF; ts: number }
const KEY = "rik_offline_queue"
let flushing = false

export function loadQueue(): QueuedMessage[] {
  try {
    const raw = localStorage.getItem(KEY)
    const list = raw ? JSON.parse(raw) : []
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}
function saveQueue(list: QueuedMessage[]): void {
  try {
    if (list.length) localStorage.setItem(KEY, JSON.stringify(list))
    else localStorage.removeItem(KEY)
  } catch {
    // Penyimpanan penuh (mis. foto besar): antrean tetap dicoba dari memori.
  }
}
export function enqueueMessage(item: QueuedMessage): void {
  const list = loadQueue()
  if (!list.some((q) => q.payload.cid && q.payload.cid === item.payload.cid)) list.push(item)
  saveQueue(list)
}
export function dequeueMessage(cid?: string): void {
  if (!cid) return
  saveQueue(loadQueue().filter((q) => q.payload.cid !== cid))
}
export function isNetworkFailure(code?: number): boolean {
  // xhr memberi 404/408 saat fetch gagal total (offline/timeout).
  return !navigator.onLine || code === 404 || code === 408
}
export async function flushQueue(): Promise<void> {
  if (flushing || !navigator.onLine) return
  flushing = true
  try {
    for (const item of loadQueue()) {
      const res = await xhr.post(`/x/room/sendMessage/${item.roomtype}/${item.roomid}`, item.payload).catch(() => null)
      if (res?.ok) dequeueMessage(item.payload.cid)
      else if (!isNetworkFailure(res?.code)) dequeueMessage(item.payload.cid)
      else break
    }
  } finally {
    flushing = false
  }
}
let started = false
export function startOfflineQueue(): void {
  if (started) return
  started = true
  window.addEventListener("online", () => void flushQueue())
  window.setInterval(() => void flushQueue(), 15000)
  void flushQueue()
}
