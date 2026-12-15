import { Request, Response, NextFunction } from "express"
import db from "./db"

export function cdUser(_req: Request, _res: Response, next: NextFunction) {
  next()
}
export function isUser(req: Request, res: Response, next: NextFunction) {
  if (!req.user?.id || !db.ref.u[req.user.id]?.data || db.ref.u[req.user.id].banned) {
    res.json({ code: 401, msg: "UNAUTHORIZED" })
    return
  }
  next()
}
