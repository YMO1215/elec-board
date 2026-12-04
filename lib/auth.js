// Login for the board. Framework-free (unit tested in tests/auth.test.js); the Vercel functions call these.
//
// Accounts live in the same Redis as the board, one JSON document under KEY_AUTH:
//   { secret, users: [{ id, username, name, hash, admin, ver, defaultPw, createdAt }] }
// The first time anything asks, the document is created with one 최고 관리자: admin / 1234 (defaultPw: true, so the
// app keeps asking to change it).
//
// Session = signed cookie (HMAC-SHA256 with `secret`), no Redis lookup needed to verify it:
//   base64url({ u: user id, v: user's ver, exp }) . base64url(hmac)
// `ver` goes up when the password changes or the account is deleted/reset, which locks out older cookies wherever
// the account is re-checked (every write, account action and full board read — the 10-second "unchanged?" polls and
// photo/PDF reads only check the signature, so they cost no extra Redis command).
import { createHmac, pbkdf2Sync, randomBytes, timingSafeEqual } from "node:crypto";

export const KEY_AUTH = "board:auth";
const KEY_FAIL = "board:authfail:";
export const COOKIE = "eb_session";
export const SESSION_DAYS = 30;
export const ADMIN_IDLE_MIN = 10; // 최고 관리자: signed out after 10 minutes without use
export const MAX_SESSION_MIN = 365 * 24 * 60; // the longest 로그인 유지 시간 a 최고 관리자 can give an account (1 year)
const ITERATIONS = 310_000;
const MAX_FAILS = 5; // then locked for LOCK_SEC
const LOCK_SEC = 10 * 60;
export const MIN_PASSWORD = 4;
const USERNAME = /^[a-z0-9가-힣._-]{2,32}$/; // 한글 아이디도 됨 (예: 이강현)
const BAD_USERNAME = "아이디는 한글·영문 소문자·숫자·. _ - 로 2~32자입니다.";

/** The same id however it was typed: NFC (macOS/iOS may send decomposed 한글), trimmed, lower case. */
export function normUsername(v) {
  return String(v ?? "").normalize("NFC").trim().toLowerCase();
}

// ---------------------------------------------------------------- passwords

/** Same format as the lighting-control program: pbkdf2_sha256$iterations$salt$hex. */
export function hashPassword(password, iterations = ITERATIONS) {
  const salt = randomBytes(16).toString("hex");
  const dk = pbkdf2Sync(String(password), salt, iterations, 32, "sha256").toString("hex");
  return `pbkdf2_sha256$${iterations}$${salt}$${dk}`;
}

export function verifyPassword(password, stored) {
  const parts = String(stored || "").split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2_sha256") return false;
  const [, iters, salt, hex] = parts;
  const want = Buffer.from(hex, "hex");
  const got = pbkdf2Sync(String(password), salt, Number(iters), want.length, "sha256");
  return want.length === got.length && timingSafeEqual(want, got);
}

// ---------------------------------------------------------------- tokens

const b64 = (buf) => Buffer.from(buf).toString("base64url");
const sign = (secret, payload) => b64(createHmac("sha256", secret).update(payload).digest());

/**
 * How long a session lasts without being renewed. 최고 관리자: ADMIN_IDLE_MIN — the app renews it (action=me) while
 * someone is using the board, so 10 minutes without use signs the account out even if the tab stays open
 * (the app logs out on its own at the same moment; the cookie expiring is the backstop, e.g. a closed laptop).
 * Everyone else: SESSION_DAYS, renewed at every app start.
 * An account with its own 로그인 유지 시간 (user.sessionMin, set by the 최고 관리자 in 계정 관리) uses that instead,
 * admin or not, and then behaves like the 최고 관리자 rule: renewed while in use, signed out after that long without use.
 */
export function sessionMs(user) {
  if (Number.isInteger(user?.sessionMin) && user.sessionMin > 0) return user.sessionMin * 60_000;
  return user?.admin ? ADMIN_IDLE_MIN * 60_000 : SESSION_DAYS * 86400_000;
}

/** The minutes after which the app signs this account out when unused, or null (no idle sign-out: the 30-day session). */
export function idleMinutes(u) {
  if (Number.isInteger(u?.sessionMin) && u.sessionMin > 0) return u.sessionMin;
  return u?.admin ? ADMIN_IDLE_MIN : null;
}

/** A 로그인 유지 시간 from the app: null = back to the default, a whole number of minutes 1..MAX_SESSION_MIN, else undefined (invalid). */
export function cleanSessionMin(v) {
  if (v === null) return null;
  const n = typeof v === "string" && /^\d+$/.test(v.trim()) ? Number(v) : v;
  return Number.isInteger(n) && n >= 1 && n <= MAX_SESSION_MIN ? n : undefined;
}

