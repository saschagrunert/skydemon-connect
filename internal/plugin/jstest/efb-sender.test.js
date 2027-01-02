// Unit tests of the EFB app's Sender as it asks SkyDemonConnect and sends
// the route to the avionics: its polls, the notices and forms, the points
// looked up, and when a route goes by itself, with Send or not at all.
// See load.js and efb-helpers.js.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { URL } = require("node:url");
const process = require("node:process");
const {
  load,
  simVar,
  plain,
  quietConsole,
  TOKEN,
  provenBy,
  queryEncoded,
  settle,
  escapeRe,
} = require("./load.js");
const {
  Subject,
  app,
  C172,
  sender,
  talking,
  response,
  simFac,
  AIRPORTS,
  ROUTE,
  routeSender,
  poll,
  pollGone,
  PLUGIN_HOLD_MS,
  away,
  noRoute,
  OFFERED,
  saying,
  UNREADABLE,
} = require("./efb-helpers.js");
const {
  NAV_ROUTE,
  cockpitSender,
  noRouteWith,
} = require("./efb-cockpit-helpers.js");

test("savedBefore: as the G1000 plugin's", () => {
  const { savedBefore } = app();
  assert.equal(savedBefore({ savedAt: 1000 }, 2000), true);
  assert.equal(savedBefore({ savedAt: 3000 }, 2000), false);
  assert.equal(savedBefore({ savedAt: 0 }, 2000), true);
});

/** Timers that fire when a test says: fire(ms) runs those of ms. */
function timers() {
  const pending = [];
  return {
    setTimeout: (fn, ms) => {
      pending.push({ fn, ms });
      return pending.length;
    },
    clearTimeout: (id) => {
      if (pending[id - 1]) {
        pending[id - 1].fn = null;
      }
    },
    fire: (ms) => {
      for (const t of pending) {
        if (t.ms === ms && t.fn) {
          const fn = t.fn;
          t.fn = null;
          fn();
        }
      }
    },
  };
}

test("fetchWithin: a request without an answer fails after 10 s, aborted", async () => {
  const clock = timers();
  const aborted = [];
  class AbortController {
    constructor() {
      this.signal = {};
    }
    abort() {
      aborted.push(true);
    }
  }
  const { fetchWithin, within } = app(
    {},
    {
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      AbortController,
      fetch: (url, options) => {
        assert.equal(options.cache, "no-store");
        assert.ok(options.signal);
        return new Promise(() => {});
      },
    },
  );
  const req = fetchWithin("http://127.0.0.1:49080/route");
  clock.fire(10000);
  await assert.rejects(req, /no answer in 10 s/);
  assert.equal(aborted.length, 1);

  // An answer in time is the answer, and its timer stopped.
  assert.equal(await within(Promise.resolve(7), 10000), 7);
  clock.fire(10000);
});

test("nearestFix: the points after two searches without an answer aren't looked for", async () => {
  // The sim's search never answers; its 10 s are up at once.
  const { nearestFix } = app(
    {},
    {
      setTimeout: (fn, ms) => (ms === 10000 ? setImmediate(fn) : null),
      clearTimeout: (t) => clearImmediate(t),
      msfssdk: {
        DisplayComponent: class {},
        Subject,
        FacilityRepository: { getRepository: () => ({}) },
        FacilitySearchType: { Intersection: "sW", Vor: "sV", Ndb: "sN" },
        FacilityType: { Intersection: "W", VOR: "V", NDB: "N" },
      },
    },
  );
  const hung = {
    startNearestSearchSession: () =>
      Promise.resolve({ searchNearest: () => new Promise(() => {}) }),
  };
  const look = { before: null, same: false, failed: 0, timeouts: 0 };
  const point = { lat: 50, lon: 7, type: "RadioAid" };
  for (let i = 0; i < 3; i++) {
    assert.equal(await nearestFix(hung, point, i, look), null);
  }
  assert.equal(look.timeouts, 2);
  assert.equal(look.failed, 3);
});

test("Sender: the live log and Load go with the route the page shows", async () => {
  const { s, values, old, fresh } = sender();
  s.details.set({ route: old, legs: null, plan: null });
  s.route = fresh;
  s.tick();
  assert.equal(s.live.get().routeId, "old");

  s.showCanLoad();
  assert.equal(s.canLoad.get(), false);
  s.loadNewest();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(values["PAYLOAD STATION WEIGHT:1"], undefined);

  s.details.set({ route: Object.assign({}, fresh), legs: null, plan: null });
  s.showCanLoad();
  assert.equal(s.canLoad.get(), true);
  s.loadNewest();
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(
    Math.abs(values["PAYLOAD STATION WEIGHT:1"] - 90 * 2.20462262) < 1e-9,
  );

  // In the air, no Load.
  values["SIM ON GROUND"] = 0;
  s.showCanLoad();
  assert.equal(s.canLoad.get(), false);
});

test("Sender: the pilot log's leg and the GPS's waypoints go to SkyDemonConnect in a flight", () => {
  const { s, values, old } = sender();
  // Not before a tick in a flight.
  assert.doesNotMatch(s.routeUrl(), /&leg=|&gps/);
  // Encoded as any value, e.g. an apostrophe as %27.
  Object.assign(values, { "GPS WP NEXT ID": "o'x ", "GPS WP PREV ID": 0 });
  const route = Object.assign({}, old, {
    points: [
      { lat: 0, lon: 0, ident: "AA" },
      { lat: 0, lon: 1, ident: "O'X" },
    ],
  });
  s.details.set({ route, legs: null, plan: null });
  s.tick();
  assert.match(
    s.routeUrl(),
    /&leg=on%20the%20first%20leg%2C%20to%20O%27X%2C%20until%20the%20takeoff&gpsPrev=&gpsNext=O%27X$/,
  );
  // Each cut short, the leg's note to LEG_NOTE_MAX.
  values["GPS WP NEXT ID"] = "X".repeat(20);
  s.tracker.note = "on the leg to " + "Y".repeat(400);
  s.tick();
  const url = new URL(s.routeUrl());
  assert.equal(url.searchParams.get("leg").length, 300);
  assert.equal(url.searchParams.get("gpsNext"), "X".repeat(12));
});

test("Sender: the departure's frequencies its set-up looked up go to SkyDemonConnect, for the log", () => {
  const { s } = sender();
  assert.doesNotMatch(s.routeUrl(), /&freqs=/);
  s.setup.freqs =
    "EDDM's frequencies in the sim: Clearance DELIVERY 121.730, Ground APRON 121.705";
  const url = new URL(s.routeUrl());
  assert.equal(url.searchParams.get("freqs"), s.setup.freqs);
  s.setup.reset();
  assert.doesNotMatch(s.routeUrl(), /&freqs=/);
});

test("Sender: the route decided on in a flight goes to SkyDemonConnect, as the one it holds", () => {
  const { s } = sender();
  assert.doesNotMatch(s.routeUrl(), /&holds=/);
  s.decidedFor = "a/1";
  assert.equal(new URL(s.routeUrl()).searchParams.get("holds"), "a/1");
});

test("Sender: the tracker knows the route's points as the page and the avionics name them", () => {
  const { s, old } = sender();
  const route = Object.assign({}, old, {
    points: [
      { lat: 0, lon: 0.01, ident: "AA" },
      { lat: 0, lon: 1, name: "Somewhere" },
    ],
  });
  s.details.set({
    route,
    legs: { from: "AA", legs: [{ to: "USR01" }] },
    plan: null,
  });
  s.tick();
  assert.deepEqual(plain(s.tracker.names), ["AA", "USR01"]);
  assert.match(s.tracker.note, /^on the first leg, to USR01,/);
  s.details.set({ route, legs: null, plan: null });
  s.tick();
  assert.equal(s.tracker.names, null);
});

test("Sender: the tracker counts from and to the elevations the page plans with", () => {
  const { s, old } = sender();
  const legs = { from: "AA", legs: [{ to: "BB" }], fromFt: 300, toFt: 400 };
  s.details.set({ route: old, legs, plan: null });
  const { tracker } = s;
  const tick = tracker.tick.bind(tracker);
  let fields = null;
  tracker.tick = (route, names, look, ends) => {
    fields = ends;
    return tick(route, names, look, ends);
  };
  s.tick();
  assert.deepEqual([fields.fromFt, fields.toFt], [300, 400]);
});

test("Sender: the nearest METAR goes with the live line each tick, looked up by the weather's, none before the engines run", () => {
  const { s, values } = sender();
  const gathered = [];
  const at = [];
  s.weather.gather = (flight) => gathered.push(flight);
  s.weather.nearest = (p) => {
    at.push([p.lat, p.lon]);
    return { ident: "EDJA", name: "", text: "EDJA 151150Z", m: 1852 };
  };
  s.tick();
  s.tick();
  assert.deepEqual(gathered, [s.flight, s.flight]);
  assert.deepEqual(at, [
    [0, 0.01],
    [0, 0.01],
  ]);
  assert.equal(s.live.get().metar.ident, "EDJA");

  // Before the engines run, as the live line: neither.
  values["ENG COMBUSTION:1"] = 0;
  s.tracker.reset();
  s.tick();
  assert.equal(s.live.get(), null);
  assert.equal(gathered.length, 2);
  assert.equal(at.length, 2);
});

test("routeNameOf: DEP-DEST where the sim has both airports, else the file's", () => {
  const { routeNameOf } = app();
  const dep = { icao: "A      EDDP " };
  const dest = { icao: "A      EDDF " };
  const route = {
    name: "Leipzig - Frankfurt",
    points: [{ aerodrome: true }, {}, { aerodrome: true }],
  };
  assert.equal(routeNameOf(route, [dep, null, dest]), "EDDP-EDDF");
  assert.equal(routeNameOf(route, [dep, null, null]), "Leipzig - Frankfurt");
  assert.equal(routeNameOf(route, null), "Leipzig - Frankfurt");
});

test("Sender: SkyDemonConnect's notices, each once, the oldest first, a warning until dismissed, told back by the next poll", async () => {
  const net = {};
  const shown = [];
  const values = Object.assign({}, C172, { "E:ZULU TIME": 3600 });
  const scope = app(values, { fetch: (...a) => net.fetch(...a) });
  const s = new scope.Sender(
    {},
    {
      addNotification: (n) => shown.push(n),
      deletePermanentNotification: () => {},
    },
  );
  s.away = false;
  let polled = 0;
  s.pollNow = () => polled++;
  const asked = [];
  let body = {
    reason: "",
    notices: [
      { id: 12, text: "SimBrief's new plan EDDK-EDLN waits", warning: false },
      { id: 11, text: "openAIP refused the API key", warning: true },
      { id: 0, text: "no ID" },
      { id: 13, text: "" },
      { id: 1.5, text: "not whole" },
      "x",
    ],
  };
  net.fetch = (url) => {
    asked.push(url);
    return Promise.resolve(response(body.points ? 200 : 404, body));
  };
  await s.pollOnce();
  const seen = () =>
    shown.map((n) => [n.description, n.style, n.type, n.title || ""]);
  assert.deepEqual(seen(), [
    ["openAIP refused the API key", "warning", "permanent", "SkyDemonConnect"],
    ["SimBrief's new plan EDDK-EDLN waits", "info", "temporary", ""],
  ]);
  assert.doesNotMatch(asked[0], /seen=/);
  // Told back at once.
  assert.equal(polled, 1);

  // The same again, as SkyDemonConnect hadn't heard yet: none again, and
  // the next poll tells the highest shown.
  await s.pollOnce();
  assert.equal(shown.length, 2);
  assert.equal(polled, 1);
  assert.match(asked[1], /&seen=12&nonce=/);

  // With a route too.
  body = {
    id: "r",
    name: "EDDK-EDLN",
    points: [
      { lat: 50.87, lon: 7.14 },
      { lat: 51.23, lon: 6.5 },
    ],
    notices: [
      { id: 14, text: "Updated to v1.1.0 (Releases).", warning: false },
    ],
  };
  await s.pollOnce();
  assert.deepEqual(seen()[2], [
    "Updated to v1.1.0 (Releases).",
    "info",
    "temporary",
    "",
  ]);
  assert.equal(s.notices.query(), "&seen=14");
});

test("Sender: a notice that can't be shown isn't tried again, nor told as shown, nor any after it", () => {
  const scope = app({});
  const s = new scope.Sender({}, null);
  assert.equal(s.notices.takeIn([{ id: 3, text: "x", warning: true }]), false);
  assert.equal(s.notices.query(), "");
  const tried = [];
  s.notices.notify = (text) => {
    tried.push(text);
    return text === "b" ? null : {};
  };
  const notices = [
    { id: 12, text: "c", warning: false },
    { id: 10, text: "a", warning: false },
    { id: 11, text: "b", warning: true },
  ];
  assert.equal(s.notices.takeIn(notices), true);
  assert.deepEqual(tried, ["a", "b", "c"]);
  assert.equal(s.notices.query(), "&seen=10");
  assert.equal(s.notices.takeIn(notices), false);
  assert.deepEqual(tried, ["a", "b", "c"]);
  assert.equal(s.notices.query(), "&seen=10");
});

test("Sender: no answer, an error and SkyDemonConnect's reason for no route", async () => {
  const net = {};
  const { s } = talking(net);
  net.fetch = () => Promise.reject(new TypeError("Failed to fetch"));
  // Less often only from the third in a row on, as it says so.
  for (const wait of [3000, 3000, 30000]) {
    assert.equal(await s.pollOnce(), wait);
  }
  assert.equal(
    s.status.get(),
    "SkyDemonConnect isn't answering: start it, and tick Start with MSFS",
  );
  net.fetch = () => Promise.resolve(response(500));
  assert.equal(await s.pollOnce(), 30000);
  assert.equal(
    s.status.get(),
    "SkyDemonConnect answers with an error: see SkyDemonConnect.log",
  );
  net.fetch = () =>
    Promise.resolve(
      response(404, {
        reason: "SkyDemon's Routes folder can't be read: see the log",
      }),
    );
  assert.equal(await s.pollOnce(), 3000);
  assert.equal(
    s.status.get(),
    "SkyDemonConnect: SkyDemon's Routes folder can't be read: see the log",
  );
  // An older SkyDemonConnect says no reason.
  net.fetch = () => Promise.resolve(response(404));
  await s.pollOnce();
  assert.equal(
    s.status.get(),
    "No SkyDemon route on this PC yet: save one in SkyDemon on the PC",
  );
});

