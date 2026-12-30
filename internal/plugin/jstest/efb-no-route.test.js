// Unit tests of the EFB app in a flight without a route: none saved, or
// the newest starting elsewhere, with the cockpit set-up of the airport
// where the aircraft stands. See load.js and efb-helpers.js.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  load,
  plain,
  quietConsole,
  simVar,
  cockpitKeys,
  settle,
} = require("./load.js");
const {
  Subject,
  app,
  simFac,
  AIRPORTS,
  ROUTE,
  routeSender,
  poll,
  pollGone,
  away,
  noRoute,
  OFFERED,
  saying,
  viewed,
  routeDetails,
} = require("./efb-helpers.js");
const {
  LEVEL_ROUTE,
  autopilotSender,
  TURN_ROUTE,
  efbLandedAtEnd,
  efbTurnAround,
  efbAvionicsAgain,
  efbFlyAlong,
  NAV_FACILITIES,
  NAV_ROUTE,
  navSavedAgain,
  cockpitSender,
  noRouteWith,
  FAR_OLD_ROUTE,
  stable,
  readAgain,
  summedTanks,
} = require("./efb-cockpit-helpers.js");

// ROUTE saved before the flight, which the aircraft stands 39 NM from at
// lon 6.
const OLD_ROUTE = Object.assign({}, ROUTE, { savedAt: 1 });

/**
 * routeSender of box at lon 6, 39 NM from OLD_ROUTE's start, whose
 * weather's hand-overs and arrival presets are only noted, of which
 * route: { ...routeSender's, weather, arrivals }.
 */
function startedElsewhere(box) {
  const t = routeSender(box);
  t.values["PLANE LONGITUDE"] = 6;
  /** @type {(object | null)[]} */
  const weather = [];
  t.s.weather.tick = (set, route) => {
    weather.push(route);
    return null;
  };
  /** @type {string[]} */
  const arrivals = [];
  t.s.setup.arrive = (route) => {
    arrivals.push(route.id);
    return Promise.resolve(null);
  };
  return Object.assign(t, { weather, arrivals });
}

test("Sender: at the flight's start on the ground, the newest route saved before it and starting elsewhere is no route for it: Send stays, the pilot log, the loads and the weather go without it", async () => {
  // Only the flight's start: no tick that runs on by itself.
  const box = { route: OLD_ROUTE, timers: [15000] };
  const { s, values, weather, arrivals, logged } = startedElsewhere(box);
  Object.assign(values, {
    "FUEL TOTAL QUANTITY": 40,
    "TOTAL WEIGHT": 2200,
    "MAX GROSS WEIGHT": 2550,
  });
  await poll(s);
  await poll(s);
  assert.equal(s.status.get(), noRoute(39));
  assert.notEqual(s.noRoute.get(), "");
  assert.equal(s.counts(s.route), false);
  assert.ok(
    logged.log.includes(
      "[SkyDemonConnect] Aa - Bb: no route for this flight, it starts 39 NM away",
    ),
  );
  // Send is offered, to send it all the same; Load isn't.
  assert.equal(s.page.get().send, true);
  assert.deepEqual(box.sent, []);
  assert.equal(s.canLoad.get(), false);
  assert.equal(s.page.get().load, null);
  // Shown, but the pilot log doesn't follow the flight along it: the
  // block times alone, as without a route.
  assert.equal(s.details.get().route.id, "r");
  s.tick();
  assert.equal(s.live.get().routeId, null);
  assert.equal(s.times.get().engineStart !== undefined, true);
  // The aircraft's own fuel and mass for the fuel and payload.
  assert.deepEqual(plain(s.aircraft.get()), {
    gallons: 40,
    mass: { kg: 998, maxKg: 1157 },
  });
  // The weather of the airports nearby alone, no arrival presets.
  assert.deepEqual(weather, [null, null]);
  assert.deepEqual(arrivals, []);

  // Saved again in SkyDemon during the flight: a route for it, as today.
  box.route = Object.assign({}, OLD_ROUTE, { savedAt: 2000000 });
  await poll(s);
  assert.equal(s.noRoute.get(), "");
  assert.equal(s.status.get(), OFFERED);
  assert.equal(weather[weather.length - 1].id, "r");
  assert.deepEqual(arrivals, ["r"]);
  s.tick();
  assert.equal(s.aircraft.get(), null);
  assert.equal(s.live.get().routeId, "r");
});

test("Sender: learning the save time after a clock correction leaves a distant route out", async () => {
  const box = { route: Object.assign({}, OLD_ROUTE, { savedAt: 0 }) };
  const { s, arrivals } = startedElsewhere(box);
  await poll(s);
  assert.equal(s.counts(s.route), false);
  box.route = OLD_ROUTE;
  await poll(s);
  await poll(s);
  assert.equal(s.counts(s.route), false);
  assert.deepEqual(arrivals, []);
  // A subsequent save of the same route does count.
  box.route = Object.assign({}, OLD_ROUTE, { savedAt: 2000000 });
  await poll(s);
  assert.equal(s.counts(s.route), true);
  assert.deepEqual(arrivals, ["r"]);
});

test("Sender: a route picked, no route for the flight, still is none as SkyDemonConnect started again forgets the pick", async () => {
  const box = {
    route: Object.assign({}, OLD_ROUTE, { savedAt: 2, picked: true }),
  };
  const { s, arrivals } = startedElsewhere(box);
  await poll(s);
  assert.equal(s.counts(s.route), false);
  box.route = OLD_ROUTE;
  await poll(s);
  await poll(s);
  assert.equal(s.counts(s.route), false);
  assert.deepEqual(arrivals, []);
});

test("Sender: the newest route saved before the flight counts where it starts at the aircraft, or once sent with a tap, or the aircraft got there", async () => {
  // At its start: sent, as today.
  const here = { route: OLD_ROUTE, timers: [15000] };
  const h = routeSender(here);
  await poll(h.s);
  assert.equal(here.sent.length, 1);
  assert.equal(h.s.noRoute.get(), "");

  // Sent with a tap: a route for the flight from then on.
  const tapped = { route: OLD_ROUTE };
  const t = startedElsewhere(tapped);
  await poll(t.s);
  assert.notEqual(t.s.noRoute.get(), "");
  t.s.sendNewest();
  await settle();
  assert.equal(tapped.sent.length, 1);
  assert.equal(t.s.status.get(), "Handed to the avionics at 01:00Z");
  assert.equal(t.s.noRoute.get(), "");
  await poll(t.s);
  assert.equal(t.s.counts(t.s.route), true);
  assert.deepEqual(t.arrivals, ["r"]);

  // Taxied to its start before flying: sent there, as today.
  const taxied = { route: OLD_ROUTE };
  const x = startedElsewhere(taxied);
  await poll(x.s);
  assert.notEqual(x.s.noRoute.get(), "");
  x.values["PLANE LONGITUDE"] = 7;
  await poll(x.s);
  assert.equal(taxied.sent.length, 1);
  assert.equal(x.s.noRoute.get(), "");

  // In the air at the flight's start: a route for it, as today.
  const air = { route: OLD_ROUTE };
  const a = startedElsewhere(air);
  a.values["SIM ON GROUND"] = 0;
  await poll(a.s);
  assert.equal(a.s.status.get(), away(39));
  assert.equal(a.s.noRoute.get(), "");
});

test("Sender: only the flight's first route may be no route for it, and a new flight decides anew", async () => {
  const box = { route: ROUTE };
  const { s, values } = startedElsewhere(box);
  await poll(s);
  assert.equal(s.noRoute.get(), "");
  box.route = Object.assign({}, OLD_ROUTE, { id: "other" });
  await poll(s);
  assert.equal(s.noRoute.get(), "");
  assert.equal(s.status.get(), away(39));
  // A new flight: its first route.
  box.state = 1;
  await poll(s);
  box.state = 3;
  values["PLANE LONGITUDE"] = 6;
  await poll(s);
  assert.notEqual(s.noRoute.get(), "");
});

// What follows it where a route plugin loads the routes.
const TO_USE_IT = ". To use it, tap Load in the G1000";

test("Sender: with a route plugin, the newest route starting elsewhere is no route for the flight, said, and the plugin sets up", async () => {
  const box = { route: OLD_ROUTE, g1000: true };
  const { s, values } = startedElsewhere(box);
  const all = cockpitKeys(values).all;
  await poll(s);
  await poll(s);
  // Without Send to avionics, the page says how to use it.
  assert.equal(s.status.get(), noRoute(39) + TO_USE_IT);
  assert.notEqual(s.noRoute.get(), "");
  assert.equal(s.setup.waiting, null);
  assert.deepEqual(all, []);
  // At its start, which the plugin loads it at: a route for the flight.
  values["PLANE LONGITUDE"] = 7;
  await poll(s);
  assert.equal(s.noRoute.get(), "");
  assert.equal(
    s.status.get(),
    "The G1000 loads SkyDemon's routes in this aircraft",
  );
});

// What the set-up of EDAA alone sets, by its key events.
const EDAA_ALONE = [
  ["K:BAROMETRIC", 0],
  ["K:COM2_RADIO_SET_HZ", 123130000],
  ["K:COM2_STBY_RADIO_SET_HZ", 121500000],
  ["K:COM_RADIO_SET_HZ", 121855000],
  ["K:COM_STBY_RADIO_SET_HZ", 121900000],
  ["K:COM1_RECEIVE_SELECT", 1],
  ["K:COM2_RECEIVE_SELECT", 1],
  // After BAROMETRIC, see qnhSet: 1018 hPa in sixteenths.
  ["K:KOHLSMAN_SET", 16288],
];

// What the set-up of the airport alone says of the rest.
const NOTHING_ELSE =
  "Autopilot altitude, heading bug, courses, NAV, ADF and transponder not set, fuel and payload not loaded: no route";

test("Sender: without a route for the flight, the cockpit set-up sets up the airport where the aircraft stands: QNH and the COM radios, nothing of a route's, once", async () => {
  const box = { route: FAR_OLD_ROUTE };
  const { s, all, values, logged } = cockpitSender(box);
  await poll(s);
  assert.notEqual(s.noRoute.get(), "");
  assert.deepEqual(box.sent, []);
  assert.deepEqual(plain(all), EDAA_ALONE);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], undefined);
  assert.equal(
    s.setupStatus.get(),
    "Cockpit set 01:00Z: QNH 1018, COM DEL/ATIS",
  );
  assert.deepEqual(plain(s.setupLines.get()), [
    "For EDAA, without a route: your newest route starts 60 NM away",
    "Altimeter set to QNH 1018 hPa: the sim's sea-level pressure",
    "COM2 ATIS 123.130: EDAA's, of the sim's airport data",
    "COM2 standby guard 121.500",
    "COM1 Delivery 121.855: EDAA's, of the sim's airport data",
    "COM1 standby Ground 121.900: EDAA's, of the sim's airport data",
    "COM1 receive on",
    "COM2 receive on",
    NOTHING_ELSE,
  ]);
  assert.ok(
    logged.log.includes(
      "[SkyDemonConnect] cockpit set-up for EDAA, without a route: your newest route starts 60 NM away",
    ),
  );
  // What it did, for the log.
  assert.match(
    decodeURIComponent(s.routeUrl()),
    /&setup=Cockpit set: QNH 1018, COM DEL\/ATIS\nFor EDAA, without a route: /,
  );
  // No Load offered, nor a reason for it; the Plan page stays.
  assert.equal(s.page.get().load, null);
  assert.equal(s.page.get().phase, "plan");
  // Once a flight.
  await poll(s);
  await poll(s);
  assert.equal(all.length, EDAA_ALONE.length);
  assert.equal(
    s.setupStatus.get(),
    "Cockpit set 01:00Z: QNH 1018, COM DEL/ATIS",
  );
});

