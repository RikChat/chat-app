import db from "../main/db"
import relay from "../main/relay"
import zender, { zenderGlobal } from "../main/zender"
import { IMessageKeyB } from "../types/db.types"
import { ISocketB, TSocketHandlerB } from "../types/relay.types"
import { createAnswer, createCallKey, forceExitCall, rejectCall } from "./call.controller"
import { getUser } from "./profile.controller"
import { notifyUser } from "../main/notifications"
import { enqueueEvent } from "../main/eventBus"

const socketMessage: TSocketHandlerB = {
  calls: (uid, from, data) => {
    if (!data.to) return
    const udb = db.ref.u[data.to as string]
    if (!udb) return
    if (data.type === "offer") {
      const callKey = createCallKey(uid, data.to as string)
      if (!callKey) return
      data.callKey = callKey
      void notifyUser(data.to as string, {
        title: db.ref.u[uid]?.dname || "RIK FREE CHAT",
        body: data.video ? "Panggilan video masuk." : "Panggilan suara masuk.",
        url: "/app",
        tag: `call-${uid}`,
        kind: "call"
      }).catch((err) => console.error("notifikasi panggilan gagal:", err))
    } else if (data.type === "answer") {
      if (!data.to || !data.callKey) return
      if (!createAnswer(uid, data.to as string, data.callKey as string)) return
    } else if (data.type === "reject") {
      if (data.to && data.callKey) rejectCall(uid, data.to as string, data.callKey as string)
    }

    const user = getUser(data.to as string, uid)
    const target = udb.socket ? relay.get(udb.socket) : null
    if (target && target.socket.readyState === WebSocket.OPEN) {
      target.socket.send(JSON.stringify({ ...data, user }))
      return
    }
    // Lawan berada di instance lain: sinyal panggilan dititipkan ke bus
    // event dan diambil frontend lawan lewat polling cepat, jadi panggilan
    // tetap masuk realtime tanpa refresh dan tanpa dianggap offline.
    void enqueueEvent(data.to as string, {
      ...data,
      user,
      from: uid,
      key: `${uid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
    } as never)
  },
  offer: (uid, from, data) => {
    forceExitCall(uid)
    socketMessage.calls(uid, from, data)
  },
  answer: (uid, from, data) => {
    socketMessage.calls(uid, from, data)
  },
  candidate: (uid, from, data) => {
    socketMessage.calls(uid, from, data)
  },
  upgrade: (uid, from, data) => {
    socketMessage.calls(uid, from, data)
  },
  "upgrade-answer": (uid, from, data) => {
    socketMessage.calls(uid, from, data)
  },
  hangup: (uid, from, data) => {
    socketMessage.calls(uid, from, data)
    forceExitCall(uid)
  },
  reject: (uid, from, data) => {
    socketMessage.calls(uid, from, data)
  },
  typing: (uid, from, data) => {
    const { roomid, roomtype } = data
    if (!roomid || !roomtype) return
    if (roomtype === "user") {
      zender(uid, String(roomid), "typing", { roomid: uid, roomtype })
      return
    }
    const chat = db.ref.c[String(roomid)]
    if (chat && chat.u.includes(uid)) {
      chat.u.forEach((usr: string) => {
        if (usr !== uid) zender(uid, usr, "typing", { roomid, roomtype, userid: uid })
      })
    }
  },
  readAllMessages: (uid, from, data) => {
    const { roomid, roomtype } = data
    if (!roomid || !roomtype) return
    const cdb = db.ref.c
    const chatkey =
      roomtype === "user"
        ? Object.keys(cdb).find((k) => {
            return cdb[k].t === "user" && cdb[k].u.find((usr) => usr === uid) && cdb[k].u.find((usr) => usr === roomid)
          })
        : Object.keys(cdb).find((k) => cdb[k].t === "group" && k === roomid && cdb[k].u.find((usr) => usr === uid))
    if (!chatkey) return
    const dbOld = (db.fileGet(chatkey, "room") || {}) as IMessageKeyB
    Object.keys(dbOld).forEach((k) => {
      if (dbOld[k].u !== uid && (!dbOld[k].w || !dbOld[k].w.find((usr) => usr === uid))) {
        if (!dbOld[k].w) dbOld[k].w = []
        dbOld[k].w.push(uid)
      }
    })
    db.fileSet(chatkey, "room", dbOld)
    const dataZender = { roomid }
    cdb[chatkey].u.forEach((usr) => zender(uid, usr, "readAllMessages", dataZender))
  },
  postlike: (uid, from, data) => {
    const postid = data.postid as string
    const pdb = db.ref.p[postid]
    if (!pdb) return
    if (!db.ref.p[postid].l) {
      db.ref.p[postid].l = []
    }
    if (!db.ref.p[postid].l.includes(uid)) db.ref.p[postid].l.push(uid)
    db.save("p")
    zenderGlobal(uid, "postupdate", { postid })
  },
  postunlike: (uid, from, data) => {
    const postid = data.postid as string
    const pdb = db.ref.p[postid]
    if (!pdb) return
    if (db.ref.p[postid].l && db.ref.p[postid].l.find((usr) => usr === uid)) {
      db.ref.p[postid].l = db.ref.p[postid].l.filter((usr) => usr !== uid)
    }
    db.save("p")
    zenderGlobal(uid, "postupdate", { postid })
  }
}

export default function processSocketMessages(data: Partial<ISocketB>): void {
  if (!data.type || !data.from || !data.uid) return
  if (!socketMessage[data.type]) return
  socketMessage[data.type](data.uid, data.from, data)
}