test("Sender: installed, it takes routes only of the copy that installed it", async () => {
  const net = {};
  const { s } = talking(net, TOKEN);
  const reason = response(404, {
    reason: "SkyDemon's Routes folder not found",
  });
  const notOurs =
    "Another program or an older SkyDemonConnect answers: routes not taken";
  net.fetch = () => Promise.resolve(reason);
  for (const wait of [3000, 3000, 30000]) {
    assert.equal(await s.pollOnce(), wait);
  }
  assert.equal(s.status.get(), notOurs);
  net.fetch = provenBy("another copy's token!!!", reason);
  assert.equal(await s.pollOnce(), 30000);
  assert.equal(s.status.get(), notOurs);
  assert.equal(s.route, null);

  net.fetch = provenBy(TOKEN, reason);
  assert.equal(await s.pollOnce(), 3000);
  assert.equal(
    s.status.get(),
    "SkyDemonConnect: SkyDemon's Routes folder not found",
  );

  // Nor does it take another program's word that a page opened.
  s.files.id = "r";
  const opened = { ...response(200, ""), status: 204 };
  net.fetch = () => Promise.resolve(opened);
  await s.fileOnVatsim();
  assert.equal(
    s.fileStatus.get(),
    "VATSIM: not opened (another program or an older SkyDemonConnect answers)",
  );
  net.fetch = provenBy(TOKEN, opened);
  await s.planInSimBrief();
  assert.match(s.fileStatus.get(), /^SimBrief: opened in your usual browser/);
});

test("Sender: installed, its set-up's text of ' ( ) ! * and beyond ASCII is proven as the sim's browser engine sends it", async () => {
  const net = {};
  const { s } = talking(net, TOKEN);
  const state =
    "Cockpit set-up waits for the avionics' power (off!) * Zürich ✈ 𝄞";
  s.setup.state = state;
  const reason = response(404, {
    reason: "SkyDemon's Routes folder not found",
  });
  // Proven of the target as the engine sends it, see provenBy.
  const proven = provenBy(TOKEN, reason);
  const urls = [];
  net.fetch = (url, init) => {
    urls.push(url);
    return proven(url, init);
  };
  assert.equal(await s.pollOnce(), 3000);
  assert.equal(
    s.status.get(),
    "SkyDemonConnect: SkyDemon's Routes folder not found",
  );
  // Each value as RFC 3986 has it, which the engine leaves as it is.
  const u = new URL(urls[0]);
  assert.equal(u.href, urls[0]);
  assert.equal(u.searchParams.get("setup"), state);
  assert.match(
    urls[0],
    new RegExp("&setup=" + escapeRe(queryEncoded(state)) + "&"),
  );
});

test("Sender: an update says once to quit MSFS while it waits, to see the tray while refused, else to restart", async () => {
  for (const [installed, want] of [
    ["updating", "quit MSFS"],
    ["refused", "see its tray menu"],
    ["newer", "restart MSFS"],
  ]) {
    const net = {};
    const { s, notes } = talking(net);
    net.fetch = () =>
      Promise.resolve(
        Object.assign(response(404), {
          headers: {
            get: (name) =>
              name === "Skydemonconnect-Plugin" ? installed : null,
          },
        }),
      );
    await s.pollOnce();
    await s.pollOnce();
    assert.deepEqual(notes, [
      "SkyDemonConnect was updated: " + want + " to update its EFB app as well",
    ]);
  }
});

test("Sender: File on VATSIM says it opens right away, and why not", async () => {
  const net = {};
  const { s } = talking(net);
  s.files.id = "r";
  let answer;
  net.fetch = () =>
    new Promise((resolve) => {
      answer = resolve;
    });
  const filing = s.fileOnVatsim();
  assert.equal(s.fileStatus.get(), "VATSIM: opening on the PC…");
  assert.equal(s.fileMark.get(), "busy");
  answer(response(404, "no route saved yet"));
  await filing;
  assert.equal(s.fileStatus.get(), "VATSIM: not opened (no route saved yet)");
  assert.equal(s.fileMark.get(), "warn");

  net.fetch = () => Promise.reject(new TypeError("Failed to fetch"));
  await s.fileOnVatsim();
  assert.equal(
    s.fileStatus.get(),
    "VATSIM: not opened (SkyDemonConnect didn't answer)",
  );
});

test("Sender: Plan in SimBrief asks for SimBrief's page as File on VATSIM does", async () => {
  const net = {};
  const { s } = talking(net);
  s.files.id = "r";
  const asked = [];
  // SkyDemonConnect answers 204, which fetch counts as ok.
  let answer = { ...response(200, ""), status: 204 };
  net.fetch = (url, init) => {
    // Each with a nonce of its own: see the proof's tests.
    asked.push([
      url.replace(/nonce=[0-9a-f]{32}$/, "nonce=N"),
      init.method,
      init.headers,
    ]);
    return Promise.resolve(answer);
  };
  await s.planInSimBrief();
  assert.deepEqual(plain(asked), [
    [
      "http://127.0.0.1:49080/simbrief?nonce=N",
      "POST",
      { "Skydemonconnect-File": "1" },
    ],
  ]);
  assert.match(
    s.fileStatus.get(),
    /^SimBrief: opened in your usual browser at \d\d:\d\dZ; sign in there, check the plan and press Generate$/,
  );

  // VATSIM's goes to its own URL, and says it is VATSIM's.
  await s.fileOnVatsim();
  assert.equal(asked[1][0], "http://127.0.0.1:49080/vatsim?nonce=N");
  assert.match(
    s.fileStatus.get(),
    /^VATSIM: opened in your usual browser at \d\d:\d\dZ; log in there, check the plan and file it$/,
  );
  assert.equal(s.fileMark.get(), "ok");

  // So does Navigraph Charts.
  await s.openInCharts();
  assert.equal(asked[2][0], "http://127.0.0.1:49080/charts?nonce=N");
  assert.match(
    s.fileStatus.get(),
    /^Navigraph Charts: opened in your usual browser at \d\d:\d\dZ; sign in there to see the route$/,
  );

  answer = response(429, "just opened");
  await s.planInSimBrief();
  assert.equal(
    s.fileStatus.get(),
    "SimBrief: opened a moment ago on the PC; if it didn't come up, try" +
      " again in a few seconds",
  );
  assert.equal(s.fileMark.get(), "ok");
  answer = response(429, "being opened");
  await s.planInSimBrief();
  assert.equal(
    s.fileStatus.get(),
    "SimBrief: being opened in your usual browser",
  );
  assert.equal(s.fileMark.get(), "busy");
  // Any other 429 says why itself, e.g. opened too often in an hour.
  answer = response(429, "opened too often in the last hour: try again later");
  await s.planInSimBrief();
  assert.equal(
    s.fileStatus.get(),
    "SimBrief: not opened (opened too often in the last hour: try again later)",
  );
  answer = response(500, "no browser opened");
  await s.planInSimBrief();
  assert.equal(s.fileStatus.get(), "SimBrief: not opened (no browser opened)");

  // A result for a route since replaced says nothing.
  let late;
  net.fetch = () =>
    new Promise((resolve) => {
      late = resolve;
    });
  const planning = s.planInSimBrief();
  s.files.id = "other";
  s.fileStatus.set("");
  late(response(200, ""));
  await planning;
  assert.equal(s.fileStatus.get(), "");
});

test("Sender: of a file of several, VATSIM's form and SimBrief's page open with the route picked, else with the one handed out", async () => {
  const net = {};
  const { s } = talking(net);
  const asked = [];
  net.fetch = (url) => {
    asked.push(url.replace(/nonce=[0-9a-f]{32}$/, "nonce=N"));
    return Promise.resolve({ ...response(200, ""), status: 204 });
  };
  // The server sends the revision of the save with its routes, none
  // with a file of one.
  const of = (number, formRoutes, formRevision = "first") =>
    Object.assign({}, ROUTE, {
      id: "r" + number,
      routeNumber: number,
      routeCount: 3,
      formRoutes,
      formRevision,
    });
  const three = [
    { number: 1, name: "EDMK-EDNV" },
    { number: 2, name: "EDNV-EDMK" },
    { number: 3, name: "EDMK-EDMK" },
  ];

  // The one handed out, picked by none: with its number and the save's
  // revision all the same, so that a landing between the polls doesn't
  // open another.
  s.files.takeIn(of(1, three));
  assert.deepEqual(plain(s.fileRoutes.get()), three);
  assert.equal(s.filePicked.get(), 1);
  await s.planInSimBrief();
  assert.equal(
    asked.at(-1),
    "http://127.0.0.1:49080/simbrief?route=1&revision=first&nonce=N",
  );
  // Named also so, as the file has several.
  assert.match(s.fileStatus.get(), /^SimBrief, route 1: opened/);

  // The second picked: with its number, said so, also on VATSIM's.
  s.pickFileRoute(2);
  assert.equal(s.filePicked.get(), 2);
  await s.planInSimBrief();
  assert.equal(
    asked.at(-1),
    "http://127.0.0.1:49080/simbrief?route=2&revision=first&nonce=N",
  );
  assert.match(
    s.fileStatus.get(),
    /^SimBrief, route 2: opened in your usual browser/,
  );
  await s.fileOnVatsim();
  assert.equal(
    asked.at(-1),
    "http://127.0.0.1:49080/vatsim?route=2&revision=first&nonce=N",
  );
  assert.match(s.fileStatus.get(), /^VATSIM, route 2: opened/);

  // One the file hasn't: nothing picked.
  s.pickFileRoute(4);
  assert.equal(s.filePicked.get(), 2);

  // Picked, it stays as another is handed out, e.g. after a landing.
  s.files.takeIn(of(2, three));
  s.files.takeIn(of(3, three));
  assert.equal(s.filePicked.get(), 2);

  // The file saved anew: none picked, the route handed out again.
  s.files.takeIn(of(3, three, "second"));
  assert.equal(s.filePicked.get(), 3);
  await s.planInSimBrief();
  assert.equal(
    asked.at(-1),
    "http://127.0.0.1:49080/simbrief?route=3&revision=second&nonce=N",
  );

  // The route handed out tapped picks none: they follow it, also once
  // another is handed out.
  s.pickFileRoute(3);
  assert.equal(s.filePicked.get(), 3);
  await s.fileOnVatsim();
  assert.equal(
    asked.at(-1),
    "http://127.0.0.1:49080/vatsim?route=3&revision=second&nonce=N",
  );
  s.files.takeIn(of(1, three, "second"));
  assert.equal(s.filePicked.get(), 1);
  s.pickFileRoute(2);

  // Gone from the file, the one handed out again.
  s.files.takeIn(of(3, [three[0], three[2]], "second"));
  assert.equal(s.filePicked.get(), 3);
  await s.planInSimBrief();
  assert.equal(
    asked.at(-1),
    "http://127.0.0.1:49080/simbrief?route=3&revision=second&nonce=N",
  );

  // Of a file of one, an older SkyDemonConnect's without, or a list that
  // isn't one, of numbers that aren't routes', each once: no routes to
  // pick.
  for (const formRoutes of [
    undefined,
    null,
    "1,2",
    [{ number: 1, name: "A" }],
    [
      { number: 1, name: "A" },
      { number: 1, name: "B" },
    ],
    [{ number: 0 }, { number: 1.5 }, { number: 1000 }, null, { number: "2" }],
    [
      { number: 1, name: "A" },
      { number: 1000, name: "B" },
    ],
  ]) {
    s.files.takeIn(of(1, formRoutes));
    assert.deepEqual(plain(s.fileRoutes.get()), [], JSON.stringify(formRoutes));
    assert.equal(s.filePicked.get(), 0);
  }
  s.pickFileRoute(1);
  await s.planInSimBrief();
  assert.equal(asked.at(-1), "http://127.0.0.1:49080/simbrief?nonce=N");
  // Without naming a route.
  assert.match(s.fileStatus.get(), /^SimBrief: opened/);

  // Up to MAX_ROUTE.
  s.files.takeIn(
    of(1, [
      { number: 999, name: "A" },
      { number: 1, name: "B" },
    ]),
  );
  assert.deepEqual(
    plain(s.fileRoutes.get()).map((r) => r.number),
    [999, 1],
  );

  // A name that isn't text is none.
  s.files.takeIn(
    of(1, [
      { number: 1, name: 5 },
      { number: 2, name: "B" },
    ]),
  );
  assert.deepEqual(plain(s.fileRoutes.get()), [
    { number: 1, name: "" },
    { number: 2, name: "B" },
  ]);

  // Without a route, none.
  s.files.takeIn(null);
  assert.deepEqual(plain(s.fileRoutes.get()), []);
  assert.equal(s.filePicked.get(), 0);
});

test("Sender: a route picked that SkyDemonConnect refuses is named once, not again in its reason", async () => {
  const net = {};
  const { s } = talking(net);
  const three = [
    { number: 1, name: "EDMK-EDNV" },
    { number: 2, name: "EDNV-EDMK" },
    { number: 3, name: "EDMK-EDMK" },
  ];
  s.files.takeIn(
    Object.assign({}, ROUTE, {
      routeNumber: 1,
      routeCount: 3,
      formRoutes: three,
      formRevision: "first",
    }),
  );
  s.pickFileRoute(2);
  net.fetch = () =>
    Promise.resolve(
      response(
        422,
        "route 2: the route has too many points for SimBrief's dispatch page",
      ),
    );
  await s.planInSimBrief();
  assert.equal(
    s.fileStatus.get(),
    "SimBrief, route 2: not opened (the route has too many points for SimBrief's dispatch page)",
  );
  s.pickFileRoute(3);
  net.fetch = () =>
    Promise.resolve(
      response(404, "route 3: not in the file saved last, of 2 routes"),
    );
  await s.fileOnVatsim();
  assert.equal(
    s.fileStatus.get(),
    "VATSIM, route 3: not opened (not in the file saved last, of 2 routes)",
  );
  net.fetch = () =>
    Promise.resolve(response(404, "route 3 of 3: can't be read: see the log"));
  await s.fileOnVatsim();
  assert.equal(
    s.fileStatus.get(),
    "VATSIM, route 3: not opened (can't be read: see the log)",
  );
  // Another route's, or a text that only starts alike, as it is.
  net.fetch = () =>
    Promise.resolve(response(404, "route 33: not in the file saved last"));
  await s.fileOnVatsim();
  assert.equal(
    s.fileStatus.get(),
    "VATSIM, route 3: not opened (route 33: not in the file saved last)",
  );
});