test("Sender: without any route saved, the cockpit set-up sets up the airport where the aircraft stands, but not for an answer without one later", async () => {
  const box = { route: null };
  const { s, all } = cockpitSender(box);
  await poll(s);
  assert.deepEqual(plain(all), EDAA_ALONE);
  assert.equal(
    s.setupLines.get()[0],
    "For EDAA, without a route: no SkyDemon route on this PC",
  );

  // A route came first, waiting for the end of a taxi: an answer
  // without it later is none of the flight's.
  const later = { route: NAV_ROUTE };
  const t = cockpitSender(later, { "GROUND VELOCITY": 10 });
  await poll(t.s);
  assert.equal(t.s.setup.waiting.route.id, "r");
  later.route = null;
  await poll(t.s);
  await poll(t.s);
  assert.equal(t.s.setup.waiting, null);
  assert.equal(t.s.setup.airportAt, -1);
  assert.deepEqual(t.all, []);
});

test("Sender: the set-up without a route waits as a route's, for the switch, the end of a taxi and the avionics' power", async () => {
  const box = { route: FAR_OLD_ROUTE };
  const t = cockpitSender(box, { "GROUND VELOCITY": 10 });
  await poll(t.s);
  assert.deepEqual(t.all, []);
  assert.equal(
    t.s.setupState.get(),
    "Cockpit not set up: taxiing\nFor EDAA, without a route: your newest route starts 60 NM away",
  );
  t.values["GROUND VELOCITY"] = 0;
  await poll(t.s);
  assert.deepEqual(plain(t.all), EDAA_ALONE);

  // Flown before it set up: never.
  const flown = { route: FAR_OLD_ROUTE };
  const f = cockpitSender(flown, { "GROUND VELOCITY": 10 });
  await poll(f.s);
  Object.assign(f.values, { "SIM ON GROUND": 0, "GROUND VELOCITY": 90 });
  await poll(f.s);
  f.values["PLANE LONGITUDE"] = 7.1;
  await poll(f.s);
  Object.assign(f.values, { "SIM ON GROUND": 1, "GROUND VELOCITY": 0 });
  f.values["PLANE LONGITUDE"] = 7;
  await poll(f.s);
  assert.deepEqual(f.all, []);
});

test("Sender: the set-up without a route puts the FIS on COM1's standby, as for a VFR route, else the next of those rules", async () => {
  const tower = (more) =>
    [
      Object.assign(simFac("A", "EDAA", 50, 7), {
        frequencies: [{ type: 6, freqMHz: 118.5, name: "TOWER" }].concat(more),
      }),
    ].concat(NAV_FACILITIES.slice(1));
  const app = { type: 8, freqMHz: 120.4, name: "APPROACH" };
  const fis = { type: 11, freqMHz: 123.65, name: "LANGEN INFORMATION" };

  const withFis = { route: FAR_OLD_ROUTE, facilities: tower([app, fis]) };
  const a = cockpitSender(withFis);
  await poll(a.s);
  assert.deepEqual(plain(a.all.filter(([e]) => /^K:COM_/.test(e))), [
    ["K:COM_RADIO_SET_HZ", 118500000],
    ["K:COM_STBY_RADIO_SET_HZ", 123650000],
  ]);
  assert.ok(
    a.s.setupLines
      .get()
      .includes(
        "COM1 standby FIS 123.650: EDAA's LANGEN INFORMATION, of the sim's airport data",
      ),
  );
  assert.ok(a.s.setupLines.get().includes("COM2 guard 121.500"));

  const without = { route: FAR_OLD_ROUTE, facilities: tower([app]) };
  const b = cockpitSender(without);
  await poll(b.s);
  assert.ok(
    b.s.setupLines
      .get()
      .includes(
        "COM1 standby Approach 120.400: EDAA's, of the sim's airport data",
      ),
  );
});

test("Sender: the set-up without a route puts openAIP's FIS on COM1's standby where the airport's own data has none", async () => {
  const asked = [];
  const box = {
    route: FAR_OLD_ROUTE,
    facilities: [
      Object.assign(simFac("A", "EDAA", 50, 7), {
        frequencies: [
          { type: 6, freqMHz: 118.5, name: "TOWER" },
          { type: 8, freqMHz: 120.4, name: "APPROACH" },
        ],
      }),
    ].concat(NAV_FACILITIES.slice(1)),
    fetch: (url) => {
      const fis = String(url).startsWith("http://127.0.0.1:49080/fis?");
      if (fis) {
        asked.push(String(url));
      }
      const body = fis
        ? { mhz: 126.95, name: "MUENCHEN INFORMATION" }
        : box.route;
      return Promise.resolve({
        ok: true,
        status: 200,
        headers: { get: () => null },
        text: () => Promise.resolve(JSON.stringify(body)),
      });
    },
  };
  const a = cockpitSender(box);
  await poll(a.s);
  await settle();
  assert.deepEqual(plain(a.all.filter(([e]) => /^K:COM_/.test(e))), [
    ["K:COM_RADIO_SET_HZ", 118500000],
    ["K:COM_STBY_RADIO_SET_HZ", 126950000],
  ]);
  assert.ok(
    a.s.setupLines
      .get()
      .includes(
        "COM1 standby FIS 126.950: MUENCHEN INFORMATION, of openAIP (www.openaip.net), CC BY-NC 4.0",
      ),
  );
  assert.equal(asked.length, 1);
  assert.match(asked[0], /\/fis\?lat=50\.00000&lon=7\.00000&icao=EDAA&nonce=/);
});

test("Sender: the set-up without a route says why where no airport is where the aircraft stands", async () => {
  const box = { route: FAR_OLD_ROUTE };
  const t = cockpitSender(box, { "PLANE LATITUDE": 52 });
  await poll(t.s);
  await poll(t.s);
  assert.deepEqual(t.all, []);
  assert.equal(
    t.s.setupState.get(),
    "Cockpit not set up: no airport where the aircraft stands\nWithout a route: none within 5 NM of the aircraft",
  );
  assert.equal(
    saying(t.logged.log, "no airport where the aircraft stands").length,
    1,
  );
});

test("Sender: the set-up without a route asks again where the sim didn't answer its search for the airport, three times at most", async () => {
  const box = { route: FAR_OLD_ROUTE, down: true };
  const t = cockpitSender(box);
  await poll(t.s);
  assert.deepEqual(t.all, []);
  assert.equal(
    t.s.setupState.get(),
    "Cockpit not set up: the sim didn't answer the search for an airport\nWithout a route: no answer to a search within 5 NM: no answer in 60 s",
  );
  // Answered at the next poll: set up.
  box.down = false;
  await poll(t.s);
  assert.deepEqual(plain(t.all), EDAA_ALONE);
  assert.equal(
    t.s.setupLines.get()[0],
    "For EDAA, without a route: your newest route starts 60 NM away",
  );
  await poll(t.s);
  assert.equal(t.all.length, EDAA_ALONE.length);

  // Never answered: asked three times, then not again.
  const never = { route: FAR_OLD_ROUTE, down: true };
  const u = cockpitSender(never);
  for (let i = 0; i < 5; i++) {
    await poll(u.s);
  }
  // The third says so, as an error, and so does the state.
  assert.equal(
    saying(u.logged.log, "the sim didn't answer the search for an airport")
      .length,
    2,
  );
  assert.deepEqual(
    saying(u.logged.error, "the sim didn't answer the search for an airport"),
    [
      "[SkyDemonConnect] Cockpit not set up: the sim didn't answer the search for an airport, not asked again after 3 tries, no answer to a search within 5 NM: no answer in 60 s",
    ],
  );
  assert.equal(
    u.s.setupState.get(),
    "Cockpit not set up: the sim didn't answer the search for an airport, not asked again after 3 tries\nWithout a route: no answer to a search within 5 NM: no answer in 60 s",
  );
  assert.deepEqual(u.all, []);
  // A tap still asks: unanswered, it says it isn't asked again either,
  // with its count, and it isn't.
  u.s.sendNewest();
  await settle();
  assert.equal(
    saying(u.logged.log, "the sim didn't answer the search for an airport")
      .length,
    2,
  );
  assert.deepEqual(
    saying(
      u.logged.error,
      "the sim didn't answer the search for an airport",
    ).slice(1),
    [
      "[SkyDemonConnect] Cockpit not set up: the sim didn't answer the search for an airport, not asked again after 4 tries, no answer to a search within 5 NM: no answer in 60 s",
    ],
  );
  assert.equal(
    u.s.setupState.get(),
    "Cockpit not set up: the sim didn't answer the search for an airport, not asked again after 4 tries\nWithout a route: no answer to a search within 5 NM: no answer in 60 s",
  );
  for (let i = 0; i < 3; i++) {
    await poll(u.s);
  }
  assert.equal(
    saying(u.logged.log, "the sim didn't answer the search for an airport")
      .length +
      saying(u.logged.error, "the sim didn't answer the search for an airport")
        .length,
    4,
  );
  assert.deepEqual(u.all, []);
});

test("Sender: a route saved at the stand after the set-up without a route sets up as at its start, what the pilot changed since staying", async () => {
  const box = {
    route: FAR_OLD_ROUTE,
    timers: [15000, 1000, 2000, 500],
    caught: {},
  };
  const t = cockpitSender(box);
  await poll(t.s);
  assert.deepEqual(plain(t.all), EDAA_ALONE);
  t.all.length = 0;
  await readAgain(box);
  // The pilot's own frequency since.
  t.values["COM ACTIVE FREQUENCY:1"] = 122.5;
  box.route = NAV_ROUTE;
  await poll(t.s);
  assert.equal(box.sent.length, 1);
  assert.equal(t.s.noRoute.get(), "");
  assert.deepEqual(plain(t.all), [
    ["K:AP_ALT_VAR_SET_ENGLISH", 4500],
    ["K:HEADING_BUG_SET", 93],
    ["K:VOR1_SET", 93],
    ["K:VOR2_SET", 93],
    ["K:BAROMETRIC", 0],
    ["K:COM2_RADIO_SET_HZ", 123130000],
    ["K:COM2_STBY_RADIO_SET_HZ", 121500000],
    // COM1 the pilot's; both radios receive already.
    ["K:COM_STBY_RADIO_SET_HZ", 121900000],
    ["K:NAV1_RADIO_SET_HZ", 115000000],
    ["K:NAV1_STBY_SET_HZ", 112300000],
    ["K:NAV2_RADIO_SET_HZ", 112300000],
    ["K:ADF_STBY_SET", 0x3405000],
    ["K:KOHLSMAN_SET", 16288],
  ]);
  assert.equal(t.values["COM ACTIVE FREQUENCY:1"], 122.5);
  assert.equal(t.values["FUEL TANK LEFT MAIN QUANTITY"], 10);
  assert.ok(
    t.s.setupLines
      .get()
      .includes(
        "COM1 122.500 stays, not set to 121.855: you changed it after the set-up",
      ),
  );
  assert.match(t.s.setupStatus.get(), /^Cockpit set 01:00Z: ALT 4500, /);
  assert.equal(t.s.setup.routeRan(), true);
});

