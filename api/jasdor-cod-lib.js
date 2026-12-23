// Jasdor v4 — COD, bagi hasil bertingkat (tier), setoran batch, retur/
// pembatalan adjustment. Mempertahankan 100% kontrak Redis v3:
// config jasdor:config:current + jasdor:config:history, ledger idempotent
// jasdor:ledger:byorder:<orderId> / jasdor:ledger:<entryId> /
// jasdor:ledger:index. Kunci baru v4 (semua namespace jasdor:):
//   jasdor:cod:collect:<orderId>        catatan penerimaan kas COD per order
//   jasdor:cod:driver:<driverId>:index  daftar orderId COD milik driver
//   jasdor:cod:idem:<sha256(key)>       idempotency collect/adjustment
//   jasdor:settlement:<id>              batch setoran COD
//   jasdor:settlement:index             daftar id batch
//   jasdor:cod:adjustment:<id>          penyesuaian append-only
//   jasdor:cod:adjustment:index         daftar id penyesuaian
// Uang belanja/reimburse/dana talangan COD TIDAK PERNAH dipotong fee.
//
// Batas atomicity jujur: wrapper rikstore hanya menyediakan get/set JSON
// (tidak ada SET NX/Lua yang terekspos), jadi guard di sini adalah
// check-then-set + readback verifikasi + kunci idempotency. Itu menutup
// panggilan ulang sekuensial (retry aplikasi/jaringan) secara pasti;
// dua permintaan yang benar-benar bersamaan pada milidetik yang sama
// masih bergantung pada urutan tulis store. Lihat DOKUMENTASI-JASDOR-V4.md.

let D = null; // dependensi dari jasdor.js
function init(deps) { D = deps; }

const K = {
  config: "jasdor:config:current",
  ledgerIndex: "jasdor:ledger:index",
  ledger: (id) => "jasdor:ledger:" + id,
  ledgerByOrder: (oid) => "jasdor:ledger:byorder:" + oid,
  codCollect: (oid) => "jasdor:cod:collect:" + oid,
  codDriverIndex: (did) => "jasdor:cod:driver:" + did + ":index",
  codIdem: (h) => "jasdor:cod:idem:" + h,
  settlement: (id) => "jasdor:settlement:" + id,
  settlementIndex: "jasdor:settlement:index",
  adjustment: (id) => "jasdor:cod:adjustment:" + id,
  adjustmentIndex: "jasdor:cod:adjustment:index",
};

const DEFAULT_BASE_FEES = { "Beli Makanan": 8000, "Titip Belanja": 10000, "Antar Barang": 10000, "Jasa Antre": 15000, "Urus Dokumen": 20000, "Bantuan Bebas": 12000 };
const money = (v) => Math.max(0, Math.round(Number(v) || 0));

// ===== Helper kalkulasi & snapshot (satu sumber rumus v4) =====
// Pemetaan nama ke field order v2/v3 yang sudah berjalan:
//   serviceFee        = baseFee + jarak*perKmFee, dibulatkan Rp500 (perilaku lama)
//   queueFee          = biaya antre setelah grace
//   totalShippingCost = serviceFee + queueFee (gross bagi hasil)
//   driverShare       = driverNetEarning di ledger (termasuk tip)
//   reimburse         = actualReceiptPrice, utuh tanpa potongan
function tierEligible(driver, snap) {
  if (!driver) return false;
  const minRating = snap.tierMinRatingSnapshot ?? snap.tierMinRating ?? 4.8;
  const minOrders = snap.tierMinOrdersSnapshot ?? snap.tierMinOrders ?? 20;
  return (driver.ratingAvg || 0) >= minRating && (driver.ratingCount || 0) >= minOrders;
}

