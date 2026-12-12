// Unit tests of the names of user waypoints, which the G1000 plugin and
// the EFB app share: see load.js.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { load, simVar, plain, quietConsole, sdcList } = require("./load.js");

// The framework's enums, as far as the lookups and loads use them.
const S = { Airport: "sA", Intersection: "sW", Vor: "sV", Ndb: "sN" };
const T = { Airport: "A", Intersection: "W", VOR: "V", NDB: "N", USR: "U" };
const BY_SEARCH = { sA: "A", sW: "W", sV: "V", sN: "N" };

/** A facility of type at a position: its ICAO string has ident. */
function fac(type, id, lat, lon) {
  const icao = type + "ED    " + id.padEnd(5);
  return { icao, icaoStruct: { ident: id }, lat, lon };
}

/**
 * The sim's facility loader with facilities: each nearest search finds
 * all of its kind, the lookup keeps those near enough.
 */
function facLoader(facilities) {
  return {
    startNearestSearchSession: (search) =>
      Promise.resolve({
        searchNearest: () =>
          Promise.resolve({
            added: facilities
              .filter((f) => f.icao[0] === BY_SEARCH[search])
              .map((f) => f.icao),
            removed: [],
          }),
      }),
    getFacility: (type, icao) => {
      const f = facilities.find((x) => x.icao === icao);
      return f ? Promise.resolve(f) : Promise.reject(new Error("none"));
    },
  };
}

/** The framework's parts both scripts use, with user facilities. */
function frameworkParts() {
  return {
    FacilitySearchType: S,
    FacilityType: T,
    FlightPlanSegmentType: { Enroute: 2, Destination: 3 },
    FlightPlanRouteUtils: {
      emptyRoute: () => ({ enroute: [] }),
      emptyEnrouteLeg: () => ({ fixIcao: null, hasLatLon: false, name: "" }),
    },
    UserFacilityUtils: {
      createFromLatLon: (icao, lat, lon, temporary) => ({
        icao,
        icaoStruct: { ident: icao.substring(7).trim() },
        lat,
        lon,
        temporary,
      }),
    },
  };
}

/** The G1000 plugin's scope, with garminsdk as the framework's. */
function g1000(garminsdk) {
  return load(
    "SkyDemonConnect/route-plugin.js",
    {
      console: quietConsole().console,
      SimVar: simVar({}),
      msfssdk: Object.assign(
        {
          registerPlugin: () => {},
          AvionicsPlugin: class {},
          // The FMS's repository: see fms.
          FacilityRepository: { getRepository: (bus) => bus.facilities },
          // An ICAO value as a string: see fms's icaoValues.
          ICAO: { valueToStringV1: (v) => v.string },
        },
        frameworkParts(),
      ),
      garminsdk,
    },
    [
      "userNumber",
      "userPrefix",
      "userIdents",
      "facilitiesOf",
      "resolve",
      "loadV1",
      "loadV2",
      "MAX_USER",
    ],
  );
}

/** The EFB app's scope. */
function efb() {
  const Subject = {
    create: (v) => ({ get: () => v, set: () => {}, sub: () => ({}) }),
  };
  return load(
    "efb_ui/efb_apps/SkyDemonConnect/SkyDemonConnect.js",
    {
      console: quietConsole().console,
      SimVar: simVar({}),
      msfssdk: Object.assign(
        {
          DisplayComponent: class {},
          Subject,
          FacilityLoader: class {},
          FacilityRepository: { getRepository: () => ({}) },
        },
        frameworkParts(),
      ),
      EFB_API: { use: () => {} },
    },
    [
      "userNumber",
      "userIdents",
      "facilitiesOf",
      "avionicsRoute",
      "legsOf",
      "routeHtml",
    ],
  );
}

