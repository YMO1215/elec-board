// Vercel function: 검침일지 PC 프로그램이 자료를 올리는 곳 (로그인 없음, HMAC 서명으로만 인증 — lib/journal-sync.js)
import { handleSync } from "../lib/journal-sync.js";
import { storeFromEnv } from "../lib/shared-board.js";

async function readBody(req) {
  if (Buffer.isBuffer(req.body)) return req.body;
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks);
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    const { put, del } = await import("@vercel/blob");
    // the signature is checked over the raw bytes as received (never re-serialised JSON)
    const body = req.method === "POST" ? await readBody(req) : Buffer.alloc(0);
    const out = await handleSync({ method: req.method, query: req.query || {}, headers: req.headers || {}, body },
      { store: storeFromEnv(process.env), put, del, key: process.env.JOURNAL_SYNC_KEY || null });
    return res.status(out.status).json(out.json);
  } catch (err) {
    return res.status(502).json({ error: "storage_error", message: String(err?.message || err) });
  }
}
