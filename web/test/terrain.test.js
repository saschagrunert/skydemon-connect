/** What the page says of the ground below a flight. */
import assert from "node:assert/strict";
import test from "node:test";
import { terrainWords } from "../page/terrain.js";

const points = ["EDKB", "ECHO", "SGB", "3", "End"].map((id) => ({
  id,
  coded: id.length > 1 && id !== "End",
}));
const leg = (to, ft, levelFt, flightLevel = false) => ({
  to,
  ft,
  levelFt,
  flightLevel,
  above: levelFt - ft,
});
const NOT_IN_IT = " Masts, cables, the climb and the descent aren't looked at.";

/** The words for the legs told of a flight at the levels, without the last. */
function said(highest, tightest = highest, low = [], levels = [4500, 4500]) {
  const { text, isLow } = terrainWords({
    points,
    flown: { levels },
    terrain: { files: [], highest, tightest, low },
  });
  assert.ok(text.endsWith(NOT_IN_IT), text);
  return [text.slice(0, -NOT_IN_IT.length).replaceAll("\u00a0", " "), isLow];
}

test("the ground is told with how far the altitude is above it", () => {
  assert.deepEqual(said(leg(2, 2900, 4500)), [
    "Highest ground within 5 NM: 2,900 ft, on the leg to SGB. 4,500 ft is 1,600 ft above it.",
    false,
  ]);
  assert.deepEqual(
    said(leg(3, 2900, 6500, true), undefined, ["2,500 ft", "FL45"]),
    [
      "Highest ground within 5 NM: 2,900 ft, on the leg to point 3. FL65 is 3,600 ft above it. Less than 1,000 ft above it: 2,500 ft and FL45.",
      false,
    ],
  );
});

test("an altitude less than 1,000 ft above the ground is low", () => {
  const second = (level) =>
    said(leg(4, 2900, level))[0].split("the leg to the end. ")[1];
  assert.equal(second(3900), "3,900 ft is 1,000 ft above it.");
  assert.equal(second(3890), "3,890 ft is only 990 ft above it.");
  assert.equal(second(2900), "2,900 ft is no higher than it.");
  assert.equal(second(2500), "2,500 ft is 400 ft below it.");
  assert.deepEqual(said(leg(2, 2900, 3500), undefined, ["2,500 ft"]), [
    "Highest ground within 5 NM: 2,900 ft, on the leg to SGB. 3,500 ft is only 600 ft above it. Also less than 1,000 ft above it: 2,500 ft.",
    true,
  ]);
});

test("of several altitudes the leg nearest to its ground is told", () => {
  const steps = [3500, 5500, 3500];
  assert.deepEqual(
    said(leg(2, 3300, 5500), leg(3, 2600, 3500), ["−1,000 ft"], steps),
    [
      "Highest ground within 5 NM: 3,300 ft, on the leg to SGB. On the leg to point 3, 3,500 ft is only 900 ft above its highest ground, 2,600 ft. Also less than 1,000 ft above the ground on a leg: −1,000 ft.",
      true,
    ],
  );
  assert.deepEqual(said(leg(2, 3300, 5500), undefined, [], steps), [
    "Highest ground within 5 NM: 3,300 ft, on the leg to SGB. 5,500 ft there is 2,200 ft above it.",
    false,
  ]);
});

test("nothing is said of ground that isn't loaded", () => {
  const terrain = {
    files: ["N40E000.gz"],
    highest: null,
    tightest: null,
    low: [],
  };
  assert.equal(terrainWords({ points, flown: { levels: [1] }, terrain }), null);
});
