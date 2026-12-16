import { kvDel, kvGet, kvSet, storageEnabled } from "./storage"

// Foto profil disimpan sebagai file kecil per pengguna di Blob privat dan
// upload-nya ditunggu sampai selesai sebelum server menjawab sukses.
// Ini mencegah foto hilang saat aplikasi di-reload/dihapus lalu dipasang
// lagi, atau saat instance server berganti sebelum sinkronisasi database
// utama selesai.
type StoredProfile = { img: string; imgData: string; ts: number }

const cache = new Map<string, { at: number; value: StoredProfile | null }>()

function blobPath(uid: string): string {
  return `profile/${uid}`
}

export async function saveProfilePhoto(uid: string, img: string, imgData: string): Promise<boolean> {
  if (!storageEnabled()) return false
  const value: StoredProfile = { img, imgData, ts: Date.now() }
  await kvSet(blobPath(uid), JSON.stringify(value))
  cache.set(uid, { at: Date.now(), value })
  return true
}

export async function loadProfilePhoto(uid: string): Promise<StoredProfile | null> {
  if (!storageEnabled() || !/^\d+$/.test(uid)) return null
  const hit = cache.get(uid)
  if (hit && Date.now() - hit.at < 30000) return hit.value
  try {
    const text = await kvGet(blobPath(uid))
    if (!text) {
      cache.set(uid, { at: Date.now(), value: null })
      return null
    }
    const value = JSON.parse(text) as StoredProfile
    const valid = value && typeof value.img === "string" && typeof value.imgData === "string" ? value : null
    cache.set(uid, { at: Date.now(), value: valid })
    return valid
  } catch {
    return hit?.value || null
  }
}

export async function deleteProfilePhoto(uid: string): Promise<void> {
  cache.delete(uid)
  if (storageEnabled() && /^\d+$/.test(uid)) await kvDel(blobPath(uid))
}
