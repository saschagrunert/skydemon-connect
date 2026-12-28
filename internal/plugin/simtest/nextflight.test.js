// After a landing without a next route, the engine's stop leaves the
// radios and the altimeter as the pilot has them: the cockpit set-up waits
// for the next flight, until a route is saved from there, the avionics are
// turned on again, or the pilot taps the EFB app's button.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { session } = require("./world.js");
const { EDAA, EDBB, EDCC, route } = require("./places.js");
const { along } = require("./sim.js");

const COM1 = "COM ACTIVE FREQUENCY:1";
const COM2 = "COM ACTIVE FREQUENCY:2";
const QNH = "KOHLSMAN SETTING MB:1";
const ALTITUDE = "AUTOPILOT ALTITUDE LOCK VAR:1";
const BUS = "ELECTRICAL AVIONICS BUS VOLTAGE";
const MAIN = "ELECTRICAL MAIN BUS VOLTAGE";

// What the pilot tuned and set by hand on the way in, and what the
// airport's set-up then sets at EDBB and EDAA, by the pressure the sim has
// by then, see laterQnh.
const TUNED = { [COM1]: 122.775, [COM2]: 119.05, [QNH]: 1009 };
const AT_EDBB = { [COM1]: 122.5, [COM2]: 121.5, [QNH]: 1021 };
const AT_EDAA = { [COM1]: 121.9, [COM2]: 123.13, [QNH]: 1021 };

const WAITS = "Cockpit set-up waits for the next flight";
const OFF_AND_ON =
  "Save its route in SkyDemon, or turn the avionics off and on";
const ON = "Save its route in SkyDemon, or turn the avionics on";
const NOTE = "cockpit set-up: nothing set after the landing, ";
const AGAIN =
  "cockpit set-up for EDBB, without a route: after the landing, the avionics on again";
const TOOK_OFF =
  "cockpit set-up for EDAA, without a route: after the landing, your newest route starts where the aircraft took off";

const PANELS = [null, "G1000", "G3000", "G3X Touch"];

const whose = (name) => (name ? "with a " + name : "without a route plugin");

/** The log of the script that sets the cockpit up. */
const logOf = ({ avionics, efb }) => (avionics || efb).log;

/** How many of the lines of that log have text. */
const lines = (world, text) =>
  logOf(world).texts.filter((line) => line.text.includes(text)).length;

/** What the aircraft holds of want now. */
const read = ({ cockpit }, want) =>
  Object.fromEntries(
    Object.keys(want).map((name) => [name, cockpit.read(name)]),
  );

/** Stands for sec seconds, in each of which the aircraft holds want. */
async function holds(world, sec, want) {
  for (let s = 1; s <= sec; s++) {
    await world.pilot.stand(1);
    assert.deepEqual(read(world, want), want, "after " + s + " s");
  }
}

/** What the page's card Cockpit says, but for whose set-up it is. */
const said = (page) => [
  page.said("setupHead").replace(/^The .*?: /, ""),
  page.said("setupNot"),
];

/**
 * Flies from EDAA to to with newest, or no route saved, where it has the
 * radios and the altimeter as TUNED once parked, the engine running. next
 * is a route saved meanwhile, when says at which step: "in the air" or
 * "taxiing in".
 */
async function land(world, newest, to = EDBB, next = null, when = "") {
  const { pilot, skyDemon } = world;
  if (newest) {
    skyDemon.save(newest, { ago: 3600 });
  }
  await pilot.prepare();
  await pilot.depart(EDBB);
  await pilot.flyTo(along(EDAA, 90, 6));
  if (when === "in the air") {
    skyDemon.save(next);
  }
  await pilot.flyTo(to);
  await pilot.land();
  await pilot.taxi(20);
  if (when === "taxiing in") {
    skyDemon.save(next);
  }
  await pilot.taxi(20);
  await pilot.park();
  pilot.set(TUNED);
  // Later than the landing, so that what is set tells when it was read.
  pilot.set({ "SEA LEVEL PRESSURE": 1021 });
}

