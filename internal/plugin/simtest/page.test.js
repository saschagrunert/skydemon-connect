// What the EFB app's page says of the cockpit set-up from the flight's
// start to the stand at its end: whatever the G1000 set up, or the app
// itself, is told of the route and of the flight it was for, and of no
// other.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { session } = require("./world.js");
const { EDAA, EDBB, EDCC, route } = require("./places.js");
const { along } = require("./sim.js");

// What the aircraft is to be loaded with, on the routes below.
const loads = [
  { name: "Pilot", fuel: false, amount: 80 },
  { name: "Fuel", fuel: true, amount: 100 },
];

const SET = /^Route loaded, cockpit set/;
const WITH_SETUP = /^Loaded with the cockpit set-up/;

// The aircraft with a G1000, whose route plugin sets the cockpit up, and
// one without, where the app does.
const AIRCRAFT = [
  ["with a G1000", "G1000"],
  ["without a route plugin", null],
];

/**
 * Stops the engine, switches all off, and sits in the dark a while: from
 * the turnaround on, the page never has the steps nor the loads of a
 * route that the cockpit won't be set up for.
 */
async function coldAndDark(pilot, page) {
  pilot.stopEngine();
  pilot.powerOff();
  for (let s = 0; s < 20; s++) {
    await pilot.stand(1);
    assert.doesNotMatch(page.said("statusBar"), /Step \d of 5/);
    assert.doesNotMatch(page.said("loadedLine"), /at the route's start/);
  }
}

/**
 * The page tells of no set-up for the flight to come, but the steps, the
 * status line the same one; what became of the route its card says.
 */
function waitsForPower(page, next) {
  assert.match(page.said("statusBar"), /^Turn on the battery \| Step /);
  assert.match(page.said("stepsCard"), /Turn on the battery/);
  assert.equal(page.said("setupHead"), next);
  assert.equal(page.said("setupBad"), "");
  assert.doesNotMatch(page.said("loadedLine"), WITH_SETUP);
  // The fuel and payload are yet to be loaded, but nothing went wrong.
  assert.match(page.said("needLine"), /^(Not loaded by the cockpit set-up)?$/);
  assert.ok(!page.amber("needLine") && !page.amber("statusBar"));
}

for (const [where, to] of [
  ["elsewhere", EDCC],
  ["from the airport it left", null],
]) {
  test(
    "with a G1000, a route " +
      where +
      " loaded in flight isn't said to have the cockpit set, up to its own set-up",
    () =>
      session({ avionics: "G1000" }, async ({ pilot, skyDemon, efb }) => {
        const page = efb.open();
        skyDemon.save(route(EDAA, EDBB, { loads }), { ago: 3600 });
        await pilot.prepare();
        assert.match(page.said("statusBar"), SET);
        assert.match(page.said("loadedLine"), WITH_SETUP);
        await pilot.depart(EDBB);
        await pilot.flyTo(along(EDAA, 90, to ? 6 : 3));
        const next = to
          ? route(EDBB, to, { loads })
          : route(EDAA, EDCC, { loads });
        const loaded =
          "The G1000: " + (to ? "EDBB-EDCC" : "EDAA-EDCC") + " loaded";
        skyDemon.save(next);
        await pilot.flyTo(along(EDAA, 90, to ? 8 : 5));
        pilot.answer("LOAD");
        await pilot.world.run(10);

        const told = () => {
          assert.equal(page.said("statusBar"), loaded);
          assert.doesNotMatch(page.said("loadedLine"), WITH_SETUP);
          // Of the arrival's presets alone, where near it.
          assert.match(
            page.said("setupHead"),
            /^(The G1000: Cockpit set \d\d:\d\dZ, for the route before|Arrival .*)$/,
          );
        };
        told();
        if (!to) {
          return;
        }
        // A turnaround with the engine running sets nothing up.
        await pilot.arrive(EDBB);
        await pilot.stand(120);
        told();
        // Parked with it stopped, its own set-up is told.
        await pilot.shutDown();
        assert.match(page.said("statusBar"), SET);
        assert.match(page.said("setupValues"), /COM1 \| 122\.500/);
      }),
  );
}

for (const [aircraft, avionics] of AIRCRAFT) {
  test(
    aircraft +
      ", after a round trip and after an arrival elsewhere, cold and dark, the page tells what to do next, not what was set before",
    async () => {
      for (const to of [EDAA, EDBB]) {
        await session({ avionics }, async ({ pilot, skyDemon, efb }) => {
          const page = efb.open();
          skyDemon.save(route(EDAA, to, { loads }), { ago: 3600 });
          await pilot.prepare();
          assert.match(page.said("statusBar"), SET);
          await pilot.depart(to === EDAA ? along(EDAA, 45, 6) : to);
          if (to === EDAA) {
            await pilot.flyTo(along(EDAA, 45, 6));
          }
          await pilot.arrive(to);
          assert.match(page.said("statusBar"), SET);
          await coldAndDark(pilot, page);
          waitsForPower(page, "Will be set for " + to.code);
          if (to === EDBB) {
            assert.match(
              page.said("routeLine"),
              avionics
                ? /^No route for this flight: .* tap Load in the G1000$/
                : /^No route for this flight: .* NM away$/,
            );
          }
          // The airport's own set-up then.
          pilot.powerOn();
          await pilot.stand(30);
          assert.match(
            page.said("setupHead"),
            /^(The G1000: )?Cockpit set \d\d:\d\dZ$/,
          );
          assert.doesNotMatch(page.said("statusBar"), SET);
          assert.doesNotMatch(page.said("loadedLine"), WITH_SETUP);
          // It isn't to load any: nothing went wrong.
          assert.ok(!page.amber("needLine") && !page.amber("loadedLine"));
        });
      }
    },
  );

  test(
    aircraft +
      ", fuel and payload not loaded at a start with the engine running warn before the flight alone, and stay to load after it",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, efb }) => {
        const why = "Fuel and payload not loaded: the engines run";
        const page = efb.open();
        // Its own fuel and payload aren't the route's.
        efb.log.expectError(/^Before takeoff: the aircraft holds /);
        pilot.powerOn();
        pilot.startEngine();
        skyDemon.save(route(EDAA, EDBB, { loads }), { ago: 3600 });
        await pilot.stand(30);
        assert.equal(page.said("statusBar"), why);
        assert.equal(page.said("needLine"), why);
        assert.ok(page.amber("statusBar") && page.amber("needLine"));
        await pilot.depart(EDBB);
        await pilot.arrive(EDBB);
        assert.match(page.said("statusBar"), SET);
        assert.equal(page.said("needLine"), "");
        assert.doesNotMatch(page.said("loadedLine"), /not loaded: the/);
        assert.ok(page.shown("loadButtons"));
        await pilot.stand(120);
        assert.match(page.said("statusBar"), SET);
        // Loaded for the next flight before the engine stops: still so.
        page.tap("load");
        await pilot.stand(15);
        await pilot.shutDown();
        assert.match(page.said("loadStatus"), /^Loaded at /);
        assert.doesNotMatch(page.said("statusBar"), /not loaded/);
      }),
  );

  test(
    aircraft +
      ", the next route saved as the aircraft stands with the engine running after a landing has no warning that its fuel and payload aren't loaded",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, efb }) => {
        const page = efb.open();
        skyDemon.save(route(EDAA, EDBB, { loads }), { ago: 3600 });
        await pilot.prepare();
        await pilot.depart(EDBB);
        await pilot.arrive(EDBB);
        skyDemon.save(route(EDBB, EDCC, { loads }));
        await pilot.stand(30);
        assert.match(page.said("routeLine"), /EDBB-EDCC|^Handed to /);
        assert.ok(!page.amber("statusBar") && !page.amber("needLine"));
        await pilot.shutDown();
        assert.match(page.said("statusBar"), SET);
      }),
  );

  test(
    aircraft +
      ", fuel and payload loaded with a tap before takeoff don't warn after the flight, and what the tap said is gone at the turnaround",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, efb }) => {
        const page = efb.open();
        pilot.brake(false);
        skyDemon.save(route(EDAA, EDBB, { loads }), { ago: 3600 });
        await pilot.prepare();
        assert.equal(
          page.said("statusBar"),
          "Fuel and payload not loaded: the parking brake is off",
        );
        page.tap("loadHere");
        await pilot.stand(15);
        assert.match(page.said("statusBar"), SET);
        assert.match(page.said("loadStatus"), /^Loaded at /);
        await pilot.depart(EDBB);
        await pilot.arrive(EDBB);
        assert.match(page.said("statusBar"), SET);
        assert.match(page.said("loadStatus"), /^Loaded at /);
        await coldAndDark(pilot, page);
        assert.equal(page.said("loadStatus"), "");
        waitsForPower(page, "Will be set for EDBB");
      }),
  );

  test(
    aircraft +
      ", a route saved again keeps the values set before, those it changed marked, and what it didn't change set",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, efb }) => {
        const page = efb.open();
        const first = route(EDAA, EDBB, { loads });
        skyDemon.save(first, { ago: 3600 });
        await pilot.prepare();
        const was = page.said("setupValues");
        assert.match(was, /^Altitude \| 3,000 ft \| Heading, course \| 078°/);
        assert.match(was, /\| Payload \| 80 kg \| 1 station$/);
        // Another way to the same first point: nothing to set again.
        const points = first.points.slice();
        points.splice(2, 0, { lat: 50.02, lon: 7.25, type: "ReportingPoint" });
        skyDemon.save(route(EDAA, EDBB, { loads, points }));
        await pilot.stand(30);
        assert.match(page.said("statusBar"), SET);
        assert.equal(page.said("setupValues"), was);

        skyDemon.save(route(EDAA, EDBB, { loads, points, levelFt: 5000 }));
        await pilot.stand(30);
        assert.match(page.said("setupHead"), /Cockpit set again/);
        assert.equal(
          page.said("setupValues"),
          was.replace("3,000 ft", "5,000 ft | changed"),
        );
        assert.match(page.said("loadedLine"), WITH_SETUP);
        assert.equal(page.said("needLine"), "");
      }),
  );

  test(
    aircraft +
      ", a route from elsewhere tapped cold and dark: the steps are the airport's, the route's card says it is there, and its loads wait for its start",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, efb }) => {
        const page = efb.open();
        skyDemon.save(route(EDBB, EDCC, { loads }), { ago: 86400 });
        await pilot.stand(30);
        waitsForPower(page, "Will be set for EDAA");
        assert.match(page.said("routeLine"), /^No route for this flight: /);
        const there = () => {
          assert.equal(page.said("routeHead"), "Route Bb - Cc");
          assert.match(
            page.said("routeLine"),
            avionics ? /^The G1000: EDBB-EDCC loaded$/ : /^Handed to the /,
          );
          assert.match(page.said("loadedLine"), / loads? them at the route's /);
          assert.equal(page.said("needLine"), "");
        };
        if (avionics) {
          pilot.tapLoad();
        } else {
          pilot.tapSend();
        }
        await pilot.stand(10);
        assert.match(page.said("statusBar"), /^Turn on the battery \| Step 1 /);
        there();
        pilot.powerOn();
        await pilot.stand(60);
        assert.match(page.said("setupHead"), /Cockpit set \d\d:\d\dZ$/);
        // Each set-up tells its own reason, not the tap's for the route.
        page.tap("setupFold");
        assert.match(
          page.said("setupMore"),
          avionics
            ? /^For EDAA, without a route: your newest route starts 14 NM away /
            : /^For EDAA, without a route: set up anew with a tap /,
        );
        assert.doesNotMatch(page.said("statusBar"), SET);
        there();
      }),
  );

  test(
    aircraft +
      ", a route from elsewhere loaded as the engine stops after a landing is this flight's on the page, and its loads wait for its start",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, efb }) => {
        const page = efb.open();
        skyDemon.save(route(EDAA, EDAA, { loads }), { ago: 86400 });
        await pilot.prepare();
        await pilot.depart(EDBB);
        await pilot.flyTo(along(EDAA, 90, 6));
        skyDemon.save(route(EDBB, EDCC, { loads }));
        await pilot.flyTo(along(EDAA, 90, 8));
        await pilot.arrive(EDAA);
        pilot.stopEngine();
        if (avionics) {
          pilot.answer("LOAD");
        } else {
          pilot.tapSend();
        }
        await pilot.stand(60);
        assert.equal(page.said("routeHead"), "Route Bb - Cc");
        assert.doesNotMatch(page.said("statusBar"), /^No route|cockpit set/);
        assert.match(page.said("setupHead"), /Cockpit set \d\d:\d\dZ$/);
        assert.match(page.said("setupValues"), /COM1 \| 121\.900/);
        assert.match(page.said("loadedLine"), / loads? them at the route's /);
        assert.equal(page.said("needLine"), "");
      }),
  );

  test(
    aircraft +
      ", a route saved at the stand from elsewhere and loaded before the airport's set-up ran: its loads wait for its start",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, efb }) => {
        const page = efb.open();
        await pilot.stand(20);
        skyDemon.save(route(EDBB, EDCC, { loads }));
        await pilot.stand(20);
        if (avionics) {
          pilot.answer("LOAD");
        } else {
          pilot.tapSend();
        }
        await pilot.stand(10);
        waitsForPower(page, "Will be set for EDAA");
        const later = () => {
          assert.match(page.said("loadedLine"), / loads? them at the route's /);
          assert.equal(page.said("needLine"), "");
        };
        later();
        // The airport set up, the route's own waits.
        pilot.powerOn();
        await pilot.stand(60);
        assert.match(page.said("setupHead"), /Cockpit set \d\d:\d\dZ$/);
        later();
      }),
  );
}

