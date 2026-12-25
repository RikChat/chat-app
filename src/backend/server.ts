process.env["NODE_TLS_REJECT_UNAUTHORIZED"] = "0"
import fs from "fs"
import http from "http"
import path from "path"
import express, { Application, NextFunction, Request, Response } from "express"
import { WebSocketServer } from "ws"
import cookieSession from "./main/cookieSession"
import { ensureLoaded, forceReload, reloadIfStale, saveState } from "./main/blobSync"
import authRouter from "./routes/auth.route"
import accountRouter from "./routes/account.route"
import profileRouter from "./routes/profile.route"
import groupRouter from "./routes/group.route"
import roomRouter from "./routes/room.route"
import fileRouter from "./routes/file.route"
import inviteRouter from "./routes/invite.route"
import postsRouter from "./routes/posts.route"
import storiesRouter from "./routes/stories.route"
import notificationsRouter from "./routes/notifications.route"
import adminRouter from "./routes/admin.route"
import anonRouter from "./routes/anon.route"
import channelsRouter from "./routes/channels.route"
import cfg from "./main/cfg"
import db from "./main/db"
import { sessionUserBinder } from "./main/binder"
import { TRelay } from "./types/relay.types"
import relay from "./main/relay"
import { parse } from "url"
import processSocketMessages from "./controller/socket.controller"
import { terminateAllCalls } from "./controller/call.controller"
import serverConfig from "../config/server.config.json"
import { startModelRemover } from "./controller/genai.controller"
import webhookSender from "./main/webhook"
import { markOnline } from "./main/presence"
import { waitPendingEvents } from "./main/eventBus"
import { ensureAdminAccount } from "./controller/auth.controller"

if (!fs.existsSync("./dist")) fs.mkdirSync("./dist", { recursive: true })
db.load()
if (!db.ref.k.v) {
  db.ref.k.v = 1
  db.save("k")
}

if (serverConfig.update) {
  db.ref.k.v++
  db.save("k")
}

terminateAllCalls()

const app: Application = express()

// SapaRik sudah dihapus (25 Des 2026, hemat CPU Vercel). APK lama yang
// masih terinstall tetap polling endpoint ini; tolak paling awal sebelum
// sesi/DB disentuh supaya biayanya praktis nol. Endpoint notifikasi lain
// (push subscription Rik Free Chat) tetap jalan.
app.use((req: Request, res: Response, next: NextFunction) => {
  if (req.path === "/x/notifications/events") {
    res.setHeader("Cache-Control", "no-store")
    res.status(410).json({ ok: false, code: 410, msg: "GONE" })
    return
  }
  next()
})

app.use(cookieSession)

// Respons API bersifat personal (sesi login, chat, story). Jangan pernah
// dicache browser/WebView: cache lama /x/auth/isUser sebelum login bisa
// membuat pengguna mental kembali ke halaman login setelah berhasil masuk.
app.use((req: Request, res: Response, next: NextFunction) => {
  if (req.path.startsWith("/x/")) {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private")
    res.setHeader("Pragma", "no-cache")
    res.setHeader("Expires", "0")
  }
  next()
})

