import express, { Request, Response, Router } from "express"
import { anonEnd, anonSend, anonStart, anonStatus, anonTyping } from "../controller/anon.controller"
import { rep } from "../main/helper"
import { cdUser, isUser } from "../main/middlewares"

const router: Router = express.Router()
router.use(cdUser, isUser)

router.get("/status", async (req: Request, res: Response) => {
  const result = rep(await anonStatus(req.user?.id as string))
  res.status(result.code).json(result)
})
router.post("/start", express.json({ limit: "10KB" }), async (req: Request, res: Response) => {
  const result = rep(await anonStart(req.user?.id as string, req.body?.gender, req.body?.want))
  res.status(result.code).json(result)
})
router.post("/send", express.json({ limit: "2mb" }), async (req: Request, res: Response) => {
  const result = rep(await anonSend(req.user?.id as string, req.body?.text, req.body?.image))
  res.status(result.code).json(result)
})
router.post("/typing", express.json({ limit: "10KB" }), async (req: Request, res: Response) => {
  const result = rep(await anonTyping(req.user?.id as string))
  res.status(result.code).json(result)
})
router.post("/end", express.json({ limit: "10KB" }), async (req: Request, res: Response) => {
  const result = rep(await anonEnd(req.user?.id as string, req.body?.action))
  res.status(result.code).json(result)
})

export default router
