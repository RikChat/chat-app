// Uji Jasdor v4 in-memory (tidak menyentuh data asli).
// Jalankan: node scripts/test-jasdor-v4.js
const assert = require("assert");
const crypto = require("crypto");
const adminLib = require("../api/jasdor-admin-lib");
const codLib = require("../api/jasdor-cod-lib");

const store = new Map();
const getJSON = async (k) => (store.has(k) ? JSON.parse(store.get(k)) : null);
const setJSON = async (k, v) => { store.set(k, JSON.stringify(v)); };
const now = () => Date.now();
const sha = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");
const rid = (n) => crypto.randomBytes(n).toString("hex");
const clean = (s, n) => String(s || "").trim().slice(0, n || 300);
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : null; };
const U = (id) => "jasdor:user:" + id;
const O = (id) => "jasdor:order:" + id;
const C = (id) => "jasdor:chat:" + id;
function normalizeOrder(o) {
  o.statusV2 = o.statusV2 || "SEARCHING_DRIVER";
  o.queueFee = o.queueFee || 0;
  o.tipAmount = o.tipAmount || 0;
  o.platformFeePercentSnapshot = o.platformFeePercentSnapshot ?? 15;
  o.minPlatformFeeSnapshot = o.minPlatformFeeSnapshot ?? 0;
  o.tierMinRatingSnapshot = o.tierMinRatingSnapshot ?? 4.8;
  o.tierMinOrdersSnapshot = o.tierMinOrdersSnapshot ?? 20;
  o.tierFeeDiscountPercentSnapshot = o.tierFeeDiscountPercentSnapshot ?? 3;
  o.cancellationFeeSnapshot = o.cancellationFeeSnapshot ?? 5000;
  if (!Array.isArray(o.adjustments)) o.adjustments = [];
  return o;
}
const saveOrder = async (o) => { o.updated = now(); await setJSON(O(o.id), o); };
const deps = { getJSON, setJSON, now, sha, rid, clean, num,
  hashPassword: (p, s) => crypto.scryptSync(String(p), s, 64).toString("hex"),
  loadOrders: async () => [], saveOrder, normalizeOrder,
  queueElapsedSeconds: () => 0, queueFeeFor: (o) => o.queueFee || 0,
  setStatusV2: (o, s) => { o.statusV2 = s; }, U, O, C };
adminLib.init(deps);
codLib.init({ getJSON, setJSON, now, sha, rid, clean, num, saveOrder,
  normalizeOrder, U, O, getConfig: adminLib.getConfig, audit: adminLib.audit });

let passed = 0;
const eq = (a, b, label) => { assert.strictEqual(a, b, label + ": " + a + " !== " + b); passed++; console.log("  ok", label, "=", a); };
const rejects = async (fn, code, label) => {
  try { await fn(); assert.fail(label + " seharusnya ditolak"); }
  catch (e) { eq(e.code, code, label + " (kode)"); console.log("     pesan:", e.message); }
};

