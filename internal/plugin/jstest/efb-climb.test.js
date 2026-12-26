// Unit tests of the climb and the descent in the EFB app's planned time and
// fuel, held to those of internal/webplan, and in what it estimates in
// flight: see climb.js and the Tracker's ahead. See load.js and
// efb-helpers.js.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const { plain } = require("./load.js");
const { app } = require("./efb-helpers.js");

const L = 3.785411784;

/** A file of internal/webplan's test data. */
const planner = (name) =>
  JSON.parse(
    fs.readFileSync(
      path.join(__dirname, "..", "..", "webplan", "testdata", name),
      "utf8",
    ),
  );
const { performances, flights } = planner("pilotlog.json");
const DA40 = performances["D-EXXX 65 %"];
const FIELDS = [197, 384];

const scope = app();
const { alternateOf, legsOf, levelChanges, rhumbLine, slopesOf, wayOn } = scope;
const NM_PER_DEGREE = rhumbLine({ lat: 50, lon: 8 }, { lat: 51, lon: 8 }).nm;

/** performance without figures of a climb, a descent or both. */
const without = (performance, ...keys) =>
  Object.assign({}, performance, ...keys.map((key) => ({ [key]: 0 })));
const CRUISE_ALONE = without(DA40, "climbFpm", "descentFpm");

/** nm on from p along track. */
function onward(p, track, nm) {
  const by = (track * Math.PI) / 180;
  const lat = p.lat + (nm / NM_PER_DEGREE) * Math.cos(by);
  const wide = Math.cos((p.lat * Math.PI) / 180);
  return { lat, lon: p.lon + ((nm / NM_PER_DEGREE) * Math.sin(by)) / wide };
}

/**
 * A route of legs, [NM, altitude, whether that is changed to from the leg's
 * start, true track, north without].
 */
function routeOf(legs, performance, more) {
  const points = [{ lat: 50, lon: 8, levelFt: 0 }];
  legs.forEach(([nm, levelFt, levelAtEnd = false, track = 0], i) =>
    points.push(
      Object.assign(onward(points[i], track, nm), { levelFt, levelAtEnd }),
    ),
  );
  return Object.assign({ id: "r", fuelUnit: "L", points, performance }, more);
}

/** legsOf of route between fields of the elevations. */
const planned = (route, [fromFt, toFt] = FIELDS) =>
  legsOf(
    route,
    route.points.map(() => null),
    null,
    { fromFt, toFt },
  );

/** The minutes and the litres over each point of legs. */
const over = ({ legs }) =>
  legs.reduce(
    (all, leg) => {
      const last = all[all.length - 1];
      return all.concat([[last[0] + leg.sec / 60, last[1] + leg.fuel]]);
    },
    [[0, 0]],
  );
const tenths = (...values) => values.map((v) => v.toFixed(1)).join("/");
const total = (legs) => tenths(legs.sec / 60, legs.fuel);

const EDFE = [
  [7, 4500],
  [24, 4500],
  [37, 4500],
  [6, 4500],
];

test("legsOf: the time and the fuel over each point are the planner's", () => {
  for (const f of flights) {
    const route = {
      points: f.points,
      performance: performances[f.performance],
    };
    over(planned(route, f.elevations)).forEach(([min, fuel], i) => {
      const what = f.name + " in " + f.performance + ", point " + i;
      const off = Math.max(
        Math.abs(min - f.min[i]),
        Math.abs(fuel - f.fuel[i]),
      );
      // The planner adds up steps of 10 ft.
      assert.ok(
        off < 0.1 + min / 1000,
        what + ": " + min + " min, " + fuel + " L",
      );
    });
  }
});

/** The altitude and the minutes of path, see legsOf, nm along. */
function at(path, nm) {
  const found = path.findIndex(([to], i) => i > 0 && to >= nm);
  const next = found < 0 ? path.length - 1 : found;
  const [a, b] = [path[next - 1], path[next]];
  const share = b[0] > a[0] ? (nm - a[0]) / (b[0] - a[0]) : 1;
  return {
    ft: a[1] + share * (b[1] - a[1]),
    min: (a[2] + share * (b[2] - a[2])) / 60,
  };
}

test("legsOf: the climbs and descents begin and end where the planner's do", () => {
  let turns = 0;
  for (const f of flights) {
    const performance = performances[f.performance];
    const what = f.name + " in " + f.performance;
    const { path } = planned({ points: f.points, performance }, f.elevations);
    const slopes = slopesOf(performance);
    if (!slopes || !slopes.climbs || !slopes.descends) {
      assert.equal(path, null, what);
      continue;
    }
    for (const [nm, ft, min] of f.corners) {
      const mine = at(path, nm);
      assert.ok(
        Math.abs(mine.ft - ft) < 30 && Math.abs(mine.min - min) < 0.2,
        what + ", " + nm + " NM: " + JSON.stringify(mine) + ", " + [ft, min],
      );
    }
    // And no others, but where a climb or a descent goes on at another rate.
    for (const [nm, ft] of path.slice(1, -1)) {
      const near = f.corners.some(
        (c) => Math.abs(c[0] - nm) < 0.2 && Math.abs(c[1] - ft) < 30,
      );
      const next = f.corners.findIndex((c) => c[0] > nm);
      const from = next > 0 ? f.corners[next - 1][1] : ft;
      const goesOn = next > 0 && (ft - from) * (f.corners[next][1] - ft) > 0;
      assert.ok(near || goesOn, what + ": " + [nm, ft]);
      turns++;
    }
  }
  assert.ok(turns > 50, String(turns));
});

test("legsOf: the figures of the planner's design, as rounded there", () => {
  const whole = (v) => Math.floor(v + 0.5);
  const tenth = (v) => Math.round(v * 10) / 10;
  for (const r of planner("golden.json")) {
    for (const f of r.flights) {
      const legs = r.nm.map((nm, i) => [nm, f.levels[i], true]);
      const performance = performances[f.aircraft + " " + f.power];
      const at = over(planned(routeOf(legs, performance), r.elevations));
      const usable = tenth(r.usable[f.aircraft]);
      const what = [r.name, f.aircraft, f.power, f.levels].join();
      assert.deepEqual(
        at.map(([min]) => whole(min)),
        f.over.min,
        what,
      );
      assert.deepEqual(
        at.map(([, fuel]) => tenth(usable - tenth(fuel))),
        f.over.left,
        what,
      );
    }
  }
});