function buildOrderFeeSnapshot(config, driver, category) {
  const c = config || {};
  const snap = {
    platformFeePercentSnapshot: c.platformFeePercent ?? 15,
    minPlatformFeeSnapshot: c.minPlatformFee ?? 0,
    tierMinRatingSnapshot: c.tierMinRating ?? 4.8,
    tierMinOrdersSnapshot: c.tierMinOrders ?? 20,
    tierFeeDiscountPercentSnapshot: c.tierFeeDiscountPercent ?? 3,
    perKmFeeSnapshot: c.perKmFee ?? 2500,
    baseFeeSnapshot: (c.baseFees && category && c.baseFees[category]) ?? DEFAULT_BASE_FEES[category] ?? 10000,
    queueGraceMinutes: c.queueGraceMinutes ?? 10,
    queueRatePerMinute: c.queueRatePerMinute ?? 500,
    cancellationFeeSnapshot: c.cancellationFee ?? 5000,
  };
  snap.tierEligibleSnapshot = driver ? tierEligible(driver, snap) : null;
  return snap;
}

// input: {category, distanceKm, queueMinutes|queueElapsedSeconds, config,
//         snapshot (field order), serviceFeeOverride, queueFeeOverride,
//         driver, tipAmount, reimburseAmount}
function computeOrderPricing(input) {
  const inp = input || {};
  const config = inp.config || {};
  const snap = inp.snapshot || buildOrderFeeSnapshot(config, inp.driver, inp.category);
  const baseFee = snap.baseFeeSnapshot
    ?? (config.baseFees && config.baseFees[inp.category])
    ?? DEFAULT_BASE_FEES[inp.category] ?? 10000;
  const perKmFee = snap.perKmFeeSnapshot ?? config.perKmFee ?? 2500;
  const distanceKm = inp.distanceKm == null ? 2 : Number(inp.distanceKm);
  const distanceFee = distanceKm * perKmFee;
  // Perilaku lama dipertahankan: ongkos jasa dibulatkan ke Rp500 terdekat.
  const serviceFee = inp.serviceFeeOverride != null
    ? money(inp.serviceFeeOverride)
    : Math.round((baseFee + distanceFee) / 500) * 500;
  const grace = snap.queueGraceMinutes ?? config.queueGraceMinutes ?? 10;
  const rate = snap.queueRatePerMinute ?? config.queueRatePerMinute ?? 500;
  const queueMinutes = inp.queueMinutes != null
    ? Number(inp.queueMinutes) || 0
    : (Number(inp.queueElapsedSeconds) || 0) / 60;
  const billableMinutes = Math.max(0, Math.ceil(queueMinutes) - grace);
  const queueFee = inp.queueFeeOverride != null
    ? money(inp.queueFeeOverride)
    : billableMinutes * rate;
  const totalShippingCost = serviceFee + queueFee;
  const eligibleTier = inp.driver
    ? tierEligible(inp.driver, snap)
    : !!snap.tierEligibleSnapshot;
  const discount = eligibleTier ? (snap.tierFeeDiscountPercentSnapshot ?? config.tierFeeDiscountPercent ?? 3) : 0;
  const percentSnapshot = snap.platformFeePercentSnapshot ?? config.platformFeePercent ?? 15;
  const effectiveFeePercent = Math.max(0, percentSnapshot - discount);
  const minFee = snap.minPlatformFeeSnapshot ?? config.minPlatformFee ?? 0;
  const platformFee = Math.min(totalShippingCost,
    Math.max(minFee || 0, Math.round(totalShippingCost * effectiveFeePercent / 100)));
  const tip = money(inp.tipAmount);
  const reimburse = money(inp.reimburseAmount);
  const driverShare = (totalShippingCost - platformFee) + tip;
  return {
    baseFee, perKmFee, distanceKm, distanceFee: Math.round(distanceFee),
    serviceFee, queueMinutes, billableQueueMinutes: billableMinutes, queueFee,
    totalShippingCost, gross: totalShippingCost,
    platformFeePercentSnapshot: percentSnapshot,
    tierEligible: eligibleTier, tierApplied: eligibleTier && discount > 0,
    effectiveFeePercent, percent: effectiveFeePercent,
    minPlatformFeeSnapshot: minFee, platformFee,
    tip, tipAmount: tip, reimburse, reimburseAmount: reimburse,
    driverShare, driverNet: driverShare,
    codDue: totalShippingCost + reimburse + tip,
    payableToDriver: driverShare + reimburse,
  };
}

