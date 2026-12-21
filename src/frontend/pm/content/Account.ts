import { epm, kel, qutor } from "../../helper/kel"
import { lang } from "../../helper/lang"
import modal from "../../helper/modal"
import sdate from "../../helper/sdate"
import setbadge from "../../helper/setbadge"
import xhr from "../../helper/xhr"
import adap from "../../main/adaptiveState"
import userState from "../../main/userState"
import db from "../../manager/db"
import { PrimaryClass } from "../../types/userState.types"
import { MOOD_PRESETS, moodIcon } from "../../helper/mood"
import notip from "../../helper/notip"
import ProfileVisitors from "./ProfileVisitors"

export default class Account implements PrimaryClass {
  readonly role: string
  king: "center" | "content"
  isLocked: boolean
  private el: HTMLDivElement
  private wall: HTMLDivElement
  private btnImg?: HTMLDivElement | null
  private btnCover?: HTMLButtonElement | null
  private btnCoverDelete?: HTMLButtonElement | null
  private btnUname?: HTMLDivElement | null
  private btnDname?: HTMLDivElement | null
  private btnBio?: HTMLDivElement | null
  private btnLogout: HTMLAnchorElement
  private btnBack: HTMLDivElement
  classBefore?: PrimaryClass
  constructor(s?: { classBefore?: PrimaryClass }) {
    this.king = "content"
    this.role = "account"
    this.isLocked = false
    this.classBefore = s?.classBefore
  }
  private createElement() {
    this.el = kel("div", "Account pmcontent")
    this.btnBack = kel("div", "btn btn-back", { e: `<i class="fa-solid fa-chevron-left fa-fw"></i>` })
    const etitle = kel("div", "sect-title", { e: lang.APP_ACCOUNT })
    const top = kel("div", "top", { e: [this.btnBack, etitle] })

    this.wall = kel("div", "wall")
    this.el.append(top, this.wall)
  }
  private writeDetail(): void {
    this.renCover()
    this.renImage()
    this.renUserId()
    this.renUname()
    this.renDname()
    this.renBio()
    this.renMood()
    this.renVisitors()
    this.renMisi()
    this.renEmails()
    if (db.me.admin || db.me.username === "admin") this.renAdmin()
    this.renDeveloper()
    this.renUserSignIn()
  }
  private btnListener(): void {
    this.btnBack.onclick = () => adap.swipe(this.classBefore)
    this.imgListener()
    this.coverListener()
    this.unameListener()
    this.dnameListener()
    this.bioListener()
    this.logoutListener()
  }
  private renImage(previewSrc?: string): void {
    let chp = qutor(".chp.userphoto", this.wall)
    if (!chp) {
      chp = kel("div", "chp userphoto")
      this.wall.append(chp)
    }
    let outer = qutor(".outer-img", chp)
    if (!outer) {
      outer = kel("div", "outer-img", { e: "<i></i>" })
      chp.append(outer)
    }

    if (!this.btnImg) {
      this.btnImg = kel("div", "btn btn-img", {
        e: `<i class="fa-solid fa-pen-to-square"></i></div>`
      })
      outer.append(this.btnImg)
    }
    if (outer.firstChild) outer.firstChild.remove()
    const img = new Image()
    img.onerror = () => (img.src = "/assets/user.jpg?v=2")
    img.src = previewSrc || (db.me.image ? `/file/user/${db.me.image}` : "/assets/user.jpg?v=2")
    img.alt = db.me.username
    outer.prepend(img)
  }

