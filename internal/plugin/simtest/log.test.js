// The EFB app's pilot log and its page Flight over whole flights: what
// they keep of the route flown as the engine starts again after the
// landing, also while SkyDemonConnect doesn't answer, and as the route is
// saved again in flight, also where the avionics emptied their flight plan
// meanwhile, where the page says the aircraft landed, also with the next
// route saved, the destination's METAR on the way in, and the FIS shown
// while SkyDemonConnect starts again.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { session } = require("./world.js");
const { AIRPORTS, EDAA, EDBB, EDCC, airport, route } = require("./places.js");
const { along } = require("./sim.js");

const NO_ANSWER =
  "SkyDemonConnect isn't answering: start it, and tick Start with MSFS";

const AIRCRAFT = [
  ["with a G1000", "G1000"],
  ["without a route plugin", null],
];

/** The rows of the pilot log page shows, by point, each its text. */
function rows(page) {
  // Without the row of the points passed, which names the last of them.
  const text = page.said("log").replace(/\d points passed, \| .*?Z/, "");
  const at = (name) => text.indexOf("| " + name + " |");
  return {
    EDAA: text.slice(at("EDAA"), at("VRP01")),
    VRP01: text.slice(at("VRP01"), at("EDBB")),
    EDBB: text.slice(at("EDBB"), text.indexOf("Total")),
  };
}

const TIME = /\b\d\d:\d\dZ/;

/** That each point of the log has its time, the first its ATD. */
function allTimed(page) {
  const log = rows(page);
  assert.match(log.EDAA, /\d\d:\d\dZ \| ATD/);
  assert.match(log.VRP01, TIME);
  assert.match(log.EDBB, TIME);
}

