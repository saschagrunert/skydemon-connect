// The EFB app's card of the approach loaded in the avionics over flights by an
// ILS whose CDI the pilot leaves on GPS: landed, once the page warned, and
// broken off; and by others, whose CDI is on a NAV radio, or flown otherwise
// than along the approach.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { session } = require("./world.js");
const { EDAA, EDBB, route } = require("./places.js");
const { along } = require("./sim.js");

// From the south, its final approach fix 5 NM out, on ILS 110.30.
const POINTS = [
  Object.assign({ ident: "TAGIL" }, along(EDBB, 180, 9)),
  Object.assign({ ident: "OSPAK", fix: true }, along(EDBB, 180, 5)),
  Object.assign({ ident: "RW36" }, along(EDBB, 180, 0.3)),
];
const MISSED = [
  Object.assign({ ident: "FRANK", ft: 2000 }, along(EDBB, 0, 3)),
  Object.assign(
    { ident: "OTTER", ft: 4000, hold: { course: 79, min: 1 } },
    along(EDBB, 0, 8),
  ),
];
const BY = { ident: "IBBB", mhz: 110.3, course: 360, missed: MISSED };

// Long enough for the plugin to tell of a change and the app to hear it.
const HEARD_S = 25;

const FIGURES =
  "Course | 360°M | Glidepath | 3.0° | Minimums | Not set | Missed approach" +
  " | Climb to | 2,000 ft | · | FRANK | · | hold at | OTTER | 4,000 ft" +
  " | inbound 079°M | · | left turns, 1 min";

const QUIET = "ILS 36 | EDBB | 110.30 IBBB | ACT 1 | " + FIGURES;

/**
 * A flight to 1 NM short of the final approach fix, its CDI on GPS, which the
 * page says something of if checked: { said, card }, said the card's text and
 * card that with a line on the CDI.
 */
async function toFinal(world, checked) {
  const { pilot, skyDemon, efb, avionics } = world;
  const page = efb.open();
  const said = () => page.said("approachCard");
  const card = (line) =>
    checked ? QUIET.replace("Course", line + " | Course") : QUIET;
  skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
  await pilot.prepare();
  pilot.set({
    "GPS DRIVES NAV1": 1,
    "AUTOPILOT NAV SELECTED": 1,
    "NAV ACTIVE FREQUENCY:1": 113,
  });
  avionics.loadApproach("ILS 36", POINTS, BY);
  await world.run(HEARD_S);
  // Not on the ground.
  assert.equal(said(), "");
  await pilot.depart(EDBB);
  await pilot.flyTo(along(EDAA, 90, 3));
  const untuned = card("NAV1 not on 110.30 yet").replace("ACT 1 | ", "");
  assert.equal(said(), untuned);
  page.tapIn("approachCard", "data-tune", "nav 110.30");
  await world.run(5);
  const { vars } = world.sim;
  assert.equal(vars["NAV STANDBY FREQUENCY:1"], 110.3);
  assert.match(said(), /110\.30 IBBB \| STBY 1/);
  await world.run(60);
  pilot.set({
    "NAV ACTIVE FREQUENCY:1": 110.3,
    "NAV STANDBY FREQUENCY:1": 113,
  });
  await world.run(5);
  assert.equal(said(), card("CDI on GPS now, LOC1 for final"));
  assert.doesNotMatch(page.html("approachCard"), /sdc-warn/);
  for (const ident of ["VRP01", "EDBB"]) {
    avionics.passes(ident);
  }
  await pilot.flyTo(POINTS[0]);
  avionics.passes("TAGIL");
  await pilot.flyTo(POINTS[1]);
  assert.equal(said(), card("CDI still on GPS: switch to LOC1"));
  assert.equal(/sdc-mark warn/.test(page.html("approachCard")), checked);
  // The plugin and the app switch nothing.
  assert.equal(vars["GPS DRIVES NAV1"], 1);
  assert.equal(vars["NAV ACTIVE FREQUENCY:1"], 110.3);
  return { said, card };
}

