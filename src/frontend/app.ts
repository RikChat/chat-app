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
import { resumeLiveLocations } from "./helper/locationShare"

window.onload = async () => {
  await userState.load()
  const init: Init = new Init()
  applyWallpaper()
  init.run()
  startUpdateChecker()
  startOfflineQueue()
  startBroadcastChecker()
  resumeLiveLocations()
}
