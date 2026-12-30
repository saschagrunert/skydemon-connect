// Unit tests of the next route on the EFB app's page once the aircraft
// landed at its start: which one shows, and what the page says to do for
// it. See load.js and efb-helpers.js.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { plain } = require("./load.js");
const {
  AIRPORTS,
  simFac,
  FLOWN,
  landedLines,
  pageState,
  poll,
  ROUTE,
  routeDetails,
  viewed,
} = require("./efb-helpers.js");
const {
  LEVEL_ROUTE,
  autopilotSender,
  TURN_ROUTE,
} = require("./efb-cockpit-helpers.js");

const LOADS = {
  loads: [
    { name: "Fuel", fuel: true, amount: 60 },
    { name: "Pilot", fuel: false, amount: 80 },
  ],
};

// The next one, with fuel and payload.
const NEXT = Object.assign({}, TURN_ROUTE, LOADS);

/**
 * A Sender of box, whose aircraft flew LEVEL_ROUTE, or o.first, landed at
 * o.lon, 8° E, where it ends, unless given, after a touch and go there with
 * o.again, and got o.next then, or in the air with o.inAir, null for none:
 * rolling out, the flight summed up.
 */
async function landed(o = {}, box = {}) {
  const more = Object.assign(
    { first: LEVEL_ROUTE, next: NEXT, inAir: false, lon: 8, again: false },
    o,
  );
  // Not the 1000 ms of its own ticks.
  box.timers = [15000, 2000, 500];
  box.route = more.first;
  const t = autopilotSender(box);
  Object.assign(t.values, { "FUEL TOTAL QUANTITY": 30 }, more.values);
  const look = async (n = 1) => {
    for (let i = 0; i < n; i++) {
      t.values["E:ZULU TIME"] += 1;
      t.s.tick();
    }
    await poll(t.s);
  };
  await poll(t.s);
  await look();
  Object.assign(t.values, {
    "SIM ON GROUND": 0,
    "GROUND VELOCITY": 90,
    "PLANE ALT ABOVE GROUND": 1000,
  });
  for (const share of [0.02, 0.2, 0.5, 0.8]) {
    t.values["PLANE LONGITUDE"] = 7 + (more.lon - 7) * share;
    await look();
    if (more.inAir && share === 0.5 && more.next) {
      box.route = more.next;
      await poll(t.s);
    }
  }
  if (more.again) {
    t.values["PLANE LONGITUDE"] = more.lon - 0.01;
    Object.assign(t.values, { "SIM ON GROUND": 1 });
    await look();
    Object.assign(t.values, { "SIM ON GROUND": 0 });
    await look();
    t.values["PLANE LONGITUDE"] = more.lon + 0.05;
    await look(2);
  }
  Object.assign(t.values, {
    "SIM ON GROUND": 1,
    "GROUND VELOCITY": 10,
    "PLANE ALT ABOVE GROUND": 0,
    "PLANE LONGITUDE": more.lon,
  });
  await look(7);
  if (more.next) {
    box.route = more.next;
  }
  await look();
  const text = () => {
    const next = t.s.nextRoute();
    return next && next.text;
  };
  return Object.assign(t, { box, look, text });
}

const STOP = "Set the parking brake and stop the engine: ";
const ALL_SET = STOP + "the cockpit, fuel and payload are then set";
const COCKPIT_SET = STOP + "the cockpit is then set";

test("Sender: the next route shows once the flight is summed up, where the aircraft landed at its start, until the engine starts", async () => {
  const t = await landed();
  assert.equal(t.text(), ALL_SET);
  const { name, gal, lbsPerGallon } = t.s.nextRoute();
  assert.equal(name, "Bb - Cc");
  assert.equal(gal, 30);
  assert.equal(lbsPerGallon, 6);
  // On blocks, and after the turnaround: set up, nothing to do.
  t.values["GROUND VELOCITY"] = 0;
  await t.look(7);
  assert.equal(t.text(), ALL_SET);
  t.values["ENG COMBUSTION:1"] = 0;
  t.values["BRAKE PARKING POSITION"] = 1;
  await t.look();
  await t.look();
  assert.equal(t.text(), "");
  assert.equal(t.keys.length, 2);
  t.values["ENG COMBUSTION:1"] = 1;
  await t.look();
  assert.equal(t.s.nextRoute(), null);
});