function pricingForOrder(order, config, driver) {
  return computeOrderPricing({
    category: order.category,
    distanceKm: order.distanceKm,
    snapshot: order, // field snapshot menempel di order sejak dibuat
    config,
    serviceFeeOverride: order.serviceFee || 0,
    queueFeeOverride: order.queueFee || 0,
    driver,
    tipAmount: order.tipAmount || 0,
    reimburseAmount: order.actualReceiptPrice ?? order.actualPrice ?? order.estimatedItemPrice ?? 0,
  });
}

// ===== Ledger idempotent (kontrak v3 dipertahankan) =====
async function appendLedgerEntries(entries) {
  const saved = [];
  for (const e of entries) {
    const rec = { id: D.rid(7), createdAt: D.now(), ...e };
    await D.setJSON(K.ledger(rec.id), rec);
    saved.push(rec);
  }
  if (saved.length) {
    const idx = (await D.getJSON(K.ledgerIndex)) || [];
    const fresh = saved.map((s) => s.id).filter((id) => !idx.includes(id));
    await D.setJSON(K.ledgerIndex, [...fresh, ...idx].slice(0, 5000));
  }
  return saved;
}

// payload: {entries:[{entryType,amount,balanceBucket,note,driverId,driverName}], summary:{...}}
// Mengembalikan summary lama bila order sudah pernah tercatat (tidak dobel).
async function recordOrderLedgerOnce(orderId, payload) {
  const existing = await D.getJSON(K.ledgerByOrder(orderId));
  if (existing) return { ...existing, alreadyRecorded: true };
  const entries = (payload.entries || []).map((e) => ({
    orderId, driverId: e.driverId, driverName: e.driverName || "",
    entryType: e.entryType, amount: Math.round(e.amount || 0),
    balanceBucket: e.balanceBucket || e.bucket, referenceNote: e.note || e.referenceNote || "",
  }));
  const saved = await appendLedgerEntries(entries);
  const summary = { orderId, settledAt: D.now(), ...(payload.summary || {}), entryIds: saved.map((s) => s.id) };
  await D.setJSON(K.ledgerByOrder(orderId), summary);
  // Readback: bila penulis lain menang balapan, pakai summary yang tersimpan.
  const stored = await D.getJSON(K.ledgerByOrder(orderId));
  if (stored && stored.entryIds && stored.entryIds.join() !== summary.entryIds.join()) {
    return { ...stored, alreadyRecorded: true, raceDetected: true };
  }
  return summary;
}

// ===== COD collect =====
async function loadDriverCollects(driverId) {
  const ids = ((await D.getJSON(K.codDriverIndex(driverId))) || []).slice(0, 500);
  const out = [];
  for (let i = 0; i < ids.length; i += 40) {
    const batch = await Promise.all(ids.slice(i, i + 40).map((id) => D.getJSON(K.codCollect(id))));
    for (const c of batch) if (c) out.push(c);
  }
  return out;
}
const holdingOf = (collects) => collects
  .filter((c) => ["COLLECTED", "IN_BATCH"].includes(c.status))
  .reduce((a, c) => a + c.codDue, 0);

function codError(msg, code) { const e = new Error(msg); e.code = code || 400; return e; }

