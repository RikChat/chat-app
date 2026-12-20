import fs from "fs"
import db from "../main/db"
import { TRoomTypeF } from "../../frontend/types/room.types"
import { IWritterF } from "../../frontend/types/message.types"
import { IRepTempB } from "../types/validate.types"
import { convertGroup, convertMessage, convertUser, escapeWhiteSpace, minimizeMessage, msgNotValid, msgValidTypes, normalizeMessage, sanitizeLocation } from "../main/helper"
import { IMessageTempF } from "../../frontend/types/db.types"
import { IMessageKeyB } from "../types/db.types"
import zender from "../main/zender"
import { getUser } from "./profile.controller"
import { getGlobalMembers } from "./group.controller"
import { RikAIRoom } from "../../frontend/helper/AccountRikAI"
import { clearAIChat, sendAIChat } from "./genai.controller"
import { notifyUser } from "../main/notifications"
import { kvDel, kvGet, kvSet, storageEnabled } from "../main/storage"

const MEDIA_MIME: { [ext: string]: string } = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp", mp4: "video/mp4", webm: "video/webm", m4a: "audio/mp4", mp3: "audio/mpeg", ogg: "audio/ogg", wav: "audio/wav", pdf: "application/pdf" }
export function roomMediaKey(chatkey: string, filename: string): string {
  return `roommedia/${encodeURIComponent(chatkey)}/${encodeURIComponent(filename)}`
}
export async function storeRoomMedia(chatkey: string, filename: string, buffer: Buffer): Promise<void> {
  if (!storageEnabled()) return
  const ext = filename.split(".").pop()?.toLowerCase() || ""
  await kvSet(roomMediaKey(chatkey, filename), JSON.stringify({ mime: MEDIA_MIME[ext] || "application/octet-stream", data: buffer.toString("base64") }))
}
export async function loadRoomMedia(chatkey: string, filename: string): Promise<{ mime: string; buffer: Buffer } | null> {
  const local = `./dist/stg/room/${chatkey}/${filename}`
  if (fs.existsSync(local)) {
    const ext = filename.split(".").pop()?.toLowerCase() || ""
    return { mime: MEDIA_MIME[ext] || "application/octet-stream", buffer: fs.readFileSync(local) }
  }
  if (!storageEnabled()) return null
  try {
    const raw = await kvGet(roomMediaKey(chatkey, filename))
    if (!raw) return null
    const parsed = JSON.parse(raw) as { mime?: string; data?: string }
    if (!parsed.data) return null
    return { mime: parsed.mime || "application/octet-stream", buffer: Buffer.from(parsed.data, "base64") }
  } catch { return null }
}

