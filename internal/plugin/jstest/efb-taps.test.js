// Unit tests of the taps on the EFB app's page that have the route plugin
// of the avionics load the newest route, or it or the app itself set up
// the cockpit: Load in the G1000 and Set up the cockpit now. See load.js
// and efb-helpers.js.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { plain, settle } = require("./load.js");
const {
  ROUTE,
  poll,
  response,
  routeSender,
  simFac,
} = require("./efb-helpers.js");
const {
  LEVEL_ROUTE,
  autopilotSender,
  savedAgainRoute,
  TURN_ROUTE,
  efbLandedAtEnd,
  efbTurnAround,
  cockpitSender,
  summedTanks,
  stable,
  NAV_FACILITIES,
  NAV_ROUTE,
  FAR_OLD_ROUTE,
  noRouteWith,
} = require("./efb-cockpit-helpers.js");

/**
 * Has box's POSTs answered by box.post, a 204 without it, its requests
 * for the route as before, which routeSender's answer gives: box.asked
 * gets each POST's URL, without its nonce.
 */
function takingPosts(box) {
  box.asked = [];
  box.fetch = (url, init) => {
    if (!init || init.method !== "POST") {
      return Promise.resolve({
        ok: !!box.route,
        status: box.route ? 200 : 404,
        headers: {
          get: (h) =>
            h === "Skydemonconnect-G1000" && box.g1000
              ? box.avionics || "1"
              : null,
        },
        text: () => Promise.resolve(JSON.stringify(box.route || {})),
      });
    }
    if (url.includes("/ask-plugin?")) {
      box.asked.push(url.replace(/&nonce=[0-9a-f]{32}$/, ""));
    }
    return box.post
      ? box.post()
      : Promise.resolve({ ...response(200, ""), status: 204 });
  };
  return box;
}

/** ROUTE as the route plugin tells of it: see routeserver. */
function told(state, more) {
  return Object.assign(
    {},
    ROUTE,
    { savedAt: 1, routeState: state, routeText: "" },
    more,
  );
}

const ASK = "http://127.0.0.1:49080/ask-plugin?do=";

test("Sender: Load in the G1000 asks SkyDemonConnect for it, once for two taps, says so until the G1000 tells, and has the route count once it tells that it took the tap", async () => {
  // Starts elsewhere, saved before the flight: no route for it.
  const box = takingPosts({ route: told("none"), g1000: true });
  const { s, values, notes, clock } = routeSender(box);
  values["PLANE LONGITUDE"] = 6;
  await poll(s);
  await poll(s);
  assert.equal(s.counts(s.route), false);
  assert.equal(s.page.get().send, true);
  assert.equal(s.sendText(), "Load in the G1000");
  const was = s.status.get();
  assert.match(was, /To use it, tap Load in the G1000$/);

  const first = s.sendNewest();
  const second = s.sendNewest();
  assert.equal(s.status.get(), "Asking the G1000 to load EDAA-EDBB…");
  await first;
  await second;
  assert.deepEqual(box.asked, [ASK + "load&id=r"]);
  assert.deepEqual(box.sent, []);
  assert.deepEqual(notes, []);

  // The same answer as before the tap: still asking. Then what the G1000
  // did.
  await poll(s);
  assert.equal(s.status.get(), "Asking the G1000 to load EDAA-EDBB…");
  assert.equal(s.counts(s.route), false);
  box.route = told("loaded", {
    routeText: "EDAA-EDBB loaded",
    routeChosen: true,
  });
  await poll(s);
  assert.equal(s.counts(s.route), true);
  assert.equal(s.status.get(), "The G1000: EDAA-EDBB loaded");
  assert.equal(s.sendText(), "Load again in the G1000");
  assert.equal(s.page.get().send, false);

  // Tapped again, and the G1000 tells nothing new: not for ever.
  await s.sendNewest();
  assert.equal(box.asked.length, 2);
  await poll(s);
  assert.match(s.status.get(), /^Asking the G1000 /);
  clock.now += 15000;
  await poll(s);
  assert.equal(s.status.get(), "The G1000: EDAA-EDBB loaded");
});

