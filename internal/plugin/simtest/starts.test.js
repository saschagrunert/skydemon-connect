// A flight's start without a route for it: none is saved in SkyDemon, or
// the newest starts at another airport. Nothing goes to the avionics,
// and the airport where the aircraft stands sets up alone, once: with a
// G1000 by the route plugin, not by the EFB app too.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { session } = require("./world.js");
const { along } = require("./sim.js");
const { EDAA, EDBB, EDCC, route } = require("./places.js");

/**
 * Asserts that EDAA alone was set up in world's cockpit, its ground
 * frequency and its ATIS, by its avionics' route plugin, or without one
 * by the EFB app, and that no route went to the avionics.
 */
function airportAlone({ avionics: g1000, efb, cockpit }) {
  (g1000 || efb).log.told(/^cockpit set-up for EDAA, without a route: /);
  if (g1000) {
    g1000.mfd.told("Cockpit set: QNH 1013, COM GND/ATIS");
    assert.equal(g1000.loads, 0);
  } else {
    efb.setup.told(/^Cockpit set \d\d:\d\dZ: QNH 1013, COM GND\/ATIS$/);
  }
  assert.equal(cockpit.read("COM ACTIVE FREQUENCY:1"), 121.9);
  assert.deepEqual(efb.sent, []);
}

/**
 * The scenario in an aircraft with avionics, "G1000" or null for none
 * with a route plugin, cold and dark at EDAA: no route is saved.
 */
function noneSaved(avionics) {
  return session({ avionics }, async (world) => {
    await world.pilot.prepare();
    airportAlone(world);
  });
}

/**
 * The scenario in such an aircraft, ready to taxi at EDAA, as MSFS starts
 * a flight at a stand: the avionics on, the engine running. The newest
 * route, saved the day before, is from EDBB on to EDCC.
 */
function startsElsewhere(avionics) {
  return session({ avionics }, async (world) => {
    const { pilot, skyDemon, avionics: g1000, efb } = world;
    skyDemon.save(route(EDBB, EDCC), { ago: 86400 });
    pilot.powerOn();
    pilot.startEngine();
    await pilot.stand(60);

    // Both say that it is no route for this flight.
    if (g1000) {
      g1000.mfd.told("No route for this flight: EDBB-EDCC starts 14 NM away");
    }
    efb.status.told(
      "No route for this flight: your newest, EDBB-EDCC, starts 14 NM away" +
        (g1000 ? ". To use it, tap Load in the " + avionics : ""),
    );
    airportAlone(world);
  });
}

test("with a G1000, no route saved: the airport sets up alone", () =>
  noneSaved("G1000"));

test("without a route plugin, no route saved: the airport sets up alone", () =>
  noneSaved(null));

test("with a G1000, ready to taxi where the newest route doesn't start: no route for the flight, and the airport sets up alone", () =>
  startsElsewhere("G1000"));

test("without a route plugin, ready to taxi where the newest route doesn't start: no route for the flight, and the airport sets up alone", () =>
  startsElsewhere(null));

// A file dated ahead of the PC's clock, whose save time SkyDemonConnect
// doesn't know, see routeserver's ahead, found by a first look at the
// routes that takes a while.
for (const avionics of ["G1000", null]) {
  test(
    (avionics ? "with a G1000" : "without a route plugin") +
      ", a route from elsewhere of no known save time, found only after the first answers: no route for the flight",
    () =>
      session({ avionics }, async (world) => {
        const { pilot, skyDemon, skyDemonConnect, server, efb } = world;
        const reading = "SkyDemon's routes are still being read";
        server.reason = reading;
        if (avionics) {
          world.avionics.log.expectError(reading);
        }
        await skyDemonConnect.asked("EFB");
        skyDemon.save(route(EDBB, EDCC));
        server.route.savedAt = 0;
        await pilot.prepare();
        efb.status.told(/^No route for this flight: your newest, EDBB-EDCC, /);
        airportAlone(world);
      }),
  );
}

/**
 * The pilot taps Load in the G1000, or without a route plugin Send to
 * avionics, for the route that starts elsewhere before the airport's
 * set-up has run: it goes to the avionics, and the airport sets up all
 * the same.
 */
