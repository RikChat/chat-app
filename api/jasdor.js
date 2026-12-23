// Jasdor (Jasa Order / "Mas Tulung Mas") — backend online siap pakai.
// Fungsi terpisah di project Rik Free Chat supaya bisa memakai penyimpanan
// Redis gratis yang sama lewat /api/rikstore, namespace kunci "jasdor:".
// Akun customer/driver, order, status, nota, konfirmasi selisih, chat,
// rating, pendapatan, dan koordinat GPS tersimpan nyata di server.
const crypto = require("crypto");
const adminLib = require("./jasdor-admin-lib");
const codLib = require("./jasdor-cod-lib"); // v4 COD/tier/setoran/retur
const chatLib = require("./jasdor-chat-lib"); // v2.1 foto chat + polling notifikasi
const fcmLib = require("./jasdor-fcm-lib"); // v2.2 Firebase Cloud Messaging
const v23Lib = require("./jasdor-v23-lib"); // v2.3 notif history/foto profil/panggilan

const STORE_URL = process.env.RIKSTORE_URL || "https://anonchat-prochat.vercel.app/api/rikstore";
const now = () => Date.now();
const sha = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");
const rid = (n) => crypto.randomBytes(n).toString("hex");

async function store(op, key, value) {
  const res = await fetch(STORE_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-rikstore-key": process.env.RIKSTORE_KEY || "" },
    body: JSON.stringify({ op, key, value }),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error("penyimpanan gagal: HTTP " + res.status);
  return res.json();
}
const getJSON = async (k) => { const r = await store("get", k); try { return r.value ? JSON.parse(r.value) : null; } catch { return null; } };
const setJSON = (k, v) => store("set", k, JSON.stringify(v));

const U = (id) => "jasdor:user:" + id;
const O = (id) => "jasdor:order:" + id;
const C = (id) => "jasdor:chat:" + id;
const INDEX_ORDERS = "jasdor:orders:index";

function hashPassword(password, salt) {
  return crypto.scryptSync(String(password), salt, 64).toString("hex");
}
const meOut = (u) => ({
  id: u.id, role: u.role, name: u.name, phone: u.phone || "", email: u.email || "",
  vehicle: u.vehicle || "", plate: u.plate || "", online: !!u.online,
  photo: u.photo || "",
  lat: u.lat ?? null, lng: u.lng ?? null, ratingAvg: u.ratingAvg || 0, ratingCount: u.ratingCount || 0,
  created: u.created,
});
async function makeSession(userId) {
  const token = rid(32);
  await setJSON("jasdor:session:" + sha(token), { userId, exp: now() + 90 * 24 * 3600 * 1000 });
  return token;
}
async function auth(body) {
  if (!body.token) return null;
  const s = await getJSON("jasdor:session:" + sha(body.token));
  if (!s || s.exp < now()) return null;
  return getJSON(U(s.userId));
}
const normId = (s) => String(s || "").trim().toLowerCase().replace(/[\s-]/g, "");
const clean = (s, n) => String(s || "").trim().slice(0, n || 300);
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : null; };

function haversineKm(aLat, aLng, bLat, bLng) {
  if ([aLat, aLng, bLat, bLng].some((v) => v == null)) return null;
  const R = 6371, dLat = (bLat - aLat) * Math.PI / 180, dLng = (bLng - aLng) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * Math.PI / 180) * Math.cos(bLat * Math.PI / 180) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(a)) * 10) / 10;
}
// Ongkos jasa: dasar per kategori + per km jarak garis lurus, dibulatkan Rp500.
const BASE_FEE = { "Beli Makanan": 8000, "Titip Belanja": 10000, "Antar Barang": 10000, "Jasa Antre": 15000, "Urus Dokumen": 20000, "Bantuan Bebas": 12000 };
function serviceFee(category, km, config) {
  return codLib.computeOrderPricing({ category, distanceKm: km, config }).serviceFee;
}


// ===== Jasdor v2 =====
const QUEUE_GRACE_MINUTES = 10;
const QUEUE_RATE_PER_MINUTE = 500;
const RADAR_OFFER_MS = 45 * 1000;
const SEARCH_WINDOW_MS = 10 * 60 * 1000;
const OTP_MAX_ATTEMPTS = 5;
const LEGACY_TO_V2 = {
  MENCARI_DRIVER: "SEARCHING_DRIVER", MENUJU_LOKASI: "DRIVER_TO_PICKUP",
  DIKERJAKAN: "BUYING", MENUJU_ALAMAT: "TO_DROPOFF",
  SELESAI: "COMPLETED", DIBATALKAN: "CANCELLED",
};
const V2_TO_LEGACY = {
  SEARCHING_DRIVER: "MENCARI_DRIVER", DRIVER_TO_PICKUP: "MENUJU_LOKASI",
  WAITING_OR_QUEUING: "DIKERJAKAN", BUYING: "DIKERJAKAN",
  RECEIPT_REVIEW: "DIKERJAKAN", TO_DROPOFF: "MENUJU_ALAMAT",
  READY_FOR_HANDOVER: "MENUJU_ALAMAT", COMPLETED: "SELESAI",
  CANCELLED: "DIBATALKAN", EXPIRED: "MENCARI_DRIVER",
};
const STATUSES_V2 = Object.keys(V2_TO_LEGACY);