export function makeToken(secret, user, now = Date.now()) {
  const payload = b64(JSON.stringify({ u: user.id, v: user.ver, exp: now + sessionMs(user) }));
  return `${payload}.${sign(secret, payload)}`;
}

/** { u, v, exp } when the signature is ours and not expired, else null. */
export function readToken(secret, token, now = Date.now()) {
  const [payload, mac] = String(token || "").split(".");
  if (!payload || !mac) return null;
  const want = Buffer.from(sign(secret, payload));
  const got = Buffer.from(mac);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const t = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return t && typeof t.u === "string" && Number(t.exp) > now ? t : null;
  } catch {
    return null;
  }
}

export function parseCookies(header) {
  const out = {};
  for (const part of String(header || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export function sessionCookie(token, { secure = true, maxAgeSec = SESSION_DAYS * 86400 } = {}) {
  return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure ? "; Secure" : ""}`;
}

/** A fresh session cookie for this account (its lifetime: sessionMs). */
export function issueCookie(secret, user, { now = Date.now(), secure = true } = {}) {
  return sessionCookie(makeToken(secret, user, now), { secure, maxAgeSec: Math.round(sessionMs(user) / 1000) });
}

export function clearCookie({ secure = true } = {}) {
  return `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}`;
}

// ---------------------------------------------------------------- the account document

const newId = () => randomBytes(8).toString("hex");

export function seedAuth() {
  return {
    secret: randomBytes(32).toString("hex"),
    users: [{ id: newId(), username: "admin", name: "최고 관리자", hash: hashPassword("1234"), admin: true, ver: 1, defaultPw: true, createdAt: new Date().toISOString() }],
  };
}

// One-time changes to the account document, remembered in doc.migrations so each runs once.
const AUTH_MIGRATIONS = [
  // 2026-12-04: the admin account belongs to 박영모 (only if it still has the seeded name)
  ["admin-is-park", (doc) => { const a = doc.users.find((u) => u.username === "admin"); if (a && a.name === "최고 관리자") a.name = "박영모"; }],
];

async function migrateAuth(store, doc) {
  const done = new Set(doc.migrations ?? []);
  const todo = AUTH_MIGRATIONS.filter(([id]) => !done.has(id));
  if (!todo.length) return doc;
  for (const [id, change] of todo) { change(doc); done.add(id); }
  doc.migrations = [...done];
  await store.set(KEY_AUTH, JSON.stringify(doc));
  return doc;
}

export async function loadAuth(store) {
  const raw = await store.get(KEY_AUTH);
  if (raw) {
    let doc;
    try { doc = JSON.parse(raw); } catch { /* unreadable: never silently replace existing accounts */ throw new Error("account data unreadable"); }
    if (doc?.secret && Array.isArray(doc.users)) return migrateAuth(store, doc);
  }
  const doc = seedAuth();
  doc.migrations = AUTH_MIGRATIONS.map(([id]) => id); // a fresh board needs none of them
  await store.set(KEY_AUTH, JSON.stringify(doc));
  return doc;
}

const saveAuth = (store, doc) => store.set(KEY_AUTH, JSON.stringify(doc));

/** 검침일지: the 최고 관리자 always; other accounts only when the 최고 관리자 has granted it. */
export function canSeeJournal(u) {
  return Boolean(u && (u.admin || u.journal === true));
}

/** What the app may see about an account (never the hash). lanes: person ids this account sees, null = default. */
export function publicUser(u) {
  return {
    id: u.id, username: u.username, name: u.name, admin: Boolean(u.admin), defaultPw: Boolean(u.defaultPw),
    lanes: Array.isArray(u.lanes) ? u.lanes : null,
    journal: canSeeJournal(u), // effective right (admin: always)
    journalGranted: u.journal === true, // what the 최고 관리자 set (shown in 계정 관리)
    idleMin: idleMinutes(u), // the app signs out after this many minutes without use
    sessionMin: Number.isInteger(u.sessionMin) && u.sessionMin > 0 ? u.sessionMin : null, // what the 최고 관리자 set (null = default)
  };
}

/** Which person lanes an account sees: null (default) or a list of lane ids p1..p4. */
function cleanLanes(v) {
  if (v === null) return null;
  if (!Array.isArray(v)) return undefined; // invalid
  const ids = [...new Set(v.map(String))];
  return ids.every((x) => /^p[1-4]$/.test(x)) ? ids : undefined;
}

// ---------------------------------------------------------------- request guard

/**
 * Is this request signed in?  `deep` re-checks the account in Redis (exists, same ver); otherwise only the cookie's
 * signature and expiry (with the secret cached per warm instance).
 * -> { ok: true, user? } | { ok: false, status, json }
 */
let cachedSecret = null;
export async function checkSession({ cookie, deep = true }, { store, now = Date.now() }) {
  if (!store) return { ok: true, user: null }; // no shared storage: the app runs on this device only, nothing to guard
  const token = parseCookies(cookie)[COOKIE];
  const deny = { ok: false, status: 401, json: { error: "login_required", message: "로그인이 필요합니다." } };
  if (!token) return deny;
  if (!deep && cachedSecret) {
    return readToken(cachedSecret, token, now) ? { ok: true, user: null } : deny;
  }
  const doc = await loadAuth(store);
  cachedSecret = doc.secret;
  const t = readToken(doc.secret, token, now);
  const user = t && doc.users.find((u) => u.id === t.u && u.ver === t.v);
  // a 최고 관리자 holding a long cookie (made before the idle rule, or before being made 최고 관리자) signs in again
  if (user && Number(t.exp) > now + sessionMs(user) + 60_000) return deny;
  return user ? { ok: true, user } : deny;
}

export function resetSecretCache() { cachedSecret = null; } // tests

// ---------------------------------------------------------------- api/auth

const ok = (json, extra = {}) => ({ status: 200, json, ...extra });
const bad = (status, error, message) => ({ status, json: { error, message } });

function checkNewPassword(pw) {
  if (typeof pw !== "string" || pw.length < MIN_PASSWORD) return `비밀번호는 ${MIN_PASSWORD}자 이상이어야 합니다.`;
  if (pw.length > 128) return "비밀번호가 너무 깁니다.";
  return "";
}

/**
 * POST ?action=login {username, password} · POST ?action=logout · GET ?action=me
 * POST ?action=password {current, next}
 * 최고 관리자: GET ?action=users · POST ?action=add {username, name, password, admin}
 *            POST ?action=update {id, username?, name?, admin?, password?, journal?, lanes? (null = default | ["p2", …]),
 *                                 sessionMin? (로그인 유지 시간, minutes; null = default)}
 *            POST ?action=delete {id}
 * -> { status, json, setCookie? }
 */
export async function handleAuth({ method, query = {}, body = {}, cookie = "" }, { store, secure = true, now = Date.now() }) {
  if (!store) return bad(503, "not_configured", "공유 저장소가 연결되지 않아 로그인을 쓸 수 없습니다.");
  const action = String(query.action || "");
  const b = body && typeof body === "object" ? body : {};

  if (action === "login") {
    if (method !== "POST") return bad(405, "method_not_allowed");
    const username = normUsername(b.username);
    const failKey = KEY_FAIL + encodeURIComponent(username);
    if (Number(await store.get(failKey) || 0) >= MAX_FAILS) {
      return bad(429, "locked", `로그인을 ${MAX_FAILS}번 틀려 ${LOCK_SEC / 60}분 동안 잠겼습니다. 잠시 후 다시 시도하세요.`);
    }
    const doc = await loadAuth(store);
    const user = doc.users.find((u) => u.username === username);
    if (!user || !verifyPassword(String(b.password ?? ""), user.hash)) {
      const n = await store.incr(failKey, LOCK_SEC);
      const left = MAX_FAILS - n;
      return bad(401, "bad_credentials", left > 0 ? `아이디 또는 비밀번호가 올바르지 않습니다. (${left}번 더 틀리면 잠깁니다)` : `로그인이 ${LOCK_SEC / 60}분 동안 잠겼습니다.`);
    }
    await store.del(failKey);
    return ok({ user: publicUser(user) }, { setCookie: issueCookie(doc.secret, user, { now, secure }) });
  }

  if (action === "logout") return ok({ ok: true }, { setCookie: clearCookie({ secure }) });

  const s = await checkSession({ cookie, deep: true }, { store, now });
  if (!s.ok) return s;
  const me = s.user;
  const doc = await loadAuth(store);

  if (action === "me") {
    // sliding session: every app start pushes the expiry 30 days out (최고 관리자: 10 minutes, renewed while in use)
    return ok({ user: publicUser(me) }, { setCookie: issueCookie(doc.secret, me, { now, secure }) });
  }

  if (action === "password") {
    if (method !== "POST") return bad(405, "method_not_allowed");
    if (!verifyPassword(String(b.current ?? ""), me.hash)) return bad(400, "bad_current", "현재 비밀번호가 맞지 않습니다.");
    const problem = checkNewPassword(b.next);
    if (problem) return bad(400, "weak_password", problem);
    const u = doc.users.find((x) => x.id === me.id);
    Object.assign(u, { hash: hashPassword(b.next), ver: u.ver + 1, defaultPw: false });
    await saveAuth(store, doc);
    return ok({ user: publicUser(u) }, { setCookie: issueCookie(doc.secret, u, { now, secure }) }); // other devices log in again
  }

  // ---- 최고 관리자 only
  if (!["users", "add", "update", "delete"].includes(action)) return bad(400, "unknown_action");
  if (!me.admin) return bad(403, "forbidden", "최고 관리자만 할 수 있습니다.");
  const admins = () => doc.users.filter((u) => u.admin).length;

  if (action === "users") return ok({ users: doc.users.map(publicUser) });
  if (method !== "POST") return bad(405, "method_not_allowed");

  if (action === "add") {
    const username = normUsername(b.username);
    if (!USERNAME.test(username)) return bad(400, "bad_username", BAD_USERNAME);
    if (doc.users.some((u) => u.username === username)) return bad(409, "exists", "이미 있는 아이디입니다.");
    const problem = checkNewPassword(b.password);
    if (problem) return bad(400, "weak_password", problem);
    const name = String(b.name || "").trim().slice(0, 20) || username;
    const u = { id: newId(), username, name, hash: hashPassword(b.password), admin: Boolean(b.admin), ver: 1, defaultPw: false, createdAt: new Date(now).toISOString() };
    doc.users.push(u);
    await saveAuth(store, doc);
    return ok({ user: publicUser(u), users: doc.users.map(publicUser) });
  }

  const u = doc.users.find((x) => x.id === String(b.id || ""));
  if (!u) return bad(404, "not_found", "없는 계정입니다.");

  if (action === "update") {
    if (b.username !== undefined) { // change the login id (sessions stay: they are tied to the account, not the id)
      const username = normUsername(b.username);
      if (!USERNAME.test(username)) return bad(400, "bad_username", BAD_USERNAME);
      if (doc.users.some((x) => x.username === username && x.id !== u.id)) return bad(409, "exists", "이미 있는 아이디입니다.");
      u.username = username;
    }
    if (b.name !== undefined) u.name = String(b.name).trim().slice(0, 20) || u.username;
    if (b.journal !== undefined) { // 검침일지 권한 (최고 관리자 계정은 이것과 관계없이 항상 볼 수 있음)
      if (b.journal) u.journal = true; else delete u.journal;
    }
    if (b.sessionMin !== undefined) { // 로그인 유지 시간 (null = default: 최고 관리자 10분 · 그 밖 30일)
      const m = cleanSessionMin(b.sessionMin);
      if (m === undefined) return bad(400, "bad_session", `로그인 유지 시간은 1분 ~ ${MAX_SESSION_MIN}분(365일) 사이의 숫자여야 합니다.`);
      if (m === null) delete u.sessionMin; else u.sessionMin = m;
    }
    if (b.lanes !== undefined) {
      const lanes = cleanLanes(b.lanes);
      if (lanes === undefined) return bad(400, "bad_lanes", "보이는 칸 설정이 올바르지 않습니다.");
      if (lanes === null) delete u.lanes; else u.lanes = lanes;
    }
    if (b.admin !== undefined && Boolean(b.admin) !== u.admin) {
      if (!b.admin && admins() <= 1) return bad(400, "last_admin", "최고 관리자가 한 명은 있어야 합니다.");
      u.admin = Boolean(b.admin);
      u.ver += 1; // their open sessions pick up the new rights at the next login
    }
    if (b.password !== undefined) {
      const problem = checkNewPassword(b.password);
      if (problem) return bad(400, "weak_password", problem);
      Object.assign(u, { hash: hashPassword(b.password), ver: u.ver + 1, defaultPw: false });
    }
    await saveAuth(store, doc);
    const extra = u.id === me.id ? { setCookie: issueCookie(doc.secret, u, { now, secure }) } : {};
    return ok({ user: publicUser(u), users: doc.users.map(publicUser) }, extra);
  }

  // delete
  if (u.id === me.id) return bad(400, "self", "자기 계정은 지울 수 없습니다.");
  if (u.admin && admins() <= 1) return bad(400, "last_admin", "최고 관리자가 한 명은 있어야 합니다.");
  doc.users = doc.users.filter((x) => x.id !== u.id);
  await saveAuth(store, doc);
  return ok({ users: doc.users.map(publicUser) });
}
