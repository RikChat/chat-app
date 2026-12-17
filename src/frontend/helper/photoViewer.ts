import { kel } from "./kel"
import { escapeHTML } from "./escaper"

// Penampil foto profil layar penuh: ketuk foto untuk membuka,
// ketuk di mana saja / tombol X untuk menutup. Bisa cubit untuk zoom.
export function openPhotoViewer(src: string, name: string): void {
  document.querySelector(".photo-viewer")?.remove()
  const overlay = kel("div", "photo-viewer")
  overlay.innerHTML = `
    <button type="button" class="photo-viewer-close" aria-label="Tutup"><i class="fa-solid fa-xmark"></i></button>
    <img class="photo-viewer-img" alt="${escapeHTML(name)}" />
    <div class="photo-viewer-name">${escapeHTML(name)}</div>`
  const img = overlay.querySelector<HTMLImageElement>(".photo-viewer-img") as HTMLImageElement
  img.src = src
  img.onerror = () => (img.src = "/assets/user.jpg?v=2")
  let scale = 1
  let lastDist = 0
  overlay.addEventListener(
    "touchmove",
    (event) => {
      if (event.touches.length === 2) {
        event.preventDefault()
        const dx = event.touches[0].clientX - event.touches[1].clientX
        const dy = event.touches[0].clientY - event.touches[1].clientY
        const dist = Math.hypot(dx, dy)
        if (lastDist) {
          scale = Math.min(4, Math.max(1, scale * (dist / lastDist)))
          img.style.transform = `scale(${scale})`
        }
        lastDist = dist
      }
    },
    { passive: false }
  )
  overlay.addEventListener("touchend", () => (lastDist = 0))
  let lastTap = 0
  overlay.onclick = () => {
    const now = Date.now()
    if (now - lastTap < 300) {
      scale = scale > 1 ? 1 : 2
      img.style.transform = `scale(${scale})`
      lastTap = 0
      return
    }
    lastTap = now
    setTimeout(() => {
      if (lastTap && Date.now() - lastTap >= 300) overlay.remove()
    }, 320)
  }
  ;(overlay.querySelector(".photo-viewer-close") as HTMLButtonElement).onclick = (event) => {
    event.stopPropagation()
    overlay.remove()
  }
  document.body.append(overlay)
}
