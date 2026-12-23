# Jasdor v4 — COD, Bagi Hasil Bertingkat, Setoran Batch, Retur

Backend Node.js serverless di Vercel (satu domain dengan `/api/jasdor`),
database Upstash Redis namespace `jasdor:` lewat wrapper rikstore,
RBAC server SUPER_ADMIN / FINANCE / SUPPORT. Modul baru:
`api/jasdor-cod-lib.js`, terintegrasi ke `api/jasdor.js` dan
`api/jasdor-admin-lib.js`. Kontrak Android v2 (action-based), akun/order
lama, dan dashboard v3 tidak diubah; semua field baru aditif.

## Kontrak Redis yang dipertahankan 100%

- Config aktif `jasdor:config:current`, riwayat `jasdor:config:history`
  (before/after, siapa, kapan, plus `effectiveFrom`, `updatedBy`, `updatedAt`).
- Field dan nilai default config tidak berubah: `baseFees`
  {Beli Makanan 8000, Titip Belanja 10000, Antar Barang 10000,
  Jasa Antre 15000, Urus Dokumen 20000, Bantuan Bebas 12000},
  `perKmFee` 2500, `queueGraceMinutes` 10, `queueRatePerMinute` 500,
  `platformFeePercent` 15, `minPlatformFee` 0, `tierMinRating` 4.8,
  `tierMinOrders` 20, `tierFeeDiscountPercent` 3, `cancellationFee` 5000,
  `cancellationPolicy` string.
- Snapshot saat order dibuat (`buildOrderFeeSnapshot`):
  `platformFeePercentSnapshot`, `minPlatformFeeSnapshot`,
  `tierMinRatingSnapshot`, `tierMinOrdersSnapshot`,
  `tierFeeDiscountPercentSnapshot`, `tierEligibleSnapshot` (bila driver
  diketahui), `perKmFeeSnapshot`, `baseFeeSnapshot`,
  `cancellationFeeSnapshot`, `queueGraceMinutes`, `queueRatePerMinute`.
  Perubahan config di dashboard hanya berlaku untuk order berikutnya.
- Ledger idempotent: `jasdor:ledger:byorder:<orderId>`,
  `jasdor:ledger:<entryId>`, `jasdor:ledger:index`. Panggilan ulang
  mengembalikan summary lama dengan `alreadyRecorded: true`.

Kunci baru v4 (namespace `jasdor:`):

| Kunci | Isi |
|---|---|
| `jasdor:cod:collect:<orderId>` | catatan kas COD per order (COLLECTED/IN_BATCH/SETTLED) |
| `jasdor:cod:driver:<driverId>:index` | daftar orderId COD driver |
| `jasdor:cod:idem:<sha256>` | idempotency collect/adjustment |
| `jasdor:settlement:<id>` / `jasdor:settlement:index` | batch setoran COD |
| `jasdor:cod:adjustment:<id>` / `jasdor:cod:adjustment:index` | penyesuaian append-only |

## Rumus (satu sumber: `computeOrderPricing`)

```
serviceFee        = round((baseFee + jarakKm * perKmFee) / 500) * 500   // perilaku lama
queueFee          = max(0, ceil(menitAntre) - queueGraceMinutes) * queueRatePerMinute
totalShippingCost = serviceFee + queueFee
effectiveFeePercent = max(0, platformFeePercentSnapshot
                             - (eligibleTier ? tierFeeDiscountPercentSnapshot : 0))
platformFee       = min(totalShippingCost,
                        max(minPlatformFeeSnapshot,
                            round(totalShippingCost * effectiveFeePercent / 100)))
driverShare       = (totalShippingCost - platformFee) + tip   // tip 100% driver
codDue            = totalShippingCost + reimburse + tip       // kas customer
payableToDriver   = driverShare + reimburse                   // hak bersih driver
```

Pemetaan nama ke field lama: `totalShippingCost` = `serviceFee + queueFee`
(gross bagi hasil), `driverShare` = `driverNetEarning` di ledger,
`reimburse` = `actualReceiptPrice`. Uang belanja/reimburse/dana talangan
COD tidak pernah dipotong fee atau masuk komisi. Tier eligible bila
`ratingAvg >= tierMinRatingSnapshot` dan
`ratingCount >= tierMinOrdersSnapshot` (ratingCount dipakai sebagai
proksi order selesai, sama seperti v3).

Contoh (dari test): Titip Belanja 2 km, antre 25 menit, tip Rp2.000,
nota Rp45.000 → serviceFee Rp15.000, queueFee Rp7.500,
totalShippingCost Rp22.500. Driver biasa fee 15% = Rp3.375,
driverShare Rp21.125, codDue Rp69.500, payable Rp66.125.
Driver tier (rating 4,9, 25 order) fee efektif 12% = Rp2.700,
driverShare Rp21.800, payable Rp66.800.

## Alur COD dan setoran

