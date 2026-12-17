import { kel } from "../../../helper/kel"
import xhr from "../../../helper/xhr"
import adap from "../../../main/adaptiveState"
import Profile from "../../content/Profile"
import setbadge from "../../../helper/setbadge"

type NearbyUser = {
  id: string
  username: string
  displayname: string
  image?: string
  bio?: string
  mood?: string
  badges?: number[]
  distanceKm: number
  updatedAt?: number
}

export default class NearbyUsers {
  private overlay: HTMLDivElement
  private body: HTMLDivElement
  private radius = 10
  run(): void {
    this.overlay = kel("div", "nearby-overlay")
    this.body = kel("div", "nearby-sheet")
    this.overlay.append(this.body)
    this.overlay.onclick = (event) => {
      if (event.target === this.overlay) this.close()
    }
    document.body.append(this.overlay)
    this.renderIntro()
  }
  private close(): void {
    this.overlay.remove()
  }
  private header(): HTMLDivElement {
    const head = kel("div", "nearby-head")
    head.innerHTML = `<div><h2>Pengguna Sekitar</h2><p>Temukan pengguna Rik Free Chat di dekatmu</p></div>`
    const close = kel("button", "nearby-close", { e: '<i class="fa-solid fa-xmark"></i>' }) as HTMLButtonElement
    close.type = "button"
    close.onclick = () => this.close()
    head.append(close)
    return head
  }
  private renderIntro(message = ""): void {
    this.body.innerHTML = ""
    const content = kel("div", "nearby-content")
    content.innerHTML = `
      <div class="nearby-hero"><i class="fa-solid fa-location-dot"></i></div>
      <p class="nearby-note">Lokasi hanya dibagikan jika kamu mengaktifkannya dan tetap tampil sampai kamu menyembunyikannya. Pengguna lain hanya melihat jarak perkiraan, bukan titik lokasi atau alamatmu.</p>
      <div class="nearby-label">Radius pencarian</div>
      <div class="nearby-radii"></div>
      ${message ? `<p class="nearby-message"></p>` : ""}
      <button type="button" class="nearby-primary"><i class="fa-solid fa-crosshairs"></i> Aktifkan & Cari Sekitar</button>
      <button type="button" class="nearby-off">Sembunyikan Lokasiku</button>`
    if (message) {
      const msg = content.querySelector(".nearby-message") as HTMLParagraphElement
      msg.textContent = message
    }
    const radii = content.querySelector(".nearby-radii") as HTMLDivElement
    ;[1, 5, 10, 25, 50].forEach((radius) => {
      const btn = kel("button", radius === this.radius ? "selected" : "", { e: `${radius} km` }) as HTMLButtonElement
      btn.type = "button"
      btn.onclick = () => {
        this.radius = radius
        this.renderIntro(message)
      }
      radii.append(btn)
    })
    ;(content.querySelector(".nearby-primary") as HTMLButtonElement).onclick = () => this.search()
    ;(content.querySelector(".nearby-off") as HTMLButtonElement).onclick = async () => {
      localStorage.removeItem("rik_nearby_enabled")
      await xhr.post("/x/account/nearby/off", {})
      this.renderIntro("Lokasimu sudah disembunyikan dari Pengguna Sekitar.")
    }
    this.body.append(this.header(), content)
    this.body.scrollTop = 0
  }
  private search(): void {
    if (!navigator.geolocation) {
      this.renderIntro("Perangkat atau browser ini tidak mendukung lokasi.")
      return
    }
    this.body.innerHTML = ""
    const loading = kel("div", "nearby-loading")
    loading.innerHTML = `<i class="fa-solid fa-location-dot"></i><b>Mencari pengguna sekitar…</b><p>Izinkan akses lokasi saat diminta.</p>`
    this.body.append(this.header(), loading)
    this.body.scrollTop = 0
    navigator.geolocation.getCurrentPosition(
      async (position) => {
        const result = await xhr.post("/x/account/nearby", {
          lat: position.coords.latitude,
          lng: position.coords.longitude,
          radiusKm: this.radius,
          visible: true
        })
        if (result?.ok) localStorage.setItem("rik_nearby_enabled", "1")
        if (!result?.ok) {
          this.renderIntro("Gagal mencari pengguna sekitar. Coba lagi ya.")
          return
        }
        this.renderResults(result.data?.users || [])
      },
      () => this.renderIntro("Izin lokasi ditolak atau lokasi tidak ditemukan. Aktifkan izin lokasi untuk memakai fitur ini."),
      { enableHighAccuracy: false, timeout: 15000, maximumAge: 300000 }
    )
  }
  private renderResults(users: NearbyUser[]): void {
    this.body.innerHTML = ""
    const content = kel("div", "nearby-content")
    const summary = kel("p", "nearby-summary")
    summary.textContent = users.length
      ? `${users.length} pengguna ditemukan dalam radius ${this.radius} km.`
      : `Belum ada pengguna lain yang membagikan lokasi dalam radius ${this.radius} km. Coba radius yang lebih besar.`
    content.append(summary)
    users.forEach((user) => {
      const row = kel("button", "nearby-user") as HTMLButtonElement
      row.type = "button"
      const img = document.createElement("img")
      img.loading = "lazy"
      img.decoding = "async"
      img.src = user.image ? `/file/user/${user.image}` : "/assets/user.jpg?v=2"
      img.onerror = () => (img.src = "/assets/user.jpg?v=2")
      img.alt = user.username
      const text = kel("span", "nearby-user-text")
      const name = kel("b")
      name.textContent = user.displayname
      setbadge(name, user.badges || [])
      const detail = kel("small")
      const age = user.updatedAt ? Date.now() - user.updatedAt : 0
      const ageText = age < 60 * 60 * 1000 ? "baru saja" : age < 24 * 60 * 60 * 1000 ? `${Math.floor(age / (60 * 60 * 1000))} jam lalu` : `${Math.floor(age / (24 * 60 * 60 * 1000))} hari lalu`
      detail.textContent = `${user.mood ? `${user.mood} · ` : ""}@${user.username} · sekitar ${user.distanceKm < 1 ? "kurang dari 1" : user.distanceKm} km · lokasi ${ageText}`
      text.append(name, detail)
      const arrow = kel("i", "fa-solid fa-chevron-right")
      row.append(img, text, arrow)
      row.onclick = () => {
        this.close()
        adap.swipe(new Profile({ user }))
      }
      content.append(row)
    })
    const again = kel("button", "nearby-primary", { e: '<i class="fa-solid fa-rotate"></i> Cari Lagi' }) as HTMLButtonElement
    again.type = "button"
    again.onclick = () => this.renderIntro()
    content.append(again)
    this.body.append(this.header(), content)
    this.body.scrollTop = 0
  }
}