test("legsOf: climb and descent count as far as SkyDemon has figures of them", () => {
  for (const [keys, want] of [
    [[], "41.4/13.1"],
    [["climbBurn"], "41.4/13.1"],
    [["climbBurnCeiling"], "41.4/13.1"],
    [["climbFpm"], "38.5/10.5"],
    [["climbKias"], "38.5/10.5"],
    [["climbBurn", "climbBurnCeiling"], "38.5/10.5"],
    [["descentFpm"], "41.7/13.4"],
    [["descentKias"], "41.7/13.4"],
    [["descentBurn"], "41.7/13.4"],
    [["climbFpm", "descentFpm"], "38.8/10.8"],
  ]) {
    const route = routeOf(EDFE, without(DA40, ...keys));
    assert.equal(total(planned(route)), want, "without " + keys);
  }

  // The second climbs on, the third starts the descent.
  const now = plain(planned(routeOf(EDFE, DA40)).legs);
  assert.deepEqual(
    now.map((leg) => tenths(leg.sec / 60, leg.fuel)),
    ["5.6/2.7", "13.6/4.4", "19.3/5.3", "3.0/0.7"],
  );
  // Without either each is as long as it takes at its airspeed, to the
  // digit.
  for (const leg of planned(routeOf(EDFE, CRUISE_ALONE)).legs) {
    assert.equal(leg.sec, (leg.nm / leg.kt) * 3600);
    assert.equal(leg.fuel, (scope.cruiseAt(DA40, 4500).burn * leg.sec) / 3600);
    assert.equal(leg.cruiseSec, leg.sec);
    assert.equal(leg.climbSec, 0);
  }
  // Nor has one without an altitude another's then, which would change its
  // airspeed.
  const gaps = [
    [20, 6500],
    [20, 0],
  ];
  const kts = (performance) =>
    planned(routeOf(gaps, performance)).legs.map((leg) => leg.kt);
  assert.equal(kts(DA40)[0], kts(DA40)[1]);
  assert.ok(kts(CRUISE_ALONE)[0] > kts(CRUISE_ALONE)[1]);

  // Without a cruise there is no time, without its burn no fuel.
  const none = planned(routeOf(EDFE, Object.assign({}, DA40, { entries: [] })));
  assert.deepEqual([none.sec, none.fuel], [null, null]);
  const entries = [{ levelFt: 0, kt: 100, burn: 0 }];
  const dry = planned(routeOf(EDFE, Object.assign({}, DA40, { entries })));
  assert.ok(dry.sec > 0);
  assert.equal(dry.fuel, null);
});

test("legsOf: a circuit of no way takes nothing, and a short way gets as high as it can", () => {
  const circuit = planned(routeOf([[0, 1500]], DA40));
  assert.deepEqual([circuit.sec, circuit.fuel], [0, 0]);
  assert.equal(
    total(planned(routeOf([[18, 4500]], DA40), [197, 0])),
    "11.7/4.6",
  );
  // The true airspeed shown is that at the altitude planned all the same.
  const kt = (legs) => planned(routeOf(legs, DA40)).legs[0].kt;
  assert.equal(kt([[18, 9500]]), kt([[90, 9500]]));
  // One above its ceiling, e.g. as SkyDemon has it, doesn't come down to it.
  const level = { nm: 300, levelFt: DA40.ceilingFt + 1000 };
  const from = (ft) => levelChanges(slopesOf(DA40), [level], ft, 0)[0].heldFt;
  assert.equal(from(level.levelFt - 500), level.levelFt - 500);
  assert.equal(from(4500), DA40.ceilingFt);
});

test("legsOf: the fields' elevations are those of the sim's airports, unknown ones the sea's", () => {
  const route = routeOf(EDFE, DA40);
  const airport = (altitude, runway) => ({
    icao: "A      EDAA ",
    altitude,
    runways: [{ elevation: runway }],
  });
  const facs = (first, last) => [first, null, null, null, last];
  const FT = 0.3048;
  for (const [ends, fromFt, toFt, want] of [
    [[airport(197 * FT, 0), airport(0, 384 * FT)], 197, 384, "41.4/13.1"],
    [[null, null], 0, 0, "41.5/13.2"],
    [[{ icao: "WED    ALFA " }, airport()], 0, 0, "41.5/13.2"],
  ]) {
    const legs = legsOf(route, facs(...ends));
    assert.deepEqual([legs.fromFt, legs.toFt], [fromFt, toFt]);
    assert.equal(total(legs), want);
  }
});

test("wayOn: to the alternate the climb from 1,000 ft above the destination counts, and the descent back to that", () => {
  /** The litres to an alternate nm on, at levelFt. */
  const litres = (performance, nm, levelFt) => {
    const way = wayOn(performance, { nm, levelFt }, FIELDS[1]);
    const cruise = scope.cruiseAt(performance, way.levelFt);
    return (way.fuel + (cruise.burn * way.nm) / cruise.kt).toFixed(1);
  };
  for (const [nm, levelFt, want, before] of [
    [20, 4500, "4.5", "2.9"],
    // Too near to get so high.
    [20, 9500, "4.8", "2.8"],
    [8, 4500, "1.9", "1.2"],
    // At 1,000 ft above the destination, below it and without an altitude.
    [20, 1384, "3.0", "3.0"],
    [20, 1000, "3.0", "3.0"],
    [20, 0, "3.0", "3.0"],
    [0, 4500, "0.0", "0.0"],
  ]) {
    const what = nm + " NM at " + levelFt + " ft";
    assert.equal(litres(DA40, nm, levelFt), want, what);
    assert.equal(litres(CRUISE_ALONE, nm, levelFt), before, what);
    assert.equal(litres(without(DA40, "climbFpm"), nm, levelFt), before, what);
  }
  assert.equal(litres(without(DA40, "descentFpm"), 20, 4500), "4.9");
});

test("alternateOf: the fuel planned to be left there has the climb and the descent, from the destination's elevation", () => {
  const legs = [[74, 4500]];
  const end = routeOf(legs).points[1];
  /** The litres to an alternate 20 NM on, at 4,500 ft, from toFt. */
  const litres = (figures, toFt) => {
    const performance = without(figures, "taxiFuel");
    const alternate = Object.assign(onward(end, 0, 20), { levelFt: 4500 });
    const loads = [{ name: "Fuel", fuel: true, amount: 100 }];
    const route = routeOf(legs, performance, { alternate, loads });
    const details = { route, legs: planned(route, [FIELDS[0], toFt]) };
    return 100 - details.legs.fuel - alternateOf(details).fuel;
  };
  assert.equal(litres(DA40, FIELDS[1]).toFixed(1), "4.5");
  assert.equal(litres(CRUISE_ALONE, FIELDS[1]).toFixed(1), "2.9");
  assert.ok(litres(DA40, 3000) < litres(DA40, FIELDS[1]) - 0.5);
});

