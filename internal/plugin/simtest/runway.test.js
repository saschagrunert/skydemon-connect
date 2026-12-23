// Which runway the wind favours at the destination, below its own METAR on
// the EFB app's page Flight, over a whole flight.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { session } = require("./world.js");
const { AIRPORTS, EDAA, EDBB, airport, route } = require("./places.js");
const { along } = require("./sim.js");

/**
 * A flight to EDBB, which has a grass runway 08/26, of true courses 84 and
 * 264, past a station abeam the route, EDYY, with the sim's metars.
 */
function landing(metars, scenario) {
  return session({}, async (world) => {
    const { sim } = world;
    sim.facilities = AIRPORTS.concat(
      airport("EDYY", "Yy", 50.05, 7.22, []),
    ).map(({ facility }) =>
      facility === EDBB.facility
        ? Object.assign({}, facility, {
            runways: [
              { designation: "8-26", direction: 84, length: 800, surface: 1 },
            ],
          })
        : facility,
    );
    sim.metars = metars;
    world.skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
    await world.pilot.prepare();
    await world.pilot.depart(EDBB);
    await scenario(world, world.efb.open());
  });
}

test("the runway the wind favours shows below the destination's own METAR on the way in, until the landing, and goes with its wind", () =>
  landing(
    {
      EDBB: "EDBB 121850Z 24010KT CAVOK Q1016",
      EDYY: "EDYY 121850Z 08020KT CAVOK Q1016",
    },
    async ({ pilot, sim, efb }, page) => {
      const favours =
        " | 121850Z 24010KT CAVOK Q1016 | " +
        "Wind favours RWY 26: | 9 | 4 | kt | , 800 m grass";
      Object.assign(sim.vars, {
        "AMBIENT WIND DIRECTION": 250,
        "AMBIENT WIND VELOCITY": 12,
      });
      // Nearer the departure it isn't the destination's yet.
      await pilot.flyTo(along(EDAA, 90, 6));
      assert.doesNotMatch(page.said("metarCard"), /RWY/);
      efb.log.never("runway for the wind");
      await pilot.flyTo(along(EDAA, 90, 8.5));
      const [there, near] = page.said("metarCard").split(" | METAR Yy ");
      assert.equal(there, "METAR Bb airfield (EDBB)" + favours);
      assert.match(near, /^airfield \(EDYY\), \d\.\d NM \| [^|]*$/);

      // Gone with a variable one, and also below the nearest.
      sim.metars.EDBB = "EDBB 121920Z VRB10KT CAVOK Q1016";
      await pilot.world.run(70);
      assert.match(page.said("metarCard"), /VRB10KT CAVOK Q1016/);
      assert.doesNotMatch(page.said("metarCard"), /RWY/);
      sim.metars.EDBB = "EDBB 121850Z 24010KT CAVOK Q1016";
      await pilot.world.run(70);
      await pilot.flyTo(EDBB);
      assert.equal(
        page.said("metarCard"),
        "METAR Bb airfield (EDBB), 1.0 NM" + favours,
      );

      // Logged as it changed, and once more below 500 ft, however often it
      // goes there, on each way in.
      const logged = "runway for the wind: METAR EDBB 121850Z 24010KT CAVOK ";
      sim.vars["PLANE ALT ABOVE GROUND"] = 600;
      await pilot.world.run(20);
      assert.equal(efb.log.count(logged), 3);
      await pilot.flyTo(EDAA);
      await pilot.flyTo(EDBB);
      assert.equal(efb.log.count(logged), 5);
      efb.log.told(
        /Q1016; at the aircraft, 490 ft above the ground, 250° true, 12 kt; the runways counted, true: 08 84° 800 m, surface 1; 26 264° 800 m, surface 1; told RWY 26, kt ahead 9, from the right -4/,
      );
      await pilot.land();
      assert.doesNotMatch(page.said("metarCard"), /RWY/);
    },
  ));

test("no runway shows by another station's METAR", () =>
  landing(
    {
      EDBB: "EDYY 121850Z 24010KT CAVOK Q1016",
      EDYY: "EDYY 121850Z 24010KT CAVOK Q1016",
    },
    async ({ pilot, efb }, page) => {
      await pilot.flyTo(along(EDAA, 90, 11));
      assert.match(page.said("metarCard"), /Yy airfield \(EDYY\)/);
      assert.doesNotMatch(page.said("metarCard"), /RWY/);
      efb.log.never("runway for the wind");
    },
  ));
