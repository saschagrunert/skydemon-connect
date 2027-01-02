// Which runway the wind favours at the destination, below its own METAR on
// the EFB app's page Flight, over a whole flight, and which one it is there
// with an approach loaded in the avionics, also at the alternate.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { session } = require("./world.js");
const { AIRPORTS, EDAA, EDBB, EDCC, airport, route } = require("./places.js");
const { along, courseTo } = require("./sim.js");

/**
 * A flight to EDBB, which has a grass runway 08/26, of true courses 84 and
 * 264, past a station abeam the route, EDYY, with the sim's metars.
 */
function landing(metars, scenario) {
  return session({}, async (world) => {
    const { sim } = world;
    sim.facilities = AIRPORTS.concat(
      airport("EDYY", "Yy", 50.05, 7.22, []),
    ).map(({ facility }) =>
      facility === EDBB.facility
        ? Object.assign({}, facility, {
            runways: [
              { designation: "8-26", direction: 84, length: 800, surface: 1 },
            ],
          })
        : facility,
    );
    sim.metars = metars;
    world.skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
    await world.pilot.prepare();
    await world.pilot.depart(EDBB);
    await scenario(world, world.efb.open());
  });
}

test("the runway the wind favours shows below the destination's own METAR on the way in, until the landing, and goes with its wind", () =>
  landing(
    {
      EDBB: "EDBB 121850Z 24010KT CAVOK Q1016",
      EDYY: "EDYY 121850Z 08020KT CAVOK Q1016",
    },
    async ({ pilot, sim, efb }, page) => {
      const favours =
        " | 24010KT | CAVOK | Q1016 | 121850Z | " +
        "Wind favours RWY 26: | 9 | 4 | kt | , 800 m grass";
      Object.assign(sim.vars, {
        "AMBIENT WIND DIRECTION": 250,
        "AMBIENT WIND VELOCITY": 12,
      });
      // Nearer the departure it isn't the destination's yet.
      await pilot.flyTo(along(EDAA, 90, 6));
      assert.doesNotMatch(page.said("metarCard"), /RWY/);
      efb.log.never("runway for the wind");
      await pilot.flyTo(along(EDAA, 90, 8.5));
      const there = "METAR Bb airfield (EDBB)" + favours;
      // And there how far the altimeter is off its QNH, until it is set.
      assert.equal(
        page.said("metarCard"),
        there + " | Altimeter 1013 · EDBB 1016: reads 80 ft low",
      );
      pilot.set({ "KOHLSMAN SETTING MB:1": 1016 });
      await pilot.world.run(2);
      assert.equal(page.said("metarCard"), there);

      // Gone with a variable one.
      sim.metars.EDBB = "EDBB 121920Z VRB10KT CAVOK Q1016";
      await pilot.world.run(70);
      assert.match(page.said("metarCard"), /VRB10KT \| CAVOK \| Q1016/);
      assert.doesNotMatch(page.said("metarCard"), /RWY/);
      sim.metars.EDBB = "EDBB 121850Z 24010KT CAVOK Q1016";
      await pilot.world.run(70);
      await pilot.flyTo(EDBB);
      assert.equal(page.said("metarCard"), there);

      // Logged as it changed, and once more below 500 ft, however often it
      // goes there, on each way in.
      const logged = "runway for the wind: METAR EDBB 121850Z 24010KT CAVOK ";
      sim.vars["PLANE ALT ABOVE GROUND"] = 600;
      await pilot.world.run(20);
      assert.equal(efb.log.count(logged), 3);
      await pilot.flyTo(EDAA);
      await pilot.flyTo(EDBB);
      assert.equal(efb.log.count(logged), 5);
      efb.log.told(
        /Q1016; at the aircraft, 490 ft above the ground, 250° true, 12 kt; the runways counted, true: 08 84° 800 m, surface 1; 26 264° 800 m, surface 1; favours RWY 26, kt ahead 9, from the right -4/,
      );
      await pilot.land();
      assert.doesNotMatch(page.said("metarCard"), /RWY/);
    },
  ));

