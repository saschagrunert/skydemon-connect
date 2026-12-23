// Unit tests of when the EFB app tells to change tanks, by what is in
// them: see load.js and efb-helpers.js.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { plain } = require("./load.js");
const { app } = require("./efb-helpers.js");

const LEFT = "FUEL TANK LEFT MAIN QUANTITY";
const RIGHT = "FUEL TANK RIGHT MAIN QUANTITY";
const AUX = "FUEL TANK LEFT AUX QUANTITY";
const SELECTOR = "FUEL TANK SELECTOR:1";
const GROUND = "SIM ON GROUND";

// The tank in each wing, of the legacy fuel system.
const LEGACY = {
  LEFT,
  RIGHT,
  vars: {
    "FUEL TANK LEFT MAIN CAPACITY": 20,
    "FUEL TANK RIGHT MAIN CAPACITY": 20,
  },
};
// Of the modular one, the right one before the left, after one between
// them and the engine, which stays full.
const MODULAR = {
  LEFT: "FUELSYSTEM TANK QUANTITY:3",
  RIGHT: "FUELSYSTEM TANK QUANTITY:2",
  vars: {
    "NEW FUEL SYSTEM": 1,
    "FUELSYSTEM TANK CAPACITY:1": 1,
    "FUELSYSTEM TANK CAPACITY:2": 25,
    "FUELSYSTEM TANK CAPACITY:3": 25,
    "FUELSYSTEM TANK QUANTITY:1": 1,
  },
};

/**
 * An aircraft in the air with 20 gal in each of tanks, LEGACY or MODULAR,
 * and the SimVars more, which burns 9 gal/h unless tracker says otherwise:
 * notes are its notifications, logged() what the log was told since.
 */
function aircraft(more, tanks = LEGACY) {
  const values = Object.assign(
    {
      TITLE: "DA40-XLS Ribbon 2",
      "NUMBER OF ENGINES": 1,
      "E:SIMULATION TIME": 1000,
      [GROUND]: 0,
      [SELECTOR]: 2,
      [tanks.LEFT]: 20,
      [tanks.RIGHT]: 20,
      "FUEL LEFT QUANTITY": 20,
      "FUEL RIGHT QUANTITY": 20,
    },
    tanks.vars,
    more,
  );
  const scope = app(values);
  const notes = [];
  const watch = new scope.TankWatch((text, style) => {
    notes.push(style + ": " + text);
  });
  const t = {
    values,
    notes,
    logged: () => plain(scope.takeNotes()),
    tracker: { flowNow: 9, unlimited: false },
    flight: 1,
    unit: "USG",
    /** Puts gallons more into the tank of side, "LEFT" or "RIGHT". */
    fill(side, gallons) {
      values[tanks[side]] += gallons;
      values["FUEL " + side + " QUANTITY"] += gallons;
    },
    /**
     * Burns from the tanks of sides for s seconds, and returns what the
     * page said, each text once in turn.
     */
    fly(s, ...sides) {
      const said = [];
      for (let i = 0; i < s; i++) {
        values["E:SIMULATION TIME"] += 1;
        for (const side of sides) {
          t.fill(side, -t.tracker.flowNow / 3600 / sides.length);
        }
        const text = watch.look(t.tracker, t.flight, t.unit, 6);
        if (text !== said[said.length - 1]) {
          said.push(text);
        }
      }
      return said;
    },
  };
  return t;
}

for (const [name, tanks] of Object.entries({ LEGACY, MODULAR })) {
  test(
    "Change tanks: told once the one in use has half an hour's fuel less, until the other falls, then for that one: " +
      name,
    () => {
      const t = aircraft({}, tanks);
      assert.deepEqual(t.fly(1790, "LEFT"), [""]);
      const told = t.fly(30, "LEFT");
      assert.equal(told[1], "Change tanks: left 15.5, right 20.0 gal");
      assert.deepEqual(t.notes, ["warning: " + told[1]]);
      // It goes on by what is in them, and tells no more.
      t.unit = "L";
      assert.equal(
        t.fly(580, "LEFT").pop(),
        "Change tanks: left 53.0, right 75.7 L",
      );
      // Gone a few seconds after the change. The other has half an hour's
      // fuel less after 40 minutes to even and 30 more.
      t.fly(10, "RIGHT");
      assert.deepEqual(t.fly(4100, "RIGHT"), [""]);
      assert.equal(t.notes.length, 1);
      t.unit = "USG";
      const next = t.fly(200, "RIGHT");
      assert.equal(next[1], "Change tanks: left 14.0, right 9.5 gal");
      assert.equal(t.notes.length, 2);
    },
  );
}

