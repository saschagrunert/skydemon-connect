// MSFS restarts the flight, as from its pause menu: the aircraft is back
// at the start, and the instruments run on. SkyDemonConnect's answers
// tell, and both scripts begin a new flight.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { session } = require("./world.js");
const { EDAA, EDBB, route } = require("./places.js");
const { along } = require("./sim.js");

// What the MFD tells of a cockpit set up for the route.
const SET_UP = /^SkyDemonConnect: Cockpit set: ALT 3000, /;

test("a flight MSFS restarts in the air is a new flight for both: the route loads again, the cockpit is set up again", () =>
  session({ avionics: "G1000" }, async (world) => {
    const { pilot, skyDemon, msfs, avionics: g1000, efb } = world;
    skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
    await pilot.prepare();
    g1000.mfd.told("EDAA-EDBB loaded");
    g1000.mfd.told(SET_UP);
    efb.status.told(/^The G1000: EDAA-EDBB loaded$/);
    await pilot.depart(EDBB);
    await pilot.flyTo(along(EDAA, 90, 6));
    assert.notEqual(efb.times().takeoff, null);

    msfs.restartFlight();
    await pilot.prepare();

    // Both log that the sim restarted the flight.
    g1000.log.told(/restarted the flight/);
    efb.log.told(/restarted the flight/);
    // As at the first start, on the MFD and on the page, which says
    // again that the G1000 loaded the route.
    g1000.mfd.told("EDAA-EDBB loaded");
    g1000.mfd.told(SET_UP);
    efb.status.told(/^The G1000: EDAA-EDBB loaded$/);
    assert.equal(g1000.loads, 2);
    // The block times on the EFB app's page start over.
    assert.equal(efb.times().takeoff, null);

    await pilot.depart(EDBB);
    await pilot.flyTo(along(EDAA, 90, 6));
    assert.notEqual(efb.times().takeoff, null);
  }));
