import express, { Request, Response, Router } from "express"
import { createStory, deleteStory, finishStoryVideoUpload, getStories, initStoryVideoUpload, storyVideoUploadChunk, viewStory } from "../controller/stories.controller"
import { rep } from "../main/helper"
import { latestBroadcast } from "../controller/admin.controller"
import { cdUser, isUser } from "../main/middlewares"

const router: Router = express.Router()

router.use(isUser)

router.get("/broadcast/latest", (_req: Request, res: Response) => {
  const result = rep(latestBroadcast())
  // Isi broadcast adalah pengumuman global admin yang sama untuk semua
  // pengguna (tanpa data personal/sesi), jadi aman di-cache CDN 60
  // detik untuk menghemat CPU. Route tetap di belakang login isUser.
  res.removeHeader("Pragma")
  res.removeHeader("Expires")
  res.setHeader("Cache-Control", "public, s-maxage=60, stale-while-revalidate=120")
  res.status(result.code).json(result)
})

router.get("/", (req: Request, res: Response) => {
  const result = rep(getStories(req.user?.id as string))
  res.status(result.code).json(result)
})

router.post("/new", cdUser, express.json({ limit: "70MB" }), async (req: Request, res: Response) => {
  const result = rep(await createStory(req.user?.id as string, req.body))
  res.status(result.code).json(result)
})

// Unggah video bertahap: tiap request kecil, tidak menabrak batas body Vercel.
// Init ikut membawa poster frame JPEG kecil, jadi batasnya lebih besar.
router.post("/upload/init", cdUser, express.json({ limit: "600KB" }), async (req: Request, res: Response) => {
  const result = rep(await initStoryVideoUpload(req.user?.id as string, req.body))
  res.status(result.code).json(result)
})

router.post("/upload/chunk", cdUser, express.json({ limit: "600KB" }), async (req: Request, res: Response) => {
  const result = rep(await storyVideoUploadChunk(req.user?.id as string, req.body))
  res.status(result.code).json(result)
})

router.post("/upload/finish", cdUser, express.json({ limit: "10KB" }), async (req: Request, res: Response) => {
  const result = rep(await finishStoryVideoUpload(req.user?.id as string, req.body))
  res.status(result.code).json(result)
})

router.post("/view/:storyid", express.json({ limit: "10KB" }), (req: Request, res: Response) => {
  const { storyid } = req.params as { [key: string]: string }
  const result = rep(viewStory(req.user?.id as string, storyid))
  res.status(result.code).json(result)
})

router.post("/delete/:storyid", cdUser, express.json({ limit: "10KB" }), (req: Request, res: Response) => {
  const { storyid } = req.params as { [key: string]: string }
  const result = rep(deleteStory(req.user?.id as string, storyid))
  res.status(result.code).json(result)
})

export default router
