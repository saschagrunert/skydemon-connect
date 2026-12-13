// Unit tests of the user waypoints named by openAIP's names, which
// SkyDemonConnect hands out as each point's ident and name: see load.js.
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { load, simVar, plain, quietConsole, sdcList } = require("./load.js");

/** The framework's parts the lookups use. */
function frameworkParts() {
  return {
    FacilitySearchType: { Airport: "A", Intersection: "W", Vor: "V", Ndb: "N" },
    FacilityType: { Airport: "A", Intersection: "W", VOR: "V", NDB: "N" },
    FlightPlanRouteUtils: {
      emptyRoute: () => ({ enroute: [] }),
      emptyEnrouteLeg: () => ({ fixIcao: null, hasLatLon: false, name: "" }),
    },
    UserFacilityUtils: {
      createFromLatLon: (icao, lat, lon, temporary) => ({
        icao,
        lat,
        lon,
        temporary,
      }),
    },
  };
}

/** The G1000 plugin's scope. */
function g1000() {
  return load(
    "SkyDemonConnect/route-plugin.js",
    {
      console: quietConsole().console,
      SimVar: simVar({}),
      msfssdk: Object.assign(
        { registerPlugin: () => {}, AvionicsPlugin: class {} },
        frameworkParts(),
      ),
      garminsdk: {},
    },
    ["namedIdent", "userIdents", "facilitiesOf", "userFacilities"],
  );
}

/** The EFB app's scope, with globals besides, if given. */
function efb(globals) {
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
      ...globals,
    },
    [
      "userIdents",
      "facilitiesOf",
      "legsOf",
      "routeHtml",
      "avionicsRoute",
      "navaidName",
      "navaidFullName",
    ],
  );
}

/** A facility loader whose searches find nothing: all user waypoints. */
const NOTHING = {
  startNearestSearchSession: () =>
    Promise.resolve({
      searchNearest: () => Promise.resolve({ added: [], removed: [] }),
    }),
  getFacility: () => Promise.reject(new Error("none")),
};

// A route of made-up points, 0.1 degrees apart, as SkyDemonConnect hands
// it out with names: two reporting points openAIP names E, one it names
// nothing valid, one without a name.
const at = (i) => ({ lat: 50, lon: 7 + 0.1 * i });
const ROUTE = {
  id: "r",
  name: "Test",
  points: [
    { ...at(0), aerodrome: true, type: "Aerodrome", name: "TESTFELD" },
    { ...at(1), type: "ReportingPoint", name: "ECHO (QQTA)", ident: "E" },
    { ...at(2), type: "ReportingPoint", name: "ECHO", ident: "E" },
    { ...at(3), type: "ReportingPoint", ident: "e-1" },
    { ...at(4), type: "ReportingPoint" },
    { ...at(5), type: "Unknown", name: "NOVEMBER 1", ident: "N1" },
    { ...at(6), aerodrome: true, type: "Aerodrome", ident: "QQTB" },
  ],
};

test("namedIdent: a valid ident, else with a digit, cut to five", () => {
  const { namedIdent } = g1000();
  assert.equal(namedIdent("E", new Set()), "E");
  assert.equal(namedIdent("E", new Set(["E"])), "E2");
  assert.equal(namedIdent("E", new Set(["E", "E2"])), "E3");
  assert.equal(namedIdent("ABCDE", new Set(["ABCDE"])), "ABCD2");
  const all = new Set(["X", "X2", "X3", "X4", "X5", "X6", "X7", "X8", "X9"]);
  assert.equal(namedIdent("X", all), null);
  for (const bad of ["", "e", "ABCDEF", "A-1", " A", null, undefined, 5]) {
    assert.equal(namedIdent(bad, new Set()), null, String(bad));
  }
});