async function collectCodWithGuard(orderId, driverId, cashReceived, proofMeta, idempotencyKey) {
  if (idempotencyKey) {
    const prior = await D.getJSON(K.codIdem(D.sha("collect:" + idempotencyKey)));
    if (prior) {
      const rec = await D.getJSON(K.codCollect(prior.orderId));
      if (rec) return { ...rec, alreadyRecorded: true };
    }
  }
  const existing = await D.getJSON(K.codCollect(orderId));
  if (existing) {
    if (idempotencyKey && existing.idempotencyKey === idempotencyKey)
      return { ...existing, alreadyRecorded: true };
    throw codError("Kas COD order ini sudah tercatat diterima driver. Tidak bisa dicatat dua kali.", 409);
  }
  const order = await D.getJSON(D.O(orderId));
  if (!order) throw codError("Order tidak ditemukan.", 404);
  D.normalizeOrder(order);
  if (order.driverId !== driverId) throw codError("Hanya driver order ini yang bisa mencatat COD.", 403);
  if (!/cod|tunai/i.test(order.payment || "Tunai/COD"))
    throw codError("Order ini bukan pembayaran Tunai/COD.", 400);
  if (!["TO_DROPOFF", "READY_FOR_HANDOVER", "COMPLETED"].includes(order.statusV2))
    throw codError("COD dicatat saat pengantaran/serah-terima, bukan sebelum barang diantar.", 400);
  const driver = await D.getJSON(D.U(driverId));
  if (!driver || driver.role !== "driver") throw codError("Driver tidak ditemukan.", 404);
  const config = await D.getConfig().catch(() => null);
  const pricing = pricingForOrder(order, config, driver);
  const cash = money(cashReceived);
  if (cash < pricing.codDue)
    throw codError("Uang diterima Rp" + cash.toLocaleString("id-ID") +
      " kurang dari total tagihan COD Rp" + pricing.codDue.toLocaleString("id-ID") + ".", 400);
  const collects = await loadDriverCollects(driverId);
  const holdingBefore = holdingOf(collects);
  const limit = driver.maxTalanganLimit || 0; // 0 = plafon belum diatur admin
  if (limit > 0 && holdingBefore + pricing.codDue > limit)
    throw codError("Plafon COD/talangan terlampaui: kas belum disetor Rp" +
      holdingBefore.toLocaleString("id-ID") + " + order ini Rp" +
      pricing.codDue.toLocaleString("id-ID") + " melebihi plafon Rp" +
      limit.toLocaleString("id-ID") + ". Setor dulu kas sebelumnya.", 403);
  const rec = {
    orderId, driverId, driverName: driver.name,
    status: "COLLECTED", // COLLECTED -> IN_BATCH -> SETTLED
    batchId: null,
    totalShippingCost: pricing.totalShippingCost,
    serviceFee: pricing.serviceFee, queueFee: pricing.queueFee,
    reimburseAmount: pricing.reimburseAmount, // utuh, tanpa potongan
    tipAmount: pricing.tipAmount,
    platformFee: order.platformFee ?? pricing.platformFee,
    effectiveFeePercent: pricing.effectiveFeePercent,
    codDue: pricing.codDue, // kas customer yang dipegang driver (COD_HOLDING)
    payableToDriver: pricing.payableToDriver, // hak bersih driver (PAYABLE)
    cashReceived: cash, changeGiven: cash - pricing.codDue,
    proofMeta: proofMeta || {},
    idempotencyKey: idempotencyKey || "",
    collectedAt: D.now(), settledAt: null,
  };
  await D.setJSON(K.codCollect(orderId), rec);
  const idx = (await D.getJSON(K.codDriverIndex(driverId))) || [];
  if (!idx.includes(orderId)) await D.setJSON(K.codDriverIndex(driverId), [orderId, ...idx].slice(0, 1000));
  if (idempotencyKey)
    await D.setJSON(K.codIdem(D.sha("collect:" + idempotencyKey)), { orderId, at: D.now() });
  // Pisahkan tegas di ledger: kas titipan vs hak bersih. Bucket cod_holding/
  // payable tidak ikut saldo payout v3 (yang hanya menghitung available_payout),
  // supaya hak driver tidak terhitung dua kali dengan ledger settlement order.
  await appendLedgerEntries([
    { orderId, driverId, driverName: driver.name, entryType: "COD_HOLDING",
      amount: rec.codDue, balanceBucket: "cod_holding",
      note: "Kas COD customer dipegang driver, wajib disetor (ongkos Rp" + rec.totalShippingCost +
        " + belanja Rp" + rec.reimburseAmount + " + tip Rp" + rec.tipAmount + ")" },
    { orderId, driverId, driverName: driver.name, entryType: "PAYABLE",
      amount: rec.payableToDriver, balanceBucket: "payable",
      note: "Hak bersih driver dari order COD (ongkos setelah fee " + rec.effectiveFeePercent +
        "% + tip + reimburse utuh)" },
  ]);
  order.codStatus = "COLLECTED";
  order.codDue = rec.codDue;
  order.codCollectedAt = rec.collectedAt;
  await D.saveOrder(order);
  await D.audit(null, "COD_COLLECT", "order", orderId, null,
    { driverId, codDue: rec.codDue, cashReceived: cash, changeGiven: rec.changeGiven });
  return rec;
}