test("Sender: Load in the G1000 that SkyDemonConnect refuses, or doesn't answer, says why, the route as before", async () => {
  for (const [post, why] of [
    [
      () =>
        Promise.resolve(
          response(409, "another route is the newest by now: tap again"),
        ),
      "another route is the newest by now: tap again",
    ],
    [
      () => Promise.reject(new TypeError("Failed to fetch")),
      "SkyDemonConnect didn't answer",
    ],
  ]) {
    const box = takingPosts({ route: told("kept"), g1000: true, post });
    const { s, notes, values } = routeSender(box);
    values["PLANE LONGITUDE"] = 6;
    await poll(s);
    await s.sendNewest();
    await poll(s);
    assert.deepEqual(notes, [
      "The G1000 wasn't asked to load EDAA-EDBB (" + why + ")",
    ]);
    assert.doesNotMatch(s.status.get(), /^Asking/);
    assert.equal(s.counts(s.route), false);
    assert.equal(s.canSend.get(), true);
  }
});

test("Sender: a route that counts as the G1000 tells that the pilot had it loaded doesn't once it tells it as none for the flight again, e.g. after a move", async () => {
  const box = takingPosts({ route: told("none"), g1000: true });
  const { s, values } = routeSender(box);
  values["PLANE LONGITUDE"] = 6;
  await poll(s);
  box.route = told("loaded", { routeChosen: true });
  await poll(s);
  assert.equal(s.counts(s.route), true);
  // In the next landing's turnaround not decided yet: loaded all along.
  box.route = told("loaded");
  await poll(s);
  assert.equal(s.counts(s.route), true);
  box.route = told("none");
  await poll(s);
  assert.equal(s.counts(s.route), false);
  assert.match(s.status.get(), /^No route for this flight: /);
});

test("Sender: Load in the G1000 and Set up the cockpit now tapped at once are both asked, the second once SkyDemonConnect takes it, each once", async () => {
  for (const [taps, asks] of [
    [
      ["setUpNow", "sendNewest", "setUpNow", "sendNewest"],
      ["setup", "load&id=r"],
    ],
    [
      ["sendNewest", "setUpNow"],
      ["load&id=r", "setup"],
    ],
  ]) {
    const box = takingPosts({
      route: told("kept"),
      g1000: true,
      timers: [15000],
      caught: {},
    });
    const { s, notes } = routeSender(box);
    await poll(s);
    box.caught = {};
    const done = taps.map((tap) => s[tap]());
    assert.deepEqual(box.asked, [ASK + asks[0]]);
    // Each said in its own place.
    const both = () => {
      assert.equal(s.status.get(), "Asking the G1000 to load EDAA-EDBB…");
      assert.equal(
        s.page.get().asks,
        "Asking the G1000 to set up the cockpit…",
      );
    };
    both();
    assert.equal(s.page.get().send, false);
    await settle();
    assert.equal(box.asked.length, 1);
    box.caught[1000]();
    await Promise.all(done);
    assert.deepEqual(
      box.asked,
      asks.map((what) => ASK + what),
    );
    assert.deepEqual(notes, []);
    await poll(s);
    both();
    // The plugin takes the load first: the set-up still waits.
    box.route = told("loaded");
    await poll(s);
    assert.equal(s.status.get(), "The G1000: EDAA-EDBB loaded");
    assert.match(s.page.get().asks, /^Asking the G1000 to set up/);
    box.route = Object.assign(told("loaded"), {
      cockpitSetupState: "Cockpit set-up started",
    });
    await poll(s);
    assert.equal(s.page.get().asks, "");
  }
});

