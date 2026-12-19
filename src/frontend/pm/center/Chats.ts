import appConfig from "../../../config/public.config.json"
import { lang } from "../../helper/lang"
import modal from "../../helper/modal"
import userState from "../../main/userState"
import db from "../../manager/db"
import { PrimaryClass } from "../../types/userState.types"
import { IChatsF, IMessageF, IRoomDataF, IUserF } from "../../types/db.types"
import ChatsAPI from "../props/chats/ChatsAPI"
import ChatBuilder from "../props/chats/ChatBuilder"
import { kel, epm, qutor } from "../../helper/kel"
import { TChatsTypeF } from "../../types/room.types"
import FolderCard from "../parts/chats/FolderCard"
import Stories from "../parts/chats/Stories"
import AnonChat from "../parts/chats/AnonChat"
import NearbyUsers from "../parts/chats/NearbyUsers"
import { refreshNearbyIfEnabled } from "../../manager/nearby"
import { chatPref, saveChatPref, ChatPrefAction } from "../../manager/chatPrefs"
import { hasChatPin, isChatLocked, lockChatRoom, promptCreateChatPin, promptVerifyChatPin, unlockChatRoom } from "../../manager/chatLock"
import { confirmAndClearChat } from "../../manager/clearChat"
import notip from "../../helper/notip"
import FolderAPI from "../props/chats/FolderAPI"
import noMessage from "../../helper/noMessage"
import xhr from "../../helper/xhr"
import adap from "../../main/adaptiveState"
import Room from "../content/Room"
import Channels from "../content/Channels"
import { RikAIRoom } from "../../helper/AccountRikAI"

const typeOrder: { [key: string]: number } = {
  all: 1,
  unread: 4,
  user: 2,
  group: 3,
  archived: 5
}

