import { epm, kel } from "../../helper/kel"
import modal from "../../helper/modal"
import sdate from "../../helper/sdate"
import setbadge from "../../helper/setbadge"
import xhr from "../../helper/xhr"
import adap from "../../main/adaptiveState"
import userState from "../../main/userState"
import db from "../../manager/db"
import { IUserF } from "../../types/db.types"
import { PrimaryClass } from "../../types/userState.types"

type ChannelSummary = {
  id: string
  name: string
  desc: string
  icon: string
  official: boolean
  owner: IUserF | null
  followers: number
  following: boolean
  mine: boolean
  canPost: boolean
  posts: number
  createdAt: number
  lastPost: { id: string; text: string; hasPhoto: boolean; ts: number } | null
}

type ChannelComment = { id: string; text: string; ts: number; user: IUserF | null; mine: boolean }
type ChannelPost = {
  id: string
  text: string
  image?: string
  ts: number
  user: IUserF | null
  likes: number
  liked: boolean
  comments: ChannelComment[]
  mine: boolean
  canDelete: boolean
}

function textEl(tag: "div" | "p" | "span" | "b" | "small", className: string, text: string): HTMLElement {
  const el = kel(tag, className)
  el.textContent = text
  return el
}

async function compressPhoto(file: File): Promise<string> {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" } as ImageBitmapOptions).catch(() => createImageBitmap(file))
    const maxSide = 1280
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement("canvas")
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const ctx = canvas.getContext("2d")
    if (!ctx) throw new Error("canvas")
    ctx.fillStyle = "#ffffff"
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close()
    let data = canvas.toDataURL("image/jpeg", 0.85)
    for (const quality of [0.75, 0.65, 0.55, 0.45]) {
      if (data.length < 900000) break
      data = canvas.toDataURL("image/jpeg", quality)
    }
    return data
  } catch {
    return await new Promise<string>((resolve) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result?.toString() || "")
      reader.onerror = () => resolve("")
      reader.readAsDataURL(file)
    })
  }
}

export default class Channels implements PrimaryClass {
  readonly role = "channels"
  king: "center" | "content" = "content"
  isLocked = false
  classBefore?: PrimaryClass
  private el: HTMLDivElement
  private wall: HTMLDivElement
  private btnBack: HTMLDivElement
  private title: HTMLDivElement
  private channels: ChannelSummary[] = []
  private current: ChannelSummary | null = null
  private searchQuery = ""

  constructor(s?: { classBefore?: PrimaryClass }) {
    this.classBefore = s?.classBefore
  }

  private createElement(): void {
    this.el = kel("div", "Channels pmcontent")
    this.btnBack = kel("div", "btn btn-back", { e: '<i class="fa-solid fa-chevron-left fa-fw"></i>' })
    this.title = kel("div", "sect-title", { e: "Channel Publik" })
    const top = kel("div", "top", { e: [this.btnBack, this.title] })
    this.wall = kel("div", "wall channel-wall")
    this.el.append(top, this.wall)
    this.btnBack.onclick = () => {
      if (this.current) {
        this.current = null
        this.title.textContent = "Channel Publik"
        void this.loadList()
      } else {
        adap.swipe(this.classBefore)
      }
    }
  }

  private channelIcon(channel: ChannelSummary, large = false): HTMLDivElement {
    const icon = kel("div", large ? "channel-icon large" : "channel-icon")
    icon.innerHTML = `<i class="fa-solid fa-${channel.official ? "bullhorn" : channel.icon || "tower-broadcast"}"></i>`
    return icon
  }

  private async loadList(): Promise<void> {
    this.wall.innerHTML = '<div class="channel-loading"><i class="fa-solid fa-circle-notch fa-spin"></i> Memuat channel...</div>'
    const result = await xhr.get("/x/channels")
    if (!result?.ok) {
      this.wall.innerHTML = ""
      this.wall.append(textEl("p", "channel-empty", "Gagal memuat channel. Coba lagi ya."))
      return
    }
    this.channels = (result.data?.channels || []) as ChannelSummary[]
    this.renderList()
  }

