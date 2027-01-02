/** What the page makes of NOTAMs: their groups, their words and their days. */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  closuresIn,
  daysOf,
  groupsOf,
  limitWords,
  lookWords,
  mayHold,
  notamsOf,
  partsOf,
  timeWords,
} from "../page/notamwords.js";
import { AREAS, SOME, briefing, notam } from "./notams.js";

const said = (...given) => JSON.parse(briefing(...given).body);
const NOW = Date.parse("2026-06-20T13:42:00Z");
const DAY = 24 * 3600_000;

const ROLES = ["from", "to", "alternate"];
const planOf = (levels, ...codes) => ({
  flown: { levels, heights: levels },
  fields: codes.map((id, i) => ({
    role: ROLES[i],
    airfield: { id, coded: id.length === 4 },
  })),
});
const numbers = ({ items }) => items.map(({ notam }) => notam.number);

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

test("one that came with its area and without it has that", () => {
  const { all } = notamsOf([
    said(AREAS),
    said(AREAS.map((one) => ({ ...one, geometry: null }))),
  ]);
  assert.ok(all.every(({ outlines }) => outlines));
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
  const ids = (groups) => groups.map((group) => [group.id, numbers(group)]);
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
    [from, to, way].map(({ items }) => items.length),
    [1, 1, 0],
  );
});

test("those of an airfield only passed are apart, without anything to look at", () => {
  const { all } = notamsOf([
    said([
      notam("A1/26", "EDDZ", "Runway closed.", { code: "QMRLC" }),
      notam("A2/26", "EDDZ", "Birds.", { scopes: ["aerodrome"] }),
      notam("A3/26", "EDDZ", "AD CLSD.", { code: "QSTLC" }),
      notam("A4/26", "EDDZ", "Area active.", {
        ...{ code: "QRTCA", scopes: ["aerodrome"] },
      }),
    ]),
  ]);
  const plan = planOf([3500], "EDKB", "EDFE");
  const [way, passed] = groupsOf(all, plan, true).slice(2);
  assert.deepEqual([way.id, numbers(way)], ["way", ["A4/26", "A3/26"]]);
  assert.deepEqual(way.looks, ["Temporary restricted area"]);
  assert.deepEqual(
    [passed.id, numbers(passed)],
    ["passed", ["A1/26", "A2/26"]],
  );
  assert.deepEqual(passed.looks, []);
  // It may be the flight's own one, which has no code.
  const [, unsure, ...others] = groupsOf(
    all,
    planOf([3500], "EDKB", "x"),
    true,
  );
  assert.equal(unsure.looks.length, 3);
  assert.equal(others.length, 0);
});

test("an airfield that its text has closed is looked at, whatever the code", () => {
  const look = (code, raw, text = "") => {
    const { all } = notamsOf([
      said([notam("A1/26", "EDFE", text, { code, raw })]),
    ]);
    return lookWords(all[0], true);
  };
  for (const [words, code, raw] of [
    ["May be closed", "QFAAH", "AD HOURS: DEC 31 CLSD"],
    ["Opening hours", "QFAAH", "AD HOURS: DEC 31 0900-1200"],
    ["May be closed", "QSPLC", "ATS NOT AVBL, AD CLSD"],
    ["May be closed", "QFAXX", "ARPT WILL BE CLOSED"],
    ["Only with permission", "QFAAP", "PPR"],
    ["Airfield closed", "QFALC", "AD CLSD"],
    ["", "QMXLC", "TWY A CLSD, AD OPEN"],
  ]) {
    assert.equal(look(code, raw), words, raw);
  }
  assert.equal(look("QFAXX", "", "Aerodrome close(d/ing)."), "May be closed");
});

test("the words that EasyVFR leaves open are made one", () => {
  const { all } = notamsOf([
    said([
      notam(
        ...["A1/26", "EDFE"],
        "Hour(s) of service/servicing: Close(d/ing) today, taxiway close(d/ing).",
      ),
    ]),
  ]);
  assert.equal(all[0].text, "Hours of service: Closed today, taxiway closed.");
});

