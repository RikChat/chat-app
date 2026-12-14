import { get, put } from "@vercel/blob"
import db from "./db"
import zender from "./zender"
import { ONLINE_WINDOW_MS, PresenceInfo, presenceLeave, presenceOf, presenceSeed, presenceTouch } from "./presenceStore"

// Presence lintas instance Vercel: tiap user punya file kecil sendiri di
// Blob privat (chat-app/presence/<uid>.json) berisi heartbeat terakhir.
// Heartbeat frontend tiap 20 detik; online bila heartbeat < 50 detik.
// Broadcast WebSocket memberi update instan ke teman se-instance,
// polling frontend menutup instance lain.
const WRITE_THROTTLE_MS = 10000
const lastWrite = new Map<string, number>()
const readCache = new Map<string, { at: number; info: PresenceInfo }>()

function enabled(): boolean {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN)
}

function blobPath(uid: string): string {
  return `chat-app/presence/${uid}.json`
}

async function writeBlob(uid: string, offline: boolean, force = false): Promise<void> {
  if (!enabled()) return
  const now = Date.now()
  if (!force && now - (lastWrite.get(uid) || 0) < WRITE_THROTTLE_MS) return
  lastWrite.set(uid, now)
  try {
    await put(blobPath(uid), JSON.stringify({ ts: now, offline }), {
      access: "private",
      allowOverwrite: true,
      contentType: "application/json",
      cacheControlMaxAge: 0,
      abortSignal: AbortSignal.timeout(8000)
    })
  } catch (err) {
    console.error("presence write gagal:", err instanceof Error ? err.message : err)
  }
}

function broadcast(uid: string): void {
  const info = presenceOf(uid)
  const targets = new Set<string>()
  for (const chat of Object.values(db.ref.c)) {
    if (chat.u.includes(uid)) chat.u.forEach((usr) => targets.add(usr))
  }
  db.ref.u[uid]?.req?.forEach((usr) => targets.add(usr))
  for (const [other, udb] of Object.entries(db.ref.u)) {
    if (udb.req?.includes(uid)) targets.add(other)
  }
  targets.delete(uid)
  targets.forEach((usr) => zender(uid, usr, "presence", { userid: uid, online: info.online, lastSeen: info.lastSeen }))
}

export function markOnline(uid: string): void {
  if (!db.ref.u[uid]) return
  const changed = presenceTouch(uid)
  void writeBlob(uid, false)
  if (changed) broadcast(uid)
}

export function markOffline(uid: string): void {
  if (!db.ref.u[uid]) return
  const changed = presenceLeave(uid)
  void writeBlob(uid, true, true)
  if (changed) broadcast(uid)
}

async function readBlob(uid: string): Promise<PresenceInfo> {
  const cached = readCache.get(uid)
  if (cached && Date.now() - cached.at < 5000) return cached.info
  let info: PresenceInfo = { online: false }
  if (enabled()) {
    try {
      const result = await get(blobPath(uid), {
        access: "private",
        useCache: false,
        abortSignal: AbortSignal.timeout(6000)
      })
      if (result && result.statusCode === 200 && result.stream) {
        const parsed = JSON.parse(await new Response(result.stream).text()) as { ts?: number; offline?: boolean }
        if (parsed.ts) {
          presenceSeed(uid, parsed.ts, Boolean(parsed.offline))
          info = {
            online: !parsed.offline && Date.now() - parsed.ts < ONLINE_WINDOW_MS,
            lastSeen: parsed.ts
          }
        }
      }
    } catch {
      // File belum ada / blob gagal: anggap offline, jangan error ke user.
    }
  }
  readCache.set(uid, { at: Date.now(), info })
  return info
}

export async function fetchPresence(uids: string[]): Promise<{ [uid: string]: PresenceInfo }> {
  const out: { [uid: string]: PresenceInfo } = {}
  await Promise.all(
    uids.map(async (uid) => {
      const local = presenceOf(uid)
      if (local.online) {
        out[uid] = local
        return
      }
      const remote = await readBlob(uid)
      // Ambil yang paling baru antara memori instance ini dan Blob.
      out[uid] =
        (remote.lastSeen || 0) >= (local.lastSeen || 0)
          ? remote
          : { online: false, lastSeen: local.lastSeen }
    })
  )
  return out
}