/**
 * Flies route between FIELDS at the altitudes goal gives, for the NM flown,
 * the NM to go, the leg flown, from 0, and the seconds since the takeoff,
 * and down in time to 1,000 ft above the destination. The aircraft climbs,
 * descends and cruises as the performance real has it, but its cruise is
 * fast times as fast and burns thirst times as much, and it goes up and
 * down in waves, [feet, seconds], once it was as high as goal. change has
 * these, the wind, [from, knots], the fuel at the start in litres, the
 * altitude from which it climbs, more of the sim's values, an approach: by
 * the NM to go the altitude and the airspeed it is flown at, null before,
 * anew, the second the page starts anew at, and paused, the one the sim is
 * paused at and for how many, and follows, the route the page follows where
 * the aircraft flies another. Returns what the page said each
 * second: min, the minutes from the takeoff to the destination, left, the
 * litres there, next, the seconds to go to the next point, of index leg,
 * beyond, the litres at the alternate, asNow, those at the destination if
 * flown on as then, and low and there, what it warned of the fuel at the
 * destination and there; and the minutes and the litres it was in the end,
 * with the tracker, tick and the sim's values state.
 */
function flown(route, goal, change) {
  const { real, wind, fast, thirst, fuel, from, sim, ...how } = Object.assign(
    { real: DA40, wind: [0, 0], fast: 1, thirst: 1, fuel: 100, from: 197 },
    change,
  );
  const { waves, approach, anew, paused = [NaN, 0] } = how;
  const { follows = route } = how;
  const RAD = Math.PI / 180;
  const { points } = route;
  const endFt = FIELDS[1] + 1000;
  const state = {
    "E:ZULU TIME": 0,
    "GROUND VELOCITY": 5,
    "SIM ON GROUND": 1,
    "NUMBER OF ENGINES": 1,
    "ENG COMBUSTION:1": 1,
    "ENG FUEL FLOW GPH:1": 3,
    "FUEL TOTAL QUANTITY": fuel / L,
    "FUEL WEIGHT PER GALLON": 6,
    "PLANE LATITUDE": points[0].lat,
    "PLANE LONGITUDE": points[0].lon,
    "PLANE ALTITUDE": from,
    "GPS GROUND TRUE TRACK": rhumbLine(points[0], points[1]).track,
    "AMBIENT WIND DIRECTION": wind[0],
    "AMBIENT WIND VELOCITY": wind[1],
    ...sim,
  };
  const start = () => new scope.Tracker((name) => state[name] || 0);
  let tracker = start();
  const fields = { fromFt: FIELDS[0], toFt: FIELDS[1] };
  const tick = () => {
    state["E:ZULU TIME"]++;
    return tracker.tick(follows, null, undefined, fields).live;
  };
  tick();
  tick();

  const said = [];
  let [at] = points;
  let tas = 50;
  let ft = from;
  let done = 0;
  let s = 0;
  let level = 0;
  for (let leg = 0; leg < points.length - 1; s++) {
    const way = rhumbLine(at, points[leg + 1]);
    const rest = points
      .slice(leg + 2)
      .reduce((nm, p, i) => nm + rhumbLine(points[leg + 1 + i], p).nm, way.nm);
    const down = (ft - endFt) / real.descentFpm;
    const goes =
      rest <= (down * real.descentKias * (1 + 1e-5 * (ft + endFt))) / 60;
    const to = goes ? endFt : goal(done, rest, leg, s);
    const cruise = scope.cruiseAt(real, ft);
    let kt = cruise.kt * fast;
    let burn = cruise.burn * thirst;
    let fpm = 0;
    level = level || (to <= ft + 5 ? s : 0);
    const near = approach ? approach(rest) : null;
    if (near) {
      fpm = Math.max(-real.descentFpm, Math.min(0, (near[0] - ft) * 60));
      kt = near[1];
      burn = fpm < 0 ? real.descentBurn : (burn * kt) / cruise.kt;
    } else if (waves && level > 0 && !goes) {
      const each = (2 * Math.PI) / waves[1];
      fpm = 60 * waves[0] * each * Math.cos(each * (s - level));
      kt -= fpm / 100;
    } else if (to > ft + 5) {
      const less = real.climbFpm - real.climbFpmCeiling;
      fpm = real.climbFpm - (less * ft) / real.ceilingFt;
      kt = real.climbKias * (1 + 2e-5 * ft);
      burn = real.climbBurn;
    } else if (to < ft - 5) {
      fpm = -real.descentFpm;
      kt = real.descentKias * (1 + 2e-5 * ft);
      burn = real.descentBurn;
    }
    ft += fpm / 60;
    tas += Math.max(-1, Math.min(0.4, kt - tas));
    let track = state["GPS GROUND TRUE TRACK"];
    const turn = ((way.track - track + 540) % 360) - 180;
    track = (track + Math.max(-3, Math.min(3, turn)) + 360) % 360;
    const by = (wind[0] - track) * RAD;
    const across = wind[1] * Math.sin(by);
    const gs = Math.sqrt(tas * tas - across * across) - wind[1] * Math.cos(by);
    const nm = gs / 3600;
    at = onward(at, track, nm);
    done += nm;
    Object.assign(state, {
      "SIM ON GROUND": 0,
      "PLANE ALT ABOVE GROUND": 1000,
      "GROUND VELOCITY": gs,
      "AIRSPEED TRUE": tas,
      "VERTICAL SPEED": fpm,
      "ENG FUEL FLOW GPH:1": burn / L,
      "PLANE ALTITUDE": ft,
      "PLANE LATITUDE": at.lat,
      "PLANE LONGITUDE": at.lon,
      "GPS GROUND TRUE TRACK": track,
    });
    state["FUEL TOTAL QUANTITY"] -= burn / L / 3600;
    tracker = s === anew ? start() : tracker;
    const live = tick();
    for (let i = 0; s === paused[0] && i < paused[1]; i++) {
      tick();
    }
    const end = live.at[live.at.length - 1];
    const { to: straight = null } = live.alternate || {};
    said.push({
      min: (s + end.ete) / 60,
      left: end.fuel * L,
      next: live.at[live.legIndex].ete,
      leg: live.legIndex,
      beyond: live.alternate ? live.alternate.fuel * L : NaN,
      asNow: tracker.asNow * L,
      low: live.low,
      there: live.alternate ? live.alternate.low : "",
      diverts: !!straight,
      minBeyond: straight ? (s + straight.ete) / 60 : NaN,
    });
    if (way.nm < 0.3) {
      leg++;
    }
  }
  const left = state["FUEL TOTAL QUANTITY"] * L;
  return { said, min: s / 60, left, tracker, tick, state };
}