test("no runway shows by another station's METAR", () =>
  landing(
    {
      EDBB: "EDYY 121850Z 24010KT CAVOK Q1016",
      EDYY: "EDYY 121850Z 24010KT CAVOK Q1016",
    },
    async ({ pilot, efb }, page) => {
      await pilot.flyTo(along(EDAA, 90, 11));
      assert.match(page.said("metarCard"), /Yy airfield \(EDYY\)/);
      assert.doesNotMatch(page.said("metarCard"), /RWY/);
      efb.log.never("runway for the wind");
    },
  ));

// Another runway of EDCC's, and the points of an approach at an airport.
const RUNWAYS = [
  [EDBB, "8-26", 84],
  [EDCC, "16-34", 160],
];
const final = (at, course) => [
  Object.assign({ ident: "TAGIL" }, along(at, course + 180, 6)),
  Object.assign({ ident: "OSPAK", fix: true }, along(at, course + 180, 3)),
  Object.assign({ ident: "RW" }, along(at, course + 180, 0.4)),
];
const RNAV = 10;

// Long enough for the plugin to tell of a change, the app to hear it, and to
// have asked for the distances again.
const HEARD_S = 25;

/**
 * A flight to 5 NM short of EDBB, whose runway is 08/26, the alternate EDCC,
 * with runway 16/34, an aircraft with figures and metars: scenario gets the
 * world, its page and says, what that says of the runways about to be used.
 * runways are EDBB's instead.
 */
function arriving(metars, avionics, scenario, runways = null) {
  return session({ avionics }, async (world) => {
    const { sim, efb, pilot } = world;
    sim.facilities = AIRPORTS.concat(
      airport("EDYY", "Yy", 50.05, 7.22, []),
    ).map(({ facility }) => {
      const [, designation, direction] =
        RUNWAYS.find(([{ code }]) => facility.icao.includes(code)) || [];
      const runway = { designation, direction, length: 800, surface: 4 };
      const own = runways && facility === EDBB.facility ? runways : null;
      return Object.assign({}, facility, {
        runways: own || (designation ? [runway] : []),
      });
    });
    sim.metars = metars;
    world.skyDemonConnect.distances();
    const page = efb.open();
    world.skyDemon.save(route(EDAA, EDBB, { alternate: EDCC }), { ago: 3600 });
    await pilot.prepare();
    pilot.set({ "TOTAL WEIGHT": 2000 });
    await pilot.depart(EDBB);
    await pilot.flyTo(along(EDAA, 90, 8.5));
    // Each field with its runway, why it is that one, and what is said of it.
    const says = () => {
      const { rows, now } = efb.fields();
      return Array.from(now, (i) => {
        const { sums, loaded, against } = rows[i];
        const why = loaded ? "approach" : sums.why;
        return [sums.ends[0].name, why, against].filter(Boolean).join(" ");
      });
    };
    await scenario(world, page, says);
  });
}
const WEST = "121850Z 26010KT CAVOK Q1016";
const METARS = { EDBB: "EDBB " + WEST, EDCC: "EDCC 121850Z 16008KT Q1015" };

for (const avionics of ["G1000", "G3000", "G3X Touch"]) {
  test(
    "with a " +
      avionics +
      ", the landing's runway is the approach's, with its tailwind in amber, follows another one, and is the wind's again with a circling one",
    () =>
      arriving(METARS, avionics, async (world, page, says) => {
        const { pilot, avionics: unit, efb } = world;
        const metar = " | METAR | 26010KT | CAVOK | Q1016 | 121850Z";
        const loads = async (name, course) => {
          unit.loadApproach(name, final(EDBB, course), { type: RNAV });
          await world.run(HEARD_S);
        };
        assert.deepEqual(says(), ["26 wind", "16 wind"]);
        // One METAR, with the landing, and the runway once.
        assert.ok(page.said("fieldNow").includes(metar));
        assert.equal(page.said("fieldNow").split("METAR").length, 2);
        assert.ok(!page.shown("metarCard"));
        assert.doesNotMatch(page.said("fieldNow"), /Wind favours|Tailwind/);

        await loads("RNAV 08", 84);
        const tail = "Tailwind: the wind favours 26";
        assert.deepEqual(says(), ["08 approach " + tail, "16 wind"]);
        assert.ok(page.said("fieldNow").includes(" | " + tail));
        await loads("RNAV 26", 264);
        assert.deepEqual(says(), ["26 approach", "16 wind"]);
        await loads("RNAV 08", 84);
        await loads("VOR A", 84);
        assert.deepEqual(says(), ["26 wind", "16 wind"]);
        // One of a runway the sim's airport doesn't have.
        await loads("RNAV 36", 0);
        assert.deepEqual(says(), ["26 wind", "16 wind"]);
        await loads("RNAV 08", 84);
        assert.equal(says()[0], "08 approach " + tail);
        await pilot.arrive(EDBB);
        assert.match(page.said("landed"), /^Landed at EDBB/);
        // Down there, the METAR alone.
        assert.ok(!page.shown("fieldNow"));
        assert.equal(
          page.said("metarCard"),
          "METAR Bb airfield (EDBB) | 26010KT | CAVOK | Q1016 | 121850Z",
        );
        assert.equal(efb.fields().rows[1].sums.ends[0].name, "08");
      }),
  );
}

