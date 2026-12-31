// A flight in the COWS DA40, whose fuel flow and engine the sim may not
// tell: the flow then comes from what its G1000 shows, and in the NG the
// engine runs by its RPM. And one with MSFS's unlimited fuel.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { session } = require("./world.js");
const { EDAA, airport, route } = require("./places.js");
const { along, STEP_MS } = require("./sim.js");

// 60 NM east of EDAA, for a cruise long enough to be measured.
const there = along(EDAA, 90, 60);
const EDFF = airport("EDFF", "Ff", there.lat, there.lon, []);
const FAR = route(EDAA, EDFF, {
  performance: {
    trueAirspeed: true,
    entries: [{ levelFt: 0, kt: 110, burn: 34 }],
  },
  profile: { fuelUnusable: 5 },
});

/**
 * Makes the aircraft of world the COWS DA40 of title: its L:STATE_BARO2
 * stays as its standby altimeter is set.
 */
function da40({ sim }, title) {
  sim.vars.TITLE = title;
  sim.vars["L:STATE_BARO2"] = 29.92;
}

/**
 * Has the sim of world say no fuel flow, whatever the engine burns: the
 * aircraft shows it itself, and its tanks fall by it, but with unlimited
 * fuel.
 */
function ownFlow({ sim }) {
  const v = sim.vars;
  v["L:DISP_FF"] = 0;
  Object.defineProperty(v, "ENG FUEL FLOW GPH:1", {
    get: () => 0,
    set: (gph) => {
      v["L:DISP_FF"] = gph;
    },
  });
  const step = sim.step;
  sim.step = () => {
    step.call(sim);
    if (!v["UNLIMITED FUEL"]) {
      const burnt = (v["L:DISP_FF"] * STEP_MS) / 3600000;
      v["FUEL TANK LEFT MAIN QUANTITY"] -= burnt / 2;
      v["FUEL TANK RIGHT MAIN QUANTITY"] -= burnt / 2;
    }
  };
}

for (const unlimited of [false, true]) {
  test(
    "the COWS DA40 without a fuel flow of the sim's" +
      (unlimited ? ", with unlimited fuel" : "") +
      ": its own on the page and for the fuel left at the destination",
    () =>
      session({}, async (world) => {
        const { pilot, skyDemon, efb, sim } = world;
        da40(world, "DA40-XLS Ribbon 2");
        ownFlow(world);
        const page = efb.open();
        skyDemon.save(FAR, { ago: 3600 });
        await pilot.prepare();
        sim.vars["UNLIMITED FUEL"] = unlimited ? 1 : 0;
        await pilot.depart(EDFF);
        await pilot.flyTo(along(EDAA, 90, 25));
        const NOTE = " | · | MSFS: unlimited fuel is on";
        assert.match(
          page.said("live"),
          / \| Flow \| 34\.1 L\/h \| 9\.0 gal\/h$/,
        );
        assert.equal(page.said("live").includes(NOTE), unlimited);
        assert.match(page.said("nextCard"), /\d L left/);
        assert.match(page.said("log"), /Est\/plan .* \d+\.\d \| AD01/);
        await pilot.arrive(EDFF);
        await pilot.shutDown();
        // What the tanks lost, which is nothing with unlimited fuel.
        const landed = page.said("landed");
        assert.match(landed, /Flight time/);
        assert.equal(/Fuel used \| L \| \d/.test(landed), !unlimited);
        for (const text of ["Cruise |", "Fuel burn |", "at 3,500 ft"]) {
          assert.equal(landed.includes(text), !unlimited, landed);
        }
        // The rest of the table stays.
        assert.match(landed, /Distance \| NM \| \d/);
        // The tanks lost what its own flow says.
        assert.doesNotMatch(landed, /the fuel flow says/);
        efb.log.told(
          "fuel: MSFS says no fuel flow with the engine running, the aircraft's own is taken: 12.0 gal/h",
        );
        assert.equal(
          efb.log.count("fuel: MSFS's unlimited fuel is on"),
          unlimited ? 1 : 0,
        );
      }),
  );
}

for (const unlimited of [false, true]) {
  test(
    "nearly empty tanks" +
      (unlimited
        ? ", with unlimited fuel: what is on board is left at the destination, no warning"
        : ": a warning on the way"),
    () =>
      session({}, async ({ pilot, skyDemon, efb, sim }) => {
        const v = sim.vars;
        const page = efb.open();
        if (!unlimited) {
          efb.log.expectError(/usable fuel left at AD01$/);
        }
        skyDemon.save(FAR, { ago: 3600 });
        await pilot.prepare();
        v["UNLIMITED FUEL"] = unlimited ? 1 : 0;
        // The sim holds them full: here at 4 gal, 15.1 L, 5 L unusable.
        v["FUEL TANK LEFT MAIN QUANTITY"] = 2;
        v["FUEL TANK RIGHT MAIN QUANTITY"] = 2;
        await pilot.depart(EDFF);
        for (const nm of [15, 30, 45]) {
          await pilot.flyTo(along(EDAA, 90, nm));
          const next = page.said("nextCard");
          const line = page.said("statusBar");
          assert.equal(/usable fuel left at AD01/.test(line), !unlimited, line);
          assert.equal(next.includes("15.1 L left"), unlimited, next);
        }
      }),
  );
}

// What the sim's flag says of an engine that runs, or not, once wrong.
for (const [what, wrong] of [
  ["none in cruise and as it taxies in", () => false],
  ["still one after its stop", () => true],
]) {
  test(
    "the COWS DA40 NG, whose engine the sim's flag tells wrong, " +
      what +
      ": the same block times and fuel used",
    async () => {
      const flights = [];
      for (const flagged of [false, true]) {
        await session({}, async (world) => {
          const { pilot, skyDemon, efb, sim } = world;
          const v = sim.vars;
          const RPM = "L:PROP_RPM_SENS:1";
          da40(world, "DA40-NG White");
          v[RPM] = 0;
          sim.running = () => v[RPM] > 0;
          let now = false;
          Object.defineProperty(v, "ENG COMBUSTION:1", {
            get: () => ((now ? wrong() : sim.running()) ? 1 : 0),
            set: (on) => {
              v[RPM] = on ? 1900 : 0;
            },
          });
          skyDemon.save(FAR, { ago: 3600 });
          await pilot.prepare();
          await pilot.depart(EDFF);
          now = flagged;
          await pilot.flyTo(along(EDAA, 90, 5));
          now = false;
          await pilot.flyTo(EDFF);
          await pilot.land();
          now = flagged;
          await pilot.taxi(20);
          now = flagged && wrong();
          await pilot.taxi(20);
          await pilot.park();
          await pilot.shutDown();
          const { fuelGal } = efb.flown();
          assert.ok(fuelGal > 0);
          flights.push(Object.assign({ fuelGal }, efb.times()));
        });
      }
      assert.notEqual(flights[0].engineStop, null);
      assert.deepEqual(flights[1], flights[0]);
    },
  );
}