// ===== Setoran batch =====
async function loadSettlements() {
  const ids = ((await D.getJSON(K.settlementIndex)) || []).slice(0, 300);
  const out = [];
  for (let i = 0; i < ids.length; i += 40) {
    const batch = await Promise.all(ids.slice(i, i + 40).map((id) => D.getJSON(K.settlement(id))));
    for (const s of batch) if (s) out.push(s);
  }
  return out;
}

async function refreshDriverCodLock(driverId) {
  const driver = await D.getJSON(D.U(driverId));
  if (!driver) return null;
  const batches = (await loadSettlements()).filter((s) => s.driverId === driverId);
  const discrepantPending = batches.filter((s) => s.status === "PENDING_VERIFICATION" && s.difference !== 0);
  const wasLocked = !!driver.codLocked;
  driver.codLocked = discrepantPending.length > 0;
  driver.codLockReason = driver.codLocked
    ? "Selisih setoran COD menunggu verifikasi admin (" +
      discrepantPending.map((s) => "batch " + s.id + " selisih Rp" + s.difference.toLocaleString("id-ID")).join(", ") + ")"
    : "";
  if (driver.codLocked) driver.online = false;
  if (wasLocked !== driver.codLocked || driver.codLocked)
    await D.setJSON(D.U(driverId), driver);
  return driver;
}

async function createCodSettlementBatch(driverId, orderIds, paidAmount, proofUrl, actor) {
  const ids = [...new Set((orderIds || []).map((x) => String(x || "").trim()).filter(Boolean))];
  if (!ids.length) throw codError("Pilih minimal satu order COD untuk disetor.");
  const paid = money(paidAmount);
  const collects = [];
  for (const oid of ids) {
    const c = await D.getJSON(K.codCollect(oid));
    if (!c) throw codError("Order " + oid + " belum ada catatan penerimaan COD.", 404);
    if (c.driverId !== driverId) throw codError("Order " + oid + " bukan COD driver ini.", 403);
    if (c.status === "IN_BATCH")
      throw codError("Order " + oid + " sudah masuk batch setoran aktif " + c.batchId + ".", 409);
    if (c.status === "SETTLED")
      throw codError("Order " + oid + " sudah lunas disetor.", 409);
    collects.push(c);
  }
  const driver = await D.getJSON(D.U(driverId));
  if (!driver || driver.role !== "driver") throw codError("Driver tidak ditemukan.", 404);
  const expectedAmount = collects.reduce((a, c) => a + c.codDue, 0);
  const batch = {
    id: D.rid(7), driverId, driverName: driver.name,
    orderIds: ids, expectedAmount, paidAmount: paid,
    difference: paid - expectedAmount,
    proofUrl: D.clean(proofUrl, 500),
    status: "PENDING_VERIFICATION", // -> VERIFIED | REJECTED
    createdBy: actor ? (actor.username || actor.id) : driverId,
    createdAt: D.now(), verifiedBy: "", verifiedAt: null, verifyNote: "",
  };
  await D.setJSON(K.settlement(batch.id), batch);
  const idx = (await D.getJSON(K.settlementIndex)) || [];
  await D.setJSON(K.settlementIndex, [batch.id, ...idx].slice(0, 2000));
  for (const c of collects) {
    c.status = "IN_BATCH"; c.batchId = batch.id;
    await D.setJSON(K.codCollect(c.orderId), c);
  }
  // Selisih setoran: driver dikunci (tidak bisa online/terima order)
  // sampai batch diverifikasi FINANCE/SUPER_ADMIN.
  await refreshDriverCodLock(driverId);
  await D.audit(actor || null, "COD_SETTLEMENT_CREATE", "settlement", batch.id, null,
    { driverId, orderIds: ids, expectedAmount, paidAmount: paid, difference: batch.difference });
  return batch;
}

async function appendAdjustment(rec) {
  await D.setJSON(K.adjustment(rec.id), rec);
  const idx = (await D.getJSON(K.adjustmentIndex)) || [];
  await D.setJSON(K.adjustmentIndex, [rec.id, ...idx].slice(0, 2000));
  return rec;
}

