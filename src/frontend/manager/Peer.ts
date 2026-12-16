import peerConfiguration from "../main/peerConfig"
import { PeerCallHandlerOptions, SignalData } from "../types/peer.types"

export class PeerCallHandler {
  private peerConnection: RTCPeerConnection
  private options: PeerCallHandlerOptions
  private dataChannel?: RTCDataChannel
  private remoteStream: MediaStream
  private pendingCandidates: RTCIceCandidateInit[] = []
  private closed = false

  constructor(options: PeerCallHandlerOptions) {
    this.options = options
    this.peerConnection = new RTCPeerConnection(peerConfiguration.config || undefined)
    this.remoteStream = new MediaStream()
    this.setupListeners()
  }

  private setupListeners(): void {
    this.peerConnection.onicecandidate = (e) => {
      if (e.candidate) {
        this.options.onSignal({ type: "candidate", candidate: e.candidate.toJSON() })
      }
    }

    this.peerConnection.ontrack = (e) => {
      // Satu stream persisten untuk audio+video. Cara lama membuat stream
      // baru per track, sehingga track kedua bisa menggantikan track pertama.
      const tracks = e.streams[0]?.getTracks() || [e.track]
      tracks.forEach((track) => {
        if (!this.remoteStream.getTracks().some((existing) => existing.id === track.id)) {
          this.remoteStream.addTrack(track)
        }
      })
      this.options.onStream?.(this.remoteStream)
    }

    this.peerConnection.oniceconnectionstatechange = () => {
      const state = this.peerConnection.iceConnectionState
      // "disconnected" sering pulih sendiri (pindah jaringan sesaat);
      // hanya failed/closed yang benar-benar mengakhiri panggilan.
      if (state === "closed" || state === "failed") this.options.onUnavailable?.()
    }

    this.peerConnection.onconnectionstatechange = () => {
      const state = this.peerConnection.connectionState
      if (state === "closed") this.options.onDisconnected?.()
      else if (state === "failed") this.options.onConnectionFailed?.()
    }

    this.peerConnection.ondatachannel = (e) => {
      this.dataChannel = e.channel
      this.setupDataChannelEvents(this.dataChannel)
    }
  }

  private setupDataChannelEvents(channel: RTCDataChannel): void {
    channel.onopen = () => {}
    channel.onerror = () => {}
    channel.onclose = () => {}
    channel.onmessage = (e) => {
      try {
        this.options.onMessage?.(e.data.toString())
      } catch (err) {
        console.warn("Message is not valid " + e.data, err)
      }
    }
  }

  private addLocalTracks(stream: MediaStream): void {
    stream.getTracks().forEach((track) => {
      const alreadyAdded = this.peerConnection.getSenders().some((sender) => sender.track?.id === track.id)
      if (!alreadyAdded) this.peerConnection.addTrack(track, stream)
    })
  }

  private async flushPendingCandidates(): Promise<void> {
    if (!this.peerConnection.remoteDescription) return
    const queued = this.pendingCandidates.splice(0)
    for (const candidate of queued) {
      try {
        await this.peerConnection.addIceCandidate(new RTCIceCandidate(candidate))
      } catch (err) {
        console.warn("ICE candidate antrean gagal ditambahkan", err)
      }
    }
  }

  async call(stream: MediaStream, video: boolean): Promise<void> {
    if (this.closed) return
    this.addLocalTracks(stream)
    this.dataChannel = this.peerConnection.createDataChannel("control")
    this.setupDataChannelEvents(this.dataChannel)

    const offer = await this.peerConnection.createOffer({
      offerToReceiveAudio: true,
      offerToReceiveVideo: true
    })
    await this.peerConnection.setLocalDescription(offer)
    this.options.onSignal({ type: "offer", sdp: this.peerConnection.localDescription, video })
  }

  async answer(stream: MediaStream, offer: RTCSessionDescriptionInit, callKey?: string): Promise<void> {
    if (this.closed) return
    this.addLocalTracks(stream)
    await this.peerConnection.setRemoteDescription(new RTCSessionDescription(offer))
    await this.flushPendingCandidates()
    const answer = await this.peerConnection.createAnswer()
    await this.peerConnection.setLocalDescription(answer)
    this.options.onSignal({ type: "answer", sdp: this.peerConnection.localDescription, callKey })
  }

  async upgradeToVideo(stream: MediaStream): Promise<void> {
    if (this.closed || this.peerConnection.signalingState !== "stable") return
    this.addLocalTracks(stream)
    const offer = await this.peerConnection.createOffer({
      offerToReceiveAudio: true,
      offerToReceiveVideo: true
    })
    await this.peerConnection.setLocalDescription(offer)
    this.options.onSignal({ type: "upgrade", sdp: this.peerConnection.localDescription, video: true })
  }

  async handleSignal(data: SignalData): Promise<void> {
    if (this.closed || this.peerConnection.signalingState === "closed") return
    if (data.type === "upgrade-answer") {
      if (!data.sdp || this.peerConnection.signalingState !== "have-local-offer") return
      await this.peerConnection.setRemoteDescription(new RTCSessionDescription(data.sdp))
      await this.flushPendingCandidates()
    } else if (data.type === "answer") {
      if (!data.sdp || this.peerConnection.signalingState !== "have-local-offer") return
      await this.peerConnection.setRemoteDescription(new RTCSessionDescription(data.sdp))
      await this.flushPendingCandidates()
    } else if (data.type === "candidate" && data.candidate) {
      // Candidate bisa tiba sebelum remote description terpasang
      // (terutama saat menjawab). Antrekan, jangan dibuang.
      if (!this.peerConnection.remoteDescription) {
        this.pendingCandidates.push(data.candidate)
        return
      }
      try {
        await this.peerConnection.addIceCandidate(new RTCIceCandidate(data.candidate))
      } catch (err) {
        console.warn("ICE candidate gagal ditambahkan", err)
      }
    }
  }

  async answerUpgrade(stream: MediaStream, offer: RTCSessionDescriptionInit): Promise<void> {
    if (this.closed || this.peerConnection.signalingState !== "stable") return
    this.addLocalTracks(stream)
    await this.peerConnection.setRemoteDescription(new RTCSessionDescription(offer))
    await this.flushPendingCandidates()
    const answer = await this.peerConnection.createAnswer()
    await this.peerConnection.setLocalDescription(answer)
    this.options.onSignal({ type: "upgrade-answer", sdp: this.peerConnection.localDescription, video: true })
  }

  hangup(): void {
    if (this.closed) return
    this.closed = true
    try {
      this.dataChannel?.close()
    } catch {
      // abaikan
    }
    this.peerConnection.getSenders().forEach((sender) => sender.track?.stop())
    this.remoteStream.getTracks().forEach((track) => track.stop())
    this.peerConnection.close()
  }

  send(message: string): void {
    if (this.dataChannel && this.dataChannel.readyState === "open") {
      this.dataChannel.send(message)
    }
  }
}

