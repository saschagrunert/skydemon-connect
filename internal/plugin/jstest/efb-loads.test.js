// Unit tests of the EFB app's fuel and payload: SkyDemon's loads into the
// sim's tanks and on its stations, Load, loading them again as the route
// changes, and the checks of the aircraft and taxiing out. See load.js
// and efb-helpers.js.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  simVar,
  plain,
  recorded,
  quietConsole,
  sdcAlert,
  settle,
} = require("./load.js");
const {
  app,
  beforeTakeoff,
  C172,
  sender,
  LBS,
  talking,
  ROUTE,
  routeSender,
  poll,
  pollGone,
  UNREADABLE,
} = require("./efb-helpers.js");
const {
  NAV_ROUTE,
  cockpitSender,
  stable,
  summedTanks,
} = require("./efb-cockpit-helpers.js");

test("kindOf: the kind of seat or hold of a name", () => {
  const { kindOf } = app();
  for (const [name, kind] of [
    ["Pilot", "pilot"],
    ["TT:MENU.PAYLOAD.PILOT", "pilot"],
    ["Co-Pilot", "front"],
    ["TT:MENU.PAYLOAD.COPILOT", "front"],
    ["Front Passenger", "front"],
    ["TT:MENU.PAYLOAD.FRONT_PASSENGER", "front"],
    ["Front row", "front"],
    ["Front seat left", "front"],
    // The first row is the front one, its left seat the pilot's, unless
    // the names have those apart.
    ["Row 1", "front"],
    ["Row 1 seats", "front"],
    ["1st row", "front"],
    ["Row 1 Left", "pilot"],
    ["TT:MENU.PAYLOAD.ROW_1_LEFT", "pilot"],
    ["Row 1 Right", "front"],
    ["Row 10", "rear"],
    ["Rear seat right", "rear-right"],
    ["TT:MENU.PAYLOAD.REAR_PASSENGER_LEFT", "rear-left"],
    ["Rear Passengers", "rear"],
    ["Back Seat", "rear"],
    ["Row 2", "rear"],
    ["Passenger 3", "passenger"],
    ["Seat 1", "passenger"],
    ["Baggage", "baggage"],
    ["TT:MENU.PAYLOAD.BAGGAGE_1", "baggage"],
    ["Main Fuel Tank", null],
    ["Avionics", null],
    // Words, not parts of others.
    ["Autopilot computer", null],
    ["Aircraft documents", null],
    ["Throw cushion", null],
    ["Cargo hook", null],
    ["Rescue hoist", null],
    // The pilot's also on the right, as in a helicopter.
    ["Pilot (Right Front)", "pilot"],
    ["Pilots", "pilot"],
    ["Bags", "baggage"],
    // A number right after the word.
    ["Seat1", "passenger"],
    ["Pax2", "passenger"],
    ["Baggage1", "baggage"],
    ["Row2 Left", "rear-left"],
    ["Jumpseat", "passenger"],
  ]) {
    assert.equal(kindOf(name), kind, name);
  }
  // Behind the pilot and front seats, as in SkyDemon's DA40 or a Caravan's
  // cabin, the first row is a rear one.
  for (const [name, kind] of [
    ["Row 1 Left", "rear-left"],
    ["TT:MENU.PAYLOAD.ROW_1_RIGHT", "rear-right"],
    ["Row 1", "rear"],
    ["1st row", "rear"],
    ["Front row", "front"],
    ["Pilot", "pilot"],
  ]) {
    assert.equal(kindOf(name, true), kind, name + ", behind");
  }
});

test("rowOf: a row of seats planned as one", () => {
  const { rowOf } = app();
  for (const [name, row] of [
    ["Pilot & passenger", "front"],
    ["Pilot and co-pilot", "front"],
    ["Front seats", "front"],
    ["Front row", "front"],
    ["Row 1", "front"],
    ["Row 1 seats", "front"],
    ["1st row", "front"],
    ["Rear seats", "rear"],
    ["Row 2", "rear"],
    ["Row 2 seats", "rear"],
    ["2nd row", "rear"],
    ["Bench", "rear"],
    ["Pilot", null],
    ["Row 1 Left", null],
    ["Baggage", null],
    // Two seats, by kind or by number.
    ["Front seat", "front"],
    ["Front occupants", "front"],
    ["Pilots", "front"],
    ["Crew", "front"],
    ["Pilot & Instructor", "front"],
    ["Seats 1 & 2", "front"],
    ["Seats 3 and 4", "rear"],
    ["Row 2 passengers", "rear"],
    ["Seat 3", null],
    ["Cargo hook", null],
  ]) {
    assert.equal(rowOf(name), row, name);
  }
  assert.equal(rowOf("Row 1", true), "rear");
  assert.equal(rowOf("Front seats", true), "front");
});

test("loadPlan: fuel by the tanks' capacity, payload by kind", () => {
  const { loadPlan } = app(Object.assign({}, C172));
  const plan = plain(
    loadPlan({
      fuelUnit: "L",
      loads: [
        { name: "Fuel", fuel: true, amount: 20 * 3.785411784 },
        { name: "Pilot & passenger", fuel: false, amount: 160 },
        { name: "Baggage", fuel: false, amount: 10 },
        { name: "Dog", fuel: false, amount: 5 },
      ],
    }),
  );
  assert.ok(Math.abs(plan.fuel.gallons - 20) < 1e-9);
  assert.deepEqual(
    plan.fuel.tanks.map((t) => [t.simvar, Math.round(t.gallons * 10) / 10]),
    [
      ["FUEL TANK LEFT MAIN QUANTITY", 10],
      ["FUEL TANK RIGHT MAIN QUANTITY", 10],
    ],
  );
  assert.deepEqual(
    plan.stations.map((s) => [s.index, s.kg]),
    [
      [1, 80],
      [2, 80],
      [4, 10],
    ],
  );
  assert.deepEqual(plan.unplaced, ["Dog"]);
});

test("loadPlan: the sim's stations, at most 50, none it can't count", () => {
  for (const [count, want] of [
    [4, 4],
    [2.6, 3],
    [1000, 50],
    [-1, 0],
    [NaN, 0],
    [null, 0],
  ]) {
    let read = 0;
    const sim = simVar(
      Object.assign({}, C172, { "PAYLOAD STATION COUNT": count }),
    );
    const { loadPlan } = app(
      {},
      {
        SimVar: {
          GetSimVarValue: (name, unit) => {
            if (name.startsWith("PAYLOAD STATION NAME:")) {
              read++;
            }
            return sim.GetSimVarValue(name, unit);
          },
        },
      },
    );
    loadPlan({ loads: [{ name: "Pilot", fuel: false, amount: 80 }] });
    assert.equal(read, want, String(count));
  }
});

test("loadPlan: a front seat beside a pilot planned apart stays in front", () => {
  const { loadPlan } = app({
    "PAYLOAD STATION COUNT": 4,
    "PAYLOAD STATION NAME:1": "Pilot",
    "PAYLOAD STATION NAME:2": "Front Passenger",
    "PAYLOAD STATION NAME:3": "Passenger 3",
    "PAYLOAD STATION NAME:4": "Passenger 4",
  });
  const plan = plain(
    loadPlan({
      fuelUnit: "L",
      loads: [
        { name: "Pilot", fuel: false, amount: 80 },
        { name: "Front seat", fuel: false, amount: 70 },
      ],
    }),
  );
  assert.deepEqual(
    plan.stations.map((s) => [s.index, s.kg]),
    [
      [1, 80],
      [2, 70],
    ],
  );
});

test("loadPlan: fuel in kg by the aircraft's fuel weight", () => {
  const { loadPlan } = app(Object.assign({}, C172));
  const plan = loadPlan({
    fuelUnit: "kg",
    loads: [{ name: "Fuel", fuel: true, amount: 60 }],
  });
  assert.ok(Math.abs(plan.fuel.gallons - (60 * 2.20462262) / 6) < 1e-9);
  assert.equal(plan.fuel.unit, "kg");
});

test("loadedText: the fuel in the route's unit, with gallons", () => {
  const values = Object.assign({}, C172);
  const { loadPlan, loadedText } = app(values);
  const plan = loadPlan({
    fuelUnit: "L",
    loads: [{ name: "Fuel", fuel: true, amount: 75.7 }],
  });
  for (const t of plan.fuel.tanks) {
    values[t.simvar] = t.gallons;
  }
  const loaded = loadedText(plan);
  assert.equal(loaded.ok, true);
  assert.match(loaded.text, /: fuel 75\.7 L \(20\.0 gal\)$/);
});

const GAL = 3.785411784;

// A Bonanza's tanks, legacy fuel system: mains and tips, and its stations.
const BONANZA = {
  "FUEL TANK LEFT MAIN CAPACITY": 40,
  "FUEL TANK RIGHT MAIN CAPACITY": 40,
  "FUEL TANK LEFT TIP CAPACITY": 15,
  "FUEL TANK RIGHT TIP CAPACITY": 15,
  "FUEL WEIGHT PER GALLON": 6,
  "PAYLOAD STATION COUNT": 3,
  "PAYLOAD STATION NAME:1": "Pilot",
  "PAYLOAD STATION NAME:2": "Copilot",
  "PAYLOAD STATION NAME:3": "Baggage",
};

test("tankKinds: the kinds and side of tank of a name", () => {
  const { tankKinds } = app();
  for (const [name, kinds, side] of [
    ["Main Tanks", ["main"], null],
    ["Main Fuel Tank", ["main"], null],
    ["Left main tank", ["main"], "left"],
    ["R Main", ["main"], "right"],
    ["RH Aux", ["aux"], "right"],
    ["Auxiliary Fuel Tank", ["aux"], null],
    ["Tip Tanks", ["tip"], null],
    ["Wingtip", ["tip"], null],
    ["Centre", ["center"], null],
    ["Center2 tank", ["center"], null],
    ["Drop tank", ["external"], null],
    ["External1 tank", ["external"], null],
    ["Mains & Tips", ["main", "tip"], null],
    ["Left/Right Tips", ["tip"], null],
    ["Left Tank", [], "left"],
    // Words, not parts of others.
    ["Remaining fuel", [], null],
    ["Rear tank", [], null],
    ["Fuel", [], null],
    ["Tank 3", [], null],
  ]) {
    assert.deepEqual(plain(tankKinds(name)), { kinds, side }, name);
  }
});

test("tankKinds: the kinds of tank of more names", () => {
  const { tankKinds } = app();
  for (const [name, kinds] of [
    ["Right Main", ["main"]],
    ["Main1", ["main"]],
    ["L_Main", ["main"]],
    ["Mains", ["main"]],
    ["Aux", ["aux"]],
    ["Left Aux Tank", ["aux"]],
    ["Center", ["center"]],
    ["Centre tank", ["center"]],
    ["CTR", ["center"]],
    ["Wing tips", ["tip"]],
    ["Left tip tank", ["tip"]],
    ["External tank", ["external"]],
    ["Ext 1", ["external"]],
    ["Kraftstoff", []],
    ["Main and aux", ["main", "aux"]],
    ["Maintenance", []],
    ["Domain", []],
    ["Auxiliary", ["aux"]],
    ["Tipsy", []],
    ["Extra tank", []],
    ["Centres", ["center"]],
  ]) {
    assert.deepEqual(Array.from(tankKinds(name).kinds), kinds, name);
  }
});

/**
 * The fuel of loadPlan of values' aircraft, with the fuel loads given as
 * [name, gallons], in litres, and its tanks as [tank, gallons] to a
 * tenth: "LEFT MAIN" of FUEL TANK LEFT MAIN QUANTITY.
 */
function fuelBy(values, fuel) {
  const { loadPlan } = app(Object.assign({}, values));
  const plan = plain(
    loadPlan({
      fuelUnit: "L",
      loads: fuel.map(([name, gal]) => ({
        name,
        fuel: true,
        amount: gal * GAL,
      })),
    }),
  );
  return Object.assign(plan.fuel, {
    tanks: plan.fuel.tanks.map((t) => [
      t.simvar.replace(/^FUEL TANK | QUANTITY$/g, ""),
      Math.round(t.gallons * 10) / 10,
    ]),
  });
}

test("loadPlan: each of SkyDemon's tanks into the sim's of its name, by their capacity", () => {
  const values = Object.assign({}, BONANZA);
  const { loadPlan, loadsHtml, loadedText, aircraftCheck } = app(values);
  // As SkyDemon saves it: each tank's fuel in litres, among the seats in
  // the profile's order; its PlannedFuel, the first tank's only, isn't
  // taken.
  const route = {
    fuelUnit: "L",
    levelFt: 3000,
    points: [],
    profile: { fuelCapacity: 110 * GAL, fuelUnusable: 6 * GAL },
    loads: [
      { name: "Main Tanks", fuel: true, amount: 264.98 },
      { name: "Pilot", fuel: false, amount: 80 },
      { name: "Copilot", fuel: false, amount: 70 },
      { name: "Tip Tanks", fuel: true, amount: 68.14 },
      { name: "Baggage", fuel: false, amount: 10 },
    ],
  };
  const plan = loadPlan(route);
  assert.ok(Math.abs(plan.fuel.gallons - 88) < 0.01);
  assert.deepEqual(
    plain(plan.fuel.tanks).map((t) => Math.round(t.gallons * 10) / 10),
    [35, 35, 9, 9],
  );
  assert.deepEqual(
    plain(plan.fuel.byName).map((l) => [l.name, l.amount, l.tanks, l.over]),
    [
      [
        "Main Tanks",
        264.98,
        ["FUEL TANK LEFT MAIN QUANTITY", "FUEL TANK RIGHT MAIN QUANTITY"],
        0,
      ],
      [
        "Tip Tanks",
        68.14,
        ["FUEL TANK LEFT TIP QUANTITY", "FUEL TANK RIGHT TIP QUANTITY"],
        0,
      ],
    ],
  );
  assert.deepEqual(plain(plan.fuel.unmatched), []);
  assert.deepEqual(
    plain(plan.stations).map((s) => [s.index, s.kg]),
    [
      [1, 80],
      [2, 70],
      [3, 10],
    ],
  );

  const html = loadsHtml({ route, plan });
  for (const text of [
    "<td>Fuel</td><td>333.1 L (88.0 gal)</td>",
    "into 4 of 4 tanks</td>",
    "<td>Main Tanks</td><td>265.0 L</td>" +
      '<td class="sdc-dim">→ Left main tank, Right main tank</td>',
    "<td>Tip Tanks</td><td>68.1 L</td>" +
      '<td class="sdc-dim">→ Left tip tank, Right tip tank</td>',
    '<td>Pilot</td><td>80 kg</td><td class="sdc-dim">→ Pilot</td>',
  ]) {
    assert.ok(html.includes(text), text + " in " + html);
  }
  assert.doesNotMatch(html, /by total|more than they hold/);

  // Loaded and read back as all fuel, its capacity SkyDemon's.
  for (const t of plan.fuel.tanks) {
    values[t.simvar] = t.gallons;
  }
  for (const s of plan.stations) {
    values["PAYLOAD STATION WEIGHT:" + s.index] = s.kg * 2.20462262;
  }
  values["E:ZULU TIME"] = 3600;
  const loaded = loadedText(plan);
  assert.equal(loaded.ok, true, loaded.text);
  assert.match(loaded.text, /: fuel 333\.1 L \(88\.0 gal\);/);
  assert.deepEqual(plain(aircraftCheck(route)), []);
});

test("loadsHtml: a fuel load's name escaped", () => {
  const { loadPlan, loadsHtml } = app(Object.assign({}, BONANZA));
  const route = {
    fuelUnit: "L",
    levelFt: 3000,
    points: [],
    loads: [
      { name: "Main <i>Tanks</i>", fuel: true, amount: 70 * GAL },
      { name: "Tip Tanks", fuel: true, amount: 18 * GAL },
    ],
  };
  const html = loadsHtml({ route, plan: loadPlan(route) });
  assert.ok(
    html.includes(
      "<td>Main &lt;i&gt;Tanks&lt;/i&gt;</td><td>265.0 L</td>" +
        '<td class="sdc-dim">→ Left main tank, Right main tank</td>',
    ),
    html,
  );
  assert.ok(!html.includes("<i>"), html);
});

test("loadPlan: fuel of capacities rounded to cents of a litre is no more than they hold", () => {
  const { loadPlan, loadsHtml } = app(Object.assign({}, BONANZA));
  // A made profile keeps 40 gal as 151.42 L, 40.0009 gal: full mains
  // spill nothing into the tips, which stay empty.
  let route = {
    fuelUnit: "L",
    levelFt: 3000,
    points: [],
    loads: [
      { name: "Left main tank", fuel: true, amount: 151.42 },
      { name: "Right main tank", fuel: true, amount: 151.42 },
      { name: "Left tip tank", fuel: true, amount: 0 },
      { name: "Right tip tank", fuel: true, amount: 0 },
    ],
  };
  let plan = loadPlan(route);
  assert.deepEqual(
    plain(plan.fuel.tanks).map((t) => t.gallons),
    [40, 40, 0, 0],
  );
  assert.deepEqual(
    plain(plan.fuel.byName).map((l) => [l.over, l.spilled]),
    [
      [0, 0],
      [0, 0],
      [0, 0],
      [0, 0],
    ],
  );
  let html = loadsHtml({ route, plan });
  assert.ok(html.includes("into 2 of 4 tanks</td>"), html);
  assert.doesNotMatch(html, /more than they hold/);

  // All together, a trace into the tips: still the mains only.
  route = {
    fuelUnit: "L",
    levelFt: 3000,
    points: [],
    loads: [{ name: "Fuel", fuel: true, amount: 302.84 }],
  };
  plan = loadPlan(route);
  assert.ok(plan.fuel.tanks[2].gallons > 0);
  html = loadsHtml({ route, plan });
  assert.ok(html.includes("into 2 of 4 tanks</td>"), html);
});