for (const [avionics, checked] of [
  ["G1000", true],
  ["G3000", true],
  // Flies every approach by GPS.
  ["G3X Touch", false],
]) {
  const as = "with a " + avionics;

  test(
    as +
      ", an ILS flown with the CDI on GPS: the page warns on final until it is switched, and the card goes with the landing",
    () =>
      session({ avionics }, async (world) => {
        const { pilot, efb, avionics: unit } = world;
        const { said } = await toFinal(world, checked);
        pilot.set({ "GPS DRIVES NAV1": 0 });
        await world.run(2);
        assert.equal(said(), QUIET);
        // The trip is drawn down to the runway from the fix on.
        assert.equal(efb.approach().past, false);
        unit.passes("OSPAK");
        // As low as at the fix.
        await pilot.flyTo(EDBB, 90, 400);
        assert.equal(said(), QUIET);
        assert.equal(efb.approach().past, true);
        await pilot.land();
        assert.equal(said(), "");
      }),
  );

  test(
    as +
      ", an ILS broken off with the CDI on GPS: the page says nothing of it in the climb nor on the missed approach",
    () =>
      session({ avionics }, async (world) => {
        const { pilot, sim, efb, avionics: unit } = world;
        const { said, card } = await toFinal(world, checked);
        unit.passes("OSPAK");
        // As low as at the fix.
        await pilot.flyTo(along(EDBB, 180, 1), 90, 400);
        assert.equal(said(), card("CDI still on GPS: switch to LOC1"));
        assert.equal(efb.approach().past, true);
        // Before the avionics tell of the missed approach.
        sim.climb = { toFt: 3000, fpm: 700 };
        await world.run(40);
        assert.equal(said(), QUIET);
        assert.equal(efb.approach().past, false);
        unit.passes("RW36");
        await pilot.flyTo(MISSED[0]);
        assert.equal(said(), QUIET);
      }),
  );
}

// What the page says of the CDI, "!" before it in amber, "" for nothing.
const cdiOn = (page) => {
  const [, kind = "", said = ""] =
    /sdc-mark( warn)?"><\/span>((?:CDI|NAV\d\s(?:not|isn))\b.*?)<\/div>/.exec(
      page.html("approachCard"),
    ) || [];
  return (
    (kind ? "!" : "") +
    said
      .replace(/<[^>]*>/g, "")
      .replace(/&#39;/g, "'")
      .trim()
  );
};

/**
 * In the air near EDAA, without a route sent if own, the CDI on NAV1, with
 * cdi() what the page says of it, see cdiOn, and an approach by by loaded, of
 * points.
 */
async function underWay(world, { name, by, own = false, points = POINTS }) {
  const { pilot, skyDemon, efb, avionics } = world;
  const page = efb.open();
  if (!own) {
    skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
  }
  await pilot.prepare();
  if (own) {
    avionics.setOrigin(EDAA);
    avionics.setDestination(EDBB);
  }
  pilot.set({
    "GPS DRIVES NAV1": 0,
    "AUTOPILOT NAV SELECTED": 1,
    "NAV ACTIVE FREQUENCY:1": 113,
    "NAV ACTIVE FREQUENCY:2": 114,
  });
  avionics.loadApproach(name, points, by);
  await pilot.depart(EDBB);
  await pilot.flyTo(along(EDAA, 90, 3));
  return { page, cdi: () => cdiOn(page) };
}

/** On to the final approach fix, 1 NM short of it, leg by leg. */
async function toFix({ pilot, avionics }) {
  for (const ident of avionics.flightPlan()) {
    if (ident === "TAGIL") {
      break;
    }
    avionics.passes(ident);
  }
  await pilot.flyTo(POINTS[0]);
  avionics.passes("TAGIL");
  await pilot.flyTo(POINTS[1]);
}

const GPS = { "GPS DRIVES NAV1": 1 };
const NAV1 = { "GPS DRIVES NAV1": 0, "AUTOPILOT NAV SELECTED": 1 };

test("with a G1000, the CDI on NAV1 as an ILS is loaded, its frequency on standby there and on NAV2: either will do", () =>
  session({}, async (world) => {
    const { pilot } = world;
    const { cdi } = await underWay(world, { name: "ILS 36", by: BY });
    assert.equal(cdi(), "NAV1 not on 110.30 yet");
    // As the avionics tune it then.
    pilot.set({
      "NAV ACTIVE FREQUENCY:2": 110.3,
      "NAV STANDBY FREQUENCY:1": 110.3,
    });
    await world.run(2);
    assert.equal(cdi(), "CDI on NAV1 now, LOC2 for final");
    await toFix(world);
    assert.equal(cdi(), "!CDI still on NAV1: switch to LOC2");
    pilot.set({
      "NAV ACTIVE FREQUENCY:1": 110.3,
      "NAV STANDBY FREQUENCY:1": 113,
    });
    await world.run(2);
    assert.equal(cdi(), "");
  }));

