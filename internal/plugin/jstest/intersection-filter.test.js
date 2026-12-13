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

// The SDK's VorClass and VorType, as msfs-sdk 2.3 has them.
const VOR_CLASS = {
  Unknown: 0,
  Terminal: 1,
  LowAlt: 2,
  HighAlt: 3,
  ILS: 4,
  VOT: 5,
};
const VOR_TYPE = {
  Unknown: 0,
  VOR: 1,
  VORDME: 2,
  DME: 3,
  TACAN: 4,
  VORTAC: 5,
  ILS: 6,
  VOT: 7,
};

/**
 * The framework's parts the lookups use, with types as IntersectionType,
 * and vors as VorClass and VorType, [VOR_CLASS, VOR_TYPE] unless given.
 */
function frameworkParts(types, vors = [VOR_CLASS, VOR_TYPE]) {
  const parts = {
    FacilitySearchType: { Airport: "A", Intersection: "W", Vor: "V", Ndb: "N" },
    FacilityType: { Airport: "A", Intersection: "W", VOR: "V", NDB: "N" },
  };
  if (types) {
    parts.IntersectionType = types;
  }
  if (vors) {
    [parts.VorClass, parts.VorType] = vors;
  }
  return parts;
}

/**
 * The G1000 plugin's scope, with types as the SDK's IntersectionType,
 * logging to con.
 */
function g1000(types, con, vors) {
  return load(
    "SkyDemonConnect/route-plugin.js",
    {
      console: con || quietConsole().console,
      SimVar: simVar({}),
      msfssdk: Object.assign(
        { registerPlugin: () => {}, AvionicsPlugin: class {} },
        frameworkParts(types, vors),
      ),
      garminsdk: {},
    },
    ["facilitiesOf"],
  );
}

/** The EFB app's scope, with types as the SDK's IntersectionType. */
function efb(types, con, vors) {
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
        frameworkParts(types, vors),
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

  test(
    name +
      ": the VOR search finds those of an unknown class or type too, not ILSs or VOTs",
    async () => {
      // RDG of class and type Unknown, which the fake sim's search leaves
      // out without a filter, as the SDK's default filter would.
      const rdg = { icao: "VED    RDG  ", lat: 49.2, lon: 12.5 };
      const route = {
        points: [{ lat: rdg.lat, lon: rdg.lon, type: "RadioAid" }],
      };
      const vorLoader = (withFilter, throwFilter) => {
        const filters = [];
        return {
          filters,
          startNearestSearchSession: (search) => {
            let found = false;
            const session = {
              searchNearest: () =>
                Promise.resolve({
                  added: search === "V" && found ? [rdg.icao] : [],
                  removed: [],
                }),
            };
            if (withFilter && search === "V") {
              session.setVorFilter = (classMask, typeMask) => {
                filters.push([classMask, typeMask]);
                if (throwFilter) {
                  throw new Error("no filter here");
                }
                found = !!(classMask & 1 && typeMask & 1);
              };
            }
            return Promise.resolve(session);
          },
          getFacility: (type, icao) =>
            icao === rdg.icao
              ? Promise.resolve(rdg)
              : Promise.reject(new Error("none")),
        };
      };

      const l = vorLoader(true);
      const { facs } = await scope(TYPES).facilitiesOf(l, route);
      assert.equal(facs[0] && facs[0].icao, rdg.icao);
      // Set once, for the one VOR session.
      assert.equal(l.filters.length, 1);
      const [classes, types] = l.filters[0];
      for (const c of Object.keys(VOR_CLASS)) {
        assert.equal(
          !!(classes & (1 << VOR_CLASS[c])),
          c !== "ILS" && c !== "VOT",
          c,
        );
      }
      for (const t of Object.keys(VOR_TYPE)) {
        assert.equal(
          !!(types & (1 << VOR_TYPE[t])),
          t !== "ILS" && t !== "VOT",
          t,
        );
      }

      // Without the filter, of an older SDK, or one that throws, logged
      // once, the search goes on without it: a user waypoint here.
      const old = quietConsole();
      for (const [lu, s] of [
        [vorLoader(false), scope(TYPES, old.console)],
        [vorLoader(true), scope(TYPES, old.console, null)],
      ]) {
        const { facs: none } = await s.facilitiesOf(lu, route);
        assert.equal(none[0], null);
        assert.equal(lu.filters.length, 0);
      }
      // Quietly, as no filter was tried.
      assert.deepEqual(old.logged.error, []);
      const { logged, console: con } = quietConsole();
      const lookup = scope(TYPES, con);
      for (const [lu, s] of [
        [vorLoader(true, true), lookup],
        [vorLoader(true, true), lookup],
      ]) {
        const { facs: none, idents } = await s.facilitiesOf(lu, route);
        assert.equal(none[0], null);
        assert.deepEqual(plain(idents), ["NAV01"]);
      }
      const errors = logged.error.filter((e) => e.includes("no VOR filter"));
      assert.equal(errors.length, 1, logged.error.join("\n"));
      assert.ok(errors[0].includes("no filter here"));
    },
  );
}
