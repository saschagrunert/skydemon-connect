// After the landing, on the EFB app's page: the flight summed up, by its
// route, away from it, in circuits, without an engine or begun in the air,
// and the next route, with what the pilot does for it, which then happens.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { session } = require("./world.js");
const { EDAA, EDBB, EDCC, route } = require("./places.js");
const { along } = require("./sim.js");

const performance = {
  cruise: "Normal",
  trueAirspeed: true,
  entries: [{ levelFt: 0, kt: 110, burn: 26 }],
};
const FUEL = { name: "Fuel", fuel: true, amount: 100 };
const loads = [FUEL, { name: "Pilot", fuel: false, amount: 80 }];
const NEXT = route(EDBB, EDCC, { loads, performance });
const STOP = "Set the parking brake and stop the engine: ";

const AIRCRAFT = [
  ["with a G1000", "G1000"],
  ["without a route plugin", null],
];

/** Flies from EDAA to EDBB, whose route it is, saving next 6 NM out. */
async function flown({ pilot, skyDemon }, next) {
  skyDemon.save(route(EDAA, EDBB, { loads, performance }), { ago: 3600 });
  await pilot.prepare();
  await pilot.depart(EDBB);
  await pilot.flyTo(along(EDAA, 90, 6));
  if (next) {
    skyDemon.save(next);
    await pilot.world.run(12);
  }
}

