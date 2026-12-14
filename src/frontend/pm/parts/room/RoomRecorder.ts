import { kel } from "../../../helper/kel"
import { lang } from "../../../helper/lang"
import modal from "../../../helper/modal"
import sdate from "../../../helper/sdate"
import db from "../../../manager/db"
import getVoiceRecorder from "../../../manager/voiceRecorder"
import MessageWritter from "../../props/room/MessageWritter"
import Room from "../../content/Room"

const MAX_RECORD_MS = 2 * 60 * 1000
const MIN_RECORD_MS = 400

export default class RoomRecorder {
  readonly role: string
  public isLocked: boolean
  public room: Room
  private bottom: HTMLDivElement
  private statusText: HTMLDivElement
  private voices: HTMLDivElement
  private spinning: HTMLDivElement
  private btnSend: HTMLDivElement
  private btnCancel: HTMLDivElement
  private timestamp: HTMLDivElement
  private el: HTMLDivElement
  private recordInterval: ReturnType<typeof setInterval> | null
  private startTime: number
  private mediaStream: MediaStream | null
  private mediaRecorder: MediaRecorder | null
  private mimeType: string
  private extension: string
  private canSend: boolean
  private chunks: Blob[]
  private sendIcon: HTMLElement
  private closed: boolean

  constructor({ room }) {
    this.role = "roomrecorder"
    this.isLocked = false
    this.room = room
    this.recordInterval = null
    this.startTime = 0
    this.mediaStream = null
    this.mediaRecorder = null
    this.mimeType = "audio/webm"
    this.extension = "webm"
    this.chunks = []
    this.canSend = false
    this.closed = true
  }

  private createElement(): void {
    this.statusText = kel("div", "record-status", { e: lang.REC_ST_RECORDING })
    this.timestamp = kel("div", "timestamp", { e: "0:00" })
    this.btnCancel = kel("div", "btn btn-cancel", {
      e: '<i class="fa-solid fa-trash-can fa-fw"></i>',
      a: { title: lang.CANCEL || "Batal", role: "button", "aria-label": lang.CANCEL || "Batal" }
    })
    this.spinning = kel("div", "btn btn-spinning")
    this.sendIcon = kel("i", "fa-solid fa-paper-plane")
    this.btnSend = kel("div", "btn btn-send", {
      e: this.sendIcon,
      a: { title: lang.SEND || "Kirim", role: "button", "aria-label": lang.SEND || "Kirim" }
    })
    this.voices = kel("div", "voice", { e: [this.spinning, this.btnSend] })
    this.el = kel("div", "recorder", {
      e: [this.statusText, this.timestamp, this.btnCancel, this.voices]
    })
  }

  private btnListener(): void {
    this.btnSend.onclick = () => this.stop(true)
    this.btnCancel.onclick = () => this.stop(false)
  }

  private startRecording(): void {
    if (!this.mediaRecorder || !this.mediaStream) return
    this.startTime = Date.now()
    // Timeslice membuat data tersedia berkala; lebih aman di HP daripada
    // menunggu satu blob besar saat stop.
    this.mediaRecorder.start(250)
    this.growArea()
    this.recordInterval = setInterval(() => {
      const elapsed = Date.now() - this.startTime
      this.timestamp.textContent = sdate.durrNumber(elapsed)
      if (elapsed >= MAX_RECORD_MS) this.stop(true)
    }, 200)
  }

  growArea(): void {
    if (this.el) this.room.resizeMiddle(this.el.clientHeight)
  }

  private destroyMedia(): void {
    this.mediaStream?.getTracks().forEach((track) => track.stop())
    this.mediaRecorder = null
    this.mediaStream = null
  }

  private setupAudioRecorder(): void {
    if (!this.mediaRecorder) return
    this.mediaRecorder.onerror = () => {
      this.destroyMedia()
      this.close()
      void modal.alert(lang.CONTENT_NO_MEDIA_DEVICES)
    }
    this.mediaRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) this.chunks.push(e.data)
    }
    this.mediaRecorder.onstop = () => {
      const duration = Date.now() - this.startTime
      const blob = new Blob(this.chunks, { type: this.mimeType })
      this.chunks = []
      this.destroyMedia()
      if (!this.canSend) return
      if (blob.size < 1 || duration < MIN_RECORD_MS) {
        this.close()
        void modal.alert(lang.CONTENT_EMPTY || lang.CONTENT_NO_MEDIA_DEVICES)
        return
      }
      void this.send(blob)
    }
  }

  async send(blob: Blob): Promise<void> {
    const filesrc: string | null = await new Promise((resolve) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result?.toString() || null)
      reader.onerror = () => resolve(null)
      reader.readAsDataURL(blob)
    })
    if (!filesrc) return this.close()
    const writter = new MessageWritter()
      .setUserId(db.me.id)
      .setTimeStamp()
      .addFile({
        isVoice: true,
        name: `voice_message.${this.extension}`,
        src: filesrc
      })
    if (!writter.isValid) return this.close()
    this.room.sendWritter(writter.toJSON())
    this.close()
  }

  stop(wantToSend: boolean): void {
    if (this.closed || this.isLocked) return
    this.isLocked = true
    this.canSend = wantToSend
    if (this.recordInterval) {
      clearInterval(this.recordInterval)
      this.recordInterval = null
    }
    if (!wantToSend) {
      // Batal: hentikan recorder tanpa mengirim, lalu tutup UI.
      try {
        if (this.mediaRecorder && this.mediaRecorder.state !== "inactive") this.mediaRecorder.stop()
      } catch {
        // abaikan
      }
      this.destroyMedia()
      this.close()
      return
    }
    this.spinning.style.visibility = "hidden"
    this.btnCancel.style.visibility = "hidden"
    this.statusText.textContent = (lang.FINISHING || "Mengirim").toLowerCase()
    this.timestamp.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin"></i>'
    this.btnSend.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin"></i>'
    try {
      if (this.mediaRecorder && this.mediaRecorder.state !== "inactive") {
        this.mediaRecorder.stop()
      } else {
        this.close()
      }
    } catch {
      this.destroyMedia()
      this.close()
    }
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    if (this.recordInterval) clearInterval(this.recordInterval)
    this.recordInterval = null
    this.el?.remove()
    this.reset()
    this.room.form.open()
  }

  async init(): Promise<void> {
    if (!this.closed || this.isLocked) return
    this.isLocked = true
    // Satu kali getUserMedia saja. Cara lama mengecek izin dengan stream
    // terpisah lalu meminta stream lagi, yang di sebagian HP membuat
    // prompt izin muncul dua kali / recorder gagal mulai.
    const voiceRecorder = await getVoiceRecorder()
    this.isLocked = false
    if (!voiceRecorder) {
      await modal.alert(lang.CONTENT_NO_MEDIA_DEVICES)
      return
    }
    this.closed = false
    this.canSend = false
    this.chunks = []
    this.mediaRecorder = voiceRecorder.media
    this.mediaStream = voiceRecorder.stream
    this.mimeType = voiceRecorder.mimeType
    this.extension = voiceRecorder.extension
    this.room.form.close()
    this.createElement()
    this.bottom.append(this.el)
    this.btnListener()
    this.setupAudioRecorder()
    this.startRecording()
  }

  reset(): void {
    this.isLocked = false
    this.recordInterval = null
    this.startTime = 0
    this.chunks = []
    this.canSend = false
  }

  get html(): HTMLDivElement {
    return this.el
  }

  run(bottom: HTMLDivElement): void {
    this.bottom = bottom
    void this.init()
  }
}