for (const avionics of ["G1000", "G3X Touch"]) {
  test(
    "with a " +
      avionics +
      ", of parallel runways the landing's is the approach's own, by its letter, and none closed, on water or of another airport's approach",
    () => {
      const strip = (designation, length, more) => {
        const direction = parseInt(designation, 10) * 10;
        return { designation, direction, length, surface: 4, ...more };
      };
      const sides = (primary, secondary) => ({
        designatorCharPrimary: primary,
        designatorCharSecondary: secondary,
      });
      const runways = [
        strip("8-26", 800, sides(1, 2)),
        strip("8-26", 2600, sides(3, 3)),
        strip("8-26", 1500, sides(2, 1)),
        strip("9-27", 900, { primaryClosed: true }),
        strip("3-21", 3000, { surface: 2 }),
      ];
      const scenario = async (world, _, says) => {
        const { avionics: unit, efb } = world;
        const lengths = { "08L": 800, "08C": 2600, "26L": 1500, 27: 900 };
        for (const [name, at] of [
          ["08L", EDBB],
          ["08C", EDBB],
          ["26L", EDBB],
          ["27", EDBB],
          // Not told by its letter, closed, on water, and elsewhere.
          ["08", EDBB],
          ["09", EDBB],
          ["21", EDBB],
          ["08L", EDAA],
          ["34", EDCC],
        ]) {
          const by = { type: RNAV, airport: at };
          const course = parseInt(name, 10) * 10;
          unit.loadApproach("RNAV " + name, final(at, course), by);
          await world.run(HEARD_S);
          const { rows } = efb.fields();
          const [end] = rows[1].sums.ends;
          const known = at === EDBB && lengths[name];
          assert.equal(rows[1].loaded, !!known, name);
          assert.equal(rows[1].sums.why, known ? "planned" : "wind", name);
          assert.deepEqual(
            [end.name, end.lengthM],
            known ? [name, known] : ["26R", 800],
          );
        }
        // The alternate's, whose approach that is.
        assert.match(says().join(), /34 approach/);
      };
      return arriving(METARS, avionics, scenario, runways);
    },
  );
}

test("with a G1000, the avionics' own visual approach gives the runway too, without a card of its own", () =>
  arriving(METARS, "G1000", async (world, page, says) => {
    world.avionics.loadApproach("VISUAL 08", final(EDBB, 84), { visual: "8" });
    await world.run(HEARD_S);
    assert.match(says()[0], /^08 approach Tailwind/);
    assert.ok(!page.shown("approachCard"));
  }));

test("without a route plugin, the landing's runway is the wind's, and without any METAR the first, with none on the page", async () => {
  await arriving(METARS, null, async (_, page, says) => {
    assert.deepEqual(says(), ["26 wind", "16 wind"]);
    assert.match(page.said("fieldNow"), /METAR/);
  });
  await arriving({}, null, async (_, page, says) => {
    assert.deepEqual(says(), ["08", "16"]);
    assert.doesNotMatch(page.said("fieldNow"), /METAR/);
    assert.ok(!page.shown("metarCard"));
  });
});

test("without a METAR for the destination, the one nearest it is with the landing, named", () => {
  const near = { EDYY: "EDYY " + WEST };
  return arriving(near, "G1000", async (_, page, says) => {
    assert.deepEqual(says(), ["26 wind", "34 wind"]);
    assert.match(
      page.said("fieldNow"),
      / \| METAR EDYY, \d\.\d NM \| 26010KT \| CAVOK \| Q1016 \| 121850Z/,
    );
  });
});

