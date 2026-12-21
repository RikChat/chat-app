import express, { Request, Response, Router } from "express"
import { deleteCover, getState, hideNearby, nearbyUsers, setBio, setChatPref, setCover, setDisplayname, setImg, setMood, setUsername } from "../controller/account.controller"
import { rep } from "../main/helper"
import { cdUser, isUser } from "../main/middlewares"
import validate from "../main/validate"
import { fetchPresence, markOffline, markOnline } from "../main/presence"
import { fetchEvents } from "../main/eventBus"
import { applyVerify, getMisi } from "../controller/misi.controller"

// set-username set-displayname set-bio set-img
const router: Router = express.Router()

router.use(cdUser, isUser)

router.post("/set-username", express.json({ limit: "100KB" }), (req: Request, res: Response) => {
  if (!validate(["uname"], req.body)) {
    res.status(400).json(rep({ code: 400 }))
    return
  }
  const setUname = rep(setUsername(<string>req.user?.id, req.body))
  res.status(setUname.code).json(setUname)
  return
})

router.post("/set-displayname", express.json({ limit: "100KB" }), (req: Request, res: Response) => {
  if (!validate(["dname"], req.body)) {
    res.status(400).json(rep({ code: 400 }))
    return
  }
  const setDname = rep(setDisplayname(<string>req.user?.id, req.body))
  res.status(setDname.code).json(setDname)
  return
})
router.post("/set-bio", express.json({ limit: "100KB" }), (req: Request, res: Response) => {
  if (!validate(["bio"], req.body)) {
    res.status(400).json(rep({ code: 400 }))
    return
  }
  const setAbout = rep(setBio(<string>req.user?.id, req.body))
  res.status(setAbout.code).json(setAbout)
  return
})
router.post("/set-img", express.json({ limit: "10MB" }), async (req: Request, res: Response) => {
  if (!validate(["img", "name"], req.body)) {
    res.status(400).json(rep({ code: 400 }))
    return
  }
  try {
    const setImage = rep(await setImg(<string>req.user?.id, req.body))
    res.status(setImage.code).json(setImage)
  } catch (err) {
    console.error("set-img gagal:", err)
    res.status(500).json(rep({ code: 500, msg: "ERROR" }))
  }
  return
})

router.post("/set-cover", express.json({ limit: "10MB" }), async (req: Request, res: Response) => {
  if (!validate(["img", "name"], req.body)) {
    res.status(400).json(rep({ code: 400 }))
    return
  }
  try {
    const setImage = rep(await setCover(<string>req.user?.id, req.body))
    res.status(setImage.code).json(setImage)
  } catch (err) {
    console.error("set-cover gagal:", err)
    res.status(500).json(rep({ code: 500, msg: "ERROR" }))
  }
  return
})
router.post("/delete-cover", express.json({ limit: "10KB" }), async (req: Request, res: Response) => {
  try {
    const result = rep(await deleteCover(<string>req.user?.id))
    res.status(result.code).json(result)
  } catch (err) {
    console.error("delete-cover gagal:", err)
    res.status(500).json(rep({ code: 500, msg: "ERROR" }))
  }
  return
})

router.get("/state", async (req: Request, res: Response) => {
  const result = rep(await getState(<string>req.user?.id))
  res.status(result.code).json(result)
})

// Presence: heartbeat frontend tiap 20 detik + polling status teman.
router.post("/presence", express.json({ limit: "10KB" }), (req: Request, res: Response) => {
  const uid = <string>req.user?.id
  if (req.body?.state === "offline") markOffline(uid)
  else markOnline(uid)
  res.json(rep({ code: 200, data: { ok: true } }))
  return
})
router.get("/presence", async (req: Request, res: Response) => {
  const ids = String(req.query.ids || "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean)
    .slice(0, 100)
  const presence = await fetchPresence(ids)
  res.json(rep({ code: 200, data: { presence } }))
  return
})

router.post("/set-mood", express.json({ limit: "10KB" }), async (req: Request, res: Response) => {
  try {
    const result = rep(await setMood(<string>req.user?.id, req.body || {}))
    res.status(result.code).json(result)
  } catch (err) {
    console.error("set-mood gagal:", err)
    res.status(500).json(rep({ code: 500, msg: "MOOD_SAVE_FAILED" }))
  }
})
router.post("/nearby", express.json({ limit: "10KB" }), async (req: Request, res: Response) => {
  const result = rep(await nearbyUsers(<string>req.user?.id, req.body))
  res.status(result.code).json(result)
})
router.post("/chat-pref", express.json({ limit: "10KB" }), (req: Request, res: Response) => {
  const result = rep(setChatPref(<string>req.user?.id, req.body))
  res.status(result.code).json(result)
})
router.post("/nearby/off", express.json({ limit: "10KB" }), (req: Request, res: Response) => {
  const result = rep(hideNearby(<string>req.user?.id))
  res.status(result.code).json(result)
})

export default router

// Event realtime lintas instance: frontend polling cepat ke sini dan
// menjalankan event seperti event WebSocket, jadi tidak perlu refresh.
router.get("/events", async (req: Request, res: Response) => {
  const since = Number(req.query.since || 0)
  const events = await fetchEvents(<string>req.user?.id, Number.isFinite(since) ? since : 0)
  res.json(rep({ code: 200, data: { events, serverTime: Date.now() } }))
  return
})

router.get("/misi", (req: Request, res: Response) => {
  const result = rep(getMisi(<string>req.user?.id))
  res.status(result.code).json(result)
})
router.post("/misi/apply", express.json({ limit: "10KB" }), (req: Request, res: Response) => {
  const result = rep(applyVerify(<string>req.user?.id))
  res.status(result.code).json(result)
})
