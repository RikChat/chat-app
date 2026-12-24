// RikShort Wenak — backend aplikasi drama pendek.
// Kredit pengembang: RikTech IT Solutions.
// Fungsi terpisah di project yang sama, penyimpanan Redis gratis yang sama
// lewat /api/rikstore, namespace kunci "rikshort:".
// Kontrak: POST /api/rikshort body JSON {action, token?, ...}
// Respons JSON {ok:true, ...} atau {ok:false, error:"..."}.
// Dokumentasi lengkap: DOKUMENTASI-RIKSHORT.md
const crypto = require("crypto");

const STORE_URL = process.env.RIKSTORE_URL || "https://anonchat-prochat.vercel.app/api/rikstore";
const ADMIN_EMAIL = "admin@rikshortwenak.app";
const now = () => Date.now();
const sha = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");
const rid = (n) => crypto.randomBytes(n).toString("hex");
const clean = (s, n) => String(s == null ? "" : s).trim().slice(0, n || 300);
const DAY_MS = 24 * 3600 * 1000;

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

const K = {
  config: "rikshort:config",
  usersIndex: "rikshort:users:index",
  user: (id) => "rikshort:user:" + id,
  email: (email) => "rikshort:email:" + sha(email),
  session: (token) => "rikshort:session:" + sha(token),
  videosIndex: "rikshort:videos:index",
  video: (id) => "rikshort:video:" + id,
  ordersIndex: "rikshort:orders:index",
  order: (id) => "rikshort:order:" + id,
  adSession: (id) => "rikshort:adsession:" + id,
  idem: (userId, key) => "rikshort:idem:" + sha(userId + ":" + key),
  adminReset: "rikshort:admin-reset",
  adminPassword: "rikshort:admin-password",
  sessionEpoch: (userId) => "rikshort:session-epoch:" + userId,
};

const DEFAULT_CONFIG = {
  adsTarget: 50,
  vipPrice: 25000,
  vipDays: 30,
  adCooldownSec: 60,
  adDailyCap: 20,
  adMinSeconds: 15,
  maintenance: false,
  adPageUrl: "https://riktech.vercel.app/iklan-rikshort.html",
  paymentInstructions:
    "Sekali bayar untuk VIP permanen, bukan bulanan. " +
    "Lakukan pembayaran sesuai nominal ke metode pembayaran yang diumumkan admin, " +
    "lalu kirim bukti pembayaran ke admin untuk diverifikasi. " +
    "VIP permanen aktif setelah pembayaran diverifikasi admin.",
};

async function getConfig() {
  const saved = await getJSON(K.config);
  const config = { ...DEFAULT_CONFIG, ...(saved && typeof saved === "object" ? saved : {}) };
  // VIP berbayar permanen: instruksi lama yang tersimpan tidak boleh
  // memberi kesan bulanan/30 hari.
  if (!/permanen/i.test(config.paymentInstructions || "")) {
    config.paymentInstructions =
      "Sekali bayar untuk VIP permanen, bukan bulanan. " +
      (config.paymentInstructions || DEFAULT_CONFIG.paymentInstructions);
  }
  return config;
}

function hashPassword(password, salt) {
  return crypto.scryptSync(String(password), salt, 64).toString("hex");
}
function passwordOk(user, password) {
  if (!user || !user.salt || !user.passHash) return false;
  const h = Buffer.from(hashPassword(password, user.salt), "hex");
  const ref = Buffer.from(user.passHash, "hex");
  return h.length === ref.length && crypto.timingSafeEqual(h, ref);
}
const normEmail = (s) => clean(s, 120).toLowerCase();
const emailValid = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
const isHttpUrl = (s) => /^https?:\/\/[^\s]+$/i.test(String(s || ""));

// VIP berbayar bersifat permanen (vipPermanent), tidak pernah kedaluwarsa
// oleh waktu. VIP iklan/manual tetap memakai vipExpiresAt.
const vipActive = (u) => !!(u && (u.vipPermanent || (u.vipExpiresAt && u.vipExpiresAt > now())));

function userOut(u, config) {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role === "ADMIN" ? "ADMIN" : "USER",
    vipActive: vipActive(u),
    vipPermanent: !!u.vipPermanent,
    vipExpiresAt: u.vipPermanent ? null : (u.vipExpiresAt || null),
    vipMethod: u.vipMethod || "",
    adsCount: u.adsCount || 0,
    adsTarget: config.adsTarget,
    banned: !!u.banned,
    created: u.created,
  };
}

async function indexAdd(key, id) {
  const ids = (await getJSON(key)) || [];
  if (!ids.includes(id)) { ids.push(id); await setJSON(key, ids); }
}
async function loadAll(indexKey, keyFn) {
  const ids = ((await getJSON(indexKey)) || []).slice(-2000);
  const out = [];
  for (let i = 0; i < ids.length; i += 40) {
    const batch = await Promise.all(ids.slice(i, i + 40).map((id) => getJSON(keyFn(id))));
    for (const v of batch) if (v) out.push(v);
  }
  return out;
}
const loadUsers = () => loadAll(K.usersIndex, K.user);
const loadVideos = () => loadAll(K.videosIndex, K.video);
const loadOrders = () => loadAll(K.ordersIndex, K.order);