  private renderList(): void {
    this.wall.innerHTML = ""
    const hero = kel("div", "channel-hero")
    hero.innerHTML = '<div class="channel-hero-icon"><i class="fa-solid fa-tower-broadcast"></i></div>'
    const heroText = kel("div", "channel-hero-text")
    heroText.append(
      textEl("b", "", "Ikuti channel favoritmu"),
      textEl("small", "", "Pengumuman, komunitas, dan info terbaru dari pengguna Rik Free Chat.")
    )
    hero.append(heroText)

    const search = kel("div", "channel-search")
    search.innerHTML = '<i class="fa-solid fa-magnifying-glass"></i>'
    const searchInput = kel("input", "", { a: { type: "search", placeholder: "Cari channel..." } }) as HTMLInputElement
    searchInput.value = this.searchQuery
    searchInput.oninput = () => {
      this.searchQuery = searchInput.value.trim().toLowerCase()
      this.renderCards(listBox)
    }
    search.append(searchInput)

    const createBtn = kel("button", "channel-create-btn", { e: '<i class="fa-solid fa-plus"></i><span>Buat Channel</span>' }) as HTMLButtonElement
    createBtn.type = "button"
    const createBox = kel("div", "channel-create hidden")
    const nameInput = kel("input", "channel-input", { a: { type: "text", maxlength: "60", placeholder: "Nama channel" } }) as HTMLInputElement
    const descInput = kel("textarea", "channel-textarea", {
      a: { maxlength: "300", rows: "3", placeholder: "Deskripsi channel (boleh kosong)" }
    }) as HTMLTextAreaElement
    const submit = kel("button", "channel-primary", { e: "Buat Channel" }) as HTMLButtonElement
    submit.type = "button"
    submit.onclick = async () => {
      if (this.isLocked) return
      const name = nameInput.value.trim()
      if (name.length < 3) return modal.alert("Nama channel minimal 3 huruf.")
      this.isLocked = true
      const result = await modal.loading(xhr.post("/x/channels", { name, desc: descInput.value.trim() }))
      this.isLocked = false
      if (!result?.ok) {
        return modal.alert(
          result?.msg === "CHANNEL_NAME_TAKEN"
            ? "Nama channel sudah dipakai. Pilih nama lain ya."
            : result?.msg === "CHANNEL_LIMIT"
              ? "Kamu sudah mencapai batas 10 channel."
              : "Gagal membuat channel. Coba lagi ya."
        )
      }
      await this.openChannel(result.data.channel.id)
    }
    createBox.append(nameInput, descInput, submit)
    createBtn.onclick = () => {
      createBox.classList.toggle("hidden")
      if (!createBox.classList.contains("hidden")) nameInput.focus()
    }

    const listBox = kel("div", "channel-list")
    this.wall.append(hero, search, createBtn, createBox, listBox)
    this.renderCards(listBox)
  }

  private renderCards(listBox: HTMLDivElement): void {
    listBox.innerHTML = ""
    const filtered = this.channels.filter(
      (channel) =>
        !this.searchQuery ||
        channel.name.toLowerCase().includes(this.searchQuery) ||
        channel.desc.toLowerCase().includes(this.searchQuery)
    )
    if (!filtered.length) {
      listBox.append(textEl("p", "channel-empty", "Belum ada channel yang cocok."))
      return
    }
    filtered.forEach((channel) => {
      const card = kel("div", "channel-card")
      const main = kel("button", "channel-card-main") as HTMLButtonElement
      main.type = "button"
      const info = kel("span", "channel-card-info")
      const name = kel("b", "channel-name")
      name.append(textEl("span", "channel-name-text", channel.name))
      if (channel.official) {
        const badge = kel("span", "channel-official", { e: '<i class="fa-solid fa-circle-check"></i> Resmi' })
        name.append(badge)
      }
      const meta = textEl(
        "small",
        "channel-meta",
        `${channel.followers} pengikut · ${channel.posts} postingan${channel.owner ? ` · oleh ${channel.owner.displayname}` : ""}`
      )
      info.append(name, meta)
      if (channel.desc) info.append(textEl("small", "channel-desc", channel.desc))
      if (channel.lastPost) {
        info.append(
          textEl("small", "channel-last", `${channel.lastPost.hasPhoto && !channel.lastPost.text ? "Foto" : channel.lastPost.text} · ${sdate.timeago(channel.lastPost.ts, true)}`)
        )
      }
      main.append(this.channelIcon(channel), info)
      main.onclick = () => void this.openChannel(channel.id)

      const follow = kel("button", channel.following ? "channel-follow on" : "channel-follow", {
        e: channel.following ? "Mengikuti" : "Ikuti"
      }) as HTMLButtonElement
      follow.type = "button"
      follow.onclick = async (event) => {
        event.stopPropagation()
        await this.toggleFollow(channel, follow)
      }
      card.append(main, follow)
      listBox.append(card)
    })
  }

