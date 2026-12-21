import fs from "fs"
import db from "../main/db"
import { genhex } from "../main/helper"
import zender from "../main/zender"
import { Story } from "../types/db.types"
import { IRepTempB } from "../types/validate.types"
import { getUser } from "./profile.controller"
import { recordStoryCreated } from "./misi.controller"
import { kvDel, kvGet, kvList, kvSet, storageEnabled } from "../main/storage"

export const STORY_TTL_MS = 24 * 60 * 60 * 1000
const STORY_DIR = "./dist/stg/story"
const STORY_BG = ["#6c3bff", "#1b0a6b", "#d6336c", "#f08c00", "#0ca678", "#17141f"]

// Poster = satu frame JPEG kecil dari video, dibuat di HP saat unggah.
// Tanpa poster, browser/WebView menampilkan ikon play bawaan raksasa
// selama video belum termuat; dengan poster Story langsung terlihat
// sebagai gambar video sejak dibuka.
export function cleanStoryPoster(input: unknown): string | undefined {
  if (typeof input !== "string") return undefined
  if (input.length > 400000) return undefined
  return /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(input) ? input : undefined
}

// Cache file Story yang sudah dirakit dari potongan-potongan Redis.
// Browser meminta video lewat banyak Range request; tanpa cache tiap
// request mengunduh ulang SEMUA potongan dari penyimpanan, sehingga
// video lama sekali mulai berputar dan terlihat seperti ikon play saja.
const storyFileCache = new Map<string, { buffer: Buffer; type: string; ts: number }>()
let storyFileCacheBytes = 0
const STORY_CACHE_MAX_BYTES = 96 * 1024 * 1024
const STORY_CACHE_TTL_MS = 15 * 60 * 1000

function cacheGet(key: string): { buffer: Buffer; type: string } | null {
  const hit = storyFileCache.get(key)
  if (!hit) return null
  if (Date.now() - hit.ts > STORY_CACHE_TTL_MS) {
    storyFileCache.delete(key)
    storyFileCacheBytes -= hit.buffer.length
    return null
  }
  // Segarkan urutan LRU.
  storyFileCache.delete(key)
  storyFileCache.set(key, hit)
  return hit
}

function cacheDropStory(storyId: string): void {
  for (const key of [...storyFileCache.keys()]) {
    if (!key.startsWith(`${storyId}/`)) continue
    const entry = storyFileCache.get(key)
    if (entry) storyFileCacheBytes -= entry.buffer.length
    storyFileCache.delete(key)
  }
}

function cacheSet(key: string, buffer: Buffer, type: string): void {
  if (buffer.length > STORY_CACHE_MAX_BYTES) return
  const old = storyFileCache.get(key)
  if (old) storyFileCacheBytes -= old.buffer.length
  storyFileCache.set(key, { buffer, type, ts: Date.now() })
  storyFileCacheBytes += buffer.length
  while (storyFileCacheBytes > STORY_CACHE_MAX_BYTES) {
    const oldest = storyFileCache.keys().next().value as string | undefined
    if (!oldest || oldest === key) break
    const entry = storyFileCache.get(oldest)
    if (entry) storyFileCacheBytes -= entry.buffer.length
    storyFileCache.delete(oldest)
  }
}

type StoryInput = {
  type?: unknown
  file?: unknown
  name?: unknown
  text?: unknown
  caption?: unknown
  bg?: unknown
  duration?: unknown
  poster?: unknown
}

export function friendIds(uid: string): string[] {
  const ids = new Set<string>()
  Object.values(db.ref.c).forEach((chat) => {
    if (chat.f === 1 && chat.u.includes(uid)) {
      chat.u.forEach((id) => {
        if (id !== uid) ids.add(id)
      })
    }
  })
  return [...ids]
}

function isFriend(uid: string, userid: string): boolean {
  return uid === userid || friendIds(uid).includes(userid)
}

function storyPath(filename: string): string {
  return `${STORY_DIR}/${filename}`
}

export function pruneExpiredStories(now = Date.now()): boolean {
  if (!db.ref.s) db.ref.s = {}
  let changed = false
  Object.entries(db.ref.s).forEach(([id, story]) => {
    if (!story || story.exp <= now) {
      const media = story?.img || story?.vid
      if (media) {
        const filepath = storyPath(media)
        if (fs.existsSync(filepath)) fs.rmSync(filepath)
      }
      if (story?.ty === "video" || story?.ty === "image") void cleanupStoryMedia(id)
      cacheDropStory(id)
      delete db.ref.s[id]
      changed = true
    }
  })
  if (changed) db.save("s")
  return changed
}

