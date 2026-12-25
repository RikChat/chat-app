import { escapeHTML } from "../../../helper/escaper"
import { kel, eroot } from "../../../helper/kel"
import { lang } from "../../../helper/lang"
import modal from "../../../helper/modal"
import xhr from "../../../helper/xhr"
import db from "../../../manager/db"
import { IUserF } from "../../../types/db.types"
import { IStoryF, IStoryGroupF } from "../../../types/stories.types"

const STORY_COLORS = ["#6c3bff", "#1b0a6b", "#d6336c", "#f08c00", "#0ca678", "#17141f"]
const STORY_DURATION = 5000

function avatarUrl(user?: IUserF): string {
  return user?.image ? `/file/user/${user.image}` : "/assets/user.jpg?v=2"
}

function relativeTime(ts: number): string {
  const diff = Math.max(0, Date.now() - ts)
  const minutes = Math.floor(diff / 60000)
  if (minutes < 1) return lang.STORY_JUST_NOW || "baru saja"
  if (minutes < 60) return `${minutes} ${lang.STORY_MINUTES_AGO || "mnt lalu"}`
  const hours = Math.floor(minutes / 60)
  return `${hours} ${lang.STORY_HOURS_AGO || "jam lalu"}`
}

async function compressStoryImage(file: File): Promise<{ src: string; name: string }> {
  if (file.type === "image/gif" && file.size <= 2500000) {
    const src = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result?.toString() || "")
      reader.onerror = () => reject(new Error("read"))
      reader.readAsDataURL(file)
    })
    return { src, name: file.name }
  }
  // Sama seperti foto chat: sisi terpanjang maks 1600px, JPEG kualitas
  // menurun sampai aman di bawah batas server.
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" } as ImageBitmapOptions).catch(() => createImageBitmap(file))
  const maxSide = 1200
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
  const width = Math.max(1, Math.round(bitmap.width * scale))
  const height = Math.max(1, Math.round(bitmap.height * scale))
  const canvas = document.createElement("canvas")
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext("2d")
  if (!ctx) throw new Error("canvas")
  ctx.fillStyle = "#ffffff"
  ctx.fillRect(0, 0, width, height)
  ctx.drawImage(bitmap, 0, 0, width, height)
  bitmap.close()
  let src = canvas.toDataURL("image/jpeg", 0.85)
  for (const quality of [0.75, 0.65, 0.55]) {
    if (src.length < 900000) break
    src = canvas.toDataURL("image/jpeg", quality)
  }
  const base = file.name.replace(/\.[a-zA-Z0-9]+$/, "") || "story"
  return { src, name: `${base}.jpg` }
}

type StoryVideo = { blob: Blob; name: string; duration: number; mime: string; poster?: string }

// Coba putar/decode video di HP ini dan ambil satu frame sebagai poster.
// Video HP sering memakai codec HEVC/H.265 atau MOV yang tidak bisa
// diputar WebView: metadata terbaca, tetapi frame tidak pernah tampil
// dan yang muncul hanya ikon play bawaan raksasa. Probe ini membedakan
// video yang benar-benar bisa diputar dari yang harus dikonversi/ditolak
// dengan pesan jelas sebelum diunggah.
async function probeStoryVideo(objectUrl: string): Promise<{ duration: number; poster?: string; decodable: boolean }> {
  const video = document.createElement("video")
  video.muted = true
  video.playsInline = true
  video.preload = "auto"
  video.src = objectUrl
  const duration = await new Promise<number>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error("metadata")), 10000)
    video.onloadedmetadata = () => {
      window.clearTimeout(timer)
      resolve(video.duration)
    }
    video.onerror = () => {
      window.clearTimeout(timer)
      reject(new Error("metadata"))
    }
  })
  let decodable = false
  let poster: string | undefined
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error("frame")), 6000)
      const done = () => {
        window.clearTimeout(timer)
        resolve()
      }
      video.onseeked = done
      video.oncanplay = () => {
        if (video.readyState >= 2 && video.videoWidth > 0) done()
      }
      video.onerror = () => {
        window.clearTimeout(timer)
        reject(new Error("frame"))
      }
      const target = Math.min(0.15, Math.max(0, duration / 2))
      try {
        video.currentTime = target
      } catch {
        /* lanjut menunggu canplay */
      }
      if (video.readyState >= 2 && video.videoWidth > 0) done()
    })
    if (video.videoWidth > 0 && video.videoHeight > 0) {
      const maxSide = 540
      const scale = Math.min(1, maxSide / Math.max(video.videoWidth, video.videoHeight))
      const canvas = document.createElement("canvas")
      canvas.width = Math.max(2, Math.round(video.videoWidth * scale))
      canvas.height = Math.max(2, Math.round(video.videoHeight * scale))
      const ctx = canvas.getContext("2d")
      if (ctx) {
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
        poster = canvas.toDataURL("image/jpeg", 0.72)
        if (poster.length > 380000) poster = canvas.toDataURL("image/jpeg", 0.55)
        if (poster.length > 380000) poster = undefined
        decodable = true
      }
    }
  } catch {
    decodable = false
  }
  video.removeAttribute("src")
  video.load()
  return { duration, poster, decodable }
}

