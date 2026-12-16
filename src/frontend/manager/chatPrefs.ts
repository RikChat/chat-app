import db from "./db"
import xhr from "../helper/xhr"
import { ChatPrefF } from "../types/db.types"

export type ChatPrefAction = "pin" | "unpin" | "archive" | "unarchive" | "delete"

export function chatPref(roomId: string): ChatPrefF {
  return db.me.chatPrefs?.[roomId] || {}
}

export async function saveChatPref(roomId: string, action: ChatPrefAction): Promise<boolean> {
  const result = await xhr.post("/x/account/chat-pref", { roomId, action })
  if (!result?.ok) return false
  db.me.chatPrefs = db.me.chatPrefs || {}
  const pref = result.data?.pref as ChatPrefF | null
  if (pref) db.me.chatPrefs[roomId] = pref
  else delete db.me.chatPrefs[roomId]
  return true
}
