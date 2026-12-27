// The order of the start: the avionics on before the engine, e.g. for the
// clearance of an IFR flight, after it, with it, or never. The fuel and
// payload load at the stand without them, and the page Flight opens, and
// checks what is aboard, once an engine runs with the cockpit set.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { session } = require("./world.js");
const { EDAA, EDBB, EDCC, route } = require("./places.js");

const PLANNED = (litres) => ({
  loads: [
    { name: "Fuel", fuel: true, amount: litres },
    { name: "Pilot", fuel: false, amount: 80 },
  ],
});
const SET = /^Route loaded, cockpit set \d\d:\d\dZ$/;
const LOADED = "Loaded with the cockpit set-up";
const DIFFERS = /^Before takeoff: /;
const LEFT = "FUEL TANK LEFT MAIN QUANTITY";
const STATION = "PAYLOAD STATION WEIGHT:1";

const litres = (cockpit) => Math.round(cockpit.fuelLitres());

/** The page shown: "plan", "cockpit" or "flight". */
const pageOf = (page) =>
  ["plan", "cockpit", "flight"].filter((p) => page.shown(p + "Page")).join();

/** Turns the battery on alone. */
function battery(pilot) {
  pilot.did("switches the battery on");
  pilot.set({
    "ELECTRICAL MAIN BUS VOLTAGE": 24,
    "CIRCUIT GENERAL PANEL ON": 1,
  });
}

/** Starts the engine with the avionics switched off. */
function engineAlone(pilot) {
  pilot.startEngine();
  pilot.did("has the avionics off");
  pilot.set({
    "ELECTRICAL AVIONICS BUS VOLTAGE": 0,
    "AVIONICS MASTER SWITCH:1": 0,
    "CIRCUIT AVIONICS ON": 0,
  });
}

/** How often a script put fuel into the left tank. */
const loads = (world) => world.timeline.all().split("sets " + LEFT).length - 1;

