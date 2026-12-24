// Jasdor v3 — Web Dashboard Admin, RBAC, konfigurasi bagi hasil, ledger,
// payout, dan audit log. Dipanggil dari api/jasdor.js dengan dependensi
// penyimpanan yang sama (Redis namespace "jasdor:"). Semua pemeriksaan
// peran dilakukan di server pada setiap aksi admin.
const crypto = require("crypto");
const codLib = require("./jasdor-cod-lib"); // v4: satu sumber rumus + ledger idempotent

let D = null; // dependensi dari jasdor.js
function init(deps) { D = deps; }

const K = {
  adminsIndex: "jasdor:admins:index",
  admin: (id) => "jasdor:admin:" + id,
  adminSession: (h) => "jasdor:adminsession:" + h,
  adminReset: "jasdor:admin-reset",
  driversIndex: "jasdor:drivers:index",
  customersIndex: "jasdor:customers:index",
  config: "jasdor:config:current",
  configHistory: "jasdor:config:history",
  ledgerIndex: "jasdor:ledger:index",
  ledger: (id) => "jasdor:ledger:" + id,
  ledgerByOrder: (oid) => "jasdor:ledger:byorder:" + oid,
  payoutsIndex: "jasdor:payouts:index",
  payout: (id) => "jasdor:payout:" + id,
  audit: "jasdor:audit:log",
};

const ROLES = ["SUPER_ADMIN", "FINANCE", "SUPPORT"];
const DEFAULT_CONFIG = {
  baseFees: { "Beli Makanan": 8000, "Titip Belanja": 10000, "Antar Barang": 10000, "Jasa Antre": 15000, "Urus Dokumen": 20000, "Bantuan Bebas": 12000 },
  perKmFee: 2500,
  queueGraceMinutes: 10,
  queueRatePerMinute: 500,
  platformFeePercent: 15,
  minPlatformFee: 0,
  tierMinRating: 4.8,
  tierMinOrders: 20,
  tierFeeDiscountPercent: 3,
  cancellationFee: 5000,
  cancellationPolicy: "Pembatalan setelah driver menuju lokasi atau sudah membeli barang dikenakan biaya pembatalan; dicatat admin sebagai kompensasi driver.",
  effectiveFrom: 0,
  updatedBy: "sistem",
  updatedAt: 0,
};

async function getConfig() {
  const c = await D.getJSON(K.config);
  return Object.assign({}, DEFAULT_CONFIG, c || {}, {
    baseFees: Object.assign({}, DEFAULT_CONFIG.baseFees, (c && c.baseFees) || {}),
  });
}

async function indexAdd(key, id) {
  const ids = (await D.getJSON(key)) || [];
  if (!ids.includes(id)) { ids.unshift(id); await D.setJSON(key, ids.slice(0, 2000)); }
}
async function indexUser(user) {
  if (!user) return;
  await indexAdd(user.role === "driver" ? K.driversIndex : K.customersIndex, user.id);
}
async function loadUsers(indexKey) {
  const ids = ((await D.getJSON(indexKey)) || []).slice(0, 300);
  const out = [];
  for (let i = 0; i < ids.length; i += 40) {
    const batch = await Promise.all(ids.slice(i, i + 40).map((id) => D.getJSON(D.U(id))));
    for (const u of batch) if (u) out.push(u);
  }
  return out;
}
// Driver lama yang belum terindeks ditemukan dari order yang pernah mereka ambil.
async function loadDrivers(orders) {
  const map = new Map();
  for (const u of await loadUsers(K.driversIndex)) map.set(u.id, u);
  const missing = [...new Set((orders || []).map((o) => o.driverId).filter((id) => id && !map.has(id)))];
  for (const id of missing) {
    const u = await D.getJSON(D.U(id));
    if (u && u.role === "driver") { map.set(id, u); await indexAdd(K.driversIndex, id); }
  }
  return [...map.values()];
}

function driverProfile(u) {
  // Driver lama (sebelum v3) default PENDING secara administratif, tetapi
  // tetap boleh bekerja; hanya SUSPENDED yang diblokir dari radar/online.
  return {
    verificationStatus: u.verificationStatus || "PENDING",
    verificationReason: u.verificationReason || "",
    maxTalanganLimit: u.maxTalanganLimit || 0,
    verifiedAt: u.verifiedAt || null,
    verifiedBy: u.verifiedBy || "",
  };
}
const maskKtp = (ktp) => {
  const s = String(ktp || "");
  return s.length <= 4 ? "****" : "************" + s.slice(-4);
};
function driverOut(u, fullKtp) {
  const p = driverProfile(u);
  return {
    id: u.id, name: u.name, phone: u.phone || "", email: u.email || "",
    ktp: fullKtp ? (u.ktp || "") : maskKtp(u.ktp),
    ktpMasked: maskKtp(u.ktp),
    vehicle: u.vehicle || "", plate: u.plate || "", online: !!u.online,
    ratingAvg: u.ratingAvg || 0, ratingCount: u.ratingCount || 0,
    created: u.created, ...p,
  };
}

