import express, { Request, Response, Router } from "express"
import { groupFile, langFile, postFile, roomFile, userFile, userImageData } from "../controller/file.controller"
import { storyFile } from "../controller/stories.controller"
import { isUser } from "../main/middlewares"
import { loadProfilePhoto } from "../main/profileStore"

const router: Router = express.Router()

router.get("/locales/:langid", express.json({ limit: "100KB" }), (req: Request, res: Response) => {
  const { langid } = req.params as { [key: string]: string }
  const file = langFile(langid)
  if (file) {
    res.sendFile(file)
    return
  }
  res.status(404).json({ ok: false, code: 404, msg: "NOT_FOUND" })
  return
})

router.use(isUser)

router.get("/user/:imgsrc", async (req: Request, res: Response) => {
  const { imgsrc } = req.params as { [key: string]: string }
  const data = userImageData(imgsrc)
  if (data) {
    res.setHeader("Content-Type", data.type)
    res.setHeader("Cache-Control", "private, max-age=86400")
    res.send(data.buffer)
    return
  }
  // Cadangan permanen per pengguna: tetap tampil setelah reload,
  // aplikasi dihapus lalu dipasang lagi, atau instance server berganti.
  const uid = imgsrc.match(/^(\d+)/)?.[1]
  if (uid) {
    const stored = await loadProfilePhoto(uid)
    if (stored && stored.img === imgsrc) {
      const match = stored.imgData.match(/^data:([^;]+);base64,(.+)$/)
      if (match) {
        res.setHeader("Content-Type", match[1])
        res.setHeader("Cache-Control", "private, max-age=86400")
        res.send(Buffer.from(match[2], "base64"))
        return
      }
    }
  }
  const file = userFile(imgsrc)
  if (file) {
    res.sendFile(file, { root: "./" })
    return
  }
  res.sendStatus(404)
  return
})
router.get("/group/:imgsrc", (req: Request, res: Response) => {
  const { imgsrc } = req.params as { [key: string]: string }
  const file = groupFile(<string>req.user?.id, imgsrc)
  if (file) {
    res.sendFile(file, { root: "./" })
    return
  }
  res.sendStatus(404)
  return
})
const MEDIA_TYPES: { [ext: string]: string } = {
  m4a: "audio/mp4",
  mp4: "video/mp4",
  webm: "audio/webm",
  ogg: "audio/ogg",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  opus: "audio/ogg"
}

router.get("/media/:roomtype/:roomid/:filename", (req: Request, res: Response) => {
  const { roomid, roomtype, filename } = req.params as { [key: string]: string }
  if (roomtype !== "user" && roomtype !== "group") {
    res.sendStatus(404)
    return
  }
  const file = roomFile(<string>req.user?.id, roomtype, roomid, filename)
  if (file) {
    const ext = filename.split(".").pop()?.toLowerCase() || ""
    const headers: { [key: string]: string } = {
      "Cache-Control": "private, max-age=86400",
      "Content-Disposition": "inline"
    }
    // MIME eksplisit penting untuk pesan suara m4a/webm di Safari/Chrome;
    // sendFile tetap menangani Range request untuk seek audio.
    if (MEDIA_TYPES[ext]) headers["Content-Type"] = MEDIA_TYPES[ext]
    res.sendFile(file, { root: "./", headers, acceptRanges: true })
    return
  }
  res.sendStatus(404)
  return
})
router.get("/post/:postid/:postimg", (req: Request, res: Response) => {
  const { postid, postimg } = req.params as { [key: string]: string }
  const file = postFile(postid, postimg)
  if (file) {
    res.sendFile(file, { root: "./" })
    return
  }
  res.sendStatus(404)
  return
})

export default router

router.get("/story/:storyid/:filename", (req: Request, res: Response) => {
  const { storyid, filename } = req.params as { [key: string]: string }
  const file = storyFile(<string>req.user?.id, storyid, filename)
  if (file) {
    res.sendFile(file, { root: "./", headers: { "Cache-Control": "private, max-age=3600" } })
    return
  }
  res.sendStatus(404)
})
