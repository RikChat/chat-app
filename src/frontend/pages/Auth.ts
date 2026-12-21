import appConfig from "../../config/public.config.json"
import * as klang from "../helper/lang"
import modal from "../helper/modal"
import xhr from "../helper/xhr"
import Chats from "../pm/center/Chats"
import Account from "../pm/content/Account"
import { IAccountB } from "../../backend/types/account.types"
import { IRepB } from "../../backend/types/validate.types"
import HeaderBar from "../pm/parts/header/HeaderBar"
import { LangObject, Languages } from "../types/helper.types"
import { eroot, kel } from "../helper/kel"
import Empty from "../pm/content/Empty"
import socketClient from "../manager/socketClient"
import adap from "../main/adaptiveState"
import Tab from "../pm/parts/header/Tab"
import Invites from "./Invites"
import db from "../manager/db"
import { isUnifiedSupported } from "../manager/supports"
import ForceClose from "./ForceClose"

let lang: LangObject = {}

function escAttr(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;")
}

type LoginProvider = "USE_DISCORD_OAUTH" | "USE_GITHUB_OAUTH" | "USE_GOOGLE_OAUTH"

const ProviderObject = {
  USE_OAUTH_DISCORD: "discord",
  USE_OAUTH_GITHUB: "github",
  USE_OAUTH_GOOGLE: "google"
}

function loginProvider(provider: LoginProvider): HTMLElement {
  const btn = kel("div", "inp")
  btn.append(
    kel("a", `btn btn-${ProviderObject[provider]}`, {
      a: { href: `/x/auth/${ProviderObject[provider]}` },
      e: `<i class="fa-brands fa-${ProviderObject[provider]}"></i> ${ProviderObject[provider]} Login`
    })
  )

  return btn
}

function SelectLang(): object {
  return {
    ic: "language",
    msg: "Language",
    items: [
      { id: "id", label: "Bahasa Indonesia", activated: klang.klang.currLang === "id" },
      { id: "en", label: "English", activated: klang.klang.currLang === "en" }
    ]
  }
}
let auth_container: HTMLDivElement | null = null

export default class Auth {
  private el: HTMLDivElement
  constructor(private expectSession = false) {}
  private crateElement(): void {
    this.el = kel("div", "Auth")
    this.el.innerHTML = `
    <div class="splash">
      <div class="icon">
        <img src="/assets/rik-free-chat-icon.png" alt="RIK FREE CHAT" />
      </div>
      <div class="title">
        <h1>RIK FREE CHAT</h1>
        <h2>${appConfig.APP_VERSION}</h2>
      </div>
      <div class="splash-loader">
        <p><i class="fa-solid fa-circle-notch fa-spin"></i> Initializing ...</p>
      </div>
    </div>
    <div class="none"><i class="fa-solid fa-map"></i> <i class="fa-regular fa-map"></i> <i class="fa-light fa-map"></i> <i class="fa-thin fa-map"></i> <i class="fa-duotone fa-solid fa-map"></i> <i class="fa-duotone fa-regular fa-map"></i> <i class="fa-duotone fa-light fa-map"></i> <i class="fa-duotone fa-thin fa-map"></i> <i class="fa-sharp fa-solid fa-map"></i> <i class="fa-brands fa-font-awesome"></i> <i class="fa-sharp fa-regular fa-map"></i> <i class="fa-sharp fa-light fa-map"></i> <i class="fa-sharp fa-thin fa-map"></i> <i class="fa-sharp-duotone fa-solid fa-map"></i> <i class="fa-sharp-duotone fa-regular fa-map"></i> <i class="fa-sharp-duotone fa-light fa-map"></i> <i class="fa-sharp-duotone fa-thin fa-map"></i></div>`
  }
  private async checkUser(): Promise<void> {
    await klang.klang.load()
    lang = klang.lang

    const isSupported = isUnifiedSupported()
    if (!isSupported) {
      new ForceClose({
        msg_1: '<i class="fa-duotone fa-light fa-handshake-simple-slash"></i>',
        msg_2: lang.CLOUD_INCOMPATIBLE
      })
      return
    }

    let isUser: IRepB = await xhr.get(`/x/auth/isUser?t=${Date.now()}`)
    // Sesaat setelah daftar/masuk, sesi baru bisa belum terbaca instance server lain.
    // Tunggu dan coba lagi supaya pengguna langsung masuk dashboard, bukan kembali ke form.
    for (let attempt = 0; (this.expectSession || window.localStorage.getItem("rikfreechat_logged_in") === "1") && isUser.code !== 200 && attempt < 12; attempt++) {
      await modal.waittime(700, 5)
      isUser = await xhr.get(`/x/auth/isUser?t=${Date.now()}`)
    }
    if (isUser.code !== 200) {
      while (this.el.lastChild) this.el.lastChild.remove()
      return this.writeForm()
    }
    window.localStorage.setItem("rikfreechat_logged_in", "1")
    this.initializeData(isUser.data ?? {})
    this.el.remove()
    auth_container?.remove()
    const epm: HTMLDivElement = kel("div", "pm")
    eroot().append(epm)
    adap.setHeader(new HeaderBar())
    const newcontent = isUser.data.isFirst ? new Account() : new Empty()
    adap.setCenter(new Chats())
    adap.setContent(newcontent)
    adap.setTab(new Tab())
    adap.launch()
    this.getInviteFrom()
  }
  private initializeData(s: IAccountB): void {
    socketClient.run(s)
  }
  private getInviteFrom(): void {
    const urlParams = new URLSearchParams(window.location.search)
    const inviteId = urlParams.get("invite")
    if (inviteId) {
      if (db.c.find((ch) => ch.r.link === inviteId)) return
      new Invites({ link: inviteId })
    }
  }
  private writeForm(): void {
    auth_container = this.el
    new SignEmail().run()
  }
  run(): void {
    this.crateElement()
    document.querySelector(".app")?.append(this.el)
    this.checkUser()
  }
}

