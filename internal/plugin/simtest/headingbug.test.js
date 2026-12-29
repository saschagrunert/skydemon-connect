// The heading bug at takeoff, by the one of the route plugin and the EFB app
// that sets up the cockpit, and on the final of an approach loaded, by the
// plugin, over a flight between two runways due east.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { session } = require("./world.js");
const { EDAA, EDBB, route } = require("./places.js");
const { along } = require("./sim.js");

const BUG = "AUTOPILOT HEADING LOCK DIR:1";
const HDG = "AUTOPILOT HEADING LOCK";
const KEY = "K:HEADING_BUG_SET";
const TOLD = /^(The \S+( Touch)?: )?Heading bug /;

// 3° east of variation: runway 09's magnetic heading is 087°, the ILS's
// course a degree off it, and the first leg's 078°.
const AT_TAKEOFF = "Heading bug 087°, runway 09";
// Without a route plugin NAV1's course goes there too, see course.test.js.
const BOTH = "Heading bug and course 087°, runway 09";
const ON_FINAL = "Heading bug 088°, final of ILS 09";
const POINTS = [
  Object.assign({ ident: "TAGIL" }, along(EDBB, 270, 8)),
  Object.assign({ ident: "OSPAK", fix: true }, along(EDBB, 270, 4)),
  Object.assign({ ident: "RW09" }, along(EDBB, 270, 0.3)),
];
const BY = { ident: "IBBB", mhz: 110.3, course: 88 };

/** Runs flight with a runway 09, 1200 m long, at EDAA and at EDBB. */
async function withRunways(flight) {
  const fields = [EDAA, EDBB];
  for (const { facility, lat, lon } of fields) {
    facility.runways = [
      {
        latitude: lat,
        longitude: lon,
        designation: "9-27",
        direction: 90,
        length: 1200,
        width: 30,
        surface: 4,
        primaryThresholdLength: 0,
        secondaryThresholdLength: 0,
        designatorCharPrimary: 0,
        designatorCharSecondary: 0,
      },
    ];
  }
  try {
    await flight();
  } finally {
    for (const { facility } of fields) {
      facility.runways = [];
    }
  }
}

/** Puts the aircraft on EDAA's runway 09, lined up, and stands for seconds. */
async function linesUp(pilot, seconds) {
  const { lat, lon } = along(EDAA, 270, 0.25);
  pilot.set({
    "PLANE LATITUDE": lat,
    "PLANE LONGITUDE": lon,
    "PLANE HEADING DEGREES TRUE": 90,
    "GPS GROUND TRUE TRACK": 90,
    "GROUND VELOCITY": 0,
    "ON ANY RUNWAY": 1,
  });
  await pilot.stand(seconds);
}

for (const avionics of ["G1000", "G3000", "G3X Touch", null]) {
  const whose = avionics ? "with a " + avionics : "without a route plugin";
  const by = avionics ? "The " + avionics + ": " : "";

  test(
    whose +
      ": the bug goes to the runway's heading as the aircraft lines up" +
      (avionics ? ", and to the approach's course on its final" : "") +
      ", each once, and is told",
    () =>
      withRunways(() =>
        session({ avionics }, async (world) => {
          const { pilot, skyDemon, cockpit, efb, avionics: unit } = world;
          const page = efb.open();
          const bug = () => cockpit.read(BUG);
          const sets = () => cockpit.keys.filter(([key]) => key === KEY).length;
          const tile = () => page.said("setupValues");
          skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
          await pilot.prepare();
          assert.equal(bug(), 78);
          assert.match(tile(), /Heading.* \| 078°/);
          pilot.startEngine();
          await pilot.taxi(60, 0);
          assert.equal(sets(), 1);

          await linesUp(pilot, 8);
          assert.equal(bug(), 87);
          await pilot.stand(12);
          assert.match(
            tile(),
            avionics
              ? /Heading \| 087° \| runway 09/
              : /Heading, course \| 087° \| runway 09/,
          );
          efb.notifications.told(avionics ? by + AT_TAKEOFF : BOTH);
          if (avionics) {
            unit.mfd.told(AT_TAKEOFF);
          }
          // Turned by the pilot, it stays, also as the set-up reads again.
          pilot.set({ [BUG]: 60 });
          await pilot.stand(60);
          await pilot.takeOff(90);
          pilot.set({ "ON ANY RUNWAY": 0 });
          assert.equal(bug(), 60);
          assert.equal(sets(), 2);

          if (avionics) {
            unit.loadApproach("ILS 09", POINTS, BY);
          }
          // On vectors, in HDG mode, until the localizer is captured.
          pilot.set({ [HDG]: 1 });
          await pilot.flyTo(along(EDBB, 270, 5));
          assert.equal(sets(), 2);
          pilot.set({ [HDG]: 0 });
          await world.run(20);
          assert.equal(sets(), avionics ? 3 : 2);
          assert.equal(bug(), avionics ? 88 : 60);
          if (avionics) {
            unit.mfd.told(ON_FINAL);
            efb.notifications.told(by + ON_FINAL);
            assert.match(tile(), /Heading \| 088° \| final of ILS 09/);
          }
          await pilot.flyTo(EDBB);
          await pilot.land();
          await pilot.taxi(30, 180);
          await pilot.park();
          assert.equal(sets(), avionics ? 3 : 2);
          efb.notifications.toldNoMore(TOLD);
        }),
      ),
  );

  test(
    whose +
      ", with its switch off the first leg's course stays; without the cockpit set-up, on, the runway's all the same",
    () =>
      withRunways(() =>
        session({ avionics }, async (world) => {
          const { pilot, skyDemon, cockpit, server } = world;
          server.cockpitBug = false;
          skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
          await linesUp(pilot, 1);
          await pilot.prepare();
          await pilot.stand(30);
          assert.equal(cockpit.read(BUG), 78);
          server.cockpitSetup = false;
          server.cockpitBug = true;
          await pilot.stand(20);
          assert.equal(cockpit.read(BUG), 87);
        }),
      ),
  );

  test(
    whose + ", started on the runway: the set-up itself puts its heading in",
    () =>
      withRunways(() =>
        session({ avionics }, async (world) => {
          const { pilot, skyDemon, cockpit, efb } = world;
          const page = efb.open();
          skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
          await linesUp(pilot, 1);
          await pilot.prepare();
          await pilot.stand(60);
          assert.equal(cockpit.read(BUG), 87);
          assert.equal(cockpit.keys.filter(([key]) => key === KEY).length, 1);
          assert.match(
            page.said("setupValues"),
            avionics
              ? /Heading \| 087° \| runway 09 \| NAV1 course \| 078°/
              : /Heading, course \| 087° \| runway 09 \| NAV2 course \| 078°/,
          );
          efb.notifications.never(TOLD);
        }),
      ),
  );
}