// How far off min and left are, each of all seconds from one on but the last
// minute, and by how much they move within a minute, at most.
const last = ({ said }) => said.length - 60;
function worst(f, from) {
  const seconds = f.said.slice(from, last(f));
  const most = (of) => Math.max(...seconds.map(of).map(Math.abs));
  const moves = (key) => (x, i) => f.said[from + i + 60][key] - x[key];
  return {
    late: most((x) => x.min - f.min),
    short: most((x) => x.left - f.left),
    movedMin: most(moves("min")),
    movedL: most(moves("left")),
  };
}

const ONE_LEG = [[73, 4500]];
const STEP = (atStart, up = 6500, low = 2500) => [
  [15, low, false, 125],
  [30, low, false, 125],
  [40, up, atStart, 140],
  [6, up, false, 120],
];

test("Tracker: the time at the destination and the fuel there are right from the takeoff on, and don't jump", () => {
  const as = (ft) => () => ft;
  const slow = Object.assign({}, DA40, {
    climbKias: 90,
    climbFpm: 420,
    climbFpmCeiling: 82,
  });
  const slowDown = Object.assign({}, DA40, { descentKias: 85 });
  const turned = EDFE.map(([nm, ft], i) => [
    nm,
    ft,
    false,
    [125, 125, 40, 120][i],
  ]);
  // The most each is off and moves by within a minute, in minutes and litres.
  for (const [name, [min, litres], legs, goal, change, plan = DA40] of [
    ["as planned", [1, 0.3], EDFE, as(4500)],
    ["in the wind", [1.3, 0.4], turned, as(4500), { wind: [125, 25] }],
    ["on one long leg", [1, 0.3], ONE_LEG, as(4500)],
    ["on a longer one", [1.5, 0.5], [[150, 8500]], as(8500)],
    [
      "in a downdraught in the climb",
      [2, 1.2],
      ONE_LEG,
      (nm, on, leg, s) => (s > 240 && s < 260 ? 1500 : 4500),
    ],
    [
      "over a cloud and down again",
      [1.5, 1.1],
      ONE_LEG,
      (nm, on, leg, s) => (s > 1270 && s < 1370 ? 4850 : 4500),
    ],
    [
      "a little up and down again",
      [1.7, 1],
      ONE_LEG,
      (nm, on, leg, s) => (s > 1270 && s < 1370 ? 4700 : 4500),
    ],
    ["from 3,000 ft", [1, 0.4], EDFE, as(4500), { from: 3000 }],
    [
      // The climb counts from the point on, also before it is seen.
      "up from a leg's start",
      [1.2, 0.4],
      STEP(true),
      (nm, on, leg) => (leg > 1 ? 6500 : 2500),
    ],
    [
      "up before a leg",
      [1.2, 0.8],
      STEP(false),
      (nm) => (nm > 31.5 ? 6500 : 2500),
    ],
    [
      "up 21 NM too early",
      [1.8, 1.2],
      STEP(true),
      (nm) => (nm > 24 ? 6500 : 2500),
    ],
    [
      "down from a leg's start",
      [0.9, 0.6],
      STEP(true, 3500, 6500),
      (nm, on, leg) => (leg > 1 ? 3500 : 6500),
    ],
    [
      "down before a leg",
      [1, 0.7],
      STEP(false, 3500, 6500),
      (nm) => (nm > 39 ? 3500 : 6500),
    ],
    [
      "down 25 NM before the end",
      [1, 0.3],
      EDFE,
      (nm, on) => (on < 25 ? 2500 : 4500),
    ],
    [
      // The rest counts as flown that slow too, as on an approach.
      "down at 85 kt far before the end",
      [4.4, 1.2],
      EDFE,
      (nm, on) => (on < 40 ? 2500 : 4500),
      { real: slowDown },
      slowDown,
    ],
    [
      "level for 2 minutes in the climb",
      [2.1, 0.5],
      EDFE,
      (nm, on, leg, s) => (s > 210 && s < 330 ? 2000 : 4500),
    ],
    ["2,000 ft above the plan", [1, 1.2], EDFE, as(6500)],
    ["in a flat climb", [1, 0.5], EDFE, as(4500), { real: slow }],
  ]) {
    const f = flown(routeOf(legs, plan), goal, change);
    const off = worst(f, 30);
    const what = name + ": " + JSON.stringify(off);
    assert.ok(off.late < min && off.short < litres, what);
    assert.ok(off.movedMin < min && off.movedL < litres, what);
  }
});

test("Tracker: a climb above the ceiling SkyDemon has takes no time and no fuel, not less than none", () => {
  for (const [climbFpmCeiling, high, low] of [
    [100, 6500, 4500],
    // Also from above it.
    [0, 6500, 5500],
  ]) {
    const plan = Object.assign({}, DA40, { ceilingFt: 5000, climbFpmCeiling });
    const legs = [
      [45, high],
      [30, low, true],
      [45, high],
    ];
    const goal = (nm) => (nm < 45 || nm > 62 ? high : low);
    const { said, min, left } = flown(routeOf(legs, plan), goal);
    const down = said.findIndex((x) => x.leg > 1);
    said.slice(1200, down).forEach((x, i) => {
      const off = [x.min - min, x.left - left].map(Math.abs);
      const what = high + " ft at " + (1200 + i) + " s: " + off;
      assert.ok(Math.max(...off) < 1, what);
    });
  }
});

