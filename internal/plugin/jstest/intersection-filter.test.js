// Unit tests of the sim's intersection search, which the G1000 plugin and
// the EFB app share: it finds RNAV and VFR waypoints too. See load.js.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { load, simVar, plain, quietConsole } = require("./load.js");

// The SDK's IntersectionType, as msfs-sdk 2.3 has it.
const TYPES = {
  None: 0,
  Named: 1,
  Unnamed: 2,
  Vor: 3,
  NDB: 4,
  Offroute: 5,
  IAF: 6,
  FAF: 7,
  RNAV: 8,
  VFR: 9,
};

// The fake sim's filter without one set: no RNAV and no VFR waypoints,
// as the search without a filter left ADMUM out. The SDK's default is so.
const DEFAULT_MASK =
  (1 << TYPES.Named) |
  (1 << TYPES.Unnamed) |
  (1 << TYPES.Offroute) |
  (1 << TYPES.IAF) |
  (1 << TYPES.FAF);

/** The framework's parts the lookups use, with types as IntersectionType. */
function frameworkParts(types) {
  const parts = {
    FacilitySearchType: { Airport: "A", Intersection: "W", Vor: "V", Ndb: "N" },
    FacilityType: { Airport: "A", Intersection: "W", VOR: "V", NDB: "N" },
  };
  if (types) {
    parts.IntersectionType = types;
  }
  return parts;
}

/**
 * The G1000 plugin's scope, with types as the SDK's IntersectionType,
 * logging to con.
 */
function g1000(types, con) {
  return load(
    "SkyDemonConnect/G1000/route-plugin.js",
    {
      console: con || quietConsole().console,
      SimVar: simVar({}),
      msfssdk: Object.assign(
        { registerPlugin: () => {}, AvionicsPlugin: class {} },
        frameworkParts(types),
      ),
      garminsdk: {},
    },
    ["facilitiesOf"],
  );
}

/** The EFB app's scope, with types as the SDK's IntersectionType. */
function efb(types, con) {
  const Subject = {
    create: (v) => ({ get: () => v, set: () => {}, sub: () => ({}) }),
  };
  return load(
    "efb_ui/efb_apps/SkyDemonConnect/SkyDemonConnect.js",
    {
      console: con || quietConsole().console,
      SimVar: simVar({}),
      msfssdk: Object.assign(
        {
          DisplayComponent: class {},
          Subject,
          FacilityLoader: class {},
          FacilityRepository: { getRepository: () => ({}) },
        },
        frameworkParts(types),
      ),
      EFB_API: { use: () => {} },
    },
    ["facilitiesOf"],
  );
}

/** A made-up intersection (ADMUM aside) of a type at a position. */
function waypoint(id, type, lat, lon) {
  return { icao: "WED    " + id.padEnd(5), type, lat, lon };
}

// A VOR, made up, and its twin intersection of type Vor at the same spot,
// as the sim has them.
const VOR = { icao: "VED    ABC  ", lat: 50.3, lon: 7.0 };
const TWIN = waypoint("ABC", TYPES.Vor, VOR.lat, VOR.lon);

// ADMUM, an RNAV waypoint, at N50°33'38.0" E007°10'29.0", where SkyDemon
// has a reporting point; a VFR waypoint and a named one elsewhere.
const ADMUM = waypoint(
  "ADMUM",
  TYPES.RNAV,
  50 + 33 / 60 + 38 / 3600,
  7 + 10 / 60 + 29 / 3600,
);
const VFR = waypoint("VRPAA", TYPES.VFR, 50.7, 7.3);
const NAMED = waypoint("NAMED", TYPES.Named, 50.9, 7.5);
const ROUTE = {
  points: [ADMUM, VFR, NAMED].map((w) => ({
    lat: w.lat,
    lon: w.lon,
    type: "ReportingPoint",
  })),
};

/**
 * The sim's facility loader with ADMUM, VFR, NAMED and VOR's TWIN, whose
 * intersection search finds those its filter takes, the default one
 * without setIntersectionFilter; its VOR search finds VOR. filters lists
 * the filters set. With throwFilter, setting one throws; with failFirst,
 * the first intersection search fails.
 */
