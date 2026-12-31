// Unit tests of the G1000 plugin's functions: see load.js.
"use strict";

const assert = require("node:assert/strict");
const { beforeEach, test } = require("node:test");
const { URL } = require("node:url");
const {
  load,
  simVar,
  plain,
  recorded,
  quietConsole,
  TOKEN,
  provenBy,
  queryEncoded,
  cockpitKeys,
  firstSet,
  kasKnob,
  PLAN_FRAMEWORK,
  escapeRe,
} = require("./load.js");

// Every text the MFD showed in this test, and in all of them: see the
// last one.
const shown = new Set();
const every = new Set();
beforeEach(() => shown.clear());

/** The MFD's message element, as the plugin makes it. */
function mfd() {
  let text = "";
  const el = { style: {}, appendChild: () => {} };
  Object.defineProperty(el, "textContent", {
    get: () => text,
    set: (v) => {
      text = v;
      if (v) {
        shown.add(v);
        every.add(v);
      }
    },
  });
  return {
    el,
    document: {
      getElementById: () => (el.id ? el : null),
      createElement: () => el,
      body: { appendChild: () => {} },
    },
  };
}

/**
 * The framework's AvionicsPlugin, keeping its binder, as the sdk's does:
 * the G1000 MFD's unless given, its view service but nothing yet, which
 * tells the G1000, see avionicsOf.
 */
class AvionicsPlugin {
  constructor(binder = { viewService: { open: () => null } }) {
    this.binder = binder;
  }
}

/**
 * The plugin's scope, with the MFD's element and the SimVars given; fetch
 * is net.fetch, set by a test, the avionics framework has sdk's too,
 * Date.now is clock.now's, if given, and the other globals those given;
 * installed with token, if given, see load. Unless globals.holdMessages,
 * a text the MFD holds, see message, is let go at once, so that a test
 * sees each text as it comes.
 */
function plugin(values, net, sdk, clock, globals, token) {
  const screen = mfd();
  const quiet = quietConsole();
  const given = Object.assign({ setTimeout: () => 0 }, globals);
  const setTimer = given.setTimeout;
  let holdMs = NaN;
  if (!given.holdMessages) {
    given.setTimeout = (fn, ms, ...a) => {
      if (ms === holdMs) {
        fn();
        return 0;
      }
      return setTimer(fn, ms, ...a);
    };
  }
  delete given.holdMessages;
  const names = [
    "crossings",
    "levelConstraints",
    "firstLegLevel",
    "firstLegCourse",
    "vorLegCourse",
    "routeNavaids",
    "noVorText",
    "setupSummary",
    "sameSetupVar",
    "comFrequency",
    "sameComFrequency",
    "publishedChannel",
    "fieldFss",
    "fisFrequencies",
    "openaipFis",
    "CockpitSetup",
    "simText",
    "setupDoneText",
    "pickFix",
    "elevationFt",
    "altitude",
    "highest",
    "savedBefore",
    "errorText",
    "pilotText",
    "metarQnh",
    "inHgAt",
    "within",
    "message",
    "dropMessages",
    "setLevels",
    "nearestFacility",
    "nearestFix",
    "nearestAirport",
    "airportByCode",
    "resolve",
    "facility",
    "icaoOf",
    "ident",
    "userFacility",
    "planSignature",
    "routeSignature",
    "sameRoute",
    "altitudeSet",
    "setupNote",
    "takeNotes",
    "keepNotes",
    "notesQuery",
    "withFuelLine",
    "SETUP_NOTES_MAX",
    "readBacks",
    "AP_READ_JOIN_MS",
    "AP_VERIFY_MS",
    "SkyDemonConnectRoutePlugin",
    "MESSAGE_HOLD_MS",
    "BLOCKS_MS",
    "ASK_RETRY_MS",
  ];
  const out = load(
    "SkyDemonConnect/route-plugin.js",
    Object.assign(
      {
        console: quiet.console,
        document: screen.document,
        SimVar: simVar(values || {}),
        fetch: (...a) => net.fetch(...a),
        Date: clock ? { now: () => clock.now } : Date,
        msfssdk: Object.assign(
          { registerPlugin: () => {}, AvionicsPlugin },
          sdk,
        ),
      },
      given,
    ),
    names,
    token,
  );
  holdMs = out.MESSAGE_HOLD_MS;
  out.screen = screen.el;
  out.logged = quiet.logged;
  return out;
}

test("planSignature, routeSignature: null where reading the flight plan throws, logged", () => {
  const { planSignature, routeSignature, logged } = plugin();
  const fms = {
    hasPrimaryFlightPlan: () => true,
    getPrimaryFlightPlan: () => {
      throw new Error("no plan yet");
    },
  };
  assert.equal(planSignature(fms), null);
  assert.equal(routeSignature(fms), null);
  assert.deepEqual(logged.error, [
    "[SkyDemonConnect] flight plan's legs not read: no plan yet",
    "[SkyDemonConnect] flight plan's route not read: no plan yet",
  ]);
});

test("crossings: at the level of the leg from a point, or to it", () => {
  const { crossings } = plugin();
  // The second leg climbs only after its start, the third descends.
  const levels = [0, 1500, 2000, 1300];
  const atEnd = [false, false, true, false];
  assert.deepEqual(plain(crossings(levels, atEnd, NaN)), [0, 1500, 1300, 1300]);
  // The destination at 200 ft: its circuit altitude, 1200 ft.
  assert.deepEqual(plain(crossings(levels, atEnd, 200)), [0, 1500, 1300, 1200]);
  // Above the last level, none: nothing climbs to it.
  assert.deepEqual(plain(crossings([0, 1000], [false, false], 500)), [0, 0]);
});

test("levelConstraints: one descent from the top", () => {
  const { levelConstraints } = plugin();
  const levels = [0, 3000, 3000, 3000];
  const atEnd = [false, false, false, false];
  const constraints = (along) =>
    plain([...levelConstraints(levels, atEnd, 0, along).constraints]);

  assert.deepEqual(constraints([0, 20000, 40000, 60000]), [
    [1, { climb: false, feet: 3000 }],
    [3, { climb: false, feet: 1000 }],
  ]);
  // The circuit altitude too close behind the top: the top gets none.
  assert.deepEqual(constraints([0, 20000, 20500, 21000]), [
    [3, { climb: false, feet: 1000 }],
  ]);
});

test("levelConstraints: a change begun at its point is crossed at the altitude before, up and down", () => {
  const { levelConstraints } = plugin();
  const levels = [0, 6000, 8000, 6000, 6000];
  const atEnd = [false, false, true, true, false];
  const along = levels.map((_, i) => i * 40000);
  // The way down is done by the next point, no earlier.
  assert.deepEqual(
    plain([...levelConstraints(levels, atEnd, NaN, along).constraints]),
    [
      [1, { climb: true, feet: 6000 }],
      [2, { climb: false, feet: 8000 }],
      [3, { climb: false, feet: 6000 }],
    ],
  );
});

test("levelConstraints: climbs before the top, a lower one dropped", () => {
  const { levelConstraints } = plugin();
  // Crossed at 2000, 1500 twice, then 4000.
  const levels = [0, 2000, 2000, 1500, 1500, 4000, 4000];
  const atEnd = levels.map(() => false);
  const along = levels.map((_, i) => i * 10000);
  const { constraints, dropped } = levelConstraints(levels, atEnd, NaN, along);
  assert.equal(dropped, 1);
  assert.deepEqual(plain([...constraints]), [
    [1, { climb: true, feet: 2000 }],
    [4, { climb: false, feet: 4000 }],
  ]);
});

test("levelConstraints: none of 0 ft, at a destination whose circuit isn't below the last leg, nor before the first level", () => {
  const { levelConstraints } = plugin();
  const constraints = (levels, destinationFt) =>
    plain([
      ...levelConstraints(
        levels,
        levels.map(() => false),
        destinationFt,
        levels.map((_, i) => i * 20000),
      ).constraints,
    ]);
  // A field at 2,500 ft, its circuit at 3,500 ft, flown to at 3,000 ft.
  assert.deepEqual(constraints([0, 3000, 3000], 2500), [
    [1, { climb: false, feet: 3000 }],
  ]);
  assert.deepEqual(constraints([0, 0, 0, 3000, 3000], 0), [
    [2, { climb: false, feet: 3000 }],
    [4, { climb: false, feet: 1000 }],
  ]);
});

test("pickFix: the nearest, unless one ranked before is about as near", () => {
  const { pickFix } = plugin();
  const vor = { m: 50, rank: 1, within: true };
  assert.equal(pickFix([vor, { m: 55, rank: 0, within: true }]).rank, 0);
  assert.equal(pickFix([vor, { m: 70, rank: 0, within: true }]).rank, 1);
  assert.equal(pickFix([vor, { m: 20, rank: 0, within: false }]).rank, 1);
  assert.equal(pickFix([{ m: 20, rank: 0, within: false }]), null);
  assert.equal(pickFix([]), null);
});

test("elevationFt: the highest of the airport's and its runways'", () => {
  const { elevationFt } = plugin();
  assert.equal(
    elevationFt({ runways: [{ elevation: 100 }], altitude: 0 }),
    328,
  );
  assert.equal(elevationFt({ runways: [], altitude: 30.48 }), 100);
  assert.ok(Number.isNaN(elevationFt({ runways: [{}] })));
});

test("altitude: a flight level as one, e.g. FL55 as 55", () => {
  const { altitude, highest } = plugin();
  assert.deepEqual(plain(altitude(5500, true)), {
    __Type: "JS_FlightAltitude",
    altitude: 55,
    isFlightLevel: true,
  });
  assert.deepEqual(plain(altitude(4500, false)), {
    __Type: "JS_FlightAltitude",
    altitude: 4500,
    isFlightLevel: false,
  });
  assert.equal(altitude(0, true), null);

  const route = {
    levelFt: 3000,
    flightLevel: false,
    points: [
      { levelFt: 0 },
      { levelFt: 5500, flightLevel: true },
      { levelFt: 4000 },
    ],
  };
  assert.deepEqual(plain(highest(route)), { feet: 5500, flightLevel: true });
  route.points = [{ levelFt: 0 }];
  route.flightLevel = true;
  assert.deepEqual(plain(highest(route)), { feet: 3000, flightLevel: true });
});

test("savedBefore: by the route's save time, also one not known", () => {
  const { savedBefore } = plugin();
  assert.equal(savedBefore({ savedAt: 1000 }, 2000), true);
  assert.equal(savedBefore({ savedAt: 3000 }, 2000), false);
  assert.equal(savedBefore({ savedAt: 0 }, 2000), true);
});

test("errorText: the message only", () => {
  const { errorText } = plugin();
  assert.equal(errorText(new Error("no flight plan")), "no flight plan");
  assert.equal(errorText("text"), "text");
});

/**
 * Has p ask at once in the flight it just started, see newFlight, rather
 * than AFTER_START_MS after its start.
 */
function askNow(p) {
  p.askFrom = 0;
}

/**
 * A plugin as installed, its flight started at startedAt, the requests
 * never made by themselves, with token, if given: see plugin.
 */
async function installed(values, startedAt, net, token) {
  const scope = plugin(
    values,
    net || {},
    undefined,
    undefined,
    undefined,
    token,
  );
  const p = new scope.SkyDemonConnectRoutePlugin();
  p.onInstalled();
  // Once it has seen the flight start.
  await new Promise((resolve) => setImmediate(resolve));
  p.startedAt = startedAt;
  return { scope, p };
}

// In flight, far from the route's start.
const AIRBORNE = {
  "SIM ON GROUND": 0,
  "PLANE LATITUDE": 50,
  "PLANE LONGITUDE": 7,
};

/** A response of SkyDemonConnect's with route, null for a 404. */
function answer(route) {
  return {
    ok: !!route,
    status: route ? 200 : 404,
    headers: { get: () => null },
    text: () => Promise.resolve(JSON.stringify(route)),
  };
}

test("a route saved during the flight is asked about, though SkyDemonConnect wasn't up at first", async () => {
  const net = {};
  const { p } = await installed(AIRBORNE, 5000, net);
  const asked = [];
  p.ask = (route) => asked.push(route.name);
  const points = [
    { lat: 51, lon: 12 },
    { lat: 52, lon: 13 },
  ];

  const route = { id: "a", name: "A", savedAt: 6000, points };
  net.fetch = () => Promise.reject(new Error("down"));
  await p.pollOnce();
  net.fetch = () => Promise.resolve(answer(route));
  await p.pollOnce();
  assert.deepEqual(asked, ["A"]);

  // One saved before the flight isn't, also as the first.
  const old = await installed(AIRBORNE, 5000, net);
  old.p.ask = (r) => asked.push(r.name);
  net.fetch = () =>
    Promise.resolve(answer({ id: "b", name: "B", savedAt: 4000, points }));
  await old.p.pollOnce();
  assert.deepEqual(asked, ["A"]);
  // What to do comes after why, as one text with both wouldn't fit the
  // MFD's line.
  assert.equal(
    old.scope.screen.textContent,
    "SkyDemonConnect: To load B, tap Load in the EFB",
  );
  assert.deepEqual(
    old.scope.logged.log.filter((l) => / B[ ,]/.test(l)),
    [
      "[SkyDemonConnect] B not loaded: saved before flight, 200 NM away",
      "[SkyDemonConnect] To load B, tap Load in the EFB",
    ],
  );
});

test("a route saved before the flight, not loaded: both texts fit the MFD's line, with four-letter idents and its start half the world away", async () => {
  const net = {};
  const { scope, p } = await installed(AIRBORNE, 5000, net);
  p.ask = () => {};
  const route = {
    id: "far",
    name: "EDDP-EDDF",
    savedAt: 4000,
    points: [
      { lat: -50, lon: -173 },
      { lat: -51, lon: -172 },
    ],
  };
  net.fetch = () => Promise.resolve(answer(route));
  await p.pollOnce();
  const texts = scope.logged.log
    .filter((l) => /EDDP-EDDF not loaded|To load EDDP-EDDF/.test(l))
    .map((l) => l.replace("[SkyDemonConnect] ", "SkyDemonConnect: "));
  assert.equal(texts.length, 2, texts.join("\n"));
  assert.match(texts[0], / \d{5} NM away$/);
  for (const t of texts) {
    assert.ok(t.length <= 75, t.length + ": " + t);
  }
});

test("a route saved before the flight is offered once saved again, unchanged", async () => {
  const net = {};
  const { scope, p } = await installed(AIRBORNE, 5000, net);
  const asked = [];
  p.ask = (route) => asked.push(route.savedAt);
  const route = {
    id: "a",
    name: "A",
    savedAt: 4000,
    points: [
      { lat: 51, lon: 12 },
      { lat: 52, lon: 13 },
    ],
  };
  net.fetch = () => Promise.resolve(answer(route));
  await p.pollOnce();
  assert.match(
    scope.logged.log.join("\n"),
    /^\[SkyDemonConnect\] A not loaded: saved before flight, [\d.]+ NM away$/m,
  );
  assert.equal(
    scope.screen.textContent,
    "SkyDemonConnect: To load A, tap Load in the EFB",
  );
  // Again, the same save: said once.
  scope.screen.textContent = "";
  await p.pollOnce();
  assert.equal(scope.screen.textContent, "");
  assert.deepEqual(asked, []);

  net.fetch = () => Promise.resolve(answer({ ...route, savedAt: 9000 }));
  await p.pollOnce();
  assert.deepEqual(asked, [9000]);
});

test("a route is saved before the flight by the time the flight started", async () => {
  // The flight starts once the game state is ingame, after the install.
  let start;
  const started = new Promise((resolve) => {
    start = resolve;
  });
  const sdk = {
    GameState: { ingame: 3 },
    GameStateProvider: { get: () => ({}) },
    Wait: { awaitSubscribable: () => started },
  };
  const clock = { now: 1000 };
  const net = {};
  const scope = plugin(AIRBORNE, net, sdk, clock);
  const p = new scope.SkyDemonConnectRoutePlugin();
  p.onInstalled();
  clock.now = 5000;
  start();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(p.startedAt, 5000);

  const asked = [];
  p.ask = (route) => asked.push(route.name);
  const points = [
    { lat: 51, lon: 12 },
    { lat: 52, lon: 13 },
  ];
  for (const [name, savedAt] of [
    ["before", 3000],
    ["during", 6000],
  ]) {
    net.fetch = () =>
      Promise.resolve(answer({ id: name, name, savedAt, points }));
    await p.pollOnce();
  }
  assert.deepEqual(asked, ["during"]);
});

/** What setLevels tells the G1000 of points 1 on, by the levels of their legs. */
function levelsSet(points) {
  const { setLevels } = plugin(
    {},
    {},
    {
      FlightPlanSegmentType: { Enroute: 2, Destination: 3 },
    },
  );
  const route = {
    points: [{}]
      .concat(points)
      .map((p, i) => Object.assign({ lat: 50, lon: 7 + i }, p)),
  };
  const indices = points.map((_, i) => i + 1);
  const legs = indices.map(() => ({ leg: { type: 1 } }));
  const set = [];
  const fms = {
    getPrimaryFlightPlan: () => ({
      segmentsOfType: (type) => (type === 2 ? [{ segmentIndex: 1, legs }] : []),
    }),
    setUserConstraintAdvanced: (...args) => set.push(args),
  };
  const plan = {
    destination: null,
    legs: indices.map((index) => ({ index, inserted: true })),
  };
  const { missing, dropped } = setLevels(fms, route, plan);
  assert.equal(missing, 0);
  assert.equal(dropped, 0);
  return plain(set).map(([seg, leg, phase, at, m, fl]) => [
    seg,
    leg,
    phase,
    at,
    Math.round(m / 0.3048),
    fl,
  ]);
}

test("setLevels: a flight level goes to the G1000 as one", () => {
  // A climb to 3000 ft, which goes on to FL55 only after the point.
  assert.deepEqual(
    levelsSet([
      { levelFt: 3000 },
      { levelFt: 5500, flightLevel: true, levelAtEnd: true },
      { levelFt: 5500, flightLevel: true },
    ]),
    [
      [1, 0, "Climb", 1, 3000, false],
      [1, 1, "Descent", 1, 5500, true],
    ],
  );
});

test("setLevels: an altitude is a flight level where its own leg's is, not another one's of as many feet", () => {
  const feet = { levelFt: 5500 };
  const level = { levelFt: 5500, flightLevel: true };
  const none = {};
  const last = (points) => {
    const [, leg, , , ft, fl] = levelsSet(points).pop();
    return [leg, ft, fl];
  };
  assert.deepEqual(last([feet, level, level]), [0, 5500, true]);
  assert.deepEqual(last([level, feet, feet]), [0, 5500, false]);
  assert.deepEqual(
    last([level, Object.assign({ levelAtEnd: true }, feet), feet]),
    [0, 5500, true],
  );
  assert.deepEqual(last([feet, { levelFt: 3500 }, level, level]), [
    1,
    5500,
    true,
  ]);
  // A leg without one keeps that of the leg before.
  assert.deepEqual(last([{ levelFt: 3000 }, level, none, none]), [
    0,
    5500,
    true,
  ]);
});

test("a failed route is tried again once, then when saved again", async () => {
  const { scope, p } = await installed(AIRBORNE, 0);
  const route = { id: "a", name: "A", savedAt: 1000 };
  p.lastId = "a";

  p.failed(route, "A not loaded (no flight plan)");
  assert.equal(
    scope.screen.textContent,
    "SkyDemonConnect: A not loaded (no flight plan), trying again",
  );
  assert.equal(p.isNew(route), true);
  p.lastId = "a";

  p.failed(route, "A not loaded (no flight plan)");
  assert.deepEqual(scope.logged.error.slice(-2), [
    "[SkyDemonConnect] A not loaded (no flight plan)",
    "[SkyDemonConnect] To load A, tap Send to avionics in the EFB",
  ]);
  assert.equal(p.isNew(route), false);

  // Saved again unchanged: tried again, once more by itself too.
  const again = Object.assign({}, route, { savedAt: 2000 });
  assert.equal(p.isNew(again), true);
  p.lastId = "a";
  assert.equal(p.again(again), true);
});

test("a route failed for good is told SkyDemonConnect until saved again, for the EFB app to send", async () => {
  const net = {};
  const { p } = await installed(AIRBORNE, 0, net);
  const asked = [];
  p.ask = (r) => asked.push(r.savedAt);
  const route = {
    id: "a/1",
    name: "A",
    savedAt: 1000,
    points: [
      { lat: 51, lon: 12 },
      { lat: 52, lon: 13 },
    ],
  };
  let served = route;
  const failed = [];
  net.fetch = (url) => {
    failed.push(new URL(url).searchParams.get("failed"));
    return Promise.resolve(answer(served));
  };
  p.lastId = "a/1";
  p.failed(route, "A not loaded (G1000 error)");
  // Tried again: not yet.
  assert.equal(p.isNew(route), true);
  p.lastId = "a/1";
  await p.pollOnce();
  p.failed(route, "A not loaded (G1000 error)");
  await p.pollOnce();
  await p.pollOnce();
  // Saved again: told once more, as asked before the answer, then not.
  served = Object.assign({}, route, { savedAt: 2000 });
  await p.pollOnce();
  await p.pollOnce();
  assert.deepEqual(failed, [null, "a/1", "a/1", "a/1", null]);
  assert.deepEqual(asked, [2000]);
  // Failed again, also tried again, then a newer route comes: told once
  // more, then not.
  p.failed(served, "A not loaded (G1000 error)");
  p.failed(served, "A not loaded (G1000 error)");
  served = { id: "c", name: "C", savedAt: 3000, points: route.points };
  failed.length = 0;
  await p.pollOnce();
  await p.pollOnce();
  assert.deepEqual(failed, ["a/1", null]);
  assert.deepEqual(asked, [2000, 3000]);

  // Not offered, as saved before the flight, it isn't told.
  const old = await installed(AIRBORNE, 5000, net);
  served = { id: "b", name: "B", savedAt: 4000, points: route.points };
  failed.length = 0;
  await old.p.pollOnce();
  await old.p.pollOnce();
  assert.deepEqual(failed, [null, null]);
  // Nor in a new flight.
  served = { id: "c", name: "C", savedAt: 3000, points: route.points };
  p.failed(served, "C not loaded (G1000 error)");
  p.failed(served, "C not loaded (G1000 error)");
  assert.match(p.pollUrl(), /&failed=c&routeState=failed&routeOf=c&/);
  p.newFlight();
  assert.equal(p.pollUrl(), p.url);
});

test("the MFD says once that SkyDemonConnect isn't answering, and when it is back", async () => {
  const net = {};
  const { scope, p } = await installed(AIRBORNE, 0, net);
  net.fetch = () => Promise.reject(new TypeError("Failed to fetch"));
  // Less often only from the third in a row on, as it says so.
  assert.equal(await p.pollOnce(), 3000);
  assert.equal(await p.pollOnce(), 3000);
  assert.equal(scope.screen.textContent, "");
  assert.equal(await p.pollOnce(), 30000);
  assert.equal(
    scope.screen.textContent,
    "SkyDemonConnect isn't answering: start it, and tick Start with MSFS",
  );
  // The details in the log only, once in a row.
  const details = scope.logged.log.filter((l) => /Failed to fetch/.test(l));
  assert.equal(details.length, 1);
  scope.screen.textContent = "";
  await p.pollOnce();
  assert.equal(scope.screen.textContent, "");
  net.fetch = () => Promise.resolve(answer(null));
  assert.equal(await p.pollOnce(), 3000);
  assert.equal(
    scope.screen.textContent,
    "SkyDemonConnect is back: SkyDemon routes load again",
  );
  scope.screen.textContent = "";
  await p.pollOnce();
  assert.equal(scope.screen.textContent, "");

  // An answer of an error isn't no answer.
  net.fetch = () =>
    Promise.resolve({
      ok: false,
      status: 500,
      headers: { get: () => null },
      text: () => Promise.resolve(""),
    });
  for (const wait of [3000, 3000, 30000]) {
    assert.equal(await p.pollOnce(), wait);
  }
  assert.equal(
    scope.screen.textContent,
    "SkyDemonConnect answers with an error: see SkyDemonConnect.log",
  );

  // Down once only: nothing said.
  net.fetch = () => Promise.resolve(answer(null));
  await p.pollOnce();
  scope.screen.textContent = "";
  net.fetch = () => Promise.reject(new TypeError("Failed to fetch"));
  await p.pollOnce();
  net.fetch = () => Promise.resolve(answer(null));
  await p.pollOnce();
  assert.equal(scope.screen.textContent, "");
});

test("a new flight counts SkyDemonConnect's failed requests anew, and says it isn't answering again", async () => {
  const net = {};
  const { scope, p } = await installed(AIRBORNE, 0, net);
  net.fetch = () => Promise.reject(new TypeError("Failed to fetch"));
  for (const wait of [3000, 3000, 30000]) {
    assert.equal(await p.pollOnce(), wait);
  }
  assert.match(scope.screen.textContent, /isn't answering/);
  scope.screen.textContent = "";
  p.newFlight();
  p.askFrom = 0;
  // As in the first flight: less often, and said, only from the third.
  for (const wait of [3000, 3000]) {
    assert.equal(await p.pollOnce(), wait);
  }
  assert.equal(scope.screen.textContent, "");
  assert.equal(await p.pollOnce(), 30000);
  assert.equal(
    scope.screen.textContent,
    "SkyDemonConnect isn't answering: start it, and tick Start with MSFS",
  );
});

test("a request of the flight before, failing once the next started, counts for nothing in it", async () => {
  const net = {};
  const { scope, p } = await installed(AIRBORNE, 0, net);
  net.fetch = () => Promise.reject(new TypeError("Failed to fetch"));
  for (const wait of [3000, 3000]) {
    assert.equal(await p.pollOnce(), wait);
  }
  let fail = () => {};
  net.fetch = () =>
    new Promise((_, reject) => {
      fail = () => reject(new TypeError("Failed to fetch"));
    });
  const asking = p.pollOnce();
  await new Promise((resolve) => setImmediate(resolve));
  p.newFlight();
  fail();
  assert.equal(await asking, 3000);
  assert.equal(p.failures, 0);
  assert.equal(scope.screen.textContent, "");
});

test("a new flight asks AFTER_START_MS after it started, also where a poll waited RETRY_MS", async () => {
  const clock = timers();
  const net = {};
  const scope = plugin(AIRBORNE, net, undefined, undefined, clock);
  const p = new scope.SkyDemonConnectRoutePlugin();
  p.onInstalled();
  await new Promise((resolve) => setImmediate(resolve));
  let asked = 0;
  net.fetch = () => {
    asked++;
    return Promise.reject(new TypeError("Failed to fetch"));
  };
  // Down: from the third failure on, the next poll waits 30 s.
  const settle = async () => {
    for (let i = 0; i < 10; i++) {
      await new Promise((resolve) => setImmediate(resolve));
    }
  };
  clock.tick(8000);
  await settle();
  for (let i = 0; i < 2; i++) {
    clock.tick(3000);
    await settle();
  }
  assert.equal(asked, 3);
  assert.equal(p.failures, 3);
  // Restarted 2 s later: asked again 8 s after that, not 30 s after the
  // last failure.
  clock.tick(2000);
  p.newFlight();
  p.askFrom = 0;
  clock.tick(7999);
  await settle();
  assert.equal(asked, 3);
  clock.tick(1);
  await settle();
  assert.equal(asked, 4);
  assert.equal(p.failures, 1);
  // The poll of the flight before is gone, not one more from now on: down
  // again, the next is 30 s after the third failure.
  for (const wait of [3000, 3000, 29999]) {
    clock.tick(wait);
    await settle();
  }
  assert.equal(asked, 6);
});

test("installed, the set-up's texts of ' ( ) ! * and beyond ASCII are proven as the sim's browser engine sends them", async () => {
  const net = {};
  const { scope, p } = await installed(AIRBORNE, 0, net, TOKEN);
  // Taken only as proven: asked about, and SkyDemonConnect never down.
  const asked = [];
  p.ask = (r) => asked.push(r.name);
  const downs = [];
  const down = p.down.bind(p);
  p.down = (e, text) => {
    downs.push(text);
    return down(e, text);
  };
  const route = {
    id: "a",
    name: "A",
    savedAt: 1000,
    points: [
      { lat: 51, lon: 12 },
      { lat: 52, lon: 13 },
    ],
  };
  // Proven of the target as the engine sends it, see provenBy.
  const proven = provenBy(TOKEN, answer(route));
  const urls = [];
  net.fetch = (url, init) => {
    urls.push(url);
    return proven(url, init);
  };
  const text = "Fuel and payload, SkyDemon's (40 L!) * Zürich ✈ 𝄞";
  for (const [name, set] of [
    ["setupState", () => (p.setup.state = text)],
    ["setup", () => (p.setupDone = text)],
  ]) {
    set();
    askNow(p);
    p.lastId = null;
    asked.length = 0;
    assert.equal(await p.pollOnce(), 3000, name);
    assert.deepEqual([asked, downs], [["A"], []], name);
    assert.equal(scope.screen.textContent, "", name);
    // Each value as RFC 3986 has it, which the engine leaves as it is.
    const url = urls[urls.length - 1];
    const u = new URL(url);
    assert.equal(u.href, url, name);
    assert.equal(u.searchParams.get(name), text, name);
    assert.match(
      url,
      new RegExp("&" + name + "=" + escapeRe(queryEncoded(text))),
    );
  }
});

test("the MFD says another program answering after none did, at once", async () => {
  const net = {};
  const { scope, p } = await installed(AIRBORNE, 0, net, TOKEN);
  net.fetch = () => Promise.reject(new TypeError("Failed to fetch"));
  for (let i = 0; i < 3; i++) {
    await p.pollOnce();
  }
  assert.equal(
    scope.screen.textContent,
    "SkyDemonConnect isn't answering: start it, and tick Start with MSFS",
  );
  net.fetch = () =>
    Promise.resolve(
      answer({
        id: "a",
        name: "A",
        points: [
          { lat: 51, lon: 12 },
          { lat: 52, lon: 13 },
        ],
      }),
    );
  assert.equal(await p.pollOnce(), 30000);
  assert.equal(
    scope.screen.textContent,
    "Another program or an older SkyDemonConnect answers: routes not taken",
  );
  scope.screen.textContent = "";
  await p.pollOnce();
  assert.equal(scope.screen.textContent, "");
});

test("installed, the plugin takes routes only of the copy that installed it", async () => {
  const net = {};
  const { scope, p } = await installed(AIRBORNE, 0, net, TOKEN);
  const asked = [];
  p.ask = (route) => asked.push(route.name);
  const route = {
    id: "a",
    name: "A",
    savedAt: 1000,
    points: [
      { lat: 51, lon: 12 },
      { lat: 52, lon: 13 },
    ],
  };
  // Another program's answers, with no proof or another's, are none.
  net.fetch = () => Promise.resolve(answer(route));
  assert.equal(await p.pollOnce(), 3000);
  net.fetch = provenBy("another copy's token!!!", answer(route));
  assert.equal(await p.pollOnce(), 3000);
  assert.equal(scope.screen.textContent, "");
  assert.equal(await p.pollOnce(), 30000);
  assert.equal(
    scope.screen.textContent,
    "Another program or an older SkyDemonConnect answers: routes not taken",
  );
  assert.deepEqual(asked, []);

  // Each request has a nonce of its own, which the proof is of.
  const nonces = new Set();
  const proven = provenBy(TOKEN, answer(route));
  net.fetch = (url) => {
    nonces.add(new URL(url).searchParams.get("nonce"));
    return proven(url);
  };
  assert.equal(await p.pollOnce(), 3000);
  assert.equal(
    scope.screen.textContent,
    "SkyDemonConnect is back: SkyDemon routes load again",
  );
  assert.deepEqual(asked, ["A"]);
  await p.pollOnce();
  assert.equal(nonces.size, 2);
  for (const n of nonces) {
    assert.match(n, /^[0-9a-f]{32}$/);
  }
});

test("the MFD says once why SkyDemonConnect has no route", async () => {
  const net = {};
  const { scope, p } = await installed(AIRBORNE, 0, net);
  const why = (reason) => () =>
    Promise.resolve({
      ok: false,
      status: 404,
      headers: { get: () => null },
      text: () => Promise.resolve(JSON.stringify({ reason })),
    });
  net.fetch = why("SkyDemon's Routes folder can't be read: see the log");
  await p.pollOnce();
  assert.equal(
    scope.screen.textContent,
    "SkyDemonConnect: SkyDemon's Routes folder can't be read: see the log",
  );
  scope.screen.textContent = "";
  await p.pollOnce();
  assert.equal(scope.screen.textContent, "");
  net.fetch = why("the route saved last can't be read: see the log");
  await p.pollOnce();
  assert.match(scope.screen.textContent, /the route saved last can't be read/);
  // None saved yet, also from an older SkyDemonConnect: nothing said.
  scope.screen.textContent = "";
  net.fetch = why("");
  await p.pollOnce();
  net.fetch = () =>
    Promise.resolve({
      ok: false,
      status: 404,
      headers: { get: () => null },
      text: () => Promise.resolve("not JSON"),
    });
  await p.pollOnce();
  assert.equal(scope.screen.textContent, "");
});

test("poll: again after 3 s, after 30 s from the third request in a row SkyDemonConnect doesn't answer", async () => {
  const waits = [];
  const net = {};
  const scope = plugin(AIRBORNE, net, {}, null, {
    setTimeout: (fn, ms) => waits.push(ms),
  });
  const p = new scope.SkyDemonConnectRoutePlugin();
  p.onInstalled();
  await new Promise((resolve) => setImmediate(resolve));
  waits.length = 0;
  net.fetch = () => Promise.reject(new TypeError("Failed to fetch"));
  for (let i = 0; i < 3; i++) {
    await p.poll();
  }
  net.fetch = () => Promise.resolve(answer(null));
  await p.poll();
  // A poll that throws asks again as usual.
  p.pollOnce = () => Promise.reject(new Error("bug"));
  await p.poll();
  // fetchWithin's own timers are 10 s, the MFD's message's 12 s.
  assert.deepEqual(
    waits.filter((ms) => ms !== 10000 && ms !== 12000),
    [3000, 3000, 30000, 3000, 3000],
  );
});

test("an updated SkyDemonConnect is said once, an unreadable route logged", async () => {
  const net = {};
  const { scope, p } = await installed(AIRBORNE, 0, net);
  const asked = [];
  p.ask = (route) => asked.push(route.name);
  net.fetch = () =>
    Promise.resolve({
      ok: true,
      status: 200,
      headers: {
        get: (name) => (name === "Skydemonconnect-Plugin" ? "newer" : null),
      },
      text: () => Promise.resolve("<html>"),
    });
  assert.equal(await p.pollOnce(), 3000);
  assert.equal(
    scope.screen.textContent,
    "SkyDemonConnect was updated: restart MSFS to update its plugin",
  );
  assert.match(
    scope.logged.error.join("\n"),
    /unreadable route: Unexpected token/,
  );
  scope.screen.textContent = "";
  await p.pollOnce();
  assert.equal(scope.screen.textContent, "");
  assert.deepEqual(asked, []);

  // An update that waits for MSFS to close: quit it, a restart may be
  // too quick; one refused, run as administrator: the tray tells.
  for (const [header, want] of [
    ["updating", "quit MSFS"],
    ["refused", "see its tray menu"],
  ]) {
    const waiting = await installed(AIRBORNE, 0, net);
    net.fetch = () =>
      Promise.resolve({
        ok: false,
        status: 404,
        headers: {
          get: (name) => (name === "Skydemonconnect-Plugin" ? header : null),
        },
        text: () => Promise.resolve(JSON.stringify({ reason: "" })),
      });
    await waiting.p.pollOnce();
    assert.equal(
      waiting.scope.screen.textContent,
      "SkyDemonConnect was updated: " + want + " to update its plugin",
    );
  }
});

test("an unreadable route is said once, until one can be read", async () => {
  const net = {};
  const { scope, p } = await installed(AIRBORNE, 0, net);
  const unreadable = () =>
    Promise.resolve({
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: () => Promise.resolve("<html>"),
    });
  // Logged as an error once too, not at each poll.
  const logged = () =>
    scope.logged.error.filter((l) => l.includes("unreadable route: ")).length;
  net.fetch = unreadable;
  assert.equal(await p.pollOnce(), 3000);
  assert.equal(
    scope.screen.textContent,
    "SkyDemonConnect's route can't be read",
  );
  scope.screen.textContent = "";
  await p.pollOnce();
  assert.equal(scope.screen.textContent, "");
  assert.equal(logged(), 1);
  net.fetch = () => Promise.resolve(answer(null));
  await p.pollOnce();
  net.fetch = unreadable;
  await p.pollOnce();
  assert.equal(
    scope.screen.textContent,
    "SkyDemonConnect's route can't be read",
  );
  assert.equal(logged(), 2);

  // JSON that isn't a route of two points or more is one too, said as
  // such, not a fault of the poll's.
  net.fetch = () => Promise.resolve(answer(null));
  await p.pollOnce();
  scope.screen.textContent = "";
  net.fetch = () =>
    Promise.resolve({
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: () => Promise.resolve(JSON.stringify({ id: "x", name: "X" })),
    });
  assert.equal(await p.pollOnce(), 3000);
  assert.equal(
    scope.screen.textContent,
    "SkyDemonConnect's route can't be read",
  );
  assert.doesNotMatch(scope.logged.error.join("\n"), /poll:/);

  // Said again in the next flight.
  scope.screen.textContent = "";
  p.newFlight();
  askNow(p);
  await p.pollOnce();
  assert.equal(
    scope.screen.textContent,
    "SkyDemonConnect's route can't be read",
  );
});

test("pilotText: plain words for pilots, the details in the log", () => {
  const { pilotText, logged } = plugin();
  const late = new Error("no answer in 10 s");
  late.timedOut = true;
  assert.equal(
    pilotText(late, "x had an error", "x didn't answer"),
    "x didn't answer",
  );
  assert.equal(
    pilotText(
      new TypeError("a is undefined"),
      "x had an error",
      "x didn't answer",
    ),
    "x had an error",
  );
  assert.match(logged.error.join("\n"), /a is undefined/);
});

/**
 * Timers on a clock of their own: tick(ms) moves it on and runs the
 * timers due by then, pending holds the others, by ID.
 */
function timers() {
  const pending = new Map();
  let now = 0;
  let id = 0;
  return {
    pending,
    setTimeout: (fn, ms) => {
      pending.set(++id, { fn, at: now + ms });
      return id;
    },
    clearTimeout: (t) => pending.delete(t),
    tick: (ms) => {
      now += ms;
      for (const [t, { fn, at }] of pending) {
        if (at <= now) {
          pending.delete(t);
          fn();
        }
      }
    },
  };
}

test("message: hidden 12 s after the last one", () => {
  const clock = timers();
  const { message, screen } = plugin({}, {}, {}, null, clock);
  message("A loaded");
  assert.equal(screen.style.display, "block");
  clock.tick(11999);
  assert.equal(screen.style.display, "block");
  clock.tick(1);
  assert.equal(screen.style.display, "none");

  // A text shown meanwhile has its own 12 s.
  message("A loaded");
  clock.tick(6000);
  message("B loaded");
  clock.tick(6000);
  assert.equal(screen.style.display, "block");
  clock.tick(6000);
  assert.equal(screen.style.display, "none");
  assert.equal(screen.textContent, "SkyDemonConnect: B loaded");
  assert.equal(clock.pending.size, 0);
});

test("message: in the middle of the page, up to two thirds of it wide", () => {
  const body = { children: [], appendChild: (el) => body.children.push(el) };
  const { message } = plugin(
    {},
    {},
    {},
    null,
    Object.assign(timers(), {
      document: {
        getElementById: () => null,
        createElement: () => {
          const el = { style: {}, children: [] };
          el.appendChild = (child) => el.children.push(child);
          return el;
        },
        body,
      },
    }),
  );
  message("A loaded");
  // A row over the whole width holds the box: placed at the middle by its
  // own left edge, the box would get half of it, whatever its max-width.
  const [row] = body.children;
  const [box] = row.children;
  assert.equal(box.id, "skydemon-connect-message");
  assert.equal(box.textContent, "SkyDemonConnect: A loaded");
  assert.match(row.style.cssText, /^position:absolute;left:0;right:0;top:7%;/);
  assert.match(row.style.cssText, /display:flex;justify-content:center/);
  assert.match(row.style.cssText, /pointer-events:none/);
  assert.match(box.style.cssText, /max-width:66%/);
  assert.doesNotMatch(box.style.cssText, /position|left|transform/);
});

test("message: each text stays 6 s, the texts after it wait their turn", () => {
  const clock = timers();
  const { message, screen } = plugin(
    {},
    {},
    {},
    null,
    Object.assign({ holdMessages: true }, clock),
  );
  message("SkyDemonConnect was updated: restart MSFS", true, true);
  // The same text waits once.
  message("A starts 42 NM away");
  message("A starts 42 NM away");
  clock.tick(5999);
  assert.equal(screen.textContent, "SkyDemonConnect was updated: restart MSFS");
  assert.equal(screen.style.borderColor, "#ffff00");
  clock.tick(1);
  assert.equal(screen.textContent, "SkyDemonConnect: A starts 42 NM away");
  assert.equal(screen.style.borderColor, "#00ffff");
  // Not a warning, held all the same.
  message("B loaded");
  assert.equal(screen.textContent, "SkyDemonConnect: A starts 42 NM away");
  clock.tick(6000);
  assert.equal(screen.textContent, "SkyDemonConnect: B loaded");
  clock.tick(12000);
  assert.equal(screen.style.display, "none");
  assert.equal(clock.pending.size, 0);

  // Of those waiting three are kept: a newer one drops the oldest that
  // isn't a warning, else the oldest.
  message("C not loaded", true);
  message("X not loaded", true);
  message("D loaded");
  message("E loaded");
  message("F loaded");
  const seen = () => {
    const out = [];
    for (let i = 0; i < 3; i++) {
      clock.tick(6000);
      out.push(screen.textContent.replace("SkyDemonConnect: ", ""));
    }
    return out;
  };
  assert.deepEqual(seen(), ["X not loaded", "E loaded", "F loaded"]);
  clock.tick(12000);
  message("C not loaded", true);
  for (const name of ["W", "X", "Y", "Z"]) {
    message(name + " not loaded", true);
  }
  assert.deepEqual(seen(), ["X not loaded", "Y not loaded", "Z not loaded"]);
  clock.tick(12000);
  assert.equal(screen.style.display, "none");
  assert.equal(clock.pending.size, 0);
});

test("message: a text again waits as it came last; a flight left drops those waiting", async () => {
  const clock = timers();
  const { message, dropMessages, screen } = plugin(
    {},
    {},
    {},
    null,
    Object.assign({ holdMessages: true }, clock),
  );
  const seen = (n) => {
    const out = [];
    for (let i = 0; i < n; i++) {
      clock.tick(6000);
      out.push(screen.textContent.replace("SkyDemonConnect: ", ""));
    }
    return out;
  };
  message("S shown");
  message("A");
  message("B");
  message("A");
  // The text shown, again after others: it comes after them.
  message("S shown");
  assert.deepEqual(seen(3), ["B", "A", "S shown"]);
  // Again with none waiting: it stays as it is, hidden as at first.
  message("S shown");
  assert.deepEqual(seen(1), ["S shown"]);
  clock.tick(6000);
  assert.equal(screen.style.display, "none");
  clock.tick(6000);

  message("C");
  message("D");
  dropMessages();
  clock.tick(6000);
  assert.equal(screen.textContent, "SkyDemonConnect: C");
  clock.tick(12000);
  assert.equal(screen.style.display, "none");
  assert.equal(clock.pending.size, 0);

  // The plugin drops them as the flight is left.
  const later = timers();
  const scope = plugin(
    AIRBORNE,
    {},
    {},
    null,
    Object.assign({ holdMessages: true }, later),
  );
  const p = new scope.SkyDemonConnectRoutePlugin();
  p.onInstalled();
  await new Promise((resolve) => setImmediate(resolve));
  scope.message("E", true);
  scope.message("F");
  p.leaveFlight();
  later.tick(6000);
  assert.equal(scope.screen.textContent, "SkyDemonConnect: E");
});

test("message: what to do with a route saved before the flight is dropped while it waits, as the route is saved again and asked about", async () => {
  const clock = timers();
  const net = {};
  const scope = plugin(
    AIRBORNE,
    net,
    {},
    null,
    Object.assign({ holdMessages: true }, clock),
  );
  const p = new scope.SkyDemonConnectRoutePlugin();
  p.onInstalled();
  await new Promise((resolve) => setImmediate(resolve));
  p.startedAt = 5000;
  const asked = [];
  p.ask = (route) => asked.push(route.savedAt);
  const route = {
    id: "a",
    name: "A",
    savedAt: 4000,
    points: [
      { lat: 51, lon: 12 },
      { lat: 52, lon: 13 },
    ],
  };
  net.fetch = () => Promise.resolve(answer(route));
  await p.pollOnce();
  assert.match(scope.screen.textContent, /^SkyDemonConnect: A not loaded: /);
  // Saved again within the hold of the first text: asked about, and the
  // text to save it again never comes.
  net.fetch = () => Promise.resolve(answer({ ...route, savedAt: 9000 }));
  await p.pollOnce();
  assert.deepEqual(asked, [9000]);
  clock.tick(6000);
  assert.match(scope.screen.textContent, /^SkyDemonConnect: A not loaded: /);
  assert.ok(
    scope.logged.log.includes(
      "[SkyDemonConnect] To load A, tap Load in the EFB",
    ),
  );
});

test("SkyDemonConnect back isn't replaced by the update's warning in the same answer", async () => {
  const clock = timers();
  const net = {};
  const scope = plugin(
    AIRBORNE,
    net,
    {},
    null,
    Object.assign({ holdMessages: true }, clock),
  );
  const p = new scope.SkyDemonConnectRoutePlugin();
  p.onInstalled();
  await new Promise((resolve) => setImmediate(resolve));
  net.fetch = () => Promise.reject(new TypeError("Failed to fetch"));
  for (let i = 0; i < 3; i++) {
    await p.pollOnce();
  }
  clock.tick(6000);
  net.fetch = () =>
    Promise.resolve({
      ok: false,
      status: 404,
      headers: {
        get: (name) => (name === "Skydemonconnect-Plugin" ? "newer" : null),
      },
      text: () => Promise.resolve(JSON.stringify({ reason: "" })),
    });
  await p.pollOnce();
  assert.equal(
    scope.screen.textContent,
    "SkyDemonConnect is back: SkyDemon routes load again",
  );
  clock.tick(6000);
  assert.equal(
    scope.screen.textContent,
    "SkyDemonConnect was updated: restart MSFS to update its plugin",
  );
});

test("the update's warning isn't replaced by the reason in the same answer", async () => {
  const clock = timers();
  const net = {};
  const scope = plugin(
    AIRBORNE,
    net,
    {},
    null,
    Object.assign({ holdMessages: true }, clock),
  );
  const p = new scope.SkyDemonConnectRoutePlugin();
  p.onInstalled();
  await new Promise((resolve) => setImmediate(resolve));
  net.fetch = () =>
    Promise.resolve({
      ok: false,
      status: 404,
      headers: {
        get: (name) => (name === "Skydemonconnect-Plugin" ? "newer" : null),
      },
      text: () =>
        Promise.resolve(JSON.stringify({ reason: "no route saved today" })),
    });
  await p.pollOnce();
  assert.equal(
    scope.screen.textContent,
    "SkyDemonConnect was updated: restart MSFS to update its plugin",
  );
  clock.tick(6000);
  assert.equal(
    scope.screen.textContent,
    "SkyDemonConnect: no route saved today",
  );
});

test("within: no answer in time fails as late, after calling late", async () => {
  const clock = timers();
  const { within, pilotText } = plugin({}, {}, {}, null, clock);
  const called = [];
  const late = () => called.push(true);
  const req = within(new Promise(() => {}), 10000, late);
  clock.tick(9999);
  assert.deepEqual(called, []);
  clock.tick(1);
  assert.deepEqual(called, [true]);
  const e = await req.then(
    () => assert.fail("answered"),
    (e) => e,
  );
  assert.equal(e.message, "no answer in 10 s");
  assert.equal(e.timedOut, true);
  assert.equal(
    pilotText(e, "x had an error", "x didn't answer"),
    "x didn't answer",
  );

  // An answer or an error in time is that, and its timer stopped.
  assert.equal(await within(Promise.resolve(7), 10000, late), 7);
  await assert.rejects(
    within(Promise.reject(new Error("refused")), 10000, late),
    (e) => e.message === "refused" && !e.timedOut,
  );
  assert.equal(clock.pending.size, 0);
  clock.tick(10000);
  assert.deepEqual(called, [true]);
});

test("a route replaced while it loaded isn't to be saved again", async () => {
  const { scope, p } = await installed(AIRBORNE, 0);
  p.lastId = "b";
  p.failed({ id: "a", name: "A", savedAt: 1 }, "A not loaded: x", true);
  assert.equal(scope.screen.textContent, "SkyDemonConnect: A not loaded: x");
  assert.equal(p.lastId, "b");
  assert.equal(p.failedSave, null);
});

test("a load the pilot chose LOAD for is tried again without asking", async () => {
  const net = {};
  const { p } = await installed(AIRBORNE, 0, net);
  const asked = [];
  const loaded = [];
  p.ask = (route) => asked.push(route.name);
  p.load = (route, unasked) => loaded.push([route.name, !!unasked]);
  const route = {
    id: "a",
    name: "A",
    savedAt: 5,
    points: [
      { lat: 51, lon: 12 },
      { lat: 52, lon: 13 },
    ],
  };
  net.fetch = () => Promise.resolve(answer(route));

  p.lastId = "a";
  p.failed(route, "A not loaded: x", true);
  await p.pollOnce();
  assert.deepEqual(asked, []);
  assert.deepEqual(loaded, [["A", false]]);

  // Not chosen, e.g. a failed offer: asked again.
  const other = Object.assign({}, route, { id: "b", name: "B" });
  net.fetch = () => Promise.resolve(answer(other));
  await p.pollOnce();
  p.failed(other, "B not offered: x", false);
  await p.pollOnce();
  assert.deepEqual(asked, ["B", "B"]);
});

test("a retry at the start, the start left since, says so", async () => {
  const net = {};
  const { scope, p } = await installed(AIRBORNE, 5000, net);
  const route = {
    id: "a",
    name: "A",
    savedAt: 4000,
    points: [
      { lat: 51, lon: 12 },
      { lat: 52, lon: 13 },
    ],
  };
  net.fetch = () => Promise.resolve(answer(route));
  p.lastId = "a";
  p.failed(route, "A not loaded: x", false);
  assert.match(scope.screen.textContent, /trying again$/);
  await p.pollOnce();
  assert.deepEqual(scope.logged.error.slice(-2), [
    "[SkyDemonConnect] A not loaded: the aircraft moved off first",
    "[SkyDemonConnect] To load A, tap Load in the EFB",
  ]);
  assert.deepEqual(toldOf(p), ["old", "a", null]);
  // Saved again: offered anew.
  assert.equal(p.isNew(Object.assign({}, route, { savedAt: 6000 })), true);
});

// The framework's enums, as far as the lookups and loads use them.
const S = { Airport: "sA", Intersection: "sW", Vor: "sV", Ndb: "sN" };
const T = { Airport: "A", Intersection: "W", VOR: "V", NDB: "N", USR: "U" };
const BY_SEARCH = { sA: "A", sW: "W", sV: "V", sN: "N" };

/** A facility of type at a position: its ICAO string has ident. */
function fac(type, id, lat, lon) {
  return { icao: type + "ED    " + id.padEnd(5), lat, lon };
}

/**
 * The sim's facility loader with facilities: each nearest search finds
 * all of its kind, but none of the searches in hang answer. starts counts
 * the search sessions started.
 */
function facLoader(facilities, hang) {
  const loader = {
    starts: 0,
    startNearestSearchSession: (search) => {
      loader.starts++;
      return Promise.resolve({
        searchNearest: () =>
          hang && hang.has(search)
            ? new Promise(() => {})
            : Promise.resolve({
                added: facilities
                  .filter((f) => f.icao[0] === BY_SEARCH[search])
                  .map((f) => f.icao),
                removed: [],
              }),
      });
    },
    getFacility: (type, icao) => {
      const f = facilities.find((x) => x.icao === icao);
      return f ? Promise.resolve(f) : Promise.reject(new Error("none"));
    },
  };
  return loader;
}

/** The framework's parts the loads use. */
const FRAMEWORK = {
  FacilitySearchType: S,
  FacilityType: T,
  ...PLAN_FRAMEWORK,
};

/**
 * Timers that fire, on their own, those of the delays in now, as the
 * sim's would: the others never.
 */
function someTimers(now) {
  return {
    setTimeout: (fn, ms) => (now.includes(ms) ? setImmediate(fn) : null),
    clearTimeout: (t) => t && clearImmediate(t),
  };
}

// A route from EDAA to EDBB by a reporting point, and the sim's airports.
const LOAD_ROUTE = {
  id: "r",
  name: "Aa - Bb",
  savedAt: 1,
  points: [
    { lat: 50, lon: 7, aerodrome: true, type: "Aerodrome" },
    { lat: 50, lon: 7.5, type: "ReportingPoint", levelFt: 3000 },
    { lat: 50, lon: 8, aerodrome: true, type: "Aerodrome" },
  ],
};
const AIRPORTS = [fac("A", "EDAA", 50, 7), fac("A", "EDBB", 50, 8)];
// On the ground at the route's start.
const AT_START = {
  "SIM ON GROUND": 1,
  "PLANE LATITUDE": 50,
  "PLANE LONGITUDE": 7,
};

/**
 * A G1000 v1 with a plugin installed, its own route loaded, its FMS's
 * waypoints refused where refuse says, searches hang as for facLoader,
 * timers fired as for someTimers, else as clock has them, fetch
 * net.fetch, if net is given, the globals of garminsdk, e.g. v2's, the
 * framework's parts of sdk over FRAMEWORK, and Date.now date.now's, if
 * given: { scope, p, fms, inserted, sim }, sim the SimVars, to change.
 */
async function g1000(values, opts) {
  const o = opts || {};
  const sim = Object.assign({}, values);
  const scope = plugin(
    sim,
    o.net || {},
    Object.assign({}, FRAMEWORK, o.sdk),
    o.date,
    Object.assign(
      {},
      o.clock || someTimers(o.timers || []),
      o.garminsdk && { garminsdk: o.garminsdk },
    ),
  );
  const p = new scope.SkyDemonConnectRoutePlugin();
  p.onInstalled();
  await new Promise((resolve) => setImmediate(resolve));
  p.ownLoaded = Promise.resolve();
  const legs = [];
  const inserted = [];
  const plan = {
    segmentsOfType: (type) => (type === 2 ? [{ segmentIndex: 1, legs }] : []),
    calculate: () => Promise.resolve(),
    legs: () => legs.values(),
  };
  const fms = {
    legs,
    facLoader: facLoader(o.facilities || AIRPORTS, o.hang),
    hasPrimaryFlightPlan: () => true,
    emptyPrimaryFlightPlan: () => {
      legs.length = 0;
      return Promise.resolve();
    },
    getPrimaryFlightPlan: () => plan,
    setOrigin: () => {},
    setDestination: () => {},
    addUserFacility: () => {},
    removeUserFacility: () => {},
    insertWaypoint: (segment, f) => {
      if (o.refuse) {
        return undefined;
      }
      inserted.push(f.icao);
      legs.push({ leg: { type: 1, fixIcao: f.icao } });
      return {};
    },
    setUserConstraintAdvanced: () => {},
  };
  p.binder = { fms, viewService: o.views };
  return { scope, p, fms, inserted, sim };
}

/**
 * Has the G1000 of g1000 done with its own route, which left the flight
 * plan as it is: see ownSettled.
 */
function ownLoad(scope, p) {
  p.ownLoaded = Promise.resolve();
  p.ownPlan = scope.planSignature(p.binder.fms);
}

test("loadNow: at the start, by DEP-DEST, without asking", async () => {
  const { scope, p, inserted } = await g1000(AT_START);
  p.lastId = "r";
  await p.loadNow(LOAD_ROUTE, true);
  assert.equal(scope.screen.textContent, "SkyDemonConnect: EDAA-EDBB loaded");
  assert.deepEqual(inserted, ["USD    VRP01"]);
  // Its name from then on, also to ask by.
  assert.equal(p.nameOf(LOAD_ROUTE), "EDAA-EDBB");
});

test("loadNow: unasked, a newer route or the start left meanwhile", async () => {
  const { p, inserted } = await g1000(AT_START);
  const asked = [];
  p.ask = (route) => asked.push(route.id);
  p.lastId = "newer";
  await p.loadNow(LOAD_ROUTE, true);
  assert.deepEqual(inserted, []);
  assert.deepEqual(asked, []);

  const away = await g1000(AIRBORNE);
  away.p.ask = (route) => asked.push(route.id);
  away.p.lastId = "r";
  await away.p.loadNow(LOAD_ROUTE, true);
  assert.deepEqual(away.inserted, []);
  assert.deepEqual(asked, ["r"]);
});

test("loadNow: a load the G1000 refuses, and one without some points", async () => {
  const { scope, p } = await g1000(AT_START, { refuse: true });
  p.lastId = "r";
  await p.loadNow(LOAD_ROUTE, true);
  assert.equal(
    scope.screen.textContent,
    "SkyDemonConnect: EDAA-EDBB loaded without 1 point, 1 altitude",
  );

  // v2's loader refuses the whole route: tried again.
  const v2 = await g1000(AT_START);
  v2.p.version = "v2";
  v2.scope.SkyDemonConnectRoutePlugin; // the same scope
  v2.p.lastId = "r";
  const garmin = plugin(
    AT_START,
    {},
    FRAMEWORK,
    null,
    Object.assign(someTimers([]), {
      garminsdk: {
        GarminPrimaryFlightPlanRouteLoader: class {
          loadRoute() {
            return Promise.resolve(false);
          }
        },
      },
    }),
  );
  const refused = new garmin.SkyDemonConnectRoutePlugin();
  refused.onInstalled();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(refused.version, "v2");
  refused.ownLoaded = Promise.resolve();
  refused.binder = v2.p.binder;
  refused.lastId = "r";
  await refused.loadNow(LOAD_ROUTE, true);
  assert.equal(
    garmin.screen.textContent,
    "SkyDemonConnect: EDAA-EDBB not loaded (G1000 refused it), trying again",
  );
  assert.equal(refused.lastId, null);
  // Refused again: failed for good, SkyDemonConnect told why.
  refused.lastId = "r";
  await refused.loadNow(LOAD_ROUTE, true);
  assert.deepEqual(garmin.logged.error.slice(-2), [
    "[SkyDemonConnect] EDAA-EDBB not loaded (G1000 refused it)",
    "[SkyDemonConnect] To load EDAA-EDBB, tap Send to avionics in the EFB",
  ]);
  assert.match(
    refused.pollUrl(),
    /&failed=r&failedWhy=G1000%20refused%20it&holds=r/,
  );
});

test("loadNow: points MSFS didn't find are said apart, and loaded again", async () => {
  // The waypoint search doesn't answer in its 10 s.
  const { scope, p } = await g1000(AT_START, {
    hang: new Set([S.Intersection]),
    timers: [10000],
  });
  p.lastId = "r";
  await p.loadNow(LOAD_ROUTE, true);
  assert.equal(
    scope.screen.textContent,
    "SkyDemonConnect: EDAA-EDBB loaded; 1 point not found yet, retrying",
  );
  assert.equal(p.lastId, null);
  // Not again after that.
  p.lastId = "r";
  await p.loadNow(LOAD_ROUTE, true);
  assert.equal(
    scope.screen.textContent,
    "SkyDemonConnect: EDAA-EDBB loaded; 1 point not found yet",
  );
});

test("loadNow: an error in the G1000 in plain words", async () => {
  const { scope, p, fms } = await g1000(AT_START);
  fms.emptyPrimaryFlightPlan = () => Promise.reject(new TypeError("x is null"));
  p.lastId = "r";
  await p.loadNow(LOAD_ROUTE, true);
  assert.equal(
    scope.screen.textContent,
    "SkyDemonConnect: EDAA-EDBB not loaded (G1000 error), trying again",
  );
  assert.match(scope.logged.error.join("\n"), /x is null/);
});

test("loadNow: a newer route seen while it waits for the G1000 loads nothing", async () => {
  const { scope, p, inserted } = await g1000(AT_START);
  const asked = [];
  p.ask = (route) => asked.push(route.id);
  let own;
  p.ownLoaded = new Promise((resolve) => (own = resolve));
  p.lastId = "r";
  const loading = p.loadNow(LOAD_ROUTE, true);
  p.lastId = "newer";
  own();
  await loading;
  assert.deepEqual(inserted, []);
  assert.deepEqual(asked, []);
  assert.equal(scope.screen.textContent, "");
});

test("loadNow: the name's lookup it waits for, late or in a flight left", async () => {
  const { scope, p, inserted } = await g1000(AT_START);
  p.lastId = "r";
  // The lookup got no answer: nor would the load's.
  const late = new Error("no answer in 10 s");
  late.timedOut = true;
  p.lookups.set("r", Promise.resolve(late));
  await p.loadNow(LOAD_ROUTE, true);
  assert.equal(
    scope.screen.textContent,
    "SkyDemonConnect: Aa - Bb not loaded (MSFS didn't answer), trying again",
  );
  assert.deepEqual(inserted, []);

  // The flight left while it waited.
  let found;
  p.lookups.set("r", new Promise((resolve) => (found = resolve)));
  p.lastId = "r";
  scope.screen.textContent = "";
  const loading = p.loadNow(LOAD_ROUTE, true);
  await settle();
  p.leaveFlight();
  found(null);
  await loading;
  assert.deepEqual(inserted, []);
  assert.equal(scope.screen.textContent, "");
  assert.match(scope.logged.log.join("\n"), /Aa - Bb not loaded: a new flight/);
});

test("poll: a poll that fails is logged, and the next one comes all the same", async () => {
  const timers = [];
  const scope = plugin(AIRBORNE, {}, undefined, undefined, {
    setTimeout: (fn, ms) => timers.push(ms),
  });
  const p = new scope.SkyDemonConnectRoutePlugin();
  p.pollOnce = () => Promise.reject(new Error("boom"));
  await p.poll();
  assert.deepEqual(timers, [3000]);
  assert.deepEqual(scope.logged.error, ["[SkyDemonConnect] poll: boom"]);
});

/**
 * The G1000's one MessageDialog: its handlers, as the last open left
 * them, and accept and close to answer.
 */
function messageDialog() {
  const d = {
    accepts: [],
    closes: [],
    onAccept: { on: (fn) => (d.accepts.push(fn), { destroy: () => {} }) },
    onClose: { on: (fn) => (d.closes.push(fn), { destroy: () => {} }) },
    setInput: (input) => {
      d.input = input;
      return d;
    },
  };
  return { dialog: d, views: { open: () => d } };
}

test("ask: only the latest dialog's answer loads, by the route's name", async () => {
  const { dialog, views } = messageDialog();
  const { p } = await g1000(AIRBORNE, { views });
  const { points } = LOAD_ROUTE;
  const loaded = [];
  p.load = (route) => loaded.push(route.id);
  p.named({ id: "a" }, "EDAA-<b>");
  p.ask({ id: "a", name: "A", points });
  p.ask({ id: "b", name: "B", points });
  assert.match(dialog.input.inputString, /^Load the SkyDemon route B\?/);
  // The first dialog's handlers answer nothing.
  dialog.accepts[0](null, true);
  assert.deepEqual(loaded, []);
  dialog.accepts[1](null, true);
  assert.deepEqual(loaded, ["b"]);

  p.ask({ id: "a", name: "A", points });
  assert.match(dialog.input.inputString, /route EDAA-&lt;b&gt;\?/);
  dialog.accepts[2](null, false);
  assert.deepEqual(loaded, ["b"]);
});

test("onInstalled: the G1000 says once which of its hooks it found, not again with each poll", async () => {
  const hooks = (scope) =>
    scope.logged.log.filter((l) => l.includes(" hooks: "));
  const views = {
    open: () => null,
    activeViewKey: { get: () => "" },
    activeView: { get: () => null },
    closeActiveView: () => {},
  };
  const scope = plugin({}, { fetch: () => Promise.reject(new Error("down")) });
  const p = new scope.SkyDemonConnectRoutePlugin({ viewService: views });
  p.onInstalled();
  await p.pollOnce();
  await p.pollOnce();
  assert.deepEqual(hooks(scope), [
    "[SkyDemonConnect] G1000 hooks: view shown (activeViewKey, activeView)," +
      " dialog close (closeActiveView): found",
  ]);

  // An update without the view shown: neither its question nor ours of
  // the flight before is told, and the dialog can't be closed.
  const other = plugin();
  new other.SkyDemonConnectRoutePlugin({
    viewService: { open: () => null },
  }).onInstalled();
  assert.deepEqual(hooks(other), [
    "[SkyDemonConnect] G1000 hooks: view shown (activeViewKey, activeView):" +
      " not found, may ask while the G1000 asks a question, replacing it;" +
      " dialog close (closeActiveView): not found, a question no longer" +
      " valid stays open, its LOAD does nothing",
  ]);
  // For SkyDemonConnect's log, once.
  assert.deepEqual(plain(other.takeNotes()), [
    "hooks: " + hooks(other)[0].replace("[SkyDemonConnect] G1000 hooks: ", ""),
  ]);
  assert.deepEqual(plain(other.takeNotes()), []);
  assert.deepEqual(other.logged.error, []);
});

test("ask: a dialog that can't open leaves nothing pending", async () => {
  const views = {
    open: () => {
      throw new Error("no dialog");
    },
  };
  const { p } = await g1000(AIRBORNE, { views });
  assert.throws(() => p.ask({ id: "a", name: "A" }), /no dialog/);
  assert.equal(p.pending, null);
});

test("ask: closed before its answer, the answer counts; closed alone, none", async () => {
  const { dialog, views } = messageDialog();
  const { p } = await g1000(AIRBORNE, { views, timers: [0] });
  const { points } = LOAD_ROUTE;
  const loaded = [];
  p.load = (route) => loaded.push(route.id);
  p.ask({ id: "a", name: "A", points });
  dialog.closes[0]();
  dialog.accepts[0](null, true);
  assert.deepEqual(loaded, ["a"]);

  p.ask({ id: "b", name: "B", points });
  dialog.closes[1]();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(p.pending, null);
  dialog.accepts[1](null, true);
  assert.deepEqual(loaded, ["a"]);
});

test("ask: a dialog without onClose ends after DIALOG_MS, its answer then none", async () => {
  const { dialog, views } = messageDialog();
  delete dialog.onClose;
  const { p } = await g1000(AIRBORNE, { views, timers: [120000] });
  const loaded = [];
  p.load = (route) => loaded.push(route.id);
  p.ask({ id: "a", name: "A" });
  assert.equal(p.pending.id, "a");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(p.pending, null);
  dialog.accepts[0](null, true);
  assert.deepEqual(loaded, []);
});

test("ask: not while the G1000 asks a question of its own, asked once it is closed", async () => {
  const net = {};
  const { dialog, views } = messageDialog();
  // The G1000's view service: the dialog active, by its key, with the
  // input set last, the G1000's own question's at first.
  let active = "MessageDialog";
  const theirs = { inputString: "Activate the flight plan?" };
  dialog.input = theirs;
  views.activeViewKey = { get: () => active };
  views.activeView = {
    get: () => ({ inputData: { get: () => dialog.input } }),
  };
  const { p, scope } = await g1000(AIRBORNE, { net, views });
  const route = Object.assign({}, LOAD_ROUTE, { savedAt: p.startedAt + 1 });
  net.fetch = () => Promise.resolve(answer(route));
  await p.pollOnce();
  await p.pollOnce();
  assert.equal(dialog.input, theirs);
  const deferred = scope.logged.log.filter((l) =>
    l.includes("not asked yet, the G1000 asks a question"),
  );
  assert.equal(deferred.length, 1);

  // Closed: asked.
  active = "MapPage";
  await p.pollOnce();
  assert.match(
    dialog.input.inputString,
    /^Load the SkyDemon route EDAA-EDBB\?/,
  );

  // Ours still open asks anew in it, for a newer route, also once a load
  // at the start let go of it.
  active = "MessageDialog";
  p.pending = null;
  const newer = Object.assign({}, route, { id: "newer", name: "Newer" });
  net.fetch = () => Promise.resolve(answer(newer));
  await p.pollOnce();
  assert.equal(dialog.accepts.length, 2);
  assert.equal(dialog.input, p.dialogInput);

  // The G1000 took the dialog for its own question, dropping our
  // handlers: the next route waits, though ours was never answered.
  dialog.input = theirs;
  const third = Object.assign({}, route, { id: "third", name: "Third" });
  net.fetch = () => Promise.resolve(answer(third));
  await p.pollOnce();
  assert.equal(dialog.accepts.length, 2);
  assert.equal(dialog.input, theirs);

  // Without the view service's word, as before.
  for (const [key, view] of [
    [undefined, views.activeView],
    ["MessageDialog", views.activeView],
    [views.activeViewKey, undefined],
    [views.activeViewKey, { get: () => ({}) }],
    [views.activeViewKey, { get: () => null }],
    [views.activeViewKey, { get: () => ({ inputData: {} }) }],
    [views.activeViewKey, "not a subscribable"],
  ]) {
    const asked = dialog.accepts.length;
    views.activeViewKey = key;
    views.activeView = view;
    dialog.input = theirs;
    const id = "other " + asked;
    net.fetch = () => Promise.resolve(answer(Object.assign({}, route, { id })));
    await p.pollOnce();
    assert.equal(dialog.accepts.length, asked + 1, id);
  }
});

test("ask: a route put off for the G1000's own question, asked, and put off again later is logged as put off again", async () => {
  const net = {};
  const { dialog, views } = messageDialog();
  let active = "MessageDialog";
  const theirs = { inputString: "Activate the flight plan?" };
  dialog.input = theirs;
  views.activeViewKey = { get: () => active };
  views.activeView = {
    get: () => ({ inputData: { get: () => dialog.input } }),
  };
  const { p, scope } = await g1000(AIRBORNE, { net, views });
  const deferrals = () =>
    scope.logged.log.filter((l) =>
      l.includes("EDAA-EDBB: not asked yet, the G1000 asks a question"),
    ).length;
  const route = Object.assign({}, LOAD_ROUTE, { savedAt: p.startedAt + 1 });
  net.fetch = () => Promise.resolve(answer(route));
  await p.pollOnce();
  assert.equal(deferrals(), 1);
  // Closed: asked. A newer route is asked too, then deleted in SkyDemon,
  // and the route is the newest again as the G1000 asks once more.
  active = "MapPage";
  await p.pollOnce();
  assert.equal(dialog.accepts.length, 1);
  const newer = Object.assign({}, route, { id: "newer", name: "Newer" });
  net.fetch = () => Promise.resolve(answer(newer));
  await p.pollOnce();
  assert.equal(dialog.accepts.length, 2);
  active = "MessageDialog";
  dialog.input = theirs;
  net.fetch = () => Promise.resolve(answer(route));
  await p.pollOnce();
  assert.equal(dialog.accepts.length, 2);
  assert.equal(deferrals(), 2);
});

test("ask: a question the G1000 replaced with its own is asked again once that is closed", async () => {
  const net = {};
  const { dialog, views } = messageDialog();
  dialog.inputData = { get: () => dialog.input };
  let active = "MapPage";
  views.activeViewKey = { get: () => active };
  views.activeView = { get: () => dialog };
  const { p, scope } = await g1000(AIRBORNE, { net, views });
  const loaded = [];
  p.load = (route) => loaded.push(route.id);
  const route = Object.assign({}, LOAD_ROUTE, { savedAt: p.startedAt + 1 });
  net.fetch = () => Promise.resolve(answer(route));
  await p.pollOnce();
  assert.equal(dialog.accepts.length, 1);
  active = "MessageDialog";
  // Ours open, the same route: not asked again.
  await p.pollOnce();
  assert.equal(dialog.accepts.length, 1);

  // The G1000 asks its own, dropping our handlers: not while it is open.
  const theirs = { inputString: "Activate the flight plan?" };
  dialog.input = theirs;
  await p.pollOnce();
  assert.equal(dialog.accepts.length, 1);
  // Closed: ours again, whose answer counts.
  dialog.input = undefined;
  active = "MapPage";
  await p.pollOnce();
  assert.equal(dialog.accepts.length, 2);
  assert.equal(dialog.input, p.dialogInput);
  assert.match(
    scope.logged.log.join("\n"),
    /asked again, as the G1000 asked a question/,
  );
  dialog.accepts[1](null, true);
  assert.deepEqual(loaded, [route.id]);

  // Answered, or closed by the pilot: not asked again.
  dialog.input = undefined;
  await p.pollOnce();
  assert.equal(dialog.accepts.length, 2);

  // Nor once a newer route came, which is asked about itself.
  const older = Object.assign({}, route, { id: "older" });
  net.fetch = () => Promise.resolve(answer(older));
  await p.pollOnce();
  assert.equal(dialog.accepts.length, 3);
  dialog.input = theirs;
  const newer = Object.assign({}, route, { id: "newer2" });
  net.fetch = () => Promise.resolve(answer(newer));
  active = "MessageDialog";
  await p.pollOnce();
  dialog.input = undefined;
  active = "MapPage";
  await p.pollOnce();
  assert.equal(dialog.accepts.length, 4);
  assert.equal(p.pending.id, "newer2");

  // Nor for a route not asked about, e.g. saved before the flight.
  dialog.input = theirs;
  active = "MessageDialog";
  const old = Object.assign({}, route, { id: "old", savedAt: 1 });
  net.fetch = () => Promise.resolve(answer(old));
  await p.pollOnce();
  dialog.input = undefined;
  active = "MapPage";
  await p.pollOnce();
  assert.equal(dialog.accepts.length, 4);

  // A dialog that doesn't tell its input asks nothing again.
  delete dialog.inputData;
  p.pending = old;
  await p.pollOnce();
  assert.equal(dialog.accepts.length, 4);
  assert.doesNotMatch(scope.logged.error.join("\n"), /not offered/);
});

test("nearestFacility: a search without an answer fails, the next starts anew", async () => {
  let start;
  const loader = facLoader([fac("V", "ABC", 50, 7)]);
  const sessions = loader.startNearestSearchSession;
  loader.startNearestSearchSession = (search) =>
    loader.starts === 0
      ? new Promise((resolve) => {
          loader.starts++;
          start = () => resolve(sessions(search));
        })
      : sessions(search);
  const { nearestFacility } = plugin(
    {},
    {},
    FRAMEWORK,
    null,
    someTimers([10000]),
  );
  const p = { lat: 50, lon: 7 };
  await assert.rejects(
    nearestFacility(loader, p, S.Vor, T.VOR, 100, 10000),
    (e) => e.timedOut === true,
  );
  // The late session isn't kept: the next search has one of its own,
  // kept for the one after.
  start();
  await new Promise((resolve) => setImmediate(resolve));
  const near = await nearestFacility(loader, p, S.Vor, T.VOR, 100, 10000);
  assert.equal(near.fac.icao, "VED    ABC  ");
  await nearestFacility(loader, p, S.Vor, T.VOR, 100, 10000);
  assert.equal(loader.starts, 3);
});

test("nearestFacility: the session's diffs add and remove what it found", async () => {
  const near = fac("V", "ABC", 50, 7);
  const far = fac("V", "DEF", 50, 7.001);
  const loader = facLoader([near, far]);
  // The sim's session tells what changed since its last search: both
  // first, then the nearer one gone, then back.
  const diffs = [
    { added: [near.icao, far.icao], removed: [] },
    { added: [], removed: [near.icao] },
    { added: [near.icao] },
  ];
  loader.startNearestSearchSession = () => {
    loader.starts++;
    return Promise.resolve({
      searchNearest: () => Promise.resolve(diffs.shift()),
    });
  };
  const { nearestFacility } = plugin({}, {}, FRAMEWORK, null, someTimers([]));
  const p = { lat: 50, lon: 7 };
  const found = async () =>
    (await nearestFacility(loader, p, S.Vor, T.VOR, 1000, 10000)).fac.icao;
  assert.equal(await found(), near.icao);
  assert.equal(await found(), far.icao);
  assert.equal(await found(), near.icao);
  assert.equal(loader.starts, 1);
});

test("nearestAirport: of letters and digits only, as the GTN's and the .pln's", async () => {
  const { nearestAirport } = plugin({}, {}, FRAMEWORK, null, someTimers([]));
  const p = { lat: 50, lon: 7 };
  // A heliport right at the point, on its airfield 290 m away.
  const heliport = fac("A", "DE-0123", 50, 7);
  const airport = fac("A", "EDAA", 50, 7.004);
  assert.equal(
    await nearestAirport(facLoader([heliport, airport]), p),
    airport,
  );
  assert.equal(await nearestAirport(facLoader([heliport]), p), null);
  // A hospital's pad 1.1 km from the airport: the pad, no airport.
  const far = fac("A", "EDBB", 50, 7.015);
  assert.equal(await nearestAirport(facLoader([heliport, far]), p), null);
  // Nearer the airport than the pad: the airport.
  const q = { lat: 50, lon: 7.012 };
  assert.equal(await nearestAirport(facLoader([heliport, far]), q), far);
  const near = fac("A", "1N7", 50, 7.001);
  assert.equal(await nearestAirport(facLoader([airport, near]), p), near);
});

test("nearestFix: the same fix as the point before, and the searches after two timeouts", async () => {
  const { nearestFix } = plugin({}, {}, FRAMEWORK, null, someTimers([10000]));
  const vor = fac("V", "ABC", 50, 7);
  const loader = facLoader([vor]);
  const look = { before: null, same: false, failed: 0, timeouts: 0 };
  const point = { lat: 50, lon: 7, type: "RadioAid" };
  assert.equal(await nearestFix(loader, point, 1, look), vor);
  assert.equal(await nearestFix(loader, point, 2, look), null);
  assert.equal(look.same, true);

  // Two searches without an answer: the points after aren't looked for.
  const hung = facLoader([vor], new Set([S.Vor]));
  const late = { before: null, same: false, failed: 0, timeouts: 0 };
  for (let i = 0; i < 3; i++) {
    assert.equal(await nearestFix(hung, point, i, late), null);
  }
  assert.equal(late.timeouts, 2);
  assert.equal(late.failed, 3);
});

test("nearestFix: a town or a user waypoint is never looked for, also on a fix", async () => {
  const { nearestFix } = plugin({}, {}, FRAMEWORK, null, someTimers([]));
  const look = () => ({ before: null, same: false, failed: 0, timeouts: 0 });
  const vor = fac("V", "ABC", 50, 7);
  const wpt = fac("W", "TOWNY", 50.001, 7);
  for (const type of ["Town", "town", "UserWaypoint", "userwaypoint"]) {
    const own = { lat: 50, lon: 7, type };
    const loader = facLoader([vor, wpt]);
    // On the VOR the point before was on.
    const seen = { ...look(), before: vor };
    assert.equal(await nearestFix(loader, own, 1, seen), null, type);
    assert.equal(loader.starts, 0, type);
    assert.deepEqual(seen, look(), type);
    // The reporting point after it there is no longer on the facility
    // before: it takes the VOR, and else a waypoint 111 m off.
    const rp = { ...own, type: "ReportingPoint" };
    assert.equal(await nearestFix(loader, rp, 2, seen), vor, type);
    assert.equal(seen.same, false, type);
    assert.equal(await nearestFix(facLoader([wpt]), rp, 1, look()), wpt);
    // Also after the searches stopped, it counts as no failed one.
    const late = { ...look(), timeouts: 2 };
    assert.equal(await nearestFix(loader, own, 1, late), null, type);
    assert.equal(late.failed, 0, type);
  }
});

test("resolve: the departure and destination, the user waypoints between", async () => {
  const { resolve } = plugin({}, {}, FRAMEWORK, null, someTimers([]));
  const plan = await resolve({ facLoader: facLoader(AIRPORTS) }, LOAD_ROUTE);
  assert.equal(plan.departure.icao, AIRPORTS[0].icao);
  assert.equal(plan.destination.icao, AIRPORTS[1].icao);
  assert.deepEqual(plain(plan.legs.map((l) => [l.index, l.user, l.fix])), [
    [1, "VRP01", null],
  ]);
  assert.equal(plan.failed, 0);
});

test("a new flight in the same instrument starts over, the start waited for 120 s at most", async () => {
  let notify = null;
  const waits = [];
  const sdk = {
    GameState: { ingame: 3, briefing: 2 },
    GameStateProvider: {
      get: () => ({
        sub: (fn) => {
          notify = fn;
          return { destroy: () => {} };
        },
      }),
    },
    Wait: {
      awaitSubscribable: (s, pred, initial, timeout) => {
        waits.push(timeout);
        return Promise.resolve();
      },
    },
  };
  const clock = { now: 1000 };
  const scope = plugin(AIRBORNE, {}, sdk, clock);
  const p = new scope.SkyDemonConnectRoutePlugin();
  p.onInstalled();
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(waits.length > 0 && waits.every((ms) => ms === 120000), waits);
  notify(3);
  p.lastId = "a";
  p.failedSave = { id: "a", savedAt: 1, key: "a@1" };
  const asked = p.asked;
  // Still the first flight.
  notify(3);
  assert.equal(p.lastId, "a");
  // Restarted: the flight ends as it is left, and starts over.
  clock.now = 9000;
  const flight = p.flight;
  notify(2);
  assert.equal(p.asked, asked + 1);
  assert.equal(p.flight, flight + 1);
  notify(3);
  assert.equal(p.startedAt, 9000);
  assert.equal(p.lastId, null);
  assert.equal(p.failedSave, null);
  assert.equal(p.asked, asked + 2);
});

test("setLevels: the destination's circuit altitude is never a flight level", () => {
  const { setLevels } = plugin({}, {}, FRAMEWORK);
  const legs = [{ leg: { type: 1 } }, { leg: { type: 1 } }];
  const set = [];
  const fms = {
    getPrimaryFlightPlan: () => ({
      segmentsOfType: (type) =>
        type === 2
          ? [{ segmentIndex: 1, legs }]
          : type === 3
            ? [{ segmentIndex: 2, legs: [{}] }]
            : [],
    }),
    setUserConstraintAdvanced: (...args) => set.push(args),
  };
  // FL70, then FL95 to an airport at 6000 ft: its circuit altitude,
  // 7000 ft, is the first leg's level in feet, but on QNH.
  const route = {
    points: [
      { lat: 50, lon: 7 },
      { lat: 50, lon: 8, levelFt: 7000, flightLevel: true },
      { lat: 50, lon: 9, levelFt: 9500, flightLevel: true },
      { lat: 50, lon: 10, levelFt: 9500, flightLevel: true },
    ],
  };
  const plan = {
    destination: { runways: [], altitude: 6000 * 0.3048 },
    legs: [1, 2].map((index) => ({ index, inserted: true })),
  };
  setLevels(fms, route, plan);
  assert.deepEqual(
    plain(set).map(([seg, , , , m, fl]) => [seg, Math.round(m / 0.3048), fl]),
    [
      [1, 9500, true],
      [2, 7000, false],
    ],
  );
});

test("loadNow: a plan changed since the route's load is replaced only when asked", async () => {
  const { p, fms, inserted } = await g1000(AT_START);
  const asked = [];
  p.ask = (route) => asked.push(route.id);
  p.lastId = "r";
  await p.loadNow(LOAD_ROUTE, true);
  assert.equal(inserted.length, 1);
  // Unchanged, e.g. loaded again after a failed search: without asking.
  await p.loadNow(LOAD_ROUTE, true);
  assert.equal(inserted.length, 2);
  assert.deepEqual(asked, []);
  // The pilot added a waypoint.
  fms.legs.push({ leg: { type: 1, fixIcao: "WED    OTHER" } });
  await p.loadNow(LOAD_ROUTE, true);
  assert.equal(inserted.length, 2);
  assert.deepEqual(asked, ["r"]);
});

test("at the start, an empty plan, the G1000's own or ours is replaced without asking", async () => {
  const net = {};
  const { dialog, views } = messageDialog();
  const { scope, p, fms, inserted } = await g1000(AT_START, { net, views });
  // Empty.
  net.fetch = () => Promise.resolve(answer(LOAD_ROUTE));
  await p.pollOnce();
  await p.loads;
  assert.deepEqual(inserted, ["USD    VRP01"]);
  // Ours, as loaded, for a newer route.
  net.fetch = () => Promise.resolve(answer({ ...LOAD_ROUTE, id: "r2" }));
  await p.pollOnce();
  await p.loads;
  assert.equal(inserted.length, 2);
  // The one the G1000 loaded by itself, e.g. the EFB's, after a restart.
  p.newFlight();
  askNow(p);
  fms.legs.length = 0;
  fms.legs.push({ leg: { type: 1, fixIcao: "AED    EDDP " } });
  ownLoad(scope, p);
  await p.pollOnce();
  await p.loads;
  assert.equal(inserted.length, 3);
  assert.deepEqual(dialog.accepts, []);
  assert.equal(scope.screen.textContent, "SkyDemonConnect: EDAA-EDBB loaded");
});

test("at the start, another's plan is asked about: KEEP keeps it, LOAD replaces it", async () => {
  const net = {};
  const { dialog, views } = messageDialog();
  const { scope, p, fms, inserted } = await g1000(AT_START, { net, views });
  ownLoad(scope, p);
  // Loaded by another tool after the G1000's own, e.g. Navigraph's.
  const theirs = [
    { leg: { type: 1, fixIcao: "AED    EDAA " } },
    { leg: { type: 1, fixIcao: "WED    SID01" } },
    { leg: { type: 1, fixIcao: "AED    EDBB " } },
  ];
  fms.legs.push(...theirs);
  net.fetch = () => Promise.resolve(answer(LOAD_ROUTE));
  await p.pollOnce();
  await p.loads;
  assert.deepEqual(inserted, []);
  assert.match(
    dialog.input.inputString,
    /^Load the SkyDemon route EDAA-EDBB\?<br>It replaces/,
  );
  dialog.accepts[0](null, false);
  await p.loads;
  await p.pollOnce();
  await p.loads;
  assert.deepEqual(fms.legs, theirs);
  assert.equal(dialog.accepts.length, 1);

  // Another route: asked again, and LOAD loads it.
  net.fetch = () => Promise.resolve(answer({ ...LOAD_ROUTE, id: "r2" }));
  await p.pollOnce();
  await p.loads;
  assert.equal(dialog.accepts.length, 2);
  dialog.accepts[1](null, true);
  await p.loads;
  assert.deepEqual(inserted, ["USD    VRP01"]);
  assert.equal(scope.screen.textContent, "SkyDemonConnect: EDAA-EDBB loaded");
});

test("at the start, a plan that can't be read is asked about, not replaced", async () => {
  const net = {};
  const { dialog, views } = messageDialog();
  const { scope, p, fms, inserted } = await g1000(AT_START, { net, views });
  ownLoad(scope, p);
  const plan = fms.getPrimaryFlightPlan();
  const legs = plan.legs;
  plan.legs = () => {
    throw new Error("no legs yet");
  };
  net.fetch = () => Promise.resolve(answer(LOAD_ROUTE));
  await p.pollOnce();
  await p.loads;
  assert.deepEqual(inserted, []);
  assert.match(
    dialog.input.inputString,
    /^Load the SkyDemon route EDAA-EDBB\?<br>It replaces/,
  );
  assert.ok(
    scope.logged.error.includes(
      "[SkyDemonConnect] flight plan's legs not read, asked first: no legs yet",
    ),
  );
  plan.legs = legs;
  dialog.accepts[0](null, true);
  await p.loads;
  assert.deepEqual(inserted, ["USD    VRP01"]);
});

/**
 * What p tells SkyDemonConnect of its route with its next request, see
 * toldQuery: [state, ID, text], each null without.
 */
function toldOf(p) {
  const query = new URL(p.pollUrl()).searchParams;
  return ["routeState", "routeOf", "routeText"].map((k) => query.get(k));
}

const NOTHING_TOLD = [null, null, null];

test("toldQuery: asked while the question is open, kept with KEEP or closed without an answer, loaded as the MFD says it, nothing meanwhile nor in the next flight", async () => {
  const net = {};
  const { dialog, views } = messageDialog();
  const { p } = await g1000(AIRBORNE, { net, views, timers: [0] });
  p.startedAt = 1000;
  assert.deepEqual(toldOf(p), NOTHING_TOLD);
  const ask = async (id) => {
    net.fetch = () =>
      Promise.resolve(answer({ ...LOAD_ROUTE, id, savedAt: 2000 }));
    await p.pollOnce();
    assert.deepEqual(toldOf(p), ["asked", id, null]);
  };
  await ask("a");
  // KEEP, also with the next answers, and saved again unchanged.
  dialog.accepts[0](null, false);
  assert.deepEqual(toldOf(p), ["kept", "a", null]);
  net.fetch = () =>
    Promise.resolve(answer({ ...LOAD_ROUTE, id: "a", savedAt: 3000 }));
  await p.pollOnce();
  assert.deepEqual(toldOf(p), ["kept", "a", null]);
  // Closed with CLR.
  await ask("b");
  dialog.closes[1]();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(toldOf(p), ["closed", "b", null]);
  // LOAD: nothing while it loads.
  await ask("c");
  dialog.accepts[2](null, true);
  assert.deepEqual(toldOf(p), NOTHING_TOLD);
  await p.loads;
  assert.deepEqual(toldOf(p), ["loaded", "c", "EDAA-EDBB loaded"]);
  // Asked as the G3000 and the G3X Touch do, whose dialog closed is KEEP.
  let close = (accept) => assert.fail(accept);
  p.avionics.ask = () => new Promise((resolve) => (close = resolve));
  await ask("d");
  close(false);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(toldOf(p), ["kept", "d", null]);
  p.newFlight();
  assert.deepEqual(toldOf(p), NOTHING_TOLD);
});

test("toldQuery: a route saved before the flight, no route for it at its start on the ground, one that waits for the G1000's own question, and one that failed", async () => {
  const net = {};
  const far = {
    ...LOAD_ROUTE,
    id: "far",
    savedAt: 1000,
    points: LOAD_ROUTE.points.map((q) => ({ ...q, lon: q.lon + 1 })),
  };
  net.fetch = () => Promise.resolve(answer(far));
  // In the air: not loaded, saved before the flight.
  const air = await g1000(AIRBORNE, { net });
  air.p.startedAt = 5000;
  await air.p.pollOnce();
  assert.deepEqual(toldOf(air.p).slice(0, 2), ["old", "far"]);
  // On the ground at the flight's start: none for it; once it counts
  // again, still not loaded, as its save is from before.
  const ground = await g1000(AT_START, { net });
  ground.p.startedAt = 5000;
  await ground.p.pollOnce();
  assert.deepEqual(toldOf(ground.p), ["none", "far", null]);
  ground.p.elsewhere = null;
  assert.deepEqual(toldOf(ground.p), ["old", "far", null]);

  // Put off for the G1000's own question, then asked.
  const saved = { ...far, savedAt: 9000 };
  net.fetch = () => Promise.resolve(answer(saved));
  const own = messageDialog();
  const busy = await g1000(AIRBORNE, { net, views: own.views });
  busy.p.startedAt = 5000;
  busy.p.dialogBusy = () => true;
  await busy.p.pollOnce();
  await busy.p.pollOnce();
  assert.deepEqual(toldOf(busy.p), ["busy", "far", null]);
  busy.p.dialogBusy = () => false;
  await busy.p.pollOnce();
  assert.deepEqual(toldOf(busy.p), ["asked", "far", null]);

  // Failed for good, not as it is tried again; and one that a newer
  // route replaced meanwhile tells nothing of that one.
  const failed = await g1000(AT_START, { net });
  failed.p.lastId = "far";
  failed.p.failed(saved, "Far not loaded (MSFS error)", false, "MSFS error");
  assert.deepEqual(toldOf(failed.p), NOTHING_TOLD);
  failed.p.lastId = "far";
  failed.p.failed(saved, "Far not loaded (MSFS error)", false, "MSFS error");
  const said = ["failed", "far", "Far not loaded (MSFS error)"];
  assert.deepEqual(toldOf(failed.p), said);
  failed.p.failed({ ...saved, id: "older" }, "Older not loaded", false, "");
  assert.deepEqual(toldOf(failed.p), said);
  // At most ROUTE_TEXT_MAX characters.
  failed.p.tells(saved, "failed", "x".repeat(1000));
  assert.equal(toldOf(failed.p)[2].length, 200);

  // One whose dialog didn't open asks no question of its own to answer.
  const shut = await g1000(AIRBORNE, { net });
  shut.p.startedAt = 5000;
  shut.p.avionics.ask = () => {
    throw Object.assign(new Error("held"), { busy: true, why: "not shown" });
  };
  await shut.p.pollOnce();
  assert.equal(shut.p.deferred, "far");
  assert.deepEqual(toldOf(shut.p), NOTHING_TOLD);
});

test("toldQuery: a route loaded with a point not found, the start left before the retry, stays loaded, also saved again and answered with KEEP or closed; not once the flight plan is another", async () => {
  const net = {};
  const { dialog, views } = messageDialog();
  const { scope, p, fms, sim } = await g1000(AT_START, {
    net,
    views,
    hang: new Set([S.Intersection]),
    timers: [0, 10000],
  });
  p.startedAt = 5000;
  net.fetch = () => Promise.resolve(answer({ ...LOAD_ROUTE, savedAt: 1000 }));
  await p.pollOnce();
  await p.loads;
  assert.match(scope.screen.textContent, /1 point not found yet, retrying$/);
  const loaded = ["loaded", "r", "EDAA-EDBB loaded; 1 point not found yet"];
  assert.deepEqual(toldOf(p), loaded);
  sim["SIM ON GROUND"] = 0;
  await p.pollOnce();
  assert.match(
    scope.screen.textContent,
    /EDAA-EDBB loaded; 1 point not found yet$/,
  );
  assert.deepEqual(toldOf(p), loaded);
  // Saved again, as the MFD said, and answered with KEEP or closed: the
  // flight plan still holds it.
  const save = async (savedAt) => {
    net.fetch = () => Promise.resolve(answer({ ...LOAD_ROUTE, savedAt }));
    await p.pollOnce();
    assert.deepEqual(toldOf(p), ["asked", "r", null]);
  };
  await save(6000);
  dialog.closes[0]();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(toldOf(p), loaded);
  // Offered anew, as unchanged it isn't asked about again by itself.
  p.lastId = null;
  await save(7000);
  dialog.accepts[1](null, false);
  assert.deepEqual(toldOf(p), loaded);
  // Offered again with the flight plan replaced meanwhile.
  fms.legs.length = 0;
  p.lastId = null;
  net.fetch = () => Promise.resolve(answer({ ...LOAD_ROUTE, savedAt: 1000 }));
  await p.pollOnce();
  assert.deepEqual(toldOf(p), ["old", "r", null]);
});

test("toldQuery: a route loaded that is none for the flight for a while is told as loaded again after", async () => {
  const net = {};
  net.fetch = () => Promise.resolve(answer(LOAD_ROUTE));
  const { p } = await g1000(AT_START, { net });
  await p.pollOnce();
  await p.loads;
  const loaded = ["loaded", "r", "EDAA-EDBB loaded"];
  assert.deepEqual(toldOf(p), loaded);
  // Also with the pilot's changes to the flight plan since.
  const plan = p.loadedPlan.plan;
  p.loadedPlan.plan = "another";
  p.noRoute(LOAD_ROUTE, p.flight);
  assert.deepEqual(toldOf(p), ["none", "r", null]);
  p.elsewhere = null;
  assert.deepEqual(toldOf(p), loaded);
  p.loadedPlan.plan = plan;

  // Nothing of it as a newer one is being loaded.
  net.fetch = () => Promise.resolve(answer({ ...LOAD_ROUTE, id: "r2" }));
  await p.pollOnce();
  assert.deepEqual(toldOf(p), NOTHING_TOLD);
  await p.loads;
  assert.deepEqual(toldOf(p), ["loaded", "r2", "EDAA-EDBB loaded"]);
});

test("toldQuery: with an older route's question open, what became of the newest, whatever the answer to it", async () => {
  for (const accept of [true, false]) {
    const net = {};
    const { dialog, views } = messageDialog();
    const { p, inserted } = await g1000(AIRBORNE, { net, views });
    p.startedAt = 5000;
    net.fetch = () =>
      Promise.resolve(answer({ ...LOAD_ROUTE, id: "a", savedAt: 9000 }));
    await p.pollOnce();
    assert.deepEqual(toldOf(p), ["asked", "a", null]);
    net.fetch = () =>
      Promise.resolve(answer({ ...LOAD_ROUTE, id: "b", savedAt: 1000 }));
    await p.pollOnce();
    assert.deepEqual(toldOf(p), ["old", "b", null]);
    dialog.accepts[0](null, accept);
    assert.deepEqual(toldOf(p), ["old", "b", null]);
    await p.loads;
    await p.pollOnce();
    assert.equal(inserted.length, accept ? 1 : 0);
    assert.deepEqual(toldOf(p), ["old", "b", null]);
  }
});

test("toldQuery: the G1000's own question in place of ours is told as such, for the route asked about and for a newer one put off", async () => {
  const net = {};
  const { dialog, views } = messageDialog();
  dialog.inputData = { get: () => dialog.input };
  views.activeViewKey = { get: () => "MessageDialog" };
  views.activeView = { get: () => dialog };
  const { p } = await g1000(AIRBORNE, { net, views });
  p.startedAt = 5000;
  const serve = (id) => {
    net.fetch = () =>
      Promise.resolve(answer({ ...LOAD_ROUTE, id, savedAt: 9000 }));
    return p.pollOnce();
  };
  views.activeViewKey.get = () => "MapPage";
  await serve("a");
  views.activeViewKey.get = () => "MessageDialog";
  assert.deepEqual(toldOf(p), ["asked", "a", null]);
  dialog.input = { inputString: "Activate the flight plan?" };
  await serve("a");
  assert.deepEqual(toldOf(p), ["busy", "a", null]);
  await serve("b");
  await serve("b");
  assert.deepEqual(toldOf(p), ["busy", "b", null]);
  // Closed: asked.
  views.activeViewKey.get = () => "MapPage";
  await serve("b");
  assert.deepEqual(toldOf(p), ["asked", "b", null]);
});

// The next route of a file of several, from EDBB, where LOAD_ROUTE ends,
// to EDCC, as SkyDemonConnect serves it once the aircraft flew LOAD_ROUTE
// and stopped at EDBB: it follows LOAD_ROUTE.
const NEXT_ROUTE = {
  id: "r2",
  name: "Aa - Bb",
  savedAt: 1,
  follows: "r",
  points: [
    { lat: 50, lon: 8, aerodrome: true, type: "Aerodrome" },
    { lat: 50, lon: 8.5, type: "ReportingPoint", levelFt: 3000 },
    { lat: 50, lon: 9, aerodrome: true, type: "Aerodrome" },
  ],
};

/**
 * A G1000 of g1000 that loaded LOAD_ROUTE at its start, SkyDemonConnect
 * serving it, whose flight plan has its origin and destination airports,
 * and the segments the procedures the pilot adds go to, as the Garmin
 * FMS has them: departure before the enroute legs, arrival and
 * approach after them. { p, fms, inserted, sim, net, dialog, departure,
 * arrival, procedures }, procedures the approach's legs.
 */
async function flewFirstRoute() {
  const net = {};
  const { dialog, views } = messageDialog();
  const g = await g1000(AT_START, {
    net,
    views,
    facilities: [...AIRPORTS, fac("A", "EDCC", 50, 9)],
  });
  const departure = [];
  const arrival = [];
  const procedures = [];
  const segments = {
    1: departure,
    2: g.fms.legs,
    4: arrival,
    5: procedures,
  };
  const base = g.fms.getPrimaryFlightPlan();
  const plan = Object.assign({}, base, {
    segmentsOfType: (type) =>
      segments[type] ? [{ segmentIndex: type - 1, legs: segments[type] }] : [],
    // The airports' legs too, as Fms.setOrigin and setDestination add
    // them, the destination's until an arrival or approach replaces it.
    legs: () => {
      const airport = (icao) =>
        icao ? [{ leg: { type: 15, fixIcao: icao } }] : [];
      const destination =
        arrival.length + procedures.length > 0
          ? []
          : airport(plan.destinationAirport);
      return [
        ...airport(plan.originAirport),
        ...departure,
        ...g.fms.legs,
        ...arrival,
        ...procedures,
        ...destination,
      ].values();
    },
  });
  const empty = g.fms.emptyPrimaryFlightPlan;
  Object.assign(g.fms, {
    getPrimaryFlightPlan: () => plan,
    setOrigin: (f) => {
      plan.originAirport = f.icao;
    },
    setDestination: (f) => {
      plan.destinationAirport = f.icao;
    },
    emptyPrimaryFlightPlan: () => {
      for (const legs of [departure, arrival, procedures]) {
        legs.length = 0;
      }
      plan.originAirport = plan.destinationAirport = undefined;
      return empty();
    },
  });
  net.fetch = () => Promise.resolve(answer(LOAD_ROUTE));
  await g.p.pollOnce();
  await g.p.loads;
  assert.deepEqual(g.inserted, ["USD    VRP01"]);
  return Object.assign(g, {
    net,
    dialog,
    views,
    departure,
    arrival,
    procedures,
  });
}

// An approach to EDBB, as the pilot loads it, after the enroute legs.
const APPROACH = [
  { leg: { type: 15, fixIcao: "WED    IAF01" } },
  { leg: { type: 18, fixIcao: "WED    FAF01" } },
  { leg: { type: 18, fixIcao: "RED  EDBBRW27" } },
];

// The destination as the last enroute leg, which the G1000 adds as an
// approach is loaded in flight without an arrival: Fms.manageAirportLeg.
const DESTINATION_LEG = { leg: { type: 18, fixIcao: "AED    EDBB " } };

/**
 * The legs of a Direct-To to the leg of fix, flagged as such, as
 * Fms.createDirectToExisting adds them after it.
 */
function directTo(fix) {
  return [
    { leg: { type: 99 }, flags: 1 },
    { leg: { type: 15, fixIcao: "" }, flags: 1 },
    { leg: { type: 7, fixIcao: fix }, flags: 1 },
  ];
}

// What the pilot does to the route flown's flight plan in flight, as the
// Garmin FMS changes the plan for it, which leaves it the route flown.
const ROUTE_KEPT = [
  [
    "an approach loaded in flight",
    (g) => {
      g.fms.legs.push(DESTINATION_LEG);
      g.procedures.push(...APPROACH);
    },
  ],
  ["an approach loaded on the ground", (g) => g.procedures.push(...APPROACH)],
  [
    "a Direct-To to the destination, then an approach",
    (g) => {
      // Fms.moveDirectToDestinationLeg.
      g.fms.legs.push(DESTINATION_LEG, ...directTo("AED    EDBB "));
      g.procedures.push(...APPROACH);
    },
  ],
  [
    "a Direct-To to a point of the route",
    (g) => g.fms.legs.splice(1, 0, ...directTo("USD    VRP01")),
  ],
  [
    "a Direct-To to a point not in the plan",
    (g) => {
      // Fms.createDirectToRandom: a plan of its own.
      g.fms.hasDirectToFlightPlan = () => true;
      g.fms.getDirectToFlightPlan = () => ({
        legs: () => directTo("WED    OTHER").values(),
      });
      g.procedures.push(...APPROACH);
    },
  ],
  [
    "the approach activated, a Direct-To to its first leg",
    (g) => {
      g.fms.legs.push(DESTINATION_LEG);
      g.procedures.push(...APPROACH.slice(0, 1));
      g.procedures.push(...directTo("WED    IAF01"), ...APPROACH.slice(1));
    },
  ],
  [
    "vectors to final",
    (g) => {
      // Fms.activateVtf: the approach anew, a discontinuity before its
      // final approach fix, flagged VectorsToFinal.
      g.fms.legs.push(DESTINATION_LEG);
      g.procedures.push(
        APPROACH[0],
        { leg: { type: 100 }, flags: 8 },
        { leg: APPROACH[1].leg, flags: 16 },
        APPROACH[2],
      );
    },
  ],
  [
    "a leg activated",
    // Fms.activateLeg changes no legs, but those of a Direct-To before.
    (g) => g.procedures.push(...APPROACH),
  ],
  [
    "a hold at a point of the route",
    (g) => {
      // Fms.insertHold: the hold after its fix's leg.
      g.fms.legs.push({ leg: { type: 14, fixIcao: "USD    VRP01" } });
      g.procedures.push(...APPROACH);
    },
  ],
  [
    "a departure and its runway",
    (g) =>
      g.departure.push(
        { leg: { type: 15, fixIcao: "RED  EDAARW09" } },
        { leg: { type: 18, fixIcao: "WED    SID01" } },
      ),
  ],
  [
    "an arrival from the route's last point",
    (g) => {
      // Fms.planRemoveDuplicateLeg drops the enroute leg.
      g.fms.legs.splice(0, 1);
      g.arrival.push(
        { leg: { type: 15, fixIcao: "USD    VRP01" } },
        { leg: { type: 18, fixIcao: "WED    STAR1" } },
      );
      g.procedures.push(...APPROACH);
    },
  ],
  [
    "a departure to the route's first point",
    (g) => {
      g.fms.legs.splice(0, 1);
      g.departure.push(
        { leg: { type: 15, fixIcao: "RED  EDAARW09" } },
        { leg: { type: 18, fixIcao: "USD    VRP01" } },
      );
    },
  ],
  [
    "a discontinuity closed, altitudes changed",
    (g) => g.procedures.push(...APPROACH),
  ],
];

test("at the next route's start, the route flown, changed by procedures, Direct-Tos or holds, is replaced without asking", async () => {
  for (const [name, change] of ROUTE_KEPT) {
    const g = await flewFirstRoute();
    change(g);
    g.sim["PLANE LONGITUDE"] = 8;
    // A touch and go, a bounced landing or a go-around: SkyDemonConnect
    // still serves the route flown, which is loaded already.
    await g.p.pollOnce();
    await g.p.loads;
    assert.equal(g.inserted.length, 1, name);
    assert.deepEqual(g.dialog.accepts, [], name);
    // Stopped for 20 s: the next one, which follows it.
    g.net.fetch = () => Promise.resolve(answer(NEXT_ROUTE));
    await g.p.pollOnce();
    await g.p.loads;
    assert.deepEqual(g.inserted, ["USD    VRP01", "USD    VRP01"], name);
    assert.deepEqual(g.dialog.accepts, [], name);
    assert.deepEqual(g.procedures, [], name);
    assert.equal(
      g.scope.screen.textContent,
      "SkyDemonConnect: EDBB-EDCC loaded",
      name,
    );
  }
});

test("at the next route's start, a plan changed otherwise, or not the route it follows, is asked about", async () => {
  const other = { leg: { type: 18, fixIcao: "WED    OTHER" } };
  for (const [name, change, route] of [
    [
      "an enroute waypoint added",
      (g) => g.fms.legs.splice(1, 0, other),
      NEXT_ROUTE,
    ],
    [
      "an enroute waypoint removed",
      (g) => {
        g.fms.legs.splice(0, 1);
        g.procedures.push(...APPROACH);
      },
      NEXT_ROUTE,
    ],
    [
      "the last point removed, an arrival from elsewhere",
      (g) => {
        g.fms.legs.splice(0, 1);
        g.arrival.push({ leg: { type: 15, fixIcao: "WED    STAR1" } });
      },
      NEXT_ROUTE,
    ],
    [
      "a waypoint after the destination's leg",
      (g) => g.fms.legs.push(DESTINATION_LEG, other),
      NEXT_ROUTE,
    ],
    [
      "a Direct-To to a waypoint added",
      (g) => g.fms.legs.push(other, ...directTo("WED    OTHER")),
      NEXT_ROUTE,
    ],
    [
      "an airway",
      // Fms.insertAirwaySegment: its legs as enroute ones.
      (g) => g.fms.legs.push({ leg: { type: 18, fixIcao: "WED    AWY01" } }),
      NEXT_ROUTE,
    ],
    [
      "the plan inverted",
      // Fms.invertFlightplan: the airports swapped, and an approach to
      // the new destination.
      (g) => {
        g.fms.setOrigin({ icao: "AED    EDBB " });
        g.fms.setDestination({ icao: "AED    EDAA " });
        g.procedures.push(...APPROACH);
      },
      NEXT_ROUTE,
    ],
    [
      "a Direct-To to a point not in the plan, on the G3X Touch",
      // G3XFms.createDirectTo: the flight plan emptied for it.
      (g) => {
        g.fms.emptyPrimaryFlightPlan();
        g.fms.legs.push(
          { leg: { type: 15, fixIcao: "WED    OTHER" } },
          ...directTo("WED    OTHER"),
        );
      },
      NEXT_ROUTE,
    ],
    [
      "a plan entered for the next flight",
      (g) => {
        g.fms.legs.splice(0, g.fms.legs.length, other);
        g.fms.setOrigin({ icao: "AED    EDBB " });
        g.fms.setDestination({ icao: "AED    EDCC " });
      },
      NEXT_ROUTE,
    ],
    [
      "another destination",
      (g) => g.fms.setDestination({ icao: "AED    EDCC " }),
      NEXT_ROUTE,
    ],
    // Not served as the next one, e.g. by an older SkyDemonConnect, or
    // for a flight from EDBB started there: the first route's rule.
    [
      "a route that follows none",
      (g) => g.procedures.push(...APPROACH),
      { ...NEXT_ROUTE, follows: "" },
    ],
    [
      "a route that follows another",
      (g) => g.procedures.push(...APPROACH),
      { ...NEXT_ROUTE, follows: "x" },
    ],
  ]) {
    const g = await flewFirstRoute();
    change(g);
    const before = [...g.fms.legs];
    g.sim["PLANE LONGITUDE"] = 8;
    g.net.fetch = () => Promise.resolve(answer(route));
    await g.p.pollOnce();
    await g.p.loads;
    assert.equal(g.inserted.length, 1, name);
    assert.equal(g.dialog.accepts.length, 1, name);
    assert.match(
      g.dialog.input.inputString,
      /^Load the SkyDemon route EDBB-EDCC\?/,
      name,
    );
    assert.deepEqual(g.fms.legs, before, name);
  }
});

test("at the next route's start, a plan changed otherwise isn't asked about over the G1000's own question, asked once it is closed", async () => {
  const g = await flewFirstRoute();
  g.fms.setDestination({ icao: "AED    EDCC " });
  // The G1000 asks a question of its own as the route comes.
  let active = "MessageDialog";
  const theirs = { inputString: "Activate the flight plan?" };
  g.dialog.input = theirs;
  g.views.activeViewKey = { get: () => active };
  g.views.activeView = {
    get: () => ({ inputData: { get: () => g.dialog.input } }),
  };
  const before = g.dialog.accepts.length;
  g.sim["PLANE LONGITUDE"] = 8;
  g.net.fetch = () => Promise.resolve(answer(NEXT_ROUTE));
  await g.p.pollOnce();
  await g.p.loads;
  assert.equal(g.dialog.input, theirs);
  assert.equal(g.dialog.accepts.length, before);
  const count = (text) =>
    g.scope.logged.log.filter((l) => l.includes(text)).length;
  assert.equal(count("not asked yet, the G1000 asks a question"), 1);
  // Still open: waits, neither loaded again nor decided again.
  const loads = count("loaded by itself");
  for (let i = 0; i < 3; i++) {
    await g.p.pollOnce();
    await g.p.loads;
  }
  assert.equal(g.dialog.input, theirs);
  assert.equal(count("loaded by itself"), loads);
  assert.equal(count("not asked yet, the G1000 asks a question"), 1);
  // Kept meanwhile at the start, for LOAD to set up the cockpit.
  assert.equal(g.p.setupFor, NEXT_ROUTE.id);
  // A set-up of it waiting for the avionics' power, as one of a load
  // at its start before would: forgotten once away from it.
  g.p.setUp(NEXT_ROUTE, { departure: AIRPORTS[1], legs: [] }, g.p.flight);
  await settle();
  assert.equal(g.p.setup.waiting.route.id, NEXT_ROUTE.id);

  // Closed, the aircraft gone from the start meanwhile: asked, as the
  // load would have, not dropped as saved before the flight.
  g.sim["SIM ON GROUND"] = 0;
  active = "MapPage";
  await g.p.pollOnce();
  await g.p.loads;
  assert.equal(g.dialog.accepts.length, before + 1);
  assert.match(
    g.dialog.input.inputString,
    /^Load the SkyDemon route EDBB-EDCC\?/,
  );
  assert.equal(count("saved before the flight"), 0);
  assert.equal(count("asked about, the G1000's question closed"), 1);
  // Away from its start, LOAD doesn't set up the cockpit.
  assert.equal(g.p.setupFor, null);
  assert.equal(g.p.setup.waiting, null);
  assert.equal(g.p.askNext, null);
});

test("at the next route's start, a plan changed otherwise asked about once the G1000's own question closed there: LOAD sets up the cockpit", async () => {
  const g = await flewFirstRoute();
  g.fms.setDestination({ icao: "AED    EDCC " });
  let active = "MessageDialog";
  const theirs = { inputString: "Activate the flight plan?" };
  g.dialog.input = theirs;
  g.views.activeViewKey = { get: () => active };
  g.views.activeView = {
    get: () => ({ inputData: { get: () => g.dialog.input } }),
  };
  const before = g.dialog.accepts.length;
  g.sim["PLANE LONGITUDE"] = 8;
  g.net.fetch = () => Promise.resolve(answer(NEXT_ROUTE));
  for (let i = 0; i < 3; i++) {
    await g.p.pollOnce();
    await g.p.loads;
  }
  assert.equal(g.dialog.accepts.length, before);
  // Closed with the aircraft still at the start: asked, the set-up kept.
  active = "MapPage";
  await g.p.pollOnce();
  await g.p.loads;
  assert.equal(g.dialog.accepts.length, before + 1);
  assert.equal(g.p.setupFor, NEXT_ROUTE.id);
  g.dialog.accepts[g.dialog.accepts.length - 1](null, true);
  await g.p.loads;
  await settle();
  assert.equal(g.p.loadedPlan.id, NEXT_ROUTE.id);
  // Set up as at its start: here it waits for the avionics' power.
  assert.equal(g.p.setup.waiting.route.id, NEXT_ROUTE.id);
});

test("route plugin: a route its load would have asked about is decided again once another came, or in a new flight", async () => {
  for (const [name, change] of [
    [
      "a newer route",
      async (g) => {
        g.net.fetch = () =>
          Promise.resolve(answer({ ...NEXT_ROUTE, id: "newer" }));
        await g.p.pollOnce();
        await g.p.loads;
      },
    ],
    ["a new flight", async (g) => g.p.newFlight()],
  ]) {
    const g = await flewFirstRoute();
    g.fms.setDestination({ icao: "AED    EDCC " });
    g.dialog.input = { inputString: "Activate the flight plan?" };
    g.views.activeViewKey = { get: () => "MessageDialog" };
    g.views.activeView = {
      get: () => ({ inputData: { get: () => g.dialog.input } }),
    };
    g.sim["PLANE LONGITUDE"] = 8;
    g.net.fetch = () => Promise.resolve(answer(NEXT_ROUTE));
    await g.p.pollOnce();
    await g.p.loads;
    assert.equal(g.p.askNext, NEXT_ROUTE.id, name);
    await change(g);
    // Not the route before's, also where the newer one waits likewise.
    assert.notEqual(g.p.askNext, NEXT_ROUTE.id, name);
  }
});

test("load: a fault of the load's own handling is logged, and the next load still runs", async () => {
  const { p, scope } = await g1000(AIRBORNE, {});
  const loadNow = p.loadNow.bind(p);
  const ran = [];
  p.loadNow = (route, ...a) => {
    ran.push(route.id);
    return route.id === "bad"
      ? Promise.reject(new Error("the MFD's message failed"))
      : loadNow(route, ...a);
  };
  p.load({ ...LOAD_ROUTE, id: "bad" });
  await p.loads;
  assert.ok(
    scope.logged.error.includes(
      "[SkyDemonConnect] load: the MFD's message failed",
    ),
    scope.logged.error.join("\n"),
  );
  p.load(LOAD_ROUTE);
  await p.loads;
  assert.deepEqual(ran, ["bad", LOAD_ROUTE.id]);
});

test("flownBefore: not without the route's signature as loaded", async () => {
  const g = await flewFirstRoute();
  // As where the FMS couldn't say, now as then.
  g.p.loadedPlan.route = null;
  g.fms.getPrimaryFlightPlan().segmentsOfType = undefined;
  assert.equal(g.scope.routeSignature(g.fms), null);
  assert.equal(g.p.flownBefore(g.fms, NEXT_ROUTE), false);
  g.procedures.push(...APPROACH);
  assert.equal(g.p.foreignPlan(g.fms, NEXT_ROUTE), true);
});

test("routeSignature: the airports and enroute fixes, not the procedures, a discontinuity, a Direct-To, a hold nor the destination's leg", () => {
  const scope = plugin(
    {},
    {},
    Object.assign({}, FRAMEWORK, {
      ICAO: { valueToStringV1: (v) => "A      " + v.ident },
    }),
  );
  const enroute = [
    { leg: { type: 18, fixIcao: "USD    VRP01" } },
    // Holds at it, of each kind.
    { leg: { type: 12, fixIcao: "USD    VRP01" } },
    { leg: { type: 13, fixIcao: "USD    VRP01" } },
    { leg: { type: 14, fixIcao: "USD    VRP01" } },
    { leg: { type: 99, fixIcao: "" } },
    { leg: { type: 100, fixIcao: "" } },
    { leg: { type: 18, fixIcaoStruct: { ident: "BBB" } } },
    // A Direct-To to it, and the destination's leg the G1000 adds.
    ...directTo("A      BBB"),
    { leg: { type: 18, fixIcaoStruct: { ident: "EDBB" } } },
  ];
  const segments = {
    1: [
      { leg: { type: 15, fixIcao: "RED  EDAARW09" } },
      { leg: { type: 18, fixIcao: "WED    SID01" } },
      { leg: { type: 99 }, flags: 1 },
    ],
    2: enroute,
    5: [
      ...directTo("WED    IAF01"),
      { leg: { type: 18, fixIcao: "WED    FAF01" } },
    ],
  };
  const plan = {
    originAirport: "AED    EDAA ",
    destinationAirportIcao: { ident: "EDBB" },
    segmentsOfType: (type) =>
      segments[type] ? [{ legs: segments[type] }] : [],
  };
  const fms = {
    hasPrimaryFlightPlan: () => true,
    getPrimaryFlightPlan: () => plan,
  };
  // Without an arrival, the approach's first leg.
  assert.deepEqual(plain(scope.routeSignature(fms)), {
    origin: "AED    EDAA ",
    destination: "A      EDBB",
    fixes: ["USD    VRP01", "A      BBB"],
    departureEnd: "WED    SID01",
    arrivalStart: "WED    FAF01",
  });
  // With one, the arrival's.
  segments[4] = [{ leg: { type: 15, fixIcao: "WED    STAR1" } }];
  assert.equal(scope.routeSignature(fms).arrivalStart, "WED    STAR1");
  // An empty plan, or one the FMS can't tell, has none.
  enroute.length = 0;
  plan.originAirport = "";
  plan.destinationAirportIcao = undefined;
  assert.equal(scope.routeSignature(fms), null);
  plan.segmentsOfType = undefined;
  assert.equal(scope.routeSignature(fms), null);
});

test("sameRoute: the same airports and fixes, but the first or last a procedure took", () => {
  const { sameRoute } = plugin({}, {}, FRAMEWORK);
  const was = {
    origin: "A",
    destination: "B",
    fixes: ["P1", "P2", "P3"],
    departureEnd: "",
    arrivalStart: "",
  };
  const now = (fixes, departureEnd = "", arrivalStart = "") =>
    Object.assign({}, was, { fixes, departureEnd, arrivalStart });
  for (const [name, plan, want] of [
    ["the same", now(["P1", "P2", "P3"]), true],
    ["the first taken", now(["P2", "P3"], "P1"), true],
    ["the last taken", now(["P1", "P2"], "", "P3"), true],
    ["both taken", now(["P2"], "P1", "P3"), true],
    [
      "both there, a procedure at each",
      now(["P1", "P2", "P3"], "P1", "P3"),
      true,
    ],
    ["the first gone", now(["P2", "P3"]), false],
    ["the last gone", now(["P1", "P2"]), false],
    ["the last gone, another arrival", now(["P1", "P2"], "", "X"), false],
    ["one in between gone", now(["P1", "P3"], "P1", "P3"), false],
    ["one added", now(["P1", "P2", "X", "P3"]), false],
    [
      "another origin",
      Object.assign(now(["P1", "P2", "P3"]), { origin: "C" }),
      false,
    ],
    [
      "another destination",
      Object.assign(now(["P1", "P2", "P3"]), { destination: "C" }),
      false,
    ],
    ["none", null, false],
  ]) {
    assert.equal(sameRoute(was, plan), want, name);
  }
  assert.equal(sameRoute(null, was), false);
  // A route of one point a procedure took at both ends.
  const one = Object.assign({}, was, { fixes: ["P1"] });
  assert.equal(sameRoute(one, now([], "P1", "P1")), true);
  assert.equal(sameRoute(one, now([], "", "P1")), true);
  assert.equal(sameRoute(one, now([])), false);
});

test("the next route away from its start isn't loaded by itself", async () => {
  const g = await flewFirstRoute();
  // On the ground 6 NM from its start, e.g. taxied away there.
  g.sim["PLANE LONGITUDE"] = 8 + 6 / 60 / Math.cos((50 * Math.PI) / 180);
  g.net.fetch = () => Promise.resolve(answer(NEXT_ROUTE));
  await g.p.pollOnce();
  await g.p.loads;
  assert.equal(g.inserted.length, 1);
  assert.deepEqual(g.dialog.accepts, []);
  assert.deepEqual(toldOf(g.p), ["none", NEXT_ROUTE.id, null]);
  assert.equal(
    g.scope.screen.textContent,
    "SkyDemonConnect: No route for this flight: Aa - Bb starts 6.0 NM away",
  );
});

test("a route saved before the flight loads by itself once the aircraft is at its start", async () => {
  // As the flight starts, the sim may still have the aircraft where it
  // was before, e.g. at the last flight's airport.
  const net = {};
  const g = await g1000(
    Object.assign({}, AT_START, {
      "PLANE LATITUDE": 34,
      "PLANE LONGITUDE": -118,
    }),
    { net },
  );
  const asked = [];
  g.p.ask = (route) => asked.push(route.id);
  net.fetch = () => Promise.resolve(answer(LOAD_ROUTE));
  await g.p.pollOnce();
  await g.p.loads;
  assert.deepEqual(g.inserted, []);
  assert.match(
    g.scope.screen.textContent,
    /No route for this flight: EDAA-EDBB starts \d+ NM away$/,
  );
  // Said once, logged once, with where the sim had the aircraft.
  g.scope.screen.textContent = "";
  await g.p.pollOnce();
  assert.equal(g.scope.screen.textContent, "");
  assert.deepEqual(
    g.scope.logged.log.filter((l) => l.includes("not offered")),
    [
      "[SkyDemonConnect] EDAA-EDBB: saved before the flight, not offered," +
        " the aircraft at 34.0000, -118.0000 on the ground, 0 kt",
    ],
  );

  // Rolling at its start as for a takeoff: not loaded.
  Object.assign(g.sim, {
    "GROUND VELOCITY": 40,
    "PLANE LATITUDE": 50,
    "PLANE LONGITUDE": 7,
  });
  await g.p.pollOnce();
  await g.p.loads;
  assert.deepEqual(g.inserted, []);
  // Slow there.
  g.sim["GROUND VELOCITY"] = 5;
  await g.p.pollOnce();
  await g.p.loads;
  assert.deepEqual(g.inserted, ["USD    VRP01"]);
  // Once, also when saved again unchanged, as one loaded at its start.
  await g.p.pollOnce();
  await g.p.loads;
  net.fetch = () =>
    Promise.resolve(answer(Object.assign({}, LOAD_ROUTE, { savedAt: 2 })));
  await g.p.pollOnce();
  await g.p.loads;
  assert.deepEqual(g.inserted, ["USD    VRP01"]);
  assert.deepEqual(asked, []);
});

test("a route saved before the flight isn't loaded by itself once the aircraft has flown", async () => {
  // Started elsewhere, flown to its start, landed there.
  const net = {};
  const g = await g1000(Object.assign({}, AT_START, { "PLANE LONGITUDE": 6 }), {
    net,
  });
  net.fetch = () => Promise.resolve(answer(LOAD_ROUTE));
  await g.p.pollOnce();
  Object.assign(g.sim, { "SIM ON GROUND": 0, "GROUND VELOCITY": 100 });
  await g.p.pollOnce();
  g.sim["PLANE LONGITUDE"] = 6.5;
  await g.p.pollOnce();
  g.sim["PLANE LONGITUDE"] = 6.9;
  await g.p.pollOnce();
  const flown = () =>
    g.scope.logged.log.filter((l) => l.includes("as flown since")).length;
  assert.equal(flown(), 1);
  Object.assign(g.sim, {
    "SIM ON GROUND": 1,
    "GROUND VELOCITY": 60,
    "PLANE LONGITUDE": 7,
  });
  await g.p.pollOnce();
  g.sim["GROUND VELOCITY"] = 5;
  await g.p.pollOnce();
  await g.p.pollOnce();
  await g.p.loads;
  assert.deepEqual(g.inserted, []);
  assert.equal(flown(), 1);

  // A new flight, at its start, though the sim had the aircraft
  // elsewhere at first: loaded.
  g.p.newFlight();
  askNow(g.p);
  g.p.ownLoaded = Promise.resolve();
  g.sim["PLANE LONGITUDE"] = 6;
  await g.p.pollOnce();
  g.sim["PLANE LONGITUDE"] = 7;
  await g.p.pollOnce();
  await g.p.loads;
  assert.deepEqual(g.inserted, ["USD    VRP01"]);

  // Started in the air, flying north, touching and going at its start,
  // then stopping there.
  const air = await g1000(
    { "SIM ON GROUND": 0, "GROUND VELOCITY": 100, "PLANE LONGITUDE": 7 },
    { net },
  );
  air.sim["PLANE LATITUDE"] = 49.9;
  await air.p.pollOnce();
  air.sim["PLANE LATITUDE"] = 49.95;
  await air.p.pollOnce();
  Object.assign(air.sim, {
    "SIM ON GROUND": 1,
    "GROUND VELOCITY": 60,
    "PLANE LATITUDE": 50,
  });
  await air.p.pollOnce();
  air.sim["GROUND VELOCITY"] = 0;
  await air.p.pollOnce();
  await air.p.loads;
  assert.deepEqual(air.inserted, []);
});

test("a state from before the flight, in the air, frozen, isn't taken for flown by the plugin", async () => {
  // As the flight starts, the sim has the aircraft at 0°/0°, then where
  // the last flight was left in the air, not moving, then at its start.
  const net = {};
  const g = await g1000(
    {
      "SIM ON GROUND": 0,
      "GROUND VELOCITY": 120,
      "PLANE LATITUDE": 0,
      "PLANE LONGITUDE": 0,
    },
    { net },
  );
  net.fetch = () => Promise.resolve(answer(LOAD_ROUTE));
  await g.p.pollOnce();
  Object.assign(g.sim, { "PLANE LATITUDE": 34, "PLANE LONGITUDE": -118 });
  await g.p.pollOnce();
  await g.p.pollOnce();
  assert.match(
    g.scope.logged.log.join("\n"),
    /EDAA-EDBB not loaded: saved before flight, \d+ NM away$/m,
  );
  assert.equal(
    g.scope.screen.textContent,
    "SkyDemonConnect: To load EDAA-EDBB, tap Load in the EFB",
  );
  Object.assign(g.sim, {
    "SIM ON GROUND": 1,
    "GROUND VELOCITY": 0,
    "PLANE LATITUDE": 50,
    "PLANE LONGITUDE": 7,
  });
  await g.p.pollOnce();
  await g.p.loads;
  assert.deepEqual(g.inserted, ["USD    VRP01"]);
});

test("a flight while SkyDemonConnect didn't answer counts for the plugin, a route waiting for its start not loaded after it", async () => {
  const net = {};
  const g = await g1000(Object.assign({}, AT_START, { "PLANE LONGITUDE": 6 }), {
    net,
  });
  net.fetch = () => Promise.resolve(answer(LOAD_ROUTE));
  await g.p.pollOnce();
  net.fetch = () => Promise.reject(new Error("down"));
  Object.assign(g.sim, { "SIM ON GROUND": 0, "GROUND VELOCITY": 100 });
  await g.p.pollOnce();
  g.sim["PLANE LONGITUDE"] = 6.5;
  await g.p.pollOnce();
  Object.assign(g.sim, {
    "SIM ON GROUND": 1,
    "GROUND VELOCITY": 0,
    "PLANE LONGITUDE": 7,
  });
  await g.p.pollOnce();
  net.fetch = () => Promise.resolve(answer(LOAD_ROUTE));
  await g.p.pollOnce();
  await g.p.pollOnce();
  await g.p.loads;
  assert.deepEqual(g.inserted, []);
});

test("a route loaded by itself at its start takes over from a dialog still open", async () => {
  const net = {};
  const { dialog, views } = messageDialog();
  const g = await g1000(Object.assign({}, AT_START, { "PLANE LONGITUDE": 6 }), {
    net,
    views,
  });
  // One saved during the flight is asked about.
  const during = Object.assign({}, LOAD_ROUTE, {
    id: "a",
    savedAt: g.p.startedAt + 1,
  });
  net.fetch = () => Promise.resolve(answer(during));
  await g.p.pollOnce();
  assert.equal(dialog.accepts.length, 1);
  // A newer one saved before the flight, loaded once at its start.
  net.fetch = () => Promise.resolve(answer(LOAD_ROUTE));
  await g.p.pollOnce();
  g.sim["PLANE LONGITUDE"] = 7;
  await g.p.pollOnce();
  await g.p.loads;
  assert.deepEqual(g.inserted, ["USD    VRP01"]);
  // LOAD in the dialog loads nothing.
  dialog.accepts[0](null, true);
  await g.p.loads;
  assert.deepEqual(g.inserted, ["USD    VRP01"]);
});

test("at the start, another's plan, whose question can't be shown, isn't told as a route that failed to load, and is asked about again, not replaced", async () => {
  const net = {};
  const { dialog, views } = messageDialog();
  const { scope, p, fms, inserted } = await g1000(AT_START, { net, views });
  ownLoad(scope, p);
  fms.legs.push({ leg: { type: 1, fixIcao: "WED    XYZ  " } });
  const open = views.open;
  views.open = () => {
    throw new Error("no dialog");
  };
  net.fetch = () => Promise.resolve(answer(LOAD_ROUTE));
  for (let i = 0; i < 4; i++) {
    await p.pollOnce();
    await p.loads;
  }
  assert.doesNotMatch(p.pollUrl(), /&failed=/);
  assert.equal(p.failedSave, null);
  assert.equal(
    scope.logged.error.filter((l) => l.includes(" not offered ")).length,
    2,
  );
  assert.doesNotMatch(scope.logged.error.join("\n"), /not loaded/);
  views.open = open;
  p.askFailed.at = Date.now();
  await p.pollOnce();
  await p.loads;
  assert.equal(dialog.accepts.length, 1);
  assert.deepEqual(inserted, []);
  dialog.accepts[0](null, true);
  await p.loads;
  assert.deepEqual(inserted, ["USD    VRP01"]);
});

test("a route waits for the aircraft's position, none at 0°/0°", async () => {
  const net = {};
  const g = await g1000(
    Object.assign({}, AT_START, {
      "PLANE LATITUDE": 0,
      "PLANE LONGITUDE": 0,
    }),
    { net },
  );
  net.fetch = () => Promise.resolve(answer(LOAD_ROUTE));
  await g.p.pollOnce();
  await g.p.pollOnce();
  await g.p.loads;
  assert.deepEqual(g.inserted, []);
  assert.equal(g.scope.screen.textContent, "");
  const waited = g.scope.logged.log.filter((l) => l.includes("no position"));
  assert.equal(waited.length, 1);
  g.sim["PLANE LATITUDE"] = 50;
  g.sim["PLANE LONGITUDE"] = 7;
  await g.p.pollOnce();
  await g.p.loads;
  assert.deepEqual(g.inserted, ["USD    VRP01"]);
  await g.p.pollOnce();
  await g.p.loads;
  assert.deepEqual(g.inserted, ["USD    VRP01"]);

  // One saved during the flight, the aircraft then in flight: asked
  // about once.
  const during = await g1000(
    { "PLANE LATITUDE": 0, "PLANE LONGITUDE": 0 },
    { net },
  );
  const asked = [];
  during.p.ask = (route) => asked.push(route.id);
  const now = Object.assign({}, LOAD_ROUTE, {
    savedAt: during.p.startedAt + 1,
  });
  net.fetch = () => Promise.resolve(answer(now));
  await during.p.pollOnce();
  assert.deepEqual(asked, []);
  during.sim["PLANE LATITUDE"] = 50;
  during.sim["PLANE LONGITUDE"] = 7;
  await during.p.pollOnce();
  await during.p.pollOnce();
  assert.deepEqual(asked, ["r"]);
});

test("ownSettled: notes the plan the G1000 loaded, for its flight only", async () => {
  const { scope, p, fms } = await g1000(AT_START, { timers: [8000] });
  fms.legs.push({ leg: { type: 1, fixIcao: "AED    EDDP " } });
  await p.ownSettled();
  assert.equal(p.ownPlan, "AED    EDDP ");
  assert.equal(p.foreignPlan(fms), false);
  fms.legs.push({ leg: { type: 1, fixIcao: "WED    OTHER" } });
  assert.equal(p.foreignPlan(fms), true);

  // One of the flight before notes nothing.
  const late = p.ownSettled();
  p.newFlight();
  assert.equal(p.ownPlan, null);
  await late;
  assert.equal(p.ownPlan, null);
  await p.ownLoaded;
  assert.equal(p.ownPlan, scope.planSignature(fms));

  // A flight plan the FMS can't tell is none.
  const { p: blind, fms: none } = await g1000(AT_START);
  none.getPrimaryFlightPlan = () => ({});
  assert.equal(blind.foreignPlan(none), false);
});

/**
 * A plugin whose game state notify sets, the flight's start waited for as
 * wait does, given the timeout: see awaitSubscribable.
 */
function inGame(wait, clock) {
  const box = { notify: null };
  const sdk = {
    GameState: { mainmenu: 0, loading: 1, briefing: 2, ingame: 3 },
    GameStateProvider: {
      get: () => ({
        sub: (fn) => {
          box.notify = fn;
          return { destroy: () => {} };
        },
      }),
    },
    Wait: { awaitSubscribable: (s, pred, initial, timeout) => wait(timeout) },
  };
  box.scope = plugin(AIRBORNE, {}, sdk, clock);
  return box;
}

test("a flight that starts after 120 s starts then", async () => {
  const clock = { now: 1000 };
  const late = inGame(() => Promise.reject(new Error("timed out")), clock);
  const p = new late.scope.SkyDemonConnectRoutePlugin();
  p.onInstalled();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(p.startLate, true);
  const own = p.ownLoaded;
  clock.now = 200000;
  late.notify(3);
  assert.equal(p.startedAt, 200000);
  assert.notEqual(p.ownLoaded, own);
  // Only once.
  clock.now = 300000;
  late.notify(3);
  assert.equal(p.startedAt, 200000);
});

test("another state in between, e.g. a pause, starts no new flight", async () => {
  const clock = { now: 1000 };
  const box = inGame(() => Promise.resolve(), clock);
  const p = new box.scope.SkyDemonConnectRoutePlugin();
  p.onInstalled();
  await new Promise((resolve) => setImmediate(resolve));
  box.notify(3);
  p.lastId = "a";
  clock.now = 5000;
  box.notify(undefined);
  box.notify(3);
  assert.equal(p.lastId, "a");
  box.notify(1);
  box.notify(3);
  assert.equal(p.lastId, null);
  assert.equal(p.startedAt, 5000);
});

test("the flight's start by the sim's global GameState, which the framework lacks", async () => {
  let notify = null;
  const waits = [];
  const scope = plugin(
    AIRBORNE,
    {},
    {
      GameStateProvider: {
        get: () => ({
          sub: (fn) => {
            notify = fn;
            return { destroy: () => {} };
          },
        }),
      },
      Wait: {
        awaitSubscribable: (s, pred, initial, timeout) => {
          waits.push([pred(3), pred(2), timeout]);
          return Promise.resolve();
        },
      },
    },
    null,
    { GameState: { mainmenu: 0, loading: 1, briefing: 2, ingame: 3 } },
  );
  const p = new scope.SkyDemonConnectRoutePlugin();
  p.onInstalled();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(waits[0], [true, false, 120000]);
  notify(3);
  p.lastId = "a";
  notify(1);
  notify(3);
  assert.equal(p.lastId, null);
});

test("the route plugin notes the avionics' power as the flight starts, not as the instrument loads", async () => {
  let start = () => {};
  const sim = Object.assign({}, AIRBORNE, {
    "ELECTRICAL AVIONICS BUS VOLTAGE": 0,
  });
  const scope = plugin(
    sim,
    {},
    {
      GameStateProvider: {
        get: () => ({ sub: () => ({ destroy: () => {} }) }),
      },
      Wait: {
        awaitSubscribable: () =>
          new Promise((resolve) => {
            start = resolve;
          }),
      },
    },
    null,
    { GameState: { mainmenu: 0, loading: 1, briefing: 2, ingame: 3 } },
  );
  const p = new scope.SkyDemonConnectRoutePlugin();
  p.onInstalled();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(p.setup.poweredAtStart, false);
  // On by the time the flight starts, e.g. a start on the runway.
  sim["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  start();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(p.setup.poweredAtStart, true);
});

test("a failed offer says so in plain words, offered once more, then at a calm pace, never failed to load", async () => {
  const net = {};
  const { scope, p } = await installed(AIRBORNE, 0, net);
  const route = {
    id: "o",
    name: "EDDP-EDDF",
    savedAt: 5,
    points: [
      { lat: 51, lon: 12 },
      { lat: 50, lon: 8 },
    ],
  };
  p.offer = () => {
    const e = new Error("no answer in 60 s");
    e.timedOut = true;
    return Promise.reject(e);
  };
  net.fetch = () => Promise.resolve(answer(route));
  await p.pollOnce();
  assert.equal(
    scope.screen.textContent,
    "SkyDemonConnect: EDDP-EDDF not offered (MSFS didn't answer), trying again",
  );
  scope.screen.textContent = "";
  let offers = 0;
  p.offer = ((offer) => () => {
    offers++;
    return offer();
  })(p.offer);
  for (let i = 0; i < 3; i++) {
    await p.pollOnce();
  }
  assert.equal(offers, 1);
  // Said on the MFD once.
  assert.equal(scope.screen.textContent, "");
  assert.equal(p.failedSave, null);
  assert.ok(p.askFailed.at > Date.now() + scope.ASK_RETRY_MS - 5000);
  // Saved again: offered at once, said anew.
  net.fetch = () => Promise.resolve(answer({ ...route, savedAt: 6 }));
  await p.pollOnce();
  assert.equal(offers, 2);
  assert.match(scope.screen.textContent, /trying again$/);
});

test("loadNow: too many points, and lost altitudes with points not found", async () => {
  const { scope, p, fms } = await g1000(AT_START, {
    hang: new Set([S.Intersection]),
    timers: [10000],
  });
  p.lastId = "r";
  // Its altitude refused: loaded without it, the point not found apart.
  fms.setUserConstraintAdvanced = () => {
    throw new Error("NaN");
  };
  const asked = Object.assign({}, LOAD_ROUTE, { id: "s" });
  p.lastId = "s";
  await p.loadNow(asked, false);
  assert.equal(
    scope.screen.textContent,
    "SkyDemonConnect: EDAA-EDBB loaded without altitudes; 1 not found yet",
  );

  // More user waypoints of a kind than there are names: not tried again.
  const many = await g1000(AT_START);
  const points = [LOAD_ROUTE.points[0]];
  for (let i = 0; i < 1296; i++) {
    points.push({ lat: 50, lon: 7.001 + i * 0.0005, type: "Unknown" });
  }
  points.push(LOAD_ROUTE.points[2]);
  const route = { id: "m", name: "M", savedAt: 1, points };
  many.p.lastId = "m";
  await many.p.loadNow(route, true);
  assert.equal(
    many.scope.screen.textContent,
    "SkyDemonConnect: EDAA-EDBB has too many points for the G1000",
  );
  assert.equal(many.p.lastId, "m");
  // Not one for the EFB app to send instead, but told for the log, with
  // the route held: see pollUrl.
  assert.equal(many.p.failedSave.id, "m");
  assert.equal(
    many.p.pollUrl(),
    many.p.url + "&tooMany=m&holds=m&routeState=tooMany&routeOf=m",
  );

  // Chosen with LOAD as a newer route came meanwhile, one saved before
  // the flight away from its start: only said to have failed, so that
  // the newer one, saved again, is offered anew.
  const newer = await g1000(AT_START);
  const later = Object.assign({}, LOAD_ROUTE, { id: "b", savedAt: 2 });
  newer.p.lastId = "b";
  newer.p.failedSave = { id: "b", savedAt: 2, key: "b@2" };
  await newer.p.loadNow(route, false);
  assert.equal(
    newer.scope.screen.textContent,
    "SkyDemonConnect: EDAA-EDBB has too many points for the G1000",
  );
  assert.equal(newer.p.failedSave.id, "b");
  assert.equal(newer.p.isNew(Object.assign({}, later, { savedAt: 3 })), true);
});

test("a new flight forgets the plan loaded in the flight before", async () => {
  const { scope, p, fms, inserted } = await g1000(AT_START);
  const asked = [];
  p.ask = (route) => asked.push(route.id);
  p.lastId = "r";
  await p.loadNow(LOAD_ROUTE, true);
  // The G1000 loads its own plan as the next flight starts.
  fms.legs.push({ leg: { type: 1, fixIcao: "AED    EDDP " } });
  p.newFlight();
  assert.equal(p.ownPlan, null);
  ownLoad(scope, p);
  p.lastId = "r";
  await p.loadNow(LOAD_ROUTE, true);
  assert.deepEqual(asked, []);
  assert.equal(inserted.length, 2);
});

test("loadNow: a route tried again keeps the idents it first came with", async () => {
  const net = {};
  const { scope, p, inserted } = await g1000(AT_START, { net });
  p.load = () => {};
  // First without the reporting point's name, which comes later.
  net.fetch = () => Promise.resolve(answer(LOAD_ROUTE));
  await p.pollOnce();
  const named = Object.assign({}, LOAD_ROUTE, {
    points: LOAD_ROUTE.points.map((pt, i) =>
      i === 1 ? Object.assign({}, pt, { ident: "ABC" }) : pt,
    ),
  });
  net.fetch = () => Promise.resolve(answer(named));
  await p.pollOnce();
  p.lastId = "r";
  await p.loadNow(named, true);
  // Tried again, as after a failed load.
  await p.loadNow(named, true);
  assert.deepEqual(inserted, ["USD    VRP01", "USD    VRP01"]);

  // Another route by its names of then, this one's kept meanwhile, also
  // when it loads after the other came, as when it was queued.
  const other = Object.assign({}, named, { id: "s" });
  net.fetch = () => Promise.resolve(answer(other));
  await p.pollOnce();
  p.lastId = "r";
  await p.loadNow(named, true);
  assert.equal(inserted[2], "USD    VRP01");
  net.fetch = () => Promise.resolve(answer(named));
  await p.pollOnce();
  await p.loadNow(named, true);
  assert.equal(inserted[3], "USD    VRP01");
  p.lastId = "s";
  await p.loadNow(other, true);
  assert.equal(inserted[4], "USD    ABC  ");
  // The other's first names stay too, once this one loaded after it.
  const unnamed = Object.assign({}, LOAD_ROUTE, { id: "t" });
  net.fetch = () => Promise.resolve(answer(unnamed));
  await p.pollOnce();
  p.lastId = "r";
  await p.loadNow(named, true);
  assert.equal(
    p.keptNames(Object.assign({}, named, { id: "t" }))[1],
    undefined,
  );

  // A new flight, by the names of then.
  p.newFlight();
  ownLoad(scope, p);
  p.lastId = "r";
  await p.loadNow(named, true);
  assert.equal(inserted.at(-1), "USD    ABC  ");
});

test("offer: the poll doesn't wait long for the airports of the route's name", async () => {
  // The airport searches never answer, as behind a load's: the name's
  // 5 s are up at once.
  const net = {};
  const { p } = await g1000(AIRBORNE, {
    net,
    hang: new Set([S.Airport]),
    timers: [5000],
  });
  const asked = [];
  p.ask = (route) => asked.push(p.nameOf(route));
  const route = Object.assign({}, LOAD_ROUTE, { savedAt: p.startedAt + 1 });
  net.fetch = () => Promise.resolve(answer(route));
  assert.equal(await p.pollOnce(), 3000);
  assert.deepEqual(asked, ["Aa - Bb"]);
});

/** Runs what is due now and the promises after it, a few rounds. */
async function settle() {
  for (let i = 0; i < 5; i++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

test("loadNow: the lookup of the name running is waited for, not searched again", async () => {
  // The airport searches never answer: the name's 5 s are up at once,
  // the departure's 60 s when held says.
  const held = [];
  const clock = {
    setTimeout: (fn, ms) => {
      if (ms === 5000) {
        return setImmediate(fn);
      }
      if (ms === 60000) {
        held.push(fn);
      }
      return null;
    },
    clearTimeout: (t) => t && clearImmediate(t),
  };
  const net = {};
  const { scope, p, fms } = await g1000(AIRBORNE, {
    net,
    hang: new Set([S.Airport]),
    clock,
  });
  const asked = [];
  p.ask = (route) => asked.push(route.id);
  const route = Object.assign({}, LOAD_ROUTE, { savedAt: p.startedAt + 1 });
  net.fetch = () => Promise.resolve(answer(route));
  await p.pollOnce();
  assert.deepEqual(asked, ["r"]);
  assert.equal(fms.facLoader.starts, 1);

  // LOAD: no search of its own while the offer's runs.
  const loading = p.load(route);
  await settle();
  assert.equal(fms.facLoader.starts, 1);
  assert.equal(held.length, 1);
  held[0]();
  await loading;
  assert.equal(fms.facLoader.starts, 1);
  assert.equal(
    scope.screen.textContent,
    "SkyDemonConnect: Aa - Bb not loaded (MSFS didn't answer), trying again",
  );
  assert.match(
    scope.logged.log.join("\n"),
    /Aa - Bb: no airports for its name: no answer in 60 s/,
  );
  assert.equal(p.lookups.size, 0);
});

test("load: one the G1000 never finishes fails after 60 s, the next one runs after 3 min", async () => {
  const { scope, p, fms, inserted } = await g1000(AIRBORNE, {
    timers: [60000, 180000],
  });
  const empty = fms.emptyPrimaryFlightPlan;
  let hang = true;
  fms.emptyPrimaryFlightPlan = () => {
    if (hang) {
      hang = false;
      return new Promise(() => {});
    }
    return empty();
  };
  p.lastId = "r";
  await p.load(LOAD_ROUTE);
  assert.equal(
    scope.screen.textContent,
    "SkyDemonConnect: EDAA-EDBB not loaded (MSFS didn't answer), trying again",
  );
  await p.load(LOAD_ROUTE);
  assert.equal(scope.screen.textContent, "SkyDemonConnect: EDAA-EDBB loaded");
  assert.deepEqual(inserted, ["USD    VRP01"]);
});

/**
 * Holds the first call of fms's emptyPrimaryFlightPlan until release:
 * { calls, release }.
 */
function holdFirstEmpty(fms) {
  const empty = fms.emptyPrimaryFlightPlan;
  const held = { calls: 0, release: null };
  fms.emptyPrimaryFlightPlan = () => {
    held.calls++;
    return held.calls === 1
      ? new Promise((resolve) => (held.release = resolve))
      : empty();
  };
  return held;
}

test("load: one done after its 60 s changes nothing more, the retry waits for it", async () => {
  const { scope, p, fms, inserted } = await g1000(AIRBORNE, {
    timers: [60000],
  });
  const held = holdFirstEmpty(fms);
  const added = [];
  fms.addUserFacility = (f) => added.push(f.icao);
  p.lastId = "r";
  const first = p.load(LOAD_ROUTE);
  await settle();
  assert.equal(
    scope.screen.textContent,
    "SkyDemonConnect: EDAA-EDBB not loaded (MSFS didn't answer), trying again",
  );
  // Tried again: once the G1000 is done with the first.
  const retry = p.load(LOAD_ROUTE);
  await settle();
  assert.equal(held.calls, 1);
  held.release();
  await first;
  await retry;
  assert.equal(held.calls, 2);
  // The first's user waypoints were never added: only the retry's.
  assert.deepEqual(added, ["USD    VRP01"]);
  assert.deepEqual(inserted, ["USD    VRP01"]);
  assert.equal(scope.screen.textContent, "SkyDemonConnect: EDAA-EDBB loaded");
  assert.equal(p.loadedPlan.id, "r");
});

// LOAD_ROUTE without its reporting point: no user waypoints.
const AIRPORTS_ROUTE = Object.assign({}, LOAD_ROUTE, {
  points: [LOAD_ROUTE.points[0], LOAD_ROUTE.points[2]],
});

test("load: at the start, one v2 finished too late is tried again without asking", async () => {
  // v2's loader: the first load fills the flight plan, then finishes
  // only after its 60 s.
  const box = { calls: 0, finish: null };
  const garminsdk = {
    GarminPrimaryFlightPlanRouteLoader: class {
      loadRoute() {
        box.calls++;
        box.fms.legs.length = 0;
        box.fms.legs.push(
          { leg: { type: 1, fixIcao: "AED    EDAA " } },
          { leg: { type: 1, fixIcao: "AED    EDBB " } },
        );
        return box.calls === 1
          ? new Promise((resolve) => (box.finish = resolve))
          : Promise.resolve(true);
      }
    },
  };
  const { scope, p, fms } = await g1000(AT_START, {
    timers: [60000],
    garminsdk,
  });
  assert.equal(p.version, "v2");
  box.fms = fms;
  ownLoad(scope, p);
  const asked = [];
  p.ask = (route) => asked.push(route.id);
  p.lastId = "r";
  const first = p.load(AIRPORTS_ROUTE, true);
  await settle();
  assert.equal(
    scope.screen.textContent,
    "SkyDemonConnect: EDAA-EDBB not loaded (MSFS didn't answer), trying again",
  );
  // The next poll asks for it again.
  p.lastId = "r";
  const retry = p.load(AIRPORTS_ROUTE, true);
  // It changes the plan once more as it finishes.
  fms.legs.push({ leg: { type: 1, fixIcao: "AED    EDBB " } });
  box.finish(true);
  await first;
  await retry;
  assert.deepEqual(asked, []);
  assert.equal(box.calls, 2);
  assert.equal(scope.screen.textContent, "SkyDemonConnect: EDAA-EDBB loaded");
});

test("load: at the start, one v2 never finishes, a plan typed meanwhile is asked about", async () => {
  // v2's loader: the first load fills the flight plan, and never
  // finishes.
  const box = { calls: 0 };
  const garminsdk = {
    GarminPrimaryFlightPlanRouteLoader: class {
      loadRoute() {
        box.calls++;
        box.fms.legs.length = 0;
        box.fms.legs.push({ leg: { type: 1, fixIcao: "AED    EDAA " } });
        return box.calls === 1 ? new Promise(() => {}) : Promise.resolve(true);
      }
    },
  };
  const clock = timers();
  const { scope, p, fms } = await g1000(AT_START, { clock, garminsdk });
  box.fms = fms;
  ownLoad(scope, p);
  const asked = [];
  p.ask = (route) => asked.push(route.id);
  p.lastId = "r";
  p.load(AIRPORTS_ROUTE, true);
  await settle();
  clock.tick(60000);
  await settle();
  assert.match(scope.screen.textContent, /trying again$/);
  // The pilot types a waypoint, then the G1000's 3 minutes are up.
  fms.legs.push({ leg: { type: 1, fixIcao: "WED    OTHER" } });
  p.lastId = "r";
  const retry = p.load(AIRPORTS_ROUTE, true);
  clock.tick(120000);
  await retry;
  assert.deepEqual(asked, ["r"]);
  assert.equal(box.calls, 1);
});

test("load: one v2 taking too long is cancelled, and the retry loads at once", async () => {
  // v2's loader, as the framework's: the first load fills the flight
  // plan and runs until cancelled, which ends it as refused.
  const box = { calls: 0, cancels: 0, end: null };
  const garminsdk = {
    GarminPrimaryFlightPlanRouteLoader: class {
      loadRoute() {
        box.calls++;
        box.fms.legs.length = 0;
        box.fms.legs.push({ leg: { type: 1, fixIcao: "AED    EDAA " } });
        return box.calls === 1
          ? new Promise((resolve) => (box.end = resolve))
          : Promise.resolve(true);
      }
      cancelLoad() {
        box.cancels++;
        box.end(false);
        return Promise.resolve();
      }
    },
  };
  const clock = timers();
  const { scope, p, fms } = await g1000(AT_START, { clock, garminsdk });
  box.fms = fms;
  ownLoad(scope, p);
  const asked = [];
  p.ask = (route) => asked.push(route.id);
  p.lastId = "r";
  p.load(AIRPORTS_ROUTE, true);
  await settle();
  assert.equal(box.cancels, 0);
  clock.tick(60000);
  await settle();
  assert.equal(box.cancels, 1);
  assert.match(scope.screen.textContent, /trying again$/);
  // Not waiting out the G1000's 3 minutes, nor taking the plan the
  // cancelled load left for another's.
  p.lastId = "r";
  await p.load(AIRPORTS_ROUTE, true);
  assert.deepEqual(asked, []);
  assert.equal(box.calls, 2);
  assert.equal(box.cancels, 1);
  assert.equal(scope.screen.textContent, "SkyDemonConnect: EDAA-EDBB loaded");
});

test("load: at the start, one v2 done after its 3 min doesn't take a plan typed meanwhile as ours", async () => {
  // v2's loader: the first load fills the flight plan, then finishes
  // only after the G1000's 3 minutes.
  const box = { calls: 0, finish: null };
  const garminsdk = {
    GarminPrimaryFlightPlanRouteLoader: class {
      loadRoute() {
        box.calls++;
        box.fms.legs.length = 0;
        box.fms.legs.push({ leg: { type: 1, fixIcao: "AED    EDAA " } });
        return box.calls === 1
          ? new Promise((resolve) => (box.finish = resolve))
          : Promise.resolve(true);
      }
    },
  };
  const clock = timers();
  const { scope, p, fms } = await g1000(AT_START, { clock, garminsdk });
  box.fms = fms;
  ownLoad(scope, p);
  const asked = [];
  p.ask = (route) => asked.push(route.id);
  p.lastId = "r";
  p.load(AIRPORTS_ROUTE, true);
  await settle();
  clock.tick(60000);
  await settle();
  assert.match(scope.screen.textContent, /trying again$/);
  clock.tick(120000);
  await settle();
  // The pilot types a waypoint, then the load ends at last.
  fms.legs.push({ leg: { type: 1, fixIcao: "WED    OTHER" } });
  box.finish(true);
  await settle();
  p.lastId = "r";
  await p.load(AIRPORTS_ROUTE, true);
  assert.deepEqual(asked, ["r"]);
  assert.equal(box.calls, 1);
});

test("load: at the start, one v1 threw midway is tried again without asking", async () => {
  const { scope, p, fms, inserted } = await g1000(AT_START);
  fms.legs.push({ leg: { type: 1, fixIcao: "AED    EDDP " } });
  ownLoad(scope, p);
  const asked = [];
  p.ask = (route) => asked.push(route.id);
  // The first insert changes the plan, then throws.
  const insert = fms.insertWaypoint;
  fms.insertWaypoint = (segment, f) => {
    insert(segment, f);
    fms.insertWaypoint = insert;
    throw new TypeError("x is null");
  };
  p.lastId = "r";
  await p.load(LOAD_ROUTE, true);
  assert.match(scope.screen.textContent, /not loaded \(G1000 error\), trying/);
  p.lastId = "r";
  await p.load(LOAD_ROUTE, true);
  assert.deepEqual(asked, []);
  assert.deepEqual(inserted, ["USD    VRP01", "USD    VRP01"]);
  assert.equal(scope.screen.textContent, "SkyDemonConnect: EDAA-EDBB loaded");
});

test("load: at the start, LOAD over another's plan that failed is tried again without asking", async () => {
  const net = {};
  const { dialog, views } = messageDialog();
  const { scope, p, fms, inserted } = await g1000(AT_START, { net, views });
  ownLoad(scope, p);
  fms.legs.push({ leg: { type: 1, fixIcao: "WED    OTHER" } });
  const empty = fms.emptyPrimaryFlightPlan;
  fms.emptyPrimaryFlightPlan = () => {
    fms.emptyPrimaryFlightPlan = empty;
    return Promise.reject(new TypeError("x is null"));
  };
  net.fetch = () => Promise.resolve(answer(LOAD_ROUTE));
  await p.pollOnce();
  await p.loads;
  dialog.accepts[0](null, true);
  await p.loads;
  assert.match(scope.screen.textContent, /trying again$/);
  await p.pollOnce();
  await p.loads;
  assert.equal(dialog.accepts.length, 1);
  assert.deepEqual(inserted, ["USD    VRP01"]);
  assert.equal(scope.screen.textContent, "SkyDemonConnect: EDAA-EDBB loaded");
});

test("load: one of the flight before ends at its next step, the G1000 waited for", async () => {
  const { scope, p, fms, inserted } = await g1000(AT_START);
  let own;
  p.ownLoaded = new Promise((resolve) => (own = resolve));
  p.lastId = "r";
  const old = p.load(LOAD_ROUTE, true);
  await settle();
  // Restarted meanwhile: the same route, at its start again.
  p.newFlight();
  ownLoad(scope, p);
  p.lastId = "r";
  await p.load(LOAD_ROUTE, true);
  assert.deepEqual(inserted, ["USD    VRP01"]);
  own();
  await old;
  assert.deepEqual(inserted, ["USD    VRP01"]);
  assert.match(scope.logged.log.join("\n"), /not loaded: a new flight/);

  // Restarted while the G1000 loads it: the new flight's load waits for
  // the G1000, the old one changes nothing more.
  const held = holdFirstEmpty(fms);
  p.lastId = "r";
  const busy = p.load(LOAD_ROUTE, true);
  await settle();
  assert.equal(held.calls, 1);
  p.newFlight();
  ownLoad(scope, p);
  p.lastId = "r";
  const next = p.load(LOAD_ROUTE, true);
  await settle();
  assert.equal(held.calls, 1);
  held.release();
  await busy;
  await next;
  assert.equal(held.calls, 2);
  assert.deepEqual(inserted, ["USD    VRP01", "USD    VRP01"]);
  assert.equal(scope.screen.textContent, "SkyDemonConnect: EDAA-EDBB loaded");
});

test("loadNow: in flight on to the nearest leg, loaded also when that fails", async () => {
  const { scope, p, fms } = await g1000(AIRBORNE);
  let activated = 0;
  fms.activateNearestLeg = () => activated++;
  await p.loadNow(LOAD_ROUTE, false);
  assert.equal(activated, 1);
  assert.equal(scope.screen.textContent, "SkyDemonConnect: EDAA-EDBB loaded");

  // Another route, whose VRP01 goes, which the G1000 refuses: loaded.
  fms.activateNearestLeg = () => {
    throw new Error("no leg");
  };
  fms.removeUserFacility = () => {
    throw new Error("busy");
  };
  const other = Object.assign({}, LOAD_ROUTE, {
    id: "w",
    points: LOAD_ROUTE.points.map((pt, i) =>
      i === 1 ? Object.assign({}, pt, { type: "Unknown" }) : pt,
    ),
  });
  await p.loadNow(other, false);
  assert.equal(scope.screen.textContent, "SkyDemonConnect: EDAA-EDBB loaded");
  assert.equal(p.loadedPlan.id, "w");
  const errors = scope.logged.error.join("\n");
  assert.match(errors, /old user waypoints not removed: busy/);
  assert.match(errors, /nearest leg not activated: no leg/);
});

test("loadNow: without a flight plan, tried again", async () => {
  const { scope, p, fms } = await g1000(AT_START);
  fms.hasPrimaryFlightPlan = () => false;
  p.lastId = "r";
  await p.loadNow(LOAD_ROUTE, true);
  assert.equal(
    scope.screen.textContent,
    "SkyDemonConnect: Aa - Bb not loaded (no flight plan), trying again",
  );
  assert.equal(p.lastId, null);
  // Failed again, for good: SkyDemonConnect is told why, for its log.
  await p.loadNow(LOAD_ROUTE, true);
  assert.equal(p.failedSave.why, "no flight plan");
  assert.match(
    p.pollUrl(),
    /&failed=r&failedWhy=no%20flight%20plan&routeState=failed&/,
  );
});

test("loadNow: waits while the flight plan is changed as a whole", async () => {
  const { p, fms, inserted } = await g1000(AT_START, { timers: [250] });
  let open = 2;
  fms.getPrimaryFlightPlan().getBatchStack = () =>
    open-- > 0 ? [{}] : undefined;
  p.lastId = "r";
  await p.loadNow(LOAD_ROUTE, true);
  assert.equal(open, -1);
  assert.deepEqual(inserted, ["USD    VRP01"]);
});

test("loadNow: legs that don't match the points get no altitudes on the way", async () => {
  const { scope, p, fms } = await g1000(AT_START);
  const insert = fms.insertWaypoint;
  fms.insertWaypoint = (segment, f) => {
    fms.legs.push({ leg: { type: 1, fixIcao: "WED    OTHER" } });
    return insert(segment, f);
  };
  p.lastId = "r";
  await p.loadNow(LOAD_ROUTE, true);
  assert.equal(
    scope.screen.textContent,
    "SkyDemonConnect: EDAA-EDBB loaded without 1 altitude",
  );
  assert.match(
    scope.logged.log.join("\n"),
    /2 legs for 1 points: no altitudes on the way/,
  );
});

test("v2 waits for the sim's route manager, then for the G1000's own load", async () => {
  let ready = null;
  let asked = 0;
  const scope = plugin(
    AIRBORNE,
    {},
    {
      FlightPlanRouteManager: {
        getManager: () => {
          asked++;
          return new Promise((resolve) => (ready = resolve));
        },
      },
    },
    null,
    Object.assign(someTimers([5000]), {
      garminsdk: { GarminPrimaryFlightPlanRouteLoader: class {} },
    }),
  );
  const p = new scope.SkyDemonConnectRoutePlugin();
  p.onInstalled();
  assert.equal(p.version, "v2");
  let done = false;
  p.ownLoaded.then(() => (done = true));
  await settle();
  assert.equal(asked, 1);
  assert.equal(done, false);
  ready({});
  await settle();
  assert.equal(done, true);
});

test("facility: of an older loader, a navaid it lacks is none, an airport fails", async () => {
  const { facility } = plugin({}, {}, FRAMEWORK);
  const loader = facLoader(AIRPORTS);
  assert.equal(await facility(loader, T.VOR, "VED    XYZ  "), null);
  await assert.rejects(facility(loader, T.Airport, "AED    EDXX "), /none/);
  assert.equal(
    (await facility(loader, T.Airport, AIRPORTS[0].icao)).icao,
    AIRPORTS[0].icao,
  );

  // A newer one's tryGetFacility, by an ICAO value.
  const newer = plugin(
    {},
    {},
    Object.assign({ ICAO: { stringV1ToValue: (s) => ({ s }) } }, FRAMEWORK),
  );
  const asked = [];
  const tries = {
    tryGetFacility: (type, value) => {
      asked.push([type, value.s]);
      return Promise.resolve(null);
    },
  };
  assert.equal(await newer.facility(tries, T.Airport, "AED    EDXX "), null);
  assert.deepEqual(plain(asked), [[T.Airport, "AED    EDXX "]]);
});

/** An IcaoValue, as newer frameworks give a facility's ICAO. */
function icaoValue(type, id) {
  return { __Type: "JS_ICAO", type, region: "ED", airport: "", ident: id };
}

// The framework's ICAO, as far as the scripts use it.
const ICAO = {
  value: (type, region, airport, ident) => ({
    __Type: "JS_ICAO",
    type,
    region,
    airport,
    ident,
  }),
  valueToStringV1: (v) =>
    v.type + v.region.padEnd(2) + v.airport.padEnd(4) + v.ident.padEnd(5),
  stringV1ToValue: () => {
    throw new Error("a string where a value is at hand");
  },
};

test("facility: of a newer loader by an ICAO value as it is; of an older one by its string", async () => {
  const { facility } = plugin({}, {}, Object.assign({ ICAO }, FRAMEWORK));
  const value = icaoValue("V", "ABC");
  const asked = [];
  const newer = {
    tryGetFacility: (type, v) => {
      asked.push(v);
      return Promise.resolve(null);
    },
  };
  assert.equal(await facility(newer, T.VOR, value), null);
  assert.equal(asked[0], value);
  const older = facLoader([fac("V", "ABC", 50, 7)]);
  assert.equal((await facility(older, T.VOR, value)).icao, "VED    ABC  ");

  // Without the framework's ICAO, a value is none, an airport fails.
  const bare = plugin({}, {}, FRAMEWORK);
  assert.equal(await bare.facility(older, T.VOR, value), null);
  await assert.rejects(
    bare.facility(older, T.Airport, icaoValue("A", "EDDP")),
    /no ICAO string/,
  );
});

test("airportByCode: by its IcaoValue, as MSFS 2024 takes it, the airport of the code within 1 NM only", async () => {
  const { airportByCode } = plugin({}, {}, Object.assign({ ICAO }, FRAMEWORK));
  const airport = (id, lat, lon) => ({
    icao: "A      " + id.padEnd(5),
    icaoStruct: ICAO.value("A", "", "", id),
    lat,
    lon,
  });
  // The sim's airports by the ident asked for: EDFF lies 2 NM away, and
  // EDXX answers as another airport.
  const sims = {
    EDAA: airport("EDAA", 50, 7),
    EDFF: airport("EDFF", 50 + 2 / 60, 7),
    EDXX: airport("EDYY", 50, 7),
  };
  const asked = [];
  const loader = {
    tryGetFacility: (type, v) => {
      asked.push([type, plain(v)]);
      return Promise.resolve(sims[v.ident] || null);
    },
  };
  const p = { lat: 50, lon: 7.001 };
  assert.equal(await airportByCode(loader, p, "EDAA"), sims.EDAA);
  assert.deepEqual(asked, [
    [
      T.Airport,
      { __Type: "JS_ICAO", type: "A", region: "", airport: "", ident: "EDAA" },
    ],
  ]);
  for (const code of ["EDFF", "EDXX", "EDZZ"]) {
    assert.equal(await airportByCode(loader, p, code), null, code);
  }
  // Without a code, or one no airport's of the sim's matches, not asked.
  asked.length = 0;
  assert.equal(await airportByCode(loader, p, undefined), null);
  assert.equal(await airportByCode(loader, p, "DE-0123"), null);
  assert.deepEqual(asked, []);

  // An older framework's, by its V1 string.
  const older = plugin({}, {}, FRAMEWORK);
  const edaa = fac("A", "EDAA", 50, 7);
  const byString = facLoader([
    Object.assign({}, edaa, { icao: "A      EDAA " }),
  ]);
  assert.equal(
    (await older.airportByCode(byString, p, "EDAA")).icao,
    "A      EDAA ",
  );
  assert.equal(await older.airportByCode(byString, p, "EDBB"), null);
});

test("icaoOf, ident: by a facility's IcaoValue where it has one, else its string", () => {
  const { icaoOf, ident } = plugin({}, {}, Object.assign({ ICAO }, FRAMEWORK));
  const newer = { icaoStruct: icaoValue("V", "ABC") };
  assert.equal(icaoOf(newer), "VED    ABC  ");
  assert.equal(ident(newer), "ABC");
  // A value without a V1 string, e.g. of an airport ident of more than 4
  // characters, by its icao.
  const strict = plugin(
    {},
    {},
    Object.assign({}, FRAMEWORK, {
      ICAO: Object.assign({}, ICAO, {
        valueToStringV1: () => {
          throw new Error("airport ident too long");
        },
      }),
    }),
  );
  const long = {
    icao: "USDG3K VRP01",
    icaoStruct: {
      __Type: "JS_ICAO",
      type: "U",
      region: "SD",
      airport: "TOOLONG",
      ident: "VRP01",
    },
  };
  assert.equal(strict.icaoOf(long), long.icao);
  assert.equal(strict.icaoOf(long), long.icao);
  assert.equal(
    strict.logged.log.filter((l) => /ICAO by its string/.test(l)).length,
    1,
  );

  // An older one's, and a test's stand-in without the value's type.
  const older = { icao: "NEB    XY   ", icaoStruct: { ident: "other" } };
  assert.equal(icaoOf(older), older.icao);
  assert.equal(ident(older), "XY");
});

test("userFacility: of a value where the framework takes them, else of the string", () => {
  const made = [];
  // A newer framework's: of a value, or of a string.
  const newer = plugin(
    {},
    {},
    Object.assign({}, FRAMEWORK, {
      ICAO,
      UserFacilityUtils: {
        createFromLatLon: (icao, lat, lon) => {
          made.push(icao);
          return typeof icao === "string"
            ? { icao, lat, lon }
            : { icaoStruct: icao, lat, lon };
        },
      },
    }),
  );
  assert.deepEqual(
    plain(newer.userFacility("G3K", "VRP01", 50, 7).icaoStruct),
    ICAO.value("U", "SD", "G3K", "VRP01"),
  );
  assert.deepEqual(plain(made), [ICAO.value("U", "SD", "G3K", "VRP01")]);

  // SDK 2.0.5's: ICAO.value, but createFromLatLon takes a string only,
  // which it then takes for good.
  made.length = 0;
  const older = plugin(
    {},
    {},
    Object.assign({}, FRAMEWORK, {
      ICAO,
      UserFacilityUtils: {
        createFromLatLon: (icao, lat, lon) => {
          made.push(icao);
          return { icao: icao.substring(0), lat, lon };
        },
      },
    }),
  );
  assert.equal(older.userFacility("G3K", "VRP01", 50, 7).icao, "USDG3K VRP01");
  assert.equal(older.userFacility("G3K", "VRP02", 50, 7).icao, "USDG3K VRP02");
  assert.equal(made.filter((icao) => typeof icao !== "string").length, 1);
  assert.match(older.logged.log.join("\n"), /by their ICAO strings/);

  // One that makes a facility of another ICAO of a value takes the string.
  const other = plugin(
    {},
    {},
    Object.assign({}, FRAMEWORK, {
      ICAO,
      UserFacilityUtils: {
        createFromLatLon: (icao, lat, lon) =>
          typeof icao === "string"
            ? { icao, lat, lon }
            : { icaoStruct: ICAO.value("U", "", "", ""), lat, lon },
      },
    }),
  );
  assert.equal(other.userFacility("G3K", "VRP01", 50, 7).icao, "USDG3K VRP01");

  // Without ICAO.value, the string.
  const oldest = plugin({}, {}, FRAMEWORK);
  assert.equal(oldest.userFacility("G3K", "VRP01", 50, 7).icao, "USDG3K VRP01");
});

test("nearestFacility: of a newer loader, by ICAO values, also those a search removes", async () => {
  const facs = [
    { icaoStruct: icaoValue("V", "ABC"), lat: 50, lon: 7 },
    { icaoStruct: icaoValue("V", "XYZ"), lat: 50.001, lon: 7 },
  ];
  let searches = 0;
  const loader = {
    startNearestSearchSession: () => {
      throw new Error("the deprecated session");
    },
    startNearestSearchSessionWithIcaoStructs: () =>
      Promise.resolve({
        // Each answer's values are objects of their own, as the sim's.
        searchNearest: () =>
          Promise.resolve(
            ++searches === 1
              ? { added: facs.map((f) => ({ ...f.icaoStruct })), removed: [] }
              : { added: [], removed: [{ ...facs[1].icaoStruct }] },
          ),
      }),
    tryGetFacility: (type, v) =>
      Promise.resolve(facs.find((f) => f.icaoStruct.ident === v.ident) || null),
  };
  const { nearestFacility } = plugin(
    {},
    {},
    Object.assign({ ICAO }, FRAMEWORK),
    null,
    someTimers([]),
  );
  const p = { lat: 50.001, lon: 7 };
  let near = await nearestFacility(loader, p, S.Vor, T.VOR, 1000, 10000);
  assert.equal(near.fac, facs[1]);
  near = await nearestFacility(loader, p, S.Vor, T.VOR, 1000, 10000);
  assert.equal(near.fac, facs[0]);
});

test("offer: asked by the airports of the route's name", async () => {
  const net = {};
  const { p } = await g1000(AIRBORNE, { net });
  const asked = [];
  p.ask = (route) => asked.push(p.nameOf(route));
  const route = Object.assign({}, LOAD_ROUTE, { savedAt: p.startedAt + 1 });
  net.fetch = () => Promise.resolve(answer(route));
  await p.pollOnce();
  assert.deepEqual(asked, ["EDAA-EDBB"]);
  assert.equal(p.lookups.size, 0);
});

test("offer: the flight left during the name's lookup asks nothing", async () => {
  const { p } = await g1000(AIRBORNE, {});
  const asked = [];
  p.ask = (route) => asked.push(route.id);
  const route = Object.assign({}, LOAD_ROUTE, { savedAt: p.startedAt + 1 });
  for (const left of [true, false]) {
    let found;
    p.lookUpName = () => new Promise((resolve) => (found = resolve));
    const offering = p.offer(route);
    await new Promise((resolve) => setImmediate(resolve));
    if (left) {
      p.leaveFlight();
    }
    found(null);
    await offering;
    assert.deepEqual(asked, left ? [] : ["r"]);
  }
});

test("lookUpName: one lookup per route at a time, its name kept", async () => {
  const { p } = await g1000(AIRBORNE, {});
  const first = p.lookUpName(LOAD_ROUTE);
  assert.equal(p.lookUpName(LOAD_ROUTE), first);
  assert.equal(p.lookups.size, 1);
  assert.equal(await first, null);
  assert.equal(p.lookups.size, 0);
  assert.equal(p.nameOf(LOAD_ROUTE), "EDAA-EDBB");
  // Named already: none again.
  assert.equal(await p.lookUpName(LOAD_ROUTE), null);
  assert.equal(p.lookups.size, 0);
});

test("named: the newest MAX_NAMES routes' names are kept", async () => {
  const { p } = await g1000(AIRBORNE, {});
  for (let i = 0; i < 21; i++) {
    p.named({ id: "r" + i }, "N" + i);
    // Named again, the first is kept as the newest.
    if (i === 10) {
      p.named({ id: "r0" }, "N0");
    }
  }
  assert.equal(p.names.size, 20);
  assert.equal(p.nameOf({ id: "r0", name: "file" }), "N0");
  assert.equal(p.nameOf({ id: "r1", name: "file" }), "file");
  assert.equal(p.nameOf({ id: "r20", name: "file" }), "N20");
});

test("between flights no route is asked for, nor loaded or asked about", async () => {
  const box = { state: 3, notify: null };
  const sdk = Object.assign({}, FRAMEWORK, {
    GameState: { mainmenu: 0, loading: 1, briefing: 2, ingame: 3 },
    GameStateProvider: {
      get: () => ({
        get: () => box.state,
        sub: (fn) => {
          box.notify = fn;
          return { destroy: () => {} };
        },
      }),
    },
    Wait: { awaitSubscribable: () => Promise.resolve() },
  });
  const net = { asked: 0 };
  net.fetch = () => {
    net.asked++;
    return net.answer();
  };
  const clock = { now: 1000 };
  const scope = plugin(AT_START, net, sdk, clock);
  const p = new scope.SkyDemonConnectRoutePlugin();
  p.onInstalled();
  await settle();
  const state = (s) => {
    box.state = s;
    box.notify(s);
  };
  // A flight that starts asks first AFTER_START_MS after its start, as
  // the instrument's first does.
  const started = (s) => {
    state(s);
    clock.now += 8000;
  };
  state(3);
  const loaded = [];
  p.load = (route) => loaded.push(route.id);
  p.ask = (route) => loaded.push("asked " + route.id);

  // Restarted, the instrument kept: left, the flight ends at once, a
  // dialog still open loading nothing, and the loading asks for nothing.
  const flight = p.flight;
  const asked = p.asked;
  p.pending = LOAD_ROUTE;
  state(1);
  assert.equal(p.flight, flight + 1);
  assert.equal(p.asked, asked + 1);
  assert.equal(p.pending, null);
  net.answer = () => Promise.resolve(answer(LOAD_ROUTE));
  assert.equal(await p.pollOnce(), 3000);
  state(2);
  assert.equal(await p.pollOnce(), 3000);
  assert.equal(net.asked, 0);

  // A new flight asks first 8 s after its start.
  state(3);
  assert.equal(await p.pollOnce(), 8000);
  clock.now += 7000;
  assert.equal(await p.pollOnce(), 1000);
  assert.equal(net.asked, 0);
  state(1);

  // An answer that comes once the flight was left again is none.
  started(3);
  let reply;
  net.answer = () =>
    new Promise((resolve) => {
      reply = resolve;
    });
  const polling = p.pollOnce();
  state(1);
  reply(answer(LOAD_ROUTE));
  await polling;
  assert.equal(net.asked, 1);
  assert.deepEqual(loaded, []);
  assert.equal(p.lastId, null);

  // In the flight, it loads at its start.
  started(3);
  net.answer = () => Promise.resolve(answer(LOAD_ROUTE));
  await p.pollOnce();
  assert.deepEqual(loaded, ["r"]);

  // A load still waiting for the G1000's own route as the flight is
  // left ends there.
  delete p.load;
  let own;
  p.ownLoaded = new Promise((resolve) => (own = resolve));
  const loading = p.load(LOAD_ROUTE, true);
  await settle();
  state(1);
  own();
  await loading;
  assert.match(scope.logged.log.join("\n"), /Aa - Bb not loaded: a new flight/);
});

// LOAD_ROUTE planned for VFR, its first leg due east: a course of 090.
const VFR_ROUTE = Object.assign({}, LOAD_ROUTE, { vfr: true });

/**
 * A G1000 of g1000 in an aircraft with an autopilot, its avionics on,
 * on the ground at the route's start unless values say otherwise,
 * SkyDemonConnect serving net's route, which takes the cockpit set-up's
 * key events, but those of o.ignores, or, with o.ignores true, the
 * altitude preselector's, its read back done at once, as are those of
 * the preselector after its key event, unless o.timers or o.clock has
 * the timers: { scope, p, sim, inserted, keys, all, net, dialog },
 * keys the altitudes the preselector's key event got, all every key
 * event's [event, value].
 */
async function withAutopilot(values, opts) {
  const o = opts || {};
  const net = {};
  const { dialog, views } = messageDialog();
  const timers = o.timers || (o.clock && o.clock.timers) || [2000, 500];
  const g = await g1000(
    Object.assign(
      { "AUTOPILOT AVAILABLE": 1, "ELECTRICAL AVIONICS BUS VOLTAGE": 28 },
      AT_START,
      values,
    ),
    Object.assign({ net, views }, o, { timers }),
  );
  return Object.assign(
    g,
    { net, dialog, timers },
    cockpitKeys(g.sim, o.ignores === true ? [ALT_KEY] : o.ignores || []),
  );
}

// The altitude preselector's key event.
const ALT_KEY = "K:AP_ALT_VAR_SET_ENGLISH";

// For pollFor: SkyDemonConnect doesn't answer.
const DOWN = {};

/**
 * Has p ask for route, and lets its load and what follows run: its block
 * times looked at before, as their timer has by a poll, see lookBlocks.
 */
async function pollFor(g, route) {
  g.net.fetch = () =>
    route === DOWN
      ? Promise.reject(new Error("down"))
      : Promise.resolve(answer(route));
  g.p.lookBlocks();
  await g.p.pollOnce();
  await g.p.loads;
  await settle();
}

test("firstLegLevel: the first leg's, else the route's, else none", () => {
  const { firstLegLevel } = plugin();
  const route = (leg, own) =>
    Object.assign(
      { points: [{ lat: 50, lon: 7 }, Object.assign({ lat: 51 }, leg)] },
      own,
    );
  assert.deepEqual(plain(firstLegLevel(route({ levelFt: 2500 }))), {
    feet: 2500,
    flightLevel: false,
  });
  assert.deepEqual(
    plain(
      firstLegLevel(
        route(
          { levelFt: 6500, flightLevel: true },
          { levelFt: 3000, flightLevel: false },
        ),
      ),
    ),
    { feet: 6500, flightLevel: true },
  );
  assert.deepEqual(
    plain(
      firstLegLevel(
        route({ levelFt: 0 }, { levelFt: 7500, flightLevel: true }),
      ),
    ),
    { feet: 7500, flightLevel: true },
  );
  assert.equal(firstLegLevel(route({}, {})), null);
  assert.equal(firstLegLevel({ points: [{}], levelFt: 0 }), null);
});

test("cockpit set-up, autopilot altitude: set at the route's start to its first leg's, once a flight, after the load", async () => {
  const g = await withAutopilot();
  await pollFor(g, VFR_ROUTE);
  assert.deepEqual(g.inserted, ["USD    VRP01"]);
  assert.deepEqual(g.keys, [3000]);
  assert.equal(
    g.scope.screen.textContent,
    "SkyDemonConnect: Cockpit set: ALT 3000, HDG 090",
  );
  // Said as news, not as a warning.
  assert.match(
    g.scope.logged.log.join("\n"),
    /Autopilot altitude 3,000 ft: the route's first leg/,
  );
  assert.doesNotMatch(g.scope.logged.error.join("\n"), /Autopilot altitude/);
  // Loaded again, e.g. after a search MSFS didn't answer: not set again,
  // so that what the pilot set since stays.
  g.sim["AUTOPILOT ALTITUDE LOCK VAR:1"] = 5000;
  g.p.lastId = null;
  await pollFor(g, VFR_ROUTE);
  assert.equal(g.inserted.length, 2);
  assert.deepEqual(g.keys, [3000]);
  assert.equal(g.scope.screen.textContent, "SkyDemonConnect: EDAA-EDBB loaded");

  // Nor for a new route at its start, of another file, which might
  // replace a clearance the pilot set.
  const next = Object.assign({}, VFR_ROUTE, {
    id: "r2",
    name: "Cc - Dd",
    points: VFR_ROUTE.points.map((pt, i) =>
      i === 1 ? Object.assign({}, pt, { levelFt: 4500 }) : pt,
    ),
  });
  await pollFor(g, next);
  assert.equal(g.inserted.length, 3);
  assert.deepEqual(g.keys, [3000]);

  // A new flight sets it again, as loaded by itself at its start there,
  // not as of the flight before.
  g.p.newFlight();
  askNow(g.p);
  ownLoad(g.scope, g.p);
  await g.p.loadNow(next);
  await settle();
  assert.deepEqual(g.keys, [3000]);
  await pollFor(g, next);
  assert.deepEqual(g.keys, [3000, 4500]);
  assert.equal(
    g.scope.screen.textContent,
    "SkyDemonConnect: Cockpit set: ALT 4500, HDG 090",
  );
});

test("cockpit set-up: a route saved again at its start sets again what it changed, not what the pilot changed since", async () => {
  const g = await withAutopilot();
  await pollFor(g, VFR_ROUTE);
  assert.deepEqual(g.keys, [3000]);
  // VFR_ROUTE saved again, minutes after, its first leg at feet.
  const again = (minutes, feet) =>
    Object.assign({}, VFR_ROUTE, {
      id: "r" + minutes,
      savedAt: (VFR_ROUTE.savedAt || 0) + minutes * 60000,
      points: VFR_ROUTE.points.map((pt, i) =>
        i === 1 ? Object.assign({}, pt, { levelFt: feet }) : pt,
      ),
    });

  await pollFor(g, again(1, 4500));
  assert.deepEqual(g.keys, [3000, 4500]);
  assert.equal(
    g.scope.screen.textContent,
    "SkyDemonConnect: Cockpit set again: ALT 4500",
  );
  assert.deepEqual(setupLines(g), [
    "Autopilot altitude 4,500 ft: the route's first leg, changed with the route",
  ]);
  assert.match(g.p.setupDone, /^Cockpit set again: ALT 4500\n/);

  // The pilot set the altitude since: it stays, which its line says.
  g.sim["AUTOPILOT ALTITUDE LOCK VAR:1"] = 6000;
  await pollFor(g, again(2, 5500));
  assert.deepEqual(g.keys, [3000, 4500]);
  assert.deepEqual(setupLines(g), [
    "ALT 6000 stays, not set to 5500: you changed it after the set-up",
  ]);

  // Once flown, nothing.
  g.sim["AUTOPILOT ALTITUDE LOCK VAR:1"] = 5500;
  g.p.seen.flew = true;
  await pollFor(g, again(3, 7500));
  assert.deepEqual(g.keys, [3000, 4500]);
});

test("cockpit set-up: one that fails once it started says so, not that it sets up", async () => {
  const g = await withAutopilot();
  g.p.setup.values = () => {
    throw new Error("broken");
  };
  await pollFor(g, VFR_ROUTE);
  assert.equal(g.p.setup.state, "Cockpit not set up: broken");
  assert.equal(g.p.setup.done, false);
  assert.match(g.scope.logged.error.join("\n"), /cockpit not set up: broken/);
});

test("cockpit set-up, autopilot altitude: LOAD over another's flight plan at the start sets it", async () => {
  const g = await withAutopilot();
  ownLoad(g.scope, g.p);
  // Loaded by another tool after the G1000's own.
  g.fms.legs.push(
    { leg: { type: 1, fixIcao: "AED    EDAA " } },
    { leg: { type: 1, fixIcao: "AED    EDBB " } },
  );
  await pollFor(g, VFR_ROUTE);
  assert.deepEqual(g.inserted, []);
  assert.deepEqual(g.keys, []);
  g.dialog.accepts[0](null, true);
  await g.p.loads;
  await settle();
  assert.deepEqual(g.inserted, ["USD    VRP01"]);
  assert.deepEqual(g.keys, [3000]);
});

test("cockpit set-up, autopilot altitude: not once the aircraft has flown, also back at the start, but in a turnaround", async () => {
  // Started in the air near the start: the route is asked about.
  const g = await withAutopilot(
    Object.assign({ "NUMBER OF ENGINES": 1, "ENG COMBUSTION:1": 1 }, AIRBORNE),
  );
  g.p.startedAt = 0;
  await pollFor(g, VFR_ROUTE);
  assert.deepEqual(g.inserted, []);
  // Flies, lands, and taxies back to the start.
  Object.assign(g.sim, { "GROUND VELOCITY": 90 });
  await pollFor(g, VFR_ROUTE);
  g.sim["PLANE LATITUDE"] = 50.1;
  await pollFor(g, VFR_ROUTE);
  Object.assign(g.sim, {
    "SIM ON GROUND": 1,
    "GROUND VELOCITY": 0,
    "PLANE LATITUDE": 50,
  });
  // A route saved there loads by itself, without the autopilot's
  // altitude while the engine runs, as do the next of a plan's: it
  // waits for a turnaround.
  const r2 = Object.assign({}, VFR_ROUTE, { id: "r2" });
  await pollFor(g, r2);
  assert.deepEqual(g.inserted, ["USD    VRP01"]);
  assert.deepEqual(g.keys, []);
  assert.equal(
    g.p.setup.state,
    "Cockpit not set up: waiting until the aircraft is parked with the engine stopped",
  );
  // Flown again, without one: given up, and SkyDemonConnect hears why.
  Object.assign(g.sim, { "SIM ON GROUND": 0, "GROUND VELOCITY": 90 });
  await pollFor(g, r2);
  g.sim["PLANE LATITUDE"] = 50.05;
  await pollFor(g, r2);
  assert.deepEqual(g.keys, []);
  assert.match(
    g.scope.logged.log.join("\n"),
    /cockpit not set up: the aircraft has flown/,
  );
  assert.equal(g.p.setup.waiting, null);
  assert.equal(g.p.setup.state, "Cockpit not set up: the aircraft has flown");
});

// The next route, from EDBB, where VFR_ROUTE ends, at 5500 ft, as of a
// plan with several landings, or one saved or imported there.
const TURN_ROUTE = Object.assign({}, NEXT_ROUTE, {
  vfr: true,
  points: [
    Object.assign({ ident: "EDBB" }, NEXT_ROUTE.points[0]),
    Object.assign({}, NEXT_ROUTE.points[1], { levelFt: 5500 }),
    NEXT_ROUTE.points[2],
  ],
});

/**
 * Has g's aircraft, its engine running, take off from where it is and fly
 * along lons, at 50° N, a minute between two polls, SkyDemonConnect
 * serving route: see flyToEnd.
 */
async function flyAlong(g, route, lons) {
  g.sim["ENG COMBUSTION:1"] = g.electric ? 0 : 1;
  Object.assign(g.sim, {
    "SIM ON GROUND": 0,
    "GROUND VELOCITY": 90,
    "PLANE ALT ABOVE GROUND": 1000,
  });
  // Lifting off near where it stands.
  g.sim["PLANE LONGITUDE"] += 0.01;
  g.later(3);
  await pollFor(g, route);
  for (const lon of lons) {
    g.sim["PLANE LONGITUDE"] = lon;
    g.later(60);
    await pollFor(g, route);
  }
}

/** Has g's aircraft land at lon, at 50° N, rolling out at gs kt. */
async function landAt(g, route, lon, gs = 40) {
  Object.assign(g.sim, {
    "SIM ON GROUND": 1,
    "GROUND VELOCITY": gs,
    "PLANE ALT ABOVE GROUND": 0,
    "PLANE LONGITUDE": lon,
  });
  g.later(60);
  await pollFor(g, route);
}

/**
 * Has g's aircraft, set up at route's start, its engine running, take
 * off, fly and land at 50° N 8° E, VFR_ROUTE's end, rolling out at 40 kt,
 * then slowed to taxiing, at 20 kt, as its polls see it, SkyDemonConnect
 * serving route all along, the sim's UTC moving on: g.later(s) moves it
 * on by s seconds, g.before is how many altitudes the set-up sent
 * before.
 */
async function flyToEnd(g, route) {
  await flyToTouch(g, route);
  g.sim["GROUND VELOCITY"] = 20;
  g.later(3);
  await pollFor(g, route);
  assert.equal(g.keys.length, g.before);
  return g;
}

/** flyToEnd, but only rolling out at 40 kt, as for a touch and go. */
async function flyToTouch(g, route) {
  g.later = (s) => {
    g.sim["E:ZULU TIME"] = (g.sim["E:ZULU TIME"] || 36000) + s;
  };
  g.before = g.keys.length;
  assert.ok(g.before > 0);
  g.sim["ENG COMBUSTION:1"] = g.electric ? 0 : 1;
  g.later(60);
  await pollFor(g, route);
  await flyAlong(g, route, [7.2, 7.5, 7.8]);
  assert.equal(g.p.seen.flew, true);
  await landAt(g, route, 8);
  assert.equal(g.keys.length, g.before);
  return g;
}

/**
 * withAutopilot's G1000, of one engine, running, set up at VFR_ROUTE's
 * start, landed at its end: see flyToEnd. opts as withAutopilot's.
 */
async function landedAtEnd(opts) {
  const g = await withAutopilot(
    {
      "NUMBER OF ENGINES": 1,
      "ENG COMBUSTION:1": 1,
    },
    opts,
  );
  await pollFor(g, VFR_ROUTE);
  return flyToEnd(g, VFR_ROUTE);
}

/** Has g's aircraft stand, on blocks after STAND_S, at the next polls. */
async function standOnBlocks(g, route) {
  g.sim["GROUND VELOCITY"] = 0;
  for (let i = 0; i < 3; i++) {
    g.later(3);
    await pollFor(g, route);
  }
}

/** Has g's aircraft stop its engine, at the next poll. */
async function engineOff(g, route) {
  g.sim["ENG COMBUSTION:1"] = 0;
  g.later(3);
  await pollFor(g, route);
}

// What the set-up says after a landing without a next route, see
// CockpitSetup.waitsForNext.
const WAITS_NEXT =
  "Cockpit set-up waits for the next flight\nSave its route in SkyDemon, or turn the avionics off and on";

/** The reasons g's plugin logged that it set nothing up as it landed. */
function notSetAfterLanding(g) {
  return g.scope.logged.log
    .map((l) => /: nothing set after the landing, (.*); waits for /.exec(l))
    .filter(Boolean)
    .map((m) => m[1]);
}

/**
 * Turns the avionics of g's aircraft, of withAutopilot, off, a poll later
 * on again, and has their power last, SkyDemonConnect answering with
 * route: after a landing without a next route, the airport where it stands
 * sets up then.
 */
async function avionicsAgain(g, route) {
  for (const volts of [0, 28, 28]) {
    g.sim["ELECTRICAL AVIONICS BUS VOLTAGE"] = volts;
    if (!g.timers.includes(5000)) {
      g.timers.push(5000);
    }
    g.later(3);
    await pollFor(g, route);
  }
}

// What the plugin logs as it sets up TURN_ROUTE in a turnaround.
const TURN_LOG =
  "[SkyDemonConnect] cockpit set-up for Aa - Bb: after the landing at EDBB, parked with the engine stopped";

/** How often g's plugin logged line. */
function loggedTimes(g, line) {
  return g.scope.logged.log.filter((l) => l === line).length;
}

test("cockpit set-up in a turnaround: the next route at its start sets up once on blocks with the engine stopped, once, as at a start", async () => {
  const g = await landedAtEnd();
  // Landed, it started over: what it said, and what the aircraft held,
  // are of the route flown; what it did stays said until a route comes.
  assert.equal(g.p.setup.state, "");
  assert.equal(g.p.setup.ownHeld.size, 0);
  assert.match(g.p.setupDone, /^Cockpit set: ALT 3000/);
  // The next route loads by itself at its start, but taxiing in it
  // waits, and so it does on blocks with the engine running.
  g.sim["GROUND VELOCITY"] = 10;
  await pollFor(g, TURN_ROUTE);
  assert.equal(g.p.setupDone, "");
  assert.equal(g.p.loadedPlan.id, "r2");
  assert.equal(g.keys.length, g.before);
  assert.equal(g.p.setup.state, "Cockpit not set up: taxiing");
  await standOnBlocks(g, TURN_ROUTE);
  assert.equal(g.keys.length, g.before);
  assert.equal(
    g.p.setup.state,
    "Cockpit not set up: waiting until the aircraft is parked with the engine stopped",
  );
  assert.equal(g.p.blocks.ground.turned, false);
  assert.equal(loggedTimes(g, TURN_LOG), 0);
  // The engine stopped: set up, as at the flight's start, and said so.
  await engineOff(g, TURN_ROUTE);
  assert.deepEqual(g.keys.slice(g.before), [5500]);
  assert.equal(loggedTimes(g, TURN_LOG), 1);
  assert.ok(
    g.scope.logged.log.includes(
      "[SkyDemonConnect] cockpit set-up for Aa - Bb: after the landing at EDBB, parked with the engine stopped",
    ),
  );
  assert.match(g.p.setupDone, /^Cockpit set: ALT 5500/);
  // By the route waiting, not again as one that came before.
  assert.ok(
    !g.scope.logged.log.some((l) => l.includes("set up in the turnaround")),
  );
  // Once: neither the polls after it, nor the same route again.
  for (let i = 0; i < 3; i++) {
    g.later(3);
    await pollFor(g, TURN_ROUTE);
  }
  assert.deepEqual(g.keys.slice(g.before), [5500]);
  assert.equal(loggedTimes(g, TURN_LOG), 1);

  // The engine started, taxiing out and off: nothing more.
  g.sim["ENG COMBUSTION:1"] = 1;
  g.later(60);
  await pollFor(g, TURN_ROUTE);
  assert.equal(g.p.setupFlew(), false);
  await flyAlong(g, TURN_ROUTE, [8.2, 8.5]);
  assert.equal(g.p.blocks.ground, null);
  assert.equal(g.p.setupFlew(), true);
  assert.deepEqual(g.keys.slice(g.before), [5500]);
});

test("cockpit set-up in a turnaround: the route just flown, starting elsewhere, isn't set up, the airport where the aircraft stands is, once the avionics are on again; one that comes while the engine runs waits until it stops", async () => {
  const g = await landedAtEnd();
  await standOnBlocks(g, VFR_ROUTE);
  // On blocks, the engine running: the next route comes, and waits.
  assert.notEqual(g.p.blocks.times.onBlocks, null);
  g.later(3);
  await pollFor(g, TURN_ROUTE);
  assert.equal(g.p.loadedPlan.id, "r2");
  assert.equal(g.p.setup.waiting.route.id, "r2");
  assert.equal(g.keys.length, g.before);
  // Gone again, for the route just flown: on blocks with the engine
  // stopped, it is no route for the next flight, as it doesn't start
  // here: nothing sets up, and once the avionics are on again the airport
  // where the aircraft stands, nothing of a route's.
  g.later(3);
  await pollFor(g, VFR_ROUTE);
  await engineOff(g, VFR_ROUTE);
  for (let i = 0; i < 2; i++) {
    g.later(3);
    await pollFor(g, VFR_ROUTE);
  }
  assert.equal(g.p.blocks.ground.turned, true);
  assert.equal(g.p.setupFlew(), false);
  assert.equal(g.keys.length, g.before);
  assert.equal(g.p.elsewhere, VFR_ROUTE.id);
  assert.equal(g.p.setup.setupRoute, null);
  assert.equal(g.p.setup.state, WAITS_NEXT);
  assert.deepEqual(notSetAfterLanding(g), [
    "your newest route starts 39 NM away",
  ]);
  // Which the EFB app is told, not what the flight before set up.
  assert.equal(g.p.setupDone, "");
  assert.match(g.p.pollUrl(), /&setupState=Cockpit%20set-up%20waits%20for/);
  await avionicsAgain(g, VFR_ROUTE);
  assert.equal(g.keys.length, g.before);
  assert.equal(g.p.setup.setupRoute.id, "airport:EDBB");
  assert.match(
    g.p.setupDone,
    /\nFor EDBB, without a route: after the landing, the avionics on again\n/,
  );
  assert.ok(
    shown.has(
      "SkyDemonConnect: EDAA-EDBB flown. Next: save a route in SkyDemon",
    ),
  );
  // Looked at once a turnaround: a route there later comes as at a start.
  assert.equal(g.p.setup.rearms(g.p.blocks, TURN_ROUTE, false), false);
  // Where it was decided: a move of 6 NM from the stand is one.
  g.sim["PLANE LATITUDE"] = 50.1;
  g.later(3);
  await pollFor(g, VFR_ROUTE);
  assert.ok(g.scope.logged.log.some((l) => l.includes("moved on the ground")));
});

test("cockpit set-up in a turnaround: the newest route starting elsewhere, e.g. a diversion asked about in flight, isn't asked about again", async () => {
  const g = await withAutopilot({
    "NUMBER OF ENGINES": 1,
    "ENG COMBUSTION:1": 1,
  });
  await pollFor(g, VFR_ROUTE);
  g.later = (s) => {
    g.sim["E:ZULU TIME"] = (g.sim["E:ZULU TIME"] || 36000) + s;
  };
  g.before = g.keys.length;
  g.p.startedAt = 0;
  await flyAlong(g, VFR_ROUTE, [7.2, 7.5]);
  const away = Object.assign({}, TURN_ROUTE, {
    id: "w",
    points: [{ lat: 51, lon: 8 }, TURN_ROUTE.points[2]],
  });
  await pollFor(g, away);
  assert.equal(g.dialog.accepts.length, 1);
  await flyAlong(g, away, [7.8]);
  await landAt(g, away, 8);
  await standOnBlocks(g, away);
  await engineOff(g, away);
  g.later(3);
  await pollFor(g, away);
  assert.equal(g.p.setupFlew(), false);
  assert.equal(g.dialog.accepts.length, 1);
  assert.equal(g.keys.length, g.before);
});

test("cockpit set-up in a turnaround: a route that comes as the engine stops, loading at its start, loads once", async () => {
  const g = await landedAtEnd();
  await standOnBlocks(g, VFR_ROUTE);
  g.sim["ENG COMBUSTION:1"] = 0;
  g.later(3);
  await pollFor(g, TURN_ROUTE);
  for (let i = 0; i < 2; i++) {
    g.later(3);
    await pollFor(g, TURN_ROUTE);
  }
  assert.deepEqual(g.keys.slice(g.before), [5500]);
  // At EDBB, as at EDAA before it.
  const loads = g.scope.logged.log.filter((l) =>
    l.includes("loaded by itself, at its start, the aircraft at 50.0000, 8"),
  );
  assert.equal(loads.length, 1);
});

test("cockpit set-up in a turnaround: says the engines of an aircraft of more, and what it waits for of one whose engines never ran", async () => {
  const g = await landedAtEnd();
  g.sim["GROUND VELOCITY"] = 0;
  g.sim["NUMBER OF ENGINES"] = 2;
  assert.equal(
    g.p.setupFlew(),
    "waiting until the aircraft is parked with the engines stopped",
  );
  g.p.blocks.ran = false;
  assert.equal(
    g.p.setupFlew(),
    "waiting until the aircraft is parked for 30 s with the parking brake set, or for 5 min",
  );
});

// A circuit from EDAA back to EDAA, at 2000 ft.
const CIRCUIT = Object.assign({}, VFR_ROUTE, {
  id: "c",
  points: [
    VFR_ROUTE.points[0],
    { lat: 50, lon: 7.5, type: "ReportingPoint", levelFt: 2000 },
    VFR_ROUTE.points[0],
  ],
});

test("cockpit set-up in a turnaround: the route just flown, starting where it landed, e.g. a circuit, isn't set up again", async () => {
  const g = await withAutopilot({
    "NUMBER OF ENGINES": 1,
    "ENG COMBUSTION:1": 1,
  });
  await pollFor(g, CIRCUIT);
  g.later = (s) => {
    g.sim["E:ZULU TIME"] = (g.sim["E:ZULU TIME"] || 36000) + s;
  };
  const before = g.keys.length;
  assert.deepEqual(g.keys, [2000]);
  await flyAlong(g, CIRCUIT, [7.2, 7.4, 7.2]);
  await landAt(g, CIRCUIT, 7);
  await standOnBlocks(g, CIRCUIT);
  await engineOff(g, CIRCUIT);
  g.later(3);
  await pollFor(g, CIRCUIT);
  assert.equal(g.p.setupFlew(), false);
  assert.equal(g.keys.length, before);
  // Nor another route from there, from where the leg began.
  g.later(3);
  const other = Object.assign({}, VFR_ROUTE, { id: "r9" });
  await pollFor(g, other);
  assert.deepEqual(g.keys, [2000]);
  // The airport's, at once, then it.
  assert.equal(g.p.setup.setupRoute.id, "airport:EDAA");
  g.later(3);
  await pollFor(g, other);
  // Said as left alone, and which tap sets it up.
  assert.equal(
    g.p.setup.state,
    "Cockpit left as it is: Aa - Bb starts near where the aircraft took off. Tap Set up the cockpit now to set it up",
  );
  assert.equal(g.p.setup.waiting, null);
});

test("cockpit set-up in a turnaround: a flight SkyDemonConnect didn't answer in isn't taken for a move on the ground: the turnaround after it decides as any, and a circuit's route isn't set up", async () => {
  const g = await withAutopilot({
    "NUMBER OF ENGINES": 1,
    "ENG COMBUSTION:1": 1,
  });
  await pollFor(g, VFR_ROUTE);
  g.later = (s) => {
    g.sim["E:ZULU TIME"] = (g.sim["E:ZULU TIME"] || 36000) + s;
  };
  const keys = g.keys.length;
  // To EDBB, a turnaround there, and a circuit back to it and another.
  for (const lons of [
    [7.2, 7.5, 7.8],
    [8.1, 8.05],
  ]) {
    await flyAlong(g, DOWN, lons);
    await landAt(g, DOWN, 8);
    await standOnBlocks(g, DOWN);
    await engineOff(g, DOWN);
    assert.equal(g.p.setupFlew(), false);
  }
  assert.equal(g.p.decidedPos, null);
  // Not one of a plan with several landings that follows the route flown.
  const circuit = Object.assign({}, TURN_ROUTE, { follows: "" });
  for (let i = 0; i < 3; i++) {
    g.later(3);
    await pollFor(g, circuit);
  }
  assert.ok(!g.scope.logged.log.some((l) => l.includes("moved on the ground")));
  assert.equal(g.p.setup.flewFrom(circuit), true);
  assert.equal(g.keys.length, keys);
});

test("cockpit set-up in a turnaround: the next route of a plan handed out after the circuits flown sets up from the same airfield, but not once flown itself", async () => {
  const g = await withAutopilot({
    "NUMBER OF ENGINES": 1,
    "ENG COMBUSTION:1": 1,
  });
  await pollFor(g, CIRCUIT);
  g.later = (s) => {
    g.sim["E:ZULU TIME"] = (g.sim["E:ZULU TIME"] || 36000) + s;
  };
  assert.deepEqual(g.keys, [2000]);
  await flyAlong(g, CIRCUIT, [7.2, 7.4, 7.2]);
  await landAt(g, CIRCUIT, 7);
  // The plan's second route, more circuits at 2500 ft, handed out after
  // the first, as SkyDemonConnect does once the aircraft stopped.
  const next = Object.assign({}, CIRCUIT, {
    id: "c2",
    follows: CIRCUIT.id,
    points: [
      CIRCUIT.points[0],
      Object.assign({}, CIRCUIT.points[1], { levelFt: 2500 }),
      CIRCUIT.points[0],
    ],
  });
  await standOnBlocks(g, next);
  await engineOff(g, next);
  g.later(3);
  await pollFor(g, next);
  assert.deepEqual(g.keys, [2000, 2500]);
  assert.match(g.p.setupDone, /^Cockpit set: ALT 2500/);

  // Flown itself, and served still after its landing: the route just
  // flown, not set up again.
  await flyAlong(g, next, [7.2, 7.4, 7.2]);
  await landAt(g, next, 7);
  await standOnBlocks(g, next);
  await engineOff(g, next);
  g.later(3);
  await pollFor(g, next);
  assert.deepEqual(g.keys, [2000, 2500]);
  assert.equal(g.p.setup.waiting, null);
});

test("cockpit set-up in a turnaround: of two routes come at the stand, the newest sets up, as at a start", async () => {
  const g = await landedAtEnd();
  await standOnBlocks(g, TURN_ROUTE);
  assert.equal(g.p.setup.waiting.route.id, "r2");
  // Another saved there, as the engine still runs: it waits instead.
  // By the sim's code of its airport, its point without an ident.
  const other = Object.assign({}, TURN_ROUTE, {
    id: "r3",
    name: "Bb - Cc",
    airports: ["EDBX", "EDCC"],
    points: [
      NEXT_ROUTE.points[0],
      Object.assign({}, TURN_ROUTE.points[1], { levelFt: 6500 }),
      TURN_ROUTE.points[2],
    ],
  });
  g.later(3);
  await pollFor(g, other);
  assert.equal(g.p.setup.waiting.route.id, "r3");
  await engineOff(g, other);
  assert.deepEqual(g.keys.slice(g.before), [6500]);
  assert.ok(
    g.scope.logged.log.includes(
      "[SkyDemonConnect] cockpit set-up for Bb - Cc: after the landing at EDBX, parked with the engine stopped",
    ),
  );
  // Then another at the stand sets again what it changed, as at a start.
  g.later(3);
  await pollFor(g, TURN_ROUTE);
  assert.deepEqual(g.keys.slice(g.before), [6500, 5500]);
  assert.match(g.p.setupDone, /^Cockpit set again: ALT 5500/);
  // So does one saved again.
  g.later(3);
  await pollFor(
    g,
    Object.assign({}, other, {
      id: "r4",
      savedAt: other.savedAt + 60000,
      points: [
        other.points[0],
        Object.assign({}, other.points[1], { levelFt: 7500 }),
        other.points[2],
      ],
    }),
  );
  assert.deepEqual(g.keys.slice(g.before), [6500, 5500, 7500]);
  assert.match(g.p.setupDone, /^Cockpit set again: ALT 7500/);
});

test("cockpit set-up: a route picked again after one from elsewhere sets again what it changes, whose set again waited as the other came", async () => {
  // Rolling, or with the set-up's switch off meanwhile.
  for (const off of [false, true]) {
    const g = await withAutopilot();
    const served = (id, points, savedAt) =>
      Object.assign({}, VFR_ROUTE, {
        id,
        points,
        savedAt,
        picked: true,
        cockpitSetup: !off,
      });
    await pollFor(g, VFR_ROUTE);
    assert.deepEqual(g.keys, [3000]);
    const same = VFR_ROUTE.points.map((p, i) =>
      i === 1 ? Object.assign({}, p, { levelFt: 4500 }) : p,
    );
    if (!off) {
      g.sim["GROUND VELOCITY"] = 8;
    }
    await pollFor(g, served("b", same, 100));
    assert.equal(g.p.loadedPlan.id, "b");
    await pollFor(g, served("c", TURN_ROUTE.points, 200));
    await pollFor(g, served("b", same, 300));
    assert.equal(g.p.loadedPlan.id, "b");
    assert.deepEqual(g.keys, [3000]);
    g.sim["GROUND VELOCITY"] = 0;
    const last = Object.assign(served("b", same, 300), { cockpitSetup: true });
    await pollFor(g, last);
    await pollFor(g, last);
    assert.deepEqual(g.keys, [3000, 4500]);
  }
});

test("cockpit set-up in a turnaround: a route saved in flight for the next leg, not loaded, loads by itself at its start then and sets up", async () => {
  const g = await withAutopilot({
    "NUMBER OF ENGINES": 1,
    "ENG COMBUSTION:1": 1,
  });
  await pollFor(g, VFR_ROUTE);
  g.later = (s) => {
    g.sim["E:ZULU TIME"] = (g.sim["E:ZULU TIME"] || 36000) + s;
  };
  g.before = g.keys.length;
  // Saved during the flight, as the routes below are.
  g.p.startedAt = 0;
  await flyAlong(g, VFR_ROUTE, [7.2, 7.5]);
  // Saved in flight: asked about, not loaded.
  await pollFor(g, TURN_ROUTE);
  assert.equal(g.dialog.accepts.length, 1);
  assert.equal(g.p.loadedPlan.id, "r");
  await flyAlong(g, TURN_ROUTE, [7.8]);
  await landAt(g, TURN_ROUTE, 8);
  await standOnBlocks(g, TURN_ROUTE);
  assert.equal(g.keys.length, g.before);
  await engineOff(g, TURN_ROUTE);
  assert.equal(g.p.loadedPlan.id, "r2");
  assert.deepEqual(g.keys.slice(g.before), [5500]);
  for (let i = 0; i < 2; i++) {
    g.later(3);
    await pollFor(g, TURN_ROUTE);
  }
  assert.deepEqual(g.keys.slice(g.before), [5500]);
});

/**
 * withAutopilot's G1000, of one engine, running, set up at VFR_ROUTE's
 * start, which then flies, has route saved in flight and loaded with
 * LOAD, and lands at lon, standing on blocks there, the engine running.
 */
async function loadedInFlight(route, lon) {
  const g = await withAutopilot({
    "NUMBER OF ENGINES": 1,
    "ENG COMBUSTION:1": 1,
  });
  await pollFor(g, VFR_ROUTE);
  g.later = (s) => {
    g.sim["E:ZULU TIME"] = (g.sim["E:ZULU TIME"] || 36000) + s;
  };
  g.before = g.keys.length;
  // Saved during the flight, as route is.
  g.p.startedAt = 0;
  await flyAlong(g, VFR_ROUTE, [7.2, 7.5]);
  await pollFor(g, route);
  g.dialog.accepts[0](null, true);
  await g.p.loads;
  await settle();
  assert.equal(g.p.loadedPlan.id, route.id);
  g.inserts = g.inserted.length;
  await flyAlong(g, route, [lon > 7.5 ? 7.8 : 7.2]);
  await landAt(g, route, lon);
  await standOnBlocks(g, route);
  return g;
}

// The plugin's log of a route set up in a turnaround by its load.
const AS_LOADED = "set up in the turnaround, as loaded before";

test("cockpit set-up in a turnaround: a route loaded with LOAD in flight sets up by its load, not loaded again, saying anew what it does", async () => {
  const g = await loadedInFlight(TURN_ROUTE, 8);
  const before = g.p.setupDone;
  assert.match(before, /^Cockpit set: ALT 3000/);
  // Waiting for the avionics' power, it tells what it does, not what it
  // did for the route before.
  g.sim["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
  g.p.fuelLine =
    "G1000 fuel totalizer set to 1.0 gal: the fuel on board changed on the ground";
  await engineOff(g, TURN_ROUTE);
  assert.ok(g.scope.logged.log.some((l) => l.includes(AS_LOADED)));
  assert.equal(g.p.setupDone, "");
  assert.equal(g.p.fuelLine, "");
  assert.match(
    g.p.setup.state,
    /^Cockpit set-up waits for the avionics' power\nFor Aa - Bb: after the landing at EDBB, parked with the engine stopped\nPower: /,
  );
  assert.match(g.p.pollUrl(), /&setupState=Cockpit%20set-up%20waits/);
  g.sim["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  g.p.setup.stable = true;
  g.later(3);
  await pollFor(g, TURN_ROUTE);
  assert.deepEqual(g.keys.slice(g.before), [5500]);
  assert.equal(g.inserted.length, g.inserts);
  assert.match(g.p.setupDone, /^Cockpit set: ALT 5500/);
});

test("cockpit set-up in a turnaround: a route loaded with LOAD in flight whose flight plan changed since, or another loaded since, is offered again, as at a start", async () => {
  // The pilot added a waypoint: asked about, as another's plan, and set
  // up once loaded.
  const g = await loadedInFlight(TURN_ROUTE, 8);
  g.fms.legs.push({ leg: { type: 1, fixIcao: "USD    OWN01" } });
  const asked = g.dialog.accepts.length;
  await engineOff(g, TURN_ROUTE);
  assert.ok(!g.scope.logged.log.some((l) => l.includes(AS_LOADED)));
  assert.equal(g.dialog.accepts.length, asked + 1);
  assert.equal(g.keys.length, g.before);
  g.dialog.accepts[asked](null, true);
  await g.p.loads;
  await settle();
  assert.deepEqual(g.keys.slice(g.before), [5500]);

  // The plan kept of another route: loaded again by itself.
  const h = await loadedInFlight(TURN_ROUTE, 8);
  h.p.loaded = Object.assign({}, h.p.loaded, { route: VFR_ROUTE });
  await engineOff(h, TURN_ROUTE);
  assert.ok(!h.scope.logged.log.some((l) => l.includes(AS_LOADED)));
  assert.ok(h.inserted.length > h.inserts);
  assert.deepEqual(h.keys.slice(h.before), [5500]);
});

test("cockpit set-up in a turnaround: a circuit loaded with LOAD in flight, back where the leg began, isn't set up", async () => {
  const g = await loadedInFlight(CIRCUIT, 7);
  await engineOff(g, CIRCUIT);
  for (let i = 0; i < 2; i++) {
    g.later(3);
    await pollFor(g, CIRCUIT);
  }
  assert.equal(g.p.setupFlew(), false);
  assert.equal(g.keys.length, g.before);
  assert.equal(g.inserted.length, g.inserts);
  assert.ok(!g.scope.logged.log.some((l) => l.includes(AS_LOADED)));
});

test("cockpit set-up in a turnaround: the next route of a plan handed out after a circuit loaded with LOAD in flight sets up from the same airfield", async () => {
  const g = await loadedInFlight(CIRCUIT, 7);
  // Handed out after the circuit flown, not after the route set up at the
  // start.
  const next = Object.assign({}, VFR_ROUTE, { id: "r2", follows: CIRCUIT.id });
  g.later(3);
  await pollFor(g, next);
  await engineOff(g, next);
  for (let i = 0; i < 2; i++) {
    g.later(3);
    await pollFor(g, next);
  }
  assert.equal(g.p.setupFlew(), false);
  assert.equal(g.keys.length, g.before + 1);
  assert.doesNotMatch(g.p.setup.state, /^Cockpit left as it is: /);
});

test("a takeoff after a stand on blocks with the engine running decides anew which route counts, by where the aircraft lifted off, as the EFB app does", async () => {
  const g = await landedAtEnd();
  await standOnBlocks(g, VFR_ROUTE);
  // Two minutes and more there, the engine running.
  g.later(130);
  await pollFor(g, VFR_ROUTE);
  g.sim["GROUND VELOCITY"] = 10;
  g.later(3);
  await pollFor(g, VFR_ROUTE);
  assert.equal(g.p.elsewhere, null);
  await flyAlong(g, VFR_ROUTE, [8.2]);
  assert.ok(
    g.scope.logged.log.includes(
      "[SkyDemonConnect] taken off after a stand on blocks with the engine running, a new flight: no route for it",
    ),
  );
  // The route just flown starts at EDAA: no route for the flight from
  // EDBB, its destination not preset, how far from the takeoff said.
  assert.equal(g.p.elsewhere, VFR_ROUTE.id);
  assert.equal(g.p.liftPending, false);
  assert.ok(
    shown.has(
      "SkyDemonConnect: No route for this flight: EDAA-EDBB, 39 NM from takeoff",
    ),
  );
  assert.equal(g.keys.length, g.before);

  // A circuit, which starts where the aircraft lifted off: it counts.
  const c = await withAutopilot({
    "NUMBER OF ENGINES": 1,
    "ENG COMBUSTION:1": 1,
  });
  await pollFor(c, CIRCUIT);
  c.later = (s) => {
    c.sim["E:ZULU TIME"] = (c.sim["E:ZULU TIME"] || 36000) + s;
  };
  await flyAlong(c, CIRCUIT, [7.2, 7.4, 7.2]);
  await landAt(c, CIRCUIT, 7);
  await standOnBlocks(c, CIRCUIT);
  c.later(130);
  await pollFor(c, CIRCUIT);
  c.sim["GROUND VELOCITY"] = 10;
  c.later(3);
  await pollFor(c, CIRCUIT);
  await flyAlong(c, CIRCUIT, [7.2]);
  assert.ok(
    c.scope.logged.log.some((l) => /a new flight: .+ counts for it$/.test(l)),
  );
  assert.equal(c.p.elsewhere, null);
});

/**
 * Timers as withAutopilot's, which fire the read backs on their own, but
 * keep the block times' timers, of BLOCKS_MS, in looks, until fired: see
 * secondsOn. timers has the delays that fire so. avionicsAgain adds that
 * of the avionics' power lasting, not before, as NAME_MS is as long and
 * would end a poll's wait for the airports of a route's name.
 */
function blocksClock() {
  const k = {
    timers: [500, 2000],
    /** @type {(() => void)[]} */
    looks: [],
    setTimeout: (fn, ms) => {
      if (ms === 1000) {
        k.looks.push(fn);
        return null;
      }
      return k.timers.includes(ms) ? setImmediate(fn) : null;
    },
    clearTimeout: (t) => t && clearImmediate(t),
  };
  return k;
}

/**
 * Has n seconds of the sim's UTC pass for g's plugin between two polls:
 * each second its block times' timer, kept in k of blocksClock, fires,
 * as the sim's would, and looks, see lookBlocks.
 */
function secondsOn(g, k, n) {
  for (let i = 0; i < n; i++) {
    g.later(1);
    for (const look of k.looks.splice(0)) {
      look();
    }
  }
}

test("block times: a timer of its own looks at the aircraft every second, as the EFB app's pilot log, in a flight only, also after a look that fails", async () => {
  const k = blocksClock();
  let state = 3;
  const sdk = {
    GameState: { ingame: 3, mainmenu: 1 },
    GameStateProvider: {
      get: () => ({
        get: () => state,
        sub: () => ({ destroy: () => {} }),
      }),
    },
  };
  const g = await g1000(AT_START, { clock: k, sdk });
  const blocks = g.p.blocks;
  const fire = () => {
    assert.equal(k.looks.length, 1);
    /** @type {() => void} */ (k.looks.shift())();
  };
  // One timer, from the install on, set anew by each look.
  assert.equal(blocks.prev, null);
  fire();
  assert.equal(blocks.prev.onGround, true);
  // Not between flights: the look before's stays.
  state = 1;
  g.sim["SIM ON GROUND"] = 0;
  fire();
  assert.equal(blocks.prev.onGround, true);
  state = 3;
  fire();
  assert.equal(blocks.prev.onGround, false);
  // A look that throws still has the timer go on.
  blocks.lookNow = () => {
    throw new Error("broken");
  };
  assert.throws(() => fire(), /broken/);
  assert.equal(k.looks.length, 1);

  // As often as the EFB app's pilot log looks.
  const efb = load(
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
    ["TICK_MS"],
  );
  assert.equal(g.scope.BLOCKS_MS, 1000);
  assert.equal(g.scope.BLOCKS_MS, efb.TICK_MS);
});

test("block times: a poll itself doesn't look at the aircraft, only the timer does, so that the route plugin and the EFB app look at the same instants", async () => {
  const k = blocksClock();
  const net = {};
  const g = await g1000(AT_START, { clock: k, net });
  const blocks = g.p.blocks;
  const fire = () => /** @type {() => void} */ (k.looks.shift())();
  // The timer's look: the engine off.
  fire();
  assert.equal(blocks.prev.running, false);
  // Started since: a poll, which gets its route, leaves the block times
  // as that look had them. The timer's next look takes it.
  g.sim["ENG COMBUSTION:1"] = 1;
  net.fetch = () => Promise.resolve(answer(LOAD_ROUTE));
  await g.p.pollOnce();
  assert.equal(g.p.lastId, LOAD_ROUTE.id);
  assert.equal(blocks.prev.running, false);
  fire();
  assert.equal(blocks.prev.running, true);
});

test("a short roll between two polls splits a stand on blocks with the engine running, as for the EFB app: the takeoff after it starts no new flight, and the route still counts", async () => {
  const k = blocksClock();
  const g = await landedAtEnd({ clock: k });
  await standOnBlocks(g, VFR_ROUTE);
  // 100 s there, the engine running.
  g.later(100);
  await pollFor(g, VFR_ROUTE);
  // A roll forward at 6 kt for two seconds, as in a queue at the holding
  // point, then still again, all between two polls: the looks of each
  // second see it, one with each poll wouldn't.
  g.sim["GROUND VELOCITY"] = 6;
  secondsOn(g, k, 2);
  g.sim["GROUND VELOCITY"] = 0;
  secondsOn(g, k, 1);
  await pollFor(g, VFR_ROUTE);
  // Another 100 s, then off: two stands of less than two minutes each.
  g.later(100);
  await pollFor(g, VFR_ROUTE);
  g.sim["GROUND VELOCITY"] = 10;
  g.later(3);
  await pollFor(g, VFR_ROUTE);
  await flyAlong(g, VFR_ROUTE, [8.2]);
  assert.equal(g.p.blocks.flightTakeoff, 0);
  assert.equal(g.p.liftPending, false);
  assert.equal(g.p.elsewhere, null);
  assert.ok(
    !g.scope.logged.log.some(
      (l) =>
        l.includes("taken off after a stand") ||
        l.includes("No route for this flight"),
    ),
  );
});

test("a stand of two minutes on blocks with the engine running, looked at every second, still makes the takeoff a new flight: told between two polls, decided with the next answer", async () => {
  const k = blocksClock();
  const date = { now: 1000 };
  const g = await landedAtEnd({ clock: k, date });
  await standOnBlocks(g, VFR_ROUTE);
  // Two minutes and more there, the engine running, no roll between.
  secondsOn(g, k, 130);
  await pollFor(g, VFR_ROUTE);
  assert.equal(g.p.elsewhere, null);
  // Taxiing out and off, between two polls.
  g.sim["GROUND VELOCITY"] = 10;
  secondsOn(g, k, 3);
  Object.assign(g.sim, {
    "SIM ON GROUND": 0,
    "GROUND VELOCITY": 90,
    "PLANE ALT ABOVE GROUND": 1000,
  });
  g.sim["PLANE LONGITUDE"] += 0.01;
  date.now = 200000;
  secondsOn(g, k, 1);
  // Told by the look of that second; decided with the next answer.
  assert.equal(g.p.blocks.flightTakeoff, 1);
  assert.equal(g.p.liftPending, true);
  assert.equal(g.p.liftedAt, 200000);
  assert.equal(g.p.elsewhere, null);
  assert.ok(
    !g.scope.logged.log.some((l) => l.includes("taken off after a stand")),
  );
  g.later(1);
  await pollFor(g, VFR_ROUTE);
  assert.equal(g.p.liftPending, false);
  assert.equal(g.p.elsewhere, VFR_ROUTE.id);
  assert.ok(
    g.scope.logged.log.includes(
      "[SkyDemonConnect] taken off after a stand on blocks with the engine running, a new flight: no route for it",
    ),
  );
});

test("cockpit set-up in a turnaround: a route loaded with LOAD on the roll-out, the landing told between two polls, isn't taken for the route flown, and sets up", async () => {
  const k = blocksClock();
  const g = await withAutopilot(
    { "NUMBER OF ENGINES": 1, "ENG COMBUSTION:1": 1 },
    { clock: k },
  );
  await pollFor(g, CIRCUIT);
  g.later = (s) => {
    g.sim["E:ZULU TIME"] = (g.sim["E:ZULU TIME"] || 36000) + s;
  };
  g.before = g.keys.length;
  // Saved during the flight, as the next flight's route is.
  g.p.startedAt = 0;
  // Taxied to a runway east of the aerodrome's position, where both
  // routes start: lifted off 0.044° from it, 1.7 NM.
  g.sim["PLANE LONGITUDE"] = 7.034;
  await flyAlong(g, CIRCUIT, [7.2, 7.4]);
  // The next flight's route, from EDAA too, saved in flight: asked
  // about, and not answered before the landing.
  const next = Object.assign({}, VFR_ROUTE, { id: "n" });
  g.sim["PLANE LONGITUDE"] = 7.2;
  g.later(60);
  await pollFor(g, next);
  assert.equal(g.dialog.accepts.length, 1);
  // Landed at EDAA and slowed to taxiing, between two polls: the looks
  // of each second tell the landing, which the set-up hasn't taken yet.
  Object.assign(g.sim, {
    "SIM ON GROUND": 1,
    "GROUND VELOCITY": 40,
    "PLANE ALT ABOVE GROUND": 0,
    "PLANE LONGITUDE": 7,
  });
  secondsOn(g, k, 1);
  g.sim["GROUND VELOCITY"] = 20;
  secondsOn(g, k, 1);
  assert.equal(g.p.blocks.ground.stayed, true);
  assert.equal(g.p.setup.landing, 0);
  // LOAD, before the next poll: the load takes the landing first, so
  // that the circuit is the route flown to it, not the route it loads.
  g.dialog.accepts[0](null, true);
  await g.p.loads;
  await settle();
  assert.equal(g.p.loadedPlan.id, "n");
  assert.equal(g.p.setup.landing, 1);
  assert.equal(g.p.setup.legRoute, CIRCUIT.id);
  // The route loaded starts farther than 1 NM from the lift-off, and
  // wasn't flown: the turnaround sets it up, not the airport alone.
  await standOnBlocks(g, next);
  await engineOff(g, next);
  for (let i = 0; i < 2; i++) {
    g.later(3);
    await pollFor(g, next);
  }
  assert.equal(g.p.setupFlew(), false);
  assert.ok(g.scope.logged.log.some((l) => l.includes(AS_LOADED)));
  assert.equal(g.p.setup.setupRoute.id, "n");
  assert.deepEqual(g.keys.slice(g.before), [3000]);
});

test("a takeoff after a stand on blocks with the engine running is decided with the first answer that tells, not one while SkyDemonConnect tells nothing yet", async () => {
  const g = await landedAtEnd();
  await standOnBlocks(g, VFR_ROUTE);
  g.later(130);
  await pollFor(g, VFR_ROUTE);
  g.sim["GROUND VELOCITY"] = 10;
  g.later(3);
  await pollFor(g, VFR_ROUTE);
  // Lifting off, as SkyDemonConnect tells nothing yet.
  Object.assign(g.sim, {
    "SIM ON GROUND": 0,
    "GROUND VELOCITY": 90,
    "PLANE ALT ABOVE GROUND": 1000,
  });
  g.sim["PLANE LONGITUDE"] += 0.01;
  g.later(3);
  await pollWithout(g, "SkyDemon's routes are still being read");
  assert.equal(g.p.liftPending, true);
  assert.ok(
    !g.scope.logged.log.some((l) => l.includes("taken off after a stand")),
  );
  // The route just flown comes: no route for this flight.
  g.sim["PLANE LONGITUDE"] = 8.2;
  g.later(60);
  await pollFor(g, VFR_ROUTE);
  assert.equal(g.p.liftPending, false);
  assert.ok(
    g.scope.logged.log.includes(
      "[SkyDemonConnect] taken off after a stand on blocks with the engine running, a new flight: no route for it",
    ),
  );
  assert.equal(g.p.elsewhere, VFR_ROUTE.id);
});

test("a takeoff after a stand on blocks with the engine running: the newest route, no route at the flight's start, counts where it starts where the aircraft lifted off", async () => {
  // TURN_ROUTE, saved before the flight, starts at EDBB: no route for
  // the flight from EDAA.
  const g = await withAutopilot({
    "NUMBER OF ENGINES": 1,
    "ENG COMBUSTION:1": 1,
  });
  g.later = (s) => {
    g.sim["E:ZULU TIME"] = (g.sim["E:ZULU TIME"] || 36000) + s;
  };
  await pollFor(g, TURN_ROUTE);
  assert.equal(g.p.elsewhere, TURN_ROUTE.id);
  // Flown to EDBB, a stand there with the engine running, and off.
  await flyAlong(g, TURN_ROUTE, [7.2, 7.5, 7.8]);
  await landAt(g, TURN_ROUTE, 8);
  g.sim["GROUND VELOCITY"] = 20;
  g.later(3);
  await pollFor(g, TURN_ROUTE);
  await standOnBlocks(g, TURN_ROUTE);
  g.later(130);
  await pollFor(g, TURN_ROUTE);
  g.sim["GROUND VELOCITY"] = 10;
  g.later(3);
  await pollFor(g, TURN_ROUTE);
  assert.equal(g.p.elsewhere, TURN_ROUTE.id);
  const asked = g.dialog.accepts.length;
  const keys = g.keys.length;
  await flyAlong(g, TURN_ROUTE, [8.2]);
  assert.ok(
    g.scope.logged.log.includes(
      "[SkyDemonConnect] taken off after a stand on blocks with the engine running, a new flight: Aa - Bb counts for it",
    ),
  );
  assert.equal(g.p.elsewhere, null);
  // Never loaded, as it waited for its start: asked about, as in the air.
  assert.equal(g.dialog.accepts.length, asked + 1);
  assert.ok(
    g.scope.logged.log.some((l) =>
      l.startsWith(
        "[SkyDemonConnect] Aa - Bb: asked about, it starts where the aircraft took off after a stand on blocks, ",
      ),
    ),
  );
  // LOAD loads it, nothing set up in the air; asked once.
  g.dialog.accepts[asked](null, true);
  await g.p.loads;
  await settle();
  assert.equal(g.p.loadedPlan.id, TURN_ROUTE.id);
  g.later(60);
  await pollFor(g, TURN_ROUTE);
  assert.equal(g.dialog.accepts.length, asked + 1);
  assert.equal(g.keys.length, keys);

  // The route just flown, still held as loaded: not asked about again;
  // cleared from the FMS since, it is.
  for (const held of [true, false]) {
    const h = await withAutopilot({
      "NUMBER OF ENGINES": 1,
      "ENG COMBUSTION:1": 1,
    });
    await pollFor(h, CIRCUIT);
    h.later = (sec) => {
      h.sim["E:ZULU TIME"] = (h.sim["E:ZULU TIME"] || 36000) + sec;
    };
    await flyAlong(h, CIRCUIT, [7.2, 7.4, 7.2]);
    await landAt(h, CIRCUIT, 7);
    await standOnBlocks(h, CIRCUIT);
    h.later(130);
    await pollFor(h, CIRCUIT);
    h.sim["GROUND VELOCITY"] = 10;
    h.later(3);
    await pollFor(h, CIRCUIT);
    if (!held) {
      h.fms.legs.length = 0;
    }
    const hAsked = h.dialog.accepts.length;
    await flyAlong(h, CIRCUIT, [7.2]);
    assert.equal(h.p.elsewhere, null);
    assert.equal(h.dialog.accepts.length, hAsked + (held ? 0 : 1));
  }
});

test("a takeoff after a stand on blocks with the engine running, decided late: a route saved since counts, offered as one saved in flight; one saved before, no route, is said by its distance from the takeoff", async () => {
  const g = await landedAtEnd();
  await standOnBlocks(g, VFR_ROUTE);
  g.later(130);
  await pollFor(g, VFR_ROUTE);
  g.sim["GROUND VELOCITY"] = 10;
  g.later(3);
  await pollFor(g, VFR_ROUTE);
  // Lifted off, flown back to near EDAA, while SkyDemonConnect tells
  // nothing yet.
  Object.assign(g.sim, {
    "SIM ON GROUND": 0,
    "GROUND VELOCITY": 90,
    "PLANE ALT ABOVE GROUND": 1000,
  });
  g.sim["PLANE LONGITUDE"] += 0.01;
  g.later(3);
  await pollWithout(g, "SkyDemon's routes are still being read");
  for (const lon of [7.8, 7.5, 7.2, 7.05]) {
    g.sim["PLANE LONGITUDE"] = lon;
    g.later(60);
    await pollWithout(g, "SkyDemon's routes are still being read");
  }
  assert.equal(g.p.liftPending, true);
  // The route just flown: 1.9 NM from where the aircraft is now, but
  // 39 NM from where it took off.
  const logged = g.scope.logged.log.length;
  await pollFor(g, VFR_ROUTE);
  assert.equal(g.p.elsewhere, VFR_ROUTE.id);
  assert.deepEqual(
    g.scope.logged.log
      .slice(logged)
      .filter((l) => l.includes("No route for this flight")),
    [
      "[SkyDemonConnect] No route for this flight: EDAA-EDBB, 39 NM from takeoff",
    ],
  );

  // A route saved since the takeoff, from where the aircraft is.
  const date = { now: 1000 };
  const h = await landedAtEnd({ date });
  await standOnBlocks(h, VFR_ROUTE);
  h.later(130);
  await pollFor(h, VFR_ROUTE);
  h.sim["GROUND VELOCITY"] = 10;
  h.later(3);
  await pollFor(h, VFR_ROUTE);
  Object.assign(h.sim, {
    "SIM ON GROUND": 0,
    "GROUND VELOCITY": 90,
    "PLANE ALT ABOVE GROUND": 1000,
  });
  h.sim["PLANE LONGITUDE"] += 0.01;
  h.later(3);
  await pollWithout(h, "SkyDemon's routes are still being read");
  h.sim["PLANE LONGITUDE"] = 8.5;
  h.later(60);
  await pollWithout(h, "SkyDemon's routes are still being read");
  assert.equal(h.p.liftPending, true);
  const asked = h.dialog.accepts.length;
  // Saved a moment after the takeoff, by the PC's clock.
  date.now = h.p.liftedAt + 1;
  const saved = Object.assign({}, TURN_ROUTE, {
    id: "d",
    name: "Dd - Ee",
    savedAt: date.now,
    points: [
      { lat: 50, lon: 8.5, type: "ReportingPoint" },
      TURN_ROUTE.points[2],
    ],
  });
  const hLogged = h.scope.logged.log.length;
  await pollFor(h, saved);
  assert.equal(h.p.liftPending, false);
  assert.ok(
    h.scope.logged.log.includes(
      "[SkyDemonConnect] taken off after a stand on blocks with the engine running, a new flight: Dd - Ee counts for it",
    ),
  );
  assert.equal(h.p.elsewhere, null);
  assert.equal(h.dialog.accepts.length, asked + 1);
  // Asked about as new, not as one that starts where the aircraft took
  // off, which it doesn't.
  assert.deepEqual(
    h.scope.logged.log
      .slice(hLogged)
      .filter((l) => l.includes("asked about"))
      .map((l) => l.split(", the aircraft ")[0]),
    ["[SkyDemonConnect] Dd - Ee: asked about"],
  );
  assert.equal(h.p.lastId, "d");

  // The route just flown, dated ahead of the PC's clock: not saved
  // since, no route for the flight.
  const k = await liftedOffTellingNothing({ date });
  await pollFor(
    k,
    Object.assign({}, VFR_ROUTE, { savedAt: date.now + 3600000 }),
  );
  assert.equal(k.p.liftPending, false);
  assert.ok(
    k.scope.logged.log.includes(
      "[SkyDemonConnect] taken off after a stand on blocks with the engine running, a new flight: no route for it",
    ),
  );
  assert.equal(k.p.elsewhere, VFR_ROUTE.id);
});

/**
 * landedAtEnd's g, VFR_ROUTE flown to EDBB, which took off from there
 * after a stand on blocks with the engine running and flew on to 8.3° E,
 * while SkyDemonConnect told nothing yet. opts as withAutopilot's.
 */
async function liftedOffTellingNothing(opts) {
  const g = await landedAtEnd(opts);
  await standOnBlocks(g, VFR_ROUTE);
  g.later(130);
  await pollFor(g, VFR_ROUTE);
  g.sim["GROUND VELOCITY"] = 10;
  g.later(3);
  await pollFor(g, VFR_ROUTE);
  Object.assign(g.sim, {
    "SIM ON GROUND": 0,
    "GROUND VELOCITY": 90,
    "PLANE ALT ABOVE GROUND": 1000,
  });
  g.sim["PLANE LONGITUDE"] += 0.01;
  g.later(3);
  await pollWithout(g, "SkyDemon's routes are still being read");
  g.sim["PLANE LONGITUDE"] = 8.3;
  g.later(60);
  await pollWithout(g, "SkyDemon's routes are still being read");
  assert.equal(g.p.liftPending, true);
  return g;
}

/**
 * What g's plugin said, as the MFD did, of a route not offered, after its
 * first errors logged.
 */
function notOffered(g, errors) {
  return g.scope.logged.error
    .slice(errors)
    .filter((l) => l.includes(" not offered"));
}

test("a takeoff after a stand on blocks with the engine running, decided late: a route first served then, saved before the flight, that starts where the aircraft lifted off is asked about once, as one that starts there", async () => {
  const g = await liftedOffTellingNothing();
  const asked = g.dialog.accepts.length;
  const logged = g.scope.logged.log.length;
  await pollFor(g, TURN_ROUTE);
  assert.equal(g.p.liftPending, false);
  assert.equal(g.p.elsewhere, null);
  assert.equal(g.p.lastId, TURN_ROUTE.id);
  assert.equal(g.dialog.accepts.length, asked + 1);
  const since = g.scope.logged.log.slice(logged);
  assert.deepEqual(
    since
      .filter((l) => l.includes("Aa - Bb: "))
      .map((l) => l.split(", the aircraft ")[0]),
    [
      "[SkyDemonConnect] Aa - Bb: asked about, it starts where the aircraft took off after a stand on blocks",
    ],
  );
  assert.ok(!since.some((l) => l.includes("saved before flight")));
  g.later(60);
  await pollFor(g, TURN_ROUTE);
  assert.equal(g.dialog.accepts.length, asked + 1);
  // Answered, KEEP: its ask is done with, not asked again should it be
  // offered anew.
  assert.equal(g.p.liftRetry, "r2@1");
  g.dialog.accepts[asked](null, false);
  assert.equal(g.p.liftRetry, null);
  assert.equal(g.p.declined.key, "r2@1");

  // The G1000 failing to ask once: said, as any offer that failed, and
  // asked again, as one that starts there, not told to be saved again.
  const h = await liftedOffTellingNothing();
  const ask = h.p.ask.bind(h.p);
  let tries = 0;
  h.p.ask = (route) => {
    tries++;
    if (tries === 1) {
      throw new Error("no dialog");
    }
    return ask(route);
  };
  const hAsked = h.dialog.accepts.length;
  const hLogged = h.scope.logged.log.length;
  const hErrors = h.scope.logged.error.length;
  await pollFor(h, TURN_ROUTE);
  assert.equal(h.p.liftPending, false);
  assert.equal(tries, 2);
  assert.equal(h.dialog.accepts.length, hAsked + 1);
  assert.deepEqual(notOffered(h, hErrors), [
    "[SkyDemonConnect] Aa - Bb not offered (G1000 error), trying again",
  ]);
  assert.ok(
    h.scope.logged.log
      .slice(hLogged)
      .some((l) =>
        l.startsWith(
          "[SkyDemonConnect] Aa - Bb: asked about again, it starts where the aircraft took off after a stand on blocks, ",
        ),
      ),
  );
  assert.equal(h.p.failedSave, null);
  h.later(60);
  await pollFor(h, TURN_ROUTE);
  assert.equal(tries, 2);
  assert.ok(
    !h.scope.logged.error
      .slice(hErrors)
      .some((l) => l.includes("moved off first")),
  );
  assert.deepEqual(notOffered(h, hErrors), [
    "[SkyDemonConnect] Aa - Bb not offered (G1000 error), trying again",
  ]);

  // Failing both times: not failed to load, asked again when due, as
  // one that starts there.
  const k = await liftedOffTellingNothing();
  k.p.ask = () => {
    throw new Error("no dialog");
  };
  const kErrors = k.scope.logged.error.length;
  await pollFor(k, TURN_ROUTE);
  assert.deepEqual(notOffered(k, kErrors), [
    "[SkyDemonConnect] Aa - Bb not offered (G1000 error), trying again",
    "[SkyDemonConnect] Aa - Bb not offered (G1000 error), again",
  ]);
  assert.equal(k.p.failedSave, null);
  assert.doesNotMatch(k.p.pollUrl(), /&failed=/);
  let kAsked = 0;
  k.p.ask = () => {
    kAsked++;
  };
  await pollFor(k, TURN_ROUTE);
  assert.equal(kAsked, 0);
  k.p.askFailed.at = Date.now();
  await pollFor(k, TURN_ROUTE);
  assert.equal(kAsked, 1);
  assert.ok(
    k.scope.logged.log.some((l) =>
      l.startsWith(
        "[SkyDemonConnect] Aa - Bb: asked about again, it starts where the aircraft took off after a stand on blocks, ",
      ),
    ),
  );
});

test("a takeoff after a stand on blocks with the engine running, decided late: a route asked about as one that starts there, its question closed with CLR, loads by itself at its start in a turnaround, not asked about again", async () => {
  // The dialog's handlers end a moment after it closes.
  const g = await liftedOffTellingNothing({ timers: [2000, 500, 0] });
  const asked = g.dialog.accepts.length;
  await pollFor(g, TURN_ROUTE);
  assert.equal(g.dialog.accepts.length, asked + 1);
  // CLR: no answer.
  g.dialog.closes[g.dialog.closes.length - 1]();
  await settle();
  assert.equal(g.p.pending, null);
  // On to 9° E, a turnaround there, and back to EDBB, TURN_ROUTE's start,
  // for a turnaround on blocks with the engine stopped.
  await flyAlong(g, TURN_ROUTE, [8.6, 8.9]);
  await landAt(g, TURN_ROUTE, 9);
  g.sim["GROUND VELOCITY"] = 20;
  g.later(3);
  await pollFor(g, TURN_ROUTE);
  await standOnBlocks(g, TURN_ROUTE);
  await engineOff(g, TURN_ROUTE);
  g.later(3);
  await pollFor(g, TURN_ROUTE);
  g.sim["ENG COMBUSTION:1"] = 1;
  g.later(30);
  await pollFor(g, TURN_ROUTE);
  const logged = g.scope.logged.log.length;
  await flyAlong(g, TURN_ROUTE, [8.9, 8.5, 8.1]);
  await landAt(g, TURN_ROUTE, 8);
  g.sim["GROUND VELOCITY"] = 20;
  g.later(3);
  await pollFor(g, TURN_ROUTE);
  await standOnBlocks(g, TURN_ROUTE);
  await engineOff(g, TURN_ROUTE);
  for (let i = 0; i < 3; i++) {
    g.later(3);
    await pollFor(g, TURN_ROUTE);
  }
  assert.equal(g.dialog.accepts.length, asked + 1);
  assert.deepEqual(
    g.scope.logged.log
      .slice(logged)
      .filter((l) => l.includes("Aa - Bb"))
      .map((l) => l.split(", the aircraft ")[0]),
    [
      "[SkyDemonConnect] Aa - Bb: loaded by itself, at its start",
      "[SkyDemonConnect] Aa - Bb loaded",
      TURN_LOG,
    ],
  );
  assert.equal(g.p.setupFor, TURN_ROUTE.id);
  assert.match(g.p.setup.state, /^Cockpit set: ALT 5500, HDG 090\n/);
});

test("a takeoff after a stand on blocks with the engine running, decided late: a new route first served then, saved before the takeoff, that starts elsewhere is no route for the flight, not asked about, until saved again", async () => {
  for (const before of [true, false]) {
    const date = { now: 1000 };
    const g = await liftedOffTellingNothing({ date });
    const far = Object.assign({}, TURN_ROUTE, {
      id: "far",
      // Before the flight, or in the stand before the takeoff.
      savedAt: before ? 1 : g.p.liftedAt,
      points: [
        { lat: 50, lon: 6, aerodrome: true, type: "Aerodrome" },
        TURN_ROUTE.points[2],
      ],
    });
    assert.ok(before || far.savedAt >= g.p.startedAt, "saved in the flight");
    const asked = g.dialog.accepts.length;
    const logged = g.scope.logged.log.length;
    const errors = g.scope.logged.error.length;
    for (let i = 0; i < 2; i++) {
      await pollFor(g, far);
      g.later(60);
    }
    const since = g.scope.logged.log
      .slice(logged)
      .concat(g.scope.logged.error.slice(errors));
    assert.deepEqual(
      since.filter((l) => /save (it )?again|asked about|not offered/.test(l)),
      [],
      String(before),
    );
    assert.deepEqual(
      g.scope.logged.log
        .slice(logged)
        .filter((l) => /NM (from takeoff|away)/.test(l)),
      [
        "[SkyDemonConnect] No route for this flight: Aa - Bb, 78 NM from takeoff",
      ],
      String(before),
    );
    assert.equal(g.dialog.accepts.length, asked, String(before));
    assert.equal(g.p.elsewhere, "far", String(before));

    // Saved again in flight: asked about, as any route saved in flight.
    date.now = g.p.liftedAt + 1;
    await pollFor(g, Object.assign({}, far, { savedAt: date.now }));
    assert.equal(g.dialog.accepts.length, asked + 1, String(before));
    assert.equal(g.p.elsewhere, null, String(before));
  }
});

test("a takeoff after a stand on blocks with the engine running, decided late: a route that waited for its start since the flight's, served again only then, is asked about once, its wait and save forgotten", async () => {
  // TURN_ROUTE, saved before the flight, starts at EDBB: no route for
  // the flight from EDAA, waiting for its start, as SkyDemonConnect
  // tells nothing from the takeoff on until after the next.
  const g = await withAutopilot({
    "NUMBER OF ENGINES": 1,
    "ENG COMBUSTION:1": 1,
  });
  g.later = (s) => {
    g.sim["E:ZULU TIME"] = (g.sim["E:ZULU TIME"] || 36000) + s;
  };
  await pollFor(g, TURN_ROUTE);
  assert.equal(g.p.elsewhere, TURN_ROUTE.id);
  assert.notEqual(g.p.waiting, null);
  const reading = "SkyDemon's routes are still being read";
  const at = async (sim, s) => {
    Object.assign(g.sim, sim);
    g.later(s);
    await pollWithout(g, reading);
  };
  const air = {
    "SIM ON GROUND": 0,
    "GROUND VELOCITY": 90,
    "PLANE ALT ABOVE GROUND": 1000,
  };
  await at(Object.assign({ "PLANE LONGITUDE": 7.01 }, air), 3);
  for (const lon of [7.2, 7.5, 7.8]) {
    await at({ "PLANE LONGITUDE": lon }, 60);
  }
  await at(
    {
      "SIM ON GROUND": 1,
      "GROUND VELOCITY": 40,
      "PLANE ALT ABOVE GROUND": 0,
      "PLANE LONGITUDE": 8,
    },
    60,
  );
  await at({ "GROUND VELOCITY": 20 }, 3);
  for (let i = 0; i < 3; i++) {
    await at({ "GROUND VELOCITY": 0 }, 3);
  }
  await at({}, 130);
  await at({ "GROUND VELOCITY": 10 }, 3);
  await at(Object.assign({ "PLANE LONGITUDE": 8.01 }, air), 3);
  await at({ "PLANE LONGITUDE": 8.3 }, 60);
  assert.equal(g.p.liftPending, true);
  const asked = g.dialog.accepts.length;
  const logged = g.scope.logged.log.length;
  await pollFor(g, TURN_ROUTE);
  assert.equal(g.p.liftPending, false);
  assert.equal(g.p.elsewhere, null);
  assert.equal(g.dialog.accepts.length, asked + 1);
  // Its wait for its start is over, nothing logged of it; saved again,
  // even unchanged, it isn't asked about again, as one asked about.
  g.later(60);
  await pollFor(g, TURN_ROUTE);
  g.later(60);
  await pollFor(
    g,
    Object.assign({}, TURN_ROUTE, { savedAt: g.p.liftedAt + 1 }),
  );
  assert.equal(g.dialog.accepts.length, asked + 1);
  assert.deepEqual(
    g.scope.logged.log
      .slice(logged)
      .filter((l) => l.includes("Aa - Bb: "))
      .map((l) => l.split(", the aircraft ")[0]),
    [
      "[SkyDemonConnect] Aa - Bb: asked about, it starts where the aircraft took off after a stand on blocks",
    ],
  );
});

test("a takeoff after a stand on blocks with the engine running: a route answered with KEEP at the stand, or loaded there and changed since, isn't asked about again in the climb; saved again since, it is", async () => {
  for (const how of ["keep", "loaded", "saved again"]) {
    const g = await landedAtEnd();
    await standOnBlocks(g, VFR_ROUTE);
    if (how !== "loaded") {
      // The pilot's own plan: TURN_ROUTE asked about at the stand.
      g.fms.legs.push({ leg: { type: 1, fixIcao: "USD    OWN01" } });
    }
    const asked = g.dialog.accepts.length;
    g.later(3);
    await pollFor(g, TURN_ROUTE);
    let route = TURN_ROUTE;
    if (how === "loaded") {
      assert.equal(g.dialog.accepts.length, asked, how);
      assert.equal(g.p.loadedPlan.id, TURN_ROUTE.id, how);
      // The pilot adds a leg, e.g. a departure runway.
      g.fms.legs.unshift({ leg: { type: 1, fixIcao: "R  EDBB  RW27" } });
    } else {
      assert.equal(g.dialog.accepts.length, asked + 1, how);
      g.dialog.accepts[g.dialog.accepts.length - 1](null, false);
      await settle();
      if (how === "saved again") {
        route = Object.assign({}, TURN_ROUTE, { savedAt: 2 });
      }
    }
    g.later(130);
    await pollFor(g, route);
    g.sim["GROUND VELOCITY"] = 10;
    g.later(3);
    await pollFor(g, route);
    const before = g.dialog.accepts.length;
    const logged = g.scope.logged.log.length;
    await flyAlong(g, route, [8.2]);
    assert.equal(g.p.elsewhere, null, how);
    const again = how === "saved again" ? 1 : 0;
    assert.equal(g.dialog.accepts.length, before + again, how);
    assert.equal(
      g.scope.logged.log
        .slice(logged)
        .filter((l) =>
          l.includes(
            "asked about, it starts where the aircraft took off after a stand on blocks",
          ),
        ).length,
      again,
      how,
    );
    // A new flight forgets what was dealt with at its stands: its own
    // landings count from none again.
    assert.notEqual(g.p.dealt, null, how);
    g.p.newFlight();
    assert.equal(g.p.dealt, null, how);
  }
});

test("a takeoff after a stand on blocks with the engine running, decided late: an ask of the G3000 or the G3X Touch whose request fails later is asked again, as one that starts where the aircraft took off", async () => {
  const g = await liftedOffTellingNothing();
  let tries = 0;
  const ask = Object.assign(
    () => {
      tries++;
      return tries === 1
        ? Promise.reject(new Error("request failed"))
        : new Promise(() => {});
    },
    { close: () => 0 },
  );
  g.p.avionics = Object.assign({}, g.p.avionics, { ask });
  const logged = g.scope.logged.log.length;
  const errors = g.scope.logged.error.length;
  await pollFor(g, TURN_ROUTE);
  await settle();
  for (let i = 0; i < 2; i++) {
    g.later(60);
    await pollFor(g, TURN_ROUTE);
  }
  assert.equal(tries, 2);
  assert.deepEqual(notOffered(g, errors), [
    "[SkyDemonConnect] Aa - Bb not offered (G1000 error), trying again",
  ]);
  assert.ok(
    !g.scope.logged.error
      .slice(errors)
      .some((l) => l.includes("moved off first")),
  );
  assert.ok(
    g.scope.logged.log
      .slice(logged)
      .some((l) =>
        l.startsWith(
          "[SkyDemonConnect] Aa - Bb: asked about again, it starts where the aircraft took off after a stand on blocks, ",
        ),
      ),
  );
});

test("a takeoff after a stand on blocks with the engine running, decided late: an ask put off for the G1000's own question that then fails is asked again, as one that starts where the aircraft took off", async () => {
  const g = await liftedOffTellingNothing();
  let busy = true;
  g.p.dialogBusy = () => busy;
  const ask = g.p.ask.bind(g.p);
  let tries = 0;
  g.p.ask = (route) => {
    tries++;
    if (tries === 1) {
      throw new Error("no dialog");
    }
    return ask(route);
  };
  const asked = g.dialog.accepts.length;
  const errors = g.scope.logged.error.length;
  await pollFor(g, TURN_ROUTE);
  assert.equal(tries, 0);
  assert.equal(g.p.askNext, TURN_ROUTE.id);
  busy = false;
  for (let i = 0; i < 3; i++) {
    g.later(60);
    await pollFor(g, TURN_ROUTE);
  }
  assert.equal(tries, 2);
  assert.equal(g.dialog.accepts.length, asked + 1);
  assert.deepEqual(notOffered(g, errors), [
    "[SkyDemonConnect] Aa - Bb not offered (G1000 error), trying again",
  ]);
  assert.ok(
    !g.scope.logged.error
      .slice(errors)
      .some((l) => l.includes("moved off first")),
  );
});

test("a takeoff after a stand on blocks with the engine running, decided late after a touch and go: decided by the takeoff from the stand, not by the touch and go's", async () => {
  const g = await liftedOffTellingNothing();
  const reading = "SkyDemon's routes are still being read";
  const at = async (sim, s) => {
    Object.assign(g.sim, sim);
    g.later(s);
    await pollWithout(g, reading);
  };
  for (const lon of [7.8, 7.5, 7.2]) {
    await at({ "PLANE LONGITUDE": lon }, 60);
  }
  // A touch and go at EDAA, where VFR_ROUTE starts.
  await at(
    {
      "SIM ON GROUND": 1,
      "GROUND VELOCITY": 50,
      "PLANE ALT ABOVE GROUND": 0,
      "PLANE LONGITUDE": 7,
    },
    30,
  );
  await at(
    {
      "SIM ON GROUND": 0,
      "GROUND VELOCITY": 80,
      "PLANE ALT ABOVE GROUND": 300,
      "PLANE LONGITUDE": 7.01,
    },
    3,
  );
  await at({ "PLANE LONGITUDE": 7.2, "PLANE ALT ABOVE GROUND": 1500 }, 60);
  assert.equal(g.p.liftPending, true);
  assert.equal(g.p.blocks.takeoffs.length, 3);
  const asked = g.dialog.accepts.length;
  const logged = g.scope.logged.log.length;
  await pollFor(g, VFR_ROUTE);
  assert.equal(g.p.elsewhere, VFR_ROUTE.id);
  assert.equal(g.dialog.accepts.length, asked);
  assert.deepEqual(
    g.scope.logged.log
      .slice(logged)
      .filter((l) => /new flight|No route/.test(l)),
    [
      "[SkyDemonConnect] taken off after a stand on blocks with the engine running, a new flight: no route for it",
      "[SkyDemonConnect] No route for this flight: EDAA-EDBB, 39 NM from takeoff",
    ],
  );
});

/**
 * landedAtEnd's g, VFR_ROUTE flown to EDBB, which takes off from there
 * after a stand on blocks with the engine running, flies back, lands at
 * EDAA and turns around there, on blocks with the engine stopped,
 * SkyDemonConnect serving route there, VFR_ROUTE before.
 */
async function backAfterHotStand(route) {
  const g = await landedAtEnd();
  await standOnBlocks(g, VFR_ROUTE);
  g.later(130);
  await pollFor(g, VFR_ROUTE);
  g.sim["GROUND VELOCITY"] = 10;
  g.later(3);
  await pollFor(g, VFR_ROUTE);
  await flyAlong(g, VFR_ROUTE, [7.8, 7.5, 7.2]);
  assert.equal(g.p.elsewhere, VFR_ROUTE.id);
  await landAt(g, VFR_ROUTE, 7);
  g.sim["GROUND VELOCITY"] = 20;
  g.later(3);
  await pollFor(g, VFR_ROUTE);
  g.before = g.keys.length;
  await standOnBlocks(g, route);
  await engineOff(g, route);
  for (let i = 0; i < 2; i++) {
    g.later(3);
    await pollFor(g, route);
  }
  return g;
}

test("cockpit set-up in a turnaround: after a takeoff from a stand on blocks with the engine running, the flight flown began there: back at the first departure, the route from there sets up, as does a new one", async () => {
  const g = await backAfterHotStand(VFR_ROUTE);
  // The flight flown began at EDBB, not at EDAA two flights back.
  assert.deepEqual(plain(g.p.setup.legFrom), [{ lat: 50, lon: 8.01 }]);
  assert.equal(g.p.setupFlew(), false);
  assert.equal(g.p.elsewhere, null);
  assert.deepEqual(g.keys.slice(g.before), [3000]);
  assert.ok(g.scope.logged.log.some((l) => l.includes(AS_LOADED)));

  // A route saved at the stand, from there.
  const saved = Object.assign({}, VFR_ROUTE, {
    id: "r9",
    name: "Aa - Cc",
    savedAt: 9e15,
    points: [
      VFR_ROUTE.points[0],
      { lat: 50.5, lon: 7, type: "ReportingPoint", levelFt: 4500 },
      { lat: 51, lon: 7, aerodrome: true, type: "Aerodrome" },
    ],
  });
  const h = await backAfterHotStand(saved);
  assert.equal(h.p.loadedPlan.id, "r9");
  assert.deepEqual(h.keys.slice(h.before), [4500]);
  assert.doesNotMatch(
    h.p.setup.state,
    /^Cockpit left as it is: |starts near where the aircraft took off/,
  );
});

test("cockpit set-up in a turnaround: after a takeoff from a stand on blocks with the engine running and a later turnaround, the flight flown begins at that turnaround's takeoff", async () => {
  const g = await landedAtEnd();
  await standOnBlocks(g, VFR_ROUTE);
  g.later(130);
  await pollFor(g, VFR_ROUTE);
  g.sim["GROUND VELOCITY"] = 10;
  g.later(3);
  await pollFor(g, VFR_ROUTE);
  // From EDBB on to an airfield at 9° E, turned around there: the
  // arrival presets anew from the takeoff on, as the next flight's.
  g.p.setup.arrivals.add("EDBB");
  await flyAlong(g, VFR_ROUTE, [8.2, 8.5, 8.8]);
  assert.equal(g.p.blocks.flightTakeoff, 1);
  assert.equal(g.p.setup.arrivals.size, 0);
  await landAt(g, VFR_ROUTE, 9);
  g.sim["GROUND VELOCITY"] = 20;
  g.later(3);
  await pollFor(g, VFR_ROUTE);
  await standOnBlocks(g, VFR_ROUTE);
  await engineOff(g, VFR_ROUTE);
  g.later(3);
  await pollFor(g, VFR_ROUTE);
  // A circuit from there, flown, back there, turned around again.
  const circuit = Object.assign({}, VFR_ROUTE, {
    id: "c9",
    points: [
      { lat: 50, lon: 9, aerodrome: true, type: "Aerodrome" },
      { lat: 50, lon: 9.2, type: "ReportingPoint", levelFt: 3000 },
      { lat: 50, lon: 9, aerodrome: true, type: "Aerodrome" },
    ],
  });
  g.sim["ENG COMBUSTION:1"] = 1;
  g.later(30);
  await pollFor(g, circuit);
  await flyAlong(g, circuit, [9.2, 9.4, 9.2]);
  await landAt(g, circuit, 9);
  g.sim["GROUND VELOCITY"] = 20;
  g.later(3);
  await pollFor(g, circuit);
  await standOnBlocks(g, circuit);
  const logged = g.scope.logged.log.length;
  await engineOff(g, circuit);
  for (let i = 0; i < 2; i++) {
    g.later(3);
    await pollFor(g, circuit);
  }
  assert.equal(g.p.setupFlew(), false);
  assert.equal(g.p.blocks.takeoffs.length, 3);
  // Begun at 9° E, not at EDBB's takeoff from the stand before.
  assert.deepEqual(plain(g.p.setup.legFrom), [{ lat: 50, lon: 9.01 }]);
  assert.equal(g.p.setup.flewFrom(circuit), true);
  assert.equal(g.p.setup.flewFrom(TURN_ROUTE), false);
  assert.ok(
    !g.scope.logged.log
      .slice(logged)
      .some((l) => l.includes("loaded by itself")),
  );
});

test("cockpit set-up in a turnaround: back at the start of the route loaded, after a turnaround where it didn't count, it counts again, and its destination is preset", async () => {
  const g = await withAutopilot({
    "NUMBER OF ENGINES": 1,
    "ENG COMBUSTION:1": 1,
  });
  await pollFor(g, VFR_ROUTE);
  g.later = (sec) => {
    g.sim["E:ZULU TIME"] = (g.sim["E:ZULU TIME"] || 36000) + sec;
  };
  // Flown to an airfield west of EDAA first, and turned around there,
  // where VFR_ROUTE doesn't start.
  await flyAlong(g, VFR_ROUTE, [6.8, 6.5, 6.2]);
  await landAt(g, VFR_ROUTE, 6);
  await standOnBlocks(g, VFR_ROUTE);
  await engineOff(g, VFR_ROUTE);
  g.later(3);
  await pollFor(g, VFR_ROUTE);
  assert.equal(g.p.elsewhere, VFR_ROUTE.id);
  // Back to EDAA, turned around there.
  g.sim["ENG COMBUSTION:1"] = 1;
  g.later(30);
  await pollFor(g, VFR_ROUTE);
  await flyAlong(g, VFR_ROUTE, [6.2, 6.5, 6.8]);
  await landAt(g, VFR_ROUTE, 7);
  await standOnBlocks(g, VFR_ROUTE);
  await engineOff(g, VFR_ROUTE);
  g.later(3);
  await pollFor(g, VFR_ROUTE);
  assert.equal(g.p.elsewhere, null);
  // On to EDBB: its arrival presets.
  const arrivals = [];
  g.p.setup.arrive = (route) => {
    arrivals.push(route.id);
    return Promise.resolve(null);
  };
  g.sim["ENG COMBUSTION:1"] = 1;
  g.later(30);
  await pollFor(g, VFR_ROUTE);
  await flyAlong(g, VFR_ROUTE, [7.2, 7.5]);
  assert.ok(arrivals.includes(VFR_ROUTE.id));
});

test("an engine started after a turnaround with it stopped decides nothing anew: the next route still counts", async () => {
  const g = await landedAtEnd();
  g.sim["GROUND VELOCITY"] = 10;
  await pollFor(g, TURN_ROUTE);
  await standOnBlocks(g, TURN_ROUTE);
  await engineOff(g, TURN_ROUTE);
  assert.deepEqual(g.keys.slice(g.before), [5500]);
  // The engine started for the next flight: its block times start anew,
  // but which route counts was decided on blocks, not by where the
  // aircraft lifted off before.
  g.sim["ENG COMBUSTION:1"] = 1;
  g.later(60);
  await pollFor(g, TURN_ROUTE);
  g.later(3);
  await pollFor(g, TURN_ROUTE);
  assert.equal(g.p.liftPending, false);
  assert.equal(g.p.elsewhere, null);
  assert.ok(
    !g.scope.logged.log.some((l) => l.includes("taken off after a stand")),
  );
  assert.ok(![...shown].some((s) => s.includes("No route for this flight")));
  assert.deepEqual(g.keys.slice(g.before), [5500]);
});

test("cockpit set-up in a turnaround: the next leg begins where it took off after the turnaround: back there, a route from there isn't set up", async () => {
  const g = await landedAtEnd();
  g.sim["GROUND VELOCITY"] = 10;
  await pollFor(g, TURN_ROUTE);
  await standOnBlocks(g, TURN_ROUTE);
  await engineOff(g, TURN_ROUTE);
  assert.deepEqual(g.keys.slice(g.before), [5500]);
  // A circuit from EDBB, back there, and another route from there.
  await flyAlong(g, TURN_ROUTE, [8.2, 8.4, 8.2]);
  await landAt(g, TURN_ROUTE, 8);
  await standOnBlocks(g, TURN_ROUTE);
  await engineOff(g, TURN_ROUTE);
  g.later(3);
  const other = Object.assign({}, TURN_ROUTE, { id: "r5", name: "Bb - Dd" });
  await pollFor(g, other);
  assert.deepEqual(g.keys.slice(g.before), [5500]);
  // The airport's, at once, then it.
  assert.equal(g.p.setup.setupRoute.id, "airport:EDBB");
  g.later(3);
  await pollFor(g, other);
  assert.deepEqual(g.keys.slice(g.before), [5500]);
  assert.equal(
    g.p.setup.state,
    "Cockpit left as it is: Bb - Dd starts near where the aircraft took off. Tap Set up the cockpit now to set it up",
  );
});

test("cockpit set-up in a turnaround: back where the leg began, nothing sets up, also with the switch off at the start", async () => {
  const off = Object.assign({}, VFR_ROUTE, { cockpitSetup: false });
  const g = await withAutopilot({
    "NUMBER OF ENGINES": 1,
    "ENG COMBUSTION:1": 1,
  });
  await pollFor(g, off);
  assert.deepEqual(g.keys, []);
  g.later = (s) => {
    g.sim["E:ZULU TIME"] = (g.sim["E:ZULU TIME"] || 36000) + s;
  };
  await flyAlong(g, off, [7.2, 7.4, 7.2]);
  await landAt(g, off, 7);
  await standOnBlocks(g, off);
  await engineOff(g, off);
  for (let i = 0; i < 2; i++) {
    g.later(3);
    await pollFor(g, VFR_ROUTE);
  }
  assert.equal(g.p.setupFlew(), false);
  assert.deepEqual(g.keys, []);
  g.later(3);
  await pollFor(g, Object.assign({}, VFR_ROUTE, { id: "r9" }));
  assert.deepEqual(g.keys, []);
});

test("cockpit set-up: a landing forgets a tap, what was parked or applied, and a set-up of the flight before gives up; a new flight counts its landings anew, and forgets the route flown and a takeoff to decide", async () => {
  const g = await withAutopilot({
    "NUMBER OF ENGINES": 1,
    "ENG COMBUSTION:1": 1,
  });
  await pollFor(g, VFR_ROUTE);
  const s = g.p.setup;
  assert.notEqual(s.applied, null);
  s.tap = { id: "x", renew: {}, anew: true, plugin: false };
  s.parked = {
    for: { route: VFR_ROUTE, departure: null, fixes: [] },
    why: "x",
  };
  const generation = s.generation;
  await flyToEnd(g, VFR_ROUTE);
  assert.equal(s.landing, 1);
  assert.equal(s.tap, null);
  assert.equal(s.parked, null);
  assert.equal(s.applied, null);
  assert.ok(s.generation > generation);
  await standOnBlocks(g, VFR_ROUTE);
  await engineOff(g, VFR_ROUTE);
  assert.equal(s.turnedAt, 1);
  assert.equal(s.flying, VFR_ROUTE.id);
  g.p.liftPending = true;
  g.p.newFlight();
  assert.equal(g.p.liftPending, false);
  assert.equal(s.flying, "");
  assert.equal(s.landing, 0);
  assert.equal(s.turnedAt, 0);
  assert.equal(s.rearmedAt, 0);
  assert.equal(s.legStart, 0);
  assert.equal(s.legFrom.length, 0);
});

test("cockpit set-up in a turnaround: the fuel watch's line of the route before goes with it", async () => {
  const g = await landedAtEnd();
  g.p.fuelLine =
    "G1000 fuel totalizer set to 1.0 gal: the fuel on board changed on the ground";
  g.sim["GROUND VELOCITY"] = 10;
  await pollFor(g, TURN_ROUTE);
  assert.equal(g.p.fuelLine, "");
  await standOnBlocks(g, TURN_ROUTE);
  await engineOff(g, TURN_ROUTE);
  assert.match(g.p.setupDone, /^Cockpit set: ALT 5500/);
  assert.ok(!g.p.setupDone.includes("1.0 gal"));
});

test("cockpit set-up in a turnaround: of an electric aircraft, whose engines MSFS never shows running, only after 30 s still with the parking brake set, or 5 min without", async () => {
  for (const brake of [false, true]) {
    const g = await withAutopilot({ "NUMBER OF ENGINES": 1 });
    g.electric = true;
    await pollFor(g, VFR_ROUTE);
    await flyToEnd(g, VFR_ROUTE);
    g.sim["GROUND VELOCITY"] = 10;
    await pollFor(g, TURN_ROUTE);
    await standOnBlocks(g, TURN_ROUTE);
    g.later(3);
    await pollFor(g, TURN_ROUTE);
    assert.equal(g.p.blocks.ran, false);
    assert.equal(g.p.blocks.ground.turned, false, String(brake));
    assert.equal(g.keys.length, g.before);
    assert.equal(
      g.p.setup.state,
      "Cockpit not set up: waiting until the aircraft is parked for 30 s with the parking brake set, or for 5 min",
    );
    // A minute still, e.g. at a holding point: not yet without the brake.
    if (brake) {
      g.sim["BRAKE PARKING POSITION"] = 1;
    }
    g.later(60);
    await pollFor(g, TURN_ROUTE);
    assert.equal(g.p.blocks.ground.turned, brake, String(brake));
    if (!brake) {
      g.later(240);
      await pollFor(g, TURN_ROUTE);
    }
    assert.equal(g.p.blocks.ground.turned, true, String(brake));
    assert.deepEqual(g.keys.slice(g.before), [5500], String(brake));
    assert.ok(
      g.scope.logged.log.includes(
        "[SkyDemonConnect] cockpit set-up for Aa - Bb: after the landing at EDBB, parked for 30 s with the parking brake set, or for 5 min",
      ),
      String(brake),
    );
  }
});
test("cockpit set-up in a turnaround: a route waiting gives up at a stop and go, then sets up landed again, but not one whose load failed for good", async () => {
  const g = await landedAtEnd();
  g.sim["GROUND VELOCITY"] = 10;
  await pollFor(g, TURN_ROUTE);
  assert.equal(g.p.setup.waiting.route.id, "r2");
  // Off again, the engine running, and a circuit: given up.
  await flyAlong(g, TURN_ROUTE, [8.2, 8.4, 8.2]);
  assert.equal(g.p.setup.waiting, null);
  assert.equal(g.p.setup.state, "Cockpit not set up: the aircraft has flown");
  assert.equal(g.p.blocks.ground, null);
  // A touch and go back at EDBB doesn't take the stand for a turnaround.
  await landAt(g, TURN_ROUTE, 8, 60);
  await flyAlong(g, TURN_ROUTE, [8.2, 8.1]);
  assert.equal(g.keys.length, g.before);
  // Landed again: set up in the turnaround, by its load.
  await landAt(g, TURN_ROUTE, 8);
  await standOnBlocks(g, TURN_ROUTE);
  assert.equal(loggedTimes(g, TURN_LOG), 0);
  await engineOff(g, TURN_ROUTE);
  assert.deepEqual(g.keys.slice(g.before), [5500]);
  assert.equal(loggedTimes(g, TURN_LOG), 1);

  // Nor where its load failed for good, which the EFB app sends then.
  const h = await landedAtEnd();
  h.sim["GROUND VELOCITY"] = 10;
  await pollFor(h, TURN_ROUTE);
  await flyAlong(h, TURN_ROUTE, [8.2, 8.4, 8.2]);
  h.p.failedSave = {
    id: "r2",
    savedAt: TURN_ROUTE.savedAt,
    key: "r2@" + TURN_ROUTE.savedAt,
    loadFailed: true,
  };
  await landAt(h, TURN_ROUTE, 8);
  await standOnBlocks(h, TURN_ROUTE);
  await engineOff(h, TURN_ROUTE);
  assert.equal(h.keys.length, h.before);
});

test("cockpit set-up in a turnaround: a touch and go starts nothing over, e.g. for a diversion saved in flight after it", async () => {
  const g = await withAutopilot({
    "NUMBER OF ENGINES": 1,
    "ENG COMBUSTION:1": 1,
  });
  await pollFor(g, VFR_ROUTE);
  const s = g.p.setup;
  const done = g.p.setupDone;
  assert.match(done, /^Cockpit set: ALT 3000/);
  const { applied, generation, loads } = s;
  assert.notEqual(applied, null);
  // The landing at 40 kt rolled on, and off again: nothing forgotten,
  // nor the record of the fuel and payload taken anew.
  await flyToTouch(g, VFR_ROUTE);
  assert.equal(g.p.setupFlew(), true);
  await flyAlong(g, VFR_ROUTE, [8.2, 8.4]);
  assert.equal(s.landing, 0);
  assert.equal(s.applied, applied);
  assert.equal(s.generation, generation);
  assert.equal(s.loads, loads);
  assert.equal(s.startedOver(g.p.blocks), false);
  // A diversion saved in flight: asked about; what was set up stays.
  const diversion = Object.assign({}, TURN_ROUTE, {
    id: "d",
    points: [
      { lat: 50, lon: 8.4 },
      { lat: 50, lon: 9.5 },
    ],
  });
  await pollFor(g, diversion);
  assert.equal(g.p.setupDone, done);
  assert.equal(loggedTimes(g, TURN_LOG), 0);
  assert.equal(g.keys.length, g.before);
});

test("cockpit set-up in a turnaround: the engine stopped and started again as the aircraft taxies in, on blocks with it stopped sets up", async () => {
  const g = await landedAtEnd();
  g.sim["GROUND VELOCITY"] = 10;
  await pollFor(g, TURN_ROUTE);
  // Stalled, and started again: the pilot log's times start anew.
  await engineOff(g, TURN_ROUTE);
  g.sim["ENG COMBUSTION:1"] = 1;
  g.later(3);
  await pollFor(g, TURN_ROUTE);
  assert.equal(g.p.blocks.times.landing, null);
  await standOnBlocks(g, TURN_ROUTE);
  assert.equal(g.keys.length, g.before);
  await engineOff(g, TURN_ROUTE);
  assert.deepEqual(g.keys.slice(g.before), [5500]);
  assert.equal(loggedTimes(g, TURN_LOG), 1);
});

test("cockpit set-up in a turnaround: the next route from an airfield a few NM from where the leg took off sets up", async () => {
  const g = await withAutopilot({
    "NUMBER OF ENGINES": 1,
    "ENG COMBUSTION:1": 1,
  });
  await pollFor(g, VFR_ROUTE);
  g.later = (s) => {
    g.sim["E:ZULU TIME"] = (g.sim["E:ZULU TIME"] || 36000) + s;
  };
  g.before = g.keys.length;
  // A hop of some 3.5 NM, from EDAA to EDAX.
  await flyAlong(g, VFR_ROUTE, [7.04, 7.08]);
  await landAt(g, VFR_ROUTE, 7.1, 20);
  const hop = Object.assign({}, TURN_ROUTE, {
    id: "h",
    points: [
      { lat: 50, lon: 7.1, aerodrome: true, type: "Aerodrome", ident: "EDAX" },
      TURN_ROUTE.points[1],
      TURN_ROUTE.points[2],
    ],
  });
  await standOnBlocks(g, hop);
  await engineOff(g, hop);
  assert.equal(g.p.setupFlew(), false);
  assert.deepEqual(g.keys.slice(g.before), [5500]);
  assert.ok(
    g.scope.logged.log.includes(
      "[SkyDemonConnect] cockpit set-up for Aa - Bb: after the landing at EDAX, parked with the engine stopped",
    ),
  );
});

test("cockpit set-up in a turnaround: a route saved in flight for the next leg and kept out with KEEP is asked about again, not loaded by itself, and LOAD sets up", async () => {
  const g = await withAutopilot({
    "NUMBER OF ENGINES": 1,
    "ENG COMBUSTION:1": 1,
  });
  await pollFor(g, VFR_ROUTE);
  g.later = (s) => {
    g.sim["E:ZULU TIME"] = (g.sim["E:ZULU TIME"] || 36000) + s;
  };
  g.before = g.keys.length;
  g.p.startedAt = 0;
  await flyAlong(g, VFR_ROUTE, [7.2, 7.5]);
  await pollFor(g, TURN_ROUTE);
  assert.equal(g.dialog.accepts.length, 1);
  g.dialog.accepts[0](null, false);
  await settle();
  await flyAlong(g, TURN_ROUTE, [7.8]);
  await landAt(g, TURN_ROUTE, 8, 20);
  await standOnBlocks(g, TURN_ROUTE);
  await engineOff(g, TURN_ROUTE);
  assert.equal(g.p.loadedPlan.id, "r");
  assert.equal(g.dialog.accepts.length, 2);
  assert.match(
    g.dialog.input.inputString,
    /^Load the SkyDemon route Aa - Bb\?/,
  );
  assert.equal(g.keys.length, g.before);
  assert.ok(
    g.scope.logged.log.some((l) =>
      l.includes("asked about again in the turnaround"),
    ),
  );
  // Once a turnaround.
  g.later(3);
  await pollFor(g, TURN_ROUTE);
  assert.equal(g.dialog.accepts.length, 2);
  g.dialog.accepts[1](null, true);
  await g.p.loads;
  await settle();
  assert.equal(g.p.loadedPlan.id, "r2");
  assert.equal(g.p.declined, null);
  assert.deepEqual(g.keys.slice(g.before), [5500]);
});

test("cockpit set-up in a turnaround: with the switch off, nothing is set up, nor logged", async () => {
  const g = await landedAtEnd();
  const off = Object.assign({}, TURN_ROUTE, { cockpitSetup: false });
  g.sim["GROUND VELOCITY"] = 10;
  await pollFor(g, off);
  await standOnBlocks(g, off);
  await engineOff(g, off);
  assert.equal(g.keys.length, g.before);
  assert.equal(loggedTimes(g, TURN_LOG), 0);
  assert.equal(g.p.setup.state, "Cockpit not set up: the set-up is off");
  assert.ok(
    !g.scope.logged.log.some((l) => l.includes("set up in the turnaround")),
  );
  // Turned on at the stand: it sets up then, as at a start.
  for (let i = 0; i < 2; i++) {
    g.later(3);
    await pollFor(g, TURN_ROUTE);
  }
  assert.deepEqual(g.keys.slice(g.before), [5500]);
});

test("cockpit set-up, autopilot altitude: a route asked about away from the start, or whose load failed, loses it", async () => {
  const g = await withAutopilot();
  ownLoad(g.scope, g.p);
  g.p.lastId = "r";
  // Loaded by itself at its start, the start left meanwhile: asked.
  // Also where it waits for the avionics' power.
  const waits = () => {
    g.p.setupFor = "r";
    g.p.setup.waiting = { route: VFR_ROUTE, departure: null, fixes: [] };
  };
  waits();
  g.sim["PLANE LONGITUDE"] = 6;
  await g.p.loadNow(VFR_ROUTE, true);
  assert.equal(g.p.setupFor, null);
  assert.equal(g.p.setup.waiting, null);
  // Failed, it is only loaded at its start by itself again; another's
  // failure leaves it.
  waits();
  g.p.failed(
    Object.assign({}, VFR_ROUTE, { id: "x" }),
    "EDAA-EDBB not loaded (G1000 refused it)",
  );
  assert.notEqual(g.p.setup.waiting, null);
  g.p.failed(VFR_ROUTE, "EDAA-EDBB not loaded (G1000 refused it)");
  assert.equal(g.p.setupFor, null);
  assert.equal(g.p.setup.waiting, null);
  // Offered away from it.
  waits();
  g.p.lastId = null;
  await pollFor(g, VFR_ROUTE);
  assert.equal(g.p.setupFor, null);
  assert.equal(g.p.setup.waiting, null);
});

test("cockpit set-up: a change to the loads alone while the avionics are off", async () => {
  const k = powerClock();
  const g = await withCockpit(
    { "ELECTRICAL AVIONICS BUS VOLTAGE": 0 },
    { clock: k },
  );
  await pollFor(g, NAV_ROUTE);
  const next = Object.assign({}, NAV_ROUTE, {
    savedAt: NAV_ROUTE.savedAt + 60000,
    loads: [
      Object.assign({}, NAV_ROUTE.loads[0], { amount: 40 * 3.785411784 }),
      NAV_ROUTE.loads[1],
    ],
  });
  await pollFor(g, next);
  g.sim["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await pollFor(g, next);
  k.stable();
  await pollFor(g, next);
  assert.equal(g.sim["FUEL TANK LEFT MAIN QUANTITY"], 20);
  assert.equal(g.sim["FUEL TANK RIGHT MAIN QUANTITY"], 20);
});

test("cockpit set-up: cold and dark, a route waiting for power is forgotten once a newer one comes, whose load sets up", async () => {
  const { g, k } = await coldAutopilot();
  await pollFor(g, VFR_ROUTE);
  assert.notEqual(g.p.setup.waiting, null);
  // Saved again at its start, its load still running.
  const loading = [];
  const load = g.p.load;
  g.p.load = (route) => loading.push(route.id);
  const next = Object.assign({}, VFR_ROUTE, {
    id: "r2",
    points: VFR_ROUTE.points.map((pt, i) =>
      i === 1 ? Object.assign({}, pt, { levelFt: 4500 }) : pt,
    ),
  });
  await pollFor(g, next);
  assert.deepEqual(loading, ["r2"]);
  g.sim["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await pollFor(g, next);
  k.stable();
  await pollFor(g, next);
  assert.deepEqual(g.keys, []);
  // Its load done, it sets it up.
  g.p.load = load;
  await g.p.loadNow(next, true);
  await settle();
  assert.deepEqual(g.keys, [4500]);
});

test("cockpit set-up: cold and dark, a route waiting for power sets up while SkyDemonConnect doesn't answer, as in the EFB app", async () => {
  const { g, k } = await coldAutopilot();
  await pollFor(g, VFR_ROUTE);
  for (let i = 0; i < 4; i++) {
    await pollFor(g, DOWN);
  }
  assert.equal(g.p.setup.state, COLD_WAITS);
  g.sim["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await pollFor(g, DOWN);
  k.stable();
  await pollFor(g, DOWN);
  assert.deepEqual(g.keys, [3000]);
});

test("cockpit set-up: cold and dark, a route waiting for power is forgotten once none is saved any more or SkyDemon routes are off, as in the EFB app, and set up once it is back, not while none could be read", async () => {
  for (const [reason, why] of [
    ["", "no route was saved any more"],
    [
      "SkyDemon routes are off: tick them in Settings and restart",
      "SkyDemon routes were off",
    ],
    ["the route saved last can't be read: see the log", ""],
  ]) {
    const { g, k } = await coldAutopilot();
    await pollFor(g, VFR_ROUTE);
    await pollWithout(g, reason);
    assert.equal(!g.p.setup.waiting, !!why, reason);
    g.sim["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
    await pollWithout(g, reason);
    k.stable();
    if (why) {
      await pollWithout(g, reason);
      assert.deepEqual(g.keys, [], reason);
      assert.equal(
        g.p.setup.state,
        "Cockpit set-up forgot Aa - Bb: " + why,
        reason,
      );
    }
    await pollFor(g, VFR_ROUTE);
    await pollFor(g, VFR_ROUTE);
    assert.deepEqual(g.keys, [3000], reason);
    assert.equal(g.inserted.length, 1, reason);
  }
});

test("cockpit set-up: cold and dark, the airport alone waiting for power is forgotten as SkyDemon routes are turned off, and set up once they are on again with none saved", async () => {
  const { g, k } = await coldAutopilot();
  const off = "SkyDemon routes are off: tick them in Settings and restart";
  await pollWithout(g, "");
  assert.equal(g.p.setup.waiting.route.id, "airport:EDAA");
  await pollWithout(g, off);
  g.sim["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await pollWithout(g, off);
  k.stable();
  await pollWithout(g, off);
  assert.equal(g.p.setup.waiting, null);
  assert.equal(g.p.setup.done, false);
  for (let i = 0; i < 2; i++) {
    await pollWithout(g, "");
  }
  assert.equal(g.p.setup.done, true);
  assert.equal(g.p.setup.setupRoute.id, "airport:EDAA");
});

test("cockpit set-up: cold and dark, the airport alone waiting for power as the newest route starts elsewhere is set up all the same, SkyDemon routes off and on meanwhile", async () => {
  const { g, k } = await coldAutopilot();
  const off = "SkyDemon routes are off: tick them in Settings and restart";
  await pollFor(g, FAR_NAV_ROUTE);
  assert.equal(g.p.setup.waiting.route.id, "airport:EDAA");
  await pollWithout(g, off);
  assert.equal(g.p.setup.waiting, null);
  assert.equal(
    g.p.setup.state,
    "Cockpit set-up forgot EDAA, without a route: SkyDemon routes were off",
  );
  await pollFor(g, FAR_NAV_ROUTE);
  assert.equal(g.p.setup.waiting.route.id, "airport:EDAA");
  g.sim["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await pollFor(g, FAR_NAV_ROUTE);
  k.stable();
  await pollFor(g, FAR_NAV_ROUTE);
  assert.equal(g.p.setup.done, true);
  assert.equal(g.p.setup.setupRoute.id, "airport:EDAA");
  assert.match(
    g.p.setupDone,
    /\nFor EDAA, without a route: your newest route starts 60 NM away\n/,
  );
});

test("cockpit set-up: in a turnaround with none saved, the airport alone waiting for power waits again once SkyDemon routes are on again", async () => {
  const g = await withCockpit();
  await pollFor(g, FAR_NAV_ROUTE);
  g.later = (s) => {
    g.sim["E:ZULU TIME"] = (g.sim["E:ZULU TIME"] || 36000) + s;
  };
  await flyAlong(g, null, [7.2, 7.4, 7.2]);
  await landAt(g, null, 7);
  await standOnBlocks(g, null);
  g.sim["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
  await pollFor(g, null);
  await engineOff(g, null);
  const off = "SkyDemon routes are off: tick them in Settings and restart";
  // It waits for the next flight first: not with SkyDemon routes off.
  for (let i = 0; i < 2; i++) {
    await pollWithout(g, "");
    assert.equal(g.p.setup.waiting, null);
    assert.equal(g.p.setup.state, WAITS_NEXT);
    // Which the app is told, no longer the set-up before the flight.
    assert.equal(g.p.setupDone, "");
    await pollWithout(g, off);
    await pollWithout(g, off);
    assert.equal(g.p.setup.state, "");
  }
  // On again, for their power to last.
  g.sim["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await pollWithout(g, "");
  assert.equal(g.p.setup.waiting.route.id, "airport:EDAA");
  await pollWithout(g, off);
  await pollWithout(g, off);
  assert.equal(g.p.setup.waiting, null);
  await pollWithout(g, "");
  assert.equal(g.p.setup.waiting.route.id, "airport:EDAA");
});

test("cockpit set-up: a route forgotten as none was saved isn't set up once another was asked about since, without LOAD", async () => {
  const { g, k } = await coldAutopilot();
  await pollFor(g, VFR_ROUTE);
  await pollWithout(g, "");
  assert.ok(g.p.setup.parked);
  // Starts elsewhere, saved during the flight.
  g.p.startedAt = 0;
  await pollFor(g, TURN_ROUTE);
  assert.equal(g.dialog.accepts.length, 1);
  assert.equal(g.p.setup.parked, null);
  // Nor is it told any more that the route before was forgotten.
  assert.equal(g.p.setup.state, "");
  g.sim["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await pollFor(g, TURN_ROUTE);
  k.stable();
  await pollFor(g, TURN_ROUTE);
  assert.deepEqual(g.keys, []);
});

test("cockpit set-up: held back while a load is retried for points not found yet, set up by the load that finds them", async () => {
  const hang = new Set(["sV"]);
  const g = await withCockpit({}, { hang, timers: [2000, 10000] });
  await pollFor(g, NAV_ROUTE);
  assert.match(g.scope.logged.error.join("\n"), /not found yet, retrying/);
  assert.deepEqual(g.all, []);
  assert.equal(g.p.setupDone, "");
  // MSFS has its navaids now.
  hang.clear();
  await pollFor(g, NAV_ROUTE);
  assert.ok(g.all.some(([event]) => event === "K:NAV1_STBY_SET_HZ"));
  assert.match(g.scope.screen.textContent, /, NAV INN\/LEG, /);

  // Still not found once retried: set up all the same, without them.
  const none = await withCockpit(
    {},
    { hang: new Set(["sV"]), timers: [2000, 10000] },
  );
  await pollFor(none, NAV_ROUTE);
  assert.deepEqual(none.all, []);
  await pollFor(none, NAV_ROUTE);
  assert.ok(none.all.some(([event]) => event === "K:AP_ALT_VAR_SET_ENGLISH"));
  assert.ok(!none.all.some(([event]) => event === "K:NAV1_STBY_SET_HZ"));
});

test("a route loaded but for points not found, the start left before its retry: said as loaded without one, no longer as retried, not as not loaded", async () => {
  const g = await withCockpit(
    {},
    { hang: new Set(["sV"]), timers: [2000, 10000] },
  );
  await pollFor(g, NAV_ROUTE);
  assert.match(
    g.scope.logged.error.join("\n"),
    /loaded; 3 points not found yet, retrying/,
  );
  const errors = g.scope.logged.error.length;
  const inserted = g.inserted.length;
  // Rolling for takeoff.
  g.sim["GROUND VELOCITY"] = 45;
  await pollFor(g, NAV_ROUTE);
  assert.equal(g.p.holdsLoaded(), true);
  assert.equal(g.inserted.length, inserted);
  assert.deepEqual(g.scope.logged.error.slice(errors), [
    "[SkyDemonConnect] EDAA-EDBB loaded; 3 points not found yet",
  ]);
  assert.match(
    g.scope.logged.log.join("\n"),
    /EDAA-EDBB: still loaded, not loaded again away from its start, /,
  );
  // Once: not with every poll.
  await pollFor(g, NAV_ROUTE);
  assert.equal(g.scope.logged.error.length, errors + 1);
  // Saved again: offered anew.
  assert.equal(
    g.p.isNew(Object.assign({}, NAV_ROUTE, { savedAt: Date.now() })),
    true,
  );
});

test("a route saved during the flight and loaded but for points not found, the start left before its retry, isn't asked about", async () => {
  const g = await withCockpit(
    {},
    { hang: new Set(["sV"]), timers: [2000, 10000] },
  );
  g.p.startedAt = 0;
  await pollFor(g, NAV_ROUTE);
  const errors = g.scope.logged.error.length;
  g.sim["GROUND VELOCITY"] = 40;
  await pollFor(g, NAV_ROUTE);
  await pollFor(g, NAV_ROUTE);
  assert.deepEqual(g.dialog.accepts, []);
  assert.deepEqual(toldOf(g.p).slice(0, 2), ["loaded", NAV_ROUTE.id]);
  assert.deepEqual(g.scope.logged.error.slice(errors), [
    "[SkyDemonConnect] EDAA-EDBB loaded; 3 points not found yet",
  ]);
});

/**
 * Polls g for route, loaded but for points not found, for its retry, the
 * aircraft at 40 kt once that began.
 */
async function rollInRetry(g, route) {
  const prepare = g.p.prepareLoad;
  g.p.prepareLoad = function (load) {
    const preparing = prepare.call(this, load);
    g.sim["GROUND VELOCITY"] = 40;
    return preparing;
  };
  await pollFor(g, route);
  g.p.prepareLoad = prepare;
}

test("a route loaded but for points not found, the aircraft rolling during its retry, isn't asked about, but told as loaded", async () => {
  // Saved before the flight and during it.
  for (const startedAt of [Date.now(), 0]) {
    const g = await withCockpit(
      {},
      { hang: new Set(["sV"]), timers: [2000, 10000] },
    );
    g.p.startedAt = startedAt;
    await pollFor(g, NAV_ROUTE);
    const inserted = g.inserted.length;
    await rollInRetry(g, NAV_ROUTE);
    await pollFor(g, NAV_ROUTE);
    assert.deepEqual(g.dialog.accepts, []);
    assert.equal(g.inserted.length, inserted);
    assert.deepEqual(toldOf(g.p), [
      "loaded",
      NAV_ROUTE.id,
      "EDAA-EDBB loaded; 3 points not found yet",
    ]);
    assert.match(
      g.scope.screen.textContent,
      /EDAA-EDBB loaded; 3 points not found yet$/,
    );
    // The takeoff rejected: its set-up comes all the same.
    assert.deepEqual(g.all, []);
    g.sim["GROUND VELOCITY"] = 0;
    await pollFor(g, NAV_ROUTE);
    assert.ok(g.all.some(([event]) => event === "K:AP_ALT_VAR_SET_ENGLISH"));
    assert.equal(g.inserted.length, inserted);
  }
});

test("a route loaded but for points not found, its flight plan replaced and the aircraft rolling during its retry, is asked about", async () => {
  const g = await withCockpit(
    {},
    { hang: new Set(["sV"]), timers: [2000, 10000] },
  );
  await pollFor(g, NAV_ROUTE);
  g.fms.legs.length = 0;
  g.fms.legs.push({ leg: { type: 1, fixIcao: "WED    XYZ  " } });
  await rollInRetry(g, NAV_ROUTE);
  assert.equal(g.dialog.accepts.length, 1);
  assert.equal(toldOf(g.p)[0], "asked");
});

test("cockpit set-up: held back for a retry, the takeoff roll begun before it, comes once the takeoff was rejected, without a question or another load; not once flown", async () => {
  for (const startedAt of [Date.now(), 0]) {
    for (const flown of [false, true]) {
      const g = await withCockpit(
        {},
        { hang: new Set(["sV"]), timers: [2000, 10000] },
      );
      g.p.startedAt = startedAt;
      await pollFor(g, NAV_ROUTE);
      const inserted = g.inserted.length;
      g.sim["GROUND VELOCITY"] = 40;
      await pollFor(g, NAV_ROUTE);
      assert.deepEqual(g.all, []);
      if (flown) {
        g.later = () => {};
        await flyAlong(g, NAV_ROUTE, [7.1, 7]);
        await landAt(g, NAV_ROUTE, 7);
      }
      g.sim["GROUND VELOCITY"] = 0;
      await pollFor(g, NAV_ROUTE);
      await pollFor(g, NAV_ROUTE);
      assert.deepEqual(g.dialog.accepts, []);
      assert.equal(g.inserted.length, inserted);
      assert.equal(
        g.all.filter(([event]) => event === "K:AP_ALT_VAR_SET_ENGLISH").length,
        flown ? 0 : 1,
      );
      assert.equal(toldOf(g.p)[0], "loaded");
    }
  }
});

test("a route loaded but for points not found, its flight plan replaced and the start left before its retry, is said and told as not loaded, also as its question couldn't be shown", async () => {
  for (const asked of [false, true]) {
    const g = await withCockpit(
      {},
      { hang: new Set(["sV"]), timers: [2000, 10000] },
    );
    await pollFor(g, NAV_ROUTE);
    // As another tool loads its own.
    g.fms.legs.length = 0;
    g.fms.legs.push({ leg: { type: 1, fixIcao: "WED    XYZ  " } });
    if (asked) {
      g.p.ask = () => {
        throw new Error("no dialog");
      };
      await pollFor(g, NAV_ROUTE);
      assert.equal(toldOf(g.p)[0], "unasked");
    }
    const errors = g.scope.logged.error.length;
    g.sim["GROUND VELOCITY"] = 45;
    await pollFor(g, NAV_ROUTE);
    assert.deepEqual(g.scope.logged.error.slice(errors), [
      "[SkyDemonConnect] EDAA-EDBB not loaded: the aircraft moved off first",
      "[SkyDemonConnect] To load EDAA-EDBB, tap Load in the EFB",
    ]);
    assert.deepEqual(toldOf(g.p), ["old", NAV_ROUTE.id, null]);
  }
});

test("a route whose question couldn't be shown, the start left since, isn't said with the points not found of another one loaded before", async () => {
  const hang = new Set(["sV"]);
  const g = await withCockpit({}, { hang, timers: [2000, 10000] });
  await pollFor(g, NAV_ROUTE);
  assert.match(g.scope.logged.error.join("\n"), /not found yet, retrying/);
  // The next one with every point found, its flight plan changed since.
  hang.clear();
  const next = Object.assign({}, VFR_ROUTE, { id: "next" });
  await pollFor(g, next);
  assert.equal(g.p.loadedPlan.id, "next");
  g.fms.legs.pop();
  g.p.askFailed = { id: "next", savedAt: 1, key: "next@1", at: Date.now() };
  assert.equal(g.p.isNew(next), true);
  const errors = g.scope.logged.error.length;
  g.sim["GROUND VELOCITY"] = 45;
  await pollFor(g, next);
  assert.deepEqual(g.scope.logged.error.slice(errors), [
    "[SkyDemonConnect] EDAA-EDBB not loaded: the aircraft moved off first",
    "[SkyDemonConnect] To load EDAA-EDBB, tap Load in the EFB",
  ]);
  assert.equal(toldOf(g.p)[0], "old");
});

test("a route loaded but for points not found, the start left before its retry: with all it was loaded without; another loaded since, it is said as not loaded", async () => {
  const start = async (hang) => {
    const g = await withCockpit({}, { hang, timers: [2000, 10000] });
    g.fms.setUserConstraintAdvanced = () => {
      throw new Error("NaN");
    };
    await pollFor(g, NAV_ROUTE);
    assert.match(g.scope.logged.error.join("\n"), /not found yet, retrying/);
    return g;
  };
  const g = await start(new Set(["sV"]));
  let errors = g.scope.logged.error.length;
  g.sim["GROUND VELOCITY"] = 45;
  await pollFor(g, NAV_ROUTE);
  assert.deepEqual(g.scope.logged.error.slice(errors), [
    "[SkyDemonConnect] EDAA-EDBB loaded without altitudes; 3 not found yet",
  ]);
  // The EFB app's page says it as the MFD.
  assert.equal(
    toldOf(g.p)[2],
    "EDAA-EDBB loaded without altitudes; 3 not found yet",
  );

  const hang = new Set(["sV"]);
  const other = await start(hang);
  // The newer one with every point found: not retried itself.
  hang.clear();
  await pollFor(other, Object.assign({}, VFR_ROUTE, { id: "other" }));
  assert.equal(other.p.loadedPlan.id, "other");
  errors = other.scope.logged.error.length;
  // The newer one deleted, rolling for takeoff.
  other.sim["GROUND VELOCITY"] = 45;
  await pollFor(other, NAV_ROUTE);
  assert.deepEqual(other.scope.logged.error.slice(errors), [
    "[SkyDemonConnect] EDAA-EDBB not loaded: the aircraft moved off first",
    "[SkyDemonConnect] To load EDAA-EDBB, tap Load in the EFB",
  ]);
});

test("cockpit set-up, autopilot altitude: a flight level as its feet, to whole 100 ft, said as the level", async () => {
  const g = await withAutopilot();
  const route = Object.assign({}, VFR_ROUTE, {
    points: VFR_ROUTE.points.map((pt, i) =>
      i === 1
        ? Object.assign({}, pt, { levelFt: 6540, flightLevel: true })
        : pt,
    ),
  });
  await pollFor(g, route);
  assert.deepEqual(g.keys, [6500]);
  assert.equal(
    g.scope.screen.textContent,
    "SkyDemonConnect: Cockpit set: ALT FL65, HDG 090",
  );
});

test("cockpit set-up, autopilot altitude: without the first leg's level the route's, without either none", async () => {
  const leg = (route, levels) =>
    Object.assign({}, route, levels, {
      points: route.points.map((pt, i) =>
        i === 1 ? Object.assign({}, pt, { levelFt: 0 }) : pt,
      ),
    });
  const g = await withAutopilot();
  await pollFor(g, leg(VFR_ROUTE, { levelFt: 2500, flightLevel: false }));
  assert.deepEqual(g.keys, [2500]);

  const none = await withAutopilot();
  await pollFor(none, leg(VFR_ROUTE, {}));
  assert.equal(none.inserted.length, 1);
  assert.deepEqual(none.keys, []);
  assert.deepEqual(none.scope.logged.error, []);
  assert.match(none.scope.logged.log.join("\n"), /not set: no altitude/);
  assert.equal(
    none.scope.screen.textContent,
    "SkyDemonConnect: Cockpit set: HDG 090",
  );
});

test("cockpit set-up, autopilot altitude: not in the air, nor away from the start, also when loaded with LOAD", async () => {
  for (const where of [
    AIRBORNE,
    // On the ground 39 NM from the start.
    { "PLANE LONGITUDE": 6 },
  ]) {
    const g = await withAutopilot(where);
    // Saved during the flight.
    g.p.startedAt = 0;
    await pollFor(g, VFR_ROUTE);
    assert.deepEqual(g.inserted, []);
    g.dialog.accepts[0](null, true);
    await g.p.loads;
    await settle();
    assert.deepEqual(g.inserted, ["USD    VRP01"]);
    assert.deepEqual(g.keys, []);
    assert.equal(
      g.scope.screen.textContent,
      "SkyDemonConnect: EDAA-EDBB loaded",
    );
  }
});

test("cockpit set-up, autopilot altitude: a route loaded at its start once the aircraft left it isn't set", async () => {
  const g = await withAutopilot();
  g.p.lastId = "r";
  g.p.setupFor = "r";
  // Asked after all, LOAD chosen once the aircraft taxied away.
  g.sim["PLANE LONGITUDE"] = 6;
  await g.p.loadNow(VFR_ROUTE);
  await settle();
  assert.equal(g.inserted.length, 1);
  assert.deepEqual(g.keys, []);
  // Nor once back there for its next load, as none of its own.
  g.sim["PLANE LONGITUDE"] = 7;
  g.p.setupFor = null;
  await g.p.loadNow(VFR_ROUTE);
  await settle();
  assert.deepEqual(g.keys, []);
});

test("cockpit set-up, autopilot altitude: not while an altitude hold is engaged, nor without an autopilot", async () => {
  const g = await withAutopilot({ "AUTOPILOT ALTITUDE LOCK": 1 });
  await pollFor(g, VFR_ROUTE);
  assert.equal(g.inserted.length, 1);
  assert.deepEqual(g.keys, []);
  assert.equal(
    g.scope.screen.textContent,
    "SkyDemonConnect: Cockpit set: HDG 090",
  );
  assert.match(g.scope.logged.log.join("\n"), /altitude hold on/);
  // Nor later in that flight, once the hold is off, also for a newer
  // route.
  g.sim["AUTOPILOT ALTITUDE LOCK"] = 0;
  g.p.lastId = null;
  await pollFor(g, VFR_ROUTE);
  await pollFor(g, Object.assign({}, VFR_ROUTE, { id: "r2" }));
  assert.equal(g.inserted.length, 3);
  assert.deepEqual(g.keys, []);
  // In a new flight, it does.
  g.p.newFlight();
  askNow(g.p);
  ownLoad(g.scope, g.p);
  await pollFor(g, VFR_ROUTE);
  assert.deepEqual(g.keys, [3000]);

  const none = await withAutopilot({ "AUTOPILOT AVAILABLE": 0 });
  await pollFor(none, VFR_ROUTE);
  assert.equal(none.inserted.length, 1);
  assert.deepEqual(none.keys, []);
  assert.equal(
    none.scope.screen.textContent,
    "SkyDemonConnect: EDAA-EDBB loaded",
  );
  // Given up on for the flight.
  none.sim["AUTOPILOT AVAILABLE"] = 1;
  await pollFor(none, Object.assign({}, VFR_ROUTE, { id: "r2" }));
  assert.deepEqual(none.keys, []);
});

test("cockpit set-up, autopilot altitude: of a route saved again with one, the first without", async () => {
  const g = await withAutopilot();
  const points = VFR_ROUTE.points.map((p) =>
    Object.assign({}, p, { levelFt: 0 }),
  );
  await pollFor(g, Object.assign({}, VFR_ROUTE, { levelFt: 0, points }));
  assert.deepEqual(g.keys, []);
  await pollFor(g, Object.assign({}, VFR_ROUTE, { id: "r2" }));
  assert.deepEqual(g.keys, [3000]);
});

test("cockpit set-up, autopilot altitude: set whatever the aircraft held since the flight's first poll", async () => {
  // Changed at the ramp, e.g. as the autopilot restores its own, the
  // route saved there after.
  const g = await withAutopilot();
  await pollFor(g, null);
  g.sim["AUTOPILOT ALTITUDE LOCK VAR:1"] = 3500;
  await pollFor(g, VFR_ROUTE);
  assert.deepEqual(g.inserted, ["USD    VRP01"]);
  assert.deepEqual(g.keys, [3000]);
  assert.equal(
    g.scope.screen.textContent,
    "SkyDemonConnect: Cockpit set: ALT 3000, HDG 090",
  );
  assert.doesNotMatch(g.scope.logged.log.join("\n"), /yours kept/);
  // Not again later in that flight.
  g.sim["AUTOPILOT ALTITUDE LOCK VAR:1"] = 0;
  await pollFor(g, Object.assign({}, VFR_ROUTE, { id: "r2" }));
  assert.deepEqual(g.keys, [3000]);

  // Changed while LOAD over another's plan was asked.
  const d = await withAutopilot();
  ownLoad(d.scope, d.p);
  d.fms.legs.push({ leg: { type: 1, fixIcao: "AED    EDAA " } });
  await pollFor(d, VFR_ROUTE);
  d.sim["AUTOPILOT ALTITUDE LOCK VAR:1"] = 2500;
  d.dialog.accepts[0](null, true);
  await d.p.loads;
  await settle();
  assert.deepEqual(d.inserted, ["USD    VRP01"]);
  assert.deepEqual(d.keys, [3000]);
});

/**
 * Timers that fire the read back's at once, and keep those of the
 * avionics' power lasting SETUP_POWER_MS, pending, until stable fires
 * the oldest: { setTimeout, clearTimeout, stable, pending, started },
 * started counting them.
 */
function powerClock() {
  const pending = [];
  const k = {
    pending,
    started: 0,
    setTimeout: (fn, ms) => {
      if (ms === 2000) {
        return setImmediate(fn);
      }
      if (ms === 5000) {
        const t = { fn };
        k.started++;
        pending.push(t);
        return t;
      }
      return null;
    },
    clearTimeout: (t) => {
      const i = pending.indexOf(t);
      if (i >= 0) {
        pending.splice(i, 1);
      } else if (t && !t.fn) {
        clearImmediate(t);
      }
    },
    stable: () => {
      const t = pending.shift();
      if (t) {
        t.fn();
      }
    },
  };
  return k;
}

/** withAutopilot's, cold and dark, with powerClock's timers: { g, k }. */
async function coldAutopilot(values) {
  const k = powerClock();
  const g = await withAutopilot(
    Object.assign({ "ELECTRICAL AVIONICS BUS VOLTAGE": 0 }, values),
    { clock: k },
  );
  return { g, k };
}

// What the cockpit set-up does, cold and dark: it waits for the
// avionics' power, which the power signals tell.
const COLD_WAITS =
  "Cockpit set-up waits for the avionics' power\n" +
  "Power: avionics bus 0 V, avionics circuit off, main bus 0 V," +
  " avionics master off, general panel off";

test("cockpit set-up: what it does while it waits goes to SkyDemonConnect, for its log and the EFB app", async () => {
  const { g } = await coldAutopilot();
  await pollFor(g, VFR_ROUTE);
  // With what the power signals say, at once.
  assert.equal(g.p.setup.state, COLD_WAITS);
  assert.match(
    g.p.pollUrl(),
    new RegExp("&setupState=" + escapeRe(queryEncoded(g.p.setup.state)) + "$"),
  );
  // Beside what one before did, e.g. the airport's alone.
  g.p.setupDone = "Cockpit set: QNH 1013";
  assert.ok(
    g.p.pollUrl().endsWith("&setupState=" + queryEncoded(g.p.setup.state)),
  );
  // Once done, what it did instead.
  g.p.setup.done = true;
  assert.doesNotMatch(g.p.pollUrl(), /setupState/);
});

test("cockpit set-up, autopilot altitude: cold and dark, set once the avionics' power lasted, at the start", async () => {
  const { g, k } = await coldAutopilot();
  await pollFor(g, VFR_ROUTE);
  assert.deepEqual(g.inserted, ["USD    VRP01"]);
  assert.deepEqual(g.keys, []);
  await pollFor(g, VFR_ROUTE);
  assert.deepEqual(g.keys, []);
  assert.equal(
    g.scope.logged.log.filter((l) => l.includes("waits for the avionics"))
      .length,
    1,
  );
  // Below 10 V, none; a 12 V system's battery is enough.
  g.sim["ELECTRICAL AVIONICS BUS VOLTAGE"] = 9;
  await pollFor(g, VFR_ROUTE);
  k.stable();
  assert.deepEqual(g.keys, []);
  // The preselector as the autopilot shows it as it boots, which isn't
  // the pilot's: set once the power has lasted 5 s.
  g.sim["ELECTRICAL AVIONICS BUS VOLTAGE"] = 12;
  await pollFor(g, VFR_ROUTE);
  g.sim["AUTOPILOT ALTITUDE LOCK VAR:1"] = 1200;
  await pollFor(g, VFR_ROUTE);
  assert.deepEqual(g.keys, []);
  k.stable();
  await pollFor(g, VFR_ROUTE);
  assert.deepEqual(g.keys, [3000]);
  assert.equal(
    g.scope.screen.textContent,
    "SkyDemonConnect: Cockpit set: ALT 3000, HDG 090",
  );

  // The avionics circuit on counts as power, where the bus says none.
  const c = await coldAutopilot();
  await pollFor(c.g, VFR_ROUTE);
  c.g.sim["CIRCUIT AVIONICS ON"] = 1;
  await pollFor(c.g, VFR_ROUTE);
  c.k.stable();
  await pollFor(c.g, VFR_ROUTE);
  assert.deepEqual(c.g.keys, [3000]);

  // So does the main bus with the avionics master switch on, for an
  // aircraft whose own electrical system fills neither; not the main
  // bus alone.
  const m = await coldAutopilot({ "ELECTRICAL MAIN BUS VOLTAGE": 28 });
  await pollFor(m.g, VFR_ROUTE);
  m.k.stable();
  await pollFor(m.g, VFR_ROUTE);
  assert.deepEqual(m.g.keys, []);
  m.g.sim["AVIONICS MASTER SWITCH:1"] = 1;
  await pollFor(m.g, VFR_ROUTE);
  m.k.stable();
  await pollFor(m.g, VFR_ROUTE);
  assert.deepEqual(m.g.keys, [3000]);

  // Power only as the route loads, after the poll: set once it lasted.
  const late = await coldAutopilot();
  await pollFor(late.g, null);
  late.g.sim["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  late.g.p.lastId = "r";
  late.g.p.setupFor = "r";
  await late.g.p.loadNow(VFR_ROUTE, true);
  await settle();
  assert.deepEqual(late.g.keys, []);
  late.k.stable();
  await pollFor(late.g, VFR_ROUTE);
  assert.deepEqual(late.g.keys, [3000]);

  // Power lost in between starts the wait anew, one timer at a time.
  const lost = await coldAutopilot();
  await pollFor(lost.g, VFR_ROUTE);
  lost.g.sim["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await pollFor(lost.g, VFR_ROUTE);
  await pollFor(lost.g, VFR_ROUTE);
  assert.equal(lost.k.started, 1);
  lost.g.sim["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
  await pollFor(lost.g, VFR_ROUTE);
  assert.equal(lost.k.pending.length, 0);
  lost.g.sim["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await pollFor(lost.g, VFR_ROUTE);
  assert.deepEqual(lost.g.keys, []);
  lost.k.stable();
  await pollFor(lost.g, VFR_ROUTE);
  assert.deepEqual(lost.g.keys, [3000]);

  // Lost between two polls as it would have lasted: none taken then.
  const blink = await coldAutopilot();
  await pollFor(blink.g, VFR_ROUTE);
  blink.g.sim["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await pollFor(blink.g, VFR_ROUTE);
  blink.g.sim["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
  blink.k.stable();
  blink.g.sim["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await pollFor(blink.g, VFR_ROUTE);
  assert.deepEqual(blink.g.keys, []);
  blink.k.stable();
  await pollFor(blink.g, VFR_ROUTE);
  assert.deepEqual(blink.g.keys, [3000]);

  // Also with power from the flight's start, lost before the route came.
  const wk = powerClock();
  const warm = await withAutopilot({}, { clock: wk });
  await pollFor(warm, null);
  warm.sim["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
  await pollFor(warm, null);
  warm.sim["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await pollFor(warm, VFR_ROUTE);
  assert.deepEqual(warm.keys, []);
  wk.stable();
  await pollFor(warm, VFR_ROUTE);
  assert.deepEqual(warm.keys, [3000]);

  // A new flight forgets the route waiting.
  const left = await withAutopilot({ "ELECTRICAL AVIONICS BUS VOLTAGE": 0 });
  await pollFor(left, VFR_ROUTE);
  left.p.newFlight();
  askNow(left.p);
  left.sim["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await pollFor(left, null);
  assert.deepEqual(left.keys, []);

  // Power only once the aircraft left the start: not set.
  const away = await withAutopilot({ "ELECTRICAL AVIONICS BUS VOLTAGE": 0 });
  await pollFor(away, VFR_ROUTE);
  Object.assign(away.sim, {
    "PLANE LONGITUDE": 6,
    "ELECTRICAL AVIONICS BUS VOLTAGE": 28,
  });
  await pollFor(away, VFR_ROUTE);
  away.sim["PLANE LONGITUDE"] = 7;
  await pollFor(away, VFR_ROUTE);
  assert.deepEqual(away.keys, []);
});

test("cockpit set-up, autopilot altitude: not taken by the aircraft is said once a flight", async () => {
  const g = await withAutopilot({}, { ignores: true });
  await pollFor(g, VFR_ROUTE);
  // Its reads wait for their timers.
  await settle();
  // Sent once more, as the first didn't move it.
  assert.deepEqual(g.keys, [3000, 3000]);
  assert.equal(
    g.scope.screen.textContent,
    "SkyDemonConnect: Cockpit set: HDG 090; not taken: ALT",
  );
  // Said as a warning.
  assert.match(
    g.scope.logged.error.join("\n"),
    /Autopilot altitude 3,000 ft not taken/,
  );
  // A newer route in the same flight tries nothing.
  await pollFor(g, Object.assign({}, VFR_ROUTE, { id: "r2" }));
  assert.deepEqual(g.keys, [3000, 3000]);
  assert.equal(g.scope.screen.textContent, "SkyDemonConnect: EDAA-EDBB loaded");
  // A new flight tries again.
  g.p.newFlight();
  askNow(g.p);
  ownLoad(g.scope, g.p);
  await pollFor(g, VFR_ROUTE);
  await settle();
  assert.deepEqual(g.keys, Array(4).fill(3000));

  // Read back within half a step it is taken, e.g. by an autopilot of
  // 20 ft steps.
  const near = await withAutopilot({}, { ignores: true });
  near.sim["AUTOPILOT ALTITUDE LOCK VAR:1"] = 3040;
  await pollFor(near, VFR_ROUTE);
  assert.equal(
    near.scope.screen.textContent,
    "SkyDemonConnect: Cockpit set: ALT 3000, HDG 090",
  );
  const off = await withAutopilot({}, { ignores: true });
  off.sim["AUTOPILOT ALTITUDE LOCK VAR:1"] = 2950;
  await pollFor(off, VFR_ROUTE);
  await settle();
  assert.match(off.scope.screen.textContent, /not taken: ALT$/);
});

test("cockpit set-up, autopilot altitude: not taken, said once, also where what the aircraft holds changed by the re-check", async () => {
  // Its indicated altitude drifting by a foot a read, as in the air.
  const g = await withAutopilot(
    {},
    { ignores: true, timers: [2000, 10000, 500] },
  );
  let feet = 1200;
  Object.defineProperty(g.sim, "INDICATED ALTITUDE", {
    configurable: true,
    get: () => feet++,
  });
  await pollFor(g, VFR_ROUTE);
  // Its reads wait for their timers.
  for (let i = 0; i < 3; i++) {
    await settle();
  }
  // Set again by the re-check, not taken again: each sent twice, as the
  // first didn't move it.
  assert.deepEqual(g.keys, Array(4).fill(3000));
  assert.equal(
    g.scope.logged.error.filter((l) => /Autopilot altitude/.test(l)).length,
    1,
  );
  assert.equal(
    setupLines(g)[0],
    "Autopilot altitude 3,000 ft not taken by this aircraft",
  );
  // What the aircraft holds, in the log, once.
  assert.equal(
    g.scope.logged.error.filter((l) =>
      /cockpit set-up: ALT 3000, the aircraft holds: indicated altitude 1200 ft, /.test(
        l,
      ),
    ).length,
    1,
    g.scope.logged.error.join("\n"),
  );
  assert.match(
    g.scope.logged.log.join("\n"),
    /ALT at 0, not taken at first: set again/,
  );
});

/**
 * Gives g's binder an event bus that tells whether the avionics'
 * altitude select is initialised, as WT's AltitudeSelectManager
 * publishes it, cached: initialized, or nothing with undefined. The
 * preselector's key event that changes it initialises it, one to the
 * altitude it holds already doesn't, unless o.stays keeps it so for
 * good; o.late tells it a moment later, as another instrument's would.
 * With o.steps it takes a set as a step, as the G1000 NXi's and the G3X
 * Touch's: by 1000 ft where more than 999 ft away, else by 100 ft, the
 * first from the INDICATED ALTITUDE while not initialised, and drops
 * another until the step's lock ends, at the next timer. Returns
 * { bus, subs, tell }, bus its state, subs how often it was subscribed
 * to, tell(v) tells v.
 */
function altSelect(g, initialized, o) {
  const opts = o || {};
  /** @type {((v: boolean) => void)[]} */
  const handlers = [];
  const told = {
    bus: initialized,
    subs: 0,
    tell: (v) => {
      told.bus = v;
      handlers.forEach((h) => h(v));
    },
  };
  g.p.binder.bus = {
    on: (topic, handler) => {
      assert.equal(topic, "alt_select_is_initialized");
      told.subs++;
      handlers.push(handler);
      if (told.bus !== undefined) {
        handler(told.bus);
      }
      return {};
    },
  };
  const name = "AUTOPILOT ALTITUDE LOCK VAR:1";
  const take = Object.getOwnPropertyDescriptor(g.sim, ALT_KEY).set;
  let locked = false;
  Object.defineProperty(g.sim, ALT_KEY, {
    configurable: true,
    set: (v) => {
      const held = g.sim[name] || 0;
      take(v);
      if (v === held || locked) {
        g.sim[name] = held;
        return;
      }
      if (opts.steps) {
        const start =
          told.bus === false ? g.sim["INDICATED ALTITUDE"] || 0 : held;
        const dir = v < held ? -1 : 1;
        const big = Math.abs(v - held) > 999 && start % 100 === 0;
        const base = (dir > 0 ? Math.floor : Math.ceil)(start / 100) * 100;
        g.sim[name] = base + dir * (big ? 1000 : 100);
        locked = true;
        setImmediate(() => {
          locked = false;
        });
      }
      if (told.bus === false && !opts.stays) {
        if (opts.late) {
          told.bus = null;
          setImmediate(() => told.tell(true));
        } else {
          told.tell(true);
        }
      }
    },
  });
  return told;
}

/** What the set-up logs of the nudge from 3000, ALT then at now. */
function altNudged(now) {
  return (
    "[SkyDemonConnect] cockpit set-up: ALT 3000 not initialised by the" +
    " avionics: sent 3100 first, ALT now " +
    now
  );
}

// What the set-up logs of an altitude select it initialised, at 3000.
const ALT_INITIALISED =
  "[SkyDemonConnect] cockpit set-up: ALT 3000, initialised by the avionics now";

test("cockpit set-up, autopilot altitude: an altitude select not initialised, at the altitude already, is stepped away and back", async () => {
  // At 3000 from a flight before: the key event to it would be ignored.
  const g = await withAutopilot({ "AUTOPILOT ALTITUDE LOCK VAR:1": 3000 });
  const told = altSelect(g, false);
  await pollFor(g, VFR_ROUTE);
  assert.deepEqual(g.keys, [3100, 3000]);
  assert.equal(g.sim["AUTOPILOT ALTITUDE LOCK VAR:1"], 3000);
  assert.equal(told.bus, true);
  assert.equal(told.subs, 1);
  assert.equal(
    g.scope.screen.textContent,
    "SkyDemonConnect: Cockpit set: ALT 3000, HDG 090",
  );
  assert.equal(
    setupLines(g)[0],
    "Autopilot altitude 3,000 ft: the route's first leg",
  );
  const log = g.scope.logged.log;
  assert.deepEqual(
    log.filter((l) => /cockpit set-up: ALT /.test(l)),
    [altNudged(3100), ALT_INITIALISED],
    log.join("\n"),
  );
  assert.doesNotMatch(g.scope.logged.error.join("\n"), /ALT|Autopilot/);

  // Told a moment later, by the instrument that holds it: read again.
  const late = await withAutopilot({ "AUTOPILOT ALTITUDE LOCK VAR:1": 3000 });
  altSelect(late, false, { late: true });
  await pollFor(late, VFR_ROUTE);
  assert.deepEqual(late.keys, [3100, 3000]);
  assert.equal(
    late.scope.screen.textContent,
    "SkyDemonConnect: Cockpit set: ALT 3000, HDG 090",
  );
  assert.ok(
    late.scope.logged.log.includes(ALT_INITIALISED),
    late.scope.logged.log.join("\n"),
  );
});

test("cockpit set-up, autopilot altitude: an altitude select not initialised that takes a set as a step is stepped from the indicated altitude", async () => {
  // At 650 ft: 3100 is one step up from there, then the steps to 3000,
  // each after the one before's lock.
  const g = await withAutopilot({
    "AUTOPILOT ALTITUDE LOCK VAR:1": 3000,
    "INDICATED ALTITUDE": 650,
  });
  const told = altSelect(g, false, { steps: true });
  const seen = [];
  const sent = Object.getOwnPropertyDescriptor(g.sim, ALT_KEY).set;
  Object.defineProperty(g.sim, ALT_KEY, {
    configurable: true,
    set: (v) => {
      sent(v);
      seen.push(g.sim["AUTOPILOT ALTITUDE LOCK VAR:1"]);
    },
  });
  await pollFor(g, VFR_ROUTE);
  await settle();
  assert.deepEqual(g.keys, [3100].concat(Array(5).fill(3000)));
  assert.deepEqual(seen, [700, 1700, 2700, 2800, 2900, 3000]);
  assert.equal(told.bus, true);
  assert.equal(
    g.scope.screen.textContent,
    "SkyDemonConnect: Cockpit set: ALT 3000, HDG 090",
  );
  // The nudge, then the steps from where it left it, then the state.
  assert.deepEqual(
    g.scope.logged.log.filter((l) => /cockpit set-up: ALT /.test(l)),
    [
      altNudged(700),
      "[SkyDemonConnect] cockpit set-up: ALT 700 stepped by K:AP_ALT_VAR_SET_ENGLISH: 5 x, ALT now 3000",
      ALT_INITIALISED,
    ],
  );
  assert.doesNotMatch(g.scope.logged.error.join("\n"), /ALT|Autopilot/);

  // At 12000 ft: up to 12100, then down by 1000 ft and the last 100.
  const high = await withAutopilot({
    "AUTOPILOT ALTITUDE LOCK VAR:1": 3000,
    "INDICATED ALTITUDE": 12000,
  });
  altSelect(high, false, { steps: true });
  await pollFor(high, VFR_ROUTE);
  // Its reads wait for their timers.
  for (let i = 0; i < 3; i++) {
    await settle();
  }
  assert.deepEqual(high.keys, [3100].concat(Array(10).fill(3000)));
  assert.equal(high.sim["AUTOPILOT ALTITUDE LOCK VAR:1"], 3000);
  assert.equal(
    high.scope.screen.textContent,
    "SkyDemonConnect: Cockpit set: ALT 3000, HDG 090",
  );
  assert.ok(
    high.scope.logged.log.includes(
      "[SkyDemonConnect] cockpit set-up: ALT 12100 stepped by K:AP_ALT_VAR_SET_ENGLISH: 10 x, ALT now 3000",
    ),
    high.scope.logged.log.join("\n"),
  );
});

test("cockpit set-up, autopilot altitude: sent once where the altitude select is initialised, not told, or elsewhere", async () => {
  for (const [why, initialized, at] of [
    ["initialised, at it already", true, 3000],
    ["not told, at it already", undefined, 3000],
    ["not initialised, elsewhere", false, 0],
    ["no bus, at it already", null, 3000],
  ]) {
    const g = await withAutopilot({ "AUTOPILOT ALTITUDE LOCK VAR:1": at });
    const told = initialized === null ? null : altSelect(g, initialized);
    await pollFor(g, VFR_ROUTE);
    assert.deepEqual(g.keys, [3000], why);
    assert.equal(g.sim["AUTOPILOT ALTITUDE LOCK VAR:1"], 3000, why);
    if (told && initialized === false) {
      // The key event to another altitude initialised it.
      assert.equal(told.bus, true, why);
    }
    assert.equal(
      g.scope.screen.textContent,
      "SkyDemonConnect: Cockpit set: ALT 3000, HDG 090",
      why,
    );
    assert.doesNotMatch(
      g.scope.logged.log.concat(g.scope.logged.error).join("\n"),
      /not initialised/,
      why,
    );
  }
});

test("cockpit set-up, autopilot altitude: an altitude select still not initialised once stepped is not taken, said, and stepped again", async () => {
  const g = await withAutopilot(
    { "AUTOPILOT ALTITUDE LOCK VAR:1": 3000 },
    { timers: [2000, 10000, 500] },
  );
  altSelect(g, false, { stays: true });
  await pollFor(g, VFR_ROUTE);
  for (let i = 0; i < 3; i++) {
    await settle();
  }
  // Stepped again by the re-check.
  assert.deepEqual(g.keys, [3100, 3000, 3100, 3000]);
  assert.equal(
    g.scope.screen.textContent,
    "SkyDemonConnect: Cockpit set: HDG 090; not taken: ALT",
  );
  assert.equal(
    setupLines(g)[0],
    "Autopilot altitude 3,000 ft not taken by this aircraft (no altitude selected on the avionics)",
  );
  const still =
    "[SkyDemonConnect] cockpit set-up: ALT 3000, still not initialised by the avionics";
  assert.equal(
    g.scope.logged.error.filter((l) => l === still).length,
    2,
    g.scope.logged.error.join("\n"),
  );
  assert.equal(
    g.scope.logged.error.filter((l) => /Autopilot altitude/.test(l)).length,
    1,
  );
});

test("cockpit set-up, autopilot altitude: an altitude select not initialised at the read back, initialised by the re-check, is taken then", async () => {
  // Initialised by then, e.g. by the pilot's knob: set again as any.
  const bus = { told: /** @type {any} */ (null) };
  let readBack = false;
  let tell = true;
  const g = await withAutopilot(
    { "AUTOPILOT ALTITUDE LOCK VAR:1": 3000 },
    {
      clock: {
        setTimeout: (fn, ms) => {
          if (ms === 2000) {
            setImmediate(() => {
              fn();
              readBack = true;
            });
          } else if (ms === 500 || (ms === 10000 && readBack)) {
            if (ms === 10000 && tell) {
              tell = false;
              bus.told.tell(true);
            }
            setImmediate(fn);
          }
          return null;
        },
        clearTimeout: () => {},
      },
    },
  );
  bus.told = altSelect(g, false, { stays: true });
  await pollFor(g, VFR_ROUTE);
  for (let i = 0; i < 3; i++) {
    await settle();
  }
  assert.equal(tell, false);
  assert.deepEqual(g.keys, [3100, 3000, 3000]);
  assert.ok(
    g.scope.logged.error.includes(
      "[SkyDemonConnect] cockpit set-up: ALT 3000, still not initialised by the avionics",
    ),
    g.scope.logged.error.join("\n"),
  );
  assert.equal(
    setupLines(g)[0],
    "Autopilot altitude 3,000 ft: the route's first leg (set again after the aircraft didn't take it at first)",
  );
  assert.equal(
    g.scope.screen.textContent,
    "SkyDemonConnect: Cockpit set: ALT 3000, HDG 090",
  );
});

test("altitudeSet: no nudge once the set-up ended before it, and no wait for the altitude select once it ended during it", async () => {
  // An altitude select not initialised at 3000, which stays so, e.g. as
  // a tap's set-up took over: before the nudge, and during it.
  const run = async (live) => {
    const sim = { "AUTOPILOT ALTITUDE LOCK VAR:1": 3000 };
    const { keys } = cockpitKeys(sim);
    const delays = [];
    const scope = plugin(sim, {}, FRAMEWORK, null, {
      setTimeout: (fn, ms) => {
        delays.push(ms);
        return ms === 500 ? setImmediate(fn) : null;
      },
      clearTimeout: () => {},
    });
    const step = { key: "alt", want: 3000, line: "", notTaken: "" };
    await scope.altitudeSet(
      step,
      () => live(keys),
      () => false,
    );
    return { keys, delays };
  };
  const before = await run(() => false);
  assert.deepEqual(before.keys, [3000]);
  const during = await run((keys) => keys.length === 0);
  assert.deepEqual(during.keys, [3100, 3000]);
  assert.ok(!during.delays.includes(500), String(during.delays));
});

test("cockpit set-up, autopilot altitude: one changed before the read back is neither taken nor not, its line says so", async () => {
  let readBack = () => {};
  const clock = {
    setTimeout: (fn, ms) => {
      if (ms === 2000) {
        readBack = fn;
      }
      return null;
    },
    clearTimeout: () => {},
  };
  // With what the aircraft holds of its altitude after it, for the log.
  const g = await withAutopilot(
    {
      "INDICATED ALTITUDE": 1203.4,
      "AUTOPILOT ALTITUDE LOCK VAR:3": 2000,
      "AUTOPILOT ALTITUDE SLOT INDEX": 1,
      "AUTOPILOT MASTER": 1,
    },
    { clock },
  );
  await pollFor(g, VFR_ROUTE);
  assert.deepEqual(g.keys, [3000]);
  g.sim["AUTOPILOT ALTITUDE LOCK VAR:1"] = 5500;
  readBack();
  await settle();
  assert.equal(
    g.scope.screen.textContent,
    "SkyDemonConnect: Cockpit set: HDG 090",
  );
  assert.doesNotMatch(g.scope.logged.error.join("\n"), /not taken/);
  for (const line of [
    "[SkyDemonConnect] cockpit set-up: Autopilot altitude 3,000 ft: changed to 5,500 ft meanwhile",
    "[SkyDemonConnect] cockpit set-up: ALT 3000, the aircraft holds: indicated altitude 1203 ft," +
      " AUTOPILOT ALTITUDE LOCK VAR:1 5500 ft, :2 0 ft, :3 2000 ft, slot 1, autopilot on, altitude hold off",
  ]) {
    assert.ok(g.scope.logged.log.includes(line), g.scope.logged.log.join("\n"));
  }
  // Not again in that flight, but in the next.
  await pollFor(g, Object.assign({}, VFR_ROUTE, { id: "r2" }));
  assert.deepEqual(g.keys, [3000]);
  g.p.newFlight();
  askNow(g.p);
  ownLoad(g.scope, g.p);
  await pollFor(g, VFR_ROUTE);
  assert.deepEqual(g.keys, [3000, 3000]);
});

// An IFR route filed at FL80, as a SimBrief import writes it: its legs
// at the route's level, Level="MSL", which SkyDemonConnect serves as the
// route's, but its first leg, at 3000 ft of its own.
const IFR_ROUTE = Object.assign({}, LOAD_ROUTE, {
  vfr: false,
  levelFt: 8000,
  flightLevel: true,
  points: LOAD_ROUTE.points.map((p, i) =>
    i === 2 ? Object.assign({}, p, { levelFt: 8000, flightLevel: true }) : p,
  ),
});

test("cockpit set-up, autopilot altitude: an IFR route's filed level, also SkyDemon's IFR+VFR", async () => {
  // SkyDemonConnect serves Rules="Mixed" as not VFR, as IFR, and an
  // older one no vfr at all.
  for (const rules of [{ vfr: false }, { vfr: undefined }]) {
    const g = await withAutopilot();
    await pollFor(g, Object.assign({}, IFR_ROUTE, rules));
    assert.equal(g.inserted.length, 1);
    assert.deepEqual(g.keys, [8000]);
    assert.equal(
      g.scope.screen.textContent,
      "SkyDemonConnect: Cockpit set: ALT FL80, HDG 090",
    );
    assert.match(
      g.scope.logged.log.join("\n"),
      /Autopilot altitude FL80: the route's filed level/,
    );
  }

  // In feet, its legs only at the route's level.
  const g = await withAutopilot();
  await pollFor(
    g,
    Object.assign({}, LOAD_ROUTE, {
      vfr: false,
      levelFt: 8000,
      points: LOAD_ROUTE.points.map((p, i) =>
        i === 0 ? p : Object.assign({}, p, { levelFt: 8000 }),
      ),
    }),
  );
  assert.deepEqual(g.keys, [8000]);
  assert.match(
    g.scope.logged.log.join("\n"),
    /Autopilot altitude 8,000 ft: the route's filed level/,
  );
});

test("cockpit set-up, autopilot altitude: an IFR route is filed at its highest leg's level where none is at its own", async () => {
  // SkyDemon keeps the route's where the pilot changed all its legs.
  const g = await withAutopilot();
  await pollFor(g, Object.assign({}, IFR_ROUTE, { levelFt: 5000 }));
  assert.deepEqual(g.keys, [8000]);
  assert.match(
    g.scope.logged.log.join("\n"),
    /Autopilot altitude FL80: the route's filed level/,
  );
});

test("cockpit set-up, autopilot altitude: an IFR route without a level is set by its first leg's, without any not at all", async () => {
  const g = await withAutopilot();
  await pollFor(g, Object.assign({}, LOAD_ROUTE, { vfr: false }));
  assert.deepEqual(g.keys, [3000]);
  assert.match(
    g.scope.logged.log.join("\n"),
    /Autopilot altitude 3,000 ft: the route's first leg/,
  );

  const none = await withAutopilot();
  await pollFor(
    none,
    Object.assign({}, LOAD_ROUTE, {
      vfr: false,
      points: LOAD_ROUTE.points.map((p) =>
        Object.assign({}, p, { levelFt: 0 }),
      ),
    }),
  );
  assert.deepEqual(none.keys, []);
  assert.equal(
    none.scope.screen.textContent,
    "SkyDemonConnect: Cockpit set: HDG 090",
  );
  assert.match(
    none.scope.logged.log.join("\n"),
    /Autopilot altitude not set: no altitude in the route/,
  );
});

test("cockpit set-up, autopilot altitude: by the KAS 297B's knob where the key event doesn't take", async () => {
  // Black Square's Bonanza: its circuit on, its self-test off, its
  // selector at 9200, which the key event leaves as it is.
  const g = await withAutopilot(
    {
      TITLE: "Black Square Bonanza G36 Test",
      "CIRCUIT ON:61": 1,
      "AUTOPILOT ALTITUDE LOCK VAR:1": 9200,
    },
    { ignores: true, timers: [2000, 500, 50] },
  );
  const events = kasKnob(g.sim);
  await pollFor(g, IFR_ROUTE);
  // Each click waits for its timer.
  for (let i = 0; i < 4; i++) {
    await settle();
  }
  assert.deepEqual(g.keys, [8000]);
  assert.deepEqual(
    events,
    ["H:kas297b_1000_DEC"].concat(Array(2).fill("H:kas297b_100_DEC")),
  );
  assert.equal(g.sim["AUTOPILOT ALTITUDE LOCK VAR:1"], 8000);
  assert.equal(
    g.scope.screen.textContent,
    "SkyDemonConnect: Cockpit set: ALT FL80, HDG 090",
  );
  assert.match(
    g.scope.logged.log.join("\n"),
    /Autopilot altitude FL80: the route's filed level \(KAS 297B, by its knob\)/,
  );

  // Saved again with another level, the selector at it already, e.g.
  // the pilot's: set by no click, not said to stay.
  events.length = 0;
  g.sim["AUTOPILOT ALTITUDE LOCK VAR:1"] = 9000;
  await pollFor(
    g,
    Object.assign({}, IFR_ROUTE, {
      id: "i1",
      savedAt: (IFR_ROUTE.savedAt || 0) + 60000,
      levelFt: 9000,
      points: IFR_ROUTE.points.map((p, i) =>
        i === 2 ? Object.assign({}, p, { levelFt: 9000 }) : p,
      ),
    }),
  );
  for (let i = 0; i < 4; i++) {
    await settle();
  }
  assert.deepEqual(events, []);
  assert.equal(g.sim["AUTOPILOT ALTITUDE LOCK VAR:1"], 9000);
  assert.deepEqual(
    setupLines(g).filter((l) => / stays, /.test(l)),
    [],
  );
  assert.match(
    setupLines(g)[0],
    /^Autopilot altitude FL90: .*changed with the route/,
  );

  // More clicks than it may turn: none, and not taken.
  const far = await withAutopilot(
    {
      TITLE: "Black Square Bonanza G36 Test",
      "CIRCUIT ON:61": 1,
      "AUTOPILOT ALTITUDE LOCK VAR:1": 0,
    },
    { ignores: true, timers: [2000, 500, 50] },
  );
  const none = kasKnob(far.sim);
  await pollFor(
    far,
    Object.assign({}, IFR_ROUTE, {
      levelFt: 45900,
      points: IFR_ROUTE.points.map((p, i) =>
        i === 2 ? Object.assign({}, p, { levelFt: 45900 }) : p,
      ),
    }),
  );
  await settle();
  assert.deepEqual(none, []);
  assert.match(far.scope.logged.error.join("\n"), /more than 50 clicks/);
  assert.match(far.scope.screen.textContent, /not taken: ALT$/);
});

test("cockpit set-up, autopilot altitude: a flight left before the read back says nothing", async () => {
  let readBack = () => {};
  const g = await withAutopilot(
    {},
    {
      clock: {
        setTimeout: (fn, ms) => {
          if (ms === 2000) {
            readBack = fn;
          }
          return null;
        },
        clearTimeout: () => {},
      },
    },
  );
  await pollFor(g, VFR_ROUTE);
  assert.deepEqual(g.keys, [3000]);
  g.p.newFlight();
  readBack();
  await settle();
  assert.equal(g.scope.screen.textContent, "SkyDemonConnect: EDAA-EDBB loaded");
});

// The sim's airport at EDAA with its ATIS, Delivery and Ground, and the
// VORs and the NDB of NAV_ROUTE, which goes by them.
const EDAA = Object.assign(fac("A", "EDAA", 50, 7), {
  frequencies: [
    { type: 1, freqMHz: 123.13, name: "ATIS" },
    { type: 7, freqMHz: 121.855, name: "DELIVERY" },
    { type: 5, freqMHz: 121.9, name: "GROUND" },
  ],
});
const INN = Object.assign(fac("V", "INN", 50, 7.3), { freqMHz: 115, type: 2 });
const DR = Object.assign(fac("N", "DR", 50, 7.5), { freqMHz: 340.5 });
const LEG = Object.assign(fac("V", "LEG", 50, 7.7), { freqMHz: 112.3 });
const NAV_FACILITIES = [EDAA, fac("A", "EDBB", 50, 8), INN, DR, LEG];

// Two more VORs, SPR north of the way, and WLD.
const SPR = Object.assign(fac("V", "SPR", 50.3, 7.6), { freqMHz: 116.6 });
const WLD = Object.assign(fac("V", "WLD", 50.1, 7.9), { freqMHz: 117.8 });

/**
 * NAV_ROUTE by the facilities of ids, in order, of NAV_FACILITIES, SPR
 * and WLD, and others, from EDAA to EDBB.
 * @param {string[]} ids
 */
function navRouteBy(ids, others) {
  const all = NAV_FACILITIES.concat([SPR, WLD], others || []);
  const at = (id) => all.find((f) => f.icao.substring(7).trim() === id);
  return Object.assign({}, NAV_ROUTE, {
    points: [NAV_ROUTE.points[0]]
      .concat(
        ids.map((id) => ({
          lat: at(id).lat,
          lon: at(id).lon,
          type: "RadioAid",
          levelFt: 4500,
        })),
      )
      .concat([NAV_ROUTE.points[4]]),
  });
}

// A VFR route from EDAA by INN, DR and LEG to EDBB, its first leg at
// 4500 ft, with fuel and a row of two seats planned.
const NAV_ROUTE = {
  id: "n",
  name: "Aa - Bb",
  savedAt: 1,
  vfr: true,
  fuelUnit: "L",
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
};

// An aircraft of two COM and two NAV radios and an ADF, its engine off
// and its parking brake set, with a Cessna's tanks and seats, in 3° west
// of magnetic variation: the first leg's course of 090 true is 093.
const FULL_COCKPIT = {
  "COM AVAILABLE:1": 1,
  "COM AVAILABLE:2": 1,
  "NAV AVAILABLE:1": 1,
  "NAV AVAILABLE:2": 1,
  "ADF AVAILABLE:1": 1,
  "NUMBER OF ENGINES": 1,
  "BRAKE PARKING POSITION": 1,
  MAGVAR: -3,
  "FUEL TANK LEFT MAIN CAPACITY": 20,
  "FUEL TANK RIGHT MAIN CAPACITY": 20,
  "FUEL WEIGHT PER GALLON": 6,
  "PAYLOAD STATION COUNT": 4,
  "PAYLOAD STATION NAME:1": "Pilot",
  "PAYLOAD STATION NAME:2": "Front Passenger",
  "PAYLOAD STATION NAME:3": "Rear Passengers",
  "PAYLOAD STATION NAME:4": "Baggage",
};

/**
 * withAutopilot's G1000 in FULL_COCKPIT, values besides, with the sim's
 * facilities of NAV_ROUTE, unless o.facilities, and o's other options.
 */
function withCockpit(values, opts) {
  return withAutopilot(
    Object.assign({}, FULL_COCKPIT, values),
    Object.assign({ facilities: NAV_FACILITIES }, opts),
  );
}

/**
 * The key events g's plugin sent that the fake sim doesn't take, see
 * cockpitKeys, e.g. another of the audio panel's: those it takes are
 * only g.all's, the others values of g.sim.
 */
function unknownKeys(g) {
  return Object.keys(g.sim).filter((name) => /^[KH]:/.test(name));
}

/** What the plugin's set-up did, its lines, as it hands them on. */
function setupLines(g) {
  return g.p.setupDone.split("\n").slice(1);
}

test("cockpit set-up: at the route's start, all at once, with one line on the MFD", async () => {
  const g = await withCockpit();
  await pollFor(g, NAV_ROUTE);
  assert.deepEqual(g.all, [
    ["K:AP_ALT_VAR_SET_ENGLISH", 4500],
    ["K:HEADING_BUG_SET", 93],
    ["K:VOR1_SET", 93],
    ["K:VOR2_SET", 93],
    ["K:COM2_RADIO_SET_HZ", 123130000],
    // No second ATIS: guard.
    ["K:COM2_STBY_RADIO_SET_HZ", 121500000],
    ["K:COM_RADIO_SET_HZ", 121855000],
    ["K:COM_STBY_RADIO_SET_HZ", 121900000],
    ["K:COM1_RECEIVE_SELECT", 1],
    ["K:COM2_RECEIVE_SELECT", 1],
    // Leapfrogging the VORs: INN, LEG on standby, and LEG on NAV2.
    ["K:NAV1_RADIO_SET_HZ", 115000000],
    ["K:NAV1_STBY_SET_HZ", 112300000],
    ["K:NAV2_RADIO_SET_HZ", 112300000],
    // 340.5 kHz as BCD32, four digits after the point.
    ["K:ADF_STBY_SET", 0x3405000],
  ]);
  // The fuel and payload as Load puts them.
  assert.equal(g.sim["FUEL TANK LEFT MAIN QUANTITY"], 10);
  assert.equal(g.sim["FUEL TANK RIGHT MAIN QUANTITY"], 10);
  assert.ok(
    Math.abs(g.sim["PAYLOAD STATION WEIGHT:1"] - 80 * 2.20462262) < 1e-9,
  );
  assert.equal(
    g.scope.screen.textContent,
    "SkyDemonConnect: Cockpit set: ALT 4500, HDG/CRS 093, COM DEL/ATIS, NAV INN/LEG, ADF DR, LOAD",
  );
  assert.deepEqual(setupLines(g), [
    "Autopilot altitude 4,500 ft: the route's first leg",
    "Heading bug 093°: the first leg's magnetic course, 090° true, variation 3° W",
    "NAV1 course 093°: the leg to INN's magnetic course, 090° true, variation 3° W",
    "NAV2 course 093°: the leg to LEG's magnetic course, 090° true, variation 3° W",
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
    "QNH not set: no altimeter in the sim",
    "NAV2 standby not set: no third VOR on the route",
  ]);
  assert.match(g.p.setupDone, /^Cockpit set: ALT 4500, HDG\/CRS 093/);
  assert.deepEqual(g.scope.logged.error, []);
  assert.match(
    g.scope.logged.log.join("\n"),
    /cockpit set-up: COM2 ATIS 123\.130: EDAA's/,
  );

  // Its next request tells SkyDemonConnect what it did, for the EFB
  // app's page, until a new flight.
  const urls = [];
  g.net.fetch = (url) => {
    urls.push(url);
    return Promise.resolve(answer(NAV_ROUTE));
  };
  await g.p.pollOnce();
  assert.match(
    urls[0],
    new RegExp("&setup=" + escapeRe(queryEncoded(g.p.setupDone))),
  );
  g.p.newFlight();
  askNow(g.p);
  await g.p.pollOnce();
  assert.doesNotMatch(urls[1], /&setup=/);
});

/**
 * NAV_FACILITIES with the names of names by ident, as MSFS has them.
 * @param {Record<string, string>} names
 */
function namedNavaids(names) {
  return NAV_FACILITIES.map((f) => {
    const id = f.icao.substring(7).trim();
    return names[id] ? Object.assign({}, f, { name: names[id] }) : f;
  });
}

// The NAV and ADF lines name each station in full too: openAIP's name of
// the point where it names that station by its ident, else MSFS's of it,
// but none that is its ident again, of any case; the MFD's line by its
// ident alone. INN is named by the sim's ident only, as SkyDemonConnect
// names it by MSFS's list, DR by openAIP after another station, LEG by
// openAIP by its ident.
test("cockpit set-up: the NAV and ADF lines name the stations in full", async () => {
  const g = await withCockpit(
    {},
    {
      facilities: namedNavaids({
        INN: "INNSBRUCK",
        DR: "DREIEICH",
        LEG: "LEGGEND",
      }),
    },
  );
  const points = NAV_ROUTE.points.slice();
  const named = (i, name, ident, from) => {
    points[i] = Object.assign({}, points[i], { name, ident, nameFrom: from });
  };
  named(1, "INN", "INN", "sim");
  named(2, "OTHERS", "OTH", "openaip");
  named(3, "Leg", "LEG", "openaip");
  await pollFor(g, Object.assign({}, NAV_ROUTE, { points }));
  const lines = setupLines(g).filter((l) =>
    /^(NAV\d|ADF)( standby)? \d/.test(l),
  );
  assert.deepEqual(lines, [
    "NAV1 115.00 INN (INNSBRUCK): the route's first VOR",
    "NAV1 standby 112.30 LEG (LEGGEND): the route's second VOR",
    "NAV2 112.30 LEG (LEGGEND): the route's second VOR",
    "ADF standby 340.5 DR (DREIEICH): the route's first NDB",
  ]);
  assert.equal(
    g.scope.screen.textContent,
    "SkyDemonConnect: Cockpit set: ALT 4500, HDG/CRS 093, COM DEL/ATIS, NAV INN/LEG, ADF DR, LOAD",
  );
});

// A long name is cut, so that the set-up's text keeps its last line,
// without a space before the ellipsis.
test("cockpit set-up: the NAV and ADF lines cut a long name", async () => {
  const long = (name) => (name + " ").repeat(10).substring(0, 80);
  const g = await withCockpit(
    {},
    {
      facilities: namedNavaids({
        INN: long("INNSBRUCK"),
        DR: "DREIEICH FRANKFURT NDB",
        LEG: long("LEGGEND"),
      }),
    },
  );
  await pollFor(g, NAV_ROUTE);
  const lines = setupLines(g);
  for (const line of [
    "NAV1 115.00 INN (INNSBRUCK INNSBRUCK…): the route's first VOR",
    "NAV1 standby 112.30 LEG (LEGGEND LEGGEND LEG…): the route's second VOR",
    "NAV2 112.30 LEG (LEGGEND LEGGEND LEG…): the route's second VOR",
    "ADF standby 340.5 DR (DREIEICH FRANKFURT…): the route's first NDB",
  ]) {
    assert.ok(lines.includes(line), lines.join("\n"));
  }
  assert.deepEqual(lines.slice(-2), [
    "QNH not set: no altimeter in the sim",
    "NAV2 standby not set: no third VOR on the route",
  ]);
});

// NAV1 to the route's first VOR, its standby to the second, NAV2 to the
// second, its standby to the third, as far as there are: the others
// stay, said so; each NAV radio's course the course in to its VOR on
// the leg to it, else the first leg's.
test("cockpit set-up: the NAV radios leapfrog the route's VORs, as many as there are", async () => {
  const course = (n, deg, leg) =>
    "NAV" +
    n +
    " course " +
    deg +
    "°: " +
    leg +
    " magnetic course, 090° true, variation 3° W";
  for (const [ids, keys, lines, mfd] of [
    [
      ["DR"],
      [
        ["K:VOR1_SET", 93],
        ["K:VOR2_SET", 93],
      ],
      [
        course(1, "093", "the first leg's"),
        course(2, "093", "the first leg's"),
        "NAV not set: no VOR on the route",
      ],
      "HDG/CRS 093, COM DEL/ATIS, ADF DR, FUEL/PAYLOAD",
    ],
    [
      ["INN", "DR"],
      [
        ["K:VOR1_SET", 93],
        ["K:VOR2_SET", 93],
        ["K:NAV1_RADIO_SET_HZ", 115000000],
      ],
      [
        course(1, "093", "the leg to INN's"),
        course(2, "093", "the first leg's"),
        "NAV1 115.00 INN: the route's first VOR",
        "NAV1 standby and NAV2 not set: no second VOR on the route",
      ],
      "HDG/CRS 093, COM DEL/ATIS, NAV INN, ADF DR, LOAD",
    ],
    [
      ["INN", "DR", "LEG"],
      [
        ["K:VOR1_SET", 93],
        ["K:VOR2_SET", 93],
        ["K:NAV1_RADIO_SET_HZ", 115000000],
        ["K:NAV1_STBY_SET_HZ", 112300000],
        ["K:NAV2_RADIO_SET_HZ", 112300000],
      ],
      [
        course(1, "093", "the leg to INN's"),
        course(2, "093", "the leg to LEG's"),
        "NAV1 115.00 INN: the route's first VOR",
        "NAV1 standby 112.30 LEG: the route's second VOR",
        "NAV2 112.30 LEG: the route's second VOR",
        "NAV2 standby not set: no third VOR on the route",
      ],
      "HDG/CRS 093, COM DEL/ATIS, NAV INN/LEG, ADF DR, LOAD",
    ],
    // WLD, the fourth, isn't tuned. SPR lies north of DR: NAV2's course
    // is the course in to it, on the leg to it; not on the MFD, which
    // has the EFB app's status line, see below.
    [
      ["INN", "DR", "SPR", "LEG", "WLD"],
      [
        ["K:VOR1_SET", 93],
        ["K:VOR2_SET", 15],
        ["K:NAV1_RADIO_SET_HZ", 115000000],
        ["K:NAV1_STBY_SET_HZ", 116600000],
        ["K:NAV2_RADIO_SET_HZ", 116600000],
        ["K:NAV2_STBY_SET_HZ", 112300000],
      ],
      [
        course(1, "093", "the leg to INN's"),
        "NAV2 course 015°: the leg to SPR's magnetic course, 012° true, variation 3° W",
        "NAV1 115.00 INN: the route's first VOR",
        "NAV1 standby 116.60 SPR: the route's second VOR",
        "NAV2 116.60 SPR: the route's second VOR",
        "NAV2 standby 112.30 LEG: the route's third VOR",
      ],
      "HDG/CRS1 093, COM DEL/ATIS, NAV INN/SPR, ADF, LOAD",
    ],
    // SPR, the only VOR, after DR: NAV1's course its own, NAV2's the
    // first leg's, as the heading bug's, by its label beside CRS1's.
    [
      ["DR", "SPR"],
      [
        ["K:VOR1_SET", 15],
        ["K:VOR2_SET", 93],
        ["K:NAV1_RADIO_SET_HZ", 116600000],
      ],
      [
        "NAV1 course 015°: the leg to SPR's magnetic course, 012° true, variation 3° W",
        course(2, "093", "the first leg's"),
        "NAV1 116.60 SPR: the route's first VOR",
        "NAV1 standby and NAV2 not set: no second VOR on the route",
      ],
      "HDG/CRS2 093, COM DEL/ATIS, NAV SPR, ADF DR, LOAD",
    ],
    // The first VOR not the first point: NAV1's course too the course in
    // to it, the heading bug the first leg's.
    [
      ["DR", "SPR", "LEG"],
      [
        ["K:VOR1_SET", 15],
        ["K:VOR2_SET", 171],
        ["K:NAV1_RADIO_SET_HZ", 116600000],
        ["K:NAV1_STBY_SET_HZ", 112300000],
        ["K:NAV2_RADIO_SET_HZ", 112300000],
      ],
      [
        "NAV1 course 015°: the leg to SPR's magnetic course, 012° true, variation 3° W",
        "NAV2 course 171°: the leg to LEG's magnetic course, 168° true, variation 3° W",
        "NAV1 116.60 SPR: the route's first VOR",
        "NAV1 standby 112.30 LEG: the route's second VOR",
        "NAV2 112.30 LEG: the route's second VOR",
        "NAV2 standby not set: no third VOR on the route",
      ],
      "HDG 093, COM DEL/ATIS, NAV SPR/LEG, ADF DR, LOAD",
    ],
  ]) {
    const g = await withCockpit(
      {},
      { facilities: NAV_FACILITIES.concat([SPR, WLD]) },
    );
    await pollFor(g, navRouteBy(ids));
    const what = ids.join(", ");
    assert.deepEqual(
      g.all.filter(([e]) => /^K:(NAV|VOR)/.test(e)),
      keys,
      what,
    );
    assert.deepEqual(
      setupLines(g).filter((l) => /^NAV(\d| not)/.test(l)),
      lines,
      what,
    );
    assert.equal(
      g.scope.screen.textContent,
      "SkyDemonConnect: Cockpit set: ALT 4500, " + mfd,
      what,
    );
    assert.deepEqual(g.scope.logged.error, [], what);
  }
});

// With NAV1 only, it takes the first VOR, its standby the second.
test("cockpit set-up: one NAV radio only tunes the first and second VORs", async () => {
  const g = await withCockpit(
    { "NAV AVAILABLE:2": 0 },
    { facilities: NAV_FACILITIES.concat([SPR, WLD]) },
  );
  await pollFor(g, navRouteBy(["INN", "DR", "SPR", "LEG"]));
  assert.deepEqual(
    g.all.filter(([e]) => /^K:(NAV|VOR)/.test(e)),
    [
      ["K:VOR1_SET", 93],
      ["K:NAV1_RADIO_SET_HZ", 115000000],
      ["K:NAV1_STBY_SET_HZ", 116600000],
    ],
  );
  assert.deepEqual(
    setupLines(g).filter((l) => /^NAV/.test(l)),
    [
      "NAV1 course 093°: the leg to INN's magnetic course, 090° true, variation 3° W",
      "NAV1 115.00 INN: the route's first VOR",
      "NAV1 standby 116.60 SPR: the route's second VOR",
      "NAV2 not set: no NAV2",
    ],
  );
});

// Each side is read back on its own: one the aircraft ignores is not
// taken, the MFD says which.
test("cockpit set-up: the NAV radios' actives and standbys are read back, each", async () => {
  const g = await withCockpit(
    {
      "NAV ACTIVE FREQUENCY:1": 110.5,
      "NAV STANDBY FREQUENCY:2": 110.5,
    },
    {
      facilities: NAV_FACILITIES.concat([SPR, WLD]),
      ignores: ["K:NAV1_RADIO_SET_HZ", "K:NAV2_STBY_SET_HZ"],
    },
  );
  await pollFor(g, navRouteBy(["INN", "DR", "SPR", "LEG"]));
  assert.deepEqual(
    setupLines(g).filter((l) => /^NAV\d( standby)? \d/.test(l)),
    [
      "NAV1 115.00 INN not taken by this aircraft",
      "NAV1 standby 116.60 SPR: the route's second VOR",
      "NAV2 116.60 SPR: the route's second VOR",
      "NAV2 standby 112.30 LEG not taken by this aircraft",
    ],
  );
  assert.equal(g.sim["NAV ACTIVE FREQUENCY:1"], 110.5);
  assert.equal(g.sim["NAV STANDBY FREQUENCY:1"], 116.6);
  assert.equal(g.sim["NAV ACTIVE FREQUENCY:2"], 116.6);
  assert.match(g.scope.screen.textContent, /; not taken: NAV1, NAV2 STBY$/);
});

test("cockpit set-up: the MFD's line fits, shortened from the last part", () => {
  const { setupSummary } = plugin(
    {},
    {},
    undefined,
    undefined,
    undefined,
    undefined,
  );
  assert.equal(setupSummary([], []), "");
  assert.equal(
    setupSummary(
      [
        ["ALT", "5500"],
        ["HDG/CRS", "075"],
        ["COM", "DEL/ATIS"],
        ["NAV", "INN"],
      ],
      [],
    ),
    "Cockpit set: ALT 5500, HDG/CRS 075, COM DEL/ATIS, NAV INN",
  );
  // A NAV radio's own course is the EFB app's, but where it is all.
  assert.equal(
    setupSummary(
      [
        ["HDG/CRS", "093"],
        ["CRS2", "015"],
        ["NAV", "INN/SPR"],
      ],
      [],
    ),
    "Cockpit set: HDG/CRS 093, NAV INN/SPR",
  );
  assert.equal(
    setupSummary([["CRS2", "015"]], [], true),
    "Cockpit set again: CRS2 015",
  );
  // The radios' values go from the last, the loads' name too.
  const radios = [
    ["ALT", "5500"],
    ["HDG/CRS", "075"],
    ["QNH", "1013"],
    ["COM", "DEL/ATIS"],
    ["NAV", "INN/LEG"],
    ["ADF", "DR"],
  ];
  assert.equal(
    setupSummary(radios, []),
    "Cockpit set: ALT 5500, HDG/CRS 075, QNH 1013, COM DEL/ATIS, NAV, ADF",
  );
  assert.equal(
    setupSummary(radios.concat([["FUEL/PAYLOAD", ""]]), []),
    "Cockpit set: ALT 5500, HDG/CRS 075, QNH 1013, COM DEL/ATIS, NAV, ADF, LOAD",
  );
  // The transponder is named only where all the others fit in full.
  const coded = (parts, code) => parts.concat([["XPDR", code]]);
  assert.equal(
    setupSummary(coded(radios.slice(0, 4), "7000"), []),
    "Cockpit set: ALT 5500, HDG/CRS 075, QNH 1013, COM DEL/ATIS, XPDR 7000",
  );
  const vor = radios.slice(0, 4).concat([["NAV", "INN"]]);
  assert.equal(
    setupSummary(coded(vor, "7000"), []),
    "Cockpit set: ALT 5500, HDG/CRS 075, QNH 1013, COM DEL/ATIS, NAV INN, XPDR",
  );
  const full = radios.slice(0, 5);
  for (const [parts, failed] of [
    [coded(full, "7000"), []],
    [full, ["XPDR"]],
    [coded(full, "7000").concat([["FUEL/PAYLOAD", ""]]), []],
  ]) {
    const line = setupSummary(parts, failed);
    assert.ok(line.length <= 75);
    assert.equal(
      line,
      setupSummary(
        parts.filter(([name]) => name !== "XPDR"),
        [],
      ),
    );
  }
  assert.equal(
    setupSummary([["COM", "GND/ATIS"]], ["XPDR"]),
    "Cockpit set: COM GND/ATIS; not taken: XPDR",
  );
  // What wasn't taken, also alone.
  assert.equal(
    setupSummary([["HDG", "093"]], ["ALT", "COM1"]),
    "Cockpit set: HDG 093; not taken: ALT, COM1",
  );
  assert.equal(
    setupSummary([], ["ALT", "HDG"]),
    "Cockpit set-up not taken: ALT, HDG",
  );
  // Then the heading's and the autopilot's values, and at last it is
  // cut.
  const parts = [
    ["ALT", "FL125"],
    ["HDG/CRS", "075"],
    ["COM", "DEL/ATIS"],
  ];
  assert.equal(
    setupSummary(parts, ["NAV1", "NAV2", "ADF"]),
    "Cockpit set: ALT FL125, HDG/CRS 075, COM; not taken: NAV1, NAV2, ADF",
  );
  assert.equal(
    setupSummary(parts, ["COM1 STBY", "COM2 STBY", "NAV2"]),
    "Cockpit set: ALT FL125, HDG/CRS, COM; not taken: COM1 STBY, COM2 STBY, NAV2",
  );
  const cut = setupSummary(
    [["ALT", "5500"]],
    ["HDG", "CRS1", "CRS2", "COM1", "COM1 STBY", "COM2", "NAV1", "NAV2", "ADF"],
  );
  assert.equal(cut.length, 75);
  assert.match(cut, /^Cockpit set: ALT; not taken: HDG, .*…$/);
  // Too long with a part, not without: all of them left out for "…".
  assert.equal(
    setupSummary(
      [["ALT", "5500"]],
      ["HDG", "COM1 STBY", "COM2 STBY", "NAV1 STBY", "NAV2", "ADF"],
    ),
    "Cockpit set: …; not taken: HDG, COM1 STBY, COM2 STBY, NAV1 STBY, NAV2, ADF",
  );
  // Too long even without the parts: cut, as a last resort, with them
  // as short as they get.
  assert.equal(
    setupSummary(
      [["COM", "DEL/ATIS"]],
      ["COM1 STBY", "COM2", "COM2 STBY", "NAV1 STBY", "NAV2 STBY"],
      true,
    ),
    "Cockpit set again: COM; not taken: COM1 STBY, COM2, COM2 STBY, NAV1 STBY, …",
  );
  // A full set-up whose ALT wasn't taken names it.
  assert.equal(
    setupSummary(
      [
        ["HDG/CRS", "093"],
        ["QNH", "1013"],
        ["COM", "DEL/ATIS"],
        ["NAV", "INN"],
        ["ADF", "DR"],
        ["FUEL/PAYLOAD", ""],
      ],
      ["ALT", "COM2 STBY", "NAV2"],
    ),
    "Cockpit set: HDG/CRS, QNH, COM, NAV, …; not taken: ALT, COM2 STBY, NAV2",
  );

  // A set again shortens its parts the same, not cut after them.
  const again = setupSummary(
    [
      ["ALT", "FL110"],
      ["HDG/CRS", "075"],
      ["COM", "DEL/ATIS"],
      ["NAV", "INN/LEG"],
      ["ADF", "DR"],
    ],
    [],
    true,
  );
  assert.equal(
    again,
    "Cockpit set again: ALT FL110, HDG/CRS 075, COM DEL/ATIS, NAV INN/LEG, ADF",
  );
  const notTaken = setupSummary(
    [
      ["ALT", "FL110"],
      ["HDG/CRS", "075"],
      ["NAV", "INN/LEG"],
    ],
    ["COM1", "COM1 STBY", "COM2", "COM2 STBY", "ADF"],
    true,
  );
  // The parts left out from the last, "…" in their place, before what
  // wasn't taken is cut.
  assert.equal(
    notTaken,
    "Cockpit set again: ALT, …; not taken: COM1, COM1 STBY, COM2, COM2 STBY, ADF",
  );
  assert.equal(
    setupSummary([], ["ALT"], true),
    "Cockpit set again; not taken: ALT",
  );
});

test("cockpit set-up: COM1 to Ground without Delivery, else Tower, CTAF or Unicom, each radio only where there is one and the airport has it", async () => {
  const airport = (frequencies) =>
    [Object.assign(fac("A", "EDAA", 50, 7), { frequencies })].concat(
      NAV_FACILITIES.slice(1),
    );
  // Their frequencies, not the audio panel's.
  const coms = (g) => g.all.filter(([event]) => /^K:COM.*_HZ$/.test(event));

  // Ground alone goes active, nothing on standby; no ATIS, COM2's active
  // to guard, its standby as it is.
  const ground = await withCockpit(
    {},
    { facilities: airport([{ type: 5, freqMHz: 121.9, name: "GROUND" }]) },
  );
  await pollFor(ground, NAV_ROUTE);
  assert.deepEqual(coms(ground), [
    ["K:COM2_RADIO_SET_HZ", 121500000],
    ["K:COM_RADIO_SET_HZ", 121900000],
  ]);
  assert.match(ground.scope.screen.textContent, /, COM GND\/GUARD, /);
  assert.ok(
    setupLines(ground).includes(
      "COM1 Ground 121.900: EDAA's, of the sim's airport data",
    ),
  );
  assert.ok(
    setupLines(ground).includes(
      "COM2 standby not set: no ATIS in the sim's airport data",
    ),
  );

  // Neither Delivery nor Ground: the Tower goes active, as at LOWI, before
  // a CTAF, which goes on standby.
  const tower = await withCockpit(
    {},
    {
      facilities: airport([
        { type: 4, freqMHz: 122.8, name: "CTAF" },
        { type: 6, freqMHz: 118.1, name: "TOWER" },
        { type: 1, freqMHz: 126.03, name: "ATIS" },
      ]),
    },
  );
  await pollFor(tower, NAV_ROUTE);
  assert.deepEqual(coms(tower), [
    ["K:COM2_RADIO_SET_HZ", 126030000],
    ["K:COM2_STBY_RADIO_SET_HZ", 121500000],
    ["K:COM_RADIO_SET_HZ", 118100000],
    ["K:COM_STBY_RADIO_SET_HZ", 122800000],
  ]);
  assert.ok(
    setupLines(tower).includes(
      "COM1 Tower 118.100: EDAA's, of the sim's airport data",
    ),
  );

  // Without a Tower either, a field's CTAF, also beside a Unicom, else
  // its Unicom.
  for (const [type, name, what] of [
    [4, "CTAF", "CTAF"],
    [3, "UNICOM", "Unicom"],
  ]) {
    const others =
      type === 4 ? [{ type: 3, freqMHz: 123.5, name: "UNICOM" }] : [];
    const field = await withCockpit(
      {},
      {
        facilities: airport(others.concat([{ type, freqMHz: 122.8, name }])),
      },
    );
    await pollFor(field, NAV_ROUTE);
    assert.deepEqual(
      coms(field),
      [
        ["K:COM2_RADIO_SET_HZ", 121500000],
        ["K:COM_RADIO_SET_HZ", 122800000],
      ].concat(
        // Behind the CTAF, the Unicom.
        type === 4 ? [["K:COM_STBY_RADIO_SET_HZ", 123500000]] : [],
      ),
    );
    assert.ok(
      setupLines(field).includes(
        "COM1 " + what + " 122.800: EDAA's, of the sim's airport data",
      ),
    );
  }

  // None of them: none, also of frequencies the radios don't tune, but
  // guard on COM2.
  const none = await withCockpit(
    {},
    {
      facilities: airport([
        { type: 6, freqMHz: 140, name: "TOWER" },
        { type: 1, freqMHz: 0, name: "ATIS" },
        { type: 7, freqMHz: 140, name: "DELIVERY" },
      ]),
    },
  );
  await pollFor(none, NAV_ROUTE);
  assert.deepEqual(coms(none), [["K:COM2_RADIO_SET_HZ", 121500000]]);
  assert.ok(
    setupLines(none).includes(
      "COM1 not set: no Delivery, Ground, Tower, CTAF, Unicom or Multicom in the sim's airport data",
    ),
  );

  // Without the radios, none: an aircraft of one COM keeps it for the
  // tower.
  const one = await withCockpit({ "COM AVAILABLE:2": 0 });
  await pollFor(one, NAV_ROUTE);
  assert.deepEqual(coms(one), [
    ["K:COM_RADIO_SET_HZ", 121855000],
    ["K:COM_STBY_RADIO_SET_HZ", 121900000],
  ]);
  assert.ok(setupLines(one).includes("COM2 not set: no COM2"));
  const no = await withCockpit({ "COM AVAILABLE:1": 0, "COM AVAILABLE:2": 0 });
  await pollFor(no, NAV_ROUTE);
  assert.deepEqual(coms(no), []);
  assert.ok(setupLines(no).includes("COM1 not set: no COM1"));

  // A route not starting at an airport the sim has: none of its
  // frequencies.
  const away = await withCockpit();
  await pollFor(
    away,
    Object.assign({}, NAV_ROUTE, {
      points: [
        Object.assign({}, NAV_ROUTE.points[0], {
          aerodrome: false,
          type: "ReportingPoint",
        }),
      ].concat(NAV_ROUTE.points.slice(1)),
    }),
  );
  // COM2's active to guard all the same, and both receives on.
  assert.deepEqual(coms(away), [["K:COM2_RADIO_SET_HZ", 121500000]]);
  assert.deepEqual(
    away.all.filter(([event]) => /RECEIVE/.test(event)),
    [
      ["K:COM1_RECEIVE_SELECT", 1],
      ["K:COM2_RECEIVE_SELECT", 1],
    ],
  );
  assert.deepEqual(unknownKeys(away), []);
  assert.ok(
    setupLines(away).includes(
      "COM frequencies of the departure not set: no airport at the route's start in the sim",
    ),
  );
  assert.deepEqual(
    setupLines(away).filter(
      (l) => l.startsWith("COM2") && !l.includes(" receive "),
    ),
    ["COM2 guard 121.500"],
  );
});

/** NAV_FACILITIES with EDAA of frequencies instead. */
function edaaWith(frequencies) {
  return [Object.assign(fac("A", "EDAA", 50, 7), { frequencies })].concat(
    NAV_FACILITIES.slice(1),
  );
}

test("cockpit set-up: COM1 to the first frequency called at the departure, its standby to the next", async () => {
  const DEL = { type: 7, freqMHz: 121.855, name: "DELIVERY" };
  const GND = { type: 5, freqMHz: 121.9, name: "GROUND" };
  const TWR = { type: 6, freqMHz: 118.1, name: "TOWER" };
  const CTAF = { type: 4, freqMHz: 122.8, name: "CTAF" };
  const UNICOM = { type: 3, freqMHz: 123.5, name: "UNICOM" };
  const MULTI = { type: 2, freqMHz: 122.9, name: "MULTICOM" };
  const DEP = { type: 9, freqMHz: 119.25, name: "DEPARTURE" };
  const APP = { type: 8, freqMHz: 120.4, name: "APPROACH" };
  const APRON = { type: 5, freqMHz: 121.705, name: "APRON" };
  const CTR = { type: 10, freqMHz: 127.2, name: "LANGEN RADAR" };
  const line = (what, mhz) =>
    "COM1 " + what + " " + mhz + ": EDAA's, of the sim's airport data";
  for (const [frequencies, active, standby] of [
    // Delivery and Ground, the others besides.
    [
      [TWR, DEP, GND, DEL],
      ["Delivery", 121.855],
      ["Ground", 121.9],
    ],
    // Delivery without Ground: the Tower, else a field's CTAF or Unicom.
    [
      [DEP, TWR, CTAF, DEL],
      ["Delivery", 121.855],
      ["Tower", 118.1],
    ],
    [
      [UNICOM, DEL, APP],
      ["Delivery", 121.855],
      ["Unicom", 123.5],
    ],
    // Ground without Delivery: the same.
    [
      [DEP, TWR, GND],
      ["Ground", 121.9],
      ["Tower", 118.1],
    ],
    [
      [CTAF, UNICOM, GND],
      ["Ground", 121.9],
      ["CTAF", 122.8],
    ],
    // The Tower alone: the Departure radar, else the Approach.
    [
      [APP, DEP, TWR, CTAF],
      ["Tower", 118.1],
      ["Departure", 119.25],
    ],
    [
      [APP, TWR],
      ["Tower", 118.1],
      ["Approach", 120.4],
    ],
    // A field without a Tower: the same.
    [
      [DEP, CTAF, APP],
      ["CTAF", 122.8],
      ["Departure", 119.25],
    ],
    [
      [APP, UNICOM],
      ["Unicom", 123.5],
      ["Approach", 120.4],
    ],
    // Without a radar: the Center, before a CTAF or Unicom.
    [
      [UNICOM, CTR, TWR],
      ["Tower", 118.1],
      ["Center", 127.2],
    ],
    [
      [CTR, UNICOM],
      ["Unicom", 123.5],
      ["Center", 127.2],
    ],
    // The Departure radar, else the Approach, before the Center.
    [
      [CTR, UNICOM, APP, DEP, TWR],
      ["Tower", 118.1],
      ["Departure", 119.25],
    ],
    [
      [CTR, APP, TWR],
      ["Tower", 118.1],
      ["Approach", 120.4],
    ],
    // Without the Center either: the CTAF, else the Unicom, behind the
    // Tower; behind a field's CTAF its Unicom, behind its Unicom none.
    [
      [UNICOM, CTAF, TWR],
      ["Tower", 118.1],
      ["CTAF", 122.8],
    ],
    [
      [UNICOM, TWR],
      ["Tower", 118.1],
      ["Unicom", 123.5],
    ],
    [
      [UNICOM, CTAF],
      ["CTAF", 122.8],
      ["Unicom", 123.5],
    ],
    [[UNICOM], ["Unicom", 123.5], null],
    // A Multicom, as some small US strips have alone, after both.
    [[MULTI], ["Multicom", 122.9], null],
    [
      [MULTI, UNICOM],
      ["Unicom", 123.5],
      ["Multicom", 122.9],
    ],
    [
      [MULTI, TWR],
      ["Tower", 118.1],
      ["Multicom", 122.9],
    ],
    // A Unicom on the Tower's frequency is one: none.
    [
      [TWR, { type: 3, freqMHz: 118.1, name: "UNICOM" }],
      ["Tower", 118.1],
      null,
    ],
    // Nothing next: the standby stays as it is, also where only a radar
    // or a Center would be, behind Delivery or Ground.
    [[TWR], ["Tower", 118.1], null],
    [[DEL, APP], ["Delivery", 121.855], null],
    [[DEP, GND], ["Ground", 121.9], null],
    [[CTR, DEL], ["Delivery", 121.855], null],
    // Delivery on Ground's frequency, or Ground on the Tower's, is one:
    // the standby the next of another.
    [
      [TWR, { type: 7, freqMHz: 121.9, name: "DELIVERY" }, GND],
      ["Delivery", 121.9],
      ["Tower", 118.1],
    ],
    [
      [DEP, TWR, { type: 5, freqMHz: 118.1, name: "GROUND" }],
      ["Ground", 118.1],
      ["Departure", 119.25],
    ],
    [
      [TWR, { type: 5, freqMHz: 118.1, name: "GROUND" }],
      ["Ground", 118.1],
      null,
    ],
    // The Departure radar on the Tower's frequency: the Approach.
    [
      [APP, { type: 9, freqMHz: 118.1, name: "DEPARTURE" }, TWR],
      ["Tower", 118.1],
      ["Approach", 120.4],
    ],
    // An Apron, a Ground the sim names so, as at EDDM: after Delivery,
    // before the Ground, whichever the sim lists first.
    [
      [TWR, GND, APRON, DEL],
      ["Delivery", 121.855],
      ["Apron", 121.705],
    ],
    // Without Delivery: the Apron, then the Ground.
    [
      [TWR, GND, APRON],
      ["Apron", 121.705],
      ["Ground", 121.9],
    ],
    // An Apron alone: the Tower next.
    [
      [TWR, { type: 5, freqMHz: 121.705, name: "MUNCHEN APRON N" }],
      ["Apron", 121.705],
      ["Tower", 118.1],
    ],
    // Several Aprons and Grounds: the first of each.
    [
      [
        { type: 5, freqMHz: 121.98, name: "GROUND S" },
        APRON,
        { type: 5, freqMHz: 121.83, name: "APRON 2" },
        GND,
      ],
      ["Apron", 121.705],
      ["Ground", 121.98],
    ],
    // Only by the whole word: "APRONS" is not, nor is a name of none.
    [
      [{ type: 5, freqMHz: 121.83, name: "APRONS" }, APRON],
      ["Apron", 121.705],
      ["Ground", 121.83],
    ],
    // Ground and Apron in one is the Ground, after a real Apron.
    [
      [{ type: 5, freqMHz: 121.83, name: "GROUND/APRON" }, DEL],
      ["Delivery", 121.855],
      ["Ground", 121.83],
    ],
    [
      [{ type: 5, freqMHz: 121.83, name: "Apron Ground" }, APRON],
      ["Apron", 121.705],
      ["Ground", 121.83],
    ],
  ]) {
    // An IFR route's order: see below for a VFR one's.
    const g = await withCockpit({}, { facilities: edaaWith(frequencies) });
    await pollFor(g, Object.assign({}, NAV_ROUTE, { vfr: false }));
    const want = [["K:COM_RADIO_SET_HZ", Math.round(active[1] * 1e6)]];
    if (standby) {
      want.push(["K:COM_STBY_RADIO_SET_HZ", Math.round(standby[1] * 1e6)]);
    }
    assert.deepEqual(
      g.all.filter(([event]) => /^K:COM_/.test(event)),
      want,
      active[0],
    );
    const lines = setupLines(g).filter(
      (l) => l.startsWith("COM1") && !l.includes(" receive "),
    );
    assert.deepEqual(
      lines,
      [line(active[0], active[1].toFixed(3))].concat(
        standby ? [line("standby " + standby[0], standby[1].toFixed(3))] : [],
      ),
    );
  }

  // Of a VFR route, at a field with neither Tower nor Ground, Delivery
  // comes last, behind the field's own station and who is called beyond.
  for (const [frequencies, vfr, active, standby] of [
    [[DEL, CTAF, APP], true, ["CTAF", 122.8], ["Approach", 120.4]],
    [[DEL, CTAF, APP], false, ["Delivery", 121.855], ["CTAF", 122.8]],
    [[DEL, CTAF], true, ["CTAF", 122.8], ["Delivery", 121.855]],
    [[DEL, MULTI], true, ["Multicom", 122.9], ["Delivery", 121.855]],
    [[DEL, UNICOM, CTR], true, ["Unicom", 123.5], ["Center", 127.2]],
    [[DEL, CTAF, TWR], true, ["Delivery", 121.855], ["Tower", 118.1]],
    [[DEL, CTAF, GND], true, ["Delivery", 121.855], ["Ground", 121.9]],
    [[DEL, CTAF, APRON], true, ["Delivery", 121.855], ["Apron", 121.705]],
    [[DEL, APP], true, ["Delivery", 121.855], null],
  ]) {
    const g = await withCockpit({}, { facilities: edaaWith(frequencies) });
    await pollFor(g, Object.assign({}, NAV_ROUTE, { vfr }));
    assert.deepEqual(
      setupLines(g).filter(
        (l) => l.startsWith("COM1") && !l.includes(" receive "),
      ),
      [line(active[0], active[1].toFixed(3))].concat(
        standby ? [line("standby " + standby[0], standby[1].toFixed(3))] : [],
      ),
      JSON.stringify([frequencies, vfr]),
    );
  }

  // A FIS: of the kind FSS, or named INFORMATION, of any kind but a
  // recorded one; not a field's own "Info". On a VFR route the first
  // behind the field's station, before the Approach and the Departure
  // radar; on another after the radar and the Center.
  const FSS = { type: 11, freqMHz: 124.4, name: "" };
  const INFO = { type: 3, freqMHz: 126.3, name: "Poznan Information" };
  const fis = (mhz, name) =>
    "COM1 standby FIS " +
    mhz +
    (name
      ? ": EDAA's " + name + ", of the sim's airport data"
      : ": EDAA's, of the sim's airport data");
  for (const [frequencies, vfr, standby] of [
    [[APP, DEP, CTR, FSS, TWR], true, fis("124.400", "")],
    [[APP, DEP, CTR, FSS, TWR], false, line("standby Departure", "119.250")],
    [[APP, CTR, FSS, TWR], false, line("standby Approach", "120.400")],
    [[CTR, FSS, TWR], false, line("standby Center", "127.200")],
    [[UNICOM, FSS, TWR], false, fis("124.400", "")],
    [[APP, INFO, TWR], true, fis("126.300", "Poznan Information")],
    // VFR without a FIS: the Approach before the Departure radar.
    [[DEP, APP, TWR], true, line("standby Approach", "120.400")],
    // A field's "Info", an ATIS named so: no FIS, the Unicom.
    [
      [
        { type: 3, freqMHz: 123.5, name: "INGOLSTADT INFO" },
        { type: 1, freqMHz: 125.9, name: "INFORMATION ATIS" },
        TWR,
      ],
      true,
      line("standby Unicom", "123.500"),
    ],
    // The FIS on the field's frequency: the next.
    [
      [{ type: 3, freqMHz: 118.1, name: "INFORMATION" }, CTAF, TWR],
      true,
      line("standby CTAF", "122.800"),
    ],
    // A field's own station named INFORMATION, as a UK AFIS, active:
    // the next FIS.
    [
      [
        { type: 3, freqMHz: 123.5, name: "WELLESBOURNE INFORMATION" },
        { type: 11, freqMHz: 124.6, name: "LONDON INFORMATION" },
      ],
      true,
      fis("124.600", "LONDON INFORMATION"),
    ],
    // A US FSS named RADIO isn't a FIS: the Approach first.
    [
      [{ type: 11, freqMHz: 122.2, name: "MCALESTER RADIO" }, APP, TWR],
      true,
      line("standby Approach", "120.400"),
    ],
    // INFORMATION as a whole word only; none the radios don't tune,
    // nor a recorded one, an AWOS or ASOS.
    [
      [
        { type: 3, freqMHz: 123.5, name: "XINFORMATION" },
        { type: 3, freqMHz: 123.6, name: "INFORMATIONX" },
        { type: 11, freqMHz: 140, name: "FAR INFORMATION" },
        { type: 12, freqMHz: 124.6, name: "AWOS INFORMATION" },
        { type: 13, freqMHz: 124.7, name: "ASOS INFORMATION" },
        APP,
        TWR,
      ],
      true,
      line("standby Approach", "120.400"),
    ],
    // VFR without a FIS or an Approach: the Departure radar before the
    // Center.
    [[CTR, DEP, TWR], true, line("standby Departure", "119.250")],
    // The sim's name as it is but its spaces.
    [
      [{ type: 11, freqMHz: 124.6, name: " LONDON INFORMATION " }, TWR],
      true,
      fis("124.600", "LONDON INFORMATION"),
    ],
  ]) {
    const g = await withCockpit({}, { facilities: edaaWith(frequencies) });
    await pollFor(g, Object.assign({}, NAV_ROUTE, { vfr }));
    const lines = setupLines(g).filter((l) => l.startsWith("COM1 standby"));
    assert.deepEqual(lines, [standby], JSON.stringify([frequencies, vfr]));
    assert.deepEqual(unknownKeys(g), []);
  }

  // At a field without a Tower, its own station, not a FIS listed
  // before it, on the active, the FIS on standby.
  const own = await withCockpit(
    {},
    {
      facilities: edaaWith([
        { type: 3, freqMHz: 126.3, name: "POZNAN INFORMATION" },
        { type: 3, freqMHz: 123.5, name: "XYZ RADIO" },
      ]),
    },
  );
  await pollFor(own, NAV_ROUTE);
  assert.deepEqual(
    setupLines(own).filter(
      (l) => l.startsWith("COM1") && !l.includes(" receive "),
    ),
    [line("Unicom", "123.500"), fis("126.300", "POZNAN INFORMATION")],
  );

  // A radar alone is never the first called: none.
  const radar = await withCockpit({}, { facilities: edaaWith([DEP, APP]) });
  await pollFor(radar, NAV_ROUTE);
  assert.deepEqual(
    radar.all.filter(([event]) => /^K:COM_/.test(event)),
    [],
  );
  assert.ok(
    setupLines(radar).includes(
      "COM1 not set: no Delivery, Ground, Tower, CTAF, Unicom or Multicom in the sim's airport data",
    ),
  );

  // The summary has the active's parts only, short.
  const short = await withCockpit(
    { "NAV AVAILABLE:1": 0, "NAV AVAILABLE:2": 0, "ADF AVAILABLE:1": 0 },
    {
      facilities: edaaWith([
        TWR,
        DEP,
        { type: 1, freqMHz: 126.03, name: "ARR ATIS" },
        { type: 1, freqMHz: 123.13, name: "DEP ATIS" },
      ]),
    },
  );
  await pollFor(short, NAV_ROUTE);
  assert.equal(
    short.scope.screen.textContent,
    "SkyDemonConnect: Cockpit set: ALT 4500, HDG 093, COM TWR/ATIS, FUEL/PAYLOAD",
  );
});

test("cockpit set-up: a field's own FSS, named after it, goes on COM1 as its Radio where it has no Tower, CTAF or Unicom", async () => {
  // EDAA as the sim's facility names it, of frequencies.
  const field = (frequencies, name, city, region) =>
    [
      Object.assign(fac("A", "EDAA", 50, 7), {
        name: name === undefined ? "KEMPTEN-DURACH" : name,
        city: city || "",
        region: region || "",
        frequencies,
      }),
    ].concat(NAV_FACILITIES.slice(1));
  const line = (what, mhz, name) =>
    "COM1 " +
    what +
    " " +
    mhz +
    ": EDAA's" +
    (name ? " " + name : "") +
    ", of the sim's airport data";
  const KEMPTEN = { type: 11, freqMHz: 124.005, name: "KEMPTEN" };
  const LANGEN = { type: 11, freqMHz: 128.95, name: "LANGEN INFORMATION" };
  const CTAF = { type: 4, freqMHz: 122.8, name: "CTAF" };
  const APP = { type: 8, freqMHz: 120.4, name: "APPROACH" };
  const GND = { type: 5, freqMHz: 121.9, name: "GROUND" };
  const MCALESTER = { type: 11, freqMHz: 122.2, name: "MCALESTER RADIO" };
  const UNICOM = { type: 3, freqMHz: 123.5, name: "UNICOM" };
  const NOT_SET =
    "COM1 not set: no Delivery, Ground, Tower, CTAF, Unicom or Multicom in the sim's airport data";
  for (const [frequencies, vfr, want, name, city, region] of [
    // As at EDMK: its only frequency, on the active.
    [[KEMPTEN], true, [line("Radio", "124.005", "KEMPTEN")]],
    // Behind it, a VFR route's FIS first, an IFR one's the radar; it
    // isn't a FIS itself.
    [
      [APP, KEMPTEN, LANGEN],
      true,
      [
        line("Radio", "124.005", "KEMPTEN"),
        line("standby FIS", "128.950", "LANGEN INFORMATION"),
      ],
    ],
    [
      [LANGEN, KEMPTEN, APP],
      false,
      [
        line("Radio", "124.005", "KEMPTEN"),
        line("standby Approach", "120.400"),
      ],
    ],
    // After the field's Ground, as a CTAF would be.
    [
      [KEMPTEN, GND],
      true,
      [line("Ground", "121.900"), line("standby Radio", "124.005", "KEMPTEN")],
    ],
    // By its city too, as the sim's facility has it, without accents.
    [
      [{ type: 11, freqMHz: 124.005, name: "Munchen Info" }],
      true,
      [line("Radio", "124.005", "Munchen Info")],
      "SONDERLANDEPLATZ",
      "München, Bayern",
    ],
    // A FIS, also an AFIS, by the field's name, not its city: an FIR's,
    // e.g. LONDON INFORMATION at Elstree, in London, stays a FIS.
    [
      [{ type: 11, freqMHz: 124.6, name: "WELLESBOURNE INFORMATION" }],
      true,
      [line("Radio", "124.600", "WELLESBOURNE INFORMATION")],
      "WELLESBOURNE MOUNTFORD",
      "Wellesbourne",
      "EG",
    ],
    // At a UK field, one London's is the FIR's all the same.
    [
      [{ type: 11, freqMHz: 124.6, name: "LONDON INFORMATION" }],
      true,
      [NOT_SET],
      "LONDON CITY",
      "London",
      "EG",
    ],
    // An AFIS is the field's, also by its town.
    [
      [{ type: 11, freqMHz: 124.6, name: "SANDANE AFIS" }],
      true,
      [line("Radio", "124.600", "SANDANE AFIS")],
      "SANDANE ANDA",
      "Sandane",
      "EN",
    ],
    // Named just as the FIR's city, beside a Tower: a FIS.
    [
      [
        { type: 6, freqMHz: 118.1, name: "TOWER" },
        APP,
        { type: 11, freqMHz: 124.6, name: "LYON" },
      ],
      true,
      [line("Tower", "118.100"), line("standby FIS", "124.600", "LYON")],
      "LYON BRON",
      "Lyon",
      "LF",
    ],
    // Canada's flight information centres are no field's of their city.
    [
      [{ type: 11, freqMHz: 126.7, name: "EDMONTON RADIO" }],
      true,
      [NOT_SET],
      "COOKING LAKE",
      "Edmonton, Alberta",
      "CY",
    ],
    [
      [{ type: 11, freqMHz: 124.6, name: "KEMPTEN AFIS" }],
      true,
      [line("Radio", "124.600", "KEMPTEN AFIS")],
    ],
    [
      [{ type: 11, freqMHz: 124.6, name: "LONDON INFORMATION" }],
      true,
      [NOT_SET],
      "ELSTREE",
      "London",
    ],
    [
      [{ type: 11, freqMHz: 124.6, name: "MUNCHEN INFORMATION" }, UNICOM],
      true,
      [
        line("Unicom", "123.500"),
        line("standby FIS", "124.600", "MUNCHEN INFORMATION"),
      ],
      "SONDERLANDEPLATZ",
      "München",
    ],
    // A FIS of the field's name stays one beside its own station, e.g.
    // at MILANO BRESSO or LONDON CITY.
    [
      [
        { type: 3, freqMHz: 123.5, name: "BRESSO RADIO" },
        { type: 11, freqMHz: 124.6, name: "MILANO INFORMATION" },
      ],
      true,
      [
        line("Unicom", "123.500"),
        line("standby FIS", "124.600", "MILANO INFORMATION"),
      ],
      "MILANO BRESSO",
      "Milano",
    ],
    [
      [
        { type: 6, freqMHz: 118.1, name: "TOWER" },
        { type: 11, freqMHz: 124.6, name: "LONDON INFORMATION" },
      ],
      true,
      [
        line("Tower", "118.100"),
        line("standby FIS", "124.600", "LONDON INFORMATION"),
      ],
      "LONDON CITY",
      "London",
    ],
    // Of several named after the field, one without a FIS's word, also
    // listed after one, as at LIMB or LIPU; else one of a word of the
    // name that isn't the city's, as at LKLT. The other stays a FIS.
    [
      [
        { type: 11, freqMHz: 124.6, name: "MILANO INFORMATION" },
        { type: 11, freqMHz: 122.6, name: "BRESSO RADIO" },
      ],
      true,
      [
        line("Radio", "122.600", "BRESSO RADIO"),
        line("standby FIS", "124.600", "MILANO INFORMATION"),
      ],
      "MILANO BRESSO",
      "Milano",
    ],
    [
      [
        { type: 11, freqMHz: 124.6, name: "PADOVA INFORMATION" },
        { type: 11, freqMHz: 122.6, name: "PADOVA RADIO" },
      ],
      true,
      [
        line("Radio", "122.600", "PADOVA RADIO"),
        line("standby FIS", "124.600", "PADOVA INFORMATION"),
      ],
      "PADOVA",
      "Padova",
    ],
    [
      [
        { type: 11, freqMHz: 124.6, name: "PRAHA INFORMATION" },
        { type: 11, freqMHz: 122.6, name: "LETNANY INFORMATION" },
      ],
      true,
      [
        line("Radio", "122.600", "LETNANY INFORMATION"),
        line("standby FIS", "124.600", "PRAHA INFORMATION"),
      ],
      "PRAHA LETNANY",
      "Praha",
    ],
    // A US FSS named RADIO is Flight Service, never the field's, by its
    // region; nor a FIS.
    [[MCALESTER], true, [NOT_SET], "MCALESTER REGIONAL", "", "K4"],
    [
      [MCALESTER, CTAF],
      true,
      [line("CTAF", "122.800")],
      "MCALESTER REGIONAL",
      "",
      "K4",
    ],
    // Nor one without the word, which stays a FIS beside a CTAF.
    [
      [{ type: 11, freqMHz: 122.2, name: "MCALESTER" }],
      true,
      [NOT_SET],
      "MCALESTER REGIONAL",
      "",
      "K4",
    ],
    [
      [{ type: 11, freqMHz: 122.2, name: "MCALESTER" }, CTAF],
      true,
      [line("CTAF", "122.800"), line("standby FIS", "122.200", "MCALESTER")],
      "MCALESTER REGIONAL",
      "",
      "K4",
    ],
    // An FIR's alone at a field of its city with a name of its own: a
    // FIS, not the field's.
    [
      [{ type: 11, freqMHz: 124.6, name: "PRAHA INFORMATION" }],
      true,
      [NOT_SET],
      "PRAHA LETNANY",
      "Praha",
    ],
    // So is France's INFO, also beside a Tower or the field's own.
    [
      [{ type: 11, freqMHz: 124.6, name: "LYON INFO" }],
      true,
      [NOT_SET],
      "CORBAS",
      "Lyon",
      "LF",
    ],
    [
      [
        { type: 6, freqMHz: 118.1, name: "TOWER" },
        APP,
        { type: 11, freqMHz: 124.6, name: "LYON INFO" },
      ],
      true,
      [line("Tower", "118.100"), line("standby FIS", "124.600", "LYON INFO")],
      "LYON BRON",
      "Lyon",
      "LF",
    ],
    [
      [
        { type: 11, freqMHz: 124.6, name: "LYON INFO" },
        { type: 11, freqMHz: 122.6, name: "CORBAS INFORMATION" },
      ],
      true,
      [
        line("Radio", "122.600", "CORBAS INFORMATION"),
        line("standby FIS", "124.600", "LYON INFO"),
      ],
      "LYON CORBAS",
      "Lyon",
      "LF",
    ],
    // A German field's own is named so, also by its city.
    [
      [{ type: 11, freqMHz: 124.005, name: "KEMPTEN INFO" }],
      true,
      [line("Radio", "124.005", "KEMPTEN INFO")],
      "KEMPTEN-DURACH",
      "Kempten",
      "ED",
    ],
    // Before a Unicom or CTAF that is another's FIS, which comes next.
    ...[3, 4].map((type) => [
      [{ type, freqMHz: 128.95, name: "LANGEN INFORMATION" }, KEMPTEN],
      true,
      [
        line("Radio", "124.005", "KEMPTEN"),
        line("standby FIS", "128.950", "LANGEN INFORMATION"),
      ],
    ]),
    // Not before one of the field's name.
    [
      [
        { type: 4, freqMHz: 122.8, name: "KEMPTEN INFORMATION" },
        { type: 11, freqMHz: 124.005, name: "KEMPTEN" },
      ],
      true,
      [line("CTAF", "122.800")],
      "KEMPTEN",
    ],
    // Elsewhere one named RADIO is.
    [
      [{ type: 11, freqMHz: 124.005, name: "KEMPTEN RADIO" }],
      true,
      [line("Radio", "124.005", "KEMPTEN RADIO")],
      undefined,
      "",
      "ED",
    ],
    // Beside a field's CTAF: the CTAF, the FSS named after the field no
    // FIS behind it; nor a second one so named behind its Radio.
    [[KEMPTEN, CTAF], true, [line("CTAF", "122.800")]],
    [
      [KEMPTEN, { type: 11, freqMHz: 123, name: "KEMPTEN" }],
      true,
      [line("Radio", "124.005", "KEMPTEN")],
    ],
    // An FSS of another name stays a FIS, behind the field's Unicom;
    // without one, it isn't the field's station, nor is one of a part
    // of its name only, or of its kind alone: the Ground, nothing next.
    [
      [LANGEN, { type: 3, freqMHz: 123.5, name: "UNICOM" }],
      true,
      [
        line("Unicom", "123.500"),
        line("standby FIS", "128.950", "LANGEN INFORMATION"),
      ],
    ],
    [[LANGEN, GND], true, [line("Ground", "121.900")]],
    [
      [{ type: 11, freqMHz: 124.005, name: "KEMPTEN SUED" }, GND],
      true,
      [line("Ground", "121.900")],
    ],
    [
      [{ type: 11, freqMHz: 124.005, name: "INFO" }, GND],
      true,
      [line("Ground", "121.900")],
      "INFO FIELD",
    ],
    // Without a name of the field's, none is its own.
    [[KEMPTEN, GND], true, [line("Ground", "121.900")], ""],
  ]) {
    const g = await withCockpit(
      {},
      { facilities: field(frequencies, name, city, region) },
    );
    await pollFor(g, Object.assign({}, NAV_ROUTE, { vfr }));
    assert.deepEqual(
      setupLines(g).filter(
        (l) => l.startsWith("COM1") && !l.includes(" receive "),
      ),
      want,
      JSON.stringify([frequencies, vfr, name, city, region]),
    );
    assert.deepEqual(unknownKeys(g), []);
  }

  // The summary names it so.
  const edmk = await withCockpit(
    { "NAV AVAILABLE:1": 0, "NAV AVAILABLE:2": 0, "ADF AVAILABLE:1": 0 },
    { facilities: field([KEMPTEN]) },
  );
  await pollFor(edmk, NAV_ROUTE);
  assert.deepEqual(
    edmk.all.filter(([event]) => /^K:COM_/.test(event)),
    [["K:COM_RADIO_SET_HZ", 124005000]],
  );
  assert.match(
    edmk.scope.screen.textContent,
    /^SkyDemonConnect: Cockpit set: ALT 4500, HDG 093, COM RADIO\/GUARD, /,
  );

  // An FSS of another name alone: none on COM1, as said.
  const other = await withCockpit({}, { facilities: field([LANGEN, APP]) });
  await pollFor(other, NAV_ROUTE);
  assert.deepEqual(
    other.all.filter(([event]) => /^K:COM_/.test(event)),
    [],
  );
  assert.ok(setupLines(other).includes(NOT_SET));
});

test("simText: a facility's text on one line, translated, none of a key without a text", () => {
  const { simText } = plugin({}, {}, {}, undefined, {
    Utils: { Translate: (k) => (k === "TT:CITY.X" ? " Kempten\n Durach " : k) },
  });
  assert.equal(simText("  Kempten\n  Durach "), "Kempten Durach");
  assert.equal(simText("TT:CITY.X"), "Kempten Durach");
  assert.equal(simText("TT:CITY.Y"), "");
  assert.equal(simText(undefined), "");
  // Without the sim's Utils, a key is none.
  assert.equal(plugin().simText("TT:CITY.X"), "");
});

test("fieldFss: of the field's name or city, translated, by whole words but of its kind", () => {
  const texts = {
    "TT:AIRPORT.EDAA.name": "Kempten-Durach",
    "TT:CITY.EDAA": "Ingolstadt",
    "TT:CITY.ALMA": "Alma, Quebec",
  };
  const { fieldFss } = plugin({}, {}, {}, undefined, {
    Utils: { Translate: (k) => (k in texts ? texts[k] : k) },
  });
  const fss = (name, freqMHz) => ({
    type: 11,
    freqMHz: freqMHz || 124.005,
    name,
  });
  const at = (frequencies, name, city, icao, region) => ({
    icao: "A      " + (icao || "EDAA").padEnd(5),
    region,
    name,
    city,
    frequencies,
  });
  const own = (airport) => {
    const f = fieldFss(airport);
    return f ? f.name : null;
  };
  // Of the name or of a part of the city, each a key of the sim's texts.
  assert.equal(own(at([fss("KEMPTEN")], "TT:AIRPORT.EDAA.name")), "KEMPTEN");
  assert.equal(
    own(at([fss("Ingolstadt Info")], "X", "TT:CITY.EDAA, TT:STATE.BY")),
    "Ingolstadt Info",
  );
  // A key without a text, or no facility: none.
  assert.equal(own(at([fss("KEMPTEN")], "TT:AIRPORT.EDXX.name")), null);
  assert.equal(own(null), null);
  // The first that is the field's, not another's before it.
  assert.equal(
    own(
      at([fss("LANGEN INFORMATION"), fss("KEMPTEN RADIO", 124.4)], "Kempten"),
    ),
    "KEMPTEN RADIO",
  );
  // A/G's single letters aren't words of its place.
  assert.equal(own(at([fss("KEMPTEN A/G")], "KEMPTEN")), "KEMPTEN A/G");
  // By whole words only.
  assert.equal(own(at([fss("KEMPTENER")], "KEMPTEN-DURACH")), null);
  // Of either spelling of an umlaut, also of one decomposed, ß as SS,
  // Æ as AE, Ł as L, Ø as O, Đ as D.
  for (const [name, place] of [
    ["MUEHLDORF", "Mühldorf"],
    ["MUEHLDORF", "Mu\u0308hldorf"],
    ["AERO", "Ærø"],
    ["SORSTOKKEN", "Sørstokken"],
    ["DAKOVO", "Đakovo"],
    ["MÜHLDORF", "Muehldorf"],
    ["MUHLDORF", "Mühldorf"],
    ["GROSSENHAIN", "Großenhain"],
    ["LODZ RADIO", "Łódź"],
  ]) {
    assert.equal(own(at([fss(name)], place)), name);
  }
  // FIS and INFORMATION are of its kind, by the field's name only, not
  // its city; AFIS, INFO and RADIO by either.
  for (const kind of ["FIS", "INFORMATION"]) {
    const name = "DURACH " + kind;
    assert.equal(own(at([fss(name)], "KEMPTEN-DURACH")), name);
    assert.equal(own(at([fss(name)], "X", "Durach")), null);
  }
  for (const kind of ["AFIS", "INFO", "RADIO"]) {
    const name = "DURACH " + kind;
    assert.equal(own(at([fss(name)], "X", "Durach")), name);
  }
  // INFO by the name only but at a German field, by region or ident.
  const info = [fss("DURACH INFO")];
  assert.equal(own(at(info, "X", "Durach", "LFAA")), null);
  assert.equal(own(at(info, "X", "Durach", "EDAA", "LF")), null);
  assert.equal(own(at(info, "X", "Durach", "LFAA", "ET")), "DURACH INFO");
  assert.equal(own(at(info, "DURACH", "Durach", "LFAA")), "DURACH INFO");
  // Of several named after the field, by a word of its name that isn't
  // its city's, also of either spelling.
  assert.equal(
    own(
      at(
        [fss("BAYERN INFORMATION"), fss("MÜHLDORF INFORMATION", 124.4)],
        "Bayern Muehldorf",
        "Bayern",
      ),
    ),
    "MÜHLDORF INFORMATION",
  );
  // Not of the state after the city, many fields'.
  assert.equal(own(at([fss("QUEBEC RADIO")], "ALMA", "Alma, Quebec")), null);
  assert.equal(own(at([fss("QUEBEC RADIO")], "ALMA", "TT:CITY.ALMA")), null);
  // Whatever the sim has as the city, an FIR's of the name's first word
  // is none, also alone.
  for (const city of ["", "TT:CITY.LKLT", "Praha", "Prague", "Letnany"]) {
    const fir = fss("PRAHA INFORMATION");
    const letnany = fss("LETNANY INFORMATION", 124.4);
    for (const listed of [
      [fir, letnany],
      [letnany, fir],
    ]) {
      assert.equal(own(at(listed, "PRAHA LETNANY", city)), letnany.name);
    }
    assert.equal(own(at([fir], "PRAHA LETNANY", city)), null);
  }
  // Of a name of one word it is, also with one that tells no place.
  for (const name of ["PADOVA", "PADOVA AIRPORT", "Aeroporto Padova"]) {
    const padova = "PADOVA INFORMATION";
    assert.equal(own(at([fss(padova)], name, "Padova")), padova);
  }
  // A Canadian field's "RADIO" by its name only.
  const alma = [fss("ALMA RADIO")];
  assert.equal(own(at(alma, "ALMA", "Alma, Quebec", "CYTF")), "ALMA RADIO");
  assert.equal(own(at(alma, "X", "Alma, Quebec", "CYTF")), null);
  // At a US field, by its region, else its ident, none: Flight Service,
  // also without RADIO.
  const radio = fss("MCALESTER RADIO");
  assert.equal(own(at([radio], "MCALESTER", "", "EDAA", "K4")), null);
  assert.equal(own(at([radio], "MCALESTER", "", "PAMC", "")), null);
  assert.equal(own(at([radio], "MCALESTER", "", "KMLC")), null);
  assert.equal(own(at([fss("MCALESTER")], "MCALESTER", "", "KMLC")), null);
  assert.equal(own(at([radio], "MCALESTER", "", "KMLC", "ED")), radio.name);
  assert.equal(own(at([radio], "MCALESTER", "", "K1C5")), null);
  // Puerto Rico's and the US Virgin Islands' too.
  for (const [icao, region] of [
    ["EDAA", "TJ"],
    ["EDAA", "TI"],
    ["TJSJ", ""],
    ["TIST", ""],
  ]) {
    assert.equal(own(at([radio], "MCALESTER", "", icao, region)), null);
  }
  // A US ident of 3 characters, the FAA's, is one by its region only:
  // without, it could be any country's.
  assert.equal(own(at([radio], "MCALESTER", "", "1C5")), radio.name);
  assert.equal(own(at([radio], "MCALESTER", "", "K3A")), radio.name);
  assert.equal(own(at([radio], "MCALESTER", "", "K3A", "K4")), null);

  // The Radio is no FIS, nor one named after the field without a FIS's
  // word; one with, as LKLT's PRAHA INFORMATION, is.
  const { fisFrequencies } = plugin();
  const fis = (airport) => plain(fisFrequencies(airport).map((f) => f.name));
  assert.deepEqual(
    fis(
      at(
        [fss("PRAHA INFORMATION"), fss("LETNANY INFORMATION", 124.4)],
        "PRAHA LETNANY",
        "Praha",
      ),
    ),
    ["PRAHA INFORMATION"],
  );
  assert.deepEqual(
    fis(
      at(
        [fss("KEMPTEN"), fss("LANGEN INFORMATION", 124.4)].concat([
          { type: 4, freqMHz: 122.8, name: "" },
        ]),
        "KEMPTEN-DURACH",
      ),
    ),
    ["LANGEN INFORMATION"],
  );
  // Not at a field with a Tower, CTAF or Unicom, nor of one the radios
  // don't tune.
  for (const type of [6, 4, 3]) {
    assert.equal(
      own(at([fss("KEMPTEN"), { type, freqMHz: 122.8, name: "" }], "KEMPTEN")),
      null,
    );
  }
  assert.equal(own(at([fss("KEMPTEN", 140)], "KEMPTEN")), null);
});

test("cockpit set-up: the departure's frequencies in the sim go to SkyDemonConnect, for the log", async () => {
  const g = await withCockpit(
    {},
    {
      facilities: edaaWith([
        { type: 7, freqMHz: 121.855, name: "DELIVERY" },
        { type: 5, freqMHz: 121.705, name: "APRON" },
        { type: 6, freqMHz: 118.1, name: "" },
        { type: 1, freqMHz: 123.13, name: "DEP ATIS" },
        // Not a COM radio's: left out.
        { type: 6, freqMHz: 257.8, name: "TOWER UHF" },
      ]),
    },
  );
  assert.equal(g.p.setup.freqs, "");
  assert.doesNotMatch(g.p.pollUrl(), /&freqs=/);
  await pollFor(g, NAV_ROUTE);
  const freqs =
    "EDAA's frequencies in the sim: Clearance DELIVERY 121.855, Ground APRON 121.705, Tower 118.100, ATIS DEP ATIS 123.130";
  assert.equal(g.p.setup.freqs, freqs);
  assert.match(
    g.p.pollUrl(),
    new RegExp("&freqs=" + escapeRe(queryEncoded(freqs)) + "$"),
  );

  // Too many to fit: those left out counted.
  const many = await withCockpit(
    {},
    {
      facilities: edaaWith(
        Array.from({ length: 80 }, (_, i) => ({
          type: 5,
          freqMHz: 121.0 + i * 0.025,
          name: "GROUND " + i,
        })),
      ),
    },
  );
  await pollFor(many, NAV_ROUTE);
  const text = many.p.setup.freqs;
  assert.ok(text.length <= 1000, String(text.length));
  assert.match(
    text,
    /^EDAA's frequencies in the sim: Ground GROUND 0 121\.000, /,
  );
  const shown = text.split(", Ground ").length;
  assert.match(text, new RegExp(", and " + (80 - shown) + " more$"));

  // None: said so.
  const none = await withCockpit({}, { facilities: edaaWith([]) });
  await pollFor(none, NAV_ROUTE);
  assert.equal(none.p.setup.freqs, "EDAA has no COM frequencies in the sim");

  // A new flight forgets them.
  g.p.setup.reset();
  assert.equal(g.p.setup.freqs, "");
});

test("cockpit set-up: at a Tower with POZNAN INFORMATION, a FIS, for the area beyond it, as EPZG, COM1 to both, COM2 to guard", async () => {
  // EPZG's frequencies in MSFS, as its log lists them: "Tower ZIELONA
  // GORA 118.755, Unicom POZNAN INFORMATION 126.300"; the FIS on
  // standby, VFR or not.
  for (const vfr of [true, false]) {
    const g = await withCockpit(
      { "COM STANDBY FREQUENCY:2": 124.325 },
      {
        facilities: edaaWith([
          { type: 6, freqMHz: 118.755, name: "ZIELONA GORA" },
          { type: 3, freqMHz: 126.3, name: "POZNAN INFORMATION" },
        ]),
      },
    );
    await pollFor(g, Object.assign({}, NAV_ROUTE, { vfr }));
    assert.deepEqual(comEvents(g), [
      ["K:COM2_RADIO_SET_HZ", 121500000],
      ["K:COM_RADIO_SET_HZ", 118755000],
      ["K:COM_STBY_RADIO_SET_HZ", 126300000],
    ]);
    assert.equal(g.sim["COM ACTIVE FREQUENCY:1"], 118.755);
    assert.equal(g.sim["COM STANDBY FREQUENCY:1"], 126.3);
    assert.equal(g.sim["COM ACTIVE FREQUENCY:2"], 121.5);
    assert.equal(g.sim["COM STANDBY FREQUENCY:2"], 124.325);
    assert.equal(
      g.p.setup.freqs,
      "EDAA's frequencies in the sim: Tower ZIELONA GORA 118.755, Unicom POZNAN INFORMATION 126.300",
    );
    assert.deepEqual(
      setupLines(g).filter(
        (l) => /^COM\d /.test(l) && !l.includes(" receive "),
      ),
      [
        "COM2 guard 121.500",
        "COM1 Tower 118.755: EDAA's, of the sim's airport data",
        "COM1 standby FIS 126.300: EDAA's POZNAN INFORMATION, of the sim's airport data",
        "COM2 standby not set: no ATIS in the sim's airport data",
      ],
    );
    assert.deepEqual(unknownKeys(g), []);
  }
});

test("cockpit set-up: a COM value tunes its frequency by the 8.33 kHz channels' naming, the same frequency is one", () => {
  const { comFrequency, sameComFrequency, publishedChannel } = plugin();
  for (const [mhz, tunes] of [
    [135.155, 135.15],
    [135.15, 135.15],
    [118.755, 118.75],
    [121.855, 121.85],
    [132.13, 132.125],
    [135.16, 135.15 + 0.025 / 3],
    [135.165, 135.15 + 0.05 / 3],
    [121.5, 121.5],
    // No channel: itself.
    [135.17, 135.17],
    [135.1583, 135.1583],
  ]) {
    assert.ok(Math.abs(comFrequency(mhz) - tunes) < 1e-9, String(mhz));
  }
  assert.ok(sameComFrequency(135.15, 135.155));
  assert.ok(sameComFrequency(132.125, 132.13));
  assert.ok(sameComFrequency(135.16, 135.1583));
  assert.ok(!sameComFrequency(135.15, 135.16));
  assert.ok(!sameComFrequency(135.155, 135.16));
  assert.ok(!sameComFrequency(135.15, 135.17));
  // Within half a kHz only: 2 kHz apart, as 3.3 kHz, is another.
  assert.ok(sameComFrequency(121.5, 121.5004));
  assert.ok(!sameComFrequency(121.5, 121.502));
  assert.ok(!sameComFrequency(135.155, 135.1583));
  // The 8.33 kHz channel of two of the same frequency, else the value.
  assert.equal(publishedChannel(135.15, [135.155, 135.15]), 135.155);
  assert.equal(publishedChannel(135.155, [135.155, 135.15]), 135.155);
  assert.equal(publishedChannel(132.125, [132.13, 132.125]), 132.13);
  assert.equal(publishedChannel(135.15, [135.15, 135.16]), 135.15);
  assert.equal(publishedChannel(135.15, [135.15]), 135.15);
});

test("cockpit set-up: at EDAQ, its Tower 135.150 and its FSS OPPIN 135.155 one station, COM1 to its 8.33 kHz channel, no FIS on standby", async () => {
  // EDAQ's frequencies in MSFS, as its log lists them: "FSS OPPIN
  // 135.155, Tower Oppin Info 135.150", the published channel 135.155
  // ("Oppin Info") of the frequency 135.150 MHz, listed twice.
  const g = await withCockpit(
    { "COM STANDBY FREQUENCY:1": 122.8 },
    {
      facilities: edaaWith([
        { type: 11, freqMHz: 135.155, name: "OPPIN" },
        { type: 6, freqMHz: 135.15, name: "Oppin Info" },
      ]),
    },
  );
  await pollFor(g, Object.assign({}, NAV_ROUTE, { vfr: true }));
  assert.deepEqual(comEvents(g), [
    ["K:COM2_RADIO_SET_HZ", 121500000],
    ["K:COM_RADIO_SET_HZ", 135155000],
  ]);
  assert.equal(g.sim["COM ACTIVE FREQUENCY:1"], 135.155);
  assert.equal(g.sim["COM STANDBY FREQUENCY:1"], 122.8);
  assert.equal(
    g.p.setup.freqs,
    "EDAA's frequencies in the sim: FSS OPPIN 135.155, Tower Oppin Info 135.150",
  );
  assert.deepEqual(
    setupLines(g).filter((l) => /^COM\d /.test(l) && !l.includes(" receive ")),
    [
      "COM2 guard 121.500",
      "COM1 Tower 135.155: EDAA's, of the sim's airport data",
      "COM2 standby not set: no ATIS in the sim's airport data",
    ],
  );
  assert.deepEqual(unknownKeys(g), []);

  // A real FIS on 135.155 beside a Tower on 135.150 is skipped too: the
  // Approach next. Another channel of the block, 135.160, is not, nor a
  // FIS given as the frequency it tunes, 135.1583, beside a Tower on
  // 135.155, 3.3 kHz apart; one on 135.150 beside it is skipped.
  const of = ": EDAA's, of the sim's airport data";
  for (const [tower, fis, active, standby] of [
    [
      135.15,
      { type: 3, freqMHz: 135.155, name: "LANGEN INFORMATION" },
      "COM1 Tower 135.155" + of,
      "COM1 standby Approach 120.400" + of,
    ],
    [
      135.15,
      { type: 3, freqMHz: 135.16, name: "LANGEN INFORMATION" },
      "COM1 Tower 135.150" + of,
      "COM1 standby FIS 135.160: EDAA's LANGEN INFORMATION, of the sim's airport data",
    ],
    [
      135.155,
      { type: 3, freqMHz: 135.1583, name: "LANGEN INFORMATION" },
      "COM1 Tower 135.155" + of,
      "COM1 standby FIS 135.158: EDAA's LANGEN INFORMATION, of the sim's airport data",
    ],
    [
      135.155,
      { type: 3, freqMHz: 135.15, name: "LANGEN INFORMATION" },
      "COM1 Tower 135.155" + of,
      "COM1 standby Approach 120.400" + of,
    ],
  ]) {
    const t = await withCockpit(
      {},
      {
        facilities: edaaWith([
          { type: 8, freqMHz: 120.4, name: "APPROACH" },
          { type: 6, freqMHz: tower, name: "TOWER" },
          fis,
        ]),
      },
    );
    await pollFor(t, Object.assign({}, NAV_ROUTE, { vfr: true }));
    assert.deepEqual(
      setupLines(t).filter(
        (l) => l.startsWith("COM1") && !l.includes(" receive "),
      ),
      [active, standby],
      JSON.stringify(fis),
    );
  }
});

test("cockpit set-up: COM2 to the AWOS, else the ASOS, where the airport has no ATIS", async () => {
  const AWOS = { type: 12, freqMHz: 118.325, name: "AWOS-3" };
  const ASOS = { type: 13, freqMHz: 119.275, name: "ASOS" };
  const TWR = { type: 6, freqMHz: 118.1, name: "TOWER" };
  const of = ": EDAA's, of the sim's airport data";
  for (const [frequencies, lines, part] of [
    [
      [ASOS, AWOS, TWR],
      ["COM2 AWOS 118.325" + of, "COM2 standby guard 121.500"],
      "TWR/AWOS",
    ],
    [
      [ASOS, TWR],
      ["COM2 ASOS 119.275" + of, "COM2 standby guard 121.500"],
      "TWR/ASOS",
    ],
    // One sent over a VOR, which COM2 doesn't tune: the other.
    [
      [Object.assign({}, AWOS, { freqMHz: 113.3 }), ASOS, TWR],
      ["COM2 ASOS 119.275" + of, "COM2 standby guard 121.500"],
      "TWR/ASOS",
    ],
    // Never beside an ATIS.
    [
      [AWOS, ASOS, { type: 1, freqMHz: 126.03, name: "ATIS" }, TWR],
      ["COM2 ATIS 126.030" + of, "COM2 standby guard 121.500"],
      "TWR/ATIS",
    ],
  ]) {
    const g = await withCockpit(
      { "NAV AVAILABLE:1": 0, "NAV AVAILABLE:2": 0, "ADF AVAILABLE:1": 0 },
      { facilities: edaaWith(frequencies) },
    );
    await pollFor(g, NAV_ROUTE);
    assert.deepEqual(
      setupLines(g).filter(
        (l) => l.startsWith("COM2") && !l.includes(" receive "),
      ),
      lines,
    );
    assert.ok(
      g.scope.screen.textContent.includes(", COM " + part + ","),
      g.scope.screen.textContent,
    );
    assert.deepEqual(unknownKeys(g), []);
  }
});

test("cockpit set-up: COM2 to the departure ATIS, its standby to another of the airport's, by their names", async () => {
  const atis = (freqMHz, name) =>
    name === undefined ? { type: 1, freqMHz } : { type: 1, freqMHz, name };
  const line = (what, mhz) =>
    "COM2 " + what + " " + mhz + ": EDAA's, of the sim's airport data";
  for (const [frequencies, active, standby] of [
    // Departure and arrival, by the names the sim's data has.
    [
      [atis(126.03, "ARR ATIS"), atis(123.13, "ATIS DEP")],
      ["departure ATIS", 123.13],
      ["arrival ATIS", 126.03],
    ],
    [
      [atis(126.03, "ATIS ARR"), atis(123.13, "DEP ATIS")],
      ["departure ATIS", 123.13],
      ["arrival ATIS", 126.03],
    ],
    [
      [atis(126.03, "Arrival ATIS"), atis(123.13, "Departure ATIS")],
      ["departure ATIS", 123.13],
      ["arrival ATIS", 126.03],
    ],
    [
      [atis(126.03, "ARRIVALS ATIS"), atis(123.13, "DEPARTURES ATIS")],
      ["departure ATIS", 123.13],
      ["arrival ATIS", 126.03],
    ],
    // A departure's beside one of neither: the departure's goes active.
    [
      [atis(126.03, "ATIS"), atis(123.13, "DEP ATIS")],
      ["departure ATIS", 123.13],
      ["ATIS", 126.03],
    ],
    // The arrival's goes on standby before one of neither.
    [
      [atis(123.13, "DEP ATIS"), atis(127.5, "ATIS"), atis(126.03, "ARR ATIS")],
      ["departure ATIS", 123.13],
      ["arrival ATIS", 126.03],
    ],
    // A second departure's, of another frequency, too.
    [
      [atis(123.13, "DEP ATIS"), atis(125, "ATIS DEP")],
      ["departure ATIS", 123.13],
      ["departure ATIS", 125],
    ],
    // By whole words only: Independence's and Arras's are neither.
    [
      [atis(123.13, "INDEPENDENCE ATIS"), atis(126.03, "ARR ATIS")],
      ["ATIS", 123.13],
      ["arrival ATIS", 126.03],
    ],
    [
      [atis(126.03, "Arras ATIS"), atis(123.13, "ATIS ARR")],
      ["ATIS", 126.03],
      ["arrival ATIS", 123.13],
    ],
    // An arrival's beside one of neither: that one goes active.
    [
      [atis(126.03, "ARR ATIS"), atis(123.13, "ATIS")],
      ["ATIS", 123.13],
      ["arrival ATIS", 126.03],
    ],
    // Two of neither, also without a name: the first, then the next.
    [
      [atis(123.13, ""), atis(126.03)],
      ["ATIS", 123.13],
      ["ATIS", 126.03],
    ],
    // One: the standby to guard, as at EDDM.
    [[atis(123.13, "ATIS")], ["ATIS", 123.13], null],
    // The same frequency twice is one.
    [
      [atis(123.13, "ARR ATIS"), atis(123.13, "DEP ATIS")],
      ["departure ATIS", 123.13],
      null,
    ],
    // So is a 25 kHz value beside the 8.33 kHz channel of its
    // frequency, 123.125 beside 123.130: the channel's, either way.
    [
      [atis(123.125, "ARR ATIS"), atis(123.13, "DEP ATIS")],
      ["departure ATIS", 123.13],
      null,
    ],
    [
      [atis(123.125, "DEP ATIS"), atis(123.13, "ARR ATIS")],
      ["departure ATIS", 123.13],
      null,
    ],
    [
      [atis(123.13, "DEP ATIS"), atis(123.125, "ARR ATIS"), atis(126.03)],
      ["departure ATIS", 123.13],
      ["ATIS", 126.03],
    ],
    // One 2 kHz from 123.130, 123.128, which names no channel, is
    // another: 123.130 tunes 123.125.
    [
      [atis(123.13, "DEP ATIS"), atis(123.128, "ARR ATIS")],
      ["departure ATIS", 123.13],
      ["arrival ATIS", 123.128],
    ],
  ]) {
    const g = await withCockpit({}, { facilities: edaaWith(frequencies) });
    await pollFor(g, NAV_ROUTE);
    const want = [
      ["K:COM2_RADIO_SET_HZ", Math.round(active[1] * 1e6)],
      ["K:COM2_STBY_RADIO_SET_HZ", standby ? standby[1] * 1e6 : 121500000],
    ];
    assert.deepEqual(
      g.all.filter(([event]) => /^K:COM2_.*_HZ$/.test(event)),
      want.map(([event, hz]) => [event, Math.round(hz)]),
      JSON.stringify(frequencies),
    );
    assert.deepEqual(
      setupLines(g).filter(
        (l) => l.startsWith("COM2") && !l.includes(" receive "),
      ),
      [
        line(active[0], active[1].toFixed(3)),
        standby
          ? line("standby " + standby[0], standby[1].toFixed(3))
          : "COM2 standby guard 121.500",
      ],
    );
  }

  // No ATIS: COM2's active to guard, its standby as it is.
  const none = await withCockpit(
    { "COM STANDBY FREQUENCY:2": 124.325 },
    { facilities: edaaWith([{ type: 6, freqMHz: 118.1, name: "TOWER" }]) },
  );
  await pollFor(none, NAV_ROUTE);
  assert.deepEqual(
    none.all.filter(([event]) => /^K:COM2_.*_HZ$/.test(event)),
    [["K:COM2_RADIO_SET_HZ", 121500000]],
  );
  assert.equal(none.sim["COM ACTIVE FREQUENCY:2"], 121.5);
  assert.equal(none.sim["COM STANDBY FREQUENCY:2"], 124.325);
  assert.deepEqual(
    setupLines(none).filter(
      (l) => l.startsWith("COM2") && !l.includes(" receive "),
    ),
    [
      "COM2 guard 121.500",
      "COM2 standby not set: no ATIS in the sim's airport data",
    ],
  );
  assert.deepEqual(unknownKeys(none), []);
  // Without COM2: nothing of it.
  const one = await withCockpit(
    { "COM AVAILABLE:2": 0 },
    { facilities: edaaWith([{ type: 1, freqMHz: 123.13, name: "ATIS" }]) },
  );
  await pollFor(one, NAV_ROUTE);
  assert.deepEqual(
    one.all.filter(([event]) => /^K:COM2_/.test(event)),
    [],
  );
  assert.deepEqual(
    setupLines(one).filter((l) => l.startsWith("COM2")),
    ["COM2 not set: no COM2"],
  );
});

test("cockpit set-up: COM2's standby the aircraft puts back is set again, as the others", async () => {
  let recheck = () => {};
  const clock = {
    setTimeout: (fn, ms) => {
      if (ms === 2000) {
        return setImmediate(fn);
      }
      if (ms === 10000) {
        recheck = fn;
      }
      return null;
    },
    clearTimeout: () => {},
  };
  // Without NAV radios and an ADF, for the MFD's line in full.
  const cockpit = async () => {
    const g = await withCockpit(
      {
        "COM STANDBY FREQUENCY:2": 124.85,
        "NAV AVAILABLE:1": 0,
        "NAV AVAILABLE:2": 0,
        "ADF AVAILABLE:1": 0,
      },
      {
        clock,
        facilities: edaaWith([
          { type: 1, freqMHz: 123.13, name: "ATIS DEP" },
          { type: 1, freqMHz: 126.03, name: "ATIS ARR" },
          { type: 6, freqMHz: 118.1, name: "TOWER" },
        ]),
      },
    );
    await pollFor(g, NAV_ROUTE);
    assert.equal(g.sim["COM STANDBY FREQUENCY:2"], 126.03);
    g.sim["COM STANDBY FREQUENCY:2"] = 124.85;
    recheck();
    await settle();
    assert.equal(g.sim["COM STANDBY FREQUENCY:2"], 126.03);
    return g;
  };

  // Set again, and kept.
  const g = await cockpit();
  recheck();
  await settle();
  assert.ok(
    setupLines(g).includes(
      "COM2 standby arrival ATIS 126.030: EDAA's, of the sim's airport data (set again after it changed to 124.850)",
    ),
  );

  // Put back again: given up, said by its label.
  const h = await cockpit();
  h.sim["COM STANDBY FREQUENCY:2"] = 124.85;
  recheck();
  await settle();
  assert.ok(
    setupLines(h).includes(
      "COM2 STBY went back to 124.850 after it was set, also when set again: the aircraft's radio keeps its own",
    ),
  );
  assert.match(h.scope.screen.textContent, /; not taken: COM2 STBY$/);
});

test("cockpit set-up: COM2's standby is set again on a save again, as the others, where the aircraft still holds it", async () => {
  const frequencies = [
    { type: 1, freqMHz: 123.13, name: "ATIS DEP" },
    { type: 1, freqMHz: 126.03, name: "ATIS ARR" },
    { type: 6, freqMHz: 118.1, name: "TOWER" },
  ];
  const facilities = edaaWith(frequencies);
  const g = await withCockpit({}, { facilities });
  await pollFor(g, NAV_ROUTE);
  assert.equal(g.sim["COM STANDBY FREQUENCY:2"], 126.03);
  // NAV_ROUTE saved again, minutes after, as the sim's arrival ATIS
  // changed.
  const again = (minutes) =>
    Object.assign({}, NAV_ROUTE, {
      id: "n" + minutes,
      savedAt: NAV_ROUTE.savedAt + minutes * 60000,
    });
  frequencies[1] = { type: 1, freqMHz: 127.5, name: "ATIS ARR" };
  g.all.length = 0;
  await pollFor(g, again(1));
  assert.deepEqual(
    g.all.filter(([event]) => /^K:COM/.test(event)),
    [["K:COM2_STBY_RADIO_SET_HZ", 127500000]],
  );
  assert.deepEqual(setupLines(g), [
    "COM2 standby arrival ATIS 127.500: EDAA's, of the sim's airport data, changed in the sim",
  ]);

  // The pilot set it since: it stays, which its line says.
  g.sim["COM STANDBY FREQUENCY:2"] = 124.85;
  frequencies[1] = { type: 1, freqMHz: 128.2, name: "ATIS ARR" };
  g.all.length = 0;
  await pollFor(g, again(2));
  assert.deepEqual(g.all, []);
  assert.deepEqual(setupLines(g), [
    "COM2 STBY 124.850 stays, not set to 128.200: you changed it after the set-up",
  ]);
});

test("cockpit set-up: COM2's standby on guard, and the receives, stay as set on a save again, unless a second ATIS comes or goes", async () => {
  const frequencies = [
    { type: 1, freqMHz: 123.13, name: "ATIS" },
    { type: 6, freqMHz: 118.1, name: "TOWER" },
  ];
  const g = await withCockpit({}, { facilities: edaaWith(frequencies) });
  await pollFor(g, NAV_ROUTE);
  assert.equal(g.sim["COM STANDBY FREQUENCY:2"], 121.5);
  const again = (minutes, level) =>
    Object.assign({}, NAV_ROUTE, {
      id: "n" + minutes,
      savedAt: NAV_ROUTE.savedAt + minutes * 60000,
      points: NAV_ROUTE.points.map((p) =>
        p.levelFt ? Object.assign({}, p, { levelFt: level }) : p,
      ),
    });

  // Saved again with another level: only that is set again.
  g.all.length = 0;
  await pollFor(g, again(1, 5500));
  assert.deepEqual(g.all, [["K:AP_ALT_VAR_SET_ENGLISH", 5500]]);

  // A second ATIS in the sim's data since: the standby goes to it, ...
  frequencies.push({ type: 1, freqMHz: 126.03, name: "ARR ATIS" });
  g.all.length = 0;
  await pollFor(g, again(2, 5500));
  assert.deepEqual(g.all, [["K:COM2_STBY_RADIO_SET_HZ", 126030000]]);
  assert.deepEqual(setupLines(g), [
    "COM2 standby arrival ATIS 126.030: EDAA's, of the sim's airport data, changed in the sim",
  ]);

  // ... and back to guard once it is gone.
  frequencies.pop();
  g.all.length = 0;
  await pollFor(g, again(3, 5500));
  assert.deepEqual(g.all, [["K:COM2_STBY_RADIO_SET_HZ", 121500000]]);
  assert.deepEqual(setupLines(g), [
    "COM2 standby guard 121.500, changed in the sim",
  ]);
  assert.deepEqual(unknownKeys(g), []);
});

test("cockpit set-up: COM2's active on guard without an ATIS stays as set on a save again, until an ATIS comes or goes in the sim's data", async () => {
  const frequencies = [{ type: 6, freqMHz: 118.1, name: "TOWER" }];
  const g = await withCockpit(
    { "COM STANDBY FREQUENCY:2": 124.325 },
    { facilities: edaaWith(frequencies) },
  );
  await pollFor(g, NAV_ROUTE);
  assert.equal(g.sim["COM ACTIVE FREQUENCY:2"], 121.5);
  const again = (minutes) =>
    Object.assign({}, NAV_ROUTE, {
      id: "n" + minutes,
      savedAt: NAV_ROUTE.savedAt + minutes * 60000,
      points: NAV_ROUTE.points.map((p) =>
        p.levelFt ? Object.assign({}, p, { levelFt: 5500 }) : p,
      ),
    });

  // Saved again with another level: only that is set again.
  g.all.length = 0;
  await pollFor(g, again(1));
  assert.deepEqual(g.all, [["K:AP_ALT_VAR_SET_ENGLISH", 5500]]);

  // An ATIS in the sim's data since: the active goes to it, the standby
  // to guard, as a set-up with it would.
  frequencies.push({ type: 1, freqMHz: 126.03, name: "ATIS" });
  g.all.length = 0;
  await pollFor(g, again(2));
  assert.deepEqual(g.all, [
    ["K:COM2_RADIO_SET_HZ", 126030000],
    ["K:COM2_STBY_RADIO_SET_HZ", 121500000],
  ]);
  assert.deepEqual(setupLines(g), [
    "COM2 ATIS 126.030: EDAA's, of the sim's airport data, changed in the sim",
    "COM2 standby guard 121.500, changed in the sim",
  ]);
  assert.equal(g.sim["COM STANDBY FREQUENCY:2"], 121.5);

  // Gone again: guard on the active, also on the standby still.
  frequencies.pop();
  g.all.length = 0;
  await pollFor(g, again(3));
  assert.deepEqual(g.all, [["K:COM2_RADIO_SET_HZ", 121500000]]);
  assert.deepEqual(setupLines(g), ["COM2 guard 121.500, changed in the sim"]);
  assert.equal(g.sim["COM ACTIVE FREQUENCY:2"], 121.5);
  assert.equal(g.sim["COM STANDBY FREQUENCY:2"], 121.5);
  // Not "nothing set": guard is the set again's part.
  assert.equal(
    g.scope.screen.textContent,
    "SkyDemonConnect: Cockpit set again: COM GUARD",
  );

  // And back: the ATIS on the active, guard on standby as it was.
  frequencies.push({ type: 1, freqMHz: 126.03, name: "ATIS" });
  g.all.length = 0;
  await pollFor(g, again(4));
  assert.deepEqual(g.all, [["K:COM2_RADIO_SET_HZ", 126030000]]);
  assert.equal(g.sim["COM ACTIVE FREQUENCY:2"], 126.03);
  assert.equal(g.sim["COM STANDBY FREQUENCY:2"], 121.5);
  assert.deepEqual(unknownKeys(g), []);
});

test("cockpit set-up: COM2's standby the pilot tuned stays on a save again that brings an ATIS onto its active", async () => {
  const frequencies = [{ type: 6, freqMHz: 118.1, name: "TOWER" }];
  const g = await withCockpit(
    { "COM STANDBY FREQUENCY:2": 124.325 },
    { facilities: edaaWith(frequencies) },
  );
  await pollFor(g, NAV_ROUTE);
  assert.equal(g.sim["COM ACTIVE FREQUENCY:2"], 121.5);
  g.sim["COM STANDBY FREQUENCY:2"] = 119.0;
  frequencies.push({ type: 1, freqMHz: 126.03, name: "ATIS" });
  g.all.length = 0;
  await pollFor(
    g,
    Object.assign({}, NAV_ROUTE, {
      id: "n1",
      savedAt: NAV_ROUTE.savedAt + 60000,
    }),
  );
  assert.deepEqual(g.all, [["K:COM2_RADIO_SET_HZ", 126030000]]);
  assert.equal(g.sim["COM STANDBY FREQUENCY:2"], 119.0);
  assert.deepEqual(setupLines(g), [
    "COM2 ATIS 126.030: EDAA's, of the sim's airport data, changed in the sim",
    "COM2 STBY 119.000 stays, not set to 121.500: changed after the set-up",
  ]);

  // Saved again as it is: kept, neither set nor said again.
  const said = setupLines(g);
  const logged = g.scope.logged.log.length;
  g.all.length = 0;
  await pollFor(
    g,
    Object.assign({}, NAV_ROUTE, {
      id: "n1b",
      savedAt: NAV_ROUTE.savedAt + 90000,
    }),
  );
  assert.deepEqual(g.all, []);
  assert.deepEqual(setupLines(g), said);
  assert.ok(
    !g.scope.logged.log.slice(logged).some((l) => / stays, /.test(l)),
    g.scope.logged.log.slice(logged).join("\n"),
  );

  // Kept as the pilot's: neither the ATIS going nor coming again sets it.
  frequencies.pop();
  g.all.length = 0;
  await pollFor(
    g,
    Object.assign({}, NAV_ROUTE, {
      id: "n2",
      savedAt: NAV_ROUTE.savedAt + 120000,
    }),
  );
  assert.deepEqual(g.all, [["K:COM2_RADIO_SET_HZ", 121500000]]);
  frequencies.push({ type: 1, freqMHz: 126.03, name: "ATIS" });
  g.all.length = 0;
  await pollFor(
    g,
    Object.assign({}, NAV_ROUTE, {
      id: "n3",
      savedAt: NAV_ROUTE.savedAt + 180000,
    }),
  );
  assert.deepEqual(g.all, [["K:COM2_RADIO_SET_HZ", 126030000]]);
  assert.equal(g.sim["COM STANDBY FREQUENCY:2"], 119.0);
  assert.deepEqual(unknownKeys(g), []);
});

/** NAV_ROUTE saved again n minutes later, as it was. */
function savedLater(n) {
  return Object.assign({}, NAV_ROUTE, {
    id: "s" + n,
    savedAt: NAV_ROUTE.savedAt + n * 60000,
  });
}

test("cockpit set-up: COM2's standby of guard the pilot tuned stays through saves again of the ATIS going and coming", async () => {
  const frequencies = [
    { type: 6, freqMHz: 118.1, name: "TOWER" },
    { type: 1, freqMHz: 126.03, name: "ATIS" },
  ];
  const g = await withCockpit({}, { facilities: edaaWith(frequencies) });
  await pollFor(g, NAV_ROUTE);
  assert.equal(g.sim["COM ACTIVE FREQUENCY:2"], 126.03);
  assert.equal(g.sim["COM STANDBY FREQUENCY:2"], 121.5);
  g.sim["COM STANDBY FREQUENCY:2"] = 119.0;

  // The ATIS gone: guard on the active; the pilot's standby stays,
  // unsaid, as this one sets none.
  frequencies.pop();
  g.all.length = 0;
  await pollFor(g, savedLater(1));
  assert.deepEqual(g.all, [["K:COM2_RADIO_SET_HZ", 121500000]]);
  assert.deepEqual(setupLines(g), ["COM2 guard 121.500, changed in the sim"]);

  // Back: the ATIS on the active, the standby still the pilot's.
  frequencies.push({ type: 1, freqMHz: 126.03, name: "ATIS" });
  g.all.length = 0;
  await pollFor(g, savedLater(2));
  assert.deepEqual(g.all, [["K:COM2_RADIO_SET_HZ", 126030000]]);
  assert.equal(g.sim["COM STANDBY FREQUENCY:2"], 119.0);
  assert.deepEqual(setupLines(g), [
    "COM2 ATIS 126.030: EDAA's, of the sim's airport data, changed in the sim",
  ]);
  assert.deepEqual(unknownKeys(g), []);
});

test("cockpit set-up: a save again leaves COM2's active the pilot tuned, as the ATIS went from the sim's data, and its standby", async () => {
  const frequencies = [
    { type: 6, freqMHz: 118.1, name: "TOWER" },
    { type: 1, freqMHz: 126.03, name: "ATIS" },
  ];
  const g = await withCockpit({}, { facilities: edaaWith(frequencies) });
  await pollFor(g, NAV_ROUTE);
  assert.equal(g.sim["COM ACTIVE FREQUENCY:2"], 126.03);
  assert.equal(g.sim["COM STANDBY FREQUENCY:2"], 121.5);
  g.sim["COM ACTIVE FREQUENCY:2"] = 119.0;
  frequencies.pop();
  g.all.length = 0;
  await pollFor(g, savedLater(1));
  // The active stays the pilot's, the standby on guard as it was.
  assert.deepEqual(comEvents(g), []);
  assert.equal(g.sim["COM ACTIVE FREQUENCY:2"], 119.0);
  assert.equal(g.sim["COM STANDBY FREQUENCY:2"], 121.5);
  assert.deepEqual(setupLines(g), [
    "COM2 119.000 stays, not set to 121.500: you changed it after the set-up",
  ]);
  assert.deepEqual(unknownKeys(g), []);
});

test("cockpit set-up: a save again sets a fresh standby that already reads as it would set it, not said to stay", async () => {
  const frequencies = [{ type: 6, freqMHz: 118.1, name: "TOWER" }];
  const g = await withCockpit(
    { "COM STANDBY FREQUENCY:2": 124.325 },
    { facilities: edaaWith(frequencies) },
  );
  await pollFor(g, NAV_ROUTE);
  // Guard on the standby by the pilot too, then an ATIS.
  g.sim["COM STANDBY FREQUENCY:2"] = 121.5;
  frequencies.push({ type: 1, freqMHz: 126.03, name: "ATIS" });
  g.all.length = 0;
  await pollFor(g, savedLater(1));
  assert.deepEqual(comEvents(g), [
    ["K:COM2_RADIO_SET_HZ", 126030000],
    ["K:COM2_STBY_RADIO_SET_HZ", 121500000],
  ]);
  assert.deepEqual(setupLines(g), [
    "COM2 ATIS 126.030: EDAA's, of the sim's airport data, changed in the sim",
    "COM2 standby guard 121.500, changed in the sim",
  ]);
});

test("cockpit set-up: a save again finds a radio already as it would set it, e.g. flipped by the pilot: set, not said to stay", async () => {
  const frequencies = [
    { type: 6, freqMHz: 118.1, name: "TOWER" },
    { type: 1, freqMHz: 126.03, name: "ATIS" },
  ];
  const g = await withCockpit({}, { facilities: edaaWith(frequencies) });
  await pollFor(g, NAV_ROUTE);
  // Flipped: guard active, the ATIS on standby.
  g.sim["COM ACTIVE FREQUENCY:2"] = 121.5;
  g.sim["COM STANDBY FREQUENCY:2"] = 126.03;
  frequencies.pop();
  g.all.length = 0;
  await pollFor(g, savedLater(1));
  assert.deepEqual(g.all, [["K:COM2_RADIO_SET_HZ", 121500000]]);
  assert.deepEqual(setupLines(g), ["COM2 guard 121.500, changed in the sim"]);
  assert.equal(
    g.scope.screen.textContent,
    "SkyDemonConnect: Cockpit set again: COM GUARD",
  );
  assert.equal(g.sim["COM STANDBY FREQUENCY:2"], 126.03);
  assert.deepEqual(unknownKeys(g), []);
});

// What each value of the set-up is read as, by its key.
const SETUP_SIMVARS = {
  alt: "AUTOPILOT ALTITUDE LOCK VAR:1",
  hdg: "AUTOPILOT HEADING LOCK DIR:1",
  crs1: "NAV OBS:1",
  crs2: "NAV OBS:2",
  com1: "COM ACTIVE FREQUENCY:1",
  com1s: "COM STANDBY FREQUENCY:1",
  com2: "COM ACTIVE FREQUENCY:2",
  com2s: "COM STANDBY FREQUENCY:2",
  nav1: "NAV ACTIVE FREQUENCY:1",
  nav1s: "NAV STANDBY FREQUENCY:1",
  nav2: "NAV ACTIVE FREQUENCY:2",
  nav2s: "NAV STANDBY FREQUENCY:2",
  adfs: "ADF STANDBY FREQUENCY:1",
};

test("cockpit set-up: a save again counts any value already as it would set it as set, not said to stay", async () => {
  // EDAA's frequencies, and the route saved again by other VORs and an
  // NDB, another first leg and level; its Delivery, Ground and ATIS
  // changed in the sim since, and a second ATIS.
  const frequencies = () => [
    { type: 1, freqMHz: 123.13, name: "ATIS" },
    { type: 7, freqMHz: 121.855, name: "DELIVERY" },
    { type: 5, freqMHz: 121.9, name: "GROUND" },
  ];
  const others = [
    Object.assign(fac("V", "MOR", 50.1, 7.3), { freqMHz: 113.5, type: 2 }),
    Object.assign(fac("N", "XY", 50.1, 7.5), { freqMHz: 400 }),
    Object.assign(fac("V", "ZZZ", 50.3, 7.7), { freqMHz: 111, type: 2 }),
  ];
  const saved = Object.assign({}, NAV_ROUTE, {
    id: "n1",
    savedAt: NAV_ROUTE.savedAt + 60000,
    points: NAV_ROUTE.points.map((p, i) =>
      i > 0 && i < 4
        ? Object.assign({}, p, { lat: i === 3 ? 50.3 : 50.1, levelFt: 5500 })
        : p,
    ),
  });
  const run = async (before) => {
    const freqs = frequencies();
    const g = await withCockpit(
      { "COM STANDBY FREQUENCY:2": 124.325 },
      { facilities: edaaWith(freqs).concat(others) },
    );
    await pollFor(g, NAV_ROUTE);
    freqs.splice(
      0,
      3,
      { type: 1, freqMHz: 123.33, name: "DEP ATIS" },
      { type: 1, freqMHz: 126.03, name: "ARR ATIS" },
      { type: 7, freqMHz: 121.755, name: "DELIVERY" },
      { type: 5, freqMHz: 121.8, name: "GROUND" },
    );
    before(g);
    g.all.length = 0;
    await pollFor(g, saved);
    return g;
  };
  // What it sets again, by key, each changed.
  const all = await run(() => {});
  const want = {};
  for (const [key, name] of Object.entries(SETUP_SIMVARS)) {
    // No third VOR for NAV2's standby, in either.
    if (key !== "nav2s") {
      want[key] = all.sim[name];
    }
  }
  // The NAV radios' courses the courses in to "MOR" and "ZZZ", on the legs
  // to them: NAV1's at "MOR", where the great circle bent a degree.
  assert.deepEqual(want, {
    alt: 5500,
    hdg: 65,
    crs1: 66,
    crs2: 36,
    com1: 121.755,
    com1s: 121.8,
    com2: 123.33,
    com2s: 126.03,
    nav1: 113.5,
    nav1s: 111,
    nav2: 111,
    adfs: 400,
  });
  // All its lines, as the set again told them: its text for
  // SkyDemonConnect, of every value changed, is cut, see setupDoneText.
  const told = (g) => plain(g.p.setup.latest.lines);
  const lines = told(all);
  assert.equal(lines.length, 12, lines.join("\n"));
  // Each already as it would set it, e.g. by the pilot: set all the
  // same, not said to stay.
  for (const [key, value] of Object.entries(want)) {
    const g = await run((t) => {
      t.sim[SETUP_SIMVARS[key]] = value;
    });
    assert.deepEqual(
      told(g).filter((l) => / stays, /.test(l)),
      [],
      key,
    );
    assert.equal(told(g).length, 12, key);
    assert.equal(g.sim[SETUP_SIMVARS[key]], want[key], key);
  }
});

// A route of one VOR saved again with three: NAV1's standby and NAV2
// go to the new ones, NAV2's course with it, where the aircraft still
// holds what it held; one the pilot tuned since stays, and so does
// NAV2's course while NAV2 isn't on its VOR.
test("cockpit set-up: a save again with more VORs tunes the NAV radios to them", async () => {
  const run = async (before, clock) => {
    const g = await withCockpit(
      {
        "NAV STANDBY FREQUENCY:1": 110.5,
        "NAV ACTIVE FREQUENCY:2": 110.5,
        "NAV STANDBY FREQUENCY:2": 110.5,
      },
      { facilities: NAV_FACILITIES.concat([SPR, WLD]), clock },
    );
    await pollFor(g, navRouteBy(["INN", "DR"]));
    await before(g);
    g.all.length = 0;
    await pollFor(
      g,
      Object.assign(navRouteBy(["INN", "DR", "SPR", "LEG"]), {
        id: "n1",
        savedAt: NAV_ROUTE.savedAt + 60000,
      }),
    );
    return g;
  };
  const all = await run(() => {});
  assert.deepEqual(all.all, [
    ["K:VOR2_SET", 15],
    ["K:NAV1_STBY_SET_HZ", 116600000],
    ["K:NAV2_RADIO_SET_HZ", 116600000],
    ["K:NAV2_STBY_SET_HZ", 112300000],
  ]);
  assert.deepEqual(plain(all.p.setup.latest.lines), [
    "NAV2 course 015°: the leg to SPR's magnetic course, 012° true, variation 3° W, changed with the route",
    "NAV1 standby 116.60 SPR: the route's second VOR, changed with the route",
    "NAV2 116.60 SPR: the route's second VOR, changed with the route",
    "NAV2 standby 112.30 LEG: the route's third VOR, changed with the route",
  ]);

  // NAV2 tuned by the pilot since: it stays, its course too.
  const tuned = await run((g) => {
    g.sim["NAV ACTIVE FREQUENCY:2"] = 113.1;
  });
  assert.deepEqual(tuned.all, [
    ["K:NAV1_STBY_SET_HZ", 116600000],
    ["K:NAV2_STBY_SET_HZ", 112300000],
  ]);
  assert.equal(tuned.sim["NAV ACTIVE FREQUENCY:2"], 113.1);
  assert.equal(tuned.sim["NAV OBS:2"], 93);
  const lines = plain(tuned.p.setup.latest.lines);
  for (const line of [
    "NAV2 113.10 stays, not set to 116.60: changed after the set-up",
    "CRS2 093 stays, not set to 015: NAV2 isn't on SPR",
  ]) {
    assert.ok(lines.includes(line), lines.join("\n"));
  }
  // Saved again with nothing changed: nothing set, nor said again.
  const latest = tuned.p.setup.latest;
  tuned.all.length = 0;
  await pollFor(
    tuned,
    Object.assign(navRouteBy(["INN", "DR", "SPR", "LEG"]), {
      id: "n2",
      savedAt: NAV_ROUTE.savedAt + 120000,
    }),
  );
  assert.deepEqual(tuned.all, []);
  assert.equal(tuned.p.setup.latest, latest);

  // What it held before the set-up put back over the pilot's as the
  // avionics started: tuned as without a change.
  const k = powerClock();
  const back = await run(async (g) => {
    const first = navRouteBy(["INN", "DR"]);
    g.sim["NAV ACTIVE FREQUENCY:2"] = 113.1;
    g.sim["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
    await pollFor(g, first);
    g.sim["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
    await pollFor(g, first);
    g.sim["NAV ACTIVE FREQUENCY:2"] = 110.5;
    k.stable();
    await pollFor(g, first);
  }, k);
  assert.deepEqual(back.all, all.all);

  // Its course at SPR's already, as the pilot set it: as set, not said
  // to stay.
  const both = await run((g) => {
    g.sim["NAV ACTIVE FREQUENCY:2"] = 113.1;
    g.sim["NAV OBS:2"] = 15;
  });
  const said = plain(both.p.setup.latest.lines);
  assert.ok(!said.some((l) => /^CRS2 /.test(l)), said.join("\n"));
  assert.equal(both.sim["NAV OBS:2"], 15);
});

/**
 * withCockpit's G1000, NAV_FACILITIES, SPR, WLD and others besides, set
 * up for navRouteBy(from), before(g) after it, then a save again of
 * navRouteBy(to), which g.all has the key events of alone.
 */
async function savedWithVors(from, to, before, values, others) {
  const g = await withCockpit(values || {}, {
    facilities: NAV_FACILITIES.concat([SPR, WLD], others || []),
  });
  await pollFor(g, navRouteBy(from, others));
  before(g);
  g.all.length = 0;
  await pollFor(
    g,
    Object.assign(navRouteBy(to, others), {
      id: "n1",
      savedAt: NAV_ROUTE.savedAt + 60000,
    }),
  );
  return g;
}

// A route saved again with fewer VORs: the NAV sides of those it lost
// stay as they are, said once, and so does NAV2's course while NAV2 is
// on its VOR still; once retuned, the course goes to the first leg's.
test("cockpit set-up: a save again with fewer VORs leaves the NAV radios as they are", async () => {
  const from = ["INN", "DR", "SPR", "LEG"];
  const g = await savedWithVors(from, ["INN", "DR"], () => {});
  assert.deepEqual(g.all, []);
  assert.deepEqual(plain(g.p.setup.latest.lines), [
    "CRS2 015 stays: NAV2 still on SPR, no second VOR on the route now",
    "NAV1 STBY, NAV2 and NAV2 STBY stay as they are: their VORs no longer on the route",
  ]);
  assert.equal(g.sim["NAV ACTIVE FREQUENCY:2"], 116.6);
  assert.equal(g.sim["NAV OBS:2"], 15);

  const tuned = await savedWithVors(from, ["INN", "DR"], (t) => {
    t.sim["NAV ACTIVE FREQUENCY:2"] = 113.1;
  });
  assert.deepEqual(tuned.all, [["K:VOR2_SET", 93]]);
  assert.deepEqual(plain(tuned.p.setup.latest.lines), [
    "NAV2 course 093°: the first leg's magnetic course, 090° true, variation 3° W, changed with the route",
    "NAV1 STBY, NAV2 and NAV2 STBY stay as they are: their VORs no longer on the route",
  ]);
});

// What stays as a route lost its VORs is said once: a later save that
// changes nothing the set-up uses sets nothing, nor says it again; one
// that brings the VORs back and loses them once more says it again.
test("cockpit set-up: a save again after one with fewer VORs, changing nothing the set-up uses, says nothing again", async () => {
  const from = ["INN", "DR", "SPR", "LEG"];
  const g = await savedWithVors(from, ["INN", "DR"], () => {});
  const latest = g.p.setup.latest;
  /** @param {string[]} ids @param {number} n */
  const save = (ids, n) =>
    pollFor(
      g,
      Object.assign(navRouteBy(ids), {
        id: "n" + n,
        savedAt: NAV_ROUTE.savedAt + n * 60000,
      }),
    );
  await save(["INN", "DR"], 2);
  assert.deepEqual(g.all, []);
  assert.equal(g.p.setup.latest, latest);
  assert.ok(
    g.scope.logged.log.some((l) =>
      l.includes("as the route changed: nothing it set up changed"),
    ),
    g.scope.logged.log.join("\n"),
  );
  await save(["INN", "DR"], 3);
  assert.equal(g.p.setup.latest, latest);

  // Back with its VORs, which the radios still hold, then without
  // again: said anew.
  await save(from, 4);
  assert.deepEqual(g.all, []);
  await save(["INN", "DR"], 5);
  assert.notEqual(g.p.setup.latest, latest);
  assert.deepEqual(plain(g.p.setup.latest.lines), [
    "CRS2 015 stays: NAV2 still on SPR, no second VOR on the route now",
    "NAV1 STBY, NAV2 and NAV2 STBY stay as they are: their VORs no longer on the route",
  ]);
});

// The point before SPR moved, SPR still NAV2's: its course goes to the
// new leg's, as NAV2 holds SPR already.
test("cockpit set-up: a save again sets a NAV radio's course of a new leg to its VOR, the radio on it", async () => {
  // Of all eight digits, as the ADF's largest are.
  const xy = Object.assign(fac("N", "XY", 50.1, 7.5), { freqMHz: 1234.5 });
  const g = await savedWithVors(
    ["INN", "DR", "SPR", "LEG"],
    ["INN", "XY", "SPR", "LEG"],
    () => {},
    {},
    [xy],
  );
  assert.deepEqual(g.all, [
    ["K:VOR2_SET", 21],
    ["K:ADF_STBY_SET", 0x12345000],
  ]);
  const lines = plain(g.p.setup.latest.lines);
  assert.ok(
    lines.includes(
      "NAV2 course 021°: the leg to SPR's magnetic course, 018° true, variation 3° W, changed with the route",
    ),
    lines.join("\n"),
  );
  assert.ok(!lines.some((l) => / isn't on /.test(l)), lines.join("\n"));
});

// NAV1's standby the set-up didn't set, which the aircraft changed as
// it booted, before the read back: a save again with a second VOR goes
// by what it read then, its active's record, not by what it held before.
test("cockpit set-up: a save again tunes a NAV standby the set-up didn't set by its active's read back", async () => {
  const booted = await withCockpit(
    { "NAV STANDBY FREQUENCY:1": 110.5 },
    { facilities: NAV_FACILITIES.concat([SPR, WLD]) },
  );
  const taken = Object.getOwnPropertyDescriptor(
    booted.sim,
    "K:NAV1_RADIO_SET_HZ",
  ).set;
  Object.defineProperty(booted.sim, "K:NAV1_RADIO_SET_HZ", {
    configurable: true,
    set: (v) => {
      taken(v);
      booted.sim["NAV STANDBY FREQUENCY:1"] = 109.0;
    },
  });
  await pollFor(booted, navRouteBy(["INN", "DR"]));
  booted.all.length = 0;
  await pollFor(
    booted,
    Object.assign(navRouteBy(["INN", "DR", "SPR"]), {
      id: "n1",
      savedAt: NAV_ROUTE.savedAt + 60000,
    }),
  );
  assert.ok(
    booted.all.some(([e, v]) => e === "K:NAV1_STBY_SET_HZ" && v === 116600000),
    JSON.stringify(booted.all),
  );
  assert.equal(booted.sim["NAV STANDBY FREQUENCY:1"], 116.6);
});

test("cockpit set-up: a save again counts COM1 a step off what it sets as set only on a radio seen to round", async () => {
  const run = async (rounds) => {
    const frequencies = [
      { type: 7, freqMHz: 121.705, name: "DELIVERY" },
      { type: 6, freqMHz: 118.1, name: "TOWER" },
    ];
    const g = await withCockpit({}, { facilities: edaaWith(frequencies) });
    if (rounds) {
      // A radio of 25 kHz channels, each time.
      const taken = Object.getOwnPropertyDescriptor(
        g.sim,
        "K:COM_RADIO_SET_HZ",
      ).set;
      Object.defineProperty(g.sim, "K:COM_RADIO_SET_HZ", {
        configurable: true,
        set: (v) => {
          taken(v);
          g.sim["COM ACTIVE FREQUENCY:1"] =
            Math.round(Math.round(v / 25000) * 25) / 1000;
        },
      });
    }
    await pollFor(g, NAV_ROUTE);
    // Delivery's frequency changed in the sim since, the radio on the
    // channel next to it.
    frequencies[0] = { type: 7, freqMHz: 121.855, name: "DELIVERY" };
    g.sim["COM ACTIVE FREQUENCY:1"] = 121.85;
    g.all.length = 0;
    await pollFor(g, savedLater(1));
    return g;
  };
  // 25 kHz, as its read back showed: as set.
  const coarse = await run(true);
  assert.deepEqual(
    comEvents(coarse).filter(([e]) => /^K:COM_RADIO/.test(e)),
    [["K:COM_RADIO_SET_HZ", 121855000]],
  );
  assert.ok(
    setupLines(coarse).includes(
      "COM1 Delivery 121.855: EDAA's, of the sim's airport data, changed in the sim (taken as 121.850)",
    ),
    setupLines(coarse).join("\n"),
  );
  // 8.33 kHz: 121.850 is a channel of its own, the pilot's.
  const fine = await run(false);
  assert.deepEqual(
    comEvents(fine).filter(([e]) => /^K:COM_RADIO/.test(e)),
    [],
  );
  assert.equal(fine.sim["COM ACTIVE FREQUENCY:1"], 121.85);
  assert.ok(
    setupLines(fine).includes(
      "COM1 121.850 stays, not set to 121.855: you changed it after the set-up",
    ),
    setupLines(fine).join("\n"),
  );
});

test("cockpit set-up: a save again with only the rules changed in SkyDemon tunes COM1's standby anew, as SkyDemon's change", async () => {
  const g = await withCockpit(
    {},
    {
      facilities: edaaWith([
        { type: 8, freqMHz: 120.4, name: "APPROACH" },
        { type: 11, freqMHz: 124.4, name: "" },
        { type: 6, freqMHz: 118.1, name: "TOWER" },
      ]),
    },
  );
  await pollFor(g, NAV_ROUTE);
  assert.equal(g.sim["COM STANDBY FREQUENCY:1"], 124.4);
  // IFR now: the Approach before the FIS.
  g.all.length = 0;
  await pollFor(g, Object.assign(savedLater(1), { vfr: false }));
  assert.deepEqual(
    comEvents(g).filter(([e]) => /^K:COM_/.test(e)),
    [["K:COM_STBY_RADIO_SET_HZ", 120400000]],
  );
  assert.ok(
    setupLines(g).includes(
      "COM1 standby Approach 120.400: EDAA's, of the sim's airport data, changed with the route",
    ),
    setupLines(g).join("\n"),
  );
  // VFR again: the FIS, SkyDemon's change too.
  g.all.length = 0;
  await pollFor(g, savedLater(2));
  assert.ok(
    setupLines(g).includes(
      "COM1 standby FIS 124.400: EDAA's, of the sim's airport data, changed with the route",
    ),
    setupLines(g).join("\n"),
  );
  assert.deepEqual(unknownKeys(g), []);

  // The rules and the ATIS changed: COM1's standby SkyDemon's, guard on
  // COM2 the sim's.
  const frequencies = [
    { type: 1, freqMHz: 123.13, name: "ATIS" },
    { type: 8, freqMHz: 120.4, name: "APPROACH" },
    { type: 11, freqMHz: 124.4, name: "" },
    { type: 6, freqMHz: 118.1, name: "TOWER" },
  ];
  const both = await withCockpit({}, { facilities: edaaWith(frequencies) });
  await pollFor(both, NAV_ROUTE);
  frequencies.shift();
  await pollFor(both, Object.assign(savedLater(1), { vfr: false }));
  assert.deepEqual(
    setupLines(both).filter((l) => l.startsWith("COM")),
    [
      "COM2 guard 121.500, changed in the sim",
      "COM1 standby Approach 120.400: EDAA's, of the sim's airport data, changed with the route",
    ],
  );
});

test("cockpit set-up: a save again that changes COM1 twice compares a new standby with what the one before read back", async () => {
  const frequencies = [{ type: 6, freqMHz: 118.1, name: "TOWER" }];
  const g = await withCockpit(
    { "COM STANDBY FREQUENCY:1": 124.85 },
    { facilities: edaaWith(frequencies) },
  );
  await pollFor(g, NAV_ROUTE);
  // A new Tower frequency, nothing next: COM1 alone.
  frequencies[0] = { type: 6, freqMHz: 118.2, name: "TOWER" };
  g.all.length = 0;
  await pollFor(g, savedLater(1));
  assert.deepEqual(
    comEvents(g).filter(([e]) => /^K:COM_/.test(e)),
    [["K:COM_RADIO_SET_HZ", 118200000]],
  );
  // Again, with a Departure radar now: its standby goes in, as it reads
  // as at that save's read back.
  frequencies[0] = { type: 6, freqMHz: 118.3, name: "TOWER" };
  frequencies.push({ type: 9, freqMHz: 119.25, name: "DEPARTURE" });
  g.all.length = 0;
  await pollFor(g, savedLater(2));
  assert.deepEqual(
    comEvents(g).filter(([e]) => /^K:COM_/.test(e)),
    [
      ["K:COM_RADIO_SET_HZ", 118300000],
      ["K:COM_STBY_RADIO_SET_HZ", 119250000],
    ],
  );
  assert.equal(g.sim["COM STANDBY FREQUENCY:1"], 119.25);
  assert.deepEqual(unknownKeys(g), []);
});

test("cockpit set-up: without the departure at the set-up, a save again that finds it leaves its frequencies alone", async () => {
  const g = await withCockpit(
    {},
    {
      facilities: edaaWith([
        { type: 1, freqMHz: 123.13, name: "ATIS DEP" },
        { type: 1, freqMHz: 126.03, name: "ARR ATIS" },
      ]),
    },
  );
  // The sim's search finds no airport, as it still loads the flight.
  const loader = g.fms.facLoader;
  const start = loader.startNearestSearchSession;
  let hidden = true;
  loader.startNearestSearchSession = (search) =>
    search === S.Airport && hidden
      ? Promise.resolve({
          searchNearest: () => Promise.resolve({ added: [], removed: [] }),
        })
      : start(search);
  await pollFor(g, NAV_ROUTE);
  assert.ok(
    setupLines(g).some((l) =>
      l.startsWith("COM frequencies of the departure not set: "),
    ),
  );
  assert.deepEqual(comEvents(g), [["K:COM2_RADIO_SET_HZ", 121500000]]);

  // Saved again with another level, the airport found now: only the
  // level is set again, guard stays.
  hidden = false;
  g.all.length = 0;
  await pollFor(
    g,
    Object.assign({}, NAV_ROUTE, {
      id: "n1",
      savedAt: NAV_ROUTE.savedAt + 60000,
      points: NAV_ROUTE.points.map((p) =>
        p.levelFt ? Object.assign({}, p, { levelFt: 5500 }) : p,
      ),
    }),
  );
  assert.deepEqual(g.all, [["K:AP_ALT_VAR_SET_ENGLISH", 5500]]);
  assert.equal(g.sim["COM ACTIVE FREQUENCY:2"], 121.5);
  assert.deepEqual(unknownKeys(g), []);
});

test("cockpit set-up: each COM radio's receive on where off, never off, the transmitter left alone", async () => {
  const receives = (g) =>
    g.all.filter(([event]) => /^K:COM\d_RECEIVE_SELECT$/.test(event));
  const audio = (g) => setupLines(g).filter((l) => / receive /.test(l));

  // Off before: both on, nothing else of the audio panel, e.g. its
  // transmitter or COM_RECEIVE_ALL_SET.
  const g = await withCockpit();
  await pollFor(g, NAV_ROUTE);
  assert.deepEqual(receives(g), [
    ["K:COM1_RECEIVE_SELECT", 1],
    ["K:COM2_RECEIVE_SELECT", 1],
  ]);
  assert.equal(g.sim["COM RECEIVE EX1:1"], 1);
  assert.equal(g.sim["COM RECEIVE EX1:2"], 1);
  assert.deepEqual(unknownKeys(g), []);
  assert.deepEqual(audio(g), ["COM1 receive on", "COM2 receive on"]);

  // On already, as the audio panel's buttons read: not sent, as an
  // aircraft may take it as a toggle, but taken. Each by COM RECEIVE
  // EX1, else, where it can't be read, by COM RECEIVE, also with the
  // mic on it, which COM RECEIVE reads on while it transmits.
  for (const [n, values] of [
    [1, { "COM RECEIVE EX1:1": 1 }],
    [2, { "COM RECEIVE EX1:2": 1 }],
    [1, { "COM RECEIVE EX1:1": null, "COM RECEIVE:1": 1 }],
    [2, { "COM RECEIVE EX1:2": undefined, "COM RECEIVE:2": 1 }],
    [2, { "COM RECEIVE EX1:2": NaN, "COM RECEIVE:2": 1 }],
    [1, { "COM RECEIVE EX1:1": 1, "COM TRANSMIT:1": 1 }],
    [2, { "COM RECEIVE EX1:2": 1, "COM TRANSMIT:2": 1 }],
    [1, { "COM RECEIVE EX1:1": NaN, "COM RECEIVE:1": 1, "COM TRANSMIT:1": 1 }],
    [2, { "COM RECEIVE EX1:2": NaN, "COM RECEIVE:2": 1, "COM TRANSMIT:2": 1 }],
  ]) {
    const on = await withCockpit(values);
    await pollFor(on, NAV_ROUTE);
    assert.deepEqual(unknownKeys(on), []);
    assert.deepEqual(
      receives(on),
      [["K:COM" + (3 - n) + "_RECEIVE_SELECT", 1]],
      JSON.stringify(values),
    );
    assert.deepEqual(audio(on), ["COM1 receive on", "COM2 receive on"]);
  }
  // COM RECEIVE on where COM RECEIVE EX1 reads off: off, as the button.
  const ex1 = await withCockpit({ "COM RECEIVE:2": 1 });
  await pollFor(ex1, NAV_ROUTE);
  assert.deepEqual(receives(ex1), receives(g));
  // EX1 not read, COM RECEIVE off, the mic on it: by COM RECEIVE alone,
  // sent, the transmitter left as it is.
  for (const n of [1, 2]) {
    const tx = await withCockpit({
      ["COM RECEIVE EX1:" + n]: NaN,
      ["COM RECEIVE:" + n]: 0,
      ["COM TRANSMIT:" + n]: 1,
    });
    await pollFor(tx, NAV_ROUTE);
    assert.deepEqual(receives(tx), receives(g), "COM" + n);
    assert.equal(tx.sim["COM TRANSMIT:" + n], 1);
    assert.deepEqual(audio(tx), ["COM1 receive on", "COM2 receive on"]);
  }

  // The mic on a radio whose button is off, as a GMA 340 after the
  // pilot deselected it, COM RECEIVE on while it transmits: off, as the
  // button, so sent and taken, the transmitter left as it is.
  for (const n of [1, 2]) {
    const mic = await withCockpit({
      ["COM TRANSMIT:" + n]: 1,
      ["COM RECEIVE:" + n]: 1,
      ["COM RECEIVE EX1:" + n]: 0,
      ["COM RECEIVE EX1:" + (3 - n)]: 1,
    });
    await pollFor(mic, NAV_ROUTE);
    assert.deepEqual(receives(mic), [["K:COM" + n + "_RECEIVE_SELECT", 1]]);
    assert.equal(mic.sim["COM RECEIVE EX1:" + n], 1);
    assert.equal(mic.sim["COM TRANSMIT:" + n], 1);
    assert.deepEqual(
      mic.all.filter(([event]) => /TRANSMIT|_TX|RECEIVE_ALL/.test(event)),
      [],
    );
    assert.deepEqual(unknownKeys(mic), []);
    assert.deepEqual(audio(mic), ["COM1 receive on", "COM2 receive on"]);
  }

  // One radio only: its receive alone.
  const one = await withCockpit({ "COM AVAILABLE:2": 0 });
  await pollFor(one, NAV_ROUTE);
  assert.deepEqual(receives(one), [["K:COM1_RECEIVE_SELECT", 1]]);

  // Not taken: said once, set again by the recheck while still off, and
  // never off.
  let recheck = () => {};
  const clock = {
    setTimeout: (fn, ms) => {
      if (ms === 2000) {
        return setImmediate(fn);
      }
      if (ms === 10000) {
        recheck = fn;
      }
      return null;
    },
    clearTimeout: () => {},
  };
  // Without NAV radios and an ADF, for the MFD's line in full.
  const cockpit = (ignores) =>
    withCockpit(
      { "NAV AVAILABLE:1": 0, "NAV AVAILABLE:2": 0, "ADF AVAILABLE:1": 0 },
      { clock, ignores },
    );
  const not = await cockpit(["K:COM2_RECEIVE_SELECT"]);
  await pollFor(not, NAV_ROUTE);
  const notTaken = "COM2 receive on not taken by this aircraft";
  assert.deepEqual(audio(not), ["COM1 receive on", notTaken]);
  assert.match(not.scope.screen.textContent, /; not taken: COM2 RX$/);
  recheck();
  await settle();
  recheck();
  await settle();
  assert.deepEqual(receives(not), [
    ["K:COM1_RECEIVE_SELECT", 1],
    ["K:COM2_RECEIVE_SELECT", 1],
    ["K:COM2_RECEIVE_SELECT", 1],
  ]);
  assert.deepEqual(audio(not), ["COM1 receive on", notTaken]);
  assert.match(not.scope.logged.error.join("\n"), /COM2 receive on not taken/);
  assert.deepEqual(unknownKeys(not), []);

  // On by the recheck, e.g. by the pilot: taken, not sent again.
  const late = await cockpit(["K:COM2_RECEIVE_SELECT"]);
  await pollFor(late, NAV_ROUTE);
  late.sim["COM RECEIVE EX1:2"] = 1;
  recheck();
  await settle();
  assert.equal(receives(late).length, 2);
  assert.ok(audio(late).includes("COM2 receive on"));

  // Turned off after it was set: set again, once, by the recheck; off
  // again, the line says the audio panel keeps its own.
  const back = await cockpit([]);
  await pollFor(back, NAV_ROUTE);
  back.sim["COM RECEIVE EX1:2"] = 0;
  recheck();
  await settle();
  assert.equal(back.sim["COM RECEIVE EX1:2"], 1);
  back.sim["COM RECEIVE EX1:2"] = 0;
  recheck();
  await settle();
  assert.deepEqual(receives(back), [
    ["K:COM1_RECEIVE_SELECT", 1],
    ["K:COM2_RECEIVE_SELECT", 1],
    ["K:COM2_RECEIVE_SELECT", 1],
  ]);
  assert.ok(
    setupLines(back).includes(
      "COM2 RX went back to off after it was set, also when set again: the aircraft's audio panel keeps its own",
    ),
  );

  // Its button turned off after it was set, the mic on it: off, as the
  // button, so set again by the recheck, the transmitter left as it is.
  const mic = await cockpit([]);
  await pollFor(mic, NAV_ROUTE);
  mic.sim["COM TRANSMIT:2"] = 1;
  mic.sim["COM RECEIVE:2"] = 1;
  mic.sim["COM RECEIVE EX1:2"] = 0;
  recheck();
  await settle();
  assert.equal(mic.sim["COM RECEIVE EX1:2"], 1);
  assert.equal(mic.sim["COM TRANSMIT:2"], 1);
  assert.deepEqual(receives(mic), [
    ["K:COM1_RECEIVE_SELECT", 1],
    ["K:COM2_RECEIVE_SELECT", 1],
    ["K:COM2_RECEIVE_SELECT", 1],
  ]);
  assert.ok(audio(mic).includes("COM2 receive on"));
});

test("cockpit set-up: each value is set whatever the aircraft held since the flight's first poll with power, the fuel and payload too", async () => {
  const g = await withCockpit();
  await pollFor(g, null);
  // As the aircraft boots, e.g. a GTN restoring its frequencies.
  Object.assign(g.sim, {
    "COM ACTIVE FREQUENCY:1": 118.1,
    "NAV OBS:2": 270,
    "ADF STANDBY FREQUENCY:1": 400,
    "FUEL TOTAL QUANTITY": 30,
  });
  await pollFor(g, NAV_ROUTE);
  const events = g.all.map(([event]) => event);
  for (const set of [
    "K:COM_RADIO_SET_HZ",
    "K:COM_STBY_RADIO_SET_HZ",
    "K:COM2_RADIO_SET_HZ",
    "K:VOR1_SET",
    "K:VOR2_SET",
    "K:NAV2_RADIO_SET_HZ",
    "K:ADF_STBY_SET",
  ]) {
    assert.ok(events.includes(set), set);
  }
  assert.equal(g.sim["FUEL TANK LEFT MAIN QUANTITY"], 10);
  assert.ok(!setupLines(g).some((l) => /yours kept/.test(l)));
  assert.equal(
    g.scope.screen.textContent,
    "SkyDemonConnect: Cockpit set: ALT 4500, HDG/CRS 093, COM DEL/ATIS, NAV INN/LEG, ADF DR, LOAD",
  );
});

test("cockpit set-up: the fuel and payload only with the engines off, the parking brake set, and where they go", async () => {
  const loaded = (g) => g.sim["FUEL TANK LEFT MAIN QUANTITY"] === 10;
  for (const [values, route, why] of [
    [{ "ENG COMBUSTION:1": 1 }, NAV_ROUTE, "the engines run"],
    [{ "BRAKE PARKING POSITION": 0 }, NAV_ROUTE, "the parking brake is off"],
    [{}, Object.assign({}, NAV_ROUTE, { loads: [] }), "none in the route"],
    [
      {
        "FUEL TANK LEFT MAIN CAPACITY": 0,
        "FUEL TANK RIGHT MAIN CAPACITY": 0,
        "PAYLOAD STATION COUNT": 0,
      },
      NAV_ROUTE,
      "no tanks or seats for SkyDemon's",
    ],
  ]) {
    const g = await withCockpit(values);
    await pollFor(g, route);
    assert.ok(!loaded(g), why);
    assert.ok(
      setupLines(g).includes("Fuel and payload not loaded: " + why),
      why,
    );
    assert.doesNotMatch(g.scope.screen.textContent, /LOAD/, why);
    // The rest is set all the same.
    assert.match(
      g.scope.screen.textContent,
      /^SkyDemonConnect: Cockpit set: ALT 4500/,
      why,
    );
  }
  // The second engine running counts too.
  const twin = await withCockpit({
    "NUMBER OF ENGINES": 2,
    "ENG COMBUSTION:2": 1,
  });
  await pollFor(twin, NAV_ROUTE);
  assert.ok(!loaded(twin));

  // The one of them that is planned alone, the other said, but for fuel of
  // an aircraft without tanks.
  const noTanks = {
    "FUEL TANK LEFT MAIN CAPACITY": 0,
    "FUEL TANK RIGHT MAIN CAPACITY": 0,
  };
  for (const [values, fuel, said] of [
    [{}, true, ["Payload not set: none in the route"]],
    [{}, false, ["Fuel not set: none in the route"]],
    [noTanks, false, []],
  ]) {
    const g = await withCockpit(values);
    const loads = NAV_ROUTE.loads.filter((l) => l.fuel === fuel);
    await pollFor(g, Object.assign({}, NAV_ROUTE, { loads }));
    assert.equal(loaded(g), fuel);
    assert.match(g.scope.screen.textContent, /, LOAD$/);
    assert.deepEqual(
      setupLines(g).filter((l) => /none in the route/.test(l)),
      said,
    );
  }

  // An aircraft that keeps its own fuel: said, as not taken.
  const own = await withCockpit();
  Object.defineProperty(own.sim, "FUEL TANK LEFT MAIN QUANTITY", {
    get: () => 0,
    set: () => {},
  });
  await pollFor(own, NAV_ROUTE);
  assert.match(own.scope.screen.textContent, /; not taken: LOAD$/);
  assert.match(
    setupLines(own).join("\n"),
    /Fuel and payload only partly loaded: the aircraft holds 37\.9 L/,
  );
  assert.match(own.scope.logged.error.join("\n"), /only partly loaded/);
});

test("cockpit set-up: full tanks that hold SkyDemon's fuel less its unusable are loaded, not taken in part", async () => {
  // A C182T: SkyDemon's 92 gal, 5 gal of it unusable, the sim's tanks
  // 87 gal, its usable.
  const GAL = 3.785411784;
  const route = Object.assign({}, NAV_ROUTE, {
    fuelShown: "USG",
    profile: { fuelCapacity: 92 * GAL, fuelUnusable: 5 * GAL },
    loads: [
      { name: "Fuel", fuel: true, amount: 92 * GAL },
      { name: "Pilot & passenger", fuel: false, amount: 160 },
    ],
  });
  const tanks = {
    "FUEL TANK LEFT MAIN CAPACITY": 43.5,
    "FUEL TANK RIGHT MAIN CAPACITY": 43.5,
  };
  const g = await withCockpit(tanks);
  await pollFor(g, route);
  assert.equal(g.sim["FUEL TANK LEFT MAIN QUANTITY"], 43.5);
  assert.match(g.scope.screen.textContent, /, LOAD$/);
  assert.ok(
    setupLines(g).includes(
      "Fuel and payload, SkyDemon's: fuel 87.0 gal, full: SkyDemon's 92.0 gal less its 5.0 gal unusable; payload on 2 stations",
    ),
    setupLines(g).join("\n"),
  );

  // More than the unusable over: in part, as before.
  const over = await withCockpit(tanks);
  await pollFor(
    over,
    Object.assign({}, route, {
      loads: [{ name: "Fuel", fuel: true, amount: 95 * GAL }],
    }),
  );
  assert.match(over.scope.screen.textContent, /; not taken: LOAD$/);
  assert.ok(
    setupLines(over).includes(
      "Fuel and payload only partly loaded: fuel 87.0 gal, all its tanks hold, not the 95.0 gal planned",
    ),
    setupLines(over).join("\n"),
  );

  // In kg of SkyDemon's diesel, the sim's fuel Jet A, lighter by the
  // gallon: as volumes, as the aircraft check compares them, still full.
  const kg = 0.84 * GAL;
  const diesel = await withCockpit(
    Object.assign({ "FUEL WEIGHT PER GALLON": 6.7 }, tanks),
  );
  await pollFor(
    diesel,
    Object.assign({}, route, {
      fuelUnit: "kg",
      fuelShown: "",
      profile: {
        fuelCapacity: 92 * kg,
        fuelUnusable: 5 * kg,
        fuelKgPerL: 0.84,
      },
      loads: [{ name: "Fuel", fuel: true, amount: 92 * kg }],
    }),
  );
  assert.equal(diesel.sim["FUEL TANK LEFT MAIN QUANTITY"], 43.5);
  assert.match(diesel.scope.screen.textContent, /, LOAD$/);
  assert.ok(
    setupLines(diesel).includes(
      "Fuel and payload, SkyDemon's: fuel 264.4 kg (87.0 gal), full: SkyDemon's 292.5 kg (92.0 gal) less its 15.9 kg (5.0 gal) unusable",
    ),
    setupLines(diesel).join("\n"),
  );

  // Of tanks that hold all SkyDemon's diesel, its unusable too: more of
  // the sim's lighter gallons than they hold, yet all of it as a volume,
  // so full.
  const whole = await withCockpit({
    "FUEL WEIGHT PER GALLON": 6.7,
    "FUEL TANK LEFT MAIN CAPACITY": 46,
    "FUEL TANK RIGHT MAIN CAPACITY": 46,
  });
  await pollFor(
    whole,
    Object.assign({}, route, {
      fuelUnit: "kg",
      fuelShown: "",
      profile: {
        fuelCapacity: 92 * kg,
        fuelUnusable: 5 * kg,
        fuelKgPerL: 0.84,
      },
      loads: [{ name: "Fuel", fuel: true, amount: 92 * kg }],
    }),
  );
  assert.equal(whole.sim["FUEL TANK LEFT MAIN QUANTITY"], 46);
  assert.match(whole.scope.screen.textContent, /, LOAD$/);
  assert.ok(
    setupLines(whole).includes(
      "Fuel and payload, SkyDemon's: fuel 279.6 kg (92.0 gal), full: SkyDemon's 292.5 kg is 92.0 gal by its 0.84 kg/L",
    ),
    setupLines(whole).join("\n"),
  );

  // In kg of SkyDemon's Jet, 0.80 kg/L, the sim's Jet A 6.7 lb/gal: of
  // tanks filled in part, the volume is a little more than the sim's
  // gallons, but nothing spilled, so not full.
  const jet = 0.8 * GAL;
  for (const usg of [60, 120, 200]) {
    const part = await withCockpit({
      "FUEL WEIGHT PER GALLON": 6.7,
      "FUEL TANK LEFT MAIN CAPACITY": 145.5,
      "FUEL TANK RIGHT MAIN CAPACITY": 145.5,
    });
    await pollFor(
      part,
      Object.assign({}, route, {
        fuelUnit: "kg",
        fuelShown: "",
        profile: {
          fuelCapacity: 291 * jet,
          fuelUnusable: 9 * jet,
          fuelKgPerL: 0.8,
        },
        loads: [{ name: "Fuel", fuel: true, amount: usg * jet }],
      }),
    );
    assert.match(part.scope.screen.textContent, /, LOAD$/);
    assert.ok(
      setupLines(part).includes(
        {
          60: "Fuel and payload, SkyDemon's: fuel 181.7 kg (59.8 gal)",
          120: "Fuel and payload, SkyDemon's: fuel 363.4 kg (119.6 gal)",
          200: "Fuel and payload, SkyDemon's: fuel 605.7 kg (199.3 gal)",
        }[usg],
      ),
      setupLines(part).join("\n"),
    );
  }
});

/**
 * withCockpit's G1000, values besides, its tanks holding gallons each,
 * FUEL TOTAL QUANTITY theirs together, as the sim's, and its binder's
 * event bus recording what is published on it, [topic, data, sync,
 * cached], in g.published.
 */
async function withTotalizer(gallons, values, opts) {
  const g = await withCockpit(
    Object.assign(
      {
        "FUEL TANK LEFT MAIN QUANTITY": gallons,
        "FUEL TANK RIGHT MAIN QUANTITY": gallons,
      },
      values,
    ),
    opts,
  );
  Object.defineProperty(g.sim, "FUEL TOTAL QUANTITY", {
    get: () =>
      g.sim["FUEL TANK LEFT MAIN QUANTITY"] +
      g.sim["FUEL TANK RIGHT MAIN QUANTITY"],
  });
  const published = [];
  g.p.binder.bus = {
    pub: (topic, data, sync, cached) =>
      published.push([topic, plain(data), sync, cached]),
  };
  return Object.assign(g, { published });
}

/** What sets the G1000's fuel computer to gallons remaining, published. */
function fuelSet(gallons) {
  return [
    "fuel_adjustment",
    { direction: "set", amount: gallons },
    true,
    false,
  ];
}

test("cockpit set-up: the fuel loaded and taken sets the G1000's fuel totalizer to all the tanks hold, once", async () => {
  // 30 gal before, 20 gal loaded: the G1000 would take 10 gal for used.
  // All of it, the unusable too, as its fuel computer starts at.
  const g = await withTotalizer(
    15,
    { "UNUSABLE FUEL TOTAL QUANTITY": 1 },
    { timers: [2000, 10000, 50000] },
  );
  await pollFor(g, NAV_ROUTE);
  assert.deepEqual(g.published, [fuelSet(20)]);
  assert.deepEqual(setupLines(g).slice(-4), [
    "Fuel and payload, SkyDemon's: fuel 75.7 L (20.0 gal); payload on 2 stations",
    "G1000 fuel totalizer set to 75.7 L (20.0 gal): the fuel on board",
    "QNH not set: no altimeter in the sim",
    "NAV2 standby not set: no third VOR on the route",
  ]);
  // Folded into LOAD on the MFD.
  assert.equal(
    g.scope.screen.textContent,
    "SkyDemonConnect: Cockpit set: ALT 4500, HDG/CRS 093, COM DEL/ATIS, NAV INN/LEG, ADF DR, LOAD",
  );
  assert.ok(
    g.scope.logged.log.includes(
      "[SkyDemonConnect] cockpit set-up: G1000 fuel totalizer set to 75.7 L (20.0 gal): the fuel on board",
    ),
  );
  assert.deepEqual(g.scope.logged.error, []);
  // Neither read again, the late one of the frequencies too, sets it.
  await g.p.setup.latest.later;
  await settle();
  assert.deepEqual(g.published, [fuelSet(20)]);
  // Nor a save again, which loads none.
  await pollFor(
    g,
    Object.assign({}, NAV_ROUTE, {
      id: "n1",
      savedAt: NAV_ROUTE.savedAt + 60000,
      loads: [{ name: "Fuel", fuel: true, amount: 30 * 3.785411784 }],
    }),
  );
  assert.equal(g.sim["FUEL TANK LEFT MAIN QUANTITY"], 10);
  assert.deepEqual(g.published, [fuelSet(20)]);

  // Loaded again in a new flight, from the 20 gal left: set again, in
  // the unit the route shows fuel in.
  g.p.newFlight();
  askNow(g.p);
  ownLoad(g.scope, g.p);
  await pollFor(
    g,
    Object.assign({}, NAV_ROUTE, {
      id: "n2",
      fuelShown: "USG",
      loads: [{ name: "Fuel", fuel: true, amount: 30 * 3.785411784 }],
    }),
  );
  assert.deepEqual(g.published, [fuelSet(20), fuelSet(30)]);
  assert.ok(
    setupLines(g).includes(
      "G1000 fuel totalizer set to 30.0 gal: the fuel on board",
    ),
    setupLines(g).join("\n"),
  );
});

test("cockpit set-up: the G1000's fuel totalizer is set also where the tanks held the fuel already, to what they hold as read back", async () => {
  // Held already, e.g. after the EFB app's Load, which the G1000 may
  // have counted as fuel used: set all the same.
  const held = await withTotalizer(10);
  await pollFor(held, NAV_ROUTE);
  assert.match(held.scope.screen.textContent, /, LOAD$/);
  assert.deepEqual(held.published, [fuelSet(20)]);
  assert.ok(
    setupLines(held).includes(
      "G1000 fuel totalizer set to 75.7 L (20.0 gal): the fuel on board",
    ),
  );

  // Tanks that take a little less than set, within the tolerance: what
  // they hold, not what was planned.
  const less = await withTotalizer(15);
  for (const tank of [
    "FUEL TANK LEFT MAIN QUANTITY",
    "FUEL TANK RIGHT MAIN QUANTITY",
  ]) {
    let v = 15;
    Object.defineProperty(less.sim, tank, {
      get: () => v,
      set: (x) => {
        v = x - 0.05;
      },
    });
  }
  await pollFor(less, NAV_ROUTE);
  assert.match(less.scope.screen.textContent, /, LOAD$/);
  assert.equal(less.published.length, 1);
  assert.ok(Math.abs(less.published[0][1].amount - 19.9) < 1e-9);
  assert.ok(
    setupLines(less).includes(
      "G1000 fuel totalizer set to 75.3 L (19.9 gal): the fuel on board",
    ),
    setupLines(less).join("\n"),
  );
});

test("cockpit set-up: SkyDemon's fuel over what the tanks hold sets the fuel totalizer to what they hold, LOAD not taken", async () => {
  const g = await withTotalizer(15);
  await pollFor(
    g,
    Object.assign({}, NAV_ROUTE, {
      fuelShown: "USG",
      loads: [{ name: "Fuel", fuel: true, amount: 45 * 3.785411784 }],
    }),
  );
  assert.match(g.scope.screen.textContent, /; not taken: LOAD$/);
  assert.ok(
    setupLines(g).includes(
      "Fuel and payload only partly loaded: fuel 40.0 gal, all its tanks hold, not the 45.0 gal planned",
    ),
    setupLines(g).join("\n"),
  );
  assert.deepEqual(g.published, [fuelSet(40)]);
  assert.ok(
    setupLines(g).includes(
      "G1000 fuel totalizer set to 40.0 gal: the fuel on board",
    ),
  );
});

test("cockpit set-up: one started over, or whose flight was left, before its read back sets no fuel totalizer", async () => {
  /** @type {() => void} */
  let readBack = () => {};
  const clock = {
    setTimeout: (fn, ms) => {
      if (ms === 2000) {
        readBack = fn;
      }
      return null;
    },
    clearTimeout: () => {},
  };
  for (const [why, end] of [
    ["started over", (g) => g.p.setup.startOver()],
    ["flight left", (g) => g.p.newFlight()],
  ]) {
    const g = await withTotalizer(15, {}, { clock });
    await pollFor(g, NAV_ROUTE);
    // Its load went in, the read back to come.
    assert.equal(g.sim["FUEL TANK LEFT MAIN QUANTITY"], 10, why);
    end(g);
    readBack();
    await settle();
    assert.deepEqual(g.published, [], why);
    assert.ok(
      !g.scope.logged.log.some((l) => l.includes("fuel totalizer")),
      why,
    );
  }
});

test("cockpit set-up: no fuel totalizer set where the fuel wasn't loaded or wasn't taken", async () => {
  const none = (g, why) => {
    assert.deepEqual(g.published, [], why);
    assert.ok(!setupLines(g).some((l) => l.includes("fuel totalizer")), why);
  };
  // Not loaded.
  for (const [values, route, why] of [
    [{ "BRAKE PARKING POSITION": 0 }, NAV_ROUTE, "the parking brake is off"],
    [{ "ENG COMBUSTION:1": 1 }, NAV_ROUTE, "the engines run"],
    [{}, Object.assign({}, NAV_ROUTE, { loads: [] }), "none in the route"],
    [
      {},
      Object.assign({}, NAV_ROUTE, {
        loads: [{ name: "Pilot & passenger", fuel: false, amount: 160 }],
      }),
      "payload only",
    ],
  ]) {
    const g = await withTotalizer(15, values);
    await pollFor(g, route);
    none(g, why);
  }

  // Not taken: the aircraft keeps its own fuel.
  const own = await withTotalizer(15);
  Object.defineProperty(own.sim, "FUEL TANK LEFT MAIN QUANTITY", {
    get: () => 15,
    set: () => {},
  });
  await pollFor(own, NAV_ROUTE);
  assert.match(own.scope.screen.textContent, /; not taken: LOAD$/);
  none(own, "not taken");

  // The payload not taken, the fuel taken: set all the same.
  const payload = await withTotalizer(15);
  Object.defineProperty(payload.sim, "PAYLOAD STATION WEIGHT:1", {
    get: () => 0,
    set: () => {},
  });
  await pollFor(payload, NAV_ROUTE);
  assert.match(payload.scope.screen.textContent, /; not taken: LOAD$/);
  assert.deepEqual(payload.published, [fuelSet(20)]);
});

test("cockpit set-up: no fuel totalizer without the binder's event bus; one that fails is said and logged", async () => {
  const bare = await withCockpit();
  assert.equal(bare.p.fuelTotalizer(), null);
  await pollFor(bare, NAV_ROUTE);
  assert.ok(!setupLines(bare).some((l) => l.includes("fuel totalizer")));

  const g = await withTotalizer(15);
  g.p.binder.bus = {
    pub: () => {
      throw new Error("no bus");
    },
  };
  await pollFor(g, NAV_ROUTE);
  const line = "G1000 fuel totalizer not set: no bus";
  assert.ok(setupLines(g).includes(line), setupLines(g).join("\n"));
  assert.deepEqual(g.scope.logged.error, [
    "[SkyDemonConnect] cockpit set-up: " + line,
  ]);
  // Not the aircraft's: the MFD's line is as without.
  assert.match(g.scope.screen.textContent, /, LOAD$/);
});

/**
 * Has g's plugin look at the fuel on board n times, as its timer does,
 * see lookFuel.
 */
async function looks(g, n) {
  for (let i = 0; i < n; i++) {
    g.p.lookFuel();
    await settle();
  }
}

/** Has g's tanks hold gallons each. */
function fuelTo(g, gallons) {
  g.sim["FUEL TANK LEFT MAIN QUANTITY"] = gallons;
  g.sim["FUEL TANK RIGHT MAIN QUANTITY"] = gallons;
}

// What the fuel watch logs as it sets the G1000's fuel totalizer.
const WATCH_LINE = (gal) =>
  "[SkyDemonConnect] G1000 fuel totalizer set to " +
  gal +
  " gal: the fuel on board changed on the ground";

test("fuel watch: a change of the fuel on the ground with the engine off sets the G1000's fuel totalizer once it settled, logged once", async () => {
  const g = await withTotalizer(15);
  // Its first look takes the 30 gal, as the G1000's fuel computer starts.
  await looks(g, 2);
  assert.deepEqual(g.published, []);
  // The EFB app's Load, or the sim's fuel menu: first seen, then the
  // same at the next look.
  fuelTo(g, 12);
  await looks(g, 1);
  assert.deepEqual(g.published, []);
  fuelTo(g, 10);
  await looks(g, 1);
  assert.deepEqual(g.published, []);
  await looks(g, 1);
  assert.deepEqual(g.published, [fuelSet(20)]);
  assert.deepEqual(
    g.scope.logged.log.filter((l) => l.includes("fuel totalizer")),
    [WATCH_LINE("20.0")],
  );
  // Set once: the looks after set none.
  await looks(g, 3);
  assert.deepEqual(g.published, [fuelSet(20)]);
  // A rise too, which the G1000 wouldn't count.
  fuelTo(g, 18);
  await looks(g, 3);
  assert.deepEqual(g.published, [fuelSet(20), fuelSet(36)]);
  assert.equal(
    g.scope.logged.log.filter((l) => l.includes("fuel totalizer")).length,
    2,
  );
  assert.deepEqual(g.scope.logged.error, []);
});

test("fuel watch: after the airport alone set up, which has no fuel unit, its line is in gallons, as before a set-up", async () => {
  const g = await withTotalizer(15);
  await pollFor(g, null);
  assert.equal(g.p.setup.latest.route.id, "airport:EDAA");
  await looks(g, 2);
  assert.deepEqual(g.published, []);
  fuelTo(g, 20);
  await looks(g, 2);
  assert.deepEqual(g.published, [fuelSet(40)]);
  const line =
    "G1000 fuel totalizer set to 40.0 gal: the fuel on board changed on the ground";
  assert.ok(g.scope.logged.log.includes("[SkyDemonConnect] " + line));
  assert.ok(setupLines(g).includes(line), setupLines(g).join("\n"));
});

test("fuel watch: its set after a set-up's, in the route's fuel unit, takes the place of the set-up's line of the totalizer, and goes with the next request for the log, kept while unanswered", async () => {
  const g = await withTotalizer(15, {}, { timers: [2000, 10000, 50000] });
  await pollFor(g, NAV_ROUTE);
  assert.deepEqual(g.published, [fuelSet(20)]);
  // The EFB app's Load, say.
  fuelTo(g, 12);
  await looks(g, 2);
  assert.deepEqual(g.published, [fuelSet(20), fuelSet(24)]);
  const line =
    "G1000 fuel totalizer set to 90.8 L (24.0 gal): the fuel on board changed on the ground";
  const lines = setupLines(g);
  assert.ok(lines.includes(line), lines.join("\n"));
  assert.equal(lines.filter((l) => l.includes("fuel totalizer")).length, 1);
  assert.ok(g.scope.logged.log.includes("[SkyDemonConnect] " + line));
  // Once in a request that SkyDemonConnect answered, after one it
  // didn't.
  /** @type {string[]} */
  const urls = [];
  g.net.fetch = (url) => {
    urls.push(url);
    return Promise.reject(new Error("down"));
  };
  await g.p.pollOnce();
  g.net.fetch = (url) => {
    urls.push(url);
    return Promise.resolve(answer(NAV_ROUTE));
  };
  for (let i = 0; i < 2; i++) {
    await g.p.pollOnce();
    await settle();
  }
  const notes = urls.map((u) =>
    (new URL(u).searchParams.get("notes") || "")
      .split("\n")
      .filter((n) => n.includes("fuel totalizer")),
  );
  assert.deepEqual(notes, [[line], [line], []]);
  // A read again of the set-up keeps it.
  g.p.setupDone = g.p.doneText(g.p.setup.latest);
  assert.ok(setupLines(g).includes(line));
});

test("fuel watch: its set outlives a set again and a read again of the set-up that don't set the totalizer", async () => {
  let recheck = () => {};
  const clock = {
    setTimeout: (fn, ms) => {
      if (ms === 2000 || ms === 50000) {
        return setImmediate(fn);
      }
      if (ms === 10000) {
        recheck = fn;
      }
      return null;
    },
    clearTimeout: () => {},
  };
  const g = await withTotalizer(15, {}, { clock });
  await pollFor(g, NAV_ROUTE);
  fuelTo(g, 12);
  await looks(g, 2);
  assert.deepEqual(g.published, [fuelSet(20), fuelSet(24)]);
  const line =
    "G1000 fuel totalizer set to 90.8 L (24.0 gal): the fuel on board changed on the ground";
  const totalizer = () =>
    setupLines(g).filter((l) => l.includes("fuel totalizer"));
  assert.deepEqual(totalizer(), [line]);

  // Reads again that find COM2's receive turned off since, twice: set
  // again, then its line says the audio panel keeps its own.
  for (let i = 0; i < 2; i++) {
    g.sim["COM RECEIVE EX1:2"] = 0;
    recheck();
    await settle();
  }
  assert.ok(
    setupLines(g).some((l) => l.startsWith("COM2 RX went back to off")),
    setupLines(g).join("\n"),
  );
  assert.deepEqual(totalizer(), [line], setupLines(g).join("\n"));

  // Saved again with another level: only that is set again, the fuel
  // watch's line after it.
  await pollFor(
    g,
    Object.assign({}, NAV_ROUTE, {
      id: "n1",
      savedAt: NAV_ROUTE.savedAt + 60000,
      points: NAV_ROUTE.points.map((pt) =>
        pt.levelFt ? Object.assign({}, pt, { levelFt: 5500 }) : pt,
      ),
    }),
  );
  assert.match(g.p.setupDone, /^Cockpit set again: ALT 5500\n/);
  assert.deepEqual(g.published, [fuelSet(20), fuelSet(24)]);
  assert.deepEqual(totalizer(), [line], setupLines(g).join("\n"));
});

test("fuel watch: its set in a route's kg or lb, by the aircraft's fuel weight", async () => {
  for (const [shown, text] of [
    ["", "65.3 kg (24.0 gal)"],
    ["lb", "144.0 lb (24.0 gal)"],
  ]) {
    const g = await withTotalizer(
      15,
      { "FUEL WEIGHT PER GALLON": 6 },
      { timers: [2000, 10000, 50000] },
    );
    await pollFor(
      g,
      Object.assign({}, NAV_ROUTE, {
        fuelUnit: "kg",
        fuelShown: shown,
        loads: [{ name: "Fuel", fuel: true, amount: (20 * 6) / 2.20462262 }],
      }),
    );
    assert.deepEqual(g.published, [fuelSet(20)], shown);
    fuelTo(g, 12);
    await looks(g, 2);
    assert.deepEqual(g.published, [fuelSet(20), fuelSet(24)], shown);
    const line =
      "G1000 fuel totalizer set to " +
      text +
      ": the fuel on board changed on the ground";
    assert.ok(setupLines(g).includes(line), setupLines(g).join("\n"));
  }
});

test("fuel watch: its set before a set-up that sets the totalizer itself gives way to the set-up's line, and is of its flight only", async () => {
  const g = await withTotalizer(15, {}, { timers: [2000, 10000, 50000] });
  // The fuel truck, before the route came.
  await looks(g, 2);
  fuelTo(g, 12);
  await looks(g, 2);
  assert.deepEqual(g.published, [fuelSet(24)]);
  const watch = (lines) =>
    lines.filter((l) => l.includes("changed on the ground"));
  await pollFor(g, NAV_ROUTE);
  assert.deepEqual(g.published, [fuelSet(24), fuelSet(20)]);
  const set =
    "G1000 fuel totalizer set to 75.7 L (20.0 gal): the fuel on board";
  assert.ok(setupLines(g).includes(set), setupLines(g).join("\n"));
  assert.deepEqual(watch(setupLines(g)), []);
  // Also at a read again.
  g.p.setupDone = g.p.doneText(g.p.setup.latest);
  assert.ok(setupLines(g).includes(set), setupLines(g).join("\n"));

  // A set in the flight before isn't the next one's, whose set-up loads
  // no fuel.
  const next = await withTotalizer(15, {}, { timers: [2000, 10000, 50000] });
  await looks(next, 2);
  fuelTo(next, 12);
  await looks(next, 2);
  assert.deepEqual(next.published, [fuelSet(24)]);
  next.p.newFlight();
  askNow(next.p);
  ownLoad(next.scope, next.p);
  const noFuel = Object.assign({}, NAV_ROUTE, {
    loads: NAV_ROUTE.loads.filter((l) => !l.fuel),
  });
  await pollFor(next, noFuel);
  assert.ok(next.p.setupDone !== "", "set up");
  assert.deepEqual(
    setupLines(next).filter((l) => l.includes("fuel totalizer")),
    [],
  );
});

test("readBacks: sets that end within AP_READ_JOIN_MS of a wait's start share it, one later waits its own", async () => {
  const clock = { now: 1000 };
  /** @type {(() => void)[]} */
  const waits = [];
  const { readBacks, AP_READ_JOIN_MS, AP_VERIFY_MS } = plugin(
    {},
    {},
    undefined,
    clock,
    {
      setTimeout: (fn, ms) => {
        if (ms === AP_VERIFY_MS) {
          waits.push(fn);
        }
        return 0;
      },
    },
  );
  const after = readBacks();
  /** @type {string[]} */
  const read = [];
  /** Has a set end at ms, read back by after, noted as name once read. */
  const endsAt = async (ms, name) => {
    clock.now = 1000 + ms;
    after(Promise.resolve()).then(() => read.push(name));
    await settle();
  };
  await endsAt(0, "a");
  // At the wait's start plus AP_READ_JOIN_MS, still the same one.
  await endsAt(AP_READ_JOIN_MS, "b");
  assert.equal(waits.length, 1);
  // Just after, a wait of its own.
  await endsAt(AP_READ_JOIN_MS + 1, "c");
  assert.equal(waits.length, 2);
  waits[0]();
  await settle();
  assert.deepEqual(read, ["a", "b"]);
  waits[1]();
  await settle();
  assert.deepEqual(read, ["a", "b", "c"]);
});

test("withFuelLine: the fuel watch's line in place of the totalizer's, else after the lines, where it fits", () => {
  const { withFuelLine } = plugin();
  const watch =
    "G1000 fuel totalizer set to 24.0 gal: the fuel on board changed on the ground";
  assert.equal(
    withFuelLine(
      "Cockpit set: LOAD\nFuel and payload\nG1000 fuel totalizer set to 20.0 gal: the fuel on board\nQNH 1013",
      watch,
      "G1000",
    ),
    "Cockpit set: LOAD\nFuel and payload\n" + watch + "\nQNH 1013",
  );
  assert.equal(
    withFuelLine("Cockpit set: QNH 1013\nQNH 1013", watch, "G1000"),
    "Cockpit set: QNH 1013\nQNH 1013\n" + watch,
  );
  // Nothing set up, or nothing set, or no room: as it is.
  assert.equal(withFuelLine("", watch, "G1000"), "");
  assert.equal(
    withFuelLine("Cockpit set: QNH", "", "G1000"),
    "Cockpit set: QNH",
  );
  const full = "Cockpit set: QNH\n" + "x".repeat(1490);
  assert.equal(withFuelLine(full, watch, "G1000"), full);
});

test("setupNote: logged, and kept for the next request, the newest that fit, one put back before those since", () => {
  const {
    setupNote,
    takeNotes,
    keepNotes,
    notesQuery,
    SETUP_NOTES_MAX,
    logged,
  } = plugin();
  assert.equal(notesQuery(takeNotes()), "");
  setupNote("ALT 700 stepped by K:AP_ALT_VAR_SET_ENGLISH: 11 x, ALT now 4500");
  setupNote("KAS 297B: knob not turned", true);
  assert.deepEqual(logged.log, [
    "[SkyDemonConnect] cockpit set-up: ALT 700 stepped by K:AP_ALT_VAR_SET_ENGLISH: 11 x, ALT now 4500",
  ]);
  assert.deepEqual(logged.error, [
    "[SkyDemonConnect] cockpit set-up: KAS 297B: knob not turned",
  ]);
  const sent = takeNotes();
  assert.equal(
    notesQuery(sent),
    "&notes=ALT%20700%20stepped%20by%20K%3AAP_ALT_VAR_SET_ENGLISH%3A%2011%20x%2C%20ALT%20now%204500%0AKAS%20297B%3A%20knob%20not%20turned",
  );
  assert.deepEqual(plain(takeNotes()), []);
  // Not answered: before one logged since.
  setupNote("later");
  keepNotes(sent, true);
  assert.deepEqual(plain(takeNotes()), plain(sent.concat(["later"])));
  // The oldest go first past SETUP_NOTES_MAX, one too long cut short.
  for (let i = 0; i < 30; i++) {
    setupNote(String(i).padEnd(99, "x"));
  }
  const kept = takeNotes();
  assert.ok(kept.join("\n").length <= SETUP_NOTES_MAX);
  assert.equal(kept[kept.length - 1], "29".padEnd(99, "x"));
  assert.equal(kept.length, 10);
  setupNote("y".repeat(SETUP_NOTES_MAX + 5));
  assert.deepEqual(plain(takeNotes()), ["y".repeat(SETUP_NOTES_MAX)]);
});

test("fuel watch: none with an engine running or in the air, nor after it, where the totalizer counts the burn", async () => {
  for (const [name, value, why] of [
    ["ENG COMBUSTION:1", 1, "an engine running"],
    ["SIM ON GROUND", 0, "in the air"],
  ]) {
    const g = await withTotalizer(15);
    await looks(g, 1);
    const was = g.sim[name];
    g.sim[name] = value;
    fuelTo(g, 12);
    await looks(g, 3);
    assert.deepEqual(g.published, [], why);
    // Back on the ground, the engine off: what it burnt stays counted.
    g.sim[name] = was;
    await looks(g, 3);
    assert.deepEqual(g.published, [], why);
    assert.ok(
      !g.scope.logged.log.some((l) => l.includes("fuel totalizer")),
      why,
    );
  }
});

test("fuel watch: none for a little jitter, nor a burn as slow as an APU's with the engines off", async () => {
  const g = await withTotalizer(15);
  await looks(g, 1);
  fuelTo(g, 15.05);
  await looks(g, 3);
  fuelTo(g, 14.95);
  await looks(g, 3);
  assert.deepEqual(g.published, []);
  // 0.1 gal gone every 3 s of sim time, 2 gal a minute: burnt.
  let t = 100;
  g.sim["E:SIMULATION TIME"] = t;
  await looks(g, 1);
  for (let i = 1; i <= 10; i++) {
    fuelTo(g, 15 - i * 0.05);
    t += 3;
    g.sim["E:SIMULATION TIME"] = t;
    await looks(g, 1);
  }
  assert.deepEqual(g.published, []);
  // Taken out faster: set, once it settled but for the APU's burn.
  fuelTo(g, 10);
  t += 3;
  g.sim["E:SIMULATION TIME"] = t;
  await looks(g, 1);
  fuelTo(g, 9.95);
  t += 3;
  g.sim["E:SIMULATION TIME"] = t;
  await looks(g, 1);
  assert.deepEqual(g.published, [fuelSet(19.9)]);
});

test("fuel watch: none while a set-up runs, nor again right after it set the totalizer", async () => {
  /** @type {() => void} */
  let readBack = () => {};
  const clock = {
    setTimeout: (fn, ms) => {
      if (ms === 2000) {
        readBack = fn;
      }
      return null;
    },
    clearTimeout: () => {},
  };
  const g = await withTotalizer(15, {}, { clock });
  await looks(g, 1);
  await pollFor(g, NAV_ROUTE);
  // Its load went in, the read back to come: the watch leaves it to
  // the set-up.
  assert.equal(g.sim["FUEL TANK LEFT MAIN QUANTITY"], 10);
  await looks(g, 3);
  assert.deepEqual(g.published, []);
  readBack();
  await settle();
  assert.deepEqual(g.published, [fuelSet(20)]);
  assert.equal(g.p.setupRuns, 0);
  await looks(g, 3);
  assert.deepEqual(g.published, [fuelSet(20)]);
  assert.ok(
    !g.scope.logged.log.some((l) => l.includes("changed on the ground")),
  );

  // A change seen before a set-up ran settles anew after it: set at
  // the second look after, if it set none.
  fuelTo(g, 12);
  await looks(g, 1);
  g.p.setupRuns++;
  await looks(g, 2);
  g.p.setupRuns--;
  await looks(g, 1);
  assert.deepEqual(g.published, [fuelSet(20)]);
  await looks(g, 1);
  assert.deepEqual(g.published, [fuelSet(20), fuelSet(24)]);
});

test("fuel watch: a set-up in a turnaround sets the totalizer once, the watch none, as the burn in flight is no change of the pilot's", async () => {
  const g = await withTotalizer(15, {}, { timers: [2000, 10000, 50000] });
  await looks(g, 1);
  await pollFor(g, NAV_ROUTE);
  assert.deepEqual(g.published, [fuelSet(20)]);
  await flyToEnd(g, NAV_ROUTE);
  // 6 gal burnt, the engine still running: the totalizer counts it.
  fuelTo(g, 7);
  await looks(g, 2);
  // The next route, 30 gal planned, waits for the turnaround.
  const next = Object.assign({}, NAV_ROUTE, {
    id: "n2",
    loads: [
      { name: "Fuel", fuel: true, amount: 30 * 3.785411784 },
      { name: "Pilot & passenger", fuel: false, amount: 160 },
    ],
    points: [
      NAV_ROUTE.points[4],
      { lat: 50, lon: 8.5, type: "ReportingPoint", levelFt: 5500 },
      { lat: 50, lon: 9, aerodrome: true, type: "Aerodrome" },
    ],
  });
  g.sim["GROUND VELOCITY"] = 10;
  await pollFor(g, next);
  await standOnBlocks(g, next);
  g.sim["ENG COMBUSTION:1"] = 0;
  await looks(g, 2);
  assert.deepEqual(g.published, [fuelSet(20)]);
  g.later(3);
  await pollFor(g, next);
  assert.equal(g.sim["FUEL TANK LEFT MAIN QUANTITY"], 15);
  assert.deepEqual(g.published, [fuelSet(20), fuelSet(30)]);
  assert.ok(
    setupLines(g).includes(
      "G1000 fuel totalizer set to 113.6 L (30.0 gal): the fuel on board",
    ),
  );
  await looks(g, 3);
  await g.p.setup.latest.later;
  await settle();
  await looks(g, 2);
  assert.deepEqual(g.published, [fuelSet(20), fuelSet(30)]);
  assert.ok(
    !g.scope.logged.log.some((l) => l.includes("changed on the ground")),
  );
});

test("cockpit set-up in a turnaround: the pilot's change of the leg before, e.g. of the payload before its takeoff, doesn't hold the next leg's load back; one after the landing does", async () => {
  // The next route, from EDBB, with its own fuel and payload.
  const next = (id) =>
    Object.assign({}, NAV_ROUTE, {
      id,
      loads: [
        { name: "Fuel", fuel: true, amount: 30 * 3.785411784 },
        { name: "Pilot & passenger", fuel: false, amount: 160 },
      ],
      points: [
        NAV_ROUTE.points[4],
        { lat: 50, lon: 8.5, type: "ReportingPoint", levelFt: 5500 },
        { lat: 50, lon: 9, aerodrome: true, type: "Aerodrome" },
      ],
    });
  const loaded = (g) =>
    setupLines(g).some((l) => l.startsWith("Fuel and payload, SkyDemon's"));
  const g = await withTotalizer(15, {}, { timers: [2000, 10000, 50000] });
  await pollFor(g, NAV_ROUTE);
  assert.ok(loaded(g));
  // A bag more before the takeoff: the pilot's, until the landing.
  g.sim["PAYLOAD STATION WEIGHT:4"] =
    (g.sim["PAYLOAD STATION WEIGHT:4"] || 0) + 40;
  await pollFor(g, NAV_ROUTE);
  assert.notEqual(g.p.setup.loads.own, null);
  await flyToEnd(g, NAV_ROUTE);
  assert.equal(g.p.setup.loads.own, null);
  g.sim["GROUND VELOCITY"] = 10;
  await pollFor(g, next("n2"));
  await standOnBlocks(g, next("n2"));
  await engineOff(g, next("n2"));
  assert.deepEqual(g.keys.slice(g.before), [5500]);
  assert.ok(loaded(g));
  assert.equal(g.sim["FUEL TANK LEFT MAIN QUANTITY"], 15);

  // Refuelled after the landing, at the stand with the engine running,
  // from 20 to 44 gal: it stays, not drained to the next route's 30.
  const h = await withTotalizer(15, {}, { timers: [2000, 10000, 50000] });
  await pollFor(h, NAV_ROUTE);
  await flyToEnd(h, NAV_ROUTE);
  await standOnBlocks(h, NAV_ROUTE);
  fuelTo(h, 22);
  h.later(3);
  await pollFor(h, NAV_ROUTE);
  assert.notEqual(h.p.setup.loads.own, null);
  h.later(3);
  await pollFor(h, next("n3"));
  await engineOff(h, next("n3"));
  assert.deepEqual(h.keys.slice(h.before), [5500]);
  assert.ok(!loaded(h));
  assert.equal(h.sim["FUEL TANK LEFT MAIN QUANTITY"], 22);
  assert.ok(
    setupLines(h).some((l) =>
      l.startsWith("Fuel and payload not loaded: you changed them since"),
    ),
  );
  // And so does a change after the turnaround, of a route after it.
  const k = await withTotalizer(15, {}, { timers: [2000, 10000, 50000] });
  await pollFor(k, NAV_ROUTE);
  await flyToEnd(k, NAV_ROUTE);
  await standOnBlocks(k, NAV_ROUTE);
  await engineOff(k, NAV_ROUTE);
  k.sim["PAYLOAD STATION WEIGHT:4"] =
    (k.sim["PAYLOAD STATION WEIGHT:4"] || 0) + 40;
  k.later(3);
  await pollFor(k, next("n4"));
  assert.deepEqual(k.keys.slice(k.before), [5500]);
  assert.ok(!loaded(k));
});

test("fuel watch: a slow refuel sets once, as it stops", async () => {
  const g = await withTotalizer(10);
  await looks(g, 1);
  // 0.1 gal a look, less than the tolerance, for 3 gal.
  for (let i = 1; i <= 30; i++) {
    fuelTo(g, 10 + i * 0.05);
    await looks(g, 1);
  }
  assert.deepEqual(g.published, []);
  await looks(g, 1);
  assert.deepEqual(g.published, [fuelSet(23)]);
  await looks(g, 3);
  assert.equal(g.published.length, 1);
});

test("fuel watch: none without the binder's event bus", async () => {
  const g = await withCockpit({
    "FUEL TANK LEFT MAIN QUANTITY": 15,
    "FUEL TANK RIGHT MAIN QUANTITY": 15,
    "FUEL TOTAL QUANTITY": 30,
  });
  await looks(g, 1);
  g.sim["FUEL TOTAL QUANTITY"] = 20;
  await looks(g, 3);
  // Nor with one that can't publish.
  g.p.binder.bus = {};
  await looks(g, 1);
  g.sim["FUEL TOTAL QUANTITY"] = 10;
  await looks(g, 3);
  assert.ok(!g.scope.logged.log.some((l) => l.includes("fuel totalizer")));
  assert.deepEqual(g.scope.logged.error, []);
});

test("fuel watch: a totalizer that fails to set is logged once, not set again at the looks after", async () => {
  const g = await withTotalizer(15);
  const tried = [];
  g.p.binder.bus = {
    pub: (topic) => {
      tried.push(topic);
      throw new Error("no bus");
    },
  };
  await looks(g, 1);
  fuelTo(g, 10);
  await looks(g, 5);
  assert.deepEqual(tried, ["fuel_adjustment"]);
  assert.deepEqual(g.scope.logged.error, [
    "[SkyDemonConnect] G1000 fuel totalizer not set: no bus",
  ]);
  assert.ok(!g.scope.logged.log.some((l) => l.includes("fuel totalizer")));
});

test("fuel watch: a timer of its own looks every 3 s, one for each display, in a flight only, also after a look that fails", async () => {
  const timers = [];
  const clock = {
    setTimeout: (fn, ms) => {
      if (ms === 3000) {
        timers.push(fn);
      }
      return null;
    },
    clearTimeout: () => {},
  };
  let state = 3;
  const sdk = {
    GameState: { ingame: 3, mainmenu: 1 },
    GameStateProvider: {
      get: () => ({
        get: () => state,
        sub: () => ({ destroy: () => {} }),
      }),
    },
  };
  const g = await withTotalizer(15, {}, { clock, sdk });
  const fire = async () => {
    assert.equal(timers.length, 1);
    /** @type {() => void} */ (timers.shift())();
    await settle();
  };
  await fire();
  fuelTo(g, 10);
  // Not between flights.
  state = 1;
  await fire();
  await fire();
  assert.deepEqual(g.published, []);
  state = 3;
  await fire();
  await fire();
  assert.deepEqual(g.published, [fuelSet(20)]);
  // A look that fails is logged once for each error in a row, the next
  // comes all the same.
  let why = "no fuel";
  g.p.fuel.look = () => {
    throw new Error(why);
  };
  await fire();
  await fire();
  why = "no bus";
  await fire();
  assert.deepEqual(g.scope.logged.error, [
    "[SkyDemonConnect] fuel on board not followed: no fuel",
    "[SkyDemonConnect] fuel on board not followed: no bus",
  ]);
  // Also once the game state can't be read.
  g.p.fuel.look = () => {};
  const get = sdk.GameStateProvider.get;
  sdk.GameStateProvider.get = () => {
    throw new Error("no state");
  };
  await fire();
  assert.equal(
    g.scope.logged.error[2],
    "[SkyDemonConnect] fuel on board not followed: no state",
  );
  sdk.GameStateProvider.get = get;
  // Again after a look that didn't fail.
  await fire();
  why = "no state";
  g.p.fuel.look = () => {
    throw new Error(why);
  };
  await fire();
  assert.equal(g.scope.logged.error.length, 4);
  // A look that throws past it still has the timer go on.
  g.p.lookFuel = () => {
    throw new Error("broken");
  };
  assert.equal(timers.length, 1);
  assert.throws(() => /** @type {() => void} */ (timers.shift())(), /broken/);
  assert.equal(timers.length, 1);
});

test("cockpit set-up: what the aircraft doesn't take is said as a warning, what changed meanwhile only in its line", async () => {
  let readBack = () => {};
  const clock = {
    setTimeout: (fn, ms) => {
      if (ms === 2000) {
        readBack = fn;
      }
      return null;
    },
    clearTimeout: () => {},
  };
  const g = await withCockpit(
    { "NAV AVAILABLE:2": 0 },
    { ignores: ["K:COM_RADIO_SET_HZ", "K:ADF_STBY_SET"], clock },
  );
  await pollFor(g, NAV_ROUTE);
  // Tuned meanwhile, by the aircraft or the pilot: neither taken nor
  // not, its line says so.
  g.sim["COM ACTIVE FREQUENCY:2"] = 118.5;
  readBack();
  await settle();
  assert.equal(
    g.scope.screen.textContent,
    "SkyDemonConnect: Cockpit set: ALT 4500, HDG/CRS 093, NAV INN, LOAD; not taken: COM1, ADF",
  );
  assert.ok(
    setupLines(g).includes("COM1 Delivery 121.855 not taken by this aircraft"),
  );
  const meanwhile = "COM2 ATIS 123.130: changed to 118.500 meanwhile";
  assert.ok(setupLines(g).includes(meanwhile));
  assert.ok(
    g.scope.logged.log.includes(
      "[SkyDemonConnect] cockpit set-up: " + meanwhile,
    ),
  );
  assert.match(
    g.scope.logged.error.join("\n"),
    /ADF standby 340\.5 DR not taken/,
  );
  // Without NAV2, its course and standby aren't set.
  assert.ok(setupLines(g).includes("NAV2 not set: no NAV2"));
  assert.ok(!g.all.some(([event]) => event === "K:VOR2_SET"));
});

test("cockpit set-up: a value the aircraft puts back twice after its read back is said once more, on the MFD too", async () => {
  let recheck = () => {};
  const clock = {
    setTimeout: (fn, ms) => {
      if (ms === 2000) {
        return setImmediate(fn);
      }
      if (ms === 10000) {
        recheck = fn;
      }
      return null;
    },
    clearTimeout: () => {},
  };
  // Without NAV radios and an ADF, for the MFD's line in full.
  const g = await withCockpit(
    {
      "COM ACTIVE FREQUENCY:2": 124.85,
      "NAV AVAILABLE:1": 0,
      "NAV AVAILABLE:2": 0,
      "ADF AVAILABLE:1": 0,
    },
    { clock },
  );
  await pollFor(g, NAV_ROUTE);
  assert.equal(
    g.scope.screen.textContent,
    "SkyDemonConnect: Cockpit set: ALT 4500, HDG 093, COM DEL/ATIS, FUEL/PAYLOAD",
  );
  g.sim["COM ACTIVE FREQUENCY:2"] = 124.85;
  recheck();
  await settle();
  // Set again, and put back again: given up.
  assert.equal(g.sim["COM ACTIVE FREQUENCY:2"], 123.13);
  g.sim["COM ACTIVE FREQUENCY:2"] = 124.85;
  recheck();
  await settle();
  const back =
    "COM2 went back to 124.850 after it was set, also when set again: the aircraft's radio keeps its own";
  assert.match(g.scope.screen.textContent, /; not taken: COM2$/);
  assert.match(g.p.setupDone, /; not taken: COM2\n/);
  assert.ok(setupLines(g).includes(back));
  assert.ok(!setupLines(g).some((l) => l.startsWith("COM2 ATIS")));
  assert.ok(
    g.scope.logged.error.includes("[SkyDemonConnect] cockpit set-up: " + back),
  );

  // Not taken with the fuel and payload: in the steps' order, as at the
  // read back, the fuel and payload's last.
  const own = await withCockpit(
    {
      "COM ACTIVE FREQUENCY:2": 124.85,
      "NAV AVAILABLE:1": 0,
      "NAV AVAILABLE:2": 0,
      "ADF AVAILABLE:1": 0,
    },
    { clock },
  );
  Object.defineProperty(own.sim, "FUEL TANK LEFT MAIN QUANTITY", {
    get: () => 0,
    set: () => {},
  });
  await pollFor(own, NAV_ROUTE);
  assert.match(own.scope.screen.textContent, /; not taken: LOAD$/);
  for (let i = 0; i < 2; i++) {
    own.sim["COM ACTIVE FREQUENCY:2"] = 124.85;
    recheck();
    await settle();
  }
  assert.match(own.scope.screen.textContent, /; not taken: COM2, LOAD$/);
});

test("cockpit set-up: a radio that took nothing at first, as it booted, takes the recheck's set again, on the MFD too", async () => {
  let recheck = () => {};
  const clock = {
    setTimeout: (fn, ms) => {
      if (ms === 2000) {
        return setImmediate(fn);
      }
      if (ms === 10000) {
        recheck = fn;
      }
      return null;
    },
    clearTimeout: () => {},
  };
  // Without NAV radios and an ADF, for the MFD's line in full.
  const g = await withCockpit(
    {
      "COM ACTIVE FREQUENCY:1": 124.85,
      "COM ACTIVE FREQUENCY:2": 118,
      "NAV AVAILABLE:1": 0,
      "NAV AVAILABLE:2": 0,
      "ADF AVAILABLE:1": 0,
    },
    { clock },
  );
  // COM2 ignores its first set, COM1 puts back one it stored over its.
  firstSet(g.sim, "K:COM2_RADIO_SET_HZ", () => {});
  firstSet(g.sim, "K:COM_RADIO_SET_HZ", () => {
    g.sim["COM ACTIVE FREQUENCY:1"] = 121.725;
  });
  await pollFor(g, NAV_ROUTE);
  assert.equal(
    g.scope.screen.textContent,
    "SkyDemonConnect: Cockpit set: ALT 4500, HDG 093, FUEL/PAYLOAD; not taken: COM2",
  );
  assert.ok(
    setupLines(g).includes(
      "COM1 Delivery 121.855: changed to 121.725 meanwhile",
    ),
  );
  recheck();
  await settle();
  recheck();
  await settle();
  assert.equal(g.sim["COM ACTIVE FREQUENCY:2"], 123.13);
  assert.equal(g.sim["COM ACTIVE FREQUENCY:1"], 121.855);
  assert.equal(
    g.scope.screen.textContent,
    "SkyDemonConnect: Cockpit set: ALT 4500, HDG 093, COM DEL/ATIS, FUEL/PAYLOAD",
  );
  assert.match(
    g.p.setupDone,
    /\nCOM2 ATIS 123\.130: EDAA's, of the sim's airport data \(set again after the aircraft didn't take it at first\)\n/,
  );
  assert.doesNotMatch(g.p.setupDone, /meanwhile|not taken/);

  // Never taken: not taken, set again once.
  const never = await withCockpit(
    {
      "COM ACTIVE FREQUENCY:2": 118,
      "NAV AVAILABLE:1": 0,
      "NAV AVAILABLE:2": 0,
      "ADF AVAILABLE:1": 0,
    },
    { clock, ignores: ["K:COM2_RADIO_SET_HZ"] },
  );
  await pollFor(never, NAV_ROUTE);
  recheck();
  await settle();
  recheck();
  await settle();
  assert.equal(
    never.all.filter(([e]) => e === "K:COM2_RADIO_SET_HZ").length,
    2,
  );
  assert.match(never.scope.screen.textContent, /; not taken: COM2$/);
  assert.ok(
    setupLines(never).includes("COM2 ATIS 123.130 not taken by this aircraft"),
  );
});

test("cockpit set-up: a value set again that stays says so, the MFD's line not shown again", async () => {
  let recheck = () => {};
  const clock = {
    setTimeout: (fn, ms) => {
      if (ms === 2000) {
        return setImmediate(fn);
      }
      if (ms === 10000) {
        recheck = fn;
      }
      return null;
    },
    clearTimeout: () => {},
  };
  const g = await withCockpit({ "COM ACTIVE FREQUENCY:2": 124.85 }, { clock });
  await pollFor(g, NAV_ROUTE);
  const told = g.p.setupDone;
  g.sim["COM ACTIVE FREQUENCY:2"] = 124.85;
  recheck();
  await settle();
  // Shown again, the MFD would say it anew.
  g.scope.screen.textContent = "";
  recheck();
  await settle();
  assert.equal(g.scope.screen.textContent, "");
  assert.equal(g.p.setupDone.split("\n")[0], told.split("\n")[0]);
  assert.ok(
    setupLines(g).includes(
      "COM2 ATIS 123.130: EDAA's, of the sim's airport data (set again after it changed to 124.850)",
    ),
  );
  assert.deepEqual(g.scope.logged.error, []);
});

test("cockpit set-up: a value the aircraft puts back after the first read again is set again by the late one, once, on the MFD too", async () => {
  // The reads again, by their delay, as they come: the first 10 s after
  // the set-up, the late one 50 s after that, each set again's read 10 s
  // after it.
  const caught = {};
  const clock = {
    setTimeout: (fn, ms) => {
      if (ms === 2000) {
        return setImmediate(fn);
      }
      if (ms === 10000 || ms === 40000 || ms === 50000) {
        caught[ms] = fn;
      }
      return null;
    },
    clearTimeout: () => {},
  };
  const next = (ms) => {
    const fn = caught[ms];
    delete caught[ms];
    return fn;
  };
  // A plugin whose set-up ran, COM2 at 124.850 before it, and whose
  // first read again found all as set; without NAV radios and an ADF,
  // for the MFD's line in full.
  const cockpit = async () => {
    for (const ms of Object.keys(caught)) {
      delete caught[ms];
    }
    const g = await withCockpit(
      {
        "COM ACTIVE FREQUENCY:2": 124.85,
        "NAV AVAILABLE:1": 0,
        "NAV AVAILABLE:2": 0,
        "ADF AVAILABLE:1": 0,
      },
      { clock },
    );
    await pollFor(g, NAV_ROUTE);
    next(10000)();
    await settle();
    assert.equal(caught[10000], undefined);
    return g;
  };
  const count = (g) =>
    g.all.filter(([e]) => e === "K:COM2_RADIO_SET_HZ").length;
  const told =
    "SkyDemonConnect: Cockpit set: ALT 4500, HDG 093, COM DEL/ATIS, FUEL/PAYLOAD";

  // Put back by the GTN 650 as it finished booting: set again, kept, the
  // MFD's line, unchanged, not shown again.
  const g = await cockpit();
  assert.equal(g.scope.screen.textContent, told);
  g.scope.screen.textContent = "";
  g.sim["COM ACTIVE FREQUENCY:2"] = 124.85;
  next(50000)();
  await settle();
  assert.equal(count(g), 2);
  next(10000)();
  await settle();
  assert.equal(g.sim["COM ACTIVE FREQUENCY:2"], 123.13);
  assert.ok(
    setupLines(g).includes(
      "COM2 ATIS 123.130: EDAA's, of the sim's airport data (set again after it changed to 124.850)",
    ),
  );
  assert.equal(g.scope.screen.textContent, "");
  assert.deepEqual(g.scope.logged.error, []);
  // None after it.
  for (const ms of [10000, 40000, 50000]) {
    assert.equal(caught[ms], undefined, String(ms));
  }

  // Taxiing by then: not set again, only logged, not on the MFD.
  const h = await cockpit();
  const was = h.p.setupDone;
  h.scope.screen.textContent = "";
  h.sim["COM ACTIVE FREQUENCY:2"] = 124.85;
  h.sim["GROUND VELOCITY"] = 8;
  next(50000)();
  await settle();
  assert.equal(count(h), 1);
  assert.ok(
    h.scope.logged.log.includes(
      "[SkyDemonConnect] cockpit set-up: COM2 went back to 124.850 after it was set, not set again: taxiing",
    ),
  );
  assert.equal(h.p.setupDone, was);
  assert.equal(h.scope.screen.textContent, "");
  assert.deepEqual(h.scope.logged.error, []);

  // COM1 flipped by the pilot, Delivery to Ground: theirs, nothing said.
  const f = await cockpit();
  const before = f.p.setupDone;
  f.sim["COM ACTIVE FREQUENCY:1"] = 121.9;
  f.sim["COM STANDBY FREQUENCY:1"] = 121.855;
  next(50000)();
  await settle();
  assert.equal(
    f.all.filter(([e]) => /^K:COM_(STBY_)?RADIO_SET_HZ$/.test(e)).length,
    2,
  );
  assert.equal(f.sim["COM ACTIVE FREQUENCY:1"], 121.9);
  assert.equal(f.p.setupDone, before);

  // Nothing changed: nothing said.
  const k = await cockpit();
  const done = k.p.setupDone;
  const logged = k.scope.logged.log.length;
  k.scope.screen.textContent = "";
  next(50000)();
  await settle();
  assert.equal(k.p.setupDone, done);
  assert.equal(k.scope.logged.log.length, logged);
  assert.equal(k.scope.screen.textContent, "");
  assert.equal(count(k), 1);
});

test("cockpit set-up: the late read again follows the first's set again, its summary on the MFD where it changed", async () => {
  const caught = {};
  const clock = {
    setTimeout: (fn, ms) => {
      if (ms === 2000) {
        return setImmediate(fn);
      }
      if (ms === 10000 || ms === 40000 || ms === 50000) {
        caught[ms] = fn;
      }
      return null;
    },
    clearTimeout: () => {},
  };
  const next = (ms) => {
    const fn = caught[ms];
    delete caught[ms];
    return fn;
  };
  const g = await withCockpit(
    {
      "COM ACTIVE FREQUENCY:2": 124.85,
      "NAV AVAILABLE:1": 0,
      "NAV AVAILABLE:2": 0,
      "ADF AVAILABLE:1": 0,
    },
    { clock },
  );
  await pollFor(g, NAV_ROUTE);
  // Put back within the first read again: set again, kept.
  g.sim["COM ACTIVE FREQUENCY:2"] = 124.85;
  next(10000)();
  await settle();
  next(10000)();
  await settle();
  const line =
    "COM2 ATIS 123.130: EDAA's, of the sim's airport data (set again after it changed to 124.850)";
  assert.ok(setupLines(g).includes(line));
  // Put back once more, and again after the late read again set it
  // again, 40 s after the first's last: given up, said on the MFD.
  g.sim["COM ACTIVE FREQUENCY:2"] = 124.85;
  assert.equal(caught[50000], undefined);
  next(40000)();
  await settle();
  g.sim["COM ACTIVE FREQUENCY:2"] = 124.85;
  next(10000)();
  await settle();
  assert.equal(g.all.filter(([e]) => e === "K:COM2_RADIO_SET_HZ").length, 3);
  assert.ok(
    setupLines(g).includes(
      "COM2 went back to 124.850 after it was set, also when set again: the aircraft's radio keeps its own",
    ),
  );
  assert.ok(!setupLines(g).includes(line));
  assert.match(g.scope.screen.textContent, /; not taken: COM2$/);
  for (const ms of [10000, 40000, 50000]) {
    assert.equal(caught[ms], undefined, String(ms));
  }
});

test("cockpit set-up: the late read again says nothing on the MFD where its summary is the first read again's", async () => {
  const caught = {};
  const clock = {
    setTimeout: (fn, ms) => {
      if (ms === 2000) {
        return setImmediate(fn);
      }
      if (ms === 10000 || ms === 40000 || ms === 50000) {
        caught[ms] = fn;
      }
      return null;
    },
    clearTimeout: () => {},
  };
  const next = (ms) => {
    const fn = caught[ms];
    delete caught[ms];
    return fn;
  };
  const g = await withCockpit(
    {
      "COM ACTIVE FREQUENCY:1": 124.85,
      "COM ACTIVE FREQUENCY:2": 118,
      "NAV AVAILABLE:1": 0,
      "NAV AVAILABLE:2": 0,
      "ADF AVAILABLE:1": 0,
    },
    { clock },
  );
  // COM2 ignores its first set: not taken at the set-up, taken once the
  // first read again set it again, which the MFD says.
  firstSet(g.sim, "K:COM2_RADIO_SET_HZ", () => {});
  await pollFor(g, NAV_ROUTE);
  assert.match(g.scope.screen.textContent, /; not taken: COM2$/);
  next(10000)();
  await settle();
  next(10000)();
  await settle();
  const full =
    "SkyDemonConnect: Cockpit set: ALT 4500, HDG 093, COM DEL/ATIS, FUEL/PAYLOAD";
  assert.equal(g.scope.screen.textContent, full);
  // COM1 put back by its GTN: the late read again sets it again, its
  // summary that of the first read again, not said again.
  g.scope.screen.textContent = "";
  g.sim["COM ACTIVE FREQUENCY:1"] = 124.85;
  next(40000)();
  await settle();
  next(10000)();
  await settle();
  assert.equal(g.sim["COM ACTIVE FREQUENCY:1"], 121.855);
  assert.ok(
    setupLines(g).includes(
      "COM1 Delivery 121.855: EDAA's, of the sim's airport data (set again after it changed to 124.850)",
    ),
  );
  assert.equal(g.scope.screen.textContent, "");
});

test("cockpit set-up: the late read again leaves a radio flipped where the set-up set one side only", async () => {
  const caught = {};
  const clock = {
    setTimeout: (fn, ms) => {
      if (ms === 2000) {
        return setImmediate(fn);
      }
      if (ms === 10000 || ms === 40000 || ms === 50000) {
        caught[ms] = fn;
      }
      return null;
    },
    clearTimeout: () => {},
  };
  const next = (ms) => {
    const fn = caught[ms];
    delete caught[ms];
    return fn;
  };
  // At a field of a Tower only: COM1's active to it, no standby; no
  // ATIS, so COM2's active to guard, its standby as it is.
  const cockpit = async () => {
    const g = await withCockpit(
      {
        "COM ACTIVE FREQUENCY:1": 124.85,
        "COM STANDBY FREQUENCY:1": 119.25,
        "COM ACTIVE FREQUENCY:2": 126.03,
        "COM STANDBY FREQUENCY:2": 124.325,
        "NAV AVAILABLE:1": 0,
        "NAV AVAILABLE:2": 0,
        "ADF AVAILABLE:1": 0,
      },
      {
        clock,
        facilities: edaaWith([{ type: 6, freqMHz: 118.1, name: "TOWER" }]),
      },
    );
    await pollFor(g, NAV_ROUTE);
    next(10000)();
    await settle();
    return g;
  };
  const coms = (g) =>
    g.all.filter(([e]) => /^K:COM2?_(STBY_)?RADIO_SET_HZ$/.test(e));

  // Both flipped by the pilot: theirs, only logged.
  const g = await cockpit();
  assert.deepEqual(plain(coms(g)), [
    ["K:COM2_RADIO_SET_HZ", 121500000],
    ["K:COM_RADIO_SET_HZ", 118100000],
  ]);
  const done = g.p.setupDone;
  const logged = g.scope.logged.log.length;
  g.sim["COM ACTIVE FREQUENCY:1"] = 119.25;
  g.sim["COM STANDBY FREQUENCY:1"] = 118.1;
  g.sim["COM ACTIVE FREQUENCY:2"] = 124.325;
  g.sim["COM STANDBY FREQUENCY:2"] = 121.5;
  next(50000)();
  await settle();
  assert.equal(coms(g).length, 2);
  assert.equal(g.p.setupDone, done);
  assert.deepEqual(g.scope.logged.log.slice(logged), [
    "[SkyDemonConnect] cockpit set-up: COM2 at 124.325, flipped after it was set: left as the pilot's",
    "[SkyDemonConnect] cockpit set-up: COM1 at 119.250, flipped after it was set: left as the pilot's",
  ]);

  // A Tower of 8.33 kHz on a radio of 25 kHz channels, taken as it has
  // it, flipped by the pilot: theirs all the same.
  for (const ms of Object.keys(caught)) {
    delete caught[ms];
  }
  const r = await withCockpit(
    {
      "COM ACTIVE FREQUENCY:1": 124.85,
      "COM STANDBY FREQUENCY:1": 119.25,
      "NAV AVAILABLE:1": 0,
      "NAV AVAILABLE:2": 0,
      "ADF AVAILABLE:1": 0,
    },
    {
      clock,
      facilities: edaaWith([{ type: 6, freqMHz: 118.105, name: "TOWER" }]),
    },
  );
  firstSet(r.sim, "K:COM_RADIO_SET_HZ", () => {
    r.sim["COM ACTIVE FREQUENCY:1"] = 118.1;
  });
  await pollFor(r, NAV_ROUTE);
  assert.ok(setupLines(r).some((l) => l.endsWith("(taken as 118.100)")));
  next(10000)();
  await settle();
  r.sim["COM ACTIVE FREQUENCY:1"] = 119.25;
  r.sim["COM STANDBY FREQUENCY:1"] = 118.1;
  next(50000)();
  await settle();
  assert.equal(r.all.filter(([e]) => e === "K:COM_RADIO_SET_HZ").length, 1);
  assert.equal(r.sim["COM ACTIVE FREQUENCY:1"], 119.25);

  // Put back by a GTN, the other side not as set: set again.
  const h = await cockpit();
  h.sim["COM ACTIVE FREQUENCY:1"] = 124.85;
  h.sim["COM ACTIVE FREQUENCY:2"] = 126.03;
  next(50000)();
  await settle();
  assert.deepEqual(plain(coms(h).slice(2)), [
    ["K:COM2_RADIO_SET_HZ", 121500000],
    ["K:COM_RADIO_SET_HZ", 118100000],
  ]);

  // Guard tuned away from, the standby as it was: maybe the pilot's, not
  // set again.
  const m = await cockpit();
  const before = m.scope.logged.log.length;
  m.sim["COM ACTIVE FREQUENCY:2"] = 119.0;
  next(50000)();
  await settle();
  assert.equal(coms(m).length, 2);
  assert.equal(m.sim["COM ACTIVE FREQUENCY:2"], 119.0);
  assert.deepEqual(m.scope.logged.log.slice(before), [
    "[SkyDemonConnect] cockpit set-up: COM2 changed to 119.000 after it was set, not set again: not the aircraft's own, maybe the pilot's",
  ]);
  assert.deepEqual(unknownKeys(m), []);
});

test("cockpit set-up: guard goes on COM2's active also where its standby holds guard already, left as it is", async () => {
  for (const active of [124.325, 0, 121.5]) {
    const g = await withCockpit(
      { "COM ACTIVE FREQUENCY:2": active, "COM STANDBY FREQUENCY:2": 121.5 },
      { facilities: edaaWith([{ type: 6, freqMHz: 118.1, name: "TOWER" }]) },
    );
    await pollFor(g, NAV_ROUTE);
    assert.deepEqual(
      comEvents(g).filter(([e]) => /^K:COM2_/.test(e)),
      [["K:COM2_RADIO_SET_HZ", 121500000]],
    );
    assert.equal(g.sim["COM ACTIVE FREQUENCY:2"], 121.5);
    assert.equal(g.sim["COM STANDBY FREQUENCY:2"], 121.5);
    assert.deepEqual(
      setupLines(g).filter(
        (l) => l.startsWith("COM2") && !l.includes(" receive "),
      ),
      [
        "COM2 guard 121.500",
        "COM2 standby not set: no ATIS in the sim's airport data",
      ],
    );
    assert.deepEqual(unknownKeys(g), []);
  }
});

test("cockpit set-up: a frequency the late read again sets again after a GTN put its own back says how the radio took it", async () => {
  const caught = {};
  const clock = {
    setTimeout: (fn, ms) => {
      if (ms === 2000) {
        return setImmediate(fn);
      }
      if (ms === 10000 || ms === 50000) {
        caught[ms] = fn;
      }
      return null;
    },
    clearTimeout: () => {},
  };
  const next = (ms) => {
    const fn = caught[ms];
    delete caught[ms];
    return fn;
  };
  const g = await withCockpit(
    {
      "COM ACTIVE FREQUENCY:1": 124.85,
      "NAV AVAILABLE:1": 0,
      "NAV AVAILABLE:2": 0,
      "ADF AVAILABLE:1": 0,
    },
    {
      clock,
      facilities: edaaWith([{ type: 6, freqMHz: 118.105, name: "TOWER" }]),
    },
  );
  // A radio of 25 kHz channels, each time.
  const taken = Object.getOwnPropertyDescriptor(
    g.sim,
    "K:COM_RADIO_SET_HZ",
  ).set;
  Object.defineProperty(g.sim, "K:COM_RADIO_SET_HZ", {
    configurable: true,
    set: (v) => {
      taken(v);
      g.sim["COM ACTIVE FREQUENCY:1"] =
        Math.round(Math.round(v / 25000) * 25) / 1000;
    },
  });
  await pollFor(g, NAV_ROUTE);
  next(10000)();
  await settle();
  const line =
    "COM1 Tower 118.105: EDAA's, of the sim's airport data (taken as 118.100)";
  assert.ok(setupLines(g).includes(line), setupLines(g).join("\n"));
  g.sim["COM ACTIVE FREQUENCY:1"] = 124.85;
  next(50000)();
  await settle();
  next(10000)();
  await settle();
  assert.equal(g.sim["COM ACTIVE FREQUENCY:1"], 118.1);
  assert.ok(
    setupLines(g).includes(line + " (set again after it changed to 124.850)"),
    setupLines(g).join("\n"),
  );
});

test("cockpit set-up: one read again that can't be said is logged, not left unhandled", async () => {
  const g = await withCockpit();
  const told = {
    summary: "Cockpit set: HDG 093",
    lines: [],
    ok: true,
    route: NAV_ROUTE,
    parts: [],
    failed: [],
    // Without its lines, setupDoneText fails.
    later: Promise.resolve({ summary: "Cockpit set: HDG 093" }),
  };
  await g.p.saySetup(Promise.resolve(told));
  await settle();
  assert.ok(
    g.scope.logged.error.some((e) =>
      e.startsWith("[SkyDemonConnect] cockpit set-up read again, not said: "),
    ),
    g.scope.logged.error.join("\n"),
  );
});

test("cockpit set-up: each has a number of its own, its reads again the same, also once MSFS loaded the plugin anew", async () => {
  const told = {
    summary: "Cockpit set: HDG 093",
    lines: ["Heading bug 093°"],
    ok: true,
    route: NAV_ROUTE,
    parts: [],
    failed: [],
    later: Promise.resolve(null),
  };
  const again = Object.assign({}, told, { lines: ["Heading bug (set again)"] });
  const seen = [];
  const run = (g) => Number(/&setupRun=(\d+)(?:&|$)/.exec(g.p.pollUrl())[1]);
  for (let i = 0; i < 2; i++) {
    const g = await withCockpit();
    assert.doesNotMatch(g.p.pollUrl(), /setupRun/);
    for (const later of [null, again]) {
      const before = Date.now();
      await g.p.saySetup(
        Promise.resolve(
          Object.assign({}, told, { later: Promise.resolve(later) }),
        ),
      );
      const first = run(g);
      await settle();
      assert.equal(/set%20again/.test(g.p.pollUrl()), later !== null);
      assert.equal(run(g), first);
      assert.ok(first >= before, first + " before " + before);
      assert.ok(first > (seen[i * 2] || 0), first + " after " + seen);
      seen.push(first);
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.equal(new Set(seen).size, 4);
});

test("cockpit set-up: each tells the number of the fuel and payload it was to load, not a set again but where they were loaded late since, nor the airport's alone", async () => {
  const g = await withCockpit();
  const planned = (amount) =>
    Object.assign({}, NAV_ROUTE, {
      loads: amount ? [{ name: "Fuel", fuel: true, amount }] : null,
    });
  const plan = async (route, more) => {
    await g.p.saySetup(
      Promise.resolve(
        Object.assign(
          {
            summary: "Cockpit set: HDG 093",
            lines: ["Heading bug 093°"],
            ok: true,
            route,
            parts: [],
            failed: [],
            later: Promise.resolve(null),
          },
          more,
        ),
      ),
    );
    return Number((/&setupPlan=(\d+)&/.exec(g.p.pollUrl() + "&") || [])[1]);
  };
  assert.doesNotMatch(g.p.pollUrl(), /setupPlan/);
  const first = await plan(planned(100));
  assert.ok(first > 0);
  assert.equal(await plan(planned(100)), first);
  // Set again, of a route with other fuel: it loaded none.
  assert.equal(await plan(planned(70), { again: true }), first);
  const late = await plan(planned(70), {
    again: true,
    late: true,
    lines: ["Fuel and payload, SkyDemon's: fuel 70.0 L (18.5 gal)"],
  });
  assert.ok(late > 0 && late !== first);
  // A route without any is one too.
  const none = await plan(planned(0));
  assert.ok(none > 0 && none !== late && none !== first);
  assert.ok(
    Number.isNaN(await plan(Object.assign(planned(0), { id: "airport:EDAA" }))),
  );
  // Loaded before the avionics had power, that goes before the last set-up's.
  g.p.setup.early = { route: planned(70), back: null };
  assert.doesNotMatch(g.p.pollUrl(), /setupPlan/);
  g.p.setup.early.back = { line: null };
  assert.match(g.p.pollUrl() + "&", new RegExp("&setupPlan=" + late + "&"));
});

test("cockpit set-up: the fuel and payload a load again compares with are those held as it ran, also through a power cycle after", async () => {
  const k = powerClock();
  const g = await withCockpit(
    { "ELECTRICAL AVIONICS BUS VOLTAGE": 0, "BRAKE PARKING POSITION": 0 },
    { clock: k },
  );
  await pollFor(g, NAV_ROUTE);
  g.sim["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await pollFor(g, NAV_ROUTE);
  k.stable();
  // Restored by the aircraft after the power lasted, before the set-up.
  g.sim["FUEL TOTAL QUANTITY"] = 30;
  await pollFor(g, NAV_ROUTE);
  assert.equal(g.p.setup.over, true);
  assert.deepEqual(recorded(g.p.setup), { gallons: 30, lbs: 0 });
  // Power off and on again, the fuel changed meanwhile: what a load
  // again compares with stays.
  g.sim["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
  await pollFor(g, NAV_ROUTE);
  g.sim["FUEL TOTAL QUANTITY"] = 50;
  g.sim["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await pollFor(g, NAV_ROUTE);
  k.stable();
  assert.deepEqual(recorded(g.p.setup), { gallons: 30, lbs: 0 });
  assert.match(
    g.scope.logged.log.join("\n"),
    /the avionics' power lasted 5 s$/m,
  );
});

test("cockpit set-up: off by SkyDemonConnect's switch, nothing is set", async () => {
  const g = await withCockpit();
  const off = Object.assign({}, NAV_ROUTE, { cockpitSetup: false });
  await pollFor(g, off);
  assert.deepEqual(g.all, []);
  assert.equal(g.sim["FUEL TANK LEFT MAIN QUANTITY"], undefined);
  assert.equal(g.scope.screen.textContent, "SkyDemonConnect: EDAA-EDBB loaded");
  assert.match(
    g.scope.logged.log.join("\n"),
    /cockpit not set up: the set-up is off/,
  );
  assert.equal(g.p.setupDone, "");
  // On again, a route loaded by itself at its start sets it up, as the
  // flight has none yet.
  await pollFor(g, Object.assign({}, NAV_ROUTE, { id: "n2" }));
  assert.equal(g.all.length, 14);

  // Turned off while a route waits for the avionics' power: none.
  const cold = await withCockpit({ "ELECTRICAL AVIONICS BUS VOLTAGE": 0 });
  await pollFor(cold, NAV_ROUTE);
  await pollFor(cold, off);
  cold.sim["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await pollFor(cold, off);
  assert.deepEqual(cold.all, []);
});

test("cockpit set-up: its fuel and payload off by their own switch, the rest is set, and says so", async () => {
  const g = await withCockpit();
  await pollFor(g, Object.assign({}, NAV_ROUTE, { cockpitLoads: false }));
  assert.equal(g.all.length, 14);
  assert.equal(g.sim["FUEL TANK LEFT MAIN QUANTITY"], undefined);
  assert.equal(
    g.scope.screen.textContent,
    "SkyDemonConnect: Cockpit set: ALT 4500, HDG/CRS 093, COM DEL/ATIS, NAV INN/LEG, ADF DR",
  );
  assert.ok(
    setupLines(g).includes(
      "Fuel and payload not loaded: left to you, as their switch is off",
    ),
    setupLines(g).join("\n"),
  );
});

test("cockpit set-up: a route waits while off or taxiing, set up as that ends", async () => {
  // Off as it loads by itself at its start: set up once turned on, with
  // the poll after the answer that says so.
  const g = await withCockpit();
  const off = Object.assign({}, NAV_ROUTE, { cockpitSetup: false });
  await pollFor(g, off);
  assert.deepEqual(g.all, []);
  assert.equal(g.p.setup.state, "Cockpit not set up: the set-up is off");
  assert.match(g.p.pollUrl(), /&setupState=Cockpit%20not%20set%20up/);
  await pollFor(g, NAV_ROUTE);
  await pollFor(g, NAV_ROUTE);
  assert.equal(g.all.length, 14);

  // Taxiing as it loads: once stopped.
  const t = await withCockpit({ "GROUND VELOCITY": 8 });
  await pollFor(t, NAV_ROUTE);
  assert.deepEqual(t.all, []);
  assert.equal(t.p.setup.state, "Cockpit not set up: taxiing");
  t.sim["GROUND VELOCITY"] = 0;
  await pollFor(t, NAV_ROUTE);
  assert.equal(t.all.length, 14);
});

test("cockpit set-up: what it waited for goes with the route it waited for", async () => {
  const { g } = await coldAutopilot();
  await pollFor(g, VFR_ROUTE);
  assert.equal(g.p.setup.state, COLD_WAITS);
  // A newer route, the aircraft moved away from its start: no longer, and
  // the place where it stands is looked at instead.
  g.sim["PLANE LATITUDE"] = 51;
  await pollFor(g, Object.assign({}, VFR_ROUTE, { id: "r2" }));
  assert.equal(g.p.setup.waiting, null);
  assert.match(
    g.p.setup.state,
    /^Cockpit not set up: no airport where the aircraft stands\n/,
  );
});

test("cockpit set-up: a value is the same within its tolerance, a heading also across north", () => {
  const { sameSetupVar } = plugin();
  assert.ok(sameSetupVar("hdg", 360, 0));
  assert.ok(sameSetupVar("crs1", 359.8, 0.2));
  assert.ok(!sameSetupVar("crs2", 359, 0.6));
  assert.ok(sameSetupVar("com1", 121.855, 121.858));
  assert.ok(!sameSetupVar("com1", 121.855, 121.86));
  assert.ok(sameSetupVar("adfs", 340.5, 340.7));
  assert.ok(!sameSetupVar("adfs", 340.5, 340.75));
  // Frequencies aren't angles.
  assert.ok(!sameSetupVar("nav1s", 359.99, 0));
  assert.ok(sameSetupVar("alt", 3000, 3049));
  assert.ok(!sameSetupVar("alt", 3000, 3050));
});

test("cockpit set-up: without a VOR to tune, its line says why of each radio aid", async () => {
  // INN not in the sim, a user waypoint by SkyDemonConnect's name, and
  // LEG a TACAN there.
  const named = Object.assign({}, NAV_ROUTE, {
    points: NAV_ROUTE.points.map((p, i) =>
      i === 1 ? Object.assign({}, p, { ident: "INN" }) : p,
    ),
  });
  const g = await withCockpit(
    {},
    {
      facilities: [
        EDAA,
        fac("A", "EDBB", 50, 8),
        DR,
        Object.assign({}, LEG, { type: 4 }),
      ],
    },
  );
  await pollFor(g, named);
  assert.ok(!g.all.some(([event]) => /^K:NAV\d_STBY/.test(event)));
  assert.ok(
    setupLines(g).includes(
      "NAV not set: point 2 INN: loaded as a user waypoint; point 4 LEG: a TACAN, no VOR",
    ),
    setupLines(g).join("\n"),
  );
  // The ADF's NDB is no reason; with no radio aid but it, no VOR.
  assert.ok(
    setupLines(g).includes("ADF standby 340.5 DR: the route's first NDB"),
  );
  const ndb = await withCockpit(
    {},
    { facilities: [EDAA, fac("A", "EDBB", 50, 8), DR] },
  );
  await pollFor(
    ndb,
    Object.assign({}, NAV_ROUTE, {
      points: NAV_ROUTE.points.map((p, i) =>
        i === 2
          ? p
          : Object.assign({}, p, { type: p.aerodrome ? p.type : "Unknown" }),
      ),
    }),
  );
  assert.ok(setupLines(ndb).includes("NAV not set: no VOR on the route"));
});

test("cockpit set-up: the NAV line of a long route without VORs stays in what it hands on", async () => {
  // Fourteen radio aids the sim has none of, of names of five letters,
  // after EDAA's COM lines: the NAV line and the ADF's after it are in
  // the text for SkyDemonConnect, within its 1500 characters.
  const aids = Array.from({ length: 14 }, (_, i) => ({
    lat: 50,
    lon: 7.05 + i * 0.06,
    type: "RadioAid",
    levelFt: 4500,
    ident: "NAV" + String(i + 1).padStart(2, "0"),
  }));
  const route = Object.assign({}, NAV_ROUTE, {
    points: [NAV_ROUTE.points[0]].concat(aids).concat([NAV_ROUTE.points[4]]),
  });
  const g = await withCockpit(
    {},
    { facilities: [EDAA, fac("A", "EDBB", 50, 8)] },
  );
  await pollFor(g, route);
  const nav =
    "NAV not set: point 2 NAV01: loaded as a user waypoint;" +
    " point 3 NAV02: loaded as a user waypoint; and 12 more radio aids";
  assert.ok(setupLines(g).includes(nav), setupLines(g).join("\n"));
  assert.ok(setupLines(g).includes("ADF not set: no NDB on the route"));
  assert.ok(g.p.setupDone.length <= 1500, String(g.p.setupDone.length));
});

test("cockpit set-up: without NAV radios no course, without an ADF no NDB", async () => {
  const g = await withCockpit({
    "NAV AVAILABLE:1": 0,
    "NAV AVAILABLE:2": 0,
    "ADF AVAILABLE:1": 0,
  });
  await pollFor(g, NAV_ROUTE);
  const events = g.all.map(([event]) => event);
  for (const none of [
    "K:VOR1_SET",
    "K:VOR2_SET",
    "K:NAV1_STBY_SET_HZ",
    "K:ADF_STBY_SET",
  ]) {
    assert.ok(!events.includes(none), none);
  }
  for (const line of [
    "Course not set: no NAV radio",
    "NAV1 not set: no NAV1",
    "NAV2 not set: no NAV2",
    "ADF not set: no ADF",
  ]) {
    assert.ok(setupLines(g).includes(line), line);
  }
  assert.equal(
    g.scope.screen.textContent,
    "SkyDemonConnect: Cockpit set: ALT 4500, HDG 093, COM DEL/ATIS, FUEL/PAYLOAD",
  );
  // With NAV1 alone, its course is set, and nothing said of NAV2's.
  const one = await withCockpit({ "NAV AVAILABLE:2": 0 });
  await pollFor(one, NAV_ROUTE);
  assert.ok(one.all.some(([event]) => event === "K:VOR1_SET"));
  assert.ok(
    !setupLines(one).some((l) => /^(NAV\d )?[Cc]ourse not set/.test(l)),
  );
  // With NAV2 alone, its course is set, and NAV1's said to lack.
  const two = await withCockpit({ "NAV AVAILABLE:1": 0 });
  await pollFor(two, NAV_ROUTE);
  assert.ok(two.all.some(([event]) => event === "K:VOR2_SET"));
  assert.ok(!two.all.some(([event]) => event === "K:VOR1_SET"));
  assert.ok(setupLines(two).includes("NAV1 course not set: no NAV1"));
  assert.ok(!setupLines(two).includes("Course not set: no NAV radio"));
});

test("cockpit set-up: the QNH on the COWS DA40's standby altimeter too", async () => {
  const STANDBY = "L:KOHLSMAN SETTING HG:2";
  const g = await withCockpit(
    {
      "KOHLSMAN SETTING MB:1": 1013.25,
      "SEA LEVEL PRESSURE": 1018.2,
      [STANDBY]: 29.92,
    },
    { timers: [2000, 500] },
  );
  await pollFor(g, NAV_ROUTE);
  await settle();
  assert.equal(g.sim["KOHLSMAN SETTING MB:1"], 1018);
  assert.equal(g.sim[STANDBY], 30.06);
});

test("cockpit set-up: cold and dark, what the aircraft restores as it boots, also after the power lasted, is set over", async () => {
  const k = powerClock();
  const g = await withCockpit(
    {
      "ELECTRICAL AVIONICS BUS VOLTAGE": 0,
      "KOHLSMAN SETTING MB:1": 1013.25,
      "SEA LEVEL PRESSURE": 1018.2,
    },
    { clock: k },
  );
  await pollFor(g, NAV_ROUTE);
  // Fuel the aircraft restores of its own as the flight starts.
  g.sim["FUEL TOTAL QUANTITY"] = 30;
  // As the avionics boot, COM1 restores its frequency.
  g.sim["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await pollFor(g, NAV_ROUTE);
  assert.deepEqual(g.all, []);
  g.sim["COM ACTIVE FREQUENCY:1"] = 118.1;
  // After the power lasted, also between two polls, e.g. 30 s apart
  // while SkyDemonConnect doesn't answer: COM2 and the altimeter too.
  k.stable();
  g.sim["COM ACTIVE FREQUENCY:2"] = 124.5;
  g.sim["KOHLSMAN SETTING MB:1"] = 1015;
  await pollFor(g, NAV_ROUTE);
  assert.ok(
    g.all.some(
      ([event, v]) => event === "K:COM_RADIO_SET_HZ" && v === 121855000,
    ),
  );
  assert.ok(g.all.some(([event]) => event === "K:COM2_RADIO_SET_HZ"));
  assert.equal(g.sim["KOHLSMAN SETTING MB:1"], 1018);
  assert.equal(g.sim["FUEL TANK LEFT MAIN QUANTITY"], 10);
  assert.ok(
    setupLines(g).some((l) => l.startsWith("Fuel and payload, SkyDemon's")),
  );
  assert.ok(!setupLines(g).some((l) => /yours kept/.test(l)));
  assert.match(
    g.scope.logged.log.join("\n"),
    /the avionics' power lasted 5 s$/m,
  );
});

test("cockpit set-up: cold and dark, power lost and back before it ran waits for it to last again, then sets all", async () => {
  const c = powerClock();
  const h = await withCockpit(
    { "ELECTRICAL AVIONICS BUS VOLTAGE": 0, "GROUND VELOCITY": 8 },
    { clock: c },
  );
  await pollFor(h, NAV_ROUTE);
  h.sim["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await pollFor(h, NAV_ROUTE);
  c.stable();
  h.sim["COM ACTIVE FREQUENCY:2"] = 124.5;
  h.sim["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
  await pollFor(h, NAV_ROUTE);
  h.sim["FUEL TOTAL QUANTITY"] = 30;
  h.sim["PAYLOAD STATION WEIGHT:1"] = 192;
  h.sim["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  h.sim["GROUND VELOCITY"] = 0;
  await pollFor(h, NAV_ROUTE);
  assert.deepEqual(h.all, []);
  assert.match(
    h.p.setup.state,
    /^Cockpit set-up waits for the avionics' power to last/,
  );
  c.stable();
  await pollFor(h, NAV_ROUTE);
  assert.equal(h.sim["FUEL TANK LEFT MAIN QUANTITY"], 10);
  assert.ok(h.all.some(([event]) => event === "K:COM2_RADIO_SET_HZ"));
  assert.ok(!setupLines(h).some((l) => /yours kept/.test(l)));
});

test("cockpit set-up: nothing while the aircraft taxies, faster than 5 kt", async () => {
  const k = powerClock();
  const g = await withCockpit(
    { "ELECTRICAL AVIONICS BUS VOLTAGE": 0 },
    { clock: k },
  );
  await pollFor(g, NAV_ROUTE);
  g.sim["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await pollFor(g, NAV_ROUTE);
  k.stable();
  g.sim["GROUND VELOCITY"] = 8;
  await pollFor(g, NAV_ROUTE);
  assert.deepEqual(g.all, []);
  assert.match(g.scope.logged.log.join("\n"), /cockpit not set up: taxiing/);
  // Stopped again, a route loaded by itself at its start sets it up.
  g.sim["GROUND VELOCITY"] = 5;
  await pollFor(g, Object.assign({}, NAV_ROUTE, { id: "n2" }));
  assert.equal(g.all.length, 14);
});

test("cockpit set-up: the route's first point, no airport, is no navaid of the set-up, as for the EFB app", async () => {
  const start = Object.assign(fac("V", "STA", 50, 7.05), {
    freqMHz: 113.5,
    type: 1,
  });
  const g = await withCockpit(
    {},
    { facilities: NAV_FACILITIES.concat([start]) },
  );
  await pollFor(
    g,
    Object.assign({}, NAV_ROUTE, {
      points: [{ lat: 50, lon: 7.05, type: "RadioAid" }].concat(
        NAV_ROUTE.points.slice(1),
      ),
    }),
  );
  assert.ok(
    g.all.some(
      ([event, v]) => event === "K:NAV1_RADIO_SET_HZ" && v === 115000000,
    ),
  );
  assert.ok(
    g.all.some(
      ([event, v]) => event === "K:NAV2_RADIO_SET_HZ" && v === 112300000,
    ),
  );
  assert.ok(
    setupLines(g).includes(
      "COM frequencies of the departure not set: no airport at the route's start in the sim",
    ),
  );
});

/**
 * Has g's facility loader answer as the sim may right after it loaded a
 * flight: its first airport search session finds none, ever, and its
 * lookups of an airport by its code get no answer the first codeHangs
 * times.
 */
function staleAirports(g, codeHangs) {
  const loader = g.fms.facLoader;
  const start = loader.startNearestSearchSession;
  let first = true;
  loader.startNearestSearchSession = (search) => {
    if (search !== S.Airport || !first) {
      return start(search);
    }
    first = false;
    return Promise.resolve({
      searchNearest: () => Promise.resolve({ added: [], removed: [] }),
    });
  };
  const get = loader.getFacility;
  let hangs = codeHangs || 0;
  loader.getFacility = (type, icao) => {
    if (icao.startsWith("A      ") && hangs > 0) {
      hangs--;
      return new Promise(() => {});
    }
    return get(type, icao);
  };
}

// What the MFD says of a set-up of NAV_ROUTE that set the COM radios.
const SET_COM =
  "SkyDemonConnect: Cockpit set: ALT 4500, HDG/CRS 093, COM DEL/ATIS, NAV INN/LEG, ADF DR, LOAD";

/** The COM radios' key events of g's, of their frequencies. */
function comEvents(g) {
  return g.all.filter(([event]) => /^K:COM.*_HZ$/.test(event));
}

test("cockpit set-up: an airport at the route's start the load didn't find is looked for again, by a new search", async () => {
  const g = await withCockpit();
  staleAirports(g);
  await pollFor(g, NAV_ROUTE);
  assert.equal(g.scope.screen.textContent, SET_COM);
  assert.deepEqual(comEvents(g), [
    ["K:COM2_RADIO_SET_HZ", 123130000],
    ["K:COM2_STBY_RADIO_SET_HZ", 121500000],
    ["K:COM_RADIO_SET_HZ", 121855000],
    ["K:COM_STBY_RADIO_SET_HZ", 121900000],
  ]);
  assert.ok(
    g.scope.logged.log.includes(
      "[SkyDemonConnect] cockpit set-up: no airport at the route's start" +
        " as it came, EDAA found now, by a search within 1 NM",
    ),
  );
});

test("cockpit set-up: an airport at the route's start SkyDemonConnect has a code for is found by it, the load retried", async () => {
  // The sim's EDAA by its ICAO as MSFS has an airport's, without region.
  const edaa = Object.assign({}, EDAA, { icao: "A      EDAA " });
  const route = Object.assign({}, NAV_ROUTE, {
    airports: ["EDAA", "", "", "", ""],
  });
  // Its code unanswered within 10 s as the route loads, and as it loads
  // again.
  const g = await withCockpit(
    {},
    {
      facilities: [edaa].concat(NAV_FACILITIES.slice(1)),
      timers: [2000, 10000],
    },
  );
  staleAirports(g, 2);
  await pollFor(g, route);
  assert.equal(
    g.scope.screen.textContent,
    "SkyDemonConnect: Aa - Bb loaded; 1 point not found yet, retrying",
  );
  assert.deepEqual(g.all, []);
  await pollFor(g, route);
  assert.deepEqual(comEvents(g), [
    ["K:COM2_RADIO_SET_HZ", 123130000],
    ["K:COM2_STBY_RADIO_SET_HZ", 121500000],
    ["K:COM_RADIO_SET_HZ", 121855000],
    ["K:COM_STBY_RADIO_SET_HZ", 121900000],
  ]);
  assert.ok(
    g.scope.logged.log.includes(
      "[SkyDemonConnect] cockpit set-up: no airport at the route's start" +
        " as it came, EDAA found now, by its code",
    ),
  );

  // Found by its code as it loads: its departure.
  const h = await withCockpit(
    {},
    { facilities: [edaa].concat(NAV_FACILITIES.slice(1)) },
  );
  staleAirports(h);
  await pollFor(h, route);
  assert.equal(h.scope.screen.textContent, SET_COM);
  assert.equal(comEvents(h).length, 4);
  assert.ok(
    h.scope.logged.log.includes(
      "[SkyDemonConnect] point 1 (Aerodrome): no airport within 1 NM by" +
        " the sim's search, EDAA by its code",
    ),
  );
  // The fixes after it counted on from 1 as well.
  assert.ok(
    h.scope.logged.log.includes(
      "[SkyDemonConnect] point 2 (RadioAid): INN (VOR) at 0 m",
    ),
    h.scope.logged.log.join("\n"),
  );
});

test("cockpit set-up: the first leg's course, magnetic by the sim's variation", () => {
  const { firstLegCourse } = plugin({ MAGVAR: 2 });
  const leg = (lat, lon) => ({
    points: [
      { lat: 50, lon: 7 },
      { lat, lon },
    ],
  });
  // East variation is less magnetic: 090 true is 088.
  assert.equal(firstLegCourse(leg(50, 7.3)).magnetic, 88);
  assert.equal(firstLegCourse(leg(49, 7)).magnetic, 178);
  // North is 360, not 0.
  const north = plugin({ MAGVAR: 0 }).firstLegCourse(leg(51, 7));
  assert.equal(north.magnetic, 360);
  assert.equal(north.course, 0);
  assert.equal(plugin({ MAGVAR: -10 }).firstLegCourse(leg(51, 7)).magnetic, 10);
  // A west variation as the sim may give it, of up to 360.
  const west = plugin({ MAGVAR: 357 }).firstLegCourse(leg(50, 7.3));
  assert.equal(west.magnetic, 93);
  assert.equal(west.variation, -3);
  assert.equal(firstLegCourse(leg(50, 7)), null);
});

test("cockpit set-up: the course in to a VOR on the leg to it, magnetic by its declination, else the variation there", () => {
  const vor = fac("V", "VOR", 51, 7);
  const w = (from) => ({
    route: { points: [{ lat: 50, lon: 6 }, from, { lat: 51, lon: 7 }] },
    fixes: [null, vor],
  });
  // Without the framework's MagVar, by the sim's where the aircraft is.
  const { vorLegCourse } = plugin({ MAGVAR: 2 });
  assert.equal(vorLegCourse(w({ lat: 50, lon: 7 }), vor).magnetic, 358);
  // From the west, the course at the VOR, not the initial one: less
  // than 090 at the start, more at the end, as the great circle bends.
  const east = vorLegCourse(w({ lat: 51, lon: 5 }), vor);
  assert.ok(east.course > 90.7 && east.course < 90.8, String(east.course));
  // By the framework's MagVar at the VOR, without its declination.
  const at = [];
  const mag = plugin({ MAGVAR: 2 }, undefined, {
    MagVar: {
      get: (lat, lon) => {
        at.push([lat, lon]);
        return 357;
      },
    },
  }).vorLegCourse(w({ lat: 50, lon: 7 }), vor);
  assert.deepEqual(plain(at), [[51, 7]]);
  assert.equal(mag.variation, -3);
  assert.equal(mag.magnetic, 3);
  // By the station's own declination before all, west positive as WT
  // has it, maybe of up to 360: 357 is 3° E, 4 is 4° W.
  for (const [own, variation, magnetic] of [
    [357, 3, 357],
    [4, -4, 4],
    [0, 0, 360],
  ]) {
    const named = Object.assign({}, vor, { magneticVariation: own });
    const by = plugin({ MAGVAR: 2 }, undefined, {
      MagVar: { get: () => 10 },
    }).vorLegCourse(
      Object.assign(w({ lat: 50, lon: 7 }), { fixes: [null, named] }),
      named,
    );
    assert.equal(by.variation, variation, String(own));
    assert.equal(by.magnetic, magnetic, String(own));
  }
  // None for a leg of no length, nor a VOR not on the route.
  assert.equal(vorLegCourse(w({ lat: 51, lon: 7 }), vor), null);
  assert.equal(vorLegCourse(w({ lat: 50, lon: 7 }), fac("V", "X", 0, 0)), null);
});

test("cockpit set-up: the route's VORs and NDBs, each once, only those the radios tune", () => {
  const { routeNavaids } = plugin();
  const vor = (id, freq, type) =>
    Object.assign(fac("V", id, 50, 7), { freqMHz: freq, type });
  const ndb = (id, khz) => Object.assign(fac("N", id, 50, 7), { freqMHz: khz });
  const found = routeNavaids([
    null,
    fac("W", "ABCDE", 50, 7),
    vor("DME", 113, 3),
    vor("TAC", 113, 4),
    vor("ILS", 110.3, 6),
    vor("LOW", 107.9, 1),
    vor("INN", 115, 2),
    ndb("FAR", 1800),
    ndb("DR", 340.5),
    vor("INN", 115, 2),
    vor("HI", 118, 1),
    vor("LEG", 117.95, 5),
    // Told by its IcaoValue, where it has one.
    Object.assign(fac("W", "XYZ", 50, 7), {
      icaoStruct: { __Type: "JS_ICAO", type: "V", ident: "XYZ" },
      freqMHz: 113.1,
      type: 1,
    }),
  ]);
  assert.deepEqual(plain(found.vors.map((f) => f.icao.trim().slice(-3))), [
    "INN",
    "LEG",
    "XYZ",
  ]);
  assert.equal(found.vors[2].icao[0], "W");
  assert.deepEqual(plain(found.ndbs.map((f) => f.icao.trim().slice(-2))), [
    "DR",
  ]);
});

test("cockpit set-up: without a VOR to tune, why for each radio aid of the route", () => {
  const { noVorText } = plugin();
  const vor = (id, freq, type) =>
    Object.assign(fac("V", id, 50, 7), { freqMHz: freq, type });
  const aid = (ident) => ({ lat: 50, lon: 7, type: "RadioAid", ident });
  const route = (...points) => ({
    points: [{ lat: 50, lon: 7, aerodrome: true, type: "Aerodrome" }].concat(
      points,
    ),
  });
  // Not found in the sim: a user waypoint, by the point's name, else by
  // its number alone, from 1 as SkyDemonConnect's log counts them.
  assert.equal(
    noVorText(route({ type: "Unknown" }, aid("RDG"), aid()), [
      fac("W", "ABCDE", 50, 7),
      null,
      null,
    ]),
    "point 3 RDG: loaded as a user waypoint; point 4: loaded as a user waypoint",
  );
  // The sim's VOR, but none the NAV radios tune: a DME alone, a TACAN
  // or an ILS, by the sim's ident, not the point's name.
  assert.equal(
    noVorText(route(aid("RDG"), aid("TAC")), [
      vor("RDG", 113, 3),
      vor("TCN", 113, 4),
    ]),
    "point 2 RDG: a DME, no VOR; point 3 TCN: a TACAN, no VOR",
  );
  assert.equal(
    noVorText(route(aid("ILS")), [vor("ILS", 110.3, 6)]),
    "point 2 ILS: an ILS, no VOR",
  );
  // Without a frequency, or with one in another unit.
  assert.equal(
    noVorText(route(aid("RDG"), aid("KHZ")), [
      vor("RDG", undefined, 2),
      vor("KHZ", 114700, 2),
    ]),
    "point 2 RDG: no frequency; point 3 KHZ: frequency 114700, not a NAV one",
  );
  // Rounded to 3 decimals, as read.
  assert.equal(
    noVorText(route(aid("GHZ")), [vor("GHZ", 0.11469999, 2)]),
    "point 2 GHZ: frequency 0.115, not a NAV one",
  );
  assert.equal(
    noVorText(route(aid("ZER")), [vor("ZER", 0, 2)]),
    "point 2 ZER: no frequency",
  );
  // Told by its IcaoValue, as MSFS 2024 has it, its V1 string empty.
  assert.equal(
    noVorText(route(aid("RDG")), [
      {
        icao: "",
        icaoStruct: { __Type: "JS_ICAO", type: "V", ident: "RDG " },
        freqMHz: 114.7,
        type: 4,
      },
    ]),
    "point 2 RDG: a TACAN, no VOR",
  );
  // A facility whose type icaoType misreads, said as it read it.
  assert.equal(
    noVorText(route(aid("ODD")), [{ icao: "", lat: 50, lon: 7 }]),
    'point 2 ODD: no VOR (ICAO type "")',
  );
  // Up to two, and how many more, the line kept short.
  assert.equal(
    noVorText(route(aid("A"), aid("B"), aid("C"), aid("D")), [
      null,
      null,
      null,
      null,
    ]),
    "point 2 A: loaded as a user waypoint; point 3 B: loaded as a user waypoint;" +
      " and 2 more radio aids",
  );
  assert.match(
    noVorText(route(aid("A"), aid("B"), aid("C")), [null, null, null]),
    /; and 1 more radio aid$/,
  );
  // SkyDemon's type in any case.
  assert.equal(
    noVorText(route({ lat: 50, lon: 7, type: "RADIOAID", ident: "RDG" }), [
      null,
    ]),
    "point 2 RDG: loaded as a user waypoint",
  );
  // An NDB is the ADF's, a VOR to tune none to say, nor a first point,
  // nor one the route plugin's points end before, nor other points: no
  // VOR on the route.
  assert.equal(
    noVorText(
      {
        points: [
          aid("FST"),
          aid("NDB"),
          aid("INN"),
          { lat: 50, lon: 7, type: "ReportingPoint" },
          aid("END"),
        ],
      },
      [
        Object.assign(fac("N", "DR", 50, 7), { freqMHz: 340.5 }),
        vor("INN", 115, 2),
        null,
      ],
    ),
    "no VOR on the route",
  );
  assert.equal(noVorText(route(), []), "no VOR on the route");
});

test("cockpit set-up: what it did goes to SkyDemonConnect in whole lines, within its length", () => {
  const { setupDoneText: setupText } = plugin();
  const route = { id: "r" };
  assert.equal(
    setupText({ summary: "", lines: ["a", "b"], ok: true, route }),
    "Cockpit set-up\na\nb",
  );
  const long = setupText({
    summary: "Cockpit set: HDG 090",
    lines: Array.from({ length: 30 }, () => "x".repeat(60)),
    ok: true,
    route,
  });
  assert.ok(long.length <= 1500, String(long.length));
  assert.ok(long.length > 1400, String(long.length));
  assert.ok(
    long
      .split("\n")
      .slice(1)
      .every((l) => l.length === 60),
  );
  // The longest set-up, each radio set again: the fuel and payload's
  // lines, which the EFB app's Load goes by, stay, in their place, the
  // others up to the first that doesn't fit.
  const loads = [
    "Fuel not loaded: its unit unknown, " + "y".repeat(40),
    "Fuel and payload, SkyDemon's: fuel 75.7 L (20.0 gal); payload on 2 stations",
  ];
  const most = setupText({
    summary: "Cockpit set: HDG 090",
    lines: Array.from(
      { length: 24 },
      (_, i) => String(i).padStart(2, "0") + "x".repeat(58),
    ).concat(loads, ["QNH not set: no altimeter in the sim"]),
    ok: true,
    route,
  });
  assert.ok(most.length <= 1500, String(most.length));
  const kept = most.split("\n");
  assert.deepEqual(kept.slice(-2), loads);
  assert.equal(kept[1], "00" + "x".repeat(58));
  const others = kept.slice(1, -2);
  assert.ok(others.length > 18 && others.length < 24, String(others.length));
  assert.ok(others.every((l, i) => l.startsWith(String(i).padStart(2, "0"))));
});

// The frequencies of the sim's EDBB, NAV_ROUTE's destination, for the
// arrival presets: an ATIS for departures and one for arrivals, its
// Tower and its Approach.
const EDBB_FREQS = [
  { type: 1, freqMHz: 126.03, name: "ATIS DEP" },
  { type: 1, freqMHz: 126.405, name: "ARR ATIS" },
  { type: 6, freqMHz: 118.1, name: "TOWER" },
  { type: 8, freqMHz: 120.855, name: "APPROACH" },
];

/**
 * withCockpit's G1000 in flight at 50° N, lon E, cruising, the sim's
 * EDBB with frequencies, EDBB_FREQS unless given, values besides, and
 * o's other options. 7.7° E is 12 NM from EDBB, 7° E, the start, 39 NM.
 */
function arriving(lon, frequencies, values, opts) {
  const edbb = Object.assign(fac("A", "EDBB", 50, 8), {
    frequencies: frequencies || EDBB_FREQS,
  });
  return withCockpit(
    Object.assign(
      {
        "SIM ON GROUND": 0,
        "GROUND VELOCITY": 110,
        "PLANE LATITUDE": 50,
        "PLANE LONGITUDE": lon,
      },
      values,
    ),
    Object.assign({ facilities: [EDAA, edbb, INN, DR, LEG] }, opts),
  );
}

/** pollFor, with the arrival presets' lookups and read back after it. */
async function pollArriving(g, route) {
  await pollFor(g, route);
  for (let i = 0; i < 6; i++) {
    await settle();
  }
}

/** The COM radios' standby key events of g, as the arrival sets them. */
function standbys(g) {
  return g.all.filter(([event]) => /^K:COM2?_STBY_RADIO_SET_HZ$/.test(event));
}

// What NAV_ROUTE's arrival presets set at EDBB, of EDBB_FREQS.
const EDBB_LINE =
  "Arrival EDBB: COM1 standby Approach 120.855, COM2 standby arrival ATIS 126.405";

test("arrival presets: in flight within 30 NM of the destination, both COM radios' standby, once", async () => {
  // At the start, after takeoff: nothing.
  const g = await arriving(7);
  await pollArriving(g, NAV_ROUTE);
  assert.deepEqual(g.all, []);

  // Within 30 NM: the Approach on COM1's standby, the arrival ATIS on
  // COM2's, never an active frequency nor anything else.
  g.sim["PLANE LONGITUDE"] = 7.7;
  await pollArriving(g, NAV_ROUTE);
  assert.deepEqual(g.all, [
    ["K:COM_STBY_RADIO_SET_HZ", 120855000],
    ["K:COM2_STBY_RADIO_SET_HZ", 126405000],
  ]);
  assert.equal(g.sim["COM STANDBY FREQUENCY:1"], 120.855);
  assert.equal(g.sim["COM STANDBY FREQUENCY:2"], 126.405);
  assert.equal(g.p.setup.state, EDBB_LINE);
  assert.equal(
    g.scope.screen.textContent,
    "SkyDemonConnect: Arrival EDBB: STBY APP 120.855, ATIS 126.405",
  );
  assert.match(g.p.pollUrl(), /&setupState=Arrival%20EDBB%3A%20COM1%20standby/);
  assert.ok(
    g.scope.logged.log.includes(
      "[SkyDemonConnect] cockpit set-up: " + EDBB_LINE,
    ),
  );

  // Not again in the flight, also nearer, nor once landed and off again.
  assert.deepEqual(unknownKeys(g), []);
  g.sim["PLANE LONGITUDE"] = 7.9;
  await pollArriving(g, NAV_ROUTE);
  g.sim["SIM ON GROUND"] = 1;
  await pollArriving(g, NAV_ROUTE);
  g.sim["SIM ON GROUND"] = 0;
  await pollArriving(g, NAV_ROUTE);
  assert.equal(g.all.length, 2);

  // A new flight presets anew: the standbys hold them still, said so.
  g.p.newFlight();
  g.p.askFrom = 0;
  await pollArriving(g, NAV_ROUTE);
  assert.equal(g.all.length, 2);
  assert.equal(
    g.p.setup.state,
    "Arrival EDBB: Approach 120.855 on COM1 standby already, arrival ATIS 126.405 on COM2 standby already",
  );
  g.p.newFlight();
  g.p.askFrom = 0;
  g.sim["COM STANDBY FREQUENCY:1"] = 118;
  g.sim["COM STANDBY FREQUENCY:2"] = 118;
  await pollArriving(g, NAV_ROUTE);
  assert.equal(g.all.length, 4);
});

test("arrival presets: a destination reached before in the sim's flight is preset anew after turnarounds, as the next flight's", async () => {
  // NAV_ROUTE back from EDBB to EDAA.
  const back = Object.assign({}, NAV_ROUTE, {
    id: "back",
    points: NAV_ROUTE.points.slice().reverse(),
  });
  const g = await arriving(7.6);
  g.later = (sec) => {
    g.sim["E:ZULU TIME"] = (g.sim["E:ZULU TIME"] || 36000) + sec;
  };
  const arrivals = () =>
    g.scope.logged.log.filter((l) =>
      l.startsWith("[SkyDemonConnect] cockpit set-up: Arrival EDBB"),
    ).length;
  g.sim["PLANE LONGITUDE"] = 7.7;
  g.later(60);
  await pollArriving(g, NAV_ROUTE);
  assert.equal(arrivals(), 1);
  /** Lands at lon and turns around there, serving route. */
  const turnAround = async (route, lon) => {
    await landAt(g, route, lon);
    g.sim["GROUND VELOCITY"] = 20;
    g.later(3);
    await pollFor(g, route);
    await standOnBlocks(g, route);
    await engineOff(g, route);
    for (let i = 0; i < 2; i++) {
      g.later(3);
      await pollFor(g, route);
    }
    assert.equal(g.p.setupFlew(), false);
  };
  await turnAround(NAV_ROUTE, 8);
  await flyAlong(g, back, [7.8, 7.5, 7.2]);
  await turnAround(back, 7);
  // EDAA to EDBB again: EDBB preset again.
  await flyAlong(g, NAV_ROUTE, [7.2, 7.5, 7.7]);
  await pollArriving(g, NAV_ROUTE);
  assert.equal(arrivals(), 2);
});

test("arrival presets: a frequency the COM radios hold already, active or standby, is left out, said so", async () => {
  for (const [values, keys, line, mfd, logged] of [
    // Handed to the Approach: COM1's standby stays the pilot's.
    [
      { "COM ACTIVE FREQUENCY:1": 120.855, "COM STANDBY FREQUENCY:1": 124.5 },
      [["K:COM2_STBY_RADIO_SET_HZ", 126405000]],
      "Arrival EDBB: Approach 120.855 on COM1 already, COM2 standby arrival ATIS 126.405",
      "Arrival EDBB: STBY ATIS 126.405, TUNED APP 120.855",
    ],
    // On the other radio, the ATIS on COM1's standby; a 25 kHz radio's
    // 120.850 tunes the channel 120.855, said as it shows it.
    [
      { "COM ACTIVE FREQUENCY:2": 120.85, "COM STANDBY FREQUENCY:1": 126.405 },
      [],
      "Arrival EDBB: Approach 120.855 on COM2 already (as 120.850), arrival ATIS 126.405 on COM1 standby already",
      "Arrival EDBB: TUNED APP 120.855, ATIS 126.405",
    ],
    // The Approach on COM2's standby: kept, the ATIS on COM1's instead.
    [
      { "COM STANDBY FREQUENCY:2": 120.855 },
      [["K:COM_STBY_RADIO_SET_HZ", 126405000]],
      "Arrival EDBB: Approach 120.855 on COM2 standby already, COM1 standby arrival ATIS 126.405",
      "Arrival EDBB: STBY ATIS 126.405, TUNED APP 120.855",
    ],
    // The ATIS on COM1's standby: kept, the Approach on COM2's instead,
    // also where COM2's active has it too, said as the active.
    [
      { "COM STANDBY FREQUENCY:1": 126.405 },
      [["K:COM2_STBY_RADIO_SET_HZ", 120855000]],
      "Arrival EDBB: COM2 standby Approach 120.855, arrival ATIS 126.405 on COM1 standby already",
      "Arrival EDBB: STBY APP 120.855, TUNED ATIS 126.405",
    ],
    [
      { "COM ACTIVE FREQUENCY:2": 126.405, "COM STANDBY FREQUENCY:1": 126.405 },
      [["K:COM2_STBY_RADIO_SET_HZ", 120855000]],
      "Arrival EDBB: COM2 standby Approach 120.855, arrival ATIS 126.405 on COM2 already",
      "Arrival EDBB: STBY APP 120.855, TUNED ATIS 126.405",
    ],
    // Both standbys hold the ATIS: the Approach has none to go on.
    [
      {
        "COM STANDBY FREQUENCY:1": 126.405,
        "COM STANDBY FREQUENCY:2": 126.405,
      },
      [],
      "Arrival EDBB: arrival ATIS 126.405 on COM1 standby already",
      "Arrival EDBB: TUNED ATIS 126.405",
      "COM1 standby not preset with Approach 120.855: it holds the arrival ATIS 126.405",
    ],
    // Not of a radio the aircraft lacks, nor an unpowered one's values.
    [
      { "COM AVAILABLE:2": 0, "COM ACTIVE FREQUENCY:2": 120.855 },
      [["K:COM_STBY_RADIO_SET_HZ", 120855000]],
      "Arrival EDBB: COM1 standby Approach 120.855",
      "Arrival EDBB: STBY APP 120.855",
    ],
    [
      { "COM ACTIVE FREQUENCY:1": NaN, "COM STANDBY FREQUENCY:2": 0 },
      [
        ["K:COM_STBY_RADIO_SET_HZ", 120855000],
        ["K:COM2_STBY_RADIO_SET_HZ", 126405000],
      ],
      EDBB_LINE,
      "Arrival EDBB: STBY APP 120.855, ATIS 126.405",
    ],
  ]) {
    const g = await arriving(7.7, null, values);
    g.fms.facLoader.getMetar = () => Promise.resolve(null);
    await pollArriving(g, NAV_ROUTE);
    assert.deepEqual(standbys(g), keys, line);
    assert.equal(g.p.setup.state, line);
    assert.equal(g.scope.screen.textContent, "SkyDemonConnect: " + mfd);
    assert.equal(g.scope.screen.style.borderColor, "#00ffff");
    if (logged) {
      assert.ok(
        g.scope.logged.log.some((l) => l.endsWith(": " + logged)),
        logged,
      );
    }
  }
  // Without COM2, the ATIS the pilot put on COM1's standby stays.
  const single = await arriving(7.7, null, {
    "COM AVAILABLE:2": 0,
    "COM STANDBY FREQUENCY:1": 126.405,
  });
  await pollArriving(single, NAV_ROUTE);
  assert.deepEqual(single.all, []);
  assert.match(
    single.scope.logged.log.join("\n"),
    /COM1 standby not preset with Approach 120\.855: it holds the arrival ATIS 126\.405/,
  );
  // The ATIS on the call's frequency: once.
  const same = await arriving(7.7, [
    { type: 1, freqMHz: 118.1, name: "ATIS" },
    { type: 6, freqMHz: 118.1, name: "TOWER" },
  ]);
  await pollArriving(same, NAV_ROUTE);
  assert.deepEqual(standbys(same), [["K:COM_STBY_RADIO_SET_HZ", 118100000]]);
  assert.equal(same.p.setup.state, "Arrival EDBB: COM1 standby Tower 118.100");
  // With the QNH on the MFD, those tuned already lose their frequency
  // first.
  const mfd = await arriving(7.7, null, { "COM ACTIVE FREQUENCY:1": 120.855 });
  mfd.fms.facLoader.getMetar = () => Promise.resolve({ altimeterQ: 1012 });
  await pollArriving(mfd, NAV_ROUTE);
  assert.equal(
    mfd.scope.screen.textContent,
    "SkyDemonConnect: Arrival EDBB: STBY ATIS 126.405, TUNED APP 120.855, QNH 1012",
  );
  // Both held already, with the QNH: said, and once a destination.
  const g = await arriving(7.7, null, {
    "COM ACTIVE FREQUENCY:1": 120.855,
    "COM ACTIVE FREQUENCY:2": 126.405,
  });
  g.fms.facLoader.getMetar = () => Promise.resolve({ altimeterQ: 1012 });
  await pollArriving(g, NAV_ROUTE);
  assert.deepEqual(g.all, []);
  assert.equal(
    g.p.setup.state,
    "Arrival EDBB: Approach 120.855 on COM1 already, arrival ATIS 126.405 on COM2 already, QNH 1012",
  );
  g.sim["COM ACTIVE FREQUENCY:1"] = 118;
  await pollArriving(g, NAV_ROUTE);
  assert.deepEqual(g.all, []);
});

test("arrival presets: not right after takeoff, only nearer the destination than the departure, never on a circuit", async () => {
  // A route of 19 NM, from EDAA to EDBB at 7.5° E: within 30 NM of EDBB
  // from the takeoff on, preset only past half way.
  const short = Object.assign({}, NAV_ROUTE, {
    points: [NAV_ROUTE.points[0], NAV_ROUTE.points[1]].concat([
      Object.assign({}, NAV_ROUTE.points[4], { lon: 7.5 }),
    ]),
  });
  const edbb = Object.assign(fac("A", "EDBB", 50, 7.5), {
    frequencies: EDBB_FREQS,
  });
  const g = await arriving(7.05, null, {}, { facilities: [EDAA, edbb, INN] });
  await pollArriving(g, short);
  g.sim["PLANE LONGITUDE"] = 7.24;
  await pollArriving(g, short);
  assert.deepEqual(g.all, []);
  g.sim["PLANE LONGITUDE"] = 7.3;
  await pollArriving(g, short);
  assert.equal(standbys(g).length, 2);
  assert.equal(g.p.setup.state, EDBB_LINE);

  // A circuit, back to EDAA, within 1 NM of where it started: never, also
  // back near the field, nearer its end than its start.
  const circuit = Object.assign({}, NAV_ROUTE, {
    points: NAV_ROUTE.points
      .slice(0, 2)
      .concat([Object.assign({}, NAV_ROUTE.points[0], { lat: 50.005 })]),
  });
  const c = await arriving(7.2, null, {}, { facilities: [EDAA, INN] });
  for (const [lat, lon] of [
    [50, 7.2],
    [50, 7.05],
    [50.01, 7],
  ]) {
    c.sim["PLANE LATITUDE"] = lat;
    c.sim["PLANE LONGITUDE"] = lon;
    await pollArriving(c, circuit);
  }
  assert.deepEqual(c.all, []);
});

test("arrival presets: not on the ground, nor with the set-up off, nor to a destination no aerodrome", async () => {
  const ground = await arriving(7.7, null, {
    "SIM ON GROUND": 1,
    "GROUND VELOCITY": 0,
  });
  await pollArriving(ground, NAV_ROUTE);
  assert.deepEqual(standbys(ground), []);

  // Off: nothing, preset once turned on.
  const off = await arriving(7.7);
  await pollArriving(
    off,
    Object.assign({}, NAV_ROUTE, { cockpitSetup: false }),
  );
  assert.deepEqual(off.all, []);
  await pollArriving(off, NAV_ROUTE);
  assert.equal(standbys(off).length, 2);

  const field = await arriving(7.7);
  await pollArriving(
    field,
    Object.assign({}, NAV_ROUTE, {
      points: NAV_ROUTE.points.map((p, i) =>
        i === 4 ? Object.assign({}, p, { aerodrome: false }) : p,
      ),
    }),
  );
  assert.deepEqual(field.all, []);
});

test("arrival presets: COM1's standby to the Approach, else the Tower, CTAF or Unicom; COM2's to the ATIS for arrivals", async () => {
  const atis = (mhz, name) => ({ type: 1, freqMHz: mhz, name });
  for (const [frequencies, com1, com2] of [
    // The arrival ATIS first, also after one for departures.
    [EDBB_FREQS, ["Approach", 120.855], ["arrival ATIS", 126.405]],
    // Tower without Approach; an ATIS of neither before a departure one.
    [
      [
        atis(126.03, "DEPARTURE ATIS"),
        atis(123.13, "ATIS"),
        { type: 6, freqMHz: 118.1, name: "TOWER" },
      ],
      ["Tower", 118.1],
      ["ATIS", 123.13],
    ],
    // The Tower before CTAF and Unicom, CTAF before Unicom.
    [
      [
        { type: 3, freqMHz: 122.7, name: "UNICOM" },
        { type: 4, freqMHz: 122.8, name: "CTAF" },
        { type: 6, freqMHz: 118.1, name: "TOWER" },
        atis(123.13, "ATIS"),
      ],
      ["Tower", 118.1],
      ["ATIS", 123.13],
    ],
    [
      [
        { type: 3, freqMHz: 122.7, name: "UNICOM" },
        { type: 4, freqMHz: 122.8, name: "CTAF" },
        atis(123.13, "ATIS"),
      ],
      ["CTAF", 122.8],
      ["ATIS", 123.13],
    ],
    // CTAF; the departure ATIS alone.
    [
      [atis(126.03, "ATIS DEP"), { type: 4, freqMHz: 122.8, name: "CTAF" }],
      ["CTAF", 122.8],
      ["departure ATIS", 126.03],
    ],
    // Unicom; one of both is for arrivals.
    [
      [
        atis(123.13, "ATIS"),
        atis(126.405, "ARR/DEP ATIS"),
        { type: 3, freqMHz: 122.7, name: "UNICOM" },
      ],
      ["Unicom", 122.7],
      ["arrival ATIS", 126.405],
    ],
    // A frequency listed twice, as at EDAQ, as its 8.33 kHz channel:
    // the Tower 135.150 beside the FSS OPPIN 135.155 is 135.155.
    [
      [
        { type: 11, freqMHz: 135.155, name: "OPPIN" },
        { type: 6, freqMHz: 135.15, name: "Oppin Info" },
        atis(123.13, "ATIS"),
      ],
      ["Tower", 135.155],
      ["ATIS", 123.13],
    ],
  ]) {
    const g = await arriving(7.7, frequencies);
    await pollArriving(g, NAV_ROUTE);
    assert.deepEqual(
      standbys(g),
      [
        ["K:COM_STBY_RADIO_SET_HZ", Math.round(com1[1] * 1e6)],
        ["K:COM2_STBY_RADIO_SET_HZ", Math.round(com2[1] * 1e6)],
      ],
      JSON.stringify(frequencies),
    );
    assert.equal(
      g.p.setup.state,
      "Arrival EDBB: COM1 standby " +
        com1[0] +
        " " +
        com1[1].toFixed(3) +
        ", COM2 standby " +
        com2[0] +
        " " +
        com2[1].toFixed(3),
    );
  }

  // No ATIS: COM1's alone, nothing on COM2, no guard.
  const none = await arriving(7.7, [
    { type: 6, freqMHz: 118.1, name: "TOWER" },
  ]);
  await pollArriving(none, NAV_ROUTE);
  assert.deepEqual(none.all, [["K:COM_STBY_RADIO_SET_HZ", 118100000]]);
  assert.equal(none.p.setup.state, "Arrival EDBB: COM1 standby Tower 118.100");
  assert.match(
    none.scope.logged.log.join("\n"),
    /COM2 standby not preset: no ATIS in the sim's airport data/,
  );

  // Without COM1: COM2's alone.
  const two = await arriving(7.7, null, { "COM AVAILABLE:1": 0 });
  await pollArriving(two, NAV_ROUTE);
  assert.deepEqual(two.all, [["K:COM2_STBY_RADIO_SET_HZ", 126405000]]);
  assert.match(
    two.scope.logged.log.join("\n"),
    /COM1 standby not preset: no COM1/,
  );

  // Without COM2: COM1's alone; without either frequency, nothing.
  const one = await arriving(7.7, null, { "COM AVAILABLE:2": 0 });
  await pollArriving(one, NAV_ROUTE);
  assert.deepEqual(one.all, [["K:COM_STBY_RADIO_SET_HZ", 120855000]]);
  const nothing = await arriving(7.7, []);
  await pollArriving(nothing, NAV_ROUTE);
  assert.deepEqual(nothing.all, []);
  assert.equal(nothing.p.setup.state, "");
  assert.match(nothing.scope.logged.log.join("\n"), /EDBB: nothing to preset/);

  // Without either frequency but with a METAR: the QNH alone.
  const qnh = await arriving(7.7, []);
  qnh.fms.facLoader.getMetar = () => Promise.resolve({ altimeterQ: 1012 });
  await pollArriving(qnh, NAV_ROUTE);
  assert.deepEqual(qnh.all, []);
  assert.equal(qnh.p.setup.state, "Arrival EDBB: QNH 1012");
  assert.equal(
    qnh.scope.screen.textContent,
    "SkyDemonConnect: Arrival EDBB: QNH 1012",
  );
});

test("arrival presets: a VFR route's to the field's own station before the Approach where it has neither Tower nor Ground; COM2's to the AWOS or ASOS without an ATIS", async () => {
  const APP = { type: 8, freqMHz: 125.1, name: "APPROACH" };
  const CTAF = { type: 4, freqMHz: 122.8, name: "CTAF" };
  const MULTI = { type: 2, freqMHz: 122.9, name: "MULTICOM" };
  const AWOS = { type: 12, freqMHz: 118.325, name: "AWOS" };
  const ASOS = { type: 13, freqMHz: 119.275, name: "ASOS" };
  for (const [frequencies, vfr, state] of [
    [[APP, CTAF], true, "COM1 standby CTAF 122.800"],
    [[APP, CTAF], false, "COM1 standby Approach 125.100"],
    [
      [APP, CTAF, { type: 5, freqMHz: 121.9, name: "GROUND" }],
      true,
      "COM1 standby Approach 125.100",
    ],
    [
      [APP, CTAF, { type: 6, freqMHz: 118.1, name: "TOWER" }],
      true,
      "COM1 standby Approach 125.100",
    ],
    [[APP], true, "COM1 standby Approach 125.100"],
    [[MULTI], false, "COM1 standby Multicom 122.900"],
    // The field's own, not a FIS listed before it, as the set-up there.
    [
      [
        { type: 3, freqMHz: 126.3, name: "POZNAN INFORMATION" },
        { type: 3, freqMHz: 123.5, name: "XYZ RADIO" },
      ],
      true,
      "COM1 standby Unicom 123.500",
    ],
    [
      [MULTI, ASOS, AWOS],
      true,
      "COM1 standby Multicom 122.900, COM2 standby AWOS 118.325",
    ],
    [
      [CTAF, ASOS],
      true,
      "COM1 standby CTAF 122.800, COM2 standby ASOS 119.275",
    ],
    [
      [CTAF, AWOS, { type: 1, freqMHz: 126.03, name: "ATIS" }],
      true,
      "COM1 standby CTAF 122.800, COM2 standby ATIS 126.030",
    ],
  ]) {
    const g = await arriving(7.7, frequencies);
    await pollArriving(g, Object.assign({}, NAV_ROUTE, { vfr }));
    assert.equal(
      g.p.setup.state,
      "Arrival EDBB: " + state,
      JSON.stringify([frequencies, vfr]),
    );
  }
  // One on the call's frequency isn't preset again.
  const one = await arriving(7.7, [
    CTAF,
    Object.assign({}, AWOS, { freqMHz: 122.8 }),
  ]);
  await pollArriving(one, NAV_ROUTE);
  assert.match(
    one.scope.logged.log.join("\n"),
    /COM2 standby not preset: the AWOS is on the call's frequency/,
  );
});

test("arrival presets: COM1's standby to the destination's own FSS, named after it, where it has no Tower, CTAF or Unicom", async () => {
  // EDBB as the sim's facility names it, of frequencies.
  const named = (frequencies) =>
    arriving(7.7, null, undefined, {
      facilities: [
        EDAA,
        Object.assign(fac("A", "EDBB", 50, 8), {
          name: "KEMPTEN-DURACH",
          city: "Kempten",
          frequencies,
        }),
        INN,
        DR,
        LEG,
      ],
    });
  const KEMPTEN = { type: 11, freqMHz: 124.005, name: "KEMPTEN" };
  const APPROACH = { type: 8, freqMHz: 120.4, name: "APPROACH" };
  const g = await named([KEMPTEN]);
  await pollArriving(g, NAV_ROUTE);
  assert.deepEqual(standbys(g), [["K:COM_STBY_RADIO_SET_HZ", 124005000]]);
  assert.equal(g.p.setup.state, "Arrival EDBB: COM1 standby Radio 124.005");
  assert.equal(
    g.scope.screen.textContent,
    "SkyDemonConnect: Arrival EDBB: STBY RADIO 124.005",
  );

  // Before the Approach, but on an IFR route; a CTAF before it, and it
  // before a Multicom; one of another name is a FIS, called where nothing
  // else is.
  for (const [frequencies, want, vfr] of [
    [
      [KEMPTEN, APPROACH],
      ["K:COM_STBY_RADIO_SET_HZ", 124005000],
    ],
    [[KEMPTEN, APPROACH], ["K:COM_STBY_RADIO_SET_HZ", 120400000], false],
    [
      [{ type: 2, freqMHz: 122.9, name: "MULTICOM" }, KEMPTEN],
      ["K:COM_STBY_RADIO_SET_HZ", 124005000],
    ],
    [
      [KEMPTEN, { type: 4, freqMHz: 122.8, name: "CTAF" }],
      ["K:COM_STBY_RADIO_SET_HZ", 122800000],
    ],
    [
      [{ type: 3, freqMHz: 128.95, name: "LANGEN INFORMATION" }, KEMPTEN],
      ["K:COM_STBY_RADIO_SET_HZ", 124005000],
    ],
    [
      [{ type: 11, freqMHz: 128.95, name: "LANGEN INFORMATION" }],
      ["K:COM_STBY_RADIO_SET_HZ", 128950000],
    ],
  ]) {
    const a = await named(frequencies);
    await pollArriving(a, Object.assign({}, NAV_ROUTE, { vfr: vfr !== false }));
    assert.deepEqual(
      standbys(a),
      want ? [want] : [],
      JSON.stringify(frequencies),
    );
  }
  const fis = await named([
    { type: 11, freqMHz: 128.95, name: "LANGEN INFORMATION" },
  ]);
  await pollArriving(fis, NAV_ROUTE);
  assert.equal(
    fis.p.setup.state,
    "Arrival EDBB: COM1 standby FIS 128.950 of the sim's airport data",
  );
  const none = await named([{ type: 1, freqMHz: 123.13, name: "ATIS" }]);
  await pollArriving(none, NAV_ROUTE);
  assert.match(
    none.scope.logged.log.join("\n"),
    /COM1 standby not preset: no Approach, Tower, CTAF, Unicom, Multicom or FIS in the sim's airport data, nor openAIP's FIS/,
  );
});

/**
 * pollArriving, with SkyDemonConnect answering a request of its FIS with
 * fis, its JSON, null for a 404, or rejecting it as fis, an Error; the
 * URLs of those asked go to asked.
 */
async function pollWithFis(g, route, fis, asked) {
  g.net.fetch = (url) => {
    if (!String(url).startsWith("http://127.0.0.1:49080/fis?")) {
      return Promise.resolve(answer(route));
    }
    asked.push(String(url));
    return fis instanceof Error
      ? Promise.reject(fis)
      : Promise.resolve(answer(fis));
  };
  await g.p.pollOnce();
  await g.p.loads;
  for (let i = 0; i < 7; i++) {
    await settle();
  }
}

// How the set-up's line names openAIP's FIS, with its credit.
const OPENAIP_CREDIT = "of openAIP (www.openaip.net), CC BY-NC 4.0";

// openAIP's FIS as SkyDemonConnect answers it, at EDMK.
const MUENCHEN_FIS = {
  mhz: 126.95,
  name: "MUENCHEN INFORMATION",
  sector: "FIS MUENCHEN",
};

test("cockpit set-up: openAIP's FIS on COM1's standby where the field's own data in the sim has none", async () => {
  // As EDMK: its FSS KEMPTEN, its Radio, alone.
  const field = (frequencies) =>
    [
      Object.assign(fac("A", "EDAA", 50, 7), {
        name: "KEMPTEN-DURACH",
        city: "Kempten",
        frequencies,
      }),
    ].concat(NAV_FACILITIES.slice(1));
  const KEMPTEN = { type: 11, freqMHz: 124.005, name: "KEMPTEN" };
  const LANGEN = { type: 11, freqMHz: 128.95, name: "LANGEN INFORMATION" };
  const APP = { type: 8, freqMHz: 120.4, name: "APPROACH" };
  const com1 = (g) =>
    setupLines(g).filter(
      (l) => l.startsWith("COM1") && !l.includes(" receive "),
    );
  const radio = "COM1 Radio 124.005: EDAA's KEMPTEN, of the sim's airport data";

  const asked = [];
  const g = await withCockpit({}, { facilities: field([KEMPTEN]) });
  await pollWithFis(g, NAV_ROUTE, MUENCHEN_FIS, asked);
  assert.deepEqual(com1(g), [
    radio,
    "COM1 standby FIS 126.950: MUENCHEN INFORMATION, " + OPENAIP_CREDIT,
  ]);
  assert.deepEqual(
    g.all.filter(([event]) => /^K:COM_/.test(event)),
    [
      ["K:COM_RADIO_SET_HZ", 124005000],
      ["K:COM_STBY_RADIO_SET_HZ", 126950000],
    ],
  );
  // By the airport's position and code, once.
  assert.equal(asked.length, 1);
  assert.match(
    asked[0],
    /^http:\/\/127\.0\.0\.1:49080\/fis\?lat=50\.00000&lon=7\.00000&icao=EDAA&nonce=/,
  );
  assert.ok(
    g.scope.logged.log.includes(
      "[SkyDemonConnect] FIS of EDAA of openAIP: 126.950 MUENCHEN INFORMATION",
    ),
  );
  assert.deepEqual(unknownKeys(g), []);

  // Without a name, the sector's.
  const sector = await withCockpit({}, { facilities: field([KEMPTEN]) });
  await pollWithFis(
    sector,
    NAV_ROUTE,
    { mhz: 126.95, sector: "FIS MUENCHEN" },
    [],
  );
  assert.deepEqual(
    com1(sector)[1],
    "COM1 standby FIS 126.950: FIS MUENCHEN, " + OPENAIP_CREDIT,
  );

  // The sim's own FIS first: openAIP isn't asked.
  const own = [];
  const sim = await withCockpit({}, { facilities: field([KEMPTEN, LANGEN]) });
  await pollWithFis(sim, NAV_ROUTE, MUENCHEN_FIS, own);
  assert.deepEqual(com1(sim), [
    radio,
    "COM1 standby FIS 128.950: EDAA's LANGEN INFORMATION, of the sim's airport data",
  ]);
  assert.deepEqual(own, []);

  // An IFR route's radar first: openAIP isn't asked either, where it
  // wouldn't go on standby.
  const ifr = [];
  const radar = await withCockpit({}, { facilities: field([KEMPTEN, APP]) });
  await pollWithFis(
    radar,
    Object.assign({}, NAV_ROUTE, { vfr: false }),
    MUENCHEN_FIS,
    ifr,
  );
  assert.deepEqual(com1(radar), [
    radio,
    "COM1 standby Approach 120.400: EDAA's, of the sim's airport data",
  ]);
  assert.deepEqual(ifr, []);
  // A VFR route's FIS before the radar.
  const vfr = await withCockpit({}, { facilities: field([KEMPTEN, APP]) });
  await pollWithFis(vfr, NAV_ROUTE, MUENCHEN_FIS, []);
  assert.deepEqual(
    com1(vfr)[1],
    "COM1 standby FIS 126.950: MUENCHEN INFORMATION, " + OPENAIP_CREDIT,
  );

  // Without openAIP, as without a key, from an older SkyDemonConnect, or
  // not answering: as without it, why logged.
  for (const [fis, why] of [
    [{ reason: "no openAIP API key" }, "none, no openAIP API key"],
    [null, "none, HTTP 404"],
    [{ mhz: 99.5 }, "none, none told"],
    [new Error("down"), "none, down"],
  ]) {
    const off = await withCockpit({}, { facilities: field([KEMPTEN]) });
    await pollWithFis(off, NAV_ROUTE, fis, []);
    assert.deepEqual(com1(off), [radio], JSON.stringify(fis));
    assert.ok(
      off.scope.logged.log.includes(
        "[SkyDemonConnect] FIS of EDAA of openAIP: " + why,
      ),
      why,
    );
  }

  // Never the active's frequency on standby too.
  const same = await withCockpit({}, { facilities: field([KEMPTEN]) });
  await pollWithFis(same, NAV_ROUTE, { mhz: 124.005, name: "KEMPTEN" }, []);
  assert.deepEqual(com1(same), [radio]);

  // A field's own station named INFORMATION, as a UK AFIS, its only FIS
  // in the sim's data: on the active, so openAIP's goes on standby.
  const afis = [];
  const uk = await withCockpit(
    {},
    {
      facilities: [
        Object.assign(fac("A", "EDAA", 50, 7), {
          name: "WELLESBOURNE MOUNTFORD",
          frequencies: [
            { type: 3, freqMHz: 123.5, name: "WELLESBOURNE INFORMATION" },
          ],
        }),
      ].concat(NAV_FACILITIES.slice(1)),
    },
  );
  await pollWithFis(
    uk,
    NAV_ROUTE,
    { mhz: 124.6, name: "LONDON INFORMATION" },
    afis,
  );
  assert.equal(afis.length, 1);
  assert.deepEqual(
    com1(uk)[1],
    "COM1 standby FIS 124.600: LONDON INFORMATION, " + OPENAIP_CREDIT,
  );

  // Without COM1: not asked.
  const none = [];
  const noCom1 = await withCockpit(
    { "COM AVAILABLE:1": 0 },
    { facilities: field([KEMPTEN]) },
  );
  await pollWithFis(noCom1, NAV_ROUTE, MUENCHEN_FIS, none);
  assert.deepEqual(none, []);
});

test("CockpitSetup.withFis: asked once for a set-up, also when looked up again", async () => {
  const { CockpitSetup } = plugin(FULL_COCKPIT);
  const setup = new CockpitSetup();
  const asked = [];
  setup.fisAt = (fac) => {
    asked.push(fac);
    return Promise.resolve(null);
  };
  const departure = Object.assign(fac("A", "EDAA", 50, 7), {
    frequencies: [{ type: 11, freqMHz: 124.005, name: "KEMPTEN" }],
    name: "KEMPTEN-DURACH",
  });
  const w = await setup.withFis({ route: NAV_ROUTE, departure, fixes: [] });
  assert.equal(w.fis, null);
  assert.equal(await setup.withFis(w), w);
  assert.equal(asked.length, 1);
});

test("openaipFis: none without an answer within FIS_MS", async () => {
  const net = {};
  const waits = [];
  const { openaipFis, logged } = plugin({}, net, undefined, undefined, {
    setTimeout: (fn, ms) => {
      waits.push(ms);
      if (ms === 8000) {
        fn();
      }
      return 0;
    },
  });
  net.fetch = () => new Promise(() => {});
  assert.equal(await openaipFis(fac("A", "EDAA", 50, 7)), null);
  assert.ok(waits.includes(8000), JSON.stringify(waits));
  assert.ok(
    logged.log.includes(
      "[SkyDemonConnect] FIS of EDAA of openAIP: none, no answer in 8 s",
    ),
  );
});

test("openaipFis: an answer without SkyDemonConnect's proof isn't taken", async () => {
  const net = {};
  const { openaipFis, logged } = plugin(
    {},
    net,
    undefined,
    undefined,
    {},
    TOKEN,
  );
  const edaa = fac("A", "EDAA", 50, 7);
  net.fetch = () => Promise.resolve(answer(MUENCHEN_FIS));
  assert.equal(await openaipFis(edaa), null);
  assert.ok(
    logged.log.includes(
      "[SkyDemonConnect] FIS of EDAA of openAIP: none, HTTP 200 without SkyDemonConnect's proof",
    ),
  );
  net.fetch = provenBy(TOKEN, answer(MUENCHEN_FIS));
  assert.deepEqual(plain(await openaipFis(edaa)), {
    mhz: 126.95,
    what: "FIS",
    part: "",
    name: "MUENCHEN INFORMATION",
    from: "openAIP",
  });
});

test("arrival presets: openAIP's FIS on COM1's standby where the destination's data has nothing to call", async () => {
  const atis = { type: 1, freqMHz: 126.405, name: "ATIS" };
  const asked = [];
  const g = await arriving(7.7, [atis]);
  await pollWithFis(g, NAV_ROUTE, MUENCHEN_FIS, asked);
  assert.deepEqual(standbys(g), [
    ["K:COM_STBY_RADIO_SET_HZ", 126950000],
    ["K:COM2_STBY_RADIO_SET_HZ", 126405000],
  ]);
  assert.equal(
    g.p.setup.state,
    "Arrival EDBB: COM1 standby FIS 126.950 of openAIP (www.openaip.net, CC BY-NC 4.0), COM2 standby ATIS 126.405",
  );
  assert.equal(asked.length, 1);
  assert.match(asked[0], /\/fis\?lat=50\.00000&lon=8\.00000&icao=EDBB&/);

  // One to call: openAIP isn't asked.
  const call = [];
  const tower = await arriving(7.7, [
    { type: 6, freqMHz: 118.1, name: "TOWER" },
  ]);
  await pollWithFis(tower, NAV_ROUTE, MUENCHEN_FIS, call);
  assert.deepEqual(standbys(tower), [["K:COM_STBY_RADIO_SET_HZ", 118100000]]);
  assert.deepEqual(call, []);

  // Without openAIP, nothing on COM1, as said.
  const off = await arriving(7.7, [atis]);
  await pollWithFis(off, NAV_ROUTE, { reason: "no openAIP API key" }, []);
  assert.deepEqual(standbys(off), [["K:COM2_STBY_RADIO_SET_HZ", 126405000]]);
  assert.match(
    off.scope.logged.log.join("\n"),
    /COM1 standby not preset: no Approach, Tower, CTAF, Unicom, Multicom or FIS in the sim's airport data, nor openAIP's FIS/,
  );

  // On COM1 already, the pilot's on the FIS: said so, not set.
  const on = await arriving(7.7, [atis], { "COM ACTIVE FREQUENCY:1": 126.95 });
  await pollWithFis(on, NAV_ROUTE, MUENCHEN_FIS, []);
  assert.deepEqual(standbys(on), [["K:COM2_STBY_RADIO_SET_HZ", 126405000]]);
  assert.equal(
    on.p.setup.state,
    "Arrival EDBB: FIS 126.950 of openAIP (www.openaip.net, CC BY-NC 4.0) on COM1 already, COM2 standby ATIS 126.405",
  );

  // COM1's standby holding the ATIS, without a COM2 for it: not
  // preset, said with openAIP's credit.
  const held = await arriving(7.7, [atis], {
    "COM STANDBY FREQUENCY:1": 126.405,
    "COM AVAILABLE:2": 0,
  });
  await pollWithFis(held, NAV_ROUTE, MUENCHEN_FIS, []);
  assert.deepEqual(standbys(held), []);
  assert.match(
    held.scope.logged.log.join("\n"),
    /COM1 standby not preset with FIS 126\.950 of openAIP \(www\.openaip\.net, CC BY-NC 4\.0\): it holds the ATIS 126\.405/,
  );

  // Without COM1, openAIP isn't asked.
  const noCom1 = [];
  const two = await arriving(7.7, [atis], { "COM AVAILABLE:1": 0 });
  await pollWithFis(two, NAV_ROUTE, MUENCHEN_FIS, noCom1);
  assert.deepEqual(noCom1, []);
  assert.deepEqual(standbys(two), [["K:COM2_STBY_RADIO_SET_HZ", 126405000]]);
});

test("arrival presets: the destination's QNH of the sim's METAR, if any, told, never set", async () => {
  for (const [metar, qnh] of [
    // Rounded down, as the set-up's.
    [{ altimeterQ: 1012.6 }, " QNH 1012"],
    // In inHg only: 1013.55 hPa.
    [{ altimeterA: 29.93 }, " QNH 1013"],
    [{}, ""],
    [undefined, ""],
  ]) {
    const g = await arriving(7.7);
    const asked = [];
    g.fms.facLoader.getMetar = (airport) => {
      asked.push(g.scope.ident(airport));
      return Promise.resolve(metar);
    };
    await pollArriving(g, NAV_ROUTE);
    assert.deepEqual(asked, ["EDBB"]);
    assert.equal(g.p.setup.state, EDBB_LINE + (qnh ? "," + qnh : ""));
    assert.equal(
      g.scope.screen.textContent,
      "SkyDemonConnect: Arrival EDBB: STBY APP 120.855, ATIS 126.405" +
        (qnh ? "," + qnh : ""),
    );
    assert.equal(g.sim["KOHLSMAN SETTING MB:1"], undefined);
    assert.equal(standbys(g).length, 2);
  }
  // At a field that gives it in inHg, in inHg, as at the start.
  const { metarQnh, inHgAt } = (await arriving(7.7)).scope;
  for (const [metar, qnh] of [
    [{ altimeterA: 29.93, altimeterQ: 1014 }, "29.93"],
    [{ altimeterA: 30.1 }, "30.10"],
    [{ altimeterQ: 1013.25 }, "29.92"],
    [{ altimeterQ: 0, altimeterA: 0 }, ""],
    [null, ""],
  ]) {
    assert.equal(metarQnh(metar, true), qnh);
  }
  assert.equal(inHgAt("KSFO", null, { lat: 37.6, lon: -122.4 }), true);
  assert.equal(inHgAt("EDDK", null, { lat: 50.9, lon: 7.1 }), false);
  const us = await arriving(7.7, null, null, {
    facilities: [
      EDAA,
      Object.assign(fac("A", "KBBB", 50, 8), { frequencies: EDBB_FREQS }),
    ],
  });
  us.fms.facLoader.getMetar = () => Promise.resolve({ altimeterQ: 1013.4 });
  await pollArriving(
    us,
    Object.assign({}, NAV_ROUTE, {
      points: NAV_ROUTE.points.map((p) =>
        p.ident === "EDBB" ? Object.assign({}, p, { ident: "KBBB" }) : p,
      ),
    }),
  );
  assert.match(us.p.setup.state, /^Arrival KBBB: .*, QNH 29\.92$/);
  // A METAR that fails: without.
  const g = await arriving(7.7);
  g.fms.facLoader.getMetar = () => Promise.reject(new Error("no weather"));
  await pollArriving(g, NAV_ROUTE);
  assert.equal(g.p.setup.state, EDBB_LINE);
  assert.match(g.scope.logged.error.join("\n"), /no METAR of EDBB: no weather/);
});

test("arrival presets: read back, one not taken said so, not set again", async () => {
  const g = await arriving(
    7.7,
    null,
    {},
    {
      ignores: ["K:COM2_STBY_RADIO_SET_HZ"],
    },
  );
  await pollArriving(g, NAV_ROUTE);
  const line =
    "Arrival EDBB: COM1 standby Approach 120.855, COM2 standby arrival ATIS 126.405 not taken by this aircraft";
  assert.equal(g.p.setup.state, line);
  assert.equal(
    g.scope.screen.textContent,
    "SkyDemonConnect: Arrival EDBB: STBY APP 120.855; not taken: COM2 STBY",
  );
  // As a warning.
  assert.equal(g.scope.screen.style.borderColor, "#ffff00");
  assert.match(
    g.scope.logged.error.join("\n"),
    /COM2 standby arrival ATIS 126.405 not taken/,
  );
  await pollArriving(g, NAV_ROUTE);
  assert.equal(standbys(g).length, 2);

  // Changed meanwhile, e.g. by the pilot: said so, but taken, as the
  // set-up counts it.
  const meanwhile = await arriving(7.7);
  firstSet(meanwhile.sim, "K:COM2_STBY_RADIO_SET_HZ", () => {
    meanwhile.sim["COM STANDBY FREQUENCY:2"] = 121.9;
  });
  await pollArriving(meanwhile, NAV_ROUTE);
  assert.equal(
    meanwhile.p.setup.state,
    "Arrival EDBB: COM1 standby Approach 120.855, COM2 standby arrival ATIS 126.405: changed to 121.900 meanwhile",
  );
  assert.equal(
    meanwhile.scope.screen.textContent,
    "SkyDemonConnect: Arrival EDBB: STBY APP 120.855",
  );
  assert.equal(meanwhile.scope.screen.style.borderColor, "#00ffff");
});

test("arrival presets: read back 2 s after they were set, said then", async () => {
  let readBack = null;
  const g = await arriving(
    7.7,
    null,
    {},
    {
      clock: {
        setTimeout: (fn, ms) => {
          if (ms === 2000) {
            readBack = fn;
          }
          return null;
        },
        clearTimeout: () => {},
      },
    },
  );
  await pollArriving(g, NAV_ROUTE);
  assert.equal(standbys(g).length, 2);
  assert.equal(g.p.setup.state, "");
  assert.ok(readBack);
  readBack();
  await settle();
  assert.equal(g.p.setup.state, EDBB_LINE);
  assert.equal(g.scope.screen.style.borderColor, "#00ffff");
});

test("arrival presets: sent once, also where a newer route to the same destination came during the read back", async () => {
  let readBack = () => {};
  const g = await arriving(
    7.7,
    null,
    {},
    {
      clock: {
        setTimeout: (fn, ms) => {
          if (ms === 2000) {
            readBack = fn;
          }
          return null;
        },
        clearTimeout: () => {},
      },
    },
  );
  await pollArriving(g, NAV_ROUTE);
  const again = Object.assign({}, NAV_ROUTE, { id: "n2", savedAt: 2 });
  await pollArriving(g, again);
  readBack();
  await settle();
  await pollArriving(g, again);
  await pollArriving(g, again);
  assert.equal(standbys(g).length, 2);
  assert.equal(g.p.setup.state, EDBB_LINE);
});

test("arrival presets: a search that fails is tried 3 times at most, none found once", async () => {
  // Every airport search fails.
  const g = await arriving(7);
  await pollArriving(g, NAV_ROUTE);
  const loader = g.fms.facLoader;
  const start = loader.startNearestSearchSession;
  loader.startNearestSearchSession = (search) =>
    start(search).then((session) => ({
      searchNearest: (...a) =>
        search === S.Airport
          ? Promise.reject(new Error("refused"))
          : session.searchNearest(...a),
    }));
  g.sim["PLANE LONGITUDE"] = 7.7;
  for (let i = 0; i < 5; i++) {
    await pollArriving(g, NAV_ROUTE);
  }
  const log = g.scope.logged.log.concat(g.scope.logged.error).join("\n");
  assert.equal(log.match(/: tried again/g).length, 2);
  assert.equal(log.match(/: not tried again after 3/g).length, 1);
  assert.deepEqual(g.all, []);

  // None found: once, not tried again.
  const none = await arriving(7.7, null, {}, { facilities: [EDAA, INN] });
  for (let i = 0; i < 3; i++) {
    await pollArriving(none, NAV_ROUTE);
  }
  const said = none.scope.logged.log.filter((l) =>
    l.includes("no airport at the route's destination in the sim"),
  );
  assert.equal(said.length, 1);
  assert.doesNotMatch(said[0], /tried again/);
});

test("arrival presets: after what the set-up did, also for a new destination of a route saved again in flight", async () => {
  const g = await arriving(7.7);
  g.p.setupDone =
    "Cockpit set: ALT 4500\nAutopilot altitude 4,500 ft: the route's first leg";
  await pollArriving(g, NAV_ROUTE);
  assert.equal(
    g.p.setupDone,
    "Cockpit set: ALT 4500\nAutopilot altitude 4,500 ft: the route's first leg\n" +
      EDBB_LINE,
  );
  assert.match(g.p.pollUrl(), /&setup=Cockpit.*Arrival%20EDBB/);

  // Saved again with another destination, EDCC, 13 NM on: preset once
  // the aircraft is within 30 NM of it, the line in place of EDBB's.
  const edcc = Object.assign(fac("A", "EDCC", 50, 8.3), {
    frequencies: [{ type: 6, freqMHz: 119.3, name: "TOWER" }],
  });
  g.fms.facLoader = facLoader([EDAA, edcc, INN, DR, LEG]);
  const again = Object.assign({}, NAV_ROUTE, {
    id: "n2",
    savedAt: NAV_ROUTE.savedAt + 60000,
    points: NAV_ROUTE.points.map((p, i) =>
      i === 4 ? Object.assign({}, p, { lon: 8.3 }) : p,
    ),
  });
  g.sim["PLANE LONGITUDE"] = 7.5;
  await pollArriving(g, again);
  assert.equal(standbys(g).length, 2);
  g.sim["PLANE LONGITUDE"] = 7.9;
  await pollArriving(g, again);
  assert.deepEqual(standbys(g).slice(2), [
    ["K:COM_STBY_RADIO_SET_HZ", 119300000],
  ]);
  assert.equal(
    g.p.setupDone.split("\n").slice(-1)[0],
    "Arrival EDCC: COM1 standby Tower 119.300",
  );
  assert.equal(g.p.setupDone.split("\n").length, 3);
  // The same destination again: not again.
  await pollArriving(
    g,
    Object.assign({}, again, { id: "n3", savedAt: again.savedAt + 1 }),
  );
  assert.equal(standbys(g).length, 3);
});

// NAV_ROUTE on to EDBB at 9° E, 77 NM long, and the sim's facilities of
// it: 30 NM, not the departure, decides from 8.1° E on, 34.7 NM out.
const FAR_ROUTE = Object.assign({}, NAV_ROUTE, {
  points: NAV_ROUTE.points.map((p, i) =>
    i === 4 ? Object.assign({}, p, { lon: 9 }) : p,
  ),
});
const FAR_FACILITIES = [
  EDAA,
  Object.assign(fac("A", "EDBB", 50, 9), { frequencies: EDBB_FREQS }),
  INN,
  DR,
  LEG,
];

test("arrival presets: within 30 NM of the destination, not before", async () => {
  // 31 NM out, nearer the destination than the departure: nothing.
  const g = await arriving(8.196, null, {}, { facilities: FAR_FACILITIES });
  await pollArriving(g, FAR_ROUTE);
  assert.deepEqual(g.all, []);
  // 29 NM out: preset.
  g.sim["PLANE LONGITUDE"] = 8.248;
  await pollArriving(g, FAR_ROUTE);
  assert.equal(standbys(g).length, 2);
  assert.equal(g.p.setup.state, EDBB_LINE);
});

/**
 * arriving's G1000 at 7.7° E whose sim's METAR, getMetar, waits the first
 * time for the returned release, with what to answer, and answers none
 * at once after.
 */
async function heldMetar() {
  const g = await arriving(7.7);
  let release = () => {};
  let asked = 0;
  g.fms.facLoader.getMetar = () =>
    asked++ > 0
      ? Promise.resolve(undefined)
      : new Promise((resolve) => {
          release = resolve;
        });
  return { g, release: (m) => release(m) };
}

test("arrival presets: not preset as the switch turned off, the aircraft landed, the flight was left or a newer route came during the lookups, but later", async () => {
  // Off meanwhile: nothing, preset at a later poll once on.
  const off = await heldMetar();
  await pollArriving(off.g, NAV_ROUTE);
  off.g.p.setup.on = false;
  off.release({ altimeterQ: 1012 });
  await pollArriving(
    off.g,
    Object.assign({}, NAV_ROUTE, { cockpitSetup: false }),
  );
  assert.deepEqual(off.g.all, []);
  assert.match(
    off.g.scope.logged.log.join("\n"),
    /not preset, the set-up is off: tried again/,
  );
  await pollArriving(off.g, NAV_ROUTE);
  assert.equal(standbys(off.g).length, 2);
  await pollArriving(off.g, NAV_ROUTE);
  assert.equal(standbys(off.g).length, 2);

  // Landed meanwhile: nothing, preset once in the air again.
  const landed = await heldMetar();
  await pollArriving(landed.g, NAV_ROUTE);
  landed.g.sim["SIM ON GROUND"] = 1;
  landed.release(undefined);
  await settle();
  await settle();
  assert.deepEqual(landed.g.all, []);
  landed.g.sim["SIM ON GROUND"] = 0;
  await pollArriving(landed.g, NAV_ROUTE);
  assert.equal(standbys(landed.g).length, 2);

  // The flight left meanwhile: nothing in it; the new one presets.
  const left = await heldMetar();
  await pollArriving(left.g, NAV_ROUTE);
  left.g.p.newFlight();
  left.release(undefined);
  await settle();
  await settle();
  assert.deepEqual(left.g.all, []);
  left.g.p.askFrom = 0;
  await pollArriving(left.g, NAV_ROUTE);
  assert.equal(standbys(left.g).length, 2);

  // A newer route to the same destination meanwhile: the older one's
  // lookup sets nothing, the newer presets once.
  const newer = await heldMetar();
  await pollArriving(newer.g, NAV_ROUTE);
  const again = Object.assign({}, NAV_ROUTE, { id: "n2", savedAt: 2 });
  await pollArriving(newer.g, again);
  newer.release(undefined);
  await settle();
  await settle();
  assert.deepEqual(newer.g.all, []);
  assert.match(
    newer.g.scope.logged.log.join("\n"),
    /not preset, the flight was left or a newer route came: tried again/,
  );
  await pollArriving(newer.g, again);
  await pollArriving(newer.g, again);
  assert.equal(standbys(newer.g).length, 2);
});

test("arrival presets: a METAR without an answer leaves the QNH out, a lookup without one tries again", async () => {
  // getMetar never answers: within 10 s, preset without the QNH.
  const g = await arriving(7.7, null, {}, { timers: [2000, 10000] });
  g.fms.facLoader.getMetar = () => new Promise(() => {});
  await pollArriving(g, NAV_ROUTE);
  assert.equal(g.p.setup.state, EDBB_LINE);
  assert.match(g.scope.logged.error.join("\n"), /no METAR of EDBB: no answer/);

  // The destination's search without an answer in 20 s: tried again at
  // a later poll, once the sim answered it late. Its time left is what
  // remains of the 20 s by the clock in whole seconds, a second less as
  // the machine is busy for a millisecond: fired too.
  const hung = await arriving(
    7,
    null,
    {},
    {
      clock: {
        setTimeout: (fn, ms) =>
          ms === 2000 || (ms > 15000 && ms <= 20000) ? setImmediate(fn) : null,
        clearTimeout: (t) => t && clearImmediate(t),
      },
    },
  );
  await pollArriving(hung, NAV_ROUTE);
  const loader = hung.fms.facLoader;
  const start = loader.startNearestSearchSession;
  let held = null;
  let late = () => {};
  loader.startNearestSearchSession = (search) =>
    start(search).then((session) => ({
      searchNearest: (...a) => {
        if (search !== S.Airport || held) {
          return session.searchNearest(...a);
        }
        held = new Promise((resolve) => {
          late = resolve;
        });
        return held.then(() => session.searchNearest(...a));
      },
    }));
  hung.sim["PLANE LONGITUDE"] = 7.7;
  await pollArriving(hung, NAV_ROUTE);
  assert.deepEqual(hung.all, []);
  assert.match(
    hung.scope.logged.log.join("\n"),
    /no airport at the route's destination in the sim: no answer.*: tried again/,
  );
  late();
  await pollArriving(hung, NAV_ROUTE);
  assert.equal(standbys(hung).length, 2);
});

test("arrival presets: not by the route plugin for a flight left before", async () => {
  const g = await arriving(7.7);
  g.p.presetArrival(NAV_ROUTE, g.p.flight - 1);
  for (let i = 0; i < 6; i++) {
    await settle();
  }
  assert.equal(g.fms.facLoader.starts, 0);
  assert.deepEqual(g.all, []);
});

/** The lines g's plugin logged of the arrival presets, in order. */
function arrivalLog(g) {
  return g.scope.logged.log
    .concat(g.scope.logged.error)
    .filter((l) => l.includes("arrival presets"));
}

/**
 * Has loader's searches and lookups fail while the returned { fail }
 * says so, as at first.
 */
function failing(loader) {
  const st = { fail: true };
  const start = loader.startNearestSearchSession;
  const get = loader.getFacility;
  loader.startNearestSearchSession = (search) =>
    st.fail ? Promise.reject(new Error("unsupported")) : start(search);
  loader.getFacility = (type, icao) =>
    st.fail ? Promise.reject(new Error("bad icao")) : get(type, icao);
  return st;
}

test("arrival presets: once a destination, also as its code comes or goes with an answer", async () => {
  const withCodes = Object.assign({}, NAV_ROUTE, {
    airports: ["EDAA", "", "", "", "EDBB"],
  });
  for (const [first, then] of [
    [NAV_ROUTE, withCodes],
    [withCodes, NAV_ROUTE],
  ]) {
    const g = await arriving(7.7);
    await pollArriving(g, first);
    await pollArriving(g, then);
    await pollArriving(g, then);
    assert.equal(standbys(g).length, 2);
    assert.deepEqual(plain([...g.p.setup.arrivals]), ["50.000,8.000"]);
  }
});

test("arrival presets: an exception before the keys counts as a failure, tried 3 times at most", async () => {
  const g = await arriving(7.7);
  g.p.setup.values = () => {
    throw new Error("boom");
  };
  for (let i = 0; i < 6; i++) {
    await pollArriving(g, NAV_ROUTE);
  }
  assert.deepEqual(arrivalLog(g), [
    "[SkyDemonConnect] arrival presets for Aa - Bb: EDBB's frequencies in the sim: ATIS ATIS DEP 126.030, ATIS ARR ATIS 126.405, Tower TOWER 118.100, Approach APPROACH 120.855",
    "[SkyDemonConnect] arrival presets for Aa - Bb: not preset, boom: tried again",
    "[SkyDemonConnect] arrival presets for Aa - Bb: EDBB's frequencies in the sim: ATIS ATIS DEP 126.030, ATIS ARR ATIS 126.405, Tower TOWER 118.100, Approach APPROACH 120.855",
    "[SkyDemonConnect] arrival presets for Aa - Bb: not preset, boom: tried again",
    "[SkyDemonConnect] arrival presets for Aa - Bb: EDBB's frequencies in the sim: ATIS ATIS DEP 126.030, ATIS ARR ATIS 126.405, Tower TOWER 118.100, Approach APPROACH 120.855",
    "[SkyDemonConnect] arrival presets for Aa - Bb: not preset, boom: not tried again after 3",
  ]);
  assert.deepEqual(g.all, []);
});

test("arrival presets: an exception after the keys were sent sends them never again", async () => {
  const g = await arriving(7.7);
  const state = g.p.setup.state;
  Object.defineProperty(g.p.setup, "state", {
    configurable: true,
    get: () => state,
    set: () => {
      throw new Error("state");
    },
  });
  for (let i = 0; i < 3; i++) {
    await pollArriving(g, NAV_ROUTE);
  }
  assert.equal(standbys(g).length, 2);
  assert.ok(
    arrivalLog(g).includes(
      "[SkyDemonConnect] arrival presets for Aa - Bb: not said: state",
    ),
  );
});

test("arrival presets: only failures count, per destination, anew each flight", async () => {
  // Two failures, then the switch off during the lookups three times:
  // not counted, so the next failure is the third.
  const g = await arriving(7.7);
  const st = failing(g.fms.facLoader);
  await pollArriving(g, NAV_ROUTE);
  await pollArriving(g, NAV_ROUTE);
  assert.deepEqual(plain([...g.p.setup.arrivalFails]), [["50.000,8.000", 2]]);
  st.fail = false;
  for (let i = 0; i < 3; i++) {
    let release = () => {};
    g.fms.facLoader.getMetar = () =>
      new Promise((resolve) => {
        release = resolve;
      });
    await pollArriving(g, NAV_ROUTE);
    g.p.setup.on = false;
    release(undefined);
    await pollArriving(
      g,
      Object.assign({}, NAV_ROUTE, { cockpitSetup: false }),
    );
  }
  assert.deepEqual(g.all, []);
  assert.deepEqual(plain([...g.p.setup.arrivalFails]), [["50.000,8.000", 2]]);
  delete g.fms.facLoader.getMetar;
  st.fail = true;
  await pollArriving(g, NAV_ROUTE);
  await pollArriving(g, NAV_ROUTE);
  assert.deepEqual(plain([...g.p.setup.arrivalFails]), [["50.000,8.000", 3]]);
  assert.equal(
    arrivalLog(g).filter((l) => l.includes("not tried again after 3")).length,
    1,
  );

  // A new flight tries anew.
  g.p.newFlight();
  g.p.askFrom = 0;
  st.fail = false;
  assert.deepEqual(plain([...g.p.setup.arrivalFails]), []);
  await pollArriving(g, NAV_ROUTE);
  assert.equal(standbys(g).length, 2);
});

test("arrival presets: the next flight, after a turnaround or a takeoff after a long stand on blocks, tries anew, not the lookup of the flight before", async () => {
  const g = await arriving(7.7);
  const st = failing(g.fms.facLoader);
  for (let i = 0; i < 3; i++) {
    await pollArriving(g, NAV_ROUTE);
  }
  assert.deepEqual(plain([...g.p.setup.arrivalFails]), [["50.000,8.000", 3]]);
  // The next flight, as a turnaround or such a takeoff starts it: its
  // failures counted from none.
  g.p.setup.nextFlight();
  const logged = g.scope.logged.log.length;
  const errors = g.scope.logged.error.length;
  await pollArriving(g, NAV_ROUTE);
  assert.deepEqual(g.scope.logged.log.slice(logged), [
    "[SkyDemonConnect] arrival presets for Aa - Bb: not preset, no airport at the route's destination in the sim: no answer to a search within 1 NM: unsupported: tried again",
  ]);
  assert.deepEqual(g.scope.logged.error.slice(errors), []);
  assert.deepEqual(plain([...g.p.setup.arrivalFails]), [["50.000,8.000", 1]]);

  // A lookup that ends only once the next flight started: nothing set,
  // tried again in that flight.
  st.fail = false;
  let release = () => {};
  g.fms.facLoader.getMetar = () =>
    new Promise((resolve) => {
      release = resolve;
    });
  await pollArriving(g, NAV_ROUTE);
  g.p.setup.nextFlight();
  release(undefined);
  for (let i = 0; i < 6; i++) {
    await settle();
  }
  assert.deepEqual(g.all, []);
  assert.ok(
    arrivalLog(g).includes(
      "[SkyDemonConnect] arrival presets for Aa - Bb: not preset, the flight was left or a newer route came: tried again",
    ),
  );
  delete g.fms.facLoader.getMetar;
  await pollArriving(g, NAV_ROUTE);
  assert.equal(standbys(g).length, 2);
});

test("arrival presets: not while a takeoff after a long stand on blocks, told during a poll's wait, is yet to be decided: the route may be none for that flight", async () => {
  const k = blocksClock();
  const g = await arriving(
    7.7,
    undefined,
    { "ENG COMBUSTION:1": 1 },
    { clock: k },
  );
  g.later = (sec) => {
    g.sim["E:ZULU TIME"] = (g.sim["E:ZULU TIME"] || 36000) + sec;
  };
  // Arrived at EDBB, its frequencies preset, and landed there.
  g.later(60);
  await pollArriving(g, NAV_ROUTE);
  g.sim["PLANE LONGITUDE"] = 7.8;
  g.later(60);
  await pollArriving(g, NAV_ROUTE);
  assert.equal(standbys(g).length, 2);
  await landAt(g, NAV_ROUTE, 8);
  await standOnBlocks(g, NAV_ROUTE);
  // Two minutes and more on blocks there, the engine running, the
  // standbys tuned to others since. Then taxiing out.
  g.sim["COM STANDBY FREQUENCY:1"] = 118;
  g.sim["COM STANDBY FREQUENCY:2"] = 118;
  g.later(130);
  await pollFor(g, NAV_ROUTE);
  g.sim["GROUND VELOCITY"] = 10;
  g.later(3);
  await pollFor(g, NAV_ROUTE);
  // A new route to EDBB from 9° E comes, and its poll waits for the
  // airports of its name, as the aircraft takes off.
  const back = Object.assign({}, NAV_ROUTE, {
    id: "back",
    name: "Cc - Bb",
    savedAt: 2,
    points: [
      { lat: 50, lon: 9, aerodrome: true, type: "Aerodrome" },
      NAV_ROUTE.points[4],
    ],
  });
  let found = () => {};
  g.p.lookUpName = () =>
    new Promise((resolve) => {
      found = () => resolve(null);
    });
  g.net.fetch = () => Promise.resolve(answer(back));
  g.later(3);
  const polling = g.p.pollOnce();
  await settle();
  Object.assign(g.sim, {
    "SIM ON GROUND": 0,
    "GROUND VELOCITY": 90,
    "PLANE ALT ABOVE GROUND": 1000,
  });
  g.sim["PLANE LONGITUDE"] += 0.01;
  secondsOn(g, k, 1);
  // Told by the look of that second: the next flight's presets start
  // anew, and whether the route counts for it is yet to be decided.
  assert.equal(g.p.liftPending, true);
  assert.equal(g.p.setup.arrivals.size, 0);
  found();
  await polling;
  for (let i = 0; i < 6; i++) {
    await settle();
  }
  assert.equal(g.p.liftPending, true);
  assert.equal(standbys(g).length, 2);
  // Decided with the next answer: no route for the flight from EDBB,
  // whose frequencies aren't preset again right after its takeoff.
  g.later(3);
  await pollArriving(g, back);
  assert.equal(g.p.liftPending, false);
  assert.equal(g.p.elsewhere, "back");
  assert.equal(standbys(g).length, 2);
  assert.equal(g.sim["COM STANDBY FREQUENCY:1"], 118);
});

test("arrival presets: not by the route plugin for a route whose load failed for good, which the EFB app may send", async () => {
  const g = await arriving(7.7);
  g.p.lastId = NAV_ROUTE.id;
  g.p.failedSave = {
    id: NAV_ROUTE.id,
    savedAt: NAV_ROUTE.savedAt,
    loadFailed: true,
  };
  g.p.recheck = () => Promise.resolve();
  await pollArriving(g, NAV_ROUTE);
  assert.deepEqual(g.all, []);
});

test("next call: by the route plugin, of a route that counts, else of the airport alone, but not for one whose load failed for good, nor with SkyDemon routes off", async () => {
  const g = await arriving(7.7);
  const ticked = [];
  g.p.setup.next.tick = (route) => {
    ticked.push(route && route.id);
    return Promise.resolve(null);
  };
  const { p } = g;
  p.setNextCall(NAV_ROUTE, "", p.flight);
  p.setNextCall(null, "", p.flight);
  p.elsewhere = NAV_ROUTE.id;
  p.setNextCall(NAV_ROUTE, "", p.flight);
  assert.deepEqual(ticked, [NAV_ROUTE.id, null, null]);
  p.elsewhere = null;
  p.failedSave = { id: NAV_ROUTE.id, savedAt: 0, loadFailed: true };
  p.setNextCall(NAV_ROUTE, "", p.flight);
  p.setNextCall(null, "SkyDemon routes are off", p.flight);
  p.setNextCall(null, "", p.flight + 1);
  p.liftPending = true;
  p.setNextCall(null, "", p.flight);
  assert.equal(ticked.length, 3);
});

test("a flight the sim restarted, as SkyDemonConnect's simFlight changed, starts over: the set-up waits for the power again and sets again", async () => {
  const { g, k } = await coldAutopilot();
  const route = Object.assign({}, VFR_ROUTE, { simFlight: 4 });
  g.sim["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await pollFor(g, route);
  k.stable();
  await pollFor(g, route);
  assert.deepEqual(g.keys, [3000]);
  assert.equal(g.inserted.length, 1);
  const flight = g.p.flight;
  // The first seen, the same again, one without, a 404 without, a lower
  // one, as of SkyDemonConnect started anew: no new flight.
  await pollFor(g, VFR_ROUTE);
  await pollFor(g, null);
  await pollFor(g, route);
  const lower = Object.assign({}, VFR_ROUTE, { simFlight: 3 });
  await pollFor(g, lower);
  await pollFor(g, lower);
  assert.equal(g.p.flight, flight);

  g.p.setup.arrivals.add("EDBB");
  // Restarted, the instrument still there: cold and dark again; while
  // MSFS restarts it, the answers have no simFlight.
  g.sim["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
  g.sim["AUTOPILOT ALTITUDE LOCK VAR:1"] = 0;
  await pollFor(g, VFR_ROUTE);
  assert.equal(g.p.flight, flight);
  const restarted = Object.assign({}, VFR_ROUTE, { simFlight: 5 });
  await pollFor(g, restarted);
  assert.equal(g.p.flight, flight + 1);
  assert.equal(g.p.setup.arrivals.size, 0);
  assert.match(
    g.scope.logged.log.join("\n"),
    /the sim restarted the flight, as its flight 5 after 3\n.*a new flight/,
  );
  assert.ok(g.p.askFrom > 0);
  // It asks AFTER_START_MS later, as in a new flight, and loads the
  // route and sets up anew, once the power lasted.
  askNow(g.p);
  ownLoad(g.scope, g.p);
  await pollFor(g, restarted);
  assert.equal(g.p.flight, flight + 1);
  assert.equal(g.inserted.length, 2);
  assert.deepEqual(g.keys, [3000]);
  assert.equal(g.p.setup.state, COLD_WAITS);
  g.sim["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await pollFor(g, restarted);
  k.stable();
  await pollFor(g, restarted);
  assert.deepEqual(g.keys, [3000, 3000]);
});

test("after a lower simFlight, of a new session with MSFS, a restart in it starts over", async () => {
  const g = await withAutopilot();
  await pollFor(g, Object.assign({}, VFR_ROUTE, { simFlight: 5 }));
  const flight = g.p.flight;
  await pollFor(g, Object.assign({}, VFR_ROUTE, { simFlight: 1 }));
  assert.equal(g.p.flight, flight);
  await pollFor(g, Object.assign({}, VFR_ROUTE, { simFlight: 2 }));
  assert.equal(g.p.flight, flight + 1);
});

test("a restart's simFlight in a 404 starts over too", async () => {
  const g = await withAutopilot();
  const notFound = (simFlight) => () =>
    Promise.resolve(
      Object.assign(answer(null), {
        text: () =>
          Promise.resolve(
            JSON.stringify({ reason: "", cockpitSetup: true, simFlight }),
          ),
      }),
    );
  g.net.fetch = notFound(1);
  await g.p.pollOnce();
  const flight = g.p.flight;
  await g.p.pollOnce();
  assert.equal(g.p.flight, flight);
  g.net.fetch = notFound(2);
  await g.p.pollOnce();
  assert.equal(g.p.flight, flight + 1);
});

test("cockpit set-up: the late read again of a flight the sim restarted sets and tells nothing", async () => {
  const caught = {};
  const clock = {
    setTimeout: (fn, ms) => {
      if (ms === 2000) {
        return setImmediate(fn);
      }
      if (ms === 10000 || ms === 40000 || ms === 50000) {
        caught[ms] = fn;
      }
      return null;
    },
    clearTimeout: () => {},
  };
  const next = (ms) => {
    const fn = caught[ms];
    delete caught[ms];
    return fn;
  };
  const g = await withCockpit({ "COM ACTIVE FREQUENCY:2": 124.85 }, { clock });
  await pollFor(g, Object.assign({}, NAV_ROUTE, { simFlight: 1 }));
  next(10000)();
  await settle();
  const late = next(50000);
  assert.equal(typeof late, "function");
  const count = () => g.all.filter(([e]) => e === "K:COM2_RADIO_SET_HZ").length;
  assert.equal(count(), 1);
  // Restarted, the instrument still there: a new flight.
  await pollFor(g, Object.assign({}, NAV_ROUTE, { simFlight: 2 }));
  g.scope.screen.textContent = "";
  g.sim["COM ACTIVE FREQUENCY:2"] = 124.85;
  late();
  await settle();
  assert.equal(count(), 1);
  assert.equal(g.scope.screen.textContent, "");
  assert.equal(g.p.setupDone, "");
  assert.ok(
    g.scope.logged.log.includes(
      "[SkyDemonConnect] cockpit set-up: not read again, the flight was left",
    ),
  );
});

test("newFlight: our question of the flight before is closed, not the G1000's own", async () => {
  const { dialog, views } = messageDialog();
  let closed = 0;
  // The dialog active, by its key, until it is closed or answered.
  let active = "MessageDialog";
  views.closeActiveView = () => {
    closed++;
    active = "MapPage";
  };
  views.activeViewKey = { get: () => active };
  views.activeView = {
    get: () => ({ inputData: { get: () => dialog.input } }),
  };
  const { p, scope } = await g1000(AIRBORNE, { views });
  p.ask({ id: "a", name: "A" });
  p.newFlight();
  assert.equal(closed, 1);
  assert.equal(p.pending, null);
  // Closed already: not again.
  p.newFlight();
  assert.equal(closed, 1);
  assert.ok(
    scope.logged.log.includes(
      "[SkyDemonConnect] the question of the flight before closed",
    ),
  );

  // The G1000's own question stays, and so does a dialog answered.
  active = "MessageDialog";
  p.ask({ id: "b", name: "B" });
  dialog.input = { inputString: "Activate the flight plan?" };
  p.newFlight();
  assert.equal(closed, 1);
  p.ask({ id: "c", name: "C" });
  dialog.accepts[dialog.accepts.length - 1](null, false);
  active = "MapPage";
  p.newFlight();
  assert.equal(closed, 1);

  // Ours left open by a load at the start, which ends pending: closed.
  active = "MessageDialog";
  p.ask({ id: "e", name: "E" });
  p.pending = null;
  p.newFlight();
  assert.equal(closed, 2);

  // One that fails to close is logged.
  views.closeActiveView = () => {
    throw new Error("no view");
  };
  active = "MessageDialog";
  p.ask({ id: "d", name: "D" });
  p.newFlight();
  assert.ok(
    scope.logged.error.includes(
      "[SkyDemonConnect] the question of the flight before not closed: no view",
    ),
  );
});

test("saySetup and sayArrival: of a flight left meanwhile, nothing is said", async () => {
  const { p, scope } = await g1000(AIRBORNE);
  let setup;
  let arrival;
  const setupTrying = new Promise((resolve) => (setup = resolve));
  const arrivalTrying = new Promise((resolve) => (arrival = resolve));
  const said = p.saySetup(setupTrying);
  const arrived = p.sayArrival(arrivalTrying);
  p.newFlight();
  setup({
    route: { id: "a", name: "A" },
    parts: [],
    failed: [],
    lines: ["Altitude 3500 ft"],
    summary: "Cockpit set up",
    ok: true,
  });
  arrival({ line: "Arrival presets set", summary: "Arrival set", ok: true });
  await said;
  await arrived;
  assert.equal(p.setupDone, "");
  assert.deepEqual(
    scope.logged.log.filter((l) => /Cockpit set up|Arrival set/.test(l)),
    [],
  );
});

test("leaveFlight: our question of the flight left is closed, before a new flight starts", async () => {
  const { dialog, views } = messageDialog();
  let closed = 0;
  let active = "MessageDialog";
  views.closeActiveView = () => {
    closed++;
    active = "MapPage";
  };
  views.activeViewKey = { get: () => active };
  views.activeView = {
    get: () => ({ inputData: { get: () => dialog.input } }),
  };
  const { p } = await g1000(AIRBORNE, { views });
  p.ask({ id: "a", name: "A" });
  p.leaveFlight();
  assert.equal(closed, 1);
  p.newFlight();
  assert.equal(closed, 1);
});

// ---- A flight without a route ----------------------------------------

// NAV_ROUTE, saved before the flight, starting 60 NM north of the
// aircraft at EDAA.
const FAR_NAV_ROUTE = Object.assign({}, NAV_ROUTE, {
  id: "far",
  points: NAV_ROUTE.points.map((p) => Object.assign({}, p, { lat: p.lat + 1 })),
});

// What the plugin's set-up of EDAA alone sets, by its key events, in
// withCockpit's aircraft, which has no altimeter.
const EDAA_ALONE = [
  ["K:COM2_RADIO_SET_HZ", 123130000],
  ["K:COM2_STBY_RADIO_SET_HZ", 121500000],
  ["K:COM_RADIO_SET_HZ", 121855000],
  ["K:COM_STBY_RADIO_SET_HZ", 121900000],
  ["K:COM1_RECEIVE_SELECT", 1],
  ["K:COM2_RECEIVE_SELECT", 1],
];

test("no route for the flight: the newest, saved before it and starting elsewhere, isn't loaded, the MFD says so, and the plugin sets up the airport where the aircraft stands", async () => {
  const g = await withCockpit();
  const arrivals = [];
  g.p.setup.arrive = (route) => {
    arrivals.push(route.id);
    return Promise.resolve(null);
  };
  await pollFor(g, FAR_NAV_ROUTE);
  assert.deepEqual(g.inserted, []);
  assert.equal(g.p.elsewhere, "far");
  assert.ok(
    shown.has(
      "SkyDemonConnect: No route for this flight: Aa - Bb starts 60 NM away",
    ),
  );
  assert.deepEqual(g.all, EDAA_ALONE);
  assert.deepEqual(g.p.setupDone.split("\n"), [
    "Cockpit set: COM DEL/ATIS",
    "For EDAA, without a route: your newest route starts 60 NM away",
    "COM2 ATIS 123.130: EDAA's, of the sim's airport data",
    "COM2 standby guard 121.500",
    "COM1 Delivery 121.855: EDAA's, of the sim's airport data",
    "COM1 standby Ground 121.900: EDAA's, of the sim's airport data",
    "COM1 receive on",
    "COM2 receive on",
    "Autopilot altitude, heading bug, courses, NAV, ADF and transponder not set, fuel and payload not loaded: no route",
    "QNH not set: no altimeter in the sim",
  ]);
  assert.ok(shown.has("SkyDemonConnect: Cockpit set: COM DEL/ATIS"));
  assert.match(g.p.pollUrl(), /&setup=Cockpit%20set%3A%20COM%20DEL%2FATIS/);
  // Nothing loaded, nor its destination preset.
  assert.equal(g.sim["FUEL TANK LEFT MAIN QUANTITY"], undefined);
  await pollFor(g, FAR_NAV_ROUTE);
  assert.deepEqual(arrivals, []);
  assert.deepEqual(g.all, EDAA_ALONE);

  // Then a route saved at the stand: loaded by itself, and set up as at
  // its start, the receive on already.
  await pollFor(g, NAV_ROUTE);
  assert.equal(g.p.elsewhere, null);
  assert.deepEqual(g.all.slice(EDAA_ALONE.length, EDAA_ALONE.length + 4), [
    ["K:AP_ALT_VAR_SET_ENGLISH", 4500],
    ["K:HEADING_BUG_SET", 93],
    ["K:VOR1_SET", 93],
    ["K:VOR2_SET", 93],
  ]);
  assert.equal(g.sim["FUEL TANK LEFT MAIN QUANTITY"], 10);
  assert.match(g.p.setupDone, /^Cockpit set: ALT 4500, /);
});

test("no route for the flight: none saved, the plugin sets up the airport where the aircraft stands, once, not in the air", async () => {
  const g = await withCockpit();
  await pollFor(g, null);
  assert.deepEqual(g.all, EDAA_ALONE);
  assert.equal(
    g.p.setupDone.split("\n")[1],
    "For EDAA, without a route: no SkyDemon route on this PC",
  );
  await pollFor(g, null);
  assert.deepEqual(g.all, EDAA_ALONE);

  // Started in the air: none.
  const air = await withCockpit({ "SIM ON GROUND": 0, "GROUND VELOCITY": 90 });
  await pollFor(air, null);
  assert.deepEqual(air.all, []);
  // Nor one without an airport there, which it says.
  const far = await withCockpit({ "PLANE LATITUDE": 52 });
  await pollFor(far, null);
  assert.deepEqual(far.all, []);
  assert.match(
    far.p.pollUrl(),
    /&setupState=Cockpit%20not%20set%20up%3A%20no%20airport%20where%20the%20aircraft%20stands/,
  );
});

test("no route for the flight: a search for the airport where the aircraft stands that the sim didn't answer is asked again with the next answers, three times at most", async () => {
  for (const route of [FAR_NAV_ROUTE, null]) {
    const g = await withCockpit();
    // The sim's airport search fails while down.
    let down = true;
    const loader = g.fms.facLoader;
    const start = loader.startNearestSearchSession;
    loader.startNearestSearchSession = (search) =>
      search === S.Airport && down
        ? Promise.resolve({
            searchNearest: () => Promise.reject(new Error("no answer in 60 s")),
          })
        : start(search);
    await pollFor(g, route);
    assert.deepEqual(g.all, []);
    assert.match(
      g.p.pollUrl(),
      /&setupState=Cockpit%20not%20set%20up%3A%20the%20sim%20didn%27t%20answer%20the%20search%20for%20an%20airport%0A/,
    );
    down = false;
    await pollFor(g, route);
    assert.deepEqual(g.all, EDAA_ALONE);
    assert.equal(
      g.p.setupDone.split("\n")[1],
      route
        ? "For EDAA, without a route: your newest route starts 60 NM away"
        : "For EDAA, without a route: no SkyDemon route on this PC",
    );
    await pollFor(g, route);
    assert.deepEqual(g.all, EDAA_ALONE);
  }
  // Never answered: three times, then not again.
  const g = await withCockpit();
  g.fms.facLoader.startNearestSearchSession = () =>
    Promise.resolve({
      searchNearest: () => Promise.reject(new Error("no answer in 60 s")),
    });
  for (let i = 0; i < 5; i++) {
    await pollFor(g, FAR_NAV_ROUTE);
  }
  const unanswered = (l) =>
    l.includes("the sim didn't answer the search for an airport");
  assert.equal(g.scope.logged.log.filter(unanswered).length, 2);
  // The third says that it isn't asked again, as does the state.
  assert.deepEqual(g.scope.logged.error.filter(unanswered), [
    "[SkyDemonConnect] Cockpit not set up: the sim didn't answer the search for an airport, not asked again after 3 tries, no answer to a search within 5 NM: no answer in 60 s",
  ]);
  assert.match(
    g.p.pollUrl(),
    /&setupState=Cockpit%20not%20set%20up%3A%20the%20sim%20didn%27t%20answer%20the%20search%20for%20an%20airport%2C%20not%20asked%20again%20after%203%20tries%0A/,
  );
  assert.deepEqual(g.all, []);
});

/**
 * Has g's sim answer its searches for an airport where the aircraft
 * stands as how(), asked with each, says: "fail" without an answer,
 * "hold" only once release() is called, else as it does. Returns
 * { n, release }, n how many it was asked for.
 */
function airportSearches(g, how) {
  const loader = g.fms.facLoader;
  const start = loader.startNearestSearchSession;
  const asked = { n: 0, release: () => {} };
  loader.startNearestSearchSession = (search) =>
    start(search).then((session) =>
      search !== S.Airport
        ? session
        : {
            searchNearest: (lat, lon, ...rest) => {
              const answer = () => session.searchNearest(lat, lon, ...rest);
              if (
                lat !== g.sim["PLANE LATITUDE"] ||
                lon !== g.sim["PLANE LONGITUDE"]
              ) {
                return answer();
              }
              asked.n++;
              const kind = how();
              if (kind === "fail") {
                return Promise.reject(new Error("no answer in 60 s"));
              }
              if (kind === "hold") {
                return new Promise((resolve, reject) => {
                  asked.release = () => answer().then(resolve, reject);
                });
              }
              return answer();
            },
          },
    );
  return asked;
}

test("no route for the flight: the search for the airport where the aircraft stands, asked again, runs once at a time", async () => {
  const g = await withCockpit();
  const kinds = ["fail", "hold"];
  const asked = airportSearches(g, () => kinds.shift());
  await pollFor(g, FAR_NAV_ROUTE);
  assert.equal(asked.n, 1);
  // Asked again, unanswered over the next answers: none more meanwhile.
  for (let i = 0; i < 3; i++) {
    await pollFor(g, FAR_NAV_ROUTE);
  }
  assert.equal(asked.n, 2);
  assert.ok(g.p.setup.airportSearch);
  asked.release();
  await settle();
  await pollFor(g, FAR_NAV_ROUTE);
  assert.equal(asked.n, 2);
  assert.deepEqual(g.all, EDAA_ALONE);
});

test("no route for the flight: an answer without an airport ends the searches asked again", async () => {
  const g = await withCockpit({ "PLANE LATITUDE": 52 });
  const kinds = ["fail"];
  const asked = airportSearches(g, () => kinds.shift());
  for (let i = 0; i < 5; i++) {
    await pollFor(g, FAR_NAV_ROUTE);
  }
  assert.equal(asked.n, 2);
  assert.match(
    g.p.pollUrl(),
    /&setupState=Cockpit%20not%20set%20up%3A%20no%20airport%20where%20the%20aircraft%20stands/,
  );
});

test("no route for the flight: after a landing, the search for the airport there is asked again three times at most, as at the start", async () => {
  const g = await withCockpit();
  const asked = airportSearches(g, () => "fail");
  for (let i = 0; i < 4; i++) {
    await pollFor(g, FAR_NAV_ROUTE);
  }
  assert.equal(asked.n, 3);
  g.later = (s) => {
    g.sim["E:ZULU TIME"] = (g.sim["E:ZULU TIME"] || 36000) + s;
  };
  await flyAlong(g, FAR_NAV_ROUTE, [7.2, 7.5, 7.8]);
  await landAt(g, FAR_NAV_ROUTE, 8);
  await standOnBlocks(g, FAR_NAV_ROUTE);
  await engineOff(g, FAR_NAV_ROUTE);
  for (let i = 0; i < 4; i++) {
    g.later(3);
    await pollFor(g, FAR_NAV_ROUTE);
  }
  assert.equal(g.p.setupFlew(), false);
  // Looked for only as it sets, not as the engine stopped.
  assert.equal(asked.n, 3);
  await avionicsAgain(g, FAR_NAV_ROUTE);
  for (let i = 0; i < 4; i++) {
    g.later(3);
    await pollFor(g, FAR_NAV_ROUTE);
  }
  assert.equal(asked.n, 6);
});

test("no route for the flight: the search for the airport where the aircraft stands isn't asked again once a route counts, nor with SkyDemon routes off", async () => {
  // A route saved in the flight, away from its start: it counts.
  const g = await withCockpit();
  const asked = airportSearches(g, () => "fail");
  await pollFor(g, FAR_NAV_ROUTE);
  assert.equal(asked.n, 1);
  const saved = Object.assign({}, FAR_NAV_ROUTE, {
    id: "far2",
    savedAt: g.p.startedAt + 1,
  });
  for (let i = 0; i < 2; i++) {
    await pollFor(g, saved);
  }
  assert.equal(g.p.elsewhere, null);
  assert.equal(asked.n, 1);

  // None saved, then SkyDemon routes turned off.
  const off = await withCockpit();
  const offAsked = airportSearches(off, () => "fail");
  await pollWithout(off, "");
  assert.equal(offAsked.n, 1);
  for (let i = 0; i < 2; i++) {
    await pollWithout(
      off,
      "SkyDemon routes are off: tick them in Settings and restart",
    );
  }
  assert.equal(offAsked.n, 1);
});

test("no route for the flight: in the air at the flight's start, the newest saved before it says how far away it starts, as before", async () => {
  const g = await withCockpit({ "SIM ON GROUND": 0, "GROUND VELOCITY": 90 });
  await pollFor(g, FAR_NAV_ROUTE);
  assert.equal(g.p.elsewhere, null);
  assert.ok(
    shown.has(
      "SkyDemonConnect: Aa - Bb not loaded: saved before flight, 60 NM away",
    ),
  );
  assert.ok(
    g.scope.logged.log.includes(
      "[SkyDemonConnect] To load Aa - Bb, tap Load in the EFB",
    ),
  );
  assert.deepEqual(g.all, []);
});

test("no route for the flight: moved on the ground within the flight, the plugin decides anew which route counts and sets up there, never in the air", async () => {
  const g = await withCockpit();
  await pollFor(g, FAR_NAV_ROUTE);
  assert.deepEqual(g.all, EDAA_ALONE);
  // In the air, e.g. placed there: nothing.
  Object.assign(g.sim, { "SIM ON GROUND": 0, "PLANE LONGITUDE": 8 });
  await pollFor(g, FAR_NAV_ROUTE);
  assert.deepEqual(g.all, EDAA_ALONE);
  // At EDBB on the ground: as at a start, its airport alone.
  g.sim["SIM ON GROUND"] = 1;
  await pollFor(g, FAR_NAV_ROUTE);
  assert.equal(g.p.setup.setupRoute.id, "airport:EDBB");
  assert.equal(
    g.p.setupDone.split("\n")[1],
    "For EDBB, without a route: your newest route starts 71 NM away",
  );
  // Then to the route's start: it counts, loaded and set up there.
  Object.assign(g.sim, { "PLANE LATITUDE": 51, "PLANE LONGITUDE": 7 });
  await pollFor(g, FAR_NAV_ROUTE);
  assert.equal(g.p.elsewhere, null);
  assert.deepEqual(g.keys, [4500]);
  assert.match(g.p.setupDone, /^Cockpit set: ALT 4500, /);
});

test("the plugin loads and sets up a route at the start the aircraft was moved to, the avionics off until then, once, and decides no move in the air", async () => {
  const g = await withCockpit({ "ELECTRICAL AVIONICS BUS VOLTAGE": 0 });
  await pollFor(g, FAR_NAV_ROUTE);
  g.sim["PLANE LONGITUDE"] = 8;
  await pollFor(g, FAR_NAV_ROUTE);
  Object.assign(g.sim, { "PLANE LATITUDE": 51, "PLANE LONGITUDE": 7 });
  await pollFor(g, FAR_NAV_ROUTE);
  assert.equal(g.p.elsewhere, null);
  assert.equal(g.p.setup.waiting.route.id, FAR_NAV_ROUTE.id);
  assert.deepEqual(g.keys, []);
  g.p.movePending = true;
  g.p.moveRestarted = true;
  assert.equal(g.p.movedOnGround(true), false);
  assert.equal(g.p.movePending, false);
  assert.equal(g.p.moveRestarted, false);
});

/**
 * Has g's SkyDemonConnect answer without a route, why reason, and with
 * what more is: the block times looked at before, as for pollFor.
 */
async function pollWithout(g, reason, more) {
  g.net.fetch = () =>
    Promise.resolve({
      ok: false,
      status: 404,
      headers: { get: () => null },
      text: () =>
        Promise.resolve(
          JSON.stringify({ reason, cockpitSetup: true, ...more }),
        ),
    });
  g.p.lookBlocks();
  await g.p.pollOnce();
  await g.p.loads;
  await settle();
}

test("no route for the flight: the plugin sets up the airport only for none saved, not while SkyDemonConnect tells nothing yet, nor with SkyDemon routes off", async () => {
  for (const reason of [
    "SkyDemon's routes are still being read",
    "the route saved last can't be read: see the log",
  ]) {
    const g = await withCockpit();
    await pollWithout(g, reason);
    await pollWithout(g, reason);
    assert.deepEqual(g.all, [], reason);
    assert.equal(g.p.setup.airportAt, -1, reason);
    await pollWithout(g, "");
    assert.deepEqual(g.all, EDAA_ALONE, reason);
  }
  const off = await withCockpit();
  await pollWithout(
    off,
    "SkyDemon routes are off: tick them in Settings and restart",
  );
  await pollWithout(
    off,
    "SkyDemon routes are off: tick them in Settings and restart",
  );
  assert.deepEqual(off.all, []);
  assert.equal(off.p.setup.airportAt, -1);
});

test("no route for the flight: an answer without a route after the flight's first isn't one without a route for the plugin", async () => {
  // Saved during the flight, asked about away from its start, then gone
  // for a moment.
  const g = await withCockpit({ "PLANE LATITUDE": 51 });
  await pollFor(g, Object.assign({}, NAV_ROUTE, { savedAt: 9e15 }));
  assert.deepEqual(g.all, []);
  assert.equal(g.p.setup.waiting, null);
  await pollWithout(g, "");
  await pollWithout(g, "");
  assert.deepEqual(g.all, []);
  assert.equal(g.p.setup.airportAt, -1);
});

test("no route for the flight: after a move, the plugin counts a route only where it starts where the aircraft stands, or once saved again", async () => {
  // Saved during the flight, set up at its start; moved to EDBB: it no
  // longer counts there, as it starts at EDAA, 39 NM away.
  const during = Object.assign({}, NAV_ROUTE, { savedAt: 9e15 });
  const g = await withCockpit();
  await pollFor(g, during);
  assert.equal(g.p.setup.setupRoute.id, "n");
  g.sim["PLANE LONGITUDE"] = 8;
  await pollFor(g, during);
  assert.equal(g.p.elsewhere, "n");
  assert.ok(
    shown.has(
      "SkyDemonConnect: No route for this flight: EDAA-EDBB starts 39 NM away",
    ),
  );
  assert.equal(g.p.setup.setupRoute.id, "airport:EDBB");
  // Saved again there: offered, as any route saved during the flight.
  const asked = [];
  g.p.ask = (route) => asked.push(route.id);
  await pollFor(g, Object.assign({}, during, { savedAt: 9e15 + 1 }));
  assert.equal(g.p.elsewhere, null);
  assert.deepEqual(asked, ["n"]);
});
test("no route for the flight: reached at its start before flying, the route loads there, and its destination is preset again", async () => {
  // Saved before the flight, starting 6 NM north.
  const near = Object.assign({}, NAV_ROUTE, {
    id: "near",
    points: NAV_ROUTE.points.map((p, i) =>
      i === 0 ? Object.assign({}, p, { lat: 50.1 }) : p,
    ),
  });
  const g = await withCockpit();
  const arrivals = [];
  g.p.setup.arrive = (route) => {
    arrivals.push(route.id);
    return Promise.resolve(null);
  };
  await pollFor(g, near);
  assert.equal(g.p.elsewhere, "near");
  assert.deepEqual(arrivals, []);
  // Taxied 3 NM north, within 5 NM of its start: loaded, no move.
  g.sim["PLANE LATITUDE"] = 50.05;
  await pollFor(g, near);
  assert.equal(g.p.elsewhere, null);
  assert.equal(g.inserted.length > 0, true);
  assert.deepEqual(arrivals, ["near"]);
});

test("no route for the flight: back at its departure after circuits, the airport there sets up once in the turnaround, as the avionics are on again, also with no route saved since", async () => {
  for (const deleted of [false, true]) {
    const g = await withCockpit();
    await pollFor(g, FAR_NAV_ROUTE);
    assert.deepEqual(g.all, EDAA_ALONE);
    // Deleted in flight: none saved.
    const route = deleted ? null : FAR_NAV_ROUTE;
    g.later = (sec) => {
      g.sim["E:ZULU TIME"] = (g.sim["E:ZULU TIME"] || 36000) + sec;
    };
    await flyAlong(g, route, [7.2, 7.4, 7.2]);
    await landAt(g, route, 7);
    await standOnBlocks(g, route);
    g.all.length = 0;
    await engineOff(g, route);
    for (let i = 0; i < 3; i++) {
      g.later(3);
      await pollFor(g, route);
    }
    assert.equal(g.p.setupFlew(), false);
    assert.deepEqual(g.all, []);
    assert.equal(g.p.setup.state, WAITS_NEXT);
    await avionicsAgain(g, route);
    await avionicsAgain(g, route);
    assert.equal(g.p.setup.setupRoute.id, "airport:EDAA");
    assert.deepEqual(g.all, EDAA_ALONE.slice(0, 4));
    assert.equal(
      setupLines(g)[0],
      "For EDAA, without a route: after the landing, the avionics on again",
    );
  }
});

// A circuit from NAV_ROUTE's start, back to it.
const NAV_CIRCUIT = Object.assign({}, NAV_ROUTE, {
  id: "circ",
  points: [NAV_ROUTE.points[0], NAV_ROUTE.points[1], NAV_ROUTE.points[0]],
});

test("no route for the flight: back at the departure of the route just flown, a circuit that still counts, the airport there sets up alone in the turnaround, once, as the avionics are on again", async () => {
  const g = await withCockpit();
  await pollFor(g, NAV_CIRCUIT);
  assert.equal(g.p.setup.setupRoute.id, NAV_CIRCUIT.id);
  g.later = (sec) => {
    g.sim["E:ZULU TIME"] = (g.sim["E:ZULU TIME"] || 36000) + sec;
  };
  await flyAlong(g, NAV_CIRCUIT, [7.2, 7.4, 7.2]);
  await landAt(g, NAV_CIRCUIT, 7);
  await standOnBlocks(g, NAV_CIRCUIT);
  g.all.length = 0;
  await engineOff(g, NAV_CIRCUIT);
  for (let i = 0; i < 4; i++) {
    g.later(3);
    await pollFor(g, NAV_CIRCUIT);
  }
  assert.equal(g.p.setupFlew(), false);
  assert.equal(g.p.elsewhere, null);
  assert.deepEqual(g.all, []);
  assert.equal(g.p.setup.state, WAITS_NEXT);
  assert.deepEqual(notSetAfterLanding(g), [
    "your newest route starts where the aircraft took off",
  ]);
  await avionicsAgain(g, NAV_CIRCUIT);
  assert.equal(g.p.setup.setupRoute.id, "airport:EDAA");
  assert.deepEqual(g.all, EDAA_ALONE.slice(0, 4));
  assert.deepEqual(setupLines(g).slice(0, 1), [
    "For EDAA, without a route: after the landing, the avionics on again",
  ]);
  g.later(3);
  await pollFor(g, NAV_CIRCUIT);
  assert.equal(g.all.length, 4);
});

test("no route for the flight: back at the departure of the route just flown, lifted off 1.7 NM from its start, as at a large airport, the airport sets up alone as the avionics are on again, the route's fuel and payload not loaded again", async () => {
  const g = await withTotalizer(15, {}, { timers: [2000, 10000, 50000] });
  await pollFor(g, NAV_CIRCUIT);
  assert.equal(g.p.setup.setupRoute.id, NAV_CIRCUIT.id);
  assert.equal(g.sim["FUEL TANK LEFT MAIN QUANTITY"], 10);
  g.later = (sec) => {
    g.sim["E:ZULU TIME"] = (g.sim["E:ZULU TIME"] || 36000) + sec;
  };
  // Taxied to a runway east of the aerodrome's position, where the
  // route starts: lifted off 0.044° from it, 1.7 NM.
  g.sim["PLANE LONGITUDE"] = 7.034;
  await flyAlong(g, NAV_CIRCUIT, [7.2, 7.4, 7.2]);
  // 6 gal burnt on the way.
  fuelTo(g, 7);
  await landAt(g, NAV_CIRCUIT, 7);
  await standOnBlocks(g, NAV_CIRCUIT);
  g.all.length = 0;
  await engineOff(g, NAV_CIRCUIT);
  for (let i = 0; i < 4; i++) {
    g.later(3);
    await pollFor(g, NAV_CIRCUIT);
  }
  assert.deepEqual(g.all, []);
  await avionicsAgain(g, NAV_CIRCUIT);
  assert.equal(g.p.setupFlew(), false);
  const from = g.p.setup.legFrom;
  assert.equal(from.length, 1);
  assert.ok(Math.abs(from[0].lon - 7.044) < 1e-9, String(from[0].lon));
  assert.equal(g.p.elsewhere, null);
  assert.ok(!g.scope.logged.log.some((l) => l.includes(AS_LOADED)));
  assert.equal(g.p.setup.setupRoute.id, "airport:EDAA");
  assert.deepEqual(g.all, EDAA_ALONE.slice(0, 4));
  assert.deepEqual(setupLines(g).slice(0, 1), [
    "For EDAA, without a route: after the landing, the avionics on again",
  ]);
  assert.equal(g.sim["FUEL TANK LEFT MAIN QUANTITY"], 7);
  assert.equal(g.sim["FUEL TANK RIGHT MAIN QUANTITY"], 7);
  // The route the avionics took last, loaded at its start: the route
  // flown, though it starts farther than 1 NM from the lift-off.
  // Another route from there, which they didn't take, is told within
  // 1 NM of the lift-off, as before: not this far from it.
  assert.equal(g.p.setup.legRoute, NAV_CIRCUIT.id);
  assert.equal(g.p.setup.flewFrom(NAV_CIRCUIT), true);
  const other = Object.assign({}, NAV_CIRCUIT, { id: "other" });
  assert.equal(g.p.setup.flewFrom(other), false);
});

test("no route for the flight: in the turnaround, the route just flown, which starts where the aircraft took off, is said to start elsewhere, also as the search for the airport there is asked again", async () => {
  const g = await landedAtEnd();
  await standOnBlocks(g, VFR_ROUTE);
  const kinds = ["fail"];
  const asked = airportSearches(g, () => kinds.shift());
  await engineOff(g, VFR_ROUTE);
  await avionicsAgain(g, VFR_ROUTE);
  for (let i = 0; i < 3; i++) {
    g.later(3);
    await pollFor(g, VFR_ROUTE);
  }
  assert.equal(asked.n, 2);
  assert.equal(g.p.elsewhere, VFR_ROUTE.id);
  assert.equal(g.p.setup.setupRoute.id, "airport:EDBB");
  assert.deepEqual(notSetAfterLanding(g), [
    "your newest route starts 39 NM away",
  ]);
  assert.ok(
    g.scope.logged.log.includes(
      "[SkyDemonConnect] cockpit set-up for EDBB, without a route: after the landing, the avionics on again",
    ),
  );
  assert.doesNotMatch(
    g.scope.logged.log.join("\n"),
    /starts where the aircraft took off/,
  );
});

test("no route for the flight: a turnaround told while a poll waits, at the destination, with a newer route from where the aircraft took off, is decided with the next poll: that route starts elsewhere, and the airport sets up as the avionics are on again", async () => {
  const k = blocksClock();
  const g = await landedAtEnd({ clock: k });
  await standOnBlocks(g, VFR_ROUTE);
  // Another route from EDAA, where the flight flown began, saved in
  // flight: asked about, its poll waits for the airports of its name.
  const again = Object.assign({}, VFR_ROUTE, { id: "again", savedAt: 9e15 });
  let found = () => {};
  g.p.lookUpName = () =>
    new Promise((resolve) => {
      found = () => resolve(null);
    });
  g.net.fetch = () => Promise.resolve(answer(again));
  g.later(3);
  const polling = g.p.pollOnce();
  await settle();
  // The engine stops during that wait: the timer's look of the next
  // second tells the turnaround, of which this poll decides nothing.
  g.sim["ENG COMBUSTION:1"] = 0;
  secondsOn(g, k, 1);
  assert.equal(g.p.blocks.ground.turned, true);
  found();
  await polling;
  for (let i = 0; i < 6; i++) {
    await settle();
  }
  assert.equal(g.p.elsewhere, null);
  assert.equal(g.p.setup.setupRoute, null);
  // The next poll decides it: no route for the flight from EDBB, as the
  // route starts elsewhere.
  for (let i = 0; i < 2; i++) {
    g.later(3);
    await pollFor(g, again);
  }
  assert.equal(g.p.elsewhere, "again");
  assert.deepEqual(notSetAfterLanding(g), [
    "your newest route starts 39 NM away",
  ]);
  await avionicsAgain(g, again);
  assert.equal(g.p.setup.setupRoute.id, "airport:EDBB");
  assert.doesNotMatch(
    g.scope.logged.log.join("\n"),
    /starts where the aircraft took off/,
  );
});

test("no route for the flight: the set-up's state after a landing is the turnaround's, not hidden by what the flight before set up", async () => {
  const g = await withCockpit();
  await pollFor(g, NAV_ROUTE);
  assert.equal(g.p.setup.done, true);
  g.later = (sec) => {
    g.sim["E:ZULU TIME"] = (g.sim["E:ZULU TIME"] || 36000) + sec;
  };
  // Landed at a strip 20 NM east of EDBB, which the sim has no airport
  // for.
  await flyAlong(g, NAV_ROUTE, [7.5, 8, 8.4]);
  await landAt(g, NAV_ROUTE, 8.5);
  await standOnBlocks(g, NAV_ROUTE);
  await engineOff(g, NAV_ROUTE);
  for (let i = 0; i < 2; i++) {
    g.later(3);
    await pollFor(g, NAV_ROUTE);
  }
  assert.equal(g.p.setupFlew(), false);
  assert.equal(g.p.setup.done, false);
  assert.equal(g.p.setup.state, WAITS_NEXT);
  await avionicsAgain(g, NAV_ROUTE);
  assert.equal(g.p.setup.done, false);
  assert.match(
    g.p.setup.state,
    /^Cockpit not set up: no airport where the aircraft stands\nWithout a route: /,
  );
});

test("no route for the flight: a turnaround is decided with the first answer that tells, not one while SkyDemonConnect tells nothing yet", async () => {
  const g = await landedAtEnd();
  const wait = "SkyDemon's routes are still being read";
  g.sim["GROUND VELOCITY"] = 0;
  for (let i = 0; i < 3; i++) {
    g.later(3);
    await pollWithout(g, wait);
  }
  g.sim["ENG COMBUSTION:1"] = 0;
  const logged = g.scope.logged.log.length;
  for (let i = 0; i < 2; i++) {
    g.later(3);
    await pollWithout(g, wait);
  }
  // Nothing decided yet, nor said.
  assert.equal(g.p.setup.state, "");
  assert.equal(g.p.setupFlew(), false);
  assert.equal(g.p.elsewhere, null);
  assert.equal(g.p.setup.setupRoute, null);
  // The route flown comes: no route for the next flight, the airport
  // where the aircraft stands set up instead, as the avionics are on again.
  await pollFor(g, VFR_ROUTE);
  assert.equal(g.p.elsewhere, VFR_ROUTE.id);
  assert.ok(
    g.scope.logged.log
      .slice(logged)
      .includes(
        "[SkyDemonConnect] EDAA-EDBB flown. Next: save a route in SkyDemon",
      ),
  );
  assert.equal(g.p.setup.state, WAITS_NEXT);
  await avionicsAgain(g, VFR_ROUTE);
  assert.equal(g.p.setup.setupRoute.id, "airport:EDBB");
});

test("no route for the flight: after a move on the ground with no route saved since one came, the airport where the aircraft stands now sets up", async () => {
  const g = await withCockpit();
  await pollFor(g, FAR_NAV_ROUTE);
  assert.equal(g.p.setup.setupRoute.id, "airport:EDAA");
  // Deleted, then moved to EDBB.
  await pollFor(g, null);
  g.sim["PLANE LONGITUDE"] = 8;
  await pollFor(g, null);
  assert.equal(g.p.setup.setupRoute.id, "airport:EDBB");
});

test("no route for the flight: after a landing, a move on the ground is a start for the plugin: the route from where the leg began loads and sets up there", async () => {
  const g = await landedAtEnd();
  await standOnBlocks(g, VFR_ROUTE);
  await engineOff(g, VFR_ROUTE);
  g.later(3);
  await pollFor(g, VFR_ROUTE);
  assert.equal(g.p.elsewhere, VFR_ROUTE.id);
  const keys = g.keys.length;
  const logged = g.scope.logged.log.length;
  g.sim["PLANE LONGITUDE"] = 7;
  for (let i = 0; i < 4; i++) {
    g.later(3);
    await pollFor(g, VFR_ROUTE);
  }
  assert.equal(g.p.elsewhere, null);
  assert.equal(g.keys.length, keys + 1);
  assert.match(g.p.setupDone, /^Cockpit set: /);
  assert.doesNotMatch(
    g.scope.logged.log.slice(logged).join("\n"),
    /waiting until the aircraft is parked|starts near where the aircraft took off/,
  );
});

/**
 * withAutopilot's G1000, of one engine, running, set up at VFR_ROUTE's
 * start, flown to and turned around at 50° N 7.85° E, 5.8 NM short of
 * TURN_ROUTE's start, as TURN_ROUTE, saved before the flight, came as
 * the aircraft rolled out there: no route for the next flight.
 */
async function turnedShortOfStart() {
  const g = await withAutopilot({
    "NUMBER OF ENGINES": 1,
    "ENG COMBUSTION:1": 1,
  });
  await pollFor(g, VFR_ROUTE);
  g.later = (s) => {
    g.sim["E:ZULU TIME"] = (g.sim["E:ZULU TIME"] || 36000) + s;
  };
  g.before = g.keys.length;
  await flyAlong(g, VFR_ROUTE, [7.2, 7.5, 7.8]);
  await landAt(g, TURN_ROUTE, 7.85);
  await standOnBlocks(g, TURN_ROUTE);
  await engineOff(g, TURN_ROUTE);
  g.later(3);
  await pollFor(g, TURN_ROUTE);
  assert.equal(g.p.setupFlew(), false);
  assert.equal(g.p.elsewhere, TURN_ROUTE.id);
  assert.ok(
    shown.has(
      "SkyDemonConnect: No route for this flight: Aa - Bb starts 5.8 NM away",
    ),
  );
  return g;
}

test("no route for the flight: after a turnaround where it didn't count, the newest route counts once the aircraft got to its start before it has flown, loaded by itself and set up there", async () => {
  const g = await turnedShortOfStart();
  const inserts = g.inserted.length;
  const logged = g.scope.logged.log.length;
  // Taxied 1.2 NM east, within 5 NM of its start: no move.
  g.sim["PLANE LONGITUDE"] = 7.88;
  g.later(60);
  await pollFor(g, TURN_ROUTE);
  const log = g.scope.logged.log.slice(logged);
  assert.ok(!log.some((l) => l.includes("moved on the ground")));
  assert.equal(g.p.elsewhere, null);
  assert.ok(g.inserted.length > inserts);
  assert.equal(g.p.loadedPlan.id, TURN_ROUTE.id);
  assert.deepEqual(g.keys.slice(g.before), [5500]);
  assert.match(g.p.setupDone, /^Cockpit set: ALT 5500, HDG 090/);
  for (const what of [
    "counts at its start now",
    "loaded by itself, at its start",
  ]) {
    assert.ok(
      log.some((l) =>
        l.startsWith(
          "[SkyDemonConnect] Aa - Bb: " +
            what +
            ", the aircraft at 50.0000, 7.8800 on the ground",
        ),
      ),
      what,
    );
  }
  assert.ok(shown.has("SkyDemonConnect: Aa - Bb loaded"));
  assert.ok(shown.has("SkyDemonConnect: Cockpit set: ALT 5500, HDG 090"));
  // Its destination preset from then on, as a route that counts.
  const arrivals = [];
  g.p.setup.arrive = (route) => {
    arrivals.push(route.id);
    return Promise.resolve(null);
  };
  // Once: saved again unchanged, not loaded again, nor set up.
  const loaded = g.inserted.length;
  g.later(3);
  await pollFor(g, Object.assign({}, TURN_ROUTE, { savedAt: 2 }));
  assert.deepEqual(g.keys.slice(g.before), [5500]);
  assert.equal(g.inserted.length, loaded);
  assert.deepEqual(arrivals, [TURN_ROUTE.id]);
});

test("no route for the flight: after a move where it didn't count, the newest route counts once the aircraft got to its start before it has flown, loaded by itself and set up there", async () => {
  // Saved before the flight, from EDBB: no route for it at EDAA, then
  // moved 5.8 NM short of EDBB, still none, as decided there.
  const g = await withAutopilot();
  await pollFor(g, TURN_ROUTE);
  assert.equal(g.p.elsewhere, TURN_ROUTE.id);
  g.sim["PLANE LONGITUDE"] = 7.85;
  await pollFor(g, TURN_ROUTE);
  assert.ok(g.scope.logged.log.some((l) => l.includes("moved on the ground")));
  assert.equal(g.p.elsewhere, TURN_ROUTE.id);
  assert.equal(g.p.waiting, null);
  assert.deepEqual(g.keys, []);
  // Taxied 1.2 NM east, within 5 NM of its start: loaded there.
  const logged = g.scope.logged.log.length;
  g.sim["PLANE LONGITUDE"] = 7.88;
  await pollFor(g, TURN_ROUTE);
  assert.equal(g.p.elsewhere, null);
  assert.equal(g.p.loadedPlan.id, TURN_ROUTE.id);
  assert.deepEqual(g.keys, [5500]);
  assert.ok(
    g.scope.logged.log
      .slice(logged)
      .some((l) =>
        l.startsWith("[SkyDemonConnect] Aa - Bb: counts at its start now, "),
      ),
  );
});

test("no route for the flight: after a turnaround where it didn't count, the newest route doesn't count by itself once flown again, as the aircraft lands at its start, but in the turnaround there", async () => {
  const g = await turnedShortOfStart();
  const inserts = g.inserted.length;
  // Off again, landed at its start, taxiing in slowly: still none.
  await flyAlong(g, TURN_ROUTE, [7.95]);
  await landAt(g, TURN_ROUTE, 8, 20);
  g.sim["GROUND VELOCITY"] = 10;
  g.later(3);
  await pollFor(g, TURN_ROUTE);
  assert.notEqual(g.p.setupFlew(), false);
  assert.equal(g.p.elsewhere, TURN_ROUTE.id);
  assert.equal(g.inserted.length, inserts);
  assert.ok(
    !g.scope.logged.log.some((l) => l.includes("counts at its start now")),
  );
  // The turnaround there decides: it counts, loaded and set up there.
  await standOnBlocks(g, TURN_ROUTE);
  await engineOff(g, TURN_ROUTE);
  g.later(3);
  await pollFor(g, TURN_ROUTE);
  assert.equal(g.p.elsewhere, null);
  assert.equal(g.p.loadedPlan.id, TURN_ROUTE.id);
  assert.deepEqual(g.keys.slice(g.before), [5500]);
  assert.ok(
    !g.scope.logged.log.some((l) => l.includes("counts at its start now")),
  );
});

test("no route for the flight: after a turnaround where it didn't count, a route from where the flight flown began counts at its start, but isn't loaded again nor set up, as in a turnaround there", async () => {
  // Flown from EDAA, VFR_ROUTE's start, landed 5.8 NM east of it.
  const g = await withAutopilot({
    "NUMBER OF ENGINES": 1,
    "ENG COMBUSTION:1": 1,
  });
  await pollFor(g, VFR_ROUTE);
  g.later = (s) => {
    g.sim["E:ZULU TIME"] = (g.sim["E:ZULU TIME"] || 36000) + s;
  };
  const keys = g.keys.length;
  const inserts = g.inserted.length;
  await flyAlong(g, VFR_ROUTE, [7.05, 7.1]);
  await landAt(g, VFR_ROUTE, 7.15);
  await standOnBlocks(g, VFR_ROUTE);
  await engineOff(g, VFR_ROUTE);
  g.later(3);
  await pollFor(g, VFR_ROUTE);
  assert.equal(g.p.elsewhere, VFR_ROUTE.id);
  // Taxied back within 5 NM of EDAA: it counts, nothing more.
  const all = g.all.length;
  g.sim["PLANE LONGITUDE"] = 7.12;
  g.later(60);
  await pollFor(g, VFR_ROUTE);
  g.later(3);
  await pollFor(g, VFR_ROUTE);
  assert.equal(g.p.elsewhere, null);
  assert.equal(g.inserted.length, inserts);
  assert.equal(g.keys.length, keys);
  assert.equal(g.all.length, all);
  assert.ok(
    g.scope.logged.log.some((l) =>
      l.startsWith(
        "[SkyDemonConnect] EDAA-EDBB: counts at its start now, not loaded by itself, as it starts where the flight flown began, ",
      ),
    ),
  );
  // Saved again, even unchanged: offered anew, loaded at its start, but
  // the cockpit left as it is.
  g.later(3);
  await pollFor(g, Object.assign({}, VFR_ROUTE, { savedAt: 2 }));
  assert.ok(g.inserted.length > inserts);
  assert.equal(g.keys.length, keys);
});

test("no route for the flight: after a takeoff from a stand on blocks with the engine running where it didn't count, the newest route doesn't count by itself as the aircraft lands at its start, but in the turnaround there", async () => {
  // VFR_ROUTE flown to EDBB, off again after a stand with the engine
  // running there: no route for that flight, as it starts at EDAA.
  const g = await landedAtEnd();
  await standOnBlocks(g, VFR_ROUTE);
  g.later(130);
  await pollFor(g, VFR_ROUTE);
  g.sim["GROUND VELOCITY"] = 10;
  g.later(3);
  await pollFor(g, VFR_ROUTE);
  await flyAlong(g, VFR_ROUTE, [7.8, 7.5, 7.2]);
  assert.equal(g.p.elsewhere, VFR_ROUTE.id);
  // Landed back at EDAA, taxiing in slowly: still none, as in the EFB
  // app, until the turnaround there.
  const inserts = g.inserted.length;
  await landAt(g, VFR_ROUTE, 7, 20);
  g.sim["GROUND VELOCITY"] = 10;
  g.later(3);
  await pollFor(g, VFR_ROUTE);
  assert.equal(g.p.elsewhere, VFR_ROUTE.id);
  assert.equal(g.inserted.length, inserts);
  await standOnBlocks(g, VFR_ROUTE);
  await engineOff(g, VFR_ROUTE);
  g.later(3);
  await pollFor(g, VFR_ROUTE);
  assert.equal(g.p.elsewhere, null);
  assert.ok(
    !g.scope.logged.log.some((l) => l.includes("counts at its start now")),
  );
});

/**
 * withAutopilot's G1000, of one engine, running, set up at VFR_ROUTE's
 * start, in flight as TURN_ROUTE, saved during the flight, came and was
 * asked about: in the G1000's dialog, or, g3000, in that of the G3000's
 * own ask, whose answers g.answer gives, true for LOAD, see askIn.
 * @param {boolean} [g3000]
 */
async function askedInFlight(g3000) {
  const g = await withAutopilot({
    "NUMBER OF ENGINES": 1,
    "ENG COMBUSTION:1": 1,
  });
  await pollFor(g, VFR_ROUTE);
  g.later = (s) => {
    g.sim["E:ZULU TIME"] = (g.sim["E:ZULU TIME"] || 36000) + s;
  };
  g.before = g.keys.length;
  /** @type {((accept: boolean) => void)[]} */
  const asks = [];
  g.asks = asks;
  if (g3000) {
    const ask = Object.assign(
      () => new Promise((resolve) => asks.push(resolve)),
      { close: () => 0 },
    );
    g.p.avionics = Object.assign({}, g.p.avionics, { ask });
  } else {
    g.p.ask = ((ask) => (route) => {
      ask(route);
      asks.push((accept) => g.dialog.accepts.at(-1)(null, accept));
    })(g.p.ask.bind(g.p));
  }
  g.answer = async (accept) => {
    asks.at(-1)(accept);
    await settle();
    await g.p.loads;
    await settle();
  };
  g.p.startedAt = 0;
  await flyAlong(g, VFR_ROUTE, [7.2, 7.5]);
  await pollFor(g, TURN_ROUTE);
  assert.equal(asks.length, 1);
  return g;
}

/**
 * Has g, of askedInFlight, fly on, land and turn around at 50° N
 * 7.85° E, 5.8 NM short of TURN_ROUTE's start: no route for the next
 * flight.
 */
async function turnShort(g) {
  await flyAlong(g, TURN_ROUTE, [7.8]);
  await landAt(g, TURN_ROUTE, 7.85);
  await standOnBlocks(g, TURN_ROUTE);
  await engineOff(g, TURN_ROUTE);
  g.later(3);
  await pollFor(g, TURN_ROUTE);
  assert.equal(g.p.setupFlew(), false);
  assert.equal(g.p.elsewhere, TURN_ROUTE.id);
}

/** Has g's aircraft taxi to TURN_ROUTE's start, 1.2 NM east: no move. */
async function taxiToStart(g, route = TURN_ROUTE) {
  g.sim["PLANE LONGITUDE"] = 7.88;
  g.later(60);
  await pollFor(g, route);
  assert.ok(!g.scope.logged.log.some((l) => l.includes("moved on the ground")));
}

test("no route for the flight: after a turnaround where it didn't count, a route answered with KEEP in flight is asked about again at its start, not loaded by itself, and LOAD sets up", async () => {
  for (const g3000 of [false, true]) {
    const g = await askedInFlight(g3000);
    await g.answer(false);
    await turnShort(g);
    assert.equal(g.asks.length, 1);
    await taxiToStart(g);
    assert.equal(g.p.elsewhere, null);
    assert.equal(g.asks.length, 2);
    assert.equal(g.p.loadedPlan.id, "r");
    assert.equal(g.keys.length, g.before);
    assert.ok(
      g.scope.logged.log.some((l) =>
        l.startsWith(
          "[SkyDemonConnect] Aa - Bb: asked about again at its start now, answered with KEEP before, ",
        ),
      ),
    );
    await g.answer(true);
    assert.equal(g.p.loadedPlan.id, "r2");
    assert.equal(g.p.declined, null);
    assert.deepEqual(g.keys.slice(g.before), [5500]);
  }
});

test("no route for the flight: a route answered with KEEP in flight is asked about again where MSFS moves the aircraft straight to its start, not loaded by itself, and LOAD sets up", async () => {
  const g = await withAutopilot({
    "NUMBER OF ENGINES": 1,
    "ENG COMBUSTION:1": 1,
  });
  await pollFor(g, VFR_ROUTE);
  g.p.startedAt = 0;
  const asks = [];
  g.p.ask = ((ask) => (route) => {
    ask(route);
    asks.push((accept) => g.dialog.accepts.at(-1)(null, accept));
  })(g.p.ask.bind(g.p));
  const answer = async (/** @type {boolean} */ accept) => {
    asks.at(-1)(accept);
    await settle();
    await g.p.loads;
    await settle();
  };
  // Saved away from its start, answered with KEEP.
  await pollFor(g, TURN_ROUTE);
  assert.equal(asks.length, 1);
  await answer(false);
  assert.notEqual(g.p.declined, null);
  const keys = g.keys.length;
  // Moved to its start, EDBB.
  g.sim["PLANE LONGITUDE"] = 8;
  await pollFor(g, TURN_ROUTE);
  await pollFor(g, TURN_ROUTE);
  assert.ok(g.scope.logged.log.some((l) => l.includes("moved on the ground")));
  assert.equal(asks.length, 2);
  assert.equal(g.p.loadedPlan.id, VFR_ROUTE.id);
  assert.equal(g.keys.length, keys);
  assert.ok(
    g.scope.logged.log.some((l) =>
      l.startsWith(
        "[SkyDemonConnect] Aa - Bb: asked about again at its start after the move, answered with KEEP before, ",
      ),
    ),
  );
  await answer(true);
  assert.equal(g.p.loadedPlan.id, TURN_ROUTE.id);
  assert.equal(g.p.declined, null);
  assert.deepEqual(g.keys.slice(keys), [5500]);
});

test("no route for the flight: a route loaded with LOAD away from its start, another set up before, only sets up where MSFS moves the aircraft to its start; its plan changed since, it is asked about again there", async () => {
  for (const changed of [false, true]) {
    const g = await withAutopilot({});
    await pollFor(g, VFR_ROUTE);
    g.p.startedAt = 0;
    await pollFor(g, TURN_ROUTE);
    const answer = async () => {
      g.dialog.accepts.at(-1)(null, true);
      await settle();
      await g.p.loads;
      await settle();
    };
    await answer();
    assert.equal(g.p.loadedPlan.id, TURN_ROUTE.id);
    if (changed) {
      g.fms.legs.push({ leg: { type: 1, fixIcao: "WED    XYZ  " } });
    }
    const asked = g.dialog.accepts.length;
    const inserts = g.inserted.length;
    const keys = g.keys.length;
    // Moved to its start, EDBB.
    g.sim["PLANE LONGITUDE"] = 8;
    await pollFor(g, TURN_ROUTE);
    await pollFor(g, TURN_ROUTE);
    assert.ok(
      g.scope.logged.log.some((l) => l.includes("moved on the ground")),
    );
    assert.equal(g.inserted.length, inserts);
    assert.equal(g.dialog.accepts.length, asked + (changed ? 1 : 0));
    if (changed) {
      assert.equal(g.keys.length, keys);
      await answer();
    }
    assert.deepEqual(g.keys.slice(keys), [5500]);
  }
});

test("no route for the flight: after a turnaround where it didn't count, a route loaded with LOAD in flight, still held as loaded, sets up at its start, not loaded again", async () => {
  const g = await askedInFlight();
  await g.answer(true);
  assert.equal(g.p.loadedPlan.id, "r2");
  await turnShort(g);
  const inserts = g.inserted.length;
  assert.equal(g.keys.length, g.before);
  await taxiToStart(g);
  assert.equal(g.p.elsewhere, null);
  assert.equal(g.inserted.length, inserts);
  assert.equal(g.asks.length, 1);
  assert.deepEqual(g.keys.slice(g.before), [5500]);
  assert.ok(
    g.scope.logged.log.some((l) =>
      l.startsWith(
        "[SkyDemonConnect] Aa - Bb: set up at its start now, as loaded before, ",
      ),
    ),
  );
});

test("no route for the flight: after a turnaround where it didn't count, a route answered with KEEP whose ask again at its start fails is asked again with the next answer, not loaded by itself over KEEP", async () => {
  for (const g3000 of [false, true]) {
    const g = await askedInFlight(g3000);
    await g.answer(false);
    await turnShort(g);
    const inserts = g.inserted.length;
    const errors = g.scope.logged.error.length;
    // The dialog fails to open once, or the G3000's request rejects.
    if (g3000) {
      const ask = g.p.avionics.ask;
      let tries = 0;
      g.p.avionics = Object.assign({}, g.p.avionics, {
        ask: Object.assign(
          (/** @type {string} */ text, /** @type {string} */ what) =>
            ++tries === 1
              ? Promise.reject(new Error("request failed"))
              : ask(text, what),
          { close: () => 0 },
        ),
      });
    } else {
      const ask = g.p.ask;
      let tries = 0;
      g.p.ask = (route) => {
        if (++tries === 1) {
          throw new Error("no dialog");
        }
        return ask(route);
      };
    }
    await taxiToStart(g);
    g.later(3);
    await pollFor(g, TURN_ROUTE);
    assert.deepEqual(notOffered(g, errors), [
      "[SkyDemonConnect] Aa - Bb not offered (G1000 error), trying again",
    ]);
    assert.equal(g.inserted.length, inserts, String(g3000));
    assert.equal(g.p.loadedPlan.id, "r");
    assert.equal(g.asks.length, 2);
    assert.ok(
      g.scope.logged.log.some((l) =>
        l.startsWith(
          "[SkyDemonConnect] Aa - Bb: asked about again, answered with KEEP before, ",
        ),
      ),
    );
    // LOAD then sets up, as at its start.
    await g.answer(true);
    assert.equal(g.p.loadedPlan.id, "r2");
    assert.deepEqual(g.keys.slice(g.before), [5500]);
  }
});

test("no route for the flight: after a turnaround where it didn't count, a route whose load failed for good counts at its start, but isn't loaded by itself, left to the EFB app", async () => {
  const g = await withAutopilot({
    "NUMBER OF ENGINES": 1,
    "ENG COMBUSTION:1": 1,
  });
  await pollFor(g, VFR_ROUTE);
  g.later = (s) => {
    g.sim["E:ZULU TIME"] = (g.sim["E:ZULU TIME"] || 36000) + s;
  };
  g.p.startedAt = 0;
  await flyAlong(g, VFR_ROUTE, [7.2, 7.5]);
  await pollFor(g, TURN_ROUTE);
  // Its load, chosen with LOAD, and the one after it refused.
  const empty = g.fms.emptyPrimaryFlightPlan;
  g.fms.emptyPrimaryFlightPlan = () => Promise.reject(new Error("refused"));
  g.dialog.accepts.at(-1)(null, true);
  await g.p.loads;
  await pollFor(g, TURN_ROUTE);
  assert.equal(g.p.failedSave.loadFailed, true);
  g.fms.emptyPrimaryFlightPlan = empty;
  await turnShort(g);
  const failed = new RegExp("&failed=" + TURN_ROUTE.id + "&");
  assert.match(g.p.pollUrl(), failed);
  const inserts = g.inserted.length;
  const keys = g.keys.length;
  await taxiToStart(g);
  g.later(3);
  await pollFor(g, TURN_ROUTE);
  assert.equal(g.p.elsewhere, null);
  assert.equal(g.inserted.length, inserts);
  assert.equal(g.keys.length, keys);
  assert.match(g.p.pollUrl(), failed);
  assert.ok(
    g.scope.logged.log.some((l) =>
      l.startsWith(
        "[SkyDemonConnect] Aa - Bb: counts at its start now, not loaded by itself, as its load failed for good, ",
      ),
    ),
  );
});

/**
 * withAutopilot's G1000 on the ground at 50° N 7.85° E, 5.8 NM short of
 * TURN_ROUTE's start, as TURN_ROUTE, saved during the flight, came and
 * was asked about, in the G1000's dialog, which tells whose question it
 * shows and closes, or, g3000, in that of the G3000's own ask, whose
 * answers g.answer gives, true for LOAD. g.asks are the questions asked,
 * g.closed how many were closed by the plugin.
 * @param {boolean} [g3000]
 */
async function askedElsewhere(g3000) {
  const g = await withAutopilot(
    { "PLANE LONGITUDE": 7.85, "NUMBER OF ENGINES": 1, "ENG COMBUSTION:1": 1 },
    { timers: [2000, 500, 0] },
  );
  g.later = (s) => {
    g.sim["E:ZULU TIME"] = (g.sim["E:ZULU TIME"] || 36000) + s;
  };
  g.p.startedAt = 0;
  /** @type {((accept: boolean) => void)[]} */
  const asks = [];
  g.asks = asks;
  g.closed = 0;
  let open = false;
  if (g3000) {
    const ask = Object.assign(
      () =>
        new Promise((resolve) => {
          open = true;
          asks.push((accept) => {
            open = false;
            resolve(accept);
          });
        }),
      {
        // Closed, it ends as KEEP.
        close: () => {
          if (!open) {
            return 0;
          }
          g.closed++;
          asks.at(-1)(false);
          return 1;
        },
      },
    );
    g.p.avionics = Object.assign({}, g.p.avionics, { ask });
  } else {
    const views = g.p.binder.viewService;
    g.dialog.inputData = { get: () => g.dialog.input };
    views.activeViewKey = { get: () => (open ? "MessageDialog" : "") };
    views.activeView = { get: () => (open ? g.dialog : null) };
    views.closeActiveView = () => {
      open = false;
      g.closed++;
      g.dialog.closes.at(-1)();
    };
    g.p.ask = ((ask) => (route) => {
      ask(route);
      open = true;
      asks.push((accept) => {
        open = false;
        g.dialog.accepts.at(-1)(null, accept);
      });
    })(g.p.ask.bind(g.p));
  }
  g.answer = async (accept) => {
    asks.at(-1)(accept);
    await settle();
    await g.p.loads;
    await settle();
  };
  await pollFor(g, TURN_ROUTE);
  await pollFor(g, TURN_ROUTE);
  assert.equal(asks.length, 1);
  assert.deepEqual(g.inserted, []);
  return g;
}

/** What g's plugin logged of TURN_ROUTE that starts with what. */
function saidOfTurn(g, what) {
  return g.scope.logged.log.filter((l) =>
    l.startsWith("[SkyDemonConnect] Aa - Bb: " + what),
  );
}

test("a route saved during the flight and asked about elsewhere, its question still open, loads by itself once the aircraft is at its start, the question closed first, and sets up", async () => {
  for (const g3000 of [false, true]) {
    const g = await askedElsewhere(g3000);
    await taxiToStart(g);
    await settle();
    assert.equal(g.closed, 1);
    assert.equal(g.p.pending, null);
    // Closed by the plugin: no KEEP of the pilot's.
    assert.equal(g.p.declined, null);
    assert.equal(g.p.loadedPlan.id, TURN_ROUTE.id);
    assert.equal(toldOf(g.p)[0], "loaded");
    assert.deepEqual(g.keys, [5500]);
    assert.equal(saidOfTurn(g, "loaded by itself, at its start").length, 1);
    // Once, and its LOAD, pressed too late, loads nothing.
    const inserts = g.inserted.length;
    g.asks[0](true);
    await pollFor(g, TURN_ROUTE);
    assert.equal(g.inserted.length, inserts);
    assert.equal(g.asks.length, 1);
    assert.deepEqual(g.keys, [5500]);
  }
});

test("a route asked about elsewhere, its question closed with CLR, or taken by the G1000 for its own, loads by itself at its start, not asked about again", async () => {
  for (const how of ["closed", "taken"]) {
    const g = await askedElsewhere();
    if (how === "closed") {
      g.p.binder.viewService.closeActiveView();
      await settle();
      assert.equal(g.p.pending, null);
    } else {
      // The G1000's own question, closed only at the start: ours, which
      // it dropped, isn't asked again there, see askAgain.
      g.dialog.input = { inputString: "Activate the flight plan?" };
      await pollFor(g, TURN_ROUTE);
      assert.equal(g.asks.length, 1);
      assert.equal(g.p.pending.id, TURN_ROUTE.id);
      g.p.binder.viewService.activeViewKey = { get: () => "MapPage" };
    }
    assert.deepEqual(g.inserted, []);
    await taxiToStart(g);
    assert.equal(g.asks.length, 1, how);
    assert.equal(g.p.loadedPlan.id, TURN_ROUTE.id, how);
    assert.deepEqual(g.keys, [5500], how);
  }
});

test("a route asked about elsewhere and answered with KEEP is asked about again at its start, once, not loaded by itself, and LOAD sets up", async () => {
  for (const g3000 of [false, true]) {
    for (const accept of [false, true]) {
      const g = await askedElsewhere(g3000);
      assert.deepEqual(toldOf(g.p), ["asked", TURN_ROUTE.id, null]);
      await g.answer(false);
      g.later(60);
      await pollFor(g, TURN_ROUTE);
      assert.equal(g.asks.length, 1);
      assert.deepEqual(toldOf(g.p), ["kept", TURN_ROUTE.id, null]);
      await taxiToStart(g);
      assert.equal(g.asks.length, 2);
      assert.deepEqual(toldOf(g.p), ["asked", TURN_ROUTE.id, null]);
      assert.deepEqual(g.inserted, []);
      assert.equal(
        saidOfTurn(
          g,
          "asked about again at its start now, answered with KEEP before",
        ).length,
        1,
      );
      await g.answer(accept);
      g.later(60);
      await pollFor(g, TURN_ROUTE);
      assert.equal(g.asks.length, 2);
      assert.equal(toldOf(g.p)[0], accept ? "loaded" : "kept");
      assert.equal(g.inserted.length > 0, accept);
      assert.deepEqual(g.keys, accept ? [5500] : []);
    }
  }
});

test("a route asked about elsewhere and answered with KEEP at its start by then isn't asked about again there", async () => {
  const g = await askedElsewhere();
  g.sim["PLANE LONGITUDE"] = 7.88;
  await g.answer(false);
  g.later(60);
  await pollFor(g, TURN_ROUTE);
  await pollFor(g, TURN_ROUTE);
  assert.equal(g.asks.length, 1);
  assert.deepEqual(g.inserted, []);
});

test("a route whose question can't be shown in flight is asked about, not loaded by itself, as it is tried again once the aircraft landed at its start", async () => {
  const g = await withAutopilot({
    "NUMBER OF ENGINES": 1,
    "ENG COMBUSTION:1": 1,
  });
  await pollFor(g, VFR_ROUTE);
  g.later = (s) => {
    g.sim["E:ZULU TIME"] = (g.sim["E:ZULU TIME"] || 36000) + s;
  };
  g.p.startedAt = 0;
  const ask = g.p.ask;
  g.p.ask = () => {
    throw new Error("no dialog");
  };
  await flyAlong(g, VFR_ROUTE, [7.2, 7.5]);
  await pollFor(g, TURN_ROUTE);
  await pollFor(g, TURN_ROUTE);
  await landAt(g, TURN_ROUTE, 8, 20);
  g.sim["GROUND VELOCITY"] = 10;
  const asked = g.dialog.accepts.length;
  const inserts = g.inserted.length;
  g.p.ask = ask;
  g.p.askFailed.at = Date.now();
  await pollFor(g, TURN_ROUTE);
  assert.notEqual(g.p.setupFlew(), false);
  assert.equal(g.dialog.accepts.length, asked + 1);
  assert.equal(g.inserted.length, inserts);
});

test("a route asked about elsewhere and loaded with LOAD isn't loaded or asked about again at its start, also with its plan changed since, but sets up there", async () => {
  for (const changed of [false, true]) {
    const g = await askedElsewhere();
    await g.answer(true);
    assert.equal(g.p.loadedPlan.id, TURN_ROUTE.id);
    if (changed) {
      g.fms.legs.push({ leg: { type: 1, fixIcao: "WED    XYZ  " } });
    }
    const inserts = g.inserted.length;
    assert.deepEqual(g.keys, []);
    assert.match(g.p.setup.state, /not at the route's start/);
    await taxiToStart(g);
    g.later(3);
    await pollFor(g, TURN_ROUTE);
    assert.equal(g.inserted.length, inserts);
    assert.equal(g.asks.length, 1);
    assert.deepEqual(g.keys, [5500]);
  }
});

test("a route asked about elsewhere on the ground and loaded with LOAD once in the air, SkyDemonConnect not answering, sets up nothing", async () => {
  const g = await askedElsewhere();
  Object.assign(g.sim, {
    "SIM ON GROUND": 0,
    "GROUND VELOCITY": 90,
    "PLANE ALT ABOVE GROUND": 1000,
  });
  for (const lon of [7.86, 7.95]) {
    g.sim["PLANE LONGITUDE"] = lon;
    g.later(60);
    g.net.fetch = () => Promise.reject(new Error("refused"));
    g.p.lookBlocks();
    await g.p.pollOnce();
  }
  assert.equal(g.p.setupFlew(), true);
  await g.answer(true);
  assert.equal(g.p.loadedPlan.id, TURN_ROUTE.id);
  assert.equal(g.p.setupFor, null);
  assert.equal(g.p.setup.state, "");
  assert.deepEqual(g.keys, []);
});

test("a route asked about elsewhere, flown to its start and turned around there while SkyDemonConnect didn't answer, loads and sets up once it answers, or, after KEEP, is asked about again, once", async () => {
  for (const kept of [false, true]) {
    const g = await askedElsewhere();
    if (kept) {
      await g.answer(false);
    }
    const pollOnce = g.p.pollOnce.bind(g.p);
    g.p.pollOnce = () => {
      g.net.fetch = () => Promise.reject(new Error("refused"));
      return pollOnce();
    };
    await flyAlong(g, TURN_ROUTE, [7.88, 7.95]);
    await landAt(g, TURN_ROUTE, 8, 20);
    await standOnBlocks(g, TURN_ROUTE);
    await engineOff(g, TURN_ROUTE);
    assert.deepEqual(g.inserted, []);
    g.p.pollOnce = pollOnce;
    await pollFor(g, TURN_ROUTE);
    const inserts = g.inserted.length;
    g.later(3);
    await pollFor(g, TURN_ROUTE);
    assert.equal(g.inserted.length, inserts);
    assert.equal(inserts > 0, !kept);
    assert.deepEqual(g.keys, kept ? [] : [5500]);
    assert.equal(g.asks.length, kept ? 2 : 1);
  }
});

test("a route asked about elsewhere on the ground isn't loaded by itself as the aircraft lands at its start, also while SkyDemonConnect didn't answer on the way", async () => {
  for (const down of [false, true]) {
    const g = await askedElsewhere();
    assert.equal(g.p.waiting.asked, true);
    const fly = async () => {
      await flyAlong(g, TURN_ROUTE, [7.88, 7.95]);
      await landAt(g, TURN_ROUTE, 8, 20);
    };
    if (down) {
      const pollOnce = g.p.pollOnce.bind(g.p);
      g.p.pollOnce = () => {
        g.net.fetch = () => Promise.reject(new Error("refused"));
        return pollOnce();
      };
      await fly();
      g.p.pollOnce = pollOnce;
    } else {
      await fly();
    }
    g.sim["GROUND VELOCITY"] = 10;
    g.later(3);
    await pollFor(g, TURN_ROUTE);
    assert.deepEqual(g.inserted, [], String(down));
    assert.equal(g.p.waiting, null);
    assert.equal(
      saidOfTurn(g, "not loaded by itself at its start, as flown since").length,
      1,
    );
    // The turnaround there loads it.
    await standOnBlocks(g, TURN_ROUTE);
    await engineOff(g, TURN_ROUTE);
    g.later(3);
    await pollFor(g, TURN_ROUTE);
    assert.equal(g.p.loadedPlan.id, TURN_ROUTE.id);
    assert.deepEqual(g.keys, [5500]);
    assert.equal(g.asks.length, 1);
  }
});

test("a route that comes at the stand after a turnaround elsewhere, saved during the flight and asked about or saved before it, loads by itself once the aircraft is at its start before it has flown again", async () => {
  for (const savedAt of [9e15, 1]) {
    const g = await turnedShortOfStart();
    g.p.startedAt = 1000;
    const route = Object.assign({}, TURN_ROUTE, { id: "r3", savedAt });
    const asked = g.dialog.accepts.length;
    const inserts = g.inserted.length;
    for (let i = 0; i < 2; i++) {
      g.later(3);
      await pollFor(g, route);
    }
    assert.equal(g.dialog.accepts.length, asked + (savedAt > 1000 ? 1 : 0));
    assert.equal(g.inserted.length, inserts);
    g.sim["PLANE LONGITUDE"] = 7.88;
    g.later(60);
    await pollFor(g, route);
    assert.equal(g.p.loadedPlan.id, "r3");
    assert.deepEqual(g.keys.slice(g.before), [5500]);
  }
});

test("a question about a route answered with KEEP that can't be shown, however often, never has it told as failed to load, and is asked again at a calm pace", async () => {
  for (const g3000 of [false, true]) {
    const g = await askedElsewhere(g3000);
    await g.answer(false);
    const errors = g.scope.logged.error.length;
    let tries = 0;
    let broken = true;
    if (g3000) {
      const ask = g.p.avionics.ask;
      g.p.avionics = Object.assign({}, g.p.avionics, {
        ask: Object.assign(
          () => {
            tries++;
            return broken ? Promise.reject(new Error("request failed")) : ask();
          },
          { close: () => 0 },
        ),
      });
    } else {
      const ask = g.p.ask;
      g.p.ask = (route) => {
        tries++;
        if (broken) {
          throw new Error("no dialog");
        }
        ask(route);
      };
    }
    await taxiToStart(g);
    for (let i = 0; i < 5; i++) {
      await pollFor(g, TURN_ROUTE);
    }
    assert.equal(tries, 2);
    g.p.askFailed.at = Date.now();
    for (let i = 0; i < 5; i++) {
      await pollFor(g, TURN_ROUTE);
      assert.doesNotMatch(g.p.pollUrl(), /&failed=/);
    }
    assert.equal(tries, 3);
    assert.deepEqual(notOffered(g, errors), [
      "[SkyDemonConnect] Aa - Bb not offered (G1000 error), trying again",
      "[SkyDemonConnect] Aa - Bb not offered (G1000 error), again",
      "[SkyDemonConnect] Aa - Bb not offered (G1000 error), again",
    ]);
    assert.deepEqual(g.inserted, []);
    // It shows again: LOAD loads and sets up.
    broken = false;
    g.p.askFailed.at = Date.now();
    await pollFor(g, TURN_ROUTE);
    assert.equal(g.asks.length, 2);
    await g.answer(true);
    assert.equal(g.p.loadedPlan.id, TURN_ROUTE.id);
    assert.deepEqual(g.keys, [5500]);
  }
});

test("a route answered with KEEP and saved again as the same route, e.g. with other fuel, before or after the answer, is still asked about again at its start, not loaded by itself", async () => {
  const again = Object.assign({}, TURN_ROUTE, { savedAt: 9e15 });
  for (const how of ["after", "before", "moved"]) {
    const g = await askedElsewhere();
    if (how === "before") {
      await pollFor(g, again);
    }
    await g.answer(false);
    await pollFor(g, again);
    assert.equal(g.asks.length, 1, how);
    // By taxi, or as MSFS moves it there, as after a set-up before.
    if (how === "moved") {
      g.p.setup.moved = () => true;
      g.p.decidedPos = { lat: 50, lon: 7 };
    }
    g.sim["PLANE LONGITUDE"] = 7.88;
    g.later(60);
    await pollFor(g, again);
    assert.equal(g.asks.length, 2, how);
    assert.deepEqual(g.inserted, [], how);
    // Saved once more with the question open: LOAD ends the KEEP.
    await pollFor(g, Object.assign({}, again, { savedAt: 9e15 + 2 }));
    await g.answer(true);
    assert.equal(g.p.declined, null, how);
    assert.equal(g.p.loadedPlan.id, TURN_ROUTE.id, how);
    assert.deepEqual(g.keys, [5500], how);
  }
});

test("a question that couldn't be shown and falls due as MSFS moves the aircraft to the route's start loads or asks once there, not twice in the same poll", async () => {
  for (const kept of [false, true]) {
    const g = await askedElsewhere();
    if (kept) {
      await g.answer(false);
    }
    g.p.askFailed = { id: "r2", savedAt: 1, key: "r2@1", at: Date.now() };
    g.p.setup.moved = () => true;
    g.p.decidedPos = { lat: 50, lon: 7 };
    let loads = 0;
    g.p.load = ((load) => (route, unasked) => {
      loads++;
      return load(route, unasked);
    })(g.p.load.bind(g.p));
    g.sim["PLANE LONGITUDE"] = 7.88;
    g.later(60);
    await pollFor(g, TURN_ROUTE);
    await pollFor(g, TURN_ROUTE);
    assert.ok(
      g.scope.logged.log.some((l) => l.includes("moved on the ground")),
    );
    assert.equal(loads, kept ? 0 : 1);
    assert.equal(g.asks.length, kept ? 2 : 1);
  }
});

test("a route asked about elsewhere whose load, chosen with LOAD, is refused once, sets up at its start as loaded by the retry, but not once flown", async () => {
  for (const flown of [false, true]) {
    const g = await askedElsewhere();
    const empty = g.fms.emptyPrimaryFlightPlan;
    g.fms.emptyPrimaryFlightPlan = () => Promise.reject(new Error("refused"));
    await g.answer(true);
    assert.equal(g.p.loadedPlan, null);
    g.fms.emptyPrimaryFlightPlan = empty;
    if (flown) {
      // No answer until it has flown.
      Object.assign(g.sim, {
        "SIM ON GROUND": 0,
        "GROUND VELOCITY": 90,
        "PLANE ALT ABOVE GROUND": 1000,
      });
      for (const lon of [7.86, 7.95]) {
        g.sim["PLANE LONGITUDE"] = lon;
        g.later(60);
        await pollWithout(g, "SkyDemon's routes are still being read");
      }
    }
    await pollFor(g, TURN_ROUTE);
    assert.equal(g.p.loadedPlan.id, TURN_ROUTE.id);
    assert.equal(g.asks.length, 1);
    assert.equal(g.p.setupFor, flown ? null : TURN_ROUTE.id);
    if (!flown) {
      const inserts = g.inserted.length;
      await taxiToStart(g);
      g.later(3);
      await pollFor(g, TURN_ROUTE);
      assert.equal(g.inserted.length, inserts);
      assert.deepEqual(g.keys, [5500]);
    }
  }
});

test("a route the avionics have no dialog to ask about, told as failed for the EFB app to send, isn't loaded by the plugin at its start too", async () => {
  const g = await askedElsewhere(true);
  g.p.avionics = Object.assign({}, g.p.avionics, {
    ask: Object.assign(
      () => {
        throw Object.assign(new Error("no dialog"), { noDialog: true });
      },
      { close: () => 0 },
    ),
  });
  const route = Object.assign({}, TURN_ROUTE, { id: "r3" });
  const errors = g.scope.logged.error.length;
  await pollFor(g, route);
  assert.match(g.p.pollUrl(), /&failed=r3&/);
  assert.deepEqual(toldOf(g.p), [
    "unasked",
    "r3",
    "Aa - Bb not offered (G1000 error)",
  ]);
  await pollFor(g, route);
  assert.deepEqual(notOffered(g, errors), [
    "[SkyDemonConnect] Aa - Bb not offered: tap Send to avionics in the EFB",
  ]);
  g.sim["PLANE LONGITUDE"] = 7.88;
  g.later(60);
  await pollFor(g, route);
  assert.deepEqual(g.inserted, []);
  assert.deepEqual(g.keys, []);
  assert.match(g.p.pollUrl(), /&failed=r3&/);
});

test("a route asked about elsewhere, which then is no route for the flight, is asked about again once at its start, not twice in the same poll", async () => {
  const g = await askedElsewhere();
  await g.answer(false);
  g.p.elsewhere = TURN_ROUTE.id;
  assert.equal(g.p.waiting.asked, true);
  await taxiToStart(g);
  assert.equal(g.asks.length, 2);
  assert.equal(g.p.elsewhere, null);
});

/**
 * withAutopilot's G1000 set up at VFR_ROUTE's start and in flight, where
 * TURN_ROUTE, saved during the flight, can't be asked about, twice:
 * g.tries counts the asks, g.broken whether they fail.
 */
async function askBrokenInFlight() {
  const g = await withAutopilot({
    "NUMBER OF ENGINES": 1,
    "ENG COMBUSTION:1": 1,
  });
  await pollFor(g, VFR_ROUTE);
  g.later = (s) => {
    g.sim["E:ZULU TIME"] = (g.sim["E:ZULU TIME"] || 36000) + s;
  };
  g.p.startedAt = 0;
  g.tries = 0;
  g.broken = true;
  g.p.ask = ((ask) => (route) => {
    g.tries++;
    if (g.broken) {
      throw new Error("no dialog");
    }
    ask(route);
  })(g.p.ask.bind(g.p));
  await flyAlong(g, VFR_ROUTE, [7.2, 7.5]);
  await pollFor(g, TURN_ROUTE);
  await pollFor(g, TURN_ROUTE);
  assert.equal(g.tries, 2);
  return g;
}

test("a route whose question couldn't be shown isn't asked about any more once it is no route for the flight", async () => {
  const g = await askBrokenInFlight();
  assert.deepEqual(toldOf(g.p), [
    "unasked",
    TURN_ROUTE.id,
    "Aa - Bb not offered (G1000 error)",
  ]);
  g.p.askFailed.at = Date.now() + 1e9;
  await turnShort(g);
  if (g.p.askFailed) {
    g.p.askFailed.at = Date.now();
  }
  g.broken = false;
  g.later(60);
  await pollFor(g, TURN_ROUTE);
  assert.equal(g.tries, 2);
  assert.equal(g.p.elsewhere, TURN_ROUTE.id);
  assert.equal(toldOf(g.p)[0], "none");
  // Nor told as tried again, should it count again.
  assert.equal(g.p.routeTold.state, "old");
});

test("a route whose question couldn't be shown is told as asked once it is, and as loaded while the flight plan holds it", async () => {
  const g = await askBrokenInFlight();
  g.p.holdsRoute = () => true;
  g.p.loaded = { route: TURN_ROUTE, plan: null, text: "Aa - Bb loaded" };
  g.p.askFailed.at = Date.now();
  await pollFor(g, TURN_ROUTE);
  assert.equal(g.tries, 3);
  assert.deepEqual(toldOf(g.p), ["loaded", TURN_ROUTE.id, "Aa - Bb loaded"]);
  g.broken = false;
  g.p.askFailed.at = Date.now();
  await pollFor(g, TURN_ROUTE);
  assert.deepEqual(toldOf(g.p), ["asked", TURN_ROUTE.id, null]);
});

test("a route saved before the flight whose question can't be shown at its start is to be saved again, the start left since", async () => {
  const g = await withAutopilot({});
  g.fms.legs.push({ leg: { type: 1, fixIcao: "WED    XYZ  " } });
  g.p.ask = () => {
    throw new Error("no dialog");
  };
  const text =
    "[SkyDemonConnect] Aa - Bb not loaded: the aircraft moved off first";
  g.p.startedAt = 1000;
  g.sim["PLANE LONGITUDE"] = 7.88;
  await pollFor(g, TURN_ROUTE);
  await pollFor(g, TURN_ROUTE);
  assert.ok(g.p.askFailed);
  g.sim["PLANE LONGITUDE"] = 7.85;
  g.p.askFailed.at = Date.now();
  await pollFor(g, TURN_ROUTE);
  await pollFor(g, TURN_ROUTE);
  assert.deepEqual(
    g.scope.logged.error.filter((l) => l.includes("moved off first")),
    [text],
  );
  assert.equal(toldOf(g.p)[0], "old");
});

test("a takeoff after a stand on blocks with the engine running: a route that starts there, whose question couldn't be shown, loads by itself in a turnaround at its start, not asked as the retry", async () => {
  const k = await liftedOffTellingNothing();
  let tries = 0;
  k.p.ask = () => {
    tries++;
    throw new Error("no dialog");
  };
  await pollFor(k, TURN_ROUTE);
  assert.equal(tries, 2);
  assert.equal(k.p.liftRetry, "r2@1");
  // 3 NM on, within its start still, but not where it took off.
  await landAt(k, TURN_ROUTE, 8.08, 20);
  await standOnBlocks(k, TURN_ROUTE);
  await engineOff(k, TURN_ROUTE);
  k.later(3);
  await pollFor(k, TURN_ROUTE);
  assert.equal(tries, 2);
  assert.equal(k.p.loadedPlan.id, TURN_ROUTE.id);
});

/** route as the pilot picks it in SkyDemonConnect, at savedAt. */
function pickOf(route, savedAt) {
  return Object.assign({}, route, { picked: true, savedAt });
}

/** What g's plugin logged with text, its MFD's texts among it. */
function saidOf(g, text) {
  return g.scope.logged.log
    .concat(g.scope.logged.error)
    .filter((l) => l.includes(text));
}

test("moved on the ground, a route from elsewhere that comes, or is picked, with the same answer is no route there: neither offered nor asked about", async () => {
  for (const route of [
    FAR_NAV_ROUTE,
    pickOf(FAR_NAV_ROUTE, Date.now() + 60000),
  ]) {
    const g = await withCockpit();
    await pollFor(g, NAV_ROUTE);
    assert.equal(toldOf(g.p)[0], "loaded");
    g.sim["PLANE LONGITUDE"] = 8;
    await pollFor(g, route);
    await pollFor(g, route);
    assert.deepEqual(toldOf(g.p), ["none", FAR_NAV_ROUTE.id, null]);
    assert.equal(g.p.pending, null);
    assert.equal(saidOf(g, "No route for this flight: Aa - Bb").length, 1);
    assert.equal(saidOf(g, "not loaded: saved before flight").length, 0);
    assert.equal(g.p.setup.setupRoute.id, "airport:EDBB");
  }
});

test("a route picked and asked about elsewhere, its question still open, loads by itself at its start and sets up, also with SkyDemonConnect down meanwhile and started again, which forgets the pick", async () => {
  for (const restarted of [false, true]) {
    const g = await askedElsewhere();
    const pick = pickOf(TURN_ROUTE, 100);
    await pollFor(g, pick);
    // Asked anew, as picked.
    assert.equal(g.asks.length, 2);
    assert.deepEqual(toldOf(g.p), ["asked", TURN_ROUTE.id, null]);
    if (restarted) {
      await pollFor(g, DOWN);
      g.later(60);
      await pollFor(g, DOWN);
      assert.equal(g.asks.length, 2);
    }
    await taxiToStart(g, restarted ? TURN_ROUTE : pick);
    assert.equal(g.closed, 1);
    assert.equal(g.p.pending, null);
    assert.equal(g.p.loadedPlan.id, TURN_ROUTE.id);
    assert.equal(toldOf(g.p)[0], "loaded");
    assert.deepEqual(g.keys, [5500]);
    const inserts = g.inserted.length;
    g.later(60);
    await pollFor(g, restarted ? TURN_ROUTE : pick);
    assert.equal(g.inserted.length, inserts);
    assert.equal(g.asks.length, 2);
  }
});

test("a route answered with KEEP elsewhere and picked again is asked about anew; answered with KEEP once more, asked about again at its start, where one more pick loads it by itself", async () => {
  for (const g3000 of [false, true]) {
    const g = await askedElsewhere(g3000);
    await g.answer(false);
    assert.equal(toldOf(g.p)[0], "kept");
    const pick = pickOf(TURN_ROUTE, 100);
    await pollFor(g, pick);
    assert.equal(g.asks.length, 2);
    assert.equal(g.p.declined, null);
    assert.equal(
      saidOfTurn(g, "asked about again, answered with KEEP before").length,
      0,
    );
    assert.deepEqual(toldOf(g.p), ["asked", TURN_ROUTE.id, null]);
    await g.answer(false);
    assert.deepEqual(toldOf(g.p), ["kept", TURN_ROUTE.id, null]);
    // The pick counts once.
    g.later(60);
    await pollFor(g, pick);
    assert.equal(g.asks.length, 2);

    await taxiToStart(g, pick);
    assert.equal(g.asks.length, 3);
    assert.deepEqual(toldOf(g.p), ["asked", TURN_ROUTE.id, null]);
    assert.deepEqual(g.inserted, []);
    await g.answer(false);
    await pollFor(g, pickOf(TURN_ROUTE, 200));
    assert.equal(g.asks.length, 3);
    assert.equal(g.p.loadedPlan.id, TURN_ROUTE.id);
    assert.equal(toldOf(g.p)[0], "loaded");
    assert.deepEqual(g.keys, [5500]);
  }
});

test("a route picked and answered with KEEP elsewhere, SkyDemonConnect started again since, which forgets the pick, is asked about again at its start", async () => {
  const g = await askedElsewhere();
  await pollFor(g, pickOf(TURN_ROUTE, 100));
  await g.answer(false);
  await pollFor(g, DOWN);
  g.later(60);
  await pollFor(g, TURN_ROUTE);
  assert.equal(g.asks.length, 2);
  assert.equal(toldOf(g.p)[0], "kept");
  await taxiToStart(g);
  assert.equal(g.asks.length, 3);
  assert.deepEqual(g.inserted, []);
  await g.answer(true);
  assert.deepEqual(g.keys, [5500]);
});

test("a route loaded elsewhere with LOAD, another picked and asked about, then the first again: the question closes, it is told as loaded, and still sets up at its start", async () => {
  for (const g3000 of [false, true]) {
    const g = await askedElsewhere(g3000);
    await g.answer(true);
    const inserts = g.inserted.length;
    assert.ok(inserts > 0);
    assert.deepEqual(g.keys, []);
    const other = Object.assign({}, TURN_ROUTE, {
      id: "r3",
      points: TURN_ROUTE.points.map((q) => ({ ...q, lon: q.lon + 2 })),
    });
    await pollFor(g, pickOf(other, 100));
    assert.equal(g.asks.length, 2);
    assert.deepEqual(toldOf(g.p), ["asked", "r3", null]);
    const pick = pickOf(TURN_ROUTE, 200);
    await pollFor(g, pick);
    assert.equal(g.asks.length, 2);
    assert.equal(g.closed, 1);
    assert.equal(g.p.pending, null);
    assert.deepEqual(toldOf(g.p).slice(0, 2), ["loaded", TURN_ROUTE.id]);
    assert.deepEqual(g.keys, []);
    await taxiToStart(g, pick);
    assert.equal(g.inserted.length, inserts);
    assert.equal(g.asks.length, 2);
    assert.deepEqual(g.keys, [5500]);
  }
});

test("a route picked at its start and loaded but for points not found is still loaded again for them", async () => {
  const hang = new Set(["sV"]);
  const g = await withCockpit({}, { hang, timers: [2000, 10000] });
  const pick = pickOf(NAV_ROUTE, 100);
  await pollFor(g, pick);
  assert.match(
    g.scope.logged.error.join("\n"),
    /loaded; 3 points not found yet, retrying/,
  );
  const inserts = g.inserted.length;
  hang.clear();
  await pollFor(g, pick);
  assert.ok(g.inserted.length > inserts);
  assert.deepEqual(toldOf(g.p), ["loaded", "n", "EDAA-EDBB loaded"]);
});

test("a route picked at its start and loaded but for points not found, the start left before its retry, isn't asked about", async () => {
  const hang = new Set(["sV"]);
  const g = await withCockpit({}, { hang, timers: [2000, 10000] });
  const pick = pickOf(NAV_ROUTE, 100);
  await pollFor(g, pick);
  const inserts = g.inserted.length;
  g.sim["GROUND VELOCITY"] = 40;
  await pollFor(g, pick);
  await pollFor(g, pick);
  assert.deepEqual(g.dialog.accepts, []);
  assert.equal(g.inserted.length, inserts);
  assert.deepEqual(toldOf(g.p), [
    "loaded",
    "n",
    "EDAA-EDBB loaded; 3 points not found yet",
  ]);
  assert.match(
    g.scope.logged.error.at(-1),
    /EDAA-EDBB loaded; 3 points not found yet$/,
  );
});

test("a route picked at its start and loaded but for points not found, the aircraft rolling during its retry, isn't asked about", async () => {
  const g = await withCockpit(
    {},
    { hang: new Set(["sV"]), timers: [2000, 10000] },
  );
  const pick = pickOf(NAV_ROUTE, 100);
  await pollFor(g, pick);
  await rollInRetry(g, pick);
  await pollFor(g, pick);
  assert.deepEqual(g.dialog.accepts, []);
  assert.deepEqual(toldOf(g.p), [
    "loaded",
    "n",
    "EDAA-EDBB loaded; 3 points not found yet",
  ]);
});

test("a route picked at its start and loaded but for points not found, the start left before its retry: SkyDemonConnect started again in flight, which forgets the pick, it is still told as loaded, until saved again", async () => {
  const g = await withCockpit(
    {},
    { hang: new Set(["sV"]), timers: [2000, 10000] },
  );
  const pick = pickOf(NAV_ROUTE, Date.now());
  await pollFor(g, pick);
  g.sim["GROUND VELOCITY"] = 40;
  await pollFor(g, pick);
  g.later = () => {};
  await flyAlong(g, pick, [7.1, 7.2]);
  const texts = saidOf(g, "EDAA-EDBB");
  await pollFor(g, DOWN);
  await pollFor(g, NAV_ROUTE);
  await pollFor(g, NAV_ROUTE);
  assert.deepEqual(saidOf(g, "EDAA-EDBB"), texts);
  assert.deepEqual(toldOf(g.p), [
    "loaded",
    "n",
    "EDAA-EDBB loaded; 3 points not found yet",
  ]);
  assert.deepEqual(g.dialog.accepts, []);
  // Saved again: offered as any.
  const saved = Object.assign({}, NAV_ROUTE, { savedAt: pick.savedAt + 1 });
  await pollFor(g, saved);
  assert.equal(g.dialog.accepts.length, 1);
});

test("a route picked and flown, no route for the next flight in the turnaround: SkyDemonConnect started again there, which forgets the pick, says nothing anew", async () => {
  const g = await withCockpit();
  g.later = (s) => {
    g.sim["E:ZULU TIME"] = (g.sim["E:ZULU TIME"] || 36000) + s;
  };
  const pick = pickOf(NAV_ROUTE, Date.now());
  await pollFor(g, pick);
  await flyAlong(g, pick, [7.5, 7.9]);
  await landAt(g, pick, 8);
  await standOnBlocks(g, pick);
  await engineOff(g, pick);
  await pollFor(g, pick);
  assert.equal(g.p.elsewhere, NAV_ROUTE.id);
  const texts = saidOf(g, "EDAA-EDBB");
  await pollFor(g, DOWN);
  await pollFor(g, NAV_ROUTE);
  await pollFor(g, NAV_ROUTE);
  assert.deepEqual(saidOf(g, "EDAA-EDBB"), texts);
  assert.deepEqual(toldOf(g.p), ["none", NAV_ROUTE.id, null]);
});

test("a route whose question couldn't be shown is asked about at once as the pilot picks it", async () => {
  const g = await askBrokenInFlight();
  g.broken = false;
  await pollFor(g, TURN_ROUTE);
  assert.equal(g.tries, 2);
  assert.equal(toldOf(g.p)[0], "unasked");
  const pick = pickOf(TURN_ROUTE, 100);
  await pollFor(g, pick);
  await pollFor(g, pick);
  assert.equal(g.tries, 3);
  assert.deepEqual(toldOf(g.p), ["asked", TURN_ROUTE.id, null]);
});

/**
 * route as served with a tap on the EFB app's page for the plugin to do,
 * what, of the route of ID id.
 */
function wantedOn(route, what, id = "") {
  return Object.assign({}, route, {
    wanted: id ? { do: what, route: id } : { do: what },
  });
}

/** What g's plugin logged that holds what, without its name. */
function saidWith(g, what) {
  return g.scope.logged.log
    .concat(g.scope.logged.error)
    .filter((l) => l.includes(what))
    .map((l) => l.replace("[SkyDemonConnect] ", ""));
}

test("load with a tap: a route saved before the flight, away from its start, is loaded without a question, once, and sets up there", async () => {
  const g = await askedElsewhere();
  // Another plugin's flight, where it was only told how far away it starts.
  const old = await withAutopilot(
    { "PLANE LONGITUDE": 7.85, "NUMBER OF ENGINES": 1, "ENG COMBUSTION:1": 1 },
    { timers: [2000, 500, 0] },
  );
  old.later = g.later;
  await pollFor(old, TURN_ROUTE);
  await pollFor(old, TURN_ROUTE);
  assert.deepEqual(old.inserted, []);
  assert.equal(old.dialog.accepts.length, 0);
  await pollFor(old, wantedOn(TURN_ROUTE, "load", "r2"));
  assert.equal(old.dialog.accepts.length, 0);
  const inserts = old.inserted.length;
  assert.ok(inserts > 0);
  assert.equal(toldOf(old.p)[0], "loaded");
  assert.equal(old.p.tapped, null);
  assert.deepEqual(old.keys, []);
  await pollFor(old, TURN_ROUTE);
  assert.equal(old.inserted.length, inserts);
  // As after LOAD, at its start it only sets up.
  old.sim["PLANE LONGITUDE"] = 7.88;
  await pollFor(old, TURN_ROUTE);
  await pollFor(old, TURN_ROUTE);
  assert.equal(old.inserted.length, inserts);
  assert.deepEqual(old.keys, [5500]);
});

test("load with a tap: the plugin tells that the pilot had the route loaded, not any more once the aircraft moved on the ground, where it is no route", async () => {
  const chosen = (g) =>
    new URL(g.p.pollUrl()).searchParams.get("routeChosen") === "1";
  const g = await withCockpit();
  await pollFor(g, FAR_NAV_ROUTE);
  assert.deepEqual([toldOf(g.p)[0], chosen(g)], ["none", false]);
  await pollFor(g, wantedOn(FAR_NAV_ROUTE, "load", FAR_NAV_ROUTE.id));
  await g.p.loads;
  assert.deepEqual([toldOf(g.p)[0], chosen(g)], ["loaded", true]);
  await pollFor(g, FAR_NAV_ROUTE);
  assert.equal(chosen(g), true);
  // At EDBB: with the first request there.
  g.sim["PLANE LONGITUDE"] = 8;
  assert.deepEqual([toldOf(g.p)[0], chosen(g)], ["loaded", false]);
  await pollFor(g, FAR_NAV_ROUTE);
  assert.deepEqual([toldOf(g.p)[0], chosen(g)], ["none", false]);
  // Tapped once more there.
  await pollFor(g, wantedOn(FAR_NAV_ROUTE, "load", FAR_NAV_ROUTE.id));
  await g.p.loads;
  assert.deepEqual([toldOf(g.p)[0], chosen(g)], ["loaded", true]);
});

test("load with a tap: the question still open closes, and a route answered with KEEP loads too, in flight as well", async () => {
  for (const g3000 of [false, true]) {
    for (const kept of [false, true]) {
      const g = await askedElsewhere(g3000);
      if (kept) {
        await g.answer(false);
        assert.equal(toldOf(g.p)[0], "kept");
      }
      await flyAlong(g, TURN_ROUTE, [7.8]);
      assert.deepEqual(g.inserted, []);
      await pollFor(g, wantedOn(TURN_ROUTE, "load", "r2"));
      assert.equal(g.closed, kept ? 0 : 1);
      assert.equal(g.asks.length, 1);
      assert.equal(g.p.pending, null);
      assert.equal(g.p.declined, null);
      assert.ok(g.inserted.length > 0);
      assert.equal(toldOf(g.p)[0], "loaded");
      // In flight nothing is set up.
      assert.deepEqual(g.keys, []);
    }
  }
});

test("load with a tap: the MFD still asks over another tool's flight plan, LOAD loads it, KEEP leaves it", async () => {
  for (const load of [true, false]) {
    const g = await withAutopilot({ "PLANE LONGITUDE": 6 });
    ownLoad(g.scope, g.p);
    g.fms.legs.push(
      { leg: { type: 1, fixIcao: "AED    EDAA " } },
      { leg: { type: 1, fixIcao: "AED    EDBB " } },
    );
    await pollFor(g, VFR_ROUTE);
    assert.equal(g.dialog.accepts.length, 0);
    await pollFor(g, wantedOn(VFR_ROUTE, "load", "r"));
    assert.equal(g.dialog.accepts.length, 1);
    assert.deepEqual(g.inserted, []);
    assert.equal(toldOf(g.p)[0], "asked");
    g.dialog.accepts[0](null, load);
    await g.p.loads;
    await settle();
    assert.deepEqual(g.inserted, load ? ["USD    VRP01"] : []);
    assert.equal(toldOf(g.p)[0], load ? "loaded" : "kept");
    assert.equal(g.p.tapped, null);
  }
});

test("load with a tap: not for a route another came after", async () => {
  const g = await withAutopilot({ "PLANE LONGITUDE": 6 });
  await pollFor(g, VFR_ROUTE);
  await pollFor(g, wantedOn(VFR_ROUTE, "load", "older"));
  assert.deepEqual(g.inserted, []);
  assert.equal(saidWith(g, "a tap for a route before").length, 1);
});

test("load with a tap: a route loaded and set up at its start is loaded again, the cockpit left as it is, which has a tap of its own", async () => {
  const g = await withAutopilot();
  await pollFor(g, VFR_ROUTE);
  assert.deepEqual(g.keys, [3000]);
  g.sim["AUTOPILOT ALTITUDE LOCK VAR:1"] = 6000;
  g.fms.legs.length = 0;
  const inserts = g.inserted.length;
  await pollFor(g, wantedOn(VFR_ROUTE, "load", "r"));
  assert.equal(g.inserted.length, inserts + 1);
  assert.deepEqual(g.keys, [3000]);
  assert.equal(g.dialog.accepts.length, 0);
});

test("load with a tap: one the avionics gave up is tried again, once more after a failure", async () => {
  const g = await withAutopilot({ "PLANE LONGITUDE": 6 });
  await pollFor(g, VFR_ROUTE);
  const empty = g.fms.emptyPrimaryFlightPlan;
  let tries = 0;
  g.fms.emptyPrimaryFlightPlan = () => {
    tries++;
    return Promise.reject(new TypeError("x is null"));
  };
  await pollFor(g, wantedOn(VFR_ROUTE, "load", "r"));
  assert.equal(tries, 1);
  assert.notEqual(g.p.tapped, null);
  await pollFor(g, VFR_ROUTE);
  await pollFor(g, VFR_ROUTE);
  assert.equal(tries, 2);
  assert.equal(g.dialog.accepts.length, 0);
  assert.equal(g.p.tapped, null);
  assert.equal(saidWith(g, "tap Send to avionics in the EFB").length, 1);
  // A tap has it try anew.
  g.fms.emptyPrimaryFlightPlan = empty;
  await pollFor(g, wantedOn(VFR_ROUTE, "load", "r"));
  assert.ok(g.inserted.length > 0);
  assert.equal(toldOf(g.p)[0], "loaded");
});

const TAPPED = /set up with a tap at \d\d:\d\d:\d\dZ/;

test("set up with a tap: all of the route's at its start anew, what was changed since too, without loading it again", async () => {
  const g = await withAutopilot();
  await pollFor(g, VFR_ROUTE);
  assert.deepEqual(g.keys, [3000]);
  const inserts = g.inserted.length;
  g.sim["AUTOPILOT ALTITUDE LOCK VAR:1"] = 6000;
  await pollFor(g, VFR_ROUTE);
  assert.deepEqual(g.keys, [3000]);
  await pollFor(g, wantedOn(VFR_ROUTE, "setup"));
  assert.deepEqual(g.keys, [3000, 3000]);
  assert.equal(g.inserted.length, inserts);
  // The EFB app, and SkyDemonConnect's log, tell it from the one before
  // by when it was tapped.
  assert.match(g.p.setupDone, TAPPED);
  await pollFor(g, VFR_ROUTE);
  assert.deepEqual(g.keys, [3000, 3000]);
});

test("set up with a tap: the airport alone where no route counts, also without any, with today's QNH", async () => {
  const altimeter = {
    "KOHLSMAN SETTING MB:1": 1013.25,
    "SEA LEVEL PRESSURE": 1018.2,
  };
  for (const route of [FAR_NAV_ROUTE, null]) {
    const g = await withCockpit(altimeter);
    const ask = (what) =>
      route
        ? pollFor(g, what ? wantedOn(route, what) : route)
        : pollWithout(g, "", what && { wanted: { do: what } });
    await ask("");
    await ask("");
    const before = g.all.length;
    assert.ok(before > 0);
    g.sim["SEA LEVEL PRESSURE"] = 1009.1;
    await ask("");
    assert.equal(g.all.length, before);
    await ask("setup");
    assert.ok(g.all.length > before);
    assert.match(g.p.setupDone, /QNH 1009/);
    assert.match(g.p.setupDone, TAPPED);
    assert.deepEqual(g.inserted, []);
  }
});

test("set up with a tap: standing with the engine running after a landing, also for the route just flown back where it began", async () => {
  // The next leg's, which waits for the engine to stop.
  const g = await landedAtEnd();
  await standOnBlocks(g, TURN_ROUTE);
  assert.equal(g.keys.length, g.before);
  await pollFor(g, wantedOn(TURN_ROUTE, "setup"));
  assert.deepEqual(g.keys.slice(g.before), [5500]);
  // Not once more as the engine stops.
  await engineOff(g, TURN_ROUTE);
  g.later(3);
  await pollFor(g, TURN_ROUTE);
  assert.deepEqual(g.keys.slice(g.before), [5500]);

  // After circuits, parked: left as it is, but with a tap.
  const c = await withAutopilot({
    "NUMBER OF ENGINES": 1,
    "ENG COMBUSTION:1": 1,
  });
  await pollFor(c, CIRCUIT);
  c.later = (s) => {
    c.sim["E:ZULU TIME"] = (c.sim["E:ZULU TIME"] || 36000) + s;
  };
  await flyAlong(c, CIRCUIT, [7.2, 7.4, 7.2]);
  await landAt(c, CIRCUIT, 7);
  await standOnBlocks(c, CIRCUIT);
  await engineOff(c, CIRCUIT);
  assert.deepEqual(c.keys, [2000]);
  await pollFor(c, wantedOn(CIRCUIT, "setup"));
  assert.deepEqual(c.keys, [2000, 2000]);
});

test("set up with a tap: before the turnaround it doesn't keep the next route, not loaded yet, from loading in it, once, its set-up as the tap left it", async () => {
  // Asked about in flight, or saved before the flight, which started
  // elsewhere.
  for (const before of [false, true]) {
    const g = await withAutopilot({
      "NUMBER OF ENGINES": 1,
      "ENG COMBUSTION:1": 1,
    });
    await pollFor(g, before ? TURN_ROUTE : VFR_ROUTE);
    g.later = (s) => {
      g.sim["E:ZULU TIME"] = (g.sim["E:ZULU TIME"] || 36000) + s;
    };
    g.p.startedAt = before ? 2 : 0;
    const keys = g.keys.length;
    const inserts = g.inserted.length;
    await flyAlong(g, TURN_ROUTE, [7.2, 7.5, 7.8]);
    await landAt(g, TURN_ROUTE, 8);
    await standOnBlocks(g, TURN_ROUTE);
    assert.equal(toldOf(g.p)[0], before ? "none" : "asked");
    await pollFor(g, wantedOn(TURN_ROUTE, "setup"));
    assert.deepEqual(g.keys.slice(keys), [5500], String(before));
    assert.equal(g.inserted.length, inserts);
    // The pilot's own since stays.
    g.sim["AUTOPILOT ALTITUDE LOCK VAR:1"] = 7000;
    await engineOff(g, TURN_ROUTE);
    for (let i = 0; i < 2; i++) {
      g.later(3);
      await pollFor(g, TURN_ROUTE);
    }
    assert.equal(toldOf(g.p)[0], "loaded");
    assert.equal(g.p.loadedPlan.id, "r2");
    assert.ok(g.inserted.length > inserts);
    assert.deepEqual(g.keys.slice(keys), [5500], String(before));
  }
});

test("set up with a tap: before the turnaround it doesn't keep a route answered with KEEP in flight from being asked about again in it", async () => {
  const g = await withAutopilot({
    "NUMBER OF ENGINES": 1,
    "ENG COMBUSTION:1": 1,
  });
  await pollFor(g, VFR_ROUTE);
  g.later = (s) => {
    g.sim["E:ZULU TIME"] = (g.sim["E:ZULU TIME"] || 36000) + s;
  };
  g.p.startedAt = 0;
  await flyAlong(g, VFR_ROUTE, [7.2, 7.5]);
  await pollFor(g, TURN_ROUTE);
  g.dialog.accepts[0](null, false);
  await settle();
  await flyAlong(g, TURN_ROUTE, [7.8]);
  await landAt(g, TURN_ROUTE, 8);
  await standOnBlocks(g, TURN_ROUTE);
  await pollFor(g, wantedOn(TURN_ROUTE, "setup"));
  assert.deepEqual(g.keys, [3000, 5500]);
  assert.equal(g.dialog.accepts.length, 1);
  await engineOff(g, TURN_ROUTE);
  assert.equal(g.dialog.accepts.length, 2);
  g.dialog.accepts[1](null, true);
  await g.p.loads;
  await settle();
  assert.equal(g.p.loadedPlan.id, "r2");
  assert.deepEqual(g.keys, [3000, 5500]);
});

test("set up with a tap: the fuel and payload it left out before the turnaround, as the engine ran, load once in it and set the totalizer, but not over the pilot's change, nor with their switch off", async () => {
  // The next route, 20 gal, as TURN_ROUTE.
  const next = Object.assign({}, TURN_ROUTE, {
    loads: NAV_ROUTE.loads,
    fuelUnit: "L",
  });
  const off = Object.assign({}, next, { cockpitLoads: false });
  const fuel = (g) =>
    g.p.setupDone.split("\n").filter((l) => /^(Fuel|G1000 fuel)/.test(l));
  for (const how of ["", "refuelled", "off"]) {
    const g = await withTotalizer(
      30,
      {},
      { timers: [2000, 10000, 50000], ignores: [] },
    );
    await pollFor(g, VFR_ROUTE);
    await flyToEnd(g, VFR_ROUTE);
    await standOnBlocks(g, next);
    await pollFor(g, wantedOn(next, "setup"));
    assert.deepEqual(g.keys.slice(g.before), [5500]);
    assert.deepEqual(fuel(g), ["Fuel and payload not loaded: the engines run"]);
    g.published.length = 0;
    if (how === "refuelled") {
      fuelTo(g, 40);
    }
    const route = how === "off" ? off : next;
    g.later(3);
    await pollFor(g, route);
    await engineOff(g, route);
    for (let i = 0; i < 3; i++) {
      g.later(3);
      await pollFor(g, route);
    }
    assert.deepEqual(g.keys.slice(g.before), [5500]);
    assert.equal(
      g.sim["FUEL TANK LEFT MAIN QUANTITY"],
      { "": 10, refuelled: 40, off: 30 }[how],
    );
    if (how === "") {
      assert.equal(fuel(g).length, 2);
      assert.match(fuel(g)[0], /^Fuel and payload, SkyDemon's: fuel 75.7 L/);
      assert.equal(
        fuel(g)[1],
        "G1000 fuel totalizer set to 75.7 L (20.0 gal): the fuel on board",
      );
      assert.deepEqual(g.published, [fuelSet(20)]);
      assert.match(g.p.setupDone, /^Cockpit set: ALT 5500.*LOAD/);
    } else {
      assert.equal(fuel(g).length, 1);
      assert.match(
        fuel(g)[0],
        how === "off"
          ? /^Fuel and payload not loaded: left to you/
          : /^Fuel and payload not loaded: you changed them since/,
      );
      assert.deepEqual(g.published, []);
    }
    // Once: the pilot's after it stays.
    fuelTo(g, 25);
    g.later(3);
    await pollFor(g, next);
    g.later(3);
    await pollFor(g, next);
    assert.equal(g.sim["FUEL TANK LEFT MAIN QUANTITY"], 25);
  }
});

test("set up with a tap: refused with why while taxiing, in flight, and with the switch off", async () => {
  const g = await withAutopilot({ "NUMBER OF ENGINES": 1 });
  await pollFor(g, VFR_ROUTE);
  const refused = async (why, more) => {
    const route = Object.assign({}, VFR_ROUTE, more);
    await pollFor(g, wantedOn(route, "setup"));
    assert.deepEqual(g.keys, [3000], why);
    assert.equal(saidWith(g, "Cockpit not set up: " + why).length, 1, why);
  };
  await refused("the set-up is off", { cockpitSetup: false });
  g.sim["GROUND VELOCITY"] = 12;
  await refused("taxiing", { cockpitSetup: true });
  Object.assign(g.sim, {
    "SIM ON GROUND": 0,
    "GROUND VELOCITY": 90,
    "PLANE ALT ABOVE GROUND": 1000,
  });
  await pollFor(g, VFR_ROUTE);
  g.sim["PLANE LONGITUDE"] = 7.3;
  await pollFor(g, VFR_ROUTE);
  await refused("the aircraft has flown");
});

/** Has g's SkyDemonConnect not answer for so long that the MFD says so. */
async function goneDown(g) {
  for (let i = 0; i < 4; i++) {
    g.later(3);
    await pollFor(g, DOWN);
  }
  assert.ok(saidWith(g, "SkyDemonConnect isn't answering").length > 0);
}

test("load with a tap: a route picked, its question still open or not yet asked, SkyDemonConnect down right after and started again, which forgets the pick: loaded once, told as loaded all along, set up once at its start", async () => {
  // asked: the pick came before the tap, else with the same answer, a
  // route the plugin hadn't seen, as the EFB app's page had it first.
  for (const asked of [true, false]) {
    for (const g3000 of [false, true]) {
      const g = await askedElsewhere(g3000);
      const id = asked ? "r2" : "r3";
      const again = Object.assign({}, TURN_ROUTE, { id });
      const pick = pickOf(again, 100);
      if (asked) {
        await pollFor(g, pick);
        assert.equal(g.asks.length, 2);
      }
      const asks = g.asks.length;
      await pollFor(g, wantedOn(pick, "load", id));
      const loaded = toldOf(g.p);
      assert.deepEqual(loaded.slice(0, 2), ["loaded", id]);
      const inserts = g.inserted.length;
      assert.ok(inserts > 0);

      await goneDown(g);
      assert.deepEqual(toldOf(g.p), loaded);
      // Back, without the pick, then with it, as one that kept running.
      for (const route of [again, pick, again]) {
        g.later(60);
        await pollFor(g, route);
        assert.deepEqual(toldOf(g.p), loaded);
      }
      assert.equal(g.asks.length, asks);
      assert.equal(g.inserted.length, inserts);
      assert.deepEqual(g.keys, []);
      await taxiToStart(g, again);
      assert.equal(g.inserted.length, inserts);
      assert.equal(g.asks.length, asks);
      assert.deepEqual(g.keys, [5500]);
      assert.deepEqual(toldOf(g.p), loaded);
    }
  }
});

test("set up with a tap: a route picked and asked about elsewhere, SkyDemonConnect down right after: the airport alone, the question and what is told of the route as they were, and at its start the route's", async () => {
  for (const restarted of [false, true]) {
    const g = await askedElsewhere();
    const pick = pickOf(TURN_ROUTE, 100);
    await pollFor(g, pick);
    const asks = g.asks.length;
    await pollFor(g, wantedOn(pick, "setup"));
    assert.equal(toldOf(g.p)[0], "asked");
    await goneDown(g);
    assert.deepEqual(toldOf(g.p), ["asked", "r2", null]);
    assert.equal(g.asks.length, asks);
    assert.deepEqual(g.keys, []);
    const route = restarted ? TURN_ROUTE : pick;
    await taxiToStart(g, route);
    assert.equal(toldOf(g.p)[0], "loaded");
    assert.equal(g.asks.length, asks);
    assert.deepEqual(g.keys, [5500]);
  }
});

test("set up with a tap: with the switch of the fuel and payload off, the rest anew, the fuel left to the pilot, also after a load with a tap; on again, with the next tap", async () => {
  const off = Object.assign({}, NAV_ROUTE, { cockpitLoads: false });
  const fuel = (g) =>
    g.p.setupDone.split("\n").filter((l) => /^(Fuel|G1000 fuel)/.test(l));
  const g = await withTotalizer(
    30,
    {},
    { timers: [2000, 10000, 50000], ignores: [] },
  );
  await pollFor(g, off);
  const keys = g.keys.length;
  assert.equal(keys, 1);
  for (const [what, id] of [
    ["setup", ""],
    ["load", "n"],
  ]) {
    await pollFor(g, wantedOn(off, what, id));
    assert.equal(g.sim["FUEL TANK LEFT MAIN QUANTITY"], 30, what);
    assert.deepEqual(g.published, [], what);
    assert.match(fuel(g)[0], /left to you, as their switch is off/, what);
  }
  assert.equal(g.keys.length, keys + 1);
  await pollFor(g, wantedOn(NAV_ROUTE, "setup"));
  assert.equal(g.keys.length, keys + 2);
  assert.equal(g.sim["FUEL TANK LEFT MAIN QUANTITY"], 10);
  assert.deepEqual(g.published, [fuelSet(20)]);
});

test("set up with a tap: one that waits for the avionics' power still does as the pilot sets the sim's clock, on or back, and as SkyDemonConnect is down, the route a picked one, and sets up once", async () => {
  for (const by of [-3600, 13 * 3600]) {
    const { g, k } = await coldAutopilot({ "E:ZULU TIME": 36000 });
    g.later = (s) => {
      g.sim["E:ZULU TIME"] += s;
    };
    const pick = pickOf(VFR_ROUTE, 100);
    await pollFor(g, pick);
    await pollFor(g, wantedOn(pick, "setup"));
    const waits = g.p.setup.state;
    assert.equal(
      waits.replace(/\nFor Aa - Bb: set up with a tap at 10:00:00Z/, ""),
      COLD_WAITS,
    );
    g.later(by);
    await goneDown(g);
    assert.equal(g.p.setup.state, waits);
    assert.deepEqual(g.keys, []);
    g.sim["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
    await pollFor(g, DOWN);
    g.later(by);
    k.stable();
    await settle();
    await pollFor(g, DOWN);
    assert.deepEqual(g.keys, [3000], String(by));
    // Back, the pick forgotten: nothing set up again.
    await pollFor(g, VFR_ROUTE);
    await pollFor(g, VFR_ROUTE);
    assert.deepEqual(g.keys, [3000], String(by));
    assert.equal(toldOf(g.p)[0], "loaded");
  }
});

test("cockpit set-up in a turnaround: that of an engine never seen running waits for 30 s on blocks, also as the pilot sets the sim's clock on or back meanwhile", async () => {
  for (const by of [-3600, 3600]) {
    const g = await withAutopilot({
      "NUMBER OF ENGINES": 1,
      "BRAKE PARKING POSITION": 1,
      "E:ZULU TIME": 36000,
      "E:SIMULATION TIME": 1000,
    });
    g.later = (s) => {
      g.sim["E:ZULU TIME"] += s;
      g.sim["E:SIMULATION TIME"] += s;
    };
    g.electric = true;
    await pollFor(g, VFR_ROUTE);
    // Saved during the flight.
    g.p.startedAt = 0;
    await flyAlong(g, VFR_ROUTE, [7.2, 7.5, 7.8]);
    await landAt(g, TURN_ROUTE, 8);
    await standOnBlocks(g, TURN_ROUTE);
    const before = g.keys.length;
    g.sim["E:ZULU TIME"] += by;
    for (let i = 0; i < 3; i++) {
      g.later(3);
      await pollFor(g, TURN_ROUTE);
      assert.match(g.p.setupFlew(), /parked for 30 s/, String(by));
    }
    assert.equal(g.keys.length, before);
    for (let i = 0; i < 6; i++) {
      g.later(3);
      await pollFor(g, TURN_ROUTE);
    }
    assert.deepEqual(g.keys.slice(before), [5500], String(by));
  }
});

// Of all the tests above: it must stay the last one.
test("every MFD text fits its box, with four-letter idents", () => {
  // The routes' names in these tests as DEP-DEST, the counts as two
  // digits.
  const texts = [...every].map((t) =>
    t
      .replace(
        /^SkyDemonConnect: (EDAA-EDBB|EDDP-EDDF|Aa - Bb|[AB])\b/,
        "SkyDemonConnect: EDDP-EDDF",
      )
      .replace(/\b\d\b/g, "12"),
  );
  assert.ok(texts.length >= 20, texts.join("\n"));
  for (const t of texts) {
    // The set-up's and the arrival presets' may be longer, see
    // SETUP_SUMMARY_MAX.
    const most = /: (?:Cockpit set|Arrival )/.test(t) ? 17 + 75 : 75;
    assert.ok(t.length <= most, t.length + ": " + t);
  }
});