test("loadPlan: one fuel load, or loads of one name, all together as before", () => {
  // All of it into the mains first, then the tips.
  for (const fuel of [
    [["Fuel", 88]],
    [["Main Tanks", 88]],
    [
      ["Fuel", 70],
      ["Fuel", 18],
    ],
  ]) {
    const f = fuelBy(BONANZA, fuel);
    assert.deepEqual(
      f.tanks,
      [
        ["LEFT MAIN", 40],
        ["RIGHT MAIN", 40],
        ["LEFT TIP", 4],
        ["RIGHT TIP", 4],
      ],
      JSON.stringify(fuel),
    );
    assert.equal(f.byName, null);
  }
  // Two of no kind: by total, the name once.
  const { loadPlan, loadsHtml } = app(Object.assign({}, BONANZA));
  const route = {
    fuelUnit: "L",
    levelFt: 3000,
    points: [],
    loads: [
      { name: "Fuel", fuel: true, amount: 70 * GAL },
      { name: "Fuel", fuel: true, amount: 18 * GAL },
    ],
  };
  const plan = loadPlan(route);
  assert.deepEqual(plain(plan.fuel.unmatched), ["Fuel"]);
  assert.equal(plan.fuel.unnamed, false);
  assert.ok(
    loadsHtml({ route, plan }).includes(
      "into 4 of 4 tanks by total: no sim tanks for Fuel</td>",
    ),
  );
});

test("loadPlan: fuel loads by kind and side", () => {
  // A DA40-like aircraft: mains and auxiliaries.
  const da40 = {
    "FUEL TANK LEFT MAIN CAPACITY": 14,
    "FUEL TANK RIGHT MAIN CAPACITY": 14,
    "FUEL TANK LEFT AUX CAPACITY": 6.5,
    "FUEL TANK RIGHT AUX CAPACITY": 6.5,
  };
  assert.deepEqual(
    fuelBy(da40, [
      ["Main Fuel Tank", 20],
      ["Auxiliary Fuel Tank", 10],
    ]).tanks,
    [
      ["LEFT MAIN", 10],
      ["RIGHT MAIN", 10],
      ["LEFT AUX", 5],
      ["RIGHT AUX", 5],
    ],
  );

  // A side's: of its kinds, or all its tanks; a center has none.
  const sides = {
    "FUEL TANK LEFT MAIN CAPACITY": 20,
    "FUEL TANK RIGHT MAIN CAPACITY": 20,
    "FUEL TANK CENTER CAPACITY": 30,
    "FUEL TANK LEFT TIP CAPACITY": 5,
    "FUEL TANK RIGHT TIP CAPACITY": 5,
  };
  assert.deepEqual(
    fuelBy(sides, [
      ["Left Main", 10],
      ["Right main tank", 15],
      ["L Tip", 2],
      ["Left Centre", 12],
    ]).tanks,
    [
      ["LEFT MAIN", 10],
      ["RIGHT MAIN", 15],
      ["CENTER", 12],
      ["LEFT TIP", 2],
      ["RIGHT TIP", 0],
    ],
  );
  // Of both sides, both.
  assert.deepEqual(
    fuelBy(sides, [
      ["Mains", 30],
      ["Left/Right Tips", 4],
    ]).tanks.map((t) => t[1]),
    [15, 15, 0, 2, 2],
  );
  // A group's tanks by their capacity.
  assert.deepEqual(
    fuelBy(sides, [
      ["Mains & Centre", 35],
      ["Tips", 0],
    ]).tanks.map((t) => t[1]),
    [10, 10, 15, 0, 0],
  );

  // The loads of fewer tanks first, whichever SkyDemon has first.
  for (const fuel of [
    [
      ["Mains", 20],
      ["Left Main", 10],
    ],
    [
      ["Left Main", 10],
      ["Mains", 20],
    ],
  ]) {
    assert.deepEqual(
      fuelBy(
        {
          "FUEL TANK LEFT MAIN CAPACITY": 20,
          "FUEL TANK RIGHT MAIN CAPACITY": 20,
        },
        fuel,
      ).tanks.map((t) => t[1]),
      [16.7, 13.3],
      JSON.stringify(fuel),
    );
  }

  // A side's tanks group by group, as by total: the main first.
  for (const [left, right, want] of [
    [30, 30, [30, 30, 0, 0]],
    [50, 42, [40, 40, 10, 2]],
  ]) {
    assert.deepEqual(
      fuelBy(BONANZA, [
        ["Left Tank", left],
        ["Right Tank", right],
      ]).tanks.map((t) => t[1]),
      want,
    );
  }
});

test("loadPlan: fuel more than a load's tanks hold into the others, and said so", () => {
  const { loadPlan, loadsHtml } = app(Object.assign({}, BONANZA));
  const route = {
    fuelUnit: "L",
    levelFt: 3000,
    points: [],
    loads: [
      { name: "Main Tanks", fuel: true, amount: 85 * GAL },
      { name: "Tip Tanks", fuel: true, amount: 10 * GAL },
    ],
  };
  const plan = loadPlan(route);
  // The mains full, 5 gal more into the tips, after the tips' own.
  assert.deepEqual(
    plain(plan.fuel.tanks).map((t) => Math.round(t.gallons * 10) / 10),
    [40, 40, 7.5, 7.5],
  );
  assert.deepEqual(
    plain(plan.fuel.byName).map((l) => Math.round(l.over * 10) / 10),
    [5, 0],
  );
  const html = loadsHtml({ route, plan });
  assert.ok(
    html.includes(
      "→ Left main tank, Right main tank; 18.9 L more than they hold into the other tanks</td>",
    ),
    html,
  );
  assert.doesNotMatch(html, /Right tip tank;/);

  // More than all hold: all full, the rest left, as by total.
  assert.deepEqual(
    fuelBy(BONANZA, [
      ["Main Tanks", 100],
      ["Tip Tanks", 30],
    ]).tanks,
    [
      ["LEFT MAIN", 40],
      ["RIGHT MAIN", 40],
      ["LEFT TIP", 15],
      ["RIGHT TIP", 15],
    ],
  );
});

test("loadPlan: fuel no tank has room for isn't loaded, and said so", () => {
  const mains = {
    "FUEL TANK LEFT MAIN CAPACITY": 20,
    "FUEL TANK RIGHT MAIN CAPACITY": 20,
    "FUEL WEIGHT PER GALLON": 6,
  };
  /**
   * loadPlan's tanks, row texts and what loading says of fuel, of the
   * mains or the aircraft of values.
   */
  const loaded = (fuel, aircraft) => {
    const values = Object.assign({ "E:ZULU TIME": 3600 }, aircraft || mains);
    const { loadPlan, loadsHtml, loadedText } = app(values);
    const route = {
      fuelUnit: "L",
      levelFt: 3000,
      points: [],
      loads: fuel.map(([name, gal]) => ({
        name,
        fuel: true,
        amount: gal * GAL,
      })),
    };
    const plan = loadPlan(route);
    for (const t of plan.fuel.tanks) {
      values[t.simvar] = t.gallons;
    }
    return {
      tanks: plain(plan.fuel.tanks).map((t) => Math.round(t.gallons * 10) / 10),
      html: loadsHtml({ route, plan }),
      loaded: loadedText(plan),
    };
  };

  // Each side's own full, the other too.
  let l = loaded([
    ["Left Main", 30],
    ["Right Main", 30],
  ]);
  assert.deepEqual(l.tanks, [20, 20]);
  for (const side of ["Left", "Right"]) {
    assert.ok(
      l.html.includes(
        "→ " +
          side +
          " main tank; 37.9 L more than they hold, not loaded: no other tank has room</td>",
      ),
      l.html,
    );
  }
  assert.doesNotMatch(l.html, /into the other tanks/);
  assert.equal(l.loaded.ok, false);
  assert.match(
    l.loaded.text,
    /fuel 151\.4 L \(40\.0 gal\), all its tanks hold, not the 227\.1 L/,
  );

  // The side's own first, the mains' what is left of them: 40 of 45,
  // whichever comes first.
  for (const fuel of [
    [
      ["Main Tanks", 30],
      ["Left Main", 15],
    ],
    [
      ["Left Main", 15],
      ["Main Tanks", 30],
    ],
  ]) {
    l = loaded(fuel);
    assert.deepEqual(l.tanks, [20, 20]);
    assert.ok(
      l.html.includes(
        "→ Left main tank, Right main tank; 18.9 L more than they hold," +
          " not loaded: no other tank has room</td>",
      ),
      l.html,
    );
    assert.ok(
      l.html.includes('<td class="sdc-dim">→ Left main tank</td>'),
      l.html,
    );
    assert.equal(l.loaded.ok, false);
  }

  // Part of it into the other tanks' room, the rest nowhere: 110 of 120.
  l = loaded(
    [
      ["Main Tanks", 100],
      ["Tip Tanks", 20],
    ],
    BONANZA,
  );
  assert.deepEqual(l.tanks, [40, 40, 15, 15]);
  assert.ok(
    l.html.includes(
      "→ Left main tank, Right main tank; 75.7 L more than they hold, 37.9 L" +
        " into the other tanks, 37.9 L not loaded: no tank has room</td>",
    ),
    l.html,
  );
  assert.ok(
    l.html.includes('<td class="sdc-dim">→ Left tip tank, Right tip tank</td>'),
    l.html,
  );
  assert.equal(l.loaded.ok, false);
});

test("loadPlan: tanks full with SkyDemon's fuel less its unusable are as planned", () => {
  // A C182T: SkyDemon's 92 gal, 5 gal of it unusable, the sim's tanks
  // 87 gal, its usable.
  const c182 = {
    "FUEL TANK LEFT MAIN CAPACITY": 43.5,
    "FUEL TANK RIGHT MAIN CAPACITY": 43.5,
    "FUEL WEIGHT PER GALLON": 6,
  };
  /**
   * What loading fuel says, in gal or L, with the profile given, of the
   * C182T or the aircraft given.
   */
  const loaded = (fuel, shown, profile, aircraft) => {
    const values = Object.assign({ "E:ZULU TIME": 3600 }, aircraft || c182);
    const { loadPlan, loadsHtml, loadedText } = app(values);
    // In kg by the aircraft's 6 lb a gallon where shown by mass.
    const byMass = shown === "kg" || shown === "lb";
    const route = {
      fuelUnit: byMass ? "kg" : "L",
      fuelShown: shown,
      levelFt: 3000,
      points: [],
      profile,
      loads: fuel.map(([name, gal]) => ({
        name,
        fuel: true,
        amount: gal * (byMass ? KG : GAL),
      })),
    };
    const plan = loadPlan(route);
    for (const t of plan.fuel.tanks) {
      values[t.simvar] = t.gallons;
    }
    return {
      sent: plain(plan.fuel.tanks).map((t) => Math.round(t.gallons * 10) / 10),
      html: loadsHtml({ route, plan }),
      loaded: loadedText(plan),
    };
  };
  // A gallon's kg, at the aircraft's 6 lb.
  const KG = 6 / 2.20462262;
  const profile = { fuelCapacity: 92 * GAL, fuelUnusable: 5 * GAL };

  // Full, of all SkyDemon's tanks hold: no more than the sim's hold.
  let l = loaded([["Fuel", 92]], "USG", profile);
  assert.deepEqual(l.sent, [43.5, 43.5]);
  assert.equal(l.loaded.ok, true);
  assert.equal(
    l.loaded.text,
    "Loaded at 01:00Z: fuel 87.0 gal, full: SkyDemon's 92.0 gal less its 5.0 gal unusable",
  );
  // In litres, the gallons after the first.
  l = loaded([["Fuel", 92]], "L", profile);
  assert.equal(
    l.loaded.text,
    "Loaded at 01:00Z: fuel 329.3 L (87.0 gal), full: SkyDemon's 348.3 L less its 18.9 L unusable",
  );
  // Short of SkyDemon's full, but more than the sim's: with its unusable.
  l = loaded([["Fuel", 90]], "USG", profile);
  assert.equal(l.loaded.ok, true);
  assert.match(
    l.loaded.text,
    /fuel 87\.0 gal, full: SkyDemon's 90\.0 gal, more than they hold by no more than its 5\.0 gal unusable$/,
  );

  // By the tanks' names, each side's, full: said so in their rows.
  l = loaded(
    [
      ["Left Main", 46],
      ["Right Main", 46],
    ],
    "USG",
    profile,
  );
  assert.deepEqual(l.sent, [43.5, 43.5]);
  assert.equal(l.loaded.ok, true);
  for (const side of ["Left", "Right"]) {
    assert.ok(
      l.html.includes(
        "→ " +
          side +
          " main tank; 2.5 gal more than they hold: full, SkyDemon counts the unusable fuel</td>",
      ),
      l.html,
    );
  }
  assert.doesNotMatch(l.html, /not loaded/);

  // More over than its unusable, or no profile to tell: in part.
  for (const [gal, p] of [
    [95, profile],
    [92, undefined],
    [92, { fuelCapacity: 92 * GAL }],
  ]) {
    l = loaded([["Fuel", gal]], "USG", p);
    assert.equal(l.loaded.ok, false);
    assert.match(
      l.loaded.text,
      new RegExp(
        "fuel 87\\.0 gal, all its tanks hold, not the " +
          gal +
          "\\.0 gal planned$",
      ),
    );
  }
  l = loaded(
    [
      ["Left Main", 48],
      ["Right Main", 48],
    ],
    "USG",
    profile,
  );
  assert.equal(l.loaded.ok, false);
  assert.match(
    l.html,
    /4\.5 gal more than they hold, not loaded: no other tank has room/,
  );

  // By mass, the profile's in kg too: full, and not where SkyDemon's
  // capacity is more than the sim's tanks hold and its unusable together.
  l = loaded([["Fuel", 92]], "kg", {
    fuelCapacity: 92 * KG,
    fuelUnusable: 5 * KG,
  });
  assert.deepEqual(l.sent, [43.5, 43.5]);
  assert.equal(l.loaded.ok, true);
  assert.equal(
    l.loaded.text,
    "Loaded at 01:00Z: fuel 236.8 kg (87.0 gal), full: SkyDemon's 250.4 kg (92.0 gal) less its 13.6 kg (5.0 gal) unusable",
  );
  l = loaded([["Fuel", 92]], "kg", {
    fuelCapacity: 100 * KG,
    fuelUnusable: 5 * KG,
  });
  assert.equal(l.loaded.ok, false);
  assert.match(l.loaded.text, /all its tanks hold, not the 250\.4 kg/);

  // A smaller aircraft than SkyDemon's, its tanks less than SkyDemon's
  // usable fuel: not full, though over by no more than the unusable.
  const small = {
    "FUEL TANK LEFT MAIN CAPACITY": 20,
    "FUEL TANK RIGHT MAIN CAPACITY": 20,
    "FUEL WEIGHT PER GALLON": 6,
  };
  l = loaded([["Fuel", 43]], "USG", profile, small);
  assert.equal(l.loaded.ok, false);
  assert.match(
    l.loaded.text,
    /fuel 40\.0 gal, all its tanks hold, not the 43\.0 gal planned$/,
  );
  // Of its own size: full.
  l = loaded(
    [["Fuel", 43]],
    "USG",
    { fuelCapacity: 45 * GAL, fuelUnusable: 5 * GAL },
    small,
  );
  assert.equal(l.loaded.ok, true);

  // A load's tanks full, part of it into the others, the rest SkyDemon's
  // unusable: full, its row says so.
  l = loaded(
    [
      ["Main Tanks", 100],
      ["Tip Tanks", 15],
    ],
    "USG",
    { fuelCapacity: 115 * GAL, fuelUnusable: 5 * GAL },
    BONANZA,
  );
  assert.deepEqual(l.sent, [40, 40, 15, 15]);
  assert.equal(l.loaded.ok, true);
  assert.ok(
    l.html.includes(
      "→ Left main tank, Right main tank; 20.0 gal more than they hold," +
        " 15.0 gal into the other tanks, 5.0 gal more: full, SkyDemon" +
        " counts the unusable fuel</td>",
    ),
    l.html,
  );
  assert.match(
    l.loaded.text,
    /fuel 110\.0 gal, full: SkyDemon's 115\.0 gal less its 5\.0 gal unusable$/,
  );
});

test("loadPlan: kg of a heavier fuel than the sim's, its tanks holding all of it as a volume, are full", () => {
  // SkyDemon's diesel, 0.84 kg/L, 92 gal, 5 gal of it unusable; the sim's
  // fuel Jet A, 6.7 lb/gal, lighter: its 92 gal hold all of SkyDemon's as
  // a volume, though fewer kg than planned.
  const KG = 0.84 * GAL;
  const loaded = (fuel, profile, mains) => {
    const values = {
      "E:ZULU TIME": 3600,
      "FUEL WEIGHT PER GALLON": 6.7,
      "FUEL TANK LEFT MAIN CAPACITY": mains / 2,
      "FUEL TANK RIGHT MAIN CAPACITY": mains / 2,
    };
    const { loadPlan, loadsHtml, loadedText } = app(values);
    const route = {
      fuelUnit: "kg",
      fuelShown: "kg",
      levelFt: 3000,
      points: [],
      profile: Object.assign({ fuelKgPerL: 0.84 }, profile),
      loads: fuel.map(([name, gal]) => ({
        name,
        fuel: true,
        amount: gal * KG,
      })),
    };
    const plan = loadPlan(route);
    for (const t of plan.fuel.tanks) {
      values[t.simvar] = t.gallons;
    }
    return { html: loadsHtml({ route, plan }), loaded: loadedText(plan) };
  };
  const profile = { fuelCapacity: 92 * KG, fuelUnusable: 5 * KG };

  let l = loaded([["Fuel", 92]], profile, 92);
  assert.equal(l.loaded.ok, true);
  assert.equal(
    l.loaded.text,
    "Loaded at 01:00Z: fuel 279.6 kg (92.0 gal), full: SkyDemon's 292.5 kg is 92.0 gal by its 0.84 kg/L",
  );
  // By the tanks' names, the rows say so.
  l = loaded(
    [
      ["Left Main", 46],
      ["Right Main", 46],
    ],
    profile,
    92,
  );
  assert.equal(l.loaded.ok, true);
  assert.ok(
    l.html.includes(
      "→ Left main tank; 6.5 kg more than they hold: full, they hold it" +
        " as a volume by SkyDemon's density</td>",
    ),
    l.html,
  );
  assert.doesNotMatch(l.html, /not loaded/);

  // Tanks of its usable fuel: SkyDemon's own unusable, 15.9 kg, not the
  // sim's 15.2 kg, the volumes after them adding up.
  l = loaded([["Fuel", 92]], profile, 87);
  assert.equal(
    l.loaded.text,
    "Loaded at 01:00Z: fuel 264.4 kg (87.0 gal), full: SkyDemon's 292.5 kg (92.0 gal) less its 15.9 kg (5.0 gal) unusable",
  );

  // Of 1,000 gal or more, the thousands apart: all of it as a volume,
  // less its unusable fuel, or more than they hold by no more than it.
  const big = { fuelCapacity: 1200 * KG, fuelUnusable: 65 * KG };
  for (const [mains, text] of [
    [
      1200,
      "fuel 3,646.9 kg (1,200.0 gal), full: SkyDemon's 3,815.7 kg is 1,200.0 gal by its 0.84 kg/L",
    ],
    [
      1135,
      "fuel 3,449.3 kg (1,135.0 gal), full: SkyDemon's 3,815.7 kg (1,200.0 gal) less its 206.7 kg (65.0 gal) unusable",
    ],
    [
      1150,
      "fuel 3,494.9 kg (1,150.0 gal), full: SkyDemon's 3,815.7 kg (1,200.0 gal), more than they hold by no more than its 206.7 kg (65.0 gal) unusable",
    ],
  ]) {
    l = loaded([["Fuel", 1200]], big, mains);
    assert.equal(l.loaded.text, "Loaded at 01:00Z: " + text, String(mains));
  }

  // More than SkyDemon's capacity, or the sim's tanks less than its
  // usable fuel: in part.
  for (const [gal, p, mains] of [
    [92, { fuelCapacity: 90 * KG }, 92],
    [91, { fuelCapacity: 100 * KG, fuelUnusable: 5 * KG }, 92],
  ]) {
    l = loaded([["Fuel", gal]], p, mains);
    assert.equal(l.loaded.ok, false, gal + " gal");
    assert.match(l.loaded.text, /all its tanks hold, not the/);
  }
});

