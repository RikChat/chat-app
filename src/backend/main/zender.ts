import { IZender } from "../types/validate.types"
import db from "./db"
import { enqueueEvent } from "./eventBus"
import { rNumber } from "./helper"
import relay from "./relay"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Zend = { [key: string]: any }

export default function zender(uid: string, userid: string, type: string, s?: Zend): boolean {
  if (userid === uid && (!s || !s.force)) return true
  const data: IZender = {
    key: `${uid}-${Date.now().toString(36)}_${rNumber(3)}${Math.random().toString(36).slice(2, 6)}`,
    from: uid,
    type: type,
    ...s
  }
  delete data.force

  // Presence punya polling sendiri yang cepat; tidak perlu masuk bus event.
  if (type !== "presence") {
    const udb = db.ref.u[userid]
    const client = udb?.socket ? relay.get(udb.socket) : null
    if (client && client.socket.readyState === WebSocket.OPEN) {
      client.socket.send(JSON.stringify(data))
      return true
    }
    // Penerima berada di instance lain / WebSocket-nya belum tersambung ke
    // instance ini: titipkan ke bus event agar frontend-nya mengambil dalam
    // sekitar 1,2 detik tanpa refresh.
    void enqueueEvent(userid, data)
    return false
  }

  const udb = db.ref.u[userid]
  if (!udb || !udb.socket) return false
  const client = relay.get(udb.socket)
  if (!client || client.socket.readyState !== WebSocket.OPEN) return false
  client.socket.send(JSON.stringify(data))
  return true
}

export function zenderGlobal(uid: string, type: string, s?: Zend): void {
  const data: IZender = {
    key: `${uid}-${Date.now().toString(36)}_${rNumber(3)}${Math.random().toString(36).slice(2, 6)}`,
    from: uid,
    type: type,
    ...s
  }
  relay.entries.forEach((client) => {
    if (client.socket.readyState === WebSocket.OPEN) client.socket.send(JSON.stringify(data))
  })
  // Client di instance lain mengambil event global lewat polling.
  void enqueueEvent("_global", data)
}