// Its fuel changed since, and its fuel and payload once in the aircraft.
const changed = [loads[0], Object.assign({}, loads[1], { amount: 70 })];
const LATER =
  /^The cockpit set-up loads them at the route's start \(\d+ NM away\)$/;
const WILL_LOAD = "Will be loaded with the cockpit set-up";

/** The litres of fuel the aircraft holds, rounded. */
function litres(pilot) {
  const { vars } = pilot.world.sim;
  const tanks = ["LEFT", "RIGHT"].map(
    (side) => vars["FUEL TANK " + side + " MAIN QUANTITY"],
  );
  return Math.round((tanks[0] + tanks[1]) * 3.785411784);
}

for (const [taps, tap] of [
  ["Send to avionics", (pilot) => pilot.tapSend()],
  [
    "Send to avionics, then Set up the cockpit now",
    async (pilot) => {
      pilot.tapSend();
      await pilot.stand(10);
      pilot.tapSetUp();
    },
  ],
  [
    "Set up the cockpit now, then Send to avionics",
    async (pilot) => {
      pilot.tapSetUp();
      await pilot.stand(10);
      pilot.tapSend();
    },
  ],
]) {
  test(
    "without a route plugin, a route from elsewhere saved after a set-up and tapped with " +
      taps +
      ": its loads wait for its start, and load there",
    async () => {
      // After the airport's set-up alone, a route's, and in a turnaround.
      for (const before of ["airport", "route", "turnaround"]) {
        await session(
          { avionics: null },
          async ({ pilot, skyDemon, efb, msfs }) => {
            const page = efb.open();
            if (before !== "airport") {
              skyDemon.save(route(EDAA, EDBB, { loads }), { ago: 3600 });
            }
            await pilot.prepare();
            let next = route(EDBB, EDCC, { loads: changed });
            if (before === "turnaround") {
              await pilot.depart(EDBB);
              await pilot.arrive(EDBB);
              await pilot.shutDown();
              next = route(EDCC, EDAA, { loads: changed });
            }
            skyDemon.save(next);
            await pilot.stand(20);
            const waits = () => {
              assert.match(page.said("loadedLine"), LATER, before);
              assert.equal(page.said("needLine"), "", before);
              assert.ok(!page.amber("statusBar"), before);
            };
            waits();
            await tap(pilot);
            for (let s = 0; s < 60; s++) {
              await pilot.stand(1);
              waits();
            }
            msfs.move(before === "turnaround" ? EDCC : EDBB);
            await pilot.stand(60);
            assert.equal(litres(pilot), 70, before);
            assert.match(page.said("loadedLine"), WITH_SETUP, before);
          },
        );
      }
    },
  );
}

