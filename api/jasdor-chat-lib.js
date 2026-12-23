// Jasdor v2.1 — foto chat order + snapshot polling notifikasi lokal.
// Kontrak lama dipertahankan: pesan teks di jasdor:chat:<orderId> tetap
// terbaca; pesan foto dibedakan type:"image" + field image (data URL).
// Meta ringan jasdor:chatmeta:<orderId> dipakai polling notifikasi agar
// tidak perlu memuat seluruh riwayat (termasuk foto) setiap cek.
// Struktur ini siap ditambah FCM nanti: pollSnapshot adalah sumber event
// yang sama yang kelak bisa didorong server lewat push.
let D = null; // dependensi dari jasdor.js
function init(deps) { D = deps; }

const CHAT_META = (id) => "jasdor:chatmeta:" + id;
const MAX_IMAGE_BYTES = 350 * 1024; // foto chat terkompres dari aplikasi <300KB
const MAX_MESSAGES = 200;

function err(message, code) {
  const e = new Error(message);
  e.code = code || 400;
  return e;
}

// Validasi foto chat: hanya JPEG/PNG/WebP data URL, ukuran terbatas,
// dan magic bytes harus cocok dengan tipe yang diklaim.
function validateChatImage(image) {
  const s = String(image || "");
  const m = s.match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/);
  if (!m) throw err("Foto chat harus gambar JPEG, PNG, atau WebP.");
  const buf = Buffer.from(m[2], "base64");
  if (buf.length === 0) throw err("Foto chat kosong.");
  if (buf.length > MAX_IMAGE_BYTES)
    throw err("Foto chat terlalu besar (maksimal 350KB setelah kompres).");
  const magicOk =
    (m[1] === "jpeg" && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) ||
    (m[1] === "png" && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) ||
    (m[1] === "webp" && buf.toString("ascii", 0, 4) === "RIFF" &&
      buf.toString("ascii", 8, 12) === "WEBP");
  if (!magicOk) throw err("Isi berkas bukan gambar yang valid.");
  return { dataUrl: s, bytes: buf.length, mime: "image/" + m[1] };
}

function previewOf(msg) {
  if (!msg) return "";
  if (msg.type === "image") return msg.text ? "Foto: " + msg.text : "Mengirim foto";
  return String(msg.text || "").slice(0, 120);
}

async function saveChatMeta(orderId, msgs) {
  const last = msgs[msgs.length - 1] || null;
  const meta = last ? {
    lastId: last.id, lastFromId: last.fromId, lastFromName: last.fromName,
    lastType: last.type || "text", preview: previewOf(last),
    ts: last.ts, count: msgs.length,
  } : { lastId: "", lastFromId: "", lastFromName: "", lastType: "", preview: "", ts: 0, count: 0 };
  await D.setJSON(CHAT_META(orderId), meta);
  return meta;
}

// Meta chat; order lama belum punya meta -> baca riwayat sekali lalu backfill.
async function getChatMeta(orderId) {
  const meta = await D.getJSON(CHAT_META(orderId));
  if (meta) return meta;
  const msgs = (await D.getJSON(D.C(orderId))) || [];
  if (!msgs.length) return null;
  return saveChatMeta(orderId, msgs);
}

// Tambah pesan teks/foto. Pemanggil (jasdor.js) sudah memastikan me adalah
// customer/driver order ini.
async function appendChatMessage(order, me, body) {
  const text = D.clean(body.text, 600);
  const hasImage = !!(body.image && String(body.image).length);
  let msg;
  if (hasImage) {
    const img = validateChatImage(body.image);
    msg = {
      id: D.rid(6), fromId: me.id, fromRole: me.role, fromName: me.name,
      type: "image", text: D.clean(body.text, 300), image: img.dataUrl, ts: D.now(),
    };
  } else {
    if (!text) throw err("Pesan kosong.");
    msg = {
      id: D.rid(6), fromId: me.id, fromRole: me.role, fromName: me.name,
      type: "text", text, ts: D.now(),
    };
  }
  const msgs = (await D.getJSON(D.C(order.id))) || [];
  msgs.push(msg);
  const kept = msgs.slice(-MAX_MESSAGES);
  await D.setJSON(D.C(order.id), kept);
  await saveChatMeta(order.id, kept);
  return { message: msg, messages: kept };
}

const TERMINAL = ["COMPLETED", "CANCELLED"];

// Snapshot ringan untuk notifikasi lokal (polling foreground + WorkManager).
// Klien membandingkan dengan last-seen tersimpan: pesan chat baru, order
// radar baru (driver online), dan perubahan status order sendiri.
async function pollSnapshot(me, orders) {
  const dayAgo = D.now() - 24 * 3600 * 1000;
  const relevant = [];
  for (const o of orders) {
    D.normalizeOrder(o);
    const mine = me.role === "customer" ? o.customerId === me.id : o.driverId === me.id;
    const radar = me.role === "driver" && !!me.online &&
      o.statusV2 === "SEARCHING_DRIVER" && o.driverId == null &&
      !(o.skippedDriverIds || []).includes(me.id) &&
      (o.radarExpiresAtEpochMs || 0) > D.now();
    if (mine && (!TERMINAL.includes(o.statusV2) || (o.updated || 0) > dayAgo))
      relevant.push({ o, radar: false });
    else if (radar) relevant.push({ o, radar: true });
  }
  const items = [];
  const capped = relevant.slice(0, 30);
  const metas = await Promise.all(capped.map(({ o, radar }) =>
    radar ? Promise.resolve(null) : getChatMeta(o.id).catch(() => null)));
  capped.forEach(({ o, radar }, i) => {
    const meta = metas[i];
    items.push({
      orderId: o.id, category: o.category, statusV2: o.statusV2,
      created: o.created || 0, updated: o.updated || 0,
      customerName: o.customerName || "", driverName: o.driverName || "",
      radar,
      chat: meta && meta.lastId ? {
        lastId: meta.lastId, lastFromId: meta.lastFromId,
        lastFromName: meta.lastFromName, lastType: meta.lastType,
        preview: meta.preview, ts: meta.ts,
      } : null,
    });
  });
  return { serverNow: D.now(), role: me.role, online: !!me.online, items };
}

module.exports = {
  init, validateChatImage, appendChatMessage, getChatMeta, pollSnapshot,
  previewOf, MAX_IMAGE_BYTES, CHAT_META,
};
