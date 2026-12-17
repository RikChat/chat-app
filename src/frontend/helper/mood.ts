import { kel } from "./kel"

export const MOOD_PRESETS: Array<{ label: string; icon: string }> = [
  { label: "Sedang santai", icon: "fa-leaf" },
  { label: "Ingin ngobrol", icon: "fa-comments" },
  { label: "Sedang sibuk", icon: "fa-briefcase" },
  { label: "Open to chat", icon: "fa-door-open" }
]

export function moodIcon(mood?: string): string {
  return MOOD_PRESETS.find((item) => item.label === mood)?.icon || "fa-face-smile"
}

export function moodPill(mood?: string): HTMLDivElement | null {
  const text = (mood || "").trim()
  if (!text) return null
  const pill = kel("div", "mood-pill")
  const icon = kel("i", `fa-solid ${moodIcon(text)}`)
  const label = kel("span")
  label.textContent = text
  pill.append(icon, label)
  return pill
}
