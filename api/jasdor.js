// Jasdor (Jasa Order / "Mas Tulung Mas") — backend online siap pakai.
// Fungsi terpisah di project Rik Free Chat supaya bisa memakai penyimpanan
// Redis gratis yang sama lewat /api/rikstore, namespace kunci "jasdor:".
// Akun customer/driver, order, status, nota, konfirmasi selisih, chat,
// rating, pendapatan, dan koordinat GPS tersimpan nyata di server.
const crypto = require("crypto");

const STORE_URL = process.env.RIKSTORE_URL || "https://anonchat-prochat.vercel.app/api/rikstore";
const now = () => Date.now();
const sha = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");
const rid = (n) => crypto.randomBytes(n).toString("hex");

async function store(op, key, value) {
  const res = await fetch(STORE_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-rikstore-key": process.env.RIKSTORE_KEY || "" },
    body: JSON.stringify({ op, key, value }),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error("penyimpanan gagal: HTTP " + res.status);
  return res.json();
}
const getJSON = async (k) => { const r = await store("get", k); try { return r.value ? JSON.parse(r.value) : null; } catch { return null; } };
const setJSON = (k, v) => store("set", k, JSON.stringify(v));

const U = (id) => "jasdor:user:" + id;
const O = (id) => "jasdor:order:" + id;
const C = (id) => "jasdor:chat:" + id;
const INDEX_ORDERS = "jasdor:orders:index";

function hashPassword(password, salt) {
  return crypto.scryptSync(String(password), salt, 64).toString("hex");
}
const meOut = (u) => ({
  id: u.id, role: u.role, name: u.name, phone: u.phone || "", email: u.email || "",
  vehicle: u.vehicle || "", plate: u.plate || "", online: !!u.online,
  lat: u.lat ?? null, lng: u.lng ?? null, ratingAvg: u.ratingAvg || 0, ratingCount: u.ratingCount || 0,
  created: u.created,
});
async function makeSession(userId) {
  const token = rid(32);
  await setJSON("jasdor:session:" + sha(token), { userId, exp: now() + 90 * 24 * 3600 * 1000 });
  return token;
}
async function auth(body) {
  if (!body.token) return null;
  const s = await getJSON("jasdor:session:" + sha(body.token));
  if (!s || s.exp < now()) return null;
  return getJSON(U(s.userId));
}
const normId = (s) => String(s || "").trim().toLowerCase().replace(/[\s-]/g, "");
const clean = (s, n) => String(s || "").trim().slice(0, n || 300);
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : null; };

function haversineKm(aLat, aLng, bLat, bLng) {
  if ([aLat, aLng, bLat, bLng].some((v) => v == null)) return null;
  const R = 6371, dLat = (bLat - aLat) * Math.PI / 180, dLng = (bLng - aLng) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * Math.PI / 180) * Math.cos(bLat * Math.PI / 180) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(a)) * 10) / 10;
}
// Ongkos jasa: dasar per kategori + per km jarak garis lurus, dibulatkan Rp500.
const BASE_FEE = { "Beli Makanan": 8000, "Titip Belanja": 10000, "Antar Barang": 10000, "Jasa Antre": 15000, "Urus Dokumen": 20000, "Bantuan Bebas": 12000 };
function serviceFee(category, km) {
  const base = BASE_FEE[category] || 10000;
  const dist = km == null ? 2 : km;
  return Math.round((base + dist * 2500) / 500) * 500;
}

const orderOut = (o, viewer) => ({
  id: o.id, category: o.category, description: o.description,
  outOfStock: o.outOfStock, estimatePrice: o.estimatePrice,
  pickupAddress: o.pickupAddress, pickupNote: o.pickupNote,
  destAddress: o.destAddress, destNote: o.destNote || "",
  pickupLat: o.pickupLat, pickupLng: o.pickupLng, destLat: o.destLat, destLng: o.destLng,
  distanceKm: o.distanceKm, serviceFee: o.serviceFee, payment: o.payment,
  status: o.status, customerId: o.customerId, customerName: o.customerName,
  driverId: o.driverId || null, driverName: o.driverName || "",
  driverLat: o.driverLat ?? null, driverLng: o.driverLng ?? null, driverLocAt: o.driverLocAt || null,
  actualPrice: o.actualPrice ?? null, notaPhoto: o.notaPhoto || "",
  notaConfirmed: !!o.notaConfirmed, rating: o.rating || 0, review: o.review || "",
  created: o.created, updated: o.updated,
  distanceFromDriverKm: viewer && viewer.role === "driver"
    ? haversineKm(viewer.lat, viewer.lng, o.pickupLat, o.pickupLng) : null,
});

