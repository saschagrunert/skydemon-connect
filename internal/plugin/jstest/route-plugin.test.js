// Unit tests of the G1000 plugin's functions: see load.js.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { load, simVar, plain, quietConsole } = require("./load.js");

/** The MFD's message element, as the plugin makes it. */
function mfd() {
  const el = { style: {}, textContent: "" };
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
 * The plugin's scope, with the MFD's element and the SimVars given; fetch
 * is net.fetch, set by a test, the avionics framework has sdk's too, and
 * Date.now is clock.now's, if given.
 */
function plugin(values, net, sdk, clock) {
  const screen = mfd();
  const quiet = quietConsole();
  const names = [
    "crossings",
    "levelConstraints",
    "pickFix",
    "elevationFt",
    "altitude",
    "highest",
    "savedBefore",
    "errorText",
    "setLevels",
    "SkyDemonConnectRoutePlugin",
  ];
  const out = load(
    "SkyDemonConnect/G1000/route-plugin.js",
    {
      console: quiet.console,
      document: screen.document,
      SimVar: simVar(values || {}),
      fetch: (...a) => net.fetch(...a),
      Date: clock ? { now: () => clock.now } : Date,
      msfssdk: Object.assign(
        { registerPlugin: () => {}, AvionicsPlugin: class {} },
        sdk,
      ),
    },
    names,
  );
  out.screen = screen.el;
  out.logged = quiet.logged;
  return out;
}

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

test("savedBefore: by the route's save time, else whether it is the first", () => {
  const { savedBefore } = plugin();
  assert.equal(savedBefore({ savedAt: 1000 }, 2000, false), true);
  assert.equal(savedBefore({ savedAt: 3000 }, 2000, true), false);
  assert.equal(savedBefore({}, 2000, true), true);
  assert.equal(savedBefore({}, 2000, false), false);
});

test("errorText: the message only", () => {
  const { errorText } = plugin();
  assert.equal(errorText(new Error("no flight plan")), "no flight plan");
  assert.equal(errorText("text"), "text");
});

/**
 * A plugin as installed, its flight started at startedAt, the requests
 * never made by themselves: see plugin.
 */
async function installed(values, startedAt, net) {
  const scope = plugin(values, net || {});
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
    json: () => Promise.resolve(route),
  };
}

test("a route saved during the flight is asked about, though SkyDemonConnect wasn't up at first", async () => {
  const net = {};
  const { p } = await installed(AIRBORNE, 5000, net);
  const asked = [];
  p.ask = (route) => asked.push(route.name);
  const points = [{ lat: 51, lon: 12 }];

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
  assert.match(old.scope.logged.log.join("\n"), /saved before the flight/);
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
  const points = [{ lat: 51, lon: 12 }];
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

test("setLevels: a flight level goes to the G1000 as one", () => {
  const { setLevels } = plugin(
    {},
    {},
    {
      FlightPlanSegmentType: { Enroute: 2, Destination: 3 },
    },
  );
  const legs = [1, 2, 3].map(() => ({ leg: { type: 1 } }));
  const set = [];
  const fms = {
    getPrimaryFlightPlan: () => ({
      segmentsOfType: (type) => (type === 2 ? [{ segmentIndex: 1, legs }] : []),
    }),
    setUserConstraintAdvanced: (...args) => set.push(args),
  };
  // A climb to 3000 ft, which goes on to FL55 only after the point.
  const route = {
    points: [
      { lat: 50, lon: 7 },
      { lat: 50, lon: 8, levelFt: 3000 },
      { lat: 50, lon: 9, levelFt: 5500, flightLevel: true, levelAtEnd: true },
      { lat: 50, lon: 10, levelFt: 5500, flightLevel: true },
    ],
  };
  const plan = {
    destination: null,
    legs: [1, 2, 3].map((index) => ({ index, inserted: true })),
  };
  const { missing, dropped } = setLevels(fms, route, plan);
  assert.equal(missing, 0);
  assert.equal(dropped, 0);
  assert.deepEqual(
    plain(set).map(([seg, leg, phase, at, m, fl]) => [
      seg,
      leg,
      phase,
      at,
      Math.round(m / 0.3048),
      fl,
    ]),
    [
      [1, 0, "Climb", 1, 3000, false],
      [1, 1, "Descent", 1, 5500, true],
    ],
  );
});

test("a failed route is tried again once, then when saved again", async () => {
  const { scope, p } = await installed(AIRBORNE, 0);
  const route = { id: "a", name: "A", savedAt: 1000 };
  p.lastId = "a";

  p.failed(route, "A not loaded: no flight plan");
  assert.equal(
    scope.screen.textContent,
    "SkyDemonConnect: A not loaded: no flight plan: trying again",
  );
  assert.equal(p.isNew(route), true);
  p.lastId = "a";

  p.failed(route, "A not loaded: no flight plan");
  assert.equal(
    scope.screen.textContent,
    "SkyDemonConnect: A not loaded: no flight plan; save the route in SkyDemon again to retry",
  );
  assert.equal(p.isNew(route), false);

  // Saved again unchanged: tried again, once more by itself too.
  const again = Object.assign({}, route, { savedAt: 2000 });
  assert.equal(p.isNew(again), true);
  p.lastId = "a";
  assert.equal(p.again(again), true);
});

test("the MFD says once that SkyDemonConnect isn't running, and when it is back", async () => {
  const { scope, p } = await installed(AIRBORNE, 0);
  const down = new Error("Failed to fetch");
  p.down(down);
  p.down(down);
  assert.equal(scope.screen.textContent, "");
  p.down(down);
  assert.match(scope.screen.textContent, /^SkyDemonConnect isn't running/);
  scope.screen.textContent = "";
  p.down(down);
  assert.equal(scope.screen.textContent, "");
  p.up();
  assert.match(scope.screen.textContent, /^SkyDemonConnect runs again/);
  scope.screen.textContent = "";
  p.up();
  assert.equal(scope.screen.textContent, "");
  // Down once only: nothing said.
  p.down(down);
  p.up();
  assert.equal(scope.screen.textContent, "");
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
    points: [{ lat: 51, lon: 12 }],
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
    points: [{ lat: 51, lon: 12 }],
  };
  net.fetch = () => Promise.resolve(answer(route));
  p.lastId = "a";
  p.failed(route, "A not loaded: x", false);
  assert.match(scope.screen.textContent, /trying again$/);
  await p.pollOnce();
  assert.equal(
    scope.screen.textContent,
    "SkyDemonConnect: A not loaded: you've left its start; save the route in SkyDemon again to load it",
  );
  // Saved again: offered anew.
  assert.equal(p.isNew(Object.assign({}, route, { savedAt: 6000 })), true);
});
