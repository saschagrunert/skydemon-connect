/** What the page makes of NOTAMs: their groups, their words and their days. */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  daysOf,
  groupsOf,
  lookWords,
  notamsOf,
  timeWords,
} from "../page/notamwords.js";
import { SOME, briefing, notam } from "./notams.js";

const said = (...given) => JSON.parse(briefing(...given).body);
const NOW = Date.parse("2026-06-20T13:42:00Z");
const DAY = 24 * 3600_000;

const planOf = (levels, ...codes) => ({
  flown: { levels },
  fields: codes.map((id) => ({ airfield: { id, coded: id.length === 4 } })),
});

test("the NOTAMs of several briefings are there once", () => {
  const { all, isWhole, link, checked } = notamsOf([
    said(SOME.slice(0, 3)),
    said(SOME.slice(2)),
  ]);
  assert.equal(all.length, 5);
  assert.ok(isWhole);
  assert.equal(checked, Date.parse("2026-06-20T13:40:00Z"));
  // Each has only a part of them.
  assert.equal(link, "");
});

test("whatever may be missing is told", () => {
  const isWhole = (...briefings) => notamsOf(briefings).isWhole;
  assert.ok(isWhole(said([])));
  assert.ok(!isWhole(said(SOME), said(SOME, { isWhole: false })));
  assert.ok(!isWhole(said(SOME, { more: 1 })));
  assert.ok(!isWhole({}));
  // One that says nothing.
  const { _id, easyvfr } = SOME[0];
  assert.ok(!isWhole(said([{ _id, easyvfr: { ...easyvfr, notam: {} } }])));
  assert.ok(!isWhole(said([null])));
});

test("links lead to NOTAMbriefing.com alone", () => {
  const one = (map) =>
    notamsOf([said([notam("A1/26", "EDFE", "x", { links: { map } })])]).all[0]
      .link;
  assert.equal(
    one("https://notambriefing.com/a"),
    "https://notambriefing.com/a",
  );
  assert.equal(one("https://notambriefing.com.evil.org/"), "");
  assert.equal(one("javascript:alert(1)"), "");
});

test("those of an airfield are with it, and those out of the way are last", () => {
  const { all } = notamsOf([said(SOME)]);
  const ids = (groups) =>
    groups.map(({ id, notams }) => [id, notams.map(({ number }) => number)]);
  assert.deepEqual(ids(groupsOf(all, planOf([3500], "EDKB", "EDFE"), true)), [
    ["EDKB", ["A1112/26", "A1111/26"]],
    ["EDFE", []],
    ["way", ["D2221/26"]],
    ["apart", ["D2222/26", "D2223/26"]],
  ]);
  // For IFR, and as high as it is, nothing is out of the way.
  assert.deepEqual(ids(groupsOf(all, planOf([24000], "51.1N"), false)), [
    ["way", ["A1112/26", "D2221/26", "A1111/26", "D2222/26", "D2223/26"]],
  ]);
  // A flight that ends where it starts has that airfield once.
  const around = groupsOf(all, planOf([3500], "EDKB", "EDKB"), true);
  assert.equal(around.filter(({ id }) => id === "EDKB").length, 1);
});

test("one of two airfields is with both", () => {
  const { all } = notamsOf([said([notam("A1/26", "EDKB EDFE", "x")])]);
  const [from, to, way] = groupsOf(all, planOf([3500], "EDKB", "EDFE"), true);
  assert.deepEqual(
    [from, to, way].map(({ notams }) => notams.length),
    [1, 1, 0],
  );
});

test("what to look at first is by the Q-code", () => {
  for (const [code, words] of [
    ["QMRLC", "Runway closed"],
    ["QFALC", "Airfield closed"],
    ["QFAXX", ""],
    ["QMXLC", ""],
    ["QRTCA", "Temporary restricted area"],
    ["QRTCD", ""],
    ["QRDCA", "Danger area active"],
    ["", ""],
  ]) {
    assert.equal(lookWords({ code }), words, code);
  }
});

test("when a NOTAM holds", () => {
  const at = (from, until, more = {}) =>
    timeWords(
      {
        from: NOW + from * DAY,
        until: NOW + until * DAY,
        ...{ isPermanent: false, isEstimated: false, ...more },
      },
      NOW,
    ).replaceAll("\u00a0", " ");
  assert.equal(at(-1, 0.1), "Until 16:06Z");
  assert.equal(at(1, 20), "From Sun 13:42Z to 10 Jul, 13:42Z");
  assert.equal(at(-1, 20, { isEstimated: true }), "Until about 10 Jul, 13:42Z");
  assert.equal(
    at(-9, -1, { isEstimated: true }),
    "Past its estimated end, but not withdrawn",
  );
  assert.equal(at(-1, NaN, { isPermanent: true }), "Permanent");
  assert.equal(at(1, NaN, { isPermanent: true }), "From Sun 13:42Z, permanent");
  assert.equal(at(-1, NaN), "");
});

test("a flight of another day is asked for by whole days", () => {
  const day = (text) => Date.parse(`2026-06-${text}:00Z`);
  const days = (leaves, lands) => {
    const found = daysOf(leaves, lands, NOW);
    return found && [found.from, found.to];
  };
  assert.equal(days(null, null), null);
  assert.equal(days(day("20T10:00"), day("20T11:00")), null);
  assert.equal(days(day("20T15:00"), null), null);
  // Long ago.
  assert.equal(days(day("02T10:00"), day("02T11:00")), null);
  assert.deepEqual(days(day("22T10:00"), null), [
    day("22T00:00"),
    day("23T00:00"),
  ]);
  // Past midnight, from now on.
  assert.deepEqual(days(day("20T23:30"), day("21T00:40")), [
    NOW,
    day("22T00:00"),
  ]);
});