test("Sender: the tap's text goes as another flight starts", async () => {
  const box = takingPosts({ route: told("kept"), g1000: true });
  const { s } = routeSender(box);
  await poll(s);
  await s.sendNewest();
  assert.match(s.status.get(), /^Asking/);
  box.state = 1;
  await poll(s);
  box.state = 3;
  await poll(s);
  assert.doesNotMatch(s.status.get(), /^Asking/);
});

test("Sender: Set up the cockpit now, where a route plugin loads the routes, asks it to, nothing set up here", async () => {
  const box = takingPosts({ route: LEVEL_ROUTE, g1000: true });
  const { s, keys } = autopilotSender(box);
  assert.equal(s.canSetUp.get(), false);
  // The app doesn't know the flight yet: a tap does nothing.
  s.setUpNow();
  await poll(s);
  await poll(s);
  assert.equal(s.canSetUp.get(), true);
  await s.setUpNow();
  assert.deepEqual(box.asked, [ASK + "setup"]);
  // Said in the cockpit's place, what happened to the route staying.
  assert.equal(s.page.get().asks, "Asking the G1000 to set up the cockpit…");
  assert.equal(
    s.status.get(),
    "The G1000 loads SkyDemon's routes in this aircraft",
  );
  await poll(s);
  assert.match(s.page.get().asks, /^Asking the G1000 to set up/);
  assert.doesNotMatch(s.status.get(), /^Asking/);
  assert.deepEqual(keys, []);
});

test("Sender: Set up the cockpit now sets all of the route's up anew at its start, without sending it again", async () => {
  const box = { route: LEVEL_ROUTE };
  const { s, keys, values, logged } = autopilotSender(box);
  await poll(s);
  assert.deepEqual(keys, [3500]);
  assert.equal(box.sent.length, 1);
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 6000;
  await poll(s);
  assert.deepEqual(keys, [3500]);
  assert.equal(s.canSetUp.get(), true);
  // Not needed: below the opened status line only.
  assert.equal(s.page.get().setUp, false);
  await s.setUpNow();
  await settle();
  assert.deepEqual(keys, [3500, 3500]);
  assert.equal(box.sent.length, 1);
  assert.ok(
    logged.log.some((l) =>
      /cockpit set-up for .*: set up with a tap at \d\d:\d\d:\d\dZ$/.test(l),
    ),
    logged.log.join("\n"),
  );
});

test("Sender: Set up the cockpit now without a route sets up the airport anew, with today's QNH", async () => {
  const box = { route: null };
  const { s, values } = cockpitSender(box);
  noRouteWith(box);
  await poll(s);
  await poll(s);
  assert.match(s.setupStatus.get(), /QNH 1018/);
  values["SEA LEVEL PRESSURE"] = 1009.1;
  await poll(s);
  assert.match(s.setupStatus.get(), /QNH 1018/);
  assert.equal(s.canSetUp.get(), true);
  await s.setUpNow();
  await settle();
  assert.match(s.setupStatus.get(), /QNH 1009/);
  // So where a route is none for the flight.
  const far = { route: FAR_OLD_ROUTE };
  const t = cockpitSender(far);
  await poll(t.s);
  await poll(t.s);
  t.values["SEA LEVEL PRESSURE"] = 1009.1;
  await t.s.setUpNow();
  await settle();
  assert.match(t.s.setupStatus.get(), /^Cockpit set .*QNH 1009/);
  assert.deepEqual(far.sent, []);
});