  private async toggleFollow(channel: ChannelSummary, button?: HTMLButtonElement): Promise<void> {
    if (this.isLocked) return
    this.isLocked = true
    const result = await xhr.post(`/x/channels/${channel.id}/follow`, { follow: !channel.following })
    this.isLocked = false
    if (!result?.ok) return modal.alert("Gagal mengubah status mengikuti.")
    const updated = result.data.channel as ChannelSummary
    Object.assign(channel, updated)
    if (this.current?.id === channel.id) this.current = channel
    if (button) {
      button.textContent = channel.following ? "Mengikuti" : "Ikuti"
      button.classList.toggle("on", channel.following)
    }
  }

  private async openChannel(channelId: string): Promise<void> {
    this.wall.innerHTML = '<div class="channel-loading"><i class="fa-solid fa-circle-notch fa-spin"></i> Membuka channel...</div>'
    const result = await xhr.get(`/x/channels/${channelId}`)
    if (!result?.ok) {
      await modal.alert("Channel tidak ditemukan.")
      return this.loadList()
    }
    this.current = result.data.channel as ChannelSummary
    this.title.textContent = this.current.name
    this.renderDetail(result.data.posts as ChannelPost[])
  }

  private renderDetail(posts: ChannelPost[]): void {
    const channel = this.current
    if (!channel) return
    this.wall.innerHTML = ""

    const head = kel("div", "channel-detail-head")
    const info = kel("div", "channel-detail-info")
    const name = kel("h2", "channel-detail-name")
    name.append(textEl("span", "channel-name-text", channel.name))
    if (channel.official) name.append(kel("span", "channel-official", { e: '<i class="fa-solid fa-circle-check"></i> Resmi' }))
    info.append(name)
    if (channel.desc) info.append(textEl("p", "channel-detail-desc", channel.desc))
    info.append(
      textEl(
        "small",
        "channel-meta",
        `${channel.followers} pengikut · ${channel.posts} postingan${channel.owner ? ` · Admin ${channel.owner.displayname}` : ""}`
      )
    )
    const actions = kel("div", "channel-detail-actions")
    const follow = kel("button", channel.following ? "channel-follow on" : "channel-follow", {
      e: channel.following ? "Mengikuti" : "Ikuti Channel"
    }) as HTMLButtonElement
    follow.type = "button"
    follow.onclick = async () => {
      await this.toggleFollow(channel, follow)
      void this.openChannel(channel.id)
    }
    actions.append(follow)
    const report = kel("button", "channel-icon-btn", { e: '<i class="fa-solid fa-flag"></i>' }) as HTMLButtonElement
    report.type = "button"
    report.title = "Laporkan channel"
    report.onclick = async () => {
      const yes = await modal.confirm("Laporkan channel ini ke admin?")
      if (!yes) return
      const result = await xhr.post(`/x/channels/${channel.id}/report`, {})
      await modal.alert(result?.ok ? "Terima kasih, laporan terkirim." : "Gagal mengirim laporan.")
    }
    actions.append(report)
    if (channel.mine || db.me.admin) {
      const del = kel("button", "channel-icon-btn danger", { e: '<i class="fa-solid fa-trash"></i>' }) as HTMLButtonElement
      del.type = "button"
      del.title = "Hapus channel"
      del.onclick = async () => {
        const yes = await modal.confirm(`Hapus channel "${channel.name}" beserta semua postingannya?`)
        if (!yes) return
        const result = await modal.loading(xhr.post(`/x/channels/${channel.id}/delete`, {}))
        if (!result?.ok) return modal.alert("Gagal menghapus channel.")
        this.current = null
        this.title.textContent = "Channel Publik"
        await this.loadList()
      }
      actions.append(del)
    }
    head.append(this.channelIcon(channel, true), info, actions)
    this.wall.append(head)

    if (channel.canPost) this.wall.append(this.composer(channel))

    const postBox = kel("div", "channel-posts")
    if (!posts.length) postBox.append(textEl("p", "channel-empty", "Belum ada postingan di channel ini."))
    posts.forEach((post) => postBox.append(this.postCard(channel, post)))
    this.wall.append(postBox)
    this.wall.scrollTop = 0
  }