test("one that is over, or not yet, as the flight is there comes second", () => {
  const plan = planOf([3500], "EDKB", "EDFE", "EDDZ");
  const night = { code: "QMRLC", itemD: "2200-0345" };
  const { all } = notamsOf([
    said([
      notam("A1/26", "EDKB EDFE EDDZ", "Birds."),
      notam("A2/26", "EDKB EDFE EDDZ", "Runway closed.", night),
    ]),
  ]);
  const at = (text) => Date.parse(`2026-06-20T${text}:00Z`);
  const looks = (...times) =>
    groupsOf(all, plan, true, ...times).map((group) => group.looks.length);
  // At the alternate nobody knows when.
  const day = { leaves: at("14:00"), lands: at("15:00") };
  assert.deepEqual(looks(day), [0, 0, 1, 0]);
  assert.deepEqual(looks({ leaves: at("20:00"), lands: at("21:10") }), [
    ...[0, 1, 1, 0],
  ]);
  assert.deepEqual(looks({ leaves: at("14:00"), lands: null }), [0, 1, 1, 0]);
  assert.deepEqual(looks(), [1, 1, 1, 0]);
  const [from] = groupsOf(all, plan, true, day);
  assert.deepEqual(numbers(from), ["A2/26", "A1/26"]);
  assert.equal(from.items[0].look, "Runway closed");
});

test("a long group on the way is in parts, by what they are about", () => {
  const codes = (/** @type {string[]} */ ...all) => {
    const { all: notams } = notamsOf([
      said(all.map((code, i) => notam(`B${i}/26`, "EDGG", "x", { code }))),
    ]);
    const way = groupsOf(notams, planOf([5500], "EDKB", "EDFE"), true).at(-1);
    return partsOf(way);
  };
  const few = ["QRRCA", "QWPLW", "QOBCE", "QOLAS", "QICAS", "QARCA", "QSTAH"];
  const short = codes(...few, "QAFXX", "");
  assert.equal(short.first.length, 9);
  assert.deepEqual(short.kinds, []);

  // Of none of them it isn't told what it is.
  const long = codes(...few, "QAFXX", "", "QRTCN", "QRDCA");
  assert.deepEqual(
    long.first.map(({ notam }) => notam.code),
    ["QRRCA", "QRDCA"],
  );
  assert.deepEqual(
    long.kinds.map(({ id, items }) => `${id} ${items.length}`),
    [
      "areas 1",
      "activities 1",
      "obstacles 2",
      "airspace 2",
      "radio 2",
      "others 1",
    ],
  );
});

test("whether a NOTAM may hold", () => {
  const at = (text) => Date.parse(`2026-06-${text}:00Z`);
  const holds = (schedule, from, to, more = {}) =>
    mayHold(
      {
        ...{ from: at("18T06:00"), until: at("21T14:00"), schedule },
        ...{ isEstimated: false, isPermanent: false, ...more },
      },
      { from: at(from), to: at(to) },
    );
  for (const [schedule, is, from, to = from] of [
    ["", true, "20T14:00"],
    ["", false, "18T04:59"],
    ["", true, "18T05:00"],
    ["", false, "21T15:01"],
    ["2200-0345", false, "20T14:00"],
    ["2200-0345", true, "20T04:45"],
    ["2200-0345", false, "20T04:46"],
    ["2200-0345", true, "20T21:00"],
    ["2200-0345", true, "20T14:00", "20T21:30"],
    ["DAILY 0600-0800 1700-1900", false, "20T12:00"],
    ["DLY 0600-0800, 1700-1900", true, "20T16:10"],
    ["0000-2400", true, "20T12:00"],
    // What the page doesn't understand may be at any time.
    ["SAT 1200-1300", true, "20T18:00"],
    ["0600-SS", true, "20T23:00"],
    ["2500-2600", true, "20T12:00"],
  ]) {
    assert.equal(holds(schedule, from, to), is, `${schedule} ${from}`);
  }
  assert.ok(holds("", "25T12:00", "25T12:00", { isEstimated: true }));
  assert.ok(
    holds("", "25T12:00", "25T12:00", { isPermanent: true, until: NaN }),
  );
});

