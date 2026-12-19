import { kel } from "../helper/kel"
import db from "./db"

// Kunci Chat dengan PIN — kunci tampilan di perangkat ini saja.
// PIN tidak pernah disimpan mentah: yang disimpan hash PBKDF2 + salt acak
// per akun (fallback hash berulang bila Web Crypto tidak tersedia).
// Daftar chat terkunci disimpan lokal per akun, jadi akun lain di browser
// yang sama tidak ikut terkunci/terbuka. Ini BUKAN enkripsi server dan
// bukan enkripsi end-to-end; pesan tetap tersimpan di server seperti biasa.

interface ChatLockData {
  salt: string
  hash: string
  pinLength: number
  locked: string[]
  fails: number
  lockedUntil: number
}

function storageKey(): string {
  return `rik_chat_lock_${db.me.id || "guest"}`
}

function load(): ChatLockData | null {
  try {
    const raw = localStorage.getItem(storageKey())
    if (!raw) return null
    const data = JSON.parse(raw) as ChatLockData
    if (!data || typeof data.hash !== "string" || !Array.isArray(data.locked)) return null
    return data
  } catch {
    return null
  }
}

function save(data: ChatLockData | null): void {
  try {
    if (!data) localStorage.removeItem(storageKey())
    else localStorage.setItem(storageKey(), JSON.stringify(data))
  } catch {
    /* penyimpanan penuh/diblokir: kunci hanya berlaku sesi ini */
  }
}

function randomSalt(): string {
  const bytes = new Uint8Array(16)
  if (window.crypto?.getRandomValues) window.crypto.getRandomValues(bytes)
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")
}

function hex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, "0")).join("")
}

async function hashPin(pin: string, salt: string): Promise<string> {
  const subtle = window.crypto?.subtle
  if (subtle) {
    try {
      const key = await subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveBits"])
      const bits = await subtle.deriveBits(
        { name: "PBKDF2", salt: new TextEncoder().encode(salt), iterations: 60000, hash: "SHA-256" },
        key,
        256
      )
      return "pbkdf2:" + hex(bits)
    } catch {
      /* lanjut ke fallback di bawah */
    }
  }
  // Fallback bila Web Crypto tidak tersedia (mis. konteks tidak aman):
  // hash FNV-1a diulang banyak kali dengan salt. Lebih lemah dari PBKDF2,
  // tapi PIN mentah tetap tidak pernah disimpan.
  let h1 = 0x811c9dc5
  let h2 = 0x01000193
  const text = salt + ":" + pin
  for (let round = 0; round < 20000; round++) {
    for (let i = 0; i < text.length; i++) {
      h1 ^= text.charCodeAt(i)
      h1 = Math.imul(h1, 0x01000193)
      h2 = Math.imul(h2 ^ h1, 0x85ebca6b)
    }
  }
  return "fnv:" + (h1 >>> 0).toString(16) + (h2 >>> 0).toString(16)
}

export function hasChatPin(): boolean {
  return Boolean(load())
}

export function isChatLocked(roomId: string): boolean {
  const data = load()
  return Boolean(data && data.locked.includes(roomId))
}

export function lockedChatCount(): number {
  return load()?.locked.length || 0
}

export async function setChatPin(pin: string): Promise<void> {
  const existing = load()
  const salt = randomSalt()
  save({
    salt,
    hash: await hashPin(pin, salt),
    pinLength: pin.length,
    locked: existing?.locked || [],
    fails: 0,
    lockedUntil: 0
  })
}

export function lockChatRoom(roomId: string): void {
  const data = load()
  if (!data || data.locked.includes(roomId)) return
  data.locked.push(roomId)
  save(data)
}

export function unlockChatRoom(roomId: string): void {
  const data = load()
  if (!data) return
  data.locked = data.locked.filter((id) => id !== roomId)
  save(data)
}

// Hapus PIN beserta semua kunci chat akun ini di perangkat ini.
export function resetChatLock(): void {
  save(null)
}

export type PinCheck = { ok: true } | { ok: false; cooldownSeconds: number }

export async function checkChatPin(pin: string): Promise<PinCheck> {
  const data = load()
  if (!data) return { ok: false, cooldownSeconds: 0 }
  const now = Date.now()
  if (data.lockedUntil > now) {
    return { ok: false, cooldownSeconds: Math.ceil((data.lockedUntil - now) / 1000) }
  }
  const hash = await hashPin(pin, data.salt)
  if (hash === data.hash) {
    data.fails = 0
    data.lockedUntil = 0
    save(data)
    return { ok: true }
  }
  data.fails = (data.fails || 0) + 1
  // Setelah 3 kali salah, jeda bertingkat supaya PIN tidak bisa ditebak cepat.
  if (data.fails >= 3) {
    const wait = Math.min(300, 15 * Math.pow(2, data.fails - 3))
    data.lockedUntil = now + wait * 1000
    save(data)
    return { ok: false, cooldownSeconds: wait }
  }
  save(data)
  return { ok: false, cooldownSeconds: 0 }
}