async function loadOrders() {
  const ids = (await getJSON(INDEX_ORDERS)) || [];
  const out = [];
  for (const id of ids.slice(0, 200)) {
    const o = await getJSON(O(id));
    if (o) out.push(o);
  }
  return out;
}
async function saveOrder(o) {
  o.updated = now();
  await setJSON(O(o.id), o);
}

const STATUSES = ["MENCARI_DRIVER", "MENUJU_LOKASI", "DIKERJAKAN", "MENUJU_ALAMAT", "SELESAI", "DIBATALKAN"];

module.exports = async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return res.status(405).json({ ok: false, error: "method tidak didukung" });
  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = {}; } }
  body = body || {};
  const action = body.action || "";
  const fail = (msg, code) => res.status(code || 400).json({ ok: false, error: msg });
  const ok = (data) => res.status(200).json(Object.assign({ ok: true }, data || {}));

  try {
    if (action === "ping") return ok({ app: "jasdor", time: now() });

    if (action === "register") {
      const role = body.role === "driver" ? "driver" : "customer";
      const name = clean(body.name, 80);
      const identity = normId(body.identity);
      const password = String(body.password || "");
      if (name.length < 3) return fail("Nama minimal 3 huruf.");
      if (identity.length < 6) return fail("Nomor HP / email tidak valid.");
      if (password.length < 6) return fail("Password minimal 6 karakter.");
      if (role === "driver") {
        if (clean(body.ktp, 20).length < 10) return fail("Nomor KTP tidak valid.");
        if (!clean(body.vehicle, 40)) return fail("Jenis kendaraan wajib diisi.");
        if (!clean(body.plate, 15)) return fail("Plat nomor wajib diisi.");
      }
      const key = "jasdor:identity:" + role + ":" + sha(identity);
      if (await getJSON(key)) return fail("Nomor HP / email ini sudah terdaftar sebagai " + role + ". Silakan masuk.");
      const salt = rid(16);
      const user = {
        id: rid(8), role, name,
        phone: identity.includes("@") ? "" : identity,
        email: identity.includes("@") ? identity : "",
        ktp: role === "driver" ? clean(body.ktp, 20) : "",
        vehicle: role === "driver" ? clean(body.vehicle, 40) : "",
        plate: role === "driver" ? clean(body.plate, 15).toUpperCase() : "",
        salt, passHash: hashPassword(password, salt),
        online: false, lat: null, lng: null, ratingAvg: 0, ratingCount: 0, created: now(),
      };
      await setJSON(U(user.id), user);
      await setJSON(key, { userId: user.id });
      const token = await makeSession(user.id);
      return ok({ token, user: meOut(user) });
    }

    if (action === "login") {
      const role = body.role === "driver" ? "driver" : "customer";
      const identity = normId(body.identity);
      const rec = await getJSON("jasdor:identity:" + role + ":" + sha(identity));
      if (!rec) return fail("Akun tidak ditemukan. Silakan daftar dulu.", 404);
      const user = await getJSON(U(rec.userId));
      if (!user || hashPassword(String(body.password || ""), user.salt) !== user.passHash) {
        return fail("Password salah.", 401);
      }
      const token = await makeSession(user.id);
      return ok({ token, user: meOut(user) });
    }

    const me = await auth(body);
    if (!me) return fail("Sesi berakhir, silakan masuk lagi.", 401);

    if (action === "me") return ok({ user: meOut(me) });

    if (action === "setOnline") {
      if (me.role !== "driver") return fail("Hanya driver.");
      me.online = !!body.online;
      if (num(body.lat) != null) { me.lat = num(body.lat); me.lng = num(body.lng); }
      await setJSON(U(me.id), me);
      return ok({ user: meOut(me) });
    }

    if (action === "updateLocation") {
      const lat = num(body.lat), lng = num(body.lng);
      if (lat == null || lng == null) return fail("Koordinat tidak valid.");
      me.lat = lat; me.lng = lng;
      await setJSON(U(me.id), me);
      // Posisi driver pada order aktif ikut diperbarui untuk tracking customer.
      if (me.role === "driver") {
        const orders = await loadOrders();
        for (const o of orders) {
          if (o.driverId === me.id && !["SELESAI", "DIBATALKAN"].includes(o.status)) {
            o.driverLat = lat; o.driverLng = lng; o.driverLocAt = now();
            await saveOrder(o);
          }
        }
      }
      return ok({ user: meOut(me) });
    }

    if (action === "createOrder") {
      if (me.role !== "customer") return fail("Hanya customer yang bisa membuat order.");
      const category = clean(body.category, 40) || "Bantuan Bebas";
      const description = clean(body.description, 600);
      if (description.length < 5) return fail("Deskripsi tugas minimal 5 huruf.");
      const pickupAddress = clean(body.pickupAddress, 200);
      const destAddress = clean(body.destAddress, 200);
      if (!pickupAddress) return fail("Alamat beli/jemput wajib diisi.");
      if (!destAddress) return fail("Alamat tujuan wajib diisi.");
      const pickupLat = num(body.pickupLat), pickupLng = num(body.pickupLng);
      const destLat = num(body.destLat), destLng = num(body.destLng);
      const distanceKm = haversineKm(pickupLat, pickupLng, destLat, destLng);
      const order = {
        id: rid(7), category, description,
        outOfStock: clean(body.outOfStock, 60) || "Chat dulu",
        estimatePrice: Math.max(0, Math.round(num(body.estimatePrice) || 0)),
        pickupAddress, pickupNote: clean(body.pickupNote, 200),
        destAddress, destNote: clean(body.destNote, 200),
        pickupLat, pickupLng, destLat, destLng,
        distanceKm, serviceFee: serviceFee(category, distanceKm),
        payment: ["Tunai/COD", "Transfer", "E-Wallet"].includes(body.payment) ? body.payment : "Tunai/COD",
        status: "MENCARI_DRIVER", customerId: me.id, customerName: me.name,
        driverId: null, driverName: "", driverLat: null, driverLng: null, driverLocAt: null,
        actualPrice: null, notaPhoto: "", notaConfirmed: false, rating: 0, review: "",
        created: now(), updated: now(),
      };
      await setJSON(O(order.id), order);
      const ids = (await getJSON(INDEX_ORDERS)) || [];
      ids.unshift(order.id);
      await setJSON(INDEX_ORDERS, ids.slice(0, 500));
      return ok({ order: orderOut(order, me) });
    }

    if (action === "listOrders") {
      const orders = await loadOrders();
      let mine;
      if (me.role === "customer") mine = orders.filter((o) => o.customerId === me.id);
      else mine = orders.filter((o) => o.driverId === me.id || (o.status === "MENCARI_DRIVER" && me.online));
      return ok({ orders: mine.map((o) => orderOut(o, me)), user: meOut(me) });
    }

    if (action === "getOrder") {
      const o = await getJSON(O(clean(body.orderId, 40)));
      if (!o) return fail("Order tidak ditemukan.", 404);
      return ok({ order: orderOut(o, me) });
    }

    if (action === "acceptOrder") {
      if (me.role !== "driver") return fail("Hanya driver.");
      const o = await getJSON(O(clean(body.orderId, 40)));
      if (!o) return fail("Order tidak ditemukan.", 404);
      if (o.status !== "MENCARI_DRIVER") return fail("Order sudah diambil driver lain.");
      o.driverId = me.id; o.driverName = me.name;
      o.driverLat = me.lat; o.driverLng = me.lng; o.driverLocAt = now();
      o.status = "MENUJU_LOKASI";
      await saveOrder(o);
      return ok({ order: orderOut(o, me) });
    }

    if (action === "updateStatus") {
      const o = await getJSON(O(clean(body.orderId, 40)));
      if (!o) return fail("Order tidak ditemukan.", 404);
      const status = clean(body.status, 30);
      if (!STATUSES.includes(status)) return fail("Status tidak dikenal.");
      if (status === "DIBATALKAN") {
        if (o.customerId !== me.id && o.driverId !== me.id) return fail("Bukan order Anda.", 403);
      } else {
        if (me.role !== "driver" || o.driverId !== me.id) return fail("Hanya driver order ini.", 403);
      }
      o.status = status;
      await saveOrder(o);
      return ok({ order: orderOut(o, me) });
    }

    if (action === "submitNota") {
      if (me.role !== "driver") return fail("Hanya driver.");
      const o = await getJSON(O(clean(body.orderId, 40)));
      if (!o || o.driverId !== me.id) return fail("Order tidak ditemukan.", 404);
      const actual = Math.round(num(body.actualPrice) || 0);
      if (actual < 0) return fail("Harga asli tidak valid.");
      o.actualPrice = actual;
      const photo = String(body.notaPhoto || "");
      if (photo) {
        if (photo.length > 900000) return fail("Foto nota terlalu besar, coba foto lebih kecil.");
        o.notaPhoto = photo;
      }
      o.notaConfirmed = actual === o.estimatePrice;
      if (o.status === "DIKERJAKAN" || o.status === "MENUJU_LOKASI") o.status = "MENUJU_ALAMAT";
      await saveOrder(o);
      return ok({ order: orderOut(o, me) });
    }

    if (action === "confirmNota") {
      if (me.role !== "customer") return fail("Hanya customer.");
      const o = await getJSON(O(clean(body.orderId, 40)));
      if (!o || o.customerId !== me.id) return fail("Order tidak ditemukan.", 404);
      o.notaConfirmed = true;
      await saveOrder(o);
      return ok({ order: orderOut(o, me) });
    }

    if (action === "rateOrder") {
      if (me.role !== "customer") return fail("Hanya customer.");
      const o = await getJSON(O(clean(body.orderId, 40)));
      if (!o || o.customerId !== me.id) return fail("Order tidak ditemukan.", 404);
      const rating = Math.min(5, Math.max(1, Math.round(num(body.rating) || 5)));
      o.rating = rating; o.review = clean(body.review, 300);
      await saveOrder(o);
      if (o.driverId) {
        const d = await getJSON(U(o.driverId));
        if (d) {
          const total = (d.ratingAvg || 0) * (d.ratingCount || 0) + rating;
          d.ratingCount = (d.ratingCount || 0) + 1;
          d.ratingAvg = Math.round((total / d.ratingCount) * 10) / 10;
          await setJSON(U(d.id), d);
        }
      }
      return ok({ order: orderOut(o, me) });
    }

    if (action === "listChat") {
      const o = await getJSON(O(clean(body.orderId, 40)));
      if (!o || (o.customerId !== me.id && o.driverId !== me.id)) return fail("Order tidak ditemukan.", 404);
      const msgs = (await getJSON(C(o.id))) || [];
      return ok({ messages: msgs, order: orderOut(o, me) });
    }

    if (action === "sendChat") {
      const o = await getJSON(O(clean(body.orderId, 40)));
      if (!o || (o.customerId !== me.id && o.driverId !== me.id)) return fail("Order tidak ditemukan.", 404);
      const text = clean(body.text, 600);
      if (!text) return fail("Pesan kosong.");
      const msgs = (await getJSON(C(o.id))) || [];
      const msg = { id: rid(6), fromId: me.id, fromRole: me.role, fromName: me.name, text, ts: now() };
      msgs.push(msg);
      await setJSON(C(o.id), msgs.slice(-200));
      return ok({ message: msg, messages: msgs });
    }

    if (action === "earnings") {
      if (me.role !== "driver") return fail("Hanya driver.");
      const orders = (await loadOrders()).filter((o) => o.driverId === me.id && o.status === "SELESAI");
      const startOfDay = new Date(now() + 7 * 3600 * 1000); startOfDay.setUTCHours(0, 0, 0, 0);
      const dayStart = startOfDay.getTime() - 7 * 3600 * 1000;
      const today = orders.filter((o) => o.updated >= dayStart);
      const sum = (list, f) => list.reduce((a, o) => a + f(o), 0);
      return ok({
        todayFee: sum(today, (o) => o.serviceFee || 0),
        todayCount: today.length,
        totalFee: sum(orders, (o) => o.serviceFee || 0),
        totalReimburse: sum(orders, (o) => o.actualPrice || 0),
        totalCount: orders.length,
        orders: orders.map((o) => orderOut(o, me)),
      });
    }

    return fail("Aksi tidak dikenal.");
  } catch (e) {
    return fail("Server bermasalah: " + (e && e.message ? e.message : "tidak diketahui"), 500);
  }
};