test("Sender: a new save of route 2 clears its status and takes a new request while the old one waits", async () => {
  const net = {};
  const { s } = talking(net);
  const asked = [];
  const answers = [];
  net.fetch = (url) => {
    asked.push(url.replace(/nonce=[0-9a-f]{32}$/, "nonce=N"));
    return new Promise((resolve) => answers.push(resolve));
  };
  const take = (formRevision, name) =>
    s.files.takeIn({
      ...ROUTE,
      routeNumber: 1,
      routeCount: 2,
      formRevision,
      formRoutes: [
        { number: 1, name: "EDAA-EDBB" },
        { number: 2, name },
      ],
    });

  take("first", "EDBB-EDCC");
  const current = s.fileOnVatsim();
  answers[0]({ ...response(200, ""), status: 204 });
  await current;
  s.pickFileRoute(2);
  const old = s.planInSimBrief();
  assert.match(s.fileStatus.get(), /^SimBrief, route 2: opening/);

  // The served ID and even the save time can be identical.
  take("next", "EDBB-EDDD");
  assert.equal(s.fileStatus.get(), "");
  assert.equal(s.filePicked.get(), 1);
  s.pickFileRoute(2);
  const fresh = s.planInSimBrief();
  assert.notEqual(fresh, old);
  assert.equal(s.planInSimBrief(), fresh);
  assert.deepEqual(asked, [
    "http://127.0.0.1:49080/vatsim?route=1&revision=first&nonce=N",
    "http://127.0.0.1:49080/simbrief?route=2&revision=first&nonce=N",
    "http://127.0.0.1:49080/simbrief?route=2&revision=next&nonce=N",
  ]);
  answers[2]({ ...response(200, ""), status: 204 });
  await fresh;
  const status = s.fileStatus.get();
  assert.match(status, /^SimBrief, route 2: opened/);
  answers[1](response(409, "the route file changed, pick the route again"));
  await old;
  assert.equal(s.fileStatus.get(), status);
  take("third", "EDBB-EDDD");
  assert.equal(s.fileStatus.get(), "");
});

test("Sender: a tap for another form, or another route, asks while one asks; the same one doesn't", async () => {
  const net = {};
  const { s } = talking(net);
  const asked = [];
  const answers = [];
  net.fetch = (url) => {
    asked.push(url.replace(/nonce=[0-9a-f]{32}$/, "nonce=N"));
    return new Promise((resolve) => answers.push(resolve));
  };
  s.files.takeIn(
    Object.assign({}, ROUTE, {
      routeNumber: 1,
      routeCount: 2,
      formRevision: "rev",
      formRoutes: [
        { number: 1, name: "A" },
        { number: 2, name: "B" },
      ],
    }),
  );
  const planning = s.planInSimBrief();
  assert.equal(s.planInSimBrief(), planning);
  const filing = s.fileOnVatsim();
  s.pickFileRoute(2);
  const second = s.planInSimBrief();
  assert.notEqual(second, planning);
  assert.equal(s.planInSimBrief(), second);
  assert.deepEqual(asked, [
    "http://127.0.0.1:49080/simbrief?route=1&revision=rev&nonce=N",
    "http://127.0.0.1:49080/vatsim?route=1&revision=rev&nonce=N",
    "http://127.0.0.1:49080/simbrief?route=2&revision=rev&nonce=N",
  ]);
  for (const answer of answers) {
    answer({ ...response(200, ""), status: 204 });
  }
  await Promise.all([planning, filing, second]);
});

test("Sender: Use this route has SkyDemonConnect hand out the route picked, asked for at once, or says why not", async () => {
  const net = {};
  const { s } = talking(net);
  const asked = [];
  let polled = 0;
  s.pollNow = () => polled++;
  let answer = () => Promise.resolve({ ...response(200, ""), status: 204 });
  net.fetch = (url, init) => {
    asked.push([
      init.method,
      init.headers["Skydemonconnect-File"],
      url.replace(/nonce=[0-9a-f]{32}$/, "nonce=N"),
    ]);
    return answer();
  };
  const of = (number, more) =>
    Object.assign(
      {},
      ROUTE,
      {
        id: "r" + number,
        routeNumber: number,
        routeCount: 3,
        formRoutes: [1, 2, 3].map((n) => ({ number: n, name: "" })),
        formRevision: "rev",
      },
      more,
    );
  s.files.takeIn(of(1));

  // The one handed out picked: nothing to ask.
  assert.equal(s.canUse.get(), false);
  await s.useFileRoute();
  assert.deepEqual(asked, []);

  // Another: a POST, once for two taps. Once the next answer has it, it
  // is picked no longer, so that the forms follow the one handed out.
  s.pickFileRoute(3);
  assert.equal(s.canUse.get(), true);
  const using = s.useFileRoute();
  assert.equal(s.useFileRoute(), using);
  await using;
  assert.deepEqual(asked, [
    [
      "POST",
      "1",
      "http://127.0.0.1:49080/pick-route?route=3&revision=rev&nonce=N",
    ],
  ]);
  assert.equal(s.fileStatus.get(), "");
  assert.equal(polled, 1);
  s.files.takeIn(of(3, { picked: true }));
  assert.equal(s.filePicked.get(), 3);
  assert.equal(s.canUse.get(), false);
  s.files.takeIn(of(1));
  assert.equal(s.filePicked.get(), 1);

  // Refused, or without an answer: why, the route still to be had.
  for (const [say, why] of [
    [
      () =>
        Promise.resolve(
          response(409, "the route file changed, pick the route again"),
        ),
      "the route file changed, pick the route again",
    ],
    [
      () => Promise.resolve(response(404, "route 2 of 3: can't be read")),
      "can't be read",
    ],
    [
      () => Promise.reject(new TypeError("Failed to fetch")),
      "SkyDemonConnect didn't answer",
    ],
  ]) {
    answer = say;
    s.pickFileRoute(2);
    await s.useFileRoute();
    assert.equal(s.fileStatus.get(), "Route 2: not handed out (" + why + ")");
    assert.equal(s.fileMark.get(), "warn");
    assert.equal(s.canUse.get(), true);
    assert.equal(s.filePicked.get(), 2);
  }
  assert.equal(polled, 4);

  // The answer with it before the POST's, or that one lost: handed out,
  // nothing to say, and picked no longer either.
  for (const say of [
    () => Promise.resolve({ ...response(200, ""), status: 204 }),
    () => Promise.reject(new TypeError("Failed to fetch")),
  ]) {
    s.files.takeIn(of(1));
    s.pickFileRoute(2);
    answer = () => {
      s.files.takeIn(of(2, { picked: true }));
      return say();
    };
    await s.useFileRoute();
    assert.equal(s.fileStatus.get(), "");
    s.files.takeIn(of(3));
    assert.equal(s.filePicked.get(), 3);
    assert.equal(s.canUse.get(), false);
  }

  // The file saved again: why, also once the next answer has the new
  // save, before the POST's or after it, until the one after.
  const why =
    "Route 2: not handed out (the route file changed, pick the route again)";
  const refused = () =>
    Promise.resolve(
      response(409, "the route file changed, pick the route again"),
    );
  s.files.takeIn(of(1));
  s.pickFileRoute(2);
  answer = refused;
  await s.useFileRoute();
  s.files.takeIn(of(1, { formRevision: "new" }));
  assert.equal(s.fileStatus.get(), why);
  assert.equal(s.filePicked.get(), 1);
  s.files.takeIn(of(1, { formRevision: "newer" }));
  assert.equal(s.fileStatus.get(), "");

  s.pickFileRoute(2);
  answer = () => {
    s.files.takeIn(of(1, { formRevision: "newest" }));
    return refused();
  };
  await s.useFileRoute();
  assert.equal(s.fileStatus.get(), why);
  s.files.takeIn(of(1));
  assert.equal(s.fileStatus.get(), "");
});

test("Sender: what sending says, by the route's name and in plain words", async () => {
  const net = {};
  const { s, notes } = talking(net);
  const route = {
    id: "r",
    name: "<file>",
    points: [
      { lat: 0, lon: 0 },
      { lat: 0, lon: 1 },
    ],
  };
  s.route = route;
  // No route manager: the EFB's own words.
  await s.send(route);
  assert.equal(s.status.get(), "Not sent (this sim's EFB can't send routes)");
  assert.deepEqual(notes, [
    "<file> not sent (this sim's EFB can't send routes)",
  ]);
});

/**
 * The app's scope with the sim's global GameState, the state the one of
 * box, and fetch net.fetch: the framework has no GameState of its own.
 */
function gameApp(box, net) {
  const values = Object.assign({}, C172, {
    "SIM ON GROUND": 1,
    "ENG COMBUSTION:1": 1,
    "NUMBER OF ENGINES": 1,
  });
  return load(
    "efb_ui/efb_apps/SkyDemonConnect/SkyDemonConnect.js",
    {
      console: quietConsole().console,
      SimVar: simVar(values),
      GameState: { mainmenu: 0, loading: 1, briefing: 2, ingame: 3 },
      fetch: (...a) => net.fetch(...a),
      msfssdk: {
        DisplayComponent: class {},
        Subject,
        FacilityLoader: class {},
        FacilityRepository: { getRepository: () => ({}) },
        GameStateProvider: { get: () => ({ get: () => box.state }) },
      },
      EFB_API: { use: () => {} },
    },
    ["inFlight", "Sender"],
  );
}

test("Sender: notices of an answer that came as the flight was left are neither shown nor told back", async () => {
  const box = { state: 3 };
  const net = {};
  const scope = gameApp(box, net);
  const shown = [];
  const s = new scope.Sender(
    {},
    {
      addNotification: (n) => shown.push(n.description),
      deletePermanentNotification: () => {},
    },
  );
  s.away = false;
  let polled = 0;
  s.pollNow = () => polled++;
  const asked = [];
  net.fetch = (url) => {
    asked.push(url);
    // MSFS's menu meanwhile.
    box.state = 0;
    return Promise.resolve({
      ok: false,
      status: 404,
      headers: { get: () => null },
      text: () =>
        Promise.resolve(
          JSON.stringify({
            reason: "",
            notices: [{ id: 5, text: "Updated", warning: false }],
          }),
        ),
    });
  };
  await s.pollOnce();
  assert.equal(asked.length, 1);
  assert.deepEqual(shown, []);
  assert.equal(polled, 0);
  assert.equal(s.notices.query(), "");
});

test("inFlight: by the sim's global GameState, the menus, loading and briefing away", () => {
  const box = { state: 0 };
  const scope = gameApp(box, {});
  for (const [state, flying] of [
    [0, false],
    [1, false],
    [2, false],
    [3, true],
    // None, as where the EFB's page has none, or another: still flying.
    [undefined, true],
    [7, true],
  ]) {
    box.state = state;
    assert.equal(scope.inFlight(), flying, String(state));
  }
});

test("Sender: loading starts the log over, a state of none doesn't", async () => {
  const box = { state: 3 };
  const net = {};
  const scope = gameApp(box, net);
  const s = new scope.Sender({}, null);
  let resets = 0;
  const reset = s.tracker.reset.bind(s.tracker);
  s.tracker.reset = () => {
    resets++;
    reset();
  };
  s.tick();
  assert.equal(resets, 1);
  box.state = undefined;
  s.tick();
  box.state = 3;
  s.tick();
  assert.equal(resets, 1);
  box.state = 1;
  s.tick();
  box.state = 3;
  s.tick();
  assert.equal(resets, 2);

  // pollOnce's: away while loading, asking again in a flight, also one
  // whose page says no state at all.
  s.away = false;
  box.state = 1;
  assert.equal(await s.pollOnce(), 3000);
  assert.equal(s.away, true);
  assert.equal(s.status.get(), "Waiting for the flight to start");
  s.away = false;
  box.state = undefined;
  let asked = 0;
  net.fetch = () => {
    asked++;
    return Promise.resolve(response(404, { reason: "" }));
  };
  await s.pollOnce();
  assert.equal(asked, 1);
});

test("Sender: a route at its start goes to the avionics by itself, once, as the EFB sends it", async () => {
  const box = { route: ROUTE };
  const { s, notes } = routeSender(box);
  assert.equal(await poll(s), 3000);
  assert.equal(box.sent.length, 1);
  const r = box.sent[0];
  assert.deepEqual(plain(r.departureAirport), { id: "EDAA" });
  assert.deepEqual(plain(r.destinationAirport), { id: "EDBB" });
  assert.deepEqual(
    plain(r.enroute.map((leg) => [leg.hasLatLon, leg.name, leg.lon])),
    [[true, "VRP01", 7.5]],
  );
  assert.equal(s.status.get(), "Handed to the avionics at 01:00Z");
  assert.equal(s.sent.get(), true);
  assert.deepEqual(notes, ["EDAA-EDBB handed to the avionics"]);
  // The page shows it, with its loads.
  const d = s.details.get();
  assert.equal(d.route.id, "r");
  assert.equal(d.legs.legs[0].to, "VRP01");
  assert.deepEqual(plain(d.plan.stations.map((st) => [st.index, st.kg])), [
    [1, 80],
  ]);
  assert.equal(s.canLoad.get(), true);

  // Asked again: not sent again.
  await poll(s);
  assert.equal(box.sent.length, 1);
});

test("Sender: a send by itself says so, and Send meanwhile sends nothing more", async () => {
  let release;
  const box = {
    route: ROUTE,
    sendHeld: new Promise((resolve) => {
      release = resolve;
    }),
  };
  const { s, notes, logged } = routeSender(box);
  await poll(s);
  assert.equal(s.status.get(), "Sending to the avionics…");
  // Asked again meanwhile: still sending.
  await poll(s);
  assert.equal(s.status.get(), "Sending to the avionics…");
  s.sendNewest();
  await settle();
  release();
  await settle();
  assert.equal(box.sent.length, 1);
  assert.equal(s.status.get(), "Handed to the avionics at 01:00Z");
  assert.deepEqual(notes, ["EDAA-EDBB handed to the avionics"]);
  assert.match(
    logged.log.join("\n"),
    /Aa - Bb is being sent already, now as the pilot's/,
  );
  // Done: Send sends it again.
  s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 2);
});

test("Sender: Send during a send by itself makes it the pilot's, sent also away from the start", async () => {
  let found;
  const box = {
    route: ROUTE,
    held: new Promise((resolve) => {
      found = resolve;
    }),
  };
  const { s, notes, values } = routeSender(box);
  await poll(s);
  assert.equal(s.status.get(), "Sending to the avionics…");
  s.sendNewest();
  // The aircraft leaves its start before the lookup is done: by itself
  // it wouldn't go, as the pilot's it does.
  values["PLANE LONGITUDE"] = 6;
  found();
  await settle();
  assert.equal(box.sent.length, 1);
  assert.equal(s.status.get(), "Handed to the avionics at 01:00Z");
  assert.deepEqual(notes, ["EDAA-EDBB handed to the avionics"]);
});