// Muat data persisten (Blob) sebelum request pertama; simpan setelah
// request yang mengubah data, sebelum respons dikirim.
app.use(async (req: Request, res: Response, next: NextFunction) => {
  try {
    await ensureLoaded()
    if (
      (req.method === "GET" &&
        (req.path === "/x/auth/isUser" ||
          req.path === "/x/room/get-global" ||
          req.path === "/x/stories" ||
          req.path === "/x/posts" ||
          req.path === "/x/account/state" ||
          req.path.startsWith("/x/channels") ||
          req.path.startsWith("/file/story/"))) ||
      req.path.startsWith("/x/room/sendMessage/") ||
      req.path.startsWith("/x/notifications/") ||
      req.path === "/x/profile/addfriend" ||
      req.path === "/x/profile/acceptfriend"
    ) {
      await reloadIfStale(60000)
    }
    // Akun baru bisa terdaftar di instance lain dan belum ada di memori
    // instance ini; muat ulang dari Blob supaya login tidak gagal 400.
    const sessionUid = (req as Request & { session?: { user?: { id?: string } } }).session?.user?.id
    if (sessionUid && !db.ref.u[sessionUid]) {
      await forceReload()
    }
    if (ensureAdminAccount()) {
      await Promise.race([saveState(), new Promise<void>((resolve) => setTimeout(resolve, 5000))])
    }
  } catch (err) {
    console.error(err)
  }
  if (req.method !== "GET" && req.path !== "/x/account/presence") {
    const originalEnd = res.end.bind(res)
    let ended = false
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    res.end = ((...args: any[]) => {
      if (ended) return (originalEnd as any)(...args)
      ended = true
      const saving = Promise.allSettled([saveState(), waitPendingEvents(5000)]).then(() => undefined)
      // Story harus sudah tersinkron sebelum respons selesai, supaya teman
      // yang membuka daftar Story di instance lain langsung melihatnya.
      const saveWaitMs = req.path === "/x/stories/new" || req.path === "/x/stories/upload/finish" || req.path.startsWith("/x/stories/delete/") || req.path === "/x/account/set-mood" ? 15000 : 5000
      const bounded = new Promise<void>((resolve) => setTimeout(resolve, saveWaitMs))
      Promise.race([saving, bounded]).finally(() => (originalEnd as any)(...args))
      return res
    }) as typeof res.end
  }
  next()
})

app.use(sessionUserBinder)

const projectRoot = [path.resolve(__dirname, "../../.."), path.resolve(__dirname, "../..")].find((dir) =>
  fs.existsSync(path.join(dir, "views"))
) || path.resolve(__dirname, "../../..")
app.use(express.static(path.join(projectRoot, "public")))
app.set("views", path.join(projectRoot, "views"))
app.set("view engine", "ejs")

const PORT: number = cfg.APP_PORT as number

app.use("/x/auth", authRouter)
app.use("/x/account", accountRouter)
app.use("/x/profile", profileRouter)
app.use("/x/group", groupRouter)
app.use("/x/room", roomRouter)
app.use("/x/posts", postsRouter)
app.use("/x/stories", storiesRouter)
app.use("/x/notifications", notificationsRouter)
app.use("/x/admin", adminRouter)
app.use("/x/anon", anonRouter)
app.use("/x/channels", channelsRouter)
app.use("/file", fileRouter)
app.use("/invite", inviteRouter)

app.get("/x/version", (_req: Request, res: Response) => {
  let version = ""
  try {
    const html = fs.readFileSync(path.join(projectRoot, "views", "app.ejs"), "utf-8")
    const js = html.match(/app-[a-f0-9]+\.js/)?.[0] || ""
    const css = html.match(/app-[a-f0-9]+\.css/)?.[0] || ""
    version = [js, css].filter(Boolean).join("|")
  } catch {
    version = ""
  }
  // Versi bundle bersifat publik (tanpa data sesi/personal): izinkan
  // cache CDN 60 detik supaya polling update tidak membakar CPU.
  res.removeHeader("Pragma")
  res.removeHeader("Expires")
  res.setHeader("Cache-Control", "public, s-maxage=60, stale-while-revalidate=120")
  res.json({ ok: true, version })
})

app.get("/app", (req: Request, res: Response) => {
  res.render("app")
  return
})

app.get("/terms", (req: Request, res: Response) => {
  res.render("terms")
  return
})
app.get("/privacy", (req: Request, res: Response) => {
  res.render("privacy")
  return
})

app.get("/core-api", (req: Request, res: Response) => {
  res.json({ ok: true, code: 200, msg: "COMING SOON!", data: { status: "This Page Is Under Maintenance" } })
  return
})

app.get("/tentang", (req: Request, res: Response) => {
  res.render("tentang")
  return
})

app.get("/robots.txt", (req: Request, res: Response) => {
  res.type("text/plain").send(
    ["User-agent: *", "Allow: /", "Disallow: /x/", "Disallow: /file/", "", "Sitemap: https://chat-app-sigma-pearl.vercel.app/sitemap.xml", ""].join("\n")
  )
  return
})

