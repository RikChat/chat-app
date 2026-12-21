// Temanggung Kita — backend online (akun, feed warga, komentar, konfirmasi,
// fasilitas publik, notifikasi, moderasi admin).
// Fungsi terpisah di project Rik Free Chat supaya bisa memakai penyimpanan
// Redis gratis yang sama lewat /api/rikstore, dengan namespace kunci
// "temanggung:" sendiri. Data Rik Free Chat / Nearby tidak disentuh.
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

const KECAMATAN = ["Bansari", "Bejen", "Bulu", "Candiroto", "Gemawang", "Jumo", "Kaloran", "Kandangan", "Kedu", "Kledung", "Kranggan", "Ngadirejo", "Parakan", "Pringsurat", "Selopampang", "Temanggung", "Tembarak", "Tlogomulyo", "Tretep", "Wonoboyo"];
const CATEGORIES = ["Kejadian", "Info Warga", "Tanya Jawab", "Kehilangan/Temuan", "Komunitas/Budaya"];
const REPORT_REASONS = ["Hoaks/Misinformasi", "SARA/Provokasi", "Spam/Iklan", "Doxxing/Privasi", "Konten Sensitif/Korban"];

const U = (id) => "temanggung:user:" + id;
const P = (id) => "temanggung:post:" + id;
const C = (postId) => "temanggung:comments:" + postId;
const dayWIB = () => new Date(now() + 7 * 3600 * 1000).toISOString().slice(0, 10);

function hashPassword(password, salt) {
  return crypto.scryptSync(String(password), salt, 64).toString("hex");
}
function badgeOf(u) {
  if (u.isAdmin) return "Admin Resmi";
  const p = u.points || 0;
  if (p < 20) return "Warga Baru";
  if (p < 100) return "Warga Aktif";
  if (p < 300) return "Penggerak Kecamatan";
  return "Penjaga Temanggung";
}
const meOut = (u) => ({
  id: u.id, username: u.username, name: u.name, email: u.email || "",
  kecamatan: u.kecamatan || "Temanggung", bio: u.bio || "", isAdmin: !!u.isAdmin,
  badge: badgeOf(u), points: u.points || 0, created: u.created,
  bookmarks: u.bookmarks || [], favKecamatan: u.favKecamatan || [],
});

async function makeSession(userId) {
  const token = rid(32);
  await setJSON("temanggung:session:" + sha(token), { userId, exp: now() + 90 * 24 * 3600 * 1000 });
  return token;
}
async function auth(body) {
  if (!body.token) return null;
  const s = await getJSON("temanggung:session:" + sha(body.token));
  if (!s || s.exp < now()) return null;
  return getJSON(U(s.userId));
}
async function addPoints(userId, pts) {
  if (!userId || !pts) return;
  const u = await getJSON(U(userId));
  if (!u) return;
  u.points = (u.points || 0) + pts;
  await setJSON(U(u.id), u);
}
async function pushNotif(toId, type, text, ref) {
  if (!toId) return;
  const key = "temanggung:notifs:" + toId;
  const list = (await getJSON(key)) || [];
  list.unshift({ id: rid(6), type, text: String(text || "").slice(0, 200), ref: ref || null, ts: now(), read: false });
  await setJSON(key, list.slice(0, 100));
}

