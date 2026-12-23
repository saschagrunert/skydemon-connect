// A Direct-To active in the avionics as a route is loaded in flight: they
// go on with it while the route has its point, else to the nearest leg.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { session } = require("./world.js");
const { EDAA, EDBB, route } = require("./places.js");
const { along } = require("./sim.js");

const AVIONICS = ["G1000", "G3000", "G3X Touch"];

/**
 * A route from EDAA to EDBB by a reporting point at each of nm from EDAA,
 * a mile left of the straight line: user waypoints, VRP01 and so on.
 */
function by(...nm) {
  const r = route(EDAA, EDBB);
  const [from, , to] = r.points;
  const points = nm.map((d) =>
    Object.assign({ type: "ReportingPoint" }, along(along(EDAA, 90, d), 0, 1)),
  );
  return Object.assign(r, { points: [from, ...points, to] });
}

/**
 * Takes off on the route by points 4, 7 and 10 NM out, flies direct as
 * the pilot's Direct-To says, null for none, and loads next in flight.
 * With fails, that load fails once. Returns what the avionics steered to
 * since the Direct-To.
 */
async function loadedOnTheWay(
  { pilot, skyDemon, avionics },
  direct,
  next,
  fails = false,
) {
  skyDemon.save(by(4, 7, 10), { ago: 3600 });
  await pilot.prepare();
  await pilot.depart(EDBB);
  await pilot.flyTo(along(EDAA, 90, 3));
  if (direct) {
    avionics.directTo(...direct);
  }
  await pilot.world.run(1);
  const before = avionics.steered.length - 1;
  if (fails) {
    avionics.log.expectError(/FMS fails|not loaded .*, trying again/);
    avionics.failNext();
  }
  skyDemon.save(next);
  await pilot.world.run(12);
  pilot.answer("LOAD");
  if (fails) {
    // That LOAD stands for the load tried again too.
    await pilot.world.run(1);
    pilot.world.monitor.occasion(true);
  }
  await pilot.world.run(12);
  return avionics.steered.slice(before);
}

for (const avionics of AVIONICS) {
  test(
    "with a " +
      avionics +
      ", a route loaded in flight that still has the point of the Direct-To, under another name by then: they never steer to another leg",
    () =>
      session({ avionics }, async (world) => {
        const on = await loadedOnTheWay(world, ["VRP03", 77], by(7, 10));
        // The point 10 NM out is the second by now.
        assert.deepEqual(on, ["direct VRP03 on 77", "direct VRP02 on 77"]);
        assert.deepEqual(world.avionics.flightPlan(), [
          "EDAA",
          "VRP01",
          "VRP02",
          "EDBB",
        ]);
      }),
  );

  test(
    "with a " +
      avionics +
      ", a route loaded in flight without the point of the Direct-To: on to the nearest leg",
    () =>
      session({ avionics }, async (world) => {
        const on = await loadedOnTheWay(world, ["VRP02"], by(4, 10));
        assert.deepEqual(on, ["direct VRP02", "VRP01"]);
      }),
  );

  test(
    "with a " +
      avionics +
      ", a route by the same point out and back, loaded in flight on a Direct-To to it on the way out: they don't go on to the way back",
    () =>
      session({ avionics }, async (world) => {
        const { pilot, skyDemon } = world;
        const there = (levelFt) =>
          Object.assign(by(6, 10, 6, 11), { levelFt, name: "Out and back" });
        skyDemon.save(there(3000), { ago: 3600 });
        await pilot.prepare();
        await pilot.depart(EDBB);
        await pilot.flyTo(along(EDAA, 90, 3));
        world.avionics.directTo("VRP01");
        await pilot.world.run(1);
        const before = world.avionics.steered.length - 1;
        skyDemon.save(there(4000));
        await pilot.world.run(12);
        pilot.answer("LOAD");
        await pilot.world.run(12);
        assert.equal(world.avionics.loads, 2);
        assert.deepEqual(world.avionics.steered.slice(before), [
          "direct VRP01",
        ]);
      }),
  );

  test(
    "with a " +
      avionics +
      ", a load in flight that fails half-way: tried again, on with the Direct-To",
    () =>
      session({ avionics }, async (world) => {
        const on = await loadedOnTheWay(world, ["VRP03"], by(7, 10), true);
        assert.equal(on.at(-1), "direct VRP02");
        assert.equal(world.avionics.inAir, 2);
      }),
  );
}

test("the Direct-To the G3X Touch makes itself to the departure, still active: a route loaded in flight doesn't turn back there", () =>
  session({ avionics: "G3X Touch" }, async (world) => {
    const on = await loadedOnTheWay(world, null, by(7, 10));
    assert.deepEqual(on, ["direct EDAA", "VRP01"]);
  }));

// Not the G3X Touch, whose own one to such a point replaces the route.
for (const avionics of ["G1000", "G3000"]) {
  test(
    "with a " +
      avionics +
      ", a route loaded in flight on a Direct-To to a point off the route: they go on with it",
    () =>
      session({ avionics }, async (world) => {
        const on = await loadedOnTheWay(world, ["OFFRT", 120], by(7, 10));
        assert.deepEqual(on, ["direct OFFRT on 120"]);
      }),
  );
}

test("a Direct-To ends as a route is loaded on the ground, as the G1000 has it", () =>
  session({ avionics: "G1000" }, async ({ pilot, skyDemon, avionics }) => {
    skyDemon.save(by(4, 7, 10), { ago: 3600 });
    await pilot.prepare();
    avionics.directTo("VRP03");
    skyDemon.save(by(7, 10));
    await pilot.world.run(12);
    pilot.answer("LOAD");
    await pilot.world.run(12);
    assert.equal(avionics.flightPlan().length, 4);
    assert.equal(avionics.steered.at(-1), "VRP01");
  }));

test("a Direct-To kept starts no vertical one, which deletes altitudes", () =>
  session({ avionics: "G1000" }, async (world) => {
    await loadedOnTheWay(world, ["EDBB"], by(7, 10));
    // The pilot's own.
    assert.equal(world.avionics.verticalDirectTos, 1);
    assert.equal(world.avionics.steered.at(-1), "direct EDBB");
  }));
