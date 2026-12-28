// Unit tests of the steps to a set cockpit on the EFB app's page, and of
// what the page makes of the lines a cockpit set-up tells: see load.js,
// efb-helpers.js and efb-cockpit-helpers.js.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { plain } = require("./load.js");
const { app, C172, ROUTE, poll, viewed, simFac } = require("./efb-helpers.js");
const {
  LEVEL_ROUTE,
  TURN_ROUTE,
  NAV_ROUTE,
  NAV_FACILITIES,
  FAR_OLD_ROUTE,
  autopilotSender,
  cockpitSender,
  efbLandedAtEnd,
  efbTurnAround,
  efbAvionicsAgain,
  stable,
} = require("./efb-cockpit-helpers.js");

/** The steps of s as text: those done, the one to do, and what is said. */
function told(s) {
  const shown = s.steps.get();
  if (!shown) {
    return null;
  }
  const done = shown.steps.filter((x) => x.done).map((x) => x.label);
  return [
    done.join(", "),
    shown.steps[shown.at].label + " of " + shown.steps.length,
    shown.short,
    shown.lasted,
  ];
}

/** The status line of the page of s, a Sender, as its text. */
function statusLine(s) {
  const { sender, r } = viewed();
  sender.route = s.route;
  sender.elsewhere = s.elsewhere;
  for (const name of [
    "setupShownFor",
    "setupByPlugin",
    "setupWarn",
    "avionics",
    "taxiChecked",
  ]) {
    sender[name] = s[name];
  }
  for (const name of [
    "status",
    "sent",
    "setupLines",
    "setupStatus",
    "setupState",
    "page",
    "steps",
  ]) {
    sender[name].set(s[name].get());
  }
  return r.statusBar.instance.innerHTML
    .replace(/<[^>]*>/g, "|")
    .replace(/\|+/g, "|")
    .replace(/\u00a0/g, " ");
}

/** autopilotSender's of box, cold and dark. */
function coldSender(box) {
  Object.assign(box, { caught: {}, timers: [15000, 1000, 2000] });
  const t = autopilotSender(box);
  t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
  return t;
}

/** A second of t's flight, of ms. */
function second(t, ms) {
  t.clock.now += ms || 0;
  t.s.refreshPage();
}

test("Sender: the steps to a set cockpit follow the aircraft's battery and avionics, then its power, until it is set", async () => {
  const box = { route: LEVEL_ROUTE };
  const t = coldSender(box);
  await poll(t.s);
  assert.equal(t.s.page.get().phase, "cockpit");
  const START = "Route, At its start";
  assert.deepEqual(plain(told(t.s)), [
    START,
    "Battery of 5",
    "Turn on the battery",
    null,
  ]);
  t.values["ELECTRICAL MAIN BUS VOLTAGE"] = 24;
  second(t);
  assert.deepEqual(plain(told(t.s)), [
    START + ", Battery",
    "Avionics of 5",
    "Turn on the avionics",
    null,
  ]);
  // A bar of five seconds, counted by the sim's clock of the app.
  t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await poll(t.s);
  assert.deepEqual(plain(told(t.s)), [
    START + ", Battery, Avionics",
    "Cockpit set of 5",
    "Avionics are starting",
    0,
  ]);
  assert.match(t.s.steps.get().text, /^Cockpit set in 5 seconds$/);
  second(t, 4000);
  assert.equal(told(t.s)[3], 4);
  assert.match(t.s.steps.get().text, /^Cockpit set in 1 second$/);
  // The power gone again: back to it.
  t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
  second(t, 100);
  assert.equal(told(t.s)[2], "Turn on the avionics");
  t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await poll(t.s);
  second(t, 6000);
  assert.equal(told(t.s)[2], "Setting the cockpit");
  stable(box);
  await poll(t.s);
  assert.equal(told(t.s), null);
  assert.notEqual(t.s.setupStatus.get(), "");
});

test("Sender: the steps say where the aircraft tells nothing of its power for long, each step anew", async () => {
  const t = coldSender({ route: LEVEL_ROUTE });
  await poll(t.s);
  second(t, 29000);
  assert.equal(t.s.steps.get().stuck, false);
  second(t, 1000);
  assert.equal(t.s.steps.get().stuck, true);
  t.values["ELECTRICAL MAIN BUS VOLTAGE"] = 24;
  second(t);
  assert.equal(t.s.steps.get().stuck, false);
  second(t, 30000);
  assert.equal(t.s.steps.get().stuck, true);
  // Another flight, from the start.
  t.s.leaveFlight();
  t.s.refreshPage();
  assert.equal(told(t.s), null);
});

test("Sender: no steps with the set-up off, once it flew, or while the page needs Send at the route's start", async () => {
  const t = coldSender({ route: LEVEL_ROUTE });
  await poll(t.s);
  assert.notEqual(told(t.s), null);
  for (const [set, back] of [
    [() => t.s.setupSwitch.on.set(false), () => t.s.setupSwitch.on.set(true)],
    [() => (t.s.failing = 1), () => (t.s.failing = null)],
    [() => (t.s.unreadable = true), () => (t.s.unreadable = false)],
    [() => (t.s.seen.flew = true), () => (t.s.seen.flew = false)],
    [() => (t.s.sentId = "older"), () => (t.s.sentId = LEVEL_ROUTE.id)],
  ]) {
    set();
    second(t);
    assert.equal(told(t.s), null, String(set));
    back();
    second(t);
    assert.notEqual(told(t.s), null, String(back));
  }
});

