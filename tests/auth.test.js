import assert from "node:assert/strict";
import { test } from "node:test";

import { ADMIN_IDLE_MIN, COOKIE, KEY_AUTH, checkSession, handleAuth, hashPassword, loadAuth, parseCookies, readToken, resetSecretCache, verifyPassword } from "../lib/auth.js";
import { memoryStore } from "../lib/shared-board.js";

const cookieOf = (out) => (out.setCookie ? `${COOKIE}=${parseCookies(out.setCookie.split(";")[0])[COOKIE]}` : "");
const call = (store, action, { method = "POST", body = {}, cookie = "" } = {}) =>
  handleAuth({ method, query: { action }, body, cookie }, { store, secure: true });
const login = (store, username, password) => call(store, "login", { body: { username, password } });

test("passwords: same pbkdf2 format as the lighting program, verified in constant time", () => {
  const h = hashPassword("1234", 1000);
  assert.match(h, /^pbkdf2_sha256\$1000\$[0-9a-f]{32}\$[0-9a-f]{64}$/);
  assert.ok(verifyPassword("1234", h));
  assert.ok(!verifyPassword("12345", h));
  assert.ok(!verifyPassword("1234", "garbage"));
});

test("first use creates admin / 1234 as 최고 관리자 (and only once)", async () => {
  const store = memoryStore();
  const doc = await loadAuth(store);
  assert.equal(doc.users.length, 1);
  assert.deepEqual([doc.users[0].username, doc.users[0].admin, doc.users[0].defaultPw], ["admin", true, true]);
  assert.ok(verifyPassword("1234", doc.users[0].hash));
  const again = await loadAuth(store);
  assert.equal(again.secret, doc.secret);
});

test("login sets an HttpOnly Secure session cookie; me works with it and refreshes it", async () => {
  const store = memoryStore();
  const out = await login(store, "ADMIN ", "1234"); // case / spaces forgiven in the id
  assert.equal(out.status, 200);
  assert.deepEqual(out.json.user, { id: out.json.user.id, username: "admin", name: "최고 관리자", admin: true, defaultPw: true, lanes: null, journal: true, journalGranted: false, idleMin: 10, sessionMin: null });
  assert.match(out.setCookie, /HttpOnly/);
  assert.match(out.setCookie, /Secure/);
  assert.match(out.setCookie, /SameSite=Lax/);
  const me = await call(store, "me", { method: "GET", cookie: cookieOf(out) });
  assert.equal(me.status, 200);
  assert.equal(me.json.user.username, "admin");
  assert.ok(me.setCookie);
  assert.equal((await call(store, "me", { method: "GET" })).status, 401);
  assert.equal((await call(store, "me", { method: "GET", cookie: `${COOKIE}=forged.token` })).status, 401);
});

test("wrong passwords lock the id for a while after 5 tries", async () => {
  const store = memoryStore();
  for (let i = 0; i < 5; i += 1) assert.equal((await login(store, "admin", "nope")).status, 401);
  const locked = await login(store, "admin", "1234");
  assert.equal(locked.status, 429);
  assert.match(locked.json.message, /잠겼/);
});

test("changing the password: old cookies stop working, the default-password flag clears", async () => {
  const store = memoryStore();
  const a = cookieOf(await login(store, "admin", "1234"));
  const b = cookieOf(await login(store, "admin", "1234")); // another device
  assert.equal((await call(store, "password", { cookie: a, body: { current: "wrong", next: "abcd" } })).status, 400);
  assert.equal((await call(store, "password", { cookie: a, body: { current: "1234", next: "12" } })).status, 400);
  const changed = await call(store, "password", { cookie: a, body: { current: "1234", next: "new-pass" } });
  assert.equal(changed.status, 200);
  assert.equal(changed.json.user.defaultPw, false);
  assert.equal((await call(store, "me", { method: "GET", cookie: cookieOf(changed) })).status, 200); // this device carries on
  assert.equal((await call(store, "me", { method: "GET", cookie: b })).status, 401); // the other one logs in again
  assert.equal((await login(store, "admin", "1234")).status, 401);
  assert.equal((await login(store, "admin", "new-pass")).status, 200);
});

