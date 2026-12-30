// Taxiing in, on the EFB app's page Flight: the frequencies of the airport
// landed at stand above the flight summed up until the engine stops on
// blocks, whatever route is next, where the aircraft landed, or should the
// EFB load anew; and the pilot log below doesn't say again what that has.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { session } = require("./world.js");
const { EDAA, EDBB, EDCC, airport, route } = require("./places.js");
const { along } = require("./sim.js");

const AIRCRAFT = [
  ["with a G1000", "G1000"],
  ["without a route plugin", null],
];
// With it, the flight summed up has "Point by point".
const performance = {
  cruise: "Normal",
  trueAirspeed: true,
  entries: [{ levelFt: 0, kt: 110, burn: 26 }],
};
const STBY = "COM STANDBY FREQUENCY:1";
const AT_EDAA = "ATIS 123.130 | TWR 118.300 | GND 121.900";
const AT_EDBB = "RADIO 122.500";
const AT_EDCC = "RADIO 123.650";

/** Flies from EDAA towards EDBB, more of the route's, to 6 NM out. */
async function onTheWay({ pilot, skyDemon, efb }, more) {
  const page = efb.open();
  skyDemon.save(route(EDAA, EDBB, { performance, ...more }), { ago: 3600 });
  await pilot.prepare();
  await pilot.depart(EDBB);
  await pilot.flyTo(along(EDAA, 90, 6));
  return page;
}

