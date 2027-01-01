// Tests of the EFB app's pilot log along an IFR route whose SID, STAR and
// approach only the GPS has, e.g. a GTN 750 flying them, not SkyDemon's
// route: see Tracker.follow.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { load, simVar, plain, quietConsole } = require("./load.js");

/** The EFB app's Tracker, with no other SimVars than a test's reads. */
function trackerClass() {
  return load(
    "efb_ui/efb_apps/SkyDemonConnect/SkyDemonConnect.js",
    {
      console: quietConsole().console,
      SimVar: simVar({}),
      msfssdk: {
        DisplayComponent: class {},
        Subject: { create: () => ({}) },
        FacilityLoader: class {},
        FacilityRepository: { getRepository: () => ({}) },
      },
      EFB_API: { use: () => {} },
    },
    ["Tracker"],
  ).Tracker;
}

/** The EFB app's Blocks, and its TURNAROUND_S. */
function blocksClass() {
  return load(
    "efb_ui/efb_apps/SkyDemonConnect/SkyDemonConnect.js",
    {
      console: quietConsole().console,
      SimVar: simVar({}),
      msfssdk: {
        DisplayComponent: class {},
        Subject: { create: () => ({}) },
        FacilityLoader: class {},
        FacilityRepository: { getRepository: () => ({}) },
      },
      EFB_API: { use: () => {} },
    },
    ["Blocks", "TURNAROUND_S"],
  );
}

const DEG = Math.PI / 180;

/** p moved nm on a true track, flat, as near enough over a few NM. */
function offset(p, track, nm) {
  return {
    lat: p.lat + (nm / 60) * Math.cos(track * DEG),
    lon: p.lon + (nm / 60) * (Math.sin(track * DEG) / Math.cos(p.lat * DEG)),
  };
}

/** The NM and true track from a to b, flat. */
function towards(a, b) {
  const x = (b.lon - a.lon) * Math.cos(((a.lat + b.lat) / 2) * DEG) * 60;
  const y = (b.lat - a.lat) * 60;
  return {
    nm: Math.hypot(x, y),
    track: (((Math.atan2(x, y) / DEG) % 360) + 360) % 360,
  };
}

const LIPE = { lat: 44.535, lon: 11.289 };
const ELB = { lat: 42.73, lon: 10.4 };
const LIRJ = { lat: 42.76, lon: 10.239 };

/** The point d NM along the line from LIPE to ELB, of 116 NM. */
function onTheLine(d) {
  return {
    lat: LIPE.lat + ((ELB.lat - LIPE.lat) * d) / 116,
    lon: LIPE.lon + ((ELB.lon - LIPE.lon) * d) / 116,
  };
}

/**
 * The route of a SimBrief import into SkyDemon, IFR, from Bologna to
 * Marina di Campo on Elba: without its SID, STAR and approach.
 */
const ROUTE = {
  id: "lipe-lirj",
  points: [
    Object.assign({ ident: "LIPE", name: "BOLOGNA" }, LIPE),
    Object.assign({ ident: "LOMED", name: "LOMED" }, onTheLine(33)),
    Object.assign({ ident: "OSMOX", name: "OSMOX" }, onTheLine(45)),
    Object.assign({ ident: "GINAR", name: "GINAR" }, onTheLine(58)),
    Object.assign({ ident: "AKUTO", name: "AKUTO" }, onTheLine(69)),
    Object.assign({ ident: "MAREL", name: "MAREL" }, onTheLine(81)),
    Object.assign({ ident: "ELB", name: "ELBA" }, ELB),
    Object.assign({ ident: "LIRJ", name: "MARINA DI CAMPO" }, LIRJ),
  ],
};
const P = ROUTE.points;
const LAST = P.length - 1;

/** The point of ROUTE of ident. */
function point(ident) {
  return P.find((p) => p.ident === ident);
}

/**
 * A tracker of the sim's state, which each tick changes, a second later:
 * tick(change) returns the tracker's { live, times }, with the leg flown
 * and the note of each tick in legs and notes. fly(path, change) flies
 * from where the aircraft is along the points of path, a tick every
 * STEP_NM, on their tracks, as climbs and turns go. The sim reads
 * GPS WP NEXT ID and GPS WP PREV ID as strings. names are the route's
 * points' names as the avionics have them, see Tracker.tick.
 */
