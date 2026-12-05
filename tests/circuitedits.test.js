import assert from "node:assert/strict";
import { test } from "node:test";

import { applyAllEdits, applyEdit, findCircuit, posKey, scopeKey } from "../js/circuitedits.js";
import { handleCircuitEdits } from "../lib/circuit-edits.js";
import { memoryStore } from "../lib/shared-board.js";

const floor = () => ({
  code: "2F",
  light: {
    circuits: [
      { id: "LD3", alias: ["LD3a", "LD3b"], kind: "일반전등", n: 2, sum: "", fx: [[10, 20, "fl32-2"], [30, 20, "fl32-2"]] },
      { id: "LD4", kind: "일반전등", n: 1, sum: "", fx: [[50, 60, "dnl", 90]] },
    ],
    unlinked: [[70, 80, "dnl", 0, "다운라이트", 0]],
    linkedFixtures: 3,
    unlinkedFixtures: 1,
  },
  power: { circuits: [], unlinked: [] },
});

test("findCircuit matches the breaker id and its switch-group aliases", () => {
  const md = floor().light;
  assert.equal(findCircuit(md, "ld3").id, "LD3");
  assert.equal(findCircuit(md, "LD3b").id, "LD3");
  assert.equal(findCircuit(md, "LD-4").id, "LD4");
  assert.equal(findCircuit(md, "ZZ9"), null);
});

test("an unlinked fixture can be assigned to a circuit, and back to unlinked", () => {
  const md = floor().light;
  assert.equal(applyEdit(md, posKey(70, 80), "LD4"), true);
  assert.equal(md.unlinked.length, 0);
  assert.equal(findCircuit(md, "LD4").fx.length, 2);
  assert.equal(findCircuit(md, "LD4").n, 2);
  assert.equal(md.linkedFixtures, 4);
  assert.equal(md.unlinkedFixtures, 0);

  assert.equal(applyEdit(md, posKey(70, 80), ""), true);
  assert.equal(md.unlinked.length, 1);
  assert.deepEqual(md.unlinked[0].slice(0, 3), [70, 80, "dnl"]);
  assert.equal(md.linkedFixtures, 3);
});

test("a linked fixture keeps its rotation when it moves to another circuit", () => {
  const md = floor().light;
  assert.equal(applyEdit(md, posKey(50, 60), "LD3b"), true);
  assert.deepEqual(findCircuit(md, "LD3").fx.at(-1), [50, 60, "dnl", 90]);
  assert.equal(findCircuit(md, "LD4").fx.length, 0);
});

test("an edit for an unknown circuit or position is skipped and changes nothing", () => {
  const md = floor().light;
  assert.equal(applyEdit(md, posKey(70, 80), "NOPE"), false);
  assert.equal(applyEdit(md, posKey(1, 1), "LD3"), false);
  assert.equal(md.unlinked.length, 1);
});

test("applyAllEdits applies the edits of this floor only", () => {
  const f = floor();
  const edits = {
    [scopeKey("2F", "light")]: { [posKey(70, 80)]: "LD3" },
    [scopeKey("3F", "light")]: { [posKey(10, 20)]: "" },
  };
  assert.equal(applyAllEdits(f, edits), 1);
  assert.equal(findCircuit(f.light, "LD3").fx.length, 3);
});

test("circuit-edits API: set, read back, remove, and reject bad input", async () => {
  const store = memoryStore();
  const put = (body) => handleCircuitEdits({ method: "PUT", body }, { store, now: () => 123 });
  const get = () => handleCircuitEdits({ method: "GET" }, { store });

  assert.deepEqual((await get()).json.edits, {});
  const a = await put({ scope: "2F|light", pos: "1234.5,987.6", ckt: "LD3" });
  assert.equal(a.status, 200);
  assert.deepEqual((await get()).json.edits, { "2F|light": { "1234.5,987.6": "LD3" } });
  await put({ scope: "2F|light", pos: "10,20", ckt: "" }); // force unlinked
  assert.equal((await get()).json.edits["2F|light"]["10,20"], "");
  await put({ scope: "2F|light", pos: "10,20", ckt: null });
  await put({ scope: "2F|light", pos: "1234.5,987.6", ckt: null });
  assert.deepEqual((await get()).json.edits, {});

  for (const bad of [
    { scope: "9F|light", pos: "1,1", ckt: "LD3" },
    { scope: "2F|light", pos: "x,1", ckt: "LD3" },
    { scope: "2F|light", pos: "1,1", ckt: "LD 3; DROP" },
    null,
  ]) assert.equal((await put(bad)).status, 400);
  assert.equal((await handleCircuitEdits({ method: "DELETE" }, { store })).status, 405);
  assert.equal((await handleCircuitEdits({ method: "GET" }, { store: null })).status, 503);
});