test("Sender: Send during a lookup by itself that then fails looks up again at once", async () => {
  let fail;
  const box = {
    route: ROUTE,
    held: new Promise((resolve, reject) => {
      fail = reject;
    }),
  };
  const { s, notes } = routeSender(box);
  await poll(s);
  assert.equal(s.status.get(), "Sending to the avionics…");
  s.sendNewest();
  // The lookup by itself fails, e.g. while the sim still loads, once the
  // send became the pilot's: looked up again, as the pilot's, and sent.
  delete box.held;
  fail(new Error("no answer in 60 s"));
  await settle();
  assert.equal(box.sent.length, 1);
  assert.equal(s.status.get(), "Handed to the avionics at 01:00Z");
  assert.deepEqual(notes, ["EDAA-EDBB handed to the avionics"]);
});

test("Sender: a send queued during another's keeps what the page said before both", async () => {
  let found;
  const box = {
    route: ROUTE,
    held: new Promise((resolve) => {
      found = resolve;
    }),
  };
  const { s, clock } = routeSender(box);
  await poll(s);
  assert.equal(s.status.get(), "Sending to the avionics…");
  // A newer route, at its start, goes by itself after it.
  box.route = Object.assign({}, ROUTE, { id: "r2" });
  await poll(s);
  assert.equal(s.pending.said, "");
  // The G1000 loads the routes before either lookup is done: neither
  // goes, and nothing says it still sends once it is gone again.
  box.g1000 = true;
  await poll(s);
  found();
  await settle();
  assert.deepEqual(box.sent, []);
  box.g1000 = false;
  await pollGone(s, clock);
  assert.equal(s.status.get(), "Not sent to the avionics yet");
});

test("Sender: a send that doesn't go leaves what the page said since", async () => {
  let found;
  const box = {
    route: ROUTE,
    held: new Promise((resolve) => {
      found = resolve;
    }),
  };
  const { s, notes, clock } = routeSender(box);
  await poll(s);
  assert.equal(s.status.get(), "Sending to the avionics…");
  // The G1000 loads the routes before the lookup is done.
  box.g1000 = true;
  await poll(s);
  found();
  await settle();
  assert.deepEqual(box.sent, []);
  assert.deepEqual(notes, []);
  assert.equal(
    s.status.get(),
    "The G1000 loads SkyDemon's routes in this aircraft",
  );
  // Gone again: the page says it wasn't sent, not that it is sending.
  box.g1000 = false;
  await pollGone(s, clock);
  assert.equal(s.status.get(), "Not sent to the avionics yet");
});

test("Sender: the page's route goes once SkyDemonConnect serves none", async () => {
  const box = { route: ROUTE };
  const { s } = routeSender(box);
  await poll(s);
  assert.equal(s.details.get().route.id, "r");
  // E.g. routes turned off, or the file deleted.
  box.route = null;
  await poll(s);
  assert.equal(s.details.get(), null);
  assert.equal(s.canSend.get(), false);
  assert.equal(
    s.status.get(),
    "No SkyDemon route on this PC yet: save one in SkyDemon on the PC",
  );
});

test("Sender: in an aircraft whose G1000 loads the routes, nothing is sent", async () => {
  const box = { route: ROUTE, g1000: true };
  const { s, notes } = routeSender(box);
  await poll(s);
  assert.deepEqual(box.sent, []);
  assert.deepEqual(notes, []);
  assert.equal(
    s.status.get(),
    "The G1000 loads SkyDemon's routes in this aircraft",
  );
  // Its button loads it in the G1000, see "Load with a tap", and sends
  // nothing.
  assert.equal(s.sendText(), "Load in the G1000");
  await s.sendNewest();
  await settle();
  assert.deepEqual(box.sent, []);
  // The page shows the route all the same.
  assert.equal(s.details.get().route.id, "r");
});

test("Sender: where the G1000 loads the routes, an answer without a route says why there is none", async () => {
  const box = { route: null, g1000: true };
  const { s } = routeSender(box);
  await poll(s);
  assert.equal(s.avionics, "G1000");
  assert.equal(
    s.status.get(),
    "No SkyDemon route on this PC yet: save one in SkyDemon on the PC",
  );
  box.fetch = () =>
    Promise.resolve({
      ok: false,
      status: 404,
      headers: {
        get: (h) => (h === "Skydemonconnect-G1000" ? "1" : null),
      },
      text: () =>
        Promise.resolve(
          JSON.stringify({ reason: "the route saved last can't be read" }),
        ),
    });
  await poll(s);
  assert.equal(
    s.status.get(),
    "SkyDemonConnect: the route saved last can't be read",
  );
  assert.equal(s.canSend.get(), false);
  // A route again: the G1000 loads it.
  delete box.fetch;
  box.route = ROUTE;
  await poll(s);
  assert.equal(
    s.status.get(),
    "The G1000 loads SkyDemon's routes in this aircraft",
  );
});

test("Sender: a route the G1000 failed to load for good is the app's to send, with Send", async () => {
  // At its start, where the app would send it by itself.
  const box = { route: ROUTE, g1000: true };
  const { s, notes, logged, clock } = routeSender(box);
  await poll(s);
  assert.equal(s.sendText(), "Load in the G1000");
  // SkyDemonConnect no longer says that the G1000 loads it: still the
  // G1000's while the app holds it, as SkyDemonConnect may have just
  // started again, then the app's, said once.
  box.g1000 = false;
  const gone = () =>
    logged.log.filter((l) =>
      l.includes("the G1000 no longer loads the route: Send sends it"),
    ).length;
  for (let i = 0; i < 3; i++) {
    await poll(s);
    assert.equal(gone(), 0);
    assert.equal(s.canSend.get(), false);
    assert.equal(
      s.status.get(),
      "The G1000 loads SkyDemon's routes in this aircraft",
    );
    clock.now += 3000;
  }
  clock.now += PLUGIN_HOLD_MS - 9000;
  await poll(s);
  await poll(s);
  assert.equal(gone(), 1);
  assert.equal(s.canSend.get(), true);
  assert.equal(s.status.get(), "Not sent to the avionics yet");
  // Not by itself: the G1000 tried it at its start.
  assert.deepEqual(box.sent, []);
  assert.deepEqual(notes, []);
  s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 1);
  assert.equal(s.status.get(), "Handed to the avionics at 01:00Z");
  // Saved again, the G1000 loads it again.
  box.g1000 = true;
  await poll(s);
  assert.equal(s.sendText(), "Load in the G1000");
  assert.equal(box.sent.length, 1);
});

test("Sender: a new flight, in another aircraft, doesn't take the G1000 of the flight before as loading its routes", async () => {
  const box = { route: ROUTE, g1000: true };
  const { s, logged } = routeSender(box);
  await poll(s);
  assert.equal(s.avionics, "G1000");
  box.state = 1;
  await poll(s);
  // The next flight's aircraft has no G1000: it was never loading.
  box.g1000 = false;
  box.state = 3;
  await poll(s);
  assert.equal(s.avionics, false);
  assert.doesNotMatch(logged.log.join("\n"), /no longer loads the route/);
});

test("Sender: in an aircraft whose G3000 or G3X Touch loads the routes, nothing is sent", async () => {
  for (const avionics of ["G3000", "G3X Touch"]) {
    const box = { route: ROUTE, g1000: true, avionics };
    const { s, logged } = routeSender(box);
    await poll(s);
    assert.deepEqual(box.sent, []);
    assert.equal(
      s.status.get(),
      "The " + avionics + " loads SkyDemon's routes in this aircraft",
    );
    assert.match(
      logged.log.join("\n"),
      new RegExp("the " + avionics + " loads the routes"),
    );
  }
});

test("Sender: a route away from its start is offered by its name, sent with Send", async () => {
  const box = { route: ROUTE };
  const { s, notes, values } = routeSender(box);
  values["SIM ON GROUND"] = 0;
  await poll(s);
  assert.deepEqual(box.sent, []);
  assert.equal(s.status.get(), "New route: not in the avionics yet");
  assert.deepEqual(notes, [
    "New SkyDemon route EDAA-EDBB: open SkyDemonConnect and tap Send to avionics to load it",
  ]);
  s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 1);
  assert.equal(s.status.get(), "Handed to the avionics at 01:00Z");

  // One saved before the flight says how far away it starts.
  const old = routeSender({ route: Object.assign({}, ROUTE, { savedAt: 1 }) });
  old.values["SIM ON GROUND"] = 0;
  old.values["PLANE LONGITUDE"] = 6;
  await poll(old.s);
  assert.equal(old.s.status.get(), "Not sent: it starts 39 NM away");
});

test("Sender: the notification to tap Send to avionics goes with the button, and comes back with it, once", async () => {
  const box = { route: ROUTE };
  const { s, notes, live, values, clock } = routeSender(box);
  values["SIM ON GROUND"] = 0;
  await poll(s);
  assert.equal(live.length, 1);
  // The file deleted, or another answer without a route.
  box.route = null;
  await poll(s);
  assert.equal(s.canSend.get(), false);
  assert.deepEqual(live, []);
  // Back: offered again, once.
  box.route = ROUTE;
  await poll(s);
  await poll(s);
  assert.equal(s.status.get(), OFFERED);
  assert.equal(live.length, 1);
  assert.equal(notes.length, 2);

  // SkyDemonConnect down: gone too, and back once it answers, after it
  // settles.
  box.offline = true;
  for (let i = 0; i < 3; i++) {
    await poll(s);
  }
  assert.equal(s.canSend.get(), false);
  assert.deepEqual(live, []);
  box.offline = false;
  await poll(s);
  assert.deepEqual(live, []);
  clock.now += 45000;
  await poll(s);
  assert.equal(s.status.get(), OFFERED);
  assert.equal(live.length, 1);
  assert.equal(notes.length, 3);

  // Sent with a tap: not offered again after an answer without it.
  s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 1);
  assert.deepEqual(live, []);
  box.route = null;
  await poll(s);
  box.route = ROUTE;
  await poll(s);
  assert.deepEqual(live, []);
  assert.equal(notes.filter((n) => n.startsWith("New SkyDemon")).length, 3);
});

test("Sender: the notification to tap Send to avionics goes with an answer that can't be read, and comes back with one that can", async () => {
  const box = { route: ROUTE };
  const { s, notes, live, values } = routeSender(box);
  values["SIM ON GROUND"] = 0;
  await poll(s);
  assert.equal(live.length, 1);
  // 200 without JSON.
  box.fetch = () => Promise.resolve(response(200));
  await poll(s);
  assert.equal(s.status.get(), "SkyDemonConnect's route can't be read");
  assert.equal(s.canSend.get(), false);
  assert.deepEqual(live, []);
  await poll(s);
  assert.deepEqual(live, []);
  // Readable again, the same route: offered again, once.
  delete box.fetch;
  await poll(s);
  await poll(s);
  assert.equal(s.status.get(), OFFERED);
  assert.equal(s.canSend.get(), true);
  assert.equal(live.length, 1);
  assert.equal(notes.filter((n) => n.startsWith("New SkyDemon")).length, 2);
});

test("Sender: a new route's notification that fails is logged, not left unhandled", async () => {
  const box = { route: ROUTE };
  const { s, values, logged } = routeSender(box);
  values["SIM ON GROUND"] = 0;
  s.notify = () => {
    throw new Error("boom");
  };
  await poll(s);
  await settle();
  assert.match(logged.error.join("\n"), /new route not notified: .*boom/);
  assert.equal(s.status.get(), "New route: not in the avionics yet");
});

test("Sender: a new route's notification is made once while its name is looked up, and not again once it was sent", async () => {
  let release = () => {};
  const box = {
    route: ROUTE,
    held: new Promise((resolve) => {
      release = resolve;
    }),
  };
  const { s, values, notes } = routeSender(box);
  values["SIM ON GROUND"] = 0;
  const named = s.named.bind(s);
  let asked = 0;
  s.named = (route) => {
    asked++;
    return named(route);
  };
  for (let i = 0; i < 3; i++) {
    await poll(s);
  }
  assert.equal(asked, 1);
  release();
  await settle();
  assert.equal(asked, 1);
  assert.equal(notes.filter((n) => n.startsWith("New SkyDemon")).length, 1);
  // Sent, should it still wait to be notified: not again.
  s.withdraw();
  s.waiting = { start: true, notify: true };
  s.sentId = ROUTE.id;
  await poll(s);
  assert.equal(asked, 1);
});

test("Sender: a new route's notification the EFB can't show is told once, not with each answer", async () => {
  for (const how of ["none", "throws"]) {
    const box = { route: ROUTE };
    const { s, values, logged } = routeSender(box);
    values["SIM ON GROUND"] = 0;
    if (how === "none") {
      s.notifications = null;
    } else {
      s.notifications.addNotification = () => {
        throw new Error("boom");
      };
    }
    for (let i = 0; i < 4; i++) {
      await poll(s);
    }
    // Nor again as it comes back after an answer without it, or after
    // SkyDemonConnect didn't answer: none was shown to withdraw.
    box.route = null;
    await poll(s);
    box.route = ROUTE;
    await poll(s);
    box.offline = true;
    for (let i = 0; i < 3; i++) {
      await poll(s);
    }
    box.offline = false;
    await poll(s);
    assert.equal(
      logged.log.filter((l) =>
        l.startsWith("[SkyDemonConnect] New SkyDemon route EDAA-EDBB"),
      ).length,
      1,
      how,
    );
    assert.equal(
      logged.error.filter((l) => l.includes("notification: boom")).length,
      how === "throws" ? 1 : 0,
      how,
    );
    assert.equal(s.status.get(), OFFERED, how);
  }
});

// What the page says of no route for the flight, of any.
const NO_ROUTE =
  /^No route for this flight: your newest, .+, starts \d+ NM away$/;

