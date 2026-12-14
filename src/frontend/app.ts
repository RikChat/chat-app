import "@fortawesome/fontawesome-free/css/all.min.css"
import "./sass/app.scss"

import Init from "./main/init"

window.onload = () => {
  const init: Init = new Init()
  init.run()
}
