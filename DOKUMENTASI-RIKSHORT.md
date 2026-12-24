# RikShort Wenak — Dokumentasi Backend

Kredit pengembang: **RikTech IT Solutions**.

Backend: `api/rikshort.js` di project Vercel chat-app.
Halaman iklan: `iklan-rikshort.html` di repo jasa, live di
https://riktech.vercel.app/iklan-rikshort.html

## Kontrak API

`POST https://chat-app-sigma-pearl.vercel.app/api/rikshort`
Body JSON `{action, token?, ...}`. Respons JSON `{ok:true, ...}` atau
`{ok:false, error:"..."}` dengan HTTP 200/4xx/5xx wajar.
Token sesi dikirim di body (`token`), berlaku 90 hari, disimpan ter-hash
(sha256) di server. Password disimpan scrypt + salt.

| Action | Auth | Keterangan |
|---|---|---|
| `ping` | – | `{ok, version:4, paidVipPermanent, adminReset, upload}` |
| `config` | – | `{ok, config}` — config publik |
| `register` `{name,email,password}` | – | `{ok, token, user}`; password min. 6 |
| `login` `{email,password}` | – | `{ok, token, user}`; akun banned ditolak |
| `me` | user | `{ok, user, config}`; tetap jalan saat maintenance |
| `feed` | user | `{ok, videos, user, config}`; hanya video published, terbaru dulu |
| `like` `{videoId}` | user | toggle → `{ok, liked, likes}` |
| `bookmark` `{videoId}` | user | toggle → `{ok, bookmarked}` |
| `ads/start` | user | `{ok, sessionId, adUrl, minSeconds, adsCount, adsTarget}`; error 429 + `retryAfterSec` bila cooldown / batas harian |
| `ads/complete` `{sessionId, idempotencyKey}` | user | validasi durasi min., cooldown, batas harian, idempotency → `{ok, adsCount, adsTarget, user}` (+ `duplicate:true` bila key sama dikirim ulang) |
| `vip/order_create` | user | `{ok, order}`; order PENDING yang belum kedaluwarsa (24 jam) dikembalikan apa adanya |
| `vip/orders` | user | `{ok, orders}` milik user, terbaru dulu |
| `admin/upload_token` `{kind, filename, contentType, size}` | admin | client token Vercel Blob terbatas 60 menit; kind `video` maks 200 MB / `image` maks 10 MB, pathname `rikshort/videos/...` atau `rikshort/thumbs/...` |
| `admin/upload_delete` `{url}` | admin | hapus blob publik di bawah prefix `rikshort/` saja |
| `admin/dashboard` | admin | `{ok, stats}` |
| `admin/videos` | admin | semua video termasuk draft, `url` selalu ada |
| `admin/video_save` `{video:{...}}` | admin | `id` kosong = baru; `{ok, video}` |
| `admin/video_delete` `{videoId}` | admin | hapus video |
| `admin/users` `{q?}` | admin | cari nama/email, maks. 500 |
| `admin/user_action` `{userId, op, days?, count?}` | admin | op: `vip_grant`, `vip_revoke`, `ads_reset`, `ads_set`, `ban`, `unban` |
| `admin/orders` | admin | semua order + `userEmail`/`userName` |
| `admin/order_verify` `{orderId, approve}` | admin | approve → PAID + VIP metode PAID; reject → REJECTED |
| `admin/config_save` `{config:{...}}` | admin | validasi rentang, lihat di bawah |
| `payment_webhook` `{orderId, status, secret}` | secret env | lihat bagian webhook |

Objek `user`:
`{id, name, email, role:"USER"|"ADMIN", vipActive, vipExpiresAt, vipMethod:""|"ADS_50"|"PAID"|"MANUAL", adsCount, adsTarget, banned, created}`
(`vipExpiresAt`/`created` = epoch ms; `vipExpiresAt` null bila belum pernah VIP.)

Objek video di `feed`:
`{id, title, description, category, episode, access:"FREE"|"VIP", locked, url, thumbnailUrl, thumbnailData, published, likes, liked, bookmarked, created}`
Video VIP untuk non-VIP non-admin: `locked:true` dan `url:""` — URL asli
tidak pernah dikirim ke klien yang tidak berhak.

Objek `order`: `{id, amount, days, status:"PENDING"|"PAID"|"REJECTED"|"EXPIRED", created, expiresAt, instructions}`.
Order PENDING lewat 24 jam otomatis menjadi EXPIRED saat dibaca.

