// What the unit tests of the EFB app's cockpit set-up share, besides
// efb-helpers.js: routes it sets up, Senders whose aircraft takes its key
// events, and flights from one leg to the next.
"use strict";

const assert = require("node:assert/strict");
const { plain, cockpitKeys, settle } = require("./load.js");
const {
  SEARCH,
  simFac,
  ROUTE,
  routeSender,
  poll,
} = require("./efb-helpers.js");

// ROUTE with a level for its first leg.
const LEVEL_ROUTE = Object.assign({}, ROUTE, {
  vfr: true,
  levelFt: 4500,
  points: ROUTE.points.map((p, i) =>
    i === 1 ? Object.assign({}, p, { levelFt: 3500 }) : p,
  ),
});

/**
 * A Sender of routeSender in an aircraft with an autopilot, its avionics
 * on, which takes the cockpit set-up's key events, but the altitude
 * preselector's with ignores true, or those of ignores, read back at
 * once: { s, values, logged, keys, all }, keys the altitudes the
 * preselector's key event got, all every key event's [event, value].
 */
function autopilotSender(box, ignores) {
  box.timers =
    box.timers || (box.caught ? [15000, 1000] : [15000, 1000, 2000, 500]);
  const t = routeSender(box);
  t.values["AUTOPILOT AVAILABLE"] = 1;
  t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  return Object.assign(
    t,
    cockpitKeys(
      t.values,
      ignores === true ? ["K:AP_ALT_VAR_SET_ENGLISH"] : ignores || [],
    ),
  );
}

// What the page says of the set-up of LEVEL_ROUTE, its first leg due
// east, the engines running: no fuel or payload.
const AP_SET = "Cockpit set 01:00Z: ALT 3500, HDG 090";

// LEVEL_ROUTE saved again in SkyDemon at, after its save, minutes,
// its first leg at feet, its second point at lat.
function savedAgainRoute(minutes, feet, lat) {
  return Object.assign({}, LEVEL_ROUTE, {
    id: "r" + minutes,
    savedAt: LEVEL_ROUTE.savedAt + minutes * 60000,
    points: LEVEL_ROUTE.points.map((p, i) =>
      i === 1 ? Object.assign({}, p, { levelFt: feet, lat }) : p,
    ),
  });
}

// The next route, from EDBB, where LEVEL_ROUTE ends, at 5500 ft, as of a
// plan with several landings, or one saved or imported there.
const TURN_ROUTE = Object.assign({}, LEVEL_ROUTE, {
  id: "r2",
  name: "Bb - Cc",
  points: [
    { lat: 50, lon: 8, aerodrome: true, type: "Aerodrome", ident: "EDBB" },
    { lat: 50, lon: 8.5, type: "ReportingPoint", levelFt: 5500 },
    { lat: 50, lon: 9, aerodrome: true, type: "Aerodrome" },
  ],
});

/**
 * Has t's aircraft, of autopilotSender, set up at LEVEL_ROUTE's start,
 * take off, fly and land at its end, rolling out at 40 kt, as the pilot
 * log's ticks and the polls see it, SkyDemonConnect serving box's route:
 * t.look() ticks the pilot log, the sim's UTC a second on.
 */
async function efbLandedAtEnd(t) {
  const look = () => {
    t.values["E:ZULU TIME"] += 1;
    t.s.tracker.tick(null);
  };
  look();
  Object.assign(t.values, {
    "SIM ON GROUND": 0,
    "GROUND VELOCITY": 90,
    "PLANE ALT ABOVE GROUND": 1000,
  });
  for (const lon of [7.2, 7.5, 7.8]) {
    t.values["PLANE LONGITUDE"] = lon;
    look();
    await poll(t.s);
  }
  assert.equal(t.s.seen.flew, true);
  Object.assign(t.values, {
    "SIM ON GROUND": 1,
    "GROUND VELOCITY": 40,
    "PLANE ALT ABOVE GROUND": 0,
    "PLANE LONGITUDE": 8,
  });
  look();
  await poll(t.s);
  return Object.assign(t, { look });
}

/**
 * Has t's aircraft, of efbLandedAtEnd, stand on blocks, then stop its
 * engine.
 */
async function efbTurnAround(t) {
  t.values["GROUND VELOCITY"] = 0;
  for (let i = 0; i < 6; i++) {
    t.look();
  }
  await poll(t.s);
  t.values["ENG COMBUSTION:1"] = 0;
  t.look();
  await poll(t.s);
}

/**
 * Turns the avionics of t's aircraft, of box and autopilotSender, off, a
 * poll later on again, and has their power last: after a landing without a
 * next route, the airport where it stands sets up then.
 */
