/**
 * What the page says of a flight's fuel and its reserves, for every line it
 * may not cover, without a browser.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { uncounted } from "../page/alternate.js";
import { enoughOf, linesOf, ruleWords } from "../page/fuel.js";

/** A text with its fixed spaces as plain ones. */
const plain = (text) => text.replaceAll("\u00a0", " ");

const EDFM = { id: "EDFM", coded: true, name: "Mannheim City" };

/** 60 L in all, of which so much is to spare. */
const needed = (spare, short = null, more = {}) => ({
  total: 60,
  taxi: 8,
  trip: 20,
  diversion: 10,
  holding: 10,
  landing: 5,
  contingency: 1,
  final: 6,
  holdingMin: 45,
  finalMin: 30,
  contingencyPercent: 5,
  reserve: true,
  spare,
  short,
  alternate: {
    nm: 30,
    track: 180,
    levelFt: 4500,
    flightLevel: false,
    top: 4500,
    minutes: 95,
    wind: false,
  },
  ...more,
});

/** Without an alternate. */
const ALONE = { diversion: 0, alternate: null };

/** The dot and the two lines of the verdict. */
function said(fuel, more = {}) {
  const { mark, first, second } = enoughOf(fuel, {
    unit: "L",
    way: fuel.alternate && "the way to EDFM",
    empty: "",
    filling: "",
    without: [],
    ...more,
  });
  return [mark, plain(first), plain(second)];
}

test("fuel that is enough says for what, and by how much", () => {
  assert.deepEqual(said(needed(15.5)), [
    null,
    "Enough, 15.5 L above the minimum",
    "Covers the trip, the way to EDFM and the reserves.",
  ]);
  assert.equal(said(needed(0))[1], "Just enough, at the minimum");
  assert.equal(
    said(needed(15.5, null, ALONE))[2],
    "Covers the trip and the reserves.",
  );
});

test("fuel that isn't enough says what it doesn't cover", () => {
  const covers = (short, more) => {
    const [mark, first, second] = said(needed(-3.2, short, more));
    assert.deepEqual([mark, first], ["red", "3.2 L below the minimum"]);
    return second;
  };
  assert.equal(
    covers("diversion"),
    "Covers the trip, but not the way to EDFM.",
  );
  assert.equal(
    covers("holding"),
    "Covers the trip and the way to EDFM, but not all of the holding.",
  );
  assert.equal(
    covers("landing"),
    "Covers the trip, the way to EDFM and the holding, but not the " +
      "landing fuel.",
  );
  assert.equal(
    covers("landing", { ...ALONE, holding: 0, holdingMin: 0 }),
    "Covers the trip, but not the landing fuel.",
  );
  assert.equal(
    covers("contingency"),
    "Covers all but the contingency and the final reserve.",
  );
  assert.equal(
    covers("contingency", { final: 0, finalMin: 0 }),
    "Covers all but the contingency.",
  );
  assert.equal(covers("final"), "Covers all but part of the final reserve.");
  assert.equal(
    covers("final", { final: 3.2 }),
    "Covers all but the final reserve.",
  );
});

test("fuel that doesn't get there says so before its reserves", () => {
  // Of 28 L to taxi and to fly there are 20, and 60 are needed.
  assert.deepEqual(
    said(needed(-40, "trip"), { empty: "Empty after 33 min." }),
    [
      "red",
      "8.0 L short for the trip",
      "Empty after 33 min. 40.0 L below the minimum.",
    ],
  );
  assert.deepEqual(said(needed(-55, "taxi")), [
    "red",
    "23.0 L short for the trip",
    "Not enough to taxi. 55.0 L below the minimum.",
  ]);
});

test("without a reserve set, enough isn't called enough", () => {
  const bare = { reserve: false, holding: 0, holdingMin: 0, finalMin: 0 };
  const none =
    "SkyDemon has no holding time and no final reserve for this aircraft.";
  assert.deepEqual(said(needed(15.5, null, { ...bare, final: 0 })), [
    "open",
    "No reserve is set",
    `Covers the trip and the way to EDFM. ${none}`,
  ]);
  assert.deepEqual(said(needed(-2, "landing", { ...bare, final: 0 })), [
    "red",
    "2.0 L below the minimum",
    `Covers the trip and the way to EDFM, but not the landing fuel. ${none}`,
  ]);
});

