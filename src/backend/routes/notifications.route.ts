import express, { Request, Response, Router } from "express"
import { rep } from "../main/helper"
import { cdUser, isUser } from "../main/middlewares"
import { addPushSubscription, notificationEvents, notifyUser, removePushSubscription, vapidPublicKey } from "../main/notifications"

const router: Router = express.Router()

router.get("/vapid-public-key", (_req: Request, res: Response) => {
  res.json(rep({ code: 200, data: { publicKey: vapidPublicKey() } }))
})

router.use(cdUser, isUser)

router.post("/subscribe", express.json({ limit: "100KB" }), (req: Request, res: Response) => {
  const ok = addPushSubscription(req.user?.id as string, req.body?.subscription || req.body)
  res.status(ok ? 200 : 400).json(rep({ code: ok ? 200 : 400, data: { subscribed: ok } }))
})

router.post("/unsubscribe", express.json({ limit: "100KB" }), (req: Request, res: Response) => {
  const ok = removePushSubscription(req.user?.id as string, req.body?.endpoint)
  res.status(ok ? 200 : 400).json(rep({ code: ok ? 200 : 400, data: { subscribed: false } }))
})

router.get("/events", (req: Request, res: Response) => {
  const since = Number(req.query.since || 0)
  const events = notificationEvents(req.user?.id as string, Number.isFinite(since) ? since : 0)
  res.json(rep({ code: 200, data: { events, serverTime: Date.now() } }))
})

router.post("/test", express.json({ limit: "10KB" }), async (req: Request, res: Response) => {
  const event = await notifyUser(
    req.user?.id as string,
    {
      title: "RIK FREE CHAT",
      body: "Notifikasi berhasil aktif.",
      url: "/app",
      tag: "rikfreechat-test",
      kind: "test"
    },
    true
  )
  res.status(event ? 200 : 400).json(rep({ code: event ? 200 : 400, data: { event } }))
})

export default router
