// A diversion to the route's alternate, without a word to the avionics: it is
// the next point on the page Flight, whose fuel left there is what is left
// there, and the route from there the next one, as from the destination.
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

// The alternate, by its position, as the simulation has no names of it, as the
// next point, with its figures, and below them the destination's.
const DIVERTED =
  /^Next \S+ \S+ plan 3,000 ft (\S+) NM .* to go .* HDG \S+ \S+ \d\d:\d\dZ (\S+) L left (.* )?EDBB · .* L left/;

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
          const [, toGo, fuel] = said.match(DIVERTED) || assert.fail(said);
          const away = distanceNm(sim.position(), EDCC);
          assert.ok(Math.abs(Number(toGo) - away) < 0.6, said);
          const [alternate] = page.html("nextCard").split("sdc-alternate");
          assert.doesNotMatch(alternate, /sdc-(warn|low)/);
          shown.push(Number(fuel));
          if (changes && nm === 9.5) {
            pilot.deletePlan();
          }
        }
        await pilot.flyTo(EDCC);
        // Rolling out it is the next point still, until it is summed up.
        await pilot.approach();
        await world.run(2);
        assert.match(next(), /^Next N5012\.0 E00700\.0 plan 3,000 ft 0\.1 NM /);
        await pilot.taxi(40);
        assert.match(page.said("landed"), /^Landed at EDCC/);
        await pilot.park();
        const landed = sim.fuel() * 3.785411784;
        for (const fuel of shown) {
          assert.ok(Math.abs(fuel - landed) < 1, shown + " / " + landed);
        }
        // The route is flown, as at its destination.
        await pilot.shutDown();
        if (avionics) {
          const told = "EDAA-EDBB flown. Next: save a route in SkyDemon";
          world.avionics.mfd.told(told);
        }
        efb.status.told(
          "EDAA-EDBB flown. For the next flight, save its route in SkyDemon",
        );
        efb.status.never(/^No route for this flight/);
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
          const [, toGo, fuel] = said.match(DIVERTED) || assert.fail(said);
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

for (const avionics of ["G1000", "G3000", "G3X Touch"]) {
  test(
    "a diversion to the alternate put into the avionics' flight plan before the destination, " +
      avionics +
      ", where the sim has it a little nearer than SkyDemon: the fuel left there is counted straight there",
    () =>
      session({ avionics }, async (world) => {
        const { pilot, sim, skyDemon, efb } = world;
        const page = efb.open();
        const course = courseTo(EDBB, EDCC);
        const alternate = along(EDCC, course, 0.1);
        skyDemon.save(route(EDAA, EDBB, { performance, alternate }), {
          ago: 3600,
        });
        await pilot.prepare();
        await pilot.depart(EDBB);
        await pilot.flyTo(EDBB);
        pilot.addWaypoint(EDCC.facility.icao);
        world.avionics.activate("EDCC");

        const shown = [];
        for (let nm = 5.5; nm < 18; nm++) {
          await pilot.flyTo(along(EDBB, course, nm));
          const said = page.said("nextCard").replaceAll(" | ", " ");
          const [, toGo, fuel] = said.match(DIVERTED) || assert.fail(said);
          const away = distanceNm(sim.position(), alternate);
          assert.ok(Math.abs(Number(toGo) - away) < 0.6, said);
          shown.push(Number(fuel));
        }
        await pilot.arrive(EDCC);
        assert.match(page.said("landed"), /^Landed at EDCC/);
        const landed = sim.fuel() * 3.785411784;
        for (const fuel of shown) {
          assert.ok(Math.abs(fuel - landed) < 1, shown + " / " + landed);
        }
      }),
  );
}

for (const avionics of ["G1000", null]) {
  const aircraft = avionics || "without a route plugin";
  test(
    "the route from the alternate, saved on a diversion there, " +
      aircraft +
      ": it waits until the landing there, and is the next one then",
    () =>
      session({ avionics }, async (world) => {
        const { pilot, skyDemon, efb } = world;
        const page = efb.open();
        const logged = () => page.said("log").split(" ").slice(0, 3).join(" ");
        const loads = [{ name: "Fuel", fuel: true, amount: 100 }];
        const more = { performance, loads };
        skyDemon.save(
          route(EDAA, EDBB, Object.assign({ alternate: EDCC }, more)),
          { ago: 3600 },
        );
        await pilot.prepare();
        await pilot.depart(EDBB);
        await pilot.flyTo(EDBB);
        await pilot.flyTo(along(EDBB, courseTo(EDBB, EDCC), 8));
        skyDemon.save(route(EDCC, EDAA, more));
        await world.run(12);
        if (avionics) {
          pilot.answer("KEEP");
        } else {
          assert.match(efb.status.last, /^Next route ready: /);
        }
        const flies = () => {
          assert.equal(logged(), "Aa - Bb");
          assert.match(page.said("nextCard"), /^Next \| N5012\.0 E00700\.0 /);
          assert.equal(efb.flown(), null);
        };
        flies();
        await pilot.flyTo(EDCC);
        flies();
        await pilot.land();
        await pilot.taxi(40);
        assert.match(page.said("landed"), /^Landed at EDCC/);
        // Of the plan to the destination nothing is compared.
        assert.equal(efb.flown().planned, null);
        assert.ok(!page.shown("nextCard"));
        assert.equal(logged(), "Cc - Aa");
        assert.match(page.said("nextRouteCard"), /^Next: EDCC-EDAA /);
        await pilot.park();
        await pilot.shutDown();
        if (avionics) {
          pilot.answer("LOAD");
          await pilot.stand(20);
          const plan = world.avionics.flightPlan();
          assert.deepEqual(plan, ["EDCC", "VRP01", "EDAA"]);
        } else {
          assert.deepEqual(efb.sent, ["EDAA VRP01 EDBB", "EDCC VRP01 EDAA"]);
        }
      }),
  );
}