test("with a G1000, fuel changed in SkyDemon after the set-up: the page says so, and offers Load until the aircraft holds it", () =>
  session({ avionics: "G1000" }, async ({ pilot, skyDemon, efb }) => {
    const why = "SkyDemon's fuel and payload changed since the set-up";
    const page = efb.open();
    skyDemon.save(route(EDAA, EDBB, { loads }), { ago: 3600 });
    await pilot.prepare();
    assert.match(page.said("loadedLine"), WITH_SETUP);
    skyDemon.save(route(EDAA, EDBB, { loads: changed }));
    await pilot.stand(30);
    assert.equal(litres(pilot), 100);
    assert.equal(page.said("loadedLine"), why);
    assert.equal(page.said("needLine"), why);
    assert.ok(page.shown("needButtons"));
    // Nothing went wrong.
    assert.ok(!page.amber("needLine") && !page.amber("statusBar"));
    assert.match(page.said("statusBar"), SET);
    page.tap("loadHere");
    await pilot.stand(15);
    assert.equal(litres(pilot), 70);
    assert.equal(page.said("needLine"), "");
    // Back to the first, which the set-up loaded: the aircraft holds the
    // others by now.
    skyDemon.save(route(EDAA, EDBB, { loads }));
    await pilot.stand(30);
    assert.equal(page.said("loadedLine"), why);
    // The next flight's set-up loads its own, whatever Load put in before.
    skyDemon.save(route(EDAA, EDBB, { loads: changed }));
    await pilot.depart(EDBB);
    await pilot.arrive(EDBB);
    skyDemon.save(route(EDBB, EDCC, { loads }));
    await pilot.shutDown();
    assert.equal(litres(pilot), 100);
    assert.match(page.said("loadedLine"), WITH_SETUP);
    assert.equal(page.said("needLine"), "");
  }));

test("without a route plugin, fuel changed in SkyDemon after the set-up is loaded again, no warning meanwhile", () =>
  session({ avionics: null }, async ({ pilot, skyDemon, efb }) => {
    const page = efb.open();
    skyDemon.save(route(EDAA, EDBB, { loads }), { ago: 3600 });
    await pilot.prepare();
    skyDemon.save(route(EDAA, EDBB, { loads: changed }));
    for (let s = 0; s < 20; s++) {
      await pilot.stand(1);
      assert.ok(!page.amber("loadedLine") && !page.amber("needLine"));
    }
    assert.equal(litres(pilot), 70);
    assert.match(page.said("loadStatus"), /^Fuel and payload loaded again at /);
  }));