test("Tracker: an altitude the aircraft stays at counts, also after a bump, until it climbs on", () => {
  // Planned at 6,500 ft all the way.
  const legs = EDFE.map(([nm]) => [nm, 6500]);
  const bumps = (s) => (s < 900 || Math.floor(s / 420) % 2 ? 2500 : 2700);
  const fly = (goal, change) => flown(routeOf(legs, DA40), goal, change);
  const within = (f, from, most) => {
    const { late, short, movedMin, movedL } = worst(f, from);
    [late, short, movedMin, movedL].forEach((v, i, all) =>
      assert.ok(v < most[i], "from " + from + " s: " + all.join()),
    );
  };
  // The climb to 6,500 ft counts ever less as it stays at 2,500, and a bump
  // is the start of one for a moment.
  const low = () => 2500;
  within(fly(low), 480, [1, 0.8, 0.7, 0.7]);
  within(fly(low), 600, [0.2, 0.1, 0.1, 0.1]);
  // By hand too, up and down all the time.
  within(fly(low, { waves: [50, 90] }), 600, [0.4, 0.2, 0.2, 0.2]);
  within(fly(low, { waves: [110, 240] }), 600, [0.4, 0.2, 0.3, 0.2]);
  // The page started anew has it at once, as it has a climb. In its first
  // second it doesn't know yet which leg is flown.
  within(fly(low, { anew: 900 }), 901, [0.2, 0.1, 0.1, 0.1]);
  const up = () => 6500;
  within(fly(up, { anew: 200 }), 200, [0.6, 0.2, 0.7, 0.2]);
  const bumped = fly((nm, on, leg, s) => bumps(s));
  within(bumped, 480, [1.5, 1.2, 1.6, 1.4]);
  // Down early, and a little up again on the way in.
  const early = (nm, on) => (on < 12 ? 2000 : on < 25 ? 1800 : 5500);
  within(fly(early), 30, [0.7, 0.6, 0.7, 0.4]);
  // Another altitude later on is climbed to all the same.
  const again = routeOf(
    [
      [31, 6500],
      [10, 2500, true],
      [30, 6500, true],
      [6, 6500],
    ],
    DA40,
  );
  const third = (nm, on, leg) => (leg > 1 ? 6500 : 2500);
  within(flown(again, third), 480, [1, 0.8, 0.7, 0.7]);
  within(flown(again, third), 600, [0.3, 0.3, 0.4, 0.3]);
  // Climbed on after all, it counts within 2 minutes, as in a climb held up.
  const late = (nm, on, leg, s) => (s < 1500 ? 2500 : 6500);
  within(fly(late), 1620, [0.3, 0.2, 0.3, 0.2]);
  const heldUp = (nm, on, leg, s) => (s > 210 && s < 570 ? 2000 : 4500);
  within(flown(routeOf(ONE_LEG, DA40), heldUp), 30, [2, 1.2, 2.7, 2.2]);
  // Up again after a descent, it isn't taken to go on as slowly as it
  // climbs, nor as slowly as it flew before.
  const down = [
    [25, 4500],
    [20, 2500, true],
    [28, 4500, true],
  ];
  const between = (nm, on, leg) => (leg === 1 ? 2500 : 4500);
  within(flown(routeOf(down, DA40), between), 1200, [0.3, 0.2, 0.4, 0.2]);
  const cruise = (change, way = ONE_LEG) =>
    flown(routeOf(way, DA40), () => 4500, change);
  const far = [[90, 4500]];
  for (const [nm, from] of [
    [2, 1480],
    [12.5, 2040],
  ]) {
    const orbits = (on) => (on < 55 && on > 55 - nm ? [2900, 75] : null);
    within(cruise({ approach: orbits }, far), from, [1, 0.4, 0.7, 0.4]);
  }
  // Slower than planned, it is counted so once the climb is over, as is the
  // fuel burnt, also in waves, and later also as slow as no cruise is.
  within(cruise({ fast: 0.9 }), 750, [0.6, 0.2, 0.6, 0.2]);
  const thirsty = { thirst: 1.25, waves: [60, 60] };
  within(cruise(thirsty), 1200, [0.3, 0.3, 0.3, 0.2]);
  const slowly = { fast: 0.75, waves: [60, 90] };
  within(cruise(slowly, [[150, 4500]]), 1500, [2, 0.6, 1.3, 0.4]);
  // Flown higher than planned, a leg planned higher than the last is no climb.
  const steps = [
    [40, 3500],
    [60, 4500],
  ];
  const above = flown(routeOf(steps, DA40), () => 5500, { fast: 0.75 });
  within(above, 1300, [1.8, 0.6, 2.3, 0.7]);
  // Where SkyDemon has no burn of the cruise, the climb's isn't left out.
  const entries = DA40.entries.map((e) => Object.assign({}, e, { burn: 0 }));
  const dry = routeOf(ONE_LEG, Object.assign({}, DA40, { entries }));
  const burns = flown(dry, () => 4500);
  burns.said.slice(30, 480).forEach((x, i) => {
    const more = x.left - burns.left;
    assert.ok(more < 0.5, 30 + i + " s: " + more + " L too much");
  });

  // The next flight climbs again, and is as planned until it flew.
  const { tracker, state, tick } = bumped;
  const flying = () => {
    const { up, down, sunk, fast, thirst, net } = tracker;
    return [up, down, sunk, fast, thirst, net].join();
  };
  assert.notEqual(flying(), "1,0,0,1,1,150");
  state["SIM ON GROUND"] = 1;
  tick();
  assert.equal(flying(), "1,0,0,1,1,150");
});

test("Tracker: a dip, a climb far weaker than planned and a slower, thirstier cruise don't make the time and the fuel jump", () => {
  const weak = Object.assign({}, DA40, {
    climbFpm: 0.4 * DA40.climbFpm,
    climbFpmCeiling: 0.4 * DA40.climbFpmCeiling,
  });
  const dip = (nm, on, leg, s) => (s < 700 ? 4500 : s < 760 ? 4100 : 4380);
  for (const [name, legs, goal, change] of [
    // Slower than before the dip in the climb out of it, it didn't slow down
    // for the approach.
    [
      "a dip",
      [
        [40, 4500],
        [110, 4500],
      ],
      dip,
    ],
    // It climbs at less than CLIMB_FPM from 4,000 ft on, for a long time.
    ["a weak climb", [[150, 8000]], () => 8000, { real: weak }],
    // The cruise flown isn't known at once after 3 minutes.
    [
      "a slow cruise",
      [
        [50, 4500],
        [100, 4500],
      ],
      () => 4500,
      { fast: 0.92, thirst: 1.08 },
    ],
  ]) {
    const { said } = flown(routeOf(legs, DA40), goal, change);
    for (let i = 35; i < said.length - 60; i++) {
      const min = Math.abs(said[i].min - said[i - 5].min);
      const litres = Math.abs(said[i].left - said[i - 5].left);
      const what = name + " at " + i + " s: " + min + ", " + litres;
      assert.ok(min < 0.7 && litres < 0.7, what);
    }
  }
});

