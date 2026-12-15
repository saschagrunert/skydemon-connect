// Unit tests of the EFB app's functions: see load.js.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { URL } = require("node:url");
const process = require("node:process");
const {
  load,
  simVar,
  plain,
  sdcList,
  sdcFlat,
  recorded,
  quietConsole,
  TOKEN,
  provenBy,
  queryEncoded,
  cockpitKeys,
  firstSet,
  altSteps,
  kasKnob,
  altHeld,
  settle,
  escapeRe,
} = require("./load.js");

/**
 * A Subject of the avionics framework, enough for the app: get, set and
 * sub.
 */
const Subject = {
  create: (v) => ({
    get: () => v,
    set: (x) => {
      v = x;
    },
    sub: () => ({ destroy: () => {} }),
  }),
};

/**
 * The app's scope, with the SimVars given, and other globals, installed
 * with token, if given: see load.
 */
function app(values, globals, token) {
  return load(
    "efb_ui/efb_apps/SkyDemonConnect/SkyDemonConnect.js",
    Object.assign(
      {
        console: quietConsole().console,
        SimVar: simVar(values || {}),
        msfssdk: {
          DisplayComponent: class {},
          Subject,
          FacilityLoader: class {},
          FacilityRepository: { getRepository: () => ({}) },
        },
        EFB_API: { use: () => {} },
      },
      globals,
    ),
    [
      "kindOf",
      "rowOf",
      "tankKinds",
      "loadPlan",
      "safeLoadPlan",
      "aircraftCheck",
      "differ",
      "taxiCheck",
      "loadsChange",
      "loadedText",
      "totalMass",
      "massHtml",
      "Tracker",
      "cruiseAt",
      "rhumbLine",
      "magnetic",
      "position",
      "gallonsOf",
      "fuelIn",
      "fuelText",
      "shownUnit",
      "legsOf",
      "levelText",
      "savedAgain",
      "savedBefore",
      "startsElsewhere",
      "positionKnown",
      "routeHtml",
      "pointHtml",
      "routeSummaryHtml",
      "routeMoreHtml",
      "fuelSummaryHtml",
      "takeoffMass",
      "statusHtml",
      "setupText",
      "pluginSetupText",
      "pluginSetupWarn",
      "keepTogether",
      "listHtml",
      "liveParts",
      "metarHtml",
      "airportName",
      "fontFor",
      "within",
      "fetchWithin",
      "nearestFix",
      "Sender",
      "loadsHtml",
      "timesHtml",
      "profileHtml",
      "facilityInfo",
      "comFrequency",
      "sameComFrequency",
      "publishedChannel",
      "routeNameOf",
      "headingFor",
      "toLeg",
      "noTimes",
      "STYLE",
      "SkyDemonConnectView",
    ],
    token,
  );
}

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

// A Cessna's tanks and stations, legacy fuel system.
const C172 = {
  "FUEL TANK LEFT MAIN CAPACITY": 20,
  "FUEL TANK RIGHT MAIN CAPACITY": 20,
  "FUEL WEIGHT PER GALLON": 6,
  "PAYLOAD STATION COUNT": 4,
  "PAYLOAD STATION NAME:1": "Pilot",
  "PAYLOAD STATION NAME:2": "Front Passenger",
  "PAYLOAD STATION NAME:3": "Rear Passengers",
  "PAYLOAD STATION NAME:4": "Baggage",
};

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
});

// The fuel of SkyDemon's aircraft as SkyDemon shows it, by fuelShown: the
// amounts in litres or kg, as SkyDemon saves them, shown in US or
// imperial gallons, litres, kg or lb, each to a tenth, litres without
// the aircraft, or for a unit that isn't one of the fuel unit's; gallons
// noted but where shown in them.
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
      "115.5 rem",
      "100.5 rem",
      "37.9 left",
      "<td>15.0</td></tr></table>",
    ],
    live: "fuel 75.7 L (20.0 gal) on board · 30.3 L/h (8.0 gal/h)",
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
      "82.0 rem",
      "69.5 rem",
      "27.2 left",
      "<td>12.5</td></tr></table>",
    ],
    live: "fuel 54.4 kg (20.0 gal) on board · 21.8 kg/h (8.0 gal/h)",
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
          "29.0 rem",
          "25.0 rem",
          "10.0 left",
          "<td>4.0</td></tr></table>",
        ],
        live: "fuel 20.0 gal on board · 8.0 gal/h",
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
          "24.0 rem",
          "21.0 rem",
          "8.3 left",
          "<td>3.0</td></tr></table>",
        ],
        live: "fuel 16.7 imp gal (20.0 US gal) on board · 6.7 imp gal/h (8.0 US gal/h)",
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
          "186.0 rem",
          "161.0 rem",
          "60.0 left",
          "<td>25.0</td></tr></table>",
        ],
        live: "fuel 120.0 lb (20.0 gal) on board · 48.0 lb/h (8.0 gal/h)",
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
      routeSummaryHtml,
      fuelSummaryHtml,
      profileHtml,
      routeHtml,
      legsOf,
      liveParts,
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
      routeSummaryHtml(d).endsWith("fuel " + amount + "</span></div></div>"),
      name,
    );
    assert.ok(
      fuelSummaryHtml(d, "").startsWith(
        '<div class="sdc-dots"><div><span class="sdc-part">Fuel ' + amount,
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
      liveParts(
        { gs: 100, fob: 20, flow: 8, lbsPerGallon: 6, wind: null },
        unit,
      ).join(" · "),
      "GS 100 kt · " + want.live,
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
      "the aircraft holds " +
        shown(20) +
        " " +
        text +
        " of fuel, SkyDemon plans " +
        shown(30) +
        " " +
        text,
    ]);
    assert.equal(
      loadsChange({ gallons: 25, lbs: 0 }, { gallons: 20, lbs: 0 }, route),
      "fuel " + shown(25) + " " + text + ", was " + shown(20) + " " + text,
    );
  }
});

test("cruiseAt: between the profile's levels", () => {
  const { cruiseAt } = app();
  const perf = {
    entries: [
      { levelFt: 6000, kt: 120, burn: 30 },
      { levelFt: 2000, kt: 110, burn: 34 },
    ],
  };
  assert.deepEqual(plain(cruiseAt(perf, 4000)), { kt: 115, burn: 32 });
  assert.equal(cruiseAt(perf, 0).kt, 110);
  assert.equal(cruiseAt(perf, 9000).kt, 120);
  assert.equal(cruiseAt(null, 4000), null);
});

test("rhumbLine: distance and true track", () => {
  const { rhumbLine } = app();
  const east = rhumbLine({ lat: 0, lon: 0 }, { lat: 0, lon: 1 });
  assert.ok(Math.abs(east.nm - 60.04) < 0.01, east.nm);
  assert.ok(Math.abs(east.track - 90) < 1e-9);
  const north = rhumbLine({ lat: 50, lon: 7 }, { lat: 51, lon: 7 });
  assert.ok(Math.abs(north.nm - 60.04) < 0.01, north.nm);
  assert.ok(Math.abs(north.track) < 1e-9);
  // Across the date line, the short way.
  const west = rhumbLine({ lat: 0, lon: 179.5 }, { lat: 0, lon: -179.5 });
  assert.ok(Math.abs(west.track - 90) < 1e-9 && west.nm < 61);
});

test("legsOf: still-air time and fuel of each leg, and their totals", () => {
  const { legsOf, levelText } = app();
  const route = {
    points: [
      { lat: 0, lon: 0 },
      { lat: 0, lon: 1, levelFt: 5500, flightLevel: true },
      { lat: 0, lon: 2, levelFt: 5500, flightLevel: true },
    ],
    performance: {
      trueAirspeed: true,
      entries: [{ levelFt: 0, kt: 120, burn: 30 }],
    },
  };
  const legs = legsOf(route, [null, null, null]);
  // 60 NM at 120 kt: half an hour, 15 L.
  assert.ok(Math.abs(legs.legs[0].sec - 1801) < 2, legs.legs[0].sec);
  assert.ok(Math.abs(legs.legs[0].fuel - 15.01) < 0.02, legs.legs[0].fuel);
  assert.ok(Math.abs(legs.sec - 3602) < 3);
  assert.ok(Math.abs(legs.fuel - 30.02) < 0.03);
  assert.equal(legs.legs[0].flightLevel, true);
  assert.equal(levelText(5500, true), "FL55");
  assert.equal(levelText(4500, false), "4,500 ft");

  // An indicated airspeed is made true, 2 % per 1000 ft.
  route.performance.trueAirspeed = false;
  const ias = legsOf(route, [null, null, null]);
  assert.ok(Math.abs(ias.legs[0].sec - 1801 / 1.11) < 2, ias.legs[0].sec);

  // Without the profile, none.
  route.performance = null;
  const none = legsOf(route, [null, null, null]);
  assert.equal(none.legs[0].sec, null);
  assert.equal(none.sec, null);
  assert.equal(none.fuel, null);
});

test("savedBefore: as the G1000 plugin's", () => {
  const { savedBefore } = app();
  assert.equal(savedBefore({ savedAt: 1000 }, 2000, false), true);
  assert.equal(savedBefore({ savedAt: 3000 }, 2000, true), false);
  assert.equal(savedBefore({}, 2000, true), true);
});

test("positionKnown: on the globe, not at 0°/0°, as position.NullIsland", () => {
  for (const [lat, lon, want] of [
    [50, 7, true],
    [0, 7, true],
    [50, 0, true],
    [-0.0001, 0, true],
    [0, 0.0001, true],
    [0.00009, -0.00009, false],
    [0, 0, false],
    [90, -180, true],
    [90.1, 7, false],
    [50, 180.1, false],
    [NaN, 7, false],
    [50, NaN, false],
  ]) {
    const { positionKnown } = app({
      "PLANE LATITUDE": lat,
      "PLANE LONGITUDE": lon,
    });
    assert.equal(positionKnown(), want, lat + "/" + lon);
  }
});

/**
 * A Tracker, read from state, which ticks change: zulu, gs, ground,
 * runway, running, agl, lat and lon, lat moving on its own in the air.
 */
function tracker(state) {
  const { Tracker } = app();
  const read = (name) => {
    switch (name) {
      case "E:ZULU TIME":
        return state.zulu;
      case "GROUND VELOCITY":
        return state.gs;
      case "SIM ON GROUND":
        return state.ground ? 1 : 0;
      case "ON ANY RUNWAY":
        // A sim without it says null.
        return state.runway === undefined ? null : state.runway ? 1 : 0;
      case "NUMBER OF ENGINES":
        return 1;
      case "ENG COMBUSTION:1":
        return state.running ? 1 : 0;
      case "ENG FUEL FLOW GPH:1":
        return state.running ? 8 : 0;
      case "PLANE ALT ABOVE GROUND":
        return state.agl || 0;
      case "BRAKE PARKING POSITION":
        return state.brake ? 1 : 0;
      case "FUEL TOTAL QUANTITY":
        return 40;
      case "FUEL WEIGHT PER GALLON":
        return 6;
      case "PLANE LATITUDE":
        return state.lat || 0;
      case "PLANE LONGITUDE":
        // Somewhere, not at 0°/0°, which the sim has for no position.
        return state.lon === undefined ? 8 : state.lon;
      case "GPS GROUND TRUE TRACK":
        return state.track === undefined ? NaN : state.track;
      default:
        return 0;
    }
  };
  const t = new Tracker(read);
  const tick = (change, route) => {
    Object.assign(state, change);
    // Off the ground, it moves a little each tick, by which the tracker
    // tells that it flies, but where a tick says where it is.
    if (!state.ground && !("lat" in change)) {
      state.lat = (state.lat || 0) + 1e-6;
    }
    state.zulu++;
    return t.tick(route || null);
  };
  return { t, tick };
}

/** Stands for s seconds, a tick a second. */
function stand(tick, s) {
  for (let i = 0; i < s; i++) {
    tick({ gs: 0 });
  }
}

/** A flight from parking to parking, the engine started and stopped. */
function fly(tick) {
  tick({ running: true, gs: 0, ground: true }); // engine start
  tick({ gs: 10 }); // off blocks
  tick({ gs: 60 });
  tick({ ground: false, agl: 10 }); // takeoff
  tick({ agl: 1000, gs: 100 });
  tick({ ground: true, agl: 0, gs: 60 }); // landing
  tick({ gs: 10 });
  stand(tick, 6); // on blocks at the first
  return tick({ running: false }); // engine stop
}

test("Tracker: the sim's engines, at least the first, at most 16", () => {
  const { Tracker } = app();
  for (const [count, want] of [
    [2, 2],
    [1000, 16],
    [0, 1],
    [NaN, 1],
    [null, 1],
  ]) {
    let read = 0;
    const t = new Tracker((name) => {
      if (name === "NUMBER OF ENGINES") {
        return count;
      }
      if (name.startsWith("ENG COMBUSTION:")) {
        read++;
      }
      return 0;
    });
    t.tick(null);
    assert.equal(read, want, String(count));
  }
});

test("blockTimes: a flight from parking to parking", () => {
  const state = { zulu: 1000, gs: 0, ground: true, running: false };
  const { tick } = tracker(state);
  tick({});
  const { times } = fly(tick);
  assert.deepEqual(plain(times), {
    engineStart: 1002,
    offBlocks: 1003,
    takeoff: 1005,
    landing: 1007,
    onBlocks: 1009,
    engineStop: 1015,
  });
});

test("blockTimes: a second flight in the same session starts anew", () => {
  const state = { zulu: 1000, gs: 0, ground: true, running: false };
  const { tick } = tracker(state);
  tick({});
  fly(tick);
  stand(tick, 10);
  const { times } = tick({ running: true });
  assert.deepEqual(plain(times), {
    engineStart: 1026,
    offBlocks: null,
    takeoff: null,
    landing: null,
    onBlocks: null,
    engineStop: null,
  });
  const second = fly(tick).times;
  assert.equal(second.takeoff, 1030);
  assert.equal(second.engineStop, 1040);
});

test("blockTimes: each landing, and the turnaround after it, on blocks with the engine stopped, until it flies again", () => {
  const state = { zulu: 1000, gs: 0, ground: true, running: false };
  const { t, tick } = tracker(state);
  tick({});
  assert.equal(t.blocks.ground, null);
  // A bounce and a touch and go land each time, until it flies again.
  tick({ running: true, gs: 10 });
  tick({ gs: 60 });
  tick({ ground: false, agl: 10 });
  tick({ agl: 1000, gs: 100 });
  tick({ ground: true, agl: 0, gs: 60 });
  // Not slowed to taxiing: a touch and go yet.
  assert.deepEqual(plain(t.blocks.ground), {
    landing: 1,
    stayed: false,
    turned: false,
  });
  tick({ ground: false, agl: 100 });
  assert.equal(t.blocks.ground, null);
  tick({ ground: true, agl: 0, gs: 60 });
  tick({ gs: 10 });
  assert.deepEqual(plain(t.blocks.ground), {
    landing: 2,
    stayed: true,
    turned: false,
  });
  // On blocks with the engine running: no turnaround yet.
  stand(tick, 6);
  assert.notEqual(t.times.onBlocks, null);
  assert.equal(t.blocks.ground.turned, false);
  tick({ running: false });
  assert.deepEqual(plain(t.blocks.ground), {
    landing: 2,
    stayed: true,
    turned: true,
  });
  // Kept as the next flight's times start with the engine, until the
  // takeoff.
  tick({ running: true });
  assert.equal(t.times.onBlocks, null);
  assert.equal(t.blocks.ground.turned, true);
  tick({ gs: 60 });
  tick({ ground: false, agl: 10 });
  tick({ agl: 1000, gs: 100 });
  assert.equal(t.blocks.ground, null);
  assert.equal(t.blocks.landings, 2);
  // Where it took off, each time it flew after.
  assert.equal(t.blocks.takeoffs.length, 3);
  assert.equal(t.blocks.ran, true);
  // A new flight counts anew.
  t.reset();
  assert.equal(t.blocks.landings, 0);
  assert.equal(t.blocks.takeoffs.length, 0);
  assert.equal(t.blocks.ran, false);
});

test("blockTimes: the engine stopped and started again as the aircraft taxies in starts the times anew, but keeps the turnaround", () => {
  // Stopped as it taxies in and started again, as after a stall.
  const u = tracker({ zulu: 1000, gs: 0, ground: true, running: false });
  u.tick({});
  u.tick({ running: true, gs: 0, ground: true });
  u.tick({ gs: 10 });
  u.tick({ gs: 60 });
  u.tick({ ground: false, agl: 10 });
  u.tick({ agl: 1000, gs: 100 });
  u.tick({ ground: true, agl: 0, gs: 60 });
  u.tick({ gs: 10 });
  u.tick({ running: false });
  assert.notEqual(u.t.times.engineStop, null);
  u.tick({ running: true });
  // The pilot log's times start anew, as before, off blocks as it moves.
  assert.deepEqual(plain(u.t.times), {
    engineStart: 1010,
    offBlocks: 1010,
    takeoff: null,
    landing: null,
    onBlocks: null,
    engineStop: null,
  });
  u.tick({ gs: 10 });
  stand(u.tick, 6);
  assert.equal(u.t.times.onBlocks, null);
  assert.equal(u.t.blocks.ground.turned, false);
  u.tick({ running: false });
  assert.equal(u.t.blocks.ground.turned, true);
});

test("blockTimes: of an aircraft whose engines never run, a turnaround after 30 s still with the parking brake set, or 5 min without", () => {
  for (const [brake, want] of [
    [true, 30],
    [false, 300],
  ]) {
    const state = { zulu: 1000, gs: 0, ground: true, running: false, brake };
    const { t, tick } = tracker(state);
    tick({});
    tick({ gs: 10 });
    tick({ gs: 60 });
    tick({ ground: false, agl: 10 });
    tick({ agl: 1000, gs: 100 });
    tick({ ground: true, agl: 0, gs: 60 });
    tick({ gs: 10 });
    assert.equal(t.blocks.ran, false);
    // A stop on the way, e.g. at a holding point, moving on after it.
    stand(tick, want - 1);
    assert.notEqual(t.times.onBlocks, null);
    assert.equal(t.blocks.ground.turned, false, String(brake));
    tick({ gs: 10 });
    // On blocks at last.
    stand(tick, want);
    assert.equal(t.blocks.ground.turned, false, String(brake));
    tick({ gs: 0 });
    assert.equal(t.blocks.ground.turned, true, String(brake));
  }
  // The parking brake set at a short stop isn't enough.
  const state = { zulu: 1000, gs: 0, ground: true, running: false };
  const { t, tick } = tracker(state);
  tick({});
  tick({ gs: 60 });
  tick({ ground: false, agl: 10 });
  tick({ agl: 1000, gs: 100 });
  tick({ ground: true, agl: 0, gs: 60 });
  tick({ gs: 10 });
  stand(tick, 6);
  tick({ brake: true });
  stand(tick, 20);
  assert.equal(t.blocks.ground.turned, false);
});

test("blockTimes: forgetLegs forgets the landings, takeoffs and turnaround, not the block times", () => {
  const state = { zulu: 1000, gs: 0, ground: true, running: false };
  const { t, tick } = tracker(state);
  tick({});
  const times = plain(fly(tick).times);
  assert.equal(t.blocks.ground.turned, true);
  t.blocks.forgetLegs();
  assert.equal(t.blocks.ground, null);
  assert.equal(t.blocks.landings, 0);
  assert.equal(t.blocks.takeoffs.length, 0);
  assert.equal(t.blocks.liftOff, null);
  assert.equal(t.blocks.ran, false);
  assert.equal(t.blocks.stillSince, null);
  assert.deepEqual(plain(t.times), times);
});

test("blockTimes: started on the runway, the takeoff roll isn't off blocks", () => {
  const state = {
    zulu: 1000,
    gs: 0,
    ground: true,
    runway: true,
    running: true,
  };
  const { tick } = tracker(state);
  tick({});
  tick({ gs: 40 });
  tick({ gs: 60 });
  const { times } = tick({ ground: false, agl: 20 });
  assert.equal(times.engineStart, null);
  assert.equal(times.offBlocks, null);
  assert.equal(times.takeoff, 1004);
});

test("blockTimes: started at parking ready to taxi, off blocks as it moves", () => {
  const state = {
    zulu: 1000,
    gs: 0,
    ground: true,
    running: true,
    runway: false,
  };
  const { tick } = tracker(state);
  tick({});
  tick({ gs: 10, runway: true }); // onto the runway later: no matter
  tick({ gs: 60 });
  tick({ ground: false, agl: 20 });
  tick({ ground: true, agl: 0, gs: 50, runway: false });
  tick({ gs: 10 });
  stand(tick, 6);
  const { times } = tick({ running: false });
  assert.deepEqual(plain(times), {
    engineStart: null,
    offBlocks: 1002,
    takeoff: 1004,
    landing: 1005,
    onBlocks: 1007,
    engineStop: 1013,
  });
});

test("blockTimes: without the runway SimVar, a start counts as at parking", () => {
  const state = { zulu: 1000, gs: 0, ground: true, running: true };
  const { tick } = tracker(state);
  tick({});
  const { times } = tick({ gs: 10 });
  assert.equal(times.offBlocks, 1002);
});

test("blockTimes: started on the runway, settling onto it first", () => {
  const state = {
    zulu: 1000,
    gs: 0,
    ground: false,
    agl: 2,
    running: true,
    runway: true,
  };
  const { tick } = tracker(state);
  tick({});
  tick({ ground: true, agl: 0 });
  tick({ gs: 40 });
  tick({ gs: 60 });
  const { times } = tick({ ground: false, agl: 20 });
  assert.equal(times.offBlocks, null);
  assert.equal(times.landing, null);
  assert.equal(times.takeoff, 1005);
});

test("blockTimes: a touch and go, and a bounce, land with the last touch", () => {
  const state = { zulu: 1000, gs: 0, ground: true, running: false };
  const { tick } = tracker(state);
  tick({});
  tick({ running: true });
  tick({ gs: 10 });
  tick({ gs: 60, ground: false, agl: 10 }); // takeoff at 1004
  tick({ gs: 90, agl: 1000 });
  tick({ gs: 60, ground: true, agl: 0 }); // touch at 1006
  assert.equal(tick({ gs: 65 }).times.landing, 1006);
  let { times } = tick({ ground: false, agl: 20 }); // and go
  assert.equal(times.landing, null);
  assert.equal(times.takeoff, 1004);
  tick({ agl: 800, gs: 90 });
  tick({ ground: true, agl: 0, gs: 55 }); // lands at 1010
  tick({ ground: false, agl: 3, gs: 50 }); // bounces
  ({ times } = tick({ ground: true, gs: 45 })); // lands at 1012
  assert.equal(times.landing, 1012);
  assert.equal(times.takeoff, 1004);
});

test("blockTimes: started in the air, the landing and after it", () => {
  const state = {
    zulu: 1000,
    gs: 100,
    ground: false,
    running: true,
    agl: 2000,
  };
  const { tick } = tracker(state);
  tick({});
  tick({ agl: 1000 });
  tick({ ground: true, agl: 0, gs: 50 });
  tick({ gs: 10 });
  stand(tick, 6);
  const { times, live } = tick({ running: false });
  assert.deepEqual(plain(times), {
    engineStart: null,
    offBlocks: null,
    takeoff: null,
    landing: 1003,
    onBlocks: 1005,
    engineStop: 1011,
  });
  // The live log stays after the flight.
  assert.notEqual(live, null);
});

test("blockTimes: settling as the flight starts on the ground is no landing", () => {
  const state = { zulu: 1000, gs: 0, ground: false, running: false, agl: 2 };
  const { tick } = tracker(state);
  tick({});
  const { times } = tick({ ground: true, agl: 0 });
  assert.equal(times.landing, null);
});

test("the time each point was passed, as the leg flown moves on", () => {
  const state = {
    zulu: 1000,
    gs: 100,
    ground: false,
    running: true,
    agl: 2000,
  };
  const { tick } = tracker(state);
  const route = {
    id: "r",
    points: [
      { lat: 0, lon: 0 },
      { lat: 0, lon: 1 },
      { lat: 0, lon: 2 },
    ],
  };
  let { live } = tick({ lat: 0, lon: 0.5 }, route);
  assert.equal(live.legIndex, 1);
  assert.deepEqual(plain(live.passed), [null, null, null]);
  ({ live } = tick({ lon: 1.01 }, route));
  assert.equal(live.legIndex, 2);
  assert.equal(live.routeId, "r");
  assert.deepEqual(plain(live.passed), [null, 1002, null]);
  ({ live } = tick({ lon: 1.5 }, route));
  assert.deepEqual(plain(live.passed), [null, 1002, null]);
  // Fuel ahead in gallons, by the flow.
  assert.ok(live.at[2].fuel < 40 && live.at[1] === null);
  // The destination's is the landing.
  ({ live } = tick({ lon: 2, ground: true, agl: 0, gs: 50 }, route));
  assert.deepEqual(plain(live.passed), [null, 1002, 1004]);
  ({ live } = tick({ gs: 10 }, route));
  assert.deepEqual(plain(live.passed), [null, 1002, 1004]);
});

test("routeHtml: the pilot log with planned, live and passed columns", () => {
  const { routeHtml, legsOf } = app();
  const route = {
    id: "r",
    name: "Test",
    fuelUnit: "L",
    points: [
      { lat: 0, lon: 0 },
      { lat: 0, lon: 1, levelFt: 5500, flightLevel: true },
      { lat: 0, lon: 2, levelFt: 4500 },
    ],
    performance: {
      trueAirspeed: true,
      entries: [{ levelFt: 0, kt: 120, burn: 30 }],
    },
  };
  const d = { route, legs: legsOf(route, [null, null, null]) };
  const live = {
    routeId: "r",
    legIndex: 2,
    lbsPerGallon: 6,
    at: [null, null, { ete: 600, eta: 3600, fuel: 10 }],
    passed: [null, 3000, null],
  };
  const html = routeHtml(d, live);
  const sub = (v) => '<div class="sdc-pos">' + v + "</div>";
  for (const text of [
    // The leg's altitude and TAS, its track and distance.
    "<td>FL55" + sub("120") + "</td><td>090" + sub("60") + "</td>",
    "<td>4,500" + sub("120") + "</td>",
    // Passed: the ATA below the ETA's place; ahead: the time to go
    // below the leg's, the ETA, and the fuel left below the leg's.
    "<td>0:30</td><td>&nbsp;" + sub("00:50Z") + "</td><td>15.0</td>",
    "<td>0:30" +
      sub("0:10") +
      "</td><td>01:00Z</td><td>15.0" +
      sub("37.9 left") +
      "</td>",
    // The totals, named, each under its heading.
    '<tr class="sdc-total"><td>Total</td><td></td><td>&nbsp;' +
      sub("120") +
      "</td><td>1:00</td><td></td><td>30.0</td>",
  ]) {
    assert.ok(html.includes(text), text + " in " + html);
  }
  // A live log of another route isn't shown on this one's legs.
  live.routeId = "other";
  assert.ok(!routeHtml(d, live).includes("00:50Z"));
});

test("routeMoreHtml: which route of its file's several, the aircraft and the rules", () => {
  const { routeMoreHtml, legsOf } = app();
  const route = {
    id: "r",
    name: "Test <A>",
    fuelUnit: "L",
    vfr: true,
    aircraft: { name: "DA40", registration: "D-EXXX" },
    points: [
      { lat: 0, lon: 0 },
      { lat: 0, lon: 1 },
    ],
  };
  const about = (r) =>
    routeMoreHtml({ route: r, legs: legsOf(r, [null, null]) });
  const line = (...parts) =>
    '<div class="sdc-dim">' + sdcList(...parts) + "</div>";
  assert.equal(
    about(Object.assign({ routeNumber: 2, routeCount: 3 }, route)),
    line("Route 2 of 3", "DA40 D-EXXX", "VFR"),
  );
  // One alone, or from an older SkyDemonConnect, says nothing of it.
  for (const r of [
    Object.assign({ routeNumber: 1, routeCount: 1 }, route),
    route,
    Object.assign({ routeNumber: "2", routeCount: 3 }, route),
  ]) {
    assert.equal(about(r), line("DA40 D-EXXX", "VFR"));
  }
  // The performance below, escaped.
  const perf = Object.assign({}, route, {
    vfr: false,
    aircraft: { name: "<b>" },
    performance: { cruise: "<i>", climbFpm: 700, entries: [] },
  });
  assert.equal(
    about(perf),
    line("&lt;b&gt;", "IFR") + '<div class="sdc-dim">Climb 700 fpm</div>',
  );
});

test("routeSummaryHtml: the route in one line, its name, ends, level and fuel", () => {
  const { routeSummaryHtml, legsOf } = app();
  const route = {
    id: "r",
    name: "Test <A>",
    fuelUnit: "L",
    levelFt: 5500,
    flightLevel: true,
    points: [
      { lat: 0, lon: 0 },
      { lat: 0, lon: 0.5 },
      { lat: 0, lon: 1 },
    ],
    loads: [
      { name: "Fuel", fuel: true, amount: 100 },
      { name: "Aux", fuel: true, amount: 20.5 },
      { name: "Pilot", fuel: false, amount: 80 },
    ],
  };
  const line = (r) =>
    routeSummaryHtml({
      route: r,
      legs: legsOf(r, [null, null, null], ["AD<1>", "VRP01", "AD02"]),
    });
  const name = '<span class="sdc-name">Test &lt;A&gt;</span>';
  assert.equal(
    line(route),
    sdcList(name, "AD&lt;1&gt; → AD02", "FL55", "fuel 120.5 L"),
  );
  // Of feet, in kg, and without a level or fuel, those left out.
  assert.equal(
    line(Object.assign({}, route, { flightLevel: false, fuelUnit: "kg" })),
    sdcList(name, "AD&lt;1&gt; → AD02", "5,500 ft", "fuel 120.5 kg"),
  );
  assert.equal(
    line(Object.assign({}, route, { levelFt: 0, loads: null })),
    sdcList(name, "AD&lt;1&gt; → AD02"),
  );
});

test("routeSummaryHtml: the ends left out where the name is no more", () => {
  const { routeSummaryHtml, legsOf } = app();
  const line = (name, idents) => {
    const route = {
      id: "r",
      name,
      levelFt: 4500,
      points: idents.map((_, i) => ({ lat: 0, lon: i / 2 })),
    };
    return routeSummaryHtml({
      route,
      legs: legsOf(
        route,
        idents.map(() => null),
        idents,
      ),
    });
  };
  const nameHtml = (name) =>
    '<span class="sdc-name">' + name.replace(">", "&gt;") + "</span>";
  const named = (name) => sdcList(nameHtml(name), "4,500 ft");
  const edkb = ["EDKB", "VRP01", "EDFE"];
  const round = ["EDKB", "VRP01", "EDKB"];
  for (const [name, idents] of [
    ["EDKB-EDFE", edkb],
    ["edkb-edfe", edkb],
    ["EDKB – EDFE", edkb],
    ["EDKB—EDFE", edkb],
    ["EDKB → EDFE", edkb],
    ["EDKB>EDFE", edkb],
    ["EDKB_EDFE", edkb],
    ["EDKB  EDFE", edkb],
    ["EDKB-EDFE", ["edkb", "VRP01", "edfe"]],
    ["SimBrief EPZG-EPSC", ["EPZG", "EPSC"]],
    ["simbrief EPZG – EPSC", ["EPZG", "EPSC"]],
    ["X1-EDFE", ["X1", "EDFE"]],
    // A round trip by its one ident.
    ["EDKB", round],
    ["edkb", round],
    ["SimBrief EDKB", round],
  ]) {
    assert.equal(line(name, idents), named(name), name);
  }
  for (const [name, idents] of [
    // More than the ends, other ends, or the ends the other way round.
    ["EDKB-EDFE", round],
    ["EDKB-EDFE (alt EDDF)", ["EDKB", "VRP01", "EDDF"]],
    ["EDKB-EDFE (alt EDDF)", edkb],
    ["EDKB-EDFE-EDKB", round],
    ["EDKB-EDKB", edkb],
    ["EDKB EDKB-EDFE", edkb],
    ["EDKB local", round],
    ["Ausflug EDKB EDFE", edkb],
    ["EDFE-EDKB", edkb],
    ["EDKB-EDFE", ["EDFE", "VRP01", "EDKB"]],
    ["EDKBX-EDFE", edkb],
    ["EDKX-EDFE", edkb],
    ["EDKB-EDFX", edkb],
    ["EDKB-EDFEN", edkb],
    ["EDKB--EDFE", edkb],
    ["EDKBEDFE", edkb],
    ["EDKB-EDFE (route 1 of 2)", edkb],
    ["SimBrief  EDKB-EDFE", edkb],
    ["EDKB\tEDFE", edkb],
    ["EDKB\u00a0-\u00a0EDFE", edkb],
    ["Ausflug", edkb],
    ["EDKB", edkb],
    // Idents of digits only, as numbers of a name.
    ["Route 1 to 2", ["1", "2"]],
    ["1-2", ["1", "2"]],
  ]) {
    assert.equal(
      line(name, idents),
      sdcList(
        nameHtml(name),
        idents[0] + " → " + idents[idents.length - 1],
        "4,500 ft",
      ),
      name,
    );
  }
  // Nothing else: the name alone.
  assert.equal(
    routeSummaryHtml({
      route: { id: "r", name: "EDKB-EDFE", points: [] },
      legs: { from: "EDKB", legs: [{ to: "EDFE" }] },
    }),
    sdcList('<span class="sdc-name">EDKB-EDFE</span>'),
  );
  // A point by its position, and one not an ident, aren't named.
  const route = {
    id: "r",
    name: "N0000.0 E00000.0 - N0000.0 E00100.0",
    points: [
      { lat: 0, lon: 0 },
      { lat: 0, lon: 1 },
    ],
  };
  assert.equal(
    routeSummaryHtml({ route, legs: legsOf(route, [null, null]) }),
    sdcList(
      '<span class="sdc-name">N0000.0 E00000.0 - N0000.0 E00100.0</span>',
      "N0000.0 E00000.0 → N0000.0 E00100.0",
    ),
  );
  const odd = Object.assign({}, route, { name: "AD<1>" });
  assert.equal(
    routeSummaryHtml({
      route: odd,
      legs: legsOf(odd, [null, null], ["AD<1>", "AD<1>"]),
    }),
    sdcList(
      '<span class="sdc-name">AD&lt;1&gt;</span>',
      "AD&lt;1&gt; → AD&lt;1&gt;",
    ),
  );
});

test("magnetic and position: a true track as magnetic by the sim's variation, a position's letters", () => {
  const sdk = {
    DisplayComponent: class {},
    Subject,
    FacilityLoader: class {},
    FacilityRepository: { getRepository: () => ({}) },
  };
  const { magnetic, routeHtml, legsOf } = app(
    {},
    { msfssdk: Object.assign({}, sdk, { MagVar: { get: () => -3 } }) },
  );
  // 3° west: magnetic is 3° more.
  assert.deepEqual(plain(magnetic(90, 50, 7)), { deg: 93, mag: true });
  assert.deepEqual(plain(magnetic(358, 50, 7)), { deg: 1, mag: true });
  const route = {
    id: "r",
    name: "Test",
    points: [
      { lat: 0, lon: 0 },
      { lat: 0, lon: 1, levelFt: 3000 },
    ],
  };
  const html = routeHtml({ route, legs: legsOf(route, [null, null]) }, null);
  assert.ok(html.includes("Trk (°M)"), html);
  // Its leg's track, 090° true, as 093, without an "M" under °M.
  assert.ok(html.includes("<td>093<div"), html);

  // Without the sim's variation, true.
  const plainApp = app();
  assert.deepEqual(plain(plainApp.magnetic(90, 50, 7)), {
    deg: 90,
    mag: false,
  });
  // A position that rounds to 0 takes N and E, as Go's does.
  assert.equal(
    plainApp.position({ lat: -0.00001, lon: -0.00001 }),
    "N0000.0 E00000.0",
  );
  assert.equal(
    plainApp.position({ lat: -51.38, lon: -11.9417 }),
    "S5122.8 W01156.5",
  );
});

test("routeHtml: six columns of two lines, with units, as wide as the page", () => {
  const { routeHtml, legsOf } = app();
  const route = {
    id: "r",
    name: "Test",
    fuelUnit: "kg",
    points: [
      { lat: 0, lon: 0 },
      { lat: 0, lon: 1, levelFt: 3000 },
    ],
  };
  const html = routeHtml({ route, legs: legsOf(route, [null, null]) }, null);
  const header = html.slice(
    html.indexOf('<tr class="sdc-dim sdc-heads">'),
    html.indexOf("</tr>"),
  );
  const sub = (v) => '<div class="sdc-pos">' + v + "</div>";
  assert.equal(header.split("<td").length - 1, 6, header);
  // Each line names the value on its line below, with its unit; the
  // time's second empty.
  assert.equal(
    header.slice(header.indexOf("<td")),
    '<td class="sdc-point"></td>' +
      '<td class="sdc-alt">Alt (ft)' +
      sub("TAS (kt)") +
      "</td>" +
      '<td class="sdc-trk">Trk (°T)' +
      sub("Dist (NM)") +
      "</td>" +
      '<td class="sdc-time">Time' +
      sub("&nbsp;") +
      "</td>" +
      '<td class="sdc-eta">ETA' +
      sub("ATA") +
      "</td>" +
      '<td class="sdc-fuel">Fuel (kg)' +
      sub("Rem/left") +
      "</td>",
  );
  // The columns' widths, in the style, take the whole page.
  const { STYLE } = app();
  const widths = ["point", "alt", "trk", "time", "eta", "fuel"].map((c) => {
    const m = STYLE.match(
      new RegExp("\\.sdc-" + c + " \\{ width: (\\d+)%; \\}"),
    );
    assert.ok(m, c);
    return Number(m[1]);
  });
  assert.equal(
    widths.reduce((a, b) => a + b),
    100,
  );
});

// Coherent GT shrinks a column's items below their content, which then
// lies over the next, and makes a block in a cell as wide as its text.
test("STYLE: the page's parts keep their height, a cell's lines its side", () => {
  const { STYLE } = app();
  assert.match(STYLE, /\.skydemon-connect > \* \{ flex-shrink: 0; \}/);
  assert.match(
    STYLE,
    /\.sdc-legs \.sdc-pos \{ white-space: normal; width: 100%; \}/,
  );
  assert.match(
    STYLE,
    /\.sdc-legs td:not\(:first-child\) \.sdc-pos \{ text-align: right; \}/,
  );
  // A heading's lines don't wrap, the first as no cell's first.
  assert.match(
    STYLE,
    /\.sdc-legs \.sdc-heads \.sdc-pos \{ white-space: nowrap; \}/,
  );
  assert.match(
    STYLE,
    /\.sdc-legs td \{ padding-right: 6px; white-space: nowrap;/,
  );
  // Clear of the EFB's bar over the app above, and spaced by margins, not
  // a flex box's gap, which Coherent GT leaves out.
  assert.match(
    STYLE,
    /\.skydemon-connect \{ display: flex; flex-direction: column; padding: 52px 24px 0;/,
  );
  assert.doesNotMatch(STYLE, /gap:/);
  assert.match(STYLE, /\.skydemon-connect > \* \+ \* \{ margin-top: 20px; \}/);
  assert.match(STYLE, /\.sdc-fold > \* \+ \* \{ margin-left: 16px; \}/);
  assert.match(STYLE, /\.sdc-list > \* \+ \* \{ margin-top: 8px; \}/);
  // Spaced below the route's line and what it leaves out, which may be
  // hidden, not above the log, whose margin would pass up through the
  // box, setting it lower than the other column's first part.
  assert.match(
    STYLE,
    /\.sdc-box > \.sdc-fold, \.skydemon-connect \.sdc-box > \.sdc-list \{ margin-bottom: 12px; \}/,
  );
  assert.doesNotMatch(STYLE, /\.sdc-box > \* \+ \*/);
  // The triangle and the dots drawn, not of the EFB's font.
  assert.match(STYLE, /\.sdc-chevron \{ flex: none; width: 0; height: 0;/);
  assert.match(STYLE, /\.sdc-fold\.open \.sdc-chevron \{/);
  assert.match(STYLE, /\.sdc-mark \{ display: inline-block;/);
  // Each part of the status line wraps below its text, not its dot.
  assert.match(
    STYLE,
    /\.sdc-item \{ position: relative; padding-left: 24px; \}/,
  );
  assert.match(
    STYLE,
    /\.sdc-item > \.sdc-mark \{ position: absolute; left: 0;/,
  );
  assert.match(
    STYLE,
    /\.sdc-card\.sdc-stack > \* \+ \* \{ margin-top: 12px; \}/,
  );
  // The block times fit the EFB's window of about 530 px, at 18 px of
  // 24, sized with the page's text, see fontFor, as the rest.
  assert.match(
    STYLE,
    /\.sdc-times \{ font-size: 0\.75em; width: 100%; table-layout: fixed; \}/,
  );
  assert.doesNotMatch(
    STYLE.replace(/^\.skydemon-connect \{[^}]*\}/, ""),
    /font-size: \d+px/,
  );
  assert.match(
    STYLE,
    /\.sdc-buttons \{ display: flex; flex-wrap: wrap; margin-right: -12px; margin-bottom: -12px; \}/,
  );
  // A row of buttons keeps the top margin of the card or list it is in,
  // and in a list it, a hint and what follows the row are 12 px off, as
  // in a card: not glued to the hint above, nor 8 px from the next one.
  assert.doesNotMatch(STYLE, /\.sdc-buttons \{[^}]*margin:/);
  assert.match(
    STYLE,
    /\.sdc-list > \* \+ \.sdc-hint, \.skydemon-connect \.sdc-list > \* \+ \.sdc-buttons, \.skydemon-connect \.sdc-list > \.sdc-buttons \+ \* \{ margin-top: 12px; \}/,
  );
  // A hint is a block of its own lines, also inside a line of larger
  // text.
  assert.match(STYLE, /\.sdc-hint \{ display: block;/);
  // The status line's parts 8 px apart, as a list's lines.
  assert.match(STYLE, /\.sdc-item \+ \.sdc-item \{ margin-top: 8px; \}/);
  // The pilot log's totals' rule 8 px below its last row and 8 px above
  // them, its credits 12 px below its last line, and the fuel and
  // payload's cells from the top.
  assert.match(
    STYLE,
    /\.sdc-legs tr:nth-last-child\(2\) td \{ padding-bottom: 8px; \}/,
  );
  assert.match(STYLE, /\.sdc-total td \{[^}]* padding-top: 8px; \}/);
  assert.match(STYLE, /\.sdc-legs \+ \.sdc-hint \{ margin-top: 8px; \}/);
  assert.match(STYLE, /\.sdc-loads td \{[^}]* vertical-align: top; \}/);
  // The end clear of the EFB's buttons below, by an element of its own.
  assert.match(STYLE, /\.skydemon-connect \.sdc-end \{ height: 92px; \}/);
});

test("routeHtml: every row has a cell for each column, every value its place", () => {
  const { routeHtml, legsOf } = app();
  const route = {
    id: "r",
    name: "Test",
    fuelUnit: "kg",
    points: [
      { lat: 0, lon: 0 },
      // A name from openAIP, hostile: escaped, in its cell.
      { lat: 0, lon: 1, levelFt: 3000, name: "</td><td><x>&", ident: "E" },
      { lat: 0, lon: 2, levelFt: 3000 },
    ],
    loads: [{ name: "Fuel", fuel: true, amount: 40 }],
    performance: {
      trueAirspeed: true,
      entries: [{ levelFt: 0, kt: 120, burn: 30 }],
    },
  };
  const d = {
    route,
    legs: legsOf(route, [null, null, null], [null, "<b>&", null]),
  };
  for (const live of [
    null,
    {
      routeId: "r",
      legIndex: 2,
      lbsPerGallon: 6,
      at: [null, null, { ete: 600, eta: 3600, fuel: 10 }],
      passed: [1800, 3000, null],
    },
  ]) {
    const html = routeHtml(d, live);
    const rows = html.split("<tr").slice(1);
    assert.equal(rows.length, 5);
    for (const row of rows) {
      assert.equal(row.split("<td").length - 1, 6, row);
    }
    // Each row's cells, as they read, each value in its place.
    const sub = (v) => '<div class="sdc-pos">' + v + "</div>";
    const cells = (...c) =>
      c.map((v) => (v.startsWith("<td") ? v : "<td>" + v + "</td>")).join("") +
      "</tr>";
    const point = (v) => '<td class="sdc-to">' + v + "</td>";
    const want = [
      // The departure: ATD, the fuel planned.
      cells(
        point("N0000.0 E00000.0"),
        "",
        "",
        "",
        live ? '<span class="sdc-dim">ATD</span>' + sub("00:30Z") : "",
        "&nbsp;" + sub("40.0 rem"),
      ),
      // Passed in flight: ATA.
      cells(
        // The ident and the name, both escaped, the name with a break
        // point after its "/", outside the entities.
        point(
          "&lt;b&gt;&amp;" +
            sub(
              sdcList(
                "&lt;/<wbr>td&gt;&lt;td&gt;&lt;x&gt;&amp;",
                '<span class="sdc-nowrap">N0000.0 E00100.0</span>',
              ),
            ),
        ),
        "3,000" + sub("120"),
        "090" + sub("60"),
        "0:30",
        live ? "&nbsp;" + sub("00:50Z") : "",
        "15.0" + sub("25.0 rem"),
      ),
      // Ahead in flight: to go, ETA, fuel left.
      cells(
        point("N0000.0 E00200.0"),
        "3,000" + sub("120"),
        "090" + sub("60"),
        "0:30" + (live ? sub("0:10") : ""),
        live ? "01:00Z" : "",
        "15.0" + sub("10.0 rem") + (live ? sub("27.2 left") : ""),
      ),
      // The totals, named.
      cells("Total", "", "&nbsp;" + sub("120"), "1:00", "", "30.0"),
    ];
    for (const [n, row] of want.entries()) {
      const got = rows[n + 1].slice(0, rows[n + 1].indexOf("</tr>") + 5);
      assert.ok(got.endsWith(row), n + ": " + row + " in " + got);
    }
    // Credited in the hints' smaller size.
    assert.ok(html.includes('<div class="sdc-hint">Names: &copy; openAIP'));
  }
});

test("pointHtml: no name below the ident where it is the ident, its details kept", () => {
  const { pointHtml } = app();
  const sub = (v) => '<div class="sdc-pos">' + v + "</div>";
  const pos = '<span class="sdc-nowrap">N5000.0 E00700.0</span>';
  for (const [args, want] of [
    // The sim's waypoint, named as its ident, of any case, trimmed.
    [["OBOLA", "", "", "OBOLA"], "OBOLA"],
    [["DENKO", "N5000.0 E00700.0", "", " denko "], "DENKO" + sub(sdcList(pos))],
    // Each of the details a part of the list.
    [
      ["EPZG", "", "TWR 118.755 · 189 ft", "EPZG"],
      "EPZG" + sub(sdcList("TWR 118.755", "189 ft")),
    ],
    // Another name stays, also one that only starts with the ident.
    [
      ["ECHO", "N5000.0 E00700.0", "", "ECHO 1"],
      "ECHO" + sub(sdcList("ECHO 1", pos)),
    ],
    [["E", "", "", "ECHO"], "E" + sub(sdcList("ECHO"))],
  ]) {
    assert.equal(pointHtml(...args), want, args.join("|"));
  }
});

/** Timers that fire when a test says: fire(ms) runs those of ms. */
function timers() {
  const pending = [];
  return {
    setTimeout: (fn, ms) => {
      pending.push({ fn, ms });
      return pending.length;
    },
    clearTimeout: (id) => {
      if (pending[id - 1]) {
        pending[id - 1].fn = null;
      }
    },
    fire: (ms) => {
      for (const t of pending) {
        if (t.ms === ms && t.fn) {
          const fn = t.fn;
          t.fn = null;
          fn();
        }
      }
    },
  };
}

test("fetchWithin: a request without an answer fails after 10 s, aborted", async () => {
  const clock = timers();
  const aborted = [];
  class AbortController {
    constructor() {
      this.signal = {};
    }
    abort() {
      aborted.push(true);
    }
  }
  const { fetchWithin, within } = app(
    {},
    {
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      AbortController,
      fetch: (url, options) => {
        assert.equal(options.cache, "no-store");
        assert.ok(options.signal);
        return new Promise(() => {});
      },
    },
  );
  const req = fetchWithin("http://127.0.0.1:49080/route");
  clock.fire(10000);
  await assert.rejects(req, /no answer in 10 s/);
  assert.equal(aborted.length, 1);

  // An answer in time is the answer, and its timer stopped.
  assert.equal(await within(Promise.resolve(7), 10000), 7);
  clock.fire(10000);
});

test("nearestFix: the points after two searches without an answer aren't looked for", async () => {
  // The sim's search never answers; its 10 s are up at once.
  const { nearestFix } = app(
    {},
    {
      setTimeout: (fn, ms) => (ms === 10000 ? setImmediate(fn) : null),
      clearTimeout: (t) => clearImmediate(t),
      msfssdk: {
        DisplayComponent: class {},
        Subject,
        FacilityRepository: { getRepository: () => ({}) },
        FacilitySearchType: { Intersection: "sW", Vor: "sV", Ndb: "sN" },
        FacilityType: { Intersection: "W", VOR: "V", NDB: "N" },
      },
    },
  );
  const hung = {
    startNearestSearchSession: () =>
      Promise.resolve({ searchNearest: () => new Promise(() => {}) }),
  };
  const look = { before: null, same: false, failed: 0, timeouts: 0 };
  const point = { lat: 50, lon: 7, type: "RadioAid" };
  for (let i = 0; i < 3; i++) {
    assert.equal(await nearestFix(hung, point, i, look), null);
  }
  assert.equal(look.timeouts, 2);
  assert.equal(look.failed, 3);
});

/**
 * A Sender in flight on the ground, its engines running, and the routes
 * old and new.
 */
function sender() {
  const values = Object.assign({}, C172, {
    "SIM ON GROUND": 1,
    "ENG COMBUSTION:1": 1,
    "NUMBER OF ENGINES": 1,
    "PLANE LONGITUDE": 0.01,
  });
  const scope = app(values);
  const route = (id, kg) => ({
    id,
    name: id,
    fuelUnit: "L",
    points: [
      { lat: 0, lon: 0 },
      { lat: 0, lon: 1 },
    ],
    loads: [{ name: "Pilot", fuel: false, amount: kg }],
  });
  return {
    s: new scope.Sender({}, null),
    values,
    old: route("old", 70),
    fresh: route("new", 90),
  };
}

test("Sender: the live log and Load go with the route the page shows", async () => {
  const { s, values, old, fresh } = sender();
  s.details.set({ route: old, legs: null, plan: null });
  s.route = fresh;
  s.tick();
  assert.equal(s.live.get().routeId, "old");

  s.showCanLoad();
  assert.equal(s.canLoad.get(), false);
  s.loadNewest();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(values["PAYLOAD STATION WEIGHT:1"], undefined);

  s.details.set({ route: Object.assign({}, fresh), legs: null, plan: null });
  s.showCanLoad();
  assert.equal(s.canLoad.get(), true);
  s.loadNewest();
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(
    Math.abs(values["PAYLOAD STATION WEIGHT:1"] - 90 * 2.20462262) < 1e-9,
  );

  // In the air, no Load.
  values["SIM ON GROUND"] = 0;
  s.showCanLoad();
  assert.equal(s.canLoad.get(), false);
});

test("Sender: the pilot log's leg and the GPS's waypoints go to SkyDemonConnect in a flight", () => {
  const { s, values, old } = sender();
  // Not before a tick in a flight.
  assert.doesNotMatch(s.routeUrl(), /&leg=|&gps/);
  // Encoded as any value, e.g. an apostrophe as %27.
  Object.assign(values, { "GPS WP NEXT ID": "o'x ", "GPS WP PREV ID": 0 });
  const route = Object.assign({}, old, {
    points: [
      { lat: 0, lon: 0, ident: "AA" },
      { lat: 0, lon: 1, ident: "O'X" },
    ],
  });
  s.details.set({ route, legs: null, plan: null });
  s.tick();
  assert.match(
    s.routeUrl(),
    /&leg=on%20the%20first%20leg%2C%20to%20O%27X%2C%20until%20the%20takeoff&gpsPrev=&gpsNext=O%27X$/,
  );
  // Each cut short, the leg's note to LEG_NOTE_MAX.
  values["GPS WP NEXT ID"] = "X".repeat(20);
  s.tracker.note = "on the leg to " + "Y".repeat(400);
  s.tick();
  const url = new URL(s.routeUrl());
  assert.equal(url.searchParams.get("leg").length, 300);
  assert.equal(url.searchParams.get("gpsNext"), "X".repeat(12));
});

test("Sender: the departure's frequencies its set-up looked up go to SkyDemonConnect, for the log", () => {
  const { s } = sender();
  assert.doesNotMatch(s.routeUrl(), /&freqs=/);
  s.setup.freqs =
    "EDDM's frequencies in the sim: Clearance DELIVERY 121.730, Ground APRON 121.705";
  const url = new URL(s.routeUrl());
  assert.equal(url.searchParams.get("freqs"), s.setup.freqs);
  s.setup.reset();
  assert.doesNotMatch(s.routeUrl(), /&freqs=/);
});

test("Sender: the tracker knows the route's points as the page and the avionics name them", () => {
  const { s, old } = sender();
  const route = Object.assign({}, old, {
    points: [
      { lat: 0, lon: 0.01, ident: "AA" },
      { lat: 0, lon: 1, name: "Somewhere" },
    ],
  });
  s.details.set({
    route,
    legs: { from: "AA", legs: [{ to: "USR01" }] },
    plan: null,
  });
  s.tick();
  assert.deepEqual(plain(s.tracker.names), ["AA", "USR01"]);
  assert.match(s.tracker.note, /^on the first leg, to USR01,/);
  s.details.set({ route, legs: null, plan: null });
  s.tick();
  assert.equal(s.tracker.names, null);
});

test("Sender: the nearest METAR goes with the live line each tick, looked up by the weather's, none before the engines run", () => {
  const { s, values } = sender();
  const gathered = [];
  const at = [];
  s.weather.gather = (flight) => gathered.push(flight);
  s.weather.nearest = (p) => {
    at.push([p.lat, p.lon]);
    return { ident: "EDJA", name: "", text: "EDJA 151150Z", m: 1852 };
  };
  s.tick();
  s.tick();
  assert.deepEqual(gathered, [s.flight, s.flight]);
  assert.deepEqual(at, [
    [0, 0.01],
    [0, 0.01],
  ]);
  assert.equal(s.live.get().metar.ident, "EDJA");

  // Before the engines run, as the live line: neither.
  values["ENG COMBUSTION:1"] = 0;
  s.tracker.reset();
  s.tick();
  assert.equal(s.live.get(), null);
  assert.equal(gathered.length, 2);
  assert.equal(at.length, 2);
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
    "PAYLOAD STATION COUNT": 2,
    "PAYLOAD STATION NAME:1": "Pilot",
    "PAYLOAD STATION NAME:2": "Copilot",
    "PAYLOAD STATION WEIGHT:2": 170,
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
      " the aircraft's own payload kept, not in the plan: Copilot 77 kg",
  );
});

test("loadsHtml: fuel, endurance, payloads, the aircraft's own, escaped", () => {
  const values = Object.assign({}, C172, { "PAYLOAD STATION WEIGHT:2": 170 });
  const { loadPlan, loadsHtml } = app(values);
  const route = {
    // Not SkyDemonConnect's units: never HTML.
    fuelUnit: "<b>L</b>",
    performance: {
      taxiFuel: 5,
      entries: [{ levelFt: 0, kt: 100, burn: 30 }],
    },
    levelFt: 3000,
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
    "<td>Endurance</td><td>3:00 h</td>",
    "after 5.0 L taxi fuel",
    '<td>Pilot</td><td>80 kg</td><td class="sdc-dim">→ Pilot</td>',
    "&lt;b&gt;Dog&lt;/b&gt;",
    "no such seat",
    "<td>Front passenger</td><td>77 kg</td>",
    "the aircraft's own, not in the plan: kept by Load",
  ]) {
    assert.ok(html.includes(text), text + " in " + html);
  }

  // Without tanks.
  const none = Object.assign({}, route, { fuelUnit: "kg" });
  const plan = loadPlan(none);
  plan.fuel = null;
  assert.match(loadsHtml({ route: none, plan }), /no tanks found/);
});

const LBS = 2.20462262;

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
    "SkyDemon's envelope up to 1280 kg, the sim's maximum mass 1200 kg",
  ]);

  // Smaller tanks; the maximum mass says what the envelope would.
  values["FUEL TANK LEFT MAIN CAPACITY"] = 14;
  values["FUEL TANK RIGHT MAIN CAPACITY"] = 14;
  route.profile.maxKg = 1280;
  assert.deepEqual(plain(aircraftCheck(route)), [
    "SkyDemon's empty weight 900 kg, the sim's 795 kg",
    "SkyDemon's maximum mass 1280 kg, the sim's 1200 kg",
    "SkyDemon's fuel capacity 154.0 L (148.0 usable), the sim's 106.0 L (28.0 gal)",
  ]);

  // Both above the sim's, apart: each.
  route.profile.envelopeMaxKg = 1350;
  assert.deepEqual(plain(aircraftCheck(route)).slice(1, 3), [
    "SkyDemon's maximum mass 1280 kg, the sim's 1200 kg",
    "SkyDemon's envelope up to 1350 kg, the sim's maximum mass 1200 kg",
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
    "SkyDemon's empty weight 1000 kg, the sim's 970 kg",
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
        '<div class="sdc-warn">SkyDemon&#39;s empty weight 900 kg,' +
        " the sim&#39;s 795 kg</div>" +
        '<div class="sdc-warn">SkyDemon&#39;s fuel capacity 300.0 L,' +
        " the sim&#39;s 151.4 L (40.0 gal)</div></div>",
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
      '<div class="sdc-warn">SkyDemon&#39;s empty weight 900 kg,' +
      " the sim&#39;s 795 kg</div></div>",
  );

  // Where they agree, nothing.
  values["EMPTY WEIGHT"] = 900 * LBS;
  assert.equal(loadsHtml({ route, plan: safeLoadPlan(route) }), "");
  route.loads = [{ name: "Fuel", fuel: true, amount: 50 }];
  assert.ok(
    !loadsHtml({ route, plan: safeLoadPlan(route) }).includes("sdc-check"),
  );
});

test("timesHtml: the block times, and the flight and block time", () => {
  const { timesHtml, noTimes } = app();
  assert.equal(timesHtml(noTimes()), "");
  const t = Object.assign(noTimes(), {
    engineStart: 36000,
    offBlocks: 36300,
    takeoff: 36600,
    landing: 40200,
  });
  // In two rows of four, each below its names, as the EFB's window is
  // narrow.
  assert.equal(
    timesHtml(t),
    '<table class="sdc-times">' +
      '<tr class="sdc-dim"><td>Engine start</td><td>Off blocks</td>' +
      "<td>Takeoff</td><td>Landing</td></tr>" +
      "<tr><td>10:00Z</td><td>10:05Z</td><td>10:10Z</td><td>11:10Z</td></tr>" +
      '<tr class="sdc-dim sdc-next"><td>On blocks</td><td>Engine stop</td>' +
      "<td>Flight</td><td>Block</td></tr>" +
      "<tr><td>-</td><td>-</td><td>1:00</td><td>-</td></tr></table>",
  );
  // Over midnight.
  t.onBlocks = 600;
  t.offBlocks = 86000;
  assert.match(timesHtml(t), /<td>0:17<\/td><\/tr><\/table>$/);
});

test("metarHtml: the nearest METAR's line, its station by its airport's name, how far, and its text from the station on", () => {
  const { metarHtml } = app();
  const text = (o) =>
    metarHtml(
      Object.assign(
        {
          ident: "EDJA",
          name: "MEMMINGEN ALLGAEU",
          text: "EDJA 151150Z 04003KT 9999 FEW040 05/M01 Q1028",
          m: 14.2 * 1852,
        },
        o,
      ),
    )
      .replace(/<[^>]*>/g, "")
      .replace(/\u00a0/g, " ");
  const report = "151150Z 04003KT 9999 FEW040 05/M01 Q1028";
  assert.equal(
    text({}),
    "METAR Memmingen Allgaeu (EDJA), 14 NM: EDJA " + report,
  );
  // Without a name, or one that is its code again.
  assert.equal(text({ name: "" }), "METAR EDJA, 14 NM: EDJA " + report);
  assert.equal(text({ name: "edja" }), "METAR EDJA, 14 NM: EDJA " + report);
  // A tenth below 10 NM, as the other texts.
  assert.equal(
    text({ m: 5.44 * 1852 }).split(":")[0],
    "METAR Memmingen Allgaeu (EDJA), 5.4 NM",
  );
  assert.equal(
    text({ m: 0.3 * 1852 }).split(":")[0],
    "METAR Memmingen Allgaeu (EDJA), 0.3 NM",
  );
  // On one line, without "METAR" or "SPECI" before it, which the line
  // starts with, nor the "=" at its end; a station other than the one
  // named kept, as the sim gives it.
  assert.equal(
    text({ text: " METAR  EDJA 151150Z\n04003KT 9999 FEW040 05/M01 Q1028= " }),
    "METAR Memmingen Allgaeu (EDJA), 14 NM: EDJA " + report,
  );
  assert.equal(
    text({ text: "SPECI EDJA " + report + "=" }),
    "METAR Memmingen Allgaeu (EDJA), 14 NM: EDJA " + report,
  );
  assert.equal(
    text({ text: "COR EDJA " + report }),
    "METAR Memmingen Allgaeu (EDJA), 14 NM: COR EDJA " + report,
  );
  // 200 characters at most, " …" with them, one longer cut after a
  // word; one of 200 whole.
  const long = "EDJA " + report + " RMK" + " AO2 SLP123".repeat(30);
  const cut = text({ text: long }).split("NM: ")[1];
  assert.ok(cut.length <= 200 && cut.length > 190, cut);
  assert.ok(cut.endsWith(" SLP123 …") || cut.endsWith(" AO2 …"), cut);
  assert.ok(long.startsWith(cut.slice(0, -2) + " "), cut);
  assert.equal(
    text({ text: "X".repeat(199) + " YY" }).split("NM: ")[1],
    "X".repeat(198) + " …",
  );
  const whole = "EDJA " + "X".repeat(195);
  assert.equal(text({ text: whole }).split("NM: ")[1], whole);
  assert.equal(text({ text: whole + "Y" }).split("NM: ")[1], "EDJA …");
  // Escaped, and its head kept together where a number and its unit are.
  const html = metarHtml({
    ident: "EDJA",
    name: "A <b> & B",
    text: "EDJA <x>",
    m: 14 * 1852,
  });
  assert.equal(
    html,
    '<div class="sdc-metar"><span class="sdc-dim">METAR A &lt;b&gt; &amp; B (EDJA), 14\u00a0NM:</span> EDJA &lt;x&gt;</div>',
  );
  // None without a METAR.
  assert.equal(metarHtml(null), "");
  assert.equal(metarHtml(undefined), "");
});

test("airportName: an airport's name in capitals alone cased as a name, any other as it is", () => {
  const { airportName } = app();
  for (const [name, want] of [
    ["MEMMINGEN ALLGAEU", "Memmingen Allgaeu"],
    ["FRANKFURT/MAIN", "Frankfurt/Main"],
    ["KOLN-BONN", "Koln-Bonn"],
    ["MÜNCHEN", "München"],
    ["ST. GALLEN-ALTENRHEIN", "St. Gallen-Altenrhein"],
    ["MT. HOOD", "Mt. Hood"],
    ["KING'S LYNN", "King's Lynn"],
    ["PILOT'S FIELD", "Pilot's Field"],
    ["CHICAGO O'HARE INTL", "Chicago O'Hare Intl"],
    ["D'ARCY", "D'Arcy"],
    ["L\u2019AQUILA", "L\u2019Aquila"],
    ["1ST AIR", "1st Air"],
    ["(HELI) 09L", "(Heli) 09l"],
    ["EDWARDS AFB", "Edwards AFB"],
    ["RAF BRIZE NORTON", "RAF Brize Norton"],
    ["NAS PENSACOLA", "NAS Pensacola"],
    ["SAFB", "Safb"],
    ["  ZELL AM SEE ", "Zell Am See"],
    ["Memmingen", "Memmingen"],
    ["McCarran Intl", "McCarran Intl"],
    ["EDJA", ""],
    ["edja", ""],
    ["", ""],
  ]) {
    assert.equal(airportName(name, "EDJA"), want, name);
  }
});

test("liveParts: speed, fuel, flow, wind and the heading to steer", () => {
  const { liveParts } = app();
  // As the page shows them, with dots between them.
  const liveText = (live, unit) => liveParts(live, unit).join(" · ");
  assert.equal(liveText(null, "L"), "");
  const live = {
    gs: 101.4,
    fob: 20,
    flow: 8,
    lbsPerGallon: 6,
    wind: { dir: 270, kt: 15.2 },
    heading: { deg: 93, mag: true },
  };
  assert.equal(
    liveText(live, "L"),
    "GS 101 kt · fuel 75.7 L (20.0 gal) on board · 30.3 L/h (8.0 gal/h)" +
      " · wind 270°T 15 kt · HDG 093°M on this leg",
  );
  live.wind = { dir: 0, kt: 0.2 };
  live.heading = null;
  live.flow = 0;
  assert.equal(
    liveText(live, "kg"),
    "GS 101 kt · fuel 54.4 kg (20.0 gal) on board · wind calm",
  );
});

test("headingFor: into the wind, none too slow or too windy", () => {
  const { headingFor } = app();
  const p = { lat: 0, lon: 0 };
  // Wind from the right: steer right of the track, without a variation
  // true.
  const h = headingFor(90, { dir: 180, kt: 20 }, 100, p);
  assert.equal(h.mag, false);
  assert.equal(h.deg, 102);
  assert.equal(headingFor(90, { dir: 90, kt: 20 }, 100, p).deg, 90);
  assert.equal(headingFor(90, { dir: 180, kt: 20 }, 10, p), null);
  assert.equal(headingFor(90, { dir: 180, kt: 120 }, 100, p), null);
});

test("profileHtml: the cruise as planned, true or indicated, the climb and descent", () => {
  const { profileHtml } = app();
  const route = {
    fuelUnit: "L",
    levelFt: 4500,
    performance: {
      cruise: "<i>65 %</i>",
      trueAirspeed: false,
      entries: [{ levelFt: 0, kt: 105, burn: 30 }],
      climbFpm: 700,
      climbFpmCeiling: 300,
      ceilingFt: "<img src=x>",
      climbKias: 75,
      descentFpm: 500,
      descentKias: 90,
    },
  };
  const html = profileHtml(route);
  assert.ok(!html.includes("<i>") && !html.includes("<img"), html);
  assert.ok(
    html.includes(
      "Cruise &lt;i&gt;65 %&lt;/i&gt;: 105 KIAS, 30.0 L/h (7.9 gal/h) at 4,500 ft",
    ),
    html,
  );
  assert.ok(html.includes("Descent 500 fpm at 90 KIAS"), html);
  assert.equal(profileHtml({ performance: null }), "");
});

test("routeHtml: units in the headings, short legs, rem, ATD, fuel below 0", () => {
  const { routeHtml, legsOf } = app();
  const route = {
    id: "r",
    name: "<b>Test</b>",
    fuelUnit: "L",
    points: [
      { lat: 0, lon: 0 },
      { lat: 0, lon: 0.005, levelFt: 1000 },
      { lat: 0, lon: 1.005, levelFt: 1000 },
    ],
    loads: [{ name: "Fuel", fuel: true, amount: 18 }],
    performance: {
      trueAirspeed: false,
      taxiFuel: 2,
      entries: [{ levelFt: 0, kt: 100, burn: 30 }],
    },
  };
  const d = { route, legs: legsOf(route, [null, null, null]) };
  const live = {
    routeId: "r",
    legIndex: 2,
    lbsPerGallon: 6,
    at: [null, null, { ete: 600, eta: 3600, fuel: -1 }],
    passed: [3000, 3060, null],
  };
  const html = routeHtml(d, live);
  // The name is the line's above, see routeSummaryHtml.
  assert.ok(html.startsWith('<table class="sdc-legs">'), html);
  for (const text of [
    // 0.3 NM to a tenth, at the true airspeed of 100 KIAS at 1000 ft.
    '<td>1,000<div class="sdc-pos">102</div></td><td>090<div class="sdc-pos">0.3</div></td>',
    // 18 L, less 2 L to taxi, less the legs'.
    '<div class="sdc-pos">16.0 rem</div>',
    '<div class="sdc-pos">15.9 rem</div>',
    '<span class="sdc-low">-1.7 rem</span>',
    '<tr class="sdc-passed"><td class="sdc-to">N0000.0 E00000.0</td>',
    '<td><span class="sdc-dim">ATD</span><div class="sdc-pos">00:50Z</div></td>',
    '<span class="sdc-low">-3.8 left</span>',
  ]) {
    assert.ok(html.includes(text), text + " in " + html);
  }
});

test("routeHtml: frequencies and elevations below the idents", () => {
  const { routeHtml, legsOf, facilityInfo } = app();
  const airport = {
    icao: "A      EDDP ",
    lat: 0,
    lon: 0,
    altitude: 141,
    runways: [{ elevation: 140 }],
    frequencies: [
      { type: 1, freqMHz: 126.105, name: "ATIS" },
      { type: 6, freqMHz: 121.1, name: "TWR" },
    ],
  };
  const afis = {
    icao: "A      EDAQ ",
    altitude: 30.48,
    frequencies: [{ type: 4, freqMHz: 122.6, name: "Halle Info" }],
  };
  const vor = { icao: "VED    LEG  ", freqMHz: 115.95, lat: 0, lon: 1 };
  const ndb = { icao: "NEB    HAL  ", freqMHz: 345, lat: 0, lon: 2 };
  assert.equal(facilityInfo(airport), "TWR 121.100 · ATIS 126.105 · 463 ft");
  assert.equal(facilityInfo(afis), "AFIS 122.600 · 100 ft");
  // Without a Tower, CTAF or Unicom, its FSS named after it, as the
  // cockpit set-up's Radio, as at EDMK; not one of another name.
  const edmk = {
    icao: "A      EDMK ",
    name: "KEMPTEN-DURACH",
    frequencies: [
      { type: 11, freqMHz: 128.95, name: "LANGEN INFORMATION" },
      { type: 11, freqMHz: 124.005, name: "KEMPTEN" },
    ],
  };
  assert.equal(facilityInfo(edmk), "RADIO 124.005");
  // Before a Multicom, as the set-up tunes it, but after a Tower.
  const multicom = { type: 2, freqMHz: 122.9, name: "MULTICOM" };
  edmk.frequencies.push(multicom);
  assert.equal(facilityInfo(edmk), "RADIO 124.005");
  edmk.frequencies.push({ type: 6, freqMHz: 118.1, name: "TOWER" });
  assert.equal(facilityInfo(edmk), "TWR 118.100");
  // One named a FIS's as AFIS, as a CTAF so named would be.
  const lklt = {
    icao: "A      LKLT ",
    name: "PRAHA LETNANY",
    city: "Praha",
    frequencies: [
      { type: 11, freqMHz: 124.6, name: "PRAHA INFORMATION" },
      { type: 11, freqMHz: 122.6, name: "LETNANY INFORMATION" },
    ],
  };
  assert.equal(facilityInfo(lklt), "AFIS 122.600");
  // Before a Unicom that is another's FIS.
  const unicom = { type: 3, freqMHz: 128.95, name: "LANGEN INFORMATION" };
  assert.equal(
    facilityInfo(
      Object.assign({}, edmk, { frequencies: [unicom, edmk.frequencies[1]] }),
    ),
    "RADIO 124.005",
  );
  // Without the field's own FSS, the Multicom; without that, none.
  edmk.frequencies = [edmk.frequencies[0], multicom];
  assert.equal(facilityInfo(edmk), "MULTICOM 122.900");
  edmk.frequencies.pop();
  assert.equal(facilityInfo(edmk), "");
  // A frequency listed twice, as at EDAQ, on the 25 kHz grid and as the
  // 8.33 kHz channel of the same frequency: by the channel.
  const edaq = {
    icao: "A      EDAQ ",
    frequencies: [
      { type: 11, freqMHz: 135.155, name: "OPPIN" },
      { type: 6, freqMHz: 135.15, name: "Oppin Info" },
      { type: 1, freqMHz: 118.75, name: "ATIS" },
    ],
  };
  assert.equal(facilityInfo(edaq), "TWR 135.155 · ATIS 118.750");
  edaq.frequencies.push({ type: 4, freqMHz: 118.755, name: "CTAF" });
  assert.equal(facilityInfo(edaq), "TWR 135.155 · ATIS 118.755");
  assert.equal(facilityInfo(vor), "115.95");
  assert.equal(facilityInfo(ndb), "345 kHz");
  assert.equal(facilityInfo({ icao: "WED    ERUKI" }), "");
  // Of a newer framework, by the kind its IcaoValue tells, without icao.
  const value = { __Type: "JS_ICAO", type: "V", region: "ED", ident: "LEG" };
  assert.equal(facilityInfo({ icaoStruct: value, freqMHz: 115.95 }), "115.95");

  const route = {
    id: "r",
    name: "Test",
    points: [
      { lat: 0, lon: 0, aerodrome: true },
      { lat: 0, lon: 1 },
      { lat: 0, lon: 2 },
    ],
  };
  const legs = legsOf(route, [airport, vor, ndb]);
  const html = routeHtml({ route, legs }, null);
  assert.ok(
    html.includes(
      'EDDP<div class="sdc-pos">' +
        sdcList("TWR 121.100", "ATIS 126.105", "463 ft") +
        "</div>",
    ),
    html,
  );
  assert.ok(
    html.includes('LEG<div class="sdc-pos">' + sdcList("115.95") + "</div>"),
    html,
  );
});

test("routeNameOf: DEP-DEST where the sim has both airports, else the file's", () => {
  const { routeNameOf } = app();
  const dep = { icao: "A      EDDP " };
  const dest = { icao: "A      EDDF " };
  const route = {
    name: "Leipzig - Frankfurt",
    points: [{ aerodrome: true }, {}, { aerodrome: true }],
  };
  assert.equal(routeNameOf(route, [dep, null, dest]), "EDDP-EDDF");
  assert.equal(routeNameOf(route, [dep, null, null]), "Leipzig - Frankfurt");
  assert.equal(routeNameOf(route, null), "Leipzig - Frankfurt");
});

// A round trip, A to B to C and back to A, the usual local flight.
const ROUND_TRIP = {
  id: "round",
  points: [
    { lat: 50, lon: 8 },
    { lat: 50, lon: 8.5 },
    { lat: 50.4, lon: 8.25 },
    { lat: 50, lon: 8 },
  ],
};

test("follow: a round trip holds its first leg on the ground until the takeoff", () => {
  const state = { zulu: 1000, gs: 10, ground: true, running: true };
  const { tick } = tracker(state);
  // Taxiing at A, towards C, nearer to the last leg than the first.
  for (const [lat, lon] of [
    [50.0, 8.0],
    [50.003, 8.001],
    [50.006, 8.0005],
  ]) {
    const { live } = tick({ lat, lon }, ROUND_TRIP);
    assert.equal(live.legIndex, 1);
    assert.deepEqual(plain(live.passed), [null, null, null, null]);
  }
  // Takeoff at 1004, on towards B.
  tick({ ground: false, gs: 60, agl: 20 }, ROUND_TRIP);
  let { live } = tick({ gs: 90, lat: 50, lon: 8.1 }, ROUND_TRIP);
  assert.equal(live.legIndex, 1);
  assert.deepEqual(plain(live.passed), [1004, null, null, null]);
  ({ live } = tick({ lon: 8.5 }, ROUND_TRIP));
  assert.equal(live.legIndex, 2);
  ({ live } = tick({ lat: 50.4, lon: 8.25 }, ROUND_TRIP));
  assert.equal(live.legIndex, 3);
  // Back near A: the last leg, and the landing there.
  ({ live } = tick({ lat: 50.01, lon: 8.0 }, ROUND_TRIP));
  assert.equal(live.legIndex, 3);
  ({ live } = tick({ lat: 50, ground: true, agl: 0, gs: 50 }, ROUND_TRIP));
  assert.deepEqual(plain(live.passed), [1004, 1006, 1007, 1009]);
});

test("follow: a route picked up in the air just after a round trip's takeoff", () => {
  const state = {
    zulu: 1000,
    gs: 90,
    ground: false,
    running: true,
    agl: 500,
    lat: 50.002,
    lon: 8.001,
  };
  const { tick } = tracker(state);
  const { live } = tick({}, ROUND_TRIP);
  assert.equal(live.legIndex, 1);
  assert.equal(live.passed[0], null);
});

test("follow: a figure of eight goes on along the route where it crosses", () => {
  const state = {
    zulu: 1000,
    gs: 90,
    ground: false,
    running: true,
    agl: 2000,
  };
  const { tick } = tracker(state);
  // Out on a diagonal, along the top, back on the other diagonal across
  // the first, and along the bottom home.
  const eight = {
    id: "eight",
    points: [
      { lat: 50, lon: 8 },
      { lat: 50.2, lon: 8.4 },
      { lat: 50.2, lon: 8 },
      { lat: 50, lon: 8.4 },
      { lat: 50, lon: 8 },
    ],
  };
  let { live } = tick({ lat: 50.05, lon: 8.1 }, eight);
  assert.equal(live.legIndex, 1);
  // At the crossing, on the first leg.
  ({ live } = tick({ lat: 50.1, lon: 8.2 }, eight));
  assert.equal(live.legIndex, 1);
  ({ live } = tick({ lat: 50.2, lon: 8.4 }, eight));
  assert.equal(live.legIndex, 2);
  ({ live } = tick({ lat: 50.2, lon: 8 }, eight));
  assert.equal(live.legIndex, 3);
  // At the crossing again, on the third.
  ({ live } = tick({ lat: 50.1, lon: 8.2 }, eight));
  assert.equal(live.legIndex, 3);
  ({ live } = tick({ lat: 50, lon: 8.4 }, eight));
  assert.equal(live.legIndex, 4);
});

test("follow: an early turn passes the point, as does flying past it", () => {
  const state = {
    zulu: 1000,
    gs: 90,
    ground: false,
    running: true,
    agl: 2000,
  };
  const { tick } = tracker(state);
  const route = {
    id: "turn",
    points: [
      { lat: 0, lon: 0 },
      { lat: 0, lon: 1 },
      { lat: 1, lon: 1 },
    ],
  };
  tick({ lat: 0, lon: 0.5 }, route);
  // Turned 1.8 NM before the point, north as the next leg goes: passed
  // there, once 3 NM on.
  tick({ lat: 0, lon: 0.97 }, route);
  let { live } = tick({ lat: 0.045, lon: 0.97 }, route);
  assert.equal(live.legIndex, 1);
  ({ live } = tick({ lat: 0.055, lon: 0.97 }, route));
  assert.equal(live.legIndex, 2);
  assert.equal(live.passed[1], 1002);
});

/** Ticks along a line from a to b, every 0.1 NM, in NM east and north. */
function along(tick, route, a, b, change) {
  const k = Math.cos((50 * Math.PI) / 180);
  const n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.1));
  let out = null;
  for (let i = 1; i <= n; i++) {
    const x = a[0] + ((b[0] - a[0]) * i) / n;
    const y = a[1] + ((b[1] - a[1]) * i) / n;
    out = tick(
      Object.assign({ lat: 50 + y / 60, lon: x / (60 * k) }, change),
      route,
    );
  }
  return out;
}

/** A route of points in NM east and north of 50° N 0°. */
function nmRoute(id, points) {
  const k = Math.cos((50 * Math.PI) / 180);
  return {
    id,
    points: points.map(([x, y]) => ({ lat: 50 + y / 60, lon: x / (60 * k) })),
  };
}

test("follow: out and back, turned back short of the far point", () => {
  for (const short of [0.6, 1]) {
    const state = { zulu: 1000, gs: 0, ground: true, running: true };
    const { tick } = tracker(state);
    const route = nmRoute("back", [
      [0, 0],
      [0, 10],
      [0, 0],
    ]);
    along(tick, route, [0, 0], [0, 0.3], { gs: 50 });
    along(tick, route, [0, 0.3], [0, 10 - short], {
      ground: false,
      gs: 100,
      agl: 1000,
    });
    let { live } = along(tick, route, [0, 10 - short], [0, 5], {});
    assert.equal(live.legIndex, 2, short + " NM short");
    along(tick, route, [0, 5], [0, 0], {});
    ({ live } = tick({ ground: true, agl: 0, gs: 50 }, route));
    assert.ok(
      live.passed.every((t) => t !== null),
      short + " NM short",
    );
  }
});

test("follow: a detour inside the first leg stays on it", () => {
  const state = {
    zulu: 1000,
    gs: 100,
    ground: false,
    running: true,
    agl: 1000,
  };
  const { tick } = tracker(state);
  const route = nmRoute("acute", [
    [0, 0],
    [0, 10],
    [3, 3],
    [6, 0],
  ]);
  along(tick, route, [0, 0.5], [0, 5], {});
  // Towards the next leg, which passes 1.3 NM off, and back.
  let { live } = along(tick, route, [0, 5], [1.8, 5], {});
  assert.equal(live.legIndex, 1);
  ({ live } = along(tick, route, [1.8, 5], [0, 6], {}));
  assert.equal(live.legIndex, 1);
  ({ live } = along(tick, route, [0, 6], [0, 10], {}));
  assert.equal(live.legIndex, 2);
});

test("follow: picked up on final of a round trip, on its last leg", () => {
  const route = nmRoute("tri", [
    [0, 0],
    [0, 10],
    [10, 10],
    [0, 0],
  ]);
  const state = {
    zulu: 1000,
    gs: 100,
    ground: false,
    running: true,
    agl: 500,
  };
  const { tick } = tracker(state);
  // Coming from the north-east, 0.8 NM out: picked once it is seen
  // flying, at its second tick, held at the first leg before.
  let { live } = tick(
    { lat: route.points[0].lat + 1 / 60, lon: route.points[0].lon, track: 225 },
    route,
  );
  assert.equal(live.legIndex, 1);
  ({ live } = along(tick, route, [0.9, 0.9], [0.8, 0.8], { track: 225 }));
  assert.equal(live.legIndex, 3);
  // Just after the takeoff, northbound: the first.
  const after = tracker(Object.assign({}, state, { zulu: 2000 }));
  ({ live } = along(after.tick, route, [0, 0.4], [0, 0.6], { track: 0 }));
  assert.equal(live.legIndex, 1);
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

test("blockTimes: taxiing out again after on blocks, the engine running", () => {
  const state = { zulu: 1000, gs: 0, ground: true, running: false };
  const { tick } = tracker(state);
  tick({});
  tick({ running: true, gs: 0 });
  tick({ gs: 10 });
  tick({ gs: 60, ground: false, agl: 10 });
  tick({ gs: 100, agl: 1000 });
  tick({ ground: true, agl: 0, gs: 60 });
  tick({ gs: 10 });
  // On blocks at 1008, the engine left running for two minutes.
  stand(tick, 120);
  assert.equal(tick({ gs: 2 }).times.onBlocks, 1008);
  // Moving off: the flight's times until the next takeoff.
  let { times } = tick({ gs: 10 });
  assert.equal(times.takeoff, 1004);
  assert.equal(times.onBlocks, null);
  tick({ gs: 60 });
  tick({ ground: false, agl: 10 });
  ({ times } = tick({ agl: 1000, gs: 100 }));
  assert.deepEqual(plain(times), {
    engineStart: null,
    offBlocks: 1129,
    takeoff: 1131,
    landing: null,
    onBlocks: null,
    engineStop: null,
  });
});

test("blockTimes: a long hold while taxiing in keeps the flight's times", () => {
  const state = { zulu: 1000, gs: 0, ground: true, running: false };
  const { tick } = tracker(state);
  tick({});
  tick({ running: true, gs: 0 });
  tick({ gs: 10 });
  tick({ gs: 60, ground: false, agl: 10 });
  tick({ gs: 100, agl: 1000 });
  tick({ ground: true, agl: 0, gs: 60 });
  tick({ gs: 10 });
  // Holding short of a runway for over two minutes, then on to parking.
  stand(tick, 130);
  tick({ gs: 10 });
  tick({ gs: 10 });
  stand(tick, 6);
  const { times } = tick({ running: false });
  assert.deepEqual(plain(times), {
    engineStart: 1002,
    offBlocks: 1003,
    takeoff: 1004,
    landing: 1006,
    onBlocks: 1140,
    engineStop: 1146,
  });
});

test("blockTimes: a short stop while taxiing in isn't on blocks", () => {
  const state = { zulu: 1000, gs: 0, ground: true, running: false };
  const { tick } = tracker(state);
  tick({});
  tick({ running: true, gs: 0 });
  tick({ gs: 10 });
  tick({ gs: 60, ground: false, agl: 10 });
  tick({ gs: 100, agl: 1000 });
  tick({ ground: true, agl: 0, gs: 60 });
  stand(tick, 10);
  let { times } = tick({ gs: 10 });
  assert.equal(times.onBlocks, null);
  assert.equal(times.takeoff, 1004);
  stand(tick, 6);
  ({ times } = tick({ running: false }));
  assert.equal(times.takeoff, 1004);
  assert.equal(times.onBlocks, 1018);
});

/**
 * A helicopter's flight from its pad, straight up and down at gs 0, its
 * engine started: landed at 1007, stood for stood seconds after.
 */
function hover(tick, stood) {
  tick({ running: true }); // engine start
  tick({ ground: false, agl: 10 }); // lift-off, off blocks
  tick({ agl: 100 }); // takeoff
  tick({ agl: 1000, gs: 100 });
  tick({ agl: 5, gs: 0 });
  tick({ ground: true, agl: 0 }); // landing
  stand(tick, stood);
}

test("blockTimes: a helicopter lifting off and touching down straight up", () => {
  const state = { zulu: 1000, gs: 0, ground: true, running: false };
  const { tick } = tracker(state);
  tick({});
  hover(tick, 8);
  let { times } = tick({});
  assert.deepEqual(plain(times), {
    engineStart: 1002,
    offBlocks: 1003,
    takeoff: 1003,
    landing: 1007,
    onBlocks: 1007,
    engineStop: null,
  });
  // Up again after a short stand, the same flight, for 10 minutes.
  tick({ ground: false, agl: 10 });
  tick({ agl: 500 });
  for (let i = 0; i < 600; i++) {
    tick({ agl: 1000, gs: 100 });
  }
  tick({ agl: 5, gs: 0 });
  // The stand before is none of this landing's.
  ({ times } = tick({ ground: true, agl: 0 }));
  assert.equal(times.landing, 1620);
  assert.equal(times.onBlocks, null);
  stand(tick, 6);
  ({ times } = tick({ running: false }));
  assert.deepEqual(plain(times), {
    engineStart: 1002,
    offBlocks: 1003,
    takeoff: 1003,
    landing: 1620,
    onBlocks: 1620,
    engineStop: 1627,
  });
});

test("blockTimes: a helicopter lifting off after two minutes on blocks starts the next flight", () => {
  const state = { zulu: 1000, gs: 0, ground: true, running: false };
  const { tick } = tracker(state);
  tick({});
  hover(tick, 125);
  assert.equal(tick({}).times.onBlocks, 1007);
  tick({ ground: false, agl: 10 }); // lift-off at 1134
  // Flies once it climbs on, moving.
  tick({ agl: 100 });
  const { times } = tick({ agl: 150 });
  assert.deepEqual(plain(times), {
    engineStart: null,
    offBlocks: 1134,
    takeoff: 1134,
    landing: null,
    onBlocks: null,
    engineStop: null,
  });
});

test("blockTimes: started in the air, a bounce or a touch and go is no takeoff", () => {
  const state = {
    zulu: 1000,
    gs: 100,
    ground: false,
    running: true,
    agl: 2000,
  };
  const { tick } = tracker(state);
  tick({});
  tick({ agl: 1000 });
  tick({ ground: true, agl: 0, gs: 60 }); // touches at 1003
  // Bounces for three seconds.
  tick({ ground: false, agl: 3, gs: 55 });
  tick({ agl: 8 });
  tick({ agl: 4 });
  let { times } = tick({ ground: true, agl: 0, gs: 50 }); // lands at 1007
  assert.equal(times.takeoff, null);
  assert.equal(times.landing, 1007);
  // And goes, around the circuit, to land at 1015.
  tick({ ground: false, agl: 20, gs: 60 });
  for (let i = 0; i < 6; i++) {
    tick({ agl: 1000, gs: 90 });
  }
  ({ times } = tick({ ground: true, agl: 0, gs: 55 }));
  assert.equal(times.takeoff, null);
  assert.equal(times.landing, 1015);
});

test("blockTimes: the ground flag dropping for a moment at the stand isn't off blocks", () => {
  const state = {
    zulu: 1000,
    gs: 0,
    ground: true,
    running: true,
    runway: false,
  };
  const { tick } = tracker(state);
  tick({});
  tick({});
  tick({ ground: false, agl: 1 }); // at 1003, as it settles
  tick({ ground: true, agl: 0 });
  stand(tick, 95);
  const { times } = tick({ gs: 10 }); // taxiing at 1100
  assert.equal(times.offBlocks, 1100);
});

test("blockTimes: after two minutes on blocks, the ground flag dropping for a moment isn't moving off", () => {
  const state = { zulu: 1000, gs: 0, ground: true, running: false };
  const { tick } = tracker(state);
  tick({});
  hover(tick, 125);
  tick({ ground: false, agl: 2 }); // at 1133, for a moment
  tick({ ground: true, agl: 0 });
  tick({ gs: 10 });
  tick({ gs: 60 });
  tick({ ground: false, agl: 10 });
  const { times } = tick({ agl: 100 });
  // A turnaround still, off blocks as it moved off.
  assert.equal(times.offBlocks, 1135);
  assert.equal(times.takeoff, 1137);
});

test("blockTimes: hovering off blocks onto a taxiway keeps the flight", () => {
  const state = { zulu: 1000, gs: 0, ground: true, running: false };
  const { tick } = tracker(state);
  tick({});
  hover(tick, 8); // on blocks at 1007
  // Up for six seconds, low and slow, and down rolling.
  for (let i = 0; i < 6; i++) {
    tick({ ground: false, agl: 10 });
  }
  tick({ ground: true, agl: 0, gs: 5 });
  tick({ gs: 10 });
  tick({ gs: 60 });
  tick({ ground: false, agl: 10 });
  const { times } = tick({ agl: 100 });
  assert.equal(times.offBlocks, 1003);
  assert.equal(times.takeoff, 1003);
});

test("follow: without an engine, e.g. a glider, the takeoff is the start's ATD", () => {
  const state = {
    zulu: 1000,
    gs: 0,
    ground: true,
    running: false,
    lat: 50,
    lon: 8,
  };
  const { tick } = tracker(state);
  assert.equal(tick({}, ROUND_TRIP).live, null);
  assert.equal(tick({ gs: 20, lon: 8.001 }, ROUND_TRIP).live, null); // on tow
  const { live, times } = tick(
    { gs: 45, ground: false, agl: 10, lon: 8.003 },
    ROUND_TRIP,
  );
  assert.equal(times.takeoff, 1003);
  assert.equal(live.legIndex, 1);
  assert.deepEqual(plain(live.passed), [1003, null, null, null]);
  // Off blocks needs an engine.
  assert.equal(times.offBlocks, null);
});

test("follow: a direct route after a landing gets no ATA of it, but of its own", () => {
  const state = {
    zulu: 1000,
    gs: 100,
    ground: false,
    running: true,
    agl: 1000,
    lat: 50,
    lon: 8.4,
  };
  const { tick } = tracker(state);
  const ab = {
    id: "ab",
    points: [
      { lat: 50, lon: 8 },
      { lat: 50, lon: 8.5 },
    ],
  };
  const bc = {
    id: "bc",
    points: [
      { lat: 50, lon: 8.5 },
      { lat: 50, lon: 9 },
    ],
  };
  tick({}, ab);
  tick({ lon: 8.45 }, ab);
  let { live } = tick({ lon: 8.5, ground: true, agl: 0, gs: 50 }, ab);
  assert.deepEqual(plain(live.passed), [null, 1003]);
  stand(tick, 20);
  // B to C, at B.
  ({ live } = tick({}, bc));
  assert.equal(live.legIndex, 1);
  assert.deepEqual(plain(live.passed), [null, null]);
  tick({ gs: 60, lon: 8.501 }, bc);
  tick({ ground: false, agl: 100, gs: 80, lon: 8.51 }, bc); // takeoff at 1026
  tick({ agl: 1000, lon: 8.8 }, bc);
  ({ live } = tick({ ground: true, agl: 0, gs: 50, lon: 9 }, bc));
  assert.deepEqual(plain(live.passed), [1026, 1028]);
});

/**
 * A Sender with fetch net.fetch, set by a test, and its notifications in
 * notes, installed with token, if given.
 */
function talking(net, token) {
  const notes = [];
  const values = Object.assign({}, C172, { "E:ZULU TIME": 3600 });
  const scope = app(
    values,
    {
      fetch: (...a) => net.fetch(...a),
    },
    token,
  );
  const s = new scope.Sender(
    {},
    {
      addNotification: (n) => notes.push(n.description),
      deletePermanentNotification: () => {},
    },
  );
  s.away = false;
  return { s, notes, values };
}

/**
 * A response of SkyDemonConnect's: status, its body, text, or a value as
 * JSON, none without.
 */
function response(status, body) {
  let text = "";
  if (typeof body === "string") {
    text = body;
  } else if (body !== undefined) {
    text = JSON.stringify(body);
  }
  return {
    ok: status === 200,
    status,
    headers: { get: () => null },
    text: () => Promise.resolve(text),
  };
}

test("Sender: SkyDemonConnect's notices, each once, the oldest first, a warning until dismissed, told back by the next poll", async () => {
  const net = {};
  const shown = [];
  const values = Object.assign({}, C172, { "E:ZULU TIME": 3600 });
  const scope = app(values, { fetch: (...a) => net.fetch(...a) });
  const s = new scope.Sender(
    {},
    {
      addNotification: (n) => shown.push(n),
      deletePermanentNotification: () => {},
    },
  );
  s.away = false;
  let polled = 0;
  s.pollNow = () => polled++;
  const asked = [];
  let body = {
    reason: "",
    notices: [
      { id: 12, text: "SimBrief's new plan EDDK–EDLN waits", warning: false },
      { id: 11, text: "openAIP refused the API key", warning: true },
      { id: 0, text: "no ID" },
      { id: 13, text: "" },
      { id: 1.5, text: "not whole" },
      "x",
    ],
  };
  net.fetch = (url) => {
    asked.push(url);
    return Promise.resolve(response(body.points ? 200 : 404, body));
  };
  await s.pollOnce();
  const seen = () =>
    shown.map((n) => [n.description, n.style, n.type, n.title || ""]);
  assert.deepEqual(seen(), [
    ["openAIP refused the API key", "warning", "permanent", "SkyDemonConnect"],
    ["SimBrief's new plan EDDK–EDLN waits", "info", "temporary", ""],
  ]);
  assert.doesNotMatch(asked[0], /seen=/);
  // Told back at once.
  assert.equal(polled, 1);

  // The same again, as SkyDemonConnect hadn't heard yet: none again, and
  // the next poll tells the highest shown.
  await s.pollOnce();
  assert.equal(shown.length, 2);
  assert.equal(polled, 1);
  assert.match(asked[1], /&seen=12&nonce=/);

  // With a route too.
  body = {
    id: "r",
    name: "EDDK-EDLN",
    points: [
      { lat: 50.87, lon: 7.14 },
      { lat: 51.23, lon: 6.5 },
    ],
    notices: [
      { id: 14, text: "Updated to v1.1.0 (Releases).", warning: false },
    ],
  };
  await s.pollOnce();
  assert.deepEqual(seen()[2], [
    "Updated to v1.1.0 (Releases).",
    "info",
    "temporary",
    "",
  ]);
  assert.equal(s.notices.query(), "&seen=14");
});

test("Sender: a notice that can't be shown isn't tried again, nor told as shown, nor any after it", () => {
  const scope = app({});
  const s = new scope.Sender({}, null);
  assert.equal(s.notices.takeIn([{ id: 3, text: "x", warning: true }]), false);
  assert.equal(s.notices.query(), "");
  const tried = [];
  s.notices.notify = (text) => {
    tried.push(text);
    return text === "b" ? null : {};
  };
  const notices = [
    { id: 12, text: "c", warning: false },
    { id: 10, text: "a", warning: false },
    { id: 11, text: "b", warning: true },
  ];
  assert.equal(s.notices.takeIn(notices), true);
  assert.deepEqual(tried, ["a", "b", "c"]);
  assert.equal(s.notices.query(), "&seen=10");
  assert.equal(s.notices.takeIn(notices), false);
  assert.deepEqual(tried, ["a", "b", "c"]);
  assert.equal(s.notices.query(), "&seen=10");
});

test("Sender: no answer, an error and SkyDemonConnect's reason for no route", async () => {
  const net = {};
  const { s } = talking(net);
  net.fetch = () => Promise.reject(new TypeError("Failed to fetch"));
  // Less often only from the third in a row on, as it says so.
  for (const wait of [3000, 3000, 30000]) {
    assert.equal(await s.pollOnce(), wait);
  }
  assert.equal(
    s.status.get(),
    "SkyDemonConnect isn't answering: start it, and tick Start with MSFS",
  );
  net.fetch = () => Promise.resolve(response(500));
  assert.equal(await s.pollOnce(), 30000);
  assert.equal(
    s.status.get(),
    "SkyDemonConnect answers with an error: see SkyDemonConnect.log",
  );
  net.fetch = () =>
    Promise.resolve(
      response(404, {
        reason: "SkyDemon's Routes folder can't be read: see the log",
      }),
    );
  assert.equal(await s.pollOnce(), 3000);
  assert.equal(
    s.status.get(),
    "SkyDemonConnect: SkyDemon's Routes folder can't be read: see the log",
  );
  // An older SkyDemonConnect says no reason.
  net.fetch = () => Promise.resolve(response(404));
  await s.pollOnce();
  assert.equal(
    s.status.get(),
    "No SkyDemon route on this PC yet: save one in SkyDemon on the PC",
  );
});

test("Sender: installed, it takes routes only of the copy that installed it", async () => {
  const net = {};
  const { s } = talking(net, TOKEN);
  const reason = response(404, {
    reason: "SkyDemon's Routes folder not found",
  });
  const notOurs =
    "Another program or an older SkyDemonConnect answers: routes not taken";
  net.fetch = () => Promise.resolve(reason);
  for (const wait of [3000, 3000, 30000]) {
    assert.equal(await s.pollOnce(), wait);
  }
  assert.equal(s.status.get(), notOurs);
  net.fetch = provenBy("another copy's token!!!", reason);
  assert.equal(await s.pollOnce(), 30000);
  assert.equal(s.status.get(), notOurs);
  assert.equal(s.route, null);

  net.fetch = provenBy(TOKEN, reason);
  assert.equal(await s.pollOnce(), 3000);
  assert.equal(
    s.status.get(),
    "SkyDemonConnect: SkyDemon's Routes folder not found",
  );

  // Nor does it take another program's word that a page opened.
  s.files.id = "r";
  const opened = { ...response(200, ""), status: 204 };
  net.fetch = () => Promise.resolve(opened);
  await s.fileOnVatsim();
  assert.equal(
    s.fileStatus.get(),
    "VATSIM: not opened (another program or an older SkyDemonConnect answers)",
  );
  net.fetch = provenBy(TOKEN, opened);
  await s.planInSimBrief();
  assert.match(s.fileStatus.get(), /^SimBrief: opened in the PC's browser/);
});

test("Sender: installed, its set-up's text of ' ( ) ! * and beyond ASCII is proven as the sim's browser engine sends it", async () => {
  const net = {};
  const { s } = talking(net, TOKEN);
  const state =
    "Cockpit set-up waits for the avionics' power (off!) * Zürich ✈ 𝄞";
  s.setup.state = state;
  const reason = response(404, {
    reason: "SkyDemon's Routes folder not found",
  });
  // Proven of the target as the engine sends it, see provenBy.
  const proven = provenBy(TOKEN, reason);
  const urls = [];
  net.fetch = (url, init) => {
    urls.push(url);
    return proven(url, init);
  };
  assert.equal(await s.pollOnce(), 3000);
  assert.equal(
    s.status.get(),
    "SkyDemonConnect: SkyDemon's Routes folder not found",
  );
  // Each value as RFC 3986 has it, which the engine leaves as it is.
  const u = new URL(urls[0]);
  assert.equal(u.href, urls[0]);
  assert.equal(u.searchParams.get("setup"), state);
  assert.match(
    urls[0],
    new RegExp("&setup=" + escapeRe(queryEncoded(state)) + "&"),
  );
});

test("Sender: an update says once to quit MSFS while it waits, to see the tray while refused, else to restart", async () => {
  for (const [installed, want] of [
    ["updating", "quit MSFS"],
    ["refused", "see its tray menu"],
    ["newer", "restart MSFS"],
  ]) {
    const net = {};
    const { s, notes } = talking(net);
    net.fetch = () =>
      Promise.resolve(
        Object.assign(response(404), {
          headers: {
            get: (name) =>
              name === "Skydemonconnect-Plugin" ? installed : null,
          },
        }),
      );
    await s.pollOnce();
    await s.pollOnce();
    assert.deepEqual(notes, [
      "SkyDemonConnect was updated: " + want + " to update its EFB app as well",
    ]);
  }
});

test("Sender: File on VATSIM says it opens right away, and why not", async () => {
  const net = {};
  const { s } = talking(net);
  s.files.id = "r";
  let answer;
  net.fetch = () =>
    new Promise((resolve) => {
      answer = resolve;
    });
  const filing = s.fileOnVatsim();
  assert.equal(s.fileStatus.get(), "VATSIM: opening on the PC…");
  answer(response(404, "no route saved yet"));
  await filing;
  assert.equal(s.fileStatus.get(), "VATSIM: not opened (no route saved yet)");

  net.fetch = () => Promise.reject(new TypeError("Failed to fetch"));
  await s.fileOnVatsim();
  assert.equal(
    s.fileStatus.get(),
    "VATSIM: not opened (SkyDemonConnect didn't answer)",
  );
});

test("Sender: Plan in SimBrief asks for SimBrief's page as File on VATSIM does", async () => {
  const net = {};
  const { s } = talking(net);
  s.files.id = "r";
  const asked = [];
  // SkyDemonConnect answers 204, which fetch counts as ok.
  let answer = { ...response(200, ""), status: 204 };
  net.fetch = (url, init) => {
    // Each with a nonce of its own: see the proof's tests.
    asked.push([
      url.replace(/nonce=[0-9a-f]{32}$/, "nonce=N"),
      init.method,
      init.headers,
    ]);
    return Promise.resolve(answer);
  };
  await s.planInSimBrief();
  assert.deepEqual(plain(asked), [
    [
      "http://127.0.0.1:49080/simbrief?nonce=N",
      "POST",
      { "Skydemonconnect-File": "1" },
    ],
  ]);
  assert.match(
    s.fileStatus.get(),
    /^SimBrief: opened in the PC's browser at \d\d:\d\dZ; sign in there, check the plan and press Generate$/,
  );

  // VATSIM's goes to its own URL, and says it is VATSIM's.
  await s.fileOnVatsim();
  assert.equal(asked[1][0], "http://127.0.0.1:49080/vatsim?nonce=N");
  assert.match(
    s.fileStatus.get(),
    /^VATSIM: opened in the PC's browser at \d\d:\d\dZ; log in there, check the plan and file it$/,
  );

  answer = response(429, "just opened");
  await s.planInSimBrief();
  assert.equal(
    s.fileStatus.get(),
    "SimBrief: opened a moment ago on the PC; if it didn't come up, try" +
      " again in a few seconds",
  );
  answer = response(429, "being opened");
  await s.planInSimBrief();
  assert.equal(
    s.fileStatus.get(),
    "SimBrief: being opened in the PC's browser",
  );
  // Any other 429 says why itself, e.g. opened too often in an hour.
  answer = response(429, "opened too often in the last hour: try again later");
  await s.planInSimBrief();
  assert.equal(
    s.fileStatus.get(),
    "SimBrief: not opened (opened too often in the last hour: try again later)",
  );
  answer = response(500, "no browser opened");
  await s.planInSimBrief();
  assert.equal(s.fileStatus.get(), "SimBrief: not opened (no browser opened)");

  // A result for a route since replaced says nothing.
  let late;
  net.fetch = () =>
    new Promise((resolve) => {
      late = resolve;
    });
  const planning = s.planInSimBrief();
  s.files.id = "other";
  s.fileStatus.set("");
  late(response(200, ""));
  await planning;
  assert.equal(s.fileStatus.get(), "");
});

/** A Subject that calls its handlers on set, and at once if asked. */
const LiveSubject = {
  create: (v) => {
    const handlers = [];
    return {
      get: () => v,
      set: (x) => {
        v = x;
        for (const h of handlers) {
          h(v);
        }
      },
      sub: (h, now) => {
        handlers.push(h);
        if (now) {
          h(v);
        }
        return { destroy: () => {} };
      },
    };
  },
};

/** Elements as the avionics framework builds them, enough for the view. */
const FSComponent = {
  createRef: () => ({ instance: null }),
  buildComponent: (tag, props, ...children) => {
    const el = {
      tag,
      props: props || {},
      children,
      style: {},
      textContent: "",
      innerHTML: "",
      listeners: {},
      // Its classes toggled, besides its class.
      classes: new Set(),
      classList: {
        toggle: (name, on) => {
          if (on) {
            el.classes.add(name);
          } else {
            el.classes.delete(name);
          }
        },
      },
      addEventListener(type, h) {
        this.listeners[type] = h;
      },
      // Moved to its end, from where it was, as the DOM's.
      appendChild(child) {
        const from = child.parent.children;
        from.splice(from.indexOf(child), 1);
        this.children.push(child);
        child.parent = this;
        return child;
      },
    };
    for (const child of children) {
      if (child && typeof child === "object") {
        child.parent = el;
      }
    }
    if (props && props.ref) {
      props.ref.instance = el;
    }
    return el;
  },
};

/** The elements of a tree whose own text is text. */
function withText(el, text) {
  if (!el || !Array.isArray(el.children)) {
    return [];
  }
  const own = el.children.includes(text) ? [el] : [];
  return own.concat(...el.children.map((c) => withText(c, text)));
}

test("App: installed once, it starts its Sender and renders the view of it", async () => {
  let App = null;
  const triggered = [];
  const scope = app(
    {},
    {
      msfssdk: {
        DisplayComponent: class {
          constructor(props) {
            this.props = props;
          }
          onAfterRender() {}
        },
        Subject: LiveSubject,
        FSComponent,
        FacilityLoader: class {},
        FacilityRepository: { getRepository: () => ({}) },
      },
      EFB_API: {
        use: (cls) => {
          App = cls;
        },
      },
      Coherent: { trigger: (...a) => triggered.push(a) },
    },
  );
  const started = [];
  scope.Sender.prototype.start = function () {
    started.push(this);
  };
  const a = new App();
  assert.equal(a.isReady, false);
  assert.equal(a.favoriteIndex, -1);
  const notifications = {};
  await a._install({
    bus: {},
    notificationManager: notifications,
    favoriteIndex: 2,
    options: { isSearchable: false },
  });
  assert.equal(a.isReady, true);
  assert.deepEqual(started, [a.sender]);
  assert.equal(a.sender.notifications, notifications);
  assert.equal(a.notificationManager, notifications);
  assert.equal(a.favoriteIndex, 2);
  a.favoriteIndex = 3;
  assert.equal(a.favoriteIndex, 3);
  assert.equal(a.getIsSearchable(), false);
  assert.equal(a.getIsFavoritable(), true);
  assert.equal(a.name, "SkyDemonConnect");
  assert.equal(a.internalName, "SkyDemonConnect");
  assert.match(a.icon, /SkyDemonConnect\/icon\.svg$/);
  assert.equal(a.compatibleAircraftModels, undefined);
  assert.equal(triggered.length, 1);
  assert.deepEqual(triggered[0].slice(0, 3), [
    "EFB_APP_INSTALLED",
    "SkyDemonConnect",
    "SkyDemonConnect",
  ]);
  assert.equal(triggered[0][4], a.getVersion());
  // Once only: the EFB installs each app once.
  await assert.rejects(a._install({ bus: {} }), /already installed/);
  assert.equal(started.length, 1);
  // The view of its Sender.
  assert.equal(a.render().props.sender, a.sender);
});

test("view: File on VATSIM and Plan in SimBrief in one row of the planning card, shown as a route can open them", () => {
  const values = Object.assign({}, C172, { "E:ZULU TIME": 3600 });
  const scope = app(values, {
    msfssdk: {
      DisplayComponent: class {
        constructor(props) {
          this.props = props;
        }
        onAfterRender() {}
      },
      Subject: LiveSubject,
      FSComponent,
      FacilityLoader: class {},
      FacilityRepository: { getRepository: () => ({}) },
    },
  });
  const sender = new scope.Sender({}, null);
  const tapped = [];
  sender.fileOnVatsim = () => tapped.push("VATSIM");
  sender.planInSimBrief = () => tapped.push("SimBrief");

  const view = new scope.SkyDemonConnectView({ sender });
  const tree = view.render();
  view.onAfterRender(tree);
  // The page's style first, its parts a margin below it, and its end a
  // space clear of the EFB's buttons, after the tools.
  assert.equal(tree.children[0].tag, "style");
  assert.deepEqual(tree.children.slice(1), [
    view.refs.main.instance,
    view.refs.end.instance,
  ]);
  assert.equal(tree.children.at(-1).props.class, "sdc-end");
  assert.equal(
    view.refs.colA.instance.children.at(-1),
    view.refs.toolsCard.instance,
  );

  const [file] = withText(tree, "File on VATSIM");
  const [plan] = withText(tree, "Plan in SimBrief");
  assert.ok(file && plan);
  // In the planning card, in one row of buttons, after the import's and
  // its question's, a line below them.
  const card = view.refs.planCard.instance;
  const buttons = view.refs.buttons.instance;
  const line = view.refs.fileLine.instance;
  assert.deepEqual(card.children.slice(4), [buttons, line]);
  assert.deepEqual(buttons.children, [file, plan]);
  assert.equal(buttons.props.class, "sdc-buttons");
  assert.equal(plan.props.class, "sdc-button");
  // Narrower in that row, to fit side by side.
  const { STYLE } = scope;
  assert.match(
    STYLE,
    /\.sdc-buttons \.sdc-button \{ padding: 10px 20px; margin: 0 12px 12px 0; flex: none; max-width: 100%;/,
  );

  // No route: neither the buttons' row, nor their line.
  assert.equal(buttons.style.display, "none");
  assert.equal(line.style.display, "none");

  // A route: both, the line a hint.
  sender.canFile.set(true);
  assert.equal(buttons.style.display, "");
  assert.equal(line.style.display, "");
  assert.equal(
    line.innerHTML,
    '<span class="sdc-hint">Opens in the PC\'s browser</span>',
  );

  plan.listeners.click();
  file.listeners.click();
  assert.deepEqual(tapped, ["SimBrief", "VATSIM"]);

  // What it said, escaped, stays when the route goes, the buttons' row
  // doesn't, so no gap is left for it.
  sender.fileStatus.set("SimBrief: <opened>");
  sender.canFile.set(false);
  assert.equal(line.innerHTML, "SimBrief: &lt;opened&gt;");
  assert.equal(line.style.display, "");
  assert.equal(buttons.style.display, "none");
});

test("Sender: what sending says, by the route's name and in plain words", async () => {
  const net = {};
  const { s, notes } = talking(net);
  const route = {
    id: "r",
    name: "<file>",
    points: [
      { lat: 0, lon: 0 },
      { lat: 0, lon: 1 },
    ],
  };
  s.route = route;
  // No route manager: the EFB's own words.
  await s.send(route);
  assert.equal(s.status.get(), "Not sent (this sim's EFB can't send routes)");
  assert.deepEqual(notes, [
    "<file> not sent (this sim's EFB can't send routes)",
  ]);
});

test("follow: after a direct-to, on along the leg joined", () => {
  const route = nmRoute("direct", [
    [0, 0],
    [0, 10],
    [5, 5],
    [10, 0],
    [20, 0],
  ]);
  const flying = { ground: false, gs: 100, agl: 1000 };
  // Direct to C, or to D, from halfway along the first leg: the points
  // left out have no time.
  for (const [name, path, skipped] of [
    [
      "C",
      [
        [0, 5, 0],
        [5, 5, 90],
        [10, 0, 135],
      ],
      [1],
    ],
    [
      "D",
      [
        [0, 5, 0],
        [10, 0, 117],
      ],
      [1, 2],
    ],
  ]) {
    const state = { zulu: 1000, gs: 0, ground: true, running: true };
    const { tick } = tracker(state);
    along(tick, route, [0, 0], [0, 0.3], { gs: 50, track: 0 });
    let from = [0, 0.3];
    for (const [x, y, track] of path) {
      along(tick, route, from, [x, y], { ...flying, track });
      from = [x, y];
    }
    const { live } = along(tick, route, from, [20, 0], {
      ...flying,
      track: 90,
    });
    assert.equal(live.legIndex, 4, name);
    for (let i = 1; i <= 3; i++) {
      assert.equal(live.passed[i] === null, skipped.includes(i), name + i);
    }
  }
});

test("follow: taking off near a later leg joins it", () => {
  const route = nmRoute("join", [
    [0, 0],
    [0, 10],
    [10, 10],
    [10, 0],
    [20, 0],
  ]);
  const state = { zulu: 1000, gs: 0, ground: true, running: true };
  const { tick } = tracker(state);
  tick({ lat: 50 + 5 / 60 }, route);
  const flying = { ground: false, gs: 100, agl: 1000 };
  along(tick, route, [12, 5], [10, 4], { ...flying, track: 243 });
  // Once 3 NM along it.
  let { live } = along(tick, route, [10, 4], [10, 2], {
    ...flying,
    track: 180,
  });
  assert.equal(live.legIndex, 1);
  ({ live } = along(tick, route, [10, 2], [10, 0.5], {
    ...flying,
    track: 180,
  }));
  assert.equal(live.legIndex, 3);
  // Neither the start nor B was flown, nor C, more than 2 NM off.
  assert.deepEqual(plain(live.passed.slice(0, 3)), [null, null, null]);
});

test("follow: an orbit short of an out-and-back's far point stays outbound", () => {
  const route = nmRoute("hold", [
    [0, 0],
    [0, 10],
    [0, 0],
  ]);
  const state = {
    zulu: 1000,
    gs: 100,
    ground: false,
    running: true,
    agl: 1000,
  };
  const { tick } = tracker(state);
  along(tick, route, [0, 0.5], [0, 8.5], { track: 0 });
  // A 360 of 0.7 NM radius, east of the leg, 1.5 NM short of B.
  const k = Math.cos((50 * Math.PI) / 180);
  let live;
  for (let a = 0; a <= 360; a += 5) {
    const r = (a * Math.PI) / 180;
    const x = 0.7 - 0.7 * Math.cos(r);
    const y = 8.5 + 0.7 * Math.sin(r);
    ({ live } = tick({ lat: 50 + y / 60, lon: x / (60 * k), track: a }, route));
    assert.equal(live.legIndex, 1, "at " + a + "°");
  }
  ({ live } = along(tick, route, [0, 8.5], [0, 10], { track: 0 }));
  assert.equal(live.legIndex, 2);
});

/**
 * The app's scope with the sim's global GameState, the state the one of
 * box, and fetch net.fetch: the framework has no GameState of its own.
 */
function gameApp(box, net) {
  const values = Object.assign({}, C172, {
    "SIM ON GROUND": 1,
    "ENG COMBUSTION:1": 1,
    "NUMBER OF ENGINES": 1,
  });
  return load(
    "efb_ui/efb_apps/SkyDemonConnect/SkyDemonConnect.js",
    {
      console: quietConsole().console,
      SimVar: simVar(values),
      GameState: { mainmenu: 0, loading: 1, briefing: 2, ingame: 3 },
      fetch: (...a) => net.fetch(...a),
      msfssdk: {
        DisplayComponent: class {},
        Subject,
        FacilityLoader: class {},
        FacilityRepository: { getRepository: () => ({}) },
        GameStateProvider: { get: () => ({ get: () => box.state }) },
      },
      EFB_API: { use: () => {} },
    },
    ["inFlight", "Sender"],
  );
}

test("Sender: notices of an answer that came as the flight was left are neither shown nor told back", async () => {
  const box = { state: 3 };
  const net = {};
  const scope = gameApp(box, net);
  const shown = [];
  const s = new scope.Sender(
    {},
    {
      addNotification: (n) => shown.push(n.description),
      deletePermanentNotification: () => {},
    },
  );
  s.away = false;
  let polled = 0;
  s.pollNow = () => polled++;
  const asked = [];
  net.fetch = (url) => {
    asked.push(url);
    // MSFS's menu meanwhile.
    box.state = 0;
    return Promise.resolve({
      ok: false,
      status: 404,
      headers: { get: () => null },
      text: () =>
        Promise.resolve(
          JSON.stringify({
            reason: "",
            notices: [{ id: 5, text: "Updated", warning: false }],
          }),
        ),
    });
  };
  await s.pollOnce();
  assert.equal(asked.length, 1);
  assert.deepEqual(shown, []);
  assert.equal(polled, 0);
  assert.equal(s.notices.query(), "");
});

test("inFlight: by the sim's global GameState, the menus, loading and briefing away", () => {
  const box = { state: 0 };
  const scope = gameApp(box, {});
  for (const [state, flying] of [
    [0, false],
    [1, false],
    [2, false],
    [3, true],
    // None, as where the EFB's page has none, or another: still flying.
    [undefined, true],
    [7, true],
  ]) {
    box.state = state;
    assert.equal(scope.inFlight(), flying, String(state));
  }
});

test("Sender: loading starts the log over, a state of none doesn't", async () => {
  const box = { state: 3 };
  const net = {};
  const scope = gameApp(box, net);
  const s = new scope.Sender({}, null);
  let resets = 0;
  const reset = s.tracker.reset.bind(s.tracker);
  s.tracker.reset = () => {
    resets++;
    reset();
  };
  s.tick();
  assert.equal(resets, 1);
  box.state = undefined;
  s.tick();
  box.state = 3;
  s.tick();
  assert.equal(resets, 1);
  box.state = 1;
  s.tick();
  box.state = 3;
  s.tick();
  assert.equal(resets, 2);

  // pollOnce's: away while loading, asking again in a flight, also one
  // whose page says no state at all.
  s.away = false;
  box.state = 1;
  assert.equal(await s.pollOnce(), 3000);
  assert.equal(s.away, true);
  assert.equal(s.status.get(), "Waiting for the flight to start");
  s.away = false;
  box.state = undefined;
  let asked = 0;
  net.fetch = () => {
    asked++;
    return Promise.resolve(response(404, { reason: "" }));
  };
  await s.pollOnce();
  assert.equal(asked, 1);
});

test("follow: without the sim's track, by the aircraft's motion", () => {
  const route = nmRoute("motion", [
    [0, 0],
    [0, 10],
    [5, 5],
    [10, 0],
    [20, 0],
  ]);
  for (const track of [null, undefined]) {
    const state = { zulu: 1000, gs: 0, ground: true, running: true };
    const { tick } = tracker(state);
    const flying = { ground: false, gs: 100, agl: 1000, track };
    along(tick, route, [0, 0], [0, 0.3], { gs: 50, track });
    along(tick, route, [0, 0.3], [0, 5], flying);
    // Direct to D, B and C left out.
    along(tick, route, [0, 5], [10, 0], flying);
    const { live } = along(tick, route, [10, 0], [20, 0], flying);
    assert.equal(live.legIndex, 4, String(track));
    assert.deepEqual(
      plain(live.passed.slice(1, 4)).map((t) => t !== null),
      [false, false, true],
      String(track),
    );
  }

  // Picked up on final, the leg found once it moved.
  const tri = nmRoute("tri", [
    [0, 0],
    [0, 10],
    [10, 10],
    [0, 0],
  ]);
  const state = { zulu: 1000, gs: 100, ground: false, running: true };
  const { tick } = tracker(Object.assign(state, { agl: 500, track: null }));
  const { live } = along(tick, tri, [1.2, 1.2], [0.8, 0.8], {});
  assert.equal(live.legIndex, 3);
});

test("follow: an orbit off the leg near a later one doesn't join it", () => {
  const k = Math.cos((50 * Math.PI) / 180);
  // A figure of eight, an orbit 2.5 NM off its first leg, right by its
  // third, which sweeps every track.
  const eight = nmRoute("orbit", [
    [0, 0],
    [10, 10],
    [10, 0],
    [0, 10],
    [0, 0],
  ]);
  const state = {
    zulu: 1000,
    gs: 100,
    ground: false,
    running: true,
    agl: 1000,
  };
  const { tick } = tracker(state);
  along(tick, eight, [0.5, 0.5], [3, 3], { track: 45 });
  along(tick, eight, [3, 3], [3, 5.8], { track: 0 });
  for (let a = 0; a <= 360; a += 3) {
    const r = (a * Math.PI) / 180;
    const x = 3 + 0.7 * Math.sin(r + Math.PI);
    const y = 6.5 + 0.7 * Math.cos(r + Math.PI);
    const { live } = tick(
      { lat: 50 + y / 60, lon: x / (60 * k), track: (a + 90) % 360 },
      eight,
    );
    assert.equal(live.legIndex, 1, a + "°");
  }
  along(tick, eight, [3, 5.8], [5, 5], { track: 135 });
  const { live } = along(tick, eight, [5, 5], [10, 10], { track: 45 });
  assert.equal(live.legIndex, 2);
});

// The framework's enums, as far as the lookups use them.
const SEARCH = { Airport: "sA", Intersection: "sW", Vor: "sV", Ndb: "sN" };
const FAC_TYPE = { Airport: "A", Intersection: "W", VOR: "V", NDB: "N" };
const BY_SEARCH = { sA: "A", sW: "W", sV: "V", sN: "N" };

/** A facility of type at a position: its ICAO string has ident. */
function simFac(type, id, lat, lon) {
  return { icao: type + "ED    " + id.padEnd(5), icaoStruct: { id }, lat, lon };
}

// A route from EDAA to EDBB by a reporting point, saved during the
// flight, and the sim's airports; the aircraft is on the ground at EDAA.
const AIRPORTS = [simFac("A", "EDAA", 50, 7), simFac("A", "EDBB", 50, 8)];
const ROUTE = {
  id: "r",
  name: "Aa - Bb",
  savedAt: 2000000,
  fuelUnit: "L",
  points: [
    { lat: 50, lon: 7, aerodrome: true, type: "Aerodrome" },
    { lat: 50, lon: 7.5, type: "ReportingPoint" },
    { lat: 50, lon: 8, aerodrome: true, type: "Aerodrome" },
  ],
  loads: [{ name: "Pilot", fuel: false, amount: 80 }],
};

/**
 * The sim's facility loader: each search finds all facilities of its
 * kind in box.facilities, but the airport searches fail while box.down,
 * the waypoint searches never answer while box.hang, the VOR searches
 * fail while box.vorDown, and those held wait for box.release.
 */
function simLoader(box) {
  return {
    startNearestSearchSession: (search) =>
      Promise.resolve({
        searchNearest: () => {
          if (search === SEARCH.Airport && box.down) {
            return Promise.reject(new Error("no answer in 60 s"));
          }
          if (search === SEARCH.Intersection && box.hang) {
            return new Promise(() => {});
          }
          if (search === SEARCH.Vor && box.vorDown) {
            return Promise.reject(new Error("no VORs"));
          }
          const found = {
            added: box.facilities
              .filter((f) => f.icao[0] === BY_SEARCH[search])
              .map((f) => f.icao),
            removed: [],
          };
          return box.held ? box.held.then(() => found) : found;
        },
      }),
    getFacility: (type, icao) => {
      const f = box.facilities.find((x) => x.icao === icao);
      return f ? Promise.resolve(f) : Promise.reject(new Error("none"));
    },
  };
}

/**
 * A Sender of an app in the game state box.state, on the ground at EDAA,
 * its engines running, asking SkyDemonConnect for box.route, which
 * doesn't answer while box.offline, with the G1000 plugin asking too
 * while box.g1000; the sim's facilities as for simLoader, its sends to
 * the avionics in box.sent, failing while box.sendFails, never answered
 * while box.sendHangs, taken once box.sendHeld is done, if given, and
 * the SimVars named in box.refused refused, the route to send failing
 * to be made while box.badRoute,
 * those in box.slow never set nor answered, those in box.late set but
 * never answered. Date.now is clock.now; the
 * timers of box.timers' delays fire on their own, those of box.advance's
 * moving the clock by their delay, the others never, but are kept in
 * box.caught by their delay, if given, each delay in box.delays, if
 * given; box.globals, if given, the sim's globals besides; box.fetch, if
 * given, answers every request in place of all that, and box.urls, if
 * given, gets each request's URL:
 * { s, notes, values, logged, clock }.
 */
function routeSender(box) {
  const defaults = {
    state: 3,
    facilities: AIRPORTS,
    sent: [],
    timers: [15000, 1000],
  };
  for (const [k, v] of Object.entries(defaults)) {
    if (!(k in box)) {
      box[k] = v;
    }
  }
  const clock = { now: 1000000 };
  class SimDate extends Date {
    static now() {
      return clock.now;
    }
  }
  const values = Object.assign({}, C172, {
    "SIM ON GROUND": 1,
    "ENG COMBUSTION:1": 1,
    "NUMBER OF ENGINES": 1,
    "PLANE LATITUDE": 50,
    "PLANE LONGITUDE": 7,
    "E:ZULU TIME": 3600,
  });
  const quiet = quietConsole();
  const loader = simLoader(box);
  const sim = simVar(values);
  const scope = load(
    "efb_ui/efb_apps/SkyDemonConnect/SkyDemonConnect.js",
    {
      console: quiet.console,
      // The sim's SetSimVarValue answers with a promise.
      SimVar: {
        GetSimVarValue: sim.GetSimVarValue,
        SetSimVarValue: (...a) => {
          if ((box.refused || []).includes(a[0])) {
            return Promise.reject(new Error("refused"));
          }
          if ((box.slow || []).includes(a[0])) {
            return new Promise(() => {});
          }
          if ((box.late || []).includes(a[0])) {
            sim.SetSimVarValue(...a);
            return new Promise(() => {});
          }
          sim.SetSimVarValue(...a);
          return Promise.resolve();
        },
      },
      Date: SimDate,
      setTimeout: (fn, ms) => {
        if (box.delays) {
          box.delays.push(ms);
        }
        if (box.timers.includes(ms)) {
          return setImmediate(() => {
            if ((box.advance || []).includes(ms)) {
              clock.now += ms;
            }
            fn();
          });
        }
        if (box.caught) {
          box.caught[ms] = fn;
        }
        return null;
      },
      clearTimeout: (t) => t && clearImmediate(t),
      GameState: { mainmenu: 0, loading: 1, briefing: 2, ingame: 3 },
      ...box.globals,
      fetch: (url, init) => {
        if (box.urls) {
          box.urls.push(url);
        }
        return box.fetch
          ? box.fetch(url, init)
          : box.fetchHeld
            ? box.fetchHeld.then(() => {
                throw new Error("connection refused");
              })
            : box.offline
              ? Promise.reject(new Error("connection refused"))
              : Promise.resolve({
                  ok: !!box.route,
                  status: box.route ? 200 : 404,
                  headers: {
                    get: (h) =>
                      h === "Skydemonconnect-G1000" && box.g1000
                        ? box.avionics || "1"
                        : null,
                  },
                  text: () =>
                    Promise.resolve(JSON.stringify(box.route ? box.route : {})),
                });
      },
      msfssdk: {
        DisplayComponent: class {},
        Subject,
        FacilityLoader: class {
          constructor() {
            return loader;
          }
        },
        FacilityRepository: { getRepository: () => ({}) },
        GameStateProvider: { get: () => ({ get: () => box.state }) },
        FacilitySearchType: SEARCH,
        FacilityType: FAC_TYPE,
        FlightPlanRouteUtils: {
          emptyRoute: () => {
            if (box.badRoute) {
              throw new TypeError("route is undefined");
            }
            return { enroute: [] };
          },
          emptyEnrouteLeg: () => ({ fixIcao: null, hasLatLon: false }),
        },
        FlightPlanRouteManager: {
          getManager: () =>
            Promise.resolve({
              sendRouteToAvionics: (r) =>
                box.sendHangs
                  ? new Promise(() => {})
                  : box.sendHeld
                    ? box.sendHeld.then(() => box.sent.push(r))
                    : box.sendFails
                      ? Promise.reject(new Error("refused"))
                      : Promise.resolve(box.sent.push(r)),
            }),
        },
      },
      EFB_API: { use: () => {} },
    },
    ["Sender"],
  );
  const notes = [];
  const s = new scope.Sender(
    {},
    {
      addNotification: (n) => notes.push(n.description),
      deletePermanentNotification: () => {},
    },
  );
  return { s, notes, values, logged: quiet.logged, clock };
}

/** Asks for the route once, and lets what follows run. */
async function poll(s) {
  const next = await s.pollOnce();
  await settle();
  return next;
}

test("Sender: a route at its start goes to the avionics by itself, once, as the EFB sends it", async () => {
  const box = { route: ROUTE };
  const { s, notes } = routeSender(box);
  assert.equal(await poll(s), 3000);
  assert.equal(box.sent.length, 1);
  const r = box.sent[0];
  assert.deepEqual(plain(r.departureAirport), { id: "EDAA" });
  assert.deepEqual(plain(r.destinationAirport), { id: "EDBB" });
  assert.deepEqual(
    plain(r.enroute.map((leg) => [leg.hasLatLon, leg.name, leg.lon])),
    [[true, "VRP01", 7.5]],
  );
  assert.equal(s.status.get(), "Handed to the avionics at 01:00Z");
  assert.equal(s.sent.get(), true);
  assert.deepEqual(notes, ["EDAA-EDBB handed to the avionics"]);
  // The page shows it, with its loads.
  const d = s.details.get();
  assert.equal(d.route.id, "r");
  assert.equal(d.legs.legs[0].to, "VRP01");
  assert.deepEqual(plain(d.plan.stations.map((st) => [st.index, st.kg])), [
    [1, 80],
  ]);
  assert.equal(s.canLoad.get(), true);

  // Asked again: not sent again.
  await poll(s);
  assert.equal(box.sent.length, 1);
});

test("Sender: a send by itself says so, and Send meanwhile sends nothing more", async () => {
  let release;
  const box = {
    route: ROUTE,
    sendHeld: new Promise((resolve) => {
      release = resolve;
    }),
  };
  const { s, notes, logged } = routeSender(box);
  await poll(s);
  assert.equal(s.status.get(), "Sending to the avionics…");
  // Asked again meanwhile: still sending.
  await poll(s);
  assert.equal(s.status.get(), "Sending to the avionics…");
  s.sendNewest();
  await settle();
  release();
  await settle();
  assert.equal(box.sent.length, 1);
  assert.equal(s.status.get(), "Handed to the avionics at 01:00Z");
  assert.deepEqual(notes, ["EDAA-EDBB handed to the avionics"]);
  assert.match(
    logged.log.join("\n"),
    /Aa - Bb is being sent already, now as the pilot's/,
  );
  // Done: Send sends it again.
  s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 2);
});

test("Sender: Send during a send by itself makes it the pilot's, sent also away from the start", async () => {
  let found;
  const box = {
    route: ROUTE,
    held: new Promise((resolve) => {
      found = resolve;
    }),
  };
  const { s, notes, values } = routeSender(box);
  await poll(s);
  assert.equal(s.status.get(), "Sending to the avionics…");
  s.sendNewest();
  // The aircraft leaves its start before the lookup is done: by itself
  // it wouldn't go, as the pilot's it does.
  values["PLANE LONGITUDE"] = 6;
  found();
  await settle();
  assert.equal(box.sent.length, 1);
  assert.equal(s.status.get(), "Handed to the avionics at 01:00Z");
  assert.deepEqual(notes, ["EDAA-EDBB handed to the avionics"]);
});

test("Sender: Send during a lookup by itself that then fails looks up again at once", async () => {
  let fail;
  const box = {
    route: ROUTE,
    held: new Promise((resolve, reject) => {
      fail = reject;
    }),
  };
  const { s, notes } = routeSender(box);
  await poll(s);
  assert.equal(s.status.get(), "Sending to the avionics…");
  s.sendNewest();
  // The lookup by itself fails, e.g. while the sim still loads, once the
  // send became the pilot's: looked up again, as the pilot's, and sent.
  delete box.held;
  fail(new Error("no answer in 60 s"));
  await settle();
  assert.equal(box.sent.length, 1);
  assert.equal(s.status.get(), "Handed to the avionics at 01:00Z");
  assert.deepEqual(notes, ["EDAA-EDBB handed to the avionics"]);
});

test("Sender: a send queued during another's keeps what the page said before both", async () => {
  let found;
  const box = {
    route: ROUTE,
    held: new Promise((resolve) => {
      found = resolve;
    }),
  };
  const { s } = routeSender(box);
  await poll(s);
  assert.equal(s.status.get(), "Sending to the avionics…");
  // A newer route, at its start, goes by itself after it.
  box.route = Object.assign({}, ROUTE, { id: "r2" });
  await poll(s);
  assert.equal(s.pending.said, "");
  // The G1000 loads the routes before either lookup is done: neither
  // goes, and nothing says it still sends once it is gone again.
  box.g1000 = true;
  await poll(s);
  found();
  await settle();
  assert.deepEqual(box.sent, []);
  box.g1000 = false;
  await poll(s);
  assert.equal(s.status.get(), "Not sent to the avionics yet");
});

test("Sender: a send that doesn't go leaves what the page said since", async () => {
  let found;
  const box = {
    route: ROUTE,
    held: new Promise((resolve) => {
      found = resolve;
    }),
  };
  const { s, notes } = routeSender(box);
  await poll(s);
  assert.equal(s.status.get(), "Sending to the avionics…");
  // The G1000 loads the routes before the lookup is done.
  box.g1000 = true;
  await poll(s);
  found();
  await settle();
  assert.deepEqual(box.sent, []);
  assert.deepEqual(notes, []);
  assert.equal(
    s.status.get(),
    "The G1000 loads SkyDemon's routes in this aircraft",
  );
  // Gone again: the page says it wasn't sent, not that it is sending.
  box.g1000 = false;
  await poll(s);
  assert.equal(s.status.get(), "Not sent to the avionics yet");
});

test("Sender: the page's route goes once SkyDemonConnect serves none", async () => {
  const box = { route: ROUTE };
  const { s } = routeSender(box);
  await poll(s);
  assert.equal(s.details.get().route.id, "r");
  // E.g. routes turned off, or the file deleted.
  box.route = null;
  await poll(s);
  assert.equal(s.details.get(), null);
  assert.equal(s.canSend.get(), false);
  assert.equal(
    s.status.get(),
    "No SkyDemon route on this PC yet: save one in SkyDemon on the PC",
  );
});

test("Sender: in an aircraft whose G1000 loads the routes, nothing is sent", async () => {
  const box = { route: ROUTE, g1000: true };
  const { s, notes } = routeSender(box);
  await poll(s);
  assert.deepEqual(box.sent, []);
  assert.deepEqual(notes, []);
  assert.equal(
    s.status.get(),
    "The G1000 loads SkyDemon's routes in this aircraft",
  );
  assert.equal(s.canSend.get(), false);
  // Send does nothing either.
  s.sendNewest();
  await settle();
  assert.deepEqual(box.sent, []);
  // The page shows the route all the same.
  assert.equal(s.details.get().route.id, "r");
});

test("Sender: a route the G1000 failed to load for good is the app's to send, with Send", async () => {
  // At its start, where the app would send it by itself.
  const box = { route: ROUTE, g1000: true };
  const { s, notes, logged } = routeSender(box);
  await poll(s);
  assert.equal(s.canSend.get(), false);
  // SkyDemonConnect no longer says that the G1000 loads it.
  box.g1000 = false;
  await poll(s);
  assert.match(
    logged.log.join("\n"),
    /the G1000 no longer loads the route: Send sends it/,
  );
  assert.equal(s.canSend.get(), true);
  assert.equal(s.status.get(), "Not sent to the avionics yet");
  // Not by itself: the G1000 tried it at its start.
  assert.deepEqual(box.sent, []);
  assert.deepEqual(notes, []);
  s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 1);
  assert.equal(s.status.get(), "Handed to the avionics at 01:00Z");
  // Saved again, the G1000 loads it again.
  box.g1000 = true;
  await poll(s);
  assert.equal(s.canSend.get(), false);
  assert.equal(box.sent.length, 1);
});

test("Sender: a new flight, in another aircraft, doesn't take the G1000 of the flight before as loading its routes", async () => {
  const box = { route: ROUTE, g1000: true };
  const { s, logged } = routeSender(box);
  await poll(s);
  assert.equal(s.avionics, "G1000");
  box.state = 1;
  await poll(s);
  // The next flight's aircraft has no G1000: it was never loading.
  box.g1000 = false;
  box.state = 3;
  await poll(s);
  assert.equal(s.avionics, false);
  assert.doesNotMatch(logged.log.join("\n"), /no longer loads the route/);
});

test("Sender: in an aircraft whose G3000 or G3X Touch loads the routes, nothing is sent", async () => {
  for (const avionics of ["G3000", "G3X Touch"]) {
    const box = { route: ROUTE, g1000: true, avionics };
    const { s, logged } = routeSender(box);
    await poll(s);
    assert.deepEqual(box.sent, []);
    assert.equal(
      s.status.get(),
      "The " + avionics + " loads SkyDemon's routes in this aircraft",
    );
    assert.match(
      logged.log.join("\n"),
      new RegExp("the " + avionics + " loads the routes"),
    );
  }
});

test("Sender: a route away from its start is offered by its name, sent with Send", async () => {
  const box = { route: ROUTE };
  const { s, notes, values } = routeSender(box);
  values["SIM ON GROUND"] = 0;
  await poll(s);
  assert.deepEqual(box.sent, []);
  assert.equal(
    s.status.get(),
    "Not sent: a new route, saved during the flight. Tap Send to avionics to replace the flight plan",
  );
  assert.deepEqual(notes, [
    "New SkyDemon route EDAA-EDBB: open SkyDemonConnect and tap Send to avionics to load it",
  ]);
  s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 1);
  assert.equal(s.status.get(), "Handed to the avionics at 01:00Z");

  // One saved before the flight says how far away it starts.
  const old = routeSender({ route: Object.assign({}, ROUTE, { savedAt: 1 }) });
  old.values["SIM ON GROUND"] = 0;
  old.values["PLANE LONGITUDE"] = 6;
  await poll(old.s);
  assert.equal(old.s.status.get(), "Not sent: it starts 39 NM away");
});

test("Sender: a new route's notification that fails is logged, not left unhandled", async () => {
  const box = { route: ROUTE };
  const { s, values, logged } = routeSender(box);
  values["SIM ON GROUND"] = 0;
  s.notify = () => {
    throw new Error("boom");
  };
  await poll(s);
  await settle();
  assert.match(logged.error.join("\n"), /new route not notified: .*boom/);
  assert.equal(
    s.status.get(),
    "Not sent: a new route, saved during the flight. Tap Send to avionics to replace the flight plan",
  );
});

/** What the page says of a route saved before the flight, nm away. */
function away(nm) {
  return "Not sent: it starts " + nm + " NM away";
}

/**
 * What the page says of a route saved before the flight, nm away, as the
 * flight starts on the ground: no route for the flight, by its name.
 */
function noRoute(nm, name = "EDAA-EDBB") {
  return (
    "No route for this flight: your newest, " +
    name +
    ", starts " +
    nm +
    " NM away"
  );
}

// What the page says of no route for the flight, of any.
const NO_ROUTE =
  /^No route for this flight: your newest, .+, starts \d+ NM away$/;

const OFFERED =
  "Not sent: a new route, saved during the flight. Tap Send to avionics to replace the flight plan";

/** The lines logged that say text. */
function saying(lines, text) {
  return lines.filter((l) => l.includes(text));
}

test("Sender: a route saved before the flight goes by itself once the aircraft is at its start", async () => {
  // As the flight starts, the sim may still have the aircraft where it
  // was before, e.g. at the last flight's airport.
  const box = { route: Object.assign({}, ROUTE, { savedAt: 1 }) };
  const { s, notes, values, logged } = routeSender(box);
  values["PLANE LATITUDE"] = 34;
  values["PLANE LONGITUDE"] = -118;
  await poll(s);
  await poll(s);
  assert.deepEqual(box.sent, []);
  assert.match(s.status.get(), NO_ROUTE);
  // Logged once, with where the sim had the aircraft.
  assert.deepEqual(saying(logged.log, "Aa - Bb:"), [
    "[SkyDemonConnect] Aa - Bb: no route for this flight, it starts 4980 NM away",
    "[SkyDemonConnect] Aa - Bb: saved before the flight, not sent," +
      " the aircraft at 34.0000, -118.0000 on the ground, 0 kt",
  ]);
  // Placed at its start and set down as the flight starts, the ground
  // flag dropping for a moment: not flown.
  values["SIM ON GROUND"] = 0;
  await poll(s);
  values["PLANE LATITUDE"] = 50;
  values["PLANE LONGITUDE"] = 7;
  await poll(s);
  values["SIM ON GROUND"] = 1;
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.equal(s.status.get(), "Handed to the avionics at 01:00Z");
  assert.deepEqual(notes, ["EDAA-EDBB handed to the avionics"]);
  assert.equal(
    saying(logged.log, "sent by itself, at its start now").length,
    1,
  );
  // Once.
  await poll(s);
  assert.equal(box.sent.length, 1);
});

test("Sender: a route waits for the aircraft's position, none at 0°/0°", async () => {
  const waiting = "Not sent yet: waiting for the aircraft's position";
  const box = { route: Object.assign({}, ROUTE, { savedAt: 1 }) };
  const { s, notes, values, logged } = routeSender(box);
  values["PLANE LATITUDE"] = 0;
  values["PLANE LONGITUDE"] = 0;
  await poll(s);
  await poll(s);
  assert.deepEqual(box.sent, []);
  assert.deepEqual(notes, []);
  assert.equal(s.status.get(), waiting);
  assert.equal(saying(logged.log, "no position").length, 1);
  values["PLANE LATITUDE"] = 50;
  values["PLANE LONGITUDE"] = 7;
  await poll(s);
  assert.equal(box.sent.length, 1);
  await poll(s);
  assert.equal(box.sent.length, 1);

  // One saved during the flight, the aircraft then in flight: offered
  // once, by a notification.
  const during = { route: ROUTE };
  const d = routeSender(during);
  d.values["PLANE LATITUDE"] = 0;
  d.values["PLANE LONGITUDE"] = 0;
  await poll(d.s);
  assert.equal(d.s.status.get(), waiting);
  assert.deepEqual(d.notes, []);
  d.values["SIM ON GROUND"] = 0;
  d.values["GROUND VELOCITY"] = 100;
  d.values["PLANE LATITUDE"] = 50;
  d.values["PLANE LONGITUDE"] = 7;
  await poll(d.s);
  await poll(d.s);
  assert.deepEqual(during.sent, []);
  assert.equal(d.s.status.get(), OFFERED);
  assert.equal(d.notes.length, 1);

  // Without savedAt, as from an older SkyDemonConnect, the first route
  // of the flight is still taken as saved before it, a later one not.
  const unsaved = Object.assign({}, ROUTE);
  delete unsaved.savedAt;
  const o = { route: unsaved };
  const u = routeSender(o);
  u.values["PLANE LATITUDE"] = 0;
  u.values["PLANE LONGITUDE"] = 0;
  await poll(u.s);
  u.values["PLANE LATITUDE"] = 50;
  u.values["PLANE LONGITUDE"] = 6;
  await poll(u.s);
  assert.equal(u.s.status.get(), noRoute(39));
  o.route = Object.assign({}, unsaved, { id: "later" });
  u.values["PLANE LATITUDE"] = 0;
  u.values["PLANE LONGITUDE"] = 0;
  await poll(u.s);
  u.values["PLANE LATITUDE"] = 50;
  u.values["PLANE LONGITUDE"] = 6;
  await poll(u.s);
  assert.equal(u.s.status.get(), OFFERED);
});

test("Sender: a route saved before the flight says how far away it starts as the aircraft taxies, sent once slow at its start", async () => {
  const box = { route: Object.assign({}, ROUTE, { savedAt: 1 }) };
  const { s, values } = routeSender(box);
  const said = [];
  const set = s.status.set;
  s.status.set = (text) => {
    if (text !== s.status.get()) {
      said.push(text);
    }
    set(text);
  };
  values["PLANE LONGITUDE"] = 6;
  values["GROUND VELOCITY"] = 15;
  await poll(s);
  await poll(s);
  values["PLANE LONGITUDE"] = 6.5;
  await poll(s);
  await poll(s);
  // Rolling near its start as for a takeoff, on the ground: not sent,
  // nor taken for flown.
  values["PLANE LONGITUDE"] = 6.9;
  values["GROUND VELOCITY"] = 30;
  await poll(s);
  values["PLANE LONGITUDE"] = 6.95;
  await poll(s);
  assert.deepEqual(box.sent, []);
  values["PLANE LONGITUDE"] = 7;
  values["GROUND VELOCITY"] = 10;
  await poll(s);
  assert.equal(box.sent.length, 1);
  // As the flight started, until the first answer. Moved farther than
  // 5 NM, which no taxi is, within 4 NM of its start: it counts, decided
  // anew there.
  assert.deepEqual(said, [
    "Flight started: asking SkyDemonConnect for the route",
    noRoute(39, "Aa - Bb"),
    noRoute(39),
    noRoute(19),
    away("3.9"),
    away("1.9"),
    "Sending to the avionics…",
    "Handed to the avionics at 01:00Z",
  ]);
});

const FLOWN = "Not sent: you have flown since";

test("Sender: a route waiting for its start isn't sent by itself once the aircraft has flown", async () => {
  // Started elsewhere, flown to its start, landed there.
  const old = Object.assign({}, ROUTE, { savedAt: 1 });
  const box = { route: old };
  const { s, values, logged } = routeSender(box);
  values["PLANE LONGITUDE"] = 6;
  await poll(s);
  Object.assign(values, { "SIM ON GROUND": 0, "GROUND VELOCITY": 30 });
  await poll(s);
  values["PLANE LONGITUDE"] = 6.1;
  await poll(s);
  values["PLANE LONGITUDE"] = 6.5;
  await poll(s);
  assert.deepEqual(saying(logged.log, "as flown since"), [
    "[SkyDemonConnect] EDAA-EDBB: not sent by itself at its start, as flown" +
      " since, the aircraft at 50.0000, 6.1000 in the air, 30 kt",
  ]);
  assert.equal(s.status.get(), noRoute(19));
  Object.assign(values, {
    "SIM ON GROUND": 1,
    "GROUND VELOCITY": 60,
    "PLANE LONGITUDE": 7,
  });
  await poll(s);
  values["GROUND VELOCITY"] = 5;
  await poll(s);
  await poll(s);
  assert.deepEqual(box.sent, []);
  assert.equal(s.status.get(), FLOWN);
  assert.equal(saying(logged.log, "as flown since").length, 1);
  // Saved again there, even unchanged, it goes as any route saved at
  // its start.
  box.route = Object.assign({}, old, { savedAt: 2000000 });
  await poll(s);
  await poll(s);
  assert.equal(box.sent.length, 1);

  // A new flight, at its start, though the sim had the aircraft
  // elsewhere at first: sent.
  box.route = old;
  box.sent.length = 0;
  box.state = 1;
  await poll(s);
  box.state = 3;
  values["PLANE LONGITUDE"] = 6;
  await poll(s);
  values["PLANE LONGITUDE"] = 7;
  await poll(s);
  assert.equal(box.sent.length, 1);

  // Started in the air, flying north, touching and going at its start,
  // then stopping there.
  const air = { route: old };
  const a = routeSender(air);
  Object.assign(a.values, {
    "SIM ON GROUND": 0,
    "GROUND VELOCITY": 100,
    "PLANE LATITUDE": 49.9,
  });
  await poll(a.s);
  a.values["PLANE LATITUDE"] = 49.95;
  await poll(a.s);
  Object.assign(a.values, {
    "SIM ON GROUND": 1,
    "GROUND VELOCITY": 60,
    "PLANE LATITUDE": 50,
  });
  await poll(a.s);
  a.values["GROUND VELOCITY"] = 0;
  await poll(a.s);
  assert.deepEqual(air.sent, []);

  // Saved during the flight, offered in flight: not sent on landing at
  // its start either.
  const during = { route: ROUTE };
  const d = routeSender(during);
  Object.assign(d.values, {
    "SIM ON GROUND": 0,
    "GROUND VELOCITY": 100,
    "PLANE LONGITUDE": 6.9,
  });
  await poll(d.s);
  d.values["PLANE LONGITUDE"] = 6.95;
  await poll(d.s);
  Object.assign(d.values, {
    "SIM ON GROUND": 1,
    "GROUND VELOCITY": 5,
    "PLANE LONGITUDE": 7,
  });
  await poll(d.s);
  assert.deepEqual(during.sent, []);
  assert.equal(d.s.status.get(), OFFERED);
  assert.equal(d.notes.length, 1);
});

test("Sender: a state from before the flight, in the air, frozen, isn't taken for flown", async () => {
  // As the flight starts, the sim has the aircraft at 0°/0°, then where
  // the last flight was left in the air, not moving, then at its start.
  const box = { route: Object.assign({}, ROUTE, { savedAt: 1 }) };
  const { s, values } = routeSender(box);
  Object.assign(values, {
    "SIM ON GROUND": 0,
    "GROUND VELOCITY": 120,
    "PLANE LATITUDE": 0,
    "PLANE LONGITUDE": 0,
  });
  await poll(s);
  Object.assign(values, { "PLANE LATITUDE": 34, "PLANE LONGITUDE": -118 });
  await poll(s);
  await poll(s);
  assert.match(s.status.get(), /^Not sent: it starts \d+ NM away/);
  Object.assign(values, {
    "SIM ON GROUND": 1,
    "GROUND VELOCITY": 0,
    "PLANE LATITUDE": 50,
    "PLANE LONGITUDE": 7,
  });
  await poll(s);
  assert.equal(box.sent.length, 1);
});

test("Sender: a flight while SkyDemonConnect didn't answer counts, a route waiting for its start not sent after it", async () => {
  const box = { route: Object.assign({}, ROUTE, { savedAt: 1 }) };
  const { s, values, clock } = routeSender(box);
  values["PLANE LONGITUDE"] = 6;
  await poll(s);
  box.offline = true;
  Object.assign(values, { "SIM ON GROUND": 0, "GROUND VELOCITY": 100 });
  await poll(s);
  values["PLANE LONGITUDE"] = 6.5;
  await poll(s);
  Object.assign(values, {
    "SIM ON GROUND": 1,
    "GROUND VELOCITY": 0,
    "PLANE LONGITUDE": 7,
  });
  await poll(s);
  box.offline = false;
  await poll(s);
  clock.now += 45000;
  await poll(s);
  assert.deepEqual(box.sent, []);
  assert.equal(s.status.get(), FLOWN);
});

test("Sender: a route saved during the flight, offered on a position from before it, goes by itself at its start", async () => {
  const box = { route: ROUTE };
  const { s, notes, values } = routeSender(box);
  values["PLANE LATITUDE"] = 34;
  values["PLANE LONGITUDE"] = -118;
  await poll(s);
  assert.equal(s.status.get(), OFFERED);
  // Moved 60 NM on the ground, not at its start: no route for the flight
  // there, decided anew as after any move.
  values["PLANE LATITUDE"] = 35;
  await poll(s);
  assert.match(s.status.get(), NO_ROUTE);
  assert.equal(notes.length, 1);
  assert.notEqual(s.offered, null);
  values["PLANE LATITUDE"] = 50;
  values["PLANE LONGITUDE"] = 7;
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.equal(s.status.get(), "Handed to the avionics at 01:00Z");
  // Its notification taken back.
  assert.equal(s.offered, null);
  await poll(s);
  assert.equal(box.sent.length, 1);
});

test("Sender: a route saved before the flight and again during it, unchanged, is offered", async () => {
  const old = Object.assign({}, ROUTE, { savedAt: 1 });
  const box = { route: old };
  const { s, notes, values } = routeSender(box);
  values["PLANE LONGITUDE"] = 6;
  await poll(s);
  assert.equal(s.status.get(), noRoute(39, "Aa - Bb"));
  assert.deepEqual(notes, []);
  box.route = Object.assign({}, old, { savedAt: 2000000 });
  await poll(s);
  assert.equal(s.status.get(), OFFERED);
  assert.equal(notes.length, 1);
  // Then sent at its start, as any route saved during the flight.
  values["PLANE LONGITUDE"] = 7;
  await poll(s);
  assert.equal(box.sent.length, 1);
});

test("Sender: a route waiting for its start isn't sent by itself after Send, nor after the G1000, nor while settling", async () => {
  const old = Object.assign({}, ROUTE, { savedAt: 1 });
  // Sent with Send: not again at its start.
  const box = { route: old };
  const { s, values } = routeSender(box);
  values["PLANE LONGITUDE"] = 6;
  await poll(s);
  s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 1);
  values["PLANE LONGITUDE"] = 7;
  await poll(s);
  assert.equal(box.sent.length, 1);

  // The G1000 loads the routes meanwhile, then no longer: Send's, as
  // the G1000 had it at its start.
  const g = { route: old };
  const t = routeSender(g);
  t.values["PLANE LONGITUDE"] = 6;
  await poll(t.s);
  g.g1000 = true;
  await poll(t.s);
  g.g1000 = false;
  t.values["PLANE LONGITUDE"] = 7;
  await poll(t.s);
  assert.deepEqual(g.sent, []);
  assert.equal(t.s.canSend.get(), true);

  // SkyDemonConnect was down: at its start by then, sent only once a
  // route plugin would have asked as well.
  const b = { route: old };
  const u = routeSender(b);
  u.values["PLANE LONGITUDE"] = 6;
  await poll(u.s);
  b.offline = true;
  for (let i = 0; i < 3; i++) {
    await poll(u.s);
  }
  b.offline = false;
  u.values["PLANE LONGITUDE"] = 7;
  await poll(u.s);
  assert.deepEqual(b.sent, []);
  u.clock.now += 45000;
  await poll(u.s);
  assert.equal(b.sent.length, 1);

  // A newer route takes over: the one before isn't sent at its start,
  // the newer one is, at its own.
  const n = { route: old };
  const v = routeSender(n);
  v.values["PLANE LONGITUDE"] = 6;
  await poll(v.s);
  n.route = Object.assign({}, ROUTE, { id: "newer" });
  await poll(v.s);
  v.values["PLANE LONGITUDE"] = 7;
  await poll(v.s);
  assert.equal(n.sent.length, 1);
  assert.equal(v.s.sentId, "newer");
});

test("Sender: one or two failed requests keep the route, settling only after two", async () => {
  // Saved before the flight, away from its start: sent by itself there.
  const old = Object.assign({}, ROUTE, { savedAt: 1 });
  const away = () => {
    const box = { route: old };
    const r = routeSender(box);
    r.values["PLANE LONGITUDE"] = 6;
    return { box, ...r };
  };

  // One: the route, Send and what the page says stay, the next request
  // comes as usual, and at its start it goes by itself at once.
  const one = away();
  await poll(one.s);
  const said = one.s.status.get();
  assert.match(said, NO_ROUTE);
  one.box.offline = true;
  assert.equal(await poll(one.s), 3000);
  assert.equal(one.s.route.id, old.id);
  assert.equal(one.s.canSend.get(), true);
  assert.equal(one.s.status.get(), said);
  one.box.offline = false;
  one.values["PLANE LONGITUDE"] = 7;
  await poll(one.s);
  assert.equal(one.box.sent.length, 1);

  // Two: a route plugin may have failed three, and asks less often then.
  const two = away();
  await poll(two.s);
  two.box.offline = true;
  for (let i = 0; i < 2; i++) {
    assert.equal(await poll(two.s), 3000);
  }
  assert.equal(two.s.canSend.get(), true);
  two.box.offline = false;
  two.values["PLANE LONGITUDE"] = 7;
  await poll(two.s);
  assert.deepEqual(two.box.sent, []);
  two.clock.now += 45000;
  await poll(two.s);
  assert.equal(two.box.sent.length, 1);

  // Three: down, said, the route gone, and asked less often.
  const three = away();
  await poll(three.s);
  three.box.offline = true;
  for (const wait of [3000, 3000, 30000]) {
    assert.equal(await poll(three.s), wait);
  }
  assert.equal(three.s.route, null);
  assert.equal(three.s.canSend.get(), false);
  assert.equal(
    three.s.status.get(),
    "SkyDemonConnect isn't answering: start it, and tick Start with MSFS",
  );
});

test("Sender: the flight's first request failed, a route plugin may ask less often: settled", async () => {
  // The plugin asks from 8 s on, and may have failed three times by the
  // app's first request at 15 s, which fails too.
  const box = { route: ROUTE, offline: true };
  const { s, clock } = routeSender(box);
  assert.equal(await poll(s), 3000);
  box.offline = false;
  clock.now += 3000;
  await poll(s);
  assert.deepEqual(box.sent, []);
  assert.equal(
    s.status.get(),
    "Waiting to see whether the avionics' route plugin loads the route",
  );
  clock.now += 43000;
  await poll(s);
  assert.equal(box.sent.length, 1);

  // A later one fails alone: not settled, sent at once.
  const later = { route: ROUTE };
  const t = routeSender(later);
  t.values["PLANE LONGITUDE"] = 6;
  await poll(t.s);
  later.offline = true;
  await poll(t.s);
  later.offline = false;
  t.values["PLANE LONGITUDE"] = 7;
  await poll(t.s);
  assert.equal(later.sent.length, 1);

  // The next flight's first request counts as the first again.
  box.state = 1;
  await poll(s);
  box.state = 3;
  box.offline = true;
  await poll(s);
  box.offline = false;
  await poll(s);
  assert.equal(box.sent.length, 1);
});

test("Sender: a route sent with positions for the points not found goes again once they are", async () => {
  // The waypoint search doesn't answer in its 10 s.
  const box = { route: ROUTE, hang: true, timers: [15000, 1000, 10000] };
  const { s, clock } = routeSender(box);
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.equal(
    s.status.get(),
    "Handed to the avionics at 01:00Z; 1 point not found yet, as positions",
  );
  // Looked up again 30 s later, at the next answer after.
  box.hang = false;
  box.facilities = AIRPORTS.concat([simFac("W", "VRPXX", 50, 7.5)]);
  clock.now += 3000;
  await poll(s);
  assert.equal(box.sent.length, 1);
  clock.now += 30000;
  await poll(s);
  assert.equal(box.sent.length, 2);
  assert.deepEqual(plain(box.sent[1].enroute[0].fixIcao), { id: "VRPXX" });
  assert.equal(s.status.get(), "Handed to the avionics at 01:00Z");
});

test("Sender: a route whose airports weren't found at its start goes by itself once they are", async () => {
  const box = { route: ROUTE, down: true };
  const { s, logged, clock } = routeSender(box);
  await poll(s);
  assert.deepEqual(box.sent, []);
  assert.equal(s.status.get(), "Not sent (MSFS error)");
  assert.equal(s.details.get(), null);
  const notShown = () =>
    logged.error.filter((l) => l.includes("route not shown")).length;
  assert.equal(notShown(), 1);

  // The next answers wait for the lookup's retry, 30 s later, quietly.
  box.down = false;
  for (let i = 0; i < 3; i++) {
    clock.now += 3000;
    await poll(s);
  }
  assert.deepEqual(box.sent, []);
  assert.equal(notShown(), 1);
  clock.now += 30000;
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.equal(s.status.get(), "Handed to the avionics at 01:00Z");
  assert.equal(s.details.get().route.id, "r");
});

test("Sender: sent by itself after a retry, with the lookup that retry made", async () => {
  // The waypoint search doesn't answer in its 10 s, then the airports'
  // fails, until the retry finds them.
  const box = {
    route: ROUTE,
    down: true,
    hang: true,
    timers: [15000, 1000, 10000],
  };
  const { s, clock } = routeSender(box);
  let lookups = 0;
  const facilitiesFor = s.facilitiesFor.bind(s);
  s.facilitiesFor = (route, fresh) => {
    const before = s.facs;
    const found = facilitiesFor(route, fresh);
    lookups += s.facs !== before ? 1 : 0;
    return found;
  };
  await poll(s);
  assert.equal(lookups, 1);
  box.down = false;
  clock.now += 30000;
  await poll(s);
  // The retry, its waypoint not found: sent with its position, the next
  // retry 60 s later, not 120 s.
  assert.equal(lookups, 2);
  assert.equal(box.sent.length, 1);
  assert.equal(
    s.status.get(),
    "Handed to the avionics at 01:00Z; 1 point not found yet, as positions",
  );
  assert.equal(s.facs.waitMs, 60000);
});

test("Sender: a failed lookup is tried again later each time, a new flight anew", async () => {
  const box = { route: ROUTE, down: true };
  const { s, clock } = routeSender(box);
  await poll(s);
  assert.equal(s.facs.waitMs, 30000);
  clock.now += 30000;
  await poll(s);
  assert.equal(s.facs.waitMs, 60000);
  clock.now += 30000;
  await poll(s);
  assert.equal(s.facs.waitMs, 60000);
  clock.now += 30000;
  await poll(s);
  assert.equal(s.facs.waitMs, 120000);
  assert.deepEqual(box.sent, []);

  // A new flight doesn't wait for the one before's retry.
  box.state = 1;
  await poll(s);
  assert.equal(s.status.get(), "Waiting for the flight to start");
  box.state = 3;
  box.down = false;
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.equal(s.facs.waitMs, 0);
});

test("Sender: a lookup done after a newer answer came doesn't show its route", async () => {
  let release;
  const box = {
    route: ROUTE,
    held: new Promise((resolve) => {
      release = resolve;
    }),
  };
  const { s, values } = routeSender(box);
  values["SIM ON GROUND"] = 0;
  const shown = [];
  const set = s.details.set;
  s.details.set = (d) => {
    shown.push(d && d.route.id);
    set(d);
  };
  await poll(s);
  box.route = Object.assign({}, ROUTE, { id: "newer", name: "Newer" });
  await poll(s);
  release();
  box.held = null;
  await settle();
  assert.deepEqual(shown, ["newer"]);
  assert.equal(s.details.get().route.id, "newer");
});

test("Sender: Send after a failed lookup looks it up again at once", async () => {
  const box = { route: ROUTE, down: true };
  const { s, values } = routeSender(box);
  values["SIM ON GROUND"] = 0;
  await poll(s);
  assert.equal(s.details.get(), null);
  // Not 30 s later: now.
  box.down = false;
  s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 1);
  assert.equal(s.status.get(), "Handed to the avionics at 01:00Z");
});

test("Sender: a send by itself whose lookup took long goes only into its flight, at its start", async () => {
  // The lookup answers once released: meanwhile the flight is left and
  // a new one starts 39 NM away.
  let release;
  const box = {
    route: ROUTE,
    held: new Promise((resolve) => {
      release = resolve;
    }),
  };
  const { s, values } = routeSender(box);
  await poll(s);
  box.state = 1;
  await poll(s);
  box.state = 3;
  values["PLANE LONGITUDE"] = 6;
  await poll(s);
  const offered =
    "Not sent: a new route, saved during the flight. Tap Send to avionics to replace the flight plan";
  assert.equal(s.status.get(), offered);
  release();
  box.held = null;
  await settle();
  assert.deepEqual(box.sent, []);
  assert.equal(s.sent.get(), false);
  assert.equal(s.status.get(), offered);

  // The same flight, the aircraft taxied away from the start meanwhile.
  const taxied = {
    route: ROUTE,
    held: new Promise((resolve) => {
      release = resolve;
    }),
  };
  const t = routeSender(taxied);
  await poll(t.s);
  t.values["PLANE LONGITUDE"] = 6;
  release();
  taxied.held = null;
  await settle();
  assert.deepEqual(taxied.sent, []);
  assert.equal(t.s.status.get(), "Not sent: you left its start");
});

test("Sender: a send the avionics don't take fails after 60 s, the next one goes", async () => {
  const box = {
    route: ROUTE,
    sendHangs: true,
    timers: [15000, 1000, 60000],
  };
  const { s, notes } = routeSender(box);
  await poll(s);
  assert.equal(s.status.get(), "Not sent (MSFS didn't answer)");
  assert.deepEqual(notes, ["EDAA-EDBB not sent (MSFS didn't answer)"]);
  box.sendHangs = false;
  s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 1);
  assert.equal(s.status.get(), "Handed to the avionics at 01:00Z");
});

test("Sender: a send the avionics take only in the next flight is none of it", async () => {
  let release;
  const box = {
    route: ROUTE,
    sendHeld: new Promise((resolve) => {
      release = resolve;
    }),
  };
  const { s, notes, values } = routeSender(box);
  await poll(s);
  box.state = 1;
  await poll(s);
  box.state = 3;
  values["PLANE LONGITUDE"] = 6;
  await poll(s);
  const offered =
    "Not sent: a new route, saved during the flight. Tap Send to avionics to replace the flight plan";
  assert.equal(s.status.get(), offered);
  // Send waits for the avionics to be done with the one before.
  s.sendNewest();
  await settle();
  assert.deepEqual(box.sent, []);
  release();
  await settle();
  assert.equal(box.sent.length, 2);
  assert.equal(s.status.get(), "Handed to the avionics at 01:00Z");
  assert.deepEqual(
    notes.filter((n) => n.endsWith("handed to the avionics")),
    ["EDAA-EDBB handed to the avionics"],
  );

  // Without the tap, the flight before's is none of this one's.
  const late = { route: ROUTE };
  late.sendHeld = new Promise((resolve) => {
    release = resolve;
  });
  const t = routeSender(late);
  await poll(t.s);
  late.state = 1;
  await poll(t.s);
  late.state = 3;
  t.values["PLANE LONGITUDE"] = 6;
  await poll(t.s);
  release();
  await settle();
  assert.equal(late.sent.length, 1);
  assert.equal(t.s.sent.get(), false);
  assert.equal(t.s.status.get(), offered);
  assert.deepEqual(t.notes.slice(-1), [
    "New SkyDemon route EDAA-EDBB: open SkyDemonConnect and tap Send to avionics to load it",
  ]);
});

test("Sender: a resend once the start was left leaves what the page says of the send", async () => {
  // Sent with a position for the waypoint not found, the resend comes
  // after the aircraft left the start, e.g. behind a slow send.
  const box = { route: ROUTE, hang: true, timers: [15000, 1000, 10000] };
  const { s, values, logged } = routeSender(box);
  await poll(s);
  const said =
    "Handed to the avionics at 01:00Z; 1 point not found yet, as positions";
  assert.equal(s.status.get(), said);
  values["PLANE LONGITUDE"] = 6;
  await s.send(ROUTE, true);
  assert.equal(box.sent.length, 1);
  assert.equal(s.status.get(), said);
  assert.equal(s.sent.get(), true);
  assert.match(
    logged.log.join("\n"),
    /Aa - Bb not sent: the aircraft left its start/,
  );
});

test("Sender: a retry done while SkyDemonConnect doesn't answer is sent once it does", async () => {
  const box = { route: ROUTE, down: true };
  const { s, clock } = routeSender(box);
  await poll(s);
  assert.equal(s.status.get(), "Not sent (MSFS error)");

  // The retry's lookup, 30 s later, takes long; SkyDemonConnect goes.
  let release;
  box.down = false;
  box.held = new Promise((resolve) => {
    release = resolve;
  });
  clock.now += 30000;
  await poll(s);
  box.offline = true;
  for (let i = 0; i < 3; i++) {
    clock.now += 3000;
    await poll(s);
  }
  assert.equal(s.route, null);
  release();
  box.held = null;
  await settle();
  assert.deepEqual(box.sent, []);

  // Back, once it has settled, the plugin's last request having failed
  // after 10 s at most and its next 30 s after: see settleUntil.
  box.offline = false;
  clock.now += 30000;
  await poll(s);
  assert.deepEqual(box.sent, []);
  clock.now += 40000;
  await poll(s);
  assert.deepEqual(box.sent, []);
  clock.now += 4000;
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.equal(s.status.get(), "Handed to the avionics at 01:00Z");
});

test("Sender: a request that fails once the flight was left says nothing", async () => {
  const box = { route: ROUTE };
  const { s } = routeSender(box);
  await poll(s);
  let fail;
  box.fetchHeld = new Promise((resolve) => {
    fail = resolve;
  });
  const polling = s.pollOnce();
  await settle();
  s.leaveFlight();
  fail();
  assert.equal(await polling, 3000);
  assert.equal(s.status.get(), "Waiting for the flight to start");
});

test("Sender: SkyDemonConnect not answering across a flight change is said in the next flight", async () => {
  const box = { route: ROUTE, offline: true };
  const { s } = routeSender(box);
  for (let i = 0; i < 3; i++) {
    await poll(s);
  }
  const down =
    "SkyDemonConnect isn't answering: start it, and tick Start with MSFS";
  assert.equal(s.status.get(), down);

  box.state = 1;
  await poll(s);
  assert.equal(s.status.get(), "Waiting for the flight to start");

  // Counted anew, as the route plugin asks anew.
  box.state = 3;
  for (const wait of [3000, 3000, 30000]) {
    assert.equal(await poll(s), wait);
  }
  assert.equal(s.status.get(), down);
});

test("Sender: SkyDemonConnect down in a flight, the next one's route goes at once, not settled", async () => {
  const box = { route: ROUTE, offline: true };
  const { s } = routeSender(box);
  for (let i = 0; i < 3; i++) {
    await poll(s);
  }
  box.state = 1;
  await poll(s);
  box.state = 3;
  box.offline = false;
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.equal(s.status.get(), "Handed to the avionics at 01:00Z");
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
  // Tapped again meanwhile: nothing more.
  assert.equal(s.loadNewest(), loading);
  await loading;
  assert.ok(Math.abs(values["FUEL TANK LEFT MAIN QUANTITY"] - 10) < 1e-3);
  assert.match(s.loadStatus.get(), /^Loaded at 01:00Z/);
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
  assert.equal(
    notes.at(-1),
    "Fuel and payload of EDAA-EDBB only partly loaded",
  );
  const errors = logged.error.join("\n");
  assert.match(errors, /FUEL TANK LEFT MAIN QUANTITY not set: refused/);
  assert.match(errors, /PAYLOAD STATION WEIGHT:1 not set: no answer in 10 s/);
});

test("Sender: an error after a lookup is logged, not left unhandled", async () => {
  const { s, logged } = routeSender({});
  s.resend = () => {
    throw new Error("broken");
  };
  await s.facilitiesFor(ROUTE);
  await settle();
  assert.ok(
    logged.error.includes("[SkyDemonConnect] not sent again: broken"),
    logged.error.join("\n"),
  );
});

test("Sender: a cockpit set-up read again that the page fails to show is logged, not left unhandled", async () => {
  const { s, logged } = routeSender({});
  const told = {
    summary: "",
    lines: ["Heading bug 093°"],
    ok: true,
    route: ROUTE,
    parts: [],
    failed: [],
    later: Promise.resolve(null),
  };
  told.later = Promise.resolve(Object.assign({}, told, { lines: ["again"] }));
  const show = s.showSetup.bind(s);
  s.showSetup = (text, lines, id) => {
    if (lines[0] === "again") {
      throw new Error("broken");
    }
    show(text, lines, id);
  };
  await s.saySetup(Promise.resolve(told));
  await settle();
  assert.ok(
    logged.error.includes(
      "[SkyDemonConnect] cockpit set-up read again, not shown: broken",
    ),
    logged.error.join("\n"),
  );
});

test("Sender: the live log stops with the flight", () => {
  // No next tick by itself.
  const box = { timers: [] };
  const { s } = routeSender(box);
  s.tick();
  s.live.set({ gs: 90 });
  box.state = 1;
  s.tick();
  assert.equal(s.live.get(), null);
  // Also as a flight started is left, which leaveFlight ends.
  box.state = 3;
  s.startFlight();
  s.tick();
  s.live.set({ gs: 90 });
  box.state = 1;
  s.tick();
  assert.equal(s.away, true);
  assert.equal(s.live.get(), null);
});

test("view: the route's part of the page is written only when it changed", () => {
  const values = Object.assign({}, C172, { "E:ZULU TIME": 3600 });
  const scope = app(values, {
    msfssdk: {
      DisplayComponent: class {
        constructor(props) {
          this.props = props;
        }
        onAfterRender() {}
      },
      Subject: LiveSubject,
      FSComponent,
      FacilityLoader: class {},
      FacilityRepository: { getRepository: () => ({}) },
    },
  });
  const sender = new scope.Sender({}, null);
  const view = new scope.SkyDemonConnectView({ sender });
  const tree = view.render();
  let html = "";
  let writes = 0;
  Object.defineProperty(view.refs.route.instance, "innerHTML", {
    get: () => html,
    set: (v) => {
      html = v;
      writes++;
    },
  });
  // The live card's and the loads' writes too.
  const others = { live: 0, fuelMore: 0 };
  for (const name of Object.keys(others)) {
    const el = view.refs[name].instance;
    let v = el.innerHTML;
    Object.defineProperty(el, "innerHTML", {
      get: () => v,
      set: (x) => {
        v = x;
        others[name]++;
      },
    });
  }
  view.onAfterRender(tree);
  // Shown from the start, not waiting for the EFB to open it.
  assert.equal(html, "No route yet");
  const details = () => ({
    route: ROUTE,
    legs: scope.legsOf(ROUTE, [null, null, null], ["AD01", "VRP01", "AD02"]),
    plan: scope.loadPlan(ROUTE),
  });
  sender.details.set(details());
  assert.match(html, /VRP01/);
  assert.equal(writes, 2);
  assert.equal(others.fuelMore, 2);
  // Shown again, the same: nothing written.
  sender.details.set(details());
  assert.equal(writes, 2);
  assert.equal(others.fuelMore, 2);
  // On the ground, the live log each second, the same: written once.
  const live = {
    routeId: "r",
    legIndex: null,
    passed: [],
    gs: 0,
    fob: 20,
    lbsPerGallon: 6,
    flow: 0,
  };
  for (let i = 0; i < 3; i++) {
    sender.live.set(Object.assign({}, live));
  }
  assert.equal(writes, 2);
  assert.match(
    view.refs.live.instance.innerHTML,
    /<span class="sdc-part">GS\u00a00\u00a0kt<\/span>/,
  );
  // Empty at first, then once.
  assert.equal(others.live, 2);

  // Along the legs, the live log is in the route's part.
  sender.live.set(
    Object.assign({}, live, { legIndex: 1, at: [], passed: [3600] }),
  );
  assert.equal(writes, 3);
  assert.match(html, /ATD/);
  // Gone, e.g. as the flight ended: the route alone again.
  sender.live.set(null);
  assert.equal(writes, 4);
  assert.doesNotMatch(html, /ATD/);
  assert.equal(view.refs.live.instance.style.display, "none");
});

test("view: the route's line, the live line and the pilot log list their parts, a dot only between two on a line", () => {
  const values = Object.assign({}, C172, { "E:ZULU TIME": 3600 });
  const scope = app(values, {
    msfssdk: {
      DisplayComponent: class {
        constructor(props) {
          this.props = props;
        }
        onAfterRender() {}
      },
      Subject: LiveSubject,
      FSComponent,
      FacilityLoader: class {},
      FacilityRepository: { getRepository: () => ({}) },
    },
  });
  const sender = new scope.Sender({}, null);
  const view = new scope.SkyDemonConnectView({ sender });
  view.onAfterRender(view.render());
  const legs = scope.legsOf(
    ROUTE,
    [null, null, null],
    ["EPZG", "VRP01", "AD02"],
  );
  Object.assign(legs, {
    fromName: "ZIELONA GORA/BABIMOST",
    fromPos: "",
    fromInfo: "TWR 118.755 · 189 ft",
  });
  sender.details.set({ route: ROUTE, legs, plan: scope.loadPlan(ROUTE) });
  // Each of the details a part, the name breaking after "/" where it is
  // wider than its line; each dot of the page in a list's separator,
  // hidden at a line's start, see listHtml.
  const log = view.refs.route.instance.innerHTML;
  assert.ok(
    log.includes(
      sdcList("ZIELONA GORA/<wbr>BABIMOST", "TWR\u00a0118.755", "189\u00a0ft"),
    ),
    log,
  );
  sender.live.set({ gs: 90, fob: 20, flow: 8, lbsPerGallon: 6, wind: null });
  const line = view.refs.routeLine.instance.innerHTML;
  const live = view.refs.live.instance.innerHTML;
  assert.ok(line.startsWith('<div class="sdc-dots">'), line);
  assert.ok(live.startsWith('<div class="sdc-dots">'), live);
  for (const html of [log, line, live]) {
    const dots = html.split("·").length - 1;
    assert.ok(dots > 0, html);
    assert.equal(
      html.split('<span class="sdc-sep"> · </span>').length - 1,
      dots,
      html,
    );
  }
});

test("view: the nearest METAR below the live line, while it shows, written only when it changed", () => {
  const values = Object.assign({}, C172, { "E:ZULU TIME": 3600 });
  const scope = app(values, {
    msfssdk: {
      DisplayComponent: class {
        constructor(props) {
          this.props = props;
        }
        onAfterRender() {}
      },
      Subject: LiveSubject,
      FSComponent,
      FacilityLoader: class {},
      FacilityRepository: { getRepository: () => ({}) },
    },
  });
  const sender = new scope.Sender({}, null);
  const view = new scope.SkyDemonConnectView({ sender });
  view.onAfterRender(view.render());
  const el = view.refs.live.instance;
  let writes = 0;
  let v = el.innerHTML;
  Object.defineProperty(el, "innerHTML", {
    get: () => v,
    set: (x) => {
      v = x;
      writes++;
    },
  });
  const live = { gs: 90, fob: 20, flow: 0, lbsPerGallon: 6, wind: null };
  const metar = {
    ident: "EDJA",
    name: "MEMMINGEN",
    text: "EDJA 151150Z 04003KT 9999 FEW040 05/M01 Q1028",
    m: 14 * 1852,
  };
  // Without a METAR within 30 NM: the live line alone.
  sender.live.set(Object.assign({}, live, { metar: null }));
  assert.doesNotMatch(el.innerHTML, /sdc-metar|METAR/);
  assert.equal(writes, 1);
  // With one: below the live line, in the card's column.
  for (let i = 0; i < 3; i++) {
    sender.live.set(Object.assign({}, live, { metar }));
  }
  assert.equal(writes, 2);
  assert.equal(
    el.innerHTML,
    scope.keepTogether(scope.listHtml(scope.liveParts(live, "L"))) +
      scope.metarHtml(metar),
  );
  assert.match(
    el.innerHTML,
    /<\/div><\/div><div class="sdc-metar"><span class="sdc-dim">METAR Memmingen \(EDJA\), 14\u00a0NM:<\/span> EDJA 151150Z/,
  );
  // Gone with the live line, e.g. as the engines stopped.
  sender.live.set(null);
  assert.equal(el.innerHTML, "");
  assert.equal(el.style.display, "none");
});

test("view: paused or closed, the live log waits until resumed or opened", () => {
  const values = Object.assign({}, C172, { "E:ZULU TIME": 3600 });
  const scope = app(values, {
    msfssdk: {
      DisplayComponent: class {
        constructor(props) {
          this.props = props;
        }
        onAfterRender() {}
      },
      Subject: LiveSubject,
      FSComponent,
      FacilityLoader: class {},
      FacilityRepository: { getRepository: () => ({}) },
    },
  });
  const sender = new scope.Sender({}, null);
  const view = new scope.SkyDemonConnectView({ sender });
  // Opened before it is made: nothing to show yet.
  view.onOpen();
  const tree = view.render();
  let writes = 0;
  let html = "";
  Object.defineProperty(view.refs.route.instance, "innerHTML", {
    get: () => html,
    set: (v) => {
      html = v;
      writes++;
    },
  });
  view.onAfterRender(tree);
  sender.details.set({
    route: ROUTE,
    legs: scope.legsOf(ROUTE, [null, null, null], ["AD01", "VRP01", "AD02"]),
    plan: scope.loadPlan(ROUTE),
  });
  assert.equal(writes, 2);
  const live = (gs, passed) => ({
    routeId: "r",
    legIndex: 1,
    at: [],
    passed,
    gs,
    fob: 20,
    lbsPerGallon: 6,
    flow: 0,
  });
  sender.live.set(live(90, [3600]));
  assert.equal(writes, 3);
  assert.match(
    view.refs.live.instance.innerHTML,
    /<span class="sdc-part">GS\u00a090\u00a0kt<\/span>/,
  );

  for (const [hide, show] of [
    ["onPause", "onResume"],
    ["onClose", "onOpen"],
  ]) {
    view[hide]();
    const before = writes;
    for (let gs = 91; gs < 95; gs++) {
      sender.live.set(live(gs, [3600 + gs]));
    }
    assert.equal(writes, before, hide);
    assert.match(
      view.refs.live.instance.innerHTML,
      /<span class="sdc-part">GS\u00a090\u00a0kt<\/span>/,
      hide,
    );
    // Shown again, as it is now, once.
    view[show]();
    assert.equal(writes, before + 1, show);
    assert.match(html, /01:01Z/, show);
    assert.match(
      view.refs.live.instance.innerHTML,
      /<span class="sdc-part">GS\u00a094\u00a0kt<\/span>/,
      show,
    );
    // And each second again.
    sender.live.set(live(90, [3600]));
    assert.equal(writes, before + 2, show);
    assert.match(
      view.refs.live.instance.innerHTML,
      /<span class="sdc-part">GS\u00a090\u00a0kt<\/span>/,
      show,
    );
  }
  // Resumed without a pause, nothing changed: nothing written.
  view.onResume();
  assert.equal(writes, 7);

  // A new route while paused, its loads at once, the route once resumed.
  view.onPause();
  sender.live.set(null);
  const other = Object.assign({}, ROUTE, { id: "o", name: "Other" });
  sender.details.set({
    route: other,
    legs: scope.legsOf(other, [null, null, null], ["AD03", "VRP01", "AD04"]),
    plan: scope.loadPlan(other),
  });
  assert.equal(writes, 7);
  assert.doesNotMatch(html, /AD03/);
  view.onResume();
  assert.equal(writes, 8);
  assert.match(html, /AD03/);
});

test("fetchWithin: a body without an answer fails after 10 s, aborted, the options sent", async () => {
  const clock = timers();
  const aborted = [];
  class AbortController {
    constructor() {
      this.signal = {};
    }
    abort() {
      aborted.push(true);
    }
  }
  const asked = [];
  // The body never comes the first time.
  const bodies = [new Promise(() => {}), Promise.resolve("opened")];
  const { fetchWithin } = app(
    {},
    {
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      AbortController,
      fetch: (url, init) => {
        asked.push(init);
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: { get: () => null },
          text: () => bodies.shift(),
        });
      },
    },
  );
  const resp = await fetchWithin("http://127.0.0.1:49080/vatsim", {
    method: "POST",
    headers: { "Skydemonconnect-File": "1" },
  });
  assert.deepEqual(plain(asked), [
    {
      cache: "no-store",
      method: "POST",
      headers: { "Skydemonconnect-File": "1" },
      signal: {},
    },
  ]);
  assert.equal(resp.status, 200);
  const body = resp.text();
  clock.fire(10000);
  await assert.rejects(body, /no answer in 10 s/);
  assert.equal(aborted.length, 1);
  // A body in time is the body, and its timer stopped.
  assert.equal(await resp.text(), "opened");
  clock.fire(10000);
  assert.equal(aborted.length, 1);
});

test("Sender: File on VATSIM without an answer says so after 2 minutes, not 10 s, a tap meanwhile asks nothing more", async () => {
  const clock = timers();
  const net = { asked: 0 };
  const scope = app(Object.assign({}, C172), {
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    fetch: () => {
      net.asked++;
      return net.answer();
    },
  });
  const s = new scope.Sender({}, null);
  s.files.id = "r";
  net.answer = () => new Promise(() => {});
  const filing = s.fileOnVatsim();
  assert.equal(s.fileOnVatsim(), filing);
  assert.equal(net.asked, 1);
  assert.equal(s.fileStatus.get(), "VATSIM: opening on the PC…");
  // The browser may take long to start on a busy PC.
  clock.fire(10000);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(s.fileStatus.get(), "VATSIM: opening on the PC…");
  clock.fire(120000);
  await filing;
  assert.equal(
    s.fileStatus.get(),
    "VATSIM: not opened (no answer in 2 minutes; if it didn't come up, try again)",
  );

  // Asked again once done; the body of an answer never comes either.
  net.answer = () =>
    Promise.resolve({
      ok: false,
      status: 429,
      headers: { get: () => null },
      text: () => new Promise(() => {}),
    });
  const again = s.planInSimBrief();
  assert.equal(net.asked, 2);
  await new Promise((resolve) => setImmediate(resolve));
  clock.fire(120000);
  await again;
  assert.equal(
    s.fileStatus.get(),
    "SimBrief: not opened (no answer in 2 minutes; if it didn't come up, try again)",
  );
});

test("Sender: File on VATSIM for a newer route asks while one for the route before still waits", async () => {
  const clock = timers();
  const net = { asked: 0 };
  const scope = app(Object.assign({}, C172), {
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    fetch: () => {
      net.asked++;
      return net.answer();
    },
  });
  const s = new scope.Sender({}, null);
  s.files.id = "a";
  net.answer = () => new Promise(() => {});
  const first = s.fileOnVatsim();
  assert.equal(net.asked, 1);

  s.files.id = "b";
  net.answer = () =>
    Promise.resolve({
      ok: false,
      status: 429,
      headers: { get: () => null },
      text: () => Promise.resolve("being opened"),
    });
  const second = s.fileOnVatsim();
  assert.notEqual(second, first);
  assert.equal(net.asked, 2);
  await second;
  assert.equal(s.fileStatus.get(), "VATSIM: being opened in the PC's browser");

  // The first one's late end says nothing over the newer route's.
  clock.fire(120000);
  await first;
  assert.equal(s.fileStatus.get(), "VATSIM: being opened in the PC's browser");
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

test("Sender: a send by itself waits for an answer, and goes neither after a newer route nor with the G1000", () => {
  const { s, logged } = routeSender({ route: ROUTE });
  const flight = s.flight;
  // No answer yet: sent once there is one, see resend; the pilot's goes.
  s.route = null;
  assert.equal(s.stillGoes(ROUTE, true, flight), false);
  assert.equal(s.resendId, "r");
  assert.equal(s.stillGoes(ROUTE, false, flight), true);

  s.route = Object.assign({}, ROUTE, { id: "newer" });
  assert.equal(s.stillGoes(ROUTE, true, flight), false);
  s.route = ROUTE;
  s.avionics = "G1000";
  assert.equal(s.stillGoes(ROUTE, true, flight), false);
  s.avionics = false;
  assert.equal(s.stillGoes(ROUTE, true, flight), true);
  assert.equal(s.stillGoes(ROUTE, false, flight + 1), false);
  const log = logged.log.join("\n");
  assert.match(log, /Aa - Bb not sent: a newer route came/);
  assert.match(log, /Aa - Bb not sent: the G1000 loads the routes/);
  assert.match(log, /Aa - Bb not sent: it was for the flight before/);
});

test("Sender: a route answered once the flight was left is neither sent nor shown", async () => {
  const box = {};
  Object.defineProperty(box, "route", {
    get: () => {
      // Loading starts while SkyDemonConnect answers.
      box.state = 1;
      return ROUTE;
    },
  });
  const { s } = routeSender(box);
  await poll(s);
  assert.deepEqual(box.sent, []);
  assert.equal(s.details.get(), null);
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
    "The aircraft now weighs 1121 of 1200 kg",
  );

  // Above the maximum in red; at it, as shown, not.
  values["TOTAL WEIGHT"] = 1200.4 * LBS;
  assert.equal(
    massHtml(totalMass()),
    "The aircraft now weighs 1200 of 1200 kg",
  );
  values["TOTAL WEIGHT"] = 1250 * LBS;
  assert.equal(
    massHtml(totalMass()),
    '<span class="sdc-low">The aircraft now weighs 1250 of 1200 kg</span>',
  );

  // No maximum: the mass alone, never red.
  for (const none of [0, -5, NaN, Infinity, null, "x"]) {
    values["MAX GROSS WEIGHT"] = none;
    assert.deepEqual(plain(totalMass()), { kg: 1250, maxKg: 0 }, String(none));
    assert.equal(massHtml(totalMass()), "The aircraft now weighs 1250 kg");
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

test("view: what the aircraft weighs now below what loading said, in red above its maximum", () => {
  const values = Object.assign({}, C172, { "E:ZULU TIME": 3600 });
  const scope = app(values, {
    msfssdk: {
      DisplayComponent: class {
        constructor(props) {
          this.props = props;
        }
        onAfterRender() {}
      },
      Subject: LiveSubject,
      FSComponent,
      FacilityLoader: class {},
      FacilityRepository: { getRepository: () => ({}) },
    },
  });
  const sender = new scope.Sender({}, null);
  const view = new scope.SkyDemonConnectView({ sender });
  const tree = view.render();
  view.onAfterRender(tree);
  const mass = view.refs.mass.instance;
  // In the fuel and payload's card, below what loading said, spaced by
  // the card's margin, as Coherent GT leaves out a flex box's gap.
  const card = view.refs.fuelCard.instance;
  assert.deepEqual(card.children.slice(-2), [
    view.refs.loadStatus.instance,
    mass,
  ]);
  assert.match(
    scope.STYLE,
    /\.sdc-card\.sdc-stack > \* \+ \* \{ margin-top: 12px; \}/,
  );
  assert.doesNotMatch(scope.STYLE, /\.sdc-mass/);
  assert.equal(mass.style.display, "none");
  // What loading said, escaped, and the card with it.
  assert.equal(card.style.display, "none");
  sender.loadStatus.set("Loaded at 01:00Z: <all>");
  assert.equal(
    view.refs.loadStatus.instance.innerHTML,
    "Loaded at 01:00Z: &lt;all&gt;",
  );
  assert.equal(card.style.display, "");

  sender.mass.set({ kg: 1121, maxKg: 1200 });
  assert.equal(mass.innerHTML, "The aircraft now weighs 1121 of 1200\u00a0kg");
  assert.equal(mass.style.display, "");
  sender.mass.set({ kg: 1210, maxKg: 1200 });
  assert.match(mass.innerHTML, /^<span class="sdc-low">/);
  sender.mass.set(null);
  assert.equal(mass.style.display, "none");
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

test("toLeg: a leg over 180° of longitude, as the rhumb line goes", () => {
  const { toLeg } = app();
  const a = { lat: 0, lon: 179.5 };
  const b = { lat: 0, lon: -179.5 };
  const mid = toLeg({ lat: 0.1, lon: 180 }, a, b);
  assert.ok(Math.abs(mid.nm - 6) < 1e-9, String(mid.nm));
  assert.ok(Math.abs(mid.along - 0.5) < 1e-9, String(mid.along));
  // East of b, past its end; west of a, before its start.
  assert.ok(toLeg({ lat: 0, lon: -179 }, a, b).along > 1);
  assert.ok(toLeg({ lat: 0, lon: 179 }, a, b).along < 0);
  // The other way, too.
  const back = toLeg({ lat: 0, lon: -179.75 }, b, a);
  assert.ok(Math.abs(back.along - 0.25) < 1e-9, String(back.along));
});

test("blockTimes: a flight over midnight", () => {
  const state = { zulu: 86390, gs: 0, ground: true, running: false };
  const { t } = tracker(state);
  // The sim's time of day starts over at midnight.
  const tick = (change) => {
    Object.assign(state, change);
    if (!state.ground) {
      state.lat = (state.lat || 0) + 1e-6;
    }
    state.zulu = (state.zulu + 1) % 86400;
    return t.tick(null);
  };
  tick({});
  const { times } = fly(tick);
  assert.deepEqual(plain(times), {
    engineStart: 86392,
    offBlocks: 86393,
    takeoff: 86395,
    landing: 86397,
    onBlocks: 86399,
    engineStop: 5,
  });
});

test("Tracker: an ETA after midnight is the next day's time", () => {
  const state = { zulu: 86000, lat: 50, lon: 7 };
  const { t } = tracker(state);
  t.legIndex = 1;
  const route = {
    points: [
      { lat: 50, lon: 7 },
      { lat: 51, lon: 7 },
    ],
  };
  // About 60 NM at 120 kt: half an hour, past midnight.
  const at = t.ahead(route, 86000, 120, 40);
  assert.ok(Math.abs(at[1].ete - 1800) < 5, String(at[1].ete));
  assert.equal(at[1].eta, (86000 + at[1].ete) % 86400);
  assert.ok(Math.abs(at[1].eta - 1400) < 5, String(at[1].eta));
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

test("Sender: a poll that fails is logged, and the next one comes all the same", async () => {
  const quiet = quietConsole();
  const timers = [];
  const scope = app(
    {},
    {
      console: quiet.console,
      setTimeout: (fn, ms) => timers.push(ms),
    },
  );
  const s = new scope.Sender({}, null);
  s.pollOnce = () => Promise.reject(new Error("boom"));
  await s.poll();
  assert.deepEqual(timers, [3000]);
  assert.deepEqual(quiet.logged.error, ["[SkyDemonConnect] poll: boom"]);
});

test("Sender: an unreadable answer offers nothing of the route before, until one can be read", async () => {
  const net = {};
  const scope = app(
    { "E:ZULU TIME": 3600 },
    {
      console: quietConsole().console,
      fetch: (...a) => net.fetch(...a),
    },
  );
  const s = new scope.Sender({}, null);
  s.away = false;
  s.first = false;
  net.fetch = () => Promise.resolve(response(200, NAV_ROUTE));
  await s.pollOnce();
  assert.equal(s.route.id, NAV_ROUTE.id);
  assert.equal(s.canSend.get(), true);
  assert.equal(s.canFile.get(), true);

  net.fetch = () => Promise.resolve(response(200));
  await s.pollOnce();
  assert.equal(s.status.get(), "SkyDemonConnect's route can't be read");
  assert.equal(s.route.id, NAV_ROUTE.id);
  assert.equal(s.canSend.get(), false);
  assert.equal(s.canLoad.get(), false);
  assert.equal(s.canFile.get(), false);
  assert.equal(s.sendNeeded(), false);

  net.fetch = () => Promise.resolve(response(200, NAV_ROUTE));
  await s.pollOnce();
  assert.equal(s.route.id, NAV_ROUTE.id);
  assert.equal(s.canSend.get(), true);
  assert.equal(s.canFile.get(), true);
});

test("Sender: a route shown is shown again only as it changes, not as the answer's own fields do", () => {
  const scope = app(
    { "E:ZULU TIME": 3600 },
    { console: quietConsole().console },
  );
  const s = new scope.Sender({}, null);
  let looked = 0;
  s.facilitiesFor = () => {
    looked++;
    return new Promise(() => {});
  };
  s.show(NAV_ROUTE);
  for (const own of [
    { cockpitSetupState: "Waiting for the avionics' power: 12 V" },
    { cockpitSetupState: "Waiting for the avionics' power: 24 V" },
    { cockpitSetupDone: "Cockpit set: ALT 4500", cockpitSetup: false },
    { simbriefImported: { id: "1" }, notices: [{ id: 1, text: "x" }] },
  ]) {
    s.show(Object.assign({}, NAV_ROUTE, own));
  }
  assert.equal(looked, 1);
  s.show(Object.assign({}, NAV_ROUTE, { name: "Other" }));
  assert.equal(looked, 2);
});

test("Sender: an unreadable route leaves the page as it is, a page's fault is logged", async () => {
  const quiet = quietConsole();
  const net = {};
  const scope = app(
    { "E:ZULU TIME": 3600 },
    { console: quiet.console, fetch: (...a) => net.fetch(...a) },
  );
  const s = new scope.Sender({}, null);
  s.away = false;
  // 200 without JSON.
  net.fetch = () => Promise.resolve(response(200));
  assert.equal(await s.pollOnce(), 3000);
  assert.equal(s.status.get(), "SkyDemonConnect's route can't be read");
  assert.match(quiet.logged.error.join("\n"), /unreadable route: .*JSON/);

  // JSON that isn't a route of two points or more: as unreadable, not a
  // fault of the page at each answer.
  for (const body of [{ id: "r" }, { id: "r", points: [{ lat: 51 }] }, null]) {
    s.status.set("");
    net.fetch = () => Promise.resolve(response(200, body));
    assert.equal(await s.pollOnce(), 3000);
    assert.equal(s.status.get(), "SkyDemonConnect's route can't be read");
  }
  assert.doesNotMatch(quiet.logged.error.join("\n"), /route not shown/);

  net.fetch = () => Promise.resolve(response(404, { reason: "" }));
  s.update = () => {
    throw new Error("bad page");
  };
  assert.equal(await s.pollOnce(), 3000);
  assert.match(quiet.logged.error.join("\n"), /route not shown: bad page/);
});

test("Sender: a flight restarted between two polls is a new one, its route sent at its start", async () => {
  // The tick's timer never fires on its own: called by hand.
  const box = { route: ROUTE, timers: [15000] };
  const { s } = routeSender(box);
  await poll(s);
  assert.equal(box.sent.length, 1);
  // SkyDemonConnect asks every RETRY_MS while down: the flight is
  // restarted in between, which only the tick sees.
  box.state = 1;
  s.tick();
  box.state = 3;
  s.tick();
  assert.equal(s.status.get(), "Waiting for the flight to start");
  await poll(s);
  assert.equal(box.sent.length, 2);
  assert.equal(s.status.get(), "Handed to the avionics at 01:00Z");
});

test("Sender: a flight left while it waits after its start asks for nothing", async () => {
  const box = { route: ROUTE, timers: [15000] };
  const { s } = routeSender(box);
  // Left during the wait.
  const polling = s.pollOnce();
  box.state = 1;
  assert.equal(await polling, 3000);
  await settle();
  assert.equal(s.details.get(), null);
  assert.deepEqual(box.sent, []);
  // Left and started anew during the wait: the next poll starts it.
  box.state = 3;
  const again = s.pollOnce();
  box.state = 1;
  s.tick();
  box.state = 3;
  assert.equal(await again, 3000);
  await settle();
  assert.deepEqual(box.sent, []);
  await poll(s);
  assert.equal(box.sent.length, 1);
});

test("Sender: a send failing once the flight was left says nothing", async () => {
  let refuse;
  const box = {
    route: ROUTE,
    sendHeld: new Promise((resolve, reject) => {
      refuse = reject;
    }),
  };
  const { s, notes, logged } = routeSender(box);
  await poll(s);
  box.state = 1;
  await poll(s);
  refuse(new Error("refused"));
  await settle();
  assert.deepEqual(notes, []);
  assert.match(
    logged.log.join("\n"),
    /Aa - Bb not sent, for the flight before: refused/,
  );
  assert.equal(s.status.get(), "Waiting for the flight to start");
});

test("Sender: the app's own errors are said as its own, not MSFS's", async () => {
  const box = { route: ROUTE, badRoute: true };
  const { s, notes, values } = routeSender(box);
  await poll(s);
  assert.deepEqual(box.sent, []);
  assert.equal(s.status.get(), "Not sent (an error of this app)");
  assert.deepEqual(notes, ["EDAA-EDBB not sent (an error of this app)"]);

  // A load whose plan can't be made, as the sim's stations can't be read:
  // not the app's own error.
  Object.defineProperty(values, "PAYLOAD STATION COUNT", {
    get: () => {
      throw new Error("no stations");
    },
  });
  await s.loadNewest();
  assert.equal(s.loadStatus.get(), "Not loaded (the aircraft can't be read)");
  assert.equal(
    notes[notes.length - 1],
    "Fuel and payload not loaded (the aircraft can't be read)",
  );
});

test("Sender: a load whose flight was left while read back says nothing", async () => {
  const box = { route: ROUTE };
  const { s, notes } = routeSender(box);
  await poll(s);
  notes.length = 0;
  const loading = s.loadNewest();
  assert.equal(s.loadStatus.get(), "Loading…");
  s.leaveFlight();
  await loading;
  assert.equal(s.loadStatus.get(), "");
  assert.equal(s.mass.get(), null);
  assert.deepEqual(notes, []);
});

// ROUTE with a level for its first leg.
const LEVEL_ROUTE = Object.assign({}, ROUTE, {
  vfr: true,
  levelFt: 4500,
  points: ROUTE.points.map((p, i) =>
    i === 1 ? Object.assign({}, p, { levelFt: 3500 }) : p,
  ),
});

/**
 * A Sender of routeSender in an aircraft with an autopilot, its avionics
 * on, which takes the cockpit set-up's key events, but the altitude
 * preselector's with ignores true, or those of ignores, read back at
 * once: { s, values, logged, keys, all }, keys the altitudes the
 * preselector's key event got, all every key event's [event, value].
 */
function autopilotSender(box, ignores) {
  box.timers =
    box.timers || (box.caught ? [15000, 1000] : [15000, 1000, 2000, 500]);
  const t = routeSender(box);
  t.values["AUTOPILOT AVAILABLE"] = 1;
  t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  return Object.assign(
    t,
    cockpitKeys(
      t.values,
      ignores === true ? ["K:AP_ALT_VAR_SET_ENGLISH"] : ignores || [],
    ),
  );
}

// The TITLE of Black Square's Bonanza, as the KAS 297B's knob needs it,
// made up.
const KAS_TITLE = "Black Square Bonanza G36 Test";

// What the page says of the set-up of LEVEL_ROUTE, its first leg due
// east, the engines running: no fuel or payload.
const AP_SET = "Cockpit set 01:00Z: ALT 3500, HDG 090";

test("Sender: a route sent by itself at its start sets up the cockpit, its autopilot's altitude, once a flight", async () => {
  const box = { route: LEVEL_ROUTE };
  const { s, keys, values } = autopilotSender(box);
  assert.equal(s.setupStatus.get(), "");
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.deepEqual(keys, [3500]);
  assert.equal(s.setupStatus.get(), AP_SET);
  assert.equal(s.setupWarn, false);
  assert.equal(
    s.setupLines.get()[1],
    "Heading bug 090°: the first leg's magnetic course, 090° true, variation 0°",
  );
  // Not set again by itself, so that what the pilot set since stays;
  // but with Send, which sets up anew, all of it.
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 6000;
  await poll(s);
  assert.deepEqual(keys, [3500]);
  s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 2);
  assert.deepEqual(keys, [3500, 3500]);
  assert.equal(s.setupStatus.get(), AP_SET);

  // Nor for a new route at its start, of another file; what was said of
  // the one before goes with it.
  const next = Object.assign({}, LEVEL_ROUTE, {
    id: "r2",
    name: "Cc - Dd",
    points: LEVEL_ROUTE.points.map((p, i) =>
      i === 1 ? Object.assign({}, p, { levelFt: 6500, flightLevel: true }) : p,
    ),
  });
  box.route = next;
  await poll(s);
  assert.equal(box.sent.length, 3);
  assert.deepEqual(keys, [3500, 3500]);
  assert.equal(s.setupStatus.get(), "");

  // A new flight starts over: what it said goes, and it sets it again,
  // a flight level as one.
  box.route = LEVEL_ROUTE;
  await poll(s);
  values["AUTOPILOT AVAILABLE"] = 0;
  box.route = next;
  box.state = 1;
  await poll(s);
  box.state = 3;
  await poll(s);
  assert.equal(box.sent.length, 5);
  values["AUTOPILOT AVAILABLE"] = 1;
  box.state = 1;
  await poll(s);
  assert.equal(s.setupStatus.get(), "");
  box.state = 3;
  await poll(s);
  assert.deepEqual(keys, [3500, 3500, 6500]);
  assert.equal(s.setupStatus.get(), "Cockpit set 01:00Z: ALT FL65, HDG 090");
});

// LEVEL_ROUTE saved again in SkyDemon at, after its save, minutes,
// its first leg at feet, its second point at lat.
function savedAgainRoute(minutes, feet, lat) {
  return Object.assign({}, LEVEL_ROUTE, {
    id: "r" + minutes,
    savedAt: LEVEL_ROUTE.savedAt + minutes * 60000,
    points: LEVEL_ROUTE.points.map((p, i) =>
      i === 1 ? Object.assign({}, p, { levelFt: feet, lat }) : p,
    ),
  });
}

// The next route, from EDBB, where LEVEL_ROUTE ends, at 5500 ft, as of a
// plan with several landings, or one saved or imported there.
const TURN_ROUTE = Object.assign({}, LEVEL_ROUTE, {
  id: "r2",
  name: "Bb - Cc",
  points: [
    { lat: 50, lon: 8, aerodrome: true, type: "Aerodrome", ident: "EDBB" },
    { lat: 50, lon: 8.5, type: "ReportingPoint", levelFt: 5500 },
    { lat: 50, lon: 9, aerodrome: true, type: "Aerodrome" },
  ],
});

/**
 * Has t's aircraft, of autopilotSender, set up at LEVEL_ROUTE's start,
 * take off, fly and land at its end, rolling out at 40 kt, as the pilot
 * log's ticks and the polls see it, SkyDemonConnect serving box's route:
 * t.look() ticks the pilot log, the sim's UTC a second on.
 */
async function efbLandedAtEnd(t) {
  const look = () => {
    t.values["E:ZULU TIME"] += 1;
    t.s.tracker.tick(null);
  };
  look();
  Object.assign(t.values, {
    "SIM ON GROUND": 0,
    "GROUND VELOCITY": 90,
    "PLANE ALT ABOVE GROUND": 1000,
  });
  for (const lon of [7.2, 7.5, 7.8]) {
    t.values["PLANE LONGITUDE"] = lon;
    look();
    await poll(t.s);
  }
  assert.equal(t.s.seen.flew, true);
  Object.assign(t.values, {
    "SIM ON GROUND": 1,
    "GROUND VELOCITY": 40,
    "PLANE ALT ABOVE GROUND": 0,
    "PLANE LONGITUDE": 8,
  });
  look();
  await poll(t.s);
  return Object.assign(t, { look });
}

test("Sender: cockpit set-up in a turnaround: the next route sent at its start sets up once on blocks with the engine stopped, as at a start", async () => {
  const box = { route: LEVEL_ROUTE };
  const t = await efbLandedAtEnd(
    await (async () => {
      const a = autopilotSender(box);
      await poll(a.s);
      assert.deepEqual(a.keys, [3500]);
      return a;
    })(),
  );
  const { s, keys, values, look } = t;
  // Taxiing in, the next route is sent by itself at its start, its
  // set-up waits, and so it does on blocks with the engine running.
  values["GROUND VELOCITY"] = 10;
  look();
  box.route = TURN_ROUTE;
  await poll(s);
  assert.equal(box.sent.length, 2);
  assert.deepEqual(keys, [3500]);
  assert.match(s.setupState.get(), /^Cockpit not set up: taxiing\n/);
  values["GROUND VELOCITY"] = 0;
  for (let i = 0; i < 6; i++) {
    look();
  }
  await poll(s);
  assert.deepEqual(keys, [3500]);
  assert.equal(
    s.setupState.get(),
    "Cockpit not set up: after the landing, until on blocks with the engine stopped\nFor Bb - Cc: sent by itself at its start",
  );
  assert.equal(
    s.loadNeeded(),
    "Not loaded by the cockpit set-up: after the landing, until on blocks with the engine stopped",
  );
  // The engine stopped: set up, as at the flight's start, and said so.
  values["ENG COMBUSTION:1"] = 0;
  look();
  await poll(s);
  assert.deepEqual(keys, [3500, 5500]);
  assert.match(s.setupStatus.get(), /^Cockpit set 01:0\dZ: ALT 5500/);
  assert.equal(efbTurnLogs(t), 1);
  assert.ok(
    t.logged.log.includes(
      "[SkyDemonConnect] cockpit set-up for Bb - Cc: after the landing at EDBB, on blocks with the engine stopped",
    ),
  );
  // Once: not by the polls after it.
  look();
  await poll(s);
  await poll(s);
  assert.deepEqual(keys, [3500, 5500]);
  // But anew with Send, as at a start, as tapped.
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 6000;
  s.sendNewest();
  await settle();
  assert.deepEqual(keys, [3500, 5500, 5500]);
  assert.equal(
    t.logged.log.filter((l) =>
      l.endsWith(
        "Bb - Cc: after the landing at EDBB, on blocks with the engine stopped",
      ),
    ).length,
    1,
  );
  // Saved again with other loads, at the stand: loaded again, as at a
  // start, where it can.
  box.route = Object.assign({}, TURN_ROUTE, {
    id: "r2b",
    savedAt: TURN_ROUTE.savedAt + 60000,
    loads: [{ name: "Pilot", fuel: false, amount: 95 }],
  });
  await poll(s);
  assert.equal(
    s.resyncWhy,
    "SkyDemon's fuel and payload changed: not loaded again, the parking brake is off",
  );

  // The engine started, taxiing out and off: nothing more, not even with
  // Send.
  values["ENG COMBUSTION:1"] = 1;
  look();
  await poll(s);
  Object.assign(values, {
    "SIM ON GROUND": 0,
    "GROUND VELOCITY": 90,
    "PLANE ALT ABOVE GROUND": 1000,
  });
  for (const lon of [8.2, 8.5]) {
    values["PLANE LONGITUDE"] = lon;
    look();
    await poll(s);
  }
  assert.equal(s.setupFlew(), true);
  s.sendNewest();
  await settle();
  assert.deepEqual(keys, [3500, 5500, 5500]);
});

test("Sender: cockpit set-up in a turnaround: not for the route just flown, which starts elsewhere", async () => {
  const box = { route: LEVEL_ROUTE };
  const a = autopilotSender(box);
  await poll(a.s);
  const { s, keys, values, look } = await efbLandedAtEnd(a);
  values["GROUND VELOCITY"] = 0;
  for (let i = 0; i < 6; i++) {
    look();
  }
  values["ENG COMBUSTION:1"] = 0;
  look();
  await poll(s);
  await poll(s);
  assert.equal(s.tracker.blocks.ground.turned, true);
  assert.equal(s.setupFlew(), false);
  assert.deepEqual(keys, [3500]);
  assert.equal(s.setup.waiting, null);
  assert.equal(box.sent.length, 1);
});

// What the app logs as it sets up TURN_ROUTE in a turnaround.
const EFB_TURN_LOG =
  "[SkyDemonConnect] cockpit set-up for Bb - Cc: after the landing at EDBB, on blocks with the engine stopped";

/** How often t's app logged EFB_TURN_LOG. */
function efbTurnLogs(t) {
  return t.logged.log.filter((l) => l === EFB_TURN_LOG).length;
}

/**
 * Has t's aircraft, of efbLandedAtEnd, stand on blocks, then stop its
 * engine.
 */
async function efbTurnAround(t) {
  t.values["GROUND VELOCITY"] = 0;
  for (let i = 0; i < 6; i++) {
    t.look();
  }
  await poll(t.s);
  t.values["ENG COMBUSTION:1"] = 0;
  t.look();
  await poll(t.s);
}

/**
 * Has t's aircraft, of efbLandedAtEnd, fly off again along lons, at 50°
 * N, a tick and a poll each.
 */
async function efbFlyAlong(t, lons) {
  t.values["ENG COMBUSTION:1"] = 1;
  Object.assign(t.values, {
    "SIM ON GROUND": 0,
    "GROUND VELOCITY": 90,
    "PLANE ALT ABOVE GROUND": 1000,
  });
  // Lifting off near where it stands.
  t.values["PLANE LONGITUDE"] += 0.01;
  t.look();
  for (const lon of lons) {
    t.values["PLANE LONGITUDE"] = lon;
    t.look();
    await poll(t.s);
  }
}

/** autopilotSender of box, set up at LEVEL_ROUTE's start. */
async function efbSetUp(box) {
  const t = autopilotSender(box);
  await poll(t.s);
  assert.deepEqual(t.keys, [3500]);
  return t;
}

test("Sender: cockpit set-up in a turnaround: of two routes sent at the stand, the newest sets up, as at a start", async () => {
  const box = { route: LEVEL_ROUTE };
  const t = await efbLandedAtEnd(await efbSetUp(box));
  t.values["GROUND VELOCITY"] = 0;
  for (let i = 0; i < 6; i++) {
    t.look();
  }
  box.route = TURN_ROUTE;
  await poll(t.s);
  assert.equal(t.s.setup.waiting.route.id, "r2");
  box.route = Object.assign({}, TURN_ROUTE, {
    id: "r3",
    name: "Bb - Dd",
    points: TURN_ROUTE.points.map((p, i) =>
      i === 1 ? Object.assign({}, p, { levelFt: 6500 }) : p,
    ),
  });
  await poll(t.s);
  assert.equal(box.sent.length, 3);
  assert.equal(t.s.setup.waiting.route.id, "r3");
  t.values["ENG COMBUSTION:1"] = 0;
  t.look();
  await poll(t.s);
  await poll(t.s);
  assert.deepEqual(t.keys, [3500, 6500]);
});

/**
 * autopilotSender of box, set up at LEVEL_ROUTE's start, which flies, has
 * route saved in flight, sent there with a tap where tapped, and lands at
 * lon, standing on blocks there with the engine running.
 */
async function efbInFlight(box, route, tapped, lon) {
  const t = await efbSetUp(box);
  t.look = () => {
    t.values["E:ZULU TIME"] += 1;
    t.s.tracker.tick(null);
  };
  t.look();
  await efbFlyAlong(t, [7.2, 7.5]);
  box.route = route;
  await poll(t.s);
  assert.equal(box.sent.length, 1);
  if (tapped) {
    t.s.sendNewest();
    await settle();
    assert.equal(box.sent.length, 2);
  }
  await efbFlyAlong(t, [lon > 7.5 ? 7.8 : 7.2]);
  Object.assign(t.values, {
    "SIM ON GROUND": 1,
    "GROUND VELOCITY": 0,
    "PLANE ALT ABOVE GROUND": 0,
    "PLANE LONGITUDE": lon,
  });
  for (let i = 0; i < 7; i++) {
    t.look();
  }
  await poll(t.s);
  return t;
}

test("Sender: cockpit set-up in a turnaround: a route saved in flight for the next leg is sent by itself at its start then, and sets up; one sent in flight sets up, not sent again", async () => {
  for (const tapped of [false, true]) {
    const box = { route: LEVEL_ROUTE };
    const t = await efbInFlight(box, TURN_ROUTE, tapped, 8);
    if (!tapped) {
      assert.ok(t.s.offered);
      assert.notEqual(t.s.waiting, null);
    }
    t.values["ENG COMBUSTION:1"] = 0;
    t.look();
    await poll(t.s);
    await poll(t.s);
    assert.deepEqual(t.keys, [3500, 5500], String(tapped));
    assert.equal(box.sent.length, 2, String(tapped));
    assert.equal(efbTurnLogs(t), 1);
    assert.equal(t.s.offered, null);
    assert.equal(t.s.waiting, null);
    assert.equal(
      t.logged.log.includes(
        "[SkyDemonConnect] cockpit set-up for Bb - Cc: sent before the turnaround",
      ),
      tapped,
    );
    // Once.
    await poll(t.s);
    assert.deepEqual(t.keys, [3500, 5500], String(tapped));
  }
});

test("Sender: cockpit set-up in a turnaround: a route sent before isn't set up while another set-up is about to, nor once it is no longer the newest", async () => {
  for (const how of ["running", "sending", "gone"]) {
    const box = { route: LEVEL_ROUTE };
    const t = await efbInFlight(box, TURN_ROUTE, true, 8);
    const s = t.s;
    t.values["ENG COMBUSTION:1"] = 0;
    t.look();
    assert.equal(s.setupFlew(), false);
    if (how === "running") {
      s.setupsRunning = 1;
    } else if (how === "sending") {
      s.pending = { id: "r2", auto: true, said: "", status: "" };
      s.setupFor = null;
    }
    s.turnaroundRearm(TURN_ROUTE, s.flight);
    if (how === "gone") {
      s.route = null;
    }
    await settle();
    assert.deepEqual(t.keys, [3500], how);
    assert.equal(s.setup.rearmedAt, 1, how);
  }
});

// A circuit from EDAA back to EDAA, at 2000 ft.
const EFB_CIRCUIT = Object.assign({}, LEVEL_ROUTE, {
  id: "c",
  name: "Aa - Aa",
  points: [
    LEVEL_ROUTE.points[0],
    { lat: 50, lon: 7.5, type: "ReportingPoint", levelFt: 2000 },
    LEVEL_ROUTE.points[0],
  ],
});

test("Sender: cockpit set-up in a turnaround: a circuit sent with a tap in flight, back where the leg began, isn't set up, but with a tap there", async () => {
  const box = { route: LEVEL_ROUTE };
  const t = await efbInFlight(box, EFB_CIRCUIT, true, 7);
  t.values["ENG COMBUSTION:1"] = 0;
  t.look();
  await poll(t.s);
  await poll(t.s);
  assert.equal(t.s.setupFlew(), false);
  assert.deepEqual(t.keys, [3500]);
  assert.equal(box.sent.length, 2);
  t.s.sendNewest();
  await settle();
  assert.deepEqual(t.keys, [3500, 2000]);
});
test("Sender: cockpit set-up in a turnaround: a touch and go starts nothing over, and a route saved in flight after it isn't loaded again", async () => {
  const box = { route: LEVEL_ROUTE };
  const t = await efbLandedAtEnd(await efbSetUp(box));
  // Rolled on at 40 kt, and off again.
  await efbFlyAlong(t, [8.2, 8.4]);
  assert.equal(t.s.setup.startedOver(t.s.tracker.blocks), false);
  box.route = Object.assign({}, LEVEL_ROUTE, {
    id: "d",
    savedAt: LEVEL_ROUTE.savedAt + 60000,
    loads: [{ name: "Pilot", fuel: false, amount: 90 }],
  });
  await poll(t.s);
  assert.equal(
    t.s.resyncWhy,
    "SkyDemon's fuel and payload changed: not loaded again, not at the route's start before a flight",
  );
  assert.equal(efbTurnLogs(t), 0);
  assert.deepEqual(t.keys, [3500]);
});

test("Sender: a flight MSFS restarted while the pilot log follows it forgets the landings, takeoffs and turnaround, not the block times", async () => {
  const box = { route: LEVEL_ROUTE };
  const t = await efbLandedAtEnd(await efbSetUp(box));
  await efbTurnAround(t);
  const blocks = t.s.tracker.blocks;
  assert.equal(blocks.ground.turned, true);
  assert.equal(blocks.landings, 1);
  assert.ok(blocks.takeoffs.length > 0);
  // The pilot log's tick has seen this flight: its times stay.
  t.s.tracking = true;
  const times = plain(t.s.tracker.times);
  assert.notEqual(times.landing, null);
  t.s.startFlight();
  assert.equal(blocks.ground, null);
  assert.equal(blocks.landings, 0);
  assert.equal(blocks.takeoffs.length, 0);
  assert.equal(blocks.ran, false);
  assert.deepEqual(plain(t.s.tracker.times), times);
  assert.equal(t.s.setupFlew(), false);
});

test("Sender: taxiing out after a turnaround, the fuel and payload are checked again for the next leg, not as the aircraft taxies in", async () => {
  const box = { route: LEVEL_ROUTE };
  const t = await efbLandedAtEnd(await efbSetUp(box));
  const { s, values, look } = t;
  // As checked taxiing out for the leg flown.
  s.taxiChecked = true;
  s.taxiStatus.set("Before takeoff: the leg before's");
  // Taxiing in, at the next route's start: not checked, and what the
  // leg before's check said goes.
  values["GROUND VELOCITY"] = 10;
  look();
  box.route = TURN_ROUTE;
  await poll(s);
  s.checkTaxi();
  assert.equal(s.taxiChecked, false);
  assert.equal(s.taxiStatus.get(), "");
  await efbTurnAround(t);
  assert.equal(s.setupFlew(), false);
  // The engine started, taxiing out: checked, once.
  values["ENG COMBUSTION:1"] = 1;
  values["GROUND VELOCITY"] = 8;
  look();
  s.checkTaxi();
  assert.equal(s.taxiChecked, true);
  assert.ok(
    s.taxiStatus.get() !== "" ||
      t.logged.log.some((l) => l.includes("fuel and payload as planned")),
  );
});

test("cockpit set-up: a tap's set-up anew after a landing gives up until the turnaround, what was set up staying", async () => {
  const box = { route: LEVEL_ROUTE };
  const { s, notes } = await efbSetUp(box);
  s.setup.anew(LEVEL_ROUTE, false, true);
  const why = "after the landing, until on blocks with the engine stopped";
  assert.equal(await s.setup.set(LEVEL_ROUTE, null, [], () => true, why), null);
  assert.equal(s.setup.waiting, null);
  assert.deepEqual(notes.slice(-1), ["Cockpit not set up anew: " + why]);
});

test("Sender: cockpit set-up in a turnaround: nothing, nor logged, while a route plugin loads the routes", async () => {
  const box = { route: LEVEL_ROUTE };
  const t = await efbLandedAtEnd(await efbSetUp(box));
  box.g1000 = true;
  box.route = TURN_ROUTE;
  await efbTurnAround(t);
  await poll(t.s);
  assert.equal(t.s.tracker.blocks.ground.turned, true);
  assert.equal(efbTurnLogs(t), 0);
  assert.deepEqual(t.keys, [3500]);
  assert.equal(box.sent.length, 1);
});

test("Sender: a route saved again at its start sets again what it changed of the set-up, not what the pilot changed since", async () => {
  const box = { route: LEVEL_ROUTE };
  const { s, keys, values, all, logged } = autopilotSender(box);
  await poll(s);
  assert.deepEqual(keys, [3500]);
  const headings = () => all.filter(([e]) => e === "K:HEADING_BUG_SET");

  // The level changed in SkyDemon: the autopilot's altitude set again,
  // the heading bug not.
  box.route = savedAgainRoute(1, 5500, 50);
  await poll(s);
  assert.deepEqual(keys, [3500, 5500]);
  assert.equal(headings().length, 1);
  assert.equal(
    s.setupStatus.get(),
    "Cockpit set again 01:00Z (changed in SkyDemon): ALT 5500",
  );
  assert.deepEqual(plain(s.setupLines.get()), [
    "Autopilot altitude 5,500 ft: the route's first leg, changed in SkyDemon",
  ]);
  assert.match(
    logged.log.join("\n"),
    /cockpit set-up: Autopilot altitude 5,500 ft: the route's first leg, changed in SkyDemon/,
  );

  // Saved again unchanged, as another route ID: nothing, said in the
  // log.
  const n = all.length;
  box.route = Object.assign({}, box.route, {
    id: "r9",
    savedAt: box.route.savedAt + 30000,
  });
  await poll(s);
  assert.equal(all.length, n);
  assert.match(
    logged.log.join("\n"),
    /saved again in SkyDemon: nothing it set up changed/,
  );

  // The pilot set the altitude since, the first leg changed too: the
  // pilot's altitude stays, the heading bug is set again.
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 7000;
  box.route = savedAgainRoute(2, 6500, 50.3);
  await poll(s);
  assert.deepEqual(keys, [3500, 5500]);
  assert.equal(headings().length, 2);
  const lines = s.setupLines.get();
  assert.ok(
    lines.includes(
      "ALT 7000 stays, not set to 6500: you changed it after the set-up",
    ),
    lines.join("\n"),
  );
  assert.ok(
    lines.some(
      (l) =>
        l.startsWith("Heading bug ") && l.endsWith(", changed in SkyDemon"),
    ),
  );
  assert.match(
    s.setupStatus.get(),
    /^Cockpit set again 01:00Z \(changed in SkyDemon\): HDG /,
  );

  const m = all.length;
  // Once flown: nothing set again.
  s.seen.flew = true;
  box.route = savedAgainRoute(4, 2500, 50);
  await poll(s);
  assert.equal(all.length, m);
});

test("savedAgain: the same file's same route from the same start, saved anew", () => {
  const { savedAgain } = app();
  const at = (lat) =>
    LEVEL_ROUTE.points.map((p, i) =>
      i === 0 ? Object.assign({}, p, { lat }) : p,
    );
  const saved = (own) =>
    Object.assign(
      {},
      LEVEL_ROUTE,
      { savedAt: LEVEL_ROUTE.savedAt + 60000 },
      own,
    );
  assert.equal(savedAgain(saved({ id: "x" }), LEVEL_ROUTE), true);
  assert.equal(savedAgain(saved({ points: at(50.0005) }), LEVEL_ROUTE), true);
  assert.equal(savedAgain(saved({ points: at(50.002) }), LEVEL_ROUTE), false);
  assert.equal(savedAgain(saved({ routeNumber: 2 }), LEVEL_ROUTE), false);
  assert.equal(savedAgain(saved({ name: "Cc - Dd" }), LEVEL_ROUTE), false);
  assert.equal(savedAgain(LEVEL_ROUTE, LEVEL_ROUTE), false);
  assert.equal(savedAgain(saved({}), null), false);
});

test("Sender: a route saved again within the set-up's read again is set again, which that read leaves alone", async () => {
  const box = { route: LEVEL_ROUTE, caught: {} };
  box.timers = [15000, 1000, 2000];
  const { s, keys, logged } = autopilotSender(box);
  await poll(s);
  assert.deepEqual(keys, [3500]);
  const first = box.caught[10000];
  delete box.caught[10000];
  box.route = savedAgainRoute(1, 5500, 50);
  await poll(s);
  assert.deepEqual(keys, [3500, 5500]);
  // The set-up's read again, 10 s after it: ALT is the set again's.
  first();
  await settle();
  assert.deepEqual(keys, [3500, 5500]);
  assert.doesNotMatch(logged.log.join("\n"), /went back/);
  // The set again's own read again: unchanged, nothing more said.
  box.caught[10000]();
  await settle();
  assert.equal(
    s.setupStatus.get(),
    "Cockpit set again 01:00Z (changed in SkyDemon): ALT 5500",
  );
});

test("Sender: a route saved again within the read again sets its level where the old one wasn't taken, never the old", async () => {
  // The autopilot ignores its first two sets, as it boots, the set-up's
  // and the one sent again: ALT not taken.
  const box = { route: LEVEL_ROUTE, caught: {} };
  box.timers = [15000, 1000, 2000, 500];
  const { s, keys, values } = autopilotSender(box);
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 2000;
  firstSet(values, "K:AP_ALT_VAR_SET_ENGLISH", () => {}, 2);
  await poll(s);
  assert.equal(
    s.setupStatus.get(),
    "Cockpit set 01:00Z: HDG 090; not taken: ALT",
  );
  const first = box.caught[10000];
  delete box.caught[10000];
  // Saved again at 5500 ft before the set-up's read again: set, and
  // that read leaves it alone.
  box.route = savedAgainRoute(1, 5500, 50);
  await poll(s);
  assert.deepEqual(keys, [3500, 3500, 5500]);
  assert.equal(
    s.setupStatus.get(),
    "Cockpit set again 01:00Z (changed in SkyDemon): ALT 5500",
  );
  first();
  await settle();
  assert.deepEqual(keys, [3500, 3500, 5500]);
  assert.equal(values["AUTOPILOT ALTITUDE LOCK VAR:1"], 5500);
  assert.doesNotMatch(s.setup.state, /didn't take it at first/);

  // Moved by the aircraft itself before the read again, e.g. as it
  // boots, then saved again: it stays, said neutrally, not as the
  // pilot's, and the read again leaves it to the set again.
  const moved = { route: LEVEL_ROUTE, caught: {} };
  moved.timers = [15000, 1000, 2000, 500];
  const m = autopilotSender(moved);
  m.values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 2000;
  firstSet(m.values, "K:AP_ALT_VAR_SET_ENGLISH", () => {}, 2);
  await poll(m.s);
  const movedFirst = moved.caught[10000];
  delete moved.caught[10000];
  m.values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 4000;
  moved.route = savedAgainRoute(1, 5500, 50);
  await poll(m.s);
  assert.deepEqual(m.keys, [3500, 3500]);
  const movedLines = m.s.setupLines.get();
  assert.ok(
    movedLines.includes(
      "ALT 4000 stays, not set to 5500: changed after the set-up",
    ),
    movedLines.join("\n"),
  );
  assert.doesNotMatch(movedLines.join("\n"), /you changed it/);
  movedFirst();
  await settle();
  assert.deepEqual(m.keys, [3500, 3500]);

  // Never taken, saved again after the read again: the new level is
  // set, as one the aircraft still holds as it was read; not where the
  // pilot changed it since. Each sent twice, the second as the first
  // didn't move it.
  for (const pilot of [false, true]) {
    const late = { route: LEVEL_ROUTE, caught: {} };
    late.timers = [15000, 1000, 2000, 500];
    const t = autopilotSender(late, true);
    await poll(t.s);
    late.caught[10000]();
    await settle();
    late.caught[10000]();
    await settle();
    assert.deepEqual(t.keys, Array(4).fill(3500));
    assert.match(t.s.setupStatus.get(), /; not taken: ALT$/);
    if (pilot) {
      t.values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 7000;
    }
    late.route = savedAgainRoute(1, 5500, 50);
    await poll(t.s);
    if (pilot) {
      assert.deepEqual(t.keys, Array(4).fill(3500));
      assert.ok(
        t.s.setupLines
          .get()
          .includes(
            "ALT 7000 stays, not set to 5500: changed after the set-up",
          ),
      );
    } else {
      assert.deepEqual(t.keys, Array(4).fill(3500).concat(5500, 5500));
      assert.equal(
        t.s.setupStatus.get(),
        "Cockpit set again 01:00Z (changed in SkyDemon): not taken: ALT",
      );
    }
  }
});

test("Sender: a route saved again sets its level over one changed meanwhile, never the old, and over what the re-check left", async () => {
  // ALT read back at a third value, the aircraft's after it was taken:
  // changed meanwhile. Saved again before the re-check: the new level
  // is set, the old one never.
  const box = { route: LEVEL_ROUTE, caught: {} };
  box.timers = [15000, 1000];
  const { s, keys, values } = autopilotSender(box);
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 2000;
  await poll(s);
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 6000;
  box.caught[2000]();
  await settle();
  assert.ok(
    s.setupLines
      .get()
      .includes("Autopilot altitude 3,500 ft: changed to 6,000 ft meanwhile"),
  );
  const first = box.caught[10000];
  delete box.caught[10000];
  box.route = savedAgainRoute(1, 5500, 50);
  await poll(s);
  box.caught[2000]();
  await settle();
  assert.deepEqual(keys, [3500, 5500]);
  first();
  await settle();
  assert.deepEqual(keys, [3500, 5500]);
  assert.equal(values["AUTOPILOT ALTITUDE LOCK VAR:1"], 5500);

  // Put back while taxiing, not set again: a save after it, stopped,
  // sets the new level, as the aircraft still holds what it put back.
  const taxi = { route: LEVEL_ROUTE, caught: {} };
  taxi.timers = [15000, 1000, 2000];
  const t = autopilotSender(taxi);
  await poll(t.s);
  t.values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 2000;
  t.values["GROUND VELOCITY"] = 8;
  taxi.caught[10000]();
  await settle();
  assert.match(t.s.setupStatus.get(), /; not taken: ALT$/);
  t.values["GROUND VELOCITY"] = 0;
  taxi.route = savedAgainRoute(1, 5500, 50);
  await poll(t.s);
  assert.deepEqual(t.keys, [3500, 5500]);
  assert.doesNotMatch(t.s.setupLines.get().join("\n"), /you changed it/);
});

test("Sender: cockpit set-up, the autopilot's altitude: not taken at first, set again by the KAS 297B's knob", async () => {
  // Its circuit off at the set-up, on by the recheck: the knob sets it.
  const box = {
    route: IFR_ROUTE,
    timers: [15000, 1000, 2000, 500, 50],
    caught: {},
  };
  const { s, values } = autopilotSender(box, true);
  kasKnob(values);
  values.TITLE = KAS_TITLE;
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 3500;
  await poll(s);
  assert.equal(
    s.setupStatus.get(),
    "Cockpit set 01:00Z: HDG 090; not taken: ALT",
  );
  values["CIRCUIT ON:61"] = 1;
  box.caught[10000]();
  await settle();
  assert.equal(values["AUTOPILOT ALTITUDE LOCK VAR:1"], 8000);
  box.caught[10000]();
  await settle();
  assert.equal(s.setupStatus.get(), "Cockpit set 01:00Z: ALT FL80, HDG 090");
  assert.equal(
    s.setupLines.get()[0],
    "Autopilot altitude FL80: the route's filed level (set again after the aircraft didn't take it at first) (KAS 297B, by its knob)",
  );
});

test("Sender: cockpit set-up, the autopilot's altitude: not taken at first, left between by the KAS 297B's knob when set again", async () => {
  // Its circuit on by the re-check, the hundreds not taken: 8500, said
  // so. Saved again at FL90 after it: set, as the aircraft still holds
  // what the knob left.
  const box = {
    route: IFR_ROUTE,
    timers: [15000, 1000, 2000, 500, 50],
    caught: {},
  };
  const { s, keys, values } = autopilotSender(box, true);
  const events = kasKnob(values);
  values.TITLE = KAS_TITLE;
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 3500;
  await poll(s);
  values["CIRCUIT ON:61"] = 1;
  Object.defineProperty(values, "H:kas297b_100_DEC", {
    configurable: true,
    set: () => {
      events.push("H:kas297b_100_DEC");
    },
  });
  box.caught[10000]();
  await settle();
  box.caught[10000]();
  await settle();
  assert.equal(values["AUTOPILOT ALTITUDE LOCK VAR:1"], 8500);
  assert.equal(
    s.setupStatus.get(),
    "Cockpit set 01:00Z: HDG 090; not taken: ALT",
  );
  assert.equal(
    s.setupLines.get()[0],
    "ALT not taken at first; set again, the KAS 297B's knob left it at 8500: not taken",
  );
  // Its hundreds taken again.
  kasKnob(values);
  box.route = Object.assign({}, IFR_ROUTE, {
    id: "f90",
    levelFt: 9000,
    savedAt: IFR_ROUTE.savedAt + 60000,
  });
  await poll(s);
  // Sent twice at the set-up, as the first didn't move it, once by the
  // re-check, before its knob.
  assert.deepEqual(keys, [8000, 8000, 8000, 9000]);
  assert.equal(values["AUTOPILOT ALTITUDE LOCK VAR:1"], 9000);
  assert.doesNotMatch(s.setupLines.get().join("\n"), /you changed it/);
});

test("Sender: a set again's read again says what didn't stay, as a set again", async () => {
  const box = { route: LEVEL_ROUTE, caught: {} };
  box.timers = [15000, 1000, 2000];
  const { s, keys, values } = autopilotSender(box);
  await poll(s);
  delete box.caught[10000];
  box.route = savedAgainRoute(1, 5500, 50);
  await poll(s);
  assert.deepEqual(keys, [3500, 5500]);
  // The aircraft puts back what it held, also when set again.
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 3500;
  box.caught[10000]();
  await settle();
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 3500;
  box.caught[10000]();
  await settle();
  assert.deepEqual(keys, [3500, 5500, 5500]);
  assert.equal(
    s.setupStatus.get(),
    "Cockpit set again 01:00Z (changed in SkyDemon): not taken: ALT",
  );
  assert.equal(
    s.setup.state.split("\n")[0],
    "Cockpit set again; not taken: ALT",
  );
});

test("Sender: a route saved again during a set again is set again after it, by what that set", async () => {
  const box = { route: LEVEL_ROUTE, caught: {} };
  box.timers = [15000, 1000];
  const { s, keys } = autopilotSender(box);
  await poll(s);
  box.caught[2000]();
  await settle();
  assert.deepEqual(keys, [3500]);
  // Saved again, and once more while that set again reads back.
  box.route = savedAgainRoute(1, 5500, 50);
  await poll(s);
  assert.deepEqual(keys, [3500, 5500]);
  box.route = savedAgainRoute(2, 6500, 50);
  await poll(s);
  assert.deepEqual(keys, [3500, 5500]);
  box.caught[2000]();
  await settle();
  assert.deepEqual(keys, [3500, 5500, 6500]);
  box.caught[2000]();
  await settle();
  const lines = s.setupLines.get();
  assert.ok(!lines.some((l) => / stays, /.test(l)), lines.join("\n"));
  assert.equal(
    s.setupStatus.get(),
    "Cockpit set again 01:00Z (changed in SkyDemon): ALT 6500",
  );
});

test("Sender: a route saved again while taxiing or with the set-up off is set again once both end, before the aircraft has flown", async () => {
  const box = { route: LEVEL_ROUTE };
  const { s, keys, values } = autopilotSender(box);
  await poll(s);
  const saved = savedAgainRoute(1, 5500, 50);
  box.route = Object.assign({}, saved, { cockpitSetup: false });
  await poll(s);
  await poll(s);
  assert.deepEqual(keys, [3500]);
  // On again: at the next poll after the answer that says so.
  box.route = saved;
  await poll(s);
  await poll(s);
  assert.deepEqual(keys, [3500, 5500]);
  // Taxiing slowly, then stopped.
  values["GROUND VELOCITY"] = 10;
  box.route = savedAgainRoute(2, 6500, 50);
  await poll(s);
  assert.deepEqual(keys, [3500, 5500]);
  values["GROUND VELOCITY"] = 0;
  await poll(s);
  assert.deepEqual(keys, [3500, 5500, 6500]);
  // Flown meanwhile: given up.
  values["GROUND VELOCITY"] = 10;
  box.route = savedAgainRoute(3, 7500, 50);
  await poll(s);
  s.seen.flew = true;
  values["GROUND VELOCITY"] = 0;
  await poll(s);
  assert.deepEqual(keys, [3500, 5500, 6500]);
});

test("Sender: a route saved again at its start sets the autopilot's altitude again by the KAS 297B's knob", async () => {
  const box = { route: IFR_ROUTE, timers: [15000, 1000, 2000, 500, 50] };
  const { s, keys, values } = autopilotSender(box, true);
  const events = kasKnob(values);
  values.TITLE = KAS_TITLE;
  values["CIRCUIT ON:61"] = 1;
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 3500;
  await poll(s);
  assert.equal(values["AUTOPILOT ALTITUDE LOCK VAR:1"], 8000);
  events.length = 0;
  // FL80 to FL60, as the level changed in SkyDemon.
  box.route = Object.assign({}, IFR_ROUTE, {
    id: "r6",
    savedAt: IFR_ROUTE.savedAt + 60000,
    levelFt: 6000,
  });
  await poll(s);
  assert.deepEqual(keys, [8000, 6000]);
  assert.deepEqual(events, Array(2).fill("H:kas297b_1000_DEC"));
  assert.equal(values["AUTOPILOT ALTITUDE LOCK VAR:1"], 6000);
  assert.equal(
    s.setupLines.get()[0],
    "Autopilot altitude FL60: the route's filed level, changed in SkyDemon (KAS 297B, by its knob)",
  );
  assert.equal(
    s.setupStatus.get(),
    "Cockpit set again 01:00Z (changed in SkyDemon): ALT FL60",
  );
});

test("Sender: what was said of the cockpit set-up goes with the flight", async () => {
  const box = { route: LEVEL_ROUTE };
  const { s, values } = autopilotSender(box);
  await poll(s);
  assert.equal(s.setupStatus.get(), AP_SET);
  values["AUTOPILOT AVAILABLE"] = 0;
  box.state = 1;
  await poll(s);
  box.state = 3;
  await poll(s);
  assert.equal(box.sent.length, 2);
  assert.equal(s.setupStatus.get(), "Cockpit set-up 01:00Z: nothing set");
  // With why, on the page.
  assert.ok(s.setupLines.get().includes("Heading bug not set: no autopilot"));
});

test("Sender: what was said of the cockpit set-up goes as the flight is left, or with its route", async () => {
  const box = { route: LEVEL_ROUTE };
  const { s } = autopilotSender(box);
  await poll(s);
  assert.equal(s.setupStatus.get(), AP_SET);
  box.state = 1;
  await poll(s);
  assert.equal(s.setupStatus.get(), "");

  // A read back that comes once a newer route is shown says nothing.
  const held = { route: LEVEL_ROUTE, caught: {} };
  const t = autopilotSender(held);
  await poll(t.s);
  held.route = Object.assign({}, LEVEL_ROUTE, { id: "r2" });
  held.sendHangs = true;
  await poll(t.s);
  held.caught[2000]();
  await settle();
  assert.deepEqual(t.keys, [3500]);
  assert.equal(t.s.setupStatus.get(), "");
  assert.match(
    t.logged.log.join("\n"),
    /Autopilot altitude 3,500 ft: the route's first leg/,
  );
});

test("Sender: cockpit set-up, the autopilot's altitude: set whatever the aircraft held since the flight's first poll", async () => {
  const box = { route: null };
  const { s, keys, values, logged } = autopilotSender(box);
  await poll(s);
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 2500;
  box.route = LEVEL_ROUTE;
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.deepEqual(keys, [3500]);
  assert.equal(s.setupStatus.get(), AP_SET);
  assert.doesNotMatch(logged.log.join("\n"), /yours kept/);
});

/**
 * autopilotSender's of box, cold and dark, its read back at once, the
 * timer of the avionics' power lasting kept in box.caught[5000].
 */
function coldSender(box) {
  Object.assign(box, { caught: {}, timers: [15000, 1000, 2000] });
  const t = autopilotSender(box);
  t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
  return t;
}

// What the state of the app's own cockpit set-up says of LEVEL_ROUTE,
// sent by itself at its start, see CockpitSetup.armedLine.
const ARMED = "\nFor Aa - Bb: sent by itself at its start";

// What it does, cold and dark: it waits for the avionics' power, which
// the power signals tell.
const COLD_WAITS =
  "Cockpit set-up waits for the avionics' power" +
  ARMED +
  "\nPower: avionics bus 0 V, avionics circuit off, main bus 0 V," +
  " avionics master off, general panel off";

/** Fires the timer of the avionics' power lasting, if any, see coldSender. */
function stable(box) {
  const fire = box.caught[5000];
  delete box.caught[5000];
  if (fire) {
    fire();
  }
}

test("Sender: cockpit set-up, cold and dark, once the avionics' power lasted", async () => {
  const box = { route: LEVEL_ROUTE };
  const { s, keys, values } = coldSender(box);
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.deepEqual(keys, []);
  await poll(s);
  assert.deepEqual(keys, []);
  // Set once the power lasted, as the avionics boot.
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await poll(s);
  assert.deepEqual(keys, []);
  stable(box);
  await poll(s);
  assert.deepEqual(keys, [3500]);
  assert.equal(s.setupStatus.get(), AP_SET);

  // Not for a route no longer the newest by then, whose send hangs.
  const old = { route: LEVEL_ROUTE };
  const t = coldSender(old);
  await poll(t.s);
  old.route = Object.assign({}, LEVEL_ROUTE, { id: "r2" });
  old.sendHangs = true;
  await poll(t.s);
  t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await poll(t.s);
  stable(old);
  await poll(t.s);
  assert.deepEqual(t.keys, []);

  // Nor once a route plugin loads the routes.
  const g = { route: LEVEL_ROUTE };
  const u = coldSender(g);
  await poll(u.s);
  g.g1000 = true;
  await poll(u.s);
  u.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await poll(u.s);
  stable(g);
  await poll(u.s);
  assert.deepEqual(u.keys, []);
});

test("Sender: cockpit set-up waiting for the avionics' power stays through an answer that can't be read", async () => {
  const box = { route: LEVEL_ROUTE };
  const { s, keys, values, logged } = coldSender(box);
  await poll(s);
  await poll(s);
  assert.ok(s.setup.waiting);
  box.fetch = UNREADABLE;
  await poll(s);
  assert.equal(s.status.get(), "SkyDemonConnect's route can't be read");
  assert.equal(s.canSend.get(), false);
  await poll(s);
  delete box.fetch;
  await poll(s);
  assert.ok(s.setup.waiting);
  assert.doesNotMatch(logged.log.join("\n"), /answered without a route/);
  // Set up once the power lasted, as without the answer between.
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await poll(s);
  stable(box);
  await poll(s);
  assert.deepEqual(keys, [3500]);
});

// An answer of SkyDemonConnect's that can't be read, see poll.
const UNREADABLE = () =>
  Promise.resolve({
    ok: true,
    status: 200,
    headers: { get: () => null },
    text: () => Promise.resolve("not a route"),
  });

test("Sender: cockpit set-up waiting for the avionics' power goes as SkyDemonConnect stops answering after an answer that can't be read", async () => {
  const box = { route: LEVEL_ROUTE };
  const { s, logged } = coldSender(box);
  await poll(s);
  await poll(s);
  assert.ok(s.setup.waiting);
  box.fetch = UNREADABLE;
  await poll(s);
  assert.ok(s.setup.waiting);
  box.fetch = () => Promise.reject(new TypeError("Failed to fetch"));
  for (let i = 0; i < 3; i++) {
    await poll(s);
  }
  assert.match(s.status.get(), /^SkyDemonConnect isn't answering/);
  // Forgotten by the next poll, as the set-up's tick runs before it asks.
  await poll(s);
  assert.equal(s.setup.waiting, null);
  assert.match(logged.log.join("\n"), /SkyDemonConnect isn't answering/);
});

test("Sender: a send that ends while the answer can't be read says it was handed over", async () => {
  let release;
  const box = {
    route: ROUTE,
    sendHeld: new Promise((resolve) => {
      release = resolve;
    }),
  };
  const { s, values } = routeSender(box);
  values["SIM ON GROUND"] = 0;
  await poll(s);
  s.sendNewest();
  await settle();
  box.fetch = UNREADABLE;
  await poll(s);
  assert.equal(s.status.get(), "SkyDemonConnect's route can't be read");
  assert.equal(s.canSend.get(), false);
  release();
  await settle();
  assert.equal(box.sent.length, 1);
  delete box.fetch;
  await poll(s);
  assert.match(s.status.get(), /^Handed to the avionics at \d\d:\d\dZ$/);
  assert.equal(s.sent.get(), true);
  assert.equal(s.canSend.get(), true);
  assert.equal(s.sendNeeded(), false);
});

test("Sender: a send by itself waits through an answer that can't be read, the pilot's goes", async () => {
  let found;
  const box = {
    route: ROUTE,
    held: new Promise((resolve) => {
      found = resolve;
    }),
  };
  const { s, logged } = routeSender(box);
  await poll(s);
  assert.equal(s.status.get(), "Sending to the avionics…");
  box.fetch = UNREADABLE;
  await poll(s);
  delete box.held;
  found();
  await settle();
  // Neither the send by itself nor the resend its lookup done calls.
  assert.deepEqual(box.sent, []);
  assert.equal(s.resendId, "r");
  s.resend(ROUTE);
  await settle();
  assert.deepEqual(box.sent, []);
  assert.doesNotMatch(logged.log.join("\n"), /looked up again/);
  // Sent once an answer can be read.
  delete box.fetch;
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.match(s.status.get(), /^Handed to the avionics at \d\d:\d\dZ$/);
  // The pilot's goes all the same.
  box.fetch = UNREADABLE;
  await poll(s);
  assert.equal(s.stillGoes(ROUTE, false, s.flight), true);
  assert.equal(s.stillGoes(ROUTE, true, s.flight), false);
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

test("Sender: a route waiting for its start doesn't wait past the flight", async () => {
  const box = { route: ROUTE };
  const { s, values } = routeSender(box);
  values["SIM ON GROUND"] = 0;
  await poll(s);
  assert.deepEqual(plain(s.waiting), { first: true, start: true });
  s.leaveFlight();
  assert.equal(s.waiting, null);
});

test("Sender: cockpit set-up, the autopilot's altitude: isn't set by Send once the aircraft has flown", async () => {
  // The send by itself at the start fails; a circuit, and back there.
  const box = { route: LEVEL_ROUTE, sendFails: true };
  const { s, keys, values } = autopilotSender(box);
  await poll(s);
  assert.deepEqual(box.sent, []);
  box.sendFails = false;
  Object.assign(values, { "SIM ON GROUND": 0, "GROUND VELOCITY": 90 });
  await poll(s);
  values["PLANE LATITUDE"] = 50.1;
  await poll(s);
  Object.assign(values, {
    "SIM ON GROUND": 1,
    "GROUND VELOCITY": 0,
    "PLANE LATITUDE": 50,
  });
  await poll(s);
  s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 1);
  assert.deepEqual(keys, []);
  // Nor by a route saved there, sent by itself.
  box.route = Object.assign({}, LEVEL_ROUTE, { id: "r2" });
  await poll(s);
  assert.equal(box.sent.length, 2);
  assert.deepEqual(keys, []);
});

test("Sender: cockpit set-up, the autopilot's altitude: is the route's without a level of the first leg", async () => {
  const box = {
    route: Object.assign({}, ROUTE, { vfr: true, levelFt: 4500 }),
  };
  const { s, keys } = autopilotSender(box);
  await poll(s);
  assert.deepEqual(keys, [4500]);
  assert.equal(s.setupStatus.get(), "Cockpit set 01:00Z: ALT 4500, HDG 090");
  // Without either: nothing.
  const none = { route: Object.assign({}, ROUTE, { vfr: true }) };
  const t = autopilotSender(none);
  await poll(t.s);
  assert.equal(none.sent.length, 1);
  assert.deepEqual(t.keys, []);
  assert.equal(t.s.setupStatus.get(), "Cockpit set 01:00Z: HDG 090");
});

test("Sender: cockpit set-up, the autopilot's altitude: isn't set by Send away from the start, nor in the air", async () => {
  for (const where of [{ "SIM ON GROUND": 0 }, { "PLANE LONGITUDE": 6 }]) {
    const box = { route: LEVEL_ROUTE };
    const { s, keys, values } = autopilotSender(box);
    Object.assign(values, where);
    await poll(s);
    assert.equal(s.status.get(), OFFERED);
    s.sendNewest();
    await settle();
    assert.equal(box.sent.length, 1);
    assert.deepEqual(keys, []);
    assert.equal(s.setupStatus.get(), "");
  }
});

test("Sender: cockpit set-up, the autopilot's altitude: isn't set once the aircraft left the start during the send", async () => {
  let release;
  const box = {
    route: LEVEL_ROUTE,
    sendHeld: new Promise((resolve) => {
      release = resolve;
    }),
  };
  const { s, keys, values } = autopilotSender(box);
  await poll(s);
  // Made the pilot's, so that it goes all the same, and taxied away.
  s.sendNewest();
  values["GROUND VELOCITY"] = 40;
  release();
  await settle();
  assert.equal(box.sent.length, 1);
  assert.deepEqual(keys, []);
});

test("Sender: cockpit set-up, the autopilot's altitude: isn't set with an altitude hold engaged, nor without an autopilot", async () => {
  const box = { route: LEVEL_ROUTE };
  const { s, keys, values, logged } = autopilotSender(box);
  values["AUTOPILOT ALTITUDE LOCK"] = 1;
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.deepEqual(keys, []);
  assert.equal(s.setupStatus.get(), "Cockpit set 01:00Z: HDG 090");
  assert.match(logged.log.join("\n"), /altitude hold on/);

  const none = { route: LEVEL_ROUTE };
  const t = autopilotSender(none);
  t.values["AUTOPILOT AVAILABLE"] = 0;
  await poll(t.s);
  assert.equal(none.sent.length, 1);
  assert.deepEqual(t.keys, []);
});

test("Sender: cockpit set-up, the autopilot's altitude: not taken is said once a flight", async () => {
  const box = { route: LEVEL_ROUTE };
  const { s, keys, logged } = autopilotSender(box, true);
  await poll(s);
  // Sent once more, as the first didn't move it: no more.
  assert.deepEqual(keys, [3500, 3500]);
  assert.equal(
    s.setupStatus.get(),
    "Cockpit set 01:00Z: HDG 090; not taken: ALT",
  );
  assert.equal(s.setupWarn, true);
  assert.ok(
    logged.error.includes(
      "[SkyDemonConnect] cockpit set-up: ALT 0 unchanged by K:AP_ALT_VAR_SET_ENGLISH: 2 x, ALT now 0: stopped, 2 in a row didn't move it",
    ),
    logged.error.join("\n"),
  );
  assert.ok(
    s.setupLines
      .get()
      .includes("Autopilot altitude 3,500 ft not taken by this aircraft"),
  );
  assert.match(logged.error.join("\n"), /3,500 ft not taken by this aircraft/);
  box.route = Object.assign({}, LEVEL_ROUTE, { id: "r2" });
  await poll(s);
  assert.equal(box.sent.length, 2);
  assert.deepEqual(keys, [3500, 3500]);
});

test("Sender: cockpit set-up, the autopilot's altitude: is the route plugin's to set where it loads the routes", async () => {
  // It loads the routes: the app sends nothing, and sets nothing.
  const box = { route: LEVEL_ROUTE, g1000: true };
  const { s, keys } = autopilotSender(box);
  await poll(s);
  assert.deepEqual(box.sent, []);
  assert.deepEqual(keys, []);

  // It takes over while a send by itself, made the pilot's, still
  // goes: that send sets nothing either.
  let release;
  const held = {
    route: LEVEL_ROUTE,
    sendHeld: new Promise((resolve) => {
      release = resolve;
    }),
  };
  const t = autopilotSender(held);
  await poll(t.s);
  t.s.sendNewest();
  held.g1000 = true;
  await poll(t.s);
  release();
  await settle();
  assert.equal(held.sent.length, 1);
  assert.deepEqual(t.keys, []);
  assert.equal(t.s.setupStatus.get(), "");
});

// An IFR route filed at FL80, as a SimBrief import writes it: its legs
// at the route's level, Level="MSL", which SkyDemonConnect serves as the
// route's, and its first leg climbing by its end, at 4000 ft of its own.
const IFR_ROUTE = Object.assign({}, ROUTE, {
  vfr: false,
  levelFt: 8000,
  flightLevel: true,
  points: ROUTE.points.map((p, i) =>
    i === 0
      ? p
      : Object.assign({}, p, {
          levelFt: i === 1 ? 4000 : 8000,
          flightLevel: i !== 1,
        }),
  ),
});

test("Sender: cockpit set-up, the autopilot's altitude: an IFR route's filed level, also SkyDemon's IFR+VFR", async () => {
  // SkyDemonConnect serves Rules="Mixed" as not VFR, as IFR: the
  // route's level, not its first leg's.
  for (const route of [
    IFR_ROUTE,
    Object.assign({}, IFR_ROUTE, { vfr: undefined }),
  ]) {
    const box = { route };
    const { s, keys, logged } = autopilotSender(box);
    await poll(s);
    assert.equal(box.sent.length, 1);
    assert.deepEqual(keys, [8000]);
    assert.equal(s.setupStatus.get(), "Cockpit set 01:00Z: ALT FL80, HDG 090");
    assert.equal(
      s.setupLines.get()[0],
      "Autopilot altitude FL80: the route's filed level",
    );
    assert.doesNotMatch(logged.log.join("\n"), /altitude not set/);
  }

  // In feet, its legs only at the route's level.
  const feet = Object.assign({}, ROUTE, {
    vfr: false,
    levelFt: 8000,
    points: ROUTE.points.map((p, i) =>
      i === 0 ? p : Object.assign({}, p, { levelFt: 8000 }),
    ),
  });
  const t = autopilotSender({ route: feet });
  await poll(t.s);
  assert.deepEqual(t.keys, [8000]);
  assert.equal(
    t.s.setupLines.get()[0],
    "Autopilot altitude 8,000 ft: the route's filed level",
  );
});

test("Sender: cockpit set-up, the autopilot's altitude: not for an IFR route without a level, nor with an altitude hold", async () => {
  const box = { route: Object.assign({}, ROUTE, { vfr: false }) };
  const { s, keys, logged } = autopilotSender(box);
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.deepEqual(keys, []);
  assert.equal(s.setupStatus.get(), "Cockpit set 01:00Z: HDG 090");
  assert.match(
    logged.log.join("\n"),
    /Autopilot altitude not set: no altitude in the route/,
  );

  const held = autopilotSender({ route: IFR_ROUTE });
  held.values["AUTOPILOT ALTITUDE LOCK"] = 1;
  await poll(held.s);
  assert.deepEqual(held.keys, []);
  assert.match(
    held.logged.log.join("\n"),
    /Autopilot altitude not set: altitude hold on/,
  );
});

/** LEVEL_ROUTE with its first leg at feet. */
function legRoute(feet) {
  return Object.assign({}, LEVEL_ROUTE, {
    points: LEVEL_ROUTE.points.map((p, i) =>
      i === 1 ? Object.assign({}, p, { levelFt: feet }) : p,
    ),
  });
}

/** Lets a set-up of many key events, each read back by a timer, run. */
async function stepped() {
  for (let i = 0; i < 10; i++) {
    await settle();
  }
}

// The step lines the set-up logs of the preselector's key event.
const ALT_STEPS = /cockpit set-up: ALT \d+ (stepped|unchanged) by /;

test("Sender: cockpit set-up, the autopilot's altitude: sent once where the aircraft takes it as a set", async () => {
  const box = { route: legRoute(4500) };
  const { s, keys, values, logged } = autopilotSender(box);
  values["INDICATED ALTITUDE"] = 653;
  await poll(s);
  assert.deepEqual(keys, [4500]);
  assert.equal(values["AUTOPILOT ALTITUDE LOCK VAR:1"], 4500);
  assert.equal(s.setupStatus.get(), "Cockpit set 01:00Z: ALT 4500, HDG 090");
  assert.ok(
    !logged.log.concat(logged.error).some((l) => ALT_STEPS.test(l)),
    logged.log.join("\n"),
  );
});

test("Sender: cockpit set-up, the autopilot's altitude: sent again where the aircraft takes each as a step towards it", async () => {
  // A G1000 NXi just loaded, at 653 ft: its first step from there, to
  // 700, then by 1000 ft while more than 999 ft away, then by 100.
  const box = { route: legRoute(4500) };
  const { s, keys, values, logged } = autopilotSender(box);
  altSteps(values);
  values["INDICATED ALTITUDE"] = 653;
  const seen = [];
  const read = Object.getOwnPropertyDescriptor(
    values,
    "K:AP_ALT_VAR_SET_ENGLISH",
  ).set;
  Object.defineProperty(values, "K:AP_ALT_VAR_SET_ENGLISH", {
    configurable: true,
    set: (v) => {
      read(v);
      seen.push(values["AUTOPILOT ALTITUDE LOCK VAR:1"]);
    },
  });
  box.delays = [];
  await poll(s);
  await stepped();
  assert.deepEqual(keys, Array(12).fill(4500));
  // Read again once after each that moved it, but the last, at want.
  assert.equal(box.delays.filter((ms) => ms === 500).length, 11);
  assert.deepEqual(
    seen,
    [700, 1700, 2700, 3700, 3800, 3900, 4000, 4100, 4200, 4300, 4400, 4500],
  );
  assert.equal(s.setupStatus.get(), "Cockpit set 01:00Z: ALT 4500, HDG 090");
  assert.equal(
    s.setupLines.get()[0],
    "Autopilot altitude 4,500 ft: the route's first leg",
  );
  assert.ok(
    logged.log.includes(
      "[SkyDemonConnect] cockpit set-up: ALT 0 stepped by K:AP_ALT_VAR_SET_ENGLISH: 12 x, ALT now 4500",
    ),
    logged.log.join("\n"),
  );
  assert.doesNotMatch(logged.error.join("\n"), /ALT|Autopilot altitude/);

  // Down from 9000 ft, the G1000 at it already: by 1000 ft.
  const down = { route: legRoute(3000) };
  const d = autopilotSender(down);
  altSteps(d.values, true);
  d.values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 9000;
  await poll(d.s);
  await stepped();
  assert.deepEqual(d.keys, Array(6).fill(3000));
  assert.equal(d.values["AUTOPILOT ALTITUDE LOCK VAR:1"], 3000);
  assert.equal(d.s.setupStatus.get(), "Cockpit set 01:00Z: ALT 3000, HDG 090");
  assert.ok(
    d.logged.log.includes(
      "[SkyDemonConnect] cockpit set-up: ALT 9000 stepped by K:AP_ALT_VAR_SET_ENGLISH: 6 x, ALT now 3000",
    ),
    d.logged.log.join("\n"),
  );
});

test("Sender: cockpit set-up, the autopilot's altitude: stepped on where its first step went away from it", async () => {
  // Up from 1650 ft indicated, as the preselector held 0: 1700 first.
  const box = { route: legRoute(1500) };
  const { s, keys, values, logged } = autopilotSender(box);
  altSteps(values);
  values["INDICATED ALTITUDE"] = 1650;
  await poll(s);
  await stepped();
  assert.deepEqual(keys, Array(3).fill(1500));
  assert.equal(values["AUTOPILOT ALTITUDE LOCK VAR:1"], 1500);
  assert.equal(s.setupStatus.get(), "Cockpit set 01:00Z: ALT 1500, HDG 090");
  assert.ok(
    logged.log.includes(
      "[SkyDemonConnect] cockpit set-up: ALT 0 stepped by K:AP_ALT_VAR_SET_ENGLISH: 3 x, ALT now 1500",
    ),
    logged.log.join("\n"),
  );
});

test("Sender: cockpit set-up, the autopilot's altitude: steps stopped short are not taken, not changed meanwhile", async () => {
  // Steps taken until 2700, the key event dropped from then on: once
  // more, then no more.
  const box = { route: legRoute(4500) };
  const { s, keys, values, logged } = autopilotSender(box);
  altSteps(values);
  values["INDICATED ALTITUDE"] = 653;
  const step = Object.getOwnPropertyDescriptor(
    values,
    "K:AP_ALT_VAR_SET_ENGLISH",
  ).set;
  Object.defineProperty(values, "K:AP_ALT_VAR_SET_ENGLISH", {
    configurable: true,
    set: (v) => {
      if (keys.length < 3) {
        step(v);
      } else {
        keys.push(v);
      }
    },
  });
  await poll(s);
  await stepped();
  assert.deepEqual(keys, Array(5).fill(4500));
  assert.equal(values["AUTOPILOT ALTITUDE LOCK VAR:1"], 2700);
  assert.equal(
    s.setupStatus.get(),
    "Cockpit set 01:00Z: HDG 090; not taken: ALT",
  );
  assert.equal(
    s.setupLines.get()[0],
    "Autopilot altitude 4,500 ft not taken by this aircraft",
  );
  assert.ok(
    logged.error.includes(
      "[SkyDemonConnect] cockpit set-up: ALT 0 stepped by K:AP_ALT_VAR_SET_ENGLISH: 5 x, ALT now 2700: stopped, 2 in a row didn't move it",
    ),
    logged.error.join("\n"),
  );
});

test("Sender: cockpit set-up, the autopilot's altitude: steps stop after the thousands between and 12 more", async () => {
  // Each key event 100 ft up, whatever was sent: 100 at first, 3,400 ft
  // short, so 4 and 12 sent.
  const box = { route: legRoute(3500) };
  const { s, keys, values, logged } = autopilotSender(box);
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 0;
  Object.defineProperty(values, "K:AP_ALT_VAR_SET_ENGLISH", {
    configurable: true,
    set: (v) => {
      keys.push(v);
      values["AUTOPILOT ALTITUDE LOCK VAR:1"] += 100;
    },
  });
  await poll(s);
  await stepped();
  assert.deepEqual(keys, Array(16).fill(3500));
  assert.equal(values["AUTOPILOT ALTITUDE LOCK VAR:1"], 1600);
  assert.match(s.setupStatus.get(), /; not taken: ALT$/);
  assert.ok(
    logged.error.includes(
      "[SkyDemonConnect] cockpit set-up: ALT 0 stepped by K:AP_ALT_VAR_SET_ENGLISH: 16 x, ALT now 1600: stopped, 16 sent",
    ),
    logged.error.join("\n"),
  );

  // Read as none, NaN: not as moved, so sent once more only.
  const none = { route: legRoute(3500) };
  const n = autopilotSender(none);
  Object.defineProperty(n.values, "K:AP_ALT_VAR_SET_ENGLISH", {
    configurable: true,
    set: (v) => {
      n.keys.push(v);
      n.values["AUTOPILOT ALTITUDE LOCK VAR:1"] = NaN;
    },
  });
  await poll(n.s);
  await stepped();
  assert.deepEqual(n.keys, [3500, 3500]);
});

test("Sender: cockpit set-up, the autopilot's altitude: steps stop once the flight is left", async () => {
  const box = { route: legRoute(4500) };
  const { s, keys, values, logged } = autopilotSender(box);
  altSteps(values);
  values["INDICATED ALTITUDE"] = 653;
  const step = Object.getOwnPropertyDescriptor(
    values,
    "K:AP_ALT_VAR_SET_ENGLISH",
  ).set;
  // The flight left at the third.
  Object.defineProperty(values, "K:AP_ALT_VAR_SET_ENGLISH", {
    configurable: true,
    set: (v) => {
      step(v);
      if (keys.length === 3) {
        box.state = 1;
      }
    },
  });
  box.delays = [];
  await poll(s);
  await stepped();
  assert.deepEqual(keys, Array(3).fill(4500));
  // Not short, not an error: as a tap's set-up taking over.
  assert.ok(
    logged.log.includes(
      "[SkyDemonConnect] cockpit set-up: ALT 0 stepped by K:AP_ALT_VAR_SET_ENGLISH: 3 x, ALT now 2700: stopped, the set-up ended",
    ),
    logged.log.join("\n"),
  );
  assert.ok(!logged.error.some((l) => ALT_STEPS.test(l)));
  // Read after the first two, not after the third, the flight left.
  assert.equal(box.delays.filter((ms) => ms === 500).length, 2);
});

test("Sender: cockpit set-up, the autopilot's altitude: steps on past a key event dropped now and then", async () => {
  // The third and the sixth dropped, as within a step's lock.
  const box = { route: legRoute(4500) };
  const { s, keys, values, logged } = autopilotSender(box);
  altSteps(values);
  values["INDICATED ALTITUDE"] = 653;
  const step = Object.getOwnPropertyDescriptor(
    values,
    "K:AP_ALT_VAR_SET_ENGLISH",
  ).set;
  Object.defineProperty(values, "K:AP_ALT_VAR_SET_ENGLISH", {
    configurable: true,
    set: (v) => {
      if ([2, 5].includes(keys.length)) {
        keys.push(v);
      } else {
        step(v);
      }
    },
  });
  await poll(s);
  await stepped();
  assert.deepEqual(keys, Array(14).fill(4500));
  assert.equal(s.setupStatus.get(), "Cockpit set 01:00Z: ALT 4500, HDG 090");
  assert.ok(
    logged.log.includes(
      "[SkyDemonConnect] cockpit set-up: ALT 0 stepped by K:AP_ALT_VAR_SET_ENGLISH: 14 x, ALT now 4500",
    ),
    logged.log.join("\n"),
  );
});

test("Sender: cockpit set-up, the autopilot's altitude: steps stop at a key event refused or without an answer", async () => {
  // Refused: not sent again.
  const box = { route: legRoute(4500), refused: ["K:AP_ALT_VAR_SET_ENGLISH"] };
  const { s, logged } = autopilotSender(box);
  await poll(s);
  await stepped();
  assert.equal(
    logged.error.filter((l) =>
      l.startsWith("[SkyDemonConnect] K:AP_ALT_VAR_SET_ENGLISH: "),
    ).length,
    1,
  );
  assert.match(s.setupStatus.get(), /; not taken: ALT$/);

  // Without an answer, after its step: no more, short.
  const late = {
    route: legRoute(4500),
    late: ["K:AP_ALT_VAR_SET_ENGLISH"],
    timers: [15000, 1000, 2000, 500, 10000],
  };
  const t = autopilotSender(late);
  altSteps(t.values);
  t.values["INDICATED ALTITUDE"] = 653;
  await poll(t.s);
  await stepped();
  assert.ok(
    t.logged.error.includes(
      "[SkyDemonConnect] cockpit set-up: ALT 0 stepped by K:AP_ALT_VAR_SET_ENGLISH: 1 x, ALT now 700: stopped, one got no answer",
    ),
    t.logged.error.join("\n"),
  );
});

test("Sender: cockpit set-up, the autopilot's altitude: one read as none before it is moved from by the first step", async () => {
  // Black Square's Bonanza, its selector read as none, NaN, the key
  // event taken as steps: no knob, as the key event moved it.
  const box = { route: legRoute(4500) };
  const { s, keys, values } = autopilotSender(box);
  altSteps(values);
  const events = kasKnob(values);
  values.TITLE = KAS_TITLE;
  values["CIRCUIT ON:61"] = 1;
  values["INDICATED ALTITUDE"] = 653;
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = NaN;
  await poll(s);
  await stepped();
  assert.deepEqual(keys, Array(12).fill(4500));
  assert.deepEqual(events, []);
  assert.equal(values["AUTOPILOT ALTITUDE LOCK VAR:1"], 4500);
});

test("Sender: cockpit set-up, the autopilot's altitude: no KAS 297B knob once the flight is left at a key event that didn't move it", async () => {
  const box = { route: IFR_ROUTE, timers: [15000, 1000, 2000, 500, 50] };
  const { s, keys, values, logged } = autopilotSender(box);
  const events = kasKnob(values);
  values.TITLE = KAS_TITLE;
  values["CIRCUIT ON:61"] = 1;
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 3500;
  Object.defineProperty(values, "K:AP_ALT_VAR_SET_ENGLISH", {
    configurable: true,
    set: (v) => {
      keys.push(v);
      box.state = 1;
    },
  });
  await poll(s);
  for (let i = 0; i < 4; i++) {
    await settle();
  }
  assert.deepEqual(keys, [8000]);
  assert.deepEqual(events, []);
  assert.ok(
    !logged.log.concat(logged.error).some((l) => /KAS 297B: /.test(l)),
    logged.error.join("\n"),
  );
});

test("Sender: cockpit set-up, the autopilot's altitude: by the KAS 297B's knob where a later key event didn't move it", async () => {
  // Its first key event moved the selector, from 3500 to 4500, the next
  // didn't: the knob from there.
  const box = { route: IFR_ROUTE, timers: [15000, 1000, 2000, 500, 50] };
  const { s, keys, values, logged } = autopilotSender(box);
  const events = kasKnob(values);
  values.TITLE = KAS_TITLE;
  values["CIRCUIT ON:61"] = 1;
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 3500;
  Object.defineProperty(values, "K:AP_ALT_VAR_SET_ENGLISH", {
    configurable: true,
    set: (v) => {
      keys.push(v);
      if (keys.length === 1) {
        values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 4500;
      }
    },
  });
  await poll(s);
  for (let i = 0; i < 4; i++) {
    await settle();
  }
  assert.deepEqual(keys, [8000, 8000]);
  assert.deepEqual(
    events,
    Array(4)
      .fill("H:kas297b_1000_INC")
      .concat(Array(5).fill("H:kas297b_100_DEC")),
  );
  assert.equal(values["AUTOPILOT ALTITUDE LOCK VAR:1"], 8000);
  assert.equal(
    s.setupLines.get()[0],
    "Autopilot altitude FL80: the route's filed level (KAS 297B, by its knob)",
  );
  assert.ok(
    logged.log.includes(
      "[SkyDemonConnect] cockpit set-up: ALT 3500 stepped by K:AP_ALT_VAR_SET_ENGLISH: 2 x, ALT now 4500",
    ),
    logged.log.join("\n"),
  );
});

test("Sender: cockpit set-up, the autopilot's altitude: steps in metres back and forth around it are taken at the nearest", async () => {
  // A G1000 NXi's PFD in metres: 50 m steps, 164 ft, around 4,500 ft,
  // 4429 and 4593: the nearer, 4429.
  const box = { route: legRoute(4500) };
  const { s, keys, values, logged } = autopilotSender(box);
  altSteps(values, false, true);
  values["INDICATED ALTITUDE"] = 653;
  await poll(s);
  await stepped();
  assert.equal(keys.length, 8);
  assert.equal(Math.round(values["AUTOPILOT ALTITUDE LOCK VAR:1"]), 4429);
  assert.equal(s.setupStatus.get(), "Cockpit set 01:00Z: ALT 4500, HDG 090");
  assert.equal(
    s.setupLines.get()[0],
    "Autopilot altitude 4,500 ft: the route's first leg (taken as 4429)",
  );
  assert.ok(
    logged.log.includes(
      "[SkyDemonConnect] cockpit set-up: ALT 0 stepped by K:AP_ALT_VAR_SET_ENGLISH: 8 x, ALT now 4429: the nearest of its steps to 4500",
    ),
    logged.log.join("\n"),
  );

  // 3,300 ft, past by the 500 m step to 3937, then down to 3281: within
  // its tolerance, taken.
  const past = { route: legRoute(3300) };
  const p = autopilotSender(past);
  altSteps(p.values, false, true);
  p.values["INDICATED ALTITUDE"] = 653;
  await poll(p.s);
  await stepped();
  assert.equal(Math.round(p.values["AUTOPILOT ALTITUDE LOCK VAR:1"]), 3281);
  assert.equal(
    p.s.setupLines.get()[0],
    "Autopilot altitude 3,300 ft: the route's first leg",
  );

  // 4,700 ft: back from 4757 to 4593, the farther, at its second visit:
  // sent once more, to the nearer.
  const far = { route: legRoute(4700) };
  const f = autopilotSender(far);
  altSteps(f.values, false, true);
  f.values["INDICATED ALTITUDE"] = 653;
  await poll(f.s);
  await stepped();
  assert.equal(f.keys.length, 10);
  assert.equal(Math.round(f.values["AUTOPILOT ALTITUDE LOCK VAR:1"]), 4757);
  assert.equal(
    f.s.setupLines.get()[0],
    "Autopilot altitude 4,700 ft: the route's first leg (taken as 4757)",
  );

  // That one more dropped: left at the farther, 4593, not taken.
  const dropped = { route: legRoute(4700) };
  const d = autopilotSender(dropped);
  altSteps(d.values, false, true);
  d.values["INDICATED ALTITUDE"] = 653;
  const step = Object.getOwnPropertyDescriptor(
    d.values,
    "K:AP_ALT_VAR_SET_ENGLISH",
  ).set;
  Object.defineProperty(d.values, "K:AP_ALT_VAR_SET_ENGLISH", {
    configurable: true,
    set: (v) => {
      if (d.keys.length === 9) {
        d.keys.push(v);
      } else {
        step(v);
      }
    },
  });
  await poll(d.s);
  await stepped();
  assert.equal(d.keys.length, 10);
  assert.equal(Math.round(d.values["AUTOPILOT ALTITUDE LOCK VAR:1"]), 4593);
  assert.match(d.s.setupStatus.get(), /; not taken: ALT$/);
  assert.equal(
    d.s.setupLines.get()[0],
    "Autopilot altitude 4,700 ft not taken by this aircraft",
  );
  // What the aircraft holds goes to the log, not in the line.
  assert.match(
    d.logged.error.join("\n"),
    /cockpit set-up: ALT 4700, the aircraft holds: indicated altitude /,
  );
  assert.ok(
    d.logged.error.includes(
      "[SkyDemonConnect] cockpit set-up: ALT 0 stepped by K:AP_ALT_VAR_SET_ENGLISH: 10 x, ALT now 4593: stopped, it went back and forth",
    ),
    d.logged.error.join("\n"),
  );

  // Back and forth not either side of it: not taken.
  const odd = { route: legRoute(4500) };
  const o = autopilotSender(odd);
  o.values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 0;
  Object.defineProperty(o.values, "K:AP_ALT_VAR_SET_ENGLISH", {
    configurable: true,
    set: (v) => {
      o.keys.push(v);
      o.values["AUTOPILOT ALTITUDE LOCK VAR:1"] =
        o.values["AUTOPILOT ALTITUDE LOCK VAR:1"] === 1000 ? 2000 : 1000;
    },
  });
  await poll(o.s);
  await stepped();
  assert.equal(o.keys.length, 3);
  assert.match(o.s.setupStatus.get(), /; not taken: ALT$/);
  assert.ok(
    o.logged.error.includes(
      "[SkyDemonConnect] cockpit set-up: ALT 0 stepped by K:AP_ALT_VAR_SET_ENGLISH: 3 x, ALT now 1000: stopped, it went back and forth",
    ),
    o.logged.error.join("\n"),
  );
});

test("Sender: cockpit set-up, the autopilot's altitude: at most 60 sent, whatever the first read", async () => {
  // Read as 1,000,000 ft after the first, 100 ft down with each after.
  const box = { route: legRoute(4500) };
  const { s, keys, values } = autopilotSender(box);
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 0;
  Object.defineProperty(values, "K:AP_ALT_VAR_SET_ENGLISH", {
    configurable: true,
    set: (v) => {
      keys.push(v);
      values["AUTOPILOT ALTITUDE LOCK VAR:1"] =
        keys.length === 1 ? 1e6 : values["AUTOPILOT ALTITUDE LOCK VAR:1"] - 100;
    },
  });
  await poll(s);
  for (let i = 0; i < 6; i++) {
    await stepped();
  }
  assert.equal(keys.length, 60);
  assert.match(s.setupStatus.get(), /; not taken: ALT$/);
});

test("Sender: cockpit set-up, the autopilot's altitude: a long climb by steps holds back neither the fuel nor the radios' read back", async () => {
  // FL250 from 653 ft, its steps held: the fuel's and the radios' read
  // back come 2 s after their own sets, not after the steps.
  const level = Object.assign({}, NAV_ROUTE, {
    points: NAV_ROUTE.points.map((p) =>
      p.levelFt ? Object.assign({}, p, { levelFt: 25000 }) : p,
    ),
  });
  const box = { route: level, caught: {}, timers: [15000, 1000] };
  const { s, keys, values } = cockpitSender(box);
  altSteps(values);
  values["INDICATED ALTITUDE"] = 653;
  await poll(s);
  assert.deepEqual(keys, [25000]);
  assert.notEqual(s.setup.putting, null);
  // The read back of all but the altitude, one wait: the load ends.
  box.caught[2000]();
  await settle();
  assert.equal(s.setup.putting, null);
  // Fuel taken out after its read back: not the load's, told as read.
  values["FUEL TANK LEFT MAIN QUANTITY"] = 1;
  // A GTN puts back its own COM1 meanwhile, the steps still running.
  values["COM ACTIVE FREQUENCY:1"] = 118;
  box.timers.push(500);
  box.caught[500]();
  await stepped();
  assert.equal(values["AUTOPILOT ALTITUDE LOCK VAR:1"], 25000);
  box.caught[2000]();
  await settle();
  const lines = s.setupLines.get();
  assert.ok(
    lines.includes("Autopilot altitude 25,000 ft: the route's first leg"),
    lines.join("\n"),
  );
  // COM1 read back as set, before the GTN put back its own.
  assert.ok(
    lines.some((l) => /^COM1 Delivery 121\.855: /.test(l)),
    lines.join("\n"),
  );
  assert.match(lines.join("\n"), /^Fuel and payload, SkyDemon's: /m);
  // The re-check, its set again and its read.
  box.caught[10000]();
  await settle();
  box.caught[10000]();
  await settle();
  assert.ok(
    s.setupLines
      .get()
      .some((l) =>
        /^COM1 Delivery 121\.855: .*\(set again after the aircraft put back 118\.000\)$/.test(
          l,
        ),
      ),
    s.setupLines.get().join("\n"),
  );

  // Tapped as the first set-up steps on: its set-up loads, as the first
  // one's load ended.
  const tap = { route: level, caught: {}, timers: [15000, 1000, 2000] };
  const t = cockpitSender(tap);
  altSteps(t.values);
  t.values["INDICATED ALTITUDE"] = 653;
  await poll(t.s);
  await settle();
  assert.equal(t.s.setup.putting, null);
  t.s.sendNewest();
  await settle();
  tap.timers.push(500);
  tap.caught[500]();
  for (let i = 0; i < 3; i++) {
    await stepped();
  }
  assert.equal(tap.sent.length, 2);
  assert.equal(t.values["AUTOPILOT ALTITUDE LOCK VAR:1"], 25000);
  const fuel = t.s.setupLines.get().filter((l) => /^Fuel/.test(l));
  assert.equal(fuel.length, 1, t.s.setupLines.get().join("\n"));
  assert.match(fuel[0], /^Fuel and payload, SkyDemon's: /);
});

test("Sender: cockpit set-up, the autopilot's altitude: the re-check steps it again, put back or short at first", async () => {
  // Taken by steps, then put back to 2000 by the aircraft, as the
  // C182T's G1000 did: set again by steps.
  const box = { route: legRoute(4500), caught: {} };
  box.timers = [15000, 1000, 2000, 500];
  const { s, keys, values } = autopilotSender(box);
  altSteps(values);
  values["INDICATED ALTITUDE"] = 653;
  await poll(s);
  await stepped();
  assert.equal(keys.length, 12);
  assert.equal(s.setupStatus.get(), "Cockpit set 01:00Z: ALT 4500, HDG 090");
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 2000;
  box.caught[10000]();
  await stepped();
  // 3000, 4000, then 4100 to 4500.
  assert.equal(keys.length, 12 + 7);
  assert.equal(values["AUTOPILOT ALTITUDE LOCK VAR:1"], 4500);
  box.caught[10000]();
  await stepped();
  assert.equal(s.setupStatus.get(), "Cockpit set 01:00Z: ALT 4500, HDG 090");
  assert.equal(
    s.setupLines.get()[0],
    "Autopilot altitude 4,500 ft: the route's first leg (set again after the aircraft put back 2000)",
  );

  // Short at first, the key event dropped from 2700 on: the re-check's
  // steps take it on from there.
  const short = { route: legRoute(4500), caught: {} };
  short.timers = [15000, 1000, 2000, 500];
  const t = autopilotSender(short);
  altSteps(t.values);
  t.values["INDICATED ALTITUDE"] = 653;
  const step = Object.getOwnPropertyDescriptor(
    t.values,
    "K:AP_ALT_VAR_SET_ENGLISH",
  ).set;
  let drop = true;
  Object.defineProperty(t.values, "K:AP_ALT_VAR_SET_ENGLISH", {
    configurable: true,
    set: (v) => {
      if (drop && t.keys.length >= 3) {
        t.keys.push(v);
      } else {
        step(v);
      }
    },
  });
  await poll(t.s);
  await stepped();
  assert.match(t.s.setupStatus.get(), /; not taken: ALT$/);
  drop = false;
  short.caught[10000]();
  await stepped();
  assert.equal(t.values["AUTOPILOT ALTITUDE LOCK VAR:1"], 4500);
  short.caught[10000]();
  await stepped();
  assert.equal(t.s.setupStatus.get(), "Cockpit set 01:00Z: ALT 4500, HDG 090");
  assert.equal(
    t.s.setupLines.get()[0],
    "Autopilot altitude 4,500 ft: the route's first leg (set again after the aircraft didn't take it at first)",
  );

  // Put back, its steps stopping short when set again: said so.
  const back = { route: legRoute(4500), caught: {} };
  back.timers = [15000, 1000, 2000, 500];
  const b = autopilotSender(back);
  altSteps(b.values);
  b.values["INDICATED ALTITUDE"] = 653;
  const bstep = Object.getOwnPropertyDescriptor(
    b.values,
    "K:AP_ALT_VAR_SET_ENGLISH",
  ).set;
  let stop = Infinity;
  Object.defineProperty(b.values, "K:AP_ALT_VAR_SET_ENGLISH", {
    configurable: true,
    set: (v) => {
      if (b.keys.length >= stop) {
        b.keys.push(v);
      } else {
        bstep(v);
      }
    },
  });
  await poll(b.s);
  await stepped();
  assert.equal(b.s.setupStatus.get(), "Cockpit set 01:00Z: ALT 4500, HDG 090");
  b.values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 2000;
  // Two steps taken, to 4000, none after.
  stop = b.keys.length + 2;
  back.caught[10000]();
  await stepped();
  back.caught[10000]();
  await stepped();
  assert.equal(b.values["AUTOPILOT ALTITUDE LOCK VAR:1"], 4000);
  assert.match(b.s.setupStatus.get(), /; not taken: ALT$/);
  assert.equal(
    b.s.setupLines.get()[0],
    "ALT went back to 2000 after it was set; set again, its key event's steps left it at 4000: not taken",
  );

  // Short at first, and short again when set again: said so too.
  const twice = { route: legRoute(4500), caught: {} };
  twice.timers = [15000, 1000, 2000, 500];
  const w = autopilotSender(twice);
  altSteps(w.values);
  w.values["INDICATED ALTITUDE"] = 653;
  const wstep = Object.getOwnPropertyDescriptor(
    w.values,
    "K:AP_ALT_VAR_SET_ENGLISH",
  ).set;
  let upTo = 3;
  Object.defineProperty(w.values, "K:AP_ALT_VAR_SET_ENGLISH", {
    configurable: true,
    set: (v) => {
      if (w.keys.length >= upTo) {
        w.keys.push(v);
      } else {
        wstep(v);
      }
    },
  });
  await poll(w.s);
  await stepped();
  assert.match(w.s.setupStatus.get(), /; not taken: ALT$/);
  const first = w.values["AUTOPILOT ALTITUDE LOCK VAR:1"];
  // One step more, none after.
  upTo = w.keys.length + 1;
  twice.caught[10000]();
  await stepped();
  twice.caught[10000]();
  await stepped();
  assert.ok(w.values["AUTOPILOT ALTITUDE LOCK VAR:1"] > first);
  assert.match(w.s.setupStatus.get(), /; not taken: ALT$/);
  assert.equal(
    w.s.setupLines.get()[0],
    "ALT not taken at first; set again, its key event's steps left it at " +
      w.values["AUTOPILOT ALTITUDE LOCK VAR:1"] +
      ": not taken",
  );
});

test("Sender: cockpit set-up, the autopilot's altitude: by the KAS 297B's knob where the key event doesn't take", async () => {
  // Black Square's Bonanza: its circuit on, its self-test off, its
  // selector at 3500, which the key event leaves as it is.
  const box = { route: IFR_ROUTE, timers: [15000, 1000, 2000, 500, 50] };
  const { s, keys, values, logged } = autopilotSender(box, true);
  const events = kasKnob(values);
  values.TITLE = KAS_TITLE;
  values["CIRCUIT ON:61"] = 1;
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 3500;
  await poll(s);
  assert.deepEqual(keys, [8000]);
  // The thousands up, the hundreds down within the thousand it had.
  assert.deepEqual(
    events,
    Array(5)
      .fill("H:kas297b_1000_INC")
      .concat(Array(5).fill("H:kas297b_100_DEC")),
  );
  assert.equal(values["AUTOPILOT ALTITUDE LOCK VAR:1"], 8000);
  assert.equal(s.setupStatus.get(), "Cockpit set 01:00Z: ALT FL80, HDG 090");
  assert.equal(
    s.setupLines.get()[0],
    "Autopilot altitude FL80: the route's filed level (KAS 297B, by its knob)",
  );
  assert.match(
    logged.log.join("\n"),
    /KAS 297B: ALT 3500 unchanged by K:AP_ALT_VAR_SET_ENGLISH, its knob turned 5 x H:kas297b_1000_INC, 5 x H:kas297b_100_DEC: ALT now 8000/,
  );
});

test("Sender: cockpit set-up, the autopilot's altitude: no KAS 297B knob turned in another aircraft, in its self-test, without its circuit, or where the key event took", async () => {
  for (const [title, circuit, selfTest, ignores] of [
    // An airliner of its own altitude selector, circuit 61 on.
    ["Airbus A320neo", 1, 0, true],
    [KAS_TITLE, 1, 1, true],
    [KAS_TITLE, 0, 0, true],
    [KAS_TITLE, 1, 0, false],
  ]) {
    const box = { route: IFR_ROUTE, timers: [15000, 1000, 2000, 500, 50] };
    const { s, keys, values } = autopilotSender(box, ignores);
    const events = kasKnob(values);
    values.TITLE = title;
    values["CIRCUIT ON:61"] = circuit;
    values["L:var_AutopilotTest"] = selfTest;
    values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 3500;
    await poll(s);
    // Not taken, sent once more, as the first didn't move it.
    assert.deepEqual(keys, ignores ? [8000, 8000] : [8000]);
    assert.deepEqual(events, []);
    assert.equal(
      s.setupLines.get()[0],
      ignores
        ? "Autopilot altitude FL80 not taken by this aircraft"
        : "Autopilot altitude FL80: the route's filed level",
    );
  }
});

test("Sender: cockpit set-up, the autopilot's altitude: no KAS 297B knob turned where the key event shows late", async () => {
  // The Bonanza's selector shows the key event's 8000 only at the third
  // read after it, a second and a half later.
  const box = { route: IFR_ROUTE, timers: [15000, 1000, 2000, 500, 50] };
  const { s, keys, values } = autopilotSender(box, true);
  const events = kasKnob(values);
  values.TITLE = KAS_TITLE;
  values["CIRCUIT ON:61"] = 1;
  let reads = 0;
  Object.defineProperty(values, "AUTOPILOT ALTITUDE LOCK VAR:1", {
    configurable: true,
    get: () => (keys.length > 0 && ++reads >= 3 ? 8000 : 3500),
    set: () => {},
  });
  await poll(s);
  assert.deepEqual(keys, [8000]);
  assert.deepEqual(events, []);
  assert.equal(
    s.setupLines.get()[0],
    "Autopilot altitude FL80: the route's filed level",
  );
});

test("Sender: cockpit set-up, the autopilot's altitude: the KAS 297B's knob stops where the selector doesn't move by its thousands", async () => {
  const box = {
    route: IFR_ROUTE,
    timers: [15000, 1000, 2000, 500, 50],
    urls: [],
  };
  const { s, keys, values, logged } = autopilotSender(box, true);
  const events = kasKnob(values);
  // Its H events taken, but the selector read stays.
  for (const event of ["H:kas297b_1000_INC", "H:kas297b_100_DEC"]) {
    Object.defineProperty(values, event, {
      configurable: true,
      set: () => {
        events.push(event);
      },
    });
  }
  values.TITLE = KAS_TITLE;
  values["CIRCUIT ON:61"] = 1;
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 3500;
  await poll(s);
  assert.deepEqual(keys, [8000]);
  assert.deepEqual(events, Array(5).fill("H:kas297b_1000_INC"));
  assert.equal(
    s.setupLines.get()[0],
    "Autopilot altitude FL80 not taken by this aircraft",
  );
  assert.match(
    logged.error.join("\n"),
    /KAS 297B: ALT 3500 unchanged by K:AP_ALT_VAR_SET_ENGLISH, its knob turned 5 x H:kas297b_1000_INC, the selector didn't move by 5000 ft: no hundreds turned: ALT now 3500/,
  );
  // To SkyDemonConnect's log with the next request, and what the
  // aircraft holds, once: again with the one after a request it didn't
  // answer.
  box.offline = true;
  await poll(s);
  box.offline = false;
  await poll(s);
  await poll(s);
  const notes = box.urls.map((u) => new URL(u).searchParams.get("notes") || "");
  assert.equal(notes[0], "");
  assert.match(
    notes[1],
    /^KAS 297B: ALT 3500 unchanged by K:AP_ALT_VAR_SET_ENGLISH, .*: ALT now 3500$/m,
  );
  assert.match(
    notes[1],
    /^ALT 8000, the aircraft holds: indicated altitude 0 ft, AUTOPILOT ALTITUDE LOCK VAR:1 3500 ft, /m,
  );
  assert.equal(notes[2], notes[1]);
  assert.ok(
    logged.error.includes(altHeld(8000, 3500)),
    logged.error.join("\n"),
  );
  assert.equal(notes[3], "");
});

test("Sender: cockpit set-up, the autopilot's altitude: the KAS 297B's knob stops once the flight is left", async () => {
  const box = { route: IFR_ROUTE, timers: [15000, 1000, 2000, 500, 50] };
  const { s, values, logged } = autopilotSender(box, true);
  const events = kasKnob(values);
  // The flight left at the second click.
  const inc = Object.getOwnPropertyDescriptor(values, "H:kas297b_1000_INC");
  Object.defineProperty(values, "H:kas297b_1000_INC", {
    configurable: true,
    set: (v) => {
      inc.set(v);
      if (events.length === 2) {
        box.state = 1;
      }
    },
  });
  values.TITLE = KAS_TITLE;
  values["CIRCUIT ON:61"] = 1;
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 3500;
  await poll(s);
  assert.deepEqual(events, Array(2).fill("H:kas297b_1000_INC"));
  assert.match(
    logged.error.join("\n"),
    /its knob turned 2 x H:kas297b_1000_INC, stopped, the set-up ended/,
  );
});

test("Sender: cockpit set-up, the autopilot's altitude: not taken where the KAS 297B's knob left it between", async () => {
  // The thousands taken, the hundreds not: neither as it was nor as
  // wanted, not the pilot's.
  const box = { route: IFR_ROUTE, timers: [15000, 1000, 2000, 500, 50] };
  const { s, values, logged } = autopilotSender(box, true);
  const events = kasKnob(values);
  Object.defineProperty(values, "H:kas297b_100_DEC", {
    configurable: true,
    set: () => {
      events.push("H:kas297b_100_DEC");
    },
  });
  values.TITLE = KAS_TITLE;
  values["CIRCUIT ON:61"] = 1;
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 3500;
  await poll(s);
  assert.equal(values["AUTOPILOT ALTITUDE LOCK VAR:1"], 8500);
  assert.equal(
    s.setupStatus.get(),
    "Cockpit set 01:00Z: HDG 090; not taken: ALT",
  );
  assert.equal(s.setupWarn, true);
  assert.equal(
    s.setupLines.get()[0],
    "Autopilot altitude FL80 not taken by this aircraft (KAS 297B, by its knob)",
  );
  assert.match(
    logged.error.join("\n"),
    /cockpit set-up: Autopilot altitude FL80 not taken by this aircraft \(KAS 297B, by its knob\)/,
  );
  assert.doesNotMatch(logged.log.join("\n"), /meanwhile/);
});

test("Sender: cockpit set-up, the autopilot's altitude: not taken where the KAS 297B's knob, set again, left it between", async () => {
  const box = {
    route: IFR_ROUTE,
    timers: [15000, 1000, 2000, 500, 50],
    caught: {},
  };
  const { s, values, logged } = autopilotSender(box, true);
  const events = kasKnob(values);
  values.TITLE = KAS_TITLE;
  values["CIRCUIT ON:61"] = 1;
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 3500;
  await poll(s);
  assert.equal(s.setupStatus.get(), "Cockpit set 01:00Z: ALT FL80, HDG 090");
  // The aircraft puts back its 3500; set again, the hundreds don't take.
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 3500;
  Object.defineProperty(values, "H:kas297b_100_DEC", {
    configurable: true,
    set: () => {
      events.push("H:kas297b_100_DEC");
    },
  });
  box.caught[10000]();
  await settle();
  assert.equal(values["AUTOPILOT ALTITUDE LOCK VAR:1"], 8500);
  box.caught[10000]();
  await settle();
  const line =
    "ALT went back to 3500 after it was set; set again, the KAS 297B's knob left it at 8500: not taken";
  assert.equal(
    s.setupStatus.get(),
    "Cockpit set 01:00Z: HDG 090; not taken: ALT",
  );
  assert.equal(s.setupWarn, true);
  assert.equal(s.setupLines.get()[0], line);
  assert.ok(logged.error.includes("[SkyDemonConnect] cockpit set-up: " + line));
  assert.doesNotMatch(logged.log.join("\n"), /yours kept/);
});

test("Sender: cockpit set-up, the autopilot's altitude: a KAS 297B click without an answer may have clicked", async () => {
  // Its first click taken, but not answered in 10 s: the knob stops,
  // and the selector left between is not taken, not the pilot's.
  const box = {
    route: IFR_ROUTE,
    timers: [15000, 1000, 2000, 500, 50, 10000],
    late: ["H:kas297b_1000_INC"],
  };
  const { s, values, logged } = autopilotSender(box, true);
  const events = kasKnob(values);
  values.TITLE = KAS_TITLE;
  values["CIRCUIT ON:61"] = 1;
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 3500;
  await poll(s);
  await settle();
  // Its 10 s pass at once here: the recheck sets it again, once, and
  // the knob stops again at its click without an answer.
  assert.deepEqual(events, Array(2).fill("H:kas297b_1000_INC"));
  assert.equal(values["AUTOPILOT ALTITUDE LOCK VAR:1"], 5500);
  assert.equal(s.setupWarn, true);
  // Left between again, at 5500, said so.
  assert.equal(
    s.setupLines.get()[0],
    "ALT not taken at first; set again, the KAS 297B's knob left it at 5500: not taken",
  );
  assert.match(
    logged.error.join("\n"),
    /its knob turned 0 x H:kas297b_1000_INC, stopped, a click got no answer: ALT now 4500/,
  );
});

test("Sender: cockpit set-up, the autopilot's altitude: put back again after the KAS 297B's knob set it again, the aircraft's", async () => {
  const box = {
    route: IFR_ROUTE,
    timers: [15000, 1000, 2000, 500, 50],
    caught: {},
  };
  const { s, values } = autopilotSender(box, true);
  kasKnob(values);
  values.TITLE = KAS_TITLE;
  values["CIRCUIT ON:61"] = 1;
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 3500;
  await poll(s);
  // Put back, set again by the knob, put back again: the aircraft keeps
  // its own, not the knob's doing.
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 3500;
  box.caught[10000]();
  await settle();
  assert.equal(values["AUTOPILOT ALTITUDE LOCK VAR:1"], 8000);
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 3500;
  box.caught[10000]();
  await settle();
  assert.equal(
    s.setupLines.get()[0],
    "ALT went back to 3500 after it was set, also when set again: the aircraft's autopilot keeps its own",
  );
  assert.equal(s.setupWarn, true);
});

test("Sender: cockpit set-up, the autopilot's altitude: changed meanwhile where the KAS 297B's knob didn't click", async () => {
  // Its first click refused, as the pilot dials 5000: the knob turned
  // nothing, the value changed meanwhile, neither taken nor not.
  const box = { route: IFR_ROUTE, timers: [15000, 1000, 2000, 500, 50] };
  const { s, values, logged } = autopilotSender(box, true);
  kasKnob(values);
  Object.defineProperty(values, "H:kas297b_1000_INC", {
    configurable: true,
    set: () => {
      values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 5000;
      throw new Error("refused");
    },
  });
  values.TITLE = KAS_TITLE;
  values["CIRCUIT ON:61"] = 1;
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 3500;
  await poll(s);
  assert.equal(s.setupStatus.get(), "Cockpit set 01:00Z: HDG 090");
  assert.equal(s.setupWarn, false);
  const line = "Autopilot altitude FL80: changed to FL50 meanwhile";
  assert.equal(s.setupLines.get()[0], line);
  assert.ok(logged.log.includes("[SkyDemonConnect] cockpit set-up: " + line));
});

test("Sender: cockpit set-up, the autopilot's altitude: the KAS 297B's knob stops at a click without an answer", async () => {
  const box = {
    route: IFR_ROUTE,
    timers: [15000, 1000, 2000, 500, 50, 10000],
    slow: ["H:kas297b_1000_INC"],
  };
  const { s, values, logged } = autopilotSender(box, true);
  const events = kasKnob(values);
  values.TITLE = KAS_TITLE;
  values["CIRCUIT ON:61"] = 1;
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 3500;
  await poll(s);
  await settle();
  assert.deepEqual(events, []);
  const errors = logged.error.join("\n");
  // Sent once, not 5 times, each 10 s; once more as the recheck sets it
  // again, its 10 s passing at once here.
  assert.equal(
    errors.split("H:kas297b_1000_INC: no answer in 10 s").length - 1,
    2,
  );
  assert.match(
    errors,
    /its knob turned 0 x H:kas297b_1000_INC, stopped, a click got no answer: ALT now 3500/,
  );
  assert.equal(
    s.setupLines.get()[0],
    "Autopilot altitude FL80 not taken by this aircraft",
  );
});

test("Sender: cockpit set-up, a flight left before the read back says nothing", async () => {
  const box = { route: LEVEL_ROUTE, caught: {} };
  const { s, keys } = autopilotSender(box);
  await poll(s);
  assert.deepEqual(keys, [3500]);
  box.state = 1;
  await poll(s);
  box.caught[2000]();
  await settle();
  assert.equal(s.setupStatus.get(), "");
});

test("Sender: a route the plugin failed to load for good sets nothing by itself, but sent with Send at its start, which the app then sets up", async () => {
  const box = { route: LEVEL_ROUTE, g1000: true };
  const { s, keys } = autopilotSender(box);
  await poll(s);
  box.g1000 = false;
  await poll(s);
  assert.deepEqual(keys, []);
  s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 1);
  assert.deepEqual(keys, [3500]);
  assert.equal(s.setupStatus.get(), AP_SET);
});

// The sim's airport at EDAA with its ATIS, Delivery and Ground, and the
// VORs and the NDB on NAV_ROUTE.
const NAV_FACILITIES = [
  Object.assign(simFac("A", "EDAA", 50, 7), {
    frequencies: [
      { type: 1, freqMHz: 123.13, name: "ATIS" },
      { type: 7, freqMHz: 121.855, name: "DELIVERY" },
      { type: 5, freqMHz: 121.9, name: "GROUND" },
    ],
  }),
  simFac("A", "EDBB", 50, 8),
  Object.assign(simFac("V", "INN", 50, 7.3), { freqMHz: 115, type: 2 }),
  Object.assign(simFac("N", "DR", 50, 7.5), { freqMHz: 340.5 }),
  Object.assign(simFac("V", "LEG", 50, 7.7), { freqMHz: 112.3 }),
];

// A VFR route from EDAA by INN, DR and LEG to EDBB, saved during the
// flight, its first leg at 4500 ft, with fuel and a row of two seats.
const NAV_ROUTE = Object.assign({}, ROUTE, {
  vfr: true,
  loads: [
    { name: "Fuel", fuel: true, amount: 20 * 3.785411784 },
    { name: "Pilot & passenger", fuel: false, amount: 160 },
  ],
  points: [
    { lat: 50, lon: 7, aerodrome: true, type: "Aerodrome" },
    { lat: 50, lon: 7.3, type: "RadioAid", levelFt: 4500 },
    { lat: 50, lon: 7.5, type: "RadioAid", levelFt: 4500 },
    { lat: 50, lon: 7.7, type: "RadioAid", levelFt: 4500 },
    { lat: 50, lon: 8, aerodrome: true, type: "Aerodrome" },
  ],
});

/** Sums the tanks into FUEL TOTAL QUANTITY, as the sim does, each in each. */
function summedTanks(values, each) {
  values["FUEL TANK LEFT MAIN QUANTITY"] = each;
  values["FUEL TANK RIGHT MAIN QUANTITY"] = each;
  Object.defineProperty(values, "FUEL TOTAL QUANTITY", {
    configurable: true,
    enumerable: true,
    get: () =>
      (values["FUEL TANK LEFT MAIN QUANTITY"] || 0) +
      (values["FUEL TANK RIGHT MAIN QUANTITY"] || 0),
    set: () => {},
  });
}

/**
 * t, of cockpitSender, whose set-up doesn't set up without a route as
 * the flight starts without one, see CockpitSetup.airport, which tests of
 * their own cover: as before, for a route that comes later.
 */
function withoutAirport(t) {
  t.s.setUpAirport = () => {};
  return t;
}

/** The fuel and payload's lines of what the set-up said. */
const fuelLines = (s) =>
  plain(s.setupLines.get().filter((l) => /^Fuel/.test(l)));

/** A route of NAV_ROUTE's saved again n minutes later, fuel gallons. */
function navSavedAgain(n, gallons) {
  return Object.assign({}, NAV_ROUTE, {
    id: "r" + n,
    savedAt: NAV_ROUTE.savedAt + n * 60000,
    loads: [
      { name: "Fuel", fuel: true, amount: gallons * 3.785411784 },
      NAV_ROUTE.loads[1],
    ],
  });
}

/** Holds setup's looks for a departure until the function returned. */
function holdDeparture(setup) {
  let release = () => {};
  const held = new Promise((r) => {
    release = r;
  });
  const withDeparture = setup.withDeparture.bind(setup);
  setup.withDeparture = (w) => held.then(() => withDeparture(w));
  return () => {
    setup.withDeparture = withDeparture;
    release();
  };
}

/**
 * autopilotSender's of box, of NAV_ROUTE's facilities, in an aircraft of
 * two COM and two NAV radios, an ADF and an altimeter at standard, its
 * engine off and its parking brake set, in 3° west of magnetic variation
 * and a QNH of 1018 hPa, values besides.
 */
function cockpitSender(box, values, ignores) {
  box.facilities = box.facilities || NAV_FACILITIES;
  const t = autopilotSender(box, ignores);
  Object.assign(
    t.values,
    {
      "COM AVAILABLE:1": 1,
      "COM AVAILABLE:2": 1,
      "NAV AVAILABLE:1": 1,
      "NAV AVAILABLE:2": 1,
      "ADF AVAILABLE:1": 1,
      "ENG COMBUSTION:1": 0,
      "BRAKE PARKING POSITION": 1,
      MAGVAR: -3,
      "KOHLSMAN SETTING MB:1": 1013.25,
      "SEA LEVEL PRESSURE": 1018.2,
    },
    values,
  );
  return t;
}

test("Sender: a route sent by itself at its start sets up the cockpit, all at once, and the page lists it", async () => {
  const box = { route: NAV_ROUTE };
  const { s, all, values } = cockpitSender(box);
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.deepEqual(plain(all), [
    ["K:AP_ALT_VAR_SET_ENGLISH", 4500],
    ["K:HEADING_BUG_SET", 93],
    ["K:VOR1_SET", 93],
    ["K:VOR2_SET", 93],
    ["K:BAROMETRIC", 0],
    ["K:COM2_RADIO_SET_HZ", 123130000],
    ["K:COM2_STBY_RADIO_SET_HZ", 121500000],
    ["K:COM_RADIO_SET_HZ", 121855000],
    ["K:COM_STBY_RADIO_SET_HZ", 121900000],
    ["K:COM1_RECEIVE_SELECT", 1],
    ["K:COM2_RECEIVE_SELECT", 1],
    ["K:NAV1_RADIO_SET_HZ", 115000000],
    ["K:NAV1_STBY_SET_HZ", 112300000],
    ["K:NAV2_RADIO_SET_HZ", 112300000],
    ["K:ADF_STBY_SET", 0x340500],
    // After BAROMETRIC, see qnhSet: 1018 hPa in sixteenths.
    ["K:KOHLSMAN_SET", 16288],
  ]);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
  assert.equal(values["KOHLSMAN SETTING MB:1"], 1018);
  assert.equal(
    s.setupStatus.get(),
    "Cockpit set 01:00Z: ALT 4500, HDG/CRS 093, QNH 1018, COM DEL/ATIS, NAV INN/LEG," +
      " ADF DR, fuel and payload",
  );
  assert.deepEqual(plain(s.setupLines.get()), [
    "Autopilot altitude 4,500 ft: the route's first leg",
    "Heading bug 093°: the first leg's magnetic course, 090° true, variation 3° W",
    "NAV1 course 093°: the leg to INN's magnetic course, 090° true, variation 3° W",
    "NAV2 course 093°: the leg to LEG's magnetic course, 090° true, variation 3° W",
    "Altimeter set to QNH 1018 hPa: the sim's sea-level pressure",
    "COM2 ATIS 123.130: EDAA's, of the sim's airport data",
    "COM2 standby guard 121.500",
    "COM1 Delivery 121.855: EDAA's, of the sim's airport data",
    "COM1 standby Ground 121.900: EDAA's, of the sim's airport data",
    "COM1 receive on",
    "COM2 receive on",
    "NAV1 115.00 INN: the route's first VOR",
    "NAV1 standby 112.30 LEG: the route's second VOR",
    "NAV2 112.30 LEG: the route's second VOR",
    "ADF standby 340.5 DR: the route's first NDB",
    "Fuel and payload, SkyDemon's: fuel 75.7 L (20.0 gal); payload on 2 stations",
    "NAV2 standby not set: no third VOR on the route",
  ]);
  // Once a flight.
  box.route = Object.assign({}, NAV_ROUTE, { id: "n2" });
  await poll(s);
  assert.equal(box.sent.length, 2);
  assert.equal(all.length, 16);
});

test("Sender: the set-up's NAV and ADF lines name the stations in full, the status line by ident", async () => {
  // MSFS's names, DR's a key of its texts. INN is named by the sim's
  // ident only, as SkyDemonConnect names it by MSFS's list, LEG by
  // openAIP, by its ident, of any case.
  const names = { INN: "INNSBRUCK", DR: "TT:NAV.DR", LEG: "LEGGEND" };
  const named = {
    1: { name: "INN", ident: "INN", nameFrom: "sim" },
    3: { name: "LEGEND", ident: "leg", nameFrom: "openaip" },
  };
  const box = {
    route: Object.assign({}, NAV_ROUTE, {
      points: NAV_ROUTE.points.map((p, i) => Object.assign({}, p, named[i])),
    }),
    facilities: NAV_FACILITIES.map((f) => {
      const id = f.icao.substring(7).trim();
      return names[id] ? Object.assign({}, f, { name: names[id] }) : f;
    }),
  };
  const { s } = cockpitSender(box);
  await poll(s);
  const lines = plain(
    s.setupLines.get().filter((l) => /^(NAV\d|ADF)( standby)? \d/.test(l)),
  );
  // Without the sim's Utils, a key is no name.
  assert.deepEqual(lines, [
    "NAV1 115.00 INN (INNSBRUCK): the route's first VOR",
    "NAV1 standby 112.30 LEG (LEGEND): the route's second VOR",
    "NAV2 112.30 LEG (LEGEND): the route's second VOR",
    "ADF standby 340.5 DR: the route's first NDB",
  ]);
  assert.match(s.setupStatus.get(), /, NAV INN\/LEG, ADF DR,/);
});

test("Sender: the status line names the NAV radios' actives, and NAV2's course of its own", async () => {
  // INN, then SPR north of DR, LEG and WLD: NAV1 INN, its standby and
  // NAV2 SPR, NAV2's standby LEG; NAV2's course the leg's to SPR.
  const spr = Object.assign(simFac("V", "SPR", 50.3, 7.6), { freqMHz: 116.6 });
  const wld = Object.assign(simFac("V", "WLD", 50.1, 7.9), { freqMHz: 117.8 });
  const at = (f) => ({ lat: f.lat, lon: f.lon, type: "RadioAid" });
  const box = {
    route: Object.assign({}, NAV_ROUTE, {
      points: NAV_ROUTE.points
        .slice(0, 3)
        .concat([at(spr)], NAV_ROUTE.points.slice(3, 4), [at(wld)])
        .concat(NAV_ROUTE.points.slice(4)),
    }),
    facilities: NAV_FACILITIES.concat([spr, wld]),
  };
  const { s, all } = cockpitSender(box);
  await poll(s);
  assert.deepEqual(
    plain(all).filter(([e]) => /^K:(NAV|VOR)/.test(e)),
    [
      ["K:VOR1_SET", 93],
      ["K:VOR2_SET", 15],
      ["K:NAV1_RADIO_SET_HZ", 115000000],
      ["K:NAV1_STBY_SET_HZ", 116600000],
      ["K:NAV2_RADIO_SET_HZ", 116600000],
      ["K:NAV2_STBY_SET_HZ", 112300000],
    ],
  );
  assert.equal(
    s.setupStatus.get(),
    "Cockpit set 01:00Z: ALT 4500, HDG/CRS1 093, CRS2 015, QNH 1018, COM DEL/ATIS," +
      " NAV INN/SPR, ADF DR, fuel and payload",
  );
  assert.deepEqual(plain(s.setupLines.get().filter((l) => /^NAV/.test(l))), [
    "NAV1 course 093°: the leg to INN's magnetic course, 090° true, variation 3° W",
    "NAV2 course 015°: the leg to SPR's magnetic course, 012° true, variation 3° W",
    "NAV1 115.00 INN: the route's first VOR",
    "NAV1 standby 116.60 SPR: the route's second VOR",
    "NAV2 116.60 SPR: the route's second VOR",
    "NAV2 standby 112.30 LEG: the route's third VOR",
  ]);
});

test("Sender: without a VOR to tune, the set-up's line says why of each radio aid", async () => {
  // INN with no frequency in the sim, LEG not there: a user waypoint by
  // SkyDemonConnect's name. The points after the first are those of the
  // EFB's lookup, the destination too.
  const box = {
    route: Object.assign({}, NAV_ROUTE, {
      points: NAV_ROUTE.points.map((p, i) =>
        i === 3 ? Object.assign({}, p, { ident: "LEG" }) : p,
      ),
    }),
    facilities: NAV_FACILITIES.filter((f) => !/LEG/.test(f.icao)).map((f) =>
      /INN/.test(f.icao) ? Object.assign({}, f, { freqMHz: 0 }) : f,
    ),
  };
  const { s, all } = cockpitSender(box);
  await poll(s);
  assert.ok(!all.some(([event]) => /^K:NAV\d_STBY/.test(event)));
  assert.ok(
    s.setupLines
      .get()
      .includes(
        "NAV not set: point 2 INN: no frequency; point 4 LEG: loaded as a user waypoint",
      ),
    s.setupLines.get().join("\n"),
  );
});

test("Sender: at a Tower with POZNAN INFORMATION, a FIS, for the area beyond it, as EPZG, the set-up tunes COM1 to both and COM2 to guard", async () => {
  // EPZG's frequencies in MSFS, as its log lists them: "Tower ZIELONA
  // GORA 118.755, Unicom POZNAN INFORMATION 126.300"; the FIS on
  // standby, VFR or not.
  for (const vfr of [true, false]) {
    const box = {
      route: Object.assign({}, NAV_ROUTE, { vfr }),
      facilities: [
        Object.assign(simFac("A", "EDAA", 50, 7), {
          frequencies: [
            { type: 6, freqMHz: 118.755, name: "ZIELONA GORA" },
            { type: 3, freqMHz: 126.3, name: "POZNAN INFORMATION" },
          ],
        }),
      ].concat(NAV_FACILITIES.slice(1)),
    };
    const { s, all, values } = cockpitSender(box, {
      "COM STANDBY FREQUENCY:2": 124.325,
    });
    await poll(s);
    assert.deepEqual(comEvents(all), [
      ["K:COM2_RADIO_SET_HZ", 121500000],
      ["K:COM_RADIO_SET_HZ", 118755000],
      ["K:COM_STBY_RADIO_SET_HZ", 126300000],
    ]);
    assert.equal(values["COM ACTIVE FREQUENCY:1"], 118.755);
    assert.equal(values["COM STANDBY FREQUENCY:1"], 126.3);
    assert.equal(values["COM ACTIVE FREQUENCY:2"], 121.5);
    assert.equal(values["COM STANDBY FREQUENCY:2"], 124.325);
    assert.deepEqual(
      plain(s.setupLines.get()).filter(
        (l) => /^COM\d /.test(l) && !l.includes(" receive "),
      ),
      [
        "COM2 guard 121.500",
        "COM1 Tower 118.755: EDAA's, of the sim's airport data",
        "COM1 standby FIS 126.300: EDAA's POZNAN INFORMATION, of the sim's airport data",
        "COM2 standby not set: no ATIS in the sim's airport data",
      ],
    );
    assert.match(s.setupStatus.get(), /, COM TWR\/GUARD, /);
    // Only the key events the sim's stand-in takes.
    assert.deepEqual(
      Object.keys(values).filter((k) => /^[KH]:/.test(k)),
      [],
    );
  }
});

test("comFrequency: a COM value tunes its frequency by the 8.33 kHz channels' naming, the same frequency is one", () => {
  const { comFrequency, sameComFrequency, publishedChannel } = app();
  for (const [mhz, tunes] of [
    [135.155, 135.15],
    [135.15, 135.15],
    [118.755, 118.75],
    [121.855, 121.85],
    [132.13, 132.125],
    [135.16, 135.15 + 0.025 / 3],
    [135.165, 135.15 + 0.05 / 3],
    // No channel: itself.
    [135.17, 135.17],
  ]) {
    assert.ok(Math.abs(comFrequency(mhz) - tunes) < 1e-9, String(mhz));
  }
  assert.ok(sameComFrequency(135.15, 135.155));
  assert.ok(sameComFrequency(132.125, 132.13));
  assert.ok(!sameComFrequency(135.15, 135.16));
  assert.ok(!sameComFrequency(135.15, 135.17));
  // Within half a kHz only.
  assert.ok(sameComFrequency(121.5, 121.5004));
  assert.ok(!sameComFrequency(121.5, 121.502));
  assert.ok(!sameComFrequency(135.155, 135.1583));
  assert.equal(publishedChannel(135.15, [135.155, 135.15]), 135.155);
  assert.equal(publishedChannel(135.15, [135.15, 135.16]), 135.15);
});

test("Sender: at EDAQ, its Tower 135.150 and its FSS OPPIN 135.155 one station, the set-up tunes COM1 to its 8.33 kHz channel, no FIS on standby", async () => {
  // EDAQ's frequencies in MSFS, as its log lists them: "FSS OPPIN
  // 135.155, Tower Oppin Info 135.150", the published channel 135.155
  // of the frequency 135.150 MHz, listed twice.
  /** EDAA with frequencies, the others of NAV_FACILITIES. */
  const at = (frequencies) =>
    [Object.assign(simFac("A", "EDAA", 50, 7), { frequencies })].concat(
      NAV_FACILITIES.slice(1),
    );
  const box = {
    route: Object.assign({}, NAV_ROUTE, { vfr: true }),
    facilities: at([
      { type: 11, freqMHz: 135.155, name: "OPPIN" },
      { type: 6, freqMHz: 135.15, name: "Oppin Info" },
    ]),
  };
  const { s, all, values } = cockpitSender(box, {
    "COM STANDBY FREQUENCY:1": 122.8,
  });
  await poll(s);
  assert.deepEqual(comEvents(all), [
    ["K:COM2_RADIO_SET_HZ", 121500000],
    ["K:COM_RADIO_SET_HZ", 135155000],
  ]);
  assert.equal(values["COM ACTIVE FREQUENCY:1"], 135.155);
  assert.equal(values["COM STANDBY FREQUENCY:1"], 122.8);
  assert.deepEqual(
    plain(s.setupLines.get()).filter(
      (l) => /^COM\d /.test(l) && !l.includes(" receive "),
    ),
    [
      "COM2 guard 121.500",
      "COM1 Tower 135.155: EDAA's, of the sim's airport data",
      "COM2 standby not set: no ATIS in the sim's airport data",
    ],
  );
  assert.match(s.setupStatus.get(), /, COM TWR\/GUARD, /);

  // A real FIS on 135.155 beside a Tower on 135.150 is skipped too: the
  // Approach next. COM2's ATIS pair of one frequency, 123.125 and
  // 123.130, is one: the channel on the active, guard on standby.
  const t = cockpitSender({
    route: Object.assign({}, NAV_ROUTE, { vfr: true }),
    facilities: at([
      { type: 1, freqMHz: 123.125, name: "ARR ATIS" },
      { type: 1, freqMHz: 123.13, name: "DEP ATIS" },
      { type: 8, freqMHz: 120.4, name: "APPROACH" },
      { type: 6, freqMHz: 135.15, name: "TOWER" },
      { type: 3, freqMHz: 135.155, name: "LANGEN INFORMATION" },
    ]),
  });
  await poll(t.s);
  assert.deepEqual(comEvents(t.all), [
    ["K:COM2_RADIO_SET_HZ", 123130000],
    ["K:COM2_STBY_RADIO_SET_HZ", 121500000],
    ["K:COM_RADIO_SET_HZ", 135155000],
    ["K:COM_STBY_RADIO_SET_HZ", 120400000],
  ]);
  assert.deepEqual(
    plain(t.s.setupLines.get()).filter(
      (l) => /^COM\d /.test(l) && !l.includes(" receive "),
    ),
    [
      "COM2 departure ATIS 123.130: EDAA's, of the sim's airport data",
      "COM2 standby guard 121.500",
      "COM1 Tower 135.155: EDAA's, of the sim's airport data",
      "COM1 standby Approach 120.400: EDAA's, of the sim's airport data",
    ],
  );
});

test("Sender: COM1's standby behind the Tower is the FIS first on a VFR route, the Approach first on an IFR one", async () => {
  const APP = { type: 8, freqMHz: 120.4, name: "APPROACH" };
  const TWR = { type: 6, freqMHz: 118.1, name: "TOWER" };
  const FSS = { type: 11, freqMHz: 124.4, name: "" };
  const of = ": EDAA's, of the sim's airport data";
  for (const [frequencies, vfr, line] of [
    [[APP, FSS, TWR], true, "COM1 standby FIS 124.400" + of],
    [[APP, FSS, TWR], false, "COM1 standby Approach 120.400" + of],
    // A field's "Info" isn't a FIS, nor is an ATIS named INFORMATION.
    [
      [
        { type: 3, freqMHz: 123.5, name: "INGOLSTADT INFO" },
        { type: 1, freqMHz: 125.9, name: "INFORMATION ATIS" },
        TWR,
      ],
      true,
      "COM1 standby Unicom 123.500" + of,
    ],
    // The FIS on the active, a UK AFIS's own: the next FIS.
    [
      [
        { type: 3, freqMHz: 123.5, name: "WELLESBOURNE INFORMATION" },
        { type: 11, freqMHz: 124.6, name: "LONDON INFORMATION" },
      ],
      true,
      "COM1 standby FIS 124.600: EDAA's LONDON INFORMATION, of the sim's airport data",
    ],
    // A US FSS named RADIO isn't a FIS.
    [
      [{ type: 11, freqMHz: 122.2, name: "MCALESTER RADIO" }, APP, TWR],
      true,
      "COM1 standby Approach 120.400" + of,
    ],
    // Without a Tower, the field's own station goes active, not a FIS
    // listed before it, which goes on standby.
    [
      [
        { type: 3, freqMHz: 126.3, name: "POZNAN INFORMATION" },
        { type: 3, freqMHz: 123.5, name: "XYZ RADIO" },
      ],
      true,
      "COM1 standby FIS 126.300: EDAA's POZNAN INFORMATION, of the sim's airport data",
    ],
  ]) {
    const box = {
      route: Object.assign({}, NAV_ROUTE, { vfr }),
      facilities: [
        Object.assign(simFac("A", "EDAA", 50, 7), { frequencies }),
      ].concat(NAV_FACILITIES.slice(1)),
    };
    const { s } = cockpitSender(box);
    await poll(s);
    assert.deepEqual(
      plain(s.setupLines.get()).filter((l) => l.startsWith("COM1 standby")),
      [line],
      JSON.stringify([frequencies, vfr]),
    );
  }
});

test("Sender: a save again with only the rules changed in SkyDemon says so, of COM1's standby too", async () => {
  const box = {
    route: NAV_ROUTE,
    facilities: [
      Object.assign(simFac("A", "EDAA", 50, 7), {
        frequencies: [
          { type: 8, freqMHz: 120.4, name: "APPROACH" },
          { type: 11, freqMHz: 124.4, name: "" },
          { type: 6, freqMHz: 118.1, name: "TOWER" },
        ],
      }),
    ].concat(NAV_FACILITIES.slice(1)),
  };
  const { s, values } = cockpitSender(box);
  await poll(s);
  assert.equal(values["COM STANDBY FREQUENCY:1"], 124.4);
  box.route = Object.assign(navSavedAgain(1, 20), { vfr: false });
  await poll(s);
  await settle();
  assert.equal(values["COM STANDBY FREQUENCY:1"], 120.4);
  assert.ok(
    s.setupLines
      .get()
      .includes(
        "COM1 standby Approach 120.400: EDAA's, of the sim's airport data, changed in SkyDemon",
      ),
    s.setupLines.get().join("\n"),
  );
  assert.match(
    s.setupStatus.get(),
    /^Cockpit set again 01:00Z \(changed in SkyDemon\)/,
  );

  // The rules and the ATIS changed: COM alone on the summary, still
  // SkyDemon's.
  const frequencies = [
    { type: 1, freqMHz: 123.13, name: "ATIS" },
    { type: 8, freqMHz: 120.4, name: "APPROACH" },
    { type: 11, freqMHz: 124.4, name: "" },
    { type: 6, freqMHz: 118.1, name: "TOWER" },
  ];
  const both = {
    route: NAV_ROUTE,
    facilities: [
      Object.assign(simFac("A", "EDAA", 50, 7), { frequencies }),
    ].concat(NAV_FACILITIES.slice(1)),
  };
  const t = cockpitSender(both);
  await poll(t.s);
  frequencies.shift();
  both.route = Object.assign(navSavedAgain(1, 20), { vfr: false });
  await poll(t.s);
  await settle();
  assert.equal(
    t.s.setupStatus.get(),
    "Cockpit set again 01:00Z (changed in SkyDemon): COM GUARD",
  );
  assert.deepEqual(
    plain(t.s.setupLines.get()).filter((l) => l.startsWith("COM")),
    [
      "COM2 guard 121.500, changed in the sim",
      "COM1 standby Approach 120.400: EDAA's, of the sim's airport data, changed in SkyDemon",
    ],
  );
});

test("Sender: without an ATIS, guard goes on COM2's active also where its standby holds guard already, left as it is", async () => {
  const box = {
    route: NAV_ROUTE,
    facilities: [
      Object.assign(simFac("A", "EDAA", 50, 7), {
        frequencies: [{ type: 6, freqMHz: 118.1, name: "TOWER" }],
      }),
    ].concat(NAV_FACILITIES.slice(1)),
  };
  const { s, all, values } = cockpitSender(box, {
    "COM ACTIVE FREQUENCY:2": 124.325,
    "COM STANDBY FREQUENCY:2": 121.5,
  });
  await poll(s);
  assert.deepEqual(
    comEvents(all).filter(([e]) => /^K:COM2_/.test(e)),
    [["K:COM2_RADIO_SET_HZ", 121500000]],
  );
  assert.equal(values["COM ACTIVE FREQUENCY:2"], 121.5);
  assert.equal(values["COM STANDBY FREQUENCY:2"], 121.5);
  assert.deepEqual(
    plain(s.setupLines.get()).filter(
      (l) => l.startsWith("COM2") && !l.includes(" receive "),
    ),
    [
      "COM2 guard 121.500",
      "COM2 standby not set: no ATIS in the sim's airport data",
    ],
  );
  assert.match(s.setupStatus.get(), /, COM TWR\/GUARD, /);
  assert.deepEqual(
    Object.keys(values).filter((k) => /^[KH]:/.test(k)),
    [],
  );
});

test("Sender: a save again leaves COM2's active the pilot tuned, as the ATIS went from the sim's data, and its standby", async () => {
  const frequencies = [
    { type: 1, freqMHz: 123.13, name: "ATIS" },
    { type: 6, freqMHz: 118.1, name: "TOWER" },
  ];
  const box = {
    route: NAV_ROUTE,
    facilities: [
      Object.assign(simFac("A", "EDAA", 50, 7), { frequencies }),
    ].concat(NAV_FACILITIES.slice(1)),
  };
  const { s, all, values } = cockpitSender(box);
  await poll(s);
  assert.equal(values["COM ACTIVE FREQUENCY:2"], 123.13);
  assert.equal(values["COM STANDBY FREQUENCY:2"], 121.5);
  values["COM ACTIVE FREQUENCY:2"] = 119.0;
  frequencies.shift();
  all.length = 0;
  box.route = navSavedAgain(1, 20);
  await poll(s);
  await settle();
  assert.deepEqual(
    comEvents(all).filter(([e]) => /^K:COM2_/.test(e)),
    [],
  );
  assert.equal(values["COM ACTIVE FREQUENCY:2"], 119.0);
  assert.equal(values["COM STANDBY FREQUENCY:2"], 121.5);
  assert.deepEqual(
    plain(s.setupLines.get()).filter((l) => l.startsWith("COM2")),
    ["COM2 119.000 stays, not set to 121.500: you changed it after the set-up"],
  );
});

test("Sender: a save again that sets only what the sim's airport data changed says so on the status line", async () => {
  const frequencies = [
    { type: 1, freqMHz: 123.13, name: "ATIS" },
    { type: 6, freqMHz: 118.1, name: "TOWER" },
  ];
  const box = {
    route: NAV_ROUTE,
    facilities: [
      Object.assign(simFac("A", "EDAA", 50, 7), { frequencies }),
    ].concat(NAV_FACILITIES.slice(1)),
  };
  const { s, all, values } = cockpitSender(box);
  await poll(s);
  frequencies.shift();
  all.length = 0;
  box.route = navSavedAgain(1, 20);
  await poll(s);
  await settle();
  assert.deepEqual(
    comEvents(all).filter(([e]) => /^K:COM2_/.test(e)),
    [["K:COM2_RADIO_SET_HZ", 121500000]],
  );
  assert.equal(values["COM ACTIVE FREQUENCY:2"], 121.5);
  assert.equal(
    s.setupStatus.get(),
    "Cockpit set again 01:00Z (changed in the sim): COM GUARD",
  );
  assert.deepEqual(plain(s.setupLines.get()), [
    "COM2 guard 121.500, changed in the sim",
  ]);
});

test("Sender: a save again's status line says the sim's data changed by what it set again alone, as the route plugin's", async () => {
  const run = async (before, level) => {
    const frequencies = [
      { type: 1, freqMHz: 123.13, name: "ATIS" },
      { type: 6, freqMHz: 118.1, name: "TOWER" },
    ];
    const box = {
      route: NAV_ROUTE,
      facilities: [
        Object.assign(simFac("A", "EDAA", 50, 7), { frequencies }),
      ].concat(NAV_FACILITIES.slice(1)),
    };
    const t = cockpitSender(box);
    await poll(t.s);
    before(t.values);
    frequencies.shift();
    box.route = navSavedAgain(1, 20);
    box.route.points = box.route.points.map((p) =>
      p.levelFt ? Object.assign({}, p, { levelFt: level }) : p,
    );
    await poll(t.s);
    await settle();
    return t;
  };
  // The altitude kept as the pilot's, guard set: of the sim's data.
  const alt = await run((v) => {
    v["AUTOPILOT ALTITUDE LOCK VAR:1"] = 6000;
  }, 5500);
  assert.equal(
    alt.s.setupStatus.get(),
    "Cockpit set again 01:00Z (changed in the sim): COM GUARD",
  );
  assert.deepEqual(plain(alt.s.setupLines.get()), [
    "COM2 guard 121.500, changed in the sim",
    "ALT 6000 stays, not set to 5500: you changed it after the set-up",
  ]);
  // COM2 alone, kept as the pilot's: nothing set again, of SkyDemon's.
  const com = await run((v) => {
    v["COM ACTIVE FREQUENCY:2"] = 119.0;
  }, 4500);
  assert.equal(
    com.s.setupStatus.get(),
    "Cockpit set again 01:00Z (changed in SkyDemon): nothing set",
  );
  assert.deepEqual(plain(com.s.setupLines.get()), [
    "COM2 119.000 stays, not set to 121.500: you changed it after the set-up",
  ]);
});

test("Sender: a save again that sets only a COM standby, which the summary doesn't name, says nothing set, as the route plugin's", async () => {
  const frequencies = [
    { type: 1, freqMHz: 123.13, name: "ATIS" },
    { type: 7, freqMHz: 121.855, name: "DELIVERY" },
    { type: 5, freqMHz: 121.9, name: "GROUND" },
  ];
  const box = {
    route: NAV_ROUTE,
    facilities: [
      Object.assign(simFac("A", "EDAA", 50, 7), { frequencies }),
    ].concat(NAV_FACILITIES.slice(1)),
  };
  const { s, all, values } = cockpitSender(box);
  await poll(s);
  frequencies[2] = { type: 5, freqMHz: 121.8, name: "GROUND" };
  all.length = 0;
  box.route = navSavedAgain(1, 20);
  await poll(s);
  await settle();
  assert.deepEqual(comEvents(all), [["K:COM_STBY_RADIO_SET_HZ", 121800000]]);
  assert.equal(values["COM STANDBY FREQUENCY:1"], 121.8);
  assert.deepEqual(plain(s.setupLines.get()), [
    "COM1 standby Ground 121.800: EDAA's, of the sim's airport data, changed in the sim",
  ]);
  assert.equal(
    s.setupStatus.get(),
    "Cockpit set again 01:00Z (changed in SkyDemon): nothing set",
  );
});

test("Sender: a save again's read again tells the cause as the save again did", async () => {
  for (const vfr of [true, false]) {
    const frequencies = [
      { type: 1, freqMHz: 123.13, name: "ATIS" },
      { type: 8, freqMHz: 120.4, name: "APPROACH" },
      { type: 11, freqMHz: 124.4, name: "" },
      { type: 6, freqMHz: 118.1, name: "TOWER" },
    ];
    const box = {
      route: NAV_ROUTE,
      caught: {},
      timers: [15000, 1000, 2000],
      facilities: [
        Object.assign(simFac("A", "EDAA", 50, 7), { frequencies }),
      ].concat(NAV_FACILITIES.slice(1)),
    };
    const { s, values } = cockpitSender(box);
    await poll(s);
    delete box.caught[10000];
    // Guard not taken at first, as the radio boots: set again by the
    // read again.
    firstSet(values, "K:COM2_RADIO_SET_HZ", () => {});
    frequencies.shift();
    box.route = Object.assign(navSavedAgain(1, 20), { vfr });
    await poll(s);
    await settle();
    const cause = vfr ? "(changed in the sim)" : "(changed in SkyDemon)";
    assert.equal(
      s.setupStatus.get(),
      "Cockpit set again 01:00Z " + cause + ": not taken: COM2",
    );
    // Read again, set again, and read once more.
    for (let i = 0; i < 2 && box.caught[10000]; i++) {
      const next = box.caught[10000];
      delete box.caught[10000];
      next();
      await settle();
    }
    assert.equal(values["COM ACTIVE FREQUENCY:2"], 121.5);
    assert.equal(
      s.setupStatus.get(),
      "Cockpit set again 01:00Z " + cause + ": COM GUARD",
    );
  }
});

test("Sender: a tap on Send after the ATIS went from the sim's data puts guard on COM2's active, its standby left", async () => {
  const frequencies = [
    { type: 1, freqMHz: 123.13, name: "ATIS" },
    { type: 6, freqMHz: 118.1, name: "TOWER" },
  ];
  const box = {
    route: NAV_ROUTE,
    facilities: [
      Object.assign(simFac("A", "EDAA", 50, 7), { frequencies }),
    ].concat(NAV_FACILITIES.slice(1)),
  };
  const { s, all, values } = cockpitSender(box);
  await poll(s);
  assert.equal(values["COM ACTIVE FREQUENCY:2"], 123.13);
  assert.equal(values["COM STANDBY FREQUENCY:2"], 121.5);
  frequencies.shift();
  all.length = 0;
  s.sendNewest();
  await settle();
  assert.deepEqual(
    comEvents(all).filter(([e]) => /^K:COM2_/.test(e)),
    [["K:COM2_RADIO_SET_HZ", 121500000]],
  );
  assert.equal(values["COM ACTIVE FREQUENCY:2"], 121.5);
  assert.equal(values["COM STANDBY FREQUENCY:2"], 121.5);
});

test("Sender: each COM radio's receive on by its audio panel's button, the mic's radio too, never off", async () => {
  /** The receive and transmit events of all. */
  const receives = (all) =>
    plain(all).filter(([event]) => /RECEIVE|TRANSMIT/.test(event));
  // The mic on COM1, its button off, as a GMA 340 after the pilot
  // deselected it, COM RECEIVE on while it transmits: sent and taken,
  // the transmitter left as it is.
  {
    const box = { route: NAV_ROUTE };
    const { s, all, values } = cockpitSender(box, {
      "COM TRANSMIT:1": 1,
      "COM RECEIVE:1": 1,
      "COM RECEIVE EX1:1": 0,
      "COM RECEIVE EX1:2": 1,
    });
    await poll(s);
    assert.deepEqual(receives(all), [["K:COM1_RECEIVE_SELECT", 1]]);
    assert.equal(values["COM RECEIVE EX1:1"], 1);
    assert.equal(values["COM TRANSMIT:1"], 1);
    const lines = plain(s.setupLines.get());
    assert.ok(lines.includes("COM1 receive on"), lines.join("\n"));
    assert.ok(lines.includes("COM2 receive on"), lines.join("\n"));
  }
  // The mic on COM1, its button on: not sent, as an aircraft may take
  // it as a toggle, but taken.
  {
    const box = { route: NAV_ROUTE };
    const { s, all } = cockpitSender(box, {
      "COM TRANSMIT:1": 1,
      "COM RECEIVE EX1:1": 1,
    });
    await poll(s);
    assert.deepEqual(receives(all), [["K:COM2_RECEIVE_SELECT", 1]]);
    assert.ok(plain(s.setupLines.get()).includes("COM1 receive on"));
  }
  // EX1 not read: by COM RECEIVE, as the fallback reads it.
  {
    const box = { route: NAV_ROUTE };
    const { s, all } = cockpitSender(box, {
      "COM RECEIVE EX1:2": NaN,
      "COM RECEIVE:2": 1,
    });
    await poll(s);
    assert.deepEqual(receives(all), [["K:COM1_RECEIVE_SELECT", 1]]);
  }
  // EX1 not read, the mic on COM1: by COM RECEIVE alone, off sent and
  // taken, on, as it reads while the radio transmits, not sent.
  for (const [rx, want] of [
    [0, [["K:COM1_RECEIVE_SELECT", 1]]],
    [1, []],
  ]) {
    const box = { route: NAV_ROUTE };
    const { s, all, values } = cockpitSender(box, {
      "COM TRANSMIT:1": 1,
      "COM RECEIVE EX1:1": NaN,
      "COM RECEIVE:1": rx,
      "COM RECEIVE EX1:2": 1,
    });
    await poll(s);
    assert.deepEqual(receives(all), want, "COM RECEIVE:1 " + rx);
    // Read back by the fallback, which the key event set.
    assert.equal(values["COM RECEIVE:1"], 1);
    assert.ok(Number.isNaN(values["COM RECEIVE EX1:1"]));
    assert.equal(values["COM TRANSMIT:1"], 1);
    assert.ok(plain(s.setupLines.get()).includes("COM1 receive on"));
  }
});

test("Sender: the route plugin's cockpit set-up, as SkyDemonConnect hands it on, is on the page while it loads the routes", async () => {
  const done =
    "Cockpit set: ALT 4500, HDG 093\nAutopilot altitude 4,500 ft: the route's first leg\nADF not set: no ADF";
  const box = {
    route: Object.assign({}, NAV_ROUTE, { cockpitSetupDone: done }),
    g1000: true,
    avionics: "G3000",
  };
  const { s, all } = cockpitSender(box);
  await poll(s);
  // The app sets nothing itself.
  assert.deepEqual(box.sent, []);
  assert.deepEqual(plain(all), []);
  assert.equal(
    s.setupStatus.get(),
    "The G3000: Cockpit set 01:00Z: ALT 4500, HDG 093",
  );
  assert.deepEqual(plain(s.setupLines.get()), [
    "Autopilot altitude 4,500 ft: the route's first leg",
    "ADF not set: no ADF",
  ]);
  // A newer route keeps it, and so does an answer without one, as the
  // route is deleted: it is of the flight.
  box.route = Object.assign({}, box.route, { id: "n2" });
  await poll(s);
  box.fetch = () =>
    Promise.resolve({
      ok: false,
      status: 404,
      headers: { get: (h) => (h === "Skydemonconnect-G1000" ? "G3000" : null) },
      text: () =>
        Promise.resolve(
          JSON.stringify({
            reason: "",
            cockpitSetup: true,
            cockpitSetupDone: done,
          }),
        ),
    });
  await poll(s);
  assert.equal(
    s.setupStatus.get(),
    "The G3000: Cockpit set 01:00Z: ALT 4500, HDG 093",
  );
  delete box.fetch;
  await poll(s);
  assert.equal(
    s.setupStatus.get(),
    "The G3000: Cockpit set 01:00Z: ALT 4500, HDG 093",
  );
  // Also once the plugin gave up a newer route for good, as
  // SkyDemonConnect then drops it with the plugin's header: until the
  // flight ends.
  box.route = Object.assign({}, NAV_ROUTE, { id: "n2" });
  box.g1000 = false;
  await poll(s);
  assert.deepEqual(box.sent, []);
  assert.equal(
    s.setupStatus.get(),
    "The G3000: Cockpit set 01:00Z: ALT 4500, HDG 093",
  );
  assert.notDeepEqual(plain(s.setupLines.get()), []);
  // Gone once the flight is left.
  box.state = 1;
  await poll(s);
  assert.equal(s.setupStatus.get(), "");
  assert.deepEqual(plain(s.setupLines.get()), []);
  // And as the plugin, still loading the routes, says nothing done: it
  // started over.
  box.state = 3;
  box.g1000 = true;
  box.route = Object.assign({}, NAV_ROUTE, { cockpitSetupDone: done });
  await poll(s);
  assert.notEqual(s.setupStatus.get(), "");
  box.route = NAV_ROUTE;
  await poll(s);
  assert.equal(s.setupStatus.get(), "");

  // Nor without the plugin: the app then sets up the cockpit itself.
  const alone = {
    route: Object.assign({}, NAV_ROUTE, { cockpitSetupDone: done }),
  };
  const t = cockpitSender(alone);
  await poll(t.s);
  assert.equal(alone.sent.length, 1);
  assert.match(
    t.s.setupStatus.get(),
    /^Cockpit set 01:00Z: ALT 4500, HDG\/CRS 093/,
  );
  await poll(t.s);
  assert.match(
    t.s.setupStatus.get(),
    /^Cockpit set 01:00Z: ALT 4500, HDG\/CRS 093/,
  );
});

test("Sender: off by SkyDemonConnect's switch, as its answers tell, the app sets up nothing", async () => {
  const box = { route: Object.assign({}, NAV_ROUTE, { cockpitSetup: false }) };
  const { s, all, values, logged } = cockpitSender(box);
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.deepEqual(plain(all), []);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], undefined);
  assert.equal(s.setupSwitch.on.get(), false);
  assert.equal(s.setupStatus.get(), "");
  assert.match(logged.log.join("\n"), /cockpit not set up: it is off/);

  // Also without a route.
  const none = { route: null };
  const t = cockpitSender(none);
  none.fetch = () =>
    Promise.resolve({
      ok: false,
      status: 404,
      headers: { get: () => null },
      text: () => Promise.resolve('{"reason":"","cockpitSetup":false}\n'),
    });
  await poll(t.s);
  assert.equal(t.s.setupSwitch.on.get(), false);
  assert.equal(t.s.setup.on, false);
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
  assert.deepEqual(check(), [
    "the aircraft holds 70.0 L of fuel, SkyDemon plans 75.7 L",
  ]);
  // More than planned, by more than 2 %.
  values["FUEL TANK LEFT MAIN QUANTITY"] = 10.3;
  assert.deepEqual(check(), []);
  values["FUEL TANK LEFT MAIN QUANTITY"] = 11;
  assert.equal(check().length, 1);
  values["FUEL TANK LEFT MAIN QUANTITY"] = 10;
  // The payload of the stations planned, all together.
  values["PAYLOAD STATION WEIGHT:2"] = 0;
  assert.deepEqual(check(), ["payload 80 kg, SkyDemon plans 160 kg"]);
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

// NAV_FACILITIES with EDBB, NAV_ROUTE's destination, of an ATIS for
// arrivals and its Approach, for the arrival presets.
const ARRIVAL_FACILITIES = NAV_FACILITIES.map((f) =>
  f.icaoStruct.id === "EDBB"
    ? Object.assign({}, f, {
        frequencies: [
          { type: 1, freqMHz: 126.405, name: "ARRIVAL ATIS" },
          { type: 8, freqMHz: 120.855, name: "APPROACH" },
        ],
      })
    : f,
);

// In flight at 50° N, 7° E, NAV_ROUTE's start, 39 NM from EDBB.
const EN_ROUTE = {
  "SIM ON GROUND": 0,
  "GROUND VELOCITY": 110,
  "ENG COMBUSTION:1": 1,
  "BRAKE PARKING POSITION": 0,
};

// What NAV_ROUTE's arrival presets set at EDBB, of ARRIVAL_FACILITIES.
const ARRIVAL_LINE =
  "Arrival EDBB: COM1 standby Approach 120.855, COM2 standby arrival ATIS 126.405";

/**
 * The notifications of the arrival presets s shows from now on,
 * [description, style], in order.
 */
function notified(s) {
  const out = [];
  const add = s.notifications.addNotification;
  s.notifications.addNotification = (n) => {
    if (n.description.includes("Arrival ")) {
      out.push([n.description, n.style]);
    }
    return add(n);
  };
  return out;
}

// NAV_ROUTE on to EDBB at 9° E, 77 NM long, and the sim's facilities of
// it: 30 NM, not the departure, decides from 8.1° E on, 34.7 NM out.
const FAR_ROUTE = Object.assign({}, NAV_ROUTE, {
  points: NAV_ROUTE.points.map((p, i) =>
    i === 4 ? Object.assign({}, p, { lon: 9 }) : p,
  ),
});
const FAR_FACILITIES = ARRIVAL_FACILITIES.map((f) =>
  f.icaoStruct.id === "EDBB" ? Object.assign({}, f, { lon: 9 }) : f,
);

test("Sender: arrival presets in flight within 30 NM of the destination, once, an EFB notification", async () => {
  const box = { route: FAR_ROUTE, facilities: FAR_FACILITIES };
  const { s, all, values, notes } = cockpitSender(
    box,
    Object.assign({}, EN_ROUTE, { "PLANE LONGITUDE": 8.196 }),
  );
  const styles = notified(s);
  // 31 NM out, nearer the destination than the departure: nothing.
  await poll(s);
  await poll(s);
  assert.deepEqual(plain(all), []);

  // 29 NM out: the standby frequencies only.
  values["PLANE LONGITUDE"] = 8.248;
  await poll(s);
  assert.deepEqual(plain(all), [
    ["K:COM_STBY_RADIO_SET_HZ", 120855000],
    ["K:COM2_STBY_RADIO_SET_HZ", 126405000],
  ]);
  assert.deepEqual(
    notes.filter((n) => n.startsWith("Arrival")),
    [ARRIVAL_LINE],
  );
  assert.deepEqual(styles, [[ARRIVAL_LINE, "info"]]);
  // On the page as what the set-up did, which set nothing at the start,
  // green, and in the log.
  assert.equal(s.setupStatus.get(), ARRIVAL_LINE);
  assert.equal(s.setupWarn, false);
  assert.match(s.routeUrl(), /&setup=Arrival%20EDBB%3A%20COM1/);

  // Once.
  values["PLANE LONGITUDE"] = 8.8;
  await poll(s);
  assert.equal(all.length, 2);
  assert.equal(notes.filter((n) => n.startsWith("Arrival")).length, 1);
});

test("Sender: arrival presets after what the app's set-up did, last among its lines", async () => {
  const box = { route: NAV_ROUTE, facilities: ARRIVAL_FACILITIES };
  const { s, all } = cockpitSender(
    box,
    Object.assign({ "PLANE LONGITUDE": 7.7 }, EN_ROUTE),
  );
  s.showSetup(
    "Cockpit set 01:00Z: ALT 4500",
    ["Autopilot altitude 4,500 ft"],
    "r",
  );
  // Not at the flight's first answer, as a route plugin may not have asked
  // yet.
  await poll(s);
  assert.deepEqual(plain(all), []);
  await poll(s);
  assert.equal(all.length, 2);
  assert.deepEqual(plain(s.setupLines.get()), [
    "Autopilot altitude 4,500 ft",
    ARRIVAL_LINE,
  ]);
  assert.equal(s.setupWarn, false);

  // Not taken: amber.
  const not = cockpitSender(
    { route: NAV_ROUTE, facilities: ARRIVAL_FACILITIES },
    Object.assign({ "PLANE LONGITUDE": 7.7 }, EN_ROUTE),
    ["K:COM_STBY_RADIO_SET_HZ"],
  );
  not.s.showSetup(
    "Cockpit set 01:00Z: ALT 4500",
    ["Autopilot altitude 4,500 ft"],
    "r",
  );
  await poll(not.s);
  await poll(not.s);
  assert.equal(not.s.setupStatus.get(), "Cockpit set 01:00Z: ALT 4500");
  assert.equal(not.s.setupLines.get().length, 2);
  assert.equal(not.s.setupWarn, true);
});

test("Sender: arrival presets of a route saved again in flight, on their own on the page, amber where not taken", async () => {
  const box = { route: NAV_ROUTE, facilities: ARRIVAL_FACILITIES };
  const { s, all } = cockpitSender(
    box,
    Object.assign({ "PLANE LONGITUDE": 7.7 }, EN_ROUTE),
    ["K:COM2_STBY_RADIO_SET_HZ"],
  );
  s.showSetup(
    "Cockpit set 01:00Z: ALT 4500",
    ["Autopilot altitude 4,500 ft"],
    "r",
  );
  const styles = notified(s);
  await poll(s);
  // Saved again in flight: the set-up's lines go with the route before,
  // the arrival's line shows on its own.
  box.route = Object.assign({}, NAV_ROUTE, { id: "r2", savedAt: 3000000 });
  await poll(s);
  assert.equal(all.length, 2);
  const line = ARRIVAL_LINE + " not taken by this aircraft";
  assert.equal(s.setupStatus.get(), line);
  assert.deepEqual(plain(s.setupLines.get()), []);
  assert.equal(s.setupShownFor, "r2");
  assert.equal(s.setupWarn, true);
  assert.deepEqual(styles, [[line, "warning"]]);
});

test("Sender: no arrival presets while it waits to see whether a route plugin loads the route", async () => {
  const box = { route: NAV_ROUTE, facilities: ARRIVAL_FACILITIES };
  const { s, all, clock } = cockpitSender(
    box,
    Object.assign({ "PLANE LONGITUDE": 7.7 }, EN_ROUTE),
  );
  await poll(s);
  s.settleUntil = clock.now + 60000;
  await poll(s);
  await poll(s);
  assert.deepEqual(plain(all), []);
  s.settleUntil = 0;
  await poll(s);
  assert.equal(all.length, 2);
});

test("Sender: arrival presets are the route plugin's where it loads the routes, its line notified", async () => {
  const box = {
    route: NAV_ROUTE,
    facilities: ARRIVAL_FACILITIES,
    g1000: true,
    avionics: "G3000",
  };
  const { s, all, notes } = cockpitSender(
    box,
    Object.assign({ "PLANE LONGITUDE": 7.7 }, EN_ROUTE),
  );
  await poll(s);
  await poll(s);
  await poll(s);
  assert.deepEqual(plain(all), []);
  assert.deepEqual(notes, []);

  // The route plugin's, as SkyDemonConnect hands it on: once.
  box.route = Object.assign({}, NAV_ROUTE, {
    cockpitSetupState: ARRIVAL_LINE,
  });
  await poll(s);
  await poll(s);
  box.route = Object.assign({}, NAV_ROUTE, {
    cockpitSetupDone: "Cockpit set: ALT 4500\n" + ARRIVAL_LINE,
  });
  await poll(s);
  assert.deepEqual(notes, ["The G3000: " + ARRIVAL_LINE]);
  assert.deepEqual(plain(all), []);

  // A warning where not taken; one changed meanwhile is taken.
  const styles = notified(s);
  for (const line of [
    "Arrival EDCC: COM1 standby Tower 119.300: changed to 121.900 meanwhile",
    "Arrival EDDD: COM1 standby Tower 118.100 not taken by this aircraft",
  ]) {
    box.route = Object.assign({}, NAV_ROUTE, {
      cockpitSetupDone: "Cockpit set: ALT 4500\n" + line,
    });
    await poll(s);
  }
  assert.deepEqual(styles, [
    [
      "The G3000: Arrival EDCC: COM1 standby Tower 119.300: changed to 121.900 meanwhile",
      "info",
    ],
    [
      "The G3000: Arrival EDDD: COM1 standby Tower 118.100 not taken by this aircraft",
      "warning",
    ],
  ]);
});

test("Sender: no arrival presets with the set-up off, nor on the ground", async () => {
  const box = {
    route: Object.assign({}, NAV_ROUTE, { cockpitSetup: false }),
    facilities: ARRIVAL_FACILITIES,
  };
  const { s, all, values } = cockpitSender(
    box,
    Object.assign({ "PLANE LONGITUDE": 7.7 }, EN_ROUTE),
  );
  await poll(s);
  await poll(s);
  assert.deepEqual(plain(all), []);
  // On again, but on the ground: none; airborne again, preset.
  box.route = NAV_ROUTE;
  values["SIM ON GROUND"] = 1;
  await poll(s);
  await poll(s);
  assert.deepEqual(plain(all), []);
  values["SIM ON GROUND"] = 0;
  await poll(s);
  assert.equal(all.length, 2);
});

test("Sender: taxiing out, the fuel and payload are checked once a flight, also with the set-up off", async () => {
  const box = { route: Object.assign({}, NAV_ROUTE, { cockpitSetup: false }) };
  const { s, values, notes, logged } = cockpitSender(box);
  await poll(s);
  const warn =
    "Before takeoff: the aircraft holds 0.0 L of fuel, SkyDemon plans 75.7 L; payload 0 kg, SkyDemon plans 160 kg";
  // Standing or slow, nothing.
  s.checkTaxi();
  values["GROUND VELOCITY"] = 5;
  s.checkTaxi();
  assert.equal(s.taxiStatus.get(), "");
  values["GROUND VELOCITY"] = 8;
  s.checkTaxi();
  assert.equal(s.taxiStatus.get(), warn);
  assert.equal(notes[notes.length - 1], warn);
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

test("Sender: the live log's tick checks the fuel and payload taxiing out", () => {
  const box = { route: null, timers: [] };
  const { s } = routeSender(box);
  let checked = 0;
  s.checkTaxi = () => checked++;
  s.tick();
  assert.equal(checked, 1);
});

test("Sender: the route's first point, no airport, is no navaid of the set-up, as for the route plugin", async () => {
  const box = {
    route: Object.assign({}, NAV_ROUTE, {
      points: [{ lat: 50, lon: 7.05, type: "RadioAid" }].concat(
        NAV_ROUTE.points.slice(1),
      ),
    }),
    facilities: NAV_FACILITIES.concat([
      Object.assign(simFac("V", "STA", 50, 7.05), { freqMHz: 113.5, type: 1 }),
    ]),
  };
  const { s, all } = cockpitSender(box);
  await poll(s);
  assert.ok(
    plain(all).some(
      ([event, v]) => event === "K:NAV1_RADIO_SET_HZ" && v === 115000000,
    ),
  );
  assert.ok(
    s.setupLines
      .get()
      .includes(
        "COM frequencies of the departure not set: no airport at the route's start in the sim",
      ),
  );
});

// NAV_ROUTE with its start at EDAA by its code, as SkyDemonConnect
// finds it among the sim's airports, and the sim's EDAA by its ICAO as
// MSFS has an airport's, without region, for a lookup by its code.
const CODE_ROUTE = Object.assign({}, NAV_ROUTE, {
  airports: ["EDAA", "", "", "", ""],
});
const EDAA_BY_CODE = Object.assign({}, NAV_FACILITIES[0], {
  icao: "A      EDAA ",
});

/**
 * cockpitSender's of box, whose sim's airport searches find none the
 * first box.misses times, its lookups of an airport by its code get no
 * answer the first box.codeHangs times, and its airport search number box.holdAt,
 * from 1, waits for box.release, a promise: each as the sim may right
 * after it loaded a flight. box.searches counts the airport searches.
 */
function missingSender(box) {
  box.misses = box.misses || 0;
  box.codeHangs = box.codeHangs || 0;
  box.searches = 0;
  const t = cockpitSender(box);
  const loader = t.s.facLoader;
  const start = loader.startNearestSearchSession;
  loader.startNearestSearchSession = (search) =>
    start(search).then((session) => ({
      searchNearest: (...a) => {
        if (search !== SEARCH.Airport) {
          return session.searchNearest(...a);
        }
        box.searches++;
        const held =
          box.searches === box.holdAt ? box.release : Promise.resolve();
        return held.then(() => {
          if (box.misses > 0) {
            box.misses--;
            return { added: [], removed: [] };
          }
          return session.searchNearest(...a);
        });
      },
    }));
  const get = loader.getFacility;
  loader.getFacility = (type, icao) => {
    if (icao.startsWith("A      ") && box.codeHangs > 0) {
      box.codeHangs--;
      return new Promise(() => {});
    }
    return get(type, icao);
  };
  return t;
}

/** The COM radios' key events of all, of their frequencies. */
function comEvents(all) {
  return plain(all).filter(([event]) => /^K:COM.*_HZ$/.test(event));
}

const COM_EVENTS = [
  ["K:COM2_RADIO_SET_HZ", 123130000],
  ["K:COM2_STBY_RADIO_SET_HZ", 121500000],
  ["K:COM_RADIO_SET_HZ", 121855000],
  ["K:COM_STBY_RADIO_SET_HZ", 121900000],
];

// The COM radios' frequencies set without the departure: COM2's active
// on guard alone.
const GUARD_ONLY = [["K:COM2_RADIO_SET_HZ", 121500000]];

test("Sender: the airport at the route's start that the sim's search missed is found by its code, sent and set up with it", async () => {
  const box = {
    route: CODE_ROUTE,
    misses: 1,
    facilities: [EDAA_BY_CODE].concat(NAV_FACILITIES.slice(1)),
  };
  const { s, all, logged } = missingSender(box);
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.deepEqual(plain(box.sent[0].departureAirport), { id: "EDAA" });
  assert.equal(s.status.get(), "Handed to the avionics at 01:00Z");
  assert.ok(
    logged.log.includes(
      "[SkyDemonConnect] point 1 (Aerodrome): no airport within 1 NM by" +
        " the sim's search, EDAA by its code",
    ),
  );
  assert.deepEqual(comEvents(all), COM_EVENTS);
});

test("Sender: a set-up of a route whose lookups found no airport at its start finds it by its code", async () => {
  // The sim answers neither the route's lookup by its code nor the one
  // again 30 s later within 10 s, as it still loads the flight.
  const box = {
    route: CODE_ROUTE,
    misses: Infinity,
    codeHangs: 2,
    facilities: [EDAA_BY_CODE].concat(NAV_FACILITIES.slice(1)),
    timers: [15000, 1000, 2000, 10000],
  };
  const { s, all, logged, clock } = missingSender(box);
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.equal(box.sent[0].departureAirport, undefined);
  assert.equal(
    s.status.get(),
    "Handed to the avionics at 01:00Z; 1 point not found yet, as positions",
  );
  // The set-up waits for the lookup again.
  assert.deepEqual(plain(all), []);
  clock.now += 31000;
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.deepEqual(comEvents(all), COM_EVENTS);
  assert.ok(
    logged.log.includes(
      "[SkyDemonConnect] cockpit set-up: no airport at the route's start" +
        " as it came, EDAA found now, by its code",
    ),
  );
  assert.ok(
    s.setupLines
      .get()
      .includes("COM2 ATIS 123.130: EDAA's, of the sim's airport data"),
  );
});

test("Sender: a set-up of a route whose lookup found no airport at its start, of no code, finds it by a search", async () => {
  const box = { route: NAV_ROUTE, misses: 1 };
  const { s, all, logged } = missingSender(box);
  await poll(s);
  // Sent with the start as a position: no code tells that the sim has
  // an airport there.
  assert.equal(box.sent.length, 1);
  assert.equal(box.sent[0].departureAirport, undefined);
  assert.equal(s.status.get(), "Handed to the avionics at 01:00Z");
  assert.deepEqual(comEvents(all), COM_EVENTS);
  assert.ok(
    logged.log.includes(
      "[SkyDemonConnect] cockpit set-up: no airport at the route's start" +
        " as it came, EDAA found now, by a search within 1 NM",
    ),
  );
});

/**
 * missingSender's of NAV_ROUTE, the set-up's search for its departure
 * held until release is called: { release, ... }.
 */
function lookingSender() {
  let release = () => {};
  const box = {
    route: NAV_ROUTE,
    misses: 1,
    holdAt: 3,
    release: new Promise((r) => {
      release = r;
    }),
  };
  return Object.assign(missingSender(box), { box, release });
}

test("Sender: a set-up done looking for its departure sets nothing once the aircraft taxies, the set-up is off or a newer route came", async () => {
  // Taxiing meanwhile: it tries again once stopped, and looks anew.
  const t = lookingSender();
  await poll(t.s);
  assert.equal(t.box.searches, 3);
  t.values["GROUND VELOCITY"] = 10;
  t.release();
  await settle();
  assert.deepEqual(plain(t.all), []);
  assert.match(t.s.setup.state, /^Cockpit not set up: taxiing\n/);
  assert.ok(
    t.logged.log.includes(
      "[SkyDemonConnect] cockpit not set up: taxiing, as it looked for the" +
        " departure; it set nothing, so it tries again",
    ),
  );
  t.values["GROUND VELOCITY"] = 0;
  await poll(t.s);
  assert.equal(t.box.searches, 4);
  assert.deepEqual(comEvents(t.all), COM_EVENTS);

  // Turned off meanwhile.
  const off = lookingSender();
  await poll(off.s);
  off.s.setup.on = false;
  off.release();
  await settle();
  assert.deepEqual(plain(off.all), []);
  assert.match(off.s.setup.state, /^Cockpit not set up: it is off/);
  assert.equal(off.s.setup.over, false);

  // A newer route meanwhile: it is set up instead.
  const newer = lookingSender();
  await poll(newer.s);
  const n2 = Object.assign({}, NAV_ROUTE, { id: "n2" });
  assert.equal(
    await newer.s.setup.set(n2, NAV_FACILITIES[0], [], () => true, false),
    null,
  );
  newer.release();
  await settle();
  assert.deepEqual(plain(newer.all), []);
  assert.match(newer.s.setup.state, /^Cockpit not set up: a newer route came/);
  assert.equal(newer.s.setup.waiting.route.id, "n2");
  // As the newest, it is set up.
  newer.box.route = n2;
  await poll(newer.s);
  assert.deepEqual(comEvents(newer.all), COM_EVENTS);
  assert.equal(newer.s.setupLines.get().length > 0, true);

  // The same route sent again meanwhile, e.g. once its points were found.
  const same = lookingSender();
  await poll(same.s);
  assert.equal(
    await same.s.setup.set(NAV_ROUTE, NAV_FACILITIES[0], [], () => true, false),
    null,
  );
  same.release();
  await settle();
  assert.deepEqual(plain(same.all), []);
  assert.match(same.s.setup.state, /^Cockpit not set up: the route came again/);
  await poll(same.s);
  assert.deepEqual(comEvents(same.all), COM_EVENTS);
});

test("Sender: a flight left as the set-up looks for its departure leaves the next flight's lookup on", async () => {
  // The old flight's lookup ends as the next flight's set-up looks: a
  // route set meanwhile still waits for it, see CockpitSetup.set.
  const t = lookingSender();
  await poll(t.s);
  t.box.state = 1;
  await poll(t.s);
  t.s.setup.reset();
  t.s.setup.looking = true;
  t.release();
  await settle();
  assert.deepEqual(plain(t.all), []);
  assert.equal(t.s.setup.looking, true);
});

test("Sender: a set-up's lookup of the airport at the route's start again, within 20 s in all, says what got no answer", async () => {
  // The lookup by its code gets no answer in 10 s, the search none in
  // the 10 s left: the set-up says both.
  const box = {
    route: CODE_ROUTE,
    misses: 1,
    holdAt: 3,
    release: new Promise(() => {}),
    timers: [15000, 1000, 2000, 10000],
    advance: [10000],
  };
  const { s, all } = missingSender(box);
  const loader = s.facLoader;
  const get = loader.getFacility;
  // The route's own lookup by its code finds none; the set-up's, the
  // second, gets no answer.
  let codes = 0;
  loader.getFacility = (type, icao) =>
    icao.startsWith("A      ") && ++codes === 2
      ? new Promise(() => {})
      : get(type, icao);
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.equal(codes, 2);
  assert.deepEqual(comEvents(all), GUARD_ONLY);
  assert.ok(
    s.setupLines
      .get()
      .includes(
        "COM frequencies of the departure not set: no airport at the route's start in the sim: no answer" +
          " to a search within 1 NM: no answer in 10 s, nor an answer for" +
          " EDAA by its code: no answer in 10 s",
      ),
    s.setupLines.get().join("\n"),
  );
});

test("nearestAirport: a search still queued once its limit is up isn't started, and fails by its limit", async () => {
  const clock = { now: 1000 };
  class SimDate extends Date {
    static now() {
      return clock.now;
    }
  }
  const timers = new Map();
  const { nearestAirport } = load(
    "efb_ui/efb_apps/SkyDemonConnect/SkyDemonConnect.js",
    {
      console: quietConsole().console,
      SimVar: simVar({}),
      Date: SimDate,
      setTimeout: (fn, ms) => {
        timers.set(ms, fn);
        return ms;
      },
      clearTimeout: () => {},
      msfssdk: {
        DisplayComponent: class {},
        Subject,
        FacilityLoader: class {},
        FacilityRepository: { getRepository: () => ({}) },
        FacilitySearchType: SEARCH,
        FacilityType: FAC_TYPE,
      },
      EFB_API: { use: () => {} },
    },
    ["nearestAirport"],
  );
  let release = () => {};
  const held = new Promise((r) => {
    release = r;
  });
  let sessions = 0;
  const loader = {
    startNearestSearchSession: () => {
      sessions++;
      return Promise.resolve({
        searchNearest: () => held.then(() => ({ added: [], removed: [] })),
      });
    },
    getFacility: () => Promise.reject(new Error("none")),
  };
  const p = { lat: 50, lon: 7 };
  // One held, another queued behind it with a limit of 5 s.
  const first = nearestAirport(loader, p);
  const second = nearestAirport(loader, p, true, 5000);
  await settle();
  assert.equal(sessions, 1);
  clock.now += 5000;
  timers.get(5000)();
  await assert.rejects(second, (e) => e.message === "no answer in 5 s");
  release();
  assert.equal(await first, null);
  await settle();
  // Its time up as its turn came: not searched, no session started.
  assert.equal(sessions, 1);
});

test("Sender: a set-up that finds no airport at the route's start again says why", async () => {
  // By its code too, where the sim answers it has none of it, e.g. an
  // add-on's airport since removed: none, as without a code, not one
  // to look up again.
  const box = { route: CODE_ROUTE, misses: Infinity };
  const { s, all, clock } = missingSender(box);
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.equal(s.status.get(), "Handed to the avionics at 01:00Z");
  assert.equal(s.facs.retryAt, 0);
  clock.now += 31000;
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.deepEqual(comEvents(all), GUARD_ONLY);
  assert.ok(plain(all).some(([event]) => event === "K:NAV1_STBY_SET_HZ"));
  assert.ok(
    s.setupLines
      .get()
      .includes(
        "COM frequencies of the departure not set: no airport at the route's start in the sim: none" +
          " within 1 NM of it, nor EDAA by its code",
      ),
  );

  // Nor without an answer in 20 s.
  const late = {
    route: NAV_ROUTE,
    misses: 1,
    holdAt: 3,
    release: new Promise(() => {}),
    timers: [15000, 1000, 2000, 20000],
  };
  const l = missingSender(late);
  await poll(l.s);
  assert.deepEqual(comEvents(l.all), GUARD_ONLY);
  assert.ok(
    l.s.setupLines
      .get()
      .includes(
        "COM frequencies of the departure not set: no airport at the route's start in the sim: no answer" +
          " to a search within 1 NM: no answer in 20 s",
      ),
  );

  // Without a code, at once.
  const none = { route: NAV_ROUTE, misses: Infinity };
  const t = missingSender(none);
  await poll(t.s);
  assert.deepEqual(comEvents(t.all), GUARD_ONLY);
  assert.ok(
    t.s.setupLines
      .get()
      .includes(
        "COM frequencies of the departure not set: no airport at the route's start in the sim: none" +
          " within 1 NM of it",
      ),
  );
});

test("Sender: a flight left while the set-up looks for the airport at the route's start again sets nothing", async () => {
  // The route's two airport searches, then the set-up's, held.
  let release = () => {};
  const box = {
    route: NAV_ROUTE,
    misses: 1,
    holdAt: 3,
    release: new Promise((r) => {
      release = r;
    }),
  };
  const { s, all, logged } = missingSender(box);
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.equal(box.searches, 3);
  assert.match(s.setup.state, /^Cockpit set-up started: /);
  box.state = 1;
  await poll(s);
  release();
  await settle();
  // Nothing set: it tries again, should the flight go on.
  assert.deepEqual(plain(all), []);
  assert.ok(
    logged.log.includes(
      "[SkyDemonConnect] Cockpit set-up aborted: the flight was left before" +
        " it read back; it set nothing, so it tries again",
    ),
  );
  assert.equal(s.setup.over, false);
});

test("Sender: an answer asked before a tap on the switch was done doesn't take it back", async () => {
  let release;
  const box = { route: NAV_ROUTE };
  const { s } = cockpitSender(box);
  await poll(s);
  const held = new Promise((resolve) => {
    release = resolve;
  });
  const answer = (status, body) => ({
    ok: status === 200,
    status,
    headers: { get: () => null },
    text: () => Promise.resolve(body),
  });
  box.fetch = (url, init) =>
    init && init.method === "POST"
      ? Promise.resolve(answer(200, '{"cockpitSetup":false}'))
      : held.then(() =>
          answer(
            200,
            JSON.stringify(
              Object.assign({}, NAV_ROUTE, { cockpitSetup: true }),
            ),
          ),
        );
  const polling = s.pollOnce();
  await settle();
  await s.toggleSetup();
  assert.equal(s.setupSwitch.on.get(), false);
  release();
  await polling;
  assert.equal(s.setupSwitch.on.get(), false);
  assert.equal(s.setup.on, false);
  // The next answer tells it.
  await poll(s);
  assert.equal(s.setupSwitch.on.get(), true);
});

test("Sender: a send with positions for points not found yet holds the set-up back, set up by the send that finds them", async () => {
  const box = { route: NAV_ROUTE, vorDown: true };
  const { s, all, clock } = cockpitSender(box);
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.deepEqual(plain(all), []);
  // Looked up again after 30 s, MSFS has its VORs now: sent again, and
  // set up.
  box.vorDown = false;
  clock.now += 31000;
  await poll(s);
  await poll(s);
  assert.equal(box.sent.length, 2);
  assert.ok(plain(all).some(([event]) => event === "K:NAV1_STBY_SET_HZ"));
  assert.match(s.setupStatus.get(), /, NAV INN\/LEG, /);

  // Still not found then: set up all the same, without them.
  const none = { route: NAV_ROUTE, vorDown: true };
  const t = cockpitSender(none);
  let setUps = 0;
  const setUp = t.s.setUp;
  t.s.setUp = (...a) => {
    setUps++;
    return setUp.apply(t.s, a);
  };
  await poll(t.s);
  await poll(t.s);
  assert.deepEqual(plain(t.all), []);
  t.clock.now += 31000;
  await poll(t.s);
  await poll(t.s);
  assert.equal(none.sent.length, 1);
  assert.ok(
    plain(t.all).some(([event]) => event === "K:AP_ALT_VAR_SET_ENGLISH"),
  );
  assert.ok(!plain(t.all).some(([event]) => event === "K:NAV1_STBY_SET_HZ"));
  // Once.
  t.clock.now += 61000;
  await poll(t.s);
  await poll(t.s);
  assert.equal(
    t.all.filter(([e]) => e === "K:AP_ALT_VAR_SET_ENGLISH").length,
    1,
  );
  assert.equal(setUps, 1);
});

test("Sender: fuel of an unknown unit isn't loaded by the set-up, the payload is", async () => {
  const box = {
    route: Object.assign({}, NAV_ROUTE, { fuelUnitAssumed: true }),
  };
  const { s, values } = cockpitSender(box);
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], undefined);
  assert.ok(
    Math.abs(values["PAYLOAD STATION WEIGHT:1"] - 80 * 2.20462262) < 1e-9,
  );
  const lines = s.setupLines.get();
  assert.ok(
    lines.some((l) => l.startsWith("Fuel not loaded: its unit unknown")),
  );
  assert.ok(
    lines.includes("Fuel and payload, SkyDemon's: payload on 2 stations"),
  );
  assert.match(s.setupStatus.get(), /, fuel and payload$/);

  // Nor without payload: nothing to load.
  const fuel = {
    route: Object.assign({}, NAV_ROUTE, {
      fuelUnitAssumed: true,
      loads: [NAV_ROUTE.loads[0]],
    }),
  };
  const t = cockpitSender(fuel);
  await poll(t.s);
  assert.equal(t.values["FUEL TANK LEFT MAIN QUANTITY"], undefined);
  assert.ok(
    t.s.setupLines
      .get()
      .some((l) => l.startsWith("Fuel not loaded: its unit unknown")),
  );
  assert.ok(
    !t.s.setupLines.get().some((l) => l.startsWith("Fuel and payload")),
  );
});

/**
 * A view of a new Sender, made, with the SimVars of C172 and values, and
 * globals besides: the timers set, [fn, ms], in timers, those cleared in
 * cleared.
 */
function viewed(values, globals) {
  const timers = [];
  const cleared = [];
  const scope = app(Object.assign({}, C172, { "E:ZULU TIME": 3600 }, values), {
    ...globals,
    setTimeout: (fn, ms) => timers.push([fn, ms]),
    clearTimeout: (t) => cleared.push(t),
    msfssdk: {
      DisplayComponent: class {
        constructor(props) {
          this.props = props;
        }
        onAfterRender() {}
        destroy() {}
      },
      Subject: LiveSubject,
      FSComponent,
      FacilityLoader: class {},
      FacilityRepository: { getRepository: () => ({}) },
    },
  });
  const sender = new scope.Sender({}, null);
  const view = new scope.SkyDemonConnectView({ sender });
  const tree = view.render();
  view.onAfterRender(tree);
  return { scope, sender, view, tree, r: view.refs, timers, cleared };
}

/** ROUTE's details as the page shows them, see Sender.details. */
function routeDetails(scope, route) {
  return {
    route,
    legs: scope.legsOf(route, [null, null, null], ["AD01", "VRP01", "AD02"]),
    plan: scope.safeLoadPlan(route),
  };
}

/** A PageState, of the page's defaults but what changes says. */
function pageState(changes) {
  return Object.assign(
    { phase: "before", send: false, load: null, flight: 0 },
    changes,
  );
}

test("view: the parts in the order of the phase, changed only once a tap is done", () => {
  const { sender, view, tree, r, timers, cleared } = viewed();
  const names = new Map(
    Object.entries(r).map(([name, ref]) => [ref.instance, name]),
  );
  // The parts of each column, by name.
  const order = () =>
    [r.colA, r.colB].map((col) =>
      col.instance.children.map((c) => names.get(c)),
    );
  const before = [
    [
      "planCard",
      "statusCard",
      "routeBox",
      "fuelCard",
      "live",
      "times",
      "toolsCard",
    ],
    [],
  ];
  const flight = [
    [
      "statusCard",
      "live",
      "times",
      "routeBox",
      "fuelCard",
      "planCard",
      "toolsCard",
    ],
    [],
  ];
  // In the page's one column, between its style and its end.
  assert.deepEqual(tree.children.slice(1), [r.main.instance, r.end.instance]);
  assert.deepEqual(order(), before);
  sender.page.set(pageState({ phase: "flight", flight: 1 }));
  assert.deepEqual(order(), flight);
  // Nothing moves while the phase stays.
  const moved = r.colA.instance.children.slice();
  sender.page.set(pageState({ phase: "flight", flight: 1, send: true }));
  assert.deepEqual(r.colA.instance.children, moved);
  sender.page.set(pageState({ flight: 2 }));
  assert.deepEqual(order(), before);

  // During a tap, once it ends.
  const root = r.root.instance;
  root.listeners.mousedown();
  sender.page.set(pageState({ phase: "flight", flight: 3 }));
  assert.deepEqual(order(), before);
  // Its timer, see below, goes with it.
  assert.equal(timers.length, 1);
  root.listeners.mouseup();
  assert.deepEqual(order(), flight);
  assert.deepEqual(cleared, [1]);
  // Or should the EFB not tell its end, PRESS_MS after it began, by one
  // timer, however often the page changes meanwhile.
  root.listeners.mousedown();
  sender.page.set(pageState({ flight: 4 }));
  sender.page.set(pageState({ flight: 4, send: true }));
  assert.deepEqual(order(), flight);
  assert.equal(timers.length, 2);
  assert.ok(timers[1][1] > 0 && timers[1][1] <= 1000, String(timers[1][1]));
  timers[1][0]();
  assert.deepEqual(order(), before);
  // Done: a tap's end clears none.
  root.listeners.mouseup();
  assert.deepEqual(cleared, [1]);
  // A tap long ago holds nothing back.
  root.listeners.mousedown();
  view.pressedAt -= 1000;
  sender.page.set(pageState({ phase: "flight", flight: 5 }));
  assert.deepEqual(order(), flight);
  // A timer still set goes with the view.
  root.listeners.mousedown();
  sender.page.set(pageState({ flight: 6 }));
  assert.equal(timers.length, 3);
  view.destroy();
  assert.deepEqual(cleared, [1, 3]);
});

test("view: a line with a triangle shows more below it when tapped, until tapped again or the flight changes", () => {
  const { scope, sender, r } = viewed();
  const open = (name) => r[name + "More"].instance.style.display === "";
  // Nothing to show: no triangle, and a tap does nothing, also once it
  // has.
  assert.equal(r.statusChevron.instance.style.display, "none");
  r.statusFold.instance.listeners.click();
  assert.ok(!open("status"));
  sender.setupLines.set(["Heading bug 090°"]);
  assert.ok(!open("status"));
  sender.setupLines.set([]);
  assert.equal(r.routeFold.instance.style.display, "none");

  sender.details.set(routeDetails(scope, ROUTE));
  assert.equal(r.routeFold.instance.style.display, "");
  assert.equal(r.routeChevron.instance.style.display, "");
  assert.ok(!open("route"));
  r.routeFold.instance.listeners.click();
  assert.ok(open("route"));
  assert.ok(r.routeFold.instance.classes.has("open"));
  r.routeFold.instance.listeners.click();
  assert.ok(!open("route"));
  assert.ok(!r.routeFold.instance.classes.has("open"));

  // Kept as the page changes in the flight, closed once it changes.
  r.routeFold.instance.listeners.click();
  r.toolsFold.instance.listeners.click();
  sender.page.set(pageState({ phase: "flight" }));
  assert.ok(open("route") && open("tools"));
  sender.page.set(pageState({ phase: "flight", flight: 1 }));
  assert.ok(!open("route") && !open("tools"));
  assert.ok(!r.toolsFold.instance.classes.has("open"));
});

test("view: the status line, what happened to the route and what the set-up did, all it did below it", () => {
  const { sender, r } = viewed();
  const line = r.statusLine.instance;
  assert.equal(
    line.innerHTML,
    '<div class="sdc-item"><span class="sdc-mark"></span>Waiting for the flight to start</div>',
  );
  sender.status.set("Handed to the avionics at 01:00Z");
  sender.sent.set(true);
  sender.setupStatus.set("Cockpit set 01:00Z: ALT 4500");
  assert.equal(
    line.innerHTML,
    '<div class="sdc-item"><span class="sdc-mark ok"></span>Handed to the avionics at 01:00Z</div>' +
      '<div class="sdc-item"><span class="sdc-mark ok"></span>Cockpit set 01:00Z: ALT\u00a04500</div>',
  );
  // The lines below it, escaped, as they may come from SkyDemonConnect.
  sender.setupLines.set(["COM2 ATIS 123.130: EDAA's", "<b>"]);
  assert.equal(
    r.statusMore.instance.innerHTML,
    '<div class="sdc-dim">COM2 ATIS\u00a0123.130: EDAA&#39;s</div>' +
      '<div class="sdc-dim">&lt;b&gt;</div>',
  );
  assert.equal(r.statusMore.instance.style.display, "none");
  assert.equal(r.statusChevron.instance.style.display, "");
  r.statusFold.instance.listeners.click();
  assert.equal(r.statusMore.instance.style.display, "");
});

test("view: Send to avionics below the status line where needed, else once it is opened, Send again once sent", () => {
  const { sender, r } = viewed();
  let sent = 0;
  sender.sendNewest = () => sent++;
  const card = r.statusCard.instance;
  const row = r.sendButtons.instance;
  // Below the line and what it shows, a row of its own.
  assert.deepEqual(card.children, [
    r.statusFold.instance,
    r.statusMore.instance,
    row,
  ]);
  assert.equal(card.props.class, "sdc-card sdc-stack");
  assert.deepEqual(row.children, [r.send.instance]);
  assert.equal(row.style.display, "none");

  // Can send, not needed: only below the line opened, which shows
  // nothing else without the set-up's lines.
  sender.canSend.set(true);
  assert.equal(row.style.display, "none");
  assert.equal(r.statusChevron.instance.style.display, "");
  r.statusFold.instance.listeners.click();
  assert.equal(row.style.display, "");
  assert.equal(r.statusMore.instance.style.display, "none");
  // Gone while opened, e.g. as a route plugin loads the routes.
  sender.canSend.set(false);
  assert.equal(row.style.display, "none");
  sender.canSend.set(true);
  r.statusFold.instance.listeners.click();
  assert.equal(row.style.display, "none");

  // Needed: shown, and the line has nothing more to show.
  sender.page.set(pageState({ send: true }));
  assert.equal(row.style.display, "");
  assert.equal(r.statusChevron.instance.style.display, "none");
  r.send.instance.listeners.click();
  assert.equal(sent, 1);

  assert.equal(r.send.instance.textContent, "Send to avionics");
  sender.sent.set(true);
  assert.equal(r.send.instance.textContent, "Send again");
  sender.sent.set(false);
  assert.equal(r.send.instance.textContent, "Send to avionics");

  // Not without a route to send.
  sender.page.set(pageState());
  sender.canSend.set(false);
  r.statusFold.instance.listeners.click();
  assert.equal(row.style.display, "none");
});

test("view: Load fuel and payload below their line, with why, where needed, else once it is opened", () => {
  const { scope, sender, r } = viewed();
  let loaded = 0;
  sender.loadNewest = () => loaded++;
  const card = r.fuelCard.instance;
  const row = r.loadButtons.instance;
  const why = r.loadWhy.instance;
  assert.deepEqual(card.children, [
    r.fuelFold.instance,
    r.fuelMore.instance,
    why,
    row,
    r.loadStatus.instance,
    r.mass.instance,
  ]);
  assert.deepEqual(row.children, [r.load.instance]);
  // Nothing to say: no card.
  assert.equal(card.style.display, "none");

  sender.details.set(routeDetails(scope, ROUTE));
  assert.equal(card.style.display, "");
  assert.equal(r.fuelLine.instance.innerHTML, sdcList("Payload 80\u00a0kg"));
  assert.equal(r.fuelChevron.instance.style.display, "");
  assert.equal(r.fuelMore.instance.style.display, "none");
  assert.equal(row.style.display, "none");
  assert.equal(why.style.display, "none");

  // The table below, and Load once it can load.
  r.fuelFold.instance.listeners.click();
  assert.equal(r.fuelMore.instance.style.display, "");
  assert.match(r.fuelMore.instance.innerHTML, /^<table class="sdc-loads">/);
  assert.equal(row.style.display, "none");
  sender.canLoad.set(true);
  assert.equal(row.style.display, "");
  assert.equal(why.style.display, "none");
  r.fuelFold.instance.listeners.click();
  assert.equal(row.style.display, "none");

  // Needed: with why, escaped, also closed.
  sender.page.set(pageState({ load: "Fuel and payload not loaded: <why>" }));
  assert.equal(row.style.display, "");
  assert.equal(why.style.display, "");
  assert.equal(why.innerHTML, "Fuel and payload not loaded: &lt;why&gt;");
  r.load.instance.listeners.click();
  assert.equal(loaded, 1);

  // The warning before takeoff in the line's place, Load below it,
  // without a why of its own.
  sender.taxiStatus.set("Before takeoff: <payload>");
  assert.equal(
    r.fuelLine.instance.innerHTML,
    '<span class="sdc-warn">Before takeoff: &lt;payload&gt;</span>',
  );
  sender.page.set(pageState({ load: "" }));
  assert.equal(row.style.display, "");
  assert.equal(why.style.display, "none");
});

test("view: the tools last, closed, their line telling the cockpit set-up's switch", () => {
  const { sender, r } = viewed();
  let toggled = 0;
  sender.toggleSetup = () => toggled++;
  assert.equal(r.colA.instance.children.at(-1), r.toolsCard.instance);
  assert.equal(
    r.toolsLine.instance.innerHTML,
    sdcList("Tools", "Cockpit set-up: on"),
  );
  assert.equal(r.toolsMore.instance.style.display, "none");
  assert.equal(r.toolsChevron.instance.style.display, "");
  // The switch below, after its hint, saying how it is.
  const tools = r.toolsMore.instance.children;
  const button = r.setupSwitch.instance;
  const at = tools.findIndex((c) => c.children.includes(button));
  assert.equal(tools[at].props.class, "sdc-buttons");
  assert.match(
    tools[at - 1].children[0],
    /^At the route's start: fuel and payload, .*; without a route, the airport's QNH and radios$/,
  );
  assert.equal(button.textContent, "Cockpit set-up: on");
  sender.setupSwitch.on.set(false);
  assert.equal(button.textContent, "Cockpit set-up: off");
  assert.equal(
    r.toolsLine.instance.innerHTML,
    sdcList("Tools", "Cockpit set-up: off"),
  );
  button.listeners.click();
  assert.equal(toggled, 1);
  // What failed, only then.
  assert.equal(r.switchLine.instance.style.display, "none");
  sender.setupSwitch.status.set("Not changed (<no answer>)");
  assert.equal(
    r.switchLine.instance.innerHTML,
    "Not changed (&lt;no answer&gt;)",
  );
  assert.equal(r.switchLine.instance.style.display, "");
  r.toolsFold.instance.listeners.click();
  assert.equal(r.toolsMore.instance.style.display, "");
});

test("view: SkyDemonConnect's version at the tools' end, small, once an answer told it, escaped", () => {
  const { sender, r } = viewed();
  const line = r.versionLine.instance;
  assert.equal(r.toolsMore.instance.children.at(-1), line);
  assert.equal(line.props.class, "sdc-hint");
  assert.equal(line.style.display, "none");
  assert.equal(line.innerHTML, "");
  sender.connectVersion.set("v0.9.1-31-gbcaddc6");
  assert.equal(line.innerHTML, "SkyDemonConnect v0.9.1-31-gbcaddc6");
  assert.equal(line.style.display, "");
  // A line of its own, not a part of the tools' line's list.
  assert.equal(
    r.toolsLine.instance.innerHTML,
    sdcList("Tools", "Cockpit set-up: on"),
  );
  assert.doesNotMatch(line.innerHTML, /sdc-dots|sdc-part/);
  sender.connectVersion.set("<dev>");
  assert.equal(line.innerHTML, "SkyDemonConnect &lt;dev&gt;");
  sender.connectVersion.set("");
  assert.equal(line.style.display, "none");
});

test("statusHtml: each part on its own line after its dot, green where done, amber where not all taken, escaped", () => {
  const { statusHtml } = app();
  const mark = (cls, text) =>
    '<div class="sdc-item"><span class="sdc-mark' +
    (cls ? " " + cls : "") +
    '"></span>' +
    text +
    "</div>";
  assert.equal(statusHtml("", false, "", false), "");
  assert.equal(
    statusHtml("Not <sent>", false, "", false),
    mark("", "Not &lt;sent&gt;"),
  );
  assert.equal(statusHtml("Handed", true, "", false), mark("ok", "Handed"));
  assert.equal(
    statusHtml("", false, "Cockpit set 01:00Z: ALT 4500", false),
    mark("ok", "Cockpit set 01:00Z: ALT 4500"),
  );
  assert.equal(
    statusHtml(
      "Handed",
      true,
      "Cockpit set 01:00Z: HDG 090; not taken: ALT",
      true,
    ),
    mark("ok", "Handed") +
      mark("warn", "Cockpit set 01:00Z: HDG 090; not taken: ALT"),
  );
  assert.equal(
    statusHtml(
      "",
      false,
      "The G1000: Cockpit set-up 01:00Z: nothing set",
      false,
    ),
    mark("", "The G1000: Cockpit set-up 01:00Z: nothing set"),
  );
  // What it does, waiting, never amber.
  assert.equal(
    statusHtml(
      "",
      false,
      "Cockpit set-up waits for the avionics' power",
      true,
      true,
    ),
    mark("", "Cockpit set-up waits for the avionics&#39; power"),
  );
});

test("pluginSetupWarn: a route plugin's set-up not all taken, by its line or, cut short, by its lines", () => {
  const { pluginSetupWarn } = app();
  assert.equal(
    pluginSetupWarn("Cockpit set: HDG 090; not taken: ALT", []),
    true,
  );
  const cut = "Cockpit set: ALT 4500, HDG/CRS 090, COM…";
  for (const [lines, warn] of [
    [["Autopilot altitude 4,500 ft: the route's first leg"], false],
    [
      [
        "Heading bug 093°: the first leg's magnetic course (set again after the aircraft put back 120)",
      ],
      false,
    ],
    [
      ["COM1 went back to 124.850 after it was set, not set again: taxiing"],
      true,
    ],
    [
      [
        "COM1 went back to 124.850 after it was set, also when set again: the aircraft's radio keeps its own",
      ],
      true,
    ],
    [
      [
        "ALT went back to 3500 after it was set; set again, the KAS 297B's knob left it at 8500: not taken",
      ],
      true,
    ],
    // With a note after it, of an altitude select not initialised.
    [
      [
        "ALT went back to 3500 after it was set; set again, its key event's steps left it at 4000: not taken (no altitude selected on the avionics)",
      ],
      true,
    ],
    [["COM1 Ground 121.900 not taken by this aircraft"], true],
    // Of a KAS 297B's knob, the line goes on.
    [
      [
        "Autopilot altitude FL80 not taken by this aircraft (KAS 297B, by its knob)",
      ],
      true,
    ],
    [["Fuel and payload only partly loaded: fuel 10.0 L"], true],
  ]) {
    assert.equal(pluginSetupWarn(cut, lines), warn, lines[0]);
  }
});

test("setupText and pluginSetupText: what the set-up did with its time, in full and in words", () => {
  const { setupText, pluginSetupText } = app();
  assert.equal(
    setupText(
      [
        ["ALT", "5500"],
        ["HDG/CRS", "075"],
        ["COM", "DEL/ATIS"],
        ["FUEL/PAYLOAD", ""],
      ],
      [],
      "14:32Z",
    ),
    "Cockpit set 14:32Z: ALT 5500, HDG/CRS 075, COM DEL/ATIS, fuel and payload",
  );
  assert.equal(
    setupText([["HDG", "090"]], ["ALT", "LOAD"], "14:32Z"),
    "Cockpit set 14:32Z: HDG 090; not taken: ALT, fuel and payload",
  );
  assert.equal(
    setupText([], ["COM1"], "14:32Z"),
    "Cockpit set-up 14:32Z: not taken: COM1",
  );
  assert.equal(
    setupText([], [], "14:32Z"),
    "Cockpit set-up 14:32Z: nothing set",
  );
  // A set again, of SkyDemon's change or of the sim's airport data.
  assert.equal(
    setupText([["ALT", "FL110"]], [], "14:32Z", true),
    "Cockpit set again 14:32Z (changed in SkyDemon): ALT FL110",
  );
  assert.equal(
    setupText([["COM", "GUARD"]], [], "14:32Z", true, true),
    "Cockpit set again 14:32Z (changed in the sim): COM GUARD",
  );

  // The MFD's line, as the route plugin's set-up made it.
  for (const [summary, text] of [
    [
      "Cockpit set: ALT 5500, HDG/CRS 075, COM, LOAD",
      "Cockpit set 14:32Z: ALT 5500, HDG/CRS 075, COM, fuel and payload",
    ],
    [
      "Cockpit set: FUEL/PAYLOAD; not taken: COM1, LOAD",
      "Cockpit set 14:32Z: fuel and payload; not taken: COM1, fuel and payload",
    ],
    ["Cockpit set-up not taken: ALT", "Cockpit set-up 14:32Z: not taken: ALT"],
    ["Cockpit set-up", "Cockpit set-up 14:32Z: nothing set"],
    // A word with LOAD in it stays.
    ["Cockpit set: NAV LOADX", "Cockpit set 14:32Z: NAV LOADX"],
    // A set again, of a route saved again.
    [
      "Cockpit set again: ALT FL110, HDG 093",
      "Cockpit set again 14:32Z (changed in SkyDemon): ALT FL110, HDG 093",
    ],
    [
      "Cockpit set again; not taken: ALT",
      "Cockpit set again 14:32Z (changed in SkyDemon): not taken: ALT",
    ],
    // Of the COM radios alone: of the sim's airport data.
    [
      "Cockpit set again: COM GUARD",
      "Cockpit set again 14:32Z (changed in the sim): COM GUARD",
    ],
    [
      "Cockpit set again: COM; not taken: COM2 STBY",
      "Cockpit set again 14:32Z (changed in the sim): COM; not taken: COM2 STBY",
    ],
    [
      "Cockpit set again: ALT FL110, COM GUARD",
      "Cockpit set again 14:32Z (changed in SkyDemon): ALT FL110, COM GUARD",
    ],
    [
      "Cockpit set again; not taken: COM2",
      "Cockpit set again 14:32Z (changed in the sim): not taken: COM2",
    ],
    // Its parts left out, "…" in their place, and cut.
    [
      "Cockpit set again: COM, …; not taken: COM2",
      "Cockpit set again 14:32Z (changed in the sim): COM, …; not taken: COM2",
    ],
    [
      "Cockpit set again: COM; not taken: COM1 STBY, COM2, COM2 …",
      "Cockpit set again 14:32Z (changed in the sim): COM; not taken: COM1 STBY, COM2, COM2 …",
    ],
    // Nothing set again, all of it kept: of SkyDemon's change.
    [
      "Cockpit set again: nothing set",
      "Cockpit set again 14:32Z (changed in SkyDemon): nothing set",
    ],
  ]) {
    assert.equal(pluginSetupText(summary, "14:32Z"), text, summary);
  }
  // Of the COM radios alone, but as the route's rules changed: its
  // lines say SkyDemon's.
  assert.equal(
    pluginSetupText("Cockpit set again: COM GUARD", "14:32Z", [
      "COM2 guard 121.500, changed in SkyDemon",
    ]),
    "Cockpit set again 14:32Z (changed in SkyDemon): COM GUARD",
  );
  assert.equal(
    pluginSetupText("Cockpit set again: COM GUARD", "14:32Z", [
      "COM2 guard 121.500, changed in the sim",
    ]),
    "Cockpit set again 14:32Z (changed in the sim): COM GUARD",
  );
});

test("fuelSummaryHtml and takeoffMass: the fuel, payload and takeoff mass in one line", () => {
  const values = Object.assign({}, C172, { "EMPTY WEIGHT": 900 * LBS });
  const { fuelSummaryHtml, takeoffMass, safeLoadPlan } = app(values);
  const route = {
    id: "r",
    fuelUnit: "L",
    performance: { taxiFuel: 5 },
    profile: { emptyKg: 900, maxKg: 1200, fuelKgPerL: 0.72 },
    loads: [
      { name: "Fuel", fuel: true, amount: 105 },
      { name: "Pilot", fuel: false, amount: 80 },
      { name: "Rear", fuel: false, amount: 120.4 },
    ],
  };
  const html = (r, taxi) =>
    fuelSummaryHtml({ route: r, plan: safeLoadPlan(r) }, taxi || "");
  // A list of its parts, see listHtml, read here as its text.
  const line = (r, taxi) => sdcFlat(html(r, taxi));
  assert.equal(
    html(route),
    sdcList("Fuel 105.0 L", "Payload 200 kg", "TOW 1,172 / 1,200 kg"),
  );
  // 900 kg, 200.4 kg of payload, 100 L after the taxi fuel at 0.72 kg/L.
  assert.deepEqual(plain(takeoffMass(route)), { kg: 1172.4, maxKg: 1200 });
  assert.equal(
    line(route),
    "Fuel 105.0 L · Payload 200 kg · TOW 1,172 / 1,200 kg",
  );
  // Above the maximum, in red; without one, the mass alone.
  const heavy = Object.assign({}, route, {
    profile: Object.assign({}, route.profile, { maxKg: 1100 }),
  });
  assert.equal(
    line(heavy),
    'Fuel 105.0 L · Payload 200 kg · <span class="sdc-low">TOW 1,172 / 1,100 kg</span>',
  );
  const noMax = Object.assign({}, route, {
    profile: { emptyKg: 900, fuelKgPerL: 0.72 },
  });
  assert.deepEqual(plain(takeoffMass(noMax)), { kg: 1172.4, maxKg: 0 });
  assert.equal(line(noMax), "Fuel 105.0 L · Payload 200 kg · TOW 1,172 kg");
  // In kg, the fuel's own mass.
  const kg = Object.assign({}, route, {
    fuelUnit: "kg",
    profile: { emptyKg: 900 },
  });
  assert.equal(takeoffMass(kg).kg, 900 + 200.4 + 100);
  assert.match(line(kg), /^Fuel 105\.0 kg · /);
  // No mass where the fuel's or the aircraft's is unknown.
  for (const r of [
    Object.assign({}, route, { fuelUnitAssumed: true }),
    Object.assign({}, route, { profile: { emptyKg: 900 } }),
    Object.assign({}, route, { profile: null }),
  ]) {
    assert.equal(takeoffMass(r), null);
    assert.equal(line(r), "Fuel 105.0 L · Payload 200 kg");
  }
  // No fuel: the payload's mass; no more taxi fuel than fuel.
  const payload = Object.assign({}, route, { loads: route.loads.slice(1) });
  assert.equal(takeoffMass(payload).kg, 1100.4);
  assert.equal(line(payload), "Payload 200 kg · TOW 1,100 / 1,200 kg");
  const little = Object.assign({}, route, {
    loads: [{ name: "Fuel", fuel: true, amount: 2 }],
  });
  assert.equal(takeoffMass(little).kg, 900);

  // Where SkyDemon's aircraft and the sim's differ, as a warning.
  const differs = Object.assign({}, route, {
    profile: Object.assign({}, route.profile, { emptyKg: 700 }),
  });
  assert.match(
    line(differs),
    / · <span class="sdc-warn">the aircraft differs<\/span>$/,
  );
  assert.equal(
    line(Object.assign({}, differs, { loads: [] })),
    'Fuel and payload · <span class="sdc-warn">the aircraft differs</span>',
  );
  // Nothing to say: nothing; the warning before takeoff in its place.
  assert.equal(line(Object.assign({}, route, { loads: null })), "");
  assert.equal(fuelSummaryHtml(null, ""), "");
  assert.equal(
    line(route, "Before takeoff: <x>"),
    '<span class="sdc-warn">Before takeoff: &lt;x&gt;</span>',
  );
  assert.equal(
    fuelSummaryHtml(null, "Before takeoff: x"),
    '<span class="sdc-warn">Before takeoff: x</span>',
  );
});

test("Sender: the page's phase, before the flight until the route's start, then in flight until the flight ends", () => {
  const { s, values } = talking({});
  const phase = () => {
    s.refreshPage();
    return s.page.get().phase;
  };
  // A new flight starts before, whatever the one before was, also
  // before the next tick, which starts its block times over.
  const next = () => {
    s.leaveFlight();
    s.startFlight();
    values["SIM ON GROUND"] = 1;
    values["GROUND VELOCITY"] = 0;
  };
  next();
  assert.equal(phase(), "before");
  // Moving on the ground, before off blocks: still before.
  values["GROUND VELOCITY"] = 2;
  assert.equal(phase(), "before");
  // Nor in the air as the flight starts, a state the sim may still have
  // from before: only once seen flying, see flightSeen.
  values["SIM ON GROUND"] = 0;
  values["GROUND VELOCITY"] = 90;
  assert.equal(phase(), "before");

  for (const [what, set] of [
    ["sent", () => (s.sentId = "r")],
    ["set up", () => s.setupStatus.set("Cockpit set 01:00Z: ALT 4500")],
    ["flown", () => (s.seen = { flew: true, at: null })],
    [
      "off blocks",
      () =>
        s.times.set(Object.assign({}, s.tracker.times, { offBlocks: 3600 })),
    ],
  ]) {
    next();
    assert.equal(phase(), "before", what);
    set();
    assert.equal(phase(), "flight", what);
    // Then until the flight ends, also landed, or with another route.
    s.sentId = null;
    s.setupStatus.set("");
    s.times.set(s.tracker.times);
    values["SIM ON GROUND"] = 1;
    values["GROUND VELOCITY"] = 0;
    assert.equal(phase(), "flight", what);
    assert.equal(s.page.get().flight, s.flight);
  }
  // No flight: before.
  s.sentId = "r";
  s.away = true;
  assert.equal(phase(), "before");
});

test("Sender: Send to avionics where the route wasn't sent, and isn't being sent", () => {
  const { s } = talking({});
  const needed = () => {
    s.refreshPage();
    return s.page.get().send;
  };
  assert.equal(needed(), false);
  s.canSend.set(true);
  assert.equal(needed(), false, "no route");
  s.route = ROUTE;
  assert.equal(needed(), true);
  s.canSend.set(false);
  assert.equal(needed(), false, "can't send, e.g. a route plugin loads");
  s.canSend.set(true);
  s.pending = { id: "r", auto: true };
  assert.equal(needed(), false, "being sent by itself");
  s.pending.auto = false;
  assert.equal(needed(), false, "being sent by a tap");
  s.pending = { id: "older", auto: true };
  assert.equal(needed(), true);
  s.pending = null;
  s.sentId = "r";
  assert.equal(needed(), false, "sent");
  s.sentId = "older";
  assert.equal(needed(), true);
});

test("Sender: Load fuel and payload where the cockpit set-up is off, didn't load them or won't, with why", () => {
  const { s, values } = talking({});
  const why = () => {
    s.refreshPage();
    return s.page.get().load;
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
  assert.equal(why(), "The G1000 loads them at the route's start");
  s.setupsRunning = 1;
  assert.equal(why(), "The G1000 loads them at the route's start");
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
  s.waiting = { first: false, start: true };
  s.lastId = "r";
  assert.equal(why(), NOT, "no position");
  values["PLANE LATITUDE"] = 50;
  values["PLANE LONGITUDE"] = 7.5;
  assert.equal(
    why(),
    "The cockpit set-up loads them at the route's start (19 NM away)",
  );
  s.lastId = "older";
  assert.equal(why(), NOT, "another route's wait");
  s.lastId = "r";
  s.waiting = { first: false, position: true };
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
  s.taxiStatus.set("Before takeoff: payload 80 kg, SkyDemon plans 160 kg");
  assert.equal(why(), "");
});

test("Sender: the page as a route at its start is sent and set up by itself, or offered elsewhere", async () => {
  // At its start: sent, and in flight once sent; Load not needed once
  // the set-up loaded the fuel and payload, nor while it is about to.
  const box = { route: NAV_ROUTE, sendHeld: null };
  let release;
  box.sendHeld = new Promise((resolve) => {
    release = resolve;
  });
  const { s } = cockpitSender(box);
  await poll(s);
  assert.equal(s.canLoad.get(), true);
  assert.deepEqual(plain(s.page.get()), pageState({ flight: 1 }));
  release();
  await settle();
  assert.equal(box.sent.length, 1);
  assert.deepEqual(
    plain(s.page.get()),
    pageState({ phase: "flight", flight: 1 }),
  );

  // Not while the set-up reads back what it put in, nor once it did.
  const held = { route: NAV_ROUTE, caught: {} };
  const h = cockpitSender(held);
  await poll(h.s);
  assert.equal(held.sent.length, 1);
  assert.equal(h.s.setup.over, true);
  assert.equal(h.s.setupStatus.get(), "");
  assert.equal(h.s.page.get().load, null);
  h.s.refreshPage();
  assert.equal(h.s.page.get().load, null);
  held.caught[2000]();
  await settle();
  assert.match(h.s.setupStatus.get(), /fuel and payload$/);
  assert.equal(h.s.setupsRunning, 0);
  assert.equal(h.s.page.get().load, null);

  // The parking brake off: the set-up says why it didn't load them.
  const off = { route: NAV_ROUTE };
  const t = cockpitSender(off, { "BRAKE PARKING POSITION": 0 });
  await poll(t.s);
  assert.deepEqual(
    plain(t.s.page.get()),
    pageState({
      phase: "flight",
      flight: 1,
      load: "Fuel and payload not loaded: the parking brake is off",
    }),
  );

  // Away from its start, saved before the flight: offered, before.
  const away = { route: ROUTE };
  const u = routeSender(away);
  u.values["PLANE LATITUDE"] = 51;
  await poll(u.s);
  assert.equal(away.sent.length, 0);
  assert.deepEqual(
    plain(u.s.page.get()),
    pageState({
      send: true,
      flight: 1,
      load: "The cockpit set-up loads them at the route's start (60 NM away)",
    }),
  );
  // Not once a route plugin loads the routes, with that answer.
  away.g1000 = true;
  await poll(u.s);
  assert.equal(u.s.page.get().send, false);
  away.g1000 = false;
  await poll(u.s);
  assert.equal(u.s.page.get().send, true);
  // Sent with a tap: no longer needed, at once, and in flight.
  u.s.sendNewest();
  assert.equal(u.s.page.get().send, false);
  await settle();
  assert.equal(away.sent.length, 1);
  assert.equal(u.s.page.get().send, false);
  assert.equal(u.s.page.get().phase, "flight");
  // The flight left: before again, nothing needed.
  away.state = 1;
  await poll(u.s);
  assert.deepEqual(plain(u.s.page.get()), pageState({ flight: 2 }));
});

test("Sender: the route plugin's set-up on the status line at the time it was first seen, also once read again", () => {
  const { s, values } = talking({});
  const take = (done) =>
    s.takeSetup(
      { setup: true, setupDone: done },
      "G1000",
      s.setupSwitch.version,
    );
  take("Cockpit set: ALT 4500, LOAD\nAutopilot altitude 4,500 ft");
  assert.equal(
    s.setupStatus.get(),
    "The G1000: Cockpit set 01:00Z: ALT 4500, fuel and payload",
  );
  assert.deepEqual(plain(s.setupLines.get()), ["Autopilot altitude 4,500 ft"]);
  assert.equal(s.setupWarn, false);
  // The same later: its time stays, and so it does as the set-up read
  // its values again, a change without an answer without it between.
  values["E:ZULU TIME"] = 3660;
  take("Cockpit set: ALT 4500, LOAD\nAutopilot altitude 4,500 ft");
  assert.match(s.setupStatus.get(), /01:00Z/);
  take("Cockpit set-up not taken: ALT");
  assert.equal(
    s.setupStatus.get(),
    "The G1000: Cockpit set-up 01:00Z: not taken: ALT",
  );
  assert.equal(s.setupWarn, true);
  // Started over, without what it did between: another, its own time.
  s.takeSetup({ setup: true }, "G1000", s.setupSwitch.version);
  assert.equal(s.setupStatus.get(), "");
  take("Cockpit set-up not taken: ALT");
  assert.equal(
    s.setupStatus.get(),
    "The G1000: Cockpit set-up 01:01Z: not taken: ALT",
  );
  // A new flight: the same text anew.
  values["E:ZULU TIME"] = 3720;
  s.startFlight();
  take("Cockpit set-up not taken: ALT");
  assert.match(s.setupStatus.get(), /01:02Z/);
  // A set again, of the route saved again: at its own time, and so is
  // one after it; read again, its time stays.
  values["E:ZULU TIME"] = 3780;
  take("Cockpit set again: ALT 5500\nAutopilot altitude 5,500 ft");
  assert.equal(
    s.setupStatus.get(),
    "The G1000: Cockpit set again 01:03Z (changed in SkyDemon): ALT 5500",
  );
  values["E:ZULU TIME"] = 3840;
  take(
    "Cockpit set again: ALT 5500\nAutopilot altitude 5,500 ft (set again after the aircraft put back 4,500 ft)",
  );
  assert.match(s.setupStatus.get(), /01:03Z/);
  take("Cockpit set again: ALT 6500\nAutopilot altitude 6,500 ft");
  assert.match(s.setupStatus.get(), /again 01:04Z/);
  // Of the COM radios alone: the sim's, unless a line says SkyDemon's,
  // as COM1's standby of the route's rules changed.
  take("Cockpit set again: COM GUARD\nCOM2 guard 121.500, changed in the sim");
  assert.equal(
    s.setupStatus.get(),
    "The G1000: Cockpit set again 01:04Z (changed in the sim): COM GUARD",
  );
  take(
    "Cockpit set again: COM GUARD\nCOM2 guard 121.500, changed in the sim\nCOM1 standby Approach 120.400: EDAA's, of the sim's airport data, changed in SkyDemon",
  );
  assert.equal(
    s.setupStatus.get(),
    "The G1000: Cockpit set again 01:04Z (changed in SkyDemon): COM GUARD",
  );
});

test("view: from WIDE_PX on, two columns, the cards left, the flight right, in the phase's order", () => {
  const { sender, view, r } = viewed();
  const names = new Map(
    Object.entries(r).map(([name, ref]) => [ref.instance, name]),
  );
  const order = () =>
    [r.colA, r.colB].map((col) =>
      col.instance.children.map((c) => names.get(c)),
    );
  const root = r.root.instance;
  const main = r.main.instance;
  const one = [
    "planCard",
    "statusCard",
    "routeBox",
    "fuelCard",
    "live",
    "times",
    "toolsCard",
  ];
  // Not shown yet, of no width: one column, as made.
  root.clientWidth = 0;
  view.onOpen();
  assert.deepEqual(order(), [one, []]);
  assert.equal(view.areaWidth(), 0);
  // Narrow, as opened: one column, the second hidden.
  root.clientWidth = 530;
  view.onOpen();
  assert.deepEqual(order(), [one, []]);
  assert.equal(r.colB.instance.style.display, "none");
  assert.ok(!main.classes.has("sdc-wide"));
  // The tablet's, in portrait: one column too.
  root.clientWidth = 940;
  view.onOpen();
  assert.ok(!main.classes.has("sdc-wide"));
  // Opened again, wide, and narrow again.
  root.clientWidth = 1280;
  view.onOpen();
  assert.ok(main.classes.has("sdc-wide"));
  root.clientWidth = 530;
  view.onOpen();
  assert.ok(!main.classes.has("sdc-wide"));
  // As wide as a window on the PC, resumed: two.
  root.clientWidth = 1280;
  view.onResume();
  assert.deepEqual(order(), [
    ["planCard", "statusCard", "fuelCard", "toolsCard"],
    ["routeBox", "live", "times"],
  ]);
  assert.equal(r.colB.instance.style.display, "");
  assert.ok(main.classes.has("sdc-wide"));
  // The pilot log's positions on one line from LOG_ROOM_PX on, at the
  // text's 24 px, as much wider as it is larger: 28 px here.
  r.routeBox.instance.clientWidth = 653;
  view.measure();
  assert.ok(!main.classes.has("sdc-roomy"));
  r.routeBox.instance.clientWidth = 654;
  view.measure();
  assert.ok(main.classes.has("sdc-roomy"));
  // In flight, each column in the phase's order.
  sender.page.set(pageState({ phase: "flight", flight: 1 }));
  assert.deepEqual(order(), [
    ["statusCard", "fuelCard", "planCard", "toolsCard"],
    ["live", "times", "routeBox"],
  ]);
  // Resized: measured again at most every MEASURE_MS, while shown, from
  // WIDE_PX on.
  root.clientWidth = 1139;
  view.onUpdate(10000);
  assert.ok(!main.classes.has("sdc-wide"));
  assert.deepEqual(order()[1], []);
  root.clientWidth = 1140;
  view.onUpdate(10999);
  assert.ok(!main.classes.has("sdc-wide"));
  view.onUpdate(11000);
  assert.ok(main.classes.has("sdc-wide"));
  view.onPause();
  root.clientWidth = 530;
  view.onUpdate(20000);
  assert.ok(main.classes.has("sdc-wide"));
  // Not during a tap.
  view.onResume();
  root.clientWidth = 1280;
  view.measure();
  root.listeners.mousedown();
  root.clientWidth = 530;
  view.onUpdate(30000);
  assert.ok(main.classes.has("sdc-wide"));
  root.listeners.mouseup();
  assert.ok(!main.classes.has("sdc-wide"));
  assert.deepEqual(order(), [
    [
      "statusCard",
      "live",
      "times",
      "routeBox",
      "fuelCard",
      "planCard",
      "toolsCard",
    ],
    [],
  ]);
});

test("view: the text sized for the page's width, 24 px narrow, the EFB's 28 px on its tablet", () => {
  const { view, r, scope } = viewed();
  const root = r.root.instance;
  const sizes = [];
  for (const px of [530, 800, 808, 809, 860, 907, 908, 940, 1280]) {
    root.clientWidth = px;
    view.measure();
    sizes.push(root.style.fontSize || "");
  }
  // Set only where it changes: none at first, as STYLE has 24 px.
  assert.deepEqual(sizes, [
    "",
    "",
    "",
    "25px",
    "26px",
    "27px",
    "28px",
    "28px",
    "28px",
  ]);
  assert.equal(scope.fontFor(530), 24);
  assert.equal(scope.fontFor(940), 28);
  // The pilot log's own width not told: as the column has it, the page
  // less its padding, 560 px at 24 px from 608 px wide on.
  root.clientWidth = 600;
  view.measure();
  assert.ok(!r.main.instance.classes.has("sdc-roomy"));
  root.clientWidth = 608;
  view.measure();
  assert.ok(r.main.instance.classes.has("sdc-roomy"));
  root.clientWidth = 940;
  view.measure();
  assert.ok(r.main.instance.classes.has("sdc-roomy"));
});

test("view: the page's width by its box, else the EFB's box, panel or window", () => {
  const panel = LiveSubject.create(0);
  const listeners = {};
  const doc = { documentElement: { clientWidth: 0 } };
  const { view, r } = viewed(
    {},
    {
      PanelSize: { width: panel, height: LiveSubject.create(0) },
      addEventListener: (type, h) => {
        listeners[type] = h;
      },
      removeEventListener: (type) => {
        delete listeners[type];
      },
      innerWidth: 0,
      document: doc,
    },
  );
  const root = r.root.instance;
  // The widths measured, see measure.
  const got = [];
  const areaWidth = view.areaWidth.bind(view);
  view.areaWidth = () => {
    const px = areaWidth();
    got.push(px);
    return px;
  };
  const width = () => got[got.length - 1];
  // Nothing has a width.
  view.onOpen();
  assert.equal(width(), 0);
  // The window's, as the engine may tell no box's.
  doc.documentElement.clientWidth = 1024;
  view.measure();
  assert.equal(width(), 1024);
  // The EFB's panel's, as it says it changed: measured at once.
  panel.set(990);
  assert.equal(width(), 990);
  // The box the EFB puts the page in, then its own, by its laid-out box
  // over its content's width.
  root.parentElement = { getBoundingClientRect: () => ({ width: 950.4 }) };
  listeners.resize();
  assert.equal(width(), 950);
  root.clientWidth = 900;
  view.measure();
  assert.equal(width(), 900);
  root.getBoundingClientRect = () => ({ width: 935.6 });
  view.measure();
  assert.equal(width(), 936);
  // A box whose size can't be read counts for none.
  root.getBoundingClientRect = () => {
    throw new Error("no layout");
  };
  root.clientWidth = NaN;
  view.measure();
  assert.equal(width(), 950);
  // Hidden, a resize waits for the page to be shown again.
  view.onPause();
  root.getBoundingClientRect = () => ({ width: 700 });
  listeners.resize();
  assert.equal(width(), 950);
  view.onResume();
  assert.equal(width(), 700);
  view.destroy();
  assert.equal(listeners.resize, undefined);
});

test("Sender: the status line's dot green only while what it says is a send handed over", async () => {
  // Sending again: grey until handed over, green again then, grey once
  // it failed.
  const box = { route: ROUTE };
  const { s } = routeSender(box);
  await poll(s);
  assert.equal(s.sent.get(), true);
  let release;
  box.sendHeld = new Promise((resolve) => {
    release = resolve;
  });
  const sending = s.sendNewest();
  assert.equal(s.status.get(), "Sending to the avionics…");
  assert.equal(s.sent.get(), false);
  release();
  await sending;
  await settle();
  assert.match(s.status.get(), /^Handed to the avionics at /);
  assert.equal(s.sent.get(), true);
  box.sendHeld = null;
  box.sendFails = true;
  await s.sendNewest();
  await settle();
  assert.match(s.status.get(), /^Not sent \(/);
  assert.equal(s.sent.get(), false);
  // SkyDemonConnect down, or its route unreadable: grey.
  const net = {};
  const t = talking(net);
  t.s.sent.set(true);
  net.fetch = () => Promise.resolve(response(200, "{"));
  await t.s.pollOnce();
  assert.equal(t.s.status.get(), "SkyDemonConnect's route can't be read");
  assert.equal(t.s.sent.get(), false);
  t.s.sent.set(true);
  net.fetch = () => Promise.reject(new TypeError("Failed to fetch"));
  for (let i = 0; i < 3; i++) {
    await t.s.pollOnce();
  }
  assert.match(t.s.status.get(), /^SkyDemonConnect isn't answering/);
  assert.equal(t.s.sent.get(), false);
  // The flight left: grey.
  t.s.sent.set(true);
  t.s.leaveFlight();
  assert.equal(t.s.sent.get(), false);
});

test("keepTogether: no break between a number and its unit or name", () => {
  const { keepTogether } = app();
  const N = "\u00a0";
  for (const [html, kept] of [
    ["fuel 140 L (37.0 gal)", "fuel 140" + N + "L (37.0" + N + "gal)"],
    ["4:26 h at 8.2 gal/h", "4:26" + N + "h at 8.2" + N + "gal/h"],
    ["130° true, HDG 128°M", "130°" + N + "true, HDG" + N + "128°M"],
    ["start (6 NM away)", "start (6" + N + "NM away)"],
    ["wind 250°T 14 kt", "wind 250°T 14" + N + "kt"],
    ["into 2 of 2 tanks", "into 2 of 2" + N + "tanks"],
    ["ALT 2500, HDG/CRS 133", "ALT" + N + "2500, HDG/CRS" + N + "133"],
    ["TOW 1,038 / 1,111 kg", "TOW" + N + "1,038 / 1,111" + N + "kg"],
    // A list's dots as they are, see listHtml.
    [
      'a<span class="sdc-sep"> · </span>TWR 118.755',
      'a<span class="sdc-sep"> · </span>TWR' + N + "118.755",
    ],
    // Not a word that only starts like a unit, nor a long name.
    ["2 left, 3 hours, Payload 80", "2" + N + "left, 3 hours, Payload 80"],
    ["sizeOf 3", "sizeOf 3"],
    // Its tags as they are, their text kept together.
    [
      '<span class="sdc-mark ok"></span>Fuel 140 L · <td class="TOW 1 L">',
      '<span class="sdc-mark ok"></span>Fuel' +
        N +
        "140" +
        N +
        'L · <td class="TOW 1 L">',
    ],
    ["", ""],
  ]) {
    assert.equal(keepTogether(html), kept, html);
  }
});

test("listHtml: each part an inline block, the dot before each but the first, its text the parts with dots", () => {
  const { listHtml } = app();
  const part = '<span class="sdc-part">';
  const sep = '<span class="sdc-sep"> · </span>';
  assert.equal(
    listHtml(["SCHWEINFURT", "AFIS 122.605", '<span class="sdc-low">x</span>']),
    '<div class="sdc-dots"><div>' +
      part +
      "SCHWEINFURT</span>" +
      part +
      sep +
      "AFIS 122.605</span>" +
      part +
      sep +
      '<span class="sdc-low">x</span></span></div></div>',
  );
  assert.equal(listHtml(["a"]), sdcList("a"));
  assert.equal(listHtml([]), "");
  // Copied, its text reads as the parts with " · " between them.
  const html = listHtml(["a", "b <i>c</i>", "d"]);
  assert.equal(html.replace(/<[^>]*>/g, ""), "a · b c · d");
  assert.equal(sdcFlat(html), "a · b <i>c</i> · d");
  // The dot of a line's first part hidden, see STYLE.
  const { STYLE } = app();
  assert.match(STYLE, /\.sdc-dots \{ overflow: hidden; \}/);
  assert.match(STYLE, /\.sdc-dots > div \{ margin-left: -1em; \}/);
  // The part's padding as wide as the dot's box, and as the clip.
  assert.match(STYLE, /\.sdc-part \{[^}]* padding-left: 1em;/);
  assert.match(STYLE, /\.sdc-part \{ display: inline-block; max-width: 100%;/);
  assert.match(
    STYLE,
    /\.sdc-sep \{ display: inline-block; width: 1em; margin-left: -1em;/,
  );
});

test("Sender: the block times of a flight, from its first tick, also when its first poll comes later", () => {
  const { s, values } = talking({});
  values["SIM ON GROUND"] = 1;
  values["E:ZULU TIME"] = 3600;
  const phase = () => {
    s.refreshPage();
    return s.page.get().phase;
  };
  // A flight that moved off blocks, see Tracker.
  s.startFlight();
  s.tick();
  s.tracker.times.offBlocks = 3600;
  s.tick();
  assert.equal(s.times.get().offBlocks, 3600);
  assert.equal(phase(), "flight");
  // The next one, its first poll before its first tick: before, also
  // after that tick.
  s.leaveFlight();
  s.startFlight();
  assert.equal(s.times.get().offBlocks, null);
  assert.equal(phase(), "before");
  s.tick();
  assert.equal(s.times.get().offBlocks, null);
  assert.equal(phase(), "before");
  // The next one, its first tick before its first poll: what that tick
  // saw stays, e.g. the engine start.
  s.leaveFlight();
  s.tick();
  s.tracker.times.engineStart = 3600;
  s.tick();
  s.startFlight();
  assert.equal(s.times.get().engineStart, 3600);
  assert.equal(phase(), "before");
});

test("Sender: a new flight starts before, its block times over, also before the next tick", async () => {
  const { s, values } = talking({});
  values["SIM ON GROUND"] = 1;
  s.startFlight();
  s.times.set(Object.assign({}, s.tracker.times, { offBlocks: 3600 }));
  s.refreshPage();
  assert.equal(s.page.get().phase, "flight");
  s.setupsRunning = 1;
  s.leaveFlight();
  s.startFlight();
  assert.equal(s.times.get().offBlocks, null);
  assert.equal(s.setupsRunning, 0);
  assert.equal(s.page.get().phase, "before");
  // A set-up of the flight before, done since, counts for none.
  s.setupsRunning = 0;
  const flight = s.flight;
  let told;
  const trying = new Promise((resolve) => {
    told = resolve;
  });
  const saying = s.saySetup(trying);
  assert.equal(s.setupsRunning, 1);
  s.leaveFlight();
  s.startFlight();
  assert.notEqual(s.flight, flight);
  told(null);
  await saying;
  assert.equal(s.setupsRunning, 0);
});

test("blockTimes: in the air for a moment as the flight starts, standing, is no flight", () => {
  // Cold and dark, then high above terrain not loaded yet, not moving,
  // as the sim loads, and down again: no takeoff, landing or on blocks.
  const state = { zulu: 1000, gs: 0, ground: true, running: false };
  const { tick } = tracker(state);
  tick({ lat: 50, lon: 7 });
  for (let i = 0; i < 4; i++) {
    tick({ ground: false, agl: 400, lat: 50, lon: 7 });
  }
  tick({ ground: true, agl: 0, lat: 50, lon: 7 });
  stand(tick, 10);
  const { times } = tick({});
  assert.deepEqual(plain(times), {
    engineStart: null,
    offBlocks: null,
    takeoff: null,
    landing: null,
    onBlocks: null,
    engineStop: null,
  });
  // Nor at parking ready to taxi, the engine running.
  const ready = { zulu: 1000, gs: 0, ground: true, running: true };
  const r = tracker(ready);
  r.tick({ lat: 50, lon: 7, runway: false });
  r.tick({ ground: false, agl: 400, lat: 50, lon: 7 });
  r.tick({ ground: false, agl: 400, lat: 50, lon: 7 });
  r.tick({ ground: true, agl: 0, lat: 50, lon: 7 });
  stand(r.tick, 10);
  assert.equal(r.tick({}).times.landing, null);
  // A flight started in the air flies from its second look, moving.
  const air = { zulu: 1000, gs: 100, ground: false, agl: 2000, running: true };
  const a = tracker(air);
  a.tick({});
  a.tick({});
  assert.equal(a.tick({ ground: true, agl: 0, gs: 50 }).times.landing, 1003);
});

test("Sender: the cockpit set-up's state on the page and to SkyDemonConnect, its power signals at once and after 30 s", async () => {
  const box = { route: LEVEL_ROUTE, urls: [] };
  const { s, values, clock, logged } = coldSender(box);
  await poll(s);
  const waits = "Cockpit set-up waits for the avionics' power";
  assert.equal(s.setupState.get(), COLD_WAITS);
  assert.equal(s.setupStatus.get(), "");
  // Told SkyDemonConnect with the next request, with the flight.
  await poll(s);
  assert.match(
    box.urls[box.urls.length - 1],
    new RegExp(
      "&setup=" + escapeRe(queryEncoded(COLD_WAITS)) + "&flight=1&nonce=",
    ),
  );
  // The power signals as they change, a voltage only as it reaches 1 V
  // or 10 V: the battery on.
  Object.assign(values, {
    "ELECTRICAL MAIN BUS VOLTAGE": 24.2,
    "CIRCUIT GENERAL PANEL ON": 1,
  });
  await poll(s);
  const battery =
    waits +
    "\nFor Aa - Bb: sent by itself at its start" +
    "\nPower: avionics bus 0 V, avionics circuit off, main bus 24 V," +
    " avionics master off, general panel on";
  assert.equal(s.setupState.get(), battery);
  values["ELECTRICAL MAIN BUS VOLTAGE"] = 23.4;
  await poll(s);
  assert.equal(s.setupState.get(), battery);
  // After 30 s, what the aircraft's power signals said, once.
  values["ELECTRICAL MAIN BUS VOLTAGE"] = 27.94;
  clock.now += 30000;
  await poll(s);
  const signals =
    "Power after 30 s: ELECTRICAL AVIONICS BUS VOLTAGE 0 V, CIRCUIT AVIONICS ON 0," +
    " ELECTRICAL MAIN BUS VOLTAGE 27.9 V, AVIONICS MASTER SWITCH:1 0," +
    " CIRCUIT GENERAL PANEL ON 1; powered from the avionics bus at 10 V," +
    " the avionics circuit on, or, where neither had power yet, the main" +
    " bus at 10 V with the avionics master switch on";
  assert.equal(s.setupState.get(), battery + "\n" + signals);
  clock.now += 30000;
  await poll(s);
  assert.equal(
    logged.log.filter((l) => l.includes("Power after 30 s")).length,
    1,
  );
  // The main bus with the avionics master switch on counts as power:
  // it waits for it to last, logged as it turns on.
  values["AVIONICS MASTER SWITCH:1"] = 1;
  await poll(s);
  assert.equal(
    s.setupState.get().split("\n").slice(0, 3).join("\n"),
    waits +
      " to last\nFor Aa - Bb: sent by itself at its start" +
      "\nPower: avionics bus 0 V, avionics circuit off, main bus 28 V," +
      " avionics master on, general panel on",
  );
  assert.ok(
    logged.log.includes(
      "[SkyDemonConnect] the avionics' power is on: avionics bus 0 V," +
        " avionics circuit off, main bus 28 V, avionics master on," +
        " general panel on",
    ),
  );
  stable(box);
  await poll(s);
  assert.equal(s.setupStatus.get(), AP_SET);
  assert.equal(s.setupState.get(), "");
  // That it started went to SkyDemonConnect, before what it did.
  assert.match(
    decodeURIComponent(box.urls[box.urls.length - 1]),
    /&setup=Cockpit set-up started: the avionics' power lasted, setting up\nFor Aa - Bb: sent by itself at its start&/,
  );
  // What it did goes to SkyDemonConnect too, with the flight.
  await poll(s);
  const url = box.urls[box.urls.length - 1];
  assert.match(url, /&setup=Cockpit%20set%3A%20ALT%203500%2C%20HDG%20090/);
  assert.match(url, /&flight=1&nonce=/);
});

test("Sender: the cockpit set-up waits while off, away from the start or taxiing, not once flown", async () => {
  // Off as the route comes: set up as the switch is turned on with a
  // tap, at once, or as SkyDemonConnect tells it, with the next poll.
  const off = {
    route: Object.assign({}, LEVEL_ROUTE, { cockpitSetup: false }),
  };
  const t = autopilotSender(off);
  await poll(t.s);
  await poll(t.s);
  assert.deepEqual(t.keys, []);
  assert.equal(t.s.setupState.get(), "Cockpit not set up: it is off" + ARMED);
  t.s.setupSwitch.on.set(true);
  t.s.setupSwitch.changed(true);
  await settle();
  assert.deepEqual(t.keys, [3500]);
  assert.equal(t.s.setupStatus.get(), AP_SET);

  const told = {
    route: Object.assign({}, LEVEL_ROUTE, { cockpitSetup: false }),
  };
  const u = autopilotSender(told);
  await poll(u.s);
  told.route = LEVEL_ROUTE;
  await poll(u.s);
  await poll(u.s);
  assert.deepEqual(u.keys, [3500]);

  // Taxiing, as it was sent: once it stops.
  const taxi = { route: LEVEL_ROUTE };
  const v = autopilotSender(taxi);
  v.values["GROUND VELOCITY"] = 8;
  await poll(v.s);
  assert.equal(taxi.sent.length, 1);
  assert.deepEqual(v.keys, []);
  assert.equal(v.s.setupState.get(), "Cockpit not set up: taxiing" + ARMED);
  // Why on the line of the fuel and payload, not waiting for it.
  assert.equal(v.s.setupPending(LEVEL_ROUTE), false);
  v.values["GROUND VELOCITY"] = 0;
  await poll(v.s);
  assert.deepEqual(v.keys, [3500]);

  // Away from the start, e.g. as the sim moves the aircraft there as the
  // flight starts: once there; once flown, never.
  const away = { route: LEVEL_ROUTE };
  const w = coldSender(away);
  await poll(w.s);
  w.values["PLANE LATITUDE"] = 51;
  w.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await poll(w.s);
  assert.equal(w.s.setup.why, "not at the route's start");
  assert.equal(
    w.s.setupState.get(),
    "Cockpit not set up: not at the route's start" + ARMED,
  );
  w.values["PLANE LATITUDE"] = 50;
  await poll(w.s);
  stable(away);
  await poll(w.s);
  assert.deepEqual(w.keys, [3500]);

  const gone = { route: LEVEL_ROUTE };
  const flown = coldSender(gone);
  await poll(flown.s);
  flown.s.seen = { flew: true, at: null };
  flown.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await poll(flown.s);
  assert.equal(flown.s.setup.waiting, null);
  assert.equal(
    flown.s.setupState.get(),
    "Cockpit not set up: the aircraft has flown" + ARMED,
  );
  stable(gone);
  await poll(flown.s);
  assert.deepEqual(flown.keys, []);
});

test("Sender: why the cockpit set-up didn't load the fuel and payload, on their line", () => {
  const { s } = talking({});
  const why = () => {
    s.refreshPage();
    return s.page.get().load;
  };
  s.route = ROUTE;
  s.canLoad.set(true);
  s.setup.state = "Cockpit not set up: taxiing";
  assert.equal(why(), "Not loaded by the cockpit set-up: taxiing");
  s.setup.state = "Cockpit set-up waits for the avionics' power";
  assert.equal(
    why(),
    "Not loaded by the cockpit set-up: it waits for the avionics' power",
  );
  s.setup.state = "";
  // Sent with a tap, which sets up too: nothing more to say.
  s.sentId = "r";
  assert.equal(why(), "Not loaded by the cockpit set-up");
});

test("Sender: the route plugin's cockpit set-up while it waits, on the page after its avionics' name", async () => {
  const box = {
    route: Object.assign({}, LEVEL_ROUTE, {
      cockpitSetupState:
        "Cockpit set-up waits for the avionics' power\nPower after 30 s: …",
    }),
    g1000: true,
    avionics: "G3000",
  };
  const { s } = autopilotSender(box);
  await poll(s);
  assert.equal(
    s.setupState.get(),
    "The G3000: Cockpit set-up waits for the avionics' power\nPower after 30 s: …",
  );
  assert.equal(s.setupStatus.get(), "");
  // Done: what it did instead.
  box.route = Object.assign({}, LEVEL_ROUTE, {
    cockpitSetupDone: "Cockpit set: HDG 090",
  });
  await poll(s);
  assert.equal(s.setupState.get(), "");
  assert.match(s.setupStatus.get(), /^The G3000: Cockpit set 01:00Z: HDG 090/);
});

test("view: the status line says what the cockpit set-up does, in grey, its lines below", () => {
  const { sender, r } = viewed();
  sender.status.set("Handed to the avionics at 01:00Z");
  sender.sent.set(true);
  sender.setupState.set(
    "Cockpit set-up waits for the avionics' power\nPower after 30 s: …",
  );
  const line = r.statusLine.instance.innerHTML;
  assert.match(
    line,
    /<span class="sdc-mark"><\/span>Cockpit set-up waits for the avionics&#39; power<\/div>$/,
  );
  assert.match(r.statusMore.instance.innerHTML, /Power after 30 s: …/);
  // What it did, once it did, instead.
  sender.setupStatus.set("Cockpit set 01:00Z: HDG 090");
  assert.match(
    r.statusLine.instance.innerHTML,
    /<span class="sdc-mark ok"><\/span>Cockpit set 01:00Z: HDG.090<\/div>$/,
  );
});

// NAV_ROUTE's, with the tanks full.
const FULL_ROUTE = Object.assign({}, NAV_ROUTE, {
  id: "n2",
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
  assert.match(
    s.loadStatus.get(),
    /^Fuel and payload loaded again at 01:00Z, changed in SkyDemon: fuel 151\.4 L/,
  );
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
  // Once a route: back to the first, as the aircraft holds what was put
  // in last.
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
  assert.match(
    notes.at(-1),
    /^Fuel and payload of .* only partly loaded again, changed in SkyDemon$/,
  );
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

test("cockpit set-up: QNH, set whatever the altimeter held, not taken, or without the sim's pressure", async () => {
  const kept = { route: NAV_ROUTE };
  const t = cockpitSender(kept);
  await poll(t.s);
  assert.ok(
    t.s.setupLines
      .get()
      .includes("Altimeter set to QNH 1018 hPa: the sim's sea-level pressure"),
  );

  // Changed since the flight's first poll, e.g. as the altimeter
  // restores its own setting as it boots: set all the same.
  const booted = { route: null };
  const u = withoutAirport(cockpitSender(booted));
  await poll(u.s);
  u.values["KOHLSMAN SETTING MB:1"] = 1015;
  booted.route = NAV_ROUTE;
  await poll(u.s);
  assert.ok(
    u.s.setupLines
      .get()
      .includes("Altimeter set to QNH 1018 hPa: the sim's sea-level pressure"),
  );
  assert.equal(u.values["KOHLSMAN SETTING MB:1"], 1018);

  const ignored = { route: NAV_ROUTE };
  const v = cockpitSender(ignored, {}, ["K:BAROMETRIC", "K:KOHLSMAN_SET"]);
  await poll(v.s);
  assert.match(v.s.setupStatus.get(), /; not taken: QNH$/);
  assert.ok(
    v.s.setupLines
      .get()
      .includes("Altimeter QNH 1018 hPa not taken by this aircraft"),
  );

  // On STD, as WT's G3000 stays, BAROMETRIC taken as the preselected
  // QNH: not taken, said why.
  const std = { route: NAV_ROUTE };
  const x = cockpitSender(
    std,
    { "L:XMLVAR_Baro1_ForcedToSTD": 1, "KOHLSMAN SETTING MB:1": 1013.25 },
    ["K:BAROMETRIC"],
  );
  await poll(x.s);
  assert.match(x.s.setupStatus.get(), /; not taken: QNH$/);
  // Nor KOHLSMAN_SET, which the G3000 would pass to the sim's altimeter
  // on STD: see qnhSet.
  assert.ok(!x.all.some(([event]) => event === "K:KOHLSMAN_SET"));
  assert.ok(
    x.s.setupLines
      .get()
      .includes(
        "Altimeter QNH 1018 hPa not taken by this aircraft (the altimeter is on STD)",
      ),
  );
  // The L:var left on, e.g. by another aircraft, with the altimeter at
  // the QNH: taken.
  const left = { route: NAV_ROUTE };
  const z = cockpitSender(left, {
    "L:XMLVAR_Baro1_ForcedToSTD": 1,
    "KOHLSMAN SETTING MB:1": 1013.25,
  });
  await poll(z.s);
  assert.ok(
    z.s.setupLines
      .get()
      .includes("Altimeter set to QNH 1018 hPa: the sim's sea-level pressure"),
  );
  const off = { route: NAV_ROUTE };
  const y = cockpitSender(off, { "KOHLSMAN SETTING MB:1": 1013.25 });
  Object.defineProperty(y.values, "L:XMLVAR_Baro1_ForcedToSTD", {
    get: () => (y.values["KOHLSMAN SETTING MB:1"] === 1013.25 ? 1 : 0),
  });
  await poll(y.s);
  assert.ok(
    y.s.setupLines
      .get()
      .includes("Altimeter set to QNH 1018 hPa: the sim's sea-level pressure"),
  );

  const none = { route: NAV_ROUTE };
  const w = cockpitSender(none, { "SEA LEVEL PRESSURE": 0 });
  await poll(w.s);
  assert.ok(
    w.s.setupLines
      .get()
      .includes("QNH not set: no sea-level pressure from the sim"),
  );
});

/**
 * The box of cockpitSender's at the airport code, at EDAA's place, its
 * facility with more, of the route route: NAV_ROUTE without one.
 */
function qnhBox(code, more, route) {
  return {
    route: route || NAV_ROUTE,
    facilities: [
      Object.assign({}, NAV_FACILITIES[0], simFac("A", code, 50, 7), more),
    ].concat(NAV_FACILITIES.slice(1)),
  };
}

/**
 * What the set-up at the airport code, see qnhBox, of a sea-level
 * pressure of hpa sets and says of the QNH, of o: in an aircraft that
 * doesn't take the key events in o.ignores, of o.values besides, its
 * facility with o.fac, the box with o.box, o.before given the sender
 * before the set-up: { line, set, got, status }, set the QNH's key
 * events and the G3000's preselect, in order.
 */
async function qnhAt(code, hpa, o = {}) {
  const box = Object.assign(qnhBox(code, o.fac), o.box);
  const t = cockpitSender(
    box,
    Object.assign({ "SEA LEVEL PRESSURE": hpa }, o.values),
    o.ignores,
  );
  const set = [];
  const preselect = "L:XMLVAR_Baro1_SavedPressure";
  Object.defineProperty(t.values, preselect, {
    set: (v) => {
      set.push([preselect, v]);
    },
  });
  if (o.before) {
    o.before(t);
  }
  await poll(t.s);
  return {
    line: t.s.setupLines.get().find((l) => /QNH/.test(l)),
    set: t.all
      .filter(([event]) => /KOHLSMAN|BAROMETRIC/.test(event))
      .concat(set),
    got: t.values["KOHLSMAN SETTING MB:1"],
    status: t.s.setupStatus.get(),
  };
}

test("cockpit set-up: the QNH rounded down, in whole hPa or 0.01 inHg as the field gives it, set and told as one", async () => {
  // As the G1000 NXi shows 1028.6 hPa: 1028, never 1029.
  const down = await qnhAt("EDMK", 1028.6);
  assert.equal(
    down.line,
    "Altimeter set to QNH 1028 hPa: the sim's sea-level pressure",
  );
  assert.deepEqual(plain(down.set), [
    ["K:BAROMETRIC", 0],
    ["K:KOHLSMAN_SET", 1028 * 16],
  ]);
  assert.equal(down.got, 1028);
  assert.match(down.status, /, QNH 1028, /);
  // Whole already, also a hair below as a float may read.
  for (const hpa of [1028, 1027.9999]) {
    const whole = await qnhAt("EDMK", hpa);
    assert.equal(
      whole.line,
      "Altimeter set to QNH 1028 hPa: the sim's sea-level pressure",
    );
    assert.equal(whole.got, 1028);
  }
  // At a field that gives it in inHg: to 0.01 inHg, set as exactly that,
  // so that an inHg display shows 29.92 of the standard 1013.25 hPa.
  const k = await qnhAt("KAAA", 1013.25);
  assert.equal(
    k.line,
    "Altimeter set to QNH 29.92 inHg: the sim's sea-level pressure",
  );
  assert.deepEqual(plain(k.set), [
    ["K:BAROMETRIC", 0],
    ["K:KOHLSMAN_SET", Math.round(29.92 * 33.8639 * 16)],
  ]);
  assert.equal(k.got, Math.round(29.92 * 33.8639 * 16) / 16);
  assert.equal((k.got / 33.8639).toFixed(2), "29.92");
  assert.match(k.status, /, QNH 29\.92, /);
  // A hair below 29.92 inHg, as a float may read: 29.92.
  const hair = await qnhAt("KAAA", 1013.2078879999);
  assert.match(hair.line, /QNH 29\.92 inHg/);
  // Of the sim's own hPa of an inHg, also as a 32-bit float: every
  // hundredth as itself.
  for (const perInHg of [33.8638864, 33.86389]) {
    for (const inHg of ["28.00", "29.91", "29.92", "30.00", "31.49"]) {
      const exact = Math.fround(Number(inHg) * perInHg);
      const { line } = await qnhAt("KAAA", exact);
      assert.equal(
        line,
        "Altimeter set to QNH " + inHg + " inHg: the sim's sea-level pressure",
      );
    }
  }
  // Down, also in Canada; by the sim's region where the ident is no ICAO
  // code, e.g. a US field's; in hPa where neither is of one.
  const c = await qnhAt("CYOW", 1028.6);
  assert.equal(
    c.line,
    "Altimeter set to QNH 30.37 inHg: the sim's sea-level pressure",
  );
  const lid = await qnhAt("1G4", 1028.6, { fac: { region: "K2" } });
  assert.match(lid.line, /QNH 30\.37 inHg/);
  for (const code of [
    "PHNL",
    "PAFA",
    "MMMX",
    "RJTT",
    "TJSJ",
    "MZBZ",
    "MYNN",
    // American Samoa's and Palmyra's, of prefixes shared with others.
    "NSTU",
    "NSFQ",
    "NSAS",
    "PLPA",
  ]) {
    const inHg = await qnhAt(code, 1028.6);
    assert.match(inHg.line, /QNH 30\.37 inHg/);
  }
  for (const [code, region] of [
    ["1G4", ""],
    ["RKSI", ""],
    ["MGGT", ""],
    ["MRLB", ""],
    ["PLCH", ""],
    ["NSFA", ""],
    ["EKCH", "K2"],
  ]) {
    const hpa = await qnhAt(code, 1028.6, { fac: { region } });
    assert.match(hpa.line, /QNH 1028 hPa/);
  }
  // Without a code or a region, by its place; with one, by that.
  for (const [code, region, lat, lon, told] of [
    ["1G4", "", 36, -113.8, "30.37 inHg"],
    ["CEZ3", "", 53.4, -113.1, "30.37 inHg"],
    ["1G4", "", 47, 8, "1028 hPa"],
    ["1G4", "ED", 36, -113.8, "1028 hPa"],
  ]) {
    const { line } = await qnhAt(code, 1028.6, {
      fac: { region, lat, lon },
      values: { "PLANE LATITUDE": lat, "PLANE LONGITUDE": lon },
      box: {
        route: Object.assign({}, NAV_ROUTE, {
          points: NAV_ROUTE.points.map((p, i) =>
            i === 0 ? Object.assign({}, p, { lat, lon }) : p,
          ),
        }),
      },
    });
    assert.equal(
      line,
      "Altimeter set to QNH " + told + ": the sim's sea-level pressure",
    );
  }
  // The sim doesn't find the departure: by the route's code of it.
  for (const [code, told] of [
    ["KAAA", "30.37 inHg"],
    ["EDAA", "1028 hPa"],
  ]) {
    const { line } = await qnhAt("XXXX", 1028.6, {
      box: {
        route: Object.assign({}, NAV_ROUTE, {
          airports: [code, "EDBB"],
        }),
        facilities: NAV_FACILITIES.slice(1),
      },
    });
    assert.equal(
      line,
      "Altimeter set to QNH " + told + ": the sim's sea-level pressure",
    );
  }
  // Out of range, as it would be told: not set at all.
  const top = await qnhAt("EDMK", 1100.9);
  assert.match(top.line, /^Altimeter set to QNH 1100 hPa/);
  for (const [code, hpa, told] of [
    ["EDMK", 1101, "1101 hPa"],
    ["EDMK", 899.9, "899 hPa"],
    ["KAAA", 1101, "32.51 inHg"],
    ["KAAA", 899.9, "26.57 inHg"],
  ]) {
    const out = await qnhAt(code, hpa);
    assert.deepEqual(plain(out.set), []);
    assert.equal(
      out.line,
      "QNH not set: the sim's sea-level pressure of " +
        told +
        " is out of range",
    );
    assert.equal(out.got, 1013.25);
  }
});

test("cockpit set-up: the QNH of an aircraft that takes BAROMETRIC alone, or no BAROMETRIC, and on STD", async () => {
  // It holds the sim's pressure: taken, the line and the summary saying
  // what it shows where that isn't the QNH told.
  const near = await qnhAt("EDMK", 1018.2, { ignores: ["K:KOHLSMAN_SET"] });
  assert.equal(
    near.line,
    "Altimeter set to QNH 1018 hPa: the sim's sea-level pressure",
  );
  const far = await qnhAt("EDMK", 1028.6, { ignores: ["K:KOHLSMAN_SET"] });
  assert.equal(far.got, 1028.6);
  assert.equal(
    far.line,
    "Altimeter set to QNH 1028 hPa: the sim's sea-level pressure (taken as 1029 hPa)",
  );
  assert.match(far.status, /, QNH 1029, /);
  const k = await qnhAt("KAAA", 1013.6, { ignores: ["K:KOHLSMAN_SET"] });
  assert.equal(
    k.line,
    "Altimeter set to QNH 29.93 inHg: the sim's sea-level pressure",
  );
  const kFar = await qnhAt("KAAA", 1014.1, { ignores: ["K:KOHLSMAN_SET"] });
  assert.equal(
    kFar.line,
    "Altimeter set to QNH 29.94 inHg: the sim's sea-level pressure (taken as 29.95 inHg)",
  );
  assert.match(kFar.status, /, QNH 29\.95, /);
  // Set by the G1000 NXi of its setting in inHg to 0.01, as it leaves
  // STD: 1028 hPa as 30.36 inHg, 1028.11 hPa, taken as set.
  const nxi = await qnhAt("EDMK", 1028.6, {
    before: (t) => {
      Object.defineProperty(t.values, "K:KOHLSMAN_SET", {
        set: () => {
          t.values["KOHLSMAN SETTING MB:1"] = 30.36 * 33.8639;
        },
      });
    },
  });
  assert.equal(
    nxi.line,
    "Altimeter set to QNH 1028 hPa: the sim's sea-level pressure",
  );
  assert.match(nxi.status, /, QNH 1028, /);
  // BAROMETRIC refused: no KOHLSMAN_SET after it.
  const box = { route: NAV_ROUTE, refused: ["K:BAROMETRIC"] };
  const r = cockpitSender(box);
  await poll(r.s);
  assert.ok(!r.all.some(([event]) => event === "K:KOHLSMAN_SET"));
  assert.match(r.s.setupStatus.get(), /; not taken: QNH$/);
  // On STD, as WT's G3000 with its baro preselect stays: the preselect
  // set to the QNH told, as WT's G3000 sets it, never KOHLSMAN_SET.
  const std = {
    "L:XMLVAR_Baro1_ForcedToSTD": 1,
    "KOHLSMAN SETTING MB:1": 1013.25,
  };
  const g = await qnhAt("EDMK", 1028.6, {
    ignores: ["K:BAROMETRIC"],
    values: std,
  });
  assert.deepEqual(plain(g.set), [
    ["K:BAROMETRIC", 0],
    ["L:XMLVAR_Baro1_SavedPressure", 1028 * 16],
  ]);
  assert.equal(
    g.line,
    "Altimeter QNH 1028 hPa not taken by this aircraft (the altimeter is on STD)",
  );
  const gk = await qnhAt("KAAA", 1013.6, {
    ignores: ["K:BAROMETRIC"],
    values: std,
  });
  assert.deepEqual(plain(gk.set), [
    ["K:BAROMETRIC", 0],
    ["L:XMLVAR_Baro1_SavedPressure", Math.round(29.93 * 33.8639 * 16)],
  ]);
  // A QNH that reads as the standard pressure, on STD, is taken as it
  // is, also of a flag left on by another aircraft in one that takes
  // BAROMETRIC: never held on STD.
  for (const [code, ignores, told] of [
    ["KAAA", ["K:BAROMETRIC"], "29.92 inHg"],
    ["KAAA", [], "29.92 inHg"],
    ["EDMK", ["K:BAROMETRIC"], "1013 hPa"],
    ["EDMK", [], "1013 hPa"],
  ]) {
    const isa = await qnhAt(code, 1013.25, { ignores, values: std });
    assert.equal(
      isa.line,
      "Altimeter set to QNH " + told + ": the sim's sea-level pressure",
    );
    assert.doesNotMatch(isa.status, /not taken/);
  }
  // Also of any pressure that rounds down to it, held on STD.
  for (const [code, hpa, told] of [
    ["EDMK", 1013, "1013 hPa"],
    ["EDMK", 1013.6, "1013 hPa"],
    ["EDMK", 1013.9, "1013 hPa"],
    ["KAAA", 1013.5, "29.92 inHg"],
  ]) {
    const near = await qnhAt(code, hpa, {
      ignores: ["K:BAROMETRIC"],
      values: std,
    });
    assert.equal(
      near.line,
      "Altimeter set to QNH " + told + ": the sim's sea-level pressure",
    );
    assert.doesNotMatch(near.status, /not taken/);
  }
  // The flag left on by another aircraft, in one that takes BAROMETRIC,
  // the pressure near the standard one: set to the QNH, never on STD.
  for (const [hpa, told] of [
    [1013.1, "29.91"],
    [1013.15, "29.91"],
    [1013.4, "29.92"],
  ]) {
    const flag = await qnhAt("KAAA", hpa, { values: std });
    assert.equal(
      flag.line,
      "Altimeter set to QNH " + told + " inHg: the sim's sea-level pressure",
    );
    const raw = Math.round(Number(told) * 33.8639 * 16);
    assert.deepEqual(plain(flag.set), [
      ["K:BAROMETRIC", 0],
      ["K:KOHLSMAN_SET", raw],
    ]);
    assert.equal(flag.got, raw / 16);
    assert.doesNotMatch(flag.status, /not taken/);
  }
  // Started over during the wait: the preselect not set of the set-up
  // before.
  const waits = Object.assign(qnhBox("EDMK"), {
    timers: [15000, 1000, 2000],
    caught: {},
  });
  const over = cockpitSender(
    waits,
    Object.assign({ "SEA LEVEL PRESSURE": 1028.6 }, std),
    ["K:BAROMETRIC"],
  );
  const preselects = [];
  Object.defineProperty(over.values, "L:XMLVAR_Baro1_SavedPressure", {
    set: (v) => {
      preselects.push(v);
    },
  });
  await poll(over.s);
  assert.equal(typeof waits.caught[500], "function");
  over.s.setup.startOver();
  waits.caught[500]();
  await settle();
  assert.deepEqual(preselects, []);
  assert.ok(!over.all.some(([event]) => event === "K:KOHLSMAN_SET"));
  // An altimeter that leaves STD after BAROMETRIC, slower, as MSFS's own
  // gauges may: KOHLSMAN_SET after the wait, BARO_WAIT_MS by the clock,
  // not at once.
  /** @type {number[]} */
  const at = [];
  const slow = await qnhAt("EDMK", 1028.6, {
    ignores: ["K:BAROMETRIC"],
    values: std,
    box: { advance: [500] },
    before: (t) => {
      const sent = Object.getOwnPropertyDescriptor(t.values, "K:BAROMETRIC");
      Object.defineProperty(t.values, "K:BAROMETRIC", {
        set: (v) => {
          at.push(t.clock.now);
          sent.set(v);
        },
      });
      Object.defineProperty(t.values, "L:XMLVAR_Baro1_ForcedToSTD", {
        get: () => (at.length > 0 && t.clock.now < at[0] + 500 ? 1 : 0),
      });
    },
  });
  assert.deepEqual(plain(slow.set), [
    ["K:BAROMETRIC", 0],
    ["K:KOHLSMAN_SET", 1028 * 16],
  ]);
  assert.equal(slow.got, 1028);
});

test("cockpit set-up: the QNH of an altimeter of whole hPa is taken, as it shows it", async () => {
  const whole = (event) => (t) => {
    const sent = Object.getOwnPropertyDescriptor(t.values, event);
    Object.defineProperty(t.values, event, {
      set: (v) => {
        sent.set(v);
        const name = "KOHLSMAN SETTING MB:1";
        t.values[name] = Math.round(t.values[name]);
      },
    });
  };
  // 29.93 inHg, 1013.56 hPa, kept as 1014.
  const inHg = await qnhAt("KAAA", 1013.6, {
    before: whole("K:KOHLSMAN_SET"),
  });
  assert.equal(inHg.got, 1014);
  assert.equal(
    inHg.line,
    "Altimeter set to QNH 29.93 inHg: the sim's sea-level pressure (taken as 29.94 inHg)",
  );
  assert.doesNotMatch(inHg.status, /not taken/);
  // One that takes BAROMETRIC alone, 1028.6 hPa as 1029.
  const alone = await qnhAt("EDMK", 1028.6, {
    ignores: ["K:KOHLSMAN_SET"],
    before: whole("K:BAROMETRIC"),
  });
  assert.equal(alone.got, 1029);
  assert.equal(
    alone.line,
    "Altimeter set to QNH 1028 hPa: the sim's sea-level pressure (taken as 1029 hPa)",
  );
  assert.doesNotMatch(alone.status, /not taken/);
  // One that rounds down, to whole hPa or 0.01 inHg: shown as told, it is
  // said so.
  const down = (to) => (t) => {
    const sent = Object.getOwnPropertyDescriptor(t.values, "K:KOHLSMAN_SET");
    Object.defineProperty(t.values, "K:KOHLSMAN_SET", {
      set: (v) => {
        sent.set(v);
        t.values["KOHLSMAN SETTING MB:1"] = to;
      },
    });
  };
  const hpa = await qnhAt("KAAA", 1013.6, { before: down(1013) });
  assert.equal(
    hpa.line,
    "Altimeter set to QNH 29.93 inHg: the sim's sea-level pressure (taken as 29.91 inHg)",
  );
  assert.doesNotMatch(hpa.status, /not taken/);
  const hundredth = await qnhAt("EDMK", 1028.6, {
    before: down(30.35 * 33.8639),
  });
  assert.equal(
    hundredth.line,
    "Altimeter set to QNH 1028 hPa: the sim's sea-level pressure",
  );
  assert.match(hundredth.status, /, QNH 1028, /);
});

test("cockpit set-up: the QNH read again, at the sim's pressure or set again, as the altimeter shows it", async () => {
  const MB = "KOHLSMAN SETTING MB:1";
  const start = async (ignores) => {
    const box = Object.assign(qnhBox("EDMK"), {
      timers: [15000, 1000, 2000, 500],
      caught: {},
    });
    const t = cockpitSender(box, { "SEA LEVEL PRESSURE": 1028.6 }, ignores);
    await poll(t.s);
    const again = async () => {
      box.caught[10000]();
      await settle();
    };
    const line = () => t.s.setupLines.get().find((l) => /QNH/.test(l));
    return { t, again, line };
  };
  const told = "Altimeter set to QNH 1028 hPa: the sim's sea-level pressure";
  // The pilot's B key, then taxiing: the QNH all the same, as shown.
  const b = await start();
  assert.equal(b.line(), told);
  b.t.values[MB] = 1028.6;
  b.t.values["GROUND VELOCITY"] = 12;
  await b.again();
  assert.equal(b.line(), told + " (taken as 1029 hPa)");
  assert.match(b.t.s.setupStatus.get(), /, QNH 1029, /);
  assert.doesNotMatch(b.t.s.setupStatus.get(), /not taken/);

  // Put back while booting, after KOHLSMAN_SET was dropped: set again,
  // the summary as it shows now.
  const ignores = ["K:KOHLSMAN_SET"];
  const c = await start(ignores);
  assert.match(c.t.s.setupStatus.get(), /, QNH 1029, /);
  ignores.pop();
  c.t.values[MB] = 1013.25;
  await c.again();
  await c.again();
  assert.equal(c.t.values[MB], 1028);
  assert.equal(
    c.line(),
    told + " (set again after the aircraft put back 1013 hPa)",
  );
  assert.match(c.t.s.setupStatus.get(), /, QNH 1028, /);
});

test("cockpit set-up: the QNH set also where the sim doesn't answer BAROMETRIC in time", async () => {
  const late = await qnhAt("EDMK", 1028.6, {
    box: {
      late: ["K:BAROMETRIC"],
      timers: [15000, 1000, 2000, 500, 10000],
    },
  });
  assert.deepEqual(plain(late.set), [
    ["K:BAROMETRIC", 0],
    ["K:KOHLSMAN_SET", 1028 * 16],
  ]);
  assert.equal(late.got, 1028);
  assert.equal(
    late.line,
    "Altimeter set to QNH 1028 hPa: the sim's sea-level pressure",
  );
});

test("cockpit set-up: the QNH on the other altimeters too, where KOHLSMAN_SET sets the first only", async () => {
  // What altimeter o.index, 2 without, got by its index, and what it held
  // after BAROMETRIC, which sets it with both true, o.slow ms later, in an
  // aircraft of o, see qnhAt.
  const second = async (both, o = {}) => {
    const SECOND = "KOHLSMAN SETTING MB:" + (o.index || 2);
    const calls = [];
    let held = NaN;
    const a = await qnhAt(
      "EDMK",
      1028.6,
      Object.assign({}, o, {
        values: Object.assign({ [SECOND]: 1013.25 }, o.values),
        box: {
          advance: [500],
          globals: {
            RegisterViewListener: (name, ready) => {
              calls.push(name);
              ready();
            },
            Coherent: {
              call: (...args) => {
                calls.push(args);
                return o.fails
                  ? Promise.reject(new Error("no listener"))
                  : Promise.resolve();
              },
            },
          },
        },
        before: (t) => {
          const sent = Object.getOwnPropertyDescriptor(
            t.values,
            "K:BAROMETRIC",
          );
          Object.defineProperty(t.values, "K:BAROMETRIC", {
            set: (v) => {
              sent.set(v);
              if (both) {
                const at = t.clock.now + (o.slow || 0);
                Object.defineProperty(t.values, SECOND, {
                  get: () =>
                    t.clock.now >= at
                      ? t.values["SEA LEVEL PRESSURE"]
                      : 1013.25,
                });
              }
              held = t.values[SECOND];
            },
          });
        },
      }),
    );
    return { calls: plain(calls), held, line: a.line };
  };
  const told = "Altimeter set to QNH 1028 hPa: the sim's sea-level pressure";
  const one = await second(true);
  assert.equal(one.held, 1028.6);
  assert.deepEqual(one.calls, [
    "JS_LISTENER_KEYEVENT",
    ["TRIGGER_KEY_EVENT", "KOHLSMAN_SET", false, 1028 * 16, 2, 0],
  ]);
  assert.equal(one.line, told);
  // Never fails, where the sim refuses it.
  assert.equal((await second(true, { fails: true })).line, told);
  // Also one the sim has set only a moment later.
  const slow = await second(true, { slow: 500 });
  assert.equal(slow.held, 1013.25);
  assert.deepEqual(slow.calls, one.calls);
  // The standby one too, where the first stays on STD, as a G3000's.
  const std = await second(true, {
    index: 3,
    ignores: ["K:BAROMETRIC"],
    values: { "L:XMLVAR_Baro1_ForcedToSTD": 1 },
  });
  assert.deepEqual(std.calls, [
    "JS_LISTENER_KEYEVENT",
    ["TRIGGER_KEY_EVENT", "KOHLSMAN_SET", false, 1028 * 16, 3, 0],
  ]);
  assert.match(
    std.line,
    /not taken by this aircraft \(the altimeter is on STD/,
  );
  // Not one BAROMETRIC left as it was, nor where the first didn't take
  // KOHLSMAN_SET.
  assert.deepEqual((await second(false)).calls, []);
  const alone = await second(true, { ignores: ["K:KOHLSMAN_SET"] });
  assert.deepEqual(alone.calls, []);
});

test("cockpit set-up: the QNH kept, put back and set again, said in the unit it is told in", async () => {
  // At a field of inHg, after the set-up without a route: the pilot's
  // own since stays, as the route's set-up says.
  const box = qnhBox("KAAA", {}, FAR_OLD_ROUTE);
  const t = cockpitSender(box, { "SEA LEVEL PRESSURE": 1015.95 });
  await poll(t.s);
  assert.ok(
    t.s.setupLines
      .get()
      .includes(
        "Altimeter set to QNH 30.00 inHg: the sim's sea-level pressure",
      ),
  );
  t.values["KOHLSMAN SETTING MB:1"] = 30.01 * 33.8639;
  box.route = NAV_ROUTE;
  await poll(t.s);
  assert.ok(
    t.s.setupLines
      .get()
      .includes(
        "QNH 30.01 inHg stays, not set to 30.00 inHg: you changed it after the set-up",
      ),
    t.s.setupLines.get().join("\n"),
  );

  // Put back by the aircraft after the read back: set again, said so.
  const back = Object.assign(qnhBox("KAAA"), {
    timers: [15000, 1000, 2000, 500],
    caught: {},
  });
  const u = cockpitSender(back, { "SEA LEVEL PRESSURE": 1015.95 });
  await poll(u.s);
  u.values["KOHLSMAN SETTING MB:1"] = 30.01 * 33.8639;
  back.caught[10000]();
  await settle();
  back.caught[10000]();
  await settle();
  assert.ok(
    u.s.setupLines
      .get()
      .includes(
        "Altimeter set to QNH 30.00 inHg: the sim's sea-level pressure (set again after the aircraft put back 30.01 inHg)",
      ),
    u.s.setupLines.get().join("\n"),
  );
});

test("Sender: what the cockpit set-up waited for goes with the route it waited for, said, and comes back with it", async () => {
  // Waiting for the avionics' power, a newer route comes, whose send
  // hangs: the page and SkyDemonConnect hear why the wait went.
  const box = { route: LEVEL_ROUTE, urls: [] };
  const { s, logged } = coldSender(box);
  await poll(s);
  assert.equal(s.setupState.get(), COLD_WAITS);
  box.route = Object.assign({}, LEVEL_ROUTE, { id: "r2" });
  box.sendHangs = true;
  await poll(s);
  await poll(s);
  assert.equal(s.setup.waiting, null);
  const forgot = "Cockpit set-up forgot Aa - Bb: another route came";
  assert.equal(s.setupState.get(), forgot);
  assert.match(
    box.urls[box.urls.length - 1],
    new RegExp("&setup=" + escapeRe(queryEncoded(forgot)) + "&"),
  );
  assert.equal(
    s.notLoadedText(box.route),
    "Not loaded by the cockpit set-up: it forgot Aa - Bb: another route came",
  );
  assert.ok(
    logged.log.includes(
      "[SkyDemonConnect] cockpit set-up for Aa - Bb forgotten: another" +
        " route came; armed again once it is the route again",
    ),
  );
  // The route back, e.g. saved again as it was: it waits again.
  box.route = LEVEL_ROUTE;
  await poll(s);
  await poll(s);
  assert.equal(
    s.setupState.get(),
    COLD_WAITS.replace(
      "sent by itself at its start",
      "armed again after another route came",
    ),
  );
});

test("Sender: the cockpit set-up goes on as SkyDemonConnect answers for a moment without the route, or not at all", async () => {
  // As in a pilot's log: the route sent at its start, cold and dark, an
  // answer without a route, the next with it again. The wait was gone,
  // the page and the log silent, and the route, the same, not sent again
  // to set it up.
  for (const gap of ["none", "down"]) {
    const box = { route: LEVEL_ROUTE, urls: [] };
    const { s, values, clock } = coldSender(box);
    s.canLoad.set(true);
    await poll(s);
    assert.equal(s.setupState.get(), COLD_WAITS, gap);
    let why = "SkyDemonConnect answered without a route";
    if (gap === "none") {
      box.route = null;
      await poll(s);
    } else {
      why = "SkyDemonConnect isn't answering";
      box.offline = true;
      for (let i = 0; i < 3; i++) {
        await poll(s);
      }
      box.offline = false;
    }
    await poll(s);
    assert.equal(
      s.setupState.get(),
      "Cockpit set-up forgot Aa - Bb: " + why,
      gap,
    );
    box.route = LEVEL_ROUTE;
    await poll(s);
    await poll(s);
    assert.equal(box.sent.length, 1, gap);
    const again = COLD_WAITS.replace(
      "sent by itself at its start",
      "armed again after " + why,
    );
    assert.equal(s.setupState.get(), again, gap);
    s.refreshPage();
    assert.equal(s.page.get().load, null, gap);
    // Its power signals after 30 s, and set up once the power lasted.
    clock.now += 30000;
    await poll(s);
    assert.match(s.setupState.get(), /\nPower after 30 s: /, gap);
    values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
    await poll(s);
    stable(box);
    await poll(s);
    assert.equal(s.setupStatus.get(), AP_SET, gap);
  }
});

test("Sender: the cockpit set-up of a flight left goes with it, said; the next sets up its own route anew", async () => {
  const box = { route: LEVEL_ROUTE, urls: [] };
  const { s, keys, values, logged } = coldSender(box);
  await poll(s);
  assert.equal(s.setupState.get(), COLD_WAITS);
  // Left, e.g. as the sim reloads: forgotten, not kept for the next.
  box.state = 1;
  await poll(s);
  assert.equal(s.setup.waiting, null);
  assert.ok(
    logged.log.includes(
      "[SkyDemonConnect] cockpit set-up for Aa - Bb forgotten: the flight was left",
    ),
  );
  // Meanwhile another route from the same start is saved, and the next
  // flight starts powered: that one is sent and set up, not the one of
  // the flight before.
  const r2 = Object.assign({}, LEVEL_ROUTE, {
    id: "r2",
    points: LEVEL_ROUTE.points.map((p, i) =>
      i === 1 ? Object.assign({}, p, { levelFt: 5500 }) : p,
    ),
  });
  box.route = r2;
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  box.state = 3;
  await poll(s);
  await poll(s);
  assert.deepEqual(keys, [5500]);
  assert.equal(s.setupStatus.get(), "Cockpit set 01:00Z: ALT 5500, HDG 090");
  // SkyDemonConnect hears of the second flight.
  assert.match(box.urls[box.urls.length - 1], /&flight=2&nonce=/);

  // The same route in the next flight, cold and dark: it waits again, as
  // sent anew at its start.
  const same = { route: LEVEL_ROUTE, urls: [] };
  const t = coldSender(same);
  await poll(t.s);
  same.state = 1;
  await poll(t.s);
  same.state = 3;
  await poll(t.s);
  await poll(t.s);
  assert.equal(same.sent.length, 2);
  assert.equal(t.s.setupState.get(), COLD_WAITS);
});

test("Sender: a route plugin loading the routes forgets the app's set-up for good, said", async () => {
  const box = { route: LEVEL_ROUTE, urls: [] };
  const { s, keys, values } = coldSender(box);
  await poll(s);
  box.g1000 = true;
  box.avionics = "G1000";
  await poll(s);
  await poll(s);
  const forgot = "Cockpit set-up forgot Aa - Bb: the G1000 loads the routes";
  assert.equal(s.setup.state, forgot);
  // Also once it failed to load the route, which the app may send then.
  box.g1000 = false;
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await poll(s);
  stable(box);
  await poll(s);
  assert.equal(s.setup.waiting, null);
  assert.deepEqual(keys, []);
  assert.equal(s.setupState.get(), forgot);

  // Also one forgotten before, as SkyDemonConnect answered without it.
  const parked = { route: LEVEL_ROUTE, urls: [] };
  const t = coldSender(parked);
  await poll(t.s);
  parked.route = null;
  await poll(t.s);
  await poll(t.s);
  assert.ok(t.s.setup.parked);
  parked.route = LEVEL_ROUTE;
  parked.g1000 = true;
  parked.avionics = "G1000";
  await poll(t.s);
  await poll(t.s);
  assert.equal(t.s.setup.parked, null);
  parked.g1000 = false;
  t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await poll(t.s);
  await poll(t.s);
  stable(parked);
  await poll(t.s);
  assert.deepEqual(t.keys, []);
});

test("Sender: a route sent at its start once the set-up ran in the flight waits for nothing, says nothing", async () => {
  const box = { route: LEVEL_ROUTE, urls: [] };
  const { s, keys, logged } = autopilotSender(box);
  await poll(s);
  assert.deepEqual(keys, [3500]);
  box.route = Object.assign({}, LEVEL_ROUTE, { id: "r2", name: "Cc" });
  await poll(s);
  await poll(s);
  assert.equal(box.sent.length, 2);
  assert.equal(s.setup.waiting, null);
  box.state = 1;
  await poll(s);
  assert.deepEqual(
    logged.log.filter((l) => l.includes("cockpit set-up for Cc")),
    [],
  );
});

test("cockpit set-up: one left before its read back says so, and tries again where it set nothing", async () => {
  // Left as it reads back what it set: aborted, said while the flight
  // left lasts, not tried again, so that nothing is set twice.
  const box = { route: LEVEL_ROUTE, urls: [], caught: {} };
  const { s, keys, logged } = autopilotSender(box);
  await poll(s);
  assert.deepEqual(keys, [3500]);
  assert.match(s.setup.state, /^Cockpit set-up started: /);
  box.state = 1;
  await poll(s);
  box.caught[2000]();
  await settle();
  const aborted =
    "Cockpit set-up aborted: the flight was left before it read back";
  assert.equal(s.setup.state, aborted + ARMED);
  assert.ok(logged.log.includes("[SkyDemonConnect] " + aborted));
  assert.equal(s.setup.over, true);
  assert.equal(s.setup.waiting, null);

  // Without an autopilot, nothing to set: the sim out of the flight for
  // a moment as it reads back, it tries again with the next poll.
  const none = { route: LEVEL_ROUTE, urls: [], caught: {} };
  const t = autopilotSender(none);
  t.values["AUTOPILOT AVAILABLE"] = 0;
  t.values["PAYLOAD STATION COUNT"] = 0;
  await poll(t.s);
  assert.deepEqual(t.all, []);
  none.state = 1;
  none.caught[2000]();
  await settle();
  none.state = 3;
  assert.equal(
    t.s.setup.state,
    aborted + "; it set nothing, so it tries again" + ARMED,
  );
  assert.equal(t.s.setup.over, false);
  assert.ok(t.s.setup.waiting);
  delete none.caught[2000];
  await poll(t.s);
  none.caught[2000]();
  await settle();
  assert.equal(t.s.setupStatus.get(), "Cockpit set-up 01:00Z: nothing set");
});

test("cockpit set-up: a value changed after its read back is set again, once, whatever it changed to", async () => {
  const box = { route: NAV_ROUTE, urls: [], caught: {} };
  box.timers = [15000, 1000, 2000];
  const { s, values, logged, all } = cockpitSender(box, {
    "COM ACTIVE FREQUENCY:1": 124.85,
    "COM ACTIVE FREQUENCY:2": 118,
  });
  await poll(s);
  const told = s.setupStatus.get();
  assert.match(
    told,
    /^Cockpit set 01:00Z: ALT 4500, HDG\/CRS 093, QNH 1018, COM DEL\/ATIS, /,
  );
  // As their radios boot, the aircraft puts back its own frequencies: on
  // COM1 the one it held, on COM2 another it stored, as a TDS GTN 650
  // does; the heading bug moves too. Within the set-up's seconds, none
  // is taken for the pilot's.
  values["COM ACTIVE FREQUENCY:1"] = 124.85;
  values["COM ACTIVE FREQUENCY:2"] = 124.325;
  values["AUTOPILOT HEADING LOCK DIR:1"] = 120;
  box.caught[10000]();
  await settle();
  // All set again; nothing said until read once more.
  const count = (event) => all.filter(([e]) => e === event).length;
  assert.equal(count("K:COM_RADIO_SET_HZ"), 2);
  assert.equal(count("K:COM2_RADIO_SET_HZ"), 2);
  assert.equal(count("K:HEADING_BUG_SET"), 2);
  assert.equal(s.setupStatus.get(), told);
  assert.match(
    logged.log.join("\n"),
    /COM2 went back to 124\.325 after it was set: set again/,
  );
  // COM1 and COM2 put back again: given up; the heading bug kept what
  // was set again.
  values["COM ACTIVE FREQUENCY:1"] = 124.85;
  values["COM ACTIVE FREQUENCY:2"] = 124.325;
  box.caught[10000]();
  await settle();
  assert.equal(count("K:COM_RADIO_SET_HZ"), 2);
  assert.equal(
    s.setupStatus.get(),
    "Cockpit set 01:00Z: ALT 4500, HDG/CRS 093, QNH 1018, NAV INN/LEG, ADF DR, fuel and payload; not taken: COM2, COM1",
  );
  const back =
    "COM1 went back to 124.850 after it was set, also when set again: the aircraft's radio keeps its own";
  const back2 =
    "COM2 went back to 124.325 after it was set, also when set again: the aircraft's radio keeps its own";
  const lines = s.setupLines.get();
  assert.ok(lines.includes(back));
  assert.ok(lines.includes(back2));
  assert.ok(
    lines.some(
      (l) =>
        l.startsWith("Heading bug 093°: ") &&
        l.endsWith(" (set again after the aircraft put back 120)"),
    ),
    lines.join("\n"),
  );
  assert.ok(!lines.some((l) => /yours kept/.test(l)));
  assert.ok(!lines.some((l) => l.startsWith("COM1 Delivery")));
  assert.ok(logged.error.includes("[SkyDemonConnect] cockpit set-up: " + back));
  assert.ok(
    logged.error.includes("[SkyDemonConnect] cockpit set-up: " + back2),
  );
  // The MFD's line, shortened, as the route plugin's would be.
  assert.match(s.setup.state, /^Cockpit set: .*; not take/);
  assert.ok(s.setup.state.includes("\n" + back));
  await poll(s);
  assert.ok(
    decodeURIComponent(box.urls[box.urls.length - 1]).includes("\n" + back),
  );

  // Nothing went back: nothing more said.
  const same = { route: NAV_ROUTE, caught: {} };
  same.timers = [15000, 1000, 2000];
  const t = cockpitSender(same);
  await poll(t.s);
  const first = t.s.setupStatus.get();
  const recheck = same.caught[10000];
  delete same.caught[10000];
  recheck();
  await settle();
  assert.equal(t.s.setupStatus.get(), first);
  assert.deepEqual(t.logged.error, []);
  // Nor read a third time.
  assert.equal(same.caught[10000], undefined);

  // The flight left meanwhile: not read again.
  const left = { route: NAV_ROUTE, caught: {} };
  left.timers = [15000, 1000, 2000];
  const u = cockpitSender(left);
  await poll(u.s);
  const shown = u.s.setupLines.get();
  u.values["COM ACTIVE FREQUENCY:1"] = 0;
  left.state = 1;
  left.caught[10000]();
  await settle();
  assert.deepEqual(u.s.setupLines.get(), shown);
  assert.ok(
    u.logged.log.includes(
      "[SkyDemonConnect] cockpit set-up: not read again, the flight was left",
    ),
  );
});

test("cockpit set-up: a value put back is set again only as the set-up would set at all, and read again only in its flight", async () => {
  // A sender whose set-up ran, COM1 at 124.850 before it: { box, t }.
  const ran = async () => {
    const box = { route: NAV_ROUTE, caught: {} };
    box.timers = [15000, 1000, 2000];
    const t = cockpitSender(box, { "COM ACTIVE FREQUENCY:1": 124.85 });
    await poll(t.s);
    return { box, t };
  };
  const count = (t) => t.all.filter(([e]) => e === "K:COM_RADIO_SET_HZ").length;

  // Taxiing, or the switch turned off, by then: not set again, not taken.
  for (const [why, change] of [
    ["taxiing", (t) => (t.values["GROUND VELOCITY"] = 8)],
    ["the set-up is off", (t) => (t.s.setup.on = false)],
  ]) {
    const { box, t } = await ran();
    t.values["COM ACTIVE FREQUENCY:1"] = 124.85;
    change(t);
    const recheck = box.caught[10000];
    delete box.caught[10000];
    recheck();
    await settle();
    assert.equal(count(t), 1, why);
    assert.equal(box.caught[10000], undefined, why);
    const line =
      "COM1 went back to 124.850 after it was set, not set again: " + why;
    assert.ok(t.s.setupLines.get().includes(line), why);
    assert.match(t.s.setupStatus.get(), /; not taken: COM1$/, why);
    assert.ok(
      t.logged.error.includes("[SkyDemonConnect] cockpit set-up: " + line),
      why,
    );
  }

  // The flight left between the set again and its read: nothing more.
  {
    const { box, t } = await ran();
    t.values["COM ACTIVE FREQUENCY:1"] = 124.85;
    box.caught[10000]();
    await settle();
    assert.equal(count(t), 2);
    const shown = t.s.setupLines.get();
    box.state = 1;
    box.caught[10000]();
    await settle();
    assert.deepEqual(t.s.setupLines.get(), shown);
    assert.ok(
      t.logged.log.includes(
        "[SkyDemonConnect] cockpit set-up: not read again, the flight was left",
      ),
    );
  }

  // Rounded by the aircraft to its own steps by then: still taken.
  {
    const { box, t } = await ran();
    const told = t.s.setupStatus.get();
    t.values["COM ACTIVE FREQUENCY:1"] = 121.85;
    box.caught[10000]();
    await settle();
    assert.equal(count(t), 1);
    assert.equal(t.s.setupStatus.get(), told);
    assert.deepEqual(t.logged.error, []);
  }

  // A newer route cleared what the page said of it: not shown again.
  {
    const { box, t } = await ran();
    // Kept before the poll's own timers of that delay replace it.
    const recheck = box.caught[10000];
    box.route = Object.assign({}, NAV_ROUTE, { id: "n9" });
    await poll(t.s);
    assert.equal(t.s.setupStatus.get(), "");
    t.values["COM ACTIVE FREQUENCY:1"] = 124.85;
    recheck();
    await settle();
    t.values["COM ACTIVE FREQUENCY:1"] = 124.85;
    box.caught[10000]();
    await settle();
    assert.equal(t.s.setupStatus.get(), "");
    assert.deepEqual(plain(t.s.setupLines.get()), []);
    // Its state, for the log, says it all the same.
    assert.match(t.s.setup.state, /\nCOM1 went back to 124\.850/);
  }
});

test("cockpit set-up: a value not taken at the read back, or changed meanwhile, is set again by the recheck, once", async () => {
  // A sender whose set-up ran as the radios of a TDS GTN 750 and 650
  // still booted: COM2 ignored its first set, COM1 put back a frequency
  // it stored over its; ignores, the key events never taken: { box, t }.
  const ran = async (ignores) => {
    const box = { route: NAV_ROUTE, caught: {} };
    box.timers = [15000, 1000, 2000];
    const t = cockpitSender(
      box,
      { "COM ACTIVE FREQUENCY:1": 124.85, "COM ACTIVE FREQUENCY:2": 118 },
      ignores,
    );
    firstSet(t.values, "K:COM2_RADIO_SET_HZ", () => {});
    firstSet(t.values, "K:COM_RADIO_SET_HZ", () => {
      t.values["COM ACTIVE FREQUENCY:1"] = 121.725;
    });
    await poll(t.s);
    return { box, t };
  };
  const count = (t, event) => t.all.filter(([e]) => e === event).length;
  // The recheck's next read, kept, and none after it.
  const next = (box) => {
    const fn = box.caught[10000];
    delete box.caught[10000];
    return fn;
  };
  const first =
    "Cockpit set 01:00Z: ALT 4500, HDG/CRS 093, QNH 1018, NAV INN/LEG, ADF DR, fuel and payload; not taken: COM2";
  const com2 = "COM2 ATIS 123.130 not taken by this aircraft";
  const com1 = "COM1 Delivery 121.855: changed to 121.725 meanwhile";

  // Both taken when set again: said so, the summary in full.
  {
    const { box, t } = await ran();
    assert.equal(t.s.setupStatus.get(), first);
    assert.ok(t.s.setupLines.get().includes(com2));
    assert.ok(t.s.setupLines.get().includes(com1));
    assert.ok(
      t.logged.error.includes("[SkyDemonConnect] cockpit set-up: " + com2),
    );
    assert.ok(
      t.logged.log.includes("[SkyDemonConnect] cockpit set-up: " + com1),
    );
    next(box)();
    await settle();
    assert.equal(count(t, "K:COM2_RADIO_SET_HZ"), 2);
    assert.equal(count(t, "K:COM_RADIO_SET_HZ"), 2);
    assert.equal(t.s.setupStatus.get(), first);
    assert.ok(
      t.logged.log.includes(
        "[SkyDemonConnect] cockpit set-up: COM2 at 118.000, not taken at first: set again",
      ),
    );
    assert.ok(
      t.logged.log.includes(
        "[SkyDemonConnect] cockpit set-up: COM1 at 121.725, not taken at first: set again",
      ),
    );
    next(box)();
    await settle();
    assert.equal(box.caught[10000], undefined);
    assert.equal(
      t.s.setupStatus.get(),
      "Cockpit set 01:00Z: ALT 4500, HDG/CRS 093, QNH 1018, COM DEL/ATIS, NAV INN/LEG, ADF DR, fuel and payload",
    );
    assert.equal(t.s.setupWarn, false);
    const again = " (set again after the aircraft didn't take it at first)";
    const lines = t.s.setupLines.get();
    for (const line of [
      "COM2 ATIS 123.130: EDAA's, of the sim's airport data" + again,
      "COM1 Delivery 121.855: EDAA's, of the sim's airport data" + again,
    ]) {
      assert.ok(lines.includes(line), lines.join("\n"));
      assert.ok(
        t.logged.log.includes("[SkyDemonConnect] cockpit set-up: " + line),
      );
    }
    assert.ok(!lines.includes(com2));
    assert.ok(!lines.includes(com1));
    assert.doesNotMatch(t.s.setup.state, /not taken/);
  }

  // COM2 never taken: not taken, once, set again only once; COM1 taken.
  {
    const { box, t } = await ran(["K:COM2_RADIO_SET_HZ"]);
    next(box)();
    await settle();
    next(box)();
    await settle();
    assert.equal(box.caught[10000], undefined);
    assert.equal(count(t, "K:COM2_RADIO_SET_HZ"), 2);
    assert.equal(
      t.s.setupStatus.get(),
      "Cockpit set 01:00Z: ALT 4500, HDG/CRS 093, QNH 1018, COM DEL, NAV INN/LEG, ADF DR, fuel and payload; not taken: COM2",
    );
    assert.equal(t.s.setupWarn, true);
    const lines = t.s.setupLines.get();
    assert.equal(lines.filter((l) => l.startsWith("COM2 ATIS")).length, 1);
    assert.ok(lines.includes(com2));
    // Its error logged once, at the read back: unchanged since.
    assert.equal(
      t.logged.error.filter((l) => l.endsWith(": " + com2)).length,
      1,
    );
  }

  // COM1 at another frequency, never taking it: not taken once set
  // again, its not-taken line instead of the one of meanwhile.
  {
    const { box, t } = await ran(["K:COM_RADIO_SET_HZ"]);
    assert.ok(t.s.setupLines.get().includes(com1));
    next(box)();
    await settle();
    next(box)();
    await settle();
    assert.equal(box.caught[10000], undefined);
    assert.equal(count(t, "K:COM_RADIO_SET_HZ"), 2);
    assert.equal(t.values["COM ACTIVE FREQUENCY:1"], 121.725);
    assert.equal(
      t.s.setupStatus.get(),
      "Cockpit set 01:00Z: ALT 4500, HDG/CRS 093, QNH 1018, COM ATIS, NAV INN/LEG, ADF DR, fuel and payload; not taken: COM1",
    );
    const not = "COM1 Delivery 121.855 not taken by this aircraft";
    const lines = t.s.setupLines.get();
    assert.ok(lines.includes(not), lines.join("\n"));
    assert.ok(!lines.includes(com1));
    assert.ok(
      t.logged.error.includes("[SkyDemonConnect] cockpit set-up: " + not),
    );
  }

  // Taken by the recheck's read, as the radio showed it late: not set
  // again.
  {
    const { box, t } = await ran();
    t.values["COM ACTIVE FREQUENCY:2"] = 123.13;
    t.values["COM ACTIVE FREQUENCY:1"] = 121.855;
    next(box)();
    await settle();
    assert.equal(box.caught[10000], undefined);
    assert.equal(count(t, "K:COM2_RADIO_SET_HZ"), 1);
    assert.equal(count(t, "K:COM_RADIO_SET_HZ"), 1);
    assert.match(
      t.s.setupStatus.get(),
      /COM DEL\/ATIS, NAV INN\/LEG, ADF DR, fuel and payload$/,
    );
    assert.ok(
      t.s.setupLines
        .get()
        .includes("COM2 ATIS 123.130: EDAA's, of the sim's airport data"),
    );
  }

  // Taxiing by then: not set again, its lines stay.
  {
    const { box, t } = await ran();
    const lines = t.s.setupLines.get();
    t.values["GROUND VELOCITY"] = 8;
    next(box)();
    await settle();
    assert.equal(box.caught[10000], undefined);
    assert.equal(count(t, "K:COM2_RADIO_SET_HZ"), 1);
    assert.equal(t.s.setupStatus.get(), first);
    assert.deepEqual(t.s.setupLines.get(), lines);
    assert.ok(
      t.logged.log.includes(
        "[SkyDemonConnect] cockpit set-up: COM1 at 121.725, not taken at first: not set again, taxiing",
      ),
    );
  }
});

test("cockpit set-up: a value the aircraft puts back after the first read again is set again, once, by the late one", async () => {
  // A sender whose set-up ran as a TDS GTN 650 still booted, COM2 at
  // 124.850 before it, and whose first read again, 10 s after it, found
  // all as set: { box, t, late }, late the late read again, 50 s after
  // that, 60 s after the set-up; values besides, and before, what to do
  // with t before the set-up.
  const ran = async (values, before) => {
    const box = { route: NAV_ROUTE, urls: [], caught: {} };
    box.timers = [15000, 1000, 2000];
    const t = cockpitSender(
      box,
      Object.assign({ "COM ACTIVE FREQUENCY:2": 124.85 }, values),
    );
    if (before) {
      before(t);
    }
    await poll(t.s);
    const first = box.caught[10000];
    delete box.caught[10000];
    first();
    await settle();
    // Nothing set again: no read 10 s after it.
    assert.equal(box.caught[10000], undefined);
    const late = box.caught[50000];
    delete box.caught[50000];
    assert.equal(typeof late, "function");
    return { box, t, late };
  };
  const count = (t) =>
    t.all.filter(([e]) => e === "K:COM2_RADIO_SET_HZ").length;
  // The late read again's own read once more, kept, and none after it.
  const next = (box) => {
    const fn = box.caught[10000];
    delete box.caught[10000];
    return fn;
  };
  const none = (box) => {
    for (const ms of [10000, 40000, 50000]) {
      assert.equal(box.caught[ms], undefined, String(ms));
    }
  };
  const atis = "COM2 ATIS 123.130: EDAA's, of the sim's airport data";
  const said = "[SkyDemonConnect] cockpit set-up: ";

  // The GTN 650 finished booting after the first read again and put back
  // the frequency it stored, at 50 s: set again, and kept.
  {
    const { box, t, late } = await ran();
    const told = t.s.setupStatus.get();
    t.values["COM ACTIVE FREQUENCY:2"] = 124.85;
    late();
    await settle();
    assert.equal(count(t), 2);
    assert.equal(t.values["COM ACTIVE FREQUENCY:2"], 123.13);
    assert.ok(
      t.logged.log.includes(
        said + "COM2 went back to 124.850 after it was set: set again",
      ),
    );
    // Nothing said until read once more.
    assert.ok(t.s.setupLines.get().includes(atis));
    next(box)();
    await settle();
    const line = atis + " (set again after the aircraft put back 124.850)";
    const lines = t.s.setupLines.get();
    assert.ok(lines.includes(line), lines.join("\n"));
    assert.ok(!lines.includes(atis));
    assert.equal(t.s.setupStatus.get(), told);
    assert.equal(t.s.setupWarn, false);
    assert.ok(t.logged.log.includes(said + line));
    assert.ok(t.s.setup.state.includes("\n" + line));
    assert.deepEqual(t.logged.error, []);
    // None after it, also as it puts it back once more.
    none(box);
    t.values["COM ACTIVE FREQUENCY:2"] = 124.85;
    await poll(t.s);
    assert.equal(count(t), 2);
  }

  // Put back again after the late set again: not taken, as the first
  // read again says it.
  {
    const { box, t, late } = await ran();
    t.values["COM ACTIVE FREQUENCY:2"] = 124.85;
    late();
    await settle();
    t.values["COM ACTIVE FREQUENCY:2"] = 124.85;
    next(box)();
    await settle();
    const back =
      "COM2 went back to 124.850 after it was set, also when set again: the aircraft's radio keeps its own";
    assert.ok(t.s.setupLines.get().includes(back));
    assert.match(t.s.setupStatus.get(), /; not taken: COM2$/);
    assert.ok(t.logged.error.includes(said + back));
    none(box);
    assert.equal(count(t), 2);
  }

  // Nothing changed: nothing set, said or logged.
  {
    const { box, t, late } = await ran();
    const told = t.s.setupStatus.get();
    const lines = t.s.setupLines.get();
    const state = t.s.setup.state;
    const logged = t.logged.log.length;
    late();
    await settle();
    assert.equal(count(t), 1);
    assert.equal(t.s.setupStatus.get(), told);
    assert.deepEqual(t.s.setupLines.get(), lines);
    assert.equal(t.s.setup.state, state);
    assert.equal(t.logged.log.length, logged);
    assert.deepEqual(t.logged.error, []);
    none(box);
  }

  // Taxiing by then: not set again, only logged, as the pilot may have
  // changed it: not said as not taken.
  {
    const { box, t, late } = await ran();
    const told = t.s.setupStatus.get();
    const lines = t.s.setupLines.get();
    const state = t.s.setup.state;
    t.values["COM ACTIVE FREQUENCY:2"] = 124.85;
    t.values["GROUND VELOCITY"] = 8;
    late();
    await settle();
    assert.equal(count(t), 1);
    const line =
      "COM2 went back to 124.850 after it was set, not set again: taxiing";
    assert.ok(t.logged.log.includes(said + line));
    assert.deepEqual(t.logged.error, []);
    assert.equal(t.s.setupStatus.get(), told);
    assert.deepEqual(t.s.setupLines.get(), lines);
    assert.equal(t.s.setup.state, state);
    assert.equal(t.s.setupWarn, false);
    none(box);
  }

  // The pilot set the altitude, the heading bug and COM2's receive by
  // then: none read again, only the radios' frequencies are.
  {
    const { box, t, late } = await ran();
    const lines = t.s.setupLines.get();
    const logged = t.logged.log.length;
    t.values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 3000;
    t.values["AUTOPILOT HEADING LOCK DIR:1"] = 120;
    t.values["COM RECEIVE EX1:2"] = 0;
    late();
    await settle();
    for (const event of [
      "K:AP_ALT_VAR_SET_ENGLISH",
      "K:HEADING_BUG_SET",
      "K:COM2_RECEIVE_SELECT",
    ]) {
      assert.equal(t.all.filter(([e]) => e === event).length, 1, event);
    }
    assert.equal(t.values["AUTOPILOT ALTITUDE LOCK VAR:1"], 3000);
    assert.equal(t.values["COM RECEIVE EX1:2"], 0);
    assert.deepEqual(t.s.setupLines.get(), lines);
    assert.equal(t.logged.log.length, logged);
    none(box);
  }

  // The pilot flipped COM1, Delivery to Ground: theirs, only logged,
  // also as the radio held the two so before the set-up.
  {
    const { box, t, late } = await ran({
      "COM ACTIVE FREQUENCY:1": 121.9,
      "COM STANDBY FREQUENCY:1": 121.855,
    });
    const lines = t.s.setupLines.get();
    const logged = t.logged.log.length;
    t.values["COM ACTIVE FREQUENCY:1"] = 121.9;
    t.values["COM STANDBY FREQUENCY:1"] = 121.855;
    late();
    await settle();
    for (const event of ["K:COM_RADIO_SET_HZ", "K:COM_STBY_RADIO_SET_HZ"]) {
      assert.equal(t.all.filter(([e]) => e === event).length, 1, event);
    }
    assert.equal(t.values["COM ACTIVE FREQUENCY:1"], 121.9);
    assert.deepEqual(t.s.setupLines.get(), lines);
    assert.deepEqual(t.logged.log.slice(logged), [
      said + "COM1 at 121.900, flipped after it was set: left as the pilot's",
      said +
        "COM1 STBY at 121.855, flipped after it was set: left as the pilot's",
    ]);
    none(box);
  }

  // The pilot tuned another into COM1's active, and flipped COM2 to
  // guard and tuned its standby anew: maybe theirs, neither set again
  // nor said.
  {
    const { box, t, late } = await ran();
    const lines = t.s.setupLines.get();
    const logged = t.logged.log.length;
    t.values["COM ACTIVE FREQUENCY:1"] = 118.5;
    t.values["COM ACTIVE FREQUENCY:2"] = 121.5;
    t.values["COM STANDBY FREQUENCY:2"] = 119.25;
    late();
    await settle();
    for (const event of [
      "K:COM_RADIO_SET_HZ",
      "K:COM_STBY_RADIO_SET_HZ",
      "K:COM2_RADIO_SET_HZ",
    ]) {
      assert.equal(t.all.filter(([e]) => e === event).length, 1, event);
    }
    assert.equal(t.values["COM ACTIVE FREQUENCY:1"], 118.5);
    assert.equal(t.values["COM STANDBY FREQUENCY:2"], 119.25);
    assert.deepEqual(t.s.setupLines.get(), lines);
    assert.ok(
      t.logged.log
        .slice(logged)
        .includes(
          said +
            "COM1 changed to 118.500 after it was set, not set again: not the aircraft's own, maybe the pilot's",
        ),
      t.logged.log.join("\n"),
    );
    assert.deepEqual(t.logged.error, []);
    none(box);
  }

  // Flipped on a radio of 25 kHz channels, which took Delivery as
  // 121.850: theirs all the same.
  {
    const { box, t, late } = await ran({}, (t) =>
      firstSet(t.values, "K:COM_RADIO_SET_HZ", () => {
        t.values["COM ACTIVE FREQUENCY:1"] = 121.85;
      }),
    );
    assert.ok(
      t.s.setupLines
        .get()
        .includes(
          "COM1 Delivery 121.855: EDAA's, of the sim's airport data (taken as 121.850)",
        ),
    );
    const logged = t.logged.log.length;
    t.values["COM ACTIVE FREQUENCY:1"] = 121.9;
    t.values["COM STANDBY FREQUENCY:1"] = 121.85;
    late();
    await settle();
    for (const event of ["K:COM_RADIO_SET_HZ", "K:COM_STBY_RADIO_SET_HZ"]) {
      assert.equal(t.all.filter(([e]) => e === event).length, 1, event);
    }
    assert.ok(
      t.logged.log
        .slice(logged)
        .every((l) =>
          l.endsWith(", flipped after it was set: left as the pilot's"),
        ),
    );
    none(box);
  }

  // The pilot flipped NAV1 past INN, LEG on its active, INN on standby:
  // theirs, only logged; NAV2's active put back as the aircraft held it:
  // set again.
  {
    const { box, t, late } = await ran({
      "NAV ACTIVE FREQUENCY:1": 110.5,
      "NAV STANDBY FREQUENCY:1": 110.5,
      "NAV ACTIVE FREQUENCY:2": 110.5,
    });
    const count = (event) => t.all.filter(([e]) => e === event).length;
    const lines = t.s.setupLines.get();
    const logged = t.logged.log.length;
    t.values["NAV ACTIVE FREQUENCY:1"] = 112.3;
    t.values["NAV STANDBY FREQUENCY:1"] = 115;
    t.values["NAV ACTIVE FREQUENCY:2"] = 110.5;
    late();
    await settle();
    assert.equal(count("K:NAV1_RADIO_SET_HZ"), 1);
    assert.equal(count("K:NAV1_STBY_SET_HZ"), 1);
    assert.equal(count("K:NAV2_RADIO_SET_HZ"), 2);
    assert.equal(t.values["NAV ACTIVE FREQUENCY:1"], 112.3);
    assert.equal(t.values["NAV STANDBY FREQUENCY:1"], 115);
    assert.deepEqual(t.logged.log.slice(logged), [
      said + "NAV1 at 112.30, flipped after it was set: left as the pilot's",
      said +
        "NAV1 STBY at 115.00, flipped after it was set: left as the pilot's",
      said + "NAV2 went back to 110.50 after it was set: set again",
    ]);
    next(box)();
    await settle();
    assert.equal(t.values["NAV ACTIVE FREQUENCY:2"], 112.3);
    const line =
      "NAV2 112.30 LEG: the route's second VOR (set again after the aircraft put back 110.50)";
    assert.deepEqual(
      t.s.setupLines.get(),
      lines.map((l) =>
        l === "NAV2 112.30 LEG: the route's second VOR" ? line : l,
      ),
    );
    none(box);
  }

  // NAV1's active put back as a GTN restores its own, its standby as
  // set: not flipped, its active set again.
  {
    const { box, t, late } = await ran({ "NAV ACTIVE FREQUENCY:1": 110.5 });
    t.values["NAV ACTIVE FREQUENCY:1"] = 110.5;
    late();
    await settle();
    assert.equal(t.all.filter(([e]) => e === "K:NAV1_RADIO_SET_HZ").length, 2);
    assert.equal(t.all.filter(([e]) => e === "K:NAV1_STBY_SET_HZ").length, 1);
    next(box)();
    await settle();
    assert.equal(t.values["NAV ACTIVE FREQUENCY:1"], 115);
    assert.equal(t.values["NAV STANDBY FREQUENCY:1"], 112.3);
  }

  // NAV1's standby put back, its active as set: set again.
  {
    const { box, t, late } = await ran({ "NAV STANDBY FREQUENCY:1": 110.5 });
    t.values["NAV STANDBY FREQUENCY:1"] = 110.5;
    late();
    await settle();
    assert.equal(t.all.filter(([e]) => e === "K:NAV1_STBY_SET_HZ").length, 2);
    next(box)();
    await settle();
    assert.equal(t.values["NAV STANDBY FREQUENCY:1"], 112.3);
  }

  // COM1's standby at its active's as set, its active the one it held
  // before, as a GTN restores its own: not flipped, its active set again.
  {
    const { box, t, late } = await ran({ "COM ACTIVE FREQUENCY:1": 124.85 });
    t.values["COM ACTIVE FREQUENCY:1"] = 124.85;
    t.values["COM STANDBY FREQUENCY:1"] = 121.855;
    late();
    await settle();
    assert.equal(t.all.filter(([e]) => e === "K:COM_RADIO_SET_HZ").length, 2);
    next(box)();
    await settle();
    assert.equal(t.values["COM ACTIVE FREQUENCY:1"], 121.855);
  }

  // The ADF's standby put back: set again, as the radios' frequencies.
  {
    const { box, t, late } = await ran({ "ADF STANDBY FREQUENCY:1": 400 });
    t.values["ADF STANDBY FREQUENCY:1"] = 400;
    late();
    await settle();
    assert.equal(t.all.filter(([e]) => e === "K:ADF_STBY_SET").length, 2);
    next(box)();
    await settle();
    assert.equal(t.values["ADF STANDBY FREQUENCY:1"], 340.5);
  }

  // COM1's active at its standby's, as it held before, the standby as
  // set: not flipped, set again.
  {
    const { box, t, late } = await ran({ "COM ACTIVE FREQUENCY:1": 121.9 });
    t.values["COM ACTIVE FREQUENCY:1"] = 121.9;
    late();
    await settle();
    assert.equal(t.all.filter(([e]) => e === "K:COM_RADIO_SET_HZ").length, 2);
    assert.ok(
      t.logged.log.includes(
        said + "COM1 went back to 121.900 after it was set: set again",
      ),
    );
    next(box)();
    await settle();
    assert.equal(t.values["COM ACTIVE FREQUENCY:1"], 121.855);
  }

  // The flight left by then: not read again.
  {
    const { box, t, late } = await ran();
    const lines = t.s.setupLines.get();
    t.values["COM ACTIVE FREQUENCY:2"] = 124.85;
    box.state = 1;
    late();
    await settle();
    assert.equal(count(t), 1);
    assert.deepEqual(t.s.setupLines.get(), lines);
    assert.ok(
      t.logged.log.includes(said + "not read again, the flight was left"),
    );
    none(box);
  }
});

test("cockpit set-up: the first read again sets again a radio flipped within its seconds, as the aircraft's", async () => {
  const box = { route: NAV_ROUTE, urls: [], caught: {} };
  box.timers = [15000, 1000, 2000];
  const t = cockpitSender(box);
  await poll(t.s);
  t.values["COM ACTIVE FREQUENCY:1"] = 121.9;
  t.values["COM STANDBY FREQUENCY:1"] = 121.855;
  box.caught[10000]();
  await settle();
  for (const event of ["K:COM_RADIO_SET_HZ", "K:COM_STBY_RADIO_SET_HZ"]) {
    assert.equal(t.all.filter(([e]) => e === event).length, 2, event);
  }
});

test("cockpit set-up: the late read again sets again, once more, a value the first set again", async () => {
  const box = { route: NAV_ROUTE, urls: [], caught: {} };
  box.timers = [15000, 1000, 2000];
  const t = cockpitSender(box, { "COM ACTIVE FREQUENCY:2": 124.85 });
  await poll(t.s);
  const next = (ms) => {
    const fn = box.caught[ms];
    delete box.caught[ms];
    return fn;
  };
  const count = () => t.all.filter(([e]) => e === "K:COM2_RADIO_SET_HZ").length;
  const line =
    "COM2 ATIS 123.130: EDAA's, of the sim's airport data (set again after the aircraft put back 124.850)";
  // Put back within the first read again: set again, kept.
  t.values["COM ACTIVE FREQUENCY:2"] = 124.85;
  next(10000)();
  await settle();
  next(10000)();
  await settle();
  assert.equal(count(), 2);
  assert.ok(t.s.setupLines.get().includes(line));
  // Put back once more, 50 s after the set-up: the late read again, 40 s
  // after the first's last, sets it again; its line says so once.
  assert.equal(box.caught[50000], undefined);
  t.values["COM ACTIVE FREQUENCY:2"] = 124.85;
  next(40000)();
  await settle();
  next(10000)();
  await settle();
  assert.equal(count(), 3);
  assert.equal(t.values["COM ACTIVE FREQUENCY:2"], 123.13);
  const lines = t.s.setupLines.get();
  assert.equal(lines.filter((l) => l.startsWith("COM2 ATIS")).length, 1);
  assert.ok(lines.includes(line), lines.join("\n"));
  assert.doesNotMatch(t.s.setupStatus.get(), /not taken/);
  assert.equal(t.logged.log.filter((l) => l.endsWith(": " + line)).length, 2);
  // No third.
  for (const ms of [10000, 40000, 50000]) {
    assert.equal(box.caught[ms], undefined, String(ms));
  }

  // Put back again after the late set again: not taken, shown on the
  // page after what the first read again showed.
  const u = { route: NAV_ROUTE, urls: [], caught: {} };
  u.timers = [15000, 1000, 2000];
  const v = cockpitSender(u, { "COM ACTIVE FREQUENCY:2": 124.85 });
  await poll(v.s);
  // Put back, kept once set again; put back, and again once set again.
  for (const [ms, back] of [
    [10000, true],
    [10000, false],
    [40000, true],
    [10000, true],
  ]) {
    if (back) {
      v.values["COM ACTIVE FREQUENCY:2"] = 124.85;
    }
    const fn = u.caught[ms];
    delete u.caught[ms];
    fn();
    await settle();
  }
  const back =
    "COM2 went back to 124.850 after it was set, also when set again: the aircraft's radio keeps its own";
  assert.ok(v.s.setupLines.get().includes(back));
  assert.ok(!v.s.setupLines.get().includes(line));
  assert.match(v.s.setupStatus.get(), /; not taken: COM2$/);
  assert.equal(v.s.setupWarn, true);

  // Given up by the first read again: not set at 60 s either.
  const w = { route: NAV_ROUTE, urls: [], caught: {} };
  w.timers = [15000, 1000, 2000];
  const x = cockpitSender(w, { "COM ACTIVE FREQUENCY:2": 124.85 });
  await poll(x.s);
  for (const ms of [10000, 10000]) {
    x.values["COM ACTIVE FREQUENCY:2"] = 124.85;
    const fn = w.caught[ms];
    delete w.caught[ms];
    fn();
    await settle();
  }
  assert.ok(x.s.setupLines.get().includes(back));
  const given = x.s.setupLines.get();
  const logged = x.logged.log.length;
  const fn = w.caught[40000];
  delete w.caught[40000];
  fn();
  await settle();
  assert.equal(x.all.filter(([e]) => e === "K:COM2_RADIO_SET_HZ").length, 2);
  assert.deepEqual(x.s.setupLines.get(), given);
  assert.equal(x.logged.log.length, logged);
  assert.equal(w.caught[10000], undefined);
});

test("cockpit set-up: the late read again comes 60 s after the read back, also as the first's set again took a while", async () => {
  const box = { route: NAV_ROUTE, urls: [], caught: {} };
  box.timers = [15000, 1000, 2000];
  const t = cockpitSender(box, { "COM ACTIVE FREQUENCY:2": 124.85 });
  await poll(t.s);
  // Its set again takes 15 s, e.g. a knob clicked step by step.
  const event = "K:COM2_RADIO_SET_HZ";
  const taken = Object.getOwnPropertyDescriptor(t.values, event).set;
  Object.defineProperty(t.values, event, {
    configurable: true,
    set: (v) => {
      taken(v);
      t.clock.now += 15000;
    },
  });
  t.values["COM ACTIVE FREQUENCY:2"] = 124.85;
  for (const ms of [10000, 10000]) {
    const fn = box.caught[ms];
    delete box.caught[ms];
    fn();
    await settle();
  }
  // 10 s, the set's 15 s and 10 s gone: 25 s after that.
  assert.equal(box.caught[40000], undefined);
  assert.equal(typeof box.caught[25000], "function");
});

test("cockpit set-up: the late read again leaves to a set again what it set or kept since", async () => {
  // A sender whose set-up and its first read again ran, COM1 at 124.850
  // before it: { box, t, late }.
  const ran = async () => {
    const box = { route: NAV_ROUTE, urls: [], caught: {} };
    box.timers = [15000, 1000, 2000];
    const t = cockpitSender(box, { "COM ACTIVE FREQUENCY:1": 124.85 });
    await poll(t.s);
    box.caught[10000]();
    await settle();
    const late = box.caught[50000];
    delete box.caught[50000];
    return { box, t, late };
  };
  const levels = (t) =>
    t.all.filter(([e]) => e === "K:AP_ALT_VAR_SET_ENGLISH").map(([, v]) => v);
  // NAV_ROUTE saved again in SkyDemon at 5500 ft.
  const saved = Object.assign({}, NAV_ROUTE, {
    id: "n1",
    savedAt: NAV_ROUTE.savedAt + 60000,
    points: NAV_ROUTE.points.map((p, i) =>
      i > 0 && i < 4 ? Object.assign({}, p, { levelFt: 5500 }) : p,
    ),
  });

  // Saved again between the two: the set again's level stays, never the
  // set-up's; what else went back is set again, said in the log only.
  {
    const { box, t, late } = await ran();
    box.route = saved;
    await poll(t.s);
    assert.deepEqual(levels(t), [4500, 5500]);
    box.caught[10000]();
    await settle();
    const head = t.s.setup.state.split("\n")[0];
    assert.match(head, /^Cockpit set again: ALT 5500/);
    // The set again reads again once only.
    assert.equal(box.caught[50000], undefined);
    t.values["COM ACTIVE FREQUENCY:1"] = 124.85;
    late();
    await settle();
    box.caught[10000]();
    await settle();
    assert.deepEqual(levels(t), [4500, 5500]);
    assert.equal(t.values["AUTOPILOT ALTITUDE LOCK VAR:1"], 5500);
    assert.equal(t.values["COM ACTIVE FREQUENCY:1"], 121.855);
    assert.equal(t.s.setup.state.split("\n")[0], head);
    assert.match(t.s.setupStatus.get(), /^Cockpit set again 01:00Z/);
    assert.ok(
      t.logged.log.includes(
        "[SkyDemonConnect] cockpit set-up: read again, not shown: set again since",
      ),
    );
  }

  // The pilot set the altitude, then saved again: it stays theirs, said
  // as the set again said it.
  {
    const { box, t, late } = await ran();
    t.values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 7000;
    box.route = saved;
    await poll(t.s);
    const kept =
      "ALT 7000 stays, not set to 5500: you changed it after the set-up";
    assert.equal(t.s.setup.state, "Cockpit set again: nothing set\n" + kept);
    late();
    await settle();
    assert.deepEqual(levels(t), [4500]);
    assert.equal(t.values["AUTOPILOT ALTITUDE LOCK VAR:1"], 7000);
    assert.equal(t.s.setup.state, "Cockpit set again: nothing set\n" + kept);
    assert.doesNotMatch(t.logged.log.join("\n"), /ALT went back/);
  }
});

test("Sender: the switch turned on between flights sets nothing up", async () => {
  const box = {
    route: Object.assign({}, LEVEL_ROUTE, { cockpitSetup: false }),
  };
  const { s, keys } = autopilotSender(box);
  await poll(s);
  assert.ok(s.setup.waiting);
  // The flight left: the wait goes with it; nor would one left over.
  box.state = 1;
  await poll(s);
  assert.equal(s.setup.waiting, null);
  s.setup.waiting = { route: LEVEL_ROUTE, departure: null, fixes: [] };
  s.setupSwitch.on.set(true);
  s.setupSwitch.changed(true);
  await settle();
  assert.deepEqual(keys, []);
});

test("Sender: what goes to SkyDemonConnect of the set-up is whole lines within SETUP_DONE_MAX, a load again kept", () => {
  const { s } = talking({});
  s.setup.state = ["Cockpit set: HDG 090"]
    .concat(Array.from({ length: 30 }, (_, i) => i + " " + "x".repeat(58)))
    .join("\n");
  s.loadReport = "Fuel and payload loaded again at 01:00Z, changed in SkyDemon";
  const report = decodeURIComponent(/&setup=([^&]*)/.exec(s.routeUrl())[1]);
  assert.ok(report.length <= 1500, String(report.length));
  const lines = report.split("\n");
  assert.equal(lines[0], "Cockpit set: HDG 090");
  assert.equal(lines[lines.length - 1], s.loadReport);
  assert.ok(lines.slice(1, -1).every((l) => /^\d+ x{58}$/.test(l)));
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

test("Sender: Send while it waits to see whether a route plugin loads the route sends it once, not again once that wait ends", async () => {
  // The flight's first request failed: the next one's route settles.
  const box = { route: ROUTE, offline: true };
  const { s, clock } = routeSender(box);
  await poll(s);
  box.offline = false;
  await poll(s);
  assert.deepEqual(box.sent, []);
  assert.equal(s.page.get().send, true);
  s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 1);
  // At its start, not sent a second time by itself, nor offered again.
  clock.now += 45000;
  await poll(s);
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.equal(s.page.get().send, false);
  assert.doesNotMatch(s.status.get(), /^Not sent/);
});

test("Sender: a route plugin giving up a newer route leaves nothing said of the route before", async () => {
  const box = { route: ROUTE };
  const { s } = routeSender(box);
  await poll(s);
  assert.equal(box.sent.length, 1);
  const said = s.status.get();
  assert.doesNotMatch(said, /^Not sent/);
  // The G1000 takes the newer route, then gives it up.
  box.g1000 = true;
  box.route = Object.assign({}, ROUTE, { id: "r2" });
  await poll(s);
  box.g1000 = false;
  await poll(s);
  assert.notEqual(s.status.get(), said);
  assert.equal(s.status.get(), "Not sent to the avionics yet");
  assert.equal(s.page.get().send, true);
});

test("Sender: once the cockpit set-up ran for a route, a later one's fuel isn't promised to it", async () => {
  const box = { route: NAV_ROUTE };
  const { s } = cockpitSender(box);
  await poll(s);
  assert.match(s.setupStatus.get(), /^Cockpit set 01:00Z: /);
  // Saved during the flight, starting 50 NM or so away.
  box.route = Object.assign({}, NAV_ROUTE, {
    id: "far",
    points: NAV_ROUTE.points.map((p) => Object.assign({}, p, { lat: 51 })),
    loads: [
      { name: "Fuel", fuel: true, amount: 30 * 3.785411784 },
      { name: "Pilot & passenger", fuel: false, amount: 160 },
    ],
  });
  await poll(s);
  await poll(s);
  assert.equal(s.canLoad.get(), true);
  // Offered with why it isn't loaded, not that the set-up loads them at
  // its start, which it won't, once a flight.
  const load = s.page.get().load;
  assert.equal(typeof load, "string");
  assert.doesNotMatch(load, /loads them at the route's start/);
});

test("Sender: the tick goes on should the page throw", () => {
  const box = { route: ROUTE, timers: [15000], caught: {} };
  const { s } = routeSender(box);
  s.refreshPage = () => {
    throw new Error("a subscriber's");
  };
  s.tick();
  assert.equal(typeof box.caught[1000], "function");
});

test("Sender: SkyDemonConnect down keeps the route shown in a flight, not the flight before's", async () => {
  const box = { route: ROUTE };
  const { s } = routeSender(box);
  await poll(s);
  assert.notEqual(s.details.get(), null);
  // In the flight: its pilot log stays, its buttons go.
  box.offline = true;
  for (let i = 0; i < 3; i++) {
    await poll(s);
  }
  assert.equal(s.canSend.get(), false);
  assert.notEqual(s.details.get(), null);
  // The next flight's: the route before goes.
  box.state = 1;
  await poll(s);
  box.state = 3;
  for (let i = 0; i < 3; i++) {
    await poll(s);
  }
  assert.equal(s.details.get(), null);
});

test("Sender: what the app's own cockpit set-up did stays through an answer without a route, until another comes", async () => {
  const box = { route: NAV_ROUTE };
  const { s } = cockpitSender(box);
  await poll(s);
  const set = s.setupStatus.get();
  assert.match(set, /^Cockpit set 01:00Z: /);
  box.route = null;
  await poll(s);
  assert.equal(s.setupStatus.get(), set);
  box.route = NAV_ROUTE;
  await poll(s);
  assert.equal(s.setupStatus.get(), set);
  box.route = Object.assign({}, NAV_ROUTE, { id: "n2" });
  await poll(s);
  assert.equal(s.setupStatus.get(), "");
});

test("Sender: a set-up held back for points not found stays held through an answer without a route", async () => {
  const box = { route: NAV_ROUTE, vorDown: true };
  const { s, all, clock } = cockpitSender(box);
  await poll(s);
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.deepEqual(plain(all), []);
  // Looked up again, still without the VORs, while SkyDemonConnect
  // answers without a route.
  let release = () => {};
  box.held = new Promise((r) => {
    release = r;
  });
  clock.now += 31000;
  await poll(s);
  box.route = null;
  await poll(s);
  release();
  await settle();
  assert.deepEqual(plain(all), []);
  // The route again: set up without them.
  box.route = NAV_ROUTE;
  await poll(s);
  await poll(s);
  assert.ok(plain(all).some(([e]) => e === "K:AP_ALT_VAR_SET_ENGLISH"));
  assert.ok(!plain(all).some(([e]) => e === "K:NAV1_STBY_SET_HZ"));
});

test("Sender: a lookup that ends after the flight was left neither sends nor sets up", async () => {
  const box = { route: NAV_ROUTE, vorDown: true };
  const { s, all, clock } = cockpitSender(box);
  await poll(s);
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.deepEqual(plain(all), []);
  // Looked up again, the VORs found now, done only once the pilot left.
  let release = () => {};
  box.held = new Promise((r) => {
    release = r;
  });
  box.vorDown = false;
  clock.now += 31000;
  await poll(s);
  box.state = 1;
  await poll(s);
  release();
  box.held = null;
  await settle();
  assert.equal(box.sent.length, 1);
  assert.deepEqual(plain(all), []);
  assert.equal(s.resendId, null);
  assert.equal(s.setupHeld, null);
});

test("Sender: cockpit set-up, power lost before it set up waits for it to last again, then sets all", async () => {
  const box = { route: LEVEL_ROUTE };
  const { s, keys, values } = coldSender(box);
  // Taxiing at the start: it waits.
  values["GROUND VELOCITY"] = 10;
  await poll(s);
  assert.equal(box.sent.length, 1);
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await poll(s);
  stable(box);
  await poll(s);
  assert.deepEqual(keys, []);
  // The aircraft changes the altitude, then the avionics go off and on,
  // e.g. for the engine start.
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 6000;
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
  await poll(s);
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await poll(s);
  values["GROUND VELOCITY"] = 0;
  await poll(s);
  // Not before the power lasted again.
  assert.deepEqual(keys, []);
  assert.match(
    s.setupState.get(),
    /^Cockpit set-up waits for the avionics' power to last/,
  );
  stable(box);
  await poll(s);
  assert.deepEqual(keys, [3500]);
  assert.ok(
    s.setupLines
      .get()
      .includes("Autopilot altitude 3,500 ft: the route's first leg"),
  );
});

test("Sender: cockpit set-up, the main bus counts only where the avionics bus and circuit never had power", async () => {
  const main = {
    "ELECTRICAL MAIN BUS VOLTAGE": 24,
    "AVIONICS MASTER SWITCH:1": 1,
  };
  // Neither had power: the main bus with the avionics master on counts.
  const box = { route: LEVEL_ROUTE };
  const t = coldSender(box);
  Object.assign(t.values, main);
  await poll(t.s);
  assert.deepEqual(t.keys, [3500]);

  // Its avionics bus had some: it counts no longer, also back at 0 V.
  const other = { route: LEVEL_ROUTE };
  const u = coldSender(other);
  Object.assign(u.values, main, { "ELECTRICAL AVIONICS BUS VOLTAGE": 5 });
  await poll(u.s);
  await poll(u.s);
  assert.equal(other.caught[5000], undefined);
  u.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
  await poll(u.s);
  assert.equal(other.caught[5000], undefined);
  assert.deepEqual(u.keys, []);
});

test("Sender: cockpit set-up, a frequency the radio rounds to its own steps is taken, as it has it", async () => {
  const box = { route: NAV_ROUTE, caught: {} };
  const { s, values } = cockpitSender(box);
  await poll(s);
  // A radio of 25 kHz channels: 121.855 as 121.850. COM2's changed
  // meanwhile, far off, is neither taken nor not, nor COM1's standby,
  // one 8.33 kHz channel on, off the 25 kHz steps.
  values["COM ACTIVE FREQUENCY:1"] = 121.85;
  values["COM ACTIVE FREQUENCY:2"] = 118;
  values["COM STANDBY FREQUENCY:1"] = 121.9083;
  box.caught[2000]();
  await settle();
  const lines = s.setupLines.get();
  assert.ok(
    lines.includes(
      "COM1 Delivery 121.855: EDAA's, of the sim's airport data (taken as 121.850)",
    ),
    lines.join("\n"),
  );
  assert.ok(
    lines.includes("COM2 ATIS 123.130: changed to 118.000 meanwhile"),
    lines.join("\n"),
  );
  assert.ok(
    lines.includes("COM1 standby Ground 121.900: changed to 121.908 meanwhile"),
    lines.join("\n"),
  );
  assert.match(s.setupStatus.get(), /COM DEL/);
  assert.doesNotMatch(s.setupStatus.get(), /not taken/);

  // Also where the radio was on that channel already.
  const on = { route: NAV_ROUTE, caught: {} };
  const t = cockpitSender(on, { "COM ACTIVE FREQUENCY:1": 121.85 });
  await poll(t.s);
  t.values["COM ACTIVE FREQUENCY:1"] = 121.85;
  on.caught[2000]();
  await settle();
  assert.ok(
    t.s.setupLines
      .get()
      .includes(
        "COM1 Delivery 121.855: EDAA's, of the sim's airport data (taken as 121.850)",
      ),
    t.s.setupLines.get().join("\n"),
  );
  assert.doesNotMatch(t.s.setupStatus.get(), /not taken/);
});

test("Sender: cockpit set-up, the avionics turned on just before the flight's first poll still have to last", async () => {
  const box = { route: LEVEL_ROUTE, caught: {}, timers: [1000, 2000] };
  const t = autopilotSender(box);
  t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
  // Off as the flight starts, on by its first poll.
  const first = t.s.pollOnce();
  await settle();
  t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  box.caught[15000]();
  await first;
  await settle();
  assert.equal(box.sent.length, 1);
  assert.deepEqual(t.keys, []);
  stable(box);
  await poll(t.s);
  assert.deepEqual(t.keys, [3500]);

  // On already as it started: at once.
  const on = { route: LEVEL_ROUTE };
  const u = autopilotSender(on);
  await poll(u.s);
  assert.deepEqual(u.keys, [3500]);
});

test("Sender: what the app's own set-up did shows also when an answer without a route came during its read back", async () => {
  const box = { route: LEVEL_ROUTE, caught: {} };
  const { s, keys } = autopilotSender(box);
  await poll(s);
  assert.deepEqual(keys, [3500]);
  box.route = null;
  await poll(s);
  box.caught[2000]();
  await settle();
  assert.equal(s.setupStatus.get(), AP_SET);
  box.route = LEVEL_ROUTE;
  await poll(s);
  assert.equal(s.setupStatus.get(), AP_SET);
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
  const { s } = cockpitSender(box);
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
  await poll(s);
  await poll(s);
  assert.match(s.setupStatus.get(), /^The G3000: Cockpit set /);
  assert.equal(s.canLoad.get(), true);
  assert.equal(typeof s.page.get().load, "string");
});

test("cockpit set-up: a read again of a set-up a set again replaced since leaves the set again's summary", async () => {
  const box = { route: NAV_ROUTE, urls: [], caught: {} };
  box.timers = [15000, 1000, 2000];
  const { s, values } = cockpitSender(box);
  await poll(s);
  const first = box.caught[10000];
  delete box.caught[10000];
  // Saved again with a new level within the set-up's read again.
  box.route = Object.assign({}, NAV_ROUTE, {
    id: "n1",
    savedAt: NAV_ROUTE.savedAt + 60000,
    points: NAV_ROUTE.points.map((p, i) =>
      i > 0 && i < 4 ? Object.assign({}, p, { levelFt: 5500 }) : p,
    ),
  });
  await poll(s);
  assert.equal(values["AUTOPILOT ALTITUDE LOCK VAR:1"], 5500);
  const head = s.setup.state.split("\n")[0];
  assert.match(head, /^Cockpit set again: ALT 5500/);
  delete box.caught[10000];
  // The GTN puts back COM1 as it boots: the set-up's read again sets it
  // again, but its summary, of the ALT it had set, isn't shown.
  values["COM ACTIVE FREQUENCY:1"] = 124.85;
  first();
  await settle();
  box.caught[10000]();
  await settle();
  assert.equal(values["AUTOPILOT ALTITUDE LOCK VAR:1"], 5500);
  assert.equal(s.setup.state.split("\n")[0], head);
  assert.match(s.setupStatus.get(), /^Cockpit set again 01:00Z/);
});

test("cockpit set-up: a set again that keeps only the pilot's values says so as a set again", async () => {
  const box = { route: LEVEL_ROUTE };
  const { s, values } = autopilotSender(box);
  await poll(s);
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 7000;
  box.route = savedAgainRoute(1, 5500, 50);
  await poll(s);
  assert.equal(
    s.setup.state,
    "Cockpit set again: nothing set\n" +
      "ALT 7000 stays, not set to 5500: you changed it after the set-up",
  );
  assert.equal(
    s.setupStatus.get(),
    "Cockpit set again 01:00Z (changed in SkyDemon): nothing set",
  );
});

test("cockpit set-up: a set again waiting is forgotten as another route takes over", async () => {
  const box = { route: LEVEL_ROUTE };
  const { s, keys, values } = autopilotSender(box);
  await poll(s);
  values["GROUND VELOCITY"] = 10;
  box.route = savedAgainRoute(1, 5500, 50);
  await poll(s);
  assert.deepEqual(keys, [3500]);
  assert.notEqual(s.setup.againFor, null);
  // Of another route: kept.
  s.setup.forget(Object.assign({}, LEVEL_ROUTE, { id: "other" }));
  assert.notEqual(s.setup.againFor, null);
  s.setup.forget();
  assert.equal(s.setup.againFor, null);
  values["GROUND VELOCITY"] = 0;
  await poll(s);
  assert.deepEqual(keys, [3500]);
});

test("cockpit set-up: a value a set again kept as the pilot's stays for the flight, also by the set-up's read again", async () => {
  const box = { route: LEVEL_ROUTE, caught: {} };
  box.timers = [15000, 1000, 2000];
  const { s, keys, values } = autopilotSender(box);
  await poll(s);
  assert.deepEqual(keys, [3500]);
  const first = box.caught[10000];
  delete box.caught[10000];
  // The pilot sets ALT within the set-up's read again, then saves the
  // route again with another level.
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 7000;
  box.route = savedAgainRoute(1, 5500, 50);
  await poll(s);
  assert.deepEqual(keys, [3500]);
  first();
  await settle();
  assert.deepEqual(keys, [3500]);
  assert.equal(values["AUTOPILOT ALTITUDE LOCK VAR:1"], 7000);
  // Saved again once more: the pilot's still, said no more.
  box.route = savedAgainRoute(2, 6500, 50);
  await poll(s);
  assert.deepEqual(keys, [3500]);
  assert.equal(
    s.setup.state,
    "Cockpit set again: nothing set\n" +
      "ALT 7000 stays, not set to 5500: you changed it after the set-up",
  );
});

test("cockpit set-up: a set again queued gives up as another route comes", async () => {
  const box = { route: LEVEL_ROUTE, caught: {} };
  box.timers = [15000, 1000];
  const { s, keys } = autopilotSender(box);
  await poll(s);
  box.caught[2000]();
  await settle();
  box.route = savedAgainRoute(1, 5500, 50);
  await poll(s);
  assert.deepEqual(keys, [3500, 5500]);
  // Queued behind the one running, then another file at the same start.
  box.route = savedAgainRoute(2, 6500, 50);
  await poll(s);
  s.setup.set(
    Object.assign({}, LEVEL_ROUTE, { id: "other", name: "Other" }),
    null,
    [],
    () => true,
    false,
  );
  box.caught[2000]();
  await settle();
  assert.deepEqual(keys, [3500, 5500]);
});

test("cockpit set-up: the route saved again set up once more keeps its set again waiting", async () => {
  const box = { route: LEVEL_ROUTE };
  const { s, keys, values } = autopilotSender(box);
  await poll(s);
  values["GROUND VELOCITY"] = 10;
  const saved = savedAgainRoute(1, 5500, 50);
  box.route = saved;
  await poll(s);
  assert.notEqual(s.setup.againFor, null);
  assert.equal(await s.setup.set(saved, null, [], () => true, false), null);
  assert.notEqual(s.setup.againFor, null);
  values["GROUND VELOCITY"] = 0;
  await poll(s);
  assert.deepEqual(keys, [3500, 5500]);
});

test("Sender: a tap on Send after a set-up sets up anew, everything again, the fuel and payload only as the pilot left them", async () => {
  const box = { route: NAV_ROUTE };
  const { s, all, values, logged } = cockpitSender(box);
  await poll(s);
  assert.equal(all.length, 16);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
  // The aircraft reset, as by a GTN that came back up, but the fuel
  // and payload as loaded: set again, all of it, loaded again.
  Object.assign(values, {
    "AUTOPILOT ALTITUDE LOCK VAR:1": 0,
    "COM ACTIVE FREQUENCY:1": 124.85,
    "COM RECEIVE EX1:1": 0,
  });
  s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 2);
  assert.deepEqual(
    plain(all.slice(16).map(([event]) => event)),
    plain(all.slice(0, 16).map(([event]) => event)).filter(
      (event) => event !== "K:COM2_RECEIVE_SELECT",
    ),
  );
  assert.equal(values["AUTOPILOT ALTITUDE LOCK VAR:1"], 4500);
  assert.equal(values["COM ACTIVE FREQUENCY:1"], 121.855);
  assert.equal(values["COM RECEIVE EX1:1"], 1);
  assert.match(s.setupStatus.get(), /^Cockpit set 01:00Z: .*fuel and payload$/);
  assert.equal(
    saying(logged.log, "cockpit set-up for Aa - Bb: sent with a tap on Send")
      .length,
    1,
  );

  // The pilot's own fuel stays: the rest is set again.
  values["FUEL TANK LEFT MAIN QUANTITY"] = 15;
  values["FUEL TOTAL QUANTITY"] = 25;
  const before = all.length;
  s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 3);
  assert.ok(all.length > before);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 15);
  assert.ok(
    s.setupLines
      .get()
      .some((l) =>
        l.startsWith("Fuel and payload not loaded: you changed them since"),
      ),
    s.setupLines.get().join("\n"),
  );
});

test("Sender: a tap on Send while taxiing or once flown doesn't set up anew: what was set up stays, a notification says why while taxiing, the log once flown", async () => {
  const box = { route: LEVEL_ROUTE };
  const { s, keys, values, notes } = autopilotSender(box);
  await poll(s);
  assert.deepEqual(keys, [3500]);
  values["GROUND VELOCITY"] = 10;
  s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 2);
  assert.deepEqual(keys, [3500]);
  assert.equal(s.setupStatus.get(), AP_SET);
  assert.equal(notes[notes.length - 1], "Cockpit not set up anew: taxiing");
  // Nor once it stops: the tap is over.
  values["GROUND VELOCITY"] = 0;
  await poll(s);
  assert.deepEqual(keys, [3500]);
  assert.equal(s.setupStatus.get(), AP_SET);

  // Once flown: not either, as no set-up would, which only the log says.
  s.seen = { flew: true, at: null };
  const told = notes.length;
  s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 3);
  assert.deepEqual(keys, [3500]);
  assert.equal(s.setupStatus.get(), AP_SET);
  assert.deepEqual(notes.slice(told), ["EDAA-EDBB handed to the avionics"]);
});

test("Sender: a tap on Send while taxiing before any set-up waits as the set-up does, and sets up once the aircraft stops at the start", async () => {
  const box = { route: LEVEL_ROUTE };
  const { s, keys, values, notes } = autopilotSender(box);
  values["GROUND VELOCITY"] = 10;
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.deepEqual(keys, []);
  s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 2);
  assert.deepEqual(keys, []);
  assert.equal(
    s.setupState.get(),
    "Cockpit not set up: taxiing\nFor Aa - Bb: sent with a tap on Send",
  );
  assert.ok(!notes.some((n) => n.startsWith("Cockpit not set up anew")));
  values["GROUND VELOCITY"] = 0;
  await poll(s);
  assert.deepEqual(keys, [3500]);
  assert.equal(s.setupStatus.get(), AP_SET);
});

test("Sender: a tap on Send while the set-up reads back starts it over: the one before says nothing", async () => {
  const box = { route: LEVEL_ROUTE, caught: {}, timers: [15000, 1000] };
  const { s, keys, logged } = autopilotSender(box);
  await poll(s);
  assert.deepEqual(keys, [3500]);
  const readBack = box.caught[2000];
  assert.equal(typeof readBack, "function");
  s.sendNewest();
  await settle();
  assert.deepEqual(keys, [3500, 3500]);
  readBack();
  await settle();
  assert.ok(
    saying(logged.log, "cockpit set-up for Aa - Bb gave way: it started over")
      .length > 0,
  );
  box.caught[2000]();
  await settle();
  assert.equal(s.setupStatus.get(), AP_SET);
});

/**
 * box's answers as a 404 with what of the answer more is, e.g. its
 * simFlight, see routeSender.
 */
function noRouteWith(box, more) {
  box.fetch = () =>
    Promise.resolve({
      ok: false,
      status: 404,
      headers: { get: () => null },
      text: () =>
        Promise.resolve(
          JSON.stringify(
            Object.assign({ reason: "", cockpitSetup: true }, more),
          ),
        ),
    });
}

test("Sender: SkyDemonConnect's version is each answer's, with a route or a 404, none without, nor one that isn't text, nor while it is down", async () => {
  const box = {
    route: Object.assign({}, ROUTE, { version: "v0.9.1-31-gbcaddc6" }),
  };
  const { s } = routeSender(box);
  assert.equal(s.connectVersion.get(), "");
  await poll(s);
  assert.equal(s.connectVersion.get(), "v0.9.1-31-gbcaddc6");
  box.route = Object.assign({}, ROUTE, { version: 7 });
  await poll(s);
  assert.equal(s.connectVersion.get(), "");
  noRouteWith(box, { version: "v0.9.2" });
  await poll(s);
  assert.equal(s.connectVersion.get(), "v0.9.2");
  noRouteWith(box, { version: ["v0.9.2"] });
  await poll(s);
  assert.equal(s.connectVersion.get(), "");
  // An older SkyDemonConnect's tells none.
  noRouteWith(box, { version: "v0.9.2" });
  await poll(s);
  noRouteWith(box, {});
  await poll(s);
  assert.equal(s.connectVersion.get(), "");
  // Down: gone once it counts as down, not at the first failure.
  noRouteWith(box, { version: "v0.9.2" });
  await poll(s);
  box.fetch = () => Promise.reject(new TypeError("Failed to fetch"));
  await poll(s);
  assert.equal(s.connectVersion.get(), "v0.9.2");
  for (let i = 0; i < 2; i++) {
    await poll(s);
  }
  assert.match(s.status.get(), /^SkyDemonConnect isn't answering/);
  assert.equal(s.connectVersion.get(), "");
});

test("Sender: a flight the sim restarted, as its simFlight changed, is a new flight: the set-up waits for the power again and sets again", async () => {
  const box = {
    route: Object.assign({}, LEVEL_ROUTE, { simFlight: 4 }),
    urls: [],
  };
  const { s, keys, values, logged } = coldSender(box);
  let resets = 0;
  const reset = s.tracker.reset.bind(s.tracker);
  s.tracker.reset = () => {
    resets++;
    reset();
  };
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await poll(s);
  stable(box);
  await poll(s);
  assert.deepEqual(keys, [3500]);
  assert.equal(s.setupStatus.get(), AP_SET);
  assert.equal(s.flights, 1);
  s.setup.arrivals.add("EDBB");
  s.arrivalSaid = "Arrival EDBB: COM1 standby Tower 120.000";
  // The first seen, the same again, one without, a 404 without, a lower
  // one, as of SkyDemonConnect started anew, which counts from 1 again:
  // no new flight.
  box.route = LEVEL_ROUTE;
  await poll(s);
  noRouteWith(box, {});
  await poll(s);
  delete box.fetch;
  box.route = Object.assign({}, LEVEL_ROUTE, { simFlight: 3 });
  await poll(s);
  await poll(s);
  assert.equal(s.flights, 1);
  assert.equal(s.away, false);
  const resetsBefore = resets;

  // Restarted: the aircraft as at its start, cold and dark.
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 0;
  box.route = Object.assign({}, LEVEL_ROUTE, { simFlight: 5 });
  assert.equal(await poll(s), 0);
  assert.equal(s.away, true);
  assert.equal(s.status.get(), "Waiting for the flight to start");
  assert.ok(
    saying(
      logged.log,
      "the sim restarted the flight, as its flight 5 after 3: a new flight",
    ).length > 0,
  );
  await poll(s);
  assert.equal(s.flights, 2);
  assert.match(box.urls[box.urls.length - 1], /&flight=2/);
  assert.equal(box.sent.length, 2);
  assert.ok(resets > resetsBefore);
  assert.equal(s.setup.arrivals.size, 0);
  assert.equal(s.arrivalSaid, "");
  assert.deepEqual(keys, [3500]);
  assert.equal(s.setupStatus.get(), "");
  assert.equal(s.setupState.get(), COLD_WAITS);
  // Its first answer is no restart again.
  await poll(s);
  assert.equal(s.flights, 2);
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await poll(s);
  stable(box);
  await poll(s);
  assert.deepEqual(keys, [3500, 3500]);
  assert.equal(s.setupStatus.get(), AP_SET);
});

test("Sender: a restart's simFlight in a 404 is a new flight too; one through the menu is one new flight, not two", async () => {
  const box = { route: Object.assign({}, LEVEL_ROUTE, { simFlight: 1 }) };
  const { s } = autopilotSender(box);
  await poll(s);
  assert.equal(s.flights, 1);
  noRouteWith(box, { simFlight: 2 });
  assert.equal(await poll(s), 0);
  assert.equal(s.away, true);
  await poll(s);
  assert.equal(s.flights, 2);
  assert.equal(s.away, false);
  // Through the menu, the sim's flight counted on meanwhile.
  box.state = 0;
  await poll(s);
  assert.equal(s.away, true);
  box.state = 3;
  noRouteWith(box, { simFlight: 3 });
  await poll(s);
  await poll(s);
  assert.equal(s.flights, 3);
  assert.equal(s.away, false);
});

test("Sender: a tap on Send while the set-up looks for its departure starts it over: the one before gives way, sets and loads nothing", async () => {
  const t = lookingSender();
  let fuelSets = 0;
  let fuel = t.values["FUEL TANK LEFT MAIN QUANTITY"];
  Object.defineProperty(t.values, "FUEL TANK LEFT MAIN QUANTITY", {
    configurable: true,
    get: () => fuel,
    set: (v) => {
      fuelSets++;
      fuel = v;
    },
  });
  await poll(t.s);
  assert.equal(t.box.searches, 3);
  assert.ok(t.s.setup.looking);
  // Tapped meanwhile: it starts over, and looks anew, as the one before
  // is done looking.
  t.s.sendNewest();
  await settle();
  assert.deepEqual(plain(t.all), []);
  t.release();
  await settle();
  // Set and loaded once, by the set-up after.
  assert.deepEqual(comEvents(t.all), COM_EVENTS);
  assert.equal(fuelSets, 1);
  assert.equal(fuel, 10);
  assert.ok(
    t.logged.log.includes(
      "[SkyDemonConnect] cockpit set-up for Aa - Bb gave way: it started over",
    ),
  );
  assert.match(t.s.setupStatus.get(), /^Cockpit set 01:00Z: /);
});

test("Sender: a tap on Send whose set-up sets while the flight's first still looks for its departure: that one gives way, and a route saved again is set again after", async () => {
  const t = lookingSender();
  await poll(t.s);
  assert.ok(t.s.setup.looking);
  // Tapped, its departure known: it sets at once.
  const facs = [0, 2, 3, 4, 1].map((i) => NAV_FACILITIES[i]);
  assert.equal(t.s.setUpAnew(NAV_ROUTE), true);
  t.s.setupWhy = "sent with a tap on Send";
  t.s.setUp(NAV_ROUTE, facs, t.s.flight);
  await settle();
  assert.deepEqual(comEvents(t.all), COM_EVENTS);
  t.release();
  await settle();
  assert.deepEqual(comEvents(t.all), COM_EVENTS);
  assert.equal(t.s.setup.looking, false);
  // Saved again with another level: set again, as once a flight.
  t.box.route = Object.assign({}, NAV_ROUTE, {
    id: "n1",
    savedAt: NAV_ROUTE.savedAt + 60000,
    points: NAV_ROUTE.points.map((p, i) =>
      i > 0 && i < 4 ? Object.assign({}, p, { levelFt: 5500 }) : p,
    ),
  });
  await poll(t.s);
  assert.equal(t.values["AUTOPILOT ALTITUDE LOCK VAR:1"], 5500);
});

test("Sender: a tap on Send while the flight's first set-up looks for its departure, the power lost: the tap's sets up as the first, or a newer route once it came", async () => {
  // Tapped, or the route sent again by itself, as the first looks.
  for (const tap of [true, false]) {
    const t = lookingSender();
    await poll(t.s);
    assert.ok(t.s.setup.looking);
    t.box.caught = {};
    t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
    await poll(t.s);
    if (tap) {
      t.s.sendNewest();
    } else {
      t.s.setup.set(NAV_ROUTE, null, [], () => true, false, "sent again");
    }
    await settle();
    t.release();
    await settle();
    assert.deepEqual(plain(t.all), []);
    assert.equal(t.s.setup.over, false, "tap " + tap);
    // A newer route at the same start comes: it is set up.
    t.box.route = Object.assign({}, NAV_ROUTE, {
      id: "n2",
      savedAt: NAV_ROUTE.savedAt + 1,
    });
    await poll(t.s);
    await poll(t.s);
    t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
    await poll(t.s);
    stable(t.box);
    await poll(t.s);
    assert.deepEqual(comEvents(t.all), COM_EVENTS, "tap " + tap);
  }
});

test("Sender: a tap on Send of a route the plugin set up and then failed to load sets up, but not the fuel and payload, which the app has no record of", async () => {
  const done =
    "Cockpit set: ALT 4500, HDG 093\nFuel and payload, SkyDemon's: …";
  const box = {
    route: Object.assign({}, NAV_ROUTE, { cockpitSetupDone: done }),
    g1000: true,
    avionics: "G3000",
  };
  const { s, all, values } = cockpitSender(box);
  await poll(s);
  assert.deepEqual(plain(all), []);
  // Failed for good: SkyDemonConnect leaves it to the app.
  box.g1000 = false;
  box.route = NAV_ROUTE;
  await poll(s);
  values["FUEL TANK LEFT MAIN QUANTITY"] = 15;
  s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 1);
  assert.deepEqual(comEvents(all), COM_EVENTS);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 15);
  assert.ok(
    s.setupLines
      .get()
      .includes(
        "Fuel and payload not loaded: the set-up before in this flight left no record of them, so yours stay",
      ),
    s.setupLines.get().join("\n"),
  );
});

test("Sender: after a route plugin's set-up, which left no record of the fuel and payload, a second tap keeps the pilot's too, and so does a load again", async () => {
  const box = {
    route: Object.assign({}, NAV_ROUTE, {
      cockpitSetupDone: "Cockpit set: ALT 4500, HDG 093",
    }),
    g1000: true,
    avionics: "G3000",
  };
  const { s, values, all } = cockpitSender(box);
  await poll(s);
  // Failed for good: SkyDemonConnect leaves it to the app.
  box.g1000 = false;
  box.route = NAV_ROUTE;
  await poll(s);
  values["FUEL TANK LEFT MAIN QUANTITY"] = 15;
  values["FUEL TOTAL QUANTITY"] = 25;
  const none =
    "Fuel and payload not loaded: the set-up before in this flight left no record of them, so yours stay";
  s.sendNewest();
  await settle();
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 15);
  assert.ok(s.setupLines.get().includes(none), s.setupLines.get().join("\n"));
  const first = all.length;
  s.sendNewest();
  await settle();
  assert.ok(all.length > first);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 15);
  assert.ok(s.setupLines.get().includes(none), s.setupLines.get().join("\n"));
  // Saved again with other fuel: not loaded again by itself either.
  box.route = Object.assign({}, NAV_ROUTE, {
    id: "n3",
    savedAt: NAV_ROUTE.savedAt + 60000,
    loads: [
      { name: "Fuel", fuel: true, amount: 30 * 3.785411784 },
      { name: "Pilot & passenger", fuel: false, amount: 160 },
    ],
  });
  await poll(s);
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 15);
  assert.equal(
    s.resyncWhy,
    "SkyDemon's fuel and payload changed: not loaded again, the set-up before in this flight left no record of them, so yours stay",
  );
});

test("Sender: a tap on Send after a set-up that loaded nothing keeps the fuel and payload the pilot changed since they were noted", async () => {
  const box = { route: NAV_ROUTE };
  const { s, values } = cockpitSender(box, { "ENG COMBUSTION:1": 1 });
  await poll(s);
  assert.ok(
    s.setupLines.get().includes("Fuel and payload not loaded: the engines run"),
  );
  // The engine off with the parking brake set: what it holds is noted.
  values["ENG COMBUSTION:1"] = 0;
  await poll(s);
  assert.notEqual(s.setup.loads, null);
  values["FUEL TANK LEFT MAIN QUANTITY"] = 15;
  values["FUEL TOTAL QUANTITY"] = 25;
  s.sendNewest();
  await settle();
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 15);
  assert.ok(
    s.setupLines
      .get()
      .some((l) =>
        l.startsWith("Fuel and payload not loaded: you changed them since"),
      ),
    s.setupLines.get().join("\n"),
  );
});

test("Sender: a tap on Send while the engines run after the app's set-up says so, and a tap once they are off loads the fuel and payload", async () => {
  const box = { route: NAV_ROUTE };
  const { s, values } = cockpitSender(box, { "ENG COMBUSTION:1": 1 });
  await poll(s);
  const before = values["FUEL TANK LEFT MAIN QUANTITY"];
  s.sendNewest();
  await settle();
  await poll(s);
  const lines = () => s.setupLines.get().join("\n");
  assert.ok(
    s.setupLines.get().includes("Fuel and payload not loaded: the engines run"),
    lines(),
  );
  values["ENG COMBUSTION:1"] = 0;
  await poll(s);
  s.sendNewest();
  await settle();
  assert.notEqual(values["FUEL TANK LEFT MAIN QUANTITY"], before, lines());
  assert.ok(
    !s.setupLines.get().some((l) => l.startsWith("Fuel and payload not")),
    lines(),
  );
});

test("Sender: a tap while the engines run, its set-up waiting for the avionics' power, keeps the fuel the pilot changed once they were off and the parking brake set", async () => {
  // Tapped once, or again as the first waits.
  for (const taps of [1, 2]) {
    const box = { route: NAV_ROUTE, caught: {}, timers: [15000, 1000, 2000] };
    const { s, values } = cockpitSender(box, { "ENG COMBUSTION:1": 1 });
    await poll(s);
    values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
    await poll(s);
    s.sendNewest();
    await settle();
    assert.ok(s.setup.waiting && s.setup.waiting.renew, "taps " + taps);
    // Parked: what it holds is noted, then the pilot's own fuel.
    values["ENG COMBUSTION:1"] = 0;
    await poll(s);
    assert.notEqual(s.setup.loads, null, "taps " + taps);
    values["FUEL TANK LEFT MAIN QUANTITY"] = 15;
    values["FUEL TOTAL QUANTITY"] = 25;
    await poll(s);
    if (taps === 2) {
      s.sendNewest();
      await settle();
    }
    values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
    await poll(s);
    stable(box);
    await poll(s);
    await settle();
    assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 15, "taps " + taps);
    assert.ok(
      s.setupLines
        .get()
        .some((l) =>
          l.startsWith("Fuel and payload not loaded: you changed them since"),
        ),
      "taps " + taps + "\n" + s.setupLines.get().join("\n"),
    );
  }
});

test("Sender: a tap while the engines run, which stop as its set-up looks for its departure, keeps the fuel the pilot added, with or without a poll meanwhile", async () => {
  for (const pollDuring of [false, true]) {
    const box = { route: NAV_ROUTE };
    const { s, values } = cockpitSender(box, { "ENG COMBUSTION:1": 1 });
    await poll(s);
    const setup = s.setup;
    const release = holdDeparture(setup);
    s.sendNewest();
    await settle();
    assert.ok(setup.lookingAnew, "poll " + pollDuring);
    values["ENG COMBUSTION:1"] = 0;
    if (pollDuring) {
      await poll(s);
    }
    values["FUEL TANK LEFT MAIN QUANTITY"] = 15;
    values["FUEL TOTAL QUANTITY"] = 25;
    if (pollDuring) {
      await poll(s);
    }
    release();
    await settle();
    const lines = s.setupLines.get().join("\n");
    // The record the set-up took, with the engines running, tells fuel
    // added as the pilot's, burnt or not: it stays, also as a route
    // saved again with other fuel comes.
    assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 15, lines);
    const fuel = fuelLines(s);
    assert.equal(fuel.length, 1, lines);
    assert.match(
      fuel[0],
      /^Fuel and payload not loaded: you changed them since \(/,
    );
    box.route = navSavedAgain(2, 30);
    await poll(s);
    await poll(s);
    assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 15);
    assert.match(
      s.loadReport,
      /^SkyDemon's fuel and payload changed: not loaded again, you changed them since \(/,
    );
  }
});

test("CockpitSetup: a flight's reset forgets a set-up's fuel and payload still being sent, and its end takes no record in the next flight", async () => {
  const { s } = cockpitSender({ route: NAV_ROUTE });
  const landed = s.setup.putLoadsIn();
  const done = s.setup.putting.done;
  s.setup.reset();
  assert.equal(s.setup.putting, null);
  await done;
  landed();
  assert.equal(s.setup.loads, null);
});

test("Sender: a tap while a set again of the app's set-up looks for its departure, the engines stopped and the parking brake set since that set-up, loads the fuel and payload by what the tap noted", async () => {
  const box = { route: NAV_ROUTE };
  const { s, values } = cockpitSender(box, {
    "ENG COMBUSTION:1": 1,
    "BRAKE PARKING POSITION": 0,
  });
  await poll(s);
  const release = holdDeparture(s.setup);
  box.route = navSavedAgain(1, 20);
  box.route.points = box.route.points.map((p, i) =>
    i === 1 ? Object.assign({}, p, { levelFt: 5500 }) : p,
  );
  await poll(s);
  assert.equal(s.setupsRunning, 1);
  values["ENG COMBUSTION:1"] = 0;
  values["BRAKE PARKING POSITION"] = 1;
  s.sendNewest();
  await settle();
  // A set again loads none: what the aircraft holds is noted at the
  // tap, as it would be with no set-up running.
  assert.notEqual(s.setup.loads, null);
  release();
  await settle();
  await poll(s);
  await poll(s);
  assert.deepEqual(plain(s.setupLines.get().filter((l) => /^Fuel/.test(l))), [
    "Fuel and payload, SkyDemon's: fuel 75.7 L (20.0 gal); payload on 2 stations",
  ]);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
});

test("Sender: a tap during a tap's set-up that loaded none, as the engines ran, keeps the fuel the pilot set once they stopped, as noted during its read back", async () => {
  const box = { route: NAV_ROUTE };
  const { s, values } = cockpitSender(box, { "ENG COMBUSTION:1": 1 });
  await poll(s);
  // The first tap's set-up waits out its read back.
  box.timers = box.timers.filter((t) => t !== 2000);
  box.caught = {};
  s.sendNewest();
  await settle();
  await poll(s);
  assert.equal(s.setup.applied, null);
  assert.equal(typeof box.caught[2000], "function");
  values["ENG COMBUSTION:1"] = 0;
  await poll(s);
  assert.notEqual(s.setup.loads, null);
  values["FUEL TANK LEFT MAIN QUANTITY"] = 15;
  values["FUEL TOTAL QUANTITY"] = 25;
  s.sendNewest();
  await settle();
  box.timers.push(2000);
  box.caught[2000]();
  await settle();
  await poll(s);
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 15);
  const fuel = fuelLines(s);
  assert.equal(fuel.length, 1);
  assert.match(
    fuel[0],
    /^Fuel and payload not loaded: you changed them since \(/,
  );
});

test("Sender: a change during the flight's first set-up's read back counts as its load's: a tap meanwhile waits for it, then loads", async () => {
  const box = { route: NAV_ROUTE, caught: {} };
  const { s, values } = cockpitSender(box);
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
  assert.equal(typeof box.caught[2000], "function");
  // In flight: not followed.
  assert.notEqual(s.setup.putting, null);
  values["FUEL TANK LEFT MAIN QUANTITY"] = 15;
  values["FUEL TOTAL QUANTITY"] = 25;
  await poll(s);
  assert.equal(s.setup.loads, null);
  s.sendNewest();
  await settle();
  // The tap's set-up waits for the read back.
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 15);
  box.timers.push(2000);
  box.caught[2000]();
  await settle();
  await poll(s);
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
  const fuel = s.setupLines.get().filter((l) => /^Fuel/.test(l));
  assert.equal(fuel.length, 1);
  assert.match(fuel[0], /^Fuel and payload, SkyDemon's: /);
});

test("Sender: a tap during a set-up's read back after it loaded, nothing changed, loads again, as does a tap and a route saved again after it", async () => {
  for (const start of [true, false]) {
    const box = { route: NAV_ROUTE };
    // The set-ups' read backs, held until released, all of them.
    const readBacks = [];
    const holdReadBacks = () => {
      box.timers = box.timers.filter((t) => t !== 2000);
      box.caught = {};
      Object.defineProperty(box.caught, 2000, {
        set: (fn) => {
          readBacks.push(fn);
        },
        get: () => readBacks[0],
      });
    };
    const releaseReadBacks = async () => {
      box.timers.push(2000);
      for (const fn of readBacks.splice(0)) {
        fn();
      }
      await settle();
    };
    const { s, values } = cockpitSender(
      box,
      start ? {} : { "ENG COMBUSTION:1": 1 },
    );
    if (start) {
      holdReadBacks();
    }
    await poll(s);
    if (!start) {
      // The set-up as the engines ran loaded none; noted once they are
      // off, tap 1 loads, its read back held.
      values["ENG COMBUSTION:1"] = 0;
      await poll(s);
      assert.notEqual(s.setup.loads, null);
      holdReadBacks();
      s.sendNewest();
      await settle();
      await poll(s);
    }
    assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10, "start " + start);
    assert.equal(readBacks.length, 1, "start " + start);
    // Tapped again during the read back, nothing changed.
    s.sendNewest();
    await settle();
    await poll(s);
    await releaseReadBacks();
    await poll(s);
    await poll(s);
    const fuel = () => s.setupLines.get().filter((l) => /^Fuel/.test(l));
    assert.deepEqual(plain(fuel()), [
      "Fuel and payload, SkyDemon's: fuel 75.7 L (20.0 gal); payload on 2 stations",
    ]);
    assert.equal(s.setupsRunning, 0, "start " + start);
    // A route saved again with other fuel, and a tap after it, load.
    box.route = navSavedAgain(2, 30);
    await poll(s);
    await poll(s);
    assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 15, "start " + start);
    s.sendNewest();
    await settle();
    await poll(s);
    await poll(s);
    assert.deepEqual(plain(fuel()), [
      "Fuel and payload, SkyDemon's: fuel 113.6 L (30.0 gal); payload on 2 stations",
    ]);
  }
});

test("Sender: a tap's set-up while Load still reads back what it put in waits for it, then loads; where it still runs after the wait, it loads none, and says so", async () => {
  for (const ends of [true, false]) {
    const box = { route: NAV_ROUTE, caught: {}, timers: [15000, 1000, 2000] };
    const { s, values } = cockpitSender(box);
    await poll(s);
    assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
    // Load put in other fuel, and reads it back still: once it ended,
    // what the aircraft holds is the record, as Loader tells it.
    let loaded = () => {};
    s.loader.loading = new Promise((r) => {
      loaded = r;
    });
    values["FUEL TANK LEFT MAIN QUANTITY"] = 12;
    values["FUEL TOTAL QUANTITY"] = 24;
    s.sendNewest();
    await settle();
    await poll(s);
    assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 12, "ends " + ends);
    assert.equal(typeof box.caught[12000], "function", "ends " + ends);
    if (ends) {
      s.setup.takeLoads();
      s.loader.loading = null;
      loaded();
    } else {
      box.caught[12000]();
    }
    await settle();
    await poll(s);
    const fuel = plain(s.setupLines.get().filter((l) => /^Fuel/.test(l)));
    if (ends) {
      assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
      assert.match(fuel[0], /^Fuel and payload, SkyDemon's: /);
    } else {
      assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 12);
      assert.deepEqual(fuel, [
        "Fuel and payload not loaded: the app was loading them just then, so what it put in stays",
      ]);
      loaded();
    }
  }
});

test("Sender: what the aircraft holds is noted as a set again looks for its departure, so that a fuel change of the pilot's meanwhile stays at a tap after it", async () => {
  const box = { route: NAV_ROUTE };
  const { s, values } = cockpitSender(box, { "ENG COMBUSTION:1": 1 });
  await poll(s);
  const release = holdDeparture(s.setup);
  box.route = navSavedAgain(1, 20);
  box.route.points = box.route.points.map((p, i) =>
    i === 1 ? Object.assign({}, p, { levelFt: 5500 }) : p,
  );
  await poll(s);
  assert.equal(s.setupsRunning, 1);
  values["ENG COMBUSTION:1"] = 0;
  await poll(s);
  assert.notEqual(s.setup.loads, null);
  values["FUEL TANK LEFT MAIN QUANTITY"] = 15;
  values["FUEL TOTAL QUANTITY"] = 25;
  release();
  await settle();
  await poll(s);
  s.sendNewest();
  await settle();
  await poll(s);
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 15);
  const fuel = s.setupLines.get().filter((l) => /^Fuel/.test(l));
  assert.equal(fuel.length, 1);
  assert.match(
    fuel[0],
    /^Fuel and payload not loaded: you changed them since \(/,
  );
});

test("Sender: fuel the pilot changed with the engines off but the parking brake off is theirs, at a tap after it, also right as the brake is set", async () => {
  for (const pollAfterBrake of [true, false]) {
    const box = { route: NAV_ROUTE };
    const { s, values } = cockpitSender(box, { "ENG COMBUSTION:1": 1 });
    summedTanks(values, 19.85);
    await poll(s);
    assert.deepEqual(fuelLines(s), [
      "Fuel and payload not loaded: the engines run",
    ]);
    values["ENG COMBUSTION:1"] = 0;
    values["BRAKE PARKING POSITION"] = 0;
    await poll(s);
    // Noted with the engines off: fuel burns no more.
    assert.deepEqual(recorded(s.setup), { gallons: 39.7, lbs: 0 });
    values["FUEL TANK LEFT MAIN QUANTITY"] = 7.5;
    values["FUEL TANK RIGHT MAIN QUANTITY"] = 7.5;
    await poll(s);
    values["BRAKE PARKING POSITION"] = 1;
    if (pollAfterBrake) {
      await poll(s);
    }
    s.sendNewest();
    await settle();
    await poll(s);
    await poll(s);
    const why = "poll " + pollAfterBrake;
    assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 7.5, why);
    assert.deepEqual(
      fuelLines(s),
      [
        "Fuel and payload not loaded: you changed them since (fuel 56.8 L, was 150.3 L)",
      ],
      why,
    );
  }
});

test("Sender: a double tap, the second before the first's fuel was answered, waits for it, then loads, as do a route saved again and a tap after it", async () => {
  const box = { route: NAV_ROUTE, caught: {}, timers: [15000, 1000, 2000] };
  // The waits of 10 s, e.g. of each set for its answer, all of them.
  const answers = [];
  Object.defineProperty(box.caught, 10000, {
    set: (fn) => {
      answers.push(fn);
    },
    get: () => answers[0],
  });
  const { s, values } = cockpitSender(box, { "ENG COMBUSTION:1": 1 });
  summedTanks(values, 19.85);
  await poll(s);
  values["ENG COMBUSTION:1"] = 0;
  await poll(s);
  assert.deepEqual(recorded(s.setup), { gallons: 39.7, lbs: 0 });
  // The first tap's fuel is taken but not answered.
  box.late = ["FUEL TANK LEFT MAIN QUANTITY"];
  s.sendNewest();
  await settle();
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
  assert.notEqual(s.setup.putting, null);
  // Not followed meanwhile: the app's own load.
  await poll(s);
  assert.deepEqual(recorded(s.setup), { gallons: 39.7, lbs: 0 });
  box.late = [];
  s.sendNewest();
  await settle();
  for (const fn of answers.splice(0)) {
    fn();
  }
  await settle();
  await poll(s);
  await poll(s);
  assert.deepEqual(fuelLines(s), [
    "Fuel and payload, SkyDemon's: fuel 75.7 L (20.0 gal); payload on 2 stations",
  ]);
  assert.equal(s.setup.putting, null);
  box.route = navSavedAgain(3, 30);
  await poll(s);
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 15, s.loadReport);
  s.sendNewest();
  await settle();
  await poll(s);
  await poll(s);
  assert.deepEqual(fuelLines(s), [
    "Fuel and payload, SkyDemon's: fuel 113.6 L (30.0 gal); payload on 2 stations",
  ]);
});

test("Sender: fuel a set-up put in that the aircraft didn't take, putting its own back, isn't the pilot's: a route saved again and a tap after it load", async () => {
  const box = { route: NAV_ROUTE, caught: {}, timers: [15000, 1000] };
  const { s, values } = cockpitSender(box);
  summedTanks(values, 19.85);
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
  // In flight until the read back: no record yet.
  assert.equal(s.setup.loads, null);
  assert.notEqual(s.setup.putting, null);
  values["FUEL TANK LEFT MAIN QUANTITY"] = 19.85;
  values["FUEL TANK RIGHT MAIN QUANTITY"] = 19.85;
  box.timers.push(2000);
  const fire = box.caught[2000];
  delete box.caught[2000];
  fire();
  await settle();
  await poll(s);
  await poll(s);
  assert.match(s.setupStatus.get(), /not taken: fuel and payload$/);
  assert.equal(s.loader.putIn, null);
  // Taken at its end, the aircraft's own.
  assert.deepEqual(recorded(s.setup), { gallons: 39.7, lbs: 352.7396192 });
  box.route = navSavedAgain(4, 30);
  await poll(s);
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 15);
  assert.equal(
    s.loadReport,
    "Fuel and payload loaded again at 01:00Z, changed in SkyDemon: fuel 113.6 L (30.0 gal); payload on 2 stations",
  );
  s.sendNewest();
  await settle();
  await poll(s);
  await poll(s);
  assert.deepEqual(fuelLines(s), [
    "Fuel and payload, SkyDemon's: fuel 113.6 L (30.0 gal); payload on 2 stations",
  ]);
});

test("Sender: what the aircraft holds as a set-up's read back ends is its load's, the aircraft's own fuel or payload put back, or a change of the pilot's then: a tap during it waits, then loads", async () => {
  for (const by of ["aircraft", "pilot", "payload"]) {
    const box = { route: NAV_ROUTE, caught: {}, timers: [15000, 1000] };
    const { s, values } = cockpitSender(box);
    summedTanks(values, 19.85);
    await poll(s);
    assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
    assert.equal(typeof box.caught[2000], "function");
    // During the read back: the aircraft's own fuel back, the pilot's,
    // or the aircraft's own payload back, its fuel taken.
    if (by === "payload") {
      for (const key of Object.keys(values)) {
        if (key.startsWith("PAYLOAD STATION WEIGHT:")) {
          values[key] = 0;
        }
      }
    } else {
      const left = by === "pilot" ? 7.5 : 19.85;
      values["FUEL TANK LEFT MAIN QUANTITY"] = left;
      values["FUEL TANK RIGHT MAIN QUANTITY"] = left;
    }
    s.sendNewest();
    await settle();
    box.timers.push(2000);
    const fire = box.caught[2000];
    delete box.caught[2000];
    fire();
    await settle();
    await poll(s);
    await poll(s);
    const why = "by " + by;
    assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10, why);
    assert.deepEqual(
      fuelLines(s),
      [
        "Fuel and payload, SkyDemon's: fuel 75.7 L (20.0 gal); payload on 2 stations",
      ],
      why,
    );
  }
});

test("Sender: a pilot's change after a set-up's read back, kept by a tap, stays the pilot's, also once set back to what the aircraft held before the set-up", async () => {
  const box = { route: NAV_ROUTE };
  const { s, values } = cockpitSender(box);
  summedTanks(values, 19.85);
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
  // After the read back: the pilot's 30 gal, then a tap.
  values["FUEL TANK LEFT MAIN QUANTITY"] = 15;
  values["FUEL TANK RIGHT MAIN QUANTITY"] = 15;
  s.sendNewest();
  await settle();
  await poll(s);
  await poll(s);
  assert.deepEqual(fuelLines(s), [
    "Fuel and payload not loaded: you changed them since (fuel 113.6 L, was 75.7 L)",
  ]);
  // The pilot's back to what the aircraft held before the set-up: still
  // the pilot's.
  values["FUEL TANK LEFT MAIN QUANTITY"] = 19.85;
  values["FUEL TANK RIGHT MAIN QUANTITY"] = 19.85;
  s.sendNewest();
  await settle();
  await poll(s);
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 19.85);
  assert.deepEqual(fuelLines(s), [
    "Fuel and payload not loaded: you changed them since (fuel 150.3 L, was 75.7 L)",
  ]);
});

test("Sender: a tap's set-up while a load again of a route saved again reads back waits for it, then loads; where it still runs after the wait, it loads none, and says the app was loading them", async () => {
  for (const ends of [true, false]) {
    const box = { route: NAV_ROUTE, caught: {}, timers: [15000, 2000] };
    const { s, values } = cockpitSender(box);
    summedTanks(values, 19.85);
    await poll(s);
    await poll(s);
    assert.notEqual(s.loader.putIn, null);
    box.route = navSavedAgain(5, 30);
    await poll(s);
    assert.ok(s.loader.loading && s.loader.again);
    assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 15);
    // The pilot's after the load again, which reads back still.
    values["FUEL TANK LEFT MAIN QUANTITY"] = 12;
    s.sendNewest();
    await settle();
    await poll(s);
    assert.equal(typeof box.caught[12000], "function");
    box.caught[ends ? 1000 : 12000]();
    await settle();
    await poll(s);
    await poll(s);
    if (ends) {
      // Its end took the record: what the aircraft held then.
      assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 15);
      assert.deepEqual(fuelLines(s), [
        "Fuel and payload, SkyDemon's: fuel 113.6 L (30.0 gal); payload on 2 stations",
      ]);
    } else {
      assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 12);
      assert.deepEqual(fuelLines(s), [
        "Fuel and payload not loaded: the app was loading them just then, so what it put in stays",
      ]);
    }
  }
});

test("Sender: a tap's set-up that would load none, as the route has no fuel or payload, says so, also where what the aircraft held wasn't noted", async () => {
  const route = Object.assign({}, NAV_ROUTE, { loads: [] });
  const box = { route };
  const { s, values } = cockpitSender(box, { "ENG COMBUSTION:1": 1 });
  await poll(s);
  const release = holdDeparture(s.setup);
  s.sendNewest();
  await settle();
  values["ENG COMBUSTION:1"] = 0;
  release();
  await settle();
  await poll(s);
  assert.deepEqual(plain(s.setupLines.get().filter((l) => /^Fuel/.test(l))), [
    "Fuel and payload not loaded: none in the route",
  ]);
});

test("Sender: a tap right as the engines stop, before a poll noted them off, loads the fuel and payload", async () => {
  const box = { route: NAV_ROUTE };
  const { s, values } = cockpitSender(box, { "ENG COMBUSTION:1": 1 });
  await poll(s);
  const before = values["FUEL TANK LEFT MAIN QUANTITY"];
  values["ENG COMBUSTION:1"] = 0;
  s.sendNewest();
  await settle();
  assert.notEqual(values["FUEL TANK LEFT MAIN QUANTITY"], before);
  assert.ok(
    !s.setupLines.get().some((l) => l.startsWith("Fuel and payload not")),
    s.setupLines.get().join("\n"),
  );
});

test("Sender: tapped twice while the set-up waits for the avionics' power, the fuel and payload the pilot changed stay", async () => {
  const box = { route: NAV_ROUTE, caught: {}, timers: [15000, 1000, 2000] };
  const { s, all, values } = cockpitSender(box, { "ENG COMBUSTION:1": 1 });
  await poll(s);
  const first = all.length;
  assert.ok(
    s.setupLines.get().includes("Fuel and payload not loaded: the engines run"),
  );
  // The engine off with the parking brake set: what it holds is noted.
  values["ENG COMBUSTION:1"] = 0;
  await poll(s);
  assert.notEqual(s.setup.loads, null);
  // The pilot's own fuel, then the avionics off.
  values["FUEL TANK LEFT MAIN QUANTITY"] = 15;
  values["FUEL TOTAL QUANTITY"] = 25;
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
  await poll(s);
  s.sendNewest();
  await settle();
  s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 3);
  assert.equal(all.length, first);
  // What was set up stays on the page while it waits.
  assert.ok(
    s.setupLines.get().includes("Fuel and payload not loaded: the engines run"),
  );
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await poll(s);
  stable(box);
  await poll(s);
  assert.ok(all.length > first);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 15);
  assert.ok(
    s.setupLines
      .get()
      .some((l) =>
        l.startsWith("Fuel and payload not loaded: you changed them since"),
      ),
    s.setupLines.get().join("\n"),
  );
});

test("Sender: a tap on Send whose set-up waits for the avionics' power gives up once the aircraft taxies or has flown: what was set up stays, a notification says why", async () => {
  // Waiting for the power, once the set-up ran: { box, t, state }.
  const waiting = async () => {
    const box = { route: LEVEL_ROUTE, caught: {}, timers: [15000, 1000, 2000] };
    const t = autopilotSender(box);
    await poll(t.s);
    assert.deepEqual(t.keys, [3500]);
    t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
    await poll(t.s);
    const state = t.s.setup.state;
    t.s.sendNewest();
    await settle();
    assert.equal(box.sent.length, 2);
    // What was set up stays meanwhile, on the page and in the log.
    assert.equal(t.s.setupStatus.get(), AP_SET);
    assert.equal(t.s.setup.state, state);
    assert.ok(
      t.logged.log.includes(
        "[SkyDemonConnect] cockpit set-up for Aa - Bb waits for the avionics' power to start over; what was set up stays until then",
      ),
    );
    return { box, t, state };
  };
  const anew = (t) =>
    t.notes.filter((n) => n.startsWith("Cockpit not set up anew"));

  // The pilot sets ALT 6000, the power comes back, the aircraft taxies,
  // and stops at the holding point, still at the route's start.
  {
    const { box, t, state } = await waiting();
    t.values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 6000;
    t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
    t.values["GROUND VELOCITY"] = 10;
    await poll(t.s);
    stable(box);
    await poll(t.s);
    assert.deepEqual(anew(t), ["Cockpit not set up anew: taxiing"]);
    t.values["GROUND VELOCITY"] = 0;
    await poll(t.s);
    await poll(t.s);
    assert.deepEqual(t.keys, [3500]);
    assert.equal(t.values["AUTOPILOT ALTITUDE LOCK VAR:1"], 6000);
    assert.equal(t.s.setupStatus.get(), AP_SET);
    assert.equal(t.s.setup.state, state);
    assert.deepEqual(anew(t), ["Cockpit not set up anew: taxiing"]);
  }

  // Flown before the power came: what was set up is still known.
  {
    const { box, t, state } = await waiting();
    t.s.seen = { flew: true, at: null };
    t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
    await poll(t.s);
    stable(box);
    await poll(t.s);
    assert.deepEqual(t.keys, [3500]);
    assert.deepEqual(anew(t), [
      "Cockpit not set up anew: the aircraft has flown",
    ]);
    assert.equal(t.s.setupStatus.get(), AP_SET);
    assert.equal(t.s.setup.state, state);
    assert.notEqual(t.s.setup.applied, null);
  }
});

test("Sender: a tap on Send whose set-up waits for the avionics' power gives up as SkyDemonConnect answers without the route: not set up anew once it comes back", async () => {
  const box = { route: LEVEL_ROUTE, caught: {}, timers: [15000, 1000, 2000] };
  const t = autopilotSender(box);
  await poll(t.s);
  assert.deepEqual(t.keys, [3500]);
  t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
  await poll(t.s);
  t.s.sendNewest();
  await settle();
  assert.ok(t.s.setup.waiting && t.s.setup.waiting.renew);
  box.route = null;
  await poll(t.s);
  await poll(t.s);
  assert.equal(t.s.setup.waiting, null);
  assert.equal(t.s.setup.parked, null);
  // The pilot sets ALT 6000 and taxies meanwhile, and stops at the
  // start; then SkyDemonConnect has the route again.
  t.values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 6000;
  t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await poll(t.s);
  stable(box);
  t.values["GROUND VELOCITY"] = 10;
  await poll(t.s);
  t.values["GROUND VELOCITY"] = 0;
  await poll(t.s);
  box.route = LEVEL_ROUTE;
  await poll(t.s);
  await poll(t.s);
  assert.deepEqual(t.keys, [3500]);
  assert.equal(t.values["AUTOPILOT ALTITUDE LOCK VAR:1"], 6000);
  assert.deepEqual(
    t.notes.filter((n) => n.startsWith("Cockpit not set up anew")),
    ["Cockpit not set up anew: SkyDemonConnect answered without a route"],
  );
});

test("Sender: tapped twice with the power on, after a set-up that loaded nothing, the fuel the pilot changed stays", async () => {
  // The second tap while the first's set-up reads back, or after.
  for (const during of [true, false]) {
    const box = {
      route: NAV_ROUTE,
      caught: {},
      timers: during ? [15000, 1000] : [15000, 1000, 2000],
    };
    const readBack = async () => {
      const f = box.caught[2000];
      delete box.caught[2000];
      if (f) {
        f();
        await settle();
      }
    };
    const { s, values } = cockpitSender(box, { "ENG COMBUSTION:1": 1 });
    await poll(s);
    await readBack();
    values["ENG COMBUSTION:1"] = 0;
    await poll(s);
    assert.notEqual(s.setup.loads, null);
    values["FUEL TANK LEFT MAIN QUANTITY"] = 15;
    values["FUEL TOTAL QUANTITY"] = 25;
    await poll(s);
    s.sendNewest();
    await settle();
    s.sendNewest();
    await settle();
    await readBack();
    await poll(s);
    await readBack();
    await poll(s);
    assert.equal(
      values["FUEL TANK LEFT MAIN QUANTITY"],
      15,
      "during " + during,
    );
    assert.ok(
      s.setupLines
        .get()
        .some((l) =>
          l.startsWith("Fuel and payload not loaded: you changed them since"),
        ),
      s.setupLines.get().join("\n"),
    );
  }

  // After a set-up that loaded them: the same, by what it put in.
  const box = { route: NAV_ROUTE, caught: {}, timers: [15000, 1000, 2000] };
  const { s, values } = cockpitSender(box);
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
  assert.notEqual(s.loader.putIn, null);
  values["FUEL TANK LEFT MAIN QUANTITY"] = 15;
  values["FUEL TOTAL QUANTITY"] = 25;
  await poll(s);
  s.sendNewest();
  await settle();
  s.sendNewest();
  await settle();
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 15);
});

test("Sender: a tap on Send with the set-up turned off doesn't set up anew, and says why only in the log", async () => {
  const box = { route: LEVEL_ROUTE, caught: {}, timers: [15000, 1000, 2000] };
  const { s, keys, values, notes, logged } = autopilotSender(box);
  await poll(s);
  assert.deepEqual(keys, [3500]);
  const said = "[SkyDemonConnect] Cockpit not set up anew: the set-up is off";
  // Off as tapped.
  s.setup.on = false;
  s.sendNewest();
  await settle();
  s.setup.on = true;
  assert.equal(box.sent.length, 2);
  assert.ok(logged.log.includes(said));
  // Turned off while it waits for the power.
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
  await poll(s);
  s.sendNewest();
  await settle();
  box.route = Object.assign({}, LEVEL_ROUTE, { cockpitSetup: false });
  await poll(s);
  await poll(s);
  assert.equal(s.setup.on, false);
  assert.equal(saying(logged.log, said).length, 2);
  box.route = LEVEL_ROUTE;
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await poll(s);
  stable(box);
  await poll(s);
  assert.deepEqual(keys, [3500]);
  assert.ok(!notes.some((n) => n.startsWith("Cockpit not set up anew")));
  assert.equal(s.setupStatus.get(), AP_SET);
});

test("Sender: a tap on Send while a set again of the route saved again reads back starts over: the set again says nothing", async () => {
  const box = { route: LEVEL_ROUTE, caught: {}, timers: [15000, 1000] };
  const { s, keys } = autopilotSender(box);
  await poll(s);
  box.caught[2000]();
  await settle();
  box.route = savedAgainRoute(1, 5500, 50);
  await poll(s);
  assert.deepEqual(keys, [3500, 5500]);
  const readBack = box.caught[2000];
  delete box.caught[2000];
  s.sendNewest();
  await settle();
  assert.deepEqual(keys, [3500, 5500, 5500]);
  readBack();
  await settle();
  assert.equal(s.setup.latest, null);
  assert.doesNotMatch(s.setup.state, /^Cockpit set again/);
  box.caught[2000]();
  await settle();
  assert.equal(s.setupStatus.get(), "Cockpit set 01:00Z: ALT 5500, HDG 090");
});

test("Sender: a tap on Send while the send by itself is queued sets up for the tap", async () => {
  let release;
  const box = {
    route: LEVEL_ROUTE,
    sendHeld: new Promise((resolve) => {
      release = resolve;
    }),
  };
  const { s, keys, logged } = autopilotSender(box);
  await poll(s);
  s.sendNewest();
  release();
  await settle();
  assert.equal(box.sent.length, 1);
  assert.deepEqual(keys, [3500]);
  assert.equal(
    saying(logged.log, "cockpit set-up for Aa - Bb: sent with a tap on Send")
      .length,
    1,
  );
});

test("Sender: a restart's simFlight after answers without one, as while MSFS restarts the flight, is a new flight", async () => {
  const box = { route: Object.assign({}, LEVEL_ROUTE, { simFlight: 1 }) };
  const { s } = autopilotSender(box);
  await poll(s);
  assert.equal(s.flights, 1);
  noRouteWith(box, {});
  await poll(s);
  delete box.fetch;
  box.route = Object.assign({}, LEVEL_ROUTE, { simFlight: 2 });
  assert.equal(await poll(s), 0);
  await poll(s);
  assert.equal(s.flights, 2);
});

test("Sender: after a lower simFlight, of a new session with MSFS, a restart in it is a new flight", async () => {
  const box = { route: Object.assign({}, LEVEL_ROUTE, { simFlight: 5 }) };
  const { s } = autopilotSender(box);
  await poll(s);
  box.route = Object.assign({}, LEVEL_ROUTE, { simFlight: 1 });
  await poll(s);
  assert.equal(s.flights, 1);
  assert.equal(s.away, false);
  box.route = Object.assign({}, LEVEL_ROUTE, { simFlight: 2 });
  assert.equal(await poll(s), 0);
  await poll(s);
  assert.equal(s.flights, 2);
});

test("Sender: a set-up without a record of the fuel and payload is of its flight: in the next one, a tap loads them", async () => {
  const box = {
    route: Object.assign({}, NAV_ROUTE, {
      cockpitSetupDone: "Cockpit set: ALT 4500, HDG 093",
      simFlight: 1,
    }),
    g1000: true,
    avionics: "G3000",
  };
  const { s, values } = cockpitSender(box);
  await poll(s);
  box.g1000 = false;
  box.route = Object.assign({}, NAV_ROUTE, { simFlight: 1 });
  await poll(s);
  s.sendNewest();
  await settle();
  // The aircraft's are the pilot's: no record of them.
  assert.equal(s.setup.loads.own.now, null);
  // What a tap of this flight left, none of the next's.
  s.setup.tap = { id: NAV_ROUTE.id, renew: {}, anew: true, plugin: true };
  s.setup.ownBack.set("COM ACTIVE FREQUENCY:2", [124.85]);
  // Restarted by the sim, the engine running: the set-up loads none.
  values["ENG COMBUSTION:1"] = 1;
  box.route = Object.assign({}, NAV_ROUTE, { simFlight: 2 });
  assert.equal(await poll(s), 0);
  await poll(s);
  await poll(s);
  // The new flight's set-up took its own record, nothing the pilot's.
  assert.equal(s.setup.loads.own, null);
  assert.equal(s.setup.tap, null);
  assert.equal(s.setup.ownBack.size, 0);
  values["ENG COMBUSTION:1"] = 0;
  await poll(s);
  const before = values["FUEL TANK LEFT MAIN QUANTITY"];
  s.sendNewest();
  await settle();
  assert.notEqual(values["FUEL TANK LEFT MAIN QUANTITY"], before);
  assert.ok(
    !s.setupLines.get().some((l) => l.startsWith("Fuel and payload not")),
    s.setupLines.get().join("\n"),
  );
});

test("Sender: a tap on Send while taxiing, after a route plugin set up and then failed to load the route, doesn't set up anew", async () => {
  const box = {
    route: Object.assign({}, NAV_ROUTE, {
      cockpitSetupDone: "Cockpit set: ALT 4500, HDG 093",
    }),
    g1000: true,
    avionics: "G3000",
  };
  const { s, all, values, notes } = cockpitSender(box);
  await poll(s);
  box.g1000 = false;
  box.route = NAV_ROUTE;
  await poll(s);
  values["GROUND VELOCITY"] = 10;
  s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 1);
  assert.deepEqual(plain(all), []);
  assert.equal(notes[notes.length - 1], "Cockpit not set up anew: taxiing");
  values["GROUND VELOCITY"] = 0;
  await poll(s);
  assert.deepEqual(plain(all), []);
});

test("Sender: a tap on Send after a route plugin's set-up, waiting for the avionics' power, gives up once the aircraft taxies: the plugin's set-up stays", async () => {
  const box = {
    route: Object.assign({}, NAV_ROUTE, {
      cockpitSetupDone: "Cockpit set: ALT 4500, HDG 093",
    }),
    g1000: true,
    avionics: "G3000",
    caught: {},
    timers: [15000, 1000, 2000],
  };
  const { s, all, values, notes } = cockpitSender(box);
  await poll(s);
  box.g1000 = false;
  box.route = NAV_ROUTE;
  await poll(s);
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
  await poll(s);
  s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 1);
  assert.ok(s.setup.waiting && s.setup.waiting.renew);
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  values["GROUND VELOCITY"] = 10;
  await poll(s);
  stable(box);
  await poll(s);
  assert.equal(notes[notes.length - 1], "Cockpit not set up anew: taxiing");
  values["GROUND VELOCITY"] = 0;
  await poll(s);
  await poll(s);
  assert.deepEqual(plain(all), []);
});

test("Sender: a tap on Send after a set-up gives up as the aircraft taxies, or the set-up is turned off, while it looks for its departure: what was set up stays", async () => {
  for (const late of ["taxiing", "off"]) {
    const box = { route: NAV_ROUTE };
    const t = cockpitSender(box);
    await poll(t.s);
    const first = plain(t.all);
    assert.deepEqual(comEvents(t.all), COM_EVENTS);
    const state = t.s.setup.state;
    // The tap's look for its departure holds until released.
    let release = () => {};
    const held = new Promise((r) => {
      release = r;
    });
    const setup = t.s.setup;
    const withDeparture = setup.withDeparture.bind(setup);
    setup.withDeparture = (w) => held.then(() => withDeparture(w));
    t.s.sendNewest();
    await settle();
    assert.ok(setup.lookingAnew, late);
    if (late === "taxiing") {
      t.values["GROUND VELOCITY"] = 10;
    } else {
      t.s.setup.on = false;
    }
    release();
    await settle();
    const why = late === "taxiing" ? "taxiing" : "the set-up is off";
    assert.ok(
      t.logged.log.includes(
        "[SkyDemonConnect] cockpit set-up for Aa - Bb not started over: " +
          why +
          "; what was set up stays",
      ),
      late + "\n" + t.logged.log.join("\n"),
    );
    assert.equal(t.s.setup.waiting, null, late);
    assert.equal(t.s.setup.state, state, late);
    assert.notEqual(t.s.setup.applied, null, late);
    t.values["GROUND VELOCITY"] = 0;
    t.s.setup.on = true;
    await poll(t.s);
    await poll(t.s);
    assert.deepEqual(plain(t.all), first, late);
  }
});

test("cockpit set-up: starting over forgets what was set up and the set again waiting, but keeps the record of the fuel and payload", async () => {
  const { s } = cockpitSender({ route: NAV_ROUTE });
  await poll(s);
  const setup = s.setup;
  assert.notEqual(setup.applied, null);
  setup.againFor = { w: { route: NAV_ROUTE }, current: () => true };
  setup.againWhy = "taxiing";
  const generation = setup.generation;
  const record = setup.loads;
  assert.notEqual(record, null);
  setup.startOver();
  assert.equal(setup.applied, null);
  assert.equal(setup.againFor, null);
  assert.equal(setup.againWhy, "");
  assert.equal(setup.generation, generation + 1);
  assert.equal(setup.loads, record);
});

test("Sender: a tap's set-up waiting for the avionics' power says so in the log once", async () => {
  const box = { route: LEVEL_ROUTE, caught: {}, timers: [15000, 1000, 2000] };
  const t = autopilotSender(box);
  await poll(t.s);
  t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
  await poll(t.s);
  t.s.sendNewest();
  await settle();
  await poll(t.s);
  await poll(t.s);
  await poll(t.s);
  const said =
    "[SkyDemonConnect] cockpit set-up for Aa - Bb waits for the avionics' power to start over; what was set up stays until then";
  assert.equal(t.logged.log.filter((l) => l === said).length, 1);
});

test("cockpit set-up: the late read again of a set-up started over with a tap, or of a flight the sim restarted, sets and tells nothing", async () => {
  // A set-up whose first read again found all as set, its late one
  // waiting: { box, t, late }, as the aircraft puts back COM2's.
  const ran = async () => {
    const box = {
      route: Object.assign({}, NAV_ROUTE, { simFlight: 1 }),
      caught: {},
      timers: [15000, 1000, 2000],
    };
    const t = cockpitSender(box, { "COM ACTIVE FREQUENCY:2": 124.85 });
    await poll(t.s);
    const first = box.caught[10000];
    delete box.caught[10000];
    first();
    await settle();
    const late = box.caught[50000];
    delete box.caught[50000];
    assert.equal(typeof late, "function");
    return { box, t, late };
  };
  const count = (t) =>
    t.all.filter(([e]) => e === "K:COM2_RADIO_SET_HZ").length;
  const said = "[SkyDemonConnect] cockpit set-up: not read again";

  // Started over with a tap: the set-up after sets, the one before's
  // late read again nothing.
  {
    const { t, late } = await ran();
    t.s.sendNewest();
    await settle();
    assert.equal(count(t), 2);
    const told = t.s.setupStatus.get();
    const lines = t.s.setupLines.get();
    t.values["COM ACTIVE FREQUENCY:2"] = 124.85;
    late();
    await settle();
    assert.equal(count(t), 2);
    assert.equal(t.s.setupStatus.get(), told);
    assert.deepEqual(t.s.setupLines.get(), lines);
    assert.ok(t.logged.log.includes(said + ": set up anew"));
    assert.ok(!t.logged.log.includes(said + ", the flight was left"));
  }

  // Restarted by the sim: a new flight, in which it neither sets nor
  // tells.
  {
    const { box, t, late } = await ran();
    box.route = Object.assign({}, NAV_ROUTE, { simFlight: 2 });
    assert.equal(await poll(t.s), 0);
    t.values["COM ACTIVE FREQUENCY:2"] = 124.85;
    late();
    await settle();
    assert.equal(count(t), 1);
    assert.equal(t.s.setupStatus.get(), "");
    assert.ok(t.logged.log.includes(said + ", the flight was left"));
  }
});

test("cockpit set-up: started over with a tap while a GTN still boots, its late read again sets again the frequency the GTN puts back, its own from before the first set-up", async () => {
  const box = {
    route: Object.assign({}, NAV_ROUTE, { simFlight: 1 }),
    caught: {},
    timers: [15000, 1000, 2000],
  };
  const t = cockpitSender(box, { "COM ACTIVE FREQUENCY:2": 124.85 });
  await poll(t.s);
  box.caught[10000]();
  delete box.caught[10000];
  await settle();
  delete box.caught[50000];
  const count = () => t.all.filter(([e]) => e === "K:COM2_RADIO_SET_HZ").length;
  // Tapped while COM2 still holds what the set-up set.
  t.s.sendNewest();
  await settle();
  assert.equal(count(), 2);
  box.caught[10000]();
  delete box.caught[10000];
  await settle();
  const late = box.caught[50000];
  delete box.caught[50000];
  assert.equal(typeof late, "function");
  // The GTN finishes booting: its own 124.850 back, set again.
  t.values["COM ACTIVE FREQUENCY:2"] = 124.85;
  late();
  await settle();
  assert.equal(count(), 3);
  assert.equal(t.values["COM ACTIVE FREQUENCY:2"], 123.13);
  assert.ok(
    t.logged.log.includes(
      "[SkyDemonConnect] cockpit set-up: COM2 went back to 124.850 after it was set: set again",
    ),
    t.logged.log.filter((l) => l.includes("COM2")).join("\n"),
  );

  // Changed by the pilot before the tap: what the aircraft held before
  // the first set-up is still its own, the pilot's value not.
  const box2 = {
    route: Object.assign({}, NAV_ROUTE, { simFlight: 1 }),
    caught: {},
    timers: [15000, 1000, 2000],
  };
  const u = cockpitSender(box2, { "COM ACTIVE FREQUENCY:2": 124.85 });
  await poll(u.s);
  box2.caught[10000]();
  delete box2.caught[10000];
  await settle();
  delete box2.caught[50000];
  u.values["COM ACTIVE FREQUENCY:2"] = 118.5;
  u.s.sendNewest();
  await settle();
  box2.caught[10000]();
  delete box2.caught[10000];
  await settle();
  const late2 = box2.caught[50000];
  u.values["COM ACTIVE FREQUENCY:2"] = 124.85;
  late2();
  await settle();
  assert.equal(u.values["COM ACTIVE FREQUENCY:2"], 123.13);
  assert.equal(u.s.setup.ownHeld.get("com2"), 124.85);
});

/**
 * A sender of NAV_ROUTE whose set-up ran as a TDS GTN 650 still booted,
 * COM2 at 124.850 before it, before, if given, done with t after the
 * set-up, its first read again done, its late one dropped:
 * { box, t, count }, count the COM2 sets.
 */
async function bootingSetup(before) {
  const box = {
    route: Object.assign({}, NAV_ROUTE, { simFlight: 1 }),
    caught: {},
    timers: [15000, 1000, 2000],
  };
  const t = cockpitSender(box, { "COM ACTIVE FREQUENCY:2": 124.85 });
  await poll(t.s);
  if (before) {
    before(t);
  }
  box.caught[10000]();
  delete box.caught[10000];
  await settle();
  delete box.caught[50000];
  const count = () => t.all.filter(([e]) => e === "K:COM2_RADIO_SET_HZ").length;
  return { box, t, count };
}

/**
 * Runs the late read again of box's set-up as the GTN puts back put on
 * COM2, its first read again before, if waiting.
 */
async function putBackLate(box, t, put) {
  if (box.caught[10000]) {
    box.caught[10000]();
    delete box.caught[10000];
    await settle();
  }
  const late = box.caught[50000];
  delete box.caught[50000];
  assert.equal(typeof late, "function", "the late read again");
  t.values["COM ACTIVE FREQUENCY:2"] = put;
  late();
  await settle();
}

test("cockpit set-up: tapped twice, the second before the first's set-up ran, or while it read back, the late read again still knows the GTN's own", async () => {
  // Back to back.
  {
    const { box, t } = await bootingSetup();
    t.s.sendNewest();
    t.s.sendNewest();
    await settle();
    await putBackLate(box, t, 124.85);
    assert.equal(t.values["COM ACTIVE FREQUENCY:2"], 123.13);
  }
  // The second while the first's set-up reads back.
  {
    const { box, t } = await bootingSetup();
    box.timers = [15000, 1000];
    t.s.sendNewest();
    await settle();
    const readBack = box.caught[2000];
    assert.equal(typeof readBack, "function");
    delete box.caught[2000];
    box.timers = [15000, 1000, 2000];
    t.s.sendNewest();
    await settle();
    readBack();
    await settle();
    await putBackLate(box, t, 124.85);
    assert.equal(t.values["COM ACTIVE FREQUENCY:2"], 123.13);
  }
  // The second after the first's set-up ran.
  {
    const { box, t } = await bootingSetup();
    t.s.sendNewest();
    await settle();
    box.caught[10000]();
    delete box.caught[10000];
    await settle();
    delete box.caught[50000];
    t.s.sendNewest();
    await settle();
    await putBackLate(box, t, 124.85);
    assert.equal(t.values["COM ACTIVE FREQUENCY:2"], 123.13);
  }
  // A new flight forgets them.
  {
    const { t } = await bootingSetup();
    t.s.sendNewest();
    await settle();
    assert.equal(t.s.setup.ownHeld.get("com2"), 124.85);
    t.s.setup.reset();
    assert.equal(t.s.setup.ownHeld.size, 0);
    assert.equal(t.s.setup.ownBack.size, 0);
  }
});

test("cockpit set-up: what the GTN put back at the first read again stays its own after a tap", async () => {
  // Another stored frequency, put back before the first read again.
  const { box, t } = await bootingSetup((u) => {
    u.values["COM ACTIVE FREQUENCY:2"] = 119.0;
  });
  // Set again by the first read again, read once more.
  if (box.caught[10000]) {
    box.caught[10000]();
    delete box.caught[10000];
    await settle();
  }
  delete box.caught[50000];
  assert.equal(t.values["COM ACTIVE FREQUENCY:2"], 123.13);
  t.s.sendNewest();
  await settle();
  await putBackLate(box, t, 119.0);
  assert.equal(t.values["COM ACTIVE FREQUENCY:2"], 123.13);
});

test("cockpit set-up: what the aircraft held before the flight's first set-up stays, through a set again of a route saved again and a tap after it", async () => {
  const box = { route: NAV_ROUTE };
  const { s, values } = cockpitSender(box, {
    "AUTOPILOT ALTITUDE LOCK VAR:1": 1200,
  });
  await poll(s);
  assert.equal(values["AUTOPILOT ALTITUDE LOCK VAR:1"], 4500);
  box.route = Object.assign({}, NAV_ROUTE, {
    id: "n1",
    savedAt: NAV_ROUTE.savedAt + 60000,
    points: NAV_ROUTE.points.map((p, i) =>
      i > 0 && i < 4 ? Object.assign({}, p, { levelFt: 5500 }) : p,
    ),
  });
  await poll(s);
  assert.equal(values["AUTOPILOT ALTITUDE LOCK VAR:1"], 5500);
  assert.equal(s.setup.ownHeld.get("alt"), 1200);
  s.sendNewest();
  await settle();
  assert.equal(s.setup.applied.steps.get("alt").held, 1200);
});

/**
 * Runs the late read again of box's set-up as the aircraft holds values
 * then, its first read again before, if waiting.
 */
async function lateWith(box, t, values) {
  if (box.caught[10000]) {
    box.caught[10000]();
    delete box.caught[10000];
    await settle();
  }
  const late = box.caught[50000];
  delete box.caught[50000];
  assert.equal(typeof late, "function", "the late read again");
  Object.assign(t.values, values);
  late();
  await settle();
}

test("cockpit set-up: after a tap, a frequency the pilot tuned is still the pilot's to the late read again, the GTN's own still its own", async () => {
  // COM2's standby tuned by the pilot before the tap, and again after
  // it: left; COM2's active put back by the GTN: set again.
  {
    const { box, t } = await bootingSetup();
    t.values["COM STANDBY FREQUENCY:2"] = 122.0;
    t.s.sendNewest();
    await settle();
    await lateWith(box, t, {
      "COM ACTIVE FREQUENCY:2": 124.85,
      "COM STANDBY FREQUENCY:2": 122.0,
    });
    assert.equal(t.values["COM ACTIVE FREQUENCY:2"], 123.13);
    assert.equal(t.values["COM STANDBY FREQUENCY:2"], 122.0);
  }
  // The first late read again left the pilot's 118.000; after a tap the
  // GTN's own comes back: set again.
  {
    const box = {
      route: Object.assign({}, NAV_ROUTE, { simFlight: 1 }),
      caught: {},
      timers: [15000, 1000, 2000],
    };
    const t = cockpitSender(box, { "COM ACTIVE FREQUENCY:2": 124.85 });
    await poll(t.s);
    await lateWith(box, t, { "COM ACTIVE FREQUENCY:2": 118.0 });
    assert.equal(t.values["COM ACTIVE FREQUENCY:2"], 118.0);
    t.s.sendNewest();
    await settle();
    await lateWith(box, t, { "COM ACTIVE FREQUENCY:2": 124.85 });
    assert.equal(t.values["COM ACTIVE FREQUENCY:2"], 123.13);
  }
});

test("cockpit set-up: a tap while the flight's first set-up reads back keeps the aircraft's own from before it", async () => {
  const box = {
    route: Object.assign({}, NAV_ROUTE, { simFlight: 1 }),
    caught: {},
    timers: [15000, 1000],
  };
  const t = cockpitSender(box, { "COM ACTIVE FREQUENCY:2": 124.85 });
  await poll(t.s);
  const readBack = box.caught[2000];
  assert.equal(typeof readBack, "function");
  delete box.caught[2000];
  box.timers = [15000, 1000, 2000];
  t.s.sendNewest();
  await settle();
  readBack();
  await settle();
  await lateWith(box, t, { "COM ACTIVE FREQUENCY:2": 124.85 });
  assert.equal(t.values["COM ACTIVE FREQUENCY:2"], 123.13);
});

test("cockpit set-up: a standby the aircraft put back at the first read again stays its own after a re-save and a tap", async () => {
  const { box, t } = await bootingSetup((u) => {
    u.values["NAV STANDBY FREQUENCY:1"] = 109.0;
  });
  if (box.caught[10000]) {
    box.caught[10000]();
    delete box.caught[10000];
    await settle();
  }
  delete box.caught[50000];
  assert.equal(t.values["NAV STANDBY FREQUENCY:1"], 112.3);
  box.route = Object.assign({}, NAV_ROUTE, {
    simFlight: 1,
    id: "n1",
    savedAt: NAV_ROUTE.savedAt + 60000,
    points: NAV_ROUTE.points.map((p, i) =>
      i > 0 && i < 4 ? Object.assign({}, p, { levelFt: 5500 }) : p,
    ),
  });
  await poll(t.s);
  assert.equal(t.values["AUTOPILOT ALTITUDE LOCK VAR:1"], 5500);
  t.s.sendNewest();
  await settle();
  await lateWith(box, t, { "NAV STANDBY FREQUENCY:1": 109.0 });
  assert.equal(t.values["NAV STANDBY FREQUENCY:1"], 112.3);
});

test("cockpit set-up: a frequency the aircraft held instead at the read back, set again, is its own to the late read again, also after a tap", async () => {
  // COM2 not taken at first, as a GTN still boots, which shows a stored
  // 119.000 at the read back, then takes it as set again.
  const run = async (tap) => {
    const ignores = ["K:COM2_RADIO_SET_HZ"];
    const box = {
      route: Object.assign({}, NAV_ROUTE, { simFlight: 1 }),
      caught: {},
      timers: [15000, 1000],
    };
    const t = cockpitSender(box, { "COM ACTIVE FREQUENCY:2": 124.85 }, ignores);
    await poll(t.s);
    t.values["COM ACTIVE FREQUENCY:2"] = 119.0;
    box.caught[2000]();
    delete box.caught[2000];
    await settle();
    ignores.length = 0;
    box.caught[10000]();
    delete box.caught[10000];
    await settle();
    assert.equal(t.values["COM ACTIVE FREQUENCY:2"], 123.13);
    box.caught[10000]();
    delete box.caught[10000];
    await settle();
    assert.deepEqual(plain(t.s.setup.ownBack.get("com2")), [119.0]);
    const late = box.caught[40000];
    delete box.caught[40000];
    assert.equal(typeof late, "function", "the late read again");
    if (tap) {
      box.timers = [15000, 1000, 2000];
      t.s.sendNewest();
      await settle();
      await lateWith(box, t, { "COM ACTIVE FREQUENCY:2": 119.0 });
    } else {
      t.values["COM ACTIVE FREQUENCY:2"] = 119.0;
      late();
      await settle();
    }
    assert.equal(t.values["COM ACTIVE FREQUENCY:2"], 123.13);
  };
  await run(false);
  await run(true);
});

test("cockpit set-up: a flight the sim restarted between taps knows its own anew, not the flight before's", async () => {
  const { box, t } = await bootingSetup();
  t.s.sendNewest();
  await settle();
  if (box.caught[10000]) {
    box.caught[10000]();
    delete box.caught[10000];
    await settle();
  }
  delete box.caught[50000];
  // Restarted: the aircraft's own COM2 now 118.000.
  t.values["COM ACTIVE FREQUENCY:2"] = 118.0;
  box.route = Object.assign({}, NAV_ROUTE, { simFlight: 2 });
  await poll(t.s);
  await poll(t.s);
  await settle();
  if (box.caught[10000]) {
    box.caught[10000]();
    delete box.caught[10000];
    await settle();
  }
  delete box.caught[50000];
  assert.equal(t.s.flights, 2);
  assert.equal(t.s.setup.ownHeld.get("com2"), 118.0);
  t.s.sendNewest();
  await settle();
  // Flight 1's own put back: not the aircraft's own in flight 2, left.
  await putBackLate(box, t, 124.85);
  assert.equal(t.values["COM ACTIVE FREQUENCY:2"], 124.85);
});

test("Sender: a second tap refused while the first waits for the avionics' power says why once", async () => {
  const box = { route: LEVEL_ROUTE, caught: {}, timers: [15000, 1000, 2000] };
  const { s, keys, values, notes } = autopilotSender(box);
  await poll(s);
  await settle();
  assert.deepEqual(keys, [3500]);
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
  await poll(s);
  s.sendNewest();
  await settle();
  assert.ok(s.setup.waiting && s.setup.waiting.renew);
  values["GROUND VELOCITY"] = 8;
  s.sendNewest();
  await settle();
  await poll(s);
  await poll(s);
  assert.deepEqual(
    notes.filter((n) => /not set up anew/.test(n)),
    ["Cockpit not set up anew: taxiing"],
  );
  // The first tap's is given up: nothing waits to start over.
  assert.equal(s.setup.waiting, null);
  assert.equal(s.setupStatus.get(), AP_SET);
});

test("Sender: a page fault after a send is logged, and the next send still goes", async () => {
  const box = { route: ROUTE };
  const { s, logged } = routeSender(box);
  await poll(s);
  assert.equal(box.sent.length, 1);
  const refresh = s.refreshPage.bind(s);
  let armed = true;
  s.refreshPage = () => {
    if (armed && s.pending === null) {
      armed = false;
      throw new Error("a subscriber of the page's threw");
    }
    refresh();
  };
  let unhandled = 0;
  const on = () => unhandled++;
  process.on("unhandledRejection", on);
  try {
    s.sendNewest();
    await settle();
    assert.equal(box.sent.length, 2);
    s.sendNewest();
    await settle();
  } finally {
    process.off("unhandledRejection", on);
  }
  assert.equal(box.sent.length, 3);
  assert.equal(unhandled, 0);
  assert.ok(
    logged.error.some((l) =>
      /the page not updated after its send: a subscriber/.test(l),
    ),
    logged.error.join("\n"),
  );
});

test("Sender: a page fault after the cockpit set-up is logged, not left unhandled", async () => {
  const { s, logged } = routeSender({ route: ROUTE });
  await poll(s);
  s.refreshPage = () => {
    throw new Error("a subscriber of the page's threw");
  };
  await s.saySetup(Promise.resolve(null));
  assert.equal(s.setupsRunning, 0);
  assert.ok(
    logged.error.some((l) =>
      /the page not updated after the cockpit set-up/.test(l),
    ),
  );
});

for (const nothingBefore of [false, true]) {
  test(
    "Sender: a tap on Send in flight, on a route saved in flight, arms no set-up and notifies nothing" +
      (nothingBefore ? ", nothing set up before" : ""),
    async () => {
      const box = { route: LEVEL_ROUTE };
      const { s, keys, values, notes, logged } = autopilotSender(box);
      if (!nothingBefore) {
        await poll(s);
        await settle();
        assert.deepEqual(keys, [3500]);
      }
      values["SIM ON GROUND"] = 0;
      values["GROUND VELOCITY"] = 100;
      values["PLANE ALT ABOVE GROUND"] = 1000;
      values["PLANE LATITUDE"] = 50.1;
      await poll(s);
      values["PLANE LATITUDE"] = 50.2;
      await poll(s);
      assert.equal(s.seen.flew, true);
      box.route = Object.assign({}, LEVEL_ROUTE, {
        id: "r2",
        savedAt: Date.now() + 10,
      });
      await poll(s);
      const told = notes.length;
      const state = s.setup.state;
      s.sendNewest();
      await settle();
      await poll(s);
      assert.deepEqual(
        notes.slice(told).filter((n) => !/handed to the avionics/.test(n)),
        [],
      );
      assert.equal(s.setup.waiting, null);
      assert.equal(s.setup.tap, null);
      assert.equal(s.setup.state, state);
      assert.doesNotMatch(s.setupStatus.get(), /not set up/);
      assert.ok(
        logged.log.some((l) =>
          (nothingBefore
            ? /cockpit not set up with the tap: the aircraft has flown/
            : /set-up not started over with the tap: the aircraft has flown/
          ).test(l),
        ),
      );
    },
  );
}

test("Sender: a tap on Send away from the route's start arms no set-up, only the log says why", async () => {
  const box = { route: LEVEL_ROUTE };
  const { s, values, notes, logged } = autopilotSender(box);
  await poll(s);
  await settle();
  values["PLANE LATITUDE"] = 51;
  const told = notes.length;
  s.sendNewest();
  await settle();
  assert.deepEqual(notes.slice(told), ["EDAA-EDBB handed to the avionics"]);
  assert.equal(s.setup.waiting, null);
  assert.equal(s.setup.tap, null);
  assert.ok(
    logged.log.some((l) =>
      /not started over with the tap: not at the route's start/.test(l),
    ),
  );
});

test("Sender: Load while a tap's set-up waits for the avionics' power is no change of the pilot's", async () => {
  const box = { route: LEVEL_ROUTE, caught: {}, timers: [15000, 1000, 2000] };
  const { s, values } = autopilotSender(box);
  values["ENG COMBUSTION:1"] = 0;
  values["BRAKE PARKING POSITION"] = 0;
  values["PAYLOAD STATION WEIGHT:1"] = 0;
  await poll(s);
  await settle();
  values["BRAKE PARKING POSITION"] = 1;
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
  await poll(s);
  s.sendNewest();
  await settle();
  await poll(s);
  assert.ok(s.setup.waiting && s.setup.waiting.renew);
  // Not offered by what the set-up before said: it sets up anew.
  assert.equal(s.loadNeeded(), null);
  await s.loadNewest();
  await settle();
  assert.ok(s.loader.putIn);
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await poll(s);
  const fire = box.caught[5000];
  delete box.caught[5000];
  if (fire) {
    fire();
  }
  await poll(s);
  await settle();
  const lines = s.setupLines.get().join("\n");
  assert.match(lines, /Fuel and payload/);
  assert.doesNotMatch(lines, /you changed them since/);
  assert.equal(s.loadNeeded(), null);
});

test("Sender: a tap on Send before any set-up, after Load, keeps the fuel the pilot changed since", async () => {
  const box = { route: LEVEL_ROUTE, caught: {}, timers: [15000, 1000, 2000] };
  const { s, values } = autopilotSender(box);
  values["ENG COMBUSTION:1"] = 0;
  values["BRAKE PARKING POSITION"] = 1;
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
  await poll(s);
  await settle();
  assert.ok(s.setup.waiting);
  assert.equal(s.setup.over, false);
  await s.loadNewest();
  await settle();
  assert.ok(s.loader.putIn);
  // The pilot's own fuel, then a tap.
  values["FUEL TANK LEFT MAIN QUANTITY"] = 15;
  values["FUEL TOTAL QUANTITY"] = 25;
  s.sendNewest();
  await settle();
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await poll(s);
  const fire = box.caught[5000];
  delete box.caught[5000];
  if (fire) {
    fire();
  }
  await poll(s);
  await settle();
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 15);
  assert.match(
    s.setupLines.get().join("\n"),
    /Fuel and payload not loaded: you changed them since/,
  );
});

test("Sender: simFlight is of the answer: the same route stays shown as it comes and goes", async () => {
  const box = { route: Object.assign({}, ROUTE, { simFlight: 1 }) };
  const { s } = routeSender(box);
  await poll(s);
  const shown = s.details.get();
  box.route = Object.assign({}, ROUTE);
  await poll(s);
  assert.equal(s.details.get(), shown);
  box.route = Object.assign({}, ROUTE, { simFlight: 1 });
  await poll(s);
  assert.equal(s.details.get(), shown);
});

test("Sender: a new flight drops the flight before's wait and unreadable answer", async () => {
  const { s } = routeSender({ route: ROUTE });
  await poll(s);
  s.settleUntil = Date.now() + 60000;
  s.unreadable = true;
  s.startFlight();
  assert.equal(s.settleUntil, 0);
  assert.equal(s.unreadable, false);
});

test("Sender: Send does nothing while the route can't be sent, e.g. its answer unreadable", async () => {
  const box = { route: ROUTE };
  const { s } = routeSender(box);
  await poll(s);
  assert.equal(box.sent.length, 1);
  s.unreadable = true;
  s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 1);
  s.unreadable = false;
  s.canSend.set(false);
  s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 1);
  s.canSend.set(true);
  s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 2);
});

test("Sender: a tap away from the route's start with nothing set up before waits as at the start, and sets up there", async () => {
  const box = { route: LEVEL_ROUTE };
  const { s, keys, values, notes } = autopilotSender(box);
  // E.g. as MSFS still places the aircraft as the flight starts.
  values["SIM ON GROUND"] = 0;
  await poll(s);
  await settle();
  assert.deepEqual(keys, []);
  s.sendNewest();
  await settle();
  assert.ok(s.setup.waiting);
  assert.match(s.setupState.get(), /not at the route's start/);
  values["SIM ON GROUND"] = 1;
  await poll(s);
  await settle();
  await poll(s);
  await settle();
  assert.deepEqual(keys, [3500]);
  assert.deepEqual(
    notes.filter((n) => /not set up/.test(n)),
    [],
  );
});

test("Sender: a tap refused keeps a tap's set-up waiting that keeps no earlier one, which sets up once it can", async () => {
  const box = { route: LEVEL_ROUTE, caught: {}, timers: [15000, 1000, 2000] };
  const { s, keys, values } = autopilotSender(box);
  await poll(s);
  await settle();
  assert.deepEqual(keys, [3500]);
  // As after a set-up aborted once it had sent values: over, nothing
  // applied, so that a tap's set-up keeps none.
  s.setup.applied = null;
  s.setup.done = false;
  s.showSetup("", [], null);
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
  await poll(s);
  s.sendNewest();
  await settle();
  await poll(s);
  assert.ok(s.setup.waiting && s.setup.waiting.renew);
  assert.equal(s.setup.keepsEarlier(), false);
  values["GROUND VELOCITY"] = 8;
  s.sendNewest();
  await settle();
  await poll(s);
  assert.ok(s.setup.waiting, "given up");
  values["GROUND VELOCITY"] = 0;
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  for (let i = 0; i < 4; i++) {
    await poll(s);
    const fire = box.caught[5000];
    delete box.caught[5000];
    if (fire) {
      fire();
    }
    await settle();
  }
  assert.equal(s.setup.waiting, null);
  assert.deepEqual(keys, [3500, 3500]);
});

test("Sender: a tap in flight gives up a tap's set-up waiting for the avionics' power, and says so once", async () => {
  const box = { route: LEVEL_ROUTE, caught: {}, timers: [15000, 1000, 2000] };
  const { s, keys, values, notes } = autopilotSender(box);
  await poll(s);
  await settle();
  assert.deepEqual(keys, [3500]);
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
  await poll(s);
  s.sendNewest();
  await settle();
  assert.ok(s.setup.waiting && s.setup.waiting.renew);
  s.seen = { flew: true, at: null };
  s.sendNewest();
  await settle();
  await poll(s);
  await poll(s);
  assert.equal(s.setup.waiting, null);
  assert.deepEqual(
    notes.filter((n) => /not set up anew/.test(n)),
    ["Cockpit not set up anew: the aircraft has flown"],
  );
});

test("Sender: a load again that loaded the fuel only in part, as the tanks hold less, leaves the record of what they hold: a tap after it loads", async () => {
  const box = { route: NAV_ROUTE };
  const { s, values } = cockpitSender(box);
  summedTanks(values, 19.85);
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
  // More than the tanks hold: filled, not all of it.
  box.route = navSavedAgain(6, 50);
  await poll(s);
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 20);
  assert.equal(s.loader.loading, null);
  assert.deepEqual(recorded(s.setup), { gallons: 40, lbs: 352.7396192 });
  assert.equal(s.setup.loads.own, null);
  s.sendNewest();
  await settle();
  await poll(s);
  const fuel = fuelLines(s);
  assert.deepEqual(fuel, [
    "Fuel and payload only partly loaded: fuel 151.4 L (40.0 gal), all its tanks hold, not the 189.3 L (50.0 gal) planned; payload on 2 stations",
  ]);
});

test("Sender: fuel or payload the pilot changed while the engines run after a set-up that loaded none stays at a tap once they are off, also payload moved between stations", async () => {
  for (const by of ["fuel", "payload", "moved"]) {
    const box = { route: NAV_ROUTE };
    const { s, values } = cockpitSender(box, {
      "ENG COMBUSTION:1": 1,
      "PAYLOAD STATION WEIGHT:1": 100,
      "PAYLOAD STATION WEIGHT:2": 0,
    });
    summedTanks(values, 10);
    await poll(s);
    assert.ok(fuelLines(s)[0].endsWith("the engines run"), by);
    // The record, taken with the engines running.
    assert.deepEqual(recorded(s.setup), { gallons: 20, lbs: 100 }, by);
    if (by === "fuel") {
      values["FUEL TANK LEFT MAIN QUANTITY"] = 15;
    } else if (by === "payload") {
      values["PAYLOAD STATION WEIGHT:2"] = 50;
    } else {
      values["PAYLOAD STATION WEIGHT:1"] = 0;
      values["PAYLOAD STATION WEIGHT:2"] = 100;
    }
    await poll(s);
    values["ENG COMBUSTION:1"] = 0;
    await poll(s);
    s.sendNewest();
    await settle();
    await poll(s);
    assert.equal(
      values["FUEL TANK LEFT MAIN QUANTITY"],
      by === "fuel" ? 15 : 10,
      by,
    );
    assert.equal(
      values["PAYLOAD STATION WEIGHT:2"],
      { fuel: 0, payload: 50, moved: 100 }[by],
      by,
    );
    assert.deepEqual(
      fuelLines(s),
      [
        "Fuel and payload not loaded: you changed them since (" +
          {
            fuel: "fuel 94.6 L, was 75.7 L",
            payload: "payload 150 lb, was 100 lb",
            moved: "payload moved between stations",
          }[by] +
          ")",
      ],
      by,
    );
  }
});

test("Sender: fuel the engines burnt after a set-up that loaded isn't the pilot's: a tap once they are off loads again", async () => {
  const box = { route: NAV_ROUTE };
  const { s, values } = cockpitSender(box);
  summedTanks(values, 19.85);
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
  values["ENG COMBUSTION:1"] = 1;
  await poll(s);
  for (const left of [9.8, 9.6, 9.5]) {
    values["FUEL TANK LEFT MAIN QUANTITY"] = left;
    await poll(s);
  }
  values["ENG COMBUSTION:1"] = 0;
  // The last of it, seen only with them off: still the engines'.
  values["FUEL TANK LEFT MAIN QUANTITY"] = 9;
  await poll(s);
  assert.deepEqual(recorded(s.setup), { gallons: 19, lbs: 352.7396192 });
  assert.equal(s.setup.loads.own, null);
  s.sendNewest();
  await settle();
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
  assert.deepEqual(fuelLines(s), [
    "Fuel and payload, SkyDemon's: fuel 75.7 L (20.0 gal); payload on 2 stations",
  ]);
});

test("Sender: with the engines off, fuel gone as slowly as an APU burns it in sim time is burnt, faster or while paused the pilot's", async () => {
  for (const by of ["apu", "drained", "paused"]) {
    const box = { route: NAV_ROUTE };
    const { s, values } = cockpitSender(box, { "E:SIMULATION TIME": 100 });
    summedTanks(values, 19.85);
    await poll(s);
    assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10, by);
    let t = 100;
    let left = 10;
    if (by === "apu") {
      // 0.1 gal each 2 s, 3 gal a minute, for 5 minutes: below the
      // tolerance at each look, far more than it in all.
      for (let i = 0; i < 150; i++) {
        t += 2;
        left -= 0.05;
        values["E:SIMULATION TIME"] = t;
        values["FUEL TANK LEFT MAIN QUANTITY"] = left;
        values["FUEL TANK RIGHT MAIN QUANTITY"] = left;
        await poll(s);
      }
    } else {
      // 5 gal in 2 s, or 1 gal while the sim stands still.
      values["E:SIMULATION TIME"] = by === "paused" ? t : t + 2;
      values["FUEL TANK LEFT MAIN QUANTITY"] = by === "paused" ? 9.5 : 7.5;
      values["FUEL TANK RIGHT MAIN QUANTITY"] = by === "paused" ? 9.5 : 7.5;
      await poll(s);
    }
    s.sendNewest();
    await settle();
    await poll(s);
    const fuel = fuelLines(s);
    assert.equal(fuel.length, 1, by);
    if (by === "apu") {
      assert.equal(s.setup.loads.own, null, by);
      assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10, by);
      assert.match(fuel[0], /^Fuel and payload, SkyDemon's: /, by);
    } else {
      assert.notEqual(values["FUEL TANK LEFT MAIN QUANTITY"], 10, by);
      assert.match(
        fuel[0],
        /^Fuel and payload not loaded: you changed them since \(fuel /,
        by,
      );
    }
  }
});

test("Sender: after a route plugin's set-up and a tap that kept the pilot's, Load takes the record: a tap after it loads", async () => {
  const box = {
    route: Object.assign({}, NAV_ROUTE, {
      cockpitSetupDone: "Cockpit set: ALT 4500, HDG 093",
    }),
    g1000: true,
    avionics: "G3000",
  };
  const { s, values } = cockpitSender(box);
  await poll(s);
  box.g1000 = false;
  box.route = NAV_ROUTE;
  await poll(s);
  values["FUEL TANK LEFT MAIN QUANTITY"] = 15;
  values["FUEL TOTAL QUANTITY"] = 25;
  s.sendNewest();
  await settle();
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 15);
  assert.equal(s.setup.loads.own.now, null);
  await s.loadNewest();
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
  assert.equal(s.setup.loads.own, null);
  values["FUEL TANK LEFT MAIN QUANTITY"] = 12;
  s.sendNewest();
  await settle();
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
  assert.deepEqual(fuelLines(s), [
    "Fuel and payload, SkyDemon's: fuel 75.7 L (20.0 gal); payload on 2 stations",
  ]);
});

test("Sender: Load before the flight's first set-up takes the record: a change of the pilot's after it stays as the set-up runs", async () => {
  for (const changed of [false, true]) {
    const box = { route: NAV_ROUTE, caught: {}, timers: [15000, 1000, 2000] };
    const { s, values } = cockpitSender(box, {
      "ELECTRICAL AVIONICS BUS VOLTAGE": 0,
    });
    await poll(s);
    assert.equal(s.setup.over, false);
    assert.equal(s.setup.loads, null);
    await s.loadNewest();
    assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
    assert.notEqual(s.setup.loads, null);
    if (changed) {
      values["FUEL TANK LEFT MAIN QUANTITY"] = 15;
      values["FUEL TOTAL QUANTITY"] = 25;
    }
    await poll(s);
    values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
    await poll(s);
    stable(box);
    await poll(s);
    await settle();
    assert.equal(s.setup.over, true);
    const fuel = fuelLines(s);
    assert.equal(fuel.length, 1, fuel.join("\n"));
    if (changed) {
      assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 15);
      assert.match(
        fuel[0],
        /^Fuel and payload not loaded: you changed them since \(/,
      );
    } else {
      assert.match(fuel[0], /^Fuel and payload, SkyDemon's: /);
    }
  }
});

test("Sender: a route saved again while a set-up's load reads back waits for its end, then loads again", async () => {
  const box = { route: NAV_ROUTE, caught: {}, timers: [15000, 1000] };
  const { s, values } = cockpitSender(box);
  summedTanks(values, 19.85);
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
  assert.equal(typeof box.caught[2000], "function");
  box.route = navSavedAgain(7, 30);
  await poll(s);
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
  assert.equal(s.resyncFor, null);
  box.timers.push(2000);
  box.caught[2000]();
  await settle();
  await poll(s);
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 15);
  assert.equal(
    s.loadReport,
    "Fuel and payload loaded again at 01:00Z, changed in SkyDemon: fuel 113.6 L (30.0 gal); payload on 2 stations",
  );
});

test("Sender: with the engines off, a drain after a slow burn and minutes of looks is the pilot's: the time since the look before counts, not since the burn", async () => {
  const box = { route: NAV_ROUTE };
  const { s, values } = cockpitSender(box, { "E:SIMULATION TIME": 100 });
  summedTanks(values, 19.85);
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
  // A brief APU run: 0.1 gal.
  values["E:SIMULATION TIME"] = 101;
  values["FUEL TANK LEFT MAIN QUANTITY"] = 9.95;
  values["FUEL TANK RIGHT MAIN QUANTITY"] = 9.95;
  await poll(s);
  let t = 101;
  for (let i = 0; i < 5; i++) {
    t += 60;
    values["E:SIMULATION TIME"] = t;
    await poll(s);
  }
  // 5 gal drained.
  values["E:SIMULATION TIME"] = t + 3;
  values["FUEL TANK LEFT MAIN QUANTITY"] = 7.45;
  values["FUEL TANK RIGHT MAIN QUANTITY"] = 7.45;
  await poll(s);
  s.sendNewest();
  await settle();
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 7.45);
  assert.deepEqual(fuelLines(s), [
    "Fuel and payload not loaded: you changed them since (fuel 56.4 L, was 74.8 L)",
  ]);
});

test("Sender: a tap's set-up waits for a load before it starts over: should the aircraft taxi or the set-up be turned off meanwhile, what was set up stays, and a set again after it sets only what changed", async () => {
  for (const late of ["taxiing", "off"]) {
    const box = { route: NAV_ROUTE };
    const t = cockpitSender(box);
    await poll(t.s);
    const setup = t.s.setup;
    const state = setup.state;
    // Load reads back still.
    let loaded = () => {};
    t.s.loader.loading = new Promise((r) => {
      loaded = r;
    });
    t.s.sendNewest();
    await settle();
    assert.ok(setup.lookingAnew, late);
    if (late === "taxiing") {
      t.values["GROUND VELOCITY"] = 10;
    } else {
      setup.on = false;
    }
    t.s.loader.loading = null;
    loaded();
    await settle();
    const why = late === "taxiing" ? "taxiing" : "the set-up is off";
    assert.ok(
      t.logged.log.includes(
        "[SkyDemonConnect] cockpit set-up for Aa - Bb not started over: " +
          why +
          "; what was set up stays",
      ),
      late + "\n" + t.logged.log.join("\n"),
    );
    assert.equal(setup.over, true, late);
    assert.notEqual(setup.applied, null, late);
    assert.equal(setup.state, state, late);
    t.values["GROUND VELOCITY"] = 0;
    setup.on = true;
    await poll(t.s);
    // The pilot's COM1 standby, then the route saved again, its level
    // changed: only that is set again.
    t.values["COM STANDBY FREQUENCY:1"] = 122.5;
    const before = t.all.length;
    box.route = navSavedAgain(8, 20);
    box.route.points = box.route.points.map((p, i) =>
      i === 1 ? Object.assign({}, p, { levelFt: 5500 }) : p,
    );
    await poll(t.s);
    await poll(t.s);
    await settle();
    assert.deepEqual(
      plain(t.all.slice(before)),
      [["K:AP_ALT_VAR_SET_ENGLISH", 5500]],
      late,
    );
    assert.equal(t.values["COM STANDBY FREQUENCY:1"], 122.5, late);
  }
});

test("Sender: the flight's first set-up waits for a load: taxiing meanwhile, it stops, says so and sets up once stopped", async () => {
  const box = { route: null };
  const t = withoutAirport(cockpitSender(box));
  await poll(t.s);
  let loaded = () => {};
  t.s.loader.loading = new Promise((r) => {
    loaded = r;
  });
  box.route = NAV_ROUTE;
  await poll(t.s);
  assert.equal(t.s.setup.over, true);
  assert.equal(t.s.setup.applied, null);
  t.values["GROUND VELOCITY"] = 10;
  t.s.loader.loading = null;
  loaded();
  await settle();
  assert.ok(
    t.logged.log.includes(
      "[SkyDemonConnect] cockpit not set up: taxiing, as it looked for the departure; it set nothing, so it tries again",
    ),
    t.logged.log.join("\n"),
  );
  assert.equal(t.s.setup.over, false);
  assert.match(t.s.setup.state, /^Cockpit not set up: taxiing/);
  t.values["GROUND VELOCITY"] = 0;
  await poll(t.s);
  await settle();
  assert.notEqual(t.s.setup.applied, null);
  assert.deepEqual(comEvents(t.all), COM_EVENTS);
});

test("Sender: another count of payload stations, as the aircraft changed its layout, is the aircraft's: a tap after it loads", async () => {
  const box = { route: NAV_ROUTE };
  const { s, values } = cockpitSender(box, { "PAYLOAD STATION COUNT": 2 });
  await poll(s);
  assert.equal(s.setup.loads.stations.length, 2);
  values["PAYLOAD STATION COUNT"] = 3;
  values["PAYLOAD STATION WEIGHT:3"] = 0;
  await poll(s);
  assert.equal(s.setup.loads.stations.length, 3);
  assert.equal(s.setup.loads.own, null);
  s.sendNewest();
  await settle();
  await poll(s);
  const fuel = fuelLines(s);
  assert.equal(fuel.length, 1);
  assert.match(fuel[0], /^Fuel and payload, SkyDemon's: /);
});

test("Sender: a tap during the flight's first set-up's wait for a load takes over: it sets up once the load ended, also where the aircraft taxied meanwhile and stopped", async () => {
  for (const taxied of [false, true]) {
    const box = { route: null };
    const t = withoutAirport(cockpitSender(box));
    await poll(t.s);
    let loaded = () => {};
    t.s.loader.loading = new Promise((r) => {
      loaded = r;
    });
    box.route = NAV_ROUTE;
    await poll(t.s);
    assert.equal(t.s.setup.looking, true, "taxied " + taxied);
    t.s.sendNewest();
    await settle();
    if (taxied) {
      t.values["GROUND VELOCITY"] = 10;
    }
    t.s.setup.takeLoads();
    t.s.loader.loading = null;
    loaded();
    await settle();
    if (taxied) {
      t.values["GROUND VELOCITY"] = 0;
    }
    await poll(t.s);
    await poll(t.s);
    await settle();
    const log = t.logged.log.join("\n");
    assert.doesNotMatch(log, /not started over/, "taxied " + taxied);
    assert.notEqual(t.s.setup.applied, null, "taxied " + taxied);
    assert.deepEqual(comEvents(t.all), COM_EVENTS, "taxied " + taxied);
    assert.deepEqual(
      fuelLines(t.s),
      [
        "Fuel and payload, SkyDemon's: fuel 75.7 L (20.0 gal); payload on 2 stations",
      ],
      "taxied " + taxied + "\n" + log,
    );
  }
});

test("Sender: with the engines off, fuel drained in steps within the tolerance while the sim is paused adds up: the pilot's", async () => {
  const box = { route: NAV_ROUTE };
  const { s, values } = cockpitSender(box, { "E:SIMULATION TIME": 100 });
  summedTanks(values, 19.85);
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
  let left = 10;
  for (let i = 0; i < 10; i++) {
    left -= 0.095;
    values["FUEL TANK LEFT MAIN QUANTITY"] = left;
    values["FUEL TANK RIGHT MAIN QUANTITY"] = left;
    await poll(s);
  }
  s.sendNewest();
  await settle();
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], left);
  assert.match(
    fuelLines(s)[0],
    /^Fuel and payload not loaded: you changed them since \(fuel /,
  );
});

test("Sender: fuel taken out right before the engines start, seen first with them running, is the pilot's", async () => {
  const box = { route: NAV_ROUTE };
  const { s, values } = cockpitSender(box, { "E:SIMULATION TIME": 100 });
  summedTanks(values, 19.85);
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
  values["E:SIMULATION TIME"] = 103;
  values["FUEL TANK LEFT MAIN QUANTITY"] = 7.5;
  values["FUEL TANK RIGHT MAIN QUANTITY"] = 7.5;
  values["ENG COMBUSTION:1"] = 1;
  await poll(s);
  values["ENG COMBUSTION:1"] = 0;
  await poll(s);
  s.sendNewest();
  await settle();
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 7.5);
  assert.match(
    fuelLines(s)[0],
    /^Fuel and payload not loaded: you changed them since \(fuel /,
  );
});

test("Sender: a payload changed at a station both have, as the aircraft adds a station, is the pilot's", async () => {
  const box = { route: NAV_ROUTE };
  const { s, values } = cockpitSender(box, { "PAYLOAD STATION COUNT": 2 });
  await poll(s);
  const first = values["PAYLOAD STATION WEIGHT:1"];
  values["PAYLOAD STATION COUNT"] = 3;
  values["PAYLOAD STATION WEIGHT:3"] = 0;
  values["PAYLOAD STATION WEIGHT:1"] = first + 50;
  await poll(s);
  assert.equal(s.setup.loads.stations.length, 3);
  assert.notEqual(s.setup.loads.own, null);
  s.sendNewest();
  await settle();
  await poll(s);
  assert.equal(values["PAYLOAD STATION WEIGHT:1"], first + 50);
  assert.match(
    fuelLines(s)[0],
    /^Fuel and payload not loaded: you changed them since \(payload /,
  );
});

test("Sender: a payload change of the pilot's stays while the engines burn fuel after it: the reason names only the payload", async () => {
  const box = { route: NAV_ROUTE };
  const { s, values } = cockpitSender(box);
  summedTanks(values, 19.85);
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
  const first = values["PAYLOAD STATION WEIGHT:1"];
  values["PAYLOAD STATION WEIGHT:1"] = first + 20;
  await poll(s);
  values["ENG COMBUSTION:1"] = 1;
  await poll(s);
  values["FUEL TANK LEFT MAIN QUANTITY"] = 8.5;
  values["FUEL TANK RIGHT MAIN QUANTITY"] = 8.5;
  await poll(s);
  values["ENG COMBUSTION:1"] = 0;
  await poll(s);
  s.sendNewest();
  await settle();
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 8.5);
  const fuel = fuelLines(s);
  assert.equal(fuel.length, 1);
  assert.match(
    fuel[0],
    /^Fuel and payload not loaded: you changed them since \(payload [^,]+, was [^,]+\)$/,
  );
});

// ---- A flight without a route ----------------------------------------

// ROUTE saved before the flight, which the aircraft stands 39 NM from at
// lon 6.
const OLD_ROUTE = Object.assign({}, ROUTE, { savedAt: 1 });

/**
 * routeSender of box at lon 6, 39 NM from OLD_ROUTE's start, whose
 * weather's hand-overs and arrival presets are only noted, of which
 * route: { ...routeSender's, weather, arrivals }.
 */
function startedElsewhere(box) {
  const t = routeSender(box);
  t.values["PLANE LONGITUDE"] = 6;
  /** @type {(object | null)[]} */
  const weather = [];
  t.s.weather.tick = (set, route) => {
    weather.push(route);
    return null;
  };
  /** @type {string[]} */
  const arrivals = [];
  t.s.setup.arrive = (route) => {
    arrivals.push(route.id);
    return Promise.resolve(null);
  };
  return Object.assign(t, { weather, arrivals });
}

test("Sender: at the flight's start on the ground, the newest route saved before it and starting elsewhere is no route for it: Send stays, the pilot log, the loads and the weather go without it", async () => {
  // Only the flight's start: no tick that runs on by itself.
  const box = { route: OLD_ROUTE, timers: [15000] };
  const { s, values, weather, arrivals, logged } = startedElsewhere(box);
  Object.assign(values, {
    "FUEL TOTAL QUANTITY": 40,
    "TOTAL WEIGHT": 2200,
    "MAX GROSS WEIGHT": 2550,
  });
  await poll(s);
  await poll(s);
  assert.equal(s.status.get(), noRoute(39));
  assert.notEqual(s.noRoute.get(), "");
  assert.equal(s.counts(s.route), false);
  assert.ok(
    logged.log.includes(
      "[SkyDemonConnect] Aa - Bb: no route for this flight, it starts 39 NM away",
    ),
  );
  // Send is offered, to send it all the same; Load isn't.
  assert.equal(s.page.get().send, true);
  assert.deepEqual(box.sent, []);
  assert.equal(s.canLoad.get(), false);
  assert.equal(s.page.get().load, null);
  // Shown, but the pilot log doesn't follow the flight along it: the
  // block times alone, as without a route.
  assert.equal(s.details.get().route.id, "r");
  s.tick();
  assert.equal(s.live.get().routeId, null);
  assert.equal(s.times.get().engineStart !== undefined, true);
  // The aircraft's own fuel and mass for the fuel and payload.
  assert.deepEqual(plain(s.aircraft.get()), {
    gallons: 40,
    mass: { kg: 998, maxKg: 1157 },
  });
  // The weather of the airports nearby alone, no arrival presets.
  assert.deepEqual(weather, [null, null]);
  assert.deepEqual(arrivals, []);

  // Saved again in SkyDemon during the flight: a route for it, as today.
  box.route = Object.assign({}, OLD_ROUTE, { savedAt: 2000000 });
  await poll(s);
  assert.equal(s.noRoute.get(), "");
  assert.equal(s.status.get(), OFFERED);
  assert.equal(weather[weather.length - 1].id, "r");
  assert.deepEqual(arrivals, ["r"]);
  s.tick();
  assert.equal(s.aircraft.get(), null);
  assert.equal(s.live.get().routeId, "r");
});

test("Sender: the newest route saved before the flight counts where it starts at the aircraft, or once sent with a tap, or the aircraft got there", async () => {
  // At its start: sent, as today.
  const here = { route: OLD_ROUTE, timers: [15000] };
  const h = routeSender(here);
  await poll(h.s);
  assert.equal(here.sent.length, 1);
  assert.equal(h.s.noRoute.get(), "");

  // Sent with a tap: a route for the flight from then on.
  const tapped = { route: OLD_ROUTE };
  const t = startedElsewhere(tapped);
  await poll(t.s);
  assert.notEqual(t.s.noRoute.get(), "");
  t.s.sendNewest();
  await settle();
  assert.equal(tapped.sent.length, 1);
  assert.equal(t.s.status.get(), "Handed to the avionics at 01:00Z");
  assert.equal(t.s.noRoute.get(), "");
  await poll(t.s);
  assert.equal(t.s.counts(t.s.route), true);
  assert.deepEqual(t.arrivals, ["r"]);

  // Taxied to its start before flying: sent there, as today.
  const taxied = { route: OLD_ROUTE };
  const x = startedElsewhere(taxied);
  await poll(x.s);
  assert.notEqual(x.s.noRoute.get(), "");
  x.values["PLANE LONGITUDE"] = 7;
  await poll(x.s);
  assert.equal(taxied.sent.length, 1);
  assert.equal(x.s.noRoute.get(), "");

  // In the air at the flight's start: a route for it, as today.
  const air = { route: OLD_ROUTE };
  const a = startedElsewhere(air);
  a.values["SIM ON GROUND"] = 0;
  await poll(a.s);
  assert.equal(a.s.status.get(), away(39));
  assert.equal(a.s.noRoute.get(), "");
});

test("Sender: only the flight's first route may be no route for it, and a new flight decides anew", async () => {
  const box = { route: ROUTE };
  const { s, values } = startedElsewhere(box);
  await poll(s);
  assert.equal(s.noRoute.get(), "");
  box.route = Object.assign({}, OLD_ROUTE, { id: "other" });
  await poll(s);
  assert.equal(s.noRoute.get(), "");
  assert.equal(s.status.get(), away(39));
  // A new flight: its first route.
  box.state = 1;
  await poll(s);
  box.state = 3;
  values["PLANE LONGITUDE"] = 6;
  await poll(s);
  assert.notEqual(s.noRoute.get(), "");
});

test("Sender: with a route plugin, the newest route starting elsewhere is no route for the flight, said, and the plugin sets up", async () => {
  const box = { route: OLD_ROUTE, g1000: true };
  const { s, values } = startedElsewhere(box);
  const all = cockpitKeys(values).all;
  await poll(s);
  await poll(s);
  assert.equal(s.status.get(), noRoute(39));
  assert.notEqual(s.noRoute.get(), "");
  assert.equal(s.setup.waiting, null);
  assert.deepEqual(all, []);
  // At its start, which the plugin loads it at: a route for the flight.
  values["PLANE LONGITUDE"] = 7;
  await poll(s);
  assert.equal(s.noRoute.get(), "");
  assert.equal(
    s.status.get(),
    "The G1000 loads SkyDemon's routes in this aircraft",
  );
});

// NAV_ROUTE saved before the flight, starting 60 NM north of the
// aircraft at EDAA.
const FAR_OLD_ROUTE = Object.assign({}, NAV_ROUTE, {
  id: "far",
  savedAt: 1,
  points: NAV_ROUTE.points.map((p) => Object.assign({}, p, { lat: p.lat + 1 })),
});

// What the set-up of EDAA alone sets, by its key events.
const EDAA_ALONE = [
  ["K:BAROMETRIC", 0],
  ["K:COM2_RADIO_SET_HZ", 123130000],
  ["K:COM2_STBY_RADIO_SET_HZ", 121500000],
  ["K:COM_RADIO_SET_HZ", 121855000],
  ["K:COM_STBY_RADIO_SET_HZ", 121900000],
  ["K:COM1_RECEIVE_SELECT", 1],
  ["K:COM2_RECEIVE_SELECT", 1],
  // After BAROMETRIC, see qnhSet: 1018 hPa in sixteenths.
  ["K:KOHLSMAN_SET", 16288],
];

// What the set-up of the airport alone says of the rest.
const NOTHING_ELSE =
  "Autopilot altitude, heading bug, courses, NAV and ADF not set, fuel and payload not loaded: no route";

test("Sender: without a route for the flight, the cockpit set-up sets up the airport where the aircraft stands: QNH and the COM radios, nothing of a route's, once", async () => {
  const box = { route: FAR_OLD_ROUTE };
  const { s, all, values, logged } = cockpitSender(box);
  await poll(s);
  assert.notEqual(s.noRoute.get(), "");
  assert.deepEqual(box.sent, []);
  assert.deepEqual(plain(all), EDAA_ALONE);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], undefined);
  assert.equal(
    s.setupStatus.get(),
    "Cockpit set 01:00Z: QNH 1018, COM DEL/ATIS",
  );
  assert.deepEqual(plain(s.setupLines.get()), [
    "For EDAA, without a route: your newest route starts 60 NM away",
    "Altimeter set to QNH 1018 hPa: the sim's sea-level pressure",
    "COM2 ATIS 123.130: EDAA's, of the sim's airport data",
    "COM2 standby guard 121.500",
    "COM1 Delivery 121.855: EDAA's, of the sim's airport data",
    "COM1 standby Ground 121.900: EDAA's, of the sim's airport data",
    "COM1 receive on",
    "COM2 receive on",
    NOTHING_ELSE,
  ]);
  assert.ok(
    logged.log.includes(
      "[SkyDemonConnect] cockpit set-up for EDAA, without a route: your newest route starts 60 NM away",
    ),
  );
  // What it did, for the log.
  assert.match(
    decodeURIComponent(s.routeUrl()),
    /&setup=Cockpit set: QNH 1018, COM DEL\/ATIS\nFor EDAA, without a route: /,
  );
  // No Load offered, nor a reason for it; the Plan card stays first.
  assert.equal(s.page.get().load, null);
  assert.equal(s.page.get().phase, "before");
  // Once a flight.
  await poll(s);
  await poll(s);
  assert.equal(all.length, EDAA_ALONE.length);
  assert.equal(
    s.setupStatus.get(),
    "Cockpit set 01:00Z: QNH 1018, COM DEL/ATIS",
  );
});

test("Sender: without any route saved, the cockpit set-up sets up the airport where the aircraft stands, but not for an answer without one later", async () => {
  const box = { route: null };
  const { s, all } = cockpitSender(box);
  await poll(s);
  assert.deepEqual(plain(all), EDAA_ALONE);
  assert.equal(
    s.setupLines.get()[0],
    "For EDAA, without a route: no SkyDemon route on this PC",
  );

  // A route came first, waiting for the end of a taxi: an answer
  // without it later is none of the flight's.
  const later = { route: NAV_ROUTE };
  const t = cockpitSender(later, { "GROUND VELOCITY": 10 });
  await poll(t.s);
  assert.equal(t.s.setup.waiting.route.id, "r");
  later.route = null;
  await poll(t.s);
  await poll(t.s);
  assert.equal(t.s.setup.waiting, null);
  assert.equal(t.s.setup.airportAt, -1);
  assert.deepEqual(t.all, []);
});

test("Sender: the set-up without a route waits as a route's, for the switch, the end of a taxi and the avionics' power", async () => {
  const box = { route: FAR_OLD_ROUTE };
  const t = cockpitSender(box, { "GROUND VELOCITY": 10 });
  await poll(t.s);
  assert.deepEqual(t.all, []);
  assert.equal(
    t.s.setupState.get(),
    "Cockpit not set up: taxiing\nFor EDAA, without a route: your newest route starts 60 NM away",
  );
  t.values["GROUND VELOCITY"] = 0;
  await poll(t.s);
  assert.deepEqual(plain(t.all), EDAA_ALONE);

  // Flown before it set up: never.
  const flown = { route: FAR_OLD_ROUTE };
  const f = cockpitSender(flown, { "GROUND VELOCITY": 10 });
  await poll(f.s);
  Object.assign(f.values, { "SIM ON GROUND": 0, "GROUND VELOCITY": 90 });
  await poll(f.s);
  f.values["PLANE LONGITUDE"] = 7.1;
  await poll(f.s);
  Object.assign(f.values, { "SIM ON GROUND": 1, "GROUND VELOCITY": 0 });
  f.values["PLANE LONGITUDE"] = 7;
  await poll(f.s);
  assert.deepEqual(f.all, []);
});

test("Sender: the set-up without a route puts the FIS on COM1's standby, as for a VFR route, else the next of those rules", async () => {
  const tower = (more) =>
    [
      Object.assign(simFac("A", "EDAA", 50, 7), {
        frequencies: [{ type: 6, freqMHz: 118.5, name: "TOWER" }].concat(more),
      }),
    ].concat(NAV_FACILITIES.slice(1));
  const app = { type: 8, freqMHz: 120.4, name: "APPROACH" };
  const fis = { type: 11, freqMHz: 123.65, name: "LANGEN INFORMATION" };

  const withFis = { route: FAR_OLD_ROUTE, facilities: tower([app, fis]) };
  const a = cockpitSender(withFis);
  await poll(a.s);
  assert.deepEqual(plain(a.all.filter(([e]) => /^K:COM_/.test(e))), [
    ["K:COM_RADIO_SET_HZ", 118500000],
    ["K:COM_STBY_RADIO_SET_HZ", 123650000],
  ]);
  assert.ok(
    a.s.setupLines
      .get()
      .includes(
        "COM1 standby FIS 123.650: EDAA's LANGEN INFORMATION, of the sim's airport data",
      ),
  );
  assert.ok(a.s.setupLines.get().includes("COM2 guard 121.500"));

  const without = { route: FAR_OLD_ROUTE, facilities: tower([app]) };
  const b = cockpitSender(without);
  await poll(b.s);
  assert.ok(
    b.s.setupLines
      .get()
      .includes(
        "COM1 standby Approach 120.400: EDAA's, of the sim's airport data",
      ),
  );
});

test("Sender: the set-up without a route puts openAIP's FIS on COM1's standby where the airport's own data has none", async () => {
  const asked = [];
  const box = {
    route: FAR_OLD_ROUTE,
    facilities: [
      Object.assign(simFac("A", "EDAA", 50, 7), {
        frequencies: [
          { type: 6, freqMHz: 118.5, name: "TOWER" },
          { type: 8, freqMHz: 120.4, name: "APPROACH" },
        ],
      }),
    ].concat(NAV_FACILITIES.slice(1)),
    fetch: (url) => {
      const fis = String(url).startsWith("http://127.0.0.1:49080/fis?");
      if (fis) {
        asked.push(String(url));
      }
      const body = fis
        ? { mhz: 126.95, name: "MUENCHEN INFORMATION" }
        : box.route;
      return Promise.resolve({
        ok: true,
        status: 200,
        headers: { get: () => null },
        text: () => Promise.resolve(JSON.stringify(body)),
      });
    },
  };
  const a = cockpitSender(box);
  await poll(a.s);
  await settle();
  assert.deepEqual(plain(a.all.filter(([e]) => /^K:COM_/.test(e))), [
    ["K:COM_RADIO_SET_HZ", 118500000],
    ["K:COM_STBY_RADIO_SET_HZ", 126950000],
  ]);
  assert.ok(
    a.s.setupLines
      .get()
      .includes(
        "COM1 standby FIS 126.950: MUENCHEN INFORMATION, of openAIP (www.openaip.net), CC BY-NC 4.0",
      ),
  );
  assert.equal(asked.length, 1);
  assert.match(asked[0], /\/fis\?lat=50\.00000&lon=7\.00000&icao=EDAA&nonce=/);
});

test("Sender: the set-up without a route says why where no airport is where the aircraft stands", async () => {
  const box = { route: FAR_OLD_ROUTE };
  const t = cockpitSender(box, { "PLANE LATITUDE": 52 });
  await poll(t.s);
  await poll(t.s);
  assert.deepEqual(t.all, []);
  assert.equal(
    t.s.setupState.get(),
    "Cockpit not set up: no airport where the aircraft stands\nWithout a route: none within 5 NM of the aircraft",
  );
  assert.equal(
    saying(t.logged.log, "no airport where the aircraft stands").length,
    1,
  );
});

test("Sender: a route saved at the stand after the set-up without a route sets up as at its start, what the pilot changed since staying", async () => {
  const box = { route: FAR_OLD_ROUTE };
  const t = cockpitSender(box);
  await poll(t.s);
  assert.deepEqual(plain(t.all), EDAA_ALONE);
  t.all.length = 0;
  // The pilot's own frequency since.
  t.values["COM ACTIVE FREQUENCY:1"] = 122.5;
  box.route = NAV_ROUTE;
  await poll(t.s);
  assert.equal(box.sent.length, 1);
  assert.equal(t.s.noRoute.get(), "");
  assert.deepEqual(plain(t.all), [
    ["K:AP_ALT_VAR_SET_ENGLISH", 4500],
    ["K:HEADING_BUG_SET", 93],
    ["K:VOR1_SET", 93],
    ["K:VOR2_SET", 93],
    ["K:BAROMETRIC", 0],
    ["K:COM2_RADIO_SET_HZ", 123130000],
    ["K:COM2_STBY_RADIO_SET_HZ", 121500000],
    // COM1 the pilot's; both radios receive already.
    ["K:COM_STBY_RADIO_SET_HZ", 121900000],
    ["K:NAV1_RADIO_SET_HZ", 115000000],
    ["K:NAV1_STBY_SET_HZ", 112300000],
    ["K:NAV2_RADIO_SET_HZ", 112300000],
    ["K:ADF_STBY_SET", 0x340500],
    ["K:KOHLSMAN_SET", 16288],
  ]);
  assert.equal(t.values["COM ACTIVE FREQUENCY:1"], 122.5);
  assert.equal(t.values["FUEL TANK LEFT MAIN QUANTITY"], 10);
  assert.ok(
    t.s.setupLines
      .get()
      .includes(
        "COM1 122.500 stays, not set to 121.855: you changed it after the set-up",
      ),
  );
  assert.match(t.s.setupStatus.get(), /^Cockpit set 01:00Z: ALT 4500, /);
  assert.equal(t.s.setup.routeRan(), true);
});

test("Sender: Send with no route for the flight sends it, and sets up the airport where the aircraft stands anew", async () => {
  const box = { route: FAR_OLD_ROUTE };
  const t = cockpitSender(box);
  await poll(t.s);
  t.all.length = 0;
  // The aircraft's own frequency since, e.g. a GTN's.
  t.values["COM ACTIVE FREQUENCY:2"] = 124.0;
  t.s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 1);
  assert.equal(t.s.noRoute.get(), "");
  // All anew, but the receive, which is on already.
  assert.deepEqual(
    plain(t.all),
    EDAA_ALONE.filter(([e]) => !/RECEIVE/.test(e)),
  );
  assert.equal(t.values["COM ACTIVE FREQUENCY:2"], 123.13);
  assert.equal(
    t.s.setupLines.get()[0],
    "For EDAA, without a route: set up anew with a tap on Send",
  );
  // The route's own set-up, away from its start: none.
  await poll(t.s);
  assert.equal(t.all.length, EDAA_ALONE.length - 2);
  assert.equal(
    t.s.setupStatus.get(),
    "Cockpit set 01:00Z: QNH 1018, COM DEL/ATIS",
  );
});

test("Sender: a turnaround at the start of the route that was none for the flight sets it up, as any", async () => {
  const box = { route: Object.assign({}, LEVEL_ROUTE, { savedAt: 1 }) };
  const t = autopilotSender(box);
  t.values["PLANE LONGITUDE"] = 8;
  await poll(t.s);
  assert.notEqual(t.s.noRoute.get(), "");
  assert.deepEqual(t.keys, []);
  // Flown to EDAA, landed, on blocks with the engine stopped.
  t.look = () => {
    t.values["E:ZULU TIME"] += 1;
    t.s.tracker.tick(null);
  };
  t.look();
  Object.assign(t.values, {
    "SIM ON GROUND": 0,
    "GROUND VELOCITY": 90,
    "PLANE ALT ABOVE GROUND": 1000,
  });
  for (const lon of [7.8, 7.5, 7.2]) {
    t.values["PLANE LONGITUDE"] = lon;
    t.look();
    await poll(t.s);
  }
  Object.assign(t.values, {
    "SIM ON GROUND": 1,
    "GROUND VELOCITY": 40,
    "PLANE ALT ABOVE GROUND": 0,
    "PLANE LONGITUDE": 7,
  });
  t.look();
  await poll(t.s);
  assert.deepEqual(box.sent, []);
  await efbTurnAround(t);
  assert.equal(box.sent.length, 1);
  assert.deepEqual(t.keys, [3500]);
  assert.equal(t.s.noRoute.get(), "");
});

// EDBB with a Tower and an ATIS, for the set-up without a route there.
const EDBB_TOWER = Object.assign(simFac("A", "EDBB", 50, 8), {
  frequencies: [
    { type: 1, freqMHz: 126.405, name: "ATIS" },
    { type: 6, freqMHz: 119.9, name: "TOWER" },
  ],
});

// What the set-up of EDBB alone sets of the COM radios' actives.
const EDBB_ACTIVES = [
  ["K:COM2_RADIO_SET_HZ", 126405000],
  ["K:COM_RADIO_SET_HZ", 119900000],
];

/** The COM radios' actives of all, see EDBB_ACTIVES. */
function comActives(all) {
  return plain(
    all.filter(
      ([e]) => e === "K:COM2_RADIO_SET_HZ" || e === "K:COM_RADIO_SET_HZ",
    ),
  );
}

test("Sender: in a turnaround where the newest route doesn't start, the airport where the aircraft stands sets up without a route, once", async () => {
  const box = {
    route: LEVEL_ROUTE,
    facilities: [NAV_FACILITIES[0], EDBB_TOWER],
  };
  const t = autopilotSender(box);
  Object.assign(t.values, {
    "COM AVAILABLE:1": 1,
    "COM AVAILABLE:2": 1,
    "KOHLSMAN SETTING MB:1": 1013.25,
    "SEA LEVEL PRESSURE": 1018.2,
  });
  await poll(t.s);
  assert.deepEqual(t.keys, [3500]);
  await efbLandedAtEnd(t);
  t.all.length = 0;
  await efbTurnAround(t);
  // LEVEL_ROUTE starts at EDAA: no route for the next flight.
  assert.equal(t.s.counts(t.s.route), false);
  assert.deepEqual(t.keys, [3500]);
  assert.deepEqual(comActives(t.all), EDBB_ACTIVES);
  assert.equal(
    t.s.setupLines.get()[0],
    "For EDBB, without a route: after the landing at EDBB, on blocks with the engine stopped",
  );
  assert.equal(t.s.status.get(), noRoute(39));
  // The route flown, its pilot log and fuel and payload, still shown
  // until the next takeoff.
  assert.equal(t.s.noRoute.get(), "");
  assert.equal(t.s.shows(t.s.route), true);
  // Once a turnaround.
  await poll(t.s);
  await poll(t.s);
  assert.deepEqual(comActives(t.all), EDBB_ACTIVES);
  // Taken off again: a flight without a route, named by EDBB.
  await efbFlyAlong(t, [8.2, 8.5]);
  assert.equal(t.s.shows(t.s.route), false);
  assert.equal(t.s.noRoute.get(), "EDBB (no route)");

  // The newest route starting at the stand: set up, as before, not the
  // airport alone.
  const here = { route: LEVEL_ROUTE, facilities: box.facilities };
  const u = autopilotSender(here);
  Object.assign(u.values, { "COM AVAILABLE:1": 1, "COM AVAILABLE:2": 1 });
  await poll(u.s);
  await efbLandedAtEnd(u);
  here.route = TURN_ROUTE;
  await efbTurnAround(u);
  assert.deepEqual(u.keys, [3500, 5500]);
  assert.equal(u.s.counts(u.s.route), true);
  assert.equal(u.s.setup.setupRoute.id, "r2");
});

test("Sender: moved on the ground within the flight, farther than any taxi, which route counts and the airport are decided anew, never in the air", async () => {
  const box = {
    route: FAR_OLD_ROUTE,
    facilities: NAV_FACILITIES.slice(0, 1).concat([EDBB_TOWER]),
  };
  const t = cockpitSender(box);
  await poll(t.s);
  assert.deepEqual(plain(t.all), EDAA_ALONE);
  assert.equal(t.s.noRoute.get(), "EDAA (no route)");
  // In the air, e.g. placed there: nothing.
  t.all.length = 0;
  Object.assign(t.values, { "SIM ON GROUND": 0, "PLANE LONGITUDE": 8 });
  await poll(t.s);
  assert.deepEqual(t.all, []);
  // At EDBB on the ground, by MSFS's airport selection: as at a start.
  t.values["SIM ON GROUND"] = 1;
  await poll(t.s);
  assert.ok(
    t.logged.log.some((l) =>
      l.includes("the aircraft moved on the ground, not flown"),
    ),
  );
  assert.deepEqual(comActives(t.all), EDBB_ACTIVES);
  assert.equal(
    t.s.setupLines.get()[0],
    "For EDBB, without a route: your newest route starts 71 NM away",
  );
  assert.equal(t.s.noRoute.get(), "EDBB (no route)");
  // Taxiing a little there: no move.
  t.values["PLANE LONGITUDE"] = 8.02;
  await poll(t.s);
  assert.deepEqual(comActives(t.all), EDBB_ACTIVES);

  // Then to the route's start: it counts, sent and set up there.
  t.all.length = 0;
  Object.assign(t.values, { "PLANE LATITUDE": 51, "PLANE LONGITUDE": 7 });
  await poll(t.s);
  assert.equal(box.sent.length, 1);
  assert.equal(t.s.noRoute.get(), "");
  assert.deepEqual(t.all[0], ["K:AP_ALT_VAR_SET_ENGLISH", 4500]);
});

test("Sender: a flight without a route is named by its airports in the pilot log: where it stood, and where it landed", async () => {
  // At EDBB, the newest route starting at EDAA, 39 NM away.
  const box = { route: OLD_ROUTE, timers: [15000] };
  const { s, values } = routeSender(box);
  values["PLANE LONGITUDE"] = 8;
  await poll(s);
  assert.equal(s.noRoute.get(), "EDBB (no route)");
  // Flown and landed at EDAA.
  const fly = async (lon, air) => {
    values["E:ZULU TIME"] += 1;
    Object.assign(
      values,
      air
        ? {
            "SIM ON GROUND": 0,
            "GROUND VELOCITY": 90,
            "PLANE ALT ABOVE GROUND": 1000,
          }
        : {
            "SIM ON GROUND": 1,
            "GROUND VELOCITY": 40,
            "PLANE ALT ABOVE GROUND": 0,
          },
      { "PLANE LONGITUDE": lon },
    );
    s.tick();
    await poll(s);
  };
  await fly(8, false);
  for (const lon of [7.8, 7.5, 7.2]) {
    await fly(lon, true);
  }
  await fly(7, false);
  assert.equal(s.noRoute.get(), "EDBB → EDAA (no route)");
  assert.equal(s.live.get().routeId, null);

  // Landed where no airport is.
  const none = { route: OLD_ROUTE, timers: [15000] };
  const n = routeSender(none);
  n.values["PLANE LONGITUDE"] = 8;
  await poll(n.s);
  n.values["E:ZULU TIME"] += 1;
  Object.assign(n.values, {
    "SIM ON GROUND": 0,
    "GROUND VELOCITY": 90,
    "PLANE ALT ABOVE GROUND": 1000,
  });
  for (const lon of [7.9, 7.7, 7.5]) {
    n.values["E:ZULU TIME"] += 1;
    n.values["PLANE LONGITUDE"] = lon;
    n.s.tick();
    await poll(n.s);
  }
  Object.assign(n.values, {
    "SIM ON GROUND": 1,
    "GROUND VELOCITY": 40,
    "PLANE ALT ABOVE GROUND": 0,
  });
  n.values["E:ZULU TIME"] += 1;
  n.s.tick();
  await poll(n.s);
  assert.equal(n.s.noRoute.get(), "EDBB → no airport (no route)");

  // Without any route: named so too; a route that counts: not.
  const empty = { route: null, timers: [15000] };
  const e = routeSender(empty);
  await poll(e.s);
  assert.equal(e.s.noRoute.get(), "EDAA (no route)");
  const counted = { route: ROUTE, timers: [15000] };
  const c = routeSender(counted);
  await poll(c.s);
  assert.equal(c.s.noRoute.get(), "");
});

test("view: a flight without a route: the pilot log named by its airports, without the route's, and the aircraft's own fuel and mass", () => {
  const { scope, sender, r } = viewed();
  // A number and its unit kept together.
  const N = "\u00a0";
  // Without any route: its name alone, not "No route yet".
  sender.noRoute.set("EDAA (no route)");
  assert.equal(r.route.instance.innerHTML, "");
  sender.noRoute.set("");
  assert.equal(r.route.instance.innerHTML, "No route yet");
  sender.details.set(routeDetails(scope, ROUTE));
  assert.match(r.routeLine.instance.innerHTML, /Aa - Bb/);
  sender.aircraft.set({ gallons: 40, mass: { kg: 1300, maxKg: 1200 } });
  sender.elsewhere = ROUTE.id;
  sender.noRoute.set("EDBB → EDAA (no route)");
  assert.equal(
    r.routeLine.instance.innerHTML,
    '<span class="sdc-name">EDBB → EDAA (no route)</span>',
  );
  assert.equal(r.route.instance.innerHTML, "");
  // Its line alone, nothing more below it.
  assert.equal(r.routeFold.instance.style.display, "");
  assert.equal(r.routeChevron.instance.style.display, "none");
  assert.equal(
    sdcFlat(r.fuelLine.instance.innerHTML),
    "The aircraft's own: fuel 40.0" +
      N +
      'gal · <span class="sdc-low">1,300 / 1,200' +
      N +
      "kg</span>",
  );
  // A route that counts: its own again.
  sender.elsewhere = null;
  sender.noRoute.set("");
  assert.match(r.routeLine.instance.innerHTML, /Aa - Bb/);
  assert.notEqual(r.route.instance.innerHTML, "");
});

test("Sender: a tap on Send while the set-up without a route waits sets the airport up once it can, not forgotten as the route counts", async () => {
  const box = { route: FAR_OLD_ROUTE };
  const t = cockpitSender(box, { "GROUND VELOCITY": 10 });
  await poll(t.s);
  assert.deepEqual(t.all, []);
  t.s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 1);
  assert.equal(t.s.counts(t.s.route), true);
  await poll(t.s);
  assert.equal(t.s.setup.waiting.route.id, "airport:EDAA");
  assert.doesNotMatch(t.s.setup.state, /forgot/);
  t.values["GROUND VELOCITY"] = 0;
  await poll(t.s);
  assert.deepEqual(plain(t.all), EDAA_ALONE);
  assert.equal(
    t.s.setupLines.get()[0],
    "For EDAA, without a route: set up anew with a tap on Send",
  );
});

test("Sender: an answer without a route sets up the airport only for none saved: it waits while SkyDemonConnect tells nothing yet, and never with SkyDemon routes off", async () => {
  // The first look at the routes not ended, or the newest unreadable:
  // nothing decided, until an answer tells.
  for (const reason of [
    "SkyDemon's routes are still being read",
    "the route saved last can't be read: see the log",
  ]) {
    const box = {};
    const t = cockpitSender(box);
    noRouteWith(box, { reason });
    await poll(t.s);
    await poll(t.s);
    assert.deepEqual(t.all, [], reason);
    assert.equal(t.s.noRoute.get(), "", reason);
    assert.equal(t.s.setup.airportAt, -1, reason);
    noRouteWith(box, { reason: "" });
    await poll(t.s);
    assert.deepEqual(plain(t.all), EDAA_ALONE, reason);
    assert.equal(
      t.s.setupLines.get()[0],
      "For EDAA, without a route: no SkyDemon route on this PC",
    );
  }

  // SkyDemon routes off: no set-up, whose switch can't be turned then;
  // the pilot log names the flight all the same.
  const off = {};
  const o = cockpitSender(off);
  noRouteWith(off, {
    reason: "SkyDemon routes are off: tick them in its tray's Settings",
  });
  await poll(o.s);
  await poll(o.s);
  assert.deepEqual(o.all, []);
  assert.equal(o.s.setup.airportAt, -1);
  assert.equal(o.s.noRoute.get(), "EDAA (no route)");
  assert.equal(
    o.s.status.get(),
    "SkyDemonConnect: SkyDemon routes are off: tick them in its tray's Settings",
  );
});

test("Sender: while SkyDemonConnect doesn't answer, a route that is no route for the flight isn't shown as its own", async () => {
  const box = { route: OLD_ROUTE, timers: [15000] };
  const { s, values } = routeSender(box);
  values["PLANE LONGITUDE"] = 8;
  await poll(s);
  assert.equal(s.noRoute.get(), "EDBB (no route)");
  box.offline = true;
  for (let i = 0; i < 3; i++) {
    await poll(s);
  }
  assert.notEqual(s.failing, null);
  assert.equal(s.details.get().route.id, "r");
  assert.equal(s.shows(s.details.get().route), false);
  assert.equal(s.noRoute.get(), "EDBB (no route)");
});

test("Sender: a move while SkyDemonConnect doesn't answer is taken once it answers, once, and sets up the route sent before at its start there", async () => {
  const box = { route: FAR_OLD_ROUTE };
  const t = cockpitSender(box);
  await poll(t.s);
  assert.deepEqual(plain(t.all), EDAA_ALONE);
  // Sent with a tap: it counts, but starts elsewhere.
  t.s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 1);
  t.all.length = 0;
  box.offline = true;
  // Put at the route's start, 60 NM north, as SkyDemonConnect doesn't
  // answer.
  Object.assign(t.values, { "PLANE LATITUDE": 51, "PLANE LONGITUDE": 7 });
  await poll(t.s);
  await poll(t.s);
  const moves = () =>
    t.logged.log.filter((l) => l.includes("moved on the ground")).length;
  assert.equal(moves(), 0);
  box.offline = false;
  await poll(t.s);
  // Once a route plugin would have asked again, see settleUntil.
  t.clock.now += 45000;
  await poll(t.s);
  assert.equal(moves(), 1);
  assert.deepEqual(t.all[0], ["K:AP_ALT_VAR_SET_ENGLISH", 4500]);
  assert.match(t.s.setupStatus.get(), /^Cockpit set 01:00Z: ALT 4500, /);
});

test("Sender: the set-up without a route looks for no airport once a route's set-up ran", async () => {
  const { s } = routeSender({ route: ROUTE });
  await poll(s);
  s.setup.over = false;
  s.setup.waiting = null;
  s.setup.airportAt = -1;
  assert.equal(s.setup.airportDue(false), true);
  s.setup.over = true;
  assert.equal(s.setup.airportDue(false), false);
  // A tap sets the airport up anew all the same.
  assert.equal(s.setup.airportDue(false, true), true);
});

test("Sender: a flight without a route is named by the airport of its landing within 5 NM of the touchdown, as at a big airport", async () => {
  // EDCC 3.5 NM north of where the aircraft lands, at 7.5° E.
  const box = {
    route: OLD_ROUTE,
    timers: [15000],
    facilities: AIRPORTS.concat([simFac("A", "EDCC", 50 + 3.5 / 60, 7.5)]),
  };
  const { s, values } = routeSender(box);
  values["PLANE LONGITUDE"] = 8;
  await poll(s);
  Object.assign(values, {
    "SIM ON GROUND": 0,
    "GROUND VELOCITY": 90,
    "PLANE ALT ABOVE GROUND": 1000,
  });
  for (const lon of [7.9, 7.7, 7.55]) {
    values["E:ZULU TIME"] += 1;
    values["PLANE LONGITUDE"] = lon;
    s.tick();
    await poll(s);
  }
  Object.assign(values, {
    "SIM ON GROUND": 1,
    "GROUND VELOCITY": 40,
    "PLANE ALT ABOVE GROUND": 0,
    "PLANE LONGITUDE": 7.5,
  });
  values["E:ZULU TIME"] += 1;
  s.tick();
  await poll(s);
  assert.equal(s.noRoute.get(), "EDBB → EDCC (no route)");
});

test("Sender: after a move on the ground, a route counts only where it starts where the aircraft stands now, also one saved during the flight", async () => {
  // Saved during the flight at EDAA, counting there; moved 39 NM.
  const box = { route: null };
  const t = startedElsewhere(box);
  t.values["PLANE LONGITUDE"] = 7;
  await poll(t.s);
  box.route = ROUTE;
  await poll(t.s);
  assert.equal(t.s.counts(t.s.route), true);
  t.values["PLANE LONGITUDE"] = 6;
  await poll(t.s);
  assert.equal(t.s.counts(t.s.route), false);
  assert.equal(t.s.status.get(), noRoute(39));

  // So too after an older route that was none came first.
  const two = {
    route: Object.assign({}, OLD_ROUTE, {
      id: "o",
      points: ROUTE.points.map((p) => Object.assign({}, p, { lon: p.lon + 2 })),
    }),
  };
  const u = startedElsewhere(two);
  u.values["PLANE LONGITUDE"] = 7;
  await poll(u.s);
  assert.equal(u.s.counts(u.s.route), false);
  two.route = ROUTE;
  await poll(u.s);
  assert.equal(u.s.counts(u.s.route), true);
  u.values["PLANE LONGITUDE"] = 6;
  await poll(u.s);
  assert.equal(u.s.counts(u.s.route), false);
  // Saved again after the move: it counts.
  two.route = Object.assign({}, ROUTE, { savedAt: ROUTE.savedAt + 1 });
  await poll(u.s);
  assert.equal(u.s.counts(u.s.route), true);
});

test("Sender: a move while SkyDemonConnect's answer tells nothing yet is decided with the first that tells", async () => {
  const box = { route: OLD_ROUTE };
  const t = startedElsewhere(box);
  t.values["PLANE LONGITUDE"] = 7;
  await poll(t.s);
  assert.equal(t.s.counts(t.s.route), true);
  noRouteWith(box, { reason: "SkyDemon's routes are still being read" });
  t.values["PLANE LONGITUDE"] = 6;
  await poll(t.s);
  assert.equal(t.s.movePending, true);
  delete box.fetch;
  await poll(t.s);
  assert.equal(t.s.movePending, false);
  assert.equal(t.s.counts(t.s.route), false);
  assert.equal(t.s.status.get(), noRoute(39));
  assert.equal(
    t.logged.log.filter((l) => l.includes("moved on the ground")).length,
    1,
  );
});

test("Sender: a route counted with a tap stays counted as another route comes and goes, until a move", async () => {
  const box = { route: OLD_ROUTE };
  const t = startedElsewhere(box);
  await poll(t.s);
  t.s.sendNewest();
  await settle();
  await poll(t.s);
  assert.equal(t.s.counts(t.s.route), true);
  box.route = Object.assign({}, ROUTE, { id: "b" });
  await poll(t.s);
  box.route = OLD_ROUTE;
  await poll(t.s);
  assert.equal(t.s.counts(t.s.route), true);
  assert.equal(t.s.noRoute.get(), "");
});

test("Sender: moved while the set-up without a route waits, the airport where the aircraft stands now sets up, not the one left", async () => {
  const box = {
    route: FAR_OLD_ROUTE,
    facilities: NAV_FACILITIES.slice(0, 1).concat([EDBB_TOWER]),
  };
  const t = cockpitSender(box, { "GROUND VELOCITY": 10 });
  await poll(t.s);
  assert.equal(t.s.setup.waiting.route.id, "airport:EDAA");
  t.values["PLANE LONGITUDE"] = 8;
  await poll(t.s);
  t.values["GROUND VELOCITY"] = 0;
  await poll(t.s);
  await poll(t.s);
  assert.deepEqual(comActives(t.all), EDBB_ACTIVES);
  assert.match(t.s.setupLines.get()[0], /^For EDBB, without a route: /);
});

test("Sender: set up without a route, then moved to the route's start: sent and set up there once", async () => {
  const box = { route: FAR_OLD_ROUTE };
  const t = cockpitSender(box);
  await poll(t.s);
  t.all.length = 0;
  Object.assign(t.values, { "PLANE LATITUDE": 51, "PLANE LONGITUDE": 7 });
  for (let i = 0; i < 4; i++) {
    await poll(t.s);
  }
  assert.equal(box.sent.length, 1);
  assert.deepEqual(
    t.all.filter(([e]) => e === "K:AP_ALT_VAR_SET_ENGLISH"),
    [["K:AP_ALT_VAR_SET_ENGLISH", 4500]],
  );
  assert.equal(t.s.movedSetUp, false);
});

test("Sender: SkyDemon routes turned off while the set-up without a route waits: it is forgotten, as a route's is", async () => {
  const box = { route: FAR_OLD_ROUTE };
  const t = cockpitSender(box, { "GROUND VELOCITY": 10 });
  await poll(t.s);
  assert.equal(t.s.setup.waiting.route.id, "airport:EDAA");
  noRouteWith(box, {
    reason: "SkyDemon routes are off: tick them in its tray's Settings",
  });
  await poll(t.s);
  await poll(t.s);
  t.values["GROUND VELOCITY"] = 0;
  await poll(t.s);
  await poll(t.s);
  assert.deepEqual(t.all, []);
  assert.equal(t.s.setup.waiting, null);
});

test("Sender: a tap on Send of no route for the flight sets the airport up now, and the route's own at its start, keeping the pilot's changes; in flight, not anew", async () => {
  // Saved before the flight, starting 6 NM north of EDAA.
  const near = Object.assign({}, NAV_ROUTE, {
    id: "near",
    savedAt: 1,
    points: NAV_ROUTE.points.map((p, i) =>
      i === 0 ? Object.assign({}, p, { lat: 50.1 }) : p,
    ),
  });
  const box = { route: near };
  const t = cockpitSender(box);
  await poll(t.s);
  assert.equal(t.s.counts(t.s.route), false);
  t.all.length = 0;
  t.s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 1);
  // The airport anew, but the receive, on already; not the route's.
  assert.deepEqual(
    plain(t.all),
    EDAA_ALONE.filter(([e]) => !/RECEIVE/.test(e)),
  );
  assert.equal(t.s.startSetUp, "near");
  t.all.length = 0;
  t.values["COM ACTIVE FREQUENCY:2"] = 124.0;
  // Taxied 3 NM north, within 5 NM of its start, no move: set up there.
  t.values["PLANE LATITUDE"] = 50.05;
  await poll(t.s);
  await poll(t.s);
  assert.deepEqual(t.all[0], ["K:AP_ALT_VAR_SET_ENGLISH", 4500]);
  assert.ok(
    t.s.setupLines
      .get()
      .includes(
        "COM2 124.000 stays, not set to 121.500: you changed it after the set-up",
      ),
  );
  assert.equal(t.s.startSetUp, null);

  // Tapped in flight: sent, the set-up not anew, as before.
  const air = { route: near };
  const a = cockpitSender(air);
  await poll(a.s);
  Object.assign(a.values, { "SIM ON GROUND": 0, "GROUND VELOCITY": 90 });
  await poll(a.s);
  a.values["PLANE LONGITUDE"] = 7.1;
  await poll(a.s);
  a.all.length = 0;
  a.s.sendNewest();
  await settle();
  assert.equal(air.sent.length, 1);
  assert.deepEqual(a.all, []);
  assert.ok(
    a.logged.log.some((l) =>
      /cockpit set-up not started over with the tap: the aircraft has flown/.test(
        l,
      ),
    ),
  );
});

test("startsElsewhere: a route saved before the flight, starting elsewhere, at the flight's start on the ground, not flown", () => {
  const values = {
    "SIM ON GROUND": 1,
    "PLANE LATITUDE": 50,
    "PLANE LONGITUDE": 6,
  };
  const { startsElsewhere } = app(values);
  const route = OLD_ROUTE;
  const seen = { flew: false, at: null };
  assert.equal(startsElsewhere(route, 1000000, false, seen), true);
  assert.equal(
    startsElsewhere(route, 1000000, false, { flew: true, at: null }),
    false,
  );
  assert.equal(
    startsElsewhere(
      Object.assign({}, route, { savedAt: 2000000 }),
      1000000,
      false,
      seen,
    ),
    false,
  );
  values["SIM ON GROUND"] = 0;
  assert.equal(startsElsewhere(route, 1000000, false, seen), false);
  values["SIM ON GROUND"] = 1;
  values["PLANE LONGITUDE"] = 7;
  assert.equal(startsElsewhere(route, 1000000, false, seen), false);
});

test("Sender: no route for the flight doesn't count once flown and landed at its start, before the turnaround", async () => {
  const box = { route: OLD_ROUTE };
  const { s, values } = routeSender(box);
  values["PLANE LONGITUDE"] = 6;
  await poll(s);
  assert.equal(s.counts(s.route), false);
  Object.assign(values, { "SIM ON GROUND": 0, "GROUND VELOCITY": 90 });
  await poll(s);
  values["PLANE LONGITUDE"] = 6.5;
  await poll(s);
  Object.assign(values, {
    "SIM ON GROUND": 1,
    "GROUND VELOCITY": 5,
    "PLANE LONGITUDE": 7,
  });
  await poll(s);
  await poll(s);
  assert.equal(s.counts(s.route), false);
  assert.deepEqual(box.sent, []);
});

test("Sender: without a route, the airport where the aircraft stands is looked for once, not with each answer", async () => {
  const box = { timers: [15000] };
  noRouteWith(box, {});
  const { s } = routeSender(box);
  await poll(s);
  const seq = s.nameSeq;
  await poll(s);
  await poll(s);
  assert.equal(s.nameSeq, seq);
});

test("CockpitSetup.airportDue: not while a set-up looks for its departure, nor in the air", async () => {
  const { s, values } = routeSender({ route: ROUTE });
  await poll(s);
  const setup = s.setup;
  setup.over = false;
  setup.waiting = null;
  setup.airportAt = -1;
  assert.equal(setup.airportDue(false), true);
  setup.looking = true;
  assert.equal(setup.airportDue(false), false);
  setup.looking = false;
  values["SIM ON GROUND"] = 0;
  assert.equal(setup.airportDue(false), false);
  values["SIM ON GROUND"] = 1;
  assert.equal(setup.airportDue("after the landing"), false);
});

test("Sender: after the set-up without a route, a route saved during the flight away from its start is still to set up at its start", async () => {
  const box = { route: FAR_OLD_ROUTE };
  const t = cockpitSender(box);
  await poll(t.s);
  assert.equal(t.s.setup.over, true);
  assert.equal(t.s.setup.routeRan(), false);
  box.route = Object.assign({}, FAR_OLD_ROUTE, {
    id: "far2",
    savedAt: 2000000,
  });
  await poll(t.s);
  await poll(t.s);
  assert.equal(t.s.counts(t.s.route), true);
  assert.match(
    String(t.s.page.get().load),
    /^The cockpit set-up loads them at the route's start \(60 NM away\)$/,
  );
});

test("Sender: the route flown, kept shown after a turnaround, goes as another route comes; a move of 6 NM from the stand is decided anew", async () => {
  const setUp = async () => {
    const box = {
      route: LEVEL_ROUTE,
      facilities: [NAV_FACILITIES[0], EDBB_TOWER],
    };
    const t = autopilotSender(box);
    Object.assign(t.values, { "COM AVAILABLE:1": 1, "COM AVAILABLE:2": 1 });
    await poll(t.s);
    await efbLandedAtEnd(t);
    await efbTurnAround(t);
    assert.notEqual(t.s.keptFlown, null);
    return { box, t };
  };
  const { box, t } = await setUp();
  box.route = Object.assign({}, TURN_ROUTE, { id: "x" });
  await poll(t.s);
  assert.equal(t.s.keptFlown, null);

  const m = await setUp();
  m.t.values["PLANE LATITUDE"] = 50.1;
  await poll(m.t.s);
  assert.equal(
    m.t.logged.log.filter((l) => l.includes("moved on the ground")).length,
    1,
  );
});