async function findUserByEmail(email) {
  const ref = await getJSON(K.email(email));
  if (!ref || !ref.userId) return null;
  return getJSON(K.user(ref.userId));
}
async function saveUser(u) { await setJSON(K.user(u.id), u); }

async function makeSession(userId) {
  const token = rid(32);
  await setJSON(K.session(token), { userId, iat: now(), exp: now() + 90 * DAY_MS });
  return token;
}
async function authUser(body) {
  if (!body.token) return null;
  const s = await getJSON(K.session(body.token));
  if (!s || s.exp < now()) return null;
  // Epoch sesi: reset password admin mencabut semua sesi lama user itu.
  const epoch = await getJSON(K.sessionEpoch(s.userId));
  if (epoch && epoch.at && (s.iat || 0) < epoch.at) return null;
  return getJSON(K.user(s.userId));
}

// Tanggal Asia/Jakarta untuk batas iklan harian.
function jakartaDayKey(ts) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date(ts || now()));
}
function adsToday(u) {
  return u.adDayKey === jakartaDayKey() ? (u.adDayCount || 0) : 0;
}

function videoOut(v, viewer) {
  const isVipVideo = v.access === "VIP";
  const canWatch = !isVipVideo || viewer.role === "ADMIN" || vipActive(viewer);
  const likedBy = Array.isArray(v.likedBy) ? v.likedBy : [];
  const bookmarkedBy = Array.isArray(v.bookmarkedBy) ? v.bookmarkedBy : [];
  return {
    id: v.id,
    title: v.title,
    description: v.description || "",
    category: v.category || "",
    episode: v.episode ?? 0,
    access: isVipVideo ? "VIP" : "FREE",
    locked: !canWatch,
    url: canWatch ? (v.url || "") : "",
    thumbnailUrl: v.thumbnailUrl || "",
    thumbnailData: v.thumbnailData || "",
    published: !!v.published,
    likes: likedBy.length,
    liked: likedBy.includes(viewer.id),
    bookmarks: bookmarkedBy.length,
    bookmarked: bookmarkedBy.includes(viewer.id),
    created: v.created,
  };
}

const ORDER_TTL_MS = DAY_MS; // order PENDING kedaluwarsa setelah 24 jam
function orderOut(o, config) {
  return {
    id: o.id,
    amount: o.amount,
    permanent: true,
    days: 0,
    status: o.status,
    created: o.created,
    expiresAt: o.expiresAt || null,
    instructions: (config && config.paymentInstructions) || o.instructions || "",
  };
}
// Tandai order PENDING yang lewat batas sebagai EXPIRED (lazy, saat dibaca).
async function expireOrderIfNeeded(o) {
  if (o.status === "PENDING" && o.expiresAt && o.expiresAt < now()) {
    o.status = "EXPIRED";
    await setJSON(K.order(o.id), o);
  }
  return o;
}
function grantVip(u, days, method) {
  // Pemberian berdurasi (iklan/manual) tidak boleh menurunkan VIP permanen.
  if (u.vipPermanent) return;
  const base = vipActive(u) ? u.vipExpiresAt : now();
  u.vipExpiresAt = base + days * DAY_MS;
  u.vipMethod = method;
}
function grantPermanentVip(u) {
  u.vipPermanent = true;
  u.vipExpiresAt = null;
  u.vipMethod = "PAID";
}

