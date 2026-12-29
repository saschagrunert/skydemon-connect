/**
 * What the aircraft page says of the Go part's figures, without a browser.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { titleOf } from "../page/aircraft.js";
import { figures, rowName, sameWords } from "../page/compare.js";
import { highest, knownOf } from "../page/mini.js";
import { sentence } from "../page/starter.js";

const value = (number, unit, text = "") => ({ number, unit, text });
const said = (text) => ({ number: null, unit: "", text });

const row = (what, state, skydemon = [], simbrief = []) => ({
  what,
  levelFt: null,
  skydemon,
  simbrief,
  state,
  difference: null,
  note: "",
});

const ROWS = [
  row("empty-weight", "different", [value(825, "kg")], [value(905, "kg")]),
  row(
    "burn",
    "different",
    [value(19.7, "l/h"), value(5.2, "gal/h")],
    [value(17.9, "l/h"), value(4.7, "gal/h")],
  ),
  row("type", "same", [said("DA40")], [said("DA40")]),
  row("equipment", "unknown", [said("SDGY/S")]),
];

const OWN = { name: "Diamond DA40D", type: "DA40", registration: "D-EXXX" };
const BOTH = { skydemon: OWN, beside: "simbrief", rows: ROWS };

test("the head counts what differs from SimBrief's plan", () => {
  assert.equal(titleOf(BOTH), "2 values differ");
  const one = ROWS.filter(({ what }) => what !== "burn");
  assert.equal(titleOf({ ...BOTH, rows: one }), "1 value differs");
  const none = ROWS.filter(({ state }) => state !== "different");
  assert.equal(titleOf({ ...BOTH, rows: none }), "Nothing differs");
  const about = [...none, row("cruise", "about")];
  assert.equal(titleOf({ ...BOTH, rows: about }), "Nothing differs much");
  assert.equal(
    titleOf({ ...BOTH, rows: [...about, ...one] }),
    "1 value differs",
  );
});

test("what is the same is counted apart from what is about", () => {
  for (const [same, about, words] of [
    [1, 0, "1 is the same"],
    [6, 0, "6 are the same"],
    [6, 2, "6 are the same, 2 about the same"],
    [0, 1, "1 is about the same"],
    [0, 2, "2 are about the same"],
  ]) {
    assert.equal(sameWords(same, about), words);
  }
});

test("beside nothing or another aircraft the head is the aircraft's name", () => {
  for (const beside of ["", "a2"]) {
    assert.equal(titleOf({ ...BOTH, beside }), "Diamond DA40D");
    const nameless = { ...OWN, name: "" };
    assert.equal(titleOf({ ...BOTH, beside, skydemon: nameless }), "DA40");
  }
  assert.equal(titleOf({ ...BOTH, skydemon: null }), "Only from SimBrief");
});

test("a row is called by what it is of, and at which altitude", () => {
  assert.equal(
    rowName({ what: "cruise", levelFt: 4500 }),
    "Cruise at 4,500 ft",
  );
  assert.equal(rowName({ what: "cruise", levelFt: null }), "Cruise");
  assert.equal(rowName({ what: "taxi-fuel", levelFt: null }), "Taxi fuel");
});

test("values are one figure, and small what else is told of it", () => {
  const cruise = [value(123, "kt"), said("true, at 75 %")];
  assert.deepEqual(figures(cruise, false), ["123\u00a0kt", "true, at 75 %"]);
  assert.deepEqual(figures(cruise, true), ["123\u00a0kt", "at 75 %"]);
  assert.deepEqual(figures([value(120, "kt"), said("true")], true), [
    "120\u00a0kt",
    "",
  ]);
});

test("the drawing has a phase only where its burn is known", () => {
  const performance = {
    climb: { burnSeaLevel: 29.1 },
    descent: { burn: 14.5 },
  };
  const page = { rows: ROWS, performance };
  const skydemon = knownOf(page, "skydemon");
  assert.deepEqual(skydemon, { climb: 29.1, cruise: 19.7, descent: 14.5 });
  // SimBrief's has the cruise alone, whatever SkyDemon knows.
  const simbrief = knownOf(page, "simbrief");
  assert.deepEqual(simbrief, { climb: null, cruise: 17.9, descent: null });
  assert.equal(highest(skydemon, simbrief), 29.1);
  assert.deepEqual(knownOf({ rows: [], performance: null }, "skydemon"), {
    climb: null,
    cruise: null,
    descent: null,
  });
});

test("what a starter has is said once, and exactly where only half is", () => {
  const empty = ["climb", "descent", "limits"];
  assert.equal(
    sentence(["type", "empty-weight", "maximum-weight", "cruise"], empty),
    "Type, weights and cruise",
  );
  const filled = ["type", "maximum-weight"];
  assert.equal(sentence(filled, ["empty-weight"]), "Type and maximum weight");
  assert.equal(
    sentence(["empty-weight", "climb"], filled),
    "Empty weight and climb",
  );
});
