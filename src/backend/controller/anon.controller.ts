import { kvGet, kvSet } from "../main/storage"
import { IRepTempB } from "../types/validate.types"

type Gender = "pria" | "wanita" | "rahasia"
type Want = "semua" | "pria" | "wanita"
type QueueItem = { uid: string; gender: Gender; want: Want; ts: number }
type AnonMessage = { id: string; from: string; text?: string; image?: string; ts: number }
type AnonSession = {
  id: string
  users: [string, string]
  genders: { [uid: string]: Gender }
  messages: AnonMessage[]
  typing: { [uid: string]: number }
  endedBy?: string
  createdAt: number
  updatedAt: number
}
type AnonState = {
  queue: QueueItem[]
  sessions: { [id: string]: AnonSession }
  userSession: { [uid: string]: string }
  blocks: { [uid: string]: string[] }
  reports: { [uid: string]: number }
  suspendedUntil: { [uid: string]: number }
}

const KEY = "anon/state-v1"
const empty = (): AnonState => ({ queue: [], sessions: {}, userSession: {}, blocks: {}, reports: {}, suspendedUntil: {} })

async function load(): Promise<AnonState> {
  try {
    const raw = await kvGet(KEY)
    if (!raw) return empty()
    return { ...empty(), ...(JSON.parse(raw) as AnonState) }
  } catch {
    return empty()
  }
}
async function save(state: AnonState): Promise<void> {
  const now = Date.now()
  state.queue = state.queue.filter((q) => now - q.ts < 5 * 60 * 1000)
  for (const [id, session] of Object.entries(state.sessions)) {
    if (now - session.updatedAt > 24 * 60 * 60 * 1000) {
      session.users.forEach((uid) => { if (state.userSession[uid] === id) delete state.userSession[uid] })
      delete state.sessions[id]
    }
  }
  await kvSet(KEY, JSON.stringify(state))
}
function compatible(a: QueueItem, b: QueueItem): boolean {
  const aOk = a.want === "semua" || a.want === b.gender
  const bOk = b.want === "semua" || b.want === a.gender
  return aOk && bOk
}
function publicSession(state: AnonState, uid: string) {
  const id = state.userSession[uid]
  const session = id ? state.sessions[id] : undefined
  if (!session) return null
  const partner = session.users.find((u) => u !== uid) || ""
  return {
    id: session.id,
    partnerGender: session.genders[partner] || "rahasia",
    ended: Boolean(session.endedBy),
    endedByMe: session.endedBy === uid,
    partnerTyping: Date.now() - (session.typing[partner] || 0) < 3500,
    messages: session.messages.map((m) => ({ id: m.id, mine: m.from === uid, text: m.text, image: m.image, ts: m.ts }))
  }
}
function endSession(state: AnonState, uid: string): AnonSession | null {
  const id = state.userSession[uid]
  const session = id ? state.sessions[id] : undefined
  if (!session) return null
  if (!session.endedBy) session.endedBy = uid
  session.updatedAt = Date.now()
  delete state.userSession[uid]
  return session
}

export async function anonStatus(uid: string): Promise<IRepTempB> {
  const state = await load()
  const queued = state.queue.some((q) => q.uid === uid)
  return { code: 200, data: { queued, session: publicSession(state, uid), suspendedUntil: state.suspendedUntil[uid] || 0 } }
}

export async function anonStart(uid: string, genderRaw: unknown, wantRaw: unknown): Promise<IRepTempB> {
  const gender: Gender = genderRaw === "pria" || genderRaw === "wanita" ? genderRaw : "rahasia"
  const want: Want = wantRaw === "pria" || wantRaw === "wanita" ? wantRaw : "semua"
  const state = await load()
  if ((state.suspendedUntil[uid] || 0) > Date.now()) return { code: 403, msg: "ANON_SUSPENDED", data: { suspendedUntil: state.suspendedUntil[uid] } }
  const existing = publicSession(state, uid)
  if (existing && !existing.ended) return { code: 200, data: { queued: false, session: existing } }
  if (existing?.ended) delete state.userSession[uid]
  state.queue = state.queue.filter((q) => q.uid !== uid && Date.now() - q.ts < 5 * 60 * 1000)
  const me: QueueItem = { uid, gender, want, ts: Date.now() }
  const blocked = new Set([...(state.blocks[uid] || [])])
  const partnerIndex = state.queue.findIndex((q) => q.uid !== uid && !blocked.has(q.uid) && !(state.blocks[q.uid] || []).includes(uid) && compatible(me, q))
  if (partnerIndex < 0) {
    state.queue.push(me)
    await save(state)
    return { code: 200, data: { queued: true, session: null } }
  }
  const partner = state.queue.splice(partnerIndex, 1)[0]
  const id = "anon" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
  state.sessions[id] = {
    id,
    users: [uid, partner.uid],
    genders: { [uid]: gender, [partner.uid]: partner.gender },
    messages: [],
    typing: {},
    createdAt: Date.now(),
    updatedAt: Date.now()
  }
  state.userSession[uid] = id
  state.userSession[partner.uid] = id
  await save(state)
  return { code: 200, data: { queued: false, session: publicSession(state, uid) } }
}

export async function anonSend(uid: string, textRaw: unknown, imageRaw: unknown): Promise<IRepTempB> {
  const text = typeof textRaw === "string" ? textRaw.trim().slice(0, 1000) : ""
  const image = typeof imageRaw === "string" && imageRaw.startsWith("data:image/") && imageRaw.length < 1500000 ? imageRaw : ""
  if (!text && !image) return { code: 400, msg: "CONTENT_EMPTY" }
  const state = await load()
  const id = state.userSession[uid]
  const session = id ? state.sessions[id] : undefined
  if (!session || session.endedBy) return { code: 404, msg: "ANON_ENDED" }
  session.messages.push({ id: "m" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7), from: uid, text: text || undefined, image: image || undefined, ts: Date.now() })
  session.messages = session.messages.slice(-200)
  session.typing[uid] = 0
  session.updatedAt = Date.now()
  await save(state)
  return { code: 200, data: { session: publicSession(state, uid) } }
}

export async function anonTyping(uid: string): Promise<IRepTempB> {
  const state = await load()
  const id = state.userSession[uid]
  const session = id ? state.sessions[id] : undefined
  if (session && !session.endedBy) {
    session.typing[uid] = Date.now()
    await save(state)
  }
  return { code: 200 }
}

export async function anonEnd(uid: string, actionRaw: unknown): Promise<IRepTempB> {
  const action = actionRaw === "report" || actionRaw === "block" ? actionRaw : "end"
  const state = await load()
  state.queue = state.queue.filter((q) => q.uid !== uid)
  const session = endSession(state, uid)
  if (session && action !== "end") {
    const partner = session.users.find((u) => u !== uid) || ""
    if (partner) {
      if (!state.blocks[uid]) state.blocks[uid] = []
      if (!state.blocks[uid].includes(partner)) state.blocks[uid].push(partner)
      if (action === "report") {
        state.reports[partner] = (state.reports[partner] || 0) + 1
        if (state.reports[partner] >= 3) state.suspendedUntil[partner] = Date.now() + 24 * 60 * 60 * 1000
      }
    }
  }
  await save(state)
  return { code: 200, data: { ended: true } }
}
