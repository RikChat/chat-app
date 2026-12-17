import { kel } from "./kel"

const localeBadge: { [key: string]: [string, string] } = {
  "1": ["dev", "DEVELOPER"],
  "2": ["staff", "STAFF"],
  "3": ["mod", "MODERATOR"],
  "4": ["dono", "LOYAL DONATOR"],
  "5": ["wl", "WHITELISTED VERIFIED"],
  "6": ["verified", "ADMIN TERVERIFIKASI"],
  "7": ["crown", "ADMIN UTAMA"]
}
function parseBadge(n: number | string): HTMLElement {
  if (typeof n === "number") n = n.toString()
  const i = kel("i", "B")
  i.title = localeBadge[n]?.[1] || "BADGE"
  if (n === "7") {
    i.classList.add("crown")
    i.setAttribute("aria-label", "Mahkota emas admin utama")
    i.innerHTML =
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8l4.5 4L12 5l4.5 7L21 8l-1.6 10H4.6L3 8z"></path><rect x="4.6" y="19" width="14.8" height="2" rx="1"></rect></svg>'
  } else if (n === "6") {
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
