type RingtoneKind = "outgoing" | "incoming"

let audioContext: AudioContext | null = null
let ringtoneTimer: ReturnType<typeof setInterval> | null = null
let ringtoneKind: RingtoneKind | null = null
let unlockInstalled = false

function settingEnabled(id: "a01" | "a03"): boolean {
  try {
    const raw = window.localStorage.getItem("RikFreeChat_Local")
    if (!raw) return true
    const parsed = JSON.parse(raw) as { notif?: Record<string, number> }
    return parsed.notif?.[id] !== 0
  } catch {
    return true
  }
}

function context(): AudioContext | null {
  const AudioCtor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!AudioCtor) return null
  if (!audioContext) audioContext = new AudioCtor()
  if (audioContext.state === "suspended") void audioContext.resume().catch(() => {})
  return audioContext
}

export function initSoundUnlock(): void {
  if (unlockInstalled) return
  unlockInstalled = true
  const unlock = () => {
    context()
  }
  window.addEventListener("pointerdown", unlock, { passive: true })
  window.addEventListener("keydown", unlock)
  window.addEventListener("touchstart", unlock, { passive: true })
}

function tone(frequency: number, startOffset: number, duration: number, volume = 0.12, type: OscillatorType = "sine"): void {
  const ctx = context()
  if (!ctx) return
  const start = ctx.currentTime + startOffset
  const oscillator = ctx.createOscillator()
  const gain = ctx.createGain()
  oscillator.type = type
  oscillator.frequency.setValueAtTime(frequency, start)
  gain.gain.setValueAtTime(0.0001, start)
  gain.gain.exponentialRampToValueAtTime(volume, start + 0.018)
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration)
  oscillator.connect(gain)
  gain.connect(ctx.destination)
  oscillator.start(start)
  oscillator.stop(start + duration + 0.03)
}

export function playMessageSound(): void {
  if (!settingEnabled("a01")) return
  // Bunyi pesan masuk dua nada lembut, khas notifikasi chat.
  tone(880, 0, 0.16, 0.1)
  tone(1318.5, 0.11, 0.22, 0.11)
}

function playOutgoingRing(): void {
  // Nada sambung telepon: satu nada panjang lalu jeda.
  tone(425, 0, 1, 0.075)
}

function playIncomingRing(): void {
  // Nada dering melodi pendek yang berulang selama panggilan masuk.
  tone(659.25, 0, 0.22, 0.11, "triangle")
  tone(783.99, 0.2, 0.22, 0.11, "triangle")
  tone(987.77, 0.4, 0.34, 0.12, "triangle")
  tone(783.99, 0.82, 0.22, 0.1, "triangle")
  tone(659.25, 1.02, 0.34, 0.1, "triangle")
}

export function startRingtone(kind: RingtoneKind): void {
  if (!settingEnabled("a03")) return
  stopRingtone()
  ringtoneKind = kind
  if (kind === "outgoing") {
    playOutgoingRing()
    ringtoneTimer = setInterval(playOutgoingRing, 4000)
  } else {
    playIncomingRing()
    ringtoneTimer = setInterval(playIncomingRing, 2400)
  }
}

export function stopRingtone(kind?: RingtoneKind): void {
  if (kind && ringtoneKind && ringtoneKind !== kind) return
  if (ringtoneTimer) clearInterval(ringtoneTimer)
  ringtoneTimer = null
  ringtoneKind = null
}
