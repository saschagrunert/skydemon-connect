// The route's JSON against the scripts that read it: testdata/
// route.golden.json, which a Go test keeps to what the route server sends,
// goes through the G1000 plugin and the EFB app as an answer of
// SkyDemonConnect's, from the poll on, loaded, shown and sent, behind a
// Proxy that notes each key they read. They read no key the route lacks,
// e.g. one misspelt or dropped, and each it has.
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { load, simVar, quietConsole, settle } = require("./load.js");

/** The paths of value's keys, e.g. "points.lat", also in arrays. */
function keyPaths(value, prefix) {
  if (Array.isArray(value)) {
    return value.flatMap((v) => keyPaths(v, prefix));
  }
  if (value === null || typeof value !== "object") {
    return [];
  }
  return Object.entries(value).flatMap(([key, v]) => {
    const p = prefix === "" ? key : prefix + "." + key;
    return [p, ...keyPaths(v, p)];
  });
}

const golden = JSON.parse(
  fs.readFileSync(
    path.join(__dirname, "testdata", "route.golden.json"),
    "utf8",
  ),
);
const paths = new Set(keyPaths(golden, ""));

/**
 * The golden route as a flight from the aircraft's position, on the
 * ground at its start, by a point to an aerodrome 0.2° east: its point
 * three times and a payload besides its fuel, with the keys they have,
 * which are all the route's.
 */
function goldenFlight() {
  const route = JSON.parse(JSON.stringify(golden));
  const p = route.points[0];
  route.points = [0, 0.1, 0.2].map((east, i) =>
    Object.assign({}, p, {
      lat: 50,
      lon: 7 + east,
      aerodrome: i !== 1,
      type: i === 1 ? "ReportingPoint" : "Aerodrome",
      // The last leg at the route's level.
      levelFt: [0, p.levelFt, route.levelFt][i],
    }),
  );
  // Its fuel unit known, so that the capacity is compared.
  route.fuelUnitAssumed = false;
  // A payload too, with the keys of its fuel.
  route.loads.push(
    Object.assign({}, route.loads[0], {
      name: "Pilot",
      fuel: false,
      amount: 80,
    }),
  );
  // Saved during the flight, which starts at 0 for both scripts.
  route.savedAt = 1;
  return route;
}

/**
 * value behind a Proxy that adds the path of each key read, or asked for
 * with in, to reads, also below it: an array's elements have its path.
 * JSON.stringify reads the value itself, not through the Proxy, as it
 * reads every key: a script's copy reads no key it uses. A promise's
 * look for a then isn't one either.
 */
function recording(value, reads) {
  const proxies = new WeakMap();
  const wrap = (v, prefix) => {
    if (v === null || typeof v !== "object") {
      return v;
    }
    if (!proxies.has(v)) {
      const at = (key) => (prefix === "" ? key : prefix + "." + key);
      proxies.set(
        v,
        new Proxy(v, {
          get(target, key, receiver) {
            if (typeof key === "symbol") {
              return Reflect.get(target, key, receiver);
            }
            // A promise resolved with it looks for a then: no key.
            if (key === "then") {
              return undefined;
            }
            if (key === "toJSON") {
              return () => JSON.parse(JSON.stringify(target));
            }
            if (Array.isArray(target)) {
              return /^\d+$/.test(key)
                ? wrap(target[key], prefix)
                : Reflect.get(target, key, receiver);
            }
            reads.add(at(key));
            return wrap(target[key], at(key));
          },
          has(target, key) {
            if (typeof key === "string" && !Array.isArray(target)) {
              reads.add(at(key));
            }
            return Reflect.has(target, key);
          },
          ownKeys() {
            throw new Error(
              "the keys of " + (prefix || "the route") + " listed: copy it",
            );
          },
        }),
      );
    }
    return proxies.get(v);
  };
  return wrap(value, "");
}

/**
 * A script's fetch, which answers as SkyDemonConnect with route, and its
 * JSON, whose parse of the answer's text is a copy of route behind a
 * Proxy that adds the path of each key read to reads, see recording: a
 * new one each time, as JSON.parse's, so that what a script does to a
 * copy of it, e.g. routeKey's, leaves the answer as it was.
 */