// A route of every kind of point, 0.1 degrees apart, beyond the lookups'
// radii, with the sim's facilities: its first and last aerodrome are
// airports, its third point a VOR, which the two after it are on too.
// Two of its points are towns, two the pilot's own user waypoints.
const at = (i) => ({ lat: 50, lon: 7 + 0.1 * i });
const ROUTE = {
  id: "r",
  name: "Test",
  points: [
    { ...at(0), aerodrome: true, type: "Aerodrome" },
    { ...at(1), type: "ReportingPoint" },
    { ...at(2), type: "ReportingPoint" },
    { ...at(2), type: "ReportingPoint" },
    { ...at(2), type: "RadioAid" },
    { ...at(5), type: "RadioAid" },
    { ...at(6), type: "Unknown" },
    { ...at(7), aerodrome: true, type: "Aerodrome" },
    { ...at(8), type: "ReportingPoint" },
    { ...at(9), type: "Waypoint" },
    { ...at(9), lat: 50.1, type: "Town" },
    { ...at(9), lat: 50.2, type: "Town" },
    { ...at(9), lat: 50.3, type: "UserWaypoint" },
    { ...at(9), lat: 50.4, type: "userwaypoint" },
    { ...at(10), aerodrome: true, type: "Aerodrome" },
  ],
};
const SIM = [
  fac("A", "EDAA", 50, 7),
  fac("V", "ABC", 50, 7.2),
  fac("A", "EDBB", 50, 8),
];
const IDENTS = [
  null,
  "VRP01",
  null,
  "WPT01",
  "WPT02",
  "NAV01",
  "WPT03",
  "AD01",
  "VRP02",
  "WPT04",
  "TWN01",
  "TWN02",
  "USR01",
  "USR02",
  null,
];
// The points as the G1000's flight plan and the EFB's log name them.
const NAMES = IDENTS.map(
  (id, i) => id || { 0: "EDAA", 2: "ABC", 14: "EDBB" }[i],
);

test("userNumber: 01 to 99, then base 36 pairs with a letter, to ZZ", () => {
  const { userNumber, MAX_USER } = g1000();
  assert.equal(MAX_USER, 1295);
  for (const [n, number] of [
    [1, "01"],
    [9, "09"],
    [99, "99"],
    [100, "0A"],
    [125, "0Z"],
    [126, "1A"],
    [359, "9Z"],
    [360, "A0"],
    [1295, "ZZ"],
  ]) {
    assert.equal(userNumber(n), number, String(n));
  }
  assert.equal(userNumber(1296), null);

  const all = [];
  for (let n = 1; n <= MAX_USER; n++) {
    all.push(userNumber(n));
  }
  assert.equal(new Set(all).size, MAX_USER);
  assert.ok(all.every((s) => /^[0-9A-Z]{2}$/.test(s) && s !== "00"));
  // Beyond 99 none looks like a decimal one.
  assert.ok(all.slice(99).every((s) => /[A-Z]/.test(s)));
});

test("userPrefix: by what SkyDemon has the point as", () => {
  const { userPrefix } = g1000();
  for (const [p, same, prefix] of [
    [{ type: "ReportingPoint" }, false, "VRP"],
    [{ type: "reportingpoint" }, false, "VRP"],
    [{ type: "RadioAid" }, false, "NAV"],
    [{ type: "Town" }, false, "TWN"],
    [{ type: "town" }, false, "TWN"],
    [{ type: "UserWaypoint" }, false, "USR"],
    [{ type: "userwaypoint" }, false, "USR"],
    [{ type: "Aerodrome", aerodrome: true }, false, "AD"],
    [{ type: "Unknown" }, false, "WPT"],
    [{ type: "Waypoint" }, false, "WPT"],
    [{}, false, "WPT"],
    // On the fix of the point before.
    [{ type: "RadioAid" }, true, "WPT"],
    [{ type: "ReportingPoint" }, true, "WPT"],
    [{ type: "Town" }, true, "WPT"],
    [{ type: "UserWaypoint" }, true, "WPT"],
  ]) {
    assert.equal(userPrefix(p, same), prefix, JSON.stringify(p));
  }
});