export async function sendMessage(uid: string, room_id: string, room_type: TRoomTypeF, s: IWritterF): Promise<IRepTempB> {
  if (s.text) s.text = escapeWhiteSpace(s.text)
  const notvalid = msgNotValid(s)
  if (notvalid) return { code: 404, msg: notvalid }
  if (room_id === RikAIRoom.id) return sendAIChat(uid, s.text)
  const cdb = db.ref.c
  let chatkey =
    room_type === "user"
      ? Object.keys(cdb).find((k) => {
          return cdb[k].t === "user" && cdb[k].u.find((usr) => usr === uid) && cdb[k].u.find((usr) => usr === room_id)
        })
      : Object.keys(cdb).find((k) => room_id === "696969" || (cdb[k].t === "group" && k === room_id && cdb[k].u.find((usr) => usr === uid)))
  if (s.edit && !chatkey) {
    if (room_type === "group") return { code: 403, msg: "GRP_KICKED" }
    return { code: 400 }
  }
  if (s.edit && chatkey) return editMessage(uid, chatkey, room_id, room_type, s)
  if (room_type === "group" && !chatkey) return { code: 403, msg: "GRP_KICKED" }
  if (!chatkey) {
    if (!db.ref.u[room_id]) return { code: 404, msg: "FIND_NOTFOUND" }
    chatkey = `${uid}u${room_id}`
    db.ref.c[chatkey] = {
      u: [uid, room_id],
      c: chatkey,
      t: "user"
    }
    db.save("c")
  }
  if (!db.ref.c[chatkey].c) {
    db.ref.c[chatkey].c = chatkey
    db.save("c")
  }

  const dbOld = (db.fileGet(chatkey, "room") || {}) as IMessageKeyB

  // Anti-duplikat: kalau respons HTTP pertama hilang di jalan lalu klien
  // retry dengan cid yang sama, kembalikan pesan yang sudah tersimpan
  // alih-alih membuat pesan kedua. Status klien pun bisa berubah dari
  // "mengirim" menjadi terkirim.
  if (s.cid) {
    const existingId = Object.keys(dbOld).find((k) => dbOld[k].cid === s.cid && dbOld[k].u === uid)
    if (existingId) {
      const users0 = room_id === "696969" ? getGlobalMembers(uid, dbOld) : cdb[chatkey].u
      return {
        code: 200,
        data: {
          chat: normalizeMessage(existingId, dbOld[existingId]),
          roomdata: cdb[chatkey].t === "user" ? convertUser(room_id) : convertGroup(chatkey),
          users: users0.map((usr) => getUser(uid, usr))
        }
      }
    }
  }

  const newChat: IMessageTempF = convertMessage(uid, s)

  if (s.type) {
    newChat.type = s.type
    if (msgValidTypes.find((vt) => vt === s.type)) {
      const dataurl = decodeURIComponent(s.filesrc as string)
      const base64 = dataurl.split(",")[1]
      if (!base64) return { code: 400, msg: "MSG_NO_FILE_SENT" }
      const buffer = Buffer.from(base64, "base64")
      if (buffer.length < 1) return { code: 400, msg: "MSG_NO_FILE_SENT" }
      if (buffer.length > 2500000) return { code: 413, msg: "ACC_FILE_LIMIT" }
      const uniq = Date.now().toString(36)
      const fpath = "./dist/stg/room"
      fs.mkdirSync(`${fpath}/${chatkey}`, { recursive: true })

      let fname: string
      if (s.type === "voice") {
        // Pertahankan format asli MediaRecorder (m4a/webm/ogg). Cara lama
        // memaksa .ogg lalu mencoba ffmpeg yang tidak tersedia di Vercel,
        // sehingga file WebM/MP4 berlabel OGG dan gagal diputar penerima.
        const mime = /^data:([^;,]+)/i.exec(dataurl)?.[1]?.toLowerCase() || ""
        const fromName = /\.([a-z0-9]{2,5})$/i.exec(s.filename || "")?.[1]?.toLowerCase()
        const allowed = ["m4a", "mp4", "webm", "ogg", "mp3", "wav"]
        const ext =
          fromName && allowed.includes(fromName)
            ? fromName
            : mime.includes("mp4")
              ? "m4a"
              : mime.includes("webm")
                ? "webm"
                : mime.includes("ogg")
                  ? "ogg"
                  : mime.includes("mpeg")
                    ? "mp3"
                    : mime.includes("wav")
                      ? "wav"
                      : "webm"
        fname = `voice-${uniq}-${uid}.${ext}`
      } else {
        const safeName = (s.filename || "file").replace(/[\\/]/g, "_")
        fname = `${uniq}_${safeName}`
      }
      fs.writeFileSync(`${fpath}/${chatkey}/${fname}`, buffer)
      // Simpan juga permanen: foto/video tetap tampil dan bisa diteruskan
      // walau instance server berganti.
      await storeRoomMedia(chatkey, fname, buffer).catch((err) => console.error("simpan media permanen gagal:", err))
      newChat.source = fname
    }
  }

  const chat_id = "c" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7)
  newChat.timestamp = Date.now()

  dbOld[chat_id] = minimizeMessage(uid, newChat)
  db.fileSet(chatkey, "room", dbOld)

  const users = room_id === "696969" ? getGlobalMembers(uid, dbOld) : cdb[chatkey].u

  const chatData = { ...newChat, id: chat_id }
  const dataZender = {
    chat: chatData,
    roomdata: cdb[chatkey].t === "user" ? convertUser(uid) : convertGroup(chatkey),
    users: users.map((usr) => getUser(usr, uid))
  }
  const dataRep = {
    chat: chatData,
    roomdata: cdb[chatkey].t === "user" ? convertUser(room_id) : convertGroup(chatkey),
    users: users.map((usr) => getUser(uid, usr))
  }

  const onlineUsers = room_id === "696969" ? getAllOnlineUsers() : users
  onlineUsers.forEach((usr) => zender(uid, usr, "sendmessage", dataZender))

  if (room_id !== "696969") {
    const senderName = db.ref.u[uid]?.dname || db.ref.u[uid]?.uname || "RIK FREE CHAT"
    const preview = s.text
      ? s.text.slice(0, 140)
      : s.type === "image"
        ? "Mengirim foto"
        : s.type === "video"
          ? "Mengirim video"
          : s.type === "voice"
            ? "Mengirim pesan suara"
            : s.type === "location"
              ? s.location?.liveUntil
                ? "Membagikan lokasi langsung"
                : "Mengirim lokasi"
            : s.type
              ? "Mengirim file"
              : (s.text || "Pesan baru").slice(0, 140)
    const groupName = cdb[chatkey].t === "group" ? cdb[chatkey].n || "Grup" : ""
    users
      .filter((usr) => usr !== uid)
      .forEach((usr) => {
        void notifyUser(usr, {
          title: groupName || senderName,
          body: groupName ? `${senderName}: ${preview}` : preview,
          url: "/app",
          tag: `message-${chatkey}`,
          kind: "message"
        }).catch((err) => console.error("notifikasi pesan gagal:", err))
      })
  }

  return { code: 200, data: dataRep }
}

