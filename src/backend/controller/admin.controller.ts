import db from "../main/db"
import { notifyUser } from "../main/notifications"
import { presenceOf } from "../main/presenceStore"
import { deleteCoverPhoto, deleteProfilePhoto } from "../main/profileStore"
import zender, { zenderGlobal } from "../main/zender"
import { pendingVerifyRequests } from "./misi.controller"
import { IMessageKeyB } from "../types/db.types"
import { IRepTempB } from "../types/validate.types"

export function isAdmin(uid?: string): boolean {
  return Boolean(uid && db.ref.u[uid]?.admin)
}

function userRow(uid: string) {
  const user = db.ref.u[uid]
  const presence = presenceOf(uid)
  return {
    id: uid,
    username: user.uname,
    displayname: user.dname,
    image: user.img,
    bio: user.bio,
    badges: user.b || [],
    admin: Boolean(user.admin),
    banned: Boolean(user.banned),
    online: presence.online,
    lastSeen: presence.lastSeen,
    // Pengguna lama yang terdaftar sebelum pencatatan ini tidak punya
    // tanggal daftar; kirim null agar frontend menampilkan "tidak tercatat".
    registeredAt: typeof user.reg === "number" && user.reg > 0 ? user.reg : null
  }
}

function jakartaDayStart(now: number): number {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now)
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value || 0)
  // Asia/Jakarta selalu UTC+7 (tanpa DST).
  return Date.UTC(get("year"), get("month") - 1, get("day")) - 7 * 60 * 60 * 1000
}

export function adminOverview(): IRepTempB {
  // Pendaftar terbaru dulu; yang tanggal daftarnya tidak tercatat di bawah.
  const users = Object.keys(db.ref.u).map(userRow).sort((a, b) => (b.registeredAt || 0) - (a.registeredAt || 0) || a.displayname.localeCompare(b.displayname))
  const now = Date.now()
  const todayStart = jakartaDayStart(now)
  const messages: Array<{ chatkey: string; messageid: string; userid: string; username: string; displayname: string; text: string; timestamp: number; room: string }> = []
  for (const chatkey of Object.keys(db.ref.c)) {
    const room = (db.fileGet(chatkey, "room") || {}) as IMessageKeyB
    for (const messageid of Object.keys(room)) {
      const message = room[messageid]
      if (!message || message.d) continue
      const sender = db.ref.u[message.u]
      messages.push({
        chatkey,
        messageid,
        userid: message.u,
        username: sender?.uname || message.u,
        displayname: sender?.dname || sender?.uname || message.u,
        text: message.txt || (message.ty ? `[${message.ty}]` : "[pesan]"),
        timestamp: message.ts,
        room: db.ref.c[chatkey].t === "group" ? db.ref.c[chatkey].n || "Grup" : "Chat pribadi"
      })
    }
  }
  messages.sort((a, b) => b.timestamp - a.timestamp)
  return {
    code: 200,
    data: {
      stats: {
        users: users.length,
        registeredToday: users.filter((user) => user.registeredAt && user.registeredAt >= todayStart).length,
        registeredWeek: users.filter((user) => user.registeredAt && user.registeredAt >= now - 7 * 24 * 60 * 60 * 1000).length,
        online: users.filter((user) => user.online).length,
        banned: users.filter((user) => user.banned).length,
        verified: users.filter((user) => user.badges.includes(6)).length,
        posts: Object.keys(db.ref.p || {}).length,
        stories: Object.keys(db.ref.s || {}).length,
        channels: Object.keys(db.ref.h || {}).length,
        chats: Object.keys(db.ref.c || {}).length
      },
      users,
      verifyRequests: pendingVerifyRequests(),
      messages: messages.slice(0, 50)
    }
  }
}

export function adminSetBan(adminId: string, uid: string, banned: boolean): IRepTempB {
  if (!db.ref.u[uid]) return { code: 404, msg: "FIND_NOTFOUND" }
  if (uid === adminId || db.ref.u[uid].admin) return { code: 403, msg: "ADMIN_PROTECTED" }
  db.ref.u[uid].banned = banned
  db.save("u")
  zender(adminId, uid, banned ? "adminbanned" : "adminunbanned", { force: true })
  return { code: 200, data: { user: userRow(uid) } }
}

export function adminSetBadge(uid: string, verified: boolean): IRepTempB {
  if (!db.ref.u[uid]) return { code: 404, msg: "FIND_NOTFOUND" }
  const badges = new Set(db.ref.u[uid].b || [])
  if (verified) badges.add(6)
  else if (!db.ref.u[uid].admin) badges.delete(6)
  db.ref.u[uid].b = [...badges].sort((a, b) => a - b)
  db.save("u")
  return { code: 200, data: { user: userRow(uid) } }
}