class SignEmail {
  public email: string | null
  private isLocked: boolean
  private el: HTMLDivElement
  constructor({ email = null }: { email?: string | null } = {}) {
    this.email = email
    this.isLocked = false
  }
  private createElement(): void {
    this.el = kel("div", "box")
    this.el.innerHTML = `
    <div class="onboard-hero">
      <div class="brand-mark"><img src="/assets/rik-free-chat-icon.png" alt="RIK FREE CHAT" /></div>
      <div class="brand-name">RIK FREE CHAT</div>
      <h2>Chat lebih seru, lebih dekat</h2>
      <p>Terhubung dengan teman di mana pun, gratis.</p>
      <div class="feature-chips" aria-label="Fitur Rik Free Chat">
        <span><i class="fa-solid fa-comments"></i> Chat</span>
        <span><i class="fa-solid fa-circle-play"></i> Story</span>
        <span><i class="fa-solid fa-video"></i> Video Call</span>
        <span><i class="fa-solid fa-bell"></i> Notifikasi</span>
      </div>
    </div>
    <form action="/x/auth/sign-in" method="post" class="form" id="sign-in-form">
      <div class="field">
        <div class="btn btn-lang">
          <span>Language</span> <i class="fa-solid fa-chevron-down"></i>
        </div>
      </div>
      <div class="field">
        <div class="labels">
          <label for="email">${lang.AUTH_EMAIL}</label>
        </div>
        <div class="inp">
          <input type="email" name="email" id="email" autocomplete="email" inputmode="email" autocapitalize="none" placeholder="nama@gmail.com" ${this.email ? 'value="' + escAttr(this.email) + '"' : ""} required/>
        </div>
      </div>
      <div class="field">
        <div class="labels"><label for="login-password">${lang.AUTH_OTP_CODE}</label></div>
        <div class="inp"><input type="password" name="code" id="login-password" autocomplete="current-password" placeholder="••••••" minlength="6" required/></div>
      </div>
      <div class="field">
        <div class="inp">
          <button class="btn btn-login">LOGIN</button>
        </div>
      </div>
      <div class="field">
        <div class="inp"><button type="button" class="btn btn-register">DAFTAR</button></div>
      </div>
      <div class="field center field-or">
        <div class="txt center">${lang.OR}</div>
      </div>
      <div class="field other-providers">
      </div>
      <div class="field center">
        <div class="txt center"><p>${lang.AUTH_NOTICE}</p></div>
      </div>
    </form>
    <div class="dev-credit">Dikembangkan oleh <b>Thoriq Ichsani</b> — Temanggung, Jawa Tengah, Indonesia</div>`
  }
  private formListener(): void {
    const eProviders: HTMLElement = this.el.querySelector(".other-providers") as HTMLElement
    const activeProviders = Object.keys(appConfig).filter((k) => k.includes("USE_OAUTH") && appConfig[k] === true)
    if (activeProviders.length < 1) {
      eProviders.remove()
      this.el.querySelector(".field-or")?.remove()
    }
    activeProviders.forEach((k) => {
      eProviders.append(loginProvider(k as LoginProvider))
    })

    const form: HTMLFormElement = this.el.querySelector("#sign-in-form") as HTMLFormElement
    const btnLang: HTMLElement = this.el.querySelector(".btn-lang") as HTMLElement
    btnLang.onclick = async () => {
      if (this.isLocked) return
      this.isLocked = true
      const newLang: string | null = await modal.select(SelectLang())
      if (!newLang || newLang === klang.klang.currLang) {
        this.isLocked = false
        return
      }
      const formData = new FormData(form)
      formData.forEach((val, _) => (this.email = val.toString()))
      const definedLang = newLang as Languages
      klang.klang.currLang = definedLang
      klang.klang.save()
      await modal.loading(klang.klang.load())
      lang = klang.lang
      this.isLocked = false
      await this.destroy()
      new SignEmail({ email: this.email }).run()
    }
    const btnRegister: HTMLElement = this.el.querySelector(".btn-register") as HTMLElement
    btnRegister.onclick = async () => {
      if (this.isLocked) return
      const emailInput = form.querySelector("#email") as HTMLInputElement
      this.email = emailInput.value.trim().toLowerCase() || null
      await this.destroy()
      new SignRegister({ email: this.email }).run()
    }
    form.onsubmit = async (e) => {
      e.preventDefault()
      if (this.isLocked) return
      this.isLocked = true
      const data: { [key: string]: string } = {}
      const formData = new FormData(form)
      formData.forEach((val, k) => (data[k] = val.toString()))
      data.email = String(data.email || "").trim().toLowerCase()
      const userLogin: IRepB = await modal.loading(xhr.post("/x/auth/verify", data))
      if (!userLogin.ok) {
        await modal.alert(lang[userLogin.msg] || lang.ERROR)
        this.isLocked = false
        return
      }
      this.isLocked = false
      await this.destroy()
      auth_container?.remove()
      new Auth(true).run()
    }
  }
  async destroy(): Promise<void> {
    this.el.classList.add("out")
    await modal.waittime(500, 5)
    this.isLocked = false
    this.el.remove()
  }
  run(): void {
    this.createElement()
    auth_container?.append(this.el)
    this.formListener()
  }
}


