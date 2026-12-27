// Unit tests of the EFB app as MSFS moves the aircraft on the ground
// within a flight, e.g. by its airport selection, while something else is
// under way. See load.js and efb-helpers.js, and efb-no-route.test.js for
// which route counts then.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { plain, settle } = require("./load.js");
const { poll, saying } = require("./efb-helpers.js");
const {
  NAV_ROUTE,
  LEVEL_ROUTE,
  cockpitSender,
  summedTanks,
  TURN_ROUTE,
  efbLandedAtEnd,
  efbTurnAround,
} = require("./efb-cockpit-helpers.js");

// NAV_ROUTE with gallons of fuel alone, at lat, saved n minutes after it.
function fuelAt(id, gallons, n, lat) {
  return Object.assign({}, NAV_ROUTE, {
    id,
    savedAt: NAV_ROUTE.savedAt + n * 60000,
    points: NAV_ROUTE.points.map((p) => Object.assign({}, p, { lat })),
    loads: [{ name: "Fuel", fuel: true, amount: gallons * 3.785411784 }],
  });
}

const warnings = (t) =>
  t.notes.filter((n) => n.startsWith("Before takeoff: ")).length;

/** Makes a second of the tracker's, and of the check before takeoff. */
function look(t) {
  t.values["E:ZULU TIME"] += 1;
  t.s.tracker.tick(null);
  t.s.checkTaxi();
}

for (const savedFirst of [true, false]) {
  test(
    "Sender: the fuel and payload are checked anew as the aircraft taxies " +
      "out where it was moved, not while it stands there, the route saved " +
      (savedFirst ? "before the move" : "after it"),
    async () => {
      const box = { route: fuelAt("a", 10, 0, 50) };
      const t = cockpitSender(box, { "ENG COMBUSTION:1": 1 });
      summedTanks(t.values, 5);
      await poll(t.s);
      t.values["GROUND VELOCITY"] = 8;
      look(t);
      assert.equal(t.s.taxiChecked, true);
      t.values["GROUND VELOCITY"] = 0;
      if (savedFirst) {
        box.route = fuelAt("b", 30, 1, 51);
        await poll(t.s);
        look(t);
      }
      t.values["PLANE LATITUDE"] = 51;
      await poll(t.s);
      box.route = fuelAt("b", 30, 1, 51);
      await poll(t.s);
      await poll(t.s);
      look(t);
      assert.equal(t.s.taxiStatus.get(), "");
      assert.equal(warnings(t), 0);
      t.values["GROUND VELOCITY"] = 8;
      look(t);
      look(t);
      assert.match(t.s.taxiStatus.get(), /^Before takeoff: .* 37\.9 L/);
      assert.equal(warnings(t), 1);
    },
  );
}

test("Sender: the warning of the fuel and payload goes as the aircraft is moved", async () => {
  const box = { route: fuelAt("a", 30, 0, 50) };
  const t = cockpitSender(box, { "ENG COMBUSTION:1": 1 });
  summedTanks(t.values, 5);
  await poll(t.s);
  t.values["GROUND VELOCITY"] = 8;
  look(t);
  assert.notEqual(t.s.taxiStatus.get(), "");
  t.values["GROUND VELOCITY"] = 0;
  t.values["PLANE LATITUDE"] = 51;
  await poll(t.s);
  look(t);
  assert.equal(t.s.taxiStatus.get(), "");
});

test("Sender: a set-up that waited for the power and started where the aircraft was moved back to isn't started over for the move", async () => {
  const box = { route: NAV_ROUTE };
  const t = cockpitSender(box, { "ELECTRICAL AVIONICS BUS VOLTAGE": 0 });
  box.timers.push(5000);
  await poll(t.s);
  t.values["PLANE LATITUDE"] = 51;
  await poll(t.s);
  t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await poll(t.s);
  await poll(t.s);
  assert.deepEqual(plain(t.keys), []);
  t.values["PLANE LATITUDE"] = 50;
  for (let i = 0; i < 3; i++) {
    await poll(t.s);
  }
  assert.deepEqual(plain(t.keys), [4500]);
  const starts = () => saying(t.logged.log, "Cockpit set-up started").length;
  assert.equal(starts(), 1);
  assert.equal(box.sent.length, 1);
  // Moved away once more and back: as at a start.
  t.values["PLANE LATITUDE"] = 51;
  await poll(t.s);
  t.values["PLANE LATITUDE"] = 50;
  for (let i = 0; i < 3; i++) {
    await poll(t.s);
  }
  assert.equal(starts(), 2);
});

