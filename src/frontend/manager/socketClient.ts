import { IAccountB } from "../../backend/types/account.types"
import { IZender } from "../../backend/types/validate.types"
import { eroot, kel } from "../helper/kel"
import { lang } from "../helper/lang"
import { flushQueue } from "../helper/offlineQueue"
import xhr from "../helper/xhr"
import peerConfiguration from "../main/peerConfig"
import processClient from "../main/processClient"
import ForceClose from "../pages/ForceClose"
import db from "./db"
import { refreshPresence, startPresence } from "./presence"
import { startNotifications } from "./notifications"
import { initSoundUnlock } from "./sounds"
import { markRealtimeSeen, setRealtimeSocketConnected, startRealtime, wakeRealtime } from "./realtime"

// Koneksi dibuat senyap: WebSocket Vercel memang berganti berkala, jadi
// putus singkat bukan kejadian yang perlu diumumkan. Selama socket
// menyambung ulang, polling event + HTTP + antrean offline tetap jalan,
// layar tidak dikunci, modal tidak ditutup, dan panggilan WebRTC yang
// sedang berjalan tidak disentuh. Pengguna hanya diberi tahu bila
// koneksi benar-benar hilang cukup lama.
const QUIET_BANNER_AFTER_MS = 25000
const SOCKET_OPEN_TIMEOUT_MS = 12000
const SESSION_CHECK_TIMEOUT_MS = 12000
const PING_EVERY_MS = 25000
const PONG_DEAD_AFTER_MS = 75000
const CALL_SIGNAL_TYPES = ["offer", "answer", "candidate", "upgrade", "upgrade-answer", "hangup", "reject"]

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms))
}

export class SocketClient {
  ws?: WebSocket
  id?: string
  host?: string
  attemp: number
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private pendingSignals: Array<{ data: any; expiresAt: number }>
  private reconnecting: Promise<void> | null = null
  private stopped = false
  private generation = 0
  private offlineSince = 0
  private bannerTimer: number | undefined
  private banner: HTMLDivElement | null = null
  private pingTimer: number | undefined
  private lastHeardAt = 0
  private listenersReady = false
  private versionNoticeShown = false

  constructor() {
    this.attemp = 0
    this.pendingSignals = []
  }

