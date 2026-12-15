import modal from "../../helper/modal"
import userState from "../../main/userState"
import { PrimaryClass } from "../../types/userState.types"
import { epm, kel, qutor } from "../../helper/kel"
import { klang, lang } from "../../helper/lang"
import { Languages } from "../../types/helper.types"
import adap from "../../main/adaptiveState"
import { disableNotifications, enableNotifications, nativeBridge, notificationStatus, NotificationStatus } from "../../manager/notifications"
import xhr from "../../helper/xhr"
import notip from "../../helper/notip"

function SelectLang() {
  return {
    ic: "language",
    msg: lang.SET_LANGUAGE || "Bahasa",
    items: [
      { id: "id", label: "Bahasa Indonesia", activated: klang.currLang === "id" },
      { id: "en", label: "English", activated: klang.currLang === "en" }
    ]
  }
}

function themeLabel(): string {
  if (userState.color === "dark") return lang.SET_COLOR_DARK
  if (userState.color === "light") return lang.SET_COLOR_LIGHT
  return lang.SET_THEME_SYSTEM || "Ikuti Sistem"
}

function SelectColor() {
  return {
    ic: "palette",
    msg: lang.SET_CHOOSE_COLOR,
    items: [
      { id: "system", label: lang.SET_THEME_SYSTEM || "Ikuti Sistem", activated: userState.color === "system" },
      { id: "light", label: lang.SET_COLOR_LIGHT, activated: userState.color === "light" },
      { id: "dark", label: lang.SET_COLOR_DARK, activated: userState.color === "dark" }
    ]
  }
}

const notiflist: { id: string; label: string; icon: string; tone: string }[] = [
  { id: "a01", label: "SET_NEW_CHAT", icon: "fa-comment", tone: "tone-violet" },
  { id: "a02", label: "SET_FRIEND_REQ", icon: "fa-user-plus", tone: "tone-green" },
  { id: "a03", label: "SET_VCALL", icon: "fa-phone", tone: "tone-orange" }
]