  private renCover(previewSrc?: string): void {
    let chp = qutor(".chp.usercover", this.wall)
    if (!chp) {
      chp = kel("div", "chp usercover")
      this.wall.append(chp)
    }
    chp.innerHTML = ""
    const outer = kel("div", "outer")
    const title = kel("div", "chp-t", { e: "Foto Sampul" })
    const banner = kel("div", "cover-banner")
    const src = previewSrc || (db.me.cover ? `/file/cover/${db.me.cover}` : "")
    if (src) {
      const img = new Image()
      img.src = src
      img.alt = "Foto sampul"
      img.onerror = () => banner.classList.add("cover-empty")
      banner.append(img)
    } else {
      banner.classList.add("cover-empty")
      banner.innerHTML = `<i class="fa-solid fa-image"></i><span>Belum ada foto sampul</span>`
    }
    const actions = kel("div", "cover-actions")
    this.btnCover = kel("button", "cover-btn primary", {
      e: `<i class="fa-solid fa-pen-to-square"></i><span>${db.me.cover ? "Ganti Sampul" : "Pasang Sampul"}</span>`
    }) as HTMLButtonElement
    this.btnCover.type = "button"
    actions.append(this.btnCover)
    this.btnCoverDelete = null
    if (db.me.cover) {
      this.btnCoverDelete = kel("button", "cover-btn danger", {
        e: `<i class="fa-solid fa-trash"></i><span>Hapus</span>`
      }) as HTMLButtonElement
      this.btnCoverDelete.type = "button"
      actions.append(this.btnCoverDelete)
    }
    outer.append(title, banner, actions)
    chp.append(outer)
    this.coverListener()
  }
  private coverListener(): void {
    if (this.btnCover)
      this.btnCover.onclick = () => {
        const inp = kel("input", null, { a: { type: "file", accept: "image/*" } })
        inp.onchange = async () => {
          if (this.isLocked) return
          this.isLocked = true
          if (!inp.files || !inp.files[0]) {
            this.isLocked = false
            return
          }
          const file = inp.files[0]
          const tempsrc = URL.createObjectURL(file)
          const confirmed = await modal.confirm({
            ic: "circle-question",
            msg: "Konfirmasi upload foto sampul baru?",
            img: tempsrc
          })
          if (!confirmed) {
            this.isLocked = false
            return
          }
          // Sampul lebar: kecilkan ke maks 1280px dan kompres JPEG
          // sampai aman diupload, sama seperti foto profil.
          let imgsrc = ""
          let uploadName = file.name
          try {
            const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" } as ImageBitmapOptions).catch(() => createImageBitmap(file))
            const maxWidth = 1280
            const scale = Math.min(1, maxWidth / bitmap.width)
            const width = Math.max(1, Math.round(bitmap.width * scale))
            const height = Math.max(1, Math.round(bitmap.height * scale))
            const canvas = document.createElement("canvas")
            canvas.width = width
            canvas.height = height
            const ctx = canvas.getContext("2d")
            if (!ctx) throw new Error("canvas")
            ctx.fillStyle = "#ffffff"
            ctx.fillRect(0, 0, width, height)
            ctx.drawImage(bitmap, 0, 0, width, height)
            bitmap.close()
            imgsrc = canvas.toDataURL("image/jpeg", 0.85)
            for (const quality of [0.75, 0.65, 0.55, 0.45]) {
              if (imgsrc.length < 900000) break
              imgsrc = canvas.toDataURL("image/jpeg", quality)
            }
            uploadName = `${file.name.replace(/\.[a-zA-Z0-9]+$/, "") || "sampul"}.jpg`
          } catch {
            imgsrc = await new Promise<string>((resolve) => {
              const reader = new FileReader()
              reader.onload = () => resolve(reader.result?.toString() || "")
              reader.onerror = () => resolve("")
              reader.readAsDataURL(file)
            })
          }
          if (!imgsrc) {
            await modal.alert({ ic: "image-slash", msg: lang.IMG_ERR })
            this.isLocked = false
            return
          }
          const result = await modal.loading(xhr.upload("/x/account/set-cover", { img: imgsrc, name: uploadName }, true), lang.UPLOADING)
          if (result?.code === 413) {
            await modal.alert(lang.ACC_FILE_LIMIT.replace(/{SIZE}/g, "2.5MB"))
            this.isLocked = false
            return
          }
          if (!result || !result.ok) {
            await modal.alert(lang[result.msg] || lang.ERROR)
            this.isLocked = false
            return
          }
          db.me.cover = <string>result.data?.text
          this.isLocked = false
          this.renCover(imgsrc)
          notip({
            a: "Foto sampul tersimpan",
            b: "Sampul profilmu sudah diperbarui.",
            ic: "circle-check",
            c: "1",
            duration: 3000
          })
        }
        inp.click()
      }
    if (this.btnCoverDelete)
      this.btnCoverDelete.onclick = async () => {
        if (this.isLocked) return
        this.isLocked = true
        const confirmed = await modal.confirm("Hapus foto sampul profil?")
        if (!confirmed) {
          this.isLocked = false
          return
        }
        const result = await modal.loading(xhr.post("/x/account/delete-cover", {}))
        if (!result || !result.ok) {
          await modal.alert(lang[result.msg] || lang.ERROR)
          this.isLocked = false
          return
        }
        db.me.cover = undefined
        this.isLocked = false
        this.renCover()
      }
  }
  private renUserId(): void {
    const chp = kel("div", "chp userid", {
      e: `<div class="outer"><div class="chp-t">ID</div><div class="chp-f"><p>${db.me.id}</p></div></div>`
    })
    this.wall.append(chp)
  }
  private renUname(): void {
    let chp = qutor(".chp.username", this.wall)
    if (!chp) {
      chp = kel("div", "chp username")
      this.wall.append(chp)
    }
    let outer = qutor(".outer", chp)
    if (!outer) {
      outer = kel("div", "outer")
      chp.append(outer)
    }

    let chpTitle = qutor(".chp-t", outer)
    if (!chpTitle) {
      chpTitle = kel("div", "chp-t", { e: "Username" })
      outer.append(chpTitle)
    }

    let chpValue = qutor(".chp-f", outer)
    if (!chpValue) {
      chpValue = kel("div", "chp-f")
      outer.append(chpValue)
    }

    let p = qutor("p", chpValue)
    if (!p) {
      p = kel("p")
      chpValue.append(p)
    }
    p.innerText = `@${db.me.username}`
    if (!this.btnUname) {
      this.btnUname = kel("div", "chp-e btn-username", {
        e: `<i class="fa-solid fa-pen-to-square"></i> Edit`
      })
      outer.append(this.btnUname)
    }
    if (db.me.badges) setbadge(p, db.me.badges)
  }
  private renDname(): void {
    let chp = qutor(".chp.userdisplayname", this.wall)
    if (!chp) {
      chp = kel("div", "chp userdisplayname")
      this.wall.append(chp)
    }
    let outer = qutor(".outer", chp)
    if (!outer) {
      outer = kel("div", "outer")
      chp.append(outer)
    }

    let chpTitle = qutor(".chp-t", outer)
    if (!chpTitle) {
      chpTitle = kel("div", "chp-t", { e: "Display Name" })
      outer.append(chpTitle)
    }

    let chpValue = qutor(".chp-f", outer)
    if (!chpValue) {
      chpValue = kel("div", "chp-f")
      outer.append(chpValue)
    }
    let p = qutor("p", chpValue)
    if (!p) {
      p = kel("p")
      chpValue.append(p)
    }
    p.innerText = db.me.displayname

    if (!this.btnDname) {
      this.btnDname = kel("div", "chp-e btn-displayname", {
        e: `<i class="fa-solid fa-pen-to-square"></i> Edit`
      })
      outer.append(this.btnDname)
    }
  }
  private renBio(): void {
    let chp = qutor(".chp.userbio", this.wall)
    if (!chp) {
      chp = kel("div", "chp userbio")
      this.wall.append(chp)
    }
    let outer = qutor(".outer", chp)
    if (!outer) {
      outer = kel("div", "outer")
      chp.append(outer)
    }

    let chpTitle = qutor(".chp-t", outer)
    if (!chpTitle) {
      chpTitle = kel("div", "chp-t", { e: "About" })
      outer.append(chpTitle)
    }

    let chpValue = qutor(".chp-f", outer)
    if (!chpValue) {
      chpValue = kel("div", "chp-f")
      outer.append(chpValue)
    }
    let p = qutor("p", chpValue)
    if (!p) {
      p = kel("p")
      chpValue.append(p)
    }
    p.innerText = db.me.bio || lang.ACC_NOBIO

    if (!this.btnBio) {
      this.btnBio = kel("div", "chp-e btn-bio", {
        e: `<i class="fa-solid fa-pen-to-square"></i> Edit`
      })
      outer.append(this.btnBio)
    }
  }
  private renMood(): void {
    let chp = qutor(".chp.usermood", this.wall)
    if (!chp) {
      chp = kel("div", "chp usermood")
      this.wall.append(chp)
    }
    chp.innerHTML = ""
    const outer = kel("div", "outer")
    const title = kel("div", "chp-t", { e: "Mood & Activity" })
    const note = kel("div", "mood-note", { e: "Pilih aktivitas atau tulis sendiri, lalu tekan Simpan. Mood tampil di profil dan header chat." })
    const chips = kel("div", "mood-chips")
    const customRow = kel("div", "mood-custom")
    const customInput = kel("input", "mood-input", {
      a: { type: "text", maxlength: "60", placeholder: "Atau tulis sendiri, mis. Lagi di konter" }
    }) as HTMLInputElement
    const customBtn = kel("button", "mood-save", { e: "Simpan" }) as HTMLButtonElement
    customBtn.type = "button"
    const current = kel("div", "mood-current")
    const chipButtons: HTMLButtonElement[] = []
    let selected = MOOD_PRESETS.some((preset) => preset.label === db.me.mood) ? (db.me.mood as string) : ""
    if (db.me.mood && !selected) customInput.value = db.me.mood
    let saving = false

    const paintSelection = () => {
      chipButtons.forEach((chip) => {
        const active = chip.dataset.mood === selected && !customInput.value.trim()
        chip.classList.toggle("on", active)
        chip.setAttribute("aria-pressed", active ? "true" : "false")
      })
    }
    const setSaving = (value: boolean) => {
      saving = value
      customBtn.disabled = value
      customBtn.textContent = value ? "Menyimpan..." : "Simpan"
      customInput.disabled = value
      chipButtons.forEach((chip) => (chip.disabled = value))
      const clear = qutor(".mood-clear", current) as HTMLButtonElement | null
      if (clear) clear.disabled = value
    }
    const save = async (mood: string) => {
      if (saving) return
      setSaving(true)
      const result = await xhr.post("/x/account/set-mood", { mood })
      setSaving(false)
      if (!result?.ok) {
        const message =
          result?.msg === "MOOD_LENGTH"
            ? "Mood maksimal 60 huruf. Pendekkan dulu ya."
            : "Mood gagal tersimpan. Periksa koneksi lalu tekan Simpan lagi."
        return modal.alert(message)
      }
      db.me.mood = result.data?.mood || undefined
      this.renMood()
      notip({
        a: db.me.mood ? "Mood tersimpan" : "Mood dihapus",
        b: db.me.mood ? `Sekarang: ${db.me.mood}` : "Status aktivitasmu sudah dikosongkan.",
        ic: "circle-check",
        c: "1",
        duration: 3000
      })
    }
    MOOD_PRESETS.forEach((preset) => {
      const chip = kel("button", "mood-chip", {
        e: `<i class="fa-solid ${preset.icon}"></i><span></span>`
      }) as HTMLButtonElement
      chip.type = "button"
      chip.dataset.mood = preset.label
      ;(chip.querySelector("span") as HTMLSpanElement).textContent = preset.label
      chip.onclick = () => {
        // Ketuk pilihan hanya memilih. Penyimpanan terjadi saat Simpan,
        // supaya tombol Simpan tidak menghapus pilihan yang baru dipasang.
        selected = selected === preset.label && !customInput.value.trim() ? "" : preset.label
        if (selected) customInput.value = ""
        paintSelection()
      }
      chipButtons.push(chip)
      chips.append(chip)
    })
    customInput.oninput = paintSelection
    const submit = () => {
      const mood = customInput.value.trim() || selected
      if (!mood) return modal.alert("Pilih mood dulu atau tulis mood sendiri, lalu tekan Simpan.")
      void save(mood)
    }
    customBtn.onclick = submit
    customInput.onkeydown = (event) => {
      if (event.key === "Enter") {
        event.preventDefault()
        submit()
      }
    }
    customRow.append(customInput, customBtn)
    if (db.me.mood) {
      current.innerHTML = `<i class="fa-solid ${moodIcon(db.me.mood)}"></i><span></span>`
      ;(current.querySelector("span") as HTMLSpanElement).textContent = `Sekarang: ${db.me.mood}`
      const clear = kel("button", "mood-clear", { e: "Hapus" }) as HTMLButtonElement
      clear.type = "button"
      clear.onclick = () => void save("")
      current.append(clear)
    } else {
      current.textContent = "Belum memasang mood."
    }
    paintSelection()
    outer.append(title, note, chips, customRow, current)
    chp.append(outer)
  }
  private renVisitors(): void {
    const chp = kel("div", "chp uservisitors")
    const outer = kel("div", "outer")
    const title = kel("div", "chp-t", { e: "Pengunjung Profil" })
    const body = kel("div", "visitors-entry")
    const icon = kel("div", "visitors-entry-icon", { e: `<i class="fa-solid fa-eye"></i>` })
    const text = kel("div", "visitors-entry-text")
    const head = kel("div", "visitors-entry-head", { e: "Siapa yang mengunjungi profilmu?" })
    const note = kel("div", "visitors-entry-note", { e: "Lihat daftar pengunjung setelah menonton iklan singkat. Privasi bisa diatur di dalamnya." })
    const count = kel("div", "visitors-entry-count", { e: "Memuat jumlah pengunjung..." })
    text.append(head, note, count)
    const btn = kel("button", "visitors-entry-btn", { e: `<i class="fa-solid fa-chevron-right"></i>` }) as HTMLButtonElement
    btn.type = "button"
    btn.setAttribute("aria-label", "Buka Pengunjung Profil")
    body.append(icon, text, btn)
    body.onclick = () => adap.swipe(new ProfileVisitors({ classBefore: this }))
    outer.append(title, body)
    chp.append(outer)
    this.wall.append(chp)
    void xhr.get("/x/profile/visitors").then((result) => {
      if (!result?.ok) {
        count.textContent = "Ketuk untuk membuka."
        return
      }
      const total = Number(result.data?.count) || 0
      count.textContent = total > 0 ? `${total} pengunjung tercatat. Ketuk untuk melihat.` : "Belum ada pengunjung tercatat."
    }).catch(() => {
      count.textContent = "Ketuk untuk membuka."
    })
  }
  private renEmails(): void {
    const chpTitle = kel("div", "chp-t", { e: "Email" })
    const chpValue = kel("div", "chp-f")
    const chpHelp = kel("div", "chp-n", { e: `<p>${lang.ACC_ONLY_YOU}</p>` })
    const outer = kel("div", "outer", { e: [chpTitle, chpValue, chpHelp] })
    const chp = kel("div", "chp useremail", { e: outer })
    this.wall.append(chp)
    db.me.email?.forEach((sid) => {
      chpValue.append(kel("p", null, { e: `${sid.email} - ${sid.provider}` }))
    })
  }

