import fs from "fs"
import db from "../main/db"
import { genhex } from "../main/helper"
import zender from "../main/zender"
import { Story } from "../types/db.types"
import { IRepTempB } from "../types/validate.types"
import { getUser } from "./profile.controller"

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
      if (story?.img) {
        const filepath = storyPath(story.img)
        if (fs.existsSync(filepath)) fs.rmSync(filepath)
      }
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

export function createStory(uid: string, input: StoryInput): IRepTempB {
  pruneExpiredStories()
  if (!input || (input.type !== "image" && input.type !== "text")) return { code: 400, msg: "STORY_TYPE_INVALID" }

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
    const match = input.file.match(/^data:image\/(jpeg|jpg|png|webp|gif);base64,([A-Za-z0-9+/=]+)$/)
    if (!match) return { code: 400, msg: "STORY_FILE_INVALID" }
    const buffer = Buffer.from(match[2], "base64")
    if (buffer.length < 1) return { code: 400, msg: "STORY_FILE_INVALID" }
    if (buffer.length > 2500000) return { code: 413, msg: "ACC_FILE_LIMIT" }
    const ext = match[1] === "jpeg" ? "jpg" : match[1]
    const filename = `${genhex()}.${ext}`
    fs.mkdirSync(STORY_DIR, { recursive: true })
    fs.writeFileSync(storyPath(filename), buffer)
    story.img = filename
    const caption = typeof input.caption === "string" ? input.caption.trim() : ""
    if (caption.length > 140) {
      fs.rmSync(storyPath(filename))
      return { code: 400, msg: "STORY_CAPTION_LENGTH" }
    }
    if (caption) story.cap = caption
  }

  const id = `story${genhex()}`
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
  if (story.img) {
    const filepath = storyPath(story.img)
    if (fs.existsSync(filepath)) fs.rmSync(filepath)
  }
  delete db.ref.s[storyId]
  db.save("s")
  notifyFriends(uid)
  return { code: 200, data: { storyId } }
}

export function storyFile(uid: string, storyId: string, filename: string): string | null {
  pruneExpiredStories()
  const story = db.ref.s[storyId]
  if (!story || story.img !== filename || !isFriend(uid, story.u)) return null
  const filepath = storyPath(filename)
  return fs.existsSync(filepath) ? filepath : null
}