test("Sender: standing with the engine running after a landing, Set up the cockpit now, or Send again, sets up the next route", async () => {
  for (const tap of ["setUpNow", "sendNewest"]) {
    const box = { route: LEVEL_ROUTE };
    const a = autopilotSender(box);
    await poll(a.s);
    const t = await efbLandedAtEnd(a);
    const { s, keys, values, look } = t;
    // Taxiing in, it can't, and waits for the turnaround.
    values["GROUND VELOCITY"] = 10;
    look();
    box.route = TURN_ROUTE;
    await poll(s);
    assert.equal(s.canSetUp.get(), false);
    assert.equal(s.page.get().setUp, false);
    s.setUpNow();
    await settle();
    assert.deepEqual(keys, [3500]);
    // Standing, the engine running: offered with a tap.
    values["GROUND VELOCITY"] = 0;
    for (let i = 0; i < 6; i++) {
      look();
    }
    await poll(s);
    assert.deepEqual(keys, [3500]);
    assert.equal(s.canSetUp.get(), true);
    assert.equal(s.page.get().setUp, true, tap);
    await s[tap]();
    await settle();
    assert.deepEqual(keys, [3500, 5500], tap);
    s.refreshPage();
    assert.equal(s.page.get().setUp, false, tap);
    // Once: not again as the engine stops.
    values["ENG COMBUSTION:1"] = 0;
    look();
    await poll(s);
    await poll(s);
    assert.deepEqual(keys, [3500, 5500], tap);
  }
});

/** Has t's aircraft, of efbLandedAtEnd, stand, its engine running. */
async function efbStands(t) {
  t.values["GROUND VELOCITY"] = 0;
  for (let i = 0; i < 6; i++) {
    t.look();
  }
  await poll(t.s);
}

/** Has t's aircraft, of efbStands, stop its engine, and polls thrice. */
async function efbEngineOff(t) {
  t.values["ENG COMBUSTION:1"] = 0;
  t.look();
  for (let i = 0; i < 3; i++) {
    await poll(t.s);
  }
  await settle();
}

test("Sender: a tap on Set up the cockpit now before the turnaround doesn't keep the next route, not sent yet, from being sent in it, once, its set-up as the tap left it", async () => {
  // Saved in the air, or before the flight, which started elsewhere.
  for (const before of [false, true]) {
    const next = before
      ? Object.assign({}, TURN_ROUTE, { savedAt: 1 })
      : TURN_ROUTE;
    const box = { route: before ? next : LEVEL_ROUTE };
    const a = autopilotSender(box);
    await poll(a.s);
    a.keys.length = 0;
    const sent = box.sent.length;
    box.route = next;
    const t = await efbLandedAtEnd(a);
    await efbStands(t);
    assert.equal(box.sent.length, sent);
    assert.equal(t.s.counts(t.s.route), !before);
    assert.equal(t.s.canSetUp.get(), true);
    await t.s.setUpNow();
    await settle();
    assert.deepEqual(t.keys, [5500], String(before));
    assert.equal(box.sent.length, sent);
    // The pilot's own since stays.
    t.values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 7000;
    await efbEngineOff(t);
    assert.equal(box.sent.length, sent + 1, String(before));
    assert.match(t.s.status.get(), /^Handed to the avionics/);
    assert.deepEqual(t.keys, [5500], String(before));
  }
});

test("Sender: a tap's set-up before the turnaround that waits for the avionics' power doesn't keep the next route from being sent in it, and sets up once", async () => {
  const box = { route: LEVEL_ROUTE, timers: [15000, 1000, 2000, 500, 5000] };
  const a = autopilotSender(box);
  await poll(a.s);
  box.route = TURN_ROUTE;
  const t = await efbLandedAtEnd(a);
  t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
  await efbStands(t);
  await t.s.setUpNow();
  await settle();
  assert.equal(t.s.setup.waiting.route.id, "r2");
  await efbEngineOff(t);
  assert.equal(box.sent.length, 2);
  assert.deepEqual(t.keys, [3500]);
  t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await poll(t.s);
  await poll(t.s);
  assert.deepEqual(t.keys, [3500, 5500]);
  assert.equal(box.sent.length, 2);
});