1. `collectCodWithGuard(orderId, driverId, cashReceived, proofMeta, idempotencyKey)`
   — hanya driver order itu, pembayaran Tunai/COD, status
   TO_DROPOFF/READY_FOR_HANDOVER/COMPLETED. Menghitung kembalian
   (`cashReceived - codDue`, ditolak bila kurang), mengecek plafon
   `maxTalanganLimit` driver (kas belum disetor + codDue tidak boleh
   melebihi plafon; plafon 0 = belum diatur admin, tanpa batas eksplisit),
   menolak catatan dobel (idempotencyKey sama → record lama, kunci lain
   → 409). Ledger mencatat dua entry terpisah: `COD_HOLDING`
   (bucket `cod_holding`, kas titipan wajib setor) dan `PAYABLE`
   (bucket `payable`, hak bersih driver). Kedua bucket tidak ikut saldo
   payout v3 (`available_payout`) supaya hak driver tidak terhitung dua
   kali dengan ledger settlement order.
2. `createCodSettlementBatch(driverId, orderIds, paidAmount, proofUrl)` —
   `expectedAmount` = total kas COD tercatat order-order itu,
   `difference = paidAmount - expectedAmount`. Satu order tidak bisa
   masuk dua batch aktif (409) dan order lunas tidak bisa disetor ulang.
   Bila ada selisih, driver dikunci (`codLocked`, tidak bisa online/
   terima order) sampai batch diverifikasi.
3. `verifyCodSettlementBatch(settlementId, adminRole, adminId, approved, note)`
   — hanya FINANCE/SUPER_ADMIN (SUPPORT 403). Disetujui: order menjadi
   SETTLED, selisih dicatat sebagai adjustment append-only
   `SETTLEMENT_DIFFERENCE` + entry ledger `COD_SETTLEMENT_DIFFERENCE`
   (bucket `cod_adjustment`), kunci driver dibuka bila tidak ada batch
   selisih lain yang pending. Ditolak: order kembali COLLECTED dan bisa
   disetor ulang. Semua tercatat di audit log.
4. `recordCancellationOrReturnAdjustment(orderId, type, bearer, feeAmount, idempotencyKey)`
   — type CANCELLATION/RETURN, bearer customer/driver/platform, fee
   default dari `cancellationFeeSnapshot` order. Bearer driver →
   mutasi `-fee` ke saldo payout driver; bearer customer/platform →
   kompensasi `+fee` untuk driver (ditagih di luar sistem). Reimburse
   order tidak disentuh. Idempotent per idempotencyKey.

Model kas: driver menyetor seluruh kas COD customer (`codDue`) ke
platform; hak bersih driver (`payableToDriver`) dibayar lewat
ledger/payout yang sudah ada. Selisih platform yang tertahan persis
`platformFee`.

## Endpoint

Auth: token driver atau admin lewat body (`token`/`adminToken`) atau
header `Authorization: Bearer <token>`.

| Endpoint | Auth | Keterangan |
|---|---|---|
| `POST /api/jasdor/cod/collect` | driver | body: orderId, cashReceived, proofMeta, idempotencyKey |
| `POST /api/jasdor/cod/settlements` | driver (miliknya) / FINANCE / SUPER_ADMIN | body: orderIds, paidAmount, proofUrl, driverId (admin) |
| `POST /api/jasdor/cod/settlements/:id/verify` | FINANCE / SUPER_ADMIN | body: approved, note |
| `POST /api/jasdor/cod/adjustments` | FINANCE / SUPER_ADMIN | body: orderId, type, bearer, feeAmount, idempotencyKey, note |
| `GET /api/jasdor/drivers/:id/cod-summary` | driver pemilik / admin | ringkasan kas, batch, kunci, plafon |

Alias action-based untuk Android berikutnya (POST `/api/jasdor`):
`codCollect`, `codCreateSettlement`, `codSummary` (token driver).
Aksi dashboard admin: `adminCodSettlements`, `adminCodVerify`,
`adminCodSummary`, `adminCodAdjustment` (adminToken). Dashboard
`/jasdor-admin` punya tab **COD & Setoran**: batch menunggu verifikasi
dengan tombol Setujui/Tolak, ringkasan COD driver, riwayat batch.

## Test

`node scripts/test-jasdor-v4.js` — in-memory, tidak menyentuh data asli,
56 assert: snapshot 15% tidak berubah saat config menjadi 20% (order
baru 20%), tier efektif 12%, ledger dipanggil ulang tidak duplikat di
index, reimburse utuh dan tip penuh, kembalian COD, plafon ditolak,
collect dobel, order masuk 2 batch aktif ditolak, verify SUPPORT 403,
selisih mengunci lalu membuka driver + adjustment append-only,
retur/pembatalan tidak menyentuh reimburse.

## Batas jujur

- Wrapper rikstore hanya mengekspos get/set JSON, tidak ada SET NX/Lua.
  Guard v4 adalah check-then-set + readback + kunci idempotency: retry
  sekuensial (aplikasi/jaringan) pasti tidak dobel; dua permintaan yang
  benar-benar bersamaan pada milidetik yang sama masih bergantung pada
  urutan tulis store. Untuk atomicity penuh perlu akses Redis langsung
  (Upstash REST) di luar wrapper.
- UI COD di aplikasi Android v2 belum ada; endpoint dan alias action
  sudah siap dipakai layar driver/customer berikutnya.
- Plafon COD memakai `maxTalanganLimit` yang diatur admin di dashboard;
  nilai 0 berarti belum diatur (tanpa batas), bukan plafon nol rupiah.
- Transfer setoran/payout tetap manual di luar sistem; sistem mencatat
  bukti dan verifikasinya.
- `ratingCount` adalah proksi jumlah order selesai untuk syarat tier
  (sama seperti v3), bukan hitungan order selesai murni.
