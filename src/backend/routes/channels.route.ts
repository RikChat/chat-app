import express, { Request, Response, Router } from "express"
import {
  commentChannelPost,
  createChannel,
  createChannelPost,
  deleteChannel,
  deleteChannelComment,
  deleteChannelPost,
  followChannel,
  getChannel,
  likeChannelPost,
  listChannels,
  reportChannel
} from "../controller/channels.controller"
import { rep } from "../main/helper"
import { cdUser, isUser } from "../main/middlewares"

const router: Router = express.Router()
router.use(isUser, cdUser)

router.get("/", (req: Request, res: Response) => {
  const result = rep(listChannels(<string>req.user?.id))
  res.status(result.code).json(result)
})

router.post("/", express.json({ limit: "100KB" }), (req: Request, res: Response) => {
  const result = rep(createChannel(<string>req.user?.id, req.body || {}))
  res.status(result.code).json(result)
})

router.get("/:channelid", (req: Request, res: Response) => {
  const result = rep(getChannel(<string>req.user?.id, String(req.params.channelid)))
  res.status(result.code).json(result)
})

router.post("/:channelid/follow", express.json({ limit: "10KB" }), (req: Request, res: Response) => {
  const result = rep(followChannel(<string>req.user?.id, String(req.params.channelid), req.body || {}))
  res.status(result.code).json(result)
})

router.post("/:channelid/post", express.json({ limit: "10MB" }), async (req: Request, res: Response) => {
  try {
    const result = rep(await createChannelPost(<string>req.user?.id, String(req.params.channelid), req.body || {}))
    res.status(result.code).json(result)
  } catch (err) {
    console.error("posting channel gagal:", err)
    res.status(500).json(rep({ code: 500, msg: "CHANNEL_SAVE_FAILED" }))
  }
})

router.post("/:channelid/post/:postid/like", express.json({ limit: "10KB" }), (req: Request, res: Response) => {
  const result = rep(likeChannelPost(<string>req.user?.id, String(req.params.channelid), String(req.params.postid)))
  res.status(result.code).json(result)
})

router.post("/:channelid/post/:postid/comment", express.json({ limit: "100KB" }), (req: Request, res: Response) => {
  const result = rep(commentChannelPost(<string>req.user?.id, String(req.params.channelid), String(req.params.postid), req.body || {}))
  res.status(result.code).json(result)
})

router.post("/:channelid/post/:postid/comment/:commentid/delete", express.json({ limit: "10KB" }), (req: Request, res: Response) => {
  const result = rep(
    deleteChannelComment(<string>req.user?.id, String(req.params.channelid), String(req.params.postid), String(req.params.commentid))
  )
  res.status(result.code).json(result)
})

router.post("/:channelid/post/:postid/delete", express.json({ limit: "10KB" }), (req: Request, res: Response) => {
  const result = rep(deleteChannelPost(<string>req.user?.id, String(req.params.channelid), String(req.params.postid)))
  res.status(result.code).json(result)
})

router.post("/:channelid/post/:postid/report", express.json({ limit: "10KB" }), (req: Request, res: Response) => {
  const result = rep(reportChannel(<string>req.user?.id, String(req.params.channelid), String(req.params.postid)))
  res.status(result.code).json(result)
})

router.post("/:channelid/report", express.json({ limit: "10KB" }), (req: Request, res: Response) => {
  const result = rep(reportChannel(<string>req.user?.id, String(req.params.channelid)))
  res.status(result.code).json(result)
})

router.post("/:channelid/delete", express.json({ limit: "10KB" }), (req: Request, res: Response) => {
  const result = rep(deleteChannel(<string>req.user?.id, String(req.params.channelid)))
  res.status(result.code).json(result)
})

export default router
