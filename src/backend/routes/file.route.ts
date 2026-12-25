import express, { Request, Response, Router } from "express"
import { coverImageData, groupFile, langFile, postFile, roomFile, roomFileData, userFile, userImageData } from "../controller/file.controller"
import { storyFile, storyFileData } from "../controller/stories.controller"
import { channelFile, channelFileData } from "../controller/channels.controller"
import { loadPostMedia } from "../controller/posts.controller"
import { isUser } from "../main/middlewares"
import { loadCoverPhoto, loadProfilePhoto } from "../main/profileStore"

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
  // Nama file unik per upload (uid + timestamp), jadi aman di-cache
  // browser 7 hari immutable; tetap private karena di belakang login.
  const data = userImageData(imgsrc)
  if (data) {
    res.setHeader("Content-Type", data.type)
    res.setHeader("Cache-Control", "private, max-age=604800, immutable")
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
        res.setHeader("Cache-Control", "private, max-age=604800, immutable")
        res.send(Buffer.from(match[2], "base64"))
        return
      }
    }
  }
  const file = userFile(imgsrc)
  if (file) {
    res.setHeader("Cache-Control", "private, max-age=604800, immutable")
    res.sendFile(file, { root: "./" })
    return
  }
  res.sendStatus(404)
  return
})
router.get("/cover/:imgsrc", async (req: Request, res: Response) => {
  const { imgsrc } = req.params as { [key: string]: string }
  const data = coverImageData(imgsrc)
  if (data) {
    res.setHeader("Content-Type", data.type)
    res.setHeader("Cache-Control", "private, max-age=86400")
    res.send(data.buffer)
    return
  }
  // Cadangan permanen per pengguna, sama seperti foto profil.
  const uid = imgsrc.match(/^(\d+)/)?.[1]
  if (uid) {
    const stored = await loadCoverPhoto(uid)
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

router.get("/media/:roomtype/:roomid/:filename", async (req: Request, res: Response) => {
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
  const data = await roomFileData(<string>req.user?.id, roomtype as "user" | "group", roomid, filename)
  if (!data) {
    res.sendStatus(404)
    return
  }
  const range = req.headers.range?.match(/^bytes=(\d*)-(\d*)$/)
  res.setHeader("Content-Type", data.mime)
  res.setHeader("Cache-Control", "private, max-age=86400")
  res.setHeader("Content-Disposition", "inline")
  res.setHeader("Accept-Ranges", "bytes")
  if (range) {
    const start = range[1] ? Number(range[1]) : 0
    const end = range[2] ? Math.min(Number(range[2]), data.buffer.length - 1) : data.buffer.length - 1
    if (start > end || start >= data.buffer.length) {
      res.setHeader("Content-Range", `bytes */${data.buffer.length}`)
      res.sendStatus(416)
      return
    }
    res.status(206)
    res.setHeader("Content-Range", `bytes ${start}-${end}/${data.buffer.length}`)
    res.setHeader("Content-Length", String(end - start + 1))
    res.send(data.buffer.subarray(start, end + 1))
    return
  }
  res.setHeader("Content-Length", String(data.buffer.length))
  res.send(data.buffer)
})
router.get("/post/:postid/:postimg", async (req: Request, res: Response) => {
  const { postid, postimg } = req.params as { [key: string]: string }
  const file = postFile(postid, postimg)
  if (file) {
    res.sendFile(file, { root: "./" })
    return
  }
  // Foto momen permanen dari kv (file lokal hilang saat instance berganti).
  const data = await loadPostMedia(postid, postimg)
  if (data) {
    res.setHeader("Content-Type", data.mime)
    res.setHeader("Cache-Control", "private, max-age=86400")
    res.send(data.buffer)
    return
  }
  res.sendStatus(404)
  return
})

export default router

router.get("/story/:storyid/:filename", async (req: Request, res: Response) => {
  const { storyid, filename } = req.params as { [key: string]: string }
  const file = storyFile(<string>req.user?.id, storyid, filename)
  if (file) {
    res.sendFile(file, { root: "./", headers: { "Cache-Control": "private, max-age=3600" }, acceptRanges: true })
    return
  }
  const data = await storyFileData(<string>req.user?.id, storyid, filename)
  if (!data) {
    res.sendStatus(404)
    return
  }
  const range = req.headers.range?.match(/^bytes=(\d*)-(\d*)$/)
  res.setHeader("Content-Type", data.type)
  res.setHeader("Cache-Control", filename === "poster.jpg" ? "private, max-age=86400" : "private, max-age=3600")
  res.setHeader("Content-Disposition", "inline")
  res.setHeader("Accept-Ranges", "bytes")
  if (range && (range[1] || range[2])) {
    // Range suffix "bytes=-500" berarti 500 byte terakhir (browser
    // memakainya untuk membaca moov di akhir file MP4 dari HP).
    const start = range[1] ? Number(range[1]) : Math.max(0, data.buffer.length - Number(range[2]))
    const end = range[1] && range[2] ? Math.min(Number(range[2]), data.buffer.length - 1) : data.buffer.length - 1
    if (start > end || start >= data.buffer.length) {
      res.setHeader("Content-Range", `bytes */${data.buffer.length}`)
      res.sendStatus(416)
      return
    }
    res.status(206)
    res.setHeader("Content-Range", `bytes ${start}-${end}/${data.buffer.length}`)
    res.setHeader("Content-Length", String(end - start + 1))
    res.send(data.buffer.subarray(start, end + 1))
    return
  }
  res.setHeader("Content-Length", String(data.buffer.length))
  res.send(data.buffer)
})

router.get("/channel/:channelid/:postid/:filename", async (req: Request, res: Response) => {
  const { channelid, postid, filename } = req.params as { [key: string]: string }
  const file = channelFile(channelid, postid, filename)
  if (file) {
    res.sendFile(file, { root: "./", headers: { "Cache-Control": "private, max-age=86400" } })
    return
  }
  const data = await channelFileData(channelid, postid, filename)
  if (!data) {
    res.sendStatus(404)
    return
  }
  res.setHeader("Content-Type", data.type)
  res.setHeader("Cache-Control", "private, max-age=86400")
  res.send(data.buffer)
})
