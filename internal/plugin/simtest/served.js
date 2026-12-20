/**
 * The scenarios of the simulation's second tier: flights against the
 * real route server and flight tracker of SkyDemonConnect, see
 * sim_test.go, for what only they can show: which route of a plan of
 * several is handed out when, also after SkyDemonConnect started again,
 * which file's route is the newest, and what its answers tell of the
 * sim's flights and of the route plugin. Each is a function of the
 * session's world, by its name, flown in an aircraft with a G1000 unless
 * it says otherwise, see withoutRoutePlugin.
 */
"use strict";

const assert = require("node:assert/strict");
const { EDAA, EDBB, EDCC, route } = require("./places.js");
const { along } = require("./sim.js");

// A plan of three flights in one file, as SkyDemon saves it: from EDAA
// to EDBB, back to EDAA, and on to EDCC.
const TOUR = [route(EDAA, EDBB), route(EDBB, EDAA), route(EDAA, EDCC)];

// What SkyDemonConnect logs as it hands out the next route of the plan,
// the aircraft stopped where it starts.
const NEXT = (n) =>
  "route " +
  n +
  " of 3 of Tour.flightplan, as the aircraft is on the ground at its start";

// What the MFD tells of a cockpit set up for a route, by its first leg's
// magnetic course, e.g. "259": from EDBB to EDAA it is 262° true, from
// EDAA to EDCC 351°, from EDBB to EDCC 306° and from EDAA to EDBB 081°,
// with a variation of 3° east.
const SET_UP = (course) =>
  new RegExp(
    "^SkyDemonConnect: Cockpit set: ALT 3000, HDG/CRS " + course + "\\b",
  );

/**
 * scenario, flown in an aircraft without a route plugin, where the EFB
 * app sends the routes: the others fly one with a G1000.
 */
function withoutRoutePlugin(scenario) {
  return Object.assign(scenario, { options: { avionics: null } });
}

/**
 * Flies the plan's first route, from the cold and dark aircraft at EDAA
 * to the stand at EDBB, and stops the engine there.
 */
async function flyFirst({ pilot, skyDemon }) {
  skyDemon.save(TOUR, { file: "Tour", ago: 3600 });
  await pilot.prepare();
  await pilot.depart(EDBB);
  await pilot.arrive(EDBB);
  await pilot.shutDown();
}

