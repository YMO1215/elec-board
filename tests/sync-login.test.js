import assert from "node:assert/strict";
import { test } from "node:test";

import { handle, memoryStore } from "../lib/shared-board.js";
import { addTask, initialState, tasksOf } from "../js/store.js";
import { createSync } from "../js/sync.js";

/** api/board with a switchable login: while `signedOut()` every call answers 401 login_required. */
function fetchWithLogin(store, signedOut) {
  return async (url, opts = {}) => {
    if (signedOut()) return { status: 401, json: async () => ({ error: "login_required", message: "로그인이 필요합니다." }) };
    const u = new URL(url, "http://x/");
    const out = await handle({ method: opts.method || "GET", query: Object.fromEntries(u.searchParams), body: opts.body ? JSON.parse(opts.body) : undefined }, { store });
    return { status: out.status, json: async () => out.json };
  };
}

test("a change made after the session ended is kept and sent once signed in again", async () => {
  const store = memoryStore();
  let out = false;
  const statuses = [];
  const s = createSync({ fetchImpl: fetchWithLogin(store, () => out), onStatus: (x) => statuses.push(x) });
  assert.equal(await s.start(initialState()), true);
  out = true; // e.g. the password was changed on another device
  s.commit((st) => addTask(st, "p1", "로그아웃 중에 쓴 일", "t1"));
  await s.flush();
  assert.equal(s.pendingCount, 1, "not dropped");
  assert.equal(statuses.at(-1).detail, "login");
  assert.equal(tasksOf(s.view(), "p1").length, 1, "still on screen");
  out = false; // signed in again
  await s.flush();
  assert.equal(s.pendingCount, 0);
  assert.deepEqual(tasksOf((await store.read()).state, "p1").map((t) => t.id), ["t1"]);
});

test("start without a session reports login (not the old board-key error)", async () => {
  const statuses = [];
  const s = createSync({ fetchImpl: fetchWithLogin(memoryStore(), () => true), onStatus: (x) => statuses.push(x) });
  assert.equal(await s.start(initialState()), false);
  assert.deepEqual([statuses.at(-1).mode, statuses.at(-1).detail], ["local", "login"]);
});