Objek `config`:
`{adsTarget, vipPrice, vipDays, adCooldownSec, adDailyCap, adMinSeconds, maintenance, adPageUrl, paymentInstructions}`
Default: adsTarget 50, vipPrice 25000, vipDays 30 (hanya VIP iklan/manual), adCooldownSec 60,
adDailyCap 20, adMinSeconds 15, maintenance false,
adPageUrl https://riktech.vercel.app/iklan-rikshort.html.
Validasi `admin/config_save`: vipPrice 20000–30000, adsTarget 1–1000,
vipDays 1–365, adCooldownSec 0–3600, adDailyCap 1–500,
adMinSeconds 0–300, adPageUrl harus http(s).

## Aturan VIP dari iklan

- `ads/start` membuat sesi server-side dengan waktu mulai; `ads/complete`
  menolak bila durasi < `adMinSeconds`, masih cooldown sejak complete
  terakhir, atau batas harian (zona Asia/Jakarta) tercapai.
- `idempotencyKey` yang sama dikirim ulang tidak menambah count
  (balasan `duplicate:true` dengan adsCount yang sama).
- Saat `adsCount` mencapai `adsTarget`: VIP aktif `vipDays` hari metode
  `ADS_50`. Count **tidak** direset. Bila user sudah VIP (bayar/manual),
  masa aktif diperpanjang `vipDays` dan metode tidak berubah.
- Reward hanya sekali per siklus (`adsRewardedForCount`): setelah VIP
  kedaluwarsa, count ≥ target **tidak** auto-reaktif. Admin memakai
  `ads_reset` (count 0, flag reward dibersihkan) agar user bisa
  mengumpulkan iklan lagi untuk VIP berikutnya. `ads_set` ke bawah
  target juga membersihkan flag reward.

## Maintenance & ban

- `maintenance:true` → user non-admin ditolak di `feed`, `ads/start`,
  `ads/complete`, `vip/order_create` (error mengandung kata
  "maintenance", HTTP 503). `me`/`config` tetap jalan agar aplikasi
  menampilkan layar maintenance; admin tetap bisa semua.
- User banned: login ditolak dan semua API user ditolak (HTTP 403).
  Akun admin tidak dapat diban.

## Login admin

- Email: `admin@rikshortwenak.app`
- Password: nilai env `ADMIN_PASSWORD` di project Vercel chat-app
  (password yang sama dengan admin Rik Free Chat; tidak ditulis di kode
  atau dokumen ini).
- Akun admin dibuat otomatis pada login pertama dengan password env yang
  cocok; login berikutnya memastikan role tetap ADMIN dan hash password
  mengikuti env (rotasi password = ganti env lalu login).
- Untuk email admin, hanya password env yang diterima. Bila env
  `ADMIN_PASSWORD` kosong/dihapus, admin tidak bisa login.
- Email admin tidak dapat dipakai untuk `register` biasa.

## Penyimpanan & batas

- Data (user, video metadata, order, sesi, config) disimpan di Redis
  gratis yang sama lewat `/api/rikstore` (env `RIKSTORE_URL` /
  `RIKSTORE_KEY`), namespace kunci `rikshort:`. Ini penyimpanan
  key-value kecil — **bukan** tempat file video.
- Video diputar dari **URL** (`video.url`, wajib http(s) bila published).
  File video besar tidak boleh diunggah ke Redis.
- Project chat-app memiliki env `BLOB_READ_WRITE_TOKEN` (Vercel Blob
  tersedia), tetapi kontrak API v1 **belum** punya endpoint upload.
  Jalur saat ini: unggah file video ke Vercel Blob lewat dashboard
  Vercel (Storage → Blob) atau hosting file lain, lalu tempel URL
  publiknya di form video admin. Endpoint upload dari aplikasi bisa
  ditambahkan nanti memakai token Blob yang sudah ada.
- `thumbnailData` (base64 gambar) dibatasi maks. ~250KB per video;
  untuk thumbnail lebih besar pakai `thumbnailUrl`.
- Daftar admin dibatasi 500 baris per panggilan; index internal dibaca
  maks. 2000 entri terakhir. Cukup untuk skala awal; bila user/video
  sudah ribuan, perlu paginasi/indeks yang lebih serius.

