// A route that comes after the cockpit set-up, from the same start, while
// the avionics are off again: what it changed is set only once their power
// lasted, and the EFB app's page tells what to do until then.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { session } = require("./world.js");
const { EDAA, EDBB, EDCC, route } = require("./places.js");

const ALTITUDE = "AUTOPILOT ALTITUDE LOCK VAR:1";
const BUG = "AUTOPILOT HEADING LOCK DIR:1";
const COM1 = "COM ACTIVE FREQUENCY:1";
const SET = /^Route loaded, cockpit set/;
const loads = [
  { name: "Pilot", fuel: false, amount: 80 },
  { name: "Fuel", fuel: true, amount: 100 },
];

const AIRCRAFT = [
  ["with a G1000", "G1000"],
  ["without a route plugin", null],
];

for (const [aircraft, avionics] of AIRCRAFT) {
  test(
    aircraft +
      ", another route from the same start saved with the avionics off again waits for their power, the page showing the steps, and is set over what they started with",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, cockpit, efb }) => {
        const page = efb.open();
        skyDemon.save(route(EDAA, EDBB, { loads }), { ago: 3600 });
        await pilot.prepare();
        assert.match(page.said("statusBar"), SET);
        const was = { [ALTITUDE]: 3000, [BUG]: 78, [COM1]: 121.9 };
        const holds = (want) => {
          for (const [name, value] of Object.entries(want)) {
            assert.equal(cockpit.read(name), value, name);
          }
        };
        holds(was);
        pilot.powerOff();
        await pilot.stand(100);
        assert.equal(page.said("stepsCard"), "");
        skyDemon.save(route(EDAA, EDCC, { loads, levelFt: 5000 }));
        await pilot.stand(10);
        const waits = (step) => {
          assert.equal(page.said("statusBar"), step);
          assert.equal(page.said("setupHead"), "Will be set again");
          // What it changed alone, not the QNH, the radios nor the loads.
          assert.equal(
            page.said("setupValues"),
            "Altitude | 5,000 ft | Heading, course | 348°",
          );
          assert.equal(page.said("setupNot"), "");
          assert.equal(page.said("loadedLine"), "");
          assert.equal(page.said("needLine"), "");
          assert.ok(!page.amber("statusBar"));
        };
        for (let s = 0; s < 60; s++) {
          await pilot.stand(1);
          holds(was);
          waits("Turn on the battery");
        }
        assert.match(page.said("statusBar"), /^Turn on the battery$/);
        pilot.powerOn();
        await pilot.stand(2);
        // As the avionics start, they have values of their own.
        pilot.set({ [ALTITUDE]: 500, [COM1]: 118 });
        waits("Avionics are starting");
        for (let s = 0; s < 30; s++) {
          await pilot.stand(1);
          if (SET.test(page.said("statusBar"))) {
            assert.match(page.tells("setupHead"), /[Cc]ockpit set again/);
          } else {
            assert.match(
              page.said("statusBar"),
              /^(Avionics are starting|Setting the cockpit)$/,
            );
            assert.equal(page.said("setupHead"), "Will be set again");
          }
        }
        assert.match(page.said("statusBar"), SET);
        assert.equal(page.said("stepsCard"), "");
        assert.match(page.said("loadedLine"), /^Loaded with the cockpit /);
        // COM1, which the route didn't change, is the avionics'.
        holds({ [ALTITUDE]: 5000, [BUG]: 348, [COM1]: 118 });
        assert.doesNotMatch(efb.setupLines().join("\n"), /you changed it/);
        await pilot.depart(EDCC);
        await pilot.arrive(EDCC);
        await pilot.shutDown();
        await pilot.powerAgain();
        assert.match(page.tells("setupHead"), /[Cc]ockpit set \d\d:\d\dZ$/);
      }),
  );

  test(
    aircraft +
      ", another route from the same start saved with the avionics off is given up once the aircraft has flown, and never told to be set",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, cockpit, efb }) => {
        const page = efb.open();
        skyDemon.save(route(EDAA, EDBB, { loads }), { ago: 3600 });
        await pilot.prepare();
        // The battery alone, for the engine.
        const off = {
          "ELECTRICAL AVIONICS BUS VOLTAGE": 0,
          "AVIONICS MASTER SWITCH:1": 0,
          "CIRCUIT AVIONICS ON": 0,
        };
        pilot.set(off);
        await pilot.stand(10);
        // With another load, which it doesn't set again: where a route
        // plugin loads the routes, the pilot is told before takeoff.
        if (avionics) {
          efb.log.expectError(/^Before takeoff: fuel /);
        }
        const more = [loads[0], Object.assign({}, loads[1], { amount: 70 })];
        skyDemon.save(route(EDAA, EDCC, { loads: more, levelFt: 5000 }));
        await pilot.stand(10);
        const waits = () => {
          assert.equal(page.said("statusBar"), "Turn on the avionics");
          assert.equal(page.said("setupNot"), "");
          assert.doesNotMatch(page.said("loadedLine"), /cockpit set-up/);
        };
        waits();
        pilot.startEngine();
        pilot.set(off);
        await pilot.stand(5);
        waits();
        await pilot.depart(EDCC);
        pilot.powerOn();
        await pilot.world.run(60);
        assert.equal(cockpit.read(ALTITUDE), 3000);
        assert.equal(page.said("stepsCard"), "");
        // In the air the line is hidden while all is well: what it holds.
        assert.match(
          page.holds("statusBar"),
          /loaded$|^Handed to the avionics/,
        );
        assert.doesNotMatch(page.holds("statusBar"), SET);
        assert.doesNotMatch(page.said("setupHead"), /Will be set|set again/);
      }),
  );

  test(
    aircraft +
      ", a route saved again with the avionics off that changes nothing set waits for nothing",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, efb }) => {
        const page = efb.open();
        const first = route(EDAA, EDBB, { loads });
        skyDemon.save(first, { ago: 3600 });
        await pilot.prepare();
        const values = page.said("setupValues");
        pilot.powerOff();
        await pilot.stand(10);
        const points = first.points.slice();
        points.splice(2, 0, { lat: 50.02, lon: 7.25, type: "ReportingPoint" });
        skyDemon.save(route(EDAA, EDBB, { loads, points }));
        await pilot.stand(20);
        for (let s = 0; s < 20; s++) {
          await pilot.stand(1);
          assert.match(
            page.said("statusBar"),
            /^Cockpit set \d\d:\d\dZ, avionics off$/,
          );
          assert.equal(page.said("stepsCard"), "");
          assert.equal(page.said("setupValues"), values);
        }
      }),
  );
}