async function tapsBefore(world, tap) {
  const { pilot, avionics: g1000, efb, cockpit } = world;
  pilot.set({ "KOHLSMAN SETTING MB:1": 990 });
  await tap(() => (g1000 ? pilot.tapLoad() : pilot.tapSend()));
  await pilot.stand(120);
  assert.equal(cockpit.read("KOHLSMAN SETTING MB:1"), 1013);
  assert.equal(cockpit.read("COM ACTIVE FREQUENCY:1"), 121.9);
  assert.match(
    efb.setup.last,
    /^(The G1000: )?Cockpit set \d\d:\d\dZ: QNH 1013, COM /,
  );
  if (g1000) {
    assert.deepEqual(g1000.flightPlan(), ["EDBB", "VRP01", "EDCC"]);
    assert.equal(efb.status.last, "The G1000: EDBB-EDCC loaded");
  } else {
    assert.equal(efb.sent[efb.sent.length - 1], "EDBB VRP01 EDCC");
  }
}

for (const avionics of ["G1000", null]) {
  const whose = avionics ? "with a G1000" : "without a route plugin";

  test(
    whose +
      ", a route from elsewhere tapped cold and dark: the airport sets up once it has power",
    () =>
      session({ avionics }, async (world) => {
        const { pilot, skyDemon } = world;
        skyDemon.save(route(EDBB, EDCC), { ago: 86400 });
        await pilot.stand(30);
        await tapsBefore(world, async (load) => {
          load();
          await pilot.stand(10);
          pilot.powerOn();
        });
      }),
  );

  test(
    whose +
      ", a route from elsewhere tapped as the avionics boot: the airport sets up",
    () =>
      session({ avionics }, async (world) => {
        const { pilot, skyDemon } = world;
        skyDemon.save(route(EDBB, EDCC), { ago: 86400 });
        await pilot.stand(30);
        await tapsBefore(world, async (load) => {
          pilot.powerOn();
          await pilot.stand(2);
          load();
        });
      }),
  );
}

// When the EFB and the avionics load their scripts, see World, so that of
// their polls, 3 seconds apart, either comes first after what the pilot
// does, sooner or later.
const PHASES = [
  { efbAfter: 0.1, pluginAfter: 1.1 },
  { efbAfter: 0.8, pluginAfter: 0.2 },
  { efbAfter: 1.5, pluginAfter: 1.7 },
];

/**
 * A landing at EDAA from a circuit there, the route from elsewhere saved
 * before the flight, or, inFlight, in it. How many seconds after the
 * engine stopped the pilot has it loaded or sent, with choose(pilot): at,
 * less than 0 for before it stops.
 */
async function chosenAsStopped(world, inFlight, at, choose) {
  const { pilot, skyDemon } = world;
  skyDemon.save(inFlight ? route(EDAA, EDAA) : route(EDBB, EDCC), {
    ago: 86400,
  });
  await pilot.prepare();
  await pilot.depart(EDBB);
  await pilot.flyTo(along(EDAA, 90, 6));
  if (inFlight) {
    skyDemon.save(route(EDBB, EDCC));
    await pilot.flyTo(along(EDAA, 90, 8));
  }
  await pilot.arrive(EDAA);
  await tapsBefore(world, async () => {
    if (at < 0) {
      choose(pilot);
      await pilot.stand(-at);
      pilot.stopEngine();
      return;
    }
    pilot.stopEngine();
    if (at > 0) {
      await pilot.stand(at);
    }
    choose(pilot);
  });
}

// Both apps decide the turnaround with polls of their own, and hear of
// the tap or the LOAD with one before or after it: over the seconds
// around the engine's stop, whichever of them comes first.
for (const [what, avionics, inFlight, choose] of [
  ["Load in the G1000 tapped for", "G1000", false, (pilot) => pilot.tapLoad()],
  ["LOAD answered for", "G1000", true, (pilot) => pilot.answer("LOAD")],
  ["Send to avionics tapped for", null, true, (pilot) => pilot.tapSend()],
]) {
  test(
    what +
      " a route from elsewhere as the engine stops after a landing: it counts, and the airport sets up",
    async () => {
      for (const at of [-20, -1, 0, 1, 2, 3, 4, 5]) {
        for (const phase of PHASES) {
          await session(Object.assign({ avionics }, phase), (world) =>
            chosenAsStopped(world, inFlight, at, choose),
          ).catch((e) => {
            e.message = JSON.stringify({ at, ...phase }) + ": " + e.message;
            throw e;
          });
        }
      }
    },
  );
}