test("Sender: a route from where the aircraft stands takes the place of the set-up without a route that waits for power, as at the start", async () => {
  const box = { route: FAR_OLD_ROUTE, caught: {} };
  const { s, values } = cockpitSender(box, {
    "ELECTRICAL AVIONICS BUS VOLTAGE": 0,
  });
  await poll(s);
  assert.match(s.setup.state, /For EDAA, without a route: /);
  box.route = NAV_ROUTE;
  await poll(s);
  // Told as a set-up that waits, not as one to start over with a tap.
  assert.match(
    s.setup.state,
    /^Cockpit set-up waits for the avionics' power\nFor Aa - Bb: sent by itself at its start/,
  );
  // Nor given up as it taxies.
  values["GROUND VELOCITY"] = 10;
  await poll(s);
  values["GROUND VELOCITY"] = 0;
  assert.equal(s.setup.waiting.route.id, NAV_ROUTE.id);
});

test("CockpitSetup.set: a route takes the place of the airport alone tapped to be set up anew, which waits for power, with its tap, only from where the aircraft stands", async () => {
  const box = { route: NAV_ROUTE, caught: {} };
  const { s, values } = cockpitSender(box);
  await poll(s);
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
  await poll(s);
  s.setUpAirport("set up with a tap", true);
  await settle();
  const setup = s.setup;
  assert.equal(setup.waiting.route.id, "airport:EDAA");
  // Before the turnaround after a landing.
  const flew = "waiting until the aircraft is parked";
  const set = (route) => setup.set(route, null, [], () => true, flew);
  await set(FAR_OLD_ROUTE);
  assert.equal(setup.waiting.route.id, "airport:EDAA");
  const other = Object.assign({}, NAV_ROUTE, { id: "other" });
  await set(other);
  assert.equal(setup.waiting.route.id, "other");
  assert.ok(setup.waiting.renew && setup.waiting.tapped);
});

test("Sender: a route after the set-up without a route, the avionics off meanwhile, sets over the frequency they started with, not over the pilot's", async () => {
  for (const own of [false, true]) {
    const box = {
      route: FAR_OLD_ROUTE,
      caught: {},
      timers: [15000, 1000, 2000],
    };
    const { s, values } = cockpitSender(box);
    await poll(s);
    const com1 = "COM ACTIVE FREQUENCY:1";
    assert.equal(values[com1], 121.855);
    await readAgain(box);
    if (own) {
      values[com1] = 122.5;
    }
    values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
    await poll(s);
    box.route = NAV_ROUTE;
    await poll(s);
    values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
    await poll(s);
    // As a GTN does, a frequency it stored, right before the power lasted.
    if (!own) {
      values[com1] = 124.325;
    }
    stable(box);
    await poll(s);
    assert.match(s.setupStatus.get(), /^Cockpit set 01:00Z: ALT 4500, /);
    assert.equal(values[com1], own ? 122.5 : 121.855);
    assert.equal(
      s.setupLines.get().some((l) => /^COM1 .* stays/.test(l)),
      own,
    );
  }
});

test("Sender: a route after the set-up without a route, the pilot's frequency lost as the avionics started, sets its own or names the one there now", async () => {
  for (const [starts, line] of [
    // The set-up's again, which the route wants too.
    [121.855, /^COM1 Delivery 121\.855: /],
    [124.325, /^COM1 124\.325 stays, not set to 121\.855: you changed it/],
  ]) {
    const box = {
      route: FAR_OLD_ROUTE,
      caught: {},
      timers: [15000, 1000, 2000],
    };
    const { s, values } = cockpitSender(box);
    await poll(s);
    const com1 = "COM ACTIVE FREQUENCY:1";
    assert.equal(values[com1], 121.855);
    await readAgain(box);
    values[com1] = 122.5;
    values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
    await poll(s);
    box.route = NAV_ROUTE;
    await poll(s);
    values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
    await poll(s);
    values[com1] = starts;
    stable(box);
    await poll(s);
    assert.match(s.setupStatus.get(), /^Cockpit set 01:00Z: ALT 4500, /);
    assert.equal(values[com1], starts);
    const lines = s.setupLines.get().filter((l) => line.test(l));
    assert.equal(lines.length, 1, s.setupLines.get().join("\n"));
    assert.equal(/ stays/.test(lines[0]), values[com1] !== 121.855);
  }
});

test("Sender: Send with no route for the flight sends it, and sets up the airport where the aircraft stands anew", async () => {
  const box = { route: FAR_OLD_ROUTE };
  const t = cockpitSender(box);
  await poll(t.s);
  t.all.length = 0;
  // The aircraft's own frequency since, e.g. a GTN's.
  t.values["COM ACTIVE FREQUENCY:2"] = 124.0;
  t.s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 1);
  assert.equal(t.s.noRoute.get(), "");
  // All anew, but the receive, which is on already.
  assert.deepEqual(
    plain(t.all),
    EDAA_ALONE.filter(([e]) => !/RECEIVE/.test(e)),
  );
  assert.equal(t.values["COM ACTIVE FREQUENCY:2"], 123.13);
  assert.equal(
    t.s.setupLines.get()[0],
    "For EDAA, without a route: set up anew with a tap",
  );
  // The route's own set-up, away from its start: none.
  await poll(t.s);
  assert.equal(t.all.length, EDAA_ALONE.length - 2);
  assert.equal(
    t.s.setupStatus.get(),
    "Cockpit set 01:00Z: QNH 1018, COM DEL/ATIS",
  );
});

test("Sender: a turnaround at the start of the route that was none for the flight sets it up, as any", async () => {
  const box = { route: Object.assign({}, LEVEL_ROUTE, { savedAt: 1 }) };
  const t = autopilotSender(box);
  t.values["PLANE LONGITUDE"] = 8;
  await poll(t.s);
  assert.notEqual(t.s.noRoute.get(), "");
  assert.deepEqual(t.keys, []);
  // Flown to EDAA, landed, on blocks with the engine stopped.
  t.look = () => {
    t.values["E:ZULU TIME"] += 1;
    t.s.tracker.tick(null);
  };
  t.look();
  Object.assign(t.values, {
    "SIM ON GROUND": 0,
    "GROUND VELOCITY": 90,
    "PLANE ALT ABOVE GROUND": 1000,
  });
  for (const lon of [7.8, 7.5, 7.2]) {
    t.values["PLANE LONGITUDE"] = lon;
    t.look();
    await poll(t.s);
  }
  Object.assign(t.values, {
    "SIM ON GROUND": 1,
    "GROUND VELOCITY": 40,
    "PLANE ALT ABOVE GROUND": 0,
    "PLANE LONGITUDE": 7,
  });
  t.look();
  await poll(t.s);
  assert.deepEqual(box.sent, []);
  await efbTurnAround(t);
  assert.equal(box.sent.length, 1);
  assert.deepEqual(t.keys, [3500]);
  assert.equal(t.s.noRoute.get(), "");
});

// EDBB with a Tower and an ATIS, for the set-up without a route there.
const EDBB_TOWER = Object.assign(simFac("A", "EDBB", 50, 8), {
  frequencies: [
    { type: 1, freqMHz: 126.405, name: "ATIS" },
    { type: 6, freqMHz: 119.9, name: "TOWER" },
  ],
});

// What the set-up of EDBB alone sets of the COM radios' actives.
const EDBB_ACTIVES = [
  ["K:COM2_RADIO_SET_HZ", 126405000],
  ["K:COM_RADIO_SET_HZ", 119900000],
];

/** The COM radios' actives of all, see EDBB_ACTIVES. */
function comActives(all) {
  return plain(
    all.filter(
      ([e]) => e === "K:COM2_RADIO_SET_HZ" || e === "K:COM_RADIO_SET_HZ",
    ),
  );
}

// What the set-up says after a landing without a next route, see
// CockpitSetup.waitsForNext.
const WAITS_NEXT =
  "Cockpit set-up waits for the next flight\nSave its route in SkyDemon, or turn the avionics off and on";

test("Sender: in a turnaround where the newest route doesn't start, the airport where the aircraft stands sets up without a route once the avionics are on again, once", async () => {
  const box = {
    route: LEVEL_ROUTE,
    facilities: [NAV_FACILITIES[0], EDBB_TOWER],
  };
  const t = autopilotSender(box);
  Object.assign(t.values, {
    "COM AVAILABLE:1": 1,
    "COM AVAILABLE:2": 1,
    "KOHLSMAN SETTING MB:1": 1013.25,
    "SEA LEVEL PRESSURE": 1018.2,
  });
  await poll(t.s);
  assert.deepEqual(t.keys, [3500]);
  await efbLandedAtEnd(t);
  t.all.length = 0;
  await efbTurnAround(t);
  // LEVEL_ROUTE starts at EDAA: no route for the next flight.
  assert.equal(t.s.counts(t.s.route), false);
  // Nothing as the engine stops: what the pilot tuned stays, and so does
  // the altimeter.
  await poll(t.s);
  assert.deepEqual(t.all, []);
  assert.equal(t.s.setupState.get(), WAITS_NEXT);
  assert.deepEqual(saying(t.logged.log, "nothing set after"), [
    "[SkyDemonConnect] cockpit set-up: nothing set after the landing, your newest route starts 39 NM away; waits for a route from here, or the avionics on again",
  ]);
  await efbAvionicsAgain(t, box);
  assert.deepEqual(t.keys, [3500]);
  assert.deepEqual(comActives(t.all), EDBB_ACTIVES);
  assert.equal(
    t.s.setupLines.get()[0],
    "For EDBB, without a route: after the landing, the avionics on again",
  );
  assert.equal(
    t.s.status.get(),
    "EDAA-EDBB flown. For the next flight, save its route in SkyDemon",
  );
  // The route flown, its pilot log and fuel and payload, still shown
  // until the next takeoff.
  assert.equal(t.s.noRoute.get(), "");
  assert.equal(t.s.shows(t.s.route), true);
  // Once a turnaround.
  await efbAvionicsAgain(t, box);
  assert.deepEqual(comActives(t.all), EDBB_ACTIVES);
  // Taken off again: a flight without a route, named by EDBB.
  await efbFlyAlong(t, [8.2, 8.5]);
  assert.equal(t.s.shows(t.s.route), false);
  assert.equal(t.s.noRoute.get(), "EDBB (no route)");
  // How far away the newest starts, as the aircraft flies away.
  assert.equal(t.s.status.get(), noRoute(58));

  // The newest route starting at the stand: set up, as before, not the
  // airport alone.
  const here = { route: LEVEL_ROUTE, facilities: box.facilities };
  const u = autopilotSender(here);
  Object.assign(u.values, { "COM AVAILABLE:1": 1, "COM AVAILABLE:2": 1 });
  await poll(u.s);
  await efbLandedAtEnd(u);
  here.route = TURN_ROUTE;
  await efbTurnAround(u);
  assert.deepEqual(u.keys, [3500, 5500]);
  assert.equal(u.s.counts(u.s.route), true);
  assert.equal(u.s.setup.setupRoute.id, "r2");
});

