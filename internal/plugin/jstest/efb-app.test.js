// Unit tests of the EFB app's functions: see load.js.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { load, simVar, plain, quietConsole } = require("./load.js");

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

/** The app's scope, with the SimVars given, and other globals. */
function app(values, globals) {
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
      "loadPlan",
      "loadedText",
      "Tracker",
      "cruiseAt",
      "rhumbLine",
      "gallonsOf",
      "fuelIn",
      "fuelText",
      "legsOf",
      "levelText",
      "savedBefore",
      "routeHtml",
      "within",
      "fetchWithin",
      "Sender",
    ],
  );
}

test("kindOf: the kind of seat or hold of a name", () => {
  const { kindOf } = app();
  for (const [name, kind] of [
    ["Pilot", "pilot"],
    ["Co-Pilot", "front"],
    ["Front Passenger", "front"],
    ["Row 1 Left", "rear-left"],
    ["Rear seat right", "rear-right"],
    ["Rear Passengers", "rear"],
    ["Passenger 3", "passenger"],
    ["Baggage", "baggage"],
    ["Main Fuel Tank", null],
    ["Avionics", null],
  ]) {
    assert.equal(kindOf(name), kind, name);
  }
});

test("rowOf: a row of seats planned as one", () => {
  const { rowOf } = app();
  for (const [name, row] of [
    ["Pilot & passenger", "front"],
    ["Pilot and co-pilot", "front"],
    ["Front seats", "front"],
    ["Rear seats", "rear"],
    ["Row 2", "rear"],
    ["Bench", "rear"],
    ["Pilot", null],
    ["Row 1 Left", null],
    ["Baggage", null],
  ]) {
    assert.equal(rowOf(name), row, name);
  }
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

/**
 * A Tracker, read from state, which ticks change: zulu, gs, ground,
 * runway, running, agl, lat and lon.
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
      case "FUEL TOTAL QUANTITY":
        return 40;
      case "FUEL WEIGHT PER GALLON":
        return 6;
      case "PLANE LATITUDE":
        return state.lat || 0;
      case "PLANE LONGITUDE":
        return state.lon || 0;
      default:
        return 0;
    }
  };
  const t = new Tracker(read);
  const tick = (change, route) => {
    Object.assign(state, change);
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
  for (const text of [
    "<td>FL55</td>",
    "<td>4,500 ft</td>",
    "<td>ATA</td>",
    "<td>0:30</td>",
    "<td>15.0 L</td>",
    "<td>1:00</td>",
    "<td>30.0 L</td>",
    "<td>00:50Z</td>",
    "<td>37.9 L</td>",
  ]) {
    assert.ok(html.includes(text), text + " in " + html);
  }
  // A live log of another route isn't shown on this one's legs.
  live.routeId = "other";
  assert.ok(!routeHtml(d, live).includes("00:50Z"));
});

test("routeHtml: every row has a cell for each column", () => {
  const { routeHtml, legsOf } = app();
  const route = {
    id: "r",
    name: "Test",
    fuelUnit: "kg",
    points: [
      { lat: 0, lon: 0 },
      { lat: 0, lon: 1, levelFt: 3000 },
      { lat: 0, lon: 2, levelFt: 3000 },
    ],
    performance: null,
  };
  const d = { route, legs: legsOf(route, [null, null, null]) };
  for (const live of [
    null,
    {
      routeId: "r",
      legIndex: 2,
      lbsPerGallon: 6,
      at: [null, null, { ete: 600, eta: 3600, fuel: 10 }],
      passed: [null, 3000, null],
    },
  ]) {
    const rows = routeHtml(d, live).split("<tr").slice(1);
    assert.equal(rows.length, 5);
    for (const row of rows) {
      assert.equal(row.split("<td").length - 1, 11, row);
    }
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

/**
 * A Sender in flight on the ground, its engines running, and the routes
 * old and new.
 */
function sender() {
  const values = Object.assign({}, C172, {
    "SIM ON GROUND": 1,
    "ENG COMBUSTION:1": 1,
    "NUMBER OF ENGINES": 1,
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
