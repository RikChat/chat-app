import { lang } from "../../../helper/lang"
import modal from "../../../helper/modal"
import noMessage from "../../../helper/noMessage"
import xhr from "../../../helper/xhr"
import userState from "../../../main/userState"
import db from "../../../manager/db"
import Chats from "../../center/Chats"
import Room from "../../content/Room"
import notip from "../../../helper/notip"
import { hasChatPin, isChatLocked, lockChatRoom, promptCreateChatPin, promptVerifyChatPin, unlockChatRoom } from "../../../manager/chatLock"

export default [
  {
    id: "room-tab-chatlock",
    txt: "ROOM_OPT_TAB_CHATLOCK",
    label: (room: Room) => (isChatLocked(room.data.id) ? "Buka Kunci Chat" : "Kunci Chat"),
    c: (room: Room) => (isChatLocked(room.data.id) ? "fa-solid fa-lock-open fa-fw" : "fa-solid fa-lock fa-fw"),
    run: async (room: Room) => {
      if (isChatLocked(room.data.id)) {
        const ok = await promptVerifyChatPin(room.data.long || room.data.short, room.data.image, room.data.type === "group" ? "group" : "user")
        if (!ok) return
        unlockChatRoom(room.data.id)
        notip({ ic: "lock-open", a: "Kunci chat dibuka", b: room.data.long || room.data.short, c: "5" })
      } else {
        if (!hasChatPin()) {
          const created = await promptCreateChatPin()
          if (!created) return
        }
        lockChatRoom(room.data.id)
        room.pinVerified = true
        notip({ ic: "lock", a: "Chat terkunci", b: "Keluar dari chat ini, lalu masuk lagi wajib PIN.", c: "5" })
      }
      if (userState.center?.role === "chats") {
        const card = (userState.center as Chats).list.get(room.data.id)
        card?.refreshLock()
      }
    }
  },
  {
    id: "room-tab-export",
    txt: "ROOM_OPT_TAB_EXPORT",
    c: "fa-solid fa-file-export fa-fw",
    run: async (_room: Room) => {
      modal.alert({ ic: "helmet-safety", msg: "UNDER DEVELOPMENT" })
    }
  },
  {
    id: "room-tab-clear",
    txt: "ROOM_OPT_TAB_CLEAR",
    c: "fa-solid fa-do-not-enter fa-fw",
    run: async (room: Room) => {
      const text = room.data.type === "group" ? `Group/${room.data.id}` : `Chat/${room.data.short}`
      const confDeleteA = await modal.confirm({
        msg: lang.ROOM_CLEAR_CONF
      })
      if (!confDeleteA) return
      const confDeleteB = await modal.prompt({
        msg: lang.ROOM_CLEAR_TYPE.replace("{TEXT}", text),
        okx: lang.ROOM_OPT_TAB_CLEAR.toUpperCase()
      })
      if (!confDeleteB || confDeleteB !== text) {
        await modal.alert(lang.ROOM_CLEAR_CANCELED)
        return
      }
      const historyCleared = await modal.loading(xhr.post(`/x/room/clear/${room.data.type}/${room.data.id}`))
      if (!historyCleared || !historyCleared.ok) {
        await modal.alert(lang[historyCleared.msg] || lang.ERROR)
        return
      }
      const cdb = db.c.find((k) => k.r.id === room.data.id)
      if (cdb) cdb.m = []
      if (userState.center && userState.center.role === "chats") {
        const chatCenter = userState.center as Chats
        chatCenter.update({
          chat: noMessage(),
          roomdata: room.data,
          users: room.users
        })
      }
      room.field.list.entries.forEach((msg) => {
        msg.html.remove()
        room.field.list.remove(msg.id)
      })
    }
  }
]
