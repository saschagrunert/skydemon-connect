// Unit tests of the Direct-To the route plugin keeps as it loads a route
// in flight: see load.js. The loads themselves are in the simulated
// flights, see direct.test.js there.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  load,
  simVar,
  plain,
  quietConsole,
  PLAN_FRAMEWORK,
} = require("./load.js");

const VOR = "VED    VORAA";
const OFF = "VED    OFFRT";

/** The plugin's scope, its console's lines in logged, in a sim of values. */
function plugin(values = {}) {
  const { console, logged } = quietConsole();
  const scope = load(
    "SkyDemonConnect/route-plugin.js",
    {
      console,
      SimVar: simVar(values),
      msfssdk: Object.assign(
        { registerPlugin: () => {}, AvionicsPlugin: class {} },
        PLAN_FRAMEWORK,
      ),
    },
    ["directToOf", "keepDirectTo", "loadedUsers"],
  );
  return Object.assign(scope, { logged });
}

const leg = (fixIcao, more) => ({
  leg: Object.assign({ type: 18, fixIcao }, more),
  flags: 0,
});

/** The three legs of a Direct-To to fixIcao, on course, if given. */
function direct(fixIcao, course) {
  const to =
    course === undefined
      ? // The heading the aircraft has, by the framework: no course set.
        { type: 7, course: 12 }
      : { type: 4, course };
  return [leg("", { type: 99 }), leg(""), leg(fixIcao, to)].map((def) =>
    Object.assign(def, { flags: 1 }),
  );
}

/**
 * An FMS with segments, each its legs, the leg at active the active one
 * of the primary flight plan, or off, the legs of a Direct-To off the
 * route, its last the active. calls holds the Direct-Tos made, each with
 * isAdvancedVnav by then.
 */
function fms(segments, active, off) {
  const plan = {
    segments: () =>
      segments.map((legs, segmentIndex) => ({ segmentIndex, legs })).values(),
    legs: () => segments.flat().values(),
    activeLateralLeg: active,
  };
  const calls = [];
  const f = {
    calls,
    isAdvancedVnav: false,
    getPrimaryFlightPlan: () => plan,
    createDirectToExisting: (...args) =>
      calls.push(["existing", ...args, f.isAdvancedVnav]),
    createDirectToRandom: (...args) =>
      calls.push(["random", ...args, f.isAdvancedVnav]),
    flightPlanner: {
      activePlanIndex: off ? 1 : 0,
      getActiveFlightPlan: () =>
        off ? { legs: () => off.values(), activeLateralLeg: 2 } : plan,
    },
  };
  return f;
}

const A = leg("AED    EDAA ");
const B = leg("AED    EDBB ");
const W = leg("WED    MIKEX");
const V = leg(VOR);

test("directToOf: the Direct-To active, with the course the pilot set", () => {
  const s = plugin();
  const on = (f) => plain(s.directToOf(f));
  const found = { icao: VOR, at: null, again: 0, offRoute: false };
  assert.deepEqual(on(fms([[A], [V, ...direct(VOR, 77), W], [B]], 4)), {
    ...found,
    course: 77,
  });
  // Without, its leg has the heading: none to keep.
  assert.equal(
    s.directToOf(fms([[A], [V, ...direct(VOR), W], [B]], 4)).course,
    undefined,
  );
  // Of a point the route comes to again, how often it does, holds aside.
  const hold = leg(VOR, { type: 14 });
  assert.equal(
    on(fms([[A], [V, ...direct(VOR), W, V, hold], [B]], 4)).again,
    1,
  );
  assert.deepEqual(on(fms([[A], [W], [B]], 1, direct(OFF, 120))), {
    icao: OFF,
    course: 120,
    at: null,
    again: 0,
    offRoute: true,
  });
});

test("directToOf: in OBS mode, its course", () => {
  const f = fms([[A], [V, ...direct(VOR, 77), W], [B]], 4);
  const course = (obs) =>
    plugin({ "GPS OBS ACTIVE": 1, "GPS OBS VALUE": obs }).directToOf(f).course;
  assert.equal(course(120), 120);
  assert.equal(course(0), 360);
});