test("enough without a part that isn't counted says so", () => {
  const short = (parts, fuel) =>
    said(fuel, { without: uncounted({ uncounted: parts }) });
  assert.deepEqual(short(["climb"], needed(1.5)), [
    "open",
    "Enough without its climb, 1.5 L above",
    "Covers the trip, the way to EDFM and the reserves, but the climb isn't " +
      "counted.",
  ]);
  assert.deepEqual(short(["alternate"], needed(15.5, null, ALONE)), [
    "open",
    "Enough without the alternate, 15.5 L above",
    "Covers the trip and the reserves, but the way to the alternate isn't " +
      "counted.",
  ]);
  const both = ["procedures", "alternate"];
  assert.deepEqual(short(both, needed(0, null, ALONE)), [
    "open",
    "Enough without SID/STAR and the alternate, 0.0 L above",
    "Covers the trip and the reserves, but the way of a SID and a STAR and " +
      "the way to the alternate aren't counted.",
  ]);
  assert.deepEqual(short(["SID"], needed(15.5, null, ALONE)), [
    "open",
    "Enough without its SID, 15.5 L above",
    "Covers the trip and the reserves, but the way of the SID isn't counted.",
  ]);
  assert.deepEqual(short(["alternate"], needed(-3.2, "final", ALONE)), [
    "red",
    "3.2 L below the minimum",
    "Covers all but part of the final reserve. The way to the alternate " +
      "isn't counted.",
  ]);
});

test("enough of fuel nobody has said is aboard says of which", () => {
  assert.deepEqual(said(needed(110.9), { filling: "full tanks" }), [
    "open",
    "Enough with full tanks, 110.9 L above",
    "Covers the trip, the way to EDFM and the reserves.",
  ]);
  const without = uncounted({ uncounted: ["climb"] });
  assert.equal(
    said(needed(4), { filling: "its usual fuel", without })[1],
    "Enough with its usual fuel, without its climb, 4.0 L above",
  );
  // What isn't enough with full tanks isn't enough at all.
  assert.equal(
    said(needed(-3.2, "final"), { filling: "full tanks" })[1],
    "3.2 L below the minimum",
  );
});

test("in tanks nobody knows of, what is needed is said", () => {
  assert.deepEqual(said(needed(null)), [
    "open",
    "60.0 L needed",
    "Nobody knows what is in the tanks.",
  ]);
});

test("the lines are SkyDemon's, without those it leaves out", () => {
  const lines = (fuel, alternate = EDFM) =>
    linesOf(fuel, 41, alternate, false).map(({ name, detail, fuel: litres }) =>
      [plain(name), plain(detail), litres].filter(Boolean).join(" "),
    );
  assert.deepEqual(lines(needed(0)), [
    "Taxi 8",
    "Trip 41 min 20",
    "Diversion to EDFM 1 h 35 min 10",
    "Holding 45 min 10",
    "Landing 5",
    "Contingency 5 % 1",
    "Final reserve 30 min 6",
  ]);
  const none = { holdingMin: 0, finalMin: 0, contingencyPercent: 0 };
  const zero = { taxi: 0, holding: 0, landing: 0, contingency: 0, final: 0 };
  const bare = { ...ALONE, ...none, ...zero };
  // That there is no reserve at all is said by the last of its lines.
  assert.deepEqual(lines(needed(0, null, { ...bare, reserve: false })), [
    "Trip 41 min 20",
    "Final reserve 0 min",
  ]);
  assert.deepEqual(
    lines(needed(0, null, { ...bare, holdingMin: 45, holding: 10 })),
    ["Trip 41 min 20", "Holding 45 min 10"],
  );
  // A position is no name for a line: what is below it has it.
  assert.equal(
    lines(needed(0), { ...EDFM, coded: false })[2],
    "Diversion 1 h 35 min 10",
  );
});

test("fuel below the final reserve says which one the rule asks for", () => {
  const words = (leftMin, ruleMin, rules) =>
    plain(ruleWords({ leftMin, ruleMin }, { rules }));
  assert.equal(
    words(28, 30, "VFR"),
    "28 min left at landing: the rule is 30 min by day.",
  );
  assert.equal(
    words(38, 45, "VFR"),
    "38 min left at landing: the rule is 45 min at night.",
  );
  for (const rules of ["IFR", "VFR + IFR"]) {
    assert.equal(
      words(38, 45, rules),
      "38 min left at landing: the rule is 45 min by IFR.",
    );
  }
});