// Lengkapi field v2 untuk order lama tanpa merusak data v1.
function normalizeOrder(o) {
  if (!o.statusV2) o.statusV2 = LEGACY_TO_V2[o.status] || "SEARCHING_DRIVER";
  o.status = V2_TO_LEGACY[o.statusV2] || o.status || "MENCARI_DRIVER";
  o.assignedDriverId = o.assignedDriverId ?? o.driverId ?? null;
  if (!Array.isArray(o.skippedDriverIds)) o.skippedDriverIds = [];
  if (!o.radarOffers || typeof o.radarOffers !== "object") o.radarOffers = {};
  o.radarExpiresAtEpochMs = o.radarExpiresAtEpochMs || (o.created || now()) + SEARCH_WINDOW_MS;
  o.estimatedItemPrice = o.estimatedItemPrice ?? o.estimatePrice ?? 0;
  o.actualReceiptPrice = o.actualReceiptPrice ?? o.actualPrice ?? null;
  o.receiptPhotoUri = o.receiptPhotoUri || o.notaPhoto || "";
  if (!o.receiptDeltaStatus) {
    o.receiptDeltaStatus = o.actualReceiptPrice == null ? "NONE"
      : (o.notaConfirmed || o.actualReceiptPrice === o.estimatedItemPrice) ? "APPROVED" : "PENDING_APPROVAL";
  }
  o.queueGraceMinutes = o.queueGraceMinutes ?? QUEUE_GRACE_MINUTES;
  o.queueRatePerMinute = o.queueRatePerMinute ?? QUEUE_RATE_PER_MINUTE;
  o.queueAccumulatedSeconds = o.queueAccumulatedSeconds || 0;
  o.queueStartedAt = o.queueStartedAt || null;
  o.isQueueTimerRunning = !!o.isQueueTimerRunning;
  o.handoverOtp = o.handoverOtp || "";
  o.handoverAttempts = o.handoverAttempts || 0;
  o.isHandoverVerified = !!o.isHandoverVerified;
  o.otpLockedUntil = o.otpLockedUntil || 0;
  o.queueFee = o.queueFee || 0;
  o.reimburseAmount = o.reimburseAmount ?? o.actualReceiptPrice ?? 0;
  // --- field v3 (admin/bagi hasil) ---
  o.tipAmount = o.tipAmount || 0;
  o.disputed = !!o.disputed;
  o.disputeReason = o.disputeReason || "";
  o.cancelReason = o.cancelReason || "";
  o.compensationStatus = o.compensationStatus || "";
  o.completedAt = o.completedAt || null;
  o.ledgerSettledAt = o.ledgerSettledAt || null;
  // --- field v4 (snapshot tier + COD); order lama dapat default kontrak ---
  o.platformFeePercentSnapshot = o.platformFeePercentSnapshot ?? 15;
  o.minPlatformFeeSnapshot = o.minPlatformFeeSnapshot ?? 0;
  o.tierMinRatingSnapshot = o.tierMinRatingSnapshot ?? 4.8;
  o.tierMinOrdersSnapshot = o.tierMinOrdersSnapshot ?? 20;
  o.tierFeeDiscountPercentSnapshot = o.tierFeeDiscountPercentSnapshot ?? 3;
  o.cancellationFeeSnapshot = o.cancellationFeeSnapshot ?? 5000;
  o.codStatus = o.codStatus || "";
  o.codDue = o.codDue || 0;
  if (!Array.isArray(o.adjustments)) o.adjustments = [];
  return o;
}
function queueElapsedSeconds(o, at) {
  let sec = o.queueAccumulatedSeconds || 0;
  if (o.isQueueTimerRunning && o.queueStartedAt) {
    sec += Math.max(0, Math.floor(((at || now()) - o.queueStartedAt) / 1000));
  }
  return sec;
}
function queueFeeFor(o, at) {
  const billable = Math.max(0, queueElapsedSeconds(o, at) - (o.queueGraceMinutes || QUEUE_GRACE_MINUTES) * 60);
  return Math.ceil(billable / 60) * (o.queueRatePerMinute || QUEUE_RATE_PER_MINUTE);
}
function stopQueueTimer(o) {
  if (o.isQueueTimerRunning) {
    o.queueAccumulatedSeconds = queueElapsedSeconds(o);
    o.isQueueTimerRunning = false;
    o.queueStartedAt = null;
  }
  o.queueFee = queueFeeFor(o);
}
function setStatusV2(o, statusV2) {
  o.statusV2 = statusV2;
  o.status = V2_TO_LEGACY[statusV2] || o.status;
}
const isTerminal = (o) => ["COMPLETED", "CANCELLED"].includes(o.statusV2);

const orderOut = (o, viewer, light) => { normalizeOrder(o); const elapsed = queueElapsedSeconds(o); const qFee = o.isQueueTimerRunning ? queueFeeFor(o) : (o.queueFee || queueFeeFor(o)); const offerExpiry = viewer && viewer.role === "driver" ? (o.radarOffers[viewer.id] || null) : null; return ({
  id: o.id, category: o.category, description: o.description,
  outOfStock: o.outOfStock, estimatePrice: o.estimatePrice,
  pickupAddress: o.pickupAddress, pickupNote: o.pickupNote,
  destAddress: o.destAddress, destNote: o.destNote || "",
  pickupLat: o.pickupLat, pickupLng: o.pickupLng, destLat: o.destLat, destLng: o.destLng,
  distanceKm: o.distanceKm, serviceFee: o.serviceFee, payment: o.payment,
  status: o.status, customerId: o.customerId, customerName: o.customerName,
  driverId: o.driverId || null, driverName: o.driverName || "",
  customerPhoto: o.customerPhoto || "", driverPhoto: o.driverPhoto || "",
  driverLat: o.driverLat ?? null, driverLng: o.driverLng ?? null, driverLocAt: o.driverLocAt || null,
  actualPrice: o.actualPrice ?? null, notaPhoto: light ? "" : (o.notaPhoto || ""),
  notaConfirmed: !!o.notaConfirmed, rating: o.rating || 0, review: o.review || "",
  created: o.created, updated: o.updated,
  distanceFromDriverKm: viewer && viewer.role === "driver"
    ? haversineKm(viewer.lat, viewer.lng, o.pickupLat, o.pickupLng) : null,
  // --- field v2 ---
  statusV2: o.statusV2,
  radarExpiresAtEpochMs: offerExpiry || o.radarExpiresAtEpochMs,
  searchExpiresAtEpochMs: o.radarExpiresAtEpochMs,
  searchExpired: o.statusV2 === "SEARCHING_DRIVER" && now() > o.radarExpiresAtEpochMs,
  assignedDriverId: o.assignedDriverId,
  skippedDriverIds: o.skippedDriverIds,
  estimatedItemPrice: o.estimatedItemPrice,
  actualReceiptPrice: o.actualReceiptPrice,
  receiptPhotoUri: light ? "" : o.receiptPhotoUri,
  receiptDeltaStatus: o.receiptDeltaStatus,
  receiptDelta: o.actualReceiptPrice == null ? 0 : o.actualReceiptPrice - o.estimatedItemPrice,
  queueGraceMinutes: o.queueGraceMinutes,
  queueRatePerMinute: o.queueRatePerMinute,
  queueElapsedSeconds: elapsed,
  isQueueTimerRunning: o.isQueueTimerRunning,
  queueFee: qFee,
  reimburseAmount: o.actualReceiptPrice ?? 0,
  totalPay: (o.serviceFee || 0) + qFee + (o.actualReceiptPrice ?? o.estimatedItemPrice ?? 0),
  // OTP hanya untuk customer pemilik order, tidak pernah ke driver.
  handoverOtp: viewer && viewer.role === "customer" && o.customerId === viewer.id ? o.handoverOtp : "",
  handoverAttempts: o.handoverAttempts,
  isHandoverVerified: o.isHandoverVerified,
  otpLockedUntil: o.otpLockedUntil,
  // --- field v4 ---
  codStatus: o.codStatus || "", codDue: o.codDue || 0,
  platformFeePercentSnapshot: o.platformFeePercentSnapshot,
  serverNow: now(),
}); };

