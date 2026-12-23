// Jasdor v2.3 — riwayat notifikasi, foto profil, signaling panggilan suara.
// Redis namespace jasdor: dipertahankan. Nomor HP tidak pernah dikirim ke
// lawan bicara; panggilan hanya customer<->driver pada order aktif.
let D = null; // getJSON,setJSON,now,rid,clean,U,O,normalizeOrder,validateImage,sendPush
function init(deps) { D = deps; }

const NOTIF_KEY = (uid) => "jasdor:notif:" + uid;
const CALL_KEY = (id) => "jasdor:call:" + id;
const CALL_ACTIVE_ORDER = (oid) => "jasdor:call:active:" + oid;
const CALL_INCOMING = (uid) => "jasdor:call:incoming:" + uid;
const MAX_NOTIFS = 100;
const CALL_TIMEOUT_MS = 45 * 1000;
const TERMINAL_ORDER = ["COMPLETED", "CANCELLED", "EXPIRED"];

function err(message, code) { const e = new Error(message); e.code = code || 400; return e; }

// ---------- Riwayat notifikasi (dedup marker) ----------
async function recordNotification(userId, n) {
  if (!userId || !n) return null;
  const dedupKey = [n.kind || "info", n.orderId || "", n.marker || ""].join(":");
  const list = (await D.getJSON(NOTIF_KEY(userId))) || [];
  if (n.marker && list.some((x) => x.dedupKey === dedupKey)) return null;
  const rec = {
    id: D.rid(6), kind: D.clean(n.kind || "info", 20),
    title: D.clean(n.title, 120), body: D.clean(n.body, 300),
    orderId: D.clean(n.orderId, 40), marker: D.clean(n.marker, 120), dedupKey,
    senderId: D.clean(n.senderId, 40), senderName: D.clean(n.senderName, 80),
    read: false, ts: D.now(),
  };
  list.unshift(rec);
  await D.setJSON(NOTIF_KEY(userId), list.slice(0, MAX_NOTIFS));
  return rec;
}

async function listNotifications(me) {
  const list = (await D.getJSON(NOTIF_KEY(me.id))) || [];
  // Foto pengirim diambil segar dari profil (tidak disimpan di tiap notif).
  const senderIds = [...new Set(list.map((x) => x.senderId).filter(Boolean))].slice(0, 30);
  const photos = {};
  await Promise.all(senderIds.map(async (id) => {
    const u = await D.getJSON(D.U(id)).catch(() => null);
    if (u && u.photo) photos[id] = u.photo;
  }));
  return {
    notifications: list.map((x) => ({ ...x, senderPhoto: photos[x.senderId] || "" })),
    unread: list.filter((x) => !x.read).length,
  };
}

async function markNotificationRead(me, notifId, all) {
  const list = (await D.getJSON(NOTIF_KEY(me.id))) || [];
  let changed = 0;
  for (const x of list) {
    if (!x.read && (all || x.id === notifId)) { x.read = true; changed++; }
  }
  if (changed) await D.setJSON(NOTIF_KEY(me.id), list);
  return { marked: changed, unread: list.filter((x) => !x.read).length };
}

// ---------- Foto profil ----------
async function updateProfilePhoto(me, image) {
  if (!image) {
    me.photo = "";
  } else {
    const img = D.validateImage(image); // JPEG/PNG/WebP + magic bytes + <=350KB
    if (img.bytes > 220 * 1024) throw err("Foto profil terlalu besar, coba foto lebih kecil.");
    me.photo = img.dataUrl;
  }
  me.photoUpdatedAt = D.now();
  await D.setJSON(D.U(me.id), me);
  return me;
}