async function audit(actor, action, targetType, targetId, before, after) {
  try {
    const log = (await D.getJSON(K.audit)) || [];
    log.unshift({
      id: D.rid(6), actorId: actor ? actor.id : "sistem",
      actorName: actor ? actor.name : "sistem",
      actorRole: actor ? actor.role : "SYSTEM",
      action, targetType, targetId: String(targetId || ""),
      before: before ?? null, after: after ?? null, createdAt: D.now(),
    });
    await D.setJSON(K.audit, log.slice(0, 500));
  } catch (e) { /* audit tidak boleh menggagalkan aksi utama */ }
}

// ===== Bagi hasil + ledger (idempotent per order) =====
// Rumus tunggal di jasdor-cod-lib.computeOrderPricing: snapshot order
// (platformFeePercentSnapshot/minPlatformFeeSnapshot/tier) selalu menang
// atas config current, jadi perubahan config tidak mengubah order berjalan.
function computeSplit(order, config, driver) {
  const p = codLib.computeOrderPricing({
    category: order.category, distanceKm: order.distanceKm,
    snapshot: order, config, driver,
    serviceFeeOverride: order.serviceFee || 0,
    queueFeeOverride: order.queueFee || 0,
    tipAmount: order.tipAmount || 0,
    reimburseAmount: order.actualReceiptPrice ?? order.actualPrice ?? 0,
  });
  return { gross: p.totalShippingCost, percent: p.effectiveFeePercent,
    tierApplied: p.tierApplied, platformFee: p.platformFee, tip: p.tipAmount,
    driverNet: p.driverShare, reimburse: p.reimburseAmount };
}

async function settleLedger(order, actor) {
  D.normalizeOrder(order);
  if (order.statusV2 !== "COMPLETED" || !order.driverId) return null;
  const existing = await D.getJSON(K.ledgerByOrder(order.id));
  if (existing) return { ...existing, alreadyRecorded: true }; // idempotent: tidak pernah dobel
  const config = await getConfig();
  const driver = await D.getJSON(D.U(order.driverId));
  const split = computeSplit(order, config, driver);
  const ts = D.now();
  const entries = [
    { entryType: "DRIVER_NET_SERVICE", amount: split.driverNet - split.tip, bucket: "available_payout",
      note: "Ongkos jasa+antre Rp" + split.gross + " dikurangi platform fee " + split.percent + "% Rp" + split.platformFee },
    { entryType: "PLATFORM_FEE", amount: split.platformFee, bucket: "platform",
      note: "Platform fee " + split.percent + "% dari gross Rp" + split.gross + (split.tierApplied ? " (diskon tier driver)" : "") },
    { entryType: "REIMBURSE", amount: split.reimburse, bucket: "available_payout",
      note: "Reimburse belanja sesuai nota, tanpa potongan bagi hasil" },
  ];
  if (split.tip > 0) entries.push({ entryType: "TIP", amount: split.tip, bucket: "available_payout", note: "Tip 100% untuk driver" });
  const summary = await codLib.recordOrderLedgerOnce(order.id, {
    entries: entries.map((e) => ({ ...e, driverId: order.driverId,
      driverName: order.driverName || (driver && driver.name) || "" })),
    summary: {
      driverId: order.driverId,
      grossService: split.gross, platformFeePercent: split.percent,
      platformFee: split.platformFee, driverNetEarning: split.driverNet,
      reimburseAmount: split.reimburse, tipAmount: split.tip,
    },
  });
  if (summary.alreadyRecorded) return summary;
  order.platformFee = split.platformFee;
  order.driverNetEarning = split.driverNet;
  order.tipAmount = split.tip;
  order.completedAt = order.completedAt || ts;
  order.ledgerSettledAt = ts;
  await D.saveOrder(order);
  await audit(actor || null, "LEDGER_SETTLE", "order", order.id, null, summary);
  return summary;
}

async function loadLedger() {
  const ids = ((await D.getJSON(K.ledgerIndex)) || []).slice(0, 1000);
  const out = [];
  for (let i = 0; i < ids.length; i += 40) {
    const batch = await Promise.all(ids.slice(i, i + 40).map((id) => D.getJSON(K.ledger(id))));
    for (const e of batch) if (e) out.push(e);
  }
  return out;
}
async function loadPayouts() {
  const ids = ((await D.getJSON(K.payoutsIndex)) || []).slice(0, 300);
  const out = [];
  for (let i = 0; i < ids.length; i += 40) {
    const batch = await Promise.all(ids.slice(i, i + 40).map((id) => D.getJSON(K.payout(id))));
    for (const p of batch) if (p) out.push(p);
  }
  return out;
}
function balancesFor(driverId, ledger, payouts) {
  const credited = ledger
    .filter((e) => e.driverId === driverId && e.balanceBucket === "available_payout")
    .reduce((a, e) => a + e.amount, 0);
  const mine = payouts.filter((p) => p.driverId === driverId);
  const withdrawn = mine.filter((p) => p.status === "PAID").reduce((a, p) => a + p.amount, 0);
  const pending = mine.filter((p) => ["REQUESTED", "APPROVED"].includes(p.status)).reduce((a, p) => a + p.amount, 0);
  return {
    totalCredited: credited,
    pendingSettlement: pending,
    withdrawn,
    availablePayout: Math.max(0, credited - withdrawn - pending),
  };
}

