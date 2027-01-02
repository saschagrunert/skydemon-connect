/**
 * Whole finals, for the tests of how the EFB app judges an approach, see
 * approachTo: the aircraft flown second by second to a runway down a path of
 * the test's own, with what its NAV radios and its GPS say of it. load.js and
 * efb-helpers.js have the rest.
 */
"use strict";

const { settle } = require("./load.js");
const { LiveSubject, app } = require("./efb-helpers.js");

const RAD = Math.PI / 180;
const M_PER_FT = 0.3048;
const M_PER_NM = 1852;
const DOT = { path: 0.35, course: 1.25 };
// The field, and how high it is, in feet.
const FIELD = { lat: 50, lon: 7 };
const FIELD_FT = 400;

/** Where along metres on and right metres to the right of p is, on course. */
function place(p, course, along, right) {
  const [sin, cos] = [Math.sin(course * RAD), Math.cos(course * RAD)];
  const north = along * cos - right * sin;
  const east = along * sin + right * cos;
  const lat = p.lat + north / 6371008.8 / RAD;
  return {
    lat,
    lon: p.lon + east / 6371008.8 / RAD / Math.cos(lat * RAD),
  };
}

/**
 * A hand's wobble: up to by either way, coming and going within about period
 * seconds, by seed at other times.
 */
function wobble(seed, by, period = 40) {
  const from = [seed * 1.7, seed * 2.9];
  return (/** @type {number} */ sec) =>
    by *
    (0.65 * Math.sin((2 * Math.PI * sec) / period + from[0]) +
      0.35 * Math.sin((2 * Math.PI * sec) / (0.43 * period) + from[1]));
}

/** The runway 08/26 of FIELD, m metres long, 26 with an ILS where ils has it. */
function runway(m = 1400, ils = null, more = {}) {
  const none = { freqMHz: 0 };
  return Object.assign(
    {
      latitude: FIELD.lat,
      longitude: FIELD.lon,
      designation: "8-26",
      direction: 80,
      length: m,
      primaryThresholdLength: 0,
      secondaryThresholdLength: 0,
      designatorCharPrimary: 0,
      designatorCharSecondary: 0,
      primaryILSFrequency: none,
      secondaryILSFrequency: ils || none,
    },
    more,
  );
}

/** An ILS to 26 of runway(m), as the sim's data have it. */
function ils(m = 1400, more = {}) {
  const stands = place(FIELD, 260, -m / 2 + 290, 100);
  return Object.assign(
    {
      freqMHz: 110.3,
      hasGlideslope: true,
      glideslopeAngle: 3,
      glideslopeLat: stands.lat,
      glideslopeLon: stands.lon,
      glideslopeAlt: FIELD_FT * M_PER_FT,
      localizerCourse: 257,
      localizerWidth: 5,
      magvar: 3,
    },
    more,
  );
}

/**
 * An aircraft that flies finals to 26 of runways, see fly, each from o.nm NM
 * before the threshold at o.kt over the ground. o.high and o.right say how high
 * and how far to the right of the centre line it is, in metres, d metres before
 * the threshold, sec seconds on; o.says what the sim says there, by its
 * SimVars, of { d, h, right }. flown is how the last landing's approach went,
 * see Approached, page the page as HTML, and log what the PC's log gets. final
 * is the handbook's speed for the landing, null for none.
 */