async function readStoryVideo(file: File, onProgress: (text: string) => void): Promise<StoryVideo> {
  if (file.size > 50000000) throw new Error("size")
  const objectUrl = URL.createObjectURL(file)
  try {
    const probe = await probeStoryVideo(objectUrl)
    const duration = probe.duration
    if (!Number.isFinite(duration) || duration <= 0) throw new Error("duration")
    if (duration > 60.5) throw new Error("long")
    const mime = (file.type || "video/mp4").split(";")[0].toLowerCase()
    // MOV dan video yang frame-nya tidak bisa di-decode HP ini (mis.
    // HEVC/H.265) tidak boleh diunggah apa adanya: di Story nanti hanya
    // muncul ikon play raksasa. Konversi dulu ke MP4/WebM yang bisa
    // diputar; bila HP ini juga tidak bisa mengonversinya, beri pesan
    // jelas, jangan unggah video yang pasti tidak tampil.
    const mustConvert = mime === "video/quicktime" || !probe.decodable
    // Video kecil yang terbukti bisa diputar dikirim apa adanya (suara
    // utuh) lengkap dengan poster frame-nya.
    if (!mustConvert && file.size <= 3800000) return { blob: file, name: file.name, duration, mime, poster: probe.poster }
    // Video besar / wajib konversi dikompres di HP. Bila hasil pertama
    // masih besar, ulangi lebih agresif sampai aman disimpan.
    if (typeof MediaRecorder !== "undefined") {
      const attempts = [
        { maxSide: 720, targetBytes: 2600000 },
        { maxSide: 540, targetBytes: 1800000 },
        { maxSide: 480, targetBytes: 1200000 }
      ]
      let smallest: StoryVideo | null = null
      for (const attempt of attempts) {
        const compressed = await compressStoryVideo(objectUrl, duration, attempt.maxSide, attempt.targetBytes, onProgress).catch(() => null)
        if (!compressed) continue
        if (!compressed.poster) compressed.poster = probe.poster
        if (!smallest || compressed.blob.size < smallest.blob.size) smallest = compressed
        if (compressed.blob.size <= 4200000) return compressed
      }
      if (smallest && smallest.blob.size <= 8000000) return smallest
    }
    if (mustConvert) throw new Error("codec")
    // Browser/WebView tidak bisa mengompres: video menengah yang bisa
    // diputar tetap bisa naik bertahap apa adanya.
    if (file.size <= 12000000) return { blob: file, name: file.name, duration, mime, poster: probe.poster }
    throw new Error("compress")
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}

async function compressStoryVideo(
  objectUrl: string,
  duration: number,
  maxSide: number,
  targetBytes: number,
  onProgress: (text: string) => void
): Promise<StoryVideo | null> {
  const video = document.createElement("video")
  video.playsInline = true
  video.src = objectUrl
  await new Promise<void>((resolve, reject) => {
    video.onloadedmetadata = () => resolve()
    video.onerror = () => reject(new Error("metadata"))
  })
  const scale = Math.min(1, maxSide / Math.max(video.videoWidth || maxSide, video.videoHeight || maxSide))
  const canvas = document.createElement("canvas")
  canvas.width = Math.max(2, Math.round((video.videoWidth || maxSide) * scale / 2) * 2)
  canvas.height = Math.max(2, Math.round((video.videoHeight || maxSide) * scale / 2) * 2)
  const ctx = canvas.getContext("2d")
  if (!ctx) return null
  const canvasStream = (canvas as HTMLCanvasElement & { captureStream?: (fps: number) => MediaStream }).captureStream?.(30)
  if (!canvasStream) return null
  // Coba ikutkan suara asli; bila browser menolak, lanjut tanpa suara
  // daripada gagal total.
  let stream: MediaStream = canvasStream
  try {
    const capturable = video as HTMLVideoElement & { captureStream?: () => MediaStream; mozCaptureStream?: () => MediaStream }
    const source = capturable.captureStream?.() || capturable.mozCaptureStream?.()
    const audioTracks = source?.getAudioTracks() || []
    if (audioTracks.length) stream = new MediaStream([...canvasStream.getVideoTracks(), ...audioTracks])
  } catch {
    stream = canvasStream
  }
  const mime = ["video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"].find((m) => MediaRecorder.isTypeSupported(m))
  if (!mime) return null
  const recorder = new MediaRecorder(stream, {
    mimeType: mime,
    videoBitsPerSecond: Math.max(250000, Math.floor((targetBytes * 8) / Math.max(duration, 1))),
    audioBitsPerSecond: 64000
  })
  const chunks: Blob[] = []
  recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data) }
  const done = new Promise<Blob>((resolve) => { recorder.onstop = () => resolve(new Blob(chunks, { type: mime.split(";")[0] })) })
  let raf = 0
  const draw = (): void => {
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
    if (duration > 0) onProgress(`${lang.STORY_COMPRESSING_VIDEO || "Mengompres video..."} ${Math.min(99, Math.floor((video.currentTime / duration) * 100))}%`)
    raf = requestAnimationFrame(draw)
  }
  recorder.start(250)
  draw()
  video.muted = true
  try {
    await video.play()
  } catch {
    cancelAnimationFrame(raf)
    try { recorder.stop() } catch { /* abaikan */ }
    return null
  }
  await new Promise<void>((resolve) => {
    video.onended = () => resolve()
    window.setTimeout(resolve, (duration + 5) * 1000)
  })
  cancelAnimationFrame(raf)
  try { recorder.stop() } catch { /* abaikan */ }
  const blob = await done
  if (!blob.size) return null
  const cleanMime = mime.split(";")[0]
  return { blob, name: cleanMime === "video/mp4" ? "story.mp4" : "story.webm", duration, mime: cleanMime }
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = reader.result?.toString() || ""
      resolve(result.slice(result.indexOf(",") + 1))
    }
    reader.onerror = () => reject(new Error("read"))
    reader.readAsDataURL(blob)
  })
}