async function efbAvionicsAgain(t, box) {
  t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
  await poll(t.s);
  t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  if (!box.timers.includes(5000)) {
    box.timers.push(5000);
  }
  await poll(t.s);
  await poll(t.s);
}

/**
 * Has t's aircraft, of efbLandedAtEnd, fly off again along lons, at 50°
 * N, a tick and a poll each.
 */
async function efbFlyAlong(t, lons) {
  t.values["ENG COMBUSTION:1"] = 1;
  Object.assign(t.values, {
    "SIM ON GROUND": 0,
    "GROUND VELOCITY": 90,
    "PLANE ALT ABOVE GROUND": 1000,
  });
  // Lifting off near where it stands.
  t.values["PLANE LONGITUDE"] += 0.01;
  t.look();
  for (const lon of lons) {
    t.values["PLANE LONGITUDE"] = lon;
    t.look();
    await poll(t.s);
  }
}

// What the state of the app's own cockpit set-up says of LEVEL_ROUTE,
// sent by itself at its start, see CockpitSetup.armedLine.
const ARMED = "\nFor Aa - Bb: sent by itself at its start";

/** Fires the timer of the avionics' power lasting, if any, see coldSender. */
function stable(box) {
  const fire = box.caught[5000];
  delete box.caught[5000];
  if (fire) {
    fire();
  }
}

/**
 * Runs the first read again of box's set-up, 10 s after its read back,
 * from which on a change is the pilot's.
 */
async function readAgain(box) {
  const fire = box.caught[10000];
  delete box.caught[10000];
  fire();
  await settle();
}

// The sim's airport at EDAA with its ATIS, Delivery and Ground, and the
// VORs and the NDB on NAV_ROUTE.
const NAV_FACILITIES = [
  Object.assign(simFac("A", "EDAA", 50, 7), {
    frequencies: [
      { type: 1, freqMHz: 123.13, name: "ATIS" },
      { type: 7, freqMHz: 121.855, name: "DELIVERY" },
      { type: 5, freqMHz: 121.9, name: "GROUND" },
    ],
  }),
  simFac("A", "EDBB", 50, 8),
  Object.assign(simFac("V", "INN", 50, 7.3), { freqMHz: 115, type: 2 }),
  Object.assign(simFac("N", "DR", 50, 7.5), { freqMHz: 340.5 }),
  Object.assign(simFac("V", "LEG", 50, 7.7), { freqMHz: 112.3 }),
];

// A VFR route from EDAA by INN, DR and LEG to EDBB, saved during the
// flight, its first leg at 4500 ft, with fuel and a row of two seats.
const NAV_ROUTE = Object.assign({}, ROUTE, {
  vfr: true,
  loads: [
    { name: "Fuel", fuel: true, amount: 20 * 3.785411784 },
    { name: "Pilot & passenger", fuel: false, amount: 160 },
  ],
  points: [
    { lat: 50, lon: 7, aerodrome: true, type: "Aerodrome" },
    { lat: 50, lon: 7.3, type: "RadioAid", levelFt: 4500 },
    { lat: 50, lon: 7.5, type: "RadioAid", levelFt: 4500 },
    { lat: 50, lon: 7.7, type: "RadioAid", levelFt: 4500 },
    { lat: 50, lon: 8, aerodrome: true, type: "Aerodrome" },
  ],
});

/** Sums the tanks into FUEL TOTAL QUANTITY, as the sim does, each in each. */
function summedTanks(values, each) {
  values["FUEL TANK LEFT MAIN QUANTITY"] = each;
  values["FUEL TANK RIGHT MAIN QUANTITY"] = each;
  Object.defineProperty(values, "FUEL TOTAL QUANTITY", {
    configurable: true,
    enumerable: true,
    get: () =>
      (values["FUEL TANK LEFT MAIN QUANTITY"] || 0) +
      (values["FUEL TANK RIGHT MAIN QUANTITY"] || 0),
    set: () => {},
  });
}

/**
 * t, of cockpitSender, whose set-up doesn't set up without a route as
 * the flight starts without one, see CockpitSetup.airport, which tests of
 * their own cover: as before, for a route that comes later.
 */
function withoutAirport(t) {
  t.s.setUpAirport = () => {};
  return t;
}

/** A route of NAV_ROUTE's saved again n minutes later, fuel gallons. */
function navSavedAgain(n, gallons) {
  return Object.assign({}, NAV_ROUTE, {
    id: "r" + n,
    savedAt: NAV_ROUTE.savedAt + n * 60000,
    loads: [
      { name: "Fuel", fuel: true, amount: gallons * 3.785411784 },
      NAV_ROUTE.loads[1],
    ],
  });
}