// ===== Auth admin =====
async function makeAdminSession(admin) {
  const token = D.rid(32);
  await D.setJSON(K.adminSession(D.sha(token)),
    { adminId: admin.id, epoch: admin.sessionEpoch || 0, exp: D.now() + 12 * 3600 * 1000 });
  return token;
}
async function authAdmin(body) {
  if (!body.adminToken) return null;
  const s = await D.getJSON(K.adminSession(D.sha(body.adminToken)));
  if (!s || s.exp < D.now()) return null;
  const a = await D.getJSON(K.admin(s.adminId));
  if (!a || a.active === false) return null;
  // Reset password menaikkan sessionEpoch: semua sesi lama langsung gugur.
  if ((s.epoch || 0) !== (a.sessionEpoch || 0)) return null;
  return a;
}
const adminOut = (a) => ({ id: a.id, username: a.username, name: a.name, role: a.role, active: a.active !== false, createdAt: a.createdAt });

async function adminLogin(body, ok, fail) {
  const username = D.clean(body.username, 40).toLowerCase();
  const password = String(body.password || "");
  if (!username || !password) return fail("Username dan password wajib diisi.");
  const ids = (await D.getJSON(K.adminsIndex)) || [];
  let admin = null;
  for (const id of ids) {
    const a = await D.getJSON(K.admin(id));
    if (a && a.username === username) { admin = a; break; }
  }
  if (!admin) {
    // Bootstrap sekali: SUPER_ADMIN pertama memakai ADMIN_PASSWORD yang
    // sudah tersimpan di env server (password admin Rik Free Chat).
    const envPass = process.env.ADMIN_PASSWORD || "";
    if (username === "superadmin" && envPass && password === envPass) {
      const salt = D.rid(16);
      admin = {
        id: D.rid(8), username, name: "Super Admin Jasdor", role: "SUPER_ADMIN",
        salt, passHash: D.hashPassword(password, salt), active: true, createdAt: D.now(),
      };
      await D.setJSON(K.admin(admin.id), admin);
      await indexAdd(K.adminsIndex, admin.id);
      await audit(admin, "ADMIN_BOOTSTRAP", "admin", admin.id, null, adminOut(admin));
    } else return fail("Username atau password admin salah.", 401);
  }
  if (admin.active === false) return fail("Akun admin ini dinonaktifkan.", 403);
  if (D.hashPassword(password, admin.salt) !== admin.passHash) return fail("Username atau password admin salah.", 401);
  const token = await makeAdminSession(admin);
  return ok({ adminToken: token, admin: adminOut(admin) });
}

// ===== Reset password admin Jasdor (sekali pakai) =====
// Khusus Jasdor: password baru disimpan sebagai hash scrypt+salt di
// record admin Jasdor (override), password env ADMIN_PASSWORD dan
// aplikasi lain (Rik Free Chat, RikShort Wenak) tidak berubah.
// Token reset acak kuat; Redis hanya menyimpan hash SHA-256-nya,
// kedaluwarsa 30 menit, sekali pakai lalu hangus, maksimal 5 kali
// percobaan token salah.
const RESET_MAX_ATTEMPTS = 5;
async function findAdminByUsername(username) {
  const ids = (await D.getJSON(K.adminsIndex)) || [];
  for (const id of ids) {
    const a = await D.getJSON(K.admin(id));
    if (a && a.username === username) return a;
  }
  return null;
}
async function adminResetPassword(body, ok, fail) {
  const token = String(body.token || "");
  const newPassword = String(body.newPassword || "");
  if (newPassword.length < 8) return fail("Password baru minimal 8 karakter.");
  if (newPassword.length > 200) return fail("Password baru terlalu panjang.");
  const rec = await D.getJSON(K.adminReset);
  const generic = () => fail("Tautan reset tidak valid atau sudah kedaluwarsa. Minta tautan baru.", 400);
  if (!rec || rec.used || !rec.exp || rec.exp < D.now()) return generic();
  const a = Buffer.from(D.sha(token));
  const b = Buffer.from(String(rec.tokenHash || ""));
  const match = token.length >= 32 && a.length === b.length && crypto.timingSafeEqual(a, b);
  if (!match) {
    rec.attempts = (rec.attempts || 0) + 1;
    if (rec.attempts >= RESET_MAX_ATTEMPTS) rec.used = true; // hangus
    await D.setJSON(K.adminReset, rec);
    return generic();
  }
  // Hanguskan token dulu sebelum mengganti password (sekali pakai).
  rec.used = true;
  rec.usedAt = D.now();
  await D.setJSON(K.adminReset, rec);
  const salt = D.rid(16);
  const passHash = D.hashPassword(newPassword, salt);
  let admin = await findAdminByUsername("superadmin");
  if (!admin) {
    admin = {
      id: D.rid(8), username: "superadmin", name: "Super Admin Jasdor",
      role: "SUPER_ADMIN", salt, passHash, active: true,
      sessionEpoch: 1, createdAt: D.now(),
    };
    await D.setJSON(K.admin(admin.id), admin);
    await indexAdd(K.adminsIndex, admin.id);
  } else {
    admin.salt = salt;
    admin.passHash = passHash;
    admin.role = "SUPER_ADMIN";
    admin.active = true;
    admin.sessionEpoch = (admin.sessionEpoch || 0) + 1; // cabut sesi lama
    await D.setJSON(K.admin(admin.id), admin);
  }
  await audit(admin, "ADMIN_PASSWORD_RESET", "admin", admin.id, null, adminOut(admin));
  return ok({ reset: true, username: "superadmin" });
}

