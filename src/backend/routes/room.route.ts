import express, { Request, Response, Router } from "express"
import { clearHistory, delCallLog, delMessage, forwardMessage, markRoomRead, reactMessage, sendMessage, updateLiveLocation } from "../controller/room.controller"
import { rep } from "../main/helper"
import { cdUser, isUser } from "../main/middlewares"
import {} from "../../frontend/types/room.types"
import { getAIChats, getGlobalChats } from "../controller/group.controller"

const router: Router = express.Router()

router.use(cdUser, isUser)

router.post("/sendMessage/:chat_type/:chat_id", express.json({ limit: "10mb" }), async (req: Request, res: Response) => {
  if (req.params.chat_type !== "user" && req.params.chat_type !== "group") {
    res.status(404).json({ ok: false, msg: "ROOM_TYPE_NOT_FOUND" })
    return
  }

  const { chat_type, chat_id } = req.params as { [key: string]: string }
  const setroom = rep(await sendMessage(req.user?.id as string, chat_id, chat_type as "user" | "group", req.body))
  res.status(setroom.code).json(setroom)
  return
})
router.post("/read/:chat_type/:chat_id", express.json({ limit: "10KB" }), (req: Request, res: Response) => {
  const { chat_type, chat_id } = req.params as { [key: string]: string }
  if (chat_type !== "user" && chat_type !== "group") return res.status(404).json({ ok: false, msg: "ROOM_TYPE_NOT_FOUND" })
  const result = rep(markRoomRead(req.user?.id as string, chat_id, chat_type as "user" | "group"))
  res.status(result.code).json(result)
})
router.post("/delMessage/:chat_type/:chat_id/:message_id", express.json({ limit: "100KB" }), (req: Request, res: Response) => {
  if (req.params.chat_type !== "user" && req.params.chat_type !== "group") {
    res.status(404).json({ ok: false, msg: "ROOM_TYPE_NOT_FOUND" })
    return
  }
  const { chat_type, chat_id, message_id } = req.params as { [key: string]: string }
  const setroom = rep(delMessage(req.user?.id as string, chat_id, chat_type, message_id))
  res.status(setroom.code).json(setroom)
  return
})
router.post("/react/:chat_type/:chat_id/:message_id", express.json({ limit: "10KB" }), (req: Request, res: Response) => {
  const { chat_type, chat_id, message_id } = req.params as { [key: string]: string }
  if (chat_type !== "user" && chat_type !== "group") return res.status(404).json({ ok: false, msg: "ROOM_TYPE_NOT_FOUND" })
  const result = rep(reactMessage(req.user?.id as string, chat_id, chat_type as "user" | "group", message_id, String(req.body?.emoji || "")))
  res.status(result.code).json(result)
})
router.post("/forward/:chat_type/:chat_id/:message_id", express.json({ limit: "10KB" }), async (req: Request, res: Response) => {
  const { chat_type, chat_id, message_id } = req.params as { [key: string]: string }
  const targetType = String(req.body?.target_type || "")
  const targetId = String(req.body?.target_id || "")
  if ((chat_type !== "user" && chat_type !== "group") || (targetType !== "user" && targetType !== "group") || !targetId) return res.status(404).json({ ok: false, msg: "ROOM_TYPE_NOT_FOUND" })
  const result = rep(await forwardMessage(req.user?.id as string, chat_id, chat_type as "user" | "group", message_id, targetId, targetType as "user" | "group"))
  res.status(result.code).json(result)
})
router.post("/location/:chat_type/:chat_id/:message_id", express.json({ limit: "10KB" }), (req: Request, res: Response) => {
  const { chat_type, chat_id, message_id } = req.params as { [key: string]: string }
  if (chat_type !== "user" && chat_type !== "group") return res.status(404).json({ ok: false, msg: "ROOM_TYPE_NOT_FOUND" })
  const result = rep(updateLiveLocation(req.user?.id as string, chat_id, chat_type as "user" | "group", message_id, req.body || {}))
  res.status(result.code).json(result)
})
router.post("/clear/:room_type/:room_id", express.json({ limit: "100KB" }), (req: Request, res: Response) => {
  const { room_type, room_id } = req.params as { [key: string]: string }
  const clearroom = rep(clearHistory(req.user?.id as string, room_type, room_id))
  res.status(clearroom.code).json(clearroom)
  return
})
router.post("/delCallLog", express.json({ limit: "100KB" }), (req: Request, res: Response) => {
  const result = rep(delCallLog(req.user?.id as string, req.body || {}))
  res.status(result.code).json(result)
  return
})
router.get("/get-global", express.json({ limit: "100KB" }), (req: Request, res: Response) => {
  const globalchat = rep(getGlobalChats(req.user?.id as string))

  res.status(globalchat.code).json(globalchat)
})
router.get("/get-kirai", express.json({ limit: "100KB" }), (req: Request, res: Response) => {
  const aiChats = rep(getAIChats(req.user?.id as string))

  res.status(aiChats.code).json(aiChats)
})

export default router