// Unggah bertahap: video dipotong kecil-kecil supaya tidak menabrak
// batas ukuran request server. Tiap potongan dicoba ulang bila gagal,
// dan progresnya ditampilkan ke pengguna.
async function uploadStoryVideo(video: StoryVideo, caption: string, onProgress: (text: string) => void): Promise<boolean> {
  const init = await xhr.post("/x/stories/upload/init", {
    mime: video.mime,
    size: video.blob.size,
    duration: video.duration,
    caption,
    poster: video.poster
  }, 30000).catch(() => null)
  if (!init?.ok || !init.data?.uploadId) return false
  const uploadId = String(init.data.uploadId)
  const chunkBytes = Number(init.data.chunkBytes) || 240000
  const total = Math.ceil(video.blob.size / chunkBytes)
  let doneCount = 0
  let next = 0
  let failed = false
  const worker = async (): Promise<void> => {
    while (!failed && next < total) {
      const index = next++
      const slice = video.blob.slice(index * chunkBytes, (index + 1) * chunkBytes)
      const data = await blobToBase64(slice)
      let ok = false
      for (let attempt = 0; attempt < 3 && !ok; attempt++) {
        const res = await xhr.post("/x/stories/upload/chunk", { uploadId, index, data }, 60000).catch(() => null)
        ok = Boolean(res?.ok)
        if (!ok) await new Promise((resolve) => window.setTimeout(resolve, 800 * (attempt + 1)))
      }
      if (!ok) {
        failed = true
        return
      }
      doneCount++
      onProgress(`${lang.STORY_UPLOADING_VIDEO || "Mengunggah video..."} ${Math.floor((doneCount / total) * 100)}%`)
    }
  }
  await Promise.all([worker(), worker(), worker()])
  if (failed) return false
  const finish = await xhr.post("/x/stories/upload/finish", { uploadId }, 60000).catch(() => null)
  return Boolean(finish?.ok)
}

export default class Stories {
  private el: HTMLDivElement
  private groups: IStoryGroupF[] = []
  private refreshTimer: number | null = null
  private viewer: StoryViewer | null = null
  private destroyed = false
  private myImageSrc = ""
  private onProfileImageUpdated = (event: Event): void => {
    const detail = (event as CustomEvent<{ src?: string }>).detail
    if (detail?.src) this.myImageSrc = detail.src
    this.render()
  }

  constructor() {
    this.el = kel("div", "story-bar", { a: { "aria-label": lang.STORY_TITLE || "Story" } })
    window.addEventListener("rik-profile-image-updated", this.onProfileImageUpdated)
    this.render()
  }

  get html(): HTMLDivElement {
    return this.el
  }

  private lastSignature = ""
  async load(): Promise<void> {
    if (document.hidden && this.groups.length) return
    const res = await xhr.get("/x/stories").catch(() => null)
    if (this.destroyed) return
    if (res?.ok && Array.isArray(res.data?.groups)) {
      this.groups = res.data.groups as IStoryGroupF[]
    }
    // Render ulang hanya bila isi benar-benar berubah, supaya foto profil
    // di bar Story tidak di-decode ulang tiap menit.
    const signature = this.groups
      .map((g) => `${g.user.id}:${g.stories.length}:${g.hasUnseen ? 1 : 0}:${g.stories[g.stories.length - 1]?.id || ""}`)
      .join("|")
    if (signature === this.lastSignature && this.el.childElementCount) return
    this.render()
    this.lastSignature = signature
  }

  start(): void {
    void this.load()
    this.refreshTimer = window.setInterval(() => void this.load(), 180000)
  }

  destroy(): void {
    this.destroyed = true
    window.removeEventListener("rik-profile-image-updated", this.onProfileImageUpdated)
    if (this.refreshTimer) window.clearInterval(this.refreshTimer)
    this.viewer?.close()
  }

  private myGroup(): IStoryGroupF | undefined {
    return this.groups.find((group) => group.mine)
  }

  private render(): void {
    this.lastSignature = ""
    this.el.innerHTML = ""
    const mine = this.myGroup()
    const myButton = kel("button", `story-item story-mine${mine?.stories.length ? " has-story" : ""}`, {
      a: { type: "button", "aria-label": lang.STORY_MINE || "Story Saya" }
    })
    myButton.innerHTML = `
      <span class="story-ring ${mine?.stories.length ? "seen" : "empty"}">
        <img loading="lazy" decoding="async" src="${escapeHTML(this.myImageSrc || (db.me.image ? `/file/user/${db.me.image}` : "/assets/user.jpg?v=2"))}" alt="" onerror="this.src='/assets/user.jpg?v=2'" />
        <span class="story-add" role="button" aria-label="${escapeHTML(lang.STORY_ADD || "Tambah Story")}"><i class="fa-solid fa-plus"></i></span>
      </span>
      <span class="story-name">${escapeHTML(lang.STORY_MINE || "Story Saya")}</span>`
    const addBadge = myButton.querySelector(".story-add") as HTMLElement
    addBadge.onclick = (event) => {
      event.stopPropagation()
      this.openCreator()
    }
    myButton.onclick = () => {
      if (mine?.stories.length) this.openViewer(this.groups.indexOf(mine), 0)
      else this.openCreator()
    }
    this.el.append(myButton)

    this.groups
      .filter((group) => !group.mine && group.stories.length)
      .forEach((group) => {
        const button = kel("button", "story-item", {
          a: { type: "button", "aria-label": `${lang.STORY_TITLE || "Story"} ${group.user.displayname || group.user.username}` }
        })
        button.innerHTML = `
          <span class="story-ring ${group.hasUnseen ? "unseen" : "seen"}">
            <img loading="lazy" decoding="async" src="${escapeHTML(avatarUrl(group.user))}" alt="" onerror="this.src='/assets/user.jpg?v=2'" />
          </span>
          <span class="story-name">${escapeHTML(group.user.displayname || group.user.username)}</span>`
        button.onclick = () => {
          const firstUnseen = group.stories.findIndex((story) => !story.seen)
          this.openViewer(this.groups.indexOf(group), firstUnseen >= 0 ? firstUnseen : 0)
        }
        this.el.append(button)
      })
  }

