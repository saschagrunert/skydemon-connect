// A flight in an aircraft that burns from one tank at a time: the EFB app
// tells to change tanks, by what is in them.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { session } = require("./world.js");
const { EDAA, airport, route } = require("./places.js");
const { along } = require("./sim.js");

const TANKS = {
  LEFT: "FUEL TANK LEFT MAIN QUANTITY",
  RIGHT: "FUEL TANK RIGHT MAIN QUANTITY",
};
const there = along(EDAA, 90, 60);
const EDFF = airport("EDFF", "Ff", there.lat, there.lon, []);

/**
 * Has the engine of sim burn from the tank selected alone, one of TANKS,
 * or from both for BOTH: returns the selector, a function that selects one.
 */
function selector(sim, from) {
  const v = sim.vars;
  for (const [side, tank] of Object.entries(TANKS)) {
    Object.defineProperty(v, "FUEL " + side + " QUANTITY", {
      get: () => v[tank],
    });
  }
  const step = sim.step;
  sim.step = () => {
    const { [TANKS.LEFT]: left, [TANKS.RIGHT]: right } = v;
    step.call(sim);
    if (from !== "BOTH") {
      const burnt = left + right - v[TANKS.LEFT] - v[TANKS.RIGHT];
      v[TANKS.LEFT] = left;
      v[TANKS.RIGHT] = right;
      v[TANKS[from]] -= burnt;
    }
  };
  return (side) => {
    from = side;
  };
}

for (const from of ["LEFT", "BOTH"]) {
  test(
    from === "LEFT"
      ? "the COWS DA40-XLS on its left tank: told once to change tanks, until the pilot does"
      : "an aircraft that burns from both tanks: nothing of changing them",
    () =>
      session({}, async ({ pilot, skyDemon, efb, sim }) => {
        sim.vars.TITLE = "DA40-XLS Ribbon 2";
        sim.vars["L:STATE_BARO2"] = 29.92;
        const select = selector(sim, from);
        const page = efb.open();
        skyDemon.save(route(EDAA, EDFF), { ago: 3600 });
        await pilot.prepare();
        // Not quite even as it was left: 3 gal less on the left.
        sim.vars[TANKS.LEFT] = 12;
        sim.vars[TANKS.RIGHT] = 15;
        const CHANGE = /Change tanks: left \d+\.\d, right 56\.8 L/;
        if (from === "LEFT") {
          efb.log.expectError(CHANGE);
        }
        await pilot.depart(EDFF);
        await pilot.flyTo(along(EDAA, 90, 5));
        assert.doesNotMatch(page.said("live"), /Change/);
        await pilot.flyTo(along(EDAA, 90, 40));
        assert.equal(CHANGE.test(page.said("live")), from === "LEFT");
        assert.equal(
          page.html("live").includes('<div class="sdc-warn">Change'),
          from === "LEFT",
        );
        efb.log.told(
          from === "LEFT"
            ? /^fuel: in 60 s: FUEL LEFT .*: left in use$/
            : /^fuel: in 60 s: .*: none in use alone$/,
        );
        assert.equal(efb.notifications.count(CHANGE), from === "LEFT" ? 1 : 0);
        if (from === "BOTH") {
          return;
        }
        select("RIGHT");
        await pilot.flyTo(along(EDAA, 90, 45));
        assert.doesNotMatch(page.said("live"), /Change/);
        efb.log.told(/^fuel: in 60 s: .*: right in use$/);
        await pilot.arrive(EDFF);
        assert.equal(efb.notifications.count(CHANGE), 1);
      }),
  );
}