export function editMessage(uid: string, chatkey: string, room_id: string, room_type: TRoomTypeF, s: IWritterF): IRepTempB {
  if (!s.edit) return { code: 400 }
  if (!chatkey) return { code: 403, msg: "GRP_KICKED" }
  const cdb = db.ref.c[chatkey]
  if (!cdb) return { code: 400 }

  const dbOld = (db.fileGet(chatkey, "room") || {}) as IMessageKeyB

  if (!dbOld[s.edit]) return { code: 400 }
  if (dbOld[s.edit].u !== uid) return { code: 403, msg: "MSG_NOT_OWNER" }
  if ((!dbOld[s.edit].ty || dbOld[s.edit].ty === "text") && (!s.text || s.text.length < 1)) {
    return { code: 404, msg: "CONTENT_EMPTY" }
  }
  if (dbOld[s.edit].ty === "deleted") {
    return { code: 404, msg: "MSG_EDIT_DELETED" }
  }
  if (dbOld[s.edit].ty === "voice" || dbOld[s.edit].ty === "call" || dbOld[s.edit].ty === "location") {
    return { code: 404, msg: "MSG_EDIT_OTHER" }
  }
  const oldts = dbOld[s.edit].ts || 761
  if (Date.now() > oldts + 1000 * 60 * 15) {
    return { code: 404, msg: "CONTENT_EDIT_EXPIRED" }
  }

  dbOld[s.edit].txt = s.text
  dbOld[s.edit].e = Date.now()
  db.fileSet(chatkey, "room", dbOld)

  const chatData = { ...normalizeMessage(s.edit, dbOld[s.edit]) }

  const users = room_id === "696969" ? getGlobalMembers(uid, dbOld) : cdb.u

  const dataZender = {
    chat: chatData,
    roomdata: cdb.t === "user" ? convertUser(uid) : convertGroup(chatkey),
    users: users.map((usr) => getUser(usr, uid))
  }
  const dataRep = {
    chat: chatData,
    roomdata: cdb.t === "user" ? convertUser(room_id) : convertGroup(chatkey),
    users: users.map((usr) => getUser(uid, usr))
  }
  const onlineUsers = room_id === "696969" ? getAllOnlineUsers() : users
  onlineUsers.forEach((usr) => zender(uid, usr, "editmessage", dataZender))

  return { code: 200, data: dataRep }
}