test("Sender: a tap that set up the airport alone before the turnaround doesn't keep the newest route, at its start by then, from being sent and set up in it", async () => {
  const box = {
    route: TURN_ROUTE,
    facilities: NAV_FACILITIES.concat(simFac("A", "EDBX", 50, 7.85)),
  };
  const a = autopilotSender(box);
  await poll(a.s);
  const t = await efbLandedAtEnd(a);
  // Farther than 5 NM from its start, then within.
  t.values["PLANE LONGITUDE"] = 7.85;
  await efbStands(t);
  await t.s.setUpNow();
  await settle();
  assert.equal(t.s.setup.over, true);
  assert.equal(t.s.setup.routeRan(), false);
  t.values["PLANE LONGITUDE"] = 7.9;
  await efbStands(t);
  assert.deepEqual(box.sent, []);
  await efbEngineOff(t);
  assert.equal(box.sent.length, 1);
  assert.deepEqual(t.keys, [5500]);
});

test("Sender: Send to avionics after a landing, before the turnaround, sets up the route saved before the flight at its start, once, not the airport over it", async () => {
  for (const how of ["taxiing", "standing", "no power"]) {
    const box = { route: Object.assign({}, TURN_ROUTE, { savedAt: 1 }) };
    box.timers = [15000, 1000, 2000, 500, 5000];
    const a = cockpitSender(box);
    a.values["ENG COMBUSTION:1"] = 1;
    await poll(a.s);
    const t = await efbLandedAtEnd(a);
    if (how === "taxiing") {
      t.values["GROUND VELOCITY"] = 10;
      t.look();
      await poll(t.s);
    } else {
      await efbStands(t);
    }
    if (how === "no power") {
      t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
      await poll(t.s);
    }
    assert.equal(t.s.counts(t.s.route), false, how);
    assert.match(t.s.status.get(), /Tap Send to avionics to load it$/);
    const alt = () => t.keys.filter((k) => k === 5500).length;
    t.s.sendNewest();
    await settle();
    assert.equal(box.sent.length, 1, how);
    assert.equal(alt(), how === "standing" ? 1 : 0, how);
    await efbStands(t);
    await efbEngineOff(t);
    t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
    await poll(t.s);
    await poll(t.s);
    assert.equal(box.sent.length, 1, how);
    assert.equal(alt(), 1, how);
    assert.equal(t.s.setup.setupRoute.id, "r2", how);
    assert.match(t.s.setupStatus.get(), /ALT 5500, HDG/, how);
    assert.ok(
      t.s.setupLines.get().some((l) => /^Autopilot altitude 5,500/.test(l)),
      t.s.setupLines.get().join("\n"),
    );
  }
});

test("Sender: a tap's set-up of the airport alone that waits for the avionics' power doesn't keep the route sent in flight from setting up in the turnaround at its start", async () => {
  const box = {
    route: LEVEL_ROUTE,
    timers: [15000, 1000, 2000, 500, 5000],
    facilities: NAV_FACILITIES.concat(simFac("A", "EDBX", 50, 7.85)),
  };
  const a = autopilotSender(box);
  await poll(a.s);
  a.keys.length = 0;
  box.route = TURN_ROUTE;
  const t = await efbLandedAtEnd(a);
  t.s.sendNewest();
  await settle();
  // Farther than 5 NM from its start, then within.
  t.values["PLANE LONGITUDE"] = 7.85;
  t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
  await efbStands(t);
  await t.s.setUpNow();
  await settle();
  assert.equal(t.s.setup.waiting.route.id, "airport:EDBX");
  t.values["PLANE LONGITUDE"] = 7.95;
  await efbStands(t);
  await efbEngineOff(t);
  t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await poll(t.s);
  await poll(t.s);
  assert.deepEqual(t.keys, [5500]);
  assert.equal(box.sent.length, 2);
});