for (const [aircraft, avionics] of AIRCRAFT) {
  test(
    aircraft +
      ", Set up the cockpit now tapped cold and dark after a set-up: the page shows the steps until it set up anew, what was set kept",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, efb }) => {
        const page = efb.open();
        skyDemon.save(route(EDAA, EDBB, { loads }), { ago: 3600 });
        await pilot.prepare();
        const was = page.said("setupHead");
        pilot.powerOff();
        await pilot.stand(10);
        // Nothing to wait for before the tap.
        assert.match(page.said("statusBar"), SET);
        assert.equal(page.said("stepsCard"), "");
        pilot.tapSetUp();
        await pilot.stand(10);
        const waits = () => {
          assert.match(page.said("statusBar"), /^Turn on the battery \| Step /);
          assert.match(page.said("stepsCard"), /Turn on the battery/);
          assert.equal(page.said("setupHead"), "Will be set again");
          assert.equal(page.said("needLine"), "");
        };
        waits();
        assert.match(page.said("loadedLine"), WITH_SETUP);
        page.tap("setupFold");
        assert.ok(page.said("setupMore").startsWith(was));
        assert.match(page.said("setupMore"), /Fuel and payload, SkyDemon's/);
        // Changed meanwhile: loaded with it, not before.
        skyDemon.save(route(EDAA, EDBB, { loads: changed }));
        await pilot.stand(30);
        waits();
        assert.equal(page.said("loadedLine"), WILL_LOAD);
        assert.equal(litres(pilot), 100);
        pilot.powerOn();
        for (let s = 0; s < 30; s++) {
          await pilot.stand(1);
          // The set-up before is never the one told as it sets anew.
          if (SET.test(page.said("statusBar"))) {
            assert.notEqual(page.said("setupHead"), was);
          } else {
            assert.match(
              page.said("statusBar"),
              /^(Turn on|Avionics are starting|Setting the cockpit) /,
            );
          }
        }
        assert.match(page.said("statusBar"), SET);
        assert.equal(litres(pilot), 70);
        assert.match(page.said("loadedLine"), WITH_SETUP);
        assert.equal(page.said("stepsCard"), "");
      }),
  );

  test(
    aircraft +
      ", a route after the airport's own set-up, the avionics off again: the page shows the steps until it set up",
    async () => {
      for (const landed of [false, true]) {
        await session({ avionics }, async ({ pilot, skyDemon, efb }) => {
          const page = efb.open();
          if (landed) {
            skyDemon.save(route(EDAA, EDBB, { loads }), { ago: 3600 });
          }
          await pilot.prepare();
          let next = route(EDAA, EDBB, { loads: changed });
          if (landed) {
            await pilot.depart(EDBB);
            await pilot.arrive(EDBB);
            await pilot.shutDown();
            next = route(EDBB, EDCC, { loads: changed });
          }
          assert.match(page.said("setupHead"), /Cockpit set \d\d:\d\dZ$/);
          pilot.powerOff();
          await pilot.stand(20);
          assert.equal(page.said("stepsCard"), "");
          skyDemon.save(next);
          await pilot.stand(10);
          for (let s = 0; s < 60; s++) {
            await pilot.stand(1);
            waitsForPower(page, "Will be set again");
            assert.equal(page.said("loadedLine"), WILL_LOAD);
          }
          pilot.powerOn();
          // On the first flight never said that the transponder isn't set,
          // as it is being set.
          for (let s = 0; s < 30; s++) {
            await pilot.stand(1);
            const values = page.said("setupValues");
            assert.equal(/Transponder \| 7000/.test(values), !landed, values);
            const not = page.said("setupNot");
            assert.equal(/transponder.*only once/i.test(not), landed, not);
          }
          assert.match(page.said("statusBar"), SET);
          assert.match(page.said("setupHead"), /Cockpit set \d\d:\d\dZ$/);
          assert.equal(page.said("stepsCard"), "");
          assert.equal(litres(pilot), 70);
        });
      }
    },
  );

  test(
    aircraft +
      ", moved after the airport's own set-up, the avionics off again: the page shows the steps for the new one",
    () =>
      session({ avionics }, async ({ pilot, efb, msfs }) => {
        const page = efb.open();
        await pilot.prepare();
        pilot.powerOff();
        await pilot.stand(20);
        msfs.move(EDBB);
        await pilot.stand(10);
        assert.equal(
          page.said("statusBar"),
          "Turn on the battery | Step 1 of 3",
        );
        assert.equal(page.said("setupHead"), "Will be set again for EDBB");
        pilot.powerOn();
        await pilot.stand(30);
        assert.equal(page.said("stepsCard"), "");
        assert.match(page.said("setupHead"), /Cockpit set \d\d:\d\dZ$/);
      }),
  );

  test(
    aircraft +
      ", set up with a tap as the engine runs after a landing: the fuel and payload wait for the turnaround's power, no warning",
    async () => {
      for (const dark of [true, false]) {
        for (const tap of ["set-up", "route", "set-up, then another"]) {
          await session({ avionics }, async ({ pilot, skyDemon, efb }) => {
            const page = efb.open();
            const which = tap + (dark ? ", dark" : ", with power");
            skyDemon.save(route(EDAA, EDBB, { loads }), { ago: 3600 });
            await pilot.prepare();
            await pilot.depart(EDBB);
            await pilot.arrive(EDBB);
            const another = tap === "set-up, then another";
            const next = { loads: another ? loads : changed };
            skyDemon.save(route(EDBB, EDCC, next));
            await pilot.stand(20);
            if (tap.startsWith("set-up")) {
              pilot.tapSetUp();
            } else if (avionics) {
              pilot.tapLoad();
            } else {
              pilot.tapSend();
            }
            await pilot.stand(20);
            if (another) {
              // From the same start: only what it changes is set again.
              skyDemon.save(route(EDBB, EDAA, { loads: changed }));
              for (let s = 0; s < 20; s++) {
                await pilot.stand(1);
                assert.match(page.said("setupHead"), /Cockpit set.* \d\d:/);
              }
            }
            const calm = () => {
              for (const name of ["statusBar", "needLine", "loadedLine"]) {
                assert.ok(!page.amber(name), which + ": " + page.said(name));
              }
            };
            calm();
            pilot.stopEngine();
            if (dark) {
              pilot.powerOff();
              for (let s = 0; s < 60; s++) {
                await pilot.stand(1);
                calm();
              }
              assert.match(
                page.said("statusBar"),
                /^Turn on the battery \| Step 3 of 5$/,
              );
              assert.match(
                page.said("stepsCard"),
                /Fuel, payload \| Turn on the battery \| The fuel and payload /,
              );
              // What was set stays told.
              assert.match(page.said("setupHead"), /Cockpit set/);
              assert.equal(page.said("loadedLine"), WILL_LOAD);
              assert.equal(page.said("needLine"), "");
              pilot.powerOn();
            }
            for (let s = 0; s < 40; s++) {
              await pilot.stand(1);
              calm();
              // Once the app looked, and saw the engine stopped.
              if (dark || s >= 3) {
                assert.match(
                  page.said("loadedLine"),
                  /^(Will be loaded|Loaded) with the cockpit set-up/,
                );
              }
            }
            assert.equal(litres(pilot), 70, which);
            assert.match(page.said("statusBar"), SET);
            assert.match(page.said("loadedLine"), WITH_SETUP);
            if (another) {
              // What was set again isn't told as set before too.
              page.tap("setupFold");
              const told = page.said("setupMore").split("Set before:");
              assert.equal(told.length, 2, page.said("setupMore"));
              assert.match(told[0], /changed with the route/);
              assert.match(told[0], /Fuel and payload, SkyDemon's/);
              assert.doesNotMatch(told[1], /changed with the route/);
            }
          });
        }
      }
    },
  );
}

