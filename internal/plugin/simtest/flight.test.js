// A flight from one airport to another with one route, as most flights
// are: with a G1000, whose route plugin loads the routes, and without a
// route plugin, where the EFB app sends them.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { session } = require("./world.js");
const { EDAA, EDBB, EDCC, route } = require("./places.js");

test("with a G1000, the route loads by itself at its start, and the airport sets up alone at its destination as the avionics are on again", () =>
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
      "Cockpit set: ALT 3000, HDG/CRS 078, QNH 1013, COM GND/ATIS, XPDR 7000",
    );
    assert.equal(cockpit.read("COM ACTIVE FREQUENCY:1"), 121.9);
    // The EFB app's page tells of the G1000's doing, and has no Send to
    // avionics.
    efb.status.told(/^The G1000: EDAA-EDBB loaded$/);
    efb.setupState.told(/^The G1000: /);
    // The session starts at 00:00Z.
    efb.setup.told(/^The G1000: Cockpit set 00:00Z: ALT 3000, HDG\/CRS 078/);
    assert.equal(efb.canSend(), false);

    const full = world.sim.fuel();
    await pilot.depart(EDBB);
    assert.equal(efb.flown(), null);
    await pilot.arrive(EDBB);
    await pilot.shutDown();

    // The flight is summed up, as one of the route: with nothing planned,
    // as the route has no aircraft.
    const flown = efb.flown();
    assert.equal(flown.planned.sec, null);
    assert.equal(flown.planned.fuel, null);
    const used = full - world.sim.fuel();
    // As the page shows it, to 0.1 L.
    assert.ok(Math.abs(flown.fuelGal - used) < 0.03, flown.fuelGal);

    // At EDBB the route just flown is no route for the next flight. Both
    // say what is next, not to load it again. As the route starts
    // elsewhere, nothing sets up, until the avionics are on again: the
    // airport alone.
    g1000.mfd.told("EDAA-EDBB flown. Next: save a route in SkyDemon");
    efb.status.told(
      "EDAA-EDBB flown. For the next flight, save its route in SkyDemon",
    );
    g1000.mfd.never(/No route for this flight/);
    efb.status.never(/^No route for this flight/);
    g1000.log.told(
      /^cockpit set-up: nothing set after the landing, your newest route starts 14 NM away; /,
    );
    assert.equal(cockpit.read("COM ACTIVE FREQUENCY:1"), 121.9);
    await pilot.powerAgain();
    g1000.log.told(
      "cockpit set-up for EDBB, without a route: after the landing, the avionics on again",
    );
    g1000.mfd.told("Cockpit set: QNH 1013, COM UNICOM/GUARD");
    assert.equal(cockpit.read("COM ACTIVE FREQUENCY:1"), 122.5);
    assert.equal(g1000.loads, 1);
    assert.deepEqual(efb.sent, []);
    // The page tells it at its own time, twelve minutes after the first.
    efb.setup.told("The G1000: Cockpit set 00:12Z: QNH 1013, COM UNICOM/GUARD");
  }));

// A radio that puts back a frequency of its own right after the cockpit
// set-up set it, as a GTN booting does: read back as changed meanwhile,
// set again at the read again 10 s later and taken then, which changes
// what the MFD says. It is the same set-up, read again: the page keeps
// its time.
test("with a G1000, a frequency the radio put back is set again: the page keeps the set-up's time", () =>
  session({ avionics: "G1000" }, async (world) => {
    const { pilot, skyDemon, avionics: g1000, efb, cockpit } = world;
    skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
    await pilot.stand(30);
    pilot.powerOn();
    await putBack(world, "COM ACTIVE FREQUENCY:1", 121.9, 124);
    await pilot.stand(30);
    g1000.mfd.told(
      "Cockpit set: ALT 3000, HDG/CRS 078, QNH 1013, COM ATIS, XPDR 7000",
    );
    efb.setup.told(/^The G1000: Cockpit set 00:00Z: .*, COM ATIS, XPDR 7000$/);

    // A minute later, the clock past 00:01Z.
    await pilot.stand(60);
    g1000.mfd.told(
      "Cockpit set: ALT 3000, HDG/CRS 078, QNH 1013, COM GND/ATIS, XPDR 7000",
    );
    assert.equal(cockpit.read("COM ACTIVE FREQUENCY:1"), 121.9);
    efb.setup.told(
      /^The G1000: Cockpit set 00:00Z: .*, COM GND\/ATIS, XPDR 7000$/,
    );
    assert.equal(efb.setup.count(/^The G1000: Cockpit set 00:00Z: /), 2);
    assert.equal(efb.setup.count(/^The G1000: Cockpit set /), 2);
  }));

