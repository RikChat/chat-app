export type WallpaperPreset = { id: string; label: string; value: string }

export const WALLPAPER_PRESETS: WallpaperPreset[] = [
  { id: "default", label: "Bawaan", value: "" },
  { id: "violet", label: "Violet", value: "linear-gradient(160deg,#ede9fe 0%,#c4b5fd 48%,#8b5cf6 100%)" },
  { id: "pink", label: "Pink Lembut", value: "linear-gradient(160deg,#fff1f2 0%,#fbcfe8 52%,#f472b6 100%)" },
  { id: "ocean", label: "Samudra", value: "linear-gradient(160deg,#ecfeff 0%,#7dd3fc 52%,#2563eb 100%)" },
  { id: "mint", label: "Mint", value: "linear-gradient(160deg,#ecfdf5 0%,#6ee7b7 52%,#059669 100%)" },
  { id: "sunset", label: "Senja", value: "linear-gradient(160deg,#fff7ed 0%,#fdba74 45%,#db2777 100%)" },
  { id: "galaxy", label: "Galaksi", value: "radial-gradient(circle at 20% 15%,#7c3aed 0%,transparent 34%),radial-gradient(circle at 85% 80%,#db2777 0%,transparent 32%),linear-gradient(160deg,#170b33,#2e1065 58%,#0f172a)" },
  { id: "cream", label: "Krem", value: "linear-gradient(160deg,#fffbeb 0%,#fde68a 55%,#f59e0b 100%)" }
]

const KEY = "rik_chat_wallpaper"

export function currentWallpaper(): string {
  return localStorage.getItem(KEY) || "default"
}

export function applyWallpaper(): void {
  const saved = currentWallpaper()
  const preset = WALLPAPER_PRESETS.find((item) => item.id === saved)
  const value = preset ? preset.value : saved.startsWith("data:image/") ? `url("${saved}")` : ""
  if (value) document.documentElement.style.setProperty("--rik-wallpaper", value)
  else document.documentElement.style.removeProperty("--rik-wallpaper")
}

export function setWallpaper(value: string): boolean {
  try {
    if (!value || value === "default") localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, value)
    applyWallpaper()
    return true
  } catch {
    return false
  }
}

export async function wallpaperFromFile(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, 1200 / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement("canvas")
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  const ctx = canvas.getContext("2d")
  if (!ctx) throw new Error("canvas")
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  return canvas.toDataURL("image/jpeg", 0.82)
}
