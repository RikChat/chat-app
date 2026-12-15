import xhr from "../helper/xhr"

export type NotificationStatus = "active" | "inactive" | "denied" | "unsupported" | "native-active" | "native-inactive"

interface NativeBridge {
  enableNotifications?: () => boolean
  disableNotifications?: () => boolean
  notificationsEnabled?: () => boolean
  requestNotificationPermission?: () => boolean
}

declare global {
  interface Window {
    RikFreeChatNative?: NativeBridge
  }
}

export function nativeBridge(): NativeBridge | null {
  return window.RikFreeChatNative || null
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4)
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/")
  const raw = window.atob(base64)
  const output = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) output[i] = raw.charCodeAt(i)
  return output
}

export function webPushSupported(): boolean {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window
}

async function registration(): Promise<ServiceWorkerRegistration> {
  return navigator.serviceWorker.register("/sw.js", { scope: "/" })
}

export async function notificationStatus(): Promise<NotificationStatus> {
  const native = nativeBridge()
  if (native?.notificationsEnabled) return native.notificationsEnabled() ? "native-active" : "native-inactive"
  if (!webPushSupported()) return "unsupported"
  if (Notification.permission === "denied") return "denied"
  if (Notification.permission !== "granted") return "inactive"
  try {
    const reg = await registration()
    const sub = await reg.pushManager.getSubscription()
    return sub ? "active" : "inactive"
  } catch {
    return "inactive"
  }
}

export async function enableNotifications(): Promise<NotificationStatus> {
  const native = nativeBridge()
  if (native?.enableNotifications) {
    const ok = native.enableNotifications()
    return ok ? "native-active" : "native-inactive"
  }
  if (!webPushSupported()) return "unsupported"
  const permission = await Notification.requestPermission()
  if (permission !== "granted") return permission === "denied" ? "denied" : "inactive"

  const keyRes = await xhr.get("/x/notifications/vapid-public-key")
  const publicKey = keyRes?.data?.publicKey as string | undefined
  if (!publicKey) return "inactive"
  const reg = await registration()
  await navigator.serviceWorker.ready
  let sub = await reg.pushManager.getSubscription()
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey) as BufferSource
    })
  }
  const saved = await xhr.post("/x/notifications/subscribe", { subscription: sub.toJSON() })
  return saved?.ok ? "active" : "inactive"
}

export async function disableNotifications(): Promise<NotificationStatus> {
  const native = nativeBridge()
  if (native?.disableNotifications) {
    native.disableNotifications()
    return "native-inactive"
  }
  if (!webPushSupported()) return "unsupported"
  try {
    const reg = await registration()
    const sub = await reg.pushManager.getSubscription()
    if (sub) {
      await xhr.post("/x/notifications/unsubscribe", { endpoint: sub.endpoint })
      await sub.unsubscribe()
    }
  } catch {
    // Status tetap nonaktif dari sisi tampilan.
  }
  return "inactive"
}

let autoStarted = false
export function startNotifications(): void {
  if (autoStarted) return
  autoStarted = true
  const native = nativeBridge()
  if (native?.enableNotifications) {
    native.enableNotifications()
    return
  }
  if (webPushSupported() && Notification.permission === "granted") {
    void enableNotifications().catch(() => null)
  }
}
