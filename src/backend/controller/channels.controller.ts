import fs from "fs"
import db from "../main/db"
import { genhex } from "../main/helper"
import { kvDel, kvGet, kvSet, storageEnabled } from "../main/storage"
import { zenderGlobal } from "../main/zender"
import { ChannelPost, PublicChannel } from "../types/db.types"
import { IRepTempB } from "../types/validate.types"
import { getUser } from "./profile.controller"

export const OFFICIAL_CHANNEL_ID = "pengumuman-rik-free-chat"
const CHANNEL_DIR = "./dist/stg/channel"

function channels(): { [key: string]: PublicChannel } {
  if (!db.ref.h) db.ref.h = {}
  return db.ref.h
}

function adminId(): string | null {
  return (
    Object.keys(db.ref.u).find((uid) => db.ref.u[uid].admin) ||
    Object.keys(db.ref.u).find((uid) => db.ref.u[uid].uname?.toLowerCase() === "admin") ||
    null
  )
}

export function ensureOfficialChannel(): boolean {
  const owner = adminId()
  if (!owner) return false
  const all = channels()
  let changed = false
  if (!all[OFFICIAL_CHANNEL_ID]) {
    all[OFFICIAL_CHANNEL_ID] = {
      owner,
      name: "Pengumuman Rik Free Chat",
      desc: "Channel resmi Rik Free Chat. Info fitur baru, perbaikan, dan pengumuman penting dari Admin.",
      icon: "bullhorn",
      official: true,
      followers: [owner],
      admins: [owner],
      posts: {},
      ts: Date.now()
    }
    changed = true
  }
  const channel = all[OFFICIAL_CHANNEL_ID]
  if (channel.owner !== owner) {
    channel.owner = owner
    changed = true
  }
  if (!channel.followers.includes(owner)) {
    channel.followers.push(owner)
    changed = true
  }
  if (!Object.keys(channel.posts || {}).length) {
    const postId = `cp${genhex()}`
    channel.posts = channel.posts || {}
    channel.posts[postId] = {
      u: owner,
      ts: Date.now(),
      txt: "Selamat datang di Pengumuman Rik Free Chat. Di sini Admin membagikan info fitur baru dan pengumuman penting. Terima kasih sudah memakai Rik Free Chat.",
      l: [],
      c: {}
    }
    changed = true
  }
  if (changed) db.save("h")
  return changed
}

function isChannelAdmin(uid: string, channel: PublicChannel): boolean {
  return channel.owner === uid || Boolean(channel.admins?.includes(uid)) || Boolean(db.ref.u[uid]?.admin)
}

function cleanText(value: unknown, max: number): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : ""
}

function lastPost(channel: PublicChannel): { id: string; post: ChannelPost } | null {
  const entries = Object.entries(channel.posts || {}).sort((a, b) => b[1].ts - a[1].ts)
  return entries.length ? { id: entries[0][0], post: entries[0][1] } : null
}

function serializeChannel(uid: string, id: string, channel: PublicChannel) {
  const last = lastPost(channel)
  return {
    id,
    name: channel.name,
    desc: channel.desc || "",
    icon: channel.icon || "tower-broadcast",
    official: Boolean(channel.official),
    owner: db.ref.u[channel.owner] ? getUser(uid, channel.owner) : null,
    followers: channel.followers.length,
    following: channel.followers.includes(uid),
    mine: channel.owner === uid,
    canPost: isChannelAdmin(uid, channel),
    posts: Object.keys(channel.posts || {}).length,
    createdAt: channel.ts,
    lastPost: last
      ? {
          id: last.id,
          text: last.post.txt || (last.post.img ? "Foto" : ""),
          hasPhoto: Boolean(last.post.img),
          ts: last.post.ts
        }
      : null
  }
}

function serializePost(uid: string, channelId: string, postId: string, post: ChannelPost, channel: PublicChannel) {
  const comments = Object.entries(post.c || {})
    .sort((a, b) => a[1].ts - b[1].ts)
    .slice(-100)
    .map(([commentId, comment]) => ({
      id: commentId,
      text: comment.txt,
      ts: comment.ts,
      user: db.ref.u[comment.u] ? getUser(uid, comment.u) : null,
      mine: comment.u === uid
    }))
  return {
    id: postId,
    text: post.txt || "",
    image: post.img ? `/file/channel/${channelId}/${postId}/${post.img}` : undefined,
    ts: post.ts,
    user: db.ref.u[post.u] ? getUser(uid, post.u) : null,
    likes: post.l?.length || 0,
    liked: Boolean(post.l?.includes(uid)),
    comments,
    mine: post.u === uid,
    canDelete: post.u === uid || isChannelAdmin(uid, channel)
  }
}

export function listChannels(uid: string): IRepTempB {
  ensureOfficialChannel()
  const list = Object.entries(channels())
    .map(([id, channel]) => serializeChannel(uid, id, channel))
    .sort((a, b) => {
      if (a.official !== b.official) return a.official ? -1 : 1
      if (a.following !== b.following) return a.following ? -1 : 1
      return (b.lastPost?.ts || b.createdAt) - (a.lastPost?.ts || a.createdAt)
    })
  return { code: 200, data: { channels: list } }
}