test("Tracker: a cruise far slower than planned counts until the aircraft climbs on, and then goes little by little", () => {
  /** No second from one on moves the time or the fuel much. */
  const calm = (what, f, from) =>
    f.said.slice(from, last(f)).forEach((x, i) => {
      const was = f.said[from + i - 1];
      const by = [x.min - was.min, x.left - was.left].map(Math.abs);
      const off = what + " at " + (from + i) + " s: " + by.join();
      // The time to the next point takes to another speed at once, see
      // PACE_OFF.
      assert.ok(by[0] < 3 && by[1] < 1, off);
    });
  const slow = { fast: 0.76 };
  // Kept low, a leg planned higher is no climb: it goes on as slowly.
  const steps = [
    [40, 4500],
    [40, 5500, true],
    [60, 5500],
  ];
  const kept = flown(routeOf(steps, DA40), () => 4500, slow);
  const point = kept.said.findIndex((x) => x.leg > 1);
  calm("kept", kept, point - 60);
  kept.said.slice(point, last(kept)).forEach((x, i) => {
    const min = Math.abs(x.min - kept.min);
    assert.ok(min < 2.5, i + " s after the point: " + min + " min off");
  });
  const goal = (nm) => (nm < 50 ? 4500 : 5500);
  const higher = flown(routeOf([[140, 4500]], DA40), goal, slow);
  calm("climbed on", higher, 1200);
});

test("Tracker: nothing is learnt of the cruise in a pause, nor its fuel flow from the climb's", () => {
  const legs = [
    [30, 4500],
    [120, 4500],
  ];
  const fly = (plan, change) =>
    flown(
      routeOf(legs, plan),
      () => 4500,
      Object.assign({ real: plan }, change),
    );
  // Half a minute after the climb it doesn't fly as fast as in cruise yet.
  const { said } = fly(DA40, { paused: [560, 900] });
  const by = [said[561].min - said[560].min, said[561].left - said[560].left];
  assert.ok(Math.abs(by[0]) < 1 && Math.abs(by[1]) < 0.4, by.join());

  const thirsty = Object.assign({}, DA40, {
    climbBurn: 60,
    climbBurnCeiling: 50,
  });
  const f = fly(thirsty, { fast: 0.97 });
  f.said.slice(660, last(f)).forEach((x, i) => {
    const litres = Math.abs(x.left - f.left);
    assert.ok(litres < 0.2, 660 + i + " s: " + litres + " L off");
  });
});

test("Tracker: the time to the next point runs down calmly in waves, also slower than planned, and the fuel doesn't jump", () => {
  for (const waves of [
    [50, 90],
    [60, 60],
    [100, 120],
  ]) {
    for (const legs of [EDFE, ONE_LEG]) {
      const change = { fast: 0.92, waves };
      const f = flown(routeOf(legs, DA40), () => 4500, change);
      f.said.slice(1, last(f)).forEach((x, i) => {
        const litres = Math.abs(x.left - f.said[i].left);
        assert.ok(litres < 0.6, waves.join() + ": " + litres + " L in 1 s");
      });
      // Once the climb is done and it had the time to get its speed.
      const from = 12 * 60;
      f.said.slice(from, last(f)).forEach((x, i) => {
        const [was, before] = [f.said[from + i - 1], f.said[from + i - 20]];
        const what = waves.join() + " at " + (from + i) + " s: ";
        if (x.leg === was.leg) {
          const more = x.next - was.next;
          assert.ok(more < 2, what + "up by " + more);
        }
        if (x.leg === before.leg) {
          const off = Math.abs(x.next + 20 - before.next);
          assert.ok(off < 15, what + off + " s in 20 s");
        }
      });
    }
  }
});

test("Tracker: slowed down for the approach, the time and the fuel are right down to the field", () => {
  const fast = Object.assign({}, DA40, {
    climbFpm: 1000,
    climbKias: 110,
    descentKias: 165,
    entries: DA40.entries.map((e) =>
      Object.assign({}, e, { kt: e.kt + 40, burn: e.burn * 2 }),
    ),
  });
  // By the NM to go the airspeed, from the NM out on at no more than the
  // height above the field, then down at 3 degrees.
  // The fast one burns less that slow than on the way down as planned.
  for (const [legs, out, above, kt, most, plan = DA40] of [
    [
      [
        [60, 4500],
        [20, 4500],
      ],
      18,
      2500,
      (nm) => (nm > 8 ? 90 : 75),
      0.2,
    ],
    [ONE_LEG, 8, 1000, () => 80, 0.2],
    [[[90, 8500]], 20, 2500, (nm) => (nm > 8 ? 110 : 90), 0.8, fast],
  ]) {
    const approach = (nm) =>
      nm < out ? [FIELDS[1] + Math.min(above, 318 * nm), kt(nm)] : null;
    const cruise = () => legs[0][1];
    const f = flown(routeOf(legs, plan), cruise, { real: plan, approach });
    const toGo = (minutes) => f.said.length - 60 * minutes;
    f.said.slice(toGo(4)).forEach((x, i) => {
      const what = out + " NM, " + (240 - i) + " s to go: ";
      const [min, litres] = [x.min - f.min, x.left - f.left];
      assert.ok(Math.abs(min) < 0.3, what + min + " min off");
      assert.ok(Math.abs(litres) < most, what + litres + " L off");
    });
    // The time to the next point doesn't jump as it slows down.
    for (let i = toGo(14); i < f.said.length; i++) {
      const [was, x] = [f.said[i - 1], f.said[i]];
      const more = x.next + 1 - was.next;
      assert.ok(x.leg !== was.leg || Math.abs(more) < 16, i + " s: " + more);
    }
  }
  // Nor 3 minutes after it levelled off, as that is its cruise from then on.
  const on = (nm) => (nm < 18 ? [2400, 85] : null);
  const { said } = flown(routeOf([[60, 3500]], DA40), () => 3500, {
    approach: on,
  });
  for (let i = said.length - 660; i < said.length; i++) {
    const [was, x] = [said[i - 1], said[i]];
    const more = Math.max(Math.abs(x.next + 1 - was.next), 0);
    assert.ok(more < 5, i + " s: " + more);
  }
  // A minute and a half later the leg after counts so too, also without
  // figures of the descent.
  const climbs = Object.assign(without(DA40, "descentFpm"), { descentKias: 0 });
  for (const plan of [DA40, climbs]) {
    const two = [
      [70, 4500],
      [10, 4500],
    ];
    const approach = (nm) => (nm < 14 ? [2900, 75] : null);
    const f = flown(routeOf(two, plan), () => 4500, { approach });
    const x = f.said[f.said.length - 530];
    assert.equal(x.leg, 1);
    assert.ok(Math.abs(x.min - f.min) < 0.5, x.min + ", not " + f.min);
  }
});

