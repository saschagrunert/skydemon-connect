// Unit tests of the EFB app in a turnaround: after a landing, the next
// leg's route is sent and sets up the cockpit at its start as at the
// flight's. See load.js and efb-helpers.js.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { plain, settle } = require("./load.js");
const {
  AIRPORTS,
  ROUTE,
  poll,
  pollGone,
  routeSender,
  simFac,
  UNREADABLE,
} = require("./efb-helpers.js");
const {
  LEVEL_ROUTE,
  autopilotSender,
  TURN_ROUTE,
  efbLandedAtEnd,
  efbTurnAround,
  efbAvionicsAgain,
  efbFlyAlong,
} = require("./efb-cockpit-helpers.js");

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
    "Cockpit not set up: waiting until the aircraft is parked with the engine stopped\nFor Bb - Cc: sent by itself at its start",
  );
  assert.equal(
    s.loadNeeded(),
    "Not loaded by the cockpit set-up: waiting until the aircraft is parked with the engine stopped",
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
      "[SkyDemonConnect] cockpit set-up for Bb - Cc: after the landing at EDBB, parked with the engine stopped",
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
        "Bb - Cc: after the landing at EDBB, parked with the engine stopped",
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
  "[SkyDemonConnect] cockpit set-up for Bb - Cc: after the landing at EDBB, parked with the engine stopped";

/** How often t's app logged EFB_TURN_LOG. */
function efbTurnLogs(t) {
  return t.logged.log.filter((l) => l === EFB_TURN_LOG).length;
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
  // Another circuit from there: the airport's set up for it, then the
  // circuit itself said as left alone on purpose, with the tap that sets
  // it up.
  box.route = Object.assign({}, EFB_CIRCUIT, { id: "c2", name: "Aa - Aa 2" });
  await poll(t.s);
  await poll(t.s);
  assert.equal(t.s.setup.setupRoute.id, "airport:EDAA");
  await poll(t.s);
  assert.equal(
    t.s.setup.state,
    "Cockpit left as it is: Aa - Aa 2 starts near where the aircraft took off. Tap Set up the cockpit now to set it up\nFor Aa - Aa 2: sent by itself at its start",
  );
  t.s.sendNewest();
  await settle();
  assert.deepEqual(t.keys, [3500, 2000]);
});

test("Sender: cockpit set-up in a turnaround: with the set-up off, a circuit back where the leg began is said not set up as it is off, as a tap sets nothing up then", async () => {
  const box = { route: LEVEL_ROUTE };
  const t = await efbInFlight(box, EFB_CIRCUIT, true, 7);
  t.values["ENG COMBUSTION:1"] = 0;
  t.look();
  await poll(t.s);
  await poll(t.s);
  // The airport's set up first, as it would be before the circuit.
  await efbAvionicsAgain(t, box);
  assert.equal(t.s.setup.setupRoute.id, "airport:EDAA");
  box.route = Object.assign({}, EFB_CIRCUIT, {
    id: "c2",
    name: "Aa - Aa 2",
    cockpitSetup: false,
  });
  await poll(t.s);
  await poll(t.s);
  assert.equal(t.s.setup.on, false);
  assert.match(
    t.s.setup.state,
    /^Cockpit not set up: the set-up is off\nFor Aa - Aa 2: /,
  );
  t.s.sendNewest();
  await settle();
  assert.deepEqual(t.keys, [3500]);
});

test("Sender: cockpit set-up in a turnaround: the next route of a plan handed out after circuits sent with a tap in flight sets up from the same airfield", async () => {
  const box = { route: LEVEL_ROUTE };
  const t = await efbInFlight(box, EFB_CIRCUIT, true, 7);
  // Handed out after the circuits flown, not after the route set up at
  // the start.
  box.route = Object.assign({}, LEVEL_ROUTE, { id: "r2", follows: "c" });
  await poll(t.s);
  t.values["ENG COMBUSTION:1"] = 0;
  t.look();
  await poll(t.s);
  await poll(t.s);
  assert.equal(t.s.setupFlew(), false);
  assert.deepEqual(t.keys, [3500, 3500]);
  assert.doesNotMatch(t.s.setup.state, /^Cockpit left as it is: /);
});

/**
 * Has t's aircraft, of autopilotSender at EFB_CIRCUIT's start, its
 * engine started, fly the circuit and land back there, rolling out at
 * 20 kt.
 */
async function efbCircuit(t) {
  t.look = () => {
    t.values["E:ZULU TIME"] += 1;
    t.s.tracker.tick(null);
  };
  t.values["ENG COMBUSTION:1"] = 1;
  t.look();
  Object.assign(t.values, {
    "SIM ON GROUND": 0,
    "GROUND VELOCITY": 90,
    "PLANE ALT ABOVE GROUND": 1000,
  });
  for (const lon of [7.01, 7.3, 7.5, 7.2]) {
    t.values["PLANE LONGITUDE"] = lon;
    t.look();
    await poll(t.s);
  }
  Object.assign(t.values, {
    "SIM ON GROUND": 1,
    "GROUND VELOCITY": 20,
    "PLANE ALT ABOVE GROUND": 0,
    "PLANE LONGITUDE": 7,
  });
  t.look();
  await poll(t.s);
}

