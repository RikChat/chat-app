import { kel } from "../../../helper/kel"
import sdate from "../../../helper/sdate"
import MessageBuilder from "./MessageBuilder"

type AudioType = "audio" | "voice"

export default class AudioBuilder {
  public isLocked: boolean
  private el: HTMLDivElement
  private control: HTMLDivElement
  private controlIcon: HTMLElement
  private range: HTMLInputElement
  private durrtext: HTMLSpanElement
  private msg: MessageBuilder
  private audio: HTMLAudioElement
  private type: AudioType
  private seeking: boolean
  private durationFixed: boolean

  constructor(s: { msg: MessageBuilder; audio: HTMLAudioElement }) {
    this.isLocked = false
    this.msg = s.msg
    this.audio = s.audio
    this.type = "audio"
    this.seeking = false
    this.durationFixed = false
  }

  createElement(): void {
    const typeIcon = kel("i", "fa-solid fa-fw fa-" + (this.type === "voice" ? "microphone" : "music"))
    const iconParent = kel("div", "icon-type", { e: typeIcon })
    this.controlIcon = kel("i", "fa-solid fa-play")
    this.control = kel("div", "btn", {
      e: this.controlIcon,
      a: { role: "button", "aria-label": "Putar pesan suara" }
    })
    const controlParent = kel("div", "control", { e: this.control })
    this.range = kel("input", "inp-range", {
      a: {
        type: "range",
        name: `range_${this.msg.id}_${this.msg.json.user.id}`,
        id: `range_${this.msg.id}_${this.msg.json.user.id}`,
        min: "0",
        max: "1000",
        value: "0",
        "aria-label": "Posisi pesan suara"
      }
    })
    const rangeParent = kel("div", "range", { e: this.range })
    this.durrtext = kel("p", null, { e: "0:00" })
    const durrParent = kel("div", "duration", { e: this.durrtext })
    this.el = kel("div", "voice", { e: [iconParent, controlParent, rangeParent, durrParent] })
  }

  setType(audioType: AudioType): this {
    this.type = audioType
    return this
  }

  private syncIcon(): void {
    const playing = !this.audio.paused && !this.audio.ended
    this.control.classList.toggle("playing", playing)
    this.controlIcon.className = "fa-solid fa-" + (playing ? "pause" : "play")
    this.control.setAttribute("aria-label", playing ? "Jeda pesan suara" : "Putar pesan suara")
  }

  async play(): Promise<void> {
    if (this.isLocked) return
    // Hanya satu pesan suara yang boleh berbunyi pada satu waktu.
    document.querySelectorAll("audio").forEach((other) => {
      if (other !== this.audio && !other.paused) other.pause()
    })
    try {
      await this.audio.play()
    } catch (err) {
      console.warn("Pesan suara gagal diputar", err)
    }
    this.syncIcon()
  }

  pause(): void {
    this.audio.pause()
    this.syncIcon()
  }

  btnListener(): void {
    this.control.onclick = () => {
      if (this.audio.paused || this.audio.ended) void this.play()
      else this.pause()
    }
    this.audio.addEventListener("play", () => this.syncIcon())
    this.audio.addEventListener("pause", () => this.syncIcon())
    this.audio.addEventListener("ended", () => this.syncIcon())
    this.audio.addEventListener("loadedmetadata", () => this.fixDuration())
    this.audio.addEventListener("durationchange", () => {
      if (Number.isFinite(this.audio.duration) && this.audio.duration > 0) {
        this.text = this.audio.duration
      }
    })

    const seek = () => {
      if (!Number.isFinite(this.audio.duration) || this.audio.duration <= 0) return
      this.audio.currentTime = (Number(this.range.value) / 1000) * this.audio.duration
      this.time = this.audio.currentTime
    }
    this.range.addEventListener("pointerdown", () => {
      this.seeking = true
    })
    this.range.addEventListener("input", seek)
    this.range.addEventListener("change", () => {
      seek()
      this.seeking = false
    })
    this.range.addEventListener("pointerup", () => {
      this.seeking = false
    })
  }

  // Rekaman WebM dari sebagian browser melaporkan duration=Infinity.
  // Seek jauh sekali memaksa browser menghitung durasi sebenarnya.
  private fixDuration(): void {
    if (this.durationFixed) return
    if (this.audio.duration === Infinity) {
      this.durationFixed = true
      const restore = () => {
        this.audio.removeEventListener("timeupdate", restore)
        if (Number.isFinite(this.audio.duration)) this.text = this.audio.duration
        try {
          this.audio.currentTime = 0
        } catch {
          // abaikan
        }
      }
      this.audio.addEventListener("timeupdate", restore)
      try {
        this.audio.currentTime = 1e101
      } catch {
        this.audio.removeEventListener("timeupdate", restore)
      }
    } else if (Number.isFinite(this.audio.duration) && this.audio.duration > 0) {
      this.text = this.audio.duration
    }
  }

  async stop(): Promise<void> {
    this.pause()
    try {
      this.audio.currentTime = 0
    } catch {
      // abaikan
    }
    if (this.range) this.range.value = "0"
    this.syncIcon()
  }

  set text(currentTime: number) {
    if (Number.isFinite(currentTime) && currentTime >= 0 && this.durrtext) {
      this.durrtext.textContent = sdate.durrNumber(Math.floor(currentTime * 1000))
    }
  }

  set time(currentTime: number) {
    if (!this.durrtext || !this.range) return
    if (currentTime > 0) this.durrtext.textContent = sdate.durrNumber(Math.floor(currentTime * 1000))
    if (!this.seeking && Number.isFinite(this.audio.duration) && this.audio.duration > 0) {
      this.range.value = Math.round((currentTime / this.audio.duration) * 1000).toString()
    }
  }

  get html(): HTMLDivElement {
    return this.el
  }

  remove(): void {
    this.pause()
    this.el?.remove()
  }

  run(): this {
    this.createElement()
    this.btnListener()
    this.syncIcon()
    return this
  }
}
