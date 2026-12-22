// Unit tests of the EFB app's cockpit set-up as a whole: when it runs,
// waits, e.g. for the avionics' power or the airport at the route's
// start, gives way to a route plugin's or ends with its flight, and what
// it says. What it sets and when it sets again have files of their own:
// the other efb-cockpit-*.test.js. See load.js and efb-helpers.js.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  load,
  simVar,
  plain,
  quietConsole,
  queryEncoded,
  settle,
  escapeRe,
} = require("./load.js");
const {
  Subject,
  talking,
  SEARCH,
  FAC_TYPE,
  ROUTE,
  routeSender,
  poll,
  pollGone,
  saying,
  UNREADABLE,
} = require("./efb-helpers.js");
const {
  LEVEL_ROUTE,
  autopilotSender,
  AP_SET,
  ARMED,
  stable,
  NAV_FACILITIES,
  NAV_ROUTE,
  withoutAirport,
  cockpitSender,
  missingSender,
  comEvents,
  COM_EVENTS,
  lookingSender,
  noRouteWith,
  FAR_OLD_ROUTE,
} = require("./efb-cockpit-helpers.js");

test("Sender: a cockpit set-up read again that the page fails to show is logged, not left unhandled", async () => {
  const { s, logged } = routeSender({});
  const told = {
    summary: "",
    lines: ["Heading bug 093°"],
    ok: true,
    route: ROUTE,
    parts: [],
    failed: [],
    later: Promise.resolve(null),
  };
  told.later = Promise.resolve(Object.assign({}, told, { lines: ["again"] }));
  const show = s.showSetup.bind(s);
  s.showSetup = (text, lines, id) => {
    if (lines[0] === "again") {
      throw new Error("broken");
    }
    show(text, lines, id);
  };
  await s.saySetup(Promise.resolve(told));
  await settle();
  assert.ok(
    logged.error.includes(
      "[SkyDemonConnect] cockpit set-up read again, not shown: broken",
    ),
    logged.error.join("\n"),
  );
});

test("Sender: what was said of the cockpit set-up goes with the flight", async () => {
  const box = { route: LEVEL_ROUTE };
  const { s, values } = autopilotSender(box);
  await poll(s);
  assert.equal(s.setupStatus.get(), AP_SET);
  values["AUTOPILOT AVAILABLE"] = 0;
  box.state = 1;
  await poll(s);
  box.state = 3;
  await poll(s);
  assert.equal(box.sent.length, 2);
  assert.equal(s.setupStatus.get(), "Cockpit set-up 01:00Z: nothing set");
  // With why, on the page.
  assert.ok(s.setupLines.get().includes("Heading bug not set: no autopilot"));
});

test("Sender: what was said of the cockpit set-up goes as the flight is left, or with its route", async () => {
  const box = { route: LEVEL_ROUTE };
  const { s } = autopilotSender(box);
  await poll(s);
  assert.equal(s.setupStatus.get(), AP_SET);
  box.state = 1;
  await poll(s);
  assert.equal(s.setupStatus.get(), "");

  // A read back that comes once a newer route is shown says nothing.
  const held = { route: LEVEL_ROUTE, caught: {} };
  const t = autopilotSender(held);
  await poll(t.s);
  held.route = Object.assign({}, LEVEL_ROUTE, { id: "r2" });
  held.sendHangs = true;
  await poll(t.s);
  held.caught[2000]();
  await settle();
  assert.deepEqual(t.keys, [3500]);
  assert.equal(t.s.setupStatus.get(), "");
  assert.match(
    t.logged.log.join("\n"),
    /Autopilot altitude 3,500 ft: the route's first leg/,
  );
});

/**
 * autopilotSender's of box, cold and dark, its read back at once, the
 * timer of the avionics' power lasting kept in box.caught[5000].
 */
function coldSender(box) {
  Object.assign(box, { caught: {}, timers: [15000, 1000, 2000] });
  const t = autopilotSender(box);
  t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
  return t;
}

// What it does, cold and dark: it waits for the avionics' power, which
// the power signals tell.
const COLD_WAITS =
  "Cockpit set-up waits for the avionics' power" +
  ARMED +
  "\nPower: avionics bus 0 V, avionics circuit off, main bus 0 V," +
  " avionics master off, general panel off";

test("Sender: cockpit set-up, cold and dark, once the avionics' power lasted", async () => {
  const box = { route: LEVEL_ROUTE };
  const { s, keys, values } = coldSender(box);
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.deepEqual(keys, []);
  await poll(s);
  assert.deepEqual(keys, []);
  // Set once the power lasted, as the avionics boot.
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await poll(s);
  assert.deepEqual(keys, []);
  stable(box);
  await poll(s);
  assert.deepEqual(keys, [3500]);
  assert.equal(s.setupStatus.get(), AP_SET);

  // Not for a route no longer the newest by then, whose send hangs.
  const old = { route: LEVEL_ROUTE };
  const t = coldSender(old);
  await poll(t.s);
  old.route = Object.assign({}, LEVEL_ROUTE, { id: "r2" });
  old.sendHangs = true;
  await poll(t.s);
  t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await poll(t.s);
  stable(old);
  await poll(t.s);
  assert.deepEqual(t.keys, []);

  // Nor once a route plugin loads the routes.
  const g = { route: LEVEL_ROUTE };
  const u = coldSender(g);
  await poll(u.s);
  g.g1000 = true;
  await poll(u.s);
  u.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await poll(u.s);
  stable(g);
  await poll(u.s);
  assert.deepEqual(u.keys, []);
});

test("Sender: cockpit set-up waiting for the avionics' power stays through an answer that can't be read", async () => {
  const box = { route: LEVEL_ROUTE };
  const { s, keys, values, logged } = coldSender(box);
  await poll(s);
  await poll(s);
  assert.ok(s.setup.waiting);
  box.fetch = UNREADABLE;
  await poll(s);
  assert.equal(s.status.get(), "SkyDemonConnect's route can't be read");
  assert.equal(s.canSend.get(), false);
  await poll(s);
  delete box.fetch;
  await poll(s);
  assert.ok(s.setup.waiting);
  assert.doesNotMatch(logged.log.join("\n"), /answered without a route/);
  // Set up once the power lasted, as without the answer between.
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await poll(s);
  stable(box);
  await poll(s);
  assert.deepEqual(keys, [3500]);
});

test("Sender: cockpit set-up waiting for the avionics' power stays as SkyDemonConnect stops answering after an answer that can't be read, and sets up all the same", async () => {
  const box = { route: LEVEL_ROUTE };
  const { s, keys, values, logged } = coldSender(box);
  await poll(s);
  await poll(s);
  assert.ok(s.setup.waiting);
  box.fetch = UNREADABLE;
  await poll(s);
  assert.ok(s.setup.waiting);
  box.fetch = () => Promise.reject(new TypeError("Failed to fetch"));
  for (let i = 0; i < 3; i++) {
    await poll(s);
  }
  assert.match(s.status.get(), /^SkyDemonConnect isn't answering/);
  await poll(s);
  assert.equal(s.setupState.get(), COLD_WAITS);
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await poll(s);
  stable(box);
  await poll(s);
  assert.deepEqual(keys, [3500]);
  assert.equal(s.setupStatus.get(), AP_SET);
  assert.ok(!logged.log.some((l) => l.includes("forgotten")));
});

test("Sender: cockpit set-up, a flight left before the read back says nothing", async () => {
  const box = { route: LEVEL_ROUTE, caught: {} };
  const { s, keys } = autopilotSender(box);
  await poll(s);
  assert.deepEqual(keys, [3500]);
  box.state = 1;
  await poll(s);
  box.caught[2000]();
  await settle();
  assert.equal(s.setupStatus.get(), "");
});

test("Sender: a route the plugin failed to load for good sets nothing by itself, but sent with Send at its start, which the app then sets up", async () => {
  const box = { route: LEVEL_ROUTE, g1000: true };
  const { s, keys, clock } = autopilotSender(box);
  await poll(s);
  box.g1000 = false;
  await pollGone(s, clock);
  assert.deepEqual(keys, []);
  s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 1);
  assert.deepEqual(keys, [3500]);
  assert.equal(s.setupStatus.get(), AP_SET);
});