function answering(route, reads) {
  const text = JSON.stringify(route);
  return {
    fetch: (url) =>
      Promise.resolve({
        ok: true,
        status: 200,
        headers: { get: () => null },
        // The balance's answer and the cruise's aren't the route's.
        text: () =>
          Promise.resolve(/\/(balance|measured)\?/.test(url) ? "{}" : text),
      }),
    JSON: {
      parse: (s, reviver) =>
        s === text
          ? recording(JSON.parse(text), reads)
          : JSON.parse(s, reviver),
      stringify: JSON.stringify,
    },
  };
}

// Whether the timers fire: not once a script is done with, as the EFB
// app's tick would go on for ever.
const clock = { on: true };

/**
 * Timers that fire on their own, those of the delays in now, while
 * clock.on.
 */
function someTimers(now) {
  return {
    setTimeout: (fn, ms) =>
      clock.on && now.includes(ms) ? setImmediate(fn) : null,
    clearTimeout: (t) => t && clearImmediate(t),
  };
}

// The sim: a Cessna on the ground at the route's start, its engine
// running, tanks and stations of its own, and its airports.
const SIM = {
  "SIM ON GROUND": 1,
  "PLANE LATITUDE": 50,
  "PLANE LONGITUDE": 7,
  "ENG COMBUSTION:1": 1,
  "NUMBER OF ENGINES": 1,
  "E:ZULU TIME": 3600,
  "FUEL TANK LEFT MAIN CAPACITY": 20,
  "FUEL TANK RIGHT MAIN CAPACITY": 20,
  "FUEL WEIGHT PER GALLON": 6,
  "PAYLOAD STATION COUNT": 2,
  "PAYLOAD STATION NAME:1": "Pilot",
  "PAYLOAD STATION NAME:2": "Baggage",
  "EMPTY WEIGHT": 1600,
  "MAX GROSS WEIGHT": 2500,
};
const SEARCH = { Airport: "sA", Intersection: "sW", Vor: "sV", Ndb: "sN" };
const BY_SEARCH = { sA: "A", sW: "W", sV: "V", sN: "N" };
const AIRPORTS = [
  { icao: "AED    EDAA ", lat: 50, lon: 7 },
  { icao: "AED    EDBB ", lat: 50, lon: 7.2 },
];

/** The sim's facility loader, which finds AIRPORTS. */
function facLoader() {
  return {
    startNearestSearchSession: (search) =>
      Promise.resolve({
        searchNearest: () =>
          Promise.resolve({
            added: AIRPORTS.filter((f) => f.icao[0] === BY_SEARCH[search]).map(
              (f) => f.icao,
            ),
            removed: [],
          }),
      }),
    getFacility: (type, icao) => {
      const f = AIRPORTS.find((x) => x.icao === icao);
      return f ? Promise.resolve(f) : Promise.reject(new Error("none"));
    },
  };
}

/** The avionics framework's parts both use. */
const FRAMEWORK = {
  FacilitySearchType: SEARCH,
  FacilityType: { Airport: "A", Intersection: "W", VOR: "V", NDB: "N" },
  FlightPlanSegmentType: { Departure: 1, Enroute: 2, Destination: 3 },
  LegType: { Discontinuity: 99, ThruDiscontinuity: 100 },
  FlightPlanRouteUtils: {
    emptyRoute: () => ({ enroute: [] }),
    emptyEnrouteLeg: () => ({ fixIcao: null, hasLatLon: false }),
  },
  UserFacilityUtils: {
    createFromLatLon: (icao, lat, lon) => ({ icao, icaoStruct: {}, lat, lon }),
  },
};

/**
 * The keys the G1000 plugin reads of route, an answer of SkyDemonConnect's:
 * offered at its start, which loads it, away from it, which asks, and at
 * its start over a flight plan of the pilot's, which may be the route it
 * follows.
 */