  private openViewer(groupIndex: number, storyIndex: number): void {
    const playable = this.groups.filter((group) => group.stories.length)
    if (!playable.length) return
    const selected = this.groups[groupIndex]
    const playableIndex = Math.max(0, playable.indexOf(selected))
    this.viewer?.close()
    this.viewer = new StoryViewer(playable, playableIndex, storyIndex, {
      onSeen: (group, story) => {
        story.seen = true
        group.hasUnseen = group.stories.some((item) => !item.seen)
        this.render()
      },
      onDeleted: () => void this.load(),
      onClose: () => {
        this.viewer = null
        this.render()
      }
    })
    this.viewer.open()
  }

  private openCreator(): void {
    const overlay = kel("div", "story-creator")
    overlay.innerHTML = `
      <div class="story-sheet" role="dialog" aria-modal="true" aria-label="${escapeHTML(lang.STORY_CREATE || "Buat Story")}">
        <div class="story-sheet-head">
          <strong>${escapeHTML(lang.STORY_CREATE || "Buat Story")}</strong>
          <button type="button" class="story-icon-btn story-close" aria-label="${escapeHTML(lang.CANCEL || "Batal")}"><i class="fa-solid fa-xmark"></i></button>
        </div>
        <div class="story-tabs" role="tablist">
          <button type="button" class="story-tab on" data-tab="photo"><i class="fa-regular fa-image"></i> ${escapeHTML(lang.STORY_PHOTO || "Foto")}</button>
          <button type="button" class="story-tab" data-tab="video"><i class="fa-solid fa-video"></i> ${escapeHTML(lang.STORY_VIDEO || "Video")}</button>
          <button type="button" class="story-tab" data-tab="text"><i class="fa-solid fa-font"></i> ${escapeHTML(lang.STORY_TEXT || "Teks")}</button>
        </div>
        <div class="story-pane story-pane-photo">
          <button type="button" class="story-photo-pick">
            <i class="fa-regular fa-image"></i>
            <span>${escapeHTML(lang.STORY_CHOOSE_PHOTO || "Pilih Foto")}</span>
          </button>
          <img class="story-photo-preview" alt="" hidden />
          <input class="story-caption" type="text" maxlength="140" placeholder="${escapeHTML(lang.STORY_CAPTION || "Tambahkan keterangan...")}" autocomplete="off" />
          <input class="story-file" type="file" accept="image/*" hidden />
        </div>
        <div class="story-pane story-pane-video" hidden>
          <button type="button" class="story-photo-pick story-video-pick">
            <i class="fa-solid fa-video"></i>
            <span>${escapeHTML(lang.STORY_CHOOSE_VIDEO || "Pilih Video")}</span>
            <small>${escapeHTML(lang.STORY_VIDEO_HINT || "Maksimal 60 detik dan 50 MB, video besar dikompres otomatis")}</small>
          </button>
          <video class="story-photo-preview story-video-preview" muted playsinline preload="auto" disablepictureinpicture hidden></video>
          <button type="button" class="story-video-change" hidden>${escapeHTML(lang.STORY_CHANGE_VIDEO || "Ganti Video")}</button>
          <input class="story-caption story-video-caption" type="text" maxlength="140" placeholder="${escapeHTML(lang.STORY_CAPTION || "Tambahkan keterangan...")}" autocomplete="off" />
          <input class="story-file story-video-file" type="file" accept="video/mp4,video/webm,video/quicktime,.mov" hidden />
        </div>
        <div class="story-pane story-pane-text" hidden>
          <div class="story-text-preview" style="background:${STORY_COLORS[0]}">
            <textarea maxlength="280" placeholder="${escapeHTML(lang.STORY_WRITE || "Tulis story...")}"></textarea>
          </div>
          <div class="story-colors">
            ${STORY_COLORS.map((color, index) => `<button type="button" class="story-color${index === 0 ? " on" : ""}" data-color="${color}" style="background:${color}" aria-label="Warna ${index + 1}"></button>`).join("")}
          </div>
        </div>
        <button type="button" class="story-publish">${escapeHTML(lang.STORY_PUBLISH || "Bagikan Story")}</button>
        <p class="story-hint">${escapeHTML(lang.STORY_HINT || "Story hanya bisa dilihat teman dan hilang setelah 24 jam.")}</p>
      </div>`
    eroot().append(overlay)

    let mode: "photo" | "video" | "text" = "photo"
    let photo: { src: string; name: string } | null = null
    let video: StoryVideo | null = null
    let color = STORY_COLORS[0]
    let busy = false
    const close = () => overlay.remove()
    const publish = overlay.querySelector(".story-publish") as HTMLButtonElement
    const fileInput = overlay.querySelector(".story-file") as HTMLInputElement
    const preview = overlay.querySelector(".story-photo-preview") as HTMLImageElement
    const pick = overlay.querySelector(".story-photo-pick") as HTMLButtonElement
    const caption = overlay.querySelector(".story-caption") as HTMLInputElement
    const videoInput = overlay.querySelector(".story-video-file") as HTMLInputElement
    const videoPreview = overlay.querySelector(".story-video-preview") as HTMLVideoElement
    const videoPick = overlay.querySelector(".story-video-pick") as HTMLButtonElement
    const videoCaption = overlay.querySelector(".story-video-caption") as HTMLInputElement
    const textarea = overlay.querySelector("textarea") as HTMLTextAreaElement
    const textPreview = overlay.querySelector(".story-text-preview") as HTMLDivElement

    const syncPublish = () => {
      publish.disabled = busy || (mode === "photo" ? !photo : mode === "video" ? !video : !textarea.value.trim())
    }
    syncPublish()

    ;(overlay.querySelector(".story-close") as HTMLButtonElement).onclick = close
    overlay.onclick = (event) => {
      if (event.target === overlay) close()
    }
    overlay.querySelectorAll<HTMLButtonElement>(".story-tab").forEach((tab) => {
      tab.onclick = () => {
        mode = tab.dataset.tab === "text" ? "text" : tab.dataset.tab === "video" ? "video" : "photo"
        overlay.querySelectorAll(".story-tab").forEach((item) => item.classList.toggle("on", item === tab))
        ;(overlay.querySelector(".story-pane-photo") as HTMLDivElement).hidden = mode !== "photo"
        ;(overlay.querySelector(".story-pane-video") as HTMLDivElement).hidden = mode !== "video"
        ;(overlay.querySelector(".story-pane-text") as HTMLDivElement).hidden = mode !== "text"
        if (mode !== "video") videoPreview.pause()
        syncPublish()
        if (mode === "text") textarea.focus()
      }
    })
    pick.onclick = () => fileInput.click()
    preview.onclick = () => fileInput.click()
    fileInput.onchange = async () => {
      const file = fileInput.files?.[0]
      if (!file) return
      busy = true
      publish.textContent = lang.STORY_PROCESSING || "Memproses foto..."
      syncPublish()
      try {
        photo = await compressStoryImage(file)
        preview.src = photo.src
        preview.hidden = false
        pick.hidden = true
      } catch {
        photo = null
        await modal.alert(lang.IMG_ERR || lang.ERROR || "Foto tidak bisa diproses")
      } finally {
        busy = false
        publish.textContent = lang.STORY_PUBLISH || "Bagikan Story"
        syncPublish()
      }
    }
    const videoChange = overlay.querySelector(".story-video-change") as HTMLButtonElement
    videoPick.onclick = () => videoInput.click()
    videoChange.onclick = () => videoInput.click()
    // Ketuk pratinjau = putar/jeda, bukan membuka pemilih file lagi.
    videoPreview.onclick = () => {
      if (videoPreview.paused) void videoPreview.play().catch(() => null)
      else videoPreview.pause()
    }
    videoInput.onchange = async () => {
      const file = videoInput.files?.[0]
      if (!file) return
      busy = true
      publish.textContent = lang.STORY_PROCESSING_VIDEO || "Memproses video..."
      syncPublish()
      try {
        video = await readStoryVideo(file, (text) => { publish.textContent = text })
        videoPreview.src = URL.createObjectURL(video.blob)
        if (video.poster) videoPreview.poster = video.poster
        videoPreview.hidden = false
        videoChange.hidden = false
        videoPick.hidden = true
        void videoPreview.play().catch(() => null)
      } catch (err) {
        video = null
        const reason = err instanceof Error ? err.message : ""
        await modal.alert(
          reason === "size"
            ? lang.STORY_VIDEO_LIMIT || "Video maksimal 50 MB"
            : reason === "long"
              ? lang.STORY_VIDEO_DURATION || "Video maksimal 60 detik"
              : reason === "compress"
                ? lang.STORY_VIDEO_COMPRESS_FAILED || "Video terlalu besar dan HP ini tidak bisa mengompresnya. Coba video yang lebih pendek atau lebih kecil."
                : reason === "codec"
                  ? lang.STORY_VIDEO_CODEC || "Format video ini (mis. HEVC/H.265 atau MOV) tidak bisa diputar di aplikasi dan HP ini tidak bisa mengonversinya. Ubah dulu ke MP4 H.264, atau rekam dengan format video biasa, lalu coba lagi."
                  : lang.STORY_VIDEO_INVALID || "Video tidak bisa diproses. Gunakan MP4, WebM, atau MOV."
        )
      } finally {
        busy = false
        publish.textContent = lang.STORY_PUBLISH || "Bagikan Story"
        syncPublish()
      }
    }
    textarea.oninput = syncPublish
    overlay.querySelectorAll<HTMLButtonElement>(".story-color").forEach((button) => {
      button.onclick = () => {
        color = button.dataset.color || STORY_COLORS[0]
        textPreview.style.background = color
        overlay.querySelectorAll(".story-color").forEach((item) => item.classList.toggle("on", item === button))
        textarea.focus()
      }
    })
    publish.onclick = async () => {
      if (busy) return
      busy = true
      publish.textContent = lang.STORY_PUBLISHING || "Mengunggah..."
      syncPublish()
      if (mode === "video" && video) {
        const ok = await uploadStoryVideo(video, videoCaption.value.trim(), (text) => { publish.textContent = text }).catch(() => false)
        busy = false
        if (!ok) {
          publish.textContent = lang.STORY_PUBLISH || "Bagikan Story"
          syncPublish()
          await modal.alert(lang.STORY_VIDEO_UPLOAD_FAILED || "Video gagal diunggah. Periksa koneksi internet, lalu coba lagi.")
          return
        }
        close()
        await this.load()
        return
      }
      const payload =
        mode === "photo" && photo
          ? { type: "image", file: photo.src, name: photo.name, caption: caption.value.trim() }
          : { type: "text", text: textarea.value.trim(), bg: color }
      const res = await xhr.upload("/x/stories/new", payload, true).catch(() => null)
      busy = false
      if (!res?.ok) {
        publish.textContent = lang.STORY_PUBLISH || "Bagikan Story"
        syncPublish()
        await modal.alert(lang[res?.msg || ""] || lang.ERROR || "Story gagal dibagikan")
        return
      }
      close()
      await this.load()
    }
  }
}

