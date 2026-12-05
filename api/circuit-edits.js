// Vercel function: 전등·전열 도면의 수동 회로 지정 (GET: 목록, PUT: 한 기구 지정/해제).
// Who: any signed-in account (lib/guard.js). Storage = the same Redis as the board.
import { handleCircuitEdits } from "../lib/circuit-edits.js";
import { requireLogin } from "../lib/guard.js";
import { storeFromEnv } from "../lib/shared-board.js";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    const store = storeFromEnv(process.env);
    // Writes re-check the account in Redis; reads only verify the cookie signature.
    if (!(await requireLogin(req, res, { store, deep: req.method !== "GET" }))) return;
    let body = req.body;
    if (typeof body === "string") {
      if (body.length > 2048) return res.status(413).json({ error: "too_large" });
      try { body = JSON.parse(body); } catch { body = null; }
    }
    const out = await handleCircuitEdits({ method: req.method, body }, { store });
    return res.status(out.status).json(out.json);
  } catch (err) {
    return res.status(502).json({ error: "storage_error", message: String(err?.message || err) });
  }
}
