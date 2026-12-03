// Vercel function: serve a stored photo from the app's own domain (GET ?u=<blob url>[&key=...]).
// The file name carries a random suffix, so the browser may keep it for good (privately: it is behind the login).
import { handlePhoto } from "../lib/photo-upload.js";
import { requireLogin } from "../lib/guard.js";

export default async function handler(req, res) {
  try {
    if (!(await requireLogin(req, res, { deep: false }))) return; // many images per page: signature check only
    const out = await handlePhoto({ method: req.method, query: req.query || {} }, { key: process.env.BOARD_KEY || null });
    if (out.status !== 200) {
      res.setHeader("Cache-Control", "no-store");
      return res.status(out.status).json(out.json);
    }
    res.setHeader("Content-Type", "image/jpeg");
    res.setHeader("Cache-Control", "private, max-age=31536000, immutable"); // this browser only: never the shared CDN
    return res.status(200).send(out.body);
  } catch (err) {
    res.setHeader("Cache-Control", "no-store");
    return res.status(502).json({ error: "storage_error", message: String(err?.message || err) });
  }
}