type ViewerCallbacks = {
  onSeen: (group: IStoryGroupF, story: IStoryF) => void
  onDeleted: () => void
  onClose: () => void
}

class StoryViewer {
  private el: HTMLDivElement
  private groups: IStoryGroupF[]
  private groupIndex: number
  private storyIndex: number
  private callbacks: ViewerCallbacks
  private timer: number | null = null
  private startedAt = 0
  private elapsedBeforePause = 0
  private paused = false
  private closed = false
  private holdTimer: number | null = null
  private held = false
  private durationMs = STORY_DURATION
  private videoFailed = false

  constructor(groups: IStoryGroupF[], groupIndex: number, storyIndex: number, callbacks: ViewerCallbacks) {
    this.groups = groups
    this.groupIndex = groupIndex
    this.storyIndex = storyIndex
    this.callbacks = callbacks
    this.el = kel("div", "story-viewer")
  }

  open(): void {
    eroot().append(this.el)
    document.addEventListener("keydown", this.onKeyDown)
    this.render()
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.stopTimer()
    this.disposeVideo()
    document.removeEventListener("keydown", this.onKeyDown)
    this.el.remove()
    this.callbacks.onClose()
  }

  private disposeVideo(): void {
    const videoEl = this.el.querySelector<HTMLVideoElement>(".story-video-media")
    if (!videoEl) return
    videoEl.pause()
    videoEl.removeAttribute("src")
    videoEl.load()
  }

