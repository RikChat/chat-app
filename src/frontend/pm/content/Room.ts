import { epm, kel } from "../../helper/kel"
import modal from "../../helper/modal"
import noUser from "../../helper/noUser"
import userState from "../../main/userState"
import db from "../../manager/db"
import { IChatsF, IMessageF, IRoomDataF, IUserF } from "../../types/db.types"
import { TStatusText } from "../../types/room.types"
import { PrimaryClass } from "../../types/userState.types"
import RoomField from "../parts/room/RoomField"
import RoomForm from "../parts/room/RoomForm"
import { IMessageUpdateF, IWritterF } from "../../types/message.types"
import MessageBuilder from "../props/room/MessageBuilder"
import { convertMessage, msgValidTypes } from "../../helper/helper"
import xhr from "../../helper/xhr"
import { IRepB } from "../../../backend/types/validate.types"
import { lang } from "../../helper/lang"
import RoomRecorder from "../parts/room/RoomRecorder"
import RoomTab from "../parts/room/RoomTab"
import FriendBuilder from "../props/friends/FriendBuilder"
import Tab from "../parts/header/Tab"
import Chats from "../center/Chats"
import socketClient from "../../manager/socketClient"
import adap from "../../main/adaptiveState"
import sdate from "../../helper/sdate"
import { dequeueMessage, enqueueMessage, isNetworkFailure } from "../../helper/offlineQueue"
import { isChatLocked, promptVerifyChatPin } from "../../manager/chatLock"

