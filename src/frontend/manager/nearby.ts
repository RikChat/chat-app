import xhr from "../helper/xhr"

let refreshed = false

export function refreshNearbyIfEnabled(): void {
  if (refreshed || localStorage.getItem("rik_nearby_enabled") !== "1" || !navigator.geolocation) return
  refreshed = true
  const update = () => {
    navigator.geolocation.getCurrentPosition(
      (position) => {
        void xhr.post("/x/account/nearby", {
          lat: position.coords.latitude,
          lng: position.coords.longitude,
          radiusKm: 50,
          visible: true
        })
      },
      () => {},
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 }
    )
  }
  if (navigator.permissions?.query) {
    navigator.permissions
      .query({ name: "geolocation" as PermissionName })
      .then((status) => {
        if (status.state === "granted") update()
      })
      .catch(() => {})
  }
}