export function delMessage(uid: string, target: string, room: string, message_id: string): IRepTempB {
  const cdb = db.ref.c
  const chatkey =
    room === "user"
      ? Object.keys(cdb).find((k) => {
          return cdb[k].t === "user" && cdb[k].u.find((usr) => usr === uid) && cdb[k].u.find((usr) => usr === target)
        })
      : Object.keys(cdb).find((k) => target === "696969" || (cdb[k].t === "group" && k === target && cdb[k].u.find((usr) => usr === uid)))

  if (!chatkey) return { code: 403, msg: "GRP_KICKED" }

  const roomkey = chatkey as string
  const dbOld = (db.fileGet(roomkey, "room") || {}) as IMessageKeyB
  if (!dbOld[message_id]) return { code: 400 }
  if (dbOld[message_id].u !== uid) return { code: 403, msg: "MSG_NOT_OWNER" }

  dbOld[message_id].d = true
  dbOld[message_id].txt = "deleted"
  dbOld[message_id].ty = "deleted"
  delete dbOld[message_id].r
  const sources = dbOld[message_id].i

  if (sources) {
    const fpath = "./dist/stg/room"
    if (!fs.existsSync(`${fpath}`)) fs.mkdirSync(`${fpath}`)
    if (!fs.existsSync(`${fpath}/${chatkey}`)) fs.mkdirSync(`${fpath}/${chatkey}`)
    if (fs.existsSync(`${fpath}/${chatkey}/${sources}`)) fs.rmSync(`${fpath}/${chatkey}/${sources}`, { force: true })
  }
  if (sources && storageEnabled()) void kvDel(roomMediaKey(chatkey, sources)).catch(() => undefined)
  delete dbOld[message_id].i
  delete dbOld[message_id].loc
  delete dbOld[message_id].rx
  delete dbOld[message_id].fw
  db.fileSet(chatkey, "room", dbOld)

  const chatData = { ...normalizeMessage(message_id, dbOld[message_id]) }

  const users = target === "696969" ? getGlobalMembers(uid, dbOld) : cdb[chatkey].u

  const dataZender = {
    chat: chatData,
    roomdata: cdb[chatkey].t === "user" ? convertUser(uid) : convertGroup(chatkey),
    users: users.map((usr) => getUser(usr, uid))
  }
  const dataRep = {
    chat: chatData,
    roomdata: cdb[chatkey].t === "user" ? convertUser(target) : convertGroup(chatkey),
    users: users.map((usr) => getUser(uid, usr))
  }

  const onlineUsers = target === "696969" ? getAllOnlineUsers() : users

  onlineUsers.forEach((usr) => zender(uid, usr, "deletemessage", dataZender))

  return { code: 200, data: dataRep }
}

function getAllOnlineUsers(): string[] {
  const udb = db.ref.u

  const usr = Object.keys(udb)
    .filter((k) => {
      return udb[k].socket
    })
    .map((k) => udb[k].id)

  return usr
}

// Bersihkan Chat: sederhana, satu konfirmasi di frontend, lalu semua
// pesan hilang dari tampilan pengguna yang membersihkan saja. Setiap
// pesan ditandai h=[uid] (mekanisme yang sama dengan hapus log
// panggilan) sehingga server tidak lagi mengirimnya ke pengguna ini —
// tetap bersih setelah relog/ganti perangkat — sementara lawan bicara
// dan anggota grup lain tetap punya pesannya. Pengguna tetap berada di
// chat/grup; pesan baru setelah ini masuk normal. Berlaku chat
// pribadi, grup (semua anggota, bukan hanya pemilik), dan Global.
export function clearHistory(uid: string, room_type: string, room_id: string): IRepTempB {
  if (room_id === RikAIRoom.id) return clearAIChat(uid)
  const cdb = db.ref.c
  const ckey =
    room_type === "user"
      ? Object.keys(cdb).find((k) => {
          return cdb[k].t === "user" && cdb[k].u.find((usr) => usr === uid) && cdb[k].u.find((usr) => usr === room_id)
        })
      : Object.keys(cdb).find((k) => room_id === "696969" || (cdb[k].t === "group" && k === room_id && cdb[k].u.find((usr) => usr === uid)))

  if (!ckey) return { code: 400 }

  const filekey = cdb[ckey].c || ckey
  const dbOld = (db.fileGet(filekey, "room") || {}) as IMessageKeyB
  let cleared = 0
  Object.keys(dbOld).forEach((mid) => {
    const msg = dbOld[mid]
    if (!msg.h) msg.h = []
    if (!msg.h.includes(uid)) {
      msg.h.push(uid)
      cleared++
    }
  })
  if (cleared) db.fileSet(filekey, "room", dbOld)

  // Sesi lain milik pengguna yang sama ikut bersih saat itu juga.
  zender(uid, uid, "clearhistory", { roomid: cdb[ckey].t === "user" ? room_id : ckey, force: true })

  return { code: 200, data: { cleared } }
}

