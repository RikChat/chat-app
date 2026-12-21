import { TRoomTypeF } from "./room.types"

export interface EmailProvider {
  provider: string
  email: string
}

export interface SocketDB {
  id: string
  host: string
}

export interface ChatPrefF {
  pin?: boolean
  archive?: boolean
  hiddenAt?: number
}
export interface MeDB {
  id: string
  username: string
  displayname: string
  email?: EmailProvider[]
  badges?: number[]
  bio?: string
  mood?: string
  image?: string
  cover?: string
  admin?: boolean
  req?: IUserF[]
  chatPrefs?: { [roomId: string]: ChatPrefF }
}

export interface IUserF {
  id: string
  username: string
  displayname: string
  badges?: number[]
  bio?: string
  mood?: string
  image?: string
  cover?: string
  isFriend?: number
  online?: boolean
  lastSeen?: number
}
export type MessageTypeF = "text" | "image" | "video" | "audio" | "file" | "deleted" | "call" | "voice" | "location"

export interface ILocationF {
  lat: number
  lng: number
  acc?: number
  ts?: number
  liveUntil?: number
  liveStopped?: boolean
}

export type CallTypeF = "incoming" | "outgoing" | "rejected" | "missed" | "now"
// > 0, > 0, -1, 0, -2
export interface IMessageTempF {
  userid: string
  timestamp: number
  text?: string
  type?: MessageTypeF
  duration?: number
  edited?: number
  reply?: string
  source?: string
  cid?: string
  reactions?: { [emoji: string]: string[] }
  forwarded?: boolean
  location?: ILocationF
}
export interface IMessageF extends IMessageTempF {
  id: string
  readers?: string[]
}
export interface IChatKeyF {
  [key: string]: IMessageF
}
export interface IRoomDataF {
  owner?: string
  id: string
  long: string
  short: string
  image?: string
  badges?: number[]
  type: TRoomTypeF
  link?: string
  online?: boolean
  lastSeen?: number
  mood?: string
}
export interface IChatsF {
  r: IRoomDataF
  u: IUserF[]
  m: IMessageF[]
}
export interface Databases {
  me: MeDB
  c: IChatsF[]
  version: number
}