test("Sender: at the destination of the route just flown, the airport sets up as that route starts elsewhere, not as it starts where the aircraft took off", async () => {
  const box = {
    route: LEVEL_ROUTE,
    facilities: [NAV_FACILITIES[0], EDBB_TOWER],
  };
  const t = autopilotSender(box);
  Object.assign(t.values, { "COM AVAILABLE:1": 1, "COM AVAILABLE:2": 1 });
  await poll(t.s);
  // Lifted off at EDAA, where the route starts, as the pilot log's ticks
  // see it, and flown to EDBB, where it ends.
  t.s.tracker.tick(null);
  Object.assign(t.values, {
    "SIM ON GROUND": 0,
    "GROUND VELOCITY": 90,
    "PLANE ALT ABOVE GROUND": 1000,
    "PLANE LONGITUDE": 7.005,
  });
  await efbLandedAtEnd(t);
  await efbTurnAround(t);
  await poll(t.s);
  assert.deepEqual(plain(t.s.setup.legFrom), [{ lat: 50, lon: 7.005 }]);
  assert.equal(t.s.counts(t.s.route), false);
  // Why not yet, in the log: how far away the route flown starts, as the
  // route plugin says it. That it starts where the aircraft took off is
  // why back at its departure, where it still counts.
  assert.deepEqual(
    saying(t.logged.log, "nothing set after").map((l) =>
      l.replace(/.*the landing, (.*); waits.*/, "$1"),
    ),
    ["your newest route starts 39 NM away"],
  );
  await efbAvionicsAgain(t, box);
  assert.equal(t.s.setup.setupRoute.id, "airport:EDBB");
});

/**
 * Has t's aircraft, of cockpitSender, its engine running, fly circuits
 * from EDAA, land back there and stand on blocks with the engine
 * stopped, as the pilot log's ticks and the polls see it. It lifts off
 * at liftOff ° E, 0.2 NM from EDAA unless given; aloft, if given, runs
 * once it flies.
 */
async function circuitsBack(t, liftOff = 7.005, aloft = () => {}) {
  t.values["ENG COMBUSTION:1"] = 1;
  t.look = () => {
    t.values["E:ZULU TIME"] += 1;
    t.s.tracker.tick(null);
  };
  t.look();
  Object.assign(t.values, {
    "SIM ON GROUND": 0,
    "GROUND VELOCITY": 90,
    "PLANE ALT ABOVE GROUND": 1000,
    "PLANE LONGITUDE": liftOff,
  });
  t.look();
  for (const lon of [7.2, 7.4, 7.2, 7.05]) {
    t.values["PLANE LONGITUDE"] = lon;
    t.look();
    await poll(t.s);
  }
  assert.equal(t.s.seen.flew, true);
  aloft();
  Object.assign(t.values, {
    "SIM ON GROUND": 1,
    "GROUND VELOCITY": 40,
    "PLANE ALT ABOVE GROUND": 0,
    "PLANE LONGITUDE": 7.002,
  });
  t.look();
  await poll(t.s);
  t.all.length = 0;
  await efbTurnAround(t);
}

test("Sender: a flight without a route, back at its departure, sets up the airport there once in the turnaround, as the avionics are on again, as anywhere", async () => {
  // The newest route starting elsewhere, or none saved since it was
  // deleted in flight.
  for (const deleted of [false, true]) {
    const box = { route: FAR_OLD_ROUTE };
    const t = cockpitSender(box);
    await poll(t.s);
    assert.deepEqual(plain(t.all), EDAA_ALONE);
    if (deleted) {
      box.route = null;
      noRouteWith(box);
    }
    await circuitsBack(t);
    await poll(t.s);
    assert.deepEqual(t.all, []);
    assert.equal(t.s.setupState.get(), WAITS_NEXT);
    // Once.
    await efbAvionicsAgain(t, box);
    await efbAvionicsAgain(t, box);
    assert.deepEqual(comActives(t.all), [
      ["K:COM2_RADIO_SET_HZ", 123130000],
      ["K:COM_RADIO_SET_HZ", 121855000],
    ]);
    assert.equal(
      t.s.setupLines.get()[0],
      "For EDAA, without a route: after the landing, the avionics on again",
    );
    assert.doesNotMatch(t.s.setupState.get(), /took off/);
  }
});

test("Sender: back at the departure of the route just flown, a circuit that still counts, the airport there sets up alone in the turnaround, once, as the avionics are on again; a tap sets up the route", async () => {
  // A circuit from EDAA back to EDAA, by INN.
  const circuit = Object.assign({}, NAV_ROUTE, {
    id: "circ",
    points: [NAV_ROUTE.points[0], NAV_ROUTE.points[1], NAV_ROUTE.points[0]],
  });
  const box = { route: circuit };
  const t = cockpitSender(box);
  await poll(t.s);
  assert.equal(box.sent.length, 1);
  assert.equal(t.s.setup.setupRoute.id, "circ");
  await circuitsBack(t);
  await poll(t.s);
  await poll(t.s);
  assert.equal(t.s.setupFlew(), false);
  assert.equal(t.s.counts(t.s.route), true);
  assert.deepEqual(t.all, []);
  assert.equal(t.s.setupState.get(), WAITS_NEXT);
  assert.equal(
    saying(
      t.logged.log,
      "nothing set after the landing, your newest route starts where the aircraft took off; ",
    ).length,
    1,
  );
  await efbAvionicsAgain(t, box);
  await efbAvionicsAgain(t, box);
  assert.equal(t.s.setup.setupRoute.id, "airport:EDAA");
  assert.deepEqual(comActives(t.all), [
    ["K:COM2_RADIO_SET_HZ", 123130000],
    ["K:COM_RADIO_SET_HZ", 121855000],
  ]);
  assert.equal(
    t.s.setupLines.get()[0],
    "For EDAA, without a route: after the landing, the avionics on again",
  );
  // A tap: the circuit itself, after the airport.
  t.s.sendNewest();
  await settle();
  assert.equal(t.s.setup.setupRoute.id, "circ");
});

test("Sender: back at the departure of the route just flown, lifted off 1.7 NM from its start, as at a large airport, the airport sets up alone as the avionics are on again, the route's fuel and payload not loaded again", async () => {
  const circuit = Object.assign({}, NAV_ROUTE, {
    id: "circ",
    points: [NAV_ROUTE.points[0], NAV_ROUTE.points[1], NAV_ROUTE.points[0]],
  });
  const box = { route: circuit };
  const t = cockpitSender(box);
  summedTanks(t.values, 15);
  await poll(t.s);
  assert.equal(t.s.setup.setupRoute.id, "circ");
  assert.equal(t.values["FUEL TANK LEFT MAIN QUANTITY"], 10);
  // The runway lies east of the aerodrome's position, where the route
  // starts: lifted off 0.044° from it, 1.7 NM. 6 gal burnt on the way.
  await circuitsBack(t, 7.044, () => {
    t.values["FUEL TANK LEFT MAIN QUANTITY"] = 7;
    t.values["FUEL TANK RIGHT MAIN QUANTITY"] = 7;
  });
  await poll(t.s);
  assert.deepEqual(comActives(t.all), []);
  await efbAvionicsAgain(t, box);
  assert.equal(t.s.setupFlew(), false);
  assert.deepEqual(plain(t.s.setup.legFrom), [{ lat: 50, lon: 7.044 }]);
  assert.equal(t.s.counts(t.s.route), true);
  assert.deepEqual(saying(t.logged.log, "set up in the turnaround"), []);
  assert.equal(t.s.setup.setupRoute.id, "airport:EDAA");
  assert.equal(
    t.s.setupLines.get()[0],
    "For EDAA, without a route: after the landing, the avionics on again",
  );
  assert.equal(box.sent.length, 1);
  assert.equal(t.values["FUEL TANK LEFT MAIN QUANTITY"], 7);
  assert.equal(t.values["FUEL TANK RIGHT MAIN QUANTITY"], 7);
  // The route the avionics took last, sent at its start: the route
  // flown, though it starts farther than 1 NM from the lift-off.
  // Another route from there, which they didn't take, is told within
  // 1 NM of the lift-off, as before: not this far from it.
  assert.equal(t.s.setup.legRoute, "circ");
  assert.equal(t.s.setup.flewFrom(circuit), true);
  const other = Object.assign({}, circuit, { id: "other" });
  assert.equal(t.s.setup.flewFrom(other), false);
});

test("Sender: the set-up's state after a landing is the turnaround's, not hidden by what the flight before set up", async () => {
  const box = { route: NAV_ROUTE };
  const t = cockpitSender(box);
  await poll(t.s);
  assert.equal(t.s.setup.setupRoute.id, NAV_ROUTE.id);
  assert.equal(t.s.setup.done, true);
  t.values["ENG COMBUSTION:1"] = 1;
  t.look = () => {
    t.values["E:ZULU TIME"] += 1;
    t.s.tracker.tick(null);
  };
  t.look();
  Object.assign(t.values, {
    "SIM ON GROUND": 0,
    "GROUND VELOCITY": 90,
    "PLANE ALT ABOVE GROUND": 1000,
    "PLANE LONGITUDE": 7.005,
  });
  t.look();
  // On to a strip 20 NM east of EDBB, which the sim has no airport for.
  for (const lon of [7.5, 8, 8.4]) {
    t.values["PLANE LONGITUDE"] = lon;
    t.look();
    await poll(t.s);
  }
  Object.assign(t.values, {
    "SIM ON GROUND": 1,
    "GROUND VELOCITY": 40,
    "PLANE ALT ABOVE GROUND": 0,
    "PLANE LONGITUDE": 8.5,
  });
  t.look();
  await poll(t.s);
  await efbTurnAround(t);
  await poll(t.s);
  assert.equal(t.s.setupFlew(), false);
  assert.equal(t.s.setup.done, false);
  assert.equal(t.s.setup.state, WAITS_NEXT);
  await efbAvionicsAgain(t, box);
  assert.equal(t.s.setup.done, false);
  assert.match(
    t.s.setup.state,
    /^Cockpit not set up: no airport where the aircraft stands\nWithout a route: /,
  );
});

test("Sender: a turnaround is decided with the first answer that tells, not one while SkyDemonConnect tells nothing yet", async () => {
  const box = {
    route: LEVEL_ROUTE,
    facilities: [NAV_FACILITIES[0], EDBB_TOWER],
  };
  const t = autopilotSender(box);
  Object.assign(t.values, { "COM AVAILABLE:1": 1, "COM AVAILABLE:2": 1 });
  await poll(t.s);
  await efbLandedAtEnd(t);
  t.all.length = 0;
  box.fetch = () =>
    Promise.resolve({
      ok: false,
      status: 404,
      headers: { get: () => null },
      text: () =>
        Promise.resolve(
          JSON.stringify({ reason: "SkyDemon's routes are still being read" }),
        ),
    });
  await efbTurnAround(t);
  await poll(t.s);
  // Nothing decided yet, nor said.
  assert.deepEqual(comActives(t.all), []);
  assert.equal(t.s.setupState.get(), "");
  assert.doesNotMatch(t.s.status.get(), /No route for this flight/);
  // The route flown comes: no route for the next flight, which starts
  // at EDBB, set up for it as the avionics are on again.
  delete box.fetch;
  await poll(t.s);
  assert.equal(t.s.counts(t.s.route), false);
  assert.equal(t.s.status.get(), noRoute(39));
  assert.equal(t.s.setupState.get(), WAITS_NEXT);
  await efbAvionicsAgain(t, box);
  assert.deepEqual(comActives(t.all), EDBB_ACTIVES);
  assert.equal(
    t.s.setupLines.get()[0],
    "For EDBB, without a route: after the landing, the avionics on again",
  );
});

