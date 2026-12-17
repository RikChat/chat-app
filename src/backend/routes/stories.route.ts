import express, { Request, Response, Router } from "express"
import { createStory, deleteStory, getStories, viewStory } from "../controller/stories.controller"
import { rep } from "../main/helper"
import { latestBroadcast } from "../controller/admin.controller"
import { cdUser, isUser } from "../main/middlewares"

const router: Router = express.Router()

router.use(isUser)

router.get("/broadcast/latest", (_req: Request, res: Response) => {
  const result = rep(latestBroadcast())
  res.status(result.code).json(result)
})

router.get("/", (req: Request, res: Response) => {
  const result = rep(getStories(req.user?.id as string))
  res.status(result.code).json(result)
})

router.post("/new", cdUser, express.json({ limit: "12MB" }), async (req: Request, res: Response) => {
  const result = rep(await createStory(req.user?.id as string, req.body))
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
