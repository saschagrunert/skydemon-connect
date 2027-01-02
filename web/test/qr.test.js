/**
 * The QR code of a link, against what another maker of them, node-qrcode 1.5.4,
 * gives for the same bytes, and jsQR 1.4.0 read all lengths of.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { qrOf } from "../page/qr.js";

const rowsOf = (text) =>
  qrOf(text).map((row) => row.map((dark) => (dark ? "#" : ".")).join(""));

test("a short text is the code that others make of it", () => {
  assert.deepEqual(rowsOf("EDKB EDFE"), [
    "#######.#.#.#.#######",
    "#.....#....#..#.....#",
    "#.###.#..###..#.###.#",
    "#.###.#.#.#.#.#.###.#",
    "#.###.#.#.#.#.#.###.#",
    "#.....#.#.##..#.....#",
    "#######.#.#.#.#######",
    "........##.##........",
    "#...#.###..#.#####..#",
    "..#.......###.#..####",
    ".##.#.###..#..#.##.#.",
    "#.#.......#..#.##..#.",
    "#...####..#.####..#.#",
    "........##..#.#....##",
    "#######.##..##..#.##.",
    "#.....#..#.##...#..#.",
    "#.###.#.##.#.###..##.",
    "#.###.#...###.....###",
    "#.###.#...##..#.###..",
    "#.....#......#####...",
    "#######.#.#.###.....#",
  ]);
});

// With a small square in it, with the version beside the corners, and with blocks
// of two lengths.
for (const [text, size, hash] of [
  [
    "https://example.org/#route=EDKB/N0109A045_SGB_EDFE",
    33,
    "bcffd0e0f2adf9de",
  ],
  [
    "https://example.org/#route=" + "503338N0071029E_".repeat(6),
    49,
    "8f5aed1de70a49b5",
  ],
  ["503338N0071029E_".repeat(25), 77, "6319ac4fbe46eb84"],
]) {
  test(`a text of ${text.length} letters has ${size} modules a side`, () => {
    const rows = rowsOf(text);
    assert.equal(rows.length, size);
    const sum = createHash("sha256").update(rows.join("\n")).digest("hex");
    assert.equal(sum.slice(0, 16), hash);
  });
}

test("a text that is too long has none", () => {
  assert.equal(qrOf("x".repeat(666)).length, 97);
  assert.equal(qrOf("x".repeat(667)), null);
  // Its bytes count.
  assert.equal(qrOf("é".repeat(334)), null);
});
