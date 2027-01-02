/** Which areas on the way are active as a flight is there, without a browser. */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  areasIn,
  areasOnWay,
  areasToTell,
  hoursOf,
  partsOf,
  stateOf,
  withActivity,
} from "../page/activity.js";
import { TODAY, activation, level, outline, restricted } from "./notams.js";

const at = (time) => Date.parse(`${TODAY}T${time}:00Z`);
const AREA = outline(7.9, 50.1, 8.2, 50.5);
const NOON = { from: at("12:00"), to: at("12:10") };

/** All of the day, and the half of the next one. */
const ASKED = { from: at("00:00"), to: at("23:59") + 12 * 3600_000 };

const read = (...records) => areasIn([{ records, isWhole: true }], ASKED);

/** An area with a status and when it is active, as of 2 km up to FL80. */
const areaWith = (more) =>
  read(restricted("EDR99", 1, AREA, { high: level(80), ...more })).all[0];

/** What it is at noon, by its published limits. */
const stateAt = (more, stay = NOON) => {
  const area = areaWith(more);
  return stateOf(area, area.bands[0], stay);
};

const active = (...hours) => ({ status: "active-aup", hours });

test("an area is active while it is said to be, an hour sooner or later", () => {
  assert.equal(stateAt(active("11:30-12:30")), "on");
  assert.equal(stateAt(active("13:05-16:00")), "on");
  assert.equal(stateAt(active("13:11-16:00")), "off");
  assert.equal(stateAt(active("08:00-11:01")), "on");
  assert.equal(stateAt(active("08:00-11:00")), "off");
  assert.equal(stateAt(active("08:00-09:00", "13:00-14:00")), "on");
  // Nobody knows when the flight is there.
  assert.equal(stateAt(active("18:00-19:00"), null), "on");
  assert.equal(stateAt({ status: "always-active" }), "on");
  assert.equal(stateAt({ status: "not-active" }), "off");
  assert.equal(stateAt({ status: "not-active" }, null), "off");
});

test("where EasyVFR can't say for sure an area may be active", () => {
  // Without a word of it, with a new one, or one that doesn't say when.
  assert.equal(stateAt({}), "may");
  assert.equal(stateAt({ status: "sleeping" }), "may");
  assert.equal(stateAt({ status: "active" }), "may");
  for (const why of ["outside-horizon", "uncertain-schedule"]) {
    const unsure = { status: "active", statusUncertainty: why };
    assert.equal(stateAt(unsure), "may");
    assert.equal(stateAt({ ...unsure, hours: ["18:00-19:00"] }), "may");
  }
  const possible = activation("11:00-13:00", { uncertain: true });
  assert.equal(
    stateAt({ status: "active-notam", activations: [possible] }),
    "may",
  );
  const damaged = activation("11:00-13:00", { start: "soon" });
  assert.equal(
    stateAt({ status: "active-notam", activations: [damaged] }),
    "may",
  );
});

test("what comes after the time asked for isn't taken for not active", () => {
  const night = { from: ASKED.to - 1000, to: ASKED.to };
  assert.equal(stateAt(active("13:00-16:00"), night), "may");
  assert.equal(stateAt({ status: "not-active" }, night), "may");
  assert.equal(stateAt({ status: "always-active" }, night), "on");
  const before = { from: ASKED.from - 2, to: ASKED.from - 1 };
  assert.equal(stateAt({ status: "not-active" }, before), "may");
});