test("loadPlan: a fuel load of no sim tanks puts all fuel by total, and says so", () => {
  const mains = {
    "FUEL TANK LEFT MAIN CAPACITY": 20,
    "FUEL TANK RIGHT MAIN CAPACITY": 20,
  };
  for (const name of ["Auxiliary Fuel Tank", "Ferry <b>Tank</b>"]) {
    const { loadPlan, loadsHtml } = app(Object.assign({}, mains));
    const route = {
      fuelUnit: "L",
      levelFt: 3000,
      points: [],
      loads: [
        { name: "Main Fuel Tank", fuel: true, amount: 20 * GAL },
        { name, fuel: true, amount: 10 * GAL },
      ],
    };
    const plan = loadPlan(route);
    // None of it lost.
    assert.deepEqual(
      plain(plan.fuel.tanks).map((t) => Math.round(t.gallons * 10) / 10),
      [15, 15],
      name,
    );
    assert.equal(plan.fuel.byName, null);
    assert.deepEqual(plain(plan.fuel.unmatched), [name]);
    const html = loadsHtml({ route, plan });
    assert.ok(
      html.includes(
        "into 2 of 2 tanks by total: no sim tanks for " +
          name.replace("<b>", "&lt;b&gt;").replace("</b>", "&lt;/b&gt;") +
          "</td>",
      ),
      html,
    );
    assert.doesNotMatch(html, /Main Fuel Tank/);
  }

  // One of no fuel goes nowhere, the others by name.
  const { loadPlan, loadsHtml } = app(Object.assign({}, mains));
  const route = {
    fuelUnit: "L",
    levelFt: 3000,
    points: [],
    loads: [
      { name: "Left Main", fuel: true, amount: 12 * GAL },
      { name: "Right Main", fuel: true, amount: 8 * GAL },
      { name: "Auxiliary Fuel Tank", fuel: true, amount: 0 },
    ],
  };
  const plan = loadPlan(route);
  assert.deepEqual(
    plain(plan.fuel.tanks).map((t) => Math.round(t.gallons * 10) / 10),
    [12, 8],
  );
  assert.ok(
    loadsHtml({ route, plan }).includes(
      '<td>Auxiliary Fuel Tank</td><td>0.0 L</td><td class="sdc-dim">no such tank</td>',
    ),
  );
});

test("loadPlan: the modular fuel system's tanks by total, or tank by tank of their names", () => {
  const modular = {
    "NEW FUEL SYSTEM": 1,
    "FUELSYSTEM TANK CAPACITY:1": 40,
    "FUELSYSTEM TANK CAPACITY:2": 40,
    "FUELSYSTEM TANK CAPACITY:4": 15,
    "FUELSYSTEM TANK CAPACITY:5": 15,
  };
  // Its tanks say nothing of their kind.
  const total = fuelBy(modular, [
    ["Main Tanks", 70],
    ["Tip Tanks", 18],
  ]);
  assert.deepEqual(
    total.tanks.map((t) => t[1]),
    [32, 32, 12, 12],
  );
  assert.deepEqual(total.unmatched, ["Main Tanks", "Tip Tanks"]);
  assert.equal(total.unnamed, true);
  {
    const { loadPlan, loadsHtml } = app(Object.assign({}, modular));
    const route = {
      fuelUnit: "L",
      levelFt: 3000,
      points: [],
      loads: [
        { name: "Main Tanks", fuel: true, amount: 70 * GAL },
        { name: "Tip Tanks", fuel: true, amount: 18 * GAL },
      ],
    };
    const html = loadsHtml({ route, plan: loadPlan(route) });
    assert.ok(
      html.includes(
        "into 4 of 4 tanks by total: the sim doesn't name its tanks</td>",
      ),
      html,
    );
    assert.doesNotMatch(html, /no sim tanks/);
  }

  // An aircraft made of it names them by number, each a load.
  const own = fuelBy(modular, [
    ["Tank 1", 30],
    ["Tank 2", 35],
    ["Tank 4", 9],
    ["Tank 5", 0],
  ]);
  assert.deepEqual(own.tanks, [
    ["FUELSYSTEM TANK QUANTITY:1", 30],
    ["FUELSYSTEM TANK QUANTITY:2", 35],
    ["FUELSYSTEM TANK QUANTITY:4", 9],
    ["FUELSYSTEM TANK QUANTITY:5", 0],
  ]);
  assert.deepEqual(own.unmatched, []);

  // Not every tank's: by total.
  const some = fuelBy(modular, [
    ["Tank 1", 30],
    ["Tank 2", 25],
  ]);
  assert.deepEqual(
    some.tanks.map((t) => t[1]),
    [20, 20, 7.5, 7.5],
  );
  assert.deepEqual(some.unmatched, ["Tank 1", "Tank 2"]);
});

test("fuel units: L and kg to and from gallons", () => {
  const { gallonsOf, fuelIn, fuelText } = app();
  assert.ok(Math.abs(gallonsOf(37.85411784, "L", 6) - 10) < 1e-9);
  assert.ok(Math.abs(fuelIn(10, "L", 6) - 37.85411784) < 1e-9);
  assert.ok(Math.abs(fuelIn(gallonsOf(50, "kg", 6), "kg", 6) - 50) < 1e-9);
  // Without the aircraft's fuel weight, Jet A's.
  assert.ok(Math.abs(gallonsOf(6.7 / 2.20462262, "kg", 0) - 1) < 1e-9);
  assert.equal(fuelText(10, "L", 6, true), "37.9 L (10.0 gal)");
  assert.equal(fuelText(10, "kg", 6, false), "27.2 kg");
  // With the thousands apart, as the masses beside them.
  assert.equal(
    fuelText(gallonsOf(1250, "kg", 6.7), "kg", 6.7, false),
    "1,250.0 kg",
  );
  assert.equal(
    fuelText(gallonsOf(1573.2, "L", 0), "L", 0, true),
    "1,573.2 L (415.6 gal)",
  );
});

test("tenthText: to a tenth, with the thousands apart", () => {
  const { tenthText } = app();
  for (const [v, want] of [
    [0, "0.0"],
    [999.94, "999.9"],
    [999.96, "1,000.0"],
    [1250, "1,250.0"],
    [1234567.89, "1,234,567.9"],
    [-1573.24, "-1,573.2"],
    ["12.34", "12.3"],
    ["<b>", "NaN"],
  ]) {
    assert.equal(tenthText(v), want, String(v));
  }
});

test("loadsChange: the payload in kg, to a tenth where the whole kg agree", () => {
  const { loadsChange } = app();
  const route = { fuelUnit: "L", points: [], loads: [] };
  const lbs = (kg) => kg * 2.20462262;
  for (const [now, before, want] of [
    [68.04, 45.36, "payload 68 kg, was 45 kg"],
    [1148.96, 1061.85, "payload 1,149 kg, was 1,062 kg"],
    // More than 1 lb apart, the same whole kg.
    [101.1, 100.6, "payload 101.1 kg, was 100.6 kg"],
    [1101.1, 1100.6, "payload 1,101.1 kg, was 1,100.6 kg"],
    // Within 1 lb: no change.
    [101.1, 100.8, ""],
  ]) {
    assert.equal(
      loadsChange(
        { gallons: 20, lbs: lbs(now) },
        { gallons: 20, lbs: lbs(before) },
        route,
      ),
      want,
    );
  }
});

// The fuel of SkyDemon's aircraft as SkyDemon shows it, by fuelShown: the
// amounts in litres or kg, as SkyDemon saves them, shown in US or
// imperial gallons, litres, kg or lb, each to a tenth, litres without
// the aircraft, or for a unit that isn't one of the fuel unit's; gallons
// noted but where shown in them.
/** The fuel on board and its flow of figures, see liveFigures, as text. */
function fuelNow(figures) {
  return figures
    .filter((f) => f.label === "Fuel" || f.label === "Flow")
    .map(
      (f) =>
        (f.label === "Fuel" ? "fuel " : "") +
        f.value +
        (f.note ? " (" + f.note + ")" : ""),
    )
    .join(" · ");
}

// A planned fuel of the pilot log, beside one that is flown.
const dim = (v) => '<span class="sdc-dim">' + v + "</span>";

