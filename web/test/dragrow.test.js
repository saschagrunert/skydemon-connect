/** Where a row that is dragged goes, see web/page/dragrow.js. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { nearest, passed, scrollBy } from "../page/dragrow.js";

test("it goes to the nearest place of those it may have", () => {
  const tops = [0, 100, 200, 300, 400];
  for (const [top, to] of [
    [-50, 1],
    [100, 1],
    [149, 1],
    [151, 2],
    [290, 3],
    [500, 3],
  ]) {
    assert.equal(nearest(tops, top, 1, 3), to, `${top}`);
  }
});

test("those between make room, and the others stay", () => {
  const all = [0, 1, 2, 3, 4];
  const places = (from, to) => all.map((i) => passed(i, from, to));
  assert.deepEqual(places(1, 3).toSpliced(1, 1), [0, 1, 2, 4]);
  assert.deepEqual(places(3, 1).toSpliced(3, 1), [0, 2, 3, 4]);
  assert.deepEqual(places(2, 2), all);
});

test("near an edge the list goes on, the faster the nearer", () => {
  const at = (y) => scrollBy(y, 100, 600);
  assert.equal(at(300), 0);
  assert.ok(at(120) < at(140) && at(140) < 0);
  assert.ok(at(590) > at(560) && at(560) > 0);
  assert.equal(at(-500), -at(900));
});