test("a NOTAM that has an area not active counts where it is for all the time", () => {
  const rest = (hours, more) =>
    activation(hours, { role: "deactivation", source: "notam", ...more });
  const off = (status, ...activations) => stateAt({ status, activations });
  assert.equal(off("deactivated"), "off");
  assert.equal(off("deactivated", rest("10:00-14:00")), "off");
  assert.equal(off("deactivated", rest("11:30-14:00")), "may");
  assert.equal(
    off("deactivated", rest("10:00-14:00", { uncertain: true })),
    "may",
  );
  // By day one of the nights says nothing, and without a time one is as long.
  assert.equal(
    off("deactivated", rest("00:00-23:59", { nightOnly: true })),
    "may",
  );
  const untold = { status: "deactivated", activations: [rest("10:00-14:00")] };
  assert.equal(stateAt(untold, null), "may");
  // One of a part of its height is none of the rest of it.
  const upper = { lowerLimit: level(60), upperLimit: level(100) };
  assert.equal(
    off("active-aup", activation("09:00-16:00"), rest("09:00-20:00", upper)),
    "on",
  );
  const whole = { upperLimit: level(100) };
  assert.equal(off("deactivated", rest("09:00-20:00", whole)), "off");
  const on = activation("09:00-16:00");
  assert.equal(off("active-aup", on, rest("10:00-14:00")), "off");
  assert.equal(off("active-aup", on, rest("12:00-12:10")), "on");
});

test("the hours told are those of the day", () => {
  const hours = (...all) =>
    hoursOf(
      all.map((one) => {
        const [from, until] = one.split(" to ").map((day) => Date.parse(day));
        return { from, until, isNight: false, isUnsure: false };
      }),
      NOON,
    );
  const day = (time, date = TODAY) => `${date}T${time}:00Z`;
  assert.equal(hours(), "");
  assert.equal(hours(`${day("13:00")} to ${day("16:00")}`), "13:00 to 16:00Z");
  // Those that go over into each other are one, in whatever order they come.
  assert.equal(
    hours(
      `${day("15:00")} to ${day("17:00")}`,
      `${day("08:00")} to ${day("09:00")}`,
      `${day("13:00")} to ${day("15:00")}`,
    ),
    "08:00 to 09:00Z, 13:00 to 17:00Z",
  );
  const [before, after] = ["2026-06-18", "2026-06-23"];
  assert.equal(
    hours(`${day("13:00", before)} to ${day("16:00", after)}`),
    "all day",
  );
  assert.equal(
    hours(`${day("13:00", before)} to ${day("16:00")}`),
    "until 16:00Z",
  );
  assert.equal(
    hours(`${day("13:00")} to ${day("16:00", after)}`),
    "from 13:00Z",
  );
  assert.equal(hours(`${day("13:00", before)} to ${day("16:00", before)}`), "");
  assert.equal(
    hours(
      ...["01", "04", "07", "10"].map(
        (hour) => `${day(`${hour}:00`)} to ${day(`${hour}:30`)}`,
      ),
    ),
    "01:00 to 01:30Z, 04:00 to 04:30Z, 07:00 to 07:30Z and later",
  );
});

test("an area that isn't read is said to be missing", () => {
  const { all, isWhole } = read(
    restricted("EDR1", 1, AREA),
    restricted("EDR2", 1, {}),
    restricted("EDC1", 4, AREA),
  );
  assert.deepEqual([all.map(({ code }) => code), isWhole], [["EDR1"], false]);
  const twice = { records: [restricted("EDR1", 1, AREA)], isWhole: true };
  assert.equal(areasIn([twice, twice], ASKED).all.length, 1);
  assert.equal(
    areasIn([twice, { records: [], isWhole: false }], ASKED).isWhole,
    false,
  );
});

/** Where the way goes through the parts of areas, in them or not. */
const passing = (parts, more = {}) =>
  parts.map((_, area) => ({
    ...{ area, nm: [20, 30], min: [10, 15], low: [0, 0], high: [8000, 8000] },
    in: [[20, 30]],
    ...more,
  }));

/** One area on the way of a flight from 12:00Z on. */
const wayOf = (more, where = {}) => {
  const parts = partsOf([areaWith(more)]);
  return areasOnWay(parts, passing(parts, where), at("12:00"))[0];
};

