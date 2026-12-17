import { kel } from "../../../helper/kel"
import setbadge from "../../../helper/setbadge"
import adap from "../../../main/adaptiveState"
import { transpileCall } from "../../../main/transpileChat"
import userState from "../../../main/userState"
import Calls from "../../../pm/center/Calls"
import Profile from "../../../pm/content/Profile"
import { IMessageF, IUserF } from "../../../types/db.types"
import { applyPresence, presenceDot } from "../../../manager/presence"
import { openPhotoViewer } from "../../../helper/photoViewer"
import modal from "../../../helper/modal"
import xhr from "../../../helper/xhr"
import { lang } from "../../../helper/lang"

export default class CallBuilder {
  private el: HTMLDivElement
  user: IUserF
  private chat: IMessageF

  private img: HTMLImageElement
  private username: HTMLDivElement
  private lastcall: HTMLDivElement
  private parent?: Calls
  constructor(s: { user: IUserF; chat: IMessageF; parent?: Calls }) {
    this.user = s.user
    this.chat = s.chat
    this.parent = s.parent
    this.run()
  }
  private createElement(): void {
    this.el = kel("div", "card", { id: `chatlist-${this.chat.id}` })

    this.img = new Image()
    this.img.loading = "lazy"
    this.img.decoding = "async"
    this.img.alt = this.user.username
    this.img.onerror = () => (this.img.src = `/assets/user.jpg?v=2`)
    this.img.src = this.user.image ? `/file/user/${this.user.image}` : `/assets/user.jpg?v=2`
    this.img.width = 50

    const ecimg = kel("div", "img")
    ecimg.append(this.img)
    if (typeof this.user.online === "boolean") applyPresence(this.user.id, this.user.online, this.user.lastSeen)
    ecimg.append(presenceDot(this.user.id))
    ecimg.style.cursor = "pointer"
    ecimg.title = "Lihat foto profil"
    ecimg.addEventListener(
      "click",
      (event) => {
        event.stopPropagation()
        event.preventDefault()
        openPhotoViewer(this.img.src, this.user.displayname || this.user.username)
      },
      true
    )

    this.username = kel("div", "name")
    this.username.innerText = this.user.displayname || this.user.username

    if (this.user.badges) {
      setbadge(this.username, this.user.badges)
    }

    this.lastcall = kel("div", "last", { e: transpileCall(this.chat) })

    const edetail = kel("div", "detail")
    edetail.append(this.username, this.lastcall)

    const eleft = kel("div", "left")
    eleft.append(ecimg, edetail)

    const btnDel = kel("button", "call-del", { e: '<i class="fa-solid fa-trash"></i>' }) as HTMLButtonElement
    btnDel.type = "button"
    btnDel.title = lang.CALL_LOG_DELETE || "Hapus Log"
    btnDel.setAttribute("aria-label", btnDel.title)
    btnDel.onclick = async (ev) => {
      ev.stopPropagation()
      const yes = await modal.confirm({
        ic: "trash",
        msg: lang.CALL_LOG_DELETE_ONE_CONFIRM || "Hapus log panggilan ini?",
        okx: lang.CALL_LOG_DELETE || "Hapus Log"
      })
      if (!yes) return
      const res = await modal.loading(
        xhr.post("/x/room/delCallLog", { items: [{ room_id: this.user.id, message_id: this.chat.id }] })
      )
      if (!res.ok) return
      this.el.remove()
      this.parent?.onLogDeleted(this.chat.id)
    }

    this.el.append(eleft, btnDel)
  }
  updateLast(): void {
    // const oldtype = this.type
    // if (this.duration === -2) {
    //   this.type = "now"
    // } else if (this.duration === -1) {
    //   this.type = "rejected"
    // } else if (this.duration === 0) {
    //   this.type = "missed"
    // } else if (this.duration >= 1) {
    //   this.type = db.me.id === this.user.id ? "outgoing" : "incoming"
    // }
    // this.el.classList.remove("ct-" + oldtype)
    // this.el.classList.add("ct-" + this.type)
    // if (this.type === "missed") {
    //   const isMe = db.me.id === this.user.id
    //   this.vctext.innerHTML = lang[isMe ? "CALL_MISSED_1" : "CALL_MISSED_2"]
    // } else if (this.type === "rejected") {
    //   this.vctext.innerHTML = lang.CALL_REJECTED
    // } else if (this.type === "incoming" || this.type === "outgoing") {
    //   this.vctext.innerHTML = sdate.durrTime(this.duration)
    // } else {
    //   this.vctext.innerHTML = lang.CALL_NOW
    // }
  }
  private clickListener(): void {
    this.el.onclick = () => {
      if (userState.content?.role === "profile") {
        const profile = userState.content as Profile
        if (profile.user.id === this.user.id) return
      }
      adap.swipe(new Profile({ user: this.user, classBefore: this.parent }))
    }
  }
  private init(): void {
    this.createElement()
    this.clickListener()
  }
  get id(): string {
    return this.user.id
  }
  get html(): HTMLDivElement {
    return this.el
  }
  run(): this {
    this.init()
    return this
  }
}
