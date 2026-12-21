import fs from "fs"
import db from "../main/db"
import { getUser } from "./profile.controller"
import { convertGroup, convertUser, escapeWhiteSpace, isProd, normalizeMessage, normalizeUsername, rUid, usernameError } from "../main/helper"
import cfg from "../main/cfg"
import { deleteCoverPhoto, loadCoverPhoto, loadProfilePhoto, saveCoverPhoto, saveProfilePhoto } from "../main/profileStore"
import { saveMood, syncMoods } from "../main/moodStore"
import { IChatsF, IRoomDataF, MeDB, SocketDB } from "../../frontend/types/db.types"
import { IRepTempB } from "../types/validate.types"
import { IAccountB } from "../types/account.types"
import { PEER_CONFIG } from "../../config/peer.config.json"
import relay from "../main/relay"
import { recordLoginDay } from "./misi.controller"

function initSocketClient(uid: string): SocketDB {
  const id = rUid()
  db.ref.u[uid].socket = id
  const host = (isProd ? cfg.APP_HOST : `localhost:${cfg.APP_PORT}`) as string
  return { id, host }
}

// Pulihkan nama sampul dari penyimpanan permanen bila database utama
// di instance ini belum membawa sampul terbaru.
async function syncCover(uid: string): Promise<void> {
  const udb = db.ref.u[uid]
  if (!udb) return
  const stored = await loadCoverPhoto(uid)
  if (stored && stored.img !== udb.cover) {
    udb.cover = stored.img
    udb.coverData = stored.imgData
    db.save("u")
  }
}

export async function getMe(uid: string): Promise<IRepTempB> {
  const udb = db.ref.u[uid]
  if (!udb) return { code: 400 }
  recordLoginDay(uid)
  // Pulihkan nama foto dari penyimpanan permanen bila database utama
  // di instance ini belum membawa foto terbaru.
  const stored = await loadProfilePhoto(uid)
  if (stored && stored.img !== udb.img) {
    udb.img = stored.img
    udb.imgData = stored.imgData
    db.save("u")
  }

  await syncCover(uid)

  const relatedIds = new Set<string>([uid, ...(udb.req || [])])
  Object.values(db.ref.c).forEach((chat) => {
    if (chat.u.includes(uid)) chat.u.forEach((id) => relatedIds.add(id))
  })
  await syncMoods([...relatedIds])

  const meData: MeDB = {
    id: udb.id,
    username: udb.uname as string,
    displayname: udb.dname as string,
    image: udb.img,
    cover: udb.cover,
    bio: udb.bio,
    mood: udb.mood,
    badges: udb.b,
    admin: Boolean(udb.admin),
    chatPrefs: udb.chatPrefs || {}
  }
  meData.email = udb.data.map((usr) => {
    return { email: <string>usr.email, provider: <string>usr.provider }
  })

  if (udb.req && udb.req.length >= 1) {
    meData.req = udb.req.map((userid) => {
      return getUser(uid, userid)
    })
  }

  if (udb.socket) {
    const client = relay.get(udb.socket)?.socket
    if (client) client.send(JSON.stringify({ type: "newLoggedIn", uid }))
  }

  const data: IAccountB = {
    me: meData,
    socket: initSocketClient(uid),
    v: db.ref.k.v
  }

  const cdb = db.ref.c
  const meChatList: IChatsF[] = Object.keys(cdb)
    .filter((k) => {
      return cdb[k].u.find((usr) => usr === uid) && (cdb[k].c || cdb[k].f === 1)
    })
    .map((k) => {
      const chatFile = db.fileGet(cdb[k].c as string, "room") || {}
      const isUser = cdb[k].t === "user" ? true : false
      const rdb: IRoomDataF = isUser ? convertUser(cdb[k].u.find((usr) => usr !== uid) as string) : convertGroup(k)
      return {
        u: cdb[k].u.map((usr) => getUser(uid, usr)),
        m: Object.keys(chatFile)
          .filter((msgkey) => !(chatFile[msgkey].h || []).includes(uid))
          .map((msgkey) => normalizeMessage(msgkey, chatFile[msgkey])),
        r: rdb
      }
    })

  data.c = meChatList
  data.peer = PEER_CONFIG || null

  return { code: 200, data: data }
}