test("Sender: a route moved away from and back to while it is being sent says so", async () => {
  let release;
  const box = {
    route: NAV_ROUTE,
    sendHeld: new Promise((r) => {
      release = r;
    }),
  };
  const t = cockpitSender(box);
  await poll(t.s);
  t.values["PLANE LATITUDE"] = 51;
  await poll(t.s);
  assert.match(t.s.status.get(), /^No route for this flight/);
  t.values["PLANE LATITUDE"] = 50;
  await poll(t.s);
  assert.equal(t.s.status.get(), "Sending to the avionics…");
  release();
  await settle();
  assert.match(t.s.status.get(), /^Handed to the avionics at /);
  assert.equal(box.sent.length, 1);
});

test("Sender: a lookup that failed, tried again as the aircraft was moved away, sends its route once as it is moved back", async () => {
  const box = { route: NAV_ROUTE };
  const t = cockpitSender(box);
  const loader = t.s.facLoader;
  const { startNearestSearchSession: search, getFacility: get } = loader;
  const fails = () => Promise.reject(new Error("the sim loads"));
  loader.startNearestSearchSession = fails;
  loader.getFacility = fails;
  await poll(t.s);
  t.values["PLANE LATITUDE"] = 51;
  await poll(t.s);
  // Tried again, held, as SkyDemonConnect stops to answer.
  t.clock.now += 10 * 60000;
  let release;
  const held = new Promise((r) => {
    release = r;
  });
  loader.startNearestSearchSession = (...a) =>
    held.then(() => search.apply(loader, a));
  loader.getFacility = (...a) => held.then(() => get.apply(loader, a));
  await poll(t.s);
  box.offline = true;
  for (let i = 0; i < 4; i++) {
    await poll(t.s);
  }
  release();
  await settle();
  await settle();
  t.values["PLANE LATITUDE"] = 50;
  box.offline = false;
  for (let i = 0; i < 2; i++) {
    await poll(t.s);
    await settle();
    t.clock.now += 120000;
  }
  assert.equal(box.sent.length, 1);
});

test("Sender: a move not decided before the takeoff isn't decided in the air", async () => {
  const box = { route: LEVEL_ROUTE };
  const t = cockpitSender(box, { "ENG COMBUSTION:1": 1 });
  await poll(t.s);
  look(t);
  box.fetch = () =>
    Promise.resolve({
      ok: false,
      status: 404,
      headers: { get: () => null },
      text: () =>
        Promise.resolve(
          JSON.stringify({
            reason: "SkyDemon's routes are being read",
            cockpitSetup: true,
          }),
        ),
    });
  t.values["PLANE LATITUDE"] = 51;
  await poll(t.s);
  assert.equal(t.s.movePending, true);
  Object.assign(t.values, {
    "SIM ON GROUND": 0,
    "GROUND VELOCITY": 90,
    "PLANE ALT ABOVE GROUND": 1000,
  });
  for (const lon of [7.2, 7.5]) {
    t.values["PLANE LONGITUDE"] = lon;
    look(t);
    await poll(t.s);
  }
  box.fetch = null;
  await poll(t.s);
  assert.equal(t.s.movePending, false);
  assert.doesNotMatch(t.s.status.get(), /^No route for this flight/);
});

test("Sender: after a landing, a route moved back to its start sets up there once the avionics have power, off as the aircraft was moved", async () => {
  const box = { route: LEVEL_ROUTE };
  const t = cockpitSender(box, { "ENG COMBUSTION:1": 1 });
  await poll(t.s);
  assert.deepEqual(plain(t.keys), [3500]);
  await efbLandedAtEnd(t);
  t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
  await efbTurnAround(t);
  t.values["PLANE LONGITUDE"] = 7;
  for (let i = 0; i < 3; i++) {
    t.look();
    await poll(t.s);
  }
  // Another altitude since, which the set-up sets anew.
  t.values["AUTOPILOT ALTITUDE LOCK VAR"] = 9000;
  box.timers.push(5000);
  t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  for (let i = 0; i < 4; i++) {
    t.look();
    await poll(t.s);
    await settle();
  }
  assert.equal(saying(t.logged.log, "Cockpit set-up started").length, 2);
  assert.equal(t.s.setup.setupRoute.id, LEVEL_ROUTE.id);
  assert.equal(box.sent.length, 1);
});