try {
  const undangParam = new URLSearchParams(location.search).get("undang")
  if (undangParam) localStorage.setItem("rik_invite", undangParam.toUpperCase())
} catch { /* abaikan */ }

class SignRegister {
  public email: string | null
  private isLocked: boolean
  private el: HTMLDivElement
  constructor(config: { email: string | null }) {
    this.email = config.email
    this.isLocked = false
  }
  private createElement(): void {
    this.el = kel("div", "box")
    this.el.innerHTML = `
    <div class="top">
      <p>RIK FREE CHAT</p>
    </div>
    <form action="/x/auth/verify" method="post" class="form" id="register-form">
      <div class="field">
        <div class="txt center"><b>${lang.AUTH_REGISTER_TITLE}</b></div>
        <div class="sm"><i>${lang.AUTH_REGISTER_HINT}</i></div>
      </div>
      <div class="field">
        <div class="labels"><label for="reg-username">${lang.AUTH_USERNAME}</label></div>
        <div class="inp">
          <input type="text" name="username" id="reg-username" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" placeholder="@namakamu" minlength="4" maxlength="20" pattern="@?[A-Za-z0-9._]{4,20}" required/>
        </div>
        <div class="sm"><i>${lang.AUTH_USERNAME_HINT}</i></div>
      </div>
      <div class="field">
        <div class="labels"><label for="reg-name">${lang.AUTH_NAME}</label></div>
        <div class="inp">
          <input type="text" name="name" id="reg-name" autocomplete="name" placeholder="${lang.AUTH_NAME}" maxlength="35" required/>
        </div>
      </div>
      <div class="field">
        <div class="labels"><label for="reg-email">${lang.AUTH_GMAIL || lang.AUTH_EMAIL}</label></div>
        <div class="inp">
          <input type="email" name="email" id="reg-email" autocomplete="email" inputmode="email" autocapitalize="none" placeholder="nama@gmail.com" ${this.email ? 'value="' + escAttr(this.email) + '"' : ""} required/>
        </div>
      </div>
      <div class="field">
        <div class="labels"><label for="reg-password">${lang.AUTH_OTP_CODE}</label></div>
        <div class="inp">
          <input type="password" name="code" id="reg-password" autocomplete="new-password" placeholder="••••••" minlength="6" required/>
        </div>
      </div>
      <div class="field">
        <div class="labels"><label for="reg-invite">Kode Undangan (kalau ada)</label></div>
        <div class="inp">
          <input type="text" name="invite" id="reg-invite" autocapitalize="characters" autocorrect="off" spellcheck="false" placeholder="Kode dari teman yang mengundang" maxlength="16" value="${escAttr((new URLSearchParams(location.search).get("undang") || localStorage.getItem("rik_invite") || "").toUpperCase())}"/>
        </div>
      </div>
      <div class="field">
        <div class="inp"><button class="btn btn-login">${lang.AUTH_REGISTER}</button></div>
      </div>
      <div class="field">
        <div class="txt center"><div class="btn btn-headback center">${lang.AUTH_HEADBACK_TXT}</div></div>
      </div>
      <div class="field center">
        <div class="txt center"><p>${lang.AUTH_NOTICE}</p></div>
      </div>
    </form>
    <div class="dev-credit">Dikembangkan oleh <b>Thoriq Ichsani</b> — Temanggung, Jawa Tengah, Indonesia</div>`
  }
  private formListener(): void {
    const btnHeadback: HTMLElement = this.el.querySelector(".btn-headback") as HTMLElement
    btnHeadback.onclick = async () => {
      if (this.isLocked) return
      this.isLocked = true
      const confBack: boolean = await modal.confirm(lang.AUTH_HEADBACK)
      if (!confBack) {
        this.isLocked = false
        return
      }
      this.isLocked = false
      await this.destroy()
      new SignEmail({ email: this.email }).run()
    }
    const form: HTMLFormElement = this.el.querySelector("#register-form") as HTMLFormElement
    form.onsubmit = async (e) => {
      e.preventDefault()
      if (this.isLocked) return
      const data: { [key: string]: string } = {}
      new FormData(form).forEach((val, k) => (data[k] = val.toString().trim()))
      data.username = data.username.replace(/^@+/, "").toLowerCase()
      data.email = data.email.toLowerCase()
      if (!/^[a-z0-9._]{4,20}$/.test(data.username)) {
        await modal.alert(lang.ACC_FAIL_UNAME_FORMAT)
        return
      }
      if (!data.name) {
        await modal.alert(lang.AUTH_ERR_NAME)
        return
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(data.email)) {
        await modal.alert(lang.AUTH_ERR_02)
        return
      }
      if (!data.code || data.code.length < 6) {
        await modal.alert(lang.AUTH_ERR_03)
        return
      }
      this.isLocked = true
      const userLogin: IRepB = await modal.loading(xhr.post("/x/auth/verify", data))
      if (!userLogin.ok) {
        await modal.alert(lang[userLogin.msg] || lang.ERROR)
        this.isLocked = false
        return
      }
      this.isLocked = false
      await this.destroy()
      auth_container?.remove()
      new Auth(true).run()
    }
  }
  async destroy(): Promise<void> {
    this.el.classList.add("out")
    await modal.waittime(500, 5)
    this.isLocked = false
    this.el.remove()
  }
  run(): void {
    this.createElement()
    auth_container?.append(this.el)
    this.formListener()
  }
}

