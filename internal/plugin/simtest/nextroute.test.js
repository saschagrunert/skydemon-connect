// The next route saved in SkyDemon in cruise: the EFB app's page Flight
// and the arrival presets stay with the one flown, as the avionics do,
// until they took the next one or the aircraft landed at its start. And
// the page changes to Flight by itself on each flight of the evening.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { session } = require("./world.js");
const { EDAA, EDBB, EDCC, route } = require("./places.js");
const { along } = require("./sim.js");

const NEXT_ROUTE =
  "Next route ready: it is sent once you shut down at its start. To fly it now, tap Send to avionics";

const AIRCRAFT = [
  ["with a G1000", "G1000"],
  ["without a route plugin", null],
];

/** The route whose log the page Flight shows, by its head. */
function logged(page) {
  return page.said("log").split(" ").slice(0, 3).join(" ");
}

/**
 * Flies from EDAA to EDBB, and 6 NM out saves next in SkyDemon, seconds
 * for it to come. Returns the EFB app's page.
 */
async function savedInCruise({ pilot, skyDemon, efb }, next, seconds = 12) {
  const page = efb.open();
  skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
  await pilot.prepare();
  await pilot.depart(EDBB);
  await pilot.flyTo(along(EDAA, 90, 6));
  skyDemon.save(next);
  await pilot.world.run(seconds);
  return page;
}