test("Sender: moved on the ground within the flight, farther than any taxi, which route counts and the airport are decided anew, never in the air", async () => {
  const box = {
    route: FAR_OLD_ROUTE,
    facilities: NAV_FACILITIES.slice(0, 1).concat([EDBB_TOWER]),
  };
  const t = cockpitSender(box);
  await poll(t.s);
  assert.deepEqual(plain(t.all), EDAA_ALONE);
  assert.equal(t.s.noRoute.get(), "EDAA (no route)");
  // In the air, e.g. placed there: nothing.
  t.all.length = 0;
  Object.assign(t.values, { "SIM ON GROUND": 0, "PLANE LONGITUDE": 8 });
  await poll(t.s);
  assert.deepEqual(t.all, []);
  // At EDBB on the ground, by MSFS's airport selection: as at a start.
  t.values["SIM ON GROUND"] = 1;
  await poll(t.s);
  assert.ok(
    t.logged.log.some((l) =>
      l.includes("the aircraft moved on the ground, not flown"),
    ),
  );
  assert.deepEqual(comActives(t.all), EDBB_ACTIVES);
  assert.equal(
    t.s.setupLines.get()[0],
    "For EDBB, without a route: your newest route starts 71 NM away",
  );
  assert.equal(t.s.noRoute.get(), "EDBB (no route)");
  // Taxiing a little there: no move.
  t.values["PLANE LONGITUDE"] = 8.02;
  await poll(t.s);
  assert.deepEqual(comActives(t.all), EDBB_ACTIVES);

  // Then to the route's start: it counts, sent and set up there.
  t.all.length = 0;
  Object.assign(t.values, { "PLANE LATITUDE": 51, "PLANE LONGITUDE": 7 });
  await poll(t.s);
  assert.equal(box.sent.length, 1);
  assert.equal(t.s.noRoute.get(), "");
  assert.deepEqual(t.all[0], ["K:AP_ALT_VAR_SET_ENGLISH", 4500]);
});

test("Sender: a flight without a route is named by its airports in the pilot log: where it stood, and where it landed", async () => {
  // At EDBB, the newest route starting at EDAA, 39 NM away.
  const box = { route: OLD_ROUTE, timers: [15000] };
  const { s, values } = routeSender(box);
  values["PLANE LONGITUDE"] = 8;
  await poll(s);
  assert.equal(s.noRoute.get(), "EDBB (no route)");
  // Flown and landed at EDAA.
  const fly = async (lon, air) => {
    values["E:ZULU TIME"] += 1;
    Object.assign(
      values,
      air
        ? {
            "SIM ON GROUND": 0,
            "GROUND VELOCITY": 90,
            "PLANE ALT ABOVE GROUND": 1000,
          }
        : {
            "SIM ON GROUND": 1,
            "GROUND VELOCITY": 40,
            "PLANE ALT ABOVE GROUND": 0,
          },
      { "PLANE LONGITUDE": lon },
    );
    s.tick();
    await poll(s);
  };
  await fly(8, false);
  for (const lon of [7.8, 7.5, 7.2]) {
    await fly(lon, true);
  }
  await fly(7, false);
  assert.equal(s.noRoute.get(), "EDBB → EDAA (no route)");
  assert.equal(s.live.get().routeId, null);

  // Landed where no airport is.
  const none = { route: OLD_ROUTE, timers: [15000] };
  const n = routeSender(none);
  n.values["PLANE LONGITUDE"] = 8;
  await poll(n.s);
  n.values["E:ZULU TIME"] += 1;
  Object.assign(n.values, {
    "SIM ON GROUND": 0,
    "GROUND VELOCITY": 90,
    "PLANE ALT ABOVE GROUND": 1000,
  });
  for (const lon of [7.9, 7.7, 7.5]) {
    n.values["E:ZULU TIME"] += 1;
    n.values["PLANE LONGITUDE"] = lon;
    n.s.tick();
    await poll(n.s);
  }
  Object.assign(n.values, {
    "SIM ON GROUND": 1,
    "GROUND VELOCITY": 40,
    "PLANE ALT ABOVE GROUND": 0,
  });
  n.values["E:ZULU TIME"] += 1;
  n.s.tick();
  await poll(n.s);
  assert.equal(n.s.noRoute.get(), "EDBB → no airport (no route)");

  // The sim doesn't answer: not known, asked again a few times.
  const down = { route: OLD_ROUTE, timers: [15000], down: true, caught: {} };
  const d = routeSender(down);
  d.values["PLANE LONGITUDE"] = 8;
  await poll(d.s);
  assert.equal(d.s.noRoute.get(), "… (no route)");
  const again = async () => {
    const fn = down.caught[30000];
    delete down.caught[30000];
    if (fn) {
      fn();
      await poll(d.s);
    }
    return !!fn;
  };
  assert.equal(await again(), true);
  assert.equal(d.s.noRoute.get(), "… (no route)");
  down.down = false;
  // Of where it stood.
  d.values["PLANE LONGITUDE"] = 8.01;
  assert.equal(await again(), true);
  assert.equal(d.s.noRoute.get(), "EDBB (no route)");
  assert.equal(await again(), false);

  // Without any route: named so too; a route that counts: not.
  const empty = { route: null, timers: [15000] };
  const e = routeSender(empty);
  await poll(e.s);
  assert.equal(e.s.noRoute.get(), "EDAA (no route)");
  const counted = { route: ROUTE, timers: [15000] };
  const c = routeSender(counted);
  await poll(c.s);
  assert.equal(c.s.noRoute.get(), "");
});

test("view: a flight without a route: the plan and the pilot log named by its airports, without the route's, and the aircraft's own fuel and weight", () => {
  const { scope, sender, r } = viewed();
  // A number and its unit kept together.
  const N = "\u00a0";
  // Without any route: its name alone, not "No route yet".
  sender.noRoute.set("EDAA (no route)");
  assert.equal(
    r.log.instance.innerHTML,
    '<div class="sdc-head sdc-plain">EDAA (no route)</div>',
  );
  sender.noRoute.set("");
  assert.equal(
    r.log.instance.innerHTML,
    '<div class="sdc-plain">No route yet</div>',
  );
  assert.equal(r.planHead.instance.innerHTML, "No route yet");
  sender.details.set(routeDetails(scope, ROUTE));
  assert.match(r.planHead.instance.innerHTML, /Aa - Bb/);
  assert.match(r.log.instance.innerHTML, /Aa - Bb/);
  sender.aircraft.set({ gallons: 40, mass: { kg: 1300, maxKg: 1200 } });
  sender.elsewhere = ROUTE.id;
  sender.noRoute.set("EDBB → EDAA (no route)");
  assert.equal(
    r.planHead.instance.innerHTML,
    '<div class="sdc-title">EDBB → EDAA (no route)</div>',
  );
  assert.equal(
    r.log.instance.innerHTML,
    '<div class="sdc-head sdc-plain">EDBB → EDAA (no route)</div>',
  );
  // Its name alone, nothing more below it.
  assert.equal(r.aboutFold.instance.style.display, "none");
  assert.equal(r.fuelFold.instance.style.display, "none");
  assert.equal(
    r.fuelHead.instance.innerHTML.replace(/<\/?div[^>]*>/g, "|"),
    "|||Fuel on board||40.0" +
      N +
      'gal||||Weight now||<span class="sdc-low">1,300' +
      N +
      "kg</span>||of 1,200" +
      N +
      "kg|||",
  );
  // A route that counts: its own again.
  sender.elsewhere = null;
  sender.noRoute.set("");
  assert.match(r.planHead.instance.innerHTML, /Aa - Bb/);
  assert.match(r.log.instance.innerHTML, /<table/);
});

test("Sender: a tap on Send while the set-up without a route waits sets the airport up once it can, not forgotten as the route counts", async () => {
  const box = { route: FAR_OLD_ROUTE };
  const t = cockpitSender(box, { "GROUND VELOCITY": 10 });
  await poll(t.s);
  assert.deepEqual(t.all, []);
  t.s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 1);
  assert.equal(t.s.counts(t.s.route), true);
  await poll(t.s);
  assert.equal(t.s.setup.waiting.route.id, "airport:EDAA");
  assert.doesNotMatch(t.s.setup.state, /forgot/);
  t.values["GROUND VELOCITY"] = 0;
  await poll(t.s);
  assert.deepEqual(plain(t.all), EDAA_ALONE);
  assert.equal(
    t.s.setupLines.get()[0],
    "For EDAA, without a route: set up anew with a tap",
  );
});

test("Sender: an answer without a route sets up the airport only for none saved: it waits while SkyDemonConnect tells nothing yet, and never with SkyDemon routes off", async () => {
  // The first look at the routes not ended, or the newest unreadable:
  // nothing decided, until an answer tells.
  for (const reason of [
    "SkyDemon's routes are still being read",
    "the route saved last can't be read: see the log",
  ]) {
    const box = {};
    const t = cockpitSender(box);
    noRouteWith(box, { reason });
    await poll(t.s);
    await poll(t.s);
    assert.deepEqual(t.all, [], reason);
    assert.equal(t.s.noRoute.get(), "", reason);
    assert.equal(t.s.setup.airportAt, -1, reason);
    noRouteWith(box, { reason: "" });
    await poll(t.s);
    assert.deepEqual(plain(t.all), EDAA_ALONE, reason);
    assert.equal(
      t.s.setupLines.get()[0],
      "For EDAA, without a route: no SkyDemon route on this PC",
    );
  }

  // SkyDemon routes off: no set-up, whose switch can't be turned then;
  // the pilot log names the flight all the same.
  const off = {};
  const o = cockpitSender(off);
  noRouteWith(off, {
    reason: "SkyDemon routes are off: tick them in Settings and restart",
  });
  await poll(o.s);
  await poll(o.s);
  assert.deepEqual(o.all, []);
  assert.equal(o.s.setup.airportAt, -1);
  assert.equal(o.s.noRoute.get(), "EDAA (no route)");
  assert.equal(
    o.s.status.get(),
    "SkyDemon routes are off: tick them in SkyDemonConnect's Settings, then restart it",
  );
  // By its command line, which the Settings can't turn on.
  noRouteWith(off, {
    reason: "SkyDemon routes are off: it was started with -no-route",
  });
  await poll(o.s);
  assert.equal(
    o.s.status.get(),
    "SkyDemon routes are off: SkyDemonConnect was started with -no-route",
  );
});

test("Sender: while SkyDemonConnect doesn't answer, a route that is no route for the flight isn't shown as its own", async () => {
  const box = { route: OLD_ROUTE, timers: [15000] };
  const { s, values } = routeSender(box);
  values["PLANE LONGITUDE"] = 8;
  await poll(s);
  assert.equal(s.noRoute.get(), "EDBB (no route)");
  box.offline = true;
  for (let i = 0; i < 3; i++) {
    await poll(s);
  }
  assert.notEqual(s.failing, null);
  assert.equal(s.details.get().route.id, "r");
  assert.equal(s.shows(s.details.get().route), false);
  assert.equal(s.noRoute.get(), "EDBB (no route)");
});

