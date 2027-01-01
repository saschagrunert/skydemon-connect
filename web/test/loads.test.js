/**
 * Loads typed and kept, as the page reads them, and what it says of too much
 * weight.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { figureOf, hintOf } from "../page/loadwords.js";
import { picksOf, samePicks, soundPicks } from "../page/picks.js";
import { keyOf } from "../page/sincewords.js";

const plain = (text) => text.replaceAll("\u00a0", " ");

test("a figure is read as pilots type it", () => {
  for (const [text, want] of Object.entries({
    95.5: 95.5,
    "95,5": 95.5,
    " 95 L ": 95,
    "95 Liter": 95,
    "1,200": 1200,
    0: 0,
    ".5": 0.5,
    "": null,
    "-5": null,
    "1e3": null,
    "a lot": null,
    "1.2.3": null,
    9999: null,
  })) {
    assert.equal(figureOf(text, 5000, "L"), want, text);
  }
});

test("a figure in another unit is made the field's, or refused", () => {
  /** @type {[string, string, number | null][]} */
  const all = [
    ["40 L", "USG", 10.6],
    ["12 gal.", "USG", 12],
    ["12 gal", "L", 45.4],
    ["12 US gal", "IG", 10],
    ["12 U.S. gallons", "IG", 10],
    ["12 Imp. gal", "L", 54.6],
    ["12 imperial gallon", "L", 54.6],
    ["12 gal", "IG", 12],
    ["100 lbs", "L", 63],
    ["36 kg", "L", 50],
    ["180 lb", "kg", 81.6],
    ["80kg", "kg", 80],
    ["80 kilograms", "kg", 80],
    // Nobody knows what a litre weighs there.
    ["40 L", "kg", null],
    ["40 quarts", "L", null],
    ["40 galleys", "L", null],
    ["gal", "L", null],
  ];
  for (const [text, unit, want] of all) {
    const each = unit === "L" ? 0.72 : 0;
    assert.equal(figureOf(text, 5000, unit, each), want, `${text}, ${unit}`);
  }
  assert.equal(figureOf("36 kg", 5000, "L", 0), null);
  // 24.494 kg, rounded once.
  assert.equal(figureOf("54 lb", 9999, "kg", 1, Math.round), 24);
  // 40.7 gal are 154.1 L.
  assert.equal(figureOf("40.7 gal", 154, "L"), 154);
  assert.equal(figureOf("40.8 gal", 154, "L"), null);
  assert.equal(figureOf("154.1", 154, "L"), null);
});

test("too much weight says what has to go", () => {
  const loading = { full: 154, least: 43.1, most: 50.1, kgPerUnit: 0.84 };
  /** @type {[number, object, string][]} */
  const all = [
    [0, {}, ""],
    [20, {}, "Fits with 50.1 L of fuel, 7.0 L above the minimum."],
    [20, { most: 23.1 }, "17 kg too much, even with the minimum fuel."],
    [90, { most: -10 }, "45 kg too much, even with the minimum fuel."],
    [20, { least: null }, "Fits with 50.1 L of fuel."],
    [90, { least: null, most: -10 }, "9 kg too much, even without fuel."],
    [90, { most: null }, "90 kg over the maximum."],
    [0, { least: 160 }, "Needs 160.0 L, the tanks hold 154.0 L."],
    [0, { least: 160, full: null }, ""],
  ];
  for (const [over, other, want] of all) {
    const words = hintOf(over, { ...loading, places: [], ...other }, "L");
    assert.equal(plain(words), want);
  }
});

const LOADS = {
  name: "Diamond DA40D",
  registration: "D-EXXX",
  fuel: 50,
  payload: [{ name: "Pilot", kg: 80 }],
};

test("loads are picks as all others", () => {
  const same = JSON.parse(JSON.stringify(LOADS));
  assert.ok(samePicks({ loads: LOADS }, { loads: same }));
  assert.ok(samePicks({ loads: null }, {}));
  assert.ok(!samePicks({ loads: LOADS }, {}));
  assert.ok(!samePicks({ loads: LOADS }, { loads: { ...LOADS, fuel: 51 } }));
  assert.deepEqual(
    picksOf({ changed: ["loads"], picks: { altitude: "1", loads: LOADS } }),
    { loads: LOADS },
  );
  // The figures kept before there were any are compared with still.
  assert.equal(keyOf({ picks: {} }), "[null,null,null,null,null,null,null]");
  assert.notEqual(keyOf({ picks: { loads: LOADS } }), keyOf({ picks: {} }));
});

test("loads kept that are none are left out", () => {
  const altitude = "4500";
  assert.deepEqual(soundPicks({ altitude, loads: LOADS }), {
    altitude,
    loads: LOADS,
  });
  const more = { ...LOADS, colour: "red" };
  assert.deepEqual(soundPicks({ loads: more }), { loads: LOADS });
  for (const loads of [
    undefined,
    null,
    5,
    {},
    { ...LOADS, fuel: "50" },
    { ...LOADS, payload: null },
    { ...LOADS, payload: [null] },
    { ...LOADS, payload: [{ name: "Pilot", kg: 80.5 }] },
  ]) {
    assert.deepEqual(soundPicks({ altitude, loads }), { altitude });
  }
});
