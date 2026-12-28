// Where on a runway the aircraft touched down, on the EFB app's page after
// the landing: by the sim's note of it and its airport's runways.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { session } = require("./world.js");
const { EDAA, EDBB, route } = require("./places.js");
const { along } = require("./sim.js");

/** Gives airport a runway 09/27, 1000 m long, in the sim of world. */
function withRunway(world, airport) {
  const runway = {
    latitude: airport.lat,
    longitude: airport.lon,
    designation: "9-27",
    direction: 90,
    length: 1000,
    primaryThresholdLength: 100,
    secondaryThresholdLength: 0,
    designatorCharPrimary: 0,
    designatorCharSecondary: 0,
  };
  world.sim.facilities = world.sim.facilities.map((f) =>
    f === airport.facility ? Object.assign({}, f, { runways: [runway] }) : f,
  );
}

for (const avionics of ["G1000", null]) {
  test(
    (avionics ? "with a G1000" : "without a route plugin") +
      ", a flight by its route: the touchdown has its place on the runway, and the log what the sim noted",
    () =>
      session({ avionics }, async (world) => {
        const { pilot, skyDemon, efb } = world;
        withRunway(world, EDBB);
        const page = efb.open();
        skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
        await pilot.prepare();
        await pilot.depart(EDBB);
        pilot.touchdownFps = 2.7;
        await pilot.flyTo(EDBB);
        await pilot.land();
        await pilot.taxi(40);
        // 0.1 NM short of the airport's position, the runway's middle.
        const said =
          /Touchdown \| 160 ft\/min \| RWY 09, 2\d0 m past the threshold \| 0 kt crosswind/;
        assert.match(page.said("landed"), said);
        efb.log.told(
          /^touchdown: the sim notes 162 ft\/min at 50\.0\d+ 7\.34\d+, .* on track 90: RWY 09 of EDBB, 2\d\d m past /,
        );
        // It stays, as the summary does, on the stand and by the next one.
        await pilot.park();
        await pilot.shutDown();
        assert.match(page.said("landed"), said);
      }),
  );
}

test("the landing keeps what it needed as it touched down, whatever is told of the next route", () =>
  session({ avionics: null }, async (world) => {
    const { pilot, skyDemon, skyDemonConnect, efb } = world;
    skyDemonConnect.distances();
    withRunway(world, EDBB);
    skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
    pilot.set({ "TOTAL WEIGHT": 1000 * 2.20462262 });
    await pilot.prepare();
    await pilot.depart(EDBB);
    pilot.touchdownFps = 2.7;
    await pilot.flyTo(EDBB);
    const [end] = efb.fields().rows[1].sums.ends;
    assert.ok(end.needM > 300, String(end.needM));
    await pilot.land();
    await pilot.taxi(40);
    const spot = () => efb.flown().landings[0].notes[0].spot;
    const { airport, end: drawn, m } = spot();
    assert.deepEqual([airport, drawn.name], ["EDBB", "09"]);
    assert.ok(m > 200 && m < 300, String(m));
    assert.deepEqual(
      [drawn.needM, drawn.rollM, drawn.thresholdM, drawn.availableM],
      [end.needM, 200, 100, 900],
    );
    await pilot.park();
    await pilot.shutDown();
    skyDemon.save(route(EDBB, EDAA));
    await world.run(30);
    assert.equal(spot().end.needM, end.needM);
  }));

test("circuits with a bounce: each landing has the rate of its hardest touchdown and the place of its first", () =>
  session({ avionics: null }, async (world) => {
    const { pilot, efb } = world;
    withRunway(world, EDAA);
    const page = efb.open();
    await pilot.prepare();
    await pilot.depart(EDBB);
    for (let n = 1; n <= 2; n++) {
      pilot.touchdownFps = 5 - n;
      await pilot.flyTo(along(EDAA, 90, 5));
      // Down to the east.
      await pilot.flyTo(along(EDAA, 270, 4));
      await pilot.flyTo(EDAA);
      if (n === 1) {
        await pilot.touchAndGo();
      }
    }
    await pilot.approach();
    await world.run(1);
    pilot.set({ "SIM ON GROUND": 0, "PLANE ALT ABOVE GROUND": 5 });
    await world.run(3);
    pilot.touchdownFps = 1;
    pilot.touchDown();
    await world.run(5);
    await pilot.taxi(40);
    const said = page.said("landed");
    const m = (/** @type {RegExp} */ of) => Number((of.exec(said) || [])[1]);
    const first = m(/Z \| 240 \| .*? \| RWY 09, (\d+) m past the threshold/);
    const last = m(/Z \| 180 \| .*? \| RWY 09, (\d+) m past the threshold/);
    // Not 4 s on at 65 kt, 134 m, as the bounce ended.
    assert.ok(Math.abs(last - first) <= 20, said);
  }));
