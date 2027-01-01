/**
 * The weather against the pilot's own minima, see page/minima.js: what is
 * typed, and the worst of a flight's airfields.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ceilingOf,
  minimaFrom,
  minimaTyped,
  skyOf,
  visibilityOf,
} from "../page/minima.js";

test("a ceiling is typed in feet", () => {
  for (const [text, ft] of [
    ["1500", 1500],
    [" 1,500 ft ", 1500],
    ["1.500", 1500],
    ["100", 100],
    ["10000", 10_000],
  ]) {
    assert.equal(ceilingOf(text), ft, text);
  }
  for (const text of ["", "99", "10001", "1.5", "FL50", "-200"]) {
    assert.equal(ceilingOf(text), null, text);
  }
});

test("a visibility is typed in kilometres, or in metres", () => {
  for (const [text, m] of [
    ["5", 5000],
    ["1.5", 1500],
    ["1,5 km", 1500],
    ["0.8", 800],
    ["1500", 1500],
    ["1500 m", 1500],
    ["800m", 800],
    ["10", 10_000],
  ]) {
    assert.equal(visibilityOf(text), m, text);
  }
  for (const text of ["", "0", "11", "50 m", "5 NM", "1500 km", "a"]) {
    assert.equal(visibilityOf(text), null, text);
  }
});

test("the minima are kept as typed, and an empty field has none", () => {
  const minima = [{ ceilingFt: 1500, visibilityM: 0 }];
  assert.deepEqual(minimaFrom({ ceiling: "1,500", visibility: "" }), {
    minima,
    wrong: [],
  });
  assert.deepEqual(minimaTyped(minima), { ceiling: "1500", visibility: "" });
  assert.deepEqual(minimaFrom({ ceiling: "", visibility: " " }).minima, []);
  assert.deepEqual(minimaTyped([]), { ceiling: "", visibility: "" });
  assert.deepEqual(minimaFrom({ ceiling: "1", visibility: "5" }), {
    minima: [],
    wrong: ["ceiling"],
  });
});

const field = (code, state, ...marks) => ({
  airfield: { id: code, coded: code, name: "", near: null },
  sky: {
    ...{ state, ceilingFt: null, visibilityM: null },
    marks: marks.map((words) => ({ words, than: "" })),
  },
});

test("the worst airfield speaks for the flight", () => {
  const fine = field("EDKB", "fine");
  const unknown = field("EDFE", "unknown");
  const low = field("EDFE", "look", "ceiling 900 ft", "visibility 3 km");
  assert.equal(skyOf({ fields: [fine, fine] }).mark, "ok");
  assert.equal(skyOf({ fields: [fine, unknown] }).mark, "open");
  assert.deepEqual(skyOf({ fields: [unknown, low] }), {
    mark: "amber",
    words: "EDFE ceiling 900 ft",
  });
  // What is on the way comes behind the airfields, and before what isn't known.
  const passed = { metar: { station: "EDXW" }, sky: low.sky };
  const onWay = { reports: [{ ...passed, sky: fine.sky }, passed] };
  assert.equal(skyOf({ fields: [low], onWay }).words, "EDFE ceiling 900 ft");
  assert.deepEqual(skyOf({ fields: [fine, unknown], onWay }), {
    mark: "amber",
    words: "EDXW on the way ceiling 900 ft",
    isOnWay: true,
  });
});
