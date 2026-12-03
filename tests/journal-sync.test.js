import assert from "node:assert/strict";
import { test } from "node:test";

import {
  KEY_CURRENT, canonical, handleJournalGet, handleSync, readZip, resetJournalCache, sha256Hex, sign, verifyRequest,
} from "../lib/journal-sync.js";
import { memoryStore } from "../lib/shared-board.js";
import { COOKIE, handleAuth, parseCookies } from "../lib/auth.js";
import { isMobileRequest, journalGate } from "../lib/guard.js";
import { fakePackage, makeZip } from "./helpers/journal-fake.js";

const KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const NOW = 1796600000 * 1000;
const EMPTY = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

/** Signed request exactly as the PC program sends it. */
function req({ op, pkg = "", i, n, body = Buffer.alloc(0), time = String(NOW / 1000), key = KEY }) {
  const bodySha = sha256Hex(body);
  const query = { op, ...(pkg ? { pkg } : {}), ...(i !== undefined ? { i: String(i), n: String(n) } : {}) };
  const headers = { "x-kjil-time": time, "x-kjil-content-sha256": bodySha, "x-kjil-sign": sign(key, { op, pkg, i: i === undefined ? "" : String(i), time, bodySha }) };
  return { method: "POST", query, headers, body };
}

/** Fake Vercel Blob: put stores bytes under a random-suffixed URL, fetchImpl reads them back, del records calls. */
function fakeBlob() {
  const files = new Map();
  const deleted = [];
  let n = 0;
  return {
    files, deleted,
    put: async (path, body) => { const url = `https://blob.test/${path}-${(n += 1)}`; files.set(url, Buffer.from(body)); return { url }; },
    del: async (urls) => { for (const u of urls) { deleted.push(u); files.delete(u); } },
    fetchImpl: async (url) => (files.has(url)
      ? { ok: true, status: 200, arrayBuffer: async () => files.get(url) }
      : { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) }),
  };
}
const deps = (store, blob) => ({ store, put: blob.put, del: blob.del, fetchImpl: blob.fetchImpl, key: KEY, now: NOW });

/** Upload a package in `parts` pieces, then commit. */
async function upload(store, blob, pack, parts = 2) {
  const size = Math.ceil(pack.zip.length / parts);
  for (let i = 0; i < parts; i += 1) {
    const out = await handleSync(req({ op: "part", pkg: pack.commit.packageId, i, n: parts, body: pack.zip.subarray(i * size, (i + 1) * size) }), deps(store, blob));
    assert.equal(out.status, 200, JSON.stringify(out.json));
  }
  return handleSync(req({ op: "commit", pkg: pack.commit.packageId, body: Buffer.from(JSON.stringify({ ...pack.commit, parts })) }), deps(store, blob));
}

test("fixed test vectors = the PC program (.NET HMACSHA256)", () => {
  assert.equal(sha256Hex(Buffer.alloc(0)), EMPTY);
  assert.equal(canonical({ op: "ping", pkg: "", i: "", time: "1796600000", bodySha: EMPTY }), `KJIL1\nping\n\n\n1796600000\n${EMPTY}`);
  assert.equal(sign(KEY, { op: "ping", pkg: "", i: "", time: "1796600000", bodySha: EMPTY }), "f177cc0cd31d66ab0214c2f38a8437079fbf116f1c453836abf6e592ee6ede39");
  assert.equal(sign(KEY, { op: "part", pkg: "20261204013516-2d728c10", i: "0", time: "1796600000", bodySha: EMPTY }), "544092cbd977cbef681de00c5c3114cbed25ce5cec5e92a3e0372bccf07594b4");
});

test("verifyRequest: good passes; wrong key, stale time, body hash, no key, changed i are refused", () => {
  const ok = req({ op: "ping" });
  assert.equal(verifyRequest(ok, { key: KEY, now: NOW }), null);
  assert.equal(verifyRequest(req({ op: "ping", key: "f".repeat(64) }), { key: KEY, now: NOW }).json.error, "bad_signature");
  assert.equal(verifyRequest(req({ op: "ping", time: String(NOW / 1000 - 301) }), { key: KEY, now: NOW }).json.error, "stale_time");
  assert.equal(verifyRequest({ ...ok, body: Buffer.from("x") }, { key: KEY, now: NOW }).status, 400);
  assert.equal(verifyRequest(ok, { key: null, now: NOW }).status, 503);
  const part = req({ op: "part", pkg: "20261204013516-2d728c10", i: 0, n: 2, body: Buffer.from("abc") });
  assert.equal(verifyRequest(part, { key: KEY, now: NOW }), null);
  assert.equal(verifyRequest({ ...part, query: { ...part.query, i: "1" } }, { key: KEY, now: NOW }).json.error, "bad_signature", "i is signed");
});

