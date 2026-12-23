# Jasdor v3 — Web Dashboard Admin, Backend API & Bagi Hasil

Terpisah dari aplikasi Android Customer/Driver v2. Dashboard:
`https://chat-app-sigma-pearl.vercel.app/jasdor-admin`
API: `POST /api/jasdor` dengan aksi berawalan `admin*` (implementasi
`api/jasdor-admin-lib.js`, dipanggil dari `api/jasdor.js`).
Data nyata Jasdor dari Redis namespace `jasdor:` — tidak ada data dummy.

## Login & RBAC

- Login pertama: username `superadmin`, password = `ADMIN_PASSWORD` di env
  server (password admin yang sudah tersimpan aman oleh pemilik). Record
  SUPER_ADMIN dibuat sekali saat login pertama berhasil; password tersimpan
  sebagai hash scrypt, tidak pernah ditulis di kode.
- Peran dicek di server pada setiap aksi:
  - `SUPER_ADMIN`: semua akses, ubah tarif/persen bagi hasil, kelola admin.
  - `FINANCE`: ledger, payout, ekspor CSV, backfill bagi hasil, audit log.
    KTP driver selalu ter-mask untuk peran ini.
  - `SUPPORT`: verifikasi KTP/kendaraan driver, pantau order, sengketa nota,
    reassign/batal manual. Tidak bisa melihat ledger/payout.
- Sesi admin berupa token acak, yang disimpan server hanya hash-nya, berlaku
  12 jam.

## Pemetaan skema ke Redis

| Skema | Kunci Redis |
|---|---|
| users (customer/driver) | `jasdor:user:<id>`, indeks `jasdor:customers:index`, `jasdor:drivers:index` |
| driver_profiles | field pada record user driver: `ktp`, `vehicle`, `plate`, `verificationStatus`, `verificationReason`, `maxTalanganLimit`, `ratingAvg/Count` |
| admins | `jasdor:admin:<id>`, `jasdor:admins:index`, sesi `jasdor:adminsession:<sha256>` |
| platform_configs | `jasdor:config:current`, riwayat `jasdor:config:history` |
| orders | `jasdor:order:<id>`, indeks `jasdor:orders:index` |
| ledger_entries | `jasdor:ledger:<id>`, `jasdor:ledger:index`, penanda idempotent `jasdor:ledger:byorder:<orderId>` |
| payout_requests | `jasdor:payout:<id>`, `jasdor:payouts:index` |
| audit_logs | `jasdor:audit:log` (500 entri terakhir) |
| chat | `jasdor:chat:<orderId>` |

Driver lama sebelum v3: status verifikasi default `PENDING` secara
administratif dan tetap boleh bekerja; hanya `SUSPENDED` yang diblokir dari
online/menerima order. Driver lama ditemukan dashboard dari indeks baru dan
dari order yang pernah mereka ambil.

## Aturan bagi hasil (backend, saat COMPLETED setelah OTP terverifikasi)

```
gross_service     = service_fee + queue_fee
platform_fee      = min(gross, max(round(gross * platform_fee_percent%), min_platform_fee))
driver_net        = gross_service - platform_fee + tip_amount
driver_reimburse  = actual_receipt_price (disetujui, tanpa potongan)
```

- Default `platform_fee_percent = 15`, `min_platform_fee = 0`.
- Persen dan fee minimum di-snapshot ke order saat order dibuat, jadi
  perubahan konfigurasi hanya berlaku untuk order berikutnya.
- Diskon tier: driver rating >= `tierMinRating` (4,8) dan order selesai
  >= `tierMinOrders` (20) mendapat potongan `tierFeeDiscountPercent` (3%)
  dari persen platform fee.
- Ledger ditulis sekali per order (penanda `ledger:byorder:<id>`); pemanggilan
  ulang/backfill tidak menggandakan. Entry: `DRIVER_NET_SERVICE`,
  `PLATFORM_FEE`, `REIMBURSE`, dan `TIP` bila ada.
- Order selesai sebelum v3 tidak dihitung ulang diam-diam: FINANCE/SUPER_ADMIN
  menekan tombol backfill di tab Ledger (tercatat audit).

## Saldo & payout

- `available_payout` = total kredit driver (net jasa + reimburse + tip)
  dikurangi payout `REQUESTED/APPROVED/PAID`.
- `pending_settlement` = payout `REQUESTED/APPROVED` yang belum ditransfer.
- `withdrawn` = payout `PAID`.
- Driver mengajukan lewat aksi API `requestPayout` (token driver, min
  Rp10.000, tidak boleh melebihi saldo) dan melihat `myLedger`.
  FINANCE menyetujui, lalu menandai sudah transfer wajib dengan bukti
  transfer (tautan/catatan). Transfer uangnya sendiri dilakukan manual di
  luar sistem; dashboard hanya mencatat.

## Keamanan

- Kode OTP serah-terima tidak pernah dikirim ke dashboard admin maupun driver.
- KTP tampil ter-mask di daftar; detail penuh hanya SUPER_ADMIN/SUPPORT.
- Semua aksi sensitif masuk audit log (aktor, peran, sebelum, sesudah).
- API Android v2 tidak berubah kontraknya; aksi baru bersifat tambahan.