// A tap of the other kind while SkyDemonConnect still takes the first.
test("with a G1000, Load and Set up the cockpit now tapped in the same moment, in either order: both are done", async () => {
  for (const taps of [
    ["tapSetUp", "tapLoad"],
    ["tapLoad", "tapSetUp"],
  ]) {
    await session({ avionics: "G1000" }, async (world) => {
      const { pilot, skyDemon, avionics: g1000, efb } = world;
      skyDemon.save(route(EDBB, EDCC), { ago: 86400 });
      await pilot.prepare();
      const setUps = () =>
        g1000.log.texts.filter((l) =>
          /^cockpit set-up for EDAA, .*: set up with a tap at/.test(l.text),
        ).length;
      for (const tap of taps) {
        pilot[tap]();
      }
      await pilot.stand(30);
      assert.deepEqual(g1000.flightPlan(), ["EDBB", "VRP01", "EDCC"]);
      assert.equal(efb.status.last, "The G1000: EDBB-EDCC loaded");
      assert.equal(setUps(), 1);
    });
  }
});

/**
 * The airport's set-up waits for the avionics' power as an older route
 * from elsewhere becomes the newest, before(world) and then newest(world)
 * having made it so: the airport sets up once they have it.
 */
async function olderComes(avionics, before, newest) {
  await session({ avionics }, async (world) => {
    const { pilot, efb, cockpit } = world;
    pilot.set({ "KOHLSMAN SETTING MB:1": 990 });
    before(world);
    await pilot.stand(30);
    newest(world);
    await pilot.stand(30);
    pilot.powerOn();
    await pilot.stand(90);
    assert.equal(cockpit.read("KOHLSMAN SETTING MB:1"), 1013);
    assert.equal(cockpit.read("COM ACTIVE FREQUENCY:1"), 121.9);
    assert.match(
      efb.setup.last,
      /^(The G1000: )?Cockpit set \d\d:\d\dZ: QNH 1013, COM /,
    );
  });
}

for (const avionics of ["G1000", null]) {
  const whose = avionics ? "with a G1000" : "without a route plugin";
  const older = ({ skyDemon }) =>
    skyDemon.save(route(EDBB, EDCC), { ago: 86400 });

  test(
    whose +
      ", a file from before the flight comes cold and dark, its route from elsewhere: the airport sets up once it has power",
    () => olderComes(avionics, () => {}, older),
  );

  test(
    whose +
      ", the newest plan deleted cold and dark, the one left from elsewhere: the airport sets up once it has power",
    () =>
      olderComes(
        avionics,
        ({ skyDemon }) => skyDemon.save(route(EDCC, EDBB), { ago: 3600 }),
        older,
      ),
  );
}

for (const avionics of ["G1000", null]) {
  test(
    (avionics ? "with a G1000" : "without a route plugin") +
      ", a route saved right after the airport's own set-up: its frequencies stay while its altitude is still set in steps",
    async () => {
      const was = EDAA.facility.frequencies;
      EDAA.facility.frequencies = [
        { type: 6, freqMHz: 118.3, name: "TOWER" },
        { type: 11, freqMHz: 124.6, name: "AA INFORMATION" },
        { type: 9, freqMHz: 120.5, name: "DEPARTURE" },
      ];
      try {
        await session({ avionics }, async ({ pilot, skyDemon, cockpit }) => {
          // An autopilot that takes each key event as a step.
          const { vars } = pilot.world.sim;
          let feet = 0;
          Object.defineProperty(vars, "AUTOPILOT ALTITUDE LOCK VAR:1", {
            enumerable: true,
            get: () => feet,
            set: (v) => {
              feet += Math.max(-1000, Math.min(1000, v - feet));
            },
          });
          const standby = () => cockpit.read("COM STANDBY FREQUENCY:1");
          pilot.powerOn();
          for (let s = 0; standby() !== 124.6; s++) {
            assert.ok(s < 60, "the airport's set-up didn't run");
            await pilot.stand(1);
          }
          await pilot.stand(3);
          skyDemon.save(route(EDAA, EDBB, { vfr: false, levelFt: 12000 }));
          for (let s = 0; standby() !== 120.5; s++) {
            assert.ok(s < 10, "the route's set-up didn't run");
            await pilot.stand(1);
          }
          assert.ok(feet < 12000, "the altitude is set already");
          // Past the reads again of both.
          for (let s = 0; s < 90; s++) {
            await pilot.stand(1);
            assert.equal(standby(), 120.5, "after " + s + " s");
          }
          assert.equal(feet, 12000);
        });
      } finally {
        EDAA.facility.frequencies = was;
      }
    },
  );
}