test("Sender: a move while SkyDemonConnect doesn't answer is taken once it answers, once, and sets up the route sent before at its start there", async () => {
  const box = { route: FAR_OLD_ROUTE };
  const t = cockpitSender(box);
  await poll(t.s);
  assert.deepEqual(plain(t.all), EDAA_ALONE);
  // Sent with a tap: it counts, but starts elsewhere.
  t.s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 1);
  t.all.length = 0;
  box.offline = true;
  // Put at the route's start, 60 NM north, as SkyDemonConnect doesn't
  // answer.
  Object.assign(t.values, { "PLANE LATITUDE": 51, "PLANE LONGITUDE": 7 });
  await poll(t.s);
  await poll(t.s);
  const moves = () =>
    t.logged.log.filter((l) => l.includes("moved on the ground")).length;
  assert.equal(moves(), 0);
  box.offline = false;
  await poll(t.s);
  // Once a route plugin would have asked again, see settleUntil.
  t.clock.now += 45000;
  await poll(t.s);
  assert.equal(moves(), 1);
  assert.deepEqual(t.all[0], ["K:AP_ALT_VAR_SET_ENGLISH", 4500]);
  assert.match(t.s.setupStatus.get(), /^Cockpit set 01:00Z: ALT 4500, /);
});

test("Sender: the set-up without a route looks for no airport once a route's set-up ran", async () => {
  const { s } = routeSender({ route: ROUTE });
  await poll(s);
  s.setup.over = false;
  s.setup.waiting = null;
  s.setup.airportAt = -1;
  assert.equal(s.setup.airportDue(false), true);
  s.setup.over = true;
  assert.equal(s.setup.airportDue(false), false);
  // A tap sets the airport up anew all the same.
  assert.equal(s.setup.airportDue(false, true), true);
});

test("Sender: a flight without a route is named by the airport of its landing within 5 NM of the touchdown, as at a big airport", async () => {
  // EDCC 3.5 NM north of where the aircraft lands, at 7.5° E.
  const box = {
    route: OLD_ROUTE,
    timers: [15000],
    facilities: AIRPORTS.concat([simFac("A", "EDCC", 50 + 3.5 / 60, 7.5)]),
  };
  const { s, values } = routeSender(box);
  values["PLANE LONGITUDE"] = 8;
  await poll(s);
  Object.assign(values, {
    "SIM ON GROUND": 0,
    "GROUND VELOCITY": 90,
    "PLANE ALT ABOVE GROUND": 1000,
  });
  for (const lon of [7.9, 7.7, 7.55]) {
    values["E:ZULU TIME"] += 1;
    values["PLANE LONGITUDE"] = lon;
    s.tick();
    await poll(s);
  }
  Object.assign(values, {
    "SIM ON GROUND": 1,
    "GROUND VELOCITY": 40,
    "PLANE ALT ABOVE GROUND": 0,
    "PLANE LONGITUDE": 7.5,
  });
  values["E:ZULU TIME"] += 1;
  s.tick();
  await poll(s);
  assert.equal(s.noRoute.get(), "EDBB → EDCC (no route)");
});

test("Sender: after a move on the ground, a route counts only where it starts where the aircraft stands now, also one saved during the flight", async () => {
  // Saved during the flight at EDAA, counting there; moved 39 NM.
  const box = { route: null };
  const t = startedElsewhere(box);
  t.values["PLANE LONGITUDE"] = 7;
  await poll(t.s);
  box.route = ROUTE;
  await poll(t.s);
  assert.equal(t.s.counts(t.s.route), true);
  t.values["PLANE LONGITUDE"] = 6;
  await poll(t.s);
  assert.equal(t.s.counts(t.s.route), false);
  assert.equal(t.s.status.get(), noRoute(39));
  // How far away it starts, anew as the aircraft flies away.
  Object.assign(t.values, { "SIM ON GROUND": 0, "PLANE LONGITUDE": 5.5 });
  await poll(t.s);
  assert.equal(t.s.status.get(), noRoute(58));

  // So too after an older route that was none came first.
  const two = {
    route: Object.assign({}, OLD_ROUTE, {
      id: "o",
      points: ROUTE.points.map((p) => Object.assign({}, p, { lon: p.lon + 2 })),
    }),
  };
  const u = startedElsewhere(two);
  u.values["PLANE LONGITUDE"] = 7;
  await poll(u.s);
  assert.equal(u.s.counts(u.s.route), false);
  two.route = ROUTE;
  await poll(u.s);
  assert.equal(u.s.counts(u.s.route), true);
  u.values["PLANE LONGITUDE"] = 6;
  await poll(u.s);
  assert.equal(u.s.counts(u.s.route), false);
  // Saved again after the move: it counts.
  two.route = Object.assign({}, ROUTE, { savedAt: ROUTE.savedAt + 1 });
  await poll(u.s);
  assert.equal(u.s.counts(u.s.route), true);
});

test("Sender: a move while SkyDemonConnect's answer tells nothing yet is decided with the first that tells", async () => {
  const box = { route: OLD_ROUTE };
  const t = startedElsewhere(box);
  t.values["PLANE LONGITUDE"] = 7;
  await poll(t.s);
  assert.equal(t.s.counts(t.s.route), true);
  noRouteWith(box, { reason: "SkyDemon's routes are still being read" });
  t.values["PLANE LONGITUDE"] = 6;
  await poll(t.s);
  assert.equal(t.s.movePending, true);
  delete box.fetch;
  await poll(t.s);
  assert.equal(t.s.movePending, false);
  assert.equal(t.s.counts(t.s.route), false);
  assert.equal(t.s.status.get(), noRoute(39));
  assert.equal(
    t.logged.log.filter((l) => l.includes("moved on the ground")).length,
    1,
  );
});

test("Sender: a route counted with a tap stays counted as another route comes and goes, until a move", async () => {
  const box = { route: OLD_ROUTE };
  const t = startedElsewhere(box);
  await poll(t.s);
  t.s.sendNewest();
  await settle();
  await poll(t.s);
  assert.equal(t.s.counts(t.s.route), true);
  box.route = Object.assign({}, ROUTE, { id: "b" });
  await poll(t.s);
  t.s.sendNewest();
  await settle();
  await poll(t.s);
  assert.equal(box.sent.length, 2);
  box.route = OLD_ROUTE;
  await poll(t.s);
  assert.equal(t.s.counts(t.s.route), true);
  assert.equal(t.s.noRoute.get(), "");
  // Moved with b, the route tapped last, as the newest.
  box.route = Object.assign({}, ROUTE, { id: "b" });
  await poll(t.s);
  assert.equal(t.s.counts(t.s.route), true);
  t.values["PLANE LONGITUDE"] = 5;
  await poll(t.s);
  assert.equal(t.s.counts(t.s.route), false);
});

test("Sender: moved while the set-up without a route waits, the airport where the aircraft stands now sets up, not the one left", async () => {
  const box = {
    route: FAR_OLD_ROUTE,
    facilities: NAV_FACILITIES.slice(0, 1).concat([EDBB_TOWER]),
  };
  const t = cockpitSender(box, { "GROUND VELOCITY": 10 });
  await poll(t.s);
  assert.equal(t.s.setup.waiting.route.id, "airport:EDAA");
  t.values["PLANE LONGITUDE"] = 8;
  await poll(t.s);
  t.values["GROUND VELOCITY"] = 0;
  await poll(t.s);
  await poll(t.s);
  assert.deepEqual(comActives(t.all), EDBB_ACTIVES);
  assert.match(t.s.setupLines.get()[0], /^For EDBB, without a route: /);
});

test("Sender: set up without a route, then moved to the route's start: sent and set up there once", async () => {
  const box = { route: FAR_OLD_ROUTE };
  const t = cockpitSender(box);
  await poll(t.s);
  t.all.length = 0;
  Object.assign(t.values, { "PLANE LATITUDE": 51, "PLANE LONGITUDE": 7 });
  for (let i = 0; i < 4; i++) {
    await poll(t.s);
  }
  assert.equal(box.sent.length, 1);
  assert.deepEqual(
    t.all.filter(([e]) => e === "K:AP_ALT_VAR_SET_ENGLISH"),
    [["K:AP_ALT_VAR_SET_ENGLISH", 4500]],
  );
  assert.equal(t.s.setUpThere, "");
});

// A second aerodrome with a Tower and an ATIS at each end, by code.
const towered = (code, lat, lon) =>
  Object.assign(simFac("A", code, lat, lon), {
    frequencies: EDBB_TOWER.frequencies,
  });

// From EDCC, 60 NM north of EDBB, to EDDD: the next leg, saved in flight.
const NEXT_LEG = Object.assign({}, LEVEL_ROUTE, {
  id: "next",
  name: "Cc - Dd",
  savedAt: LEVEL_ROUTE.savedAt + 60000,
  points: [
    { lat: 51, lon: 8, aerodrome: true, type: "Aerodrome" },
    { lat: 51, lon: 8.5, type: "ReportingPoint", levelFt: 5500 },
    { lat: 51, lon: 9, aerodrome: true, type: "Aerodrome" },
  ],
});

/**
 * A sender of box, whose route is LEVEL_ROUTE, sent and set up at EDAA,
 * with the facilities of all four aerodromes.
 */
async function fourFields(box) {
  box.route = LEVEL_ROUTE;
  box.facilities = NAV_FACILITIES.slice(0, 1).concat([
    EDBB_TOWER,
    towered("EDCC", 51, 8),
    towered("EDDD", 51, 9),
  ]);
  const t = autopilotSender(box);
  Object.assign(t.values, {
    "COM AVAILABLE:1": 1,
    "COM AVAILABLE:2": 1,
    "KOHLSMAN SETTING MB:1": 1013.25,
    "SEA LEVEL PRESSURE": 1018.2,
  });
  await poll(t.s);
  assert.equal(box.sent.length, 1);
  assert.deepEqual(t.keys, [3500]);
  return t;
}

test("Sender: after a landing, a move on the ground is a start: the route from where the leg began sets up there, said to be sent, and not as after the landing", async () => {
  const box = {};
  const t = await fourFields(box);
  const handed = "Handed to the avionics at 01:00Z";
  assert.equal(t.s.status.get(), handed);
  // Lifting off right at EDAA, where the leg begins.
  t.values["E:ZULU TIME"] += 1;
  t.s.tracker.tick(null);
  Object.assign(t.values, {
    "SIM ON GROUND": 0,
    "GROUND VELOCITY": 90,
    "PLANE ALT ABOVE GROUND": 1000,
    "PLANE LONGITUDE": 7.01,
  });
  await efbLandedAtEnd(t);
  await efbTurnAround(t);
  await poll(t.s);
  // EDBB, where the route flown doesn't start, alone.
  assert.match(t.s.status.get(), /^EDAA-EDBB flown\. /);
  await efbAvionicsAgain(t, box);
  assert.match(t.s.setupLines.get()[0], /^For EDBB, without a route: /);
  // Back to EDAA, e.g. with MSFS's airport selection.
  const logged = t.logged.log.length;
  t.values["PLANE LONGITUDE"] = 7;
  for (let i = 0; i < 4; i++) {
    t.look();
    await poll(t.s);
  }
  assert.deepEqual(t.keys, [3500, 3500]);
  assert.match(t.s.setupStatus.get(), /^Cockpit set 01:00Z: ALT 3500/);
  assert.doesNotMatch(
    t.logged.log.slice(logged).join("\n"),
    /waiting until the aircraft is parked|starts near where the aircraft took off/,
  );
  // Sent before, once: the page says so again.
  assert.equal(box.sent.length, 1);
  assert.equal(t.s.status.get(), handed);
  assert.equal(t.s.sent.get(), true);
});

