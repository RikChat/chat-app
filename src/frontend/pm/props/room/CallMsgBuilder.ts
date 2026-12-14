import { kel } from "../../../helper/kel"
import { lang } from "../../../helper/lang"
import db from "../../../manager/db"
import { CallTypeF, IUserF } from "../../../types/db.types"

// Ikon telepon SVG inline: glyph lama (phone-arrow-*) hanya ada di
// Font Awesome Pro, sehingga tampil sebagai kotak rusak di bundle Free.
function phoneSvg(type: CallTypeF): string {
  const badge =
    type === "outgoing"
      ? '<path d="M15.5 3.5h5v5M20.5 3.5 14 10" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>'
      : type === "incoming"
        ? '<path d="M20.5 3.5h-5v5M15.5 3.5 22 10" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none" transform="translate(-1.5 0)"/>'
        : type === "missed" || type === "rejected"
          ? '<path d="M15 4l6 6M21 4l-6 6" stroke="currentColor" stroke-width="2" stroke-linecap="round" fill="none"/>'
          : ""
  return (
    '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true">' +
    '<path d="M6.62 10.79c1.44 2.83 3.76 5.14 6.59 6.59l2.2-2.2c.27-.27.67-.36 1.02-.24 1.12.37 2.33.57 3.57.57.55 0 1 .45 1 1V20c0 .55-.45 1-1 1-9.39 0-17-7.61-17-17 0-.55.45-1 1-1h3.5c.55 0 1 .45 1 1 0 1.25.2 2.45.57 3.57.11.35.03.74-.25 1.02l-2.2 2.2z"/>' +
    badge +
    "</svg>"
  )
}

function formatDuration(ms: number): string {
  const totalSeconds = Math.max(1, Math.round(ms / 1000))
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  if (hours > 0) return `${hours} jam ${minutes} menit`
  if (minutes > 0) return seconds > 0 ? `${minutes} menit ${seconds} detik` : `${minutes} menit`
  return `${seconds} detik`
}

export default class CallMsgBuilder {
  private el: HTMLDivElement
  private user: IUserF
  private duration: number
  private type: CallTypeF
  private vcicon: HTMLDivElement
  private vctitle: HTMLParagraphElement
  private vctext: HTMLParagraphElement
  constructor(s: { user: IUserF; duration: number }) {
    this.user = s.user
    this.duration = s.duration
    this.type = "now"
    this.run()
  }
  createElement(): void {
    this.vcicon = kel("div", "vc-icon")
    this.vctitle = kel("p", "vc-title")
    this.vctext = kel("p", "vc-subtitle")
    const msg = kel("div", "vc-message", { e: [this.vctitle, this.vctext] })
    this.el = kel("div", "chp vc", { e: [this.vcicon, msg] })
  }
  setType(): this {
    const oldtype = this.type
    if (this.duration === -2) {
      this.type = "now"
    } else if (this.duration === -1) {
      this.type = "rejected"
    } else if (this.duration === 0) {
      this.type = "missed"
    } else if (this.duration >= 1) {
      this.type = db.me.id === this.user.id ? "outgoing" : "incoming"
    }
    this.el.classList.remove("ct-" + oldtype)
    this.el.classList.add("ct-" + this.type)
    this.vcicon.innerHTML = phoneSvg(this.type)
    this.vctitle.innerText = lang.CALL_TITLE || "Panggilan suara"
    if (this.type === "missed") {
      const isMe = db.me.id === this.user.id
      this.vctext.innerText = lang[isMe ? "CALL_MISSED_1" : "CALL_MISSED_2"]
    } else if (this.type === "rejected") {
      this.vctext.innerText = lang.CALL_REJECTED
    } else if (this.type === "incoming" || this.type === "outgoing") {
      const label = this.type === "outgoing" ? lang.CALL_OUTGOING || "Panggilan keluar" : lang.CALL_INCOMING || "Panggilan masuk"
      this.vctext.innerText = `${label} • ${formatDuration(this.duration)}`
    } else {
      this.vctext.innerText = lang.CALL_NOW
    }
    return this
  }
  update(duration: number): this {
    this.duration = duration
    this.setType()
    return this
  }
  init(): void {
    this.createElement()
    this.setType()
  }
  get html(): HTMLDivElement {
    return this.el
  }
  run(): this {
    this.init()
    return this
  }
}
