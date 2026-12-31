import assert from "node:assert/strict";
import { test } from "node:test";
import { clearBeyond } from "../draw/holes.js";

const SIDE = 64;

/** The pixels of a tile, each as colour says: [red, green, blue, alpha]. */
const tile = (colour) =>
  new Uint8ClampedArray(
    Array.from({ length: SIDE * SIDE }, (_, i) =>
      colour(i % SIDE, Math.floor(i / SIDE)),
    ).flat(),
  );
const alpha = (data, x, y) => data[(y * SIDE + x) * 4 + 3];
const [WHITE, BLACK, CLEAR] = [
  [255, 255, 255, 255],
  [2, 0, 3, 255],
  [0, 0, 0, 0],
];

test("a tile the chart has nothing of is empty, clear as well as black", () => {
  assert.equal(
    clearBeyond(
      tile(() => CLEAR),
      SIDE,
    ),
    "empty",
  );
  assert.equal(
    clearBeyond(
      tile(() => BLACK),
      SIDE,
    ),
    "empty",
  );
  const dot = tile((x, y) => (x === 40 && y === 3 ? [0, 0, 200, 9] : CLEAR));
  assert.equal(clearBeyond(dot, SIDE), "whole");
});

test("what is beyond the last country is cleared up to its border", () => {
  // Darker towards it, as a JPEG has it.
  const data = tile((x) =>
    x < 30 ? BLACK : x < 32 ? [40, 40, 40, 255] : WHITE,
  );
  assert.equal(clearBeyond(data, SIDE), "cut");
  for (const [x, want] of [
    [0, 0],
    [31, 0],
    [32, 255],
    [63, 255],
  ]) {
    for (const y of [0, 31, 63]) {
      assert.equal(alpha(data, x, y), want, `${x}, ${y}`);
    }
  }
});

test("a word stays black, and so does a line", () => {
  const data = tile((x, y) => (x % 20 < 9 && y > 10 && y < 50 ? BLACK : WHITE));
  const before = data.slice();
  assert.equal(clearBeyond(data, SIDE), "whole");
  assert.deepEqual(data, before);
});