test("Sender: a route saved before the flight goes by itself once the aircraft is at its start", async () => {
  // As the flight starts, the sim may still have the aircraft where it
  // was before, e.g. at the last flight's airport.
  const box = { route: Object.assign({}, ROUTE, { savedAt: 1 }) };
  const { s, notes, values, logged } = routeSender(box);
  values["PLANE LATITUDE"] = 34;
  values["PLANE LONGITUDE"] = -118;
  await poll(s);
  await poll(s);
  assert.deepEqual(box.sent, []);
  assert.match(s.status.get(), NO_ROUTE);
  // Logged once, with where the sim had the aircraft.
  assert.deepEqual(saying(logged.log, "Aa - Bb:"), [
    "[SkyDemonConnect] Aa - Bb: no route for this flight, it starts 4980 NM away",
    "[SkyDemonConnect] Aa - Bb: saved before the flight, not sent," +
      " the aircraft at 34.0000, -118.0000 on the ground, 0 kt",
  ]);
  // Placed at its start and set down as the flight starts, the ground
  // flag dropping for a moment: not flown.
  values["SIM ON GROUND"] = 0;
  await poll(s);
  values["PLANE LATITUDE"] = 50;
  values["PLANE LONGITUDE"] = 7;
  await poll(s);
  values["SIM ON GROUND"] = 1;
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.equal(s.status.get(), "Handed to the avionics at 01:00Z");
  assert.deepEqual(notes, ["EDAA-EDBB handed to the avionics"]);
  assert.equal(
    saying(logged.log, "sent by itself, at its start now").length,
    1,
  );
  // Once.
  await poll(s);
  assert.equal(box.sent.length, 1);
});

test("Sender: a route waits for the aircraft's position, none at 0°/0°", async () => {
  const waiting = "Not sent yet: waiting for the aircraft's position";
  const box = { route: Object.assign({}, ROUTE, { savedAt: 1 }) };
  const { s, notes, values, logged } = routeSender(box);
  values["PLANE LATITUDE"] = 0;
  values["PLANE LONGITUDE"] = 0;
  await poll(s);
  await poll(s);
  assert.deepEqual(box.sent, []);
  assert.deepEqual(notes, []);
  assert.equal(s.status.get(), waiting);
  assert.equal(saying(logged.log, "no position").length, 1);
  values["PLANE LATITUDE"] = 50;
  values["PLANE LONGITUDE"] = 7;
  await poll(s);
  assert.equal(box.sent.length, 1);
  await poll(s);
  assert.equal(box.sent.length, 1);

  // One saved during the flight, the aircraft then in flight: offered
  // once, by a notification.
  const during = { route: ROUTE };
  const d = routeSender(during);
  d.values["PLANE LATITUDE"] = 0;
  d.values["PLANE LONGITUDE"] = 0;
  await poll(d.s);
  assert.equal(d.s.status.get(), waiting);
  assert.deepEqual(d.notes, []);
  d.values["SIM ON GROUND"] = 0;
  d.values["GROUND VELOCITY"] = 100;
  d.values["PLANE LATITUDE"] = 50;
  d.values["PLANE LONGITUDE"] = 7;
  await poll(d.s);
  await poll(d.s);
  assert.deepEqual(during.sent, []);
  assert.equal(d.s.status.get(), OFFERED);
  assert.equal(d.notes.length, 1);
});

test("Sender: a route saved before the flight says how far away it starts as the aircraft taxies, sent once slow at its start", async () => {
  const box = { route: Object.assign({}, ROUTE, { savedAt: 1 }) };
  const { s, values } = routeSender(box);
  const said = [];
  const set = s.status.set;
  s.status.set = (text) => {
    if (text !== s.status.get()) {
      said.push(text);
    }
    set(text);
  };
  values["PLANE LONGITUDE"] = 6;
  values["GROUND VELOCITY"] = 15;
  await poll(s);
  await poll(s);
  values["PLANE LONGITUDE"] = 6.5;
  await poll(s);
  await poll(s);
  // Rolling near its start as for a takeoff, on the ground: not sent,
  // nor taken for flown.
  values["PLANE LONGITUDE"] = 6.9;
  values["GROUND VELOCITY"] = 30;
  await poll(s);
  values["PLANE LONGITUDE"] = 6.95;
  await poll(s);
  assert.deepEqual(box.sent, []);
  values["PLANE LONGITUDE"] = 7;
  values["GROUND VELOCITY"] = 10;
  await poll(s);
  assert.equal(box.sent.length, 1);
  // As the flight started, until the first answer. Moved farther than
  // 5 NM, which no taxi is, within 4 NM of its start: it counts, decided
  // anew there.
  assert.deepEqual(said, [
    "Flight started: asking SkyDemonConnect for the route",
    noRoute(39, "Aa - Bb"),
    noRoute(39),
    noRoute(19),
    away("3.9"),
    away("1.9"),
    "Sending to the avionics…",
    "Handed to the avionics at 01:00Z",
  ]);
});

const FLOWN =
  "Not sent: you have already flown. Tap Send to avionics to load it";

test("Sender: a route waiting for its start isn't sent by itself once the aircraft has flown", async () => {
  // Started elsewhere, flown to its start, landed there.
  const old = Object.assign({}, ROUTE, { savedAt: 1 });
  const box = { route: old };
  const { s, values, logged } = routeSender(box);
  values["PLANE LONGITUDE"] = 6;
  await poll(s);
  Object.assign(values, { "SIM ON GROUND": 0, "GROUND VELOCITY": 30 });
  await poll(s);
  values["PLANE LONGITUDE"] = 6.1;
  await poll(s);
  values["PLANE LONGITUDE"] = 6.5;
  await poll(s);
  assert.deepEqual(saying(logged.log, "as flown since"), [
    "[SkyDemonConnect] EDAA-EDBB: not sent by itself at its start, as flown" +
      " since, the aircraft at 50.0000, 6.1000 in the air, 30 kt",
  ]);
  assert.equal(s.status.get(), noRoute(19));
  Object.assign(values, {
    "SIM ON GROUND": 1,
    "GROUND VELOCITY": 60,
    "PLANE LONGITUDE": 7,
  });
  await poll(s);
  values["GROUND VELOCITY"] = 5;
  await poll(s);
  await poll(s);
  assert.deepEqual(box.sent, []);
  assert.equal(s.status.get(), FLOWN);
  assert.equal(saying(logged.log, "as flown since").length, 1);
  // Saved again there, even unchanged, it goes as any route saved at
  // its start.
  box.route = Object.assign({}, old, { savedAt: 2000000 });
  await poll(s);
  await poll(s);
  assert.equal(box.sent.length, 1);

  // A new flight, at its start, though the sim had the aircraft
  // elsewhere at first: sent.
  box.route = old;
  box.sent.length = 0;
  box.state = 1;
  await poll(s);
  box.state = 3;
  values["PLANE LONGITUDE"] = 6;
  await poll(s);
  values["PLANE LONGITUDE"] = 7;
  await poll(s);
  assert.equal(box.sent.length, 1);

  // Started in the air, flying north, touching and going at its start,
  // then stopping there.
  const air = { route: old };
  const a = routeSender(air);
  Object.assign(a.values, {
    "SIM ON GROUND": 0,
    "GROUND VELOCITY": 100,
    "PLANE LATITUDE": 49.9,
  });
  await poll(a.s);
  a.values["PLANE LATITUDE"] = 49.95;
  await poll(a.s);
  Object.assign(a.values, {
    "SIM ON GROUND": 1,
    "GROUND VELOCITY": 60,
    "PLANE LATITUDE": 50,
  });
  await poll(a.s);
  a.values["GROUND VELOCITY"] = 0;
  await poll(a.s);
  assert.deepEqual(air.sent, []);

  // Saved during the flight, offered in flight: not sent on landing at
  // its start either.
  const during = { route: ROUTE };
  const d = routeSender(during);
  Object.assign(d.values, {
    "SIM ON GROUND": 0,
    "GROUND VELOCITY": 100,
    "PLANE LONGITUDE": 6.9,
  });
  await poll(d.s);
  d.values["PLANE LONGITUDE"] = 6.95;
  await poll(d.s);
  Object.assign(d.values, {
    "SIM ON GROUND": 1,
    "GROUND VELOCITY": 5,
    "PLANE LONGITUDE": 7,
  });
  await poll(d.s);
  assert.deepEqual(during.sent, []);
  assert.equal(d.s.status.get(), OFFERED);
  assert.equal(d.notes.length, 1);
});

test("Sender: a state from before the flight, in the air, frozen, isn't taken for flown", async () => {
  // As the flight starts, the sim has the aircraft at 0°/0°, then where
  // the last flight was left in the air, not moving, then at its start.
  const box = { route: Object.assign({}, ROUTE, { savedAt: 1 }) };
  const { s, values } = routeSender(box);
  Object.assign(values, {
    "SIM ON GROUND": 0,
    "GROUND VELOCITY": 120,
    "PLANE LATITUDE": 0,
    "PLANE LONGITUDE": 0,
  });
  await poll(s);
  Object.assign(values, { "PLANE LATITUDE": 34, "PLANE LONGITUDE": -118 });
  await poll(s);
  await poll(s);
  assert.match(s.status.get(), /^Not sent: it starts \d+ NM away/);
  Object.assign(values, {
    "SIM ON GROUND": 1,
    "GROUND VELOCITY": 0,
    "PLANE LATITUDE": 50,
    "PLANE LONGITUDE": 7,
  });
  await poll(s);
  assert.equal(box.sent.length, 1);
});

test("Sender: a flight while SkyDemonConnect didn't answer counts, a route waiting for its start not sent after it", async () => {
  const box = { route: Object.assign({}, ROUTE, { savedAt: 1 }) };
  const { s, values, clock } = routeSender(box);
  values["PLANE LONGITUDE"] = 6;
  await poll(s);
  box.offline = true;
  Object.assign(values, { "SIM ON GROUND": 0, "GROUND VELOCITY": 100 });
  await poll(s);
  values["PLANE LONGITUDE"] = 6.5;
  await poll(s);
  Object.assign(values, {
    "SIM ON GROUND": 1,
    "GROUND VELOCITY": 0,
    "PLANE LONGITUDE": 7,
  });
  await poll(s);
  box.offline = false;
  await poll(s);
  clock.now += 45000;
  await poll(s);
  assert.deepEqual(box.sent, []);
  assert.equal(s.status.get(), FLOWN);
});

test("Sender: a route saved during the flight, offered on a position from before it, goes by itself at its start", async () => {
  const box = { route: ROUTE };
  const { s, notes, values } = routeSender(box);
  values["PLANE LATITUDE"] = 34;
  values["PLANE LONGITUDE"] = -118;
  await poll(s);
  assert.equal(s.status.get(), OFFERED);
  // Moved 60 NM on the ground, not at its start: no route for the flight
  // there, decided anew as after any move.
  values["PLANE LATITUDE"] = 35;
  await poll(s);
  assert.match(s.status.get(), NO_ROUTE);
  assert.equal(notes.length, 1);
  assert.notEqual(s.offered, null);
  values["PLANE LATITUDE"] = 50;
  values["PLANE LONGITUDE"] = 7;
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.equal(s.status.get(), "Handed to the avionics at 01:00Z");
  // Its notification taken back.
  assert.equal(s.offered, null);
  await poll(s);
  assert.equal(box.sent.length, 1);
});

test("Sender: a route saved before the flight and again during it, unchanged, is offered", async () => {
  const old = Object.assign({}, ROUTE, { savedAt: 1 });
  const box = { route: old };
  const { s, notes, values } = routeSender(box);
  values["PLANE LONGITUDE"] = 6;
  await poll(s);
  assert.equal(s.status.get(), noRoute(39, "Aa - Bb"));
  assert.deepEqual(notes, []);
  box.route = Object.assign({}, old, { savedAt: 2000000 });
  await poll(s);
  assert.equal(s.status.get(), OFFERED);
  assert.equal(notes.length, 1);
  // Then sent at its start, as any route saved during the flight.
  values["PLANE LONGITUDE"] = 7;
  await poll(s);
  assert.equal(box.sent.length, 1);
});

test("Sender: a route waiting for its start isn't sent by itself after Send, nor after the G1000, nor while settling", async () => {
  const old = Object.assign({}, ROUTE, { savedAt: 1 });
  // Sent with Send: not again at its start.
  const box = { route: old };
  const { s, values } = routeSender(box);
  values["PLANE LONGITUDE"] = 6;
  await poll(s);
  s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 1);
  values["PLANE LONGITUDE"] = 7;
  await poll(s);
  assert.equal(box.sent.length, 1);

  // The G1000 loads the routes meanwhile, then no longer: Send's, as
  // the G1000 had it at its start.
  const g = { route: old };
  const t = routeSender(g);
  t.values["PLANE LONGITUDE"] = 6;
  await poll(t.s);
  g.g1000 = true;
  await poll(t.s);
  g.g1000 = false;
  t.values["PLANE LONGITUDE"] = 7;
  await pollGone(t.s, t.clock);
  assert.deepEqual(g.sent, []);
  assert.equal(t.s.canSend.get(), true);

  // SkyDemonConnect was down: at its start by then, sent only once a
  // route plugin would have asked as well.
  const b = { route: old };
  const u = routeSender(b);
  u.values["PLANE LONGITUDE"] = 6;
  await poll(u.s);
  b.offline = true;
  for (let i = 0; i < 3; i++) {
    await poll(u.s);
  }
  b.offline = false;
  u.values["PLANE LONGITUDE"] = 7;
  await poll(u.s);
  assert.deepEqual(b.sent, []);
  u.clock.now += 45000;
  await poll(u.s);
  assert.equal(b.sent.length, 1);

  // A newer route takes over: the one before isn't sent at its start,
  // the newer one is, at its own.
  const n = { route: old };
  const v = routeSender(n);
  v.values["PLANE LONGITUDE"] = 6;
  await poll(v.s);
  n.route = Object.assign({}, ROUTE, { id: "newer" });
  await poll(v.s);
  v.values["PLANE LONGITUDE"] = 7;
  await poll(v.s);
  assert.equal(n.sent.length, 1);
  assert.equal(v.s.sentId, "newer");
});

test("Sender: one or two failed requests keep the route, settling only after two", async () => {
  // Saved before the flight, away from its start: sent by itself there.
  const old = Object.assign({}, ROUTE, { savedAt: 1 });
  const away = () => {
    const box = { route: old };
    const r = routeSender(box);
    r.values["PLANE LONGITUDE"] = 6;
    return { box, ...r };
  };

  // One: the route, Send and what the page says stay, the next request
  // comes as usual, and at its start it goes by itself at once.
  const one = away();
  await poll(one.s);
  const said = one.s.status.get();
  assert.match(said, NO_ROUTE);
  one.box.offline = true;
  assert.equal(await poll(one.s), 3000);
  assert.equal(one.s.route.id, old.id);
  assert.equal(one.s.canSend.get(), true);
  assert.equal(one.s.status.get(), said);
  one.box.offline = false;
  one.values["PLANE LONGITUDE"] = 7;
  await poll(one.s);
  assert.equal(one.box.sent.length, 1);

  // Two: a route plugin may have failed three, and asks less often then.
  const two = away();
  await poll(two.s);
  two.box.offline = true;
  for (let i = 0; i < 2; i++) {
    assert.equal(await poll(two.s), 3000);
  }
  assert.equal(two.s.canSend.get(), true);
  two.box.offline = false;
  two.values["PLANE LONGITUDE"] = 7;
  await poll(two.s);
  assert.deepEqual(two.box.sent, []);
  two.clock.now += 45000;
  await poll(two.s);
  assert.equal(two.box.sent.length, 1);

  // Three: down, said, the route gone, and asked less often.
  const three = away();
  await poll(three.s);
  three.box.offline = true;
  for (const wait of [3000, 3000, 30000]) {
    assert.equal(await poll(three.s), wait);
  }
  assert.equal(three.s.route, null);
  assert.equal(three.s.canSend.get(), false);
  assert.equal(
    three.s.status.get(),
    "SkyDemonConnect isn't answering: start it, and tick Start with MSFS",
  );
});

