// Unit tests of the EFB app's hand-over of the sim's METARs, for GDL90:
// see load.js.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { load, simVar, plain, quietConsole } = require("./load.js");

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

/**
 * The app's scope, of the names given, with the aircraft at 51.4° N
 * 12.2° E, the sim in a flight, and fetch net's.
 */
function app(net, names) {
  return load(
    "efb_ui/efb_apps/SkyDemonConnect/SkyDemonConnect.js",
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
      },
      EFB_API: { use: () => {} },
    },
    names,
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
    "search 1",
    "51.4 12.2 92600 10",
    "EDDP",
    "EDFAIL",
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
  assert.equal(asked[0], "51.4 12.2 92600 10");
  asked.length = 0;
  w.at -= 300000;
  await w.tick(1, Object.assign({}, ROUTE, { id: "r2" }), 1, 7);
  assert.equal(net.posts.length, 3);
  assert.equal(asked[0], "51.4 12.2 92600 10");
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
  // A new flight of the app's searches anew.
  asked.length = 0;
  await w.tick(1, null, 2, 8);
  assert.deepEqual(asked, ["search 1", "51.4 12.2 92600 10"]);
  // Nothing found: nothing posted.
  assert.equal(net.posts.length, 6);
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
  assert.deepEqual(asked, ["51.4 12.2 92600 10", "EDDP", "EDFAIL"]);
  assert.deepEqual(
    net.bodies.map((b) => b.metars.map((m) => m.ident)),
    [["EDDP"]],
  );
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
  }));
  await w.tick(1, route, 1, 1);
  assert.equal(asked.length, 40);
  assert.equal(net.bodies[0].metars.length, 40);
  assert.equal(net.bodies[0].metars[39].ident, "E039");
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