test("userIdents: openAIP's idents first, then numbered by kind past them", () => {
  for (const scope of [g1000(), efb()]) {
    const { idents, named } = plain(
      scope.userIdents(
        ["VRP", "VRP", "VRP", "VRP", "WPT", null, "VRP"],
        ["E", "E", "VRP01", "bad", undefined, "SKIP", undefined],
      ),
    );
    // VRP01 is openAIP's, so the first numbered one is VRP02. A point
    // with a facility gets none, whatever its name.
    assert.deepEqual(idents, [
      "E",
      "E2",
      "VRP01",
      "VRP02",
      "WPT01",
      null,
      "VRP03",
    ]);
    assert.deepEqual(named, [true, true, true, false, false, false, false]);
    // Without names, as before.
    assert.deepEqual(plain(scope.userIdents(["VRP", "AD"])), {
      idents: ["VRP01", "AD01"],
      named: [false, false],
    });
  }
});

// The cases that pln.go's userIdents is checked against too, so that the
// .pln names the user waypoints as the avionics do: with the plan's
// airports, its own rule, the .pln's idents are wantPln.
const USER_IDENTS = JSON.parse(
  fs.readFileSync(path.join(__dirname, "testdata", "user-idents.json"), "utf8"),
);

test("userIdents: as pln.go's, of user-idents.json", () => {
  assert.ok(USER_IDENTS.length > 0, "no cases");
  for (const scope of [g1000(), efb()]) {
    for (const c of USER_IDENTS) {
      const { idents } = plain(
        scope.userIdents(
          c.prefixes.map((p) => p || null),
          c.names,
        ),
      );
      assert.deepEqual(
        idents.map((id) => id || ""),
        c.want,
        c.name,
      );
    }
  }
});

test("facilitiesOf: user waypoints take the points' idents", async () => {
  const want = [null, "E", "E2", "VRP01", "VRP02", "N1", "QQTB"];
  const plugin = await g1000().facilitiesOf(NOTHING, ROUTE);
  const app = await efb().facilitiesOf(NOTHING, ROUTE);
  // The first point, an aerodrome without an ident, is AD01.
  assert.deepEqual(plain(plugin.idents), ["AD01"].concat(want.slice(1)));
  assert.deepEqual(plain(app.idents), plain(plugin.idents));
  // Which of them openAIP's names gave.
  assert.deepEqual(plain(plugin.named), [
    false,
    true,
    true,
    false,
    false,
    true,
    true,
  ]);
  assert.deepEqual(plain(app.named), plain(plugin.named));
});

test("the EFB's log shows openAIP's names in full, credited", async () => {
  const app = efb();
  const { facs, idents } = await app.facilitiesOf(NOTHING, ROUTE);
  const legs = app.legsOf(ROUTE, facs, idents);
  assert.equal(legs.fromName, "TESTFELD");
  assert.equal(legs.legs[0].to, "E");
  assert.equal(legs.legs[0].toName, "ECHO (QQTA)");
  assert.equal(legs.legs[3].toName, "");

  const html = app.routeHtml({ route: ROUTE, legs }, null);
  assert.ok(
    html.includes(
      'E<div class="sdc-pos">' +
        sdcList(
          "ECHO (QQTA)",
          '<span class="sdc-nowrap">N5000.0 E00706.0</span>',
        ) +
        "</div>",
    ),
    html,
  );
  assert.ok(
    html.includes(
      'VRP02<div class="sdc-pos">' +
        sdcList('<span class="sdc-nowrap">N5000.0 E00724.0</span>') +
        "</div>",
    ),
  );
  assert.ok(
    html.includes("Names: &copy; openAIP (www.openaip.net), CC BY-NC 4.0"),
  );

  // Names are escaped, as all of the route's text.
  const odd = {
    ...ROUTE,
    points: ROUTE.points.map((p, i) => (i === 1 ? { ...p, name: "<b>" } : p)),
  };
  const oddHtml = app.routeHtml(
    { route: odd, legs: app.legsOf(odd, facs, idents) },
    null,
  );
  assert.ok(oddHtml.includes("&lt;b&gt;") && !oddHtml.includes("<b>"));

  // The avionics get the idents as the positions' names, also the
  // aerodromes' the sim has no airport for.
  const r = app.avionicsRoute(ROUTE, facs, idents);
  assert.deepEqual(
    r.enroute.map((leg) => leg.name),
    ["AD01", "E", "E2", "VRP01", "VRP02", "N1", "QQTB"],
  );

  // Without names, no credit.
  const plainRoute = {
    ...ROUTE,
    points: ROUTE.points.map(({ lat, lon, type, aerodrome }) => ({
      lat,
      lon,
      type,
      aerodrome,
    })),
  };
  const none = app.routeHtml(
    { route: plainRoute, legs: app.legsOf(plainRoute, facs, idents) },
    null,
  );
  assert.ok(!none.includes("openAIP"));
});