test("Sender: Set up the cockpit now whose lookup ends only after another route from the same start came doesn't set the old one over it", async () => {
  const box = { route: LEVEL_ROUTE };
  const { s, keys } = autopilotSender(box);
  await poll(s);
  const facilities = s.facilitiesFor;
  let release = () => {};
  const held = new Promise((r) => {
    release = r;
  });
  s.facilitiesFor = async function (route, anew) {
    if (route.id === LEVEL_ROUTE.id) {
      await held;
    }
    return facilities.call(this, route, anew);
  };
  const tapped = s.setUpNow();
  box.route = savedAgainRoute(1, 5500, 50);
  await poll(s);
  assert.deepEqual(keys, [3500, 5500]);
  release();
  await tapped;
  await settle();
  assert.deepEqual(keys, [3500, 5500]);
});

test("Sender: the fuel and payload a tap left out before the turnaround, as the engine ran, load once in it, but not over the pilot's change", async () => {
  // The next route, 20 gal, as TURN_ROUTE.
  const next = Object.assign({}, TURN_ROUTE, { loads: NAV_ROUTE.loads });
  for (const tap of ["setUpNow", "sendNewest"]) {
    for (const refuelled of [false, true]) {
      const box = { route: LEVEL_ROUTE };
      const a = cockpitSender(box, { "ENG COMBUSTION:1": 1 });
      a.values["FUEL TANK LEFT MAIN CAPACITY"] = 50;
      a.values["FUEL TANK RIGHT MAIN CAPACITY"] = 50;
      summedTanks(a.values, 30);
      await poll(a.s);
      box.route = next;
      const t = await efbLandedAtEnd(a);
      await efbStands(t);
      const fuel = () => t.s.setupLines.get().filter((l) => /^Fuel /.test(l));
      await t.s[tap]();
      await settle();
      assert.deepEqual(plain(fuel()), [
        "Fuel and payload not loaded: the engines run",
      ]);
      const alt = () => t.keys.filter((k) => k === 5500).length;
      assert.equal(alt(), 1);
      if (refuelled) {
        summedTanks(t.values, 40);
      }
      await efbEngineOff(t);
      assert.equal(
        t.values["FUEL TANK LEFT MAIN QUANTITY"],
        refuelled ? 40 : 10,
        tap,
      );
      assert.equal(fuel().length, 1);
      assert.match(
        fuel()[0],
        refuelled
          ? /^Fuel and payload not loaded: you changed them since/
          : /^Fuel and payload, SkyDemon's: fuel 75.7 L/,
      );
      assert.match(
        t.s.setupStatus.get(),
        refuelled ? /ALT 5500/ : /ALT 5500.*, fuel and payload$/,
      );
      assert.equal(alt(), 1);
      // Once: the pilot's after it stays.
      summedTanks(t.values, 25);
      await poll(t.s);
      await poll(t.s);
      assert.equal(t.values["FUEL TANK LEFT MAIN QUANTITY"], 25);
    }
  }
});

test("Sender: the fuel and payload left out for the parking brake stay out as it is set with the set-up off, or a route from elsewhere saved since", async () => {
  for (const [what, since] of [
    ["neither", NAV_ROUTE],
    ["off", { ...NAV_ROUTE, cockpitSetup: false }],
    ["elsewhere", { ...FAR_OLD_ROUTE, savedAt: NAV_ROUTE.savedAt + 1 }],
  ]) {
    const box = { route: NAV_ROUTE };
    const { s, values } = cockpitSender(box, { "BRAKE PARKING POSITION": 0 });
    summedTanks(values, 7);
    await poll(s);
    await poll(s);
    box.route = since;
    await poll(s);
    await poll(s);
    assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 7, what);
    values["BRAKE PARKING POSITION"] = 1;
    await poll(s);
    await settle();
    assert.equal(
      values["FUEL TANK LEFT MAIN QUANTITY"],
      what === "neither" ? 10 : 7,
      what,
    );
  }
});

test("Sender: a tap on Send again as the aircraft taxies in waits for the turnaround", async () => {
  const box = { route: LEVEL_ROUTE };
  const a = autopilotSender(box);
  await poll(a.s);
  const t = await efbLandedAtEnd(a);
  t.values["GROUND VELOCITY"] = 10;
  t.look();
  box.route = TURN_ROUTE;
  await poll(t.s);
  t.s.sendNewest();
  await settle();
  assert.deepEqual(t.keys, [3500]);
  await efbTurnAround(t);
  assert.deepEqual(t.keys, [3500, 5500]);
});

