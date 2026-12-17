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
    signal: AbortSignal.timeout(15000)
  })
  if (!res.ok) throw new Error(`rikstore ${op} gagal: HTTP ${res.status}`)
  return (await res.json()) as { value?: string | null; keys?: string[] }
}

async function callRetry(op: string, key: string, value?: string): Promise<{ value?: string | null; keys?: string[] }> {
  let lastErr: unknown = null
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await call(op, key, value)
    } catch (err) {
      lastErr = err
      await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)))
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(`rikstore ${op} gagal`)
}

async function parallel<T>(items: T[], limit: number, fn: (item: T, index: number) => Promise<void>): Promise<void> {
  let next = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++
      await fn(items[index], index)
    }
  })
  await Promise.all(workers)
}

export async function kvSet(key: string, value: string): Promise<void> {
  if (!storageEnabled()) return
  if (value.length <= CHUNK) {
    await callRetry("set", key, value)
    return
  }
  const chunks = Math.ceil(value.length / CHUNK)
  const stamp = Date.now().toString(36)
  // Potongan ditulis paralel (maks 4 sekaligus): cara lama berurutan
  // membuat video beberapa MB butuh belasan request antre dan sering
  // gagal di tengah jalan.
  await parallel(Array.from({ length: chunks }, (_, i) => i), 4, async (i) => {
    await callRetry("set", `${key}#${stamp}#${i}`, value.slice(i * CHUNK, (i + 1) * CHUNK))
  })
  // Manifest ditulis terakhir: pembaca tidak pernah melihat data separuh.
  await callRetry("set", key, JSON.stringify({ __chunks: chunks, __stamp: stamp }))
}

export async function kvGet(key: string): Promise<string | null> {
  if (!storageEnabled()) return null
  const { value } = await call("get", key)
  if (!value) return null
  try {
    const manifest = JSON.parse(value) as { __chunks?: number; __stamp?: string }
    if (manifest.__chunks && manifest.__stamp) {
      const parts: string[] = new Array(manifest.__chunks)
      let missing = false
      await parallel(Array.from({ length: manifest.__chunks }, (_, i) => i), 6, async (i) => {
        const part = await callRetry("get", `${key}#${manifest.__stamp}#${i}`)
        if (part.value == null) missing = true
        else parts[i] = part.value
      })
      if (missing) return null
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