/**
 * autopilotSender's of box, of NAV_ROUTE's facilities, in an aircraft of
 * two COM and two NAV radios, an ADF and an altimeter at standard, its
 * engine off and its parking brake set, in 3° west of magnetic variation
 * and a QNH of 1018 hPa, values besides.
 */
function cockpitSender(box, values, ignores) {
  box.facilities = box.facilities || NAV_FACILITIES;
  const t = autopilotSender(box, ignores);
  Object.assign(
    t.values,
    {
      "COM AVAILABLE:1": 1,
      "COM AVAILABLE:2": 1,
      "NAV AVAILABLE:1": 1,
      "NAV AVAILABLE:2": 1,
      "ADF AVAILABLE:1": 1,
      "ENG COMBUSTION:1": 0,
      "BRAKE PARKING POSITION": 1,
      MAGVAR: -3,
      "KOHLSMAN SETTING MB:1": 1013.25,
      "SEA LEVEL PRESSURE": 1018.2,
    },
    values,
  );
  return t;
}

/**
 * cockpitSender's of box, whose sim's airport searches find none the
 * first box.misses times, its lookups of an airport by its code get no
 * answer the first box.codeHangs times, and its airport search number box.holdAt,
 * from 1, waits for box.release, a promise: each as the sim may right
 * after it loaded a flight. box.searches counts the airport searches.
 */
function missingSender(box) {
  box.misses = box.misses || 0;
  box.codeHangs = box.codeHangs || 0;
  box.searches = 0;
  const t = cockpitSender(box);
  const loader = t.s.facLoader;
  const start = loader.startNearestSearchSession;
  loader.startNearestSearchSession = (search) =>
    start(search).then((session) => ({
      searchNearest: (...a) => {
        if (search !== SEARCH.Airport) {
          return session.searchNearest(...a);
        }
        box.searches++;
        const held =
          box.searches === box.holdAt ? box.release : Promise.resolve();
        return held.then(() => {
          if (box.misses > 0) {
            box.misses--;
            return { added: [], removed: [] };
          }
          return session.searchNearest(...a);
        });
      },
    }));
  const get = loader.getFacility;
  loader.getFacility = (type, icao) => {
    if (icao.startsWith("A      ") && box.codeHangs > 0) {
      box.codeHangs--;
      return new Promise(() => {});
    }
    return get(type, icao);
  };
  return t;
}

/** The COM radios' key events of all, of their frequencies. */
function comEvents(all) {
  return plain(all).filter(([event]) => /^K:COM.*_HZ$/.test(event));
}

const COM_EVENTS = [
  ["K:COM2_RADIO_SET_HZ", 123130000],
  ["K:COM2_STBY_RADIO_SET_HZ", 121500000],
  ["K:COM_RADIO_SET_HZ", 121855000],
  ["K:COM_STBY_RADIO_SET_HZ", 121900000],
];

/**
 * missingSender's of NAV_ROUTE, the set-up's search for its departure
 * held until release is called: { release, ... }.
 */
function lookingSender() {
  let release = () => {};
  const box = {
    route: NAV_ROUTE,
    misses: 1,
    holdAt: 3,
    release: new Promise((r) => {
      release = r;
    }),
  };
  return Object.assign(missingSender(box), { box, release });
}

/**
 * box's answers as a 404 with what of the answer more is, e.g. its
 * simFlight, see routeSender.
 */
function noRouteWith(box, more) {
  box.fetch = () =>
    Promise.resolve({
      ok: false,
      status: 404,
      headers: { get: () => null },
      text: () =>
        Promise.resolve(
          JSON.stringify(
            Object.assign({ reason: "", cockpitSetup: true }, more),
          ),
        ),
    });
}

// NAV_ROUTE saved before the flight, starting 60 NM north of the
// aircraft at EDAA.
const FAR_OLD_ROUTE = Object.assign({}, NAV_ROUTE, {
  id: "far",
  savedAt: 1,
  points: NAV_ROUTE.points.map((p) => Object.assign({}, p, { lat: p.lat + 1 })),
});

module.exports = {
  LEVEL_ROUTE,
  autopilotSender,
  AP_SET,
  savedAgainRoute,
  TURN_ROUTE,
  efbLandedAtEnd,
  efbTurnAround,
  efbAvionicsAgain,
  efbFlyAlong,
  ARMED,
  stable,
  readAgain,
  NAV_FACILITIES,
  NAV_ROUTE,
  summedTanks,
  withoutAirport,
  navSavedAgain,
  cockpitSender,
  missingSender,
  comEvents,
  COM_EVENTS,
  lookingSender,
  noRouteWith,
  FAR_OLD_ROUTE,
};