test("ping answers with the current package (or null)", async () => {
  const store = memoryStore();
  const out = await handleSync(req({ op: "ping" }), deps(store, fakeBlob()));
  assert.deepEqual(out, { status: 200, json: { ok: true, current: null } });
});

test("part -> commit: current package set, parts and the previous package removed", async () => {
  const store = memoryStore();
  const blob = fakeBlob();
  const first = fakePackage({ packageId: "20261203010000-aaaaaaaa" });
  assert.equal((await upload(store, blob, first)).status, 200);
  const firstUrl = JSON.parse(await store.get(KEY_CURRENT)).url;
  const pack = fakePackage();
  const out = await upload(store, blob, pack, 2);
  assert.deepEqual(out, { status: 200, json: { ok: true, packageId: pack.commit.packageId, dayCount: pack.journal.days.length } });
  const cur = JSON.parse(await store.get(KEY_CURRENT));
  assert.equal(cur.packageId, pack.commit.packageId);
  assert.deepEqual(cur.months, ["2026-11", "2026-12"]);
  assert.equal(cur.dayCount, 32);
  assert.ok(blob.files.has(cur.url));
  assert.ok(blob.deleted.includes(firstUrl), "previous package deleted");
  assert.equal(blob.deleted.filter((u) => u.includes("/parts/")).length, 4, "both uploads' 2 parts deleted");
  assert.equal(await store.get(`journal:parts:${pack.commit.packageId}`), null);
});

test("commit refuses missing parts, wrong size/hash and a tampered file inside", async () => {
  const pack = fakePackage();
  const pkg = pack.commit.packageId;
  { // missing part: only part 0 of 2
    const store = memoryStore(); const blob = fakeBlob();
    await handleSync(req({ op: "part", pkg, i: 0, n: 2, body: pack.zip.subarray(0, 100) }), deps(store, blob));
    const out = await handleSync(req({ op: "commit", pkg, body: Buffer.from(JSON.stringify({ ...pack.commit, parts: 2 })) }), deps(store, blob));
    assert.equal(out.json.error, "missing_part");
  }
  { // wrong hash
    const store = memoryStore(); const blob = fakeBlob();
    await handleSync(req({ op: "part", pkg, i: 0, n: 1, body: pack.zip }), deps(store, blob));
    const out = await handleSync(req({ op: "commit", pkg, body: Buffer.from(JSON.stringify({ ...pack.commit, sha256: "0".repeat(64) })) }), deps(store, blob));
    assert.equal(out.json.error, "bad_package");
  }
  { // a file whose content does not match the manifest
    const bad = fakePackage();
    const manifest = JSON.parse(JSON.stringify(bad.manifest));
    manifest.files.find((f) => f.name === "journal.json").sha256 = "1".repeat(64);
    const files = { "manifest.json": JSON.stringify(manifest), "journal.json": JSON.stringify(bad.journal) };
    const zip = makeZip(files);
    const commit = { ...bad.commit, size: zip.length, sha256: sha256Hex(zip) };
    const store = memoryStore(); const blob = fakeBlob();
    await handleSync(req({ op: "part", pkg, i: 0, n: 1, body: zip }), deps(store, blob));
    const out = await handleSync(req({ op: "commit", pkg, body: Buffer.from(JSON.stringify(commit)) }), deps(store, blob));
    assert.equal(out.json.error, "bad_package");
    assert.match(out.json.message, /파일 해시 불일치/);
  }
});

test("the same signed request twice -> 409 replay", async () => {
  const store = memoryStore();
  const r = req({ op: "ping" });
  assert.equal((await handleSync(r, deps(store, fakeBlob()))).status, 200);
  assert.equal((await handleSync(r, deps(store, fakeBlob()))).json.error, "replay");
});

test("handleJournalGet: 404 before any upload, JSON meta, day and month print, bad print", async () => {
  resetJournalCache();
  const store = memoryStore();
  const blob = fakeBlob();
  assert.equal((await handleJournalGet({ method: "GET" }, { store, fetchImpl: blob.fetchImpl })).json.error, "no_data");
  const pack = fakePackage();
  await upload(store, blob, pack, 1);
  const out = await handleJournalGet({ method: "GET" }, { store, fetchImpl: blob.fetchImpl });
  assert.equal(out.json.meta.packageId, pack.commit.packageId);
  assert.equal(out.json.meta.dayCount, 32);
  assert.equal(out.json.journal.days.length, 32);
  assert.ok(!("url" in out.json.meta), "the Blob address never goes to the browser");
  const day = await handleJournalGet({ method: "GET", query: { print: "2026-11-03" } }, { store, fetchImpl: blob.fetchImpl });
  assert.match(day.html, /검침일지 2026-11-03/);
  const month = await handleJournalGet({ method: "GET", query: { print: "2026-11" } }, { store, fetchImpl: blob.fetchImpl });
  assert.equal((month.html.match(/class='page'/g) || []).length, 30, "one page per day of November");
  assert.match(month.html, /<title>검침일지_2026-11<\/title>/);
  assert.equal((await handleJournalGet({ method: "GET", query: { print: "2026/11" } }, { store, fetchImpl: blob.fetchImpl })).status, 400);
  assert.equal((await handleJournalGet({ method: "GET", query: { print: "2025-01-01" } }, { store, fetchImpl: blob.fetchImpl })).status, 404);
});

