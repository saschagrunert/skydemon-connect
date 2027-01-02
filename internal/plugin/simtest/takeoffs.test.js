// Off the ground otherwise than by a takeoff roll with the engine running:
// two flights of an aircraft without an engine, moved over to another
// stand by slew, and a helicopter that hovers out.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { session } = require("./world.js");
const { EDAA, EDBB, EDCC, route } = require("./places.js");
const { along } = require("./sim.js");

const AIRCRAFT = [
  ["with a G1000", "G1000"],
  ["without a route plugin", null],
];

// The profile a route's planned time comes from.
const performance = {
  cruise: "Normal",
  trueAirspeed: true,
  taxiFuel: 0,
  entries: [{ levelFt: 3000, kt: 110, burn: 35 }],
};

/** Has the aircraft of sim show no engine, as a glider, though it moves. */
function withoutEngine(sim) {
  for (const name of ["ENG COMBUSTION:1", "ENG FUEL FLOW GPH:1"]) {
    Object.defineProperty(sim.vars, name, { get: () => 0, set() {} });
  }
  sim.running = () => true;
}

/** Lands where the aircraft flew to, and stands there on the brake. */
async function landAndStand(pilot, seconds) {
  await pilot.land();
  pilot.brake(true);
  await pilot.stand(seconds);
}

// The flight summed up beside its plan.
const PLANNED = /\| Planned \| .*Flight time \| 0:\d\d \| 0:\d\d \| /;

/** The flight's time in minutes, by what the page sums it up with. */
function flightMinutes(page) {
  const said = page.said("landed");
  const [, hours, minutes] = /Flight time \| (\d+):(\d\d)/.exec(said) || [];
  assert.ok(minutes, said);
  return Number(hours) * 60 + Number(minutes);
}