test("Sender: moved away and back on the ground without flying, the page says again that the route was sent", async () => {
  const box = {};
  const t = await fourFields(box);
  t.values["PLANE LONGITUDE"] = 8;
  await poll(t.s);
  assert.match(t.s.status.get(), /^No route for this flight: /);
  t.values["PLANE LONGITUDE"] = 7;
  await poll(t.s);
  assert.equal(t.s.status.get(), "Handed to the avionics at 01:00Z");
  assert.equal(box.sent.length, 1);
});

test("Sender: flown back to the start of a route sent, landed and turned around there, the page says again that it was sent", async () => {
  const box = {};
  const t = await fourFields(box);
  await efbLandedAtEnd(t);
  await efbTurnAround(t);
  await poll(t.s);
  assert.match(t.s.status.get(), /^EDAA-EDBB flown\. /);
  await efbFlyAlong(t, [7.8, 7.5, 7.2]);
  Object.assign(t.values, {
    "SIM ON GROUND": 1,
    "GROUND VELOCITY": 40,
    "PLANE ALT ABOVE GROUND": 0,
    "PLANE LONGITUDE": 7,
  });
  t.look();
  await poll(t.s);
  await efbTurnAround(t);
  assert.equal(t.s.counts(t.s.route), true);
  assert.equal(t.s.status.get(), "Handed to the avionics at 01:00Z");
  assert.equal(box.sent.length, 1);
});

test("Sender: the next leg's route, saved in flight, is sent and set up once the aircraft is moved to its start after the landing, also with the set-up off", async () => {
  for (const on of [true, false]) {
    const box = {};
    const t = await fourFields(box);
    box.route = Object.assign({}, NEXT_LEG, { cockpitSetup: on });
    await efbLandedAtEnd(t);
    await efbTurnAround(t);
    await poll(t.s);
    assert.equal(box.sent.length, 1);
    t.values["PLANE LATITUDE"] = 51;
    for (let i = 0; i < 4; i++) {
      t.look();
      await poll(t.s);
    }
    assert.equal(box.sent.length, 2);
    assert.equal(t.s.sentId, "next");
    assert.equal(t.s.status.get(), "Handed to the avionics at 01:00Z");
    // Once, the set-up of the send.
    assert.deepEqual(t.keys, on ? [3500, 5500] : [3500]);
  }
});

test("Sender: moved to the start of a route not sent, it is left to a route plugin that loads the routes, or had it", async () => {
  // The G1000 loads the routes: nothing is sent, nor set up.
  const box = { g1000: true };
  box.route = FAR_OLD_ROUTE;
  const t = cockpitSender(box);
  await poll(t.s);
  Object.assign(t.values, { "PLANE LATITUDE": 51, "PLANE LONGITUDE": 7 });
  for (let i = 0; i < 3; i++) {
    await poll(t.s);
  }
  assert.deepEqual(box.sent, []);
  assert.deepEqual(t.all, []);
  // It gave the route up where the aircraft stood before: it may load it
  // anew after the move, so the app leaves it to Send.
  const gone = { g1000: true, route: FAR_OLD_ROUTE };
  const u = cockpitSender(gone);
  await poll(u.s);
  gone.g1000 = false;
  await pollGone(u.s, u.clock);
  u.all.length = 0;
  Object.assign(u.values, { "PLANE LATITUDE": 51, "PLANE LONGITUDE": 7 });
  for (let i = 0; i < 3; i++) {
    await poll(u.s);
  }
  assert.deepEqual(gone.sent, []);
  assert.deepEqual(u.all, []);
  assert.equal(u.s.canSend.get(), true);
});

test("Sender: a route saved again while its set-up looks for the departure keeps what the pilot changed since the airport's set-up", async () => {
  const box = {
    route: FAR_OLD_ROUTE,
    timers: [15000, 1000, 2000, 500],
    caught: {},
  };
  const t = cockpitSender(box);
  await poll(t.s);
  assert.deepEqual(plain(t.all), EDAA_ALONE);
  await readAgain(box);
  t.values["COM ACTIVE FREQUENCY:1"] = 122.5;
  // The route's first lookup of its departure waits.
  const setup = t.s.setup;
  const look = setup.withDeparture;
  let release = () => {};
  const held = new Promise((resolve) => {
    release = () => resolve(undefined);
  });
  let looks = 0;
  setup.withDeparture = async function (...args) {
    looks++;
    if (looks === 1) {
      await held;
    }
    return look.apply(this, args);
  };
  box.route = NAV_ROUTE;
  await poll(t.s);
  assert.equal(looks, 1);
  box.route = navSavedAgain(1, 20);
  await poll(t.s);
  release();
  await settle();
  await poll(t.s);
  await settle();
  assert.equal(looks, 2);
  assert.match(t.s.setupStatus.get(), /^Cockpit set 01:00Z: ALT /);
  assert.equal(t.values["COM ACTIVE FREQUENCY:1"], 122.5);
  assert.ok(
    t.s.setupLines
      .get()
      .includes(
        "COM1 122.500 stays, not set to 121.855: you changed it after the set-up",
      ),
  );
});

test("Sender: SkyDemon routes turned off while the set-up without a route waits: it is forgotten, as a route's is, and set up once they are on again", async () => {
  const box = { route: FAR_OLD_ROUTE };
  const t = cockpitSender(box, { "GROUND VELOCITY": 10 });
  await poll(t.s);
  assert.equal(t.s.setup.waiting.route.id, "airport:EDAA");
  noRouteWith(box, {
    reason: "SkyDemon routes are off: tick them in Settings and restart",
  });
  await poll(t.s);
  await poll(t.s);
  t.values["GROUND VELOCITY"] = 0;
  await poll(t.s);
  await poll(t.s);
  assert.deepEqual(t.all, []);
  assert.equal(t.s.setup.waiting, null);
  // On again, the newest still starts elsewhere.
  box.fetch = null;
  await poll(t.s);
  await poll(t.s);
  assert.deepEqual(plain(t.all), EDAA_ALONE);
});

test("Sender: a route tapped away from its start still sets up there after a move and another tap that fails", async () => {
  const box = { route: FAR_OLD_ROUTE, caught: {} };
  const t = cockpitSender(box);
  await poll(t.s);
  t.s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 1);
  // Moved to 6 NM from its start, not to it.
  t.values["PLANE LATITUDE"] = 50.9;
  await poll(t.s);
  await poll(t.s);
  assert.equal(t.s.counts(t.s.route), false);
  box.sendFails = true;
  t.s.sendNewest();
  await settle();
  assert.match(t.s.status.get(), /^Not sent /);
  box.sendFails = false;
  t.all.length = 0;
  // Taxied 3 NM towards it, no move.
  t.values["PLANE LATITUDE"] = 50.95;
  for (let i = 0; i < 4; i++) {
    await poll(t.s);
  }
  assert.equal(box.sent.length, 1);
  assert.deepEqual(
    t.all.filter(([e]) => e === "K:AP_ALT_VAR_SET_ENGLISH"),
    [["K:AP_ALT_VAR_SET_ENGLISH", 4500]],
  );
});

test("Sender: a tap on Send of no route for the flight sets the airport up now, and the route's own at its start, keeping the pilot's changes; in flight, not anew", async () => {
  // Saved before the flight, starting 6 NM north of EDAA.
  const near = Object.assign({}, NAV_ROUTE, {
    id: "near",
    savedAt: 1,
    points: NAV_ROUTE.points.map((p, i) =>
      i === 0 ? Object.assign({}, p, { lat: 50.1 }) : p,
    ),
  });
  const box = {
    route: near,
    timers: [15000, 1000, 2000, 500],
    caught: {},
  };
  const t = cockpitSender(box);
  await poll(t.s);
  assert.equal(t.s.counts(t.s.route), false);
  t.all.length = 0;
  t.s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 1);
  // The airport anew, but the receive, on already; not the route's.
  assert.deepEqual(
    plain(t.all),
    EDAA_ALONE.filter(([e]) => !/RECEIVE/.test(e)),
  );
  assert.equal(t.s.setUpThere, "tap");
  t.all.length = 0;
  await readAgain(box);
  t.values["COM ACTIVE FREQUENCY:2"] = 124.0;
  // Taxied 3 NM north, within 5 NM of its start, no move: set up there.
  t.values["PLANE LATITUDE"] = 50.05;
  await poll(t.s);
  await poll(t.s);
  assert.deepEqual(t.all[0], ["K:AP_ALT_VAR_SET_ENGLISH", 4500]);
  assert.ok(
    t.s.setupLines
      .get()
      .includes(
        "COM2 124.000 stays, not set to 121.500: you changed it after the set-up",
      ),
  );
  assert.equal(t.s.setUpThere, "");

  // Tapped in flight: sent, the set-up not anew, as before.
  const air = { route: near };
  const a = cockpitSender(air);
  await poll(a.s);
  Object.assign(a.values, { "SIM ON GROUND": 0, "GROUND VELOCITY": 90 });
  await poll(a.s);
  a.values["PLANE LONGITUDE"] = 7.1;
  await poll(a.s);
  a.all.length = 0;
  a.s.sendNewest();
  await settle();
  assert.equal(air.sent.length, 1);
  assert.deepEqual(a.all, []);
  assert.ok(
    a.logged.log.some((l) =>
      /cockpit set-up not started over with the tap: the aircraft has flown/.test(
        l,
      ),
    ),
  );
});

test("startsElsewhere: a route saved before the flight, starting elsewhere, at the flight's start on the ground, not flown", () => {
  const values = {
    "SIM ON GROUND": 1,
    "PLANE LATITUDE": 50,
    "PLANE LONGITUDE": 6,
  };
  const { startsElsewhere } = app(values);
  const route = OLD_ROUTE;
  const seen = { flew: false, at: null };
  assert.equal(startsElsewhere(route, 1000000, seen), true);
  assert.equal(
    startsElsewhere(route, 1000000, { flew: true, at: null }),
    false,
  );
  assert.equal(
    startsElsewhere(
      Object.assign({}, route, { savedAt: 2000000 }),
      1000000,
      seen,
    ),
    false,
  );
  values["SIM ON GROUND"] = 0;
  assert.equal(startsElsewhere(route, 1000000, seen), false);
  values["SIM ON GROUND"] = 1;
  values["PLANE LONGITUDE"] = 7;
  assert.equal(startsElsewhere(route, 1000000, seen), false);
});

test("Sender: no route for the flight doesn't count once flown and landed at its start, before the turnaround", async () => {
  const box = { route: OLD_ROUTE };
  const { s, values } = routeSender(box);
  values["PLANE LONGITUDE"] = 6;
  await poll(s);
  assert.equal(s.counts(s.route), false);
  Object.assign(values, { "SIM ON GROUND": 0, "GROUND VELOCITY": 90 });
  await poll(s);
  values["PLANE LONGITUDE"] = 6.5;
  await poll(s);
  Object.assign(values, {
    "SIM ON GROUND": 1,
    "GROUND VELOCITY": 5,
    "PLANE LONGITUDE": 7,
  });
  await poll(s);
  await poll(s);
  assert.equal(s.counts(s.route), false);
  assert.deepEqual(box.sent, []);
});

test("Sender: without a route, the airport where the aircraft stands is looked for once, not with each answer", async () => {
  const box = { timers: [15000] };
  noRouteWith(box, {});
  const { s } = routeSender(box);
  await poll(s);
  const seq = s.airports.seq;
  await poll(s);
  await poll(s);
  assert.equal(s.airports.seq, seq);
});

