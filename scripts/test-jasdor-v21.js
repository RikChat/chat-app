// Uji Jasdor v2.1 in-memory: foto chat + polling notifikasi (data asli tidak disentuh).
// Jalankan: node scripts/test-jasdor-v21.js
const assert = require("assert");
const crypto = require("crypto");
const chatLib = require("../api/jasdor-chat-lib");

const store = new Map();
const getJSON = async (k) => (store.has(k) ? JSON.parse(store.get(k)) : null);
const setJSON = async (k, v) => { store.set(k, JSON.stringify(v)); };
const now = () => Date.now();
const rid = (n) => crypto.randomBytes(n).toString("hex");
const clean = (s, n) => String(s || "").trim().slice(0, n || 300);
const C = (id) => "jasdor:chat:" + id;
function normalizeOrder(o) {
  o.statusV2 = o.statusV2 || "SEARCHING_DRIVER";
  if (!Array.isArray(o.skippedDriverIds)) o.skippedDriverIds = [];
  o.radarExpiresAtEpochMs = o.radarExpiresAtEpochMs || now() + 600000;
  return o;
}
chatLib.init({ getJSON, setJSON, now, rid, clean, C, normalizeOrder });

let passed = 0;
const eq = (a, b, label) => { assert.strictEqual(a, b, label + ": " + a + " !== " + b); passed++; console.log("  ok", label, "=", a); };
const ok = (v, label) => { assert.ok(v, label); passed++; console.log("  ok", label); };
const rejects = async (fn, label) => {
  try { await fn(); assert.fail(label + " seharusnya ditolak"); }
  catch (e) { passed++; console.log("  ok ditolak:", label, "-", e.message); }
};

// JPEG 1x1 valid.
const jpeg1x1 = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAUAQEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AvwH/2Q==";

(async () => {
  const customer = { id: "cust1", role: "customer", name: "Customer Tes" };
  const driver = { id: "drv1", role: "driver", name: "Driver Tes", online: true };
  const order = { id: "ord1", category: "Titip Belanja", statusV2: "BUYING",
    customerId: "cust1", customerName: "Customer Tes",
    driverId: "drv1", driverName: "Driver Tes", created: now(), updated: now() };

  // Pesan lama format v1 (tanpa type) tetap terbaca + meta backfill.
  await setJSON(C("ord1"), [{ id: "lama1", fromId: "cust1", fromRole: "customer",
    fromName: "Customer Tes", text: "Halo Mas", ts: now() - 60000 }]);
  const metaLama = await chatLib.getChatMeta("ord1");
  eq(metaLama.lastId, "lama1", "meta backfill dari chat lama");
  eq(metaLama.preview, "Halo Mas", "preview chat lama");

  // Kirim foto + caption oleh driver.
  const r1 = await chatLib.appendChatMessage(order, driver,
    { image: jpeg1x1, text: "Barangnya yang ini ya kak" });
  eq(r1.message.type, "image", "type pesan foto");
  eq(r1.messages.length, 2, "chat lama + foto");
  eq(r1.messages[0].text, "Halo Mas", "pesan lama utuh");
  const meta = await chatLib.getChatMeta("ord1");
  eq(meta.lastType, "image", "meta lastType image");
  eq(meta.preview, "Foto: Barangnya yang ini ya kak", "meta preview foto+caption");

  // Teks biasa tetap jalan, type text.
  const r2 = await chatLib.appendChatMessage(order, customer, { text: "Iya betul Mas" });
  eq(r2.message.type, "text", "type pesan teks");
  eq(r2.messages.length, 3, "tiga pesan");

  // Validasi gambar.
  await rejects(() => chatLib.appendChatMessage(order, driver,
    { image: "data:image/jpeg;base64," + Buffer.from("bukan gambar").toString("base64") }),
    "magic bytes palsu");
  await rejects(() => chatLib.appendChatMessage(order, driver,
    { image: "data:text/plain;base64,aGVsbG8=" }), "tipe bukan gambar");
  const big = Buffer.alloc(chatLib.MAX_IMAGE_BYTES + 1);
  big[0] = 0xff; big[1] = 0xd8; big[2] = 0xff;
  await rejects(() => chatLib.appendChatMessage(order, driver,
    { image: "data:image/jpeg;base64," + big.toString("base64") }), "foto >350KB");
  await rejects(() => chatLib.appendChatMessage(order, driver, { text: "  " }), "pesan kosong");
  const after = (await getJSON(C("ord1"))).length;
  eq(after, 3, "pesan ditolak tidak tersimpan");

  // Polling customer: order sendiri + meta chat terakhir (dari dirinya).
  const pollCust = await chatLib.pollSnapshot(customer, [order]);
  eq(pollCust.items.length, 1, "poll customer 1 item");
  eq(pollCust.items[0].chat.lastFromId, "cust1", "poll chat terakhir customer");
  eq(pollCust.items[0].radar, false, "poll customer bukan radar");

  // Polling driver online: order sendiri + order radar baru; yang dilewati tidak tampil.
  const radarOrder = { id: "ord2", category: "Beli Makanan", statusV2: "SEARCHING_DRIVER",
    customerId: "cust2", customerName: "Customer Lain", driverId: null,
    created: now(), updated: now(), skippedDriverIds: [],
    radarExpiresAtEpochMs: now() + 600000 };
  const skippedOrder = { ...radarOrder, id: "ord3", skippedDriverIds: ["drv1"] };
  const expiredOrder = { ...radarOrder, id: "ord4", radarExpiresAtEpochMs: now() - 1000 };
  const pollDrv = await chatLib.pollSnapshot(driver, [order, radarOrder, skippedOrder, expiredOrder]);
  eq(pollDrv.items.length, 2, "poll driver: order sendiri + 1 radar");
  ok(pollDrv.items.some((i) => i.orderId === "ord2" && i.radar), "radar ord2 tampil");
  ok(!pollDrv.items.some((i) => i.orderId === "ord3"), "order dilewati tidak tampil");
  ok(!pollDrv.items.some((i) => i.orderId === "ord4"), "order kedaluwarsa tidak tampil");

  // Driver offline: tidak ada radar.
  const pollOff = await chatLib.pollSnapshot({ ...driver, online: false }, [order, radarOrder]);
  eq(pollOff.items.length, 1, "driver offline tanpa radar");

  // Pihak ketiga tidak melihat order/chat orang lain di polling.
  const stranger = { id: "cust9", role: "customer", name: "Orang Lain" };
  const pollStranger = await chatLib.pollSnapshot(stranger, [order]);
  eq(pollStranger.items.length, 0, "pihak ketiga kosong");

  console.log("\nSemua uji Jasdor v2.1 lulus:", passed, "assert");
})().catch((e) => { console.error("GAGAL:", e); process.exit(1); });
