import assert from "node:assert/strict";
import { test, mock } from "node:test";

import { RENEW_MS, idleLeft, shouldRenew, watchIdle } from "../js/idle.js";

test("idleLeft / shouldRenew", () => {
  assert.equal(idleLeft(0, 5 * 60_000, 10 * 60_000), 5 * 60_000);
  assert.equal(idleLeft(0, 11 * 60_000, 10 * 60_000), 0);
  assert.equal(shouldRenew(100, 0, RENEW_MS), true);
  assert.equal(shouldRenew(100, 0, RENEW_MS - 1), false, "at most once a minute");
  assert.equal(shouldRenew(0, 100, 10 * RENEW_MS), false, "not used since the last renewal: nothing to renew");
});

test("watchIdle: use keeps the session, 10 minutes without use signs out, other tabs count", async () => {
  mock.timers.enable({ apis: ["setInterval", "Date"], now: 0 });
  const win = new EventTarget();
  const doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
  globalThis.window = win; globalThis.document = doc;
  const mem = new Map();
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  let renewals = 0; let idle = 0;
  const stop = watchIdle({ idleMs: 10 * 60_000, renew: async () => { renewals += 1; return true; }, onIdle: () => { idle += 1; }, storage });
  try {
    const flush = () => new Promise((r) => setImmediate(r));
    // a click at 9 minutes: no sign-out at 10, the session is renewed
    mock.timers.tick(9 * 60_000); win.dispatchEvent(new Event("pointerdown"));
    mock.timers.tick(15_000); await flush();
    assert.equal(idle, 0); assert.equal(renewals, 1);
    mock.timers.tick(5 * 60_000); await flush();
    assert.equal(idle, 0);
    // another tab is used now (14:15, shared last-use time); this one was last used at 9:00
    mem.set("elec-board:last-use", String(Date.now()));
    mock.timers.tick(9 * 60_000); await flush();
    assert.equal(idle, 0, "the other tab's use counts");
    mock.timers.tick(60_000); await flush();
    assert.equal(idle, 1, "10 minutes after the last use anywhere");
    mock.timers.tick(10 * 60_000); await flush();
    assert.equal(idle, 1, "only once");
  } finally {
    stop(); mock.timers.reset(); delete globalThis.window; delete globalThis.document;
  }
});

test("watchIdle: the server session already ended -> sign out at the next renewal", async () => {
  mock.timers.enable({ apis: ["setInterval", "Date"], now: 0 });
  globalThis.window = new EventTarget(); globalThis.document = Object.assign(new EventTarget(), { visibilityState: "visible" });
  let idle = 0;
  const stop = watchIdle({ idleMs: 10 * 60_000, renew: async () => false, onIdle: () => { idle += 1; }, storage: { getItem: () => null, setItem() {} } });
  try {
    mock.timers.tick(2 * 60_000); window.dispatchEvent(new Event("keydown"));
    mock.timers.tick(15_000); await new Promise((r) => setImmediate(r));
    assert.equal(idle, 1);
  } finally {
    stop(); mock.timers.reset(); delete globalThis.window; delete globalThis.document;
  }
});
