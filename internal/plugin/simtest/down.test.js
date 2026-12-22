// SkyDemonConnect quits and starts again while the aircraft stands on
// the ground, the route loaded or sent and the cockpit set up: at the
// route's start, also with a route saved meanwhile, and in a turnaround
// stand. A route goes to the avionics once, by the G1000 where it loads
// the routes, and nothing is set up again: the altimeter and the fuel
// stay as the pilot left them. Where the G1000 loads the routes, the EFB
// app's page never offers Send to avionics meanwhile, nor does its log
// say that the G1000 no longer loads them. SkyDemonConnect started only
// after the flight: the route goes to the avionics once. And down while
// the set-up waits for the avionics' power, or for a whole flight: the
// cockpit is set up all the same, and the turnaround decides as any.
//
// Which of the two scripts asks first once SkyDemonConnect is back
// depends on the moment it quits and on how long it is down: each case
// flies each moment of AFTER, one session after the other.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { session } = require("./world.js");
const { EDAA, EDBB, EDCC, route } = require("./places.js");
const { along } = require("./sim.js");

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
  { seconds: 2, page: [], mfd: [], errors: [] },
  { seconds: 4, page: [], mfd: [], errors: [] },
  {
    seconds: 10,
    page: [NO_ANSWER],
    mfd: [NO_ANSWER, BACK],
    errors: [NO_ANSWER],
  },
];

// When SkyDemonConnect quits, in seconds after the cockpit was set up,
// within the three seconds between two requests of each script.
const AFTER = [0, 1, 2];

// What the pilot sets after the set-up, which a set-up again would put
// back: the altimeter, to 1021 hPa, and, in a turnaround, the fuel, of
// the 100 L loaded down to 20 gal.
const ALTIMETER = { "KOHLSMAN SETTING MB:1": 1021 };
const FUEL = {
  "FUEL TANK LEFT MAIN QUANTITY": 10,
  "FUEL TANK RIGHT MAIN QUANTITY": 10,
};

/**
 * Defines the test of name, which flies a session in an aircraft with
 * avionics, "G1000" or null, for each moment of AFTER: fly(world, after)
 * is its scenario. A failure names the moment.
 */
function sweep(name, avionics, fly) {
  test(name, async () => {
    for (const after of AFTER) {
      try {
        await session({ avionics }, (world) => fly(world, after));
      } catch (e) {
        e.message = "quit " + after + " s after the set-up: " + e.message;
        throw e;
      }
    }
  });
}

/** Has the route plugin, if any, expect what c says it logs as errors. */
function expectErrors({ avionics }, c) {
  for (const text of c.errors) {
    if (avionics) {
      avionics.log.expectError(text);
    }
  }
}

/** Asks for what c says the pilot is told of the outage, in order. */
function toldDown({ efb, avionics }, c) {
  for (const text of c.page) {
    efb.status.told(text);
  }
  for (const text of avionics ? c.mfd : []) {
    avionics.mfd.told(text);
  }
}

/**
 * Stands for seconds, as pilot.stand does, and returns whether the EFB
 * app's page offered Send to avionics meanwhile, as looked at each half
 * second.
 */
async function standOffered(world, seconds) {
  await world.pilot.stand(0);
  let offered = false;
  for (let t = 0; t < seconds; t += 0.5) {
    await world.run(0.5);
    offered = offered || world.efb.canSend();
  }
  return offered;
}

/**
 * Has the page, where the G1000 loads the routes, never offered Send to
 * avionics since SkyDemonConnect quit, offered, nor its log said that
 * the G1000 no longer loads them: it held the route for the G1000.
 */
function heldForG1000({ efb }, offered) {
  assert.equal(offered, false, "the page offered Send to avionics");
  assert.equal(efb.log.count(/no longer loads the route/), 0);
}

/**
 * Gets the aircraft ready at EDAA with the route to EDBB, the altimeter
 * set by hand, and stands there for after seconds; then SkyDemonConnect
 * is down for c.seconds, while SkyDemon saves saved, if given, and the
 * aircraft stands for two minutes more. Returns how many key events the
 * cockpit had got before, keys, and whether the page offered Send to
 * avionics since the quit, offered.
 */
async function standDown(world, c, after, saved) {
  const { pilot, skyDemon, skyDemonConnect, cockpit } = world;
  expectErrors(world, c);
  skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
  await pilot.prepare();
  pilot.set(ALTIMETER);
  const keys = cockpit.keys.length;
  await pilot.stand(after);

  skyDemonConnect.quit();
  await pilot.stand(c.seconds);
  if (saved) {
    skyDemon.save(saved);
  }
  skyDemonConnect.start();
  const offered = await standOffered(world, 120);
  return { keys, offered };
}