test("userIdents: numbered by kind along the route, unique, to 1295", () => {
  const { userIdents } = g1000();
  assert.deepEqual(
    plain(
      userIdents(["VRP", null, "TWN", "USR", "WPT", "VRP", "AD", "TWN", "USR"])
        .idents,
    ),
    [
      "VRP01",
      null,
      "TWN01",
      "USR01",
      "WPT01",
      "VRP02",
      "AD01",
      "TWN02",
      "USR02",
    ],
  );

  // 1296 of one kind: the last has none, the other kinds go on.
  const prefixes = [];
  for (let i = 0; i < 1296; i++) {
    prefixes.push("WPT", i % 100 === 0 ? "NAV" : null);
  }
  const idents = plain(userIdents(prefixes).idents);
  const wpt = idents.filter((s, i) => prefixes[i] === "WPT");
  assert.equal(wpt[98], "WPT99");
  assert.equal(wpt[99], "WPT0A");
  assert.equal(wpt[1294], "WPTZZ");
  assert.equal(wpt[1295], null);
  assert.deepEqual(
    idents.filter((s, i) => prefixes[i] === "NAV"),
    Array.from(
      { length: 13 },
      (_, i) => "NAV" + String(i + 1).padStart(2, "0"),
    ),
  );
  const named = idents.filter(Boolean);
  assert.equal(new Set(named).size, named.length);
  assert.ok(named.every((s) => /^[A-Z0-9]{1,5}$/.test(s)));
});

test("facilitiesOf: user waypoints by kind, a run on one fix as WPT", async () => {
  for (const scope of [g1000(), efb()]) {
    const { facs, idents, failed } = await scope.facilitiesOf(
      facLoader(SIM),
      ROUTE,
    );
    assert.equal(failed, 0);
    assert.deepEqual(
      plain(facs.map((f) => (f ? f.icao.substring(7).trim() : null))),
      [
        "EDAA",
        null,
        "ABC",
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        "EDBB",
      ],
    );
    assert.deepEqual(plain(idents), IDENTS);
  }
});

/**
 * A G1000's FMS, as far as the loads use it, its user facilities those
 * given and those added, its Direct-To flight plan to the ICAO strings
 * in dto, its legs' fixes as ICAO values only with icaoValues, as in newer
 * frameworks: what the loads did goes to log, and insertWaypoint throws
 * while failInsert is set.
 */
function fms(log, users) {
  const plan = {
    segmentsOfType: (type) => (type === 2 ? [{ segmentIndex: 1 }] : []),
    calculate: () => Promise.resolve(),
  };
  const repo = new Map((users || []).map((f) => [f.icao, f]));
  const loader = facLoader(SIM);
  const m = {
    repo,
    dto: [],
    icaoValues: false,
    failInsert: false,
    bus: {
      facilities: {
        forEach: (fn, types) =>
          [...repo.values()]
            .filter((f) => types.includes(f.icao[0]))
            .forEach(fn),
      },
    },
    facLoader: {
      startNearestSearchSession: loader.startNearestSearchSession,
      getFacility: (type, icao) =>
        repo.has(icao)
          ? Promise.resolve(repo.get(icao))
          : loader.getFacility(type, icao),
    },
    emptyPrimaryFlightPlan: () => {
      log.push(["empty"]);
      return Promise.resolve();
    },
    getPrimaryFlightPlan: () => plan,
    hasDirectToFlightPlan: () => m.dto.length > 0,
    getDirectToFlightPlan: () => ({
      legs: () =>
        m.dto.map((icao) => ({
          leg: m.icaoValues
            ? { fixIcaoStruct: { string: icao } }
            : { fixIcao: icao },
        })),
    }),
    setOrigin: (f) => log.push(["origin", f.icao]),
    setDestination: (f) => log.push(["destination", f.icao]),
    addUserFacility: (f) => {
      log.push(["add", f.icao]);
      repo.set(f.icao, f);
    },
    removeUserFacility: (f) => {
      log.push(["remove", f.icao]);
      repo.delete(f.icao);
    },
    insertWaypoint: (segment, f) => {
      if (m.failInsert) {
        throw new Error("refused");
      }
      log.push(["insert", f.icao]);
      return {};
    },
  };
  return m;
}