// State untuk klien polling (SapaRik): me + daftar chat TANPA membuat
// sesi socket baru, supaya tidak menutup sesi Rik Free Chat pengguna
// yang sama (isUser memicu ForceClose di tab lain).
export async function getState(uid: string): Promise<IRepTempB> {
  const udb = db.ref.u[uid]
  if (!udb) return { code: 400 }
  const stored = await loadProfilePhoto(uid)
  if (stored && stored.img !== udb.img) {
    udb.img = stored.img
    udb.imgData = stored.imgData
    db.save("u")
  }
  await syncCover(uid)
  const meData: MeDB = {
    id: udb.id,
    username: udb.uname as string,
    displayname: udb.dname as string,
    image: udb.img,
    cover: udb.cover,
    bio: udb.bio,
    mood: udb.mood,
    badges: udb.b,
    admin: Boolean(udb.admin),
    chatPrefs: udb.chatPrefs || {}
  }
  if (udb.req && udb.req.length >= 1) {
    meData.req = udb.req.map((userid) => getUser(uid, userid))
  }
  const cdb = db.ref.c
  const chats: IChatsF[] = Object.keys(cdb)
    .filter((k) => cdb[k].u.find((usr) => usr === uid) && (cdb[k].c || cdb[k].f === 1))
    .map((k) => {
      const chatFile = db.fileGet(cdb[k].c as string, "room") || {}
      const isUser = cdb[k].t === "user"
      const rdb: IRoomDataF = isUser ? convertUser(cdb[k].u.find((usr) => usr !== uid) as string) : convertGroup(k)
      return {
        u: cdb[k].u.map((usr) => getUser(uid, usr)),
        m: Object.keys(chatFile)
          .filter((msgkey) => !(chatFile[msgkey].h || []).includes(uid))
          .map((msgkey) => normalizeMessage(msgkey, chatFile[msgkey])),
        r: rdb
      }
    })
  return { code: 200, data: { me: meData, c: chats } }
}

export function setUsername(uid: string, s: { uname: string }): IRepTempB {
  const udb = db.ref.u[uid]
  if (udb.lu && udb.lu > Date.now()) return { code: 429, msg: "ACC_FAIL_UNAME_COOLDOWN", data: { timestamp: udb.lu } }
  const uname = normalizeUsername(s.uname || "")
  const err = usernameError(uname, uid)
  if (err) return { code: 400, msg: err }
  if (uname === udb.uname) return { code: 200, data: { text: uname } }

  db.ref.u[uid].uname = uname
  db.ref.u[uid].lu = Date.now() + 1000 * 60 * 60 * 24 * 7
  db.save("u")
  return { code: 200, data: { text: uname } }
}
export function setDisplayname(uid: string, s: { dname: string }): IRepTempB {
  s.dname = escapeWhiteSpace(s.dname)
  const udb = db.ref.u[uid]
  if (udb.ld && udb.ld > Date.now()) return { code: 429, msg: "ACC_FAIL_DNAME_COOLDOWN", data: { timestamp: udb.ld } }
  if (s.dname.length < 1) return { code: 400, msg: "ACC_FAIL_DNAME_TOO_SHORT" }
  if (s.dname.length > 35) return { code: 400, msg: "ACC_FAIL_DNAME_LENGTH" }
  if (s.dname === udb.dname) return { code: 200, data: { text: s.dname } }

  db.ref.u[uid].dname = s.dname
  db.ref.u[uid].ld = Date.now() + 1000 * 60 * 60 * 2
  db.save("u")
  return { code: 200, data: { text: s.dname } }
}

export function setBio(uid: string, s: { bio: string }): IRepTempB {
  s.bio = escapeWhiteSpace(s.bio)
  const udb = db.ref.u[uid]
  if (udb.lb && udb.lb > Date.now()) return { code: 429, msg: "ACC_FAIL_BIO_COOLDOWN", data: { timestamp: udb.lb } }
  if (s.bio.length > 200) return { code: 400, msg: "ACC_FAIL_BIO_LENGTH" }
  if (s.bio.length < 1) {
    delete db.ref.u[uid].bio
  } else {
    db.ref.u[uid].bio = s.bio
  }

  db.ref.u[uid].lb = Date.now() + 1000 * 60 * 3
  db.save("u")

  return { code: 200, data: { text: s.bio } }
}