async function verifyCodSettlementBatch(settlementId, adminRole, adminId, approved, note, admin) {
  if (!["FINANCE", "SUPER_ADMIN"].includes(adminRole))
    throw codError("Peran " + adminRole + " tidak berwenang memverifikasi setoran COD. Hanya FINANCE/SUPER_ADMIN.", 403);
  const batch = await D.getJSON(K.settlement(settlementId));
  if (!batch) throw codError("Batch setoran tidak ditemukan.", 404);
  if (batch.status !== "PENDING_VERIFICATION")
    throw codError("Batch ini sudah " + batch.status + ", tidak bisa diverifikasi ulang.", 409);
  const before = { ...batch };
  let adjustment = null;
  if (approved) {
    batch.status = "VERIFIED";
    for (const oid of batch.orderIds) {
      const c = await D.getJSON(K.codCollect(oid));
      if (c && c.batchId === batch.id) {
        c.status = "SETTLED"; c.settledAt = D.now();
        await D.setJSON(K.codCollect(oid), c);
        const o = await D.getJSON(D.O(oid));
        if (o) { o.codStatus = "SETTLED"; o.codSettledAt = D.now(); await D.saveOrder(o); }
      }
    }
    if (batch.difference !== 0) {
      // Penyesuaian selisih dicatat append-only terpisah, tidak mengubah
      // catatan collect/ledger order asal dan tidak menyentuh reimburse.
      adjustment = await appendAdjustment({
        id: D.rid(7), type: "SETTLEMENT_DIFFERENCE", orderId: null,
        settlementId: batch.id, driverId: batch.driverId,
        bearer: batch.difference < 0 ? "driver" : "platform",
        amount: batch.difference,
        note: D.clean(note, 300) || "Selisih setoran batch COD",
        createdBy: adminId, createdAt: D.now(),
      });
      await appendLedgerEntries([{
        orderId: batch.orderIds[0] || "", driverId: batch.driverId,
        driverName: batch.driverName, entryType: "COD_SETTLEMENT_DIFFERENCE",
        amount: batch.difference, balanceBucket: "cod_adjustment",
        note: "Selisih setoran batch " + batch.id + " (disetor Rp" +
          batch.paidAmount.toLocaleString("id-ID") + " dari kas tercatat Rp" +
          batch.expectedAmount.toLocaleString("id-ID") + ")",
      }]);
    }
  } else {
    batch.status = "REJECTED";
    for (const oid of batch.orderIds) {
      const c = await D.getJSON(K.codCollect(oid));
      if (c && c.batchId === batch.id) {
        c.status = "COLLECTED"; c.batchId = null;
        await D.setJSON(K.codCollect(oid), c);
      }
    }
  }
  batch.verifiedBy = adminId;
  batch.verifiedAt = D.now();
  batch.verifyNote = D.clean(note, 300);
  await D.setJSON(K.settlement(batch.id), batch);
  const driver = await refreshDriverCodLock(batch.driverId);
  await D.audit(admin || { id: adminId, name: adminId, role: adminRole },
    approved ? "COD_SETTLEMENT_VERIFY" : "COD_SETTLEMENT_REJECT",
    "settlement", batch.id, before, { ...batch, adjustmentId: adjustment ? adjustment.id : null });
  return { batch, adjustment, driverCodLocked: !!(driver && driver.codLocked) };
}