// A pilot's own user waypoint, of the name of one of ours.
const PILOT = fac("U", "VRP01", 51, 8);
PILOT.icao = "U  NXI VRP01";

// A shorter route after ROUTE: its only user waypoint is VRP01 again.
const SHORT = {
  id: "s",
  name: "Short",
  points: [ROUTE.points[0], { ...at(3), type: "ReportingPoint" }].concat(
    ROUTE.points.slice(-1),
  ),
};

// A route of ROUTE's airports alone: no user waypoints.
const DIRECT = {
  id: "d",
  name: "Direct",
  points: [ROUTE.points[0]].concat(ROUTE.points.slice(-1)),
};

/** The ICAO strings of log's entries of what, e.g. add. */
function logged(log, what) {
  return log.filter(([w]) => w === what).map(([, icao]) => icao);
}

/** The ICAO strings of ROUTE's user waypoints in scope. */
function usersOf(scope) {
  return IDENTS.filter(Boolean).map(
    (id) => "USD" + scope.padEnd(4) + id.padEnd(5),
  );
}

test("loadV1: the user waypoints by kind, of the route's ICAO strings", async () => {
  const { resolve, loadV1 } = g1000();
  const log = [];
  const m = fms(log);
  const plan = await resolve(m, ROUTE);
  assert.equal(await loadV1(m, ROUTE, plan), true);
  const users = usersOf("");
  assert.deepEqual(logged(log, "add"), users);
  assert.ok(users.every((icao) => icao.length === 12));
  assert.deepEqual(
    logged(log, "insert").map((icao) => icao.substring(7).trim()),
    NAMES.slice(1, -1),
  );
  assert.deepEqual(logged(log, "remove"), []);

  // A load that fails removes none; the next one does.
  log.length = 0;
  m.failInsert = true;
  await assert.rejects(loadV1(m, SHORT, await resolve(m, SHORT)), /refused/);
  assert.deepEqual(logged(log, "remove"), []);
  m.failInsert = false;
  log.length = 0;
  assert.equal(await loadV1(m, SHORT, await resolve(m, SHORT)), true);
  assert.deepEqual(logged(log, "add"), [users[0]]);
  assert.deepEqual(logged(log, "remove"), users.slice(1));

  // More than 1295 of one kind: refused before the flight plan is emptied.
  log.length = 0;
  plan.legs[0].user = null;
  await assert.rejects(loadV1(m, ROUTE, plan), /too many points/);
  assert.deepEqual(log, []);
});

test("loadV1: without a repository to go through, the last route's are removed", async () => {
  const { resolve, loadV1 } = g1000();
  const log = [];
  const m = fms(log);
  m.bus.facilities = {};
  const users = usersOf("");
  assert.equal(await loadV1(m, ROUTE, await resolve(m, ROUTE)), true);
  log.length = 0;
  assert.equal(await loadV1(m, SHORT, await resolve(m, SHORT)), true);
  assert.deepEqual(logged(log, "remove"), users.slice(1));

  // SHORT's VRP01 has the Direct-To to it: ROUTE leaves it alone, its
  // VRP01 becomes VRP03.
  const dto = m.repo.get(users[0]);
  m.dto = [dto.icao];
  log.length = 0;
  const plan = await resolve(m, ROUTE);
  assert.equal(await loadV1(m, ROUTE, plan), true);
  assert.equal(m.repo.get(dto.icao), dto);
  assert.ok(log.every(([, icao]) => icao !== dto.icao));
  assert.deepEqual(
    logged(log, "insert").map((icao) => icao.substring(7).trim()),
    ["VRP03"].concat(NAMES.slice(2, -1)),
  );

  // The Direct-To gone, the next load removes SHORT's VRP01 too, though
  // no repository says it is there.
  m.dto = [];
  log.length = 0;
  assert.equal(await loadV1(m, DIRECT, await resolve(m, DIRECT)), true);
  assert.ok(logged(log, "remove").includes(dto.icao));
  assert.deepEqual([...m.repo.keys()], []);
});