test("what is told of an area on the way", () => {
  const told = (more, where) => {
    const { words, told: short, isLook, isIn } = wayOf(more, where);
    return [words, short, isLook, isIn];
  };
  const hours = "active 12:00 to 16:00Z";
  assert.deepEqual(told(active("12:00-16:00")), [hours, hours, true, true]);
  assert.deepEqual(told(active("18:00-20:00")), [
    ...["active 18:00 to 20:00Z, not as you pass", "not active then"],
    ...[false, true],
  ]);
  assert.deepEqual(told({ status: "not-active" }), [
    ...["not active", "not active then", false, true],
  ]);
  const always = { status: "always-active" };
  assert.equal(told(always)[0], "always active");
  // Above or below the flight it is active all the same.
  assert.deepEqual(told(active("12:00-16:00"), { in: [] }), [
    ...[hours, hours, false, false],
  ]);
  // Nobody can tell, so no hours are told that it may not keep to.
  const unsure = { status: "active", statusUncertainty: "uncertain-schedule" };
  const some = { ...unsure, hours: ["18:00-20:00"] };
  assert.equal(told(some)[0], "may be active");
  const possible = activation("11:00-13:00", { uncertain: true });
  assert.equal(
    told({ status: "active-notam", activations: [possible] })[0],
    "may be active 11:00 to 13:00Z",
  );
  const night = activation("01:00-23:00", { nightOnly: true });
  assert.equal(
    told({ status: "active", activations: [night] })[0],
    "active 01:00 to 23:00Z at night",
  );
  // One that is sure among what isn't, and a flight whose minutes nobody knows.
  const held = { ...unsure, hours: ["12:00-16:00"] };
  assert.equal(told(held)[0], hours);
  const tomorrow = at("12:00") + 24 * 3600_000;
  const parts = partsOf([
    areaWith({
      status: "active-aup",
      activations: [
        {
          ...activation("12:00-16:00"),
          start: "2026-06-21T09:00:00Z",
          end: "2026-06-21T11:00:00Z",
        },
      ],
    }),
  ]);
  assert.equal(
    areasOnWay(parts, passing(parts, { min: null }), tomorrow)[0].words,
    "active Sun\u00a009:00Z to Sun\u00a011:00Z",
  );
  const rest = activation("09:00-20:00", { role: "deactivation" });
  const back = { status: "deactivated", activations: [rest] };
  assert.equal(
    told({ ...back, activations: [activation("12:00-16:00"), rest] })[0],
    "not active",
  );
});

test("an area that is active at a part of its height counts only there", () => {
  const upper = activation("12:00-16:00", {
    lowerLimit: level(60),
    upperLimit: level(80),
  });
  const area = areaWith({ status: "active-aup", activations: [upper] });
  const parts = partsOf([area]);
  assert.deepEqual(
    parts.map(({ outline: { low, high } }) => [low?.ft, high?.ft]),
    [
      [undefined, 8000],
      [6000, 8000],
    ],
  );
  const [whole, part] = passing(parts);
  const tell = (...spaces) => areasOnWay(parts, spaces, at("12:00"))[0];
  const below = tell(whole, { ...part, in: [], low: [6000, 6000] });
  assert.deepEqual(
    [below.isLook, below.isIn, below.words, below.told],
    [
      ...[false, true],
      "active 12:00 to 16:00Z, FL60 to FL80, not at your altitude",
      "not active there",
    ],
  );
  const within = tell(whole, part);
  assert.deepEqual(
    [within.isLook, within.words],
    [true, "active 12:00 to 16:00Z, FL60 to FL80"],
  );
});

test("those in the way come first, and none far above the flight", () => {
  const on = (name, more) => ({ ...wayOf(active("12:00-16:00"), more), name });
  const areas = [
    on("beside", { in: [], low: [5400, 5400] }),
    { ...wayOf(active("18:00-20:00")), name: "later" },
    on("high", { in: [], low: [5500, 5500] }),
    on("now"),
  ];
  assert.deepEqual(
    areasToTell(areas, [2500, 4500]).map(({ name }) => name),
    ["now", "later", "beside"],
  );
});

// ---- In the drawing

const space = (kind, more = {}) => ({
  ...{ kind, name: "99", floor: "GND", ceiling: "FL 80", nm: [20.1, 30.2] },
  ...{
    low: [0, 0],
    high: [8000, 8000],
    in: [[20.1, 30.2]],
    asks: kind === "R",
  },
  ...more,
});
const spacesOf = (...spaces) => ({
  ...{ files: [], known: true, gaps: [], spaces, worst: "R" },
});