test("Sender: the next route has its name by its airports, as its file has that of the first route in it", async () => {
  const facilities = AIRPORTS.concat([simFac("A", "EDCC", 50, 9)]);
  const t = await landed({}, { facilities });
  assert.equal(t.s.nextRoute().name, "EDBB-EDCC");
});

test("Sender: no next route: none came, the last landing of the plan, landed over 5 NM from its start, or for no route", async () => {
  assert.equal((await landed({ next: null })).text(), null);
  // Landed short of its start by so many NM, in the air when it came.
  const short = (nm) => landed({ lon: 8 - nm / 38.6, inAir: true });
  assert.notEqual((await short(4.9)).text(), null);
  const far = await short(5.1);
  assert.notEqual(far.s.measured.flown.get(), null);
  assert.equal(far.text(), null);
  // Nor one that counts there, as sent with a tap.
  far.s.away = false;
  far.s.sent.set(true);
  far.s.counts = () => true;
  assert.equal(far.text(), null);
  // While the pilot log still has the route flown.
  const held = await landed();
  held.s.routeFlown = () => held.s.measured.details;
  assert.equal(held.text(), null);
  // None for this flight.
  const none = await landed();
  none.s.counts = () => false;
  assert.equal(none.text(), null);
  // A circuit back where it began, the route flown.
  const circuit = Object.assign({}, LEVEL_ROUTE, {
    points: LEVEL_ROUTE.points.concat([LEVEL_ROUTE.points[0]]),
  });
  assert.equal((await landed({ first: circuit, next: null })).text(), null);
});

test("Sender: none after landing elsewhere than the route flown ends, though the route to come starts there", async () => {
  const there = Object.assign({}, NEXT, {
    points: [{ lat: 50, lon: 7.5, aerodrome: true }, NEXT.points[1]],
  });
  for (const inAir of [false, true]) {
    const t = await landed({ next: there, inAir, lon: 7.5 });
    assert.notEqual(t.s.measured.flown.get(), null);
    assert.equal(t.text(), null, String(inAir));
  }
  // Without a route flown, none was planned elsewhere.
  const free = await landed({ first: null, next: there, lon: 7.5 });
  assert.notEqual(free.text(), null);
});

test("Sender: landed at the alternate, the route from there is the next, as at the destination", async () => {
  const at = (lon) => ({ lat: 50, lon, aerodrome: true });
  const there = Object.assign({}, NEXT, { points: [at(7.5), NEXT.points[1]] });
  const diverted = (lon, more) =>
    landed({
      first: Object.assign({}, LEVEL_ROUTE, { alternate: at(lon) }),
      next: there,
      lon: 7.5,
      ...more,
    });
  for (const inAir of [false, true]) {
    const t = await diverted(7.5, { inAir });
    const sent = "it is then sent, and the cockpit, fuel and payload are set";
    assert.equal(t.text(), inAir ? STOP + sent : ALL_SET);
    // Of the plan to the destination nothing is compared.
    assert.equal(t.s.measured.flown.get().planned, null);
    assert.equal((await diverted(7.7, { inAir })).text(), null);
  }
});

