// Circuits at a large airport: the runway lies more than a mile from the
// aerodrome's position, where the route starts. Back on blocks, the route
// just flown isn't set up again: the airport sets up alone, as the avionics
// are on again, and the fuel on board stays as flown.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { session } = require("./world.js");
const { EDAA, EDBB, route } = require("./places.js");
const { along, distanceNm } = require("./sim.js");

// A round trip from EDAA with 100 L of fuel and a pilot of 80 kg planned.
const ROUND = route(EDAA, EDAA, {
  loads: [
    { name: "Fuel", fuel: true, amount: 100 },
    { name: "Pilot", fuel: false, amount: 80 },
  ],
});

// Where the takeoff roll starts: 1.8 NM west of the aerodrome's position,
// so that the aircraft lifts off 1.7 NM from it.
const RUNWAY = along(EDAA, 270, 1.8);

/**
 * The scenario in an aircraft with avionics, "G1000" or null for none
 * with a route plugin: two circuits from RUNWAY, a touch and go between
 * them, then back to the stand at EDAA, where the engine is stopped, and
 * the avionics off and on again.
 */
function circuits(avionics) {
  return session({ avionics }, async (world) => {
    const { pilot, skyDemon, efb, cockpit } = world;
    const g1000 = world.avionics;
    const log = (g1000 || efb).log;
    skyDemon.save(ROUND, { ago: 3600 });
    await pilot.prepare();

    // The set-up at the start loads the fuel planned, and sets a G1000's
    // fuel totalizer to it, in gallons.
    log.told("Fuel and payload, SkyDemon's: fuel 100.0 L (26.4 gal)");
    assert.equal(Math.round(cockpit.fuelLitres()), 100);
    if (g1000) {
      assert.equal(g1000.totalizer().toFixed(1), "26.4");
    }

    pilot.startEngine();
    await pilot.taxiTo(RUNWAY);
    const liftOff = distanceNm(await pilot.takeOff(90), EDAA);
    assert.ok(
      Math.abs(liftOff - 1.7) < 0.05,
      "lifted off " + liftOff + " NM out",
    );
    await pilot.flyTo(along(EDAA, 45, 6));
    await pilot.flyTo(RUNWAY);
    await pilot.touchAndGo();
    // A touch and go is no landing: the page's block times show none.
    assert.equal(efb.times().landing, null);
    await pilot.flyTo(along(EDAA, 45, 6));
    await pilot.flyTo(RUNWAY);
    await pilot.land();
    await pilot.taxiTo(EDAA);
    await pilot.park();
    const flown = cockpit.fuelLitres();
    assert.ok(flown < 95, flown + " L on board");

    await pilot.shutDown(90);

    // The route counts, but it is the one just flown: nothing sets it up
    // again, and nothing loads its fuel again.
    log.told(
      /^cockpit set-up: nothing set after the landing, your newest route starts where the aircraft took off; /,
    );
    await pilot.powerAgain();
    log.told(
      "cockpit set-up for EDAA, without a route: after the landing, the avionics on again",
    );
    log.never("set up in the turnaround");
    log.toldNoMore("Fuel and payload, SkyDemon's");
    assert.equal(cockpit.fuelLitres(), flown);
    assert.equal(g1000 ? g1000.loads : efb.sent.length, 1);
  });
}

/** Has the aircraft weigh kg, as after refuelling. */
function weighs(pilot, kg) {
  pilot.did("has the aircraft weigh " + kg + " kg");
  pilot.set({ "TOTAL WEIGHT": kg * 2.20462262 });
}

test("the second circuit's takeoff is asked for with the fuel put in since the first, not as it was then", () =>
  session({ avionics: null }, async (world) => {
    const { pilot, skyDemon, skyDemonConnect, efb } = world;
    const asked = skyDemonConnect.distances();
    const from = () => asked[asked.length - 1].from.kg;
    skyDemon.save(ROUND, { ago: 3600 });
    weighs(pilot, 910);
    await pilot.prepare();
    const circuit = async () => {
      pilot.startEngine();
      await pilot.taxiTo(RUNWAY);
      assert.deepEqual(Array.from(efb.fields().now), [0]);
      const kg = from();
      await pilot.takeOff(90);
      await pilot.flyTo(along(EDAA, 45, 6));
      await pilot.flyTo(RUNWAY);
      await pilot.land();
      weighs(pilot, 890);
      await pilot.taxiTo(EDAA);
      await pilot.park();
      // Down again, the start is still the one flown.
      assert.equal(from(), kg);
      await pilot.shutDown(300);
      return kg;
    };
    assert.equal(await circuit(), 910);
    pilot.set({
      "FUEL TANK LEFT MAIN QUANTITY": 13.21,
      "FUEL TANK RIGHT MAIN QUANTITY": 13.21,
      "FUEL TOTAL QUANTITY": 26.42,
    });
    weighs(pilot, 1179);
    assert.equal(await circuit(), 1179);
  }));

