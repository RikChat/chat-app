import { epm, kel } from "../../../helper/kel"
import { lang } from "../../../helper/lang"
import modal from "../../../helper/modal"
import userState from "../../../main/userState"
import { PrimaryClass } from "../../../types/userState.types"
import _navlist from "./_navlist"
import adap from "../../../main/adaptiveState"
import Calls from "../../center/Calls"
import Find from "../../center/Find"
import OptionHeaderBuilder from "./OptionHeaderBuilder"

export default class HeaderBar implements PrimaryClass {
  readonly role: string
  public isLocked: boolean
  private appname: string
  private el: HTMLDivElement
  private apptitle: HTMLDivElement
  private eactions: HTMLDivElement
  private btn_find: HTMLDivElement
  private btn_calls: HTMLDivElement
  private btn_settings: HTMLDivElement
  private headerOptions?: HTMLDivElement | null
  constructor() {
    this.role = "header"
    this.appname = "RIK FREE CHAT"
    this.isLocked = false
  }
  private createElement(): void {
    this.el = kel("div", "header")
    const appParent = kel("div", "header-identification")
    this.apptitle = kel("div", "title")
    this.eactions = kel("div", "actions")
    this.btn_find = kel("div", "btn btn-find", { e: `<i class="fa-solid fa-fw fa-magnifying-glass"></i>` })
    this.btn_calls = kel("div", "btn btn-calls", { e: `<i class="fa-solid fa-fw fa-phone"></i>` })
    this.btn_settings = kel("div", "btn btn-settings", {
      e: `<i class="fa-solid fa-fw fa-ellipsis"></i>`
    })
    appParent.append(this.apptitle, this.eactions)
    this.el.append(appParent)
    this.eactions.append(this.btn_calls, this.btn_find, this.btn_settings)
  }
  private btnListener(): void {
    this.btn_find.onclick = () => {
      if (userState.center?.role === "find") return
      adap.swipe(new Find())
      this.AppName = lang.APP_SEARCH
    }
    this.btn_calls.onclick = () => {
      if (userState.center?.role === "calls") return
      adap.swipe(new Calls())
      this.AppName = lang.APP_CALLS
    }
    this.btn_settings.onclick = () => {
      if (this.headerOptions) return
      this.headerOptions = new OptionHeaderBuilder({ header: this }).run().html
      this.el.append(this.headerOptions)
    }
  }
  closeOption(): void {
    if (this.headerOptions) {
      this.el.removeChild(this.headerOptions)
      this.headerOptions.remove()
      this.headerOptions = null
    }
  }
  set AppName(newtitle: string) {
    this.appname = newtitle
    this.apptitle.innerHTML = newtitle
  }
  get AppName(): string {
    return this.appname
  }
  async destroy(instant?: boolean): Promise<void> {
    this.el.classList.add("out")
    if (!instant) await modal.waittime()
    this.isLocked = false
    this.el.remove()
  }
  private setInitialName(): void {
    const hasNavId = _navlist.find((nav) => nav.id === userState.center?.role)
    if (hasNavId) {
      this.AppName = lang[hasNavId.txt] || "RIK FREE CHAT"
    } else {
      this.AppName = "RIK FREE CHAT"
    }
  }
  update(): void {}
  run(): void {
    userState.header = this
    this.createElement()
    epm().append(this.el)
    this.btnListener()
    this.setInitialName()
  }
}
