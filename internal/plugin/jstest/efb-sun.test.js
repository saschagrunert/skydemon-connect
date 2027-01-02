// Unit tests of the sun at the landing, as the EFB app's page Flight tells it
// by the sim's clock: see sun.js. See load.js and efb-helpers.js.
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { plain } = require("./load.js");
const { app } = require("./efb-helpers.js");

const MIN = 60000;
const utc = (text) => Date.parse(text.replace(" ", "T") + ":00Z");
/** ms as the seconds of its day. */
const ofDay = (ms) => (ms / 1000) % 86400;
const simSeconds = (ms) => ms / 1000 + 62135596800;

// The almanacs' times the planner's own sun is tested with.
const ALMANAC = [
  ...fs
    .readFileSync(
      path.join(__dirname, "../../webplan/sun_internal_test.go"),
      "utf8",
    )
    .matchAll(/\{"(.*?)", (\S+), (\S+), "(20.*?)", "(20.*?)"\}/g),
].map(([, name, lat, lon, sunset, sunrise]) => ({
  name,
  place: { lat: Number(lat), lon: Number(lon) },
  sunset: utc(sunset),
  sunrise: utc(sunrise),
}));

test("sunThen: the almanacs' sunsets and sunrises, to two minutes, the nearer one", () => {
  const { sunThen } = app();
  assert.ok(ALMANAC.length >= 10, "no almanac in the planner's test");
  for (const { name, place, sunset, sunrise } of ALMANAC) {
    const near = (ms, set, at) => {
      const sun = sunThen(place, ms);
      assert.ok(sun, name);
      assert.equal(sun.set, set, name);
      assert.ok(Math.abs(sun.at - ofDay(at)) <= 120, name + ": " + sun.at);
      // What both times as shown make.
      const apart = (ofDay(ms) - sun.at - sun.min * 60) % 86400;
      assert.equal(Math.round(apart) + 0, 0, name);
    };
    near(sunset + 3 * MIN, true, sunset);
    near(sunset + 60 * MIN, true, sunset);
    near(sunset - 50 * MIN, true, sunset);
    near(sunrise - 3 * MIN, false, sunrise);
    near(sunrise - 60 * MIN, false, sunrise);
    // By day, and long before the sunset.
    assert.equal(sunThen(place, sunrise + 5 * MIN), null, name);
    assert.equal(sunThen(place, sunset - 65 * MIN), null, name);
  }
});

test("sunThen: night by the rules of the air, once the civil twilight is over", () => {
  const { sunThen } = app();
  const london = { lat: 51.51, lon: -0.13 };
  // In June it ends 48 min after the sunset there.
  const sunset = utc("2023-06-21 20:21");
  assert.equal(sunThen(london, sunset + 40 * MIN).night, false);
  assert.equal(sunThen(london, sunset + 56 * MIN).night, true);
  assert.equal(sunThen(london, sunset - 10 * MIN).night, false);
});

test("sunThen: where the sun stays up nothing, where it stays down neither sunset nor sunrise", () => {
  const { sunThen, sunParts } = app();
  const north = { lat: 78.22, lon: 15.65 };
  for (let hour = 0; hour < 24; hour++) {
    const at = (day) => utc(day + " 00:00") + hour * 60 * MIN;
    assert.equal(sunThen(north, at("2023-06-21")), null);
    const dark = sunThen(north, at("2023-12-21"));
    assert.deepEqual(
      plain(dark),
      { set: true, at: null, min: 0, night: true, late: true },
      hour + " h",
    );
    assert.deepEqual(plain(sunParts(dark)), ["Polar night"]);
  }
});

test("sunHtml: what it says, in amber where a VFR flight falls into the night", () => {
  const { sunHtml, sunParts } = app();
  const at = 16 * 3600 + 31 * 60;
  const said = (more) =>
    sunParts(Object.assign({ set: true, at, night: false }, more)).join(" · ");
  assert.equal(said({ min: 12 }), "Sunset 16:31Z · lands 12 min after");
  assert.equal(said({ min: -25 }), "Sunset 16:31Z · lands 25 min before");
  assert.equal(said({ min: 0 }), "Sunset 16:31Z · lands right then");
  assert.equal(
    said({ min: 112, night: true }),
    "Sunset 16:31Z · lands 1 h 52 min after, at night",
  );
  assert.equal(
    said({ set: false, min: -40, night: true }),
    "Sunrise 16:31Z · lands 40 min before, at night",
  );
  const html = (late, vfr) =>
    sunHtml({ set: true, at, min: 40, night: true, late }, { vfr });
  assert.ok(html(true, true).includes("sdc-warn"));
  assert.ok(!html(true, false).includes("sdc-warn"));
  assert.ok(!html(false, true).includes("sdc-warn"));
  assert.equal(sunHtml(null, { vfr: true }), "");
  assert.equal(sunHtml(undefined, { vfr: true }), "");
});

/**
 * A SunWatch looking at a flight that lands at the last point of its route at
 * there, or with to at its alternate, at the sim's values.
 */
