import assert from "node:assert/strict";
import { test } from "node:test";

import { COOKIE, MAX_SESSION_MIN, checkSession, cleanSessionMin, handleAuth, idleMinutes, parseCookies, resetSecretCache, sessionMs } from "../lib/auth.js";
import { minutesText } from "../js/idle.js";
import { memoryStore } from "../lib/shared-board.js";

const cookieOf = (out) => (out.setCookie ? `${COOKIE}=${parseCookies(out.setCookie.split(";")[0])[COOKIE]}` : "");

async function board() {
  resetSecretCache();
  const store = memoryStore();
  const t0 = Date.UTC(2026, 11, 5, 9, 0);
  const at = (now, action, opts = {}) => handleAuth({ method: opts.method ?? "POST", query: { action }, body: opts.body ?? {}, cookie: opts.cookie ?? "" }, { store, secure: true, now });
  const admin = await at(t0, "login", { body: { username: "admin", password: "1234" } });
  const add = await at(t0, "add", { cookie: cookieOf(admin), body: { username: "kim", name: "김", password: "kim1" } });
  return { store, t0, at, adminCookie: cookieOf(admin), kimId: add.json.user.id };
}

test("sessionMs / idleMinutes: own setting first, then the old defaults", () => {
  assert.equal(sessionMs({ admin: true }), 10 * 60_000);
  assert.equal(sessionMs({ admin: false }), 30 * 86400_000);
  assert.equal(sessionMs({ admin: false, sessionMin: 60 }), 60 * 60_000);
  assert.equal(sessionMs({ admin: true, sessionMin: 480 }), 480 * 60_000);
  assert.equal(idleMinutes({ admin: true }), 10);
  assert.equal(idleMinutes({ admin: false }), null);
  assert.equal(idleMinutes({ admin: false, sessionMin: 90 }), 90);
  assert.equal(idleMinutes({ admin: true, sessionMin: 1440 }), 1440);
});

test("cleanSessionMin: whole minutes 1..a year, null = default, anything else invalid", () => {
  assert.equal(cleanSessionMin(null), null);
  assert.equal(cleanSessionMin(60), 60);
  assert.equal(cleanSessionMin("90"), 90);
  assert.equal(cleanSessionMin(MAX_SESSION_MIN), MAX_SESSION_MIN);
  for (const bad of [0, -5, 1.5, MAX_SESSION_MIN + 1, "abc", "", NaN, undefined, {}, [], true]) assert.equal(cleanSessionMin(bad), undefined, String(bad));
});

test("the 최고 관리자 sets a member's 로그인 유지 시간: login cookie, idleMin and sign-out follow it", async () => {
  const { at, t0, adminCookie, kimId } = await board();
  const set = await at(t0, "update", { cookie: adminCookie, body: { id: kimId, sessionMin: 60 } });
  assert.equal(set.status, 200);
  const kimRow = set.json.users.find((u) => u.id === kimId);
  assert.equal(kimRow.sessionMin, 60);
  assert.equal(kimRow.idleMin, 60);
  const kim = await at(t0, "login", { body: { username: "kim", password: "kim1" } });
  assert.match(kim.setCookie, /Max-Age=3600;/);
  assert.equal(kim.json.user.idleMin, 60);
  // used within the hour: renewed; unused for an hour: gone
  const renewed = await at(t0 + 50 * 60_000, "me", { method: "GET", cookie: cookieOf(kim) });
  assert.equal(renewed.status, 200);
  assert.equal((await at(t0 + 50 * 60_000 + 61 * 60_000, "me", { method: "GET", cookie: cookieOf(renewed) })).status, 401);
});

test("a longer time for the 최고 관리자 account itself, and null puts the default back", async () => {
  const { at, t0, adminCookie, store } = await board();
  const me = (await at(t0, "users", { method: "GET", cookie: adminCookie })).json.users.find((u) => u.username === "admin");
  const set = await at(t0, "update", { cookie: adminCookie, body: { id: me.id, sessionMin: 480 } });
  assert.equal(set.status, 200);
  assert.match(set.setCookie, /Max-Age=28800;/); // the cookie of the account that changed itself is renewed at once
  const back = await at(t0, "update", { cookie: cookieOf(set), body: { id: me.id, sessionMin: null } });
  assert.equal(back.json.user.sessionMin, null);
  assert.equal(back.json.user.idleMin, 10);
  assert.match(back.setCookie, /Max-Age=600;/);
  const doc = JSON.parse(await store.get("board:auth"));
  assert.equal("sessionMin" in doc.users.find((u) => u.username === "admin"), false, "default = nothing stored");
});

test("shortening: a member's older long cookie stops working at the next full check", async () => {
  const { at, t0, adminCookie, kimId, store } = await board();
  const kim = await at(t0, "login", { body: { username: "kim", password: "kim1" } }); // 30-day cookie
  assert.equal((await at(t0 + 60_000, "me", { method: "GET", cookie: cookieOf(kim) })).status, 200);
  await at(t0 + 120_000, "update", { cookie: adminCookie, body: { id: kimId, sessionMin: 30 } });
  assert.equal((await at(t0 + 180_000, "me", { method: "GET", cookie: cookieOf(kim) })).status, 401, "must sign in again for the new rule");
  assert.equal((await checkSession({ cookie: cookieOf(kim), deep: true }, { store, now: t0 + 180_000 })).ok, false);
});

test("invalid values and non-admins are refused", async () => {
  const { at, t0, adminCookie, kimId } = await board();
  for (const sessionMin of [0, -1, 2.5, "x", MAX_SESSION_MIN + 1]) {
    const out = await at(t0, "update", { cookie: adminCookie, body: { id: kimId, sessionMin } });
    assert.equal(out.status, 400, String(sessionMin));
    assert.equal(out.json.error, "bad_session");
  }
  const kim = await at(t0, "login", { body: { username: "kim", password: "kim1" } });
  const denied = await at(t0, "update", { cookie: cookieOf(kim), body: { id: kimId, sessionMin: 9999 } });
  assert.equal(denied.status, 403);
});

test("minutesText", () => {
  assert.deepEqual([10, 30, 60, 90, 120, 480, 1440, 2880, 10080, 43200, 1500].map(minutesText),
    ["10분", "30분", "1시간", "90분", "2시간", "8시간", "1일", "2일", "7일", "30일", "25시간"]);
});