  private composer(channel: ChannelSummary): HTMLDivElement {
    const box = kel("div", "channel-composer")
    const textarea = kel("textarea", "channel-textarea", {
      a: { maxlength: "2000", rows: "3", placeholder: `Posting ke ${channel.name}...` }
    }) as HTMLTextAreaElement
    const preview = kel("div", "channel-preview hidden")
    const row = kel("div", "channel-composer-row")
    const photoBtn = kel("button", "channel-photo-btn", { e: '<i class="fa-solid fa-image"></i><span>Foto</span>' }) as HTMLButtonElement
    photoBtn.type = "button"
    const fileInput = kel("input", "hidden", { a: { type: "file", accept: "image/*" } }) as HTMLInputElement
    let photoData = ""
    photoBtn.onclick = () => fileInput.click()
    fileInput.onchange = async () => {
      const file = fileInput.files?.[0]
      if (!file) return
      photoData = await compressPhoto(file)
      preview.innerHTML = ""
      if (photoData) {
        const img = new Image()
        img.src = photoData
        img.alt = "Pratinjau foto"
        const remove = kel("button", "channel-preview-remove", { e: '<i class="fa-solid fa-xmark"></i>' }) as HTMLButtonElement
        remove.type = "button"
        remove.onclick = () => {
          photoData = ""
          fileInput.value = ""
          preview.innerHTML = ""
          preview.classList.add("hidden")
        }
        preview.append(img, remove)
        preview.classList.remove("hidden")
      }
    }
    const submit = kel("button", "channel-primary", { e: '<i class="fa-solid fa-paper-plane"></i><span>Posting</span>' }) as HTMLButtonElement
    submit.type = "button"
    submit.onclick = async () => {
      if (this.isLocked) return
      const text = textarea.value.trim()
      if (!text && !photoData) return modal.alert("Tulis sesuatu atau pilih foto dulu ya.")
      this.isLocked = true
      const result = await modal.loading(
        xhr.upload(`/x/channels/${channel.id}/post`, { text, file: photoData || undefined }, true),
        "Mengirim postingan..."
      )
      this.isLocked = false
      if (!result?.ok) return modal.alert("Gagal mengirim postingan. Coba lagi ya.")
      await this.openChannel(channel.id)
    }
    row.append(photoBtn, submit)
    box.append(textarea, preview, fileInput, row)
    return box
  }