function finals(runways, sim = {}, final = null) {
  const values = Object.assign(
    {
      "NUMBER OF ENGINES": 1,
      "ENG COMBUSTION:1": 1,
      "E:ZULU TIME": 36000,
      "GROUND VELOCITY": 90,
    },
    sim,
  );
  const scope = app(values);
  const read = (name) => (name in values ? values[name] : 0);
  const airport = () => Promise.resolve({ icao: "A      EDAA ", runways });
  const tracker = new scope.Tracker(read);
  const end = { name: "26", lengthM: 1400, thresholdM: 0, availableM: 1400 };
  const needed = final ? [{ airport: "EDAA", end, final }] : [];
  const measured = new scope.Measured(read, airport, () => needed);
  let html = "";
  measured.flown = LiveSubject.create(null);
  measured.flown.sub((flown) => {
    const room = { w: 840, font: 28, scale: 1 };
    html = scope.landedHtml(tracker.times, null, flown, room);
  });
  const look = async (set, sec = 1) => {
    Object.assign(values, set);
    for (let s = 0; s < sec; s++) {
      values["E:ZULU TIME"]++;
      tracker.tick(null, null);
      measured.tick(tracker, null);
      await settle();
    }
  };
  const at = (p, ft, track, kt) => ({
    "PLANE LATITUDE": p.lat,
    "PLANE LONGITUDE": p.lon,
    "PLANE ALTITUDE": FIELD_FT + ft,
    "PLANE ALT ABOVE GROUND": ft,
    "GPS GROUND TRUE TRACK": track,
    "GROUND VELOCITY": kt,
    "SIM ON GROUND": 0,
  });
  /** Somewhere abeam, climbing away, before a final. */
  const away = async () => {
    for (let s = 0; s < 8; s++) {
      const p = place(FIELD, 80, 3000 + 40 * s, 2000);
      await look(at(p, 300 + 100 * s, 80, 90));
    }
  };
  const threshold = place(FIELD, 80, runways[0].length / 2, 0);
  const fly = async (o) => {
    const { nm = 6, kt = 75, down = 250, stop = -Infinity } = o;
    const high = o.high;
    const right = o.right || (() => 0);
    const step = (kt / 3600) * M_PER_NM;
    let sec = 0;
    let was = null;
    for (let d = nm * M_PER_NM; d > -down; d -= step) {
      const r = right(d, sec);
      // The flare: from 40 ft on, to the ground at down.
      const h = high(Math.max(d, 0), sec);
      const flat = 12 * Math.max(0, Math.min(1, (d + down) / (down + 100)));
      const ground = d < 100 ? Math.min(h, flat) : h;
      if (h < stop) {
        return;
      }
      const p = place(threshold, 260, -d, r);
      const drift = was === null ? 0 : (r - was) / step;
      was = r;
      const track = (o.course || 260) + Math.atan(drift) / RAD;
      const sim = o.says ? o.says({ d, h: ground, right: r, sec }) : {};
      await look(Object.assign(at(p, ground / M_PER_FT, track, kt), sim));
      sec++;
      if (o.then && (await o.then({ d, h, sec, look, values }))) {
        return;
      }
    }
    await touch(down, o);
  };
  /** Touches down m metres past the threshold, and stops unless o.goes. */
  const touch = async (m, o = {}) => {
    const p = place(threshold, 260, m, 0);
    await look(
      Object.assign(at(p, 0, 260, 50), {
        "SIM ON GROUND": 1,
        "PLANE TOUCHDOWN NORMAL VELOCITY":
          (o.fpm || 120) / 60 + Math.random() / 1e6,
        "PLANE TOUCHDOWN LATITUDE": p.lat,
        "PLANE TOUCHDOWN LONGITUDE": p.lon,
      }),
      2,
    );
    if (!o.goes) {
      await look({ "GROUND VELOCITY": 20 }, 8);
    }
  };
  const spot = () => {
    const { landings } = measured.flown.get();
    return landings[landings.length - 1].notes[0].spot;
  };
  return {
    fly,
    away,
    look,
    touch,
    values,
    flown: () => spot().flown,
    landings: () => measured.flown.get().landings,
    page: () => html,
    log: () =>
      Array.from(scope.takeNotes()).filter((n) => n.startsWith("approach ")),
  };
}

/** How high a path of deg to from metres past the threshold is, d before it. */
function path(deg = 3, from = 290) {
  return (/** @type {number} */ d) => (d + from) * Math.tan(deg * RAD);
}

/**
 * What NAV radio n says on the ILS of ils(), by the aircraft's place, with the
 * signs sign: the angles off its localizer and its glideslope.
 */
function navSays(n = 1, sign = 1, m = 1400) {
  return ({ d, h, right }) => ({
    ["NAV ACTIVE FREQUENCY:" + n]: 110.3,
    ["NAV HAS LOCALIZER:" + n]: 1,
    ["NAV HAS GLIDE SLOPE:" + n]: 1,
    ["NAV RADIAL ERROR:" + n]: (sign * Math.atan(right / (d + m + 300))) / RAD,
    ["NAV GLIDE SLOPE ERROR:" + n]:
      sign * (Math.atan(h / Math.max(d + 290, 1)) / RAD - 3),
  });
}

/** What the GPS says on a glidepath of deg to RW26, by the aircraft's place. */
function gpsSays(deg = 3, sign = 1) {
  const on = path(deg, 15 / Math.tan(deg * RAD));
  return ({ d, h, right }) => ({
    "GPS DRIVES NAV1": 1,
    "GPS WP NEXT ID": "RW26",
    "GPS WP CROSS TRK": sign * right,
    "GPS HAS GLIDEPATH": 1,
    "GPS VERTICAL ERROR": sign * (h - on(Math.max(d, 0))),
    "GPS VERTICAL ANGLE": deg,
  });
}

/** How many metres n dots of the glidepath or the localizer are, d before. */
function dots(n, d, what = "path", m = 1400) {
  const from = what === "path" ? 290 : m + 300;
  return (d + from) * Math.tan(n * DOT[what] * RAD);
}

module.exports = {
  FIELD,
  FIELD_FT,
  M_PER_FT,
  M_PER_NM,
  dots,
  finals,
  gpsSays,
  ils,
  navSays,
  path,
  place,
  runway,
  wobble,
};
