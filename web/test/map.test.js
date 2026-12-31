import assert from "node:assert/strict";
import { test } from "node:test";
import { placeAt, shades } from "../draw/map.js";

test("a place on the map is as far along its leg as in the drawing", () => {
  const points = [
    { x: 0, y: 0, nm: 0 },
    { x: 0.5, y: 0, nm: 10 },
    { x: 0.5, y: 1, nm: 30 },
  ];
  for (const [nm, x, y] of [
    [0, 0, 0],
    [5, 0.25, 0],
    [10, 0.5, 0],
    [25, 0.5, 0.75],
    [30, 0.5, 1],
    // Rounded otherwise than its end.
    [30.1, 0.5, 1],
  ]) {
    assert.deepEqual(placeAt(points, nm), { x, y }, String(nm));
  }
  const same = { x: 0.2, y: 0.3, nm: 0 };
  assert.deepEqual(placeAt([same, same], 0), { x: 0.2, y: 0.3 });
});

test("the higher the ground the stronger its colour, and the sea its own", () => {
  const [sea, valley, hill, peak] = shades([0, 100, 2000, 6000]);
  assert.notDeepEqual(sea.slice(0, 3), valley.slice(0, 3));
  assert.deepEqual(valley.slice(0, 3), peak.slice(0, 3));
  assert.ok(valley[3] < hill[3] && hill[3] < peak[3]);
  // Flat country stays pale.
  const [, high] = shades([100, 300]);
  assert.ok(high[3] < peak[3] / 2);
  assert.equal(shades([0, 0]).length, 2);
});
