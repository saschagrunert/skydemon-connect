// Unit tests of the EFB app's hand-over of the sim's METARs, for GDL90:
// see load.js.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { URL } = require("node:url");
const { load, simVar, plain, quietConsole, TOKEN } = require("./load.js");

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

// The sim's METARs, by the code asked for: an airport without its own
// gets its neighbour's, and some aren't to be sent.
const METARS = {
  EDDP: "EDDP 121850Z 24010KT 9999 FEW040 08/02 Q1018",
  EDAQ: "METAR EDAQ 121850Z 24008KT\nCAVOK 07/01 Q1019=",
  EDCS: "EDDP 121850Z 24010KT 9999 FEW040 08/02 Q1018",
  EDCK: "EDCK 121850Z 24010KT CAVOK 08/02 Q1018 RMK ÜBER",
  EDAB: "",
  1234: "1234 121850Z 24010KT CAVOK 08/02 Q1018",
};

// The sim's runway surfaces, as the SDK numbers them, those it counts
// as hard and a soft one.
const SURFACES = {
  Concrete: 0,
  Grass: 1,
  Asphalt: 4,
  Ice: 9,
  Urban: 10,
  SteelMats: 16,
  Bituminous: 17,
  Brick: 18,
  Macadam: 19,
  Planks: 20,
  Tarmac: 23,
  Paint: 32,
};

/**
 * The app's scope, of the names given, with the aircraft at 51.4° N
 * 12.2° E, the sim in a flight, and fetch net's, with the globals of
 * more, if given, e.g. a console, and the SDK's of sdk, if given, as
 * installed with token, if given.
 */
function app(net, names, more, sdk, token) {
  return load(
    "efb_ui/efb_apps/SkyDemonConnect/SkyDemonConnect.js",
    Object.assign(
      {
        console: quietConsole().console,
        SimVar: simVar({ "PLANE LATITUDE": 51.4, "PLANE LONGITUDE": 12.2 }),
        GameState: { mainmenu: 0, loading: 1, briefing: 2, ingame: 3 },
        fetch: (...a) => net.fetch(...a),
        msfssdk: {
          DisplayComponent: class {},
          Subject,
          FacilityLoader: class {},
          FacilityRepository: { getRepository: () => ({}) },
          GameStateProvider: { get: () => ({ get: () => 3 }) },
          FacilitySearchType: { Airport: 1 },
          FacilityType: { Airport: "LOAD_AIRPORT" },
          AirportClass: { HardSurface: 1, SoftSurface: 2, Private: 5 },
          AirportFacilityDataFlags: { Minimal: 0, All: 127 },
          RunwaySurfaceType: SURFACES,
          ...sdk,
        },
        EFB_API: { use: () => {} },
      },
      more,
    ),
    names,
    token,
  );
}

/**
 * A facility loader of METARS, whose nearest-airport search finds near,
 * V1 ICAO strings, and no longer removed, each once, noting what it was
 * asked in asked.
 */
function loader(near, asked, removed) {
  return {
    getMetar: (code) => {
      asked.push(code);
      if (code === "EDFAIL") {
        return Promise.reject(new Error("no weather"));
      }
      return Promise.resolve(
        code in METARS ? { icao: code, metarString: METARS[code] } : undefined,
      );
    },
    startNearestSearchSession: (type) => {
      asked.push("search " + type);
      return Promise.resolve({
        searchNearest: (lat, lon, m, max) => {
          asked.push([lat, lon, m, max].join(" "));
          return Promise.resolve({
            added: near.splice(0),
            removed: (removed || []).splice(0),
          });
        },
      });
    },
  };
}

/** The airport of code as a V1 ICAO string of the search's. */
function icao(code) {
  return "A      " + code.padEnd(5);
}

// A route of two aerodromes and a reporting point, the second's code as
// the route server found it.
const ROUTE = {
  id: "r1",
  points: [
    { aerodrome: true, ident: "EDDP" },
    { aerodrome: false, ident: "VRP1" },
    { aerodrome: true, ident: "XX" },
    { aerodrome: true, ident: "EDDP" },
  ],
  airports: ["EDDP", "", "EDFAIL", "EDDP"],
};

/**
 * The notes of a hand-over's URL, see roundNotes, null for none, and the
 * URL without them.
 */
function notesOf(url) {
  const u = new URL(url);
  const notes = u.searchParams.get("notes");
  u.searchParams.delete("notes");
  return { notes, url: u.href };
}

// The notes of the first test's hand-over: the route's EDFAIL fails,
// its EDDP has its own; the airports nearby, which aren't located, as
// its loader has no facilities, each as its METAR is.
const FIRST_NOTES =
  "route: EDFAIL failed (no weather); nearby, nearest first: " +
  "EDAQ own METAR (not located), EDCS EDDP's METAR (not located), " +
  "EDCK unusable METAR (not located), EDAB none (not located), " +
  "1234 unusable METAR (not located); all looked up, of 5 found within " +
  "50 NM";

test("SimWeather: the route's aerodromes, then the nearest airports, each station once, as printable ASCII, posted with the header", async () => {
  const net = { posts: [] };
  net.fetch = (url, init) => {
    net.posts.push([url.replace(/&nonce=[0-9a-f]{32}$/, ""), init]);
    return Promise.resolve({
      ok: true,
      status: 204,
      headers: { get: () => null },
      text: () => Promise.resolve(""),
    });
  };
  const asked = [];
  const near = [
    icao("EDAQ"),
    icao("EDCS"),
    icao("EDCK"),
    icao("EDAB"),
    icao("1234"),
    icao("DE-0123"),
  ];
  const { SimWeather } = app(net, ["SimWeather"]);
  const w = new SimWeather(() => loader(near, asked));

  // Not wanted, or without the sim's flight: nothing.
  assert.equal(w.tick(0, ROUTE, 1, 7), null);
  assert.equal(w.tick(1, ROUTE, 1, null), null);
  assert.equal(net.posts.length, 0);

  await w.tick(1, ROUTE, 1, 7);
  assert.deepEqual(asked, [
    "EDDP",
    "EDFAIL",
    "search 1",
    "51.4 12.2 92600 50",
    "EDAQ",
    "EDCS",
    "EDCK",
    "EDAB",
    "1234",
  ]);
  assert.equal(net.posts.length, 1);
  const [url, init] = net.posts[0];
  assert.deepEqual(notesOf(url), {
    notes: FIRST_NOTES,
    url: "http://127.0.0.1:49080/weather?set=1",
  });
  assert.equal(init.method, "POST");
  assert.deepEqual(plain(init.headers), { "Skydemonconnect-File": "1" });
  assert.deepEqual(JSON.parse(init.body), {
    metars: [
      { ident: "EDDP", text: METARS.EDDP },
      {
        ident: "EDAQ",
        text: "METAR EDAQ 121850Z 24008KT CAVOK 07/01 Q1019=",
      },
    ],
    simFlight: 7,
  });

  // Again only as the route or the flight changes, or after WEATHER_MS;
  // the search goes on, by what it adds, of the same flight.
  assert.equal(w.tick(1, ROUTE, 1, 7), null);
  asked.length = 0;
  await w.tick(1, Object.assign({}, ROUTE, { id: "r2" }), 1, 7);
  assert.equal(net.posts.length, 2);
  assert.equal(asked[2], "51.4 12.2 92600 50");
  // The notes with each, also the same.
  assert.equal(notesOf(net.posts[1][0]).notes, FIRST_NOTES);
  asked.length = 0;
  w.at -= 300000;
  await w.tick(1, Object.assign({}, ROUTE, { id: "r2" }), 1, 7);
  assert.equal(net.posts.length, 3);
  assert.equal(asked[2], "51.4 12.2 92600 50");
  assert.equal(notesOf(net.posts[2][0]).notes, FIRST_NOTES);
  // The sim's next flight goes at once.
  await w.tick(1, Object.assign({}, ROUTE, { id: "r2" }), 1, 8);
  assert.equal(net.posts.length, 4);
  assert.equal(JSON.parse(net.posts[3][1].body).simFlight, 8);
  assert.equal(notesOf(net.posts[3][0]).notes, FIRST_NOTES);
  // SkyDemonConnect dropped them all, e.g. as its session with MSFS
  // ended, of the same flight number: at once.
  await w.tick(2, Object.assign({}, ROUTE, { id: "r2" }), 1, 8);
  assert.equal(net.posts.length, 5);
  assert.deepEqual(notesOf(net.posts[4][0]), {
    notes: FIRST_NOTES,
    url: "http://127.0.0.1:49080/weather?set=2",
  });
  assert.equal(w.tick(2, Object.assign({}, ROUTE, { id: "r2" }), 1, 8), null);
  // Once not wanted, at once again as wanted.
  assert.equal(w.tick(0, ROUTE, 1, 8), null);
  await w.tick(2, Object.assign({}, ROUTE, { id: "r2" }), 1, 8);
  assert.equal(net.posts.length, 6);
  assert.equal(notesOf(net.posts[5][0]).notes, FIRST_NOTES);
  // A new flight of the app's searches on, by the same session, which
  // keeps what it found: the SDK has no way to end one.
  asked.length = 0;
  await w.tick(1, null, 2, 8);
  assert.deepEqual(asked, [
    "51.4 12.2 92600 50",
    "EDAQ",
    "EDCS",
    "EDCK",
    "EDAB",
    "1234",
  ]);
  assert.equal(net.posts.length, 7);
  // Without a route, without the route's.
  assert.equal(
    notesOf(net.posts[6][0]).notes,
    FIRST_NOTES.replace("route: EDFAIL failed (no weather); ", ""),
  );
});

/**
 * fetch answering status, with text, if given, noting each request's
 * body in net.bodies, and its notes in net.notes, see notesOf.
 */
function answering(net, status, text) {
  net.bodies = net.bodies || [];
  net.notes = net.notes || [];
  net.fetch = (url, init) => {
    net.bodies.push(JSON.parse(init.body));
    net.notes.push(notesOf(url).notes);
    return Promise.resolve({
      ok: status >= 200 && status < 300,
      status,
      headers: { get: () => null },
      text: () =>
        Promise.resolve(
          text ||
            (status === 503
              ? "SkyDemonConnect wants no METARs now: GDL90 is off or has no target, or no flight runs"
              : ""),
        ),
    });
  };
}

// routeserver's 429s: the hourly limit's, and one too soon after the
// last's.
const TOO_MANY =
  "too many METARs handed over in the last hour: try again later\n";
const TOO_SOON = "asked a moment ago: try again in a few seconds\n";