test("loadV1: a Direct-To whose legs have the fix as an ICAO value only", async () => {
  const { resolve, loadV1 } = g1000();
  const log = [];
  const m = fms(log);
  m.icaoValues = true;
  assert.equal(await loadV1(m, SHORT, await resolve(m, SHORT)), true);
  const dto = m.repo.get(usersOf("")[0]);
  m.dto = [dto.icao];
  log.length = 0;
  const plan = await resolve(m, ROUTE);
  assert.equal(await loadV1(m, ROUTE, plan), true);
  assert.equal(m.repo.get(dto.icao), dto);
  assert.ok(log.every(([, icao]) => icao !== dto.icao));
  assert.equal(plan.legs.find((p) => p.user).user, "VRP03");
});

test("loadV1: a named one the Direct-To keeps takes the next digit of its name", async () => {
  const { resolve, loadV1 } = g1000();
  const log = [];
  const m = fms(log);
  const route = {
    id: "e",
    name: "E",
    points: [
      ROUTE.points[0],
      { ...at(1), type: "ReportingPoint", ident: "E" },
      { ...at(3), type: "ReportingPoint", ident: "E" },
      ROUTE.points.at(-1),
    ],
  };
  let plan = await resolve(m, route);
  assert.deepEqual(plain(plan.legs.map((p) => p.user)), ["E", "E2"]);
  assert.equal(await loadV1(m, route, plan), true);
  // E2 has the Direct-To to it: E3, not E22.
  m.dto = ["USD    E2   "];
  plan = await resolve(m, route);
  assert.equal(await loadV1(m, route, plan), true);
  assert.deepEqual(plain(plan.legs.map((p) => p.user)), ["E", "E3"]);
});

test("loadV1: a load that fails midway notes its user waypoints for the next", async () => {
  const { resolve, loadV1 } = g1000();
  const log = [];
  const m = fms(log);
  m.bus.facilities = {};
  assert.equal(await loadV1(m, SHORT, await resolve(m, SHORT)), true);
  // ROUTE's are added, then the G1000 throws: none is removed.
  m.failInsert = true;
  log.length = 0;
  await assert.rejects(loadV1(m, ROUTE, await resolve(m, ROUTE)), /refused/);
  assert.deepEqual(logged(log, "add"), usersOf(""));
  assert.deepEqual(logged(log, "remove"), []);
  // The next load removes those it doesn't reuse, without a repository.
  m.failInsert = false;
  log.length = 0;
  assert.equal(await loadV1(m, SHORT, await resolve(m, SHORT)), true);
  assert.deepEqual(logged(log, "remove"), usersOf("").slice(1));
});

test("loadV2: a loader that throws puts the user waypoints back as well", async () => {
  let fail = null;
  const garminsdk = {
    GarminPrimaryFlightPlanRouteLoader: class {
      loadRoute() {
        return fail ? Promise.reject(fail) : Promise.resolve(true);
      }
    },
  };
  const { resolve, loadV2 } = g1000(garminsdk);
  const log = [];
  const m = fms(log);
  m.bus.facilities = {};
  assert.equal(await loadV2(m, ROUTE, await resolve(m, ROUTE)), true);
  const users = usersOf("NXI");
  const route = users.map((icao) => m.repo.get(icao));

  // Thrown, e.g. cancelled: ROUTE's user waypoints are back, the error
  // goes on.
  fail = new Error("cancelled");
  log.length = 0;
  await assert.rejects(loadV2(m, SHORT, await resolve(m, SHORT)), /cancelled/);
  assert.deepEqual(
    users.map((icao) => m.repo.get(icao)),
    route,
  );
  assert.deepEqual(logged(log, "remove"), []);

  // ROUTE's are still the ones the next load removes.
  fail = null;
  log.length = 0;
  assert.equal(await loadV2(m, SHORT, await resolve(m, SHORT)), true);
  assert.deepEqual(logged(log, "remove"), users.slice(1));
});

