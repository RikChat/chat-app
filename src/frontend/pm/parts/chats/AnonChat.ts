import { escapeHTML } from "../../../helper/escaper"
import { kel } from "../../../helper/kel"
import modal from "../../../helper/modal"
import xhr from "../../../helper/xhr"

type AnonSession = {
  id: string
  partnerGender: string
  ended: boolean
  endedByMe: boolean
  partnerTyping: boolean
  messages: Array<{ id: string; mine: boolean; text?: string; image?: string; ts: number }>
}

export default class AnonChat {
  private el: HTMLDivElement
  private body: HTMLDivElement
  private timer?: number
  private gender = "rahasia"
  private want = "semua"
  private session: AnonSession | null = null
  private lastTypingSent = 0
  private destroyed = false

  run(): void {
    this.el = kel("div", "anon-overlay")
    this.body = kel("div", "anon-sheet")
    this.el.append(this.body)
    document.body.append(this.el)
    this.renderSetup()
  }
  private close(): void {
    this.destroyed = true
    if (this.timer) window.clearInterval(this.timer)
    this.el.remove()
  }
  private header(title: string, subtitle: string): HTMLDivElement {
    const head = kel("div", "anon-head")
    const avatar = kel("div", "anon-avatar", { e: '<i class="fa-solid fa-user-secret"></i>' })
    const texts = kel("div", "anon-head-text")
    const t = kel("div", "anon-title", { e: escapeHTML(title) })
    const s = kel("div", "anon-subtitle", { e: escapeHTML(subtitle) })
    texts.append(t, s)
    const close = kel("button", "anon-icon-btn", { e: '<i class="fa-solid fa-xmark"></i>' }) as HTMLButtonElement
    close.onclick = async () => {
      if (this.session && !this.session.ended) {
        const yes = await modal.confirm("Keluar dan akhiri chat anonim ini?")
        if (!yes) return
        await xhr.post("/x/anon/end", { action: "end" }).catch(() => null)
      } else {
        await xhr.post("/x/anon/end", { action: "end" }).catch(() => null)
      }
      this.close()
    }
    head.append(avatar, texts, close)
    return head
  }
  private chipGroup(label: string, values: Array<[string, string]>, current: string, pick: (value: string) => void): HTMLDivElement {
    const wrap = kel("div", "anon-field")
    wrap.append(kel("div", "anon-label", { e: escapeHTML(label) }))
    const row = kel("div", "anon-chips")
    values.forEach(([value, text]) => {
      const chip = kel("button", value === current ? "anon-chip active" : "anon-chip", { e: escapeHTML(text) }) as HTMLButtonElement
      chip.onclick = () => { pick(value); this.renderSetup() }
      row.append(chip)
    })
    wrap.append(row)
    return wrap
  }
  private renderSetup(): void {
    this.body.innerHTML = ""
    const content = kel("div", "anon-content")
    content.append(
      kel("div", "anon-hero", { e: '<i class="fa-solid fa-user-secret"></i>' }),
      kel("h2", null, { e: "Mode Anonim" }),
      kel("p", "anon-desc", { e: "Ngobrol acak tanpa nama, foto, username, atau nomor. Identitasmu tidak ditampilkan ke lawan chat." }),
      this.chipGroup("Saya adalah", [["pria", "Pria"], ["wanita", "Wanita"], ["rahasia", "Rahasia"]], this.gender, (v) => (this.gender = v)),
      this.chipGroup("Cari lawan", [["semua", "Semua"], ["pria", "Pria"], ["wanita", "Wanita"]], this.want, (v) => (this.want = v))
    )
    const start = kel("button", "anon-primary", { e: '<i class="fa-solid fa-shuffle"></i> Mulai Cari Lawan' }) as HTMLButtonElement
    start.onclick = () => void this.start()
    const note = kel("p", "anon-note", { e: "Jangan bagikan data pribadi, kata sandi, atau kode OTP. Gunakan Blokir/Laporkan bila lawan tidak sopan." })
    content.append(start, note)
    this.body.append(this.header("Mode Anonim", "Identitasmu disembunyikan"), content)
  }
  private async start(): Promise<void> {
    this.renderSearching()
    const result = await xhr.post("/x/anon/start", { gender: this.gender, want: this.want }).catch(() => null)
    if (result?.code === 403) {
      await modal.alert("Mode Anonimmu sedang dibatasi sementara karena beberapa laporan.")
      this.renderSetup()
      return
    }
    if (!result?.ok) {
      await modal.alert("Gagal memulai Mode Anonim. Coba lagi ya.")
      this.renderSetup()
      return
    }
    if (result.data?.session) this.openSession(result.data.session)
    else this.poll()
  }
  private renderSearching(): void {
    this.body.innerHTML = ""
    const content = kel("div", "anon-content anon-center")
    content.append(
      kel("div", "anon-searching", { e: '<i class="fa-solid fa-circle-notch fa-spin"></i>' }),
      kel("h2", null, { e: "Mencari lawan..." }),
      kel("p", "anon-desc", { e: "Tunggu sebentar. Kalau belum ada yang online, halaman ini akan terus mencari." })
    )
    const cancel = kel("button", "anon-secondary", { e: "Batalkan Pencarian" }) as HTMLButtonElement
    cancel.onclick = async () => {
      if (this.timer) window.clearInterval(this.timer)
      await xhr.post("/x/anon/end", { action: "end" }).catch(() => null)
      this.renderSetup()
    }
    content.append(cancel)
    this.body.append(this.header("Mode Anonim", "Mencari lawan acak"), content)
  }
  private poll(): void {
    if (this.timer) window.clearInterval(this.timer)
    this.timer = window.setInterval(async () => {
      if (this.destroyed || document.hidden) return
      const result = await xhr.get("/x/anon/status").catch(() => null)
      if (!result?.ok) return
      if (result.data?.session) {
        if (!this.session || this.session.id !== result.data.session.id || JSON.stringify(result.data.session) !== JSON.stringify(this.session)) {
          this.openSession(result.data.session)
        }
      }
    }, 1500)
  }
  private openSession(session: AnonSession): void {
    const same = this.session?.id === session.id
    this.session = session
    if (!same || !this.body.querySelector(".anon-messages")) this.renderChat()
    else this.renderMessages()
    this.poll()
  }
  private renderChat(): void {
    if (!this.session) return
    this.body.innerHTML = ""
    const genderText = this.session.partnerGender === "pria" ? "Pria" : this.session.partnerGender === "wanita" ? "Wanita" : "Identitas rahasia"
    const actions = kel("div", "anon-actions")
    const next = kel("button", null, { e: '<i class="fa-solid fa-forward-step"></i> Lewati' }) as HTMLButtonElement
    const block = kel("button", null, { e: '<i class="fa-solid fa-ban"></i> Blokir' }) as HTMLButtonElement
    const report = kel("button", "danger", { e: '<i class="fa-solid fa-flag"></i> Laporkan' }) as HTMLButtonElement
    next.onclick = () => void this.finish("end", true)
    block.onclick = async () => { if (await modal.confirm("Blokir lawan ini dan cari lawan baru?")) void this.finish("block", true) }
    report.onclick = async () => { if (await modal.confirm("Laporkan lawan ini? Chat akan diakhiri dan lawan diblokir.")) void this.finish("report", true) }
    actions.append(next, block, report)
    const messages = kel("div", "anon-messages")
    const typing = kel("div", "anon-typing")
    const composer = kel("div", "anon-composer")
    const photoBtn = kel("button", "anon-icon-btn", { e: '<i class="fa-solid fa-camera"></i>' }) as HTMLButtonElement
    const input = kel("textarea", null, { a: { placeholder: "Tulis pesan anonim...", rows: "1", maxlength: "1000" } }) as HTMLTextAreaElement
    const send = kel("button", "anon-send", { e: '<i class="fa-solid fa-paper-plane"></i>' }) as HTMLButtonElement
    const doSend = async () => {
      const text = input.value.trim()
      if (!text) return
      input.value = ""
      const result = await xhr.post("/x/anon/send", { text }).catch(() => null)
      if (result?.ok && result.data?.session) this.openSession(result.data.session)
      else await modal.alert("Pesan gagal terkirim atau chat sudah berakhir.")
    }
    send.onclick = () => void doSend()
    input.onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void doSend() } }
    input.oninput = () => {
      input.style.height = "auto"
      input.style.height = `${Math.min(input.scrollHeight, 110)}px`
      if (Date.now() - this.lastTypingSent > 2500) {
        this.lastTypingSent = Date.now()
        void xhr.post("/x/anon/typing", {}).catch(() => null)
      }
    }
    photoBtn.onclick = () => {
      const fileInput = document.createElement("input")
      fileInput.type = "file"
      fileInput.accept = "image/*"
      fileInput.onchange = async () => {
        const file = fileInput.files?.[0]
        if (!file) return
        try {
          const bitmap = await createImageBitmap(file)
          const scale = Math.min(1, 900 / Math.max(bitmap.width, bitmap.height))
          const canvas = document.createElement("canvas")
          canvas.width = Math.max(1, Math.round(bitmap.width * scale))
          canvas.height = Math.max(1, Math.round(bitmap.height * scale))
          canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
          bitmap.close()
          const image = canvas.toDataURL("image/jpeg", 0.78)
          const result = await xhr.post("/x/anon/send", { image }).catch(() => null)
          if (result?.ok && result.data?.session) this.openSession(result.data.session)
          else await modal.alert("Foto gagal terkirim.")
        } catch {
          await modal.alert("Foto tidak bisa dibaca.")
        }
      }
      fileInput.click()
    }
    composer.append(photoBtn, input, send)
    this.body.append(this.header("Orang Asing", genderText), actions, messages, typing, composer)
    this.renderMessages()
  }
  private renderMessages(): void {
    if (!this.session) return
    const box = this.body.querySelector(".anon-messages") as HTMLDivElement | null
    const typing = this.body.querySelector(".anon-typing") as HTMLDivElement | null
    if (!box) return
    const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 120
    box.innerHTML = ""
    if (!this.session.messages.length) box.append(kel("div", "anon-system", { e: "Terhubung. Sapa lawanmu, tetap jaga data pribadi ya." }))
    this.session.messages.forEach((m) => {
      const bubble = kel("div", m.mine ? "anon-bubble mine" : "anon-bubble")
      if (m.image) {
        const img = new Image()
        img.src = m.image
        bubble.append(img)
      }
      if (m.text) bubble.append(kel("div", null, { e: escapeHTML(m.text) }))
      box.append(bubble)
    })
    if (this.session.ended) {
      box.append(kel("div", "anon-system", { e: this.session.endedByMe ? "Chat kamu akhiri." : "Lawan meninggalkan chat." }))
      const again = kel("button", "anon-primary", { e: "Cari Lawan Baru" }) as HTMLButtonElement
      again.onclick = () => { this.session = null; void this.start() }
      box.append(again)
    }
    if (typing) typing.textContent = this.session.partnerTyping && !this.session.ended ? "Orang asing sedang mengetik..." : ""
    if (nearBottom) box.scrollTop = box.scrollHeight
  }
  private async finish(action: string, restart: boolean): Promise<void> {
    if (this.timer) window.clearInterval(this.timer)
    await xhr.post("/x/anon/end", { action }).catch(() => null)
    this.session = null
    if (restart) await this.start()
    else this.renderSetup()
  }
}