for (const [aircraft, avionics] of AIRCRAFT) {
  // The engine started again for the next flight, SkyDemonConnect
  // answering or not, or only to reach the stand.
  for (const [what, when] of [
    ["for the next flight", "next"],
    ["for the next flight, SkyDemonConnect not answering", "down"],
    ["on the way to the stand", "taxiing in"],
  ]) {
    test(
      aircraft +
        ", the engine started again after the landing " +
        what +
        ": the pilot log stays as flown, and no next point shows, until the takeoff",
      () =>
        session({ avionics }, async (world) => {
          const { pilot, skyDemon, skyDemonConnect, efb } = world;
          const page = efb.open();
          skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
          await pilot.prepare();
          await pilot.depart(EDBB);
          await pilot.flyTo(EDBB);
          assert.match(page.said("nextCard"), /^Next \| EDBB/);
          if (when === "down") {
            if (avionics) {
              world.avionics.log.expectError(NO_ANSWER);
            }
            skyDemonConnect.quit();
          }
          await pilot.land();
          await pilot.taxi(20);
          if (when === "taxiing in") {
            pilot.stopEngine();
            await pilot.stand(3);
          } else {
            await pilot.park();
            await pilot.shutDown();
          }
          allTimed(page);
          const flown = page.said("log");

          pilot.startEngine();
          for (let s = 0; s < 60; s += 10) {
            await (s < 20 ? pilot.stand(10) : pilot.taxi(10));
            assert.equal(page.said("nextCard"), "");
            assert.equal(page.said("log"), flown);
          }
          // The next flight's block times, at the page's end again.
          assert.equal(page.said("landed"), "");
          assert.match(
            page.said("times"),
            /^Engine start \| \d\d:\d\dZ \| Off blocks \| \d\d:\d\dZ$/,
          );
          if (when === "taxiing in") {
            // The destination's frequencies are above all until then.
            assert.equal(page.said("taxiIn"), "RADIO 122.500");
            await pilot.park();
            await pilot.shutDown();
            assert.equal(page.said("taxiIn"), "");
            assert.equal(page.said("log"), flown);
            pilot.startEngine();
            await pilot.stand(10);
            assert.equal(page.said("log"), flown);
          }
          if (when !== "down") {
            assert.match(page.said("statusBar"), /^EDAA-EDBB flown\. /);
          }
          await pilot.depart(EDCC);
          if (when !== "down") {
            assert.equal(page.said("log"), "EDBB (no route)");
            assert.equal(page.said("nextCard"), "");
          }
        }),
    );
  }

  test(
    aircraft +
      ", the engine started again after a round trip: the route is followed anew, as it starts there",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, efb }) => {
        const page = efb.open();
        skyDemon.save(route(EDAA, EDAA), { ago: 3600 });
        await pilot.prepare();
        await pilot.depart(along(EDAA, 45, 6));
        await pilot.flyTo(along(EDAA, 45, 6));
        await pilot.arrive(EDAA);
        await pilot.shutDown();
        assert.match(page.said("log"), /\| ATD/);
        pilot.startEngine();
        await pilot.taxi(20);
        assert.match(page.said("nextCard"), /^Next \| VRP01/);
        assert.doesNotMatch(page.said("log"), /\| ATD/);
      }),
  );

  // Overhead the destination, or a touch and go there, or turned away
  // from it, where the leg to it is the one flown all the same.
  for (const [what, there] of [
    ["after an overhead", async (pilot) => pilot.flyTo(EDBB)],
    [
      "after a touch and go there",
      async (pilot) => {
        await pilot.flyTo(EDBB);
        await pilot.touchAndGo();
      },
    ],
    [
      "turned away from it, the next route from there saved",
      async (pilot, skyDemon) => {
        await pilot.flyTo(along(EDAA, 90, 9));
        skyDemon.save(route(EDBB, EDAA));
        await pilot.world.run(10);
      },
    ],
  ]) {
    test(
      aircraft +
        ", landed elsewhere than at the destination, " +
        what +
        ": the pilot log stays that of the route flown, with no ATA",
      () =>
        session({ avionics }, async ({ pilot, skyDemon, efb }) => {
          const page = efb.open();
          const planned = route(EDAA, EDBB);
          skyDemon.save(planned, { ago: 3600 });
          await pilot.prepare();
          await pilot.depart(EDBB);
          await pilot.flyTo(planned.points[1]);
          await there(pilot, skyDemon);
          await pilot.arrive(EDCC);
          assert.match(page.said("landed"), /^Landed at EDCC /);
          assert.match(page.said("log"), /^Aa - Bb/);
          const log = rows(page);
          assert.match(log.EDAA, TIME);
          assert.doesNotMatch(log.EDBB, TIME);
        }),
    );
  }

  test(
    aircraft +
      ", the route saved again in flight with another altitude: the pilot log keeps its takeoff and the times passed",
    () =>
      session({ avionics }, async ({ pilot, skyDemon, efb }) => {
        const page = efb.open();
        const planned = route(EDAA, EDBB);
        skyDemon.save(planned, { ago: 3600 });
        await pilot.prepare();
        await pilot.depart(EDBB);
        await pilot.flyTo(planned.points[1]);
        await pilot.flyTo(along(EDAA, 90, 9.5));
        page.tapIn("log", "data-passed", "2");
        const before = rows(page);
        assert.match(before.EDAA, /\d\d:\d\dZ \| ATD/);
        assert.match(before.VRP01, TIME);
        skyDemon.save(route(EDAA, EDBB, { levelFt: 3500 }));
        await pilot.world.run(10);
        if (avionics) {
          pilot.answer("LOAD");
          await pilot.world.run(10);
        }
        assert.match(page.said("log"), /3,500/);
        const now = rows(page);
        assert.equal(now.EDAA, before.EDAA);
        assert.equal(TIME.exec(now.VRP01)[0], TIME.exec(before.VRP01)[0]);
        assert.match(page.said("nextCard"), /^Next \| EDBB/);
        await pilot.arrive(EDBB);
        await pilot.shutDown();
        allTimed(page);
        assert.equal(rows(page).EDAA, before.EDAA);
      }),
  );
}

