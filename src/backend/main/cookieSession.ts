import crypto from "crypto"
import { NextFunction, Request, Response } from "express"
import cfg from "./cfg"

const COOKIE = "rikfreechat_session"
const LEGACY_COOKIE = "kirimin_session"
const MAX_AGE = 1000 * 60 * 60 * 24 * 365

function secret(): string {
  return (cfg.SESSION_SECRET as string) || "rikfreechat-dev-secret-change-me"
}
function sign(payload: string): string {
  return crypto.createHmac("sha256", secret()).update(payload).digest("base64url")
}
function encode(user: unknown): string {
  const payload = Buffer.from(JSON.stringify({ user, exp: Date.now() + MAX_AGE }), "utf-8").toString("base64url")
  return `${payload}.${sign(payload)}`
}
function decode(value: string): { user?: unknown } | null {
  const [payload, sig] = value.split(".")
  if (!payload || !sig) return null
  const expected = sign(payload)
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf-8"))
    if (!data.exp || data.exp < Date.now()) return null
    return data
  } catch {
    return null
  }
}

// Sesi berbasis cookie bertanda tangan: tidak butuh file store,
// jadi tetap valid walau request pindah instance serverless.
export default function cookieSession(req: Request, res: Response, next: NextFunction): void {
  const raw = req.headers.cookie || ""
  const found = raw
    .split(";")
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${COOKIE}=`) || c.startsWith(`${LEGACY_COOKIE}=`))
  const data = found ? decode(decodeURIComponent(found.slice(found.indexOf("=") + 1))) : null

  let destroyed = false
  const session: { user?: unknown; destroy: (cb?: () => void) => void } = {
    user: data?.user,
    destroy(cb?: () => void) {
      destroyed = true
      session.user = undefined
      if (cb) cb()
    }
  }
  ;(req as unknown as { session: typeof session }).session = session

  const originalEnd = res.end.bind(res)
  let ended = false
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  res.end = ((...args: any[]) => {
    if (!ended) {
      ended = true
      try {
        const forwardedProto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim()
        const secure = process.env.VERCEL || req.secure || forwardedProto === "https" ? "; Secure" : ""
        if (destroyed) {
          res.setHeader(
            "Set-Cookie",
            `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT${secure}`
          )
        } else if (session.user) {
          const expires = new Date(Date.now() + MAX_AGE).toUTCString()
          res.setHeader(
            "Set-Cookie",
            `${COOKIE}=${encodeURIComponent(encode(session.user))}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${MAX_AGE / 1000}; Expires=${expires}${secure}`
          )
        }
      } catch {
        // abaikan: respons tetap dikirim
      }
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (originalEnd as any)(...args)
  }) as typeof res.end

  next()
}