// Hapus log panggilan untuk user ini saja: pesan call ditandai h=[uid]
// sehingga tidak lagi dikirim ke user tersebut, tetapi tetap ada untuk
// lawan bicara. body: { all: true } atau { items: [{ room_id, message_id }] }
export function delCallLog(uid: string, s: { all?: boolean; items?: { room_id: string; message_id: string }[] }): IRepTempB {
  const cdb = db.ref.c
  const wanted = new Map<string, Set<string>>()
  if (!s?.all) {
    if (!Array.isArray(s?.items) || s.items.length < 1) return { code: 400 }
    s.items.forEach((it) => {
      if (!it?.room_id || !it?.message_id) return
      if (!wanted.has(it.room_id)) wanted.set(it.room_id, new Set())
      wanted.get(it.room_id)?.add(it.message_id)
    })
    if (wanted.size < 1) return { code: 400 }
  }
  let deleted = 0
  const deletedIds: string[] = []
  Object.keys(cdb)
    .filter((k) => cdb[k].t === "user" && cdb[k].u.includes(uid))
    .forEach((k) => {
      const other = cdb[k].u.find((usr) => usr !== uid) as string
      if (!s.all && !wanted.has(other)) return
      const dbOld = (db.fileGet(cdb[k].c || k, "room") || {}) as IMessageKeyB
      let changed = false
      Object.keys(dbOld).forEach((mid) => {
        const msg = dbOld[mid]
        if (msg.ty !== "call") return
        if (!s.all && !wanted.get(other)?.has(mid)) return
        if (!msg.h) msg.h = []
        if (!msg.h.includes(uid)) {
          msg.h.push(uid)
          changed = true
          deleted++
          deletedIds.push(mid)
        }
      })
      if (changed) db.fileSet(cdb[k].c || k, "room", dbOld)
    })
  return { code: 200, data: { deleted, ids: deletedIds } }
}


function resolveChatKey(uid: string, room_id: string, room_type: TRoomTypeF): string | undefined {
  const cdb = db.ref.c
  return room_type === "user"
    ? Object.keys(cdb).find((k) => cdb[k].t === "user" && cdb[k].u.includes(uid) && cdb[k].u.includes(room_id))
    : Object.keys(cdb).find((k) => room_id === "696969" || (cdb[k].t === "group" && k === room_id && cdb[k].u.includes(uid)))
}