  private onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === "Escape") this.close()
    if (event.key === "ArrowRight") this.next()
    if (event.key === "ArrowLeft") this.previous()
  }

  private group(): IStoryGroupF {
    return this.groups[this.groupIndex]
  }

  private story(): IStoryF {
    return this.group().stories[this.storyIndex]
  }

  private stopTimer(): void {
    if (this.timer) window.clearInterval(this.timer)
    this.timer = null
  }

  private startTimer(): void {
    this.stopTimer()
    this.startedAt = Date.now()
    this.paused = false
    const fill = this.el.querySelector<HTMLElement>(".story-progress .segment.current i")
    this.timer = window.setInterval(() => {
      if (this.paused || this.closed) return
      const videoEl = this.el.querySelector<HTMLVideoElement>(".story-video-media")
      if (videoEl) {
        // Progress Story video mengikuti posisi video yang sebenarnya.
        // Selama video masih memuat/buffering/error, progress berhenti
        // dan Story tidak loncat sendiri sebelum video sempat tampil.
        if (this.videoFailed || videoEl.readyState < 2) return
        const total = Number.isFinite(videoEl.duration) && videoEl.duration > 0 ? videoEl.duration : this.durationMs / 1000
        if (fill) fill.style.width = `${Math.min(100, (videoEl.currentTime / total) * 100)}%`
        return
      }
      const elapsed = this.elapsedBeforePause + (Date.now() - this.startedAt)
      if (fill) fill.style.width = `${Math.min(100, (elapsed / this.durationMs) * 100)}%`
      if (elapsed >= this.durationMs) this.next()
    }, 50)
  }

  private pause(): void {
    if (this.paused) return
    this.el.querySelector<HTMLVideoElement>(".story-video-media")?.pause()
    this.elapsedBeforePause += Date.now() - this.startedAt
    this.paused = true
    this.el.classList.add("paused")
  }

  private resume(): void {
    if (!this.paused || this.closed) return
    this.startedAt = Date.now()
    this.paused = false
    this.el.classList.remove("paused")
    void this.el.querySelector<HTMLVideoElement>(".story-video-media")?.play().catch(() => null)
  }

  private render(): void {
    const group = this.group()
    const story = this.story()
    if (!group || !story) {
      this.close()
      return
    }
    this.disposeVideo()
    this.videoFailed = false
    this.paused = false
    this.elapsedBeforePause = 0
    this.durationMs = story.type === "video" ? Math.min(30000, Math.max(3000, (story.duration || 15) * 1000)) : STORY_DURATION
    const viewerNames = (story.viewers || []).map((viewer) => viewer.displayname || viewer.username).join(", ")
    this.el.innerHTML = `
      <div class="story-stage ${story.type === "text" ? "is-text" : story.type === "video" ? "is-video" : "is-image"}" ${story.type === "text" ? `style="background:${escapeHTML(story.bg || STORY_COLORS[0])}"` : ""}>
        ${story.type === "image" && story.image ? `<img class="story-media" decoding="async" src="${escapeHTML(story.image)}" alt="" />` : ""}
        ${
          story.type === "video" && story.video
            ? `${story.poster ? `<img class="story-video-backdrop" decoding="async" src="${escapeHTML(story.poster)}" alt="" />` : ""}
               <video class="story-media story-video-media" src="${escapeHTML(story.video)}" ${story.poster ? `poster="${escapeHTML(story.poster)}"` : ""} autoplay muted playsinline preload="auto" disablepictureinpicture controlslist="nodownload noplaybackrate"></video>
               <div class="story-video-loading"><span class="story-video-spinner"></span><span>${escapeHTML(lang.STORY_VIDEO_LOADING || "Memuat video...")}</span></div>
               <button type="button" class="story-video-playbtn" aria-label="Putar video" hidden><i class="fa-solid fa-play"></i></button>
               <button type="button" class="story-video-sound" hidden><i class="fa-solid fa-volume-xmark"></i> ${escapeHTML(lang.STORY_TAP_SOUND || "Ketuk untuk suara")}</button>
               <div class="story-video-error" hidden>
                 <i class="fa-solid fa-triangle-exclamation"></i>
                 <strong>${escapeHTML(lang.STORY_VIDEO_LOAD_FAILED || "Video gagal dimuat")}</strong>
                 <span>${escapeHTML(lang.STORY_VIDEO_LOAD_FAILED_HINT || "Periksa koneksi internet, lalu coba lagi. Format video lama juga bisa tidak didukung HP ini.")}</span>
                 <button type="button" class="story-video-retry">${escapeHTML(lang.STORY_VIDEO_RETRY || "Coba Lagi")}</button>
               </div>`
            : ""
        }
        ${story.type === "text" ? `<div class="story-text-content">${escapeHTML(story.text || "")}</div>` : ""}
        <div class="story-shade"></div>
        <div class="story-progress">
          ${group.stories
            .map(
              (_, index) =>
                `<span class="segment ${index < this.storyIndex ? "done" : index === this.storyIndex ? "current" : ""}"><i style="width:${index < this.storyIndex ? 100 : 0}%"></i></span>`
            )
            .join("")}
        </div>
        <div class="story-viewer-head">
          <img loading="lazy" decoding="async" src="${escapeHTML(avatarUrl(group.user))}" alt="" onerror="this.src='/assets/user.jpg?v=2'" />
          <div class="story-viewer-names">
            <strong>${escapeHTML(group.mine ? lang.STORY_MINE || "Story Saya" : group.user.displayname || group.user.username)}</strong>
            <span>${escapeHTML(relativeTime(story.ts))}</span>
          </div>
          ${
            group.mine
              ? `<button type="button" class="story-viewer-btn story-delete" aria-label="${escapeHTML(lang.STORY_DELETE || "Hapus Story")}"><i class="fa-regular fa-trash-can"></i></button>`
              : ""
          }
          <button type="button" class="story-viewer-btn story-viewer-close" aria-label="${escapeHTML(lang.CANCEL || "Tutup")}"><i class="fa-solid fa-xmark"></i></button>
        </div>
        ${story.caption ? `<div class="story-viewer-caption">${escapeHTML(story.caption)}</div>` : ""}
        ${
          group.mine
            ? `<div class="story-viewers" title="${escapeHTML(viewerNames)}"><i class="fa-regular fa-eye"></i> ${story.viewerCount || 0} ${escapeHTML(lang.STORY_VIEWERS || "dilihat")}${viewerNames ? ` • ${escapeHTML(viewerNames)}` : ""}</div>`
            : ""
        }
        ${
          group.mine
            ? ""
            : `<div class="story-reply">
                <input type="text" class="story-reply-input" maxlength="500" placeholder="Balas story ${escapeHTML(group.user.displayname || group.user.username)}..." autocomplete="off" />
                <button type="button" class="story-reply-heart" aria-label="Kirim hati"><i class="fa-solid fa-heart"></i></button>
                <button type="button" class="story-reply-send" aria-label="Kirim balasan"><i class="fa-solid fa-paper-plane"></i></button>
              </div>`
        }
        <button type="button" class="story-tap story-tap-prev" aria-label="${escapeHTML(lang.STORY_PREVIOUS || "Story sebelumnya")}"></button>
        ${story.type === "video" ? `<button type="button" class="story-tap story-tap-center" aria-label="Putar, jeda, atau suara video"></button>` : ""}
        <button type="button" class="story-tap story-tap-next" aria-label="${escapeHTML(lang.STORY_NEXT || "Story berikutnya")}"></button>
      </div>`

    const closeButton = this.el.querySelector(".story-viewer-close") as HTMLButtonElement
    closeButton.onclick = (event) => {
      event.stopPropagation()
      this.close()
    }
    const deleteButton = this.el.querySelector(".story-delete") as HTMLButtonElement | null
    if (deleteButton) {
      deleteButton.onclick = async (event) => {
        event.stopPropagation()
        this.pause()
        const confirmed = await modal.confirm({
          msg: lang.STORY_DELETE_CONFIRM || "Hapus story ini?",
          okx: lang.STORY_DELETE || "Hapus Story",
          cancelx: lang.CANCEL || "Batal"
        })
        if (!confirmed) {
          this.resume()
          return
        }
        const res = await xhr.post(`/x/stories/delete/${encodeURIComponent(story.id)}`).catch(() => null)
        if (!res?.ok) {
          this.resume()
          await modal.alert(lang[res?.msg || ""] || lang.ERROR || "Story gagal dihapus")
          return
        }
        group.stories.splice(this.storyIndex, 1)
        this.callbacks.onDeleted()
        if (!group.stories.length) {
          this.groups.splice(this.groupIndex, 1)
          if (!this.groups.length) {
            this.close()
            return
          }
          if (this.groupIndex >= this.groups.length) this.groupIndex = this.groups.length - 1
          this.storyIndex = 0
        } else if (this.storyIndex >= group.stories.length) {
          this.storyIndex = group.stories.length - 1
        }
        this.render()
      }
    }

    const stage = this.el.querySelector(".story-stage") as HTMLDivElement
    stage.onpointerdown = (event) => {
      if ((event.target as HTMLElement).closest(".story-viewer-head, .story-reply, .story-video-error, .story-video-sound")) return
      this.held = false
      this.holdTimer = window.setTimeout(() => {
        this.held = true
        this.pause()
      }, 180)
    }
    const release = () => {
      if (this.holdTimer) window.clearTimeout(this.holdTimer)
      this.holdTimer = null
      if (this.held) this.resume()
    }
    stage.onpointerup = release
    stage.onpointercancel = release
    stage.onpointerleave = release

    ;(this.el.querySelector(".story-tap-prev") as HTMLButtonElement).onclick = () => {
      if (!this.held) this.previous()
      this.held = false
    }
    ;(this.el.querySelector(".story-tap-next") as HTMLButtonElement).onclick = () => {
      if (!this.held) this.next()
      this.held = false
    }

    const replyInput = this.el.querySelector<HTMLInputElement>(".story-reply-input")
    if (replyInput && !group.mine) {
      const sendReply = async (text: string): Promise<void> => {
        const clean = text.trim()
        if (!clean) return
        const quote = story.caption || story.text || (story.type === "video" ? "video" : "foto")
        const payload = { text: `Membalas story "${quote.slice(0, 80)}": ${clean}` }
        const res = await xhr.post(`/x/room/sendMessage/user/${encodeURIComponent(group.user.id)}`, payload).catch(() => null)
        if (res?.ok) {
          replyInput.value = ""
          replyInput.placeholder = "Balasan terkirim ✓"
          setTimeout(() => this.resume(), 600)
        } else {
          await modal.alert(lang.ERROR || "Balasan gagal terkirim")
          this.resume()
        }
      }
      replyInput.onfocus = () => this.pause()
      replyInput.onkeydown = (event) => {
        if (event.key === "Enter") void sendReply(replyInput.value)
      }
      ;(this.el.querySelector(".story-reply-send") as HTMLButtonElement).onclick = () => void sendReply(replyInput.value)
      ;(this.el.querySelector(".story-reply-heart") as HTMLButtonElement).onclick = () => void sendReply("❤️")
    }
    const videoEl = this.el.querySelector<HTMLVideoElement>(".story-video-media")
    if (videoEl && story.video) {
      const loadingEl = this.el.querySelector<HTMLElement>(".story-video-loading")
      const errorEl = this.el.querySelector<HTMLElement>(".story-video-error")
      const playBtn = this.el.querySelector<HTMLButtonElement>(".story-video-playbtn")
      const soundBtn = this.el.querySelector<HTMLButtonElement>(".story-video-sound")
      const retryBtn = this.el.querySelector<HTMLButtonElement>(".story-video-retry")
      const centerTap = this.el.querySelector<HTMLButtonElement>(".story-tap-center")
      let loadWatchdog = 0
      const armWatchdog = () => {
        window.clearTimeout(loadWatchdog)
        loadWatchdog = window.setTimeout(() => {
          if (this.closed || !videoEl.isConnected) return
          if (videoEl.readyState < 2 && !videoEl.ended) showError()
        }, 20000)
      }
      const showError = () => {
        this.videoFailed = true
        if (loadingEl) loadingEl.hidden = true
        if (playBtn) playBtn.hidden = true
        if (soundBtn) soundBtn.hidden = true
        if (errorEl) errorEl.hidden = false
      }
      const tryPlay = () => {
        // Autoplay selalu mulai muted (syarat browser/WebView); suara
        // dibuka dengan ketukan pengguna di tengah layar / tombol suara.
        videoEl.muted = videoEl.muted || videoEl.currentTime === 0
        void videoEl.play().catch(() => {
          videoEl.muted = true
          void videoEl.play().catch(() => {
            if (playBtn && !this.videoFailed) playBtn.hidden = false
            if (loadingEl) loadingEl.hidden = true
          })
        })
      }
      videoEl.onloadedmetadata = () => {
        if (Number.isFinite(videoEl.duration) && videoEl.duration > 0) {
          this.durationMs = Math.min(30000, Math.max(3000, videoEl.duration * 1000))
        }
      }
      videoEl.oncanplay = () => {
        window.clearTimeout(loadWatchdog)
        if (loadingEl) loadingEl.hidden = true
      }
      videoEl.onplaying = () => {
        this.videoFailed = false
        window.clearTimeout(loadWatchdog)
        if (loadingEl) loadingEl.hidden = true
        if (errorEl) errorEl.hidden = true
        if (playBtn) playBtn.hidden = true
        if (soundBtn) soundBtn.hidden = !videoEl.muted
      }
      videoEl.onwaiting = () => {
        if (!this.videoFailed && loadingEl) loadingEl.hidden = false
        armWatchdog()
      }
      videoEl.onpause = () => {
        if (videoEl.ended || this.videoFailed || this.closed) return
        if (playBtn) playBtn.hidden = false
        if (soundBtn) soundBtn.hidden = true
      }
      videoEl.onerror = () => showError()
      videoEl.onended = () => this.next()
      if (retryBtn) {
        retryBtn.onclick = (event) => {
          event.stopPropagation()
          this.videoFailed = false
          if (errorEl) errorEl.hidden = true
          if (loadingEl) loadingEl.hidden = false
          videoEl.src = `${story.video}${story.video.includes("?") ? "&" : "?"}r=${Date.now()}`
          videoEl.load()
          armWatchdog()
          tryPlay()
        }
      }
      const toggleCenter = () => {
        if (this.held) {
          this.held = false
          return
        }
        if (this.videoFailed) return
        if (videoEl.paused) {
          this.paused = false
          this.el.classList.remove("paused")
          tryPlay()
          return
        }
        if (videoEl.muted) {
          videoEl.muted = false
          if (soundBtn) soundBtn.hidden = true
          return
        }
        this.pause()
      }
      if (centerTap) centerTap.onclick = toggleCenter
      if (soundBtn) {
        soundBtn.onclick = (event) => {
          event.stopPropagation()
          videoEl.muted = false
          soundBtn.hidden = true
          if (videoEl.paused) tryPlay()
        }
      }
      armWatchdog()
      tryPlay()
    }

    if (!group.mine && !story.seen) {
      story.seen = true
      this.callbacks.onSeen(group, story)
      void xhr.post(`/x/stories/view/${encodeURIComponent(story.id)}`).catch(() => null)
    }
    this.startTimer()
  }

  private next(): void {
    if (this.closed) return
    if (this.storyIndex < this.group().stories.length - 1) {
      this.storyIndex++
      this.render()
      return
    }
    if (this.groupIndex < this.groups.length - 1) {
      this.groupIndex++
      this.storyIndex = 0
      this.render()
      return
    }
    this.close()
  }

  private previous(): void {
    if (this.closed) return
    if (this.storyIndex > 0) {
      this.storyIndex--
      this.render()
      return
    }
    if (this.groupIndex > 0) {
      this.groupIndex--
      this.storyIndex = this.groups[this.groupIndex].stories.length - 1
      this.render()
    }
  }
}