test("Tracker: the times and the fuel don't change as too little fuel is told", () => {
  // At the first level flight, here in the climb, and in one so slow that it
  // isn't the cruise as the aircraft climbs on.
  const goal = (nm, on, leg, s) => (s > 160 && s < 280 ? 2000 : 4500);
  const slowly = (on) => (on < 69 && on > 60 ? [2000, 80] : null);
  const more = { profile: { fuelUnusable: 4 } };
  for (const [legs, approach] of [[EDFE], [ONE_LEG], [ONE_LEG, slowly]]) {
    const [enough, little] = [100, 20].map((fuel) => {
      const route = routeOf(legs, DA40, more);
      return flown(route, goal, { fuel, approach }).said;
    });
    const from = little.findIndex((x) => x.low !== "");
    assert.ok(from > 160 && from < 300, "told at " + from + " s");
    assert.ok(enough.every((x) => x.low === ""));
    little.forEach((x, i) => {
      const min = Math.abs(x.min - enough[i].min);
      const fuel = Math.abs(x.left + 80 - enough[i].left);
      assert.ok(min < 0.5 && fuel < 0.2, i + " s: " + min + ", " + fuel);
    });
  }
});

test("Tracker: at the takeoff it says what is planned, also of a flight above the ceiling, and all is cruise where the sim has no altitude", () => {
  const low = Object.assign({}, DA40, {
    ceilingFt: 6000,
    entries: [
      { levelFt: 0, kt: 100, burn: 30 },
      { levelFt: 10000, kt: 140, burn: 15 },
    ],
  });
  for (const [performance, levelFt] of [
    [DA40, 4500],
    [low, 9500],
  ]) {
    const legs = [[90, levelFt]];
    const end = routeOf(legs).points[1];
    const alternate = Object.assign(onward(end, 0, 60), { levelFt });
    const loads = [{ name: "Fuel", fuel: true, amount: 100 }];
    const dry = without(performance, "taxiFuel");
    const route = routeOf(legs, dry, { alternate, loads });
    const plan = { route, legs: planned(route) };
    const [x] = flown(route, () => levelFt, { real: performance }).said;
    const what = levelFt + " ft: " + JSON.stringify(x);
    assert.ok(Math.abs(x.min - plan.legs.sec / 60) < 0.2, what);
    assert.ok(Math.abs(x.left - (100 - plan.legs.fuel)) < 0.1, what);
    const onto = 100 - plan.legs.fuel - alternateOf(plan).fuel;
    assert.ok(Math.abs(x.left - x.beyond - onto) < 0.01, what);
  }

  const at = (performance, altitude, tas = 100) => {
    const { lat, lon } = routeOf(EDFE).points[0];
    const values = {
      "NUMBER OF ENGINES": 1,
      "ENG COMBUSTION:1": 1,
      "ENG FUEL FLOW GPH:1": 5,
      "FUEL TOTAL QUANTITY": 20,
      "FUEL WEIGHT PER GALLON": 6,
      "GROUND VELOCITY": 100,
      "AIRSPEED TRUE": tas,
      "PLANE LATITUDE": lat,
      "PLANE LONGITUDE": lon,
      "PLANE ALTITUDE": altitude,
    };
    const tracker = new scope.Tracker((name) =>
      name in values ? values[name] : 0,
    );
    return plain(tracker.tick(routeOf(EDFE, performance)).live.at);
  };
  assert.deepEqual(at(DA40, NaN), at(CRUISE_ALONE, 1000));
  assert.notDeepEqual(at(DA40, 1000), at(CRUISE_ALONE, 1000));
  // Without an airspeed all goes by the ground speed.
  const [climbing, level] = [DA40, CRUISE_ALONE].map((performance) =>
    at(performance, 1000, 0).pop(),
  );
  assert.ok(Math.abs(climbing.ete - level.ete) < 1e-6, String(climbing.ete));
});

test("Tracker: with figures of the descent alone, a climb is counted as without any", () => {
  const [some, none] = [without(DA40, "climbFpm"), CRUISE_ALONE].map(
    (performance) => flown(routeOf(EDFE, performance), () => 4500).said,
  );
  // An aircraft that stood at a circuit's only point has times once it moves.
  const circuit = routeOf([[0, 1500]], without(DA40, "climbFpm"));
  const sim = { "GROUND VELOCITY": 0 };
  const [{ min }] = flown(circuit, () => 1500, { sim }).said;
  assert.ok(Number.isFinite(min), String(min));
  const more = (i) => some[i].left - none[i].left;
  none.forEach((x, i) => {
    // The descent begins on the leg after.
    if (x.leg < 3) {
      assert.equal(some[i].next, x.next, i + " s");
      assert.ok(Math.abs(more(i) - more(900)) < 0.5, i + " s: " + more(i));
    }
  });
});

test("Tracker: the climb's fuel is the route's, in kg too, and none with unlimited fuel", () => {
  // At 6 lb a gallon.
  const kg = (6 * 0.45359237) / L;
  const heavy = Object.assign({}, DA40, {
    climbBurn: DA40.climbBurn * kg,
    climbBurnCeiling: DA40.climbBurnCeiling * kg,
    descentBurn: DA40.descentBurn * kg,
    entries: DA40.entries.map((e) =>
      Object.assign({}, e, { burn: e.burn * kg }),
    ),
  });
  const short = [[18, 4500]];
  const said = (route, sim) => flown(route, () => 4500, { sim }).said;
  const litres = said(routeOf(short, DA40));
  said(routeOf(short, heavy, { fuelUnit: "kg" })).forEach((x, i) => {
    const off = Math.abs(x.left - litres[i].left);
    assert.ok(off < 1e-6, i + " s: " + x.left + ", not " + litres[i].left);
  });
  assert.ok(litres[0].left < 96, String(litres[0].left));
  const unlimited = said(routeOf(short, DA40), { "UNLIMITED FUEL": 1 });
  assert.ok(unlimited[0].left > 99.9, String(unlimited[0].left));
});

test("Tracker: on a diversion the fuel left at the alternate and the time there are what they are in the end, also climbing and descending, in the wind", () => {
  for (const wind of [
    [0, 0],
    [90, 25],
    [330, 30],
  ]) {
    // The alternate's altitude, the one from the start on, and the one there.
    for (const [levelFt, ft, onFt] of [
      [4500, 4500, 4500],
      [4500, 4500, 3000],
      [2500, 4500, 4500],
      [9500, 4500, 6500],
      [4500, 1800, 4500],
    ]) {
      const route = routeOf([[40, 4500]], DA40);
      const [, end] = route.points;
      const alternate = Object.assign(onward(end, 60, 22), { levelFt });
      const follows = Object.assign({}, route, { alternate });
      route.points = route.points.concat(alternate);
      const goal = (done, rest, leg) => (leg === 0 ? ft : onFt);
      const f = flown(route, goal, { wind, follows });
      const told = f.said.filter((s) => s.diverts);
      const what = [wind, levelFt, ft, onFt].join();
      assert.ok(told.length > 400, what + ": " + told.length);
      for (const { beyond, minBeyond } of told) {
        const off = beyond - f.left;
        assert.ok(Math.abs(off) < 0.8, what + ": " + off);
        const late = minBeyond - f.min;
        assert.ok(Math.abs(late) < 0.8, what + ": " + late + " min");
      }
    }
  }
});

