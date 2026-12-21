// Temanggung Kita — sajikan foto postingan (base64 JPEG tersimpan di rikstore).
const STORE_URL = process.env.RIKSTORE_URL || "https://anonchat-prochat.vercel.app/api/rikstore";

module.exports = async (req, res) => {
  try {
    const id = String((req.query && req.query.id) || "");
    if (!/^[a-f0-9]{8,32}$/.test(id)) return res.status(400).send("id tidak valid");
    const r = await fetch(STORE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-rikstore-key": process.env.RIKSTORE_KEY || "" },
      body: JSON.stringify({ op: "get", key: "temanggung:photo:" + id }),
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) return res.status(502).send("penyimpanan gagal");
    const data = await r.json();
    let value = String(data.value || "");
    const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(value);
    let type = "image/jpeg";
    if (m) { type = m[1]; value = m[2]; }
    if (!/^[A-Za-z0-9+/=]+$/.test(value)) return res.status(404).send("foto tidak ditemukan");
    res.setHeader("Content-Type", type);
    res.setHeader("Cache-Control", "public, max-age=86400");
    res.setHeader("Access-Control-Allow-Origin", "*");
    return res.status(200).send(Buffer.from(value, "base64"));
  } catch {
    return res.status(500).send("server bermasalah");
  }
};