// Flights with 6 gal less on the left, whose tank falls, and nothing told:
// what differs, the SimVars, and what each second does besides.
for (const [what, more, each = () => {}] of [
  ["on the ground", { [GROUND]: 1 }],
  ["MSFS's unlimited fuel", {}, (t) => (t.tracker.unlimited = true)],
  ["no fuel flow known", {}, (t) => (t.tracker.flowNow = 0)],
  ["two engines", { "NUMBER OF ENGINES": 2 }],
  ["a DA40 NG", { TITLE: "DA40-NG White" }],
  ["MSFS's own DA40 TDI", { TITLE: "DA40 TDI Asobo" }],
  ["tanks of two sizes", { "FUEL TANK RIGHT MAIN CAPACITY": 24 }],
  ["one tank alone", { "FUEL TANK RIGHT MAIN CAPACITY": 0 }],
  ["three alike", { "FUEL TANK CENTER CAPACITY": 20 }],
  ["both in use", {}, (t) => t.fill("RIGHT", -0.0025)],
  [
    "both in use, unevenly, with the throttle back",
    {},
    (t) => {
      t.tracker.flowNow = 2;
      t.fill("LEFT", 0.00015);
      t.fill("RIGHT", -0.00015);
    },
  ],
  ["both in use, one side told", {}, (t) => (t.values[RIGHT] -= 0.001)],
  ["no side told", { "FUEL LEFT QUANTITY": NaN }],
  ["both sides told", {}, (t) => (t.values["FUEL RIGHT QUANTITY"] -= 0.0025)],
  [
    "all fuel told on one side",
    {},
    (t) => {
      t.values["FUEL LEFT QUANTITY"] = 0;
      t.values["FUEL RIGHT QUANTITY"] = t.values[LEFT] + t.values[RIGHT];
    },
  ],
  [
    "an auxiliary tank in use too",
    { "FUEL TANK LEFT AUX CAPACITY": 10, [AUX]: 10 },
    (t) => (t.values[AUX] -= 0.001),
  ],
  ["fuel pumped into the other", {}, (t) => t.fill("RIGHT", 0.001)],
  ["a leak", {}, (t) => t.fill("LEFT", -0.004)],
  ["most fuel from elsewhere", {}, (t) => t.fill("LEFT", 0.0015)],
]) {
  test("Change tanks: nothing with " + what, () => {
    const t = aircraft(Object.assign({ [LEFT]: 14 }, more));
    for (let s = 0; s < 300; s++) {
      each(t);
      assert.deepEqual(t.fly(1, "LEFT"), [""]);
    }
  });
}

test("Change tanks: an auxiliary tank that keeps its fuel doesn't matter", () => {
  const aux = { "FUEL TANK LEFT AUX CAPACITY": 10, [AUX]: 10 };
  const t = aircraft(Object.assign({ [LEFT]: 14 }, aux));
  assert.match(t.fly(70, "LEFT").pop(), /^Change tanks: left 13\.8/);
});

test("Change tanks: by the average burn, not the one with the throttle back on the way down, nor by more power since, nor with the time without a flow", () => {
  // 3 gal less, where half an hour takes 4.5 in cruise, 1.5 on the way
  // down.
  const t = aircraft();
  t.fly(1200, "LEFT");
  t.tracker.flowNow = 3;
  assert.deepEqual(t.fly(500, "LEFT"), [""]);

  const other = aircraft({ [LEFT]: 17 });
  other.tracker.flowNow = 3;
  other.fly(100, "LEFT");
  other.tracker.flowNow = 14;
  assert.ok(other.fly(300, "LEFT").every((text) => /^Change/.test(text)));

  // E.g. soaring for an hour before.
  const glider = aircraft();
  glider.tracker.flowNow = 0;
  glider.fly(3600);
  glider.tracker.flowNow = 9;
  assert.deepEqual(glider.fly(1790, "LEFT"), [""]);
  assert.match(glider.fly(30, "LEFT").pop(), /^Change/);
});

