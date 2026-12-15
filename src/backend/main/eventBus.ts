import { kvDel, kvGet, kvList, kvSet, storageEnabled } from "./storage"
import { IZender } from "../types/validate.types"

// Bus event lintas instance Vercel.
// WebSocket hanya menjangkau client yang kebetulan berada di instance yang
// sama dengan pengirim. Bila pengiriman langsung gagal, event disimpan
// sebagai file kecil per penerima di Blob privat, lalu frontend mengambilnya
// dengan polling cepat (sekitar 1,2 detik) dan menjalankannya seperti event
// WebSocket biasa. Dengan begitu pesan, permintaan teman, story, postingan,
// dan sinyal panggilan tetap masuk realtime tanpa refresh.
const EVENT_TTL_MS = 10 * 60 * 1000
const pendingWrites = new Set<Promise<void>>()
const memoryEvents = new Map<string, Array<{ ts: number; data: IZender }>>()
const fetchCache = new Map<string, { at: number; since: number; events: Array<{ ts: number; data: IZender }> }>()

function enabled(): boolean {
  return storageEnabled()
}

function safeId(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, "_")
}

export function enqueueEvent(userid: string, data: IZender): Promise<void> {
  const ts = Date.now()
  const eventData = { ...data, ts }
  const local = memoryEvents.get(userid) || []
  local.push({ ts, data: eventData })
  memoryEvents.set(
    userid,
    local.filter((event) => ts - event.ts < EVENT_TTL_MS).slice(-100)
  )
  if (!enabled()) return Promise.resolve()

  const pathname = `events/${safeId(userid)}/${ts}-${safeId(String(data.key || ts))}`
  const write = kvSet(pathname, JSON.stringify({ ts, data: eventData }))
    .catch((err) => console.error("eventBus write gagal:", err instanceof Error ? err.message : err))
  pendingWrites.add(write)
  void write.finally(() => pendingWrites.delete(write))
  return write
}

export async function waitPendingEvents(timeoutMs = 5000): Promise<void> {
  if (!pendingWrites.size) return
  await Promise.race([
    Promise.allSettled([...pendingWrites]),
    new Promise<void>((resolve) => setTimeout(resolve, timeoutMs))
  ])
}

async function fetchBlobEvents(userid: string, since: number): Promise<Array<{ ts: number; data: IZender }>> {
  if (!enabled()) return []
  const prefixes = [`events/${safeId(userid)}/`, "events/_global/"]
  const found: Array<{ ts: number; data: IZender }> = []
  const expired: string[] = []

  for (const prefix of prefixes) {
    const keys = await kvList(prefix)
    const candidates = keys.filter((key) => {
      const match = key.match(/\/(\d+)-/)
      const ts = match ? Number(match[1]) : 0
      if (ts && Date.now() - ts > EVENT_TTL_MS) expired.push(key)
      return ts > since
    })
    const loaded = await Promise.all(
      candidates.map(async (key) => {
        try {
          const text = await kvGet(key)
          return text ? (JSON.parse(text) as { ts: number; data: IZender }) : null
        } catch {
          return null
        }
      })
    )
    loaded.forEach((event) => {
      if (event?.data) found.push(event)
    })
  }

  if (expired.length) {
    void Promise.allSettled(expired.slice(0, 100).map((key) => kvDel(key)))
  }
  return found
}

export async function fetchEvents(userid: string, since: number): Promise<Array<{ ts: number; data: IZender }>> {
  const local = [...(memoryEvents.get(userid) || []), ...(memoryEvents.get("_global") || [])].filter(
    (event) => event.ts > since
  )
  let remote: Array<{ ts: number; data: IZender }> = []
  const cacheKey = userid
  const cached = fetchCache.get(cacheKey)
  if (cached && Date.now() - cached.at < 4000 && cached.since <= since) {
    remote = cached.events.filter((event) => event.ts > since)
  } else try {
    remote = await fetchBlobEvents(userid, since)
    fetchCache.set(cacheKey, { at: Date.now(), since, events: remote })
  } catch (err) {
    console.error("eventBus read gagal:", err instanceof Error ? err.message : err)
  }
  const byKey = new Map<string, { ts: number; data: IZender }>()
  ;[...local, ...remote].forEach((event) => {
    const key = String(event.data.key || `${event.ts}-${event.data.type}`)
    if (!byKey.has(key)) byKey.set(key, event)
  })
  return [...byKey.values()].sort((a, b) => a.ts - b.ts).slice(-100)
}