test("an area that isn't active stands back, and one that is stands out", () => {
  const drawn = (spaces, areas, isIFR = false) => {
    const { spaces: all, worst } = withActivity(spaces, areas, isIFR);
    return [worst, ...all.map(({ kind, asks, told }) => [kind, asks, told])];
  };
  const [on, off] = [active("12:00-16:00"), active("18:00-20:00")].map((one) =>
    wayOf(one),
  );
  const hours = "active 12:00 to 16:00Z";
  assert.deepEqual(drawn(spacesOf(space("R")), [on]), [
    "R",
    ["R", true, hours],
  ]);
  assert.deepEqual(drawn(spacesOf(space("R")), [off]), [
    ...[null, ["R", false, "not active then"]],
  ]);
  // Where both are of the same outline the active one counts.
  assert.equal(drawn(spacesOf(space("R")), [off, on])[0], "R");
  assert.deepEqual(drawn(spacesOf(space("Q")), [on]), [
    "Q",
    ["Q", true, hours],
  ]);
  assert.deepEqual(drawn(spacesOf(space("Q")), [on], true)[1], [
    ...["Q", false, hours],
  ]);
  // A prohibited one is left as it is, and so is what isn't the same.
  assert.equal(drawn(spacesOf(space("P", { asks: true })), [off])[0], "P");
  for (const other of [
    space("R", { nm: [20, 31] }),
    space("R", { high: [9500, 9500] }),
    space("D", { asks: true }),
  ]) {
    assert.deepEqual(drawn(spacesOf(other), [off])[1], [
      ...[other.kind, true, undefined],
    ]);
  }
});

test("an area the way comes back to is told by each time it is there", () => {
  const parts = partsOf([areaWith(active("12:00-13:00"))]);
  const [first] = passing(parts);
  const later = { ...first, nm: [60, 70], in: [[60, 70]], min: [300, 305] };
  const [area] = areasOnWay(parts, [first, later], at("12:00"));
  assert.equal(area.isLook, true);
  const drawn = withActivity(
    spacesOf(space("R"), space("R", { nm: later.nm, in: later.in })),
    [area],
    false,
  );
  assert.deepEqual(
    drawn.spaces.map(({ asks, told }) => [asks, told]),
    [
      [true, "active 12:00 to 13:00Z"],
      [false, "not active then"],
    ],
  );
});

test("a limit that the two have a little apart doesn't hide an active area", () => {
  // openAIP has the flight in it, and EasyVFR just below.
  const on = wayOf(active("12:00-16:00"), { low: [50, 50], in: [] });
  const [one] = withActivity(spacesOf(space("R")), [on], false).spaces;
  assert.deepEqual([one.asks, one.isOff], [true, false]);
});

test("an area that is active higher than it is published stands out there", () => {
  const more = activation("12:00-16:00", { upperLimit: level(100) });
  const parts = partsOf([
    areaWith({ status: "active-notam", activations: [more] }),
  ]);
  const [own, high] = passing(parts);
  const [area] = areasOnWay(
    parts,
    [
      { ...own, in: [] },
      { ...high, high: [10_000, 10_000] },
    ],
    at("12:00"),
  );
  const below = space("R", { in: [], asks: false });
  const { spaces, worst } = withActivity(spacesOf(below), [area], false);
  assert.deepEqual(
    spaces.map(({ asks, high: [ft] }) => [asks, ft]),
    [
      [false, 8000],
      [true, 10_000],
    ],
  );
  assert.equal(worst, "R");
});

test("an active area that openAIP doesn't have is added, but not twice", () => {
  const on = wayOf(active("12:00-16:00"));
  const kinds = (spaces) =>
    withActivity(spaces, [on], false).spaces.map(({ kind, asks }) => [
      ...[kind, asks],
    ]);
  assert.deepEqual(kinds(spacesOf()), [["R", true]]);
  // The same, whose outline is a little another one.
  assert.deepEqual(kinds(spacesOf(space("R", { nm: [19, 30] }))), [
    ["R", true],
  ]);
  const off = wayOf(active("18:00-20:00"));
  assert.deepEqual(withActivity(spacesOf(), [off], false).spaces, []);
  const as = spacesOf(space("R"));
  assert.equal(withActivity(as, [], false), as);
});