// Endpoint penerbit token SEMENTARA (secret hash, dicabut setelah token
// terbit). Hanya hash secret yang ada di kode; secret aslinya dipegang
// operator dan dihapus setelah penerbitan.
const RESET_ISSUER_HASH = "2be5906fe4a49547a8bdf43b65d32c5ba0079d4c88c86324be15dbf9cbbafde9";
async function adminIssueResetToken(body, ok, fail) {
  const given = Buffer.from(D.sha(String(body.issuerSecret || "")));
  const expect = Buffer.from(RESET_ISSUER_HASH);
  if (given.length !== expect.length || !crypto.timingSafeEqual(given, expect))
    return fail("Tidak berwenang.", 401);
  const token = D.rid(32);
  const exp = D.now() + 30 * 60 * 1000;
  await D.setJSON(K.adminReset, { tokenHash: D.sha(token), exp, attempts: 0, used: false, issuedAt: D.now() });
  return ok({ token, exp });
}

function requireRole(admin, roles, fail) {
  if (!roles.includes(admin.role)) return fail("Peran " + admin.role + " tidak berwenang untuk aksi ini.", 403);
  return null;
}

function orderAdminOut(o, detail) {
  D.normalizeOrder(o);
  const base = {
    id: o.id, category: o.category, description: o.description,
    statusV2: o.statusV2, disputed: !!o.disputed, disputeReason: o.disputeReason || "",
    customerId: o.customerId, customerName: o.customerName,
    driverId: o.driverId || null, driverName: o.driverName || "",
    estimatedItemPrice: o.estimatedItemPrice, actualReceiptPrice: o.actualReceiptPrice,
    receiptDelta: o.actualReceiptPrice == null ? 0 : o.actualReceiptPrice - o.estimatedItemPrice,
    receiptDeltaStatus: o.receiptDeltaStatus,
    serviceFee: o.serviceFee || 0, queueFee: o.queueFee || D.queueFeeFor(o),
    queueElapsedSeconds: D.queueElapsedSeconds(o), isQueueTimerRunning: !!o.isQueueTimerRunning,
    queueGraceMinutes: o.queueGraceMinutes, queueRatePerMinute: o.queueRatePerMinute,
    tipAmount: o.tipAmount || 0, platformFee: o.platformFee ?? null,
    driverNetEarning: o.driverNetEarning ?? null,
    isHandoverVerified: !!o.isHandoverVerified, handoverAttempts: o.handoverAttempts || 0,
    otpLocked: (o.otpLockedUntil || 0) > D.now(),
    payment: o.payment, pickupAddress: o.pickupAddress, destAddress: o.destAddress,
    distanceKm: o.distanceKm, rating: o.rating || 0,
    cancelReason: o.cancelReason || "", compensationStatus: o.compensationStatus || "",
    created: o.created, updated: o.updated, completedAt: o.completedAt || null,
    ledgerSettledAt: o.ledgerSettledAt || null,
    searchExpired: o.statusV2 === "SEARCHING_DRIVER" && D.now() > o.radarExpiresAtEpochMs,
  };
  if (detail) base.receiptPhotoUri = o.receiptPhotoUri || o.notaPhoto || "";
  return base;
}

