// The next VOR along the way, on NAV1's standby in flight once the one before
// it was passed or NAV1 flipped to it: also one of SimBrief's STAR or of the
// avionics' flight plan, which SkyDemon's route lacks. By the one of the route
// plugin and the EFB app that sets up the cockpit.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { simFac } = require("../jstest/efb-helpers.js");
const { session } = require("./world.js");
const { EDAA, EDBB, EDCC, route } = require("./places.js");
const { along, courseTo } = require("./sim.js");

const NAV1 = "NAV ACTIVE FREQUENCY:1";
const STBY = "NAV STANDBY FREQUENCY:1";
const NAV2 = "NAV ACTIVE FREQUENCY:2";
const COURSE = "NAV OBS:1";
const CDI = "GPS DRIVES NAV1";
const STBY_KEY = "K:NAV1_STBY_SET_HZ";
const TOLD = /^(The \S+: )?Next VOR: /;
// Longer than NAV1 has to stay, the poll and the read back.
const SET_S = 20;

const vor = (ident, freqMHz, nm) => {
  const at = along(EDAA, 90, nm);
  const fac = simFac("V", ident, at.lat, at.lon);
  // Its value holds its string, as a user waypoint's, see garmin.js.
  const icaoStruct = { id: ident, v1: fac.icao };
  return Object.assign(fac, { icaoStruct, ident, freqMHz });
};
// 3 NM apart out of EDAA, the last of them short of EDBB.
const [AAA, BBB, CCC, DDD] = [
  vor("AAA", 113.2, 2.5),
  vor("BBB", 114.3, 5),
  vor("CCC", 115.4, 7.5),
  vor("DDD", 109.2, 11),
];
// The route's last point, where the STAR begins, and the STAR's own.
const VOLAR = Object.assign({ ident: "VOLAR" }, along(EDAA, 90, 8.5));
const LIMAB = Object.assign({ ident: "LIMAB" }, along(EDAA, 90, 9.5));

const radio = ({ lat, lon }) => ({ lat, lon, type: "RadioAid" });
const own = ({ lat, lon }) => ({ lat, lon, type: "ReportingPoint" });

/** The route from EDAA to EDBB by points, with more. */
function by(points, more = {}) {
  const r = route(EDAA, EDBB, more);
  return Object.assign(r, {
    points: [r.points[0], ...points, r.points[r.points.length - 1]],
  });
}

/** What SkyDemonConnect tells of a STAR of SimBrief's by points. */
const star = (points) => ({
  star: "VOLAR2B",
  via: "VOLAR",
  arrivalRunway: "09",
  starPoints: points
    .map((p) => `.${p.ident}_${p.lat.toFixed(4)}_${p.lon.toFixed(4)}`)
    .join("~"),
});

/** What a flight of world has of the NAV radios, and who tells of them. */
function seen(world) {
  const { pilot, cockpit, avionics: unit, sim } = world;
  sim.facilities.push(AAA, BBB, CCC, DDD);
  const nav = () => [cockpit.read(NAV1), cockpit.read(STBY)];
  const app = () => world.efb.notifications;
  const tells = () => (unit ? unit.mfd : app());
  return {
    nav,
    // Tells the next VOR, as the EFB app and the MFD have it.
    told: (line, short) => tells().told("Next VOR: " + (unit ? short : line)),
    never: () => {
      tells().toldNoMore(TOLD);
      if (unit) {
        app().never(TOLD);
      }
    },
    sets: () => cockpit.keys.filter(([key]) => key === STBY_KEY).length,
    flip: () => {
      const [active, standby] = nav();
      pilot.set({ [NAV1]: standby, [STBY]: active });
    },
    // The avionics, or the GPS, go on to the point next after prev.
    passes: (prev, next) =>
      unit
        ? unit.passes(prev)
        : pilot.set({ "GPS WP PREV ID": prev, "GPS WP NEXT ID": next }),
  };
}

/** The lines on a VOR not set, of the one that sets up the cockpit. */
const logged = (world) =>
  world.logs
    .get(world.avionics ? world.avionics.name : "EFB")
    .texts.map((e) => e.text)
    .filter((l) => /Next VOR: not/.test(l));