test("Sender: the flight's first request failed, a route plugin may ask less often: settled", async () => {
  // The plugin asks from 8 s on, and may have failed three times by the
  // app's first request at 15 s, which fails too.
  const box = { route: ROUTE, offline: true };
  const { s, clock } = routeSender(box);
  assert.equal(await poll(s), 3000);
  box.offline = false;
  clock.now += 3000;
  await poll(s);
  assert.deepEqual(box.sent, []);
  assert.equal(
    s.status.get(),
    "Not sent yet: waiting to see whether the avionics load it by themselves",
  );
  clock.now += 43000;
  await poll(s);
  assert.equal(box.sent.length, 1);

  // A later one fails alone: not settled, sent at once.
  const later = { route: ROUTE };
  const t = routeSender(later);
  t.values["PLANE LONGITUDE"] = 6;
  await poll(t.s);
  later.offline = true;
  await poll(t.s);
  later.offline = false;
  t.values["PLANE LONGITUDE"] = 7;
  await poll(t.s);
  assert.equal(later.sent.length, 1);

  // The next flight's first request counts as the first again.
  box.state = 1;
  await poll(s);
  box.state = 3;
  box.offline = true;
  await poll(s);
  box.offline = false;
  await poll(s);
  assert.equal(box.sent.length, 1);
});

test("Sender: an answer that no longer says the G1000 loads the routes, as of SkyDemonConnect just started again: held for the G1000", async () => {
  const newer = Object.assign({}, ROUTE, { id: "newer", name: "Newer" });
  for (const back of [true, false]) {
    const box = { route: ROUTE, g1000: true };
    const { s, clock, logged } = routeSender(box);
    await poll(s);
    assert.equal(s.avionics, "G1000");
    const gone = () =>
      logged.log.filter((l) => l.includes("no longer loads the route")).length;
    // Without a failed request in between, a route saved meanwhile: the
    // page still has the route as the G1000's, without Send to avionics,
    // up to its next request, which may wait for a route's name.
    box.g1000 = false;
    box.route = newer;
    for (let i = 0; i < 4; i++) {
      // 9 s after the first such answer.
      if (i === 3) {
        box.g1000 = back;
      }
      await poll(s);
      assert.deepEqual(box.sent, []);
      assert.equal(s.canSend.get(), i === 3 && back);
      assert.equal(
        s.status.get(),
        "The G1000 loads SkyDemon's routes in this aircraft",
      );
      assert.equal(gone(), 0);
      clock.now += 3000;
    }
    await poll(s);
    if (back) {
      // The G1000 asked meanwhile: it loads the route, the app nothing.
      assert.deepEqual(box.sent, []);
      assert.equal(
        s.status.get(),
        "The G1000 loads SkyDemon's routes in this aircraft",
      );
      assert.equal(gone(), 0);
    } else {
      // It didn't: gone, the app takes over 12 s after, says so once,
      // and sends the route.
      await poll(s);
      assert.equal(box.sent.length, 1);
      assert.equal(s.status.get(), "Handed to the avionics at 01:00Z");
      assert.equal(gone(), 1);
    }
  }
});

test("Sender: a route sent with positions for the points not found goes again once they are", async () => {
  // The waypoint search doesn't answer in its 10 s.
  const box = { route: ROUTE, hang: true, timers: [15000, 1000, 10000] };
  const { s, clock } = routeSender(box);
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.equal(
    s.status.get(),
    "Handed to the avionics at 01:00Z; 1 point not found yet, as positions",
  );
  // Looked up again 30 s later, at the next answer after.
  box.hang = false;
  box.facilities = AIRPORTS.concat([simFac("W", "VRPXX", 50, 7.5)]);
  clock.now += 3000;
  await poll(s);
  assert.equal(box.sent.length, 1);
  clock.now += 30000;
  await poll(s);
  assert.equal(box.sent.length, 2);
  assert.deepEqual(plain(box.sent[1].enroute[0].fixIcao), { id: "VRPXX" });
  assert.equal(s.status.get(), "Handed to the avionics at 01:00Z");
});

test("Sender: a route whose airports weren't found at its start goes by itself once they are", async () => {
  const box = { route: ROUTE, down: true };
  const { s, logged, clock } = routeSender(box);
  await poll(s);
  assert.deepEqual(box.sent, []);
  assert.equal(s.status.get(), "Not sent (MSFS error)");
  assert.equal(s.details.get(), null);
  const notShown = () =>
    logged.error.filter((l) => l.includes("route not shown")).length;
  assert.equal(notShown(), 1);

  // The next answers wait for the lookup's retry, 30 s later, quietly.
  box.down = false;
  for (let i = 0; i < 3; i++) {
    clock.now += 3000;
    await poll(s);
  }
  assert.deepEqual(box.sent, []);
  assert.equal(notShown(), 1);
  clock.now += 30000;
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.equal(s.status.get(), "Handed to the avionics at 01:00Z");
  assert.equal(s.details.get().route.id, "r");
});

test("Sender: sent by itself after a retry, with the lookup that retry made", async () => {
  // The waypoint search doesn't answer in its 10 s, then the airports'
  // fails, until the retry finds them.
  const box = {
    route: ROUTE,
    down: true,
    hang: true,
    timers: [15000, 1000, 10000],
  };
  const { s, clock } = routeSender(box);
  let lookups = 0;
  const facilitiesFor = s.facilitiesFor.bind(s);
  s.facilitiesFor = (route, fresh) => {
    const before = s.facs;
    const found = facilitiesFor(route, fresh);
    lookups += s.facs !== before ? 1 : 0;
    return found;
  };
  await poll(s);
  assert.equal(lookups, 1);
  box.down = false;
  clock.now += 30000;
  await poll(s);
  // The retry, its waypoint not found: sent with its position, the next
  // retry 60 s later, not 120 s.
  assert.equal(lookups, 2);
  assert.equal(box.sent.length, 1);
  assert.equal(
    s.status.get(),
    "Handed to the avionics at 01:00Z; 1 point not found yet, as positions",
  );
  assert.equal(s.facs.waitMs, 60000);
});

test("Sender: a failed lookup is tried again later each time, a new flight anew", async () => {
  const box = { route: ROUTE, down: true };
  const { s, clock } = routeSender(box);
  await poll(s);
  assert.equal(s.facs.waitMs, 30000);
  clock.now += 30000;
  await poll(s);
  assert.equal(s.facs.waitMs, 60000);
  clock.now += 30000;
  await poll(s);
  assert.equal(s.facs.waitMs, 60000);
  clock.now += 30000;
  await poll(s);
  assert.equal(s.facs.waitMs, 120000);
  assert.deepEqual(box.sent, []);

  // A new flight doesn't wait for the one before's retry.
  box.state = 1;
  await poll(s);
  assert.equal(s.status.get(), "Waiting for the flight to start");
  box.state = 3;
  box.down = false;
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.equal(s.facs.waitMs, 0);
});

test("Sender: a lookup done after a newer answer came doesn't show its route", async () => {
  let release;
  const box = {
    route: ROUTE,
    held: new Promise((resolve) => {
      release = resolve;
    }),
  };
  const { s, values } = routeSender(box);
  values["SIM ON GROUND"] = 0;
  const shown = [];
  const set = s.details.set;
  s.details.set = (d) => {
    shown.push(d && d.route.id);
    set(d);
  };
  await poll(s);
  box.route = Object.assign({}, ROUTE, { id: "newer", name: "Newer" });
  await poll(s);
  release();
  box.held = null;
  await settle();
  assert.deepEqual(shown, ["newer"]);
  assert.equal(s.details.get().route.id, "newer");
});

test("Sender: Send after a failed lookup looks it up again at once", async () => {
  const box = { route: ROUTE, down: true };
  const { s, values } = routeSender(box);
  values["SIM ON GROUND"] = 0;
  await poll(s);
  assert.equal(s.details.get(), null);
  // Not 30 s later: now.
  box.down = false;
  s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 1);
  assert.equal(s.status.get(), "Handed to the avionics at 01:00Z");
});

test("Sender: a send by itself whose lookup took long goes only into its flight, at its start", async () => {
  // The lookup answers once released: meanwhile the flight is left and
  // a new one starts 39 NM away.
  let release;
  const box = {
    route: ROUTE,
    held: new Promise((resolve) => {
      release = resolve;
    }),
  };
  const { s, values } = routeSender(box);
  await poll(s);
  box.state = 1;
  await poll(s);
  box.state = 3;
  values["PLANE LONGITUDE"] = 6;
  await poll(s);
  const offered = "New route: not in the avionics yet";
  assert.equal(s.status.get(), offered);
  release();
  box.held = null;
  await settle();
  assert.deepEqual(box.sent, []);
  assert.equal(s.sent.get(), false);
  assert.equal(s.status.get(), offered);

  // The same flight, the aircraft taxied away from the start meanwhile.
  const taxied = {
    route: ROUTE,
    held: new Promise((resolve) => {
      release = resolve;
    }),
  };
  const t = routeSender(taxied);
  await poll(t.s);
  t.values["PLANE LONGITUDE"] = 6;
  release();
  taxied.held = null;
  await settle();
  assert.deepEqual(taxied.sent, []);
  assert.equal(
    t.s.status.get(),
    "Not sent: the aircraft moved off first. Tap Send to avionics to load it",
  );
});

test("Sender: a send the avionics don't take fails after 60 s, the next one goes", async () => {
  const box = {
    route: ROUTE,
    sendHangs: true,
    timers: [15000, 1000, 60000],
  };
  const { s, notes } = routeSender(box);
  await poll(s);
  assert.equal(s.status.get(), "Not sent (MSFS didn't answer)");
  assert.deepEqual(notes, ["EDAA-EDBB not sent (MSFS didn't answer)"]);
  box.sendHangs = false;
  s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 1);
  assert.equal(s.status.get(), "Handed to the avionics at 01:00Z");
});

test("Sender: a send the avionics take only in the next flight is none of it", async () => {
  let release;
  const box = {
    route: ROUTE,
    sendHeld: new Promise((resolve) => {
      release = resolve;
    }),
  };
  const { s, notes, values } = routeSender(box);
  await poll(s);
  box.state = 1;
  await poll(s);
  box.state = 3;
  values["PLANE LONGITUDE"] = 6;
  await poll(s);
  const offered = "New route: not in the avionics yet";
  assert.equal(s.status.get(), offered);
  // Send waits for the avionics to be done with the one before.
  s.sendNewest();
  await settle();
  assert.deepEqual(box.sent, []);
  release();
  await settle();
  assert.equal(box.sent.length, 2);
  assert.equal(s.status.get(), "Handed to the avionics at 01:00Z");
  assert.deepEqual(
    notes.filter((n) => n.endsWith("handed to the avionics")),
    ["EDAA-EDBB handed to the avionics"],
  );

  // Without the tap, the flight before's is none of this one's.
  const late = { route: ROUTE };
  late.sendHeld = new Promise((resolve) => {
    release = resolve;
  });
  const t = routeSender(late);
  await poll(t.s);
  late.state = 1;
  await poll(t.s);
  late.state = 3;
  t.values["PLANE LONGITUDE"] = 6;
  await poll(t.s);
  release();
  await settle();
  assert.equal(late.sent.length, 1);
  assert.equal(t.s.sent.get(), false);
  assert.equal(t.s.status.get(), offered);
  assert.deepEqual(t.notes.slice(-1), [
    "New SkyDemon route EDAA-EDBB: open SkyDemonConnect and tap Send to avionics to load it",
  ]);
});

test("Sender: a resend once the start was left leaves what the page says of the send", async () => {
  // Sent with a position for the waypoint not found, the resend comes
  // after the aircraft left the start, e.g. behind a slow send.
  const box = { route: ROUTE, hang: true, timers: [15000, 1000, 10000] };
  const { s, values, logged } = routeSender(box);
  await poll(s);
  const said =
    "Handed to the avionics at 01:00Z; 1 point not found yet, as positions";
  assert.equal(s.status.get(), said);
  values["PLANE LONGITUDE"] = 6;
  await s.send(ROUTE, true);
  assert.equal(box.sent.length, 1);
  assert.equal(s.status.get(), said);
  assert.equal(s.sent.get(), true);
  assert.match(
    logged.log.join("\n"),
    /Aa - Bb not sent: the aircraft left its start/,
  );
});

test("Sender: a retry done while SkyDemonConnect doesn't answer is sent once it does", async () => {
  const box = { route: ROUTE, down: true };
  const { s, clock } = routeSender(box);
  await poll(s);
  assert.equal(s.status.get(), "Not sent (MSFS error)");

  // The retry's lookup, 30 s later, takes long; SkyDemonConnect goes.
  let release;
  box.down = false;
  box.held = new Promise((resolve) => {
    release = resolve;
  });
  clock.now += 30000;
  await poll(s);
  box.offline = true;
  for (let i = 0; i < 3; i++) {
    clock.now += 3000;
    await poll(s);
  }
  assert.equal(s.route, null);
  release();
  box.held = null;
  await settle();
  assert.deepEqual(box.sent, []);

  // Back, once it has settled, the plugin's last request having failed
  // after 10 s at most and its next 30 s after: see settleUntil.
  box.offline = false;
  clock.now += 30000;
  await poll(s);
  assert.deepEqual(box.sent, []);
  clock.now += 40000;
  await poll(s);
  assert.deepEqual(box.sent, []);
  clock.now += 4000;
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.equal(s.status.get(), "Handed to the avionics at 01:00Z");
});

test("Sender: a request that fails once the flight was left says nothing", async () => {
  const box = { route: ROUTE };
  const { s } = routeSender(box);
  await poll(s);
  let fail;
  box.fetchHeld = new Promise((resolve) => {
    fail = resolve;
  });
  const polling = s.pollOnce();
  await settle();
  s.leaveFlight();
  fail();
  assert.equal(await polling, 3000);
  assert.equal(s.status.get(), "Waiting for the flight to start");
});

