import { IUserF } from "./db.types"

export interface IStoryF {
  id: string
  type: "image" | "text" | "video"
  image?: string
  video?: string
  poster?: string
  duration?: number
  text?: string
  caption?: string
  bg?: string
  ts: number
  expiresAt: number
  seen: boolean
  viewers?: IUserF[]
  viewerCount?: number
}

export interface IStoryGroupF {
  user: IUserF
  mine: boolean
  hasUnseen: boolean
  latestTs: number
  stories: IStoryF[]
}