for (const name of PANELS) {
  test(
    whose(name) +
      ", the engine stopped after a landing without a next route leaves the radios and the altimeter alone, and the avionics on again set them, once",
    () =>
      session({ avionics: name }, async (world) => {
        const { pilot, efb } = world;
        const page = efb.open();
        await land(world, route(EDAA, EDBB));
        await holds(world, 10, TUNED);
        pilot.stopEngine();
        await holds(world, 120, TUNED);
        assert.deepEqual(said(page), [WAITS, OFF_AND_ON]);
        assert.equal(page.said("stepsCard"), "");
        assert.equal(page.said("setupLine"), "");
        assert.equal(page.amber("statusBar"), false);
        assert.match(page.said("statusBar"), /^EDAA-EDBB flown\. /);
        assert.equal(page.shown("setUpButtons"), true);
        assert.equal(page.needed("setUp"), false);

        pilot.powerOff();
        await holds(world, 60, TUNED);
        assert.deepEqual(said(page), [WAITS, ON]);
        // Said once, however long.
        assert.equal(lines(world, NOTE), 1);
        assert.equal(lines(world, AGAIN), 0);

        // Not before their power lasted; the page says so at once.
        pilot.powerOn();
        await holds(world, 4, TUNED);
        assert.match(page.said("statusBar"), /^Avionics are starting$/);
        assert.match(page.said("setupHead"), /^Will be set/);
        await pilot.stand(20);
        assert.deepEqual(read(world, AT_EDBB), AT_EDBB);
        assert.match(said(page)[0], /^Cockpit set \d\d:\d\dZ$/);
        assert.equal(lines(world, AGAIN), 1);
        assert.match(efb.setupLines()[0], /^For EDBB, without a route: after /);

        // Once a turnaround.
        await pilot.stand(120);
        pilot.set(TUNED);
        pilot.powerOff();
        await pilot.stand(30);
        pilot.powerOn();
        await holds(world, 60, TUNED);
        assert.equal(lines(world, NOTE), 1);
      }),
  );
}

for (const name of PANELS) {
  test(
    whose(name) +
      ", back where the flight began, a next route saved from there before the engine stops has the airport set up as it does",
    async () => {
      const next = route(EDAA, EDCC);
      for (const [newest, when] of [
        [route(EDAA, EDAA), "in the air"],
        [route(EDAA, EDAA), "taxiing in"],
        [route(EDAA, EDAA), "parked"],
        [null, "taxiing in"],
        [null, "parked"],
      ]) {
        const what = (newest ? "circuits, " : "no route, ") + when;
        await session({ avionics: name }, async (world) => {
          const { pilot, skyDemon, efb } = world;
          const page = efb.open();
          await land(world, newest, EDAA, next, when);
          if (when === "parked") {
            skyDemon.save(next);
          }
          await holds(world, 10, TUNED);
          pilot.stopEngine();
          await pilot.stand(20);
          assert.deepEqual(read(world, AT_EDAA), AT_EDAA, what);
          assert.match(said(page)[0], /^Cockpit set /, what);
          assert.equal(lines(world, NOTE), 0, what);
          assert.equal(lines(world, TOOK_OFF), 1, what);
        });
      }
    },
  );

  test(
    whose(name) +
      ", back where the flight began, the route flown saved there once more sets the airport up",
    async () => {
      const loads = [{ name: "Fuel", fuel: true, amount: 90 }];
      for (const more of [{}, { loads }]) {
        await session({ avionics: name }, async (world) => {
          const { pilot, skyDemon, efb } = world;
          const page = efb.open();
          await land(world, route(EDAA, EDAA), EDAA);
          pilot.stopEngine();
          await holds(world, 60, TUNED);
          assert.deepEqual(said(page), [WAITS, OFF_AND_ON]);
          skyDemon.save(route(EDAA, EDAA, more));
          await pilot.stand(20);
          assert.deepEqual(read(world, AT_EDAA), AT_EDAA);
          assert.match(said(page)[0], /^Cockpit set /);
        });
      }
    },
  );
}

/**
 * Saves newest while the aircraft stands at its start, its avionics on,
 * where they never take it: a G1000 asks, as its flight plan has a
 * waypoint of the pilot's, and is answered with KEEP; sent by the EFB app,
 * they refuse it.
 */
async function leftOut(world, newest) {
  const { pilot, skyDemon, efb, avionics: g1000 } = world;
  if (g1000) {
    pilot.addWaypoint();
  } else {
    efb.log.expectError("refused");
    efb.log.expectError(/ not sent \(MSFS error\)$/);
    efb.refuse(true);
  }
  skyDemon.save(newest);
  await pilot.stand(30);
  if (g1000) {
    assert.match(g1000.question(), /^Load the SkyDemon route /);
    pilot.answer("KEEP");
  }
  await pilot.stand(120);
}

