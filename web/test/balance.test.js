/**
 * What the page says of a flight's balance, for every state and reason, and
 * the shape of the envelope it is drawn in, without a browser.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { extentOf, limitsAt, lineOf, upTo } from "../draw/envelope.js";
import { balanceWords, besideWeight } from "../draw/limits.js";
import { warningsOf } from "../draw/scene.js";
import { plain as plainWords } from "../draw/words.js";
import { reason, verdictOf } from "../page/balance.js";

/** A text with its fixed spaces as plain ones. */
const plain = (text) => text.replaceAll("\u00a0", " ");

const breach = (limit, by, more) => ({
  limit,
  by,
  min: 0,
  left: 60,
  tanks: false,
  ...more,
});

const balanceOf = (state, more) => ({
  state,
  missing: [],
  outside: [],
  room: [],
  ...more,
});

/**
 * The dot and the words of a flight of 41 min, which is so many kg over the
 * maximum, null for nothing to say.
 */
function said(balance, unit = "L", over = 0) {
  const verdict = verdictOf(balance, 41, unit, false, over);
  return verdict && [verdict.mark, plain(verdict.first), plain(verdict.second)];
}

const ROOM = [
  { limit: "heavy", by: 2, min: 0 },
  { limit: "forward", by: 21, min: 0 },
  { limit: "aft", by: 101, min: 41 },
];

test("of a flight inside its picture says it all", () => {
  assert.equal(said(balanceOf("inside", { room: ROOM })), null);
});

test("a flight that would be outside later is told with how much is left", () => {
  const later = (more, unit) =>
    said(
      balanceOf("later", {
        room: ROOM,
        outside: [breach("aft", 5, { min: null, left: 18.3, ...more })],
      }),
      unit,
    );
  assert.deepEqual(later({}), [
    "open",
    "Too far aft once less than 18.3 L are left.",
    "",
  ]);
  assert.equal(
    later({}, "USG")[1],
    "Too far aft once less than 18.3 gal are left.",
  );
  assert.equal(
    later({ tanks: true })[1],
    "Too far aft once less than 18.3 L are left, if one tank is used first.",
  );
  assert.equal(later({ left: 0 })[1], "Too far aft with the last of the fuel.");
});

test("a flight outside is told by how much, of what and since when", () => {
  const outside = (...all) => said(balanceOf("outside", { outside: all }));
  assert.deepEqual(outside(breach("aft", 6)), [
    "red",
    "Outside, 6 mm too far aft",
    "Past the limit from the start.",
  ]);
  assert.deepEqual(outside(breach("forward", 1204, { min: 12, left: 50 })), [
    "red",
    "Outside, 1,204 mm too far forward",
    "Past the limit after 12 min.",
  ]);
  // The time has the form of the flight's.
  const late = balanceOf("outside", {
    outside: [breach("aft", 6, { min: 72, left: 5 })],
  });
  const since = (inHours) => plain(verdictOf(late, 97, "L", inHours, 0).second);
  assert.equal(since(true), "Past the limit after 1 h 12 min.");
  assert.equal(since(false), "Past the limit after 72 min.");
  assert.equal(
    outside(breach("light", 4, { min: 41, left: 46 }))[2],
    "Past the limit at landing.",
  );
  assert.deepEqual(outside(breach("aft", 11), breach("heavy", 28)), [
    "red",
    "Outside, 11 mm too far aft",
    "From the start. Also 28 kg too heavy.",
  ]);
  assert.deepEqual(
    outside(breach("heavy", 28), breach("aft", 2, { min: 12, left: 50 })),
    [
      "red",
      "Outside, 28 kg too heavy",
      "From the start. Also 2 mm too far aft.",
    ],
  );
  assert.equal(
    outside(breach("heavy", 28), breach("aft", 5, { tanks: true }))[2],
    "From the start. By the tanks also 5 mm too far aft.",
  );
});

test("what is over the maximum weight is not told once more", () => {
  const outside = (over, ...all) =>
    said(balanceOf("outside", { outside: all }), "L", over);
  assert.equal(outside(28, breach("heavy", 28)), null);
  assert.deepEqual(outside(28, breach("aft", 11), breach("heavy", 28)), [
    "red",
    "Outside, 11 mm too far aft",
    "Past the limit from the start.",
  ]);
  // Nor is what only depends on the tanks left out beside it.
  assert.deepEqual(
    outside(28, breach("heavy", 28), breach("aft", 5, { tanks: true })),
    [
      "amber",
      "Depends on which tank is used first",
      "At worst 5 mm too far aft.",
    ],
  );
  // The limits may end below the maximum: it is more over these.
  assert.equal(outside(28, breach("heavy", 78))[1], "Outside, 78 kg too heavy");
});

