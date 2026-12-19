// SkyDemonConnect quits and starts again while the aircraft stands at
// the route's start, the route loaded or sent and the cockpit set up:
// nothing goes to the avionics again, and nothing is set up again. And
// SkyDemonConnect started only after the flight: the route goes to the
// avionics once.
//
// Each scenario flies one moment of the outage, by the times its steps
// take. Drawn of a seed, as the walks of walks.test.js, the moments would
// find more: which of the two scripts asks first once SkyDemonConnect is
// back depends on them. They aren't yet, as such a sweep fails today for
// a known reason, a restart on the ground where the EFB app asks before
// the route plugin does and takes it for gone: once that is fixed, the
// cases below can become one.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { session } = require("./world.js");
const { EDAA, EDBB, route } = require("./places.js");

const NO_ANSWER =
  "SkyDemonConnect isn't answering: start it, and tick Start with MSFS";
const BACK = "SkyDemonConnect is back: SkyDemon routes load again";

// How long SkyDemonConnect is down, in seconds, and what the pilot is
// told of it, in order: page, by the status of the EFB app's page, and
// mfd, by a G1000's MFD. errors are what the route plugin logs of it as
// an error. Ten seconds are three requests in a row without an answer,
// which both tell.
const CASES = [
  { seconds: 0, page: [], mfd: [], errors: [] },
  { seconds: 4, page: [], mfd: [], errors: [] },
  {
    seconds: 10,
    page: [NO_ANSWER],
    mfd: [NO_ANSWER, BACK],
    errors: [NO_ANSWER],
  },
];

/**
 * Gets the aircraft ready at EDAA with the route to EDBB, and stands
 * there while SkyDemonConnect is down for seconds, and for two minutes
 * more. Before, the pilot sets the altimeter by hand, to 1021 hPa, which
 * a set-up again would put back. Returns how many key events the cockpit
 * had got by then.
 */
async function standDown(world, seconds) {
  const { pilot, skyDemon, skyDemonConnect, cockpit } = world;
  skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
  await pilot.prepare();
  pilot.set({ "KOHLSMAN SETTING MB:1": 1021 });
  const keys = cockpit.keys.length;

  skyDemonConnect.quit();
  await pilot.stand(seconds);
  skyDemonConnect.start();
  await pilot.stand(120);
  return keys;
}

for (const c of CASES) {
  const down =
    "SkyDemonConnect down for " + c.seconds + " s after the set-up, ";

  test(down + "with a G1000: nothing goes out again", () =>
    session({ avionics: "G1000" }, async (world) => {
      const { avionics: g1000, efb, cockpit } = world;
      for (const text of c.errors) {
        g1000.log.expectError(text);
      }
      const keys = await standDown(world, c.seconds);

      for (const text of c.page) {
        efb.status.told(text);
      }
      for (const text of c.mfd) {
        g1000.mfd.told(text);
      }
      // What the page says last is what it said before, that the G1000
      // loads the routes, without Send to avionics. It said otherwise in
      // between: the EFB app asked first after the start, when
      // SkyDemonConnect knew of no route plugin yet, so the page said
      // "Not sent to the avionics yet" for the three seconds until the
      // route plugin had asked. That belongs to a known finding, of a
      // start where the EFB app asks before the route plugin does, and
      // isn't pinned here.
      assert.match(efb.status.last, /^The G1000 loads /);
      assert.equal(efb.canSend(), false);
      assert.equal(g1000.loads, 1);
      assert.deepEqual(efb.sent, []);
      assert.equal(cockpit.keys.length, keys);
      assert.equal(cockpit.read("KOHLSMAN SETTING MB:1"), 1021);
    }),
  );

  test(down + "without a route plugin: nothing goes out again", () =>
    session({ avionics: null }, async (world) => {
      const { efb, cockpit } = world;
      const keys = await standDown(world, c.seconds);

      for (const text of c.page) {
        efb.status.told(text);
      }
      assert.match(efb.status.last, /^Handed to the avionics at \d\d:\d\dZ$/);
      assert.deepEqual(efb.sent, ["EDAA VRP01 EDBB"]);
      assert.equal(cockpit.keys.length, keys);
      assert.equal(cockpit.read("KOHLSMAN SETTING MB:1"), 1021);
    }),
  );
}

test("SkyDemonConnect started 20 s after the flight, with a G1000: the route loads once, and the EFB app sends nothing", () =>
  session({ avionics: "G1000" }, async (world) => {
    const { pilot, skyDemon, skyDemonConnect, avionics: g1000, efb } = world;
    g1000.log.expectError(NO_ANSWER);
    skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
    skyDemonConnect.quit();
    pilot.powerOn();
    await pilot.stand(20);
    skyDemonConnect.start();
    await pilot.stand(180);

    // The EFB app is answered first, before SkyDemonConnect knows of a
    // route plugin: it waits to see whether one loads the route, and
    // leaves it to the G1000.
    g1000.mfd.told("EDAA-EDBB loaded");
    assert.match(efb.status.last, /^The G1000 loads /);
    assert.equal(efb.canSend(), false);
    assert.equal(g1000.loads, 1);
    assert.deepEqual(efb.sent, []);
  }));