test("Sender: SkyDemonConnect not answering across a flight change is said in the next flight", async () => {
  const box = { route: ROUTE, offline: true };
  const { s } = routeSender(box);
  for (let i = 0; i < 3; i++) {
    await poll(s);
  }
  const down =
    "SkyDemonConnect isn't answering: start it, and tick Start with MSFS";
  assert.equal(s.status.get(), down);

  box.state = 1;
  await poll(s);
  assert.equal(s.status.get(), "Waiting for the flight to start");

  // Counted anew, as the route plugin asks anew.
  box.state = 3;
  for (const wait of [3000, 3000, 30000]) {
    assert.equal(await poll(s), wait);
  }
  assert.equal(s.status.get(), down);
});

test("Sender: SkyDemonConnect down in a flight, the next one's route goes at once, not settled", async () => {
  const box = { route: ROUTE, offline: true };
  const { s } = routeSender(box);
  for (let i = 0; i < 3; i++) {
    await poll(s);
  }
  box.state = 1;
  await poll(s);
  box.state = 3;
  box.offline = false;
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.equal(s.status.get(), "Handed to the avionics at 01:00Z");
});

test("Sender: an error after a lookup is logged, not left unhandled", async () => {
  const { s, logged } = routeSender({});
  s.resend = () => {
    throw new Error("broken");
  };
  await s.facilitiesFor(ROUTE);
  await settle();
  assert.ok(
    logged.error.includes("[SkyDemonConnect] not sent again: broken"),
    logged.error.join("\n"),
  );
});

test("Sender: the pilot log follows the avionics' flight plan the route plugin tells, held 60 s without an answer of it", async () => {
  const told = (plan) =>
    Object.assign({}, ROUTE, {
      avionicsPlan: plan,
      avionicsProcedures: "r~1_1_COLA1A_KRESO_09~",
    });
  const text = "r~1~~~0~.KRESO_50.2000_7.4000~1-2";
  const box = { route: told(text), g1000: true, timers: [15000] };
  const { s, clock } = routeSender(box);
  const log = () => {
    s.tick();
    const d = s.log.get();
    return d ? d.legs.legs.map((l) => l.to).join() : "";
  };
  await poll(s);
  assert.match(log(), /^KRESO,/);
  assert.equal(s.live.get().routeId, s.log.get().route.id);
  // Its SID with it, for the page Plan too.
  assert.equal(s.log.get().loaded[0].name, "COLA1A");
  assert.equal(s.procedures.get(), "r~1_1_COLA1A_KRESO_09~");
  // SkyDemonConnect doesn't answer, or as it just started, not of the
  // avionics: the log stays for a minute.
  box.offline = true;
  clock.now += 20000;
  await poll(s);
  assert.match(log(), /^KRESO,/);
  box.offline = false;
  box.g1000 = false;
  box.route = ROUTE;
  clock.now += 39000;
  await poll(s);
  assert.match(log(), /^KRESO,/);
  assert.notEqual(s.procedures.get(), "");
  clock.now += 1000;
  assert.equal(log(), "");
  assert.equal(s.procedures.get(), "");
  // Told again, and none told: SkyDemon's at once, also for an odd one.
  box.g1000 = true;
  box.route = told(text);
  await poll(s);
  assert.match(log(), /^KRESO,/);
  box.route = ROUTE;
  await poll(s);
  assert.equal(log(), "");
  box.route = told(5);
  await poll(s);
  assert.equal(log(), "");
  // Neither a flight left nor the next one has it.
  box.route = told(text);
  await poll(s);
  assert.match(log(), /^KRESO,/);
  assert.notEqual(s.procedures.get(), "");
  box.state = 1;
  s.tick();
  assert.equal(s.log.get(), null);
  assert.equal(s.procedures.get(), "");
  box.state = 3;
  assert.equal(log(), "");
});

// ROUTE with a SID and a STAR of a SimBrief plan, a point of its own each.
const PLANNED = Object.assign({}, ROUTE, {
  points: [
    ROUTE.points[0],
    { lat: 50, lon: 7.2, type: "ReportingPoint" },
    { lat: 50, lon: 7.8, type: "ReportingPoint" },
    ROUTE.points[2],
  ],
  procedures: {
    sid: "TESTA1N",
    sidPoints: ".XX510_49.9500_7.1000~.TESTA_50.0000_7.2000",
    star: "TESTO3B",
    starPoints: ".TESTO_50.0000_7.8000~.TESTE_49.9500_7.9000",
  },
});

test("Sender: the pilot log has the points of SimBrief's SID and STAR where no route plugin tells the avionics' flight plan", async () => {
  const box = { route: PLANNED, g1000: false, timers: [15000] };
  const { s, clock } = routeSender(box);
  const log = () => {
    s.tick();
    const d = s.log.get();
    return d ? d.legs.legs.map((l) => l.to).join() : "";
  };
  await poll(s);
  await poll(s);
  assert.match(log(), /^XX510,.*,TESTE,/);
  assert.deepEqual(
    Array.from(s.log.get().loaded, (p) => p.name + " " + p.planned),
    ["TESTA1N p", "TESTO3B p"],
  );
  // The page Plan tells of the avionics' alone.
  assert.equal(s.procedures.get(), "");
  // They stay while SkyDemonConnect starts again.
  box.offline = true;
  clock.now += 90000;
  await poll(s);
  assert.match(log(), /^XX510,/);
  box.offline = false;

  // A route plugin tells after all: its alone, also once it is silent.
  box.g1000 = true;
  box.route = Object.assign({}, PLANNED, {
    avionicsPlan: "r~1~~~0~.KRESO_50.2000_7.4000~1-3",
    avionicsProcedures: "r~1_1_COLA1A_KRESO_09~",
  });
  await poll(s);
  assert.match(log(), /^KRESO,/);
  assert.equal(s.log.get().loaded[0].name, "COLA1A");
  assert.notEqual(s.procedures.get(), "");
  box.offline = true;
  clock.now += 90000;
  await poll(s);
  assert.equal(log(), "");
  box.offline = false;
  box.g1000 = false;
  box.route = PLANNED;
  await poll(s);
  assert.equal(log(), "");

  // The next flight starts over.
  box.state = 1;
  s.tick();
  box.state = 3;
  assert.equal(log(), "");
  await poll(s);
  await poll(s);
  await poll(s);
  assert.match(log(), /^XX510,/);
});

test("Sender: SimBrief's SID and STAR stay out of the pilot log with a route plugin, also one that tells no flight plan", async () => {
  const box = { route: PLANNED, g1000: true, timers: [15000] };
  const { s } = routeSender(box);
  for (let i = 0; i < 4; i++) {
    await poll(s);
    s.tick();
    assert.equal(s.log.get(), null);
  }
});

test("Sender: the live log stops with the flight", () => {
  // No next tick by itself.
  const box = { timers: [] };
  const { s } = routeSender(box);
  s.tick();
  s.live.set({ gs: 90 });
  box.state = 1;
  s.tick();
  assert.equal(s.live.get(), null);
  // Also as a flight started is left, which leaveFlight ends.
  box.state = 3;
  s.startFlight();
  s.tick();
  s.live.set({ gs: 90 });
  box.state = 1;
  s.tick();
  assert.equal(s.away, true);
  assert.equal(s.live.get(), null);
});

test("fetchWithin: a body without an answer fails after 10 s, aborted, the options sent", async () => {
  const clock = timers();
  const aborted = [];
  class AbortController {
    constructor() {
      this.signal = {};
    }
    abort() {
      aborted.push(true);
    }
  }
  const asked = [];
  // The body never comes the first time.
  const bodies = [new Promise(() => {}), Promise.resolve("opened")];
  const { fetchWithin } = app(
    {},
    {
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      AbortController,
      fetch: (url, init) => {
        asked.push(init);
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: { get: () => null },
          text: () => bodies.shift(),
        });
      },
    },
  );
  const resp = await fetchWithin("http://127.0.0.1:49080/vatsim", {
    method: "POST",
    headers: { "Skydemonconnect-File": "1" },
  });
  assert.deepEqual(plain(asked), [
    {
      cache: "no-store",
      method: "POST",
      headers: { "Skydemonconnect-File": "1" },
      signal: {},
    },
  ]);
  assert.equal(resp.status, 200);
  const body = resp.text();
  clock.fire(10000);
  await assert.rejects(body, /no answer in 10 s/);
  assert.equal(aborted.length, 1);
  // A body in time is the body, and its timer stopped.
  assert.equal(await resp.text(), "opened");
  clock.fire(10000);
  assert.equal(aborted.length, 1);
});

test("Sender: File on VATSIM without an answer says so after 2 minutes, not 10 s, a tap meanwhile asks nothing more", async () => {
  const clock = timers();
  const net = { asked: 0 };
  const scope = app(Object.assign({}, C172), {
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    fetch: () => {
      net.asked++;
      return net.answer();
    },
  });
  const s = new scope.Sender({}, null);
  s.files.id = "r";
  net.answer = () => new Promise(() => {});
  const filing = s.fileOnVatsim();
  assert.equal(s.fileOnVatsim(), filing);
  assert.equal(net.asked, 1);
  assert.equal(s.fileStatus.get(), "VATSIM: opening on the PC…");
  // The browser may take long to start on a busy PC.
  clock.fire(10000);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(s.fileStatus.get(), "VATSIM: opening on the PC…");
  clock.fire(120000);
  await filing;
  assert.equal(
    s.fileStatus.get(),
    "VATSIM: not opened (no answer in 2 minutes; if it didn't come up, try again)",
  );

  // Asked again once done; the body of an answer never comes either.
  net.answer = () =>
    Promise.resolve({
      ok: false,
      status: 429,
      headers: { get: () => null },
      text: () => new Promise(() => {}),
    });
  const again = s.planInSimBrief();
  assert.equal(net.asked, 2);
  await new Promise((resolve) => setImmediate(resolve));
  clock.fire(120000);
  await again;
  assert.equal(
    s.fileStatus.get(),
    "SimBrief: not opened (no answer in 2 minutes; if it didn't come up, try again)",
  );
});

test("Sender: File on VATSIM for a newer route asks while one for the route before still waits", async () => {
  const clock = timers();
  const net = { asked: 0 };
  const scope = app(Object.assign({}, C172), {
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    fetch: () => {
      net.asked++;
      return net.answer();
    },
  });
  const s = new scope.Sender({}, null);
  s.files.id = "a";
  net.answer = () => new Promise(() => {});
  const first = s.fileOnVatsim();
  assert.equal(net.asked, 1);

  s.files.id = "b";
  net.answer = () =>
    Promise.resolve({
      ok: false,
      status: 429,
      headers: { get: () => null },
      text: () => Promise.resolve("being opened"),
    });
  const second = s.fileOnVatsim();
  assert.notEqual(second, first);
  assert.equal(net.asked, 2);
  await second;
  assert.equal(
    s.fileStatus.get(),
    "VATSIM: being opened in your usual browser",
  );

  // The first one's late end says nothing over the newer route's.
  clock.fire(120000);
  await first;
  assert.equal(
    s.fileStatus.get(),
    "VATSIM: being opened in your usual browser",
  );
});

test("Sender: a send by itself waits for an answer, and goes neither after a newer route nor with the G1000", () => {
  const { s, logged } = routeSender({ route: ROUTE });
  const flight = s.flight;
  // No answer yet: sent once there is one, see resend; the pilot's goes.
  s.route = null;
  assert.equal(s.stillGoes(ROUTE, true, flight), false);
  assert.equal(s.resendId, "r");
  assert.equal(s.stillGoes(ROUTE, false, flight), true);

  s.route = Object.assign({}, ROUTE, { id: "newer" });
  assert.equal(s.stillGoes(ROUTE, true, flight), false);
  s.route = ROUTE;
  s.avionics = "G1000";
  assert.equal(s.stillGoes(ROUTE, true, flight), false);
  s.avionics = false;
  assert.equal(s.stillGoes(ROUTE, true, flight), true);
  assert.equal(s.stillGoes(ROUTE, false, flight + 1), false);
  const log = logged.log.join("\n");
  assert.match(log, /Aa - Bb not sent: a newer route came/);
  assert.match(log, /Aa - Bb not sent: the G1000 loads the routes/);
  assert.match(log, /Aa - Bb not sent: it was for the flight before/);
});

test("Sender: a route answered once the flight was left is neither sent nor shown", async () => {
  const box = {};
  Object.defineProperty(box, "route", {
    get: () => {
      // Loading starts while SkyDemonConnect answers.
      box.state = 1;
      return ROUTE;
    },
  });
  const { s } = routeSender(box);
  await poll(s);
  assert.deepEqual(box.sent, []);
  assert.equal(s.details.get(), null);
});

test("Sender: a poll that fails is logged, and the next one comes all the same", async () => {
  const quiet = quietConsole();
  const timers = [];
  const scope = app(
    {},
    {
      console: quiet.console,
      setTimeout: (fn, ms) => timers.push(ms),
    },
  );
  const s = new scope.Sender({}, null);
  s.pollOnce = () => Promise.reject(new Error("boom"));
  await s.poll();
  assert.deepEqual(timers, [3000]);
  assert.deepEqual(quiet.logged.error, ["[SkyDemonConnect] poll: boom"]);
});

test("Sender: an unreadable answer offers nothing of the route before, until one can be read", async () => {
  const net = {};
  const scope = app(
    { "E:ZULU TIME": 3600 },
    {
      console: quietConsole().console,
      fetch: (...a) => net.fetch(...a),
    },
  );
  const s = new scope.Sender({}, null);
  s.away = false;
  s.first = false;
  net.fetch = () => Promise.resolve(response(200, NAV_ROUTE));
  await s.pollOnce();
  assert.equal(s.route.id, NAV_ROUTE.id);
  assert.equal(s.canSend.get(), true);
  assert.equal(s.canFile.get(), true);

  net.fetch = () => Promise.resolve(response(200));
  await s.pollOnce();
  assert.equal(s.status.get(), "SkyDemonConnect's route can't be read");
  assert.equal(s.route.id, NAV_ROUTE.id);
  assert.equal(s.canSend.get(), false);
  assert.equal(s.canLoad.get(), false);
  assert.equal(s.canFile.get(), false);
  assert.equal(s.sendNeeded(), false);

  net.fetch = () => Promise.resolve(response(200, NAV_ROUTE));
  await s.pollOnce();
  assert.equal(s.route.id, NAV_ROUTE.id);
  assert.equal(s.canSend.get(), true);
  assert.equal(s.canFile.get(), true);
});

