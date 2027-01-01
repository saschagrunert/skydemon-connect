/** What the page says of the ground below a flight. */
import assert from "node:assert/strict";
import test from "node:test";
import { terrainWords } from "../page/terrain.js";

const points = ["EDKB", "ECHO", "SGB", "3", "End"].map((id) => ({
  id,
  coded: id.length > 1 && id !== "End",
}));
/** The words of a flight at the levels, above the ground of the leg to a point. */
function said(
  highest,
  above,
  to = 2,
  levels = [4500, 4500],
  [first, least] = [false, false],
) {
  const words = terrainWords({
    points,
    flown: { levels },
    terrain: {
      files: [],
      highest,
      obstacle: first,
      tightest: { to, above, obstacle: least },
    },
  });
  const [seen, told] = [words.ground, words.above].map((text) =>
    text.replaceAll("\u00a0", " "),
  );
  return [seen, told, words.isLow];
}

test("the ground is told with how far the flight is above it", () => {
  assert.deepEqual(said(2900, 1600), [
    "Highest ground within 5 NM: 2,900 ft.",
    "1,600 ft above the highest ground within 5 NM.",
    false,
  ]);
});

test("a flight less than 1,000 ft above the ground is low", () => {
  const at = (above) => said(2900, above).slice(1);
  const rest = "the highest ground within 5 NM.";
  assert.deepEqual(at(1000), [`1,000 ft above ${rest}`, false]);
  assert.deepEqual(at(990), [`Only 990 ft above ${rest}`, true]);
  assert.deepEqual(at(0), [`No higher than ${rest}`, true]);
  assert.deepEqual(at(-400), [`400 ft below ${rest}`, true]);
});

test("of several altitudes the leg nearest to its ground is told", () => {
  const steps = [3500, 5500, 3500];
  const there = (to) => said(3300, 900, to, steps);
  assert.deepEqual(there(3), [
    "Highest ground within 5 NM: 3,300 ft.",
    "Only 900 ft above the highest ground within 5 NM on the leg to point 3.",
    true,
  ]);
  assert.match(there(1)[1], / on the leg to ECHO\.$/);
  assert.match(there(4)[1], / on the leg to the end\.$/);
});

test("an obstacle that is higher than the ground is told as one", () => {
  const at = (...of) => said(2900, 600, 2, undefined, of).slice(0, 2);
  assert.deepEqual(at(true, true), [
    "Highest obstacle within 5 NM: 2,900 ft.",
    "Only 600 ft above the highest obstacle within 5 NM.",
  ]);
  assert.match(at(false, true).join(" "), /ground within.* obstacle within/);
});

test("nothing is said of ground that isn't loaded", () => {
  const terrain = {
    files: ["N40E000.gz"],
    highest: null,
    obstacle: false,
    tightest: null,
  };
  assert.equal(terrainWords({ points, flown: { levels: [1] }, terrain }), null);
});