(async () => {
  const config15 = await adminLib.getConfig();
  eq(config15.platformFeePercent, 15, "config default platformFeePercent");
  eq(config15.baseFees["Titip Belanja"], 10000, "baseFee Titip Belanja");
  eq(config15.perKmFee, 2500, "perKmFee");

  // Driver tier (rating 4,9, 25 order) dan driver biasa.
  const tierDriver = { id: "drv-tier", role: "driver", name: "Driver Tier",
    ratingAvg: 4.9, ratingCount: 25, maxTalanganLimit: 100000, online: true };
  const plainDriver = { id: "drv-plain", role: "driver", name: "Driver Biasa",
    ratingAvg: 4.5, ratingCount: 30, maxTalanganLimit: 0, online: true };
  await setJSON(U(tierDriver.id), tierDriver);
  await setJSON(U(plainDriver.id), plainDriver);

  // Harga: Titip Belanja 2 km = 10000+5000=15000; antre 25 mnt = (25-10)*500=7500.
  const snap15 = codLib.buildOrderFeeSnapshot(config15, null, "Titip Belanja");
  const pricing = codLib.computeOrderPricing({ category: "Titip Belanja", distanceKm: 2,
    queueMinutes: 25, config: config15, snapshot: snap15,
    driver: plainDriver, tipAmount: 2000, reimburseAmount: 45000 });
  eq(pricing.serviceFee, 15000, "serviceFee 10000+2*2500");
  eq(pricing.queueFee, 7500, "queueFee (25-10)*500");
  eq(pricing.totalShippingCost, 22500, "totalShippingCost");
  eq(pricing.effectiveFeePercent, 15, "fee driver biasa");
  eq(pricing.platformFee, 3375, "platformFee 15% dari 22500");
  eq(pricing.driverShare, 21125, "driverShare 22500-3375+tip2000");
  eq(pricing.codDue, 69500, "codDue 22500+45000+2000");
  eq(pricing.payableToDriver, 66125, "payable 21125+45000 reimburse utuh");

  // Tier: efektif 12%.
  const pricingTier = codLib.computeOrderPricing({ category: "Titip Belanja", distanceKm: 2,
    queueMinutes: 25, config: config15, snapshot: snap15,
    driver: tierDriver, tipAmount: 2000, reimburseAmount: 45000 });
  eq(pricingTier.tierEligible, true, "tier eligible rating4.9/25order");
  eq(pricingTier.effectiveFeePercent, 12, "fee efektif tier 15-3");
  eq(pricingTier.platformFee, 2700, "platformFee tier 12% dari 22500");
  eq(pricingTier.driverShare, 21800, "driverShare tier 22500-2700+2000");

  // Snapshot: config diubah 15 -> 20, order lama tetap 15%.
  const order = { id: "ord-v4-1", category: "Titip Belanja", distanceKm: 2,
    serviceFee: 15000, queueFee: 7500, tipAmount: 2000,
    estimatedItemPrice: 42000, actualReceiptPrice: 45000, actualPrice: 45000,
    payment: "Tunai/COD", statusV2: "COMPLETED", isHandoverVerified: true,
    customerId: "cust-1", customerName: "Customer Tes",
    driverId: tierDriver.id, driverName: tierDriver.name, created: now(), ...snap15 };
  await setJSON(O(order.id), order);
  const config20 = { ...config15, platformFeePercent: 20, effectiveFrom: now(),
    updatedBy: "tes", updatedAt: now() };
  await setJSON("jasdor:config:current", config20);
  await setJSON("jasdor:config:history",
    [{ at: now(), by: "tes", before: config15, after: config20 }]);
  const splitOld = adminLib.computeSplit(order, await adminLib.getConfig(), tierDriver);
  eq(splitOld.percent, 12, "order lama snapshot 15 tier -> efektif 12 walau config 20");
  eq(splitOld.platformFee, 2700, "fee order lama tidak berubah");
  const snap20 = codLib.buildOrderFeeSnapshot(config20, null, "Titip Belanja");
  const splitNew = adminLib.computeSplit({ ...order, ...snap20 },
    await adminLib.getConfig(), plainDriver);
  eq(splitNew.percent, 20, "order baru snapshot 20");
  eq(splitNew.platformFee, 4500, "fee order baru 20% dari 22500");
  // Kembalikan config ke kontrak awal untuk sisa uji.
  await setJSON("jasdor:config:current", { ...config15, effectiveFrom: now(), updatedBy: "tes", updatedAt: now() });

  // Ledger settlement + idempotensi.
  const summary = await adminLib.settleLedger({ ...order }, null);
  eq(summary.platformFee, 2700, "ledger platformFee");
  eq(summary.driverNetEarning, 21800, "ledger driverNetEarning termasuk tip penuh");
  eq(summary.reimburseAmount, 45000, "ledger reimburse utuh 100%");
  eq(summary.tipAmount, 2000, "ledger tip penuh driver");
  const idx1 = await getJSON("jasdor:ledger:index");
  eq(idx1.length, 4, "ledger index 4 entry (net,fee,reimburse,tip)");
  const again = await adminLib.settleLedger({ ...order }, null);
  eq(again.alreadyRecorded, true, "settle ulang alreadyRecorded");
  const direct = await codLib.recordOrderLedgerOnce(order.id,
    { entries: [{ entryType: "PLATFORM_FEE", amount: 9999, balanceBucket: "platform",
      driverId: tierDriver.id }], summary: { platformFee: 9999 } });
  eq(direct.alreadyRecorded, true, "recordOrderLedgerOnce ulang alreadyRecorded");
  eq(direct.platformFee, 2700, "summary lama dipertahankan");
  eq((await getJSON("jasdor:ledger:index")).length, 4, "ledger index tidak duplikat");

  // COD collect: kembalian, idempotency, dobel ditolak.
  const collect = await codLib.collectCodWithGuard(order.id, tierDriver.id, 70000,
    { note: "tunai di depan rumah" }, "collect-key-1");
  eq(collect.codDue, 69500, "collect codDue");
  eq(collect.changeGiven, 500, "kembalian 70000-69500");
  eq(collect.payableToDriver, 66800, "payable tier 21800+45000");
  eq(collect.reimburseAmount, 45000, "collect reimburse utuh");
  const collectAgain = await codLib.collectCodWithGuard(order.id, tierDriver.id, 70000, {}, "collect-key-1");
  eq(collectAgain.alreadyRecorded, true, "collect idempotencyKey sama -> existing");
  await rejects(() => codLib.collectCodWithGuard(order.id, tierDriver.id, 69500, {}, "collect-key-lain"),
    409, "collect dobel kunci lain ditolak");

  // Plafon: holding 69500 + order kedua 69500 > plafon 100000.
  const order2 = { ...order, id: "ord-v4-2", statusV2: "READY_FOR_HANDOVER" };
  await setJSON(O(order2.id), order2);
  await rejects(() => codLib.collectCodWithGuard(order2.id, tierDriver.id, 69500, {}, "collect-key-2"),
    403, "plafon COD terlampaui ditolak");

  // Setoran batch selisih -500: driver terkunci, batch dobel ditolak.
  const batch = await codLib.createCodSettlementBatch(tierDriver.id, [order.id], 69000,
    "bukti-transfer-tes", tierDriver);
  eq(batch.expectedAmount, 69500, "batch expected = kas COD");
  eq(batch.difference, -500, "batch selisih 69000-69500");
  eq((await getJSON(U(tierDriver.id))).codLocked, true, "driver terkunci karena selisih");
  await rejects(() => codLib.createCodSettlementBatch(tierDriver.id, [order.id], 69500, "", tierDriver),
    409, "order masuk 2 batch aktif ditolak");
  await rejects(() => codLib.verifyCodSettlementBatch(batch.id, "SUPPORT", "support1", true, "ok"),
    403, "verify oleh SUPPORT ditolak");
  const verified = await codLib.verifyCodSettlementBatch(batch.id, "FINANCE", "finance1",
    true, "selisih 500 dicatat sebagai penyesuaian driver");
  eq(verified.batch.status, "VERIFIED", "batch terverifikasi FINANCE");
  eq(verified.adjustment.amount, -500, "adjustment selisih append-only");
  eq(verified.adjustment.bearer, "driver", "selisih kurang ditanggung driver");
  eq(verified.driverCodLocked, false, "driver terbuka setelah verifikasi");
  eq((await getJSON("jasdor:cod:collect:" + order.id)).status, "SETTLED", "collect SETTLED");

  // Adjustment retur/pembatalan: reimburse tidak disentuh, idempotent.
  const ledgerBefore = (await getJSON("jasdor:ledger:index")).length;
  const ret = await codLib.recordCancellationOrReturnAdjustment(order.id, "RETURN",
    "customer", 5000, "adj-return-1", { username: "finance1", role: "FINANCE" }, "retur barang salah");
  eq(ret.amount, 5000, "retur fee");
  eq(ret.signedDriverAmount, 5000, "retur bearer customer -> kompensasi driver +5000");
  eq(ret.reimburseUntouched, 45000, "reimburse tidak disentuh adjustment");
  const retAgain = await codLib.recordCancellationOrReturnAdjustment(order.id, "RETURN",
    "customer", 5000, "adj-return-1", { username: "finance1", role: "FINANCE" });
  eq(retAgain.alreadyRecorded, true, "adjustment idempotencyKey sama -> existing");
  eq((await getJSON("jasdor:ledger:index")).length, ledgerBefore + 1,
    "adjustment hanya menambah 1 entry ledger");
  const cancel = await codLib.recordCancellationOrReturnAdjustment(order2.id, "CANCELLATION",
    "driver", null, "adj-cancel-1", { username: "superadmin", role: "SUPER_ADMIN" });
  eq(cancel.amount, 5000, "pembatalan memakai cancellationFee snapshot 5000");
  eq(cancel.signedDriverAmount, -5000, "pembatalan bearer driver -> -5000");

  const sm = await codLib.codSummary(tierDriver.id);
  eq(sm.codHoldingOutstanding, 0, "summary holding setelah lunas");
  eq(sm.settledTotal, 69500, "summary settledTotal");
  eq(sm.payableTotal, 66800, "summary payableTotal");
  eq(sm.codLocked, false, "summary tidak terkunci");

  console.log("\nSEMUA LULUS:", passed, "assert");
})().catch((e) => { console.error("GAGAL:", e); process.exit(1); });
