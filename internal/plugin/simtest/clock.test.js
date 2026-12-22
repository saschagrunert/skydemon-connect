// A pilot who sets the sim's time of day while flying, e.g. to see the
// sunset or back to daylight: the flight took as long as it took, and
// the route counts as before.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { session } = require("./world.js");
const { EDAA, EDBB, EDCC, route } = require("./places.js");
const { along } = require("./sim.js");

const HOUR_S = 3600;

/** The seconds from one time of day to another, over midnight too. */
const span = (from, to) =>
  Math.round((to - from + 24 * HOUR_S) % (24 * HOUR_S));

/**
 * Flies from EDAA to EDBB, the clock set on by set seconds once in the
 * air and once more on the stand, before the engine stops: { times,
 * passed, now }, the block times, when each of the route's points was
 * passed, and the sim's UTC at the end.
 */
async function flown(set) {
  let result = null;
  await session({ avionics: null }, async (world) => {
    const { pilot, skyDemon, msfs, efb } = world;
    skyDemon.save(route(EDAA, EDBB), { ago: 7200 });
    await pilot.prepare();
    await pilot.depart(EDBB);
    // Past the route's reporting point halfway, then the clock.
    await pilot.flyTo(along(EDAA, 90, 9));
    msfs.setClock(set);
    await pilot.arrive(EDBB);
    msfs.setClock(set);
    await pilot.shutDown();
    result = {
      times: efb.times(),
      passed: efb.passed(),
      now: world.clock.zulu(),
    };
  });
  return result;
}

test("the block times and the pilot log's move with the sim's clock as the pilot sets it in flight", async () => {
  const names = ["engineStart", "offBlocks", "takeoff", "landing", "onBlocks"];
  const as = (f) => ({
    ago: names.map((name) => span(f.times[name], f.now)),
    passed: f.passed.map((at) => span(at, f.now)),
  });
  const plain = await flown(0);
  assert.equal(plain.passed.length, 3);
  assert.ok(plain.passed.every((at) => at !== null));
  for (const set of [-HOUR_S, 5 * HOUR_S, -60, 13 * HOUR_S]) {
    const f = await flown(set);
    // As long ago as in the flight whose clock nobody set.
    assert.deepEqual(as(f), as(plain), "set by " + set + " s");
  }
});

// A stop of 20 s with the engine running, the clock set meanwhile, is no
// stand of two minutes, after which a takeoff begins the next flight.
for (const set of [-HOUR_S, HOUR_S]) {
  test(
    "with a G1000, a short stop after a landing stays one with the sim's clock set by " +
      set +
      " s meanwhile: the route stays",
    () =>
      session({ avionics: "G1000" }, async (world) => {
        const { pilot, skyDemon, msfs, avionics: g1000, efb } = world;
        skyDemon.save(route(EDAA, EDAA), { ago: 7200 });
        await pilot.prepare();
        await pilot.depart(EDBB);
        await pilot.flyTo(EDBB);
        await pilot.land();
        await pilot.stand(10);
        msfs.setClock(set);
        await pilot.stand(10);
        await pilot.depart(EDAA);
        await pilot.flyTo(along(EDBB, 270, 6));

        efb.log.never("a new flight");
        g1000.log.never("a new flight");
        efb.flight.never(/./);
      }),
  );
}

// The cockpit set-up waits for the avionics' power on a cold and dark
// aircraft, and, for the next route, for the engine to stop after the
// landing: the clock set while it waits neither starts it nor holds it up.
for (const avionics of ["G1000", null]) {
  test(
    "the sim's clock set while the cockpit set-up waits, " +
      (avionics ? "with a G1000" : "without a route plugin") +
      ": it sets up once at each stand, as it would have",
    async () => {
      for (const set of [-HOUR_S, 13 * HOUR_S]) {
        await session({ avionics }, async (world) => {
          const { pilot, skyDemon, msfs, cockpit } = world;
          const heading = () => cockpit.read("AUTOPILOT HEADING LOCK DIR:1");
          skyDemon.save(route(EDAA, EDBB), { ago: 7200 });
          await pilot.stand(15);
          msfs.setClock(set);
          await pilot.stand(60);
          assert.deepEqual(cockpit.keys, []);
          pilot.powerOn();
          await pilot.stand(30);
          assert.equal(heading(), 78, "set by " + set + " s");

          await pilot.depart(EDBB);
          skyDemon.save(route(EDBB, EDCC));
          await pilot.arrive(EDBB);
          const keys = cockpit.keys.length;
          msfs.setClock(set);
          await pilot.stand(60);
          assert.equal(cockpit.keys.length, keys);
          assert.equal(heading(), 78);
          await pilot.shutDown();
          assert.equal(heading(), 303, "set by " + set + " s");
        });
      }
    },
  );
}
