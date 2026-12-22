// The EFB app's pilot log and its page Flight over whole flights: what
// they keep of the route flown as the engine starts again after the
// landing, also while SkyDemonConnect doesn't answer, and as the route is
// saved again in flight, also where the avionics emptied their flight plan
// meanwhile, where the page says the aircraft landed, also with the next
// route saved, and the FIS shown while SkyDemonConnect starts again.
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
  const text = page.said("log");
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
          if (when === "taxiing in") {
            await pilot.park();
            await pilot.shutDown();
            assert.equal(page.said("log"), flown);
            pilot.startEngine();
            await pilot.stand(10);
            assert.equal(page.said("log"), flown);
          }
          if (when !== "down") {
            assert.match(page.said("statusBar"), /^No route for this flight/);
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
    assert.match(page.said("landedCard"), /^Landed at EDBB \| \d\d:\d\dZ/);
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
    assert.match(page.said("landedCard"), /^Landed at EDBB \| \d\d:\d\dZ/);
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
    const fis = () => /[\d.]+ [^|]*$/.exec(page.said("fisCard"));
    await world.run(60);
    assert.equal(fis()[0], "126.950 Muenchen Information");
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
      if (changed === null && fis()[0].startsWith("128.950")) {
        changed = s;
      }
    }
    assert.ok(changed > 60 && changed < 100, String(changed));
  }));
