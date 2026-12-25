import fs from "fs"
import db from "../main/db"
import { IRepTempB } from "../types/validate.types"
import { ICommentB, ICommentF, IPostB, IPostF, TCommentsF, TPostsF } from "../../frontend/types/posts.types"
import { getUser } from "./profile.controller"
import { Post, PostCommentObject } from "../types/db.types"
import { rNumber } from "../main/helper"
import { notifyUser } from "../main/notifications"
import { kvDel, kvGet, kvSet, storageEnabled } from "../main/storage"
import { zenderGlobal } from "../main/zender"

function getPost(uid: string, postid: string): IPostF {
  const pdb = db.ref.p[postid]

  return {
    id: postid,
    user: getUser(uid, pdb.u),
    ts: pdb.ts,
    img: pdb.img,
    likes: pdb.l?.length || 0,
    comments: Object.keys(pdb.c ?? {}).length,
    text: pdb.txt,
    liked: pdb.l?.includes(uid) ? true : false
  }
}
export function getPosts(uid: string): IRepTempB {
  const pdb = db.ref.p
  const postlist: TPostsF = Object.keys(pdb)
    .filter((k) => db.ref.u[pdb[k].u])
    .map((k) => getPost(uid, k))
    .sort((a, b) => b.ts - a.ts)

  return { code: 200, data: postlist }
}

// Foto momen disimpan permanen (kv) seperti media room/story, karena
// file lokal di Vercel hilang saat instance berganti.
export function postMediaKey(postid: string, filename: string): string {
  return `postmedia/${encodeURIComponent(postid)}/${encodeURIComponent(filename)}`
}
export async function loadPostMedia(postid: string, filename: string): Promise<{ mime: string; buffer: Buffer } | null> {
  const pdb = db.ref.p[postid]
  if (!pdb || pdb.img !== filename) return null
  const local = `./dist/stg/post/${filename}`
  if (fs.existsSync(local)) {
    const ext = filename.split(".").pop()?.toLowerCase() || ""
    const mime = ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : ext === "gif" ? "image/gif" : "image/jpeg"
    return { mime, buffer: fs.readFileSync(local) }
  }
  if (!storageEnabled()) return null
  try {
    const raw = await kvGet(postMediaKey(postid, filename))
    if (!raw) return null
    const parsed = JSON.parse(raw) as { mime?: string; data?: string }
    if (!parsed.data) return null
    return { mime: parsed.mime || "image/jpeg", buffer: Buffer.from(parsed.data, "base64") }
  } catch {
    return null
  }
}

export function togglePostLike(uid: string, postid: string): IRepTempB {
  const pdb = db.ref.p[postid]
  if (!pdb) return { code: 404, msg: "POSTS_NOT_FOUND" }
  if (!pdb.l) pdb.l = []
  const liked = !pdb.l.includes(uid)
  pdb.l = liked ? [...pdb.l, uid] : pdb.l.filter((usr) => usr !== uid)
  db.save("p")
  zenderGlobal(uid, "postupdate", { postid })
  if (liked && pdb.u !== uid) {
    void notifyUser(pdb.u, {
      title: db.ref.u[uid]?.dname || "Rik Free Chat",
      body: "Menyukai momen Anda.",
      url: "/app",
      tag: `post-like-${postid}`,
      kind: "post"
    }).catch((err) => console.error("notifikasi like momen gagal:", err))
  }
  return { code: 200, data: { postid, likes: pdb.l.length, liked } }
}