const allowedReactions = ["❤️", "😂", "😮", "😢", "👍", "🙏"]
export function reactMessage(uid: string, room_id: string, room_type: TRoomTypeF, message_id: string, emoji: string): IRepTempB {
  if (!allowedReactions.includes(emoji)) return { code: 400, msg: "REACTION_INVALID" }
  const chatkey = resolveChatKey(uid, room_id, room_type)
  if (!chatkey) return { code: 403, msg: "GRP_KICKED" }
  const dbOld = (db.fileGet(chatkey, "room") || {}) as IMessageKeyB
  const msg = dbOld[message_id]
  if (!msg || msg.d || msg.ty === "deleted" || msg.ty === "call") return { code: 404, msg: "MSG_NOT_FOUND" }
  if (!msg.rx) msg.rx = {}
  // Satu pengguna hanya punya satu reaksi; ketuk emoji yang sama untuk melepas.
  let hadSame = false
  for (const key of Object.keys(msg.rx)) {
    if (key === emoji && msg.rx[key].includes(uid)) hadSame = true
    msg.rx[key] = msg.rx[key].filter((id) => id !== uid)
    if (!msg.rx[key].length) delete msg.rx[key]
  }
  if (!hadSame) msg.rx[emoji] = [...(msg.rx[emoji] || []), uid]
  db.fileSet(chatkey, "room", dbOld)
  const cdb = db.ref.c[chatkey]
  const users = room_id === "696969" ? getGlobalMembers(uid, dbOld) : cdb.u
  const chatData = { ...normalizeMessage(message_id, msg) }
  const dataZender = { chat: chatData, roomdata: cdb.t === "user" ? convertUser(uid) : convertGroup(chatkey), users: users.map((usr) => getUser(usr, uid)) }
  const dataRep = { chat: chatData, roomdata: cdb.t === "user" ? convertUser(room_id) : convertGroup(chatkey), users: users.map((usr) => getUser(uid, usr)) }
  const onlineUsers = room_id === "696969" ? getAllOnlineUsers() : users
  onlineUsers.forEach((usr) => zender(uid, usr, "reactionmessage", dataZender))
  return { code: 200, data: dataRep }
}

export async function forwardMessage(uid: string, source_id: string, source_type: TRoomTypeF, message_id: string, target_id: string, target_type: TRoomTypeF): Promise<IRepTempB> {
  const sourceKey = resolveChatKey(uid, source_id, source_type)
  if (!sourceKey) return { code: 403, msg: "GRP_KICKED" }
  const sourceDb = (db.fileGet(sourceKey, "room") || {}) as IMessageKeyB
  const original = sourceDb[message_id]
  if (!original || original.d || original.ty === "deleted" || original.ty === "call" || original.ty === "location") return { code: 404, msg: "MSG_NOT_FOUND" }
  let targetKey = resolveChatKey(uid, target_id, target_type)
  if (!targetKey) {
    if (target_type !== "user" || !db.ref.u[target_id]) return { code: 404, msg: "FIND_NOTFOUND" }
    targetKey = `${uid}u${target_id}`
    db.ref.c[targetKey] = { u: [uid, target_id], c: targetKey, t: "user" }
    db.save("c")
  }
  const targetDb = (db.fileGet(targetKey, "room") || {}) as IMessageKeyB
  const chat_id = "c" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7)
  const copied = { ...original, u: uid, ts: Date.now(), w: [], fw: true }
  delete copied.r; delete copied.e; delete copied.rx; delete copied.cid; delete copied.h; delete copied.loc
  if (copied.i) {
    const media = await loadRoomMedia(sourceKey, copied.i)
    if (!media) return { code: 404, msg: "MSG_MEDIA_GONE" }
    const toDir = `./dist/stg/room/${targetKey}`
    fs.mkdirSync(toDir, { recursive: true })
    const safeName = copied.i.replace(/[\\/]/g, "_")
    copied.i = `fwd-${Date.now().toString(36)}-${safeName}`
    fs.writeFileSync(`${toDir}/${copied.i}`, media.buffer)
    await storeRoomMedia(targetKey, copied.i, media.buffer).catch((err) => console.error("simpan media teruskan gagal:", err))
  }
  targetDb[chat_id] = copied
  db.fileSet(targetKey, "room", targetDb)
  const cdb = db.ref.c[targetKey]
  const users = target_id === "696969" ? getGlobalMembers(uid, targetDb) : cdb.u
  const chatData = { ...normalizeMessage(chat_id, copied) }
  const dataZender = { chat: chatData, roomdata: cdb.t === "user" ? convertUser(uid) : convertGroup(targetKey), users: users.map((usr) => getUser(usr, uid)) }
  const dataRep = { chat: chatData, roomdata: cdb.t === "user" ? convertUser(target_id) : convertGroup(targetKey), users: users.map((usr) => getUser(uid, usr)) }
  const onlineUsers = target_id === "696969" ? getAllOnlineUsers() : users
  onlineUsers.forEach((usr) => zender(uid, usr, "sendmessage", dataZender))
  return { code: 200, data: dataRep }
}

