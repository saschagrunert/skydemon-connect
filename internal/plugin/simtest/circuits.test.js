// Circuits at a large airport: the runway lies more than a mile from the
// aerodrome's position, where the route starts. Back on blocks, the route
// just flown isn't set up again: the airport sets up alone, as the avionics
// are on again, and the fuel on board stays as flown.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { session } = require("./world.js");
const { EDAA, route } = require("./places.js");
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
