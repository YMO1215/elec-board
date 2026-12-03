// Vercel function: login / logout / me / password, and account management for the 최고 관리자.
// See lib/auth.js for the actions and the session design.
import { handleAuth } from "../lib/auth.js";
import { storeFromEnv } from "../lib/shared-board.js";
import { isLocalHost } from "../lib/guard.js";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = {}; } }
  try {
    const out = await handleAuth(
      { method: req.method, query: req.query || {}, body: body || {}, cookie: req.headers.cookie || "" },
      { store: storeFromEnv(process.env), secure: !isLocalHost(req) },
    );
    if (out.setCookie) res.setHeader("Set-Cookie", out.setCookie);
    return res.status(out.status).json(out.json);
  } catch (err) {
    return res.status(502).json({ error: "storage_error", message: String(err?.message || err) });
  }
}
