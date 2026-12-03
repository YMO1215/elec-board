// Vercel function: 검침일지 자료 읽기. GET ? → JSON, GET ?print=YYYY-MM-DD|YYYY-MM → 인쇄용 HTML
// Who: signed in + 최고 관리자 or an account it granted + a PC browser (lib/guard.js journalGate).
import { handleJournalGet } from "../lib/journal-sync.js";
import { journalGate } from "../lib/guard.js";
import { storeFromEnv } from "../lib/shared-board.js";

export default async function handler(req, res) {
  try {
    const store = storeFromEnv(process.env);
    const gate = await journalGate({ headers: req.headers || {} }, { store });
    if (!gate.ok) {
      res.setHeader("Cache-Control", "no-store");
      return res.status(gate.status).json(gate.json);
    }
    const out = await handleJournalGet({ method: req.method, query: req.query || {} }, { store });
    if (out.html) {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.setHeader("Cache-Control", "private, no-cache");
      res.setHeader("X-Content-Type-Options", "nosniff");
      // 인쇄 화면에는 스크립트가 없음: 스크립트·외부 자원 전부 차단, 인라인 스타일만 허용
      res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'");
      return res.status(200).send(out.html);
    }
    res.setHeader("Cache-Control", "no-store");
    return res.status(out.status).json(out.json);
  } catch (err) {
    res.setHeader("Cache-Control", "no-store");
    return res.status(502).json({ error: "storage_error", message: String(err?.message || err) });
  }
}
