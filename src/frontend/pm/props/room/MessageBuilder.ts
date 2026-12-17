import { marked } from "marked"
import { kel } from "../../../helper/kel"
import { lang } from "../../../helper/lang"
import modal from "../../../helper/modal"
import { copyToClipboard } from "../../../helper/navigator"
import notip from "../../../helper/notip"
import sdate from "../../../helper/sdate"
import setbadge from "../../../helper/setbadge"
import { transpileChat } from "../../../main/transpileChat"
import db from "../../../manager/db"
import Room from "../../../pm/content/Room"
import { ILocationF, IMessageF, IUserF } from "../../../types/db.types"
import { IWritterF, MessageOptionType } from "../../../types/message.types"
import { TStatusIcon, TStatusText } from "../../../types/room.types"
import OptionMsgBuilder from "./OptionMsgBuilder"
import AudioBuilder from "./AudioBuilder"
import { escapeHTML, escapeWhiteSpace, renderer } from "../../../helper/escaper"
import CallMsgBuilder from "./CallMsgBuilder"
import { RikAIRoom } from "../../../helper/AccountRikAI"
import xhr from "../../../helper/xhr"
import { stopLiveLocation } from "../../../helper/locationShare"

const tickSvg = (double: boolean): string =>
  `<svg class="tick-svg${double ? " tick-double" : ""}" viewBox="0 0 ${double ? 22 : 15} 12" width="${double ? 20 : 14}" height="11" fill="none" aria-hidden="true">` +
  `<path d="M1.5 6.5 L5.5 10 L13 1.8" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>` +
  (double ? `<path d="M8.5 6.5 L12.5 10 L20 1.8" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>` : "") +
  `</svg>`
const statusIcon: TStatusIcon = {
  pending: '<i class="fa-regular fa-clock"></i>',
  sent: tickSvg(true),
  read: tickSvg(true),
  failed: '<i class="fa-solid fa-rotate-left"></i>'
}
const msgoptIndex: { [key in MessageOptionType]: number } = {
  profile: 1,
  copy: 2,
  download: 3,
  reply: 4,
  edit: 5,
  retry: 6,
  forward: 7,
  delete: 8,
  cancel: 9
}

function getOptOffsetToList(child: HTMLDivElement, parent: HTMLDivElement) {
  let offset = 0
  while (child && child !== parent) {
    offset += child.offsetTop
    if (child.offsetParent) child = child.offsetParent as HTMLDivElement
  }
  return offset
}