// These empty their flight plan as their power goes off, see garmin.js.
for (const name of ["G3000", "G3X Touch"]) {
  test(
    "with a " +
      name +
      ", switched off and on after the landing: the pilot log stays as flown, also as the route flown is loaded again with a tap, until the next route loads",
    () =>
      session(
        { avionics: name },
        async ({ pilot, skyDemon, avionics, efb }) => {
          const page = efb.open();
          skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
          await pilot.prepare();
          await pilot.depart(EDBB);
          await pilot.arrive(EDBB);
          await pilot.shutDown();
          allTimed(page);
          const flown = page.said("log");
          const stays = async (seconds) => {
            for (let s = 0; s < seconds; s += 2) {
              await pilot.stand(2);
              assert.equal(page.said("log"), flown);
              assert.equal(page.said("nextCard"), "");
            }
          };
          pilot.powerOff();
          await stays(30);
          assert.deepEqual(avionics.flightPlan(), []);
          pilot.powerOn();
          await stays(30);
          pilot.startEngine();
          await stays(20);
          pilot.tapLoad();
          await stays(20);
          assert.deepEqual(avionics.flightPlan(), ["EDAA", "VRP01", "EDBB"]);
          pilot.stopEngine();
          skyDemon.save(route(EDBB, EDCC));
          await pilot.stand(20);
          assert.deepEqual(avionics.flightPlan(), ["EDBB", "VRP01", "EDCC"]);
          assert.match(page.said("log"), /^Bb - Cc /);
          assert.doesNotMatch(page.said("log"), /\| ATD/);
          // The next route loads again by itself, and its log starts with it.
          pilot.powerOff();
          await pilot.stand(20);
          pilot.powerOn();
          await pilot.stand(30);
          assert.deepEqual(avionics.flightPlan(), ["EDBB", "VRP01", "EDCC"]);
          await pilot.depart(EDCC);
          assert.match(page.said("log"), /^Bb - Cc .*\| ATD/);
          assert.match(page.said("nextCard"), /^Next \| VRP01/);
        },
      ),
  );

  test(
    "with a " +
      name +
      ", the route saved again in flight and loaded again after a power cycle: the pilot log keeps its takeoff and the times passed",
    () =>
      session(
        { avionics: name },
        async ({ pilot, skyDemon, avionics, efb }) => {
          const page = efb.open();
          const planned = route(EDAA, EDBB);
          skyDemon.save(planned, { ago: 3600 });
          await pilot.prepare();
          await pilot.depart(EDBB);
          await pilot.flyTo(planned.points[1]);
          await pilot.flyTo(along(EDAA, 90, 9.5));
          page.tapIn("log", "data-passed", "2");
          const before = rows(page);
          assert.match(before.VRP01, TIME);
          skyDemon.save(route(EDAA, EDBB, { levelFt: 3500 }));
          await pilot.world.run(10);
          pilot.answer("LOAD");
          await pilot.world.run(10);
          pilot.powerOff();
          await pilot.world.run(10);
          pilot.powerOn();
          await pilot.world.run(10);
          assert.deepEqual(avionics.flightPlan(), []);
          pilot.tapLoad();
          await pilot.world.run(10);
          assert.deepEqual(avionics.flightPlan(), ["EDAA", "VRP01", "EDBB"]);
          const now = rows(page);
          assert.equal(now.EDAA, before.EDAA);
          assert.equal(TIME.exec(now.VRP01)[0], TIME.exec(before.VRP01)[0]);
          assert.match(page.said("nextCard"), /^Next \| EDBB/);
        },
      ),
  );
}

test("landed on a runway 2.6 NM from the destination's point: the page names it, as the pilot log has its ATA", () =>
  session({ avionics: null }, async ({ pilot, skyDemon, efb }) => {
    const page = efb.open();
    skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
    await pilot.prepare();
    await pilot.depart(EDBB);
    await pilot.flyTo(along(EDBB, 90, 2.6));
    await pilot.land();
    await pilot.taxi(20);
    assert.match(page.said("landed"), /^Landed at EDBB \| \d\d:\d\dZ/);
    assert.match(rows(page).EDBB, TIME);
  }));