export function createChannel(uid: string, input: { name?: unknown; desc?: unknown }): IRepTempB {
  ensureOfficialChannel()
  const name = cleanText(input?.name, 60)
  const desc = cleanText(input?.desc, 300)
  if (name.length < 3) return { code: 400, msg: "CHANNEL_NAME_LENGTH" }
  const owned = Object.values(channels()).filter((channel) => channel.owner === uid && !channel.official).length
  if (owned >= 10 && !db.ref.u[uid]?.admin) return { code: 400, msg: "CHANNEL_LIMIT" }
  const duplicate = Object.values(channels()).some((channel) => channel.name.toLowerCase() === name.toLowerCase())
  if (duplicate) return { code: 400, msg: "CHANNEL_NAME_TAKEN" }
  const id = `ch${genhex()}`
  channels()[id] = {
    owner: uid,
    name,
    desc,
    icon: "tower-broadcast",
    followers: [uid],
    admins: [uid],
    posts: {},
    ts: Date.now()
  }
  db.save("h")
  zenderGlobal(uid, "channelupdate", { channelId: id })
  return { code: 200, data: { channel: serializeChannel(uid, id, channels()[id]) } }
}

export function getChannel(uid: string, channelId: string): IRepTempB {
  ensureOfficialChannel()
  const channel = channels()[channelId]
  if (!channel) return { code: 404, msg: "CHANNEL_NOT_FOUND" }
  const posts = Object.entries(channel.posts || {})
    .sort((a, b) => b[1].ts - a[1].ts)
    .slice(0, 100)
    .map(([postId, post]) => serializePost(uid, channelId, postId, post, channel))
  return { code: 200, data: { channel: serializeChannel(uid, channelId, channel), posts } }
}

export function followChannel(uid: string, channelId: string, input: { follow?: unknown }): IRepTempB {
  ensureOfficialChannel()
  const channel = channels()[channelId]
  if (!channel) return { code: 404, msg: "CHANNEL_NOT_FOUND" }
  const follow = input?.follow !== false
  if (follow && !channel.followers.includes(uid)) channel.followers.push(uid)
  if (!follow) channel.followers = channel.followers.filter((id) => id !== uid)
  db.save("h")
  return { code: 200, data: { channel: serializeChannel(uid, channelId, channel) } }
}

export async function createChannelPost(
  uid: string,
  channelId: string,
  input: { text?: unknown; file?: unknown; name?: unknown }
): Promise<IRepTempB> {
  ensureOfficialChannel()
  const channel = channels()[channelId]
  if (!channel) return { code: 404, msg: "CHANNEL_NOT_FOUND" }
  if (!isChannelAdmin(uid, channel)) return { code: 403, msg: "CHANNEL_POST_FORBIDDEN" }
  const text = typeof input?.text === "string" ? input.text.trim().slice(0, 2000) : ""
  const hasFile = typeof input?.file === "string" && input.file.length > 0
  if (!text && !hasFile) return { code: 400, msg: "CHANNEL_POST_EMPTY" }

  const postId = `cp${genhex()}`
  const post: ChannelPost = { u: uid, ts: Date.now(), l: [], c: {} }
  if (text) post.txt = text

  if (hasFile) {
    const match = String(input.file).match(/^data:image\/(jpeg|jpg|png|webp|gif);base64,([A-Za-z0-9+/=]+)$/)
    if (!match) return { code: 400, msg: "CHANNEL_FILE_INVALID" }
    const buffer = Buffer.from(match[2], "base64")
    if (!buffer.length) return { code: 400, msg: "CHANNEL_FILE_INVALID" }
    if (buffer.length > 2500000) return { code: 413, msg: "ACC_FILE_LIMIT" }
    const ext = match[1] === "jpeg" ? "jpg" : match[1]
    const filename = `${postId}.${ext}`
    post.img = filename
    try {
      fs.mkdirSync(CHANNEL_DIR, { recursive: true })
      fs.writeFileSync(`${CHANNEL_DIR}/${filename}`, buffer)
    } catch {
      // File lokal hanya cache instance ini.
    }
    try {
      if (!storageEnabled()) throw new Error("storage off")
      await kvSet(`channel/${postId}`, JSON.stringify({ file: filename, data: input.file, ts: post.ts }))
    } catch (err) {
      console.error("simpan foto channel gagal:", err instanceof Error ? err.message : err)
      return { code: 500, msg: "CHANNEL_SAVE_FAILED" }
    }
  }

  channel.posts = channel.posts || {}
  channel.posts[postId] = post
  if (!channel.followers.includes(uid)) channel.followers.push(uid)
  db.save("h")
  zenderGlobal(uid, "channelupdate", { channelId, postId })
  return { code: 200, data: { post: serializePost(uid, channelId, postId, post, channel), channel: serializeChannel(uid, channelId, channel) } }
}

