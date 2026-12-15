import { kel } from "./kel"

const localeBadge: { [key: string]: [string, string] } = {
  "1": ["dev", "DEVELOPER"],
  "2": ["staff", "STAFF"],
  "3": ["mod", "MODERATOR"],
  "4": ["dono", "LOYAL DONATOR"],
  "5": ["wl", "WHITELISTED VERIFIED"],
  "6": ["verified", "ADMIN TERVERIFIKASI"]
}
function parseBadge(n: number | string): HTMLElement {
  if (typeof n === "number") n = n.toString()
  const i = kel("i", "B")
  i.title = localeBadge[n]?.[1] || "BADGE"
  if (n === "6") {
    i.classList.add("verified")
    i.setAttribute("aria-label", "Centang biru admin terverifikasi")
    i.innerHTML =
      '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><path d="m8.2 12.4 2.5 2.5 5.1-5.4"></path></svg>'
  } else {
    i.innerHTML = localeBadge[n]?.[0] || ""
  }
  return i
}

export default function setbadge(el: HTMLElement, badges: number[]): void {
  if (badges.length >= 1) {
    for (const badge of [...badges].sort((a, b) => b - a)) {
      el.append(parseBadge(badge))
    }
  }
}