test("limits that end below the maximum weight say where they do", () => {
  const second = (maxKg, ...outside) => {
    const envelope = { corners: DA40, maxKg, lateral: false };
    return said(balanceOf("outside", { outside, envelope }))[2];
  };
  const heavy = breach("heavy", 17);
  assert.equal(second(1150, heavy), "Past the limit from the start.");
  assert.equal(second(1100, heavy), "Past the limit from the start.");
  for (const maxKg of [1200, null]) {
    assert.equal(
      second(maxKg, heavy),
      "Past the limit from the start. The balance limits end at 1,150 kg.",
    );
  }
  assert.equal(
    second(1200, breach("aft", 17)),
    "Past the limit from the start.",
  );
});

test("one that depends on the tanks is told by the worst of them", () => {
  const tanks = (...all) =>
    said(
      balanceOf("tanks", {
        outside: all.map(([limit, by]) => breach(limit, by, { tanks: true })),
      }),
    );
  assert.deepEqual(tanks(["aft", 6]), [
    "amber",
    "Depends on which tank is used first",
    "At worst 6 mm too far aft.",
  ]);
  assert.equal(
    tanks(["aft", 6], ["forward", 2])[2],
    "At worst 6 mm too far aft, or 2 mm too far forward.",
  );
});

test("each reason why a balance isn't known has its words", () => {
  const why = (what, ...places) => plain(reason({ what, places }));
  const words = {
    envelope: "The aircraft has no balance limits in SkyDemon.",
    "envelope-type":
      "Its balance limits aren't set by arm and weight in SkyDemon.",
    corners: "Its balance limits in SkyDemon aren't complete.",
    crossing: "The lines of its balance limits cross in SkyDemon.",
    maximum:
      "Its maximum weight is below all of its balance limits in SkyDemon.",
    "empty-weight": "SkyDemon has no empty weight for the aircraft.",
    "empty-arm": "SkyDemon has no arm for the empty aircraft.",
    fuel: "Nobody knows what is in the tanks.",
    "fuel-weight": "SkyDemon doesn't say what the fuel weighs.",
    arms: "SkyDemon has no arm for some places.",
    pilot: "Nobody is aboard: set the pilot's weight in SkyDemon.",
    places: "SimBrief doesn't say where people and baggage are.",
  };
  for (const [what, all] of Object.entries(words)) {
    assert.equal(why(what), all);
  }
  assert.deepEqual(
    said(balanceOf("unknown", { missing: [{ what: "fuel", places: [] }] })),
    ["open", "Balance not checked.", words.fuel],
  );
  // The places by their names, as many as there is room for.
  assert.equal(
    why("arms", "Pilot", "Baggage"),
    "SkyDemon has no arm for Pilot and Baggage.",
  );
  assert.equal(
    why("arms", "A", "B", "C", "D"),
    "SkyDemon has no arm for A, B, C and D.",
  );
  assert.equal(
    why("arms", "A", "B", "C", "D", "E"),
    "SkyDemon has no arm for A, B, C and 2 more.",
  );
  assert.equal(
    why("places", "Row 2 Left"),
    "Nobody knows where Row 2 Left goes in this aircraft.",
  );
  assert.equal(
    why("places", "Row 2 Left", "Row 2 Right"),
    "Nobody knows where Row 2 Left and Row 2 Right go in this aircraft.",
  );
});

test("beside the weight only what that doesn't tell is told", () => {
  const beside = (takeoffKg, ...outside) =>
    besideWeight({ takeoffKg, maxKg: 1150, outside })?.limit ?? null;
  assert.equal(beside(1100), null);
  assert.equal(beside(1160, breach("heavy", 10)), null);
  assert.equal(beside(1160, breach("heavy", 10), breach("aft", 5)), "aft");
  // An envelope may end below the maximum weight.
  assert.equal(beside(1140, breach("heavy", 40)), "heavy");
  assert.equal(beside(700, breach("light", 80)), "light");
  assert.equal(beside(1100, breach("aft", 5, { tanks: true })), null);
});

test("the balance has words alone, beside others and for little room", () => {
  const words = (balance, takeoffKg, ...outside) => {
    const all = balanceWords({ balance, takeoffKg, maxKg: 1150, outside });
    return all && [all.alone, all.beside, all.short, all.least];
  };
  assert.equal(words("inside", 1100), null);
  assert.equal(words("outside", 1160, breach("heavy", 10)), null);
  assert.deepEqual(words("outside", 1100, breach("aft", 5)), [
    "balance 5 mm too far aft",
    "5 mm too far aft",
    "too far aft",
    "aft",
  ]);
  // Below its maximum weight, so that nothing else says it is too heavy.
  assert.deepEqual(words("outside", 1140, breach("heavy", 17)), [
    "17 kg over the balance limits",
    "17 kg over the balance limits",
    "balance outside",
    "outside",
  ]);
  assert.deepEqual(words("tanks", 1100, breach("aft", 5, { tanks: true })), [
    "balance depends on the tanks",
    "balance depends on the tanks",
    "balance unsure",
    "unsure",
  ]);
});