export function pinCooldownSeconds(): number {
  const data = load()
  if (!data || data.lockedUntil <= Date.now()) return 0
  return Math.ceil((data.lockedUntil - Date.now()) / 1000)
}

export function storedPinLength(): number {
  return load()?.pinLength || 0
}

/* ---------------- Layar PIN ---------------- */

export interface PinScreenOptions {
  title: string
  subtitle: string
  name?: string
  image?: string
  imageType?: "user" | "group"
  submitLabel: string
  // Bila diisi, PIN terkirim otomatis begitu panjangnya tercapai.
  autoSubmitLength?: number
  // Validasi PIN yang dimasukkan; kembalikan pesan error atau null bila benar.
  // Bila tidak diisi, layar hanya mengumpulkan PIN dan mengembalikannya.
  validate?: (pin: string) => Promise<string | null>
}

// Layar PIN layar penuh: titik PIN + keypad angka besar.
// Mengembalikan PIN yang lolos validasi, atau null bila dibatalkan.
export function showPinScreen(opts: PinScreenOptions): Promise<string | null> {
  return new Promise((resolve) => {
    document.querySelectorAll(".pin-lock-screen").forEach((el) => el.remove())
    let pin = ""
    let busy = false
    let cooldownTimer = 0

    const overlay = kel("div", "pin-lock-screen")
    const folder = opts.imageType === "group" ? "group" : "user"
    const avatar = opts.image
      ? `<img class="pin-avatar" src="/file/${folder}/${opts.image}" alt="" onerror="this.src='/assets/${folder}.jpg'" />`
      : `<div class="pin-avatar pin-avatar-icon"><i class="fa-solid fa-lock"></i></div>`
    overlay.innerHTML = `
      <div class="pin-aurora pin-aurora-a" aria-hidden="true"></div>
      <div class="pin-aurora pin-aurora-b" aria-hidden="true"></div>
      <div class="pin-aurora pin-aurora-c" aria-hidden="true"></div>
      <div class="pin-card">
        <button type="button" class="pin-cancel" aria-label="Batal"><i class="fa-solid fa-xmark"></i></button>
        <div class="pin-avatar-wrap">
          ${avatar}
          <span class="pin-lock-badge" aria-hidden="true"><i class="fa-solid fa-lock"></i></span>
        </div>
        ${opts.name ? `<div class="pin-name"></div>` : ""}
        <h2></h2>
        <p class="pin-subtitle"></p>
        <div class="pin-dots" aria-label="PIN"></div>
        <p class="pin-error" role="alert"></p>
        <div class="pin-keypad"></div>
        <button type="button" class="pin-submit" disabled></button>
      </div>`
    ;(overlay.querySelector("h2") as HTMLHeadingElement).textContent = opts.title
    ;(overlay.querySelector(".pin-subtitle") as HTMLParagraphElement).textContent = opts.subtitle
    const nameEl = overlay.querySelector(".pin-name") as HTMLDivElement | null
    if (nameEl && opts.name) nameEl.textContent = opts.name
    const dotsEl = overlay.querySelector(".pin-dots") as HTMLDivElement
    const errorEl = overlay.querySelector(".pin-error") as HTMLParagraphElement
    const submitBtn = overlay.querySelector(".pin-submit") as HTMLButtonElement
    submitBtn.textContent = opts.submitLabel
    const keypad = overlay.querySelector(".pin-keypad") as HTMLDivElement

    const paint = () => {
      const total = Math.max(4, pin.length)
      dotsEl.innerHTML = Array.from(
        { length: total },
        (_, i) => `<span class="pin-dot${i < pin.length ? " filled" : ""}${i === pin.length - 1 ? " pin-dot-pop" : ""}"></span>`
      ).join("")
      submitBtn.disabled = busy || pin.length < 4
      submitBtn.classList.toggle("pin-submit-ready", !busy && pin.length >= 4)
    }

    const close = (result: string | null) => {
      window.clearInterval(cooldownTimer)
      overlay.classList.add("out")
      window.setTimeout(() => overlay.remove(), 220)
      resolve(result)
    }

    const showError = (message: string) => {
      errorEl.textContent = message
      const card = overlay.querySelector(".pin-card") as HTMLDivElement
      card.classList.remove("pin-shake")
      dotsEl.classList.remove("pin-shake")
      void card.offsetWidth
      card.classList.add("pin-shake")
      dotsEl.classList.add("pin-shake")
      navigator.vibrate?.(60)
    }

    const submit = async () => {
      if (busy || pin.length < 4) return
      if (!opts.validate) return close(pin)
      busy = true
      paint()
      const error = await opts.validate(pin)
      busy = false
      if (!error) return close(pin)
      pin = ""
      paint()
      showError(error)
      startCooldownWatch()
    }

    const startCooldownWatch = () => {
      window.clearInterval(cooldownTimer)
      const tick = () => {
        const wait = pinCooldownSeconds()
        if (wait > 0) {
          errorEl.textContent = `Terlalu banyak PIN salah. Coba lagi dalam ${wait} detik.`
          keypad.classList.add("pin-disabled")
          submitBtn.disabled = true
        } else {
          keypad.classList.remove("pin-disabled")
          if (errorEl.textContent?.startsWith("Terlalu banyak")) errorEl.textContent = ""
          window.clearInterval(cooldownTimer)
          paint()
        }
      }
      tick()
      cooldownTimer = window.setInterval(tick, 500)
    }

    const press = (digit: string) => {
      if (busy || pinCooldownSeconds() > 0) return
      if (pin.length >= 6) return
      pin += digit
      errorEl.textContent = ""
      paint()
      if (opts.autoSubmitLength && pin.length === opts.autoSubmitLength) void submit()
    }

    const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "cancel", "0", "back"]
    keys.forEach((key) => {
      const btn = kel("button", "pin-key") as HTMLButtonElement
      btn.type = "button"
      if (key === "cancel") {
        btn.classList.add("pin-key-text")
        btn.textContent = "Batal"
        btn.onclick = () => close(null)
      } else if (key === "back") {
        btn.classList.add("pin-key-icon")
        btn.innerHTML = '<i class="fa-solid fa-delete-left"></i>'
        btn.setAttribute("aria-label", "Hapus angka")
        btn.onclick = () => {
          if (busy) return
          pin = pin.slice(0, -1)
          paint()
        }
      } else {
        btn.textContent = key
        btn.onclick = () => press(key)
      }
      keypad.append(btn)
    })

    ;(overlay.querySelector(".pin-cancel") as HTMLButtonElement).onclick = () => close(null)
    submitBtn.onclick = () => void submit()
    overlay.onkeydown = (event) => {
      if (/^[0-9]$/.test(event.key)) press(event.key)
      else if (event.key === "Backspace") {
        pin = pin.slice(0, -1)
        paint()
      } else if (event.key === "Enter") void submit()
      else if (event.key === "Escape") close(null)
    }
    overlay.tabIndex = -1
    document.body.append(overlay)
    paint()
    startCooldownWatch()
    window.setTimeout(() => overlay.focus(), 60)
  })
}