  private ensureBrowserListeners(): void {
    if (this.listenersReady) return
    this.listenersReady = true
    window.addEventListener("offline", () => {
      this.noteDisconnected()
      // Socket yang masih terlihat terbuka saat jaringan hilang tidak
      // berguna; tutup agar jalur reconnect senyap yang mengambil alih.
      try {
        this.ws?.close()
      } catch {
        // Abaikan: handler close/reconnect tetap berjalan.
      }
    })
    window.addEventListener("online", () => {
      wakeRealtime()
      void flushQueue()
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) void this.reconnect()
    })
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState !== "visible") return
      wakeRealtime()
      if (this.ws?.readyState === WebSocket.OPEN) this.sendPing()
      else void this.reconnect()
    })
  }

  private noteDisconnected(): void {
    setRealtimeSocketConnected(false)
    wakeRealtime()
    if (!this.offlineSince) this.offlineSince = Date.now()
    if (this.banner || this.bannerTimer) return
    const elapsed = Date.now() - this.offlineSince
    const delay = Math.max(0, QUIET_BANNER_AFTER_MS - elapsed)
    this.bannerTimer = window.setTimeout(() => {
      this.bannerTimer = undefined
      if (this.ws?.readyState === WebSocket.OPEN) return
      this.showQuietBanner()
    }, delay)
  }

  private noteConnected(): void {
    this.offlineSince = 0
    this.attemp = 0
    setRealtimeSocketConnected(true)
    if (this.bannerTimer) {
      window.clearTimeout(this.bannerTimer)
      this.bannerTimer = undefined
    }
    this.hideQuietBanner()
    wakeRealtime()
    refreshPresence()
    void flushQueue()
  }

  private showQuietBanner(): void {
    if (this.banner) return
    const el = kel("div", "connection-quiet")
    el.setAttribute("role", "status")
    el.innerHTML =
      '<span class="connection-quiet-dot" aria-hidden="true"></span>' +
      "<span>Koneksi sedang lemah. Pesan tetap tersimpan dan akan terkirim otomatis.</span>"
    eroot().append(el)
    this.banner = el
    window.requestAnimationFrame(() => el.classList.add("show"))
  }

  private hideQuietBanner(): void {
    if (!this.banner) return
    const el = this.banner
    this.banner = null
    el.classList.remove("show")
    window.setTimeout(() => el.remove(), 260)
  }

  private stopPing(): void {
    if (this.pingTimer) window.clearInterval(this.pingTimer)
    this.pingTimer = undefined
  }

  private sendPing(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return
    try {
      this.ws.send(JSON.stringify({ type: "ping", identifier: "rikfreechat" }))
    } catch {
      try {
        this.ws.close()
      } catch {
        // Handler close akan reconnect senyap.
      }
    }
  }

  private startPing(ws: WebSocket): void {
    this.stopPing()
    this.lastHeardAt = Date.now()
    this.pingTimer = window.setInterval(() => {
      if (this.ws !== ws || ws.readyState !== WebSocket.OPEN) return
      if (Date.now() - this.lastHeardAt > PONG_DEAD_AFTER_MS) {
        try {
          ws.close()
        } catch {
          // Handler close akan reconnect senyap.
        }
        return
      }
      this.sendPing()
    }, PING_EVERY_MS)
  }

  private openSocket(): Promise<boolean> {
    if (!this.id || !this.host) return Promise.resolve(false)
    const generation = ++this.generation
    const ws = new WebSocket(`ws${window.location.protocol === "https:" ? "s" : ""}://${this.host}?id=${this.id}`)
    this.ws = ws

    return new Promise<boolean>((resolve) => {
      let settled = false
      const finish = (ok: boolean) => {
        if (settled) return
        settled = true
        window.clearTimeout(openTimer)
        resolve(ok)
      }
      const openTimer = window.setTimeout(() => {
        try {
          ws.close()
        } catch {
          // Dianggap gagal; reconnect berikutnya memakai backoff.
        }
        finish(false)
      }, SOCKET_OPEN_TIMEOUT_MS)

      ws.addEventListener("open", () => {
        if (generation !== this.generation) {
          try {
            ws.close()
          } catch {
            // Socket lama yang sudah digantikan.
          }
          finish(false)
          return
        }
        this.lastHeardAt = Date.now()
        this.startPing(ws)
        this.noteConnected()
        const now = Date.now()
        const queued = this.pendingSignals.splice(0).filter((item) => item.expiresAt > now)
        queued.forEach((item) => this.send(item.data))
        finish(true)
      })
      ws.addEventListener("message", (data: MessageEvent) => {
        if (generation !== this.generation) return
        this.lastHeardAt = Date.now()
        try {
          const msg = JSON.parse(data.data.toString()) as IZender
          if (msg.type === "pong") return
          markRealtimeSeen(msg.key ? String(msg.key) : undefined)
          processClient.run(msg.type, msg)
        } catch (err) {
          console.error(err)
        }
      })
      ws.addEventListener("error", () => {
        // Error selalu diikuti close; jangan tampilkan apa pun ke pengguna.
        finish(false)
      })
      ws.addEventListener(
        "close",
        () => {
          const wasCurrent = generation === this.generation && this.ws === ws
          if (wasCurrent) {
            this.ws = undefined
            this.stopPing()
          }
          finish(false)
          if (!wasCurrent || this.stopped) return
          // Penting: jangan kunci layar, jangan tutup modal, dan jangan
          // hancurkan panggilan/masuk panggilan hanya karena socket berganti.
          this.noteDisconnected()
          void this.reconnect()
        },
        { once: true }
      )
    })
  }

  destroy(): void {
    this.stopped = true
    this.generation++
    this.stopPing()
    if (this.bannerTimer) window.clearTimeout(this.bannerTimer)
    this.bannerTimer = undefined
    this.hideQuietBanner()
    try {
      this.ws?.close()
    } catch {
      // Sudah tertutup.
    }
    this.ws = undefined
  }

  reconnect(): Promise<void> {
    if (this.stopped) return Promise.resolve()
    if (this.ws?.readyState === WebSocket.OPEN) return Promise.resolve()
    if (this.reconnecting) return this.reconnecting
    this.reconnecting = this.reconnectLoop().finally(() => {
      this.reconnecting = null
    })
    return this.reconnecting
  }

  private async reconnectLoop(): Promise<void> {
    this.noteDisconnected()
    while (!this.stopped && this.ws?.readyState !== WebSocket.OPEN) {
      this.attemp++
      // Percobaan pertama hampir langsung (putus normal Vercel), lalu
      // backoff halus + jitter agar tidak reconnect beruntun/menyerbu server.
      const base = this.attemp === 1 ? 450 : Math.min(15000, 900 * 2 ** Math.min(this.attemp - 2, 4))
      const jitter = Math.floor(Math.random() * Math.min(700, base * 0.45))
      await wait(base + jitter)
      if (this.stopped || this.ws?.readyState === WebSocket.OPEN) return
      if (!navigator.onLine) continue

      // Minta ID socket baru. Respons ini juga menyegarkan data akun/chat,
      // tetapi UI tidak dibangun ulang dan tidak dikunci.
      const reconnectUser = await xhr.get(`/x/auth/isUser?t=${Date.now()}`, SESSION_CHECK_TIMEOUT_MS).catch(() => null)
      if (!reconnectUser?.ok || !reconnectUser.data?.socket) continue

      if (reconnectUser.data?.v && db.version && reconnectUser.data.v !== db.version && !this.versionNoticeShown) {
        this.versionNoticeShown = true
        new ForceClose({
          msg_1: '<i class="fa-solid fa-screwdriver-wrench"></i>',
          msg_2: lang.CLOUD_OUTDATED,
          action_url: "/app",
          action_text: "UPDATE APP"
        })
        return
      }

      this.applyAccount(reconnectUser.data, true)
      const opened = await this.openSocket()
      if (opened) return
    }
  }

  close(): void {
    try {
      this.ws?.close()
    } catch {
      // Handler close akan reconnect senyap kecuali destroy() dipanggil.
    }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  send(data: any): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify({ ...data, identifier: "rikfreechat" }))
        return
      } catch {
        // Jatuh ke antrean sinyal di bawah.
      }
    }
    // Signaling panggilan jangan hilang hanya karena WebSocket sedang
    // menyambung ulang sesaat; antrekan maksimal 30 detik. Polling event
    // tetap membawa sinyal masuk dari lawan selama socket putus.
    if (CALL_SIGNAL_TYPES.includes(data?.type)) {
      this.pendingSignals.push({ data, expiresAt: Date.now() + 30000 })
      if (this.pendingSignals.length > 100) this.pendingSignals.splice(0, this.pendingSignals.length - 100)
      void this.reconnect()
    }
  }

  private applyAccount(s: IAccountB, preserveLocal = false): void {
    if (s.socket) {
      this.id = s.socket.id
      this.host = s.socket.host
    }
    // Saat reconnect jangan timpa state chat lokal yang sedang dipakai
    // layar/room terbuka; event polling menutup pesan yang masuk selama
    // socket putus, jadi tidak ada render ulang atau duplikat mendadak.
    if (s.me && (!preserveLocal || !db.me?.id)) db.me = s.me
    if (s.c && (!preserveLocal || !db.c?.length)) db.c = s.c
    if (s.v) db.version = s.v
    // Jangan timpa STUN publik bawaan dengan config kosong dari server.
    if (s.peer?.iceServers?.length) peerConfiguration.config = s.peer
  }

  init(s: IAccountB): void {
    this.stopped = false
    this.ensureBrowserListeners()
    this.applyAccount(s)
    if (!this.ws || this.ws.readyState === WebSocket.CLOSED || this.ws.readyState === WebSocket.CLOSING) {
      void this.openSocket().then((opened) => {
        if (!opened && !this.stopped) {
          this.noteDisconnected()
          void this.reconnect()
        }
      })
    }
    startPresence()
    startNotifications()
    initSoundUnlock()
    startRealtime()
  }

  run(s: IAccountB): this {
    this.init(s)
    return this
  }
}

export default new SocketClient()