for (const [aircraft, avionics] of AIRCRAFT) {
  test(
    aircraft +
      ", the next route saved in flight: its card shows from the landing until the engine starts, and what it says then happens",
    () =>
      session({ avionics }, async (world) => {
        const { pilot, efb } = world;
        const page = efb.open();
        await flown(world, NEXT);
        if (avionics) {
          pilot.answer("KEEP");
        }
        await pilot.flyTo(EDBB);
        assert.ok(!page.shown("nextRouteCard"));
        await pilot.land();
        await pilot.taxi(40);
        const says =
          STOP +
          (avionics
            ? "the G1000 then asks whether to load it"
            : "it is then sent, and the cockpit, fuel and payload are set");
        const card = (text) =>
          assert.match(
            page.said("nextRouteCard"),
            new RegExp(
              "^Next: EDBB-EDCC \\| Distance \\| 18 NM" +
                " \\| Time \\| 10 min \\| in still air \\| Fuel planned" +
                " \\| 100\\.0 L \\| [\\d.]+ L on board" +
                (text ? " \\| " + text : "") +
                "$",
            ),
          );
        card(says);
        assert.ok(page.busy("nextRouteCard"));
        // The status line doesn't say the same.
        assert.doesNotMatch(page.said("statusBar"), /waiting until/);
        await pilot.park();
        card(says);
        await pilot.shutDown(25);
        // Then it does.
        if (avionics) {
          assert.match(world.avionics.question(), /EDBB-EDCC/);
          card("");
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
        card("");
        assert.equal(Math.round(world.cockpit.fuelLitres()), 100);
        assert.match(page.said("landed"), /^Landed at EDBB /);
        pilot.startEngine();
        await pilot.stand(2);
        assert.ok(!page.shown("nextRouteCard"));
        assert.ok(!page.shown("landedCard"));
        // At the last stop there is none.
        await pilot.depart(EDCC);
        await pilot.arrive(EDCC);
        await pilot.shutDown();
        assert.match(page.said("landed"), /^Landed at EDCC /);
        assert.ok(!page.shown("nextRouteCard"));
      }),
  );

  test(
    aircraft +
      ", landed elsewhere than planned: the flight alone, by the airport there, no next route",
    () =>
      session({ avionics }, async (world) => {
        const { pilot, skyDemon, efb } = world;
        const page = efb.open();
        await flown(world, null);
        await pilot.arrive(EDCC);
        assert.match(
          page.said("landed"),
          /^Landed at EDCC \| \d\d:\d\dZ \| · \| Cc airfield \| Flight time \| 0:09 \| Block time \| 0:11 \| Fuel used \| [\d.]+ L \| [\d.]+ gal \| Distance \| 18 NM \| Engine start /,
        );
        assert.ok(!page.shown("pointsFold"));
        // Nor as the next one, from where it was to end, is saved there.
        skyDemon.save(NEXT);
        await pilot.stand(15);
        assert.ok(page.shown("landedCard"));
        assert.ok(!page.shown("nextRouteCard"));
        // Nor one from where it landed.
        skyDemon.save(route(EDCC, EDAA, { loads, performance }));
        await pilot.stand(15);
        assert.ok(page.shown("landedCard"));
        assert.ok(!page.shown("nextRouteCard"));
      }),
  );

  test(
    aircraft +
      ", two flights, the second after MSFS restarted it, each landed elsewhere than planned: both by the airport there",
    () =>
      session({ avionics }, async (world) => {
        const { pilot, skyDemon, efb } = world;
        const page = efb.open();
        skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
        for (const again of [false, true]) {
          if (again) {
            world.restartFlight();
            await pilot.stand(30);
          }
          await pilot.prepare();
          await pilot.depart(EDBB);
          await pilot.flyTo(along(EDAA, 90, 6));
          await pilot.arrive(EDCC);
          assert.match(page.said("landed"), /^Landed at EDCC \|/, again);
        }
      }),
  );

  test(
    aircraft +
      ", back home after a stand with the engine running, without a route: one from there saved on the way is the next, though the flight before began there",
    () =>
      session({ avionics }, async (world) => {
        const { pilot, skyDemon, efb } = world;
        const page = efb.open();
        await pilot.prepare();
        await pilot.depart(EDBB);
        await pilot.arrive(EDBB);
        await pilot.stand(150);
        await pilot.depart(EDAA);
        await pilot.flyTo(along(EDBB, 270, 6));
        skyDemon.save(route(EDAA, EDCC));
        await world.run(15);
        if (avionics) {
          pilot.answer("KEEP");
        }
        await pilot.flyTo(EDAA);
        await pilot.land();
        await pilot.taxi(40);
        assert.match(page.said("landed"), /^Landed at EDAA /);
        assert.match(page.said("nextRouteCard"), /^Next: EDAA-EDCC /);
      }),
  );

  // From the takeoff at its start on, the second route is the one flown.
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
  ]) {
    test(
      aircraft +
        ", the second route saved in the air after " +
        how +
        " at its start: it is the one flown to the landing, and the third, saved on the way, the next",
      () =>
        session({ avionics }, async (world) => {
          const { pilot, skyDemon, efb } = world;
          const page = efb.open();
          const saves = async (planned) => {
            skyDemon.save(planned);
            await world.run(15);
            if (avionics) {
              pilot.answer("KEEP");
            }
          };
          skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
          await pilot.prepare();
          await pilot.depart(EDBB);
          await takesOff(pilot);
          await pilot.flyTo(along(EDBB, 306, 3));
          await saves(NEXT);
          await pilot.flyTo(along(EDBB, 306, 9));
          await saves(route(EDCC, EDAA));
          await pilot.flyTo(EDCC);
          await pilot.land();
          await pilot.taxi(40);
          assert.match(page.said("landed"), /^Landed at EDCC /);
          assert.match(page.said("nextRouteCard"), /^Next: EDCC-EDAA /);
        }),
    );
  }

  test(
    aircraft +
      ", planned anew in flight from where the aircraft was, to another airport: landed there, that one was flown, and the next route shows",
    () =>
      session({ avionics }, async (world) => {
        const { pilot, skyDemon, efb } = world;
        const page = efb.open();
        const from = Object.assign({ name: "Here" }, along(EDAA, 90, 6));
        await flown(world, route(from, EDCC));
        if (avionics) {
          pilot.answer("LOAD");
        }
        await pilot.flyTo(along(EDCC, 90, 5));
        skyDemon.save(route(EDCC, EDAA));
        await world.run(15);
        if (avionics) {
          pilot.answer("KEEP");
        }
        await pilot.flyTo(EDCC);
        await pilot.land();
        await pilot.taxi(40);
        assert.match(page.said("landed"), /^Landed at EDCC /);
        assert.match(page.said("nextRouteCard"), /^Next: EDCC-EDAA /);
      }),
  );

  test(
    aircraft +
      ", a flight without a route and with a touch and go: the route saved on the way is the next one all the same, and what its card says happens",
    () =>
      session({ avionics }, async (world) => {
        const { pilot, skyDemon, efb } = world;
        const page = efb.open();
        await pilot.prepare();
        await pilot.depart(EDBB);
        await pilot.flyTo(along(EDAA, 90, 6));
        skyDemon.save(NEXT);
        await pilot.world.run(12);
        if (avionics) {
          pilot.answer("KEEP");
        }
        await pilot.flyTo(EDBB);
        await pilot.touchAndGo();
        await pilot.flyTo(along(EDBB, 90, 3));
        await pilot.flyTo(EDBB);
        await pilot.land();
        await pilot.taxi(40);
        const says = avionics
          ? "the G1000 then asks whether to load it"
          : "it is then sent, and the cockpit, fuel and payload are set";
        assert.ok(page.said("nextRouteCard").endsWith(STOP + says));
        await pilot.park();
        await pilot.shutDown(25);
        if (avionics) {
          assert.match(world.avionics.question(), /EDBB-EDCC/);
        } else {
          assert.deepEqual(efb.sent, ["EDBB VRP01 EDCC"]);
          assert.equal(Math.round(world.cockpit.fuelLitres()), 100);
        }
      }),
  );
}