// Live location: pemilik pesan memperbarui titik lokasi langsungnya.
// Hanya pemilik, hanya pesan lokasi yang masih live, maksimal sampai
// liveUntil. Berhenti manual menandai liveStopped.
export function updateLiveLocation(uid: string, room_id: string, room_type: TRoomTypeF, message_id: string, body: { lat?: number; lng?: number; acc?: number; stop?: boolean }): IRepTempB {
  const chatkey = resolveChatKey(uid, room_id, room_type)
  if (!chatkey) return { code: 403, msg: "GRP_KICKED" }
  const dbOld = (db.fileGet(chatkey, "room") || {}) as IMessageKeyB
  const msg = dbOld[message_id]
  if (!msg || msg.d || msg.ty !== "location" || !msg.loc) return { code: 404, msg: "MSG_NOT_FOUND" }
  if (msg.u !== uid) return { code: 403, msg: "MSG_NOT_OWNER" }
  if (!msg.loc.liveUntil || msg.loc.liveStopped) return { code: 400, msg: "LOCATION_NOT_LIVE" }
  if (body?.stop) {
    msg.loc = { ...msg.loc, liveStopped: true, ts: Date.now() }
  } else {
    if (Date.now() > msg.loc.liveUntil) return { code: 400, msg: "LOCATION_LIVE_ENDED" }
    const clean = sanitizeLocation({ lat: Number(body?.lat), lng: Number(body?.lng), acc: body?.acc })
    if (!clean) return { code: 400, msg: "MSG_LOCATION_INVALID" }
    // Batasi banjir update: abaikan yang terlalu rapat dari update terakhir.
    if (msg.loc.ts && Date.now() - msg.loc.ts < 4000) return { code: 200, data: { chat: normalizeMessage(message_id, msg) } }
    msg.loc = { ...clean, liveUntil: msg.loc.liveUntil }
  }
  db.fileSet(chatkey, "room", dbOld)
  const cdb = db.ref.c[chatkey]
  const users = room_id === "696969" ? getGlobalMembers(uid, dbOld) : cdb.u
  const chatData = { ...normalizeMessage(message_id, msg) }
  const dataZender = { chat: chatData, roomdata: cdb.t === "user" ? convertUser(uid) : convertGroup(chatkey), users: users.map((usr) => getUser(usr, uid)) }
  const dataRep = { chat: chatData, roomdata: cdb.t === "user" ? convertUser(room_id) : convertGroup(chatkey), users: users.map((usr) => getUser(uid, usr)) }
  const onlineUsers = room_id === "696969" ? getAllOnlineUsers() : users
  onlineUsers.forEach((usr) => zender(uid, usr, "locationmessage", dataZender))
  return { code: 200, data: dataRep }
}

// Tandai semua pesan masuk di room sebagai dibaca (versi HTTP dari
// event socket readAllMessages, untuk klien polling seperti SapaRik).
export function markRoomRead(uid: string, room_id: string, room_type: "user" | "group"): IRepTempB {
  const cdb = db.ref.c
  const chatkey =
    room_type === "user"
      ? Object.keys(cdb).find((k) => cdb[k].t === "user" && cdb[k].u.includes(uid) && cdb[k].u.includes(room_id))
      : Object.keys(cdb).find((k) => cdb[k].t === "group" && k === room_id && cdb[k].u.includes(uid))
  if (!chatkey) return { code: 200, data: { ok: true } }
  const dbOld = (db.fileGet(chatkey, "room") || {}) as IMessageKeyB
  let changed = false
  Object.keys(dbOld).forEach((k) => {
    if (dbOld[k].u !== uid && !(dbOld[k].w || []).includes(uid)) {
      if (!dbOld[k].w) dbOld[k].w = []
      dbOld[k].w!.push(uid)
      changed = true
    }
  })
  if (changed) {
    db.fileSet(chatkey, "room", dbOld)
    cdb[chatkey].u.forEach((usr) => zender(uid, usr, "readAllMessages", { roomid: room_type === "user" ? uid : room_id }))
  }
  return { code: 200, data: { ok: true } }
}