for (const avionics of ["G1000", null]) {
  test(
    "on a diversion, " +
      (avionics ? "with a " + avionics : "without a route plugin") +
      ", the alternate's row in the pilot log is the one flown to, and its approach, METAR and landing are those shown",
    () =>
      arriving(METARS, avionics, async (world, page, says) => {
        const { pilot, avionics: unit } = world;
        const course = courseTo(EDBB, EDCC);
        const rows = (cls) =>
          [
            ...page
              .html("log")
              .matchAll(/<tr class="([^"]*)" data-point="(\d)"/g),
          ]
            .filter(([, classes]) => classes.split(" ").includes(cls))
            .map(([, , point]) => point);
        await pilot.flyTo(EDBB);
        assert.deepEqual(rows("sdc-active"), ["2"]);
        await pilot.flyTo(along(EDBB, course, 7));
        assert.deepEqual(rows("sdc-active"), ["3"]);
        assert.deepEqual(rows("sdc-passed"), ["2"]);
        // Its name, when, how long to go and the fuel left there.
        assert.match(
          page.said("log").split("Alternate")[1],
          /^ \| 3,000 \| 31\d \| 1\d \| \d\d:\d\dZ \| \d+:\d\d min \| \d+\.\d \| /,
        );
        assert.equal(says()[0], "16 wind");
        const own = "METAR | 16008KT | Q1015 | 121850Z";
        assert.ok(page.said("fieldNow").includes(own));
        assert.equal(page.said("fieldNow").split("METAR").length, 2);
        if (unit) {
          const by = { type: RNAV, airport: EDCC };
          unit.loadApproach("RNAV 34", final(EDCC, 340), by);
          await world.run(HEARD_S);
          assert.equal(says()[0], "34 approach Tailwind: the wind favours 16");
          // The avionics' flight plan ends there then, and so the log.
          assert.match(
            page.said("log"),
            /Approach \| RNAV 34 \| .* EDCC \| 340/,
          );
          assert.ok(page.said("fieldNow").includes(own));
        }
        await pilot.arrive(EDCC);
        assert.match(page.said("landed"), /^Landed at EDCC/);
        // Its row has the landing now, not how long to go, and its frequency
        // is above all, see TaxiIn.
        const landed =
          / (Alternate \| 3,000|EDCC) \| \d+ \| \d+ \| \d\d:\d\dZ \| [AT][vo]/;
        assert.match(page.said("log"), landed);
        assert.match(page.said("taxiIn"), /RADIO 123\.650/);
        const metar = "METAR Cc airfield (EDCC)";
        assert.equal(
          page.said("metarCard"),
          metar + " | 16008KT | Q1015 | 121850Z",
        );
        // For the next flight from there, not that of the route's start.
        await pilot.stopEngine();
        await world.run(400);
        await pilot.startEngine();
        await world.run(60);
        assert.ok(page.said("metarCard").startsWith(metar));
      }),
  );
}

test("with a G1000, a Direct-To to the alternate: the pilot log ends there, and its METAR, landing and frequency are those shown", () =>
  arriving(METARS, "G1000", async (world, page, says) => {
    const { pilot, avionics: unit } = world;
    const course = courseTo(EDBB, EDCC);
    unit.directTo("EDCC");
    await world.run(HEARD_S);
    for (const nm of [5, 9]) {
      const [end] = page.said("log").split("Avionics'").slice(0, 1);
      assert.match(end, / \| EDCC \| 360 \| 12 \| .* min \| [\d.]+ \| /);
      assert.match(page.said("calls"), /^EDCC \| .*RADIO 123\.650/);
      // Once, not in a row of its own as well.
      assert.doesNotMatch(end, /Alternate/);
      assert.match(page.said("nextCard"), /^Next \| EDCC \| /);
      assert.deepEqual(says(), ["16 wind", "26 wind"]);
      const own = "METAR | 16008KT | Q1015 | 121850Z";
      assert.ok(page.said("fieldNow").includes(own));
      await pilot.flyTo(along(EDBB, course, nm));
    }
    await pilot.arrive(EDCC);
    assert.match(page.said("metarCard"), /^METAR Cc airfield \(EDCC\) \| /);
  }));
