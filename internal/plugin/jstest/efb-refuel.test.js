// Unit tests of the fuel kept aboard at a stop, with the switch Refuel at
// stops off: what the cockpit set-up loads there, and what the check before
// takeoff says of it. See load.js and efb-cockpit-helpers.js.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { settle } = require("./load.js");
const { poll } = require("./efb-helpers.js");
const {
  NAV_ROUTE,
  LEVEL_ROUTE,
  TURN_ROUTE,
  cockpitSender,
  summedTanks,
  efbLandedAtEnd,
  efbTurnAround,
} = require("./efb-cockpit-helpers.js");

const LITRES = 3.785411784;
const KEPT = "kept: Refuel at stops is off";

// The loads of a route: gallons of fuel, and kg on the two front seats.
const loads = (gallons, kg) => [
  { name: "Fuel", fuel: true, amount: gallons * LITRES },
  ...(kg > 0 ? [{ name: "Pilot & passenger", fuel: false, amount: kg }] : []),
];

// Burns 40 L/h at 100 kt: some 15 L for TURN_ROUTE's 38.6 NM.
const PERFORMANCE = {
  taxiFuel: 0,
  entries: [{ levelFt: 0, kt: 100, burn: 40 }],
};

/** The next leg's route, saved n minutes after the first. */
function nextLeg(gallons, kg, n, more) {
  return Object.assign({}, TURN_ROUTE, {
    id: "leg" + n,
    savedAt: NAV_ROUTE.savedAt + n * 60000,
    loads: loads(gallons, kg),
    cockpitRefuel: false,
    performance: PERFORMANCE,
    ...more,
  });
}

/**
 * An aircraft flown with 30 gal to where next starts, there with each
 * gallons in either tank, the engine stopped, and its set-up done.
 */
async function atStop(next, each) {
  const box = {
    route: Object.assign({}, LEVEL_ROUTE, {
      loads: loads(30, 160),
      cockpitRefuel: false,
    }),
  };
  const t = cockpitSender(box);
  summedTanks(t.values, 1);
  await poll(t.s);
  await settle();
  // At the flight's start, the switch changes nothing.
  assert.equal(t.values["FUEL TOTAL QUANTITY"], 30);
  t.values["ENG COMBUSTION:1"] = 1;
  await poll(t.s);
  await efbLandedAtEnd(t);
  summedTanks(t.values, each);
  box.route = next;
  await poll(t.s);
  await efbTurnAround(t);
  for (let i = 0; i < 3; i++) {
    t.look();
    await poll(t.s);
    await settle();
  }
  return Object.assign(t, { box });
}

const lines = (t) => t.s.setupLines.get();
const payload = (t) =>
  Math.round(
    (t.values["PAYLOAD STATION WEIGHT:1"] +
      t.values["PAYLOAD STATION WEIGHT:2"]) /
      2.20462262,
  );

/** What the check before takeoff says as t's aircraft taxies out. */
function taxies(t) {
  t.values["ENG COMBUSTION:1"] = 1;
  t.look();
  t.values["GROUND VELOCITY"] = 8;
  t.look();
  t.s.checkTaxi();
  assert.equal(t.s.taxiChecked, true);
  return t.s.taxiStatus.get();
}

test("at a stop the fuel aboard stays and the payload loads", async () => {
  const t = await atStop(nextLeg(30, 90, 1), 10);
  assert.equal(t.values["FUEL TOTAL QUANTITY"], 20);
  assert.equal(payload(t), 90);
  assert.ok(
    lines(t).includes(
      "Fuel and payload, SkyDemon's: fuel 75.7 L (20.0 gal), " +
        KEPT +
        "; payload on 2 stations",
    ),
    lines(t).join("\n"),
  );
  assert.match(t.s.setupStatus.get(), /, payload$/);
  t.s.refreshPage();
  assert.equal(t.s.page.get().load, null);
  // Load with a tap still puts in what is planned.
  t.s.loadNewest();
  await settle();
  assert.equal(t.values["FUEL TOTAL QUANTITY"], 30);
});

test("with the switch on, a stop loads the fuel planned", async () => {
  const t = await atStop(nextLeg(30, 90, 1, { cockpitRefuel: true }), 10);
  assert.equal(t.values["FUEL TOTAL QUANTITY"], 30);
  assert.match(t.s.setupStatus.get(), /, fuel and payload$/);
});

test("a route of fuel alone loads nothing at a stop and needs no Load", async () => {
  const t = await atStop(nextLeg(30, 0, 1), 10);
  assert.equal(t.values["FUEL TOTAL QUANTITY"], 20);
  assert.ok(
    lines(t).some((l) => l.includes(KEPT)),
    lines(t).join("\n"),
  );
  assert.doesNotMatch(t.s.setupStatus.get(), /payload/);
  t.s.refreshPage();
  assert.equal(t.s.page.get().load, null);
});

test("saved again at a stop, the payload loads again, also after a refuel by hand", async () => {
  const t = await atStop(nextLeg(30, 90, 1), 10);
  summedTanks(t.values, 13);
  t.look();
  await poll(t.s);
  t.box.route = nextLeg(38, 120, 1);
  await poll(t.s);
  await settle();
  assert.equal(t.values["FUEL TOTAL QUANTITY"], 26);
  assert.equal(payload(t), 120);
  assert.match(t.s.loadReport, /^Payload loaded again at .*, kept: /);
  t.s.refreshPage();
  assert.equal(t.s.page.get().load, null);
});

test("the check before takeoff is silent of less fuel that is enough, and tells of too little", async () => {
  // 14 to 15 L there, and 20 L of reserve.
  assert.equal(taxies(await atStop(nextLeg(30, 90, 1), 10)), "");
  assert.match(
    taxies(await atStop(nextLeg(30, 90, 1), 4)),
    /^Fuel 30\.3 L, planned 113\.6 L: only 1[56]\.\d L left at /,
  );
  assert.match(
    taxies(await atStop(nextLeg(30, 90, 1), 1)),
    /^Fuel 7\.6 L, planned 113\.6 L: not enough to /,
  );
});

test("the check says that kept fuel differs where the burn isn't known", async () => {
  const t = await atStop(nextLeg(30, 90, 1, { performance: null }), 10);
  assert.equal(taxies(t), "Fuel 75.7 L, planned 113.6 L");
});

test("the check tells of more fuel kept than planned only where the aircraft is too heavy", async () => {
  const heavy = async (lbs) => {
    const t = await atStop(nextLeg(10, 90, 1), 10);
    t.values["TOTAL WEIGHT"] = lbs;
    t.values["MAX GROSS WEIGHT"] = 2550;
    return taxies(t);
  };
  assert.equal(await heavy(2500), "");
  assert.equal(
    await heavy(2600),
    "Fuel 75.7 L, planned 37.9 L: 1,179 kg, over the 1,157 kg allowed",
  );
});

test("turned on at a stop, the check compares with the plan again", async () => {
  const t = await atStop(nextLeg(30, 90, 1), 10);
  assert.equal(taxies(t), "");
  t.s.switchRefuel(true);
  t.s.checkTaxi();
  assert.equal(t.s.taxiStatus.get(), "Fuel 75.7 L, planned 113.6 L");
});
