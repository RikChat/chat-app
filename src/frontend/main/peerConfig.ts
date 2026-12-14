// STUN publik supaya panggilan suara/video bisa menembus NAT.
// (Sebelumnya PEER_CONFIG null dan config tidak pernah dipasang,
//  sehingga RTCPeerConnection berjalan tanpa ICE server sama sekali.)
const peerConfiguration: { config?: RTCConfiguration | null } = {
  config: {
    iceCandidatePoolSize: 10,
    iceServers: [
      { urls: "stun:stun.l.google.com:19302" },
      { urls: "stun:stun1.l.google.com:19302" },
      { urls: "stun:stun.cloudflare.com:3478" }
    ],
    iceTransportPolicy: "all"
  }
}
export default peerConfiguration