test("with a G1000, a route kept out of it at its start: its loads are left to the pilot, no warning", () =>
  session({ avionics: "G1000" }, async ({ pilot, skyDemon, efb, msfs }) => {
    const page = efb.open();
    await pilot.prepare();
    skyDemon.save(route(EDBB, EDCC, { loads }));
    await pilot.stand(20);
    pilot.answer("KEEP");
    // Asked again there.
    msfs.move(EDBB);
    await pilot.stand(20);
    pilot.answer("KEEP");
    await pilot.stand(20);
    const why =
      "Not loaded by the cockpit set-up: the route was kept out of the G1000";
    assert.equal(page.said("loadedLine"), why);
    assert.equal(page.said("needLine"), why);
    assert.ok(page.shown("needButtons"));
    assert.ok(!page.amber("needLine") && !page.amber("statusBar"));
    // Loaded after all: its set-up loads them.
    pilot.tapLoad();
    await pilot.stand(40);
    assert.equal(litres(pilot), 100);
    assert.match(page.said("loadedLine"), WITH_SETUP);
  }));

test("with a G1000, Load tapped just after Set up the cockpit now: each says so until the G1000 took it, whatever the other changes", async () => {
  for (const wait of [3, 4, 5, 6]) {
    await session({ avionics: "G1000" }, async ({ pilot, skyDemon, efb }) => {
      const page = efb.open();
      skyDemon.save(route(EDBB, EDCC), { ago: 86400 });
      await pilot.prepare();
      pilot.tapSetUp();
      await pilot.stand(wait);
      pilot.tapLoad();
      const asking = (ref) => page.said(ref).startsWith("Asking the G1000 ");
      let alone = 0;
      for (let s = 0; s < 30; s++) {
        await pilot.stand(1);
        // Never again to tap what was tapped.
        assert.doesNotMatch(page.said("routeLine"), /tap Load/);
        if (asking("routeLine") && !asking("setupHead")) {
          alone++;
          // The dot of what is being done, on both.
          assert.ok(asking("statusBar") && page.busy("statusBar"));
          assert.ok(page.busy("routeLine"));
        }
      }
      assert.ok(alone > 0);
      assert.equal(page.said("routeLine"), "The G1000: EDBB-EDCC loaded");
      assert.match(page.said("setupHead"), /Cockpit set \d\d:\d\dZ$/);
    });
  }
});

test("with a G1000, Load and Set up the cockpit now tapped at once: each says so in its own place until the G1000 took it", () =>
  session({ avionics: "G1000" }, async ({ pilot, skyDemon, efb }) => {
    const page = efb.open();
    skyDemon.save(route(EDBB, EDCC), { ago: 86400 });
    await pilot.prepare();
    pilot.tapSetUp();
    pilot.tapLoad();
    let asked = 0;
    for (let s = 0; s < 30; s++) {
      await pilot.stand(1);
      // Never again to tap what was tapped.
      assert.doesNotMatch(page.said("routeLine"), /tap Load/);
      const load = page
        .said("routeLine")
        .startsWith("Asking the G1000 to load");
      const setUp = page
        .said("setupHead")
        .startsWith("Asking the G1000 to set");
      assert.ok(setUp || !load, "the load is taken first");
      asked += load && setUp ? 1 : 0;
    }
    assert.ok(asked > 0);
    assert.equal(page.said("routeLine"), "The G1000: EDBB-EDCC loaded");
    assert.match(page.said("setupHead"), /Cockpit set \d\d:\d\dZ$/);
  }));