/** More of a route of legs: an alternate, and 4 litres that aren't usable. */
function diverting(legs) {
  const end = routeOf(legs).points[legs.length];
  return {
    alternate: Object.assign(onward(end, 0, 20), { levelFt: 4500 }),
    profile: { fuelUnusable: 4 },
  };
}

test("Tracker: too little fuel is told as early in the climb with its figures and the descent's as without", () => {
  const RANK = { "": 0, "sdc-warn": 1, "sdc-low": 2 };
  const step = (nm, on, leg) => (leg > 1 ? 6500 : 2500);
  const heldUp = (nm, on, leg, s) => (s > 200 && s < 500 ? 1600 : 4500);
  // The climb between makes the fuel in cruise enough for a moment, not the
  // one shown, which warns first and is then to be red as soon.
  const twice = (nm, on, leg, s) =>
    s > 120 && s < 200 ? 1000 : s > 230 && s < 430 ? 1400 : 4500;
  const slow = { fast: 0.92, thirst: 1.1 };
  const slower = { fast: 0.85, thirst: 1.1 };
  // The litres usable in the end, and the minutes from which too little is
  // told there and at the alternate.
  for (const [legs, goal, change, left, want] of [
    [EDFE, () => 4500, slow, 11, ["-", "9.9"]],
    [EDFE, () => 4500, slow, 7.5, ["9.9", "9.9"]],
    [EDFE, () => 4500, { fast: 0.88 }, 8.2, ["9.9", "9.9"]],
    // It would be later with the leg flown counted at the cruise planned.
    [EDFE, () => 4500, slower, 9, ["12.8", "9.9"]],
    [EDFE, () => 4500, { fast: 0.9, thirst: 1.1 }, 0.5, ["9.9", "9.9"]],
    [STEP(true), step, {}, 7.5, ["5.6", "5.6"]],
    [EDFE.map(([nm]) => [nm, 6500]), () => 2500, {}, 11, ["-", "5.6"]],
    [EDFE, heldUp, { fast: 0.95, thirst: 0.95 }, 0.5, ["4.4", "4.4"]],
    [EDFE, twice, { thirst: 1.8 }, 6, ["5.2", "3.0"]],
  ]) {
    const more = diverting(legs);
    const used = 100 - flown(routeOf(legs, CRUISE_ALONE), goal, change).left;
    /** From which second on key warns as much as rank by performance. */
    const from = (performance) => {
      const fuel = Object.assign({ fuel: used + 4 + left }, change);
      const { said } = flown(routeOf(legs, performance, more), goal, fuel);
      return (key, rank) => {
        const at = said.findIndex((x) => RANK[x[key]] >= rank);
        return at < 0 ? Infinity : at;
      };
    };
    const before = from(CRUISE_ALONE);
    const now = from(DA40);
    const descends = from(without(DA40, "climbFpm"));
    for (const key of ["low", "there"]) {
      for (const rank of [1, 2]) {
        const what = left + " L, " + key + " " + rank;
        assert.ok(now(key, rank) <= before(key, rank), what);
        assert.ok(descends(key, rank) <= before(key, rank), what);
      }
    }
    const minutes = (s) => (s < Infinity ? (s / 60).toFixed(1) : "-");
    assert.deepEqual([minutes(now("low", 1)), minutes(now("there", 1))], want);
  }
});

test("Tracker: too little fuel is told by the fuel shown and by that were all cruise, each on its own", () => {
  const legs = [[18, 4500]];
  const route = routeOf(legs, DA40, diverting(legs));
  /**
   * What is told there and beyond each second, by the litres shown there and
   * by those in cruise, by the seconds.
   */
  const told = (shown, cruise) => {
    const { tracker, tick } = flown(route, () => 4500);
    let s = 0;
    tracker.ahead = () => {
      tracker.asCruise = cruise(s) / L;
      tracker.asNow = cruise(s) / L;
      return [null, { nm: 1, ete: 60, eta: 60, fuel: shown / L }];
    };
    const says = [];
    for (; s < 200; s++) {
      const { low, alternate } = tick();
      says.push([low, alternate.low, alternate.fuel * L]);
    }
    return says;
  };
  const from = (says, i, low) => says.findIndex((x) => x[i] === low);
  // In cruise there is enough for 50 s, then half an hour's isn't, and from
  // 80 s on none is left.
  const less = (s) => (s < 50 ? 60 : s < 80 ? 11 : 2);
  // The fuel shown warns first of half an hour's or not at all, and red comes
  // as soon.
  for (const [shown, warned] of [
    [60, -1],
    [11, 59],
  ]) {
    const says = told(shown, less);
    assert.equal(from(says, 0, "sdc-warn"), warned);
    assert.equal(from(says, 0, "sdc-low"), 109);
    assert.equal(from(says, 1, "sdc-low"), 109);
  }
  // None left were all cruise doesn't keep the fuel shown at red, which has
  // some, but not for LOW_FUEL_CLEAR_MIN more.
  const again = (s) => (s < 80 ? 2 : 60);
  const burnt = 60 - told(60, again)[0][2];
  for (const [i, shown] of [
    [0, 4.3],
    [1, 4.3 + burnt],
  ]) {
    const says = told(shown, again);
    assert.deepEqual([says[79][i], says[199][i]], ["sdc-low", "sdc-warn"]);
  }
});

test("Tracker: without figures of the climb and the descent, a slow level flight doesn't make the fuel at the alternate too little", () => {
  const route = routeOf(EDFE, CRUISE_ALONE, diverting(EDFE));
  const approach = (nm) => (nm < 71 && nm > 65 ? [2000, 90] : null);
  const fly = (fuel) => flown(route, () => 4500, { approach, fuel });
  // 12 litres usable at the destination in the end.
  const { said } = fly(100 - fly(100).left + 4 + 12);
  assert.ok(said.every((x) => x.there === ""));
  // On one leg, all flown as now is what the page shows.
  const one = routeOf(ONE_LEG, CRUISE_ALONE);
  flown(one, () => 4500, { waves: [60, 60] }).said.forEach((x, i) =>
    assert.ok(Math.abs(x.asNow - x.left) < 1e-6, i + " s: " + x.asNow),
  );
});
