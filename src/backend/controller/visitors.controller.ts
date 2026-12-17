import db from "../main/db"
import { syncMoods } from "../main/moodStore"
import {
  completeAd,
  getUnlock,
  getVisitorSettings,
  getVisits,
  recordVisit,
  saveVisitorSettings,
  startAd
} from "../main/visitorsStore"
import { IRepTempB } from "../types/validate.types"
import { getUser } from "./profile.controller"

const MAX_LIST = 50

// Catat kunjungan saat pengguna membuka profil orang lain.
// Tidak dicatat: profil sendiri, admin (moderasi), akun diblokir,
// pemilik mematikan pencatatan, atau pengunjung menyembunyikan
// kunjungannya sendiri.
export async function visitProfile(uid: string, s: { userid?: unknown }): Promise<IRepTempB> {
  const ownerId = typeof s?.userid === "string" ? s.userid : ""
  if (!ownerId || ownerId === uid) return { code: 200, data: { recorded: false } }
  const visitor = db.ref.u[uid]
  const owner = db.ref.u[ownerId]
  if (!visitor || !owner) return { code: 404 }
  if (visitor.admin || visitor.banned) return { code: 200, data: { recorded: false } }
  const [ownerSettings, visitorSettings] = await Promise.all([getVisitorSettings(ownerId), getVisitorSettings(uid)])
  if (!ownerSettings.recordMine || !visitorSettings.showMine) return { code: 200, data: { recorded: false } }
  await recordVisit(ownerId, uid)
  return { code: 200, data: { recorded: true } }
}

async function visibleVisits(uid: string): Promise<Array<{ visitorId: string; ts: number }>> {
  const settings = await getVisitorSettings(uid)
  if (!settings.recordMine) return []
  const { visits } = await getVisits(uid)
  const entries = Object.entries(visits)
    .map(([visitorId, ts]) => ({ visitorId, ts }))
    .filter(({ visitorId }) => visitorId !== uid && db.ref.u[visitorId] && !db.ref.u[visitorId].banned)
    .sort((a, b) => b.ts - a.ts)
  // Privasi pengunjung dicek lagi saat dibaca: mematikan
  // "tampilkan kunjungan saya" juga menyembunyikan catatan lama.
  const checked = await Promise.all(
    entries.map(async (entry) => ({ entry, show: (await getVisitorSettings(entry.visitorId)).showMine }))
  )
  return checked.filter((item) => item.show).map((item) => item.entry)
}

// Daftar terkunci sebelum iklan: hanya jumlah yang dikirim server,
// nama/foto pengunjung tidak ikut terkirim sama sekali.
export async function listVisitors(uid: string): Promise<IRepTempB> {
  const [settings, unlock, visible] = await Promise.all([getVisitorSettings(uid), getUnlock(uid), visibleVisits(uid)])
  const locked = Date.now() >= unlock.until
  const base = {
    count: visible.length,
    locked,
    unlockUntil: locked ? 0 : unlock.until,
    settings: { showMine: settings.showMine, recordMine: settings.recordMine }
  }
  if (locked) return { code: 200, data: { ...base, visitors: [] } }
  const top = visible.slice(0, MAX_LIST)
  await syncMoods(top.map((item) => item.visitorId))
  const visitors = top.map((item) => ({ user: getUser(uid, item.visitorId), ts: item.ts }))
  return { code: 200, data: { ...base, visitors } }
}

export async function setVisitorSettings(uid: string, s: { showMine?: unknown; recordMine?: unknown }): Promise<IRepTempB> {
  if (typeof s?.showMine !== "boolean" && typeof s?.recordMine !== "boolean") return { code: 400 }
  const settings = await saveVisitorSettings(uid, s)
  return { code: 200, data: { settings: { showMine: settings.showMine, recordMine: settings.recordMine } } }
}

export async function startVisitorsAd(uid: string): Promise<IRepTempB> {
  const ad = await startAd(uid)
  return { code: 200, data: ad }
}

export async function completeVisitorsAd(uid: string, s: { nonce?: unknown }): Promise<IRepTempB> {
  const result = await completeAd(uid, s?.nonce)
  if (!result.ok) return { code: 403, msg: "AD_NOT_FINISHED", data: { remaining: result.remaining || 0 } }
  return { code: 200, data: { unlockUntil: result.until } }
}
