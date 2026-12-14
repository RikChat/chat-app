type TVoiceRecorder = {
  media: MediaRecorder
  stream: MediaStream
  mimeType: string
  extension: string
}

// MP4/M4A diprioritaskan karena bisa diputar Safari/iPhone dan Chrome
// Android modern. WebM/Opus menjadi cadangan Firefox/Chrome lama.
// Format asli recorder tidak boleh diganti label menjadi .ogg: penerima
// (terutama iPhone) akan gagal memutarnya.
const MIME_CANDIDATES: Array<{ mimeType: string; extension: string }> = [
  { mimeType: "audio/mp4;codecs=mp4a.40.2", extension: "m4a" },
  { mimeType: "audio/mp4", extension: "m4a" },
  { mimeType: "audio/webm;codecs=opus", extension: "webm" },
  { mimeType: "audio/webm", extension: "webm" },
  { mimeType: "audio/ogg;codecs=opus", extension: "ogg" },
  { mimeType: "audio/ogg", extension: "ogg" }
]

function extensionForMime(mimeType: string): string {
  if (mimeType.includes("mp4")) return "m4a"
  if (mimeType.includes("webm")) return "webm"
  if (mimeType.includes("ogg")) return "ogg"
  if (mimeType.includes("mpeg")) return "mp3"
  if (mimeType.includes("wav")) return "wav"
  return "webm"
}

export default async function getVoiceRecorder(): Promise<TVoiceRecorder | null> {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") return null

  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1
      }
    })
  } catch (err) {
    console.warn("Izin mikrofon ditolak/tidak tersedia", err)
    return null
  }

  try {
    const supported =
      typeof MediaRecorder.isTypeSupported === "function"
        ? MIME_CANDIDATES.find((candidate) => MediaRecorder.isTypeSupported(candidate.mimeType))
        : undefined
    const media = new MediaRecorder(stream, {
      ...(supported ? { mimeType: supported.mimeType } : {}),
      audioBitsPerSecond: 64000
    })
    const mimeType = media.mimeType || supported?.mimeType || "audio/webm"
    return { media, stream, mimeType, extension: supported?.extension || extensionForMime(mimeType) }
  } catch (err) {
    console.warn("MediaRecorder tidak bisa dibuat", err)
    stream.getTracks().forEach((track) => track.stop())
    return null
  }
}
