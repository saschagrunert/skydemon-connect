// Unit tests of the EFB app's arrival presets, the destination's
// frequencies it puts on the COM radios' standbys in flight near it. See
// load.js and efb-helpers.js.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { plain } = require("./load.js");
const { app, poll } = require("./efb-helpers.js");
const {
  NAV_FACILITIES,
  NAV_ROUTE,
  cockpitSender,
} = require("./efb-cockpit-helpers.js");

// NAV_FACILITIES with EDBB, NAV_ROUTE's destination, of an ATIS for
// arrivals and its Approach, for the arrival presets.
const ARRIVAL_FACILITIES = NAV_FACILITIES.map((f) =>
  f.icaoStruct.id === "EDBB"
    ? Object.assign({}, f, {
        frequencies: [
          { type: 1, freqMHz: 126.405, name: "ARRIVAL ATIS" },
          { type: 8, freqMHz: 120.855, name: "APPROACH" },
        ],
      })
    : f,
);

// In flight at 50° N, 7° E, NAV_ROUTE's start, 39 NM from EDBB.
const EN_ROUTE = {
  "SIM ON GROUND": 0,
  "GROUND VELOCITY": 110,
  "ENG COMBUSTION:1": 1,
  "BRAKE PARKING POSITION": 0,
};

// What NAV_ROUTE's arrival presets set at EDBB, of ARRIVAL_FACILITIES.
const ARRIVAL_LINE =
  "Arrival EDBB: COM1 standby Approach 120.855, COM2 standby arrival ATIS 126.405";

/**
 * The notifications of the arrival presets s shows from now on,
 * [description, style], in order.
 */
function notified(s) {
  const out = [];
  const add = s.notifications.addNotification;
  s.notifications.addNotification = (n) => {
    if (n.description.includes("Arrival ")) {
      out.push([n.description, n.style]);
    }
    return add(n);
  };
  return out;
}

// NAV_ROUTE on to EDBB at 9° E, 77 NM long, and the sim's facilities of
// it: 30 NM, not the departure, decides from 8.1° E on, 34.7 NM out.
const FAR_ROUTE = Object.assign({}, NAV_ROUTE, {
  points: NAV_ROUTE.points.map((p, i) =>
    i === 4 ? Object.assign({}, p, { lon: 9 }) : p,
  ),
});
const FAR_FACILITIES = ARRIVAL_FACILITIES.map((f) =>
  f.icaoStruct.id === "EDBB" ? Object.assign({}, f, { lon: 9 }) : f,
);

test("Sender: arrival presets in flight within 30 NM of the destination, once, an EFB notification", async () => {
  const box = { route: FAR_ROUTE, facilities: FAR_FACILITIES };
  const { s, all, values, notes } = cockpitSender(
    box,
    Object.assign({}, EN_ROUTE, { "PLANE LONGITUDE": 8.196 }),
  );
  const styles = notified(s);
  // 31 NM out, nearer the destination than the departure: nothing.
  await poll(s);
  await poll(s);
  assert.deepEqual(plain(all), []);

  // 29 NM out: the standby frequencies only.
  values["PLANE LONGITUDE"] = 8.248;
  await poll(s);
  assert.deepEqual(plain(all), [
    ["K:COM_STBY_RADIO_SET_HZ", 120855000],
    ["K:COM2_STBY_RADIO_SET_HZ", 126405000],
  ]);
  assert.deepEqual(
    notes.filter((n) => n.startsWith("Arrival")),
    [ARRIVAL_LINE],
  );
  assert.deepEqual(styles, [[ARRIVAL_LINE, "info"]]);
  // On the page as what the set-up did, which set nothing at the start,
  // green, and in the log.
  assert.equal(s.setupStatus.get(), ARRIVAL_LINE);
  assert.equal(s.setupWarn, false);
  assert.match(s.routeUrl(), /&setup=Arrival%20EDBB%3A%20COM1/);

  // Once.
  values["PLANE LONGITUDE"] = 8.8;
  await poll(s);
  assert.equal(all.length, 2);
  assert.equal(notes.filter((n) => n.startsWith("Arrival")).length, 1);
});

test("Sender: arrival presets after what the app's set-up did, last among its lines", async () => {
  const box = { route: NAV_ROUTE, facilities: ARRIVAL_FACILITIES };
  const { s, all } = cockpitSender(
    box,
    Object.assign({ "PLANE LONGITUDE": 7.7 }, EN_ROUTE),
  );
  s.showSetup(
    "Cockpit set 01:00Z: ALT 4500",
    ["Autopilot altitude 4,500 ft"],
    "r",
  );
  // Not at the flight's first answer, as a route plugin may not have asked
  // yet.
  await poll(s);
  assert.deepEqual(plain(all), []);
  await poll(s);
  assert.equal(all.length, 2);
  assert.deepEqual(plain(s.setupLines.get()), [
    "Autopilot altitude 4,500 ft",
    ARRIVAL_LINE,
  ]);
  assert.equal(s.setupWarn, false);

  // Not taken: amber.
  const not = cockpitSender(
    { route: NAV_ROUTE, facilities: ARRIVAL_FACILITIES },
    Object.assign({ "PLANE LONGITUDE": 7.7 }, EN_ROUTE),
    ["K:COM_STBY_RADIO_SET_HZ"],
  );
  not.s.showSetup(
    "Cockpit set 01:00Z: ALT 4500",
    ["Autopilot altitude 4,500 ft"],
    "r",
  );
  await poll(not.s);
  await poll(not.s);
  assert.equal(not.s.setupStatus.get(), "Cockpit set 01:00Z: ALT 4500");
  assert.equal(not.s.setupLines.get().length, 2);
  assert.equal(not.s.setupWarn, true);
});

