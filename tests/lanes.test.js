import assert from "node:assert/strict";
import { test } from "node:test";

import {
  COMMON, activePeople, addTask, applyMigration, initialState, moveLane, moveTask, owners, parse, removePerson, restoreFromTrash,
  restorePerson, trashOf, updateTask,
} from "../js/store.js";

const AT = "2026-12-04T09:00:00.000Z";
const board = () => {
  let s = initialState(); // p1..p4
  s = addTask(s, "p1", "김 진행", "a");
  s = addTask(s, "p1", "김 완료", "b");
  s = updateTask(s, "b", { done: true, doneAt: "2026-12-01" });
  s = addTask(s, "p2", "박 진행", "c");
  return s;
};

test("removing a lane trashes all its cards (in progress and done) and hides the lane", () => {
  const s = removePerson(board(), "p1", AT);
  assert.deepEqual(activePeople(s).map((p) => p.id), ["p2", "p3", "p4"]);
  assert.deepEqual(trashOf(s).map((t) => t.id).sort(), ["a", "b"]);
  assert.ok(!owners(s).includes("p1"));
  assert.equal(moveTask(s, "c", "p1", 0), s, "nothing can be moved into a removed lane");
  // survives the server's parse (the trash keeps whose cards they were)
  const back = parse(JSON.stringify(s));
  assert.equal(back.people.find((p) => p.id === "p1").removed, true);
  assert.deepEqual(trashOf(back).map((t) => t.owner), ["p1", "p1"]);
});

test("a card restored from a removed lane comes back into 공통 업무; the lane itself can be restored", () => {
  let s = removePerson(board(), "p1", AT);
  s = restoreFromTrash(s, "a");
  assert.equal(s.tasks.find((t) => t.id === "a").owner, COMMON);
  s = restorePerson(s, "p1");
  assert.equal(activePeople(s).length, 4);
  assert.equal(s.tasks.find((t) => t.id === "b").deletedAt, AT, "other cards stay in the trash until restored");
});

test("the last lane cannot be removed, and a board with every lane removed is repaired on load", () => {
  let s = initialState();
  for (const id of ["p1", "p2", "p3"]) s = removePerson(s, id, AT);
  assert.equal(removePerson(s, "p4", AT), s);
  const broken = { ...s, people: s.people.map((p) => ({ ...p, removed: true })) };
  assert.equal(activePeople(parse(JSON.stringify(broken))).length, 1);
});

test("one-time migrations run once and are remembered in the board", () => {
  const change = (s) => removePerson(removePerson(s, "p1", AT), "p3", AT);
  let s = applyMigration(board(), "remove-two", change);
  assert.deepEqual(s.migrations, ["remove-two"]);
  s = restorePerson(s, "p1");
  assert.equal(applyMigration(s, "remove-two", change), s, "a restored lane is not removed again");
  assert.deepEqual(parse(JSON.stringify(s)).migrations, ["remove-two"]);
});

test("moveLane reorders among the lanes on screen only", () => {
  const s = initialState(); // p1 p2 p3 p4
  assert.deepEqual(moveLane(s, "p4", 0, ["p2", "p4"]).people.map((p) => p.id), ["p1", "p4", "p2", "p3"]);
  assert.deepEqual(moveLane(s, "p2", 1, ["p2", "p4"]).people.map((p) => p.id), ["p1", "p3", "p4", "p2"]);
  assert.equal(moveLane(s, "p2", 0, ["p2", "p4"]), s, "already there");
});
