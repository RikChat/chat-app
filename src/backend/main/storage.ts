// Penyimpanan permanen gratis pengganti Vercel Blob (yang disuspend
// karena batas pemakaian). Data disimpan di Upstash Redis milik pemilik
// yang sama, lewat endpoint terautentikasi di project anonchat-prochat,
// karena kredensial Redis-nya sensitif dan tidak bisa disalin antar
// project. Nilai besar dipecah menjadi potongan kecil supaya tidak
// menabrak batas ukuran request.
const STORE_URL = process.env.RIKSTORE_URL || "https://anonchat-prochat.vercel.app/api/rikstore"
const CHUNK = 400000

export function storageEnabled(): boolean {
  return Boolean(process.env.RIKSTORE_KEY)
}

async function call(op: string, key: string, value?: string): Promise<{ value?: string | null; keys?: string[] }> {
  const res = await fetch(STORE_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-rikstore-key": process.env.RIKSTORE_KEY || ""
    },
    body: JSON.stringify({ op, key, value }),
    signal: AbortSignal.timeout(20000)
  })
  if (!res.ok) throw new Error(`rikstore ${op} gagal: HTTP ${res.status}`)
  return (await res.json()) as { value?: string | null; keys?: string[] }
}

export async function kvSet(key: string, value: string): Promise<void> {
  if (!storageEnabled()) return
  if (value.length <= CHUNK) {
    await call("set", key, value)
    return
  }
  const chunks = Math.ceil(value.length / CHUNK)
  const stamp = Date.now().toString(36)
  for (let i = 0; i < chunks; i++) {
    await call("set", `${key}#${stamp}#${i}`, value.slice(i * CHUNK, (i + 1) * CHUNK))
  }
  // Manifest ditulis terakhir: pembaca tidak pernah melihat data separuh.
  await call("set", key, JSON.stringify({ __chunks: chunks, __stamp: stamp }))
}

export async function kvGet(key: string): Promise<string | null> {
  if (!storageEnabled()) return null
  const { value } = await call("get", key)
  if (!value) return null
  try {
    const manifest = JSON.parse(value) as { __chunks?: number; __stamp?: string }
    if (manifest.__chunks && manifest.__stamp) {
      const parts: string[] = []
      for (let i = 0; i < manifest.__chunks; i++) {
        const part = await call("get", `${key}#${manifest.__stamp}#${i}`)
        if (part.value == null) return null
        parts.push(part.value)
      }
      return parts.join("")
    }
  } catch {
    // Bukan manifest: nilai biasa.
  }
  return value
}

export async function kvDel(key: string): Promise<void> {
  if (!storageEnabled()) return
  await call("del", key)
}

export async function kvList(prefix: string): Promise<string[]> {
  if (!storageEnabled()) return []
  const { keys } = await call("list", prefix)
  return keys || []
}