export default class MessageBuilder {
  private el: HTMLDivElement
  private field: HTMLDivElement
  private avatar: HTMLDivElement
  private img: HTMLImageElement
  private user: IUserF
  private s: IMessageF
  private sender: HTMLDivElement
  private timestamp: HTMLDivElement
  private reply?: HTMLDivElement
  private attach?: HTMLDivElement
  private textMessage: HTMLDivElement
  private textEdidted: HTMLSpanElement
  private sendStatus?: HTMLDivElement | null
  private optmenu: HTMLDivElement
  private reactionsEl?: HTMLDivElement
  private locationEl?: HTMLDivElement
  private locationTileKey?: string
  public room: Room
  private optLocked: boolean
  private isRetry: boolean
  public raw?: IWritterF
  private lastStatus?: TStatusText
  call?: CallMsgBuilder
  private index: number
  private isNewUser: boolean
  constructor(message: IMessageF, user: IUserF, room: Room, raw?: IWritterF, istemp?: boolean) {
    this.s = message
    this.user = user
    this.room = room
    this.optLocked = false
    this.isRetry = false
    this.index = room.field.list.entries.length
    if (raw) this.raw = raw
    this.run(istemp || false)
  }
  private createElement(): void {
    const messageBefore = this.room.field.list.getByIndex(this.index - 1)
    const userBefore = messageBefore?.user

    this.isNewUser = !userBefore || userBefore.id !== this.user.id

    this.el = kel("div", `card tail msg-${this.s.type || "text"}`)
    if (!this.isNewUser) {
      this.el.classList.add("follow")
      messageBefore?.html.classList.remove("tail")
    }
    this.field = kel("div", "field")
    if (this.user.id === db.me.id) {
      this.el.classList.add("me")
    }
    this.el.append(this.field)
    if (this.room.data.type === "group") {
      this.avatar = kel("div", "avatar")
      this.el.prepend(this.avatar)
    }
  }
  private renderUser(): void {
    if (this.isNewUser) {
      this.sender = kel("div", "chp sender")
      this.sender.innerText = this.user.displayname || this.user.username
      if (this.user.badges) setbadge(this.sender, this.user.badges)
      this.field.append(this.sender)
    }
    if (this.avatar && this.isNewUser) {
      this.img = new Image()
      this.img.loading = "lazy"
      this.img.decoding = "async"
      this.img.onerror = () => (this.img.src = "/assets/user.jpg?v=2")
      this.img.alt = this.user.username
      this.img.src = this.user.image ? `/file/user/${this.user.image}` : `/assets/user.jpg?v=2`
      this.avatar.append(this.img)
    }
  }
  private renderReply(): void {
    if (this.s.type === "deleted") return
    if (!this.s.reply) return
    const msgAPI = this.room.field.list.get(this.s.reply)
    if (!msgAPI) return
    const { user, message } = msgAPI.json
    const replysender = kel("div", "name")
    replysender.innerText = user.displayname || user.username
    const replymsg = kel("div", "msg", { e: transpileChat(message, null, true) })
    this.reply = kel("div", "chp embed", { e: [replysender, replymsg] })
    this.reply.onclick = () => {
      const msgHTML = msgAPI.html
      msgHTML.scrollIntoView({ behavior: "smooth" })
      msgAPI.highlight()
    }
    this.field.append(this.reply)
  }
  private attachImage(eattach: HTMLDivElement, url: string, isTemp: boolean): void {
    const parent = kel("div", "img")
    const img = new Image()
    img.loading = "lazy"
    img.decoding = "async"
    img.onerror = () => {
      img.remove()
      parent.remove()
      this.attachFile(eattach, url, isTemp)
    }
    img.onload = () => this.room.checkIfMediaReady()
    img.loading = "lazy"
    img.decoding = "async"
    img.src = isTemp ? url : `/file/media/${this.room.data.type}/${this.room.id}/${url}`
    img.alt = isTemp ? Date.now().toString(32) : url
    parent.append(img)
    eattach.append(parent)
  }
  private attachVideo(eattach: HTMLDivElement, url: string, isTemp: boolean): void {
    let firstReady = false
    const parent = kel("div", "img")
    const vid = kel("video")
    vid.onerror = () => {
      vid.remove()
      parent.remove()
      this.attachFile(eattach, url, isTemp)
    }
    vid.oncanplay = () => {
      if (!firstReady) {
        firstReady = true
        this.room.checkIfMediaReady()
      }
    }
    vid.controls = true
    vid.playsInline = true
    vid.preload = "metadata"
    vid.setAttribute("controlsList", "nodownload")
    vid.src = isTemp ? url : `/file/media/${this.room.data.type}/${this.room.id}/${url}`
    parent.prepend(vid)
    eattach.append(parent)
  }
  private attachAudio(eattach: HTMLDivElement, url: string, isTemp: boolean): void {
    let firstReady = false
    if (this.s.type !== "audio" && this.s.type !== "voice") {
      return this.attachFile(eattach, url, isTemp)
    }
    const audio = new Audio()
    audio.preload = "metadata"
    const voice = new AudioBuilder({ msg: this, audio }).setType(this.s.type).run()
    // Player langsung ditampilkan; cara lama menunggu canplay, sehingga
    // pesan suara terlihat kosong/gagal di jaringan lambat.
    eattach.prepend(voice.html)
    let failed = false
    audio.onerror = () => {
      if (failed) return
      failed = true
      audio.remove()
      voice.remove()
      this.attachFile(eattach, url, isTemp)
    }
    audio.onended = () => {
      void voice.stop()
    }
    audio.ontimeupdate = () => {
      voice.time = audio.currentTime
    }
    audio.oncanplay = () => {
      if (!firstReady) {
        firstReady = true
        this.room.checkIfMediaReady()
      }
    }
    audio.onloadedmetadata = () => {
      voice.text = audio.duration
      if (!firstReady) {
        firstReady = true
        this.room.checkIfMediaReady()
      }
    }
    audio.src = isTemp ? url : `/file/media/${this.room.data.type}/${this.room.id}/${url}`
    eattach.append(audio)
  }
  private attachFile(eattach: HTMLDivElement, url: string, isTemp: boolean): void {
    const efile = kel("span", "document", {
      a: { href: isTemp ? url : `/file/media/${this.room.data.type}/${this.room.id}/${url}` },
      e: isTemp ? Date.now().toString(32) : url
    })
    eattach.append(efile)
    this.room.checkIfMediaReady()
  }
  private renderAttach(isTemp: boolean): void {
    const validMedia = ["voice", "video", "image", "file", "audio"]
    if (!validMedia.find((ity) => ity === this.s.type)) return
    if (!this.s.source) return
    this.attach = kel("div", "chp attach")
    if (this.s.type === "image") {
      this.attachImage(this.attach, this.s.source, isTemp)
    } else if (this.s.type === "video") {
      this.attachVideo(this.attach, this.s.source, isTemp)
    } else if (this.s.type === "voice" || this.s.type === "audio") {
      this.attachAudio(this.attach, this.s.source, isTemp)
    } else {
      this.attachFile(this.attach, this.s.source, isTemp)
    }
    this.field.append(this.attach)
  }
  private renderLocation(): void {
    if (this.s.type !== "location" || !this.s.location) return
    const loc = this.s.location
    const live = Boolean(loc.liveUntil && !loc.liveStopped && loc.liveUntil > Date.now())
    const wasLive = Boolean(loc.liveUntil)
    const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${loc.lat},${loc.lng}`

    // Update di tempat bila kartu sudah ada: live location bergerak tanpa kedip.
    let card = this.locationEl
    if (!card || !card.querySelector(".location-map")) {
      card = kel("div", "location-card")
      const map = kel("a", "location-map", {
        a: { href: mapsUrl, target: "_blank", rel: "noopener noreferrer", "aria-label": "Buka lokasi di Maps" },
        e: `<span class="location-tiles"></span><span class="location-map-pin"><i class="fa-solid fa-location-dot"></i></span><span class="location-map-attr">© OpenStreetMap</span>`
      }) as HTMLAnchorElement
      const body = kel("div", "location-body")
      const head = kel("div", "location-head")
      const titles = kel("div", "location-titles")
      titles.append(kel("div", "location-title"), kel("div", "location-sub"))
      head.append(titles)
      const coords = kel("div", "location-coords")
      const actions = kel("div", "location-actions")
      const maps = kel("a", "location-btn primary", {
        a: { href: mapsUrl, target: "_blank", rel: "noopener noreferrer" },
        e: `<i class="fa-solid fa-map-location-dot"></i><span>Buka di Maps</span>`
      }) as HTMLAnchorElement
      actions.append(maps)
      body.append(head, coords, actions)
      card.append(map, body)
      this.locationEl = card
      this.locationTileKey = undefined
      const anchor = this.reactionsEl || this.field.querySelector(".time")
      if (anchor) this.field.insertBefore(card, anchor)
      else this.field.append(card)
    }

    card.classList.toggle("is-live", live)
    const mapEl = card.querySelector(".location-map") as HTMLAnchorElement
    mapEl.href = mapsUrl
    const title = card.querySelector(".location-title") as HTMLDivElement
    title.innerText = live ? "Lokasi langsung" : "Lokasi"
    const sub = card.querySelector(".location-sub") as HTMLDivElement
    if (live && loc.liveUntil) {
      const mins = Math.max(1, Math.round((loc.liveUntil - Date.now()) / 60000))
      sub.innerText = `Berlangsung • sisa ±${mins} menit`
    } else if (wasLive) sub.innerText = "Live location berakhir"
    else sub.innerText = "Lokasi yang dibagikan"
    const coords = card.querySelector(".location-coords") as HTMLDivElement
    coords.innerText = `${loc.lat.toFixed(5)}, ${loc.lng.toFixed(5)}${loc.acc ? ` • akurasi ±${Math.round(loc.acc)} m` : ""}`
    const mapsBtn = card.querySelector(".location-btn.primary") as HTMLAnchorElement
    mapsBtn.href = mapsUrl

    const actions = card.querySelector(".location-actions") as HTMLDivElement
    let stop = actions.querySelector(".location-btn.danger") as HTMLButtonElement | null
    if (live && this.user.id === db.me.id) {
      if (!stop) {
        stop = kel("button", "location-btn danger", { e: "Berhenti" }) as HTMLButtonElement
        stop.type = "button"
        stop.onclick = async (event) => {
          event.stopPropagation()
          ;(stop as HTMLButtonElement).disabled = true
          await stopLiveLocation(this.s.id)
          if (this.s.location) this.setLocation({ ...this.s.location, liveStopped: true })
        }
        actions.append(stop)
      }
    } else stop?.remove()

    // Pratinjau peta OpenStreetMap: 3x3 tile, pin tepat di titik lokasi.
    const zoom = 16
    const n = Math.pow(2, zoom)
    const latRad = (loc.lat * Math.PI) / 180
    const worldX = ((loc.lng + 180) / 360) * n * 256
    const worldY = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n * 256
    const centerTileX = Math.floor(worldX / 256)
    const centerTileY = Math.floor(worldY / 256)
    const tileKey = `${zoom}/${centerTileX}/${centerTileY}`
    const tilesEl = card.querySelector(".location-tiles") as HTMLSpanElement
    if (this.locationTileKey !== tileKey) {
      this.locationTileKey = tileKey
      tilesEl.innerHTML = ""
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const tx = ((centerTileX + dx) % n + n) % n
          const ty = centerTileY + dy
          if (ty < 0 || ty >= n) continue
          const img = kel("img", "location-tile", {
            a: {
              src: `https://tile.openstreetmap.org/${zoom}/${tx}/${ty}.png`,
              alt: "",
              loading: "lazy",
              referrerpolicy: "strict-origin-when-cross-origin"
            }
          }) as HTMLImageElement
          img.dataset.dx = String(dx)
          img.dataset.dy = String(dy)
          img.onerror = () => img.remove()
          tilesEl.append(img)
        }
      }
    }
    tilesEl.querySelectorAll<HTMLImageElement>(".location-tile").forEach((img) => {
      const dx = Number(img.dataset.dx || 0)
      const dy = Number(img.dataset.dy || 0)
      const left = (centerTileX + dx) * 256 - worldX
      const top = (centerTileY + dy) * 256 - worldY
      img.style.transform = `translate(${left}px, ${top}px)`
    })
  }
  setLocation(location: ILocationF): void {
    this.s.location = location
    this.renderLocation()
  }
  private renderCall(): void {
    if (this.s.type !== "call") return
    if (this.s.duration === undefined || this.s.duration === null) return
    this.call = new CallMsgBuilder({ user: this.user, duration: this.s.duration })
    this.field.append(this.call.html)
  }
  private renderText(): void {
    this.textMessage = kel("div", "msg")
    if (!this.s.text && this.s.type !== "deleted") {
      // Foto/video/call tanpa caption tidak perlu bubble teks kosong.
      this.textEdidted = kel("span", "edited")
      return
    }
    this.textEdidted = kel("span", "edited")
    const textParent = kel("div", "chp text", { e: [this.textMessage, this.textEdidted] })
    this.field.append(textParent)
    if (this.s.type === "deleted") {
      textParent.classList.add("del")
      this.textMessage.innerHTML = `<i class="fa-solid fa-ban"></i> ${this.user.id === db.me.id ? lang.CONTENT_YOU_DELETED : lang.CONTENT_DELETED}`
      return
    }
    if (this.s.edited) this.textEdidted.innerHTML = `(${lang.CONTENT_EDITED})`
    const stickerMatch = /^\[stiker(-gif)?\](.+)$/u.exec(this.s.text || "")
    if (stickerMatch) {
      this.el.classList.add("msg-sticker")
      this.textMessage.classList.add("sticker-big")
      if (stickerMatch[1]) this.textMessage.classList.add("sticker-anim")
      this.textMessage.innerText = stickerMatch[2]
      return
    }
    if (this.s.text) {
      if (this.user.id === RikAIRoom.id) {
        this.textMessage.innerHTML = marked.use({ renderer, gfm: true, breaks: true }).parse(escapeHTML(this.s.text)).toString()
      } else {
        this.textMessage.innerText = escapeWhiteSpace(this.s.text)
      }
    }
  }
  private renderReactions(): void {
    this.reactionsEl?.remove()
    const reactions = this.s.reactions || {}
    const entries = Object.entries(reactions).filter(([, users]) => users.length)
    if (!entries.length || this.s.type === "deleted" || this.s.type === "call") return
    this.reactionsEl = kel("div", "message-reactions")
    entries.forEach(([emoji, users]) => {
      const chip = kel("button", users.includes(db.me.id) ? "reaction-chip mine" : "reaction-chip", { e: `${emoji} ${users.length}` }) as HTMLButtonElement
      chip.onclick = (event) => { event.stopPropagation(); void this.react(emoji) }
      this.reactionsEl?.append(chip)
    })
    this.field.append(this.reactionsEl)
  }
  setReactions(reactions?: { [emoji: string]: string[] }): void {
    this.s.reactions = reactions || {}
    this.renderReactions()
  }
  async react(emoji: string): Promise<void> {
    const result = await xhr.post(`/x/room/react/${this.room.data.type}/${this.room.data.id}/${this.s.id}`, { emoji }).catch(() => null)
    if (result?.ok) this.setReactions(result.data?.chat?.reactions)
    else await modal.alert("Reaksi gagal dikirim. Coba lagi ya.")
  }
  openForwardPicker(): void {
    const targets = db.c.filter((chat) => chat.r.id !== this.room.data.id)
    const overlay = kel("div", "forward-overlay")
    const sheet = kel("div", "forward-sheet")
    const title = kel("div", "forward-title", { e: "Teruskan ke..." })
    sheet.append(title)
    if (!targets.length) sheet.append(kel("div", "forward-empty", { e: "Belum ada chat lain untuk tujuan teruskan." }))
    targets.forEach((chat) => {
      const item = kel("button", "forward-item") as HTMLButtonElement
      const img = new Image(); img.src = chat.r.image ? `/file/${chat.r.type === "group" ? "group" : "user"}/${chat.r.image}` : `/assets/${chat.r.type === "group" ? "group" : "user"}.jpg`; img.onerror = () => (img.src = "/assets/user.jpg?v=2")
      const name = kel("span", null, { e: escapeHTML(chat.r.long || chat.r.short) })
      item.append(img, name)
      item.onclick = async () => {
        item.disabled = true
        const result = await xhr.post(`/x/room/forward/${this.room.data.type}/${this.room.data.id}/${this.s.id}`, { target_type: chat.r.type, target_id: chat.r.id }).catch(() => null)
        overlay.remove()
        await modal.alert(result?.ok ? `Pesan diteruskan ke ${chat.r.long || chat.r.short}.` : "Pesan gagal diteruskan. Coba lagi ya.")
      }
      sheet.append(item)
    })
    const cancel = kel("button", "forward-cancel", { e: "Batal" }) as HTMLButtonElement
    cancel.onclick = () => overlay.remove()
    sheet.append(cancel); overlay.append(sheet)
    overlay.onclick = (event) => { if (event.target === overlay) overlay.remove() }
    document.body.append(overlay)
  }
  private renderTime(): void {
    const timeParent = kel("div", "chp time")
    this.timestamp = kel("div", "ts", { e: sdate.parseTime(this.s.timestamp) })
    timeParent.append(this.timestamp)
    if (this.user.id === db.me.id && this.s.type !== "call") {
      this.sendStatus = kel("div", "status")
      timeParent.append(this.sendStatus)
    }
    this.field.append(timeParent)
  }
  set deleted(isDeleted: boolean) {
    if (isDeleted) {
      this.s.type = "deleted"
      this.timestamp.parentElement?.remove()
      this.attach?.remove()
      this.locationEl?.remove()
      this.reply?.remove()
      this.textMessage.parentElement?.classList.add("del")
      this.textMessage.innerHTML = `<i class="fa-solid fa-ban"></i> ${this.user.id === db.me.id ? lang.CONTENT_YOU_DELETED : lang.CONTENT_DELETED}`
      this.textEdidted.remove()
    }
  }
  set edit(text: string) {
    this.s.text = text
    this.s.edited = Date.now()
    this.textMessage.innerText = escapeWhiteSpace(this.s.text)
    this.textEdidted.innerText = lang.CONTENT_EDITED
  }
  private init(isTemp: boolean): void {
    this.createElement()
    if (this.room.data.type === "group" && this.user.id !== db.me.id) this.renderUser()
    this.renderReply()
    this.renderAttach(isTemp)
    this.renderLocation()
    this.renderCall()
    if (this.s.forwarded && this.s.type !== "deleted") {
      const forwarded = kel("div", "forwarded-label", { e: `<i class="fa-solid fa-share"></i> Diteruskan` })
      this.field.append(forwarded)
    }
    this.renderText()
    this.renderReactions()
    this.renderTime()
    if (this.s.type === "deleted") this.deleted = true
    this.clickListener()
  }
  private fixElHeight(eoptmenu: HTMLDivElement): void {
    eoptmenu.style.top = `-${eoptmenu.clientHeight}px`
    const listViewTop = this.room.field.html.scrollTop
    const listViewBottom = listViewTop + this.room.field.html.clientHeight

    const cardTop = getOptOffsetToList(eoptmenu, this.room.field.html) - eoptmenu.clientHeight
    const cardBottom = cardTop + eoptmenu.scrollHeight

    const isVisible = cardBottom > listViewTop && cardTop < listViewBottom
    if (cardBottom < 1) {
      this.room.field.html.style.paddingTop = `${-1 * cardBottom + 20}px`
    }
    if (!isVisible) this.room.field.html.scrollTop = cardBottom - 10
  }
  private renderOptmenu(...args: MessageOptionType[]): void {
    if (this.room.opt) {
      if (this.room.opt === this.optmenu) return
      if (this.room.optRetrying) return
      this.isRetry = true
      this.room.optRetrying = this.optmenu
      setTimeout(() => this.renderOptmenu(...args), 200)
      return
    }
    if (!this.isRetry && this.room.optRetrying) return
    if (this.optLocked) return
    this.optmenu = kel("div", "optmenu")
    this.room.opt = this.optmenu
    delete this.room.optRetrying
    if (this.isRetry) {
      window.addEventListener("click", () => this.closeOptmenu(), { once: true })
      this.isRetry = false
    } else {
      window.addEventListener(
        "click",
        () => {
          window.addEventListener("click", () => this.closeOptmenu(), { once: true })
        },
        { once: true }
      )
    }
    const optConfig = { msg: this, room: this.room }
    if (args && args.length >= 1) {
      args = args.sort((a, b) => {
        if (msgoptIndex[a] > msgoptIndex[b]) return 1
        if (msgoptIndex[a] < msgoptIndex[b]) return -1
        return 0
      })
      args.forEach((k) => {
        const btnMenu = new OptionMsgBuilder({ ...optConfig, optype: k })
        this.optmenu.append(btnMenu.run())
      })
      this.el.prepend(this.optmenu)
      this.fixElHeight(this.optmenu)
      return
    }
    if (this.user.id !== db.me.id && this.user.id !== "-1") {
      this.optmenu.append(new OptionMsgBuilder({ ...optConfig, optype: "profile" }).run())
    }
    if (["image", "video", "audio", "file"].find((ity) => ity === this.s.type)) {
      this.optmenu.append(new OptionMsgBuilder({ ...optConfig, optype: "download" }).run())
    }
    if (this.s.text && this.s.text.length >= 1 && this.s.type !== "deleted") {
      this.optmenu.append(new OptionMsgBuilder({ ...optConfig, optype: "copy" }).run())
    }
    if (this.s.type === "deleted" || this.s.type === "call") {
      if (this.user.id === db.me.id || this.user.id === "-1") {
        this.closeOptmenu()
        return
      }
      this.el.prepend(this.optmenu)
      this.fixElHeight(this.optmenu)
      return
    }
    const reactionRow = kel("div", "reaction-row")
    ;["❤️", "😂", "😮", "😢", "👍", "🙏"].forEach((emoji) => {
      const btn = kel("button", "reaction-pick", { e: emoji }) as HTMLButtonElement
      btn.onclick = (event) => { event.stopPropagation(); void this.react(emoji); void this.closeOptmenu() }
      reactionRow.append(btn)
    })
    this.optmenu.append(reactionRow)
    this.optmenu.append(new OptionMsgBuilder({ ...optConfig, optype: "reply" }).run())
    this.optmenu.append(new OptionMsgBuilder({ ...optConfig, optype: "forward" }).run())
    if (this.s.type !== "voice" && this.s.type !== "location" && this.user.id === db.me.id) {
      this.optmenu.append(new OptionMsgBuilder({ ...optConfig, optype: "edit" }).run())
    }

    if (this.user.id === db.me.id) {
      this.optmenu.append(new OptionMsgBuilder({ ...optConfig, optype: "delete" }).run())
    }

    this.el.prepend(this.optmenu)
    this.fixElHeight(this.optmenu)
  }
  async closeOptmenu(): Promise<void> {
    this.optLocked = true
    if (this.optmenu && this.el.contains(this.optmenu)) {
      this.optmenu.classList.add("out")
      await modal.waittime(200)
      this.el.removeChild(this.optmenu)
      this.el.removeAttribute("style")
      this.room.field.html.removeAttribute("style")
    }
    this.optLocked = false
    delete this.room.opt
  }
  clickListener(...args: MessageOptionType[]): void {
    let startX = 0; let startY = 0; let swiping = false
    this.el.ontouchstart = (e) => { const t = e.touches[0]; startX = t.clientX; startY = t.clientY; swiping = false }
    this.el.ontouchmove = (e) => {
      const t = e.touches[0]; const dx = t.clientX - startX; const dy = t.clientY - startY
      if (dx > 12 && Math.abs(dx) > Math.abs(dy) * 1.4 && this.s.type !== "deleted" && this.s.type !== "call") {
        swiping = true; this.field.style.transform = `translateX(${Math.min(dx, 72)}px)`; this.field.style.transition = "none"
      }
    }
    this.el.ontouchend = (e) => {
      const dx = e.changedTouches[0].clientX - startX
      this.field.style.transition = "transform .18s ease"; this.field.style.transform = ""
      if (swiping && dx > 55) this.room.form.setReply(this.s.id)
      swiping = false
    }
    this.el.onclick = (e) => {
      if (this.room.data.id === RikAIRoom.id) return
      const { target } = e
      if (target instanceof Node) {
        if (this.optmenu?.contains(target)) return
        if ((this.s.type === "video" || this.s.type === "voice" || this.s.type === "audio") && this.attach?.contains(target)) return
        if (this.reply?.contains(target)) return
        if (this.locationEl?.contains(target) && (target as HTMLElement).closest("a,button")) return
        if (this.lastStatus === "pending") return
      }
      if (this.optmenu && this.el.contains(this.optmenu)) return
      this.renderOptmenu(...args)
    }
  }
  getUser(): IUserF {
    return this.user
  }
  get id(): string {
    return this.s.id
  }
  set id(message_id: string) {
    this.s.id = message_id
  }
  get currentStatus(): TStatusText | undefined {
    return this.lastStatus
  }
  setStatus(statusText: TStatusText): void {
    if (!this.sendStatus) return
    // "read" tidak boleh turun lagi ke sent/pending oleh event yang telat.
    if (this.lastStatus === "read" && statusText !== "read") return
    this.lastStatus = statusText
    this.sendStatus.className = `status status-${statusText}`
    if (statusText === "failed") {
      this.clickListener("retry", "cancel")
      this.sendStatus.innerHTML = this.room.data.id === RikAIRoom.id ? "" : `${statusIcon[statusText]}`
      this.sendStatus.classList.add("btn")
      this.el.classList.add("error")
      this.timestamp.innerHTML = lang.FAILED_RETRY || lang.FAILED
    } else {
      if (statusText === "pending") this.timestamp.innerHTML = sdate.parseTime(this.s.timestamp)
      this.sendStatus.innerHTML = statusIcon[statusText]
      this.sendStatus.classList.remove("btn")
      this.el.classList.remove("error")
    }
  }
  setTimeStamp(ts: number): void {
    this.timestamp.innerHTML = sdate.parseTime(ts)
  }
  setText(txt: string): void {
    this.s.text = txt
    if (this.user.id === RikAIRoom.id) {
      this.textMessage.innerHTML = marked.use({ renderer, gfm: true, breaks: true }).parse(escapeHTML(this.s.text)).toString()
    } else {
      this.textMessage.innerText = escapeWhiteSpace(this.s.text)
    }
  }
  setEdited(ts?: number): void {
    this.s.edited = ts
    if (ts) this.textEdidted.innerHTML = `(${lang.CONTENT_EDITED})`
  }
  get html(): HTMLDivElement {
    return this.el
  }
  get json() {
    return { message: this.s, user: this.user }
  }
  async highlight(): Promise<void> {
    if (this.el.classList.contains("highlight")) return
    this.el.classList.add("highlight")
    await modal.waittime(5000, 5)
    this.el.classList.remove("highlight")
  }
  async copyText(): Promise<boolean> {
    if (!this.s.text || this.s.text.length < 1) return false
    // textHighlight(this.textMessage)
    const isCopied = await copyToClipboard(this.s.text)
    if (isCopied) notip({ a: `${lang.NP_COPIED}:`, b: this.s.text, ic: "clipboard-check", c: "1" })
    return isCopied
  }
  async saveAs(): Promise<void> {
    if (!this.s.source) return
    const isSent = !this.lastStatus || this.lastStatus === "sent" || this.lastStatus === "read"
    const a = kel("a")
    a.href = isSent ? `/file/media/${this.room.data.type}/${this.room.id}/${this.s.source}` : this.s.source
    a.download = isSent ? this.s.source : Date.now().toString(36)
    document.body.append(a)
    a.click()

    await modal.waittime(2000)
    document.body.removeChild(a)
    a.remove()
  }
  update(s: IMessageF): this {
    this.s = s
    if (!this.attach) return this
    if (!this.s.source) return this
    if (this.s.type !== "file") return this
    while (this.attach.lastChild) this.attach.lastChild.remove()
    this.attachFile(this.attach, this.s.source, false)
    return this
  }
  private run(isTemp?: boolean): this {
    this.init(isTemp || false)
    return this
  }
}
