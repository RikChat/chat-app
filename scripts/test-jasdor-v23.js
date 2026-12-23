// Uji Jasdor v2.3 in-memory: riwayat notifikasi, foto profil, signaling panggilan.
// Jalankan: node scripts/test-jasdor-v23.js
const assert = require("assert");
const v23 = require("../api/jasdor-v23-lib");
const chat = require("../api/jasdor-chat-lib");
const fcm = require("../api/jasdor-fcm-lib");
delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;

const store = new Map();
const getJSON = async (k) => (store.has(k) ? JSON.parse(store.get(k)) : null);
const setJSON = async (k, v) => { store.set(k, JSON.stringify(v)); };
const clean = (s, n) => String(s || "").trim().slice(0, n || 300);
let clock = 1700000000000;
const now = () => clock;
let seq = 0; const rid = () => "id" + (++seq).toString(16).padStart(6, "0");
const U = (id) => "jasdor:user:" + id, O = (id) => "jasdor:order:" + id;
chat.init({ getJSON, setJSON, now, rid, clean, C: (id) => "jasdor:chat:" + id,
  normalizeOrder: (o) => o });
let pushes = [];
v23.init({ getJSON, setJSON, now, rid, clean, U, O,
  normalizeOrder: (o) => { o.statusV2 = o.statusV2 || "SEARCHING_DRIVER"; return o; },
  validateImage: chat.validateChatImage,
  sendPush: async (uid, notif) => { pushes.push({ uid, notif }); return { sent: 1 }; } });
fcm.init({ getJSON, setJSON, now, clean, U,
  recordNotification: (uid, n) => v23.recordNotification(uid, n) });

let passed = 0;
const eq = (a, b, label) => { assert.strictEqual(a, b, label); passed++; console.log("  ok", label, "=", a); };
const ok = (v, label) => { assert.ok(v, label); passed++; console.log("  ok", label); };
// JPEG 1x1 valid
const JPEG = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAUAQEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AvwH/2Q==";