export async function setImg(uid: string, s: { img: string; name: string }): Promise<IRepTempB> {
  if (!s?.img || typeof s.img !== "string") return { code: 400, msg: "IMG_ERR" }
  let dataurl = s.img
  try {
    dataurl = decodeURIComponent(s.img)
  } catch {
    // Data URL base64 biasa tidak perlu di-decode; pakai apa adanya.
  }
  const base64 = dataurl.split(",")[1]
  if (!base64) return { code: 400, msg: "IMG_ERR" }
  const buffer = Buffer.from(base64, "base64")
  if (!buffer.length) return { code: 400, msg: "IMG_ERR" }
  if (buffer.length > 2500000) return { code: 413, msg: "ACC_FILE_LIMIT" }

  const fpath = "./dist/stg/user"

  const udb = db.ref.u[uid]
  const imgExt = /\.([a-zA-Z0-9]+)$/
  const imgName = `${uid}${Date.now().toString(35)}.${s.name.match(imgExt)?.[1] || "jpg"}`
  // File lokal hanya cache instance ini; sumber permanennya imgData +
  // profileStore. Di Vercel filesystem bisa read-only, jadi kegagalan
  // menulis cache tidak boleh menggagalkan ganti foto.
  try {
    fs.mkdirSync(fpath, { recursive: true })
    if (udb.img && fs.existsSync(`${fpath}/${udb.img}`)) fs.unlinkSync(`${fpath}/${udb.img}`)
    fs.writeFileSync(`${fpath}/${imgName}`, buffer)
  } catch (err) {
    console.error("cache foto lokal gagal:", err instanceof Error ? err.message : err)
  }

  db.ref.u[uid].img = imgName
  db.ref.u[uid].imgData = dataurl
  db.save("u")
  // Tunggu foto benar-benar tersimpan permanen sebelum menjawab sukses.
  // Kalau storage sedang lambat/gagal, jangan jadikan seluruh ganti foto
  // gagal: imgData di database utama tetap menjadi sumber pemulihan.
  try {
    await saveProfilePhoto(uid, imgName, dataurl)
  } catch (err) {
    console.error("simpan foto profil permanen gagal:", err instanceof Error ? err.message : err)
  }

  return { code: 200, data: { text: imgName } }
}


export async function setCover(uid: string, s: { img: string; name: string }): Promise<IRepTempB> {
  if (!s?.img || typeof s.img !== "string") return { code: 400, msg: "IMG_ERR" }
  let dataurl = s.img
  try {
    dataurl = decodeURIComponent(s.img)
  } catch {
    // Data URL base64 biasa tidak perlu di-decode; pakai apa adanya.
  }
  const match = dataurl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/)
  if (!match) return { code: 400, msg: "IMG_ERR" }
  const buffer = Buffer.from(match[2], "base64")
  if (!buffer.length) return { code: 400, msg: "IMG_ERR" }
  if (buffer.length > 2500000) return { code: 413, msg: "ACC_FILE_LIMIT" }

  const imgExt = /\.([a-zA-Z0-9]+)$/
  const ext = (s.name?.match(imgExt)?.[1] || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "") || "jpg"
  const imgName = `${uid}c${Date.now().toString(36)}.${ext}`

  db.ref.u[uid].cover = imgName
  db.ref.u[uid].coverData = dataurl
  db.save("u")
  // Tunggu sampul benar-benar tersimpan permanen sebelum menjawab
  // sukses; kalau storage lambat/gagal, coverData di database utama
  // tetap menjadi sumber pemulihan.
  try {
    await saveCoverPhoto(uid, imgName, dataurl)
  } catch (err) {
    console.error("simpan foto sampul permanen gagal:", err instanceof Error ? err.message : err)
  }

  return { code: 200, data: { text: imgName } }
}

export async function deleteCover(uid: string): Promise<IRepTempB> {
  delete db.ref.u[uid].cover
  delete db.ref.u[uid].coverData
  db.save("u")
  try {
    await deleteCoverPhoto(uid)
  } catch (err) {
    console.error("hapus foto sampul permanen gagal:", err instanceof Error ? err.message : err)
  }
  return { code: 200, data: { text: "" } }
}

function distanceKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const rad = (value: number) => (value * Math.PI) / 180
  const dLat = rad(bLat - aLat)
  const dLng = rad(bLng - aLng)
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(dLng / 2) ** 2
  return 6371 * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x))
}

