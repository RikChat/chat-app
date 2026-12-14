import { kel, eroot } from "./kel"

// Toast in-app ala iOS/violet: kartu kaca blur melayang di atas dengan
// margin aman, avatar kecil + nama tampilan + isi ringkas, tombol tutup
// kecil, auto-hilang, dan bisa diketuk untuk membuka chat terkait.

export interface NotipData {
  a?: string // judul (nama tampilan)
  b?: string // isi ringkas
  c?: string | number // kode warna lama: 1 hijau, 2 kuning, 3 merah, 4 merah lembut, 5 violet
  ic?: string // ikon Font Awesome (tanpa awalan fa-)
  img?: string // URL avatar; bila ada, menggantikan ikon
  onClick?: () => void // ketuk kartu untuk membuka chat terkait
  duration?: number // ms sebelum auto-hilang
}

function waittime(ms = 320) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

let nindex = 0
let ndone = 0
let nshowtime: ReturnType<typeof setTimeout> | null = null
let ncurrent: Notip | null = null

const cl = { "1": "g", "2": "y", "3": "r", "4": "rb", "5": "p" }

class Notip {
  private data: Required<Omit<NotipData, "onClick">> & Pick<NotipData, "onClick">
  private el: HTMLDivElement
  private gone = false
  constructor(data: NotipData) {
    this.data = Object.assign({ a: "", b: "", ic: "bell", c: "0", img: "", duration: 4000 }, data)
  }
  createElement(): void {
    this.el = kel("div", "notip")
    this.el.setAttribute("role", "status")
  }
  writeData(): void {
    const { a, b, c, ic, img, onClick } = this.data

    const eicon = kel("div", "icon")
    if (img) {
      eicon.classList.add("has-img")
      const image = new Image()
      image.alt = a || ""
      image.onerror = () => {
        eicon.classList.remove("has-img")
        eicon.innerHTML = '<i class="fa-solid fa-' + ic + '"></i>'
      }
      image.src = img
      eicon.append(image)
    } else {
      eicon.innerHTML = '<i class="fa-solid fa-' + ic + '"></i>'
    }

    const etext = kel("div", "text")
    if (a) {
      const etop = kel("div", "top")
      etop.innerText = a
      etext.append(etop)
    }
    if (b) {
      const ebottom = kel("div", "bottom")
      ebottom.innerText = b
      etext.append(ebottom)
    }

    const edetail = kel("div", "detail")
    edetail.append(eicon, etext)

    const eclose = kel("button", "close", { a: { type: "button", "aria-label": "Tutup" }, e: '<i class="fa-solid fa-xmark"></i>' })

    this.el.append(edetail, eclose)
    if (c && cl[c.toString()]) this.el.classList.add(cl[c.toString()])

    eclose.onclick = (e) => {
      e.stopPropagation()
      this.dismiss()
    }
    if (onClick) {
      this.el.classList.add("tappable")
      this.el.onclick = () => {
        this.dismiss()
        onClick()
      }
    }
  }
  dismiss() {
    if (nshowtime) {
      clearTimeout(nshowtime)
      nshowtime = null
    }
    void this.destroy()
  }
  async destroy() {
    if (this.gone) return
    this.gone = true
    this.el.classList.add("out")
    await waittime()
    this.el.remove()
    if (ncurrent === this) ncurrent = null
    ndone++
    if (ndone === nindex) {
      ndone = 0
      nindex = 0
    }
    nshowtime = null
  }
  run() {
    this.createElement()
    this.writeData()
    eroot().append(this.el)
    ncurrent = this
    nshowtime = setTimeout(() => {
      void this.destroy()
    }, this.data.duration)
  }
}

async function addNotip(s: NotipData, currIndex: number) {
  if (ndone + 1 !== currIndex) return setTimeout(() => addNotip(s, currIndex), 250)
  if (nshowtime) {
    clearTimeout(nshowtime)
    nshowtime = null
  }
  const notip = new Notip(s)
  notip.run()
}

export default function notip(data: NotipData) {
  nindex++
  void addNotip(data, nindex)
}