test("the EFB's log credits GeoNames for a town's name from it", async () => {
  const app = efb();
  const OPENAIP = "Names: &copy; openAIP (www.openaip.net), CC BY-NC 4.0";
  const GEONAMES = "Town names: &copy; GeoNames (geonames.org), CC BY 4.0";
  const town = {
    ...at(7),
    type: "Town",
    name: "Testhausen",
    ident: "TESTH",
    nameFrom: "geonames",
  };
  const html = async (points) => {
    const route = { ...ROUTE, points };
    const { facs, idents } = await app.facilitiesOf(NOTHING, route);
    return app.routeHtml(
      { route, legs: app.legsOf(route, facs, idents) },
      null,
    );
  };

  // A town's name from GeoNames, with openAIP's: both, GeoNames' after.
  const both = await html(ROUTE.points.concat([town]));
  assert.ok(both.includes("TESTH"), both);
  assert.ok(both.indexOf(OPENAIP) >= 0, both);
  assert.ok(both.indexOf(GEONAMES) > both.indexOf(OPENAIP), both);

  // GeoNames' names alone: its credit only.
  const towns = await html([
    { ...at(0), aerodrome: true, type: "Aerodrome" },
    town,
    { ...at(8), aerodrome: true, type: "Aerodrome" },
  ]);
  assert.ok(towns.includes(GEONAMES) && !towns.includes("openAIP"), towns);

  // openAIP's names alone: its credit only, as before.
  assert.ok(!(await html(ROUTE.points)).includes("GeoNames"));
});

test("SkyDemon's names of the pilot's user waypoints: their idents, no credit", async () => {
  const app = efb();
  const route = {
    ...ROUTE,
    points: [
      { ...at(0), aerodrome: true, type: "Aerodrome" },
      {
        ...at(1),
        type: "UserWaypoint",
        name: "Test 1",
        ident: "TEST1",
        nameFrom: "skydemon",
      },
      { ...at(2), type: "UserWaypoint" },
      {
        ...at(3),
        type: "UserWaypoint",
        name: "Teich",
        ident: "TCH",
        nameFrom: "skydemon",
      },
      { ...at(4), aerodrome: true, type: "Aerodrome" },
    ],
  };

  // Named ones take their idents in both, in place of USR01 and the like;
  // the one without stays USR01.
  const plugin = await g1000().facilitiesOf(NOTHING, route);
  const { facs, idents, named } = await app.facilitiesOf(NOTHING, route);
  assert.deepEqual(plain(plugin.idents), [
    "AD01",
    "TEST1",
    "USR01",
    "TCH",
    "AD02",
  ]);
  assert.deepEqual(plain(idents), plain(plugin.idents));
  assert.deepEqual(plain(named), [false, true, false, true, false]);

  // The EFB's log shows the name below, and credits no one.
  const html = app.routeHtml(
    { route, legs: app.legsOf(route, facs, idents) },
    null,
  );
  assert.ok(
    html.includes(
      'TEST1<div class="sdc-pos">' +
        sdcList("Test 1", '<span class="sdc-nowrap">N5000.0 E00706.0</span>') +
        "</div>",
    ),
    html,
  );
  assert.ok(!html.includes("openAIP") && !html.includes("GeoNames"), html);

  // With openAIP's names too, openAIP's credit only.
  const both = {
    ...route,
    points: route.points.concat([
      { ...at(5), type: "ReportingPoint", name: "ECHO", ident: "E" },
    ]),
  };
  const found = await app.facilitiesOf(NOTHING, both);
  const bothHtml = app.routeHtml(
    { route: both, legs: app.legsOf(both, found.facs, found.idents) },
    null,
  );
  assert.ok(bothHtml.includes("Names: &copy; openAIP"), bothHtml);
  assert.ok(!bothHtml.includes("GeoNames"), bothHtml);
});

