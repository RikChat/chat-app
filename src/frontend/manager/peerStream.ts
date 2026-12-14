export default async function getPeerStream(video: boolean): Promise<MediaStream | null> {
  if (!navigator.mediaDevices?.getUserMedia) return null

  const audio: MediaTrackConstraints = {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true
  }
  const preferred: MediaStreamConstraints = {
    audio,
    video: video
      ? {
          facingMode: "user",
          width: { ideal: 1280 },
          height: { ideal: 720 },
          frameRate: { ideal: 30, max: 30 }
        }
      : false
  }

  try {
    return await navigator.mediaDevices.getUserMedia(preferred)
  } catch (err) {
    // Sebagian HP/browser menolak constraint ideal di atas. Coba constraint
    // paling dasar sebelum menyerah, supaya call tetap bisa jalan.
    try {
      return await navigator.mediaDevices.getUserMedia({ audio: true, video })
    } catch (fallbackErr) {
      console.warn("Izin mikrofon/kamera ditolak/tidak tersedia", fallbackErr || err)
      return null
    }
  }
}
