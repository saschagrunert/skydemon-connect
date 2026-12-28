// A power cycle of a G3000 or a G3X Touch, which empty their flight plan
// as their power goes off and close the question about a route around it:
// the route goes there again by itself where it did before, and the
// question is asked again. The G1000 does neither.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { session } = require("./world.js");
const { EDAA, EDBB, EDCC, route } = require("./places.js");
const { along } = require("./sim.js");

const STARTED = /^Cockpit set-up started/;
const ALTITUDE = "AUTOPILOT ALTITUDE LOCK VAR:1";
const COM1 = "COM ACTIVE FREQUENCY:1";
const A_B = ["EDAA", "VRP01", "EDBB"];
const A_C = ["EDAA", "VRP01", "EDCC"];
const B_C = ["EDBB", "VRP01", "EDCC"];

/** Switches the avionics off for seconds, and on again for a minute. */
async function powerCycle(pilot, seconds = 600) {
  pilot.powerOff();
  await pilot.stand(seconds);
  pilot.powerOn();
  await pilot.stand(60);
}

/** How often each script started a cockpit set-up. */
function setUps({ avionics, efb }) {
  return [avionics, efb].map(
    (who) => who.log.texts.filter((line) => STARTED.test(line.text)).length,
  );
}

for (const name of ["G3000", "G3X Touch"]) {
  const loaded = (what) => "The " + name + ": " + what + " loaded";
  const asks = (what) =>
    new RegExp("^The " + name + " asks whether to load " + what);

  test(
    "with a " +
      name +
      ", the next route loaded in the turnaround loads again once a shutdown emptied it, the cockpit set up once for it",
    () =>
      session({ avionics: name }, async (world) => {
        const { pilot, skyDemon, avionics, efb } = world;
        skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
        await pilot.prepare();
        await pilot.depart(EDBB);
        await pilot.arrive(EDBB);
        await pilot.shutDown();
        skyDemon.save(route(EDBB, EDCC));
        await pilot.stand(60);
        assert.deepEqual(avionics.flightPlan(), B_C);
        assert.equal(avionics.loads, 2);
        const ran = setUps(world);

        // Off, the plan is emptied, and loads again as cold and dark.
        pilot.powerOff();
        await pilot.stand(1);
        assert.deepEqual(avionics.flightPlan(), []);
        await pilot.stand(600);
        avionics.log.told(
          "EDBB-EDCC: loaded again, at its start: the " +
            name +
            " emptied its flight plan as its power went off",
        );
        assert.deepEqual(avionics.flightPlan(), B_C);
        pilot.powerOn();
        await pilot.stand(120);
        assert.deepEqual(avionics.flightPlan(), B_C);
        assert.equal(avionics.loads, 3);
        assert.equal(efb.status.last, loaded("EDBB-EDCC"));

        // And again with the next cycle.
        await powerCycle(pilot, 10);
        assert.deepEqual(avionics.flightPlan(), B_C);
        assert.equal(avionics.loads, 4);
        assert.deepEqual(setUps(world), ran);
        assert.deepEqual(efb.sent, []);
      }),
  );

  test(
    "with a " +
      name +
      ", the avionics switched off after the landing, as the turnaround is decided or before, the next route loads by itself in it, once, and sets up once they are on",
    async () => {
      // How long the engine is off before the avionics are, null for the
      // avionics off first.
      for (const seconds of [null, 0, 1]) {
        await session({ avionics: name }, async (world) => {
          const { pilot, skyDemon, avionics, efb } = world;
          skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
          await pilot.prepare();
          await pilot.depart(EDBB);
          await pilot.flyTo(along(EDAA, 90, 6));
          skyDemon.save(route(EDBB, EDCC));
          await world.run(10);
          pilot.answer("LOAD");
          await pilot.arrive(EDBB);
          assert.deepEqual(avionics.flightPlan(), B_C);
          assert.equal(avionics.loads, 2);
          if (seconds === null) {
            pilot.powerOff();
            await pilot.stand(30);
            assert.equal(avionics.loads, 3);
            assert.deepEqual(avionics.flightPlan(), B_C);
            assert.equal(efb.status.last, loaded("EDBB-EDCC"));
          }
          pilot.stopEngine();
          await pilot.stand(seconds || 0);
          // The engine's stop leaves the battery on.
          await powerCycle(pilot);
          assert.deepEqual(avionics.flightPlan(), B_C);
          assert.equal(efb.status.last, loaded("EDBB-EDCC"));
          assert.deepEqual(setUps(world), [2, 0]);
          assert.equal(avionics.loads, 3);
        });
      }
    },
  );

  test(
    "with a " +
      name +
      ", the next route saved after the landing, while taxiing in or at the stand, stays over the avionics switched off before the engine, and sets up once in the turnaround",
    async () => {
      for (const saved of ["taxiing in", "at the stand"]) {
        await session({ avionics: name }, async (world) => {
          const { pilot, skyDemon, avionics, efb, cockpit } = world;
          skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
          await pilot.prepare();
          await pilot.depart(EDBB);
          await pilot.flyTo(EDBB);
          await pilot.land();
          await pilot.taxi(20);
          if (saved === "taxiing in") {
            skyDemon.save(route(EDBB, EDCC, { levelFt: 4000 }));
          }
          await pilot.taxi(20);
          await pilot.park();
          if (saved === "at the stand") {
            skyDemon.save(route(EDBB, EDCC, { levelFt: 4000 }));
            await pilot.stand(20);
          }
          assert.deepEqual(avionics.flightPlan(), B_C, saved);
          assert.equal(avionics.loads, 2);

          pilot.powerOff();
          await pilot.stand(5);
          pilot.stopEngine();
          pilot.powerOff();
          await pilot.stand(600);
          assert.deepEqual(setUps(world), [1, 0]);
          pilot.powerOn();
          await pilot.stand(60);
          assert.deepEqual(avionics.flightPlan(), B_C, saved);
          assert.equal(avionics.loads, 3);
          assert.deepEqual(setUps(world), [2, 0]);
          assert.equal(cockpit.read(ALTITUDE), 4000);
          await pilot.depart(EDCC);
          assert.deepEqual(avionics.flightPlan(), B_C, saved);
          assert.equal(avionics.loads, 3);
          assert.equal(efb.status.last, loaded("EDBB-EDCC"));
          efb.status.never(/no longer loaded/);
        });
      }
    },
  );

  test(
    "with a " +
      name +
      ", the route flown back at its start isn't loaded again once a shutdown emptied it, and the page says how",
    () =>
      session({ avionics: name }, async (world) => {
        const { pilot, skyDemon, avionics, efb } = world;
        skyDemon.save(route(EDAA, EDAA), { ago: 3600 });
        await pilot.prepare();
        await pilot.depart(EDBB);
        await pilot.flyTo(along(EDAA, 45, 6));
        await pilot.arrive(EDAA);
        await pilot.shutDown();
        await powerCycle(pilot);
        assert.deepEqual(avionics.flightPlan(), []);
        assert.equal(avionics.loads, 1);
        assert.match(efb.status.last, / no longer loaded: .* tap Load in the /);
      }),
  );

  test(
    "with a " +
      name +
      ", a flight plan the pilot deleted with the power on stays deleted over a power cycle",
    () =>
      session({ avionics: name }, async ({ pilot, skyDemon, avionics }) => {
        skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
        await pilot.prepare();
        pilot.deletePlan();
        await pilot.stand(30);
        await powerCycle(pilot);
        assert.deepEqual(avionics.flightPlan(), []);
        assert.equal(avionics.loads, 1);
      }),
  );

  test(
    "with a " +
      name +
      ", a route answered with KEEP stays out over a power cycle, and one left unanswered is asked about again",
    () =>
      session({ avionics: name }, async (world) => {
        const { pilot, skyDemon, avionics, efb } = world;
        skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
        await pilot.prepare();
        await pilot.depart(EDBB);
        await pilot.flyTo(along(EDAA, 90, 6));
        skyDemon.save(route(EDBB, EDCC));
        await pilot.world.run(10);
        pilot.answer("KEEP");
        await pilot.arrive(EDBB);
        await pilot.shutDown();
        assert.match(efb.status.last, asks("EDBB-EDCC"));
        // The question of the turnaround, left open.
        await powerCycle(pilot);
        assert.match(avionics.question(), /^Load the SkyDemon route EDBB-EDCC/);
        assert.match(efb.status.last, asks("EDBB-EDCC"));
        assert.equal(efb.status.count(/you chose KEEP/), 1);
        assert.equal(avionics.loads, 1);
        pilot.answer("KEEP");
        await pilot.stand(10);
        await powerCycle(pilot);
        assert.equal(avionics.question(), "");
        assert.match(efb.status.last, /^EDBB-EDCC not loaded: you chose KEEP/);
        assert.deepEqual(avionics.flightPlan(), []);
        assert.equal(avionics.loads, 1);
        // Closed by the pilot, it is KEEP too: here a route that starts
        // elsewhere.
        skyDemon.save(route(EDAA, EDCC));
        await pilot.stand(10);
        pilot.answer("CLR");
        await pilot.stand(10);
        assert.equal(avionics.question(), "");
        assert.match(efb.status.last, /^EDAA-EDCC not loaded: you chose KEEP/);
      }),
  );

  test(
    "with a " +
      name +
      ", a route answered with KEEP in flight and saved again after another one loads at its start, and again after a power cycle; the same save back there, as the other's file is deleted, is asked about",
    async () => {
      for (const again of [true, false]) {
        await session({ avionics: name }, async (world) => {
          const { pilot, skyDemon, avionics, efb } = world;
          skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
          await pilot.prepare();
          await pilot.depart(EDBB);
          await pilot.flyTo(along(EDAA, 90, 5));
          skyDemon.save(route(EDBB, EDCC));
          await world.run(10);
          pilot.answer("KEEP");
          await world.run(10);
          const kept = world.server.route;
          skyDemon.save(route(EDBB, EDAA));
          await world.run(10);
          await pilot.arrive(EDBB);
          await pilot.shutDown(20);
          if (!again) {
            world.server.route = kept;
            await pilot.stand(30);
            assert.match(
              avionics.question(),
              /^Load the SkyDemon route EDBB-EDCC/,
            );
            assert.match(efb.status.last, asks("EDBB-EDCC"));
            return;
          }
          skyDemon.save(route(EDBB, EDCC));
          await pilot.stand(30);
          assert.deepEqual(avionics.flightPlan(), B_C);
          pilot.powerOff();
          await pilot.stand(60);
          assert.deepEqual(avionics.flightPlan(), B_C);
          pilot.powerOn();
          await pilot.stand(60);
          assert.deepEqual(avionics.flightPlan(), B_C);
          assert.equal(efb.status.last, loaded("EDBB-EDCC"));
          assert.equal(avionics.question(), "");
          assert.equal(efb.status.count(/you chose KEEP/), 1);
        });
      }
    },
  );

  test(
    "with a " +
      name +
      ", the avionics off and on again within seconds of the set-up: the altitude they put to 0 is set again once",
    async () => {
      // How long after the altitude was set they go off, and for how long.
      for (const [on, off] of [
        [3, 5],
        [5, 3],
        [8, 3],
        [3, 12],
        [20, 5],
      ]) {
        await session({ avionics: name }, async (world) => {
          const { pilot, skyDemon, avionics, efb, cockpit } = world;
          const said = on + " s on, " + off + " s off";
          const page = efb.open();
          for (const log of world.logs.values()) {
            log.mayError(/\bALT\b/);
          }
          skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
          await pilot.stand(30);
          pilot.powerOn();
          for (let s = 0; s < 60 && cockpit.read(ALTITUDE) !== 3000; s++) {
            await pilot.stand(1);
          }
          await pilot.stand(on);
          pilot.powerOff();
          await pilot.stand(off);
          pilot.powerOn();
          await pilot.stand(1);
          assert.equal(cockpit.read(ALTITUDE), 0, said);
          await pilot.stand(90);
          assert.equal(cockpit.read(ALTITUDE), 3000, said);
          assert.match(
            efb.setupLines().join("\n"),
            /^Autopilot altitude 3,000 ft: .* \(set again after it changed to 0\)$/m,
            said,
          );
          assert.match(page.said("statusBar"), /^Route loaded, cockpit set/);
          assert.ok(!page.amber("statusBar"), said);
          assert.doesNotMatch(avionics.mfd.last, /not taken/, said);
          // The set-up's summary, told anew or not, names it as set.
          assert.match(
            avionics.mfd.texts
              .map((e) => e.text)
              .filter((text) => /Cockpit set: /.test(text))
              .pop(),
            /Cockpit set: ALT 3000, /,
            said,
          );
          // The pilot's own from then on.
          pilot.set({ [ALTITUDE]: 0 });
          await pilot.stand(30);
          assert.equal(cockpit.read(ALTITUDE), 0, said);
        });
      }
    },
  );

  test(
    "with a " +
      name +
      ", a question over a changed flight plan open as the power goes off gives way to the route's load, as nothing is left to replace",
    () =>
      session({ avionics: name }, async (world) => {
        const { pilot, skyDemon, avionics, efb } = world;
        skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
        await pilot.prepare();
        pilot.addWaypoint();
        skyDemon.save(route(EDAA, EDCC));
        await pilot.stand(30);
        assert.match(avionics.question(), /^Load the SkyDemon route EDAA-EDCC/);
        assert.equal(avionics.loads, 1);
        await powerCycle(pilot);
        assert.equal(avionics.question(), "");
        assert.deepEqual(avionics.flightPlan(), A_C);
        assert.equal(avionics.loads, 2);
        assert.equal(efb.status.last, loaded("EDAA-EDCC"));
        assert.deepEqual(setUps(world), [1, 0]);
      }),
  );

  test(
    "with a " +
      name +
      ", a question about a route that starts elsewhere is asked again after a power cycle, also one that came up in the dark",
    () =>
      session({ avionics: name }, async (world) => {
        const { pilot, skyDemon, avionics, efb } = world;
        await pilot.prepare();
        skyDemon.save(route(EDBB, EDCC));
        await pilot.stand(10);
        assert.match(efb.status.last, asks("EDBB-EDCC"));
        await powerCycle(pilot);
        assert.match(avionics.question(), /^Load the SkyDemon route EDBB-EDCC/);
        pilot.powerOff();
        await pilot.stand(10);
        skyDemon.save(route(EDCC, EDBB));
        await pilot.stand(60);
        pilot.powerOn();
        await pilot.stand(60);
        assert.match(avionics.question(), /^Load the SkyDemon route EDCC-EDBB/);
        assert.match(efb.status.last, asks("EDCC-EDBB"));
        efb.status.never(/you chose KEEP/);
        pilot.answer("LOAD");
        await pilot.stand(10);
        assert.deepEqual(avionics.flightPlan(), ["EDCC", "VRP01", "EDBB"]);

        // Loaded away from its start: emptied, it is told so, and loads
        // by itself at its start.
        await powerCycle(pilot);
        assert.deepEqual(avionics.flightPlan(), []);
        assert.equal(
          efb.status.last,
          "EDCC-EDBB no longer loaded: the " +
            name +
            " emptied its flight plan as its power went off. To load it, tap Load in the " +
            name,
        );
        assert.equal(avionics.loads, 1);
        world.msfs.move(EDCC);
        await pilot.stand(30);
        assert.deepEqual(avionics.flightPlan(), ["EDCC", "VRP01", "EDBB"]);
        assert.equal(avionics.loads, 2);
      }),
  );

  test(
    "with a " +
      name +
      ", a route saved with the avionics off loads at once and stays as they come on",
    () =>
      session({ avionics: name }, async (world) => {
        const { pilot, skyDemon, avionics, efb } = world;
        skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
        await pilot.prepare();
        pilot.powerOff();
        await pilot.stand(1);
        // With the very answer that finds the plan emptied, or later.
        skyDemon.save(route(EDAA, EDCC));
        await pilot.stand(30);
        assert.deepEqual(avionics.flightPlan(), A_C);
        assert.equal(avionics.loads, 2);
        skyDemon.save(route(EDAA, EDBB));
        await pilot.stand(30);
        pilot.powerOn();
        await pilot.stand(60);
        assert.deepEqual(avionics.flightPlan(), A_B);
        assert.equal(avionics.loads, 3);
        assert.equal(efb.status.last, loaded("EDAA-EDBB"));
        assert.deepEqual(setUps(world), [1, 0]);
      }),
  );

  test(
    "with a " +
      name +
      ", a load the power went off in, or that came as it came on, is there after it",
    () =>
      session({ avionics: name }, async (world) => {
        const { pilot, skyDemon, skyDemonConnect, avionics } = world;
        skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
        await pilot.prepare();
        skyDemon.save(route(EDAA, EDCC));
        await skyDemonConnect.asked(name);
        await pilot.world.run(0.4);
        const part = avionics.flightPlan();
        assert.ok(part.length > 0 && part.length < 3, part.join(" "));
        await powerCycle(pilot, 30);
        assert.deepEqual(avionics.flightPlan(), A_C);
        assert.equal(avionics.loads, 3);
        // As it boots.
        pilot.powerOff();
        await pilot.stand(30);
        pilot.powerOn();
        await pilot.stand(1);
        skyDemon.save(route(EDAA, EDBB));
        await pilot.stand(60);
        assert.deepEqual(avionics.flightPlan(), A_B);
        assert.deepEqual(setUps(world), [1, 0]);
      }),
  );

  test(
    "with a " +
      name +
      ", MSFS moving the aircraft with the avionics off has the route count no more, and nothing is loaded where they come on",
    () =>
      session({ avionics: name }, async (world) => {
        const { pilot, skyDemon, avionics, efb } = world;
        skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
        await pilot.prepare();
        pilot.powerOff();
        await pilot.stand(1);
        world.msfs.move(EDCC);
        await pilot.stand(60);
        pilot.powerOn();
        await pilot.stand(60);
        assert.deepEqual(avionics.flightPlan(), []);
        assert.equal(avionics.loads, 1);
        assert.match(efb.status.last, /^No route for this flight: /);
        world.msfs.move(EDAA);
        await pilot.stand(30);
        assert.deepEqual(avionics.flightPlan(), A_B);
        assert.equal(avionics.loads, 2);
        // Back at its start as the power goes off: once, too.
        world.msfs.move(EDCC);
        await pilot.stand(30);
        pilot.powerOff();
        world.msfs.move(EDAA);
        await pilot.stand(30);
        assert.deepEqual(avionics.flightPlan(), A_B);
        assert.equal(avionics.loads, 3);
      }),
  );

  test(
    "with a " +
      name +
      ", a question about a route that counts no more after a move isn't asked again once a power cycle closed it",
    () =>
      session({ avionics: name }, async (world) => {
        const { pilot, skyDemon, avionics, efb } = world;
        await pilot.prepare();
        skyDemon.save(route(EDBB, EDCC));
        await pilot.stand(10);
        world.msfs.move(EDCC);
        await pilot.stand(30);
        assert.match(efb.status.last, asks("EDBB-EDCC"));
        await powerCycle(pilot);
        assert.equal(avionics.question(), "");
        assert.match(efb.status.last, /^No route for this flight: /);
      }),
  );

  test(
    "with a " +
      name +
      ", a power cycle in the air loads nothing by itself: the page says so, and its button loads the route",
    () =>
      session({ avionics: name }, async (world) => {
        const { pilot, skyDemon, avionics, efb } = world;
        skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
        await pilot.prepare();
        await pilot.depart(EDBB);
        pilot.powerOff();
        await world.run(10);
        pilot.powerOn();
        await world.run(60);
        assert.deepEqual(avionics.flightPlan(), []);
        assert.match(efb.status.last, /^EDAA-EDBB no longer loaded: /);
        pilot.tapLoad();
        await world.run(10);
        assert.deepEqual(avionics.flightPlan(), A_B);
        assert.equal(efb.status.last, loaded("EDAA-EDBB"));
      }),
  );

  test(
    "with a " +
      name +
      ", another route from the same start saved with the avionics off is loaded again as their power comes for a moment, and set again once it lasts, over what they started with",
    () =>
      session({ avionics: name }, async (world) => {
        const { pilot, skyDemon, avionics, efb, cockpit } = world;
        const page = efb.open();
        skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
        await pilot.prepare();
        pilot.powerOff();
        await pilot.stand(20);
        assert.equal(avionics.loads, 2);
        skyDemon.save(route(EDAA, EDCC, { levelFt: 5000 }));
        await pilot.stand(10);
        const waits = () => {
          assert.deepEqual(avionics.flightPlan(), A_C);
          assert.equal(page.said("setupHead"), "Will be set again");
          assert.equal(
            page.said("setupValues"),
            "Altitude | 5,000 ft | Heading, course | 348°",
          );
          assert.match(page.said("statusBar"), /^Turn on the battery$/);
        };
        waits();
        pilot.powerOn();
        await pilot.stand(1);
        pilot.set({ [ALTITUDE]: 500 });
        await pilot.stand(3);
        pilot.powerOff();
        await pilot.stand(10);
        waits();
        assert.equal(avionics.loads, 4);
        assert.equal(cockpit.read(ALTITUDE), 500);
        pilot.powerOn();
        await pilot.stand(40);
        assert.deepEqual(avionics.flightPlan(), A_C);
        assert.equal(avionics.loads, 4);
        assert.equal(cockpit.read(ALTITUDE), 5000);
        assert.match(
          page.tells("setupHead"),
          /[Cc]ockpit set again \d\d:\d\dZ/,
        );
        assert.equal(page.said("stepsCard"), "");
        assert.doesNotMatch(efb.setupLines().join("\n"), /you changed it/);
        assert.deepEqual(setUps(world), [1, 0]);
      }),
  );

  test(
    "with a " +
      name +
      ", Set up the cockpit now tapped with the avionics off, after the airport's own set-up, still sets all anew where the route is loaded again meanwhile",
    () =>
      session({ avionics: name }, async (world) => {
        const { pilot, skyDemon, avionics, cockpit } = world;
        await pilot.prepare();
        // The pilot's own, which only a tap sets over.
        pilot.set({ [COM1]: 122.5 });
        await pilot.stand(20);
        pilot.powerOff();
        await pilot.stand(20);
        skyDemon.save(route(EDAA, EDCC));
        await pilot.stand(10);
        pilot.tapSetUp();
        await pilot.stand(10);
        pilot.powerOn();
        await pilot.stand(2);
        pilot.powerOff();
        await pilot.stand(10);
        assert.deepEqual(avionics.flightPlan(), A_C);
        assert.equal(avionics.loads, 2);
        assert.equal(cockpit.read(COM1), 122.5);
        pilot.powerOn();
        await pilot.stand(60);
        assert.equal(cockpit.read(COM1), 121.9);
        assert.equal(cockpit.read(ALTITUDE), 3000);
        // The airport's, and one of the route.
        assert.deepEqual(setUps(world), [2, 0]);
      }),
  );

  test(
    "with a " +
      name +
      ", the altitude a power cycle put to 0 is set again, once each, and the page says so",
    () =>
      session({ avionics: name }, async (world) => {
        const { pilot, skyDemon, avionics, efb, cockpit } = world;
        skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
        await pilot.prepare();
        await pilot.stand(30);
        const set = efb.setup.last;
        const line = "Autopilot altitude 3,000 ft: the route's first leg";
        assert.ok(efb.setupLines().includes(line));
        for (const seconds of [10, 600]) {
          pilot.powerOff();
          await pilot.stand(seconds);
          pilot.powerOn();
          await pilot.stand(1);
          assert.equal(cockpit.read(ALTITUDE), 0);
          await pilot.stand(30);
          assert.equal(cockpit.read(ALTITUDE), 3000);
          assert.equal(
            efb
              .setupLines()
              .filter((l) => l.startsWith("Autopilot altitude"))
              .join("\n"),
            line + " (set again after it changed to 0)",
          );
        }
        // As set before, so neither the MFD nor the page's head says that
        // the cockpit was set up once more.
        assert.equal(avionics.mfd.count(/Cockpit set/), 1);
        assert.equal(efb.setup.last, set);
        assert.deepEqual(setUps(world), [1, 0]);
        // Once: put to 0 by the pilot, it stays.
        pilot.dialAltitude(0);
        await pilot.stand(30);
        assert.equal(cockpit.read(ALTITUDE), 0);
      }),
  );

  test(
    "with a " +
      name +
      ", the altitude a power cycle put to 0, not taken once more, is told on the MFD and the page, once",
    () =>
      session({ avionics: name }, async (world) => {
        const { pilot, skyDemon, avionics, efb } = world;
        skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
        await pilot.prepare();
        await pilot.stand(30);
        Object.defineProperty(world.sim.vars, "K:AP_ALT_VAR_SET_ENGLISH", {
          set: () => {},
        });
        avionics.log.mayError(/^cockpit set-up: ALT |not taken: ALT$/);
        await powerCycle(pilot);
        await powerCycle(pilot);
        assert.equal(avionics.mfd.count(/; not taken: ALT$/), 1);
        assert.match(efb.setup.last, /; not taken: ALT$/);
        assert.match(
          efb.setupLines().join("\n"),
          /^ALT went back to 0 after it was set, also when set again: /m,
        );
      }),
  );

  test(
    "with a " +
      name +
      ", an altitude the pilot dialled before a power cycle or as the avionics start isn't set over, nor any once the aircraft flies",
    async () => {
      // As they start, once their own 0 was noted: also 0, dialled.
      for (const [when, left] of [
        ["before", 0],
        ["as they start", 1500],
        ["as they start", 0],
        ["in flight", 0],
      ]) {
        await session({ avionics: name }, async (world) => {
          const { pilot, skyDemon, cockpit } = world;
          skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
          await pilot.prepare();
          await pilot.stand(30);
          if (when === "before") {
            pilot.dialAltitude(1500);
            await pilot.stand(10);
          }
          if (when === "in flight") {
            await pilot.depart(EDBB);
          }
          pilot.powerOff();
          await world.run(20);
          pilot.powerOn();
          await world.run(6);
          if (when === "as they start") {
            pilot.dialAltitude(left);
          }
          await world.run(60);
          assert.equal(cockpit.read(ALTITUDE), left, when);
        });
      }
    },
  );

  test(
    "with a " +
      name +
      ", the route saved again with another altitude as the one a power cycle put to 0 is set again: it ends at the route's",
    async () => {
      for (const seconds of [5, 6, 7, 8, 9]) {
        await session({ avionics: name }, async (world) => {
          const { pilot, skyDemon, efb, cockpit } = world;
          skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
          await pilot.prepare();
          await pilot.stand(30);
          pilot.powerOff();
          await pilot.stand(10);
          pilot.powerOn();
          await pilot.stand(seconds);
          skyDemon.save(route(EDAA, EDBB, { levelFt: 4500 }));
          await pilot.stand(60);
          assert.equal(cockpit.read(ALTITUDE), 4500, "saved after " + seconds);
          assert.doesNotMatch(efb.setupLines().join("\n"), /you changed it/);
        });
      }
    },
  );
}