test("엑셀 입력값: each day's 금일 지침 and its time come through to the screen; shown with two decimals", async () => {
  resetJournalCache();
  const store = memoryStore();
  const blob = fakeBlob();
  await upload(store, blob, fakePackage(), 1);
  const { journal } = (await handleJournalGet({ method: "GET" }, { store, fetchImpl: blob.fetchImpl })).json;
  const d = journal.days.find((x) => x.date === "2026-11-03");
  assert.deepEqual(Object.keys(d.reading), ["GM", "GP", "GL", "IM", "IP", "IL", "SD", "SN"]);
  assert.equal(d.readAt, "2026-11-04 07:00");
  const prev = journal.days.find((x) => x.date === "2026-11-02");
  assert.ok(Math.abs((d.reading.GM - prev.reading.GM) * 7200 - d.daily.GM) < 7200 * 0.01, "(금일 − 전일) × 배율 ≈ 일일 사용량");
  const { fmtReading } = await import("../js/journalview.js");
  assert.equal(fmtReading(12345.6), "12,345.60");
  assert.equal(fmtReading(null), "");
});

test("readZip refuses too many entries and too much unzipped data", () => {
  const zip = makeZip({ "a.txt": "x".repeat(1000), "b.txt": "y" });
  assert.throws(() => readZip(zip, { maxEntries: 1 }), /항목이 너무 많음/);
  assert.throws(() => readZip(zip, { maxUnzipped: 500 }), /풀린 크기가 너무 큼/);
  assert.equal(readZip(zip).read("a.txt").length, 1000);
});

// ---- who may read: signed in · 최고 관리자 or granted · PC

const PC = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";
const PHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const cookieOf = (out) => `${COOKIE}=${parseCookies(out.setCookie.split(";")[0])[COOKIE]}`;
const auth = (store, action, body = {}, cookie = "", method = "POST") => handleAuth({ method, query: { action }, body, cookie }, { store });

test("journal access: 최고 관리자 yes; a member only once granted; never from a phone", async () => {
  const store = memoryStore();
  const admin = cookieOf(await auth(store, "login", { username: "admin", password: "1234" }));
  await auth(store, "add", { username: "이강현", name: "이강현", password: "lee1" }, admin);
  const lee = cookieOf(await auth(store, "login", { username: "이강현", password: "lee1" }));
  const gate = (cookie, ua = PC, extra = {}) => journalGate({ headers: { cookie, "user-agent": ua, ...extra } }, { store });

  assert.equal((await gate("")).status, 401);
  assert.equal((await gate(admin)).ok, true);
  assert.equal((await gate(admin, PHONE)).json.error, "pc_only");
  assert.equal((await gate(admin, PC, { "sec-ch-ua-mobile": "?1" })).json.error, "pc_only");
  assert.equal((await gate(lee)).json.error, "forbidden");

  const users = (await auth(store, "users", {}, admin, "GET")).json.users;
  const leeId = users.find((u) => u.username === "이강현").id;
  assert.deepEqual(users.map((u) => u.journal), [true, false], "admin always has it");
  assert.equal((await auth(store, "update", { id: leeId, journal: true }, admin)).status, 200);
  assert.equal((await gate(lee)).ok, true);
  assert.equal((await auth(store, "me", {}, lee, "GET")).json.user.journal, true);
  assert.equal((await gate(lee, PHONE)).json.error, "pc_only");
  await auth(store, "update", { id: leeId, journal: false }, admin);
  assert.equal((await gate(lee)).json.error, "forbidden", "taken back at once");
  assert.equal((await auth(store, "update", { id: leeId, journal: true }, lee)).status, 403, "members cannot grant themselves");
});

test("isMobileRequest: phones and tablets by Client Hints or User-Agent", () => {
  assert.equal(isMobileRequest({ "user-agent": PC }), false);
  assert.equal(isMobileRequest({ "user-agent": PHONE }), true);
  assert.equal(isMobileRequest({ "user-agent": "Mozilla/5.0 (Linux; Android 14; SM-S918N) Chrome/140.0 Mobile Safari/537.36" }), true);
  assert.equal(isMobileRequest({ "user-agent": PC, "sec-ch-ua-mobile": "?1" }), true);
  assert.equal(isMobileRequest({ "user-agent": PC, "sec-ch-ua-mobile": "?0" }), false);
});