class SignCode {
  public email: string | null
  private isLocked: boolean
  private el: HTMLDivElement
  constructor(config: { email: string | null }) {
    this.email = config.email
    this.isLocked = false
  }
  private createElement(): void {
    this.el = kel("div", "box")
    this.el.innerHTML = `
    <div class="top">
      <p>RIK FREE CHAT</p>
    </div>
    <form action="/x/auth/verify" method="post" class="form" id="verify-form">
      <div class="field">
        <div class="btn btn-lang">
          <span>Language</span> <i class="fa-solid fa-chevron-down"></i>
        </div>
      </div>
      <div class="field">
        <div class="labels">
          <label for="email">${lang.AUTH_EMAIL}:</label>
        </div>
        <div class="inp">
          <input type="email" name="email" id="email" autocomplete="email" placeholder="nama@gmail.com" ${this.email ? 'value="' + escAttr(this.email) + '"' : ""} readonly required />
        </div>
      </div>
      <div class="field">
        <div class="labels">
          <label for="code">${lang.AUTH_OTP_CODE}:</label>
        </div>
        <div class="inp">
          <input type="password" name="code" id="code" autocomplete="current-password" placeholder="••••••" minlength="6" required/>
        </div>
        <div class="sm">
          <i>${lang.AUTH_VERIFICATION_OTP}</i>
        </div>
      </div>
      <div class="field">
        <div class="inp">
          <button class="btn btn-login">${lang.AUTH_VERIFY}</button>
        </div>
      </div>
      <div class="field">
        <div class="txt center"><div class="btn btn-headback center">${lang.AUTH_HEADBACK_TXT}</div></div>
      </div>
    </form>
    <div class="dev-credit">Dikembangkan oleh <b>Thoriq Ichsani</b> — Temanggung, Jawa Tengah, Indonesia</div>`
  }
  private formListener(): void {
    const btnLang: HTMLElement = this.el.querySelector(".btn-lang") as HTMLElement
    btnLang.onclick = async () => {
      if (this.isLocked) return
      this.isLocked = true
      const newLang: string | null = await modal.select(SelectLang())
      if (!newLang || newLang === klang.klang.currLang) {
        this.isLocked = false
        return
      }
      const definedLang = newLang as Languages
      klang.klang.currLang = definedLang
      klang.klang.save()
      await modal.loading(klang.klang.load())
      lang = klang.lang
      this.isLocked = false
      await this.destroy()
      new SignCode({ email: this.email }).run()
    }
    const btnHeadback: HTMLElement = this.el.querySelector(".btn-headback") as HTMLElement
    btnHeadback.onclick = async () => {
      if (this.isLocked) return
      this.isLocked = true
      const confBack: boolean = await modal.confirm(lang.AUTH_HEADBACK)
      if (!confBack) {
        this.isLocked = false
        return
      }
      this.isLocked = false
      await this.destroy()
      new SignEmail({ email: this.email }).run()
    }
    const form: HTMLFormElement = this.el.querySelector("#verify-form") as HTMLFormElement
    form.onsubmit = async (e) => {
      e.preventDefault()
      if (this.isLocked) return
      this.isLocked = true
      const data = {}
      const formData = new FormData(form)
      formData.forEach((val, k) => (data[k] = val))
      const userLogin: IRepB = await modal.loading(xhr.post("/x/auth/verify", data))
      if (!userLogin.ok) {
        await modal.alert(lang[userLogin.msg] || lang.ERROR)
        this.isLocked = false
        return
      }
      this.isLocked = false
      await this.destroy()
      auth_container?.remove()
      new Auth(true).run()
    }
  }
  async destroy(): Promise<void> {
    this.el.classList.add("out")
    await modal.waittime(500, 5)
    this.isLocked = false
    this.el.remove()
  }
  run(): void {
    this.createElement()
    auth_container?.append(this.el)
    this.formListener()
  }
}
