// Unit tests of the EFB app before the avionics have power: the fuel and
// payload loaded meanwhile, and the flight about to begin as an engine runs
// with the cockpit set. See load.js, efb-helpers.js and
// efb-cockpit-helpers.js, and simtest/order.test.js for whole flights.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { plain } = require("./load.js");
const { beforeTakeoff, poll } = require("./efb-helpers.js");
const {
  NAV_ROUTE,
  cockpitSender,
  stable,
} = require("./efb-cockpit-helpers.js");

const AVIONICS = "ELECTRICAL AVIONICS BUS VOLTAGE";
const ENGINE = "ENG COMBUSTION:1";
const STATION = "PAYLOAD STATION WEIGHT:1";
// 75.7 L in the one tank.
const FUEL = {
  "FUEL TANK LEFT MAIN CAPACITY": 26,
  "FUEL TANK LEFT MAIN QUANTITY": 20,
  "FUEL TOTAL QUANTITY": 20,
  "FUEL WEIGHT PER GALLON": 6,
};

/** NAV_ROUTE with kg of payload alone, by id, saved n minutes later. */
const payload = (kg, id = NAV_ROUTE.id, n = 0) =>
  Object.assign({}, NAV_ROUTE, {
    id,
    savedAt: NAV_ROUTE.savedAt + n * 60000,
    loads: [{ name: "Pilot", fuel: false, amount: kg }],
  });

/**
 * A sender of box, cold and dark at the start of a route with a pilot of 80
 * kg, with loads, how often one was put in, and second, one of the clocks'.
 */
function dark(box, values) {
  Object.assign(box, { caught: {}, timers: [15000, 1000, 2000] });
  box.route = box.route || payload(80);
  const t = cockpitSender(
    box,
    Object.assign(
      { [AVIONICS]: 0, "PAYLOAD STATION COUNT": 1, [STATION]: 100 },
      values,
    ),
  );
  let loads = 0;
  const { setup } = t.s;
  const send = setup.sendLoad.bind(setup);
  setup.sendLoad = (...a) => {
    loads++;
    return send(...a);
  };
  const second = (n = 1) => {
    for (let i = 0; i < n; i++) {
      t.clock.now += 1000;
      t.values["E:ZULU TIME"] += 1;
      t.s.tracker.tick(null);
      t.s.lookReady();
      t.s.refreshPage();
      t.s.checkTaxi();
    }
  };
  const kg = () => Math.round(t.values[STATION] / 2.20462262);
  return Object.assign(t, { loads: () => loads, second, kg });
}

/** The first lines of what the set-up of s does, without its power's. */
const state = (s) => s.setupState.get().split("\nPower: ")[0].split("\n");

test("Sender: the fuel and payload load without the avionics' power, once, and the set-up tells of them once that comes", async () => {
  const box = {};
  const t = dark(box);
  await poll(t.s);
  assert.equal(t.kg(), 80);
  t.second();
  assert.deepEqual(state(t.s), [
    "Cockpit set-up waits for the avionics' power",
    "For Aa - Bb: sent by itself at its start",
    "Fuel and payload, SkyDemon's: payload on 1 station",
  ]);
  assert.equal(t.s.loadsEarly(), "loaded");
  const { load, later } = t.s.page.get();
  assert.deepEqual([load, later], [null, ""]);
  const { steps, short, noLoads } = t.s.steps.get();
  assert.deepEqual(plain(steps.map((x) => [x.label, x.done])), [
    ["Route", true],
    ["At its start", true],
    ["Fuel, payload", true],
    ["Battery", false],
    ["Avionics", false],
    ["Cockpit set", false],
  ]);
  assert.deepEqual([short, noLoads], ["Turn on the battery", ""]);
  await poll(t.s);
  assert.equal(t.loads(), 1);
  // The engine first: neither held up by it, nor anything to warn of.
  t.values["ELECTRICAL MAIN BUS VOLTAGE"] = 24;
  t.second();
  assert.equal(
    t.s.steps.get().short,
    "Turn on the avionics or start the engine",
  );
  t.values[ENGINE] = 1;
  t.second(20);
  assert.equal(t.s.steps.get().short, "Turn on the avionics");
  assert.equal(t.s.page.get().phase, "cockpit");
  t.values[AVIONICS] = 28;
  await poll(t.s);
  stable(box);
  await poll(t.s);
  assert.equal(t.loads(), 1);
  assert.ok(
    t.s.setupLines
      .get()
      .includes("Fuel and payload, SkyDemon's: payload on 1 station"),
    t.s.setupLines.get().join("\n"),
  );
  t.second(20);
  assert.equal(t.s.page.get().phase, "flight");
  assert.equal(t.s.taxiStatus.get(), "");
});

