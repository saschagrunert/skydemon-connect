// A flight of 60 NM by a route with figures of the cruise, the climb and the
// descent, in the night, and the way back: the EFB app calls the descent, has
// the cruise planned beside the one flown and the sun at the landing, and
// before the next flight the cruise it measured. And two flights of a session,
// the first in the night, the second into it.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { session } = require("./world.js");
const { AIRPORTS, EDAA, EDBB, EDCC, airport, route } = require("./places.js");
const { along, distanceNm } = require("./sim.js");

const performance = {
  cruise: "Normal",
  trueAirspeed: true,
  entries: [{ levelFt: 0, kt: 110, burn: 36 }],
  climbFpm: 700,
  climbKias: 75,
  climbBurn: 30,
  descentFpm: 500,
  descentKias: 105,
  descentBurn: 20,
};
const loads = [{ name: "Fuel", fuel: true, amount: 100 }];
const there = along(EDAA, 90, 60);
const EDFF = airport("EDFF", "Ff", there.lat, there.lon, []);
AIRPORTS.push(EDFF);

test("a cruise of 50 NM: beside the plan once steady, the descent called once, the sun at the landing, and before the way back the cruise measured", () =>
  session({}, async (flight) => {
    const { pilot, skyDemon, efb, sim } = flight;
    const page = efb.open();
    skyDemon.save(route(EDAA, EDFF, { loads, performance }), { ago: 3600 });
    await pilot.prepare();
    page.tap("aboutFold");
    assert.doesNotMatch(page.said("aboutMore"), /Measured/);
    await pilot.depart(EDFF);
    sim.climb = { toFt: 3500, fpm: 700 };
    pilot.set({ "GROUND VELOCITY": 120, "GPS GROUND TRUE TRACK": 90 });
    await flight.run(4 * 60);
    assert.doesNotMatch(page.said("live"), /plan/);

    // Level for three minutes and more.
    await flight.run(6 * 60);
    assert.match(
      page.said("live"),
      /^GS \| 120 kt \| TAS 120 \| · \| plan 110 /,
    );
    assert.match(page.said("live"), / Flow \| 45\.4 L\/h \| plan 36\.0 \| · /);
    assert.ok(page.amber("live"));
    assert.match(
      page.said("nextCard"),
      / \| Sunrise 07:\d\dZ \| · \| lands \d h \d\d min before, at night/,
    );
    // It began at night as well.
    assert.ok(!page.amber("nextCard"));

    const CALL = "Descend in 2 min: 500 ft/min to 1,500 ft at EDFF";
    const calls = () =>
      efb.notifications.texts
        .map(({ text }) => text)
        .filter((text) => text.startsWith("Descend"));
    while (calls().length === 0) {
      await flight.run(10);
    }
    assert.deepEqual(calls(), [CALL]);
    // Two minutes before the 4 min from 3,650 to 1,500 ft, and the last mile.
    const toGo = distanceNm(sim.position(), EDFF);
    assert.ok(toGo > 12 && toGo < 16, String(toGo));
    await flight.run(120);
    await pilot.arrive(EDFF);
    assert.deepEqual(calls(), [CALL]);

    skyDemon.save(route(EDFF, EDAA, { loads, performance }));
    await pilot.stand(60);
    assert.match(
      page.said("aboutMore"),
      /Measured 120 kt TAS · 45\.4 L\/h at 4,000 ft; planned 110 · 36\.0/,
    );
  }));

test("a flight in the night, then one by day that lands in the night: the second alone is in amber, though MSFS's flight is the same", () =>
  session({}, async (flight) => {
    const { pilot, skyDemon, efb, clock } = flight;
    const page = efb.open();
    skyDemon.save(route(EDAA, EDBB, { performance }), { ago: 3600 });
    await pilot.prepare();
    await pilot.depart(EDBB);
    await flight.run(60);
    assert.match(page.said("nextCard"), / before, at night/);
    assert.ok(!page.amber("nextCard"));
    await pilot.arrive(EDBB);
    await pilot.shutDown();

    // Parked until some minutes before the civil twilight ends, 36 minutes
    // after the sunset.
    clock.setBy = 16 * 3600 + 7 * 60 - clock.seconds();
    skyDemon.save(route(EDBB, EDCC, { performance }));
    await pilot.stand(60);
    await pilot.depart(EDCC);
    await flight.run(60);
    assert.match(
      page.said("nextCard"),
      / \| Sunset 15:3\dZ \| · \| lands 4\d min after, at night/,
    );
    assert.ok(page.amber("nextCard"));
    // Still, as it is dark around the aircraft.
    await flight.run(6 * 60);
    assert.ok(page.amber("nextCard"));
  }));