test("SetupSteps: a route plugin's wait, the airport alone, on the way to the start, and what the set-up says instead", () => {
  const values = Object.assign({}, C172, {
    "ELECTRICAL AVIONICS BUS VOLTAGE": 0,
  });
  const { SetupSteps } = app(values);
  const look = (o) => {
    const steps = new SetupSteps();
    steps.lookPower();
    const s = steps.look(
      Object.assign(
        {
          state: "",
          route: true,
          from: "",
          atStart: true,
          moving: false,
          noLoads: "",
        },
        o,
      ),
    );
    last = s;
    return s && [s.at, s.steps.length, s.title];
  };
  let last;
  const waits = "Cockpit set-up waits for the avionics' power\nPower: …";
  for (const state of [
    waits,
    "The G1000: " + waits,
    "The G3X Touch: " + waits,
  ]) {
    assert.deepEqual(plain(look({ state })), [2, 5, "Turn on the battery"]);
  }
  // Without a route that counts, once it waits to set up the airport.
  assert.deepEqual(plain(look({ route: false, state: waits })), [
    0,
    3,
    "Turn on the battery",
  ]);
  assert.equal(look({ route: false }), null);
  // Away from the start.
  assert.deepEqual(plain(look({ atStart: false })), [
    1,
    5,
    "Go to the route's start",
  ]);
  for (const why of [
    "not at the route's start (12 NM away)",
    "the aircraft is rolling",
    "taxiing",
  ]) {
    const state = "The G1000: Cockpit not set up: " + why;
    assert.deepEqual(
      plain(look({ atStart: false, from: "EDKB", state })),
      [1, 5, "Go to EDKB"],
      why,
    );
  }
  assert.equal(last.away, true);
  // There, but taxiing: to stop, not to go there.
  const taxies = { from: "EDKB", moving: true };
  assert.deepEqual(plain(look(taxies)), [1, 5, "Stop the aircraft"]);
  assert.equal(last.away, false);
  assert.equal(last.short, "Stop to have the cockpit set");
  // The airport alone, though the route flown still counts.
  const alone =
    waits + "\nFor EDDK, without a route: your newest route starts 7 NM away";
  for (const state of [alone, "The G1000: " + alone]) {
    assert.deepEqual(plain(look({ state })), [0, 3, "Turn on the battery"]);
    assert.equal(last.airport, "EDDK");
  }
  look({ state: waits + "\nFor EDDK-EDDF: sent by itself at its start" });
  assert.equal(last.airport, "");
  // Any other reason stays, and what is left as it is.
  for (const state of [
    "Cockpit not set up: the route has no points",
    "The G1000: Cockpit left as it is: set up before",
  ]) {
    assert.equal(look({ state }), null, state);
  }
  // On already as the flight starts: it has lasted.
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  assert.deepEqual(plain(look({ state: waits })), [
    4,
    5,
    "Setting the cockpit",
  ]);
  assert.equal(last.lasted, 5);
  // No bar on the way to the start, though the avionics are on.
  assert.deepEqual(plain(look({ atStart: false })), [
    1,
    5,
    "Go to the route's start",
  ]);
  assert.equal(last.lasted, null);
});

test("Sender: taxiing at the route's start with the avionics off, the steps say to stop, not to go there", async () => {
  const t = coldSender({ route: LEVEL_ROUTE });
  await poll(t.s);
  t.values["GROUND VELOCITY"] = 8;
  await poll(t.s);
  second(t);
  assert.equal(t.s.steps.get().title, "Stop the aircraft");
  assert.match(statusLine(t.s), /\|Stop to have the cockpit set\|$/);
  t.values["GROUND VELOCITY"] = 0;
  await poll(t.s);
  second(t);
  assert.equal(told(t.s)[2], "Turn on the battery");
});

