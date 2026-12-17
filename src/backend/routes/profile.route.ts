import express, { Request, Response, Router } from "express"
import { acceptfriend, addfriend, cancelfriend, ignorefriend, searchUser, unfriend } from "../controller/profile.controller"
import {
  completeVisitorsAd,
  listVisitors,
  setVisitorSettings,
  startVisitorsAd,
  visitProfile
} from "../controller/visitors.controller"
import { rep } from "../main/helper"
import { cdUser, isUser } from "../main/middlewares"
import validate from "../main/validate"
// import validate from "../main/validate"

const router: Router = express.Router()

router.use(cdUser, isUser, express.json({ limit: "100KB" }))

router.post("/addfriend", (req: Request, res: Response) => {
  if (!validate(["userid"], req.body)) {
    res.status(400).json(rep({ code: 400 }))
    return
  }
  const setfriend = rep(addfriend(<string>req.user?.id, req.body))
  res.status(setfriend.code).json(setfriend)
  return
})
router.post("/unfriend", (req: Request, res: Response) => {
  if (!validate(["userid"], req.body)) {
    res.status(400).json(rep({ code: 400 }))
    return
  }
  const setfriend = rep(unfriend(<string>req.user?.id, req.body))
  res.status(setfriend.code).json(setfriend)
  return
})
router.post("/cancelfriend", (req: Request, res: Response) => {
  if (!validate(["userid"], req.body)) {
    res.status(400).json(rep({ code: 400 }))
    return
  }
  const setfriend = rep(cancelfriend(<string>req.user?.id, req.body))
  res.status(setfriend.code).json(setfriend)
  return
})
router.post("/acceptfriend", (req: Request, res: Response) => {
  if (!validate(["userid"], req.body)) {
    res.status(400).json(rep({ code: 400 }))
    return
  }
  const setfriend = rep(acceptfriend(<string>req.user?.id, req.body))
  res.status(setfriend.code).json(setfriend)
  return
})
router.post("/ignorefriend", (req: Request, res: Response) => {
  if (!validate(["userid"], req.body)) {
    res.status(400).json(rep({ code: 400 }))
    return
  }
  const setfriend = rep(ignorefriend(<string>req.user?.id, req.body))
  res.status(setfriend.code).json(setfriend)
  return
})

// Profile Visitors
router.post("/visit", async (req: Request, res: Response) => {
  const result = rep(await visitProfile(<string>req.user?.id, req.body || {}))
  res.status(result.code).json(result)
  return
})
router.get("/visitors", async (req: Request, res: Response) => {
  const result = rep(await listVisitors(<string>req.user?.id))
  res.status(result.code).json(result)
  return
})
router.post("/visitors/settings", async (req: Request, res: Response) => {
  const result = rep(await setVisitorSettings(<string>req.user?.id, req.body || {}))
  res.status(result.code).json(result)
  return
})
router.post("/visitors/ad-start", async (req: Request, res: Response) => {
  const result = rep(await startVisitorsAd(<string>req.user?.id))
  res.status(result.code).json(result)
  return
})
router.post("/visitors/ad-complete", async (req: Request, res: Response) => {
  const result = rep(await completeVisitorsAd(<string>req.user?.id, req.body || {}))
  res.status(result.code).json(result)
  return
})

router.get("/search/:search_id", async (req: Request, res: Response) => {
  const setfriend = rep(await searchUser(<string>req.user?.id, req.params.search_id as string))
  res.status(setfriend.code).json(setfriend)
  return
})

export default router