for (const [aircraft, avionics] of AIRCRAFT) {
  test(
    aircraft +
      ", a takeoff rejected after a hop: the page waits for the next, the flight's own",
    () =>
      session({ avionics }, async (world) => {
        const { pilot, skyDemon, sim, clock, efb } = world;
        const page = efb.open();
        skyDemon.save(route(EDAA, EDBB, { performance }), { ago: 3600 });
        await pilot.prepare();
        pilot.startEngine();
        await pilot.stand(20);
        await pilot.taxi(60, 90);
        await pilot.roll(8, 55, 90);
        pilot.set({ "SIM ON GROUND": 0, "PLANE ALT ABOVE GROUND": 20 });
        await world.run(3);
        pilot.set({ "SIM ON GROUND": 1, "PLANE ALT ABOVE GROUND": 0 });
        await pilot.roll(5, 45, 90);
        await pilot.taxi(5, 270);
        assert.equal(efb.times().takeoff, null);
        assert.ok(!page.shown("landedCard"));
        assert.match(page.said("nextCard"), /^Next \| VRP01 /);
        await pilot.taxi(120, 270);

        const from = clock.zulu();
        await pilot.depart(EDBB);
        assert.ok(efb.times().takeoff > from, "the takeoff's time");
        assert.equal(efb.passed()[0], efb.times().takeoff);
        await pilot.arrive(EDBB);
        assert.match(page.said("landed"), PLANNED);
        // Of the second takeoff alone.
        assert.ok(flightMinutes(page) < 9);
        assert.equal(sim.onGround(), true);
      }),
  );

  for (const [what, second] of [
    ["the same round trip again", null],
    ["the next route", route(EDBB, EDCC, { performance })],
  ]) {
    test(
      aircraft +
        " but no engine, " +
        what +
        " after a stand: its own takeoff, flight time and pilot log",
      () =>
        session({ avionics }, async (world) => {
          const { pilot, skyDemon, clock, efb } = world;
          withoutEngine(world.sim);
          const page = efb.open();
          const first = route(EDAA, second ? EDBB : EDAA, { performance });
          const via = first.points[1];
          skyDemon.save(first, { ago: 3600 });
          await pilot.prepare();
          await pilot.depart(via);
          await pilot.flyTo(via);
          await pilot.flyTo(second ? EDBB : EDAA);
          await landAndStand(pilot, 1200);
          assert.ok(flightMinutes(page) < 15);
          assert.match(page.said("landed"), PLANNED);
          if (second) {
            skyDemon.save(second);
            await pilot.stand(30);
          }
          page.tap("cockpitTab");

          const from = clock.zulu();
          const next = second ? second.points[1] : via;
          await pilot.depart(next);
          assert.ok(efb.times().takeoff > from, "the takeoff's time");
          assert.match(page.said("nextCard"), /^Next \| VRP01 /);
          assert.deepEqual(efb.passed().slice(1), [null, null]);
          assert.ok(page.shown("flightPage"));
          await pilot.flyTo(next);
          await pilot.flyTo(second ? EDCC : EDAA);
          await landAndStand(pilot, 60);
          assert.ok(flightMinutes(page) < 15);
          assert.match(page.said("landed"), PLANNED);
        }),
    );
  }

  test(
    aircraft +
      ", moved by a fast slew to the start of a route saved before the flight: a move, no flight, and the route goes there",
    () =>
      session({ avionics }, async (world) => {
        const { pilot, skyDemon, sim, efb } = world;
        skyDemon.save(route(EDBB, EDCC), { ago: 3600 });
        await pilot.stand(30);
        assert.match(efb.status.last, /^No route for this flight: /);
        for (let i = 0; i <= 10; i++) {
          sim.climb = { toFt: 500, fpm: 0 };
          pilot.set({
            "IS SLEW ACTIVE": 1,
            "SIM ON GROUND": 0,
            "PLANE ALT ABOVE GROUND": 500,
            "GROUND VELOCITY": 400,
          });
          sim.moveTo(along(EDAA, 90, 1.4 * i));
          await world.run(1);
        }
        sim.moveTo(EDBB);
        pilot.set({
          "IS SLEW ACTIVE": 0,
          "SIM ON GROUND": 1,
          "PLANE ALT ABOVE GROUND": 0,
          "GROUND VELOCITY": 0,
        });
        await pilot.stand(10);
        pilot.powerOn();
        await pilot.stand(60);
        assert.match(
          efb.status.last,
          / EDBB-EDCC loaded$|^Handed to the avionics/,
        );
        assert.equal(efb.times().takeoff, null);
        await pilot.depart(EDCC);
        assert.notEqual(efb.times().takeoff, null);
      }),
  );

  for (const kt of [0, 60]) {
    test(
      aircraft +
        ", moved to another stand by slew, " +
        kt +
        " kt shown: no takeoff, nor a landing, and the flight's times are its own",
      () =>
        session({ avionics }, async (world) => {
          const { pilot, skyDemon, sim, efb } = world;
          const page = efb.open();
          skyDemon.save(route(EDAA, EDBB, { performance }), { ago: 3600 });
          await pilot.prepare();
          pilot.startEngine();
          await pilot.stand(20);
          // Up to 200 ft, over a mile in 10 s, and down again.
          const heights = [10, 80, ...Array(10).fill(200), 80, 10];
          for (const [i, ft] of heights.entries()) {
            sim.climb = { toFt: ft, fpm: 0 };
            pilot.set({
              "IS SLEW ACTIVE": 1,
              "SIM ON GROUND": 0,
              "PLANE ALT ABOVE GROUND": ft,
              "GROUND VELOCITY": kt,
            });
            sim.moveTo(along(EDAA, 40, Math.min(1, Math.max(0, i - 1) / 10)));
            await world.run(1);
          }
          pilot.set({
            "SIM ON GROUND": 1,
            "PLANE ALT ABOVE GROUND": 0,
            "GROUND VELOCITY": 0,
          });
          await world.run(1);
          pilot.set({ "IS SLEW ACTIVE": 0 });
          await pilot.stand(20);
          assert.equal(efb.times().takeoff, null);
          assert.equal(efb.times().landing, null);
          assert.equal(page.said("landed"), "");

          await pilot.taxi(200);
          const from = world.clock.zulu();
          await pilot.takeOff(90);
          assert.ok(efb.times().takeoff > from, "the takeoff's time");
          await pilot.arrive(EDBB);
          await pilot.shutDown();
          assert.match(page.said("landed"), PLANNED);
        }),
    );
  }

  test(
    aircraft +
      ", brought from cruise to the destination by slew: the flight has its takeoff, and its landing there",
    () =>
      session({ avionics }, async (world) => {
        const { pilot, skyDemon, sim, efb } = world;
        const page = efb.open();
        skyDemon.save(route(EDAA, EDBB, { performance }), { ago: 3600 });
        await pilot.prepare();
        await pilot.depart(EDBB);
        await pilot.flyTo(along(EDAA, 90, 4));
        const takeoff = efb.times().takeoff;
        assert.notEqual(takeoff, null);
        sim.climb = { toFt: 100, fpm: 0 };
        for (const nm of [5, 7, 9, 11, 13]) {
          pilot.set({ "IS SLEW ACTIVE": 1, "PLANE ALT ABOVE GROUND": 100 });
          sim.moveTo(along(EDAA, 90, nm));
          await world.run(1);
        }
        sim.moveTo(EDBB);
        pilot.set({
          "SIM ON GROUND": 1,
          "PLANE ALT ABOVE GROUND": 0,
          "GROUND VELOCITY": 0,
        });
        await world.run(3);
        pilot.set({ "IS SLEW ACTIVE": 0 });
        await pilot.stand(20);
        await pilot.shutDown();
        assert.equal(efb.times().takeoff, takeoff);
        assert.ok(efb.times().landing > takeoff, "the landing's time");
        assert.match(
          page.said("landed"),
          /^Landed at EDBB.*Flight time \| 0:\d\d \| 0:\d\d \|/,
        );
      }),
  );

  test(
    aircraft +
      ", a helicopter that hovers out with other fuel than planned: warned once, before it flies off",
    () =>
      session({ avionics }, async (world) => {
        const { pilot, skyDemon, sim, efb } = world;
        const loads = [{ name: "Fuel", fuel: true, amount: 60 }];
        skyDemon.save(route(EDAA, EDBB, { loads }), { ago: 3600 });
        efb.log.expectError(/^Before takeoff: fuel /);
        // Else the set-up loads the fuel.
        pilot.brake(false);
        await pilot.stand(20);
        const warned = () => efb.notifications.count(/^Before takeoff: /);
        assert.equal(warned(), 0);
        pilot.startEngine();
        await pilot.stand(30);
        pilot.powerOn();
        await pilot.stand(30);
        // As the engine runs with the cockpit set, not again as it hovers.
        assert.equal(warned(), 1);
        sim.climb = { toFt: 8, fpm: 60 };
        pilot.set({ "SIM ON GROUND": 0, "GROUND VELOCITY": 12 });
        await world.run(60);
        assert.equal(warned(), 1);
        await pilot.climbOut();
        await pilot.arrive(EDBB);
        assert.equal(warned(), 1);
      }),
  );
}