test("Sender: a route sent by itself at its start sets up the cockpit, all at once, and the page lists it", async () => {
  const box = { route: NAV_ROUTE };
  const { s, all, values } = cockpitSender(box);
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.deepEqual(plain(all), [
    ["K:AP_ALT_VAR_SET_ENGLISH", 4500],
    ["K:HEADING_BUG_SET", 93],
    ["K:VOR1_SET", 93],
    ["K:VOR2_SET", 93],
    ["K:BAROMETRIC", 0],
    ["K:COM2_RADIO_SET_HZ", 123130000],
    ["K:COM2_STBY_RADIO_SET_HZ", 121500000],
    ["K:COM_RADIO_SET_HZ", 121855000],
    ["K:COM_STBY_RADIO_SET_HZ", 121900000],
    ["K:COM1_RECEIVE_SELECT", 1],
    ["K:COM2_RECEIVE_SELECT", 1],
    ["K:NAV1_RADIO_SET_HZ", 115000000],
    ["K:NAV1_STBY_SET_HZ", 112300000],
    ["K:NAV2_RADIO_SET_HZ", 112300000],
    ["K:ADF_STBY_SET", 0x340500],
    // After BAROMETRIC, see qnhSet: 1018 hPa in sixteenths.
    ["K:KOHLSMAN_SET", 16288],
  ]);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
  assert.equal(values["KOHLSMAN SETTING MB:1"], 1018);
  assert.equal(
    s.setupStatus.get(),
    "Cockpit set 01:00Z: ALT 4500, HDG/CRS 093, QNH 1018, COM DEL/ATIS, NAV INN/LEG," +
      " ADF DR, fuel and payload",
  );
  assert.deepEqual(plain(s.setupLines.get()), [
    "Autopilot altitude 4,500 ft: the route's first leg",
    "Heading bug 093°: the first leg's magnetic course, 090° true, variation 3° W",
    "NAV1 course 093°: the leg to INN's magnetic course, 090° true, variation 3° W",
    "NAV2 course 093°: the leg to LEG's magnetic course, 090° true, variation 3° W",
    "Altimeter set to QNH 1018 hPa: the sim's sea-level pressure",
    "COM2 ATIS 123.130: EDAA's, of the sim's airport data",
    "COM2 standby guard 121.500",
    "COM1 Delivery 121.855: EDAA's, of the sim's airport data",
    "COM1 standby Ground 121.900: EDAA's, of the sim's airport data",
    "COM1 receive on",
    "COM2 receive on",
    "NAV1 115.00 INN: the route's first VOR",
    "NAV1 standby 112.30 LEG: the route's second VOR",
    "NAV2 112.30 LEG: the route's second VOR",
    "ADF standby 340.5 DR: the route's first NDB",
    "Fuel and payload, SkyDemon's: fuel 75.7 L (20.0 gal); payload on 2 stations",
    "NAV2 standby not set: no third VOR on the route",
  ]);
  // Once a flight.
  box.route = Object.assign({}, NAV_ROUTE, { id: "n2" });
  await poll(s);
  assert.equal(box.sent.length, 2);
  assert.equal(all.length, 16);
});

test("Sender: the route plugin's cockpit set-up, as SkyDemonConnect hands it on, is on the page while it loads the routes", async () => {
  const done =
    "Cockpit set: ALT 4500, HDG 093\nAutopilot altitude 4,500 ft: the route's first leg\nADF not set: no ADF";
  const box = {
    route: Object.assign({}, NAV_ROUTE, { cockpitSetupDone: done }),
    g1000: true,
    avionics: "G3000",
  };
  const { s, all } = cockpitSender(box);
  await poll(s);
  // The app sets nothing itself.
  assert.deepEqual(box.sent, []);
  assert.deepEqual(plain(all), []);
  assert.equal(
    s.setupStatus.get(),
    "The G3000: Cockpit set 01:00Z: ALT 4500, HDG 093",
  );
  assert.deepEqual(plain(s.setupLines.get()), [
    "Autopilot altitude 4,500 ft: the route's first leg",
    "ADF not set: no ADF",
  ]);
  // A newer route keeps it, and so does an answer without one, as the
  // route is deleted: it is of the flight.
  box.route = Object.assign({}, box.route, { id: "n2" });
  await poll(s);
  box.fetch = () =>
    Promise.resolve({
      ok: false,
      status: 404,
      headers: { get: (h) => (h === "Skydemonconnect-G1000" ? "G3000" : null) },
      text: () =>
        Promise.resolve(
          JSON.stringify({
            reason: "",
            cockpitSetup: true,
            cockpitSetupDone: done,
          }),
        ),
    });
  await poll(s);
  assert.equal(
    s.setupStatus.get(),
    "The G3000: Cockpit set 01:00Z: ALT 4500, HDG 093",
  );
  delete box.fetch;
  await poll(s);
  assert.equal(
    s.setupStatus.get(),
    "The G3000: Cockpit set 01:00Z: ALT 4500, HDG 093",
  );
  // Also once the plugin gave up a newer route for good, as
  // SkyDemonConnect then drops it with the plugin's header: until the
  // flight ends.
  box.route = Object.assign({}, NAV_ROUTE, { id: "n2" });
  box.g1000 = false;
  await poll(s);
  assert.deepEqual(box.sent, []);
  assert.equal(
    s.setupStatus.get(),
    "The G3000: Cockpit set 01:00Z: ALT 4500, HDG 093",
  );
  assert.notDeepEqual(plain(s.setupLines.get()), []);
  // Gone once the flight is left.
  box.state = 1;
  await poll(s);
  assert.equal(s.setupStatus.get(), "");
  assert.deepEqual(plain(s.setupLines.get()), []);
  // And as the plugin, still loading the routes, says nothing done: it
  // started over.
  box.state = 3;
  box.g1000 = true;
  box.route = Object.assign({}, NAV_ROUTE, { cockpitSetupDone: done });
  await poll(s);
  assert.notEqual(s.setupStatus.get(), "");
  box.route = NAV_ROUTE;
  await poll(s);
  assert.equal(s.setupStatus.get(), "");

  // Nor without the plugin: the app then sets up the cockpit itself.
  const alone = {
    route: Object.assign({}, NAV_ROUTE, { cockpitSetupDone: done }),
  };
  const t = cockpitSender(alone);
  await poll(t.s);
  assert.equal(alone.sent.length, 1);
  assert.match(
    t.s.setupStatus.get(),
    /^Cockpit set 01:00Z: ALT 4500, HDG\/CRS 093/,
  );
  await poll(t.s);
  assert.match(
    t.s.setupStatus.get(),
    /^Cockpit set 01:00Z: ALT 4500, HDG\/CRS 093/,
  );
});

test("Sender: a route plugin's set-up read again is on the page at its time, a later one at its own", async () => {
  const box = {
    route: Object.assign({}, NAV_ROUTE, {
      cockpitSetupDone: "Cockpit set: ALT 4500; not taken: HDG\nHDG not taken",
    }),
    g1000: true,
    avionics: "G3000",
  };
  const { s, values } = cockpitSender(box);
  await poll(s);
  const done = "Cockpit set: ALT 4500, HDG 093\nHDG 093 (set again)";
  // Read again a minute later, its summary changed: the same set-up.
  values["E:ZULU TIME"] = 3660;
  box.route = Object.assign({}, NAV_ROUTE, { cockpitSetupDone: done });
  await poll(s);
  assert.equal(
    s.setupStatus.get(),
    "The G3000: Cockpit set 01:00Z: ALT 4500, HDG 093",
  );
  // Its fuel totalizer's line, later: the same too.
  values["E:ZULU TIME"] = 4200;
  box.route = Object.assign({}, NAV_ROUTE, {
    cockpitSetupDone: done + "\nG3000 fuel totalizer set to 100.0 L",
  });
  await poll(s);
  assert.equal(
    s.setupStatus.get(),
    "The G3000: Cockpit set 01:00Z: ALT 4500, HDG 093",
  );
  // Another set-up, e.g. of the airport alone after the landing, between
  // two of the plugin's requests: at its own time, also where it says
  // "not taken", once the reads again of the one before are over.
  box.route = Object.assign({}, NAV_ROUTE, {
    cockpitSetupDone:
      "Cockpit set: QNH 1013; not taken: COM\nCOM1 Unicom 122.500 not taken",
  });
  await poll(s);
  assert.equal(
    s.setupStatus.get(),
    "The G3000: Cockpit set 01:10Z: QNH 1013; not taken: COM",
  );
  // Its read again, which says the value not taken anew, and one soon
  // after, of a route saved, whose lines say of other values.
  values["E:ZULU TIME"] = 4230;
  box.route = Object.assign({}, NAV_ROUTE, {
    cockpitSetupDone:
      "Cockpit set: QNH 1013, COM UNICOM\nCOM1 Unicom 122.500 (set again after the aircraft didn't take it at first)",
  });
  await poll(s);
  assert.equal(
    s.setupStatus.get(),
    "The G3000: Cockpit set 01:10Z: QNH 1013, COM UNICOM",
  );
  values["E:ZULU TIME"] = 4260;
  box.route = Object.assign({}, NAV_ROUTE, {
    cockpitSetupDone:
      "Cockpit set: ALT 4500, HDG 093, QNH 1013\nAutopilot altitude 4,500 ft",
  });
  await poll(s);
  assert.equal(
    s.setupStatus.get(),
    "The G3000: Cockpit set 01:11Z: ALT 4500, HDG 093, QNH 1013",
  );
});