/**
 * Flies from EDAA to EDBB, the route on to EDCC, with 100 L of fuel,
 * saved in flight, and stops the engine there: the turnaround sends or
 * loads that route, and sets up the cockpit for it. Then the pilot sets
 * the altimeter and the fuel, and a minute and after seconds after the
 * engine stop SkyDemonConnect is down for c.seconds; the aircraft stands
 * for two minutes more. Returns how many key events the cockpit had got
 * before, and its fuel then, in litres, and whether the page offered
 * Send to avionics since the quit, offered.
 */
async function turnaroundDown(world, c, after) {
  const { pilot, skyDemon, skyDemonConnect, cockpit, avionics } = world;
  expectErrors(world, c);
  skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
  await pilot.prepare();
  await pilot.depart(EDBB);
  await pilot.flyTo(along(EDAA, 90, 6));
  skyDemon.save(
    route(EDBB, EDCC, { loads: [{ name: "Fuel", fuel: true, amount: 100 }] }),
  );
  await pilot.flyTo(along(EDAA, 90, 8));
  if (avionics) {
    pilot.answer("CLR");
  }
  await pilot.arrive(EDBB);
  // After the set-up's read again 10 s later, which would take the
  // pilot's altimeter for one the aircraft put back.
  await pilot.shutDown(20);
  pilot.set(ALTIMETER);
  pilot.set(FUEL);
  await pilot.stand(10);
  const keys = cockpit.keys.length;
  const litres = cockpit.fuelLitres();
  await pilot.stand(30 + after);

  skyDemonConnect.quit();
  await pilot.stand(c.seconds);
  skyDemonConnect.start();
  const offered = await standOffered(world, 120);
  return { keys, litres, offered };
}

for (const c of CASES) {
  const down = "SkyDemonConnect down for " + c.seconds + " s ";

  sweep(
    down + "after the set-up, with a G1000: nothing goes out again",
    "G1000",
    async (world, after) => {
      const { avionics: g1000, efb, cockpit } = world;
      const { keys, offered } = await standDown(world, c, after);

      toldDown(world, c);
      heldForG1000(world, offered);
      // What the page says last is what it said before, that the G1000
      // loaded the route, without Send to avionics.
      assert.match(efb.status.last, /^The G1000: EDAA-ED\w\w loaded$/);
      assert.equal(efb.canSend(), false);
      assert.equal(g1000.loads, 1);
      assert.deepEqual(efb.sent, []);
      assert.equal(cockpit.keys.length, keys);
      assert.equal(cockpit.read("KOHLSMAN SETTING MB:1"), 1021);
    },
  );

  sweep(
    down + "after the set-up, without a route plugin: nothing goes out again",
    null,
    async (world, after) => {
      const { efb, cockpit } = world;
      const { keys } = await standDown(world, c, after);

      toldDown(world, c);
      assert.match(efb.status.last, /^Handed to the avionics at \d\d:\d\dZ$/);
      assert.deepEqual(efb.sent, ["EDAA VRP01 EDBB"]);
      assert.equal(cockpit.keys.length, keys);
      assert.equal(cockpit.read("KOHLSMAN SETTING MB:1"), 1021);
    },
  );

  // The first answer after the start doesn't say yet that the G1000
  // loads the routes, where the EFB app asks before the G1000 does: it
  // waits for the G1000, and sends nothing.
  sweep(
    down +
      "at the stand, a route saved meanwhile, with a G1000: it loads once, and the EFB app sends nothing",
    "G1000",
    async (world, after) => {
      const { avionics: g1000, efb } = world;
      const { offered } = await standDown(world, c, after, route(EDAA, EDCC));

      toldDown(world, c);
      heldForG1000(world, offered);
      g1000.mfd.told("EDAA-EDCC loaded");
      assert.match(efb.status.last, /^The G1000: EDAA-ED\w\w loaded$/);
      assert.equal(g1000.loads, 2);
      assert.deepEqual(efb.sent, []);
    },
  );

  sweep(
    down +
      "at the stand, a route saved meanwhile, without a route plugin: the EFB app sends it once",
    null,
    async (world, after) => {
      const { efb } = world;
      await standDown(world, c, after, route(EDAA, EDCC));

      toldDown(world, c);
      assert.match(efb.status.last, /^Handed to the avionics at \d\d:\d\dZ$/);
      assert.deepEqual(efb.sent, ["EDAA VRP01 EDBB", "EDAA VRP01 EDCC"]);
    },
  );

  sweep(
    down +
      "in a turnaround stand, with a G1000: nothing goes out again, the altimeter and the fuel stay",
    "G1000",
    async (world, after) => {
      const { avionics: g1000, efb, cockpit } = world;
      const { keys, litres, offered } = await turnaroundDown(world, c, after);

      toldDown(world, c);
      heldForG1000(world, offered);
      assert.match(efb.status.last, /^The G1000: EDBB-EDCC loaded$/);
      assert.equal(g1000.loads, 2);
      assert.deepEqual(efb.sent, []);
      assert.equal(cockpit.keys.length, keys);
      assert.equal(cockpit.read("KOHLSMAN SETTING MB:1"), 1021);
      assert.equal(cockpit.fuelLitres(), litres);
    },
  );

  sweep(
    down +
      "in a turnaround stand, without a route plugin: nothing goes out again, the altimeter and the fuel stay",
    null,
    async (world, after) => {
      const { efb, cockpit } = world;
      const { keys, litres } = await turnaroundDown(world, c, after);

      toldDown(world, c);
      assert.deepEqual(efb.sent, ["EDAA VRP01 EDBB", "EDBB VRP01 EDCC"]);
      assert.equal(cockpit.keys.length, keys);
      assert.equal(cockpit.read("KOHLSMAN SETTING MB:1"), 1021);
      assert.equal(cockpit.fuelLitres(), litres);
    },
  );
}

