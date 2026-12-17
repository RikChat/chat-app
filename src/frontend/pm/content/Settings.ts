import modal from "../../helper/modal"
import userState from "../../main/userState"
import { PrimaryClass } from "../../types/userState.types"
import { epm, kel, qutor } from "../../helper/kel"
import { klang, lang } from "../../helper/lang"
import { Languages } from "../../types/helper.types"
import adap from "../../main/adaptiveState"
import { disableNotifications, enableNotifications, nativeBridge, notificationStatus, NotificationStatus } from "../../manager/notifications"
import notip from "../../helper/notip"
import { WALLPAPER_PRESETS, currentWallpaper, setWallpaper, wallpaperFromFile } from "../../manager/wallpaper"
import ProfileVisitors from "./ProfileVisitors"

function SelectLang() {
  return {
    ic: "language",
    msg: lang.SET_LANGUAGE || "Bahasa",
    items: [
      { id: "id", label: "Bahasa Indonesia", activated: klang.currLang === "id" },
      { id: "en", label: "English", activated: klang.currLang === "en" }
    ]
  }
}

function themeLabel(): string {
  if (userState.color === "dark") return lang.SET_COLOR_DARK
  if (userState.color === "light") return lang.SET_COLOR_LIGHT
  return lang.SET_THEME_SYSTEM || "Ikuti Sistem"
}

function SelectColor() {
  return {
    ic: "palette",
    msg: lang.SET_CHOOSE_COLOR,
    items: [
      { id: "system", label: lang.SET_THEME_SYSTEM || "Ikuti Sistem", activated: userState.color === "system" },
      { id: "light", label: lang.SET_COLOR_LIGHT, activated: userState.color === "light" },
      { id: "dark", label: lang.SET_COLOR_DARK, activated: userState.color === "dark" }
    ]
  }
}

const notiflist: { id: string; label: string; icon: string; tone: string }[] = [
  { id: "a01", label: "SET_NEW_CHAT", icon: "fa-comment", tone: "tone-violet" },
  { id: "a02", label: "SET_FRIEND_REQ", icon: "fa-user-plus", tone: "tone-green" },
  { id: "a03", label: "SET_VCALL", icon: "fa-phone", tone: "tone-orange" }
]

