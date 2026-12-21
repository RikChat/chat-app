import fs from "fs"
import path from "path"
import db from "../main/db"
import { TRoomTypeF } from "../../frontend/types/room.types"
import { loadRoomMedia } from "./room.controller"

export function userImageData(imgsrc: string): { type: string; buffer: Buffer } | null {
  const user = Object.values(db.ref.u).find((u) => u.img === imgsrc && u.imgData)
  if (!user?.imgData) return null
  const match = user.imgData.match(/^data:([^;]+);base64,(.+)$/)
  if (!match) return null
  return { type: match[1], buffer: Buffer.from(match[2], "base64") }
}
export function coverImageData(imgsrc: string): { type: string; buffer: Buffer } | null {
  const user = Object.values(db.ref.u).find((u) => u.cover === imgsrc && u.coverData)
  if (!user?.coverData) return null
  const match = user.coverData.match(/^data:([^;]+);base64,(.+)$/)
  if (!match) return null
  return { type: match[1], buffer: Buffer.from(match[2], "base64") }
}
export function userFile(imgsrc: string): string | null {
  if (!fs.existsSync(`./dist/stg/user/${imgsrc}`)) return null
  return `./dist/stg/user/${imgsrc}`
}
export function groupFile(uid: string, imgsrc: string): string | null {
  const groupid = imgsrc.split("_")[0]
  const cdb = db.ref.c[groupid]
  if (!cdb) return null
  // if (!cdb.u.find((usr) => usr === uid)) return null

  if (!fs.existsSync(`./dist/stg/group/${imgsrc}`)) return null
  return `./dist/stg/group/${imgsrc}`
}

export function roomFile(uid: string, roomtype: TRoomTypeF, roomid: string, filename: string): string | null {
  const cdb = db.ref.c

  const roomkey =
    roomtype === "user"
      ? Object.keys(cdb).find((k) => {
          return cdb[k].t === "user" && cdb[k].u.find((usr) => usr === uid) && cdb[k].u.find((usr) => usr === roomid)
        })
      : Object.keys(cdb).find((k) => roomid === "696969" || (cdb[k].t === "group" && k === roomid && cdb[k].u.find((usr) => usr === uid)))

  if (!roomkey) return null
  if (!fs.existsSync(`./dist/stg/room/${roomkey}`)) return null
  if (!fs.existsSync(`./dist/stg/room/${roomkey}/${filename}`)) return null
  return `./dist/stg/room/${roomkey}/${filename}`
}
export function langFile(langid: string) {
  if (!/^[a-z]{2}$/.test(langid)) return null
  // cwd di Vercel adalah /tmp (folder kerja), jadi path relatif ./public
  // tidak ketemu. Cari folder public dari lokasi file ini (hasil bundle
  // ada di dist/bundle/backend/controller, source di src/backend/controller).
  const candidates = [
    path.resolve(__dirname, "../../../..", "public", "locales", `${langid}.json`),
    path.resolve(__dirname, "../../..", "public", "locales", `${langid}.json`),
    path.resolve(process.cwd(), "public", "locales", `${langid}.json`)
  ]
  return candidates.find((p) => fs.existsSync(p)) || null
}

export function postFile(postid: string, filename: string): string | null {
  const pdb = db.ref.p[postid]
  if (!pdb || pdb.img !== filename) return null

  const filepath = `./dist/stg/post/${filename}`
  if (!fs.existsSync(filepath)) return null

  return filepath
}

export async function roomFileData(uid: string, roomtype: TRoomTypeF, roomid: string, filename: string): Promise<{ mime: string; buffer: Buffer } | null> {
  const cdb = db.ref.c
  const roomkey =
    roomtype === "user"
      ? Object.keys(cdb).find((k) => cdb[k].t === "user" && cdb[k].u.includes(uid) && cdb[k].u.includes(roomid))
      : Object.keys(cdb).find((k) => roomid === "696969" || (cdb[k].t === "group" && k === roomid && cdb[k].u.includes(uid)))
  if (!roomkey) return null
  return loadRoomMedia(roomkey, filename)
}