test("with a G1000, its question about the next route closed with CLR in the air: it loads by itself once parked, as its card says", () =>
  session({ avionics: "G1000" }, async (world) => {
    const { pilot, avionics, efb } = world;
    const page = efb.open();
    await flown(world, NEXT);
    pilot.answer("CLR");
    await pilot.flyTo(EDBB);
    await pilot.land();
    await pilot.taxi(40);
    const says = "it is then loaded, and the cockpit, fuel and payload are set";
    assert.ok(page.said("nextRouteCard").endsWith(STOP + says));
    assert.deepEqual(avionics.flightPlan(), ["EDAA", "VRP01", "EDBB"]);
    await pilot.park();
    await pilot.shutDown(25);
    assert.equal(avionics.question(), "");
    assert.deepEqual(avionics.flightPlan(), ["EDBB", "VRP01", "EDCC"]);
    assert.equal(Math.round(world.cockpit.fuelLitres()), 100);
  }));

test("four circuits, of a round trip: a row for each landing, the plan left out", () =>
  session({ avionics: null }, async ({ pilot, skyDemon, efb }) => {
    const page = efb.open();
    skyDemon.save(route(EDAA, EDAA, { performance }), { ago: 3600 });
    await pilot.prepare();
    pilot.set({
      "AIRSPEED INDICATED": 58,
      "AMBIENT WIND DIRECTION": 60,
      "AMBIENT WIND VELOCITY": 10,
    });
    await pilot.depart(EDBB);
    for (let n = 1; n <= 4; n++) {
      pilot.touchdownFps = n;
      await pilot.flyTo(along(EDAA, 90, 5));
      // Down to the east.
      await pilot.flyTo(along(EDAA, 270, 4));
      await pilot.flyTo(EDAA);
      if (n < 4) {
        await pilot.touchAndGo();
      }
    }
    await pilot.land();
    await pilot.taxi(40);
    const said = page.said("landed");
    assert.match(
      said,
      /^Landed at EDAA \| 4 of 5 stars \| \d\d:\d\dZ .*4 landings, stars for the last \| Flight/,
    );
    const row = ([fpm, how]) =>
      `\\d\\d:\\d\\dZ \\| ${fpm} \\| 58 \\| 5 \\| 9 \\| ${how}`;
    const rows = [
      [60, "5 of 5 stars \\| : Very soft"],
      [120, "5 of 5 stars \\| : Soft"],
      [180, "5 of 5 stars \\| : Soft"],
      [240, "4 of 5 stars \\| : Firm"],
    ];
    assert.match(said, new RegExp("Landings .*" + rows.map(row).join(" \\| ")));
    assert.doesNotMatch(said, /Planned/);
    assert.ok(!page.shown("pointsFold"));
  }));

