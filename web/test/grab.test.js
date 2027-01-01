/** What of a route on a map a finger takes, see web/page/grab.js. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { grabbed } from "../page/grab.js";

const ROUTE = [
  { x: 0, y: 0 },
  { x: 100, y: 0 },
  { x: 130, y: 0 },
  { x: 130, y: 200 },
];

test("the nearest point within reach is taken, before any leg", () => {
  for (const [x, y, i] of [
    [100, 0, 1],
    [110, 10, 1],
    [118, 0, 2],
    [140, 15, 2],
  ]) {
    assert.deepEqual(grabbed(ROUTE, { x, y }, 24), { i, isLeg: false });
  }
});

test("else a leg, which has to be nearer", () => {
  for (const [x, y, i] of [
    [50, 10, 1],
    [140, 100, 3],
  ]) {
    assert.deepEqual(grabbed(ROUTE, { x, y }, 24), { i, isLeg: true });
  }
  assert.equal(grabbed(ROUTE, { x: 50, y: 18 }, 24), null);
});

test("the ends stay, and a leg isn't taken right beside one", () => {
  for (const at of [
    { x: 0, y: 0 },
    { x: 15, y: 3 },
    { x: 130, y: 190 },
    { x: 300, y: 300 },
  ]) {
    assert.equal(grabbed(ROUTE, at, 24), null);
  }
  // Without a point between them there is the leg.
  const line = [ROUTE[0], ROUTE[3]];
  assert.deepEqual(grabbed(line, { x: 65, y: 100 }, 12), { i: 1, isLeg: true });
});