for (const [aircraft, avionics] of AIRCRAFT) {
  test(
    aircraft +
      ", the next route saved in cruise: the pilot log, the next point and the arrival presets stay with the one flown until the landing",
    () =>
      session({ avionics }, async (world) => {
        const { pilot, efb, cockpit } = world;
        const page = await savedInCruise(world, route(EDBB, EDCC));
        const stays = () => {
          assert.equal(logged(page), "Aa - Bb");
          assert.match(page.said("nextCard"), /^Next \| (VRP01|EDBB) \|/);
          assert.match(page.said("nextCard"), /\| EDBB \|/);
          assert.doesNotMatch(page.said("nextCard"), /EDCC/);
        };
        stays();
        // The Plan page has the next route already.
        assert.match(page.said("planHead"), /^Bb - Cc/);
        if (avionics) {
          pilot.answer("KEEP");
        } else {
          assert.equal(efb.status.last, NEXT_ROUTE);
        }
        await pilot.flyTo(along(EDAA, 90, 10));
        stays();
        await pilot.flyTo(EDBB);
        stays();
        assert.match(page.said("log"), /VRP01 \| \d\d:\d\dZ/);
        assert.equal(cockpit.read("COM STANDBY FREQUENCY:1"), 122.5);
        const mfd = avionics ? world.avionics.mfd : efb.notifications;
        mfd.told(/Arrival EDBB: /);

        // Landed: summed up as planned, the next route's log below.
        await pilot.land();
        await pilot.taxi(40);
        assert.equal(logged(page), "Bb - Cc");
        assert.match(page.said("landedCard"), /^Landed at EDBB/);
        assert.equal(efb.flown().planned === null, false);
        await pilot.park();
        await pilot.shutDown();
        if (avionics) {
          pilot.answer("LOAD");
          await pilot.stand(20);
          assert.deepEqual(world.avionics.flightPlan(), [
            "EDBB",
            "VRP01",
            "EDCC",
          ]);
        } else {
          assert.deepEqual(efb.sent, ["EDAA VRP01 EDBB", "EDBB VRP01 EDCC"]);
        }
        await pilot.depart(EDCC);
        assert.match(page.said("nextCard"), /^Next \| VRP01 .*\| EDCC \|/);
        await pilot.flyTo(EDCC);
        mfd.told(/Arrival EDCC: /);
      }),
  );

  test(
    aircraft +
      ", the next route saved in cruise and loaded in the air: the pilot log and the arrival presets go on with it at once",
    () =>
      session({ avionics }, async (world) => {
        const { pilot, efb } = world;
        const page = await savedInCruise(world, route(EDBB, EDCC));
        assert.equal(logged(page), "Aa - Bb");
        if (avionics) {
          pilot.answer("LOAD");
        } else {
          pilot.tapSend();
        }
        await pilot.world.run(12);
        assert.equal(logged(page), "Bb - Cc");
        assert.match(page.said("nextCard"), /EDCC/);
        await pilot.flyTo(EDCC);
        const mfd = avionics ? world.avionics.mfd : efb.notifications;
        mfd.told(/Arrival EDCC: /);
        mfd.never(/Arrival EDBB: /);
      }),
  );

  test(
    aircraft +
      ", a touch and go at the destination, the next route saved before it: the pilot log goes on with that from there",
    () =>
      session({ avionics }, async (world) => {
        const { pilot, efb } = world;
        const page = await savedInCruise(world, route(EDBB, EDCC));
        await pilot.flyTo(EDBB);
        assert.equal(logged(page), "Aa - Bb");
        await pilot.touchAndGo();
        await pilot.flyTo(along(EDBB, 306, 3));
        assert.equal(logged(page), "Bb - Cc");
        if (!avionics) {
          assert.match(efb.status.last, /^Not sent: a new route, /);
        }
        assert.match(page.said("nextCard"), /EDCC/);
        await pilot.flyTo(EDCC);
        const mfd = avionics ? world.avionics.mfd : efb.notifications;
        mfd.told(/Arrival EDBB: /);
        mfd.told(/Arrival EDCC: /);
      }),
  );

  test(
    aircraft +
      ", another route saved in circuits at its start: the pilot log is its at once",
    () =>
      session({ avionics }, async (world) => {
        const { pilot, skyDemon, efb } = world;
        const page = efb.open();
        const circuits = route(EDAA, EDAA);
        skyDemon.save(circuits, { ago: 3600 });
        await pilot.prepare();
        await pilot.depart(circuits.points[1]);
        assert.equal(logged(page), "Aa round |");
        skyDemon.save(route(EDAA, EDBB));
        await world.run(12);
        assert.equal(logged(page), "Aa - Bb");
      }),
  );

  // It was flown then: the next is no longer sent as the aircraft stops.
  for (const [how, takesOff] of [
    [
      "a turnaround",
      async (pilot) => {
        await pilot.arrive(EDBB);
        await pilot.shutDown();
        await pilot.stand(300);
        await pilot.depart(EDCC);
      },
    ],
    [
      "a stand on blocks with the engine running",
      async (pilot) => {
        await pilot.arrive(EDBB);
        await pilot.stand(150);
        await pilot.depart(EDCC);
      },
    ],
    [
      "a touch and go",
      async (pilot) => {
        await pilot.flyTo(EDBB);
        await pilot.touchAndGo();
      },
    ],
    [
      "a short stop",
      async (pilot) => {
        await pilot.flyTo(EDBB);
        await pilot.land();
        await pilot.taxi(40);
        await pilot.stand(60);
        await pilot.taxi(40);
        await pilot.takeOff(306);
      },
    ],
  ]) {
    test(
      aircraft +
        ", taken off from the destination again after " +
        how +
        ", the next route saved in the air after it: the page and the arrival presets are its at once",
      () =>
        session({ avionics }, async (world) => {
          const { pilot, skyDemon, efb, cockpit } = world;
          const page = efb.open();
          skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
          await pilot.prepare();
          await pilot.depart(EDBB);
          await takesOff(pilot);
          await pilot.flyTo(along(EDBB, 306, 3));
          skyDemon.save(route(EDBB, EDCC));
          await world.run(15);
          const its = () => {
            assert.equal(logged(page), "Bb - Cc");
            assert.match(page.said("nextCard"), /^Next \| (VRP01|EDCC) \|/);
            assert.doesNotMatch(page.said("nextCard"), /EDBB/);
          };
          its();
          if (avionics) {
            pilot.answer("KEEP");
          } else {
            assert.match(efb.status.last, /^Not sent: a new route, /);
          }
          await pilot.flyTo(EDCC);
          its();
          const mfd = avionics ? world.avionics.mfd : efb.notifications;
          mfd.told(/Arrival EDCC: /);
          assert.equal(cockpit.read("COM STANDBY FREQUENCY:1"), 123.65);
        }),
    );
  }

  // Not landed at the next route's start: the flight goes on.
  for (const [how, stops, onGround] of [
    ["a touch and go", false, false],
    ["a short stop", true, false],
    ["a short stop", true, true],
  ]) {
    test(
      aircraft +
        ", " +
        how +
        " on the way, the way back saved " +
        (onGround ? "in it" : "in cruise before") +
        ": the pilot log and the arrival presets stay with the way out",
      () =>
        session({ avionics }, async (world) => {
          const { pilot, skyDemon, efb, cockpit } = world;
          const page = efb.open();
          const saves = async () => {
            skyDemon.save(route(EDBB, EDAA));
            await world.run(12);
            if (avionics) {
              pilot.answer("KEEP");
            }
          };
          skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
          await pilot.prepare();
          await pilot.depart(EDCC);
          if (!onGround) {
            await saves();
          }
          await pilot.flyTo(EDCC);
          if (stops) {
            await pilot.land();
            await pilot.taxi(40);
            await pilot.stand(30);
            if (onGround) {
              await saves();
            }
            await pilot.taxi(40);
            await pilot.takeOff(130);
          } else {
            await pilot.touchAndGo();
          }
          await pilot.flyTo(along(EDCC, 130, 5));
          assert.equal(logged(page), "Aa - Bb");
          await pilot.flyTo(EDBB);
          const mfd = avionics ? world.avionics.mfd : efb.notifications;
          mfd.told(/Arrival EDBB: /);
          mfd.never(/Arrival EDAA: /);
          assert.equal(cockpit.read("COM STANDBY FREQUENCY:1"), 122.5);
        }),
    );
  }

  test(
    aircraft +
      ", a round trip saved again in a flight that started in the air: it is the route flown, not the next",
    () =>
      session({ avionics }, async (world) => {
        const { pilot, skyDemon, efb, sim } = world;
        const page = efb.open();
        skyDemon.save(route(EDAA, EDAA), { ago: 3600 });
        sim.climb = { toFt: 3000, fpm: 0 };
        pilot.set({
          "SIM ON GROUND": 0,
          "PLANE ALT ABOVE GROUND": 3000,
          "GROUND VELOCITY": 120,
          "GPS GROUND TRUE TRACK": 45,
          "BRAKE PARKING POSITION": 0,
        });
        pilot.powerOn();
        pilot.startEngine();
        await world.run(40);
        if (!avionics) {
          pilot.tapSend();
          await world.run(15);
        }
        assert.equal(logged(page), "Aa round |");
        skyDemon.save(route(EDAA, EDAA, { name: "Aa again", levelFt: 4500 }));
        await world.run(15);
        assert.equal(logged(page), "Aa again |");
        if (!avionics) {
          assert.match(efb.status.last, /^Not sent: a new route, /);
        }
        // The monitor wants a takeoff in the block times.
        await pilot.arrive(EDAA);
        await pilot.shutDown();
        await pilot.depart(along(EDAA, 45, 6));
      }),
  );

  test(
    aircraft +
      ", the way back saved in cruise: the pilot log stays with the way out",
    () =>
      session({ avionics }, async (world) => {
        const page = await savedInCruise(world, route(EDBB, EDAA));
        assert.equal(logged(page), "Aa - Bb");
        assert.match(page.said("nextCard"), /\| EDBB \|/);
      }),
  );

  test(
    aircraft +
      ", a route saved in cruise from the departure to another destination replaces the pilot log at once",
    () =>
      session({ avionics }, async (world) => {
        const page = await savedInCruise(world, route(EDAA, EDCC));
        assert.equal(logged(page), "Aa - Cc");
        assert.match(page.said("nextCard"), /EDCC/);
        if (!avionics) {
          assert.match(world.efb.status.last, /^Not sent: a new route, /);
        }
      }),
  );

  test(
    aircraft +
      ", the next route saved in cruise, landed back at the departure: neither its pilot log shows there nor that it was flown",
    () =>
      session({ avionics }, async (world) => {
        const { pilot, efb } = world;
        const page = await savedInCruise(world, route(EDBB, EDCC));
        if (avionics) {
          pilot.answer("KEEP");
        }
        await pilot.arrive(EDAA);
        assert.equal(logged(page), "Aa - Bb");
        await pilot.shutDown();
        assert.equal(page.said("log"), "EDAA (no route)");
        assert.match(
          efb.status.last,
          /^No route for this flight: your newest, EDBB-EDCC, starts 14 NM away/,
        );
      }),
  );

  // Block times that start anew with an engine start, or with the takeoff
  // after a stand with the engine running.
  for (const [stand, stops] of [
    ["a turnaround", true],
    ["a stand on blocks with the engine running", false],
  ]) {
    test(
      aircraft +
        ", the page Cockpit opened in " +
        stand +
        ": it is Flight again on the second flight, as on the first",
      () =>
        session({ avionics }, async (world) => {
          const { pilot } = world;
          const page = await savedInCruise(world, route(EDBB, EDCC));
          assert.ok(page.shown("flightPage"));
          await pilot.arrive(EDBB);
          await pilot.stand(150);
          if (stops) {
            await pilot.shutDown();
          }
          assert.ok(page.shown("flightPage"));
          page.tap("cockpitTab");
          await pilot.stand(60);
          assert.ok(page.shown("cockpitPage"));
          await pilot.depart(EDCC);
          assert.ok(page.shown("flightPage"));
          // One picked in flight stays.
          page.tap("planTab");
          await pilot.flyTo(EDCC);
          assert.ok(page.shown("planPage"));
        }),
    );
  }
}

test("with a G1000, the newest route is another to where the aircraft stands after the flight, not the one flown: it is told as elsewhere, not as flown", () =>
  session({ avionics: "G1000" }, async (world) => {
    const { pilot, skyDemon } = world;
    const { mfd } = world.avionics;
    skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
    await pilot.prepare();
    await pilot.depart(EDBB);
    await pilot.flyTo(along(EDAA, 90, 6));
    skyDemon.save(route(EDCC, EDBB));
    await world.run(12);
    pilot.answer("KEEP");
    await pilot.arrive(EDBB);
    await pilot.shutDown();
    await pilot.stand(30);
    mfd.told(/: No route for this flight: EDCC-EDBB starts \d+ NM away$/);
    mfd.never(/flown\. Next/);
  }));