for (const [aircraft, avionics] of AIRCRAFT) {
  test(
    aircraft +
      ", another route with another load, saved in the turnaround before the loads went in, waits for power, and the page says of each what is to come",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, cockpit, efb }) => {
        const page = efb.open();
        skyDemon.save(route(EDAA, EDBB, { loads }), { ago: 3600 });
        await pilot.prepare();
        await pilot.depart(EDBB);
        await pilot.arrive(EDBB);
        skyDemon.save(route(EDBB, EDCC, { loads }));
        await pilot.stand(20);
        // Set up with the engine running, but for the fuel and payload.
        pilot.tapSetUp();
        await pilot.stand(20);
        pilot.stopEngine();
        pilot.powerOff();
        await pilot.stand(20);
        assert.match(
          page.said("stepsCard"),
          /Fuel, payload \| The fuel and payload are l/,
        );
        const more = [loads[0], Object.assign({}, loads[1], { amount: 70 })];
        skyDemon.save(route(EDBB, EDAA, { loads: more, levelFt: 5000 }));
        await pilot.stand(10);
        for (let s = 0; s < 20; s++) {
          await pilot.stand(1);
          assert.match(
            page.said("stepsCard"),
            /Avionics \| Cockpit set( \| On already\? .*)?$/,
          );
          assert.equal(page.said("setupHead"), "Will be set again");
          assert.match(page.said("setupValues"), /^Altitude \| 5,000 ft \| /);
          // The app loads them again by itself, without power.
          assert.equal(
            page.said("loadedLine"),
            avionics ? "Will be loaded with the cockpit set-up" : "",
          );
          assert.equal(
            /^Fuel and payload loaded again /.test(page.said("loadStatus")),
            !avionics,
          );
          assert.ok(!page.amber("statusBar") && !page.amber("needLine"));
          assert.equal(cockpit.read(ALTITUDE), 3000);
        }
        pilot.powerOn();
        await pilot.stand(40);
        assert.equal(cockpit.read(ALTITUDE), 5000);
        const { vars } = pilot.world.sim;
        assert.equal(Math.round(vars["FUEL TOTAL QUANTITY"] * 3.785), 70);
        assert.match(page.said("statusBar"), SET);
        assert.equal(page.said("needLine"), "");
      }),
  );
}

