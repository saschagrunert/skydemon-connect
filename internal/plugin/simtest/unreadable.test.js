// SkyDemonConnect answers what the scripts can't read, as a version they
// don't know might: both say so, and nothing goes to the avionics until
// an answer can be read again.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { session } = require("./world.js");
const { EDAA, EDBB, route } = require("./places.js");

// What both tell the pilot of it, and what each logs of it, as an
// error, once until an answer can be read again.
const CANT_READ = "SkyDemonConnect's route can't be read";
const UNREADABLE = /^unreadable route: /;

test("with a G1000, an answer that can't be read is told, and the route loads once one can", () =>
  session({ avionics: "G1000" }, async (world) => {
    const { pilot, skyDemon, skyDemonConnect, cockpit, efb } = world;
    const g1000 = world.avionics;
    skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
    skyDemonConnect.unreadable();
    // The route plugin logs what it tells on the MFD as an error too.
    g1000.log.expectError(UNREADABLE);
    g1000.log.expectError(CANT_READ);
    efb.log.expectError(UNREADABLE);
    await pilot.prepare();

    // The MFD says so once, and the page says so; each logs it once.
    // Nothing is loaded, and the cockpit isn't set up.
    assert.equal(g1000.mfd.count(CANT_READ), 1);
    assert.equal(g1000.log.count(UNREADABLE), 1);
    assert.equal(efb.log.count(UNREADABLE), 1);
    assert.equal(efb.status.last, CANT_READ);
    assert.deepEqual(g1000.flightPlan(), []);
    assert.equal(g1000.loads, 0);
    assert.equal(cockpit.keys.length, 0);

    skyDemonConnect.unreadable(false);
    await pilot.stand(30);

    // As at any start: loaded, and the cockpit set up for it.
    g1000.mfd.told("EDAA-EDBB loaded");
    g1000.mfd.told(/^SkyDemonConnect: Cockpit set: ALT 3000, /);
    assert.match(efb.status.last, /^The G1000: EDAA-EDBB loaded$/);
    assert.deepEqual(g1000.flightPlan(), ["EDAA", "VRP01", "EDBB"]);
  }));

test("without a route plugin, an answer that can't be read is told, and the route is sent once one can", () =>
  session({ avionics: null }, async (world) => {
    const { pilot, skyDemon, skyDemonConnect, cockpit, efb } = world;
    skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
    skyDemonConnect.unreadable();
    efb.log.expectError(UNREADABLE);
    await pilot.prepare();

    // The page says so, and has no Send to avionics; the app logs it
    // once. Nothing is sent, and the cockpit isn't set up.
    assert.equal(efb.status.last, CANT_READ);
    assert.equal(efb.log.count(UNREADABLE), 1);
    assert.equal(efb.canSend(), false);
    assert.deepEqual(efb.sent, []);
    assert.equal(cockpit.keys.length, 0);

    skyDemonConnect.unreadable(false);
    await pilot.stand(30);

    efb.status.told(/^Handed to the avionics at \d\d:\d\dZ$/);
    efb.notifications.told("EDAA-EDBB handed to the avionics");
    efb.setup.told(/^Cockpit set \d\d:\d\dZ: ALT 3000, /);
    assert.deepEqual(efb.sent, ["EDAA VRP01 EDBB"]);
  }));
