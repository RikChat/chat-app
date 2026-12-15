import { del, get, list, put } from "@vercel/blob"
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

function enabled(): boolean {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN)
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

  const pathname = `chat-app/events/${safeId(userid)}/${ts}-${safeId(String(data.key || ts))}.json`
  const write = put(pathname, JSON.stringify({ ts, data: eventData }), {
    access: "private",
    allowOverwrite: true,
    contentType: "application/json",
    cacheControlMaxAge: 0,
    abortSignal: AbortSignal.timeout(8000)
  })
    .then(() => undefined)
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
  const prefixes = [`chat-app/events/${safeId(userid)}/`, "chat-app/events/_global/"]
  const found: Array<{ ts: number; data: IZender }> = []
  const expired: string[] = []

  for (const prefix of prefixes) {
    let cursor: string | undefined
    do {
      const page = await list({ prefix, limit: 100, cursor })
      cursor = page.hasMore ? page.cursor : undefined
      const candidates = page.blobs.filter((blob) => {
        const match = blob.pathname.match(/\/(\d+)-/)
        const ts = match ? Number(match[1]) : 0
        if (ts && Date.now() - ts > EVENT_TTL_MS) expired.push(blob.pathname)
        return ts > since
      })
      const loaded = await Promise.all(
        candidates.map(async (blob) => {
          try {
            const result = await get(blob.pathname, {
              access: "private",
              useCache: false,
              abortSignal: AbortSignal.timeout(6000)
            })
            if (!result || result.statusCode !== 200 || !result.stream) return null
            return JSON.parse(await new Response(result.stream).text()) as { ts: number; data: IZender }
          } catch {
            return null
          }
        })
      )
      loaded.forEach((event) => {
        if (event?.data) found.push(event)
      })
    } while (cursor)
  }

  if (expired.length) {
    void del(expired.slice(0, 100)).catch(() => undefined)
  }
  return found
}

export async function fetchEvents(userid: string, since: number): Promise<Array<{ ts: number; data: IZender }>> {
  const local = [...(memoryEvents.get(userid) || []), ...(memoryEvents.get("_global") || [])].filter(
    (event) => event.ts > since
  )
  let remote: Array<{ ts: number; data: IZender }> = []
  try {
    remote = await fetchBlobEvents(userid, since)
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
