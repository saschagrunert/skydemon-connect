// The route planned the wrong way round, or the last evening's: the
// aircraft is parked at its destination. The EFB app's page says that it
// ends there and what to do, amber where the route was saved for this
// flight, until the reversed one is saved. Never for a route just flown
// there, a round trip or the way back of one loaded, nor in the air.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { session } = require("./world.js");
const { EDAA, EDBB, EDCC, route } = require("./places.js");
const { along } = require("./sim.js");

const HINT =
  "EDBB-EDAA ends here. To fly it from here, reverse it in SkyDemon and save it";

// The routes the wrong way round of a pilot at EDBB, not EDAA.
const AT_EDBB = /^ED(AA|CC)-EDBB ends here\. To fly it from here, reverse it /;

/** Asserts that page says that the route ends here, amber or not. */
function hint(page, text, amber) {
  for (const name of ["routeLine", "statusBar"]) {
    assert.match(page.said(name), text);
    assert.equal(page.amber(name) || page.banded(name), amber, name);
  }
}

/** Asserts that page says nothing of a route that ends where it stands. */
function noHint(page) {
  for (const name of ["routeLine", "statusBar"]) {
    assert.doesNotMatch(page.said(name), /ends here/);
  }
}

for (const [aircraft, avionics] of [
  ["with a G1000", "G1000"],
  ["without a route plugin", null],
]) {
  const button = avionics ? "Load in the G1000" : "Send to avionics";
  const got = (world) =>
    avionics ? world.avionics.flightPlan().join(" ") : world.efb.sent.join();

  test(
    aircraft +
      ", parked where a route saved before the flight ends: the page says to reverse it, and the reversed one loads and clears that",
    () =>
      session({ avionics }, async (world) => {
        const { pilot, skyDemon, efb } = world;
        const page = efb.open();
        skyDemon.save(route(EDBB, EDAA), { ago: 86400 });
        await pilot.prepare();
        // No fault: it may be the one flown the evening before.
        assert.equal(page.said("routeLine"), HINT);
        assert.equal(page.said("statusBar"), HINT);
        assert.ok(page.busy("routeLine") && !page.amber("routeLine"));
        assert.ok(!page.amber("statusBar"));
        assert.ok(page.shown("sendButtons"));

        skyDemon.save(route(EDAA, EDBB));
        await pilot.stand(30);
        noHint(page);
        assert.equal(got(world), "EDAA VRP01 EDBB");
      }),
  );

  test(
    aircraft +
      ", a route saved during the flight that ends where the aircraft is parked: amber, until the reversed one is saved",
    () =>
      session({ avionics }, async (world) => {
        const { pilot, skyDemon, efb } = world;
        const page = efb.open();
        await pilot.prepare();
        if (!avionics) {
          efb.log.expectError(HINT);
        }
        skyDemon.save(route(EDBB, EDAA));
        await pilot.stand(30);
        assert.equal(page.said("routeLine"), HINT);
        assert.equal(page.said("statusBar"), HINT);
        assert.ok(page.amber("routeLine") && page.banded("statusBar"));
        if (avionics) {
          assert.match(world.avionics.question(), /EDBB-EDAA/);
        } else {
          efb.notifications.told(HINT);
        }

        skyDemon.save(route(EDAA, EDBB));
        await pilot.stand(30);
        noHint(page);
        assert.ok(!page.amber("statusBar"));
        assert.equal(got(world), "EDAA VRP01 EDBB");
        if (avionics) {
          assert.equal(world.avionics.question(), "");
        } else {
          efb.withdrawn.told(HINT);
        }
      }),
  );

  test(
    aircraft +
      ", a route that ends where the aircraft is parked, loaded all the same with a tap on " +
      button +
      ": the page says so instead",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, efb }) => {
        const page = efb.open();
        skyDemon.save(route(EDBB, EDAA), { ago: 86400 });
        await pilot.prepare();
        assert.equal(page.said("routeLine"), HINT);
        if (avionics) {
          pilot.tapLoad();
        } else {
          pilot.tapSend();
        }
        await pilot.stand(20);
        noHint(page);
        assert.match(page.said("routeLine"), /EDBB-EDAA loaded$|^Handed to /);
      }),
  );

  test(
    aircraft +
      ", taken off from where the route ends: the page no longer says so in the air",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, efb }) => {
        const page = efb.open();
        skyDemon.save(route(EDBB, EDAA), { ago: 86400 });
        await pilot.prepare();
        await pilot.depart(EDCC);
        noHint(page);
        assert.match(page.said("routeLine"), /^No route for this flight: /);
        await pilot.flyTo(along(EDAA, 0, 4));
        noHint(page);
      }),
  );

  test(
    aircraft +
      ", the route flown from its start: parked at its end the page says that it was flown, after circuits there too nothing of reversing it",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, efb }) => {
        const page = efb.open();
        skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
        await pilot.prepare();
        await pilot.depart(EDBB);
        await pilot.arrive(EDBB);
        noHint(page);
        await pilot.shutDown();
        assert.match(page.said("routeLine"), /^EDAA-EDBB flown\. /);
        noHint(page);
        await pilot.depart(along(EDBB, 90, 6));
        await pilot.flyTo(along(EDBB, 90, 6));
        await pilot.arrive(EDBB);
        await pilot.shutDown();
        assert.match(page.said("routeLine"), /^No route for this flight: /);
        noHint(page);
      }),
  );

  test(
    aircraft +
      ", the way back saved as the way out is loaded, before the flight there: nothing of reversing it",
    () =>
      session({ avionics }, async (world) => {
        const { pilot, skyDemon, efb } = world;
        const page = efb.open();
        await pilot.prepare();
        skyDemon.save(route(EDAA, EDBB));
        await pilot.stand(30);
        assert.equal(got(world), "EDAA VRP01 EDBB");
        skyDemon.save(route(EDBB, EDAA));
        await pilot.stand(30);
        noHint(page);
        if (avionics) {
          pilot.answer("KEEP");
          await pilot.stand(20);
          noHint(page);
        } else {
          efb.notifications.told(/^New SkyDemon route EDBB-EDAA: /);
        }
        assert.match(
          page.said("routeLine"),
          avionics ? /^EDBB-EDAA not loaded: / : /^Not sent: a new route/,
        );
      }),
  );

  test(
    aircraft +
      ", the next route saved the wrong way round in cruise: after the landing the page doesn't say that it was flown, but that it ends there",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, efb }) => {
        const page = efb.open();
        skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
        await pilot.prepare();
        await pilot.depart(EDBB);
        await pilot.flyTo(along(EDAA, 90, 6));
        skyDemon.save(route(EDCC, EDBB));
        await pilot.arrive(EDBB);
        noHint(page);
        await pilot.shutDown();
        hint(page, AT_EDBB, false);
      }),
  );

  test(
    aircraft +
      ", a route made in flight from where the aircraft was, not loaded: after the landing the page says that it was flown",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, efb }) => {
        const page = efb.open();
        await pilot.prepare();
        await pilot.depart(EDBB);
        await pilot.flyTo(along(EDAA, 90, 6));
        const direct = route(EDAA, EDBB, { name: "Direct" });
        const from = along(EDAA, 90, 6);
        direct.points[0] = Object.assign({}, from, { type: "UserWaypoint" });
        direct.points.splice(1, 1);
        skyDemon.save(direct);
        if (avionics) {
          await pilot.flyTo(along(EDAA, 90, 8));
          pilot.answer("KEEP");
        }
        await pilot.arrive(EDBB);
        await pilot.shutDown();
        assert.match(page.said("routeLine"), /^Direct flown\. For the next /);
      }),
  );

  test(
    aircraft +
      ", a route saved in flight, not loaded, flown to its end: from the shutdown on the page never says to reverse it",
    async () => {
      // The shutdown at other moments between the EFB app's polls.
      for (const after of [0, 0.5, 1, 1.5, 2, 2.5]) {
        await session({ avionics }, async ({ pilot, skyDemon, efb }) => {
          const page = efb.open();
          await pilot.prepare();
          await pilot.depart(EDBB);
          await pilot.flyTo(along(EDAA, 90, 4));
          skyDemon.save(route(EDAA, EDBB));
          await pilot.world.run(10);
          if (avionics) {
            pilot.answer("KEEP");
          }
          await pilot.arrive(EDBB);
          await pilot.stand(20 + after);
          pilot.stopEngine();
          for (let i = 0; i < 100; i++) {
            await pilot.world.run(0.1);
            noHint(page);
          }
          assert.match(page.said("routeLine"), /^EDAA-EDBB flown\. /);
        });
      }
    },
  );

  test(
    aircraft +
      ", a flight begun in the air, the route never loaded: after the landing the page says that it was flown",
    () =>
      session(
        { avionics, at: along(EDAA, 90, 6), begunInAir: true },
        async ({ pilot, skyDemon, efb }) => {
          const page = efb.open();
          skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
          pilot.powerOn();
          pilot.set({
            "SIM ON GROUND": 0,
            "PLANE ALT ABOVE GROUND": 3000,
            "GROUND VELOCITY": 100,
          });
          pilot.startEngine();
          await pilot.arrive(EDBB);
          await pilot.shutDown();
          assert.match(page.said("routeLine"), /^EDAA-EDBB flown\. /);
        },
      ),
  );

  test(
    aircraft +
      ", a flight begun in the air, the route never loaded, a touch and go at its end before the landing: the page says that it was flown",
    () =>
      session(
        { avionics, at: along(EDAA, 90, 6), begunInAir: true },
        async ({ pilot, skyDemon, efb }) => {
          const page = efb.open();
          skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
          pilot.powerOn();
          pilot.set({
            "SIM ON GROUND": 0,
            "PLANE ALT ABOVE GROUND": 3000,
            "GROUND VELOCITY": 100,
          });
          pilot.startEngine();
          await pilot.flyTo(EDBB);
          await pilot.touchAndGo();
          await pilot.flyTo(along(EDBB, 45, 4));
          await pilot.arrive(EDBB);
          await pilot.shutDown();
          assert.match(page.said("routeLine"), /^EDAA-EDBB flown\. /);
          noHint(page);
        },
      ),
  );

  test(
    aircraft +
      ", a route joined on the way, never loaded, on the first flight or the next: after the landing the page says that it was flown",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, efb }) => {
        const page = efb.open();
        const join = async (from, to) => {
          await pilot.flyTo(along(from, 90, 8));
          skyDemon.save(route(from, to));
          await pilot.stand(20);
          if (avionics) {
            pilot.answer("KEEP");
          }
          await pilot.arrive(to);
          await pilot.shutDown();
          noHint(page);
        };
        await pilot.prepare();
        await pilot.depart(EDCC);
        await join(EDCC, EDBB);
        assert.match(page.said("routeLine"), /^EDCC-EDBB flown\. /);
        // On by a route loaded, then on without one, but that joined.
        skyDemon.save(route(EDBB, EDAA));
        await pilot.stand(30);
        await pilot.depart(EDAA);
        await pilot.arrive(EDAA);
        await pilot.shutDown();
        assert.match(page.said("routeLine"), /^EDBB-EDAA flown\. /);
        await pilot.depart(EDCC);
        await join(EDCC, EDBB);
        assert.match(page.said("routeLine"), /^EDCC-EDBB flown\. /);
      }),
  );

  test(
    aircraft +
      ", the way back saved the wrong way round after the landing, as the route flown there: amber",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, efb }) => {
        const page = efb.open();
        skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
        await pilot.prepare();
        await pilot.depart(EDBB);
        await pilot.arrive(EDBB);
        await pilot.shutDown();
        assert.match(page.said("routeLine"), /^EDAA-EDBB flown\. /);
        if (!avionics) {
          efb.log.expectError(AT_EDBB);
        }
        skyDemon.save(route(EDAA, EDBB, { levelFt: 4500, name: "Way back" }));
        await pilot.stand(30);
        hint(page, AT_EDBB, true);
      }),
  );

  test(
    aircraft +
      ", the route flown to its end with a stop on the way: nothing of reversing it",
    () =>
      session({ avionics }, async (world) => {
        const { pilot, skyDemon, efb } = world;
        const page = efb.open();
        skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
        await pilot.prepare();
        await pilot.depart(EDCC);
        await pilot.arrive(EDCC);
        await pilot.shutDown();
        await pilot.depart(EDBB);
        await pilot.arrive(EDBB);
        await pilot.shutDown();
        noHint(page);
        if (avionics) {
          world.avionics.mfd.told(/^SkyDemonConnect: EDAA-EDBB flown\. /);
        }
      }),
  );

  test(
    aircraft +
      ", a route saved after the takeoff, never loaded, flown to its end with a stop on the way: nothing of reversing it",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, efb }) => {
        const page = efb.open();
        await pilot.prepare();
        await pilot.depart(EDCC);
        skyDemon.save(route(EDAA, EDBB));
        await pilot.flyTo(along(EDAA, 0, 6));
        if (avionics) {
          pilot.answer("KEEP");
        }
        await pilot.arrive(EDCC);
        await pilot.shutDown();
        await pilot.depart(EDBB);
        await pilot.arrive(EDBB);
        await pilot.shutDown();
        noHint(page);
      }),
  );

  test(
    aircraft +
      ", MSFS restarts the flight with the way back the newest: the way out is no longer loaded, and the page says that the way back ends here",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, efb, msfs }) => {
        const page = efb.open();
        await pilot.prepare();
        skyDemon.save(route(EDAA, EDBB));
        await pilot.stand(30);
        skyDemon.save(route(EDBB, EDAA));
        await pilot.stand(30);
        noHint(page);
        msfs.restartFlight();
        await pilot.prepare();
        hint(page, /^EDBB-EDAA ends here\. /, false);
      }),
  );

  test(
    aircraft +
      ", moved by MSFS to where a route saved during the flight ends: no fault",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, efb, msfs }) => {
        const page = efb.open();
        await pilot.prepare();
        skyDemon.save(route(EDCC, EDBB));
        await pilot.stand(30);
        noHint(page);
        msfs.move(EDBB);
        await pilot.stand(30);
        hint(page, AT_EDBB, false);
      }),
  );

  test(
    aircraft +
      ", a route of the day before that becomes the newest during the flight and ends where the aircraft is parked: no fault",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, efb }) => {
        const page = efb.open();
        skyDemon.save(route(EDBB, EDCC), { ago: 2 * 86400 });
        await pilot.prepare();
        noHint(page);
        skyDemon.save(route(EDBB, EDAA), { ago: 86400 });
        await pilot.stand(30);
        assert.equal(page.said("routeLine"), HINT);
        assert.ok(!page.amber("routeLine") && !page.banded("statusBar"));
      }),
  );

  test(aircraft + ", a round trip: nothing of a route that ends here", () =>
    session({ avionics }, async (world) => {
      const { pilot, skyDemon, efb } = world;
      const page = efb.open();
      await pilot.prepare();
      skyDemon.save(route(EDAA, EDAA));
      await pilot.stand(30);
      noHint(page);
      assert.equal(got(world), "EDAA VRP01 EDAA");

      // Flown, the avionics hold it for nothing from here any more.
      await pilot.depart(along(EDAA, 45, 6));
      await pilot.flyTo(along(EDAA, 45, 6));
      await pilot.arrive(EDAA);
      await pilot.shutDown();
      noHint(page);
      if (!avionics) {
        efb.log.expectError(HINT);
      }
      skyDemon.save(route(EDBB, EDAA));
      await pilot.stand(30);
      hint(page, /^EDBB-EDAA ends here\. /, true);
    }),
  );
}

test("without a route plugin, moved by MSFS away and back to the start of the route sent, not flown: nothing of reversing its way back", () =>
  session({ avionics: null }, async ({ pilot, skyDemon, efb, msfs }) => {
    const page = efb.open();
    await pilot.prepare();
    skyDemon.save(route(EDAA, EDBB));
    await pilot.stand(30);
    msfs.move(EDBB);
    await pilot.stand(30);
    msfs.move(EDAA);
    await pilot.stand(30);
    skyDemon.save(route(EDBB, EDAA));
    await pilot.stand(30);
    noHint(page);
  }));

test("with a G1000, moved by MSFS to the end of the route loaded, not flown: the page says that it ends there", () =>
  session({ avionics: "G1000" }, async ({ pilot, skyDemon, efb, msfs }) => {
    const page = efb.open();
    skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
    await pilot.prepare();
    assert.match(page.said("routeLine"), /EDAA-EDBB loaded$/);
    msfs.move(EDBB);
    await pilot.stand(30);
    hint(page, AT_EDBB, false);
  }));