for (const [aircraft, avionics] of AIRCRAFT) {
  test(
    aircraft +
      ", the transponder's code is in the list of what will be set and was, on the first flight alone, and why not after it",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, cockpit, efb }) => {
        const CODE = "TRANSPONDER CODE:1";
        const VFR = /Transponder \| 7000 \| VFR/;
        const FIRST =
          /not the transponder: it is set only once, before the first takeoff|transponder \(it is set only once, before the first takeoff\)/i;
        const page = efb.open();
        skyDemon.save(route(EDAA, EDBB, { loads }), { ago: 3600 });
        await pilot.stand(30);
        assert.equal(page.said("setupHead"), "Will be set");
        assert.match(page.said("setupValues"), VFR);
        // One dialled in meanwhile stays, and the page follows it.
        pilot.set({ [CODE]: 4512 });
        await pilot.stand(5);
        assert.doesNotMatch(page.said("setupValues"), /Transponder/);
        assert.match(
          page.said("setupNot"),
          /Not the transponder, which stays at 4512: ATC may have assigned it/,
        );
        pilot.set({ [CODE]: 2200 });
        // Never said that it isn't set, as it is being set.
        pilot.powerOn();
        for (let s = 0; s < 30; s++) {
          await pilot.stand(1);
          assert.doesNotMatch(page.said("setupNot"), /transponder/i);
          assert.match(page.said("setupValues"), VFR);
        }
        assert.match(page.said("statusBar"), SET);
        assert.equal(cockpit.read(CODE), 7000);

        // ATC's of the flight stays through the turnaround.
        pilot.set({ [CODE]: 4512 });
        await pilot.depart(EDBB);
        await pilot.arrive(EDBB);
        skyDemon.save(route(EDBB, EDCC, { loads }));
        pilot.stopEngine();
        pilot.powerOff();
        await pilot.stand(20);
        assert.match(page.said("stepsCard"), /Turn on the battery/);
        assert.doesNotMatch(page.said("setupValues"), /Transponder/);
        assert.match(page.said("setupNot"), FIRST);
        pilot.powerOn();
        await pilot.stand(30);
        assert.match(page.said("setupHead"), /Cockpit set \d\d:\d\dZ$/);
        assert.doesNotMatch(page.said("setupValues"), /Transponder/);
        assert.match(page.said("setupNot"), FIRST);
        assert.equal(cockpit.read(CODE), 4512);
      }),
  );

  test(
    aircraft +
      ", the page follows a transponder's code dialled in as it taxies at the route's start",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, efb }) => {
        const page = efb.open();
        pilot.powerOn();
        pilot.startEngine();
        skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
        await pilot.taxi(60);
        assert.match(page.said("stepsCard"), /Stop the aircraft/);
        assert.match(page.said("setupValues"), /Transponder \| 7000/);
        pilot.set({ "TRANSPONDER CODE:1": 4512 });
        await pilot.taxi(2);
        assert.doesNotMatch(page.said("setupValues"), /Transponder/);
        assert.match(page.said("setupNot"), /stays at 4512/);
      }),
  );

  test(
    aircraft +
      ", another route from the same start, loaded with the avionics off again, doesn't say that the transponder will be set anew",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, efb }) => {
        const page = efb.open();
        skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
        await pilot.prepare();
        assert.match(page.said("setupValues"), /Transponder \| 7000/);
        pilot.powerOff();
        skyDemon.save(route(EDAA, EDCC));
        for (let s = 0; s < 60; s++) {
          await pilot.stand(1);
          const will = /^Will be set/.test(page.said("setupHead"));
          assert.ok(!will || !/Transponder/.test(page.said("setupValues")));
        }
      }),
  );

  test(
    aircraft +
      ", Set up the cockpit now tapped cold and dark after a set-up doesn't say that the transponder will be set anew",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, cockpit, efb }) => {
        const page = efb.open();
        skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
        await pilot.prepare();
        // The pilot's own since, though no ATC's.
        pilot.set({ "TRANSPONDER CODE:1": 2000 });
        pilot.powerOff();
        await pilot.stand(10);
        pilot.tapSetUp();
        await pilot.stand(10);
        for (let s = 0; s < 40; s++) {
          await pilot.stand(1);
          assert.ok(!/Transponder/.test(page.said("setupValues")), s + " s");
          assert.match(page.said("setupNot"), /transponder.*only once/);
          if (s === 5) {
            assert.equal(page.said("setupHead"), "Will be set again");
            pilot.powerOn();
          }
        }
        assert.match(page.said("setupHead"), /Cockpit set \d\d:\d\dZ$/);
        assert.equal(cockpit.read("TRANSPONDER CODE:1"), 2000);
      }),
  );

  test(
    aircraft +
      ", the transponder stays without a route, with one of the airport's alone set up first set by the route's",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, cockpit, efb }) => {
        const CODE = "TRANSPONDER CODE:1";
        const page = efb.open();
        await pilot.prepare();
        assert.match(page.said("setupHead"), /Cockpit set \d\d:\d\dZ/);
        assert.doesNotMatch(page.said("setupValues"), /Transponder/);
        assert.match(page.said("setupNot"), /NAV, ADF and transponder/);
        assert.equal(cockpit.read(CODE), 2200);
        skyDemon.save(route(EDAA, EDBB));
        await pilot.stand(40);
        assert.match(page.said("setupValues"), /Transponder \| 7000 \| VFR/);
        assert.doesNotMatch(page.said("setupNot"), /transponder/);
        assert.equal(cockpit.read(CODE), 7000);
      }),
  );
}

