import crypto from "crypto"
import db from "../main/db"
import { notifyUser } from "../main/notifications"
import zender from "../main/zender"
import { IRepTempB } from "../types/validate.types"

// Misi Centang Biru (paket M1, undang 5 teman — dipilih Tuan Thoriq
// 21 Des 2026). Delapan misi wajib; setelah 8/8 pengguna bisa mengajukan,
// admin menyetujui/menolak dari Panel Admin.

export function jakartaDay(ts = Date.now()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit" }).format(ts)
}

// Catat hari pengguna membuka aplikasi (dipanggil dari getMe).
export function recordLoginDay(uid: string): void {
  const user = db.ref.u[uid]
  if (!user) return
  const today = jakartaDay()
  user.loginDays = user.loginDays || []
  if (!user.loginDays.includes(today)) {
    user.loginDays.push(today)
    user.loginDays = user.loginDays.slice(-60)
    db.save("u")
  }
}

export function recordStoryCreated(uid: string): void {
  const user = db.ref.u[uid]
  if (!user) return
  user.storyCount = (user.storyCount || 0) + 1
  db.save("u")
}

export function ensureInviteCode(uid: string): string {
  const user = db.ref.u[uid]
  if (!user) return ""
  if (!user.inviteCode) {
    let code = ""
    do {
      code = crypto.randomBytes(4).toString("hex").toUpperCase()
    } while (Object.values(db.ref.u).some((other) => other.inviteCode === code))
    user.inviteCode = code
    db.save("u")
  }
  return user.inviteCode
}

// Pendaftar baru memakai kode undangan: catat ke pengundang.
// Diri sendiri dan duplikat tidak dihitung.
export function recordInvite(newUid: string, codeRaw: unknown): void {
  const code = typeof codeRaw === "string" ? codeRaw.trim().toUpperCase() : ""
  if (!code) return
  const inviterId = Object.keys(db.ref.u).find((id) => db.ref.u[id].inviteCode === code)
  if (!inviterId || inviterId === newUid) return
  const inviter = db.ref.u[inviterId]
  const newcomer = db.ref.u[newUid]
  if (!inviter || !newcomer || newcomer.invitedBy) return
  newcomer.invitedBy = inviterId
  inviter.invites = inviter.invites || []
  if (!inviter.invites.includes(newUid)) inviter.invites.push(newUid)
  db.save("u")
}

function friendCount(uid: string): number {
  const friends = new Set<string>()
  for (const chat of Object.values(db.ref.c || {})) {
    if (chat.f === 1 && chat.u.includes(uid)) {
      chat.u.forEach((id) => { if (id !== uid && db.ref.u[id]) friends.add(id) })
    }
  }
  return friends.size
}

function channelFollowCount(uid: string): number {
  return Object.values(db.ref.h || {}).filter((channel) => (channel.followers || []).includes(uid)).length
}

// Laporan valid terhadap pengguna: channel/postingan miliknya yang
// dilaporkan pengguna lain, atau akun sedang diblokir. Tidak ada data
// pelanggaran lain yang tersimpan, jadi tanpa itu misi terpenuhi.
function violationCount(uid: string): number {
  const user = db.ref.u[uid]
  if (user?.banned) return 1
  let count = 0
  for (const channel of Object.values(db.ref.h || {})) {
    if (channel.owner === uid && (channel.reports || []).length) count += channel.reports!.length
    for (const post of Object.values(channel.posts || {})) {
      if (post.u === uid && (post.reports || []).length) count += post.reports!.length
    }
  }
  return count
}

export interface MissionItem {
  id: string
  title: string
  desc: string
  current: number
  target: number
  done: boolean
  note?: string
}

