function currentVersion(): string {
  const script = document.querySelector('script[src*="/bundle/app-"]') as HTMLScriptElement | null
  const style = document.querySelector('link[href*="/bundle/app-"]') as HTMLLinkElement | null
  const js = script?.src.match(/app-[a-f0-9]+\.js/)?.[0] || ""
  const css = style?.href.match(/app-[a-f0-9]+\.css/)?.[0] || ""
  return [js, css].filter(Boolean).join("|")
}

async function relogForUpdate(): Promise<void> {
  try {
    if ("caches" in window) {
      const keys = await caches.keys()
      await Promise.all(keys.map((key) => caches.delete(key)))
    }
    if ("serviceWorker" in navigator) {
      const registrations = await navigator.serviceWorker.getRegistrations()
      await Promise.all(registrations.map((registration) => registration.unregister()))
    }
  } catch {
    // Tetap lanjut relog walaupun pembersihan cache gagal.
  }
  window.location.href = `/app?update=${Date.now()}`
}

function showUpdateAlert(version: string): void {
  if (document.querySelector(".update-alert")) return
  const overlay = document.createElement("div")
  overlay.className = "update-alert"
  overlay.innerHTML = `
    <div class="update-alert-card" role="alertdialog" aria-modal="true" aria-label="Update terbaru tersedia">
      <div class="update-alert-icon"><i class="fa-solid fa-rocket"></i></div>
      <h2>Update Terbaru Tersedia</h2>
      <p>Rik Free Chat versi terbaru sudah live. Relog sekarang untuk memuat fitur dan tampilan terbaru tanpa keluar dari akun.</p>
      <button type="button" class="update-alert-primary"><i class="fa-solid fa-right-to-bracket"></i> Relog &amp; Perbarui</button>
      <button type="button" class="update-alert-later">Nanti Saja</button>
    </div>`
  document.body.append(overlay)
  overlay.querySelector(".update-alert-primary")?.addEventListener("click", () => void relogForUpdate())
  overlay.querySelector(".update-alert-later")?.addEventListener("click", () => {
    sessionStorage.setItem("rik_update_dismissed", version)
    overlay.remove()
  })
}

let lastCheckAt = 0
async function checkUpdate(): Promise<void> {
  if (document.hidden) return
  // Throttle: pemicu focus/visibility tidak boleh menembak server
  // lebih sering dari sekali per 60 detik (hemat CPU Vercel).
  if (Date.now() - lastCheckAt < 60000) return
  lastCheckAt = Date.now()
  const current = currentVersion()
  if (!current) return
  try {
    const response = await fetch("/x/version")
    if (!response.ok) return
    const data = (await response.json()) as { version?: string }
    if (data.version && data.version !== current && sessionStorage.getItem("rik_update_dismissed") !== data.version) {
      showUpdateAlert(data.version)
    }
  } catch {
    // Pemeriksaan update tidak boleh mengganggu aplikasi.
  }
}

export function startUpdateChecker(): void {
  window.setTimeout(() => void checkUpdate(), 4000)
  window.setInterval(() => void checkUpdate(), 300000)
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) void checkUpdate()
  })
  window.addEventListener("focus", () => void checkUpdate())
}
