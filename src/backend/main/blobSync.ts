import fs from "fs"
import path from "path"
import zlib from "zlib"
import { kvGet, kvSet, storageEnabled } from "./storage"
import db from "./db"

// Di Vercel filesystem bersifat sementara (/tmp). Seluruh data chat
// (JSON db + file upload) disinkronkan ke Upstash Redis gratis supaya
// akun dan pesan tidak hilang saat instance berganti.
const BLOB_PATH = "database"
const ROOTS = ["./dist/db"]
const MAX_TOTAL_BYTES = 8 * 1024 * 1024

type StoredFile = { enc: "utf8" | "base64"; data: string }
type StoredState = { version: 1; savedAt: number; files: { [rel: string]: StoredFile } }

let loaded = false
let lastSyncAt = 0
let loadPromise: Promise<void> | null = null
let saveChain: Promise<void> = Promise.resolve()

function enabled(): boolean {
  return storageEnabled()
}

function collect(dir: string, out: { [rel: string]: StoredFile }, total: { bytes: number }): void {
  if (!fs.existsSync(dir)) return
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      collect(full, out, total)
    } else if (entry.isFile()) {
      const buf = fs.readFileSync(full)
      total.bytes += buf.length
      if (total.bytes > MAX_TOTAL_BYTES) return
      const rel = path.relative(".", full)
      if (full.endsWith("u.json")) {
        // Foto profil tersimpan permanen di profileStore; jangan ikutkan
        // data gambarnya ke state supaya sinkronisasi tetap ringan.
        try {
          const users = JSON.parse(buf.toString("utf-8")) as { [uid: string]: { imgData?: string; coverData?: string } }
          Object.values(users).forEach((user) => { delete user.imgData; delete user.coverData })
          out[rel] = { enc: "utf8", data: JSON.stringify(users) }
          return
        } catch { /* pakai apa adanya */ }
      }
      out[rel] = full.endsWith(".json")
        ? { enc: "utf8", data: buf.toString("utf-8") }
        : { enc: "base64", data: buf.toString("base64") }
    }
  }
}

async function loadFromBlob(): Promise<boolean> {
  if (!enabled()) return false
  let text = ""
  try {
    text = (await kvGet(BLOB_PATH)) || ""
  } catch (err) {
    console.error("blobSync load gagal:", err instanceof Error ? err.message : err)
    return false
  }
  if (!text.trim()) return false
  if (text.startsWith("gz:")) text = zlib.gunzipSync(Buffer.from(text.slice(3), "base64")).toString("utf-8")
  const state = JSON.parse(text) as StoredState
  if (!state.files) return false

  // Pertahankan mapping socket instance ini saat memuat ulang.
  const sockets: { [uid: string]: string } = {}
  for (const uid of Object.keys(db.ref.u)) {
    if (db.ref.u[uid].socket) sockets[uid] = db.ref.u[uid].socket as string
  }
  let bloated = false
  for (const [rel, file] of Object.entries(state.files)) {
    if (!rel.startsWith("dist/db/")) { bloated = true; continue }
    const dest = path.join(".", rel)
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.writeFileSync(dest, file.enc === "base64" ? Buffer.from(file.data, "base64") : file.data)
  }
  db.load()
  for (const [uid, socket] of Object.entries(sockets)) {
    if (db.ref.u[uid]) db.ref.u[uid].socket = socket
  }
  lastSyncAt = Date.now()
  if (bloated) void saveState()
  return true
}

export async function ensureLoaded(): Promise<void> {
  if (loaded) return
  if (!loadPromise) {
    loadPromise = loadFromBlob()
      .catch((err) => console.error("blobSync ensureLoaded:", err))
      .then(() => {
        loaded = true
        lastSyncAt = Date.now()
      })
  }
  await loadPromise
}

export async function forceReload(): Promise<void> {
  await ensureLoaded()
  if (!enabled()) return
  lastSyncAt = Date.now()
  await loadFromBlob().catch((err) => console.error("blobSync forceReload:", err))
}

export async function reloadIfStale(maxAgeMs: number): Promise<void> {
  await ensureLoaded()
  if (!enabled() || Date.now() - lastSyncAt < maxAgeMs) return
  lastSyncAt = Date.now()
  await loadFromBlob().catch((err) => console.error("blobSync reload:", err))
}

let saveRunning = false
let saveDirty = false

export function saveState(): Promise<void> {
  if (!enabled()) return Promise.resolve()
  if (saveRunning) {
    saveDirty = true
    return saveChain
  }
  saveRunning = true
  saveChain = (async () => {
    try {
      let rounds = 0
      do {
        saveDirty = false
        await uploadState()
        rounds++
      } while (saveDirty && rounds < 2)
    } finally {
      saveRunning = false
    }
  })()
  return saveChain
}

async function uploadState(): Promise<void> {
  try {
    const files: { [rel: string]: StoredFile } = {}
    const total = { bytes: 0 }
    for (const root of ROOTS) collect(root, files, total)
    if (total.bytes > MAX_TOTAL_BYTES) {
      console.error("blobSync: data melebihi batas sinkronisasi, dilewati")
      return
    }
    const state: StoredState = { version: 1, savedAt: Date.now(), files }
    const packed = "gz:" + zlib.gzipSync(JSON.stringify(state)).toString("base64")
    console.info("blobSync state bytes", total.bytes, "packed", packed.length)
    await kvSet(BLOB_PATH, packed)
    lastSyncAt = Date.now()
  } catch (err) {
    console.error("blobSync save gagal:", err instanceof Error ? err.message : err)
  }
}
