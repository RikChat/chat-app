import { epm, kel } from "../../helper/kel"
import modal from "../../helper/modal"
import setbadge from "../../helper/setbadge"
import xhr from "../../helper/xhr"
import adap from "../../main/adaptiveState"
import userState from "../../main/userState"
import { moodPill } from "../../helper/mood"
import { IUserF } from "../../types/db.types"
import { PrimaryClass } from "../../types/userState.types"
import Profile from "./Profile"

type VisitorItem = { user: IUserF; ts: number }
type VisitorsData = {
  count: number
  locked: boolean
  unlockUntil: number
  settings: { showMine: boolean; recordMine: boolean }
  visitors: VisitorItem[]
}

function relativeTime(ts: number): string {
  const diff = Math.max(0, Date.now() - ts)
  const minutes = Math.floor(diff / 60000)
  if (minutes < 1) return "Baru saja"
  if (minutes < 60) return `${minutes} menit lalu`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} jam lalu`
  const days = Math.floor(hours / 24)
  if (days < 7) return `${days} hari lalu`
  return new Date(ts).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" })
}

// Iklan Adsterra Banner Asli (unit 6289571) dipasang langsung di
// layar iklan sesuai kode resmi Adsterra (script + container).
// Versi sebelumnya memakai iframe sandbox ber-origin buram: script
// Adsterra tidak mengenali domain penayang, tidak bisa memakai
// cookie/localStorage, dan iklan tidak pernah terisi di HP pengguna.
// Script hanya dimuat saat layar iklan dibuka dan wadahnya dibuang
// saat layar ditutup. Slide promo internal di bawah hanya cadangan
// bila iklan benar-benar gagal dimuat. Penyelesaian tetap
// diverifikasi server lewat /x/profile/visitors/ad-start dan
// ad-complete.
const ADSTERRA_SCRIPT = "https://brijmohan.org/21/c654502e5c6e7c643602eba2f2b90f8d"
const ADSTERRA_CONTAINER = "container-c654502e5c6e7c643602eba2f2b90f8d"
const AD_SLIDES = [
  { icon: "fa-comments", title: "Rik Free Chat", text: "Ngobrol, Story, dan panggilan dalam satu aplikasi." },
  { icon: "fa-user-secret", title: "Mode Anonim", text: "Ngobrol dengan orang asing tanpa membuka identitas." },
  { icon: "fa-tower-broadcast", title: "Public Channels", text: "Ikuti channel favoritmu atau buat channel sendiri." },
  { icon: "fa-location-dot", title: "Sharelock", text: "Bagikan lokasi dan live location ke temanmu." },
  { icon: "fa-face-smile", title: "Mood & Activity", text: "Pasang status Sedang santai, Ingin ngobrol, dan lainnya." }
]

export default class ProfileVisitors implements PrimaryClass {
  readonly role = "profile-visitors"
  king: "center" | "content" = "content"
  isLocked = false
  classBefore?: PrimaryClass
  private el: HTMLDivElement
  private wall: HTMLDivElement
  private data: VisitorsData | null = null
  private adTimer: number | null = null
  private adCleanup: (() => void) | null = null

  constructor(s?: { classBefore?: PrimaryClass }) {
    this.classBefore = s?.classBefore
  }

  private createElement(): void {
    this.el = kel("div", "ProfileVisitors pmcontent")
    const btnBack = kel("div", "btn btn-back", { e: `<i class="fa-solid fa-chevron-left fa-fw"></i>` })
    btnBack.onclick = () => adap.swipe(this.classBefore)
    const title = kel("div", "sect-title", { e: "Pengunjung Profil" })
    const top = kel("div", "top", { e: [btnBack, title] })
    this.wall = kel("div", "wall visitors-wall")
    this.el.append(top, this.wall)
  }

  private async load(): Promise<void> {
    this.wall.innerHTML = ""
    this.wall.append(kel("div", "visitors-loading", { e: `<i class="fa-solid fa-circle-notch fa-spin"></i> Memuat pengunjung...` }))
    const result = await xhr.get("/x/profile/visitors")
    if (!result?.ok) {
      this.wall.innerHTML = ""
      const box = kel("div", "visitors-empty", { e: "Gagal memuat pengunjung profil." })
      const retry = kel("button", "visitors-btn", { e: "Coba Lagi" }) as HTMLButtonElement
      retry.onclick = () => void this.load()
      box.append(retry)
      this.wall.append(box)
      return
    }
    this.data = result.data as VisitorsData
    this.render()
  }

  private render(): void {
    if (!this.data) return
    const data = this.data
    this.wall.innerHTML = ""

    const hero = kel("div", "visitors-hero")
    hero.innerHTML = `<div class="visitors-hero-icon"><i class="fa-solid fa-eye"></i></div>`
    const heroText = kel("div", "visitors-hero-text")
    const heroTitle = kel("div", "visitors-hero-title")
    heroTitle.textContent = data.count > 0 ? `${data.count} orang mengunjungi profilmu` : "Belum ada pengunjung profil"
    const heroSub = kel("div", "visitors-hero-sub")
    heroSub.textContent = !data.settings.recordMine
      ? "Pencatatan pengunjung sedang dimatikan di privasimu."
      : data.locked
        ? "Tonton iklan singkat untuk melihat siapa saja mereka."
        : "Daftar terbuka. Ketuk pengunjung untuk membuka profilnya."
    heroText.append(heroTitle, heroSub)
    hero.append(heroText)
    this.wall.append(hero)

    this.wall.append(this.privacyCard())

    if (!data.settings.recordMine) {
      this.wall.append(kel("div", "visitors-empty", { e: "Nyalakan \"Catat pengunjung profil saya\" di atas supaya kunjungan berikutnya tercatat." }))
      return
    }
    if (data.count === 0) {
      this.wall.append(kel("div", "visitors-empty", { e: "Belum ada yang mengunjungi profilmu. Bagikan username-mu ke teman supaya mereka mampir." }))
      return
    }
    if (data.locked) {
      const lockedBox = kel("div", "visitors-locked")
      const blurList = kel("div", "visitors-blur-list")
      for (let i = 0; i < Math.min(4, data.count); i++) {
        const row = kel("div", "visitors-blur-row")
        row.innerHTML = `<span class="visitors-blur-avatar"></span><span class="visitors-blur-lines"><i></i><i></i></span>`
        blurList.append(row)
      }
      const lockNote = kel("div", "visitors-lock-note", {
        e: `<i class="fa-solid fa-lock"></i> Daftar pengunjung terkunci`
      })
      const watchBtn = kel("button", "visitors-btn visitors-watch", {
        e: `<i class="fa-solid fa-circle-play"></i> Tonton iklan untuk melihat`
      }) as HTMLButtonElement
      watchBtn.onclick = () => void this.watchAd(watchBtn)
      lockedBox.append(blurList, lockNote, watchBtn)
      this.wall.append(lockedBox)
      return
    }

    const list = kel("div", "visitors-list")
    data.visitors.forEach((item) => list.append(this.visitorRow(item)))
    this.wall.append(list)
    if (data.unlockUntil > Date.now()) {
      const mins = Math.max(1, Math.round((data.unlockUntil - Date.now()) / 60000))
      this.wall.append(kel("div", "visitors-until", { e: `Daftar terbuka sekitar ${mins} menit lagi. Setelah itu tonton iklan lagi untuk membuka.` }))
    }
  }

  private visitorRow(item: VisitorItem): HTMLDivElement {
    const row = kel("div", "visitors-row")
    const img = new Image()
    img.onerror = () => (img.src = "/assets/user.jpg?v=2")
    img.src = item.user.image ? `/file/user/${item.user.image}` : "/assets/user.jpg?v=2"
    img.alt = item.user.username
    const info = kel("div", "visitors-info")
    const name = kel("div", "visitors-name")
    name.textContent = item.user.displayname
    if (item.user.badges) setbadge(name, item.user.badges)
    const meta = kel("div", "visitors-meta")
    meta.textContent = `@${item.user.username} • ${relativeTime(item.ts)}`
    info.append(name, meta)
    const pill = moodPill(item.user.mood)
    if (pill) info.append(pill)
    const chev = kel("i", "fa-solid fa-chevron-right visitors-chev")
    row.append(img, info, chev)
    row.onclick = () => adap.swipe(new Profile({ user: item.user, classBefore: this }))
    return row
  }

  private privacyCard(): HTMLDivElement {
    const card = kel("div", "visitors-privacy")
    const title = kel("div", "visitors-privacy-title", { e: `<i class="fa-solid fa-shield-halved"></i> Privasi Pengunjung` })
    card.append(title)
    card.append(
      this.toggleRow(
        "showMine",
        "Tampilkan kunjungan saya",
        "Bila mati, namamu tidak tampil di daftar pengunjung profil orang lain."
      ),
      this.toggleRow(
        "recordMine",
        "Catat pengunjung profil saya",
        "Bila mati, kunjungan ke profilmu tidak dicatat dan daftar kosong."
      )
    )
    return card
  }

  private toggleRow(key: "showMine" | "recordMine", label: string, note: string): HTMLLabelElement {
    const row = kel("label", "visitors-toggle")
    const text = kel("span", "visitors-toggle-text")
    const labelEl = kel("span", "visitors-toggle-label")
    labelEl.textContent = label
    const noteEl = kel("small", "visitors-toggle-note")
    noteEl.textContent = note
    text.append(labelEl, noteEl)
    const switchWrap = kel("span", "ios-switch")
    const input = kel("input", null, { a: { type: "checkbox" } }) as HTMLInputElement
    input.checked = Boolean(this.data?.settings[key])
    const track = kel("span", "ios-track")
    switchWrap.append(input, track)
    row.append(text, switchWrap)
    input.onchange = async () => {
      input.disabled = true
      const result = await xhr.post("/x/profile/visitors/settings", { [key]: input.checked })
      input.disabled = false
      if (!result?.ok) {
        input.checked = !input.checked
        await modal.alert("Pengaturan privasi gagal disimpan. Periksa koneksi lalu coba lagi.")
        return
      }
      await this.load()
    }
    return row
  }

  private async watchAd(btn: HTMLButtonElement): Promise<void> {
    if (this.isLocked) return
    this.isLocked = true
    btn.disabled = true
    const start = await xhr.post("/x/profile/visitors/ad-start", {})
    if (!start?.ok) {
      this.isLocked = false
      btn.disabled = false
      await modal.alert("Iklan gagal dimulai. Periksa koneksi lalu coba lagi.")
      return
    }
    const nonce = start.data?.nonce as string
    const duration = Number(start.data?.duration) || 15
    this.playAd(duration, async () => {
      const done = await xhr.post("/x/profile/visitors/ad-complete", { nonce })
      this.isLocked = false
      if (!done?.ok) {
        await modal.alert("Iklan belum selesai ditonton. Tonton sampai habis untuk membuka daftar pengunjung.")
        await this.load()
        return
      }
      await this.load()
    })
  }

  // Iklan Adsterra dipasang langsung (script + container) hanya di
  // layar ini. Hitung mundur tidak bisa dilewati; tombol tutup
  // muncul sesudah selesai. Bila iklan tidak terisi dalam 10 detik
  // (adblock/offline/tidak ada tayangan), promo internal tampil
  // sebagai cadangan supaya pengguna tidak terkunci. Pengamatan
  // tetap jalan sampai layar ditutup, jadi iklan yang datang
  // terlambat tetap ditampilkan menggantikan cadangan.
  private playAd(duration: number, onDone: () => void): void {
    const overlay = kel("div", "visitors-ad")
    const card = kel("div", "visitors-ad-card")
    const badge = kel("div", "visitors-ad-badge", { e: "Iklan" })
    const countdown = kel("div", "visitors-ad-count")
    const adWrap = kel("div", "visitors-ad-wrap")
    const adLoading = kel("div", "visitors-ad-loading", {
      e: `<i class="fa-solid fa-circle-notch fa-spin"></i> Memuat iklan...`
    })
    const adContainer = document.createElement("div")
    adContainer.id = ADSTERRA_CONTAINER
    adContainer.className = "visitors-ad-container"
    // Urutan persis kode resmi Adsterra: script lalu container.
    // Script dibuat oleh loadAdScript di bawah supaya bisa dicoba
    // sekali lagi bila jaringan HP menggagalkan muatan pertama.
    adWrap.append(adLoading, adContainer)
    const fallbackNote = kel("div", "visitors-ad-fallback-note")
    fallbackNote.hidden = true
    const slideBox = kel("div", "visitors-ad-slide")
    slideBox.hidden = true
    const progressWrap = kel("div", "visitors-ad-progress")
    const progress = kel("div", "visitors-ad-bar")
    progressWrap.append(progress)
    const closeBtn = kel("button", "visitors-ad-close", { e: `<i class="fa-solid fa-xmark"></i> Tutup & Lihat Pengunjung` }) as HTMLButtonElement
    closeBtn.disabled = true
    card.append(badge, countdown, adWrap, fallbackNote, slideBox, progressWrap, closeBtn)
    overlay.append(card)
    document.body.append(overlay)

    let adFilled = false
    let fallbackShown = false
    let fallbackTimer = 0
    let retryTimer = 0
    const adScripts: HTMLScriptElement[] = []
    const showFallback = () => {
      if (adFilled || fallbackShown) return
      fallbackShown = true
      // Jangan pakai hidden: container yang display:none tingginya
      // nol, sehingga iklan yang datang terlambat tidak pernah
      // terdeteksi dan fallback terkunci selamanya. Kelas collapsed
      // menyembunyikan wadah secara visual tetapi container tetap
      // punya tinggi layout untuk dideteksi checkFilled.
      adWrap.classList.add("collapsed")
      slideBox.hidden = false
      fallbackNote.hidden = false
      fallbackNote.textContent = "Iklan tidak termuat. Tunggu hitung mundur selesai untuk melihat pengunjung."
    }
    const scheduleFallback = (ms: number) => {
      window.clearTimeout(fallbackTimer)
      fallbackTimer = window.setTimeout(showFallback, ms)
    }
    const checkFilled = () => {
      if (adFilled) return
      const rect = adContainer.getBoundingClientRect()
      const hasCreative = Boolean(
        adContainer.querySelector("img, iframe, video, a") ||
          (adContainer.textContent || "").trim().length > 0
      )
      if (adContainer.childElementCount === 0 || !hasCreative || rect.height < 10) return
      adFilled = true
      adLoading.hidden = true
      if (fallbackShown) {
        fallbackShown = false
        adWrap.classList.remove("collapsed")
        slideBox.hidden = true
        fallbackNote.hidden = true
      }
    }
    const observer = new MutationObserver(checkFilled)
    observer.observe(adContainer, { childList: true, subtree: true, attributes: true })
    const pollTimer = window.setInterval(checkFilled, 500)
    scheduleFallback(10000)
    const loadAdScript = (attempt: number) => {
      const adScript = document.createElement("script")
      adScript.async = true
      adScript.dataset.cfasync = "false"
      // Percobaan pertama memakai URL resmi persis. Bila gagal
      // dimuat (jaringan/DNS HP), coba sekali lagi dengan penanda
      // waktu supaya script benar-benar dieksekusi ulang dan tidak
      // berhenti di cache/guard muatan sebelumnya.
      adScript.src = attempt === 0 ? ADSTERRA_SCRIPT : `${ADSTERRA_SCRIPT}?rik_retry=${Date.now()}`
      adScript.onerror = () => {
        if (adFilled || attempt > 0) return
        scheduleFallback(10000)
        retryTimer = window.setTimeout(() => loadAdScript(1), 700)
      }
      adScripts.push(adScript)
      adWrap.insertBefore(adScript, adContainer)
    }
    loadAdScript(0)
    this.adCleanup = () => {
      observer.disconnect()
      window.clearInterval(pollTimer)
      window.clearTimeout(fallbackTimer)
      window.clearTimeout(retryTimer)
      adScripts.forEach((script) => script.remove())
      adContainer.remove()
    }

    let elapsed = 0
    const paint = () => {
      if (fallbackShown) {
        const slide = AD_SLIDES[Math.floor(elapsed / 3) % AD_SLIDES.length]
        slideBox.innerHTML = `<div class="visitors-ad-icon"><i class="fa-solid ${slide.icon}"></i></div>`
        const title = kel("div", "visitors-ad-title")
        title.textContent = slide.title
        const text = kel("div", "visitors-ad-text")
        text.textContent = slide.text
        slideBox.append(title, text)
      }
      const remaining = Math.max(0, duration - elapsed)
      countdown.textContent = remaining > 0 ? `Iklan selesai dalam ${remaining} detik` : "Iklan selesai"
      progress.style.width = `${Math.min(100, (elapsed / duration) * 100)}%`
      if (remaining <= 0) {
        closeBtn.disabled = false
        closeBtn.classList.add("ready")
      }
    }
    paint()
    this.adTimer = window.setInterval(() => {
      elapsed += 1
      paint()
      if (elapsed >= duration && this.adTimer) {
        window.clearInterval(this.adTimer)
        this.adTimer = null
      }
    }, 1000)
    closeBtn.onclick = () => {
      if (closeBtn.disabled) return
      this.adCleanup?.()
      this.adCleanup = null
      overlay.remove()
      onDone()
    }
  }

  update(): void | Promise<void> {}
  async destroy(instant?: boolean): Promise<void> {
    if (this.adTimer) window.clearInterval(this.adTimer)
    this.adTimer = null
    this.adCleanup?.()
    this.adCleanup = null
    document.querySelector(".visitors-ad")?.remove()
    this.el.classList.add("out")
    if (!instant) await modal.waittime()
    this.isLocked = false
    this.el.remove()
  }
  run(): void {
    userState.content = this
    this.createElement()
    epm().append(this.el)
    void this.load()
  }
}
