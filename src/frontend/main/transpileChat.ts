import { escapeHTML } from "../helper/escaper"
import { kel } from "../helper/kel"
import { lang } from "../helper/lang"
import sdate from "../helper/sdate"
import db from "../manager/db"
import { IMessageF, IUserF } from "../types/db.types"

const mediaIcons: { [key: string]: string } = {
  file: '<i class="fa-solid fa-file"></i>',
  image: '<i class="fa-solid fa-image"></i>',
  video: '<i class="fa-solid fa-film"></i>',
  audio: '<i class="fa-solid fa-music"></i>'
}

export function transpileChat(s: IMessageF, lastuser?: IUserF | null, noStatus?: boolean): string {
  const myId = db.me.id
  let text = ""
  if (lastuser && lastuser.id !== db.me.id) text = `${lastuser.displayname || lastuser.username}: `

  if (s.type === "deleted") {
    text += `<i class="fa-solid fa-ban"></i> <i>${s.userid === myId ? lang.CONTENT_YOU_DELETED : lang.CONTENT_DELETED}</i>`
    return text
  }

  if (s.type === "call") {
    text += `<i class="fa-solid fa-phone"></i> ${lang.CALL_TITLE || "Panggilan suara"}`
    return text
  } else if (s.type === "image" || s.type === "video" || s.type === "file" || s.type === "audio") {
    text += `${mediaIcons[s.type]} ${s.text ? escapeHTML(s.text) : "Media"}`
  } else if (s.type === "location") {
    text += `<i class="fa-solid fa-location-dot"></i> ${s.location?.liveUntil && !s.location?.liveStopped && s.location.liveUntil > Date.now() ? "Lokasi langsung" : "Lokasi"}`
  } else if (s.type === "voice") {
    text += `<i class="fa-solid fa-microphone"></i> Pesan suara`
  } else {
    text += escapeHTML(s.text || "")
  }

  if (s.userid === myId && !noStatus) {
    const isRead: boolean = (s.readers || []).filter((usrid) => usrid !== myId)?.length >= 1
    text = `<i class="fa-solid fa-check${isRead ? "-double" : ""} tick${isRead ? " tick-read" : ""}"></i> ` + text
  }

  return text
}

export function transpileCall(s: IMessageF): string {
  const parent = kel("p")
  const icon = kel("span", "call-icon")
  const incoming = '<i class="fa-solid fa-arrow-down-left"></i>'
  const outgoing = '<i class="fa-solid fa-arrow-up-right"></i>'

  icon.innerHTML = s.userid === db.me.id ? outgoing : incoming

  const text = kel("span", "call-text")

  if (s.duration === -2) {
    icon.classList.add("y")
  } else if (s.duration && s.duration >= 1) {
    icon.classList.add("g")
    text.prepend(`${sdate.durrTime(s.duration)} • `)
  } else {
    icon.classList.add("r")
  }

  text.append(sdate.parseTime(s.timestamp))
  parent.append(icon, text)
  return parent.innerHTML
}
