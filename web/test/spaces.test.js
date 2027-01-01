/** What the drawing works out of the airspace on the way, without a browser. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { leastOf, skyOf } from "../draw/profile.js";
import {
  KINDS,
  outlineOf,
  shapeClass,
  spaceClass,
  spaceWords,
} from "../draw/spaces.js";

/** A sky of a px for 10 ft, from 10,000 ft down to the sea. */
const frame = { y: (ft) => (10_000 - ft) / 10, sky: 0, axis: 1000 };
const xOf = (nm) => nm * 10;

test("an airspace is as high and wide as it is, within the sky", () => {
  const space = { nm: [1, 3], low: [2000, 3000], high: [5000, 20_000] };
  assert.deepEqual(outlineOf(frame, xOf, space), [
    [10, 800],
    [30, 700],
    [30, 0],
    [10, 500],
  ]);
});

test("an airspace above the sky isn't drawn", () => {
  const space = { nm: [1, 3], low: [12_000, 12_000], high: [20_000, 20_000] };
  assert.deepEqual(outlineOf(frame, xOf, space), []);
});

test("only what a flight is in and asks for stands out", () => {
  const of = (kind, asks = true) => spaceClass({ kind, asks });
  assert.equal(of("C", false), "");
  assert.equal(of("D"), "fd-asks");
  assert.equal(of("CTR"), "fd-asks");
  assert.equal(of("R"), "fd-asks");
  // Nobody may be in these by VFR.
  assert.equal(of("A"), "fd-closed");
  assert.equal(of("P"), "fd-closed");
});

test("a circle of a NOTAM is dashed, as what is there but at times", () => {
  const of = (space) => shapeClass({ asks: false, ...space });
  assert.equal(of({ kind: "C" }), "fd-space");
  assert.equal(of({ kind: "TRA" }), "fd-space fd-at-times");
  assert.equal(of({ kind: "NOTAM" }), "fd-space fd-notam");
  assert.equal(
    of({ kind: "NOTAM", isAbout: true, asks: true }),
    "fd-space fd-at-times fd-notam fd-asks",
  );
});

test("a place of the flight says what airspace it is in", () => {
  const spaces = [
    { kind: "D", in: [[2, 4]] },
    {
      kind: "RMZ",
      in: [
        [3, 5],
        [8, 9],
      ],
    },
    { kind: "D", in: [[3.5, 4]] },
    { kind: "C", in: [] },
  ];
  const at = (nm) => spaceWords({ spaces }, nm);
  assert.equal(at(1), "");
  assert.equal(at(2), "in class D airspace");
  assert.equal(at(3.7), `in ${KINDS.D} and ${KINDS.RMZ}`);
  assert.equal(at(8.5), "in a radio mandatory zone");
});

test("the large profile looks as near as 4 NM, and no nearer", () => {
  assert.equal(leastOf({ dist: 80 }), 0.05);
  // All of a short flight is in sight.
  assert.equal(leastOf({ dist: 3 }), 1);
  assert.equal(leastOf({ dist: 0 }), 1);
});

test("the sky is the picture but for its sides and the points below it", () => {
  const { wide, high, left } = skyOf(1000, 400);
  assert.ok(Math.abs(wide + 2 * left - 1) < 1e-9);
  assert.ok(high > 0.8 && high < 1);
});