async function loadOrders() {
  const ids = ((await getJSON(INDEX_ORDERS)) || []).slice(0, 80);
  const out = [];
  // Paralel per kelompok supaya listOrders tidak timeout saat order banyak.
  for (let i = 0; i < ids.length; i += 40) {
    const batch = await Promise.all(ids.slice(i, i + 40).map((id) => getJSON(O(id))));
    for (const o of batch) if (o) out.push(normalizeOrder(o));
  }
  return out;
}
async function saveOrder(o) {
  o.updated = now();
  await setJSON(O(o.id), o);
}

adminLib.init({ getJSON, setJSON, now, sha, rid, clean, num, hashPassword,
  loadOrders, saveOrder, normalizeOrder, queueElapsedSeconds, queueFeeFor,
  setStatusV2, U, O, C });
codLib.init({ getJSON, setJSON, now, sha, rid, clean, num,
  saveOrder, normalizeOrder, U, O,
  getConfig: adminLib.getConfig, audit: adminLib.audit });
chatLib.init({ getJSON, setJSON, now, rid, clean, C, normalizeOrder });
v23Lib.init({ getJSON, setJSON, now, rid, clean, U, O, normalizeOrder,
  validateImage: chatLib.validateChatImage,
  sendPush: (uid, notif) => fcmLib.sendToUser(uid, notif) });
fcmLib.init({ getJSON, setJSON, now, clean, U,
  recordNotification: (uid, n) => v23Lib.recordNotification(uid, n) });

const STATUSES = ["MENCARI_DRIVER", "MENUJU_LOKASI", "DIKERJAKAN", "MENUJU_ALAMAT", "SELESAI", "DIBATALKAN"]; // legacy v1