for (const avionics of ["G1000", "G3000", "G3X Touch", null]) {
  const whose = avionics ? "with a " + avionics : "without a route plugin";
  const STAR = [VOLAR, LIMAB, DDD];

  // The G3X Touch loads no STAR: its route has the VOR itself.
  test(
    whose +
      ", a route over one VOR and a STAR over another: that comes on standby once the first is passed, once",
    () =>
      session({ avionics }, async (world) => {
        const { pilot, skyDemon, cockpit, avionics: unit } = world;
        const s = seen(world);
        const loads = avionics && avionics !== "G3X Touch";
        skyDemon.save(
          by(
            [radio(BBB), own(VOLAR)].concat(
              avionics === "G3X Touch" ? radio(DDD) : [],
            ),
            avionics ? {} : { procedures: star(STAR) },
          ),
          { ago: 3600 },
        );
        pilot.set({ [STBY]: 116.5, [NAV2]: 117.5 });
        await pilot.prepare();
        if (loads) {
          unit.loadProcedure(
            "arrival",
            { name: "VOLAR2B", fix: "VOLAR", runway: "09" },
            [LIMAB, Object.assign({ vor: true }, DDD)],
          );
        }
        const before = s.nav();
        assert.equal(before[0], 114.3);
        const sets = s.sets();
        await pilot.depart(EDBB);
        await pilot.flyTo(along(EDAA, 90, 4.5));
        assert.deepEqual(s.nav(), before);
        if (avionics === "G3X Touch") {
          // The route's second, by the set-up.
          assert.deepEqual(before, [114.3, 109.2]);
          s.never();
          return;
        }

        s.passes("BBB", "VRP01");
        await pilot.flyTo(along(EDAA, 90, 5.7));
        assert.deepEqual(s.nav(), [114.3, 109.2]);
        s.told("NAV1 standby 109.20 DDD", "STBY DDD 109.20");
        s.flip();
        await pilot.flyTo(VOLAR);
        s.passes(avionics ? "VRP01" : "VOLAR", "LIMAB");
        await pilot.flyTo(LIMAB);
        s.passes("LIMAB", "DDD");
        await pilot.arrive(EDBB);
        assert.deepEqual(s.nav(), [109.2, 114.3]);
        assert.equal(cockpit.read(NAV2), 117.5);
        assert.equal(s.sets() - sets, 1);
        s.never();
      }),
  );
}

