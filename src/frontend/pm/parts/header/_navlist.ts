import adap from "../../../main/adaptiveState"
import Chats from "../../center/Chats"
import Friends from "../../center/Friends"
import Account from "../../content/Account"

// Bottom navigation Android/Flutter: Pesan, Story, Teman, Profil.
// Temukan & Panggilan tetap bisa diakses dari ikon app bar di atas.
export default [
  {
    id: "chats",
    txt: "APP_CHATS",
    c: "fa-solid fa-comment fa-fw",
    run: () => {
      adap.swipe(new Chats())
    }
  },
  {
    id: "story",
    txt: "STORY_TITLE",
    c: "fa-solid fa-circle-play fa-fw",
    run: () => {
      adap.swipe(new Chats())
      // Story tinggal di bar atas daftar chat: gulir ke sana dan sorot.
      setTimeout(() => {
        const bar = document.querySelector(".Chats .story-bar") as HTMLElement | null
        if (bar) {
          bar.scrollIntoView({ behavior: "smooth", block: "start" })
          bar.classList.add("android-story-focus")
          setTimeout(() => bar.classList.remove("android-story-focus"), 1600)
        }
      }, 350)
    }
  },
  {
    id: "friends",
    txt: "APP_FRIENDS",
    c: "fa-solid fa-user-group fa-fw",
    run: () => {
      adap.swipe(new Friends())
    }
  },
  {
    id: "account",
    txt: "APP_PROFILE",
    c: "fa-solid fa-circle-user fa-fw",
    run: () => {
      adap.swipe(new Account({ asTab: true }))
    }
  }
]
