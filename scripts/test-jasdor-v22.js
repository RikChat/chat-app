// Uji Jasdor v2.2 FCM in-memory (data asli tidak disentuh, tanpa env kunci).
// Jalankan: node scripts/test-jasdor-v22.js
const assert = require("assert");
delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
const fcm = require("../api/jasdor-fcm-lib");

const store = new Map();
const getJSON = async (k) => (store.has(k) ? JSON.parse(store.get(k)) : null);
const setJSON = async (k, v) => { store.set(k, JSON.stringify(v)); };
const clean = (s, n) => String(s || "").trim().slice(0, n || 300);
fcm.init({ getJSON, setJSON, now: () => Date.now(), clean, U: (id) => "jasdor:user:" + id });

let passed = 0;
const eq = (a, b, label) => { assert.strictEqual(a, b, label); passed++; console.log("  ok", label, "=", a); };
const ok = (v, label) => { assert.ok(v, label); passed++; console.log("  ok", label); };

(async () => {
  const cust = { id: "cust1", role: "customer", name: "Customer Tes" };
  const drv = { id: "drv1", role: "driver", name: "Driver Tes", online: true };
  const order = { id: "ord1", category: "Titip Belanja", customerId: "cust1",
    customerName: "Customer Tes", driverId: "drv1", driverName: "Driver Tes",
    skippedDriverIds: [], handoverOtp: "1234" };

  // Token: daftar, dedup, multi-device, cap, unregister.
  const t1 = "fcm-token-device-satu-1234567890";
  let r = await fcm.registerToken(cust, t1, "android");
  eq(r.devices, 1, "satu perangkat terdaftar");
  eq(r.fcmConfigured, false, "tanpa env kunci = belum terkonfigurasi (jujur)");
  r = await fcm.registerToken(cust, t1, "android");
  eq(r.devices, 1, "token sama tidak dobel");
  r = await fcm.registerToken(cust, "fcm-token-device-dua-1234567890", "android");
  eq(r.devices, 2, "multi-device");
  for (let i = 3; i <= 8; i++)
    r = await fcm.registerToken(cust, "fcm-token-device-" + i + "-1234567890", "android");
  eq(r.devices, 5, "cap 5 perangkat per user");
  let rejected = false;
  try { await fcm.registerToken(cust, "pendek", "android"); } catch { rejected = true; }
  ok(rejected, "token terlalu pendek ditolak");
  r = await fcm.unregisterToken(cust, "fcm-token-device-8-1234567890");
  eq(r.devices, 4, "unregister satu token (logout)");
  ok(store.has("jasdor:fcm:cust1"), "token tersimpan di jasdor:fcm:<userId>");

  // Builder notifikasi: data kind/orderId/marker, tanpa OTP.
  const chat = fcm.chatNotification(order, drv, { id: "m9", type: "text", text: "Sudah di lokasi kak" });
  eq(chat.data.kind, "chat", "chat kind");
  eq(chat.data.orderId, "ord1", "chat orderId");
  eq(chat.data.marker, "m9", "chat marker dedup = id pesan");
  eq(chat.body, "Sudah di lokasi kak", "chat body");
  const foto = fcm.chatNotification(order, cust, { id: "m10", type: "image", text: "" });
  eq(foto.body, "Mengirim foto", "chat foto body");
  const radar = fcm.radarNotification(order);
  eq(radar.data.kind, "radar", "radar kind");
  const ready = fcm.statusNotification(order, "READY_FOR_HANDOVER", "customer");
  ok(!JSON.stringify(ready).includes("1234"), "notifikasi OTP tidak memuat kode OTP");
  eq(fcm.statusNotification(order, "WAITING_OR_QUEUING", "customer"), null,
    "status antre tidak dinotifikasikan (anti-spam)");

  // Payload FCM v1: channel sama, prioritas tinggi, data string.
  const msg = fcm.buildMessage(t1, chat);
  eq(msg.message.android.notification.channel_id, "jasdor_order_chat", "channel sama dengan lokal");
  eq(msg.message.android.priority, "high", "prioritas tinggi");
  eq(typeof msg.message.data.orderId, "string", "data string");

  // Deteksi token mati.
  ok(fcm.isInvalidTokenError(404, '{"error":{"status":"UNREGISTERED"}}'), "UNREGISTERED = token mati");
  ok(fcm.isInvalidTokenError(400, "INVALID_ARGUMENT: token tidak valid"), "INVALID_ARGUMENT token = mati");
  ok(!fcm.isInvalidTokenError(500, "INTERNAL"), "error server bukan token mati");
  ok(!fcm.isInvalidTokenError(401, "UNAUTHENTICATED"), "auth gagal bukan token mati");

  // Kirim tanpa konfigurasi: tidak throw, ringkasan jujur (order/chat aman).
  const s = await fcm.sendToUser("cust1", chat);
  eq(s.configured, false, "sendToUser tanpa kunci: configured=false");
  eq(s.sent, 0, "sendToUser tanpa kunci: sent=0, tidak throw");
  const nc = await fcm.notifyChat(order, drv, { id: "m11", type: "text", text: "Halo" });
  eq(nc.sent, 0, "notifyChat ke customer tanpa kunci tidak menggagalkan chat");
  const ns = await fcm.notifyStatus(order, "COMPLETED", "drv1");
  eq(ns.sent, 0, "notifyStatus selesai tanpa kunci aman");

  // Radar: hanya driver online berhak (indeks driver di Redis).
  await setJSON("jasdor:drivers:index", ["drv1", "drv2", "drv3"]);
  await setJSON("jasdor:user:drv1", drv);
  await setJSON("jasdor:user:drv2", { id: "drv2", role: "driver", name: "Offline", online: false });
  await setJSON("jasdor:user:drv3", { id: "drv3", role: "driver", name: "Suspend", online: true, verificationStatus: "SUSPENDED" });
  const nr = await fcm.notifyRadar({ ...order, driverId: null });
  eq(nr.drivers, 1, "radar hanya driver online tidak suspend");
  const nr2 = await fcm.notifyRadar({ ...order, driverId: null, skippedDriverIds: ["drv1"] });
  eq(nr2.drivers, 0, "driver yang melewati order tidak didorong lagi");

  console.log("\nJasdor v2.2 FCM: " + passed + " assert lulus.");
})().catch((e) => { console.error("GAGAL:", e.message); process.exit(1); });