// Buat PIN baru: masukkan lalu konfirmasi. Menyimpan hash PIN.
// Mengembalikan true bila PIN berhasil dibuat.
export async function promptCreateChatPin(): Promise<boolean> {
  const first = await showPinScreen({
    title: "Buat PIN Kunci Chat",
    subtitle: "PIN 4–6 digit untuk membuka chat terkunci di perangkat ini. Jangan pakai PIN yang mudah ditebak.",
    submitLabel: "Lanjut"
  })
  if (!first) return false
  const second = await showPinScreen({
    title: "Konfirmasi PIN",
    subtitle: "Masukkan PIN yang sama sekali lagi.",
    submitLabel: "Simpan PIN",
    autoSubmitLength: first.length,
    validate: async (pin) => (pin === first ? null : "PIN tidak sama. Ulangi dari awal ya.")
  })
  if (!second) return false
  await setChatPin(first)
  return true
}

// Minta PIN untuk membuka chat terkunci. true bila PIN benar.
export async function promptVerifyChatPin(name?: string, image?: string, imageType?: "user" | "group"): Promise<boolean> {
  const result = await showPinScreen({
    title: "Chat Terkunci",
    subtitle: "Masukkan PIN untuk membuka chat ini.",
    name,
    image,
    imageType,
    submitLabel: "Buka Chat",
    autoSubmitLength: storedPinLength() || undefined,
    validate: async (pin) => {
      const check = await checkChatPin(pin)
      if (check.ok) return null
      if (check.cooldownSeconds > 0) return `Terlalu banyak PIN salah. Coba lagi dalam ${check.cooldownSeconds} detik.`
      return "PIN salah. Coba lagi ya."
    }
  })
  return Boolean(result)
}

// Minta PIN lama (untuk ganti/hapus PIN). true bila benar.
export async function promptVerifyOldPin(title: string): Promise<boolean> {
  const result = await showPinScreen({
    title,
    subtitle: "Masukkan PIN lama untuk melanjutkan.",
    submitLabel: "Lanjut",
    autoSubmitLength: storedPinLength() || undefined,
    validate: async (pin) => {
      const check = await checkChatPin(pin)
      if (check.ok) return null
      if (check.cooldownSeconds > 0) return `Terlalu banyak PIN salah. Coba lagi dalam ${check.cooldownSeconds} detik.`
      return "PIN salah. Coba lagi ya."
    }
  })
  return Boolean(result)
}