test("Sender: loaded without the avionics' power, a route saved with other loads loads again, unless the pilot changed them", async () => {
  const box = {};
  const t = dark(box);
  await poll(t.s);
  box.route = payload(90, "other", 1);
  await poll(t.s);
  assert.deepEqual([t.kg(), t.loads()], [90, 2]);
  // Those of the route before aren't the newest's until then.
  const { route } = t.s;
  t.s.route = payload(95, "third", 2);
  assert.equal(t.s.loadsEarly(), "");
  t.s.route = route;
  t.values[STATION] = 250;
  t.clock.now += 20000;
  await poll(t.s);
  t.second();
  assert.match(t.s.loadsEarly(), /^you changed them since \(/);
  box.route = payload(70, "fourth", 3);
  await poll(t.s);
  assert.deepEqual([t.values[STATION], t.loads()], [250, 2]);
});

test("Sender: without the avionics' power nothing loads with the brake off, an engine running or the switch off, nor until then", async () => {
  for (const [held, free] of [
    [{ "BRAKE PARKING POSITION": 0 }, { "BRAKE PARKING POSITION": 1 }],
    [{ [ENGINE]: 1 }, { [ENGINE]: 0 }],
  ]) {
    const t = dark({}, held);
    await poll(t.s);
    await poll(t.s);
    assert.deepEqual([t.values[STATION], t.loads()], [100, 0]);
    Object.assign(t.values, free);
    await poll(t.s);
    assert.deepEqual([t.kg(), t.loads()], [80, 1]);
  }
  const box = {
    route: Object.assign(payload(80), { cockpitLoads: false }),
  };
  const t = dark(box);
  await poll(t.s);
  await poll(t.s);
  t.second();
  assert.deepEqual([t.values[STATION], t.loads()], [100, 0]);
  assert.equal(t.s.loadsEarly(), "");
  assert.equal(t.s.steps.get().steps.length, 5);
});

test("Sender: loads the aircraft puts back as its power changes load once more, those changed later are the pilot's", async () => {
  const t = dark({});
  await poll(t.s);
  t.clock.now += 20000;
  await poll(t.s);
  t.values["ELECTRICAL MAIN BUS VOLTAGE"] = 24;
  t.values[STATION] = 100;
  await poll(t.s);
  assert.equal(t.loads(), 1);
  assert.equal(t.s.loadsEarly(), "");
  t.clock.now += 10000;
  await poll(t.s);
  assert.deepEqual([t.kg(), t.loads()], [80, 2]);
  t.clock.now += 10000;
  await poll(t.s);
  t.values[STATION] = 100;
  await poll(t.s);
  t.clock.now += 10000;
  await poll(t.s);
  assert.deepEqual([t.values[STATION], t.loads()], [100, 2]);
});

test("Sender: the flight is about to begin once an engine ran for five seconds with nothing to be set, once a flight, not after a move", async () => {
  const box = { route: payload(80) };
  box.route.cockpitSetup = false;
  const t = dark(box, { [AVIONICS]: 28, [STATION]: 80 * 2.20462262 });
  await poll(t.s);
  t.second(30);
  assert.equal(t.s.ready(), false);
  const left = t.s.page.get().left;
  t.values[ENGINE] = 1;
  t.second(5);
  assert.equal(t.s.ready(), false);
  // Stopped again, it begins anew.
  t.values[ENGINE] = 0;
  t.second();
  t.values[ENGINE] = 1;
  t.second(5);
  assert.equal(t.s.ready(), false);
  t.second();
  assert.equal(t.s.ready(), true);
  t.second();
  const page = () => [t.s.page.get().phase, t.s.page.get().left - left];
  assert.deepEqual(page(), ["flight", 1]);
  assert.equal(t.s.taxiChecked, true);
  // Whatever comes: off blocks turns it no more.
  t.values[ENGINE] = 0;
  t.second();
  t.values[ENGINE] = 1;
  t.s.times.set(Object.assign({}, t.s.times.get(), { offBlocks: 1 }));
  t.second(5);
  assert.deepEqual(page(), ["flight", 1]);
  t.s.startFlight();
  assert.equal(t.s.ready(), false);
});

test("Sender: with an engine running the flight isn't about to begin while SkyDemonConnect doesn't answer, or the route waits for a tap", async () => {
  const box = { route: Object.assign(payload(80), { cockpitSetup: false }) };
  const t = dark(box, { [AVIONICS]: 28, [ENGINE]: 1 });
  t.second(20);
  assert.equal(t.s.ready(), false);
  await poll(t.s);
  t.s.pilotAsked = () => true;
  t.second(20);
  assert.equal(t.s.ready(), false);
  delete t.s.pilotAsked;
  t.second(20);
  assert.equal(t.s.ready(), true);
});

test("Sender: checked as the engine runs, the fuel and payload warn again as the aircraft rolls only of something else", async () => {
  const box = {
    route: Object.assign(payload(80), { cockpitSetup: false }),
  };
  box.route.loads.push({ name: "Fuel", fuel: true, amount: 75.7 });
  const t = dark(box, { [AVIONICS]: 28, [ENGINE]: 1 });
  Object.assign(t.values, FUEL);
  await poll(t.s);
  t.second(10);
  const warned = () => t.notes.filter((n) => /^Before takeoff: /.test(n));
  assert.equal(warned().length, 1);
  assert.match(warned()[0], /^Before takeoff: payload 45 kg, /);
  // More of the same.
  t.values[STATION] = 60;
  t.values["GROUND VELOCITY"] = 8;
  t.second();
  assert.match(t.s.taxiStatus.get(), /^Payload 27 kg, /);
  assert.equal(warned().length, 1);
  assert.equal(t.s.begins.rolled, true);

  // Fuel too, on another flight's way out.
  const u = dark({ route: box.route }, { [AVIONICS]: 28, [ENGINE]: 1 });
  Object.assign(u.values, FUEL);
  await poll(u.s);
  u.second(10);
  u.values["FUEL TANK LEFT MAIN QUANTITY"] = 5;
  u.values["FUEL TOTAL QUANTITY"] = 5;
  u.values["GROUND VELOCITY"] = 8;
  u.second();
  const notes = u.notes.filter((n) => /^Before takeoff: /.test(n));
  assert.equal(notes.length, 2);
  assert.match(notes[1], /: fuel .*; payload 45 kg/);
});

test("Sender: a balance outside is told as the engine runs, once, or as the aircraft rolls where it was known only after", async () => {
  const warn = "Balance 9 mm too far aft after 2 h 25 min";
  for (const [known, notified] of [
    [warn, 1],
    ["", 0],
  ]) {
    const route = Object.assign(payload(80), { cockpitSetup: false });
    route.loads.push({ name: "Fuel", fuel: true, amount: 75.7 });
    const t = dark(
      { route },
      { [AVIONICS]: 28, [ENGINE]: 1, [STATION]: 80 * 2.20462262 },
    );
    Object.assign(t.values, FUEL);
    let says = known;
    t.s.balances.warning = () => says;
    await poll(t.s);
    t.second(10);
    const warned = () =>
      t.notes.filter((n) => n === beforeTakeoff(warn)).length;
    assert.equal(t.s.taxiStatus.get(), known);
    assert.equal(warned(), notified);
    says = warn;
    t.second();
    assert.equal(t.s.taxiStatus.get(), warn);
    assert.equal(warned(), notified);
    t.values["GROUND VELOCITY"] = 8;
    t.second(2);
    assert.equal(warned(), 1);
  }
});
