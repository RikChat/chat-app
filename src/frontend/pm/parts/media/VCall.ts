import { epm, eroot, kel, qutor } from "../../../helper/kel"
import { lang } from "../../../helper/lang"
import modal from "../../../helper/modal"
import sdate from "../../../helper/sdate"
import setbadge from "../../../helper/setbadge"
import userState from "../../../main/userState"
import negotiator from "../../../manager/negotiator"
import { PeerCallHandler } from "../../../manager/Peer"
import getPeerStream from "../../../manager/peerStream"
import socketClient from "../../../manager/socketClient"
import { startRingtone, stopRingtone } from "../../../manager/sounds"
import { IUserF } from "../../../types/db.types"

export default class VCall {
  isLocked: boolean
  private el: HTMLDivElement
  user: IUserF
  private btnMinimize: HTMLDivElement
  private timestamp: HTMLDivElement
  private actInfo: HTMLDivElement
  private btnDeafen: HTMLDivElement
  private btnMute: HTMLDivElement
  private btnCam?: HTMLDivElement
  private btnHangUp: HTMLDivElement
  private leftAct: HTMLDivElement
  private rightAct: HTMLDivElement
  private videosRenderer?: HTMLDivElement
  private mediaStream: MediaStream | null
  private peerMedia: HTMLAudioElement | HTMLVideoElement | null
  private meMedia: HTMLAudioElement | HTMLVideoElement | null
  peer: PeerCallHandler
  private camera: boolean
  private microphone: boolean
  private speaker: boolean
  waiting?: string | null
  calltimeout: ReturnType<typeof setTimeout> | null
  callinterval: ReturnType<typeof setInterval> | null
  private startTime: number
  private videoCall: boolean
  private connected: boolean
  private destroyed: boolean
  private upgrading: boolean
  private upgradeWaitTimer: ReturnType<typeof setTimeout> | null
  constructor(s: { user: IUserF; video?: boolean }) {
    this.user = s.user
    this.isLocked = false
    this.mediaStream = null
    this.peerMedia = null
    this.meMedia = null
    this.camera = false
    this.microphone = false
    this.speaker = false
    this.startTime = 0
    this.videoCall = s.video || false
    this.connected = false
    this.destroyed = false
    this.upgrading = false
    this.upgradeWaitTimer = null
    this.run()
  }
  private createElement(): void {
    this.el = kel("div", "call")
  }
  private writeBackground(): void {
    const img = new Image()
    img.onerror = () => (img.src = "/assets/user.jpg?v=2")
    img.src = this.user.image ? `/file/user/${this.user.image}` : "/assets/user.jpg?v=2"
    img.alt = this.user.username
    const profile_picture = kel("div", "profpic", { e: img })
    const bg = kel("div", "background", { e: profile_picture })
    this.el.append(bg)
  }
  writeTab(): void {
    const tab = kel("div", "top")
    this.el.append(tab)

    const detail = kel("div", "detail")
    this.actInfo = kel("div", "act-info")

    tab.append(detail, this.actInfo)

    this.btnMinimize = kel("div", "btn btn-minimize")
    this.btnMinimize.innerHTML = '<i class="fa-solid fa-chevron-down fa-fw"></i>'
    this.btnMinimize.title = "Kembali ke dashboard"
    this.btnMinimize.setAttribute("aria-label", "Kembali ke dashboard")
    const avatar = kel("img", "call-avatar", {
      a: {
        src: this.user.image ? `/file/user/${this.user.image}` : "/assets/user.jpg?v=2",
        alt: this.user.displayname || this.user.username
      }
    }) as HTMLImageElement
    avatar.onerror = () => (avatar.src = "/assets/user.jpg?v=2")
    const caller = kel("div", "caller")
    const displayName = kel("div", "displayname")
    displayName.innerText = this.user.displayname
    if (this.user.badges) setbadge(displayName, this.user.badges)
    this.timestamp = kel("div", "ts", { e: lang.CALL_PREPARING })
    caller.append(displayName, this.timestamp)
    detail.append(this.btnMinimize, avatar, caller)
  }
  writeActions(): void {
    const bottom = kel("div", "bottom")
    this.el.append(bottom)

    const actList = kel("div", "act-list")
    bottom.append(actList)
    this.leftAct = kel("div", "call-act disabled")
    this.rightAct = kel("div", "call-act")
    actList.append(this.leftAct, this.rightAct)
    this.btnDeafen = kel("div", "btn btn-deafen", { e: '<i class="fa-solid fa-volume-high fa-fw"></i>', a: { role: "button", "aria-label": "Suara" } })
    this.btnMute = kel("div", "btn btn-mute", { e: '<i class="fa-solid fa-microphone fa-fw"></i>', a: { role: "button", "aria-label": "Mikrofon" } })
    this.leftAct.append(this.btnDeafen, this.btnMute)
    this.btnCam = kel("div", "btn btn-cam" + (this.videoCall ? "" : " active"), {
      e: `<i class="fa-solid ${this.videoCall ? "fa-video" : "fa-video-slash"} fa-fw"></i>`,
      a: { role: "button", "aria-label": this.videoCall ? "Kamera" : "Beralih ke video call", title: this.videoCall ? "Kamera" : "Beralih ke video call" }
    })
    this.leftAct.prepend(this.btnCam)
    this.btnHangUp = kel("div", "btn btn-hangup", { e: '<i class="fa-solid fa-phone-slash fa-fw"></i>', a: { role: "button", "aria-label": "Tutup panggilan" } })
    this.rightAct.append(this.btnHangUp)
  }
  private writeInitialVideos(): void {
    this.videosRenderer = kel("div", "videos")
    const top = qutor(".top", this.el)
    if (top) this.el.insertBefore(this.videosRenderer, top)
    else this.el.append(this.videosRenderer)
  }
  private setUpgradeWaiting(waiting: boolean): void {
    let card = qutor(".upgrade-waiting", this.actInfo)
    if (this.upgradeWaitTimer) {
      clearTimeout(this.upgradeWaitTimer)
      this.upgradeWaitTimer = null
    }
    if (!waiting) {
      card?.remove()
      return
    }
    if (!card) {
      card = kel("div", "card upgrade-waiting")
      this.actInfo.append(card)
    }
    card.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin"></i> <span>Menunggu lawan menerima video...</span>'
    this.upgradeWaitTimer = setTimeout(() => {
      const current = qutor(".upgrade-waiting span", this.actInfo)
      if (current) current.textContent = "Lawan belum menerima video. Kamu tetap bisa kembali atau membatalkan panggilan."
    }, 20000)
  }
  clearUpgradeWaiting(): void {
    this.setUpgradeWaiting(false)
  }
  private renderPeerVideo(): void {
    const peerParent = this.videosRenderer ? qutor(".user", this.videosRenderer) || kel("div", "user") : kel("div", "user")
    if (this.videosRenderer && this.peerMedia) {
      if (!this.videosRenderer.contains(peerParent)) this.videosRenderer.append(peerParent)
      if (!peerParent.contains(this.peerMedia)) peerParent.append(this.peerMedia)
    }
  }
  private renderMeVideo(): void {
    if (!this.videosRenderer || this.meMedia || !this.mediaStream?.getVideoTracks().length) return
    const meParent = kel("div", "me")
    const video = document.createElement("video")
    video.muted = true
    video.volume = 0
    video.autoplay = true
    video.playsInline = true
    video.setAttribute("playsinline", "")
    this.meMedia = video
    meParent.append(video)
    this.videosRenderer.append(meParent)
    video.srcObject = this.mediaStream
    void video.play().catch(() => {})
  }
  private ensureVideoUI(remoteStream?: MediaStream): void {
    this.videoCall = true
    if (!this.videosRenderer) this.writeInitialVideos()
    if (remoteStream && !(this.peerMedia instanceof HTMLVideoElement)) {
      const oldMedia = this.peerMedia
      const video = document.createElement("video")
      video.autoplay = true
      video.playsInline = true
      video.setAttribute("playsinline", "")
      video.volume = Number(this.speaker)
      video.srcObject = remoteStream
      this.peerMedia = video
      oldMedia?.pause()
      oldMedia?.remove()
      void video.play().catch(() => {})
    }
    this.renderPeerVideo()
    this.renderMeVideo()
  }
  private async acquireCamera(): Promise<boolean> {
    if (!this.mediaStream) return false
    if (this.mediaStream.getVideoTracks().length) return true
    try {
      const cameraStream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 } }
      })
      cameraStream.getVideoTracks().forEach((track) => this.mediaStream?.addTrack(track))
      return this.mediaStream.getVideoTracks().length > 0
    } catch {
      try {
        const cameraStream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true })
        cameraStream.getVideoTracks().forEach((track) => this.mediaStream?.addTrack(track))
        return this.mediaStream.getVideoTracks().length > 0
      } catch {
        return false
      }
    }
  }
  private updateCameraButton(): void {
    if (!this.btnCam) return
    const icon = qutor("i", this.btnCam)
    this.btnCam.classList.toggle("active", !this.camera)
    this.btnCam.setAttribute("aria-label", this.camera ? "Matikan kamera" : "Nyalakan kamera")
    this.btnCam.title = this.camera ? "Matikan kamera" : "Nyalakan kamera"
    icon?.classList.toggle("fa-video", this.camera)
    icon?.classList.toggle("fa-video-slash", !this.camera)
  }
  async handleUpgrade(offer: RTCSessionDescriptionInit): Promise<void> {
    if (!this.mediaStream || this.destroyed || this.upgrading) return
    this.upgrading = true
    try {
      const wantsCamera = await modal.confirm({
        ic: "video",
        msg: `${this.user.displayname || this.user.username} ingin beralih ke video call. Nyalakan kamera kamu juga?`,
        okx: "Nyalakan Kamera",
        cancelx: "Tanpa Kamera"
      })
      if (wantsCamera) {
        const ok = await this.acquireCamera()
        this.camera = ok
        if (!ok) await modal.alert("Kamera tidak dapat dinyalakan. Kamu tetap dapat melihat video lawan.")
      } else {
        this.camera = false
      }
      this.ensureVideoUI()
      this.updateCameraButton()
      await this.peer.answerUpgrade(this.mediaStream, offer)
      this.peer.send("video-accepted")
      this.peer.send("camera-" + (this.camera ? "on" : "off"))
    } finally {
      this.upgrading = false
    this.upgradeWaitTimer = null
    }
  }
  private async setMediaStream(): Promise<void> {
    this.mediaStream = await getPeerStream(this.videoCall)
    if (!this.mediaStream) {
      await modal.alert(this.videoCall ? lang.CONTENT_NO_MEDIA_CAMERA || lang.CONTENT_NO_MEDIA_DEVICES : lang.CONTENT_NO_MEDIA_DEVICES)
      return this.destroy()
    }
    this.microphone = true
    this.speaker = true
    this.camera = this.videoCall
    this.leftAct.classList.remove("disabled")
    this.renderMeVideo()
  }
  async call(): Promise<void> {
    await this.setMediaStream()
    if (!this.mediaStream) return
    if (this.waiting && this.waiting === "hangup") {
      return this.destroy()
    }
    this.timestamp.textContent = lang.CALL_CALLING
    startRingtone("outgoing")
    try {
      await this.peer.call(this.mediaStream, this.videoCall)
    } catch (err) {
      console.warn("Gagal membuat offer panggilan", err)
      await this.destroy()
    }
  }
  async answer(offer: RTCSessionDescriptionInit, callKey?: string): Promise<void> {
    await this.setMediaStream()
    if (!this.mediaStream) return
    if (this.waiting && this.waiting === "hangup") {
      return this.destroy()
    }
    this.timestamp.textContent = lang.CALL_CONNECTING
    try {
      await this.peer.answer(this.mediaStream, offer, callKey)
    } catch (err) {
      console.warn("Gagal menjawab panggilan", err)
      await this.destroy()
      return
    }
    this.fixNegotiators()
  }
  private enableActions(): void {
    if (this.connected || this.destroyed) return
    stopRingtone("outgoing")
    this.connected = true
    if (this.calltimeout) {
      clearTimeout(this.calltimeout)
      this.calltimeout = null
    }
    this.leftAct.classList.remove("disabled")
    this.startInterval()
  }
  private startInterval(): void {
    if (this.callinterval) clearInterval(this.callinterval)
    this.startTime = Date.now()
    this.timestamp.innerHTML = sdate.durrNumber(Date.now() - this.startTime)
    this.callinterval = setInterval(() => {
      this.timestamp.innerHTML = sdate.durrNumber(Date.now() - this.startTime)
    }, 1000)
  }
  private btnListener(): void {
    this.el.onclick = async (event) => {
      const { target } = event
      if (target instanceof Node === false) return

      if (this.btnCam && this.btnCam.contains(target)) {
        if (!this.mediaStream || this.upgrading) return
        if (!this.mediaStream.getVideoTracks().length) {
          this.upgrading = true
          try {
            const ok = await this.acquireCamera()
            if (!ok) {
              await modal.alert(lang.CONTENT_NO_MEDIA_CAMERA || "Kamera tidak dapat dinyalakan.")
              return
            }
            this.camera = true
            this.ensureVideoUI()
            this.updateCameraButton()
            this.setUpgradeWaiting(true)
            await this.peer.upgradeToVideo(this.mediaStream)
            this.peer.send("camera-on")
          } finally {
            this.upgrading = false
    this.upgradeWaitTimer = null
          }
          return
        }
        this.camera = !this.camera
        this.mediaStream.getVideoTracks().forEach((track) => {
          track.enabled = this.camera
        })
        this.updateCameraButton()
        this.peer.send("camera-" + (this.camera ? "on" : "off"))
      } else if (this.btnMute.contains(target)) {
        if (!this.mediaStream) return
        this.microphone = !this.microphone
        this.mediaStream.getAudioTracks().forEach((track) => {
          track.enabled = this.microphone
        })
        const icon = qutor("i", this.btnMute)
        if (this.microphone) {
          this.btnMute.classList.remove("active")
          icon?.classList.remove("fa-microphone-slash")
          icon?.classList.add("fa-microphone")
        } else {
          this.btnMute.classList.add("active")
          icon?.classList.remove("fa-microphone")
          icon?.classList.add("fa-microphone-slash")
        }
        this.peer.send("microphone-" + (this.microphone ? "on" : "off"))
      } else if (this.btnDeafen.contains(target)) {
        if (!this.mediaStream) return
        this.speaker = !this.speaker
        if (this.peerMedia) this.peerMedia.volume = Number(this.speaker)

        const icon = qutor("i", this.btnDeafen)
        if (this.speaker) {
          this.btnDeafen.classList.remove("active")
          icon?.classList.remove("fa-volume-xmark")
          icon?.classList.add("fa-volume-high")
        } else {
          this.btnDeafen.classList.add("active")
          icon?.classList.remove("fa-volume-high")
          icon?.classList.add("fa-volume-xmark")
        }

        this.peer.send("speaker-" + (this.speaker ? "on" : "off"))
      } else if (this.btnHangUp.contains(target)) {
        this.peer?.send("hangup")
        void this.destroy()
      } else if (this.btnMinimize.contains(target)) {
        this.el.classList.add("out")
        await modal.waittime(500)
        epm().classList.add("movedown")
        this.el.classList.remove("out")
        this.el.classList.add("minimized")
        await modal.waittime(500)
        epm().classList.remove("movedown")
        epm().classList.add("oncall")
      } else if (this.el.classList.contains("minimized")) {
        this.el.classList.add("out")
        epm().classList.remove("oncall")
        epm().classList.add("moveup")
        await modal.waittime(500)
        this.el.classList.remove("out", "minimized")
        epm().classList.remove("moveup")
      }
    }
  }
  infoCam(isOffCam: boolean) {
    let card = qutor(".offcam", this.actInfo)
    if (!card) {
      card = kel("div", "card offcam")
      card.innerHTML = `<i class="fa-solid fa-video-slash"></i> <span>${this.user.username} ${lang.CALL_OFFCAM}</span>`
    }
    if (isOffCam) {
      if (!this.actInfo.contains(card)) this.actInfo.append(card)
    } else {
      if (this.actInfo.contains(card)) this.actInfo.removeChild(card)
    }
  }
  infoMute(isMute: boolean) {
    let card = qutor(".mute", this.actInfo)
    if (!card) {
      card = kel("div", "card mute")
      card.innerHTML = `<i class="fa-solid fa-microphone-slash"></i> <span>${this.user.username} ${lang.CALL_MUTED}</span>`
    }
    if (isMute) {
      if (!this.actInfo.contains(card)) this.actInfo.append(card)
    } else {
      if (this.actInfo.contains(card)) this.actInfo.removeChild(card)
    }
  }
  infoDeafen(isDeafen: boolean) {
    let card = qutor(".deafen", this.actInfo)
    if (!card) {
      card = kel("div", "card deafen")
      card.innerHTML = `<i class="fa-solid fa-volume-xmark"></i> <span>${this.user.username} ${lang.CALL_DEAFEN}</span>`
    }
    if (isDeafen) {
      if (!this.actInfo.contains(card)) this.actInfo.append(card)
    } else {
      if (this.actInfo.contains(card)) this.actInfo.removeChild(card)
    }
  }
  off(): void {
    stopRingtone("outgoing")
    socketClient.send({ type: "hangup", to: this.user.id })
    this.peer?.hangup()
    if (this.peerMedia) {
      this.peerMedia.pause()
      this.peerMedia.srcObject = null
      this.peerMedia.remove()
      this.peerMedia = null
    }
    if (this.meMedia) {
      this.meMedia.pause()
      this.meMedia.srcObject = null
      this.meMedia.remove()
      this.meMedia = null
    }
    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach((track) => track.stop())
      this.mediaStream = null
    }
  }
  clearTime() {
    if (this.calltimeout) {
      clearTimeout(this.calltimeout)
      this.calltimeout = null
    }
    if (this.upgradeWaitTimer) {
      clearTimeout(this.upgradeWaitTimer)
      this.upgradeWaitTimer = null
    }
    if (this.callinterval) {
      clearInterval(this.callinterval)
      this.callinterval = null
      this.startTime = 0
    }
  }
  async destroy(): Promise<void> {
    if (this.destroyed) return
    this.destroyed = true
    this.clearTime()
    this.off()
    this.el?.remove()
    epm().classList.remove("oncall")
    if (userState.media === this) userState.media = null
  }
  fixNegotiators(): void {
    if (negotiator[this.user.id]) {
      negotiator[this.user.id].forEach((callUpdate) => {
        void this.peer.handleSignal(callUpdate)
      })
    }
    Object.keys(negotiator).forEach((k) => delete negotiator[k])
  }
  run(): void {
    userState.media = this
    this.createElement()
    eroot().append(this.el)
    this.writeBackground()
    if (this.videoCall) this.writeInitialVideos()
    this.writeTab()
    this.writeActions()
    this.startHandler()
    this.btnListener()
    // 45 detik berdering. Batas lama 10 detik memutus panggilan sebelum
    // lawan sempat menjawab, terutama saat izin kamera/mikrofon lambat.
    this.calltimeout = setTimeout(() => {
      if (!this.connected) void this.destroy()
    }, 45000)
  }
  private startHandler(): void {
    this.peer = new PeerCallHandler({
      onSignal: (data) => {
        socketClient.send({ ...data, to: this.user.id })
      },
      onStream: (stream) => {
        if (this.destroyed) return
        if (stream.getVideoTracks().length) {
          this.clearUpgradeWaiting()
          this.ensureVideoUI(stream)
        }
        if (!this.peerMedia) {
          if (this.videoCall) {
            const video = document.createElement("video")
            video.autoplay = true
            video.playsInline = true
            video.setAttribute("playsinline", "")
            this.peerMedia = video
          } else {
            this.peerMedia = new Audio()
            this.peerMedia.autoplay = true
          }
        }
        this.peerMedia.volume = Number(this.speaker)
        if (this.peerMedia.srcObject !== stream) this.peerMedia.srcObject = stream
        if (this.peerMedia instanceof HTMLVideoElement) this.renderPeerVideo()
        const playRemote = () => {
          this.enableActions()
          void this.peerMedia?.play().catch((err) => console.warn("Media lawan gagal diputar", err))
        }
        if (this.peerMedia.readyState >= 2) playRemote()
        else {
          this.peerMedia.onloadedmetadata = playRemote
          this.peerMedia.oncanplay = playRemote
        }
      },
      onMessage: (message) => {
        switch (message) {
          case "video-accepted":
            this.clearUpgradeWaiting()
            break
          case "camera-on":
            this.infoCam(false)
            break
          case "camera-off":
            this.infoCam(true)
            break
          case "microphone-on":
            this.infoMute(false)
            break
          case "microphone-off":
            this.infoMute(true)
            break
          case "speaker-on":
            this.infoDeafen(false)
            break
          case "speaker-off":
            this.infoDeafen(true)
            break
          case "hangup":
            void this.destroy()
            break
          default:
            break
        }
      },
      onDisconnected: () => void this.destroy(),
      onUnavailable: () => void this.destroy(),
      onConnectionFailed: () => void this.destroy()
    })
  }
}
