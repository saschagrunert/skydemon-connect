// The fuel a pilot puts in at the stand after a landing: it stays, though
// a route saved there plans other fuel, also after a flight without one;
// nor does the EFB app load that of a route it leaves alone.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { session } = require("./world.js");
const { EDAA, EDBB, EDCC, route } = require("./places.js");
const { along } = require("./sim.js");

const LITRES = (amount) => ({ loads: [{ name: "Fuel", fuel: true, amount }] });

/** Has both tanks hold gallons together, as MSFS's fuel page does. */
function fill(pilot, gallons) {
  pilot.did("fills the tanks to " + gallons + " gal");
  pilot.set({
    "FUEL TANK LEFT MAIN QUANTITY": gallons / 2,
    "FUEL TANK RIGHT MAIN QUANTITY": gallons / 2,
    "FUEL TOTAL QUANTITY": gallons,
  });
}

for (const avionics of ["G1000", null]) {
  const whose = avionics ? "with a G1000" : "without a route plugin";

  test(
    whose +
      ", refuelled at the stand after a flight without a route: the fuel stays",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, sim, efb }) => {
        await pilot.prepare();
        await pilot.depart(EDBB);
        await pilot.arrive(EDBB);
        await pilot.shutDown();
        fill(pilot, 34);
        await pilot.stand(60);
        skyDemon.save(route(EDBB, EDCC, LITRES(100)));
        await pilot.stand(60);
        assert.equal(sim.fuel(), 34);
        assert.match(efb.setup.last, /Cockpit set \d\d:\d\dZ: ALT 3000, /);
        assert.ok(
          efb
            .setupLines()
            .some((l) => /^Fuel and payload not loaded: /.test(l)),
          efb.setupLines().join("\n"),
        );
      }),
  );

  test(
    whose +
      ", the fuel planned after a flight without a route loads where nobody refuelled",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, cockpit }) => {
        await pilot.prepare();
        await pilot.depart(EDBB);
        await pilot.arrive(EDBB);
        await pilot.shutDown();
        skyDemon.save(route(EDBB, EDCC, LITRES(100)));
        await pilot.stand(60);
        assert.equal(Math.round(cockpit.fuelLitres()), 100);
      }),
  );

  test(
    whose +
      ", back at the departure, a route saved from there isn't set up, nor its fuel loaded",
    () =>
      session({ avionics }, async (world) => {
        const { pilot, skyDemon, cockpit, avionics: g1000, efb } = world;
        skyDemon.save(route(EDAA, EDAA, LITRES(80)), { ago: 3600 });
        await pilot.prepare();
        await pilot.depart(EDBB);
        await pilot.flyTo(along(EDAA, 45, 6));
        await pilot.arrive(EDAA);
        await pilot.shutDown();
        const left = cockpit.fuelLitres();
        skyDemon.save(route(EDAA, EDBB, LITRES(120)));
        await pilot.stand(60);
        (g1000 || efb).log.told(
          /cockpit not set up: .* starts near where the aircraft took off$/,
        );
        assert.equal(cockpit.fuelLitres(), left);
      }),
  );
}
