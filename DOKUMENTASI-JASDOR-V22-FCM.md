# Jasdor v2.2 — Firebase Cloud Messaging

Notifikasi instan chat/radar/status lewat Firebase project
**jasdor-temanggung** (Android app `com.riktech.jasdor`). Polling lokal v2.1
(foreground 6 detik + WorkManager 15 menit) tetap berjalan sebagai cadangan.

## Cara kerja

- Android: `google-services.json` di `app/`, plugin google-services,
  `firebase-messaging` (BOM 33.5.1). `JasdorFcmService` menerima push saat
  aplikasi tertutup/latar/depan, menampilkan di channel yang sama
  `jasdor_order_chat` (bunyi+getar); ketuk membuka order/chat terkait.
- Token: aplikasi mendaftarkan token FCM perangkat saat login/register dan
  saat token berubah (`registerFcmToken`), melepasnya saat logout
  (`unregisterFcmToken`). Server menyimpan maks 5 perangkat per user di
  Redis `jasdor:fcm:<userId>`.
- Backend: `api/jasdor-fcm-lib.js` mengirim FCM HTTP v1 dengan OAuth2
  service account (JWT RS256, access token di-cache). Kunci service account
  hanya ada di env Vercel `FIREBASE_SERVICE_ACCOUNT_JSON` (encrypted,
  production+preview) — tidak di repo, tidak di Redis.
- Trigger server:
  - pesan chat baru (teks/foto) -> pihak lawan order;
  - order baru / Cari Ulang -> driver online yang berhak radar (tidak
    suspend, tidak terkunci COD, belum melewati order);
  - perubahan status -> pihak lawan: driver ditemukan, nota perlu
    konfirmasi, nota disetujui/ditolak, siap serah-terima, selesai, batal.
- Payload data: `kind` (chat|radar|status), `orderId`, `marker` dedup
  (id pesan / statusV2 / orderId), `statusV2` bila relevan. Kode OTP tidak
  pernah masuk notifikasi.
- Dedup FCM vs polling: aplikasi mencatat marker FCM ke last-seen polling
  dan memakai id notifikasi yang sama (`kind:orderId`), jadi tidak dobel.
- Token mati (UNREGISTERED / token tidak valid) dibersihkan otomatis dari
  Redis. Kegagalan FCM tidak pernah menggagalkan order/chat utama.

## Batas jujur

- Notifikasi instan butuh Google Play services, izin notifikasi
  (Android 13+), dan internet. HP tanpa GMS (mis. sebagian Huawei) tidak
  menerima FCM; polling lokal tetap jadi cadangan di HP tersebut.
- Hemat baterai agresif / aplikasi dipaksa berhenti bisa menunda push.
- Radar 45 detik tetap paling aman dengan aplikasi terbuka; FCM membuat
  order baru jauh lebih cepat sampai, tapi tidak menjamin <45 detik di
  semua kondisi jaringan/baterai.
- Uji kirim ke perangkat nyata hanya bisa dibuktikan di HP yang sudah
  update v2.2.0 dan login; token palsu di uji server ditolak Firebase
  dengan rapi dan dibersihkan.

## Tes HP untuk Tuan Thoriq

1. Update Jasdor v2.2.0 dari https://riktech.vercel.app/jasdor.apk
   (timpa langsung, tanpa uninstall), login customer dan driver
   (dua HP / dua akun), izinkan notifikasi.
2. Tutup aplikasi customer, kirim chat dari driver -> notifikasi chat
   harus muncul nyaris seketika; ketuk -> terbuka chat order itu.
3. Driver online lalu tutup aplikasi driver, buat order dari customer ->
   notifikasi "Order baru masuk radar" di HP driver.
4. Terima order, kirim nota, selesaikan sampai OTP -> customer menerima
   notifikasi driver ditemukan, nota, siap serah-terima, selesai.