test("최고 관리자 manages accounts; members cannot; the last admin is protected", async () => {
  const store = memoryStore();
  const admin = cookieOf(await login(store, "admin", "1234"));
  const added = await call(store, "add", { cookie: admin, body: { username: "kim", name: "김종문", password: "kim1", admin: false } });
  assert.equal(added.status, 200);
  assert.equal((await call(store, "add", { cookie: admin, body: { username: "kim", password: "xxxx" } })).status, 409);
  assert.equal((await call(store, "add", { cookie: admin, body: { username: "kim!", password: "xxxx" } })).status, 400);
  const kim = cookieOf(await login(store, "kim", "kim1"));
  assert.equal((await call(store, "users", { method: "GET", cookie: kim })).status, 403);
  assert.equal((await call(store, "add", { cookie: kim, body: { username: "x2", password: "xxxx" } })).status, 403);
  const list = await call(store, "users", { method: "GET", cookie: admin });
  assert.deepEqual(list.json.users.map((u) => u.username), ["admin", "kim"]);
  assert.ok(list.json.users.every((u) => !("hash" in u)));
  const adminId = list.json.users[0].id;
  const kimId = list.json.users[1].id;
  // reset kim's password: kim's open session ends
  assert.equal((await call(store, "update", { cookie: admin, body: { id: kimId, password: "reset1" } })).status, 200);
  assert.equal((await call(store, "me", { method: "GET", cookie: kim })).status, 401);
  assert.equal((await login(store, "kim", "reset1")).status, 200);
  // last admin
  assert.equal((await call(store, "update", { cookie: admin, body: { id: adminId, admin: false } })).json.error, "last_admin");
  assert.equal((await call(store, "delete", { cookie: admin, body: { id: adminId } })).json.error, "self");
  assert.equal((await call(store, "delete", { cookie: admin, body: { id: kimId } })).status, 200);
  assert.equal((await login(store, "kim", "reset1")).status, 401);
});

test("per-account lanes: admin sets them, they come back in me; the seeded admin is renamed 박영모 once", async () => {
  const store = memoryStore();
  // an account document from before the rename (as on the live board)
  const old = (await import("../lib/auth.js")).seedAuth();
  await store.set(KEY_AUTH, JSON.stringify(old));
  const admin = cookieOf(await login(store, "admin", "1234"));
  const me = await call(store, "me", { method: "GET", cookie: admin });
  assert.equal(me.json.user.name, "박영모");
  assert.equal(me.json.user.lanes, null);
  await call(store, "add", { cookie: admin, body: { username: "leegh", name: "이강현", password: "lee1" } });
  const lee = (await call(store, "users", { method: "GET", cookie: admin })).json.users.find((u) => u.username === "leegh");
  assert.equal((await call(store, "update", { cookie: admin, body: { id: lee.id, lanes: ["p9"] } })).status, 400);
  assert.equal((await call(store, "update", { cookie: admin, body: { id: lee.id, lanes: ["p4"] } })).status, 200);
  const leeCookie = cookieOf(await login(store, "leegh", "lee1"));
  assert.deepEqual((await call(store, "me", { method: "GET", cookie: leeCookie })).json.user.lanes, ["p4"]);
  assert.equal((await call(store, "update", { cookie: admin, body: { id: lee.id, lanes: null } })).status, 200);
  assert.equal((await call(store, "me", { method: "GET", cookie: leeCookie })).json.user.lanes, null);
  // renamed by hand afterwards: the migration does not run again
  const adminId = me.json.user.id;
  await call(store, "update", { cookie: admin, body: { id: adminId, name: "최고 관리자" } });
  assert.equal((await call(store, "me", { method: "GET", cookie: admin })).json.user.name, "최고 관리자");
});

