/**
 * What the aircraft page says of the Go part's figures, without a browser.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { titleOf } from "../page/aircraft.js";
import { figures, rowName } from "../page/compare.js";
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
  row("climb", "only-skydemon", [value(9, "min"), value(4.2, "l")]),
];

const BOTH = {
  skydemon: {},
  simbrief: {},
  rows: ROWS,
  copy: [],
  balance: null,
};

test("the head says what differs, then the rest", () => {
  assert.deepEqual(titleOf(BOTH), [
    "2 values differ",
    "1 is the same, 1 only one of them knows, 1 SimBrief has no field for",
  ]);
  const one = ROWS.filter(({ what }) => what !== "burn");
  assert.equal(titleOf({ ...BOTH, rows: one })[0], "1 value differs");
  const none = ROWS.filter(({ state }) => state !== "different");
  assert.equal(titleOf({ ...BOTH, rows: none })[0], "Nothing differs");
});

test("what is still empty in SkyDemon isn't counted twice", () => {
  assert.deepEqual(
    titleOf({ ...BOTH, rows: [...ROWS, row("limits", "only-skydemon")] })[1],
    "1 is the same, 1 only one of them knows, 1 SimBrief has no field for, " +
      "1 still empty in SkyDemon",
  );
});

test("balance limits that can't be used here aren't empty in SkyDemon", () => {
  const others = (what) =>
    titleOf({
      ...BOTH,
      rows: [...ROWS, row("limits", "only-skydemon")],
      balance: { missing: [{ what, places: [] }], envelope: null, empty: null },
    })[1].split(", ")[2];
  assert.equal(others("envelope"), "1 SimBrief has no field for");
  assert.equal(others("envelope-type"), "2 SimBrief has no fields for");
  assert.equal(others("corners"), "2 SimBrief has no fields for");
});

test("the head doesn't say more than the page knows of one alone", () => {
  const skydemon = { name: "Diamond DA40D", type: "DA40" };
  assert.deepEqual(titleOf({ ...BOTH, simbrief: null, skydemon }), [
    "Diamond DA40D",
    "no SimBrief plan to compare with yet",
  ]);
  assert.deepEqual(titleOf({ ...BOTH, skydemon: null }), [
    "Only from SimBrief",
    "3 values of its plan",
  ]);
});

test("a row is called by what it is of, and at which altitude", () => {
  assert.equal(
    rowName({ what: "cruise", levelFt: 4500 }),
    "Cruise at 4,500 ft",
  );
  assert.equal(rowName({ what: "cruise", levelFt: null }), "Cruise");
  assert.equal(
    rowName({ what: "climb", levelFt: 4500 }),
    "Climb from sea level to 4,500 ft",
  );
  assert.equal(rowName({ what: "seat-arms", levelFt: null }), "Seat arms");
});

test("values are one figure, and small what else is told of it", () => {
  const arms = [value(2300, "mm"), value(3250, "mm"), value(3650, "mm")];
  assert.deepEqual(figures("seat-arms", arms, false), [
    "2,300, 3,250 and 3,650",
    "mm",
  ]);
  assert.deepEqual(figures("limits", arms.slice(0, 2), false), [
    "2,300 to 3,250",
    "mm",
  ]);
  const cruise = [value(123, "kt"), said("true, at 75 %")];
  assert.deepEqual(figures("cruise", cruise, false), [
    "123\u00a0kt",
    "true, at 75 %",
  ]);
  assert.deepEqual(figures("cruise", cruise, true), ["123\u00a0kt", "at 75 %"]);
  assert.deepEqual(figures("cruise", [value(120, "kt"), said("true")], true), [
    "120\u00a0kt",
    "",
  ]);
});

test("the drawing has a phase only where its burn is known", () => {
  const skydemon = knownOf(ROWS, "skydemon");
  assert.equal(skydemon.cruise, 19.7);
  assert.equal(skydemon.climb, 28);
  assert.ok(skydemon.descent > 0);
  const simbrief = knownOf(ROWS, "simbrief");
  assert.deepEqual(simbrief, { climb: null, cruise: 17.9, descent: null });
  assert.equal(highest(skydemon, simbrief), 28);
  assert.deepEqual(knownOf([], "skydemon"), {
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