test("loadV2: its own user waypoints, the pilot's kept, put back when refused", async () => {
  let loaded = null;
  let ok = true;
  const garminsdk = {
    GarminPrimaryFlightPlanRouteLoader: class {
      loadRoute(r) {
        // Whether each fix is a facility by then.
        loaded = r.enroute.map((leg) => [
          leg.fixIcao.ident,
          leg.hasLatLon,
          SIM.concat([...m.repo.values()]).some(
            (f) => f.icaoStruct === leg.fixIcao,
          ),
        ]);
        return Promise.resolve(ok);
      }
    },
  };
  const { resolve, loadV2 } = g1000(garminsdk);
  const log = [];
  const m = fms(log, [PILOT]);
  const plan = await resolve(m, ROUTE);
  assert.equal(await loadV2(m, ROUTE, plan), true);
  // Facilities only, also for the user waypoints, in the G1000's scope.
  assert.deepEqual(
    plain(loaded),
    NAMES.slice(1, -1).map((name) => [name, false, true]),
  );
  const users = usersOf("NXI");
  assert.deepEqual(
    log,
    users.map((icao) => ["add", icao]),
  );
  const route = users.map((icao) => m.repo.get(icao));

  // Refused: the user waypoints are ROUTE's again.
  log.length = 0;
  ok = false;
  assert.equal(await loadV2(m, SHORT, await resolve(m, SHORT)), false);
  assert.deepEqual(logged(log, "remove"), []);
  assert.deepEqual(
    users.map((icao) => m.repo.get(icao)),
    route,
  );

  // Loaded: the next route's replaces VRP01, the others are removed.
  log.length = 0;
  ok = true;
  assert.equal(await loadV2(m, SHORT, await resolve(m, SHORT)), true);
  assert.deepEqual(logged(log, "add"), [users[0]]);
  assert.deepEqual(logged(log, "remove"), users.slice(1));
  assert.equal(m.repo.get(users[0]).lon, at(3).lon);

  // The pilot's own VRP01 is never touched.
  assert.equal(m.repo.get(PILOT.icao), PILOT);
  assert.ok(log.every(([, icao]) => icao !== PILOT.icao));
});