function serializeStory(uid: string, id: string, story: Story) {
  const mine = story.u === uid
  return {
    id,
    type: story.ty,
    image: story.img ? `/file/story/${id}/${story.img}` : undefined,
    video: story.vid ? `/file/story/${id}/${story.vid}` : undefined,
    poster: story.pst ? `/file/story/${id}/poster.jpg` : undefined,
    duration: story.dur,
    text: story.txt,
    caption: story.cap,
    bg: story.bg,
    ts: story.ts,
    expiresAt: story.exp,
    seen: mine || Boolean(story.v?.includes(uid)),
    viewers: mine
      ? (story.v || []).filter((viewerId) => db.ref.u[viewerId]).map((viewerId) => getUser(uid, viewerId))
      : undefined,
    viewerCount: mine ? story.v?.length || 0 : undefined
  }
}

export function getStories(uid: string): IRepTempB {
  pruneExpiredStories()
  const visibleOwners = new Set([uid, ...friendIds(uid)])
  const grouped = new Map<string, { id: string; story: Story }[]>()
  Object.entries(db.ref.s)
    .filter(([, story]) => visibleOwners.has(story.u) && db.ref.u[story.u])
    .sort((a, b) => a[1].ts - b[1].ts)
    .forEach(([id, story]) => {
      const list = grouped.get(story.u) || []
      list.push({ id, story })
      grouped.set(story.u, list)
    })

  const groups = [...grouped.entries()].map(([ownerId, items]) => {
    const stories = items.map(({ id, story }) => serializeStory(uid, id, story))
    return {
      user: getUser(uid, ownerId),
      mine: ownerId === uid,
      hasUnseen: ownerId !== uid && stories.some((story) => !story.seen),
      latestTs: items[items.length - 1]?.story.ts || 0,
      stories
    }
  })
  groups.sort((a, b) => {
    if (a.mine !== b.mine) return a.mine ? -1 : 1
    if (a.hasUnseen !== b.hasUnseen) return a.hasUnseen ? -1 : 1
    return b.latestTs - a.latestTs
  })
  return { code: 200, data: { groups } }
}

function notifyFriends(uid: string): void {
  friendIds(uid).forEach((friendId) => zender(uid, friendId, "storyupdate", { userid: uid }))
}

export async function createStory(uid: string, input: StoryInput): Promise<IRepTempB> {
  pruneExpiredStories()
  if (!input || (input.type !== "image" && input.type !== "text" && input.type !== "video")) return { code: 400, msg: "STORY_TYPE_INVALID" }

  const now = Date.now()
  const story: Story = {
    u: uid,
    ts: now,
    exp: now + STORY_TTL_MS,
    ty: input.type,
    v: []
  }

  if (input.type === "text") {
    const text = typeof input.text === "string" ? input.text.trim() : ""
    if (text.length < 1 || text.length > 280) return { code: 400, msg: "STORY_TEXT_LENGTH" }
    story.txt = text
    story.bg = typeof input.bg === "string" && STORY_BG.includes(input.bg) ? input.bg : STORY_BG[0]
  } else {
    if (typeof input.file !== "string") return { code: 400, msg: "STORY_NO_FILE" }
    const isVideo = input.type === "video"
    const match = isVideo
      ? input.file.match(/^data:video\/(mp4|webm|quicktime);base64,([A-Za-z0-9+/=]+)$/)
      : input.file.match(/^data:image\/(jpeg|jpg|png|webp|gif);base64,([A-Za-z0-9+/=]+)$/)
    if (!match) return { code: 400, msg: isVideo ? "STORY_VIDEO_INVALID" : "STORY_FILE_INVALID" }
    const buffer = Buffer.from(match[2], "base64")
    if (buffer.length < 1) return { code: 400, msg: isVideo ? "STORY_VIDEO_INVALID" : "STORY_FILE_INVALID" }
    if (buffer.length > (isVideo ? 50000000 : 2500000)) return { code: 413, msg: isVideo ? "STORY_VIDEO_LIMIT" : "ACC_FILE_LIMIT" }
    const caption = typeof input.caption === "string" ? input.caption.trim() : ""
    if (caption.length > 140) return { code: 400, msg: "STORY_CAPTION_LENGTH" }
    const ext = match[1] === "jpeg" ? "jpg" : match[1] === "quicktime" ? "mov" : match[1]
    const filename = `${genhex()}.${ext}`
    try {
      fs.mkdirSync(STORY_DIR, { recursive: true })
      fs.writeFileSync(storyPath(filename), buffer)
    } catch {
      // File lokal hanya cache instance ini.
    }
    if (isVideo) {
      story.vid = filename
      const duration = typeof input.duration === "number" && Number.isFinite(input.duration) ? input.duration : 0
      if (duration > 60.5) return { code: 400, msg: "STORY_VIDEO_DURATION" }
      story.dur = Math.min(60, Math.max(1, Math.round(duration || 15)))
    } else {
      story.img = filename
    }
    if (caption) story.cap = caption
  }

  const poster = story.ty === "video" ? cleanStoryPoster(input.poster) : undefined
  if (poster) story.pst = 1
  const id = `story${genhex()}`
  if (story.ty === "video" || story.ty === "image") {
    // Foto/video tidak boleh hanya ada di file lokal satu instance Vercel
    // (instance lain tidak punya filenya, story jadi kosong/404).
    // Simpan permanen (terpecah otomatis) sebelum story diumumkan.
    try {
      if (!storageEnabled()) throw new Error("storage off")
      await kvSet(`story/${id}`, JSON.stringify({ file: story.vid || story.img, data: input.file, poster, ts: now }))
    } catch (err) {
      console.error("simpan story video gagal:", err instanceof Error ? err.message : err)
      return { code: 500, msg: story.ty === "video" ? "STORY_VIDEO_SAVE_FAILED" : "STORY_SAVE_FAILED" }
    }
  }
  db.ref.s[id] = story
  db.save("s")
  recordStoryCreated(uid)
  notifyFriends(uid)
  return {
    code: 200,
    data: {
      group: {
        user: getUser(uid, uid),
        mine: true,
        hasUnseen: false,
        latestTs: story.ts,
        stories: [serializeStory(uid, id, story)]
      }
    }
  }
}