function flight(start, route, names) {
  const Tracker = trackerClass();
  const state = Object.assign(
    {
      zulu: 7 * 3600 + 50 * 60,
      gs: 0,
      ground: true,
      running: true,
      agl: 0,
      lat: LIPE.lat,
      lon: LIPE.lon,
      track: NaN,
      gpsNext: "",
      gpsPrev: "",
    },
    start,
  );
  const read = (name, unit) => {
    switch (name) {
      case "E:ZULU TIME":
        return state.zulu;
      case "GROUND VELOCITY":
        return state.gs;
      case "SIM ON GROUND":
        return state.ground ? 1 : 0;
      case "NUMBER OF ENGINES":
        return 1;
      case "ENG COMBUSTION:1":
        return state.running ? 1 : 0;
      case "ENG FUEL FLOW GPH:1":
        return 15;
      case "PLANE ALT ABOVE GROUND":
        return state.agl;
      case "FUEL TOTAL QUANTITY":
        return 100;
      case "FUEL WEIGHT PER GALLON":
        return 6;
      case "AIRSPEED TRUE":
        return state.gs;
      case "PLANE LATITUDE":
        return state.lat;
      case "PLANE LONGITUDE":
        return state.lon;
      case "GPS GROUND TRUE TRACK":
        return state.track;
      case "GPS WP NEXT ID":
        assert.equal(unit, "string");
        return state.gpsNext;
      case "GPS WP PREV ID":
        assert.equal(unit, "string");
        return state.gpsPrev;
      default:
        return 0;
    }
  };
  const t = new Tracker(read);
  const legs = [];
  const notes = [];
  let r = route === undefined ? ROUTE : route;
  const f = {
    t,
    state,
    legs,
    notes,
    route: (next) => {
      r = next;
    },
    tick: (change) => {
      Object.assign(state, change);
      state.zulu++;
      const out = t.tick(r, names);
      legs.push(out.live ? out.live.legIndex : null);
      if (notes[notes.length - 1] !== t.note) {
        notes.push(t.note);
      }
      return out;
    },
    fly: (path, change) => {
      let out = null;
      for (const to of path) {
        const from = { lat: state.lat, lon: state.lon };
        const leg = towards(from, to);
        const n = Math.max(1, Math.round(leg.nm / STEP_NM));
        const gs = (change && change.gs) || state.gs || AIR.gs;
        // A tick a second, the zulu time as at that speed.
        const dt = Math.max(1, Math.round((leg.nm / n / gs) * 3600));
        for (let i = 1; i <= n; i++) {
          state.zulu += dt - 1;
          out = f.tick(
            Object.assign(
              {
                lat: from.lat + ((to.lat - from.lat) * i) / n,
                lon: from.lon + ((to.lon - from.lon) * i) / n,
                track: leg.track,
              },
              change,
            ),
          );
        }
      }
      return out;
    },
    // On the ground at LIPE, the engine running, taxiing to the runway,
    // and the takeoff, at 07:55Z, of runway 30 or 12.
    takeoff: (runway) => {
      f.tick({ gs: 10 });
      f.tick({ gs: 10, lat: LIPE.lat + 0.001 });
      state.zulu = 7 * 3600 + 55 * 60 - 1;
      f.tick({ gs: 70, ground: false, agl: 20, track: runway * 10 });
      return f.fly([offset(LIPE, runway * 10, 1)], AIR);
    },
    // Lands, rolls out and stands.
    land: () => {
      f.tick({ ground: true, agl: 0, gs: 60 });
      f.tick({ gs: 20 });
      return f.tick({ gs: 0 });
    },
  };
  return f;
}

/** The sim's state of the aircraft in the air. */
const AIR = { ground: false, gs: 180, agl: 5000 };
const STEP_NM = 0.2;

/** Whether the leg flown never went back nor on by more than one point. */
function oneByOne(legs) {
  const seen = legs.filter((k) => k !== null);
  return seen.every(
    (k, i) => i === 0 || (k >= seen[i - 1] && k <= seen[i - 1] + 1),
  );
}

/** The idents of the points timed, of passed. */
function timed(passed) {
  return P.filter((p, i) => passed[i] !== null).map((p) => p.ident);
}

test("pilot log: a stand on blocks of TURNAROUND_S with the engine running, not a second less, makes the next takeoff the next flight's", () => {
  const { Blocks, TURNAROUND_S } = blocksClass();
  for (const held of [TURNAROUND_S, TURNAROUND_S - 1]) {
    const at = { lat: 50, lon: 7 };
    const restarts = [];
    const blocks = new Blocks(
      (name) =>
        name === "PLANE LATITUDE"
          ? at.lat
          : name === "PLANE LONGITUDE"
            ? at.lon
            : 0,
      (h) => restarts.push(h),
    );
    let zulu = 36000;
    const look = (gs, agl, lon) => {
      at.lon = lon;
      blocks.look(zulu++, gs, agl, agl === 0, true);
    };
    // Off blocks at EDAA, a flight to EDBB, rolled out there.
    look(0, 0, 7);
    look(10, 0, 7);
    look(60, 0, 7);
    look(90, 500, 7.01);
    look(90, 1000, 7.5);
    look(40, 0, 8);
    look(10, 0, 8);
    // Stopped, the engine running, a look a second, and moved off.
    const stopped = zulu;
    while (zulu < stopped + held) {
      look(0, 0, 8);
    }
    look(10, 0, 8);
    look(60, 0, 8);
    look(90, 500, 8.01);
    look(90, 1000, 8.1);
    if (held >= TURNAROUND_S) {
      assert.deepEqual(restarts, [true]);
      assert.equal(blocks.times.offBlocks, stopped + held);
    } else {
      assert.deepEqual(restarts, [], String(held));
    }
  }
});