// An aircraft whose COM2 never takes a frequency: each cockpit set-up
// says so. At the destination, the airport sets up alone as the avionics
// are on again, and the route on, saved right after, sets up soon after,
// within the two minutes in which the first may be read again: the page
// tells it at its own time.
test("with a G1000 whose COM2 takes no frequency, a route saved after the landing is set up at its own time", () =>
  session({ avionics: "G1000" }, async (world) => {
    const { pilot, skyDemon, avionics: g1000, efb } = world;
    const vars = world.sim.vars;
    const held = vars["COM ACTIVE FREQUENCY:2"];
    Object.defineProperty(vars, "COM ACTIVE FREQUENCY:2", {
      enumerable: true,
      get: () => held,
      set: () => {},
    });
    g1000.log.expectError(
      /^cockpit set-up: COM2 .* not taken by this aircraft$/,
    );
    g1000.log.expectError(/; not taken: COM2$/);
    skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
    await pilot.prepare();
    await pilot.depart(EDBB);
    await pilot.arrive(EDBB);
    await pilot.shutDown();
    await pilot.powerAgain();
    g1000.mfd.told("Cockpit set: QNH 1013, COM UNICOM; not taken: COM2");
    efb.setup.told(
      "The G1000: Cockpit set 00:12Z: QNH 1013, COM UNICOM; not taken: COM2",
    );

    await pilot.stand(5);
    skyDemon.save(route(EDBB, EDCC));
    await pilot.stand(60);
    g1000.mfd.told(
      "Cockpit set: ALT 3000, HDG/CRS 303, QNH 1013, COM UNICOM; not taken: COM2",
    );
    efb.setup.told(
      "The G1000: Cockpit set 00:13Z: ALT 3000, HDG/CRS 303, QNH 1013, COM UNICOM; not taken: COM2",
    );
  }));

test("without a route plugin, the EFB app sends the route at its start, and the airport sets up alone at its destination as the avionics are on again", () =>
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
      "EDAA-EDBB flown. For the next flight, save its route in SkyDemon",
    );
    efb.log.told(
      /^cockpit set-up: nothing set after the landing, your newest route starts 14 NM away; /,
    );
    assert.equal(cockpit.read("COM ACTIVE FREQUENCY:1"), 121.9);
    await pilot.powerAgain();
    efb.log.told(
      "cockpit set-up for EDBB, without a route: after the landing, the avionics on again",
    );
    efb.log.never("starts where the aircraft took off");
    efb.setup.told(/^Cockpit set \d\d:\d\dZ: QNH 1013, COM UNICOM\/GUARD$/);
    assert.equal(cockpit.read("COM ACTIVE FREQUENCY:1"), 122.5);
    assert.deepEqual(efb.sent, ["EDAA VRP01 EDBB"]);
  }));

/**
 * Has the aircraft put back held in the SimVar name right after the
 * cockpit set-up set it to want, as a radio booting does, within a
 * minute.
 */
async function putBack(world, name, want, held) {
  for (let i = 0; i < 600; i++) {
    await world.run(0.1);
    if (world.sim.vars[name] === want) {
      world.sim.vars[name] = held;
      world.note("aircraft", "put back " + name + " " + held);
      return;
    }
  }
  throw new Error("the cockpit set-up didn't set " + name + " to " + want);
}
