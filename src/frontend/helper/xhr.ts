/* eslint-disable @typescript-eslint/no-explicit-any */
// import { RikFreeChatHttpResponse } from "../types/helper.types"

import { IRepB, IReqType } from "../../backend/types/validate.types"

async function efetch(method: IReqType, url: string, s?: any, timeoutMs = 45000): Promise<IRepB> {
  // Timeout wajib: tanpa ini, request yang menggantung membuat status
  // pesan stuck di "mengirim" selamanya tanpa jalan ke failed/retry.
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  return await fetch(url, {
    method,
    credentials: "same-origin",
    cache: "no-store",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: s ? JSON.stringify(s) : undefined,
    signal: controller.signal
  })
    .then((res) => {
      return res.json()
    })
    .then((res) => {
      return res
    })
    .catch((err) => {
      return { code: err?.name === "AbortError" ? 408 : 404, ok: false, msg: "ERROR", errors: err }
    })
    .finally(() => clearTimeout(timer))
}

function exmlrequest(method: IReqType, url: string, s?: any, el?: boolean): Promise<IRepB> {
  return new Promise((resolve) => {
    const xhr: XMLHttpRequest = new XMLHttpRequest()
    xhr.open(method, url)
    xhr.responseType = "json"
    xhr.withCredentials = true
    xhr.setRequestHeader("Accept", "application/json")
    xhr.setRequestHeader("Cache-Control", "no-cache")

    if (el)
      xhr.upload.onprogress = ({ loaded, total }) => {
        const elpr: HTMLElement | null = document.querySelector(".loading .box p")
        const progress: number = Math.floor((loaded / total) * 100)
        if (elpr) {
          const spanpr: HTMLElement = elpr?.querySelector("span") || document.createElement("span")
          elpr.append(spanpr)
          spanpr.innerHTML = " " + progress + "%"
        }
      }

    xhr.onload = () => {
      if (xhr.status >= 400) {
        resolve({ ok: false, code: xhr.status, msg: "ERROR", ...xhr.response })
      } else {
        resolve(xhr.response)
      }
    }
    xhr.onerror = () => {
      resolve({ ok: false, code: xhr.status, msg: "ERROR" })
    }

    if (method === "POST") {
      xhr.setRequestHeader("Content-Type", "application/json")
      xhr.send(JSON.stringify(s))
    } else {
      xhr.send()
    }
  })
}
export default {
  async get(ref: string, timeoutMs?: number): Promise<IRepB> {
    return await efetch("GET", ref, undefined, timeoutMs)
  },
  async post(ref: string, s?: any, timeoutMs?: number): Promise<IRepB> {
    return await efetch("POST", ref, s, timeoutMs)
  },
  async upload(ref: string, s?: any, el?: boolean): Promise<IRepB> {
    return await exmlrequest("POST", ref, s, el)
  }
}