test("in no form two choices of different states read alike", () => {
  const flown = (balance, takeoffKg, ...outside) => ({
    ...{ balance, takeoffKg, maxKg: 1150, outside },
    ...{
      note: [],
      left: 40,
      leftMin: 160,
      ruleMin: 30,
      uncounted: [],
      marks: [],
    },
  });
  const all = [
    flown("inside", 1100),
    flown("tanks", 1100, breach("aft", 5, { tanks: true })),
    flown("outside", 1100, breach("aft", 5)),
    flown("outside", 1100, breach("forward", 5)),
    flown("outside", 1140, breach("heavy", 17)),
    flown("outside", 1155, breach("heavy", 5)),
    flown("outside", 1155, breach("aft", 32), breach("heavy", 5)),
  ].map((one, _, list) => warningsOf(one, "L", list).map(plainWords));
  for (let form = 0; form < 5; form++) {
    const said = all.map((forms) => forms[Math.min(form, forms.length - 1)]);
    assert.equal(new Set(said).size, all.length, said.join(" | "));
  }
});

/** The DA40D's, and one with a step, a hollow and its corners the other way. */
const DA40 = [
  [2400, 780],
  [2400, 980],
  [2460, 1150],
  [2550, 1150],
  [2550, 780],
];
const STEP = [
  [0, 0],
  [100, 0],
  [100, 50],
  [80, 50],
  [80, 100],
  [0, 100],
];
const HOLLOW = [
  [0, 0],
  [100, 0],
  [100, 100],
  [60, 100],
  [50, 40],
  [40, 100],
  [0, 100],
];

test("an envelope ends at the maximum weight below its highest corner", () => {
  const extent = (maxKg) => extentOf({ corners: DA40, maxKg });
  assert.deepEqual(extent(null), {
    fore: 2400,
    aft: 2550,
    lowest: 780,
    highest: 1150,
    top: 1150,
  });
  assert.equal(extent(1065).top, 1065);
  assert.equal(extent(1300).top, 1150);
  assert.deepEqual(upTo(DA40, 1065), [
    [2400, 780],
    [2400, 980],
    [2430, 1065],
    [2550, 1065],
    [2550, 780],
  ]);
  assert.deepEqual(upTo(DA40, 1150), DA40);
});

test("the limits at a mass are those the flight is between", () => {
  assert.deepEqual(limitsAt(DA40, [2500, 1065]), [2430, 2550]);
  assert.deepEqual(limitsAt(DA40, [2500, 780]), [2400, 2550]);
  assert.deepEqual(limitsAt(DA40, [2500, 1150]), [2460, 2550]);
  // On a step the wider ones are as good as the narrower.
  assert.deepEqual(limitsAt(STEP, [90, 50]), [0, 100]);
  assert.deepEqual(limitsAt(STEP, [90, 50.1]), [0, 80]);
  // Beside a hollow there are two, and in it the nearer counts.
  assert.deepEqual(limitsAt(HOLLOW, [20, 70]), [0, 45]);
  assert.deepEqual(limitsAt(HOLLOW, [90, 70]), [55, 100]);
  assert.deepEqual(limitsAt(HOLLOW, [48, 70]), [0, 45]);
});

test("a limit's line goes from the foot to the top, steps and all", () => {
  const line = (corners, limit, place) =>
    lineOf(corners, limit, place).toSorted(([, a], [, b]) => a - b);
  for (const corners of [DA40, DA40.toReversed()]) {
    assert.deepEqual(line(corners, "forward", [2430, 1065]), [
      [2400, 780],
      [2400, 980],
      [2460, 1150],
    ]);
    assert.deepEqual(line(corners, "aft", [2550, 1065]), [
      [2550, 780],
      [2550, 1150],
    ]);
    assert.deepEqual(line(corners, "heavy", [2500, 1150]), [
      [2460, 1150],
      [2550, 1150],
    ]);
  }
  assert.equal(line(STEP, "aft", [80, 70]).length, 4);
  // Of a hollow only the line it is about, not the one across from it.
  assert.deepEqual(line(HOLLOW, "aft", [100, 70]), [
    [100, 0],
    [100, 100],
  ]);
  assert.deepEqual(line(HOLLOW, "aft", [45, 70]), [
    [50, 40],
    [40, 100],
  ]);
});
