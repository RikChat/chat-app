import { kel } from "../../../helper/kel"
import sdate from "../../../helper/sdate"
import setbadge from "../../../helper/setbadge"
import adap from "../../../main/adaptiveState"
import { transpileChat } from "../../../main/transpileChat"
import userState from "../../../main/userState"
import Chats from "../../../pm/center/Chats"
import Room from "../../../pm/content/Room"
import { IMessageF, IRoomDataF, IUserF } from "../../../types/db.types"
import { applyPresence, presenceDot } from "../../../manager/presence"
import { openPhotoViewer } from "../../../helper/photoViewer"
import { isChatLocked, promptVerifyChatPin } from "../../../manager/chatLock"

export default class ChatBuilder {
  private el: HTMLDivElement
  data: IRoomDataF
  users: IUserF[]
  private chat: IMessageF

  private img: HTMLImageElement
  private username: HTMLDivElement
  private lastchat: HTMLDivElement
  private eunread: HTMLDivElement
  private eright: HTMLDivElement
  private timestamp: HTMLDivElement
  unread: number
  pinned = false
  lastTimestamp = 0
  private pinIcon: HTMLDivElement
  private lockIcon: HTMLDivElement
  private parent?: Chats
  constructor(s: { data: IRoomDataF; users: IUserF[]; chat: IMessageF; parent?: Chats }) {
    this.data = s.data
    this.users = s.users
    this.chat = s.chat
    this.lastTimestamp = s.chat.timestamp || 0
    this.unread = 0
    this.parent = s.parent
  }
  private createElement(): void {
    this.el = kel("div", "card", { id: `chatlist-${this.data.id}` })

    const folder = this.data.type === "user" ? "user" : "group"
    this.img = new Image()
    this.img.loading = "lazy"
    this.img.decoding = "async"
    this.img.alt = this.data.long
    this.img.onerror = () => (this.img.src = `/assets/${folder}.jpg`)
    this.img.src = this.data.image ? `/file/${folder}/${this.data.image}` : `/assets/${folder}.jpg`
    this.img.width = 50

    const ecimg = kel("div", "img")
    ecimg.append(this.img)
    if (this.data.type === "user") {
      if (typeof this.data.online === "boolean") applyPresence(this.data.id, this.data.online, this.data.lastSeen)
      ecimg.append(presenceDot(this.data.id))
    }
    // Seperti WhatsApp: ketuk foto di daftar chat langsung membuka foto besar,
    // ketuk bagian lain kartu tetap membuka ruang chat. pointerdown dihentikan
    // supaya tekan-lama pada foto tidak ikut membuka menu sematkan/arsip/hapus.
    ecimg.style.cursor = "pointer"
    ecimg.title = "Lihat foto profil"
    ecimg.addEventListener("pointerdown", (event) => event.stopPropagation())
    ecimg.addEventListener("contextmenu", (event) => event.stopPropagation())
    ecimg.addEventListener(
      "click",
      (event) => {
        event.stopPropagation()
        event.preventDefault()
        openPhotoViewer(this.img.src, this.data.long || this.data.short)
      },
      true
    )

    this.username = kel("div", "name")
    this.username.innerText = this.data.long || this.data.short

    if (this.data.badges) {
      setbadge(this.username, this.data.badges)
    }

    const lastUser = this.data.type === "group" ? this.users.find((usr) => usr.id === this.chat.userid) : undefined

    this.lastchat = kel("div", "last")
    this.paintPreview(lastUser)

    const edetail = kel("div", "detail")
    edetail.append(this.username, this.lastchat)

    const eleft = kel("div", "left")
    eleft.append(ecimg, edetail)

    this.timestamp = kel("div", "last", { e: sdate.dateOrTime(this.chat.timestamp) })
    this.eunread = kel("div", "unread", { e: this.unread.toString() })

    this.pinIcon = kel("div", "chat-pin", { e: '<i class="fa-solid fa-thumbtack"></i>' })
    this.pinIcon.title = "Disematkan"
    this.lockIcon = kel("div", "chat-lock", { e: '<i class="fa-solid fa-lock"></i>' })
    this.lockIcon.title = "Chat terkunci"
    this.eright = kel("div", "right")
    this.eright.append(this.timestamp)
    if (this.pinned) this.eright.append(this.pinIcon)
    this.refreshLock()
    if (this.unread >= 1) this.eright.append(this.eunread)

    this.el.append(eleft, this.eright)
  }
  updateData(newData: IRoomDataF): void {
    const folder = this.data.type

    if (newData.image) {
      this.data.image = newData.image
      this.img.src = `/file/${folder}/${this.data.image}`
    }

    if (newData.short || newData.long) {
      if (newData.short) this.data.short = newData.short
      if (newData.long) this.data.long = newData.long
      this.username.innerText = this.data.long || this.data.short
      if (this.data.badges) {
        setbadge(this.username, this.data.badges)
      }
    }
  }
  addUnread(n?: number): this {
    this.unread = this.unread + (n || 1)
    if (this.eright && !this.eright.contains(this.eunread)) {
      this.eright.append(this.eunread)
    }
    this.eunread.innerHTML = this.unread.toString()
    return this
  }
  setUnread(n: number): this {
    this.unread = n
    if (this.unread >= 1 && this.eright) {
      if (!this.eright.contains(this.eunread)) {
        this.eright.append(this.eunread)
      }
      this.eunread.innerHTML = this.unread.toString()
    } else if (this.eright) {
      if (this.eright.contains(this.eunread)) this.eright.removeChild(this.eunread)
    }
    return this
  }
  setPinned(pinned: boolean): void {
    this.pinned = pinned
    this.el.classList.toggle("pinned", pinned)
    if (!this.eright || !this.pinIcon) return
    if (pinned && !this.eright.contains(this.pinIcon)) this.eright.append(this.pinIcon)
    if (!pinned && this.eright.contains(this.pinIcon)) this.pinIcon.remove()
  }
  // Chat terkunci: pratinjau isi pesan disembunyikan, tampil ikon gembok.
  private paintPreview(lastUser?: IUserF): void {
    if (isChatLocked(this.data.id)) {
      this.lastchat.innerHTML = '<i class="fa-solid fa-lock"></i>Chat terkunci'
    } else {
      this.lastchat.innerHTML = transpileChat(this.chat, lastUser)
    }
  }
  refreshLock(): void {
    const locked = isChatLocked(this.data.id)
    this.el.classList.toggle("locked-chat", locked)
    if (this.eright && this.lockIcon) {
      if (locked && !this.eright.contains(this.lockIcon)) this.eright.append(this.lockIcon)
      if (!locked && this.eright.contains(this.lockIcon)) this.lockIcon.remove()
    }
    const lastUser = this.data.type === "group" ? this.users.find((usr) => usr.id === this.chat.userid) : undefined
    if (this.lastchat) this.paintPreview(lastUser)
  }
  private clickListener(): void {
    let pressTimer = 0
    let longPressed = false
    const clearPress = () => window.clearTimeout(pressTimer)
    this.el.addEventListener("pointerdown", (event) => {
      if (event.pointerType === "mouse" && event.button !== 0) return
      longPressed = false
      clearPress()
      pressTimer = window.setTimeout(() => {
        longPressed = true
        navigator.vibrate?.(25)
        this.parent?.openChatActions(this)
      }, 550)
    })
    this.el.addEventListener("pointerup", clearPress)
    this.el.addEventListener("pointercancel", clearPress)
    this.el.addEventListener("pointermove", clearPress)
    this.el.addEventListener("contextmenu", (event) => {
      event.preventDefault()
      longPressed = true
      this.parent?.openChatActions(this)
    })
    this.el.onclick = async () => {
      if (longPressed) {
        longPressed = false
        return
      }
      let pinVerified = false
      if (isChatLocked(this.data.id)) {
        pinVerified = await promptVerifyChatPin(this.data.long || this.data.short, this.data.image, this.data.type === "group" ? "group" : "user")
        if (!pinVerified) return
      }
      if (userState.content?.role === "room") {
        if (userState.content.isLocked) return
        const room = userState.content as Room
        if (room.key === this.data.id) return
      }
      const roomDetail: IRoomDataF = this.data
      if (this.data.badges) roomDetail.badges = this.data.badges
      if (this.data.image) roomDetail.image = this.data.image
      adap.swipe(new Room({ data: roomDetail, users: this.users, classBefore: this.parent, pinVerified }))
    }
  }
  private init(): void {
    this.createElement()
    this.clickListener()
  }
  updateChat(chat: IMessageF, roomdata: IRoomDataF): void {
    this.chat = chat
    this.lastTimestamp = chat.timestamp || this.lastTimestamp
    const lastUser = this.data.type === "group" ? this.users.find((usr) => usr.id === chat.userid) : undefined
    if (roomdata.image && roomdata.image !== this.data.image) {
      this.data.image = roomdata.image
    }
    this.paintPreview(lastUser)
    this.timestamp.innerHTML = sdate.dateOrTime(chat.timestamp)
  }
  hide(): void {
    this.el.classList.add("hidden")
  }
  show(): void {
    this.el.classList.remove("hidden")
  }
  get id(): string {
    return this.data.id
  }
  get html(): HTMLDivElement {
    return this.el
  }
  run(): this {
    this.init()
    return this
  }
}