test("Sender: the route saved in the air for the next flight is that also where the flight had none, or landed twice", async () => {
  const says =
    STOP + "it is then sent, and the cockpit, fuel and payload are set";
  for (const o of [
    { first: null },
    { again: true },
    { first: null, again: true },
  ]) {
    const t = await landed(Object.assign({ inAir: true }, o));
    assert.equal(t.s.measured.flown.get().planned, null);
    assert.equal(t.text(), says, JSON.stringify(o));
  }
  // Also a round trip from there, which the aircraft took off for only
  // where that starts.
  const trip = Object.assign({}, NEXT, {
    points: [NEXT.points[0], NEXT.points[1], NEXT.points[0]],
  });
  const after = await landed({ first: null, next: trip, inAir: true });
  assert.equal(after.text(), says);
  // The route flown, saved in the air: from where the flight began.
  const own = await landed({ first: null, next: LEVEL_ROUTE, inAir: true });
  assert.notEqual(own.s.measured.flown.get(), null);
  assert.equal(own.text(), null);
  // Back where it began, too.
  const back = { first: null, next: LEVEL_ROUTE, inAir: true, lon: 7.05 };
  assert.equal((await landed(back)).text(), null);
  const circuit = Object.assign({}, NEXT, {
    points: [LEVEL_ROUTE.points[0], ROUTE.points[1], LEVEL_ROUTE.points[0]],
  });
  const edited = {
    first: circuit,
    next: Object.assign({}, circuit, { id: "e" }),
  };
  const round = await landed(Object.assign({ inAir: true, lon: 7.05 }, edited));
  assert.notEqual(round.s.measured.flown.get(), null);
  assert.equal(round.text(), null);
  // Begun in the air, no takeoff is known.
  round.s.tracker.blocks.takeoffs = [];
  assert.equal(round.text(), null);
});

test("Sender: after a short stop, the flight on by the second route ends where that does", async () => {
  for (const [inAir, diverted] of [
    [false, false],
    [true, false],
    [false, true],
  ]) {
    // Or where its alternate is.
    const [from, , to] = NEXT.points;
    const onward = { points: [from, { lat: 52, lon: 9 }], alternate: to };
    const next = Object.assign({}, NEXT, diverted ? onward : {});
    const t = await landed({ next });
    const third = Object.assign({}, NEXT, {
      id: "third",
      points: NEXT.points.slice().reverse(),
    });
    const end = NEXT.points[NEXT.points.length - 1];
    Object.assign(t.values, {
      "SIM ON GROUND": 0,
      "GROUND VELOCITY": 90,
      "PLANE ALT ABOVE GROUND": 1000,
    });
    const start = NEXT.points[0];
    for (const share of [0.02, 0.3, 0.6, 1]) {
      t.values["PLANE LATITUDE"] = start.lat + (end.lat - start.lat) * share;
      t.values["PLANE LONGITUDE"] = start.lon + (end.lon - start.lon) * share;
      await t.look();
    }
    if (inAir) {
      t.box.route = third;
      await t.look();
    }
    Object.assign(t.values, {
      "SIM ON GROUND": 1,
      "GROUND VELOCITY": 10,
      "PLANE ALT ABOVE GROUND": 0,
    });
    await t.look(7);
    assert.equal(t.s.measured.flown.get().landings.length, 2);
    assert.equal(t.s.measured.taken.route.id, LEVEL_ROUTE.id);
    // By the one flown, whichever came after it.
    const { route, legs } = t.s.measured.details;
    assert.equal(route.id, NEXT.id);
    if (!diverted) {
      assert.equal(t.s.landedAt().name, legs.legs[legs.legs.length - 1].to);
    }
    if (!inAir) {
      assert.equal(t.text(), null);
      t.box.route = third;
      await t.look();
    }
    assert.notEqual(t.text(), null);
  }
});

test("Sender: the same route twice in a plan file, e.g. two circuits: the second is the next one, by what it follows", async () => {
  const circuit = Object.assign({}, NEXT, {
    id: "c",
    points: [LEVEL_ROUTE.points[0], ROUTE.points[1], LEVEL_ROUTE.points[0]],
  });
  const at = async (follows) => {
    const t = await landed({
      first: circuit,
      next: Object.assign({}, circuit, { follows }),
      lon: 7.05,
    });
    assert.notEqual(t.s.measured.flown.get(), null);
    return t.s.nextRoute();
  };
  assert.notEqual(await at("c"), null);
  assert.equal(await at(""), null);
  assert.equal(await at("other"), null);
});