export default class Settings implements PrimaryClass {
  readonly role: string
  king: "center" | "content"
  isLocked: boolean
  private el: HTMLDivElement
  private btnBack: HTMLDivElement
  classBefore?: PrimaryClass
  constructor() {
    this.king = "content"
    this.role = "settings"
    this.isLocked = false
  }
  createElement() {
    this.el = kel("div", "Account pmcontent SettingsPage")
    const langNow = SelectLang().items.find((k) => k.activated)?.label || "Bahasa Indonesia"
    this.el.innerHTML = `
    <div class="top">
      <div class="btn btn-back"><i class="fa-solid fa-chevron-left fa-fw"></i></div>
      <div class="sect-title">${lang.APP_SETTINGS}</div>
    </div>
    <div class="wall">
      <div class="set-group">
        <button type="button" class="set-row btn-lang">
          <span class="set-ic tone-blue"><i class="fa-solid fa-language"></i></span>
          <span class="set-label">${lang.SET_LANGUAGE || "Bahasa"}</span>
          <span class="set-value val-lang">${langNow}</span>
          <i class="fa-solid fa-chevron-right set-chev"></i>
        </button>
        <button type="button" class="set-row btn-color">
          <span class="set-ic tone-violet"><i class="fa-solid fa-circle-half-stroke"></i></span>
          <span class="set-label">${lang.SET_COLOR}</span>
          <span class="set-value val-color">${themeLabel()}</span>
          <i class="fa-solid fa-chevron-right set-chev"></i>
        </button>
      </div>
      <div class="set-caption">${lang.SET_IAP_NOTIF}</div>
      <div class="set-group usernotif"></div>
      <div class="set-caption">${nativeBridge() ? "Notifikasi Aplikasi" : lang.SET_WEB_PUSH}</div>
      <div class="set-group">
        <label class="set-row set-row-switch" for="push-notif">
          <span class="set-ic tone-violet"><i class="fa-solid fa-bell"></i></span>
          <span class="set-label">${nativeBridge() ? "Notifikasi saat aplikasi ditutup" : "Notifikasi saat web ditutup"}</span>
          <span class="ios-switch"><input type="checkbox" id="push-notif" /><span class="ios-track"></span></span>
        </label>
        <button type="button" class="set-row btn-test-notif">
          <span class="set-ic tone-green"><i class="fa-solid fa-paper-plane"></i></span>
          <span class="set-label">Kirim Notifikasi Uji</span>
          <span class="set-value val-push">Memeriksa…</span>
          <i class="fa-solid fa-chevron-right set-chev"></i>
        </button>
      </div>
      <div class="chp dev-about">
        <div class="dev-badge"><i class="fa-solid fa-code"></i></div>
        <div class="dev-name">Thoriq Ichsani</div>
        <div class="dev-place">Temanggung, Jawa Tengah, Indonesia</div>
        <div class="dev-app">RIK FREE CHAT — TENTANG DEVELOPER</div>
      </div>
    </div>`
    this.btnBack = this.el.querySelector(".btn-back") as HTMLDivElement
  }
  writeSettings() {
    const enotif = this.el.querySelector(".usernotif")
    if (!enotif) return
    enotif.innerHTML = ""
    notiflist.forEach((nf) => {
      const row = kel("label", "set-row set-row-switch")
      row.setAttribute("for", nf.id)
      row.innerHTML = `
        <span class="set-ic ${nf.tone}"><i class="fa-solid ${nf.icon}"></i></span>
        <span class="set-label">${lang[nf.label]}</span>
        <span class="ios-switch"><input type="checkbox" id="${nf.id}" name="${nf.id}" ${userState.notif[nf.id] ? "checked" : ""} /><span class="ios-track"></span></span>`
      const inp = row.querySelector("input") as HTMLInputElement
      inp.onchange = () => {
        userState.notif[nf.id] = Number(inp.checked)
        userState.save()
      }
      enotif.append(row)
    })
  }
  btnListener() {
    this.btnBack.onclick = () => adap.swipe(this.classBefore)
    const btnLang = qutor(".btn-lang", this.el)
    if (btnLang)
      btnLang.onclick = async () => {
        if (this.isLocked) return
        this.isLocked = true
        const selLang = await modal.select(SelectLang())
        if (!selLang || selLang === klang.currLang) {
          this.isLocked = false
          return
        }
        klang.currLang = selLang as Languages
        klang.save()
        document.documentElement.setAttribute("lang", selLang)
        document.documentElement.lang = selLang
        await modal.alert(lang.SET_CHOOSE_LANG_DONE)
        modal.loading(
          new Promise((resolve) => {
            setTimeout(resolve, 2000)
            setTimeout(() => window.location.reload(), 500)
          })
        )
        this.isLocked = false
      }
    const btnColor = qutor(".btn-color", this.el)
    if (btnColor)
      btnColor.onclick = async () => {
        if (this.isLocked) return
        this.isLocked = true
        const selColor = await modal.select(SelectColor())
        if (selColor === "dark" || selColor === "light" || selColor === "system") {
          userState.color = selColor
          userState.save()
          userState.applyTheme()
          const val = qutor(".val-color", this.el)
          if (val) val.textContent = themeLabel()
        }
        this.isLocked = false
      }
    const pushInput = this.el.querySelector("#push-notif") as HTMLInputElement | null
    const pushValue = qutor(".val-push", this.el)
    const paintPush = (status: NotificationStatus) => {
      const active = status === "active" || status === "native-active"
      if (pushInput) pushInput.checked = active
      if (pushValue) {
        pushValue.textContent =
          status === "active" || status === "native-active"
            ? "Aktif"
            : status === "denied"
              ? "Ditolak browser"
              : status === "unsupported"
                ? "Tidak didukung"
                : "Nonaktif"
      }
    }
    void notificationStatus()
      .then(paintPush)
      .catch(() => paintPush("inactive"))
    if (pushInput) {
      pushInput.onchange = async () => {
        pushInput.disabled = true
        try {
          const status = pushInput.checked ? await enableNotifications() : await disableNotifications()
          paintPush(status)
          if (pushInput.checked && status !== "active" && status !== "native-active") {
            notip({
              ic: "bell-slash",
              a: "Notifikasi belum aktif",
              b:
                status === "denied"
                  ? "Izin notifikasi ditolak. Aktifkan dari pengaturan browser/HP."
                  : status === "unsupported"
                    ? "Browser ini belum mendukung notifikasi push."
                    : "Ketuk lagi untuk memberi izin notifikasi.",
              c: "4"
            })
          }
        } catch {
          paintPush("inactive")
        } finally {
          pushInput.disabled = false
        }
      }
    }
    const btnTest = qutor(".btn-test-notif", this.el)
    if (btnTest) {
      btnTest.onclick = async () => {
        const status = await notificationStatus()
        if (status !== "active" && status !== "native-active") {
          const enabled = await enableNotifications().catch(() => "inactive" as NotificationStatus)
          paintPush(enabled)
          if (enabled !== "active" && enabled !== "native-active") return
        }
        await xhr.post("/x/notifications/test", {})
        notip({ ic: "bell", a: "Notifikasi uji dikirim", b: "Periksa pemberitahuan di HP Anda.", c: "1" })
      }
    }
  }
  update(): void | Promise<void> {}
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
    this.writeSettings()
    this.btnListener()
  }
}
