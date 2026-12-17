import { ILocationF, IMessageF, IRoomDataF, IUserF, MessageTypeF } from "./db.types"

export type msgValidTypes = ["audio", "file", "video", "image", "voice"]

export interface IWritterFileF {
  src: string
  name: string
  isVoice?: boolean
}

export interface IWritterF {
  userid?: string
  timestamp?: number
  text?: string
  type?: MessageTypeF
  edit?: string
  reply?: string
  filesrc?: string
  filename?: string
  cid?: string
  location?: ILocationF
}

export type MessageOptionType = "profile" | "copy" | "download" | "reply" | "edit" | "retry" | "forward" | "delete" | "cancel"

export interface IMessageUpdateF {
  roomdata: IRoomDataF
  chat: IMessageF
  users: IUserF[]
}
