// A flight from one airport to another with one route, as most flights
// are: with a G1000, whose route plugin loads the routes, and without a
// route plugin, where the EFB app sends them.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { session } = require("./world.js");
const { EDAA, EDBB, route } = require("./places.js");

test("with a G1000, the route loads by itself at its start, and the airport sets up alone at its destination", () =>
  session({ avionics: "G1000" }, async (world) => {
    const { pilot, skyDemon, avionics: g1000, efb, cockpit } = world;
    skyDemon.save(route(EDAA, EDBB), { ago: 3600 });

    // Cold and dark at EDAA: the G1000 loads the route by itself, and
    // nothing is set in the cockpit yet.
    await pilot.stand(30);
    g1000.mfd.told("EDAA-EDBB loaded");
    assert.deepEqual(g1000.flightPlan(), ["EDAA", "VRP01", "EDBB"]);
    assert.equal(cockpit.keys.length, 0);

    // The cockpit is set up once the avionics have power: the heading
    // bug to the first leg's magnetic course, 081° true with a variation
    // of 3° east.
    pilot.powerOn();
    await pilot.stand(30);
    g1000.mfd.told(
      "Cockpit set: ALT 3000, HDG/CRS 078, QNH 1013, COM GND/ATIS",
    );
    assert.equal(cockpit.read("COM ACTIVE FREQUENCY:1"), 121.9);
    // The EFB app's page tells of the G1000's doing, and has no Send to
    // avionics.
    efb.status.told(/^The G1000 loads /);
    efb.setupState.told(/^The G1000: /);
    efb.setup.told(
      /^The G1000: Cockpit set \d\d:\d\dZ: ALT 3000, HDG\/CRS 078/,
    );
    assert.equal(efb.canSend(), false);

    await pilot.depart(EDBB);
    await pilot.arrive(EDBB);
    await pilot.shutDown();

    // At EDBB the route just flown is no route for the next flight. Both
    // say so, and the airport sets up alone, as the route starts
    // elsewhere.
    g1000.mfd.told("No route for this flight: EDAA-EDBB starts 14 NM away");
    efb.status.told(
      "No route for this flight: your newest, EDAA-EDBB, starts 14 NM away",
    );
    g1000.log.told(
      "cockpit set-up for EDBB, without a route: your newest route starts 14 NM away",
    );
    g1000.mfd.told("Cockpit set: QNH 1013, COM UNICOM/GUARD");
    assert.equal(cockpit.read("COM ACTIVE FREQUENCY:1"), 122.5);
    assert.equal(g1000.loads, 1);
    assert.deepEqual(efb.sent, []);
  }));

test("without a route plugin, the EFB app sends the route at its start, and the airport sets up alone at its destination", () =>
  session({ avionics: null }, async (world) => {
    const { pilot, skyDemon, efb, cockpit } = world;
    skyDemon.save(route(EDAA, EDBB), { ago: 3600 });

    // Cold and dark, the route is sent, and nothing is set in the cockpit
    // until the avionics have power.
    await pilot.stand(30);
    efb.status.told(/^Handed to the avionics at \d\d:\d\dZ$/);
    efb.notifications.told("EDAA-EDBB handed to the avionics");
    assert.deepEqual(efb.sent, ["EDAA VRP01 EDBB"]);
    assert.equal(cockpit.keys.length, 0);
    pilot.powerOn();
    await pilot.stand(30);
    efb.setup.told(/^Cockpit set \d\d:\d\dZ: ALT 3000, HDG\/CRS 078/);
    assert.equal(cockpit.read("COM ACTIVE FREQUENCY:1"), 121.9);
    // The page lists what the set-up did.
    assert.ok(
      efb.setupLines().some((line) => line.startsWith("COM1 Ground 121.900")),
      efb.setupLines().join("\n"),
    );

    await pilot.depart(EDBB);
    await pilot.arrive(EDBB);
    await pilot.shutDown();

    // The reason is that the route starts elsewhere: not that it starts
    // where the aircraft took off, which is the reason back at EDAA only.
    efb.status.told(
      "No route for this flight: your newest, EDAA-EDBB, starts 14 NM away",
    );
    efb.log.told(
      "cockpit set-up for EDBB, without a route: your newest route starts 14 NM away",
    );
    efb.log.never("starts where the aircraft took off");
    efb.setup.told(/^Cockpit set \d\d:\d\dZ: QNH 1013, COM UNICOM\/GUARD$/);
    assert.equal(cockpit.read("COM ACTIVE FREQUENCY:1"), 122.5);
    assert.deepEqual(efb.sent, ["EDAA VRP01 EDBB"]);
  }));