test("fuel shown in the unit SkyDemon shows the aircraft's in", () => {
  const IG = 4.54609;
  const KG_PER_LB = 0.45359237;
  // A route of one leg of 60 NM at 120 kt, half an hour, at the burn,
  // with the fuel and taxi fuel, in the unit of fuel, and the fuel
  // capacity and its density.
  const route = (fuelUnit, fuelShown, fuel, burn, taxi, profile) => ({
    id: "r",
    name: "Test",
    fuelUnit,
    fuelShown,
    levelFt: 3000,
    points: [
      { lat: 0, lon: 0 },
      { lat: 0, lon: 1, levelFt: 3000 },
    ],
    performance: {
      trueAirspeed: true,
      taxiFuel: taxi,
      climbFpm: 700,
      climbBurn: burn,
      entries: [{ levelFt: 0, kt: 120, burn }],
    },
    profile,
    loads: [{ name: "Fuel", fuel: true, amount: fuel }],
  });
  const litres = route("L", "L", 120.5, 30, 5, { fuelCapacity: 300 });
  const kg = route("kg", "kg", 86, 25, 4, {
    fuelCapacity: 200,
    fuelKgPerL: 0.72,
  });
  const inLitres = {
    unit: "L",
    planned: "120.5 L (31.8 gal)",
    endurance: "at 30.0 L/h (7.9 gal/h), after 5.0 L taxi fuel",
    climb: "Climb 700 fpm, 30.0 L/h (7.9 gal/h)",
    // The heading, the fuel left at the start and after the leg, the
    // fuel left in flight, the total.
    log: [
      "Fuel (L)",
      dim("115.5"),
      dim("100.5"),
      "37.9",
      "15.0 L</span></div></div></td></tr></table>",
    ],
    live: "fuel 75.7 L (20.0 gal) · 30.3 L/h (8.0 gal/h)",
    loaded: ": fuel 120.5 L (31.8 gal)",
    capacity: "SkyDemon's fuel capacity 300.0 L, the sim's 151.4 L (40.0 gal)",
  };
  const inKg = {
    unit: "kg",
    planned: "86.0 kg",
    endurance: "at 25.0 kg/h, after 4.0 kg taxi fuel",
    climb: "Climb 700 fpm, 25.0 kg/h",
    log: [
      "Fuel (kg)",
      dim("82.0"),
      dim("69.5"),
      "27.2",
      "12.5 kg</span></div></div></td></tr></table>",
    ],
    live: "fuel 54.4 kg (20.0 gal) · 21.8 kg/h (8.0 gal/h)",
    loaded: ": fuel 86.0 kg (31.6 gal)",
    capacity:
      "SkyDemon's fuel capacity 200.0 kg, the sim's 109.0 kg (40.0 gal)",
  };
  for (const [name, r, want] of [
    [
      "US gallons",
      route("L", "USG", 30 * GAL, 8 * GAL, GAL, {
        fuelCapacity: 50 * GAL,
        fuelUnusable: 2 * GAL,
      }),
      {
        unit: "USG",
        planned: "30.0 gal",
        endurance: "at 8.0 gal/h, after 1.0 gal taxi fuel",
        climb: "Climb 700 fpm, 8.0 gal/h",
        log: [
          "Fuel (gal)",
          dim("29.0"),
          dim("25.0"),
          "10.0",
          "4.0 gal</span></div></div></td></tr></table>",
        ],
        live: "fuel 20.0 gal · 8.0 gal/h",
        loaded: ": fuel 30.0 gal",
        capacity:
          "SkyDemon's fuel capacity 50.0 gal (48.0 usable), the sim's 40.0 gal",
      },
    ],
    [
      "imperial gallons",
      route("L", "IG", 25 * IG, 6 * IG, IG, { fuelCapacity: 50 * IG }),
      {
        unit: "IG",
        planned: "25.0 imp gal (30.0 US gal)",
        endurance:
          "at 6.0 imp gal/h (7.2 US gal/h), after 1.0 imp gal taxi fuel",
        climb: "Climb 700 fpm, 6.0 imp gal/h (7.2 US gal/h)",
        log: [
          "Fuel (IG)",
          dim("24.0"),
          dim("21.0"),
          "8.3",
          "3.0 imp gal</span></div></div></td></tr></table>",
        ],
        live: "fuel 16.7 imp gal (20.0 US gal) · 6.7 imp gal/h (8.0 US gal/h)",
        loaded: ": fuel 25.0 imp gal (30.0 US gal)",
        capacity:
          "SkyDemon's fuel capacity 50.0 imp gal, the sim's 33.3 imp gal (40.0 US gal)",
      },
    ],
    ["litres", litres, inLitres],
    // As without the aircraft, or from an older SkyDemonConnect, and a
    // mass's unit of fuel in litres.
    ["none", Object.assign({}, litres, { fuelShown: undefined }), inLitres],
    [
      "by mass of litres",
      Object.assign({}, litres, { fuelShown: "lb" }),
      inLitres,
    ],
    ["kg", kg, inKg],
    // A volume's unit of fuel in kg.
    ["by volume of kg", Object.assign({}, kg, { fuelShown: "USG" }), inKg],
    [
      "pounds",
      route("kg", "lb", 190 * KG_PER_LB, 50 * KG_PER_LB, 4 * KG_PER_LB, {
        fuelCapacity: 200,
        fuelKgPerL: 0.72,
      }),
      {
        unit: "lb",
        planned: "190.0 lb",
        endurance: "at 50.0 lb/h, after 4.0 lb taxi fuel",
        climb: "Climb 700 fpm, 50.0 lb/h",
        log: [
          "Fuel (lb)",
          dim("186.0"),
          dim("161.0"),
          "60.0",
          "25.0 lb</span></div></div></td></tr></table>",
        ],
        live: "fuel 120.0 lb (20.0 gal) · 48.0 lb/h (8.0 gal/h)",
        loaded: ": fuel 190.0 lb (31.7 gal)",
        capacity:
          "SkyDemon's fuel capacity 440.9 lb, the sim's 240.3 lb (40.0 gal)",
      },
    ],
  ]) {
    const values = Object.assign({}, C172, { "E:ZULU TIME": 3600 });
    const {
      shownUnit,
      loadPlan,
      loadsHtml,
      fuelHeadHtml,
      profileHtml,
      routeHtml,
      legsOf,
      liveFigures,
      loadedText,
      aircraftCheck,
      keepTogether,
    } = app(values);
    const plan = loadPlan(r);
    const d = { route: r, legs: legsOf(r, [null, null]), plan };
    const unit = shownUnit(r);
    assert.equal(unit, want.unit, name);
    const amount = want.planned.replace(/ \(.*/, "");
    assert.ok(
      fuelHeadHtml(d).includes(
        '>Fuel</div><div class="sdc-value">' + amount + "<",
      ),
      name,
    );
    const loads = loadsHtml(d);
    for (const text of [
      "<td>Fuel</td><td>" + want.planned + "</td>",
      want.endurance,
    ]) {
      assert.ok(loads.includes(text), name + ": " + text + " in " + loads);
    }
    assert.ok(profileHtml(r).includes(want.climb), name);
    // In flight on the leg, 10 gal left at its end.
    const log = routeHtml(d, {
      routeId: "r",
      legIndex: 1,
      lbsPerGallon: 6,
      at: [null, { ete: 600, eta: 3600, fuel: 10 }],
      passed: [null, null],
    });
    for (const text of want.log) {
      assert.ok(log.includes(text), name + ": " + text + " in " + log);
    }
    assert.equal(
      fuelNow(
        liveFigures(
          { gs: 100, fob: 20, flow: 8, lbsPerGallon: 6, wind: null },
          unit,
        ),
      ),
      want.live,
      name,
    );
    for (const t of plan.fuel.tanks) {
      values[t.simvar] = t.gallons;
    }
    assert.ok(
      loadedText(plan).text.endsWith(want.loaded),
      name + ": " + loadedText(plan).text,
    );
    assert.deepEqual(plain(aircraftCheck(r)), [want.capacity], name);
    // On the page, "imp gal" and "US gal" stay on one line.
    assert.doesNotMatch(keepTogether(want.live), / gal|\d (?:imp|US)/);
  }
});

test("MSFS's unlimited fuel is told below the fuel on board, once", () => {
  const { liveFigures } = app();
  const note = (unlimited, unit) =>
    liveFigures(
      { gs: 100, fob: 20, flow: 8, unlimited, lbsPerGallon: 6, wind: null },
      unit,
    ).map((f) => (f.note || "").replace(/<[^>]*>/g, ""));
  assert.deepEqual(plain(note(false, "L")), ["", "20.0 gal", "8.0 gal/h"]);
  assert.deepEqual(plain(note(true, "L")), [
    "",
    "20.0 gal · MSFS: unlimited fuel is on",
    "8.0 gal/h",
  ]);
  assert.deepEqual(plain(note(true, "USG")), [
    "",
    "MSFS: unlimited fuel is on",
    "",
  ]);
});

test("liveFigures: in cruise the airspeed and the flow beside those planned, in amber where it burns much more", () => {
  const { liveFigures } = app();
  const cruise = { tas: 148.4, planTas: 155, planFlow: 12.7, over: false };
  const shown = (more, unit = "L") =>
    plain(
      liveFigures(
        {
          gs: 140,
          fob: 20,
          flow: 13.7,
          lbsPerGallon: 6,
          wind: null,
          cruise: Object.assign({}, cruise, more),
        },
        unit,
      ),
    );
  const text = (f) => (f.note || "").replace(/<[^>]*>/g, "");
  assert.deepEqual(shown().map(text), [
    "TAS 148 · plan 155",
    "20.0 gal",
    "plan 48.1 · 13.7 gal/h",
  ]);
  assert.deepEqual(shown({}, "USG").map(text), [
    "TAS 148 · plan 155",
    "",
    "plan 12.7",
  ]);
  const flowOf = (more) => shown(more)[2].value;
  assert.equal(flowOf(), "51.9 L/h");
  assert.match(flowOf({ over: true }), /sdc-warn">51\.9 L\/h</);
  // Each alone where the profile has no other.
  assert.deepEqual(shown({ planTas: 0 }).map(text), [
    "",
    "20.0 gal",
    "plan 48.1 · 13.7 gal/h",
  ]);
  assert.equal(text(shown({ planFlow: 0 })[2]), "13.7 gal/h");
});

test("fuel and payload of 1,000 or more shown with the thousands apart, as each amount is", () => {
  // An airliner's route in kg: 12,500 kg, 2,400 kg/h, 1,250 kg of cargo
  // and 1,000.5 kg of passengers; the sim's tanks of 3,000 gal.
  const route = {
    id: "r",
    name: "Test",
    fuelUnit: "kg",
    fuelShown: "kg",
    levelFt: 3000,
    points: [
      { lat: 0, lon: 0 },
      { lat: 0, lon: 1, levelFt: 3000 },
    ],
    performance: {
      trueAirspeed: true,
      taxiFuel: 200,
      climbFpm: 700,
      climbBurn: 2400,
      entries: [{ levelFt: 0, kt: 120, burn: 2400 }],
    },
    profile: { fuelCapacity: 20000, fuelKgPerL: 0.8 },
    loads: [
      { name: "Fuel", fuel: true, amount: 12500 },
      { name: "Cargo", amount: 1250 },
      { name: "Rear passengers", amount: 1000.5 },
    ],
  };
  const values = Object.assign({}, C172, {
    "E:ZULU TIME": 3600,
    "FUEL TANK LEFT MAIN CAPACITY": 1500,
    "FUEL TANK RIGHT MAIN CAPACITY": 1500,
  });
  const {
    shownUnit,
    loadPlan,
    loadsHtml,
    fuelHeadHtml,
    profileHtml,
    routeHtml,
    legsOf,
    liveFigures,
    aircraftCheck,
    ownLoadsHtml,
  } = app(values);
  const plan = loadPlan(route);
  const d = { route, legs: legsOf(route, [null, null]), plan };
  const head = fuelHeadHtml(d);
  assert.ok(head.includes('>Fuel</div><div class="sdc-value">12,500.0 kg<'));
  assert.ok(head.includes('>Payload</div><div class="sdc-value">2,251 kg<'));
  const loads = loadsHtml(d);
  for (const text of [
    "<td>Fuel</td><td>12,500.0 kg</td>",
    "at 2,400.0 kg/h, after 200.0 kg taxi fuel",
    "<td>Cargo</td><td>1,250 kg</td>",
    "<td>Rear passengers</td><td>1,000.5 kg</td>",
  ]) {
    assert.ok(loads.includes(text), text + " in " + loads);
  }
  assert.ok(profileHtml(route).includes("Climb 700 fpm, 2,400.0 kg/h"));
  // In flight on the leg, 1,000 gal left at its end.
  const sub = (v) => '<div class="sdc-pos">' + v + "</div>";
  const log = routeHtml(d, {
    routeId: "r",
    legIndex: 1,
    lbsPerGallon: 6,
    at: [null, { ete: 600, eta: 3600, fuel: 1000 }],
    passed: [null, null],
  });
  for (const text of [
    dim("12,300.0"),
    "2,721.6" + sub(dim("11,099.2")),
    "1,200.8 kg</span></div></div></td></tr></table>",
  ]) {
    assert.ok(log.includes(text), text + " in " + log);
  }
  assert.equal(
    fuelNow(
      liveFigures(
        { gs: 100, fob: 2000, flow: 800, lbsPerGallon: 6, wind: null },
        shownUnit(route),
      ),
    ),
    "fuel 5,443.1 kg (2,000.0 gal) · 2,177.2 kg/h (800.0 gal/h)",
  );
  assert.deepEqual(plain(aircraftCheck(route)), [
    "SkyDemon's fuel capacity 20,000.0 kg, the sim's 9,085.0 kg (3,000.0 gal)",
  ]);
  assert.equal(
    ownLoadsHtml({ gallons: 1250, mass: { kg: 2100, maxKg: 0 } }),
    '<div class="sdc-figures">' +
      '<div class="sdc-figure"><div class="sdc-label">Fuel on board</div>' +
      '<div class="sdc-value">1,250.0 gal</div></div>' +
      '<div class="sdc-figure"><div class="sdc-label">Weight now</div>' +
      '<div class="sdc-value">2,100 kg</div></div></div>',
  );
  assert.equal(ownLoadsHtml({ gallons: NaN, mass: null }), "");
});

// Each tank's fuel, what its tanks don't hold, the check before takeoff
// and the pilot's changes, in US gallons and in lb, the lb by the sim's
// fuel weight, 6 lb/gal, not Jet A's 6.7.
test("fuel shown by tank, before takeoff and as changed, in gal and lb", () => {
  const KG_PER_LB = 0.45359237;
  for (const [fuelUnit, fuelShown, per, text] of [
    ["L", "USG", GAL, "gal"],
    ["kg", "lb", 6 * KG_PER_LB, "lb"],
  ]) {
    const values = Object.assign({}, C172);
    const { loadPlan, loadsHtml, taxiCheck, loadsChange } = app(values);
    // 25 gal in the left main, of 20, and 5 in the right.
    const route = {
      fuelUnit,
      fuelShown,
      points: [],
      performance: { taxiFuel: per },
      loads: [
        { name: "Left Main", fuel: true, amount: 25 * per },
        { name: "Right Main", fuel: true, amount: 5 * per },
      ],
    };
    const plan = loadPlan(route);
    const shown = (gal) => (text === "lb" ? gal * 6 : gal).toFixed(1);
    const html = loadsHtml({ route, plan });
    for (const want of [
      "<td>Fuel</td><td>" + shown(30) + " " + text + "</td>",
      "<td>Left Main</td><td>" +
        shown(25) +
        " " +
        text +
        '</td><td class="sdc-dim">→ Left main tank; ' +
        shown(5) +
        " " +
        text +
        " more than they hold into the other tanks</td>",
      "<td>Right Main</td><td>" + shown(5) + " " + text + "</td>",
    ]) {
      assert.ok(html.includes(want), want + " in " + html);
    }
    // 20 gal held of 30 planned, after up to 1 gal of taxi fuel.
    values["FUEL TANK LEFT MAIN QUANTITY"] = 10;
    values["FUEL TANK RIGHT MAIN QUANTITY"] = 10;
    assert.deepEqual(plain(taxiCheck(route, plan)), [
      "Fuel " + shown(20) + " " + text + ", planned " + shown(30) + " " + text,
    ]);
    assert.equal(
      loadsChange({ gallons: 25, lbs: 0 }, { gallons: 20, lbs: 0 }, route),
      "fuel " + shown(25) + " " + text + ", was " + shown(20) + " " + text,
    );
  }
});

test("loadPlan: SkyDemon's DA40, its row 1 behind the front seats", () => {
  const values = Object.assign({}, C172, {
    "PAYLOAD STATION COUNT": 5,
    "PAYLOAD STATION NAME:1": "TT:MENU.PAYLOAD.PILOT",
    "PAYLOAD STATION NAME:2": "TT:MENU.PAYLOAD.FRONT_PASSENGER",
    "PAYLOAD STATION NAME:3": "TT:MENU.PAYLOAD.REAR_PASSENGER_LEFT",
    "PAYLOAD STATION NAME:4": "TT:MENU.PAYLOAD.REAR_PASSENGER_RIGHT",
    "PAYLOAD STATION NAME:5": "TT:MENU.PAYLOAD.BAGGAGE",
  });
  const { loadPlan } = app(values);
  const plan = loadPlan({
    fuelUnit: "L",
    loads: [
      { name: "Pilot", fuel: false, amount: 80 },
      { name: "Front Passenger", fuel: false, amount: 70 },
      { name: "Row 1 Left", fuel: false, amount: 60 },
      { name: "Row 1 Right", fuel: false, amount: 50 },
      { name: "Baggage", fuel: false, amount: 12.5 },
    ],
  });
  assert.deepEqual(plain(plan.stations.map((s) => [s.index, s.kg])), [
    [1, 80],
    [2, 70],
    [3, 60],
    [4, 50],
    [5, 12.5],
  ]);
  assert.deepEqual(plain(plan.others), []);
});

test("loadPlan: an aircraft whose first row is its front seats", () => {
  const values = {
    "PAYLOAD STATION COUNT": 4,
    "PAYLOAD STATION NAME:1": "Row 1 Left",
    "PAYLOAD STATION NAME:2": "Row 1 Right",
    "PAYLOAD STATION NAME:3": "Row 2 Left",
    "PAYLOAD STATION NAME:4": "Row 2 Right",
  };
  const { loadPlan } = app(values);
  // The front row's weight goes onto the front, the pilot too.
  let plan = loadPlan({
    loads: [
      { name: "Front row", fuel: false, amount: 160 },
      { name: "Row 2", fuel: false, amount: 100 },
    ],
  });
  assert.deepEqual(plain(plan.stations.map((s) => [s.index, s.kg])), [
    [1, 80],
    [2, 80],
    [3, 50],
    [4, 50],
  ]);
  plan = loadPlan({ loads: [{ name: "Pilot", fuel: false, amount: 80 }] });
  assert.deepEqual(plain(plan.stations.map((s) => [s.index, s.kg])), [[1, 80]]);
});

test("loadPlan: the aircraft's own payload on stations the plan leaves", () => {
  const values = Object.assign({}, C172, {
    // The sim's default front passenger, 170 lb.
    "PAYLOAD STATION WEIGHT:2": 170,
    "PAYLOAD STATION WEIGHT:4": 0.5,
  });
  const { loadPlan } = app(values);
  const plan = loadPlan({
    loads: [{ name: "Pilot", fuel: false, amount: 80 }],
  });
  assert.deepEqual(
    plain(plan.others).map((s) => [s.index, s.name, Math.round(s.kg)]),
    [[2, "Front passenger", 77]],
  );
});

test("loadedText: fuel without tanks, one station, the aircraft's own kept", () => {
  const values = {
    "PAYLOAD STATION COUNT": 3,
    "PAYLOAD STATION NAME:1": "Pilot",
    "PAYLOAD STATION NAME:2": "Copilot",
    "PAYLOAD STATION WEIGHT:2": 170,
    // A cargo hold's, in thousands.
    "PAYLOAD STATION NAME:3": "Cargo",
    "PAYLOAD STATION WEIGHT:3": 1200 * LBS,
    "E:ZULU TIME": 3600,
  };
  const { loadPlan, loadedText } = app(values);
  const plan = loadPlan({
    fuelUnit: "L",
    loads: [
      { name: "Fuel", fuel: true, amount: 100 },
      { name: "Pilot", fuel: false, amount: 80 },
    ],
  });
  assert.equal(plan.fuel, null);
  assert.equal(plan.noTanks, true);
  values["PAYLOAD STATION WEIGHT:1"] = 80 * 2.20462262;
  const loaded = loadedText(plan);
  assert.equal(loaded.ok, false);
  assert.equal(
    loaded.text,
    "Loaded at 01:00Z: fuel not loaded: no tanks found; payload on 1 station;" +
      " the aircraft's own payload kept, not in the plan: Copilot 77 kg, Cargo 1,200 kg",
  );
});

test("loadsHtml: fuel, endurance, payloads, the aircraft's own, escaped", () => {
  const values = Object.assign({}, C172, {
    "PAYLOAD STATION WEIGHT:2": 170,
    // In thousands.
    "PAYLOAD STATION WEIGHT:4": 1200 * LBS,
  });
  const { loadPlan, loadsHtml } = app(values);
  const route = {
    // Not SkyDemonConnect's units: never HTML.
    fuelUnit: "<b>L</b>",
    performance: {
      taxiFuel: 5,
      entries: [{ levelFt: 0, kt: 100, burn: 30 }],
    },
    levelFt: 3000,
    points: [],
    loads: [
      { name: "Fuel", fuel: true, amount: 95 },
      { name: "Pilot", fuel: false, amount: 80 },
      { name: "<b>Dog</b>", fuel: false, amount: 5 },
    ],
  };
  const html = loadsHtml({ route, plan: loadPlan(route) });
  assert.ok(!html.includes("<b>"), html);
  for (const text of [
    "<td>Fuel</td><td>95.0 L (25.1 gal)</td>",
    "into 2 of 2 tanks",
    "<td>Endurance</td><td>3 h 00 min</td>",
    "after 5.0 L taxi fuel",
    '<td>Pilot</td><td>80 kg</td><td class="sdc-dim">→ Pilot</td>',
    "&lt;b&gt;Dog&lt;/b&gt;",
    "no such seat",
    "<td>Front passenger</td><td>77 kg</td>",
    "<td>Baggage</td><td>1,200 kg</td>",
    "the aircraft's own, not in the plan: kept by Load fuel and payload</td>",
  ]) {
    assert.ok(html.includes(text), text + " in " + html);
  }
  // Without the aircraft's unusable fuel, 15 L of the tanks' 95.
  const usable = loadsHtml({
    route: Object.assign({}, route, { profile: { fuelUnusable: 15 } }),
    plan: loadPlan(route),
  });
  for (const text of [
    "<td>Endurance</td><td>2 h 30 min</td>",
    "after 5.0 L taxi fuel, without 15.0 L unusable",
  ]) {
    assert.ok(usable.includes(text), text + " in " + usable);
  }

  // Without tanks.
  const none = Object.assign({}, route, { fuelUnit: "kg" });
  const plan = loadPlan(none);
  plan.fuel = null;
  assert.match(loadsHtml({ route: none, plan }), /no tanks found/);
});

test("aircraftCheck: where SkyDemon's aircraft and the sim's differ", () => {
  const values = Object.assign({}, C172, {
    "EMPTY WEIGHT": 795 * LBS,
    "MAX GROSS WEIGHT": 1200 * LBS,
  });
  const { aircraftCheck } = app(values);
  const route = {
    fuelUnit: "L",
    profile: {
      emptyKg: 900,
      maxKg: 1200,
      envelopeMaxKg: 1280,
      fuelCapacity: 154,
      fuelUnusable: 6,
    },
  };
  // The sim's 40 gal, 151.4 L, are between SkyDemon's usable fuel and all
  // its tanks hold.
  assert.deepEqual(plain(aircraftCheck(route)), [
    "SkyDemon's empty weight 900 kg, the sim's 795 kg",
    "SkyDemon's envelope up to 1,280 kg, the sim's maximum weight 1,200 kg",
  ]);

  // Smaller tanks; the maximum weight says what the envelope would.
  values["FUEL TANK LEFT MAIN CAPACITY"] = 14;
  values["FUEL TANK RIGHT MAIN CAPACITY"] = 14;
  route.profile.maxKg = 1280;
  assert.deepEqual(plain(aircraftCheck(route)), [
    "SkyDemon's empty weight 900 kg, the sim's 795 kg",
    "SkyDemon's maximum weight 1,280 kg, the sim's 1,200 kg",
    "SkyDemon's fuel capacity 154.0 L (148.0 usable), the sim's 106.0 L (28.0 gal)",
  ]);

  // Both above the sim's, apart: each.
  route.profile.envelopeMaxKg = 1350;
  assert.deepEqual(plain(aircraftCheck(route)).slice(1, 3), [
    "SkyDemon's maximum weight 1,280 kg, the sim's 1,200 kg",
    "SkyDemon's envelope up to 1,350 kg, the sim's maximum weight 1,200 kg",
  ]);
});

test("aircraftCheck: SkyDemon's aircraft and the sim's agree within 2 %", () => {
  const values = Object.assign({}, C172, {
    // 821 kg and 1150 kg, rounded to the pound.
    "EMPTY WEIGHT": 1810,
    "MAX GROSS WEIGHT": 2535,
    // 39 gal, 147.6 L, about SkyDemon's usable fuel.
    "FUEL TANK LEFT MAIN CAPACITY": 19.5,
    "FUEL TANK RIGHT MAIN CAPACITY": 19.5,
  });
  const { aircraftCheck } = app(values);
  const route = {
    fuelUnit: "L",
    profile: {
      emptyKg: 824.6,
      maxKg: 1150,
      envelopeMaxKg: 1150,
      fuelCapacity: 154,
      fuelUnusable: 6,
    },
  };
  assert.deepEqual(plain(aircraftCheck(route)), []);

  // All the sim's tanks hold, a little more than SkyDemon's: the same.
  values["FUEL TANK LEFT MAIN CAPACITY"] = 20.5;
  values["FUEL TANK RIGHT MAIN CAPACITY"] = 20.5;
  assert.deepEqual(plain(aircraftCheck(route)), []);

  // Without SkyDemon's profile, e.g. of a route whose aircraft wasn't
  // found, nothing to compare.
  values["EMPTY WEIGHT"] = 1500 * LBS;
  delete route.profile;
  assert.deepEqual(plain(aircraftCheck(route)), []);
});

test("aircraftCheck: told apart beyond 2 %, not within", () => {
  const values = { "EMPTY WEIGHT": 970 * LBS };
  const { aircraftCheck, differ } = app(values);
  const route = { fuelUnit: "L", profile: { emptyKg: 1000 } };
  // 3 % apart.
  assert.deepEqual(plain(aircraftCheck(route)), [
    "SkyDemon's empty weight 1,000 kg, the sim's 970 kg",
  ]);
  // 1.5 % apart.
  values["EMPTY WEIGHT"] = 985 * LBS;
  assert.deepEqual(plain(aircraftCheck(route)), []);

  // 2 % of the larger, either way round, is the same; beyond it isn't.
  assert.equal(differ(1000, 980), false);
  assert.equal(differ(980, 1000), false);
  assert.equal(differ(1000, 979), true);
  assert.equal(differ(979, 1000), true);
});

test("aircraftCheck: no envelope, no line of it", () => {
  const { aircraftCheck } = app({ "MAX GROSS WEIGHT": 1200 * LBS });
  const route = {
    fuelUnit: "L",
    profile: { maxKg: 1200, envelopeMaxKg: 0 },
  };
  assert.deepEqual(plain(aircraftCheck(route)), []);
});

test("aircraftCheck: nothing where the sim says no mass or tanks", () => {
  // None of the sim's masses, nor its tanks: each is 0.
  const { aircraftCheck } = app({});
  const route = {
    fuelUnit: "L",
    profile: {
      emptyKg: 900,
      maxKg: 1280,
      envelopeMaxKg: 1280,
      fuelCapacity: 154,
      fuelUnusable: 6,
    },
  };
  assert.deepEqual(plain(aircraftCheck(route)), []);
  // The envelope alone.
  route.profile.maxKg = 0;
  assert.deepEqual(plain(aircraftCheck(route)), []);
});

test("aircraftCheck: fuel by mass as volumes, by SkyDemon's fuel's density", () => {
  // Diesel in SkyDemon, the sim's fuel weight Jet A's, 6.7 lb/gal.
  const values = Object.assign({}, C172, {
    "FUEL WEIGHT PER GALLON": 6.7,
    // 300 L.
    "FUEL TANK LEFT MAIN CAPACITY": 150 / 3.785411784,
    "FUEL TANK RIGHT MAIN CAPACITY": 150 / 3.785411784,
  });
  const { aircraftCheck } = app(values);
  // 300 L of diesel, 252 kg: the same, though by the sim's fuel weight
  // its 300 L are 241 kg.
  const route = {
    fuelUnit: "kg",
    profile: { fuelCapacity: 252, fuelUnusable: 0, fuelKgPerL: 0.84 },
  };
  assert.deepEqual(plain(aircraftCheck(route)), []);

  // 220 kg, 262 L: the sim's in kg by the same density.
  route.profile.fuelCapacity = 220;
  assert.deepEqual(plain(aircraftCheck(route)), [
    "SkyDemon's fuel capacity 220.0 kg, the sim's 252.0 kg (79.3 gal)",
  ]);

  // A fuel of no known density isn't compared.
  route.profile.fuelKgPerL = 0;
  assert.deepEqual(plain(aircraftCheck(route)), []);
});

test("aircraftCheck: fuel in assumed litres isn't compared", () => {
  // 40 gal, 151.4 L.
  const { aircraftCheck } = app(Object.assign({}, C172));
  const route = {
    fuelUnit: "L",
    profile: { fuelCapacity: 300, fuelUnusable: 0 },
  };
  assert.equal(plain(aircraftCheck(route)).length, 1);
  route.fuelUnitAssumed = true;
  assert.deepEqual(plain(aircraftCheck(route)), []);
});

test("safeLoadPlan: the differences for the page, never in Load's way", () => {
  const values = Object.assign({}, C172, { "EMPTY WEIGHT": 795 * LBS });
  const logged = quietConsole();
  const { loadPlan, safeLoadPlan } = app(values, {
    console: logged.console,
  });
  const route = {
    fuelUnit: "L",
    profile: { emptyKg: 900 },
    loads: [{ name: "Pilot", fuel: false, amount: 80 }],
  };
  assert.deepEqual(plain(safeLoadPlan(route).differences), [
    "SkyDemon's empty weight 900 kg, the sim's 795 kg",
  ]);
  // Load's plan goes without them.
  assert.equal(loadPlan(route).differences, undefined);

  // A check that fails leaves the plan as it is.
  route.profile = {
    get emptyKg() {
      throw new Error("broken");
    },
  };
  const plan = plain(safeLoadPlan(route));
  assert.deepEqual(plan.differences, []);
  assert.deepEqual(
    plan.stations.map((s) => [s.index, s.kg]),
    [[1, 80]],
  );
  assert.match(logged.logged.error.join("\n"), /aircraft check: .*broken/);
});

test("loadsHtml: the differences below, escaped, also without loads", () => {
  const values = Object.assign({}, C172, { "EMPTY WEIGHT": 795 * LBS });
  const { safeLoadPlan, loadsHtml } = app(values);
  const route = {
    // Not SkyDemonConnect's units: never HTML.
    fuelUnit: "<b>L</b>",
    points: [],
    profile: { emptyKg: 900, fuelCapacity: 300 },
    loads: [{ name: "Pilot", fuel: false, amount: 80 }],
  };
  const html = loadsHtml({ route, plan: safeLoadPlan(route) });
  assert.ok(!html.includes("<b>"), html);
  assert.ok(
    html.includes(
      "</table>" +
        '<div class="sdc-check"><div class="sdc-dim">' +
        "SkyDemon's aircraft and the sim's differ:</div>" +
        sdcAlert("SkyDemon&#39;s empty weight 900 kg, the sim&#39;s 795 kg") +
        sdcAlert(
          "SkyDemon&#39;s fuel capacity 300.0 L, the sim&#39;s 151.4 L (40.0 gal)",
        ) +
        "</div>",
    ),
    html,
  );

  // Without loads, the differences alone.
  route.fuelUnit = "L";
  route.profile = { emptyKg: 900 };
  route.loads = [];
  assert.equal(
    loadsHtml({ route, plan: safeLoadPlan(route) }),
    '<div class="sdc-check"><div class="sdc-dim">' +
      "SkyDemon's aircraft and the sim's differ:</div>" +
      sdcAlert("SkyDemon&#39;s empty weight 900 kg, the sim&#39;s 795 kg") +
      "</div>",
  );

  // Where they agree, nothing.
  values["EMPTY WEIGHT"] = 900 * LBS;
  assert.equal(loadsHtml({ route, plan: safeLoadPlan(route) }), "");
  route.loads = [{ name: "Fuel", fuel: true, amount: 50 }];
  assert.ok(
    !loadsHtml({ route, plan: safeLoadPlan(route) }).includes("sdc-check"),
  );
});

test("loadPlan: the first row's left seat onto the pilot, its right onto the copilot", () => {
  const values = {
    "PAYLOAD STATION COUNT": 2,
    "PAYLOAD STATION NAME:1": "Pilot",
    "PAYLOAD STATION NAME:2": "Copilot",
  };
  const { loadPlan } = app(values);
  const plan = loadPlan({
    loads: [
      { name: "Row 1 Left", fuel: false, amount: 80 },
      { name: "Row 1 Right", fuel: false, amount: 70 },
    ],
  });
  assert.deepEqual(plain(plan.stations.map((s) => [s.index, s.kg])), [
    [1, 80],
    [2, 70],
  ]);
  // In either order.
  const reversed = loadPlan({
    loads: [
      { name: "Row 1 Right", fuel: false, amount: 70 },
      { name: "Row 1 Left", fuel: false, amount: 80 },
    ],
  });
  assert.deepEqual(plain(reversed.stations.map((s) => [s.index, s.kg])), [
    [1, 80],
    [2, 70],
  ]);
});

test("loadPlan: seats of no kind but a passenger's take every load, in order", () => {
  for (const names of [
    ["Seat 1", "Seat 2", "Seat 3", "Seat 4"],
    ["Left Seat", "Right Seat"],
  ]) {
    const values = { "PAYLOAD STATION COUNT": names.length };
    names.forEach((n, i) => {
      values["PAYLOAD STATION NAME:" + (i + 1)] = n;
    });
    const { kindOf, loadPlan } = app(values);
    assert.ok(names.every((n) => kindOf(n) === "passenger"));
    for (const loads of [
      ["Row 1 Left", "Row 1 Right", "Row 2 Left", "Row 2 Right"],
      ["Pilot", "Front Passenger", "Rear Left", "Rear Right"],
    ]) {
      const what = names + ": " + loads;
      const plan = loadPlan({
        loads: loads
          .slice(0, names.length)
          .map((name, i) => ({ name, fuel: false, amount: 80 - i })),
      });
      assert.deepEqual(plain(plan.unplaced), [], what);
      assert.deepEqual(
        plain(plan.stations.map((s) => [s.index, s.kg])),
        names.map((n, i) => [i + 1, 80 - i]),
        what,
      );
    }
  }
});

test("loadPlan: a C172's front seat as a row, its default pilot replaced", () => {
  const { loadPlan } = app(
    Object.assign({}, C172, { "PAYLOAD STATION WEIGHT:1": 170 }),
  );
  const plan = loadPlan({
    loads: [{ name: "Front seat", fuel: false, amount: 160 }],
  });
  assert.deepEqual(plain(plan.stations.map((s) => [s.index, s.kg])), [
    [1, 80],
    [2, 80],
  ]);
  assert.deepEqual(plain(plan.others), []);
});

test("loadPlan: rows onto the stations of their numbers, in any order", () => {
  const values = {
    "PAYLOAD STATION COUNT": 6,
    "PAYLOAD STATION NAME:1": "Pilot",
    "PAYLOAD STATION NAME:2": "Copilot",
    "PAYLOAD STATION NAME:3": "Row 1 Left",
    "PAYLOAD STATION NAME:4": "Row 1 Right",
    "PAYLOAD STATION NAME:5": "Row 2 Left",
    "PAYLOAD STATION NAME:6": "Row 2 Right",
  };
  const { loadPlan } = app(values);
  const plan = loadPlan({
    loads: [
      { name: "Pilot", fuel: false, amount: 80 },
      { name: "Row 2", fuel: false, amount: 100 },
      { name: "Row 1", fuel: false, amount: 140 },
    ],
  });
  assert.deepEqual(plain(plan.stations.map((s) => [s.index, s.kg])), [
    [1, 80],
    [3, 70],
    [4, 70],
    [5, 50],
    [6, 50],
  ]);
});

test("loadPlan: seats by their numbers, a row's third seat emptied", () => {
  let values = {
    "PAYLOAD STATION COUNT": 4,
    "PAYLOAD STATION NAME:1": "Seat 1",
    "PAYLOAD STATION NAME:2": "Seat 2",
    "PAYLOAD STATION NAME:3": "Seat 3",
    "PAYLOAD STATION NAME:4": "Seat 4",
  };
  let plan = app(values).loadPlan({
    loads: [{ name: "Seats 3 & 4", fuel: false, amount: 120 }],
  });
  assert.deepEqual(plain(plan.stations.map((s) => [s.index, s.kg])), [
    [3, 60],
    [4, 60],
  ]);
  // A bench of three: the row's weight on two of its seats, the third's
  // default occupant gone.
  values = {
    "PAYLOAD STATION COUNT": 3,
    "PAYLOAD STATION NAME:1": "Row 2 Left",
    "PAYLOAD STATION NAME:2": "Row 2 Middle",
    "PAYLOAD STATION NAME:3": "Row 2 Right",
    "PAYLOAD STATION WEIGHT:2": 170,
  };
  plan = app(values).loadPlan({
    loads: [{ name: "Row 2", fuel: false, amount: 150 }],
  });
  assert.deepEqual(plain(plan.stations.map((s) => [s.index, s.kg])), [
    [1, 75],
    [2, 0],
    [3, 75],
  ]);
  assert.deepEqual(plain(plan.others), []);
});

/**
 * What loadPlan makes of loads, each [name, kg], in an aircraft of
 * stations, by name, the one numbered own holding 170 lb: the kg of each
 * station it loads, by number, and those it empties.
 */
function seated(stations, own, loads) {
  const values = {
    "PAYLOAD STATION COUNT": stations.length,
    ["PAYLOAD STATION WEIGHT:" + own]: 170,
  };
  for (const [i, name] of stations.entries()) {
    values["PAYLOAD STATION NAME:" + (i + 1)] = name;
  }
  const plan = app(values).loadPlan({
    loads: loads.map(([name, amount]) => ({ name, fuel: false, amount })),
  });
  return plain({
    kg: plan.stations.map((s) => [s.index, s.kg]),
    others: plan.others.map((s) => s.index),
  });
}

test("loadPlan: a row planned empties only its own seats", () => {
  const rows = ["Row 2 Left", "Row 2 Right", "Row 3 Left", "Row 3 Right"];
  const rear = ["Rear Left", "Rear Right", "Aft Passenger"];
  for (const [seats, row] of [
    [rows, "Row 2"],
    [rear, "Rear seats"],
  ]) {
    assert.deepEqual(
      seated(["Pilot", "Copilot", ...seats], 5, [[row, 100]]),
      {
        kg: [
          [3, 50],
          [4, 50],
        ],
        others: [5],
      },
      row,
    );
  }
});

test("loadPlan: seats by their numbers go by row where the stations have none", () => {
  assert.deepEqual(
    seated(["Pilot", "Copilot", "Rear Left", "Rear Right", "Baggage"], 5, [
      ["Seats 1 & 2", 160],
      ["Seats 3 & 4", 100],
    ]),
    {
      kg: [
        [1, 80],
        [2, 80],
        [3, 50],
        [4, 50],
      ],
      others: [5],
    },
  );
});

test("loadPlan: passengers onto a first row's seats, the pilot's last", () => {
  const values = {
    "PAYLOAD STATION COUNT": 2,
    "PAYLOAD STATION NAME:1": "Row 1 Left",
    "PAYLOAD STATION NAME:2": "Row 1 Right",
  };
  const { loadPlan } = app(values);
  const plan = loadPlan({
    loads: [
      { name: "Passenger 1", fuel: false, amount: 80 },
      { name: "Passenger 2", fuel: false, amount: 70 },
    ],
  });
  assert.deepEqual(plain(plan.unplaced), []);
  assert.deepEqual(plain(plan.stations.map((s) => [s.index, s.kg])), [
    [1, 70],
    [2, 80],
  ]);
});

// ROUTE with 20 gallons of fuel, in litres.
const FUELLED = Object.assign({}, ROUTE, {
  loads: ROUTE.loads.concat({ name: "Fuel", fuel: true, amount: 75.708 }),
});

test("Sender: a failed send says why, and Load loads", async () => {
  const box = { route: FUELLED, sendFails: true };
  const { s, notes, values } = routeSender(box);
  await poll(s);
  assert.equal(s.status.get(), "Not sent (MSFS error)");
  assert.deepEqual(notes, ["EDAA-EDBB not sent (MSFS error)"]);

  // Load sets the fuel and payload, reads them back and says so.
  await s.loadNewest();
  assert.ok(Math.abs(values["FUEL TANK LEFT MAIN QUANTITY"] - 10) < 1e-3);
  assert.ok(
    Math.abs(values["PAYLOAD STATION WEIGHT:1"] - 80 * 2.20462262) < 1e-9,
  );
  assert.match(s.loadStatus.get(), /^Loaded at 01:00Z: fuel 75\.7 L/);
  assert.equal(notes.at(-1), "Fuel and payload of EDAA-EDBB loaded");
});

test("Sender: Load loads at once, also while a send is not done, once a tap", async () => {
  const box = { route: FUELLED, sendHangs: true };
  const { s, values } = routeSender(box);
  await poll(s);
  assert.deepEqual(box.sent, []);
  assert.equal(s.canLoad.get(), true);
  const loading = s.loadNewest();
  assert.equal(s.loadStatus.get(), "Loading…");
  assert.equal(s.loadMark.get(), "busy");
  // Tapped again meanwhile: nothing more.
  assert.equal(s.loadNewest(), loading);
  await loading;
  assert.ok(Math.abs(values["FUEL TANK LEFT MAIN QUANTITY"] - 10) < 1e-3);
  assert.match(s.loadStatus.get(), /^Loaded at 01:00Z/);
  assert.equal(s.loadMark.get(), "ok");
  assert.notEqual(s.loadNewest(), loading);
});

test("Sender: a SimVar refused or not answered, the rest is loaded and read back", async () => {
  // The sets' 10 s are up at once.
  const box = {
    route: FUELLED,
    refused: ["FUEL TANK LEFT MAIN QUANTITY"],
    slow: ["PAYLOAD STATION WEIGHT:1"],
    timers: [15000, 1000, 10000],
  };
  const { s, notes, values, logged } = routeSender(box);
  await poll(s);
  await s.loadNewest();
  assert.ok(Math.abs(values["FUEL TANK RIGHT MAIN QUANTITY"] - 10) < 1e-3);
  assert.match(
    s.loadStatus.get(),
    /the aircraft holds 37\.9 L .* of fuel, not the 75\.7 L .* set.*payload not taken by Pilot/,
  );
  // It starts with "Loaded at" too: its dot tells.
  assert.match(s.loadStatus.get(), /^Loaded at /);
  assert.equal(s.loadMark.get(), "warn");
  assert.equal(
    notes.at(-1),
    "Fuel and payload of EDAA-EDBB only partly loaded",
  );
  const errors = logged.error.join("\n");
  assert.match(errors, /FUEL TANK LEFT MAIN QUANTITY not set: refused/);
  assert.match(errors, /PAYLOAD STATION WEIGHT:1 not set: no answer in 10 s/);
});

test("loadPlan: fuel into the tanks of the modular fuel system by their capacity", () => {
  const values = Object.assign({}, C172, {
    "NEW FUEL SYSTEM": 1,
    "FUELSYSTEM TANK CAPACITY:1": 30,
    "FUELSYSTEM TANK CAPACITY:3": 10,
    // Past the tanks looked at.
    "FUELSYSTEM TANK CAPACITY:21": 50,
  });
  const { loadPlan } = app(values);
  const plan = plain(
    loadPlan({
      fuelUnit: "L",
      loads: [{ name: "Fuel", fuel: true, amount: 20 * 3.785411784 }],
    }),
  );
  assert.equal(plan.fuel.capacity, 40);
  assert.deepEqual(
    plan.fuel.tanks.map((t) => [t.simvar, Math.round(t.gallons * 1000) / 1000]),
    [
      ["FUELSYSTEM TANK QUANTITY:1", 15],
      ["FUELSYSTEM TANK QUANTITY:3", 5],
    ],
  );
});

test("Sender: a new flight shows the fuel and payload in its aircraft at once", async () => {
  const box = { route: FUELLED };
  const { s, values } = routeSender(box);
  await poll(s);
  assert.deepEqual(plain(s.details.get().plan.stations.map((st) => st.name)), [
    "Pilot",
  ]);

  // Another aircraft, with no seat for the pilot and one tank, whose
  // facilities the sim takes long to find.
  box.state = 1;
  await poll(s);
  Object.assign(values, {
    "PAYLOAD STATION COUNT": 1,
    "PAYLOAD STATION NAME:1": "Baggage",
    "FUEL TANK RIGHT MAIN CAPACITY": 0,
  });
  box.held = new Promise(() => {});
  box.state = 3;
  await poll(s);
  const plan = s.details.get().plan;
  assert.deepEqual(plain(plan.stations), []);
  assert.deepEqual(plain(plan.unplaced), ["Pilot"]);
  assert.equal(plan.fuel.tanks.length, 1);
});

test("Sender: the fuel and payload shown follow the aircraft's on the ground", async () => {
  const box = { route: FUELLED };
  const { s, values, logged } = routeSender(box);
  await poll(s);
  assert.deepEqual(plain(s.details.get().plan.unplaced), []);

  // Changed in its Mass & balance: as Load would load them now.
  Object.assign(values, {
    "PAYLOAD STATION COUNT": 1,
    "PAYLOAD STATION NAME:1": "Baggage",
  });
  await poll(s);
  assert.deepEqual(plain(s.details.get().plan.unplaced), ["Pilot"]);

  // Not in the air, where Load loads nothing.
  values["SIM ON GROUND"] = 0;
  values["PAYLOAD STATION COUNT"] = 4;
  await poll(s);
  assert.deepEqual(plain(s.details.get().plan.unplaced), ["Pilot"]);
  values["SIM ON GROUND"] = 1;
  await poll(s);
  assert.deepEqual(plain(s.details.get().plan.unplaced), []);

  // An aircraft that can't be read is logged as the route is shown, not
  // with each answer.
  Object.defineProperty(values, "PAYLOAD STATION COUNT", {
    get: () => {
      throw new Error("no stations");
    },
  });
  const told = () =>
    logged.error.filter((l) => /fuel and payload: .*no stations/.test(l))
      .length;
  box.route = Object.assign({}, FUELLED, { id: "other" });
  await poll(s);
  const first = told();
  assert.ok(first > 0);
  await poll(s);
  assert.equal(told(), first);
  assert.deepEqual(plain(s.details.get().plan.stations), []);
});

test("Sender: Load in the air loads nothing, and says so", async () => {
  const box = { route: FUELLED, g1000: true };
  const { s, values } = routeSender(box);
  await poll(s);
  values["SIM ON GROUND"] = 0;
  await s.loadNewest();
  assert.equal(
    s.loadStatus.get(),
    "Fuel and payload can only be loaded on the ground",
  );
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], undefined);
  assert.equal(values["PAYLOAD STATION WEIGHT:1"], undefined);
});