test("Sender: arrival presets of a route saved again in flight, on their own on the page, amber where not taken", async () => {
  const box = { route: NAV_ROUTE, facilities: ARRIVAL_FACILITIES };
  const { s, all } = cockpitSender(
    box,
    Object.assign({ "PLANE LONGITUDE": 7.7 }, EN_ROUTE),
    ["K:COM2_STBY_RADIO_SET_HZ"],
  );
  s.showSetup(
    "Cockpit set 01:00Z: ALT 4500",
    ["Autopilot altitude 4,500 ft"],
    "r",
  );
  const styles = notified(s);
  await poll(s);
  // Saved again in flight: the set-up's lines go with the route before,
  // the arrival's line shows on its own.
  box.route = Object.assign({}, NAV_ROUTE, { id: "r2", savedAt: 3000000 });
  await poll(s);
  assert.equal(all.length, 2);
  const line = ARRIVAL_LINE + " not taken by this aircraft";
  assert.equal(s.setupStatus.get(), line);
  assert.deepEqual(plain(s.setupLines.get()), []);
  assert.equal(s.setupShownFor, "r2");
  assert.equal(s.setupWarn, true);
  // Also where a route plugin preset it, of which the app has the lines.
  assert.equal(app().pluginSetupWarn("", [s.setupStatus.get()]), true);
  assert.deepEqual(styles, [[line, "warning"]]);
});

test("Sender: no arrival presets while it waits to see whether a route plugin loads the route", async () => {
  const box = { route: NAV_ROUTE, facilities: ARRIVAL_FACILITIES };
  const { s, all, clock } = cockpitSender(
    box,
    Object.assign({ "PLANE LONGITUDE": 7.7 }, EN_ROUTE),
  );
  await poll(s);
  s.settleUntil = clock.now + 60000;
  await poll(s);
  await poll(s);
  assert.deepEqual(plain(all), []);
  s.settleUntil = 0;
  await poll(s);
  assert.equal(all.length, 2);
});

test("Sender: arrival presets are the route plugin's where it loads the routes, its line notified", async () => {
  const box = {
    route: NAV_ROUTE,
    facilities: ARRIVAL_FACILITIES,
    g1000: true,
    avionics: "G3000",
  };
  const { s, all, notes } = cockpitSender(
    box,
    Object.assign({ "PLANE LONGITUDE": 7.7 }, EN_ROUTE),
  );
  await poll(s);
  await poll(s);
  await poll(s);
  assert.deepEqual(plain(all), []);
  assert.deepEqual(notes, []);

  // The route plugin's, as SkyDemonConnect hands it on: once.
  box.route = Object.assign({}, NAV_ROUTE, {
    cockpitSetupState: ARRIVAL_LINE,
  });
  await poll(s);
  await poll(s);
  box.route = Object.assign({}, NAV_ROUTE, {
    cockpitSetupDone: "Cockpit set: ALT 4500\n" + ARRIVAL_LINE,
  });
  await poll(s);
  assert.deepEqual(notes, ["The G3000: " + ARRIVAL_LINE]);
  assert.deepEqual(plain(all), []);

  // A warning where not taken; one changed meanwhile is taken.
  const styles = notified(s);
  for (const line of [
    "Arrival EDCC: COM1 standby Tower 119.300: changed to 121.900 meanwhile",
    "Arrival EDDD: COM1 standby Tower 118.100 not taken by this aircraft",
  ]) {
    box.route = Object.assign({}, NAV_ROUTE, {
      cockpitSetupDone: "Cockpit set: ALT 4500\n" + line,
    });
    await poll(s);
  }
  assert.deepEqual(styles, [
    [
      "The G3000: Arrival EDCC: COM1 standby Tower 119.300: changed to 121.900 meanwhile",
      "info",
    ],
    [
      "The G3000: Arrival EDDD: COM1 standby Tower 118.100 not taken by this aircraft",
      "warning",
    ],
  ]);
});

test("Sender: no arrival presets with the set-up off, nor on the ground", async () => {
  const box = {
    route: Object.assign({}, NAV_ROUTE, { cockpitSetup: false }),
    facilities: ARRIVAL_FACILITIES,
  };
  const { s, all, values } = cockpitSender(
    box,
    Object.assign({ "PLANE LONGITUDE": 7.7 }, EN_ROUTE),
  );
  await poll(s);
  await poll(s);
  assert.deepEqual(plain(all), []);
  // On again, but on the ground: none; airborne again, preset.
  box.route = NAV_ROUTE;
  values["SIM ON GROUND"] = 1;
  await poll(s);
  await poll(s);
  assert.deepEqual(plain(all), []);
  values["SIM ON GROUND"] = 0;
  await poll(s);
  assert.equal(all.length, 2);
});

test("Sender: the arrival presets stay with the route the avionics hold until they took the one picked", () => {
  const { setup } = cockpitSender({ route: NAV_ROUTE }).s;
  const to = (id, picked) => ({ id, name: id, points: [], picked });
  const of = (route) => setup.arrivalOf(route, { takeoffs: [] }).id;
  // Nothing in the avionics: the newest, picked or not.
  assert.equal(of(to("out")), "out");
  assert.equal(of(to("back", true)), "back");
  setup.nextFlight();
  setup.flies(to("out"));
  assert.equal(of(to("out")), "out");
  assert.equal(of(to("back", true)), "out");
  // Saved in flight, it is the newest's, whatever they hold.
  assert.equal(of(to("saved")), "saved");
  assert.equal(of(to("back", true)), "saved");
  setup.flies(to("back"));
  assert.equal(of(to("back", true)), "back");
  // The next flight starts with the one handed out.
  setup.flies(to("out"));
  setup.nextFlight();
  assert.equal(of(to("back", true)), "back");
});