test("Sender: the avionics off again before the flight, the status line says so once it lasts, not that the route is loaded, and what was set stays, without the steps", async () => {
  const box = { route: NAV_ROUTE };
  const t = cockpitSender(box);
  const BUS = "ELECTRICAL AVIONICS BUS VOLTAGE";
  const GREEN = /^\|Route loaded, cockpit set 01:00Z\|/;
  const OFF = /^\|Cockpit set 01:00Z, avionics off\|/;
  await poll(t.s);
  second(t);
  const set = plain(t.s.setupLines.get());
  assert.ok(set.length > 3);
  assert.match(statusLine(t.s), GREEN);
  // The starter pulls the bus down for some seconds: nothing changes.
  const on = t.values[BUS];
  for (const down of [0, 7]) {
    t.values[BUS] = down;
    for (let s = 0; s < 9; s++) {
      second(t, 1000);
      assert.match(statusLine(t.s), GREEN);
    }
    t.values[BUS] = on;
    second(t, 1000);
    assert.match(statusLine(t.s), GREEN);
  }
  t.values[BUS] = 0;
  second(t, 1000);
  second(t, 9000);
  assert.match(statusLine(t.s), GREEN);
  second(t, 1000);
  assert.match(statusLine(t.s), OFF);
  await poll(t.s);
  second(t, 60000);
  assert.match(statusLine(t.s), OFF);
  assert.equal(told(t.s), null);
  assert.deepEqual(plain(t.s.setupLines.get()), set);
  t.values[BUS] = on;
  second(t, 1000);
  assert.match(statusLine(t.s), GREEN);
  assert.equal(told(t.s), null);

  // Emptied with their power, the avionics don't have the route until it
  // is loaded again: at once.
  t.s.sent.set(false);
  t.values[BUS] = 0;
  second(t, 1000);
  assert.match(statusLine(t.s), OFF);

  // In flight as before: what it is off for is no matter of the set-up.
  t.s.sent.set(true);
  t.values["SIM ON GROUND"] = 0;
  t.s.seen = { flew: true, at: null };
  second(t, 60000);
  assert.equal(t.s.page.get().off, false);
});

test("Sender: of an aircraft that never told its avionics' power, the status line says nothing of it", () => {
  const values = { "ELECTRICAL AVIONICS BUS VOLTAGE": 0 };
  const scope = app(values);
  const steps = new scope.SetupSteps();
  for (let s = 0; s < 3; s++) {
    steps.lookPower();
    assert.equal(steps.offFor(0), false);
  }
  // By its main bus and its avionics master, until either goes off.
  values["ELECTRICAL MAIN BUS VOLTAGE"] = 24;
  values["AVIONICS MASTER SWITCH:1"] = 1;
  steps.lookPower();
  assert.equal(steps.offFor(0), false);
  values["AVIONICS MASTER SWITCH:1"] = 0;
  steps.lookPower();
  assert.equal(steps.offFor(0), true);
  // Not in the next flight.
  steps.restart();
  steps.lookPower();
  assert.equal(steps.offFor(0), false);
});

test("SetupSteps: avionics turned off and on again while the set-up waits for the next flight show their start at once, not for a drop of their power nor long", () => {
  const BUS = "ELECTRICAL AVIONICS BUS VOLTAGE";
  const clock = { t: Date.UTC(2026, 5, 1) };
  const values = Object.assign({}, C172, { [BUS]: 28 });
  const { SetupSteps } = app(values, { Date: { now: () => clock.t } });
  const steps = new SetupSteps();
  const waits =
    "Cockpit set-up waits for the next flight\nSave its route in SkyDemon, or turn the avionics off and on";
  /** The title a second on, with the bus at volts, whether it says back. */
  const look = (volts, state = waits, turned = true) => {
    values[BUS] = volts;
    clock.t += 1000;
    steps.lookPower(turned);
    const s = steps.look({
      state,
      route: true,
      from: "",
      atStart: true,
      moving: false,
      noLoads: "",
    });
    return s && [s.title, s.steps.length, !!s.back];
  };
  assert.equal(look(28), null);
  // The starter draws on the battery.
  assert.equal(look(7), null);
  assert.equal(look(28), null);
  assert.equal(look(0), null);
  for (let s = 0; s < 15; s++) {
    assert.deepEqual(
      plain(look(28)),
      [s < 5 ? "Avionics are starting" : "Setting the cockpit", 3, true],
      s + " s",
    );
  }
  assert.equal(look(28), null);
  // On again before the engine stopped: that sets nothing up.
  assert.equal(look(0, waits, false), null);
  assert.equal(look(28, waits, false), null);
  assert.equal(look(28), null);
  // Once the set-up tells of it, as ever.
  assert.equal(look(0), null);
  const power = "Cockpit set-up waits for the avionics' power";
  assert.deepEqual(
    plain(look(28, power + "\nFor EDBB, without a route: after the landing")),
    ["Avionics are starting", 3, false],
  );
});

test("avionicsOff: without power, but not where it only dropped", () => {
  const BUS = "ELECTRICAL AVIONICS BUS VOLTAGE";
  const MAIN = "ELECTRICAL MAIN BUS VOLTAGE";
  const MASTER = "AVIONICS MASTER SWITCH:1";
  const CIRCUIT = "CIRCUIT AVIONICS ON";
  for (const [values, want] of [
    [{}, true],
    [{ [BUS]: 7 }, false],
    [{ [BUS]: 0.5 }, true],
    [{ [CIRCUIT]: 1 }, false],
    // The main bus pulled down, the avionics master switch still on, also
    // where the avionics' bus or their circuit had power before.
    [{ [MAIN]: 7, [MASTER]: 1 }, false],
    [{ [MAIN]: 7, [MASTER]: 0 }, true],
    [{ [MAIN]: 0.5, [MASTER]: 1 }, true],
    [{ [MAIN]: 24, [MASTER]: 0 }, true],
    // The main bus up: by a switch or breaker of their own.
    [{ [MAIN]: 24, [MASTER]: 1 }, true],
  ]) {
    assert.equal(app(values).avionicsOff(), want, JSON.stringify(values));
  }
});

