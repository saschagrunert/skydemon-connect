// The EFB app's pilot log over flights whose flight plan the pilot changes
// in the avionics: an approach loaded, a Direct-To, a point removed and
// what they do as their power goes and a route is loaded again; and what
// it leaves alone, the log of a flight without a change and the comparison
// with SkyDemon's plan after the landing.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { session } = require("./world.js");
const { EDAA, EDBB, route } = require("./places.js");
const { along } = require("./sim.js");

const AVIONICS = ["G1000", "G3000", "G3X Touch"];

// An approach to EDBB from the south-west: a hold 9 NM out, a point 3 NM
// short of the runway, and the runway, a little off the airport's middle.
const TAGIL = along(EDBB, 200, 5);
const OSPAK = along(EDBB, 190, 3);
const RUNWAY = along(EDBB, 180, 0.3);
const APPROACH = [
  Object.assign(
    { ident: "TAGIL", hold: true, limit: { altDesc: 2, ft: [3000], kt: 210 } },
    TAGIL,
  ),
  Object.assign({ ident: "OSPAK", limit: { altDesc: 1, ft: [1500] } }, OSPAK),
  Object.assign({ ident: "RW36" }, RUNWAY),
];
// One from the south with vectors to final, to its final approach fix 6 NM
// out.
const FINAL_FIX = along(EDBB, 180, 6);
const VECTORED = [
  Object.assign({ ident: "TAGIL" }, along(EDBB, 170, 9)),
  Object.assign({ ident: "OSPAK", vectors: true }, FINAL_FIX),
  Object.assign({ ident: "RW36" }, RUNWAY),
];

/**
 * A route from EDAA to EDBB by VRP01, VRP02 and VRP03, 4, 7 and 10 NM out,
 * with procedures, if given, the SID and the STAR SimBrief planned for it.
 */
function planned(procedures) {
  const r = route(EDAA, EDBB, {
    loads: [{ name: "Fuel", fuel: true, amount: 100 }],
    performance: {
      cruise: "Normal",
      trueAirspeed: true,
      entries: [{ levelFt: 0, kt: 110, burn: 26 }],
    },
  });
  const [from, , to] = r.points;
  const points = [4, 7, 10].map((nm) =>
    Object.assign({ type: "ReportingPoint" }, along(along(EDAA, 90, nm), 0, 1)),
  );
  return Object.assign(r, { points: [from, ...points, to], procedures });
}

/** Takes off on planned's route, to nm NM out; returns the app's page. */
async function departed({ pilot, skyDemon, efb }, nm) {
  const page = efb.open();
  skyDemon.save(planned(), { ago: 3600 });
  await pilot.prepare();
  await pilot.depart(EDBB);
  await pilot.flyTo(along(EDAA, 90, nm));
  return page;
}

/** Long enough for the plugin to tell of a change and the app to hear it. */
const HEARD_S = 25;

/** The idents of the points page's log shows, without the folded ones. */
function points(page) {
  return page
    .said("log")
    .split(" | ")
    .filter((text) => /^(ED\w\w|VRP\d\d|[A-Z]{5})$/.test(text));
}