test("the sim's waypoint names a point by its ident, without a credit", async () => {
  const app = efb();
  const route = {
    ...ROUTE,
    points: [
      { ...at(0), aerodrome: true, type: "Aerodrome" },
      {
        ...at(1),
        type: "ReportingPoint",
        name: "UMVEG",
        ident: "UMVEG",
        nameFrom: "sim",
      },
      { ...at(2), aerodrome: true, type: "Aerodrome" },
    ],
  };
  // Where the sim's search finds nothing, e.g. one that failed, its user
  // waypoint has the ident, as the G1000's.
  const plugin = await g1000().facilitiesOf(NOTHING, route);
  const { facs, idents } = await app.facilitiesOf(NOTHING, route);
  assert.deepEqual(plain(idents), ["AD01", "UMVEG", "AD02"]);
  assert.deepEqual(plain(idents), plain(plugin.idents));

  const html = app.routeHtml(
    { route, legs: app.legsOf(route, facs, idents) },
    null,
  );
  assert.ok(html.includes("UMVEG"), html);
  assert.ok(!html.includes("openAIP") && !html.includes("GeoNames"), html);
});

test("userFacilities: an ident the Direct-To still goes to gets a digit", () => {
  const { userFacilities } = g1000();
  const user = (id) => "USD    " + id.padEnd(5);
  const dto = (icaos) => ({
    hasDirectToFlightPlan: () => true,
    getDirectToFlightPlan: () => ({
      legs: () => icaos.map((icao) => ({ leg: { fixIcao: icao } })),
    }),
  });
  // Each id openAIP's name unless named by kind, in byKind.
  const legs = (ids, byKind) =>
    ids.map((id) => ({
      ...at(1),
      fix: null,
      user: id,
      name: (byKind || []).includes(id) ? null : id,
    }));

  const ids = ["E", "E2", "N1", "VRP01", "ABCDE", "ADAM", "AD01", "NAVIS"];
  const plan = { legs: legs(ids, ["VRP01", "AD01"]) };
  const facs = userFacilities(
    dto(ids.filter((id) => id !== "E2").map(user)),
    plan,
    "",
  );
  // Not 01: openAIP's idents keep their name, with a digit added past
  // those taken and the Direct-To's, also one that looks like a name by
  // kind, but not one with a digit, N1, which gets a WPT; by kind, the
  // next number.
  assert.deepEqual(
    plan.legs.map((p) => p.user),
    ["E3", "E2", "WPT01", "VRP02", "ABCD2", "ADAM2", "AD02", "NAVI2"],
  );
  assert.deepEqual(
    facs.map((f) => f.icao),
    plan.legs.map((p) => user(p.user)),
  );

  // With every digit taken, a WPT.
  const full = {
    legs: legs(["X", "X2", "X3", "X4", "X5", "X6", "X7", "X8", "X9"]),
  };
  userFacilities(dto([user("X")]), full, "");
  assert.equal(full.legs[0].user, "WPT01");
});

const FIX_MATCHES = JSON.parse(
  fs.readFileSync(path.join(__dirname, "testdata", "fix-matches.json"), "utf8"),
);

/**
 * A facility loader of fixes { kind, ident, lat, lon }, as the sim's, each
 * with the fields of its fac besides, if any, e.g. a VOR's name.
 */
function fixLoader(fixes) {
  const facs = fixes.map((f) =>
    Object.assign({}, f.fac, {
      icao: f.kind + "ED    " + f.ident.padEnd(5),
      lat: f.lat,
      lon: f.lon,
    }),
  );
  return {
    startNearestSearchSession: (search) =>
      Promise.resolve({
        searchNearest: () =>
          Promise.resolve({
            added: facs.filter((f) => f.icao[0] === search).map((f) => f.icao),
            removed: [],
          }),
      }),
    getFacility: (type, icao) => {
      const f = facs.find((x) => x.icao === icao);
      return f ? Promise.resolve(f) : Promise.reject(new Error("none"));
    },
  };
}