test("landed at the destination, another route's from there saved in the air whose destination is 4 NM on: the page names the airport landed at", () => {
  const on = along(EDBB, 90, 4);
  const EDDD = airport("EDDD", "Dd", on.lat, on.lon, [[3, 122.1, "RADIO"]]);
  AIRPORTS.push(EDDD);
  return session({ avionics: null }, async ({ pilot, skyDemon, efb }) => {
    const page = efb.open();
    skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
    await pilot.prepare();
    await pilot.depart(EDBB);
    await pilot.flyTo(along(EDAA, 90, 8));
    skyDemon.save(route(EDBB, EDDD));
    await pilot.world.run(10);
    await pilot.flyTo(EDBB);
    await pilot.land();
    await pilot.taxi(40);
    assert.match(page.said("log"), /^Bb - Dd/);
    await pilot.shutDown();
    // With this flight's block times, not told twice.
    assert.match(
      page.said("landed"),
      /^Landed at EDBB \| \d\d:\d\dZ .*\| Block time \| 0:\d\d \| Engine start \| .*\| Engine stop \| \d\d:\d\dZ$/,
    );
    assert.equal(page.said("times"), "");
  }).finally(() => AIRPORTS.pop());
});

test("the FIS shown stays while SkyDemonConnect starts again in flight, and the next sector's shows once it is back", () =>
  session({ avionics: null }, async (world) => {
    const { pilot, skyDemonConnect, efb } = world;
    const page = efb.open();
    const FIRST = { mhz: 126.95, name: "MUENCHEN INFORMATION" };
    skyDemonConnect.fis(Object.assign({ edgeNm: 4, limitFt: 5000 }, FIRST));
    await pilot.prepare();
    await pilot.depart(EDBB);
    pilot.set({ "GROUND VELOCITY": 120 });
    // Its frequency and its name.
    const fis = () =>
      /FIS ([\d.]+) \| .*FIS: ([^·]+) · /.exec(page.said("log"));
    await world.run(60);
    assert.deepEqual(fis().slice(1), ["126.950", "Muenchen Information"]);
    // Down for 30 s, as the FIS is asked for again, 2 minutes later.
    skyDemonConnect.fis({ mhz: 128.95, name: "LANGEN INFORMATION" });
    let changed = null;
    for (let s = 0; s < 180; s++) {
      if (s === 30) {
        skyDemonConnect.quit();
      } else if (s === 60) {
        skyDemonConnect.start();
      }
      await world.run(1);
      assert.ok(fis(), s + " s on");
      if (changed === null && fis()[1] === "128.950") {
        assert.equal(fis()[2], "Langen Information");
        changed = s;
      }
    }
    assert.ok(changed > 60 && changed < 100, String(changed));
  }));