for (const [aircraft, avionics] of AIRCRAFT) {
  for (const after of [1, 2, 3, 4]) {
    test(
      aircraft +
        ", a route saved with another level " +
        after +
        " s after the avionics' power came, whose start changed the altitude, is set over that",
      () =>
        session({ avionics }, async ({ pilot, skyDemon, cockpit, efb }) => {
          const page = efb.open();
          skyDemon.save(route(EDAA, EDBB, { loads }), { ago: 3600 });
          await pilot.prepare();
          pilot.powerOff();
          await pilot.stand(20);
          pilot.powerOn();
          await pilot.stand(1);
          pilot.set({ [ALTITUDE]: 500 });
          await pilot.stand(after - 1);
          skyDemon.save(route(EDAA, EDBB, { loads, levelFt: 5000 }));
          await pilot.stand(30);
          assert.equal(cockpit.read(ALTITUDE), 5000);
          assert.match(page.said("statusBar"), SET);
          assert.doesNotMatch(efb.setupLines().join("\n"), /you changed it/);
        }),
    );
  }

  for (const [when, early] of [
    ["before", true],
    ["after", false],
  ]) {
    test(
      aircraft +
        ", a route saved " +
        when +
        " the avionics' power came for a moment, in which they changed the altitude, is set over that once it lasts",
      () =>
        session({ avionics }, async ({ pilot, skyDemon, cockpit, efb }) => {
          const page = efb.open();
          skyDemon.save(route(EDAA, EDBB, { loads }), { ago: 3600 });
          await pilot.prepare();
          pilot.powerOff();
          await pilot.stand(20);
          const save = async () => {
            skyDemon.save(route(EDAA, EDCC, { loads, levelFt: 6500 }));
            await pilot.stand(10);
          };
          if (early) {
            await save();
          }
          pilot.powerOn();
          await pilot.stand(1);
          pilot.set({ [ALTITUDE]: 500 });
          await pilot.stand(2);
          pilot.powerOff();
          await pilot.stand(3);
          if (!early) {
            await save();
          }
          assert.equal(page.said("setupHead"), "Will be set again");
          assert.match(page.said("setupValues"), /^Altitude \| 6,500 ft \| /);
          assert.equal(cockpit.read(ALTITUDE), 500);
          pilot.powerOn();
          await pilot.stand(30);
          assert.equal(cockpit.read(ALTITUDE), 6500);
          assert.equal(cockpit.read(BUG), 348);
          assert.match(page.said("statusBar"), SET);
          assert.doesNotMatch(efb.setupLines().join("\n"), /you changed it/);
        }),
    );
  }

  test(
    aircraft +
      ", an altitude the pilot sets with the avionics on again stays, also with them off once more",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, cockpit, efb }) => {
        skyDemon.save(route(EDAA, EDBB, { loads }), { ago: 3600 });
        await pilot.prepare();
        pilot.powerOff();
        await pilot.stand(20);
        pilot.powerOn();
        await pilot.stand(20);
        pilot.set({ [ALTITUDE]: 4200 });
        await pilot.stand(5);
        pilot.powerOff();
        await pilot.stand(5);
        pilot.powerOn();
        await pilot.stand(20);
        skyDemon.save(route(EDAA, EDCC, { loads, levelFt: 6500 }));
        await pilot.stand(30);
        assert.equal(cockpit.read(ALTITUDE), 4200);
        assert.equal(cockpit.read(BUG), 348);
        assert.match(
          efb.setupLines().join("\n"),
          /ALT 4200 stays, not set to 6500: you changed it/,
        );
      }),
  );

  test(
    aircraft +
      ", an altitude the pilot sets with the avionics off stays, also after their power came for a moment",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, cockpit, efb }) => {
        skyDemon.save(route(EDAA, EDBB, { loads }), { ago: 3600 });
        await pilot.prepare();
        pilot.powerOff();
        await pilot.stand(20);
        pilot.powerOn();
        await pilot.stand(3);
        pilot.powerOff();
        await pilot.stand(3);
        pilot.set({ [ALTITUDE]: 4200 });
        await pilot.stand(5);
        pilot.powerOn();
        await pilot.stand(2);
        skyDemon.save(route(EDAA, EDCC, { loads, levelFt: 6500 }));
        await pilot.stand(30);
        assert.equal(cockpit.read(ALTITUDE), 4200);
        assert.equal(cockpit.read(BUG), 348);
        assert.match(
          efb.setupLines().join("\n"),
          /ALT 4200 stays, not set to 6500: you changed it/,
        );
      }),
  );

  for (const [when, off] of [
    ["on", false],
    ["off", true],
  ]) {
    test(
      aircraft +
        ", an altitude the pilot set with the avionics " +
        when +
        ", over which they put the set-up's back as they started, is set again",
      () =>
        session({ avionics }, async ({ pilot, skyDemon, cockpit, efb }) => {
          skyDemon.save(route(EDAA, EDBB, { loads }), { ago: 3600 });
          await pilot.prepare();
          if (off) {
            pilot.powerOff();
            await pilot.stand(10);
          }
          pilot.set({ [ALTITUDE]: 4200 });
          await pilot.stand(10);
          pilot.powerOff();
          await pilot.stand(10);
          pilot.powerOn();
          await pilot.stand(2);
          pilot.set({ [ALTITUDE]: 3000 });
          await pilot.stand(30);
          skyDemon.save(route(EDAA, EDCC, { loads, levelFt: 6500 }));
          await pilot.stand(30);
          assert.equal(cockpit.read(ALTITUDE), 6500);
          assert.doesNotMatch(efb.setupLines().join("\n"), /you changed it/);
        }),
    );
  }

  test(
    aircraft +
      ", a route from where the aircraft stands takes the place of the airport alone tapped to be set up, which waits for power",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, cockpit, efb }) => {
        const page = efb.open();
        skyDemon.save(route(EDAA, EDBB, { loads }), { ago: 3600 });
        await pilot.prepare();
        // The pilot's, which a tap sets over.
        pilot.set({ [COM1]: 122.5 });
        pilot.powerOff();
        await pilot.stand(20);
        skyDemon.save(route(EDBB, EDCC, { loads }));
        await pilot.stand(10);
        pilot.tapSetUp();
        await pilot.stand(10);
        assert.match(page.said("setupHead"), /^Will be set (again )?for EDAA$/);
        skyDemon.save(route(EDAA, EDCC, { loads, levelFt: 6500 }));
        await pilot.stand(10);
        assert.equal(page.said("statusBar"), "Turn on the battery");
        assert.match(page.said("setupHead"), /^Will be set( again)?$/);
        assert.match(page.said("setupValues"), /Altitude \| 6,500 ft/);
        assert.equal(cockpit.read(ALTITUDE), 3000);
        pilot.powerOn();
        await pilot.stand(60);
        assert.equal(cockpit.read(ALTITUDE), 6500);
        assert.equal(cockpit.read(BUG), 348);
        assert.equal(cockpit.read(COM1), 121.9);
        assert.match(page.said("statusBar"), SET);
        assert.doesNotMatch(efb.setupLines().join("\n"), /no route/);
      }),
  );
}
