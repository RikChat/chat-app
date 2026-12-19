import { lang } from "../../../helper/lang"
import modal from "../../../helper/modal"
import userState from "../../../main/userState"
import { confirmAndClearChat } from "../../../manager/clearChat"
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
    // Bersihkan Chat sederhana: satu konfirmasi, klik Bersihkan, semua
    // pesan hilang dari tampilan sendiri. Chat terkunci sudah melewati
    // gerbang PIN sebelum ruang ini terbuka.
    id: "room-tab-clear",
    txt: "ROOM_OPT_TAB_CLEAR",
    label: () => "Bersihkan Chat",
    c: "fa-solid fa-broom fa-fw",
    run: async (room: Room) => {
      await confirmAndClearChat({
        roomId: room.data.id,
        roomType: room.data.type === "group" ? "group" : "user",
        roomdata: room.data,
        users: room.users
      })
    }
  }
]
