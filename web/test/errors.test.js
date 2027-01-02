/** What the page says of an error nobody thought of. */
import assert from "node:assert/strict";
import test from "node:test";
import { isOurs, notMade, wordsOf } from "../page/errors.js";
import { addressOf } from "../page/load.js";
import { CallError } from "../page/planner.js";

test("nothing of a pilot's file is said of an error", () => {
  let error = null;
  try {
    JSON.parse('{"pilot": "Jane", x}');
  } catch (caught) {
    error = caught;
  }
  assert.doesNotMatch(wordsOf(error), /Jane/);
  assert.match(wordsOf(error), /^SyntaxError: /);
  // Where a browser ends a quotation in the middle.
  assert.equal(wordsOf(new Error('no "Jane')), "Error: no …");
  assert.equal(
    wordsOf(new CallError({ code: "failed", name: "", detail: "Jane" })),
    "failed",
  );
  assert.equal(wordsOf("x".repeat(500)).length, 160);
});

/** Stacks as Safari and Chrome write them, and whether they are the page's. */
const STACKS = [
  [`draw@${addressOf("draw.js")}:12:3\n@`, true],
  [`Error: Oh no\n    at draw (${addressOf("draw.js")}:12:3)`, true],
  // Without a place, as of what the browser itself refuses.
  ["", true],
  ["@[native code]\ntransform@[native code]", true],
  ["NotAllowedError: Oh no", true],
  ["f@safari-web-extension://1A2B-3C4D/content.js:1:1", false],
  ["Error: Oh no\n    at f (chrome-extension://abc/content.js:1:1)", false],
  // Of the app the page is in: its scripts have no address.
  ["fill@\n@", false],
  ["focus@[native code]\nfill@", false],
  ["Error: Oh no\n    at fill (<anonymous>:1:1)", false],
];

test("an error is the page's if its scripts had a part in it, or nobody's", () => {
  for (const [stack, isPages] of STACKS) {
    const error = Object.assign(new Error("Oh no"), { stack });
    assert.equal(isOurs(error), isPages, stack);
  }
  assert.ok(isOurs("Oh no"));
});

test("a file that couldn't be made has the way on, or the mistake", () => {
  const problem = { detail: "", file: "", max: null };
  const line = "The way back couldn't be added.";
  assert.deepEqual(
    notMade(line, new CallError({ ...problem, code: "changed" })),
    {
      lines: [line],
      more: "Save the route in SkyDemon again, and open that one here.",
      ways: [],
    },
  );
  assert.equal(
    notMade(line, new CallError({ ...problem, code: "gone" })).more,
    "That is a mistake of this page (CallError: gone).",
  );
  // The code of a file that didn't open.
  assert.equal(
    notMade(line, "damaged").more,
    "That is a mistake of this page (damaged).",
  );
});