export function viewStory(uid: string, storyId: string): IRepTempB {
  pruneExpiredStories()
  const story = db.ref.s[storyId]
  if (!story || !isFriend(uid, story.u)) return { code: 404, msg: "STORY_NOT_FOUND" }
  if (story.u !== uid) {
    if (!story.v) story.v = []
    if (!story.v.includes(uid)) {
      story.v.push(uid)
      db.save("s")
    }
  }
  return { code: 200, data: { storyId, seen: true } }
}

export function deleteStory(uid: string, storyId: string): IRepTempB {
  pruneExpiredStories()
  const story = db.ref.s[storyId]
  if (!story || (story.u !== uid && !db.ref.u[uid]?.admin)) return { code: 404, msg: "STORY_NOT_FOUND" }
  const media = story.img || story.vid
  if (media) {
    const filepath = storyPath(media)
    if (fs.existsSync(filepath)) fs.rmSync(filepath)
  }
  if (story.ty === "video" || story.ty === "image") void cleanupStoryMedia(storyId)
  cacheDropStory(storyId)
  delete db.ref.s[storyId]
  db.save("s")
  notifyFriends(uid)
  return { code: 200, data: { storyId } }
}

export function storyFile(uid: string, storyId: string, filename: string): string | null {
  pruneExpiredStories()
  const story = db.ref.s[storyId]
  if (!story || (story.img !== filename && story.vid !== filename) || !isFriend(uid, story.u)) return null
  const filepath = storyPath(filename)
  return fs.existsSync(filepath) ? filepath : null
}

