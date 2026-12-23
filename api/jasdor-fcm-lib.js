// Jasdor v2.2 — Firebase Cloud Messaging (notifikasi instan).
// Token perangkat per user di Redis namespace jasdor: (jasdor:fcm:<userId>).
// Kirim lewat FCM HTTP v1 + OAuth2 service account (JWT RS256), tanpa SDK.
// Kunci service account HANYA dari env FIREBASE_SERVICE_ACCOUNT_JSON di
// Vercel; tidak pernah ditulis ke repo/Redis/log. Kegagalan FCM tidak boleh
// menggagalkan order/chat utama: semua fungsi kirim menelan error dan
// mengembalikan ringkasan. Polling lokal v2.1 tetap jadi cadangan.
const crypto = require("crypto");

let D = null; // dependensi dari jasdor.js: getJSON,setJSON,now,clean,U
function init(deps) { D = deps; }

const FCM_KEY = (userId) => "jasdor:fcm:" + userId;
const DRIVERS_INDEX = "jasdor:drivers:index";
const MAX_TOKENS_PER_USER = 5;
const CHANNEL_ID = "jasdor_order_chat";
const CHANNELS = { chat: "jasdor_chat", radar: "jasdor_order", status: "jasdor_order", call: "jasdor_call" };
const SOUNDS = { chat: "jasdor_notif", radar: "jasdor_notif", status: "jasdor_notif", call: "jasdor_ring" };

const b64url = (buf) => Buffer.from(buf).toString("base64")
  .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

// --- Konfigurasi service account dari env (tidak pernah dicetak) ---
let cachedSa = null;
function serviceAccount() {
  if (cachedSa !== null) return cachedSa;
  try {
    const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON || "";
    if (!raw) { cachedSa = false; return cachedSa; }
    const sa = JSON.parse(raw);
    if (!sa.project_id || !sa.client_email || !sa.private_key) { cachedSa = false; return cachedSa; }
    cachedSa = sa;
  } catch { cachedSa = false; }
  return cachedSa;
}
const isConfigured = () => !!serviceAccount();

let tokenCache = { value: "", exp: 0 };
async function accessToken() {
  const sa = serviceAccount();
  if (!sa) return null;
  if (tokenCache.value && tokenCache.exp > Date.now() + 60000) return tokenCache.value;
  const iat = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(JSON.stringify({
    iss: sa.client_email,
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: "https://oauth2.googleapis.com/token",
    iat, exp: iat + 3600,
  }));
  const signingInput = header + "." + claims;
  const signature = crypto.createSign("RSA-SHA256").update(signingInput)
    .sign(sa.private_key);
  const jwt = signingInput + "." + b64url(signature);
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: "grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=" + jwt,
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error("OAuth FCM gagal: HTTP " + res.status);
  const data = await res.json();
  tokenCache = { value: data.access_token, exp: Date.now() + (data.expires_in || 3600) * 1000 };
  return tokenCache.value;
}

// --- Token perangkat ---
const cleanToken = (t) => String(t || "").trim().slice(0, 4096);

async function loadTokens(userId) {
  const rec = await D.getJSON(FCM_KEY(userId));
  return rec && Array.isArray(rec.tokens) ? rec.tokens : [];
}
async function saveTokens(userId, tokens) {
  await D.setJSON(FCM_KEY(userId), { tokens: tokens.slice(0, MAX_TOKENS_PER_USER), updatedAt: D.now() });
}

async function registerToken(user, token, platform) {
  const t = cleanToken(token);
  if (!user || t.length < 20) { const e = new Error("Token FCM tidak valid."); e.code = 400; throw e; }
  const tokens = (await loadTokens(user.id)).filter((x) => x.token !== t);
  tokens.unshift({ token: t, platform: D.clean(platform || "android", 20), updatedAt: D.now() });
  await saveTokens(user.id, tokens);
  return { registered: true, devices: Math.min(tokens.length, MAX_TOKENS_PER_USER), fcmConfigured: isConfigured() };
}

async function unregisterToken(user, token) {
  const t = cleanToken(token);
  const tokens = await loadTokens(user.id);
  const kept = t ? tokens.filter((x) => x.token !== t) : [];
  await saveTokens(user.id, kept);
  return { unregistered: true, devices: kept.length };
}

