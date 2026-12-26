// A diversion to the route's alternate, without a word to the avionics: the
// fuel the page Flight shows to be left there is what is left there.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { session } = require("./world.js");
const { EDAA, EDBB, EDCC, route } = require("./places.js");
const { along, courseTo, distanceNm } = require("./sim.js");

// The burn is the pilot's in cruise, see pilot.js: 9 gal/h, in litres.
const performance = {
  trueAirspeed: true,
  entries: [{ levelFt: 0, kt: 120, burn: 34.07 }],
};

for (const [avionics, changes] of [
  ["G1000", true],
  ["G3X Touch", true],
  ["G1000", false],
  [null, false],
]) {
  test(
    "a diversion from the destination to the alternate, " +
      (avionics || "without a route plugin") +
      (changes ? ", the avionics' flight plan changed and deleted" : "") +
      ": the fuel left there is counted straight there",
    () =>
      session({ avionics }, async (world) => {
        const { pilot, sim, skyDemon, efb } = world;
        const page = efb.open();
        const next = () => page.said("nextCard").replaceAll(" | ", " ");
        skyDemon.save(route(EDAA, EDBB, { performance, alternate: EDCC }), {
          ago: 3600,
        });
        await pilot.prepare();
        await pilot.depart(EDBB);
        await pilot.flyTo(EDBB);
        assert.match(next(), /Alternate \S+ \S+ · 18 NM on · /);
        // Enough for the way there and half an hour, not back as well.
        pilot.set({
          "FUEL TANK LEFT MAIN QUANTITY": 3.1,
          "FUEL TANK RIGHT MAIN QUANTITY": 3.1,
        });
        if (changes) {
          // Its last point isn't quite where the destination is.
          const runway = along(EDBB, 180, 0.4);
          world.avionics.loadApproach("ILS 36", [
            Object.assign({ ident: "RW36" }, runway),
          ]);
          world.avionics.passes("VRP01");
          world.avionics.passes("EDBB");
        }

        const course = courseTo(EDBB, EDCC);
        const shown = [];
        for (let nm = 5.5; nm < 18; nm++) {
          await pilot.flyTo(along(EDBB, course, nm));
          const said = next();
          const [, toGo, fuel] = said.match(
            /Alternate \S+ \S+ · (\S+) NM to go · (\S+) L left there/,
          );
          const away = distanceNm(sim.position(), EDCC);
          assert.ok(Math.abs(Number(toGo) - away) < 0.6, said);
          const [, alternate] = page.html("nextCard").split("Alternate");
          assert.doesNotMatch(alternate, /sdc-(warn|low)/);
          shown.push(Number(fuel));
          if (changes && nm === 9.5) {
            pilot.deletePlan();
          }
        }
        await pilot.arrive(EDCC);
        const landed = sim.fuel() * 3.785411784;
        for (const fuel of shown) {
          assert.ok(Math.abs(fuel - landed) < 1, shown + " / " + landed);
        }
      }),
  );
}

for (const avionics of ["G1000", "G3000", "G3X Touch"]) {
  test(
    "a diversion from the approach's first point to the alternate, " +
      avionics +
      ": the fuel left there is counted straight there",
    () =>
      session({ avionics }, async (world) => {
        const { pilot, sim, skyDemon, efb } = world;
        const page = efb.open();
        const tagil = along(EDBB, 180, 6);
        skyDemon.save(route(EDAA, EDBB, { performance, alternate: EDCC }), {
          ago: 3600,
        });
        await pilot.prepare();
        world.avionics.loadApproach("ILS 36", [
          Object.assign({ ident: "TAGIL" }, tagil),
          Object.assign({ ident: "OSPAK" }, along(EDBB, 180, 3)),
          Object.assign({ ident: "RW36" }, along(EDBB, 180, 0.4)),
        ]);
        await pilot.depart(EDBB);
        await pilot.flyTo(along(EDAA, 90, 10));
        world.avionics.passes("VRP01");
        await pilot.flyTo(tagil);

        const course = courseTo(tagil, EDCC);
        const shown = [];
        for (let nm = 12.5; nm < 22; nm++) {
          await pilot.flyTo(along(tagil, course, nm));
          const said = page.said("nextCard").replaceAll(" | ", " ");
          const [, toGo, fuel] =
            said.match(
              /Alternate \S+ \S+ · (\S+) NM to go · (\S+) L left there/,
            ) || assert.fail(said);
          const away = distanceNm(sim.position(), EDCC);
          assert.ok(Math.abs(Number(toGo) - away) < 0.6, said);
          shown.push(Number(fuel));
        }
        await pilot.arrive(EDCC);
        const landed = sim.fuel() * 3.785411784;
        for (const fuel of shown) {
          assert.ok(Math.abs(fuel - landed) < 1, shown + " / " + landed);
        }
      }),
  );
}