test("back to where it took off, the landing is on the page once the aircraft is on the last leg within 30 NM", () =>
  session({ avionics: null }, async (world) => {
    const { pilot, skyDemon, skyDemonConnect, efb } = world;
    skyDemonConnect.distances();
    const now = () => Array.from(efb.fields().now);
    const out = (nm) => along(EDAA, 45, nm);
    const points = [EDAA, out(40), EDAA].map(({ lat, lon }, i) => ({
      lat,
      lon,
      type: i === 1 ? "ReportingPoint" : "Aerodrome",
    }));
    skyDemon.save(route(EDAA, EDAA, { points }), { ago: 3600 });
    await pilot.prepare();
    await pilot.depart(out(40));
    for (const nm of [5, 15, 25, 40]) {
      await pilot.flyTo(out(nm));
      assert.deepEqual(now(), [], nm + " NM out");
    }
    // Each flown to a mile short of it, see Pilot.flyTo.
    for (const nm of [35, 31]) {
      await pilot.flyTo(out(nm));
      assert.deepEqual(now(), [], nm + " NM back");
    }
    for (const nm of [28, 15, 4]) {
      await pilot.flyTo(out(nm));
      assert.deepEqual(now(), [1], nm + " NM back");
    }
    await pilot.arrive(EDAA);
    assert.deepEqual(now(), []);
  }));

test("the next route saved in cruise, the landing of the one flown is still asked for, by what the aircraft weighs", () =>
  session({ avionics: null }, async (world) => {
    const { pilot, skyDemon, skyDemonConnect, efb } = world;
    const asked = skyDemonConnect.distances();
    const last = () => asked[asked.length - 1];
    skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
    weighs(pilot, 1000);
    await pilot.prepare();
    await pilot.depart(EDBB);
    const { route: flown, from, to } = last();
    skyDemon.save(route(EDBB, EDAA));
    await pilot.flyTo(along(EDAA, 90, 12));
    weighs(pilot, 900);
    await pilot.flyTo(along(EDAA, 90, 20));
    assert.equal(last().route, flown);
    assert.equal(last().from.kg, from.kg);
    assert.ok(last().to.kg < to.kg - 50, last().to.kg + ", not " + to.kg);
    assert.equal(efb.fields().route, flown);
  }));

test("with a G1000, after circuits from a runway 1.7 NM out, the airport sets up alone as the avionics are on again, and the fuel stays", () =>
  circuits("G1000"));

test("without a route plugin, after circuits from a runway 1.7 NM out, the airport sets up alone as the avionics are on again, and the fuel stays", () =>
  circuits(null));

// Without a route, the airport alone sets up at the start and again in the
// turnaround, as the avionics are on again, both by the same line on the
// MFD: each is a set-up of its own, by its number, on the page at its own
// time.
for (const avionics of ["G1000", "G3000"]) {
  test(
    "with a " +
      avionics +
      ", without a route, the set-up after a circuit is on the page at its own time",
    () =>
      session({ avionics }, async (world) => {
        const { pilot, efb } = world;
        const setAt = (time) =>
          "The " +
          avionics +
          ": Cockpit set " +
          time +
          "Z: QNH 1013, COM GND/ATIS";
        await pilot.prepare();
        efb.setup.told(setAt("00:00"));

        pilot.startEngine();
        await pilot.taxiTo(RUNWAY);
        await pilot.takeOff(90);
        await pilot.flyTo(along(EDAA, 45, 6));
        await pilot.flyTo(RUNWAY);
        await pilot.land();
        await pilot.taxiTo(EDAA);
        await pilot.park();
        await pilot.shutDown(90);
        await pilot.powerAgain();

        efb.setup.told(setAt("00:25"));
      }),
  );
}