for (const [name, scope] of [
  ["G1000", g1000],
  ["EFB", efb],
]) {
  test(
    name + ": facilitiesOf matches as simfixes, of fix-matches.json",
    async () => {
      const app = scope();
      for (const tc of FIX_MATCHES) {
        const route = { id: tc.name, points: tc.points };
        const { facs } = await app.facilitiesOf(fixLoader(tc.fixes), route);
        const got = facs.map((f) => (f ? f.icao.substring(7).trim() : ""));
        assert.deepEqual(plain(got), tc.want, tc.name);
      }
    },
  );
}

// A route by the sim's VOR RDG, NDB DR and VOR TVR, as MSFS has them:
// RDG named by its ident, as SkyDemonConnect names it by MSFS's list, DR
// not named, TVR named by its ident, which is its name too.
const NAVAID_FIXES = [
  {
    kind: "V",
    ident: "RDG",
    ...at(1),
    fac: { name: "RODING", freqMHz: 114.7 },
  },
  { kind: "N", ident: "DR", ...at(2), fac: { name: "DREIEICH", freqMHz: 340 } },
  { kind: "V", ident: "TVR", ...at(3), fac: { name: "TVR", freqMHz: 113.1 } },
];
const NAVAID_ROUTE = {
  id: "n",
  name: "Navaids",
  points: [
    { ...at(0), aerodrome: true, type: "Aerodrome" },
    { ...at(1), type: "RadioAid", name: "RDG", ident: "RDG", nameFrom: "sim" },
    { ...at(2), type: "RadioAid" },
    { ...at(3), type: "RadioAid", name: "TVR", ident: "TVR", nameFrom: "sim" },
    { ...at(4), aerodrome: true, type: "Aerodrome" },
  ],
};
const OPENAIP_CREDIT = "Names: &copy; openAIP (www.openaip.net), CC BY-NC 4.0";

test("the EFB's log names the sim's VORs and NDBs in full, without a credit", async () => {
  const app = efb();
  const route = NAVAID_ROUTE;
  const { facs, idents } = await app.facilitiesOf(
    fixLoader(NAVAID_FIXES),
    route,
  );
  const legs = app.legsOf(route, facs, idents);
  assert.deepEqual(plain(legs.legs.map((l) => [l.to, l.toName])), [
    ["RDG", "RODING"],
    ["DR", "DREIEICH"],
    ["TVR", "TVR"],
    ["AD02", ""],
  ]);
  const html = app.routeHtml({ route, legs }, null);
  assert.ok(
    html.includes('RDG<div class="sdc-pos">' + sdcList("RODING", "114.70")),
    html,
  );
  assert.ok(
    html.includes('DR<div class="sdc-pos">' + sdcList("DREIEICH", "340 kHz")),
    html,
  );
  // Not the ident again.
  assert.ok(html.includes('TVR<div class="sdc-pos">' + sdcList("113.10")));
  // MSFS's names are no openAIP's: no credit.
  assert.ok(!html.includes("openAIP") && !html.includes("GeoNames"), html);
  // The avionics load the sim's facilities, as before, not the names.
  assert.deepEqual(
    plain(
      app
        .avionicsRoute(route, facs, idents)
        .enroute.map((l) => [l.hasLatLon, l.name]),
    ),
    [
      [true, "AD01"],
      [false, ""],
      [false, ""],
      [false, ""],
      [true, "AD02"],
    ],
  );
});

test("the EFB's log names a VOR by openAIP's name where it has one, credited", async () => {
  const app = efb();
  const route = {
    ...NAVAID_ROUTE,
    points: NAVAID_ROUTE.points.map((p, i) => {
      switch (i) {
        case 1:
          return {
            ...p,
            name: "RODING VOR",
            ident: "rdg",
            nameFrom: "openaip",
          };
        case 2:
          // openAIP's of another station there.
          return { ...p, name: "OTHERS", ident: "OTH", nameFrom: "openaip" };
        default:
          return p;
      }
    }),
  };
  const { facs, idents } = await app.facilitiesOf(
    fixLoader(NAVAID_FIXES),
    route,
  );
  const legs = app.legsOf(route, facs, idents);
  assert.equal(legs.legs[0].toName, "RODING VOR");
  // MSFS's of DR, not openAIP's of another station.
  assert.equal(legs.legs[1].toName, "DREIEICH");
  const html = app.routeHtml({ route, legs }, null);
  assert.ok(html.includes(OPENAIP_CREDIT), html);
  assert.ok(!html.includes(">RODING<"), html);
});