test("Sender: a route plugin's later set-up, in an aircraft that never takes a value, is on the page at its own time", async () => {
  // Each set-up says that COM2 isn't taken: the airport alone after the
  // landing, and a route saved a minute later.
  const box = {
    route: Object.assign({}, NAV_ROUTE, {
      cockpitSetupDone:
        "Cockpit set: QNH 1013, COM UNICOM; not taken: COM2\nFor EDBB, without a route: after the landing\nAltimeter set to QNH 1013 hPa\nCOM2 guard 121.500 not taken by this aircraft",
    }),
    g1000: true,
    avionics: "G1000",
  };
  const { s, values } = cockpitSender(box);
  await poll(s);
  assert.equal(
    s.setupStatus.get(),
    "The G1000: Cockpit set 01:00Z: QNH 1013, COM UNICOM; not taken: COM2",
  );
  values["E:ZULU TIME"] += 60;
  box.route = Object.assign({}, NAV_ROUTE, {
    cockpitSetupDone:
      "Cockpit set: ALT 3000, HDG/CRS, QNH, COM; not taken: COM2\nAutopilot altitude 3,000 ft\nHeading bug 303°\nAltimeter set to QNH 1013 hPa\nCOM2 guard 121.500 not taken by this aircraft",
  });
  await poll(s);
  assert.equal(
    s.setupStatus.get(),
    "The G1000: Cockpit set 01:01Z: ALT 3000, HDG/CRS, QNH, COM; not taken: COM2",
  );
});

test("Sender: a route plugin's set-up read again, a value changed meanwhile or put back by the aircraft, is on the page at its time", async () => {
  // A radio that put back a frequency of its own after the set-up set
  // it, e.g. a GTN booting: changed meanwhile at the read back, set
  // again and taken 10 s later, which changes the MFD's line.
  const meanwhile =
    "Cockpit set: QNH 1013, COM ATIS\nCOM1 Ground 121.900: changed to 124.000 meanwhile\nCOM1 standby ATIS 123.125";
  const taken =
    "Cockpit set: QNH 1013, COM GND/ATIS\nCOM1 Ground 121.900 (set again after the aircraft didn't take it at first)\nCOM1 standby ATIS 123.125";
  // The radio put it back again, and the set-up was turned off since.
  const went =
    "Cockpit set: QNH 1013; not taken: COM\nCOM1 Ground went back to 124.000 after it was set, not set again: the set-up is off\nCOM1 standby ATIS 123.125";
  // An altimeter the aircraft put back after the read back, set again
  // and taken as rounded.
  const put =
    "Cockpit set: QNH 1012, COM GND/ATIS\nAltimeter 1012 hPa (set again after it changed to 1009 hPa)";
  const box = {
    route: Object.assign({}, NAV_ROUTE, { cockpitSetupDone: meanwhile }),
    g1000: true,
    avionics: "G1000",
  };
  const { s, values } = cockpitSender(box);
  await poll(s);
  const at = "The G1000: Cockpit set 01:00Z: QNH 1013, COM ";
  assert.equal(s.setupStatus.get(), at + "ATIS");
  for (const [done, line] of [
    [taken, at + "GND/ATIS"],
    [went, "The G1000: Cockpit set 01:00Z: QNH 1013; not taken: COM"],
    [put, "The G1000: Cockpit set 01:00Z: QNH 1012, COM GND/ATIS"],
  ]) {
    values["E:ZULU TIME"] += 30;
    box.route = Object.assign({}, NAV_ROUTE, { cockpitSetupDone: done });
    await poll(s);
    assert.equal(s.setupStatus.get(), line);
  }
});

test("Sender: off by SkyDemonConnect's switch, as its answers tell, the app sets up nothing", async () => {
  const box = { route: Object.assign({}, NAV_ROUTE, { cockpitSetup: false }) };
  const { s, all, values, logged } = cockpitSender(box);
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.deepEqual(plain(all), []);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], undefined);
  assert.equal(s.setupSwitch.on.get(), false);
  assert.equal(s.setupStatus.get(), "");
  assert.match(logged.log.join("\n"), /cockpit not set up: the set-up is off/);

  // Also without a route.
  const none = { route: null };
  const t = cockpitSender(none);
  none.fetch = () =>
    Promise.resolve({
      ok: false,
      status: 404,
      headers: { get: () => null },
      text: () => Promise.resolve('{"reason":"","cockpitSetup":false}\n'),
    });
  await poll(t.s);
  assert.equal(t.s.setupSwitch.on.get(), false);
  assert.equal(t.s.setup.on, false);
});

// NAV_ROUTE with its start at EDAA by its code, as SkyDemonConnect
// finds it among the sim's airports, and the sim's EDAA by its ICAO as
// MSFS has an airport's, without region, for a lookup by its code.
const CODE_ROUTE = Object.assign({}, NAV_ROUTE, {
  airports: ["EDAA", "", "", "", ""],
});
const EDAA_BY_CODE = Object.assign({}, NAV_FACILITIES[0], {
  icao: "A      EDAA ",
});

// The COM radios' frequencies set without the departure: COM2's active
// on guard alone.
const GUARD_ONLY = [["K:COM2_RADIO_SET_HZ", 121500000]];

test("Sender: the airport at the route's start that the sim's search missed is found by its code, sent and set up with it", async () => {
  const box = {
    route: CODE_ROUTE,
    misses: 1,
    facilities: [EDAA_BY_CODE].concat(NAV_FACILITIES.slice(1)),
  };
  const { s, all, logged } = missingSender(box);
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.deepEqual(plain(box.sent[0].departureAirport), { id: "EDAA" });
  assert.equal(s.status.get(), "Handed to the avionics at 01:00Z");
  assert.ok(
    logged.log.includes(
      "[SkyDemonConnect] point 1 (Aerodrome): no airport within 1 NM by" +
        " the sim's search, EDAA by its code",
    ),
  );
  assert.deepEqual(comEvents(all), COM_EVENTS);
});

test("Sender: a set-up of a route whose lookups found no airport at its start finds it by its code", async () => {
  // The sim answers neither the route's lookup by its code nor the one
  // again 30 s later within 10 s, as it still loads the flight.
  const box = {
    route: CODE_ROUTE,
    misses: Infinity,
    codeHangs: 2,
    facilities: [EDAA_BY_CODE].concat(NAV_FACILITIES.slice(1)),
    timers: [15000, 1000, 2000, 10000],
  };
  const { s, all, logged, clock } = missingSender(box);
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.equal(box.sent[0].departureAirport, undefined);
  assert.equal(
    s.status.get(),
    "Handed to the avionics at 01:00Z; 1 point not found yet, as positions",
  );
  // The set-up waits for the lookup again.
  assert.deepEqual(plain(all), []);
  clock.now += 31000;
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.deepEqual(comEvents(all), COM_EVENTS);
  assert.ok(
    logged.log.includes(
      "[SkyDemonConnect] cockpit set-up: no airport at the route's start" +
        " as it came, EDAA found now, by its code",
    ),
  );
  assert.ok(
    s.setupLines
      .get()
      .includes("COM2 ATIS 123.130: EDAA's, of the sim's airport data"),
  );
});

test("Sender: a set-up of a route whose lookup found no airport at its start, of no code, finds it by a search", async () => {
  const box = { route: NAV_ROUTE, misses: 1 };
  const { s, all, logged } = missingSender(box);
  await poll(s);
  // Sent with the start as a position: no code tells that the sim has
  // an airport there.
  assert.equal(box.sent.length, 1);
  assert.equal(box.sent[0].departureAirport, undefined);
  assert.equal(s.status.get(), "Handed to the avionics at 01:00Z");
  assert.deepEqual(comEvents(all), COM_EVENTS);
  assert.ok(
    logged.log.includes(
      "[SkyDemonConnect] cockpit set-up: no airport at the route's start" +
        " as it came, EDAA found now, by a search within 1 NM",
    ),
  );
});

test("Sender: a set-up done looking for its departure sets nothing once the aircraft taxies, the set-up is off or a newer route came", async () => {
  // Taxiing meanwhile: it tries again once stopped, and looks anew.
  const t = lookingSender();
  await poll(t.s);
  assert.equal(t.box.searches, 3);
  t.values["GROUND VELOCITY"] = 10;
  t.release();
  await settle();
  assert.deepEqual(plain(t.all), []);
  assert.match(t.s.setup.state, /^Cockpit not set up: taxiing\n/);
  assert.ok(
    t.logged.log.includes(
      "[SkyDemonConnect] cockpit not set up: taxiing, as it looked for the" +
        " departure; it set nothing, so it tries again",
    ),
  );
  t.values["GROUND VELOCITY"] = 0;
  await poll(t.s);
  assert.equal(t.box.searches, 4);
  assert.deepEqual(comEvents(t.all), COM_EVENTS);

  // Turned off meanwhile.
  const off = lookingSender();
  await poll(off.s);
  off.s.setup.on = false;
  off.release();
  await settle();
  assert.deepEqual(plain(off.all), []);
  assert.match(off.s.setup.state, /^Cockpit not set up: the set-up is off/);
  assert.equal(off.s.setup.over, false);

  // A newer route meanwhile: it is set up instead.
  const newer = lookingSender();
  await poll(newer.s);
  const n2 = Object.assign({}, NAV_ROUTE, { id: "n2" });
  assert.equal(
    await newer.s.setup.set(n2, NAV_FACILITIES[0], [], () => true, false),
    null,
  );
  newer.release();
  await settle();
  assert.deepEqual(plain(newer.all), []);
  assert.match(newer.s.setup.state, /^Cockpit not set up: a newer route came/);
  assert.equal(newer.s.setup.waiting.route.id, "n2");
  // As the newest, it is set up.
  newer.box.route = n2;
  await poll(newer.s);
  assert.deepEqual(comEvents(newer.all), COM_EVENTS);
  assert.equal(newer.s.setupLines.get().length > 0, true);

  // The same route sent again meanwhile, e.g. once its points were found.
  const same = lookingSender();
  await poll(same.s);
  assert.equal(
    await same.s.setup.set(NAV_ROUTE, NAV_FACILITIES[0], [], () => true, false),
    null,
  );
  same.release();
  await settle();
  assert.deepEqual(plain(same.all), []);
  assert.match(same.s.setup.state, /^Cockpit not set up: the route came again/);
  await poll(same.s);
  assert.deepEqual(comEvents(same.all), COM_EVENTS);
});