test("what to look at first is by the Q-code", () => {
  for (const [code, words] of [
    ["QMRLC", "Runway closed"],
    ["QFALC", "Airfield closed"],
    ["QFALN", "Closed at night"],
    ["QFAXX", ""],
    ["QMXLC", ""],
    ["QRTCA", "Temporary restricted area"],
    ["QRTCD", ""],
    ["QRDCA", "Danger area active"],
    ["", ""],
  ]) {
    assert.equal(lookWords({ code, isClosing: false }, true), words, code);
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

test("a limit that isn't given is missing in the words, too", () => {
  assert.equal(limitWords(["GND", "FL80"]), "GND to FL80");
  assert.equal(limitWords(["FL245", ""]), "From FL245");
  assert.equal(limitWords(["", "FL80"]), "Up to FL80");
  assert.equal(limitWords(["", ""]), "");
});

test("what closes an airfield or its runway then is told with them", () => {
  const ends = (...names) => ({ ends: names.map((name) => ({ name })) });
  const closed = (given, { runways = ends("29", "11"), isVFR = true } = {}) => {
    const { all } = notamsOf([said(given)]);
    const plan = planOf([3500], "EDKB", "EDFE");
    const fields = plan.fields.map((one) => ({ ...one, sums: runways }));
    const times = { leaves: NOW, lands: NOW + 3600_000 };
    return closuresIn(groupsOf(all, plan, isVFR, times), fields, isVFR);
  };
  const one = (code, text, more = {}) => [
    notam("A1/26", "EDKB", text, { code, ...more }),
  ];
  assert.deepEqual(closed(SOME), ["Runway closed", ""]);
  assert.deepEqual(closed(one("QFALC", "AD closed.")), ["Airfield closed", ""]);
  assert.deepEqual(closed(one("QFAXX", "AD CLSD.")), ["May be closed", ""]);
  assert.deepEqual(closed(one("QFULC", "No fuel.")), ["", ""]);
  // Of several what says most, whichever came first.
  const both = [
    ...one("QMXLC", "TWY A CLSD, AD may be CLSD."),
    notam("A2/26", "EDKB", "AD closed.", { code: "QFALC" }),
  ];
  assert.deepEqual(closed(both), ["Airfield closed", ""]);
  // By who flies.
  const visual = one("QFALV", "Closed to VFR.");
  assert.deepEqual(closed(visual), ["Closed to VFR", ""]);
  assert.deepEqual(closed(visual, { isVFR: false }), ["", ""]);
  // Not while the flight is there.
  const over = { validUntil: "2026-06-20T06:00:00Z" };
  assert.deepEqual(closed(one("QMRLC", "RWY closed.", over)), ["", ""]);

  // Another runway than the one taken, by its number from either end.
  const two = ends("07R", "25L", "07L", "25R");
  /** @type {[string, string][]} */
  const texts = [
    ["RWY 07L/25R closed.", ""],
    ["Runway 25R closed.", ""],
    ["RWY 07R/25L closed.", "Runway closed"],
    ["RWY 25L CLSD.", "Runway closed"],
    ["Runways 07L/25R and 07R/25L closed.", "Runway closed"],
    // A new number, or none.
    ["RWY 08L/26R closed.", "Runway closed"],
    ["Runway closed for works.", "Runway closed"],
  ];
  for (const [text, words] of texts) {
    const given = one("QMRLC", text);
    assert.deepEqual(closed(given, { runways: two }), [words, ""], text);
  }
  // Nobody knows its runways.
  assert.deepEqual(closed(SOME, { runways: ends() }), ["Runway closed", ""]);
});