// ---------- Panggilan suara WebRTC (signaling saja, media P2P) ----------
function callOut(call, viewerId) {
  if (!call) return null;
  const mine = call.callerId === viewerId;
  return {
    id: call.id, orderId: call.orderId, status: call.status,
    callerId: call.callerId, calleeId: call.calleeId,
    callerName: call.callerName, calleeName: call.calleeName,
    callerPhoto: call.callerPhoto || "", calleePhoto: call.calleePhoto || "",
    category: call.category || "", created: call.created, updated: call.updated,
    endedReason: call.endedReason || "",
    // SDP lawan: callee menerima offer, caller menerima answer.
    remoteSdp: mine ? (call.answerSdp || "") : (call.offerSdp || ""),
    remoteIce: mine ? (call.iceFromCallee || []) : (call.iceFromCaller || []),
    iAmCaller: mine,
  };
}

async function loadCall(id) {
  const call = await D.getJSON(CALL_KEY(id));
  if (!call) return null;
  // Timeout dering -> missed, tercatat sekali di riwayat penerima.
  if (call.status === "ringing" && D.now() - call.created > CALL_TIMEOUT_MS) {
    call.status = "missed"; call.endedReason = "timeout"; call.updated = D.now();
    await saveCall(call);
    await recordNotification(call.calleeId, {
      kind: "call_missed", title: "Panggilan tak terjawab",
      body: call.callerName + " menelepon lewat Jasdor.",
      orderId: call.orderId, marker: call.id,
      senderId: call.callerId, senderName: call.callerName,
    }).catch(() => {});
  }
  return call;
}

async function saveCall(call) {
  call.updated = D.now();
  await D.setJSON(CALL_KEY(call.id), call);
  if (["ringing", "accepted"].includes(call.status)) {
    await D.setJSON(CALL_ACTIVE_ORDER(call.orderId), { callId: call.id, updated: call.updated });
    if (call.status === "ringing")
      await D.setJSON(CALL_INCOMING(call.calleeId), { callId: call.id, updated: call.updated });
  }
}

async function activeOrderForCall(me, orderId) {
  const o = await D.getJSON(D.O(orderId));
  if (!o) throw err("Order tidak ditemukan.", 404);
  D.normalizeOrder(o);
  if (o.customerId !== me.id && o.driverId !== me.id)
    throw err("Panggilan hanya untuk customer dan driver order ini.", 403);
  if (!o.driverId) throw err("Driver belum menerima order ini.");
  if (TERMINAL_ORDER.includes(o.statusV2))
    throw err("Order sudah selesai, panggilan tidak tersedia.");
  return o;
}

async function startCall(me, body) {
  const order = await activeOrderForCall(me, D.clean(body.orderId, 40));
  const offerSdp = String(body.sdp || "");
  if (offerSdp.length < 20 || offerSdp.length > 40000) throw err("Sinyal panggilan tidak valid.");
  const active = await D.getJSON(CALL_ACTIVE_ORDER(order.id));
  if (active && active.callId) {
    const prev = await loadCall(active.callId);
    if (prev && ["ringing", "accepted"].includes(prev.status))
      throw err("Sudah ada panggilan aktif pada order ini.", 409);
  }
  const calleeId = me.id === order.customerId ? order.driverId : order.customerId;
  const callee = await D.getJSON(D.U(calleeId));
  const call = {
    id: D.rid(7), orderId: order.id, category: order.category || "",
    callerId: me.id, calleeId,
    callerName: me.name, calleeName: callee ? callee.name : "",
    callerPhoto: me.photo || "", calleePhoto: (callee && callee.photo) || "",
    status: "ringing", offerSdp, answerSdp: "",
    iceFromCaller: [], iceFromCallee: [],
    created: D.now(), updated: D.now(), endedReason: "",
  };
  await saveCall(call);
  // Bangunkan penerima lewat FCM data-only prioritas tinggi.
  if (D.sendPush) {
    await D.sendPush(calleeId, {
      title: "Panggilan masuk Jasdor",
      body: me.name + " menelepon lewat Jasdor.",
      dataOnly: true, channel: "jasdor_call", ttlSeconds: 45,
      data: { kind: "call", type: "call", orderId: order.id, callId: call.id,
        marker: call.id, callerName: me.name },
    }).catch(() => {});
  }
  return { call: callOut(call, me.id) };
}