export async function storyFileData(uid: string, storyId: string, filename: string): Promise<{ buffer: Buffer; type: string } | null> {
  pruneExpiredStories()
  const story = db.ref.s[storyId]
  const isPoster = filename === "poster.jpg" && story?.ty === "video" && Boolean(story?.pst)
  if (!story || (story.ty !== "video" && story.ty !== "image") || (!isPoster && story.vid !== filename && story.img !== filename) || !isFriend(uid, story.u)) return null
  const cacheKey = `${storyId}/${filename}`
  const cached = cacheGet(cacheKey)
  if (cached) return cached
  const filepath = storyPath(filename)
  const types: { [ext: string]: string } = { mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime", jpg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif" }
  const type = types[filename.split(".").pop()?.toLowerCase() || ""] || "video/mp4"
  if (!isPoster && fs.existsSync(filepath)) {
    const buffer = fs.readFileSync(filepath)
    cacheSet(cacheKey, buffer, type)
    return { buffer, type }
  }
  try {
    const text = await kvGet(`story/${storyId}`)
    if (!text) return null
    const stored = JSON.parse(text) as { file?: string; data?: string; mime?: string; upload?: string; chunks?: number; poster?: string }
    if (isPoster) {
      const match = typeof stored.poster === "string" ? stored.poster.match(/^data:image\/jpeg;base64,(.+)$/) : null
      if (!match) return null
      const buffer = Buffer.from(match[1], "base64")
      cacheSet(cacheKey, buffer, "image/jpeg")
      return { buffer, type: "image/jpeg" }
    }
    if (stored.file !== filename) return null
    if (stored.upload && stored.chunks) {
      const parts: string[] = new Array(stored.chunks)
      let next = 0
      let missing = false
      const workers = Array.from({ length: Math.min(6, stored.chunks) }, async () => {
        while (next < stored.chunks!) {
          const i = next++
          const part = await kvGet(`storyup/${stored.upload}/${i}`)
          if (part == null) missing = true
          else parts[i] = part
        }
      })
      await Promise.all(workers)
      if (missing) return null
      const buffer = Buffer.from(parts.join(""), "base64")
      const mime = stored.mime || type
      cacheSet(cacheKey, buffer, mime)
      return { buffer, type: mime }
    }
    if (typeof stored.data !== "string") return null
    const match = stored.data.match(/^data:([^;]+);base64,(.+)$/)
    if (!match) return null
    const buffer = Buffer.from(match[2], "base64")
    cacheSet(cacheKey, buffer, match[1])
    return { buffer, type: match[1] }
  } catch {
    return null
  }
}

// ---- Unggah Story video bertahap (chunk) ----
// Body request Vercel dibatasi sekitar 4,5 MB. Cara lama mengirim video
// sebagai satu data URL base64 (3,2 MB video = 4,3 MB teks, video tanpa
// kompresi jauh lebih besar) sehingga unggahan selalu ditolak platform
// sebelum sampai ke aplikasi. Sekarang klien mengirim potongan kecil
// satu per satu; tiap potongan langsung disimpan permanen, lalu finish
// membuat Story yang menunjuk ke potongan-potongan itu.
const UPLOAD_MIME: { [mime: string]: string } = {
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov"
}
export const STORY_CHUNK_BYTES = 240000

type UploadMeta = {
  uid: string
  mime: string
  size: number
  chunks: number
  duration: number
  caption: string
  poster?: string
  ts: number
}

async function readUploadMeta(uploadId: string): Promise<UploadMeta | null> {
  try {
    const text = await kvGet(`storyup/${uploadId}/meta`)
    if (!text) return null
    return JSON.parse(text) as UploadMeta
  } catch {
    return null
  }
}

export async function initStoryVideoUpload(uid: string, input: { mime?: unknown; size?: unknown; duration?: unknown; caption?: unknown; poster?: unknown }): Promise<IRepTempB> {
  pruneExpiredStories()
  const mime = typeof input?.mime === "string" ? input.mime.split(";")[0].trim().toLowerCase() : ""
  const ext = UPLOAD_MIME[mime]
  if (!ext) return { code: 400, msg: "STORY_VIDEO_INVALID" }
  const size = typeof input.size === "number" ? Math.floor(input.size) : 0
  if (size < 1) return { code: 400, msg: "STORY_VIDEO_INVALID" }
  if (size > 50000000) return { code: 413, msg: "STORY_VIDEO_LIMIT" }
  const duration = typeof input.duration === "number" && Number.isFinite(input.duration) ? input.duration : 0
  if (duration > 60.5) return { code: 400, msg: "STORY_VIDEO_DURATION" }
  const caption = typeof input.caption === "string" ? input.caption.trim() : ""
  if (caption.length > 140) return { code: 400, msg: "STORY_CAPTION_LENGTH" }
  if (!storageEnabled()) return { code: 500, msg: "STORY_VIDEO_SAVE_FAILED" }
  const uploadId = `up${genhex()}${genhex()}`
  const meta: UploadMeta = {
    uid,
    mime,
    size,
    chunks: Math.ceil(size / STORY_CHUNK_BYTES),
    duration: Math.min(60, Math.max(1, Math.round(duration || 15))),
    caption,
    poster: cleanStoryPoster(input.poster),
    ts: Date.now()
  }
  try {
    await kvSet(`storyup/${uploadId}/meta`, JSON.stringify(meta))
  } catch (err) {
    console.error("init unggah story video gagal:", err instanceof Error ? err.message : err)
    return { code: 500, msg: "STORY_VIDEO_SAVE_FAILED" }
  }
  return { code: 200, data: { uploadId, chunkBytes: STORY_CHUNK_BYTES, chunks: meta.chunks } }
}