test("Sender: what to do for the next route, and what then happens, by what sends it and what the set-up may set", async () => {
  // As ticked off in SkyDemonConnect, which its answers tell.
  const off = (o) => ({
    first: Object.assign({}, LEVEL_ROUTE, o),
    next: Object.assign({}, NEXT, o),
  });
  const noLoads = off({ cockpitLoads: false });
  const noSetup = off({ cockpitSetup: false });
  const planned = (o) => Object.assign({}, NEXT, o);
  const bare = planned({ loads: [] });
  const state = (routeState, route = NEXT) =>
    Object.assign({}, route, { routeState });
  for (const [name, o, box, want] of [
    ["sent, with loads", {}, {}, ALL_SET],
    ["none in the route", { next: bare }, {}, COCKPIT_SET],
    [
      "no payload",
      { next: planned({ loads: LOADS.loads.slice(0, 1) }) },
      {},
      STOP + "the cockpit and fuel are then set",
    ],
    [
      "fuel of an unknown unit",
      { next: planned({ fuelUnitAssumed: true }) },
      {},
      STOP + "the cockpit and payload are then set",
    ],
    ["loads off", noLoads, {}, COCKPIT_SET],
    [
      "no refuel at stops",
      off({ cockpitRefuel: false }),
      {},
      STOP + "the cockpit and payload are then set",
    ],
    ["set-up off, sent", noSetup, {}, ""],
    [
      "not sent",
      { inAir: true },
      {},
      STOP + "it is then sent, and the cockpit, fuel and payload are set",
    ],
    [
      "not sent, loads off",
      Object.assign({ inAir: true }, noLoads),
      {},
      STOP + "it is then sent, and the cockpit is set",
    ],
    [
      "not sent, set-up off",
      Object.assign({ inAir: true }, noSetup),
      {},
      STOP + "it is then sent",
    ],
    [
      "two engines",
      {
        values: { "NUMBER OF ENGINES": 2, "ENG COMBUSTION:2": 1 },
      },
      {},
      "Set the parking brake and stop the engines: the cockpit, fuel and payload are then set",
    ],
    [
      "no engine seen",
      { values: { "ENG COMBUSTION:1": 0 } },
      {},
      "Set the parking brake and stand for 30 seconds: the cockpit, fuel and payload are then set",
    ],
    ["a route plugin", { next: state("loaded") }, { g1000: true }, ALL_SET],
    [
      "a route plugin, KEEP",
      { next: state("kept") },
      { g1000: true },
      STOP + "the G1000 then asks whether to load it",
    ],
    [
      "a route plugin, its question closed",
      { next: state("closed") },
      { g1000: true },
      STOP + "it is then loaded, and the cockpit, fuel and payload are set",
    ],
    [
      "its question closed, set-up off",
      { next: state("closed", noSetup.next) },
      { g1000: true },
      STOP + "it is then loaded",
    ],
    [
      "by its own name, set-up off",
      { next: state("kept", noSetup.next) },
      { g1000: true, avionics: "G3X Touch" },
      STOP + "the G3X Touch then asks whether to load it",
    ],
    [
      "a route plugin, set-up off",
      { next: state("loaded", noSetup.next) },
      { g1000: true },
      "",
    ],
    // Circuits, then a route from there: by what it follows.
    ...[{}, { g1000: true }].map((box) => [
      "from where the flight began",
      {
        first: Object.assign(state("loaded"), {
          id: "c",
          points: [
            LEVEL_ROUTE.points[0],
            ROUTE.points[1],
            LEVEL_ROUTE.points[0],
          ],
        }),
        next: Object.assign({}, LEVEL_ROUTE, LOADS, {
          routeState: box.g1000 ? "loaded" : "",
          follows: "c",
        }),
        lon: 7.02,
      },
      box,
      ALL_SET,
    ]),
    // What to do now, the status line says.
    ["it asks", { next: state("asked") }, { g1000: true }, ""],
  ]) {
    assert.equal((await landed(o, box)).text(), want, name);
  }
});