// ===== Retur / pembatalan adjustment =====
async function recordCancellationOrReturnAdjustment(orderId, type, bearer, feeAmount, idempotencyKey, actor, note) {
  const kind = String(type || "").toUpperCase();
  if (!["CANCELLATION", "RETURN"].includes(kind))
    throw codError("Tipe adjustment harus CANCELLATION atau RETURN.");
  const who = String(bearer || "").toLowerCase();
  if (!["customer", "driver", "platform"].includes(who))
    throw codError("Bearer harus customer, driver, atau platform.");
  if (!idempotencyKey) throw codError("idempotencyKey wajib untuk adjustment.");
  const prior = await D.getJSON(K.codIdem(D.sha("adjustment:" + idempotencyKey)));
  if (prior) {
    const rec = await D.getJSON(K.adjustment(prior.adjustmentId));
    if (rec) return { ...rec, alreadyRecorded: true };
  }
  const order = await D.getJSON(D.O(orderId));
  if (!order) throw codError("Order tidak ditemukan.", 404);
  D.normalizeOrder(order);
  const config = await D.getConfig().catch(() => null);
  const defaultFee = order.cancellationFeeSnapshot ?? (config ? config.cancellationFee : 5000) ?? 5000;
  const fee = feeAmount == null ? money(defaultFee) : money(feeAmount);
  // Bearer menentukan arah mutasi kompensasi driver; uang belanja/reimburse
  // order tidak disentuh sama sekali oleh adjustment ini.
  const signed = who === "driver" ? -fee : fee;
  const rec = await appendAdjustment({
    id: D.rid(7), type: kind, orderId, settlementId: null,
    driverId: order.driverId || null, customerId: order.customerId || null,
    bearer: who, amount: fee, signedDriverAmount: signed,
    reimburseUntouched: order.actualReceiptPrice ?? order.reimburseAmount ?? 0,
    note: D.clean(note, 300) ||
      (kind === "CANCELLATION" ? "Biaya pembatalan ditanggung " + who
                               : "Biaya retur ditanggung " + who),
    idempotencyKey, createdBy: actor ? (actor.username || actor.id) : "sistem",
    createdAt: D.now(),
  });
  await D.setJSON(K.codIdem(D.sha("adjustment:" + idempotencyKey)),
    { adjustmentId: rec.id, at: D.now() });
  if (order.driverId && fee > 0) {
    await appendLedgerEntries([{
      orderId, driverId: order.driverId, driverName: order.driverName || "",
      entryType: kind === "CANCELLATION" ? "CANCELLATION_FEE" : "RETURN_FEE",
      amount: signed, balanceBucket: "available_payout",
      note: rec.note + " (reimburse belanja tidak dipotong)",
    }]);
  }
  order.adjustments = [...(order.adjustments || []),
    { id: rec.id, type: kind, bearer: who, amount: fee, at: rec.createdAt }];
  if (kind === "RETURN") order.returnStatus = "RETURN_RECORDED";
  await D.saveOrder(order);
  await D.audit(actor || null, "COD_ADJUSTMENT_" + kind, "order", orderId, null, rec);
  return rec;
}

// ===== Ringkasan COD driver =====
async function codSummary(driverId) {
  const driver = await D.getJSON(D.U(driverId));
  if (!driver || driver.role !== "driver") throw codError("Driver tidak ditemukan.", 404);
  const collects = await loadDriverCollects(driverId);
  const batches = (await loadSettlements()).filter((s) => s.driverId === driverId);
  const sum = (list, f) => list.reduce((a, x) => a + f(x), 0);
  const holding = holdingOf(collects);
  const limit = driver.maxTalanganLimit || 0;
  return {
    driverId, driverName: driver.name,
    maxTalanganLimit: limit,
    codLocked: !!driver.codLocked, codLockReason: driver.codLockReason || "",
    totalCollected: sum(collects, (c) => c.codDue),
    codHoldingOutstanding: holding,
    codRoomRemaining: limit > 0 ? Math.max(0, limit - holding) : null,
    settledTotal: sum(collects.filter((c) => c.status === "SETTLED"), (c) => c.codDue),
    payableTotal: sum(collects, (c) => c.payableToDriver),
    pendingBatches: batches.filter((s) => s.status === "PENDING_VERIFICATION"),
    batches: batches.slice(0, 50),
    collects: collects.slice(0, 100),
  };
}

module.exports = {
  init, K, DEFAULT_BASE_FEES,
  computeOrderPricing, buildOrderFeeSnapshot, tierEligible, pricingForOrder,
  recordOrderLedgerOnce, appendLedgerEntries,
  collectCodWithGuard, createCodSettlementBatch, verifyCodSettlementBatch,
  recordCancellationOrReturnAdjustment, codSummary,
  loadSettlements, loadDriverCollects, refreshDriverCodLock,
};
