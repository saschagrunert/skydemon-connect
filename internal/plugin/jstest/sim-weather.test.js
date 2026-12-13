// Unit tests of the EFB app's hand-over of the sim's METARs, for GDL90:
// see load.js.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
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

test("SimWeather: the route's aerodromes, then the nearest airports, each station once, as printable ASCII, posted with the header", async () => {
  const net = { posts: [] };
  net.fetch = (url, init) => {
    net.posts.push([url.replace(/\?nonce=[0-9a-f]{32}$/, ""), init]);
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
  assert.equal(url, "http://127.0.0.1:49080/weather");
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
  asked.length = 0;
  w.at -= 300000;
  await w.tick(1, Object.assign({}, ROUTE, { id: "r2" }), 1, 7);
  assert.equal(net.posts.length, 3);
  assert.equal(asked[2], "51.4 12.2 92600 50");
  // The sim's next flight goes at once.
  await w.tick(1, Object.assign({}, ROUTE, { id: "r2" }), 1, 8);
  assert.equal(net.posts.length, 4);
  assert.equal(JSON.parse(net.posts[3][1].body).simFlight, 8);
  // SkyDemonConnect dropped them all, e.g. as its session with MSFS
  // ended, of the same flight number: at once.
  await w.tick(2, Object.assign({}, ROUTE, { id: "r2" }), 1, 8);
  assert.equal(net.posts.length, 5);
  assert.equal(w.tick(2, Object.assign({}, ROUTE, { id: "r2" }), 1, 8), null);
  // Once not wanted, at once again as wanted.
  assert.equal(w.tick(0, ROUTE, 1, 8), null);
  await w.tick(2, Object.assign({}, ROUTE, { id: "r2" }), 1, 8);
  assert.equal(net.posts.length, 6);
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
});

/**
 * fetch answering status, with text, if given, noting each request's
 * body in net.bodies.
 */
function answering(net, status, text) {
  net.bodies = net.bodies || [];
  net.fetch = (url, init) => {
    net.bodies.push(JSON.parse(init.body));
    return Promise.resolve({
      ok: status >= 200 && status < 300,
      status,
      headers: { get: () => null },
      text: () =>
        Promise.resolve(text || (status === 503 ? "GDL90 is off" : "")),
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
 * airport of a code in o.failing fails to be looked up.
 */
function valueLoader(o) {
  const session = {
    setAirportFilter: (...a) => o.filters.push(["classes", ...a]),
    searchNearest: (lat, lon, m, max) =>
      Promise.resolve({
        added: o.near.splice(0).slice(0, max).reverse().map(icaoValue),
        removed: (o.removed || []).splice(0).map(icaoValue),
      }),
  };
  if (!o.noExtended) {
    session.setExtendedAirportFilters = (...a) => {
      if (o.extendedFails) {
        throw new Error("no such filter");
      }
      o.filters.push(["extended", ...a]);
    };
  }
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
      return Promise.resolve(p ? { lat: p[0], lon: p[1] } : null);
    },
    startNearestSearchSessionWithIcaoStructs: () => Promise.resolve(session),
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
  // of any approach, tower and length, private ones too, none closed.
  let hard = 0;
  for (const [name, bit] of Object.entries(SURFACES)) {
    if (name !== "Grass" && name !== "Paint") {
      hard |= 1 << bit;
    }
  }
  assert.deepEqual(filters, [
    ["extended", hard, 0x7fffffff, 3, 0],
    ["classes", false, (1 << 1) | (1 << 5)],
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
  }
  const failed = logged.error.filter((l) => l.includes("airport filter"));
  assert.equal(failed.length, 1, logged.error.join("\n"));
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
});

test("SimWeather: the METARs of a hand-over looked up for WEATHER_ROUND_MS at most, those that failed logged in one line", async () => {
  const net = {};
  answering(net, 204);
  const clock = { t: 1e12 };
  const { logged, console } = quietConsole();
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
  assert.deepEqual(
    logged.log.filter((l) => l.includes("no METAR")),
    ["[SkyDemonConnect] weather: no METAR of EC00, EC01, EC02: no weather"],
  );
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

test("SimWeather: a hand-over without a METAR, or answered but not by SkyDemonConnect, goes again a minute later", async () => {
  const net = {};
  answering(net, 204);
  const { logged, console } = quietConsole();
  const { SimWeather } = app(net, ["SimWeather"], { console });
  const asked = [];
  // None at all, e.g. as the sim's weather isn't loaded yet.
  const w = new SimWeather(() => loader([], asked));
  await w.tick(1, null, 1, 1);
  assert.equal(net.bodies.length, 0);
  assert.ok(
    logged.log.includes("[SkyDemonConnect] weather: no METAR of the sim's"),
  );
  assert.ok(w.retryAt - Date.now() > 59000 && w.retryAt - Date.now() <= 60000);
  assert.equal(w.tick(1, null, 1, 1), null);
  w.retryAt -= 60000;
  asked.length = 0;
  await w.tick(1, null, 1, 1);
  assert.deepEqual(asked, ["51.4 12.2 92600 50"]);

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