/** Flies a round trip from at, back to the stand, as land does. */
async function flyRound(world, at) {
  const { pilot } = world;
  await pilot.depart(EDBB);
  await pilot.flyTo(along(at, 45, 6));
  await pilot.flyTo(at);
  await pilot.land();
}

/** Taxies in and parks, the radios and the altimeter as TUNED then. */
async function parkTuned({ pilot }) {
  await pilot.taxi(40);
  await pilot.park();
  pilot.set(TUNED);
  pilot.set({ "SEA LEVEL PRESSURE": 1021 });
}

for (const name of [null, "G1000"]) {
  test(
    whose(name) +
      ", back where the flight began, a route from there that the avionics never took, saved before the flight, sets nothing up as the engine stops; the avionics on again, or saved once more, the airport",
    async () => {
      for (const again of ["the avionics on again", "saved once more"]) {
        await session({ avionics: name }, async (world) => {
          const { pilot, skyDemon, efb } = world;
          const page = efb.open();
          await pilot.prepare();
          await leftOut(world, route(EDAA, EDBB));
          await flyRound(world, EDAA);
          await parkTuned(world);
          await holds(world, 5, TUNED);
          pilot.stopEngine();
          await holds(world, 60, TUNED);
          assert.deepEqual(said(page), [WAITS, OFF_AND_ON]);
          assert.match(
            page.tells("routeLine"),
            name ? /EDAA-EDBB not loaded: you chose KEEP/ : /^Not sent /,
          );
          assert.equal(lines(world, NOTE), 1);
          if (again === "saved once more") {
            skyDemon.save(route(EDAA, EDBB));
          } else {
            pilot.powerOff();
            await holds(world, 30, TUNED);
            pilot.powerOn();
          }
          await pilot.stand(20);
          assert.deepEqual(read(world, AT_EDAA), AT_EDAA, again);
        });
      }
    },
  );

  test(
    whose(name) +
      ", nor does one saved at a later stand, after a flight from there and back",
    () =>
      session({ avionics: name }, async (world) => {
        const { pilot, efb } = world;
        const page = efb.open();
        await land(world, route(EDAA, EDBB));
        pilot.stopEngine();
        await holds(world, 60, TUNED);
        await leftOut(world, route(EDBB, EDCC));
        await flyRound(world, EDBB);
        await parkTuned(world);
        pilot.stopEngine();
        await holds(world, 60, TUNED);
        assert.deepEqual(said(page), [WAITS, OFF_AND_ON]);
        assert.equal(lines(world, NOTE), 2);
      }),
  );

  test(
    whose(name) +
      ", the next route of a plan from there, handed out after the landing, has the airport set up as the engine stops, though the avionics never took the one flown",
    () =>
      session({ avionics: name }, async (world) => {
        const { pilot, skyDemon } = world;
        await pilot.prepare();
        await leftOut(world, route(EDAA, EDAA));
        await flyRound(world, EDAA);
        // Of the same file, which was saved before the flight.
        skyDemon.save(route(EDAA, EDCC), { ago: 3600 });
        await parkTuned(world);
        await holds(world, 5, TUNED);
        pilot.stopEngine();
        await pilot.stand(20);
        assert.deepEqual(read(world, AT_EDAA), AT_EDAA);
        assert.equal(lines(world, TOOK_OFF), 1);
      }),
  );
}