// Token mati menurut FCM: aplikasi di-uninstall / token tidak terdaftar /
// format token rusak. Token seperti ini dibersihkan dari Redis.
function isInvalidTokenError(status, bodyText) {
  const s = String(bodyText || "");
  return s.includes("UNREGISTERED") || s.includes("registration-token-not-registered") ||
    s.includes("invalid-registration-token") ||
    (status === 400 && s.includes("INVALID_ARGUMENT") && /token/i.test(s)) ||
    (status === 404 && s.includes("NOT_FOUND"));
}

function buildMessage(token, notif) {
  const data = {};
  for (const [k, v] of Object.entries(notif.data || {})) data[k] = String(v ?? "");
  data.title = data.title || notif.title || "";
  data.body = data.body || notif.body || "";
  const kind = data.kind || "status";
  const msg = {
    token,
    data,
    android: {
      priority: "high",
      ttl: (notif.ttlSeconds || 3600) + "s",
      notification: {
        channel_id: notif.channel || CHANNELS[kind] || CHANNEL_ID,
        sound: SOUNDS[kind] || "jasdor_notif", visibility: "PUBLIC",
      },
    },
  };
  // Panggilan: data-only supaya aplikasi menampilkan layar dering sendiri.
  if (!notif.dataOnly) msg.notification = { title: notif.title, body: notif.body };
  return { message: msg };
}

// Catat riwayat notifikasi in-app (v2.3) sebelum push; dedup marker di lib v23.
async function recordHistory(userId, notif, sender) {
  if (!D.recordNotification || !userId) return;
  const d = notif.data || {};
  await D.recordNotification(userId, {
    kind: d.kind || "status", title: notif.title, body: notif.body,
    orderId: d.orderId || "", marker: d.marker || "",
    senderId: sender ? sender.id : "", senderName: sender ? sender.name : "",
  }).catch(() => {});
}

// Kirim ke semua perangkat satu user. Tidak pernah throw.
async function sendToUser(userId, notif) {
  const summary = { configured: isConfigured(), attempted: 0, sent: 0, removed: 0, errors: [] };
  if (!userId || !notif) return summary;
  try {
    const tokens = await loadTokens(userId);
    if (!tokens.length) return summary;
    if (!summary.configured) { summary.errors.push("FIREBASE_SERVICE_ACCOUNT_JSON belum terpasang"); return summary; }
    const sa = serviceAccount();
    const at = await accessToken();
    const url = "https://fcm.googleapis.com/v1/projects/" + sa.project_id + "/messages:send";
    const dead = new Set();
    for (const entry of tokens) {
      summary.attempted++;
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: "Bearer " + at },
          body: JSON.stringify(buildMessage(entry.token, notif)),
          signal: AbortSignal.timeout(10000),
        });
        if (res.ok) { summary.sent++; continue; }
        const text = await res.text().catch(() => "");
        if (isInvalidTokenError(res.status, text)) { dead.add(entry.token); summary.removed++; }
        else summary.errors.push("FCM HTTP " + res.status);
      } catch (e) {
        summary.errors.push("FCM gagal: " + (e && e.message ? e.message : "jaringan"));
      }
    }
    if (dead.size) await saveTokens(userId, tokens.filter((x) => !dead.has(x.token)));
  } catch (e) {
    summary.errors.push("FCM gagal: " + (e && e.message ? e.message : "tidak diketahui"));
  }
  return summary;
}

// --- Pembangun notifikasi (murni, teruji unit test) ---
// Data selalu memuat kind + orderId + marker dedup; tidak pernah OTP/rahasia.
function chatNotification(order, sender, message) {
  const preview = message.type === "image"
    ? (message.text ? "Foto: " + message.text : "Mengirim foto")
    : String(message.text || "").slice(0, 120);
  return {
    title: "Pesan dari " + (sender.name || "lawan chat"),
    body: preview || "Pesan baru",
    data: { kind: "chat", type: "chat", orderId: order.id, marker: message.id || "" },
  };
}

function radarNotification(order) {
  return {
    title: "Order baru masuk radar",
    body: (order.category || "Order") + " dari " + (order.customerName || "customer") +
      ". Buka Jasdor untuk menerima sebelum waktu radar habis.",
    data: { kind: "radar", type: "radar", orderId: order.id, marker: order.id },
  };
}

