import { kel } from "../../../helper/kel"
import { lang } from "../../../helper/lang"
import modal from "../../../helper/modal"
import db from "../../../manager/db"
import Room from "../../content/Room"
import ReplyBuilder from "../../props/room/ReplyBuilder"
import AttachmentBuilder from "../../props/room/AttachmentBuilder"
import EditBuilder from "../../props/room/EditBuilder"
import MessageWritter from "../../props/room/MessageWritter"
import { RikAIRoom } from "../../../helper/AccountRikAI"
import socketClient from "../../../manager/socketClient"
import { getCurrentLocation, startLiveLocation } from "../../../helper/locationShare"
import { escapeHTML } from "../../../helper/escaper"

export default class RoomForm {
  readonly role: string
  public isLocked: boolean
  public room: Room
  private bottom: HTMLDivElement
  private el: HTMLDivElement
  // private btnEmoji: HTMLDivElement
  private btnAttach: HTMLDivElement
  private btnImage: HTMLDivElement
  private btnVoice: HTMLDivElement
  private textarea: HTMLTextAreaElement
  private canSend: boolean
  private downed: Set<string>
  public reply: ReplyBuilder | null
  public edit: EditBuilder | null
  public attachment: AttachmentBuilder | null
  constructor({ room }) {
    this.role = "roomform"
    this.isLocked = false
    this.room = room
    this.canSend = false
    this.downed = new Set()
  }
  private createElement(): void {
    this.textarea = kel("textarea")
    this.textarea.name = "content-input"
    this.textarea.id = "content-input" + this.room.data.id + Date.now().toString(36)
    this.textarea.maxLength = 500
    this.textarea.placeholder = lang.TYPE_HERE
    this.textarea.rows = 1
    const etextbox = kel("div", "textbox", { e: this.textarea })
    this.btnAttach = kel("div", "btn btn-attach", { e: `<i class="fa-solid fa-paperclip"></i>` })
    const btnSticker = kel("div", "btn btn-sticker", { e: `<i class="fa-regular fa-face-smile"></i>`, a: { role: "button", "aria-label": "Stiker" } })
    btnSticker.onclick = () => this.toggleStickers()
    this.btnImage = kel("div", "btn btn-image", { e: `<i class="fa-solid fa-camera-retro"></i>` })
    const btnLocation = kel("div", "btn btn-location", { e: `<i class="fa-solid fa-location-dot"></i>`, a: { role: "button", "aria-label": "Bagikan lokasi" } })
    btnLocation.onclick = () => this.openShareLocation()
    const eactions = kel("div", "actions", { e: [btnSticker, this.btnAttach, this.btnImage, btnLocation] })
    const einput = kel("div", "input", { e: [/*eemoji,*/ etextbox] })
    if (this.room.data.id !== RikAIRoom.id) einput.append(eactions)
    this.btnVoice = kel("div", "btn btn-voice", { e: `<i class="fa-solid fa-${this.room.data.id === RikAIRoom.id ? "paper-plane-top" : "microphone"}"></i>` })
    const evoice = kel("div", "voice", { e: this.btnVoice })
    this.el = kel("div", "field", { e: [einput, evoice] })
  }
  private btnListener(): void {
    let lastTypingSent = 0
    this.textarea.oninput = () => {
      this.growArea()
      const now = Date.now()
      if (this.textarea.value.trim() && now - lastTypingSent > 2500 && this.room.data.id !== RikAIRoom.id) {
        lastTypingSent = now
        socketClient.send({ type: "typing", roomtype: this.room.data.type, roomid: this.room.data.id })
      }
    }
    this.textarea.onkeydown = (e) => this.keyDown(e)
    this.textarea.onkeyup = (e) => this.keyUp(e)
    this.btnImage.onclick = () => this.findFile(true)
    this.btnAttach.onclick = () => this.findFile()
    this.btnVoice.onclick = () => {
      if (this.canSend) {
        this.sendMessage()
        this.textarea.focus()
        return
      }
      if (this.room.data.id === RikAIRoom.id) return
      this.clearForm()
      this.room.recorder.run(this.bottom)
    }
  }
  private keyDown(e: KeyboardEvent): void {
    const key = e.key.toLowerCase()
    if (key === "shift") this.downed.add(key)
    if (key === "enter" && this.downed.has("shift") && this.canSend) {
      e.preventDefault()
      this.sendMessage()
    }
  }
  private keyUp(e: KeyboardEvent): void {
    const key = e.key.toLowerCase()
    if (key === "shift" && this.downed.has(key)) this.downed.delete(key)
  }
  private sendAIMessage(): void {
    const text = this.textarea.value.toString()
    if (!text || text.length < 1) return
    if (this.isLocked) return
    if (!this.canSend) return
    const writter = new MessageWritter().setUserId(db.me.id).setText(text).setTimeStamp()
    this.room.sendWritter(writter.toJSON())
    this.clearForm()
  }
  private sendMessage(): void {
    if (this.room.id === RikAIRoom.id) return this.sendAIMessage()
    const text = this.textarea.value.toString()

    if (this.isLocked) return
    if (!this.canSend) return

    const writter = new MessageWritter().setUserId(db.me.id).setText(text).setTimeStamp()

    if (this.reply) writter.setReply(this.reply.id)

    if (this.attachment && this.attachment.src) {
      writter.addFile({ name: this.attachment.name, src: this.attachment.src })
    }

    if (this.edit) writter.setEdit(this.edit.id)

    if (!writter.isValid) return

    this.room.sendWritter(writter.toJSON())
    this.clearForm()
  }
  private stickerPanel: HTMLDivElement | null = null
  private toggleStickers(): void {
    if (this.stickerPanel) {
      this.stickerPanel.remove()
      this.stickerPanel = null
      this.growArea()
      return
    }
    const packs: { name: string; items: string[] }[] = [
      { name: "Stiker", items: ["😂","🤣","😍","🥰","😘","😎","🤩","🥳","😭","🥺","😱","🤔","🙄","😴","🤤","😇","🤗","🫡","👍","👏","🙏","💪","🔥","❤️","💔","💯","🎉","🎂","🌹","🐱","🐶","🐼","🦁","🐸","🍔","🍕","☕","⚽","🎮","🚀"] },
      { name: "GIF Bergerak", items: ["🎉","🔥","❤️","😂","👏","💃","🕺","🐱","🚀","⭐","🎈","🍿","⚡","🌈","🎵","💖","🤣","😍","🥳","😎","🤩","🥰","😘","🙏","💪","👍","🎂","🌹","🐶","🐼","🦁","🐸","🍔","🍕","☕","⚽","🎮","💯","✨","💫","🌟","🎁","🏆","👑","💎","🦋","🐢","🐙","🍩","🍦","🎸","🎤","📱","💻","🏍️","✈️","🌙","☀️","❄️","💧","🍀","🌸"] }
    ]
    const panel = kel("div", "sticker-panel")
    const tabs = kel("div", "sticker-tabs")
    const grid = kel("div", "sticker-grid")
    const renderGrid = (packIndex: number): void => {
      grid.innerHTML = ""
      packs[packIndex].items.forEach((emoji) => {
        const btn = kel("button", "sticker-item" + (packIndex === 1 ? " sticker-anim" : ""), { e: emoji }) as HTMLButtonElement
        btn.type = "button"
        btn.onclick = () => {
          const writter = new MessageWritter().setUserId(db.me.id).setText(`[stiker${packIndex === 1 ? "-gif" : ""}]${emoji}`).setTimeStamp()
          this.room.sendWritter(writter.toJSON())
          this.toggleStickers()
        }
        grid.append(btn)
      })
      tabs.querySelectorAll(".sticker-tab").forEach((tab, i) => tab.classList.toggle("on", i === packIndex))
    }
    packs.forEach((pack, i) => {
      const tab = kel("button", "sticker-tab", { e: pack.name }) as HTMLButtonElement
      tab.type = "button"
      tab.onclick = () => renderGrid(i)
      tabs.append(tab)
    })
    panel.append(tabs, grid)
    this.bottom.prepend(panel)
    this.stickerPanel = panel
    renderGrid(0)
    this.growArea()
  }
  private openShareLocation(): void {
    if (this.room.data.id === RikAIRoom.id) return
    const overlay = kel("div", "forward-overlay shareloc-overlay")
    const sheet = kel("div", "forward-sheet shareloc-sheet")
    sheet.append(kel("div", "forward-title", { e: "Bagikan lokasi" }))
    sheet.append(
      kel("p", "shareloc-note", {
        e: "Lokasi hanya dikirim saat kamu menekan pilihan di bawah. Live location berhenti otomatis sesuai durasi atau saat kamu menekan Berhenti."
      })
    )
    const options: { label: string; desc: string; icon: string; liveMs: number }[] = [
      { label: "Kirim lokasi saat ini", desc: "Satu titik lokasi, sekali kirim", icon: "fa-location-dot", liveMs: 0 },
      { label: "Lokasi langsung 15 menit", desc: "Posisi diperbarui berkala selama 15 menit", icon: "fa-tower-broadcast", liveMs: 15 * 60 * 1000 },
      { label: "Lokasi langsung 1 jam", desc: "Posisi diperbarui berkala selama 1 jam", icon: "fa-clock", liveMs: 60 * 60 * 1000 }
    ]
    options.forEach((opt) => {
      const item = kel("button", "shareloc-item") as HTMLButtonElement
      item.type = "button"
      item.innerHTML = `<span class="shareloc-ic"><i class="fa-solid ${opt.icon}"></i></span><span class="shareloc-text"><b>${escapeHTML(opt.label)}</b><small>${escapeHTML(opt.desc)}</small></span>`
      item.onclick = async () => {
        item.disabled = true
        item.querySelector("b")!.textContent = "Mengambil lokasi..."
        try {
          const loc = await getCurrentLocation()
          if (opt.liveMs) loc.liveUntil = Date.now() + opt.liveMs
          overlay.remove()
          const writter = new MessageWritter().setUserId(db.me.id).addLocation(loc).setTimeStamp()
          if (this.reply) writter.setReply(this.reply.id)
          this.closeReply()
          const message = await this.room.sendWritter(writter.toJSON())
          if (opt.liveMs && message && loc.liveUntil) {
            startLiveLocation(
              { roomtype: this.room.data.type, roomid: this.room.data.id, messageId: message.id, liveUntil: loc.liveUntil },
              () => message.id
            )
          }
        } catch (err) {
          overlay.remove()
          await modal.alert(err instanceof Error ? err.message : "Lokasi tidak bisa diambil. Coba lagi ya.")
        }
      }
      sheet.append(item)
    })
    const cancel = kel("button", "forward-cancel", { e: "Batal" }) as HTMLButtonElement
    cancel.onclick = () => overlay.remove()
    sheet.append(cancel)
    overlay.append(sheet)
    overlay.onclick = (event) => {
      if (event.target === overlay) overlay.remove()
    }
    document.body.append(overlay)
  }
  private clearForm() {
    this.closeAttachment()
    this.closeReply()
    this.closeEdit()
    this.textarea.value = ""
    this.growArea()
  }
  private findFile(imageOnly?: boolean): void {
    const inp = document.createElement("input")
    inp.type = "file"
    if (imageOnly) inp.accept = "image/*,video/*,video/x-matroska"
    inp.onchange = async () => {
      this.closeEdit()
      if (!inp.files || !inp.files[0]) return
      this.setAttachment(inp.files[0])
      inp.remove()
    }
    inp.click()
  }
  private setAttachment(file: File): void {
    if (this.edit) this.closeEdit()
    if (this.attachment) this.closeAttachment()
    this.attachment = new AttachmentBuilder({ file: file, form: this })
    this.attachment.run()
    this.bottom.prepend(this.attachment.html)
    if (this.reply) this.bottom.prepend(this.reply.html)
    this.growArea()
    this.autofocus()
  }
  closeAttachment(): void {
    if (!this.attachment) return
    this.attachment.close()
    this.growArea()
  }
  setReply(msgid: string): void {
    if (this.edit) this.closeEdit()
    if (this.reply) this.closeReply()
    this.reply = new ReplyBuilder({ id: msgid, form: this })
    this.reply.run()
    this.bottom.prepend(this.reply.html)
    this.growArea()
    this.autofocus()
  }
  closeReply(): void {
    if (!this.reply) return
    this.reply.close()
    this.growArea()
  }
  setEdit(msgid: string): void {
    if (this.reply) this.closeReply()
    if (this.attachment) this.closeAttachment()
    if (this.edit) this.closeEdit()
    this.edit = new EditBuilder({ id: msgid, form: this })
    this.edit.run()
    this.bottom.prepend(this.edit.html)
    this.growArea()
    this.autofocus()
  }
  closeEdit(): void {
    if (!this.edit) return
    this.edit.close()
    this.textarea.value = ""
    this.growArea()
  }
  setText(msg: string): void {
    this.textarea.value = msg
    this.textarea.select()
  }
  private growQueued = false
  growArea(): void {
    // Ketikan cepat: gabung pengukuran layout ke satu frame animasi,
    // bukan membaca clientHeight/scrollHeight pada tiap ketukan.
    if (this.growQueued) return
    this.growQueued = true
    requestAnimationFrame(() => {
      this.growQueued = false
      this.growAreaNow()
    })
  }
  private growAreaNow(): void {
    if (!this.canSend && (this.textarea.value.trim().length > 0 || this.attachment?.src)) {
      this.canSend = true
      this.btnVoice.innerHTML = `<i class="fa-solid fa-paper-plane-top"></i>`
    } else if (this.canSend && this.textarea.value.trim().length < 1 && !this.attachment?.src) {
      this.canSend = false
      this.btnVoice.innerHTML = `<i class="fa-solid fa-${this.room.data.id === RikAIRoom.id ? "paper-plane-top" : "microphone"}"></i>`
    }
    // const eattach: HTMLDivElement | null = this.bottom.querySelector(".attach")
    const attachHeight: number = this.attachment?.html.clientHeight || 0
    const replyHeight: number = this.reply?.html.clientHeight || 0
    const editHeight: number = this.edit?.html.clientHeight || 0
    const mediaHeight: number = attachHeight + replyHeight + editHeight + (this.stickerPanel?.clientHeight || 0)

    // Kotak teks mengikuti panjang isi sampai 6 baris. Lewat dari itu
    // teks bisa digulir di dalam kotak, bukan keluar/terpotong bubble.
    this.textarea.style.height = "auto"
    const maxTextareaHeight = 132
    const scrollHeight = this.textarea.scrollHeight
    const textareaHeight = Math.min(Math.max(scrollHeight, 24), maxTextareaHeight)
    this.textarea.style.height = `${textareaHeight}px`
    this.textarea.style.overflowY = scrollHeight > maxTextareaHeight ? "auto" : "hidden"
    this.el.querySelector(".input")?.classList.toggle("multiline", textareaHeight > 34)
    const currHeight: number = textareaHeight + mediaHeight + 22
    this.room.resizeMiddle(currHeight)
  }
  private autofocus(): void {
    this.textarea.focus()
  }
  private async focus(): Promise<void> {
    this.textarea.readOnly = true
    await modal.waittime(20)
    this.textarea.focus()
    this.textarea.readOnly = false
  }
  private async firstFocus() {
    await modal.waittime(580)
    this.focus()
  }
  close(): void {
    if (this.el) this.bottom.removeChild(this.el)
  }
  open() {
    this.bottom.appendChild(this.el)
  }
  run(bottom: HTMLDivElement): void {
    this.bottom = bottom
    this.createElement()
    this.bottom.append(this.el)
    this.btnListener()
    this.growArea()
    this.firstFocus()
  }
}
