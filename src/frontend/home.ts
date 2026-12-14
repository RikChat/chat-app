import "@fortawesome/fontawesome-free/css/all.min.css"
import "./sass/home.scss"
import nav from "./helper/nav"

nav()

// Tombol INSTALL mengunduh APK langsung (href="/rik-free-chat.apk").
// Jangan dicegat handler PWA: sebelumnya klik INSTALL selalu
// preventDefault() sehingga unduhan APK tidak pernah jalan.