test("pilot log: the flight starting at 0°/0° in the air, the route shown from before, holds the first leg", () => {
  // As the flight starts, the sim has the aircraft at 0°/0°, not on the
  // ground, its track of runway 30, before it places it at Bologna. The
  // route was shown before, e.g. in the menus or the flight before.
  const f = flight({ lat: 0, lon: 0, ground: false, track: 300 });
  for (let i = 0; i < 8; i++) {
    f.tick({});
  }
  let { live } = f.tick({ ground: true, lat: LIPE.lat, lon: LIPE.lon });
  assert.equal(live.legIndex, 1);
  assert.deepEqual(timed(live.passed), []);
  assert.equal(f.t.note, "on the first leg, to LOMED, until the takeoff");
  ({ live } = f.takeoff(30));
  assert.equal(live.legIndex, 1);
  assert.deepEqual(timed(live.passed), ["LIPE"]);
  assert.equal(live.passed[0], 7 * 3600 + 55 * 60);
  // The SID: on runway heading, a left turn, onto the route 3 NM before
  // LOMED.
  ({ live } = f.fly(
    [
      offset(LIPE, 300, 6),
      offset(onTheLine(15), 290, 9),
      offset(point("LOMED"), 19, 3),
    ],
    AIR,
  ));
  assert.equal(live.legIndex, 1);
  ({ live } = f.fly([offset(point("LOMED"), 199, 1)], AIR));
  assert.equal(live.legIndex, 2);
  assert.deepEqual(timed(live.passed), ["LIPE", "LOMED"]);
  assert.match(f.t.note, /^on the leg to OSMOX \(passed LOMED at 08:\d\dZ\)$/);
  ({ live } = f.fly([offset(point("OSMOX"), 199, 1)], AIR));
  assert.equal(live.legIndex, 3);
  assert.ok(oneByOne(f.legs));
});

test("pilot log: the sim's 0°/0° for a while in the air moves the leg flown nowhere", () => {
  const f = flight();
  f.takeoff(12);
  f.fly([offset(LIPE, 120, 5), onTheLine(20)], AIR);
  for (let i = 0; i < 20; i++) {
    f.tick({ lat: 0, lon: 0 });
  }
  // Nor once back.
  const back = onTheLine(20.1);
  let { live } = f.tick({ lat: back.lat, lon: back.lon });
  assert.equal(live.legIndex, 1);
  ({ live } = f.fly([point("LOMED"), point("OSMOX")], AIR));
  assert.equal(live.legIndex, 3);
  assert.deepEqual(timed(live.passed), ["LIPE", "LOMED", "OSMOX"]);
  assert.ok(oneByOne(f.legs));
});

test("pilot log: a state from before the flight, in the air near the destination, frozen, is no leg nor landing", () => {
  const f = flight({ lat: 0, lon: 0, ground: false, gs: 140, agl: 3000 });
  f.tick({});
  // Where the flight before was left, on final at Marina di Campo.
  const near = offset(LIRJ, 90, 3);
  f.tick({ lat: near.lat, lon: near.lon, track: 281 });
  let { live } = f.tick({});
  assert.equal(live.legIndex, 1);
  const placed = f.tick({
    ground: true,
    gs: 0,
    agl: 0,
    lat: LIPE.lat,
    lon: LIPE.lon,
  });
  assert.equal(placed.live.legIndex, 1);
  assert.equal(placed.times.landing, null);
  ({ live } = f.takeoff(30));
  assert.equal(live.legIndex, 1);
  assert.deepEqual(timed(live.passed), ["LIPE"]);
});

test("pilot log: SIDs off the route stay on the first leg until they reach it", () => {
  for (const [what, runway, sid, onSid, lomed] of [
    [
      "runway 30, left turn, direct LOMED",
      30,
      [
        offset(LIPE, 300, 5),
        offset(onTheLine(12), 270, 12),
        offset(point("LOMED"), 19, 3),
      ],
      1,
      true,
    ],
    [
      "runway 12, right turn, south parallel 8 NM west of LOMED and on",
      12,
      [
        offset(LIPE, 120, 6),
        offset(onTheLine(10), 289, 8),
        offset(onTheLine(40), 289, 8),
        offset(onTheLine(50), 289, 8),
        // Intercepting the route between OSMOX and GINAR.
        onTheLine(52),
      ],
      1,
      false,
    ],
    [
      // Past LOMED, as it heads for OSMOX.
      "runway 12, east, intercepting between LOMED and OSMOX",
      12,
      [offset(LIPE, 120, 10), offset(onTheLine(36), 109, 10), onTheLine(40)],
      2,
      false,
    ],
  ]) {
    const f = flight();
    f.takeoff(runway);
    let { live } = f.fly(sid, AIR);
    assert.equal(live.legIndex, onSid, what + ": on the SID");
    // On along the route.
    ({ live } = f.fly([point("GINAR"), offset(point("GINAR"), 199, 1)], AIR));
    assert.equal(live.legIndex, 4, what);
    assert.ok(
      f.legs.filter((k) => k !== null).every((k) => k <= 4),
      what + ": never further",
    );
    // The points left out by the SID untimed, those flown timed.
    assert.equal(live.passed[1] !== null, lomed, what + ": LOMED");
    assert.ok(live.passed[3] !== null, what + ": GINAR");
  }
});

test("pilot log: a SID far off along the route passes no point", () => {
  const f = flight();
  f.takeoff(30);
  // 12 NM west of the route, as far south as abeam ELB.
  const { live } = f.fly(
    [offset(LIPE, 270, 12), offset(onTheLine(116), 289, 12)],
    AIR,
  );
  assert.equal(live.legIndex, 1);
  assert.deepEqual(timed(live.passed), ["LIPE"]);
});