test("Sender: a flight left as the set-up looks for its departure leaves the next flight's lookup on", async () => {
  // The old flight's lookup ends as the next flight's set-up looks: a
  // route set meanwhile still waits for it, see CockpitSetup.set.
  const t = lookingSender();
  await poll(t.s);
  t.box.state = 1;
  await poll(t.s);
  t.s.setup.reset();
  t.s.setup.looking = true;
  t.release();
  await settle();
  assert.deepEqual(plain(t.all), []);
  assert.equal(t.s.setup.looking, true);
});

test("Sender: a set-up's lookup of the airport at the route's start again, within 20 s in all, says what got no answer", async () => {
  // The lookup by its code gets no answer in 10 s, the search none in
  // the 10 s left: the set-up says both.
  const box = {
    route: CODE_ROUTE,
    misses: 1,
    holdAt: 3,
    release: new Promise(() => {}),
    timers: [15000, 1000, 2000, 10000],
    advance: [10000],
  };
  const { s, all } = missingSender(box);
  const loader = s.facLoader;
  const get = loader.getFacility;
  // The route's own lookup by its code finds none; the set-up's, the
  // second, gets no answer.
  let codes = 0;
  loader.getFacility = (type, icao) =>
    icao.startsWith("A      ") && ++codes === 2
      ? new Promise(() => {})
      : get(type, icao);
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.equal(codes, 2);
  assert.deepEqual(comEvents(all), GUARD_ONLY);
  assert.ok(
    s.setupLines
      .get()
      .includes(
        "COM frequencies of the departure not set: no airport at the route's start in the sim: no answer" +
          " to a search within 1 NM: no answer in 10 s, nor an answer for" +
          " EDAA by its code: no answer in 10 s",
      ),
    s.setupLines.get().join("\n"),
  );
});

test("nearestAirport: a search still queued once its limit is up isn't started, and fails by its limit", async () => {
  const clock = { now: 1000 };
  class SimDate extends Date {
    static now() {
      return clock.now;
    }
  }
  const timers = new Map();
  const { nearestAirport } = load(
    "efb_ui/efb_apps/SkyDemonConnect/SkyDemonConnect.js",
    {
      console: quietConsole().console,
      SimVar: simVar({}),
      Date: SimDate,
      setTimeout: (fn, ms) => {
        timers.set(ms, fn);
        return ms;
      },
      clearTimeout: () => {},
      msfssdk: {
        DisplayComponent: class {},
        Subject,
        FacilityLoader: class {},
        FacilityRepository: { getRepository: () => ({}) },
        FacilitySearchType: SEARCH,
        FacilityType: FAC_TYPE,
      },
      EFB_API: { use: () => {} },
    },
    ["nearestAirport"],
  );
  let release = () => {};
  const held = new Promise((r) => {
    release = r;
  });
  let sessions = 0;
  const loader = {
    startNearestSearchSession: () => {
      sessions++;
      return Promise.resolve({
        searchNearest: () => held.then(() => ({ added: [], removed: [] })),
      });
    },
    getFacility: () => Promise.reject(new Error("none")),
  };
  const p = { lat: 50, lon: 7 };
  // One held, another queued behind it with a limit of 5 s.
  const first = nearestAirport(loader, p);
  const second = nearestAirport(loader, p, true, 5000);
  await settle();
  assert.equal(sessions, 1);
  clock.now += 5000;
  timers.get(5000)();
  await assert.rejects(second, (e) => e.message === "no answer in 5 s");
  release();
  assert.equal(await first, null);
  await settle();
  // Its time up as its turn came: not searched, no session started.
  assert.equal(sessions, 1);
});

test("Sender: a set-up that finds no airport at the route's start again says why", async () => {
  // By its code too, where the sim answers it has none of it, e.g. an
  // add-on's airport since removed: none, as without a code, not one
  // to look up again.
  const box = { route: CODE_ROUTE, misses: Infinity };
  const { s, all, clock } = missingSender(box);
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.equal(s.status.get(), "Handed to the avionics at 01:00Z");
  assert.equal(s.facs.retryAt, 0);
  clock.now += 31000;
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.deepEqual(comEvents(all), GUARD_ONLY);
  assert.ok(plain(all).some(([event]) => event === "K:NAV1_STBY_SET_HZ"));
  assert.ok(
    s.setupLines
      .get()
      .includes(
        "COM frequencies of the departure not set: no airport at the route's start in the sim: none" +
          " within 1 NM of it, nor EDAA by its code",
      ),
  );

  // Nor without an answer in 20 s.
  const late = {
    route: NAV_ROUTE,
    misses: 1,
    holdAt: 3,
    release: new Promise(() => {}),
    timers: [15000, 1000, 2000, 20000],
  };
  const l = missingSender(late);
  await poll(l.s);
  assert.deepEqual(comEvents(l.all), GUARD_ONLY);
  assert.ok(
    l.s.setupLines
      .get()
      .includes(
        "COM frequencies of the departure not set: no airport at the route's start in the sim: no answer" +
          " to a search within 1 NM: no answer in 20 s",
      ),
  );

  // Without a code, at once.
  const none = { route: NAV_ROUTE, misses: Infinity };
  const t = missingSender(none);
  await poll(t.s);
  assert.deepEqual(comEvents(t.all), GUARD_ONLY);
  assert.ok(
    t.s.setupLines
      .get()
      .includes(
        "COM frequencies of the departure not set: no airport at the route's start in the sim: none" +
          " within 1 NM of it",
      ),
  );
});

test("Sender: a flight left while the set-up looks for the airport at the route's start again sets nothing", async () => {
  // The route's two airport searches, then the set-up's, held.
  let release = () => {};
  const box = {
    route: NAV_ROUTE,
    misses: 1,
    holdAt: 3,
    release: new Promise((r) => {
      release = r;
    }),
  };
  const { s, all, logged } = missingSender(box);
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.equal(box.searches, 3);
  assert.match(s.setup.state, /^Cockpit set-up started: /);
  box.state = 1;
  await poll(s);
  release();
  await settle();
  // Nothing set: it tries again, should the flight go on.
  assert.deepEqual(plain(all), []);
  assert.ok(
    logged.log.includes(
      "[SkyDemonConnect] Cockpit set-up aborted: the flight was left before" +
        " it read back; it set nothing, so it tries again",
    ),
  );
  assert.equal(s.setup.over, false);
});

test("Sender: an answer asked before a tap on the switch was done doesn't take it back", async () => {
  let release;
  const box = { route: NAV_ROUTE };
  const { s } = cockpitSender(box);
  await poll(s);
  const held = new Promise((resolve) => {
    release = resolve;
  });
  const answer = (status, body) => ({
    ok: status === 200,
    status,
    headers: { get: () => null },
    text: () => Promise.resolve(body),
  });
  box.fetch = (url, init) =>
    init && init.method === "POST"
      ? Promise.resolve(answer(200, '{"cockpitSetup":false}'))
      : held.then(() =>
          answer(
            200,
            JSON.stringify(
              Object.assign({}, NAV_ROUTE, { cockpitSetup: true }),
            ),
          ),
        );
  const polling = s.pollOnce();
  await settle();
  await s.toggleSetup();
  assert.equal(s.setupSwitch.on.get(), false);
  release();
  await polling;
  assert.equal(s.setupSwitch.on.get(), false);
  assert.equal(s.setup.on, false);
  // The next answer tells it.
  await poll(s);
  assert.equal(s.setupSwitch.on.get(), true);
});