async function g1000Reads(route) {
  const reads = new Set();
  const air = Object.assign({}, SIM, { "SIM ON GROUND": 0 });
  for (const [values, planned] of [
    [SIM, false],
    [air, false],
    [SIM, true],
  ]) {
    const scope = load(
      "SkyDemonConnect/route-plugin.js",
      Object.assign(
        {
          console: quietConsole().console,
          document: {
            getElementById: () => null,
            createElement: () => ({ style: {}, appendChild: () => {} }),
            body: { appendChild: () => {} },
          },
          SimVar: simVar(Object.assign({}, values)),
          ...answering(route, reads),
          msfssdk: Object.assign(
            { registerPlugin: () => {}, AvionicsPlugin: class {} },
            FRAMEWORK,
          ),
        },
        someTimers([]),
      ),
      ["SkyDemonConnectRoutePlugin"],
    );
    // In the G1000's MFD, by its view service: see avionicsOf.
    const p = new scope.SkyDemonConnectRoutePlugin();
    p.binder = { viewService: { open: () => null } };
    p.onInstalled();
    await settle();
    p.startedAt = 0;
    p.ownLoaded = Promise.resolve();
    const legs = planned ? [{ leg: { type: 1, fixIcao: "WED    PILOT" } }] : [];
    const plan = {
      segmentsOfType: (type) => (type === 2 ? [{ segmentIndex: 1, legs }] : []),
      calculate: () => Promise.resolve(),
      legs: () => legs.values(),
    };
    p.binder = {
      fms: {
        facLoader: facLoader(),
        hasPrimaryFlightPlan: () => true,
        emptyPrimaryFlightPlan: () => {
          legs.length = 0;
          return Promise.resolve();
        },
        getPrimaryFlightPlan: () => plan,
        setOrigin: () => {},
        setDestination: () => {},
        addUserFacility: () => {},
        removeUserFacility: () => {},
        insertWaypoint: (segment, f) => {
          legs.push({ leg: { type: 1, fixIcao: f.icao } });
          return {};
        },
        setUserConstraintAdvanced: () => {},
      },
    };
    await p.pollOnce();
    await settle();
    await p.loads;
  }
  return reads;
}

/** A Subject of the avionics framework, enough for the app. */
const Subject = {
  create: (v) => ({
    get: () => v,
    set: (x) => {
      v = x;
    },
    sub: () => ({ destroy: () => {} }),
  }),
};

/**
 * The keys the EFB app reads of route, an answer of SkyDemonConnect's:
 * shown, sent at its start and its fuel and payload loaded, in its page's
 * pilot log, on the ground and in flight.
 */
async function efbReads(route) {
  const reads = new Set();
  const values = Object.assign({}, SIM);
  const scope = load(
    "efb_ui/efb_apps/SkyDemonConnect/SkyDemonConnect.js",
    Object.assign(
      {
        console: quietConsole().console,
        SimVar: {
          GetSimVarValue: simVar(values).GetSimVarValue,
          SetSimVarValue: (name, unit, v) => {
            values[name] = v;
            return Promise.resolve();
          },
        },
        GameState: { ingame: 3 },
        ...answering(route, reads),
        msfssdk: Object.assign(
          {
            DisplayComponent: class {},
            Subject,
            FacilityLoader: class {
              constructor() {
                return facLoader();
              }
            },
            FacilityRepository: { getRepository: () => ({}) },
            GameStateProvider: { get: () => ({ get: () => 3 }) },
            FlightPlanRouteManager: {
              getManager: () =>
                Promise.resolve({
                  sendRouteToAvionics: () => Promise.resolve(),
                }),
            },
          },
          FRAMEWORK,
        ),
        EFB_API: { use: () => {} },
      },
      someTimers([15000, 1000]),
    ),
    [
      "Sender",
      "routeHtml",
      "loadsHtml",
      "planHtml",
      "aboutHtml",
      "profileHtml",
      "fuelHeadHtml",
      "comingCells",
      "nextParts",
      "profileHint",
    ],
  );
  const s = new scope.Sender({}, null);
  s.startedAt = 0;
  // The FIS's answer isn't the route's.
  s.watch.fis.ask = () => Promise.resolve();
  await s.pollOnce();
  await settle();
  await s.loadNewest();
  // The page, on the ground and in flight, as the tracker follows it.
  const d = s.details.get();
  assert.ok(d, "the EFB app shows no route");
  scope.loadsHtml(d);
  scope.fuelHeadHtml(d);
  scope.planHtml(d);
  scope.aboutHtml(d);
  scope.profileHtml(d.route);
  scope.comingCells({ route: d.route, departure: null, fixes: [] }, true);
  scope.routeHtml(d, null, 1);
  values["SIM ON GROUND"] = 0;
  values["GROUND VELOCITY"] = 100;
  values["PLANE LATITUDE"] = 50.001;
  values["PLANE LONGITUDE"] = 7.05;
  s.tick();
  // As with avionics that tell no flight plan, see Sender.flownLog.
  s.planTold.at = 0;
  s.planLog.way.alone = true;
  s.tick();
  await settle();
  clock.on = false;
  await settle();
  scope.routeHtml(d, s.live.get(), 0);
  scope.nextParts(d, s.live.get());
  // After the landing, which cruise profile was flown, by a burn far off.
  scope.profileHint(
    { altFt: 2000, kt: 125, kias: 120, gph: 50, flowGph: 50, minutes: 9 },
    { route: d.route, lbsPerGallon: 6 },
  );
  return reads;
}