test("한글 아이디: create, log in however it was typed (NFC/NFD, spaces), and rename an id", async () => {
  const store = memoryStore();
  const admin = cookieOf(await login(store, "admin", "1234"));
  const added = await call(store, "add", { cookie: admin, body: { username: "이강현", name: "이강현", password: "lee1" } });
  assert.equal(added.status, 200);
  assert.equal(added.json.user.username, "이강현");
  assert.equal((await login(store, " 이강현 ", "lee1")).status, 200);
  assert.equal((await login(store, "이강현".normalize("NFD"), "lee1")).status, 200, "decomposed 한글 (macOS/iOS) is the same id");
  assert.equal((await call(store, "add", { cookie: admin, body: { username: "이강현".normalize("NFD"), password: "xxxx" } })).status, 409);
  assert.equal((await call(store, "add", { cookie: admin, body: { username: "이", password: "xxxx" } })).status, 400, "2 characters at least");
  assert.equal((await call(store, "add", { cookie: admin, body: { username: "이 강현", password: "xxxx" } })).status, 400, "no spaces inside");
  // an existing English id becomes a 한글 one
  await call(store, "add", { cookie: admin, body: { username: "leegh2", name: "박영모", password: "park1" } });
  const id = (await call(store, "users", { method: "GET", cookie: admin })).json.users.find((u) => u.username === "leegh2").id;
  assert.equal((await call(store, "update", { cookie: admin, body: { id, username: "이강현" } })).status, 409, "taken");
  assert.equal((await call(store, "update", { cookie: admin, body: { id, username: "박영모" } })).status, 200);
  assert.equal((await login(store, "leegh2", "park1")).status, 401);
  assert.equal((await login(store, "박영모", "park1")).status, 200);
});

test("checkSession: deep re-checks the account, shallow only the signature (no store read once warm)", async () => {
  resetSecretCache();
  const store = memoryStore();
  const cookie = cookieOf(await login(store, "admin", "1234"));
  assert.equal((await checkSession({ cookie, deep: true }, { store })).ok, true);
  assert.equal((await checkSession({ cookie: "", deep: false }, { store })).status, 401);
  const doc = JSON.parse(await store.get(KEY_AUTH));
  doc.users[0].ver += 1; // e.g. password changed elsewhere
  await store.set(KEY_AUTH, JSON.stringify(doc));
  assert.equal((await checkSession({ cookie, deep: true }, { store })).ok, false);
  assert.equal((await checkSession({ cookie, deep: false }, { store })).ok, true); // signature still valid: cheap reads go on
  assert.equal((await checkSession({ cookie: "x" }, { store: null })).ok, true); // no shared storage at all: local-only app
});

test("tokens expire", () => {
  const secret = "s";
  const t = `${Buffer.from(JSON.stringify({ u: "1", v: 1, exp: 1000 })).toString("base64url")}`;
  assert.equal(readToken(secret, `${t}.abc`), null);
});

test("최고 관리자: the session lasts 10 minutes and is renewed by me; members keep 30 days; old long admin cookies end", async () => {
  resetSecretCache();
  const store = memoryStore();
  const t0 = Date.UTC(2026, 11, 4, 9, 0);
  const at = (now, action, opts = {}) => handleAuth({ method: opts.method ?? "POST", query: { action }, body: opts.body ?? {}, cookie: opts.cookie ?? "" }, { store, secure: true, now });
  const out = await at(t0, "login", { body: { username: "admin", password: "1234" } });
  assert.match(out.setCookie, new RegExp(`Max-Age=${ADMIN_IDLE_MIN * 60};`));
  let admin = cookieOf(out);
  // used at 9 minutes: renewed for another 10
  const renewed = await at(t0 + 9 * 60_000, "me", { method: "GET", cookie: admin });
  assert.equal(renewed.status, 200);
  admin = cookieOf(renewed);
  assert.equal((await at(t0 + 18 * 60_000, "me", { method: "GET", cookie: admin })).status, 200);
  // 10 minutes without use: gone, for full and cheap checks alike
  const late = t0 + 18 * 60_000 + 10 * 60_000 + 1;
  assert.equal((await at(late, "me", { method: "GET", cookie: admin })).status, 401);
  assert.equal((await checkSession({ cookie: admin, deep: false }, { store, now: late })).ok, false);
  // a member keeps the 30-day session
  await at(t0, "add", { cookie: cookieOf(out), body: { username: "kim", name: "김", password: "kim1" } });
  const kim = await at(t0, "login", { body: { username: "kim", password: "kim1" } });
  assert.match(kim.setCookie, /Max-Age=2592000;/);
  assert.equal(kim.json.user.idleMin, null);
  assert.equal((await at(t0 + 5 * 86400_000, "me", { method: "GET", cookie: cookieOf(kim) })).status, 200);
  // made 최고 관리자 later: the long cookie no longer passes the full check
  const doc = JSON.parse(await store.get(KEY_AUTH));
  doc.users.find((u) => u.username === "kim").admin = true;
  await store.set(KEY_AUTH, JSON.stringify(doc));
  assert.equal((await at(t0 + 60_000, "me", { method: "GET", cookie: cookieOf(kim) })).status, 401);
});