export async function storyVideoUploadChunk(uid: string, input: { uploadId?: unknown; index?: unknown; data?: unknown }): Promise<IRepTempB> {
  const uploadId = typeof input?.uploadId === "string" ? input.uploadId : ""
  if (!/^up[a-zA-Z0-9]{8,64}$/.test(uploadId)) return { code: 400, msg: "STORY_VIDEO_INVALID" }
  const meta = await readUploadMeta(uploadId)
  if (!meta || meta.uid !== uid) return { code: 404, msg: "STORY_NOT_FOUND" }
  const index = typeof input.index === "number" ? Math.floor(input.index) : -1
  if (index < 0 || index >= meta.chunks) return { code: 400, msg: "STORY_VIDEO_INVALID" }
  const data = typeof input.data === "string" ? input.data : ""
  if (!data || data.length > 400000 || !/^[A-Za-z0-9+/=]+$/.test(data)) return { code: 400, msg: "STORY_VIDEO_INVALID" }
  try {
    await kvSet(`storyup/${uploadId}/${index}`, data)
  } catch (err) {
    console.error("potongan story video gagal:", err instanceof Error ? err.message : err)
    return { code: 500, msg: "STORY_VIDEO_SAVE_FAILED" }
  }
  return { code: 200, data: { index } }
}

export async function finishStoryVideoUpload(uid: string, input: { uploadId?: unknown }): Promise<IRepTempB> {
  const uploadId = typeof input?.uploadId === "string" ? input.uploadId : ""
  if (!/^up[a-zA-Z0-9]{8,64}$/.test(uploadId)) return { code: 400, msg: "STORY_VIDEO_INVALID" }
  const meta = await readUploadMeta(uploadId)
  if (!meta || meta.uid !== uid) return { code: 404, msg: "STORY_NOT_FOUND" }
  try {
    const keys = await kvList(`storyup/${uploadId}/`)
    const present = new Set(keys.map((k) => k.slice(`storyup/${uploadId}/`.length)))
    for (let i = 0; i < meta.chunks; i++) {
      if (!present.has(String(i))) return { code: 409, msg: "STORY_VIDEO_INCOMPLETE", data: { missing: i } }
    }
  } catch (err) {
    console.error("cek potongan story video gagal:", err instanceof Error ? err.message : err)
    return { code: 500, msg: "STORY_VIDEO_SAVE_FAILED" }
  }
  const now = Date.now()
  const ext = UPLOAD_MIME[meta.mime] || "mp4"
  const filename = `${genhex()}.${ext}`
  const story: Story = {
    u: uid,
    ts: now,
    exp: now + STORY_TTL_MS,
    ty: "video",
    v: [],
    vid: filename,
    dur: meta.duration
  }
  if (meta.caption) story.cap = meta.caption
  if (meta.poster) story.pst = 1
  const id = `story${genhex()}`
  try {
    await kvSet(`story/${id}`, JSON.stringify({ file: filename, mime: meta.mime, upload: uploadId, chunks: meta.chunks, size: meta.size, poster: meta.poster, ts: now }))
    await kvDel(`storyup/${uploadId}/meta`).catch(() => null)
  } catch (err) {
    console.error("finish story video gagal:", err instanceof Error ? err.message : err)
    return { code: 500, msg: "STORY_VIDEO_SAVE_FAILED" }
  }
  db.ref.s[id] = story
  db.save("s")
  recordStoryCreated(uid)
  notifyFriends(uid)
  return {
    code: 200,
    data: {
      group: {
        user: getUser(uid, uid),
        mine: true,
        hasUnseen: false,
        latestTs: story.ts,
        stories: [serializeStory(uid, id, story)]
      }
    }
  }
}

async function cleanupStoryMedia(storyId: string): Promise<void> {
  try {
    const text = await kvGet(`story/${storyId}`)
    if (text) {
      const stored = JSON.parse(text) as { upload?: string; chunks?: number }
      if (stored.upload && stored.chunks) {
        for (let i = 0; i < stored.chunks; i++) {
          await kvDel(`storyup/${stored.upload}/${i}`).catch(() => null)
        }
      }
    }
  } catch {
    // Pembersihan terbaik saja; story sudah tidak tampil.
  }
  await kvDel(`story/${storyId}`).catch(() => null)
}