for (const [aircraft, avionics] of AIRCRAFT) {
  for (const next of [false, true]) {
    test(
      aircraft +
        ", the points passed fold into one row as the flight goes on, " +
        (next
          ? "not under the pilot's finger"
          : "also with the start's details left open") +
        ", and all show after the landing",
      () =>
        session({ avionics }, async ({ pilot, skyDemon, efb }) => {
          const page = efb.open();
          const planned = route(EDAA, EDBB);
          skyDemon.save(planned, { ago: 3600 });
          const folded = () =>
            /(\d) points passed, \| (\w+) \| (\d\d:\d\dZ) /.exec(
              page.said("log"),
            );
          // Which points of the route show below it.
          const points = () =>
            Object.entries(rows(page))
              .filter(([, text]) => text !== "")
              .map(([name]) => name)
              .join();
          await pilot.prepare();
          assert.equal(folded(), null);
          // The start's details, opened on the ground for its frequencies.
          page.tapIn("log", "data-point", "0");
          await pilot.depart(EDBB);
          // The start alone keeps its own row.
          await pilot.flyTo(planned.points[1]);
          assert.equal(folded(), null);
          assert.equal(points(), "EDAA,VRP01,EDBB");

          // They close as the next point is passed; that one's, opened on
          // the way to it, stay, and all with them, until they are closed.
          const open = () => page.said("log").includes("118.3");
          assert.ok(open());
          if (next) {
            page.tapIn("log", "data-point", "1");
          }
          await pilot.flyTo(along(EDAA, 90, 9.5));
          if (next) {
            assert.equal(folded(), null);
            assert.equal(points(), "EDAA,VRP01,EDBB");
            assert.ok(!open());
            // The start's, tapped only now, show until they are closed.
            page.tapIn("log", "data-point", "0");
            assert.ok(open());
            await pilot.world.run(3);
            assert.ok(open());
            assert.equal(points(), "EDAA,VRP01,EDBB");
            page.tapIn("log", "data-point", "0");
          }
          const passed = folded()[3];
          assert.deepEqual(folded().slice(1), ["2", "VRP01", passed]);
          assert.equal(points(), "EDBB");

          // Opened with a tap, and so as the flight goes on.
          page.tapIn("log", "data-passed", "2");
          assert.ok(!open());
          assert.equal(TIME.exec(rows(page).VRP01)[0], passed);
          assert.equal(points(), "EDAA,VRP01,EDBB");
          await pilot.world.run(20);
          assert.equal(points(), "EDAA,VRP01,EDBB");
          page.tapIn("log", "data-passed", "2");
          assert.equal(points(), "EDBB");

          // The route saved again, and loaded, stays folded.
          skyDemon.save(route(EDAA, EDBB, { levelFt: 2500 }));
          await pilot.world.run(10);
          if (avionics) {
            pilot.answer("LOAD");
            await pilot.world.run(10);
          }
          assert.match(page.said("log"), /2,500/);
          assert.deepEqual(folded().slice(1), ["2", "VRP01", passed]);

          await pilot.arrive(EDBB);
          assert.equal(folded(), null);
          allTimed(page);
          await pilot.shutDown();
          assert.equal(folded(), null);
          allTimed(page);

          // The flight back starts with all of its route.
          skyDemon.save(route(EDBB, EDCC));
          await pilot.stand(20);
          await pilot.depart(EDCC);
          assert.equal(folded(), null);
          assert.match(page.said("log"), /^Bb - Cc /);
        }),
    );
  }
}

for (const [aircraft, avionics] of AIRCRAFT) {
  for (const [what, own] of [
    ["the destination's METAR", true],
    ["the METAR nearest the destination", false],
  ]) {
    test(
      aircraft +
        ", " +
        what +
        " above the nearest one on the way in, from 30 NM and halfway on until the landing",
      () =>
        session({ avionics }, async ({ pilot, skyDemon, sim, efb }) => {
          const page = efb.open();
          // One station abeam the route, the other 3 NM beyond EDBB.
          sim.facilities.push(
            airport("EDXX", "Xx", 50.05, 7.22, []).facility,
            airport("EDYY", "Yy", 50, 7.4277, []).facility,
          );
          const beyond = "EDYY 121850Z 09022G35KT 2000 Q1002";
          sim.metars = {
            EDXX: "EDXX 121850Z 24008KT CAVOK Q1016",
            EDYY: own ? undefined : beyond,
            EDBB: own ? "EDBB 121850Z 09022G35KT 2000 Q1002" : beyond,
          };
          skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
          await pilot.prepare();
          await pilot.depart(EDBB);
          await pilot.flyTo(along(EDAA, 90, 6));
          assert.match(
            page.said("metarCard"),
            /^METAR Xx airfield \(EDXX\), \d\.\d NM \| 121850Z 24008KT/,
          );
          assert.doesNotMatch(page.said("metarCard"), /09022G35KT/);
          await pilot.flyTo(along(EDAA, 90, 8.5));
          // The nearest is still the one abeam.
          const [there, text, near] = page.said("metarCard").split(" | ");
          assert.equal(
            there,
            own
              ? "METAR Bb airfield (EDBB)"
              : "METAR for EDBB: Yy airfield (EDYY), 3.0 NM from it",
          );
          assert.equal(text, "121850Z 09022G35KT 2000 Q1002");
          assert.match(near, /^METAR Xx airfield \(EDXX\), \d\.\d NM$/);
          await pilot.arrive(EDBB);
          assert.match(
            page.said("metarCard"),
            /^METAR (Bb|Yy) airfield \((EDBB|EDYY)\), \d\.\d NM \| [^|]*$/,
          );
        }),
    );
  }
}