function loader(withFilter, { throwFilter = false, failFirst = false } = {}) {
  const filters = [];
  const all = [ADMUM, VFR, NAMED, TWIN];
  let fail = failFirst;
  return {
    filters,
    startNearestSearchSession: (search) => {
      let mask = DEFAULT_MASK;
      const session = {
        searchNearest: () => {
          if (search === "W" && fail) {
            fail = false;
            return Promise.reject(new Error("search failed"));
          }
          return Promise.resolve({
            added:
              {
                W: all.filter((w) => mask & (1 << w.type)).map((w) => w.icao),
                V: [VOR.icao],
              }[search] || [],
            removed: [],
          });
        },
      };
      if (withFilter) {
        session.setIntersectionFilter = (typeMask, terminal) => {
          filters.push([typeMask, terminal]);
          if (throwFilter) {
            throw new Error("no filter here");
          }
          mask = typeMask;
        };
      }
      return Promise.resolve(session);
    },
    getFacility: (type, icao) => {
      const f = all.concat([VOR]).find((w) => w.icao === icao);
      return f ? Promise.resolve(f) : Promise.reject(new Error("none"));
    },
  };
}

for (const [name, scope] of [
  ["G1000", g1000],
  ["EFB", efb],
]) {
  test(
    name + ": the intersection search finds RNAV and VFR waypoints too",
    async () => {
      const l = loader(true);
      const { facs, idents } = await scope(TYPES).facilitiesOf(l, ROUTE);

      // Set once, for the one intersection session: the Garmin SDK's map
      // waypoints and VFR ones, terminal waypoints too, not the twins of
      // each VOR and NDB.
      assert.equal(l.filters.length, 1);
      const [mask, terminal] = l.filters[0];
      assert.equal(terminal, true);
      for (const t of Object.keys(TYPES)) {
        assert.equal(!!(mask & (1 << TYPES[t])), t !== "Vor" && t !== "NDB", t);
      }

      assert.deepEqual(plain(facs.map((f) => f && f.icao)), [
        ADMUM.icao,
        VFR.icao,
        NAMED.icao,
      ]);
      assert.deepEqual(plain(idents), [null, null, null]);
    },
  );

  test(
    name + ": a session without a filter, of an older SDK, still works",
    async () => {
      for (const [l, types] of [
        [loader(false), TYPES],
        [loader(true), undefined],
      ]) {
        const { facs, idents } = await scope(types).facilitiesOf(l, ROUTE);
        // The sim's default finds the named one only.
        assert.deepEqual(plain(facs.map((f) => f && f.icao)), [
          null,
          null,
          NAMED.icao,
        ]);
        assert.deepEqual(plain(idents), ["VRP01", "VRP02", null]);
        assert.equal(l.filters.length, 0);
      }
    },
  );

  test(
    name + ": a reporting point on a VOR gets the VOR, not its twin",
    async () => {
      const route = {
        points: [{ lat: VOR.lat, lon: VOR.lon, type: "ReportingPoint" }],
      };
      const { facs } = await scope(TYPES).facilitiesOf(loader(true), route);
      assert.equal(facs[0].icao, VOR.icao);
    },
  );

  test(
    name + ": a filter that throws searches without one, logged once",
    async () => {
      const { logged, console: con } = quietConsole();
      const lookup = scope(TYPES, con);
      for (const l of [
        loader(true, { throwFilter: true }),
        loader(true, { throwFilter: true }),
      ]) {
        const { facs } = await lookup.facilitiesOf(l, ROUTE);
        assert.deepEqual(plain(facs.map((f) => f && f.icao)), [
          null,
          null,
          NAMED.icao,
        ]);
        assert.equal(l.filters.length, 1);
      }
      const filterErrors = logged.error.filter((e) =>
        e.includes("no waypoint filter"),
      );
      assert.equal(filterErrors.length, 1, logged.error.join("\n"));
      assert.ok(filterErrors[0].includes("no filter here"));
    },
  );

  test(
    name + ": a session that failed is dropped, the next one filtered too",
    async () => {
      const l = loader(true, { failFirst: true });
      const { facs } = await scope(TYPES).facilitiesOf(l, ROUTE);
      // The first point's search failed; the next session is set up anew.
      assert.equal(l.filters.length, 2);
      assert.deepEqual(plain(facs.map((f) => f && f.icao)), [
        null,
        VFR.icao,
        NAMED.icao,
      ]);
    },
  );

  test(name + ": an older SDK's types only", async () => {
    const l = loader(true);
    const old = { Named: 1, Unnamed: 2, Offroute: 5 };
    await scope(old).facilitiesOf(l, ROUTE);
    assert.deepEqual(l.filters, [[(1 << 1) | (1 << 2) | (1 << 5), true]]);
  });
}
