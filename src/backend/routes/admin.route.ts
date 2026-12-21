import express, { NextFunction, Request, Response, Router } from "express"
import { adminBroadcast, adminDeleteMessage, adminDeleteUser, adminOverview, adminSetBadge, adminSetBan, isAdmin } from "../controller/admin.controller"
import { rep } from "../main/helper"
import { adminDecideVerify } from "../controller/misi.controller"
import { cdUser, isUser } from "../main/middlewares"

const router: Router = express.Router()
router.use(cdUser, isUser, (req: Request, res: Response, next: NextFunction) => {
  if (!isAdmin(req.user?.id)) {
    res.status(403).json(rep({ code: 403, msg: "ADMIN_ONLY" }))
    return
  }
  next()
})

router.get("/overview", (_req: Request, res: Response) => {
  const result = rep(adminOverview())
  res.status(result.code).json(result)
})

router.post("/ban", express.json({ limit: "10KB" }), (req: Request, res: Response) => {
  const result = rep(adminSetBan(<string>req.user?.id, String(req.body?.uid || ""), Boolean(req.body?.banned)))
  res.status(result.code).json(result)
})

router.post("/badge", express.json({ limit: "10KB" }), (req: Request, res: Response) => {
  const result = rep(adminSetBadge(String(req.body?.uid || ""), Boolean(req.body?.verified)))
  res.status(result.code).json(result)
})

router.post("/broadcast", express.json({ limit: "20KB" }), async (req: Request, res: Response) => {
  const result = rep(await adminBroadcast(<string>req.user?.id, req.body?.title, req.body?.body))
  res.status(result.code).json(result)
})

router.post("/delete-user", express.json({ limit: "10KB" }), async (req: Request, res: Response) => {
  const result = rep(await adminDeleteUser(<string>req.user?.id, String(req.body?.uid || "")))
  res.status(result.code).json(result)
})

router.post("/delete-message", express.json({ limit: "10KB" }), (req: Request, res: Response) => {
  const result = rep(adminDeleteMessage(String(req.body?.chatkey || ""), String(req.body?.messageid || "")))
  res.status(result.code).json(result)
})

router.post("/verify-decide", express.json({ limit: "10KB" }), (req: Request, res: Response) => {
  const result = rep(adminDecideVerify(String(req.body?.uid || ""), Boolean(req.body?.approve)))
  res.status(result.code).json(result)
})

export default router