module.exports = {
  // Each next route is handed out once the flight before it is over, and
  // loads by itself. The cockpit is set up once the engine is stopped.
  "three routes": async (world) => {
    const { pilot, skyDemon, skyDemonConnect, avionics: g1000, efb } = world;
    skyDemon.save(TOUR, { file: "Tour", ago: 3600 });
    await pilot.prepare();
    g1000.mfd.told("EDAA-EDBB loaded");
    // SkyDemonConnect hands what the G1000's set-up did on to the EFB
    // app, whose page tells it, each set-up at its own time: the session
    // starts at 00:00Z.
    efb.setup.told(/^The G1000: Cockpit set 00:00Z: ALT 3000, /);
    await pilot.depart(EDBB);
    await pilot.arrive(EDBB);

    // Twenty seconds after it slowed down at EDBB, the flight is over:
    // the second route is handed out, and loads while taxiing in.
    skyDemonConnect.log.told(NEXT(2));
    g1000.mfd.told("EDBB-EDAA loaded");
    g1000.mfd.toldNoMore(/^SkyDemonConnect: Cockpit set/);
    await pilot.shutDown();
    g1000.mfd.told(SET_UP("259"));
    efb.setup.told(/^The G1000: Cockpit set 00:10Z: ALT 3000, HDG\/CRS 259\b/);

    await pilot.depart(EDAA);
    await pilot.arrive(EDAA);
    skyDemonConnect.log.told(NEXT(3));
    g1000.mfd.told("EDAA-EDCC loaded");
    g1000.mfd.toldNoMore(/^SkyDemonConnect: Cockpit set/);
    await pilot.shutDown();
    g1000.mfd.told(SET_UP("348"));
    efb.setup.told(/^The G1000: Cockpit set 00:21Z: ALT 3000, HDG\/CRS 348\b/);
    assert.deepEqual(g1000.flightPlan(), ["EDAA", "VRP01", "EDCC"]);
    assert.equal(g1000.loads, 3);
  },

  // The four scenarios that follow restart SkyDemonConnect, each at one
  // moment, by the times its steps take: which of the two scripts asks
  // first after a restart depends on it. Each asks what that moment of
  // the flight hands out; the first tier flies a restart on the ground
  // at several moments, see down.test.js.
  //
  // SkyDemonConnect started again would hand out the file's first route.
  // In flight on the second, the avionics hold that one: it hands out
  // the second, and nothing is loaded in the air.
  "three routes, restarted in flight": async (world) => {
    const { pilot, skyDemonConnect, avionics: g1000 } = world;
    await flyFirst(world);
    await pilot.depart(EDAA);
    await pilot.flyTo(along(EDBB, 270, 6));
    skyDemonConnect.restart();
    await pilot.arrive(EDAA);
    await pilot.shutDown();

    skyDemonConnect.log.told(
      /route 2 of 3 of Tour\.flightplan, as the (G1000|EFB) holds it, started in flight/,
    );
    skyDemonConnect.log.told(NEXT(3));
    assert.equal(g1000.inAir, 0);
    assert.deepEqual(g1000.flightPlan(), ["EDAA", "VRP01", "EDCC"]);
    assert.equal(g1000.loads, 3);
  },

  // Back at EDAA, where the first and the third route start, the
  // avionics hold the second, which ends there. It is the route flown:
  // the third follows it, and the first isn't handed out again.
  "three routes, restarted 5 s after the landing": async (world) => {
    const { pilot, skyDemonConnect, avionics: g1000, efb } = world;
    await flyFirst(world);
    await pilot.depart(EDAA);
    await pilot.flyTo(EDAA);
    await pilot.land();
    await pilot.taxi(5);
    skyDemonConnect.restart();
    await pilot.taxi(35);
    await pilot.park();
    await pilot.shutDown();

    skyDemonConnect.log.told(
      /route 2 of 3 of Tour\.flightplan, as the (G1000|EFB) holds it, at its end/,
    );
    skyDemonConnect.log.told(NEXT(3));
    assert.equal(g1000.mfd.count("EDAA-EDBB loaded"), 1);
    g1000.mfd.told("EDAA-EDCC loaded");
    g1000.mfd.told(SET_UP("348"));
    assert.deepEqual(g1000.flightPlan(), ["EDAA", "VRP01", "EDCC"]);
    assert.deepEqual(efb.sent, []);
  },

  // A minute after the landing, the avionics hold the third already.
  "three routes, restarted 60 s after the landing": async (world) => {
    const { pilot, skyDemonConnect, avionics: g1000 } = world;
    await flyFirst(world);
    await pilot.depart(EDAA);
    await pilot.arrive(EDAA);
    skyDemonConnect.log.told(NEXT(3));
    skyDemonConnect.restart();
    await pilot.shutDown();

    skyDemonConnect.log.told(
      /route 3 of 3 of Tour\.flightplan, as the (G1000|EFB) holds it, at its start/,
    );
    g1000.mfd.told(SET_UP("348"));
    assert.deepEqual(g1000.flightPlan(), ["EDAA", "VRP01", "EDCC"]);
    assert.equal(g1000.loads, 3);
  },

  // In the turnaround stand, the G1000 loaded the route on, with 100 L
  // of fuel, and set up the cockpit; the pilot set the altimeter and
  // took fuel out since. SkyDemonConnect started again hasn't heard of
  // the G1000 yet as the EFB app asks first: the app waits for it, and
  // sends nothing and sets up nothing.
  "restarted in the turnaround stand": async (world) => {
    const { pilot, skyDemon, skyDemonConnect, avionics: g1000 } = world;
    const { efb, cockpit } = world;
    skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
    await pilot.prepare();
    await pilot.depart(EDBB);
    await pilot.flyTo(along(EDAA, 90, 6));
    skyDemon.save(
      route(EDBB, EDCC, { loads: [{ name: "Fuel", fuel: true, amount: 100 }] }),
    );
    await pilot.flyTo(along(EDAA, 90, 8));
    pilot.answer("CLR");
    await pilot.arrive(EDBB);
    // After the set-up's read again 10 s later, which would take the
    // pilot's altimeter for one the aircraft put back.
    await pilot.shutDown(20);
    g1000.mfd.told(SET_UP("303"));
    pilot.set({ "KOHLSMAN SETTING MB:1": 1021 });
    pilot.set({
      "FUEL TANK LEFT MAIN QUANTITY": 10,
      "FUEL TANK RIGHT MAIN QUANTITY": 10,
    });
    await pilot.stand(10);
    const keys = cockpit.keys.length;
    const litres = cockpit.fuelLitres();
    await pilot.stand(31);

    skyDemonConnect.restart();
    await pilot.stand(120);

    assert.match(efb.status.last, /^The G1000 loads /);
    assert.equal(g1000.loads, 2);
    assert.deepEqual(efb.sent, []);
    assert.equal(cockpit.keys.length, keys);
    assert.equal(cockpit.read("KOHLSMAN SETTING MB:1"), 1021);
    assert.equal(cockpit.fuelLitres(), litres);
  },

  // The plan saved again in SkyDemon in flight, unchanged, is the same
  // file anew: the route flown stays the one handed out.
  "three routes, saved again in flight": async (world) => {
    const { pilot, skyDemon, skyDemonConnect, avionics: g1000 } = world;
    await flyFirst(world);
    await pilot.depart(EDAA);
    await pilot.flyTo(along(EDBB, 270, 6));
    skyDemon.save(TOUR, { file: "Tour" });
    await pilot.arrive(EDAA);
    await pilot.shutDown();

    skyDemonConnect.log.told(NEXT(3));
    assert.equal(g1000.question(), "");
    assert.equal(g1000.inAir, 0);
    assert.deepEqual(g1000.flightPlan(), ["EDAA", "VRP01", "EDCC"]);
    assert.equal(g1000.loads, 3);
  },

  // The newest file's route is the one handed out: a route saved at the
  // stand, where it starts, loads by itself, and the cockpit is set up
  // for it. Each set-up, the airport's alone before it too, is one in
  // SkyDemonConnect's log, and on the EFB app's page at its own time.
  "a route saved at the stand": async (world) => {
    const { pilot, skyDemon, skyDemonConnect, avionics: g1000, efb } = world;
    const setUp = (summary) =>
      new RegExp(
        "^route: the G1000 set up the cockpit; the EFB app shows what it did: " +
          summary,
      );
    skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
    await pilot.prepare();
    await pilot.depart(EDBB);
    await pilot.arrive(EDBB);
    await pilot.shutDown();
    g1000.mfd.told("No route for this flight: EDAA-EDBB starts 14 NM away");
    skyDemonConnect.log.told(setUp("Cockpit set: QNH 1013, COM UNICOM/GUARD"));
    efb.setup.told("The G1000: Cockpit set 00:10Z: QNH 1013, COM UNICOM/GUARD");

    skyDemon.save(route(EDBB, EDCC));
    await pilot.stand(30);

    g1000.log.told("Bb - Cc: loaded by itself, at its start");
    g1000.mfd.told("EDBB-EDCC loaded");
    g1000.mfd.told(SET_UP("303"));
    skyDemonConnect.log.told(setUp("Cockpit set: ALT 3000, HDG/CRS 303"));
    efb.setup.told(/^The G1000: Cockpit set 00:11Z: ALT 3000, HDG\/CRS 303\b/);
    assert.deepEqual(g1000.flightPlan(), ["EDBB", "VRP01", "EDCC"]);
  },

  // A radio that puts back a frequency of its own right after the cockpit
  // set-up set it, as a GTN booting does, takes it set again at the read
  // again: the same set-up, logged as set up once, then checked again,
  // and on the EFB app's page at its time.
  "a frequency the radio put back": async (world) => {
    const { pilot, skyDemon, skyDemonConnect, avionics: g1000, efb } = world;
    skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
    await pilot.stand(30);
    pilot.powerOn();
    for (let i = 0; i < 600; i++) {
      await pilot.stand(0.1);
      if (world.sim.vars["COM ACTIVE FREQUENCY:1"] === 121.9) {
        world.sim.vars["COM ACTIVE FREQUENCY:1"] = 124;
        break;
      }
    }
    await pilot.stand(90);

    g1000.mfd.told(
      "Cockpit set: ALT 3000, HDG/CRS 078, QNH 1013, COM GND/ATIS",
    );
    skyDemonConnect.log.told(
      /^route: the G1000's cockpit set-up, checked again: Cockpit set: .*, COM GND\/ATIS \|/,
    );
    assert.equal(skyDemonConnect.log.count(/ set up the cockpit; /), 1);
    efb.setup.told(/^The G1000: Cockpit set 00:00Z: .*, COM GND\/ATIS$/);
    assert.equal(efb.setup.count(/^The G1000: Cockpit set 00:00Z: /), 2);
  },

  // SkyDemonConnect tells when a route was saved, by its file's time. One
  // saved before the flight that starts elsewhere is no route for it:
  // neither script takes it for one saved during the flight, which the
  // G1000 would ask about.
  "a route saved the day before that starts elsewhere": async (world) => {
    const { pilot, skyDemon, avionics: g1000, efb } = world;
    skyDemon.save(route(EDBB, EDCC), { ago: 86400 });
    await pilot.prepare();

    g1000.mfd.told("No route for this flight: EDBB-EDCC starts 14 NM away");
    efb.status.told(
      "No route for this flight: your newest, EDBB-EDCC, starts 14 NM away",
    );
    assert.equal(g1000.question(), "");
    assert.equal(g1000.loads, 0);
  },

  // A plan of two flights from EDAA, a round trip and one on to EDBB.
  // After the landing, SkyDemonConnect hands out the second as the route
  // that follows the first. It loads by itself, and the cockpit is set
  // up for it once the engine is stopped, though it starts where the
  // aircraft took off, as the route just flown does.
  "a round trip, then the next route from the same airport": async (world) => {
    const { pilot, skyDemon, skyDemonConnect, avionics: g1000 } = world;
    skyDemon.save([route(EDAA, EDAA), route(EDAA, EDBB)], {
      file: "Two",
      ago: 3600,
    });
    await pilot.prepare();
    g1000.mfd.told("EDAA-EDAA loaded");
    await pilot.depart(EDBB);
    await pilot.flyTo(along(EDAA, 45, 6));
    await pilot.arrive(EDAA);
    await pilot.shutDown();

    skyDemonConnect.log.told(
      "route 2 of 2 of Two.flightplan, as the aircraft is on the ground at its start",
    );
    g1000.mfd.told("EDAA-EDBB loaded");
    g1000.mfd.told(SET_UP("078"));
    assert.deepEqual(g1000.flightPlan(), ["EDAA", "VRP01", "EDBB"]);
    assert.equal(g1000.loads, 2);
  },

  // SkyDemonConnect counts the flights MSFS starts, and its answers tell
  // which one the sim is in: a flight MSFS restarts in the air is a new
  // one for both scripts, as at the first start.
  "a flight MSFS restarts": async (world) => {
    const { pilot, skyDemon, skyDemonConnect, msfs, efb } = world;
    const g1000 = world.avionics;
    skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
    await pilot.prepare();
    await pilot.depart(EDBB);
    await pilot.flyTo(along(EDAA, 90, 6));
    msfs.restartFlight();
    await pilot.prepare();

    g1000.log.told(/restarted the flight/);
    efb.log.told(/restarted the flight/);
    skyDemonConnect.log.told("the EFB is in its flight 2");
    assert.equal(g1000.mfd.count("EDAA-EDBB loaded"), 2);
    assert.equal(g1000.loads, 2);
    assert.equal(efb.times().takeoff, null);
  },

  // Without a route plugin, the EFB app alone asks SkyDemonConnect: it
  // sends the route by itself at its start, and at the destination the
  // airport sets up alone, as the route starts elsewhere.
  "without a route plugin, a flight with one route": withoutRoutePlugin(
    async (world) => {
      const { pilot, skyDemon, skyDemonConnect, efb, cockpit } = world;
      skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
      await pilot.prepare();
      skyDemonConnect.log.told('"Aa - Bb", 3 points, for the EFB');
      efb.notifications.told("EDAA-EDBB handed to the avionics");
      efb.setup.told(/^Cockpit set \d\d:\d\dZ: ALT 3000, HDG\/CRS 078/);
      await pilot.depart(EDBB);
      await pilot.arrive(EDBB);
      await pilot.shutDown();

      efb.status.told(
        "No route for this flight: your newest, EDAA-EDBB, starts 14 NM away",
      );
      efb.log.told(
        "cockpit set-up for EDBB, without a route: your newest route starts 14 NM away",
      );
      assert.equal(cockpit.read("COM ACTIVE FREQUENCY:1"), 122.5);
      assert.deepEqual(efb.sent, ["EDAA VRP01 EDBB"]);
      skyDemonConnect.log.never("the G1000");
    },
  ),
};