export default class Settings implements PrimaryClass {
  readonly role: string
  king: "center" | "content"
  isLocked: boolean
  private el: HTMLDivElement
  private btnBack: HTMLDivElement
  classBefore?: PrimaryClass
  constructor() {
    this.king = "content"
    this.role = "settings"
    this.isLocked = false
  }
  createElement() {
    this.el = kel("div", "Account pmcontent SettingsPage")
    const langNow = SelectLang().items.find((k) => k.activated)?.label || "Bahasa Indonesia"
    this.el.innerHTML = `
    <div class="top">
      <div class="btn btn-back"><i class="fa-solid fa-chevron-left fa-fw"></i></div>
      <div class="sect-title">${lang.APP_SETTINGS}</div>
    </div>
    <div class="wall">
      <div class="set-group">
        <button type="button" class="set-row btn-lang">
          <span class="set-ic tone-blue"><i class="fa-solid fa-language"></i></span>
          <span class="set-label">${lang.SET_LANGUAGE || "Bahasa"}</span>
          <span class="set-value val-lang">${langNow}</span>
          <i class="fa-solid fa-chevron-right set-chev"></i>
        </button>
        <button type="button" class="set-row btn-color">
          <span class="set-ic tone-violet"><i class="fa-solid fa-circle-half-stroke"></i></span>
          <span class="set-label">${lang.SET_COLOR}</span>
          <span class="set-value val-color">${themeLabel()}</span>
          <i class="fa-solid fa-chevron-right set-chev"></i>
        </button>
        <button type="button" class="set-row btn-wallpaper">
          <span class="set-ic tone-pink"><i class="fa-solid fa-image"></i></span>
          <span class="set-label">Wallpaper Chat</span>
          <span class="set-value val-wallpaper"></span>
          <i class="fa-solid fa-chevron-right set-chev"></i>
        </button>
      </div>
      <div class="set-caption">${lang.SET_IAP_NOTIF}</div>
      <div class="set-group usernotif"></div>
      <div class="set-caption push-caption">${nativeBridge() ? "Notifikasi Aplikasi" : lang.SET_WEB_PUSH}</div>
      <div class="set-group">
        <label class="set-row set-row-switch" for="push-notif">
          <span class="set-ic tone-violet"><i class="fa-solid fa-bell"></i></span>
          <span class="set-label">${nativeBridge() ? "Notifikasi saat aplikasi ditutup" : "Notifikasi saat web ditutup"}</span>
          <span class="ios-switch"><input type="checkbox" id="push-notif" /><span class="ios-track"></span></span>
        </label>
      </div>
      <div class="set-caption">Privasi & Keamanan</div>
      <div class="set-group">
        <button type="button" class="set-row btn-privacy">
          <span class="set-ic tone-green"><i class="fa-solid fa-shield-halved"></i></span>
          <span class="set-label">Privasi & Keamanan</span>
          <span class="set-value">Izin & data</span>
          <i class="fa-solid fa-chevron-right set-chev"></i>
        </button>
        <button type="button" class="set-row btn-visitors">
          <span class="set-ic tone-pink"><i class="fa-solid fa-eye"></i></span>
          <span class="set-label">Pengunjung Profil</span>
          <span class="set-value">Privasi & iklan</span>
          <i class="fa-solid fa-chevron-right set-chev"></i>
        </button>
      </div>
      <div class="chp dev-about">
        <div class="dev-badge"><i class="fa-solid fa-code"></i></div>
        <div class="dev-name">Thoriq Ichsani</div>
        <div class="dev-place">Temanggung, Jawa Tengah, Indonesia</div>
        <div class="dev-app">RIK FREE CHAT — TENTANG DEVELOPER</div>
      </div>
    </div>`
    this.btnBack = this.el.querySelector(".btn-back") as HTMLDivElement
  }
  writeSettings() {
    const enotif = this.el.querySelector(".usernotif")
    if (!enotif) return
    enotif.innerHTML = ""
    notiflist.forEach((nf) => {
      const row = kel("label", "set-row set-row-switch")
      row.setAttribute("for", nf.id)
      row.innerHTML = `
        <span class="set-ic ${nf.tone}"><i class="fa-solid ${nf.icon}"></i></span>
        <span class="set-label">${lang[nf.label]}</span>
        <span class="ios-switch"><input type="checkbox" id="${nf.id}" name="${nf.id}" ${userState.notif[nf.id] ? "checked" : ""} /><span class="ios-track"></span></span>`
      const inp = row.querySelector("input") as HTMLInputElement
      inp.onchange = () => {
        userState.notif[nf.id] = Number(inp.checked)
        userState.save()
      }
      enotif.append(row)
    })
  }
  btnListener() {
    this.btnBack.onclick = () => adap.swipe(this.classBefore)
    const btnLang = qutor(".btn-lang", this.el)
    if (btnLang)
      btnLang.onclick = async () => {
        if (this.isLocked) return
        this.isLocked = true
        const selLang = await modal.select(SelectLang())
        if (!selLang || selLang === klang.currLang) {
          this.isLocked = false
          return
        }
        klang.currLang = selLang as Languages
        klang.save()
        document.documentElement.setAttribute("lang", selLang)
        document.documentElement.lang = selLang
        await modal.alert(lang.SET_CHOOSE_LANG_DONE)
        modal.loading(
          new Promise((resolve) => {
            setTimeout(resolve, 2000)
            setTimeout(() => window.location.reload(), 500)
          })
        )
        this.isLocked = false
      }
    const btnColor = qutor(".btn-color", this.el)
    if (btnColor)
      btnColor.onclick = async () => {
        if (this.isLocked) return
        this.isLocked = true
        const selColor = await modal.select(SelectColor())
        if (selColor === "dark" || selColor === "light" || selColor === "system") {
          userState.color = selColor
          userState.save()
          userState.applyTheme()
          const val = qutor(".val-color", this.el)
          if (val) val.textContent = themeLabel()
        }
        this.isLocked = false
      }
    const wallpaperValue = qutor(".val-wallpaper", this.el)
    const paintWallpaper = () => {
      const current = currentWallpaper()
      if (wallpaperValue) wallpaperValue.textContent = WALLPAPER_PRESETS.find((item) => item.id === current)?.label || "Foto Sendiri"
    }
    paintWallpaper()
    const btnWallpaper = qutor(".btn-wallpaper", this.el)
    if (btnWallpaper) btnWallpaper.onclick = () => {
      const overlay = kel("div", "wallpaper-picker")
      overlay.innerHTML = `<div class="wallpaper-sheet"><div class="wallpaper-head"><b>Wallpaper Chat</b><button type="button" class="wallpaper-close"><i class="fa-solid fa-xmark"></i></button></div><p>Pilih warna, gradasi, atau foto dari galeri. Wallpaper berlaku untuk semua ruang chat di perangkat ini.</p><div class="wallpaper-grid"></div><label class="wallpaper-upload"><i class="fa-solid fa-image"></i> Pilih Foto dari Galeri<input type="file" accept="image/*" hidden></label><button type="button" class="wallpaper-reset">Kembalikan ke Bawaan</button></div>`
      const grid = overlay.querySelector(".wallpaper-grid") as HTMLDivElement
      WALLPAPER_PRESETS.forEach((preset) => {
        const btn = kel("button", "wallpaper-option")
        btn.type = "button"
        btn.innerHTML = `<span class="wallpaper-preview"></span><small>${preset.label}</small>`
        const preview = btn.querySelector(".wallpaper-preview") as HTMLSpanElement
        preview.style.background = preset.value || "var(--ios-room-bg)"
        if (currentWallpaper() === preset.id) btn.classList.add("selected")
        btn.onclick = () => { setWallpaper(preset.id); paintWallpaper(); overlay.remove(); notip({ ic:"image", a:"Wallpaper diganti", b:preset.label, c:"4" }) }
        grid.append(btn)
      })
      const input = overlay.querySelector("input") as HTMLInputElement
      input.onchange = async () => {
        const file = input.files?.[0]
        if (!file) return
        try {
          const data = await wallpaperFromFile(file)
          if (!setWallpaper(data)) throw new Error("storage")
          paintWallpaper(); overlay.remove(); notip({ ic:"image", a:"Wallpaper diganti", b:"Foto dari galeri", c:"4" })
        } catch { notip({ ic:"triangle-exclamation", a:"Wallpaper gagal", b:"Coba foto lain yang lebih kecil.", c:"4" }) }
      }
      ;(overlay.querySelector(".wallpaper-close") as HTMLButtonElement).onclick = () => overlay.remove()
      ;(overlay.querySelector(".wallpaper-reset") as HTMLButtonElement).onclick = () => { setWallpaper("default"); paintWallpaper(); overlay.remove() }
      overlay.onclick = (event) => { if (event.target === overlay) overlay.remove() }
      document.body.append(overlay)
    }
    const btnVisitors = qutor(".btn-visitors", this.el)
    if (btnVisitors) btnVisitors.onclick = () => adap.swipe(new ProfileVisitors({ classBefore: this }))
    const btnPrivacy = qutor(".btn-privacy", this.el)
    if (btnPrivacy) btnPrivacy.onclick = () => {
      const overlay = kel("div", "privacy-picker")
      overlay.innerHTML = `<div class="privacy-sheet">
        <div class="privacy-head"><div><h2>Privasi & Keamanan</h2><p>Izin hanya dipakai sesuai fitur yang kamu gunakan.</p></div><button type="button" class="privacy-close" aria-label="Tutup"><i class="fa-solid fa-xmark"></i></button></div>
        <div class="privacy-hero"><i class="fa-solid fa-shield-halved"></i></div>
        <div class="privacy-list">
          <section><h3><i class="fa-solid fa-location-dot"></i> Lokasi</h3><p>Hanya untuk Pengguna Sekitar dan hanya tampil jika kamu mengaktifkannya sendiri. Pengguna lain melihat jarak perkiraan, bukan alamat atau titik lokasi persis. Berhenti tampil kapan saja lewat tombol <b>Sembunyikan Lokasiku</b>.</p></section>
          <section><h3><i class="fa-solid fa-camera"></i> Kamera & mikrofon</h3><p>Untuk panggilan video, pesan suara, dan mengambil foto atau video yang kamu pilih.</p></section>
          <section><h3><i class="fa-solid fa-image"></i> Foto & media</h3><p>Untuk foto profil, Story, serta gambar atau video yang kamu kirim.</p></section>
          <section><h3><i class="fa-solid fa-bell"></i> Notifikasi</h3><p>Untuk memberi tahu pesan, permintaan teman, komentar, dan panggilan masuk.</p></section>
          <section><h3><i class="fa-solid fa-lock"></i> Akun & data</h3><p>Koneksi memakai HTTPS dan password disimpan dalam bentuk hash, bukan teks biasa. Jangan membagikan password atau kode verifikasi kepada siapa pun, termasuk orang yang mengaku admin.</p></section>
          <section><h3><i class="fa-solid fa-download"></i> Link resmi</h3><p>Unduh aplikasi hanya dari <b>chat-app-sigma-pearl.vercel.app</b>. Android dapat menampilkan pemeriksaan keamanan untuk aplikasi dari luar Play Store.</p></section>
        </div>
        <a class="privacy-full" href="/privacy" target="_blank" rel="noopener">Baca Kebijakan Privasi Lengkap</a>
      </div>`
      ;(overlay.querySelector(".privacy-close") as HTMLButtonElement).onclick = () => overlay.remove()
      overlay.onclick = (event) => { if (event.target === overlay) overlay.remove() }
      document.body.append(overlay)
    }
    const pushInput = this.el.querySelector("#push-notif") as HTMLInputElement | null
    const pushCaption = qutor(".push-caption", this.el)
    const paintPush = (status: NotificationStatus) => {
      const active = status === "active" || status === "native-active"
      if (pushInput) pushInput.checked = active
      if (pushCaption) {
        const base = nativeBridge() ? "Notifikasi Aplikasi" : lang.SET_WEB_PUSH
        const state =
          status === "active" || status === "native-active"
            ? "Aktif"
            : status === "denied"
              ? "Ditolak"
              : status === "unsupported"
                ? "Tidak didukung"
                : "Nonaktif"
        pushCaption.textContent = `${base} — ${state}`
      }
    }
    void notificationStatus()
      .then(paintPush)
      .catch(() => paintPush("inactive"))
    if (pushInput) {
      pushInput.onchange = async () => {
        pushInput.disabled = true
        try {
          const status = pushInput.checked ? await enableNotifications() : await disableNotifications()
          paintPush(status)
          if (pushInput.checked && status !== "active" && status !== "native-active") {
            notip({
              ic: "bell-slash",
              a: "Notifikasi belum aktif",
              b:
                status === "denied"
                  ? "Izin notifikasi ditolak. Aktifkan dari pengaturan browser/HP."
                  : status === "unsupported"
                    ? "Browser ini belum mendukung notifikasi push."
                    : "Ketuk lagi untuk memberi izin notifikasi.",
              c: "4"
            })
          }
        } catch {
          paintPush("inactive")
        } finally {
          pushInput.disabled = false
        }
      }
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
    this.writeSettings()
    this.btnListener()
  }
}