for (const name of [null, "G1000"]) {
  test(
    whose(name) +
      ", the avionics off before the engine, as a pilot shuts down: set as they are on again",
    () =>
      session({ avionics: name }, async (world) => {
        const { pilot, efb } = world;
        const page = efb.open();
        await land(world, null);
        pilot.set({ [BUS]: 0, "CIRCUIT AVIONICS ON": 0 });
        await holds(world, 5, TUNED);
        pilot.stopEngine();
        pilot.powerOff();
        await holds(world, 600, TUNED);
        assert.deepEqual(said(page), [WAITS, ON]);
        pilot.powerOn();
        await pilot.stand(20);
        assert.deepEqual(read(world, AT_EDBB), AT_EDBB);
      }),
  );

  test(
    whose(name) +
      ", the avionics off and on while the engine still runs: nothing set as it stops, but once they are on again after it",
    async () => {
      // On again long before the engine stops, and right before it.
      for (const before of [60, 3]) {
        await session({ avionics: name }, async (world) => {
          const { pilot, efb } = world;
          const page = efb.open();
          await land(world, null);
          pilot.powerOff();
          await pilot.stand(2);
          pilot.powerOn();
          await holds(world, before, TUNED);
          pilot.stopEngine();
          for (let s = 0; s < 30; s++) {
            await holds(world, 1, TUNED);
            assert.equal(page.said("stepsCard"), "", s + " s");
          }
          assert.deepEqual(said(page), [WAITS, OFF_AND_ON]);
          assert.equal(lines(world, NOTE), 1);
          pilot.powerOff();
          await holds(world, 30, TUNED);
          pilot.powerOn();
          await pilot.stand(20);
          assert.deepEqual(read(world, AT_EDBB), AT_EDBB);
        });
      }
    },
  );

  test(
    whose(name) +
      ", the avionics off for a second, between two polls: set all the same",
    async () => {
      for (const after of [1, 2, 3]) {
        await session({ avionics: name }, async (world) => {
          const { pilot } = world;
          await land(world, route(EDAA, EDBB));
          pilot.stopEngine();
          await holds(world, 60 + after, TUNED);
          pilot.powerOff();
          await pilot.stand(1);
          pilot.powerOn();
          await pilot.stand(20);
          assert.deepEqual(read(world, AT_EDBB), AT_EDBB);
        });
      }
    },
  );

  test(
    whose(name) +
      ", the engine started again sets nothing, though the starter pulls the avionics' bus down",
    () =>
      session({ avionics: name }, async (world) => {
        const { pilot, efb } = world;
        await land(world, route(EDAA, EDBB));
        pilot.stopEngine();
        await holds(world, 60, TUNED);
        pilot.set({ [BUS]: 7, "CIRCUIT AVIONICS ON": 0 });
        await holds(world, 4, TUNED);
        pilot.set({ "CIRCUIT AVIONICS ON": 1 });
        pilot.startEngine();
        await holds(world, 60, TUNED);
        assert.equal(lines(world, NOTE), 1);
        // Flown, it waits for nothing any more, until the next landing.
        await pilot.depart(EDCC);
        await pilot.flyTo(along(EDBB, 330, 6));
        assert.equal(lines(world, NOTE), 1);
        assert.match(
          efb.setupState.last,
          /Cockpit not set up: the aircraft has flown$/,
        );
        await pilot.arrive(EDBB);
        pilot.stopEngine();
        await holds(world, 60, TUNED);
        assert.equal(lines(world, NOTE), 2);
        pilot.powerOff();
        await pilot.stand(30);
        pilot.powerOn();
        await pilot.stand(20);
        assert.deepEqual(read(world, AT_EDBB), AT_EDBB);
      }),
  );

  test(
    whose(name) +
      ", nor in an aircraft whose avionics show by their circuit alone, which the starter cuts",
    () =>
      session({ avionics: name }, async (world) => {
        const { pilot, sim } = world;
        // Its bus has no voltage, whatever is on.
        Object.defineProperty(sim.vars, BUS, {
          enumerable: true,
          get: () => 0,
          set: () => {},
        });
        await land(world, route(EDAA, EDBB));
        pilot.stopEngine();
        await holds(world, 60, TUNED);
        pilot.set({ [MAIN]: 8, "CIRCUIT AVIONICS ON": 0 });
        await holds(world, 3, TUNED);
        pilot.set({ "CIRCUIT AVIONICS ON": 1 });
        pilot.startEngine();
        await holds(world, 60, TUNED);
        assert.equal(lines(world, NOTE), 1);
        // Their own switch off, and on again: turned on.
        pilot.set({ "CIRCUIT AVIONICS ON": 0 });
        await holds(world, 10, TUNED);
        pilot.set({ "CIRCUIT AVIONICS ON": 1 });
        await pilot.stand(20);
        assert.deepEqual(read(world, AT_EDBB), AT_EDBB);
      }),
  );

  test(
    whose(name) +
      ", an aircraft whose avionics keep their power: a tap sets the airport up",
    () =>
      session({ avionics: name }, async (world) => {
        const { pilot } = world;
        await land(world, null);
        await holds(world, 5, TUNED);
        pilot.stopEngine();
        await holds(world, 60, TUNED);
        pilot.tapSetUp();
        await pilot.stand(20);
        assert.deepEqual(read(world, AT_EDBB), AT_EDBB);
        const tapped = "cockpit set-up for EDBB, without a route: set up with";
        assert.equal(lines(world, tapped), 1);
      }),
  );

  test(
    whose(name) +
      ", a tap whose airport the sim doesn't find at first is tried again, as any",
    async () => {
      for (const newest of [null, route(EDAA, EDBB)]) {
        await session({ avionics: name }, async (world) => {
          const { pilot, sim, efb } = world;
          await land(world, newest);
          pilot.stopEngine();
          await holds(world, 60, TUNED);
          sim.down = true;
          pilot.tapSetUp();
          const log = logOf(world);
          const failed = "the sim didn't answer the search for an airport";
          for (let s = 0; lines(world, failed) === 0; s++) {
            assert.ok(s < 20, "no search within 20 s");
            await holds(world, 1, TUNED);
          }
          sim.down = false;
          await pilot.stand(20);
          assert.deepEqual(read(world, AT_EDBB), AT_EDBB);
          assert.equal(lines(world, NOTE), 1);
          log.told(
            /cockpit set-up for EDBB, without a route: after the landing, set up with a tap at /,
          );
          assert.match(
            efb.setupLines()[0],
            /^For EDBB, without a route: after the landing, set up with a tap /,
          );
        });
      }
    },
  );

  test(
    whose(name) +
      ", the route flown deleted in SkyDemon: the avionics on again set the airport up all the same",
    () =>
      session({ avionics: name }, async (world) => {
        const { pilot, server } = world;
        await land(world, route(EDAA, EDBB));
        pilot.stopEngine();
        await holds(world, 60, TUNED);
        server.route = null;
        await holds(world, 30, TUNED);
        pilot.powerOff();
        await holds(world, 30, TUNED);
        pilot.powerOn();
        await pilot.stand(20);
        assert.deepEqual(read(world, AT_EDBB), AT_EDBB);
        assert.equal(lines(world, AGAIN), 1);
      }),
  );

  test(
    whose(name) +
      ", a route saved from there sets up at once, the avionics on again then nothing more",
    () =>
      session({ avionics: name }, async (world) => {
        const { pilot, skyDemon, cockpit } = world;
        await land(world, route(EDAA, EDBB));
        pilot.stopEngine();
        await holds(world, 60, TUNED);
        skyDemon.save(route(EDBB, EDCC, { levelFt: 4000 }));
        await pilot.stand(20);
        assert.deepEqual(read(world, AT_EDBB), AT_EDBB);
        assert.equal(cockpit.read(ALTITUDE), 4000);
        // Not while the set-up still reads again what it set.
        await pilot.stand(120);
        pilot.set(TUNED);
        pilot.powerOff();
        await pilot.stand(30);
        pilot.powerOn();
        await holds(world, 60, TUNED);
        assert.equal(lines(world, AGAIN), 0);
      }),
  );

  test(
    whose(name) +
      ", a route saved from elsewhere sets nothing up; loaded with a tap, or the avionics on again, the airport",
    async () => {
      for (const tapped of [false, true]) {
        await session({ avionics: name }, async (world) => {
          const { pilot, skyDemon, efb } = world;
          const page = efb.open();
          await land(world, route(EDAA, EDBB));
          pilot.stopEngine();
          await holds(world, 60, TUNED);
          skyDemon.save(route(EDCC, EDAA));
          await holds(world, 20, TUNED);
          assert.deepEqual(said(page), [WAITS, OFF_AND_ON]);
          assert.equal(page.said("stepsCard"), "");
          if (tapped) {
            name ? pilot.tapLoad() : pilot.tapSend();
          } else {
            pilot.powerOff();
            await pilot.stand(30);
            pilot.powerOn();
          }
          await pilot.stand(20);
          assert.deepEqual(read(world, AT_EDBB), AT_EDBB);
        });
      }
    },
  );

  test(
    whose(name) +
      ", after a circuit the route flown sets nothing up; the avionics on again, or a route saved from there, the airport",
    async () => {
      for (const saved of [false, true]) {
        await session({ avionics: name }, async (world) => {
          const { pilot, skyDemon, efb, cockpit } = world;
          const page = efb.open();
          await land(world, route(EDAA, EDAA), EDAA);
          const level = cockpit.read(ALTITUDE);
          pilot.stopEngine();
          await holds(world, 60, TUNED);
          assert.deepEqual(said(page), [WAITS, OFF_AND_ON]);
          if (saved) {
            skyDemon.save(route(EDAA, EDCC, { levelFt: 5000 }));
          } else {
            pilot.powerOff();
            await holds(world, 30, TUNED);
            pilot.powerOn();
          }
          await pilot.stand(20);
          assert.deepEqual(read(world, AT_EDAA), AT_EDAA);
          assert.equal(cockpit.read(ALTITUDE), level);
        });
      }
    },
  );

  test(
    whose(name) +
      ", the avionics off up to the next engine start: set as they are on again, the engine running",
    () =>
      session({ avionics: name }, async (world) => {
        const { pilot } = world;
        await land(world, route(EDAA, EDBB));
        pilot.stopEngine();
        pilot.powerOff();
        await holds(world, 60, TUNED);
        pilot.startEngine();
        pilot.set({ [BUS]: 0 });
        await holds(world, 60, TUNED);
        pilot.powerOn();
        await pilot.stand(20);
        assert.deepEqual(read(world, AT_EDBB), AT_EDBB);
      }),
  );

  test(
    whose(name) +
      ", what the aircraft didn't take at the start isn't said while the set-up waits for the next flight",
    () =>
      session({ avionics: name }, async (world) => {
        const { pilot, skyDemon, efb, sim } = world;
        const page = efb.open();
        const own = sim.vars[COM2];
        Object.defineProperty(sim.vars, COM2, {
          enumerable: true,
          get: () => own,
          set: () => {},
        });
        logOf(world).expectError(/COM2 .* not taken by this aircraft$/);
        if (name) {
          logOf(world).expectError(/; not taken: COM2$/);
        }
        skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
        await pilot.prepare();
        assert.equal(page.amber("statusBar"), true);
        await pilot.depart(EDBB);
        await pilot.arrive(EDBB);
        await pilot.shutDown();
        assert.deepEqual(said(page), [WAITS, OFF_AND_ON]);
        assert.equal(page.said("setupBad"), "");
        for (const part of ["statusBar", "setupHead", "setupNot"]) {
          assert.equal(page.amber(part), false, part);
        }
      }),
  );

  test(
    whose(name) +
      ", the switch off, or SkyDemon routes: nothing says that the set-up waits, nor does it set anything, until they are on",
    async () => {
      for (const which of ["switch", "routes"]) {
        await session({ avionics: name }, async (world) => {
          const { pilot, server, efb } = world;
          const page = efb.open();
          if (name && which === "routes") {
            logOf(world).expectError(/^SkyDemon routes are off: /);
          }
          const turn = (on) => {
            if (which === "switch") {
              server.cockpitSetup = on;
            } else {
              server.reason = on
                ? ""
                : "SkyDemon routes are off: tick them in Settings and restart";
            }
          };
          await land(world, null);
          pilot.stopEngine();
          await holds(world, 20, TUNED);
          assert.deepEqual(said(page), [WAITS, OFF_AND_ON]);
          turn(false);
          await holds(world, 20, TUNED);
          const off = {
            switch: "Cockpit not set up: the set-up is off",
            routes: "Off while SkyDemon routes are off",
          };
          assert.deepEqual(said(page), [off[which], ""]);
          pilot.powerOff();
          await holds(world, 20, TUNED);
          pilot.powerOn();
          await holds(world, 20, TUNED);
          turn(true);
          await pilot.stand(20);
          assert.deepEqual(read(world, AT_EDBB), AT_EDBB);
        });
      }
    },
  );

  test(
    whose(name) +
      ", moved by MSFS after the landing, the airport there sets up as at a start",
    () =>
      session({ avionics: name }, async (world) => {
        const { pilot, msfs } = world;
        await land(world, null);
        pilot.stopEngine();
        await holds(world, 60, TUNED);
        msfs.move(EDAA);
        await pilot.stand(20);
        assert.deepEqual(read(world, AT_EDAA), AT_EDAA);
        // At the flight's start, and here: said as there, not as after a
        // landing.
        assert.equal(
          lines(
            world,
            "cockpit set-up for EDAA, without a route: no SkyDemon route on this PC",
          ),
          2,
        );
      }),
  );
}