test("totalMass: the aircraft's mass of now and its maximum, in whole kg", () => {
  const values = {
    "TOTAL WEIGHT": 1121.4 * LBS,
    // Rounded, not cut off, as the mass is.
    "MAX GROSS WEIGHT": 1199.6 * LBS,
  };
  const { totalMass, massHtml } = app(values);
  assert.deepEqual(plain(totalMass()), { kg: 1121, maxKg: 1200 });
  assert.equal(
    massHtml(totalMass()),
    "The aircraft now weighs 1,121 kg, 79 kg below maximum",
  );

  // Above the maximum in red; at it, as shown, not.
  values["TOTAL WEIGHT"] = 1200.4 * LBS;
  assert.equal(
    massHtml(totalMass()),
    "The aircraft now weighs 1,200 kg, at maximum",
  );
  values["TOTAL WEIGHT"] = 1250 * LBS;
  assert.equal(
    massHtml(totalMass()),
    sdcAlert("The aircraft now weighs 1,250 kg, 50 kg above maximum", true),
  );

  // No maximum: the mass alone, never red.
  for (const none of [0, -5, NaN, Infinity, null, "x"]) {
    values["MAX GROSS WEIGHT"] = none;
    assert.deepEqual(plain(totalMass()), { kg: 1250, maxKg: 0 }, String(none));
    assert.equal(massHtml(totalMass()), "The aircraft now weighs 1,250 kg");
  }

  // No mass: nothing.
  for (const none of [0, -5, NaN, Infinity, null, "x"]) {
    values["TOTAL WEIGHT"] = none;
    assert.equal(totalMass(), null, String(none));
  }
  assert.equal(massHtml(null), "");
});