function watching(values) {
  const scope = app(values);
  const watch = new scope.SunWatch();
  const d = {
    route: {
      id: "r",
      points: [
        { lat: 50, lon: 7 },
        { lat: 51.51, lon: -0.13 },
      ],
      alternate: { code: "EDXX", lat: 51.51, lon: 29.87 },
    },
  };
  const live = (ete, to, does = "level") => ({
    routeId: "r",
    legIndex: 1,
    at: [null, { nm: 9, ete, eta: null, fuel: null }],
    passed: [null, null],
    trip: { does },
    alternate: to ? { fuel: null, low: "", to } : null,
  });
  const look = (ete, to, does, flight = 1, took = null) =>
    watch.look(d, live(ete, to, does), values["E:ZULU TIME"], flight, took);
  return { look, watch, d, live };
}

test("SunWatch: the sun where and when the aircraft lands, by the sim's clock and its date", () => {
  const sunset = utc("2023-12-21 15:53");
  const values = {};
  const { look, d, live, watch } = watching(values);
  const now = sunset - 30 * MIN;
  values["E:ZULU TIME"] = ofDay(now);
  values["E:ABSOLUTE TIME"] = simSeconds(now);
  const min = (sun) => sun && Math.round(sun.min / 5) * 5;
  assert.equal(min(look(42 * 60)), 10);
  assert.equal(min(look(5 * 60)), -25);
  // On a diversion that at the alternate, 30° further east: 2 h earlier.
  assert.equal(min(look(42 * 60, { ete: 60 })), 90);
  // Nothing without a time there, once landed, or of another route.
  assert.equal(look(null), null);
  assert.equal(look(60, { ete: null }), null);
  assert.equal(look(60, null, "landed"), null);
  const other = Object.assign({}, d, { route: { id: "other", points: [] } });
  assert.equal(watch.look(other, live(60), 0, 1, null), null);
  assert.equal(watch.look(null, live(60), 0, 1, null), null);
  // The time is the page's, the day the one told, also of a clock that is a
  // little or some hours off, e.g. local.
  for (const off of [-50, 3600, -5 * 3600]) {
    values["E:ABSOLUTE TIME"] = simSeconds(now) + off;
    assert.equal(min(look(42 * 60)), 10, off + " s off");
  }
  // Past midnight.
  const late = utc("2023-12-21 23:50");
  values["E:ZULU TIME"] = ofDay(late);
  values["E:ABSOLUTE TIME"] = simSeconds(late);
  assert.equal(look(3600 * 7.9).set, false);
});

test("SunWatch: a landing at night is late for a flight begun before it alone", () => {
  const values = {};
  const { look } = watching(values);
  const at = (time) => {
    values["E:ZULU TIME"] = ofDay(utc(time));
    values["E:ABSOLUTE TIME"] = simSeconds(utc(time));
  };
  // At the start of the route, the sun sets at 15:28Z.
  at("2023-12-21 15:40");
  let sun = look(2 * 3600);
  assert.deepEqual([sun.night, sun.late], [true, true]);
  // Still, once it is dark around the aircraft.
  at("2023-12-21 17:00");
  sun = look(40 * 60);
  assert.deepEqual([sun.night, sun.late], [true, true]);
  // The next flight begins at night.
  sun = look(40 * 60, null, "level", 2);
  assert.deepEqual([sun.night, sun.late], [true, false]);
});

test("SunWatch: late goes by the takeoff, anew for each flight of a session", () => {
  const values = {};
  const { look } = watching(values);
  const at = (time) => {
    values["E:ZULU TIME"] = ofDay(utc(time));
    values["E:ABSOLUTE TIME"] = simSeconds(utc(time));
    return ofDay(utc(time));
  };
  const late = (...args) => {
    const sun = look(...args);
    assert.ok(sun.night, "at night");
    return sun.late;
  };
  // At the start of the route, the sun sets at 15:28Z and rises at 07:33Z.
  // Engines running in the dark, and a takeoff in it.
  at("2023-12-21 05:00");
  assert.equal(late(60, null, "starts"), false);
  const first = at("2023-12-21 05:10");
  assert.equal(late(60, null, "climbs", 1, first), false);
  at("2023-12-21 06:00");
  assert.equal(look(60, null, "landed", 1, first), null);
  // The next one of the same flight of MSFS's, by day, seen on the ground or
  // not before the takeoff, as after a landing with the engines running.
  at("2023-12-21 15:20");
  assert.equal(late(3 * 3600, null, "starts"), true);
  const second = at("2023-12-21 15:30");
  assert.equal(late(3 * 3600, null, "climbs", 1, second), true);
  at("2023-12-21 18:00");
  assert.equal(late(1800, null, "level", 1, second), true);
  // A touch and go at night is no takeoff of another flight.
  assert.equal(look(60, null, "landed", 1, second), null);
  assert.equal(late(60, null, "level", 1, second), true);
  assert.equal(look(60, null, "landed", 1, second), null);
  const third = at("2023-12-21 18:10");
  assert.equal(late(60, null, "climbs", 1, third), false);
  // An app opened in the air after dark, told of a takeoff by day, also once
  // it is past midnight.
  assert.equal(late(60, null, "level", 2, second), true);
  at("2023-12-22 00:30");
  assert.equal(late(60, null, "level", 3, second), true);
  assert.equal(late(60, null, "level", 4, third), false);
});

test("SunWatch: nothing without a date of the sim's", () => {
  for (const told of [0, NaN, undefined, 3600, Infinity]) {
    const { look } = watching({
      "E:ZULU TIME": 72000,
      "E:ABSOLUTE TIME": told,
    });
    assert.equal(look(60), null, String(told));
  }
});