for (const name of [null, "G1000"]) {
  test(
    whose(name) +
      ", the switch off before the landing: the log doesn't say that the set-up waits until it is on",
    () =>
      session({ avionics: name }, async (world) => {
        const { pilot, server } = world;
        server.cockpitSetup = false;
        await land(world, null);
        pilot.stopEngine();
        await holds(world, 60, TUNED);
        assert.equal(lines(world, NOTE), 0);
        server.cockpitSetup = true;
        await holds(world, 60, TUNED);
        assert.equal(lines(world, NOTE), 1);
      }),
  );

  test(
    whose(name) +
      ", the page while the avionics start again: the airport's radios and QNH to come, nothing of the route flown",
    () =>
      session({ avionics: name }, async (world) => {
        const { pilot, efb, cockpit } = world;
        const page = efb.open();
        const loads = [{ name: "Fuel", fuel: true, amount: 90 }];
        await land(world, route(EDAA, EDAA, { loads }), EDAA);
        await pilot.shutDown();
        const litres = cockpit.fuelLitres();
        pilot.powerOff();
        await pilot.stand(20);
        assert.deepEqual(said(page), [WAITS, ON]);
        pilot.powerOn();
        let seen = 0;
        for (let s = 1; s <= 20; s++) {
          await pilot.stand(1);
          // Neither the fuel, which the airport's set-up doesn't load.
          const loaded = page.said("loadedLine");
          assert.doesNotMatch(loaded, /Will be loaded/, s + " s");
          if (!/^Cockpit set /.test(said(page)[0]) && s > 1) {
            assert.match(page.said("setupHead"), /^Will be set/, s + " s");
          }
          if (page.said("setupHead") === "Will be set") {
            seen++;
            assert.equal(page.said("setupValues"), "", s + " s");
            assert.equal(page.said("setupNot"), "The QNH and the COM radios");
            assert.equal(page.said("setupLine"), "", s + " s");
          }
        }
        assert.ok(seen > 0);
        assert.match(said(page)[0], /^Cockpit set /);
        assert.equal(cockpit.fuelLitres(), litres);
      }),
  );
}