test("Sender: after Load, what the aircraft weighs now, until what loading said goes", async () => {
  const box = { route: FUELLED };
  const { s, values, logged } = routeSender(box);
  Object.assign(values, {
    "TOTAL WEIGHT": 1000 * LBS,
    "MAX GROSS WEIGHT": 1100 * LBS,
  });
  await poll(s);
  // Not before a load.
  s.weigh();
  assert.equal(s.mass.get(), null);

  await s.loadNewest();
  assert.match(s.loadStatus.get(), /^Loaded at/);
  assert.deepEqual(plain(s.mass.get()), { kg: 1000, maxKg: 1100 });
  // As it changes, e.g. as fuel burns, by tick.
  values["TOTAL WEIGHT"] = 990 * LBS;
  s.weigh();
  assert.deepEqual(plain(s.mass.get()), { kg: 990, maxKg: 1100 });
  // Not in the menus, before the flight is seen left.
  box.state = 1;
  s.weigh();
  assert.equal(s.mass.get(), null);
  box.state = 3;
  s.weigh();
  assert.deepEqual(plain(s.mass.get()), { kg: 990, maxKg: 1100 });
  // Not set again while the same.
  let sets = 0;
  const set = s.mass.set;
  s.mass.set = (v) => {
    sets++;
    set(v);
  };
  values["TOTAL WEIGHT"] = 990.2 * LBS;
  s.weigh();
  assert.equal(sets, 0);
  s.mass.set = set;
  // Nothing where the sim says nothing.
  values["TOTAL WEIGHT"] = 0;
  s.weigh();
  assert.equal(s.mass.get(), null);
  values["TOTAL WEIGHT"] = 990 * LBS;
  s.weigh();
  assert.notEqual(s.mass.get(), null);

  // Loading again: not until it's read back.
  const loading = s.loadNewest();
  assert.equal(s.mass.get(), null);
  await loading;
  assert.deepEqual(plain(s.mass.get()), { kg: 990, maxKg: 1100 });

  // Other loads planned: what loading said goes, and the mass with it.
  box.route = Object.assign({}, FUELLED, {
    id: "other",
    loads: [{ name: "Pilot", fuel: false, amount: 90 }],
  });
  await poll(s);
  assert.equal(s.loadStatus.get(), "");
  s.weigh();
  assert.equal(s.mass.get(), null);

  // The flight left: what loading said stays, the mass doesn't.
  await s.loadNewest();
  assert.notEqual(s.mass.get(), null);
  box.state = 1;
  await poll(s);
  assert.match(s.loadStatus.get(), /^Loaded at/);
  assert.equal(s.mass.get(), null);
  // Nor in the next, maybe in another aircraft, before it is seen.
  box.state = 3;
  s.weigh();
  assert.equal(s.mass.get(), null);

  // A SimVar that fails is logged, never in Load's way.
  await poll(s);
  await poll(s);
  Object.defineProperty(values, "TOTAL WEIGHT", {
    get: () => {
      throw new Error("no such SimVar");
    },
  });
  await s.loadNewest();
  assert.match(s.loadStatus.get(), /^Loaded at/);
  assert.equal(s.mass.get(), null);
  // Once a load, though read each second.
  s.weigh();
  s.weigh();
  const failed = () =>
    logged.error.filter((e) => /mass: no such SimVar/.test(e)).length;
  assert.equal(failed(), 1);
  await s.loadNewest();
  assert.equal(failed(), 2);

  // Nor does a failure to show it, logged as well.
  Object.defineProperty(values, "TOTAL WEIGHT", { value: 990 * LBS });
  const set2 = s.mass.set;
  s.mass.set = (v) => {
    set2(v);
    throw new Error("not shown");
  };
  await s.loadNewest();
  assert.match(s.loadStatus.get(), /^Loaded at/);
  assert.equal(logged.error.filter((e) => /mass: not shown/.test(e)).length, 1);
  s.mass.set = set2;
});

test("Sender: tick weighs the aircraft each second while weighing", () => {
  const { s, values } = sender();
  values["TOTAL WEIGHT"] = 800 * LBS;
  s.tick();
  assert.equal(s.mass.get(), null);
  s.loader.weighing = true;
  s.tick();
  assert.deepEqual(plain(s.mass.get()), { kg: 800, maxKg: 0 });
});

test("loadSaidHtml: a bar and only part of the fuel where the aircraft holds less than planned, in every unit; more said as more, without a bar", () => {
  const { loadSaidHtml, fuelText } = app();
  const said = (text) => {
    const html = loadSaidHtml("warn", text);
    const width = /data-w="([^"]*)"/.exec(html);
    return [
      html
        .replace(/<[^>]*>/g, "|")
        .replace(/\|+/g, "|")
        .replace(/\u00a0/g, " "),
      width ? width[1] : "no bar",
    ];
  };
  // As loadedParts says it of an aircraft that keeps its own fuel.
  const kept = (held, set, unit) =>
    "Loaded at 14:32Z: the aircraft holds " +
    fuelText(held, unit, 6, true) +
    " of fuel, not the " +
    fuelText(set, unit, 6, true) +
    " set: it may manage its fuel itself; payload on 3 stations";
  const PART =
    "|Loaded at 14:32Z: only part of the fuel, the aircraft may manage its fuel itself; payload on 3 stations.|Aboard |";
  for (const [unit, aboard, width] of [
    ["L", "75.7 L| of 140.1 L planned|", "54.03"],
    ["USG", "20.0 gal| of 37.0 gal planned|", "54.05"],
    // A unit of two words.
    ["IG", "16.7 imp gal| of 30.8 imp gal planned|", "54.22"],
    ["kg", "54.4 kg| of 100.7 kg planned|", "54.02"],
    ["lb", "120.0 lb| of 222.0 lb planned|", "54.05"],
  ]) {
    assert.deepEqual(said(kept(20, 37, unit)), [PART + aboard, width], unit);
  }
  // More than was set isn't a part of it: no bar, which would be full.
  const MORE =
    "|Loaded at 14:32Z: more fuel than planned, the aircraft may manage its fuel itself; payload on 3 stations.|Aboard |";
  for (const [unit, aboard] of [
    ["L", "199.9 L|, planned 140.1 L|"],
    ["IG", "44.0 imp gal|, planned 30.8 imp gal|"],
  ]) {
    assert.deepEqual(
      said(kept(52.8, 37, unit)),
      [MORE + aboard, "no bar"],
      unit,
    );
  }
  // The same by what is shown: the sentence as it is.
  const same = kept(37.01, 37, "L");
  assert.deepEqual(said(same), ["|" + same + "|", "no bar"]);
  // Tanks too small for the plan.
  const full = (unit) =>
    "Loaded at 14:32Z: fuel " +
    fuelText(40, unit, 6, true) +
    ", all its tanks hold, not the " +
    fuelText(60, unit, 6, true) +
    " planned; payload on 3 stations";
  const FULL =
    "|Loaded at 14:32Z: only part of the fuel, its tanks are full; payload on 3 stations.|Aboard |";
  assert.deepEqual(said(full("L")), [
    FULL + "151.4 L| of 227.1 L planned|",
    "66.67",
  ]);
  assert.deepEqual(said(full("IG")), [
    FULL + "33.3 imp gal| of 50.0 imp gal planned|",
    "66.60",
  ]);
  // Anything else as it is, after its mark.
  assert.deepEqual(said("Loaded at 14:32Z: fuel 140.0 L (37.0 gal)"), [
    "|Loaded at 14:32Z: fuel 140.0 L (37.0 gal)|",
    "no bar",
  ]);
});

test("loadsHtml: a payload as the route plans it, not as the sim holds it", () => {
  // Read back as pounds after Load: 82 kg are 180.8 lb.
  const values = Object.assign({}, C172, {
    "PAYLOAD STATION WEIGHT:1": 82 * LBS,
  });
  const { loadPlan, loadsHtml } = app(values);
  const html = (kg) => {
    const route = {
      fuelUnit: "L",
      loads: [{ name: "Pilot", fuel: false, amount: kg }],
    };
    return loadsHtml({ route, plan: loadPlan(route) });
  };
  assert.match(html(82), /<td>Pilot<\/td><td>82 kg<\/td>/);
  // To a tenth, e.g. 180 lb as kg, never cut off to the kg below.
  assert.match(html(180 / LBS), /<td>Pilot<\/td><td>81\.6 kg<\/td>/);
});

test("loadedText: more fuel than the tanks hold, and a payload without a seat", () => {
  const values = Object.assign({}, C172, { "E:ZULU TIME": 3600 });
  const { loadPlan, loadedText } = app(values);
  const plan = loadPlan({
    fuelUnit: "L",
    loads: [
      { name: "Fuel", fuel: true, amount: 200 },
      { name: "Dog", fuel: false, amount: 5 },
    ],
  });
  for (const t of plan.fuel.tanks) {
    values[t.simvar] = t.gallons;
  }
  const loaded = loadedText(plan);
  assert.equal(loaded.ok, false);
  assert.equal(
    loaded.text,
    "Loaded at 01:00Z: fuel 151.4 L (40.0 gal), all its tanks hold, not the" +
      " 200.0 L (52.8 gal) planned; no seat for Dog",
  );
});

test("loadedText: a payload without a seat alone isn't all loaded, and assumed litres are said", () => {
  const loaded = (route) => {
    const values = Object.assign({}, C172, { "E:ZULU TIME": 3600 });
    const { loadPlan, loadedText } = app(values);
    const plan = loadPlan(route);
    for (const t of plan.fuel.tanks) {
      values[t.simvar] = t.gallons;
    }
    return plain(loadedText(plan));
  };
  const fuel = { name: "Fuel", fuel: true, amount: 100 };
  const dog = { name: "Dog", fuel: false, amount: 5 };
  assert.deepEqual(loaded({ fuelUnit: "L", loads: [fuel, dog] }), {
    text: "Loaded at 01:00Z: fuel 100.0 L (26.4 gal); no seat for Dog",
    ok: false,
  });
  assert.match(
    loaded({ fuelUnitAssumed: true, loads: [fuel] }).text,
    /; fuel assumed litres: /,
  );
});

test("stationPlan: a payload's amount as a number, none for no number", () => {
  const { loadPlan } = app(Object.assign({}, C172));
  const plan = loadPlan({
    fuelUnit: "L",
    loads: [
      { name: "Pilot", fuel: false, amount: "80" },
      { name: "Front seats", fuel: false, amount: null },
      { name: "Baggage", fuel: false, amount: "heavy" },
    ],
  });
  assert.deepEqual(plain(plan.stations.map((st) => [st.index, st.kg])), [
    [1, 80],
    [2, 0],
    [4, 0],
  ]);
  assert.deepEqual(plain(plan.unplaced), []);
});

test("Sender: a load whose flight was left while read back says nothing", async () => {
  const box = { route: ROUTE };
  const { s, notes } = routeSender(box);
  await poll(s);
  notes.length = 0;
  let took = 0;
  s.loader.took = () => took++;
  const loading = s.loadNewest();
  assert.equal(s.loadStatus.get(), "Loading…");
  s.leaveFlight();
  await loading;
  assert.equal(s.loadStatus.get(), "");
  assert.equal(s.mass.get(), null);
  assert.deepEqual(notes, []);
  // Nor is what the aircraft holds the next flight's record.
  assert.equal(s.loader.runs, 0);
  assert.equal(took, 0);

  // So too a load again.
  const again = routeSender({ route: ROUTE });
  await poll(again.s);
  let tookAgain = 0;
  again.s.loader.took = () => tookAgain++;
  const plan = again.s.details.get().plan;
  const run = again.s.loader.loadAgain(ROUTE, plan, again.s.flight);
  again.s.leaveFlight();
  assert.equal(await run, "");
  await settle();
  assert.equal(again.s.loader.runs, 0);
  assert.equal(tookAgain, 0);
  // In its flight, it is.
  await poll(again.s);
  const next = again.s.loader.loadAgain(ROUTE, plan, again.s.flight);
  assert.match(await next, /^Fuel and payload loaded again at /);
  await settle();
  assert.equal(again.s.loader.runs, 1);
  assert.equal(tookAgain, 1);
});

test("Sender: Load that sends nothing leaves the record of the fuel and payload alone: no tanks or seats, or the aircraft can't be read", async () => {
  const box = { route: ROUTE };
  const { s, notes, values } = routeSender(box);
  await poll(s);
  notes.length = 0;
  let took = 0;
  const take = s.loader.took;
  s.loader.took = () => {
    took++;
    take();
  };
  // The record of the fuel and payload, as the set-up takes it.
  const record = s.setup.takeLoads();
  // ROUTE plans no fuel; without seats there is nothing to load.
  values["PAYLOAD STATION COUNT"] = 0;
  await s.loadNewest();
  assert.equal(
    s.loadStatus.get(),
    "This aircraft has no tanks or seats to load SkyDemon's into",
  );
  assert.equal(s.loader.runs, 0);
  assert.equal(took, 0);
  assert.equal(s.setup.loads, record);
  assert.deepEqual(notes, []);

  // Its plan can't be read.
  Object.defineProperty(values, "PAYLOAD STATION COUNT", {
    get: () => {
      throw new Error("no stations");
    },
    configurable: true,
  });
  await s.loadNewest();
  assert.equal(s.loadStatus.get(), "Not loaded (the aircraft can't be read)");
  assert.equal(s.loader.runs, 0);
  assert.equal(took, 0);
  assert.equal(s.setup.loads, record);
  assert.deepEqual(notes, [
    "Fuel and payload not loaded (the aircraft can't be read)",
  ]);
});

