import fs from "fs"
import db from "../main/db"
import { genhex } from "../main/helper"
import zender from "../main/zender"
import { Story } from "../types/db.types"
import { IRepTempB } from "../types/validate.types"
import { getUser } from "./profile.controller"
import { kvDel, kvGet, kvSet, storageEnabled } from "../main/storage"

export const STORY_TTL_MS = 24 * 60 * 60 * 1000
const STORY_DIR = "./dist/stg/story"
const STORY_BG = ["#6c3bff", "#1b0a6b", "#d6336c", "#f08c00", "#0ca678", "#17141f"]

type StoryInput = {
  type?: unknown
  file?: unknown
  name?: unknown
  text?: unknown
  caption?: unknown
  bg?: unknown
  duration?: unknown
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
      if (story?.ty === "video" || story?.ty === "image") void kvDel(`story/${id}`).catch(() => null)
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

  const id = `story${genhex()}`
  if (story.ty === "video" || story.ty === "image") {
    // Foto/video tidak boleh hanya ada di file lokal satu instance Vercel
    // (instance lain tidak punya filenya, story jadi kosong/404).
    // Simpan permanen (terpecah otomatis) sebelum story diumumkan.
    try {
      if (!storageEnabled()) throw new Error("storage off")
      await kvSet(`story/${id}`, JSON.stringify({ file: story.vid || story.img, data: input.file, ts: now }))
    } catch (err) {
      console.error("simpan story video gagal:", err instanceof Error ? err.message : err)
      return { code: 500, msg: story.ty === "video" ? "STORY_VIDEO_SAVE_FAILED" : "STORY_SAVE_FAILED" }
    }
  }
  db.ref.s[id] = story
  db.save("s")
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
  if (story.ty === "video" || story.ty === "image") void kvDel(`story/${storyId}`).catch(() => null)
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
  if (!story || (story.ty !== "video" && story.ty !== "image") || (story.vid !== filename && story.img !== filename) || !isFriend(uid, story.u)) return null
  const filepath = storyPath(filename)
  const types: { [ext: string]: string } = { mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime", jpg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif" }
  const type = types[filename.split(".").pop()?.toLowerCase() || ""] || "video/mp4"
  if (fs.existsSync(filepath)) return { buffer: fs.readFileSync(filepath), type }
  try {
    const text = await kvGet(`story/${storyId}`)
    if (!text) return null
    const stored = JSON.parse(text) as { file?: string; data?: string }
    if (stored.file !== filename || typeof stored.data !== "string") return null
    const match = stored.data.match(/^data:([^;]+);base64,(.+)$/)
    if (!match) return null
    return { buffer: Buffer.from(match[2], "base64"), type: match[1] }
  } catch {
    return null
  }
}