function confirmCounts(p) {
  let still = 0, done = 0;
  for (const k of Object.values(p.confirmBy || {})) { if (k === "still") still++; else if (k === "done") done++; }
  return { still, done };
}
function postOut(p, me) {
  const { still, done } = confirmCounts(p);
  return {
    id: p.id, authorId: p.authorId, authorName: p.authorName, authorUsername: p.authorUsername,
    title: p.title, body: p.body, category: p.category, kecamatan: p.kecamatan,
    status: p.status, urgent: !!p.urgent, photoUrl: p.photoUrl || null, created: p.created,
    confirmStill: still, confirmDone: done,
    myConfirm: me && p.confirmBy ? (p.confirmBy[me.id] || null) : null,
    commentCount: p.commentCount || 0,
    bookmarked: !!(me && (me.bookmarks || []).includes(p.id)),
    pinned: !!p.pinned, hidden: !!p.hidden, reports: (p.reportedBy || []).length,
  };
}
const commentOut = (c, me) => ({
  id: c.id, postId: c.postId, parentId: c.parentId || null, depth: c.depth || 0,
  authorId: c.authorId, authorName: c.authorName, authorUsername: c.authorUsername,
  body: c.body, upvotes: (c.upvotedBy || []).length,
  myUpvote: !!(me && (c.upvotedBy || []).includes(me.id)),
  created: c.created, hidden: !!c.hidden,
});
const facilityOut = (f, me) => {
  let ok = 0, no = 0;
  for (const v of Object.values(f.verifyBy || {})) { if (v) ok++; else no++; }
  return {
    id: f.id, name: f.name, type: f.type, kecamatan: f.kecamatan, address: f.address || "",
    hours: f.hours || "—", tags: f.tags || [], verified: !!f.verified,
    verifyOk: ok, verifyNo: no,
    myVerify: me && f.verifyBy && me.id in f.verifyBy ? !!f.verifyBy[me.id] : null,
    created: f.created, addedBy: f.addedBy || "Warga",
  };
};