for (const [aircraft, avionics] of AIRCRAFT) {
  const flies = (what, fn) =>
    test(aircraft + ", " + what, () => session({ avionics }, fn));

  flies(
    "one route: the destination's frequencies stand above the summary until the engine stops, also stopped and started on the way, the log not below it",
    async (world) => {
      const { pilot, cockpit } = world;
      const page = await onTheWay(world);
      await pilot.flyTo(EDBB);
      await pilot.approach();
      await world.run(2);
      // Rolling out nothing moves.
      assert.equal(page.said("taxiIn"), "");
      assert.ok(page.said("calls").includes(AT_EDBB));
      await pilot.taxi(20);
      assert.equal(page.said("calls"), "");
      assert.equal(page.said("taxiIn"), AT_EDBB);
      assert.match(page.said("landed"), /^Landed at EDBB/);
      assert.ok(page.shown("pointsFold"));
      assert.equal(page.said("logBox"), "");
      pilot.set({ [STBY]: 118.3 });
      page.tapIn("taxiIn", "data-tune", "com 122.500");
      await pilot.taxi(2);
      assert.equal(cockpit.read(STBY), 122.5);
      assert.equal(page.said("taxiIn"), AT_EDBB + " | COM1 standby 122.500");
      // It stops short of the stand, and starts again: the summary goes, the
      // log is back.
      pilot.stopEngine();
      await pilot.stand(3);
      assert.ok(page.said("taxiIn").startsWith(AT_EDBB));
      pilot.startEngine();
      await pilot.taxi(10);
      assert.ok(page.said("taxiIn").startsWith(AT_EDBB));
      assert.ok(!page.shown("landedCard"));
      assert.match(page.said("log"), /^Aa - Bb /);
      assert.ok(!page.said("log").includes(AT_EDBB));
      await pilot.park();
      await pilot.stand(30);
      assert.ok(page.said("taxiIn").startsWith(AT_EDBB));
      await pilot.shutDown(8);
      assert.equal(page.said("taxiIn"), "");
    },
  );

  for (const [when, inAir] of [
    ["saved in flight", true],
    ["that comes as the aircraft taxies in", false],
  ]) {
    flies(
      "the next route " +
        when +
        ": the frequencies of where it landed stay above the summary, its own log below",
      async (world) => {
        const { pilot, skyDemon } = world;
        const page = await onTheWay(world);
        const next = route(EDBB, EDCC);
        if (inAir) {
          skyDemon.save(next);
          await world.run(12);
        }
        await pilot.flyTo(EDBB);
        await pilot.land();
        await pilot.taxi(10);
        if (!inAir) {
          assert.equal(page.said("logBox"), "");
          skyDemon.save(next);
        }
        for (let i = 0; i < 6; i++) {
          await pilot.taxi(5);
          assert.equal(page.said("taxiIn"), AT_EDBB);
        }
        assert.match(page.said("landed"), /^Landed at EDBB/);
        assert.match(page.said("nextRouteCard"), /^Next: EDBB-EDCC/);
        assert.match(page.said("log"), /^Bb - Cc /);
        assert.ok(!page.said("log").includes(AT_EDBB));
        await pilot.park();
        assert.equal(page.said("taxiIn"), AT_EDBB);
        await pilot.shutDown(8);
        assert.equal(page.said("taxiIn"), "");
        // The next flight begins: the start's, in its log.
        await pilot.stand(30);
        pilot.startEngine();
        await pilot.stand(3);
        assert.equal(page.said("taxiIn"), "");
        assert.ok(page.said("log").includes(AT_EDBB));
      },
    );
  }

  for (const [what, more] of [
    ["the alternate", { alternate: EDCC }],
    ["an airport off the route", {}],
  ]) {
    flies(
      "landed at " + what + ": its frequencies, not the destination's",
      async (world) => {
        const { pilot, skyDemon } = world;
        const page = await onTheWay(world, more);
        await pilot.flyTo(EDCC);
        await pilot.land();
        await pilot.taxi(40);
        assert.match(page.said("landed"), /^Landed at EDCC/);
        assert.equal(page.said("taxiIn"), AT_EDCC);
        // Nothing else has the points.
        assert.ok(!page.shown("pointsFold"));
        assert.match(page.said("log"), /^Aa - Bb /);
        assert.ok(!page.said("log").includes("RADIO"));
        skyDemon.save(route(EDCC, EDAA));
        await pilot.taxi(30);
        assert.equal(page.said("taxiIn"), AT_EDCC);
        await pilot.park();
        await pilot.shutDown(8);
        assert.equal(page.said("taxiIn"), "");
      },
    );
  }

  flies(
    "landed where MSFS has no airport: none, nor the destination's",
    async (world) => {
      const { pilot } = world;
      const page = await onTheWay(world);
      await pilot.flyTo(along(EDAA, 60, 8));
      await pilot.land();
      await pilot.taxi(40);
      assert.match(page.said("landed"), /^Landed \|/);
      assert.equal(page.said("taxiIn"), "");
      assert.ok(!page.said("log").includes("RADIO"));
    },
  );

  // An airport 3 NM from the destination, which counts as that by its
  // distance alone.
  const EDXX = airport("EDXX", "Xx", 49.95, 7.35, [
    [8, 120.3, "APPROACH"],
    [6, 119.9, "TOWER"],
  ]);
  EDXX.facility.runways = [
    {
      latitude: EDXX.lat,
      longitude: EDXX.lon,
      designation: "13-31",
      direction: 130,
      length: 1000,
      primaryThresholdLength: 0,
      secondaryThresholdLength: 0,
      designatorCharPrimary: 0,
      designatorCharSecondary: 0,
    },
  ];

  flies(
    "landed on the runway of an airport beside the destination: its frequencies, by its name, but its Approach",
    async (world) => {
      const { pilot, sim } = world;
      sim.facilities = sim.facilities.concat(EDXX.facility);
      const page = await onTheWay(world);
      pilot.touchdownFps = 2.7;
      await pilot.flyTo(along(EDXX, 310, 2));
      await pilot.flyTo(EDXX);
      await pilot.land();
      await pilot.taxi(10);
      assert.match(page.said("landed"), /^Landed at EDXX \|.*RWY 13, /);
      assert.equal(page.said("taxiIn"), "TWR 119.900");
      await pilot.park();
      assert.equal(page.said("taxiIn"), "TWR 119.900");
      await pilot.shutDown(8);
      assert.equal(page.said("taxiIn"), "");
    },
  );

  flies(
    "another airport nearer than the destination landed at: that one's all along, also as the engine stopped and started again",
    async (world) => {
      const { pilot, sim } = world;
      sim.facilities = sim.facilities.concat(EDXX.facility);
      const page = await onTheWay(world);
      await pilot.flyTo(along(EDBB, 180, 2));
      await pilot.land();
      await pilot.taxi(20);
      assert.match(page.said("landed"), /^Landed at EDBB/);
      assert.equal(page.said("taxiIn"), AT_EDBB);
      pilot.stopEngine();
      await pilot.stand(2);
      pilot.startEngine();
      await pilot.taxi(30);
      assert.equal(page.said("taxiIn"), AT_EDBB);
    },
  );

  flies(
    "MSFS moves the aircraft to another airport, or restarts the flight, while taxiing in: none of where it was",
    async (world) => {
      const { pilot, msfs } = world;
      const page = await onTheWay(world);
      await pilot.flyTo(EDBB);
      await pilot.land();
      await pilot.taxi(10);
      assert.equal(page.said("taxiIn"), AT_EDBB);
      msfs.move(EDCC);
      await pilot.stand(5);
      assert.equal(page.said("taxiIn"), "");
      await pilot.taxi(20);
      assert.equal(page.said("taxiIn"), "");
      // The next landing's.
      await pilot.takeOff(180);
      await pilot.flyTo(EDAA);
      await pilot.land();
      await pilot.taxi(10);
      assert.equal(page.said("taxiIn"), AT_EDAA);
      // On again at its start, an engine running, as a flight ready to go.
      msfs.restartFlight();
      pilot.powerOn();
      pilot.startEngine();
      // Until SkyDemonConnect tells the app.
      await pilot.stand(15);
      for (let i = 0; i < 20; i++) {
        await pilot.stand(1);
        assert.equal(page.said("taxiIn"), "");
      }
      assert.match(page.said("log"), /GND 121\.900/);
    },
  );

  flies(
    "a touch and go shows none, the landing after it does",
    async (world) => {
      const { pilot } = world;
      const page = await onTheWay(world);
      await pilot.flyTo(EDBB);
      await pilot.touchAndGo();
      assert.equal(page.said("taxiIn"), "");
      await pilot.flyTo(along(EDBB, 90, 2));
      assert.equal(page.said("taxiIn"), "");
      await pilot.flyTo(EDBB);
      await pilot.land();
      await pilot.taxi(20);
      assert.equal(page.said("taxiIn"), AT_EDBB);
      // Off again without a stop.
      await pilot.takeOff(270);
      assert.equal(page.said("taxiIn"), "");
      await pilot.flyTo(EDAA);
      await pilot.land();
      await pilot.taxi(20);
      assert.equal(page.said("taxiIn"), AT_EDAA);
    },
  );

  flies("a flight without a route: those of where it lands", async (world) => {
    const { pilot, sim, efb } = world;
    // Without a tower, its Approach stays: it may be all there is.
    const { facility } = airport("EDCC", "Cc", EDCC.lat, EDCC.lon, [
      [8, 120.3, "APPROACH"],
      [3, 123.65, "RADIO"],
    ]);
    sim.facilities = sim.facilities.map((f) =>
      f === EDCC.facility ? facility : f,
    );
    const page = efb.open();
    await pilot.prepare();
    await pilot.depart(EDCC);
    await pilot.arrive(EDCC);
    assert.equal(page.said("taxiIn"), "APP 120.300 | " + AT_EDCC);
    await pilot.shutDown(8);
    assert.equal(page.said("taxiIn"), "");
  });

  flies(
    "the EFB loads anew while taxiing in: the frequencies are back until the engine stops, once it stopped or at the start none",
    async (world) => {
      const { pilot, skyDemon } = world;
      await onTheWay(world, { alternate: EDCC });
      skyDemon.save(route(EDCC, EDAA));
      await pilot.flyTo(EDCC);
      await pilot.land();
      // Also a while after the engine stopped on the way.
      await pilot.taxi(20);
      pilot.stopEngine();
      await pilot.stand(3);
      pilot.startEngine();
      await pilot.taxi(90);
      world.reloadEfb();
      const page = world.efb.open();
      await pilot.taxi(20);
      assert.equal(page.said("taxiIn"), AT_EDCC);
      assert.ok(!page.shown("landedCard"));
      assert.ok(!page.said("log").includes(AT_EDCC));
      await pilot.park();
      await pilot.stand(20);
      assert.equal(page.said("taxiIn"), AT_EDCC);
      await pilot.shutDown(8);
      assert.equal(page.said("taxiIn"), "");
      await pilot.stand(30);
      world.reloadEfb();
      const again = world.efb.open();
      pilot.startEngine();
      await pilot.stand(20);
      assert.equal(again.said("taxiIn"), "");
      // Nor once it flies.
      await pilot.taxi(20);
      await pilot.takeOff(180);
      assert.equal(again.said("taxiIn"), "");
    },
  );
}
