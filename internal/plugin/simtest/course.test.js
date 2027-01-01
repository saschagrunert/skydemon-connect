// NAV1's course in an aircraft without a route plugin, whose pilot turns it by
// hand on an HSI, e.g. with a TDS GTN: with the heading bug to the runway
// lined up on, then along the GPS's legs, over whole flights.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { session } = require("./world.js");
const { EDAA, EDBB, route } = require("./places.js");
const { along, courseTo, distanceNm } = require("./sim.js");
const { simFac } = require("../jstest/efb-helpers.js");

const BUG = "AUTOPILOT HEADING LOCK DIR:1";
const HDG = "AUTOPILOT HEADING LOCK";
const COURSE = "NAV OBS:1";
const KEY = "K:VOR1_SET";
const TOLD = /NAV1 course|Heading bug/;
const VARIATION = 3;

// 3° east of variation: runway 09's magnetic heading is 087°, the route's
// first leg's course 078°.
const AT_TAKEOFF = "Heading bug and course 087°, runway 09";

// The way out of EDAA, a SID's: 060° and 120° true, then due east.
const [A, RW09] = [EDAA, along(EDAA, 90, 0.4)];
const WP1 = Object.assign(along(RW09, 60, 5), { ident: "WP1" });
const WP2 = Object.assign(along(WP1, 120, 5), { ident: "WP2" });
const WP3 = Object.assign(along(WP2, 90, 5), { ident: "WP3" });
const WP4 = Object.assign(along(WP3, 180, 5), { ident: "WP4" });
const RW = Object.assign({}, RW09, { ident: "RW09" });

