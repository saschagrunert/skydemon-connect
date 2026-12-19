// A flight's start without a route for it: none is saved in SkyDemon, or
// the newest starts at another airport. Nothing goes to the avionics,
// and the airport where the aircraft stands sets up alone, once: with a
// G1000 by the route plugin, not by the EFB app too.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { session } = require("./world.js");
const { EDBB, EDCC, route } = require("./places.js");

/**
 * Asserts that EDAA alone was set up in world's cockpit, its ground
 * frequency and its ATIS, by its avionics' route plugin, or without one
 * by the EFB app, and that no route went to the avionics.
 */
function airportAlone({ avionics: g1000, efb, cockpit }) {
  (g1000 || efb).log.told(/^cockpit set-up for EDAA, without a route: /);
  if (g1000) {
    g1000.mfd.told("Cockpit set: QNH 1013, COM GND/ATIS");
    assert.equal(g1000.loads, 0);
  } else {
    efb.setup.told(/^Cockpit set \d\d:\d\dZ: QNH 1013, COM GND\/ATIS$/);
  }
  assert.equal(cockpit.read("COM ACTIVE FREQUENCY:1"), 121.9);
  assert.deepEqual(efb.sent, []);
}

/**
 * The scenario in an aircraft with avionics, "G1000" or null for none
 * with a route plugin, cold and dark at EDAA: no route is saved.
 */
function noneSaved(avionics) {
  return session({ avionics }, async (world) => {
    await world.pilot.prepare();
    airportAlone(world);
  });
}

/**
 * The scenario in such an aircraft, ready to taxi at EDAA, as MSFS starts
 * a flight at a stand: the avionics on, the engine running. The newest
 * route, saved the day before, is from EDBB on to EDCC.
 */
function startsElsewhere(avionics) {
  return session({ avionics }, async (world) => {
    const { pilot, skyDemon, avionics: g1000, efb } = world;
    skyDemon.save(route(EDBB, EDCC), { ago: 86400 });
    pilot.powerOn();
    pilot.startEngine();
    await pilot.stand(60);

    // Both say that it is no route for this flight.
    if (g1000) {
      g1000.mfd.told("No route for this flight: EDBB-EDCC starts 14 NM away");
    }
    efb.status.told(
      "No route for this flight: your newest, EDBB-EDCC, starts 14 NM away",
    );
    airportAlone(world);
  });
}

test("with a G1000, no route saved: the airport sets up alone", () =>
  noneSaved("G1000"));

test("without a route plugin, no route saved: the airport sets up alone", () =>
  noneSaved(null));

test("with a G1000, ready to taxi where the newest route doesn't start: no route for the flight, and the airport sets up alone", () =>
  startsElsewhere("G1000"));

test("without a route plugin, ready to taxi where the newest route doesn't start: no route for the flight, and the airport sets up alone", () =>
  startsElsewhere(null));