// At 50 N 8 E, the end of a Direct-To from the south-west, whose path
// turns there from the south before.
const PATH = {
  endLat: 50,
  endLon: 8,
  flightPath: [
    { startLat: 49.8, startLon: 7.6 },
    { startLat: 49.9, startLon: 7.8 },
  ],
};

test("directToOf: none once flown past its point", () => {
  const at = (lat, lon, course, more) => {
    const values = Object.assign(
      { "PLANE LATITUDE": lat, "PLANE LONGITUDE": lon },
      more,
    );
    const legs = direct(VOR, course);
    legs[2].calculated = PATH;
    // On the route, the last leg, and off it.
    const kept = [
      fms([[A], [], [V, ...legs]], 4),
      fms([[A], [W], [B]], 1, legs),
    ].map((f) => plugin(values).directToOf(f) !== null);
    assert.equal(kept[0], kept[1]);
    return kept[0];
  };
  assert.equal(at(49.95, 7.9), true);
  assert.equal(at(50.05, 8.1), false);
  // Off the path, but short of abeam, and past it.
  assert.equal(at(50.1, 7.8), true);
  assert.equal(at(50.1, 7.9), false);
  // By the course set, 090 true, not the path: 100 magnetic at 10 W.
  assert.equal(at(50.1, 7.99, 90), true);
  assert.equal(at(49.9, 8.01, 90), false);
  assert.equal(at(49.9, 7.99, 100, { MAGVAR: 350 }), true);
  assert.equal(at(50.1, 8.01, 100, { MAGVAR: 350 }), false);
  // As OBS mode's course, against the path.
  const obs = { "GPS OBS ACTIVE": 1, "GPS OBS VALUE": 270 };
  assert.equal(at(50.05, 8.1, undefined, obs), true);
  assert.equal(at(49.95, 7.9, undefined, obs), false);
});

test("directToOf: not the G3X Touch's own to a plan's first point", () => {
  const s = plugin();
  const icao = "AED    EDAA ";
  const own = fms([[A, ...direct(icao)], [W], [B]], 3);
  assert.equal(s.directToOf(own, true), null);
  // Another avionics', the pilot's by the course, one to a later point, to
  // the only one of the plan, which the G3X Touch makes of one off the
  // route, and to the first airport as the last point.
  assert.equal(s.directToOf(own, false).icao, icao);
  for (const f of [
    fms([[A, ...direct(icao, 77)], [W], [B]], 3),
    fms([[W], [A, ...direct(icao)], [B]], 4),
    fms([[A, ...direct(icao)], [], []], 3),
    fms([[A], [W], [A, ...direct(icao)]], 5),
  ]) {
    assert.equal(s.directToOf(f, true).icao, icao);
  }
});

test("directToOf: none", () => {
  const s = plugin();
  // Flown past it, on to the leg after.
  assert.equal(s.directToOf(fms([[A], [V, ...direct(VOR), W], [B]], 5)), null);
  assert.equal(s.directToOf(fms([[]], 0)), null);
  // An older framework, without a flight planner or without flags.
  assert.equal(s.directToOf({}), null);
  assert.equal(s.directToOf({ flightPlanner: {} }), null);
  const plain = direct(VOR).map(({ leg: l }) => ({ leg: l }));
  assert.equal(s.directToOf(fms([[A], [V, ...plain], [B]], 4)), null);
  assert.deepEqual(s.logged.error, []);
  const broken = fms([[A]], 0);
  broken.flightPlanner.getActiveFlightPlan = () => {
    throw new Error("no plan");
  };
  assert.equal(s.directToOf(broken), null);
  assert.deepEqual(s.logged.error, [
    "[SkyDemonConnect] Direct-To not read: no plan",
  ]);
});

const TO_VOR = {
  icao: VOR,
  course: 77,
  at: null,
  again: 0,
  offRoute: false,
};

test("keepDirectTo: to the point's leg in the new flight plan, without a vertical one", () => {
  const s = plugin();
  const f = fms([[A], [W, V], [B]], 1);
  assert.equal(s.keepDirectTo(f, TO_VOR, { legs: [] }), true);
  assert.deepEqual(f.calls, [["existing", 1, 1, 77, true]]);
  assert.equal(f.isAdvancedVnav, false);

  // One off the route before, whose point the new one has.
  const off = fms([[A], [V], [B]], 1);
  s.keepDirectTo(off, { ...TO_VOR, offRoute: true }, { legs: [] });
  assert.deepEqual(off.calls, [["existing", 1, 0, 77, true]]);

  // One the loader made: its legs are none of the route's.
  const made = fms([[A], [V, ...direct(VOR), W], [B]], 4);
  s.keepDirectTo(made, TO_VOR, { legs: [] });
  assert.deepEqual(made.calls, [["existing", 1, 0, 77, true]]);
});

