// The login check every Vercel function runs before doing anything (see lib/auth.js).
import { canSeeJournal, checkSession } from "./auth.js";
import { storeFromEnv } from "./shared-board.js";

/** http://localhost during development: the session cookie cannot be `Secure` there. */
export function isLocalHost(req) {
  return /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(String(req.headers?.host || ""));
}

/**
 * true when the request may go on; otherwise the 401 has been sent and the caller just returns.
 * deep: re-check the account in Redis (writes, deletes, full reads); shallow: signature only (cheap reads).
 */
export async function requireLogin(req, res, { deep = true, store = storeFromEnv(process.env) } = {}) {
  const s = await checkSession({ cookie: req.headers?.cookie || "", deep }, { store });
  if (s.ok) return true;
  res.setHeader("Cache-Control", "no-store");
  res.status(s.status).json(s.json);
  return false;
}

/**
 * A phone or tablet browser, by its own words: Client Hints (Sec-CH-UA-Mobile: ?1) or the User-Agent.
 * Best effort — a phone switched to "desktop site" looks like a PC; the app also shows the tab on PCs only.
 */
export function isMobileRequest(headers = {}) {
  if (String(headers["sec-ch-ua-mobile"] || "") === "?1") return true;
  return /Mobi|Android|iPhone|iPad|iPod|Windows Phone|webOS|BlackBerry|Opera Mini/i.test(String(headers["user-agent"] || ""));
}

/**
 * 검침일지: signed in (account re-checked) · the 최고 관리자 or an account they granted · on a PC.
 * -> { ok: true, user } | { ok: false, status, json }
 */
export async function journalGate({ headers = {} }, { store }) {
  const s = await checkSession({ cookie: headers.cookie || "", deep: true }, { store });
  if (!s.ok) return s;
  if (!store) return { ok: true, user: null }; // no shared storage: the reader answers 503 itself
  if (!canSeeJournal(s.user)) return { ok: false, status: 403, json: { error: "forbidden", message: "검침일지를 볼 권한이 없습니다. 최고 관리자에게 요청하세요." } };
  if (isMobileRequest(headers)) return { ok: false, status: 403, json: { error: "pc_only", message: "검침일지는 PC에서 로그인했을 때만 볼 수 있습니다." } };
  return { ok: true, user: s.user };
}