export async function uploadPost(uid: string, s: Partial<IPostB>): Promise<IRepTempB> {
  if (s.text && typeof s.text !== "string") s.text = ""
  const text = typeof s.text === "string" ? s.text.trim().slice(0, 1000) : ""
  const hasFile = typeof s.file === "string" && s.file.length > 0
  // Momen SapaRik boleh teks saja, foto saja, atau keduanya.
  if (!hasFile && !text) return { code: 400, msg: "POST_EMPTY" }
  if (hasFile && (!s.name || typeof s.name !== "string")) return { code: 400, msg: "POST_NO_FILE" }

  const postkey = Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
  const postData: Post = { u: uid, ts: Date.now() }
  if (text) postData.txt = text

  if (hasFile) {
    const name = (s.name as string).trim().replace(/\s/g, "_").replace(/[\\/]/g, "_")
    const dataurl = decodeURIComponent(s.file as string)
    const base64 = dataurl.split(",")[1]
    if (!base64) return { code: 400, msg: "POST_NO_FILE" }
    const buffer = Buffer.from(base64, "base64")
    if (buffer.length < 1) return { code: 400, msg: "POST_NO_FILE" }
    if (buffer.length > 2500000) return { code: 413, msg: "ACC_FILE_LIMIT" }
    const filename: string = rNumber(2).toString(36) + Date.now().toString(36) + name
    try {
      const postPath = "./dist/stg/post"
      if (!fs.existsSync(postPath)) fs.mkdirSync(postPath, { recursive: true })
      fs.writeFileSync(`${postPath}/${filename}`, buffer)
    } catch {
      // Cache lokal gagal (filesystem read-only) tidak menggagalkan momen;
      // sumber permanennya kv di bawah.
    }
    const mime = /^data:([^;,]+)/i.exec(dataurl)?.[1]?.toLowerCase() || "image/jpeg"
    if (storageEnabled()) {
      await kvSet(postMediaKey(postkey, filename), JSON.stringify({ mime, data: buffer.toString("base64") }))
    }
    postData.img = filename
  }

  db.ref.p[postkey] = postData
  db.save("p")
  zenderGlobal(uid, "postupdate", { postid: postkey })
  return { code: 200, data: getPost(uid, postkey) }
}

export function deletePost(uid: string, postid: string): IRepTempB {
  const pdb = db.ref.p[postid]
  if (!pdb) return { code: 404, msg: "POSTS_NOT_FOUND" }
  if (pdb.u !== uid && !db.ref.u[uid]?.admin) return { code: 404, msg: "POSTS_NOT_FOUND" }

  if (pdb.img) {
    const filepath = `./dist/stg/post/${pdb.img}`
    if (fs.existsSync(filepath)) fs.rmSync(filepath)
    void kvDel(postMediaKey(postid, pdb.img)).catch(() => undefined)
  }
  delete db.ref.p[postid]
  db.save("p")
  zenderGlobal(uid, "postupdate", { postid })
  return { code: 200, data: { postid } }
}

export function getAllComments(uid: string, postid: string): IRepTempB {
  const pdb = db.ref.p[postid]
  if (!pdb) return { code: 404, msg: "POSTS_NOT_FOUND" }

  const dbcomments = pdb.c || {}

  const comments: TCommentsF = Object.keys(dbcomments).map((k) => {
    return {
      id: k,
      user: getUser(uid, dbcomments[k].u),
      text: dbcomments[k].txt,
      ts: dbcomments[k].ts
    }
  })
  return { code: 200, data: comments }
}
export function setNewComment(uid: string, postid: string, s: Partial<ICommentB>): IRepTempB {
  const pdb = db.ref.p[postid]
  if (!pdb) return { code: 404, msg: "POSTS_NOT_FOUND" }
  if (!s || !s.text) return { code: 400, msg: "POST_COMMENT_LENGTH" }
  s.text = s.text.trim()
  if (s.text.length < 1 || s.text.length > 300) return { code: 400, msg: "POST_COMMENT_LENGTH" }

  const cmt_id = "c" + Date.now().toString(36)

  const comment: PostCommentObject = {
    u: uid,
    ts: Date.now(),
    txt: s.text
  }

  if (!db.ref.p[postid].c) db.ref.p[postid].c = {}
  db.ref.p[postid].c[cmt_id] = comment
  db.save("p")
  zenderGlobal(uid, "postupdate", { postid })
  if (pdb.u !== uid) {
    void notifyUser(pdb.u, {
      title: db.ref.u[uid]?.dname || "RIK FREE CHAT",
      body: `Mengomentari postingan Anda: ${s.text.slice(0, 120)}`,
      url: "/app",
      tag: `post-${postid}`,
      kind: "post"
    }).catch((err) => console.error("notifikasi postingan gagal:", err))
  }

  const data: ICommentF = {
    id: cmt_id,
    text: comment.txt,
    ts: comment.ts,
    user: getUser(uid, uid)
  }

  return { code: 200, data }
}

export function deleteComment(uid: string, postid: string, commentid: string): IRepTempB {
  if (!db.ref.p[postid] || !db.ref.p[postid].c) return { code: 404, msg: "POSTS_NOT_FOUND" }
  if (!db.ref.p[postid].c[commentid]) return { code: 404, msg: "CMT_NOT_FOUND" }
  if (db.ref.p[postid].c[commentid].u !== uid && !db.ref.u[uid]?.admin) return { code: 404, msg: "CMT_NOT_FOUND" }
  delete db.ref.p[postid].c[commentid]
  db.save("p")
  zenderGlobal(uid, "postupdate", { postid })
  return { code: 200 }
}