  private postCard(channel: ChannelSummary, post: ChannelPost): HTMLDivElement {
    const card = kel("article", "channel-post")
    const head = kel("div", "channel-post-head")
    const avatar = new Image()
    avatar.loading = "lazy"
    avatar.decoding = "async"
    avatar.src = post.user?.image ? `/file/user/${post.user.image}` : "/assets/user.jpg?v=2"
    avatar.onerror = () => (avatar.src = "/assets/user.jpg?v=2")
    avatar.alt = post.user?.username || "Pengguna"
    const who = kel("div", "channel-post-who")
    const name = kel("b")
    name.textContent = post.user?.displayname || "Pengguna"
    if (post.user?.badges) setbadge(name, post.user.badges)
    who.append(name, textEl("small", "", `${post.user ? `@${post.user.username} · ` : ""}${sdate.timeago(post.ts, true)}`))
    head.append(avatar, who)

    const menu = kel("div", "channel-post-menu")
    const report = kel("button", "channel-icon-btn small", { e: '<i class="fa-solid fa-flag"></i>' }) as HTMLButtonElement
    report.type = "button"
    report.title = "Laporkan postingan"
    report.onclick = async () => {
      const yes = await modal.confirm("Laporkan postingan ini ke admin?")
      if (!yes) return
      const result = await xhr.post(`/x/channels/${channel.id}/post/${post.id}/report`, {})
      await modal.alert(result?.ok ? "Terima kasih, laporan terkirim." : "Gagal mengirim laporan.")
    }
    menu.append(report)
    if (post.canDelete) {
      const del = kel("button", "channel-icon-btn small danger", { e: '<i class="fa-solid fa-trash"></i>' }) as HTMLButtonElement
      del.type = "button"
      del.title = "Hapus postingan"
      del.onclick = async () => {
        const yes = await modal.confirm("Hapus postingan ini?")
        if (!yes) return
        const result = await xhr.post(`/x/channels/${channel.id}/post/${post.id}/delete`, {})
        if (!result?.ok) return modal.alert("Gagal menghapus postingan.")
        card.remove()
      }
      menu.append(del)
    }
    head.append(menu)
    card.append(head)

    if (post.text) card.append(textEl("p", "channel-post-text", post.text))
    if (post.image) {
      const img = new Image()
      img.loading = "lazy"
      img.decoding = "async"
      img.className = "channel-post-image"
      img.src = post.image
      img.alt = "Foto postingan channel"
      card.append(img)
    }

    const actions = kel("div", "channel-post-actions")
    const like = kel("button", post.liked ? "channel-action liked" : "channel-action") as HTMLButtonElement
    like.type = "button"
    const renderLike = () => {
      like.innerHTML = `<i class="fa-${post.liked ? "solid" : "regular"} fa-heart"></i><span>${post.likes}</span>`
    }
    renderLike()
    like.onclick = async () => {
      const result = await xhr.post(`/x/channels/${channel.id}/post/${post.id}/like`, {})
      if (!result?.ok) return
      post.likes = result.data.likes
      post.liked = result.data.liked
      like.classList.toggle("liked", post.liked)
      renderLike()
    }
    const commentToggle = kel("button", "channel-action", {
      e: `<i class="fa-regular fa-comment"></i><span>${post.comments.length}</span>`
    }) as HTMLButtonElement
    commentToggle.type = "button"
    actions.append(like, commentToggle)
    card.append(actions)

    const commentsBox = kel("div", "channel-comments hidden")
    const renderComments = () => {
      commentsBox.innerHTML = ""
      post.comments.forEach((comment) => {
        const row = kel("div", "channel-comment")
        const img = new Image()
        img.loading = "lazy"
        img.decoding = "async"
        img.src = comment.user?.image ? `/file/user/${comment.user.image}` : "/assets/user.jpg?v=2"
        img.onerror = () => (img.src = "/assets/user.jpg?v=2")
        img.alt = comment.user?.username || "Pengguna"
        const body = kel("div", "channel-comment-body")
        const cname = kel("b")
        cname.textContent = comment.user?.displayname || "Pengguna"
        if (comment.user?.badges) setbadge(cname, comment.user.badges)
        body.append(cname, textEl("p", "", comment.text), textEl("small", "", sdate.timeago(comment.ts, true)))
        row.append(img, body)
        if (comment.mine || channel.canPost) {
          const del = kel("button", "channel-icon-btn small danger", { e: '<i class="fa-solid fa-trash"></i>' }) as HTMLButtonElement
          del.type = "button"
          del.title = "Hapus komentar"
          del.onclick = async () => {
            const result = await xhr.post(`/x/channels/${channel.id}/post/${post.id}/comment/${comment.id}/delete`, {})
            if (!result?.ok) return modal.alert("Gagal menghapus komentar.")
            post.comments = post.comments.filter((item) => item.id !== comment.id)
            commentToggle.innerHTML = `<i class="fa-regular fa-comment"></i><span>${post.comments.length}</span>`
            renderComments()
          }
          row.append(del)
        }
        commentsBox.append(row)
      })
      const form = kel("div", "channel-comment-form")
      const input = kel("input", "channel-input", { a: { type: "text", maxlength: "300", placeholder: "Tulis komentar..." } }) as HTMLInputElement
      const send = kel("button", "channel-comment-send", { e: '<i class="fa-solid fa-paper-plane"></i>' }) as HTMLButtonElement
      send.type = "button"
      const submitComment = async () => {
        const text = input.value.trim()
        if (!text) return
        const result = await xhr.post(`/x/channels/${channel.id}/post/${post.id}/comment`, { text })
        if (!result?.ok) return modal.alert("Gagal mengirim komentar.")
        post.comments.push(result.data.comment as ChannelComment)
        commentToggle.innerHTML = `<i class="fa-regular fa-comment"></i><span>${post.comments.length}</span>`
        renderComments()
      }
      send.onclick = submitComment
      input.onkeydown = (event) => {
        if (event.key === "Enter") void submitComment()
      }
      form.append(input, send)
      commentsBox.append(form)
    }
    renderComments()
    commentToggle.onclick = () => commentsBox.classList.toggle("hidden")
    card.append(commentsBox)
    return card
  }

  update(): void {}
  async destroy(instant?: boolean): Promise<void> {
    this.el.classList.add("out")
    if (!instant) await modal.waittime()
    this.isLocked = false
    this.el.remove()
  }
  run(): void {
    userState.content = this
    this.createElement()
    epm().append(this.el)
    void this.loadList()
  }
}
