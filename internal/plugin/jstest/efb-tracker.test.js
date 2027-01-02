// Unit tests of the EFB app's Tracker, which follows the flight along the
// route: the block times, the landings, the leg flown and when each point
// was passed, and the legs' times, fuel, tracks and headings it works
// with. See load.js and efb-helpers.js.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { load, plain, quietConsole, simVar } = require("./load.js");
const { Subject, app, talking } = require("./efb-helpers.js");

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
 * A Tracker, read from state, which ticks change: zulu, sim, gs, ground,
 * runway, running, agl, fpm, tas, wind, [from, knots], lat and lon, lat
 * moving on its own in the air.
 * scope is the script's, see app, one of its own unless given.
 */
function tracker(state, scope) {
  const { Tracker } = scope || app();
  const read = (name) => {
    switch (name) {
      case "E:ZULU TIME":
        return state.zulu;
      case "E:SIMULATION TIME":
        // 0 where the sim hasn't it.
        return state.sim === undefined ? 0 : state.sim;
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
        return state.running ? state.flow || 8 : 0;
      case "PLANE ALT ABOVE GROUND":
        return state.agl || 0;
      case "BRAKE PARKING POSITION":
        return state.brake ? 1 : 0;
      case "FUEL TOTAL QUANTITY":
        return state.fuel === undefined ? 40 : state.fuel;
      case "FUEL WEIGHT PER GALLON":
        return 6;
      case "PLANE LATITUDE":
        return state.lat || 0;
      case "PLANE LONGITUDE":
        // Somewhere, not at 0°/0°, which the sim has for no position.
        return state.lon === undefined ? 8 : state.lon;
      case "VERTICAL SPEED":
        return state.fpm || 0;
      case "AIRSPEED TRUE":
        return state.tas || 0;
      case "AMBIENT WIND DIRECTION":
        return state.wind ? state.wind[0] : 0;
      case "AMBIENT WIND VELOCITY":
        return state.wind ? state.wind[1] : 0;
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

test("Tracker: the fuel flow and the engine of the COWS DA40, by its own L:vars where the sim's say otherwise", () => {
  const XLS = "DA40-XLS Ribbon 2";
  const NG = "DA40-NG White";
  // What runs and flows by title, the sim's flag, flow and RPM, and the
  // aircraft's own flow and RPM, which may be an earlier aircraft's.
  for (const [title, flag, flow, rpm, ownFlow, ownRpm, runs, flows] of [
    [XLS, 1, 0, 2300, 12.1, 0, true, 12.1],
    [XLS, 1, 11.5, 2300, 12.1, 0, true, 11.5],
    [XLS, 1, 0, 2300, 0, 0, true, 0],
    [XLS, 1, 0, 2300, NaN, 0, true, 0],
    [XLS, 0, 0, 0, 7.2, 2000, false, 0],
    // Another's, also MSFS's own DA40, and the DA42.
    ["Cessna Skyhawk G1000", 1, 0, 2300, 12.1, 0, true, 0],
    ["DA40-NG Asobo", 1, 0, 2000, 12.1, 0, true, 0],
    ["DA40-NG Asobo", 0, 0, 0, 12.1, 2000, false, 0],
    ["DA42-NG White", 0, 0, 0, 12.1, 2000, false, 0],
    [undefined, 1, 0, 2300, 12.1, 0, true, 0],
    // The NG by its RPM, the flag wrong either way.
    [NG, 0, 0, 0, 6, 2100, true, 6],
    [NG, 0, 5.5, 0, 6, 705, true, 5.5],
    [NG, 1, 0, 0, 6, 0, false, 0],
    [NG, 0, 0, 1500, 6, 0, false, 0],
    // By the flag between the two, and where only the sim has an RPM.
    [NG, 1, 5, 0, 6, 300, true, 5],
    [NG, 0, 0, 0, 6, 300, false, 0],
    [NG, 1, 5, 2000, 0, 0, true, 5],
  ]) {
    const values = {
      TITLE: title,
      "NUMBER OF ENGINES": 1,
      "ENG COMBUSTION:1": flag,
      "ENG FUEL FLOW GPH:1": flow,
      "GENERAL ENG RPM:1": rpm,
      "L:DISP_FF": ownFlow,
      "L:PROP_RPM_SENS:1": ownRpm,
    };
    const scope = app(values);
    const t = new scope.Tracker((name, unit) => {
      // An L:var is a plain number: any other unit converts it.
      assert.ok(!name.startsWith("L:") || unit === "number", name);
      return values[name] || 0;
    });
    t.tick(null);
    const what = JSON.stringify(values);
    assert.equal(t.blocks.prev.running, runs, what);
    assert.equal(t.flowNow, flows, what);
    // As the cockpit set-up and the loads ask it.
    assert.equal(scope.enginesOff(), !runs, what);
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

test("blockTimes: they move with the sim's clock as it is set, not in a pause, at another sim rate or without the sim's time", () => {
  // Each { zulu, sim }, how much the two go on by at one look, both by a
  // second more besides, and by how much the times noted then move.
  for (const [zulu, sim, by] of [
    [3600, 0, 3600],
    [-600, 0, -600],
    // Over midnight.
    [-3600, 0, 86400 - 3600],
    // Set in a pause, the sim's time standing still.
    [3600, -1, 3601],
    // A look late, and the sim's rate.
    [60, 60, 0],
    [3600, 60, 3540],
    // Too little to tell.
    [4, 0, 0],
    [-4, 0, 0],
    // The sim's time can't be read, or went back.
    [3600, NaN, 0],
    [3600, -100, 0],
  ]) {
    const state = { zulu: 1000, sim: 500, gs: 0, ground: true, running: false };
    const { t, tick } = tracker(state);
    tick({});
    tick({ running: true, sim: 501 });
    assert.equal(t.times.engineStart, 1002);
    tick({ zulu: state.zulu + zulu, sim: 502 + sim });
    const want = (1002 + by + 86400) % 86400;
    assert.equal(t.times.engineStart, want, zulu + " s, sim " + sim + " s");
  }
  // Without the sim's time, as before.
  const { t, tick } = tracker({ zulu: 1000, gs: 0, ground: true });
  tick({});
  tick({ running: true });
  tick({ zulu: 5000 });
  assert.equal(t.times.engineStart, 1002);
});

test("Tracker: the sim's clock set at any moment of two flights changes no time but by as much", () => {
  // Two flights along a route 1° long, the engine kept running between
  // them: a slow lift-off, the points passed, a landing, a long stand on
  // blocks, off again, back, and a turnaround soon after the landing. The
  // point halfway, a mile off, is told as passed a step after it was.
  const route = {
    id: "r",
    points: [
      { lat: 50, lon: 8 },
      { lat: 50.02, lon: 8.101 },
      { lat: 50, lon: 8.2 },
    ],
  };
  const times = (n, change) => Array.from({ length: n }, () => change);
  const across = (from, to) =>
    Array.from({ length: 41 }, (_, i) => ({
      ground: false,
      agl: 1000,
      gs: 100,
      lat: 50,
      lon: from + ((to - from) * i) / 40,
      track: to > from ? 90 : 270,
    }));
  const steps = [
    { running: true },
    ...times(3, { gs: 10 }),
    ...times(7, { ground: false, agl: 10, gs: 5, lat: 50 }),
    ...across(8, 8.2),
    { ground: true, agl: 0, gs: 60 },
    { gs: 10 },
    ...times(125, { gs: 0 }),
    ...times(3, { gs: 10 }),
    { gs: 60 },
    ...across(8.2, 8),
    { ground: true, agl: 0, gs: 60 },
    { gs: 10 },
    ...times(3, { gs: 0 }),
    ...times(7, { running: false }),
  ];
  // What the tracker says at each step, the clock set by by before step
  // at: each time as how long ago it was.
  const scope = app();
  const said = (at, by) => {
    const state = { zulu: 50000, sim: 100, gs: 0, ground: true, lat: 50 };
    const { t, tick } = tracker(state, scope);
    tick({}, route);
    return steps.map((step, i) => {
      const change = Object.assign({ sim: state.sim + 1 }, step);
      if (i === at) {
        change.zulu = (state.zulu + by) % 86400;
      }
      tick(change, route);
      const ago = (time) =>
        time === null ? null : (state.zulu - time + 86400) % 86400;
      return JSON.stringify({
        times: Object.values(t.times).map(ago),
        passed: t.passed.map(ago),
        turned: t.blocks.ground && t.blocks.ground.turned,
        next: t.heldRestarts,
      });
    });
  };
  const plainly = said(-1, 0);
  const first = JSON.parse(plainly[52]);
  assert.ok(first.passed.every((ago) => ago !== null));
  const last = JSON.parse(plainly[plainly.length - 1]);
  assert.equal(last.next, 1);
  assert.equal(last.turned, true);
  for (let at = 0; at < steps.length; at++) {
    // On and back in turn.
    const by = at % 2 ? 3600 : 86400 - 3600;
    assert.deepEqual(said(at, by), plainly, "by " + by + " at step " + at);
  }
});

test("blockTimes: the clock going back a little is no long stand", () => {
  const { t, tick } = tracker({ zulu: 1000, sim: 1, gs: 0, ground: true });
  tick({});
  tick({ running: true, gs: 60 });
  tick({ ground: false, agl: 100 });
  tick({ agl: 1000, gs: 100 });
  tick({ ground: true, agl: 0, gs: 60 });
  tick({ gs: 0 });
  tick({ zulu: 1003 });
  assert.equal(t.times.onBlocks, null);
  assert.equal(t.blocks.ground.turned, false);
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
  tick({ ground: false, agl: 60 });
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

test("Tracker: without a position the leg stays, with no estimates from 0°/0°", () => {
  const { tick } = tracker({
    zulu: 1000,
    gs: 100,
    running: true,
    agl: 2000,
    track: 90,
  });
  const route = {
    id: "r",
    points: [
      { lat: 50, lon: 7 },
      { lat: 50, lon: 8 },
    ],
  };
  tick({ lat: 50, lon: 7 }, route);
  const before = tick({ lat: 50, lon: 7.2 }, route).live;
  assert.ok(before.at[1].fuel > 37);
  const missing = tick({ lat: 0, lon: 0 }, route).live;
  assert.equal(missing.legIndex, before.legIndex);
  assert.deepEqual(missing.passed, before.passed);
  assert.deepEqual(plain(missing.at), []);
  const after = tick({ lat: 50, lon: 7.22 }, route).live;
  assert.equal(after.legIndex, before.legIndex);
  assert.ok(after.at[1].ete < before.at[1].ete);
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
  assert.ok(html.includes("Trk °M"), html);
  // Its leg's track, 090° true, as 093, without an "M" under °M.
  assert.ok(html.includes("<td>093</td>"), html);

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

test("the live log's times and the headings from 30 kt on, not below", () => {
  const { headingFor } = app();
  const p = { lat: 0, lon: 0 };
  assert.equal(headingFor(90, { dir: 90, kt: 5 }, 29.9, p), null);
  assert.equal(headingFor(90, { dir: 90, kt: 5 }, 30, p).deg, 90);

  const { t } = tracker({ zulu: 0, gs: 30, running: true, lat: 50 });
  const route = {
    points: [
      { lat: 50, lon: 7 },
      { lat: 50, lon: 9 },
    ],
  };
  t.legIndex = 1;
  t.flow = 8;
  const { nm, ...slow } = t.ahead(route, 0, 29.9, 40, { lat: 50, lon: 8 })[1];
  assert.deepEqual(plain(slow), { ete: null, eta: null, fuel: null });
  // How far it is, whatever the speed.
  assert.ok(Math.abs(nm - 38.6) < 0.1, String(nm));
  const at = t.ahead(route, 0, 30, 40, { lat: 50, lon: 8 })[1];
  assert.equal(at.nm, nm);
  assert.ok(at.ete > 0 && at.eta > 0 && at.fuel < 40, JSON.stringify(at));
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

test("follow: a leg picked in the air without a track is picked again once there is one, unless a point was passed since", () => {
  // Out east and back west, the legs 1 NM apart.
  const route = nmRoute("back", [
    [0, 0],
    [20, 0],
    [0, 1],
  ]);
  const k = Math.cos((50 * Math.PI) / 180);
  const at = (x, y) => ({ lat: 50 + y / 60, lon: x / (60 * k) });
  for (const passed of [false, true]) {
    const state = {
      zulu: 1000,
      gs: 100,
      ground: false,
      running: true,
      agl: 2000,
    };
    const { t, tick } = tracker(state);
    // Flying west between the legs, nearer the first, before the route
    // comes: picked by where it is alone, as the first sample has no
    // track.
    tick(at(10.3, 0.4));
    tick(at(10.2, 0.4));
    let { live } = tick(at(10.1, 0.4), route);
    assert.equal(live.legIndex, 1, String(passed));
    assert.equal(t.untracked, true, String(passed));
    if (passed) {
      t.passed[0] = state.zulu;
    }
    // The track now known, west: the second leg, unless a point was
    // passed since.
    ({ live } = tick(at(10, 0.4), route));
    assert.equal(live.legIndex, passed ? 1 : 2, String(passed));
    if (!passed) {
      assert.equal(t.untracked, false);
    }
  }
});

/** A route of 20 NM east with a point halfway, as id. */
const halfway = (id, points) =>
  nmRoute(
    id,
    points || [
      [0, 0],
      [10, 0],
      [20, 0],
    ],
  );

/** Takes off at the start of route and flies east along it, x NM far. */
function flownTo(tick, route, x) {
  tick({ running: true, gs: 10, lat: 50, lon: 0 }, route);
  tick({ gs: 60 }, route);
  return along(tick, route, [0, 0], [x, 0], {
    ground: false,
    gs: 100,
    agl: 1000,
  });
}

test("follow: a route saved again in the air keeps the times of the points both start with, up to the leg flown", () => {
  const over = (points, y) => {
    const { tick } = tracker({ zulu: 1000, gs: 0, ground: true });
    flownTo(tick, halfway("a"), 12);
    const k = Math.cos((50 * Math.PI) / 180);
    const at = { lat: 50 + (y || 0) / 60, lon: 12 / (60 * k) };
    const before = tick(at, halfway("a")).live;
    assert.equal(before.legIndex, 2);
    assert.ok(before.passed[0] !== null && before.passed[1] !== null);
    const { live } = tick(at, halfway("b", points));
    assert.equal(live.routeId, "b");
    return {
      leg: live.legIndex,
      kept: live.passed.map((t, k) => t !== null && t === before.passed[k]),
    };
  };
  // With another altitude: as before, also 6 NM off the route.
  assert.deepEqual(over(null), { leg: 2, kept: [true, true, false] });
  assert.deepEqual(over(null, 6), { leg: 2, kept: [true, true, false] });
  // Another destination, or another point more on the way to it.
  assert.deepEqual(
    over([
      [0, 0],
      [10, 0],
      [20, 5],
    ]),
    { leg: 2, kept: [true, true, false] },
  );
  // Another first point: the takeoff alone.
  assert.deepEqual(
    over([
      [0, 0],
      [9, 0],
      [20, 0],
    ]),
    { leg: 2, kept: [true, false, false] },
  );
  // Another start: none.
  assert.deepEqual(
    over([
      [1, 0],
      [10, 0],
      [20, 0],
    ]),
    { leg: 2, kept: [false, false, false] },
  );
  // Off both routes: not back to the first leg, as for a route new in the
  // air.
  assert.deepEqual(
    over(
      [
        [0, 0],
        [10, 0],
        [20, 5],
      ],
      -6,
    ),
    { leg: 2, kept: [true, true, false] },
  );
  // Ended at the point passed: that is its destination, ahead.
  assert.deepEqual(
    over([
      [0, 0],
      [10, 0],
    ]),
    { leg: 1, kept: [true, false] },
  );
});

test("follow: a route saved again with other points after the leg flown goes on with that leg", () => {
  // Out and back, saved half round an orbit on the way out, flying the
  // other way, with a point added on the way back.
  const back = nmRoute("back", [
    [0, 0],
    [0, 10],
    [0, 0],
  ]);
  const more = nmRoute("more", [
    [0, 0],
    [0, 10],
    [0, 3],
    [0, 0],
  ]);
  const { tick } = tracker({ zulu: 1000, gs: 0, ground: true });
  along(tick, back, [0, 0], [0, 0.3], { running: true, gs: 50 });
  along(tick, back, [0, 0.3], [0, 6], { ground: false, gs: 100, agl: 1000 });
  const k = Math.cos((50 * Math.PI) / 180);
  const orbit = (from, to, route) => {
    for (let a = from; a <= to; a += 5) {
      const r = (a * Math.PI) / 180;
      const x = 0.7 - 0.7 * Math.cos(r);
      const y = 6 + 0.7 * Math.sin(r);
      const at = { lat: 50 + y / 60, lon: x / (60 * k), track: a };
      const { live } = tick(at, route);
      assert.equal(live.legIndex, 1, "at " + a + "°");
    }
  };
  orbit(0, 180, back);
  orbit(180, 360, more);
  let { live } = along(tick, more, [0, 6], [0, 10], { track: 0 });
  assert.equal(live.legIndex, 2);
  assert.ok(live.passed[0] !== null && live.passed[1] !== null);
  ({ live } = along(tick, more, [0, 10], [0, 2.5], { track: 180 }));
  assert.equal(live.legIndex, 3);
});

test("follow: a corner cut short has its time, also with a later point saved right after it, before it counts as passed", () => {
  const corner = [
    [0, 0],
    [10, 0],
    [16, 12],
    [26, 12],
  ];
  const { tick } = tracker({ zulu: 1000, gs: 0, ground: true });
  flownTo(tick, nmRoute("a", corner), 8);
  // 1.7 NM past it at the nearest, now 2.4 NM away.
  let { live } = along(tick, nmRoute("a", corner), [8, 0], [9.6, 2.4], {});
  assert.equal(live.legIndex, 1);
  corner.splice(3, 0, [20, 12]);
  ({ live } = along(tick, nmRoute("b", corner), [9.6, 2.4], [12, 6], {}));
  assert.equal(live.routeId, "b");
  assert.equal(live.legIndex, 2);
  assert.ok(live.passed[1] !== null);
});

test("follow: a route made a round trip just after the takeoff isn't flown as the aircraft lands there at once", () => {
  const { tick } = tracker({ zulu: 1000, gs: 0, ground: true });
  flownTo(tick, halfway("a"), 1);
  const round = halfway("b", [
    [0, 0],
    [10, 0],
    [0, 0],
  ]);
  tick({}, round);
  const { live } = tick({ ground: true, agl: 0, gs: 50 }, round);
  assert.equal(live.legIndex, 1);
  assert.deepEqual(plain(live.passed.slice(1)), [null, null]);
});

test("follow: turned back short of the destination, the way back is flown, planned from the start or saved then", () => {
  const out = [
    [0, 0],
    [0, 40],
  ];
  const back = nmRoute("back", [...out, [0, 0]]);
  // NM from the start where the way back is saved, 40 before the flight,
  // and by where it is the leg flown: 3 NM after the turn, at 24 NM, it
  // counts, at once where saved from then on, else 3 NM along it.
  for (const [saved, by] of [
    [40, 17.5],
    [22, 17.5],
    [20, 19.9],
    [10, 9.9],
  ]) {
    const { tick } = tracker({ zulu: 1000, gs: 0, ground: true });
    const first = saved === 40 ? back : nmRoute("out", out);
    along(tick, first, [0, 0], [0, 0.3], { running: true, gs: 50 });
    const flying = { ground: false, gs: 100, agl: 1000 };
    along(tick, first, [0, 0.3], [0, 24], { ...flying, track: 0 });
    const home = { track: 180 };
    if (saved < 24) {
      along(tick, first, [0, 24], [0, saved], home);
    }
    const from = Math.min(saved, 24);
    const { live } = along(tick, back, [0, from], [0, by], home);
    assert.equal(live.legIndex, 2, "saved at " + saved);
    assert.deepEqual(plain(live.passed.slice(1)), [null, null]);
  }
});

test("follow: the takeoff kept from the route before, the leg is still picked again once there is a track", () => {
  const { t, tick } = tracker({ zulu: 1000, gs: 0, ground: true });
  tick({ running: true, gs: 60, lat: 50, lon: 0 }, halfway("a"));
  tick({ ground: false, gs: 80, agl: 200, lat: 50.0001 }, halfway("a"));
  // No track, neither the sim's nor one moved along yet.
  const back = halfway("b", [
    [0, 0],
    [0, 20],
    [0, 0],
  ]);
  let { live } = tick({ lat: 50.0002 }, back);
  assert.equal(t.untracked, true);
  assert.ok(live.passed[0] !== null);
  assert.equal(live.legIndex, 1);
  ({ live } = tick({ lat: 50.0003, track: 180 }, back));
  assert.equal(t.untracked, false);
  assert.equal(live.legIndex, 2);
  assert.ok(live.passed[0] !== null);
});

test("follow: a route saved again on the ground after its landing starts anew", () => {
  const { tick } = tracker({ zulu: 1000, gs: 0, ground: true });
  const round = [
    [0, 0],
    [10, 0],
    [0, 0],
  ];
  flownTo(tick, halfway("a", round), 10);
  along(tick, halfway("a", round), [10, 0], [0, 0], {});
  tick({ ground: true, agl: 0, gs: 20 }, halfway("a", round));
  const { live } = tick({ gs: 10 }, halfway("b", round));
  assert.equal(live.legIndex, 1);
  assert.deepEqual(plain(live.passed), [null, null, null]);
});

/**
 * route flown to its end, 20 NM east, landed there, the engine stopped
 * and started again: { t, tick, passed }, passed the times of its log.
 */
function flownAndStarted(route) {
  const { t, tick } = tracker({ zulu: 1000, gs: 0, ground: true });
  flownTo(tick, route, 20);
  tick({ ground: true, agl: 0, gs: 50 }, route);
  tick({ gs: 10 }, route);
  const { live } = tick({ running: false, gs: 0 }, route);
  assert.equal(live.legIndex, 2);
  const passed = plain(live.passed);
  assert.ok(passed.every((at) => at !== null));
  tick({ running: true }, route);
  assert.equal(t.times.landing, null);
  return { t, tick, passed };
}

test("follow: the engine started again after the landing, the log of the route flown stays, with no way on, until the takeoff", () => {
  const route = halfway("a");
  const { t, tick, passed } = flownAndStarted(route);
  // Taxiing, stopped again, and without a position.
  for (const change of [
    { gs: 10 },
    { running: false, gs: 0 },
    { running: true, lat: 0, lon: 0 },
  ]) {
    const { live } = tick(change, route);
    assert.deepEqual(plain(live.passed), passed);
    assert.deepEqual(plain(live.at), []);
  }
  // While another is shown for a moment, nothing is lost either.
  tick({}, null);
  const k = Math.cos((50 * Math.PI) / 180);
  let { live } = tick({ gs: 60, lat: 50, lon: 20 / (60 * k) }, route);
  assert.deepEqual(plain(live.passed), passed);
  // Off again: from its first leg on, as one held on the ground, without
  // the takeoff, which isn't at its start.
  tick({ ground: false, agl: 200, gs: 80 }, route);
  ({ live } = tick({}, route));
  assert.notEqual(t.times.takeoff, null);
  assert.equal(live.legIndex, 1);
  assert.deepEqual(plain(live.passed), [null, null, null]);
  assert.ok(live.at[1] !== null);
});

test("follow: the route flown is followed anew at its start, another at once, and none in the air", () => {
  const k = Math.cos((50 * Math.PI) / 180);
  // MSFS put the aircraft back at the start.
  const a = flownAndStarted(halfway("a"));
  let { live } = a.tick({ lon: 0 }, halfway("a"));
  assert.equal(live.legIndex, 1);
  assert.deepEqual(plain(live.passed), [null, null, null]);
  assert.ok(live.at[1] !== null);
  // The next route, from there on.
  const next = halfway("b", [
    [20, 0],
    [30, 0],
    [40, 0],
  ]);
  const b = flownAndStarted(halfway("a"));
  ({ live } = b.tick({}, next));
  assert.equal(live.legIndex, 1);
  assert.ok(live.at[1] !== null);
  // Off without a route, and the one flown is back in the air: picked by
  // where the aircraft is, not held on its first leg.
  const c = flownAndStarted(halfway("a"));
  c.tick({ gs: 60 }, null);
  c.tick({ ground: false, agl: 500, gs: 90, track: 90 }, null);
  c.tick({ lat: 50, lon: 15 / (60 * k) }, null);
  ({ live } = c.tick({ lat: 50.0001 }, halfway("a")));
  assert.equal(live.legIndex, 2);
  assert.deepEqual(plain(live.passed), [null, null, null]);
});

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

test("blockTimes: after a stand on blocks with the engine running, a run-up at the holding point leaves off blocks at leaving the stand", () => {
  const state = { zulu: 1000, gs: 0, ground: true, running: false };
  const { t, tick } = tracker(state);
  tick({});
  tick({ running: true, gs: 0 });
  tick({ gs: 10 });
  tick({ gs: 60, ground: false, agl: 10 });
  tick({ gs: 100, agl: 1000 });
  tick({ ground: true, agl: 0, gs: 60 });
  tick({ gs: 10 });
  assert.equal(t.blocks.flightTakeoff, 0);
  // Three minutes on blocks, the engine running; off the stand at 1188.
  stand(tick, 180);
  assert.equal(tick({ gs: 10 }).times.onBlocks, null);
  assert.equal(state.zulu, 1188);
  for (let i = 0; i < 60; i++) {
    tick({ gs: 10 });
  }
  // A run-up of 90 s at the holding point, then the takeoff.
  stand(tick, 90);
  tick({ gs: 10 });
  tick({ gs: 60 });
  tick({ ground: false, agl: 10 });
  const { times } = tick({ agl: 1000, gs: 100 });
  assert.equal(t.heldRestarts, 1);
  assert.equal(times.offBlocks, 1188);
  assert.equal(times.takeoff, 1341);
  // The flight began at its own takeoff, the second.
  assert.equal(t.blocks.takeoffs.length, 2);
  assert.equal(t.blocks.flightTakeoff, 1);
  t.blocks.forgetLegs();
  assert.equal(t.blocks.flightTakeoff, 0);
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

test("blockTimes: low off the ground, a takeoff from TAXI_KT, as the flight flies from", () => {
  const { TAXI_KT, TAKEOFF_KT } = load(
    "efb_ui/efb_apps/SkyDemonConnect/SkyDemonConnect.js",
    {
      console: quietConsole().console,
      SimVar: simVar({}),
      msfssdk: {
        DisplayComponent: class {},
        Subject,
        FacilityLoader: class {},
        FacilityRepository: { getRepository: () => ({}) },
      },
      EFB_API: { use: () => {} },
    },
    ["TAXI_KT", "TAKEOFF_KT"],
  );
  assert.equal(TAKEOFF_KT, TAXI_KT);
  const state = { zulu: 1000, gs: 0, ground: true, running: true };
  const { tick } = tracker(state);
  tick({});
  tick({ gs: 10 }); // off blocks
  // Off the ground below TAKEOFF_AGL_FT, slower than TAXI_KT: no takeoff.
  tick({ ground: false, agl: 5, gs: TAXI_KT - 1 }); // at 1003
  let { times } = tick({});
  assert.equal(times.takeoff, null);
  // At TAXI_KT it flies, taken off as it lifted off, at 1003.
  ({ times } = tick({ gs: TAXI_KT }));
  assert.equal(times.takeoff, 1003);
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

test("blockTimes: a takeoff rejected after a hop is taken back, not one of a minute, nor once 50 ft up", () => {
  const hop = (agl, looks) => {
    const { t, tick } = tracker({
      zulu: 1000,
      gs: 10,
      ground: true,
      running: true,
    });
    const both = ({ times }) => [times.takeoff, times.landing];
    for (const gs of [10, 20, 55]) {
      tick({ gs });
    }
    for (let i = 0; i < looks; i++) {
      tick({ ground: false, agl });
    }
    tick({ ground: true, agl: 0, gs: 50 });
    // Still as fast as a takeoff run, a bounce maybe, then slow to taxi.
    const fast = both(tick({ gs: 30 }));
    return { t, tick, fast, slow: both(tick({ gs: 29 })) };
  };
  const { t, tick, fast, slow } = hop(20, 4);
  assert.deepEqual(fast, [1004, 1008]);
  assert.deepEqual(slow, [null, null]);
  // It did fly, off the blocks it left, and did land.
  assert.equal(t.blocks.times.offBlocks, 1001);
  assert.equal(t.blocks.landings, 1);
  // The next takeoff, at 1013, is the flight's, and is taken back no more.
  tick({ gs: 55 });
  tick({ gs: 60 });
  tick({ ground: false, agl: 20 });
  tick({ agl: 60 });
  tick({ ground: true, agl: 0 });
  assert.equal(tick({ gs: 5 }).times.takeoff, 1013);

  for (const [agl, looks] of [
    [50, 4],
    [20, 61],
  ]) {
    const kept = hop(agl, looks);
    assert.deepEqual(kept.slow, kept.fast);
    assert.equal(kept.fast[0], 1004);
  }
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

test("Tracker: the seconds to go to the next point run down calmly in gusts and flown by hand, and follow a new speed", () => {
  /**
   * The seconds to go each tick, 1 s after the other, of a point min
   * minutes ahead, at the ground speeds gs gives by the second, and the
   * minutes to one half as far again, until 30 s before the first.
   */
  const run = (min, gs) => {
    const state = { zulu: 0, lat: 50, lon: 7 };
    const { t } = tracker(state);
    t.legIndex = 1;
    t.flow = 8;
    const nm = (min * 110) / 60;
    const points = [0, nm, 1.5 * nm].map((n) => ({ lat: 50 + n / 60, lon: 7 }));
    const next = [];
    for (let s = 0; next.length === 0 || next[next.length - 1] > 30; s++) {
      state.lat += gs(s) / 3600 / 60;
      const at = t.ahead({ points }, s, gs(s), 40, state);
      next.push(Math.round(at[1].ete));
      assert.ok(at[2].ete > at[1].ete);
      assert.equal(at[1].eta, s + at[1].ete);
    }
    return next;
  };
  /** The share of the ticks by which the seconds went down by one. */
  const calm = (next) =>
    next.filter((sec, i) => i > 0 && next[i - 1] - sec === 1).length /
    (next.length - 1);
  // Gusts of up to 7 kt within seconds, and 4 kt more or less by hand.
  const gusts = (s) =>
    110 +
    2 * Math.sin(s * 1.9) +
    2 * Math.sin(s * 0.83) +
    3 * Math.sin(s * 0.31);
  const byHand = (s) => 110 + 4 * Math.sin(s / 6.5);
  for (const min of [5, 20, 55]) {
    for (const gs of [() => 110, gusts, byHand]) {
      const next = run(min, gs);
      next.forEach((sec, i) => {
        const by = i > 0 ? next[i - 1] - sec : 1;
        assert.ok(by >= 0 && by <= 2, by + " s after " + i + " s of " + min);
      });
      assert.ok(calm(next) > 0.85, min + " min: " + calm(next));
      // And right: at 110 kt on average.
      assert.ok(
        Math.abs(next.length + 30 - min * 60) < 15,
        next.length + " s of " + min + " min",
      );
      assert.ok(Math.abs(next[60] - (min * 60 - 61)) < 0.05 * min * 60);
    }
  }
  // The climb-out done, or against the wind after a turn: soon right to
  // within PACE_OFF.
  for (const [was, now] of [
    [70, 110],
    [120, 95],
  ]) {
    const next = run(20, (s) => (s < 60 ? was : now));
    const right = (s) => (20 * 110 * 60 - 61 * was - (s - 60) * now) / now;
    const share = next[100] / right(100);
    assert.ok(Math.abs(share - 1) < 0.08, String(share));
  }
});

// 100 kt, 8 gal/h planned, in litres.
const PLANNED = {
  trueAirspeed: true,
  entries: [{ levelFt: 0, kt: 100, burn: 8 * 3.785411784 }],
};

/** Three legs, two north and one east, flown as performance plans. */
function northAndEast(performance, levelFt = 0) {
  return {
    id: "r",
    fuelUnit: "L",
    points: [
      { lat: 50, lon: 8 },
      { lat: 51, lon: 8 },
      { lat: 52, lon: 8 },
      { lat: 52, lon: 10 },
    ].map((p) => Object.assign({ levelFt }, p)),
    performance,
  };
}

const CLIMB = { ground: false, agl: 1000, fpm: 700, gs: 75, tas: 75 };
const LEVEL = { fpm: 0, gs: 110, tas: 110 };

/**
 * A flight of route r taking off with change: state is what its tracker t
 * reads, fly ticks it s times with change, or with what that gives for each,
 * and tells how fast and at which fuel flow the legs after the one flown
 * are then, live what the page shows then.
 */
function legsAhead(r, change) {
  const state = { zulu: 1000, gs: 5, ground: true, running: true, track: 0 };
  const { t, tick } = tracker(Object.assign(state, { lat: 50 }, change));
  tick({}, r);
  tick({}, r);
  const flight = { t, state, live: null, fly };
  function fly(s, change) {
    for (let i = 0; i < s; i++) {
      const now = typeof change === "function" ? change(i) : change;
      flight.live = tick(now, r).live;
    }
    const { at } = flight.live;
    return at.slice(2).map((to, i) => {
      const hours = (to.ete - at[i + 1].ete) / 3600;
      return (
        Math.round((to.nm - at[i + 1].nm) / hours) +
        " kt " +
        ((at[i + 1].fuel - to.fuel) / hours).toFixed(1)
      );
    });
  }
  return flight;
}

test("Tracker: the legs after the one flown are at the true airspeed flown level, before that at the planned one, each in the wind now", () => {
  /** What the legs are by after a minute's climb. */
  const climbed = (change, performance = PLANNED, levelFt = 0) =>
    legsAhead(northAndEast(performance, levelFt), change).fly(60, CLIMB);

  // In the climb as planned, not by its own speed and flow, 12 gal/h; level
  // by its flow, and once flown level for three minutes by that speed.
  const { fly } = legsAhead(northAndEast(PLANNED));
  const planned = ["100 kt 8.0", "100 kt 8.0"];
  assert.deepEqual(fly(60, CLIMB), planned);
  assert.deepEqual(fly(60, { flow: 12 }), planned);
  const level = Object.assign({ flow: 9 }, LEVEL);
  assert.deepEqual(fly(60, level), ["100 kt 9.0", "100 kt 9.0"]);
  const flown = ["110 kt 9.0", "110 kt 9.0"];
  assert.deepEqual(fly(400, level), flown);
  // Kept as it climbs on, with the flow, and descends; slower then, e.g. in
  // a circuit, as now, until it climbs again.
  const climb = Object.assign({}, CLIMB, { flow: 12 });
  fly(9, { fpm: 700 });
  assert.deepEqual(fly(120, climb), flown);
  fly(400, level);
  fly(9, { fpm: -500 });
  assert.deepEqual(fly(200, { gs: 130, tas: 130 }), flown);
  const circuit = { fpm: 0, gs: 70, tas: 70 };
  assert.deepEqual(fly(170, circuit), ["72 kt 9.0", "72 kt 9.0"]);
  assert.deepEqual(fly(60, climb), flown);
  // A new speed, held, counts. Landed, all starts over, also where the next
  // climb starts shallow.
  assert.equal(fly(400, { fpm: 0, gs: 90, tas: 90, flow: 9 })[0], "90 kt 9.0");
  fly(1, { ground: true, agl: 0 });
  fly(5, Object.assign({}, climb, { fpm: 0 }));
  assert.deepEqual(fly(30, climb), planned);
  fly(120, { fpm: -500 });
  fly(1, { ground: true, agl: 0 });
  assert.deepEqual(fly(15, climb), planned);

  // Without a plan as it flies now, and by its flow without a burn planned.
  const now = climbed({ flow: 12 }, null);
  assert.deepEqual(now, ["75 kt 12.0", "75 kt 12.0"]);
  const [{ kt }] = PLANNED.entries;
  const noBurn = { trueAirspeed: true, entries: [{ levelFt: 0, kt, burn: 0 }] };
  assert.equal(climbed({ flow: 12 }, noBurn)[0], "100 kt 12.0");
  // As planned at the leg's altitude, an indicated airspeed made true.
  const burn = PLANNED.entries[0].burn;
  const indicated = {
    trueAirspeed: false,
    entries: [
      { levelFt: 0, kt: 100, burn },
      { levelFt: 10000, kt: 110, burn: burn / 2 },
    ],
  };
  assert.equal(climbed({}, indicated)[0], "100 kt 8.0");
  assert.equal(climbed({}, indicated, 8000)[0], "125 kt 4.8");

  // In the wind: 30 kt from the north, and from the north-east; at least
  // 30 kt, also where it is too strong to hold the track; by the ground
  // speed now where the sim doesn't say the wind or the airspeed.
  for (const [wind, tas, north, east] of [
    [[360, 30], 75, 70, 95],
    [[45, 30], 75, 77, 77],
    [[360, 71], 75, 30, 70],
    [[90, 101], 75, 30, 30],
    // Also with some of it from behind, but not where the track is held.
    [[225, 145], 75, 30, 30],
    [[225, 130], 75, 131, 131],
    [[NaN, 30], 75, 75, 75],
    [[0, NaN], 75, 75, 75],
    [[360, 30], 0, 75, 75],
    [[360, 30], NaN, 75, 75],
  ]) {
    const f = legsAhead(northAndEast(PLANNED), { wind });
    const said = f.fly(60, Object.assign({}, CLIMB, { tas }));
    const what = wind + ", " + tas;
    assert.deepEqual(said, [north + " kt 8.0", east + " kt 8.0"], what);
  }

  // The fuel stays with MSFS's unlimited fuel, also in the climb.
  const { t, fly: goOn } = legsAhead(northAndEast(PLANNED));
  goOn(60, CLIMB);
  t.unlimited = true;
  const at = t.ahead(northAndEast(PLANNED), 0, 75, 40, { lat: 50.1, lon: 8 });
  assert.deepEqual(
    plain(at).map((a) => a && a.fuel),
    [null, 40, 40, 40],
  );
});

test("Tracker: the leg flown is by the ground speed without a track, and at least at 30 kt before a turn into the wind", () => {
  const kt = ({ nm, ete }) => Math.round((nm / ete) * 3600);
  // At 100 kt south, to turn north.
  for (const [track, wind, tas, want] of [
    [NaN, [0, 0], 100, 100],
    [180, [0, 0], 100, 100],
    [180, [360, 20], 100, 60],
    [180, [360, 50], 100, 30],
  ]) {
    const f = legsAhead(northAndEast(PLANNED), { track, wind });
    f.fly(300, Object.assign({}, CLIMB, { gs: 100, tas }));
    assert.equal(kt(f.live.at[1]), want, track + ", " + wind);
  }
  // The next one, 60 NM long, begins without the gust it begins in.
  const r = northAndEast(PLANNED);
  const { t, state, fly } = legsAhead(r);
  fly(300, Object.assign({}, CLIMB, { gs: 100, tas: 100 }));
  fly(10, { gs: 106 });
  state.lat = 51;
  const { live } = t.tick(r);
  assert.equal(live.legIndex, 2);
  assert.equal(kt(live.at[2]), 100);
});

// 320 kt, 60 gal/h planned.
const FAST = {
  trueAirspeed: true,
  entries: [{ levelFt: 0, kt: 320, burn: 60 * 3.785411784 }],
};

test("Tracker: level flight far below the airspeed planned is no cruise once the aircraft climbs on, nor is a pause in it", () => {
  const up = Object.assign({}, CLIMB, { fpm: 1200, gs: 200, tas: 200 });
  for (const [kt, on] of [
    [190, "320 kt 60.0"],
    [45, "320 kt 60.0"],
    // Not far below: the plan is off, or the aircraft slower.
    [290, "290 kt 45.0"],
  ]) {
    // With fuel enough: see below.
    const { fly } = legsAhead(northAndEast(FAST), { flow: 70, fuel: 400 });
    assert.equal(fly(240, up)[0], "320 kt 60.0");
    assert.equal(
      fly(400, { fpm: 0, gs: kt, tas: kt, flow: 45 })[0],
      kt + " kt 45.0",
    );
    fly(9, { fpm: 1200 });
    fly(30, Object.assign({ flow: 70 }, up));
    for (let i = 0; i < 10; i++) {
      assert.equal(fly(60, up)[0], on, kt + " kt, minute " + i);
    }
    // Nor before it flew level again for long enough.
    assert.match(fly(170, { fpm: 0 })[0], new RegExp("^" + on.slice(0, 6)));
  }

  const { state, fly } = legsAhead(northAndEast(FAST));
  fly(240, up);
  fly(100, { fpm: 0, gs: 190, tas: 190 });
  assert.match(fly(210, () => ({ lat: state.lat }))[0], /^320 kt/);
  assert.match(fly(60, {})[0], /^320 kt/);
  assert.match(fly(60, {})[0], /^190 kt/);
});

test("Tracker: an airspeed still rising after a climb isn't the cruise's yet", () => {
  const { fly } = legsAhead(northAndEast(FAST));
  const kt = (said) => Number(said[0].split(" ")[0]);
  // Also climbed on from a slow level flight.
  const up = Object.assign({}, CLIMB, { fpm: 1200, gs: 210, tas: 210 });
  fly(240, up);
  fly(400, { fpm: 0, gs: 190, tas: 190 });
  fly(240, up);
  for (let i = 0; i < 800; i++) {
    const tas = 320 - 110 * Math.exp(-i / 108);
    const said = kt(fly(1, { fpm: 0, gs: tas, tas }));
    assert.ok(said >= 312 && said <= 320, said + " kt after " + i + " s");
  }
  // Nor after a short climb out of the cruise.
  const short = legsAhead(northAndEast(PLANNED));
  short.fly(60, CLIMB);
  short.fly(600, LEVEL);
  short.fly(60, CLIMB);
  for (let i = 0; i < 400; i++) {
    const tas = 110 - 35 * Math.exp(-i / 20);
    const said = kt(short.fly(1, { fpm: 0, gs: tas, tas }));
    assert.ok(said >= 108 && said <= 110, said + " kt after " + i + " s");
  }
  // Flown slower on the same level, it counts at once as it goes on.
  short.fly(400, { gs: 45, tas: 45 });
  assert.ok(kt(short.fly(120, LEVEL)) > 100);
});

test("Tracker: descended from the cruise, the legs ahead are no faster than the aircraft now", () => {
  const { fly } = legsAhead(northAndEast(FAST));
  const at = (kt, fpm) => ({ ground: false, agl: 9000, fpm, gs: kt, tas: kt });
  fly(300, at(200, 1200));
  assert.equal(fly(700, at(320, 0))[0], "320 kt 8.0");
  // Not yet for 200 ft, flown by hand.
  fly(9, at(320, -400));
  assert.equal(fly(30, at(280, -400))[0], "320 kt 8.0");
  fly(39, at(280, 400));
  fly(400, at(320, 0));
  // Slowing down, level for a while, and on down.
  assert.equal(fly(300, at(330, -1500))[0], "320 kt 8.0");
  assert.equal(fly(300, at(200, -800))[0], "200 kt 8.0");
  assert.equal(fly(60, at(200, 0))[0], "200 kt 8.0");
  assert.equal(fly(300, at(150, -800))[0], "150 kt 8.0");
  // Nor than planned, where it wasn't level for long before.
  const short = legsAhead(northAndEast(FAST));
  short.fly(900, at(200, 1200));
  assert.equal(short.fly(60, at(280, 0))[0], "320 kt 8.0");
  assert.equal(short.fly(300, at(200, -800))[0], "200 kt 8.0");
});

test("Tracker: in a shallow climb the fuel at the destination doesn't jump to and fro", () => {
  const f = legsAhead(northAndEast(PLANNED), { flow: 12 });
  f.fly(120, CLIMB);
  let was = f.live.at[3].fuel;
  for (let i = 0; i < 600; i++) {
    f.fly(1, { fpm: 150 + 150 * Math.sin(i / 5) });
    const { fuel } = f.live.at[3];
    assert.ok(Math.abs(fuel - was) < 1, was + " to " + fuel + " gal");
    was = fuel;
  }
});

test("Tracker: too little fuel at the destination stays told in a climb out of the cruise, which burns more than planned", () => {
  // 5 gal are to be left, with 9 gal/h 4.8 are, with the 8 planned 5.9.
  const r = Object.assign(northAndEast(PLANNED), {
    profile: { fuelUnusable: 3.785411784 },
  });
  const f = legsAhead(r, { lat: 50.9, fuel: 16.2 });
  f.fly(120, CLIMB);
  f.fly(400, Object.assign({ flow: 9 }, LEVEL));
  assert.equal(f.live.low, "sdc-warn");
  for (let i = 0; i < 300; i++) {
    f.fly(1, Object.assign({}, CLIMB, { flow: 12 }));
    assert.equal(f.live.low, "sdc-warn", i + " s");
  }
  // Nor is the way on any slower while it gains speed again.
  assert.match(f.fly(30, { fpm: 0, gs: 90, tas: 90 })[0], /^109 kt/);
});

test("Tracker: too little fuel at the destination is told a minute after the climb to an aircraft slower than planned, and stays told as it climbs on", () => {
  const r = Object.assign(northAndEast(PLANNED), {
    profile: { fuelUnusable: 3.785411784 },
  });
  // 5 gal are to be left: at 100 kt as planned they are, not as flown, one
  // below and one above 80 % of that.
  for (const kt of [78, 85]) {
    const f = legsAhead(r, { lat: 50.9, fuel: 17.4 });
    /** What the page says each second of s with change. */
    const told = (s, change) =>
      Array.from({ length: s }, () => {
        f.fly(1, change);
        return { low: f.live.low, left: f.live.at[3].fuel };
      });
    const climb = Object.assign({ flow: 12 }, CLIMB);
    const level = { fpm: 0, gs: kt, tas: kt, flow: 8 };
    assert.ok(told(120, climb).every((x) => x.low === ""));
    const first = told(300, level);
    const from = first.findIndex((x) => x.low !== "");
    assert.ok(from > 55 && from < 80, kt + " kt: told after " + from + " s");
    // With as little fuel shown.
    const on = first.slice(from + 1).concat(told(180, climb), told(400, level));
    on.forEach((x, i) => {
      assert.equal(x.low, "sdc-warn", kt + " kt, " + i + " s on");
      assert.ok(x.left < 5, kt + " kt, " + i + " s on: " + x.left + " gal");
    });
  }
  // Faster than planned, it is told as long as the fuel shown is too little.
  const f = legsAhead(r, { lat: 50.9, fuel: 16 });
  f.fly(120, CLIMB);
  f.fly(100, LEVEL);
  assert.ok(f.live.at[3].fuel < 5);
  assert.equal(f.live.low, "sdc-warn");
  f.fly(200, LEVEL);
  assert.ok(f.live.at[3].fuel > 5);
  assert.equal(f.live.low, "");
});

test("Tracker: too little fuel at a destination into the wind is told on a leg with the wind behind, a minute after the climb, and none the other way round", () => {
  // Out for 30 NM east at 130 kt and back at 70 kt, or west at 70 kt and
  // back at 130 kt: 40 minutes and 5.3 gal, where 5 gal, for 30 minutes,
  // are to be left. By the speed now it would take 28 or 51 minutes.
  for (const [lon, track, by, fuel, says] of [
    [8.5, 90, 30, 9.8, "sdc-warn"],
    [8.5, 90, 30, 11.5, ""],
    [7.5, 270, -30, 9.8, "sdc-warn"],
    [7.5, 270, -30, 11, ""],
  ]) {
    const route = {
      id: "r",
      fuelUnit: "L",
      points: [
        { lat: 0, lon: 8 },
        { lat: 0, lon },
        { lat: 0, lon: 8 },
      ],
      performance: PLANNED,
      profile: { fuelUnusable: 3.785411784 },
    };
    const state = { zulu: 1000, gs: 5, ground: true, running: true };
    const { tick } = tracker(
      Object.assign(state, { track, wind: [270, 30], fuel }),
    );
    tick({}, route);
    tick({}, route);
    const fly = (seconds, change) => {
      for (let i = 0; i < seconds; i++) {
        const { live } = tick(change, route);
        if (live.low !== "") {
          return { low: live.low, after: i };
        }
      }
      return { low: "", after: seconds };
    };
    const climb = { ground: false, agl: 1000, fpm: 700, gs: 75 + by, tas: 75 };
    assert.equal(fly(120, Object.assign({ flow: 12 }, climb)).low, "");
    const told = fly(400, { fpm: 0, gs: 100 + by, tas: 100, flow: 8 });
    assert.equal(told.low, says, track + "°, " + fuel + " gal");
    assert.ok(says === "" || told.after < 80, told.after + " s");
  }
});

/**
 * Flies legs, [true track, NM] each, at 100 kt as planned, in the wind,
 * [from, knots], and in gusts: the climb at 75 kt for 7 minutes, then up to
 * 100 kt in the next one, down for the last 10 NM, the turns at 3° a
 * second. Returns what the page said each second, min, the minutes to the
 * destination from the takeoff, fuel, left there, and leg, the one flown,
 * and the seconds and the fuel it was in the end.
 */
function flown(legs, [from, kt]) {
  const RAD = Math.PI / 180;
  /** nm on from p along track. */
  const onward = (p, track, nm) => ({
    lat: p.lat + (nm / 60) * Math.cos(track * RAD),
    lon: p.lon + ((nm / 60) * Math.sin(track * RAD)) / Math.cos(p.lat * RAD),
  });
  const points = [{ lat: 50, lon: 8 }];
  legs.forEach(([track, nm], i) => points.push(onward(points[i], track, nm)));
  const route = { id: "r", fuelUnit: "L", points, performance: PLANNED };
  const { rhumbLine } = app();
  const { tick } = tracker({ zulu: 0, gs: 5, ground: true, running: true });
  tick({ lat: 50 }, route);
  tick({ lat: 50 }, route);

  let at = points[0];
  let [[track]] = legs;
  let tas = 75;
  let fuel = 40;
  const said = [];
  let s = 0;
  for (let to = 1; to < points.length; s++) {
    const climbs = s < 420;
    const way = rhumbLine(at, points[to]);
    const down = to === legs.length && way.nm < 10;
    tas = climbs ? 75 : Math.min(100, tas + 0.5);
    const turn = ((way.track - track + 540) % 360) - 180;
    track = (track + Math.max(-3, Math.min(3, turn)) + 360) % 360;
    const gust = 3 * Math.sin(s * 0.83) + 3 * Math.sin(s * 0.31);
    const by = (from - track) * RAD;
    const gs =
      Math.sqrt(tas * tas - (kt * Math.sin(by)) ** 2) - kt * Math.cos(by);
    const flow = climbs ? 12 : down ? 6 : 8;
    at = onward(at, track, gs / 3600);
    fuel -= flow / 3600;
    const { live } = tick(
      Object.assign(
        { ground: false, agl: 3000, fpm: climbs ? 600 : down ? -500 : 0 },
        { gs: gs + gust / 2, tas: tas - gust / 2, wind: [from, kt + gust] },
        { track, flow, fuel, lat: at.lat, lon: at.lon },
      ),
      route,
    );
    const end = live.at[legs.length];
    said.push({ min: (s + end.ete) / 60, fuel: end.fuel, leg: live.legIndex });
    if (way.nm < 0.3) {
      to++;
    }
  }
  return { said, s, fuel };
}

test("Tracker: the time at the destination and the fuel there are right from the climb on, whichever way the wind blows on the legs ahead, also at the turns", () => {
  // Out with 28 kt of wind behind, back into it, and home across it.
  const { said, s, fuel } = flown(
    [
      [40, 38],
      [265, 26],
      [140, 18],
    ],
    [230, 28],
  );
  const worst = (from, of) =>
    Math.max(...said.slice(from).map((x, i) => Math.abs(of(x, from + i))));
  const late = (x) => x.min - s / 60;
  const short = (x) => x.fuel - fuel;
  assert.ok(s > 50 * 60 && s < 60 * 60, String(s));
  assert.equal(said[s - 1].leg, 3);
  // In the climb, which the leg flown is counted by, within minutes, then
  // within one, and never moved by more than that within a minute.
  assert.ok(worst(60, late) < 6, String(worst(60, late)));
  assert.ok(worst(60, short) < 2.5, String(worst(60, short)));
  assert.ok(worst(480, late) < 1, String(worst(480, late)));
  assert.ok(worst(480, short) < 0.5, String(worst(480, short)));
  const moved = worst(540, (x, i) => x.min - said[i - 60].min);
  assert.ok(moved < 1, String(moved));
});

test("Tracker: a small turn onto a long leg, which slows the aircraft by less than what the time to the next point takes at once, doesn't move the time at the destination", () => {
  // From 82 kt over the ground to 77 kt.
  const { said, s } = flown(
    [
      [105, 30],
      [118, 80],
      [105, 12],
    ],
    [165, 30],
  );
  for (const leg of [2, 3]) {
    const turn = said.findIndex((x) => x.leg === leg);
    for (const x of said.slice(turn - 10, turn + 300)) {
      const off = x.min - said[turn - 10].min;
      assert.ok(Math.abs(off) < 0.5, "leg " + leg + ": " + off + " min");
      assert.ok(Math.abs(x.min - s / 60) < 1, x.min + " of " + s / 60);
    }
  }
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
  const at = t.ahead(route, 86000, 120, 40, state);
  assert.ok(Math.abs(at[1].ete - 1800) < 5, String(at[1].ete));
  assert.equal(at[1].eta, (86000 + at[1].ete) % 86400);
  assert.ok(Math.abs(at[1].eta - 1400) < 5, String(at[1].eta));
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
  // The next one, its first poll before its first tick: the plan, also
  // after that tick.
  s.leaveFlight();
  s.startFlight();
  assert.equal(s.times.get().offBlocks, null);
  assert.equal(phase(), "plan");
  s.tick();
  assert.equal(s.times.get().offBlocks, null);
  assert.equal(phase(), "plan");
  // The next one, its first tick before its first poll: what that tick
  // saw stays, e.g. the engine start.
  s.leaveFlight();
  s.tick();
  s.tracker.times.engineStart = 3600;
  s.tick();
  s.startFlight();
  assert.equal(s.times.get().engineStart, 3600);
  assert.equal(phase(), "plan");
});

test("Sender: a new flight starts with the plan, its block times over, also before the next tick", async () => {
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
  assert.equal(s.page.get().phase, "plan");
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

test("Tracker: the fuel left at the alternate, flown to on from the destination, until the landing", () => {
  // Due north, 60 NM a degree, 100 kt, 10 gal/h planned and flown.
  const route = nmRoute("r", [
    [0, 0],
    [0, 60],
  ]);
  route.performance = { entries: [{ levelFt: 0, kt: 100, burn: 37.85 }] };
  route.fuelUnit = "L";
  route.fuelShown = "L";
  const end = route.points[1];
  route.alternate = { code: "AD03", lat: end.lat + 0.5, lon: end.lon };
  const { t, tick } = tracker({ zulu: 1000, gs: 5, ground: true, flow: 10 });
  const start = route.points[0];
  // Before the engine start nothing, before the takeoff no fuel.
  assert.equal(tick(start, route).live, null);
  const taxi = tick({ running: true }, route).live;
  assert.deepEqual(plain(taxi.alternate), { fuel: null, low: "" });
  assert.equal(taxi.at.length, 2);
  // A little farther each time, by which it is seen to fly.
  let flown = 0;
  const on = (change) => {
    const lat = start.lat + ++flown * 1e-5;
    return tick(Object.assign({ lat, lon: start.lon }, change), route).live;
  };
  let live;
  for (let i = 0; i < 60; i++) {
    live = on({ ground: false, agl: 1000, gs: 100, fuel: 40 });
  }
  // 30 NM on from the destination, 18 min, 3 gal.
  assert.equal(live.at.length, 2);
  assert.ok(Math.abs(live.at[1].fuel - 34) < 0.1, String(live.at[1].fuel));
  assert.ok(
    Math.abs(live.at[1].fuel - live.alternate.fuel - 3) < 0.05,
    String(live.alternate.fuel),
  );
  assert.equal(live.alternate.low, "");
  // On its own leg in the wind, as every leg ahead: 40 kt from the north.
  live = on({ wind: [360, 40], tas: 140 });
  assert.ok(
    Math.abs(live.at[1].fuel - live.alternate.fuel - 5) < 0.05,
    String(live.alternate.fuel),
  );
  live = on({ wind: [360, 0], tas: 100 });
  // Less than the 5 gal of 30 minutes there alone: told once it was so for
  // a minute.
  const lows = [];
  for (let i = 0; i < 90; i++) {
    live = on({ fuel: 13 });
    lows.push(live.low + "/" + live.alternate.low);
  }
  assert.equal(live.low, "");
  assert.equal(lows.indexOf("/sdc-warn"), 59, lows.join());
  // Without one, or as the log ends there, none.
  const without = Object.assign({}, route, { alternate: undefined });
  assert.equal(tick(start, without).live.alternate, null);
  const at = Object.assign({}, route, { alternate: end });
  assert.equal(tick(start, at).live.alternate, null);
  // Nor after the landing, but again after a touch and go.
  const down = Object.assign({ ground: true, agl: 0, gs: 50 }, end);
  assert.equal(tick(down, route).live.alternate, null);
  assert.notEqual(t.times.landing, null);
  const go = Object.assign({ ground: false, agl: 100, gs: 80 }, end);
  assert.notEqual(tick(go, route).live.alternate, null);
});

test("Tracker: a diversion to the alternate is told from circuits, holds and approaches at the destination, and ends as the aircraft turns back", () => {
  const OVER = [40, 0];
  /**
   * Flies by way, points in NM east and north of the start, from it to
   * the destination, 40 NM east, and on: returns where along its last
   * points the aircraft was as a diversion began or ended, e.g.
   * "on 40/3.1", and flies on with more. anew loads the app anew.
   */
  const flown = (way, { alternate = [40, 18], points, ...change } = {}) => {
    const route = nmRoute("r", points || [[0, 0], OVER]);
    const [there] = nmRoute("", [alternate]).points;
    route.alternate = Object.assign({ code: "AD03", levelFt: 0 }, there);
    route.performance = { entries: [{ levelFt: 0, kt: 120, burn: 37.85 }] };
    route.fuelUnit = "L";
    const state = { zulu: 1000, gs: 5, ground: true, flow: 10 };
    let { tick } = tracker(state);
    tick(Object.assign({ running: true }, route.points[0]), route);
    let [x, y] = [0, 0];
    let on = false;
    const f = { said: [], live: null };
    f.anew = () => {
      ({ tick } = tracker(state));
      on = false;
    };
    f.fly = (more, now) => {
      for (const [toX, toY] of more) {
        const nm = Math.hypot(toX - x, toY - y);
        const steps = Math.round(nm * 30);
        const track = (Math.atan2(toX - x, toY - y) * 180) / Math.PI;
        for (let i = 1; i <= steps; i++) {
          const [px, py] = [
            x + ((toX - x) * i) / steps,
            y + ((toY - y) * i) / steps,
          ];
          const at = nmRoute("", [[px, py]]).points[0];
          const air = { ground: false, agl: 1000, gs: 120, tas: 120 };
          const all = Object.assign(air, at, { track }, now);
          f.live = tick(all, route).live;
          const diverts = !!f.live.alternate.to;
          if (diverts !== on) {
            on = diverts;
            const place = px.toFixed(1) + "/" + py.toFixed(1);
            f.said.push((on ? "on " : "off ") + place);
          }
        }
        [x, y] = [toX, toY];
      }
      return f.said.splice(0).join(", ");
    };
    f.first = f.fly(way, change);
    return f;
  };

  // Overhead, and on to the alternate.
  const f = flown([OVER, [40, 8]], { fuel: 8 });
  assert.equal(f.first, "on 40.0/3.5");
  // 5 minutes, 0.8 gal, on from here, not back and out again.
  const { fuel, to } = f.live.alternate;
  const { nm, ete, eta, heading, track } = to;
  assert.ok(Math.abs(nm - 10) < 0.05, String(nm));
  assert.ok(Math.abs(ete - 300) < 3, String(ete));
  assert.ok(Math.abs(eta - f.live.at[1].eta - (300 - 240)) < 5, String(eta));
  assert.deepEqual([heading.deg, track.deg], [360, 360]);
  assert.ok(Math.abs(fuel - (8 - 10 / 12)) < 0.02, String(fuel));
  const goes = (what, on, way, change) =>
    assert.equal(flown(way, change).first, "on " + on, what);
  const back = [
    [25, 0],
    [25, -1],
    [0, -1],
  ];
  goes("turned back", "21.5/-1.0", back, { alternate: [0, -2] });
  const abeam = [
    [15, 0],
    [15, 15],
  ];
  goes("short of the destination", "15.0/6.3", abeam, { alternate: [15, 15] });
  const airway = [OVER, [53, 13], [127, 13]];
  goes("an airway", "42.9/2.9", airway, { alternate: [140, 0] });
  const dogleg = [OVER, [40, 15], [70, 0]];
  goes("a dogleg", "40.0/8.0", dogleg, { alternate: [70, 0] });
  goes("a near one", "40.0/3.5", [OVER, [40, 8]], { alternate: [40, 8] });
  // A circuit and a go-around at the alternate, also on tracks to the
  // destination, are the diversion still.
  const circuit = [
    [40, 18],
    [41, 18],
    [41, 16],
    [40, 16],
    [40, 20],
    [41, 20],
  ];
  assert.equal(f.fly(circuit.concat(circuit)), "");
  // Turned back, it ends as soon, and begins anew.
  const again = [
    [40, 12],
    [40, 5],
    [40, 10],
  ];
  assert.equal(f.fly([[40, 18]].concat(again)), "off 40.0/14.5, on 40.0/8.5");
  // Nearer to the destination it ends as the aircraft tracks towards that,
  // e.g. on final after a long downwind, or on one from near the alternate.
  for (const [nm, off] of [
    [4, "40.0/4.0"],
    [5, "40.0/5.0"],
    [8, "40.0/8.0"],
  ]) {
    const long = [OVER, [41, 1], [41, nm], [40, nm]];
    const downwind = flown(long);
    assert.match(downwind.first, /^on 41\.0\/3\.\d$/);
    assert.equal(downwind.fly([[40, 0.1]]), "off " + off);
  }
  const join = [
    [10, 0],
    [30, 0],
    [36, 12],
    [40, 12],
  ];
  const final = flown(join);
  assert.equal(final.first, "on 33.4/6.8");
  assert.equal(final.fly([[40, 0.1]]), "off 40.0/9.0");
  // The app loaded anew on it, far off a route of more legs too.
  for (const points of [undefined, [[0, 0], [20, 5], OVER]]) {
    const anew = flown([...(points || []), OVER, [40, 8]], { points });
    anew.anew();
    assert.equal(anew.fly([[40, 12]]), "on 40.0/11.5");
    assert.ok(Math.abs(anew.live.alternate.to.nm - 6) < 0.05);
  }

  const never = (what, way, change) =>
    assert.equal(flown(way, change).first, "", what);
  const pattern = [[40, 2.5], [41, 2.5], [41, -2.5], [40, -2.5], OVER];
  never("circuits", [OVER].concat(pattern, pattern, pattern));
  never("a go-around", [OVER, [40, 2.9], [42, 2.9], [42, -3], [40, -3], OVER]);
  const hold = [
    [34, 2.8],
    [35, 2.8],
    [35, 0],
    [34, 0],
  ];
  never("a hold on the way", [[34, 0]].concat(hold, hold, hold, [OVER]));
  never("an orbit", [OVER, [42, 2], [44, 0], [42, -2], OVER, [38, 2], OVER]);
  // An approach that leads away from the field first: past it, and back in,
  // the alternate behind the field, or beside the way out.
  const out = [OVER, [40, -12], [41, -12], [41, -8], OVER];
  never("an approach from beyond", out);
  never("a downwind", [[40, 5], [28, 5], [28, 0], OVER]);
  // A SID away from the only leg, towards the alternate.
  never(
    "a SID",
    [
      [-9, 0],
      [-9, 5],
      [0, 5],
    ],
    { alternate: [-18, 0] },
  );
  // Not on the last leg yet.
  const points = [[0, 0], OVER, [40, -30]];
  never(
    "a leg before",
    [
      [30, 0],
      [30, 12],
    ],
    { alternate: [30, 18], points },
  );
  // Nor on the last leg after one towards the alternate.
  const turn = [
    [30, 40],
    [60, 0],
  ];
  never("a turn at the alternate", turn, {
    alternate: [30, 45],
    points: [[0, 0]].concat(turn),
  });
  // A circuit at one so near is one at the other too.
  for (const alternate of [
    [40, 4],
    [40, 8],
  ]) {
    never("circuits by it", [OVER].concat(pattern, pattern), { alternate });
  }
  const around = [
    [10, 0],
    [20, 10],
    [30, 10],
    [38, 0],
  ];
  never("around weather", around.concat([OVER]));

  // A long downwind towards the alternate is one for as long, with the
  // destination's low fuel told all the way.
  for (const alternate of [
    [48, 0],
    [65, 0],
  ]) {
    const way = [OVER, [45, 2]];
    const downwind = flown(way, { alternate, fuel: 5 });
    assert.match(downwind.first, /^on 4[34]\./);
    for (const to of [[54, 2], [54, 0], [47, 0], OVER]) {
      downwind.fly([to]);
      assert.equal(downwind.live.low, "sdc-warn", String(to));
    }
    assert.equal(downwind.live.alternate.to, undefined);
  }
});

test("Tracker: in the climb the fuel burnt to the alternate is the one planned at its own level", () => {
  const route = nmRoute("r", [
    [0, 0],
    [0, 60],
  ]);
  route.performance = {
    entries: [
      { levelFt: 0, kt: 100, burn: 30 },
      { levelFt: 6000, kt: 100, burn: 75.7 },
    ],
  };
  route.fuelUnit = "L";
  const [start, end] = route.points;
  const lat = end.lat + 0.5;
  route.alternate = { code: "AD03", lat, lon: end.lon, levelFt: 6000 };
  const { tick } = tracker({ zulu: 1000, gs: 5, ground: true, running: true });
  tick(start, route);
  const climb = { ground: false, agl: 1000, gs: 100, fpm: 700 };
  let live;
  for (let i = 0; i < 120; i++) {
    live = tick(
      Object.assign({ lat: start.lat + i * 1e-5 }, climb),
      route,
    ).live;
  }
  // 30 NM on from the destination, 18 min, 6 gal of 20 an hour.
  const burnt = live.at[1].fuel - live.alternate.fuel;
  assert.ok(Math.abs(burnt - 6) < 0.05, String(burnt));
});

test("Tracker: the fuel burnt to the alternate stays the cruise's as the pilot throttles back on the way down, as does what the page warns of it", () => {
  // 120 NM and 60 NM on, all due north; 5 gal are to be left there.
  const route = (performance = PLANNED) => ({
    id: "r",
    fuelUnit: "L",
    points: [
      { lat: 50, lon: 8 },
      { lat: 52, lon: 8 },
    ],
    performance,
    profile: { fuelUnusable: 3.785411784 },
    alternate: { code: "AD03", lat: 53, lon: 8, levelFt: 0 },
  });
  const flight = (r, change) => {
    const f = legsAhead(r, change);
    /** What is burnt to the alternate after s seconds with change. */
    const burnt = (s, change) => {
      f.fly(s, change);
      return (f.live.at[1].fuel - f.live.alternate.fuel).toFixed(1);
    };
    return { f, burnt };
  };
  const climb = Object.assign({ flow: 12 }, CLIMB);
  const cruise = Object.assign({ flow: 11 }, LEVEL);
  const down = { fpm: -500, flow: 3.5 };
  const slow = { fpm: 0, flow: 4.5, gs: 80, tas: 80 };

  const { f, burnt } = flight(route());
  assert.equal(burnt(120, climb), "4.8");
  assert.equal(burnt(400, cruise), "6.0");
  // 12 NM to go. Amber since the cruise, all the way down.
  f.state.lat = 51.8;
  assert.equal(burnt(90, { fuel: 10.5 }), "6.0");
  assert.equal(f.live.alternate.low, "sdc-warn");
  for (const [s, change, want] of [
    [300, down, "6.0"],
    // Slower on the approach, and level there for minutes: not less than
    // planned.
    [120, { gs: 70, tas: 70 }, "6.0"],
    [400, slow, "4.8"],
    [60, climb, "4.8"],
  ]) {
    for (let i = 0; i < s; i++) {
      const now = burnt(1, change);
      const what = JSON.stringify(change) + ", " + i + " s";
      assert.ok(now === "6.0" || now === want, what + ": " + now);
      assert.equal(f.live.alternate.low, "sdc-warn", what);
      assert.equal(f.live.low, "", what);
    }
    assert.equal(burnt(1, change), want);
  }

  // Without a plan as flown level, before that as now.
  const without = flight(route(null)).burnt;
  assert.equal(without(120, climb), "9.6");
  assert.equal(without(400, cruise), "6.0");
  assert.equal(without(300, down), "6.0");
  // Into the wind, at the alternate's own track, longer.
  const windy = flight(route(), { wind: [360, 30] }).burnt;
  assert.equal(windy(120, climb), "6.9");
  // Level flight far below the airspeed planned, climbed on from, is none.
  const fast = flight(route(FAST), { fuel: 400 }).burnt;
  assert.equal(fast(120, climb), "11.3");
  assert.equal(
    fast(400, { fpm: 0, gs: 190, tas: 190, flow: 45 }),
    ((45 / 190) * 60).toFixed(1),
  );
  assert.equal(fast(60, climb), "11.3");
  // None with MSFS's unlimited fuel.
  const { f: full, burnt: none } = flight(route());
  full.t.read = ((read) => (name, unit) =>
    name === "UNLIMITED FUEL" ? 1 : read(name, unit))(full.t.read);
  assert.equal(none(120, climb), "0.0");
});

test("Tracker: too little fuel at the destination is told once it was so for a minute, which a climb counts back, until there is clearly enough", () => {
  // 1 gal unusable and 8 gal/h planned: amber below 5 gal, red from 1 gal
  // down, each until 2 minutes, 0.27 gal, above.
  const L = 3.785411784;
  const plan = (id, more) =>
    Object.assign(
      {
        id,
        fuelUnit: "L",
        fuelShown: "USG",
        points: [
          { lat: 0, lon: 8 },
          { lat: 0, lon: 10 },
        ],
        profile: { fuelUnusable: L },
        performance: { entries: [{ levelFt: 0, kt: 100, burn: 8 * L }] },
      },
      more,
    );
  const route = plan("r");
  const WARN = "sdc-warn";
  const LOW = "sdc-low";
  const flight = () => {
    const { tick } = tracker({ zulu: 1000, gs: 5, running: true });
    let end = 40;
    let fuel = 40;
    // Flies s seconds with change, left gallons at the destination, r the
    // route; returns what was told, each once, with the seconds it was.
    return (s, change, left, r = route) => {
      const told = [];
      for (let i = 0; i < s; i++) {
        const { live } = tick(Object.assign({ fuel }, change), r);
        const at = live.at[1];
        // What it burns on the way, by the tick before.
        end = at && at.fuel !== null ? at.fuel : fuel;
        fuel += left - end;
        const last = told[told.length - 1];
        if (last && last[0] === live.low) {
          last[1]++;
        } else {
          told.push([live.low, 1]);
        }
      }
      return told;
    };
  };
  const climb = { ground: false, agl: 1000, gs: 80, fpm: 700 };
  const level = { fpm: 0, gs: 100 };

  let fly = flight();
  assert.deepEqual(fly(120, { ground: true }, 0.5), [["", 120]]);
  // Not in the climb, also a slow one, from level flight too.
  assert.deepEqual(fly(300, climb, 0.5), [["", 300]]);
  assert.deepEqual(fly(300, { fpm: 200 }, 3), [["", 300]]);
  // Level it is enough.
  assert.deepEqual(fly(300, level, 6), [["", 300]]);
  assert.deepEqual(fly(300, { fpm: 200 }, 3), [["", 300]]);
  // Level it isn't: a minute after the climb, as smoothed.
  const [none, warned] = fly(200, level, 3);
  assert.ok(none[1] > 59 && none[1] < 70, String(none));
  assert.equal(warned[0], WARN);
  // Kept in a gust, a descent and another climb, whose estimate is red.
  assert.deepEqual(fly(10, { fpm: 800 }, 3), [[WARN, 10]]);
  assert.deepEqual(fly(100, { fpm: -600 }, 3), [[WARN, 100]]);
  assert.deepEqual(fly(300, { fpm: 700 }, 0.5), [[WARN, 300]]);
  // Red after a minute, amber once usable fuel is left again.
  fly(30, level, 3);
  assert.deepEqual(fly(100, level, 0.9).map(String), [
    WARN + ",60",
    LOW + ",40",
  ]);
  assert.deepEqual(fly(100, level, 1.2), [[LOW, 100]]);
  assert.deepEqual(
    fly(100, level, 1.4).map((t) => t[0]),
    [LOW, WARN],
  );
  // None on the ground, at once.
  assert.deepEqual(fly(5, { ground: true, agl: 0 }, 0.5), [["", 5]]);

  // Held by hand or in waves, level on average, it is told too, though
  // the aircraft climbs again and again.
  for (const [fpm, every] of [
    [300, 40],
    [250, 60],
    [400, 60],
    [500, 30],
  ]) {
    fly = flight();
    fly(200, climb, 6);
    fly(60, level, 6);
    let after = 0;
    let now = "";
    for (; now === "" && after < 600; after++) {
      const wave = fpm * Math.sin((2 * Math.PI * after) / every);
      [[now]] = fly(1, { fpm: wave }, 0.5);
    }
    assert.equal(now, LOW);
    assert.ok(after > 60 && after < 150, fpm + " ft/min: " + after + " s");
  }
  // Not in a climb in steps, level for 25 s each, while the flow and the
  // speed settle.
  fly = flight();
  for (let step = 0; step < 20; step++) {
    assert.deepEqual(fly(60, climb, 3), [["", 60]]);
    assert.deepEqual(fly(25, { fpm: 0 }, 3), [["", 25]]);
  }

  // Around the limit it changes once at most: amber 0.2 gal below it,
  // for longer than a minute, and gone with more than 5.27 gal alone.
  fly = flight();
  fly(200, climb, 6);
  fly(60, level, 6);
  const swing = (mid, by, seconds) => {
    const told = [];
    for (let s = 0; s < seconds; s++) {
      const left = mid + by * Math.sin((2 * Math.PI * s) / 50);
      const [[now]] = fly(1, {}, left);
      if (told[told.length - 1] !== now) {
        told.push(now);
      }
    }
    return told;
  };
  assert.deepEqual(swing(5.05, 0.2, 600), [""]);
  assert.deepEqual(swing(4.7, 0.2, 200), ["", WARN]);
  assert.deepEqual(swing(5, 0.2, 600), [WARN]);
  assert.deepEqual(swing(5.6, 0.2, 200), [WARN, ""]);

  // Kept with the route saved again in flight, but gone with another
  // there is enough for, and with one without a burn planned.
  fly(100, level, 4);
  assert.deepEqual(fly(10, level, 4, plan("again")), [[WARN, 10]]);
  assert.equal(fly(10, level, 9, plan("nearer")).at(-1)[0], "");
  fly(100, level, 4);
  assert.deepEqual(fly(10, level, 4, plan("bare", { performance: null })), [
    ["", 10],
  ]);
});
