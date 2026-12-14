import { epm, kel } from "../../helper/kel"
import { lang } from "../../helper/lang"
import modal from "../../helper/modal"
import userState from "../../main/userState"
import db from "../../manager/db"
import CallBuilder from "../props/media/CallBuilder"
import { IMessageF, IUserF } from "../../types/db.types"
import { PrimaryClass } from "../../types/userState.types"
import noUser from "../../helper/noUser"
import xhr from "../../helper/xhr"

export default class Calls implements PrimaryClass {
  private el: HTMLDivElement
  isLocked: boolean
  role: string
  king?: "center" | "content" | undefined
  private card_list: HTMLDivElement
  private toolbar: HTMLDivElement
  private total = 0
  constructor() {
    this.isLocked = false
    this.role = "calls"
    this.king = "center"
  }
  private createElement(): void {
    this.el = kel("div", "Chats pmcenter CallsPage")
    this.toolbar = kel("div", "calls-toolbar")
    this.toolbar.innerHTML = `<button type="button" class="calls-clear"><i class="fa-solid fa-trash"></i> ${lang.CALL_LOG_DELETE_ALL || "Hapus Semua Log"}</button>`
    const btnClear = this.toolbar.querySelector(".calls-clear") as HTMLButtonElement
    btnClear.onclick = () => this.deleteAll()
    this.card_list = kel("div", "card-list")
    this.el.append(this.toolbar, this.card_list)
  }
  private writeCallList(): void {
    const cdb: { message: IMessageF; users: IUserF[] }[] = []
    const chatlist = db.c
      .filter((ch) => ch.r.type === "user")
      .map((ch) => {
        return { message: ch.m, users: ch.u }
      })
    chatlist.forEach((chats) => {
      chats.message
        .filter((ch) => ch.type === "call")
        .forEach((msg) => {
          cdb.push({ message: msg, users: chats.users })
        })
    })
    this.total = cdb.length
    cdb
      .sort((a, b) => {
        if (a.message.timestamp > b.message.timestamp) return 1
        if (a.message.timestamp < b.message.timestamp) return -1
        return 0
      })
      .forEach((chat) => this.addToList(chat))
    this.writeIfEmpty(cdb)
  }
  addToList(s: { message: IMessageF; users: IUserF[] }): void {
    const user = s.users.find((usr) => usr.id !== db.me.id) || noUser()
    const call = new CallBuilder({ chat: s.message, user, parent: this })
    this.card_list.prepend(call.html)
    this.writeIfEmpty([s])
    this.syncToolbar()
  }
  private syncToolbar(): void {
    if (this.toolbar) this.toolbar.style.display = this.total > 0 ? "" : "none"
  }
  // Dipanggil CallBuilder setelah satu log berhasil dihapus di backend.
  onLogDeleted(messageId: string): void {
    db.c.forEach((ch) => {
      ch.m = ch.m.filter((m) => m.id !== messageId)
    })
    this.total = Math.max(0, this.total - 1)
    this.syncToolbar()
    if (this.total < 1) this.writeIfEmpty([])
  }
  private async deleteAll(): Promise<void> {
    if (this.isLocked || this.total < 1) return
    const yes = await modal.confirm({
      ic: "trash",
      msg: lang.CALL_LOG_DELETE_CONFIRM || "Hapus semua log panggilan?",
      okx: lang.CALL_LOG_DELETE_ALL || "Hapus Semua Log"
    })
    if (!yes) return
    this.isLocked = true
    const res = await modal.loading(xhr.post("/x/room/delCallLog", { all: true }))
    this.isLocked = false
    if (!res.ok) return
    db.c.forEach((ch) => {
      ch.m = ch.m.filter((m) => m.type !== "call")
    })
    this.total = 0
    this.card_list.innerHTML = ""
    this.syncToolbar()
    this.writeIfEmpty([])
  }
  private writeIfEmpty(cdb: { message: IMessageF; users: IUserF[] }[]): void {
    const oldNomore: HTMLParagraphElement | null = this.el.querySelector(".nomore")
    if (cdb.length < 1) {
      if (oldNomore) return
      const nomore = kel("p", "nomore", { e: `${lang.CALL_LOG_EMPTY || lang.CHTS_NOCHAT}<br/>${lang.CALL_PLS}` })
      this.card_list.prepend(nomore)
    } else {
      if (oldNomore) oldNomore.remove()
    }
  }
  update(): void {}
  async destroy(instant?: boolean): Promise<void> {
    this.el.classList.add("out")
    if (!instant) await modal.waittime()
    this.isLocked = false
    this.el.remove()
  }
  run(): void {
    userState.center = this
    this.createElement()
    epm().append(this.el)
    this.writeCallList()
  }
}