test("Change tanks: told once over a pause, a glide and a touch and go, anew after fuel was added, not after a change on the ground, and in a new flight", () => {
  const t = aircraft();
  const ground = (s, ...sides) => {
    t.values[GROUND] = 1;
    assert.deepEqual(t.fly(s, ...sides), [""]);
    t.values[GROUND] = 0;
  };
  t.fly(1900, "LEFT");
  // Paused, the sim's time stands.
  t.values["E:SIMULATION TIME"] -= 1;
  assert.match(t.fly(1).pop(), /^Change/);
  t.tracker.flowNow = 0.2;
  assert.match(t.fly(200, "LEFT").pop(), /^Change/);
  t.tracker.flowNow = 9;
  ground(120, "LEFT");
  assert.match(t.fly(70, "LEFT").pop(), /^Change/);
  assert.equal(t.notes.length, 1);

  t.fill("LEFT", 4.5);
  ground(1);
  assert.deepEqual(t.fly(1200, "LEFT"), [""]);
  assert.match(t.fly(600, "LEFT").pop(), /^Change/);
  assert.equal(t.notes.length, 2);

  ground(1);
  assert.deepEqual(t.fly(300, "RIGHT"), [""]);

  // No minute goes on over the ground.
  assert.doesNotMatch(t.logged().join(), /none in use/);
  t.flight = 2;
  t.fill("LEFT", -2);
  assert.deepEqual(t.fly(50, "LEFT"), [""]);
  assert.match(t.fly(20, "LEFT").pop(), /^Change/);
  assert.equal(t.notes.length, 3);
  assert.equal(t.logged().length, 1);
});

test("Change tanks: told for the other tank too, after a stop for fuel for the one told of", () => {
  const t = aircraft();
  t.fill("LEFT", -5);
  t.fill("RIGHT", -5);
  t.fly(1900, "LEFT");
  assert.equal(t.notes.length, 1);
  t.values[GROUND] = 1;
  t.fill("LEFT", 9);
  t.fly(1);
  t.values[GROUND] = 0;
  const text = t.fly(300, "RIGHT").pop();
  assert.match(text, /^Change tanks: left 19\.\d, right 14\.\d gal$/);
  assert.equal(t.notes.length, 2);
});

test("the log tells what the tanks do, once a flight for each position of the fuel selector", () => {
  const t = aircraft();
  t.fly(600, "LEFT");
  assert.deepEqual(t.logged(), [
    "fuel: in 60 s: FUEL LEFT 19.84 (-0.15), FUEL RIGHT 20.00 (0.00), " +
      "FUEL TANK LEFT MAIN of 20.0 19.84 (-0.15), " +
      "FUEL TANK RIGHT MAIN of 20.0 20.00 (0.00); " +
      "burnt 0.15 gal, selector 2: left in use",
  ]);
  // Also one that this aircraft doesn't follow, and none twice.
  for (const [selector, side, want] of [
    [3, "RIGHT", /, selector 3: right in use$/],
    [1, "RIGHT", /, selector 1: right in use$/],
    [2, "LEFT", /^$/],
  ]) {
    t.values[SELECTOR] = selector;
    t.fly(600, side);
    assert.match(t.logged().join(), want);
  }

  const both = aircraft();
  both.fly(300, "LEFT", "RIGHT");
  assert.match(
    both.logged().join(),
    /^[^:]*: in[^:]*: [^:]*: none in use alone$/,
  );
  const twin = aircraft({ "NUMBER OF ENGINES": 2 });
  twin.fly(300, "LEFT");
  assert.match(twin.logged().join(), /: no two main tanks to change$/);
});
