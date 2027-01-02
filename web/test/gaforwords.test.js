/** What the page makes of a GAFOR, see page/gaforwords.js. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { classOf, isWithin } from "../draw/gafor.js";
import {
  CLASSES,
  LIMITS,
  classWords,
  cloudWords,
  gaforOf,
  hasTime,
  periodAt,
  periodWords,
  visibilityWords,
  weatherWords,
} from "../page/gaforwords.js";
import { FINE, gaforFrom } from "./gafors.js";

const FROM = "2026-06-20T12:00:00Z";
const at = (time) => Date.parse(`2026-06-${time}Z`);

/** Its words, with a plain space for each that doesn't break. */
const plain = (words) => words.replaceAll(/[\u00a0\u202f]/g, " ");

test("a forecast is read, and one of another shape isn't", () => {
  const sent = gaforFrom(FROM);
  const gafor = gaforOf(sent);
  assert.equal(gafor.count, 23);
  assert.equal(gafor.from, at("20T12:00:00"));
  assert.equal(gafor.places.get("DE45")[22].class, "C");
  for (const wrong of [
    null,
    [],
    {},
    { ...sent, from: "soon" },
    { ...sent, from: "2026-06-20T09:00:00Z" },
    { ...sent, hours: 0 },
    { ...sent, places: {} },
    { ...sent, places: null },
    { ...sent, places: { DE45: [] } },
    { ...sent, places: { DE45: "C" } },
    { ...sent, places: { DE45: [{ ...FINE, class: "<b>" }] } },
    { ...sent, places: { DE45: [{ ...FINE, ceilingFt: "1" }] } },
    { ...sent, places: { DE45: [{ ...FINE, visibilityM: null }] } },
    { ...sent, places: { DE45: [{ ...FINE, weather: 1 }] } },
  ]) {
    assert.equal(gaforOf(wrong), null, JSON.stringify(wrong)?.slice(0, 100));
  }
});

test("as many periods as each place has", () => {
  const sent = gaforFrom(FROM);
  sent.places.DE45.length = 5;
  assert.equal(gaforOf(sent).count, 5);
});

test("a time is in a period, or in the nearest", () => {
  const gafor = gaforOf(gaforFrom(FROM));
  const now = at("20T12:30:00");
  for (const [time, period, words, isThere] of [
    ["20T09:00:00", 0, "12–14Z", false],
    ["20T12:00:00", 0, "12–14Z", true],
    ["20T13:59:59", 0, "12–14Z", true],
    ["20T14:00:00", 1, "14–16Z", true],
    ["20T23:00:00", 5, "22–00Z", true],
    ["21T00:00:00", 6, "Sun 00–02Z", true],
    ["25T00:00:00", 22, "Mon 08–10Z", false],
  ]) {
    assert.equal(periodAt(gafor, at(time)), period, time);
    assert.equal(periodWords(gafor, period, now), words);
    assert.equal(hasTime(gafor, at(time)), isThere, time);
  }
});

test("a place is told in words", () => {
  assert.equal(
    plain(cloudWords({ ceilingFt: null }, 1000)),
    "None below 10,000 ft",
  );
  assert.equal(
    plain(cloudWords({ ceilingFt: 1400 }, 1100)),
    "2,500 ft, 1,400 ft above the reference",
  );
  assert.equal(
    plain(cloudWords({ ceilingFt: -100 }, 1100)),
    "Below 1,100 ft, the reference",
  );
  assert.equal(visibilityWords({ visibilityM: 10_000 }), "10 km or more");
  assert.equal(visibilityWords({ visibilityM: 1900 }), "1.9 km");
  assert.equal(weatherWords("ISOL SHSN"), "Isolated snow showers");
  assert.equal(weatherWords("SOME ICE"), "SOME ICE");
  assert.equal(classWords("M7"), "Marginal");
});

test("the legend has a class for each pair of limits", () => {
  const letters = CLASSES.map(([letter]) => letter);
  for (const { ft, km, rows } of LIMITS) {
    assert.equal(rows.length, ft.length);
    for (const row of rows) {
      assert.equal(row.length, km.length);
      assert.ok(row.every((name) => letters.includes(name[0])));
    }
  }
  assert.equal(classOf("D3"), "gafor-d");
});

test("a place is within an outline, or beside it", () => {
  // As an L.
  const corners = [
    [0, 0],
    [4, 0],
    [4, 1],
    [1, 1],
    [1, 4],
    [0, 4],
  ];
  assert.ok(isWithin(corners, 0.5, 3));
  assert.ok(isWithin(corners, 3, 0.5));
  assert.ok(!isWithin(corners, 3, 3));
  assert.ok(!isWithin(corners, -1, 0.5));
  assert.ok(!isWithin([], 0, 0));
});