test("Sender: Load isn't offered for a route whose lookup ends while the answer can't be read", async () => {
  let found;
  const box = {
    route: NAV_ROUTE,
    held: new Promise((resolve) => {
      found = resolve;
    }),
  };
  const { s } = routeSender(box);
  await poll(s);
  assert.equal(s.canLoad.get(), false);
  box.fetch = UNREADABLE;
  await poll(s);
  delete box.held;
  found();
  await settle();
  assert.equal(s.details.get().route.id, NAV_ROUTE.id);
  assert.equal(s.canLoad.get(), false);
  delete box.fetch;
  await poll(s);
  assert.equal(s.canLoad.get(), true);
});

test("taxiCheck: the fuel and payload held against SkyDemon's, as the aircraft check tells them apart", () => {
  const values = Object.assign({}, C172, {
    "FUEL TANK LEFT MAIN QUANTITY": 10,
    "FUEL TANK RIGHT MAIN QUANTITY": 10,
    "PAYLOAD STATION WEIGHT:1": 80 * 2.20462262,
    "PAYLOAD STATION WEIGHT:2": 80 * 2.20462262,
  });
  const { taxiCheck, safeLoadPlan } = app(values);
  const route = Object.assign({}, NAV_ROUTE, {
    performance: { taxiFuel: 4 },
  });
  const check = () => plain(taxiCheck(route, safeLoadPlan(route)));
  assert.deepEqual(check(), []);
  // Up to the taxi fuel burnt is as planned; more is said, in the
  // route's unit.
  values["FUEL TANK LEFT MAIN QUANTITY"] = 9.5;
  assert.deepEqual(check(), []);
  // A little more, within 2 % of what is left after the taxi fuel.
  values["FUEL TANK LEFT MAIN QUANTITY"] = 8.8;
  assert.deepEqual(check(), []);
  values["FUEL TANK LEFT MAIN QUANTITY"] = 8.5;
  assert.deepEqual(check(), ["Fuel 70.0 L, planned 75.7 L"]);
  // More than planned, by more than 2 %.
  values["FUEL TANK LEFT MAIN QUANTITY"] = 10.3;
  assert.deepEqual(check(), []);
  values["FUEL TANK LEFT MAIN QUANTITY"] = 11;
  assert.equal(check().length, 1);
  values["FUEL TANK LEFT MAIN QUANTITY"] = 10;
  // The payload of the stations planned, all together.
  values["PAYLOAD STATION WEIGHT:2"] = 0;
  assert.deepEqual(check(), ["Payload 80 kg, planned 160 kg"]);
  values["PAYLOAD STATION WEIGHT:2"] = 78 * 2.20462262;
  assert.deepEqual(check(), []);
  // Fuel in assumed litres isn't compared.
  values["FUEL TANK LEFT MAIN QUANTITY"] = 0;
  assert.deepEqual(
    plain(
      taxiCheck(
        Object.assign({}, route, { fuelUnitAssumed: true }),
        safeLoadPlan(Object.assign({}, route, { fuelUnitAssumed: true })),
      ),
    ),
    [],
  );
});

test("taxiCheck: full tanks agree with a plan of more than they hold", () => {
  // 87 gal, of the 92 of SkyDemon's C182T.
  const values = Object.assign({}, C172);
  for (const side of ["LEFT", "RIGHT"]) {
    values["FUEL TANK " + side + " MAIN CAPACITY"] = 43.5;
    values["FUEL TANK " + side + " MAIN QUANTITY"] = 43.5;
  }
  const { taxiCheck, safeLoadPlan } = app(values);
  const route = {
    fuelUnit: "L",
    loads: [{ name: "Fuel", fuel: true, amount: 92 * 3.785411784 }],
  };
  assert.deepEqual(plain(taxiCheck(route, safeLoadPlan(route))), []);
});

test("Sender: taxiing out, the fuel and payload are checked once a flight, also with the set-up off", async () => {
  const box = { route: Object.assign({}, NAV_ROUTE, { cockpitSetup: false }) };
  const { s, values, notes, logged } = cockpitSender(box);
  await poll(s);
  const warn = "Fuel 0.0 L, planned 75.7 L; payload 0 kg, planned 160 kg";
  // Standing or slow, nothing.
  s.checkTaxi();
  values["GROUND VELOCITY"] = 5;
  s.checkTaxi();
  assert.equal(s.taxiStatus.get(), "");
  values["GROUND VELOCITY"] = 8;
  s.checkTaxi();
  assert.equal(s.taxiStatus.get(), warn);
  assert.equal(notes[notes.length - 1], beforeTakeoff(warn));
  // Once.
  const n = notes.length;
  s.checkTaxi();
  assert.equal(notes.length, n);
  // A new flight checks again, and says nothing where they agree.
  box.state = 1;
  await poll(s);
  assert.equal(s.taxiStatus.get(), "");
  box.state = 3;
  box.route = NAV_ROUTE;
  values["GROUND VELOCITY"] = 0;
  await poll(s);
  values["GROUND VELOCITY"] = 8;
  s.checkTaxi();
  assert.equal(s.taxiStatus.get(), "");
  assert.match(
    logged.log.join("\n"),
    /taxiing out: fuel and payload as planned/,
  );

  // Nor in the next flight before its first answer: the route of the
  // flight before, still kept, may be of another aircraft.
  box.route = Object.assign({}, NAV_ROUTE, { cockpitSetup: false });
  await poll(s);
  s.startFlight();
  values["GROUND VELOCITY"] = 8;
  s.checkTaxi();
  assert.equal(s.taxiStatus.get(), "");
  assert.equal(s.taxiChecked, false);

  // Not once the aircraft has flown, nor away from the start.
  for (const [seen, where] of [
    [true, {}],
    [false, { "PLANE LONGITUDE": 6 }],
  ]) {
    const b = { route: Object.assign({}, NAV_ROUTE, { cockpitSetup: false }) };
    const t = cockpitSender(b);
    await poll(t.s);
    Object.assign(t.values, { "GROUND VELOCITY": 8 }, where);
    t.s.seen.flew = seen;
    t.s.checkTaxi();
    assert.equal(t.s.taxiStatus.get(), "");
  }
});

/** NAV_ROUTE with gallons of fuel alone, by id, saved n minutes later. */
function fuelRoute(id, gallons, n = 0) {
  return Object.assign({}, NAV_ROUTE, {
    id,
    savedAt: NAV_ROUTE.savedAt + n * 60000,
    loads: [{ name: "Fuel", fuel: true, amount: gallons * 3.785411784 }],
  });
}

/**
 * A sender of box that taxies out with 10 gal aboard, 30 planned, and the
 * warning of it: look is a second of the tracker's and the check's.
 */
async function warnedTaxiing(box) {
  box.route = fuelRoute("n", 30);
  const t = cockpitSender(box, { "ENG COMBUSTION:1": 1 });
  summedTanks(t.values, 5);
  const look = () => {
    t.values["E:ZULU TIME"] += 1;
    t.s.tracker.tick(null);
    t.s.checkTaxi();
  };
  await poll(t.s);
  t.values["GROUND VELOCITY"] = 8;
  look();
  assert.equal(t.s.taxiStatus.get(), "Fuel 37.9 L, planned 113.6 L");
  const warnings = () =>
    t.notes.filter((n) => n.startsWith("Before takeoff: ")).length;
  assert.equal(warnings(), 1);
  return Object.assign(t, { look, warnings });
}

test("Sender: the warning of the fuel and payload taxiing out goes once they are loaded, or follows a load only partly taken, without another notification", async () => {
  const box = {};
  const t = await warnedTaxiing(box);
  // One tank refuses: the line says what the aircraft holds now.
  box.refused = ["FUEL TANK LEFT MAIN QUANTITY"];
  t.s.loadNewest();
  await settle();
  t.look();
  assert.match(t.s.loadStatus.get(), /fuel/);
  assert.equal(t.s.taxiStatus.get(), "Fuel 75.7 L, planned 113.6 L");
  assert.equal(t.warnings(), 1);
  // Loaded, still taxiing: it goes, and so does the offer to load.
  box.refused = [];
  t.s.loadNewest();
  await settle();
  t.look();
  t.s.refreshPage();
  assert.equal(t.s.taxiStatus.get(), "");
  assert.equal(t.s.page.get().load, null);
  // Nor does it come back by itself, e.g. as the fuel burns.
  summedTanks(t.values, 5);
  t.look();
  assert.equal(t.s.taxiStatus.get(), "");
  assert.equal(t.warnings(), 1);
});

test("Sender: a route saved again with its fuel as before doesn't bring the warning of fuel burnt since", async () => {
  const box = { route: fuelRoute("a", 30) };
  const t = cockpitSender(box, { "ENG COMBUSTION:1": 1 });
  summedTanks(t.values, 15);
  const look = () => {
    t.values["E:ZULU TIME"] += 1;
    t.s.tracker.tick(null);
    t.s.checkTaxi();
  };
  await poll(t.s);
  t.values["GROUND VELOCITY"] = 8;
  look();
  assert.equal(t.s.taxiChecked, true);
  summedTanks(t.values, 14.5);
  box.route = Object.assign(fuelRoute("b", 30, 1), {
    points: NAV_ROUTE.points.map((p) =>
      Object.assign({}, p, p.levelFt ? { levelFt: 6500 } : {}),
    ),
  });
  await poll(t.s);
  look();
  assert.equal(t.s.details.get().route.id, "b");
  assert.equal(t.s.taxiStatus.get(), "");
});

test("Sender: the warning of the fuel and payload taxiing out follows the route's, saved again in SkyDemon, without another notification", async () => {
  const box = {};
  const t = await warnedTaxiing(box);
  // Saved again with what the aircraft holds.
  box.route = fuelRoute("n1", 10, 1);
  await poll(t.s);
  t.look();
  assert.equal(t.s.details.get().route.id, "n1");
  assert.equal(t.s.taxiStatus.get(), "");
  // And with other fuel: said, not notified again.
  box.route = fuelRoute("n2", 20, 2);
  await poll(t.s);
  t.look();
  assert.equal(t.s.taxiStatus.get(), "Fuel 37.9 L, planned 75.7 L");
  assert.equal(t.warnings(), 1);
  // Another route, starting elsewhere: none of it.
  box.route = Object.assign(fuelRoute("n3", 30, 3), {
    points: NAV_ROUTE.points.map((p) => Object.assign({}, p, { lat: 51 })),
  });
  await poll(t.s);
  t.look();
  assert.equal(t.s.taxiStatus.get(), "");
  assert.equal(t.warnings(), 1);
});

test("Sender: the warning of the fuel and payload taxiing out goes with the takeoff", async () => {
  const t = await warnedTaxiing({});
  Object.assign(t.values, {
    "SIM ON GROUND": 0,
    "GROUND VELOCITY": 90,
    "PLANE ALT ABOVE GROUND": 1000,
  });
  for (const lon of [7.01, 7.2, 7.5]) {
    t.values["PLANE LONGITUDE"] = lon;
    t.look();
    await poll(t.s);
  }
  assert.equal(t.s.setupFlew(), true);
  assert.equal(t.s.taxiStatus.get(), "");
  assert.equal(t.warnings(), 1);
});

test("Sender: taxiing out while a load is in flight, the fuel and payload are checked once it ended", async () => {
  const box = { route: fuelRoute("n", 30) };
  const t = cockpitSender(box, { "ENG COMBUSTION:1": 1 });
  summedTanks(t.values, 5);
  await poll(t.s);
  t.values["GROUND VELOCITY"] = 8;
  const loading = t.s.loadNewest();
  summedTanks(t.values, 5);
  t.s.checkTaxi();
  assert.equal(t.s.taxiChecked, false);
  summedTanks(t.values, 15);
  await loading;
  await settle();
  t.s.checkTaxi();
  assert.equal(t.s.taxiChecked, true);
  assert.equal(t.s.taxiStatus.get(), "");
});

test("Sender: the live log's tick checks the fuel and payload taxiing out", () => {
  const box = { route: null, timers: [] };
  const { s } = routeSender(box);
  let checked = 0;
  s.checkTaxi = () => checked++;
  s.tick();
  assert.equal(checked, 1);
});

test("Sender: Load fuel and payload where the cockpit set-up is off, didn't load them or won't, with why", () => {
  const { s, values } = talking({});
  const why = () => {
    s.refreshPage();
    return s.page.get().load;
  };
  // What loads them by itself instead: Load isn't needed.
  const later = () => {
    assert.equal(why(), null);
    return s.page.get().later;
  };
  const NOT = "Not loaded by the cockpit set-up";
  s.route = ROUTE;
  assert.equal(why(), null, "can't load");
  s.canLoad.set(true);
  assert.equal(why(), NOT);
  s.route = null;
  assert.equal(why(), null, "no route");
  s.route = ROUTE;

  // About to be set up by the app: not yet.
  s.pending = { id: "r", auto: true };
  s.setupFor = "r";
  assert.equal(why(), null, "sent by itself, to be set up");
  s.setupFor = null;
  assert.equal(why(), NOT, "sent without a set-up");
  s.pending = null;
  s.setupHeld = { id: "r", result: null };
  assert.equal(why(), null, "held back for its points");
  s.setupHeld = { id: "older", result: null };
  assert.equal(why(), NOT);
  s.setupHeld = null;
  s.setup.waiting = { route: ROUTE, departure: null, fixes: [] };
  assert.equal(why(), null, "waiting for the avionics' power");
  s.setup.over = true;
  assert.equal(
    why(),
    NOT + ": it set up for an earlier route in this flight",
    "done in this flight",
  );
  // Until what it put in is read back, see saySetup.
  s.setupsRunning = 1;
  assert.equal(why(), null, "running");
  s.setupsRunning = 0;
  s.setup.over = false;
  // A route plugin's, before the aircraft has flown, by its name.
  s.avionics = "G1000";
  assert.equal(later(), "The G1000 loads them at the route's start");
  // Unless their own switch is off.
  s.loadsSwitch.on.set(false);
  s.loadsSwitch.changed(false);
  assert.equal(why(), NOT + ": left to you, as their switch is off");
  s.loadsSwitch.on.set(true);
  s.loadsSwitch.changed(true);
  assert.equal(later(), "The G1000 loads them at the route's start");
  s.setupsRunning = 1;
  assert.equal(later(), "The G1000 loads them at the route's start");
  s.setupsRunning = 0;
  s.avionics = false;
  s.setup.on = false;
  assert.equal(why(), NOT, "off");
  s.setup.on = true;
  s.setup.waiting = { route: Object.assign({}, ROUTE, { id: "o" }) };
  assert.equal(why(), NOT, "another route waiting");
  s.setup.waiting = null;
  // The app's own, for a route that waits for the aircraft at its start,
  // with how far away that is, the aircraft's position known.
  s.waiting = { start: true };
  s.lastId = "r";
  assert.equal(why(), NOT, "no position");
  values["PLANE LATITUDE"] = 50;
  values["PLANE LONGITUDE"] = 7.5;
  assert.equal(later(), "Loads at the route's start \u00b7 19 NM away");
  // Also of one that waits for nothing: it sets up anew after the move
  // there. Near its start, only what waits for it.
  s.waiting = null;
  assert.equal(why(), NOT, "not decided on in this flight yet");
  s.decidedFor = "r";
  assert.equal(later(), "Loads at the route's start \u00b7 19 NM away");
  s.waiting = { start: true };
  values["PLANE LONGITUDE"] = 7.05;
  assert.equal(later(), "Loads at the route's start \u00b7 1.9 NM away");
  s.lastId = "older";
  assert.equal(why(), NOT, "another route's wait");
  s.lastId = "r";
  s.waiting = { position: true };
  assert.equal(why(), NOT, "waiting for the position only");
  s.waiting = null;

  // Set up: by what its lines say, the app's own for this route or a
  // route plugin's while it loads the routes.
  s.setupStatus.set("Cockpit set 01:00Z: ALT 4500");
  s.setupShownFor = "r";
  for (const [lines, said] of [
    [["Fuel and payload, SkyDemon's: fuel 75.7 L (20.0 gal)"], null],
    [
      ["Heading bug 090°: …", "Fuel and payload not loaded: the engines run"],
      "Fuel and payload not loaded: the engines run",
    ],
    [
      ["Fuel and payload only partly loaded: fuel 10.0 L"],
      "Fuel and payload only partly loaded: fuel 10.0 L",
    ],
    [
      [
        "Fuel and payload, SkyDemon's: payload on 2 stations",
        "Fuel not loaded: its unit unknown, assumed litres",
      ],
      "Fuel not loaded: its unit unknown, assumed litres",
    ],
    [["Heading bug 090°: …"], NOT],
    [[], NOT],
  ]) {
    s.setupLines.set(lines);
    assert.equal(why(), said, lines.join("; "));
  }
  // Off, whatever it did.
  s.setupLines.set(["Fuel and payload, SkyDemon's: fuel 75.7 L (20.0 gal)"]);
  s.setupSwitch.on.set(false);
  assert.equal(why(), "Cockpit set-up is off");
  // As the switch is turned, at once.
  s.setupSwitch.on.set(true);
  s.setupSwitch.changed(true);
  assert.equal(s.page.get().load, null);
  s.setupSwitch.on.set(false);
  s.setupSwitch.changed(false);
  assert.equal(s.page.get().load, "Cockpit set-up is off");
  // Once the aircraft has flown, nothing loads them by itself: not
  // offered, whatever the set-up did, e.g. after landing.
  s.seen = { flew: true, at: null };
  assert.equal(why(), null, "flown, set-up off");
  s.setupSwitch.on.set(true);
  s.setupStatus.set("");
  s.setupLines.set([]);
  assert.equal(why(), null, "flown, not set up");
  s.avionics = "G1000";
  assert.equal(why(), null, "flown, a route plugin");
  s.avionics = false;
  s.seen = { flew: false, at: null };
  s.setupStatus.set("Cockpit set 01:00Z: ALT 4500");
  s.setupLines.set(["Fuel and payload, SkyDemon's: fuel 75.7 L (20.0 gal)"]);
  s.setupSwitch.on.set(false);
  // Other fuel or payload as the aircraft taxies out, also loaded.
  s.setupSwitch.on.set(true);
  assert.equal(why(), null);
  // Why, their line says.
  s.taxiStatus.set("Payload 80 kg, planned 160 kg");
  assert.equal(why(), "");
});