test("Sender: a send with positions for points not found yet holds the set-up back, set up by the send that finds them", async () => {
  const box = { route: NAV_ROUTE, vorDown: true };
  const { s, all, clock } = cockpitSender(box);
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.deepEqual(plain(all), []);
  // Looked up again after 30 s, MSFS has its VORs now: sent again, and
  // set up.
  box.vorDown = false;
  clock.now += 31000;
  await poll(s);
  await poll(s);
  assert.equal(box.sent.length, 2);
  assert.ok(plain(all).some(([event]) => event === "K:NAV1_STBY_SET_HZ"));
  assert.match(s.setupStatus.get(), /, NAV INN\/LEG, /);

  // Still not found then: set up all the same, without them.
  const none = { route: NAV_ROUTE, vorDown: true };
  const t = cockpitSender(none);
  let setUps = 0;
  const setUp = t.s.setUp;
  t.s.setUp = (...a) => {
    setUps++;
    return setUp.apply(t.s, a);
  };
  await poll(t.s);
  await poll(t.s);
  assert.deepEqual(plain(t.all), []);
  t.clock.now += 31000;
  await poll(t.s);
  await poll(t.s);
  assert.equal(none.sent.length, 1);
  assert.ok(
    plain(t.all).some(([event]) => event === "K:AP_ALT_VAR_SET_ENGLISH"),
  );
  assert.ok(!plain(t.all).some(([event]) => event === "K:NAV1_STBY_SET_HZ"));
  // Once.
  t.clock.now += 61000;
  await poll(t.s);
  await poll(t.s);
  assert.equal(
    t.all.filter(([e]) => e === "K:AP_ALT_VAR_SET_ENGLISH").length,
    1,
  );
  assert.equal(setUps, 1);
});

test("Sender: fuel of an unknown unit isn't loaded by the set-up, the payload is", async () => {
  const box = {
    route: Object.assign({}, NAV_ROUTE, { fuelUnitAssumed: true }),
  };
  const { s, values } = cockpitSender(box);
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], undefined);
  assert.ok(
    Math.abs(values["PAYLOAD STATION WEIGHT:1"] - 80 * 2.20462262) < 1e-9,
  );
  const lines = s.setupLines.get();
  assert.ok(
    lines.some((l) => l.startsWith("Fuel not loaded: its unit unknown")),
  );
  assert.ok(
    lines.includes("Fuel and payload, SkyDemon's: payload on 2 stations"),
  );
  assert.match(s.setupStatus.get(), /, payload$/);
  assert.equal(s.loader.holds(box.route), false);
  assert.match(s.page.get().load, /^Fuel not loaded: its unit unknown/);
  // Once SkyDemonConnect knows the unit, the fuel loads too.
  box.route = NAV_ROUTE;
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
  assert.equal(s.page.get().load, null);

  // Nor without payload: nothing to load.
  const fuel = {
    route: Object.assign({}, NAV_ROUTE, {
      fuelUnitAssumed: true,
      loads: [NAV_ROUTE.loads[0]],
    }),
  };
  const t = cockpitSender(fuel);
  await poll(t.s);
  assert.equal(t.values["FUEL TANK LEFT MAIN QUANTITY"], undefined);
  assert.ok(
    t.s.setupLines
      .get()
      .some((l) => l.startsWith("Fuel not loaded: its unit unknown")),
  );
  assert.ok(
    !t.s.setupLines.get().some((l) => l.startsWith("Fuel and payload")),
  );
});

test("Sender: the cockpit set-up's state on the page and to SkyDemonConnect, its power signals at once and after 30 s", async () => {
  const box = { route: LEVEL_ROUTE, urls: [] };
  const { s, values, clock, logged } = coldSender(box);
  await poll(s);
  const waits = "Cockpit set-up waits for the avionics' power";
  assert.equal(s.setupState.get(), COLD_WAITS);
  assert.equal(s.setupStatus.get(), "");
  // Told SkyDemonConnect with the next request, with the flight.
  await poll(s);
  assert.match(
    box.urls[box.urls.length - 1],
    new RegExp(
      "&setup=" + escapeRe(queryEncoded(COLD_WAITS)) + "&flight=1&nonce=",
    ),
  );
  // The power signals as they change, a voltage only as it reaches 1 V
  // or 10 V: the battery on.
  Object.assign(values, {
    "ELECTRICAL MAIN BUS VOLTAGE": 24.2,
    "CIRCUIT GENERAL PANEL ON": 1,
  });
  await poll(s);
  const battery =
    waits +
    "\nFor Aa - Bb: sent by itself at its start" +
    "\nPower: avionics bus 0 V, avionics circuit off, main bus 24 V," +
    " avionics master off, general panel on";
  assert.equal(s.setupState.get(), battery);
  values["ELECTRICAL MAIN BUS VOLTAGE"] = 23.4;
  await poll(s);
  assert.equal(s.setupState.get(), battery);
  // After 30 s, what the aircraft's power signals said, once.
  values["ELECTRICAL MAIN BUS VOLTAGE"] = 27.94;
  clock.now += 30000;
  await poll(s);
  const signals =
    "Power after 30 s: ELECTRICAL AVIONICS BUS VOLTAGE 0 V, CIRCUIT AVIONICS ON 0," +
    " ELECTRICAL MAIN BUS VOLTAGE 27.9 V, AVIONICS MASTER SWITCH:1 0," +
    " CIRCUIT GENERAL PANEL ON 1; powered from the avionics bus at 10 V," +
    " the avionics circuit on, or, where neither had power yet, the main" +
    " bus at 10 V with the avionics master switch on";
  assert.equal(s.setupState.get(), battery + "\n" + signals);
  clock.now += 30000;
  await poll(s);
  assert.equal(
    logged.log.filter((l) => l.includes("Power after 30 s")).length,
    1,
  );
  // The main bus with the avionics master switch on counts as power:
  // it waits for it to last, logged as it turns on.
  values["AVIONICS MASTER SWITCH:1"] = 1;
  await poll(s);
  assert.equal(
    s.setupState.get().split("\n").slice(0, 3).join("\n"),
    waits +
      " to last\nFor Aa - Bb: sent by itself at its start" +
      "\nPower: avionics bus 0 V, avionics circuit off, main bus 28 V," +
      " avionics master on, general panel on",
  );
  assert.ok(
    logged.log.includes(
      "[SkyDemonConnect] the avionics' power is on: avionics bus 0 V," +
        " avionics circuit off, main bus 28 V, avionics master on," +
        " general panel on",
    ),
  );
  stable(box);
  await poll(s);
  assert.equal(s.setupStatus.get(), AP_SET);
  assert.equal(s.setupState.get(), "");
  // That it started went to SkyDemonConnect, before what it did.
  assert.match(
    decodeURIComponent(box.urls[box.urls.length - 1]),
    /&setup=Cockpit set-up started: the avionics' power lasted, setting up\nFor Aa - Bb: sent by itself at its start&/,
  );
  // What it did goes to SkyDemonConnect too, with the flight.
  await poll(s);
  const url = box.urls[box.urls.length - 1];
  assert.match(url, /&setup=Cockpit%20set%3A%20ALT%203500%2C%20HDG%20090/);
  assert.match(url, /&flight=1&nonce=/);
});

test("Sender: the cockpit set-up waits while off, away from the start, rolling or taxiing, not once flown", async () => {
  // Off as the route comes: set up as the switch is turned on with a
  // tap, at once, or as SkyDemonConnect tells it, with the next poll.
  const off = {
    route: Object.assign({}, LEVEL_ROUTE, { cockpitSetup: false }),
  };
  const t = autopilotSender(off);
  await poll(t.s);
  await poll(t.s);
  assert.deepEqual(t.keys, []);
  assert.equal(
    t.s.setupState.get(),
    "Cockpit not set up: the set-up is off" + ARMED,
  );
  t.s.setupSwitch.on.set(true);
  t.s.setupSwitch.changed(true);
  await settle();
  assert.deepEqual(t.keys, [3500]);
  assert.equal(t.s.setupStatus.get(), AP_SET);

  const told = {
    route: Object.assign({}, LEVEL_ROUTE, { cockpitSetup: false }),
  };
  const u = autopilotSender(told);
  await poll(u.s);
  told.route = LEVEL_ROUTE;
  await poll(u.s);
  await poll(u.s);
  assert.deepEqual(u.keys, [3500]);

  // Taxiing, as it was sent: once it stops.
  const taxi = { route: LEVEL_ROUTE };
  const v = autopilotSender(taxi);
  v.values["GROUND VELOCITY"] = 8;
  await poll(v.s);
  assert.equal(taxi.sent.length, 1);
  assert.deepEqual(v.keys, []);
  assert.equal(v.s.setupState.get(), "Cockpit not set up: taxiing" + ARMED);
  // Why on the line of the fuel and payload, not waiting for it.
  assert.equal(v.s.setupPending(LEVEL_ROUTE), false);
  v.values["GROUND VELOCITY"] = 0;
  await poll(v.s);
  assert.deepEqual(v.keys, [3500]);

  // Away from the start, e.g. as the sim moves the aircraft there as the
  // flight starts: once there; once flown, never.
  const away = { route: LEVEL_ROUTE };
  const w = coldSender(away);
  await poll(w.s);
  w.values["PLANE LATITUDE"] = 51;
  w.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await poll(w.s);
  assert.equal(w.s.setup.why, "not at the route's start");
  assert.equal(
    w.s.setupState.get(),
    "Cockpit not set up: not at the route's start" + ARMED,
  );
  w.values["PLANE LATITUDE"] = 50;
  await poll(w.s);
  stable(away);
  await poll(w.s);
  assert.deepEqual(w.keys, [3500]);

  // At the start on the ground at 30 kt or more, e.g. on the takeoff
  // run: said so, not that it is away from the start.
  const run = { route: LEVEL_ROUTE };
  const r = coldSender(run);
  await poll(r.s);
  r.values["GROUND VELOCITY"] = 50;
  r.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await poll(r.s);
  assert.equal(r.s.setup.why, "the aircraft is rolling");
  assert.equal(
    r.s.setupState.get(),
    "Cockpit not set up: the aircraft is rolling" + ARMED,
  );
  assert.ok(
    r.logged.log.includes(
      "[SkyDemonConnect] cockpit not set up: the aircraft is rolling",
    ),
  );

  const gone = { route: LEVEL_ROUTE };
  const flown = coldSender(gone);
  await poll(flown.s);
  flown.s.seen = { flew: true, at: null };
  flown.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await poll(flown.s);
  assert.equal(flown.s.setup.waiting, null);
  assert.equal(
    flown.s.setupState.get(),
    "Cockpit not set up: the aircraft has flown" + ARMED,
  );
  stable(gone);
  await poll(flown.s);
  assert.deepEqual(flown.keys, []);
});

