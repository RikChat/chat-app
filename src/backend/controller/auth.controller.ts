import crypto from "crypto"
import db from "../main/db"
import { notifyUser } from "../main/notifications"
import zender from "../main/zender"
import { escapeWhiteSpace, normalizeUsername, rNumber, usernameError } from "../main/helper"
import validate from "../main/validate"
import { UserProcess } from "../types/db.types"
import * as haccount from "./account.controller"
import { recordInvite } from "./misi.controller"
import { IRepTempB, SivalKeyType } from "../types/validate.types"
import { IUserTempB, ValidProviders } from "../types/binder.types"

export async function isUserLogged(uid?: string): Promise<IRepTempB> {
  if (!uid) return { code: 400 }
  return await haccount.getMe(uid)
}

function hashPassword(password: string, salt: string): string {
  return crypto.scryptSync(password, salt, 64).toString("hex")
}
function setPassword(uid: string, password: string): void {
  const salt = crypto.randomBytes(16).toString("hex")
  db.ref.u[uid].pw = `${salt}:${hashPassword(password, salt)}`
}
function passwordOk(uid: string, password: string): boolean {
  const stored = db.ref.u[uid].pw
  if (!stored) return false
  const [salt, hash] = stored.split(":")
  const candidate = Buffer.from(hashPassword(password, salt))
  const expected = Buffer.from(hash)
  return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected)
}
function findUserByEmail(email: string): string | undefined {
  return Object.keys(db.ref.u).find((key) =>
    db.ref.u[key].data.find((snap) => (snap.provider === "rikfreechat" || snap.provider === "kirimin") && snap.email === email)
  )
}

// Beri tahu semua admin (termasuk @admin) setiap ada pendaftar baru:
// notifikasi tersimpan + Web Push lewat notifyUser, plus toast realtime
// bila admin sedang membuka aplikasi. Gagal notifikasi tidak boleh
// mengganggu pendaftaran, jadi semuanya fire-and-forget.
function notifyAdminsNewUser(uid: string): void {
  try {
    const user = db.ref.u[uid]
    if (!user) return
    const title = "Pendaftar baru Rik Free Chat"
    const body = `${user.dname} (@${user.uname}) baru saja mendaftar.`
    for (const adminId of Object.keys(db.ref.u).filter((id) => db.ref.u[id].admin && id !== uid)) {
      zender(uid, adminId, "newuseradmin", { title, body, username: user.uname, displayname: user.dname })
      void notifyUser(adminId, { title, body, url: "/app", tag: `newuser-${uid}`, kind: "admin" }).catch((err) =>
        console.error("notifikasi pendaftar baru gagal:", err)
      )
    }
  } catch (err) {
    console.error("notifikasi pendaftar baru gagal:", err)
  }
}

const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

function cleanEmail(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : ""
}

export function authLogin(s: SivalKeyType): IRepTempB {
  if (!validate(["email"], s)) return { code: 400, msg: "AUTH_ERR_01" }
  const email = cleanEmail(s.email)
  if (!emailValid.test(email)) return { code: 400, msg: "AUTH_ERR_02" }
  // Frontend memakai "exists" untuk memilih form login password saja
  // (akun lama) atau form pendaftaran lengkap (akun baru).
  return { code: 200, msg: "OK", data: { email, exists: Boolean(findUserByEmail(email)) } }
}

export function authVerify(s: SivalKeyType): IRepTempB {
  if (!validate(["email"], s)) return { code: 400, msg: "AUTH_ERR_01" }
  const email = cleanEmail(s.email)
  if (!emailValid.test(email)) return { code: 400, msg: "AUTH_ERR_02" }
  const password = typeof s.code === "string" ? s.code : typeof s.password === "string" ? s.password : ""
  if (password.length < 6) return { code: 400, msg: "AUTH_ERR_03" }

  const existing = findUserByEmail(email)
  if (existing && db.ref.u[existing].banned) return { code: 403, msg: "ACCOUNT_BANNED" }
  if (existing) {
    if (db.ref.u[existing].pw && !passwordOk(existing, password)) {
      return { code: 400, msg: "AUTH_ERR_04" }
    }
    if (!db.ref.u[existing].pw) {
      setPassword(existing, password)
      db.save("u")
    }
    return {
      code: 200,
      data: { user: { id: existing, data: { id: existing, email, provider: "rikfreechat" } } }
    }
  }

  // Pendaftaran akun baru WAJIB username unik + nama + gmail + password.
  const usernameRaw = typeof s.username === "string" ? s.username : typeof s.uname === "string" ? s.uname : ""
  const nameRaw = typeof s.name === "string" ? s.name : typeof s.displayname === "string" ? s.displayname : typeof s.dname === "string" ? s.dname : ""
  const username = normalizeUsername(usernameRaw)
  const displayname = escapeWhiteSpace(nameRaw)
  if (!username) return { code: 400, msg: "AUTH_ERR_USERNAME" }
  const unameErr = usernameError(username)
  if (unameErr) return { code: 400, msg: unameErr }
  if (displayname.length < 1) return { code: 400, msg: "AUTH_ERR_NAME" }
  if (displayname.length > 35) return { code: 400, msg: "ACC_FAIL_DNAME_LENGTH" }

  const result = processUser(email, "", { uname: username, dname: displayname })
  const uid = (result.data as { user: { id: string } }).user.id
  recordInvite(uid, s.invite)
  setPassword(uid, password)
  db.save("u")
  return result
}

