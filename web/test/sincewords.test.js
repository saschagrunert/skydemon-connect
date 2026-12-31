/**
 * What changed in a flight since it was shown last, see page/sincewords.js.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  carryLooks,
  changesOf,
  isLooked,
  keyOf,
  newerAir,
} from "../page/sincewords.js";

const FIELDS = [
  { name: "EDKB", runway: "28", sky: "fine", marks: "", reports: ["TAF"] },
  { name: "EDFE", runway: "08", sky: "fine", marks: "", reports: ["TAF"] },
];
const WAS = {
  ...{
    at: 1000,
    got: 1000,
    leaves: 5000,
    key: "k",
    nm: 74,
    level: "4,500 ft",
    unit: "L",
  },
  ...{
    minutes: 41,
    left: 46.9,
    aboard: 60,
    loadKg: 200,
    minima: "1500/5000",
    fields: FIELDS,
  },
};

const changes = (is, was = {}) =>
  changesOf({ ...WAS, ...was }, { ...WAS, ...is }).map((words) =>
    words.replaceAll("\u00a0", " "),
  );

test("what is about the same isn't said", () => {
  assert.deepEqual(changes({}), []);
  assert.deepEqual(changes({ at: 2000, minutes: 42, left: 45.2 }), []);
  assert.deepEqual(changes({ nm: 74.3 }), []);
  assert.deepEqual(changes({ loadKg: 199 }), []);
});

test("another time and fuel are, by how much", () => {
  assert.deepEqual(changes({ minutes: 45, left: 44.4 }), [
    "+4 min",
    "−2.5 L left",
  ]);
  assert.deepEqual(changes({ minutes: 39 }), ["−2 min"]);
  // More aboard says why more is left.
  assert.deepEqual(changes({ aboard: 70, left: 56.9 }), [
    "70.0 L aboard, +10.0",
  ]);
  // Each unit has its own least, as a litre is little and a gallon much.
  const gallons = { unit: "USG", left: 12 };
  assert.deepEqual(changes({ ...gallons, left: 12.4 }, gallons), []);
  assert.deepEqual(changes({ ...gallons, left: 12.5 }, gallons), [
    "+0.5 gal left",
  ]);
  // By another unit nothing is compared.
  assert.deepEqual(changes({ unit: "USG", aboard: 18, left: 14 }), []);
  assert.deepEqual(changes({ minutes: null, left: null, aboard: null }), []);
});

test("another version of the route is, by what is in it", () => {
  assert.deepEqual(changes({ level: "5,500 ft", nm: 80, loadKg: 245 }), [
    "+45 kg load",
    "5,500 ft, was 4,500 ft",
    "80 NM, +6",
  ]);
  assert.deepEqual(changes({ loadKg: 198 }), ["−2 kg load"]);
});

test("a forecast isn't compared with still air", () => {
  const still = { got: null };
  assert.deepEqual(changes({ minutes: 50 }, still), []);
  assert.deepEqual(changes({ minutes: 50, ...still }), []);
  assert.deepEqual(changes({ minutes: 50, ...still }, still), ["+9 min"]);
  assert.deepEqual(changes({ aboard: 70, ...still }), ["70.0 L aboard, +10.0"]);
});

test("what another departure does isn't said, but where the first is past", () => {
  assert.deepEqual(changes({ leaves: 9000, minutes: 50, aboard: 70 }), [
    "70.0 L aboard, +10.0",
  ]);
  assert.deepEqual(changes({ leaves: 9000, at: 6000, minutes: 50 }), [
    "+9 min",
  ]);
});

test("another runway is said, and weather that came or went", () => {
  const at = (change) => ({ fields: [FIELDS[0], { ...FIELDS[1], ...change }] });
  assert.deepEqual(changes(at({ runway: "26" })), ["EDFE runway 26, was 08"]);
  const low = at({ sky: "look", marks: "ceiling 900 ft" });
  assert.deepEqual(changes(low), ["EDFE: ceiling 900 ft"]);
  assert.deepEqual(changes({}, low), ["EDFE: was ceiling 900 ft"]);
  const worse = at({ sky: "look", marks: "ceiling 200 ft" });
  assert.deepEqual(changes(worse, low), ["EDFE: ceiling 200 ft"]);
  assert.deepEqual(changes(low, low), []);
  // By other minima the weather is no other.
  assert.deepEqual(changes({ ...low, minima: "2000/5000" }), []);
  assert.deepEqual(changes(at({ sky: "unknown" })), []);
  assert.deepEqual(changes(at({ name: "EDFZ", runway: "26" })), []);
  const metar = at({
    ...{ sky: "look", marks: "ceiling 900 ft" },
    reports: ["METAR", "TAF"],
  });
  assert.deepEqual(changes({}, metar), []);
  // Before the reports nobody knew.
  assert.deepEqual(changes(low, at({ sky: "unknown" })), []);
});

const state = (change = {}) => ({
  ...{ picks: {}, fields: {} },
  ...change,
});

test("only what was shown by the same picks is compared", () => {
  const did = state({ picks: { altitude: "5" } });
  const looked = { ...WAS, key: keyOf(did) };
  const now = state({ picks: { altitude: "7" } });
  const after = (before, isNew) => {
    carryLooks(before, now, isNew);
    return [now.looked?.key, now.since?.key];
  };
  const key = keyOf(now);
  assert.deepEqual(after({ ...did, looked }, true), [key, key]);
  assert.deepEqual(after({ ...did, looked }, false), [key, undefined]);
  // What isn't read yet stays beside another file.
  assert.deepEqual(after({ ...did, looked, since: looked }, false), [key, key]);
  const others = { ...looked, key: "of other picks" };
  assert.deepEqual(after({ ...did, looked, since: others }, false), [
    key,
    others.key,
  ]);
  assert.deepEqual(after({ ...now, looked }, true), [undefined, undefined]);
  assert.deepEqual(after(did, true), [undefined, undefined]);
  // Kept by a version of the page before this one.
  assert.equal(typeof keyOf({ picks: {} }), "string");
});

test("a newer forecast is compared with the one before it", () => {
  const air = { winds: "w1", departure: 5 };
  const flown = (change) => {
    const did = state({ air });
    return { ...did, looked: { ...WAS, key: keyOf(did) }, ...change };
  };
  const next = { winds: "w2", departure: 5 };
  const after = (did, to = next, now = 4) => {
    newerAir(did, to, now);
    return did.since;
  };
  const did = flown({});
  assert.equal(after(did), did.looked);
  assert.equal(after(flown({}), air), undefined);
  // Another departure is the pilot's own doing, but where the first is past:
  // that one was moved on.
  const later = { ...next, departure: 9 };
  assert.equal(after(flown({}), later), undefined);
  assert.equal(after(flown({}), later, 5), undefined);
  const moved = flown({});
  assert.equal(after(moved, later, 6), moved.looked);
  assert.equal(after(flown({ air: null })), undefined);
  assert.equal(after(flown({ looked: undefined })), undefined);
  // What isn't read yet stays, and what says nothing gives way, as does
  // what is of other picks: else nothing newer were said with these.
  const { looked } = did;
  const unread = { ...looked, minutes: 30 };
  assert.equal(after(flown({ since: unread })), unread);
  const others = { ...unread, key: "of other picks" };
  assert.deepEqual(after(flown({ since: others })), looked);
  const read = { ...looked, at: 1 };
  assert.deepEqual(after(flown({ since: read })), looked);
});

test("what is kept otherwise is left out", () => {
  assert.equal(isLooked(WAS), true);
  assert.equal(isLooked(JSON.parse(JSON.stringify(WAS))), true);
  for (const one of [
    ...[null, undefined, "", {}, { ...WAS, fields: undefined }],
    ...[
      { ...WAS, fields: [null] },
      { ...WAS, at: null },
    ],
    { ...WAS, left: "46" },
  ]) {
    assert.equal(isLooked(one), false);
  }
});
