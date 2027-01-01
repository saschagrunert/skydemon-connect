// What the EFB app's page says of the cockpit set-up from the flight's
// start to the stand at its end: whatever the G1000 set up, or the app
// itself, is told of the route and of the flight it was for, and of no
// other.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { session } = require("./world.js");
const { EDAA, EDBB, EDCC, airport, route } = require("./places.js");
const { along, distanceNm } = require("./sim.js");

// What the aircraft is to be loaded with, on the routes below.
const loads = [
  { name: "Pilot", fuel: false, amount: 80 },
  { name: "Fuel", fuel: true, amount: 100 },
];

const LITRES_PER_GALLON = 3.785411784;

const SET = /^Route loaded, cockpit set/;
const WITH_SETUP = /^Loaded with the cockpit set-up/;
// Of a route from elsewhere, by the app's set-up or the G1000's.
const AT_START =
  /^(The G1000 loads them at the route's start|Loads at ED[A-Z]{2} · \d+ NM away)$/;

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
    assert.doesNotMatch(page.said("statusBar"), /Step \d of [56]/);
    assert.doesNotMatch(page.said("loadedLine"), /at the route's start/);
  }
}

/**
 * The page tells of no set-up for the flight to come, but the steps, the
 * status line the same one; what became of the route its card says.
 */
function waitsForPower(page, next, loaded = false) {
  assert.match(page.said("statusBar"), /^Turn on the battery$/);
  assert.match(page.said("stepsCard"), /Battery \| Avionics/);
  assert.equal(page.said("setupHead"), next);
  assert.equal(page.said("setupBad"), "");
  assert.equal(WITH_SETUP.test(page.said("loadedLine")), loaded);
  // The fuel and payload may be yet to be loaded, but nothing went wrong.
  assert.match(page.said("needLine"), /^(Not loaded by the cockpit set-up)?$/);
  assert.ok(!page.amber("needLine") && !page.amber("statusBar"));
}

/**
 * The page tells that the set-up waits for the next flight, with the
 * avionics off, not to turn anything on now, nor of the set-up before.
 */
function waitsForNext(page) {
  assert.match(
    page.tells("setupHead"),
    /^(The G1000: )?Cockpit set-up waits for the next flight$/,
  );
  assert.equal(
    page.said("setupNot"),
    "Save its route in SkyDemon, or turn the avionics on",
  );
  assert.equal(page.said("stepsCard"), "");
  assert.equal(page.said("setupBad"), "");
  assert.doesNotMatch(page.said("statusBar"), SET);
  assert.doesNotMatch(page.said("loadedLine"), WITH_SETUP);
  for (const line of ["statusBar", "loadedLine", "needLine"]) {
    assert.ok(!page.amber(line), line);
  }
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

        // Nothing of it in the air, where all is well.
        const told = (says) => {
          assert.equal(page.said("statusBar"), says);
          assert.doesNotMatch(page.said("loadedLine"), WITH_SETUP);
          // Of the arrival's presets alone, where near it.
          assert.match(
            page.tells("setupHead"),
            /^(The G1000: Cockpit set \d\d:\d\dZ, for the route before|Arrival .*)$/,
          );
        };
        told("");
        if (!to) {
          return;
        }
        // A turnaround with the engine running sets nothing up.
        await pilot.arrive(EDBB);
        await pilot.stand(120);
        told(loaded);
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
          waitsForNext(page);
          if (to === EDBB) {
            assert.equal(
              page.tells("routeLine"),
              "EDAA-EDBB flown. For the next flight, save its route in SkyDemon",
            );
          }
          // The airport's own set-up, once they are on again.
          pilot.powerOn();
          await pilot.stand(30);
          assert.match(
            page.tells("setupHead"),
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
        efb.log.expectError(/^Before takeoff: fuel /);
        pilot.powerOn();
        pilot.startEngine();
        skyDemon.save(route(EDAA, EDBB, { loads }), { ago: 3600 });
        for (let s = 0; page.said("statusBar") !== why; s++) {
          assert.ok(s < 30, page.said("statusBar"));
          await pilot.stand(1);
        }
        assert.equal(page.tells("needLine"), why);
        assert.ok(page.banded("statusBar") && page.shown("needButtons"));
        // Then what that comes to, checked as the engine runs.
        await pilot.stand(15);
        assert.match(page.said("statusBar"), /^(Fuel|The aircraft) /);
        assert.ok(page.shown("needButtons"));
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
        assert.match(page.tells("routeLine"), /EDBB-EDCC|^Handed to /);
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
        waitsForNext(page);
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
        assert.match(page.tells("setupHead"), /[Cc]ockpit set again/);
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
      ", cold and dark at the route's start the page has no Set up the cockpit now, which could only wait for the power too, but once it is set",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, efb }) => {
        const page = efb.open();
        skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
        await pilot.stand(30);
        assert.match(page.said("statusBar"), /^Turn on the battery$/);
        assert.equal(page.shown("setUpButtons"), false);
        pilot.powerOn();
        await pilot.stand(30);
        assert.match(page.said("statusBar"), SET);
        assert.equal(page.shown("againButtons"), true);
        // Also as they are switched off again, for one more.
        pilot.powerOff();
        await pilot.stand(30);
        assert.equal(page.shown("againButtons"), true);
        assert.equal(page.shown("setUpButtons"), false);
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
        assert.match(page.tells("routeLine"), /^No route for this flight: /);
        const there = () => {
          assert.equal(page.said("routeHead"), "Route Bb - Cc");
          assert.match(
            page.tells("routeLine"),
            avionics ? /^The G1000: EDBB-EDCC loaded$/ : /^Handed to the /,
          );
          assert.match(page.said("loadedLine"), AT_START);
          assert.equal(page.said("needLine"), "");
        };
        if (avionics) {
          pilot.tapLoad();
        } else {
          pilot.tapSend();
        }
        await pilot.stand(10);
        assert.match(page.said("statusBar"), /^Turn on the battery$/);
        there();
        pilot.powerOn();
        await pilot.stand(60);
        assert.match(page.tells("setupHead"), /[Cc]ockpit set \d\d:\d\dZ$/);
        // Each set-up tells its own reason, not the tap's for the route.
        page.tap("setupFold");
        assert.match(
          page.said("setupLines"),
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
        assert.match(page.tells("setupHead"), /[Cc]ockpit set \d\d:\d\dZ$/);
        assert.match(page.said("setupValues"), /COM1 \| 121\.900/);
        assert.match(page.said("loadedLine"), AT_START);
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
          assert.match(page.said("loadedLine"), AT_START);
          assert.equal(page.said("needLine"), "");
        };
        later();
        // The airport set up, the route's own waits.
        pilot.powerOn();
        await pilot.stand(60);
        assert.match(page.tells("setupHead"), /[Cc]ockpit set \d\d:\d\dZ$/);
        later();
      }),
  );
}