test("pilot log: the tracker started anew in the air, on and off the route", () => {
  for (const [what, at, track, want] of [
    ["on the SID, 9 NM off", offset(LIPE, 300, 9), 300, 1],
    ["between LOMED and OSMOX", onTheLine(40), 199, 2],
    ["near ELB, westbound", offset(ELB, 281, 1), 281, 7],
    ["12 NM off the route abeam AKUTO", offset(onTheLine(69), 289, 12), 199, 1],
  ]) {
    const f = flight();
    f.takeoff(30);
    f.fly([at], AIR);
    // The EFB left and started the flight again, or the tracker restarted.
    f.t.reset();
    f.tick({ track });
    let { live } = f.tick({
      lat: at.lat + 0.001 * Math.cos(track * DEG),
      lon: at.lon + 0.001 * Math.sin(track * DEG),
    });
    assert.equal(live.legIndex, want, what);
    assert.deepEqual(timed(live.passed), [], what);
    assert.match(f.t.note, /picked anew in the air, \d+\.\d NM off/, what);
    // Without the sim's track, picked again once it has one.
    f.t.restartRoute();
    f.tick({ track: NaN });
    f.tick({ lat: f.state.lat + 0.0001 });
    ({ live } = f.fly([offset(at, track, 0.5)], Object.assign({}, AIR)));
    assert.equal(live.legIndex, want, what + ", without the sim's track");
  }
});

test("pilot log: the note of the leg picked anew says how far off and on what track", () => {
  const f = flight();
  f.takeoff(30);
  f.fly([offset(onTheLine(40), 289, 0.5)], AIR);
  f.t.restartRoute();
  f.tick({ track: 199 });
  f.tick({ lat: f.state.lat - 0.001 });
  assert.equal(
    f.t.note,
    "on the leg to OSMOX (picked anew in the air, 0.5 NM off it, track 199° true)",
  );
  f.fly([offset(onTheLine(69), 289, 12)], AIR);
  f.t.restartRoute();
  f.tick({ track: 199 });
  f.tick({ lat: f.state.lat - 0.001 });
  assert.match(
    f.t.note,
    /^on the leg to LOMED \(picked anew in the air, 1\d\.\d NM off the route, so the first leg until the aircraft reaches the route, track 199° true\)$/,
  );
});