// SkyDemonConnect quits again soon after it started: the EFB app was
// answered in between, while the G1000, in told, the moments of AFTER
// where it was not, failed three requests in a row across the two, which
// its MFD tells, and waits longer to ask again.
const TWICE = [
  { up: 1, told: [0, 2] },
  { up: 2, told: [2] },
];

for (const { up, told } of TWICE) {
  sweep(
    "SkyDemonConnect down for 4 s twice, up for " +
      up +
      " s in between, a route saved meanwhile, with a G1000: it loads once, and the EFB app sends nothing",
    "G1000",
    async (world, after) => {
      const { pilot, skyDemon, skyDemonConnect, avionics: g1000, efb } = world;
      const failed = told.includes(after);
      if (failed) {
        g1000.log.expectError(NO_ANSWER);
      }
      skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
      await pilot.prepare();
      await pilot.stand(after);

      skyDemonConnect.quit();
      await pilot.stand(4);
      skyDemon.save(route(EDAA, EDCC));
      skyDemonConnect.start();
      await pilot.stand(up);
      skyDemonConnect.quit();
      await pilot.stand(4);
      skyDemonConnect.start();
      const offered = await standOffered(world, 120);

      for (const text of failed ? [NO_ANSWER, BACK] : []) {
        g1000.mfd.told(text);
      }
      heldForG1000(world, offered);
      g1000.mfd.told("EDAA-EDCC loaded");
      assert.match(efb.status.last, /^The G1000: EDAA-ED\w\w loaded$/);
      assert.equal(g1000.loads, 2);
      assert.deepEqual(efb.sent, []);
    },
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
    assert.match(efb.status.last, /^The G1000: EDAA-ED\w\w loaded$/);
    assert.equal(efb.canSend(), false);
    assert.equal(g1000.loads, 1);
    assert.deepEqual(efb.sent, []);
  }));

for (const avionics of ["G1000", null]) {
  const wearing = avionics ? "with a G1000" : "without a route plugin";

  test(
    "SkyDemonConnect quit before the avionics have power, " +
      wearing +
      ": the cockpit is set up all the same",
    () =>
      session({ avionics }, async (world) => {
        const { pilot, skyDemon, skyDemonConnect, cockpit } = world;
        expectErrors(world, { errors: [NO_ANSWER] });
        skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
        await pilot.stand(30);
        skyDemonConnect.quit();
        await pilot.stand(30);
        assert.deepEqual(cockpit.keys, []);
        pilot.powerOn();
        await pilot.stand(60);
        // The heading bug to the route's first leg's course.
        assert.equal(cockpit.read("AUTOPILOT HEADING LOCK DIR:1"), 78);
      }),
  );

  test(
    "SkyDemonConnect down for a whole flight, " +
      wearing +
      ": the next route goes to the avionics and sets up in the turnaround, taken for no move on the ground",
    () =>
      session({ avionics }, async (world) => {
        const { pilot, skyDemon, skyDemonConnect, efb, cockpit } = world;
        const g1000 = world.avionics;
        expectErrors(world, { errors: [NO_ANSWER] });
        skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
        await pilot.prepare();
        skyDemonConnect.quit();
        await pilot.depart(EDBB);
        await pilot.flyTo(along(EDAA, 90, 8));
        skyDemon.save(route(EDBB, EDCC));
        await pilot.arrive(EDBB);
        await pilot.shutDown();
        skyDemonConnect.start();
        await pilot.stand(120);
        assert.equal(g1000 ? g1000.loads : efb.sent.length, 2);
        assert.equal(cockpit.read("AUTOPILOT HEADING LOCK DIR:1"), 303);
        for (const script of g1000 ? [g1000, efb] : [efb]) {
          assert.equal(script.log.count(/moved on the ground/), 0);
        }
      }),
  );
}