## Webhook pembayaran

`payment_webhook` hanya diproses bila env `RIKSHORT_WEBHOOK_SECRET`
terpasang di project chat-app dan `secret` yang dikirim cocok.
Tanpa env itu, balasannya `ok:false, error:"webhook belum dikonfigurasi"`
(HTTP 501) — tidak ada pembayaran yang dianggap lunas secara palsu.
Status diterima: `PAID`/`SUCCESS`/`SETTLED`/`SETTLEMENT` → order PAID +
VIP metode PAID; `FAILED`/`REJECTED`/`EXPIRED`/`CANCELLED`/`DENY` →
order REJECTED (bila masih PENDING). Verifikasi manual admin lewat
`admin/order_verify` selalu tersedia tanpa webhook.

## Memasang tag iklan Adsterra nanti

1. Di dashboard Adsterra, buat unit iklan (native banner / banner) untuk
   website/domain `riktech.vercel.app` (halaman iklannya
   `/iklan-rikshort.html`). Tag harus milik domain ini — jangan memakai
   tag website lain.
2. Buka `iklan-rikshort.html` di repo jasa, cari komentar
   `TEMPEL TAG ADSTERRA DI SINI` di dalam `div#slot-iklan`.
3. Tempel tag Adsterra di situ, menggantikan teks placeholder
   "Ruang iklan". Commit, push, tunggu deploy Vercel.
4. URL halaman tidak berubah, jadi `adPageUrl` di config tidak perlu
   diubah. Aplikasi membuka halaman ini saat `ads/start` dan server
   menghitung durasi minimum (`adMinSeconds`) sebelum `ads/complete`
   diterima.
5. Halaman iklan sengaja bersih: label "Iklan", kredit
   "RikTech IT Solutions", tanpa ajakan untuk mengklik iklan.


## VIP permanen berbayar

Order pembayaran yang diverifikasi admin (atau webhook sah) memberi VIP permanen: `vipPermanent=true`, `vipExpiresAt=null`, metode `PAID`, sekali bayar (default Rp25.000), bukan bulanan. Cabut VIP manual admin tetap mencabutnya. Jalur 50 iklan dan pemberian manual tetap bermasa aktif `vipDays` hari dari config.

## Reset password admin

`admin_reset_password` menerima token setup sekali pakai + password baru
(minimal 8 karakter). Hanya hash SHA-256 token yang disimpan di Redis
(`rikshort:admin-reset`), kedaluwarsa 30 menit, sekali pakai lalu hangus,
maksimal 5 percobaan token salah. Password baru disimpan sebagai hash
scrypt+salt di `rikshort:admin-password` dan menjadi password
`admin@rikshortwenak.app` menggantikan env `ADMIN_PASSWORD` khusus
RikShort (password aplikasi lain tidak berubah). Reset mencabut semua sesi
admin lama lewat `rikshort:session-epoch:<userId>`. Halaman reset:
`https://riktech.vercel.app/rikshort-reset.html?token=...` (repo jasa).
Token diterbitkan operator; tautan hanya dikirim ke pemilik lewat chat
pribadi, tidak pernah di-commit.


## Upload video/foto (Vercel Blob)

Panel admin aplikasi punya tombol **Upload Video dari Galeri** (maks
200 MB) dan **Upload Foto Thumbnail** (maks 10 MB). Alurnya protokol
client upload resmi `@vercel/blob`: aplikasi meminta
`admin/upload_token` (khusus role ADMIN, divalidasi server), backend
menerbitkan client token terbatas — pathname di bawah `rikshort/`, tipe
konten persis, ukuran maksimum, kedaluwarsa 60 menit — memakai
`generateClientTokenFromReadWriteToken` dengan env
`BLOB_READ_WRITE_TOKEN` yang **tidak pernah dikirim ke aplikasi**. File
lalu di-PUT aplikasi langsung ke `https://vercel.com/api/blob/` dengan
progress persen nyata; URL hasil upload terisi otomatis ke form video.
Tempel URL manual tetap bisa.

Catatan jujur: URL Blob hasil upload bersifat **publik** — siapa pun yang
tahu tautannya bisa membukanya. Feed tetap tidak mengirim URL video VIP
ke non-VIP, tetapi tautan yang tersebar di luar aplikasi hanya bisa
ditarik dengan menghapus file-nya (`admin/upload_delete`).
