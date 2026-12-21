import { kvDel, kvGet, kvSet, storageEnabled } from "./storage"

// Foto profil dan foto sampul disimpan sebagai file kecil per pengguna
// di penyimpanan permanen (Redis) dan upload-nya ditunggu sampai
// selesai sebelum server menjawab sukses. Ini mencegah gambar hilang
// saat aplikasi di-reload/dihapus lalu dipasang lagi, atau saat
// instance server berganti sebelum sinkronisasi database utama selesai.
type StoredProfile = { img: string; imgData: string; ts: number }

const caches: { [kind: string]: Map<string, { at: number; value: StoredProfile | null }> } = {
  profile: new Map(),
  cover: new Map()
}

function blobPath(kind: string, uid: string): string {
  return `${kind}/${uid}`
}

async function saveStored(kind: string, uid: string, img: string, imgData: string): Promise<boolean> {
  if (!storageEnabled()) return false
  const value: StoredProfile = { img, imgData, ts: Date.now() }
  await kvSet(blobPath(kind, uid), JSON.stringify(value))
  caches[kind].set(uid, { at: Date.now(), value })
  return true
}

async function loadStored(kind: string, uid: string): Promise<StoredProfile | null> {
  if (!storageEnabled() || !/^\d+$/.test(uid)) return null
  const cache = caches[kind]
  const hit = cache.get(uid)
  if (hit && Date.now() - hit.at < 30000) return hit.value
  try {
    const text = await kvGet(blobPath(kind, uid))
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

async function deleteStored(kind: string, uid: string): Promise<void> {
  caches[kind].delete(uid)
  if (storageEnabled() && /^\d+$/.test(uid)) await kvDel(blobPath(kind, uid))
}

export async function saveProfilePhoto(uid: string, img: string, imgData: string): Promise<boolean> {
  return saveStored("profile", uid, img, imgData)
}

export async function loadProfilePhoto(uid: string): Promise<StoredProfile | null> {
  return loadStored("profile", uid)
}

export async function deleteProfilePhoto(uid: string): Promise<void> {
  return deleteStored("profile", uid)
}

export async function saveCoverPhoto(uid: string, img: string, imgData: string): Promise<boolean> {
  return saveStored("cover", uid, img, imgData)
}

export async function loadCoverPhoto(uid: string): Promise<StoredProfile | null> {
  return loadStored("cover", uid)
}

export async function deleteCoverPhoto(uid: string): Promise<void> {
  return deleteStored("cover", uid)
}