export default class Chats implements PrimaryClass {
  readonly role: string
  king: "center" | "content"
  isLocked: boolean
  private el: HTMLDivElement
  private card_list: HTMLDivElement
  list: ChatsAPI
  private folders: FolderAPI
  private type_list: HTMLDivElement
  private shortcut_list: HTMLDivElement
  private stories: Stories
  private searchQuery = ""
  constructor() {
    this.king = "center"
    this.role = "chats"
    this.isLocked = false
    this.list = new ChatsAPI({ data: [] })
    this.folders = new FolderAPI({ data: [] })
    this.stories = new Stories()
  }
  private createElement(): void {
    this.el = kel("div", "Chats pmcenter")
    this.card_list = kel("div", "card-list")
    this.type_list = kel("div", "type-list")
    this.shortcut_list = kel("div", "chat-shortcuts")
    const search = kel("div", "chat-search")
    search.innerHTML = `<div class="chat-search-pill"><i class="fa-solid fa-magnifying-glass"></i><input type="text" placeholder="Cari pesan..." autocomplete="off" /></div><div class="btn-compose" role="button" aria-label="Chat baru"><i class="fa-regular fa-pen-to-square"></i></div>`
    const searchInput = search.querySelector("input") as HTMLInputElement
    let searchQueued = false
    searchInput.oninput = () => {
      this.searchQuery = searchInput.value.trim().toLowerCase()
      if (searchQueued) return
      searchQueued = true
      requestAnimationFrame(() => {
        searchQueued = false
        this.applyChatFilter()
      })
    }
    const compose = search.querySelector(".btn-compose") as HTMLElement
    compose.onclick = () => {
      const navFind = qutor(".nav-find")
      if (navFind) navFind.click()
    }
    this.el.append(search, this.stories.html, this.type_list, this.shortcut_list, this.card_list)
  }
  private writeChatList(): void {
    const cdb: IChatsF[] = db.c.sort((a, b) => {
      const pinA = chatPref(a.r.id).pin ? 1 : 0
      const pinB = chatPref(b.r.id).pin ? 1 : 0
      if (pinA !== pinB) return pinB - pinA
      return (b.m[b.m.length - 1]?.timestamp || 0) - (a.m[a.m.length - 1]?.timestamp || 0)
    })
    cdb
      .filter((ch) => ch.r.id !== RikAIRoom.id && (ch.r.type === "group" || (ch.m && ch.m.length >= 1)))
      .forEach((ch) => {
        const unread = ch.m.filter((ct) => {
          return ct.userid !== db.me.id && ct.type !== "deleted" && ct.type !== "call" && !ct.readers?.includes(db.me.id)
        }).length

        const lastchat = ch.m[ch.m.length - 1] || noMessage()
        const roomDetail: IRoomDataF = ch.r
        const card = new ChatBuilder({ data: roomDetail, users: ch.u, chat: lastchat, parent: this })
        card.pinned = Boolean(chatPref(roomDetail.id).pin)
        card.setUnread(unread).run()
        card.setPinned(card.pinned)
        this.list.add(card)
        this.card_list.append(card.html)
      })
    this.writeIfEmpty()
    this.renderGlobalCard()
  }
  private renderGlobalCard(): void {
    const btnGenAI = kel("div", "btn btn-genai")
    btnGenAI.innerHTML = `<i class="fa-solid fa-sparkles"></i> <span>Kir<strong>AI</strong></span>`
    const btnAnon = kel("div", "btn btn-anon")
    btnAnon.innerHTML = '<span class="quick-icon"><i class="fa-solid fa-user-secret"></i></span><span class="quick-text"><b>Anonim</b></span>'
    btnAnon.onclick = () => new AnonChat().run()
    const btnNearby = kel("div", "btn btn-nearby")
    btnNearby.innerHTML = '<span class="quick-icon"><i class="fa-solid fa-location-dot"></i></span><span class="quick-text"><b>Sekitar</b></span>'
    btnNearby.onclick = () => new NearbyUsers().run()
    const btnChannel = kel("div", "btn btn-channel")
    btnChannel.innerHTML = '<span class="quick-icon"><i class="fa-solid fa-tower-broadcast"></i></span><span class="quick-text"><b>Channel</b></span>'
    btnChannel.onclick = () => adap.swipe(new Channels({ classBefore: this }))
    const btnGlobal = kel("div", "btn btn-global")
    btnGlobal.innerHTML = '<span class="quick-icon"><i class="fa-solid fa-earth-asia"></i></span><span class="quick-text"><b>Global</b></span>'

    const quickMenu = kel("div", "quick-menu")
    if (appConfig.GEN_AI_FEATURE) quickMenu.append(btnGenAI)
    quickMenu.append(btnNearby, btnAnon, btnChannel, btnGlobal)
    this.shortcut_list.replaceChildren(quickMenu)
    btnGenAI.onclick = async () => {
      if (this.isLocked) return

      const hasAIChat = db.c.find((ch) => ch.r.id === RikAIRoom.id)
      if (hasAIChat) {
        this.setGlobalChats(hasAIChat)
        this.isLocked = false
        return
      }

      this.isLocked = true
      const getAIChats = await modal.loading(xhr.get("/x/room/get-kirai"))
      if (!getAIChats || !getAIChats.ok) {
        await modal.alert(lang[getAIChats.msg] || lang.ERROR)
        this.isLocked = false
        return
      }
      this.isLocked = false
      this.setGlobalChats(getAIChats.data)
    }
    btnGlobal.onclick = async () => {
      if (this.isLocked) return

      const hasGlobalChat = db.c.find((ch) => ch.r.id === "696969")
      if (hasGlobalChat) {
        this.setGlobalChats(hasGlobalChat)
        this.isLocked = false
        return
      }

      this.isLocked = true
      const getGlobalChats = await modal.loading(xhr.get("/x/room/get-global"))
      if (!getGlobalChats || !getGlobalChats.ok) {
        await modal.alert(lang[getGlobalChats.msg] || lang.ERROR)
        this.isLocked = false
        return
      }
      this.isLocked = false
      this.setGlobalChats(getGlobalChats.data)
    }
  }
  private setGlobalChats(data: IChatsF): void {
    if (!db.c.find((ch) => ch.r.id === data.r.id)) {
      db.c.push(data)
      this.update({
        chat: data.m[data.m.length - 1] || noMessage(),
        users: data.u,
        roomdata: data.r
      })
    }

    if (userState.content?.role === "room") {
      if (userState.content.isLocked) return
      const room = userState.content as Room
      if (room.key === data.r.id) return
    }
    const newRoomChat = new Room({
      data: data.r,
      users: data.u
    })
    adap.swipe(newRoomChat)
  }
  private writeTypeList(): void {
    Object.keys(typeOrder)
      .sort((a, b) => {
        if (typeOrder[a] > typeOrder[b]) return 1
        if (typeOrder[a] < typeOrder[b]) return -1
        return 0
      })
      .forEach((k) => {
        const card = new FolderCard({ chats: this, typeName: k as TChatsTypeF }).run()
        this.folders.add(card)
        this.type_list.append(card.html)
      })
  }
  private writeIfEmpty(): void {
    const oldNomore: HTMLParagraphElement | null = this.el.querySelector(".nomore")
    const oldFindmore: HTMLDivElement | null = this.el.querySelector(".btn-findmore")
    if (this.list.entries.length < 1) {
      if (!oldFindmore) {
        const findmore = kel("p", "btn btn-findmore", { e: `<span class="quick-icon"><i class="fa-solid fa-magnifying-glass"></i></span><span class="quick-text"><b>${lang.FIND_SEARCH}</b><small>Cari teman dan pengguna lain</small></span><i class="fa-solid fa-chevron-right quick-arrow"></i>` })
        findmore.onclick = () => {
          if (this.isLocked) return
          const navFind = qutor(".nav-find")
          if (navFind) navFind.click()
        }
        this.card_list.prepend(findmore)
      }
      if (!oldNomore) {
        const nomore = kel("p", "nomore", { e: `${lang.CHTS_NOCHAT}<br/>${lang.CHTS_PLS}` })
        this.card_list.prepend(nomore)
      }
    } else {
      if (oldNomore) oldNomore.remove()
      if (oldFindmore) oldFindmore.remove()
    }
  }
  public setTypeList(chatType: TChatsTypeF = "all"): void {
    this.folders.enabled = chatType
    this.applyChatFilter()
  }
  private applyChatFilter(): void {
    const chatType = this.folders.enabled
    this.list.entries.forEach((chat) => {
      const pref = chatPref(chat.id)
      const deleted = Boolean(pref.hiddenAt && chat.lastTimestamp <= pref.hiddenAt)
      const matchesArchive = chatType === "archived" ? Boolean(pref.archive) : !pref.archive
      const matchesType =
        chatType === "all" || chatType === "archived" ||
        (chatType === "unread" ? chat.unread >= 1 : chat.data.type === chatType)
      const matchesSearch = !this.searchQuery || (chat.html.textContent || "").toLowerCase().includes(this.searchQuery)
      if (!deleted && matchesArchive && matchesType && matchesSearch) chat.show()
      else chat.hide()
    })
    this.shortcut_list.style.display = this.searchQuery ? "none" : ""
  }
  private sortCards(): void {
    const sorted = [...this.list.entries].sort((a, b) => {
      const pinA = chatPref(a.id).pin ? 1 : 0
      const pinB = chatPref(b.id).pin ? 1 : 0
      if (pinA !== pinB) return pinB - pinA
      return b.lastTimestamp - a.lastTimestamp
    })
    // Pindahkan hanya kartu yang posisinya berubah; append semua kartu
    // pada tiap pesan masuk memicu layout ulang daftar penuh.
    let anchor: Node | null = null
    for (let i = sorted.length - 1; i >= 0; i--) {
      const html = sorted[i].html
      if (html.parentElement !== this.card_list || html.nextSibling !== anchor) {
        this.card_list.insertBefore(html, anchor)
      }
      anchor = html
    }
  }
  openChatActions(card: ChatBuilder): void {
    document.querySelectorAll(".chat-action-picker").forEach((el) => el.remove())
    const pref = chatPref(card.id)
    const overlay = kel("div", "chat-action-picker")
    overlay.innerHTML = `<div class="chat-action-sheet">
      <div class="chat-action-head"><div><h2></h2><p>Pilih tindakan untuk chat ini.</p></div><button type="button" class="chat-action-close" aria-label="Tutup"><i class="fa-solid fa-xmark"></i></button></div>
      <button type="button" class="chat-action-btn" data-action="${pref.pin ? "unpin" : "pin"}"><span class="chat-action-icon tone-violet"><i class="fa-solid fa-thumbtack"></i></span><span><b>${pref.pin ? "Lepas Sematan" : "Sematkan"}</b><small>${pref.pin ? "Kembalikan ke urutan biasa" : "Selalu tampil di urutan atas"}</small></span></button>
      <button type="button" class="chat-action-btn" data-action="${pref.archive ? "unarchive" : "archive"}"><span class="chat-action-icon tone-green"><i class="fa-solid fa-box-archive"></i></span><span><b>${pref.archive ? "Buka Arsip" : "Arsipkan"}</b><small>${pref.archive ? "Kembalikan ke daftar utama" : "Sembunyikan dari daftar utama"}</small></span></button>
      <button type="button" class="chat-action-btn" data-action="chatlock"><span class="chat-action-icon tone-amber"><i class="fa-solid ${isChatLocked(card.id) ? "fa-lock-open" : "fa-lock"}"></i></span><span><b>${isChatLocked(card.id) ? "Buka Kunci Chat" : "Kunci Chat"}</b><small>${isChatLocked(card.id) ? "Hapus kunci PIN dari chat ini" : "Wajib PIN untuk membuka chat ini"}</small></span></button>
      <button type="button" class="chat-action-btn" data-action="clear"><span class="chat-action-icon tone-violet"><i class="fa-solid fa-broom"></i></span><span><b>Bersihkan Chat</b><small>Semua pesan hilang dari tampilan kamu</small></span></button>
      <button type="button" class="chat-action-btn danger" data-action="delete"><span class="chat-action-icon tone-red"><i class="fa-solid fa-trash"></i></span><span><b>Hapus Chat</b><small>Hanya hilang dari daftar kamu</small></span></button>
    </div>`
    const title = overlay.querySelector("h2") as HTMLHeadingElement
    title.textContent = card.data.long || card.data.short || "Chat"
    ;(overlay.querySelector(".chat-action-close") as HTMLButtonElement).onclick = () => overlay.remove()
    overlay.onclick = (event) => { if (event.target === overlay) overlay.remove() }
    overlay.querySelectorAll<HTMLButtonElement>(".chat-action-btn").forEach((button) => {
      button.onclick = async () => {
        const rawAction = button.dataset.action
        document.querySelectorAll(".chat-action-picker").forEach((el) => el.remove())
        if (rawAction === "chatlock") {
          if (isChatLocked(card.id)) {
            const ok = await promptVerifyChatPin(card.data.long || card.data.short, card.data.image, card.data.type === "group" ? "group" : "user")
            if (!ok) return
            unlockChatRoom(card.id)
            card.refreshLock()
            notip({ ic: "lock-open", a: "Kunci chat dibuka", b: card.data.long || card.data.short, c: "5" })
          } else {
            if (!hasChatPin()) {
              const created = await promptCreateChatPin()
              if (!created) return
            }
            lockChatRoom(card.id)
            card.refreshLock()
            notip({ ic: "lock", a: "Chat terkunci", b: "Masukkan PIN untuk membukanya lagi.", c: "5" })
          }
          return
        }
        if (rawAction === "clear") {
          // Chat terkunci wajib PIN dulu sebelum bisa dibersihkan.
          if (isChatLocked(card.id)) {
            const ok = await promptVerifyChatPin(card.data.long || card.data.short, card.data.image, card.data.type === "group" ? "group" : "user")
            if (!ok) return
          }
          const cleared = await confirmAndClearChat({
            roomId: card.id,
            roomType: card.data.type === "group" ? "group" : "user",
            roomdata: card.data,
            users: card.users
          })
          if (cleared) {
            card.refreshLock()
            this.sortCards()
            this.applyChatFilter()
            this.folders.entries.forEach((folder) => folder.updateUnread())
          }
          return
        }
        const action = rawAction as ChatPrefAction
        if (action === "delete") {
          const yes = await modal.confirm({
            ic: "trash",
            msg: `Hapus chat dengan ${card.data.long || card.data.short} dari daftar kamu? Chat lawan bicara tidak ikut terhapus. Chat akan muncul lagi jika ada pesan baru.`,
            okx: "Hapus"
          })
          if (!yes) return
        }
        button.disabled = true
        const ok = await saveChatPref(card.id, action)
        if (!ok) {
          button.disabled = false
          notip({ ic: "triangle-exclamation", a: "Gagal menyimpan", b: "Coba lagi sebentar.", c: "4" })
          return
        }
        card.setPinned(Boolean(chatPref(card.id).pin))
        this.sortCards()
        this.applyChatFilter()
        this.folders.entries.forEach((folder) => folder.updateUnread())
        const labels: { [key in ChatPrefAction]: string } = {
          pin: "Chat disematkan",
          unpin: "Sematan dilepas",
          archive: "Chat diarsipkan",
          unarchive: "Chat dibuka dari arsip",
          delete: "Chat dihapus dari daftar kamu"
        }
        notip({ ic: action === "delete" ? "trash" : action.includes("archive") ? "box-archive" : "thumbtack", a: labels[action], b: card.data.long || card.data.short, c: "4" })
      }
    })
    document.body.append(overlay)
  }
  refreshStories(): void {
    void this.stories.load()
  }
  updateData(roomdata: IRoomDataF): void {
    const card = this.list.get(roomdata.id)
    if (card) card.updateData(roomdata)
  }
  deleteData(roomid: string): void {
    const card = this.list.get(roomid)
    if (card) {
      card.html.remove()
      this.list.remove(roomid)
    }
    this.folders.entries.forEach((folder) => folder.updateUnread())
    this.writeIfEmpty()
  }
  update(s: { chat: IMessageF; users: IUserF[]; roomdata: IRoomDataF }): void {
    if (s.roomdata.id === RikAIRoom.id) return
    let card = this.list.get(s.roomdata.id)
    if (!card) {
      card = new ChatBuilder({ data: s.roomdata, users: s.users, chat: s.chat, parent: this }).run()
      this.list.add(card)
    }
    const read = s.chat.userid === db.me.id || (s.chat.readers && s.chat.readers.find((usr) => usr === db.me.id)) || s.chat.type === "deleted" || s.chat.type === "call" || s.chat.id === "-1"
    if (!read) card.addUnread(1)
    card.updateChat(s.chat, s.roomdata)
    if (!card.html.parentElement) this.card_list.append(card.html)
    this.sortCards()
    this.setTypeList(this.folders.enabled)

    this.folders.entries.forEach((folder) => folder.updateUnread())
    this.writeIfEmpty()
  }
  setUnread(roomid: string, unread: number) {
    const card = this.list.get(roomid)
    if (card) card.setUnread(unread)
    this.folders.entries.forEach((folder) => folder.updateUnread())
  }
  async destroy(instant?: boolean): Promise<void> {
    this.stories.destroy()
    this.el.classList.add("out")
    if (!instant) await modal.waittime()
    this.isLocked = false
    this.el.remove()
    this.list.entries.forEach((ch) => {
      this.list.remove(ch.id)
    })
    this.folders.entries.forEach((folder) => {
      this.folders.remove(folder.json.type)
    })
  }
  run(): void {
    userState.center = this
    this.createElement()
    epm().append(this.el)
    this.writeTypeList()
    this.writeChatList()
    refreshNearbyIfEnabled()
    this.stories.start()
    this.setTypeList(this.folders.enabled)
  }
}