test("CockpitSetup.airportDue: not while a set-up looks for its departure, nor in the air", async () => {
  const { s, values } = routeSender({ route: ROUTE });
  await poll(s);
  const setup = s.setup;
  setup.over = false;
  setup.waiting = null;
  setup.airportAt = -1;
  assert.equal(setup.airportDue(false), true);
  setup.looking = true;
  assert.equal(setup.airportDue(false), false);
  setup.looking = false;
  values["SIM ON GROUND"] = 0;
  assert.equal(setup.airportDue(false), false);
  values["SIM ON GROUND"] = 1;
  assert.equal(setup.airportDue("after the landing"), false);
});

test("Sender: after the set-up without a route, a route saved during the flight away from its start is still to set up at its start", async () => {
  const box = { route: FAR_OLD_ROUTE };
  const t = cockpitSender(box);
  await poll(t.s);
  assert.equal(t.s.setup.over, true);
  assert.equal(t.s.setup.routeRan(), false);
  box.route = Object.assign({}, FAR_OLD_ROUTE, {
    id: "far2",
    savedAt: 2000000,
  });
  await poll(t.s);
  await poll(t.s);
  assert.equal(t.s.counts(t.s.route), true);
  assert.match(
    t.s.page.get().later,
    /^Will be loaded at the route's start \(60 NM away\)$/,
  );
});

test("Sender: the route flown, kept shown after a turnaround, goes as another route comes; a move of 6 NM from the stand is decided anew", async () => {
  const setUp = async () => {
    const box = {
      route: LEVEL_ROUTE,
      facilities: [NAV_FACILITIES[0], EDBB_TOWER],
    };
    const t = autopilotSender(box);
    Object.assign(t.values, { "COM AVAILABLE:1": 1, "COM AVAILABLE:2": 1 });
    await poll(t.s);
    await efbLandedAtEnd(t);
    await efbTurnAround(t);
    assert.notEqual(t.s.keptFlown, null);
    return { box, t };
  };
  const { box, t } = await setUp();
  box.route = Object.assign({}, TURN_ROUTE, { id: "x" });
  await poll(t.s);
  assert.equal(t.s.keptFlown, null);

  const m = await setUp();
  m.t.values["PLANE LATITUDE"] = 50.1;
  await poll(m.t.s);
  assert.equal(
    m.t.logged.log.filter((l) => l.includes("moved on the ground")).length,
    1,
  );
});

test("nmText: to a tenth below 10 NM, else whole, just beyond NEAR_START_M rounded up, never to its 5.0, in both scripts", () => {
  for (const file of [
    "efb_ui/efb_apps/SkyDemonConnect/SkyDemonConnect.js",
    "SkyDemonConnect/route-plugin.js",
  ]) {
    const { nmText, METERS_PER_NM, NEAR_START_M } = load(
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
      ["nmText", "METERS_PER_NM", "NEAR_START_M"],
    );
    assert.equal(NEAR_START_M, 5 * METERS_PER_NM, file);
    for (const [nm, want] of [
      [5.01, "5.1"],
      [5.02, "5.1"],
      [5.04, "5.1"],
      // Within NEAR_START_M, as it counts.
      [5, "5.0"],
      [4.96, "5.0"],
      [5.34, "5.3"],
      [5.36, "5.4"],
      [9.94, "9.9"],
      [9.96, "10"],
      [15.04, "15"],
      [120.4, "120"],
    ]) {
      assert.equal(nmText(nm * METERS_PER_NM), want, file + ": " + nm);
    }
  }
});

test("Sender: a route that ends where the aircraft is parked says so, with what to do, amber once saved for this flight", async () => {
  const SWAPPED =
    "EDAA-EDBB ends here. To fly it from here, reverse it in SkyDemon and save it";
  // On the ground at the end of ROUTE, 39 NM from its start: what the page
  // says of route, SimVars values, with box besides.
  const swapped = async (route, values, box) => {
    const t = routeSender(Object.assign({ route }, box));
    Object.assign(t.values, { "PLANE LONGITUDE": 8 }, values);
    await poll(t.s);
    await poll(t.s);
    return Object.assign(t, { said: plain(t.s.page.get().swapped) });
  };
  const NEW_ROUTE = Object.assign({}, ROUTE, { savedAt: 2000000 });

  const old = await swapped(OLD_ROUTE);
  assert.deepEqual(old.said, { text: SWAPPED, warn: false });
  // What the page says of the route itself stays, for once it left.
  assert.equal(old.s.status.get(), noRoute(39));
  // Saved for this flight: a warning, also the notification.
  const now = await swapped(NEW_ROUTE);
  assert.deepEqual(now.said, { text: SWAPPED, warn: true });
  assert.deepEqual(
    now.live.map((n) => [n.description, n.style]),
    [[SWAPPED, "warning"]],
  );
  // In the air: as any route saved in flight.
  now.values["SIM ON GROUND"] = 0;
  now.s.refreshPage();
  assert.equal(now.s.page.get().swapped, null);
  assert.equal(now.s.status.get(), OFFERED);

  const at = (lon) => Object.assign({}, ROUTE.points[0], { lon });
  const ends = (route, end) =>
    Object.assign({}, route, {
      points: ROUTE.points.slice(0, -1).concat(at(end)),
    });
  for (const [what, route, values, box] of [
    // 5.4 NM from its end.
    ["not at its end", OLD_ROUTE, { "PLANE LONGITUDE": 7.86 }],
    ["neither at its start nor its end", NEW_ROUTE, { "PLANE LONGITUDE": 6 }],
    // Airports 3.9 NM apart, both within 5 NM.
    ["close together", ends(NEW_ROUTE, 7.1), { "PLANE LONGITUDE": 7.1 }],
    ["a round trip", ends(NEW_ROUTE, 7), { "PLANE LONGITUDE": 7 }],
    // Also where it waits for the pilot, who answered KEEP there.
    ...[7, 7.1].map((lon) => [
      "kept at its start, " + lon,
      Object.assign(ends(NEW_ROUTE, lon), { routeState: "kept" }),
      { "PLANE LONGITUDE": lon },
      { g1000: true },
    ]),
    // Another route of its file may start here.
    ["picked", Object.assign({}, NEW_ROUTE, { picked: true })],
    [
      "too many points for the avionics",
      Object.assign({}, NEW_ROUTE, { routeState: "tooMany" }),
      {},
      { g1000: true },
    ],
    ["in the air", NEW_ROUTE, { "SIM ON GROUND": 0 }],
  ]) {
    const t = await swapped(route, values, box);
    assert.equal(t.said, null, what);
  }

  // Sent all the same, also where that failed.
  for (const [sendFails, said] of [
    [false, "Handed to the avionics at 01:00Z"],
    [true, "Not sent (MSFS error)"],
  ]) {
    const t = await swapped(OLD_ROUTE, {}, { sendFails });
    assert.notEqual(t.said, null);
    t.s.sendNewest();
    await settle();
    assert.equal(t.s.status.get(), said);
    assert.equal(t.s.page.get().swapped, null);
  }

  // Just flown here: not from the landing on, nor in the turnaround, though
  // it waits for a tap.
  const kept = Object.assign({}, OLD_ROUTE, { routeState: "kept" });
  const t = routeSender({ route: kept, g1000: true });
  await poll(t.s);
  // Lifting off right at its start.
  t.values["E:ZULU TIME"] += 1;
  t.s.tracker.tick(null);
  Object.assign(t.values, {
    "SIM ON GROUND": 0,
    "GROUND VELOCITY": 90,
    "PLANE ALT ABOVE GROUND": 1000,
    "PLANE LONGITUDE": 7.01,
  });
  await efbLandedAtEnd(t);
  assert.equal(t.s.page.get().send, true);
  assert.equal(t.s.page.get().swapped, null);
  await efbTurnAround(t);
  assert.match(t.s.status.get(), /^EDAA-EDBB flown\. /);
  assert.equal(t.s.page.get().swapped, null);
});

test("Sender: a route that ends where the aircraft is parked, saved during the flight: between flights, and once an answer can't be read, the page says that alone, though the avionics still ask", async () => {
  const SAVED = Object.assign({}, ROUTE, {
    savedAt: 2000000,
    routeState: "asked",
  });
  for (const [what, says] of [
    [(t) => t.s.leaveFlight(), "Waiting for the flight to start"],
    [
      (t) => t.s.unreadableAnswer(new Error("no JSON")),
      "SkyDemonConnect's route can't be read",
    ],
  ]) {
    const t = routeSender({ route: SAVED, g1000: true });
    t.values["PLANE LONGITUDE"] = 8;
    await poll(t.s);
    await poll(t.s);
    assert.equal(t.s.page.get().swapped.warn, true);
    what(t);
    assert.equal(t.s.page.get().asked, true);
    assert.equal(t.s.status.get(), says);
    assert.equal(t.s.page.get().swapped, null, says);
  }
});

test("Sender: the way back saved at the start of the way out, also one the avionics never took: nothing of reversing it", async () => {
  const back = (box) =>
    Object.assign({}, box.route, {
      id: "back",
      name: "EDBB-EDAA",
      savedAt: 2000000,
      points: ROUTE.points.slice().reverse(),
      routeState: box.g1000 ? "asked" : "",
    });
  const way = (routeState) =>
    Object.assign({}, ROUTE, { savedAt: 1500000, routeState });
  for (const [what, box, says] of [
    ["sent", { route: way("") }, /^Handed to the avionics /],
    [
      "the send failed",
      { route: way(""), sendFails: true },
      /^Not sent \(MSFS error\)$/,
    ],
    ["kept", { route: way("kept"), g1000: true }, /not loaded: /],
  ]) {
    const t = routeSender(box);
    await poll(t.s);
    await poll(t.s);
    await settle();
    assert.match(t.s.status.get(), says, what);
    box.route = back(box);
    await poll(t.s);
    await poll(t.s);
    const page = t.s.page.get();
    assert.ok(page.send || page.asked, what);
    assert.equal(page.swapped, null, what);
    assert.ok(!t.live.some((n) => n.style === "warning"), what);
  }
});

test("Sender: another route to where the aircraft lands, saved in flight and never sent: planned for later, not flown, only where the avionics took the one of the flight", async () => {
  for (const [sendFails, says, swapped] of [
    [false, /^No route for this flight: /, true],
    [true, / flown\. /, false],
  ]) {
    const box = { route: Object.assign({}, ROUTE), sendFails };
    const t = routeSender(box);
    await poll(t.s);
    await poll(t.s);
    await settle();
    // Lifting off right at its start.
    t.s.tracker.tick(null);
    Object.assign(t.values, {
      "E:ZULU TIME": 3601,
      "SIM ON GROUND": 0,
      "GROUND VELOCITY": 90,
      "PLANE ALT ABOVE GROUND": 1000,
      "PLANE LONGITUDE": 7.01,
    });
    t.s.tracker.tick(null);
    const start = { name: "EDCC", type: "Aerodrome", lat: 51.2, lon: 8 };
    box.route = Object.assign({}, ROUTE, {
      id: "later",
      savedAt: 2000000,
      points: [start, ROUTE.points[ROUTE.points.length - 1]],
    });
    await efbLandedAtEnd(t);
    await efbTurnAround(t);
    assert.match(t.s.status.get(), says);
    assert.equal(!!t.s.page.get().swapped, swapped, "failed: " + sendFails);
  }
});
