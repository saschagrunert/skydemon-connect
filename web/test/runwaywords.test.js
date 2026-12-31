/**
 * What the page says of runways, without a browser: how it looks there,
 * runways.browser.js and reports.browser.js test.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { isTail } from "../page/runwaywords.js";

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