test("the scripts read only keys of the route, and every one", async () => {
  assert.ok(paths.size > 0, "no keys in the golden file");
  const reads = new Set([
    ...(await g1000Reads(goldenFlight())),
    ...(await efbReads(goldenFlight())),
  ]);
  for (const p of reads) {
    assert.ok(paths.has(p), p + " is read, but no key of the route");
  }
  for (const p of paths) {
    assert.ok(
      reads.has(p),
      p + " is read by neither script: read it, or don't send it",
    );
  }
});

// What VATSIM's form gets of routes' cruise, which a Go test keeps to what
// vatsim.go works out: the true airspeed, in whole knots, and the
// endurance, in whole minutes, 0 without.
const cruiseGolden = JSON.parse(
  fs.readFileSync(
    path.join(__dirname, "testdata", "cruise.golden.json"),
    "utf8",
  ),
);

test("the EFB's pilot log has the cruise of VATSIM's form", () => {
  const { cruiseAt, trueAirspeed, plannedLevel, enduranceOf } = load(
    "efb_ui/efb_apps/SkyDemonConnect/SkyDemonConnect.js",
    {
      console: quietConsole().console,
      SimVar: simVar({}),
      msfssdk: { DisplayComponent: class {}, Subject },
      EFB_API: { use: () => {} },
    },
    ["cruiseAt", "trueAirspeed", "plannedLevel", "enduranceOf"],
  );
  // As PlannedLevel has it: 5500 ft and FL55 are two levels.
  for (const flightLevel of [false, true]) {
    const leg = { levelFt: 5500, flightLevel };
    const route = { levelFt: 5500, flightLevel: !flightLevel, points: [leg] };
    assert.equal(plannedLevel(route).flightLevel, flightLevel);
  }
  assert.ok(cruiseGolden.length > 0, "no routes in the golden file");
  for (const [i, c] of cruiseGolden.entries()) {
    const level = plannedLevel(c.route).feet;
    const kt = trueAirspeed(
      c.route.performance,
      cruiseAt(c.route.performance, level),
      level,
    );
    assert.equal(Math.round(kt), c.speedKt, "route " + i + "'s airspeed");
    const sec = enduranceOf(c.route);
    assert.equal(
      sec === null ? 0 : Math.round(sec / 60),
      c.enduranceMin,
      "route " + i + "'s endurance",
    );
  }
});

/**
 * The JSON names of route.Told's fields, and of route.Route's whose
 * comment says the route server sets them with each answer, as in
 * internal/route/route.go.
 */
function perAnswerFields() {
  const src = fs.readFileSync(
    path.join(__dirname, "..", "..", "route", "route.go"),
    "utf8",
  );
  const fields = [];
  for (const name of ["Told", "Route"]) {
    const start = src.indexOf("\ntype " + name + " struct {\n");
    assert.ok(start >= 0, "no route." + name + " in route.go");
    const body = src.slice(start, src.indexOf("\n}\n", start));
    let comment = "";
    let commenting = false;
    for (const raw of body.split("\n").slice(2)) {
      const line = raw.trim();
      if (line.startsWith("//")) {
        if (!commenting) {
          comment = "";
        }
        commenting = true;
        comment += " " + line.slice(2).trim();
        continue;
      }
      commenting = false;
      if (line === "") {
        comment = "";
        continue;
      }
      const tag = /`json:"([^",]+)/.exec(line);
      if (tag && (name === "Told" || /\bwith each answer\b/.test(comment))) {
        fields.push(tag[1]);
      }
    }
  }
  return fields;
}

test("ANSWER_FIELDS are route.Route's fields set with each answer", () => {
  const { ANSWER_FIELDS } = load(
    "efb_ui/efb_apps/SkyDemonConnect/SkyDemonConnect.js",
    {
      console: quietConsole().console,
      SimVar: simVar({}),
      msfssdk: {
        DisplayComponent: class {},
        Subject: { create: () => ({}) },
        FacilityLoader: class {},
        FacilityRepository: { getRepository: () => ({}) },
      },
      EFB_API: { use: () => {} },
    },
    ["ANSWER_FIELDS"],
  );
  const fields = perAnswerFields();
  assert.ok(fields.length >= 5, fields.join(", "));
  assert.deepEqual([...ANSWER_FIELDS].sort(), fields.sort());
});