test("SimWeather: one hand-over at a time, the search going on by what it adds and removes", async () => {
  let release;
  const net = {
    fetch: () =>
      new Promise((resolve) => {
        release = () =>
          resolve({
            ok: true,
            status: 204,
            headers: { get: () => null },
            text: () => Promise.resolve(""),
          });
      }),
  };
  const { SimWeather } = app(net, ["SimWeather"]);
  const asked = [];
  const near = [icao("EDAQ")];
  const removed = [];
  const w = new SimWeather(() => loader(near, asked, removed));
  const first = w.tick(1, null, 1, 1);
  for (let i = 0; i < 20 && !release; i++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  // Another route meanwhile: nothing, while the first asks.
  assert.equal(w.tick(1, ROUTE, 1, 1), null);
  release();
  await first;
  assert.ok(asked.includes("EDAQ"));

  // EDAQ is no longer among the nearest: not looked up.
  removed.push(icao("EDAQ"));
  asked.length = 0;
  answering(net, 204);
  await w.tick(1, ROUTE, 1, 1);
  assert.deepEqual(asked, ["EDDP", "EDFAIL", "51.4 12.2 92600 50"]);
  assert.deepEqual(
    net.bodies.map((b) => b.metars.map((m) => m.ident)),
    [["EDDP"]],
  );
});

/**
 * The airport of code as an IcaoValue of the search's, as newer
 * frameworks give them.
 */
function icaoValue(code) {
  return { __Type: "JS_ICAO", type: "A", region: "", airport: "", ident: code };
}

/**
 * A newer facility loader, of IcaoValues, as o has it: its
 * nearest-airport search finds the nearest of o.near, the codes of
 * airports, nearest first, once, the farthest first, and no longer
 * o.removed, at o.at's positions, of o.metars' METARs. It notes in
 * o.asked the METARs and in o.looked the airports looked up, with the
 * data asked for, and in o.filters the search's filters, the extended
 * one but with o.noExtended, which throws with o.extendedFails; an
 * airport of a code in o.failing fails to be looked up. Each airport is
 * named as o.names has it, if given. A search for airports with a tower,
 * by its extended filter, finds o.towers, if given, and no longer
 * o.towersRemoved, in place of o.near and o.removed. o.searched, if
 * given, is called with "hard" or "towers" at each search, whose promise
 * it may give in place of the search's.
 */
function valueLoader(o) {
  const start = () => {
    let towers = false;
    const session = {
      setAirportFilter: (...a) => o.filters.push(["classes", ...a]),
      searchNearest: (lat, lon, m, max) => {
        const instead = o.searched && o.searched(towers ? "towers" : "hard");
        const near = (towers ? o.towers : o.near) || [];
        const removed = (towers ? o.towersRemoved : o.removed) || [];
        return (
          instead ||
          Promise.resolve({
            added: near.splice(0).slice(0, max).reverse().map(icaoValue),
            removed: removed.splice(0).map(icaoValue),
          })
        );
      },
    };
    if (!o.noExtended) {
      session.setExtendedAirportFilters = (...a) => {
        if (o.extendedFails) {
          throw new Error("no such filter");
        }
        towers = a[2] === 2;
        o.filters.push(["extended", ...a]);
      };
    }
    return session;
  };
  return {
    getMetar: (code) => {
      o.asked.push(code);
      return Promise.resolve(
        code in o.metars
          ? { icao: code, metarString: o.metars[code] }
          : undefined,
      );
    },
    tryGetFacility: (type, icao, flags) => {
      o.looked.push([type, icao.ident, flags].join(" "));
      if ((o.failing || []).includes(icao.ident)) {
        return Promise.reject(new Error("not loaded"));
      }
      const p = o.at[icao.ident];
      const name = (o.names || {})[icao.ident];
      return Promise.resolve(p ? { lat: p[0], lon: p[1], name } : null);
    },
    startNearestSearchSessionWithIcaoStructs: () => Promise.resolve(start()),
  };
}

test("SimWeather: of the airports nearby, the nearest WEATHER_NEAR with a METAR of their own, of the WEATHER_SEARCH nearest hard-runway ones, WEATHER_LOOKUPS looked up at most, each found looked up once", async () => {
  const net = {};
  answering(net, 204);
  const { SimWeather } = app(net, ["SimWeather"]);
  // 60 airports north of the aircraft, the nearest 0.01° off, then 0.02°
  // and so on: every second has a METAR, the nearest the route's
  // departure, the second its neighbour's.
  const at = {};
  const metars = {};
  const near = [];
  for (let i = 0; i < 60; i++) {
    const code = "EA" + String(i).padStart(2, "0");
    at[code] = [51.4 + (i + 1) / 100, 12.2];
    near.push(code);
    if (i % 2 === 0) {
      metars[code] = code + " 121850Z 24010KT CAVOK 08/02 Q1018";
    }
  }
  metars.EA01 = metars.EA00;
  const route = {
    id: "r",
    points: [{ aerodrome: true, ident: "EA00" }],
  };
  const asked = [];
  const looked = [];
  const filters = [];
  const w = new SimWeather(() =>
    valueLoader({ near, at, metars, asked, looked, filters }),
  );
  await w.tick(1, route, 1, 1);
  // Only airports with a runway of a hard surface, the SDK's but Paint,
  // of any approach, tower and length, private ones too, none closed;
  // beside them, those with a tower, of any surface and class.
  let hard = 0;
  for (const [name, bit] of Object.entries(SURFACES)) {
    if (name !== "Grass" && name !== "Paint") {
      hard |= 1 << bit;
    }
  }
  assert.deepEqual(filters, [
    ["extended", hard, 0x7fffffff, 3, 0],
    ["classes", false, (1 << 1) | (1 << 5)],
    ["extended", 0x7fffffff, 0x7fffffff, 2, 0],
    ["classes", false, 63],
  ]);
  // The 50 nearest found, not the 10 farthest, each looked up once, of
  // its position only.
  assert.equal(looked.length, 50);
  assert.ok(looked.every((l) => /^LOAD_AIRPORT EA[0-4][0-9] 0$/.test(l)));
  // The route's, then the nearest, but the departure, until 10 more are
  // found: EA01 to EA20 looked up.
  assert.deepEqual(asked.slice(0, 4), ["EA00", "EA01", "EA02", "EA03"]);
  assert.equal(asked.length, 1 + 20);
  const idents = net.bodies[0].metars.map((m) => m.ident);
  assert.deepEqual(idents, [
    "EA00",
    "EA02",
    "EA04",
    "EA06",
    "EA08",
    "EA10",
    "EA12",
    "EA14",
    "EA16",
    "EA18",
    "EA20",
  ]);
  // EA01 gives its neighbour's, dropped as sent; none but the route's
  // departure's own METAR of the route's.
  const nearby = [];
  for (let i = 1; i <= 20; i++) {
    const code = "EA" + String(i).padStart(2, "0");
    nearby.push(
      code + (i === 1 ? " EA00's METAR" : i % 2 === 0 ? " own METAR" : " none"),
    );
  }
  assert.equal(
    net.notes[0],
    "nearby, nearest first: " +
      nearby.join(", ") +
      "; stopped at 10 METARs nearby, of 50 found within 50 NM",
  );

  // Next time, the same airports, one of them found anew: none looked up
  // again.
  near.push("EA03");
  looked.length = 0;
  w.at -= 300000;
  await w.tick(1, route, 1, 1);
  assert.deepEqual(looked, []);
  assert.deepEqual(
    net.bodies[1].metars.map((m) => m.ident),
    idents,
  );
  assert.equal(net.notes[1], net.notes[0]);

  // Few with a METAR: 30 looked up at most, the nearest first.
  for (const code of Object.keys(metars)) {
    if (code !== "EA00" && code !== "EA40") {
      delete metars[code];
    }
  }
  metars.EA29 = "EA29 121850Z 24010KT CAVOK 08/02 Q1018";
  asked.length = 0;
  w.at -= 300000;
  await w.tick(1, route, 1, 1);
  assert.equal(asked.length, 1 + 30);
  assert.equal(asked[30], "EA30");
  assert.deepEqual(
    net.bodies[2].metars.map((m) => m.ident),
    ["EA00", "EA29"],
  );
  assert.match(
    net.notes[2],
    /^nearby, nearest first: EA01 none, .*, EA29 own METAR, EA30 none; stopped after 30 lookups, of 50 found within 50 NM$/,
  );
});

test("SimWeather: an airport nearby not looked up goes last, in the order found, and is looked up again next time", async () => {
  const net = {};
  answering(net, 204);
  const { SimWeather } = app(net, ["SimWeather"]);
  const at = { EB01: [51.41, 12.2], EB02: [51.42, 12.2], EB03: [51.43, 12.2] };
  const metars = {};
  for (const code of Object.keys(at)) {
    metars[code] = code + " 121850Z 24010KT CAVOK 08/02 Q1018";
  }
  const asked = [];
  const looked = [];
  const failing = ["EB01"];
  const removed = [];
  const near = ["EB01", "EB02", "EB03"];
  const w = new SimWeather(() =>
    valueLoader({
      near,
      removed,
      at,
      metars,
      asked,
      looked,
      filters: [],
      failing,
    }),
  );
  await w.tick(1, null, 1, 1);
  assert.deepEqual(asked, ["EB02", "EB03", "EB01"]);
  assert.equal(
    net.notes[0],
    "nearby, nearest first: EB02 own METAR, EB03 own METAR, " +
      "EB01 own METAR (not located); all looked up, of 3 found within 50 NM",
  );
  failing.length = 0;
  looked.length = 0;
  asked.length = 0;
  w.at -= 300000;
  await w.tick(1, null, 1, 1);
  assert.deepEqual(looked, ["LOAD_AIRPORT EB01 0"]);
  assert.deepEqual(asked, ["EB01", "EB02", "EB03"]);
  // EB02 no longer among the nearest: not looked up.
  removed.push("EB02");
  asked.length = 0;
  w.at -= 300000;
  await w.tick(1, null, 1, 1);
  assert.deepEqual(asked, ["EB01", "EB03"]);
});

// The SDK's ICAO, of the IcaoValues of valueLoader's.
const ICAO = {
  ICAO: { value: (type, region, airport, ident) => icaoValue(ident) },
};

test("SimWeather: each METAR with where its station's airport lies, as the search found it or looked up once, none where that fails or is 0°/0°, looked up again next time", async () => {
  const net = {};
  answering(net, 204);
  const { logged, console } = quietConsole();
  const { SimWeather } = app(net, ["SimWeather"], { console }, ICAO);
  const report = " 121850Z 24010KT CAVOK 08/02 Q1018";
  // EDDX has EDDY's METAR, whose airport isn't loaded yet; EDDZ's is at
  // 0°/0°; EB02 nearby has EB09's, which isn't nearby.
  const metars = {
    EDDP: "EDDP" + report,
    EDDX: "EDDY" + report,
    EDDZ: "EDDZ" + report,
    EB01: "EB01" + report,
    EB02: "EB09" + report,
  };
  const at = {
    EDDP: [51.4239, 12.2364],
    EDDY: [51.3, 12.4],
    EDDZ: [0, 0],
    EB01: [51.41, 12.2],
    EB02: [51.42, 12.2],
    EB09: [51.5, 12.1],
  };
  const route = {
    id: "r",
    points: ["EDDP", "EDDX", "EDDZ"].map((ident) => ({
      aerodrome: true,
      ident,
    })),
  };
  const looked = [];
  const failing = ["EDDY"];
  const w = new SimWeather(() =>
    valueLoader({
      near: ["EB01", "EB02"],
      at,
      metars,
      asked: [],
      looked,
      filters: [],
      failing,
    }),
  );
  await w.tick(1, route, 1, 1);
  assert.deepEqual(net.bodies[0].metars, [
    { ident: "EDDP", text: metars.EDDP, lat: 51.4239, lon: 12.2364 },
    { ident: "EDDY", text: metars.EDDX },
    { ident: "EDDZ", text: metars.EDDZ },
    { ident: "EB01", text: metars.EB01, lat: 51.41, lon: 12.2 },
    { ident: "EB09", text: metars.EB02, lat: 51.5, lon: 12.1 },
  ]);
  // The airports found, farthest first, of their position only, then,
  // once the METARs are in, the stations not found, at once: EB01 as
  // found.
  assert.deepEqual(looked, [
    "LOAD_AIRPORT EB02 0",
    "LOAD_AIRPORT EB01 0",
    "LOAD_AIRPORT EDDP 0",
    "LOAD_AIRPORT EDDY 0",
    "LOAD_AIRPORT EDDZ 0",
    "LOAD_AIRPORT EB09 0",
  ]);
  assert.deepEqual(
    logged.log.filter((l) => l.includes("no position")),
    [
      "[SkyDemonConnect] weather: no position of EDDY, EDDZ, from the flight's ground station",
    ],
  );

  // Next time, only those not placed are looked up again.
  failing.length = 0;
  looked.length = 0;
  w.at -= 300000;
  await w.tick(1, route, 1, 1);
  assert.deepEqual(looked, ["LOAD_AIRPORT EDDY 0", "LOAD_AIRPORT EDDZ 0"]);
  assert.deepEqual(net.bodies[1].metars[1], {
    ident: "EDDY",
    text: metars.EDDX,
    lat: 51.3,
    lon: 12.4,
  });
  assert.equal(net.bodies[1].metars[2].lat, undefined);

  // The app's next flight looks them up anew.
  looked.length = 0;
  await w.tick(1, route, 2, 1);
  assert.equal(looked.length, 6);
});

test("SimWeather: the positions looked up in what is left of the round, a lookup that takes longer left out, none once the round is over", async () => {
  const net = {};
  answering(net, 204);
  const clock = { t: 1e12 };
  const { logged, console } = quietConsole();
  const { SimWeather } = app(
    net,
    ["SimWeather"],
    {
      console,
      // Real timers: the lookup's limit runs out.
      setTimeout,
      clearTimeout,
      Date: class extends Date {
        static now() {
          return clock.t;
        }
      },
    },
    ICAO,
  );
  const route = {
    id: "slow",
    points: ["EDDP", "EDAQ"].map((ident) => ({ aerodrome: true, ident })),
  };
  // The METARs take all but 50 ms of the round, EDAQ's lookup forever.
  const looked = [];
  let spend = 30000 - 25;
  const w = new SimWeather(() => ({
    getMetar: (code) => {
      clock.t += spend;
      return Promise.resolve({ metarString: code + " 121850Z 24010KT CAVOK" });
    },
    tryGetFacility: (type, icao) => {
      looked.push(icao.ident);
      return icao.ident === "EDAQ"
        ? new Promise(() => {})
        : Promise.resolve({ lat: 51.4239, lon: 12.2364 });
    },
  }));
  await w.tick(1, route, 1, 1);
  assert.deepEqual(looked, ["EDDP", "EDAQ"]);
  assert.deepEqual(net.bodies[0].metars, [
    {
      ident: "EDDP",
      text: "EDDP 121850Z 24010KT CAVOK",
      lat: 51.4239,
      lon: 12.2364,
    },
    { ident: "EDAQ", text: "EDAQ 121850Z 24010KT CAVOK" },
  ]);
  assert.deepEqual(
    logged.log.filter((l) => l.includes("no position")),
    [
      "[SkyDemonConnect] weather: no position of EDAQ, from the flight's ground station",
    ],
  );

  // The next time, the METARs take the whole round: EDAQ isn't looked
  // up, EDDP placed as before.
  looked.length = 0;
  spend = 30000;
  w.at -= 300000;
  await w.tick(1, route, 1, 1);
  assert.deepEqual(looked, []);
  assert.equal(net.bodies[1].metars[0].lat, 51.4239);
  assert.equal(net.bodies[1].metars[1].lat, undefined);
  assert.equal(
    logged.log.filter((l) => l.includes("no position")).pop(),
    "[SkyDemonConnect] weather: no position of EDAQ: no time left, from the flight's ground station",
  );
});

test("SimWeather: the positions looked up all at once, each for SEARCH_MS at most", async () => {
  const net = {};
  answering(net, 204);
  const clock = { t: 1e12 };
  const timers = [];
  const route = {
    id: "both",
    points: ["EDDP", "EDAQ"].map((ident) => ({ aerodrome: true, ident })),
  };
  const { SimWeather } = app(
    net,
    ["SimWeather"],
    {
      // Real timers, after 10 ms at most, each limit noted.
      setTimeout: (fn, ms) => {
        timers.push(ms);
        return setTimeout(fn, Math.min(ms, 10));
      },
      clearTimeout,
      Date: class extends Date {
        static now() {
          return clock.t;
        }
      },
    },
    ICAO,
  );

  // EDDP's lookup answers once EDAQ's is asked: only where both are
  // asked at once. The METARs leave 100 ms of the round.
  let release;
  const both = new SimWeather(() => ({
    getMetar: (code) => {
      clock.t += 30000 - 50;
      return Promise.resolve({ metarString: code + " 121850Z 24010KT CAVOK" });
    },
    tryGetFacility: (type, icao) => {
      if (icao.ident === "EDDP") {
        return new Promise((resolve) => {
          release = () => resolve({ lat: 51.4239, lon: 12.2364 });
        });
      }
      release();
      return Promise.resolve({ lat: 51.5522, lon: 12.0528 });
    },
  }));
  await both.tick(1, route, 1, 1);
  assert.deepEqual(
    net.bodies[0].metars.map((m) => [m.ident, m.lat]),
    [
      ["EDDP", 51.4239],
      ["EDAQ", 51.5522],
    ],
  );

  // With most of the round left, each lookup ends after SEARCH_MS.
  timers.length = 0;
  const slow = new SimWeather(() => ({
    getMetar: (code) =>
      Promise.resolve({ metarString: code + " 121850Z 24010KT CAVOK" }),
    tryGetFacility: () => new Promise(() => {}),
  }));
  await slow.tick(1, route, 1, 1);
  assert.equal(net.bodies[1].metars[0].lat, undefined);
  assert.equal(Math.max(...timers), 10000);
});

test("SimWeather: without the extended filter, or where it throws, airports with a hard runway by their class, not private ones, the failure logged once", async () => {
  const net = {};
  answering(net, 204);
  const { logged, console } = quietConsole();
  const { SimWeather } = app(net, ["SimWeather"], { console });
  for (const o of [{ noExtended: true }, { extendedFails: true }]) {
    const filters = [];
    const w = new SimWeather(() =>
      valueLoader(
        Object.assign(o, {
          near: [],
          at: {},
          metars: {},
          asked: [],
          looked: [],
          filters,
        }),
      ),
    );
    await w.tick(1, null, 1, 1);
    // Of the session, which the next flight's search goes on with.
    await w.tick(1, null, 2, 1);
    assert.deepEqual(filters, [["classes", false, 1 << 1]]);
    // None for towers beside it, which needs that filter.
    assert.equal(
      net.notes[net.notes.length - 1],
      "nearby, nearest first: none looked up; none found within 50 NM",
    );
  }
  const failed = logged.error.filter((l) => l.includes("airport filter"));
  assert.equal(failed.length, 1, logged.error.join("\n"));
});

/**
 * What a SimWeather of valueLoader's looks up nearby, with the airports
 * at, due north, in NM, of whom those of own have a METAR: o, w, its net,
 * logged, and again, a hand-over's round, which returns its notes.
 */
function towerWeather(at, own, o) {
  const net = {};
  answering(net, 204);
  const all = Object.assign(
    { at: {}, metars: {}, asked: [], looked: [], filters: [], near: [] },
    o,
  );
  for (const [code, nm] of Object.entries(at)) {
    all.at[code] = north(nm);
  }
  for (const code of own) {
    all.metars[code] = code + NEAR_REPORT;
  }
  const { w, logged } = nearWeather(all, net);
  const again = async () => {
    // Also after one that found none, which waits, and tells it once.
    w.at -= 300000;
    w.retryAt = 0;
    w.noneAt = 0;
    all.asked.length = 0;
    await w.tick(1, null, 1, 1);
    return net.notes[net.notes.length - 1];
  };
  return { o: all, w, net, logged, again };
}

test("SimWeather: an airport the search for hard runways leaves out found by its tower, one both find once, each kept while either has it", async () => {
  const { o, w, net, again } = towerWeather(
    { EDAQ: 2, EDDP: 10, EDAC: 20 },
    ["EDDP", "EDAC"],
    { near: ["EDAQ", "EDAC"], towers: ["EDDP", "EDAC"] },
  );
  const both =
    "nearby, nearest first: EDAQ none, EDDP own METAR (by its tower), " +
    "EDAC own METAR; all looked up, of 3 found within 50 NM";
  assert.equal(await again(), both);
  assert.deepEqual(
    net.bodies[0].metars.map((m) => m.ident),
    ["EDDP", "EDAC"],
  );
  assert.equal(w.nearest({ lat: 51.4, lon: 12.2 }).ident, "EDDP");
  // Each located once, also the one both found.
  assert.equal(o.looked.length, 3);

  // No longer of one: the other's still, not looked up anew.
  o.removed = ["EDAC"];
  assert.equal(
    await again(),
    both.replace("EDAC own METAR", "EDAC own METAR (by its tower)"),
  );
  o.near = ["EDAC"];
  o.towersRemoved = ["EDAC"];
  assert.equal(await again(), both);
  assert.equal(o.looked.length, 3);
  // Of neither: gone.
  o.removed = ["EDAC"];
  o.towersRemoved = ["EDDP"];
  assert.equal(
    await again(),
    "nearby, nearest first: EDAQ none; all looked up, of 1 found within 50 NM",
  );
  // Back: where each lies is known still.
  o.near = ["EDAC"];
  o.towers = ["EDDP", "EDAC"];
  assert.equal(await again(), both);
  assert.equal(o.looked.length, 3);
});

test("SimWeather: a search nearby that fails leaves what the other found, is told, and starts again, in the minute's lookups five minutes later", async () => {
  for (const [fails, of, left] of [
    ["hard", "hard runways", "EDDP own METAR (by its tower)"],
    ["towers", "towers", "EDAQ none"],
  ]) {
    let failing = true;
    const searches = { hard: 0, towers: 0 };
    const { o, w, logged, again } = towerWeather(
      { EDAQ: 2, EDDP: 10 },
      ["EDDP"],
      {
        near: ["EDAQ"],
        towers: ["EDDP"],
        searched: (which) => {
          searches[which]++;
          return failing && which === fails
            ? Promise.reject(new Error("search failed"))
            : undefined;
        },
      },
    );
    const without =
      "nearby, nearest first: " +
      left +
      "; all looked up, of 1 found within 50 NM; search for " +
      of +
      ": failed (search failed)";
    assert.equal(await again(), without);
    assert.equal(logged.error.length, 1);
    assert.match(logged.error[0], new RegExp("search for " + of));

    // A minute later, for the nearest METAR: the other only.
    const minute = () => {
      w.keptAt -= 60000;
      return w.gather(1);
    };
    await minute();
    assert.equal(searches[fails], 1);
    assert.equal(searches.hard + searches.towers, 3);
    assert.ok(logged.log.some((l) => l.endsWith("lookups: " + without)));
    // Five minutes after it failed: both, the failure not logged again.
    (fails === "hard" ? w.hard : w.towers).failedAt -= 300000;
    await minute();
    assert.equal(searches[fails], 2);
    assert.equal(logged.error.length, 1);

    // The next hand-over: both, the one that failed with all it finds.
    failing = false;
    if (fails === "hard") {
      o.near = ["EDAQ"];
    } else {
      o.towers = ["EDDP"];
    }
    assert.equal(
      await again(),
      "nearby, nearest first: EDAQ none, EDDP own METAR (by its tower); " +
        "all looked up, of 2 found within 50 NM",
    );
  }
});

test("SimWeather: a search for towers without an answer takes half the time left at most, none with too little left for it", async () => {
  const clock = { t: 1e12 };
  const net = {};
  answering(net, 204);
  /** @type {{ at: number, fn: () => void }[]} */
  const timers = [];
  const { SimWeather } = app(
    net,
    ["SimWeather"],
    {
      Date: class extends Date {
        static now() {
          return clock.t;
        }
      },
      setTimeout: (fn, ms) => timers.push({ at: clock.t + ms, fn }),
      clearTimeout: (n) => {
        timers[n - 1].fn = () => {};
      },
    },
    ICAO,
  );
  const o = {
    near: ["EDAQ"],
    at: { EDAQ: north(2), EDZZ: north(3) },
    metars: { EDAQ: "EDAQ" + NEAR_REPORT },
    asked: [],
    looked: [],
    filters: [],
    spend: 54000,
    searched: (which) => (which === "towers" ? new Promise(() => {}) : null),
  };
  const slow = valueLoader(o);
  const getMetar = slow.getMetar;
  slow.getMetar = (code) => {
    clock.t += code === "EDZZ" ? o.spend : 0;
    return getMetar(code);
  };
  const w = new SimWeather(() => slow);
  const route = { id: "r", points: [{ aerodrome: true, ident: "EDZZ" }] };
  // 6 s of the round left: the towers' search gets 3 s.
  const running = w.tick(1, route, 1, 1);
  for (let i = 0; i < 50; i++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  const waiting = timers.filter((t) => t.at === clock.t + 3000);
  assert.ok(waiting.length > 0);
  clock.t += 3000;
  waiting.forEach((t) => t.fn());
  await running;
  const nearby =
    "route: EDZZ none; nearby, nearest first: EDAQ own METAR; all looked " +
    "up, of 1 found within 50 NM; search for towers: ";
  assert.equal(net.notes[0], nearby + "failed (no answer in time)");
  // 1.5 s left: enough for the first only.
  o.spend = 58500;
  clock.t += 300000;
  await w.tick(1, route, 1, 1);
  assert.equal(net.notes[1], nearby + "time up");
  // Nor those its last search found, as the aircraft may be elsewhere.
  o.searched = null;
  o.towers = ["EDDP"];
  o.at.EDDP = north(10);
  o.metars.EDDP = "EDDP" + NEAR_REPORT;
  o.spend = 0;
  clock.t += 300000;
  await w.tick(1, route, 1, 1);
  assert.match(net.notes[2], /EDDP own METAR \(by its tower\)/);
  o.spend = 58500;
  clock.t += 300000;
  await w.tick(1, route, 1, 1);
  assert.equal(net.notes[3], nearby + "time up");
  // Found again by the next search, which adds nothing new.
  o.spend = 0;
  clock.t += 300000;
  await w.tick(1, route, 1, 1);
  assert.equal(net.notes[4], net.notes[2]);
});

test("SimWeather: the small fields nearer don't use up the lookups of the airports with a tower", async () => {
  // 20 small fields within 10 NM, none with a METAR; five airports with a
  // tower farther away, the first without one.
  const small = {};
  for (let i = 1; i <= 20; i++) {
    small["ED" + String(i).padStart(2, "0")] = i / 2;
  }
  const towers = { EDT1: 11, EDT2: 12, EDT3: 13, EDT4: 14, EDT5: 15 };
  const own = ["EDT2", "EDT3", "EDT4", "EDT5"];
  const { o, w, logged } = towerWeather({ ...small, ...towers }, own, {
    near: Object.keys(small),
    towers: Object.keys(towers),
  });
  await w.gather(1);
  // 15 looked up: the 12 nearest small ones, and three with a tower, as
  // many as the METARs looked for.
  assert.deepEqual(o.asked, [
    ...Object.keys(small).slice(0, 12),
    "EDT1",
    "EDT2",
    "EDT3",
  ]);
  assert.deepEqual(keptIdents(w), ["EDT2", "EDT3"]);
  assert.match(
    logged.log[0],
    /ED12 none, EDT1 none \(by its tower\), .*; stopped after 15 lookups, of 25 found within 50 NM$/,
  );

  // The last of them the last airport: not all were looked up.
  const few = towerWeather({ ...small, EDT1: 11 }, [], {
    near: Object.keys(small),
    towers: ["EDT1"],
  });
  await few.w.gather(1);
  assert.equal(few.o.asked.length, 15);
  assert.equal(few.o.asked[14], "EDT1");
  assert.match(few.logged.log[0], /; stopped after 15 lookups, of 21 found/);
});

test("SimWeather: the nearest METAR's lookups are kept for airports with a tower within its 30 NM only, a hand-over's for all", async () => {
  // Small fields without a METAR, then one with its own at 15 NM, and
  // three towers beyond 30 NM.
  const scene = (fields) => {
    const at = { EDAX: 15, EDT1: 35, EDT2: 40, EDT3: 45 };
    for (let i = 1; i <= fields; i++) {
      at["ED" + String(i).padStart(2, "0")] = i / 3;
    }
    const towers = ["EDT1", "EDT2", "EDT3"];
    const near = Object.keys(at).filter((c) => !towers.includes(c));
    return towerWeather(at, ["EDAX", ...towers], { near, towers });
  };
  const { o, w } = scene(12);
  await w.gather(1);
  assert.deepEqual(o.asked.slice(12), ["EDAX", "EDT1", "EDT2"]);
  assert.equal(w.nearest({ lat: 51.4, lon: 12.2 }).ident, "EDAX");

  const all = scene(35);
  await all.again();
  assert.deepEqual(all.o.asked.slice(27), ["EDT1", "EDT2", "EDT3"]);
});

test("SimWeather: the alternate's aerodromes after the route's, before those nearby, of an airport's code each", async () => {
  const net = {};
  answering(net, 204);
  const { SimWeather } = app(net, ["SimWeather"]);
  const asked = [];
  const w = new SimWeather(() => loader([icao("EDAQ")], asked));
  await w.tick(
    1,
    Object.assign({}, ROUTE, { alternates: ["EDDP", "EDDM", "ED-01"] }),
    1,
    1,
  );
  assert.deepEqual(asked, [
    "EDDP",
    "EDFAIL",
    "EDDM",
    "search 1",
    "51.4 12.2 92600 50",
    "EDAQ",
  ]);
});

test("SimWeather: MAX_METARS at most, looked up no further", async () => {
  const net = {};
  answering(net, 204);
  const { SimWeather } = app(net, ["SimWeather"]);
  const asked = [];
  const route = { id: "many", points: [] };
  for (let i = 0; i < 45; i++) {
    route.points.push({
      aerodrome: true,
      ident: "E" + String(i).padStart(3, "0"),
    });
  }
  const w = new SimWeather(() => ({
    getMetar: (code) => {
      asked.push(code);
      return Promise.resolve({ metarString: code + " 121850Z 24010KT CAVOK" });
    },
    // Not searched, with no room left.
    startNearestSearchSession: (type) => {
      asked.push("search " + type);
      return Promise.reject(new Error("searched"));
    },
  }));
  await w.tick(1, route, 1, 1);
  assert.equal(asked.length, 30);
  assert.ok(!asked.includes("search 1"));
  assert.equal(net.bodies[0].metars.length, 30);
  assert.equal(net.bodies[0].metars[29].ident, "E029");
  assert.equal(
    net.notes[0],
    "nearby, nearest first: none looked up; stopped at 30 METARs",
  );
});

test("SimWeather: the METARs of a hand-over looked up for WEATHER_ROUND_MS at most, those that failed told in the notes", async () => {
  const net = {};
  answering(net, 204);
  const clock = { t: 1e12 };
  const { console } = quietConsole();
  const { SimWeather } = app(net, ["SimWeather"], {
    console,
    Date: class extends Date {
      static now() {
        return clock.t;
      }
    },
  });
  const route = { id: "slow", points: [] };
  for (let i = 0; i < 10; i++) {
    route.points.push({ aerodrome: true, ident: "EC0" + i });
  }
  const asked = [];
  const w = new SimWeather(() => ({
    getMetar: (code) => {
      asked.push(code);
      // Each takes 10 s, the first three fail.
      clock.t += 10000;
      return asked.length <= 3
        ? Promise.reject(new Error("no weather"))
        : Promise.resolve({ metarString: code + " 121850Z 24010KT CAVOK" });
    },
  }));
  await w.tick(1, route, 1, 1);
  assert.deepEqual(asked, ["EC00", "EC01", "EC02", "EC03", "EC04", "EC05"]);
  assert.equal(net.bodies[0].metars.length, 3);
  assert.equal(
    net.notes[0],
    "route: EC00 failed (no weather), EC01 failed (no weather), " +
      "EC02 failed (no weather); nearby, nearest first: none looked up; " +
      "stopped: time up",
  );
});

test("SimWeather: the notes tell a lookup without an answer in time, those nearby not located in time and why none were searched for", async () => {
  const net = {};
  answering(net, 204);
  const clock = { t: 1e12 };
  const timers = [];
  const { SimWeather } = app(net, ["SimWeather"], {
    Date: class extends Date {
      static now() {
        return clock.t;
      }
    },
    setTimeout: (f) => {
      timers.push(f);
      return timers.length;
    },
    clearTimeout: () => {},
  });
  // ED01 has its own METAR, ED02's lookup has no answer, and stops the
  // round: ED03, not located, isn't looked up; nor is ED04, the route's
  // departure, looked up before, as it is the route's.
  const at = { ED01: [51.41, 12.2], ED02: [51.42, 12.2] };
  const near = ["ED01", "ED02", "ED03", "ED04"];
  const o = {
    near,
    at,
    metars: { ED01: "ED01 121850Z 24010KT CAVOK 08/02 Q1018" },
    asked: [],
    looked: [],
    filters: [],
  };
  const loader = valueLoader(o);
  const getMetar = loader.getMetar;
  loader.getMetar = (code) => {
    if (code !== "ED02") {
      return getMetar(code);
    }
    o.asked.push(code);
    clock.t += 60000;
    timers.splice(0).forEach((f) => f());
    return new Promise(() => {});
  };
  const w = new SimWeather(() => loader);
  const departure = {
    id: "d",
    points: [{ aerodrome: true, ident: "ED04" }],
  };
  await w.tick(1, departure, 1, 1);
  assert.deepEqual(o.asked, ["ED04", "ED01", "ED02"]);
  assert.equal(
    net.notes[0],
    "route: ED04 none; nearby, nearest first: ED01 own METAR, ED02 " +
      "failed (no answer in time); stopped: time up, of 4 found within " +
      "50 NM; not located in time: ED03",
  );

  // A search that fails: the route's METARs go with why.
  const route = { id: "r", points: [{ aerodrome: true, ident: "ED01" }] };
  const failing = new SimWeather(() => ({
    getMetar: getMetar,
    startNearestSearchSession: () => Promise.reject(new Error("no search")),
  }));
  await failing.tick(1, route, 1, 1);
  assert.equal(
    net.notes[1],
    "nearby, nearest first: none looked up; no search nearby: failed (no " +
      "search)",
  );

  // Too little of the round left for the search, before its session
  // starts, or after.
  const searched = [];
  const slow = (before, after) =>
    new SimWeather(() => ({
      getMetar: (code) => {
        clock.t += before;
        return getMetar(code);
      },
      startNearestSearchSession: () => {
        searched.push("session");
        clock.t += after;
        return Promise.resolve({
          searchNearest: () => {
            searched.push("search");
            return Promise.resolve({ added: [], removed: [] });
          },
        });
      },
    }));
  await slow(59500, 0).tick(1, route, 1, 1);
  await slow(0, 59500).tick(1, route, 1, 1);
  assert.deepEqual(searched, ["session"]);
  const timeUp =
    "nearby, nearest first: none looked up; no search nearby: time up";
  assert.deepEqual(net.notes.slice(2), [timeUp, timeUp]);

  // Without the aircraft's position.
  const lost = {};
  answering(lost, 204);
  const nowhere = app(lost, ["SimWeather"], {
    SimVar: simVar({ "PLANE LATITUDE": 0, "PLANE LONGITUDE": 0 }),
  });
  await new nowhere.SimWeather(() => ({
    getMetar,
    startNearestSearchSession: () => {
      throw new Error("searched");
    },
  })).tick(1, route, 1, 1);
  assert.deepEqual(lost.notes, [
    "nearby, nearest first: none looked up; no search nearby: no position " +
      "of the aircraft",
  ]);
});

test("roundNotes: of the codes and outcomes only, WEATHER_NOTES_MAX characters at most, the farthest nearby left out first, counted", () => {
  const { roundNotes, newRound } = app({}, ["roundNotes", "newRound"]);
  const round = newRound(1000);
  round.route.push("EDAQ none");
  round.stop = "stopped after 30 lookups";
  round.found = 50;
  round.left.push("EDYY");
  assert.equal(
    roundNotes(round),
    "route: EDAQ none; nearby, nearest first: none looked up; stopped " +
      "after 30 lookups, of 50 found within 50 NM; not located in time: EDYY",
  );
  for (let i = 0; i < 60; i++) {
    round.near.push(
      "E" + String(i).padStart(3, "0") + " failed (" + "x".repeat(20) + ")",
    );
  }
  const text = roundNotes(round);
  assert.ok(text.length <= 1000, String(text.length));
  assert.match(
    text,
    /^route: EDAQ none; nearby, nearest first: E000 failed \(x{20}\), .*, E0(\d\d) failed \(x{20}\), and (\d+) more; stopped after 30 lookups, of 50 found within 50 NM; not located in time: EDYY$/,
  );
  const [, last, more] = /E0(\d\d) failed \(x+\), and (\d+) more/.exec(text);
  assert.equal(Number(last) + 1 + Number(more), 60);
  // Each nearby one more would make it too long.
  const kept = Number(last) + 1;
  round.near.length = kept + 1;
  assert.ok(roundNotes(round).includes(", and 1 more;"), roundNotes(round));

  // A route's aerodromes whose lookups all failed: those nearby left out
  // for them, counted; beyond, the whole cut at WEATHER_NOTES_MAX.
  const slow = newRound(1000);
  slow.stop = "stopped: time up";
  for (let i = 0; i < 27; i++) {
    slow.route.push(
      "ED" + String(i).padStart(2, "0") + " failed (no answer in time)",
    );
  }
  for (let i = 0; i < 10; i++) {
    slow.near.push("EX" + String(i).padStart(2, "0") + " none");
  }
  const head = "route: " + slow.route.join(", ") + "; nearby, nearest first: ";
  let notes = roundNotes(slow);
  assert.ok(notes.length <= 1000, String(notes.length));
  assert.ok(notes.startsWith(head + "EX00 none"), notes);
  assert.match(notes, /, and \d+ more; stopped: time up$/);
  for (let i = 27; i < 32; i++) {
    slow.route.push(
      "ED" + String(i).padStart(2, "0") + " failed (no answer in time)",
    );
  }
  notes = roundNotes(slow);
  assert.equal(notes.length, 1000);
  assert.ok(notes.startsWith("route: ED00 failed (no answer in time), "));
  assert.ok(!notes.includes("EX00"), notes);

  // Exactly WEATHER_NOTES_MAX characters: all nearby kept; one more, and
  // the farthest go, two, as their count takes a character more than
  // one.
  const full = newRound(1000);
  full.stop = "stopped after 30 lookups";
  full.found = 50;
  for (let i = 0; i < 10; i++) {
    full.near.push("EY" + String(i).padStart(2, "0") + " none");
  }
  const short = roundNotes(full).length;
  assert.ok(short < 1000, String(short));
  full.near[0] = "EY00 failed (" + "x".repeat(1000 - short - 5) + ")";
  notes = roundNotes(full);
  assert.equal(notes.length, 1000);
  assert.ok(notes.includes(", EY09 none; stopped"), notes);
  assert.ok(!notes.includes("more"), notes);
  full.near[0] = full.near[0].replace("(", "(x");
  notes = roundNotes(full);
  assert.ok(notes.includes(", EY07 none, and 2 more; stopped"), notes);
});

test("SimWeather: a 409 after reconnect retries at the next poll even for the same flight number", async () => {
  const net = {};
  answering(net, 409, "the weather set changed");
  const { SimWeather } = app(net, ["SimWeather"]);
  const w = new SimWeather(() => loader([], []));
  await w.tick(1, ROUTE, 1, 1);
  assert.equal(net.bodies.length, 1);
  assert.equal(w.key, null);
  assert.equal(w.retryAt, 0);
  answering(net, 204);
  await w.tick(2, ROUTE, 1, 1);
  assert.equal(net.bodies.length, 2);
  assert.equal(w.tick(2, ROUTE, 1, 1), null);
});

test("SimWeather: METARs SkyDemonConnect didn't take go again a minute later, also after a 429 of too soon, five after the hourly limit's, at once once it wanted none meanwhile", async () => {
  const net = {};
  answering(net, 503);
  const { SimWeather } = app(net, ["SimWeather"]);
  const asked = [];
  const w = new SimWeather(() => loader([], asked));
  await w.tick(1, ROUTE, 1, 1);
  assert.equal(net.bodies.length, 1);
  // Not at the next answers, also of another route, nor looked up.
  asked.length = 0;
  for (let i = 0; i < 20; i++) {
    assert.equal(
      w.tick(1, Object.assign({}, ROUTE, { id: "r" + i }), 1, 1),
      null,
    );
  }
  assert.equal(net.bodies.length, 1);
  assert.deepEqual(asked, []);
  // A minute later, again.
  assert.ok(w.retryAt - Date.now() > 59000 && w.retryAt - Date.now() <= 60000);
  w.retryAt -= 60000;
  // Too soon after the last, as the route changed: a minute too.
  answering(net, 429, TOO_SOON);
  await w.tick(1, ROUTE, 1, 1);
  assert.equal(net.bodies.length, 2);
  assert.ok(w.retryAt - Date.now() > 59000 && w.retryAt - Date.now() <= 60000);
  w.retryAt -= 60000;
  answering(net, 429, TOO_MANY);
  await w.tick(1, ROUTE, 1, 1);
  assert.equal(net.bodies.length, 3);
  // Too many in the last hour: five minutes, whatever the answers.
  assert.ok(w.retryAt - Date.now() > 299000);
  for (let i = 0; i < 20; i++) {
    assert.equal(w.tick(1, ROUTE, 1, 1), null);
  }
  w.retryAt -= 240000;
  assert.equal(w.tick(1, ROUTE, 1, 1), null);
  w.retryAt -= 60000;
  answering(net, 204);
  await w.tick(1, ROUTE, 1, 1);
  assert.equal(net.bodies.length, 4);
  assert.equal(w.retryAt, 0);
  // The notes with each.
  assert.deepEqual(
    new Set(net.notes),
    new Set([
      "route: EDFAIL failed (no weather); nearby, nearest first: none " +
        "looked up; none found within 50 NM",
    ]),
  );
  // Taken: not again until WEATHER_MS.
  assert.equal(w.tick(1, ROUTE, 1, 1), null);
  // A failure, then an answer that wants none: at once as it wants them.
  answering(net, 503);
  await w.tick(1, ROUTE, 2, 1);
  assert.equal(net.bodies.length, 5);
  assert.equal(w.tick(0, ROUTE, 2, 1), null);
  answering(net, 204);
  await w.tick(1, ROUTE, 2, 1);
  assert.equal(net.bodies.length, 6);
});

test("SimWeather: a hand-over without a METAR, or answered but not by SkyDemonConnect, goes again a minute later, the notes of one without every five minutes", async () => {
  const net = {};
  answering(net, 204);
  const { logged, console } = quietConsole();
  const { SimWeather } = app(net, ["SimWeather"], { console });
  const asked = [];
  // None at all, e.g. as the sim's weather isn't loaded yet: the notes
  // go, without METARs.
  const w = new SimWeather(() => loader([], asked));
  await w.tick(1, null, 1, 1);
  assert.deepEqual(net.bodies, [{ metars: [], simFlight: 1 }]);
  assert.deepEqual(net.notes, [
    "nearby, nearest first: none looked up; none found within 50 NM",
  ]);
  assert.ok(
    logged.log.includes("[SkyDemonConnect] weather: no METAR of the sim's"),
  );
  assert.ok(w.retryAt - Date.now() > 59000 && w.retryAt - Date.now() <= 60000);
  assert.equal(w.tick(1, null, 1, 1), null);
  w.retryAt -= 60000;
  asked.length = 0;
  await w.tick(1, null, 1, 1);
  assert.deepEqual(asked, ["51.4 12.2 92600 50"]);
  // The notes not again within five minutes.
  assert.equal(net.bodies.length, 1);
  // Five minutes on, they go again; where that fails, it is logged, and
  // the hand-over goes again a minute later all the same.
  answering(net, 503);
  w.noneAt -= 300000;
  w.retryAt -= 60000;
  await w.tick(1, null, 1, 1);
  assert.equal(net.bodies.length, 2);
  assert.deepEqual(logged.error, [
    "[SkyDemonConnect] weather: notes: HTTP 503 SkyDemonConnect wants no METARs now: GDL90 is off or has no target, or no flight runs",
  ]);
  assert.ok(w.retryAt - Date.now() > 59000 && w.retryAt - Date.now() <= 60000);
  // The sim's next flight, or another set, at once; a 409, of a set that
  // changed meanwhile, isn't logged.
  answering(net, 409, "the weather set changed");
  w.retryAt -= 60000;
  await w.tick(1, null, 1, 2);
  assert.equal(net.bodies.length, 3);
  assert.equal(net.bodies[2].simFlight, 2);
  answering(net, 204);
  w.retryAt -= 60000;
  await w.tick(2, null, 1, 2);
  assert.equal(net.bodies.length, 4);
  assert.equal(logged.error.length, 1);
  // The same set and flight again: not within five minutes.
  w.retryAt -= 60000;
  await w.tick(2, null, 1, 2);
  assert.equal(net.bodies.length, 4);

  // Installed with a token, an answer without SkyDemonConnect's proof
  // isn't one: logged, not counted as handed over.
  const unproven = {};
  answering(unproven, 204);
  const quiet = quietConsole();
  const scope = app(
    unproven,
    ["SimWeather"],
    { console: quiet.console },
    undefined,
    TOKEN,
  );
  const u = new scope.SimWeather(() => loader([], []));
  await u.tick(1, ROUTE, 1, 1);
  assert.equal(unproven.bodies.length, 1);
  assert.deepEqual(quiet.logged.error, [
    "[SkyDemonConnect] weather: HTTP 204 without SkyDemonConnect's proof",
    "[SkyDemonConnect] weather: another program or an older SkyDemonConnect answers",
  ]);
  assert.ok(!quiet.logged.log.some((l) => /weather: EDDP/.test(l)));
  assert.ok(u.retryAt - Date.now() > 59000 && u.retryAt - Date.now() <= 60000);
  assert.equal(u.key, null);
});

test("SimWeather: the route's alternates and airports, which come later, hand over at once", async () => {
  const net = {};
  answering(net, 204);
  const { SimWeather } = app(net, ["SimWeather"]);
  const asked = [];
  const w = new SimWeather(() => loader([], asked));
  const route = { id: "late", points: ROUTE.points };
  await w.tick(1, route, 1, 1);
  assert.equal(w.tick(1, route, 1, 1), null);
  const coded = Object.assign({}, route, { airports: ROUTE.airports });
  asked.length = 0;
  await w.tick(1, coded, 1, 1);
  assert.deepEqual(asked.slice(0, 2), ["EDDP", "EDFAIL"]);
  asked.length = 0;
  await w.tick(1, Object.assign({}, coded, { alternates: ["EDDM"] }), 1, 1);
  assert.deepEqual(asked.slice(0, 3), ["EDDP", "EDFAIL", "EDDM"]);
  assert.equal(net.bodies.length, 3);
});

test("SimWeather: no search nearby with less than WEATHER_NEARBY_MIN_MS of the round left, else within what is left of it", async () => {
  const net = {};
  answering(net, 204);
  const clock = { t: 1e12 };
  /** @type {number[]} */
  const limits = [];
  const { SimWeather, WEATHER_ROUND_MS, WEATHER_NEARBY_MIN_MS } = app(
    net,
    ["SimWeather", "WEATHER_ROUND_MS", "WEATHER_NEARBY_MIN_MS"],
    {
      setTimeout: (fn, ms) => {
        limits.push(ms);
        return 0;
      },
      clearTimeout: () => {},
      Date: class extends Date {
        static now() {
          return clock.t;
        }
      },
    },
  );
  const asked = [];
  let spend = WEATHER_ROUND_MS;
  const base = loader([icao("EDAQ")], asked);
  const w = new SimWeather(() =>
    Object.assign({}, base, {
      getMetar: (code) => {
        clock.t += spend;
        return base.getMetar(code);
      },
    }),
  );
  const route = { id: "a", points: [ROUTE.points[0]] };
  // The route's METARs take the whole round: none searched.
  await w.tick(1, route, 1, 1);
  assert.deepEqual(asked, ["EDDP"]);
  // Nor with just less than WEATHER_NEARBY_MIN_MS left, which the
  // search's start would take.
  spend = WEATHER_ROUND_MS - WEATHER_NEARBY_MIN_MS + 1;
  asked.length = 0;
  w.at -= 300000;
  await w.tick(1, route, 1, 1);
  assert.deepEqual(asked, ["EDDP"]);
  // A second left: the search's start and its search within it.
  assert.equal(WEATHER_NEARBY_MIN_MS, 1000);
  spend = WEATHER_ROUND_MS - 1000;
  asked.length = 0;
  limits.length = 0;
  w.at -= 300000;
  await w.tick(1, route, 1, 1);
  assert.deepEqual(asked.slice(0, 3), [
    "EDDP",
    "search 1",
    "51.4 12.2 92600 50",
  ]);
  // The search's start, its search and the lookup of where the airport
  // found lies, each within what is left.
  assert.deepEqual(limits.slice(1, 4), [1000, 1000, 1000]);

  // A search started with that second, which its start took most of:
  // kept, searched with in the next round, not started again.
  const slow = new SimWeather(() =>
    Object.assign({}, base, {
      getMetar: (code) => {
        clock.t += spend;
        return base.getMetar(code);
      },
      startNearestSearchSession: (type) => {
        clock.t += 500;
        return base.startNearestSearchSession(type);
      },
    }),
  );
  asked.length = 0;
  await slow.tick(1, route, 1, 1);
  assert.deepEqual(asked, ["EDDP", "search 1"]);
  asked.length = 0;
  slow.at -= 300000;
  await slow.tick(1, route, 1, 1);
  assert.deepEqual(asked.slice(0, 2), ["EDDP", "51.4 12.2 92600 50"]);

  // The route's METARs as many as are sent, with time left: none
  // searched.
  spend = 0;
  const codes = [];
  for (let i = 0; i < 30; i++) {
    codes.push(
      "ED" + "AB"[Math.floor(i / 26)] + String.fromCharCode(65 + (i % 26)),
    );
  }
  const many = new SimWeather(() =>
    Object.assign({}, base, {
      getMetar: (code) => {
        asked.push(code);
        return Promise.resolve({
          icao: code,
          metarString: code + " 121850Z 24010KT CAVOK 08/02 Q1018",
        });
      },
    }),
  );
  asked.length = 0;
  await many.tick(
    1,
    {
      id: "m",
      points: codes.map((ident) => ({ aerodrome: true, ident })),
      airports: codes,
    },
    1,
    1,
  );
  assert.deepEqual(asked, codes);
});

test("SimWeather: a failed search, a failed post and a loader without searches leave the route's METARs, never failing", async () => {
  const net = {
    posts: 0,
    fetch: () => {
      net.posts++;
      return Promise.reject(new Error("connection refused"));
    },
  };
  const { SimWeather } = app(net, ["SimWeather"]);
  const asked = [];
  const w = new SimWeather(() => ({
    getMetar: loader([], asked).getMetar,
  }));
  await w.tick(1, ROUTE, 1, 1);
  assert.equal(net.posts, 1);
  assert.deepEqual(asked, ["EDDP", "EDFAIL"]);
  assert.equal(w.running, null);
});

test("routeOf: weather, the set of the sim's METARs SkyDemonConnect wants, 0 for none, with a route or none, in both scripts", () => {
  for (const file of [
    "efb_ui/efb_apps/SkyDemonConnect/SkyDemonConnect.js",
    "SkyDemonConnect/route-plugin.js",
  ]) {
    const { routeOf } = load(
      file,
      {
        console: quietConsole().console,
        SimVar: simVar({}),
        msfssdk: {
          DisplayComponent: class {},
          Subject,
          FacilityLoader: class {},
          FacilityRepository: { getRepository: () => ({}) },
          registerPlugin: () => {},
          AvionicsPlugin: class {},
        },
        EFB_API: { use: () => {} },
      },
      ["routeOf"],
    );
    const route = {
      points: [
        { lat: 51, lon: 12 },
        { lat: 52, lon: 13 },
      ],
    };
    for (const [told, want] of [
      [3, 3],
      [1, 1],
      [0, 0],
      [-1, 0],
      [1.5, 0],
      [true, 0],
      [undefined, 0],
    ]) {
      const body = JSON.stringify(Object.assign({ gdl90Weather: told }, route));
      assert.equal(routeOf({ ok: true }, body).weather, want, file);
      const none = JSON.stringify({ reason: "", gdl90Weather: told });
      assert.equal(routeOf({ ok: false }, none).weather, want, file);
    }
    assert.equal(routeOf({ ok: false }, "not JSON").weather, 0, file);
  }
});

test("Sender: each answer in a flight tells the hand-over whether SkyDemonConnect wants the METARs", async () => {
  const net = {
    fetch: () =>
      Promise.resolve({
        ok: false,
        status: 404,
        headers: { get: () => null },
        text: () =>
          Promise.resolve(
            JSON.stringify({ reason: "", gdl90Weather: 4, simFlight: 2 }),
          ),
      }),
  };
  const { Sender } = app(net, ["Sender"]);
  const s = new Sender({}, null);
  s.away = false;
  const ticks = [];
  s.weather.tick = (...a) => ticks.push(a);
  await s.pollOnce();
  assert.deepEqual(ticks, [[4, null, s.flight, 2]]);
});

// Due north of the aircraft, at 51.4° N 12.2° E, nm NM away, south
// below 0.
const north = (nm) => [51.4 + nm / 60, 12.2];

const NEAR_REPORT = " 151150Z 04003KT 9999 FEW040 05/M01 Q1028";

/**
 * A SimWeather of a newer loader, see valueLoader, of o's airports, its
 * net net, the aircraft where values has it, if given, else at 51.4° N
 * 12.2° E; with logged, the app's console's.
 */
function nearWeather(o, net, values) {
  const { logged, console } = quietConsole();
  const more = { console };
  if (values) {
    more.SimVar = simVar(values);
  }
  const { SimWeather } = app(net || {}, ["SimWeather"], more, ICAO);
  const w = new SimWeather(() => valueLoader(o));
  return { w, logged };
}

/** The idents of the METARs w keeps. */
const keptIdents = (w) => plain(w.kept.map((k) => k.ident));

test("SimWeather: the nearest METAR, of the 3 nearest airports that have one, of the 15 nearest looked up at most, every minute in a flight, also while SkyDemonConnect wants none, never posted", async () => {
  const net = {
    posts: 0,
    fetch: () => {
      net.posts++;
      return Promise.reject(new Error("not to be posted"));
    },
  };
  // Five small fields within 5 NM without a METAR; EDAX's at 12 NM, as
  // EDAY's, named, and EDAZ's, which has EDZZ's, whose airport isn't
  // loaded; EDAW, a fourth with one, isn't looked up.
  const metars = {
    EDAX: "EDAX" + NEAR_REPORT,
    EDAY: "EDAY" + NEAR_REPORT,
    EDAZ: "EDZZ" + NEAR_REPORT,
    EDAW: "EDAW" + NEAR_REPORT,
  };
  const at = {
    EDA1: north(1),
    EDA2: north(-2),
    EDA3: north(3),
    EDA4: north(-4),
    EDA5: north(5),
    EDAX: north(-12),
    EDAY: north(14),
    EDAZ: north(20),
    EDAW: north(25),
  };
  const asked = [];
  const o = {
    near: Object.keys(at),
    at,
    metars,
    asked,
    looked: [],
    filters: [],
    failing: ["EDZZ"],
    names: { EDAY: "MEMMINGEN ALLGAEU" },
  };
  const { w, logged } = nearWeather(o, net);
  assert.equal(w.nearest({ lat: 51.4, lon: 12.2 }), null);
  await w.gather(1);
  assert.deepEqual(asked, [
    "EDA1",
    "EDA2",
    "EDA3",
    "EDA4",
    "EDA5",
    "EDAX",
    "EDAY",
    "EDAZ",
  ]);
  assert.equal(net.posts, 0);
  // The station not placed is left out, unlogged; how the lookups went
  // is, once.
  assert.deepEqual(keptIdents(w), ["EDAX", "EDAY"]);
  const lookups =
    "[SkyDemonConnect] nearest METAR: lookups: nearby, nearest first: " +
    "EDA1 none, EDA2 none, EDA3 none, EDA4 none, EDA5 none, " +
    "EDAX own METAR, EDAY own METAR, EDAZ EDZZ's METAR; " +
    "stopped at 3 METARs nearby, of 9 found within 50 NM";
  assert.deepEqual(logged.log, [lookups]);
  assert.deepEqual(logged.error, []);

  const nearest = w.nearest({ lat: 51.4, lon: 12.2 });
  assert.deepEqual(
    { ident: nearest.ident, name: nearest.name, text: nearest.text },
    { ident: "EDAX", name: "", text: metars.EDAX },
  );
  assert.ok(Math.abs(nearest.m / 1852 - 12) < 0.05, String(nearest.m));
  // Another station the nearest as the aircraft moves: at once, of those
  // kept, without a lookup, with its name.
  const lon = 12.2;
  assert.equal(w.nearest({ lat: north(10)[0], lon }).ident, "EDAY");
  assert.equal(w.nearest({ lat: north(10)[0], lon }).name, "MEMMINGEN ALLGAEU");
  // Within 30 NM only.
  assert.equal(w.nearest({ lat: north(-41.5)[0], lon }).ident, "EDAX");
  assert.equal(w.nearest({ lat: north(-42.5)[0], lon }), null);
  assert.equal(w.nearest({ lat: north(43.5)[0], lon }).ident, "EDAY");
  assert.equal(w.nearest({ lat: north(44.5)[0], lon }), null);
  assert.equal(asked.length, 8);

  // Again only a minute later.
  assert.equal(w.gather(1), null);
  w.keptAt -= 59000;
  assert.equal(w.gather(1), null);
  w.keptAt -= 1000;
  await w.gather(1);
  assert.equal(asked.length, 16);
  assert.equal(net.posts, 0);
  // The same lookups not logged again.
  assert.deepEqual(logged.log, [lookups]);

  // The app's next flight drops them, and looks them up at once.
  const next = w.gather(2);
  assert.equal(w.nearest({ lat: 51.4, lon: 12.2 }), null);
  await next;
  assert.equal(asked.length, 24);
  assert.equal(w.nearest({ lat: 51.4, lon: 12.2 }).ident, "EDAX");

  // Nor logged as only the count found changed, as the aircraft flies;
  // once another change comes, with it.
  o.near.push("EDAV");
  at.EDAV = north(40);
  w.keptAt -= 60000;
  await w.gather(2);
  assert.deepEqual(logged.log, [lookups]);
  delete metars.EDAY;
  w.keptAt -= 60000;
  await w.gather(2);
  assert.equal(logged.log.length, 2);
  assert.match(logged.log[1], /EDAY none, .*, of 10 found within 50 NM$/);

  // Of 20 without one, the 15 nearest looked up: none.
  const none = {};
  for (let i = 1; i <= 20; i++) {
    none["ED" + String(i).padStart(2, "0")] = north(i / 2);
  }
  none.EDAX = north(11);
  const others = Object.assign({}, o, {
    near: Object.keys(none),
    at: none,
    asked: [],
  });
  const lone = nearWeather(others, net).w;
  await lone.gather(1);
  assert.equal(others.asked.length, 15);
  assert.deepEqual(keptIdents(lone), []);
  assert.equal(lone.nearest({ lat: 51.4, lon: 12.2 }), null);
});

test("SimWeather: the METAR of the airport the aircraft arrives at looked up with the nearest ones, once, or a station's nearby MSFS has for it", async () => {
  const asked = [];
  const metars = {
    EDAX: "EDAX" + NEAR_REPORT,
    EDBX: "EDZZ" + NEAR_REPORT,
    EDBY: "EDBY" + NEAR_REPORT,
  };
  const at = { EDAX: north(2), EDZZ: north(28), EDBY: north(30) };
  const o = { near: ["EDAX"], at, metars, asked, looked: [], filters: [] };
  const { w, logged } = nearWeather(o);
  const again = (code) => {
    w.keptAt -= 60000;
    return w.gather(1, code);
  };
  await w.gather(1);
  assert.deepEqual(asked, ["EDAX"]);
  await again("EDBX");
  assert.deepEqual(asked.splice(0), ["EDAX", "EDAX", "EDBX"]);
  assert.deepEqual(keptIdents(w), ["EDAX", "EDZZ"]);
  assert.equal(w.nearest({ lat: north(27)[0], lon: 12.2 }).ident, "EDZZ");
  await again("EDBY");
  assert.deepEqual(asked.splice(0), ["EDAX", "EDBY"]);
  assert.equal(w.nearest({ lat: north(30)[0], lon: 12.2 }).ident, "EDBY");
  // Its own among the nearest, or without any: nothing more.
  await again("EDAX");
  assert.deepEqual(asked.splice(0), ["EDAX"]);
  await again("EDCC");
  assert.deepEqual(asked.splice(0), ["EDAX", "EDCC"]);
  assert.deepEqual(logged.error, []);
});

test("SimWeather: the nearest METAR of the hand-overs and the minute's lookups, each station's latest, none dropped by a lookup that finds fewer, for 30 minutes, 30 at most, the farthest first", async () => {
  const net = {};
  answering(net, 204);
  const at = {
    EDA1: north(1),
    EDA2: north(-2),
    EDAX: north(-12),
    EDDP: north(25),
  };
  const metars = { EDAX: "EDAX" + NEAR_REPORT, EDDP: "EDDP" + NEAR_REPORT };
  const asked = [];
  const o = {
    near: ["EDA1", "EDA2", "EDAX"],
    at,
    metars,
    asked,
    looked: [],
    filters: [],
  };
  const values = { "PLANE LATITUDE": 51.4, "PLANE LONGITUDE": 12.2 };
  const { w } = nearWeather(o, net, values);
  const route = {
    id: "r",
    points: [
      { aerodrome: true, ident: "EDDP" },
      { aerodrome: true, ident: "EDDP" },
    ],
  };
  await w.tick(1, route, 1, 1);
  assert.equal(net.bodies.length, 1);
  assert.deepEqual(keptIdents(w), ["EDDP", "EDAX"]);
  assert.equal(w.nearest({ lat: 51.4, lon: 12.2 }).ident, "EDAX");

  // The minute's lookup, as EDAX's METAR is gone meanwhile: EDAX kept,
  // as EDDP of the route, which it doesn't look up.
  delete metars.EDAX;
  metars.EDA2 = "EDA2" + NEAR_REPORT;
  w.keptAt -= 60000;
  await w.gather(1);
  assert.deepEqual(keptIdents(w), ["EDDP", "EDAX", "EDA2"]);
  assert.equal(w.nearest({ lat: 51.4, lon: 12.2 }).ident, "EDA2");
  assert.equal(w.nearest({ lat: north(-11)[0], lon: 12.2 }).ident, "EDAX");
  // Each station's latest METAR.
  metars.EDA2 = "EDA2 151220Z 05004KT CAVOK 06/M01 Q1027";
  w.keptAt -= 60000;
  await w.gather(1);
  assert.equal(w.nearest({ lat: 51.4, lon: 12.2 }).text, metars.EDA2);
  assert.deepEqual(keptIdents(w), ["EDDP", "EDAX", "EDA2"]);

  // Those not looked up again for 30 minutes go: not shown, even before
  // a lookup drops them, e.g. after a turnaround with the engines off.
  for (const k of w.kept) {
    if (k.ident !== "EDA2") {
      k.seen -= 1800000;
    }
  }
  assert.equal(w.nearest({ lat: north(-11)[0], lon: 12.2 }).ident, "EDA2");
  assert.equal(w.nearest({ lat: north(30)[0], lon: 12.2 }), null);
  w.keptAt -= 60000;
  await w.gather(1);
  assert.deepEqual(keptIdents(w), ["EDA2"]);

  // Beyond 30, the farthest from the aircraft go, EF01 and EF02, or
  // without its position, the oldest.
  const out = [];
  for (let i = 1; i <= 31; i++) {
    const ident = "EF" + String(i).padStart(2, "0");
    const [lat, lon] = north(i % 2 ? 32 - i : i - 32);
    w.places.set(ident, { lat, lon, name: "" });
    out.push({ ident, text: ident + NEAR_REPORT });
  }
  w.keep(out, 1);
  assert.equal(w.kept.length, 30);
  assert.ok(!keptIdents(w).includes("EF01"));
  assert.ok(!keptIdents(w).includes("EF02"));
  assert.ok(keptIdents(w).includes("EF31"));
  assert.ok(keptIdents(w).includes("EDA2"));
  Object.assign(values, { "PLANE LATITUDE": 0, "PLANE LONGITUDE": 0 });
  for (const k of w.kept) {
    k.seen -= k.ident === "EF29" ? 2000 : 1000;
  }
  w.places.set("EF40", { lat: 60, lon: 12.2, name: "" });
  w.keep([{ ident: "EF40", text: "EF40" + NEAR_REPORT }], 1);
  assert.equal(w.kept.length, 30);
  assert.ok(!keptIdents(w).includes("EF29"));
  assert.ok(keptIdents(w).includes("EF40"));
  // Of another flight, none kept.
  w.keep([{ ident: "EF40", text: "EF40 again" }], 2);
  assert.notEqual(w.kept.find((k) => k.ident === "EF40").text, "EF40 again");
});

test("SimWeather: the nearest METAR's lookup and a hand-over wait for each other, neither keeping its METARs into the next flight", async () => {
  const net = {};
  answering(net, 204);
  const asked = [];
  const o = {
    near: ["EDAX"],
    at: { EDDP: north(25), EDAX: north(-12) },
    metars: { EDDP: "EDDP" + NEAR_REPORT, EDAX: "EDAX" + NEAR_REPORT },
    asked,
    looked: [],
    filters: [],
  };
  const { w } = nearWeather(o, net);
  const route = {
    id: "r",
    points: [
      { aerodrome: true, ident: "EDDP" },
      { aerodrome: true, ident: "EDDP" },
    ],
  };
  const handOver = w.tick(1, route, 1, 1);
  // Not while the hand-over runs, which keeps them.
  assert.equal(w.gather(1), null);
  await handOver;
  assert.equal(net.bodies.length, 1);
  assert.deepEqual(keptIdents(w), ["EDDP", "EDAX"]);
  // Looked up a moment ago, by the hand-over: none of its own yet.
  assert.equal(w.gather(1), null);

  // A minute later its own, which a hand-over waits for.
  w.keptAt -= 60000;
  asked.length = 0;
  const gathered = w.gather(1);
  const r2 = Object.assign({}, route, { id: "r2" });
  assert.equal(w.tick(1, r2, 1, 1), null);
  await gathered;
  assert.deepEqual(asked, ["EDAX"]);
  assert.equal(net.bodies.length, 1);
  await w.tick(1, r2, 1, 1);
  assert.equal(net.bodies.length, 2);

  // The next flight begins as a hand-over of the last runs: the next
  // starts once it is done, so that it writes nothing of the last into
  // the next.
  const late = w.tick(1, Object.assign({}, route, { id: "r3" }), 1, 1);
  assert.equal(w.gather(2), null);
  assert.equal(w.flight, 1);
  assert.deepEqual(keptIdents(w), ["EDDP", "EDAX"]);
  await late;
  assert.equal(net.bodies.length, 3);
  assert.equal(w.flight, 1);
  o.looked.length = 0;
  asked.length = 0;
  await w.gather(2);
  assert.equal(w.flight, 2);
  assert.deepEqual(keptIdents(w), ["EDAX"]);
  assert.deepEqual(asked, ["EDAX"]);
  assert.ok(o.looked.some((l) => l.includes("EDAX")));
  // As does a lookup of the last.
  const lookup = w.gather(3);
  assert.equal(w.gather(4), null);
  assert.equal(w.flight, 3);
  await lookup;
  assert.equal(w.flight, 3);
  delete o.metars.EDAX;
  await w.gather(4);
  assert.equal(w.flight, 4);
  assert.deepEqual(keptIdents(w), []);
  // A lookup's METARs of another flight, should one end late, aren't
  // kept.
  w.places.set("EDAX", { lat: 51.2, lon: 12.2, name: "" });
  w.keep([{ ident: "EDAX", text: "EDAX" + NEAR_REPORT }], 3);
  assert.deepEqual(keptIdents(w), []);
});

test("SimWeather: the nearest METAR's lookup ends with its round, NEAREST_ROUND_MS", async () => {
  const clock = { t: 1e12 };
  const { SimWeather } = app(
    {},
    ["SimWeather"],
    {
      Date: class extends Date {
        static now() {
          return clock.t;
        }
      },
    },
    ICAO,
  );
  const near = [];
  const at = {};
  for (let i = 1; i <= 10; i++) {
    const code = "ED" + String(i).padStart(2, "0");
    near.push(code);
    at[code] = north(i);
  }
  const asked = [];
  const o = { near, at, metars: {}, asked, looked: [], filters: [] };
  const loader = valueLoader(o);
  // Each lookup takes 6 s, none has a METAR.
  const getMetar = loader.getMetar;
  loader.getMetar = (code) => {
    clock.t += 6000;
    return getMetar(code);
  };
  const w = new SimWeather(() => loader);
  const started = clock.t;
  await w.gather(1);
  assert.deepEqual(asked, ["ED01", "ED02", "ED03", "ED04"]);
  assert.equal(clock.t - started, 24000);
  assert.equal(w.running, null);
});

test("SimWeather: the nearest METAR's lookup never fails, also without a loader, then again a minute later, or one that can't search, logged once, then again five minutes later", async () => {
  const { logged, console } = quietConsole();
  const { SimWeather } = app({}, ["SimWeather"], { console });
  // No loader: a minute later again, not with each tick.
  const lost = new SimWeather(() => {
    throw new Error("no loader");
  });
  await lost.gather(1);
  assert.equal(lost.running, null);
  assert.equal(lost.gather(1), null);
  assert.deepEqual(logged.error, [
    "[SkyDemonConnect] nearest METAR: no loader",
  ]);
  lost.keptAt -= 60000;
  await lost.gather(1);
  assert.equal(logged.error.length, 2);

  // A search that keeps failing: logged once, its lookups five minutes
  // apart, until it works again.
  logged.error.length = 0;
  let sessions = 0;
  let works = false;
  const w = new SimWeather(() => ({
    getMetar: () => Promise.resolve(undefined),
    startNearestSearchSession: () => {
      sessions++;
      return Promise.resolve({
        searchNearest: () =>
          works
            ? Promise.resolve({ added: [], removed: [] })
            : Promise.reject(new Error("search failed")),
      });
    },
  }));
  await w.gather(1);
  assert.deepEqual(plain(w.kept), []);
  assert.equal(logged.error.length, 1);
  assert.match(
    logged.error[0],
    /no airports nearby of the search for hard runways: search failed/,
  );
  w.keptAt -= 60000;
  assert.equal(w.gather(1), null);
  w.keptAt -= 240000;
  await w.gather(1);
  assert.equal(sessions, 2);
  assert.equal(logged.error.length, 1);
  works = true;
  w.keptAt -= 300000;
  await w.gather(1);
  assert.equal(sessions, 3);
  w.keptAt -= 60000;
  await w.gather(1);
  assert.equal(sessions, 3);
  // Failing again, after it worked: logged again.
  works = false;
  w.keptAt -= 60000;
  await w.gather(1);
  assert.equal(logged.error.length, 2);
});

test("SimWeather: no nearest METAR without the aircraft's position, also with stations kept near 0°/0°", () => {
  const { SimWeather } = app({}, ["SimWeather"]);
  const w = new SimWeather(() => ({}));
  w.forFlight(1);
  w.places.set("FZZZ", { lat: 0.1, lon: 0.1, name: "" });
  w.keep([{ ident: "FZZZ", text: "FZZZ" + NEAR_REPORT }], 1);
  assert.equal(w.nearest({ lat: 0.2, lon: 0.1 }).ident, "FZZZ");
  assert.equal(w.nearest({ lat: 0, lon: 0 }), null);
  assert.equal(w.nearest({ lat: NaN, lon: 0.1 }), null);
});