// Its fuel changed since, and its fuel and payload once in the aircraft.
const changed = [loads[0], Object.assign({}, loads[1], { amount: 70 })];
const LATER = /^Loads at ED[A-Z]{2} · \d+ NM away$/;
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

for (const name of ["G1000", "G3000", "G3X Touch"]) {
  test(
    "with a " +
      name +
      ", other fuel saved while the cockpit is set up: the page never says it is loaded while the aircraft holds the one before, and offers Load",
    async () => {
      const why = "SkyDemon's fuel and payload changed since the set-up";
      // The same route saved again, or another from there, so many seconds
      // after the avionics' power came on.
      for (const to of [EDBB, EDCC]) {
        let late = 0;
        for (const after of [4, 6, 8, 10, 12]) {
          await session({ avionics: name }, async (world) => {
            const { pilot, skyDemon, skyDemonConnect, efb } = world;
            const page = efb.open();
            const said = to.code + " " + after;
            // Stands, the fuel planned l litres as the page has it.
            const stand = async (seconds, l) => {
              for (let s = 0; s < seconds; s++) {
                await pilot.stand(1);
                const loaded = page.said("loadedLine");
                if (WITH_SETUP.test(loaded)) {
                  assert.equal(litres(pilot), l, said);
                } else if (SET.test(page.said("statusBar"))) {
                  assert.equal(loaded, why, said);
                }
              }
            };
            const save = async (end, planned) => {
              skyDemon.save(route(EDAA, end, { loads: planned }));
              await skyDemonConnect.asked("EFB");
              await pilot.stand(1);
            };
            skyDemon.save(route(EDAA, EDBB, { loads }), { ago: 3600 });
            await pilot.stand(30);
            pilot.powerOn();
            await stand(after, 100);
            await save(to, changed);
            await stand(45, 70);
            if (litres(pilot) === 70) {
              // Before the set-up began.
              assert.match(page.said("loadedLine"), WITH_SETUP, said);
              return;
            }
            late++;
            assert.equal(page.tells("needLine"), why, said);
            assert.ok(page.shown("needButtons"), said);
            // Also once SkyDemonConnect was started again, but not of the
            // fuel the set-up loaded, saved once more.
            skyDemonConnect.restart();
            await stand(20, 70);
            assert.equal(page.tells("needLine"), why, said);
            await save(to, loads);
            await stand(20, 100);
            assert.match(page.said("loadedLine"), WITH_SETUP, said);
            assert.equal(page.said("needLine"), "", said);
            // Set up anew, it loads what is planned by then.
            await save(to, changed);
            await stand(20, 70);
            assert.equal(page.tells("needLine"), why, said);
            pilot.tapSetUp();
            await stand(30, 70);
            assert.equal(litres(pilot), 70, said);
            assert.match(page.said("loadedLine"), WITH_SETUP, said);
            assert.equal(page.said("needLine"), "", said);
          });
        }
        assert.ok(late > 0, "saved while it was set up");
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
    assert.equal(page.tells("loadedLine"), why);
    assert.equal(page.tells("needLine"), why);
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
    assert.equal(page.tells("loadedLine"), why);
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

test("without a route plugin, Send again that fails stays told, in amber, until one is taken", () =>
  session({ avionics: null }, async ({ pilot, skyDemon, efb }) => {
    const page = efb.open();
    skyDemon.save(route(EDAA, EDBB, { loads }), { ago: 3600 });
    await pilot.prepare();
    assert.match(page.said("statusBar"), SET);
    efb.log.expectError("refused");
    efb.log.expectError("EDAA-EDBB not sent (MSFS error)");
    efb.refuse(true);
    pilot.tapSend();
    // Also after the next polls.
    for (let s = 0; s < 4; s++) {
      await pilot.stand(5);
      assert.equal(page.said("statusBar"), "Not sent (MSFS error)");
      assert.ok(page.banded("statusBar") && page.shown("sendButtons"));
      assert.equal(page.said("routeLine"), "");
    }
    efb.refuse(false);
    pilot.tapSend();
    await pilot.stand(10);
    assert.match(page.said("statusBar"), SET);
    assert.ok(!page.amber("statusBar") && !page.amber("routeLine"));
  }));

for (const [aircraft, avionics] of AIRCRAFT) {
  test(
    aircraft +
      ", from the shutdown at the destination on, Set up the cockpit now is never what the page needs, as it goes by itself",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, efb }) => {
        const page = efb.open();
        skyDemon.save(route(EDAA, EDBB, { loads }), { ago: 3600 });
        await pilot.prepare();
        await pilot.depart(EDBB);
        await pilot.arrive(EDBB);
        await pilot.stand(20);
        assert.ok(!page.needed("setUp"));
        pilot.stopEngine();
        for (let i = 0; i < 100; i++) {
          await pilot.world.run(0.1);
          assert.ok(!page.needed("setUp"), (i + 1) / 10 + " s after");
        }
      }),
  );

  test(
    aircraft +
      ", from the shutdown on, elsewhere than at the start of the next route, loaded in flight, the page never says to go there",
    async () => {
      // Turned back, or flown on to its end by its start.
      for (const end of [EDAA, EDCC]) {
        await session({ avionics }, async ({ pilot, skyDemon, efb }) => {
          const page = efb.open();
          skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
          await pilot.prepare();
          await pilot.depart(EDBB);
          await pilot.flyTo(along(EDAA, 90, 5));
          skyDemon.save(route(EDBB, EDCC));
          await pilot.world.run(10);
          if (avionics) {
            pilot.answer("LOAD");
          } else {
            pilot.tapSend();
          }
          await pilot.world.run(20);
          if (end === EDCC) {
            await pilot.flyTo(EDBB);
            await pilot.touchAndGo();
          }
          await pilot.arrive(end);
          pilot.stopEngine();
          for (let i = 0; i < 100; i++) {
            await pilot.world.run(0.1);
            const after = end.code + ", " + (i + 1) / 10 + " s after";
            assert.doesNotMatch(page.said("stepsCard"), /Go to/, after);
          }
        });
      }
    },
  );

  test(
    aircraft +
      ", in the air the page doesn't say that the fuel and payload are loaded, whatever it said before the takeoff",
    async () => {
      for (const known of [true, false]) {
        await session({ avionics }, async ({ pilot, skyDemon, efb }) => {
          const page = efb.open();
          skyDemon.save(
            route(
              EDAA,
              EDBB,
              known ? { loads } : { loads, fuelUnitAssumed: true },
            ),
            { ago: 3600 },
          );
          await pilot.prepare();
          assert.equal(WITH_SETUP.test(page.said("loadedLine")), known);
          await pilot.depart(EDBB);
          await pilot.flyTo(along(EDAA, 90, 5));
          assert.equal(page.said("loadedLine"), "");
          await pilot.arrive(EDBB);
          assert.equal(page.said("loadedLine"), "");
        });
      }
    },
  );
}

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
        const was = page.said("statusBar");
        const [at] = /\d\d:\d\dZ$/.exec(was);
        pilot.powerOff();
        await pilot.stand(10);
        // Nothing to wait for before the tap.
        assert.match(page.said("statusBar"), SET);
        assert.equal(page.said("stepsCard"), "");
        pilot.tapSetUp();
        await pilot.stand(10);
        const waits = () => {
          assert.match(page.said("statusBar"), /^Turn on the battery$/);
          assert.match(page.said("stepsCard"), /Battery \| Avionics/);
          assert.equal(page.said("setupHead"), "Will be set again");
          assert.equal(page.said("needLine"), "");
        };
        waits();
        assert.match(page.said("loadedLine"), WITH_SETUP);
        page.tap("setupFold");
        assert.match(
          page.said("setupLines"),
          new RegExp("^(The G1000: )?Cockpit set " + at),
        );
        assert.match(page.said("setupLines"), /Fuel and payload, SkyDemon's/);
        // Changed meanwhile: loaded with it, not before.
        skyDemon.save(route(EDAA, EDBB, { loads: changed }));
        await pilot.stand(30);
        waits();
        assert.equal(page.tells("loadedLine"), WILL_LOAD);
        assert.equal(litres(pilot), 100);
        pilot.powerOn();
        for (let s = 0; s < 30; s++) {
          await pilot.stand(1);
          // The set-up before is never the one told as it sets anew.
          if (SET.test(page.said("statusBar"))) {
            assert.notEqual(page.said("statusBar"), was);
          } else {
            assert.match(
              page.said("statusBar"),
              /^(Turn on |Avionics are starting$|Setting the cockpit)/,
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
            await pilot.powerAgain();
            next = route(EDBB, EDCC, { loads: changed });
          }
          assert.match(page.tells("setupHead"), /[Cc]ockpit set \d\d:\d\dZ$/);
          pilot.powerOff();
          await pilot.stand(20);
          assert.equal(page.said("stepsCard"), "");
          skyDemon.save(next);
          await pilot.stand(10);
          for (let s = 0; s < 60; s++) {
            await pilot.stand(1);
            waitsForPower(page, "Will be set again", true);
          }
          // Without the avionics.
          assert.equal(litres(pilot), 70);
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
          assert.match(page.tells("setupHead"), /[Cc]ockpit set \d\d:\d\dZ$/);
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
        assert.equal(page.said("statusBar"), "Turn on the battery");
        assert.equal(page.said("setupHead"), "Will be set again for EDBB");
        pilot.powerOn();
        await pilot.stand(30);
        assert.equal(page.said("stepsCard"), "");
        assert.match(page.tells("setupHead"), /[Cc]ockpit set \d\d:\d\dZ$/);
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
                assert.match(page.tells("setupHead"), /[Cc]ockpit set.* \d\d:/);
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
              assert.match(page.said("statusBar"), /^Turn on the battery$/);
              assert.match(
                page.said("stepsCard"),
                /Fuel, payload \| The fuel and payload /,
              );
              // What was set stays told.
              assert.match(page.tells("setupHead"), /[Cc]ockpit set/);
              assert.equal(page.tells("loadedLine"), WILL_LOAD);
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
              const told = page.said("setupLines").split("Set before:");
              assert.equal(told.length, 2, page.said("setupLines"));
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
    assert.equal(page.tells("loadedLine"), why);
    assert.equal(page.tells("needLine"), why);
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
      assert.equal(page.tells("routeLine"), "The G1000: EDBB-EDCC loaded");
      assert.match(page.tells("setupHead"), /[Cc]ockpit set \d\d:\d\dZ$/);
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
        .tells("routeLine")
        .startsWith("Asking the G1000 to load");
      const setUp = page
        .tells("setupHead")
        .startsWith("Asking the G1000 to set");
      assert.ok(setUp || !load, "the load is taken first");
      asked += load && setUp ? 1 : 0;
    }
    assert.ok(asked > 0);
    assert.equal(page.tells("routeLine"), "The G1000: EDBB-EDCC loaded");
    assert.match(page.tells("setupHead"), /[Cc]ockpit set \d\d:\d\dZ$/);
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
        assert.match(page.said("statusBar"), /^Turn on the battery$/);
        assert.doesNotMatch(page.said("setupValues"), /Transponder/);
        assert.match(page.said("setupNot"), FIRST);
        pilot.powerOn();
        await pilot.stand(30);
        assert.match(page.tells("setupHead"), /[Cc]ockpit set \d\d:\d\dZ$/);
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
        assert.match(page.said("statusBar"), /^Stop to have the cockpit set$/);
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
        assert.match(page.tells("setupHead"), /[Cc]ockpit set \d\d:\d\dZ$/);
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
        assert.match(page.tells("setupHead"), /[Cc]ockpit set \d\d:\d\dZ/);
        assert.doesNotMatch(page.said("setupValues"), /Transponder/);
        assert.match(page.said("setupLines"), /NAV, ADF and transponder/);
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
      ", a frequency tapped in the pilot log goes on COM1's standby, an ATIS on COM2's, right after the set-up too, and leaves its point open",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, cockpit, efb }) => {
        const COM1 = "COM ACTIVE FREQUENCY:1";
        const STBY = "COM STANDBY FREQUENCY:1";
        const STBY2 = "COM STANDBY FREQUENCY:2";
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
        assert.match(
          page.said("log"),
          /GND 121\.900 \| (ACT 1 \| )?TWR 118\.300 \| STBY 1 \| ATIS 123\.130/,
        );
        page.tapIn("log", "data-tune", "atis 123.130");
        await pilot.stand(3);
        assert.match(page.said("log"), /ATIS 123\.130 \| (ACT|STBY) 2 \|/);
        assert.equal(cockpit.read(STBY2), 123.13);
        assert.equal(cockpit.read(STBY), 118.3);
        page.tapIn("log", "data-point", "2");
        page.tapIn("log", "data-tune", "com 122.500");
        await pilot.stand(3);
        assert.match(page.said("log"), /RADIO 122\.500 \| STBY 1 \|/);
        assert.equal(cockpit.read(STBY), 122.5);
        assert.equal(cockpit.read(COM1), 121.9);
        // Flip-flopped at once: whoever set up reads its radios again
        // after 10 s and a minute, and leaves the pilot's, and the list
        // goes on telling what the set-up set.
        pilot.set({ [COM1]: 122.5, [STBY]: 121.9 });
        await pilot.stand(90);
        assert.equal(cockpit.read(STBY), 121.9);
        assert.equal(cockpit.read(COM1), 122.5);
        assert.equal(cockpit.read(STBY2), 123.13);
        assert.equal(page.said("setupValues"), set);
        assert.match(page.said("statusBar"), SET);
        assert.match(page.said("log"), /RADIO 122\.500 \| ACT 1/);

        // In flight, the log made anew each second.
        await pilot.depart(EDBB);
        page.tapIn("log", "data-point", "0");
        assert.match(page.said("log"), /TWR 118\.300/);
        page.tapIn("log", "data-tune", "com 118.300");
        await pilot.world.run(3);
        assert.match(page.said("log"), /TWR 118\.300 \| STBY 1 \|/);
        assert.equal(cockpit.read(STBY), 118.3);
        assert.equal(cockpit.read(COM1), 122.5);
        await pilot.arrive(EDBB);
        assert.equal(cockpit.read(STBY), 118.3);
      }),
  );

  test(
    aircraft +
      ", the frequencies of the start show by themselves from the engine start to the takeoff, the destination's from the arrival on, unless closed",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, efb }) => {
        const page = efb.open();
        const shown = (where = "log") =>
          ["TWR 118.300", "RADIO 122.500"].map((f) =>
            page.said(where).includes(f),
          );
        skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
        await pilot.prepare();
        assert.deepEqual(shown(), [false, false]);
        pilot.startEngine();
        await pilot.stand(3);
        assert.deepEqual(shown(), [true, false]);
        // Closed, it stays so.
        page.tapIn("log", "data-point", "0");
        assert.deepEqual(shown(), [false, false]);
        await pilot.taxi(20);
        assert.deepEqual(shown(), [false, false]);
        await pilot.takeOff(90);
        await pilot.flyTo(along(EDAA, 90, 5));
        assert.deepEqual(shown(), [false, false]);
        await pilot.flyTo(along(EDAA, 90, 8));
        // Above the log then.
        assert.deepEqual(shown("calls"), [false, true]);
        assert.deepEqual(shown(), [false, false]);
        await pilot.flyTo(EDBB);
        await pilot.land();
        // Clear of the runway, and on to the stand: above all, once the
        // flight is summed up.
        await pilot.stand(20);
        assert.deepEqual(shown("taxiIn"), [false, true]);
        assert.deepEqual(shown(), [false, false]);
        await pilot.taxi(20);
        await pilot.park();
        assert.deepEqual(shown("taxiIn"), [false, true]);
        await pilot.shutDown(5);
        assert.deepEqual(shown("taxiIn"), [false, false]);
        assert.deepEqual(shown(), [false, false]);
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
        page.tapIn("log", "data-point", "2");
        page.tapIn("log", "data-tune", "com 122.500");
        await pilot.stand(2);
        pilot.set({ [COM1]: cockpit.read(STBY), [STBY]: cockpit.read(COM1) });
        page.tapIn("log", "data-point", "0");
        page.tapIn("log", "data-tune", "com 118.300");
        for (let s = 0; s < 90; s++) {
          await pilot.stand(1);
          assert.equal(cockpit.read(COM1), 122.5);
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
        page.tapIn("log", "data-point", "2");
        page.tapIn("log", "data-tune", "com 122.500");
        await pilot.stand(3);
        assert.equal(cockpit.read(STBY), 122.5);
        pilot.powerOn();
        while (!page.said("setupValues").includes("COM1 standby | 118.300")) {
          await pilot.stand(1);
        }
        pilot.set({ [STBY]: 122.5 });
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
            assert.doesNotMatch(page.said("log"), /FIS/);
            for (let flight = 0; flight < 2; flight++) {
              await pilot.takeOff(flight ? 270 : 90);
              await pilot.flyTo(flight ? EDAA : EDBB);
              // Once, behind the destination's as it arrives, back without a
              // route in the log's place, which has openAIP's credit of it.
              const where = saved && !flight ? "calls" : "log";
              const both = () => page.said("calls") + page.said("log");
              assert.equal(both().split("FIS 126.950").length, 2, both());
              assert.match(page.said(where), /FIS 126\.950/);
              assert.match(
                page.said("log"),
                /FIS Muenchen Information: .*openAIP/,
              );
              page.tapIn(where, "data-tune", "com 126.950");
              await pilot.world.run(3);
              assert.match(
                page.said(where),
                /FIS 126\.950 \| STBY 1 \| Muenchen Information( \| FIS |$)/,
              );
              assert.equal(cockpit.read(STBY), 126.95);
              assert.equal(both().split("| STBY 1").length, 2);
              await pilot.land();
              // Down: nothing of it, up to the next takeoff.
              await pilot.world.run(1);
              assert.doesNotMatch(both(), /FIS/);
              await pilot.park();
              await pilot.shutDown();
              assert.doesNotMatch(page.said("log"), /FIS/);
              await pilot.powerAgain();
              assert.doesNotMatch(page.said("log"), /FIS/);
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
          /^Landed at EDBB \| .* \| Flight time \| 0:0\d \| 0:07 \| .* \| Block time \| 0:09 \| . \| Fuel used \| L \| [\d.]+ \| 3\.2 \| .* \| Engine start \| /;
        assert.match(page.said("landed"), landed);
        const times = (text) => text.replace(/\b\d\d(:\d\dZ)/g, "$1");
        const was = page.said("landed");
        msfs.setClock(5 * 3600);
        await pilot.stand(3);
        assert.notEqual(page.said("landed"), was);
        assert.equal(times(page.said("landed")), times(was));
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
          const said = page.said("landed");
          assert.match(said, /Flight time .* Fuel used /, what);
          assert.doesNotMatch(said, /Planned/, what);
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
        const planned = () => /Planned/.test(page.said("landed"));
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
        assert.match(page.said("landed"), /Fuel used/);
        assert.ok(!planned());
        skyDemon.save(route(EDCC, EDAA, { performance }));
        await pilot.stand(60);
        await pilot.depart(EDAA);
        await pilot.arrive(EDAA);
        await pilot.shutDown();
        assert.match(
          page.said("landed"),
          /Planned .* Flight time \| 0:\d\d \| 0:\d\d \| .*Fuel used \| L \| [\d.]+ \| [\d.]+ \| /,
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
          // The one before in its own row alone.
          const none = () =>
            assert.match(
              page.said("landed"),
              /\d\dZ \| 540 \| .* \| \d\d:\d\dZ \| \u2013 \| \u2013 \| \u2013 \| \u2013 \| Flight time/,
            );
          none();
          pilot.stopEngine();
          await pilot.stand(20);
          none();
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
            "Landed at EDBB | 5 of 5 stars | \\d\\d:\\d\\dZ" +
            (planned ? "" : " | · | Bb airfield") +
            " | Soft | 0 kt crosswind | · | 0 kt headwind" +
            " | 162 | ft/min | soft | firm | hard" +
            (planned
              ? " | Flown | Planned | Difference" +
                " | Flight time | 0:0\\d | 0:07 | \\S+( min)?" +
                " | Block time | \\d:\\d\\d | \u2013" +
                " | Fuel used | L | [\\d.]+ | 7\\.2 | \\S+ | 4\\.0 of the plan is taxi fuel" +
                " | Distance | NM | 1\\d | 14 | \\S+"
              : " | Flight time | \\d:\\d\\d" +
                " | Block time | \\d:\\d\\d" +
                " | Fuel used | [\\d.]+ L" +
                " | Distance | \\d+ NM");
          const TIMES = [
            "Engine start",
            "Off blocks",
            "Takeoff",
            "Landing",
            "On blocks",
          ].map((name) => " | " + name + " | \\d\\d:\\d\\dZ");
          const REST =
            (planned
              ? ""
              : " | At 3,500 ft, over \\d+ min" +
                " | 120 kt TAS, [\\d.]+ L/h") +
            TIMES.join("") +
            "( | Engine stop | \\d\\d:\\d\\dZ)?";
          const says = (text) =>
            assert.match(
              page.said("landed"),
              new RegExp("^" + text.replace(/\| /g, "\\| ") + "$"),
            );
          // Also with the next route loaded meanwhile.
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
          says(LANDED + REST);
          // Cold and dark, and set up for the next flight, its fuel
          // loaded: of the flight flown still.
          const was = page.said("landed");
          assert.match(was, /\| On blocks \| .* \| Engine stop \| /);
          // Its block times aren't told twice.
          assert.equal(page.said("times"), "");
          pilot.powerOff();
          await pilot.stand(60);
          await pilot.prepare();
          assert.match(page.said("statusBar"), SET);
          assert.equal(page.said("landed"), was);
          pilot.startEngine();
          await pilot.stand(1);
          assert.ok(!page.shown("landedCard"));
          await pilot.depart(EDCC);
          assert.ok(!page.shown("landedCard"));
          await pilot.arrive(EDCC);
          await pilot.shutDown();
          assert.match(
            page.said("landed"),
            /^Landed at EDCC .* \| Flight time \| 0:\d\d \| 0:1\d \| .* \| Block time \| 0:1\d \| . \| Fuel used \| L \| [\d.]+ \| [\d.]+ \| /,
          );
        }),
    );
  }
}

