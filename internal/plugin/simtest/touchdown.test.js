// Where on a runway the aircraft touched down, on the EFB app's page after
// the landing: by the sim's note of it and its airport's runways.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { session } = require("./world.js");
const { EDAA, EDBB, route } = require("./places.js");
const { along, courseTo } = require("./sim.js");

/** Gives airport a runway 09/27, 1000 m long, in the sim of world, with more. */
function withRunway(world, airport, more = {}) {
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
    ...more,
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
          /^Landed at EDBB \| 4 and a half of 5 stars \| .* \| Approach \| 4 of 5 stars \| : By eye, a bit low at first \| .* \| Landing \| 5 of 5 stars \| : Soft, in the touchdown zone \| RWY 09, 2\d0 m past the threshold \| \u00b7 \| on the centre line \| \u00b7 \| 0 kt crosswind .* \| 162 \| ft\/min/;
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

test("a bounce costs the landing a star, not the aircraft settling on its wheels, and the page opened again says the same", () =>
  session({ avionics: null }, async (world) => {
    const { pilot, skyDemon, efb } = world;
    withRunway(world, EDBB);
    const page = efb.open();
    skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
    await pilot.prepare();
    await pilot.depart(EDBB);
    pilot.touchdownFps = 1.5;
    await pilot.flyTo(EDBB);
    await pilot.approach();
    await world.run(1);
    pilot.set({ "SIM ON GROUND": 0, "PLANE ALT ABOVE GROUND": 5 });
    await world.run(3);
    pilot.touchdownFps = 4;
    pilot.touchDown();
    await world.run(1);
    pilot.touchdownFps = 0.02;
    pilot.touchDown();
    await pilot.taxi(60);
    const said =
      /^Landed at EDBB \| 3 and a half of 5 stars \| .* \| Landing \| 3 of 5 stars \| : Firm, bounced once \| RWY 09, 2\d0 m past .* \| 240 \| ft\/min/;
    assert.match(page.said("landed"), said);
    assert.match(efb.open().said("landed"), said);
  }));

test("the takeoff has its line in the summary, and the log what was seen of it, from the roll to 500 ft", () =>
  session({ avionics: null }, async (world) => {
    const { pilot, skyDemon, efb } = world;
    const course = courseTo(EDAA, EDBB);
    // It taxies 300 m before it rolls.
    const { lat, lon } = along(EDAA, course, 700 / 1852);
    const more = { latitude: lat, longitude: lon, direction: course };
    withRunway(world, EDAA, { ...more, width: 30, primaryThresholdLength: 0 });
    withRunway(world, EDBB);
    const page = efb.open();
    skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
    await pilot.prepare();
    await pilot.depart(EDBB);
    pilot.touchdownFps = 2.7;
    await pilot.flyTo(EDBB);
    await pilot.land();
    await pilot.taxi(40);
    assert.match(
      page.said("landed"),
      /^Landed at EDBB \| .* \| Takeoff \| 5 of 5 stars \| : Straight \| 0 kt crosswind .* \| Approach \| .* \| Landing \| /,
    );
    efb.log.told(
      /^takeoff: RWY \d\d of EDAA: 5 stars: Straight, .* m rolled, /,
    );
  }));

/**
 * Flies world to EDBB by the needles of its ILS, whose glideslope of 3.0°
 * begins aimM behind the threshold, off its path by off, in metres, at d
 * metres from the threshold, and lands. Returns the app's page.
 * @param {(d: number) => number} off
 */
async function byIls(world, aimM, off) {
  const { pilot, skyDemon, sim, efb } = world;
  const RAD = Math.PI / 180;
  const ils = {
    freqMHz: 110.3,
    hasGlideslope: true,
    glideslopeAngle: 3,
    localizerCourse: 90,
    localizerWidth: 5,
    magvar: 0,
  };
  withRunway(world, EDBB, { primaryILSFrequency: ils });
  const page = efb.open();
  skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
  await pilot.prepare();
  await pilot.depart(EDBB);
  pilot.touchdownFps = 1.5;
  await pilot.flyTo(along(EDBB, 270, 5));
  // The displaced threshold, 400 m before the middle.
  const threshold = along(EDBB, 270, 400 / 1852);
  const left = () =>
    (threshold.lon - sim.position().lon) *
    111195 *
    Math.cos(threshold.lat * RAD);
  pilot.set({ "GROUND VELOCITY": 75, "GPS GROUND TRUE TRACK": 90 });
  for (let d = left(); d > 60; d = left()) {
    const h = (d + aimM) * Math.tan(3 * RAD) + off(d);
    pilot.set({
      "PLANE ALT ABOVE GROUND": h / 0.3048,
      "NAV ACTIVE FREQUENCY:1": 110.3,
      "NAV HAS LOCALIZER:1": 1,
      "NAV HAS GLIDE SLOPE:1": 1,
      "NAV RADIAL ERROR:1": 0,
      "NAV GLIDE SLOPE ERROR:1": 3 - Math.atan(h / (d + aimM)) / RAD,
    });
    await world.run(1);
  }
  pilot.set({ "PLANE ALT ABOVE GROUND": 30 });
  await world.run(6);
  pilot.set({ "PLANE ALTITUDE": 500 });
  pilot.touchDown();
  await world.run(3);
  await pilot.taxi(60);
  return page;
}

test("an ILS flown to the runway: the approach's stars beside the landing's, and both together, the page opened again too", () =>
  session({ avionics: null }, async (world) => {
    const { efb } = world;
    // By hand: high as the glideslope came in.
    const page = await byIls(
      world,
      290,
      (d) => 58 * Math.exp(-Math.pow((d - 7400) / 900, 2)),
    );
    const said =
      /^Landed at EDBB \| 4 and a half of 5 stars \| .* \| Approach \| 4 of 5 stars \| : ILS 09, a bit high at first \| localizer within \u00bd dot \| \u00b7 \| glideslope up to 1\.\d dots high \| Landing \| 5 of 5 stars \| : Very soft, in the touchdown zone \| .* \| 90 \| ft\/min/;
    assert.match(page.said("landed"), said);
    assert.match(efb.open().said("landed"), said);
    efb.log.told(
      /^approach to RWY 09: straight from \d+ ft, \d\.\d NM; NAV1 110\.30, its ILS, localizer needle none, glideslope needle 3\.0\u00b0, 1\d m over the threshold; 4 stars: ILS 09, /,
    );
  }));

test("an ILS whose glideslope crosses the threshold at 44 m in the sim, flown by its needle: the approach isn't high, and the log says why", () =>
  session({ avionics: null }, async (world) => {
    const page = await byIls(world, 840, () => 0);
    assert.match(
      page.said("landed"),
      / Approach \| 5 of 5 stars \| : ILS 09, [^|]*\| localizer within ½ dot \| · \| glideslope within ½ dot /,
    );
    world.efb.log.told(
      /glideslope needle 3\.0°, 4\d m over the threshold, too high: from the usual path up to it is right; 5 stars: ILS 09, /,
    );
  }));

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
