// RikChat Nearby — backend nyata (akun, sekitar, chat 1-1, momen).
// Fungsi terpisah di project Rik Free Chat supaya bisa memakai
// penyimpanan Redis gratis yang sama lewat /api/rikstore, dengan
// namespace kunci "nearby:" sendiri. Data Rik Free Chat tidak disentuh.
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
const delKey = (k) => store("del", k);

const U = (id) => "nearby:user:" + id;
const pairKey = (a, b) => [a, b].sort().join(":");

function hashPassword(password, salt) {
  return crypto.scryptSync(String(password), salt, 64).toString("hex");
}
function pub(u, me) {
  let distanceKm = null;
  if (me && u.lat != null && me.lat != null) {
    const R = 6371, dLa = (u.lat - me.lat) * Math.PI / 180, dLo = (u.lng - me.lng) * Math.PI / 180;
    const a = Math.sin(dLa / 2) ** 2 + Math.cos(me.lat * Math.PI / 180) * Math.cos(u.lat * Math.PI / 180) * Math.sin(dLo / 2) ** 2;
    distanceKm = Math.round(2 * R * Math.asin(Math.sqrt(a)) * 10) / 10;
  }
  return {
    id: u.id, username: u.username, name: u.name, gender: u.gender, city: u.city || "",
    bio: u.bio || "", hue: u.hue, online: now() - (u.lastSeen || 0) < 300000,
    photo: u.photoV ? "https://chat-app-sigma-pearl.vercel.app/api/nearby-photo?id=" + u.id + "&v=" + u.photoV : null,
    lastSeen: u.lastSeen || 0, distanceKm,
  };
}
async function makeSession(userId) {
  const token = rid(32);
  await setJSON("nearby:session:" + sha(token), { userId, exp: now() + 30 * 24 * 3600 * 1000 });
  return token;
}
async function auth(body) {
  if (!body.token) return null;
  const s = await getJSON("nearby:session:" + sha(body.token));
  if (!s || s.exp < now()) return null;
  return getJSON(U(s.userId));
}
async function touch(u) { u.lastSeen = now(); await setJSON(U(u.id), u); }

const APP_VERSION = "1.2.0";
const ANNOUNCEMENTS = [{
  version: APP_VERSION, ts: 1797741600000,
  title: "Fitur baru di RikChat Nearby " + APP_VERSION,
  items: [
    "Tampilan clear baru: bening putih tanpa warna gradien.",
    "Foto profil: pasang, ganti, atau hapus foto profilmu.",
    "Notifikasi: pesan baru, suka, dan komentar momen masuk ke tab Notifikasi.",
    "Pemberitahuan update: info fitur terbaru muncul di sini setiap ada versi baru.",
  ],
}];
async function pushNotif(toId, type, from, text, ref) {
  if (!toId || toId === from.id) return;
  const key = "nearby:notifs:" + toId;
  const list = (await getJSON(key)) || [];
  list.unshift({ id: rid(6), type, fromId: from.id, fromName: from.name,
    fromPhoto: from.photoV ? "https://chat-app-sigma-pearl.vercel.app/api/nearby-photo?id=" + from.id + "&v=" + from.photoV : null,
    fromHue: from.hue, text: String(text || "").slice(0, 140), ref: ref || null, ts: now(), read: false });
  await setJSON(key, list.slice(0, 100));
}
const meOut = (u) => ({ ...pub(u), email: u.email, showNearby: u.showNearby, seenUpdate: u.seenUpdate || "", version: APP_VERSION });