test("Sender: Set up the cockpit now isn't there in flight, with the switch off, nor while SkyDemonConnect tells nothing", async () => {
  const box = { route: LEVEL_ROUTE };
  const { s, values, clock } = autopilotSender(box);
  await poll(s);
  assert.equal(s.canSetUp.get(), true);
  box.route = Object.assign({}, LEVEL_ROUTE, { cockpitSetup: false });
  await poll(s);
  assert.equal(s.canSetUp.get(), false);
  box.route = LEVEL_ROUTE;
  await poll(s);
  assert.equal(s.canSetUp.get(), true);
  box.offline = true;
  for (let i = 0; i < 5; i++) {
    await poll(s);
    clock.now += 5000;
  }
  assert.equal(s.canSetUp.get(), false);
  box.offline = false;
  await poll(s);
  clock.now += 60000;
  await poll(s);
  assert.equal(s.canSetUp.get(), true);
  Object.assign(values, {
    "SIM ON GROUND": 0,
    "GROUND VELOCITY": 90,
    "PLANE ALT ABOVE GROUND": 1000,
  });
  await poll(s);
  assert.equal(s.canSetUp.get(), false);
});

test("Sender: a route picked elsewhere, SkyDemonConnect down as the pilot taps Set up the cockpit now or Send, and started again, which forgets the pick: the airport alone or the route, once, and the page tells what it told", async () => {
  // NAV_ROUTE, 6 NM north, saved long before the flight.
  const far = Object.assign({}, NAV_ROUTE, {
    savedAt: 1,
    points: NAV_ROUTE.points.map((p) => ({ ...p, lat: p.lat + 0.1 })),
  });
  const pick = Object.assign({}, far, {
    picked: true,
    savedAt: NAV_ROUTE.savedAt,
  });
  const PICKED =
    "Not sent: the route you picked. Tap Send to avionics to replace the flight plan";
  for (const tap of ["setUpNow", "sendNewest"]) {
    const sends = tap === "sendNewest";
    const box = { route: pick };
    const { s, values, clock } = cockpitSender(box);
    await poll(s);
    await poll(s);
    assert.equal(s.status.get(), PICKED);
    assert.equal(s.setupStatus.get(), "");
    values["SEA LEVEL PRESSURE"] = 1009.1;

    // One request without an answer: the page still has both buttons.
    box.offline = true;
    await poll(s);
    assert.equal(s.canSetUp.get(), true);
    assert.equal(s.canSend.get(), true);
    await s[tap]();
    await settle();
    const told = sends ? "Handed to the avionics at 01:00Z" : PICKED;
    assert.equal(s.status.get(), told);
    const alone = /^Cockpit set 01:00Z: QNH 1009, COM DEL\/ATIS$/;
    assert.match(s.setupStatus.get(), sends ? /^$/ : alone);
    for (let i = 0; i < 3; i++) {
      clock.now += 30000;
      await poll(s);
    }
    assert.match(s.status.get(), /^SkyDemonConnect isn't answering/);
    assert.equal(s.canSetUp.get(), false);

    box.offline = false;
    box.route = far;
    for (let i = 0; i < 3; i++) {
      clock.now += 60000;
      await poll(s);
    }
    assert.equal(s.status.get(), told);
    assert.equal(box.sent.length, sends ? 1 : 0);
    assert.match(s.setupStatus.get(), sends ? /^$/ : alone);

    // At its start, 3 NM off: sent there, unless it was, and set up.
    values["PLANE LATITUDE"] = 50.05;
    await poll(s);
    await poll(s);
    assert.equal(box.sent.length, 1, tap);
    assert.equal(s.status.get(), "Handed to the avionics at 01:00Z");
    assert.match(s.setupStatus.get(), /ALT 4500, .*, fuel and payload$/, tap);
  }
});

test("Sender: a route picked, the G1000 not asked to load it as SkyDemonConnect is down: the page tells what the G1000 told, and once it is back, the pick forgotten, the tap goes", async () => {
  const box = takingPosts({
    route: told("asked", { picked: true, savedAt: 100 }),
    g1000: true,
    post: () => Promise.reject(new TypeError("Failed to fetch")),
  });
  const { s, notes, clock } = routeSender(box);
  await poll(s);
  await poll(s);
  const before = s.status.get();
  assert.match(before, /^The G1000 asks whether to load EDAA-EDBB: /);
  await s.sendNewest();
  await poll(s);
  assert.deepEqual(notes, [
    "The G1000 wasn't asked to load EDAA-EDBB (SkyDemonConnect didn't answer)",
  ]);
  assert.equal(s.status.get(), before);
  box.route = told("asked");
  box.post = null;
  clock.now += 60000;
  await poll(s);
  assert.equal(s.status.get(), before);
  await s.sendNewest();
  await poll(s);
  assert.equal(box.asked.at(-1), ASK + "load&id=" + ROUTE.id);
  assert.equal(s.status.get(), "Asking the G1000 to load EDAA-EDBB…");
  box.route = told("loaded", { routeText: "EDAA-EDBB loaded" });
  await poll(s);
  assert.equal(s.status.get(), "The G1000: EDAA-EDBB loaded");
});

test("Sender: with the switch of the fuel and payload off, Set up the cockpit now, or Send again, sets the rest anew and leaves them; on again, the next tap loads them", async () => {
  const off = Object.assign({}, NAV_ROUTE, { cockpitLoads: false });
  const LEFT =
    "Fuel and payload not loaded: left to you, as their switch is off";
  for (const tap of ["setUpNow", "sendNewest"]) {
    const box = { route: off };
    const { s, values } = cockpitSender(box);
    summedTanks(values, 7);
    await poll(s);
    assert.match(s.setupStatus.get(), /QNH 1018/);
    values["SEA LEVEL PRESSURE"] = 1009.1;
    await s[tap]();
    await settle();
    await poll(s);
    assert.match(s.setupStatus.get(), /^Cockpit set .*QNH 1009/, tap);
    assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 7, tap);
    assert.ok(s.setupLines.get().includes(LEFT), tap);
    assert.equal(s.page.get().load, LEFT, tap);
    box.route = NAV_ROUTE;
    await poll(s);
    assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 7, tap);
    await s[tap]();
    await settle();
    await poll(s);
    assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10, tap);
    assert.equal(s.page.get().load, null, tap);
  }
});

test("Sender: a tap's set-up that waits for the avionics' power still does as the pilot sets the sim's clock, and as SkyDemonConnect is down, and sets up once", async () => {
  for (const by of [-3600, 13 * 3600]) {
    const box = {
      route: LEVEL_ROUTE,
      caught: {},
      timers: [15000, 1000, 2000, 500],
    };
    const { s, keys, values } = autopilotSender(box);
    values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
    values["E:ZULU TIME"] = 36000;
    await poll(s);
    await s.setUpNow();
    await settle();
    const waits = s.setupState.get();
    assert.match(waits, /^Cockpit set-up waits for the avionics' power/);
    values["E:ZULU TIME"] += by;
    s.tracker.tick(null);
    box.offline = true;
    for (let i = 0; i < 3; i++) {
      await poll(s);
    }
    assert.equal(s.setupState.get(), waits);
    assert.deepEqual(keys, []);
    values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
    await poll(s);
    values["E:ZULU TIME"] += by;
    stable(box);
    await settle();
    await poll(s);
    assert.deepEqual(keys, [3500]);
    box.offline = false;
    await poll(s);
    await poll(s);
    assert.deepEqual(keys, [3500]);
  }
});