test("with a G1000, a tap asks it to set up the cockpit, and the page no longer says what else would", () =>
  session({ avionics: "G1000" }, async (world) => {
    const { pilot, efb } = world;
    const page = efb.open();
    await land(world, route(EDAA, EDBB));
    pilot.stopEngine();
    await holds(world, 60, TUNED);
    pilot.tapSetUp();
    let asked = 0;
    for (let s = 1; s <= 20; s++) {
      await pilot.stand(1);
      if (page.tells("setupHead").startsWith("Asking the G1000 to set up")) {
        asked++;
        assert.equal(page.said("setupNot"), "", s + " s");
      }
    }
    assert.ok(asked > 0);
    assert.deepEqual(read(world, AT_EDBB), AT_EDBB);
  }));

for (const [answer, said_] of [
  ["KEEP", /EDBB-EDCC not loaded: you chose KEEP/],
  ["CLR", /EDBB-EDCC not loaded/],
]) {
  test(
    "with a G1000 that asked about the next route, answered with " +
      answer +
      ": the set-up waits as before, and the avionics on again set the airport up",
    () =>
      session({ avionics: "G1000" }, async (world) => {
        const { pilot, skyDemon, avionics: g1000, efb } = world;
        const page = efb.open();
        await land(world, route(EDAA, EDBB));
        pilot.stopEngine();
        await holds(world, 60, TUNED);
        pilot.addWaypoint();
        skyDemon.save(route(EDBB, EDCC));
        await holds(world, 20, TUNED);
        assert.match(g1000.question(), /^Load the SkyDemon route EDBB-EDCC/);
        pilot.answer(answer);
        await holds(world, 30, TUNED);
        assert.match(page.tells("routeLine"), said_);
        assert.deepEqual(said(page), [WAITS, OFF_AND_ON]);
        assert.equal(lines(world, NOTE), 1);
        pilot.powerOff();
        await holds(world, 30, TUNED);
        pilot.powerOn();
        await pilot.stand(20);
        assert.deepEqual(read(world, AT_EDBB), AT_EDBB);
      }),
  );
}