(async () => {
  const cust = { id: "cust1", role: "customer", name: "Mustofa", photo: "" };
  const drv = { id: "drv1", role: "driver", name: "Driver Tes", photo: "", online: true };
  const third = { id: "third1", role: "customer", name: "Pihak Ketiga" };
  await setJSON(U(cust.id), cust); await setJSON(U(drv.id), drv); await setJSON(U(third.id), third);
  const order = { id: "ord1", category: "Antar Barang", customerId: "cust1",
    customerName: "Mustofa", driverId: "drv1", driverName: "Driver Tes",
    statusV2: "DRIVER_TO_PICKUP", skippedDriverIds: [], updated: clock };
  await setJSON(O(order.id), order);

  // Foto profil: unggah valid, palsu ditolak, hapus.
  let u = await v23.updateProfilePhoto(drv, JPEG);
  ok(u.photo.startsWith("data:image/jpeg"), "foto profil driver tersimpan");
  eq((await getJSON(U("drv1"))).photo, u.photo, "foto profil persisten di user");
  let rejected = false;
  try { await v23.updateProfilePhoto(drv, "data:image/jpeg;base64,aGVsbG8="); }
  catch { rejected = true; }
  ok(rejected, "foto profil palsu ditolak magic bytes");

  // Riwayat notifikasi dari chat/status + dedup + unread + mark read.
  await fcm.notifyChat(order, cust, { id: "m1", type: "text", text: "oke bg ditunggu yaaa" });
  await fcm.notifyChat(order, cust, { id: "m1", type: "text", text: "oke bg ditunggu yaaa" });
  let list = await v23.listNotifications(drv);
  eq(list.notifications.length, 1, "chat tercatat sekali (dedup marker)");
  eq(list.unread, 1, "unread badge = 1");
  eq(list.notifications[0].kind, "chat", "kind chat");
  await fcm.notifyStatus(order, "READY_FOR_HANDOVER", "drv1");
  list = await v23.listNotifications(cust);
  eq(list.unread, 1, "status tercatat untuk customer");
  ok(!JSON.stringify(list).includes("handoverOtp"), "riwayat tanpa OTP");
  let marked = await v23.markNotificationRead(cust, list.notifications[0].id, false);
  eq(marked.unread, 0, "mark read menurunkan unread");
  await v23.recordNotification("drv1", { kind: "radar", title: "Order baru", body: "x",
    orderId: "ord2", marker: "ord2", senderId: "cust1", senderName: "Mustofa" });
  list = await v23.listNotifications(drv);
  eq(list.unread, 2, "unread bertambah");
  eq(list.notifications[0].senderPhoto, "", "pengirim tanpa foto = kosong (fallback inisial)");
  marked = await v23.markNotificationRead(drv, "", true);
  eq(marked.unread, 0, "mark all read");

  // FCM payload: channel + suara khas per kind, call data-only.
  const chatMsg = fcm.buildMessage("tok", fcm.chatNotification(order, cust, { id: "m2", type: "text", text: "halo" }));
  eq(chatMsg.message.android.notification.channel_id, "jasdor_chat", "channel chat");
  eq(chatMsg.message.android.notification.sound, "jasdor_notif", "suara khas Jasdor");
  const callMsg = fcm.buildMessage("tok", { title: "Panggilan", body: "x", dataOnly: true,
    channel: "jasdor_call", ttlSeconds: 45, data: { kind: "call", callId: "c1" } });
  eq(callMsg.message.notification, undefined, "panggilan data-only (layar dering aplikasi)");
  eq(callMsg.message.android.notification.sound, "jasdor_ring", "suara dering panggilan");
  eq(callMsg.message.android.ttl, "45s", "ttl panggilan 45 detik");

  // Panggilan: start -> incoming -> answer -> ICE dua arah -> end.
  pushes = [];
  let r = await v23.startCall(cust, { orderId: "ord1", sdp: "v=0 offer-sdp-customer-1234567890" });
  const callId = r.call.id;
  eq(r.call.status, "ringing", "panggilan ringing");
  eq(pushes.length, 1, "push panggilan ke penerima");
  eq(pushes[0].uid, "drv1", "push ke driver");
  eq(pushes[0].notif.dataOnly, true, "push panggilan data-only");
  ok(!JSON.stringify(r.call).includes("phone"), "payload panggilan tanpa nomor HP");
  let incoming = await v23.incomingCall(drv);
  eq(incoming.call.id, callId, "incoming terdeteksi penerima");
  eq(incoming.call.remoteSdp, "v=0 offer-sdp-customer-1234567890", "offer diteruskan ke penerima");
  rejected = false;
  try { await v23.getCall(third, { callId }); } catch (e) { rejected = e.code === 403; }
  ok(rejected, "pihak ketiga ditolak membaca panggilan");
  rejected = false;
  try { await v23.startCall(third, { orderId: "ord1", sdp: "v=0 offer-pihak-ketiga-123456" }); }
  catch (e) { rejected = e.code === 403; }
  ok(rejected, "pihak ketiga ditolak memulai panggilan");
  rejected = false;
  try { await v23.startCall(drv, { orderId: "ord1", sdp: "v=0 offer-kedua-1234567890123" }); }
  catch (e) { rejected = e.code === 409; }
  ok(rejected, "panggilan aktif kedua ditolak 409");
  r = await v23.answerCall(drv, { callId, sdp: "v=0 answer-sdp-driver-1234567890" });
  eq(r.call.status, "accepted", "panggilan accepted");
  await v23.addIce(cust, { callId, candidate: "candidate:1 1 udp 1 192.168.1.2 5000 typ host" });
  await v23.addIce(drv, { callId, candidate: "candidate:2 1 udp 1 192.168.1.3 5001 typ host" });
  r = await v23.getCall(cust, { callId });
  eq(r.call.remoteSdp, "v=0 answer-sdp-driver-1234567890", "answer diteruskan ke penelpon");
  eq(r.call.remoteIce.length, 1, "ICE penerima diteruskan");
  r = await v23.getCall(drv, { callId });
  eq(r.call.remoteIce.length, 1, "ICE penelpon diteruskan");
  r = await v23.endCall(cust, { callId, reason: "ended" });
  eq(r.call.status, "ended", "panggilan ended");

  // Tolak + riwayat.
  r = await v23.startCall(drv, { orderId: "ord1", sdp: "v=0 offer-driver-12345678901234" });
  r = await v23.endCall(cust, { callId: r.call.id, reason: "rejected" });
  eq(r.call.status, "rejected", "panggilan rejected");
  list = await v23.listNotifications(drv);
  ok(list.notifications.some((x) => x.kind === "call_rejected"), "riwayat panggilan ditolak tercatat");

  // Timeout -> missed + riwayat.
  r = await v23.startCall(cust, { orderId: "ord1", sdp: "v=0 offer-timeout-1234567890123" });
  const timeoutId = r.call.id;
  clock += 46000;
  r = await v23.getCall(cust, { callId: timeoutId });
  eq(r.call.status, "missed", "timeout 45 detik = missed");
  list = await v23.listNotifications(drv);
  ok(list.notifications.some((x) => x.kind === "call_missed"), "riwayat panggilan tak terjawab tercatat");
  incoming = await v23.incomingCall(drv);
  eq(incoming.call, null, "incoming bersih setelah missed");

  // Order selesai tidak bisa ditelepon.
  order.statusV2 = "COMPLETED"; await setJSON(O(order.id), order);
  rejected = false;
  try { await v23.startCall(cust, { orderId: "ord1", sdp: "v=0 offer-selesai-123456789012" }); }
  catch { rejected = true; }
  ok(rejected, "order selesai ditolak ditelepon");

  console.log("\nJasdor v2.3 backend: " + passed + " assert lulus.");
})().catch((e) => { console.error("GAGAL:", e); process.exit(1); });
