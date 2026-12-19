import modal from "../helper/modal"
import noMessage from "../helper/noMessage"
import notip from "../helper/notip"
import xhr from "../helper/xhr"
import userState from "../main/userState"
import db from "./db"
import { IMessageF, IRoomDataF, IUserF } from "../types/db.types"

// Bersihkan Chat yang sederhana: klik, satu konfirmasi, klik Bersihkan,
// semua pesan hilang dari tampilan sendiri. Tidak ada pilihan tambahan
// (tinggalkan pesan, hapus untuk semua orang, keluar grup, arsip).
// Server menandai pesan tersembunyi untuk akun ini saja, jadi tetap
// bersih setelah relog/ganti perangkat; lawan bicara tidak terpengaruh
// dan pengguna tetap berada di chat/grup.

interface CenterLike {
  role: string
  update: (s: { chat: IMessageF; users: IUserF[]; roomdata: IRoomDataF }) => void
  setUnread: (roomid: string, unread: number) => void
}

interface RoomLike {
  role: string
  data: IRoomDataF
  field: {
    list: {
      entries: { id: string; html: HTMLElement }[]
      remove: (id: string) => void
    }
  }
}

export function applyClearedChat(roomId: string, roomdata?: IRoomDataF, users?: IUserF[]): void {
  const cdb = db.c.find((k) => k.r.id === roomId)
  if (cdb) cdb.m = []

  if (userState.center?.role === "chats") {
    const center = userState.center as unknown as CenterLike
    center.update({
      chat: noMessage(),
      roomdata: roomdata || (cdb?.r as IRoomDataF),
      users: users || cdb?.u || []
    })
    center.setUnread(roomId, 0)
  }

  if (userState.content?.role === "room") {
    const room = userState.content as unknown as RoomLike
    if (room.data.id === roomId) {
      ;[...room.field.list.entries].forEach((msg) => {
        msg.html.remove()
        room.field.list.remove(msg.id)
      })
    }
  }
  userState.tab?.update("chats")
}

export async function confirmAndClearChat(s: {
  roomId: string
  roomType: "user" | "group"
  roomdata?: IRoomDataF
  users?: IUserF[]
}): Promise<boolean> {
  const yes = await modal.confirm({
    ic: "broom",
    msg: "<b>Bersihkan chat ini?</b><br/>Semua pesan di chat ini akan hilang dari tampilan kamu. Pesan lawan bicara tidak ikut terhapus.",
    okx: "Bersihkan",
    cancelx: "Batal"
  })
  if (!yes) return false

  const result = await modal.loading(xhr.post(`/x/room/clear/${s.roomType}/${s.roomId}`))
  if (!result || !result.ok) {
    await modal.alert("Gagal membersihkan chat. Coba lagi sebentar ya.")
    return false
  }

  applyClearedChat(s.roomId, s.roomdata, s.users)
  notip({ ic: "broom", a: "Chat dibersihkan", b: "Semua pesan hilang dari tampilan kamu.", c: "5" })
  return true
}
