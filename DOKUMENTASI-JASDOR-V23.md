# Jasdor v2.3.0 — Loading Ringan, Pusat Notifikasi, Foto Profil, Panggilan Suara

Rilis 24 Desember 2026. Android `com.riktech.jasdor` versi **2.3.0**
(versionCode 7), keystore sama (update in place dari v2.2.0).
APK: https://riktech.vercel.app/jasdor.apk
API: https://chat-app-sigma-pearl.vercel.app/api/jasdor (ping `version: 5`)

## Perbaikan keluhan pengguna

1. **Loading tidak lagi menutupi layar.** Overlay penuh
   "Menghubungi server Jasdor..." hanya tampil saat muat awal tanpa data.
   Refresh/polling 6 detik dan aksi berjalan memakai garis progres tipis di
   atas layar; data lama tetap tampil dan bisa disentuh. Error jaringan
   muncul sebagai pesan kecil (snackbar), tidak memblokir, dan tidak spam
   tiap polling (maksimal sekali per 60 detik). Tombol masuk/daftar memakai
   spinner di tombolnya sendiri.
2. **Kolom chat tidak tertimpa keyboard.** Layar chat memakai `imePadding`
   + `adjustResize`; kolom pesan, tombol foto, dan tombol kirim naik tepat
   di atas keyboard, daftar pesan tetap terlihat.

## Fitur baru

3. **Pusat notifikasi + riwayat + badge.** Ikon lonceng berbadge angka di
   beranda customer dan driver. Riwayat per pengguna di Redis
   `jasdor:notif:<userId>` (maks 100, dedup per marker) untuk chat, order
   radar, perubahan status, dan panggilan tak terjawab/ditolak/gagal.
   Belum dibaca ditandai titik oranye; ketuk membuka order/chat terkait dan
   menandai dibaca; ada "Tandai semua". FCM dan polling mencatat riwayat
   yang sama tanpa dobel.
4. **Foto profil customer + driver.** Unggah/ganti/hapus dari galeri atau
   kamera di halaman Profil; dipotong persegi dan dikompres kecil di HP.
   Backend memvalidasi tipe + magic bytes JPEG/PNG/WebP dan ukuran
   (maks 220 KB). Foto tampil di kepala chat, daftar chat, kartu order,
   tracking, radar, riwayat notifikasi, dan layar panggilan; fallback
   inisial nama. Foto hanya dikirim ke pihak order terkait dan admin.
5. **Suara notifikasi khas Jasdor.** Bunyi orisinal hasil sintesis sendiri
   (bukan aset berhak cipta): `jasdor_notif` untuk chat/order dan dering
   `jasdor_ring` berulang untuk panggilan masuk. Channel terpisah
   `jasdor_chat`, `jasdor_order`, `jasdor_call`, dengan getar; mode senyap
   dan izin notifikasi HP tetap dihormati.
6. **Panggilan suara dalam aplikasi (pilihan T2).** WebRTC audio
   peer-to-peer, tombol telepon di kepala chat dan order aktif untuk kedua
   peran. Signaling backend (`callStart/callAnswer/callIce/callEnd/
   callGet/callIncoming`) hanya antara customer dan driver order aktif;
   pihak ketiga ditolak server; timeout dering 45 detik menjadi
   tak terjawab. FCM data-only prioritas tinggi membangunkan penerima,
   layar panggilan masuk menampilkan foto + nama + angkat/tolak; layar
   berlangsung punya durasi, mute, speaker/earpiece, akhiri. **Nomor HP
   tidak pernah ditampilkan atau dikirim ke lawan bicara.**
   STUN publik saja, tanpa TURN berbayar: pada jaringan NAT ketat
   panggilan bisa gagal tersambung; aplikasi menampilkan pesan jelas
   untuk lanjut lewat chat dan mencatatnya di riwayat.

## Catatan build

- Dependensi WebRTC: `io.github.webrtc-sdk:android:125.6422.07`
  (API `org.webrtc`); native library hanya ARM (`arm64-v8a`,
  `armeabi-v7a`) agar APK tidak membengkak — x86 emulator tidak disertakan.
- Build rilis kali ini dikerjakan manual (aapt2 + kotlinc + d8 +
  zipalign + apksigner, skrip `jasdor/manual-build/build.py`) karena
  daemon Gradle tidak bisa berjalan di sandbox (TCP localhost Java
  diblokir izin `other_tcp`). Hasilnya setara `assembleRelease`:
  dependency persis daftar v2.2 + WebRTC, sertifikat penandatangan sama
  persis dengan v2.2.0, terverifikasi apksigner v2+v3.

## Verifikasi

- Backend lokal: v2.3 38 assert, regresi v2.2 FCM 29, v2.1 23, v4 COD 56.
- Backend live (`scripts/test-jasdor-v23-live.py`): 26 cek lolos dengan
  akun tes — riwayat notif chat/status, unread, mark read satu/semua,
  foto profil tampil ke pihak terkait + foto palsu ditolak, pihak ketiga
  ditolak (order/call), signaling offer/answer/ICE dua arah, panggilan
  kedua ditolak, ditolak tercatat riwayat, order batal tidak bisa
  ditelepon. Order tes dibatalkan; akun tes tertinggal (tidak ada
  endpoint hapus akun). Dua order tes dari run yang berhenti di tengah
  tertinggal berstatus diterima driver tes (tidak masuk radar lagi).
- Android: 25 unit test lolos (termasuk 8 test v2.3) + 5 render
  komponen Robolectric (beranda badge + garis loading, riwayat
  notifikasi, chat di atas keyboard simulasi, panggilan masuk,
  panggilan berlangsung). Render komponen, bukan tangkapan HP asli.
- Media WebRTC dua perangkat nyata belum terbukti dari server/emulator;
  perlu tes dua HP: buat order, driver terima, customer tekan telepon di
  chat, driver angkat, cek suara dua arah + speaker/mute, lalu ulangi
  arah sebaliknya dan sekali tolak/tidak diangkat.
