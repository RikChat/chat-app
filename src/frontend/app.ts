import "@fortawesome/fontawesome-free/css/fontawesome.min.css"
import "@fortawesome/fontawesome-free/css/solid.min.css"
import "@fortawesome/fontawesome-free/css/regular.min.css"
import "@fortawesome/fontawesome-free/css/brands.min.css"
import "./sass/app.scss"

import Init from "./main/init"
import userState from "./main/userState"
import { startUpdateChecker } from "./manager/updateChecker"
import { applyWallpaper } from "./manager/wallpaper"
import { startOfflineQueue } from "./helper/offlineQueue"
import { startBroadcastChecker } from "./manager/broadcastChecker"

// Ripple Material ala Android pada tombol navigasi/app bar/FAB/baris daftar.
document.addEventListener("pointerdown", (ev) => {
  const target = (ev.target as HTMLElement).closest(
    ".nav .btn, .header .btn, .Chats .btn-compose, .Chats .card, .Friends .card, .Find .card, .Calls .card, .set-row, .Room .top .btn"
  ) as HTMLElement | null
  if (!target) return
  const rect = target.getBoundingClientRect()
  const size = Math.max(rect.width, rect.height) * 2
  const ink = document.createElement("span")
  ink.className = "android-ripple-ink"
  ink.style.width = ink.style.height = `${size}px`
  ink.style.left = `${ev.clientX - rect.left - size / 2}px`
  ink.style.top = `${ev.clientY - rect.top - size / 2}px`
  target.append(ink)
  setTimeout(() => ink.remove(), 550)
})

window.onload = async () => {
  await userState.load()
  const init: Init = new Init()
  applyWallpaper()
  init.run()
  startUpdateChecker()
  startOfflineQueue()
  startBroadcastChecker()
}