/** Lets the promises waiting run. */
async function flush() {
  for (let i = 0; i < 10; i++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

/**
 * A load's state as the G1000 plugin keeps it, and its predicates for
 * loadV2: late once it took too long, taken once another took over.
 */
function loadRun() {
  const run = { late: false, taken: false };
  run.current = () => !run.late && !run.taken;
  run.isTaken = () => run.taken;
  return run;
}

test("loadV2: one taking too long starts nothing more, its user waypoints left only to one taking over", async () => {
  // Each load answers once the test says.
  const answers = [];
  const garminsdk = {
    GarminPrimaryFlightPlanRouteLoader: class {
      loadRoute() {
        return new Promise((resolve) => answers.push(resolve));
      }
    },
  };
  const { resolve, loadV2 } = g1000(garminsdk);
  const log = [];
  const m = fms(log);
  m.bus.facilities = {};
  // The load of route, handed to the loader: { loading }.
  const load = async (route, run) => {
    const loading = loadV2(
      m,
      route,
      await resolve(m, route),
      run.current,
      run.isTaken,
    );
    await flush();
    return { loading };
  };
  const first = await load(ROUTE, loadRun());
  answers[0](true);
  assert.equal(await first.loading, true);
  const users = usersOf("NXI");
  const routeUsers = users.map((icao) => m.repo.get(icao));

  // Too long while the old user waypoints are looked up: nothing added,
  // nothing handed to the loader.
  const plan = await resolve(m, SHORT);
  const get = m.facLoader.getFacility;
  let release = null;
  m.facLoader.getFacility = (type, icao) =>
    release
      ? get(type, icao)
      : new Promise((done) => (release = () => done(get(type, icao))));
  const slowRun = loadRun();
  log.length = 0;
  const slow = loadV2(m, SHORT, plan, slowRun.current, slowRun.isTaken);
  await flush();
  slowRun.late = true;
  release();
  assert.equal(await slow, false);
  assert.deepEqual(log, []);
  assert.equal(answers.length, 1);
  m.facLoader.getFacility = get;

  // Refused after its time, nothing having taken over: put back.
  const lateRun = loadRun();
  const refused = await load(SHORT, lateRun);
  lateRun.late = true;
  answers[1](false);
  assert.equal(await refused.loading, false);
  assert.deepEqual(
    users.map((icao) => m.repo.get(icao)),
    routeUsers,
  );

  // Loaded after its time: the old ones removed as for any load.
  const loadedRun = loadRun();
  log.length = 0;
  const loaded = await load(SHORT, loadedRun);
  loadedRun.late = true;
  answers[2](true);
  assert.equal(await loaded.loading, true);
  assert.deepEqual(logged(log, "remove"), users.slice(1));

  // Refused once another took over: neither put back nor removed, but
  // noted, so that the next load removes them.
  const takenRun = loadRun();
  log.length = 0;
  const taken = await load(ROUTE, takenRun);
  takenRun.taken = true;
  answers[3](false);
  assert.equal(await taken.loading, false);
  assert.deepEqual(logged(log, "add"), users);
  assert.deepEqual(logged(log, "remove"), []);
  log.length = 0;
  const direct = await load(DIRECT, loadRun());
  answers[4](true);
  assert.equal(await direct.loading, true);
  assert.deepEqual(logged(log, "remove").sort(), [...users].sort());
});

test("loadV2: ours another instrument has are removed, the Direct-To's kept", async () => {
  const garminsdk = {
    GarminPrimaryFlightPlanRouteLoader: class {
      loadRoute() {
        return Promise.resolve(true);
      }
    },
  };
  const { resolve, loadV2 } = g1000(garminsdk);
  // Of an earlier route, not of this instrument's loads: ours in NXI,
  // ours in another scope, and the pilot's.
  const handed = fac("U", "WPT09", 52, 9);
  handed.icao = "USDNXI WPT09";
  const other = fac("U", "WPT09", 52, 9);
  other.icao = "USD    WPT09";
  const log = [];
  const m = fms(log, [handed, other, PILOT]);
  assert.equal(await loadV2(m, SHORT, await resolve(m, SHORT)), true);
  assert.deepEqual(logged(log, "remove"), [handed.icao]);

  // SHORT's VRP01 has the Direct-To to it: ROUTE leaves it alone, its
  // VRP01 becomes VRP03.
  const dto = m.repo.get("USDNXI VRP01");
  m.dto = [dto.icao];
  log.length = 0;
  const plan = await resolve(m, ROUTE);
  assert.equal(await loadV2(m, ROUTE, plan), true);
  assert.equal(m.repo.get(dto.icao), dto);
  assert.deepEqual(
    plan.legs.filter((p) => p.user).map((p) => p.user),
    ["VRP03"].concat(IDENTS.filter(Boolean).slice(1)),
  );
  assert.ok(log.every(([, icao]) => icao !== dto.icao));
  assert.deepEqual(
    [...m.repo.keys()].sort(),
    [dto.icao, other.icao, PILOT.icao]
      .concat(usersOf("NXI").slice(1), ["USDNXI VRP03"])
      .sort(),
  );
});

test("loadV2: a Direct-To to USR01 is kept, the pilot's own USR01 never removed", async () => {
  const garminsdk = {
    GarminPrimaryFlightPlanRouteLoader: class {
      loadRoute() {
        return Promise.resolve(true);
      }
    },
  };
  const { resolve, loadV2 } = g1000(garminsdk);
  // One the pilot made in the G1000, of the name of one of ours.
  const pilot = fac("U", "USR01", 51, 8);
  pilot.icao = "U  NXI USR01";
  const log = [];
  const m = fms(log, [pilot]);
  assert.equal(await loadV2(m, ROUTE, await resolve(m, ROUTE)), true);

  // ROUTE's USR01 has the Direct-To to it: ROUTE loaded again leaves it
  // alone, its USR01 becomes USR03, numbered anew around it.
  const dto = m.repo.get("USDNXI USR01");
  m.dto = [dto.icao];
  log.length = 0;
  const plan = await resolve(m, ROUTE);
  assert.equal(await loadV2(m, ROUTE, plan), true);
  assert.equal(m.repo.get(dto.icao), dto);
  assert.deepEqual(
    plan.legs.filter((p) => p.user).map((p) => p.user),
    IDENTS.filter(Boolean).map((id) => (id === "USR01" ? "USR03" : id)),
  );
  assert.ok(log.every(([, icao]) => icao !== dto.icao));

  // The pilot's own USR01 is never touched.
  assert.equal(m.repo.get(pilot.icao), pilot);
  assert.ok(log.every(([, icao]) => icao !== pilot.icao));
  assert.deepEqual(
    [...m.repo.keys()].sort(),
    [dto.icao, pilot.icao]
      .concat(
        usersOf("NXI").filter((icao) => !icao.endsWith("USR01")),
        ["USDNXI USR03"],
      )
      .sort(),
  );
});

test("the EFB names the points as the G1000, in the log and to the avionics", async () => {
  const { resolve } = g1000();
  const g1000Plan = await resolve(fms([]), ROUTE);
  const app = efb();
  const { facs, idents } = await app.facilitiesOf(facLoader(SIM), ROUTE);
  const legs = app.legsOf(ROUTE, facs, idents);
  const names = [legs.from].concat(legs.legs.map((l) => l.to));
  assert.deepEqual(names, NAMES);
  for (const p of g1000Plan.legs) {
    assert.equal(names[p.index], p.user || p.fix.icao.substring(7).trim());
  }
  // A user waypoint keeps its position below its name, a facility none.
  assert.equal(legs.legs[0].toPos, "N5000.0 E00706.0");
  assert.equal(legs.legs[1].toPos, "");
  const html = app.routeHtml({ route: ROUTE, legs }, null);
  assert.ok(
    html.includes(
      'VRP01<div class="sdc-pos">' +
        sdcList('<span class="sdc-nowrap">N5000.0 E00706.0</span>') +
        "</div>",
    ),
    html,
  );
  assert.ok(
    html.includes(
      'TWN01<div class="sdc-pos">' +
        sdcList('<span class="sdc-nowrap">N5006.0 E00754.0</span>') +
        "</div>",
    ),
    html,
  );
  assert.ok(
    html.includes(
      'USR01<div class="sdc-pos">' +
        sdcList('<span class="sdc-nowrap">N5018.0 E00754.0</span>') +
        "</div>",
    ),
    html,
  );

  // The avionics get positions named so, and a cruise at a flight level
  // as the level, as the framework's JS_FlightAltitude has it.
  const r = app.avionicsRoute(
    Object.assign({}, ROUTE, { levelFt: 5500, flightLevel: true }),
    facs,
    idents,
  );
  assert.deepEqual(plain(r.cruiseAltitude), {
    __Type: "JS_FlightAltitude",
    altitude: 55,
    isFlightLevel: true,
  });
  assert.deepEqual(
    r.enroute.map((leg) => (leg.hasLatLon ? leg.name : leg.fixIcao.ident)),
    names.slice(1, -1),
  );

  // Without a name, e.g. after 1295 of a kind, a point is its position.
  const none = app.legsOf(
    ROUTE,
    facs,
    idents.map(() => null),
  );
  assert.equal(none.legs[0].to, "N5000.0 E00706.0");
  assert.equal(none.legs[0].toPos, "");
});