for (const [name, answer] of [
  ["G1000", "KEEP"],
  ["G1000", "CLR"],
  ["G3000", "KEEP"],
  ["G3X Touch", "KEEP"],
]) {
  test(
    whose(name) +
      " that asked about a next route saved before the engine stopped, answered with " +
      answer +
      " after it: the set-up waits, and the avionics on again set the airport up",
    () =>
      session({ avionics: name }, async (world) => {
        const { pilot, skyDemon, avionics, efb } = world;
        const page = efb.open();
        await land(world, route(EDAA, EDBB));
        pilot.addWaypoint();
        skyDemon.save(route(EDBB, EDCC));
        await holds(world, 10, TUNED);
        pilot.stopEngine();
        await holds(world, 60, TUNED);
        assert.match(avionics.question(), /^Load the SkyDemon route EDBB-EDCC/);
        // Not while the avionics still ask.
        assert.equal(lines(world, NOTE), 0);
        pilot.answer(answer);
        await holds(world, 30, TUNED);
        assert.match(page.tells("routeLine"), /EDBB-EDCC not loaded/);
        assert.deepEqual(said(page), [WAITS, OFF_AND_ON]);
        assert.equal(lines(world, NOTE), 1);
        pilot.powerOff();
        await holds(world, 30, TUNED);
        pilot.powerOn();
        await pilot.stand(20);
        assert.deepEqual(read(world, AT_EDBB), AT_EDBB);
        assert.equal(lines(world, AGAIN), 1);
      }),
  );
}