app.get("/sitemap.xml", (req: Request, res: Response) => {
  const urls: Array<[string, string]> = [
    ["https://chat-app-sigma-pearl.vercel.app/", "1.0"],
    ["https://chat-app-sigma-pearl.vercel.app/tentang", "0.9"],
    ["https://chat-app-sigma-pearl.vercel.app/app", "0.8"],
    ["https://chat-app-sigma-pearl.vercel.app/privacy", "0.5"],
    ["https://chat-app-sigma-pearl.vercel.app/terms", "0.4"]
  ]
  const body =
    '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    urls.map(([loc, pr]) => `  <url><loc>${loc}</loc><changefreq>weekly</changefreq><priority>${pr}</priority></url>`).join("\n") +
    "\n</urlset>\n"
  res.type("application/xml").send(body)
  return
})

app.get("/", (req: Request, res: Response) => {
  res.render("home")
  return
})

app.use("/", (req: Request, res: Response) => {
  const isJsonRequest = req.headers.accept?.includes("application/json") || req.headers["x-requested-with"] === "XMLHttpRequest"
  if (req.method.toLowerCase() === "get" && !isJsonRequest) {
    res.status(404).render("404")
    return
  }
  res.status(404).json({ ok: false, code: 404, msg: "Your requested data is not found", error: "Not Found" })
  return
})
// eslint-disable-next-line @typescript-eslint/no-explicit-any
app.use((err: any, req: Request, res: Response, _next: NextFunction) => {
  if (err.type === "entity.too.large") {
    res.status(413).json({
      ok: false,
      code: 413,
      msg: "CONTENT_TOO_LARGE"
    })
    return
  }

  console.error(err)

  res.status(500).json({
    ok: false,
    code: 500,
    msg: "ERROR"
  })
  return
})

const server = http.createServer(app)
if (!process.env.VERCEL) {
  server.listen(PORT, () => {
    startModelRemover()
    console.log(`ONLINE >> http://localhost:${PORT}`)
    console.log(`APP >> http://localhost:${PORT}/app`)
  })
}
export default server

const wss = new WebSocketServer({ server })

wss.on("connection", async (ws, req) => {
  await ensureLoaded().catch((err) => console.error(err))
  const { query } = parse(req.url!, true)
  const clientId = query.id?.toString()
  if (!clientId) {
    console.log("❌ Connection rejected: no client ID")
    ws.close()
    return
  }

  const udb = db.ref.u
  const userExist = Object.keys(udb).find((k) => udb[k].socket === clientId)
  if (!userExist) {
    console.log(`❌ Connection rejected: client with id ${clientId} is not found`)
    ws.close()
    return
  }

  const client: TRelay = relay.add(clientId, ws)
  console.log(`Connected     ${client.id}`)

  webhookSender.userLog({ userid: userExist, online: true })
  markOnline(userExist)

  ws.on("error", (err: Error) => {
    console.error(err)
  })

  ws.on("message", (data) => {
    const userid = Object.keys(db.ref.u).find((k) => db.ref.u[k].socket === client.id)
    if (!userid) return
    try {
      const msg = JSON.parse(data.toString())
      if (msg.type === "ping") {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "pong" }))
        return
      }
      processSocketMessages({ ...msg, from: clientId, uid: userid })
      saveState().catch((err) => console.error(err))
    } catch (err) {
      console.error("Failed to parse JSON:", err)
    }
  })

  ws.on("close", () => {
    webhookSender.userLog({ userid: userExist, online: false })
    // Bukan markOffline: WebSocket Vercel putus berkala lalu reconnect,
    // heartbeat frontend yang menentukan offline sungguhan (jendela 50 dtk).
    markOnline(userExist)
    const userid = Object.keys(db.ref.u).find((k) => db.ref.u[k].socket === client.id)
    if (userid && db.ref.u[userid].socket === client.id) {
      delete db.ref.u[userid].socket
    }
    // Jangan akhiri panggilan hanya karena WebSocket berganti/putus
    // sesaat. Panggilan WebRTC dan signaling polling tetap berjalan;
    // hangup/reject/ICE gagal yang menentukan panggilan selesai.

    relay.remove(client.id, ws)
    console.log(`Disconnected  ${client.id}`)
  })
})