export async function nearbyUsers(uid: string, s: { lat: number; lng: number; radiusKm?: number; visible?: boolean }): Promise<IRepTempB> {
  const lat = Number(s?.lat)
  const lng = Number(s?.lng)
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) return { code: 400, msg: "LOCATION_INVALID" }
  const radiusKm = Math.min(50, Math.max(1, Number(s.radiusKm) || 10))
  const roundedLat = Math.round(lat * 1000) / 1000
  const roundedLng = Math.round(lng * 1000) / 1000
  db.ref.u[uid].loc = { lat: roundedLat, lng: roundedLng, ts: Date.now(), visible: s.visible !== false }
  db.save("u")
  await syncMoods(Object.values(db.ref.u).filter((user) => user.id !== uid && user.loc?.visible).map((user) => user.id))
  const users = Object.values(db.ref.u)
    .filter((user) => user.id !== uid && !user.banned && user.loc?.visible)
    .map((user) => {
      const distance = distanceKm(roundedLat, roundedLng, user.loc!.lat, user.loc!.lng)
      return {
        id: user.id,
        username: user.uname,
        displayname: user.dname,
        image: user.img,
        bio: user.bio,
        mood: user.mood,
        badges: user.b,
        distanceKm: distance < 1 ? 0.5 : Math.round(distance),
        updatedAt: user.loc!.ts
      }
    })
    .filter((user) => user.distanceKm <= radiusKm)
    .sort((a, b) => a.distanceKm - b.distanceKm)
    .slice(0, 100)
  return { code: 200, data: { users, radiusKm } }
}

export function hideNearby(uid: string): IRepTempB {
  if (db.ref.u[uid]?.loc) {
    db.ref.u[uid].loc.visible = false
    db.save("u")
  }
  return { code: 200, data: { ok: true } }
}


export function setChatPref(uid: string, s: { roomId?: string; action?: string }): IRepTempB {
  const roomId = String(s?.roomId || "").trim()
  const action = String(s?.action || "")
  if (!roomId || roomId.length > 80 || !["pin", "unpin", "archive", "unarchive", "delete"].includes(action)) {
    return { code: 400, msg: "CHAT_PREF_INVALID" }
  }
  const user = db.ref.u[uid]
  if (!user) return { code: 400 }
  user.chatPrefs = user.chatPrefs || {}
  if (!user.chatPrefs[roomId] && Object.keys(user.chatPrefs).length >= 500) return { code: 400, msg: "CHAT_PREF_LIMIT" }
  const pref = user.chatPrefs[roomId] || {}
  if (action === "pin") pref.pin = true
  if (action === "unpin") delete pref.pin
  if (action === "archive") pref.archive = true
  if (action === "unarchive") delete pref.archive
  if (action === "delete") {
    pref.hiddenAt = Date.now()
    delete pref.pin
    delete pref.archive
  }
  if (Object.keys(pref).length) user.chatPrefs[roomId] = pref
  else delete user.chatPrefs[roomId]
  db.save("u")
  return { code: 200, data: { roomId, pref: user.chatPrefs[roomId] || null } }
}

export const MOOD_PRESETS = ["Sedang santai", "Ingin ngobrol", "Sedang sibuk", "Open to chat"]

export async function setMood(uid: string, s: { mood?: unknown }): Promise<IRepTempB> {
  const user = db.ref.u[uid]
  if (!user) return { code: 400 }
  if (typeof s?.mood !== "string") return { code: 400, msg: "MOOD_INVALID" }
  const raw = s.mood.replace(/\s+/g, " ").trim()
  if (raw.length > 60) return { code: 400, msg: "MOOD_LENGTH" }
  const previousMood = user.mood
  const previousTs = user.moodTs
  const ts = Date.now()
  if (!raw) delete user.mood
  else user.mood = raw
  user.moodTs = ts
  try {
    // Tunggu record mood permanen; respons sukses berarti benar-benar
    // tersimpan, bukan hanya berubah di memori instance ini.
    await saveMood(uid, raw, ts)
  } catch (err) {
    if (previousMood) user.mood = previousMood
    else delete user.mood
    user.moodTs = previousTs
    console.error("simpan mood permanen gagal:", err instanceof Error ? err.message : err)
    return { code: 500, msg: "MOOD_SAVE_FAILED" }
  }
  db.save("u")
  return { code: 200, data: { mood: user.mood || "", moodTs: ts } }
}
