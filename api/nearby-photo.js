// RikChat Nearby — sajikan foto profil pengguna (data URL tersimpan di rikstore).
const STORE_URL = process.env.RIKSTORE_URL || "https://anonchat-prochat.vercel.app/api/rikstore";

module.exports = async (req, res) => {
  try {
    const id = String((req.query && req.query.id) || "");
    if (!/^[a-f0-9]{8,32}$/.test(id)) return res.status(400).send("id tidak valid");
    const r = await fetch(STORE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-rikstore-key": process.env.RIKSTORE_KEY || "" },
      body: JSON.stringify({ op: "get", key: "nearby:photo:" + id }),
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) return res.status(502).send("penyimpanan gagal");
    const data = await r.json();
    const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(data.value || "");
    if (!m) return res.status(404).send("foto tidak ditemukan");
    res.setHeader("Content-Type", m[1]);
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    res.setHeader("Access-Control-Allow-Origin", "*");
    return res.status(200).send(Buffer.from(m[2], "base64"));
  } catch {
    return res.status(500).send("server bermasalah");
  }
};