test("the EFB's log names another point at the sim's VOR by MSFS's name, but where openAIP names it", async () => {
  const app = efb();
  // Reporting points on RDG and DR, named by the sim's idents, and by
  // openAIP's name of another ident, which goes first.
  const route = {
    ...NAVAID_ROUTE,
    points: NAVAID_ROUTE.points.map((p, i) => {
      switch (i) {
        case 1:
          return { ...p, type: "ReportingPoint" };
        case 2:
          return {
            ...p,
            type: "ReportingPoint",
            name: "MIKE 3",
            ident: "M3",
            nameFrom: "openaip",
          };
        default:
          return p;
      }
    }),
  };
  const { facs, idents } = await app.facilitiesOf(
    fixLoader(NAVAID_FIXES),
    route,
  );
  const legs = app.legsOf(route, facs, idents);
  assert.deepEqual(plain(legs.legs.slice(0, 2).map((l) => [l.to, l.toName])), [
    ["RDG", "RODING"],
    ["DR", "MIKE 3"],
  ]);
});

test("navaidName: a VOR's or an NDB's name, translated, never its ident", () => {
  const texts = { "TT:NAV.RDG": "  Roding\n Ost " };
  const app = efb({
    Utils: { Translate: (k) => (k in texts ? texts[k] : k) },
  });
  const vor = (name, id) => ({
    icao: "VED    " + (id || "RDG").padEnd(5),
    name,
  });
  assert.equal(app.navaidName(vor("RODING")), "RODING");
  // The sim's case, on one line.
  assert.equal(app.navaidName(vor("TT:NAV.RDG")), "Roding Ost");
  // A key without a text, the ident again, none: no name.
  assert.equal(app.navaidName(vor("TT:NAV.XYZ")), "");
  assert.equal(app.navaidName(vor("rdg")), "");
  assert.equal(app.navaidName(vor("")), "");
  assert.equal(app.navaidName(vor(undefined)), "");
  assert.equal(
    app.navaidName({ icao: "NED    DR   ", name: "DREIEICH" }),
    "DREIEICH",
  );
  // A waypoint's or an airport's name is none, nor of no facility.
  assert.equal(app.navaidName({ icao: "WED    ERUKI", name: "ERUKI X" }), "");
  assert.equal(app.navaidName({ icao: "A      EDDF ", name: "FRANKFURT" }), "");
  assert.equal(app.navaidName(null), "");
  // Without the sim's Utils, a key is none.
  assert.equal(efb().navaidName(vor("TT:NAV.RDG")), "");
});

test("navaidFullName: the point's name by the station's ident, or without one", () => {
  const app = efb();
  const sgb = { icao: "VED    SGB  ", name: "SIEGBURG VOR" };
  // A route of SkyDemon's own names its point without an ident.
  assert.equal(
    app.navaidFullName({ type: "RadioAid", name: "SIEGBURG" }, sgb),
    "SIEGBURG",
  );
  // openAIP's by the station's ident, also in another case.
  assert.equal(
    app.navaidFullName({ name: "SIEGBURG", ident: "sgb" }, sgb),
    "SIEGBURG",
  );
  // Another station's ident: MSFS's name instead.
  assert.equal(
    app.navaidFullName({ name: "BONN", ident: "BOT" }, sgb),
    "SIEGBURG VOR",
  );
  // The sim's name, its ident: MSFS's name instead.
  assert.equal(
    app.navaidFullName({ name: "SGB", ident: "SGB", nameFrom: "sim" }, sgb),
    "SIEGBURG VOR",
  );
});
