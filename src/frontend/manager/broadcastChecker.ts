// Broadcast admin tersimpan di server; tampilkan sebagai kartu pengumuman
// sekali per broadcast, termasuk untuk pengguna yang tadi offline.
let started = false
let lastCheckAt = 0
async function checkBroadcast(): Promise<void> {
  if (document.hidden) return
  // Throttle pemicu visibility: maksimal sekali per 60 detik.
  if (Date.now() - lastCheckAt < 60000) return
  lastCheckAt = Date.now()
  try {
    const res = await fetch("/x/stories/broadcast/latest")
    if (!res.ok) return
    const data = await res.json()
    const bc = data?.data?.broadcast
    if (!bc?.id || localStorage.getItem("rik_broadcast_seen") === bc.id) return
    if (document.querySelector(".broadcast-alert")) return
    const overlay = document.createElement("div")
    overlay.className = "update-alert broadcast-alert"
    const card = document.createElement("div")
    card.className = "update-alert-card"
    const icon = document.createElement("div")
    icon.className = "update-alert-icon"
    icon.innerHTML = '<i class="fa-solid fa-bullhorn"></i>'
    const h = document.createElement("h2")
    h.textContent = bc.title || "Pengumuman Admin"
    const p = document.createElement("p")
    p.textContent = bc.body || ""
    const btn = document.createElement("button")
    btn.type = "button"
    btn.className = "update-alert-primary"
    btn.textContent = "Oke, Mengerti"
    btn.onclick = () => {
      localStorage.setItem("rik_broadcast_seen", bc.id)
      overlay.remove()
    }
    card.append(icon, h, p, btn)
    overlay.append(card)
    document.body.append(overlay)
  } catch {
    // Diam saja; dicoba lagi pada interval berikutnya.
  }
}
export function startBroadcastChecker(): void {
  if (started) return
  started = true
  setTimeout(() => void checkBroadcast(), 2500)
  window.setInterval(() => void checkBroadcast(), 300000)
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) void checkBroadcast()
  })
}
