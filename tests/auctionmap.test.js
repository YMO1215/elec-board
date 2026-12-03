import assert from "node:assert/strict";
import { test } from "node:test";

import { AREAS, STALLS } from "../js/auctionmap.js";
import { matchStalls, normNo } from "../js/auctionview.js";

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