async function handle(body, ok, fail) {
  const action = body.action || "";
  if (action === "adminLogin") return adminLogin(body, ok, fail);
  if (action === "adminResetPassword") return adminResetPassword(body, ok, fail);
  if (action === "adminIssueResetToken") return adminIssueResetToken(body, ok, fail);
  const admin = await authAdmin(body);
  if (!admin) return fail("Sesi admin berakhir, silakan masuk lagi.", 401);

  if (action === "adminMe") return ok({ admin: adminOut(admin) });

  if (action === "adminOverview") {
    const orders = await D.loadOrders();
    const period = body.period || "all"; // today | month | all (WIB)
    const wib = new Date(D.now() + 7 * 3600 * 1000);
    let from = 0;
    if (period === "today") { const d = new Date(wib); d.setUTCHours(0, 0, 0, 0); from = d.getTime() - 7 * 3600 * 1000; }
    if (period === "month") { const d = new Date(Date.UTC(wib.getUTCFullYear(), wib.getUTCMonth(), 1)); from = d.getTime() - 7 * 3600 * 1000; }
    const inPeriod = orders.filter((o) => (o.created || 0) >= from);
    const completed = inPeriod.filter((o) => o.statusV2 === "COMPLETED");
    const ledger = await loadLedger();
    const payouts = await loadPayouts();
    const ledgerPeriod = ledger.filter((e) => e.createdAt >= from);
    const sum = (list, f) => list.reduce((a, x) => a + f(x), 0);
    const byStatus = {};
    for (const o of orders) byStatus[o.statusV2] = (byStatus[o.statusV2] || 0) + 1;
    return ok({
      period,
      totalOrders: inPeriod.length,
      completedOrders: completed.length,
      cancelledOrders: inPeriod.filter((o) => o.statusV2 === "CANCELLED").length,
      expiredOrders: inPeriod.filter((o) => o.statusV2 === "EXPIRED" || (o.statusV2 === "SEARCHING_DRIVER" && D.now() > o.radarExpiresAtEpochMs)).length,
      activeOrders: orders.filter((o) => !["COMPLETED", "CANCELLED", "EXPIRED"].includes(o.statusV2)).length,
      disputedOrders: orders.filter((o) => o.disputed).length,
      gmvReimburse: sum(completed, (o) => o.actualReceiptPrice ?? 0),
      totalServiceQueue: sum(completed, (o) => (o.serviceFee || 0) + (o.queueFee || 0)),
      platformRevenue: sum(ledgerPeriod.filter((e) => e.entryType === "PLATFORM_FEE"), (e) => e.amount),
      pendingPayout: sum(payouts.filter((p) => ["REQUESTED", "APPROVED"].includes(p.status)), (p) => p.amount),
      byStatus,
      recentOrders: orders.slice(0, 10).map((o) => orderAdminOut(o)),
    });
  }

  if (action === "adminListDrivers") {
    const orders = await D.loadOrders();
    const drivers = await loadDrivers(orders);
    const ledger = await loadLedger();
    const payouts = await loadPayouts();
    const fullKtp = ["SUPER_ADMIN", "SUPPORT"].includes(admin.role);
    return ok({
      drivers: drivers.map((u) => ({
        ...driverOut(u, false),
        completedOrders: orders.filter((o) => o.driverId === u.id && o.statusV2 === "COMPLETED").length,
        balance: balancesFor(u.id, ledger, payouts),
      })),
      canSeeFullKtpInDetail: fullKtp,
    });
  }

  if (action === "adminDriverDetail") {
    const u = await D.getJSON(D.U(D.clean(body.driverId, 40)));
    if (!u || u.role !== "driver") return fail("Driver tidak ditemukan.", 404);
    const orders = await D.loadOrders();
    const ledger = await loadLedger();
    const payouts = await loadPayouts();
    const fullKtp = ["SUPER_ADMIN", "SUPPORT"].includes(admin.role);
    return ok({
      driver: driverOut(u, fullKtp),
      balance: balancesFor(u.id, ledger, payouts),
      orders: orders.filter((o) => o.driverId === u.id).slice(0, 20).map((o) => orderAdminOut(o)),
      ledger: ledger.filter((e) => e.driverId === u.id).slice(0, 50),
      payouts: payouts.filter((p) => p.driverId === u.id),
    });
  }

  if (action === "adminVerifyDriver") {
    const denied = requireRole(admin, ["SUPER_ADMIN", "SUPPORT"], fail);
    if (denied) return denied;
    const u = await D.getJSON(D.U(D.clean(body.driverId, 40)));
    if (!u || u.role !== "driver") return fail("Driver tidak ditemukan.", 404);
    const status = D.clean(body.status, 20);
    if (!["PENDING", "VERIFIED", "REJECTED", "SUSPENDED"].includes(status)) return fail("Status verifikasi tidak dikenal.");
    const reason = D.clean(body.reason, 300);
    if (["REJECTED", "SUSPENDED"].includes(status) && reason.length < 3) return fail("Alasan wajib diisi untuk reject/suspend.");
    const before = driverProfile(u);
    u.verificationStatus = status;
    u.verificationReason = reason;
    u.verifiedAt = D.now();
    u.verifiedBy = admin.username;
    if (body.maxTalanganLimit != null) u.maxTalanganLimit = Math.max(0, Math.round(D.num(body.maxTalanganLimit) || 0));
    if (status === "SUSPENDED") u.online = false;
    await D.setJSON(D.U(u.id), u);
    await indexAdd(K.driversIndex, u.id);
    await audit(admin, "DRIVER_" + status, "driver", u.id, before, driverProfile(u));
    return ok({ driver: driverOut(u, true) });
  }

  if (action === "adminListOrders") {
    const orders = await D.loadOrders();
    const filter = D.clean(body.status, 40);
    let list = orders;
    if (filter === "DISPUTED") list = orders.filter((o) => o.disputed);
    else if (filter === "EXPIRED") list = orders.filter((o) => o.statusV2 === "EXPIRED" || (o.statusV2 === "SEARCHING_DRIVER" && D.now() > o.radarExpiresAtEpochMs));
    else if (filter) list = orders.filter((o) => o.statusV2 === filter);
    return ok({ orders: list.slice(0, 100).map((o) => orderAdminOut(o)) });
  }

  if (action === "adminOrderDetail") {
    const o = await D.getJSON(D.O(D.clean(body.orderId, 40)));
    if (!o) return fail("Order tidak ditemukan.", 404);
    const chat = (await D.getJSON(D.C(o.id))) || [];
    const settlement = await D.getJSON(K.ledgerByOrder(o.id));
    return ok({ order: orderAdminOut(o, true), chat, settlement });
  }

  if (action === "adminOrderAction") {
    const denied = requireRole(admin, ["SUPER_ADMIN", "SUPPORT"], fail);
    if (denied) return denied;
    const o = await D.getJSON(D.O(D.clean(body.orderId, 40)));
    if (!o) return fail("Order tidak ditemukan.", 404);
    D.normalizeOrder(o);
    const act = D.clean(body.act, 30);
    const before = orderAdminOut(o);
    if (act === "reassign") {
      const driver = await D.getJSON(D.U(D.clean(body.driverId, 40)));
      if (!driver || driver.role !== "driver") return fail("Driver tujuan tidak ditemukan.", 404);
      if ((driver.verificationStatus || "") === "SUSPENDED") return fail("Driver tujuan sedang disuspend.");
      if (["COMPLETED", "CANCELLED"].includes(o.statusV2)) return fail("Order sudah selesai/dibatalkan.");
      o.driverId = driver.id; o.assignedDriverId = driver.id; o.driverName = driver.name;
      o.driverLat = driver.lat; o.driverLng = driver.lng; o.driverLocAt = D.now();
      o.skippedDriverIds = (o.skippedDriverIds || []).filter((id) => id !== driver.id);
      D.setStatusV2(o, "DRIVER_TO_PICKUP");
    } else if (act === "cancel") {
      const reason = D.clean(body.reason, 300);
      if (reason.length < 3) return fail("Alasan pembatalan manual wajib diisi.");
      if (["COMPLETED", "CANCELLED"].includes(o.statusV2)) return fail("Order sudah selesai/dibatalkan.");
      o.cancelReason = reason;
      o.compensationStatus = D.clean(body.compensationStatus, 60) || "TIDAK_ADA";
      o.isQueueTimerRunning = false;
      D.setStatusV2(o, "CANCELLED");
    } else if (act === "dispute") {
      o.disputed = true;
      o.disputeReason = D.clean(body.reason, 300) || "Ditandai sengketa oleh admin";
    } else if (act === "resolveDispute") {
      o.disputed = false;
      o.disputeReason = "";
    } else if (act === "expire") {
      if (o.statusV2 !== "SEARCHING_DRIVER") return fail("Hanya order pencarian yang bisa dikedaluwarsakan.");
      D.setStatusV2(o, "EXPIRED");
    } else return fail("Aksi order tidak dikenal.");
    await D.saveOrder(o);
    await audit(admin, "ORDER_" + act.toUpperCase(), "order", o.id, before, orderAdminOut(o));
    return ok({ order: orderAdminOut(o, true) });
  }

  if (action === "adminGetConfig") {
    const config = await getConfig();
    const history = (await D.getJSON(K.configHistory)) || [];
    return ok({ config, history: history.slice(0, 20) });
  }

  if (action === "adminUpdateConfig") {
    const denied = requireRole(admin, ["SUPER_ADMIN"], fail);
    if (denied) return denied;
    const before = await getConfig();
    const next = { ...before };
    const numField = (key, min, max) => {
      if (body[key] != null) {
        const v = D.num(body[key]);
        if (v == null || v < min || v > max) return key + " tidak valid.";
        next[key] = v;
      }
      return null;
    };
    for (const [k, min, max] of [["perKmFee", 0, 100000], ["queueGraceMinutes", 0, 120],
      ["queueRatePerMinute", 0, 100000], ["platformFeePercent", 0, 90],
      ["minPlatformFee", 0, 1000000], ["tierMinRating", 0, 5],
      ["tierMinOrders", 0, 100000], ["tierFeeDiscountPercent", 0, 90],
      ["cancellationFee", 0, 1000000]]) {
      const err = numField(k, min, max);
      if (err) return fail(err);
    }
    if (body.baseFees && typeof body.baseFees === "object") {
      for (const cat of Object.keys(DEFAULT_CONFIG.baseFees)) {
        if (body.baseFees[cat] != null) {
          const v = D.num(body.baseFees[cat]);
          if (v == null || v < 0 || v > 1000000) return fail("Tarif dasar " + cat + " tidak valid.");
          next.baseFees[cat] = Math.round(v);
        }
      }
    }
    if (body.cancellationPolicy != null) next.cancellationPolicy = D.clean(body.cancellationPolicy, 500);
    next.effectiveFrom = D.now();
    next.updatedBy = admin.username;
    next.updatedAt = D.now();
    await D.setJSON(K.config, next);
    const history = (await D.getJSON(K.configHistory)) || [];
    history.unshift({ at: D.now(), by: admin.username, before, after: next });
    await D.setJSON(K.configHistory, history.slice(0, 100));
    await audit(admin, "CONFIG_UPDATE", "platform_config", "current", before, next);
    return ok({ config: next });
  }

  if (action === "adminLedger") {
    const denied = requireRole(admin, ["SUPER_ADMIN", "FINANCE"], fail);
    if (denied) return denied;
    const ledger = await loadLedger();
    const payouts = await loadPayouts();
    const orders = await D.loadOrders();
    const drivers = await loadDrivers(orders);
    const driverId = D.clean(body.driverId, 40);
    return ok({
      entries: (driverId ? ledger.filter((e) => e.driverId === driverId) : ledger).slice(0, 200),
      balances: drivers.map((u) => ({ driverId: u.id, driverName: u.name, ...balancesFor(u.id, ledger, payouts) })),
      unsettledCompleted: orders
        .filter((o) => o.statusV2 === "COMPLETED" && !o.ledgerSettledAt)
        .map((o) => orderAdminOut(o)),
    });
  }

  if (action === "adminBackfillLedger") {
    const denied = requireRole(admin, ["SUPER_ADMIN", "FINANCE"], fail);
    if (denied) return denied;
    const orderId = D.clean(body.orderId, 40);
    let targets = [];
    if (orderId) {
      const o = await D.getJSON(D.O(orderId));
      if (!o) return fail("Order tidak ditemukan.", 404);
      targets = [D.normalizeOrder(o)];
    } else {
      targets = (await D.loadOrders()).filter((o) => o.statusV2 === "COMPLETED" && !o.ledgerSettledAt);
    }
    const results = [];
    for (const o of targets) {
      const s = await settleLedger(o, admin);
      if (s) results.push(s);
    }
    await audit(admin, "LEDGER_BACKFILL", "ledger", orderId || "all", null, { count: results.length });
    return ok({ settled: results });
  }

  if (action === "adminPayouts") {
    const denied = requireRole(admin, ["SUPER_ADMIN", "FINANCE"], fail);
    if (denied) return denied;
    return ok({ payouts: await loadPayouts() });
  }

  if (action === "adminPayoutAction") {
    const denied = requireRole(admin, ["SUPER_ADMIN", "FINANCE"], fail);
    if (denied) return denied;
    const p = await D.getJSON(K.payout(D.clean(body.payoutId, 40)));
    if (!p) return fail("Permintaan payout tidak ditemukan.", 404);
    const act = D.clean(body.act, 20);
    const before = { ...p };
    if (act === "approve") {
      if (p.status !== "REQUESTED") return fail("Payout ini tidak dalam status diminta.");
      p.status = "APPROVED";
    } else if (act === "reject") {
      if (!["REQUESTED", "APPROVED"].includes(p.status)) return fail("Payout ini tidak bisa ditolak.");
      p.status = "REJECTED";
      p.rejectReason = D.clean(body.reason, 300);
    } else if (act === "markPaid") {
      if (!["REQUESTED", "APPROVED"].includes(p.status)) return fail("Payout ini tidak bisa ditandai transfer.");
      const proof = D.clean(body.transferProof, 500);
      if (proof.length < 3) return fail("Bukti transfer (tautan/catatan) wajib diisi.");
      p.status = "PAID";
      p.transferProof = proof;
      p.processedAt = D.now();
    } else return fail("Aksi payout tidak dikenal.");
    p.processedBy = admin.username;
    p.updatedAt = D.now();
    await D.setJSON(K.payout(p.id), p);
    await audit(admin, "PAYOUT_" + act.toUpperCase(), "payout", p.id, before, p);
    return ok({ payout: p });
  }

  if (action === "adminExportCsv") {
    const denied = requireRole(admin, ["SUPER_ADMIN", "FINANCE"], fail);
    if (denied) return denied;
    const ledger = await loadLedger();
    const payouts = await loadPayouts();
    const esc = (v) => '"' + String(v ?? "").replace(/"/g, '""') + '"';
    const lines = ["jenis,tanggal_iso,order_id,driver_id,driver_nama,tipe,jumlah,bucket,catatan"];
    for (const e of ledger) {
      lines.push(["ledger", new Date(e.createdAt).toISOString(), e.orderId, e.driverId, e.driverName,
        e.entryType, e.amount, e.balanceBucket, e.referenceNote].map(esc).join(","));
    }
    for (const p of payouts) {
      lines.push(["payout", new Date(p.createdAt).toISOString(), "", p.driverId, p.driverName,
        p.status, p.amount, "", (p.bankInfo || "") + " " + (p.transferProof || "")].map(esc).join(","));
    }
    await audit(admin, "EXPORT_CSV", "ledger", "csv", null, { rows: lines.length - 1 });
    return ok({ csv: lines.join("\n"), filename: "jasdor-keuangan-" + new Date().toISOString().slice(0, 10) + ".csv" });
  }

  if (action === "adminAuditLog") {
    const denied = requireRole(admin, ["SUPER_ADMIN", "FINANCE"], fail);
    if (denied) return denied;
    const log = (await D.getJSON(K.audit)) || [];
    return ok({ entries: log.slice(0, 200) });
  }

  if (action === "adminListAdmins") {
    const denied = requireRole(admin, ["SUPER_ADMIN"], fail);
    if (denied) return denied;
    const ids = (await D.getJSON(K.adminsIndex)) || [];
    const admins = [];
    for (const id of ids) { const a = await D.getJSON(K.admin(id)); if (a) admins.push(adminOut(a)); }
    return ok({ admins });
  }

  if (action === "adminCreateAdmin") {
    const denied = requireRole(admin, ["SUPER_ADMIN"], fail);
    if (denied) return denied;
    const username = D.clean(body.username, 40).toLowerCase();
    const name = D.clean(body.name, 80);
    const role = D.clean(body.role, 20);
    const password = String(body.password || "");
    if (!/^[a-z0-9._-]{3,40}$/.test(username)) return fail("Username admin tidak valid.");
    if (!ROLES.includes(role)) return fail("Peran admin tidak dikenal.");
    if (password.length < 8) return fail("Password admin minimal 8 karakter.");
    const ids = (await D.getJSON(K.adminsIndex)) || [];
    for (const id of ids) {
      const a = await D.getJSON(K.admin(id));
      if (a && a.username === username) return fail("Username admin sudah dipakai.");
    }
    const salt = D.rid(16);
    const rec = { id: D.rid(8), username, name: name || username, role, salt,
      passHash: D.hashPassword(password, salt), active: true, createdAt: D.now() };
    await D.setJSON(K.admin(rec.id), rec);
    await indexAdd(K.adminsIndex, rec.id);
    await audit(admin, "ADMIN_CREATE", "admin", rec.id, null, adminOut(rec));
    return ok({ admin: adminOut(rec) });
  }

  if (action === "adminUpdateAdmin") {
    const denied = requireRole(admin, ["SUPER_ADMIN"], fail);
    if (denied) return denied;
    const target = await D.getJSON(K.admin(D.clean(body.adminId, 40)));
    if (!target) return fail("Admin tidak ditemukan.", 404);
    if (target.id === admin.id && body.active === false) return fail("Tidak bisa menonaktifkan akun sendiri.");
    const before = adminOut(target);
    if (body.role && ROLES.includes(body.role)) target.role = body.role;
    if (body.active != null) target.active = !!body.active;
    if (body.password) {
      if (String(body.password).length < 8) return fail("Password admin minimal 8 karakter.");
      target.salt = D.rid(16);
      target.passHash = D.hashPassword(String(body.password), target.salt);
    }
    await D.setJSON(K.admin(target.id), target);
    await audit(admin, "ADMIN_UPDATE", "admin", target.id, before, adminOut(target));
    return ok({ admin: adminOut(target) });
  }

  return fail("Aksi admin tidak dikenal.");
}

// Aksi driver (token user biasa): ajukan payout + lihat saldo ledger.
async function driverPayoutActions(me, body, ok, fail) {
  const action = body.action || "";
  if (action === "myLedger") {
    if (me.role !== "driver") return fail("Hanya driver.");
    const ledger = await loadLedger();
    const payouts = await loadPayouts();
    return ok({
      balance: balancesFor(me.id, ledger, payouts),
      entries: ledger.filter((e) => e.driverId === me.id).slice(0, 100),
      payouts: payouts.filter((p) => p.driverId === me.id),
    });
  }
  if (action === "requestPayout") {
    if (me.role !== "driver") return fail("Hanya driver.");
    const amount = Math.round(D.num(body.amount) || 0);
    const bankInfo = D.clean(body.bankInfo, 200);
    if (amount < 10000) return fail("Penarikan minimal Rp10.000.");
    if (bankInfo.length < 5) return fail("Info bank/e-wallet tujuan wajib diisi.");
    const ledger = await loadLedger();
    const payouts = await loadPayouts();
    const bal = balancesFor(me.id, ledger, payouts);
    if (amount > bal.availablePayout)
      return fail("Saldo siap payout hanya Rp" + bal.availablePayout.toLocaleString("id-ID") + ".");
    const p = {
      id: D.rid(7), driverId: me.id, driverName: me.name, amount,
      status: "REQUESTED", bankInfo, transferProof: "",
      processedBy: "", processedAt: null, createdAt: D.now(), updatedAt: D.now(),
    };
    await D.setJSON(K.payout(p.id), p);
    const idx = (await D.getJSON(K.payoutsIndex)) || [];
    await D.setJSON(K.payoutsIndex, [p.id, ...idx].slice(0, 2000));
    await audit(null, "PAYOUT_REQUEST", "payout", p.id, null,
      { driverId: me.id, amount, status: "REQUESTED" });
    return ok({ payout: p, balance: balancesFor(me.id, ledger, [p, ...payouts]) });
  }
  return null;
}

module.exports = { init, handle, driverPayoutActions, settleLedger, getConfig, indexUser, computeSplit, DEFAULT_CONFIG, audit, authAdmin, adminOut, loadLedger, loadPayouts, balancesFor };