  private async renMisi(): Promise<void> {
    const chp = kel("div", "chp misi-panel")
    const title = kel("div", "misi-title", { e: `<i class="fa-solid fa-circle-check"></i><span>Misi Centang Biru</span>` })
    const body = kel("div", "misi-body", { e: "Memuat misi..." })
    chp.append(title, body)
    this.wall.append(chp)
    const result = await xhr.get("/x/account/misi")
    if (!result?.ok) { body.textContent = "Gagal memuat misi. Coba lagi nanti."; return }
    const data = result.data as {
      missions: Array<{ id: string; title: string; desc: string; current: number; target: number; done: boolean; note?: string }>
      done: number; total: number; verified: boolean; inviteCode: string
      request: { status: string; ts: number } | null
    }
    body.innerHTML = ""
    if (data.verified) {
      body.append(kel("div", "misi-status verified", { e: `<i class="fa-solid fa-circle-check"></i><span>Akunmu sudah terverifikasi centang biru.</span>` }))
    }
    const progressText = kel("div", "misi-progress-text")
    progressText.textContent = `${data.done} dari ${data.total} misi selesai`
    const barOuter = kel("div", "misi-bar")
    const barInner = kel("div", "misi-bar-fill")
    barInner.style.width = `${Math.round((data.done / data.total) * 100)}%`
    barOuter.append(barInner)
    body.append(progressText, barOuter)
    data.missions.forEach((mission) => {
      const row = kel("div", mission.done ? "misi-row done" : "misi-row")
      const icon = kel("div", "misi-icon", { e: `<i class="fa-solid ${mission.done ? "fa-circle-check" : "fa-circle"}"></i>` })
      const info = kel("div", "misi-info")
      const name = kel("div", "misi-name"); name.textContent = mission.title
      const desc = kel("div", "misi-desc"); desc.textContent = mission.note ? `${mission.desc}. ${mission.note}` : mission.desc
      info.append(name, desc)
      const count = kel("div", "misi-count"); count.textContent = `${mission.current}/${mission.target}`
      row.append(icon, info, count)
      body.append(row)
    })
    const inviteLink = `${location.origin}/app?undang=${data.inviteCode}`
    const inviteBox = kel("div", "misi-invite")
    const inviteLabel = kel("div", "misi-desc")
    inviteLabel.textContent = `Link undanganmu (kode ${data.inviteCode}):`
    const inviteUrl = kel("div", "misi-invite-url"); inviteUrl.textContent = inviteLink
    const copyBtn = kel("button", "misi-btn secondary", { e: `<i class="fa-solid fa-copy"></i><span>Salin Link Undangan</span>` }) as HTMLButtonElement
    copyBtn.type = "button"
    copyBtn.onclick = async () => {
      try { await navigator.clipboard.writeText(inviteLink); await modal.alert("Link undangan tersalin. Bagikan ke temanmu, yang daftar lewat link itu terhitung untuk misimu.") }
      catch { await modal.alert(inviteLink) }
    }
    inviteBox.append(inviteLabel, inviteUrl, copyBtn)
    body.append(inviteBox)
    if (!data.verified) {
      if (data.request?.status === "pending") {
        body.append(kel("div", "misi-status pending", { e: `<i class="fa-solid fa-hourglass-half"></i><span>Pengajuanmu sedang ditinjau admin.</span>` }))
      } else {
        if (data.request?.status === "rejected") {
          body.append(kel("div", "misi-status rejected", { e: `<i class="fa-solid fa-circle-xmark"></i><span>Pengajuan sebelumnya ditolak. Kamu bisa mengajukan lagi setelah semua misi selesai.</span>` }))
        }
        const applyBtn = kel("button", "misi-btn primary", { e: `<i class="fa-solid fa-circle-check"></i><span>Ajukan Centang Biru</span>` }) as HTMLButtonElement
        applyBtn.type = "button"
        applyBtn.disabled = data.done < data.total
        if (applyBtn.disabled) applyBtn.classList.add("disabled")
        applyBtn.onclick = async () => {
          const yes = await modal.confirm("Ajukan centang biru ke admin?")
          if (!yes) return
          const applied = await modal.loading(xhr.post("/x/account/misi/apply", {}))
          if (!applied?.ok) return modal.alert("Pengajuan gagal. Pastikan semua misi sudah selesai.")
          await modal.alert("Pengajuan terkirim. Admin akan meninjaunya.")
          chp.remove()
          void this.renMisi()
        }
        body.append(applyBtn)
      }
    }
  }