for (const [name, answer] of [
  ["G1000", "KEEP"],
  ["G1000", "CLR"],
  ["G1000", null],
  ["G3000", "KEEP"],
  ["G3X Touch", "KEEP"],
]) {
  test(
    whose(name) +
      " that asked about the next route, and then about a newer one from elsewhere, " +
      (answer ? "answered with " + answer : "not answered") +
      ": the set-up waits, and the avionics on again set the airport up",
    () =>
      session({ avionics: name }, async (world) => {
        const { pilot, skyDemon, avionics, efb } = world;
        const page = efb.open();
        await land(world, route(EDAA, EDBB));
        pilot.addWaypoint();
        skyDemon.save(route(EDBB, EDCC));
        await holds(world, 10, TUNED);
        pilot.stopEngine();
        await holds(world, 60, TUNED);
        assert.match(avionics.question(), /^Load the SkyDemon route EDBB-EDCC/);
        skyDemon.save(route(EDCC, EDAA));
        await holds(world, 10, TUNED);
        assert.match(avionics.question(), /^Load the SkyDemon route EDCC-EDAA/);
        if (answer) {
          pilot.answer(answer);
        }
        await holds(world, 30, TUNED);
        assert.deepEqual(said(page), [WAITS, OFF_AND_ON]);
        assert.equal(lines(world, NOTE), 1);
        pilot.powerOff();
        await holds(world, 30, TUNED);
        pilot.powerOn();
        await pilot.stand(20);
        assert.deepEqual(read(world, AT_EDBB), AT_EDBB);
        assert.equal(lines(world, AGAIN), 1);
        assert.match(said(page)[0], /^Cockpit set /);
        assert.notDeepEqual(avionics.flightPlan(), ["EDCC", "VRP01", "EDAA"]);
      }),
  );
}

for (const name of ["G1000", "G3000", "G3X Touch"]) {
  for (const how of ["LOAD", "a tap on Load"]) {
    test(
      whose(name) +
        " that asked about the next route, a newer one from elsewhere loaded with " +
        how +
        ": the airport where the aircraft stands sets up first",
      () =>
        session({ avionics: name }, async (world) => {
          const { pilot, skyDemon, avionics, efb } = world;
          const page = efb.open();
          await land(world, route(EDAA, EDBB));
          pilot.addWaypoint();
          skyDemon.save(route(EDBB, EDCC));
          await holds(world, 10, TUNED);
          pilot.stopEngine();
          await holds(world, 60, TUNED);
          skyDemon.save(route(EDCC, EDAA));
          await holds(world, 10, TUNED);
          assert.match(avionics.question(), /^Load the SkyDemon route EDCC-/);
          if (how === "LOAD") {
            pilot.answer("LOAD");
          } else {
            pilot.tapLoad();
            await pilot.stand(5);
            pilot.answer("LOAD");
          }
          await pilot.stand(20);
          assert.deepEqual(avionics.flightPlan(), ["EDCC", "VRP01", "EDAA"]);
          assert.deepEqual(read(world, AT_EDBB), AT_EDBB);
          assert.match(said(page)[0], /^Cockpit set /);
          assert.equal(
            lines(
              world,
              "cockpit set-up for EDBB, without a route: after the landing, your newest route starts ",
            ),
            1,
          );
        }),
    );
  }
}

test("with a G1000 that asks about the next route, nothing says that the set-up waits for its route", () =>
  session({ avionics: "G1000" }, async (world) => {
    const { pilot, skyDemon, avionics: g1000, efb } = world;
    const page = efb.open();
    await land(world, route(EDAA, EDBB));
    pilot.stopEngine();
    await holds(world, 60, TUNED);
    pilot.addWaypoint();
    skyDemon.save(route(EDBB, EDCC));
    await holds(world, 20, TUNED);
    assert.match(g1000.question(), /^Load the SkyDemon route EDBB-EDCC/);
    assert.doesNotMatch(page.said("setupHead"), /waits for the next flight/);
    pilot.answer("LOAD");
    await pilot.stand(30);
    assert.deepEqual(read(world, AT_EDBB), AT_EDBB);
  }));