test("Sender: the fuel and payload the pilot changed since aren't said to be set for the next route, nor a set-up that doesn't come by itself", async () => {
  const loaded = Object.assign({}, NEXT, { routeState: "loaded" });
  const g1000 = await landed({ next: loaded }, { g1000: true });
  const t = await landed();
  for (const { s, text } of [g1000, t]) {
    assert.equal(text(), ALL_SET);
    s.setup.loads = { own: { now: null, was: null } };
    assert.equal(text(), COCKPIT_SET);
  }
  // Set up with a tap before the engine stopped.
  const tapped = await landed();
  tapped.s.setUpSaid = () => "Cockpit set";
  assert.equal(tapped.text(), ALL_SET);
  tapped.s.setupLanding = tapped.s.setup.landing;
  assert.equal(tapped.text(), "");
  // A circuit back where the flight began, sent with a tap in the air.
  t.s.setup.flewFrom = () => true;
  assert.equal(t.text(), "");
});

test("Sender: while SkyDemonConnect doesn't answer, nothing is said to be sent or set up", async () => {
  for (const inAir of [true, false]) {
    const t = await landed({ inAir });
    assert.notEqual(t.text(), "");
    t.s.failing = "SkyDemonConnect isn't answering";
    assert.equal(t.text(), "");
  }
});

test("Sender: a landing elsewhere than planned is named by the nearest airport within 5 NM, one at the destination as the route has it", async () => {
  const near = (lat) => ({
    facilities: AIRPORTS.concat([
      Object.assign(simFac("A", "EDCC", lat, 7.5), {
        name: "CHARLIE",
        frequencies: [{ type: 3, freqMHz: 123.655, name: "" }],
      }),
    ]),
  });
  const at = async (o, box) =>
    plain((await landed(Object.assign({ next: null }, o), box)).s.landedAt());
  const there = await at({}, {});
  assert.equal(there.name, "EDBB");
  assert.deepEqual(await at({ lon: 7.5 }, near(50 + 3.5 / 60)), {
    name: "EDCC",
    full: "Charlie",
    info: "UNICOM 123.655",
  });
  assert.equal(await at({ lon: 7.5 }, near(50 + 5.5 / 60)), null);
  // Also as the pilot sets the sim's clock after it.
  const t = await landed({ next: null, lon: 7.5 }, near(50 + 3.5 / 60));
  const was = t.s.times.get().landing;
  let by = 0;
  Object.defineProperty(t.values, "E:SIMULATION TIME", {
    get: () => t.values["E:ZULU TIME"] - by,
  });
  await t.look();
  t.values["E:ZULU TIME"] += by = 3600;
  await t.look();
  assert.equal(t.s.times.get().landing, was + 3600);
  assert.equal(t.s.landedAt().name, "EDCC");
  // Without a route, too.
  assert.deepEqual(await at({ first: null, lon: 7.5 }, near(50 + 3.5 / 60)), {
    name: "EDCC",
    full: "Charlie",
    info: "UNICOM 123.655",
  });
});