async function answerCall(me, body) {
  const call = await loadCall(D.clean(body.callId, 40));
  if (!call) throw err("Panggilan tidak ditemukan.", 404);
  if (call.calleeId !== me.id) throw err("Hanya penerima yang bisa menjawab panggilan.", 403);
  if (call.status !== "ringing") throw err("Panggilan sudah tidak berdering.");
  const sdp = String(body.sdp || "");
  if (sdp.length < 20 || sdp.length > 40000) throw err("Sinyal jawaban tidak valid.");
  call.answerSdp = sdp; call.status = "accepted";
  await saveCall(call);
  return { call: callOut(call, me.id) };
}

async function addIce(me, body) {
  const call = await loadCall(D.clean(body.callId, 40));
  if (!call) throw err("Panggilan tidak ditemukan.", 404);
  if (call.callerId !== me.id && call.calleeId !== me.id)
    throw err("Bukan panggilan Anda.", 403);
  const cand = String(body.candidate || "");
  if (!cand || cand.length > 2000) throw err("Kandidat jaringan tidak valid.");
  const list = me.id === call.callerId ? call.iceFromCaller : call.iceFromCallee;
  if (!list.includes(cand) && list.length < 60) list.push(cand);
  await saveCall(call);
  return { call: callOut(call, me.id) };
}

async function endCall(me, body) {
  const call = await loadCall(D.clean(body.callId, 40));
  if (!call) throw err("Panggilan tidak ditemukan.", 404);
  if (call.callerId !== me.id && call.calleeId !== me.id)
    throw err("Bukan panggilan Anda.", 403);
  const reason = D.clean(body.reason || "ended", 30);
  if (["ringing", "accepted"].includes(call.status)) {
    if (call.status === "ringing" && me.id === call.calleeId && reason === "rejected") {
      call.status = "rejected";
      await recordNotification(call.callerId, {
        kind: "call_rejected", title: "Panggilan ditolak",
        body: call.calleeName + " menolak panggilan. Lanjut lewat chat ya.",
        orderId: call.orderId, marker: call.id,
        senderId: call.calleeId, senderName: call.calleeName,
      }).catch(() => {});
    } else if (reason === "failed") {
      call.status = "failed";
      await recordNotification(me.id === call.callerId ? call.calleeId : call.callerId, {
        kind: "call_failed", title: "Panggilan gagal tersambung",
        body: "Jaringan tidak mendukung panggilan langsung. Lanjut lewat chat ya.",
        orderId: call.orderId, marker: call.id,
        senderId: me.id, senderName: me.name,
      }).catch(() => {});
    } else {
      call.status = call.status === "ringing" && me.id === call.callerId ? "missed" : "ended";
      if (call.status === "missed") {
        await recordNotification(call.calleeId, {
          kind: "call_missed", title: "Panggilan tak terjawab",
          body: call.callerName + " menelepon lewat Jasdor.",
          orderId: call.orderId, marker: call.id,
          senderId: call.callerId, senderName: call.callerName,
        }).catch(() => {});
      }
    }
    call.endedReason = reason;
    await saveCall(call);
  }
  return { call: callOut(call, me.id) };
}

async function getCall(me, body) {
  const call = await loadCall(D.clean(body.callId, 40));
  if (!call) throw err("Panggilan tidak ditemukan.", 404);
  if (call.callerId !== me.id && call.calleeId !== me.id)
    throw err("Bukan panggilan Anda.", 403);
  return { call: callOut(call, me.id) };
}

async function incomingCall(me) {
  const rec = await D.getJSON(CALL_INCOMING(me.id));
  if (!rec || !rec.callId) return { call: null };
  const call = await loadCall(rec.callId);
  if (!call || call.calleeId !== me.id || call.status !== "ringing") return { call: null };
  return { call: callOut(call, me.id) };
}

module.exports = {
  init, recordNotification, listNotifications, markNotificationRead,
  updateProfilePhoto, startCall, answerCall, addIce, endCall, getCall,
  incomingCall, callOut, NOTIF_KEY, CALL_KEY, CALL_TIMEOUT_MS,
};