export default class Room implements PrimaryClass {
  readonly role: string
  king: "center" | "content"
  isLocked: boolean
  readonly id: string
  private el: HTMLDivElement
  data: IRoomDataF
  private chats?: IChatsF
  users: IUserF[]
  private top: HTMLDivElement
  private middle: HTMLDivElement
  private bottom: HTMLDivElement
  form: RoomForm
  recorder: RoomRecorder
  field: RoomField
  tab: RoomTab
  opt?: HTMLDivElement
  optRetrying?: HTMLDivElement
  mediaToLoad: number
  private card?: FriendBuilder
  private btnBack: HTMLDivElement
  classBefore?: PrimaryClass
  private gotolast: HTMLDivElement
  pinVerified = false
  private pinGatePending = false
  constructor(s: { data: IRoomDataF; users: IUserF[]; chats?: IChatsF; card?: FriendBuilder; classBefore?: PrimaryClass; pinVerified?: boolean }) {
    this.king = "content"
    this.role = "room"
    this.isLocked = false
    this.users = s.users
    this.chats = s.chats
    this.data = s.data
    this.card = s.card
    this.id = s.data.id
    this.classBefore = s.classBefore
    this.pinVerified = Boolean(s.pinVerified)
    this.form = new RoomForm({ room: this })
    this.field = new RoomField({ room: this })
    this.tab = new RoomTab({ data: s.data, room: this, users: s.users, card: s.card, classBefore: s.classBefore })
    this.recorder = new RoomRecorder({ room: this })
    this.mediaToLoad = 1
  }
  private createElement(): void {
    this.top = kel("div", "top")
    this.middle = kel("div", "mid")
    this.gotolast = kel("div", "gotolast hide")
    this.gotolast.innerHTML = '<i class="fa-solid fa-chevrons-down"></i>'
    this.middle.append(this.gotolast)
    this.bottom = kel("div", "bottom")

    this.el = kel("div", "Room pmcontent", { e: [this.top, this.middle, this.bottom] })
  }
  showGotolast(): void {
    if (this.gotolast.classList.contains("hide")) this.gotolast.classList.remove("hide")
  }
  hideGotolast(): void {
    if (!this.gotolast.classList.contains("hide")) this.gotolast.classList.add("hide")
  }
  private writeData(): void {
    this.writeTab()
    this.writeForm()
    this.writeField()
  }
  private writeTab(): void {
    this.tab.run(this.top)
  }
  private writeForm(): void {
    this.form.run(this.bottom)
  }
  private writeField(): void {
    this.field.run(this.middle)
    const collection = db.c
    const chats = collection.find((ch) => ch.r.id === this.data.id)
    if (chats) {
      chats.m
        .sort((a, b) => {
          if (a.timestamp < b.timestamp) return -1
          if (a.timestamp > b.timestamp) return 1
          return 0
        })
        .forEach((ch) => {
          if (ch.userid !== db.me.id && (!ch.readers || !ch.readers.find((usr) => usr === db.me.id))) {
            if (!ch.readers) ch.readers = []
            ch.readers.push(db.me.id)
          }
          const user: IUserF = ch.userid === db.me.id ? db.me : chats.u.find((usr) => usr.id === ch.userid) || noUser()
          if (msgValidTypes.find((ity) => ity === ch.type)) {
            this.mediaToLoad++
          }
          const message = new MessageBuilder(ch, user, this)
          this.field.send(message)
          if (ch.userid === db.me.id) {
            if (this.data.type === "user" && ch.readers?.includes(this.data.id)) {
              message.setStatus("read")
            } else {
              message.setStatus("sent")
            }
          }
        })
      if (userState.center && userState.center.role === "chats") {
        const chatscenter = userState.center as Chats
        if (chatscenter) chatscenter.setUnread(this.data.id, 0)
      }
      const roottab = userState.tab as Tab | null
      if (roottab) roottab.update("chats")
      socketClient.send({ type: "readAllMessages", roomtype: this.data.type, roomid: this.data.id })
    }
    this.checkIfMediaReady()
  }
  checkIfMediaReady(): void {
    if (this.mediaToLoad < 0) return
    this.mediaToLoad--
    this.field.setMediaText(this.mediaToLoad.toString())
    if (this.mediaToLoad === 0) {
      this.field.preloaded(this.gotolast)
      this.mediaToLoad = 1
    }
  }
  resizeMiddle(formHeight: number): void {
    const safeArea = Number.parseFloat(getComputedStyle(this.bottom).paddingBottom) || 0
    const totalHeight = Math.max(formHeight, 58) + safeArea
    this.bottom.style.height = `${totalHeight}px`
    const topStyle = getComputedStyle(this.top)
    const topHeight = this.top.offsetHeight + (Number.parseFloat(topStyle.marginTop) || 0) + (Number.parseFloat(topStyle.marginBottom) || 0)
    this.middle.style.height = `calc(100% - (${topHeight}px + ${totalHeight}px))`
  }
  async sendMessage(s: IWritterF): Promise<IRepB> {
    return await xhr.post(`/x/room/sendMessage/${this.data.type}/${this.data.id}`, s)
  }
  async sendNewMessage(s: IWritterF, message: MessageBuilder): Promise<void> {
    message.setStatus("pending")
    this.field.html.append(message.html)
    message.html.scrollIntoView({ behavior: "smooth" })
    let messageSent = await this.sendMessage(s)
    if (messageSent && messageSent.code === 429) {
      await modal.waittime(1100)
      messageSent = await this.sendMessage(s)
    }
    if ((!messageSent || !messageSent.ok) && isNetworkFailure(messageSent?.code)) {
      // Mode offline: simpan di antrean perangkat, status tetap
      // "mengirim", kirim ulang otomatis saat internet kembali.
      enqueueMessage({ roomtype: this.data.type, roomid: this.data.id, payload: s, ts: Date.now() })
      const retry = async (): Promise<void> => {
        if (!navigator.onLine) return void setTimeout(retry, 5000)
        const res = await this.sendMessage(s)
        if (res?.ok) {
          dequeueMessage(s.cid)
          this.processUpdate(res.data)
          message.id = res.data.chat.id
          message.setTimeStamp(res.data.chat.timestamp)
          message.update(res.data.chat)
          if (message.currentStatus === "pending") message.setStatus("sent")
          message.clickListener()
          return
        }
        if (isNetworkFailure(res?.code)) return void setTimeout(retry, 5000)
        dequeueMessage(s.cid)
        message.setStatus("failed")
      }
      setTimeout(retry, 5000)
      return
    }
    if (!messageSent || !messageSent.ok) {
      message.setStatus("failed")
      this.isLocked = true
      if (messageSent.code === 413) {
        await modal.alert(lang[messageSent.msg]?.replace("{SIZE}", "2.5 MB") || lang.ERROR)
      }
      if (messageSent.code === 403) {
        await modal.alert(lang[messageSent.msg] || lang.ERROR)
        this.isLocked = false
        adap.swipe()
        return
      }
      if (messageSent.code === 404) {
        await modal.alert(lang[messageSent.msg]?.replace(/{TIME}/, sdate.remain(messageSent?.data?.ts)) || lang.ERROR)
      }
      this.isLocked = false
      return
    }
    this.processUpdate(messageSent.data)
    const msg: IMessageF = messageSent.data.chat
    // Rekonsiliasi id sementara -> id server, supaya event baca/edit/hapus
    // berikutnya menemukan pesan ini (dulu id temp tidak pernah diganti).
    message.id = msg.id
    message.setTimeStamp(msg.timestamp)
    message.update(msg)
    if (message.currentStatus === "pending") message.setStatus("sent")
    message.clickListener()
  }
  async createNewMessage(s: IWritterF): Promise<MessageBuilder> {
    const cid = "tmp" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7)
    s = { ...s, cid }
    const msg = { ...convertMessage(db.me.id, s), id: cid }
    const message: MessageBuilder = new MessageBuilder(msg, db.me, this, s, true)
    this.field.send(message)
    await this.sendNewMessage(s, message)
    return message
  }
  async sendEditedMessage(s: IWritterF): Promise<void> {
    if (!s.edit) return
    const message: MessageBuilder | null = this.field.list.get(s.edit)
    if (!message) return
    if (message.json.message.text === s.text) return
    message.html.scrollIntoView({ behavior: "smooth" })
    const currStatus = message.currentStatus?.toString()
    message.setStatus("pending")
    const messageSent = await this.sendMessage(s)
    if (!messageSent || !messageSent.ok) {
      message.setStatus("failed")
      this.isLocked = true
      await modal.alert(lang[messageSent.msg] || lang.ERROR)
      this.isLocked = false
      message.setStatus((currStatus || "sent") as TStatusText)
      message.setTimeStamp(message.json.message.timestamp)
      message.clickListener()
      if (messageSent.code === 403) {
        adap.swipe()
        return
      }
      return
    }
    this.processUpdate(messageSent.data)
    const msg: IMessageF = messageSent.data.chat
    message.setTimeStamp(msg.timestamp)
    message.setText(msg.text as string)
    if (message.currentStatus === "pending") message.setStatus("sent")
    message.setEdited(msg.edited)
    message.clickListener()
  }
  async sendWritter(s: IWritterF): Promise<MessageBuilder | void> {
    if (s.edit) return await this.sendEditedMessage(s)
    return await this.createNewMessage(s)
  }
  processUpdate(s: IMessageUpdateF): void {
    let dbchat = db.c.find((k) => k.r.id === this.data.id)
    if (!dbchat) {
      db.c.push({
        m: [],
        r: this.data,
        u: this.users
      })
    }
    dbchat = db.c.find((k) => k.r.id === this.data.id)
    if (dbchat) {
      const oldDB = dbchat.m.find((ch) => ch.id === s.chat.id)
      if (oldDB) {
        oldDB.text = s.chat.text
        oldDB.edited = s.chat.edited
        if (s.chat.location) oldDB.location = s.chat.location
      } else {
        dbchat.m.push(s.chat)
      }
    }
    if (userState.center?.role === "chats") {
      if (dbchat && dbchat.m[dbchat.m.length - 1].id !== s.chat.id) return
      userState.center.update({
        chat: s.chat,
        users: s.users,
        roomdata: s.roomdata
      })
    }
  }
  async deleteMessage(msgid: string): Promise<void> {
    const message = this.field.list.get(msgid)
    if (!message) return
    const currStatus = message.currentStatus?.toString()
    message.setStatus("pending")

    const messageDeleted = await xhr.post(`/x/room/delMessage/${this.data.type}/${this.data.id}/${msgid}`)
    if (!messageDeleted || !messageDeleted.ok) {
      this.isLocked = true
      message.setStatus("failed")
      await modal.alert(lang[messageDeleted.msg] || lang.ERROR)
      message.setTimeStamp(message.json.message.timestamp)
      message.setStatus((currStatus || "sent") as TStatusText)
      message.clickListener()
      this.isLocked = false
      if (messageDeleted.code === 403) {
        adap.swipe()
        return
      }
      return
    }
    this.processUpdate(messageDeleted.data)
    message.deleted = true
  }
  update(s: IMessageUpdateF): void | Promise<void> {
    if (this.pinGatePending) return
    const ch = s.chat
    const msg = this.field.list.get(ch.id)
    if (msg && ch.type === "deleted") {
      msg.deleted = true
      return
    }

    if (ch.userid !== db.me.id && (!ch.readers || !ch.readers.find((usr) => usr === db.me.id))) {
      if (!ch.readers) ch.readers = []
      ch.readers.push(db.me.id)
    }

    if (userState.center && userState.center.role === "chats") {
      const chatscenter = userState.center as Chats
      if (chatscenter) chatscenter.setUnread(this.data.id, 0)
    }
    const roottab = userState.tab as Tab | null
    if (roottab) roottab.update("chats")
    setTimeout(() => {
      socketClient.send({ type: "readAllMessages", roomtype: this.data.type, roomid: this.data.id })
    }, 1000)

    if (msg) {
      if (s.chat.location) msg.setLocation(s.chat.location)
      if (s.chat.reactions !== undefined) msg.setReactions(s.chat.reactions)
      if (s.chat.type === "call" && msg.json.message.type === "call") {
        msg.call?.update(s.chat.duration ?? 0)
      } else if (s.chat.text) {
        msg.setTimeStamp(s.chat.timestamp)
        msg.setText(s.chat.text as string)
        msg.setEdited(s.chat.edited)
        msg.clickListener()
      }
      return
    }
    const user: IUserF = ch.userid === db.me.id ? db.me : this.users.find((usr) => usr.id === ch.userid) || noUser()

    const newMessage = new MessageBuilder(s.chat, user, this)
    this.field.send(newMessage)
  }
  toggleSearch(): void {
    const existing = this.el.querySelector(".room-search")
    if (existing) { existing.remove(); return }
    const bar = kel("div", "room-search")
    const input = kel("input", null, { a: { type: "search", placeholder: "Cari pesan di chat ini..." } }) as HTMLInputElement
    const count = kel("span", "room-search-count", { e: "0/0" })
    const prev = kel("button", null, { e: '<i class="fa-solid fa-chevron-up"></i>' }) as HTMLButtonElement
    const next = kel("button", null, { e: '<i class="fa-solid fa-chevron-down"></i>' }) as HTMLButtonElement
    const close = kel("button", null, { e: '<i class="fa-solid fa-xmark"></i>' }) as HTMLButtonElement
    bar.append(input, count, prev, next, close)
    this.el.append(bar)
    let matches: MessageBuilder[] = []; let index = -1
    const go = (dir: number) => {
      if (!matches.length) return
      index = (index + dir + matches.length) % matches.length
      count.textContent = `${index + 1}/${matches.length}`
      matches[index].html.scrollIntoView({ behavior: "smooth", block: "center" })
      void matches[index].highlight()
    }
    input.oninput = () => {
      const q = input.value.trim().toLowerCase(); index = -1
      matches = q ? this.field.list.entries.filter((m) => (m.json.message.text || "").toLowerCase().includes(q)) : []
      count.textContent = `0/${matches.length}`
      if (matches.length) go(1)
    }
    input.onkeydown = (e) => { if (e.key === "Enter") go(e.shiftKey ? -1 : 1) }
    prev.onclick = () => go(-1); next.onclick = () => go(1); close.onclick = () => bar.remove()
    setTimeout(() => input.focus(), 50)
  }
  async destroy(instant?: boolean): Promise<void> {
    this.el.classList.add("out")
    if (!instant) await modal.waittime()
    this.isLocked = false
    this.el.remove()
    this.field.list.entries.forEach((ch) => {
      this.field.list.remove(ch.id)
    })
  }
  get key(): string {
    return this.data.id
  }
  run(): void {
    userState.content = this
    this.createElement()
    epm().append(this.el)
    // Chat terkunci wajib PIN dulu, dari jalur mana pun chat dibuka
    // (daftar chat, profil, notifikasi, undangan grup). Isi chat belum
    // dirender dan belum ditandai terbaca sebelum PIN benar.
    if (isChatLocked(this.data.id) && !this.pinVerified) {
      this.pinGatePending = true
      void promptVerifyChatPin(this.data.long || this.data.short, this.data.image, this.data.type === "group" ? "group" : "user").then((ok) => {
        this.pinGatePending = false
        if (userState.content !== this) return
        if (!ok) {
          adap.swipe(this.classBefore)
          return
        }
        this.pinVerified = true
        this.writeData()
      })
      return
    }
    this.writeData()
  }
}
