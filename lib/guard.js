// The login check every Vercel function runs before doing anything (see lib/auth.js).
import { checkSession } from "./auth.js";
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
