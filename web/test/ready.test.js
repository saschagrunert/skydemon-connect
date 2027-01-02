/**
 * The names of the ready-made aircraft, which the page has beside the Go part.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { READY, isReadyMade, shortOf } from "../page/ready.js";

const FILES = new URL("../../internal/webplan/ready/", import.meta.url);

test("the start page offers each ready-made aircraft there is", () => {
  assert.deepEqual(
    READY.map((name) => shortOf(name) + ".aircraft").sort(),
    readdirSync(FILES).sort(),
  );
  for (const name of READY) {
    const file = readFileSync(new URL(shortOf(name) + ".aircraft", FILES));
    assert.ok(file.includes(` Name="${name}"`), name);
  }
});

test("a pilot's own aircraft isn't ready-made", () => {
  assert.ok(isReadyMade("Cessna 172S (sim only)"));
  assert.equal(isReadyMade("Cessna 172S"), false);
  assert.equal(isReadyMade("C172 (SimBrief, sim only)"), false);
  assert.equal(
    shortOf("C172 (SimBrief, sim only)"),
    "C172 (SimBrief, sim only)",
  );
});