test("the landing at the alternate is asked for by no less than the aircraft weighs there, and is on the page all the way to it", () =>
  session({ avionics: null }, async (world) => {
    const { pilot, sim, skyDemon, skyDemonConnect, efb } = world;
    const asked = skyDemonConnect.distances();
    // As the fuel, 6 lb a gallon, is burnt.
    const weight = () => 880 + (sim.fuel() * 6) / 2.20462262;
    const weighs = () => pilot.set({ "TOTAL WEIGHT": weight() * 2.20462262 });
    const now = () => Array.from(efb.fields().now);
    skyDemon.save(route(EDAA, EDBB, { performance, alternate: EDCC }), {
      ago: 3600,
    });
    weighs();
    await pilot.prepare();
    await pilot.depart(EDBB);
    weighs();
    await pilot.flyTo(EDBB);
    assert.deepEqual(now(), [1, 2]);
    const course = courseTo(EDBB, EDCC);
    for (let nm = 2; nm < 18; nm++) {
      weighs();
      await pilot.flyTo(along(EDBB, course, nm));
      const there = nm > 6 ? now().shift() : 2;
      assert.equal(there, 2, nm + " NM on: " + now());
    }
    weighs();
    await pilot.flyTo(EDCC);
    const { kg } = asked[asked.length - 1].alternate;
    await pilot.land();
    assert.deepEqual(now(), []);
    assert.ok(kg >= weight(), kg + " kg, not " + weight());
    assert.ok(kg <= weight() + 11, kg + " kg, not " + weight());
  }));

test("a diversion that turns back to the destination, which is the next point again", () =>
  session({ avionics: "G1000" }, async (world) => {
    const { pilot, skyDemon, efb } = world;
    const page = efb.open();
    skyDemon.save(route(EDAA, EDBB, { performance, alternate: EDCC }), {
      ago: 3600,
    });
    await pilot.prepare();
    await pilot.depart(EDBB);
    await pilot.flyTo(EDBB);
    assert.match(page.said("nextCard"), /^Next \| EDBB /);
    await pilot.flyTo(along(EDBB, courseTo(EDBB, EDCC), 9));
    assert.match(page.said("nextCard"), /^Next \| N5012\.0 E00700\.0 /);
    await pilot.flyTo(along(EDBB, courseTo(EDBB, EDCC), 2));
    assert.match(page.said("nextCard"), /^Next \| EDBB /);
    assert.match(page.said("nextCard"), /Alternate \S+ \S+ \| · \| 18 NM on /);
    await pilot.arrive(EDBB);
    assert.match(page.said("landed"), /^Landed at EDBB/);
  }));

test("the start as the alternate, taken off elsewhere: the route changed in flight is the pilot log's at once", () =>
  session({ avionics: null, at: along(EDAA, 180, 8) }, async (world) => {
    const { pilot, skyDemon, efb } = world;
    const page = efb.open();
    skyDemon.save(route(EDAA, EDBB, { alternate: EDAA }), { ago: 3600 });
    await pilot.prepare();
    await pilot.depart(EDAA);
    pilot.tapSend();
    await world.run(12);
    assert.match(page.said("log"), /^Aa - Bb /);
    skyDemon.save(route(EDAA, EDCC, { alternate: EDAA }));
    await world.run(12);
    assert.match(page.said("log"), /^Aa - Cc /);
  }));

test("an approach to the destination by points on the alternate's side: they stay the next ones", () =>
  session({ avionics: "G1000" }, async (world) => {
    const { pilot, skyDemon, efb } = world;
    const page = efb.open();
    const out = courseTo(EDBB, EDCC);
    skyDemon.save(route(EDAA, EDBB, { performance, alternate: EDCC }), {
      ago: 3600,
    });
    await pilot.prepare();
    world.avionics.loadApproach("ILS 13", [
      Object.assign({ ident: "TAGIL" }, along(EDBB, out, 8)),
      Object.assign({ ident: "OSPAK" }, along(EDBB, out, 5)),
      Object.assign({ ident: "RW13" }, along(EDBB, out, 0.4)),
    ]);
    await pilot.depart(EDBB);
    await pilot.flyTo(along(EDAA, 90, 10));
    world.avionics.passes("VRP01");
    await pilot.flyTo(EDBB);
    world.avionics.passes("EDBB");
    // Each flown to a mile short of it, see Pilot.flyTo.
    const flies = async (nm, short, to) => {
      await pilot.flyTo(along(EDBB, out, nm + short));
      const said = page.said("nextCard");
      assert.match(said, new RegExp("^Next \\| " + to + " "), nm + ": " + said);
      assert.match(said, / 18 NM on /);
    };
    for (let nm = 3; nm <= 8; nm++) {
      await flies(nm, 1, "TAGIL");
    }
    world.avionics.passes("TAGIL");
    for (const nm of [7, 6]) {
      await flies(nm, -1, "OSPAK");
    }
    world.avionics.passes("OSPAK");
    // The runway is the destination on the page.
    await flies(3, -1, "EDBB");
  }));
