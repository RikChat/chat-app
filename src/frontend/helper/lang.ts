import { LangObject, Languages, LocalesLang } from "../types/helper.types"
import xhr from "./xhr"

export const lang: LangObject = {}

class RikFreeChatLangs {
  readonly fileKey: string
  public currLang: Languages
  constructor() {
    this.fileKey = "rikfreechat_lang"
    this.currLang = "id"
  }
  save(): void {
    window.localStorage.setItem(this.fileKey, JSON.stringify({ lang: this.currLang }))
  }
  read(): LocalesLang | null {
    if (!window.localStorage) return null
    const file = window.localStorage.getItem(this.fileKey)
    return file ? JSON.parse(file) : null
  }
  async load(): Promise<void> {
    const file = this.read()
    this.currLang = file && file.lang === "en" ? "en" : "id"
    let newLang = await xhr.get(`/file/locales/${this.currLang}`)
    if (!newLang || newLang.ok === false || !newLang.LOADING) {
      // Cadangan: file statis locales yang ikut terdeploy di folder public.
      newLang = await xhr.get(`/locales/${this.currLang}.json`)
    }
    if (newLang && newLang.LOADING) {
      Object.keys(newLang).forEach((k) => (lang[k] = newLang[k]))
    }
  }
}

export const klang = new RikFreeChatLangs()