for (const [aircraft, avionics] of AIRCRAFT) {
  test(
    aircraft +
      ", little fuel left at the destination is told in the air, not in the climb nor on the ground, by the planned cruise burn alone",
    async () => {
      // 34 L in half an hour of the cruise planned, 10 L of the tanks'
      // unusable: amber below 44 L left, red below 10 L. By a reserve of 45
      // minutes in SkyDemon, amber below 61 L.
      const performance = {
        trueAirspeed: true,
        entries: [{ levelFt: 0, kt: 110, burn: 68 }],
      };
      const profile = { fuelUnusable: 10 };
      const more = { fuelUnusable: 10, reserveMin: 45 };
      const AMBER = "Less than 30 min of usable fuel left at EDBB";
      const AMBER_45 = "Less than 45 min of usable fuel left at EDBB";
      const RED = "No usable fuel left at EDBB";
      for (const [planned, litres, told] of [
        [{ performance, profile }, 60, ""],
        [{ performance, profile }, 40, AMBER],
        [{ performance, profile: more }, 60, AMBER_45],
        [{ performance, profile }, 12, RED],
        [{ profile }, 12, ""],
      ]) {
        await session({ avionics }, async ({ pilot, skyDemon, efb }) => {
          const page = efb.open();
          if (told) {
            efb.log.expectError(told);
          }
          skyDemon.save(route(EDAA, EDBB, planned), { ago: 3600 });
          pilot.set({
            "FUEL TANK LEFT MAIN QUANTITY": litres / LITRES_PER_GALLON / 2,
            "FUEL TANK RIGHT MAIN QUANTITY": litres / LITRES_PER_GALLON / 2,
          });
          await pilot.prepare();
          // What the status line says, "" for nothing of the fuel.
          const says = () => {
            const said = page.said("statusBar");
            const words = [AMBER, AMBER_45, RED].filter((w) =>
              said.includes(w),
            );
            return words.join();
          };
          const quiet = async (seconds) => {
            for (let s = 0; s < seconds; s++) {
              await pilot.world.run(1);
              assert.equal(says(), "", String(s));
            }
          };
          // At idle and as it climbs, 700 ft a minute for two minutes.
          pilot.startEngine();
          await quiet(20);
          await pilot.depart(EDBB);
          await quiet(60);
          // Level at 1,500 ft, then down.
          await pilot.flyTo(along(EDAA, 90, 11.5), 120, 1500);
          assert.match(page.said("nextCard"), /^Next \| EDBB/);
          assert.equal(says(), told);
          assert.equal(page.amber("nextCard"), told !== "");
          // And once in a notification.
          assert.equal(efb.notifications.count(told), told ? 1 : 0);
          await pilot.arrive(EDBB);
          assert.equal(says(), "");
        });
      }
    },
  );

  test(
    aircraft +
      ", enough fuel at a destination far off isn't told as little in a slow climb, and little doesn't come and go with the wind",
    () =>
      session({ avionics }, async (world) => {
        const { pilot, skyDemon, efb, sim } = world;
        const page = efb.open();
        const far = along(EDAA, 90, 60);
        // Amber below 22 L left.
        skyDemon.save(
          route(EDAA, airport("EDFF", "Ff", far.lat, far.lon, []), {
            performance: {
              trueAirspeed: true,
              entries: [{ levelFt: 0, kt: 110, burn: 34 }],
            },
            profile: { fuelUnusable: 5 },
          }),
          { ago: 3600 },
        );
        const fill = (litres) =>
          pilot.set({
            "FUEL TANK LEFT MAIN QUANTITY": litres / LITRES_PER_GALLON / 2,
            "FUEL TANK RIGHT MAIN QUANTITY": litres / LITRES_PER_GALLON / 2,
          });
        fill(52);
        const AMBER = "Less than 30 min of usable fuel left at AD01";
        efb.log.expectError(AMBER);
        const warned = () => page.said("statusBar").includes(AMBER);
        const left = () =>
          Number(/([\d.]+) L left/.exec(page.said("nextCard"))[1]);
        await pilot.prepare();
        await pilot.depart(far);
        // Up to 2,000 ft at 250 ft a minute and 75 kt.
        sim.climb = { toFt: 2000, fpm: 250 };
        pilot.set({ "GROUND VELOCITY": 75 });
        let least = 52;
        for (let s = 0; s < 480; s++) {
          await world.run(1);
          least = Math.min(least, left());
          assert.ok(!warned(), s + ": " + page.said("statusBar"));
        }
        assert.ok(least < 22, String(least));
        // Level, with a wind that swings by 2 kt.
        const FLOW = 9;
        pilot.set({ "ENG FUEL FLOW GPH:1": FLOW });
        const cruise = async (seconds) => {
          const told = [];
          for (let s = 0; s < seconds; s++) {
            pilot.set({
              "GROUND VELOCITY": 112 + 2 * Math.sin((2 * Math.PI * s) / 50),
            });
            await world.run(1);
            if (told[told.length - 1] !== warned()) {
              told.push(warned());
            }
          }
          return told;
        };
        assert.deepEqual(await cruise(150), [false]);
        assert.ok(left() > 25, String(left()));
        // By half a litre too little, then as much as the limit.
        const ahead = () =>
          (distanceNm(sim.position(), far) / 112) * FLOW * LITRES_PER_GALLON;
        fill(21.5 + ahead());
        assert.deepEqual(await cruise(100), [false, true]);
        fill(22 + ahead());
        assert.deepEqual(await cruise(200), [true]);
        fill(24 + ahead());
        assert.deepEqual((await cruise(100)).at(-1), false);
      }),
  );

  test(
    aircraft +
      ", what the aircraft didn't take of the set-up: the status line amber up to the takeoff, then its dot alone, as at the next set-up again",
    () =>
      session({ avionics }, async (world) => {
        const { pilot, skyDemon, efb, avionics: plane } = world;
        // Its COM2 never takes a frequency.
        const vars = world.sim.vars;
        const held = vars["COM ACTIVE FREQUENCY:2"];
        Object.defineProperty(vars, "COM ACTIVE FREQUENCY:2", {
          enumerable: true,
          get: () => held,
          set: () => {},
        });
        const { log } = plane || efb;
        log.expectError(/^cockpit set-up: COM2 .* not taken by this aircraft$/);
        if (plane) {
          log.expectError(/; not taken: COM2$/);
        }
        const page = efb.open();
        const NOT = "This aircraft didn't take all of the cockpit set-up";
        const band = () => {
          assert.equal(page.said("statusBar"), NOT);
          assert.ok(page.amber("statusBar"));
          return page.banded("statusBar");
        };
        skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
        await pilot.prepare();
        assert.ok(band());
        pilot.startEngine();
        await pilot.taxi(30);
        assert.ok(band());
        await pilot.depart(EDBB);
        assert.ok(!band());
        // The Cockpit page keeps saying which.
        assert.match(page.said("setupBad"), /COM2/);
        await pilot.arrive(EDBB);
        assert.ok(!band());
        // The set-up at the turnaround is the next flight's.
        skyDemon.save(route(EDBB, EDCC));
        await pilot.shutDown();
        assert.ok(band());
      }),
  );
}