test("keepDirectTo: a point the route comes to twice", () => {
  const s = plugin();
  for (const [again, at] of [
    [0, 2],
    [1, 0],
    // Fewer than before: the first.
    [2, 0],
  ]) {
    const f = fms([[A], [V, W, V], [B]], 1);
    s.keepDirectTo(f, { ...TO_VOR, again }, { legs: [] });
    assert.deepEqual(f.calls, [["existing", 1, at, 77, true]]);
  }
});

test("keepDirectTo: a user waypoint by where it is, as each load names it anew", () => {
  const s = plugin();
  const first = "USD    VRP01";
  const second = "USD    VRP02";
  s.loadedUsers.set(second, { icao: second, lat: 50, lon: 7.5 });
  const legs = [leg(first), leg(second)];
  const to = s.directToOf(fms([[A], [...legs, ...direct(second)], [B]], 5));
  assert.deepEqual(plain(to.at), { lat: 50, lon: 7.5 });

  const point = (icao, lat, lon) => ({ lat, lon, userFac: { icao } });
  // It is VRP01 now, and VRP02 another point.
  const plan = { legs: [point(first, 50, 7.5), point(second, 50, 7.8)] };
  const f = fms([[A], legs, [B]], 1);
  assert.equal(s.keepDirectTo(f, to, plan), true);
  assert.deepEqual(f.calls, [["existing", 1, 0, undefined, true]]);

  // Moved by 200 m, it is gone, also one off the route: its waypoint is.
  const gone = { legs: [point(second, 50.0018, 7.5)] };
  for (const offRoute of [false, true]) {
    const g = fms([[A], [leg(second)], [B]], 1);
    assert.equal(s.keepDirectTo(g, { ...to, offRoute }, gone), false);
    assert.deepEqual(g.calls, []);
  }
});

test("directToOf: a user waypoint the route comes to again, under another name, counts by where it is", () => {
  const s = plugin();
  // Out by VRP01 and back over it, as VRP03, VRP02 between them.
  const [out, far, back] = ["01", "02", "03"].map((n) => "USD    VRP" + n);
  for (const [icao, lon] of [
    [out, 7.5],
    [far, 7.8],
    [back, 7.5],
  ]) {
    s.loadedUsers.set(icao, { icao, lat: 50, lon });
  }
  const again = (to, ...later) =>
    s.directToOf(fms([[A], [leg(to), ...direct(to), ...later], [B]], 4)).again;
  assert.equal(again(out, leg(far), leg(back)), 1);
  assert.equal(again(back), 0);
  assert.equal(again(far, leg(back)), 0);
  // One of the sim's there too is another point.
  assert.equal(again(out, leg(far), V), 0);
});

test("keepDirectTo: without the point, only one off the route", () => {
  const s = plugin();
  const f = fms([[A], [W], [B]], 1);
  assert.equal(s.keepDirectTo(f, null, { legs: [] }), false);
  assert.equal(s.keepDirectTo(f, TO_VOR, { legs: [] }), false);
  assert.deepEqual(f.calls, []);
  const off = { ...TO_VOR, icao: OFF, offRoute: true };
  assert.equal(s.keepDirectTo(f, off, { legs: [] }), true);
  assert.deepEqual(f.calls, [["random", OFF, 77, false]]);
});

test("keepDirectTo: one the avionics refuse", () => {
  const s = plugin();
  const f = fms([[A], [V], [B]], 1);
  f.createDirectToExisting = () => {
    throw new Error("no leg");
  };
  assert.equal(s.keepDirectTo(f, TO_VOR, { legs: [] }), false);
  assert.equal(f.isAdvancedVnav, false);
  assert.deepEqual(s.logged.error, [
    "[SkyDemonConnect] Direct-To not kept: no leg",
  ]);
});
