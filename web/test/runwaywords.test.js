/**
 * What the page says of runways, without a browser: how it looks there,
 * runways.browser.js and reports.browser.js test.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { isTail, limitOf, startOf } from "../page/runwaywords.js";

test("a tailwind is one to look at from 5 kt on", () => {
  for (const [headKt, isOne] of [
    [null, false],
    [12, false],
    [0, false],
    [-1, false],
    [-4, false],
    [-5, true],
    [-12, true],
  ]) {
    assert.equal(isTail({ headKt }), isOne, `${headKt} kt`);
  }
});

test("a distance begins and ends where the runway is declared", () => {
  const runway = { own: false, lengthM: 1400, thresholdM: 234 };
  for (const [role, more, from, to] of [
    // All of it, and from the threshold on for a landing.
    ["from", { availableM: 1400 }, 0, 1400],
    ["to", { availableM: 1160 }, 234, 1400],
    ["from", { thresholdM: 0, availableM: 1400 }, 0, 1400],
    // A takeoff from the threshold on, or less at the end, and less to land on.
    ["from", { availableM: 1160 }, 234, 1400],
    ["from", { availableM: 1200 }, 0, 1200],
    ["to", { availableM: 900 }, 234, 1134],
    // The pilot's own is as it is.
    ["from", { own: true, availableM: 1160 }, 0, 1400],
  ]) {
    const end = { ...runway, ...more };
    const what = `${role} ${JSON.stringify(more)}`;
    assert.equal(startOf(role, end), from, what);
    assert.equal(limitOf(role, end), to, what);
  }
});