for (const [name, type, station, early, late, right] of [
  [
    "RNAV GPS 36",
    10,
    {},
    "CDI on NAV1 now, GPS for final",
    "!CDI still on NAV1: switch to GPS",
    GPS,
  ],
  [
    "VOR 36",
    2,
    { ident: "BBB", mhz: 115.9 },
    "NAV1 not on 115.90 yet",
    "!NAV1 isn't on 115.90",
    { "NAV ACTIVE FREQUENCY:1": 115.9 },
  ],
  [
    "LOC BC 36",
    11,
    { ident: "IBBB", mhz: 110.3, course: 180 },
    "NAV1 not on 110.30 yet",
    "!NAV1 isn't on 110.30",
    { "NAV ACTIVE FREQUENCY:2": 110.3, "AUTOPILOT NAV SELECTED": 2 },
  ],
]) {
  test(
    "with a G1000 and no route of SkyDemon's, " +
      name +
      ": what the CDI is to be on",
    () =>
      session({}, async (world) => {
        const { pilot, avionics } = world;
        const by = { type, missed: MISSED, ...station };
        const { page, cdi } = await underWay(world, { name, by, own: true });
        assert.match(page.said("approachCard"), new RegExp("^" + name));
        assert.equal(cdi(), early);
        await toFix(world);
        assert.equal(cdi(), late);
        pilot.set(right);
        await world.run(2);
        assert.equal(cdi(), "");
        avionics.passes("OSPAK");
        await pilot.flyTo(EDBB);
        assert.equal(cdi(), "");
      }),
  );
}

test("with a G1000, vectored to final on an ILS: amber from 2 NM before its fix, nothing in a go-around with TO/GA", () =>
  session({}, async (world) => {
    const { pilot, avionics } = world;
    const [tagil, ospak, runway] = POINTS;
    const { cdi } = await underWay(world, {
      name: "ILS 36",
      by: BY,
      points: [tagil, { ...ospak, vectors: true }, runway],
    });
    pilot.set({ "NAV ACTIVE FREQUENCY:1": 110.3, ...GPS });
    avionics.activate("OSPAK");
    await pilot.flyTo(along(EDBB, 170, 9));
    assert.equal(cdi(), "CDI on GPS now, LOC1 for final");
    await pilot.flyTo(ospak);
    assert.equal(cdi(), "!CDI still on GPS: switch to LOC1");
    pilot.set(NAV1);
    avionics.passes("OSPAK");
    await pilot.flyTo(along(EDBB, 180, 2), 90, 500);
    // TO/GA: the CDI first, the missed approach after it.
    pilot.set(GPS);
    await world.run(5);
    assert.equal(cdi(), "");
    avionics.passes("RW36");
    await world.run(HEARD_S);
    assert.equal(cdi(), "");
  }));

test("with a G1000, the avionics' own visual approach has no card", () =>
  session({}, async (world) => {
    const { page } = await underWay(world, { name: "VISUAL 36" });
    await world.run(HEARD_S);
    assert.match(page.said("log"), /VISUAL 36/);
    assert.equal(page.said("approachCard"), "");
  }));

test("with a G1000, a Direct-To to the runway far from the final approach fix: no amber, nor after a touch-and-go", () =>
  session({}, async (world) => {
    const { pilot, avionics } = world;
    const { cdi } = await underWay(world, { name: "ILS 36", by: BY });
    pilot.set({ "NAV ACTIVE FREQUENCY:1": 110.3, ...GPS });
    avionics.directTo("RW36");
    const early = "CDI on GPS now, LOC1 for final";
    await pilot.flyTo(along(EDBB, 270, 4));
    assert.equal(cdi(), early);
    await pilot.flyTo(EDBB);
    assert.equal(cdi(), early);
    await pilot.touchAndGo();
    await world.run(HEARD_S);
    assert.equal(cdi(), "");
    // Flown again, from its first point.
    avionics.activate("TAGIL");
    await pilot.flyTo(POINTS[0]);
    assert.equal(cdi(), early);
    avionics.passes("TAGIL");
    await pilot.flyTo(POINTS[1]);
    assert.equal(cdi(), "!CDI still on GPS: switch to LOC1");
  }));

test("with a G1000, another approach loaded on final, by GPS, and SkyDemonConnect restarted: the card is the new one's", () =>
  session({}, async (world) => {
    const { pilot, avionics, skyDemonConnect } = world;
    const { page, cdi } = await underWay(world, { name: "ILS 36", by: BY });
    pilot.set({ "NAV ACTIVE FREQUENCY:1": 110.3 });
    await toFix(world);
    assert.equal(cdi(), "");
    avionics.passes("OSPAK");
    await world.run(HEARD_S);
    // Broken off, as the avionics do it.
    pilot.set(GPS);
    avionics.passes("RW36");
    await pilot.flyTo(MISSED[0]);
    assert.equal(cdi(), "");
    avionics.loadApproach("RNAV GPS 36", POINTS, { type: 10, missed: MISSED });
    avionics.activate("TAGIL");
    skyDemonConnect.restart();
    await pilot.flyTo(POINTS[0]);
    assert.match(page.said("approachCard"), /^RNAV GPS 36 \| EDBB \| Min/);
    assert.equal(cdi(), "");
    pilot.set(NAV1);
    await world.run(5);
    assert.equal(cdi(), "CDI on NAV1 now, GPS for final");
    // Diverted: another destination has no such approach.
    avionics.setDestination(EDAA);
    await world.run(HEARD_S);
    assert.match(page.said("approachCard"), /^RNAV GPS 36 \| EDBB \| CDI/);
  }));
