// A route saved in SkyDemon during the flight, for the rest of it:
// nothing replaces the flight plan in the air by itself, also not within
// the 5 NM of the route's start in which it loads by itself on the
// ground. The G1000 asks, and the EFB app offers the route.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { session } = require("./world.js");
const { EDAA, EDBB, EDCC, route } = require("./places.js");
const { along } = require("./sim.js");

// The notification by which the EFB app offers the route saved in flight.
const OFFER =
  "New SkyDemon route EDAA-EDCC: open SkyDemonConnect and tap Send to avionics to load it";

/**
 * Flies from EDAA towards EDBB. Three miles out, within 5 NM of where it
 * starts, the pilot saves a route from EDAA to EDCC instead, and flies
 * on for a minute.
 */
async function saveOnTheWay({ pilot, skyDemon }) {
  skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
  await pilot.prepare();
  await pilot.depart(EDBB);
  await pilot.flyTo(along(EDAA, 90, 3));
  skyDemon.save(route(EDAA, EDCC));
  await pilot.flyTo(along(EDAA, 90, 5));
}

test("with a G1000, a route saved in flight loads once the pilot answers LOAD", () =>
  session({ avionics: "G1000" }, async (world) => {
    const { pilot, avionics: g1000 } = world;
    await saveOnTheWay(world);
    assert.match(g1000.question(), /^Load the SkyDemon route EDAA-EDCC\?/);
    assert.deepEqual(g1000.flightPlan(), ["EDAA", "VRP01", "EDBB"]);

    pilot.answer("LOAD");
    await pilot.flyTo(EDCC);

    g1000.mfd.told("EDAA-EDCC loaded");
    assert.deepEqual(g1000.flightPlan(), ["EDAA", "VRP01", "EDCC"]);
    assert.equal(g1000.inAir, 1);
    // The cockpit was set up at the start. In the air it isn't again.
    assert.equal(g1000.mfd.count(/^SkyDemonConnect: Cockpit set/), 1);
  }));

test("without a route plugin, a route saved in flight goes to the avionics with a tap on Send", () =>
  session({ avionics: null }, async (world) => {
    const { pilot, efb } = world;
    await saveOnTheWay(world);
    efb.notifications.told(OFFER);
    assert.deepEqual(efb.sent, ["EDAA VRP01 EDBB"]);

    pilot.tapSend();
    await pilot.flyTo(EDCC);

    // Sent, it is offered no longer: the app takes its notification back.
    efb.withdrawn.told(OFFER);
    efb.notifications.told("EDAA-EDCC handed to the avionics");
    assert.deepEqual(efb.sent, ["EDAA VRP01 EDBB", "EDAA VRP01 EDCC"]);
    assert.equal(efb.inAir, 1);
    assert.equal(efb.setup.count(/^Cockpit set/), 1);
  }));