for (const name of ["G1000", "G3000", "G3X Touch", null]) {
  test(
    (name ? "with a " + name : "without a route plugin") +
      ", the avionics off again after the cockpit was set: the page says so, not that the route is loaded, until they are on, and what was set stays",
    () =>
      session({ avionics: name }, async (world) => {
        const { pilot, skyDemon, efb } = world;
        const page = efb.open();
        const said = () => page.said("statusBar");
        const GREEN = "Route loaded, cockpit set 00:00Z";
        skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
        await pilot.prepare();
        assert.equal(said(), GREEN);
        // How often a set-up started, of the plugin or the app.
        const starts = () =>
          Array.from(world.logs.values())
            .flatMap((log) => log.texts)
            .filter((line) => STARTED.test(line.text)).length;
        const [values, all] = [page.said("setupValues"), starts()];
        const stays = () => {
          assert.equal(page.said("setupValues"), values);
          assert.equal(page.said("stepsCard"), "");
        };
        pilot.powerOff();
        await pilot.stand(12);
        for (let s = 0; s < 120; s++) {
          await pilot.stand(1);
          assert.equal(said(), "Cockpit set 00:00Z, avionics off");
          stays();
        }
        pilot.powerOn();
        for (let s = 0; s < 60; s++) {
          await pilot.stand(1);
          assert.equal(said(), GREEN);
          stays();
        }
        // The starter pulls the bus down for some seconds.
        pilot.set({ "ELECTRICAL AVIONICS BUS VOLTAGE": 6 });
        pilot.set({ "CIRCUIT AVIONICS ON": 0 });
        for (let s = 0; s < 6; s++) {
          await pilot.stand(1);
          assert.equal(said(), GREEN);
        }
        pilot.set({ "CIRCUIT AVIONICS ON": 1 });
        pilot.startEngine();
        for (let s = 0; s < 30; s++) {
          await pilot.stand(1);
          assert.equal(said(), GREEN);
        }
        assert.equal(starts(), all);
      }),
  );
}

test("with a G1000, a power cycle leaves the route and an open question as they are", () =>
  session({ avionics: "G1000" }, async (world) => {
    const { pilot, skyDemon, avionics, efb } = world;
    skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
    await pilot.prepare();
    await powerCycle(pilot);
    assert.deepEqual(avionics.flightPlan(), A_B);
    assert.equal(avionics.loads, 1);
    assert.equal(efb.status.last, "The G1000: EDAA-EDBB loaded");
    skyDemon.save(route(EDBB, EDCC));
    await pilot.stand(10);
    await powerCycle(pilot);
    assert.match(avionics.question(), /^Load the SkyDemon route EDBB-EDCC/);
    assert.equal(
      avionics.log.texts.filter((l) => l.text.includes(": asked about")).length,
      1,
    );
    assert.deepEqual(setUps(world), [1, 0]);
  }));