export async function adminBroadcast(adminId: string, titleRaw: unknown, bodyRaw: unknown): Promise<IRepTempB> {
  const title = typeof titleRaw === "string" ? titleRaw.trim().slice(0, 90) : ""
  const body = typeof bodyRaw === "string" ? bodyRaw.trim().slice(0, 500) : ""
  if (!title || !body) return { code: 400, msg: "BROADCAST_EMPTY" }
  const recipients = Object.keys(db.ref.u).filter((uid) => uid !== adminId && !db.ref.u[uid].banned)
  // Simpan permanen: broadcast lama hanya toast sesaat, pengguna yang
  // offline / di instance lain tidak pernah melihatnya.
  const item = { id: `bc${Date.now().toString(36)}`, title, body, ts: Date.now() }
  db.ref.k.broadcasts = [...(db.ref.k.broadcasts || []), item].slice(-20)
  db.save("k")
  zenderGlobal(adminId, "adminbroadcast", { title, body })
  await Promise.allSettled(recipients.map((uid) => notifyUser(uid, { title, body, url: "/app", tag: `broadcast-${Date.now()}`, kind: "post" }, true)))
  return { code: 200, data: { recipients: recipients.length } }
}

export function adminDeleteMessage(chatkey: string, messageid: string): IRepTempB {
  if (!db.ref.c[chatkey]) return { code: 404, msg: "ROOM_NOT_FOUND" }
  const room = (db.fileGet(chatkey, "room") || {}) as IMessageKeyB
  if (!room[messageid]) return { code: 404, msg: "MSG_NOT_FOUND" }
  room[messageid] = { ...room[messageid], d: true, txt: undefined, ty: undefined, i: undefined }
  db.fileSet(chatkey, "room", room)
  return { code: 200, data: { chatkey, messageid } }
}

export async function adminDeleteUser(adminId: string, uid: string): Promise<IRepTempB> {
  const user = db.ref.u[uid]
  if (!user) return { code: 404, msg: "FIND_NOTFOUND" }
  if (uid === adminId || user.admin) return { code: 403, msg: "ADMIN_PROTECTED" }
  const deleted = { id: uid, username: user.uname, displayname: user.dname }
  delete db.ref.u[uid]
  for (const other of Object.values(db.ref.u)) {
    if (other.req) other.req = other.req.filter((id) => id !== uid)
  }
  for (const chat of Object.values(db.ref.c || {})) chat.u = (chat.u || []).filter((id) => id !== uid)
  for (const [postid, post] of Object.entries(db.ref.p || {})) {
    if (post.u === uid) { delete db.ref.p[postid]; continue }
    if (post.l) post.l = post.l.filter((id) => id !== uid)
    if (post.c) for (const [commentid, comment] of Object.entries(post.c)) if (comment.u === uid) delete post.c[commentid]
  }
  for (const [storyid, story] of Object.entries(db.ref.s || {})) {
    if (story.u === uid) { delete db.ref.s[storyid]; continue }
    if (story.v) story.v = story.v.filter((id) => id !== uid)
  }
  for (const [channelid, channel] of Object.entries(db.ref.h || {})) {
    if (channel.owner === uid && !channel.official) { delete db.ref.h[channelid]; continue }
    channel.followers = (channel.followers || []).filter((id) => id !== uid)
    if (channel.admins) channel.admins = channel.admins.filter((id) => id !== uid)
    if (channel.reports) channel.reports = channel.reports.filter((id) => id !== uid)
    for (const [postid, post] of Object.entries(channel.posts || {})) {
      if (post.u === uid) { delete channel.posts[postid]; continue }
      if (post.l) post.l = post.l.filter((id) => id !== uid)
      if (post.reports) post.reports = post.reports.filter((id) => id !== uid)
      if (post.c) for (const [commentid, comment] of Object.entries(post.c)) if (comment.u === uid) delete post.c[commentid]
    }
  }
  if (db.ref.n) delete db.ref.n[uid]
  for (const call of Object.values(db.ref.v || {})) call.u = (call.u || []).filter((participant) => participant.id !== uid)
  db.save("u", "c", "p", "s", "n", "h")
  await deleteProfilePhoto(uid).catch(() => undefined)
  await deleteCoverPhoto(uid).catch(() => undefined)
  return { code: 200, data: { user: deleted } }
}

export function latestBroadcast(): IRepTempB {
  const list = db.ref.k.broadcasts || []
  return { code: 200, data: { broadcast: list[list.length - 1] || null } }
}