module.exports = async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (!["GET", "POST"].includes(req.method)) return res.status(405).json({ ok: false, error: "method tidak didukung" });
  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = {}; } }
  body = body || {};
  const action = body.action || "";
  const fail = (msg, code) => res.status(code || 400).json({ ok: false, error: msg });
  const ok = (data) => res.status(200).json(Object.assign({ ok: true }, data || {}));

  const pathname = String(req.url || "").split("?")[0];
  const bearer = String((req.headers && req.headers.authorization) || "").replace(/^Bearer\s+/i, "");
  const codFail = (e) => fail(e.message || "Permintaan COD gagal.", e.code || 400);
  async function driverAuth() {
    return auth({ token: body.token || bearer });
  }
  async function adminAuth() {
    return adminLib.authAdmin({ adminToken: body.adminToken || bearer });
  }

  try {
    // ===== Jasdor v4: endpoint REST COD (kontrak action lama tetap jalan) =====
    if (pathname.startsWith("/api/jasdor/cod/") || /^\/api\/jasdor\/drivers\/[^/]+\/cod-summary$/.test(pathname)) {
      try {
        if (req.method === "POST" && pathname === "/api/jasdor/cod/collect") {
          const me = await driverAuth();
          if (!me || me.role !== "driver") return fail("Login driver wajib untuk mencatat COD.", 401);
          const rec = await codLib.collectCodWithGuard(
            clean(body.orderId, 40), me.id, body.cashReceived,
            body.proofMeta || {}, clean(body.idempotencyKey, 120));
          return ok({ cod: rec });
        }
        if (req.method === "POST" && pathname === "/api/jasdor/cod/settlements") {
          const me = await driverAuth();
          let driverId = null, actor = null;
          if (me && me.role === "driver") { driverId = me.id; actor = me; }
          else {
            const admin = await adminAuth();
            if (!admin) return fail("Login driver atau admin wajib untuk membuat setoran.", 401);
            if (!["FINANCE", "SUPER_ADMIN"].includes(admin.role))
              return fail("Peran " + admin.role + " tidak berwenang membuat setoran COD.", 403);
            driverId = clean(body.driverId, 40); actor = admin;
          }
          const batch = await codLib.createCodSettlementBatch(
            driverId, body.orderIds, body.paidAmount, body.proofUrl, actor);
          return ok({ settlement: batch });
        }
        const verifyMatch = pathname.match(/^\/api\/jasdor\/cod\/settlements\/([^/]+)\/verify$/);
        if (req.method === "POST" && verifyMatch) {
          const admin = await adminAuth();
          if (!admin) return fail("Login admin wajib untuk verifikasi setoran.", 401);
          const result = await codLib.verifyCodSettlementBatch(
            decodeURIComponent(verifyMatch[1]), admin.role, admin.username,
            !!body.approved, body.note, admin);
          return ok(result);
        }
        if (req.method === "POST" && pathname === "/api/jasdor/cod/adjustments") {
          const admin = await adminAuth();
          if (!admin) return fail("Login admin wajib untuk adjustment.", 401);
          if (!["FINANCE", "SUPER_ADMIN"].includes(admin.role))
            return fail("Peran " + admin.role + " tidak berwenang membuat adjustment COD.", 403);
          const rec = await codLib.recordCancellationOrReturnAdjustment(
            clean(body.orderId, 40), body.type, body.bearer,
            body.feeAmount, clean(body.idempotencyKey, 120), admin, body.note);
          return ok({ adjustment: rec });
        }
        const summaryMatch = pathname.match(/^\/api\/jasdor\/drivers\/([^/]+)\/cod-summary$/);
        if (req.method === "GET" && summaryMatch) {
          const driverId = decodeURIComponent(summaryMatch[1]);
          const me = await driverAuth();
          const admin = me ? null : await adminAuth();
          if (!me && !admin) return fail("Login wajib untuk ringkasan COD.", 401);
          if (me && me.id !== driverId && me.role !== "driver")
            return fail("Ringkasan COD hanya untuk driver pemilik atau admin.", 403);
          if (me && me.role === "driver" && me.id !== driverId)
            return fail("Driver hanya bisa melihat ringkasan COD sendiri.", 403);
          return ok({ summary: await codLib.codSummary(driverId) });
        }
        return fail("Endpoint COD tidak dikenal.", 404);
      } catch (e) { return codFail(e); }
    }
    if (req.method !== "POST") return fail("method tidak didukung", 405);

    if (action === "ping") return ok({ app: "jasdor", version: 5, time: now() });

    // Jasdor v4: aksi dashboard admin untuk COD & setoran.
    if (action.startsWith("adminCod")) {
      try {
        const admin = await adminAuth();
        if (!admin) return fail("Sesi admin berakhir, silakan masuk lagi.", 401);
        if (action === "adminCodSettlements") {
          const settlements = await codLib.loadSettlements();
          const driverIds = [...new Set(settlements.map((x) => x.driverId))];
          const summaries = [];
          for (const did of driverIds.slice(0, 30)) {
            const sm = await codLib.codSummary(did).catch(() => null);
            if (sm) summaries.push({ driverId: sm.driverId, driverName: sm.driverName,
              codHoldingOutstanding: sm.codHoldingOutstanding, settledTotal: sm.settledTotal,
              codLocked: sm.codLocked, codLockReason: sm.codLockReason,
              maxTalanganLimit: sm.maxTalanganLimit });
          }
          return ok({ settlements, summaries });
        }
        if (action === "adminCodVerify") {
          const result = await codLib.verifyCodSettlementBatch(
            clean(body.settlementId, 40), admin.role, admin.username,
            !!body.approved, body.note, admin);
          return ok(result);
        }
        if (action === "adminCodSummary") {
          return ok({ summary: await codLib.codSummary(clean(body.driverId, 40)) });
        }
        if (action === "adminCodAdjustment") {
          if (!["FINANCE", "SUPER_ADMIN"].includes(admin.role))
            return fail("Peran " + admin.role + " tidak berwenang membuat adjustment COD.", 403);
          const rec = await codLib.recordCancellationOrReturnAdjustment(
            clean(body.orderId, 40), body.type, body.bearer,
            body.feeAmount, clean(body.idempotencyKey, 120), admin, body.note);
          return ok({ adjustment: rec });
        }
        return fail("Aksi admin COD tidak dikenal.");
      } catch (e) { return codFail(e); }
    }

    // Jasdor v3: dashboard admin (auth + RBAC dicek di jasdor-admin-lib).
    if (action.startsWith("admin")) return adminLib.handle(body, ok, fail);

    if (action === "register") {
      const role = body.role === "driver" ? "driver" : "customer";
      const name = clean(body.name, 80);
      const identity = normId(body.identity);
      const password = String(body.password || "");
      if (name.length < 3) return fail("Nama minimal 3 huruf.");
      if (identity.length < 6) return fail("Nomor HP / email tidak valid.");
      if (password.length < 6) return fail("Password minimal 6 karakter.");
      if (role === "driver") {
        if (clean(body.ktp, 20).length < 10) return fail("Nomor KTP tidak valid.");
        if (!clean(body.vehicle, 40)) return fail("Jenis kendaraan wajib diisi.");
        if (!clean(body.plate, 15)) return fail("Plat nomor wajib diisi.");
      }
      const key = "jasdor:identity:" + role + ":" + sha(identity);
      if (await getJSON(key)) return fail("Nomor HP / email ini sudah terdaftar sebagai " + role + ". Silakan masuk.");
      const salt = rid(16);
      const user = {
        id: rid(8), role, name,
        phone: identity.includes("@") ? "" : identity,
        email: identity.includes("@") ? identity : "",
        ktp: role === "driver" ? clean(body.ktp, 20) : "",
        vehicle: role === "driver" ? clean(body.vehicle, 40) : "",
        plate: role === "driver" ? clean(body.plate, 15).toUpperCase() : "",
        salt, passHash: hashPassword(password, salt),
        online: false, lat: null, lng: null, ratingAvg: 0, ratingCount: 0, created: now(),
        verificationStatus: role === "driver" ? "PENDING" : "",
        verificationReason: "", maxTalanganLimit: 0,
      };
      await setJSON(U(user.id), user);
      await setJSON(key, { userId: user.id });
      await adminLib.indexUser(user).catch(() => {});
      const token = await makeSession(user.id);
      return ok({ token, user: meOut(user) });
    }

    if (action === "login") {
      const role = body.role === "driver" ? "driver" : "customer";
      const identity = normId(body.identity);
      const rec = await getJSON("jasdor:identity:" + role + ":" + sha(identity));
      if (!rec) return fail("Akun tidak ditemukan. Silakan daftar dulu.", 404);
      const user = await getJSON(U(rec.userId));
      if (!user || hashPassword(String(body.password || ""), user.salt) !== user.passHash) {
        return fail("Password salah.", 401);
      }
      await adminLib.indexUser(user).catch(() => {});
      const token = await makeSession(user.id);
      return ok({ token, user: meOut(user) });
    }

    const me = await auth(body);
    if (!me) return fail("Sesi berakhir, silakan masuk lagi.", 401);

    if (action === "me") return ok({ user: meOut(me) });

    // v2.2: token FCM perangkat (multi-device), hapus saat logout.
    if (action === "registerFcmToken") {
      try { return ok(await fcmLib.registerToken(me, body.fcmToken, body.platform)); }
      catch (e) { return fail(e.message, e.code || 400); }
    }
    if (action === "unregisterFcmToken") {
      return ok(await fcmLib.unregisterToken(me, body.fcmToken));
    }

    if (action === "setOnline") {
      if (me.role !== "driver") return fail("Hanya driver.");
      if (body.online && me.verificationStatus === "SUSPENDED")
        return fail("Akun driver Anda sedang disuspend admin. Hubungi admin Jasdor.", 403);
      if (body.online && me.codLocked)
        return fail("Akun driver dikunci sementara: " + (me.codLockReason || "selisih setoran COD menunggu verifikasi admin."), 403);
      me.online = !!body.online;
      if (num(body.lat) != null) { me.lat = num(body.lat); me.lng = num(body.lng); }
      await setJSON(U(me.id), me);
      return ok({ user: meOut(me) });
    }

    if (action === "updateLocation") {
      const lat = num(body.lat), lng = num(body.lng);
      if (lat == null || lng == null) return fail("Koordinat tidak valid.");
      me.lat = lat; me.lng = lng;
      await setJSON(U(me.id), me);
      // Posisi driver pada order aktif ikut diperbarui untuk tracking customer.
      if (me.role === "driver") {
        const orders = await loadOrders();
        for (const o of orders) {
          if (o.driverId === me.id && !isTerminal(o)) {
            o.driverLat = lat; o.driverLng = lng; o.driverLocAt = now();
            await saveOrder(o);
          }
        }
      }
      return ok({ user: meOut(me) });
    }

    if (action === "createOrder") {
      if (me.role !== "customer") return fail("Hanya customer yang bisa membuat order.");
      const category = clean(body.category, 40) || "Bantuan Bebas";
      const description = clean(body.description, 600);
      if (description.length < 5) return fail("Deskripsi tugas minimal 5 huruf.");
      const pickupAddress = clean(body.pickupAddress, 200);
      const destAddress = clean(body.destAddress, 200);
      if (!pickupAddress) return fail("Alamat beli/jemput wajib diisi.");
      if (!destAddress) return fail("Alamat tujuan wajib diisi.");
      const pickupLat = num(body.pickupLat), pickupLng = num(body.pickupLng);
      const destLat = num(body.destLat), destLng = num(body.destLng);
      const distanceKm = haversineKm(pickupLat, pickupLng, destLat, destLng);
      const config = await adminLib.getConfig().catch(() => null);
      const order = {
        id: rid(7), category, description,
        outOfStock: clean(body.outOfStock, 60) || "Chat dulu",
        estimatePrice: Math.max(0, Math.round(num(body.estimatePrice) || 0)),
        pickupAddress, pickupNote: clean(body.pickupNote, 200),
        destAddress, destNote: clean(body.destNote, 200),
        pickupLat, pickupLng, destLat, destLng,
        distanceKm, serviceFee: serviceFee(category, distanceKm, config),
        payment: ["Tunai/COD", "Transfer", "E-Wallet"].includes(body.payment) ? body.payment : "Tunai/COD",
        status: "MENCARI_DRIVER", statusV2: "SEARCHING_DRIVER",
        radarExpiresAtEpochMs: now() + SEARCH_WINDOW_MS, radarOffers: {},
        assignedDriverId: null, skippedDriverIds: [],
        estimatedItemPrice: Math.max(0, Math.round(num(body.estimatePrice) || 0)),
        actualReceiptPrice: null, receiptPhotoUri: "", receiptDeltaStatus: "NONE",
        ...codLib.buildOrderFeeSnapshot(config, null, category),
        tipAmount: Math.max(0, Math.round(num(body.tipAmount) || 0)),
        queueAccumulatedSeconds: 0, queueStartedAt: null, isQueueTimerRunning: false,
        handoverOtp: "", handoverAttempts: 0, isHandoverVerified: false, otpLockedUntil: 0,
        queueFee: 0, reimburseAmount: 0,
        customerId: me.id, customerName: me.name, customerPhoto: me.photo || "", driverPhoto: "",
        driverId: null, driverName: "", driverLat: null, driverLng: null, driverLocAt: null,
        actualPrice: null, notaPhoto: "", notaConfirmed: false, rating: 0, review: "",
        created: now(), updated: now(),
      };
      await setJSON(O(order.id), order);
      const ids = (await getJSON(INDEX_ORDERS)) || [];
      ids.unshift(order.id);
      await setJSON(INDEX_ORDERS, ids.slice(0, 500));
      await fcmLib.notifyRadar(order).catch(() => {});
      return ok({ order: orderOut(order, me) });
    }

    if (action === "listOrders") {
      const orders = await loadOrders();
      let mine;
      if (me.role === "customer") mine = orders.filter((o) => o.customerId === me.id);
      else {
        mine = orders.filter((o) => o.driverId === me.id);
        if (me.online) {
          // Radar hanya 10 order pencarian terbaru supaya respons cepat.
          const candidates = orders
            .filter((o) => o.statusV2 === "SEARCHING_DRIVER" && !o.skippedDriverIds.includes(me.id))
            .slice(0, 10);
          const writes = [];
          for (const o of candidates) {
            const expiry = o.radarOffers[me.id];
            if (!expiry) {
              o.radarOffers[me.id] = now() + RADAR_OFFER_MS;
              writes.push(saveOrder(o));
              mine.push(o);
            } else if (now() <= expiry) mine.push(o);
            else {
              o.skippedDriverIds.push(me.id);
              delete o.radarOffers[me.id];
              writes.push(saveOrder(o));
            }
          }
          await Promise.all(writes);
        }
      }
      return ok({ orders: mine.map((o) => orderOut(o, me, true)), user: meOut(me) });
    }

    if (action === "getOrder") {
      const o = await getJSON(O(clean(body.orderId, 40)));
      if (!o) return fail("Order tidak ditemukan.", 404);
      normalizeOrder(o);
      const radarVisible = me.role === "driver" && o.statusV2 === "SEARCHING_DRIVER" &&
        !o.skippedDriverIds.includes(me.id);
      if (o.customerId !== me.id && o.driverId !== me.id && !radarVisible)
        return fail("Order tidak ditemukan.", 404);
      return ok({ order: orderOut(o, me) });
    }

    if (action === "acceptOrder") {
      if (me.role !== "driver") return fail("Hanya driver.");
      if (me.verificationStatus === "SUSPENDED")
        return fail("Akun driver Anda sedang disuspend admin.", 403);
      if (me.codLocked)
        return fail("Akun driver dikunci sementara: " + (me.codLockReason || "selisih setoran COD menunggu verifikasi admin."), 403);
      const o = await getJSON(O(clean(body.orderId, 40)));
      if (!o) return fail("Order tidak ditemukan.", 404);
      normalizeOrder(o);
      if (o.statusV2 !== "SEARCHING_DRIVER") return fail("Order sudah diambil driver lain.");
      if (o.skippedDriverIds.includes(me.id)) return fail("Order ini sudah dilewati/kedaluwarsa untuk Anda.");
      const offerExpiry = o.radarOffers[me.id];
      if (offerExpiry && now() > offerExpiry) {
        o.skippedDriverIds.push(me.id); delete o.radarOffers[me.id];
        await saveOrder(o);
        return fail("Waktu radar order ini sudah habis.");
      }
      o.driverId = me.id; o.assignedDriverId = me.id; o.driverName = me.name;
      o.driverPhoto = me.photo || "";
      o.driverLat = me.lat; o.driverLng = me.lng; o.driverLocAt = now();
      setStatusV2(o, "DRIVER_TO_PICKUP");
      await saveOrder(o);
      await fcmLib.notifyStatus(o, "DRIVER_TO_PICKUP", me.id).catch(() => {});
      return ok({ order: orderOut(o, me) });
    }

    if (action === "updateStatus") {
      const o = await getJSON(O(clean(body.orderId, 40)));
      if (!o) return fail("Order tidak ditemukan.", 404);
      normalizeOrder(o);
      let statusV2 = clean(body.statusV2 || body.status, 40);
      if (LEGACY_TO_V2[statusV2]) statusV2 = LEGACY_TO_V2[statusV2];
      if (!STATUSES_V2.includes(statusV2)) return fail("Status tidak dikenal.");
      if (statusV2 === "CANCELLED") {
        if (o.customerId !== me.id && o.driverId !== me.id) return fail("Bukan order Anda.", 403);
        if (isTerminal(o)) return fail("Order sudah selesai/dibatalkan.");
        stopQueueTimer(o);
        setStatusV2(o, "CANCELLED");
      } else {
        if (me.role !== "driver" || o.driverId !== me.id) return fail("Hanya driver order ini.", 403);
        if (statusV2 === "COMPLETED") return fail("Order hanya selesai lewat verifikasi OTP serah-terima.");
        if (statusV2 === "TO_DROPOFF") {
          const delta = (o.actualReceiptPrice ?? o.estimatedItemPrice) - o.estimatedItemPrice;
          if (o.actualReceiptPrice == null) return fail("Kirim nota dulu sebelum mengantar.");
          if (delta !== 0 && o.receiptDeltaStatus !== "APPROVED")
            return fail("Selisih nota belum disetujui customer.");
          stopQueueTimer(o);
        }
        if (statusV2 === "READY_FOR_HANDOVER") {
          if (o.statusV2 !== "TO_DROPOFF") return fail("Selesaikan pengantaran dulu.");
          if (!o.handoverOtp) {
            o.handoverOtp = String(crypto.randomInt(0, 10000)).padStart(4, "0");
            o.handoverAttempts = 0; o.otpLockedUntil = 0;
          }
        }
        if (statusV2 === "WAITING_OR_QUEUING" || statusV2 === "BUYING") {
          if (!["DRIVER_TO_PICKUP", "WAITING_OR_QUEUING", "BUYING"].includes(o.statusV2))
            return fail("Order belum di tahap pengerjaan.");
        }
        setStatusV2(o, statusV2);
      }
      await saveOrder(o);
      await fcmLib.notifyStatus(o, o.statusV2, me.id).catch(() => {});
      return ok({ order: orderOut(o, me) });
    }

    if (action === "skipOrder") {
      if (me.role !== "driver") return fail("Hanya driver.");
      const o = await getJSON(O(clean(body.orderId, 40)));
      if (!o) return fail("Order tidak ditemukan.", 404);
      normalizeOrder(o);
      if (o.statusV2 === "SEARCHING_DRIVER" && !o.skippedDriverIds.includes(me.id)) {
        o.skippedDriverIds.push(me.id);
        delete o.radarOffers[me.id];
        await saveOrder(o);
      }
      return ok({ skipped: true });
    }

    if (action === "reSearch") {
      if (me.role !== "customer") return fail("Hanya customer.");
      const o = await getJSON(O(clean(body.orderId, 40)));
      if (!o || o.customerId !== me.id) return fail("Order tidak ditemukan.", 404);
      normalizeOrder(o);
      if (o.statusV2 !== "SEARCHING_DRIVER") return fail("Order sudah tidak mencari driver.");
      o.skippedDriverIds = [];
      o.radarOffers = {};
      o.radarExpiresAtEpochMs = now() + SEARCH_WINDOW_MS;
      await saveOrder(o);
      await fcmLib.notifyRadar(o).catch(() => {});
      return ok({ order: orderOut(o, me) });
    }

    if (action === "toggleQueue") {
      if (me.role !== "driver") return fail("Hanya driver.");
      const o = await getJSON(O(clean(body.orderId, 40)));
      if (!o || o.driverId !== me.id) return fail("Order tidak ditemukan.", 404);
      normalizeOrder(o);
      if (!["DRIVER_TO_PICKUP", "WAITING_OR_QUEUING", "BUYING"].includes(o.statusV2))
        return fail("Timer antre hanya saat driver di lokasi pengerjaan.");
      if (body.running) {
        if (!o.isQueueTimerRunning) {
          o.isQueueTimerRunning = true;
          o.queueStartedAt = now();
          if (o.statusV2 === "DRIVER_TO_PICKUP") setStatusV2(o, "WAITING_OR_QUEUING");
        }
      } else stopQueueTimer(o);
      o.queueFee = queueFeeFor(o);
      await saveOrder(o);
      return ok({ order: orderOut(o, me) });
    }

    if (action === "verifyOtp") {
      if (me.role !== "driver") return fail("Hanya driver.");
      const o = await getJSON(O(clean(body.orderId, 40)));
      if (!o || o.driverId !== me.id) return fail("Order tidak ditemukan.", 404);
      normalizeOrder(o);
      if (o.statusV2 !== "READY_FOR_HANDOVER") return fail("Order belum siap serah-terima.");
      if (o.otpLockedUntil > now())
        return fail("Terlalu banyak percobaan salah. Coba lagi setelah " +
          Math.ceil((o.otpLockedUntil - now()) / 1000) + " detik.");
      const otp = clean(body.otp, 10);
      if (!o.handoverOtp || otp !== o.handoverOtp) {
        o.handoverAttempts = (o.handoverAttempts || 0) + 1;
        if (o.handoverAttempts >= OTP_MAX_ATTEMPTS) {
          o.otpLockedUntil = now() + 5 * 60 * 1000;
          o.handoverAttempts = 0;
          await saveOrder(o);
          return fail("OTP salah 5 kali. Input OTP dikunci 5 menit, hubungi customer lewat chat.");
        }
        await saveOrder(o);
        return fail("OTP salah. Sisa percobaan: " + (OTP_MAX_ATTEMPTS - o.handoverAttempts) + ".");
      }
      o.isHandoverVerified = true;
      stopQueueTimer(o);
      o.reimburseAmount = o.actualReceiptPrice ?? 0;
      o.completedAt = now();
      setStatusV2(o, "COMPLETED");
      await saveOrder(o);
      // v3: bagi hasil + ledger tercatat sekali (idempotent per order).
      const settlement = await adminLib.settleLedger(o, null).catch(() => null);
      await fcmLib.notifyStatus(o, "COMPLETED", me.id).catch(() => {});
      return ok({ order: orderOut(o, me), settlement });
    }

    if (action === "submitNota") {
      if (me.role !== "driver") return fail("Hanya driver.");
      const o = await getJSON(O(clean(body.orderId, 40)));
      if (!o || o.driverId !== me.id) return fail("Order tidak ditemukan.", 404);
      normalizeOrder(o);
      if (!["WAITING_OR_QUEUING", "BUYING", "RECEIPT_REVIEW", "DRIVER_TO_PICKUP"].includes(o.statusV2))
        return fail("Nota hanya bisa dikirim saat pengerjaan.");
      const actual = Math.round(num(body.actualPrice ?? body.actualReceiptPrice) || 0);
      if (actual < 0) return fail("Harga asli tidak valid.");
      o.actualPrice = actual;
      o.actualReceiptPrice = actual;
      o.reimburseAmount = actual;
      const photo = String(body.notaPhoto || body.receiptPhotoUri || "");
      if (photo) {
        if (photo.length > 900000) return fail("Foto nota terlalu besar, coba foto lebih kecil.");
        o.notaPhoto = photo;
        o.receiptPhotoUri = photo;
      }
      stopQueueTimer(o);
      const delta = actual - o.estimatedItemPrice;
      o.receiptDeltaStatus = delta === 0 ? "APPROVED" : "PENDING_APPROVAL";
      o.notaConfirmed = delta === 0;
      setStatusV2(o, delta === 0 ? "TO_DROPOFF" : "RECEIPT_REVIEW");
      await saveOrder(o);
      await fcmLib.notifyStatus(o, o.statusV2, me.id).catch(() => {});
      return ok({ order: orderOut(o, me) });
    }

    if (action === "confirmNota") {
      if (me.role !== "customer") return fail("Hanya customer.");
      const o = await getJSON(O(clean(body.orderId, 40)));
      if (!o || o.customerId !== me.id) return fail("Order tidak ditemukan.", 404);
      normalizeOrder(o);
      o.notaConfirmed = true;
      o.receiptDeltaStatus = "APPROVED";
      if (o.statusV2 === "RECEIPT_REVIEW") setStatusV2(o, "TO_DROPOFF");
      await saveOrder(o);
      await fcmLib.notifyStatus(o, "TO_DROPOFF", me.id).catch(() => {});
      return ok({ order: orderOut(o, me) });
    }

    if (action === "rejectNota") {
      if (me.role !== "customer") return fail("Hanya customer.");
      const o = await getJSON(O(clean(body.orderId, 40)));
      if (!o || o.customerId !== me.id) return fail("Order tidak ditemukan.", 404);
      normalizeOrder(o);
      o.notaConfirmed = false;
      o.receiptDeltaStatus = "REJECTED";
      if (o.statusV2 === "RECEIPT_REVIEW") setStatusV2(o, "BUYING");
      await saveOrder(o);
      await fcmLib.notifyStatus(o, "BUYING", me.id).catch(() => {});
      return ok({ order: orderOut(o, me) });
    }

    if (action === "rateOrder") {
      if (me.role !== "customer") return fail("Hanya customer.");
      const o = await getJSON(O(clean(body.orderId, 40)));
      if (!o || o.customerId !== me.id) return fail("Order tidak ditemukan.", 404);
      const rating = Math.min(5, Math.max(1, Math.round(num(body.rating) || 5)));
      o.rating = rating; o.review = clean(body.review, 300);
      await saveOrder(o);
      if (o.driverId) {
        const d = await getJSON(U(o.driverId));
        if (d) {
          const total = (d.ratingAvg || 0) * (d.ratingCount || 0) + rating;
          d.ratingCount = (d.ratingCount || 0) + 1;
          d.ratingAvg = Math.round((total / d.ratingCount) * 10) / 10;
          await setJSON(U(d.id), d);
        }
      }
      return ok({ order: orderOut(o, me) });
    }

    if (action === "listChat") {
      const o = await getJSON(O(clean(body.orderId, 40)));
      if (!o || (o.customerId !== me.id && o.driverId !== me.id)) return fail("Order tidak ditemukan.", 404);
      const msgs = (await getJSON(C(o.id))) || [];
      const otherId = me.id === o.customerId ? o.driverId : o.customerId;
      const other = otherId ? await getJSON(U(otherId)).catch(() => null) : null;
      return ok({ messages: msgs, order: orderOut(o, me),
        otherName: other ? other.name : "", otherPhoto: other ? (other.photo || "") : "" });
    }

    if (action === "sendChat") {
      const o = await getJSON(O(clean(body.orderId, 40)));
      if (!o || (o.customerId !== me.id && o.driverId !== me.id)) return fail("Order tidak ditemukan.", 404);
      try {
        const { message, messages } = await chatLib.appendChatMessage(o, me, body);
        await fcmLib.notifyChat(o, me, message).catch(() => {});
        return ok({ message, messages });
      } catch (e) { return fail(e.message || "Pesan gagal dikirim.", e.code || 400); }
    }

    // v2.1: snapshot ringan untuk notifikasi lokal (bukan FCM).
    if (action === "pollNotifications") {
      const orders = await loadOrders();
      return ok(await chatLib.pollSnapshot(me, orders));
    }

    // ===== v2.3: riwayat notifikasi, foto profil, panggilan suara =====
    if (action === "listNotifications") {
      return ok(await v23Lib.listNotifications(me));
    }
    if (action === "markNotificationRead") {
      return ok(await v23Lib.markNotificationRead(me, clean(body.notifId, 40), !!body.all));
    }
    if (action === "updateProfilePhoto") {
      try {
        const updated = await v23Lib.updateProfilePhoto(me, body.image || "");
        return ok({ user: meOut(updated) });
      } catch (e) { return fail(e.message, e.code || 400); }
    }
    if (action.startsWith("call")) {
      try {
        if (action === "callStart") return ok(await v23Lib.startCall(me, body));
        if (action === "callAnswer") return ok(await v23Lib.answerCall(me, body));
        if (action === "callIce") return ok(await v23Lib.addIce(me, body));
        if (action === "callEnd") return ok(await v23Lib.endCall(me, body));
        if (action === "callGet") return ok(await v23Lib.getCall(me, body));
        if (action === "callIncoming") return ok(await v23Lib.incomingCall(me));
        return fail("Aksi panggilan tidak dikenal.");
      } catch (e) { return fail(e.message, e.code || 400); }
    }

    if (action === "codCollect" || action === "codCreateSettlement" || action === "codSummary") {
      try {
        if (me.role !== "driver") return fail("Hanya driver.");
        if (action === "codCollect") {
          const rec = await codLib.collectCodWithGuard(
            clean(body.orderId, 40), me.id, body.cashReceived,
            body.proofMeta || {}, clean(body.idempotencyKey, 120));
          return ok({ cod: rec });
        }
        if (action === "codCreateSettlement") {
          const batch = await codLib.createCodSettlementBatch(
            me.id, body.orderIds, body.paidAmount, body.proofUrl, me);
          return ok({ settlement: batch });
        }
        return ok({ summary: await codLib.codSummary(me.id) });
      } catch (e) { return codFail(e); }
    }

    if (action === "myLedger" || action === "requestPayout") {
      return adminLib.driverPayoutActions(me, body, ok, fail);
    }

    if (action === "earnings") {
      if (me.role !== "driver") return fail("Hanya driver.");
      const orders = (await loadOrders()).filter((o) => o.driverId === me.id && o.statusV2 === "COMPLETED");
      const startOfDay = new Date(now() + 7 * 3600 * 1000); startOfDay.setUTCHours(0, 0, 0, 0);
      const dayStart = startOfDay.getTime() - 7 * 3600 * 1000;
      const today = orders.filter((o) => o.updated >= dayStart);
      const sum = (list, f) => list.reduce((a, o) => a + f(o), 0);
      const svc = (o) => o.serviceFee || 0;
      const que = (o) => o.queueFee || 0;
      const rei = (o) => o.actualReceiptPrice ?? o.actualPrice ?? 0;
      return ok({
        todayServiceFee: sum(today, svc), todayQueueFee: sum(today, que),
        todayReimburse: sum(today, rei),
        todayFee: sum(today, (o) => svc(o) + que(o)),
        todayCount: today.length,
        totalServiceFee: sum(orders, svc), totalQueueFee: sum(orders, que),
        totalFee: sum(orders, (o) => svc(o) + que(o)),
        totalReimburse: sum(orders, rei),
        totalReceived: sum(orders, (o) => svc(o) + que(o) + rei(o)),
        totalCount: orders.length,
        orders: orders.map((o) => orderOut(o, me, true)),
      });
    }

    return fail("Aksi tidak dikenal.");
  } catch (e) {
    return fail("Server bermasalah: " + (e && e.message ? e.message : "tidak diketahui"), 500);
  }
};