for (const avionics of ["G1000", "G3000", "G3X Touch", null]) {
  const whose = avionics ? "with a " + avionics : "without a route plugin";

  /**
   * A flight cold and dark at the start of route, with 100 L and a pilot of
   * 80 kg planned, its page open, both loaded by the time body goes on.
   */
  const loaded = (body, more) =>
    session({ avionics }, async (world) => {
      const { pilot, skyDemon, cockpit, efb } = world;
      const page = efb.open();
      skyDemon.save(route(EDAA, EDBB, Object.assign(PLANNED(100), more)), {
        ago: 3600,
      });
      await pilot.stand(30);
      assert.equal(litres(cockpit), 100);
      assert.equal(Math.round(cockpit.read(STATION)), 176);
      assert.equal(page.said("loadedLine"), LOADED);
      assert.equal(page.said("statusBar"), "Turn on the battery | Step 4 of 6");
      assert.equal(pageOf(page), "cockpit");
      await body(Object.assign({ page }, world));
    });

  /** That the cockpit was set, by the time the page Flight opened. */
  const set = ({ efb, page, avionics: g }) => {
    assert.match(page.said("statusBar"), SET);
    assert.ok(efb.setupLines().some((l) => /^COM1 /.test(l)));
    assert.ok(
      efb.setupLines().some((l) => /^Fuel and payload, SkyDemon's: /.test(l)),
    );
    assert.equal(page.said("loadedLine"), LOADED);
    assert.equal(page.said("needLine"), "");
    assert.equal(page.said("setupBad"), "");
    if (g) {
      assert.ok(Math.abs(g.totalizer() - 26.4) < 0.5, g.totalizer() + " gal");
    }
  };

  test(
    whose +
      ", the avionics on before the engine, as for an IFR clearance: the fuel and payload load without them, the rest with them, the page Flight opens as the engine runs",
    () =>
      loaded(
        async (world) => {
          const { pilot, page, efb } = world;
          pilot.powerOn();
          await pilot.stand(30);
          set(world);
          assert.equal(pageOf(page), "cockpit");
          await pilot.stand(120);
          assert.equal(pageOf(page), "cockpit");
          pilot.startEngine();
          await pilot.stand(3);
          assert.equal(pageOf(page), "cockpit");
          await pilot.stand(7);
          assert.equal(pageOf(page), "flight");
          // A tab tapped stays, also off blocks.
          page.tap("cockpitTab");
          await pilot.depart(EDBB);
          assert.equal(pageOf(page), "cockpit");
          assert.equal(loads(world), 1);
          efb.notifications.never(DIFFERS);
        },
        { vfr: false },
      ),
  );

  test(
    whose +
      ", the avionics on after the engine: the fuel and payload are aboard, the rest is set then, and only then the page Flight opens",
    () =>
      loaded(async (world) => {
        const { pilot, page, efb } = world;
        battery(pilot);
        await pilot.stand(40);
        assert.equal(
          page.said("statusBar"),
          "Turn on the avionics or start the engine | Step 5 of 6",
        );
        assert.doesNotMatch(page.said("stepsCard"), /On already\?/);
        engineAlone(pilot);
        for (let s = 0; s < 60; s++) {
          await pilot.stand(1);
          assert.equal(pageOf(page), "cockpit");
          assert.equal(page.said("loadedLine"), LOADED);
          assert.doesNotMatch(page.said("setupNot"), /fuel and payload/);
          assert.ok(!page.amber("statusBar"));
        }
        // Not turned on for long after the engine: maybe it doesn't tell.
        assert.match(page.said("stepsCard"), /On already\?/);
        assert.equal(
          page.said("statusBar"),
          "Turn on the avionics | Step 5 of 6",
        );
        pilot.powerOn();
        await pilot.stand(8);
        assert.equal(pageOf(page), "cockpit");
        for (let s = 0; s < 22; s++) {
          await pilot.stand(1);
          assert.equal(page.said("loadedLine"), LOADED);
        }
        set(world);
        assert.equal(pageOf(page), "flight");
        await pilot.depart(EDBB);
        assert.equal(loads(world), 1);
        efb.notifications.never(DIFFERS);
      }),
  );

  test(
    whose +
      ", the avionics on with the engine: the fuel and payload are aboard already",
    () =>
      loaded(async (world) => {
        const { pilot, page, efb } = world;
        pilot.powerOn();
        pilot.startEngine();
        await pilot.stand(30);
        set(world);
        assert.equal(pageOf(page), "flight");
        await pilot.depart(EDBB);
        assert.equal(loads(world), 1);
        efb.notifications.never(DIFFERS);
      }),
  );

  test(
    whose +
      ", the avionics never on: the page Flight opens off blocks, and nothing is amiss with the fuel and payload",
    () =>
      loaded(async (world) => {
        const { pilot, page, efb } = world;
        battery(pilot);
        engineAlone(pilot);
        await pilot.stand(60);
        assert.equal(pageOf(page), "cockpit");
        await pilot.taxi(20);
        assert.equal(pageOf(page), "flight");
        assert.equal(page.said("needLine"), "");
        assert.ok(!page.amber("statusBar"));
        efb.notifications.never(DIFFERS);
      }),
  );

  test(
    whose +
      ", an aircraft that puts its own fuel back as its power comes on has the planned loaded once more, also only with the avionics",
    () =>
      loaded(async ({ pilot, page, cockpit, efb }) => {
        const own = () => pilot.set({ [LEFT]: 20 });
        battery(pilot);
        await pilot.stand(1);
        own();
        await pilot.stand(20);
        assert.equal(litres(cockpit), 100);
        assert.equal(page.said("loadedLine"), LOADED);
        pilot.powerOn();
        await pilot.stand(1);
        own();
        await pilot.stand(30);
        assert.equal(litres(cockpit), 100);
        assert.match(page.said("statusBar"), SET);
        pilot.startEngine();
        await pilot.stand(20);
        efb.notifications.never(DIFFERS);
      }),
  );

  test(
    whose +
      ", an aircraft that puts its own fuel back with the avionics on after the engine keeps it, and both the set-up and the check say so",
    () =>
      loaded(async (world) => {
        const { pilot, page, cockpit, efb } = world;
        battery(pilot);
        engineAlone(pilot);
        await pilot.stand(20);
        pilot.powerOn();
        await pilot.stand(1);
        pilot.set({ [LEFT]: 5 });
        efb.log.expectError(/^Before takeoff: the aircraft holds /);
        await pilot.stand(5);
        assert.notEqual(page.said("loadedLine"), LOADED);
        await pilot.stand(30);
        assert.ok(litres(cockpit) < 75);
        assert.equal(loads(world), 1);
        assert.ok(
          efb
            .setupLines()
            .includes("Fuel and payload not loaded: the engines run"),
          efb.setupLines().join("\n"),
        );
        assert.equal(efb.notifications.count(DIFFERS), 1);
      }),
  );

  test(
    whose +
      ", an aircraft that takes no fuel without its battery has it loaded as that is on, before the engine start",
    () =>
      session({ avionics }, async (world) => {
        const { pilot, skyDemon, sim, cockpit, efb } = world;
        const page = efb.open();
        const v = sim.vars;
        let held = v[LEFT];
        Object.defineProperty(v, LEFT, {
          get: () => held,
          set: (to) => {
            held = v["ELECTRICAL MAIN BUS VOLTAGE"] < 10 ? held : to;
          },
        });
        world.logs.get(avionics || "EFB").expectError(/only partly loaded/);
        skyDemon.save(route(EDAA, EDBB, PLANNED(100)), { ago: 3600 });
        await pilot.stand(30);
        assert.ok(litres(cockpit) > 100);
        assert.equal(
          page.said("statusBar"),
          "Turn on the battery | Step 3 of 5",
        );
        battery(pilot);
        await pilot.stand(5);
        // Not yet the engine, which would keep them out.
        assert.equal(
          page.said("statusBar"),
          "Turn on the avionics | Step 4 of 5",
        );
        await pilot.stand(15);
        assert.equal(litres(cockpit), 100);
        assert.equal(
          page.said("statusBar"),
          "Turn on the avionics or start the engine | Step 5 of 6",
        );
        engineAlone(pilot);
        await pilot.stand(20);
        pilot.powerOn();
        await pilot.stand(30);
        assert.match(page.said("statusBar"), SET);
        assert.equal(page.said("loadedLine"), LOADED);
        efb.notifications.never(DIFFERS);
      }),
  );

  for (const first of [true, false]) {
    test(
      whose +
        ", fuel the pilot changed after it was loaded stays, the avionics on " +
        (first ? "before" : "after") +
        " the engine",
      () =>
        loaded(async ({ pilot, cockpit, efb }) => {
          efb.log.expectError(/^Before takeoff: the aircraft holds /);
          pilot.did("fills a tank");
          pilot.set({ [LEFT]: 20 });
          // Two seconds before the battery: not the aircraft's own.
          await pilot.stand(2);
          const own = cockpit.fuelLitres();
          battery(pilot);
          await pilot.stand(20);
          if (!first) {
            engineAlone(pilot);
            await pilot.stand(20);
          }
          pilot.powerOn();
          await pilot.stand(30);
          assert.ok(Math.abs(cockpit.fuelLitres() - own) < 2);
          const why = "Fuel and payload not loaded: you changed them since (";
          assert.ok(
            efb.setupLines().some((l) => l.startsWith(why)),
            efb.setupLines().join("\n"),
          );
          if (first) {
            assert.equal(efb.notifications.count(DIFFERS), 0);
            pilot.startEngine();
            await pilot.stand(20);
          }
          assert.equal(efb.notifications.count(DIFFERS), 1);
          // Not once more as it rolls.
          await pilot.depart(EDBB);
          assert.equal(efb.notifications.count(DIFFERS), 1);
        }),
    );
  }

  test(
    whose +
      ", a route saved with other fuel before the avionics are on loads that, but not once the engine runs",
    () =>
      loaded(async ({ pilot, skyDemon, cockpit, page, efb }) => {
        skyDemon.save(route(EDAA, EDBB, PLANNED(70)));
        await pilot.stand(20);
        assert.equal(litres(cockpit), 70);
        assert.equal(page.said("loadedLine"), LOADED);
        // Another way there.
        skyDemon.save(route(EDAA, EDCC, PLANNED(90)));
        await pilot.stand(30);
        assert.equal(litres(cockpit), 90);
        battery(pilot);
        engineAlone(pilot);
        await pilot.stand(20);
        efb.log.expectError(/^Before takeoff: the aircraft holds /);
        skyDemon.save(route(EDAA, EDCC, PLANNED(60)));
        await pilot.stand(20);
        assert.equal(
          page.said("loadedLine"),
          "The cockpit set-up won't load them: the engines run",
        );
        pilot.powerOn();
        await pilot.stand(40);
        assert.ok(cockpit.fuelLitres() > 85);
        assert.equal(efb.notifications.count(DIFFERS), 1);
      }),
  );

  test(
    whose +
      ", in a turnaround with the avionics off the next route's fuel and payload load too, and the page Flight opens again with the engine",
    () =>
      loaded(async (world) => {
        const { pilot, skyDemon, cockpit, page, efb } = world;
        pilot.powerOn();
        await pilot.stand(30);
        await pilot.depart(EDBB);
        await pilot.arrive(EDBB);
        page.tap("planTab");
        pilot.stopEngine();
        pilot.powerOff();
        await pilot.stand(30);
        skyDemon.save(route(EDBB, EDCC, PLANNED(110)));
        await pilot.stand(30);
        assert.equal(litres(cockpit), 110);
        battery(pilot);
        engineAlone(pilot);
        await pilot.stand(20);
        assert.equal(pageOf(page), "plan");
        pilot.powerOn();
        await pilot.stand(30);
        assert.match(page.said("statusBar"), SET);
        assert.equal(pageOf(page), "flight");
        efb.notifications.never(DIFFERS);
      }),
  );
}

for (const avionics of ["G1000", null]) {
  const whose = avionics ? "with a G1000" : "without a route plugin";

  test(
    whose +
      ", a route saved after the engine start sets up as before, the page Flight and its warning of the fuel come after that",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, efb, cockpit }) => {
        const page = efb.open();
        pilot.powerOn();
        pilot.startEngine();
        await pilot.stand(40);
        assert.equal(pageOf(page), "plan");
        efb.log.expectError(/^Before takeoff: the aircraft holds /);
        skyDemon.save(route(EDAA, EDBB, PLANNED(60)));
        const seen = [];
        for (let s = 0; s < 30; s++) {
          await pilot.stand(1);
          if (!seen.includes(pageOf(page))) {
            seen.push(pageOf(page));
          }
          // Not before the set-up told what it did.
          if (efb.setupLines().every((l) => !/^Autopilot alt/.test(l))) {
            assert.equal(efb.notifications.count(DIFFERS), 0);
          }
        }
        assert.deepEqual(seen.slice(-2), ["cockpit", "flight"]);
        assert.ok(cockpit.fuelLitres() > 100);
        assert.equal(efb.notifications.count(DIFFERS), 1);
        await pilot.taxi(20);
        assert.equal(efb.notifications.count(DIFFERS), 1);
      }),
  );

  test(
    whose +
      ", a route saved with other fuel once the engine runs and all was checked is warned of as the aircraft rolls",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, efb }) => {
        const page = efb.open();
        skyDemon.save(route(EDAA, EDBB, PLANNED(100)), { ago: 3600 });
        await pilot.prepare();
        pilot.startEngine();
        await pilot.stand(20);
        efb.log.expectError(/^Before takeoff: the aircraft holds /);
        skyDemon.save(route(EDAA, EDBB, PLANNED(60)));
        await pilot.stand(20);
        assert.match(page.said("statusBar"), DIFFERS);
        assert.equal(efb.notifications.count(DIFFERS), 0);
        await pilot.taxi(20);
        assert.equal(efb.notifications.count(DIFFERS), 1);
      }),
  );

  test(
    whose +
      ", the parking brake off: the steps ask for it before the engine start",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, efb, cockpit }) => {
        const page = efb.open();
        const ask = /Set the parking brake too, before the engine start/;
        pilot.brake(false);
        skyDemon.save(route(EDAA, EDBB, PLANNED(100)), { ago: 3600 });
        await pilot.stand(30);
        assert.match(page.said("stepsCard"), ask);
        battery(pilot);
        await pilot.stand(5);
        assert.match(page.said("stepsCard"), ask);
        pilot.brake(true);
        await pilot.stand(15);
        assert.doesNotMatch(page.said("stepsCard"), ask);
        assert.equal(litres(cockpit), 100);
      }),
  );

  test(
    whose +
      ", checked as the engine runs, what goes wrong until the aircraft rolls is warned of too, once",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, efb }) => {
        const page = efb.open();
        skyDemon.save(route(EDAA, EDBB, PLANNED(100)), { ago: 3600 });
        await pilot.prepare();
        pilot.startEngine();
        await pilot.stand(20);
        const warned = () => efb.notifications.count(DIFFERS);
        assert.equal(warned(), 0);
        efb.log.expectError(/^Before takeoff: payload /);
        pilot.did("takes a passenger on");
        pilot.set({ [STATION]: 330 });
        await pilot.stand(20);
        assert.equal(warned(), 0);
        assert.match(page.said("statusBar"), SET);
        await pilot.taxi(20);
        assert.equal(warned(), 1);
        assert.match(page.said("statusBar"), /^Before takeoff: payload /);
        await pilot.stand(20);
        await pilot.taxi(20);
        assert.equal(warned(), 1);
      }),
  );
}