test("Sender: a lookup that failed and runs again as the aircraft is moved back sends its route once", async () => {
  const box = { route: NAV_ROUTE };
  const t = cockpitSender(box);
  const loader = t.s.facLoader;
  const { startNearestSearchSession: search, getFacility: get } = loader;
  const fails = () => Promise.reject(new Error("the sim loads"));
  loader.startNearestSearchSession = fails;
  loader.getFacility = fails;
  await poll(t.s);
  t.values["PLANE LATITUDE"] = 51;
  await poll(t.s);
  t.clock.now += 10 * 60000;
  let release;
  const held = new Promise((r) => {
    release = r;
  });
  loader.startNearestSearchSession = (...a) =>
    held.then(() => search.apply(loader, a));
  loader.getFacility = (...a) => held.then(() => get.apply(loader, a));
  await poll(t.s);
  t.values["PLANE LATITUDE"] = 50;
  await poll(t.s);
  release();
  for (let i = 0; i < 3; i++) {
    await settle();
    await poll(t.s);
  }
  assert.equal(box.sent.length, 1);
});

test("Sender: fuel and payload loaded before a set-up that loads none aren't offered again, but for the next leg with the same", async () => {
  const box = { route: fuelAt("a", 30, 0, 50) };
  const t = cockpitSender(box, {
    "ELECTRICAL AVIONICS BUS VOLTAGE": 0,
    // Else the set-up loads them without the avionics.
    "BRAKE PARKING POSITION": 0,
  });
  summedTanks(t.values, 5);
  await poll(t.s);
  t.s.loadNewest();
  await settle();
  t.values["ENG COMBUSTION:1"] = 1;
  box.timers.push(5000);
  t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  for (let i = 0; i < 4; i++) {
    await poll(t.s);
    await settle();
  }
  t.s.refreshPage();
  assert.ok(
    t.s.setupLines.get().some((l) => l.startsWith("Fuel and payload not")),
  );
  assert.equal(t.s.page.get().load, null);
  // Landed with less, the next leg's as planned before.
  await efbLandedAtEnd(t);
  summedTanks(t.values, 8);
  box.route = Object.assign({}, TURN_ROUTE, {
    id: "leg2",
    savedAt: NAV_ROUTE.savedAt + 60000,
    loads: box.route.loads,
  });
  t.values["GROUND VELOCITY"] = 0;
  for (let i = 0; i < 4; i++) {
    t.look();
    await poll(t.s);
    await settle();
  }
  t.s.sendNewest();
  await settle();
  t.s.refreshPage();
  assert.equal(t.s.loader.holds(box.route), false);
});

for (const g1000 of [true, false]) {
  test(
    "Sender: fuel burnt since the check doesn't bring its warning as " +
      (g1000 ? "the G1000 sets again" : "a set-up that loads none runs"),
    async () => {
      const route = fuelAt("a", 30, 0, 50);
      const box = { route, g1000 };
      if (g1000) {
        route.cockpitSetupDone =
          "Cockpit set: ALT 4500, FUEL/PAYLOAD\nFuel and payload, SkyDemon's: 30";
      }
      const t = cockpitSender(box, {
        "ENG COMBUSTION:1": 1,
        "ELECTRICAL AVIONICS BUS VOLTAGE": 0,
      });
      summedTanks(t.values, 15);
      await poll(t.s);
      await poll(t.s);
      t.values["GROUND VELOCITY"] = 8;
      look(t);
      assert.equal(t.s.taxiChecked, true);
      t.values["GROUND VELOCITY"] = 0;
      summedTanks(t.values, 14.5);
      if (g1000) {
        box.route = Object.assign(fuelAt("b", 30, 1, 50), {
          cockpitSetupDone:
            "Cockpit set again: ALT 6500\nAutopilot altitude 6500",
        });
      }
      box.timers.push(5000);
      t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
      for (let i = 0; i < 4; i++) {
        await poll(t.s);
        await settle();
      }
      look(t);
      assert.notEqual(t.s.setupStatus.get(), "");
      assert.equal(t.s.taxiStatus.get(), "");
    },
  );
}
