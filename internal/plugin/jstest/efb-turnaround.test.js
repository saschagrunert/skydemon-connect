// Unit tests of the EFB app in a turnaround: after a landing, the next
// leg's route is sent and sets up the cockpit at its start as at the
// flight's. See load.js and efb-helpers.js.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { plain, settle } = require("./load.js");
const { poll } = require("./efb-helpers.js");
const {
  LEVEL_ROUTE,
  autopilotSender,
  TURN_ROUTE,
  efbLandedAtEnd,
  efbTurnAround,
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
    "Cockpit not set up: after the landing, until on blocks with the engine stopped\nFor Bb - Cc: sent by itself at its start",
  );
  assert.equal(
    s.loadNeeded(),
    "Not loaded by the cockpit set-up: after the landing, until on blocks with the engine stopped",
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
      "[SkyDemonConnect] cockpit set-up for Bb - Cc: after the landing at EDBB, on blocks with the engine stopped",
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
        "Bb - Cc: after the landing at EDBB, on blocks with the engine stopped",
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
  "[SkyDemonConnect] cockpit set-up for Bb - Cc: after the landing at EDBB, on blocks with the engine stopped";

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
  t.s.sendNewest();
  await settle();
  assert.deepEqual(t.keys, [3500, 2000]);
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
    "SkyDemon's fuel and payload changed: not loaded again, not at the route's start before a flight",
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

test("cockpit set-up: a tap's set-up anew after a landing gives up until the turnaround, what was set up staying", async () => {
  const box = { route: LEVEL_ROUTE };
  const { s, notes } = await efbSetUp(box);
  s.setup.anew(LEVEL_ROUTE, false, true);
  const why = "after the landing, until on blocks with the engine stopped";
  assert.equal(await s.setup.set(LEVEL_ROUTE, null, [], () => true, why), null);
  assert.equal(s.setup.waiting, null);
  assert.deepEqual(notes.slice(-1), ["Cockpit not set up anew: " + why]);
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