for (const [aircraft, avionics] of AIRCRAFT) {
  test(
    aircraft +
      ", a frequency tapped in the pilot log goes on COM1's standby, right after the set-up too, and leaves its point open",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, cockpit, efb }) => {
        const COM1 = "COM ACTIVE FREQUENCY:1";
        const STBY = "COM STANDBY FREQUENCY:1";
        const page = efb.open();
        skyDemon.save(route(EDAA, EDBB, { loads }), { ago: 3600 });
        await pilot.stand(30);
        pilot.powerOn();
        while (!page.said("setupValues").includes("COM1 standby | 118.300")) {
          await pilot.stand(1);
        }
        const set = page.said("setupValues");
        assert.equal(cockpit.read(STBY), 118.3);
        assert.doesNotMatch(page.said("log"), /TWR 118\.300/);
        page.tapIn("log", "data-point", "0");
        assert.match(page.said("log"), /TWR 118\.300 \| ATIS 123\.130/);
        page.tapIn("log", "data-tune", "com 123.130");
        await pilot.stand(3);
        assert.match(page.said("log"), /\| COM1 standby 123\.130 \|/);
        assert.equal(cockpit.read(STBY), 123.13);
        assert.equal(cockpit.read(COM1), 121.9);
        // Flip-flopped at once: whoever set up reads its radios again
        // after 10 s and a minute, and leaves the pilot's, and the list
        // goes on telling what the set-up set.
        pilot.set({ [COM1]: 123.13, [STBY]: 121.9 });
        await pilot.stand(90);
        assert.equal(cockpit.read(STBY), 121.9);
        assert.equal(cockpit.read(COM1), 123.13);
        assert.equal(page.said("setupValues"), set);
        assert.match(page.said("statusBar"), SET);
        assert.match(page.said("log"), /TWR 118\.300/);
        assert.doesNotMatch(page.said("log"), /COM1/);

        // In flight, the log made anew each second.
        await pilot.depart(EDBB);
        page.tapIn("log", "data-point", "0");
        assert.doesNotMatch(page.said("log"), /TWR 118\.300/);
        page.tapIn("log", "data-point", "2");
        page.tapIn("log", "data-tune", "com 122.500");
        await pilot.world.run(3);
        assert.match(page.said("log"), /\| COM1 standby 122\.500 \|/);
        assert.equal(cockpit.read(STBY), 122.5);
        assert.equal(cockpit.read(COM1), 123.13);
        await pilot.arrive(EDBB);
        assert.equal(cockpit.read(STBY), 122.5);
      }),
  );

  test(
    aircraft +
      ", frequencies tapped one after the other right after the set-up stay, the first flip-flopped to the active",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, cockpit, efb }) => {
        const COM1 = "COM ACTIVE FREQUENCY:1";
        const STBY = "COM STANDBY FREQUENCY:1";
        const page = efb.open();
        skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
        await pilot.stand(30);
        pilot.powerOn();
        while (!page.said("setupValues").includes("COM1 standby | 118.300")) {
          await pilot.stand(1);
        }
        assert.equal(cockpit.read(COM1), 121.9);
        page.tapIn("log", "data-point", "0");
        page.tapIn("log", "data-tune", "com 123.130");
        await pilot.stand(2);
        pilot.set({ [COM1]: cockpit.read(STBY), [STBY]: cockpit.read(COM1) });
        page.tapIn("log", "data-tune", "com 118.300");
        for (let s = 0; s < 90; s++) {
          await pilot.stand(1);
          assert.equal(cockpit.read(COM1), 123.13);
          assert.equal(cockpit.read(STBY), 118.3);
        }
      }),
  );

  test(
    aircraft +
      ", a frequency tapped before the set-up isn't the pilot's to its reads again",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, cockpit, efb }) => {
        const STBY = "COM STANDBY FREQUENCY:1";
        const page = efb.open();
        skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
        await pilot.stand(30);
        page.tapIn("log", "data-point", "0");
        page.tapIn("log", "data-tune", "com 123.130");
        await pilot.stand(3);
        assert.equal(cockpit.read(STBY), 123.13);
        pilot.powerOn();
        while (!page.said("setupValues").includes("COM1 standby | 118.300")) {
          await pilot.stand(1);
        }
        pilot.set({ [STBY]: 123.13 });
        await pilot.stand(30);
        assert.equal(cockpit.read(STBY), 118.3);
      }),
  );

  for (const saved of [route(EDAA, EDBB, { loads }), null]) {
    test(
      aircraft +
        ", the FIS shows in flight alone, " +
        (saved ? "" : "also without a route, ") +
        "and goes on COM1's standby with a tap",
      () =>
        session(
          { avionics },
          async ({ pilot, skyDemon, skyDemonConnect, cockpit, efb }) => {
            const STBY = "COM STANDBY FREQUENCY:1";
            const page = efb.open();
            skyDemonConnect.fis({
              mhz: 126.95,
              name: "MUENCHEN INFORMATION",
              edgeNm: 40,
              limitFt: 3000,
            });
            if (saved) {
              skyDemon.save(saved, { ago: 3600 });
            }
            await pilot.prepare();
            pilot.startEngine();
            await pilot.taxi(30);
            assert.ok(!page.shown("fisCard"));
            for (let flight = 0; flight < 2; flight++) {
              await pilot.takeOff(flight ? 270 : 90);
              await pilot.flyTo(flight ? EDAA : EDBB);
              assert.match(
                page.said("fisCard"),
                /openAIP.* \| 126\.950 Muenchen Information$/,
              );
              page.tapIn("fisCard", "data-tune", "com 126.950");
              await pilot.world.run(3);
              assert.match(page.said("fisCard"), /\| COM1 standby 126\.950$/);
              assert.equal(cockpit.read(STBY), 126.95);
              assert.equal(page.said("log").includes("COM1"), false);
              await pilot.land();
              // Down: nothing of it, up to the next takeoff.
              await pilot.world.run(1);
              assert.ok(!page.shown("fisCard"));
              await pilot.park();
              await pilot.shutDown();
              assert.ok(!page.shown("fisCard"));
              pilot.startEngine();
              await pilot.taxi(30);
            }
            // The set-up of the turnaround at EDAA put its own there again.
            assert.equal(cockpit.read(STBY), 118.3);
          },
        ),
    );
  }

  test(aircraft + ", the page stays as it is at a touch and go", () =>
    session({ avionics }, async ({ pilot, skyDemon, efb }) => {
      const page = efb.open();
      skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
      await pilot.prepare();
      await pilot.depart(EDBB);
      await pilot.flyTo(EDBB);
      const cards = () =>
        ["nextCard", "landedCard"].filter((c) => page.shown(c)).join();
      await pilot.approach();
      pilot.set({ "GROUND VELOCITY": 55 });
      for (let s = 0; s < 8; s++) {
        assert.equal(cards(), "nextCard");
        await pilot.world.run(1);
      }
      assert.notEqual(efb.times().landing, null);
      pilot.set({ "SIM ON GROUND": 0 });
      await pilot.climbOut();
      assert.equal(cards(), "nextCard");
      await pilot.flyTo(EDBB);
      await pilot.land();
      await pilot.taxi(5);
      assert.equal(cards(), "landedCard");
    }),
  );

  test(
    aircraft +
      ", the flight is summed up by its own route, with the next one saved in flight, also as the clock is set at the stand",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, msfs, efb }) => {
        const performance = {
          trueAirspeed: true,
          entries: [{ levelFt: 0, kt: 110, burn: 26 }],
        };
        const page = efb.open();
        skyDemon.save(route(EDAA, EDBB, { performance }), { ago: 3600 });
        await pilot.prepare();
        await pilot.depart(EDBB);
        await pilot.flyTo(along(EDAA, 90, 6));
        skyDemon.save(route(EDBB, EDCC, { performance }));
        await pilot.arrive(EDBB);
        await pilot.shutDown();
        const landed =
          /^Landed at EDBB \| .* \| planned 0:07 \| Fuel used \| [\d.]+ L \| planned 3\.2 L$/;
        assert.match(page.said("landedCard"), landed);
        const times = (text) => text.replace(/^(.*?\| )\d\d(:\d\dZ)/, "$1$2");
        const was = page.said("landedCard");
        msfs.setClock(5 * 3600);
        await pilot.stand(3);
        assert.notEqual(page.said("landedCard"), was);
        assert.equal(times(page.said("landedCard")), times(was));
      }),
  );

  test(
    aircraft +
      ", a landing and another takeoff before or after the route: its plan isn't shown beside the time and fuel of both",
    async () => {
      const performance = {
        trueAirspeed: true,
        entries: [{ levelFt: 0, kt: 110, burn: 26 }],
      };
      const circuit = (pilot, at) => pilot.flyTo(along(at, 45, 3));
      const again = async (pilot) => {
        await pilot.taxi(60, 90);
        await pilot.takeOff(90);
      };
      for (const [what, fly] of [
        [
          "a circuit after it",
          async (pilot, skyDemon) => {
            await pilot.depart(EDBB);
            await pilot.arrive(EDBB);
            skyDemon.save(route(EDBB, EDCC, { performance }));
            await pilot.stand(30);
            await again(pilot);
            await circuit(pilot, EDBB);
          },
        ],
        [
          "a circuit before it",
          async (pilot) => {
            await pilot.depart(EDBB);
            await circuit(pilot, EDAA);
            await pilot.flyTo(EDAA);
            await pilot.land();
            await pilot.taxi(60, 270);
            await pilot.stand(20);
            await again(pilot);
          },
        ],
        [
          "a touch and go before it",
          async (pilot) => {
            await pilot.depart(EDBB);
            await circuit(pilot, EDAA);
            await pilot.flyTo(EDAA);
            await pilot.touchAndGo();
          },
        ],
        [
          "touch and goes after it",
          async (pilot) => {
            await pilot.depart(EDBB);
            for (let n = 0; n < 2; n++) {
              await pilot.flyTo(EDBB);
              await pilot.touchAndGo();
              await circuit(pilot, EDBB);
            }
          },
        ],
      ]) {
        await session({ avionics }, async ({ pilot, skyDemon, efb }) => {
          const page = efb.open();
          skyDemon.save(route(EDAA, EDBB, { performance }), { ago: 3600 });
          await pilot.prepare();
          await fly(pilot, skyDemon);
          await pilot.arrive(EDBB);
          await pilot.shutDown();
          const said = page.said("landedCard");
          assert.match(said, /Flight time .* Fuel used /, what);
          assert.doesNotMatch(said, /planned/, what);
        });
      }
    },
  );

  test(
    aircraft +
      ", the plan is shown again for the first flight of its own after a short stop",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, efb }) => {
        const performance = {
          trueAirspeed: true,
          entries: [{ levelFt: 0, kt: 110, burn: 26 }],
        };
        const page = efb.open();
        const planned = () => /planned/.test(page.said("landedCard"));
        skyDemon.save(route(EDAA, EDBB, { performance }), { ago: 3600 });
        await pilot.prepare();
        await pilot.depart(EDBB);
        await pilot.arrive(EDBB);
        assert.ok(planned());
        skyDemon.save(route(EDBB, EDCC, { performance }));
        await pilot.stand(20);
        await pilot.depart(EDCC);
        await pilot.arrive(EDCC);
        await pilot.shutDown();
        assert.match(page.said("landedCard"), /Fuel used/);
        assert.ok(!planned());
        skyDemon.save(route(EDCC, EDAA, { performance }));
        await pilot.stand(60);
        await pilot.depart(EDAA);
        await pilot.arrive(EDAA);
        await pilot.shutDown();
        assert.match(
          page.said("landedCard"),
          /Flight time .* planned .* Fuel used .* planned /,
        );
      }),
  );

  test(
    aircraft +
      ", moved to the ground or restarted there by MSFS in the air: no touchdown is told, of a landing before",
    async () => {
      for (const restart of [false, true]) {
        await session({ avionics }, async (world) => {
          const { pilot, msfs, efb } = world;
          const page = efb.open();
          await pilot.prepare();
          pilot.touchdownFps = 9;
          await pilot.depart(EDBB);
          await pilot.flyTo(EDBB);
          await pilot.touchAndGo();
          await pilot.flyTo(along(EDBB, 90, 8));
          if (restart) {
            if (avionics) {
              world.avionics.log.expectError(/isn't answering/);
            }
            world.skyDemonConnect.quit();
            await world.run(30);
            msfs.restartFlight();
          } else {
            msfs.move(EDCC);
          }
          pilot.set({ "SIM ON GROUND": 1, "PLANE ALT ABOVE GROUND": 0 });
          await pilot.stand(20);
          assert.doesNotMatch(page.said("landedCard"), /Touchdown/);
          pilot.stopEngine();
          await pilot.stand(20);
          assert.doesNotMatch(page.said("landedCard"), /Touchdown/);
        });
      }
    },
  );

  for (const planned of [true, false]) {
    test(
      aircraft +
        ", the flight is summed up from its landing to the next engine start" +
        (planned
          ? ", beside its own plan, whatever is loaded meanwhile"
          : ", also without a route"),
      () =>
        session({ avionics }, async (world) => {
          const { pilot, skyDemon, skyDemonConnect, efb } = world;
          const performance = {
            cruise: "Normal",
            trueAirspeed: true,
            taxiFuel: 4,
            entries: [{ levelFt: 0, kt: 110, burn: 26 }],
          };
          const page = efb.open();
          if (planned) {
            skyDemon.save(route(EDAA, EDBB, { loads, performance }), {
              ago: 3600,
            });
          }
          await pilot.prepare();
          await pilot.depart(EDBB);
          // Without a route long enough around to measure the cruise.
          await pilot.flyTo(along(EDAA, planned ? 90 : 270, planned ? 7 : 15));
          assert.ok(!page.shown("landedCard"));
          pilot.touchdownFps = 2.7;
          await pilot.arrive(EDBB);

          const LANDED =
            (planned ? "Landed at EDBB" : "Landed") +
            " | \\d\\d:\\d\\dZ( · [^|]*)? | Flight time | \\d:\\d\\d" +
            (planned ? " | planned 0:07" : "");
          const REST =
            " | Touchdown | 160 ft/min" +
            (planned
              ? ""
              : " | Cruise measured | At 3,500 ft, over \\d+ min" +
                " | 120 kt TAS, [\\d.]+ L/h \\([\\d.]+ gal/h\\)" +
                " | For the weight, .*");
          const says = (text) =>
            assert.match(
              page.said("landedCard"),
              new RegExp("^" + text.replace(/\| /g, "\\| ") + "$"),
            );
          // No fuel used while the engine runs, also with the next route
          // loaded meanwhile.
          says(LANDED + REST);
          skyDemon.save(route(EDBB, EDCC, { loads, performance }));
          await pilot.stand(30);
          says(LANDED + REST);

          // The cruise is handed over once.
          assert.deepEqual(
            skyDemonConnect.measured().map((m) => m.levels.map((l) => l.altFt)),
            planned ? [] : [[3500]],
          );

          pilot.stopEngine();
          await pilot.stand(5);
          const fuel = planned
            ? " | Fuel used | [\\d.]+ L | planned 7\\.2 L"
            : " | Fuel used | [\\d.]+ L | [\\d.]+ gal";
          says(LANDED + fuel + REST);
          // Cold and dark, and set up for the next flight, its fuel
          // loaded: of the flight flown still.
          const was = page.said("landedCard");
          pilot.powerOff();
          await pilot.stand(60);
          await pilot.prepare();
          assert.match(page.said("statusBar"), SET);
          assert.equal(page.said("landedCard"), was);
          pilot.startEngine();
          await pilot.stand(1);
          assert.ok(!page.shown("landedCard"));
          await pilot.depart(EDCC);
          assert.ok(!page.shown("landedCard"));
          await pilot.arrive(EDCC);
          await pilot.shutDown();
          assert.match(
            page.said("landedCard"),
            /^Landed at EDCC .* \| planned 0:1\d \| Fuel used \| [\d.]+ L \| planned [\d.]+ L/,
          );
        }),
    );
  }
}