// A change to the loads alone keeps the ID, see TestRouteLoads.
const FULL_ROUTE = Object.assign({}, NAV_ROUTE, {
  savedAt: NAV_ROUTE.savedAt + 60000,
  loads: [
    { name: "Fuel", fuel: true, amount: 40 * 3.785411784 },
    { name: "Pilot & passenger", fuel: false, amount: 160 },
  ],
});

test("Sender: the fuel and payload loaded again by itself, as SkyDemon's changed at the start", async () => {
  const box = { route: NAV_ROUTE, urls: [] };
  const { s, values, logged, notes } = cockpitSender(box);
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
  // Saved again with the tanks full: loaded, said and logged.
  box.route = FULL_ROUTE;
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 20);
  assert.equal(values["FUEL TANK RIGHT MAIN QUANTITY"], 20);
  assert.equal(box.sent.length, 1, "the avionics keep their plan");
  assert.match(
    s.loadStatus.get(),
    /^Fuel and payload loaded again at 01:00Z, changed in SkyDemon: fuel 151\.4 L/,
  );
  assert.equal(s.loadMark.get(), "ok");
  assert.equal(s.page.get().load, null);
  assert.match(logged.log.join("\n"), /loaded again at 01:00Z/);
  assert.match(
    notes.at(-1),
    /^Fuel and payload of .* loaded again, changed in SkyDemon$/,
  );
  await poll(s);
  assert.match(
    decodeURIComponent(box.urls[box.urls.length - 1]),
    /\nFuel and payload loaded again at 01:00Z, changed in SkyDemon/,
  );
  // Back to the first, as the aircraft holds what was put in last.
  box.route = NAV_ROUTE;
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
  // One the aircraft takes in part: said so.
  box.refused = ["FUEL TANK LEFT MAIN QUANTITY"];
  box.route = FULL_ROUTE;
  await poll(s);
  assert.match(
    s.loadStatus.get(),
    /^Fuel and payload only partly loaded again at 01:00Z, changed in SkyDemon: /,
  );
  assert.equal(s.loadMark.get(), "warn");
  assert.match(
    notes.at(-1),
    /^Fuel and payload of .* only partly loaded again, changed in SkyDemon$/,
  );
  // The right tank took the change. Restoring the first plan must put
  // that fuel back too, even though its load was the last full success.
  assert.equal(values["FUEL TANK RIGHT MAIN QUANTITY"], 20);
  assert.equal(s.loader.holds(NAV_ROUTE), false);
  box.refused = [];
  box.route = NAV_ROUTE;
  await poll(s);
  assert.equal(values["FUEL TANK RIGHT MAIN QUANTITY"], 10);
  assert.equal(box.sent.length, 1);
});

test("Sender: with their switch off, the set-up leaves the fuel and payload to the pilot, not Load's tap", async () => {
  const LEFT = "left to you, as their switch is off";
  const box = {
    route: Object.assign({}, NAV_ROUTE, { cockpitLoads: false }),
  };
  const { s, values } = cockpitSender(box);
  values["FUEL TANK LEFT MAIN QUANTITY"] = 7;
  await poll(s);
  assert.equal(s.loadsSwitch.on.get(), false);
  assert.match(
    s.setupStatus.get(),
    /^Cockpit set 01:00Z: ALT 4500, HDG\/CRS 093, QNH /,
  );
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 7);
  assert.ok(
    s.setupLines.get().includes("Fuel and payload not loaded: " + LEFT),
  );
  assert.equal(s.page.get().load, "Fuel and payload not loaded: " + LEFT);
  // Nor again by themselves, changed in SkyDemon.
  box.route = Object.assign({}, FULL_ROUTE, { cockpitLoads: false });
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 7);
  assert.equal(
    s.loadReport,
    "SkyDemon's fuel and payload changed: not loaded again, " + LEFT,
  );
  // Load with a tap still does.
  await s.loadNewest();
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 20);
  assert.equal(s.page.get().load, null);
});

test("Sender: a set-up waiting for power uses the latest fuel plan", async () => {
  const box = {
    route: NAV_ROUTE,
    caught: {},
    timers: [15000, 1000, 2000, 500],
  };
  const { s, values, clock } = cockpitSender(box, {
    "ELECTRICAL AVIONICS BUS VOLTAGE": 0,
  });
  await poll(s);
  box.route = FULL_ROUTE;
  await poll(s);
  assert.ok(s.setup.waiting);
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await poll(s);
  clock.now += 10000;
  stable(box);
  await settle();
  await poll(s);
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 20);
  assert.equal(values["FUEL TANK RIGHT MAIN QUANTITY"], 20);
  assert.equal(s.loader.runs, 0, "the set-up itself used the new fuel");
});

test("Sender: a payload change with fuel still in assumed litres loads only the payload", async () => {
  const box = {
    route: Object.assign({}, NAV_ROUTE, { fuelUnitAssumed: true }),
  };
  const { s, values } = cockpitSender(box);
  await poll(s);
  box.route = Object.assign({}, box.route, {
    savedAt: box.route.savedAt + 60000,
    loads: [
      NAV_ROUTE.loads[0],
      Object.assign({}, NAV_ROUTE.loads[1], { amount: 140 }),
    ],
  });
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], undefined);
  assert.equal(values["PAYLOAD STATION WEIGHT:1"], 70 * LBS);
  assert.match(s.loadStatus.get(), /only partly loaded again/);
  assert.match(s.page.get().load, /^Fuel not loaded: its unit unknown/);
  assert.equal(s.loader.holds(box.route), false);
  await s.loadNewest();
  assert.equal(s.loader.holds(box.route), true);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
  assert.equal(s.loadNeeded(), null);
});

test("Sender: Load while the fuel and payload are loaded again says so, and loads nothing more", async () => {
  const box = { route: NAV_ROUTE, urls: [] };
  const { s, values } = cockpitSender(box);
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
  // Saved again with the tanks full: loaded again, by itself, which the
  // sim takes its time with.
  box.slow = ["FUEL TANK LEFT MAIN QUANTITY"];
  box.route = FULL_ROUTE;
  await poll(s);
  assert.equal(s.loader.again, true);
  const tapped = s.loadNewest();
  assert.equal(
    s.loadStatus.get(),
    "Being loaded again, as changed in SkyDemon",
  );
  assert.equal(tapped, s.loader.loading);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
});

test("Sender: a load again that fails after a tap on Load says so, not that it loads", async () => {
  const box = { route: NAV_ROUTE, urls: [] };
  const { s, logged } = cockpitSender(box);
  await poll(s);
  // One whose plan fails, as the app's own code would.
  const again = s.loader.loadAgain(FULL_ROUTE, null, s.flight);
  s.loadNewest();
  assert.equal(
    s.loadStatus.get(),
    "Being loaded again, as changed in SkyDemon",
  );
  assert.equal(await again, "");
  await settle();
  assert.equal(
    s.loadStatus.get(),
    "Fuel and payload not loaded again (an error of this app)",
  );
  assert.equal(s.loadMark.get(), "warn");
  assert.equal(s.loader.loading, null);
  assert.deepEqual(
    logged.error.filter((l) => /not loaded again|reading 'fuel'/.test(l)),
    [
      "[SkyDemonConnect] Cannot read properties of null (reading 'fuel')",
      "[SkyDemonConnect] Fuel and payload not loaded again (an error of this app)",
    ],
  );
});

test("Sender: a load again whose aircraft can't be read back after a tap on Load says so", async () => {
  const box = { route: NAV_ROUTE, urls: [] };
  const { s, values } = cockpitSender(box);
  await poll(s);
  const plan = s.details.get().plan;
  // Set, but not read back.
  Object.defineProperty(values, "FUEL TANK LEFT MAIN QUANTITY", {
    get: () => {
      throw new Error("no tank");
    },
    set: () => {},
    configurable: true,
  });
  const again = s.loader.loadAgain(NAV_ROUTE, plan, s.flight);
  s.loadNewest();
  assert.equal(
    s.loadStatus.get(),
    "Being loaded again, as changed in SkyDemon",
  );
  assert.equal(await again, "");
  assert.equal(
    s.loadStatus.get(),
    "Fuel and payload not loaded again (the aircraft can't be read)",
  );
});

test("Sender: a route saved again with full tanks during a set again loads them again after it", async () => {
  const box = { route: NAV_ROUTE, urls: [], caught: {} };
  box.timers = [15000, 1000];
  const { s, values, all } = cockpitSender(box);
  await poll(s);
  box.caught[2000]();
  await settle();
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
  // NAV_ROUTE saved again, minutes after, at feet, with loads.
  const saved = (minutes, feet, loads) =>
    Object.assign({}, NAV_ROUTE, {
      id: "n" + minutes,
      savedAt: NAV_ROUTE.savedAt + minutes * 60000,
      loads,
      points: NAV_ROUTE.points.map((p, i) =>
        i > 0 && i < 4 ? Object.assign({}, p, { levelFt: feet }) : p,
      ),
    });
  box.route = saved(1, 5500, NAV_ROUTE.loads);
  await poll(s);
  // Its read back still runs as the tanks come full: no load again then.
  box.route = saved(2, 6500, FULL_ROUTE.loads);
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
  box.caught[2000]();
  await settle();
  box.caught[2000]();
  await settle();
  assert.deepEqual(
    all.filter(([e]) => e === "K:AP_ALT_VAR_SET_ENGLISH").map(([, v]) => v),
    [4500, 5500, 6500],
  );
  // Once both set again: loaded again.
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 20);
});

test("Sender: the fuel and payload not loaded again where the pilot's would go, or the engines run", async () => {
  // The pilot's own fuel since: kept, the line says why.
  const box = { route: NAV_ROUTE };
  const { s, values } = cockpitSender(box);
  await poll(s);
  values["FUEL TANK LEFT MAIN QUANTITY"] = 15;
  values["FUEL TOTAL QUANTITY"] = 25;
  box.route = FULL_ROUTE;
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 15);
  assert.equal(
    s.page.get().load,
    "SkyDemon's fuel and payload changed: not loaded again, you changed them since (fuel 94.6 L, was 0.0 L)",
  );

  // The engine running.
  const run = { route: NAV_ROUTE };
  const t = cockpitSender(run);
  await poll(t.s);
  t.values["ENG COMBUSTION:1"] = 1;
  run.route = FULL_ROUTE;
  await poll(t.s);
  assert.equal(t.values["FUEL TANK LEFT MAIN QUANTITY"], 10);
  assert.equal(
    t.s.page.get().load,
    "SkyDemon's fuel and payload changed: not loaded again, the engines run",
  );

  // Not before the set-up ran, which loads them itself.
  const none = { route: null };
  const u = cockpitSender(none, { "BRAKE PARKING POSITION": 1 });
  await poll(u.s);
  assert.equal(u.s.resyncFor, null);
});

test("Sender: the fuel and payload the set-up couldn't load, loaded as the route changes", async () => {
  // The parking brake off at the set-up: nothing loaded; set since, and
  // the aircraft holding what it did as the set-up ran, also where that
  // changed before it, e.g. as the aircraft restored its own.
  const box = { route: null };
  const { s, values } = cockpitSender(box, { "BRAKE PARKING POSITION": 0 });
  await poll(s);
  values["FUEL TOTAL QUANTITY"] = 30;
  box.route = NAV_ROUTE;
  await poll(s);
  assert.equal(s.setup.over, true);
  assert.deepEqual(recorded(s.setup), { gallons: 30, lbs: 0 });
  assert.notEqual(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
  values["BRAKE PARKING POSITION"] = 1;
  box.route = FULL_ROUTE;
  // Those of the route set up first, as the brake is set.
  await poll(s);
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 20);

  // The pilot's own fuel since the set-up: kept.
  const own = { route: NAV_ROUTE };
  const t = cockpitSender(own, { "BRAKE PARKING POSITION": 0 });
  await poll(t.s);
  t.values["BRAKE PARKING POSITION"] = 1;
  t.values["FUEL TOTAL QUANTITY"] = 25;
  own.route = FULL_ROUTE;
  await poll(t.s);
  assert.notEqual(t.values["FUEL TANK LEFT MAIN QUANTITY"], 20);
  assert.equal(
    t.s.page.get().load,
    "SkyDemon's fuel and payload changed: not loaded again, you changed them since (fuel 94.6 L, was 0.0 L)",
  );
});

test("Sender: the set-up loads the payload of a glider, which has no engine, with its parking brake off, as it may have none", async () => {
  const pilot = [{ name: "Pilot", fuel: false, amount: 90 }];
  const glider = Object.assign({}, NAV_ROUTE, { loads: pilot });
  const loaded = async (engines) => {
    const { s, values } = cockpitSender(
      { route: glider },
      { "NUMBER OF ENGINES": engines, "BRAKE PARKING POSITION": 0 },
    );
    await poll(s);
    assert.equal(s.setup.over, true);
    return values["PAYLOAD STATION WEIGHT:1"];
  };
  assert.equal(Math.round(await loaded(0)), 198);
  assert.notEqual(Math.round(await loaded(1)), 198);
});

test("Sender: the fuel and payload loaded again compare with the record the set-up took, less the fuel the engines burnt since", async () => {
  // The engines running at the set-up, burning fuel until shut down:
  // not the pilot's, the record follows it.
  const box = { route: NAV_ROUTE };
  const { s, values } = cockpitSender(box, {
    "ENG COMBUSTION:1": 1,
    "FUEL TOTAL QUANTITY": 40,
  });
  await poll(s);
  assert.equal(s.setup.over, true);
  assert.deepEqual(recorded(s.setup), { gallons: 40, lbs: 0 });
  assert.equal(s.setup.loads.ran, true);
  values["FUEL TOTAL QUANTITY"] = 39.7;
  await poll(s);
  assert.deepEqual(recorded(s.setup), { gallons: 39.7, lbs: 0 });
  values["ENG COMBUSTION:1"] = 0;
  await poll(s);
  assert.deepEqual(recorded(s.setup), { gallons: 39.7, lbs: 0 });
  box.route = FULL_ROUTE;
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 20);

  // Changed since the engines were off: the pilot's, kept.
  const own = { route: NAV_ROUTE };
  const t = cockpitSender(own, {
    "ENG COMBUSTION:1": 1,
    "FUEL TOTAL QUANTITY": 40,
  });
  await poll(t.s);
  t.values["ENG COMBUSTION:1"] = 0;
  t.values["FUEL TOTAL QUANTITY"] = 39.7;
  await poll(t.s);
  t.values["FUEL TOTAL QUANTITY"] = 25;
  // Of an aircraft SkyDemon shows the fuel of in US gallons.
  own.route = Object.assign({}, FULL_ROUTE, { fuelShown: "USG" });
  await poll(t.s);
  assert.notEqual(t.values["FUEL TANK LEFT MAIN QUANTITY"], 20);
  assert.equal(
    t.s.page.get().load,
    "SkyDemon's fuel and payload changed: not loaded again, you changed them since (fuel 25.0 gal, was 39.7 gal)",
  );

  // Loaded only in part by the set-up: what it took isn't the pilot's.
  const part = { route: NAV_ROUTE };
  const u = cockpitSender(part);
  Object.defineProperty(u.values, "FUEL TANK LEFT MAIN QUANTITY", {
    get: () => 0,
    set: () => {},
  });
  Object.defineProperty(u.values, "FUEL TOTAL QUANTITY", {
    get: () => u.values["FUEL TANK RIGHT MAIN QUANTITY"] || 0,
  });
  await poll(u.s);
  assert.match(u.s.setupStatus.get(), /; not taken: fuel and payload$/);
  assert.equal(u.values["FUEL TOTAL QUANTITY"], 10);
  await poll(u.s);
  assert.equal(u.s.setup.loads.gallons, 10);
  part.route = FULL_ROUTE;
  await poll(u.s);
  assert.equal(u.values["FUEL TANK RIGHT MAIN QUANTITY"], 20);
  assert.doesNotMatch(String(u.s.page.get().load), /yours kept/);
});

test("Sender: a fault of the page's as a load again is shown is logged, not left unhandled", async () => {
  const box = { route: NAV_ROUTE };
  const { s, logged } = cockpitSender(box);
  await poll(s);
  // Its refresh once the load again is done, the first after its report.
  const refresh = s.refreshPage.bind(s);
  let thrown = false;
  s.refreshPage = () => {
    if (!thrown && /loaded again/.test(s.loadReport)) {
      thrown = true;
      throw new Error("a page's fault");
    }
    refresh();
  };
  box.route = FULL_ROUTE;
  await poll(s);
  assert.ok(
    logged.error.includes(
      "[SkyDemonConnect] fuel and payload loaded again, not shown: a page's fault",
    ),
    logged.error.join("\n"),
  );
});

test("Sender: no load again while the set-up is about to load the route itself", () => {
  const { s } = talking({});
  s.route = FULL_ROUTE;
  s.loader.putIn = { key: "[]", held: { gallons: 10, lbs: 0 } };
  s.setup.waiting = { route: FULL_ROUTE, departure: null, fixes: [] };
  s.resync(FULL_ROUTE);
  // Looked at again once it is done.
  assert.equal(s.resyncFor, null);
  assert.equal(s.resyncWhy, "");
});

test("Sender: a route plugin's set-up that loaded its route's fuel doesn't hide Load for a newer route it gave up", async () => {
  const done =
    "Cockpit set: ALT 4500, HDG 093, fuel and payload\n" +
    "Fuel and payload, SkyDemon's: fuel 75.7 L (20.0 gal); payload on 2 stations";
  const box = {
    route: Object.assign({}, NAV_ROUTE, { cockpitSetupDone: done }),
    g1000: true,
    avionics: "G3000",
  };
  const { s, clock } = cockpitSender(box);
  await poll(s);
  assert.match(s.setupStatus.get(), /^The G3000: Cockpit set /);
  // The G3000 fails a newer one, saved away from the start, for good:
  // SkyDemonConnect leaves it to the app.
  box.g1000 = false;
  box.route = Object.assign({}, NAV_ROUTE, {
    id: "n2",
    points: NAV_ROUTE.points.map((p) => Object.assign({}, p, { lat: 51 })),
    loads: [
      { name: "Fuel", fuel: true, amount: 30 * 3.785411784 },
      { name: "Pilot & passenger", fuel: false, amount: 160 },
    ],
  });
  await pollGone(s, clock);
  await poll(s);
  assert.match(s.setupStatus.get(), /^The G3000: Cockpit set /);
  assert.equal(s.canLoad.get(), true);
  assert.match(s.page.get().later, /^Loads at AD01 /);
});
