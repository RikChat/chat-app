import crypto from "crypto"
import { kvGet, kvSet, storageEnabled } from "./storage"

// Profile Visitors: catatan kunjungan profil, pengaturan privasi, dan
// sesi buka daftar setelah menonton iklan. Disimpan sebagai record
// kecil per pengguna di penyimpanan permanen yang sama seperti mood,
// supaya tidak tertimpa sinkronisasi database utama antar-instance.
// Tanpa storage (uji lokal) memakai memori proses.
export type VisitorSettings = { showMine: boolean; recordMine: boolean; ts: number }
export type VisitRecord = { visits: { [visitorId: string]: number } }
export type UnlockRecord = { until: number; ad?: { nonce: string; startedAt: number; duration: number } }

export const AD_DURATION_SECONDS = 15
export const UNLOCK_MINUTES = 30
const MAX_VISITS_KEPT = 200

const memory = new Map<string, string>()

async function readJson<T>(key: string): Promise<T | null> {
  try {
    const text = storageEnabled() ? await kvGet(key) : memory.get(key) || null
    return text ? (JSON.parse(text) as T) : null
  } catch {
    return null
  }
}

async function writeJson(key: string, value: unknown): Promise<void> {
  const text = JSON.stringify(value)
  if (storageEnabled()) await kvSet(key, text)
  else memory.set(key, text)
}

const settingsKey = (uid: string) => `pvis-set/${uid}`
const visitsKey = (uid: string) => `pvis/${uid}`
const unlockKey = (uid: string) => `pvis-unlock/${uid}`

export async function getVisitorSettings(uid: string): Promise<VisitorSettings> {
  const stored = await readJson<VisitorSettings>(settingsKey(uid))
  return {
    showMine: stored?.showMine !== false,
    recordMine: stored?.recordMine !== false,
    ts: stored?.ts || 0
  }
}

export async function saveVisitorSettings(uid: string, patch: { showMine?: unknown; recordMine?: unknown }): Promise<VisitorSettings> {
  const current = await getVisitorSettings(uid)
  const next: VisitorSettings = {
    showMine: typeof patch.showMine === "boolean" ? patch.showMine : current.showMine,
    recordMine: typeof patch.recordMine === "boolean" ? patch.recordMine : current.recordMine,
    ts: Date.now()
  }
  await writeJson(settingsKey(uid), next)
  return next
}

export async function getVisits(ownerId: string): Promise<VisitRecord> {
  const stored = await readJson<VisitRecord>(visitsKey(ownerId))
  return { visits: stored?.visits && typeof stored.visits === "object" ? stored.visits : {} }
}

// Satu catatan per pengunjung; kunjungan ulang memperbarui waktunya
// (duplikat dalam waktu singkat otomatis menyatu).
export async function recordVisit(ownerId: string, visitorId: string): Promise<void> {
  const record = await getVisits(ownerId)
  record.visits[visitorId] = Date.now()
  const entries = Object.entries(record.visits).sort((a, b) => b[1] - a[1])
  record.visits = Object.fromEntries(entries.slice(0, MAX_VISITS_KEPT))
  await writeJson(visitsKey(ownerId), record)
}

export async function getUnlock(uid: string): Promise<UnlockRecord> {
  const stored = await readJson<UnlockRecord>(unlockKey(uid))
  return { until: stored?.until || 0, ad: stored?.ad }
}

// Titik integrasi iklan: saat ini iklan internal Rik Free Chat.
// Nanti penyedia sungguhan (mis. AdMob) menggantikan pemutar di
// frontend, tetapi penyelesaian tetap dicatat server di sini:
// nonce dibuat server dan daftar hanya terbuka setelah durasi
// iklan benar-benar berlalu menurut jam server.
export async function startAd(uid: string): Promise<{ nonce: string; duration: number }> {
  const current = await getUnlock(uid)
  const ad = { nonce: crypto.randomBytes(16).toString("hex"), startedAt: Date.now(), duration: AD_DURATION_SECONDS }
  await writeJson(unlockKey(uid), { until: current.until, ad })
  return { nonce: ad.nonce, duration: ad.duration }
}

export async function completeAd(uid: string, nonce: unknown): Promise<{ ok: boolean; until?: number; remaining?: number }> {
  const current = await getUnlock(uid)
  if (!current.ad || typeof nonce !== "string" || nonce !== current.ad.nonce) return { ok: false }
  const elapsed = (Date.now() - current.ad.startedAt) / 1000
  // Toleransi 1 detik untuk jeda jaringan/jam tampilan.
  if (elapsed < current.ad.duration - 1) {
    return { ok: false, remaining: Math.ceil(current.ad.duration - elapsed) }
  }
  const until = Date.now() + UNLOCK_MINUTES * 60 * 1000
  await writeJson(unlockKey(uid), { until })
  return { ok: true, until }
}