  private async renAdmin(): Promise<void> {
    const chp = kel("div", "chp admin-panel")
    const title = kel("div", "admin-title", { e: `<i class="fa-solid fa-shield-halved"></i><span>Panel Admin</span><small>Kelola pengguna, badge, broadcast, dan pesan</small>` })
    const stats = kel("div", "admin-stats", { e: "Memuat data admin..." })
    const search = kel("input", "admin-search", { a: { type: "search", placeholder: "Cari nama atau @username" } }) as HTMLInputElement
    const sortSelect = kel("select", "admin-search admin-sort", { a: { "aria-label": "Urutkan pengguna" } }) as HTMLSelectElement
    sortSelect.innerHTML = `<option value="newest">Pendaftar terbaru dulu</option><option value="online">Online dulu</option><option value="name">Nama A–Z</option>`
    const usersBox = kel("div", "admin-users")
    const broadcastTitle = kel("input", "admin-input", { a: { type: "text", placeholder: "Judul pengumuman", maxlength: "90" } }) as HTMLInputElement
    const broadcastBody = kel("textarea", "admin-textarea", { a: { placeholder: "Isi pengumuman untuk semua pengguna", maxlength: "500", rows: "3" } }) as HTMLTextAreaElement
    const broadcastBtn = kel("button", "admin-broadcast-btn", { e: `<i class="fa-solid fa-bullhorn"></i><span>Kirim Broadcast</span>` }) as HTMLButtonElement
    const usersTitle = kel("div", "admin-subtitle", { e: "Pengguna" })
    const verifyTitle = kel("div", "admin-subtitle", { e: "Pengajuan Centang Biru" })
    const verifyBox = kel("div", "admin-users")
    const broadcastTitleLabel = kel("div", "admin-subtitle", { e: "Broadcast Pengumuman" })
    const messagesTitle = kel("div", "admin-subtitle", { e: "Pesan Terbaru" })
    const messagesBox = kel("div", "admin-messages")
    const note = kel("div", "admin-note", { e: "Admin juga bisa menghapus postingan, komentar, dan Story langsung dari tampilannya." })
    chp.append(title, stats, verifyTitle, verifyBox, usersTitle, search, sortSelect, usersBox, broadcastTitleLabel, broadcastTitle, broadcastBody, broadcastBtn, messagesTitle, messagesBox, note)
    this.wall.append(chp)

    type AdminUser = { id: string; username: string; displayname: string; image?: string; badges: number[]; admin: boolean; banned: boolean; online: boolean; registeredAt?: number | null }
    type AdminMessage = { chatkey: string; messageid: string; displayname: string; username: string; text: string; timestamp: number; room: string }
    let users: AdminUser[] = []
    let messages: AdminMessage[] = []

    const formatRegistered = (ts?: number | null): string => {
      if (!ts) return "Tanggal daftar tidak tercatat"
      const date = new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", day: "numeric", month: "short", year: "numeric" }).format(ts)
      const time = new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", hour: "2-digit", minute: "2-digit", hour12: false }).format(ts).replace(":", ".")
      return `Daftar ${date}, ${time} WIB`
    }
    const renderUsers = () => {
      const query = search.value.trim().toLowerCase().replace(/^@/, "")
      usersBox.innerHTML = ""
      const sorted = [...users].sort((a, b) => {
        if (sortSelect.value === "name") return a.displayname.localeCompare(b.displayname)
        if (sortSelect.value === "online") return Number(b.online) - Number(a.online) || (b.registeredAt || 0) - (a.registeredAt || 0)
        return (b.registeredAt || 0) - (a.registeredAt || 0) || a.displayname.localeCompare(b.displayname)
      })
      sorted.filter((user) => !query || user.displayname.toLowerCase().includes(query) || user.username.toLowerCase().includes(query)).slice(0, 100).forEach((user) => {
        const row = kel("div", "admin-user")
        const img = new Image()
        img.src = user.image ? `/file/user/${user.image}` : "/assets/user.jpg?v=2"
        img.alt = user.username
        const info = kel("div", "admin-user-info")
        const name = kel("div", "admin-user-name")
        name.textContent = user.displayname
        if (user.badges.includes(6)) setbadge(name, [6])
        const meta = kel("div", "admin-user-meta")
        meta.textContent = `@${user.username} • ${user.online ? "Online" : "Offline"}${user.banned ? " • Diblokir" : ""}${user.admin ? " • Admin" : ""}`
        const regMeta = kel("div", "admin-user-meta admin-user-reg")
        regMeta.textContent = formatRegistered(user.registeredAt)
        info.append(name, meta, regMeta)
        const actions = kel("div", "admin-actions")
        const badgeBtn = kel("button", user.badges.includes(6) ? "admin-action active" : "admin-action", { e: `<i class="fa-solid fa-circle-check"></i>` }) as HTMLButtonElement
        badgeBtn.title = user.badges.includes(6) ? "Cabut centang biru" : "Beri centang biru"
        badgeBtn.onclick = async () => {
          const result = await modal.loading(xhr.post("/x/admin/badge", { uid: user.id, verified: !user.badges.includes(6) }))
          if (!result?.ok) return modal.alert("Gagal mengubah badge")
          await load()
        }
        actions.append(badgeBtn)
        if (!user.admin) {
          const banBtn = kel("button", user.banned ? "admin-action danger active" : "admin-action danger", { e: `<i class="fa-solid fa-ban"></i>` }) as HTMLButtonElement
          banBtn.title = user.banned ? "Buka blokir" : "Blokir pengguna"
          banBtn.onclick = async () => {
            const yes = await modal.confirm(user.banned ? `Buka blokir @${user.username}?` : `Blokir @${user.username}? Pengguna tidak bisa masuk dan memakai aplikasi.`)
            if (!yes) return
            const result = await modal.loading(xhr.post("/x/admin/ban", { uid: user.id, banned: !user.banned }))
            if (!result?.ok) return modal.alert("Gagal mengubah status blokir")
            await load()
          }
          actions.append(banBtn)
          const deleteBtn = kel("button", "admin-action danger", { e: `<i class="fa-solid fa-trash"></i>` }) as HTMLButtonElement
          deleteBtn.title = "Hapus akun permanen"
          deleteBtn.onclick = async () => {
            const yes = await modal.confirm(`Hapus akun @${user.username} permanen? Akun ini tidak bisa dikembalikan.`)
            if (!yes) return
            const result = await modal.loading(xhr.post("/x/admin/delete-user", { uid: user.id }))
            if (!result?.ok) return modal.alert("Gagal menghapus akun")
            await load()
          }
          actions.append(deleteBtn)
        }
        row.append(img, info, actions)
        usersBox.append(row)
      })
      if (!usersBox.children.length) usersBox.append(kel("div", "admin-empty", { e: "Tidak ada pengguna yang cocok." }))
    }

    const renderMessages = () => {
      messagesBox.innerHTML = ""
      messages.slice(0, 30).forEach((message) => {
        const row = kel("div", "admin-message")
        const info = kel("div", "admin-message-info")
        const head = kel("div", "admin-message-head")
        head.textContent = `${message.displayname} • ${message.room}`
        const text = kel("div", "admin-message-text")
        text.textContent = message.text
        info.append(head, text)
        const del = kel("button", "admin-action danger", { e: `<i class="fa-solid fa-trash"></i>` }) as HTMLButtonElement
        del.title = "Hapus pesan"
        del.onclick = async () => {
          const yes = await modal.confirm("Hapus pesan ini untuk semua orang?")
          if (!yes) return
          const result = await modal.loading(xhr.post("/x/admin/delete-message", { chatkey: message.chatkey, messageid: message.messageid }))
          if (!result?.ok) return modal.alert("Gagal menghapus pesan")
          await load()
        }
        row.append(info, del)
        messagesBox.append(row)
      })
      if (!messagesBox.children.length) messagesBox.append(kel("div", "admin-empty", { e: "Belum ada pesan." }))
    }

    const load = async () => {
      const result = await xhr.get("/x/admin/overview")
      if (!result?.ok) {
        stats.textContent = "Gagal memuat Panel Admin."
        return
      }
      const data = result.data as { stats: Record<string, number>; users: AdminUser[]; messages: AdminMessage[]; verifyRequests?: Array<{ id: string; username: string; displayname: string; image?: string; ts: number; done: number; total: number }> }
      verifyBox.innerHTML = ""
      const requests = data.verifyRequests || []
      if (!requests.length) verifyBox.append(kel("div", "admin-empty", { e: "Belum ada pengajuan centang biru." }))
      requests.forEach((request) => {
        const row = kel("div", "admin-user")
        const img = new Image()
        img.src = request.image ? `/file/user/${request.image}` : "/assets/user.jpg?v=2"
        img.alt = request.username
        const info = kel("div", "admin-user-info")
        const name = kel("div", "admin-user-name"); name.textContent = request.displayname
        const meta = kel("div", "admin-user-meta")
        meta.textContent = `@${request.username} • Misi ${request.done}/${request.total} selesai`
        info.append(name, meta)
        const actions = kel("div", "admin-actions")
        const approveBtn = kel("button", "admin-action active", { e: `<i class="fa-solid fa-check"></i>` }) as HTMLButtonElement
        approveBtn.title = "Setujui centang biru"
        approveBtn.onclick = async () => {
          const yes = await modal.confirm(`Setujui centang biru untuk @${request.username}?`)
          if (!yes) return
          const decided = await modal.loading(xhr.post("/x/admin/verify-decide", { uid: request.id, approve: true }))
          if (!decided?.ok) return modal.alert("Gagal menyetujui pengajuan")
          await load()
        }
        const rejectBtn = kel("button", "admin-action danger", { e: `<i class="fa-solid fa-xmark"></i>` }) as HTMLButtonElement
        rejectBtn.title = "Tolak pengajuan"
        rejectBtn.onclick = async () => {
          const yes = await modal.confirm(`Tolak pengajuan centang biru @${request.username}?`)
          if (!yes) return
          const decided = await modal.loading(xhr.post("/x/admin/verify-decide", { uid: request.id, approve: false }))
          if (!decided?.ok) return modal.alert("Gagal menolak pengajuan")
          await load()
        }
        actions.append(approveBtn, rejectBtn)
        row.append(img, info, actions)
        verifyBox.append(row)
      })
      users = data.users
      messages = data.messages
      stats.innerHTML = ""
      ;[
        ["Pengguna", data.stats.users], ["Daftar hari ini", data.stats.registeredToday || 0], ["Daftar 7 hari", data.stats.registeredWeek || 0],
        ["Online", data.stats.online], ["Centang biru", data.stats.verified], ["Diblokir", data.stats.banned]
      ].forEach(([label, value]) => {
        const item = kel("div", "admin-stat")
        item.innerHTML = `<b>${value}</b><span>${label}</span>`
        stats.append(item)
      })
      renderUsers()
      renderMessages()
    }
    search.oninput = renderUsers
    sortSelect.onchange = renderUsers
    broadcastBtn.onclick = async () => {
      const titleText = broadcastTitle.value.trim()
      const bodyText = broadcastBody.value.trim()
      if (!titleText || !bodyText) return modal.alert("Judul dan isi pengumuman wajib diisi.")
      const yes = await modal.confirm(`Kirim broadcast ke semua pengguna?\n\n${titleText}\n${bodyText}`)
      if (!yes) return
      const result = await modal.loading(xhr.post("/x/admin/broadcast", { title: titleText, body: bodyText }))
      if (!result?.ok) return modal.alert("Broadcast gagal dikirim.")
      broadcastTitle.value = ""
      broadcastBody.value = ""
      await modal.alert(`Broadcast terkirim ke ${result.data?.recipients || 0} pengguna.`)
    }
    await load()
  }
  private renDeveloper(): void {
    const chp = kel("div", "chp dev-about", {
      e: `<div class="dev-badge"><i class="fa-solid fa-code"></i></div><div class="dev-name">Thoriq Ichsani</div><div class="dev-place">Temanggung, Jawa Tengah, Indonesia</div><div class="dev-app">RIK FREE CHAT — TENTANG DEVELOPER</div>`
    })
    this.wall.append(chp)
  }
  private renUserSignIn(): void {
    this.btnLogout = kel("a", "logout")
    this.btnLogout.href = "/x/auth/logout"
    this.btnLogout.innerHTML = `<i class="fa-solid fa-right-from-bracket"></i><span>LOG OUT</span>`
    const p = kel("p", null, { e: this.btnLogout })
    const chp = kel("div", "chp usersign", { e: p })
    this.wall.append(chp)
  }
  private imgListener(): void {
    if (this.btnImg)
      this.btnImg.onclick = () => {
        const inp = kel("input", null, { a: { type: "file", accept: "image/*" } })
        inp.onchange = async () => {
          if (this.isLocked) return
          this.isLocked = true
          if (!inp.files || !inp.files[0]) {
            this.isLocked = false
            return
          }
          const file = inp.files[0]
          const tempsrc = URL.createObjectURL(file)
          const getImg = await modal.confirm({
            ic: "circle-question",
            msg: lang.ACC_IMG,
            img: tempsrc
          })
          if (!getImg) {
            this.isLocked = false
            return
          }
          // Foto kamera HP sering 3-10 MB. Kecilkan dulu sebelum upload:
          // sisi terpanjang maks 800px dan JPEG diturunkan kualitasnya
          // sampai aman, supaya server/storage tidak menolak atau timeout
          // lalu hanya menampilkan alert "Terjadi kesalahan".
          let imgsrc = ""
          let uploadName = file.name
          try {
            const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" } as ImageBitmapOptions).catch(() => createImageBitmap(file))
            const maxSide = 800
            const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
            const width = Math.max(1, Math.round(bitmap.width * scale))
            const height = Math.max(1, Math.round(bitmap.height * scale))
            const canvas = document.createElement("canvas")
            canvas.width = width
            canvas.height = height
            const ctx = canvas.getContext("2d")
            if (!ctx) throw new Error("canvas")
            ctx.fillStyle = "#ffffff"
            ctx.fillRect(0, 0, width, height)
            ctx.drawImage(bitmap, 0, 0, width, height)
            bitmap.close()
            imgsrc = canvas.toDataURL("image/jpeg", 0.85)
            for (const quality of [0.75, 0.65, 0.55, 0.45]) {
              if (imgsrc.length < 900000) break
              imgsrc = canvas.toDataURL("image/jpeg", quality)
            }
            uploadName = `${file.name.replace(/\.[a-zA-Z0-9]+$/, "") || "profil"}.jpg`
          } catch {
            imgsrc = await new Promise<string>((resolve) => {
              const reader = new FileReader()
              reader.onload = () => resolve(reader.result?.toString() || "")
              reader.onerror = () => resolve("")
              reader.readAsDataURL(file)
            })
          }

          if (!imgsrc) {
            await modal.alert({ ic: "image-slash", msg: lang.IMG_ERR })
            this.isLocked = false
            return
          }

          const setImg = await modal.loading(xhr.upload("/x/account/set-img", { img: imgsrc, name: uploadName }, true), lang.UPLOADING)
          if (setImg?.code === 413) {
            await modal.alert(lang.ACC_FILE_LIMIT.replace(/{SIZE}/g, "2.5MB"))
            this.isLocked = false
            return
          }
          if (!setImg || !setImg.ok) {
            await modal.alert(lang[setImg.msg] || lang.ERROR)
            this.isLocked = false
            return
          }
          db.me.image = <string>setImg.data?.text
          this.isLocked = false
          this.renImage(imgsrc)
          // Beri tahu halaman Pesan/Story Saya supaya foto yang sama
          // langsung berubah tanpa relog atau refresh.
          window.dispatchEvent(new CustomEvent("rik-profile-image-updated", { detail: { src: imgsrc, image: db.me.image } }))
        }
        inp.click()
      }
  }
  private unameListener(): void {
    if (this.btnUname)
      this.btnUname.onclick = async () => {
        if (this.isLocked === true) return
        this.isLocked = true
        const getUname = await modal.prompt({
          msg: lang.ACC_USERNAME,
          ic: "pencil",
          val: db.me.username,
          iregex: /\s/g,
          max: 20
        })
        if (!getUname) {
          this.isLocked = false
          return
        }
        if (getUname === db.me.username) {
          this.isLocked = false
          return
        }
        const setUname = await modal.loading(xhr.post("/x/account/set-username", { uname: getUname }))
        if (!setUname || !setUname.ok) {
          await modal.alert(lang[setUname.msg]?.replace(/{TIMESTAMP}/, sdate.remain(setUname?.data?.timestamp)) || lang.ERROR)
          this.isLocked = false
          return
        }
        db.me.username = <string>setUname.data?.text
        this.isLocked = false
        this.renUname()
      }
  }
  private dnameListener(): void {
    if (this.btnDname)
      this.btnDname.onclick = async () => {
        if (this.isLocked === true) return
        this.isLocked = true
        const getDname = await modal.prompt({
          ic: "marker",
          max: 45,
          msg: lang.ACC_DISPLAYNAME,
          val: db.me.displayname,
          iregex: /(\s)(?=\s)/g
        })
        if (!getDname) {
          this.isLocked = false
          return
        }
        if (getDname === db.me.displayname) {
          this.isLocked = false
          return
        }
        const setDname = await modal.loading(xhr.post("/x/account/set-displayname", { dname: getDname }))
        if (!setDname || !setDname.ok) {
          await modal.alert(lang[setDname.msg]?.replace(/{TIMESTAMP}/, sdate.remain(setDname?.data?.timestamp)) || lang.ERROR)
          this.isLocked = false
          return
        }
        db.me.displayname = <string>setDname.data?.text
        this.isLocked = false
        this.renDname()
      }
  }
  private bioListener(): void {
    if (this.btnBio)
      this.btnBio.onclick = async () => {
        if (this.isLocked === true) return
        this.isLocked = true
        const getBio = await modal.prompt({
          msg: lang.ACC_BIO,
          tarea: true,
          val: db.me.bio,
          ic: "book-open-cover",
          max: 220
          // iregex: /(\s)(?=\s)/g
        })
        if (!getBio) {
          this.isLocked = false
          return
        }
        if (getBio === db.me.bio) {
          this.isLocked = false
          return
        }
        const setBio = await modal.loading(xhr.post("/x/account/set-bio", { bio: getBio }))
        if (!setBio || !setBio.ok) {
          await modal.alert(lang[setBio.msg]?.replace(/{TIMESTAMP}/, sdate.remain(setBio?.data?.timestamp)) || lang.ERROR)
          this.isLocked = false
          return
        }
        db.me.bio = <string>setBio.data?.text
        this.isLocked = false
        this.renBio()
      }
  }
  private logoutListener(): void {
    this.btnLogout.onclick = async (e) => {
      e.preventDefault()
      if (this.isLocked) return
      this.isLocked = true
      const getLogout = await modal.confirm(lang.ACC_LOGOUT)
      if (!getLogout) {
        this.isLocked = false
        return
      }
      window.localStorage.removeItem("rikfreechat_logged_in")
      await modal.loading(xhr.get("/x/auth/logout"))
      this.isLocked = false
      window.location.href = "/x/auth/logout"
    }
  }
  update(): void | Promise<void> {}
  async destroy(instant?: boolean): Promise<void> {
    this.el.classList.add("out")
    if (!instant) await modal.waittime()
    this.isLocked = false
    this.el.remove()
  }
  run(): void {
    userState.content = this
    this.createElement()
    epm().append(this.el)
    this.writeDetail()
    this.btnListener()
  }
}
