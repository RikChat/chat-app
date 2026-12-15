import { get, put } from "@vercel/blob"

// Foto profil disimpan sebagai file kecil per pengguna di Blob privat dan
// upload-nya ditunggu sampai selesai sebelum server menjawab sukses.
// Ini mencegah foto hilang saat aplikasi di-reload/dihapus lalu dipasang
// lagi, atau saat instance server berganti sebelum sinkronisasi database
// utama selesai.
type StoredProfile = { img: string; imgData: string; ts: number }

const cache = new Map<string, { at: number; value: StoredProfile | null }>()

function blobPath(uid: string): string {
  return `chat-app/profile/${uid}.json`
}

export async function saveProfilePhoto(uid: string, img: string, imgData: string): Promise<boolean> {
  if (!process.env.BLOB_READ_WRITE_TOKEN) return false
  const value: StoredProfile = { img, imgData, ts: Date.now() }
  await put(blobPath(uid), JSON.stringify(value), {
    access: "private",
    allowOverwrite: true,
    contentType: "application/json",
    cacheControlMaxAge: 60,
    abortSignal: AbortSignal.timeout(20000)
  })
  cache.set(uid, { at: Date.now(), value })
  return true
}

export async function loadProfilePhoto(uid: string): Promise<StoredProfile | null> {
  if (!process.env.BLOB_READ_WRITE_TOKEN || !/^\d+$/.test(uid)) return null
  const hit = cache.get(uid)
  if (hit && Date.now() - hit.at < 30000) return hit.value
  try {
    const result = await get(blobPath(uid), {
      access: "private",
      useCache: false,
      abortSignal: AbortSignal.timeout(10000)
    })
    if (!result || result.statusCode !== 200 || !result.stream) {
      cache.set(uid, { at: Date.now(), value: null })
      return null
    }
    const value = JSON.parse(await new Response(result.stream).text()) as StoredProfile
    const valid = value && typeof value.img === "string" && typeof value.imgData === "string" ? value : null
    cache.set(uid, { at: Date.now(), value: valid })
    return valid
  } catch {
    return hit?.value || null
  }
}