test("Sender: a route shown is shown again only as it changes, not as the answer's own fields do", () => {
  const scope = app(
    { "E:ZULU TIME": 3600 },
    { console: quietConsole().console },
  );
  const s = new scope.Sender({}, null);
  let looked = 0;
  s.facilitiesFor = () => {
    looked++;
    return new Promise(() => {});
  };
  s.show(NAV_ROUTE);
  for (const own of [
    { cockpitSetupState: "Waiting for the avionics' power: 12 V" },
    { cockpitSetupState: "Waiting for the avionics' power: 24 V" },
    { cockpitSetupDone: "Cockpit set: ALT 4500", cockpitSetup: false },
    { routeState: "loaded", routeText: "EDAA-EDBB loaded" },
    { notices: [{ id: 1, text: "x" }] },
  ]) {
    s.show(Object.assign({}, NAV_ROUTE, own));
  }
  assert.equal(looked, 1);
  s.show(Object.assign({}, NAV_ROUTE, { name: "Other" }));
  assert.equal(looked, 2);
});

test("Sender: an unreadable route leaves the page as it is, a page's fault is logged", async () => {
  const quiet = quietConsole();
  const net = {};
  const scope = app(
    { "E:ZULU TIME": 3600 },
    { console: quiet.console, fetch: (...a) => net.fetch(...a) },
  );
  const s = new scope.Sender({}, null);
  s.away = false;
  // 200 without JSON.
  net.fetch = () => Promise.resolve(response(200));
  assert.equal(await s.pollOnce(), 3000);
  assert.equal(s.status.get(), "SkyDemonConnect's route can't be read");
  assert.match(quiet.logged.error.join("\n"), /unreadable route: .*JSON/);

  // JSON that isn't a route of two points or more: as unreadable, not a
  // fault of the page at each answer, and logged once in a row, again
  // after one that can be read.
  const logged = () =>
    quiet.logged.error.filter((l) => l.includes("unreadable route: ")).length;
  for (const body of [{ id: "r" }, { id: "r", points: [{ lat: 51 }] }, null]) {
    s.status.set("");
    net.fetch = () => Promise.resolve(response(200, body));
    assert.equal(await s.pollOnce(), 3000);
    assert.equal(s.status.get(), "SkyDemonConnect's route can't be read");
  }
  assert.doesNotMatch(quiet.logged.error.join("\n"), /route not shown/);
  assert.equal(logged(), 1);
  net.fetch = () => Promise.resolve(response(404, { reason: "" }));
  await s.pollOnce();
  net.fetch = () => Promise.resolve(response(200));
  await s.pollOnce();
  assert.equal(logged(), 2);

  net.fetch = () => Promise.resolve(response(404, { reason: "" }));
  s.update = () => {
    throw new Error("bad page");
  };
  assert.equal(await s.pollOnce(), 3000);
  assert.match(quiet.logged.error.join("\n"), /route not shown: bad page/);
});

test("Sender: a flight restarted between two polls is a new one, its route sent at its start", async () => {
  // The tick's timer never fires on its own: called by hand.
  const box = { route: ROUTE, timers: [15000] };
  const { s } = routeSender(box);
  await poll(s);
  assert.equal(box.sent.length, 1);
  // SkyDemonConnect asks every RETRY_MS while down: the flight is
  // restarted in between, which only the tick sees.
  box.state = 1;
  s.tick();
  box.state = 3;
  s.tick();
  assert.equal(s.status.get(), "Waiting for the flight to start");
  await poll(s);
  assert.equal(box.sent.length, 2);
  assert.equal(s.status.get(), "Handed to the avionics at 01:00Z");
});

test("Sender: a flight left while it waits after its start asks for nothing", async () => {
  const box = { route: ROUTE, timers: [15000] };
  const { s } = routeSender(box);
  // Left during the wait.
  const polling = s.pollOnce();
  box.state = 1;
  assert.equal(await polling, 3000);
  await settle();
  assert.equal(s.details.get(), null);
  assert.deepEqual(box.sent, []);
  // Left and started anew during the wait: the next poll starts it.
  box.state = 3;
  const again = s.pollOnce();
  box.state = 1;
  s.tick();
  box.state = 3;
  assert.equal(await again, 3000);
  await settle();
  assert.deepEqual(box.sent, []);
  await poll(s);
  assert.equal(box.sent.length, 1);
});

test("Sender: a send failing once the flight was left says nothing", async () => {
  let refuse;
  const box = {
    route: ROUTE,
    sendHeld: new Promise((resolve, reject) => {
      refuse = reject;
    }),
  };
  const { s, notes, logged } = routeSender(box);
  await poll(s);
  box.state = 1;
  await poll(s);
  refuse(new Error("refused"));
  await settle();
  assert.deepEqual(notes, []);
  assert.match(
    logged.log.join("\n"),
    /Aa - Bb not sent, for the flight before: refused/,
  );
  assert.equal(s.status.get(), "Waiting for the flight to start");
});

test("Sender: the app's own errors are said as its own, not MSFS's", async () => {
  const box = { route: ROUTE, badRoute: true };
  const { s, notes, values } = routeSender(box);
  await poll(s);
  assert.deepEqual(box.sent, []);
  assert.equal(s.status.get(), "Not sent (an error of this app)");
  assert.deepEqual(notes, ["EDAA-EDBB not sent (an error of this app)"]);

  // A load whose plan can't be made, as the sim's stations can't be read:
  // not the app's own error.
  Object.defineProperty(values, "PAYLOAD STATION COUNT", {
    get: () => {
      throw new Error("no stations");
    },
  });
  await s.loadNewest();
  assert.equal(s.loadStatus.get(), "Not loaded (the aircraft can't be read)");
  assert.equal(s.loadMark.get(), "warn");
  assert.equal(
    notes[notes.length - 1],
    "Fuel and payload not loaded (the aircraft can't be read)",
  );
});

test("Sender: a send that ends while the answer can't be read says it was handed over", async () => {
  let release;
  const box = {
    route: ROUTE,
    sendHeld: new Promise((resolve) => {
      release = resolve;
    }),
  };
  const { s, values } = routeSender(box);
  values["SIM ON GROUND"] = 0;
  await poll(s);
  s.sendNewest();
  await settle();
  box.fetch = UNREADABLE;
  await poll(s);
  assert.equal(s.status.get(), "SkyDemonConnect's route can't be read");
  assert.equal(s.canSend.get(), false);
  release();
  await settle();
  assert.equal(box.sent.length, 1);
  delete box.fetch;
  await poll(s);
  assert.match(s.status.get(), /^Handed to the avionics at \d\d:\d\dZ$/);
  assert.equal(s.sent.get(), true);
  assert.equal(s.canSend.get(), true);
  assert.equal(s.sendNeeded(), false);
});

test("Sender: a send by itself waits through an answer that can't be read, the pilot's goes", async () => {
  let found;
  const box = {
    route: ROUTE,
    held: new Promise((resolve) => {
      found = resolve;
    }),
  };
  const { s, logged } = routeSender(box);
  await poll(s);
  assert.equal(s.status.get(), "Sending to the avionics…");
  box.fetch = UNREADABLE;
  await poll(s);
  delete box.held;
  found();
  await settle();
  // Neither the send by itself nor the resend its lookup done calls.
  assert.deepEqual(box.sent, []);
  assert.equal(s.resendId, "r");
  s.resend(ROUTE);
  await settle();
  assert.deepEqual(box.sent, []);
  assert.doesNotMatch(logged.log.join("\n"), /looked up again/);
  // Sent once an answer can be read.
  delete box.fetch;
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.match(s.status.get(), /^Handed to the avionics at \d\d:\d\dZ$/);
  // The pilot's goes all the same.
  box.fetch = UNREADABLE;
  await poll(s);
  assert.equal(s.stillGoes(ROUTE, false, s.flight), true);
  assert.equal(s.stillGoes(ROUTE, true, s.flight), false);
});

test("Sender: a route waiting for its start doesn't wait past the flight", async () => {
  const box = { route: ROUTE };
  const { s, values } = routeSender(box);
  values["SIM ON GROUND"] = 0;
  await poll(s);
  // Notified: not again unless that notification is withdrawn.
  assert.deepEqual(plain(s.waiting), {
    start: true,
    notify: false,
  });
  s.leaveFlight();
  assert.equal(s.waiting, null);
});

test("Sender: Send while it waits to see whether a route plugin loads the route sends it once, not again once that wait ends", async () => {
  // The flight's first request failed: the next one's route settles.
  const box = { route: ROUTE, offline: true };
  const { s, clock } = routeSender(box);
  await poll(s);
  box.offline = false;
  await poll(s);
  assert.deepEqual(box.sent, []);
  assert.equal(s.page.get().send, true);
  s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 1);
  // At its start, not sent a second time by itself, nor offered again.
  clock.now += 45000;
  await poll(s);
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.equal(s.page.get().send, false);
  assert.doesNotMatch(s.status.get(), /^Not sent/);
});

test("Sender: the tick goes on should the page throw", () => {
  const box = { route: ROUTE, timers: [15000], caught: {} };
  const { s } = routeSender(box);
  s.refreshPage = () => {
    throw new Error("a subscriber's");
  };
  s.tick();
  assert.equal(typeof box.caught[1000], "function");
});

test("Sender: SkyDemonConnect down keeps the route shown in a flight, not the flight before's", async () => {
  const box = { route: ROUTE };
  const { s } = routeSender(box);
  await poll(s);
  assert.notEqual(s.details.get(), null);
  // In the flight: its pilot log stays, its buttons go.
  box.offline = true;
  for (let i = 0; i < 3; i++) {
    await poll(s);
  }
  assert.equal(s.canSend.get(), false);
  assert.notEqual(s.details.get(), null);
  // The next flight's: the route before goes.
  box.state = 1;
  await poll(s);
  box.state = 3;
  for (let i = 0; i < 3; i++) {
    await poll(s);
  }
  assert.equal(s.details.get(), null);
});

test("Sender: a lookup that ends after the flight was left neither sends nor sets up", async () => {
  const box = { route: NAV_ROUTE, vorDown: true };
  const { s, all, clock } = cockpitSender(box);
  await poll(s);
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.deepEqual(plain(all), []);
  // Looked up again, the VORs found now, done only once the pilot left.
  let release = () => {};
  box.held = new Promise((r) => {
    release = r;
  });
  box.vorDown = false;
  clock.now += 31000;
  await poll(s);
  box.state = 1;
  await poll(s);
  release();
  box.held = null;
  await settle();
  assert.equal(box.sent.length, 1);
  assert.deepEqual(plain(all), []);
  assert.equal(s.resendId, null);
  assert.equal(s.setupHeld, null);
});

test("Sender: SkyDemonConnect's version is each answer's, with a route or a 404, none without, nor one that isn't text, nor while it is down", async () => {
  const box = {
    route: Object.assign({}, ROUTE, { version: "v0.9.1-31-gbcaddc6" }),
  };
  const { s } = routeSender(box);
  assert.equal(s.connectVersion.get(), "");
  await poll(s);
  assert.equal(s.connectVersion.get(), "v0.9.1-31-gbcaddc6");
  box.route = Object.assign({}, ROUTE, { version: 7 });
  await poll(s);
  assert.equal(s.connectVersion.get(), "");
  noRouteWith(box, { version: "v0.9.2" });
  await poll(s);
  assert.equal(s.connectVersion.get(), "v0.9.2");
  noRouteWith(box, { version: ["v0.9.2"] });
  await poll(s);
  assert.equal(s.connectVersion.get(), "");
  // An older SkyDemonConnect's tells none.
  noRouteWith(box, { version: "v0.9.2" });
  await poll(s);
  noRouteWith(box, {});
  await poll(s);
  assert.equal(s.connectVersion.get(), "");
  // Down: gone once it counts as down, not at the first failure.
  noRouteWith(box, { version: "v0.9.2" });
  await poll(s);
  box.fetch = () => Promise.reject(new TypeError("Failed to fetch"));
  await poll(s);
  assert.equal(s.connectVersion.get(), "v0.9.2");
  for (let i = 0; i < 2; i++) {
    await poll(s);
  }
  assert.match(s.status.get(), /^SkyDemonConnect isn't answering/);
  assert.equal(s.connectVersion.get(), "");
});

test("Sender: a page fault after a send is logged, and the next send still goes", async () => {
  const box = { route: ROUTE };
  const { s, logged } = routeSender(box);
  await poll(s);
  assert.equal(box.sent.length, 1);
  const refresh = s.refreshPage.bind(s);
  let armed = true;
  s.refreshPage = () => {
    if (armed && s.pending === null) {
      armed = false;
      throw new Error("a subscriber of the page's threw");
    }
    refresh();
  };
  let unhandled = 0;
  const on = () => unhandled++;
  process.on("unhandledRejection", on);
  try {
    s.sendNewest();
    await settle();
    assert.equal(box.sent.length, 2);
    s.sendNewest();
    await settle();
  } finally {
    process.off("unhandledRejection", on);
  }
  assert.equal(box.sent.length, 3);
  assert.equal(unhandled, 0);
  assert.ok(
    logged.error.some((l) =>
      /the page not updated after its send: a subscriber/.test(l),
    ),
    logged.error.join("\n"),
  );
});

test("Sender: simFlight is of the answer: the same route stays shown as it comes and goes", async () => {
  const box = { route: Object.assign({}, ROUTE, { simFlight: 1 }) };
  const { s } = routeSender(box);
  await poll(s);
  const shown = s.details.get();
  box.route = Object.assign({}, ROUTE);
  await poll(s);
  assert.equal(s.details.get(), shown);
  box.route = Object.assign({}, ROUTE, { simFlight: 1 });
  await poll(s);
  assert.equal(s.details.get(), shown);
});

test("Sender: a new flight drops the flight before's wait and unreadable answer", async () => {
  const { s } = routeSender({ route: ROUTE });
  await poll(s);
  s.settleUntil = Date.now() + 60000;
  s.unreadable = true;
  s.startFlight();
  assert.equal(s.settleUntil, 0);
  assert.equal(s.unreadable, false);
});

test("Sender: Send does nothing while the route can't be sent, e.g. its answer unreadable", async () => {
  const box = { route: ROUTE };
  const { s } = routeSender(box);
  await poll(s);
  assert.equal(box.sent.length, 1);
  s.unreadable = true;
  s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 1);
  s.unreadable = false;
  s.canSend.set(false);
  s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 1);
  s.canSend.set(true);
  s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 2);
});
