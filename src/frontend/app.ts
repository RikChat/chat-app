import "@fortawesome/fontawesome-free/css/all.min.css"
import "./sass/app.scss"

import Init from "./main/init"
import userState from "./main/userState"
import { startUpdateChecker } from "./manager/updateChecker"

window.onload = async () => {
  await userState.load()
  const init: Init = new Init()
  init.run()
  startUpdateChecker()
}