for (const avionics of AVIONICS) {
  const as = "with a " + avionics;

  test(
    as +
      ", an approach loaded on the way: the pilot log has its points, above them its name, and flies to them as the avionics do",
    () =>
      session({ avionics }, async (world) => {
        const { pilot, avionics: unit } = world;
        const page = await departed(world, 3);
        const today = page.said("log");
        assert.match(today, /\| Total 14 NM/);
        assert.doesNotMatch(today, /Approach|flight plan/);
        unit.loadApproach("ILS 36", APPROACH);
        await world.run(HEARD_S);
        assert.deepEqual(points(page).slice(-7), [
          "EDAA",
          "VRP01",
          "VRP02",
          "VRP03",
          "TAGIL",
          "OSPAK",
          "EDBB",
        ]);
        const log = page.said("log");
        assert.match(
          log,
          /\| Approach \| ILS 36 \| TAGIL \| Hold: time not counted \| 3,000 \| 210 kt \| \d{3} \| \d+ \| \d\d:\d\dZ.*\| OSPAK \| 1,500 \| \d{3} \|/,
        );
        assert.match(
          log,
          /Avionics' flight plan \d\d NM \| SkyDemon's plan 14 NM/,
        );
        assert.match(page.said("nextCard"), /^Next \| VRP01/);

        for (const ident of ["VRP01", "VRP02", "VRP03"]) {
          unit.passes(ident);
        }
        await pilot.flyTo(along(EDAA, 90, 10));
        await world.run(HEARD_S);
        // The avionics first fly to the airport they put before the
        // approach, until the pilot activates that.
        assert.match(page.said("nextCard"), /^Next \| EDBB/);
        assert.deepEqual(points(page).slice(-4), [
          "EDBB",
          "TAGIL",
          "OSPAK",
          "EDBB",
        ]);
        unit.passes("EDBB");
        await world.run(HEARD_S);
        assert.match(
          page.said("nextCard"),
          /^Next \| TAGIL \| min \| 3,000 \| ft \| \d/,
        );
        assert.deepEqual(points(page).slice(-3), ["TAGIL", "OSPAK", "EDBB"]);
        await pilot.flyTo(TAGIL);
        unit.passes("TAGIL");
        await pilot.flyTo(OSPAK);
        unit.passes("OSPAK");
        await world.run(HEARD_S);
        assert.match(page.said("nextCard"), /^Next \| EDBB/);
        await pilot.arrive(EDBB);
        await pilot.shutDown();
        // As flown, with the avionics' power gone too.
        assert.match(
          page.said("log"),
          /TAGIL \| Hold: time not counted \| 3,000 \| 210 kt \| \d{3} \| \d+ \| \d\d:\d\dZ .*OSPAK \| 1,500 \| \d{3} \| \d+ \| \d\d:\d\dZ .*EDBB \|.* \d\d:\d\dZ/,
        );
      }),
  );

  test(
    as +
      ", suspended as it flies past the final approach fix, vectored to it: the pilot log goes on to the destination, whose landing ends it",
    () =>
      session({ avionics }, async (world) => {
        const { pilot, avionics: unit } = world;
        const page = await departed(world, 3);
        unit.loadApproach("ILS 36", VECTORED);
        unit.activate("OSPAK");
        unit.suspend();
        await pilot.flyTo(along(EDBB, 200, 9));
        assert.match(page.said("nextCard"), /^Next \| OSPAK \| \d/);
        assert.match(
          page.said("log"),
          /OSPAK \| Vectors: counted as a straight line/,
        );
        await pilot.flyTo(FINAL_FIX);
        await pilot.flyTo(along(EDBB, 180, 3.5));
        unit.passes("OSPAK");
        await world.run(HEARD_S);
        // On final, the G1000 still at the fix behind.
        assert.match(world.server.plugin.flown, /~5~~4_ILS 36~/);
        assert.match(page.said("nextCard"), /^Next \| EDBB \| [34]\.\d \| NM/);
        assert.match(page.said("log"), /passed, \| OSPAK \| \d\d:\d\dZ \|/);
        await pilot.arrive(EDBB);
        await pilot.shutDown();
        assert.match(
          page.said("log"),
          /straight line \| \d\d:\d\dZ \| EDBB \| 492 \| 360 \| 6 \| \d\d:\d\dZ \|/,
        );
      }),
  );

  test(
    as +
      ", a Direct-To on the way: the next point is its, and after it the avionics go on",
    () =>
      session({ avionics }, async (world) => {
        const { pilot, avionics: unit } = world;
        const page = await departed(world, 2);
        assert.match(page.said("nextCard"), /^Next \| VRP01/);
        unit.directTo("VRP03");
        await world.run(HEARD_S);
        assert.match(page.said("nextCard"), /^Next \| VRP03/);
        // The points are the route's: one total, as before.
        assert.match(page.said("log"), /\| Total 14 NM/);
        await pilot.flyTo(along(along(EDAA, 90, 10), 0, 1));
        unit.passes("VRP03");
        await world.run(HEARD_S);
        assert.match(page.said("nextCard"), /^Next \| EDBB/);
        await pilot.arrive(EDBB);
        await pilot.shutDown();
        assert.match(page.said("log"), /\| VRP03 \|[^Z]*\d\d:\d\dZ/);
      }),
  );

  test(
    as +
      ", a point removed: gone from the pilot log, whose others keep their plan, until the route is loaded again",
    () =>
      session({ avionics }, async (world) => {
        const { pilot, skyDemon, avionics: unit } = world;
        const page = await departed(world, 2);
        const fuel = (name) =>
          new RegExp(
            // The one planned comes last, also behind one estimated.
            "\\| " + name + " \\|[^A-Y]*?(\\d+\\.\\d)(?= \\| [A-Z])",
          ).exec(page.said("log"))[1];
        const before = ["VRP01", "VRP03", "EDBB"].map(fuel);
        unit.remove("VRP02");
        await world.run(HEARD_S);
        assert.deepEqual(points(page).slice(-4), [
          "EDAA",
          "VRP01",
          "VRP03",
          "EDBB",
        ]);
        assert.deepEqual(["VRP01", "VRP03", "EDBB"].map(fuel), before);
        assert.match(page.said("log"), /Avionics' flight plan 14 NM/);
        skyDemon.save(Object.assign(planned(), { levelFt: 4000 }));
        await world.run(15);
        pilot.answer("LOAD");
        await world.run(HEARD_S);
        assert.ok(points(page).includes("VRP02"));
        assert.match(page.said("log"), /\| Total 14 NM/);
      }),
  );

  test(
    as +
      ", the flight summed up, with an approach flown and a point removed: compared with SkyDemon's plan as without",
    async () => {
      const landed = async (changes) => {
        let says = "";
        await session({ avionics }, async (world) => {
          const { pilot, avionics: unit } = world;
          const page = await departed(world, 3);
          if (changes) {
            unit.remove("VRP03");
            unit.loadApproach("ILS 36", APPROACH);
          }
          for (const p of [along(EDAA, 90, 10), TAGIL, OSPAK]) {
            await pilot.flyTo(p);
          }
          assert.equal(/Approach/.test(page.said("log")), changes);
          await pilot.arrive(EDBB);
          await pilot.shutDown();
          await pilot.stand(5);
          says = page.said("landed");
          page.tap("pointsFold");
          says += page.said("pointsMore");
        });
        return says;
      };
      const without = await landed(false);
      assert.match(without, /^Landed at EDBB /);
      assert.equal(await landed(true), without);
    },
  );
}

// A SID to VRP01, the route's first point, by one 2 NM out, and a STAR from
// VRP03, its last, by one 2 NM on.
const SID = [
  Object.assign(
    { ident: "KILOA", limit: { altDesc: 3, ft: [5000], kt: 250 } },
    along(EDAA, 90, 2),
  ),
  { ident: "VRP01" },
];
const STAR = [
  { ident: "VRP03" },
  Object.assign(
    { ident: "LIMAB", limit: { altDesc: 4, ft: [4000, 3000] } },
    along(EDAA, 90, 12),
  ),
];
const SIMBRIEF = {
  sid: "COLAX1A",
  sidTo: "COLAX",
  runway: "09",
  star: "VOLAR2B",
  via: "VOLAR",
  starTo: "LIMAB",
  arrivalRunway: "09",
};

// The G3X Touch loads neither.
for (const avionics of ["G1000", "G3000"]) {
  test(
    "with a " +
      avionics +
      ", a SID and a STAR loaded before the flight: their names above their points in the pilot log, the SID's until its last is passed, and beside SimBrief's on the page Plan",
    () =>
      session({ avionics }, async (world) => {
        const { pilot, skyDemon, efb, avionics: unit } = world;
        const page = efb.open();
        skyDemon.save(planned(SIMBRIEF), { ago: 3600 });
        await pilot.prepare();
        // Nothing asked for before one is loaded.
        const [sid, star] = [
          "SID | COLAX1A | to COLAX | · | runway 09",
          "STAR | VOLAR2B | via VOLAR to LIMAB | · | runway 09",
        ];
        const plan = () =>
          page.said("planHead").split("SimBrief planned | ")[1];
        assert.equal(plan(), sid + " | " + star);
        assert.doesNotMatch(page.said("log"), /SID|STAR/);

        // The sim's data leave a letter out.
        unit.loadProcedure(
          "departure",
          { name: "COLA1A", fix: "COLAX", runway: "9" },
          SID,
        );
        unit.loadProcedure(
          "arrival",
          { name: "VOLA3B", fix: "VOLAR", runway: "27" },
          STAR,
        );
        await world.run(HEARD_S);
        assert.equal(
          plan(),
          sid +
            " | Avionics: the same | " +
            star +
            " | Avionics: | STAR | VOLA3B | via VOLAR | · | runway 27",
        );
        const log = page.said("log");
        assert.match(
          log,
          /EDAA .*\| SID \| COLA1A \| to COLAX \| · \| runway 09 \| KILOA \| 5,000 \| 250 kt \|.*\| VRP01 \| 3,000 \|.*\| VRP02 \|.*\| STAR \| VOLA3B \| via VOLAR \| · \| runway 27 \| VRP03 \|.*\| LIMAB \| 4,000 \| 3,000 \|.*\| EDBB \|/,
        );
        // The pilot's own altitude there.
        unit.constrain("LIMAB", 3500);
        await world.run(HEARD_S);
        assert.match(page.said("log"), /\| LIMAB \| 3,500 \| \d{3} \|/);

        await pilot.depart(EDBB);
        await pilot.flyTo(along(EDAA, 90, 3));
        unit.passes("KILOA");
        await world.run(HEARD_S);
        // Its first point is folded away with the start, its last to come.
        assert.match(page.said("log"), /passed, .*\| SID \|.*\| VRP01 \|/);
        await pilot.flyTo(along(EDAA, 90, 5));
        unit.passes("VRP01");
        await world.run(HEARD_S);
        assert.match(page.said("log"), /passed, \| VRP01 .*\| VRP02 \|/);
        assert.doesNotMatch(page.said("log"), /SID/);
        assert.match(page.said("log"), /STAR/);
        assert.match(plan(), /Avionics: the same/);
        await pilot.arrive(EDBB);
        await pilot.shutDown();
        assert.match(page.said("log"), /SID .*STAR .*EDBB/);
      }),
  );

  test(
    "with a " +
      avionics +
      ", a SID of vectors alone: its name above the point ATC vectors to",
    () =>
      session({ avionics }, async (world) => {
        const { pilot, skyDemon, efb, avionics: unit } = world;
        const page = efb.open();
        skyDemon.save(planned(), { ago: 3600 });
        await pilot.prepare();
        const before = page.said("planHead");
        unit.loadProcedure("departure", { name: "COLA1", runway: "09" }, [
          { heading: true },
        ]);
        await world.run(HEARD_S);
        assert.match(
          page.said("log"),
          /\| SID \| COLA1 \| · \| runway 09 \| VRP01 \| Vectors: counted as a straight line \|.*\| Total 14 NM/,
        );
        // Without a SimBrief plan the page Plan has nothing to compare.
        assert.equal(page.said("planHead"), before);
      }),
  );
}

test("with a G3X Touch, which loads no SID and no STAR, the page Plan has SimBrief's alone, also with an approach loaded", () =>
  session({ avionics: "G3X Touch" }, async (world) => {
    const { pilot, skyDemon, efb, avionics: unit } = world;
    const page = efb.open();
    skyDemon.save(planned(SIMBRIEF), { ago: 3600 });
    await pilot.prepare();
    const before = page.said("planHead");
    assert.match(before, /SID \| COLAX1A .*STAR \| VOLAR2B /);
    unit.loadApproach("RNAV GPS 36", APPROACH);
    await world.run(HEARD_S);
    assert.match(page.said("log"), /Approach .*RNAV GPS 36/);
    assert.doesNotMatch(page.said("log"), /SID|STAR/);
    assert.equal(page.said("planHead"), before);
  }));

// The same as SkyDemonConnect tells them of a SimBrief plan: the STAR's second
// south of the route.
const way = (points) =>
  points
    .map((p) => `.${p.ident}_${p.lat.toFixed(4)}_${p.lon.toFixed(4)}`)
    .join("~");
const [FIRST, LAST] = [4, 10].map((nm, i) =>
  Object.assign(
    { ident: ["COLAX", "VOLAR"][i] },
    along(along(EDAA, 90, nm), 0, 1),
  ),
);
const LIMAB = Object.assign({ ident: "LIMAB" }, along(EDAA, 100, 11.5));
const DRAWN = Object.assign({}, SIMBRIEF, {
  sidPoints: way([SID[0], FIRST]),
  starPoints: way([LAST, LIMAB]),
});

/** The GPS of an aircraft without a route plugin names its waypoints. */
const gps = ({ pilot }, prev, next) => {
  pilot.did("has the GPS fly from " + (prev || "here") + " to " + next);
  pilot.set({ "GPS WP PREV ID": prev, "GPS WP NEXT ID": next });
};

test("with avionics that tell no flight plan, e.g. a GTN, the pilot log has the points of SimBrief's SID and STAR, and follows the GPS's", () =>
  session({ avionics: "" }, async (world) => {
    const { pilot, skyDemon, efb } = world;
    const page = efb.open();
    skyDemon.save(planned(DRAWN), { ago: 3600 });
    await pilot.prepare();
    await world.run(HEARD_S);
    assert.match(
      page.said("log"),
      /EDAA .*\| SID \| COLAX1A \| to COLAX \| · \| runway 09 \| · \| SimBrief plan \| KILOA \|.*\| VRP01 \|.*\| VRP02 \|.*\| STAR \| VOLAR2B \| via VOLAR \| · \| runway 09 \| · \| SimBrief plan \| VRP03 \|.*\| LIMAB \|.*\| EDBB \|.*With the SimBrief plan's SID and STAR \d\d NM/,
    );
    // The page Plan has them by name, and nothing of the avionics.
    assert.doesNotMatch(page.said("planHead"), /Avionics/);
    gps(world, "RW09", "KILOA");
    await world.run(3);
    assert.match(page.said("log"), /SimBrief plan \| · \| GPS to KILOA \|/);

    await pilot.depart(EDBB);
    assert.match(page.said("nextCard"), /^Next \| KILOA/);
    await pilot.flyTo(along(EDAA, 90, 2.7));
    gps(world, "KILOA", "VRP01");
    await world.run(2);
    assert.match(page.said("nextCard"), /^Next \| VRP01/);
    gps(world, "VRP01", "VRP02");
    await pilot.flyTo(along(along(EDAA, 90, 7), 0, 1));
    assert.match(page.said("nextCard"), /^Next \| VRP02/);
    gps(world, "VRP02", "VRP03");
    await pilot.flyTo(LAST);
    assert.match(page.said("nextCard"), /^Next \| VRP03/);
    gps(world, "VRP03", "LIMAB");
    await pilot.flyTo(LIMAB);
    assert.match(page.said("nextCard"), /^Next \| LIMAB/);
    gps(world, "LIMAB", "RW09");
    await pilot.arrive(EDBB);
    await pilot.shutDown();
    const log = page.said("log");
    assert.match(log, /SID .*KILOA .*STAR .*LIMAB .*EDBB/);
    assert.doesNotMatch(log, /not followed/);
  }));

test("with avionics that tell no flight plan, another STAR flown: SimBrief's is out of the pilot log, which says so and flies on to the destination", () =>
  session({ avionics: "" }, async (world) => {
    const { pilot, skyDemon, efb } = world;
    const page = efb.open();
    skyDemon.save(planned(DRAWN), { ago: 3600 });
    await pilot.prepare();
    gps(world, "RW09", "KILOA");
    await pilot.depart(EDBB);
    await pilot.flyTo(along(EDAA, 90, 3));
    gps(world, "KILOA", "VRP01");
    await pilot.flyTo(FIRST);
    gps(world, "VRP01", "VRP02");
    await pilot.flyTo(LAST);
    gps(world, "VRP02", "VRP03");
    await world.run(2);
    assert.match(page.said("log"), /STAR \| VOLAR2B .*\| LIMAB \|/);
    gps(world, "VRP03", "OSPAK");
    await pilot.flyTo(along(EDBB, 0, 4));
    assert.match(
      page.said("log"),
      /VOLAR2B \| · \| SimBrief plan, not followed \| · \| GPS to OSPAK/,
    );
    assert.doesNotMatch(page.said("log"), /LIMAB/);
    assert.match(page.said("nextCard"), /^Next \| EDBB/);
    await pilot.arrive(EDBB);
    await pilot.shutDown();
  }));

test("with avionics that tell no flight plan, neither SimBrief's SID nor its STAR flown: once landed the flight summed up has all the pilot log had", () =>
  session({ avionics: "" }, async (world) => {
    const { pilot, skyDemon, efb } = world;
    const page = efb.open();
    skyDemon.save(planned(DRAWN), { ago: 3600 });
    await pilot.prepare();
    gps(world, "EDAA", "VRP01");
    await pilot.depart(EDBB);
    await pilot.flyTo(FIRST);
    gps(world, "VRP01", "VRP02");
    await pilot.flyTo(LAST);
    gps(world, "VRP03", "EDBB");
    await world.run(HEARD_S);
    assert.match(page.said("nextCard"), /^Next \| EDBB/);
    assert.match(
      page.said("log"),
      /VOLAR2B \| · \| SimBrief plan, not followed/,
    );
    await pilot.arrive(EDBB);
    await pilot.shutDown();
    await pilot.stand(5);
    assert.match(page.said("landed"), /^Landed at EDBB /);
    assert.equal(page.said("log"), "");
  }));

test("with a G1000, SimBrief's points stay out of the pilot log: what the avionics tell counts", () =>
  session({ avionics: "G1000" }, async (world) => {
    const { pilot, skyDemon, efb, avionics: unit } = world;
    const page = efb.open();
    skyDemon.save(planned(DRAWN), { ago: 3600 });
    await pilot.prepare();
    assert.doesNotMatch(page.said("log"), /SID|STAR|LIMAB|SimBrief/);
    unit.loadProcedure(
      "departure",
      { name: "COLA1A", fix: "COLAX", runway: "9" },
      SID,
    );
    await world.run(HEARD_S);
    assert.match(page.said("log"), /\| SID \| COLA1A .*\| KILOA \|/);
    assert.doesNotMatch(page.said("log"), /LIMAB|SimBrief/);
  }));

for (const avionics of AVIONICS) {
  test(
    "with a " +
      avionics +
      ", a Direct-To to an airport off the route: the pilot log ends there, and one back to a point of the route's has it go on",
    () =>
      session({ avionics }, async (world) => {
        const { avionics: unit } = world;
        const page = await departed(world, 3);
        unit.directTo("EDCC");
        await world.run(HEARD_S);
        assert.match(page.said("nextCard"), /^Next \| EDCC/);
        assert.deepEqual(points(page).slice(-2), ["EDAA", "EDCC"]);
        unit.directTo("EDBB");
        await world.run(HEARD_S);
        assert.match(page.said("nextCard"), /^Next \| EDBB/);
        assert.deepEqual(points(page).slice(-2), ["VRP03", "EDBB"]);
        assert.match(page.said("log"), /\| Total 14 NM/);
      }),
  );
}

test("with a G3000 without power, which empties its flight plan, the pilot log is SkyDemon's again", () =>
  session({ avionics: "G3000" }, async (world) => {
    const { pilot, avionics: unit } = world;
    const page = await departed(world, 3);
    unit.remove("VRP02");
    await world.run(HEARD_S);
    assert.ok(!points(page).includes("VRP02"));
    pilot.powerOff();
    await world.run(HEARD_S);
    assert.ok(points(page).includes("VRP02"));
  }));

for (const [avionics, keeps] of [
  ["G1000", true],
  ["G3000", false],
  ["G3X Touch", false],
]) {
  test(
    "with a " +
      avionics +
      ", a point removed before the flight and the avionics off again: the status line says that they are off, and the pilot log is " +
      (keeps ? "still by the flight plan they keep" : "SkyDemon's") +
      ", its times in minutes",
    () =>
      session({ avionics }, async (world) => {
        const { pilot, skyDemon, efb, avionics: unit } = world;
        const page = efb.open();
        const LOADED = /^Route loaded, cockpit set \d\d:\d\dZ$/;
        const OFF = /^Cockpit set \d\d:\d\dZ, avionics off$/;
        const changed =
          /\| VRP01 \|[^+]*\| \+2 min \|[^+]*\| VRP03 \|[^+]*\| \+6 min \|.*Avionics' flight plan 14 NM \| SkyDemon's plan 14 NM \| · \| 8 min \|/;
        const today =
          /\| VRP02 \|[^+]*\| \+4 min \|.*\| Total 14 NM \| · \| 8 min \|/;
        const says = (status, log) => {
          assert.match(page.said("statusBar"), status);
          assert.match(page.said("log"), log);
        };
        skyDemon.save(planned(), { ago: 3600 });
        await pilot.prepare();
        says(LOADED, today);
        unit.remove("VRP02");
        await world.run(HEARD_S);
        says(LOADED, changed);
        pilot.powerOff();
        await world.run(HEARD_S);
        says(OFF, keeps ? changed : today);
        // On again, those that emptied theirs have the route loaded anew.
        pilot.powerOn();
        await world.run(HEARD_S);
        says(LOADED, keeps ? changed : today);
      }),
  );
}

test("the pilot log stays SkyDemon's, whatever the pilot flies, while the flight plan is the route", () =>
  session({ avionics: "G1000" }, async (world) => {
    const { pilot, server } = world;
    const page = await departed(world, 3);
    assert.equal(server.plugin.flown, "");
    await pilot.flyTo(along(EDAA, 0, 4));
    await pilot.flyTo(EDBB);
    assert.match(page.said("log"), /\| Total 14 NM/);
    await pilot.arrive(EDBB);
    assert.equal(server.plugin.flown, "");
    // Its points are now the flight summed up's.
    assert.equal(page.said("log"), "");
    page.tap("pointsFold");
    assert.match(page.said("pointsMore"), /\| VRP03 \|.*\| EDBB \|/);
  }));
