// Unit tests of the trip from the side, drawn on the EFB app's pages Plan and
// Flight, and of what the Tracker says for it: see draw.js and trip.js. See
// load.js and efb-helpers.js.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { plain } = require("./load.js");
const { app, checkDrawing, DRAWS, viewed } = require("./efb-helpers.js");

const scope = app();
const { legsOf, redraw, rhumbLine, tripOf } = scope;

const NM = 1 / rhumbLine({ lat: 50, lon: 8 }, { lat: 51, lon: 8 }).nm;
const DA40 = {
  climbFpm: 800,
  climbFpmCeiling: 150,
  ceilingFt: 16400,
  climbKias: 76,
  climbBurn: 34,
  descentFpm: 600,
  descentKias: 115,
  descentBurn: 14,
  trueAirspeed: true,
  entries: [
    { levelFt: 0, kt: 112, burn: 20 },
    { levelFt: 12000, kt: 134, burn: 20 },
  ],
};
const BARE = Object.assign({}, DA40, { climbFpm: 0, descentFpm: 0 });
const FIELDS = { fromFt: 200, toFt: 400, toKnown: true };
// The widths of the EFB's page and of the browser's window, as EFB px.
const ROOMS = [
  { w: 434, font: 24, scale: 1 },
  { w: 556, font: 24, scale: 1 },
  { w: 840, font: 28, scale: 1 },
  { w: 504, font: 24, scale: 0.5 },
  { w: 474, font: 24, scale: 0.5 },
];

/** A route due north of legs, [NM, altitude, more], see ServerRoute. */
function routeOf(legs, more) {
  let nm = 0;
  const points = legs.map(([way, levelFt, point]) => {
    nm += way;
    return Object.assign({ lat: 50 + nm * NM, lon: 8, levelFt }, point);
  });
  return Object.assign(
    {
      id: "r",
      name: "EDAA-EDBB",
      fuelUnit: "L",
      points: [{ lat: 50, lon: 8, levelFt: 0 }].concat(points),
      performance: DA40,
      loads: [],
    },
    more,
  );
}

/** route as the page has it, its points named by names, in their order. */
function details(route, names = []) {
  const idents = route.points.map((_, i) => names[i] || null);
  return {
    route,
    plan: scope.safeLoadPlan(route),
    legs: legsOf(
      route,
      route.points.map(() => null),
      idents,
      FIELDS,
    ),
  };
}

const MAGENTA = "#f58cf5";

const fl = (ft) => [ft, { flightLevel: true }];
const LEGS = [
  [6, 2500],
  [20, 4500],
  [35, 3500],
  [8, 3500],
];
const ALTERNATE = { code: "EDCC", lat: 50 + 49 * NM, lon: 8.3, levelFt: 4500 };
const names = (n) => [
  "EDAA",
  ...Array.from({ length: n - 1 }, (_, i) => "POI" + i),
  "EDBB",
];
const ROUTES = {
  "of a few legs": [routeOf(LEGS), names(4)],
  "of one leg": [routeOf([[60, 4500]]), names(1)],
  "of many legs": [
    routeOf(
      Array.from({ length: 14 }, (_, i) => [
        3 + (i % 5),
        1500 + 1000 * (i >> 2),
      ]),
    ),
    names(14),
  ],
  "at flight levels": [
    routeOf([
      [20, ...fl(9000)],
      [60, ...fl(11000)],
      [50, ...fl(11000)],
    ]),
    names(3),
  ],
  "too short for its altitude": [routeOf([[4, 9500]]), names(1)],
  "without names": [routeOf(LEGS), []],
  "without figures of the climb and the descent": [
    routeOf(LEGS, { performance: BARE }),
    names(4),
  ],
  "without a performance": [routeOf(LEGS, { performance: null }), names(4)],
};

/**
 * Flies route from nmFrom to nmTo, its end without, at the altitude of ft(NM
 * along), at 120 kt north, then, with to, straight there for a while, and on to
 * each of then, as the Tracker sees it: its live log each ten seconds, with the
 * sim's values besides changed by sim(altitude, NM along).
 */
function flown(
  route,
  ft,
  { nmFrom = 0, nmTo, to, then = [], sim, fields = FIELDS } = {},
) {
  const state = {
    "E:ZULU TIME": 36000,
    "NUMBER OF ENGINES": 1,
    "ENG COMBUSTION:1": 1,
    "ENG FUEL FLOW GPH:1": 6,
    "FUEL TOTAL QUANTITY": 40,
    "FUEL WEIGHT PER GALLON": 6,
    "SIM ON GROUND": 1,
    "PLANE LATITUDE": route.points[0].lat,
    "PLANE LONGITUDE": 8,
    "PLANE ALTITUDE": FIELDS.fromFt,
  };
  const tracker = new scope.Tracker((name) => state[name] || 0);
  const tick = () => {
    state["E:ZULU TIME"]++;
    return tracker.tick(route, null, undefined, fields).live;
  };
  tick();
  tick();
  const all = route.points
    .slice(1)
    .reduce((nm, p, i) => nm + rhumbLine(route.points[i], p).nm, 0);
  const said = [];
  const by = 120 / 3600;
  let nm = nmFrom;
  let was = NaN;
  const at = (lat, lon, track, alt) => {
    Object.assign(state, {
      "SIM ON GROUND": 0,
      "PLANE ALT ABOVE GROUND": 1000,
      "GROUND VELOCITY": 120,
      "AIRSPEED TRUE": 120,
      "GPS GROUND TRUE TRACK": track,
      "PLANE LATITUDE": lat,
      "PLANE LONGITUDE": lon,
      "PLANE ALTITUDE": alt,
      "VERTICAL SPEED": Number.isFinite(was) ? (alt - was) * 60 : 0,
    });
    Object.assign(state, sim ? sim(alt, nm) : {});
    was = alt;
    const live = tick();
    if (said.length === 0 || state["E:ZULU TIME"] % 10 === 0) {
      said.push(live);
    }
  };
  for (; nm < (nmTo || all) - 0.1; nm += by) {
    at(50 + nm * NM, 8, 0, ft(nm));
  }
  let from = { lat: 50 + nm * NM, lon: 8 };
  for (const there of to ? [to, ...then] : []) {
    const line = rhumbLine(from, there);
    const place = (way) => ({
      lat: from.lat + ((there.lat - from.lat) * way) / line.nm,
      lon: from.lon + ((there.lon - from.lon) * way) / line.nm,
    });
    for (let way = 0; way < 12; way += by) {
      const { lat, lon } = place(way);
      at(lat, lon, line.track, ft(nm));
    }
    from = place(12);
  }
  return said;
}

/** drawing's words, a text after the other. */
const words = ({ marks }) =>
  marks
    .filter((mark) => mark.tag === "text")
    .map((mark) => mark.words.map(([text]) => text).join(""));

/** What trip says of what comes next. */
const saysOf = (trip) =>
  plain(words(trip)).filter((t) => /^(At|To|Descend|Needs|Top) /.test(t));

/** What the page Flight says of d along said, each once in turn. */
function saidOf(d, said) {
  const all = said.map((live) => saysOf(tripOf(d, live, ROOMS[2])).join("; "));
  return all.filter((text, i) => text !== all[i - 1]);
}

/** Those of texts in feet, or, with unit, in ft/min. */
const feetIn = (texts, unit = "ft(?!/)") =>
  (
    texts.join("; ").match(new RegExp("[\\d,]+(?= " + unit + ")", "g")) || []
  ).map((ft) => Number(ft.replace(",", "")));

/** The next point's dot or ring in trip. */
const nextOf = ({ marks }) =>
  marks
    .map((mark) => mark.at)
    .find((at) => at.cx && [at.fill, at.stroke].includes(MAGENTA));

/** The px in a drawing w wide of what is nm along a trip of total NM. */
const wholeAt = (nm, total, w) => 11 + (nm / total) * (w - 22);
/** The same where it shows the last 30 NM alone. */
const nearAt = (nm, total, w) => 23 + ((nm - total + 30) / 30) * (w - 34);

/** The dots and rings of trip, their places in px. */
const dotsOf = (trip) =>
  plain(trip.marks.filter(({ tag }) => tag === "circle")).map(
    ({ at }) => at.cx,
  );

