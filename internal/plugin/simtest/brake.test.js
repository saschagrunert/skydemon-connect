// The parking brake set only after the cockpit was set up, as in an
// aircraft on chocks or one MSFS starts with its brake released: the
// fuel and payload left out until then load as it is set.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { session } = require("./world.js");
const { EDAA, EDBB, route } = require("./places.js");

const PLANNED = (litres) => ({
  loads: [
    { name: "Fuel", fuel: true, amount: litres },
    { name: "Pilot", fuel: false, amount: 80 },
  ],
});
const NOT = "Fuel and payload not loaded: ";
const STATION = "PAYLOAD STATION WEIGHT:1";

/** Has the aircraft keep what it holds now of name, whatever is set. */
function keepsOwn(vars, name) {
  const own = vars[name];
  Object.defineProperty(vars, name, { get: () => own, set: () => {} });
}

for (const avionics of ["G1000", null]) {
  const whose = avionics ? "with a G1000" : "without a route plugin";

  /** Has the cockpit set up with the brake released, as body goes on. */
  const released = (body) =>
    session({ avionics }, async (world) => {
      const { pilot, skyDemon, efb } = world;
      const page = efb.open();
      pilot.brake(false);
      skyDemon.save(route(EDAA, EDBB, PLANNED(100)), { ago: 3600 });
      await pilot.prepare();
      const line = NOT + "the parking brake is off";
      assert.equal(page.said("statusBar"), line);
      assert.ok(efb.setupLines().includes(line));
      // Long after, it waits, and nothing says that it loads them now.
      await pilot.stand(120);
      assert.equal(page.said("statusBar"), line);
      assert.equal(page.said("stepsCard"), "");
      efb.setupState.never(/yet to load/);
      await body(Object.assign({ page }, world));
    });

  test(
    whose +
      ", the fuel and payload left out as the parking brake was off load once it is set",
    () =>
      released(async ({ pilot, cockpit, efb, page }) => {
        pilot.brake(true);
        await pilot.stand(20);
        assert.equal(Math.round(cockpit.fuelLitres()), 100);
        assert.equal(Math.round(cockpit.read(STATION)), 176);
        assert.match(efb.setup.last, /, fuel and payload$/);
        assert.equal(
          efb.setupLines().filter((l) => l.startsWith(NOT)).length,
          0,
        );
        assert.match(page.said("statusBar"), /cockpit set \d\d:\d\dZ$/);

        // Once: the pilot's own after it stays.
        pilot.set({ [STATION]: 200 });
        pilot.brake(false);
        await pilot.stand(10);
        pilot.brake(true);
        await pilot.stand(20);
        assert.equal(cockpit.read(STATION), 200);
      }),
  );

  test(
    whose +
      ", fuel the pilot took on before the parking brake was set stays, and the page says so",
    () =>
      released(async ({ pilot, cockpit, efb }) => {
        pilot.set({ "FUEL TANK LEFT MAIN QUANTITY": 12 });
        await pilot.stand(5);
        const own = cockpit.fuelLitres();
        pilot.brake(true);
        await pilot.stand(20);
        assert.equal(cockpit.fuelLitres(), own);
        assert.ok(
          efb
            .setupLines()
            .some((l) => l.startsWith(NOT + "you changed them since (fuel ")),
          efb.setupLines().join("\n"),
        );
      }),
  );

  test(
    whose +
      ", an engine started before the parking brake was set keeps them out, and nothing says that the cockpit was set up once more",
    () =>
      released(async (world) => {
        const { pilot, cockpit, efb } = world;
        efb.log.expectError(/^Before takeoff: fuel /);
        const set = efb.setup.last;
        const fuel = cockpit.fuelLitres();
        pilot.startEngine();
        await pilot.stand(10);
        pilot.brake(true);
        await pilot.stand(20);
        assert.ok(cockpit.fuelLitres() > fuel - 1);
        assert.equal(cockpit.read(STATION), 170);
        assert.ok(efb.setupLines().includes(NOT + "the engines run"));
        assert.equal(efb.setup.last, set);
        if (avionics) {
          assert.equal(world.avionics.mfd.count(/Cockpit set: /), 1);
        }
        efb.setupState.never(/yet to load/);
      }),
  );

  test(
    whose +
      ", Load tapped on the page with the parking brake off loads them, and the brake set after it changes nothing",
    () =>
      released(async ({ pilot, cockpit, page }) => {
        page.tap("loadHere");
        await pilot.stand(15);
        const said = () => page.said("statusBar");
        assert.match(said(), /cockpit set \d\d:\d\dZ$/);
        assert.doesNotMatch(page.said("setupNot"), /fuel and payload/);
        pilot.brake(true);
        await pilot.stand(20);
        assert.match(said(), /cockpit set \d\d:\d\dZ$/);
        assert.doesNotMatch(page.said("setupNot"), /fuel and payload/);
        assert.equal(Math.round(cockpit.fuelLitres()), 100);
      }),
  );

  test(
    whose +
      ", what the aircraft didn't take of a Load with the parking brake off is said once, not the brake, nor a change of the pilot's once it is set",
    () =>
      released(async (world) => {
        const { pilot, sim, page } = world;
        for (const log of world.logs.values()) {
          log.mayError(/only partly loaded/);
        }
        // An aircraft that manages its fuel itself.
        for (const side of ["LEFT", "RIGHT"]) {
          keepsOwn(sim.vars, "FUEL TANK " + side + " MAIN QUANTITY");
        }
        page.tap("loadHere");
        await pilot.stand(15);
        const says = () => {
          assert.match(
            page.said("statusBar"),
            /^Fuel and payload only partly loaded$/,
          );
          assert.match(
            page.said("needStatus"),
            /^Loaded at \d\d:\d\dZ: more fuel than planned, .* \| Aboard \| 113\.6 L \| , planned 100\.0 L$/,
          );
          assert.equal(page.said("loadStatus"), page.said("needStatus"));
          for (const name of ["needLine", "loadedLine", "setupBad"]) {
            assert.equal(page.said(name), "", name);
          }
          assert.doesNotMatch(page.said("setupNot"), /fuel and payload/);
        };
        says();
        pilot.brake(true);
        await pilot.stand(20);
        says();
      }),
  );

  test(
    whose +
      ", what the aircraft didn't take of the set-up's fuel and payload is said beside Load, and below it once tapped",
    () =>
      session({ avionics }, async (world) => {
        const { pilot, skyDemon, sim, efb } = world;
        const page = efb.open();
        for (const log of world.logs.values()) {
          log.mayError(/only partly loaded|not taken: LOAD/);
        }
        for (const side of ["LEFT", "RIGHT"]) {
          keepsOwn(sim.vars, "FUEL TANK " + side + " MAIN QUANTITY");
        }
        skyDemon.save(route(EDAA, EDBB, PLANNED(100)), { ago: 3600 });
        await pilot.prepare();
        const says = (name) =>
          /the aircraft holds |more fuel than planned/.test(page.said(name));
        const once = (where) => {
          assert.equal(
            page.said("statusBar"),
            "Fuel and payload only partly loaded",
          );
          assert.deepEqual(
            ["needLine", "needStatus", "setupBad"].filter(says),
            [where],
          );
        };
        once("needLine");
        assert.ok(page.amber("needLine"));
        page.tap("loadHere");
        await pilot.stand(15);
        once("needStatus");
      }),
  );

  test(
    whose +
      ", the parking brake set within seconds of the set-up: what its read again finds is still told, beside the fuel and payload loaded",
    async () => {
      // Before the read again, and as it sets again.
      for (const seconds of [4, 12]) {
        await session({ avionics }, async (world) => {
          const { pilot, skyDemon, efb, cockpit, sim } = world;
          pilot.brake(false);
          skyDemon.save(route(EDAA, EDBB, PLANNED(100)), { ago: 3600 });
          await pilot.stand(30);
          pilot.powerOn();
          while (!/Cockpit set/.test(efb.setup.last)) {
            await world.run(1);
          }
          for (const log of world.logs.values()) {
            log.mayError(/COM1 STBY/);
          }
          // Its radio puts its own back, also when set again.
          sim.vars["COM STANDBY FREQUENCY:1"] = 118;
          keepsOwn(sim.vars, "COM STANDBY FREQUENCY:1");
          await world.run(seconds);
          pilot.brake(true);
          await pilot.stand(100);
          assert.equal(Math.round(cockpit.fuelLitres()), 100);
          assert.match(
            efb.setup.last,
            /, fuel and payload; not taken: COM1 STBY$/,
          );
          const lines = efb.setupLines().join("\n");
          assert.match(lines, /^COM1 STBY went back to 118\.000 after /m);
          assert.match(lines, /^Fuel and payload, SkyDemon's: /m);
          assert.doesNotMatch(lines, /COM1 standby/);
          if (avionics) {
            const { mfd } = world.avionics;
            assert.equal(mfd.count(/not taken: COM1 STBY$/), 1);
          }
        });
      }
    },
  );
}

test("without a route plugin, a route saved again with other fuel around the moment the parking brake is set ends with its own", async () => {
  for (const seconds of [0, 1, 2, 3]) {
    await session({ avionics: null }, async (world) => {
      const { pilot, skyDemon, cockpit } = world;
      pilot.brake(false);
      skyDemon.save(route(EDAA, EDBB, PLANNED(100)), { ago: 3600 });
      await pilot.prepare();
      pilot.brake(true);
      await world.run(seconds);
      skyDemon.save(route(EDAA, EDBB, PLANNED(60)));
      await pilot.stand(30);
      assert.equal(
        Math.round(cockpit.fuelLitres()),
        60,
        "saved " + seconds + " s after the brake",
      );
    });
  }
});

test("with a G1000, a route saved again with other fuel around the moment the parking brake is set: the page says which is in the aircraft", async () => {
  for (const seconds of [0, 1, 2, 3, 4, 5, 6]) {
    await session({ avionics: "G1000" }, async (world) => {
      const { pilot, skyDemon, efb, cockpit } = world;
      const page = efb.open();
      const said = "saved " + seconds + " s after the brake";
      pilot.brake(false);
      skyDemon.save(route(EDAA, EDBB, PLANNED(100)), { ago: 3600 });
      await pilot.prepare();
      pilot.brake(true);
      await world.run(seconds);
      skyDemon.save(route(EDAA, EDBB, PLANNED(60)));
      await pilot.stand(30);
      assert.match(
        page.said("loadedLine"),
        Math.round(cockpit.fuelLitres()) === 60
          ? /^Loaded with the cockpit set-up/
          : /^SkyDemon's fuel and payload changed since the set-up$/,
        said,
      );
    });
  }
});