function statusNotification(order, statusV2, recipientRole) {
  const category = order.category || "order";
  const map = {
    DRIVER_TO_PICKUP: ["Driver ditemukan",
      (order.driverName || "Driver") + " menerima order " + category + " dan menuju lokasi."],
    RECEIPT_REVIEW: ["Nota perlu konfirmasi",
      "Driver mengirim nota " + category + ". Periksa selisihnya di aplikasi."],
    TO_DROPOFF: ["Driver mengantar pesanan",
      "Nota disetujui, driver menuju alamat tujuan."],
    BUYING: ["Nota belum disetujui",
      "Customer belum menyetujui selisih nota. Periksa chat untuk koordinasi."],
    READY_FOR_HANDOVER: recipientRole === "customer"
      ? ["Driver tiba, siap serah-terima",
         "Tunjukkan kode OTP di aplikasi ke driver untuk menyelesaikan order."]
      : ["Siap serah-terima", "Minta kode OTP dari customer untuk menyelesaikan order."],
    COMPLETED: ["Order selesai", "Order " + category + " sudah selesai. Terima kasih!"],
    CANCELLED: ["Order dibatalkan", "Order " + category + " dibatalkan."],
  };
  const hit = map[statusV2];
  if (!hit) return null;
  return {
    title: hit[0], body: hit[1],
    data: { kind: "status", type: "status", orderId: order.id, statusV2, marker: statusV2 + ":" + (order.updated || "") },
  };
}

// --- Trigger (semua tidak pernah throw) ---
async function notifyChat(order, sender, message) {
  try {
    const otherId = sender.id === order.customerId ? order.driverId : order.customerId;
    if (!otherId) return { attempted: 0, sent: 0 };
    const notif = chatNotification(order, sender, message);
    await recordHistory(otherId, notif, sender);
    return await sendToUser(otherId, notif);
  } catch { return { attempted: 0, sent: 0, errors: ["notifyChat gagal"] }; }
}

async function notifyStatus(order, statusV2, actorId) {
  try {
    const targets = [];
    if (order.customerId && order.customerId !== actorId)
      targets.push([order.customerId, "customer"]);
    if (order.driverId && order.driverId !== actorId)
      targets.push([order.driverId, "driver"]);
    // READY_FOR_HANDOVER/COMPLETED juga layak diketahui pihak yang bertindak
    // bila ia bukan penerima utama; tetap hindari notif ke diri sendiri.
    let attempted = 0, sent = 0;
    for (const [uid, role] of targets) {
      const notif = statusNotification(order, statusV2, role);
      if (!notif) continue;
      const senderId = actorId || "";
      const senderName = senderId === order.driverId ? order.driverName
        : senderId === order.customerId ? order.customerName : "";
      await recordHistory(uid, notif, senderId ? { id: senderId, name: senderName } : null);
      const r = await sendToUser(uid, notif);
      attempted += r.attempted; sent += r.sent;
    }
    return { attempted, sent };
  } catch { return { attempted: 0, sent: 0, errors: ["notifyStatus gagal"] }; }
}

// Order baru/reSearch: dorong ke driver online yang berhak radar.
async function notifyRadar(order) {
  try {
    const ids = ((await D.getJSON(DRIVERS_INDEX)) || []).slice(0, 100);
    if (!ids.length) return { attempted: 0, sent: 0, drivers: 0 };
    const users = await Promise.all(ids.map((id) => D.getJSON(D.U(id)).catch(() => null)));
    const eligible = users.filter((u) => u && u.role === "driver" && u.online &&
      u.verificationStatus !== "SUSPENDED" && !u.codLocked &&
      !(order.skippedDriverIds || []).includes(u.id));
    const notif = radarNotification(order);
    let attempted = 0, sent = 0;
    for (const u of eligible.slice(0, 50)) {
      await recordHistory(u.id, notif, { id: order.customerId, name: order.customerName });
      const r = await sendToUser(u.id, notif);
      attempted += r.attempted; sent += r.sent;
    }
    return { attempted, sent, drivers: eligible.length };
  } catch { return { attempted: 0, sent: 0, drivers: 0, errors: ["notifyRadar gagal"] }; }
}

module.exports = {
  init, registerToken, unregisterToken, sendToUser,
  notifyChat, notifyStatus, notifyRadar,
  chatNotification, radarNotification, statusNotification,
  buildMessage, isInvalidTokenError, isConfigured, FCM_KEY, CHANNEL_ID, CHANNELS, SOUNDS, recordHistory,
};