test("Sender: after a landing in a turnaround, moved or flown off elsewhere, the page never says the route flown is loaded and the cockpit set", async () => {
  const GREEN = /Route loaded, cockpit set/;
  // A turnaround where the route flown doesn't start: only the airport is
  // set up, once the avionics are on again.
  const box = { route: LEVEL_ROUTE, facilities: NAV_FACILITIES };
  const t = cockpitSender(box);
  await poll(t.s);
  assert.equal(t.s.setupOf(), "route");
  assert.match(statusLine(t.s), GREEN);
  t.values["ENG COMBUSTION:1"] = 1;
  await efbLandedAtEnd(t);
  await efbTurnAround(t);
  await poll(t.s);
  second(t);
  assert.equal(t.s.setupOf(), "flown");
  assert.match(statusLine(t.s), /^\|EDAA-EDBB flown\. /);
  await efbAvionicsAgain(t, box);
  second(t);
  assert.equal(t.s.setupOf(), "airport");
  assert.match(statusLine(t.s), /^\|EDAA-EDBB flown\. /);

  // Moved on the ground to where none of it starts.
  const m = cockpitSender({ route: NAV_ROUTE });
  await poll(m.s);
  assert.match(statusLine(m.s), GREEN);
  m.values["PLANE LATITUDE"] = 51;
  await poll(m.s);
  await poll(m.s);
  second(m);
  assert.equal(m.s.counts(m.s.route), false);
  assert.match(statusLine(m.s), /^\|No route for this flight: /);

  // Taken off elsewhere after a long stand, with what the flight before
  // set up still shown.
  m.s.showSetup("Cockpit set 01:00Z: ALT 4500", [], NAV_ROUTE.id, false);
  assert.equal(m.s.setupOf(), "flown");
  assert.match(statusLine(m.s), /^\|No route for this flight: /);
  m.s.showSetup("Cockpit set 01:00Z: x", [], NAV_ROUTE.id, true);
  assert.match(statusLine(m.s), /^\|No route for this flight: /);
});

