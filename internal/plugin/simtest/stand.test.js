// A long stand on blocks with the engine running after a landing, then a
// takeoff: after two minutes of it, the takeoff starts a new flight, for
// which the route just flown doesn't count. The EFB app and the route
// plugin each watch the aircraft for it, every second.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { session } = require("./world.js");
const { EDAA, EDBB, route } = require("./places.js");

// What both scripts log as such a takeoff starts a new flight.
const NEW_FLIGHT =
  "taken off after a stand on blocks with the engine running, a new flight";

/**
 * Flies the route from EDAA to EDBB, to the stand there, the engine
 * running.
 */
async function flyToEdbb({ pilot, skyDemon }) {
  skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
  await pilot.prepare();
  await pilot.depart(EDBB);
  await pilot.arrive(EDBB);
}

test("a takeoff after two minutes and ten seconds on blocks with the engine running is a new flight, for both", () =>
  session({ avionics: "G1000" }, async (world) => {
    const { pilot, avionics: g1000, efb } = world;
    await flyToEdbb(world);
    const landed = efb.times().landing;
    // The aircraft is on blocks since it parked, twenty seconds ago. It
    // stands for ten seconds more than the two minutes in all, as each
    // script may time a stand a second longer or shorter than it was.
    await pilot.stand(110);
    await pilot.depart(EDAA);
    await pilot.flyTo(EDAA);

    // Both start a new flight with the takeoff. The route flown starts
    // 13 NM from where the aircraft took off, so it doesn't count.
    g1000.log.told(NEW_FLIGHT + ": no route for it");
    efb.log.told(NEW_FLIGHT + ": no route for it");
    g1000.mfd.told("No route for this flight: EDAA-EDBB, 13 NM from takeoff");
    efb.status.told(
      "No route for this flight: your newest, EDAA-EDBB, starts 13 NM from where you took off. To use it, tap Load in the G1000",
    );
    // The EFB app's page names the new flight by where it took off, and
    // the block times on it are the new flight's.
    efb.flight.told("EDBB (no route)");
    assert.ok(efb.times().takeoff > landed);
    assert.equal(efb.times().landing, null);
  }));

test("creeps forward of 1.5 s split the stand: the takeoff after them is no new flight, for neither", () =>
  session({ avionics: "G1000" }, async (world) => {
    const { pilot, skyDemonConnect, avionics: g1000, efb } = world;
    await flyToEdbb(world);
    const tookOff = efb.times().takeoff;
    // A hundred seconds on blocks, four times, with a creep between each
    // two, as in a queue at the holding point.
    await pilot.stand(80);
    // The first creep comes right after a request of the route plugin's:
    // it once looked at the aircraft only with each.
    await skyDemonConnect.asked("G1000");
    // Each creep starts a hundred seconds after the one before, so each
    // a second later within a span of three seconds. A script that
    // looked at the aircraft only every three seconds would miss one of
    // the three, whenever it looked, and take the stands around it for
    // one of more than three minutes. A look every two seconds may see
    // all three: this doesn't tell it from one every second.
    for (let creeps = 0; creeps < 3; creeps++) {
      await pilot.creep(1.5);
      await pilot.stand(98.5);
    }
    await pilot.depart(EDAA);
    await pilot.flyTo(EDAA);

    // Neither stood for two minutes at a time: the flight goes on, with
    // its route and its block times.
    g1000.log.never(NEW_FLIGHT);
    efb.log.never(NEW_FLIGHT);
    g1000.mfd.never(/^SkyDemonConnect: No route for this flight/);
    assert.match(efb.status.last, /^The G1000: EDAA-EDBB loaded$/);
    assert.equal(efb.times().takeoff, tookOff);
  }));