for (const avionics of ["G1000", null]) {
  const whose = avionics ? "with a G1000" : "without a route plugin";
  const all = [radio(AAA), radio(BBB), radio(CCC), radio(DDD)];

  /** A flight by the four VORs, 1 NM out, the set-up's three tuned. */
  const byAll = async (world, more = {}) => {
    const { pilot, skyDemon, cockpit } = world;
    const s = seen(world);
    skyDemon.save(by(all, more), { ago: 3600 });
    await pilot.prepare();
    assert.deepEqual(s.nav(), [113.2, 114.3]);
    assert.equal(cockpit.read(NAV2), 114.3);
    await pilot.depart(EDBB);
    return s;
  };
  /** On past the VOR prev, to nm NM out, on the way to next. */
  const past = async ({ pilot }, s, prev, next, nm) => {
    s.passes(prev, next);
    await pilot.flyTo(along(EDAA, 90, nm));
  };

  test(
    whose +
      ", a route by four VORs: the fourth comes once the third is passed or flipped to, not while a radio has the next",
    () =>
      session({ avionics }, async (world) => {
        const s = await byAll(world);
        const sets = s.sets();
        await past(world, s, "AAA", "BBB", 4);
        // BBB is on both, CCC on NAV2's standby.
        assert.deepEqual(s.nav(), [113.2, 114.3]);
        s.flip();
        await past(world, s, "BBB", "CCC", 6.5);
        assert.deepEqual(s.nav(), [114.3, 113.2]);
        s.never();
        // The pilot tunes CCC on NAV1 himself.
        world.pilot.set({ [NAV1]: 115.4, [STBY]: 114.3 });
        await world.run(5);
        assert.deepEqual(s.nav(), [115.4, 114.3]);
        await world.run(SET_S - 5);
        assert.deepEqual(s.nav(), [115.4, 109.2]);
        s.told("NAV1 standby 109.20 DDD", "STBY DDD 109.20");
        await past(world, s, "CCC", "DDD", 9);
        await world.pilot.arrive(EDBB);
        assert.equal(s.sets() - sets, 1);
        s.never();
      }),
  );

  test(
    whose +
      ", a standby the pilot tuned or with a localizer stays, and the VOR comes once it is free",
    () =>
      session({ avionics }, async (world) => {
        const { pilot } = world;
        const s = await byAll(world);
        pilot.set({ [STBY]: 116.9 });
        await past(world, s, "AAA", "BBB", 4);
        await past(world, s, "BBB", "CCC", 6.5);
        await past(world, s, "CCC", "DDD", 8);
        assert.deepEqual(s.nav(), [113.2, 116.9]);
        const pilots = logged(world).filter((l) => /is the pilot's$/.test(l));
        assert.deepEqual(pilots, [
          "cockpit set-up: Next VOR: not 109.20 DDD: NAV1 standby 116.90 is the pilot's",
        ]);
        // Flipped to, its former active is free.
        s.flip();
        await world.run(SET_S);
        assert.deepEqual(s.nav(), [116.9, 109.2]);
        s.told("NAV1 standby 109.20 DDD", "STBY DDD 109.20");
        s.never();
      }),
  );

  test(
    whose + ", a localizer on standby, as avionics tune one, stays there",
    () =>
      session({ avionics }, async (world) => {
        const s = await byAll(world);
        const { pilot } = world;
        await past(world, s, "AAA", "BBB", 4);
        await past(world, s, "BBB", "CCC", 6.5);
        pilot.set({ [STBY]: 110.3 });
        await past(world, s, "CCC", "DDD", 8);
        assert.deepEqual(s.nav(), [113.2, 110.3]);
        s.flip();
        await world.run(SET_S);
        // Nor beside one on active: that is the approach.
        assert.deepEqual(s.nav(), [110.3, 113.2]);
        s.never();
      }),
  );

  test(
    whose +
      ", an aircraft whose NAV1 takes none: told once, and with the switch off nothing",
    () =>
      session({ avionics }, async (world) => {
        const s = await byAll(world);
        const { server } = world;
        for (const log of world.logs.values()) {
          log.mayError(/Next VOR: .* not taken/);
        }
        // Its radio keeps its own.
        Object.defineProperty(world.sim.vars, STBY, {
          configurable: true,
          get: () => 114.3,
          set: () => {},
        });
        server.cockpitNext = false;
        await past(world, s, "AAA", "BBB", 4);
        await past(world, s, "BBB", "CCC", 6.5);
        await past(world, s, "CCC", "DDD", 7.8);
        await world.run(SET_S);
        s.never();
        server.cockpitNext = true;
        await world.run(SET_S);
        s.told(
          "NAV1 standby 109.20 DDD not taken by this aircraft",
          "DDD 109.20; not taken: NAV1 STBY",
        );
        await world.run(SET_S);
        s.never();
      }),
  );

  test(
    whose +
      ", a route with another VOR saved in flight: that one, and not twice",
    () =>
      session({ avionics }, async (world) => {
        const { pilot, skyDemon } = world;
        const s = seen(world);
        pilot.set({ [STBY]: 116.5 });
        skyDemon.save(by([radio(AAA), own(VOLAR)]), { ago: 3600 });
        await pilot.prepare();
        await pilot.depart(EDBB);
        await past(world, s, "AAA", "VRP01", 4);
        await world.run(SET_S);
        s.never();
        skyDemon.save(by([radio(AAA), own(VOLAR), radio(DDD)]));
        await world.run(12);
        if (avionics) {
          pilot.answer("LOAD");
          await world.run(5);
        }
        await past(world, s, "AAA", "VRP01", 5.5);
        await world.run(SET_S);
        assert.equal(s.nav()[1], 109.2);
        s.told("NAV1 standby 109.20 DDD", "STBY DDD 109.20");
        pilot.set({ [STBY]: 112.1 });
        await world.run(60);
        assert.equal(s.nav()[1], 112.1);
        s.never();
      }),
  );

  test(whose + ", circuits: nothing on NAV1's standby", () =>
    session({ avionics }, async (world) => {
      const { pilot, skyDemon } = world;
      const s = seen(world);
      skyDemon.save(route(EDAA, EDAA), { ago: 3600 });
      pilot.set({ [STBY]: 116.5 });
      await pilot.prepare();
      await pilot.depart(EDCC);
      await pilot.flyTo(along(EDAA, 45, 4));
      await pilot.flyTo(EDAA);
      await pilot.touchAndGo();
      await pilot.flyTo(along(EDAA, 45, 3));
      assert.equal(s.nav()[1], 116.5);
      assert.equal(s.sets(), 0);
      s.never();
    }),
  );

  test(whose + ", an aircraft without a NAV1: nothing is set nor told", () =>
    session({ avionics }, async (world) => {
      const { pilot, skyDemon } = world;
      const s = seen(world);
      pilot.set({ "NAV AVAILABLE:1": 0 });
      skyDemon.save(by(all), { ago: 3600 });
      await pilot.prepare();
      await pilot.depart(EDBB);
      await past(world, s, "AAA", "BBB", 4);
      await past(world, s, "BBB", "CCC", 6.5);
      await past(world, s, "CCC", "DDD", 9);
      assert.equal(s.sets(), 0);
      s.never();
    }),
  );
}

/** On the route by the four VORs, just airborne. */
async function onTheWay(world) {
  const { pilot, skyDemon } = world;
  const s = seen(world);
  skyDemon.save(by([radio(AAA), radio(BBB), radio(CCC), radio(DDD)]), {
    ago: 3600,
  });
  await pilot.prepare();
  await pilot.depart(EDBB);
  return s;
}

test("with a G1000, a Direct-To past VORs: the one it goes to comes, not those left out", () =>
  session({}, async (world) => {
    const s = await onTheWay(world);
    world.avionics.directTo("DDD");
    await world.pilot.flyTo(along(EDAA, 90, 4));
    assert.deepEqual(s.nav(), [113.2, 109.2]);
    s.told("", "STBY DDD 109.20");
    await world.pilot.flyTo(along(EDAA, 90, 8));
    s.never();
  }));

test("with a G1000, a Direct-To off the flight plan: its VOR comes, and none after it, as the avionics fly on to none", () =>
  session({}, async (world) => {
    const s = await onTheWay(world);
    world.sim.facilities.push(vor("OFF", 117.1, 8));
    for (const past of ["AAA", "BBB", "CCC"]) {
      s.passes(past);
    }
    world.avionics.directTo("OFF");
    await world.pilot.flyTo(along(EDAA, 90, 4));
    assert.deepEqual(s.nav(), [113.2, 117.1]);
    s.told("", "STBY OFF 117.10");
    s.flip();
    await world.pilot.flyTo(along(EDAA, 90, 6));
    assert.deepEqual(s.nav(), [117.1, 113.2]);
    s.never();
  }));

test("with a G1000, an approach loaded: NAV1's standby is the avionics', no VOR comes", () =>
  session({}, async (world) => {
    const s = await onTheWay(world);
    world.avionics.loadApproach("ILS 09", [
      Object.assign({ ident: "OSPAK" }, along(EDAA, 90, 12)),
      Object.assign({ ident: "RW09" }, along(EDBB, 270, 0.3)),
    ]);
    world.avionics.activate("DDD");
    await world.pilot.flyTo(along(EDAA, 90, 8));
    assert.deepEqual(s.nav(), [113.2, 114.3]);
    s.never();
  }));

test("without a route plugin, the CDI on a VOR of the STAR: NAV1's course is the pilot log's leg to it", () =>
  session({ avionics: null }, async (world) => {
    const { pilot, skyDemon, cockpit } = world;
    const s = seen(world);
    // North of the straight line, for a course of its own.
    const north = Object.assign({}, LIMAB, along(LIMAB, 0, 1.5));
    skyDemon.save(
      by([radio(BBB), own(VOLAR)], { procedures: star([VOLAR, north, DDD]) }),
      { ago: 3600 },
    );
    pilot.set({ [CDI]: 1 });
    await pilot.prepare();
    // The GPS on the leg from from to to.
    const leg = (from, to) =>
      pilot.set({
        "GPS WP PREV ID": from.ident,
        "GPS WP PREV LAT": from.lat,
        "GPS WP PREV LON": from.lon,
        "GPS WP NEXT ID": to.ident,
        "GPS WP NEXT LAT": to.lat,
        "GPS WP NEXT LON": to.lon,
        "GPS WP DESIRED TRACK": courseTo(from, to) - 3,
      });
    const course = (from, to) => Math.round(courseTo(from, to) - 3);
    leg(Object.assign({ ident: "EDAA" }, EDAA), BBB);
    await pilot.depart(EDBB);
    await pilot.flyTo(along(EDAA, 90, 4.5));
    leg(BBB, VOLAR);
    await pilot.flyTo(along(EDAA, 90, 6.5));
    assert.deepEqual(s.nav(), [114.3, 109.2]);
    s.flip();
    await pilot.flyTo(along(VOLAR, 90, 0.5));
    leg(VOLAR, north);
    await pilot.flyTo(along(north, 34, 1));
    assert.equal(cockpit.read(COURSE), course(VOLAR, north));
    pilot.set({ [CDI]: 0 });
    await world.run(5);
    assert.equal(cockpit.read(COURSE), course(north, DDD));
  }));

test("without a route plugin, the app started in flight: a standby there is the pilot's until NAV1 is flipped", () =>
  session({ avionics: null }, async (world) => {
    const { pilot, skyDemon } = world;
    const s = seen(world);
    skyDemon.save(by([radio(AAA), own(VOLAR), radio(DDD)]), { ago: 3600 });
    pilot.set({ [STBY]: 116.5 });
    await pilot.prepare();
    // The set-up put DDD there: the pilot tunes others.
    pilot.set({ [STBY]: 116.5, [NAV2]: 117.5 });
    await pilot.depart(EDBB);
    s.passes("AAA", "VRP01");
    await pilot.flyTo(along(EDAA, 90, 4));
    world.reloadEfb();
    await world.run(40);
    assert.deepEqual(s.nav(), [113.2, 116.5]);
    s.never();
    s.flip();
    await world.run(SET_S);
    assert.deepEqual(s.nav(), [116.5, 109.2]);
    s.told("NAV1 standby 109.20 DDD", "");
    s.never();
  }));

test("without a route plugin, IFR over the VORs of a SID, the route and a STAR to an ILS, and the flight back after a stop", () =>
  session({ avionics: null }, async (world) => {
    const { pilot, skyDemon } = world;
    const s = seen(world);
    const sid = {
      sid: "BBB1A",
      sidTo: "BBB",
      runway: "09",
      sidPoints: star([AAA, BBB]).starPoints,
    };
    const procedures = { ...sid, ...star([VOLAR, LIMAB, DDD]) };
    skyDemon.save(by([radio(BBB), own(VOLAR)], { procedures }), { ago: 3600 });
    pilot.set({ [STBY]: 116.5, [NAV2]: 117.5 });
    await pilot.prepare();
    // The set-up has the route's alone, the SID's comes once in the air.
    assert.deepEqual(s.nav(), [114.3, 116.5]);
    s.passes("EDAA", "AAA");
    await pilot.depart(EDBB);
    await world.run(SET_S);
    assert.deepEqual(s.nav(), [114.3, 113.2]);
    s.told("NAV1 standby 113.20 AAA", "");
    // Its flip leaves the one after it on standby.
    s.flip();
    await pilot.flyTo(along(EDAA, 90, 3.2));
    s.passes("AAA", "BBB");
    await world.run(SET_S);
    assert.deepEqual(s.nav(), [113.2, 114.3]);
    s.flip();
    await pilot.flyTo(along(EDAA, 90, 5.7));
    s.passes("BBB", "VOLAR");
    await world.run(SET_S);
    assert.deepEqual(s.nav(), [114.3, 109.2]);
    s.told("NAV1 standby 109.20 DDD", "");
    // Then the ILS, by hand.
    s.flip();
    pilot.set({ [STBY]: 110.3 });
    await pilot.flyTo(LIMAB);
    s.passes("LIMAB", "DDD");
    s.flip();
    await pilot.arrive(EDBB);
    assert.deepEqual(s.nav(), [110.3, 109.2]);
    s.never();

    // Back over CCC, with AAA of the STAR, tuned in the flight before too.
    await pilot.shutDown(300);
    const back = route(EDBB, EDAA, {
      procedures: star([Object.assign({}, VOLAR, along(EDAA, 90, 6)), AAA]),
    });
    const [from, to] = [back.points[0], back.points[back.points.length - 1]];
    back.points = [from, radio(CCC), own(along(EDAA, 90, 6)), to];
    skyDemon.save(back);
    pilot.set({ [NAV2]: 117.5 });
    await pilot.prepare();
    assert.deepEqual(s.nav(), [115.4, 109.2]);
    s.passes("EDBB", "CCC");
    await pilot.depart(EDAA);
    await pilot.flyTo(along(EDAA, 90, 6.8));
    s.passes("CCC", "VOLAR");
    await world.run(SET_S);
    assert.deepEqual(s.nav(), [115.4, 113.2]);
    s.told("NAV1 standby 113.20 AAA", "");
    s.never();
  }));
