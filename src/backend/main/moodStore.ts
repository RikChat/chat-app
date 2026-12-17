import db from "./db"
import { kvGet, kvSet, storageEnabled } from "./storage"

// Mood disimpan juga sebagai record kecil per pengguna dan ditunggu
// sampai permanen sebelum server menjawab sukses. Ini mencegah mood
// tertimpa sinkronisasi database utama dari instance lain yang basi.
type StoredMood = { mood: string; ts: number }
const cache = new Map<string, { at: number; value: StoredMood | null }>()
const path = (uid: string) => `mood/${uid}`

export async function saveMood(uid: string, mood: string, ts: number): Promise<void> {
  const value: StoredMood = { mood, ts }
  if (storageEnabled()) await kvSet(path(uid), JSON.stringify(value))
  cache.set(uid, { at: Date.now(), value })
}

export async function loadMood(uid: string): Promise<StoredMood | null> {
  if (!storageEnabled() || !/^\d+$/.test(uid)) return null
  const hit = cache.get(uid)
  if (hit && Date.now() - hit.at < 5000) return hit.value
  try {
    const text = await kvGet(path(uid))
    const parsed = text ? (JSON.parse(text) as StoredMood) : null
    const value = parsed && typeof parsed.mood === "string" && Number.isFinite(parsed.ts) ? parsed : null
    cache.set(uid, { at: Date.now(), value })
    return value
  } catch {
    return hit?.value || null
  }
}

export async function syncMood(uid: string): Promise<void> {
  const user = db.ref.u[uid]
  if (!user) return
  const stored = await loadMood(uid)
  if (!stored) return
  if (stored.ts < (user.moodTs || 0)) return
  if (stored.mood) user.mood = stored.mood
  else delete user.mood
  user.moodTs = stored.ts
}

export async function syncMoods(uids: string[]): Promise<void> {
  await Promise.all([...new Set(uids)].filter(Boolean).map((uid) => syncMood(uid).catch(() => undefined)))
}
