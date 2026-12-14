import { kel } from "../../../helper/kel"
import mediaCheck from "../../../manager/mediaCheck"
import RoomForm from "../../parts/room/RoomForm"

const file_format_regex = /\.([a-zA-Z0-9]+)$/

export default class AttachmentBuilder {
  public name: string
  public src?: string
  public form: RoomForm
  private el: HTMLDivElement
  private file: File
  private media: HTMLDivElement
  private btnCancel: HTMLDivElement
  constructor(s: { file: File; form: RoomForm }) {
    this.file = s.file
    this.form = s.form
    this.name = s.file.name
  }
  createElement(): void {
    this.media = kel("div", "media")
    this.btnCancel = kel("div", "btn btn-close", {
      e: '<i class="fa-duotone fa-circle-x"></i>'
    })
    const right = kel("div", "close", { e: this.btnCancel })
    this.el = kel("div", "attach", { e: [this.media, right] })
  }
  close(): void {
    this.el.remove()
    this.form.attachment = null
  }
  clickHandler(): void {
    this.btnCancel.onclick = () => this.form.closeAttachment()
  }
  get html(): HTMLDivElement {
    return this.el
  }
  clearMedia(): void {
    while (this.media.lastChild) {
      this.media.lastChild.remove()
    }
  }
  private setImage(src: string): void {
    this.clearMedia()
    if (typeof src !== "string") return this.setDocument()
    const parent = kel("div", "img")
    const img = new Image()
    img.alt = this.name
    const filename = kel("div", "name")
    filename.innerText = this.name
    img.onerror = async () => {
      img.remove()
      filename.remove()
      parent.remove()
      return this.setDocument()
    }
    img.onload = () => {
      this.form.growArea()
    }
    parent.append(img)
    this.media.append(parent, filename)
    img.src = src
  }
  private setVideo(src: string): void {
    this.clearMedia()
    if (typeof src !== "string") return this.setDocument()

    const parent = kel("div", "img")

    const filename = kel("div", "name")
    filename.innerText = this.name

    const vid = kel("video")
    vid.volume = 0
    vid.controls = false
    vid.onerror = () => {
      vid.remove()
      filename.remove()
      parent.remove()
      return this.setDocument()
    }
    vid.oncanplay = () => {
      this.form.growArea()
    }
    parent.append(vid)
    this.media.append(parent, filename)
    vid.src = src
  }
  private setDocument(text?: string): void {
    if (!text) text = this.name
    this.clearMedia()
    const p = kel("p")
    const file_extension = text.match(file_format_regex)?.[1]
    const parse_extension = file_extension ? `.${file_extension}` : ".rikfree"
    const parse_name = text.replace(parse_extension, "")
    p.innerText = parse_name + (file_extension ? `.${file_extension}` : "")
    const parent = kel("div", "document", { e: p })
    this.media.append(parent)
    this.form.growArea()
  }
  private async compressImage(file: File): Promise<{ src: string; name: string } | null> {
    // Foto kamera HP sering 3-8 MB, sedangkan server menolak file di atas
    // 2,5 MB sehingga pesan foto berakhir "Gagal". Kecilkan dulu di HP:
    // sisi terpanjang maks 1600px, JPEG kualitas menurun sampai < 1,8 MB.
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" } as ImageBitmapOptions).catch(() => createImageBitmap(file))
      const maxSide = 1600
      const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
      const width = Math.max(1, Math.round(bitmap.width * scale))
      const height = Math.max(1, Math.round(bitmap.height * scale))
      const canvas = document.createElement("canvas")
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext("2d")
      if (!ctx) return null
      ctx.fillStyle = "#ffffff"
      ctx.fillRect(0, 0, width, height)
      ctx.drawImage(bitmap, 0, 0, width, height)
      bitmap.close()
      let src = canvas.toDataURL("image/jpeg", 0.85)
      for (const quality of [0.75, 0.65, 0.55]) {
        if (src.length < 2400000) break
        src = canvas.toDataURL("image/jpeg", quality)
      }
      const base = this.name.replace(/\.[a-zA-Z0-9]+$/, "") || "foto"
      return { src, name: `${base}.jpg` }
    } catch {
      return null
    }
  }
  private async renderFile(): Promise<void> {
    const mediaKind = mediaCheck(this.name)
    if (mediaKind === "image" && this.file.size > 1800000) {
      const compressed = await this.compressImage(this.file)
      if (compressed) {
        this.src = compressed.src
        this.name = compressed.name
        this.setImage(this.src)
        this.form.growArea()
        return
      }
    }
    const filesrc: string = await new Promise((resolve) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result?.toString() as string)
      reader.onerror = () => resolve("")
      reader.readAsDataURL(this.file)
    })
    this.src = filesrc
    if (this.name.length > 90) {
      const ext = this.name.match(file_format_regex)?.[1]
      this.name = this.name.slice(0, 80) + (ext ? `.${ext}` : "")
    }
    const media_extension = mediaCheck(this.name)
    if (media_extension === "image") {
      this.setImage(this.src)
    } else if (media_extension === "video") {
      this.setVideo(this.src)
    } else {
      this.setDocument()
    }
    this.form.growArea()
  }
  private init(): void {
    this.createElement()
    this.clickHandler()
    this.setDocument("Loading File ...")
    this.renderFile()
  }
  run(): this {
    this.init()
    return this
  }
}