test("Sender: why the cockpit set-up didn't load the fuel and payload, on their line", () => {
  const { s, values } = talking({});
  values["BRAKE PARKING POSITION"] = 1;
  const why = () => {
    s.refreshPage();
    return s.page.get().load;
  };
  s.route = ROUTE;
  s.canLoad.set(true);
  s.setup.state = "Cockpit not set up: taxiing";
  assert.equal(why(), "Not loaded by the cockpit set-up: taxiing");
  // Waiting at the start: it will.
  s.setup.state = "Cockpit set-up waits for the avionics' power";
  assert.equal(why(), null);
  assert.equal(s.page.get().later, "Will be loaded with the cockpit set-up");
  // Left alone, back where the flight flown began: why, and the tap.
  s.setup.state =
    "Cockpit left as it is: Aa - Bb starts near where the aircraft took off. Tap Set up the cockpit now to set it up";
  assert.equal(
    why(),
    "Not loaded by the cockpit set-up: Aa - Bb starts near where the aircraft took off. Tap Set up the cockpit now to set it up",
  );
  s.setup.state = "";
  // Sent with a tap, which sets up too: nothing more to say.
  s.sentId = "r";
  assert.equal(why(), "Not loaded by the cockpit set-up");
});

test("Sender: the route plugin's cockpit set-up while it waits, on the page after its avionics' name", async () => {
  const box = {
    route: Object.assign({}, LEVEL_ROUTE, {
      cockpitSetupState:
        "Cockpit set-up waits for the avionics' power\nPower after 30 s: …",
    }),
    g1000: true,
    avionics: "G3000",
  };
  const { s } = autopilotSender(box);
  await poll(s);
  assert.equal(
    s.setupState.get(),
    "The G3000: Cockpit set-up waits for the avionics' power\nPower after 30 s: …",
  );
  assert.equal(s.setupStatus.get(), "");
  // Done: what it did instead.
  box.route = Object.assign({}, LEVEL_ROUTE, {
    cockpitSetupDone: "Cockpit set: HDG 090",
  });
  await poll(s);
  assert.equal(s.setupState.get(), "");
  assert.match(s.setupStatus.get(), /^The G3000: Cockpit set 01:00Z: HDG 090/);
});

test("Sender: what the cockpit set-up waited for goes with the route it waited for, said, and comes back with it", async () => {
  // Waiting for the avionics' power, a newer route comes, whose send
  // hangs: the page and SkyDemonConnect hear why the wait went.
  const box = { route: LEVEL_ROUTE, urls: [] };
  const { s, logged } = coldSender(box);
  await poll(s);
  assert.equal(s.setupState.get(), COLD_WAITS);
  box.route = Object.assign({}, LEVEL_ROUTE, { id: "r2" });
  box.sendHangs = true;
  await poll(s);
  await poll(s);
  assert.equal(s.setup.waiting, null);
  const forgot = "Cockpit set-up forgot Aa - Bb: another route came";
  assert.equal(s.setupState.get(), forgot);
  assert.match(
    box.urls[box.urls.length - 1],
    new RegExp("&setup=" + escapeRe(queryEncoded(forgot)) + "&"),
  );
  assert.equal(
    s.notLoadedText(box.route),
    "Not loaded by the cockpit set-up: it forgot Aa - Bb: another route came",
  );
  assert.ok(
    logged.log.includes(
      "[SkyDemonConnect] cockpit set-up for Aa - Bb forgotten: another" +
        " route came; armed again once it is the route again",
    ),
  );
  // The route back, e.g. saved again as it was: it waits again.
  box.route = LEVEL_ROUTE;
  await poll(s);
  await poll(s);
  assert.equal(
    s.setupState.get(),
    COLD_WAITS.replace(
      "sent by itself at its start",
      "armed again after another route came",
    ),
  );
});