test("Sender: the page loaded anew after the landing knows neither the flight nor what comes next, and sets up the route there as at a start", async () => {
  const t = autopilotSender({ route: NEXT, timers: [15000, 2000, 500] });
  Object.assign(t.values, { "PLANE LONGITUDE": 8, "GROUND VELOCITY": 10 });
  for (let i = 0; i < 10; i++) {
    t.values["E:ZULU TIME"] += 1;
    t.s.tick();
    await poll(t.s);
  }
  assert.equal(t.s.measured.flown.get(), null);
  assert.equal(t.s.times.get().landing, null);
  assert.equal(t.s.landedAt(), null);
  assert.equal(t.s.nextRoute(), null);
  t.values["GROUND VELOCITY"] = 0;
  t.values["ENG COMBUSTION:1"] = 0;
  for (let i = 0; i < 10; i++) {
    t.values["E:ZULU TIME"] += 1;
    t.s.tick();
    await poll(t.s);
  }
  assert.deepEqual(t.keys, [5500]);
  assert.equal(t.s.nextRoute(), null);
});

test("view: the next route's card says what to do and what happens then, and the status line leaves that to it", () => {
  const { scope, sender, r, values } = viewed();
  const next = Object.assign({}, NEXT, {
    routeNumber: 2,
    routeCount: 3,
    levelFt: 5500,
    performance: {
      cruise: "Normal",
      trueAirspeed: true,
      entries: [{ levelFt: 5500, kt: 110, burn: 26 }],
    },
  });
  // From EDBB, by its name.
  const details = (route) => {
    const d = routeDetails(scope, route);
    d.legs.fromName = "Bravo <b>";
    return d;
  };
  sender.details.set(details(next));
  sender.route = next;
  values["FUEL TOTAL QUANTITY"] = 30;
  const shown = (name) => r[name].instance.style.display !== "none";
  let text = ALL_SET;
  const name = "EDBB-<EDCC>";
  sender.nextRoute = () => ({ name, text, gal: 30, lbsPerGallon: 6 });
  const wait = "Cockpit not set up: waiting until the aircraft is parked";
  sender.status.set("Handed to the avionics at 01:00Z");
  sender.setupState.set(wait);
  sender.page.set(pageState({ setUp: true }));
  const status = () => r.statusBar.instance.innerHTML.replace(/<[^>]*>/g, "");
  assert.ok(!shown("nextRouteCard"));
  assert.match(status(), /^Cockpit not set up: waiting/);

  // Not after a landing before it is summed up, as at a touch and go.
  sender.times.set(
    Object.assign(scope.noTimes(), { takeoff: 3000, landing: 3600 }),
  );
  assert.ok(!shown("nextRouteCard"));
  sender.flown.set(FLOWN);
  assert.ok(shown("nextRouteCard") && shown("landedCard"));
  const lines = () => landedLines(r.nextRouteCard.instance.innerHTML);
  assert.deepEqual(lines(), [
    "Next: EDBB-&lt;EDCC&gt; \u00b7 Route 2 of 3 \u00b7 Bravo &lt;b&gt; to AD02",
    "Distance 39\u00a0NM",
    "Time 21\u00a0min \u00b7 in still air",
    "Fuel planned 60.0\u00a0L \u00b7 113.6\u00a0L on board" + ALL_SET,
  ]);
  assert.match(r.nextRouteCard.instance.innerHTML, /sdc-mark busy/);
  assert.match(status(), /^Handed to the avionics/);
  // Set up: nothing to do any more, what the set-up says again.
  text = "";
  sender.live.set({
    routeId: null,
    legIndex: null,
    at: [],
    passed: [],
    gs: 0,
    fob: 30,
    lbsPerGallon: 6,
    flow: 0,
  });
  assert.doesNotMatch(lines().join(), /parking brake/);
  assert.match(status(), /^Cockpit not set up: waiting/);
  // A route without a cruise profile and loads: neither time nor fuel.
  sender.details.set(details(Object.assign({}, NEXT, { loads: [] })));
  assert.deepEqual(lines(), [
    "Next: EDBB-&lt;EDCC&gt; \u00b7 Bravo &lt;b&gt; to AD02",
    "Distance 39\u00a0NM",
  ]);
  // Gone with the flight summed up.
  sender.flown.set(null);
  assert.ok(!shown("nextRouteCard"));
});