export function missionProgress(uid: string): { missions: MissionItem[]; done: number; total: number } {
  const user = db.ref.u[uid]
  const now = Date.now()
  const profileParts = [Boolean(user.img), Boolean(user.cover), Boolean(user.bio?.trim())].filter(Boolean).length
  // Pengguna lama tanpa tanggal daftar: akunnya sudah ada sebelum
  // pencatatan dimulai, jadi misi umur akun dianggap terpenuhi
  // (adil, tidak mengunci mereka selamanya) dan diberi catatan jujur.
  const accountAgeDays = user.reg ? Math.floor((now - user.reg) / 86400000) : 7
  const loginDays = (user.loginDays || []).length
  const friends = friendCount(uid)
  const activeStories = Object.values(db.ref.s || {}).filter((story) => story.u === uid).length
  const stories = Math.max(user.storyCount || 0, activeStories)
  const channels = channelFollowCount(uid)
  const invites = (user.invites || []).filter((id) => db.ref.u[id]).length
  const violations = violationCount(uid)

  const missions: MissionItem[] = [
    { id: "profil", title: "Lengkapi profil", desc: "Foto profil, foto sampul, dan bio terisi", current: profileParts, target: 3, done: profileParts >= 3 },
    {
      id: "umur", title: "Akun aktif 7 hari", desc: "Umur akun minimal 7 hari sejak daftar",
      current: Math.min(accountAgeDays, 7), target: 7, done: accountAgeDays >= 7,
      note: user.reg ? undefined : "Tanggal daftar tidak tercatat, akun lama dianggap terpenuhi"
    },
    { id: "login", title: "Login 5 hari berbeda", desc: "Buka aplikasi di 5 hari yang berbeda", current: Math.min(loginDays, 5), target: 5, done: loginDays >= 5 },
    { id: "teman", title: "Punya 10 teman", desc: "Berteman dengan minimal 10 pengguna", current: Math.min(friends, 10), target: 10, done: friends >= 10 },
    { id: "story", title: "Buat 5 Story", desc: "Buat Story foto, video, atau teks", current: Math.min(stories, 5), target: 5, done: stories >= 5 },
    { id: "channel", title: "Ikuti 1 Channel Publik", desc: "Ikuti minimal satu channel", current: Math.min(channels, 1), target: 1, done: channels >= 1 },
    { id: "undang", title: "Undang 5 teman", desc: "Ajak 5 teman daftar lewat link undanganmu", current: Math.min(invites, 5), target: 5, done: invites >= 5 },
    { id: "bersih", title: "Tanpa pelanggaran", desc: "Tidak kena laporan valid atau blokir", current: violations ? 0 : 1, target: 1, done: violations === 0 }
  ]
  return { missions, done: missions.filter((mission) => mission.done).length, total: missions.length }
}

export function getMisi(uid: string): IRepTempB {
  const user = db.ref.u[uid]
  if (!user) return { code: 404, msg: "FIND_NOTFOUND" }
  recordLoginDay(uid)
  const progress = missionProgress(uid)
  const verified = Boolean(user.b?.includes(6))
  return {
    code: 200,
    data: {
      ...progress,
      verified,
      admin: Boolean(user.admin),
      inviteCode: ensureInviteCode(uid),
      request: user.verifyReq || null
    }
  }
}

export function applyVerify(uid: string): IRepTempB {
  const user = db.ref.u[uid]
  if (!user) return { code: 404, msg: "FIND_NOTFOUND" }
  if (user.b?.includes(6)) return { code: 400, msg: "ALREADY_VERIFIED" }
  if (user.verifyReq?.status === "pending") return { code: 400, msg: "VERIFY_PENDING" }
  const progress = missionProgress(uid)
  if (progress.done < progress.total) {
    return { code: 400, msg: "MISSION_INCOMPLETE", data: progress }
  }
  user.verifyReq = { status: "pending", ts: Date.now() }
  db.save("u")
  const title = "Pengajuan centang biru baru"
  const body = `${user.dname} (@${user.uname}) menyelesaikan 8 misi dan mengajukan centang biru.`
  for (const adminId of Object.keys(db.ref.u).filter((id) => db.ref.u[id].admin && id !== uid)) {
    zender(uid, adminId, "verifyrequest", { title, body, username: user.uname, displayname: user.dname })
    void notifyUser(adminId, { title, body, url: "/app", tag: `verify-${uid}`, kind: "admin" }).catch((err) =>
      console.error("notifikasi pengajuan centang biru gagal:", err)
    )
  }
  return { code: 200, data: { request: user.verifyReq } }
}

export function pendingVerifyRequests() {
  return Object.keys(db.ref.u)
    .filter((uid) => db.ref.u[uid].verifyReq?.status === "pending")
    .map((uid) => {
      const user = db.ref.u[uid]
      const progress = missionProgress(uid)
      return {
        id: uid,
        username: user.uname,
        displayname: user.dname,
        image: user.img,
        ts: user.verifyReq!.ts,
        done: progress.done,
        total: progress.total
      }
    })
    .sort((a, b) => a.ts - b.ts)
}

export function adminDecideVerify(uid: string, approve: boolean): IRepTempB {
  const user = db.ref.u[uid]
  if (!user) return { code: 404, msg: "FIND_NOTFOUND" }
  if (user.verifyReq?.status !== "pending") return { code: 400, msg: "VERIFY_NOT_PENDING" }
  user.verifyReq = { status: approve ? "approved" : "rejected", ts: user.verifyReq.ts, decidedTs: Date.now() }
  if (approve) {
    const badges = new Set(user.b || [])
    badges.add(6)
    user.b = [...badges].sort((a, b) => a - b)
  }
  db.save("u")
  const title = approve ? "Centang biru disetujui" : "Pengajuan centang biru ditolak"
  const body = approve
    ? "Selamat! Akunmu sekarang punya lencana centang biru Rik Free Chat."
    : "Pengajuan centang birumu belum disetujui admin. Lengkapi lagi misimu lalu ajukan kembali."
  zender(uid, uid, "verifydecided", { title, body, approved: approve })
  void notifyUser(uid, { title, body, url: "/app", tag: `verify-decided-${uid}`, kind: "admin" }).catch((err) =>
    console.error("notifikasi keputusan centang biru gagal:", err)
  )
  return { code: 200, data: { uid, status: user.verifyReq.status, badges: user.b || [] } }
}
