// MSFS moves the aircraft on the ground within the flight, as its airport
// selection does: where it stands then, which route counts is decided
// anew, and that place sets up once, as at a flight's start. A route's
// set-up that still waits isn't done at another place.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { session } = require("./world.js");
const { EDAA, EDBB, EDCC, route } = require("./places.js");

/**
 * The scenario in an aircraft with avionics, "G1000" or null for none
 * with a route plugin: with the route from EDBB to EDCC saved, MSFS moves
 * the aircraft from EDAA to EDBB, and on to EDCC.
 */
function threeStands(avionics) {
  return session({ avionics }, async (world) => {
    const { pilot, skyDemon, msfs, efb, cockpit } = world;
    const g1000 = world.avionics;
    const gone = () => (g1000 ? g1000.loads : efb.sent.length);
    const elsewhere = (nm) =>
      "No route for this flight: your newest, EDBB-EDCC, starts " +
      nm +
      " NM away";
    skyDemon.save(route(EDBB, EDCC), { ago: 3600 });
    await pilot.prepare();

    // At EDAA the route starts elsewhere: the airport sets up alone.
    efb.status.told(elsewhere(14));
    assert.equal(cockpit.read("COM ACTIVE FREQUENCY:1"), 121.9);
    assert.equal(gone(), 0);

    // At EDBB it starts: it goes to the avionics by itself, and the
    // cockpit is set up for it, the heading bug to its first leg's
    // course.
    msfs.move(EDBB);
    await pilot.stand(30);
    assert.equal(gone(), 1);
    assert.deepEqual(
      g1000 ? g1000.flightPlan() : efb.sent,
      g1000 ? ["EDBB", "VRP01", "EDCC"] : ["EDBB VRP01 EDCC"],
    );
    assert.equal(cockpit.read("AUTOPILOT HEADING LOCK DIR:1"), 303);
    assert.equal(cockpit.read("COM ACTIVE FREQUENCY:1"), 122.5);

    // At EDCC, where it ends, it is no route for a flight from there:
    // the airport sets up alone again.
    msfs.move(EDCC);
    await pilot.stand(30);
    efb.status.told(elsewhere(18));
    assert.equal(cockpit.read("COM ACTIVE FREQUENCY:1"), 123.65);
    assert.equal(gone(), 1);
  });
}

/**
 * The scenario in such an aircraft, cold and dark at EDAA, where its
 * route starts: MSFS moves it to EDBB before the avionics have power.
 */
function movedWhileWaiting(avionics) {
  return session({ avionics }, async (world) => {
    const { pilot, skyDemon, msfs, efb, cockpit } = world;
    skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
    await pilot.stand(30);
    msfs.move(EDBB);
    await pilot.stand(30);
    pilot.powerOn();
    await pilot.stand(60);

    // The route's set-up waited for the avionics' power at EDAA. At EDBB
    // it isn't done: neither the route's altitude nor its course is set
    // there.
    efb.status.told(
      "No route for this flight: your newest, EDAA-EDBB, starts 14 NM away",
    );
    const set = cockpit.keys.map(([event]) => event);
    assert.ok(!set.includes("K:AP_ALT_VAR_SET_ENGLISH"), set.join(" "));
    assert.ok(!set.includes("K:HEADING_BUG_SET"), set.join(" "));
  });
}

test("with a G1000, MSFS moves the aircraft to the route's start and on: each place sets up once, the route's start for the route", () =>
  threeStands("G1000"));

test("without a route plugin, MSFS moves the aircraft to the route's start and on: each place sets up once, the route's start for the route", () =>
  threeStands(null));

test("with a G1000, moved away from the route's start before the avionics have power: the route isn't set up at the other airport", () =>
  movedWhileWaiting("G1000"));

test("without a route plugin, moved away from the route's start before the avionics have power: the route isn't set up at the other airport", () =>
  movedWhileWaiting(null));
