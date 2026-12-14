import adap from "../../../main/adaptiveState"
import Calls from "../../center/Calls"
import Chats from "../../center/Chats"
import Find from "../../center/Find"
import Friends from "../../center/Friends"
import Posts from "../../content/Posts"

export default [
  {
    id: "find",
    txt: "APP_SEARCH",
    c: "fa-solid fa-magnifying-glass fa-fw",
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
    c: "fa-solid fa-user-group fa-fw",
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
    id: "posts",
    txt: "APP_POSTS",
    c: "fa-solid fa-camera fa-fw",
    noactive: true,
    run: () => {
      adap.swipe(new Posts())
    }
  }
]