const SEED_FACILITIES = [
  { name: "Alun-Alun Temanggung", type: "Ruang Publik", kecamatan: "Temanggung", address: "Pusat Kota Temanggung", tags: ["ruang terbuka", "titik kumpul"] },
  { name: "Masjid Agung Temanggung", type: "Tempat Ibadah", kecamatan: "Temanggung", address: "Sekitar Alun-Alun Temanggung", tags: ["masjid", "istirahat"] },
  { name: "Terminal Temanggung", type: "Transportasi", kecamatan: "Temanggung", address: "Temanggung", tags: ["bus", "angkutan"] },
  { name: "Pasar Temanggung", type: "Pasar", kecamatan: "Temanggung", address: "Pusat Kota Temanggung", tags: ["pasar", "kebutuhan harian"] },
  { name: "RSUD Temanggung", type: "Kesehatan", kecamatan: "Temanggung", address: "Temanggung", tags: ["rumah sakit", "IGD"] },
  { name: "Pasar Parakan", type: "Pasar", kecamatan: "Parakan", address: "Parakan", tags: ["pasar"] },
  { name: "Alun-Alun Parakan", type: "Ruang Publik", kecamatan: "Parakan", address: "Pusat Parakan", tags: ["ruang terbuka", "titik kumpul"] },
  { name: "Rest Area Jalur Parakan-Wonosobo", type: "Rest Area", kecamatan: "Kledung", address: "Jalur Parakan-Wonosobo", tags: ["istirahat", "jalur pegunungan"] },
];
async function getFacilities() {
  let list = await getJSON("temanggung:facilities");
  if (!Array.isArray(list) || list.length === 0) {
    list = SEED_FACILITIES.map((f, i) => ({
      id: "seed" + (i + 1), ...f, hours: "—", verified: false, verifyBy: {},
      created: now(), addedBy: "Admin Temanggung Kita", addedById: null, awarded: true,
    }));
    await setJSON("temanggung:facilities", list);
  }
  return list;
}
async function deletePostDeep(postId) {
  const comments = (await getJSON(C(postId))) || [];
  for (const c of comments) await delKey("temanggung:commentIndex:" + c.id);
  await delKey(C(postId));
  await delKey("temanggung:photo:" + postId);
  await delKey(P(postId));
  const idx = (await getJSON("temanggung:posts")) || [];
  await setJSON("temanggung:posts", idx.filter((x) => x !== postId));
}
// Rate limit akun baru (<1 hari): maks 5 post/hari, 20 komentar/hari.
function rateCheck(u, kind) {
  if (now() - (u.created || 0) >= 24 * 3600 * 1000) return null;
  const today = dayWIB();
  if (!u.rate || u.rate.day !== today) u.rate = { day: today, posts: 0, comments: 0 };
  if (kind === "post" && u.rate.posts >= 5)
    return "Akun baru dibatasi maksimal 5 postingan per hari. Coba lagi besok ya.";
  if (kind === "comment" && u.rate.comments >= 20)
    return "Akun baru dibatasi maksimal 20 komentar per hari. Coba lagi besok ya.";
  return null;
}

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
      const kecamatan = String(body.kecamatan || "").trim();
      if (!/^[a-z0-9_.]{3,24}$/.test(username)) return send(400, { error: "Username 3-24 karakter: huruf kecil, angka, titik, atau garis bawah." });
      if (username === "admin") return send(403, { error: "Username ini khusus admin resmi." });
      if (!name) return send(400, { error: "Nama wajib diisi." });
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return send(400, { error: "Alamat email tidak valid." });
      if (password.length < 6) return send(400, { error: "Kata sandi minimal 6 karakter." });
      if (!KECAMATAN.includes(kecamatan)) return send(400, { error: "Pilih kecamatan yang valid di Kabupaten Temanggung." });
      if (await getJSON("temanggung:username:" + username)) return send(409, { error: "Username sudah dipakai, coba yang lain." });
      if (await getJSON("temanggung:email:" + sha(email))) return send(409, { error: "Email ini sudah terdaftar, silakan masuk." });
      const salt = rid(16);
      const u = {
        id: rid(8), username, name, email, kecamatan, bio: "", isAdmin: false,
        salt, passHash: hashPassword(password, salt), points: 0, created: now(),
        bookmarks: [], favKecamatan: [kecamatan], suspended: false, rate: { day: dayWIB(), posts: 0, comments: 0 },
      };
      await setJSON(U(u.id), u);
      await setJSON("temanggung:username:" + username, { id: u.id });
      await setJSON("temanggung:email:" + sha(email), { id: u.id });
      const idx = (await getJSON("temanggung:users")) || [];
      if (!idx.includes(u.id)) { idx.push(u.id); await setJSON("temanggung:users", idx); }
      const token = await makeSession(u.id);
      return send(200, { ok: true, token, me: meOut(u) });
    }

    if (op === "login") {
      const ident = String(body.identifier || body.ident || "").trim().toLowerCase();
      const password = String(body.password || "");
      if (ident === "admin") {
        const ref = await getJSON("temanggung:username:admin");
        let admin = ref ? await getJSON(U(ref.id)) : null;
        const envPass = process.env.TEMANGGUNG_ADMIN_PASSWORD || "";
        let okPass = false;
        if (admin && admin.passHash) okPass = hashPassword(password, admin.salt) === admin.passHash;
        else if (envPass && password === envPass) okPass = true;
        if (!okPass) return send(401, { error: "Username/email atau kata sandi salah." });
        if (!admin) {
          admin = {
            id: rid(8), username: "admin", name: "Admin Temanggung Kita",
            email: "admin@temanggungkita.app", kecamatan: "Temanggung", bio: "Akun resmi pengelola Temanggung Kita.",
            isAdmin: true, salt: null, passHash: null, points: 0, created: now(),
            bookmarks: [], favKecamatan: [], suspended: false, rate: { day: dayWIB(), posts: 0, comments: 0 },
          };
          await setJSON(U(admin.id), admin);
          await setJSON("temanggung:username:admin", { id: admin.id });
          const idx = (await getJSON("temanggung:users")) || [];
          if (!idx.includes(admin.id)) { idx.push(admin.id); await setJSON("temanggung:users", idx); }
        }
        const token = await makeSession(admin.id);
        return send(200, { ok: true, token, me: meOut(admin) });
      }
      const ref = ident.includes("@")
        ? await getJSON("temanggung:email:" + sha(ident))
        : await getJSON("temanggung:username:" + ident);
      const u = ref ? await getJSON(U(ref.id)) : null;
      if (!u || !u.passHash || hashPassword(password, u.salt) !== u.passHash)
        return send(401, { error: "Username/email atau kata sandi salah." });
      const token = await makeSession(u.id);
      return send(200, { ok: true, token, me: meOut(u) });
    }

    // Baca publik (tamu boleh): feed, postDetail, facilities.
    if (op === "feed" || op === "postDetail" || op === "facilities") {
      const me = await auth(body);
      if (op === "facilities") {
        const list = await getFacilities();
        return send(200, { ok: true, facilities: list.map((f) => facilityOut(f, me)) });
      }
      if (op === "postDetail") {
        const p = await getJSON(P(String(body.id || "")));
        if (!p || (p.hidden && !(me && (me.isAdmin || me.id === p.authorId))))
          return send(404, { error: "Postingan tidak ditemukan." });
        const comments = ((await getJSON(C(p.id))) || [])
          .filter((c) => !c.hidden || (me && (me.isAdmin || me.id === c.authorId)));
        return send(200, { ok: true, post: postOut(p, me), comments: comments.map((c) => commentOut(c, me)) });
      }
      const idx = (await getJSON("temanggung:posts")) || [];
      const posts = (await Promise.all(idx.slice(0, 200).map((id) => getJSON(P(id))))).filter(Boolean);
      const kec = String(body.kecamatan || "").trim();
      const cat = String(body.category || "").trim();
      const q = String(body.q || "").trim().toLowerCase();
      let out = posts.filter((p) => {
        if (p.hidden && !(me && (me.isAdmin || me.id === p.authorId))) return false;
        if (kec && p.kecamatan !== kec) return false;
        if (cat && p.category !== cat) return false;
        if (q && !(p.title + " " + p.body + " " + p.authorName).toLowerCase().includes(q)) return false;
        return true;
      });
      const sort = String(body.sort || "baru");
      out.sort((a, b) => {
        if (!!b.pinned !== !!a.pinned) return b.pinned ? 1 : -1;
        if (sort === "darurat" && !!b.urgent !== !!a.urgent) return b.urgent ? 1 : -1;
        if (sort === "konfirmasi") {
          const ca = confirmCounts(a), cb = confirmCounts(b);
          const d = (cb.still + cb.done) - (ca.still + ca.done);
          if (d) return d;
        }
        return b.created - a.created;
      });
      return send(200, { ok: true, posts: out.slice(0, 100).map((p) => postOut(p, me)) });
    }

    const me = await auth(body);
    if (!me) return send(401, { error: "Sesi berakhir, silakan masuk lagi." });
    const suspendedBlock = () => me.suspended && !me.isAdmin
      ? send(403, { error: "Akunmu sedang ditangguhkan admin. Hubungi admin Temanggung Kita." }) : null;

    if (op === "logout") { await delKey("temanggung:session:" + sha(body.token)); return send(200, { ok: true }); }
    if (op === "me") return send(200, { ok: true, me: meOut(me) });

    if (op === "createPost") {
      const blocked = suspendedBlock(); if (blocked) return blocked;
      const title = String(body.title || "").trim().slice(0, 120);
      const text = String(body.body || "").trim().slice(0, 2000);
      const category = String(body.category || "").trim();
      const kecamatan = String(body.kecamatan || "").trim();
      if (title.length < 3) return send(400, { error: "Judul minimal 3 karakter." });
      if (!text) return send(400, { error: "Isi postingan wajib diisi." });
      if (!CATEGORIES.includes(category)) return send(400, { error: "Kategori tidak valid." });
      if (!KECAMATAN.includes(kecamatan)) return send(400, { error: "Pilih kecamatan yang valid di Kabupaten Temanggung." });
      let photoB64 = null;
      if (body.photoBase64) {
        photoB64 = String(body.photoBase64).replace(/^data:image\/[a-z]+;base64,/, "").replace(/\s/g, "");
        if (!/^[A-Za-z0-9+/=]+$/.test(photoB64) || photoB64.length > 700000)
          return send(400, { error: "Foto tidak valid atau terlalu besar (maksimal sekitar 400 KB). Perkecil foto lalu coba lagi." });
      }
      const limitErr = rateCheck(me, "post");
      if (limitErr) return send(429, { error: limitErr });
      const p = {
        id: rid(8), authorId: me.id, authorName: me.name, authorUsername: me.username,
        title, body: text, category, kecamatan, status: "Butuh Konfirmasi",
        urgent: !!body.urgent, photoUrl: null, created: now(),
        confirmBy: {}, confirmAwarded: [], reportedBy: [], reportReasons: {},
        commentCount: 0, pinned: false, hidden: false,
      };
      if (photoB64) {
        await store("set", "temanggung:photo:" + p.id, photoB64);
        p.photoUrl = "https://chat-app-sigma-pearl.vercel.app/api/temanggung-photo?id=" + p.id;
      }
      await setJSON(P(p.id), p);
      const idx = (await getJSON("temanggung:posts")) || [];
      idx.unshift(p.id);
      await setJSON("temanggung:posts", idx.slice(0, 1000));
      me.rate.posts++; me.points = (me.points || 0) + 5;
      await setJSON(U(me.id), me);
      return send(200, { ok: true, post: postOut(p, me) });
    }

    if (op === "comment") {
      const blocked = suspendedBlock(); if (blocked) return blocked;
      const p = await getJSON(P(String(body.postId || "")));
      if (!p || (p.hidden && !me.isAdmin && me.id !== p.authorId))
        return send(404, { error: "Postingan tidak ditemukan." });
      const text = String(body.body || "").trim().slice(0, 1000);
      if (!text) return send(400, { error: "Komentar kosong." });
      const limitErr = rateCheck(me, "comment");
      if (limitErr) return send(429, { error: limitErr });
      const comments = (await getJSON(C(p.id))) || [];
      let parent = null, depth = 0;
      if (body.parentId) {
        parent = comments.find((c) => c.id === String(body.parentId)) || null;
        if (parent) depth = Math.min((parent.depth || 0) + 1, 3);
      }
      const c = {
        id: rid(8), postId: p.id, parentId: parent ? parent.id : null, depth,
        authorId: me.id, authorName: me.name, authorUsername: me.username,
        body: text, upvotedBy: [], created: now(), hidden: false,
      };
      comments.push(c);
      await setJSON(C(p.id), comments.slice(-500));
      await setJSON("temanggung:commentIndex:" + c.id, { postId: p.id });
      p.commentCount = comments.length;
      await setJSON(P(p.id), p);
      me.rate.comments++; me.points = (me.points || 0) + 1;
      await setJSON(U(me.id), me);
      if (p.authorId !== me.id)
        await pushNotif(p.authorId, "comment", me.name + " mengomentari postinganmu: " + text.slice(0, 80), p.id);
      if (parent && parent.authorId !== me.id && parent.authorId !== p.authorId)
        await pushNotif(parent.authorId, "comment", me.name + " membalas komentarmu: " + text.slice(0, 80), p.id);
      return send(200, { ok: true, comment: commentOut(c, me) });
    }

    if (op === "upvoteComment") {
      const ref = await getJSON("temanggung:commentIndex:" + String(body.commentId || ""));
      if (!ref) return send(404, { error: "Komentar tidak ditemukan." });
      const comments = (await getJSON(C(ref.postId))) || [];
      const c = comments.find((x) => x.id === String(body.commentId));
      if (!c) return send(404, { error: "Komentar tidak ditemukan." });
      c.upvotedBy = c.upvotedBy || [];
      const i = c.upvotedBy.indexOf(me.id);
      if (i >= 0) c.upvotedBy.splice(i, 1); else c.upvotedBy.push(me.id);
      await setJSON(C(ref.postId), comments);
      return send(200, { ok: true, upvotes: c.upvotedBy.length, myUpvote: c.upvotedBy.includes(me.id) });
    }

    if (op === "confirm") {
      const kind = String(body.kind || "");
      if (!["still", "done"].includes(kind)) return send(400, { error: "Jenis konfirmasi tidak valid." });
      const p = await getJSON(P(String(body.postId || "")));
      if (!p || (p.hidden && !me.isAdmin && me.id !== p.authorId))
        return send(404, { error: "Postingan tidak ditemukan." });
      p.confirmBy = p.confirmBy || {};
      const firstStill = kind === "still" && p.confirmBy[me.id] !== "still"
        && !(p.confirmAwarded || []).includes(me.id) && p.authorId !== me.id;
      p.confirmBy[me.id] = kind;
      const { still, done } = confirmCounts(p);
      if (p.status !== "Terverifikasi") {
        if (done > still && done >= 3) p.status = "Selesai";
        else if (still >= 3) p.status = "Aktif";
        else p.status = "Butuh Konfirmasi";
      }
      if (firstStill) { p.confirmAwarded = [...(p.confirmAwarded || []), me.id]; }
      await setJSON(P(p.id), p);
      if (firstStill) await addPoints(p.authorId, 2);
      if (p.authorId !== me.id)
        await pushNotif(p.authorId, "confirm",
          me.name + (kind === "still" ? " mengonfirmasi postinganmu masih terjadi: " : " menandai postinganmu sudah selesai: ") + p.title.slice(0, 60), p.id);
      return send(200, { ok: true, confirmStill: still, confirmDone: done, myConfirm: kind, status: p.status });
    }

    if (op === "bookmark") {
      const postId = String(body.postId || "");
      const p = await getJSON(P(postId));
      if (!p) return send(404, { error: "Postingan tidak ditemukan." });
      me.bookmarks = me.bookmarks || [];
      const i = me.bookmarks.indexOf(postId);
      if (i >= 0) me.bookmarks.splice(i, 1); else me.bookmarks.unshift(postId);
      me.bookmarks = me.bookmarks.slice(0, 200);
      await setJSON(U(me.id), me);
      return send(200, { ok: true, bookmarked: me.bookmarks.includes(postId) });
    }

    if (op === "report") {
      const reason = String(body.reason || "").trim();
      if (!REPORT_REASONS.includes(reason)) return send(400, { error: "Pilih alasan laporan yang valid." });
      const p = await getJSON(P(String(body.postId || "")));
      if (!p) return send(404, { error: "Postingan tidak ditemukan." });
      p.reportedBy = p.reportedBy || [];
      p.reportReasons = p.reportReasons || {};
      if (!p.reportedBy.includes(me.id)) {
        p.reportedBy.push(me.id);
        p.reportReasons[me.id] = reason;
      }
      let justHidden = false;
      if (p.reportedBy.length >= 3 && !p.hidden) { p.hidden = true; justHidden = true; }
      await setJSON(P(p.id), p);
      if (justHidden) {
        const ref = await getJSON("temanggung:username:admin");
        if (ref) await pushNotif(ref.id, "report",
          "Postingan disembunyikan otomatis setelah " + p.reportedBy.length + " laporan: " + p.title.slice(0, 60), p.id);
      }
      return send(200, { ok: true, reports: p.reportedBy.length, hidden: !!p.hidden });
    }

    if (op === "deletePost") {
      const p = await getJSON(P(String(body.id || "")));
      if (!p) return send(404, { error: "Postingan tidak ditemukan." });
      if (p.authorId !== me.id && !me.isAdmin) return send(403, { error: "Hanya pemilik atau admin yang bisa menghapus postingan ini." });
      await deletePostDeep(p.id);
      return send(200, { ok: true });
    }

    if (op === "addFacility") {
      const blocked = suspendedBlock(); if (blocked) return blocked;
      const name = String(body.name || "").trim().slice(0, 80);
      const type = String(body.type || "").trim().slice(0, 40) || "Lainnya";
      const kecamatan = String(body.kecamatan || "").trim();
      if (name.length < 3) return send(400, { error: "Nama fasilitas minimal 3 karakter." });
      if (!KECAMATAN.includes(kecamatan)) return send(400, { error: "Pilih kecamatan yang valid di Kabupaten Temanggung." });
      const list = await getFacilities();
      const f = {
        id: rid(8), name, type, kecamatan,
        address: String(body.address || "").trim().slice(0, 160),
        hours: String(body.hours || "").trim().slice(0, 60) || "—",
        tags: (Array.isArray(body.tags) ? body.tags : []).map((t) => String(t).trim().slice(0, 24)).filter(Boolean).slice(0, 8),
        verified: false, verifyBy: {}, created: now(), addedBy: me.name, addedById: me.id, awarded: false,
      };
      list.push(f);
      await setJSON("temanggung:facilities", list.slice(0, 500));
      return send(200, { ok: true, facility: facilityOut(f, me) });
    }

    if (op === "verifyFacility") {
      const list = await getFacilities();
      const f = list.find((x) => x.id === String(body.id || ""));
      if (!f) return send(404, { error: "Fasilitas tidak ditemukan." });
      f.verifyBy = f.verifyBy || {};
      f.verifyBy[me.id] = !!body.ok;
      const out = facilityOut(f, me);
      const wasVerified = !!f.verified;
      if (out.verifyOk >= 3 && out.verifyOk > out.verifyNo) f.verified = true;
      await setJSON("temanggung:facilities", list);
      if (!wasVerified && f.verified && !f.awarded && f.addedById) {
        f.awarded = true;
        await setJSON("temanggung:facilities", list);
        await addPoints(f.addedById, 10);
        await pushNotif(f.addedById, "facility", "Fasilitas yang kamu tambahkan terverifikasi warga: " + f.name, f.id);
      }
      const finalOut = facilityOut(f, me);
      return send(200, { ok: true, verifyOk: finalOut.verifyOk, verifyNo: finalOut.verifyNo, myVerify: finalOut.myVerify, verified: finalOut.verified });
    }

    if (op === "notifications") {
      const list = (await getJSON("temanggung:notifs:" + me.id)) || [];
      return send(200, { ok: true, notifications: list.slice(0, 50) });
    }
    if (op === "markRead") {
      const key = "temanggung:notifs:" + me.id;
      const list = (await getJSON(key)) || [];
      for (const n of list) n.read = true;
      await setJSON(key, list);
      return send(200, { ok: true });
    }

    if (op === "updateProfile") {
      if (body.name !== undefined) me.name = String(body.name).trim().slice(0, 40) || me.name;
      if (body.kecamatan !== undefined && KECAMATAN.includes(String(body.kecamatan).trim()))
        me.kecamatan = String(body.kecamatan).trim();
      if (body.bio !== undefined) me.bio = String(body.bio).trim().slice(0, 200);
      if (Array.isArray(body.favKecamatan))
        me.favKecamatan = body.favKecamatan.map((k) => String(k).trim()).filter((k) => KECAMATAN.includes(k)).slice(0, 20);
      await setJSON(U(me.id), me);
      return send(200, { ok: true, me: meOut(me) });
    }

    if (op === "changePassword") {
      const oldPassword = String(body.oldPassword || "");
      const newPassword = String(body.newPassword || "");
      if (newPassword.length < 6) return send(400, { error: "Kata sandi baru minimal 6 karakter." });
      let okOld = false;
      if (me.passHash) okOld = hashPassword(oldPassword, me.salt) === me.passHash;
      else if (me.isAdmin && process.env.TEMANGGUNG_ADMIN_PASSWORD)
        okOld = oldPassword === process.env.TEMANGGUNG_ADMIN_PASSWORD;
      if (!okOld) return send(401, { error: "Kata sandi lama salah." });
      me.salt = rid(16);
      me.passHash = hashPassword(newPassword, me.salt);
      await setJSON(U(me.id), me);
      return send(200, { ok: true });
    }

    if (op === "deleteAccount") {
      const password = String(body.password || "");
      let okPass = false;
      if (me.passHash) okPass = hashPassword(password, me.salt) === me.passHash;
      else if (me.isAdmin && process.env.TEMANGGUNG_ADMIN_PASSWORD)
        okPass = password === process.env.TEMANGGUNG_ADMIN_PASSWORD;
      if (!okPass) return send(401, { error: "Kata sandi salah." });
      const idx = (await getJSON("temanggung:posts")) || [];
      for (const id of idx) {
        const p = await getJSON(P(id));
        if (p && p.authorId === me.id) await deletePostDeep(id);
      }
      await delKey("temanggung:notifs:" + me.id);
      await delKey("temanggung:username:" + me.username);
      if (me.email) await delKey("temanggung:email:" + sha(me.email));
      await delKey("temanggung:session:" + sha(body.token));
      const uidx = (await getJSON("temanggung:users")) || [];
      await setJSON("temanggung:users", uidx.filter((x) => x !== me.id));
      await delKey(U(me.id));
      return send(200, { ok: true });
    }

    if (op === "adminList" || op === "adminAction") {
      if (!me.isAdmin) return send(403, { error: "Khusus admin resmi Temanggung Kita." });
      if (op === "adminList") {
        const idx = (await getJSON("temanggung:posts")) || [];
        const posts = (await Promise.all(idx.slice(0, 200).map((id) => getJSON(P(id))))).filter(Boolean);
        const uidx = (await getJSON("temanggung:users")) || [];
        const users = (await Promise.all(uidx.map((id) => getJSON(U(id))))).filter(Boolean)
          .map((u) => ({ id: u.id, username: u.username, name: u.name, email: u.email || "", points: u.points || 0, suspended: !!u.suspended, created: u.created }));
        const facilities = await getFacilities();
        return send(200, { ok: true, posts: posts.map((p) => postOut(p, me)), users, facilities: facilities.map((f) => facilityOut(f, me)) });
      }
      const action = String(body.action || "");
      if (["approve", "reject", "pin", "unpin", "verifyPost"].includes(action)) {
        const p = await getJSON(P(String(body.postId || "")));
        if (!p) return send(404, { error: "Postingan tidak ditemukan." });
        if (action === "approve") { p.hidden = false; p.reportedBy = []; p.reportReasons = {}; }
        if (action === "reject") p.hidden = true;
        if (action === "pin") p.pinned = true;
        if (action === "unpin") p.pinned = false;
        if (action === "verifyPost") p.status = "Terverifikasi";
        await setJSON(P(p.id), p);
        return send(200, { ok: true, post: postOut(p, me) });
      }
      if (action === "suspend" || action === "unsuspend") {
        const u = await getJSON(U(String(body.userId || "")));
        if (!u) return send(404, { error: "Pengguna tidak ditemukan." });
        if (u.isAdmin) return send(403, { error: "Akun admin tidak bisa ditangguhkan." });
        u.suspended = action === "suspend";
        await setJSON(U(u.id), u);
        return send(200, { ok: true });
      }
      if (action === "verifyFacilityAdmin") {
        const list = await getFacilities();
        const f = list.find((x) => x.id === String(body.facilityId || ""));
        if (!f) return send(404, { error: "Fasilitas tidak ditemukan." });
        const wasVerified = !!f.verified;
        f.verified = true;
        const award = !wasVerified && !f.awarded && f.addedById;
        if (award) f.awarded = true;
        await setJSON("temanggung:facilities", list);
        if (award) await addPoints(f.addedById, 10);
        return send(200, { ok: true, facility: facilityOut(f, me) });
      }
      return send(400, { error: "Aksi admin tidak dikenal." });
    }

    return send(400, { error: "Perintah tidak dikenal." });
  } catch (e) {
    return send(500, { error: "Server bermasalah, coba lagi sebentar." });
  }
};