test("pilot log: the GPS's next waypoint moves the leg flown to it, the points left out untimed", () => {
  const f = flight();
  f.takeoff(30);
  // The SID's fixes aren't the route's: by where the aircraft flies.
  f.fly([offset(LIPE, 300, 5)], Object.assign({ gpsNext: "BO403" }, AIR));
  let { live } = f.fly(
    [offset(point("LOMED"), 19, 1.5)],
    Object.assign({ gpsNext: "LOMED", gpsPrev: "BO403" }, AIR),
  );
  assert.equal(live.legIndex, 1);
  // The GPS sequences as the turn starts, 1.5 NM before LOMED.
  ({ live } = f.tick({ gpsNext: "OSMOX", gpsPrev: "LOMED" }));
  assert.equal(live.legIndex, 2);
  assert.deepEqual(timed(live.passed), ["LIPE", "LOMED"]);
  assert.match(
    f.t.note,
    /^on the leg to OSMOX \(by the GPS's next waypoint; LOMED at 08:\d\dZ\)$/,
  );
  // A direct-to MAREL 1 NM before OSMOX, the GPS's ident in lower case,
  // with spaces: without the GPS's last waypoint, not that far along the
  // route, nor to a leg that far off; with it, AKUTO, the point before.
  f.fly([offset(point("OSMOX"), 19, 1)], AIR);
  ({ live } = f.tick({ gpsNext: " marel ", gpsPrev: "" }));
  assert.equal(live.legIndex, 2);
  ({ live } = f.tick({ gpsPrev: "RW12" }));
  assert.equal(live.legIndex, 2);
  ({ live } = f.tick({ gpsPrev: "AKUTO" }));
  assert.equal(live.legIndex, 5);
  assert.deepEqual(timed(live.passed), ["LIPE", "LOMED", "OSMOX"]);
  assert.match(
    f.t.note,
    /^on the leg to MAREL \(by the GPS's next waypoint; OSMOX at 08:\d\dZ, GINAR untimed at 13\.9 NM, AKUTO untimed at 24\.8 NM\)$/,
  );
  // Its name too, as SkyDemon has it: ELBA for ELB.
  f.fly([point("MAREL")], AIR);
  ({ live } = f.tick({ gpsNext: "ELBA", gpsPrev: "MAREL" }));
  assert.equal(live.legIndex, 6);
  // An earlier point, e.g. a missed approach's hold at a fix named as
  // one, or the GPS's next waypoint empty, never moves it back.
  ({ live } = f.tick({ gpsNext: "OSMOX" }));
  assert.equal(live.legIndex, 6);
  ({ live } = f.tick({ gpsNext: "" }));
  assert.equal(live.legIndex, 6);
  ({ live } = f.tick({ gpsNext: "ELB" }));
  assert.equal(live.legIndex, 6);
});

test("pilot log: a GPS's next waypoint that stays, e.g. not sequenced, doesn't hold the leg flown back", () => {
  const f = flight({ gpsNext: "LOMED" });
  f.takeoff(30);
  let { live } = f.fly(
    [point("LOMED"), point("OSMOX"), offset(point("OSMOX"), 199, 1)],
    AIR,
  );
  assert.equal(live.legIndex, 3);
  assert.ok(oneByOne(f.legs));
  // LOMED again, after an outage, isn't flown back to; nor is the
  // destination's leg flown to as the GPS names the start of a round trip
  // near it.
  f.tick({ gpsNext: "" });
  ({ live } = f.tick({ gpsNext: "LOMED" }));
  assert.equal(live.legIndex, 3);
  const round = {
    id: "round",
    points: P.slice(0, 3).concat([P[0]]),
  };
  const r = flight({ gpsNext: "" }, round);
  r.takeoff(30);
  ({ live } = r.tick({ gpsNext: "LIPE" }));
  assert.equal(live.legIndex, 1);
});

test("pilot log: picked anew in the air by the GPS's next waypoint", () => {
  const f = flight();
  f.takeoff(30);
  // On vectors, 4 NM west of the route, 3 NM before GINAR.
  f.fly([offset(onTheLine(55), 289, 4)], AIR);
  f.t.reset();
  f.tick({ gpsNext: "GINAR", track: 150 });
  const { live } = f.tick({ lat: f.state.lat - 0.001 });
  assert.equal(live.legIndex, 3);
  assert.equal(
    f.t.note,
    "on the leg to GINAR (picked anew in the air by the GPS's next waypoint)",
  );
});

/** A flight from LIPE along the route, to past MAREL. */
function toMarel() {
  const f = flight();
  f.takeoff(30);
  f.fly([point("LOMED"), point("OSMOX"), point("GINAR"), point("AKUTO")], AIR);
  f.fly([point("MAREL"), offset(point("MAREL"), 199, 2)], AIR);
  assert.equal(f.legs[f.legs.length - 1], 6);
  return f;
}

test("pilot log: a STAR from the north-west off the route stays on the leg it was on, the landing its ATA", () => {
  for (const gps of [false, true]) {
    const f = toMarel();
    // The STAR: west off the route before ELB, south, a procedure turn
    // and the approach to runway 16, its fixes not the route's.
    const iaf = { lat: 43.0, lon: 10.05 };
    const change = Object.assign({}, AIR, gps ? { gpsNext: "IAF16" } : {});
    let { live } = f.fly(
      [
        offset(point("MAREL"), 260, 8),
        iaf,
        offset(iaf, 160, 4),
        offset(iaf, 100, 2),
        iaf,
        offset(LIRJ, 340, 6),
        offset(LIRJ, 340, 1),
      ],
      change,
    );
    assert.equal(live.legIndex, 6, "gps " + gps);
    ({ live } = f.land());
    assert.equal(live.legIndex, LAST, "gps " + gps);
    const landing = live.passed[LAST];
    assert.ok(landing !== null, "gps " + gps);
    assert.deepEqual(timed(live.passed), [
      "LIPE",
      "LOMED",
      "OSMOX",
      "GINAR",
      "AKUTO",
      "MAREL",
      "LIRJ",
    ]);
    assert.match(
      f.t.note,
      /^on the leg to LIRJ \(landed near it; ELB untimed at 7\.9 NM\)$/,
    );
    assert.ok(oneByOne(f.legs), "gps " + gps);
  }
});

test("pilot log: the GPS's next waypoint, the destination after the STAR, moves only to the last leg", () => {
  const f = toMarel();
  f.fly(
    [offset(point("MAREL"), 260, 8)],
    Object.assign({ gpsNext: "RIVOS" }, AIR),
  );
  let { live } = f.tick({ gpsNext: "LIRJ" });
  assert.equal(live.legIndex, LAST);
  assert.equal(live.passed[6], null);
  f.fly([offset(LIRJ, 340, 6), offset(LIRJ, 340, 0.3)], AIR);
  ({ live } = f.land());
  assert.ok(f.t.times.landing !== null);
  assert.equal(live.passed[LAST], f.t.times.landing);
});

test("pilot log: a hold at ELB, a missed approach and a second approach stay on the last leg", () => {
  const f = toMarel();
  let { live } = f.fly([ELB], AIR);
  assert.equal(live.legIndex, LAST);
  const atElb = live.passed[6];
  assert.ok(atElb !== null);
  // Two turns of a hold at ELB, inbound 199°, right turns.
  for (let i = 0; i < 2; i++) {
    ({ live } = f.fly(
      [
        offset(ELB, 289, 1.5),
        offset(offset(ELB, 289, 1.5), 19, 4),
        offset(ELB, 19, 4),
        ELB,
      ],
      AIR,
    ));
    assert.equal(live.legIndex, LAST);
  }
  // The approach, down to 200 ft, missed, back over ELB along the route
  // and around, as the missed approach goes.
  f.fly(
    [offset(LIRJ, 340, 5), offset(LIRJ, 340, 0.5)],
    Object.assign({}, AIR, { agl: 200 }),
  );
  ({ live } = f.fly(
    [offset(LIRJ, 160, 2), ELB, offset(ELB, 19, 10), point("MAREL")],
    Object.assign({ gpsNext: "ELB" }, AIR),
  ));
  assert.equal(live.legIndex, LAST);
  assert.equal(live.passed[LAST], null);
  assert.equal(live.passed[6], atElb);
  // A touch and go, then the landing: its ATA.
  f.fly(
    [offset(LIRJ, 340, 6), offset(LIRJ, 340, 0.3)],
    Object.assign({ gpsNext: "LIRJ" }, AIR),
  );
  f.tick({ ground: true, agl: 0, gs: 70 });
  f.fly([offset(LIRJ, 160, 1)], Object.assign({}, AIR, { agl: 400 }));
  f.fly([offset(LIRJ, 340, 4), offset(LIRJ, 340, 0.2)], AIR);
  ({ live } = f.land());
  assert.equal(live.passed[LAST], f.t.times.landing);
  assert.equal(live.legIndex, LAST);
  assert.ok(oneByOne(f.legs));
});

test("pilot log: a hold before ELB, and a STAR along and across earlier legs, never go back", () => {
  const f = toMarel();
  // A hold at MAREL, passed, inbound 199°: its inbound leg lies on the
  // leg to MAREL, its outbound parallel to it.
  for (let i = 0; i < 2; i++) {
    f.fly(
      [
        offset(point("MAREL"), 289, 1.5),
        offset(offset(point("MAREL"), 289, 1.5), 19, 5),
        offset(point("MAREL"), 19, 5),
        point("MAREL"),
      ],
      AIR,
    );
  }
  let { live } = f.tick({});
  assert.equal(live.legIndex, 6);
  // Then back north-east across AKUTO's leg, along GINAR's, as vectors
  // may go, and to the destination.
  ({ live } = f.fly(
    [
      offset(point("AKUTO"), 109, 3),
      offset(point("GINAR"), 109, 0.3),
      offset(point("OSMOX"), 109, 0.3),
    ],
    Object.assign({ gpsNext: "GINAR" }, AIR),
  ));
  assert.equal(live.legIndex, 6);
  ({ live } = f.fly(
    [offset(LIRJ, 340, 6), offset(LIRJ, 340, 1)],
    Object.assign({ gpsNext: "" }, AIR),
  ));
  assert.equal(live.legIndex, 6);
  ({ live } = f.land());
  assert.equal(live.legIndex, LAST);
  assert.equal(live.passed[LAST], f.t.times.landing);
  assert.equal(live.passed[6], null);
  assert.ok(oneByOne(f.legs));
});

test("pilot log: tick reads both GPS waypoints as strings, a number as none", () => {
  const f = flight({ gpsNext: " osmox ", gpsPrev: "LOMED" });
  f.tick({});
  assert.deepEqual(plain(f.t.gps), { prev: "LOMED", next: "OSMOX" });
  f.tick({ gpsNext: 0, gpsPrev: null });
  assert.deepEqual(plain(f.t.gps), { prev: "", next: "" });
});

test("pilot log: tick reads a GPS waypoint of 0, the sim's without a GPS plan, as none", () => {
  const f = flight({ gpsNext: "0", gpsPrev: " 0 " });
  f.tick({});
  assert.deepEqual(plain(f.t.gps), { prev: "", next: "" });
  // Not an ident that only starts or ends with 0.
  f.tick({ gpsNext: "OSMOX0", gpsPrev: "0LOMED" });
  assert.deepEqual(plain(f.t.gps), { prev: "0LOMED", next: "OSMOX0" });
});

test("pilot log: tick reads the TDS GTNXi's PPOS and GARMIN without a GPS plan as none", () => {
  const f = flight({ gpsNext: " garmin ", gpsPrev: "PPOS" });
  f.tick({});
  assert.deepEqual(plain(f.t.gps), { prev: "", next: "" });
  f.tick({ gpsNext: "PPOS", gpsPrev: "GARMIN" });
  assert.deepEqual(plain(f.t.gps), { prev: "", next: "" });
  // Not an ident that is only like them.
  f.tick({ gpsNext: "GARMN", gpsPrev: "PPOSX" });
  assert.deepEqual(plain(f.t.gps), { prev: "PPOSX", next: "GARMN" });
  f.tick({ gpsNext: "GARMIN1", gpsPrev: "XPPOS" });
  assert.deepEqual(plain(f.t.gps), { prev: "XPPOS", next: "GARMIN1" });
});

/** A round trip from Bologna, east and home. */
const ROUND = {
  id: "round",
  points: [
    Object.assign({ ident: "LIPE" }, LIPE),
    Object.assign({ ident: "LOMED" }, onTheLine(33)),
    Object.assign({ ident: "EAST" }, offset(LIPE, 90, 30)),
    Object.assign({ ident: "LIPE" }, LIPE),
  ],
};

test("pilot log: a bounce on the takeoff of a round trip, or a touch and go at its start, isn't its landing", () => {
  // A bounce: up, down for a moment, up again.
  const f = flight({}, ROUND);
  f.tick({ gs: 10 });
  f.tick({ gs: 10, lat: LIPE.lat + 0.001 });
  f.tick({ gs: 60, ground: false, agl: 5, track: 300, lat: LIPE.lat + 0.002 });
  f.tick({ gs: 62, ground: true, agl: 0, lat: LIPE.lat + 0.003 });
  f.tick({ gs: 70, ground: false, agl: 20, lat: LIPE.lat + 0.004 });
  let { live } = f.fly([offset(LIPE, 300, 2), onTheLine(33)], AIR);
  assert.equal(live.legIndex, 2);
  assert.ok(live.passed[1] !== null);
  // A circuit and a touch and go first, then the route.
  const g = flight({}, ROUND);
  g.takeoff(30);
  g.fly(
    [offset(LIPE, 300, 2), offset(LIPE, 210, 2), offset(LIPE, 120, 1)],
    AIR,
  );
  g.tick({ ground: true, agl: 0, gs: 70 });
  g.tick({ ground: false, agl: 30, gs: 75 });
  ({ live } = g.fly([onTheLine(33), offset(onTheLine(33), 199, 1)], AIR));
  assert.equal(live.legIndex, 2);
  assert.deepEqual(
    g.legs.filter((k) => k !== null && k > 2),
    [],
  );
  // Home after the route: the landing there is its ATA.
  g.fly([ROUND.points[2], offset(LIPE, 90, 1)], AIR);
  ({ live } = g.land());
  assert.equal(live.legIndex, 3);
  assert.equal(live.passed[3], g.t.times.landing);
});

test("pilot log: a GPS plan of the departure and the destination alone isn't the leg to the destination", () => {
  // Started in the air on the first leg, the World Map's direct plan in
  // the GPS.
  const direct = { gpsPrev: "LIPE", gpsNext: "LIRJ" };
  const f = flight(
    Object.assign(
      { lat: onTheLine(20).lat, lon: onTheLine(20).lon },
      direct,
      AIR,
    ),
  );
  f.tick({});
  let { live } = f.fly(
    [onTheLine(25), onTheLine(40)],
    Object.assign({}, direct, AIR),
  );
  assert.equal(live.legIndex, 2);
  assert.deepEqual(timed(live.passed), ["LOMED"]);
  // The route saved again in flight: on as before.
  const g = flight(direct);
  g.takeoff(12);
  g.fly([onTheLine(20), onTheLine(35)], Object.assign({}, direct, AIR));
  g.route(Object.assign({}, ROUTE, { id: "lipe-lirj-2" }));
  ({ live } = g.fly(
    [onTheLine(50), onTheLine(70), onTheLine(100)],
    Object.assign({}, direct, AIR),
  ));
  assert.equal(live.legIndex, 6);
  assert.deepEqual(timed(live.passed), [
    "LIPE",
    "LOMED",
    "OSMOX",
    "GINAR",
    "AKUTO",
    "MAREL",
  ]);
  // Without LOMED: picked anew, the takeoff alone kept.
  const h = flight(direct);
  h.takeoff(12);
  h.fly([onTheLine(20), onTheLine(35)], Object.assign({}, direct, AIR));
  h.route({ id: "lipe-lirj-3", points: P.filter((p) => p !== P[1]) });
  ({ live } = h.fly(
    [onTheLine(50), onTheLine(70), onTheLine(100)],
    Object.assign({}, direct, AIR),
  ));
  assert.equal(live.legIndex, 5);
  assert.deepEqual(
    plain(live.passed).map((at) => at !== null),
    [true, true, true, true, true, false, false],
  );
});

test("pilot log: the GPS's next waypoint behind the aircraft waits until it is ahead", () => {
  const f = flight();
  f.takeoff(30);
  // On the SID, north-west, the GPS goes direct to OSMOX: behind.
  let { live } = f.fly(
    [offset(LIPE, 300, 5)],
    Object.assign({ gpsNext: "OSMOX", gpsPrev: "" }, AIR),
  );
  assert.equal(live.legIndex, 1);
  // On north-east, it stays behind; turning towards it, it is the leg
  // flown.
  ({ live } = f.fly([offset(offset(LIPE, 300, 5), 30, 3)], AIR));
  assert.equal(live.legIndex, 1);
  ({ live } = f.fly([offset(LIPE, 240, 10)], AIR));
  assert.equal(live.legIndex, 2);
  assert.equal(
    f.t.note,
    "on the leg to OSMOX (by the GPS's next waypoint; LOMED untimed at 32.8 NM)",
  );
});

test("pilot log: picked anew by the GPS's next waypoint, of a point named twice the copy nearest the aircraft's leg", () => {
  // Out to OSMOX and back over LOMED to GINAR, east of the line.
  const twice = {
    id: "twice",
    points: [
      P[0],
      P[1],
      P[2],
      Object.assign({ ident: "BACK" }, offset(onTheLine(39), 109, 6)),
      P[1],
      P[3],
    ],
  };
  for (const [at, track, want] of [
    [onTheLine(25), 199, 1],
    [offset(onTheLine(36), 109, 3), 289, 4],
  ]) {
    const f = flight({}, twice);
    f.takeoff(30);
    f.fly([at], AIR);
    f.t.restartRoute();
    f.tick({ gpsNext: "LOMED", gpsPrev: "", track });
    const { live } = f.tick({
      lat: at.lat + 0.001 * Math.cos(track * DEG),
      lon: at.lon + 0.001 * Math.sin(track * DEG),
    });
    assert.equal(live.legIndex, want, String(track));
  }
});

test("pilot log: a Direct-To to a later point on long legs, without the GPS, passes the one left out", () => {
  // Bologna, B 100 NM south, C 40 NM on at 120°, D 40 NM south of C.
  const b = offset(LIPE, 180, 100);
  const c = offset(b, 120, 40);
  const d = offset(c, 180, 40);
  const long = {
    id: "long",
    points: [
      Object.assign({ ident: "LIPE" }, LIPE),
      Object.assign({ ident: "BBB" }, b),
      Object.assign({ ident: "CCC" }, c),
      Object.assign({ ident: "DDD" }, d),
      Object.assign({ ident: "EEE" }, offset(d, 180, 40)),
    ],
  };
  const f = flight({}, long);
  f.takeoff(18);
  f.fly([offset(LIPE, 180, 50)], AIR);
  // Direct to C, 78 NM: past B once the aircraft is beyond it, 3 NM on
  // towards C: by 80 % of the way, not yet at 70 %.
  const on = (part) => ({
    lat: f.state.lat + (c.lat - f.state.lat) * part,
    lon: f.state.lon + (c.lon - f.state.lon) * part,
  });
  const at70 = on(0.7);
  const at80 = on(0.8);
  let { live } = f.fly([at70], AIR);
  assert.equal(live.legIndex, 1);
  ({ live } = f.fly([at80], AIR));
  assert.equal(live.legIndex, 2);
  assert.equal(live.passed[1], null);
  assert.equal(f.t.note, "on the leg to CCC (passed BBB untimed at 22.2 NM)");
  ({ live } = f.fly([c, offset(c, 180, 1)], AIR));
  assert.equal(live.legIndex, 3);
  assert.ok(live.passed[2] !== null);
});

test("pilot log: a deviation far off the route once it was flown, e.g. around weather, passes the points abeam", () => {
  const f = flight();
  f.takeoff(12);
  f.fly([offset(LIPE, 120, 3), onTheLine(8), onTheLine(20)], AIR);
  // 8 NM east of the line, past LOMED, OSMOX and GINAR, without the GPS.
  const east = (d) => offset(onTheLine(d), 109, 8);
  let { live } = f.fly([east(25), east(40)], AIR);
  assert.equal(live.legIndex, 2);
  ({ live } = f.fly([east(50)], AIR));
  assert.equal(live.legIndex, 3);
  ({ live } = f.fly([east(66)], AIR));
  assert.equal(live.legIndex, 4);
  assert.deepEqual(timed(live.passed), ["LIPE"]);
  ({ live } = f.fly([onTheLine(72), onTheLine(80)], AIR));
  assert.equal(live.legIndex, 5);
  assert.ok(oneByOne(f.legs));
});

test("pilot log: without the GPS's last waypoint, its next one far along the route isn't the leg flown", () => {
  for (const prev of ["", "RW12"]) {
    // Started in the air on the first leg, the GPS's next the destination.
    const at = onTheLine(20);
    const f = flight(
      Object.assign(
        { lat: at.lat, lon: at.lon, gpsPrev: prev, gpsNext: "LIRJ" },
        AIR,
      ),
    );
    f.tick({});
    const { live } = f.fly(
      [onTheLine(25), onTheLine(40)],
      Object.assign({ gpsPrev: prev, gpsNext: "LIRJ" }, AIR),
    );
    assert.equal(live.legIndex, 2, prev);
    assert.deepEqual(
      f.legs.filter((k) => k !== null && k > 2),
      [],
      prev,
    );
    // Near the last leg, it is.
    const g = toMarel();
    const near = offset(ELB, 19, 3);
    g.fly([offset(near, 289, 3)], AIR);
    const out = g.tick({ gpsPrev: prev, gpsNext: "LIRJ" });
    assert.equal(out.live.legIndex, LAST, prev);
  }
});

test("pilot log: the GPS's next waypoint within 2 NM counts as ahead, whatever the track", () => {
  const f = flight();
  f.takeoff(30);
  // On the SID, 1.5 NM north-west of LOMED, turning away from it.
  const nw = offset(point("LOMED"), 300, 1.5);
  f.fly([offset(LIPE, 300, 3), offset(nw, 19, 6), nw], AIR);
  f.t.restartRoute();
  f.tick({ gpsNext: "LOMED", track: 300 });
  f.tick({ lat: f.state.lat + 0.0005, lon: f.state.lon - 0.001 });
  assert.equal(
    f.t.note,
    "on the leg to LOMED (picked anew in the air by the GPS's next waypoint)",
  );
});

test("pilot log: the GPS's next waypoint named as the avionics name the route's point, e.g. a user waypoint", () => {
  // A VFR route of points SkyDemon names only in full, which the avionics
  // have as user waypoints, USR01 and on.
  const route = {
    id: "lipe-lirj-vfr",
    points: P.map((p, i) =>
      i === 0 || i === LAST
        ? p
        : { lat: p.lat, lon: p.lon, name: "Point " + i },
    ),
  };
  const names = route.points.map((p, i) =>
    i === 0 || i === LAST ? p.ident : "USR0" + i,
  );
  for (const named of [true, false]) {
    const f = flight(undefined, route, named ? names : null);
    f.takeoff(30);
    f.fly([offset(LIPE, 300, 5)], Object.assign({ gpsNext: "BO403" }, AIR));
    let { live } = f.fly(
      [offset(P[1], 19, 1.5)],
      Object.assign({ gpsNext: "USR01", gpsPrev: "BO403" }, AIR),
    );
    assert.equal(live.legIndex, 1);
    ({ live } = f.tick({ gpsNext: "USR02", gpsPrev: "USR01" }));
    if (named) {
      assert.equal(live.legIndex, 2);
      assert.match(
        f.t.note,
        /^on the leg to USR02 \(by the GPS's next waypoint; USR01 at 08:\d\dZ\)$/,
      );
    } else {
      // By the geometry alone: not yet, 1.5 NM before the point.
      assert.equal(live.legIndex, 1);
    }
  }
});
