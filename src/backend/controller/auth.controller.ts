import crypto from "crypto"
import db from "../main/db"
import { rNumber } from "../main/helper"
import validate from "../main/validate"
import { UserProcess } from "../types/db.types"
import * as haccount from "./account.controller"
import { IRepTempB, SivalKeyType } from "../types/validate.types"
import { IUserTempB, ValidProviders } from "../types/binder.types"

export function isUserLogged(uid?: string): IRepTempB {
  if (!uid) return { code: 400 }
  return haccount.getMe(uid)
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

export function authLogin(s: SivalKeyType): IRepTempB {
  if (!validate(["email"], s)) return { code: 400 }
  s.email = s.email.toString().toLowerCase()
  const mailValid = /^[\w-.]+@([\w-]+\.)+[\w-]{2,4}$/g
  if (!s.email.match(mailValid)) return { code: 400, msg: "AUTH_ERR_02" }
  // Login email + password (tanpa SMTP): langkah berikutnya user
  // membuat password (akun baru) atau memasukkan password akunnya.
  return { code: 200, msg: "OK", data: { email: s.email } }
}

export function authVerify(s: SivalKeyType): IRepTempB {
  if (!validate(["email", "code"], s)) return { code: 404 }
  s.email = s.email.toString().toLowerCase()
  const mailValid = /^[\w-.]+@([\w-]+\.)+[\w-]{2,4}$/g
  if (!s.email.match(mailValid)) return { code: 404, msg: "AUTH_ERR_02" }
  const password = s.code.toString()
  if (password.length < 6) return { code: 400, msg: "AUTH_ERR_03" }

  const existing = findUserByEmail(s.email)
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
      data: { user: { id: existing, data: { id: existing, email: s.email, provider: "rikfreechat" } } }
    }
  }
  const result = processUser(s.email, "")
  const uid = (result.data as { user: { id: string } }).user.id
  setPassword(uid, password)
  db.save("u")
  return result
}

export function processUser(email: string, dbkey: string): IRepTempB {
  const provider: ValidProviders = "rikfreechat"

  const udb = db.ref.u
  const data: { user: UserProcess } = { user: { data: { provider, email } } }
  let ukey: string | undefined = Object.keys(udb).find((key) =>
    udb[key].data.find((snap) => {
      return (snap.provider === provider || snap.provider === "kirimin") && snap.email === email
    })
  )
  if (!ukey) {
    ukey = "7" + rNumber(5).toString() + (Object.keys(udb).length + 1).toString()
    db.ref.u[ukey] = { id: ukey, data: [data.user.data], uname: `u${ukey}`, dname: `User ${ukey}` }
  }
  data.user.id = ukey
  data.user.data.id = ukey
  if (dbkey) delete db.ref.t[dbkey]
  db.save("u")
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
  if (!ukey) {
    ukey = "7" + rNumber(5).toString() + (Object.keys(udb).length + 1).toString()
    db.ref.u[ukey] = { id: ukey, data: [data.user.data], uname: `u${ukey}`, dname: `User ${ukey}` }
  }
  data.user.id = ukey
  db.ref.u[ukey].data = [data.user.data]
  db.save("u")
  return { code: 200, data: data }
}