/** Runs flight with a runway 09, 1200 m long, at EDAA. */
async function withRunway(flight) {
  EDAA.facility.runways = [
    {
      latitude: A.lat,
      longitude: A.lon,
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
  try {
    await flight();
  } finally {
    EDAA.facility.runways = [];
  }
}

const magnetic = (course) => (course - VARIATION + 360) % 360;

/**
 * The navigator of the aircraft of world, which tells the sim the point
 * before and the next, and, by tells, what the desired track is of from and
 * to, magnetic as the sim has it unless given.
 */
function navigator(world, tells = (from, to) => magnetic(courseTo(from, to))) {
  const { pilot } = world;
  const leg = (from, to) => {
    // Without a point before it, as on a Direct-To, from where it is.
    const start = from || world.sim.position();
    pilot.set({
      "GPS WP PREV ID": from ? from.ident : "",
      "GPS WP PREV LAT": from ? from.lat : 0,
      "GPS WP PREV LON": from ? from.lon : 0,
      "GPS WP NEXT ID": to.ident,
      "GPS WP NEXT LAT": to.lat,
      "GPS WP NEXT LON": to.lon,
      "GPS WP DESIRED TRACK": tells(start, to),
    });
  };
  /** Flies to to, nm short of it, the leg from from, for seconds at most. */
  const fly = async (from, to, { seconds = Infinity, nm = 0.1 } = {}) => {
    leg(from, to);
    pilot.set({ "GROUND VELOCITY": 120 });
    world.sim.climb = { toFt: 3000, fpm: 700 };
    for (let s = 0; s < seconds; s++) {
      const here = world.sim.position();
      if (distanceNm(here, to) <= nm) {
        return;
      }
      pilot.set({ "GPS GROUND TRUE TRACK": courseTo(here, to) });
      await world.run(1);
    }
  };
  return { leg, fly };
}

/** Whole degrees of the magnetic course from a to b, as the HSI shows it. */
const shown = (a, b) => Math.round(magnetic(courseTo(a, b)));

/**
 * A flight of world up to runway 09, lined up, its set-up done, the
 * navigator nav on the leg from the runway to WP1, the CDI on GPS.
 */
async function toRunway(world, nav, vars = {}, planned = route(EDAA, EDBB)) {
  const { pilot, skyDemon } = world;
  skyDemon.save(planned, { ago: 3600 });
  pilot.set(Object.assign({ "GPS DRIVES NAV1": 1 }, vars));
  await pilot.prepare();
  pilot.startEngine();
  nav.leg(RW, WP1);
  await pilot.taxi(60, 0);
}

async function linesUp(pilot, seconds = 10) {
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

async function takesOff(pilot) {
  await pilot.takeOff(90);
  pilot.set({ "ON ANY RUNWAY": 0 });
}

/** What NAV1's course was set to, in order. */
const sets = (world) =>
  world.cockpit.keys.filter(([key]) => key === KEY).map(([, v]) => v);

/** What the app logged of the GPS's legs, or by of its lines of the set-up. */
const logged = (world, by = /^GPS leg from|^NAV1 course (?:not set|left)/) =>
  world.logs
    .get("EFB")
    .texts.map((e) => e.text)
    .filter((l) => l.startsWith("cockpit set-up: "))
    .map((l) => l.replace("cockpit set-up: ", ""))
    .filter((l) => by.test(l));
/** What it logged of each leg's course, once there. */
const LEGS = /^NAV1 course \d+°, leg to/;

const flight = (name, fly, options = {}) =>
  test(name, () =>
    withRunway(() =>
      session(Object.assign({ avionics: null }, options), (world) =>
        fly(world, world.pilot),
      ),
    ),
  );

flight(
  "a whole flight: the course goes with the bug to the runway, then to each leg's, once, a Direct-To's too; NAV2's and the bug stay",
  async (world, pilot) => {
    const { cockpit, efb } = world;
    const page = efb.open();
    const nav = navigator(world);
    const course = () => cockpit.read(COURSE);
    await toRunway(world, nav);
    assert.deepEqual(sets(world), [78]);
    await linesUp(pilot);
    assert.deepEqual([cockpit.read(BUG), course()], [87, 87]);
    efb.notifications.told(AT_TAKEOFF);
    assert.match(
      page.said("setupValues"),
      /Heading, course \| 087° \| runway 09 \| NAV2 course \| 078°/,
    );

    // Not before 400 ft above the ground, 34 s after the lift-off.
    await takesOff(pilot);
    assert.equal(course(), 87);
    await nav.fly(RW, WP1);
    assert.equal(course(), shown(RW, WP1));
    efb.notifications.told(
      "NAV1 course 057°, leg to WP1: it follows the GPS's legs",
    );
    assert.match(
      page.said("setupValues"),
      /Heading \| 087° \| runway 09 \| NAV1 course \| 057° \| leg to WP1/,
    );
    assert.equal(sets(world).length, 3);

    // The next, a few seconds after it came, and only once.
    await nav.fly(WP1, WP2, { seconds: 4 });
    assert.equal(course(), 57);
    await nav.fly(WP1, WP2, { seconds: 6 });
    assert.equal(course(), 117);
    await nav.fly(WP1, WP2);
    assert.equal(sets(world).length, 4);
    assert.match(page.said("setupValues"), /NAV1 course \| 117° \| leg to WP2/);

    // Direct to a point two on, without one before it.
    const from = world.sim.position();
    await nav.fly(null, WP4, { seconds: 60 });
    assert.equal(course(), shown(from, WP4));
    await nav.fly(null, WP4);
    assert.equal(sets(world).length, 5);

    // In HDG mode, too: it isn't what the course is for.
    pilot.set({ [HDG]: 1 });
    await nav.fly(WP4, WP3, { seconds: 30 });
    assert.equal(course(), 357);
    assert.deepEqual([cockpit.read("NAV OBS:2"), cockpit.read(BUG)], [78, 87]);
    efb.notifications.toldNoMore(TOLD);
    assert.deepEqual(logged(world), [
      "GPS leg from RW09 to WP1: desired track 56.9°, by its points 56.9° magnetic, 59.9° true, flown 57.6° magnetic: NAV1 course follows it as told",
    ]);
    assert.deepEqual(logged(world, LEGS), [
      "NAV1 course 057°, leg to WP1",
      "NAV1 course 117°, leg to WP2",
      `NAV1 course ${String(shown(from, WP4)).padStart(3, "0")}°, leg to WP4`,
      "NAV1 course 357°, leg to WP3",
    ]);
  },
);

flight(
  "the log names each leg whose course is right, also one straight on, of a long route a limited number",
  async (world, pilot) => {
    const nav = navigator(world);
    await toRunway(world, nav);
    await linesUp(pilot);
    await takesOff(pilot);
    await nav.fly(RW, WP1);
    const S1 = Object.assign(along(WP1, 60, 5), { ident: "S1" });
    await nav.fly(WP1, S1);
    await nav.fly(S1, WP4, { seconds: 30 });
    assert.deepEqual(logged(world, LEGS), [
      "NAV1 course 057°, leg to WP1",
      "NAV1 course 057°, leg to S1: there already",
      `NAV1 course ${shown(S1, WP4)}°, leg to WP4`,
    ]);
    // On and on straight ahead, from where it is.
    const by = courseTo(S1, WP4);
    for (let n = 1; n <= 50; n++) {
      const here = world.sim.position();
      await nav.fly(
        Object.assign({}, here, { ident: "P" + n }),
        Object.assign(along(here, by, 5), { ident: "Q" + n }),
        { seconds: 20 },
      );
    }
    const there = logged(world, LEGS).filter((l) => /already/.test(l));
    assert.equal(there.length, 40);
  },
);

flight(
  "a course the pilot turned stays until the next leg; turned on two in a row, for the flight",
  async (world, pilot) => {
    const { cockpit, efb } = world;
    const nav = navigator(world);
    const course = () => cockpit.read(COURSE);
    await toRunway(world, nav);
    await linesUp(pilot);
    await takesOff(pilot);
    await nav.fly(RW, WP1, { seconds: 60 });
    assert.equal(course(), 57);
    pilot.set({ [COURSE]: 200 });
    await nav.fly(RW, WP1);
    assert.equal(course(), 200);
    await nav.fly(WP1, WP2);
    assert.equal(course(), 117);
    // Turned and turned back, it isn't the pilot's.
    pilot.set({ [COURSE]: 130 });
    await nav.fly(WP1, WP2, { seconds: 3, nm: 0 });
    pilot.set({ [COURSE]: 117 });
    await nav.fly(WP2, WP3);
    assert.equal(course(), 87);
    // The pilot's own as the leg came is that leg's, too.
    nav.leg(WP3, WP4);
    await world.run(2);
    pilot.set({ [COURSE]: 40 });
    await nav.fly(WP3, WP4);
    assert.equal(course(), 40);
    await nav.fly(WP4, WP3, { seconds: 30 });
    assert.equal(course(), 357);
    pilot.set({ [COURSE]: 10 });
    await nav.fly(WP4, WP3);
    for (const [a, b] of [
      [WP3, WP2],
      [WP2, WP1],
    ]) {
      await nav.fly(a, b);
      assert.equal(course(), 10, b.ident);
    }
    assert.ok(
      logged(world).includes(
        "NAV1 course left to the pilot for this flight: turned on 2 legs in a row",
      ),
    );
    efb.notifications.never(/not taken/);
  },
);

flight(
  "the pilot who turns it to each leg's own is never in its way",
  async (world, pilot) => {
    const nav = navigator(world);
    await toRunway(world, nav);
    await linesUp(pilot);
    await takesOff(pilot);
    await nav.fly(RW, WP1);
    const before = sets(world).length;
    for (const [a, b, to] of [
      [WP1, WP2, 118],
      [WP2, WP3, 86],
      [WP3, WP4, 177],
    ]) {
      nav.leg(a, b);
      await world.run(2);
      pilot.set({ [COURSE]: to });
      await nav.fly(a, b);
      assert.equal(world.cockpit.read(COURSE), to);
    }
    assert.equal(sets(world).length, before);
    await nav.fly(WP4, WP3, { seconds: 30 });
    assert.equal(world.cockpit.read(COURSE), 357);
  },
);

flight(
  "turned before takeoff, e.g. to a radial, it stays at the line-up and through the first leg",
  async (world, pilot) => {
    const { cockpit, efb } = world;
    const nav = navigator(world);
    await toRunway(world, nav);
    pilot.set({ [COURSE]: 200 });
    await pilot.taxi(30, 0);
    await linesUp(pilot);
    assert.deepEqual([cockpit.read(BUG), cockpit.read(COURSE)], [87, 200]);
    efb.notifications.told("Heading bug 087°, runway 09");
    await takesOff(pilot);
    await nav.fly(RW, WP1);
    assert.equal(cockpit.read(COURSE), 200);
    await nav.fly(WP1, WP2);
    assert.equal(cockpit.read(COURSE), 117);
    assert.ok(
      logged(world).includes(
        "NAV1 course not set for runway 09: 200° is the pilot's",
      ),
    );
  },
);

flight(
  "the CDI on NAV1, or a localizer on it: the course is the pilot's; back on GPS it goes to the leg's",
  async (world, pilot) => {
    const { cockpit } = world;
    const nav = navigator(world);
    const course = () => cockpit.read(COURSE);
    // On the ground, on a VOR received with the CDI on it.
    await toRunway(world, nav, { "GPS DRIVES NAV1": 0, "NAV HAS NAV:1": 1 });
    await linesUp(pilot);
    assert.deepEqual([cockpit.read(BUG), course()], [87, 78]);
    await takesOff(pilot);
    await nav.fly(RW, WP1);
    assert.equal(course(), 78);
    pilot.set({ "GPS DRIVES NAV1": 1 });
    await nav.fly(WP1, WP2, { seconds: 60 });
    assert.equal(course(), 117);

    // The ILS tuned and its course dialled, on GPS until it is captured, over
    // two more points.
    pilot.set({ "NAV HAS LOCALIZER:1": 1, [COURSE]: 88 });
    await nav.fly(WP1, WP2);
    await nav.fly(WP2, WP3);
    await nav.fly(WP3, WP4, { seconds: 60 });
    pilot.set({ "GPS DRIVES NAV1": 0 });
    await nav.fly(WP3, WP4);
    assert.equal(course(), 88);
    assert.deepEqual(
      logged(world).map((l) => l.replace(/^GPS leg.*magnetic: /, "")),
      [
        "NAV1 course not set for runway 09: the CDI is on NAV1",
        "NAV1 course left alone, the CDI isn't on GPS",
        "NAV1 course follows it as told",
        "NAV1 course left alone, NAV1 receives a localizer",
        // Of a leg after it only that.
        "NAV1 course left alone, NAV1 receives a localizer, leg to WP4",
        "NAV1 course left alone, the CDI isn't on GPS, leg to WP4",
      ],
    );
  },
);

for (const [name, tells, by, track] of [
  [
    "none told",
    () => 0,
    "NAV1 course follows the points",
    /desired track not told/,
  ],
  [
    "a wrong one told",
    () => 300,
    "NAV1 course follows the points",
    /desired track 300\.0°/,
  ],
  [
    "a true one told",
    (from, to) => courseTo(from, to),
    "NAV1 course follows it, told as a true one",
    /desired track 59\.9°/,
  ],
]) {
  flight(
    "the desired track, " + name + ": the course is the points' all the same",
    async (world, pilot) => {
      const nav = navigator(world, tells);
      await toRunway(world, nav);
      await linesUp(pilot);
      await takesOff(pilot);
      await nav.fly(RW, WP1);
      assert.equal(world.cockpit.read(COURSE), 57);
      await nav.fly(WP1, WP2);
      assert.equal(world.cockpit.read(COURSE), 117);
      const [line, ...more] = logged(world);
      assert.ok(line.endsWith(": " + by), line);
      assert.match(line, track);
      assert.deepEqual(more, []);
    },
  );
}

flight(
  "the log calls a leg not plausible only a minute into the air, not after a long taxi",
  async (world, pilot) => {
    const nav = navigator(world, () => 300);
    await toRunway(world, nav);
    await linesUp(pilot);
    await takesOff(pilot);
    // Off the leg's line at first, straight out, past 400 ft.
    pilot.set({ "GROUND VELOCITY": 90, "GPS GROUND TRUE TRACK": 90 });
    world.sim.climb = { toFt: 3000, fpm: 700 };
    await world.run(15);
    assert.ok(world.cockpit.read("PLANE ALT ABOVE GROUND") > 400);
    assert.deepEqual(logged(world), []);
    await world.run(45);
    assert.match(logged(world)[0], /left alone, not plausible$/);
  },
);

flight(
  "without where the points are, the one told, once steady and flown; one that fits nothing leaves the course, and the log says so",
  async (world, pilot) => {
    const { cockpit } = world;
    let wrong = false;
    const nav = navigator(world, (from, to) =>
      wrong ? 300 : magnetic(courseTo(from, to)),
    );
    const [first, second, third] = [WP1, WP2, WP3].map((p) => ({
      ident: p.ident,
      lat: p.lat,
      lon: p.lon,
    }));
    // The navigator flies to them, and tells the sim their idents alone.
    const flies = async (a, b) => {
      nav.leg(a, b);
      pilot.set({
        "GPS WP PREV LAT": 0,
        "GPS WP PREV LON": 0,
        "GPS WP NEXT LAT": 0,
        "GPS WP NEXT LON": 0,
        "GPS GROUND TRUE TRACK": courseTo(world.sim.position(), b),
        "GROUND VELOCITY": 120,
      });
      await world.run(100);
    };
    await toRunway(world, nav);
    await linesUp(pilot);
    await takesOff(pilot);
    world.sim.climb = { toFt: 3000, fpm: 700 };
    await flies(RW, first);
    assert.equal(cockpit.read(COURSE), 57);
    wrong = true;
    await flies(first, second);
    await flies(second, third);
    assert.equal(cockpit.read(COURSE), 57);
    assert.deepEqual(
      logged(world).map((l) => l.replace(/, flown .* magnetic: /, ": ")),
      [
        "GPS leg from RW09 to WP1: desired track 56.9°, by its points not known: NAV1 course follows it as told and flown",
        "GPS leg from WP1 to WP2: desired track 300.0°, by its points not known: NAV1 course left alone, not plausible",
        "NAV1 course left alone, not plausible, leg to WP3",
      ],
    );
  },
);

flight("on an arc the course hunts not", async (world, pilot) => {
  const nav = navigator(world);
  await toRunway(world, nav);
  await linesUp(pilot);
  await takesOff(pilot);
  await nav.fly(RW, WP1);
  const before = sets(world).length;
  // A quarter of a circle, 5 NM around, from WP1, its desired track along it.
  const centre = along(WP1, 180, 5);
  const end = Object.assign(along(centre, 90, 5), { ident: "ARC" });
  nav.leg(WP1, end);
  for (let deg = 0; deg < 90; deg += 0.4) {
    const track = 90 + deg;
    pilot.set({
      "GPS GROUND TRUE TRACK": track,
      "GPS WP DESIRED TRACK": magnetic(track),
    });
    await world.run(1);
  }
  assert.deepEqual(sets(world).slice(before), []);
  await nav.fly(end, WP4, { seconds: 60 });
  assert.equal(world.cockpit.read(COURSE), shown(end, WP4));
});

flight(
  "an arc whose desired track is told in whole degrees, a wide one, and a hold leave the course",
  async (world, pilot) => {
    const nav = navigator(world);
    await toRunway(world, nav);
    await linesUp(pilot);
    await takesOff(pilot);
    await nav.fly(RW, WP1);
    const before = sets(world).length;
    const flies = async (track, told, seconds) => {
      pilot.set({
        "GPS GROUND TRUE TRACK": track,
        "GPS WP DESIRED TRACK": told,
      });
      await world.run(seconds);
    };
    const centre = along(WP1, 180, 12);
    nav.leg(WP1, Object.assign(along(centre, 60, 12), { ident: "ARC" }));
    for (let deg = 0; deg < 60; deg += 0.159) {
      await flies(90 + deg, Math.round(magnetic(90 + deg)), 1);
    }
    // To where it began, out and in, each a minute.
    nav.leg(WP2, WP2);
    for (const track of [270, 90, 270]) {
      await flies(track, magnetic(track), 60);
    }
    assert.deepEqual(sets(world).slice(before), []);
  },
);

flight(
  "points without a name, all USR, are each a leg's of their own",
  async (world, pilot) => {
    const nav = navigator(world);
    await toRunway(world, nav);
    await linesUp(pilot);
    await takesOff(pilot);
    await nav.fly(RW, WP1);
    const [a, b, c, d] = [WP1, WP2, WP3, WP4].map((p) =>
      Object.assign({}, p, { ident: "USR" }),
    );
    for (const [from, to] of [
      [a, b],
      [b, c],
      [c, d],
    ]) {
      await nav.fly(from, to);
      assert.equal(world.cockpit.read(COURSE), shown(from, to));
    }
  },
);

flight(
  "an ILS tuned and dialled out of its range, or the GPS in OBS mode: the course is the pilot's, over more than one point",
  async (world, pilot) => {
    const course = () => world.cockpit.read(COURSE);
    const nav = navigator(world);
    // One on NAV1 since the stand is not the pilot's for the approach.
    await toRunway(world, nav, { "NAV ACTIVE FREQUENCY:1": 110.5 });
    await linesUp(pilot);
    await takesOff(pilot);
    await nav.fly(RW, WP1);
    assert.equal(course(), 57);
    pilot.set({ "NAV ACTIVE FREQUENCY:1": 111.35, [COURSE]: 271 });
    await nav.fly(WP1, WP2);
    await nav.fly(WP2, WP3);
    await nav.fly(WP3, WP4);
    assert.equal(course(), 271);
    // Off it again, on no localizer's: turned on one leg of the GPS's alone.
    pilot.set({ "NAV ACTIVE FREQUENCY:1": 111.2 });
    await nav.fly(WP4, WP3);
    assert.equal(course(), 357);
    pilot.set({ "GPS OBS ACTIVE": 1, [COURSE]: 30 });
    await nav.fly(WP3, WP2);
    await nav.fly(WP2, WP1);
    assert.equal(course(), 30);
  },
);

flight(
  "legs flown by a VOR, its radials turned on each, don't leave the course to the pilot for the flight",
  async (world, pilot) => {
    const nav = navigator(world);
    await toRunway(world, nav, { "GPS DRIVES NAV1": 0, "NAV HAS NAV:1": 1 });
    await linesUp(pilot);
    await takesOff(pilot);
    for (const [from, to, radial] of [
      [RW, WP1, 50],
      [WP1, WP2, 110],
      [WP2, WP3, 80],
    ]) {
      await nav.fly(from, to, { seconds: 20 });
      pilot.set({ [COURSE]: radial });
      await nav.fly(from, to);
      assert.equal(world.cockpit.read(COURSE), radial);
    }
    pilot.set({ "GPS DRIVES NAV1": 1 });
    await nav.fly(WP3, WP4);
    assert.equal(world.cockpit.read(COURSE), 177);
  },
);

flight(
  "after a touch and go it stays the pilot's; after a landing and another line-up it goes to the same leg again",
  async (world, pilot) => {
    const { cockpit } = world;
    const nav = navigator(world);
    await toRunway(world, nav);
    await linesUp(pilot);
    await takesOff(pilot);
    await nav.fly(RW, WP1, { seconds: 60 });
    assert.equal(cockpit.read(COURSE), 57);
    const before = sets(world).length;
    pilot.set({ [COURSE]: 200 });
    await pilot.touchAndGo();
    await nav.fly(RW, WP1, { seconds: 60 });
    assert.equal(cockpit.read(COURSE), 200);
    assert.equal(sets(world).length, before);
    pilot.set({ [COURSE]: 57 });
    await pilot.land();
    // Off the runway, and back to its beginning.
    const { lat, lon } = along(EDAA, 0, 0.3);
    pilot.set({
      "PLANE LATITUDE": lat,
      "PLANE LONGITUDE": lon,
      "ON ANY RUNWAY": 1,
    });
    await pilot.stand(5);
    await linesUp(pilot);
    assert.equal(cockpit.read(COURSE), 87);
    await takesOff(pilot);
    await nav.fly(RW, WP1);
    assert.equal(cockpit.read(COURSE), 57);
  },
);

flight(
  "the leg back to where it took off, of the flight before or of a touch and go, is left alone, but at the end of a round trip",
  async (world, pilot) => {
    const { cockpit } = world;
    const nav = navigator(world);
    const home = Object.assign({}, EDAA, { ident: "EDAA" });
    await toRunway(world, nav);
    // The plan flown before still, whose last leg ends here.
    nav.leg(WP4, home);
    await linesUp(pilot);
    assert.equal(cockpit.read(COURSE), 87);
    await takesOff(pilot);
    nav.leg(WP4, home);
    pilot.set({ "GPS GROUND TRUE TRACK": 60 });
    await world.run(60);
    assert.equal(cockpit.read(COURSE), 87);
    assert.match(
      logged(world).join("\n"),
      /^GPS leg from WP4 to EDAA: .*: NAV1 course left alone, it leads back to where you took off$/,
    );
    // Away, and home on that leg, which the GPS had all the time.
    const out = along(WP4, 0, 1);
    for (let s = 0; s < 1200; s++) {
      const here = world.sim.position();
      if (distanceNm(here, out) < 0.3) {
        break;
      }
      pilot.set({ "GPS GROUND TRUE TRACK": courseTo(here, out) });
      await world.run(1);
    }
    assert.equal(cockpit.read(COURSE), 87);
    await nav.fly(WP4, home, { seconds: 90 });
    assert.equal(cockpit.read(COURSE), shown(WP4, home));
    // The route loaded in the air, and its way home.
    await nav.fly(RW, WP1);
    assert.equal(cockpit.read(COURSE), 57);
    await nav.fly(WP1, WP2);
    await nav.fly(WP2, home, { nm: 1 });
    assert.equal(cockpit.read(COURSE), shown(WP2, home));
  },
);

flight(
  "the leg of the flight before is left alone too after a stand with the engine running, and where it ends far along the runway; one that leads away isn't",
  async (world, pilot) => {
    const { cockpit } = world;
    const nav = navigator(world);
    const end = Object.assign(along(EDAA, 270, 2.2), { ident: "RW27" });
    await toRunway(world, nav);
    await linesUp(pilot);
    await takesOff(pilot);
    await nav.fly(RW, WP1, { seconds: 60 });
    assert.equal(cockpit.read(COURSE), 57);
    nav.leg(WP4, end);
    await pilot.land();
    await pilot.taxi(40);
    await pilot.stand(150);
    await pilot.taxi(40);
    await linesUp(pilot);
    const course = cockpit.read(COURSE);
    await takesOff(pilot);
    pilot.set({ "GPS GROUND TRUE TRACK": 60 });
    await world.run(60);
    assert.equal(cockpit.read(COURSE), course);
    assert.match(logged(world).join("\n"), /leads back to where you took off/);
    // Close to the airport, too.
    const near = Object.assign(along(RW09, 60, 2.5), { ident: "NEAR" });
    await pilot.land();
    await pilot.taxi(40);
    nav.leg(RW, near);
    await linesUp(pilot);
    await takesOff(pilot);
    await nav.fly(RW, near);
    assert.equal(cockpit.read(COURSE), 57);
  },
);

flight(
  "the app started again in flight leaves the leg's course, which may be the pilot's, and follows the next",
  async (world, pilot) => {
    const { cockpit, skyDemon } = world;
    const nav = navigator(world);
    skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
    pilot.powerOn();
    pilot.startEngine();
    pilot.set({
      "SIM ON GROUND": 0,
      "PLANE ALT ABOVE GROUND": 3000,
      "GPS DRIVES NAV1": 1,
      [COURSE]: 200,
      "PLANE LATITUDE": WP1.lat,
      "PLANE LONGITUDE": WP1.lon,
    });
    await nav.fly(WP1, WP2);
    assert.deepEqual(sets(world), []);
    await nav.fly(WP2, WP3);
    assert.equal(cockpit.read(COURSE), 87);
  },
  { begunInAir: true },
);

flight(
  "switched off, neither goes to the runway nor along the legs; SkyDemonConnect started again meanwhile stops neither",
  async (world, pilot) => {
    const { cockpit, server, skyDemonConnect } = world;
    const nav = navigator(world);
    server.cockpitBug = false;
    await toRunway(world, nav);
    await linesUp(pilot);
    await takesOff(pilot);
    await nav.fly(RW, WP1);
    assert.deepEqual([cockpit.read(BUG), cockpit.read(COURSE)], [78, 78]);
    server.cockpitBug = true;
    await nav.fly(WP1, WP2, { seconds: 60 });
    assert.equal(cockpit.read(COURSE), 117);
    skyDemonConnect.quit();
    await nav.fly(WP1, WP2);
    await nav.fly(WP2, WP3);
    assert.equal(cockpit.read(COURSE), 87);
    skyDemonConnect.start();
    await nav.fly(WP3, WP4);
    assert.equal(cockpit.read(COURSE), 177);
  },
);

// A route by two VORs, which a SID leads to: the leg to INN is 069°, on to
// LEG 137°.
const vor = (ident, freqMHz, at) =>
  Object.assign(simFac("V", ident, at.lat, at.lon), { ident, freqMHz });
const INN = vor("INN", 115, along(WP2, 45, 6));
const LEG = vor("LEG", 112.3, along(INN, 140, 6));
// The way on past INN, and the final of an approach by it, 020° true, which
// ends short of it.
const WP5 = Object.assign(along(INN, 90, 8), { ident: "WP5" });
const WP6 = Object.assign(along(WP5, 180, 5), { ident: "WP6" });
const FAF = Object.assign(along(INN, 200, 8), { ident: "FAF" });
const MAP = Object.assign(along(INN, 200, 3), { ident: "MAP" });
const NAV1 = "NAV ACTIVE FREQUENCY:1";
const CDI = "GPS DRIVES NAV1";
const [TO_INN, TO_LEG] = [shown(EDAA, INN), shown(INN, LEG)];

/** Has world's sim know the VORs, and returns the route by them. */
function byVors(world) {
  world.sim.facilities.push(INN, LEG);
  const points = [EDAA, INN, LEG, EDBB].map(({ lat, lon }, i) => ({
    lat,
    lon,
    type: i % 3 === 0 ? "Aerodrome" : "RadioAid",
  }));
  return route(EDAA, EDBB, { points });
}

/** toRunway, on the route by the VORs, the first of which NAV1 is on. */
async function toRunwayByVors(world, nav, vars) {
  const { cockpit } = world;
  await toRunway(world, nav, vars, byVors(world));
  assert.deepEqual([cockpit.read(NAV1), cockpit.read(COURSE)], [115, TO_INN]);
}

flight(
  "a route by VORs, NAV1 on its first: on GPS the course goes to the runway and each leg's of the SID, on NAV1 to the VOR's",
  async (world, pilot) => {
    const { cockpit, efb } = world;
    const page = efb.open();
    const nav = navigator(world);
    const course = () => cockpit.read(COURSE);
    const cdi = (gps) => pilot.set({ [CDI]: gps });
    assert.deepEqual([TO_INN, TO_LEG], [69, 137]);
    await toRunwayByVors(world, nav);
    await linesUp(pilot);
    assert.deepEqual([cockpit.read(BUG), course()], [87, 87]);
    efb.notifications.told(AT_TAKEOFF);
    await takesOff(pilot);
    await nav.fly(RW, WP1, { seconds: 60 });
    assert.equal(course(), 57);
    efb.notifications.told(
      "NAV1 course 057°, leg to WP1: it follows the GPS's legs",
    );

    // A flicker is no switch.
    const before = sets(world).length;
    cdi(0);
    await nav.fly(RW, WP1, { seconds: 2 });
    cdi(1);
    await nav.fly(RW, WP1, { seconds: 10 });
    assert.equal(sets(world).length, before);

    // Nor does a new leg's course come within one.
    nav.leg(WP1, WP4);
    await world.run(7);
    cdi(0);
    await world.run(2);
    assert.equal(sets(world).length, before);
    cdi(1);
    nav.leg(RW, WP1);
    await world.run(10);
    assert.equal(course(), 57);

    // To INN's, once, also over a new leg; back on GPS, to that one's.
    cdi(0);
    await nav.fly(RW, WP1, { seconds: 10 });
    assert.equal(course(), TO_INN);
    assert.match(
      page.said("setupValues"),
      /NAV1 course \| 069° \| leg to the VOR INN/,
    );
    await nav.fly(RW, WP1);
    await nav.fly(WP1, WP2, { seconds: 30 });
    assert.equal(course(), TO_INN);
    cdi(1);
    await nav.fly(WP1, WP2, { seconds: 1 });
    assert.equal(course(), TO_INN);
    await nav.fly(WP1, WP2, { seconds: 9 });
    assert.equal(course(), 117);
    // The same leg's again, too, and the second VOR's, flipped to.
    pilot.set({ [NAV1]: 112.3 });
    cdi(0);
    await nav.fly(WP1, WP2, { seconds: 10 });
    assert.equal(course(), TO_LEG);
    // Only as the CDI goes there, not as NAV1 is flipped later.
    pilot.set({ [NAV1]: 115 });
    await nav.fly(WP1, WP2, { seconds: 10 });
    assert.equal(course(), TO_LEG);
    cdi(1);
    await nav.fly(WP1, WP2, { seconds: 10 });
    assert.equal(course(), 117);
    assert.equal(sets(world).length, before + 4);
    await nav.fly(WP1, WP2);

    // On the way to INN by another course than the route's, that one stays.
    await nav.fly(WP2, INN, { seconds: 30 });
    assert.equal(course(), shown(WP2, INN));
    cdi(0);
    await nav.fly(WP2, INN, { seconds: 10 });
    assert.equal(course(), shown(WP2, INN));
    cdi(1);
    await nav.fly(WP2, INN, { nm: 1.5 });

    // Past it, as the GPS goes on before it or by where it is, the course of
    // the leg away from it stays, and before it that of an approach by it.
    for (const [from, to] of [
      [INN, WP5],
      [WP5, WP6],
      [WP6, WP4],
      [WP4, FAF],
    ]) {
      await nav.fly(from, to, { seconds: 10 });
      assert.equal(course(), shown(from, to));
      cdi(0);
      await nav.fly(from, to, { seconds: 10 });
      assert.equal(course(), shown(from, to));
      cdi(1);
      await nav.fly(from, to);
    }
    await nav.fly(FAF, MAP, { seconds: 30 });
    assert.equal(course(), 17);
    cdi(0);
    await nav.fly(FAF, MAP, { seconds: 10 });
    assert.equal(course(), 17);
    efb.notifications.toldNoMore(TOLD);
    assert.deepEqual(
      logged(world).map((l) => l.replace(/^GPS leg.*magnetic: /, "")),
      [
        "NAV1 course follows it as told",
        "NAV1 course left alone, the CDI isn't on GPS",
        "NAV1 course left alone, the CDI isn't on GPS, leg to WP2",
      ],
    );
  },
);

flight(
  "by VORs, a course the pilot turned stays as the CDI goes to NAV1 and back, until the next leg; so does one with a localizer tuned",
  async (world, pilot) => {
    const { cockpit } = world;
    const nav = navigator(world);
    const course = () => cockpit.read(COURSE);
    await toRunwayByVors(world, nav);
    await linesUp(pilot);
    await takesOff(pilot);
    await nav.fly(RW, WP1, { seconds: 60 });
    // Before the CDI goes to NAV1, and, on the next leg, after.
    pilot.set({ [COURSE]: 200 });
    await nav.fly(RW, WP1, { seconds: 5 });
    pilot.set({ [CDI]: 0 });
    await nav.fly(RW, WP1, { seconds: 10 });
    assert.equal(course(), 200);
    pilot.set({ [CDI]: 1 });
    await nav.fly(RW, WP1);
    assert.equal(course(), 200);
    // Nor as the next leg came and the CDI went at once.
    nav.leg(WP1, WP2);
    await world.run(5);
    pilot.set({ [CDI]: 0 });
    await nav.fly(WP1, WP2, { seconds: 30 });
    assert.equal(course(), 200);
    pilot.set({ [CDI]: 1 });
    await nav.fly(WP1, WP2, { seconds: 30 });
    assert.equal(course(), 117);
    pilot.set({ [CDI]: 0 });
    await nav.fly(WP1, WP2, { seconds: 10 });
    assert.equal(course(), TO_INN);
    pilot.set({ [COURSE]: 80 });
    await nav.fly(WP1, WP2, { seconds: 10 });
    pilot.set({ [CDI]: 1 });
    await nav.fly(WP1, WP2);
    assert.equal(course(), 80);
    await nav.fly(WP2, WP3, { seconds: 30 });
    assert.equal(course(), 87);
    // An ILS tuned, its course yet to be dialled: no VOR's.
    pilot.set({ [NAV1]: 110.3, "NAV HAS LOCALIZER:1": 1, [CDI]: 0 });
    await nav.fly(WP2, WP3, { seconds: 30 });
    assert.equal(course(), 87);
  },
);

flight(
  "by VORs, one tapped on the page and flipped to has the course of its leg on NAV1, one that isn't on the route none",
  async (world, pilot) => {
    const { cockpit, efb } = world;
    const page = efb.open();
    const nav = navigator(world);
    const course = () => cockpit.read(COURSE);
    await toRunwayByVors(world, nav);
    page.tapIn("log", "data-point", "2");
    page.tapIn("log", "data-tune", "nav 112.30");
    await pilot.stand(3);
    pilot.set({ [NAV1]: cockpit.read("NAV STANDBY FREQUENCY:1") });
    await linesUp(pilot);
    assert.equal(course(), 87);
    await takesOff(pilot);
    await nav.fly(RW, WP1, { seconds: 60 });
    assert.equal(course(), 57);
    pilot.set({ [CDI]: 0 });
    await nav.fly(RW, WP1);
    assert.equal(course(), TO_LEG);
    pilot.set({ [CDI]: 1, [NAV1]: 113.9 });
    await nav.fly(WP1, WP2, { seconds: 30 });
    assert.equal(course(), 117);
    pilot.set({ [CDI]: 0 });
    await nav.fly(WP1, WP2, { seconds: 30 });
    assert.equal(course(), 117);
  },
);

flight(
  "by VORs with the CDI on NAV1 the course stays the first's, also lined up; on GPS at the line-up and on NAV1 before the lift-off, it goes back in the air",
  async (world, pilot) => {
    const { cockpit, efb } = world;
    const nav = navigator(world);
    const course = () => cockpit.read(COURSE);
    await toRunwayByVors(world, nav, { [CDI]: 0 });
    await linesUp(pilot);
    assert.deepEqual([cockpit.read(BUG), course()], [87, TO_INN]);
    efb.notifications.told("Heading bug 087°, runway 09");
    await takesOff(pilot);
    await nav.fly(RW, WP1);
    // Past INN, which the flight after the landing goes to again.
    await nav.fly(INN, WP5, { seconds: 10 });
    assert.equal(sets(world).length, 1);
    assert.ok(
      logged(world).includes(
        "NAV1 course not set for runway 09: NAV1 is on a VOR of the route",
      ),
    );

    await pilot.land();
    const { lat, lon } = along(EDAA, 0, 0.3);
    pilot.set({
      "PLANE LATITUDE": lat,
      "PLANE LONGITUDE": lon,
      "ON ANY RUNWAY": 1,
      [CDI]: 1,
    });
    await pilot.stand(5);
    // The set-up's again, which the landing had it forget.
    pilot.tapSetUp();
    nav.leg(RW, WP1);
    await pilot.stand(30);
    await linesUp(pilot);
    assert.equal(course(), 87);
    pilot.set({ [CDI]: 0 });
    await pilot.stand(10);
    assert.equal(course(), 87);
    await takesOff(pilot);
    await nav.fly(RW, WP1);
    assert.equal(course(), TO_INN);
  },
);

flight(
  "by VORs, set up as it is lined up, the course goes to the runway on GPS, to the VOR's on NAV1, as a route saved again finds the CDI",
  async (world, pilot) => {
    const { cockpit, skyDemon } = world;
    const course = () => cockpit.read(COURSE);
    const planned = byVors(world);
    const again = async (levelFt) => {
      skyDemon.save(Object.assign({}, planned, { levelFt }));
      await pilot.stand(30);
    };
    pilot.set({ [CDI]: 1 });
    await linesUp(pilot);
    skyDemon.save(planned, { ago: 3600 });
    await pilot.prepare();
    assert.deepEqual([cockpit.read(NAV1), course()], [115, 87]);
    pilot.set({ [CDI]: 0 });
    await again(4000);
    assert.equal(course(), TO_INN);
    pilot.set({ [CDI]: 1 });
    await again(5000);
    assert.equal(course(), 87);
  },
);

flight(
  "by VORs, on the first's leg by another variation than the station's its course is the station's; on vectors to an approach by it that one's stays, also from the side; on a leg 8° off, the VOR's",
  async (world, pilot) => {
    const { cockpit } = world;
    const nav = navigator(world);
    const course = () => cockpit.read(COURSE);
    const cdi = (gps) => pilot.set({ [CDI]: gps });
    INN.magneticVariation = 5; // 5° west, the sim's variation 3° east
    try {
      await toRunway(world, nav, {}, byVors(world));
      const to = TO_INN + 8;
      assert.equal(course(), to);
      await linesUp(pilot);
      await takesOff(pilot);
      await nav.fly(EDAA, INN, { seconds: 30 });
      assert.equal(course(), TO_INN);
      cdi(0);
      await nav.fly(EDAA, INN, { seconds: 10 });
      assert.equal(course(), to);
      cdi(1);

      // A leg that ends well before INN and leads by it.
      const by = courseTo(world.sim.position(), INN) - 8;
      const WP7 = along(world.sim.position(), by, 2);
      WP7.ident = "WP7";
      await nav.fly(null, WP7, { seconds: 30 });
      assert.equal(course(), Math.round(magnetic(by)));
      cdi(0);
      await nav.fly(null, WP7, { seconds: 10 });
      assert.equal(course(), to);
      cdi(1);

      // The final's, 4 NM off it.
      nav.leg(FAF, MAP);
      const { lat, lon } = along(FAF, 290, 4);
      pilot.set({ "PLANE LATITUDE": lat, "PLANE LONGITUDE": lon });
      await world.run(10);
      assert.equal(course(), 17);
      cdi(0);
      await world.run(10);
      assert.equal(course(), 17);
    } finally {
      delete INN.magneticVariation;
    }
  },
);

for (const avionics of ["G1000", "G3000", "G3X Touch"]) {
  flight(
    "with a " + avionics + " the course is the avionics'",
    async (world, pilot) => {
      const nav = navigator(world);
      await toRunway(world, nav);
      await linesUp(pilot);
      world.efb.notifications.told(/Heading bug 087°, runway 09$/);
      await takesOff(pilot);
      await nav.fly(RW, WP1);
      await nav.fly(WP1, WP2);
      // Nor until its route plugin asks SkyDemonConnect again.
      world.skyDemonConnect.quit();
      await world.run(2);
      world.skyDemonConnect.start();
      await nav.fly(WP2, WP3);
      assert.deepEqual(sets(world), [78]);
      assert.deepEqual(logged(world), []);
    },
    { avionics },
  );
}