module.exports = async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Access-Control-Allow-Methods", "POST,OPTIONS");
  if (req.method === "OPTIONS") return res.status(204).end();
  const send = (code, obj) => res.status(code).json(obj);
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const op = body.op;
  try {
    if (!process.env.RIKSTORE_KEY) return send(500, { error: "Penyimpanan belum terhubung." });

    if (op === "register") {
      const username = String(body.username || "").trim().toLowerCase();
      const name = String(body.name || "").trim().slice(0, 40);
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      if (!/^[a-z0-9_.]{3,24}$/.test(username)) return send(400, { error: "Username 3-24 karakter: huruf kecil, angka, titik, atau garis bawah." });
      if (!name) return send(400, { error: "Nama wajib diisi." });
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return send(400, { error: "Alamat Gmail tidak valid." });
      if (password.length < 6) return send(400, { error: "Kata sandi minimal 6 karakter." });
      if (await getJSON("nearby:username:" + username)) return send(409, { error: "Username sudah dipakai, coba yang lain." });
      if (await getJSON("nearby:email:" + sha(email))) return send(409, { error: "Gmail ini sudah terdaftar, silakan masuk." });
      const salt = rid(16);
      const u = {
        id: rid(8), username, name, email, salt, passHash: hashPassword(password, salt),
        gender: ["pria", "wanita"].includes(body.gender) ? body.gender : "pria",
        city: String(body.city || "").trim().slice(0, 40), bio: "",
        hue: Math.floor(Math.random() * 360), lat: null, lng: null, showNearby: true,
        blocked: [], reports: 0, lastSeen: now(), created: now(),
      };
      await setJSON(U(u.id), u);
      await setJSON("nearby:username:" + username, { id: u.id });
      await setJSON("nearby:email:" + sha(email), { id: u.id });
      const idx = (await getJSON("nearby:index")) || [];
      if (!idx.includes(u.id)) { idx.push(u.id); await setJSON("nearby:index", idx); }
      const token = await makeSession(u.id);
      return send(200, { ok: true, token, me: meOut(u) });
    }

    if (op === "login") {
      const ident = String(body.ident || "").trim().toLowerCase();
      const ref = ident.includes("@")
        ? await getJSON("nearby:email:" + sha(ident))
        : await getJSON("nearby:username:" + ident);
      const u = ref ? await getJSON(U(ref.id)) : null;
      if (!u || hashPassword(body.password || "", u.salt) !== u.passHash)
        return send(401, { error: "Username/Gmail atau kata sandi salah." });
      await touch(u);
      const token = await makeSession(u.id);
      return send(200, { ok: true, token, me: meOut(u) });
    }

    const me = await auth(body);
    if (!me) return send(401, { error: "Sesi berakhir, silakan masuk lagi." });

    if (op === "logout") { await delKey("nearby:session:" + sha(body.token)); return send(200, { ok: true }); }

    if (op === "me" || op === "heartbeat") {
      if (op === "heartbeat") {
        if (typeof body.lat === "number" && typeof body.lng === "number") {
          me.lat = Math.round(body.lat * 100) / 100; // perkiraan saja, ~1 km
          me.lng = Math.round(body.lng * 100) / 100;
        }
        if (body.city) me.city = String(body.city).slice(0, 40);
      }
      await touch(me);
      return send(200, { ok: true, me: meOut(me) });
    }

    if (op === "updateProfile") {
      if (body.name) me.name = String(body.name).trim().slice(0, 40) || me.name;
      if (body.city !== undefined) me.city = String(body.city).trim().slice(0, 40);
      if (body.bio !== undefined) me.bio = String(body.bio).trim().slice(0, 160);
      if (["pria", "wanita"].includes(body.gender)) me.gender = body.gender;
      if (typeof body.showNearby === "boolean") me.showNearby = body.showNearby;
      if (body.photo !== undefined) {
        if (body.photo === null) { await delKey("nearby:photo:" + me.id); me.photoV = 0; }
        else {
          const photo = String(body.photo);
          if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(photo) || photo.length > 220000)
            return send(400, { error: "Foto tidak valid atau terlalu besar, coba foto lain." });
          await store("set", "nearby:photo:" + me.id, photo);
          me.photoV = now();
        }
      }
      await touch(me);
      return send(200, { ok: true, me: meOut(me) });
    }

    if (op === "nearby") {
      await touch(me);
      const idx = (await getJSON("nearby:index")) || [];
      const users = await Promise.all(idx.filter((id) => id !== me.id && !me.blocked.includes(id)).map((id) => getJSON(U(id))));
      const people = users.filter((u) => u && u.showNearby !== false && !(u.blocked || []).includes(me.id)).map((u) => pub(u, me));
      people.sort((a, b) => (b.online - a.online) || ((a.distanceKm ?? 1e9) - (b.distanceKm ?? 1e9)) || (b.lastSeen - a.lastSeen));
      return send(200, { ok: true, people: people.slice(0, 100) });
    }

    if (op === "send") {
      const peer = await getJSON(U(String(body.to || "")));
      const text = String(body.text || "").trim().slice(0, 2000);
      if (!peer || !text) return send(400, { error: "Pesan atau tujuan tidak valid." });
      if (me.blocked.includes(peer.id) || (peer.blocked || []).includes(me.id))
        return send(403, { error: "Tidak bisa mengirim pesan ke pengguna ini." });
      const key = "nearby:chat:" + pairKey(me.id, peer.id);
      const msgs = (await getJSON(key)) || [];
      const msg = { id: rid(6), from: me.id, text, ts: now() };
      msgs.push(msg);
      await setJSON(key, msgs.slice(-500));
      for (const [owner, other, unreadInc] of [[me, peer, 0], [peer, me, 1]]) {
        const ck = "nearby:chats:" + owner.id;
        const list = (await getJSON(ck)) || [];
        const row = list.find((r) => r.peer === other.id) || { peer: other.id, unread: 0 };
        row.last = text.slice(0, 80); row.ts = msg.ts; row.unread = (row.unread || 0) + unreadInc;
        await setJSON(ck, [row, ...list.filter((r) => r.peer !== other.id)].slice(0, 100));
      }
      await pushNotif(peer.id, "message", me, text.slice(0, 100), me.id);
      await touch(me);
      return send(200, { ok: true, msg });
    }

    if (op === "messages") {
      const peerId = String(body.with || "");
      const msgs = (await getJSON("nearby:chat:" + pairKey(me.id, peerId))) || [];
      const ck = "nearby:chats:" + me.id;
      const list = (await getJSON(ck)) || [];
      const row = list.find((r) => r.peer === peerId);
      if (row && row.unread) { row.unread = 0; await setJSON(ck, list); }
      await touch(me);
      return send(200, { ok: true, messages: msgs.slice(-200) });
    }

    if (op === "chats") {
      const list = (await getJSON("nearby:chats:" + me.id)) || [];
      const chats = [];
      for (const row of list) {
        const u = await getJSON(U(row.peer));
        if (u) chats.push({ peer: pub(u, me), last: row.last, ts: row.ts, unread: row.unread || 0 });
      }
      return send(200, { ok: true, chats });
    }

    if (op === "momentPost") {
      const text = String(body.text || "").trim().slice(0, 500);
      if (!text) return send(400, { error: "Tulis sesuatu dulu." });
      const m = { id: rid(8), author: me.id, text, ts: now(), likes: [], comments: [] };
      await setJSON("nearby:moment:" + m.id, m);
      const idx = (await getJSON("nearby:moments")) || [];
      idx.unshift(m.id);
      await setJSON("nearby:moments", idx.slice(0, 200));
      return send(200, { ok: true, moment: { ...m, authorPub: pub(me, me) } });
    }

    if (op === "moments") {
      const idx = (await getJSON("nearby:moments")) || [];
      const out = [];
      for (const id of idx.slice(0, 50)) {
        const m = await getJSON("nearby:moment:" + id);
        if (!m || me.blocked.includes(m.author)) continue;
        const a = await getJSON(U(m.author));
        out.push({ ...m, likes: m.likes.length, liked: m.likes.includes(me.id), authorPub: a ? pub(a, me) : null });
      }
      return send(200, { ok: true, moments: out });
    }

    if (op === "momentLike" || op === "momentComment") {
      const m = await getJSON("nearby:moment:" + String(body.id || ""));
      if (!m) return send(404, { error: "Momen tidak ditemukan." });
      let likedNow = false;
      if (op === "momentLike") {
        likedNow = !m.likes.includes(me.id);
        m.likes = m.likes.includes(me.id) ? m.likes.filter((x) => x !== me.id) : [...m.likes, me.id];
      } else {
        const text = String(body.text || "").trim().slice(0, 300);
        if (!text) return send(400, { error: "Komentar kosong." });
        m.comments.push({ from: me.id, name: me.name, text, ts: now() });
        m.comments = m.comments.slice(-100);
      }
      await setJSON("nearby:moment:" + m.id, m);
      if (op === "momentLike" && likedNow) await pushNotif(m.author, "like", me, "menyukai momenmu", m.id);
      if (op === "momentComment") await pushNotif(m.author, "comment", me, "mengomentari momenmu: " + String(body.text || "").slice(0, 80), m.id);
      return send(200, { ok: true, likes: m.likes.length, liked: m.likes.includes(me.id), comments: m.comments });
    }

    if (op === "notifications") {
      const list = (await getJSON("nearby:notifs:" + me.id)) || [];
      return send(200, { ok: true, notifications: list.slice(0, 50),
        unread: list.filter((n) => !n.read).length,
        announcements: ANNOUNCEMENTS, version: APP_VERSION, seenUpdate: me.seenUpdate || "" });
    }
    if (op === "notifRead") {
      const key = "nearby:notifs:" + me.id;
      const list = (await getJSON(key)) || [];
      const ids = Array.isArray(body.ids) ? body.ids : null;
      for (const n of list) if (!ids || ids.includes(n.id)) n.read = true;
      await setJSON(key, list);
      return send(200, { ok: true, unread: list.filter((n) => !n.read).length });
    }
    if (op === "dismissUpdate") {
      me.seenUpdate = String(body.version || APP_VERSION).slice(0, 20);
      await setJSON(U(me.id), me);
      return send(200, { ok: true, seenUpdate: me.seenUpdate });
    }

    if (op === "block" || op === "report") {
      const target = await getJSON(U(String(body.to || "")));
      if (!target) return send(404, { error: "Pengguna tidak ditemukan." });
      if (op === "block" && !me.blocked.includes(target.id)) { me.blocked.push(target.id); await setJSON(U(me.id), me); }
      if (op === "report") { target.reports = (target.reports || 0) + 1; await setJSON(U(target.id), target); }
      return send(200, { ok: true });
    }

    return send(400, { error: "Perintah tidak dikenal." });
  } catch (e) {
    return send(500, { error: "Server bermasalah, coba lagi sebentar." });
  }
};