test("once round, by a route straight from the airport back to it: told alone, and the next flight's times after it", () =>
  session({ avionics: null }, async ({ pilot, skyDemon, efb }) => {
    const page = efb.open();
    const { points } = route(EDAA, EDAA);
    skyDemon.save(
      route(EDAA, EDAA, { performance, points: [points[0], points[2]] }),
      { ago: 3600 },
    );
    await pilot.prepare();
    await pilot.depart(EDBB);
    await pilot.flyTo(along(EDAA, 90, 5));
    await pilot.flyTo(along(EDAA, 270, 4));
    await pilot.arrive(EDAA);
    await pilot.shutDown();
    const said = page.said("landed");
    assert.match(said, /^Landed at EDAA .*Flight time \| 0:\d\d \| Block time/);
    assert.match(said, /On blocks .*Engine stop/);
    assert.doesNotMatch(said, /Planned/);
    assert.ok(!page.shown("pointsFold"));
    assert.ok(!page.shown("nextRouteCard"));
    pilot.startEngine();
    await pilot.stand(5);
    assert.ok(!page.shown("landedCard"));
    assert.match(page.said("times"), /^Engine start \| \d\d:\d\dZ$/);
  }));

test("a glider: the flight beside its plan, no fuel, and what to do for the next route without an engine", () =>
  session({ avionics: null }, async (world) => {
    const { pilot, skyDemon, efb, sim } = world;
    for (const name of ["ENG COMBUSTION:1", "ENG FUEL FLOW GPH:1"]) {
      Object.defineProperty(sim.vars, name, { get: () => 0, set() {} });
    }
    sim.running = () => true;
    const page = efb.open();
    skyDemon.save(route(EDAA, EDBB, { performance }), { ago: 3600 });
    await pilot.prepare();
    await pilot.depart(EDBB);
    await pilot.flyTo(along(EDAA, 90, 6));
    skyDemon.save(route(EDBB, EDCC, { performance }));
    await pilot.flyTo(EDBB);
    await pilot.land();
    await pilot.taxi(20);
    const said = page.said("landed");
    assert.match(
      said,
      /Flight time \| 0:0\d \| 0:07 \| .* Distance \| NM \| 1\d \| 14 \| /,
    );
    assert.doesNotMatch(said, /Fuel|Engine/);
    assert.match(
      page.said("nextRouteCard"),
      /Set the parking brake and stand for 30 seconds: it is then sent, and the cockpit is set$/,
    );
    pilot.set({ "GROUND VELOCITY": 0 });
    pilot.brake(true);
    await pilot.stand(90);
    assert.deepEqual(efb.sent, ["EDAA VRP01 EDBB", "EDBB VRP01 EDCC"]);
    assert.ok(!page.busy("nextRouteCard"));
  }));

test("a flight begun in the air: the touchdown and the airport, neither time, way nor fuel", () =>
  session(
    { avionics: null, at: along(EDAA, 90, 5), begunInAir: true },
    async ({ pilot, efb }) => {
      const page = efb.open();
      pilot.powerOn();
      pilot.set({
        "SIM ON GROUND": 0,
        "PLANE ALT ABOVE GROUND": 3000,
        "GROUND VELOCITY": 100,
      });
      pilot.startEngine();
      pilot.touchdownFps = 3;
      await pilot.flyTo(EDBB);
      await pilot.land();
      await pilot.taxi(20);
      const said = page.said("landed");
      assert.match(
        said,
        /^Landed at EDBB \| 5 of 5 stars \| \d\d:\d\dZ .*\| 180 ft\/min /,
      );
      assert.doesNotMatch(said, /Flight time|Distance|Planned/);
    },
  ));

test("the page opened again after the landing shows the same, with its points unfolded by a tap", () =>
  session({ avionics: null }, async (world) => {
    const { pilot, efb } = world;
    const page = efb.open();
    await flown(world, NEXT);
    await pilot.arrive(EDBB);
    const again = efb.open();
    const parts = ["landed", "nextRouteCard", "pointsLine", "statusBar"];
    for (const name of parts) {
      assert.notEqual(page.said(name), "", name);
      assert.equal(again.said(name), page.said(name), name);
    }
    assert.ok(!again.shown("pointsMore"));
    again.tap("pointsFold");
    assert.match(
      again.said("pointsMore"),
      /^Aa - Bb \| Over \| Plan .* \| EDAA \| .* \| takeoff \| .* \| VRP01 \| .* \| EDBB \| /,
    );
  }));