test("Sender: the cockpit set-up waits on while SkyDemonConnect doesn't answer or tells nothing yet; none saved or SkyDemon routes off end the wait, until the route is back", async () => {
  // Cold and dark, the route sent at its start: gap, what SkyDemonConnect
  // answers then, and why the wait ends, "" where it doesn't.
  const gaps = [
    { name: "down", why: "" },
    { name: "down, then unreadable", why: "" },
    {
      name: "reading",
      reason: "SkyDemon's routes are still being read",
      why: "",
    },
    { name: "none", reason: "", why: "no route was saved any more" },
    {
      name: "off",
      reason: "SkyDemon routes are off: tick them in Settings and restart",
      why: "SkyDemon routes were off",
    },
  ];
  for (const { name, reason, why } of gaps) {
    const box = { route: LEVEL_ROUTE, urls: [] };
    const { s, values, clock } = coldSender(box);
    s.canLoad.set(true);
    await poll(s);
    assert.equal(s.setupState.get(), COLD_WAITS, name);
    if (reason === undefined) {
      box.offline = true;
    } else {
      noRouteWith(box, { reason });
    }
    for (let i = 0; i < 4; i++) {
      await poll(s);
    }
    box.offline = false;
    if (name === "down, then unreadable") {
      assert.match(s.status.get(), /^SkyDemonConnect isn't answering/);
      box.fetch = UNREADABLE;
      await poll(s);
      await poll(s);
    }
    assert.equal(
      s.setupState.get(),
      why ? "Cockpit set-up forgot Aa - Bb: " + why : COLD_WAITS,
      name,
    );
    box.fetch = null;
    await poll(s);
    await poll(s);
    assert.equal(box.sent.length, 1, name);
    assert.equal(
      s.setupState.get(),
      why
        ? COLD_WAITS.replace(
            "sent by itself at its start",
            "armed again after " + why,
          )
        : COLD_WAITS,
      name,
    );
    s.refreshPage();
    assert.equal(s.page.get().load, null, name);
    // Its power signals after 30 s, and set up once the power lasted.
    clock.now += 30000;
    await poll(s);
    assert.match(s.setupState.get(), /\nPower after 30 s: /, name);
    values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
    await poll(s);
    stable(box);
    await poll(s);
    assert.equal(s.setupStatus.get(), AP_SET, name);
  }
});

test("Sender: the cockpit set-up of a flight left goes with it, said; the next sets up its own route anew", async () => {
  const box = { route: LEVEL_ROUTE, urls: [] };
  const { s, keys, values, logged } = coldSender(box);
  await poll(s);
  assert.equal(s.setupState.get(), COLD_WAITS);
  // Left, e.g. as the sim reloads: forgotten, not kept for the next.
  box.state = 1;
  await poll(s);
  assert.equal(s.setup.waiting, null);
  assert.ok(
    logged.log.includes(
      "[SkyDemonConnect] cockpit set-up for Aa - Bb forgotten: the flight was left",
    ),
  );
  // Meanwhile another route from the same start is saved, and the next
  // flight starts powered: that one is sent and set up, not the one of
  // the flight before.
  const r2 = Object.assign({}, LEVEL_ROUTE, {
    id: "r2",
    points: LEVEL_ROUTE.points.map((p, i) =>
      i === 1 ? Object.assign({}, p, { levelFt: 5500 }) : p,
    ),
  });
  box.route = r2;
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  box.state = 3;
  await poll(s);
  await poll(s);
  assert.deepEqual(keys, [5500]);
  assert.equal(s.setupStatus.get(), "Cockpit set 01:00Z: ALT 5500, HDG 090");
  // SkyDemonConnect hears of the second flight.
  assert.match(box.urls[box.urls.length - 1], /&flight=2&nonce=/);

  // The same route in the next flight, cold and dark: it waits again, as
  // sent anew at its start.
  const same = { route: LEVEL_ROUTE, urls: [] };
  const t = coldSender(same);
  await poll(t.s);
  same.state = 1;
  await poll(t.s);
  same.state = 3;
  await poll(t.s);
  await poll(t.s);
  assert.equal(same.sent.length, 2);
  assert.equal(t.s.setupState.get(), COLD_WAITS);
});

test("Sender: a route plugin loading the routes forgets the app's set-up for good, said", async () => {
  const box = { route: LEVEL_ROUTE, urls: [] };
  const { s, keys, values, clock } = coldSender(box);
  await poll(s);
  box.g1000 = true;
  box.avionics = "G1000";
  await poll(s);
  await poll(s);
  const forgot = "Cockpit set-up forgot Aa - Bb: the G1000 loads the routes";
  assert.equal(s.setup.state, forgot);
  // Also once it failed to load the route, which the app may send then.
  box.g1000 = false;
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await pollGone(s, clock);
  stable(box);
  await poll(s);
  assert.equal(s.setup.waiting, null);
  assert.deepEqual(keys, []);
  assert.equal(s.setupState.get(), forgot);

  // Also one forgotten before, as none was saved for a moment.
  const parked = { route: LEVEL_ROUTE, urls: [] };
  const t = coldSender(parked);
  await poll(t.s);
  parked.route = null;
  await poll(t.s);
  await poll(t.s);
  assert.ok(t.s.setup.parked);
  parked.route = LEVEL_ROUTE;
  parked.g1000 = true;
  parked.avionics = "G1000";
  await poll(t.s);
  await poll(t.s);
  assert.equal(t.s.setup.parked, null);
  parked.g1000 = false;
  t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await pollGone(t.s, t.clock);
  await poll(t.s);
  stable(parked);
  await poll(t.s);
  assert.deepEqual(t.keys, []);
});

test("Sender: a route sent at its start once the set-up ran in the flight waits for nothing, sets nothing it didn't change", async () => {
  const box = { route: LEVEL_ROUTE, urls: [] };
  const { s, keys, logged } = autopilotSender(box);
  await poll(s);
  assert.deepEqual(keys, [3500]);
  box.route = Object.assign({}, LEVEL_ROUTE, { id: "r2", name: "Cc" });
  await poll(s);
  await poll(s);
  assert.equal(box.sent.length, 2);
  assert.equal(s.setup.waiting, null);
  box.state = 1;
  await poll(s);
  assert.deepEqual(
    logged.log.filter((l) => l.includes("cockpit set-up for Cc")),
    [
      "[SkyDemonConnect] cockpit set-up for Cc, as the route changed: nothing it set up changed",
    ],
  );
});

test("Sender: the switch turned on between flights sets nothing up", async () => {
  const box = {
    route: Object.assign({}, LEVEL_ROUTE, { cockpitSetup: false }),
  };
  const { s, keys } = autopilotSender(box);
  await poll(s);
  assert.ok(s.setup.waiting);
  // The flight left: the wait goes with it; nor would one left over.
  box.state = 1;
  await poll(s);
  assert.equal(s.setup.waiting, null);
  s.setup.waiting = { route: LEVEL_ROUTE, departure: null, fixes: [] };
  s.setupSwitch.on.set(true);
  s.setupSwitch.changed(true);
  await settle();
  assert.deepEqual(keys, []);
});

test("Sender: what goes to SkyDemonConnect of the set-up is whole lines within SETUP_DONE_MAX, a load again kept", () => {
  const { s } = talking({});
  s.setup.state = ["Cockpit set: HDG 090"]
    .concat(Array.from({ length: 30 }, (_, i) => i + " " + "x".repeat(58)))
    .join("\n");
  s.loadReport = "Fuel and payload loaded again at 01:00Z, changed in SkyDemon";
  const report = decodeURIComponent(/&setup=([^&]*)/.exec(s.routeUrl())[1]);
  assert.ok(report.length <= 1500, String(report.length));
  const lines = report.split("\n");
  assert.equal(lines[0], "Cockpit set: HDG 090");
  assert.equal(lines[lines.length - 1], s.loadReport);
  assert.ok(lines.slice(1, -1).every((l) => /^\d+ x{58}$/.test(l)));
});

test("Sender: a route plugin giving up a newer route leaves nothing said of the route before", async () => {
  const box = { route: ROUTE };
  const { s, clock } = routeSender(box);
  await poll(s);
  assert.equal(box.sent.length, 1);
  const said = s.status.get();
  assert.doesNotMatch(said, /^Not sent/);
  // The G1000 takes the newer route, then gives it up.
  box.g1000 = true;
  box.route = Object.assign({}, ROUTE, { id: "r2" });
  await poll(s);
  box.g1000 = false;
  await pollGone(s, clock);
  assert.notEqual(s.status.get(), said);
  assert.equal(s.status.get(), "Not sent to the avionics yet");
  assert.equal(s.page.get().send, true);
});

test("Sender: once the cockpit set-up ran for a route, a later one's fuel from elsewhere is said to load at its start", async () => {
  const box = { route: NAV_ROUTE };
  const { s } = cockpitSender(box);
  await poll(s);
  assert.match(s.setupStatus.get(), /^Cockpit set 01:00Z: /);
  // Saved during the flight, starting 50 NM or so away.
  box.route = Object.assign({}, NAV_ROUTE, {
    id: "far",
    points: NAV_ROUTE.points.map((p) => Object.assign({}, p, { lat: 51 })),
    loads: [
      { name: "Fuel", fuel: true, amount: 30 * 3.785411784 },
      { name: "Pilot & passenger", fuel: false, amount: 160 },
    ],
  });
  await poll(s);
  await poll(s);
  assert.equal(s.canLoad.get(), true);
  // The aircraft gets there by a move alone, which has it set up anew.
  assert.equal(s.page.get().load, null);
  assert.match(
    s.page.get().later,
    /^The cockpit set-up loads them at the route's start \(\d+ NM away\)$/,
  );
});

test("Sender: what the app's own cockpit set-up did stays through an answer without a route, and as a route comes that changes nothing it set, until one from elsewhere comes", async () => {
  const box = { route: NAV_ROUTE };
  const { s } = cockpitSender(box);
  await poll(s);
  const set = s.setupStatus.get();
  assert.match(set, /^Cockpit set 01:00Z: /);
  box.route = null;
  await poll(s);
  assert.equal(s.setupStatus.get(), set);
  box.route = NAV_ROUTE;
  await poll(s);
  assert.equal(s.setupStatus.get(), set);
  // Saved again, nothing changed: the page tells it again, not that the
  // cockpit is being set.
  box.route = Object.assign({}, NAV_ROUTE, { id: "n2" });
  await poll(s);
  assert.equal(s.setupStatus.get(), set);
  assert.equal(s.setupOf(), "route");
  assert.equal(s.steps.get(), null);
  box.route = Object.assign({}, NAV_ROUTE, {
    id: "n3",
    points: NAV_ROUTE.points.map((p) => Object.assign({}, p, { lat: 51 })),
  });
  await poll(s);
  assert.equal(s.setupStatus.get(), "");
  assert.equal(s.setUpBefore(), "Cockpit set 01:00Z, for the route before");
});

test("Sender: a set-up held back for points not found stays held through an answer without a route", async () => {
  const box = { route: NAV_ROUTE, vorDown: true };
  const { s, all, clock } = cockpitSender(box);
  await poll(s);
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.deepEqual(plain(all), []);
  // Looked up again, still without the VORs, while SkyDemonConnect
  // answers without a route.
  let release = () => {};
  box.held = new Promise((r) => {
    release = r;
  });
  clock.now += 31000;
  await poll(s);
  box.route = null;
  await poll(s);
  release();
  await settle();
  assert.deepEqual(plain(all), []);
  // The route again: set up without them.
  box.route = NAV_ROUTE;
  await poll(s);
  await poll(s);
  assert.ok(plain(all).some(([e]) => e === "K:AP_ALT_VAR_SET_ENGLISH"));
  assert.ok(!plain(all).some(([e]) => e === "K:NAV1_STBY_SET_HZ"));
});

test("Sender: cockpit set-up, power lost before it set up waits for it to last again, then sets all", async () => {
  const box = { route: LEVEL_ROUTE };
  const { s, keys, values } = coldSender(box);
  // Taxiing at the start: it waits.
  values["GROUND VELOCITY"] = 10;
  await poll(s);
  assert.equal(box.sent.length, 1);
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await poll(s);
  stable(box);
  await poll(s);
  assert.deepEqual(keys, []);
  // The aircraft changes the altitude, then the avionics go off and on,
  // e.g. for the engine start.
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 6000;
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
  await poll(s);
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await poll(s);
  values["GROUND VELOCITY"] = 0;
  await poll(s);
  // Not before the power lasted again.
  assert.deepEqual(keys, []);
  assert.match(
    s.setupState.get(),
    /^Cockpit set-up waits for the avionics' power to last/,
  );
  stable(box);
  await poll(s);
  assert.deepEqual(keys, [3500]);
  assert.ok(
    s.setupLines
      .get()
      .includes("Autopilot altitude 3,500 ft: the route's first leg"),
  );
});

test("Sender: cockpit set-up, the main bus counts only where the avionics bus and circuit never had power", async () => {
  const main = {
    "ELECTRICAL MAIN BUS VOLTAGE": 24,
    "AVIONICS MASTER SWITCH:1": 1,
  };
  // Neither had power: the main bus with the avionics master on counts.
  const box = { route: LEVEL_ROUTE };
  const t = coldSender(box);
  Object.assign(t.values, main);
  await poll(t.s);
  assert.deepEqual(t.keys, [3500]);

  // Its avionics bus had some: it counts no longer, also back at 0 V.
  const other = { route: LEVEL_ROUTE };
  const u = coldSender(other);
  Object.assign(u.values, main, { "ELECTRICAL AVIONICS BUS VOLTAGE": 5 });
  await poll(u.s);
  await poll(u.s);
  assert.equal(other.caught[5000], undefined);
  u.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
  await poll(u.s);
  assert.equal(other.caught[5000], undefined);
  assert.deepEqual(u.keys, []);
});

test("Sender: cockpit set-up, the avionics turned on just before the flight's first poll still have to last", async () => {
  const box = { route: LEVEL_ROUTE, caught: {}, timers: [1000, 2000] };
  const t = autopilotSender(box);
  t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
  // Off as the flight starts, on by its first poll.
  const first = t.s.pollOnce();
  await settle();
  t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  box.caught[15000]();
  await first;
  await settle();
  assert.equal(box.sent.length, 1);
  assert.deepEqual(t.keys, []);
  stable(box);
  await poll(t.s);
  assert.deepEqual(t.keys, [3500]);

  // On already as it started: at once.
  const on = { route: LEVEL_ROUTE };
  const u = autopilotSender(on);
  await poll(u.s);
  assert.deepEqual(u.keys, [3500]);
});

test("Sender: what the app's own set-up did shows also when an answer without a route came during its read back", async () => {
  const box = { route: LEVEL_ROUTE, caught: {} };
  const { s, keys } = autopilotSender(box);
  await poll(s);
  assert.deepEqual(keys, [3500]);
  box.route = null;
  await poll(s);
  box.caught[2000]();
  await settle();
  assert.equal(s.setupStatus.get(), AP_SET);
  box.route = LEVEL_ROUTE;
  await poll(s);
  assert.equal(s.setupStatus.get(), AP_SET);
});

test("Sender: a flight the sim restarted, as its simFlight changed, is a new flight: the set-up waits for the power again and sets again", async () => {
  const box = {
    route: Object.assign({}, LEVEL_ROUTE, { simFlight: 4 }),
    urls: [],
  };
  const { s, keys, values, logged } = coldSender(box);
  let resets = 0;
  const reset = s.tracker.reset.bind(s.tracker);
  s.tracker.reset = () => {
    resets++;
    reset();
  };
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await poll(s);
  stable(box);
  await poll(s);
  assert.deepEqual(keys, [3500]);
  assert.equal(s.setupStatus.get(), AP_SET);
  assert.equal(s.flights, 1);
  s.setup.arrivals.add("EDBB");
  s.arrivalSaid = "Arrival EDBB: COM1 standby Tower 120.000";
  // The first seen, the same again, one without, a 404 without, a lower
  // one, as of SkyDemonConnect started anew, which counts from 1 again:
  // no new flight.
  box.route = LEVEL_ROUTE;
  await poll(s);
  noRouteWith(box, {});
  await poll(s);
  delete box.fetch;
  box.route = Object.assign({}, LEVEL_ROUTE, { simFlight: 3 });
  await poll(s);
  await poll(s);
  assert.equal(s.flights, 1);
  assert.equal(s.away, false);
  const resetsBefore = resets;

  // Restarted: the aircraft as at its start, cold and dark.
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 0;
  box.route = Object.assign({}, LEVEL_ROUTE, { simFlight: 5 });
  assert.equal(await poll(s), 0);
  assert.equal(s.away, true);
  assert.equal(s.status.get(), "Waiting for the flight to start");
  assert.ok(
    saying(
      logged.log,
      "the sim restarted the flight, as its flight 5 after 3: a new flight",
    ).length > 0,
  );
  await poll(s);
  assert.equal(s.flights, 2);
  assert.match(box.urls[box.urls.length - 1], /&flight=2/);
  assert.equal(box.sent.length, 2);
  assert.ok(resets > resetsBefore);
  assert.equal(s.setup.arrivals.size, 0);
  assert.equal(s.arrivalSaid, "");
  assert.deepEqual(keys, [3500]);
  assert.equal(s.setupStatus.get(), "");
  assert.equal(s.setupState.get(), COLD_WAITS);
  // Its first answer is no restart again.
  await poll(s);
  assert.equal(s.flights, 2);
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await poll(s);
  stable(box);
  await poll(s);
  assert.deepEqual(keys, [3500, 3500]);
  assert.equal(s.setupStatus.get(), AP_SET);
});

test("Sender: a restart's simFlight in a 404 is a new flight too; one through the menu is one new flight, not two", async () => {
  const box = { route: Object.assign({}, LEVEL_ROUTE, { simFlight: 1 }) };
  const { s } = autopilotSender(box);
  await poll(s);
  assert.equal(s.flights, 1);
  noRouteWith(box, { simFlight: 2 });
  assert.equal(await poll(s), 0);
  assert.equal(s.away, true);
  await poll(s);
  assert.equal(s.flights, 2);
  assert.equal(s.away, false);
  // Through the menu, the sim's flight counted on meanwhile.
  box.state = 0;
  await poll(s);
  assert.equal(s.away, true);
  box.state = 3;
  noRouteWith(box, { simFlight: 3 });
  await poll(s);
  await poll(s);
  assert.equal(s.flights, 3);
  assert.equal(s.away, false);
});

test("Sender: a restart's simFlight after answers without one, as while MSFS restarts the flight, is a new flight", async () => {
  const box = { route: Object.assign({}, LEVEL_ROUTE, { simFlight: 1 }) };
  const { s } = autopilotSender(box);
  await poll(s);
  assert.equal(s.flights, 1);
  noRouteWith(box, {});
  await poll(s);
  delete box.fetch;
  box.route = Object.assign({}, LEVEL_ROUTE, { simFlight: 2 });
  assert.equal(await poll(s), 0);
  await poll(s);
  assert.equal(s.flights, 2);
});

test("Sender: after a lower simFlight, of a new session with MSFS, a restart in it is a new flight", async () => {
  const box = { route: Object.assign({}, LEVEL_ROUTE, { simFlight: 5 }) };
  const { s } = autopilotSender(box);
  await poll(s);
  box.route = Object.assign({}, LEVEL_ROUTE, { simFlight: 1 });
  await poll(s);
  assert.equal(s.flights, 1);
  assert.equal(s.away, false);
  box.route = Object.assign({}, LEVEL_ROUTE, { simFlight: 2 });
  assert.equal(await poll(s), 0);
  await poll(s);
  assert.equal(s.flights, 2);
});

test("Sender: a page fault after the cockpit set-up is logged, not left unhandled", async () => {
  const { s, logged } = routeSender({ route: ROUTE });
  await poll(s);
  s.refreshPage = () => {
    throw new Error("a subscriber of the page's threw");
  };
  await s.saySetup(Promise.resolve(null));
  assert.equal(s.setupsRunning, 0);
  assert.ok(
    logged.error.some((l) =>
      /the page not updated after the cockpit set-up/.test(l),
    ),
  );
});

test("Sender: the flight's first set-up waits for a load: taxiing meanwhile, it stops, says so and sets up once stopped", async () => {
  const box = { route: null };
  const t = withoutAirport(cockpitSender(box));
  await poll(t.s);
  let loaded = () => {};
  t.s.loader.loading = new Promise((r) => {
    loaded = r;
  });
  box.route = NAV_ROUTE;
  await poll(t.s);
  assert.equal(t.s.setup.over, true);
  assert.equal(t.s.setup.applied, null);
  t.values["GROUND VELOCITY"] = 10;
  t.s.loader.loading = null;
  loaded();
  await settle();
  assert.ok(
    t.logged.log.includes(
      "[SkyDemonConnect] cockpit not set up: taxiing, as it looked for the departure; it set nothing, so it tries again",
    ),
    t.logged.log.join("\n"),
  );
  assert.equal(t.s.setup.over, false);
  assert.match(t.s.setup.state, /^Cockpit not set up: taxiing/);
  t.values["GROUND VELOCITY"] = 0;
  await poll(t.s);
  await settle();
  assert.notEqual(t.s.setup.applied, null);
  assert.deepEqual(comEvents(t.all), COM_EVENTS);
});

test("Sender: a route saved again while its set-up after one of the airport alone reads back is set with what changed", async () => {
  const box = { route: FAR_OLD_ROUTE };
  const t = cockpitSender(box);
  await poll(t.s);
  // The read back held.
  box.timers.splice(box.timers.indexOf(2000), 1);
  box.caught = {};
  box.route = NAV_ROUTE;
  await poll(t.s);
  assert.deepEqual(plain(t.keys), [4500]);
  box.route = Object.assign({}, NAV_ROUTE, {
    id: "again",
    savedAt: NAV_ROUTE.savedAt + 60000,
    points: NAV_ROUTE.points.map((p) =>
      Object.assign({}, p, p.levelFt ? { levelFt: 6500 } : {}),
    ),
  });
  await poll(t.s);
  box.timers.push(2000);
  for (const fire of Object.values(box.caught)) {
    fire();
  }
  await settle();
  await poll(t.s);
  await settle();
  assert.deepEqual(plain(t.keys), [4500, 6500]);
});
