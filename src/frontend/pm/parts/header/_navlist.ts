import adap from "../../../main/adaptiveState"
import Calls from "../../center/Calls"
import Chats from "../../center/Chats"
import Find from "../../center/Find"
import Friends from "../../center/Friends"
import Settings from "../../content/Settings"

export default [
  {
    id: "find",
    txt: "APP_SEARCH",
    c: "fa-solid fa-earth-asia fa-fw",
    run: () => {
      adap.swipe(new Find())
    }
  },
  {
    id: "chats",
    txt: "APP_CHATS",
    c: "fa-solid fa-comment-dots fa-fw",
    run: () => {
      adap.swipe(new Chats())
    }
  },
  {
    id: "friends",
    txt: "APP_FRIENDS",
    c: "fa-solid fa-plus fa-fw",
    run: () => {
      adap.swipe(new Friends())
    }
  },
  {
    id: "calls",
    txt: "APP_CALLS",
    c: "fa-solid fa-phone fa-fw",
    run: () => {
      adap.swipe(new Calls())
    }
  },
  {
    id: "settings",
    txt: "APP_SETTINGS",
    c: "fa-solid fa-gear fa-fw",
    noactive: true,
    run: () => {
      adap.swipe(new Settings())
    }
  }
]