test("Sender: an arrival preset alone is no set cockpit: the turnaround after it shows the steps, and until then the route at its start is to be sent, which sets it up too", async () => {
  const box = { route: LEVEL_ROUTE, caught: {}, timers: [15000, 1000, 2000] };
  const t = autopilotSender(box);
  await poll(t.s);
  // The next leg's, saved during the flight, with its arrival preset.
  await efbLandedAtEnd(t);
  box.route = TURN_ROUTE;
  await poll(t.s);
  for (const at of ["Unicom 123.650", "Tower 119.300"]) {
    const line = "Arrival EDCC: COM1 standby " + at;
    await t.s.sayArrival(
      Promise.resolve({ line, summary: "", ok: true }),
      "r2",
    );
    // The later in place of the one before, not a line of it.
    assert.equal(t.s.setupStatus.get(), line);
    assert.deepEqual(plain(t.s.setupLines.get()), []);
  }
  // Standing, its engine still running.
  t.values["GROUND VELOCITY"] = 0;
  for (let i = 0; i < 6; i++) {
    t.look();
  }
  await poll(t.s);
  second(t);
  assert.equal(t.s.setUpSaid(), "");
  assert.equal(t.s.setUpNeeded(), true);
  assert.equal(t.s.page.get().send, true);
  assert.equal(t.s.page.get().setUp, false);
  assert.doesNotMatch(statusLine(t.s), /cockpit set\|/);
  t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
  await efbTurnAround(t);
  await poll(t.s);
  t.s.showSetup("Arrival EDCC: COM1 standby Unicom 123.650", [], "r2", false);
  second(t);
  assert.match(t.s.setupState.get(), /waits for the avionics' power/);
  assert.equal(told(t.s)[2], "Turn on the battery");
  assert.match(statusLine(t.s), /\|Turn on the battery\|$/);
});

test("Sender: the avionics' question about the route goes before the steps, as something to do", async () => {
  const QUESTION = "The G1000 asks whether to load Aa-Bb: answer LOAD or KEEP";
  const t = coldSender({ route: LEVEL_ROUTE });
  await poll(t.s);
  t.s.avionics = "G1000";
  second(t);
  assert.notEqual(told(t.s), null);
  for (const [state, asked] of [
    ["asked", true],
    ["busy", true],
    ["tooMany", true],
    ["unasked", false],
  ]) {
    t.s.pluginRoute = Object.assign({}, t.s.pluginRoute, { state });
    second(t);
    assert.equal(told(t.s), null, state);
    assert.equal(t.s.page.get().asked, asked, state);
  }
  t.s.pluginRoute = Object.assign({}, t.s.pluginRoute, { state: "asked" });
  second(t);
  t.s.status.set(QUESTION);
  assert.equal(statusLine(t.s), "|" + QUESTION + "|");
  t.s.pluginRoute = Object.assign({}, t.s.pluginRoute, { state: "loaded" });
  second(t);
  assert.equal(t.s.page.get().asked, false);
  assert.notEqual(told(t.s), null);
});

test("Sender: the fuel and payload the set-up will load, or why it won't, while it waits at the start; Load isn't needed", async () => {
  const box = { route: NAV_ROUTE, caught: {}, timers: [15000, 1000, 2000] };
  const t = cockpitSender(box, {
    "ELECTRICAL AVIONICS BUS VOLTAGE": 0,
    // Else they load at once, without the avionics.
    "BRAKE PARKING POSITION": 0,
  });
  await poll(t.s);
  const said = () => {
    second(t);
    const { load, later } = t.s.page.get();
    return [load, later, t.s.steps.get().noLoads];
  };
  const WILL = "Will be loaded with the cockpit set-up";
  const WONT = "The cockpit set-up won't load them: ";
  t.values["BRAKE PARKING POSITION"] = 1;
  assert.deepEqual(plain(said()), [null, WILL, ""]);
  // Of a route plugin's too.
  t.s.avionics = "G1000";
  assert.deepEqual(plain(said()), [null, WILL, ""]);
  t.s.avionics = false;
  t.values["ENG COMBUSTION:1"] = 1;
  const runs = "the engines run";
  assert.deepEqual(plain(said()), [null, WONT + runs, runs]);
  t.values["ENG COMBUSTION:1"] = 0;
  t.values["BRAKE PARKING POSITION"] = 0;
  const brake = "the parking brake is off";
  assert.deepEqual(plain(said()), [null, WONT + brake, brake]);
  // Theirs to load with the switch off.
  t.s.loadsSwitch.on.set(false);
  assert.equal(said()[1], "");
});

test("Sender: the payload a route plugin's set-up put in is weighed by the route it was seen with, not by a newer one", async () => {
  const done =
    "Cockpit set: ALT 4500, LOAD\n" +
    "Fuel and payload, SkyDemon's: fuel 75.7 L (20.0 gal); payload on 2 stations";
  const box = {
    route: Object.assign({}, NAV_ROUTE, { cockpitSetupDone: done }),
    g1000: true,
    avionics: "G3000",
  };
  const { s } = cockpitSender(box);
  assert.equal(s.setUpLoads, null);
  await poll(s);
  assert.equal(s.setupByPlugin, true);
  assert.equal(s.setUpLoads.id, NAV_ROUTE.id);
  // Another comes, saved with other loads, the set-up's lines as before.
  box.route = Object.assign({}, box.route, { id: "n2", loads: [] });
  await poll(s);
  assert.equal(s.route.id, "n2");
  assert.equal(s.setUpLoads.id, NAV_ROUTE.id);
  s.startFlight();
  assert.equal(s.setUpLoads, null);
});

test("Sender: a route plugin's set-up loaded what the plugin tells it was for, not the newest route's, saved as it ran; an older plugin's, the route's it was seen with", async () => {
  const done =
    "Cockpit set: ALT 4500, LOAD\n" +
    "Fuel and payload, SkyDemon's: fuel 75.7 L (20.0 gal); payload on 2 stations";
  const { loadsNumber } = app(C172);
  const own = loadsNumber(NAV_ROUTE);
  for (const [cockpitSetupPlan, holds, payload] of [
    [undefined, true, /^160 kg$/],
    [own, true, /^160 kg$/],
    [own + 1, false, /^2 stations$/],
  ]) {
    const box = {
      route: Object.assign({}, NAV_ROUTE, {
        cockpitSetupDone: done,
        cockpitSetupRun: 1766400000000,
        cockpitSetupPlan,
        routeState: "loaded",
      }),
      g1000: true,
      avionics: "G3000",
    };
    const { s } = cockpitSender(box);
    await poll(s);
    assert.equal(s.setUpHolds(s.route), holds);
    assert.equal(
      s.page.get().load,
      holds ? null : "SkyDemon's fuel and payload changed since the set-up",
    );
    // Its weight isn't this route's then.
    const { setupCells } = app(C172);
    const { figures } = setupCells(s.setupLines.get(), s.setUpLoads);
    assert.match(figures.find((f) => f.label === "Payload").value, payload);
  }
});

test("Sender: another route a route plugin's set-up wasn't of isn't told set up, until loaded from the same start or set up again", async () => {
  const lines =
    "\nAutopilot altitude 4,500 ft: the route's first leg" +
    "\nFuel and payload, SkyDemon's: fuel 75.7 L (20.0 gal); payload on 2 stations";
  const route = (more) =>
    Object.assign(
      {},
      NAV_ROUTE,
      {
        cockpitSetupDone: "Cockpit set: ALT 4500, LOAD" + lines,
        routeState: "loaded",
        routeText: "A loaded",
      },
      more,
    );
  const box = { route: route(), g1000: true, avionics: "G1000" };
  const { s } = cockpitSender(box);
  const told = async (more) => {
    box.route = route(more);
    await poll(s);
    const { load, later } = s.page.get();
    return [s.setupOf(), s.setUpBefore() !== "", load, later];
  };
  assert.deepEqual(plain(await told()), ["route", false, null, ""]);
  // From the same start, not loaded yet: its loads are in, and nothing
  // is being set.
  const points = NAV_ROUTE.points.slice();
  points[1] = Object.assign({}, points[1], { levelFt: 5500 });
  const next = { id: "n2", points, routeState: "asked", routeText: "" };
  assert.deepEqual(plain(await told(next)), ["", true, null, ""]);
  assert.equal(s.steps.get(), null);
  const waits = Object.assign({}, next, { routeState: "" });
  assert.deepEqual(plain(await told(waits)), ["", true, null, ""]);
  assert.equal(s.steps.get(), null);
  // With others: those are yet to be loaded.
  const loads = NAV_ROUTE.loads.map((l) =>
    Object.assign({}, l, { amount: l.amount + 5 }),
  );
  assert.deepEqual(plain(await told(Object.assign({ loads }, waits))), [
    "",
    true,
    null,
    "The G1000 loads them at the route's start",
  ]);
  // Set up again: told of it with that very answer.
  const again = Object.assign({}, waits, {
    cockpitSetupRun: 1766400000000,
    cockpitSetupDone:
      "Cockpit set again: ALT 5500\nAutopilot altitude 5,500 ft: the route's first leg, changed with the route",
  });
  assert.deepEqual(plain(await told(again)), ["route", false, null, ""]);
  assert.match(s.setupEarlier[0], /^Autopilot altitude 4,500 ft/);
});

test("setupCells: the values the set-up says it set, what the aircraft didn't take, and what isn't set", async () => {
  const { setupCells, comingCells } = app(C172);
  const text = (f) => [f.label, f.value, f.note].filter(Boolean).join(" ");
  // Of a real one, the COM radios in their order, the heading with the
  // courses of the same.
  const t = cockpitSender({ route: NAV_ROUTE });
  await poll(t.s);
  const cells = setupCells(t.s.setupLines.get());
  assert.deepEqual(plain([cells.hand, cells.bad]), [[], []]);
  const figures = cells.figures.map(text);
  for (const want of [
    "Altitude 4,500 ft",
    "QNH 1018 hPa",
    "COM1 121.855 EDAA Delivery",
    "COM1 standby 121.900 EDAA Ground",
    "COM2 123.130 EDAA ATIS",
    "COM2 standby 121.500 Guard",
    "NAV1 115.00 INN",
  ]) {
    assert.ok(figures.includes(want), want + " in " + figures.join("; "));
  }
  assert.ok(figures.some((f) => /^Fuel [\d.]+ L [\d.]+ gal$/.test(f)));
  // Its weight once the route it put in is known.
  assert.ok(figures.some((f) => /^Payload \d stations?$/.test(f)));
  assert.equal(t.s.setUpLoads.id, NAV_ROUTE.id);
  const weighed = setupCells(t.s.setupLines.get(), t.s.setUpLoads);
  assert.ok(
    weighed.figures
      .map(text)
      .some((f) => /^Payload 160 kg \d stations?$/.test(f)),
  );
  const radios = figures.filter((f) => /^(COM|NAV)\d (standby )?1/.test(f));
  assert.deepEqual(radios, radios.slice().sort());
  assert.ok(radios.length >= 5);

  // As texts, which the page escapes; what the aircraft didn't take, or
  // what went back, on its own; one of the pilot's own since, as it isn't
  // as set, in no cell.
  const odd = setupCells([
    "Heading bug 093°: the first leg's magnetic course",
    "NAV1 course 093°: the first leg's magnetic course",
    "NAV2 course 120°: the leg to <b>'s magnetic course",
    "COM1 <b> 121.900: EDAA's, of the sim's airport data",
    "Autopilot altitude FL80 not taken by this aircraft",
    "COM2 went back to 124.850 after it was set, also when set again: the aircraft's radio keeps its own",
    "ADF not set: no NDB on the route",
    "Transponder not set: no VFR code known for EDAA",
    "QNH stays, changed since",
    "Lights on",
  ]);
  assert.deepEqual(plain(odd.figures.map(text)), [
    "Heading, course 093°",
    "NAV2 course 120°",
    "COM1 121.900 EDAA <b>",
  ]);
  // To set by hand, in a cell too, but as text what has a reason of its own;
  // nor is said what the route has none of.
  assert.deepEqual(plain(odd.hand.map(text)), ["Altitude FL80"]);
  assert.deepEqual(plain(odd.bad), [
    "COM2 went back to 124.850 after it was set, also when set again: the aircraft's radio keeps its own",
  ]);
  assert.deepEqual(plain(odd.not), [
    "transponder (no VFR code known for EDAA)",
  ]);
  const refusing = setupCells([
    "NAV1 course 093° not taken by this aircraft",
    "Heading bug 093° not taken by this aircraft",
    "COM2 ATIS 123.130 not taken by this aircraft",
    "COM1 CTAF 122.605 not taken by this aircraft",
    "Altimeter QNH 1018 hPa not taken by this aircraft",
    "Altimeter QNH 1018 hPa not taken by this aircraft (the altimeter is on STD)",
  ]);
  assert.deepEqual(plain(refusing.hand.map(text)), [
    "Heading, course 093°",
    "COM1 122.605 CTAF",
    "COM2 123.130 ATIS",
    "QNH 1018 hPa",
  ]);
  assert.deepEqual(plain(refusing.bad), [
    "Altimeter QNH 1018 hPa not taken by this aircraft (the altimeter is on STD)",
  ]);

  // Set again after it changed is as set; what went back, or stays, isn't.
  const again = setupCells([
    "Heading bug 093°: the first leg's magnetic course (set again after it changed to 120)",
    "COM2 ATIS 123.130: EDAA's, of the sim's airport data (set again after it changed to 124.850)",
    "Altimeter set to QNH 1018 hPa: the sim's sea-level pressure (set again after it changed to 1013 hPa)",
    "ADF 340.5 DR: the route's first NDB",
    "ADF standby 312.0 BKN: the route's second NDB",
    "NAV1 course 093° stays as it is: its VOR no longer on the route",
    "NAV2 112.30 LEG stays: no VOR on the route",
    "COM1 121.900 stays, not set to 121.855: you changed it",
    "NAV1 115.00 INN: changed to 110.50 meanwhile",
  ]);
  assert.deepEqual(plain(again.figures.map(text)), [
    "Heading 093°",
    "COM2 123.130 EDAA ATIS",
    "QNH 1018 hPa",
    "ADF 340.5 DR",
    "ADF standby 312.0 BKN",
  ]);
  // A set again tells what it changed: what was set before it stays, but
  // what the pilot has changed since, or the aircraft didn't take.
  const first = [
    "Autopilot altitude 4,500 ft: the route's first leg",
    "Heading bug 093°: the first leg's magnetic course",
    "NAV1 course 093°: the first leg's magnetic course",
    "NAV2 course 120°: the leg to LEG's magnetic course",
    "Altimeter set to QNH 1018 hPa: the sim's sea-level pressure",
    "COM1 Delivery 121.855: EDAA's, of the sim's airport data",
    "COM2 standby guard 121.500",
    "ADF standby 340.5 DR: the route's first NDB",
    "Fuel and payload, SkyDemon's: fuel 75.7 L (20.0 gal); payload on 2 stations",
    "NAV1 115.00 INN not taken by this aircraft",
  ];
  const changed = (lines) => {
    const c = setupCells(lines, null, first);
    assert.deepEqual(plain(c.bad), []);
    return [plain(c.figures.map(text)), plain(c.hand.map(text))];
  };
  const kept = [
    "QNH 1018 hPa",
    "COM1 121.855 EDAA Delivery",
    "COM2 standby 121.500 Guard",
    "ADF standby 340.5 DR",
    "Fuel 75.7 L 20.0 gal",
    "Payload 2 stations",
  ];
  assert.deepEqual(
    changed([
      "Autopilot altitude 5,500 ft: the route's first leg, changed with the route",
      "NAV1 113.10 SPR: the route's first VOR, changed with the route",
    ]),
    [
      [
        "Altitude 5,500 ft changed",
        "Heading, course 093°",
        "NAV2 course 120°",
        ...kept.slice(0, 3),
        "NAV1 113.10 SPR, changed",
        ...kept.slice(3),
      ],
      [],
    ],
  );
  const why = ": you changed it after the set-up";
  assert.deepEqual(
    changed([
      "ALT 7000 stays, not set to 5500" + why,
      "HDG 180 stays, not set to 090" + why,
      "CRS2 093 stays, not set to 015: NAV2 isn't on SPR",
      "QNH 1013 stays, not set to 1018" + why,
      "COM1 122.500 stays, not set to 121.855" + why,
      "COM2 STBY 119.000 stays, not set to 121.500" + why,
      "ADF 340.5 stays: no NDB on the route now",
    ]),
    [["NAV1 course 093°", ...kept.slice(3)], []],
  );
  const refused = "Autopilot altitude 5,500 ft not taken by this aircraft";
  const [left, hand] = changed([refused]);
  assert.ok(!left.some((f) => f.startsWith("Altitude")));
  assert.deepEqual(hand, ["Altitude 5,500 ft"]);
  // That of the airport alone, of several, as a real one says it.
  const far = cockpitSender({ route: FAR_OLD_ROUTE });
  await poll(far.s);
  assert.equal(far.s.setupOf(), "airport");
  const NONE =
    "Autopilot altitude, heading bug, courses, NAV, ADF and transponder not set, fuel and payload not loaded: no route";
  assert.ok(far.s.setupLines.get().includes(NONE));
  assert.deepEqual(plain(setupCells(far.s.setupLines.get()).not), []);

  // Before it: as far as known, with the loads where they are switched on.
  const scope = app(
    Object.assign({}, C172, {
      "SEA LEVEL PRESSURE": 1018.2,
      "KOHLSMAN SETTING MB:1": 1013,
      "AUTOPILOT AVAILABLE": 1,
      "COM AVAILABLE:1": 1,
      "COM AVAILABLE:2": 1,
      "NAV AVAILABLE:1": 1,
      "NAV AVAILABLE:2": 1,
      "ADF AVAILABLE:1": 1,
    }),
  );
  const next = (route, facs) => ({
    route,
    departure: facs[0] || null,
    fixes: facs.slice(1),
  });
  const coming = (loads, facs) =>
    scope.comingCells(next(NAV_ROUTE, facs || []), loads).figures.map(text);
  assert.ok(coming(true).includes("Altitude 4,500 ft"), coming(true).join());
  assert.ok(coming(true).includes("Fuel 75.7 L"));
  assert.ok(coming(true).includes("Payload 160 kg"));
  assert.ok(!coming(false).some((f) => /^(Fuel|Payload)/.test(f)));
  assert.ok(!coming(true).some((f) => /^(COM|NAV|ADF)/.test(f)));
  // The radios' actives, of the sim's facilities, as the set-up set them.
  const actives = figures.filter((f) => /^(COM|NAV)\d 1|^ADF/.test(f));
  const radio = (f) => /^(COM|NAV|ADF)/.test(f);
  assert.ok(actives.length >= 4);
  assert.deepEqual(
    plain(coming(true, NAV_FACILITIES).filter(radio).sort()),
    plain(actives.sort()),
  );
  // Nothing of a route without a level or loads but its radios'.
  assert.ok(
    comingCells(next(ROUTE, []), true).figures.every(
      (f) => f.label !== "Altitude" && f.label !== "Fuel",
    ),
  );
});

test("setupCells, comingCells: the transponder's code in a cell, or why it isn't set", () => {
  const values = Object.assign({}, C172, {
    "TRANSPONDER AVAILABLE": 1,
    "TRANSPONDER CODE:1": 2200,
  });
  const { setupCells, comingCells } = app(values);
  const text = (f) => [f.label, f.value, f.note].filter(Boolean).join(" ");
  const cells = (lines, earlier) => {
    const c = setupCells(lines, null, earlier);
    assert.deepEqual(plain(c.bad), []);
    return plain([c.figures.map(text), c.hand.map(text), c.not]);
  };
  const set = "Transponder 7000: the VFR code at EDAA";
  assert.deepEqual(cells([set]), [["Transponder 7000 VFR"], [], []]);
  const refused = "Transponder 7000 not taken by this aircraft";
  assert.deepEqual(cells([refused]), [[], ["Transponder 7000 VFR"], []]);
  assert.deepEqual(cells([refused], [set]), [[], ["Transponder 7000 VFR"], []]);
  assert.deepEqual(
    cells(["Transponder 7000: changed to 4512 meanwhile"], [set]),
    [[], [], ["transponder (changed to 4512 meanwhile)"]],
  );
  // A set again leaves it out: it stays as set.
  assert.deepEqual(cells(["Heading bug 093°: …"], [set]), [
    ["Transponder 7000 VFR", "Heading 093° changed"],
    [],
    [],
  ]);
  for (const [line, not] of [
    [
      "Transponder 4512 stays, not set to 7000: ATC may have assigned it",
      "transponder, which stays at 4512 (ATC may have assigned it)",
    ],
    [
      "Transponder not set: it is set only once, before the first takeoff",
      "transponder (it is set only once, before the first takeoff)",
    ],
    [
      "Transponder not set: no VFR code known for FACT",
      "transponder (no VFR code known for FACT)",
    ],
  ]) {
    assert.deepEqual(cells([line]), [[], [], [not]]);
  }

  const coming = (route, departure, coded) => {
    const c = comingCells({ route, departure, fixes: [] }, false, coded);
    return plain([
      c.figures.map(text).filter((f) => f.startsWith("Transponder")),
      c.not,
    ]);
  };
  const edaa = NAV_FACILITIES[0];
  const vfr = Object.assign({}, NAV_ROUTE, { vfr: true });
  assert.deepEqual(coming(vfr, edaa), [["Transponder 7000 VFR"], []]);
  assert.deepEqual(coming(vfr, edaa, true), [
    [],
    ["Not the transponder: it is set only once, before the first takeoff"],
  ]);
  values["TRANSPONDER CODE:1"] = 4512;
  assert.deepEqual(coming(vfr, edaa), [
    [],
    ["Not the transponder, which stays at 4512: ATC may have assigned it"],
  ]);
  values["TRANSPONDER CODE:1"] = 2200;
  // Nowhere known, said only once the airport is looked up, whose region
  // may tell.
  const field = Object.assign({}, vfr, { airports: ["1G4"] });
  assert.deepEqual(coming(field, null), [[], []]);
  const fac = simFac("A", "1G4", 50, 7);
  assert.deepEqual(coming(field, Object.assign({ region: "K2" }, fac)), [
    ["Transponder 1200 VFR"],
    [],
  ]);
  assert.deepEqual(coming(field, Object.assign({ region: "FA" }, fac)), [
    [],
    ["Not the transponder: no VFR code known for 1G4"],
  ]);
  // Nothing of an IFR route's, nor without a transponder.
  const ifr = Object.assign({}, vfr, { vfr: false });
  assert.deepEqual(coming(ifr, edaa), [[], []]);
  values["TRANSPONDER AVAILABLE"] = 0;
  assert.deepEqual(coming(vfr, edaa), [[], []]);
});