module.exports = async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (!["GET", "POST"].includes(req.method)) {
    return res.status(405).json({ ok: false, error: "method tidak didukung" });
  }
  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = {}; } }
  body = { ...(req.query || {}), ...(body || {}) };
  const action = clean(body.action, 60);

  const ok = (data) => res.status(200).json({ ok: true, ...data });
  const fail = (error, status, extra) =>
    res.status(status || 400).json({ ok: false, error, ...(extra || {}) });

  try {
    if (action === "ping") return ok({ version: 4, paidVipPermanent: true, adminReset: true, upload: true });
    if (!process.env.RIKSTORE_KEY) return fail("Penyimpanan belum terhubung.", 500);

    const config = await getConfig();

    if (action === "config") return ok({ config });

    // ---- impor sementara 52 video (sekali pakai, dicabut setelah impor) ----
    if (action === "import_temp") {
      const givenHash = sha(String(body.secret || ""));
      const wantHash = "261aebd95aaaa4045d7f371543c48c40fbc30905e5143a030c25e20938de6d9d";
      const a = Buffer.from(givenHash); const b = Buffer.from(wantHash);
      if (!(a.length === b.length && crypto.timingSafeEqual(a, b))) return fail("ditolak", 403);
      const op = clean(body.op, 20);
      if (op === "list") {
        const videos = await loadVideos();
        return ok({ count: videos.length, videos: videos.map((v) => ({ id: v.id, episode: v.episode, access: v.access, title: v.title })) });
      }
      if (op === "token") {
        const pathname = clean(body.pathname, 200);
        const contentType = clean(body.contentType, 100).toLowerCase();
        const size = Math.floor(Number(body.size));
        if (!/^rikshort\/(videos|thumbs)\/[a-z0-9._-]+$/.test(pathname)) return fail("pathname tidak valid");
        const isVideo = pathname.startsWith("rikshort/videos/");
        if (isVideo ? contentType !== "video/mp4" : !contentType.startsWith("image/")) return fail("tipe tidak valid");
        const max = isVideo ? 200 * 1024 * 1024 : 10 * 1024 * 1024;
        if (!Number.isFinite(size) || size <= 0 || size > max) return fail("ukuran tidak valid", 413);
        const rwToken = process.env.BLOB_READ_WRITE_TOKEN || "";
        if (!rwToken) return fail("blob belum terhubung", 500);
        const { generateClientTokenFromReadWriteToken } = require("@vercel/blob/client");
        const validUntil = now() + 60 * 60 * 1000;
        const clientToken = await generateClientTokenFromReadWriteToken({
          token: rwToken, pathname, maximumSizeInBytes: max,
          allowedContentTypes: [contentType], validUntil,
          addRandomSuffix: false, allowOverwrite: true,
          cacheControlMaxAge: 365 * 24 * 3600,
        });
        const storeId = (rwToken.split("_")[3] || "").replace(/^store_/, "");
        return ok({ clientToken, pathname, storeId, validUntil });
      }
      if (op === "create") {
        const input = body.video && typeof body.video === "object" ? body.video : {};
        const id = clean(input.id, 40);
        if (!/^imp[0-9a-f]{16}$/.test(id)) return fail("id tidak valid");
        const existing = await getJSON(K.video(id));
        if (existing) return ok({ exists: true, id });
        const url = clean(input.url, 1000);
        const thumbnailUrl = clean(input.thumbnailUrl, 1000);
        if (!isHttpUrl(url)) return fail("url tidak valid");
        if (thumbnailUrl && !isHttpUrl(thumbnailUrl)) return fail("thumbnail tidak valid");
        const epNum = Number(input.episode);
        const video = {
          id,
          title: clean(input.title, 200) || "Episode",
          description: clean(input.description, 2000),
          category: clean(input.category, 80) || "Preview Privat",
          episode: Number.isFinite(epNum) ? Math.max(0, Math.floor(epNum)) : 0,
          access: clean(input.access, 10).toUpperCase() === "VIP" ? "VIP" : "FREE",
          url, thumbnailUrl, thumbnailData: "", published: true,
          likedBy: [], bookmarkedBy: [], created: now(), updated: now(),
        };
        await setJSON(K.video(id), video);
        await indexAdd(K.videosIndex, id);
        return ok({ created: true, id });
      }
      return fail("op tidak dikenal");
    }

    // ---- webhook pembayaran (tanpa token user, wajib secret env) ----
    if (action === "payment_webhook") {
      const secret = process.env.RIKSHORT_WEBHOOK_SECRET || "";
      if (!secret) return fail("webhook belum dikonfigurasi", 501);
      const given = String(body.secret || "");
      const a = Buffer.from(sha(given));
      const b = Buffer.from(sha(secret));
      if (!crypto.timingSafeEqual(a, b)) return fail("secret webhook salah", 403);
      const order = body.orderId ? await getJSON(K.order(clean(body.orderId, 80))) : null;
      if (!order) return fail("order tidak ditemukan", 404);
      await expireOrderIfNeeded(order);
      const st = clean(body.status, 30).toUpperCase();
      if (["PAID", "SUCCESS", "SETTLED", "SETTLEMENT"].includes(st)) {
        if (order.status === "PAID") return ok({ order: orderOut(order, config), duplicate: true });
        if (order.status !== "PENDING") return fail("order sudah tidak bisa dibayar (status " + order.status + ")", 409);
        order.status = "PAID";
        order.verifiedAt = now();
        order.verifiedVia = "WEBHOOK";
        await setJSON(K.order(order.id), order);
        const buyer = await getJSON(K.user(order.userId));
        if (buyer) { grantPermanentVip(buyer); await saveUser(buyer); }
        return ok({ order: orderOut(order, config) });
      }
      if (["FAILED", "REJECTED", "EXPIRED", "CANCELLED", "CANCELED", "DENY"].includes(st)) {
        if (order.status === "PENDING") {
          order.status = "REJECTED";
          await setJSON(K.order(order.id), order);
        }
        return ok({ order: orderOut(order, config) });
      }
      return fail("status webhook tidak dikenal: " + st);
    }

    // ---- reset password admin RikShort (sekali pakai) ----
    // Token acak kuat; yang disimpan di Redis hanya hash SHA-256-nya,
    // kedaluwarsa 30 menit, sekali pakai lalu hangus, maksimal 5 kali
    // percobaan token salah. Password baru disimpan sebagai hash
    // scrypt+salt khusus RikShort (override), menggantikan env
    // ADMIN_PASSWORD hanya untuk aplikasi ini.
    const RESET_MAX_ATTEMPTS = 5;

    // Token reset diterbitkan operator langsung ke Redis (hash saja);
    // tidak ada endpoint penerbitan publik.
    if (action === "admin_reset_password") {
      const token = String(body.token || "");
      const newPassword = String(body.newPassword || "");
      if (newPassword.length < 8) return fail("Password baru minimal 8 karakter.");
      if (newPassword.length > 200) return fail("Password baru terlalu panjang.");
      const rec = await getJSON(K.adminReset);
      const generic = () => fail("Tautan reset tidak valid atau sudah kedaluwarsa. Minta tautan baru.", 400);
      if (!rec || rec.used || !rec.exp || rec.exp < now()) return generic();
      const a = Buffer.from(sha(token));
      const b = Buffer.from(String(rec.tokenHash || ""));
      const match = token.length >= 32 && a.length === b.length && crypto.timingSafeEqual(a, b);
      if (!match) {
        rec.attempts = (rec.attempts || 0) + 1;
        if (rec.attempts >= RESET_MAX_ATTEMPTS) rec.used = true; // hangus
        await setJSON(K.adminReset, rec);
        return generic();
      }
      // Hanguskan token dulu sebelum mengganti password (sekali pakai).
      rec.used = true;
      rec.usedAt = now();
      await setJSON(K.adminReset, rec);
      const salt = rid(16);
      const passHash = hashPassword(newPassword, salt);
      await setJSON(K.adminPassword, { salt, passHash, updated: now() });
      // Samakan record user admin (buat bila belum pernah login).
      let admin = await findUserByEmail(ADMIN_EMAIL);
      if (!admin) {
        admin = {
          id: rid(10), name: "Admin RikShort Wenak", email: ADMIN_EMAIL, salt, passHash,
          role: "ADMIN", vipPermanent: false, vipExpiresAt: null, vipMethod: "",
          adsCount: 0, adsRewardedForCount: null, lastAdCompleteAt: 0,
          adDayKey: "", adDayCount: 0, banned: false, created: now(),
        };
        await saveUser(admin);
        await setJSON(K.email(ADMIN_EMAIL), { userId: admin.id });
        await indexAdd(K.usersIndex, admin.id);
      } else {
        admin.salt = salt;
        admin.passHash = passHash;
        admin.role = "ADMIN";
        admin.banned = false;
        await saveUser(admin);
      }
      // Cabut semua sesi admin lama.
      await setJSON(K.sessionEpoch(admin.id), { at: now() });
      return ok({ reset: true, email: ADMIN_EMAIL });
    }

    // ---- register / login ----
    if (action === "register") {
      const name = clean(body.name, 60);
      const email = normEmail(body.email);
      const password = String(body.password || "");
      if (name.length < 2) return fail("Nama minimal 2 karakter.");
      if (!emailValid(email)) return fail("Format email tidak valid.");
      if (password.length < 6) return fail("Password minimal 6 karakter.");
      if (email === ADMIN_EMAIL) return fail("Email tersebut tidak dapat digunakan untuk pendaftaran.");
      if (await findUserByEmail(email)) return fail("Email sudah terdaftar, silakan login.", 409);
      const salt = rid(16);
      const user = {
        id: rid(10), name, email, salt, passHash: hashPassword(password, salt),
        role: "USER", vipPermanent: false, vipExpiresAt: null, vipMethod: "",
        adsCount: 0, adsRewardedForCount: null,
        lastAdCompleteAt: 0, adDayKey: "", adDayCount: 0,
        banned: false, created: now(),
      };
      await saveUser(user);
      await setJSON(K.email(email), { userId: user.id });
      await indexAdd(K.usersIndex, user.id);
      const token = await makeSession(user.id);
      return ok({ token, user: userOut(user, config) });
    }

    if (action === "login") {
      const email = normEmail(body.email);
      const password = String(body.password || "");
      if (!email || !password) return fail("Email dan password wajib diisi.");
      let user = await findUserByEmail(email);
      if (email === ADMIN_EMAIL) {
        // Password admin khusus RikShort hasil reset (override Redis) bila
        // ada; selain itu seed dari env ADMIN_PASSWORD. Setelah override
        // terpasang, password env lama tidak lagi berlaku di RikShort.
        const override = await getJSON(K.adminPassword);
        if (override && override.salt && override.passHash) {
          if (!passwordOk(override, password)) return fail("Email atau password salah.", 401);
        } else {
          const envPass = process.env.ADMIN_PASSWORD || "";
          if (!envPass || password !== envPass) return fail("Email atau password salah.", 401);
        }
        if (!user) {
          const salt = rid(16);
          user = {
            id: rid(10), name: "Admin RikShort Wenak", email, salt,
            passHash: hashPassword(password, salt), role: "ADMIN",
            vipPermanent: false, vipExpiresAt: null, vipMethod: "", adsCount: 0, adsRewardedForCount: null,
            lastAdCompleteAt: 0, adDayKey: "", adDayCount: 0,
            banned: false, created: now(),
          };
          await saveUser(user);
          await setJSON(K.email(email), { userId: user.id });
          await indexAdd(K.usersIndex, user.id);
        } else {
          let changed = false;
          if (user.role !== "ADMIN") { user.role = "ADMIN"; changed = true; }
          if (user.banned) { user.banned = false; changed = true; }
          if (!passwordOk(user, password)) {
            user.salt = rid(16);
            user.passHash = hashPassword(password, user.salt);
            changed = true;
          }
          if (changed) await saveUser(user);
        }
      } else {
        if (!user || !passwordOk(user, password)) return fail("Email atau password salah.", 401);
      }
      if (user.banned) return fail("Akun ini diblokir. Hubungi admin bila merasa ini keliru.", 403);
      const token = await makeSession(user.id);
      return ok({ token, user: userOut(user, config) });
    }

    // ---- semua action di bawah wajib login ----
    const me = await authUser(body);
    if (!me) return fail("Sesi tidak valid, silakan login ulang.", 401);
    if (me.banned) return fail("Akun ini diblokir. Hubungi admin bila merasa ini keliru.", 403);
    const isAdmin = me.role === "ADMIN";
    const maintenanceBlock = () =>
      config.maintenance && !isAdmin
        ? fail("Server sedang maintenance, coba lagi nanti.", 503)
        : null;

    if (action === "me") return ok({ user: userOut(me, config), config });

    if (action === "feed") {
      const blocked = maintenanceBlock(); if (blocked) return blocked;
      const videos = (await loadVideos())
        .filter((v) => v.published)
        .sort((a, b) => (b.created || 0) - (a.created || 0))
        .map((v) => videoOut(v, me));
      return ok({ videos, user: userOut(me, config), config });
    }

    if (action === "like" || action === "bookmark") {
      const video = body.videoId ? await getJSON(K.video(clean(body.videoId, 80))) : null;
      if (!video || (!video.published && !isAdmin)) return fail("Video tidak ditemukan.", 404);
      const field = action === "like" ? "likedBy" : "bookmarkedBy";
      if (!Array.isArray(video[field])) video[field] = [];
      const idx = video[field].indexOf(me.id);
      let active;
      if (idx >= 0) { video[field].splice(idx, 1); active = false; }
      else { video[field].push(me.id); active = true; }
      await setJSON(K.video(video.id), video);
      if (action === "like") return ok({ liked: active, likes: video[field].length });
      return ok({ bookmarked: active });
    }

    // ---- iklan -> VIP ----
    if (action === "ads/start") {
      const blocked = maintenanceBlock(); if (blocked) return blocked;
      const cooldownMs = config.adCooldownSec * 1000;
      const sinceLast = now() - (me.lastAdCompleteAt || 0);
      if (me.lastAdCompleteAt && sinceLast < cooldownMs) {
        return fail("Tunggu sebentar sebelum menonton iklan berikutnya.", 429, {
          retryAfterSec: Math.ceil((cooldownMs - sinceLast) / 1000),
        });
      }
      if (adsToday(me) >= config.adDailyCap) {
        return fail("Batas iklan hari ini sudah tercapai, lanjutkan besok.", 429, {
          retryAfterSec: 0,
        });
      }
      const sessionId = rid(16);
      await setJSON(K.adSession(sessionId), {
        userId: me.id, startedAt: now(), used: false,
      });
      return ok({
        sessionId,
        adUrl: config.adPageUrl,
        minSeconds: config.adMinSeconds,
        adsCount: me.adsCount || 0,
        adsTarget: config.adsTarget,
      });
    }

    if (action === "ads/complete") {
      const blocked = maintenanceBlock(); if (blocked) return blocked;
      const idemKey = clean(body.idempotencyKey, 120);
      if (idemKey) {
        const prior = await getJSON(K.idem(me.id, idemKey));
        if (prior) {
          return ok({
            adsCount: prior.adsCount, adsTarget: config.adsTarget,
            user: userOut(me, config), duplicate: true,
          });
        }
      }
      const session = body.sessionId ? await getJSON(K.adSession(clean(body.sessionId, 80))) : null;
      if (!session || session.userId !== me.id) return fail("Sesi iklan tidak valid, mulai lagi dari awal.", 400);
      if (session.used) return fail("Sesi iklan ini sudah dipakai.", 409);
      const elapsedSec = (now() - session.startedAt) / 1000;
      if (elapsedSec < config.adMinSeconds - 0.5) {
        return fail("Iklan belum ditonton cukup lama.", 400, {
          retryAfterSec: Math.ceil(config.adMinSeconds - elapsedSec),
        });
      }
      const cooldownMs = config.adCooldownSec * 1000;
      const sinceLast = now() - (me.lastAdCompleteAt || 0);
      if (me.lastAdCompleteAt && sinceLast < cooldownMs) {
        return fail("Tunggu sebentar sebelum menyelesaikan iklan berikutnya.", 429, {
          retryAfterSec: Math.ceil((cooldownMs - sinceLast) / 1000),
        });
      }
      if (adsToday(me) >= config.adDailyCap) {
        return fail("Batas iklan hari ini sudah tercapai, lanjutkan besok.", 429, { retryAfterSec: 0 });
      }
      session.used = true;
      session.completedAt = now();
      await setJSON(K.adSession(clean(body.sessionId, 80)), session);

      const today = jakartaDayKey();
      if (me.adDayKey !== today) { me.adDayKey = today; me.adDayCount = 0; }
      me.adDayCount = (me.adDayCount || 0) + 1;
      me.adsCount = (me.adsCount || 0) + 1;
      me.lastAdCompleteAt = now();

      // Capai target -> VIP sekali per siklus. Count dipertahankan; setelah
      // VIP kedaluwarsa tidak auto-reaktif — admin reset iklan untuk siklus baru.
      if (me.adsCount >= config.adsTarget && me.adsRewardedForCount == null) {
        if (me.vipPermanent) {
          // Sudah VIP permanen berbayar: tidak diubah/diturunkan.
        } else if (vipActive(me)) {
          // Sudah VIP (bayar/manual): masa aktif diperpanjang, metode tetap.
          me.vipExpiresAt += config.vipDays * DAY_MS;
        } else {
          me.vipExpiresAt = now() + config.vipDays * DAY_MS;
          me.vipMethod = "ADS_50";
        }
        me.adsRewardedForCount = me.adsCount;
      }
      await saveUser(me);
      if (idemKey) await setJSON(K.idem(me.id, idemKey), { adsCount: me.adsCount, at: now() });
      return ok({ adsCount: me.adsCount, adsTarget: config.adsTarget, user: userOut(me, config) });
    }

    // ---- order VIP berbayar ----
    if (action === "vip/order_create") {
      const blocked = maintenanceBlock(); if (blocked) return blocked;
      const mine = (await loadOrders()).filter((o) => o.userId === me.id);
      for (const o of mine) await expireOrderIfNeeded(o);
      const pending = mine
        .filter((o) => o.status === "PENDING")
        .sort((a, b) => (b.created || 0) - (a.created || 0))[0];
      if (pending) return ok({ order: orderOut(pending, config) });
      const order = {
        id: "RS" + rid(6).toUpperCase(),
        userId: me.id,
        amount: config.vipPrice,
        permanent: true,
        days: 0,
        status: "PENDING",
        created: now(),
        expiresAt: now() + ORDER_TTL_MS,
        instructions: config.paymentInstructions,
      };
      await setJSON(K.order(order.id), order);
      await indexAdd(K.ordersIndex, order.id);
      return ok({ order: orderOut(order, config) });
    }

    if (action === "vip/orders") {
      const mine = (await loadOrders()).filter((o) => o.userId === me.id);
      for (const o of mine) await expireOrderIfNeeded(o);
      mine.sort((a, b) => (b.created || 0) - (a.created || 0));
      return ok({ orders: mine.map((o) => orderOut(o, config)) });
    }

    // ---- admin ----
    if (action.startsWith("admin/")) {
      if (!isAdmin) return fail("Akses ditolak: khusus admin.", 403);

      // ---- upload video/foto langsung ke Vercel Blob ----
      // Aplikasi tidak pernah menerima BLOB_READ_WRITE_TOKEN. Backend
      // menerbitkan client token terbatas (pathname rikshort/..., tipe
      // konten persis, ukuran maksimum, kedaluwarsa 60 menit) memakai
      // generateClientTokenFromReadWriteToken dari @vercel/blob/client,
      // lalu aplikasi PUT file langsung ke https://vercel.com/api/blob/
      // (protokol client upload resmi). URL hasil upload bersifat publik:
      // siapa pun yang tahu tautannya bisa membukanya, jadi feed tetap
      // tidak mengirim URL video VIP ke non-VIP.
      if (action === "admin/upload_token") {
        const kind = clean(body.kind, 10).toLowerCase();
        const contentType = clean(body.contentType, 100).toLowerCase();
        const size = Math.floor(Number(body.size));
        const limits = { video: 200 * 1024 * 1024, image: 10 * 1024 * 1024 };
        if (!limits[kind]) return fail("Jenis upload harus video atau image.");
        if (!contentType.startsWith(kind + "/")) {
          return fail("Tipe konten harus " + kind + "/* untuk upload " + kind + ".");
        }
        if (!Number.isFinite(size) || size <= 0) return fail("Ukuran file tidak valid.");
        if (size > limits[kind]) {
          return fail(
            "File terlalu besar: maksimal " + Math.round(limits[kind] / 1024 / 1024) +
            " MB untuk " + (kind === "video" ? "video" : "foto") + ".",
            413
          );
        }
        const rwToken = process.env.BLOB_READ_WRITE_TOKEN || "";
        if (!rwToken) return fail("Penyimpanan upload belum terhubung di server.", 500);
        let base = clean(body.filename, 120).split(/[\\/]/).pop() || "";
        base = base.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);
        if (!base || base.startsWith(".")) base = kind === "video" ? "video.mp4" : "foto.jpg";
        if (!/\.[a-zA-Z0-9]{2,5}$/.test(base)) {
          const ext = contentType.split("/")[1].replace(/[^a-z0-9]/g, "").slice(0, 5);
          base += "." + (ext || (kind === "video" ? "mp4" : "jpg"));
        }
        const folder = kind === "video" ? "rikshort/videos/" : "rikshort/thumbs/";
        const pathname = folder + now() + "-" + rid(6) + "-" + base;
        let generateClientTokenFromReadWriteToken;
        try {
          ({ generateClientTokenFromReadWriteToken } = require("@vercel/blob/client"));
        } catch (e) {
          console.error("rikshort blob client tidak tersedia:", e && e.message);
          return fail("Modul upload tidak tersedia di server.", 500);
        }
        const validUntil = now() + 60 * 60 * 1000;
        const clientToken = await generateClientTokenFromReadWriteToken({
          token: rwToken,
          pathname,
          maximumSizeInBytes: limits[kind],
          allowedContentTypes: [contentType],
          validUntil,
          addRandomSuffix: true,
          allowOverwrite: false,
          cacheControlMaxAge: 365 * 24 * 3600,
        });
        const storeId = (rwToken.split("_")[3] || "").replace(/^store_/, "");
        return ok({
          clientToken, pathname, storeId, contentType,
          maximumSizeInBytes: limits[kind], validUntil,
        });
      }

      // Hapus blob hasil upload (mis. file tes / video yang diganti).
      // Hanya URL Blob publik di bawah prefix rikshort/ yang boleh dihapus.
      if (action === "admin/upload_delete") {
        const url = clean(body.url, 1000);
        let parsed;
        try { parsed = new URL(url); } catch { return fail("URL tidak valid."); }
        if (parsed.protocol !== "https:" ||
            !parsed.hostname.endsWith(".public.blob.vercel-storage.com") ||
            !parsed.pathname.startsWith("/rikshort/")) {
          return fail("Hanya file upload RikShort yang dapat dihapus.", 403);
        }
        const rwToken = process.env.BLOB_READ_WRITE_TOKEN || "";
        if (!rwToken) return fail("Penyimpanan upload belum terhubung di server.", 500);
        let del;
        try {
          ({ del } = require("@vercel/blob"));
        } catch (e) {
          console.error("rikshort blob tidak tersedia:", e && e.message);
          return fail("Modul upload tidak tersedia di server.", 500);
        }
        await del(url, { token: rwToken });
        return ok({ deleted: parsed.pathname });
      }

      if (action === "admin/dashboard") {
        const [users, videos, orders] = await Promise.all([loadUsers(), loadVideos(), loadOrders()]);
        for (const o of orders) await expireOrderIfNeeded(o);
        const active = users.filter(vipActive);
        return ok({
          stats: {
            totalUsers: users.length,
            vipAds: active.filter((u) => u.vipMethod === "ADS_50").length,
            vipPaid: active.filter((u) => u.vipMethod === "PAID").length,
            vipManual: active.filter((u) => u.vipMethod === "MANUAL").length,
            vipActive: active.length,
            totalVideos: videos.length,
            freeVideos: videos.filter((v) => v.access !== "VIP").length,
            vipVideos: videos.filter((v) => v.access === "VIP").length,
            revenueVerified: orders.filter((o) => o.status === "PAID")
              .reduce((sum, o) => sum + (o.amount || 0), 0),
            pendingOrders: orders.filter((o) => o.status === "PENDING").length,
          },
        });
      }

      if (action === "admin/videos") {
        const videos = (await loadVideos())
          .sort((a, b) => (b.created || 0) - (a.created || 0))
          .map((v) => videoOut(v, me));
        return ok({ videos });
      }

      if (action === "admin/video_save") {
        const input = body.video && typeof body.video === "object" ? body.video : {};
        const title = clean(input.title, 200);
        if (!title) return fail("Judul video wajib diisi.");
        const access = clean(input.access, 10).toUpperCase() === "VIP" ? "VIP" : "FREE";
        const published = !!input.published;
        const url = clean(input.url, 1000);
        if (published && !isHttpUrl(url)) return fail("URL video http(s) wajib diisi untuk video terbit.");
        if (url && !isHttpUrl(url)) return fail("URL video harus diawali http:// atau https://");
        const thumbnailUrl = clean(input.thumbnailUrl, 1000);
        if (thumbnailUrl && !isHttpUrl(thumbnailUrl)) return fail("URL thumbnail harus diawali http:// atau https://");
        const thumbnailData = typeof input.thumbnailData === "string" ? input.thumbnailData : "";
        // Batas ~250KB data gambar (base64 lebih panjang dari byte aslinya).
        if (thumbnailData.length > 340000) return fail("Thumbnail terlalu besar, maksimal sekitar 250KB.");
        if (thumbnailData && !/^(data:image\/[a-zA-Z0-9.+-]+;base64,)?[A-Za-z0-9+/=\s]+$/.test(thumbnailData)) {
          return fail("Format thumbnailData tidak valid (base64 gambar).");
        }
        const epNum = Number(input.episode);
        const episode = Number.isFinite(epNum) ? Math.max(0, Math.floor(epNum)) : 0;

        let video = input.id ? await getJSON(K.video(clean(input.id, 80))) : null;
        if (input.id && !video) return fail("Video tidak ditemukan.", 404);
        if (!video) {
          video = { id: rid(10), likedBy: [], bookmarkedBy: [], created: now() };
        }
        Object.assign(video, {
          title,
          description: clean(input.description, 2000),
          category: clean(input.category, 80),
          episode, access, url, thumbnailUrl, thumbnailData, published,
          updated: now(),
        });
        await setJSON(K.video(video.id), video);
        await indexAdd(K.videosIndex, video.id);
        return ok({ video: videoOut(video, me) });
      }

      if (action === "admin/video_delete") {
        const video = body.videoId ? await getJSON(K.video(clean(body.videoId, 80))) : null;
        if (!video) return fail("Video tidak ditemukan.", 404);
        const ids = ((await getJSON(K.videosIndex)) || []).filter((id) => id !== video.id);
        await setJSON(K.videosIndex, ids);
        await store("del", K.video(video.id)).catch(() => null);
        return ok({ deleted: video.id });
      }

      if (action === "admin/users") {
        const q = clean(body.q, 80).toLowerCase();
        let users = await loadUsers();
        if (q) {
          users = users.filter((u) =>
            (u.name || "").toLowerCase().includes(q) || (u.email || "").includes(q));
        }
        users.sort((a, b) => (b.created || 0) - (a.created || 0));
        return ok({ users: users.slice(0, 500).map((u) => userOut(u, config)) });
      }

      if (action === "admin/user_action") {
        const target = body.userId ? await getJSON(K.user(clean(body.userId, 80))) : null;
        if (!target) return fail("User tidak ditemukan.", 404);
        const op = clean(body.op, 30);
        if (op === "vip_grant") {
          const days = Math.floor(Number(body.days)) || config.vipDays;
          if (days < 1 || days > 3650) return fail("Hari VIP harus 1-3650.");
          grantVip(target, days, "MANUAL");
        } else if (op === "vip_revoke") {
          target.vipPermanent = false;
          target.vipExpiresAt = null;
          target.vipMethod = "";
        } else if (op === "ads_reset") {
          target.adsCount = 0;
          target.adsRewardedForCount = null;
        } else if (op === "ads_set") {
          const count = Math.floor(Number(body.count));
          if (!Number.isFinite(count) || count < 0 || count > 100000) {
            return fail("Jumlah iklan harus 0-100000.");
          }
          target.adsCount = count;
          if (count < config.adsTarget) target.adsRewardedForCount = null;
        } else if (op === "ban") {
          if (target.role === "ADMIN") return fail("Akun admin tidak dapat diblokir.");
          target.banned = true;
        } else if (op === "unban") {
          target.banned = false;
        } else {
          return fail("Operasi tidak dikenal: " + op);
        }
        await saveUser(target);
        return ok({ user: userOut(target, config) });
      }

      if (action === "admin/orders") {
        const [orders, users] = await Promise.all([loadOrders(), loadUsers()]);
        for (const o of orders) await expireOrderIfNeeded(o);
        const byId = new Map(users.map((u) => [u.id, u]));
        orders.sort((a, b) => (b.created || 0) - (a.created || 0));
        return ok({
          orders: orders.slice(0, 500).map((o) => ({
            ...orderOut(o, config),
            userId: o.userId,
            userEmail: byId.get(o.userId)?.email || "",
            userName: byId.get(o.userId)?.name || "",
          })),
        });
      }

      if (action === "admin/order_verify") {
        const order = body.orderId ? await getJSON(K.order(clean(body.orderId, 80))) : null;
        if (!order) return fail("Order tidak ditemukan.", 404);
        await expireOrderIfNeeded(order);
        if (body.approve) {
          if (order.status === "PAID") return ok({ order: orderOut(order, config), duplicate: true });
          if (order.status !== "PENDING") {
            return fail("Order berstatus " + order.status + ", tidak dapat diverifikasi.", 409);
          }
          order.status = "PAID";
          order.verifiedAt = now();
          order.verifiedVia = "ADMIN";
          await setJSON(K.order(order.id), order);
          const buyer = await getJSON(K.user(order.userId));
          if (buyer) { grantPermanentVip(buyer); await saveUser(buyer); }
          return ok({ order: orderOut(order, config) });
        }
        if (order.status === "PAID") return fail("Order sudah lunas, tidak dapat ditolak.", 409);
        if (order.status === "PENDING") {
          order.status = "REJECTED";
          await setJSON(K.order(order.id), order);
        }
        return ok({ order: orderOut(order, config) });
      }

      if (action === "admin/config_save") {
        const input = body.config && typeof body.config === "object" ? body.config : {};
        const next = { ...config };
        const intField = (field, min, max, label) => {
          if (input[field] === undefined) return null;
          const n = Math.floor(Number(input[field]));
          if (!Number.isFinite(n) || n < min || n > max) {
            return label + " harus antara " + min + " dan " + max + ".";
          }
          next[field] = n;
          return null;
        };
        const err =
          intField("adsTarget", 1, 1000, "Target iklan") ||
          intField("vipPrice", 20000, 30000, "Harga VIP") ||
          intField("vipDays", 1, 365, "Durasi VIP iklan/manual (hari)") ||
          intField("adCooldownSec", 0, 3600, "Cooldown iklan (detik)") ||
          intField("adDailyCap", 1, 500, "Batas iklan harian") ||
          intField("adMinSeconds", 0, 300, "Durasi minimum iklan (detik)");
        if (err) return fail(err);
        if (input.maintenance !== undefined) next.maintenance = !!input.maintenance;
        if (input.adPageUrl !== undefined) {
          const u = clean(input.adPageUrl, 500);
          if (!isHttpUrl(u)) return fail("URL halaman iklan harus diawali http:// atau https://");
          next.adPageUrl = u;
        }
        if (input.paymentInstructions !== undefined) {
          next.paymentInstructions = clean(input.paymentInstructions, 1000);
        }
        await setJSON(K.config, next);
        return ok({ config: next });
      }

      return fail("Action admin tidak dikenal: " + action, 404);
    }

    return fail("Action tidak dikenal: " + action, 404);
  } catch (e) {
    console.error("rikshort error:", e && e.message);
    return fail("Server sedang bermasalah, coba lagi nanti.", 500);
  }
};