export function processUser(email: string, dbkey: string, profile?: { uname: string; dname: string }): IRepTempB {
  const provider: ValidProviders = "rikfreechat"

  const udb = db.ref.u
  const data: { user: UserProcess } = { user: { data: { provider, email } } }
  let ukey: string | undefined = Object.keys(udb).find((key) =>
    udb[key].data.find((snap) => {
      return (snap.provider === provider || snap.provider === "kirimin") && snap.email === email
    })
  )
  let isNew = false
  if (!ukey) {
    ukey = "7" + rNumber(5).toString() + (Object.keys(udb).length + 1).toString()
    db.ref.u[ukey] = { id: ukey, data: [data.user.data], uname: profile?.uname || `u${ukey}`, dname: profile?.dname || `User ${ukey}`, reg: Date.now() }
    isNew = true
  }
  data.user.id = ukey
  data.user.data.id = ukey
  if (dbkey) delete db.ref.t[dbkey]
  db.save("u")
  if (isNew) notifyAdminsNewUser(ukey)
  return { code: 200, data: data }
}

export function processThirdParty(s: { user: IUserTempB; provider: string }): IRepTempB {
  const udb = db.ref.u
  const userInfo: IUserTempB = {
    email: s.user.email,
    id: s.user.id,
    provider: s.provider as ValidProviders
  }
  const data: { user: { id?: string; data: IUserTempB } } = { user: { data: userInfo } }

  let ukey = Object.keys(udb).find((key) =>
    udb[key].data.find((snap) => {
      return snap.provider === userInfo.provider && snap.id === userInfo.id
    })
  )
  let isNew = false
  if (!ukey) {
    ukey = "7" + rNumber(5).toString() + (Object.keys(udb).length + 1).toString()
    db.ref.u[ukey] = { id: ukey, data: [data.user.data], uname: `u${ukey}`, dname: `User ${ukey}`, reg: Date.now() }
    isNew = true
  }
  data.user.id = ukey
  db.ref.u[ukey].data = [data.user.data]
  db.save("u")
  if (isNew) notifyAdminsNewUser(ukey)
  return { code: 200, data: data }
}

let adminSeededFor = ""

// Akun admin resmi Rik Free Chat. Dibuat otomatis dari environment
// ADMIN_EMAIL + ADMIN_PASSWORD (password tidak pernah ditulis di kode),
// username @admin, badge centang biru (badge 6), dan hak moderasi admin.
export function ensureAdminAccount(): boolean {
  const email = cleanEmail(process.env.ADMIN_EMAIL || "admin@rikfreechat.app")
  const password = process.env.ADMIN_PASSWORD || ""
  if (!emailValid.test(email) || password.length < 6) return false
  const seedKey = `v2:${email}:${crypto.createHash("sha256").update(password).digest("hex")}`
  if (adminSeededFor === seedKey) return false

  let uid = findUserByEmail(email) || Object.keys(db.ref.u).find((key) => db.ref.u[key].uname?.toLowerCase() === "admin")
  let changed = false
  if (!uid) {
    uid = "10000001"
    while (db.ref.u[uid]) uid = String(Number(uid) + 1)
    db.ref.u[uid] = {
      id: uid,
      data: [{ provider: "rikfreechat", email, id: uid }],
      uname: "admin",
      dname: "Admin Rik Free Chat",
      bio: "Akun admin resmi Rik Free Chat. Developer: Thoriq Ichsani — Temanggung, Jawa Tengah, Indonesia.",
      b: [6, 7],
      admin: true,
      reg: Date.now()
    }
    setPassword(uid, password)
    changed = true
  } else {
    const user = db.ref.u[uid]
    if (user.uname !== "admin") { user.uname = "admin"; changed = true }
    if (user.dname !== "Admin Rik Free Chat") { user.dname = "Admin Rik Free Chat"; changed = true }
    if (!user.bio) { user.bio = "Akun admin resmi Rik Free Chat. Developer: Thoriq Ichsani — Temanggung, Jawa Tengah, Indonesia."; changed = true }
    if (!user.b?.includes(6) || !user.b?.includes(7)) { user.b = [...new Set([...(user.b || []), 6, 7])]; changed = true }
    if (!user.admin) { user.admin = true; changed = true }
    if (!user.data.find((snap) => snap.email === email)) {
      user.data.push({ provider: "rikfreechat", email, id: uid })
      changed = true
    }
    if (!user.pw || !passwordOk(uid, password)) { setPassword(uid, password); changed = true }
  }
  if (changed) db.save("u")
  adminSeededFor = seedKey
  return changed
}