test("Sender: cockpit set-up in a turnaround: the next route of a plan handed out after the circuits flown sets up from the same airfield, but not once flown itself", async () => {
  for (const [next, want] of [
    // The plan's second route, from the same airfield.
    [Object.assign({}, LEVEL_ROUTE, { id: "r2", follows: "c" }), 3500],
    // More circuits, at 2500 ft.
    [
      Object.assign({}, EFB_CIRCUIT, {
        id: "c2",
        follows: "c",
        points: [
          EFB_CIRCUIT.points[0],
          Object.assign({}, EFB_CIRCUIT.points[1], { levelFt: 2500 }),
          EFB_CIRCUIT.points[0],
        ],
      }),
      2500,
    ],
  ]) {
    const box = { route: EFB_CIRCUIT };
    const t = autopilotSender(box);
    await poll(t.s);
    assert.deepEqual(t.keys, [2000]);
    await efbCircuit(t);
    // Handed out after the circuits, as SkyDemonConnect does once the
    // aircraft stopped.
    box.route = next;
    await poll(t.s);
    await efbTurnAround(t);
    await poll(t.s);
    assert.deepEqual(t.keys, [2000, want], next.id);
    assert.match(t.s.setupStatus.get(), new RegExp(": ALT " + want + "\\b"));
  }

  // Those circuits flown, and served still after their landing: the
  // route just flown, not set up again.
  const box = { route: EFB_CIRCUIT };
  const t = autopilotSender(box);
  await poll(t.s);
  await efbCircuit(t);
  const more = Object.assign({}, EFB_CIRCUIT, { id: "c2", follows: "c" });
  box.route = more;
  await poll(t.s);
  await efbTurnAround(t);
  await poll(t.s);
  assert.deepEqual(t.keys, [2000, 2000]);
  await efbCircuit(t);
  await efbTurnAround(t);
  await poll(t.s);
  await poll(t.s);
  assert.deepEqual(t.keys, [2000, 2000]);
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
    "SkyDemon's fuel and payload changed: not loaded again, the aircraft isn't parked at the route's start",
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

test("cockpit set-up: a tap's set-up anew after a landing gives up while the aircraft rolls, what was set up staying, and sets up standing still", async () => {
  const box = { route: LEVEL_ROUTE };
  const { s, notes, values } = await efbSetUp(box);
  const why = "waiting until the aircraft is parked with the engine stopped";
  const setAnew = () => {
    s.setup.anew(LEVEL_ROUTE, false, true);
    return s.setup.set(LEVEL_ROUTE, null, [], () => true, why);
  };
  values["GROUND VELOCITY"] = 8;
  assert.equal(await setAnew(), null);
  assert.equal(s.setup.waiting, null);
  assert.deepEqual(notes.slice(-1), ["Cockpit not set up anew: taxiing"]);
  values["GROUND VELOCITY"] = 0;
  const told = await setAnew();
  assert.ok(told && told.lines.length > 0);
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

/**
 * routeSender of box at lon, its airports EDAA, EDBB and EDCC 1° apart,
 * with step, which moves the aircraft to lon, in the air or on the
 * ground at gs, a second later, ticks and polls, and stand, which stands
 * it still for 200 s, its engine running: { ...routeSender's, step,
 * stand }. The PC's clock is a minute past ROUTE's save, as of a route
 * saved before the flight: not one dated ahead of the clock, which
 * wouldn't count as saved since a takeoff anyway, see
 * Sender.savedSinceLift.
 */
function hotStand(box, lon) {
  Object.assign(box, {
    timers: [15000],
    facilities: AIRPORTS.concat([simFac("A", "EDCC", 50, 9)]),
  });
  const t = routeSender(box);
  t.clock.now = ROUTE.savedAt + 60000;
  t.values["PLANE LONGITUDE"] = lon;
  const step = async (at, air, gs) => {
    t.values["E:ZULU TIME"] += 1;
    Object.assign(
      t.values,
      air
        ? {
            "SIM ON GROUND": 0,
            "GROUND VELOCITY": 90,
            "PLANE ALT ABOVE GROUND": 1000,
          }
        : {
            "SIM ON GROUND": 1,
            "GROUND VELOCITY": gs,
            "PLANE ALT ABOVE GROUND": 0,
          },
      { "PLANE LONGITUDE": at },
    );
    t.s.tick();
    await poll(t.s);
  };
  const stand = async () => {
    for (let i = 0; i < 200; i++) {
      t.values["E:ZULU TIME"] += 1;
      t.values["GROUND VELOCITY"] = 0;
      t.s.tick();
    }
    await poll(t.s);
  };
  return Object.assign(t, { step, stand });
}

test("Sender: a takeoff after a stand on blocks with the engine running decides anew which route counts, by where the aircraft lifted off", async () => {
  // EDAA-EDBB flown, then on blocks at EDBB with the engine running, and
  // on to EDCC.
  const box = { route: ROUTE };
  const t = hotStand(box, 7);
  await poll(t.s);
  await t.step(7, false, 40);
  for (const lon of [7.2, 7.5, 7.8]) {
    await t.step(lon, true);
  }
  await t.step(8, false, 40);
  await t.stand();
  assert.equal(t.s.counts(t.s.route), true);
  await t.step(8, false, 10);
  await t.step(8.01, false, 40);
  // Decided as the tick sees the takeoff, SkyDemonConnect answering,
  // not only with its next answer.
  Object.assign(t.values, {
    "E:ZULU TIME": t.values["E:ZULU TIME"] + 1,
    "SIM ON GROUND": 0,
    "GROUND VELOCITY": 90,
    "PLANE ALT ABOVE GROUND": 1000,
    "PLANE LONGITUDE": 8.05,
  });
  t.s.tick();
  assert.equal(t.s.liftPending, false);
  assert.equal(t.s.counts(t.s.route), false);
  await poll(t.s);
  // The route flown doesn't start there: no route for this flight, the
  // pilot log named by the stand, not following EDAA-EDBB again. How far
  // from the takeoff it starts, as that decided it,
  // also as the aircraft flies on.
  const fromTakeoff =
    "No route for this flight: your newest, EDAA-EDBB, starts 41 NM from where you took off";
  assert.equal(t.s.counts(t.s.route), false);
  assert.equal(t.s.status.get(), fromTakeoff);
  assert.ok(
    t.logged.log.some((l) =>
      l.includes(
        "taken off after a stand on blocks with the engine running, a new flight: no route for it",
      ),
    ),
  );
  assert.ok(
    t.logged.log.includes(
      "[SkyDemonConnect] EDAA-EDBB: no route for this flight, it starts 41 NM from where you took off",
    ),
  );
  await t.step(8.5, true);
  assert.equal(t.s.live.get().routeId, null);
  assert.equal(t.s.status.get(), fromTakeoff);
  await t.step(8.7, true);
  assert.equal(t.s.status.get(), fromTakeoff);
  // So with the G1000 loading the routes.
  const w = await standingAtEdbb({ route: ROUTE, g1000: true });
  for (const lon of [8.05, 8.5, 8.7]) {
    await w.step(lon, true);
  }
  assert.equal(w.s.avionics, "G1000");
  assert.equal(w.s.counts(w.s.route), false);
  assert.equal(
    w.s.status.get(),
    fromTakeoff + ". To use it, tap Load in the G1000",
  );
  await settle();
  assert.equal(t.s.noRoute.get(), "EDBB (no route)");
  // No set-up in the air.
  assert.equal(t.s.setupLines.get().length, 0);

  // Taken off while SkyDemonConnect didn't answer: decided once it does,
  // by where the aircraft lifted off all the same.
  // A twin, said so.
  const down = { route: ROUTE };
  const v = hotStand(down, 7);
  v.values["NUMBER OF ENGINES"] = 2;
  v.values["ENG COMBUSTION:2"] = 1;
  await poll(v.s);
  await v.step(7, false, 40);
  for (const lon of [7.2, 7.5, 7.8]) {
    await v.step(lon, true);
  }
  await v.step(8, false, 40);
  await v.stand();
  down.offline = true;
  for (let i = 0; i < 3; i++) {
    await poll(v.s);
  }
  assert.equal(v.s.route, null);
  await v.step(8, false, 10);
  await v.step(8.01, false, 40);
  await v.step(8.05, true);
  await v.step(8.2, true);
  assert.equal(v.s.liftPending, true);
  // Back, but telling nothing yet: still not decided.
  down.offline = false;
  down.fetch = () =>
    Promise.resolve({
      ok: false,
      status: 404,
      headers: { get: () => null },
      text: () =>
        Promise.resolve(
          JSON.stringify({ reason: "SkyDemon's routes are still being read" }),
        ),
    });
  await v.step(8.3, true);
  assert.equal(v.s.liftPending, true);
  assert.ok(!v.logged.log.some((l) => l.includes("taken off after a stand")));
  delete down.fetch;
  await v.step(8.5, true);
  assert.equal(v.s.liftPending, false);
  assert.equal(v.s.counts(v.s.route), false);
  assert.equal(v.s.status.get(), fromTakeoff);
  assert.ok(
    v.logged.log.includes(
      "[SkyDemonConnect] taken off after a stand on blocks with the engines running, a new flight: no route for it",
    ),
  );
  // Named by the stand, where it lifted off, not by where it is now.
  await settle();
  assert.equal(v.s.noRoute.get(), "EDBB (no route)");

  // A circuit, which starts where the aircraft lifted off: it counts,
  // its pilot log from its first leg.
  const circuit = Object.assign({}, ROUTE, {
    id: "c",
    points: [ROUTE.points[0], ROUTE.points[1], ROUTE.points[0]],
  });
  const u = hotStand({ route: circuit }, 7);
  await poll(u.s);
  await u.step(7, false, 40);
  for (const lon of [7.2, 7.5, 7.2]) {
    await u.step(lon, true);
  }
  await u.step(7, false, 40);
  await u.stand();
  await u.step(7, false, 10);
  await u.step(7.01, false, 40);
  await u.step(7.05, true);
  assert.equal(u.s.counts(u.s.route), true);
  assert.equal(u.s.noRoute.get(), "");
  assert.equal(u.s.live.get().routeId, "c");
  assert.equal(u.s.live.get().legIndex, 1);
});

/**
 * hotStand's t, flown from EDAA to EDBB serving ROUTE, on blocks there
 * for 200 s, the engine running, and moved off.
 */
async function standingAtEdbb(box) {
  const t = hotStand(box, 7);
  await poll(t.s);
  await t.step(7, false, 40);
  for (const lon of [7.2, 7.5, 7.8]) {
    await t.step(lon, true);
  }
  await t.step(8, false, 40);
  await t.stand();
  await t.step(8, false, 10);
  await t.step(8.01, false, 40);
  return t;
}

/** Has t's aircraft lift off at lon, a tick, no poll. */
function liftOff(t, lon) {
  Object.assign(t.values, {
    "E:ZULU TIME": t.values["E:ZULU TIME"] + 1,
    "SIM ON GROUND": 0,
    "GROUND VELOCITY": 90,
    "PLANE ALT ABOVE GROUND": 1000,
    "PLANE LONGITUDE": lon,
  });
  t.s.tick();
}

test("Sender: a takeoff after a stand on blocks with the engine running waits for an answer that tells, also where the last told nothing yet or couldn't be read", async () => {
  const wait = () =>
    Promise.resolve({
      ok: false,
      status: 404,
      headers: { get: () => null },
      text: () =>
        Promise.resolve(
          JSON.stringify({ reason: "SkyDemon's routes are still being read" }),
        ),
    });
  for (const fetch of [wait, UNREADABLE]) {
    const box = { route: ROUTE };
    const t = await standingAtEdbb(box);
    // The answer before the takeoff tells nothing.
    box.fetch = fetch;
    await poll(t.s);
    liftOff(t, 8.05);
    assert.equal(t.s.liftPending, true);
    assert.ok(!t.logged.log.some((l) => l.includes("taken off after a stand")));
    // The route just flown comes: no route for the flight from EDBB.
    delete box.fetch;
    await t.step(8.2, true);
    assert.equal(t.s.liftPending, false);
    assert.equal(t.s.counts(t.s.route), false);
    assert.ok(
      t.logged.log.includes(
        "[SkyDemonConnect] taken off after a stand on blocks with the engine running, a new flight: no route for it",
      ),
    );
  }
});

test("Sender: decided late, a takeoff after a stand on blocks with the engine running counts a route saved since, as one saved in flight, not one dated ahead of the PC's clock", async () => {
  const box = { route: ROUTE };
  const t = await standingAtEdbb(box);
  box.offline = true;
  for (let i = 0; i < 3; i++) {
    await poll(t.s);
  }
  await t.step(8.05, true);
  await t.step(8.2, true);
  assert.equal(t.s.liftPending, true);
  // Saved ten minutes after the takeoff, from where the aircraft is,
  // 12 NM from where it lifted off.
  t.clock.now += 600000;
  box.route = Object.assign({}, ROUTE, {
    id: "d",
    savedAt: t.clock.now,
    points: [
      { lat: 50, lon: 8.3, type: "ReportingPoint" },
      { lat: 50, lon: 9, aerodrome: true, type: "Aerodrome" },
    ],
  });
  box.offline = false;
  await t.step(8.3, true);
  assert.equal(t.s.liftPending, false);
  assert.equal(t.s.counts(t.s.route), true);
  assert.ok(
    t.logged.log.some((l) => l.endsWith("a new flight: Aa - Bb counts for it")),
  );
  await settle();
  assert.equal(t.s.noRoute.get(), "");

  // Dated ahead of the PC's clock, as may be the route just flown: not
  // saved since, no route for the flight.
  const ahead = { route: ROUTE };
  const u = await standingAtEdbb(ahead);
  ahead.offline = true;
  for (let i = 0; i < 3; i++) {
    await poll(u.s);
  }
  await u.step(8.05, true);
  await u.step(8.2, true);
  ahead.route = Object.assign({}, box.route, {
    savedAt: u.clock.now + 3600000,
  });
  ahead.offline = false;
  await u.step(8.3, true);
  assert.equal(u.s.liftPending, false);
  assert.equal(u.s.counts(u.s.route), false);
  assert.ok(
    u.logged.log.some((l) => l.endsWith("a new flight: no route for it")),
  );
});

test("Sender: decided late, a new route saved in the stand before a takeoff from a stand on blocks with the engine running, that starts elsewhere, is no route for the flight, not offered, until saved again", async () => {
  const wait = () =>
    Promise.resolve({
      ok: false,
      status: 404,
      headers: { get: () => null },
      text: () =>
        Promise.resolve(
          JSON.stringify({ reason: "SkyDemon's routes are still being read" }),
        ),
    });
  // SkyDemonConnect telling nothing yet, or not answering, after which a
  // route plugin may still load the route.
  for (const offline of [false, true]) {
    const box = { route: ROUTE };
    const t = await standingAtEdbb(box);
    if (offline) {
      box.offline = true;
    } else {
      box.fetch = wait;
    }
    for (let i = 0; i < 3; i++) {
      await poll(t.s);
    }
    // Saved in the stand, after the flight's start and before the
    // takeoff, at EDCC, 37 NM from where the aircraft lifts off.
    const zz = Object.assign({}, ROUTE, {
      id: "zz",
      savedAt: t.clock.now + 60000,
      points: [
        { lat: 50, lon: 9, aerodrome: true, type: "Aerodrome" },
        { lat: 50, lon: 10, aerodrome: true, type: "Aerodrome" },
      ],
    });
    t.clock.now += 120000;
    await t.step(8.05, true);
    await t.step(8.2, true);
    assert.equal(t.s.liftPending, true);
    const notes = t.notes.length;
    box.route = zz;
    box.offline = false;
    delete box.fetch;
    await t.step(8.3, true);
    assert.equal(t.s.liftPending, false);
    const none =
      "No route for this flight: your newest, Aa - Bb, starts 37 NM from where you took off";
    for (let i = 0; i < 2; i++) {
      await settle();
      assert.equal(t.s.status.get(), none, String(offline));
      assert.equal(t.s.elsewhere, "zz", String(offline));
      assert.deepEqual(t.notes.slice(notes), [], String(offline));
      assert.equal(t.s.waiting, null, String(offline));
      await t.step(8.4, true);
    }
    // Saved again: it counts, offered as one saved during the flight,
    // sent with Send.
    t.clock.now += 60000;
    box.route = Object.assign({}, zz, { savedAt: t.clock.now });
    await t.step(8.5, true);
    await settle();
    assert.equal(t.s.counts(t.s.route), true, String(offline));
    assert.equal(t.s.canSend.get(), true, String(offline));
    assert.equal(
      t.s.status.get(),
      "Not sent: a new route, saved during the flight. Tap Send to avionics to replace the flight plan",
      String(offline),
    );
    assert.equal(t.live.length, 1, String(offline));
  }
});

// Saved in the flight, at EDCC: 37 NM from EDBB.
const EDCC_ROUTE = Object.assign({}, ROUTE, {
  id: "zz",
  points: [
    { lat: 50, lon: 9, aerodrome: true, type: "Aerodrome" },
    { lat: 50, lon: 10, aerodrome: true, type: "Aerodrome" },
  ],
});

// What the page says of a route saved during the flight, offered.
const OFFERED =
  "Not sent: a new route, saved during the flight. Tap Send to avionics to replace the flight plan";

test("Sender: a route offered in the stand before a takeoff from a stand on blocks with the engine running, no route for the flight from there, is offered no longer, until saved again", async () => {
  const box = { route: ROUTE };
  const t = hotStand(box, 7);
  await poll(t.s);
  await t.step(7, false, 40);
  for (const lon of [7.2, 7.5, 7.8]) {
    await t.step(lon, true);
  }
  await t.step(8, false, 40);
  await t.stand();
  // Saved in the stand: offered, with its notification.
  t.clock.now += 60000;
  box.route = Object.assign({}, EDCC_ROUTE, { savedAt: t.clock.now });
  await poll(t.s);
  await settle();
  assert.equal(t.s.status.get(), OFFERED);
  assert.equal(t.live.length, 1);
  // Taken off, decided at once: no route for the flight, nor offered.
  await t.step(8, false, 10);
  await t.step(8.01, false, 40);
  await t.step(8.05, true);
  assert.equal(t.s.liftPending, false);
  const notes = t.notes.length;
  for (let i = 0; i < 2; i++) {
    await t.step(8.2 + i / 10, true);
    await settle();
    assert.equal(
      t.s.status.get(),
      "No route for this flight: your newest, Aa - Bb, starts 37 NM from where you took off",
    );
    assert.deepEqual(t.live, []);
    assert.deepEqual(t.notes.slice(notes), []);
    assert.equal(t.s.waiting, null);
  }
  // Saved again in the air: offered, as any saved during the flight.
  t.clock.now += 60000;
  box.route = Object.assign({}, EDCC_ROUTE, { savedAt: t.clock.now });
  await t.step(8.5, true);
  await settle();
  assert.equal(t.s.counts(t.s.route), true);
  assert.equal(t.s.status.get(), OFFERED);
  assert.equal(t.live.length, 1);
});

test("Sender: a route sent in flight before a takeoff from a stand on blocks with the engine running, no route for the flight from there, saved again in the air counts again, not offered as new", async () => {
  const box = { route: ROUTE };
  const t = hotStand(box, 7);
  await poll(t.s);
  await t.step(7, false, 40);
  for (const lon of [7.2, 7.5, 7.8]) {
    await t.step(lon, true);
  }
  // Saved in the air and sent there with a tap.
  t.clock.now += 60000;
  box.route = Object.assign({}, EDCC_ROUTE, { savedAt: t.clock.now });
  await poll(t.s);
  await settle();
  t.s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 2);
  await t.step(8, false, 40);
  await t.stand();
  await t.step(8, false, 10);
  await t.step(8.01, false, 40);
  await t.step(8.05, true);
  assert.equal(t.s.counts(t.s.route), false);
  // Saved again in the air, unchanged: it counts, as it was sent.
  const notes = t.notes.length;
  t.clock.now += 60000;
  box.route = Object.assign({}, EDCC_ROUTE, { savedAt: t.clock.now });
  for (const lon of [8.5, 8.6]) {
    await t.step(lon, true);
    await settle();
  }
  assert.equal(t.s.counts(t.s.route), true);
  assert.match(t.s.status.get(), /^Handed to the avionics at /);
  assert.deepEqual(t.notes.slice(notes), []);
  assert.deepEqual(t.live, []);
});

test("Sender: a route sent with a tap at the stand counts after a takeoff from there with the engine running all along, wherever it starts", async () => {
  const box = { route: ROUTE };
  const t = hotStand(box, 7);
  await poll(t.s);
  await t.step(7, false, 40);
  for (const lon of [7.2, 7.5, 7.8]) {
    await t.step(lon, true);
  }
  await t.step(8, false, 40);
  await t.stand();
  t.clock.now += 60000;
  box.route = Object.assign({}, EDCC_ROUTE, { savedAt: t.clock.now });
  await poll(t.s);
  await settle();
  t.s.sendNewest();
  await settle();
  await t.step(8, false, 10);
  await t.step(8.01, false, 40);
  await t.step(8.05, true);
  assert.ok(
    t.logged.log.some((l) => l.endsWith("a new flight: Aa - Bb counts for it")),
    t.logged.log.join("\n"),
  );
  assert.equal(t.s.counts(t.s.route), true);
  assert.match(t.s.status.get(), /^Handed to the avionics at /);
});

test("Sender: cockpit set-up in a turnaround: a route offered in flight that doesn't start at the stand is offered no longer", async () => {
  const box = {
    route: ROUTE,
    timers: [15000],
    facilities: AIRPORTS.concat([simFac("A", "EDCC", 50, 9)]),
  };
  const t = routeSender(box);
  t.clock.now = ROUTE.savedAt + 60000;
  const step = async (at, air, gs) => {
    t.values["E:ZULU TIME"] += 1;
    Object.assign(
      t.values,
      air
        ? {
            "SIM ON GROUND": 0,
            "GROUND VELOCITY": 90,
            "PLANE ALT ABOVE GROUND": 1000,
          }
        : {
            "SIM ON GROUND": 1,
            "GROUND VELOCITY": gs,
            "PLANE ALT ABOVE GROUND": 0,
          },
      { "PLANE LONGITUDE": at },
    );
    t.s.tick();
    await poll(t.s);
  };
  await poll(t.s);
  await step(7, false, 0);
  await step(7, false, 40);
  await step(7.2, true);
  t.clock.now += 60000;
  box.route = Object.assign({}, EDCC_ROUTE, { savedAt: t.clock.now });
  await step(7.5, true);
  await step(7.8, true);
  await settle();
  assert.equal(t.s.status.get(), OFFERED);
  assert.equal(t.live.length, 1);
  // Landed at EDBB and turned around there.
  await step(8, false, 40);
  for (let i = 0; i < 10; i++) {
    await step(8, false, 0);
  }
  t.values["ENG COMBUSTION:1"] = 0;
  for (let i = 0; i < 5; i++) {
    await step(8, false, 0);
  }
  await settle();
  assert.equal(t.s.counts(t.s.route), false);
  assert.equal(
    t.s.status.get(),
    "No route for this flight: your newest, Aa - Bb, starts 39 NM away",
  );
  assert.deepEqual(t.live, []);
  // Not offered: it only waits for its start, sent by itself there
  // before the aircraft has flown, as after a move.
  assert.equal(t.s.waiting.notify, undefined);
  assert.equal(t.s.waiting.start, true);
});

// From EDBB to EDCC, saved before the flight, which starts at EDAA
// without a route.
const BB_ROUTE = Object.assign({}, ROUTE, {
  id: "bb",
  points: [
    { lat: 50, lon: 8, aerodrome: true, type: "Aerodrome" },
    { lat: 50, lon: 9, aerodrome: true, type: "Aerodrome" },
  ],
});

// What the page says of a route that counts from where the aircraft
// took off after a stand on blocks, offered.
const COUNTS_HERE =
  "Not sent yet: EDBB-EDCC starts near where the aircraft took off. Tap Send to avionics to load it";

/**
 * hotStand's t, box serving its route, saved before the flight, which
 * flew from EDAA to EDBB without a route, on blocks there for 200 s, the
 * engine running, SkyDemonConnect answering all along.
 */
async function waitedAtEdbb(box) {
  const t = hotStand(box, 7);
  t.clock.now = box.route.savedAt + 3600000;
  await poll(t.s);
  await t.step(7, false, 0);
  await t.step(7, false, 0);
  assert.equal(t.s.counts(box.route), false);
  await t.step(7, false, 40);
  for (const lon of [7.2, 7.5, 7.8]) {
    await t.step(lon, true);
  }
  await t.step(8, false, 40);
  await t.stand();
  return t;
}

/** Has t's aircraft move off its stand at EDBB and take off. */
async function offFromEdbb(t) {
  await t.step(8, false, 10);
  await t.step(8.01, false, 40);
  await t.step(8.05, true);
  await settle();
}

test("Sender: a route that waited for its start since the flight's, after a takeoff from a stand on blocks with the engine running there, counts and is offered, once, notified again once SkyDemonConnect is back after a while down", async () => {
  const box = { route: BB_ROUTE };
  const t = await waitedAtEdbb(box);
  assert.deepEqual(t.live, []);
  await offFromEdbb(t);
  assert.equal(t.s.counts(BB_ROUTE), true);
  assert.deepEqual(box.sent, []);
  assert.equal(t.s.status.get(), COUNTS_HERE);
  assert.deepEqual(
    t.live.map((n) => n.description),
    [
      "New SkyDemon route EDBB-EDCC: open SkyDemonConnect and tap Send to avionics to load it",
    ],
  );
  const notes = t.notes.length;
  for (const lon of [8.2, 8.4]) {
    await t.step(lon, true);
    await settle();
  }
  assert.equal(t.s.status.get(), COUNTS_HERE);
  assert.equal(t.live.length, 1);
  assert.deepEqual(t.notes.slice(notes), []);
  // Still offered once SkyDemonConnect is back after a while down,
  // which took the notification with the button: notified again, once.
  box.offline = true;
  for (let i = 0; i < 6; i++) {
    await t.step(8.5 + i / 100, true);
  }
  await settle();
  assert.deepEqual(t.live, []);
  box.offline = false;
  await t.step(8.6, true);
  await settle();
  t.clock.now += 45000;
  await t.step(8.65, true);
  await settle();
  assert.equal(t.live.length, 1);
  assert.equal(t.notes.length, notes + 1);
  assert.equal(t.s.status.get(), COUNTS_HERE);
});

test("Sender: landed at the start of a route saved before the flight, which waited for it, the page says it has flown since, also where a route plugin loads the routes; away from its start, how far, and how to use it", async () => {
  for (const g1000 of [false, true]) {
    const t = await waitedAtEdbb({ route: BB_ROUTE, g1000 });
    assert.equal(t.s.counts(BB_ROUTE), false, String(g1000));
    assert.equal(
      t.s.status.get(),
      g1000
        ? "No route for this flight: your newest, EDBB-EDCC, starts near here, but this flight began elsewhere. To use it, tap Load in the G1000"
        : "Not sent: you have already flown. Tap Send to avionics to load it",
    );
  }
  // What the page says to do there has it count, where a route plugin
  // loads the routes: a turnaround there, or a save in SkyDemon.
  const off = await waitedAtEdbb({ route: BB_ROUTE, g1000: true });
  off.values["ENG COMBUSTION:1"] = 0;
  for (let i = 0; i < 3; i++) {
    off.values["E:ZULU TIME"] += 1;
    off.s.tick();
    await poll(off.s);
  }
  assert.equal(off.s.counts(BB_ROUTE), true);
  const box = { route: BB_ROUTE, g1000: true };
  const saved = await waitedAtEdbb(box);
  box.route = Object.assign({}, BB_ROUTE, {
    savedAt: saved.clock.now - 1000,
  });
  await poll(saved.s);
  assert.equal(saved.s.counts(box.route), true);
  // The route plugin's to load, away from its start: how far away it
  // starts; after a takeoff from a stand on blocks, how far from where
  // the aircraft took off, also landed at its start.
  const cc = Object.assign({}, EDCC_ROUTE, { id: "cc" });
  const t = await waitedAtEdbb({ route: cc, g1000: true });
  assert.equal(
    t.s.status.get(),
    "No route for this flight: your newest, Aa - Bb, starts 39 NM away. To use it, tap Load in the G1000",
  );
  await offFromEdbb(t);
  const fromTakeoff =
    "No route for this flight: your newest, Aa - Bb, starts 37 NM from where you took off. To use it, tap Load in the G1000";
  assert.equal(t.s.status.get(), fromTakeoff);
  for (const lon of [8.5, 8.8]) {
    await t.step(lon, true);
  }
  await t.step(9, false, 40);
  await t.step(9, false, 10);
  assert.equal(t.s.status.get(), fromTakeoff);
});

test("Sender: a route that counts from where the aircraft took off after a stand on blocks is offered anew at the next such takeoff, its notification replaced; not one sent or being sent, nor where a route plugin loads the routes", async () => {
  // Offered at the takeoff, back to EDBB for another stand, and off
  // again: offered once more, one notification.
  const box = { route: BB_ROUTE };
  const t = await waitedAtEdbb(box);
  await offFromEdbb(t);
  assert.equal(t.live.length, 1);
  for (const lon of [8.3, 8.1]) {
    await t.step(lon, true);
  }
  await t.step(8, false, 40);
  await t.stand();
  const notes = t.notes.length;
  await offFromEdbb(t);
  assert.equal(t.s.status.get(), COUNTS_HERE);
  assert.deepEqual(t.notes.slice(notes), [
    "New SkyDemon route EDBB-EDCC: open SkyDemonConnect and tap Send to avionics to load it",
  ]);
  assert.equal(t.live.length, 1);

  // Sent at the stand with a tap, or still being sent at the takeoff:
  // not offered.
  for (const hangs of [false, true]) {
    const sent = { route: BB_ROUTE };
    const u = await waitedAtEdbb(sent);
    sent.sendHangs = hangs;
    u.s.sendNewest();
    await settle();
    const said = u.s.status.get();
    const before = u.notes.length;
    await offFromEdbb(u);
    for (const lon of [8.2, 8.4]) {
      await u.step(lon, true);
    }
    assert.equal(u.s.counts(BB_ROUTE), true, String(hangs));
    assert.equal(u.s.status.get(), said, String(hangs));
    assert.deepEqual(u.notes.slice(before), [], String(hangs));
    assert.deepEqual(u.live, [], String(hangs));
    assert.equal(sent.sent.length, hangs ? 0 : 1, String(hangs));
  }

  // The route plugin's to load: nothing offered.
  const plugin = { route: BB_ROUTE, g1000: true };
  const w = await waitedAtEdbb(plugin);
  await offFromEdbb(w);
  assert.equal(w.s.counts(BB_ROUTE), true);
  assert.equal(
    w.s.status.get(),
    "The G1000 loads SkyDemon's routes in this aircraft",
  );
  assert.deepEqual(w.notes, []);
});

test("Sender: decided late, a route saved before the flight that starts elsewhere, saved again unchanged after a takeoff from a stand on blocks, is offered as one saved during the flight", async () => {
  const cc = Object.assign({}, EDCC_ROUTE, { id: "cc" });
  const box = { route: cc };
  const t = await waitedAtEdbb(box);
  await t.step(8, false, 10);
  box.offline = true;
  for (let i = 0; i < 3; i++) {
    await poll(t.s);
  }
  await t.step(8.01, false, 40);
  await t.step(8.05, true);
  await t.step(8.2, true);
  assert.equal(t.s.liftPending, true);
  t.clock.now += 60000;
  box.route = Object.assign({}, cc, { savedAt: t.clock.now });
  box.offline = false;
  await t.step(8.3, true);
  await settle();
  assert.equal(t.s.liftPending, false);
  assert.equal(t.s.counts(t.s.route), true);
  assert.equal(t.s.status.get(), OFFERED);
  assert.equal(t.live.length, 1);
});

test("Sender: after a takeoff from a stand on blocks with the engine running, a route saved before the flight that doesn't count from there still waits as such: landed at its start, the page says it has flown since", async () => {
  const cc = Object.assign({}, EDCC_ROUTE, { id: "cc" });
  const box = { route: cc };
  const t = await waitedAtEdbb(box);
  await offFromEdbb(t);
  assert.equal(t.s.counts(cc), false);
  assert.equal(
    t.s.status.get(),
    "No route for this flight: your newest, Aa - Bb, starts 37 NM from where you took off",
  );
  // Landed at EDCC, its start.
  for (const lon of [8.5, 8.8]) {
    await t.step(lon, true);
  }
  await t.step(9, false, 40);
  await t.step(9, false, 10);
  assert.equal(
    t.s.status.get(),
    "Not sent: you have already flown. Tap Send to avionics to load it",
  );
  assert.deepEqual(box.sent, []);
  assert.deepEqual(t.live, []);
});

test("Sender: decided late, near where the aircraft took off after a stand on blocks, a route that doesn't count, saved again in the air, is followed from the leg the aircraft is on, not held at its first", async () => {
  // EDBB to EDAA without a route, on blocks there with the engine
  // running, and off while SkyDemonConnect doesn't answer: no route
  // shown at the takeoff.
  const box = { route: null };
  const t = hotStand(box, 8);
  await poll(t.s);
  await t.step(8, false, 40);
  for (const lon of [7.8, 7.5, 7.2]) {
    await t.step(lon, true);
  }
  await t.step(7, false, 40);
  await t.stand();
  await t.step(7, false, 10);
  box.offline = true;
  for (let i = 0; i < 3; i++) {
    await poll(t.s);
  }
  await t.step(7.01, false, 40);
  await t.step(7.05, true);
  assert.equal(t.s.liftPending, true);
  // Saved before the takeoff, starting 58 NM from there: no route for
  // the flight, decided still near where the aircraft lifted off.
  const far = Object.assign({}, ROUTE, {
    id: "far",
    savedAt: t.clock.now - 1000,
    points: [
      { lat: 50, lon: 5.5, aerodrome: true, type: "Aerodrome" },
      { lat: 50, lon: 6, type: "ReportingPoint" },
      { lat: 50, lon: 6.5, type: "ReportingPoint" },
      { lat: 50, lon: 7.5, type: "ReportingPoint" },
      { lat: 50, lon: 8, aerodrome: true, type: "Aerodrome" },
    ],
  });
  box.route = far;
  box.offline = false;
  await t.step(7.06, true);
  assert.equal(t.s.liftPending, false);
  assert.equal(t.s.counts(t.s.route), false);
  // Saved again in the air: it counts, followed from its third leg.
  t.clock.now += 60000;
  box.route = Object.assign({}, far, { savedAt: t.clock.now });
  await t.step(7.1, true);
  assert.equal(t.s.counts(t.s.route), true);
  await settle();
  await t.step(7.12, true);
  assert.equal(t.s.live.get().routeId, "far");
  assert.equal(t.s.live.get().legIndex, 3);
});

test("Sender: decided late, without the aircraft's position, a takeoff after a stand on blocks with the engine running is decided by where the aircraft lifted off", async () => {
  const box = { route: ROUTE };
  const t = await standingAtEdbb(box);
  box.offline = true;
  for (let i = 0; i < 3; i++) {
    await poll(t.s);
  }
  await t.step(8.05, true);
  await t.step(8.2, true);
  assert.equal(t.s.liftPending, true);
  // Back as the sim has no position, e.g. 0°/0° for a moment.
  box.offline = false;
  t.values["PLANE LATITUDE"] = 0;
  await t.step(0, true);
  assert.equal(t.s.liftPending, false);
  assert.equal(t.s.counts(t.s.route), false);
  assert.equal(
    t.s.status.get(),
    "No route for this flight: your newest, EDAA-EDBB, starts 41 NM from where you took off",
  );
});

test("Sender: a route that comes in the air after a takeoff from a stand on blocks without one is followed from the leg the aircraft is on", async () => {
  // EDBB to EDAA without a route, on blocks there with the engine
  // running, and off.
  const box = { route: null };
  const t = hotStand(box, 8);
  await poll(t.s);
  await t.step(8, false, 40);
  for (const lon of [7.8, 7.5, 7.2]) {
    await t.step(lon, true);
  }
  await t.step(7, false, 40);
  await t.stand();
  await t.step(7, false, 10);
  await t.step(7.01, false, 40);
  for (const lon of [7.05, 7.15, 7.25]) {
    await t.step(lon, true);
  }
  assert.equal(t.s.tracker.heldRestarts, 1);
  // Saved in flight, its second leg the one the aircraft is on.
  box.route = Object.assign({}, ROUTE, {
    id: "n",
    savedAt: t.clock.now,
    points: [
      { lat: 50, lon: 6.5, aerodrome: true, type: "Aerodrome" },
      { lat: 50, lon: 7, type: "ReportingPoint" },
      { lat: 50, lon: 7.5, type: "ReportingPoint" },
      { lat: 50, lon: 8, aerodrome: true, type: "Aerodrome" },
    ],
  });
  await t.step(7.3, true);
  await settle();
  for (const lon of [7.32, 7.34]) {
    await t.step(lon, true);
  }
  assert.equal(t.s.counts(t.s.route), true);
  assert.equal(t.s.live.get().routeId, "n");
  assert.equal(t.s.live.get().legIndex, 2);
  for (const lon of [7.4, 7.45, 7.5, 7.55, 7.6]) {
    await t.step(lon, true);
  }
  assert.equal(t.s.live.get().legIndex, 3);
});

test("Sender: decided late, still near where the aircraft took off after a stand on blocks, a route saved since is followed from the leg the aircraft is on", async () => {
  // EDBB to EDAA without a route, on blocks there with the engine
  // running, and off while SkyDemonConnect doesn't answer.
  const box = { route: null };
  const t = hotStand(box, 8);
  await poll(t.s);
  await t.step(8, false, 40);
  for (const lon of [7.8, 7.5, 7.2]) {
    await t.step(lon, true);
  }
  await t.step(7, false, 40);
  await t.stand();
  await t.step(7, false, 10);
  box.offline = true;
  for (let i = 0; i < 3; i++) {
    await poll(t.s);
  }
  await t.step(7.01, false, 40);
  await t.step(7.05, true);
  assert.equal(t.s.liftPending, true);
  // Saved a minute after the takeoff, its third leg the one the
  // aircraft is on, 2 NM from where it lifted off.
  t.clock.now += 60000;
  box.route = Object.assign({}, ROUTE, {
    id: "s",
    savedAt: t.clock.now,
    points: [
      { lat: 50, lon: 5, aerodrome: true, type: "Aerodrome" },
      { lat: 50, lon: 6, type: "ReportingPoint" },
      { lat: 50, lon: 7, aerodrome: true, type: "Aerodrome" },
      { lat: 50, lon: 8, aerodrome: true, type: "Aerodrome" },
    ],
  });
  box.offline = false;
  await t.step(7.1, true);
  assert.equal(t.s.liftPending, false);
  assert.equal(t.s.counts(t.s.route), true);
  await settle();
  for (const lon of [7.12, 7.14]) {
    await t.step(lon, true);
  }
  assert.equal(t.s.live.get().routeId, "s");
  assert.equal(t.s.live.get().legIndex, 3);
});

test("Sender: decided late, past its first point, a route that starts where the aircraft took off after a stand on blocks is followed from the leg the aircraft is on", async () => {
  // EDBB to EDAA without a route: the newest, saved before the flight,
  // starts at EDAA. On blocks there with the engine running, and off
  // while SkyDemonConnect doesn't answer.
  const box = {
    route: Object.assign({}, ROUTE, {
      id: "bc",
      savedAt: 1,
      points: [
        { lat: 50, lon: 7, aerodrome: true, type: "Aerodrome" },
        { lat: 50, lon: 7.2, type: "ReportingPoint" },
        { lat: 50, lon: 7.6, type: "ReportingPoint" },
        { lat: 50, lon: 8, aerodrome: true, type: "Aerodrome" },
      ],
    }),
  };
  const t = hotStand(box, 8);
  await poll(t.s);
  assert.equal(t.s.counts(t.s.route), false);
  await t.step(8, false, 40);
  for (const lon of [7.8, 7.5, 7.2]) {
    await t.step(lon, true);
  }
  await t.step(7, false, 40);
  await t.stand();
  await t.step(7, false, 10);
  box.offline = true;
  for (let i = 0; i < 3; i++) {
    await poll(t.s);
  }
  await t.step(7.01, false, 40);
  for (const lon of [7.05, 7.15, 7.25, 7.3]) {
    await t.step(lon, true);
  }
  assert.equal(t.s.liftPending, true);
  // Back past the route's first point, 10 NM from where the aircraft
  // lifted off: it counts, as it starts there, followed from its second
  // leg, not held on its first.
  box.offline = false;
  await t.step(7.32, true);
  assert.equal(t.s.liftPending, false);
  assert.equal(t.s.counts(t.s.route), true);
  await settle();
  for (const lon of [7.34, 7.36]) {
    await t.step(lon, true);
  }
  assert.equal(t.s.live.get().routeId, "bc");
  assert.equal(t.s.live.get().legIndex, 2);
  for (const lon of [7.45, 7.55, 7.65, 7.7]) {
    await t.step(lon, true);
  }
  assert.equal(t.s.live.get().legIndex, 3);
});

test("Sender: decided late after a touch and go, a takeoff after a stand on blocks with the engine running is decided by the takeoff from the stand, not by the touch and go's", async () => {
  const box = { route: ROUTE };
  const t = await standingAtEdbb(box);
  box.offline = true;
  for (let i = 0; i < 3; i++) {
    await poll(t.s);
  }
  await t.step(8.05, true);
  for (const lon of [7.8, 7.5, 7.2]) {
    await t.step(lon, true);
  }
  // A touch and go at EDAA, where ROUTE starts.
  await t.step(7, false, 50);
  await t.step(7.01, true);
  await t.step(7.2, true);
  assert.equal(t.s.liftPending, true);
  assert.equal(t.s.tracker.blocks.takeoffs.length, 3);
  box.offline = false;
  await t.step(7.3, true);
  assert.equal(t.s.liftPending, false);
  assert.equal(t.s.counts(t.s.route), false);
  assert.ok(
    t.logged.log.includes(
      "[SkyDemonConnect] taken off after a stand on blocks with the engine running, a new flight: no route for it",
    ),
  );
  assert.equal(
    t.s.status.get(),
    "No route for this flight: your newest, EDAA-EDBB, starts 41 NM from where you took off",
  );
});

test("Sender: decided late after a touch and go near where the aircraft is, a route that starts where it took off after a stand on blocks is followed from the leg the aircraft is on", async () => {
  // EDBB to EDCC by two reporting points, saved before the flight.
  const box = {
    route: Object.assign({}, ROUTE, {
      id: "bt",
      points: [
        { lat: 50, lon: 8, aerodrome: true, type: "Aerodrome" },
        { lat: 50, lon: 8.2, type: "ReportingPoint" },
        { lat: 50, lon: 8.6, type: "ReportingPoint" },
        { lat: 50, lon: 9, aerodrome: true, type: "Aerodrome" },
      ],
    }),
  };
  const t = await waitedAtEdbb(box);
  await t.step(8, false, 10);
  box.offline = true;
  for (let i = 0; i < 3; i++) {
    await poll(t.s);
  }
  await t.step(8.01, false, 40);
  for (const lon of [8.05, 8.15, 8.25]) {
    await t.step(lon, true);
  }
  // A touch and go 12 NM from the stand, on the route's second leg.
  await t.step(8.3, false, 50);
  await t.step(8.31, true);
  assert.equal(t.s.liftPending, true);
  assert.equal(t.s.tracker.blocks.takeoffs.length, 3);
  // Decided near the touch and go's lift-off: far from the stand, so
  // not held at its first leg.
  box.offline = false;
  await t.step(8.33, true);
  assert.equal(t.s.liftPending, false);
  await settle();
  for (const lon of [8.35, 8.37]) {
    await t.step(lon, true);
  }
  assert.equal(t.s.live.get().routeId, "bt");
  assert.equal(t.s.live.get().legIndex, 2);
});

test("Sender: a takeoff after a stand on blocks with the engine running starts the arrival presets anew, as the next flight's", async () => {
  const box = { route: ROUTE };
  const t = await standingAtEdbb(box);
  t.s.setup.arrivals.add("EDBB");
  t.s.setup.arrivalFails.set("EDBB", 3);
  t.s.setup.arrivalFor = "x";
  await t.step(8.05, true);
  assert.equal(t.s.tracker.heldRestarts, 1);
  assert.equal(t.s.setup.arrivals.size, 0);
  assert.equal(t.s.setup.arrivalFails.size, 0);
  assert.equal(t.s.setup.arrivalFor, "");
});

test("Sender: cockpit set-up in a turnaround: after a takeoff from a stand on blocks with the engine running and a later turnaround, the flight flown begins at that turnaround's takeoff", async () => {
  const box = { route: ROUTE };
  const t = await standingAtEdbb(box);
  for (const lon of [8.05, 8.3, 8.6, 8.8]) {
    await t.step(lon, true);
  }
  assert.equal(t.s.tracker.blocks.flightTakeoff, 1);
  /** Lands at lon and turns around there, on blocks, the engine off. */
  const turnAround = async (lon) => {
    await t.step(lon, false, 40);
    await t.stand();
    t.values["ENG COMBUSTION:1"] = 0;
    for (let i = 0; i < 3; i++) {
      await t.step(lon, false, 0);
    }
    assert.equal(t.s.setupFlew(), false);
  };
  await turnAround(9);
  // A circuit from 9° E, flown, back there.
  const circuit = Object.assign({}, ROUTE, {
    id: "c9",
    points: [
      { lat: 50, lon: 9, aerodrome: true, type: "Aerodrome" },
      { lat: 50, lon: 9.2, type: "ReportingPoint" },
      { lat: 50, lon: 9, aerodrome: true, type: "Aerodrome" },
    ],
  });
  box.route = circuit;
  t.values["ENG COMBUSTION:1"] = 1;
  await t.step(9, false, 10);
  await t.step(9, false, 40);
  for (const lon of [9.01, 9.2, 9.4, 9.2]) {
    await t.step(lon, true);
  }
  await turnAround(9);
  assert.equal(t.s.tracker.blocks.takeoffs.length, 3);
  // Begun at 9° E, not at EDBB's takeoff from the stand before.
  const takeoffs = t.s.tracker.blocks.takeoffs;
  assert.deepEqual(plain(t.s.setup.legFrom), [plain(takeoffs[2])]);
  assert.equal(t.s.setup.flewFrom(circuit), true);
  assert.equal(
    t.s.setup.flewFrom(
      Object.assign({}, ROUTE, {
        points: [{ lat: 50, lon: 8, aerodrome: true }, circuit.points[0]],
      }),
    ),
    false,
  );
});

test("Sender: a route saved in the air after a takeoff from a stand on blocks, whose route was followed from its first leg, is followed from the leg the aircraft is on", async () => {
  // EDBB to EDAA without a route: the newest, saved before the flight,
  // starts at EDAA, where the aircraft takes off after a stand on blocks
  // with the engine running.
  const box = {
    route: Object.assign({}, ROUTE, {
      id: "bc",
      savedAt: 1,
      points: [
        { lat: 50, lon: 7, aerodrome: true, type: "Aerodrome" },
        { lat: 50, lon: 7.2, type: "ReportingPoint" },
        { lat: 50, lon: 7.6, type: "ReportingPoint" },
        { lat: 50, lon: 8, aerodrome: true, type: "Aerodrome" },
      ],
    }),
  };
  const t = hotStand(box, 8);
  await poll(t.s);
  await t.step(8, false, 40);
  for (const lon of [7.8, 7.5, 7.2]) {
    await t.step(lon, true);
  }
  await t.step(7, false, 40);
  await t.stand();
  await t.step(7, false, 10);
  await t.step(7.01, false, 40);
  await t.step(7.05, true);
  await settle();
  for (const lon of [7.08, 7.1]) {
    await t.step(lon, true);
  }
  assert.equal(t.s.counts(t.s.route), true);
  assert.equal(t.s.live.get().routeId, "bc");
  assert.equal(t.s.live.get().legIndex, 1);
  assert.equal(t.s.tracker.heldStart, false);
  // Saved in flight, its second leg the one the aircraft is on.
  t.clock.now += 60000;
  box.route = Object.assign({}, ROUTE, {
    id: "n",
    savedAt: t.clock.now,
    points: [
      { lat: 50, lon: 6.5, aerodrome: true, type: "Aerodrome" },
      { lat: 50, lon: 7, type: "ReportingPoint" },
      { lat: 50, lon: 7.5, type: "ReportingPoint" },
      { lat: 50, lon: 8, aerodrome: true, type: "Aerodrome" },
    ],
  });
  await t.step(7.3, true);
  await settle();
  for (const lon of [7.32, 7.34]) {
    await t.step(lon, true);
  }
  assert.equal(t.s.live.get().routeId, "n");
  assert.equal(t.s.live.get().legIndex, 2);
  assert.doesNotMatch(t.s.tracker.note, /took off/);
});

test("Sender: a flight without a route after a stand on blocks with the engine running is named by the stand, from its takeoff on", async () => {
  // Saved before the flight, starting at EDAA: none at EDBB.
  const box = { route: Object.assign({}, ROUTE, { savedAt: 1 }) };
  const t = hotStand(box, 8);
  await poll(t.s);
  await settle();
  assert.equal(t.s.noRoute.get(), "EDBB (no route)");
  await t.step(8, false, 40);
  for (const lon of [7.8, 7.5, 7.2]) {
    await t.step(lon, true);
  }
  await t.step(7, false, 40);
  await settle();
  assert.equal(t.s.noRoute.get(), "EDBB → EDAA (no route)");
  await t.stand();
  await t.step(7, false, 10);
  await t.step(7.01, false, 40);
  await t.step(7.05, true);
  // EDAA-EDBB starts there: it counts for the flight from the stand.
  assert.equal(t.s.counts(t.s.route), true);
  assert.equal(t.s.noRoute.get(), "");

  // Of no route at all, EDAA, then on to EDCC: by the stand, not by a
  // search, e.g. one that fails.
  const none = { route: null };
  const u = hotStand(none, 8);
  await poll(u.s);
  await u.step(8, false, 40);
  for (const lon of [7.8, 7.5, 7.2]) {
    await u.step(lon, true);
  }
  await u.step(7, false, 40);
  await settle();
  assert.equal(u.s.noRoute.get(), "EDBB → EDAA (no route)");
  await u.stand();
  await u.step(7, false, 10);
  await u.step(7.01, false, 40);
  none.down = true;
  await u.step(7.05, true);
  assert.equal(u.s.noRoute.get(), "EDAA (no route)");
  await settle();
  assert.equal(u.s.noRoute.get(), "EDAA (no route)");
  none.down = false;
  for (const lon of [7.5, 8.2, 8.6]) {
    await u.step(lon, true);
  }
  await settle();
  assert.equal(u.s.noRoute.get(), "EDAA (no route)");
  await u.step(9, false, 40);
  await poll(u.s);
  await settle();
  assert.equal(u.s.noRoute.get(), "EDAA → EDCC (no route)");
});

test("Sender: an engine started again after a stop on blocks is no takeoff after a stand with the engine running, which route counts decided in the turnaround", async () => {
  // EDAA-EDBB flown, then on blocks at EDBB, the engine stopped and
  // started again, and on to EDCC.
  const box = { route: ROUTE };
  const t = hotStand(box, 7);
  await poll(t.s);
  await t.step(7, false, 40);
  for (const lon of [7.2, 7.5, 7.8]) {
    await t.step(lon, true);
  }
  await t.step(8, false, 40);
  t.values["ENG COMBUSTION:1"] = 0;
  await t.stand();
  t.values["ENG COMBUSTION:1"] = 1;
  await t.step(8, false, 0);
  await t.step(8.01, false, 40);
  await t.step(8.05, true);
  await t.step(8.2, true);
  assert.equal(t.s.tracker.heldRestarts, 0);
  assert.ok(
    !t.logged.log.some((l) => l.includes("taken off after a stand")),
    t.logged.log.join("\n"),
  );
  assert.equal(t.s.counts(t.s.route), false);
});

test("Sender: a new flight decides nothing of a takeoff after a stand with the engine running counted before it", async () => {
  const t = hotStand({ route: ROUTE }, 7);
  await poll(t.s);
  t.s.tracker.heldRestarts++;
  t.s.leaveFlight();
  t.s.startFlight();
  t.s.tick();
  assert.equal(t.s.liftPending, false);
  assert.ok(!t.logged.log.some((l) => l.includes("taken off after a stand")));
});

// TURN_ROUTE, saved before the flight.
const TURN_BEFORE = Object.assign({}, TURN_ROUTE, { savedAt: 1 });

/**
 * autopilotSender's t of box, set up at LEVEL_ROUTE's start, flown to and
 * turned around at 50° N 7.85° E, 5.8 NM short of TURN_BEFORE's start,
 * as TURN_BEFORE came as the aircraft rolled out there: no route for the
 * next flight. t.look() ticks the pilot log, see efbLandedAtEnd.
 */
async function efbTurnedShort(box) {
  box.route = LEVEL_ROUTE;
  const t = await efbSetUp(box);
  t.look = () => {
    t.values["E:ZULU TIME"] += 1;
    t.s.tracker.tick(null);
  };
  t.look();
  await efbFlyAlong(t, [7.2, 7.5, 7.8]);
  Object.assign(t.values, {
    "SIM ON GROUND": 1,
    "GROUND VELOCITY": 40,
    "PLANE ALT ABOVE GROUND": 0,
    "PLANE LONGITUDE": 7.85,
  });
  t.look();
  box.route = TURN_BEFORE;
  await poll(t.s);
  await efbTurnAround(t);
  await poll(t.s);
  assert.equal(t.s.setupFlew(), false);
  assert.equal(t.s.elsewhere, TURN_BEFORE.id);
  assert.equal(
    t.s.status.get(),
    "No route for this flight: your newest, Bb - Cc, starts 5.8 NM away",
  );
  assert.equal(box.sent.length, 1);
  return t;
}

test("Sender: no route for the flight after a turnaround where it didn't count, the newest route counts once the aircraft got to its start before it has flown, sent by itself and set up there", async () => {
  const box = {};
  const t = await efbTurnedShort(box);
  const logged = t.logged.log.length;
  // Taxied 1.2 NM east, within 5 NM of its start: no move.
  t.values["PLANE LONGITUDE"] = 7.88;
  t.look();
  await poll(t.s);
  await poll(t.s);
  const log = t.logged.log.slice(logged);
  assert.ok(!log.some((l) => l.includes("moved on the ground")));
  assert.equal(t.s.elsewhere, null);
  assert.equal(box.sent.length, 2);
  assert.deepEqual(t.keys, [3500, 5500]);
  assert.match(t.s.setupStatus.get(), /^Cockpit set 01:0\dZ: ALT 5500/);
  assert.equal(t.s.status.get(), "Handed to the avionics at 01:00Z");
  assert.ok(
    log.includes(
      "[SkyDemonConnect] the newest route counts for this flight: saved again or at its start",
    ),
  );
  assert.ok(
    log.some((l) =>
      l.startsWith(
        "[SkyDemonConnect] Bb - Cc: sent by itself, at its start now, the aircraft at 50.0000, 7.8800 on the ground",
      ),
    ),
  );
  // Once: saved again unchanged, not sent again, nor set up.
  box.route = Object.assign({}, TURN_BEFORE, { savedAt: 2 });
  t.look();
  await poll(t.s);
  await poll(t.s);
  assert.equal(box.sent.length, 2);
  assert.deepEqual(t.keys, [3500, 5500]);
});

test("Sender: no route for the flight after a turnaround where it didn't count, a route sent with a tap in flight sets up once the aircraft got to its start before it has flown, not sent again", async () => {
  const box = { route: LEVEL_ROUTE };
  const t = await efbSetUp(box);
  t.look = () => {
    t.values["E:ZULU TIME"] += 1;
    t.s.tracker.tick(null);
  };
  t.look();
  await efbFlyAlong(t, [7.2, 7.5]);
  box.route = TURN_BEFORE;
  await poll(t.s);
  t.s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 2);
  await efbFlyAlong(t, [7.8]);
  Object.assign(t.values, {
    "SIM ON GROUND": 1,
    "GROUND VELOCITY": 40,
    "PLANE ALT ABOVE GROUND": 0,
    "PLANE LONGITUDE": 7.85,
  });
  t.look();
  await poll(t.s);
  await efbTurnAround(t);
  await poll(t.s);
  assert.equal(t.s.elsewhere, TURN_BEFORE.id);
  assert.deepEqual(t.keys, [3500]);
  t.values["PLANE LONGITUDE"] = 7.88;
  t.look();
  await poll(t.s);
  await poll(t.s);
  assert.equal(t.s.elsewhere, null);
  assert.equal(box.sent.length, 2);
  assert.deepEqual(t.keys, [3500, 5500]);
  assert.ok(
    t.logged.log.some((l) =>
      l.startsWith(
        "[SkyDemonConnect] Bb - Cc: set up after the turnaround, as sent before, ",
      ),
    ),
  );
});

test("Sender: no route for the flight after a move where it didn't count, the newest route counts once the aircraft got to its start before it has flown, sent by itself and set up there", async () => {
  // Saved before the flight, from EDBB: no route for it at EDAA, then
  // moved 5.8 NM short of EDBB, still none, as decided there.
  const box = { route: TURN_BEFORE };
  const t = autopilotSender(box);
  await poll(t.s);
  assert.equal(t.s.elsewhere, TURN_BEFORE.id);
  t.values["PLANE LONGITUDE"] = 7.85;
  await poll(t.s);
  assert.ok(t.logged.log.some((l) => l.includes("moved on the ground")));
  assert.equal(t.s.elsewhere, TURN_BEFORE.id);
  assert.deepEqual(box.sent, []);
  // Taxied 1.2 NM east, within 5 NM of its start: sent there.
  t.values["PLANE LONGITUDE"] = 7.88;
  await poll(t.s);
  await poll(t.s);
  assert.equal(t.s.elsewhere, null);
  assert.equal(box.sent.length, 1);
  assert.deepEqual(t.keys, [5500]);
});

test("Sender: no route for the flight after a turnaround where it didn't count, the newest route isn't sent by itself once flown again, as the aircraft lands at its start, but in the turnaround there", async () => {
  const box = {};
  const t = await efbTurnedShort(box);
  // Off again, landed at its start, taxiing in slowly: still none.
  await efbFlyAlong(t, [7.95]);
  Object.assign(t.values, {
    "SIM ON GROUND": 1,
    "GROUND VELOCITY": 20,
    "PLANE ALT ABOVE GROUND": 0,
    "PLANE LONGITUDE": 8,
  });
  t.look();
  await poll(t.s);
  t.values["GROUND VELOCITY"] = 10;
  t.look();
  await poll(t.s);
  assert.notEqual(t.s.setupFlew(), false);
  assert.equal(t.s.elsewhere, TURN_BEFORE.id);
  assert.equal(box.sent.length, 1);
  assert.equal(
    t.s.status.get(),
    "Not sent: you have already flown. Tap Send to avionics to load it",
  );
  // The turnaround there decides: it counts, sent and set up there.
  await efbTurnAround(t);
  await poll(t.s);
  assert.equal(t.s.elsewhere, null);
  assert.equal(box.sent.length, 2);
  assert.deepEqual(t.keys, [3500, 5500]);
  assert.ok(
    t.logged.log.some((l) =>
      l.startsWith(
        "[SkyDemonConnect] Bb - Cc: sent by itself, at its start in the turnaround, ",
      ),
    ),
  );
});

test("Sender: no route for the flight after a turnaround where it didn't count, a route from where the flight flown began counts at its start, but isn't sent nor set up by itself, only with a tap", async () => {
  // The route flown, sent at its start, and another from there, saved
  // before the flight, that came as the aircraft rolled out.
  const other = Object.assign({}, LEVEL_ROUTE, { id: "o", savedAt: 1 });
  for (const route of [LEVEL_ROUTE, other]) {
    // Flown from EDAA, LEVEL_ROUTE's start, landed 5.8 NM east of it.
    const box = { route: LEVEL_ROUTE };
    const t = await efbSetUp(box);
    t.look = () => {
      t.values["E:ZULU TIME"] += 1;
      t.s.tracker.tick(null);
    };
    t.look();
    await efbFlyAlong(t, [7.05, 7.1]);
    Object.assign(t.values, {
      "SIM ON GROUND": 1,
      "GROUND VELOCITY": 40,
      "PLANE ALT ABOVE GROUND": 0,
      "PLANE LONGITUDE": 7.15,
    });
    t.look();
    box.route = route;
    await poll(t.s);
    await efbTurnAround(t);
    await poll(t.s);
    assert.equal(t.s.elsewhere, route.id);
    // Taxied back within 5 NM of EDAA: it counts, nothing more.
    t.values["PLANE LONGITUDE"] = 7.12;
    t.look();
    await poll(t.s);
    await poll(t.s);
    assert.equal(t.s.elsewhere, null, route.id);
    assert.equal(box.sent.length, 1, route.id);
    assert.deepEqual(t.keys, [3500], route.id);
    assert.equal(t.s.canSend.get(), true, route.id);
    // Not as flown since, which it hasn't since the turnaround.
    assert.notEqual(
      t.s.status.get(),
      "Not sent: you have already flown. Tap Send to avionics to load it",
      route.id,
    );
  }
});

test("Sender: no route for the flight after a takeoff from a stand on blocks with the engine running where it didn't count, the newest route doesn't count by itself as the aircraft lands at its start, but in the turnaround there", async () => {
  // EDAA-EDBB flown, off again after a stand with the engine running at
  // EDBB: no route for that flight, as it starts at EDAA.
  const box = { route: ROUTE };
  const t = hotStand(box, 7);
  await poll(t.s);
  await t.step(7, false, 40);
  for (const lon of [7.2, 7.5, 7.8]) {
    await t.step(lon, true);
  }
  await t.step(8, false, 40);
  await t.stand();
  await t.step(8, false, 10);
  await t.step(8.01, false, 40);
  for (const lon of [8.05, 7.8, 7.5, 7.2]) {
    await t.step(lon, true);
  }
  assert.equal(t.s.elsewhere, ROUTE.id);
  const sent = box.sent.length;
  // Landed back at EDAA, taxiing in slowly: still none, until the
  // turnaround there.
  await t.step(7, false, 20);
  await t.step(7, false, 10);
  assert.equal(t.s.elsewhere, ROUTE.id);
  assert.equal(box.sent.length, sent);
  t.values["ENG COMBUSTION:1"] = 0;
  await t.stand();
  await poll(t.s);
  assert.equal(t.s.elsewhere, null);
});

/**
 * Has t's aircraft, of autopilotSender, flown along lons, land and roll
 * out at 50° N 7.85° E, 5.8 NM short of TURN_ROUTE's start, as box.route
 * becomes route there, if given, and turn around there. t.look() ticks
 * the pilot log, see efbLandedAtEnd.
 */
async function efbTurnShort(t, box, lons, route) {
  await efbFlyAlong(t, lons);
  Object.assign(t.values, {
    "SIM ON GROUND": 1,
    "GROUND VELOCITY": 40,
    "PLANE ALT ABOVE GROUND": 0,
    "PLANE LONGITUDE": 7.85,
  });
  t.look();
  if (route) {
    box.route = route;
  }
  await poll(t.s);
  await efbTurnAround(t);
  await poll(t.s);
  assert.equal(t.s.setupFlew(), false);
}

/** Has t's aircraft taxi to TURN_ROUTE's start, 1.2 NM east: no move. */
async function efbTaxiToStart(t) {
  t.values["PLANE LONGITUDE"] = 7.88;
  t.look();
  await poll(t.s);
  await poll(t.s);
  assert.ok(!t.logged.log.some((l) => l.includes("moved on the ground")));
}

/** autopilotSender's t of box, set up at LEVEL_ROUTE's start. */
async function efbLooking(box) {
  box.route = LEVEL_ROUTE;
  const t = await efbSetUp(box);
  t.look = () => {
    t.values["E:ZULU TIME"] += 1;
    t.s.tracker.tick(null);
  };
  t.look();
  return t;
}

test("Sender: a route offered in flight, no route for the flight after a turnaround where it didn't count, is sent by itself once the aircraft got to its start before it has flown, and set up there", async () => {
  const box = {};
  const t = await efbLooking(box);
  await efbFlyAlong(t, [7.2, 7.5]);
  box.route = TURN_ROUTE;
  await poll(t.s);
  assert.equal(t.s.status.get(), OFFERED);
  assert.equal(t.live.length, 1);
  await efbTurnShort(t, box, [7.8]);
  assert.equal(t.s.elsewhere, TURN_ROUTE.id);
  assert.deepEqual(t.live, []);
  assert.equal(box.sent.length, 1);
  await efbTaxiToStart(t);
  assert.equal(t.s.elsewhere, null);
  assert.equal(box.sent.length, 2);
  assert.deepEqual(t.keys, [3500, 5500]);
  assert.match(t.s.setupStatus.get(), /^Cockpit set 01:0\dZ: ALT 5500/);
  assert.ok(
    t.logged.log.some((l) =>
      l.startsWith(
        "[SkyDemonConnect] Bb - Cc: sent by itself, at its start now, the aircraft at 50.0000, 7.8800 on the ground",
      ),
    ),
  );
});

test("Sender: a route saved at the stand after a turnaround, away from its start, is sent by itself once the aircraft got to its start before it has flown since the turnaround", async () => {
  const box = {};
  const t = await efbLooking(box);
  await efbTurnShort(t, box, [7.2, 7.5, 7.8]);
  const route = Object.assign({}, TURN_ROUTE, { savedAt: 3000000 });
  box.route = route;
  await poll(t.s);
  assert.equal(t.s.status.get(), OFFERED);
  assert.equal(box.sent.length, 1);
  await efbTaxiToStart(t);
  assert.equal(box.sent.length, 2);
  assert.deepEqual(t.keys, [3500, 5500]);
  assert.ok(!t.logged.log.some((l) => l.includes("as flown since")));
  assert.ok(
    t.logged.log.some((l) =>
      l.startsWith(
        "[SkyDemonConnect] Bb - Cc: sent by itself, at its start now, ",
      ),
    ),
  );
});

test("Sender: a route without a save time, no route for the flight at its start nor after a turnaround where it didn't count, waits for its start as saved before the flight, not offered, and is sent by itself there", async () => {
  // The flight's first route, saved before the flight by being first.
  const route = Object.assign({}, TURN_ROUTE, { savedAt: 0 });
  const box = { route };
  const t = autopilotSender(box);
  await poll(t.s);
  assert.equal(t.s.elsewhere, route.id);
  t.look = () => {
    t.values["E:ZULU TIME"] += 1;
    t.s.tracker.tick(null);
  };
  t.look();
  await efbTurnShort(t, box, [7.2, 7.5, 7.8]);
  assert.equal(t.s.elsewhere, route.id);
  await poll(t.s);
  assert.deepEqual(t.live, []);
  assert.ok(!t.notes.some((n) => n.startsWith("New SkyDemon route")));
  assert.ok(!t.logged.log.some((l) => l.includes("Bb - Cc: offered")));
  assert.equal(
    t.s.status.get(),
    "No route for this flight: your newest, Bb - Cc, starts 5.8 NM away",
  );
  await efbTaxiToStart(t);
  assert.equal(t.s.elsewhere, null);
  assert.equal(box.sent.length, 1);
  assert.ok(
    t.logged.log.some((l) =>
      l.startsWith(
        "[SkyDemonConnect] Bb - Cc: sent by itself, at its start now, ",
      ),
    ),
  );
});

test("Sender: no route for the flight after a turnaround where it didn't count, a route a route plugin had is left to it at its start, which may load it anew, not sent by itself", async () => {
  // The G1000 loaded the routes as the route came, then gave up.
  const box = { g1000: true };
  const t = await (async () => {
    box.route = LEVEL_ROUTE;
    const a = autopilotSender(box);
    await poll(a.s);
    a.look = () => {
      a.values["E:ZULU TIME"] += 1;
      a.s.tracker.tick(null);
    };
    a.look();
    return a;
  })();
  await efbFlyAlong(t, [7.2, 7.5]);
  box.route = TURN_BEFORE;
  await poll(t.s);
  assert.equal(t.s.pluginHad, TURN_BEFORE.id);
  box.g1000 = false;
  await pollGone(t.s, t.clock);
  await efbTurnShort(t, box, [7.8]);
  assert.equal(t.s.elsewhere, TURN_BEFORE.id);
  await efbTaxiToStart(t);
  assert.equal(t.s.elsewhere, null);
  assert.deepEqual(box.sent, []);
  assert.equal(t.s.canSend.get(), true);
});

test("Sender: a route offered in flight that starts where the flight flown began isn't sent by itself as the aircraft lands there, also while SkyDemonConnect doesn't answer until after the turnaround", async () => {
  for (const offline of [false, true]) {
    // Flown from EDAA, a circuit back to it offered in flight.
    const box = { route: LEVEL_ROUTE };
    const t = autopilotSender(box);
    await poll(t.s);
    t.look = () => {
      t.values["E:ZULU TIME"] += 1;
      t.s.tracker.tick(null);
    };
    t.look();
    assert.deepEqual(t.keys, [3500]);
    await efbFlyAlong(t, [7.05, 7.1]);
    const circuit = Object.assign({}, LEVEL_ROUTE, {
      id: "c",
      savedAt: t.clock.now,
    });
    box.route = circuit;
    await poll(t.s);
    assert.equal(t.s.waiting.start, true);
    // SkyDemonConnect not answering from then on, landed back at EDAA
    // and turned around there.
    box.offline = offline;
    await efbFlyAlong(t, [7.05, 7.01]);
    Object.assign(t.values, {
      "SIM ON GROUND": 1,
      "GROUND VELOCITY": 40,
      "PLANE ALT ABOVE GROUND": 0,
      "PLANE LONGITUDE": 7,
    });
    t.look();
    await poll(t.s);
    t.values["GROUND VELOCITY"] = 10;
    t.look();
    await poll(t.s);
    await efbTurnAround(t);
    assert.equal(t.s.setupFlew(), false);
    assert.equal(t.s.setup.flewFrom(circuit), true);
    box.offline = false;
    // Its answers taken again once settled, see settleUntil.
    for (let i = 0; i < 6; i++) {
      await poll(t.s);
      t.clock.now += 20000;
    }
    assert.equal(box.sent.length, 1, String(offline));
    assert.deepEqual(t.keys, [3500], String(offline));
    assert.ok(
      t.logged.log.some((l) =>
        l.startsWith(
          "[SkyDemonConnect] EDAA-EDBB: not sent by itself at its start, as flown since, ",
        ),
      ),
      String(offline),
    );
  }
});

test("Sender: a flight SkyDemonConnect didn't answer in isn't taken for a move on the ground: the turnaround after it decides as any, and a circuit's route isn't set up", async () => {
  const box = {};
  const t = await efbLooking(box);
  box.offline = true;
  // To EDBB, a turnaround there, a circuit back to it and another.
  for (const lons of [
    [7.2, 7.5, 7.8],
    [8.1, 8.05],
  ]) {
    await efbFlyAlong(t, lons);
    Object.assign(t.values, {
      "SIM ON GROUND": 1,
      "GROUND VELOCITY": 10,
      "PLANE ALT ABOVE GROUND": 0,
      "PLANE LONGITUDE": 8,
    });
    t.look();
    await poll(t.s);
    await efbTurnAround(t);
    assert.equal(t.s.setupFlew(), false);
  }
  assert.equal(t.s.decidedPos, null);
  box.offline = false;
  box.route = TURN_ROUTE;
  for (let i = 0; i < 6; i++) {
    await poll(t.s);
    t.clock.now += 20000;
  }
  assert.ok(!t.logged.log.some((l) => l.includes("moved on the ground")));
  assert.equal(t.s.setup.flewFrom(TURN_ROUTE), true);
  assert.deepEqual(t.keys, [3500]);
});

test("Sender: a route sent before, whose turnaround looks its points up again, sets up though SkyDemonConnect stops answering meanwhile", async () => {
  const box = { route: LEVEL_ROUTE };
  const t = autopilotSender(box);
  await poll(t.s);
  box.route = TURN_ROUTE;
  const at = { lat: 50, lon: 8 };
  t.values["PLANE LONGITUDE"] = at.lon;
  await poll(t.s);
  const keys = t.keys.length;
  t.s.setup.reset();
  let found = () => {};
  const held = new Promise((r) => {
    found = r;
  });
  const lookup = t.s.facilitiesFor;
  t.s.facilitiesFor = (route) => held.then(() => lookup.call(t.s, route));
  t.s.armAtStart(TURN_ROUTE, t.s.flight, "in the turnaround", "sent before");
  t.s.facilitiesFor = lookup;
  box.offline = true;
  for (let i = 0; i < 4; i++) {
    await poll(t.s);
  }
  assert.equal(t.s.route, null);
  found();
  await settle();
  await settle();
  assert.deepEqual(t.keys.slice(keys), [5500]);
});