/** Where the aircraft of trip is, in px. */
const planeOf = (trip) =>
  Number(
    trip.marks.find(({ at }) => at.transform).at.transform.match(/\((\d+)/)[1],
  );

/** Checks that trip keeps to its box, and its texts apart. */
const check = (trip, what) => checkDrawing(scope, trip, what);

test("tripOf: planned and all along each flight, all of it in its box, no text over another", () => {
  const over = (nm) => 1000 + 200 * nm;
  for (const [name, [route, idents]] of Object.entries(ROUTES)) {
    const d = details(route, idents);
    const { path } = d.legs;
    const planned = path
      ? (nm) => scope.ftAt(path, nm)
      : (nm) => Math.min(4500, 300 * nm + 200);
    const flights = [
      flown(route, planned),
      flown(route, (nm) => planned(nm) + 900),
      flown(route, over),
      flown(route, () => 1500, { nmFrom: 2 }),
    ];
    for (const room of ROOMS) {
      const what = name + ", " + room.w + " wide";
      const plan = tripOf(d, null, room);
      check(plan, what);
      for (const [i, flight] of flights.entries()) {
        flight.forEach((live, j) => {
          if (j % 5 !== 0) {
            return;
          }
          const trip = tripOf(d, live, room);
          const at = what + ", flight " + i + ", " + j * 10 + " s";
          check(trip, at);
          // No altitude but one planned, or 1,000 ft above the field.
          const levels = d.legs.legs.map((leg) => leg.levelFt).concat(1400);
          for (const ft of feetIn(saysOf(trip))) {
            assert.ok(levels.includes(ft), at + ": " + saysOf(trip));
          }
          // The next point is as far ahead of the aircraft as the page says.
          const { nm: way } = live.at[live.at.length - 1];
          const total = Math.max(way, d.legs.nm);
          const here = total - way + live.at[live.legIndex].nm;
          // The last 30 NM alone, of a trip of 40 or more.
          const near = way <= 30 && total >= 40;
          assert.equal(trip.near, near, at);
          const x = (near ? nearAt : wholeAt)(here, total, room.w);
          assert.ok(Math.abs(nextOf(trip).cx - x) <= 1, at);
          // Its height never changes, so that nothing below it moves.
          assert.equal(trip.h, tripOf(d, flight[0], room).h, at);
        });
      }
    }
  }
});

test("tripOf: on a diversion the plan ends where it began, and the way there is as long as that to the alternate then", () => {
  for (const performance of [DA40, BARE]) {
    const route = routeOf(LEGS, { alternate: ALTERNATE, performance });
    const d = details(route, names(4));
    // Turned off as the destination is near.
    const said = flown(route, () => 3500, { nmTo: 66, to: ALTERNATE });
    const first = said.findIndex(({ alternate }) => alternate && alternate.to);
    assert.ok(first > 0);
    const began = plain(said[first].alternate.to.began);
    assert.ok(Math.abs(began.along - 65) < 3, JSON.stringify(began));
    for (const live of said.slice(first)) {
      assert.deepEqual(plain(live.alternate.to.began), began);
      for (const room of ROOMS) {
        const trip = tripOf(d, live, room);
        check(trip, "diverted, " + room.w);
        const last = trip.marks.filter((mark) => mark.tag === "circle").pop();
        assert.equal(last.at.stroke, MAGENTA);
        assert.ok(words(trip).includes("EDCC"));
        assert.ok(!words(trip).includes("EDBB"));
      }
    }
  }
});

test("tripOf: what the page says of it in words", () => {
  const room = ROOMS[2];
  const route = routeOf(LEGS);
  const d = details(route, names(4));
  const { path } = d.legs;
  assert.deepEqual(plain(words(tripOf(d, null, room))), [
    "4,500 ft",
    "3,500 ft",
    "EDBB",
    "EDAA",
    "POI0",
    "POI1",
    "POI2",
    "Descend at 33 min, 7.0 NM before",
    "Top of climb 6 min",
  ]);
  // Bare of the figures no climb or descent is told.
  const bare = details(routeOf(LEGS, { performance: BARE }), names(4));
  assert.equal(bare.legs.path, null);
  const texts = words(tripOf(bare, null, room));
  assert.ok(
    texts.includes("4,500 ft") && !texts.some((t) => /climb|Descend/.test(t)),
  );
  // In flight, what comes next, by the drawing's order.
  const said = flown(route, (nm) => scope.ftAt(path, nm));
  const all = said.map((live) =>
    saysOf(tripOf(d, live, room))
      .join("; ")
      .replace(/\d[\d.]* NM · [\d:]+ min|\d+ ft\/min/g, "#"),
  );
  assert.deepEqual(
    all.filter((text, i) => text !== all[i - 1]),
    [
      // Until it climbs, as planned.
      "Descend at 33 min, 7.0 NM before; Top of climb 6 min",
      "At 4,500 ft in #",
      "To 3,500 ft in #",
      // Until it goes down.
      "Descend now to 3,500 ft",
      "At 3,500 ft in #",
      "Descend in #",
      "Descend now: # to 1,400 ft at EDBB",
      "Needs # to 1,400 ft at EDBB",
      // Not in the last mile.
      "",
    ],
  );
});

test("tripOf: none without an altitude, a leg or a width, or where the aircraft isn't known to be", () => {
  const [room] = ROOMS;
  const flat = details(routeOf(LEGS.map(([nm]) => [nm, 0])), names(4));
  assert.equal(tripOf(flat, null, room), null);
  const d = details(routeOf(LEGS), names(4));
  assert.equal(tripOf(d, null, null), null);
  assert.equal(tripOf(d, { legIndex: 1, at: [] }, room), null);
});

test("Tracker: the trip's line ends as the page's time to the destination does", () => {
  const route = routeOf(LEGS);
  const path = legsOf(route, [], null, FIELDS).path;
  for (const live of flown(route, (nm) => scope.ftAt(path, nm) + 400)) {
    if (!live.trip || !live.trip.path) {
      continue;
    }
    const [nm, ft, sec] = live.trip.path[live.trip.path.length - 1];
    const end = live.at[live.at.length - 1];
    assert.ok(Math.abs(nm - end.nm) < 0.01, nm + ", " + end.nm);
    assert.ok(Math.abs(sec - end.ete) < 1, sec + ", " + end.ete);
    assert.ok(ft > 1399, String(ft));
  }
});

test("Tracker: the trip's altitude is the altimeter's, on standard pressure to a flight level, and the leg's where near it", () => {
  const low = routeOf([[60, 4500]]);
  const high = routeOf([[60, ...fl(9000)]]);
  const trip = (route, ft, sim) => {
    const said = flown(route, () => ft, { nmFrom: 20, nmTo: 21, sim });
    return plain(said[said.length - 1].trip);
  };
  const as = (values) => () => values;
  for (const [what, route, ft, values, want] of [
    ["without another", low, 5200, {}, 5200],
    [
      "the altimeter's",
      low,
      4300,
      { "INDICATED ALTITUDE CALIBRATED": 4900 },
      4900,
    ],
    [
      "not a wrong one",
      low,
      5200,
      { "INDICATED ALTITUDE CALIBRATED": 29 },
      5200,
    ],
    [
      "not that of standard pressure",
      low,
      5200,
      { "PRESSURE ALTITUDE": 4500 },
      5200,
    ],
    ["to a flight level", high, 9800, { "PRESSURE ALTITUDE": 9300 }, 9300],
    ["on it", high, 9800, { "PRESSURE ALTITUDE": 9100 }, 9000],
    ["250 ft off", low, 4750, {}, 4500],
    ["251 ft off", low, 4751, {}, 4751],
    ["below it", low, 4250, {}, 4500],
  ]) {
    const { ft: got, path } = trip(route, ft, as(values));
    assert.equal(got, want, what);
    // Level from there on, but where it climbs to the level planned.
    assert.equal(path[0][1], want, what);
    if (want <= (route === low ? 4500 : 9000) + 1) {
      assert.equal(path[1][1], want, what);
      assert.ok(path.length === 3, what + ": " + path.join(" "));
    }
  }
});

test("drawsSvg: whether SVG that comes as HTML is drawn", () => {
  const by = (document) => app({}, { document }).drawsSvg();
  assert.equal(scope.drawsSvg(), false);
  assert.equal(by(DRAWS), true);
  assert.equal(by({ createElement: () => ({}) }), false);
  const rect = (more) => ({
    createElement: () => ({ firstChild: { firstChild: more } }),
  });
  assert.equal(by(rect({ getBBox: () => {} })), false);
  assert.equal(by(rect({ namespaceURI: "http://www.w3.org/2000/svg" })), false);
});

/** A page that shows route, planned, 936 px wide, by an engine as document. */
function shown(document) {
  const v = viewed({}, { document });
  v.r.main.instance.clientWidth = 888;
  v.r.root.instance.clientWidth = 936;
  v.sender.details.set(details(routeOf(LEGS), names(4)));
  v.view.measure();
  return v;
}

test("view: without SVG the pages are those with the figures", () => {
  const { r, sender } = shown(undefined);
  assert.match(r.planHead.instance.innerHTML, /sdc-figures/);
  assert.match(r.planHead.instance.innerHTML, /Altitude/);
  assert.doesNotMatch(r.planHead.instance.innerHTML, /svg|sdc-top/);
  sender.live.set(flown(routeOf(LEGS), () => 3000)[20]);
  assert.equal(r.nextTrip.instance.innerHTML, "");
  assert.equal(r.nextTrip.instance.style.display, "none");
  assert.ok(!r.nextEnd.instance.classes.has("sdc-drawn"));
});

test("view: the trip on the page Plan, with the distance and the time beside the route's name", () => {
  const { r } = shown(DRAWS);
  const html = r.planHead.instance.innerHTML;
  assert.match(
    html,
    /^<div class="sdc-top"><div class="sdc-big">EDAA-EDBB<\/div><div class="sdc-value"><span>69.NM<\/span><span>[^<]*min<\/span><span>2,500.ft to 4,500.ft<\/span><\/div><\/div>/,
  );
  assert.match(html, /<svg class="sdc-drawing" width="100%"/);
  assert.match(r.aboutMore.instance.innerHTML, /still air, without terrain/);
});

test("view: the trip on the page Flight keeps its elements, and is written only where it changed", () => {
  const { r, sender, view } = shown(DRAWS);
  const box = r.nextTrip.instance;
  let writes = 0;
  let sets = 0;
  let html = "";
  // The element, as the HTML makes it.
  const element = (drawing) => ({
    childNodes: drawing.marks.map((mark) => ({
      setAttribute: () => sets++,
      childNodes: (mark.words || []).map(() => ({
        setAttribute: () => sets++,
        set textContent(_) {
          sets++;
        },
      })),
    })),
  });
  Object.defineProperty(box, "innerHTML", {
    get: () => html,
    set: (v) => {
      writes++;
      html = v;
      box.firstChild = v ? element(view.trip) : null;
    },
  });
  const route = routeOf(LEGS);
  const { path } = legsOf(route, [], null, FIELDS);
  const said = flown(route, (nm) => scope.ftAt(path, nm));
  const one = said[40];
  sender.live.set(one);
  assert.equal(writes, 1);
  assert.ok(r.nextEnd.instance.classes.has("sdc-drawn"));
  sender.live.set(Object.assign({}, one));
  view.showNext();
  assert.deepEqual([writes, sets], [1, 0]);
  // A second on, in cruise: the text, the aircraft, not all.
  const [, next] = said.slice(40);
  sender.live.set(next);
  assert.equal(writes, 1);
  assert.ok(sets > 0 && sets < 20, String(sets));
  // The whole flight: anew where there are other elements alone.
  for (const live of said) {
    sender.live.set(live);
  }
  assert.ok(writes < 20, String(writes));
});

/** The altitude at nm of a way that is at to ft at toNM, ft lower a mile. */
const downTo = (to, toNM, ft) => (nm) => to + Math.max(0, toNM - nm) * ft;

test("tripOf: an altitude has its place in the drawing, else the page says it", () => {
  const all = (legs, room = ROOMS[2]) =>
    tripOf(details(routeOf(legs), names(legs.length)), null, room).all;
  assert.equal(all([[60, 4500]]), true);
  // Climbed to and left at once, or climbed through.
  assert.equal(all([[15, 4500]]), false);
  assert.equal(
    all([
      [6, 2500],
      [40, 4500],
    ]),
    false,
  );
  const [many, idents] = ROUTES["of many legs"];
  assert.equal(tripOf(details(many, idents), null, ROOMS[0]).all, false);
});

test("tripOf: a pilot level below the altitude planned reads of no other altitude, and the line is level", () => {
  const route = routeOf([[60, 4500]]);
  const d = details(route, names(1));
  const said = flown(route, (nm) => Math.min(3486, 200 + 400 * nm));
  const levelAt = 30;
  const seen = new Set();
  said.slice(levelAt).forEach((live, i) => {
    // The climb is over within some seconds, its line a minute later.
    if (i > 2) {
      assert.doesNotMatch(saysOf(tripOf(d, live, ROOMS[2])).join(), /^At/);
    }
    seen.add(Math.max(...live.trip.path.map((corner) => corner[1])));
  });
  // It is that to the altitude planned, then level, nothing between.
  assert.deepEqual(
    [...seen].map((ft) => Math.round(ft)),
    [4500, 3486],
  );
});

test("tripOf: no altitude and no rate where nobody knows how high the trip's end is", () => {
  const route = routeOf([[60, 4500]]);
  const ft = (nm) => Math.min(4500, 200 + 400 * nm, 1000 + 300 * (58 - nm));
  const fields = { fromFt: 200, toFt: 0, toKnown: false };
  const unknown = Object.assign(details(route, names(1)), {
    legs: legsOf(route, [], ["EDAA", "EDBB"], fields),
  });
  assert.equal(unknown.legs.toKnown, false);
  const late = (nm) => Math.min(4500, 200 + 400 * nm);
  for (const by of [ft, late]) {
    const said = saidOf(unknown, flown(route, by, { fields }));
    assert.deepEqual(feetIn(said, "ft/min"), []);
    assert.ok(
      feetIn(said).every((ft) => ft === 4500),
      said.join("\n"),
    );
    assert.equal(said.includes("Descend now"), by === late, said.join("\n"));
  }
  const diverting = routeOf(LEGS, { alternate: ALTERNATE });
  const d = details(diverting, names(4));
  const on = flown(diverting, () => 3500, {
    nmTo: 66,
    to: ALTERNATE,
    then: [ALTERNATE],
  });
  const diverted = on.filter(({ alternate }) => alternate && alternate.to);
  const said = saidOf(d, diverted);
  assert.ok(said.includes("Descend now"), said.join("\n"));
  assert.doesNotMatch(said.join(), /ft/);
});

test("legsOf: whether the sim has the destination's elevation", () => {
  const route = routeOf([[60, 4500]]);
  const at = (altitude) => ({
    icao: "A      EDBB ",
    altitude,
    runways: [],
  });
  const known = (fac) => legsOf(route, [null, fac]).toKnown;
  assert.equal(known(null), false);
  assert.equal(known(at(undefined)), false);
  assert.equal(known(at(0)), true);
});

test("tripOf: the rate is that from the altitude flown, and none is told that nobody can fly", () => {
  const low = routeOf([
    [30, 4500],
    [30, 2000],
  ]);
  const d = details(low, names(2));
  /** Each rate told along said, with the one that is right. */
  const rates = (said) =>
    said.flatMap((live) => {
      const [rate] = feetIn(saysOf(tripOf(d, live, ROOMS[2])), "ft/min");
      const { altFt } = live.trip;
      const { nm, ete } = live.at[live.at.length - 1];
      const right = ((altFt - 1400) / ete) * 60;
      return rate ? [{ rate, right, nm }] : [];
    });
  // Down at 300 and 400 ft/min from 2,000 ft, through the 250 ft that are on it.
  const steady = [150, 200].flatMap((ft) => {
    const by = (nm) => Math.min(2000, 1400 + ft * (60 - nm));
    return rates(flown(low, by, { nmFrom: 25 }));
  });
  assert.ok(steady.length > 5);
  for (const { rate, right } of steady) {
    assert.ok(Math.abs(rate - right) < 15, rate + ", " + right);
  }
  // Held overhead, a little high, and there already.
  for (const ft of [1414, 1900, 2400, 3300]) {
    const said = flown(low, () => ft, { nmFrom: 25 });
    const told = rates(said);
    assert.ok(
      told.every((r) => r.nm >= 1 && r.rate <= 1500),
      ft + " ft",
    );
    assert.equal(told.length > 0, ft > 1500, ft + " ft");
    if (ft < 1500) {
      const last = said.filter((live) => live.at[2].nm < 29);
      assert.deepEqual(saidOf(d, last), [""]);
    }
  }
  // Gone around over the field, climbing at 700 ft/min.
  const around = flown(low, (nm) => (nm < 57 ? 1400 : 1400 + 350 * (nm - 57)), {
    nmFrom: 25,
    nmTo: 63,
  });
  assert.deepEqual(
    rates(around.filter((live) => live.trip.does === "climbs")),
    [],
  );
});

test("tripOf: from a flight level the descent is counted by the altimeter", () => {
  const route = routeOf([[60, ...fl(9500)]]);
  const d = details(route, names(1));
  for (const off of [600, -600]) {
    const sim = (alt) => ({ "PRESSURE ALTITUDE": alt + off });
    const says = (ft, nmFrom, nmTo) => {
      const said = flown(route, ft, { nmFrom, nmTo, sim });
      const live = said[said.length - 1];
      return { live, says: saysOf(tripOf(d, live, ROOMS[2])) };
    };
    // On it, it is drawn on it, down to the field where that is.
    const on = says(() => 9500 - off, 20, 22).live.trip;
    assert.equal(on.ft, 9500);
    assert.equal(on.path[0][1], 9500);
    assert.ok(Math.abs(on.path[on.path.length - 1][1] - 1400) < 1);
    assert.equal(on.altFt, 9500 - off);
    // As far before the field as from the same altitude without a flight level.
    const [begin] = on.path.slice(-2);
    const same = details(routeOf([[60, 9500 - off]]), names(1)).legs.path;
    const [as] = same.slice(-2);
    const before = begin[0] - on.path[on.path.length - 1][0];
    assert.ok(
      Math.abs(before - (as[0] - 60)) < 1,
      before + ", " + (as[0] - 60),
    );
    // The climb to it ends where the altimeter shows as much.
    const climbs = (level) => {
      const up = routeOf([[60, ...level]]);
      const all = flown(up, (nm) => 200 + 400 * nm, { nmTo: 6, sim });
      return all[all.length - 1].trip.path[1];
    };
    const [flight, plan] = [climbs(fl(9500)), climbs([9500 - off])];
    assert.ok(Math.abs(flight[0] - plan[0]) < 0.01, flight + ", " + plan);
    assert.ok(Math.abs(flight[1] - 9500) < 1, String(flight[1]));
    // Almost down to the 1,400 ft there is nothing left to say.
    assert.deepEqual(says(downTo(1400, 60, 34), 50, 57.8).says, []);
  }
});

test("tripOf: a change of a few feet is none", () => {
  const route = routeOf([
    [30, 4500],
    [30, 3500],
  ]);
  const d = details(route, names(2));
  const said = flown(route, () => 3486, { nmFrom: 20, nmTo: 30 }).slice(3);
  assert.ok(said.length > 20);
  for (const live of said) {
    assert.match(
      saysOf(tripOf(d, live, ROOMS[2])).join(),
      /^Descend in [^;]*$/,
    );
  }
});

test("tripOf: held past where the way down to a lower altitude begins, it says to go down, and not when it gets there", () => {
  for (const [legs, ft, goal] of [
    [
      [
        [40, 9500],
        [60, 4500],
      ],
      9500,
      "4,500",
    ],
    [
      [
        [26, 4500],
        [35, 3500],
      ],
      4500,
      "3,500",
    ],
  ]) {
    const [[turn]] = legs;
    const route = routeOf(legs);
    const d = details(route, names(2));
    const now = "Descend now to " + goal + " ft";
    const kinds = (said) =>
      saidOf(d, said)
        .map((text) => text.replace(/ in .*/, ""))
        .filter((text, i, all) => text !== all[i - 1]);
    // Held to the point, where the next leg's altitude is another matter.
    const level = flown(route, () => ft, { nmFrom: 15, nmTo: turn - 1 });
    assert.deepEqual(kinds(level.slice(2)), ["To " + goal + " ft", now]);
    // Begun late, it says when it gets there again once it goes down.
    const from = turn - 2;
    const late = (nm) =>
      Math.max(ft - 1000, Math.min(ft, ft - 300 * (nm - from)));
    const down = flown(route, late, { nmFrom: 15, nmTo: turn - 0.4 });
    assert.deepEqual(kinds(down.slice(2)), [
      "To " + goal + " ft",
      now,
      "At " + goal + " ft",
    ]);
    // Climbing on, it says neither.
    const up = (nm) => ft + Math.max(0, 300 * (nm - from));
    const climbs = flown(route, up, { nmFrom: 15, nmTo: turn - 0.4 });
    const last = climbs[climbs.length - 1];
    assert.equal(last.trip.does, "climbs");
    assert.doesNotMatch(saysOf(tripOf(d, last, ROOMS[2])).join(), /now|At /);
    // It fits in every room.
    for (const room of ROOMS) {
      const drawing = tripOf(d, level[level.length - 1], room);
      check(drawing, now);
      assert.deepEqual(saysOf(drawing), [now]);
    }
  }
});

test("tripOf: gone down early or steeply, it says the rate that is left, not when to begin", () => {
  const route = routeOf([[60, 4500]]);
  const d = details(route, names(1));
  // 14 NM before the field, at 500 ft/min; and 9 NM before it, at 1,000.
  for (const [nm, ft] of [
    [46, 250],
    [51, 500],
  ]) {
    const down = (at) => Math.max(1400, Math.min(4500, 4500 - ft * (at - nm)));
    const said = flown(route, down, { nmFrom: 30 });
    const going = said.filter(
      (live) =>
        down(live.trip.at) !== 4500 &&
        live.trip.altFt < 4200 &&
        live.trip.altFt > 1500,
    );
    assert.ok(going.length > 5);
    for (const live of going) {
      const [says] = saysOf(tripOf(d, live, ROOMS[2]));
      assert.match(says, /^Needs [\d,]+ ft\/min to 1,400 ft at EDBB$/);
    }
    // Level at the 1,000 ft above the field, there is nothing to say.
    const there = said.filter((live) => live.trip.altFt <= 1400).slice(2);
    assert.ok(there.length > 2);
    assert.deepEqual(saidOf(d, there), [""]);
  }
  // Down to a lower altitude of a point ahead, long before it: no word of
  // where to begin that.
  const steps = routeOf([
    [40, 4500],
    [40, 2500],
  ]);
  const by = (nm) => Math.max(2500, Math.min(4500, 4500 - 250 * (nm - 20)));
  const said = flown(steps, by, { nmFrom: 10, nmTo: 38 });
  const going = said.filter(
    ({ trip }) => trip.altFt < 4200 && trip.altFt > 2800,
  );
  assert.deepEqual(saidOf(details(steps, names(2)), going), [""]);
  const level = said.filter(({ trip }) => trip.altFt <= 2500).slice(3);
  assert.match(saidOf(details(steps, names(2)), level)[0], /^Descend in/);
});

test("tripOf: level flight at the edge of its height doesn't scale it to and fro", () => {
  const route = routeOf([[60, 4500]]);
  const d = details(route, names(1));
  const said = flown(route, (nm) => 5200 + 30 * Math.sin(nm * 7), {
    nmFrom: 10,
    nmTo: 30,
  });
  const plans = new Set();
  let was = null;
  for (const live of said) {
    was = tripOf(d, live, ROOMS[2], was);
    plans.add(was.topFt);
    // The plan is the grey line.
    const plan = was.marks.find(({ at }) => at.stroke === "#8791a2");
    plans.add(plan.at.d);
  }
  assert.ok(plans.size <= 4, [...plans].join("\n"));
  // It grows, and falls again once the aircraft is well below.
  const top = (ft) => {
    const trip = Object.assign({}, said[5].trip, { ft, path: null });
    was = tripOf(d, Object.assign({}, said[5], { trip }), ROOMS[2], was);
    return was.topFt;
  };
  assert.deepEqual(
    [5201, 5190, 4901, 4900, 5190, 5201].map(top),
    [5500, 5500, 5500, 5000, 5000, 5500],
  );
});

test("tripOf: within 30 NM of the end it shows the last ones alone, and what came before runs off to the left", () => {
  for (const performance of [DA40, BARE]) {
    const route = routeOf(LEGS, { performance });
    const d = details(route, names(4));
    const said = flown(route, () => 3500, { nmFrom: 30 });
    for (const room of ROOMS) {
      const { w } = room;
      let was = null;
      const tops = new Set();
      for (const live of said) {
        const { nm: left } = live.at[4];
        const trip = tripOf(d, live, room, was);
        was = trip;
        check(trip, left + " NM before, " + w);
        assert.equal(trip.near, left <= 30, left + " NM");
        if (!trip.near) {
          assert.equal(dotsOf(trip).length, 5);
          continue;
        }
        tops.add(trip.topFt);
        assert.match(trip.label, /^The last 30 NM to EDBB from the side$/);
        // POI0 and POI1, at 6 and 26 NM of 69, and the start are left out: no
        // dot and no name of theirs, and how far it goes in the start's place.
        const all = words(trip);
        assert.ok(!all.some((t) => /EDAA|POI[01]/.test(t)), all.join());
        assert.ok(all.includes("30 NM") && all.includes("EDBB"));
        assert.deepEqual(
          dotsOf(trip).sort((a, b) => a - b),
          [Math.round(nearAt(61, 69, w)), w - 11],
        );
        // The plan and the ground go to the edge.
        const from = (colour) =>
          trip.marks
            .find(({ at }) => at.stroke === colour && at.d)
            .at.d.match(/^M(\d+) /)[1];
        assert.deepEqual([from("#8791a2"), from("#5b6575")], ["0", "0"]);
        const x = nearAt(69 - left, 69, w);
        assert.ok(Math.abs(planeOf(trip) - Math.min(x, w - 21)) <= 1);
      }
      // By the altitudes there, not the 4,500 ft before, all the way down.
      assert.deepEqual([...tops], [3500]);
    }
    // The page Plan has the whole trip.
    assert.equal(tripOf(d, null, ROOMS[2]).near, false);
  }
});

test("tripOf: the last NM stay alone until 5 more are left, and of a trip little longer it shows all", () => {
  const route = routeOf(LEGS);
  const d = details(route, names(4));
  const [live] = flown(route, () => 3500, { nmTo: 40 }).slice(-1);
  /** live with left NM to the end. */
  const leftOf = (left) => {
    const by = left - live.at[4].nm;
    const at = live.at.map((p) => p && Object.assign({}, p, { nm: p.nm + by }));
    const trip = Object.assign({}, live.trip, { path: null });
    return Object.assign({}, live, { at, trip });
  };
  let was = null;
  const near = (left) => {
    was = tripOf(d, leftOf(left), ROOMS[2], was);
    check(was, left + " NM");
    return was.near;
  };
  assert.deepEqual(
    [32, 30.1, 30, 30.4, 34.9, 31, 35.1, 34, 30.1, 29].map(near),
    [false, false, true, true, true, true, false, false, false, true],
  );
  // Between, the aircraft stays at the left, with all its way before it.
  near(33);
  assert.equal(planeOf(was), 23);
  assert.ok(words(was).includes("33 NM"));
  assert.match(was.label, /^The last 33 NM to /);

  for (const [nm, far] of [
    [39, false],
    [41, true],
  ]) {
    const short = routeOf([[nm, 3500]]);
    const [last] = flown(short, () => 3500, { nmFrom: 20, nmTo: 25 }).slice(-1);
    const trip = tripOf(details(short, names(1)), last, ROOMS[2]);
    assert.equal(trip.near, far);
    assert.equal(words(trip).includes("EDAA"), !far);
  }
});

test("tripOf: near the end its height never falls, so that the descent is on one scale", () => {
  const route = routeOf([[60, 4500]]);
  const d = details(route, names(1));
  const said = flown(route, downTo(1400, 58, 300), { nmFrom: 32 });
  let was = null;
  const tops = said.map((live) => (was = tripOf(d, live, ROOMS[2], was)).topFt);
  assert.ok(tops[0] > 8000);
  assert.deepEqual([...new Set(tops)], [tops[0]]);
  // The ground is the destination's, at 400 ft, not the start's, at 200.
  const { marks } = was;
  const end = marks.find(({ at }) => at["stroke-dasharray"]).at.d;
  const [, from, to] = end.match(/ ([\d.]+)L\S+ ([\d.]+)$/).map(Number);
  const high = (2.3 * ROOMS[2].font * (1400 - 400)) / (tops[0] - 400);
  assert.ok(Math.abs(to - from - high) <= 0.6, to - from + ", " + high);
});

const PARKED = { "SIM ON GROUND": 1, "GROUND VELOCITY": 0 };

test("tripOf: the next point is drawn over the aircraft, those passed below it", () => {
  const route = routeOf(LEGS);
  const d = details(route, names(4));
  const order = (nmTo) => {
    const [live] = flown(route, () => 3500, { nmFrom: 50, nmTo }).slice(-1);
    const { marks } = tripOf(d, live, ROOMS[0]);
    const plane = marks.map(({ at }) => !!at.transform).lastIndexOf(true);
    const x = Math.round(nearAt(61, 69, 434));
    return marks.findIndex(({ at }) => at.cx === x) > plane;
  };
  assert.deepEqual([order(60.8), order(62)], [true, false]);
  // Nor the start, where the aircraft stands before the takeoff.
  const [stands] = flown(route, () => 200, { nmTo: 0.2, sim: () => PARKED });
  const { marks } = tripOf(d, stands, ROOMS[0]);
  const plane = marks.findIndex(({ at }) => at.transform);
  assert.ok(marks.findIndex(({ at }) => at.cx === 11) < plane);
});

test("tripOf: near the alternate the last 30 NM to it are drawn, with the plan before", () => {
  const far = { code: "EDCC", lat: 50 + 40 * NM, lon: 8.6, levelFt: 4500 };
  const route = routeOf(LEGS, { alternate: far });
  const d = details(route, names(4));
  const said = flown(route, () => 3500, { nmTo: 66, to: far });
  let was = null;
  let alone = 0;
  for (const live of said) {
    was = tripOf(d, live, ROOMS[0], was);
    check(was, "to EDCC");
    const { to } = live.alternate;
    if (to && was.near) {
      alone++;
      assert.match(was.label, /to EDCC from the side$/);
      assert.ok(words(was).includes("EDCC") && !words(was).includes("EDAA"));
      const total = to.began.along + Math.max(to.began.nm, to.nm);
      const wide = Math.max(30, to.nm);
      const x = 23 + ((wide - to.nm) / wide) * (434 - 34);
      assert.ok(Math.abs(planeOf(was) - x) <= 1, total + ": " + planeOf(was));
    }
  }
  assert.ok(alone > 5, String(alone));
});

test("tripOf: near the alternate its height is of what is drawn, not of where the diversion began", () => {
  const far = { code: "EDCC", lat: 50 + 40 * NM, lon: 8.6, levelFt: 2500 };
  const route = routeOf([[90, 9500]], { alternate: far });
  const d = details(route, names(1));
  const [live] = flown(route, () => 9500, { nmFrom: 38, nmTo: 40 }).slice(-1);
  const line = { ft: 2000, altFt: 2000, legFt: 2500 };
  const path = [
    [0, 2000, 0],
    [20, 1400, 600],
  ];
  const to = { nm: 20, began: { along: 40, nm: 60 }, line: { ...line, path } };
  const diverts = Object.assign({}, live, { alternate: { to } });
  const trip = tripOf(d, diverts, ROOMS[2]);
  check(trip, "to EDCC");
  assert.equal(trip.near, true);
  // 30 NM of 40 on the way down from 9,500 to 2,000 ft are left out.
  assert.ok(trip.topFt > 3500 && trip.topFt < 4500, String(trip.topFt));
  // Nor of the way to the destination, near which it was drawn before.
  const was = Object.assign({}, trip, { topFt: 9500 });
  const top = (to) =>
    tripOf(d, diverts, ROOMS[2], Object.assign({}, was, { to })).topFt;
  assert.deepEqual([top("EDBB"), top("EDCC")], [trip.topFt, 9500]);
});

test("tripOf: an altitude isn't told where the line ahead crosses it", () => {
  const route = routeOf([[60, 3500]]);
  const d = details(route, names(1));
  const told = (ft, nmTo) => {
    const [live] = flown(route, () => ft, { nmFrom: 25, nmTo }).slice(-1);
    const trip = tripOf(d, live, ROOMS[2]);
    return words(trip).some((text) => /^3,500/.test(text));
  };
  assert.deepEqual([told(3500, 30), told(3500, 44)], [true, true]);
  assert.deepEqual([told(6500, 30), told(6500, 44)], [false, false]);
});

test("tripOf: away from the route's start, all of it is on the scale of the way left", () => {
  const route = routeOf(LEGS);
  const d = details(route, names(4));
  // South, away from the route to the north.
  const said = flown(route, (nm) => 200 - 300 * nm, { nmTo: -1, to: null });
  assert.equal(said.length, 0);
  const away = flown(route, () => 1500, {
    nmTo: 0.2,
    to: { lat: 49.5, lon: 8 },
  });
  const live = away[away.length - 1];
  const way = live.at[4].nm;
  assert.ok(way > d.legs.nm + 8, String(way));
  for (const room of ROOMS) {
    const trip = tripOf(d, live, room);
    check(trip, "away, " + room.w);
    const x = 11 + (live.at[1].nm / way) * (room.w - 22);
    assert.ok(Math.abs(nextOf(trip).cx - x) <= 1);
    // The line ahead ends down at the field, not squeezed to a drop there.
    const line = trip.marks.find(
      ({ at }) => at.stroke === "#55b4f2" && at["stroke-width"] === 5,
    );
    const [a, b] = line.at.d
      .split("L")
      .slice(-2)
      .map((at) => Number(at.split(" ")[0]));
    assert.ok(b - a > room.w / 20, line.at.d);
  }
});

test("tripOf: after the landing it says nothing, and draws no way on", () => {
  const route = routeOf([[60, 4500]]);
  const d = details(route, names(1));
  const said = flown(route, downTo(400, 60, 300), {
    nmFrom: 47,
    nmTo: 60.5,
    sim: (alt, nm) =>
      nm < 60
        ? {}
        : {
            "SIM ON GROUND": 1,
            "PLANE ALT ABOVE GROUND": 0,
            "GROUND VELOCITY": nm < 60.3 ? 50 : 10,
          },
  });
  const landed = said.filter(
    (live) => live.trip && live.trip.does === "landed",
  );
  assert.ok(landed.length > 0);
  for (const live of landed) {
    assert.deepEqual(saysOf(tripOf(d, live, ROOMS[2])), []);
    assert.equal(live.trip.path, null);
  }
  // Nor in the air too slow for a time.
  const slow = flown(route, () => 1500, {
    nmFrom: 40,
    nmTo: 41,
    sim: () => ({ "GROUND VELOCITY": 20 }),
  });
  assert.deepEqual(saysOf(tripOf(d, slow[2], ROOMS[2])), []);
});

test("tripOf: less than a pixel on, nothing of it changes", () => {
  const route = routeOf(LEGS);
  const d = details(route, names(4));
  const [live] = flown(route, () => 4500, { nmTo: 13 }).slice(-1);
  // By a pixel a mile is 11.7 of them.
  const x = 11 + ((d.legs.nm - live.at[4].nm) / d.legs.nm) * (840 - 22);
  const off = (nm) => {
    const at = live.at.map((p) => p && Object.assign({}, p, { nm: p.nm - nm }));
    const path = live.trip.path.map(([a, ft, sec], i) => [
      i && a - nm,
      ft,
      sec,
    ]);
    const trip = Object.assign({}, live.trip, { path });
    const { marks } = tripOf(
      d,
      Object.assign({}, live, { at, trip }),
      ROOMS[2],
    );
    return JSON.stringify(marks.filter(({ tag }) => tag !== "text"));
  };
  const middle = (Math.round(x) - x) / ((840 - 22) / d.legs.nm);
  assert.equal(off(middle - 0.03), off(middle + 0.03));
  assert.notEqual(off(middle), off(middle + 0.1));
});

test("tripOf: without figures of the climb and the descent what is flown of a step is grey", () => {
  const route = routeOf([[60, 4500]], { performance: BARE });
  const d = details(route, names(1));
  const [live] = flown(route, () => 4500, { nmFrom: 28, nmTo: 30 }).slice(-1);
  const lines = tripOf(d, live, ROOMS[2])
    .marks.filter(({ at }) => at.d && at.fill === "none")
    .map(({ at }) => at.stroke);
  assert.deepEqual(plain(lines), ["#5b6575", "#8791a2", "#55b4f2"]);
});

// The colours of a SID, enroute, of a STAR and of an approach.
const [ROSE, SKY, OLIVE, ORANGE] = ["#ec8fa4", "#55b4f2", "#b1c94e", "#e8833a"];

/** A procedure loaded in the avionics, see LoadedProcedure. */
const span = (kind, at, end) => ({ kind, at, end, name: "" });

/** The lines ahead of trip, each its colour, its start and its end, in px. */
const aheadOf = (trip) =>
  Array.from(trip.marks)
    .filter(({ at }) => at.d && at.fill === "none" && at["stroke-width"] === 5)
    .map(({ at }) => {
      const xs = at.d.split(/[ML]/).filter(Boolean);
      return [at.stroke, parseFloat(xs[0]), parseFloat(xs[xs.length - 1])];
    });

test("tripOf: the line ahead is in the colour of each part of the flight, all of it sky without any", () => {
  // Legs of 10 NM, their points of a SID, a STAR and an approach.
  const route = routeOf(Array.from({ length: 6 }, () => [10, 4500]));
  const bare = details(route, names(6));
  const d = Object.assign({}, bare, {
    loaded: [span("SID", 1, 1), span("STAR", 3, 4)],
    approach: { at: 4, name: "" },
  });
  const room = ROOMS[2];
  const x = (nm) => wholeAt(nm, 60, room.w);
  const near = (runs, want) => {
    assert.deepEqual(
      runs.map(([colour]) => colour),
      want.map(([colour]) => colour),
    );
    runs.forEach(([, from, to], i) => {
      assert.ok(Math.abs(from - want[i][1]) <= 9, i + " from " + from);
      assert.ok(Math.abs(to - want[i][2]) <= 9, i + " to " + to);
    });
    // One goes on where the last ended.
    runs.slice(1).forEach(([, from], i) => assert.equal(from, runs[i][2]));
  };
  const parts = [
    [ROSE, x(0), x(10)],
    [SKY, x(10), x(30)],
    [OLIVE, x(30), x(40)],
    [ORANGE, x(40), x(60)],
  ];
  near(aheadOf(tripOf(d, null, room)), parts);
  assert.deepEqual(
    aheadOf(tripOf(bare, null, room)).map(([colour]) => colour),
    [SKY],
  );
  // In flight from the aircraft on, what is flown grey.
  for (const [nm, from] of [
    [20, 1],
    [35, 2],
    [45, 3],
  ]) {
    const [live] = flown(route, () => 4500, { nmTo: nm }).slice(-1);
    const trip = tripOf(d, live, room);
    check(trip, "parts at " + nm);
    const here = 60 - live.at[6].nm;
    const at = (to) => (nm > 30 ? nearAt : wholeAt)(to, 60, room.w);
    const left = [
      [ROSE, 0, 10],
      [SKY, 10, 30],
      [OLIVE, 30, 40],
      [ORANGE, 40, 60],
    ]
      .slice(from)
      .map(([colour, a, b]) => [colour, at(Math.max(a, here)), at(b)]);
    // The descent makes no other parts.
    near(aheadOf(trip), left);
    assert.deepEqual(
      aheadOf(tripOf(bare, live, room)).map(([colour]) => colour),
      [SKY],
    );
  }
  // An approach to the runway alone, and an unmarked end.
  const straight = Object.assign({}, bare, { approach: { at: 6, name: "" } });
  near(aheadOf(tripOf(straight, null, room)), [
    [SKY, x(0), x(50)],
    [ORANGE, x(50), x(60)],
  ]);
});

test("tripOf: the parts begin at their points also from beside the route, and where each altitude is a step", () => {
  const legs = Array.from({ length: 6 }, () => [10, 4500]);
  const parts = {
    loaded: [span("SID", 1, 1), span("STAR", 3, 4)],
    approach: { at: 4, name: "" },
  };
  // The end of each line, and the px of the points they end at.
  const ends = (trip) => aheadOf(trip).map(([, , to]) => to);
  // Of the last 30 NM alone the points before are not drawn.
  const near = (trip, of, cut = 0) =>
    ends(trip).forEach((to, i) =>
      assert.ok(Math.abs(to - dotsOf(trip)[of[i] - cut]) <= 9, i + " to " + to),
    );
  const route = routeOf(legs);
  const d = Object.assign(details(route, names(6)), parts);
  // 10 NM short of the start: all of it is drawn from there.
  const [live] = flown(route, () => 4500, { nmFrom: -12, nmTo: -10 }).slice(-1);
  const trip = tripOf(d, live, ROOMS[2]);
  assert.ok(dotsOf(trip)[0] > 50, "starts at " + dotsOf(trip)[0]);
  assert.deepEqual(
    aheadOf(trip).map(([colour]) => colour),
    [ROSE, SKY, OLIVE, ORANGE],
  );
  near(trip, [1, 3, 4, 6]);
  // The way down from where the counting ends is of the last.
  const down = trip.marks.find(({ at }) => at["stroke-dasharray"]);
  assert.equal(down.at.stroke, ORANGE);

  const bare = routeOf(legs, { performance: BARE });
  const stepped = tripOf(
    Object.assign(details(bare, names(6)), parts),
    flown(bare, () => 4500, { nmTo: 35 }).slice(-1)[0],
    ROOMS[2],
  );
  assert.deepEqual(
    aheadOf(stepped).map(([colour]) => colour),
    [OLIVE, ORANGE],
  );
  assert.equal(stepped.near, true);
  near(stepped, [4, 6], 3);
});

test("tripOf: on a diversion no part has its colour", () => {
  const route = routeOf(LEGS, { alternate: ALTERNATE });
  const d = Object.assign(details(route, names(4)), {
    approach: { at: 2, name: "" },
  });
  const said = flown(route, () => 3500, { nmTo: 66, to: ALTERNATE });
  const live = said[said.length - 1];
  assert.ok(live.alternate.to);
  const trip = tripOf(d, live, ROOMS[2]);
  assert.deepEqual(
    aheadOf(trip).map(([colour]) => colour),
    [SKY],
  );
  assert.ok(!trip.marks.some(({ at }) => at.stroke === ORANGE));
});

test("tripOf: on a diversion flown away from the alternate, the aircraft stays where that began", () => {
  const route = routeOf(LEGS, { alternate: ALTERNATE });
  const d = details(route, names(4));
  const said = flown(route, () => 3500, { nmTo: 66, to: ALTERNATE });
  const { alternate, ...live } = said[said.length - 1];
  const to = Object.assign({}, alternate.to, { nm: alternate.to.began.nm + 9 });
  const { nm, began } = to;
  const trip = tripOf(
    d,
    Object.assign(live, { alternate: Object.assign({}, alternate, { to }) }),
    ROOMS[2],
  );
  check(trip, "away from the alternate");
  const x = planeOf(trip);
  const at = nearAt(began.along, began.along + nm, 840);
  assert.ok(Math.abs(x - at) <= 1, x + ", " + at);
});

test("Tracker: a second diversion begins where it does", () => {
  const route = routeOf(LEGS, { alternate: ALTERNATE });
  const back = { lat: 50 + 69 * NM, lon: 8 };
  const said = flown(route, () => 3500, {
    nmTo: 66,
    to: ALTERNATE,
    then: [back, ALTERNATE],
  });
  const began = [];
  let was = null;
  for (const { alternate } of said) {
    const to = alternate && alternate.to;
    if (to && !was) {
      began.push(to.began);
    }
    was = to;
  }
  assert.equal(began.length, 2);
  assert.notDeepEqual(plain(began[0]), plain(began[1]));
});

/** ILS 26 of airport as the page shows it, past its fix unless more says. */
const ils = (more) =>
  Object.assign({ past: true, airport: "EDBB", path: "3.0" }, more);

/** What trip says of a glidepath. */
const glideOf = (trip) => plain(words(trip)).filter((t) => t.includes("°"));

/** The ring of the field at the end of trip. */
const ringOf = ({ marks }) =>
  marks
    .map(({ at }) => at)
    .filter(({ r }) => r === 7)
    .pop();

/** The corners of the line ahead in drawing, in px. */
const lineAhead = ({ marks }) =>
  plain(marks)
    .filter(({ tag, at }) => tag === "path" && at["stroke-width"] === 5)
    .map(({ at }) =>
      [...at.d.matchAll(/([\d.]+) ([\d.]+)/g)].map((m) =>
        m.slice(1).map(Number),
      ),
    );

test("tripOf: on final the way ahead goes down to the runway, and it says the rate the glidepath takes", () => {
  const route = routeOf(LEGS);
  const d = details(route, names(4));
  // Down 3.0° to the field, 400 ft, at 120 kt.
  const down = (nm) => Math.min(2000, 400 + (69 - nm) * 318);
  const all = flown(route, down, { nmFrom: 30 });
  const said = all.filter((live) => live.at[4].nm < 5);
  for (const room of ROOMS) {
    let was = null;
    for (const live of said) {
      const { nm: left } = live.at[4];
      const at = left + " NM before, " + room.w;
      const before = tripOf(d, live, room, was);
      assert.deepEqual(
        plain(tripOf(d, live, room, was, ils({ past: false }))),
        plain(before),
      );
      const trip = tripOf(d, live, room, was, ils());
      was = trip;
      check(trip, at);
      assert.deepEqual(
        [glideOf(trip), saysOf(trip)],
        [["3.0° takes 640 ft/min"], []],
        at,
      );
      const [line, ...others] = lineAhead(trip);
      assert.deepEqual(others, []);
      // To the ring of the field, on the ground.
      const { cx, cy } = ringOf(trip);
      assert.deepEqual(line[line.length - 1], [cx, Math.round(cy)], at);
      assert.equal(line.length, 2, at);
      const [end] = lineAhead(before)
        .slice(-1)
        .map((l) => l[l.length - 1]);
      assert.ok(end[1] < cy, at);
      // The plan, which ends above it, isn't drawn ahead of the aircraft.
      const plan = trip.marks.find(({ at: a }) => a.stroke === "#8791a2").at.d;
      const ends = Number(/([\d.]+) [\d.]+$/.exec(plan)[1]);
      assert.equal(ends, line[0][0], at);
    }
  }
  // The same figures of the way: nothing but the drawing is another.
  const live = said[6];
  const of = (more, change) =>
    tripOf(d, Object.assign({}, live, change), ROOMS[2], null, ils(more));
  const does = (does) => ({ trip: Object.assign({}, live.trip, { does }) });
  assert.deepEqual(glideOf(of({ path: "3.5" }, { gs: 90 })), [
    "3.5° takes 560 ft/min",
  ]);
  assert.deepEqual(glideOf(of({}, does("level"))), ["3.0° takes 640 ft/min"]);
  // Nothing without a glidepath, in a climb or slower than a flight, nor of
  // what the plan needs.
  for (const [more, change] of [
    [{ path: "" }],
    [{}, does("climbs")],
    [{}, { gs: 29 }],
  ]) {
    const trip = of(more, change);
    assert.deepEqual([glideOf(trip), saysOf(trip)], [[], []]);
    assert.equal(lineAhead(trip)[0][1][1], Math.round(ringOf(trip).cy));
  }
  // Another airport's, and on the ground.
  for (const [more, change] of [
    [{ airport: "EDCC" }],
    [{}, does("landed")],
    [{}, does("starts")],
  ]) {
    const without = tripOf(d, Object.assign({}, live, change), ROOMS[2]);
    assert.deepEqual(plain(of(more, change)), plain(without));
  }
});

test("tripOf: on final no altitude is written that the plan had ahead, on a line not drawn", () => {
  const route = routeOf([
    [6, 3500],
    [6, 2000],
  ]);
  const d = details(route, names(2));
  const down = (nm) => Math.min(2000, 400 + (12 - nm) * 318);
  const live = flown(route, down).find(({ at }) => at[2] && at[2].nm < 5);
  const levels = (approach) =>
    plain(words(tripOf(d, live, ROOMS[2], null, approach))).filter((t) =>
      /^[\d,]+( ft)?$/.test(t),
    );
  assert.deepEqual(levels(null), ["2,000 ft"]);
  assert.deepEqual(levels(ils()), []);
});

test("tripOf: on final to the alternate it is the same, though nobody knows how high that is", () => {
  const route = routeOf([[60, 4500]], { alternate: ALTERNATE });
  const d = details(route, names(1));
  const [live] = flown(route, () => 1500, { nmFrom: 38, nmTo: 40 }).slice(-1);
  const path = [
    [0, 1500, 0],
    [4, 1400, 120],
  ];
  const line = { ft: 1500, altFt: 1500, legFt: 4500, path };
  const to = { nm: 4, began: { along: 40, nm: 14 }, line };
  const diverts = Object.assign({}, live, {
    trip: Object.assign({}, live.trip, { does: "down" }),
    alternate: { to },
  });
  const of = (more) => tripOf(d, diverts, ROOMS[2], null, ils(more));
  assert.deepEqual(glideOf(of({ airport: "EDCC" })), ["3.0° takes 640 ft/min"]);
  const trip = of({ airport: "EDCC" });
  check(trip, "on final to EDCC");
  // Down to its ring on the ground, not to the destination's 400 ft.
  const { cx, cy } = ringOf(trip);
  assert.deepEqual(lineAhead(trip)[0].pop(), [cx, Math.round(cy)]);
  // The destination's approach, loaded still.
  assert.deepEqual(glideOf(of()), []);
});

test("view: the trip on the page Flight is that of the approach, at once as it is on final", () => {
  const { sender, view } = shown(DRAWS);
  const down = (nm) => Math.min(2000, 400 + (69 - nm) * 318);
  const live = flown(routeOf(LEGS), down, { nmFrom: 30, nmTo: 66 }).pop();
  const approach = Object.assign(
    scope.approachOf(
      "np_50.0000_8.0000_ILS_110.30_IFSW_257_3.0____EDBB_26_ILS 26",
    ),
    { minimum: null, cdi: "", warn: false },
  );
  sender.approach.set(Object.assign({}, approach, { past: false }));
  sender.live.set(live);
  assert.deepEqual(glideOf(view.trip), []);
  sender.approach.set(Object.assign({}, approach, { past: true }));
  assert.deepEqual(glideOf(view.trip), ["3.0° takes 640 ft/min"]);
  sender.approach.set(null);
  assert.deepEqual(glideOf(view.trip), []);
});

test("view: the trip on the page Flight keeps its scale", () => {
  const { r, sender, view } = shown(DRAWS);
  // An element that takes all that is set on it, with as many in it.
  const any = { setAttribute: () => {}, childNodes: null };
  any.childNodes = new Proxy([], { get: () => any });
  r.nextTrip.instance.firstChild = any;
  const [live] = flown(routeOf(LEGS), () => 5190, { nmTo: 20 }).slice(-1);
  const top = (ft) => {
    const trip = Object.assign({}, live.trip, { ft, path: null });
    sender.live.set(Object.assign({}, live, { trip }));
    return view.trip.topFt;
  };
  assert.deepEqual([5190, 5201, 5190, 4000].map(top), [5000, 5500, 5500, 4500]);
});

test("view: in two columns the drawing is as wide as one", () => {
  const { r, view } = shown(DRAWS);
  assert.equal(view.room.w, 840);
  r.main.instance.clientWidth = 1232;
  r.root.instance.clientWidth = 1280;
  view.measure();
  assert.equal(view.shownWide, true);
  assert.equal(view.room.w, (1232 - 24) / 2 - 48);
});

test("redraw: what it sets is what the drawing would be anew", () => {
  const route = routeOf(LEGS);
  const d = details(route, names(4));
  const { path } = d.legs;
  /** The elements of a drawing, as [tag, attributes, words]. */
  const build = (drawing) => ({
    childNodes: drawing.marks.map(({ tag, at, words = [] }) => {
      const node = (attributes, childNodes, textContent) => ({
        tag,
        attributes,
        childNodes,
        textContent,
        setAttribute(k, v) {
          attributes[k] = v;
        },
      });
      const text = (v) =>
        typeof v === "number" ? String(Math.round(v * 10) / 10) : v;
      return node(
        Object.fromEntries(Object.entries(at).map(([k, v]) => [k, text(v)])),
        words.map(([t, fill, bold]) =>
          node({ fill, "font-weight": bold ? "bold" : "normal" }, [], t),
        ),
      );
    }),
  });
  let was = null;
  let svg = null;
  let kept = 0;
  for (const live of flown(route, (nm) => scope.ftAt(path, nm))) {
    const now = tripOf(d, live, ROOMS[0]);
    if (was && redraw(svg, was, now)) {
      kept++;
      assert.equal(JSON.stringify(svg), JSON.stringify(build(now)));
    } else {
      svg = build(now);
    }
    was = now;
  }
  assert.ok(kept > 100, String(kept));
});

/**
 * What DescentCall tells of each of said, ten seconds apart, in the flight of
 * number flight, with its style, and the approach shown with each, if given.
 */
function callsOf(d, said, { flight = () => 1, approach = () => null } = {}) {
  const values = { "E:SIMULATION TIME": 0 };
  const told = [];
  const own = app(values);
  const call = new own.DescentCall((text, style) => {
    assert.equal(style, "info");
    told.push(text);
  });
  for (const live of said) {
    values["E:SIMULATION TIME"] += 10;
    call.look(d, live, approach(live), flight(live));
  }
  return told;
}

// To 4,500 ft and down at 600 ft/min from there, to 1,400 ft.
const DOWN = routeOf([[60, 4500]], { name: "EDAA-EDBB" });
const downOf = (d) => d.legs.path[d.legs.path.length - 2][0];

test("DescentCall: once two minutes before the descent, and once more as it is overdue", () => {
  const d = details(DOWN, names(1));
  const begins = downOf(d);
  const at = (from) => (nm) =>
    Math.min(4500, 200 + nm * 400, 4500 - (nm - from) * 300);
  const soon = "Descend in 2 min: 600 ft/min to 1,400 ft at EDBB";
  // Gone down in time.
  assert.deepEqual(callsOf(d, flown(DOWN, at(begins))), [soon]);
  // A little late: nothing more.
  assert.deepEqual(callsOf(d, flown(DOWN, at(begins + 1))), [soon]);
  const late = callsOf(d, flown(DOWN, at(begins + 4)));
  assert.equal(late.length, 2);
  const [, now] = late;
  assert.match(now, /^Descend now: [\d,]+ ft\/min to 1,400 ft at EDBB$/);
  const [rate] = feetIn([now], "ft/min");
  assert.ok(rate > 650 && rate < 800, now);
  // Held up there all the way: no more than these two.
  assert.deepEqual(callsOf(d, flown(DOWN, at(99))), late);
});

test("DescentCall: nothing of a descent begun early, until the aircraft is level again", () => {
  const d = details(DOWN, names(1));
  const begins = downOf(d);
  const early = (nm) =>
    Math.min(4500, 200 + nm * 400, 4500 - (nm - begins + 8) * 200);
  assert.deepEqual(callsOf(d, flown(DOWN, early, { nmTo: 59 })), []);
  // Held at 3,000 ft on the way down, by ATC.
  const held = (nm) =>
    Math.min(4500, 200 + nm * 400, Math.max(3000, early(nm)));
  const told = callsOf(d, flown(DOWN, held));
  assert.equal(told.length, 2);
  assert.match(told[0], /^Descend in 2 min: 600 ft\/min to 1,400 ft at EDBB$/);
});

test("DescentCall: none in a circuit, past the final approach fix, or for a route without figures", () => {
  const circuit = routeOf([[20, 1800]]);
  const low = details(circuit, names(1));
  assert.deepEqual(
    callsOf(
      low,
      flown(circuit, () => 1800),
    ),
    [],
  );
  const d = details(DOWN, names(1));
  const high = flown(DOWN, () => 4500, { nmFrom: 30 });
  const ILS = ils({ airport: "EDBB" });
  assert.deepEqual(callsOf(d, high, { approach: () => ILS }), []);
  assert.equal(callsOf(d, high).length, 2);
  const bare = routeOf([[60, 4500]], { performance: BARE });
  const without = flown(bare, () => 4500, { nmFrom: 30 });
  assert.deepEqual(callsOf(details(bare, names(1)), without), []);
  assert.deepEqual(callsOf(null, high), []);
  assert.deepEqual(callsOf(d, [null, null]), []);
});

test("DescentCall: where nobody knows how high the field is, when to descend alone", () => {
  const unknown = Object.assign({}, FIELDS, { toKnown: false });
  const d = details(DOWN, names(1));
  d.legs.toKnown = false;
  const said = flown(DOWN, () => 4500, { nmFrom: 30, fields: unknown });
  assert.deepEqual(callsOf(d, said), [
    "Descend in 2 min for EDBB",
    "Descend now for EDBB",
  ]);
});

test("DescentCall: to the alternate too, and anew in the next flight", () => {
  const route = routeOf([[60, 4500]], {
    alternate: { code: "EDCC", lat: 50 + 90 * NM, lon: 8, levelFt: 4500 },
  });
  const d = details(route, names(1));
  const said = flown(route, () => 4500, {
    nmFrom: 30,
    to: { lat: 50 + 90 * NM, lon: 8 },
    then: [
      { lat: 50 + 90 * NM, lon: 8 },
      { lat: 50 + 90 * NM, lon: 8 },
    ],
  });
  const told = callsOf(d, said);
  assert.deepEqual(
    told.map((text) => text.replace(/:.* at/, "").replace(" for", "")),
    [
      "Descend in 2 min EDBB",
      "Descend now EDBB",
      "Descend in 2 min EDCC",
      "Descend now EDCC",
    ],
  );
  const once = flown(DOWN, () => 4500, { nmFrom: 30 }).filter(
    (live) => live.trip.does === "level",
  );
  const e = details(DOWN, names(1));
  assert.equal(callsOf(e, [...once, ...once]).length, 2);
  const ground = Object.assign({}, once[0], {
    trip: Object.assign({}, once[0].trip, { does: "landed" }),
  });
  assert.equal(callsOf(e, [...once, ground, ...once]).length, 4);
  let count = 0;
  const flight = () => (count++ < once.length ? 1 : 2);
  assert.equal(callsOf(e, [...once, ...once], { flight }).length, 4);
});
