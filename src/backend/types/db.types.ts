import { Chat } from "@google/genai"
import { ILocationF, MessageTypeF } from "../../frontend/types/db.types"
import { TRoomTypeF } from "../../frontend/types/room.types"
import { IUserTempB } from "./binder.types"
import { SivalKeyType } from "./validate.types"

export interface TemporaryAuth {
  email: string
  otp: {
    code: string | number
    expiry: number
  }
  rate: number
  cd?: number
}

export interface UserProcess {
  id?: string
  data: IUserTempB
}

export interface PushSubscriptionB {
  endpoint: string
  expirationTime?: number | null
  keys: {
    p256dh: string
    auth: string
  }
}

export interface NotificationEventB {
  id: string
  ts: number
  title: string
  body: string
  url: string
  tag: string
  kind: "message" | "friend" | "call" | "post" | "test" | "admin"
}

export interface IUserB {
  id: string
  img?: string
  uname: string
  dname: string
  bio?: string
  mood?: string
  moodTs?: number
  b?: number[]
  data: IUserTempB[]
  socket?: string
  pw?: string
  zzz?: SivalKeyType[]
  req?: string[]
  lu?: number
  ld?: number
  lb?: number
  push?: PushSubscriptionB[]
  admin?: boolean
  banned?: boolean
  reg?: number // waktu daftar (epoch ms); pengguna lama sebelum fitur ini tidak punya
  imgData?: string
  cover?: string
  coverData?: string
  // Misi Centang Biru
  loginDays?: string[] // tanggal Asia/Jakarta (YYYY-MM-DD) pengguna membuka aplikasi, dicatat mulai fitur ini
  storyCount?: number // jumlah Story yang pernah dibuat, dihitung mulai fitur ini (+ Story aktif yang masih ada)
  inviteCode?: string
  invitedBy?: string
  invites?: string[] // uid pendaftar baru yang daftar lewat kode undangan pengguna ini
  verifyReq?: { status: "pending" | "approved" | "rejected"; ts: number; decidedTs?: number }
  loc?: { lat: number; lng: number; ts: number; visible: boolean }
  chatPrefs?: { [roomId: string]: { pin?: boolean; archive?: boolean; hiddenAt?: number } }
}

export interface IMessageB {
  u: string
  ts: number
  w?: string[]
  txt?: string
  ty?: MessageTypeF
  e?: number
  i?: string
  d?: boolean
  r?: string
  dur?: number
  vc?: 1 | 0
  cid?: string
  h?: string[] // user id yang menghapus log ini untuk dirinya saja
  rx?: { [emoji: string]: string[] }
  fw?: boolean
  loc?: ILocationF
}

export interface IChatB {
  u: string[]
  f?: 1 | 0
  c?: string
  o?: string
  n?: string
  i?: string
  t: TRoomTypeF
  b?: number[]
  l?: string
  lg?: number
  ts?: number
}

export type IMessageKeyB = {
  [key: string]: IMessageB
}

export interface PostCommentObject {
  u: string
  txt: string
  ts: number
}

export interface PostCommentKeyObject {
  [key: string]: PostCommentObject
}

export interface Post {
  u: string
  ts: number
  img?: string
  l?: string[]
  txt?: string
  c?: PostCommentKeyObject
}

export interface Story {
  u: string
  ts: number
  exp: number
  ty: "image" | "text" | "video"
  img?: string
  vid?: string
  pst?: 1
  dur?: number
  txt?: string
  cap?: string
  bg?: string
  v?: string[]
}

export interface Call {
  t: 1 | 0
  o: string
  st: number
  u: Array<{ id: string; j: boolean }>
}

export interface ChannelComment {
  u: string
  txt: string
  ts: number
}

export interface ChannelPost {
  u: string
  ts: number
  txt?: string
  img?: string
  l?: string[]
  c?: { [key: string]: ChannelComment }
  reports?: string[]
}

export interface PublicChannel {
  owner: string
  name: string
  desc?: string
  icon?: string
  official?: boolean
  followers: string[]
  admins?: string[]
  posts: { [key: string]: ChannelPost }
  reports?: string[]
  ts: number
}

export type Databases = {
  u: { [key: string]: IUserB }
  t: { [key: string]: TemporaryAuth }
  c: { [key: string]: IChatB }
  p: { [key: string]: Post }
  s: { [key: string]: Story }
  v: { [key: string]: Call }
  n: { [key: string]: NotificationEventB[] }
  k: { v?: number; g?: number; broadcasts?: Array<{ id: string; title: string; body: string; ts: number }> }
  h: { [key: string]: PublicChannel }
}

export type AIChat = {
  model: Chat
  rate: number
  ts: number
}