export function likeChannelPost(uid: string, channelId: string, postId: string): IRepTempB {
  const channel = channels()[channelId]
  const post = channel?.posts?.[postId]
  if (!channel || !post) return { code: 404, msg: "CHANNEL_POST_NOT_FOUND" }
  post.l = post.l || []
  if (post.l.includes(uid)) post.l = post.l.filter((id) => id !== uid)
  else post.l.push(uid)
  db.save("h")
  return { code: 200, data: { postId, likes: post.l.length, liked: post.l.includes(uid) } }
}

export function commentChannelPost(uid: string, channelId: string, postId: string, input: { text?: unknown }): IRepTempB {
  const channel = channels()[channelId]
  const post = channel?.posts?.[postId]
  if (!channel || !post) return { code: 404, msg: "CHANNEL_POST_NOT_FOUND" }
  const text = cleanText(input?.text, 300)
  if (!text) return { code: 400, msg: "CHANNEL_COMMENT_LENGTH" }
  const commentId = `cc${genhex()}`
  post.c = post.c || {}
  post.c[commentId] = { u: uid, txt: text, ts: Date.now() }
  db.save("h")
  zenderGlobal(uid, "channelupdate", { channelId, postId })
  return {
    code: 200,
    data: {
      comment: { id: commentId, text, ts: post.c[commentId].ts, user: getUser(uid, uid), mine: true }
    }
  }
}

export function deleteChannelComment(uid: string, channelId: string, postId: string, commentId: string): IRepTempB {
  const channel = channels()[channelId]
  const post = channel?.posts?.[postId]
  const comment = post?.c?.[commentId]
  if (!channel || !post || !comment) return { code: 404, msg: "CHANNEL_COMMENT_NOT_FOUND" }
  if (comment.u !== uid && !isChannelAdmin(uid, channel)) return { code: 403, msg: "CHANNEL_DELETE_FORBIDDEN" }
  delete post.c![commentId]
  db.save("h")
  return { code: 200, data: { commentId } }
}

export function deleteChannelPost(uid: string, channelId: string, postId: string): IRepTempB {
  const channel = channels()[channelId]
  const post = channel?.posts?.[postId]
  if (!channel || !post) return { code: 404, msg: "CHANNEL_POST_NOT_FOUND" }
  if (post.u !== uid && !isChannelAdmin(uid, channel)) return { code: 403, msg: "CHANNEL_DELETE_FORBIDDEN" }
  if (post.img) {
    const filepath = `${CHANNEL_DIR}/${post.img}`
    if (fs.existsSync(filepath)) fs.rmSync(filepath)
    void kvDel(`channel/${postId}`).catch(() => null)
  }
  delete channel.posts[postId]
  db.save("h")
  zenderGlobal(uid, "channelupdate", { channelId, postId })
  return { code: 200, data: { postId } }
}

export function deleteChannel(uid: string, channelId: string): IRepTempB {
  const channel = channels()[channelId]
  if (!channel) return { code: 404, msg: "CHANNEL_NOT_FOUND" }
  if (channel.official && !db.ref.u[uid]?.admin) return { code: 403, msg: "CHANNEL_DELETE_FORBIDDEN" }
  if (channel.owner !== uid && !db.ref.u[uid]?.admin) return { code: 403, msg: "CHANNEL_DELETE_FORBIDDEN" }
  Object.entries(channel.posts || {}).forEach(([postId, post]) => {
    if (post.img) {
      const filepath = `${CHANNEL_DIR}/${post.img}`
      if (fs.existsSync(filepath)) fs.rmSync(filepath)
      void kvDel(`channel/${postId}`).catch(() => null)
    }
  })
  delete channels()[channelId]
  db.save("h")
  zenderGlobal(uid, "channelupdate", { channelId })
  return { code: 200, data: { channelId } }
}

export function reportChannel(uid: string, channelId: string, postId?: string): IRepTempB {
  const channel = channels()[channelId]
  if (!channel) return { code: 404, msg: "CHANNEL_NOT_FOUND" }
  if (postId) {
    const post = channel.posts?.[postId]
    if (!post) return { code: 404, msg: "CHANNEL_POST_NOT_FOUND" }
    post.reports = post.reports || []
    if (!post.reports.includes(uid)) post.reports.push(uid)
  } else {
    channel.reports = channel.reports || []
    if (!channel.reports.includes(uid)) channel.reports.push(uid)
  }
  db.save("h")
  return { code: 200, data: { reported: true } }
}

export function channelFile(channelId: string, postId: string, filename: string): string | null {
  const post = channels()[channelId]?.posts?.[postId]
  if (!post || post.img !== filename) return null
  const filepath = `${CHANNEL_DIR}/${filename}`
  return fs.existsSync(filepath) ? filepath : null
}

export async function channelFileData(
  channelId: string,
  postId: string,
  filename: string
): Promise<{ buffer: Buffer; type: string } | null> {
  const post = channels()[channelId]?.posts?.[postId]
  if (!post || post.img !== filename) return null
  const filepath = `${CHANNEL_DIR}/${filename}`
  const types: { [ext: string]: string } = { jpg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif" }
  const type = types[filename.split(".").pop()?.toLowerCase() || ""] || "image/jpeg"
  if (fs.existsSync(filepath)) return { buffer: fs.readFileSync(filepath), type }
  try {
    const text = await kvGet(`channel/${postId}`)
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
