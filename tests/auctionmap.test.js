import assert from "node:assert/strict";
import { test } from "node:test";

import { AREAS, STALLS } from "../js/auctionmap.js";
import { BREAKERS } from "../js/breakers.js";
import { breakersOf, matchStalls, normNo } from "../js/auctionview.js";

test("every stall on the map has its 25년 breaker(s); red-outlined stalls are exactly those with two", () => {
  const onMap = new Set(STALLS.map((s) => s.n));
  const withBreaker = new Set(BREAKERS.map((b) => b.n));
  assert.deepEqual([...onMap].filter((n) => !withBreaker.has(n)), []);
  assert.deepEqual([...withBreaker].filter((n) => !onMap.has(n)), []);
  const two = STALLS.filter((s) => breakersOf(s.n).length === 2).map((s) => s.n).sort();
  const red = STALLS.filter((s) => s.red).map((s) => s.n).sort();
  assert.deepEqual(two, red);
  for (const b of BREAKERS) {
    assert.ok([1, 2, 5, 6].includes(b.core), JSON.stringify(b));
    assert.match(b.panel, /^LN-1-[ABEF]1$/);
    assert.ok(["좌", "우"].includes(b.side) && b.no > 0);
  }
});

test("breakersOf: spot checks against the sheet", () => {
  assert.deepEqual(breakersOf("127").map((b) => `${b.core}-${b.side}${b.no}`), ["1-좌13", "1-우11"]);
  assert.deepEqual(breakersOf("229").map((b) => [b.panel, b.label, b.pillar]), [["LN-1-F1", "6-좌13", "C10 기둥"]]);
  assert.deepEqual(breakersOf("999"), []);
});

test("every 중도매인 number is on the map once, inside the floor image", () => {
  const nums = STALLS.map((s) => s.n);
  assert.equal(new Set(nums).size, nums.length, "duplicate numbers");
  assert.equal(nums.length, 119); // as counted on the 2025 poster
  for (const r of [...STALLS, ...AREAS]) {
    assert.ok(r.x >= 0 && r.y >= 0 && r.w > 0 && r.h > 0 && r.x + r.w <= 100 && r.y + r.h <= 100, JSON.stringify(r));
  }
  for (const n of ["127", "8", "93", "229", "270", "18"]) assert.ok(nums.includes(n), n);
});

test("normNo keeps the digits only and drops leading zeros", () => {
  assert.equal(normNo(" 127번 "), "127");
  assert.equal(normNo("007"), "7");
  assert.equal(normNo("0"), "0");
  assert.equal(normNo("경매장"), "");
});

test("matchStalls: exact stall + numbers starting with the query, in numeric order", () => {
  const stalls = [{ n: "1" }, { n: "18" }, { n: "120" }, { n: "15" }, { n: "218" }];
  assert.deepEqual(matchStalls(stalls, "18").exact, { n: "18" });
  const one = matchStalls(stalls, "1");
  assert.equal(one.exact.n, "1");
  assert.deepEqual(one.more.map((s) => s.n), ["15", "18", "120"]);
  assert.equal(matchStalls(stalls, "999").exact, null);
  assert.deepEqual(matchStalls(stalls, "").more, []);
});
