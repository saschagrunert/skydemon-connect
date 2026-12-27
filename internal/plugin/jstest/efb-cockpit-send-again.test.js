// Unit tests of a tap on the EFB app's Send once its cockpit set-up ran,
// runs or waits: it sets up anew, or says why not, and the fuel and
// payload the pilot changed stay. See load.js and efb-helpers.js.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { plain, recorded, settle } = require("./load.js");
const { simFac, poll, pollGone, saying } = require("./efb-helpers.js");
const {
  LEVEL_ROUTE,
  autopilotSender,
  AP_SET,
  savedAgainRoute,
  stable,
  NAV_FACILITIES,
  NAV_ROUTE,
  summedTanks,
  withoutAirport,
  navSavedAgain,
  cockpitSender,
  comEvents,
  COM_EVENTS,
  lookingSender,
} = require("./efb-cockpit-helpers.js");

/** The fuel and payload's lines of what the set-up said. */
const fuelLines = (s) =>
  plain(s.setupLines.get().filter((l) => /^Fuel/.test(l)));

/** Holds setup's looks for a departure until the function returned. */
function holdDeparture(setup) {
  let release = () => {};
  const held = new Promise((r) => {
    release = r;
  });
  const withDeparture = setup.withDeparture.bind(setup);
  setup.withDeparture = (w) => held.then(() => withDeparture(w));
  return () => {
    setup.withDeparture = withDeparture;
    release();
  };
}

test("Sender: a tap on Send after the ATIS went from the sim's data puts guard on COM2's active, its standby left", async () => {
  const frequencies = [
    { type: 1, freqMHz: 123.13, name: "ATIS" },
    { type: 6, freqMHz: 118.1, name: "TOWER" },
  ];
  const box = {
    route: NAV_ROUTE,
    facilities: [
      Object.assign(simFac("A", "EDAA", 50, 7), { frequencies }),
    ].concat(NAV_FACILITIES.slice(1)),
  };
  const { s, all, values } = cockpitSender(box);
  await poll(s);
  assert.equal(values["COM ACTIVE FREQUENCY:2"], 123.13);
  assert.equal(values["COM STANDBY FREQUENCY:2"], 121.5);
  frequencies.shift();
  all.length = 0;
  s.sendNewest();
  await settle();
  assert.deepEqual(
    comEvents(all).filter(([e]) => /^K:COM2_/.test(e)),
    [["K:COM2_RADIO_SET_HZ", 121500000]],
  );
  assert.equal(values["COM ACTIVE FREQUENCY:2"], 121.5);
  assert.equal(values["COM STANDBY FREQUENCY:2"], 121.5);
});

test("Sender: a tap on Send after a set-up sets up anew, everything again, the fuel and payload only as the pilot left them", async () => {
  const box = { route: NAV_ROUTE };
  const { s, all, values, logged } = cockpitSender(box);
  await poll(s);
  assert.equal(all.length, 16);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
  // The aircraft reset, as by a GTN that came back up, but the fuel
  // and payload as loaded: set again, all of it, loaded again.
  Object.assign(values, {
    "AUTOPILOT ALTITUDE LOCK VAR:1": 0,
    "COM ACTIVE FREQUENCY:1": 124.85,
    "COM RECEIVE EX1:1": 0,
  });
  s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 2);
  assert.deepEqual(
    plain(all.slice(16).map(([event]) => event)),
    plain(all.slice(0, 16).map(([event]) => event)).filter(
      (event) => event !== "K:COM2_RECEIVE_SELECT",
    ),
  );
  assert.equal(values["AUTOPILOT ALTITUDE LOCK VAR:1"], 4500);
  assert.equal(values["COM ACTIVE FREQUENCY:1"], 121.855);
  assert.equal(values["COM RECEIVE EX1:1"], 1);
  assert.match(s.setupStatus.get(), /^Cockpit set 01:00Z: .*fuel and payload$/);
  assert.equal(
    saying(logged.log, "cockpit set-up for Aa - Bb: sent with a tap").length,
    1,
  );

  // The pilot's own fuel stays: the rest is set again.
  values["FUEL TANK LEFT MAIN QUANTITY"] = 15;
  values["FUEL TOTAL QUANTITY"] = 25;
  const before = all.length;
  s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 3);
  assert.ok(all.length > before);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 15);
  assert.ok(
    s.setupLines
      .get()
      .some((l) =>
        l.startsWith("Fuel and payload not loaded: you changed them since"),
      ),
    s.setupLines.get().join("\n"),
  );
});

test("Sender: a tap on Send while taxiing or once flown doesn't set up anew: what was set up stays, a notification says why while taxiing, the log once flown", async () => {
  const box = { route: LEVEL_ROUTE };
  const { s, keys, values, notes } = autopilotSender(box);
  await poll(s);
  assert.deepEqual(keys, [3500]);
  values["GROUND VELOCITY"] = 10;
  s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 2);
  assert.deepEqual(keys, [3500]);
  assert.equal(s.setupStatus.get(), AP_SET);
  assert.equal(notes[notes.length - 1], "Cockpit not set up anew: taxiing");
  // Nor once it stops: the tap is over.
  values["GROUND VELOCITY"] = 0;
  await poll(s);
  assert.deepEqual(keys, [3500]);
  assert.equal(s.setupStatus.get(), AP_SET);

  // Once flown: not either, as no set-up would, which only the log says.
  s.seen = { flew: true, at: null };
  const told = notes.length;
  s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 3);
  assert.deepEqual(keys, [3500]);
  assert.equal(s.setupStatus.get(), AP_SET);
  assert.deepEqual(notes.slice(told), ["EDAA-EDBB handed to the avionics"]);
});

test("Sender: a tap on Send while taxiing before any set-up waits as the set-up does, and sets up once the aircraft stops at the start", async () => {
  const box = { route: LEVEL_ROUTE };
  const { s, keys, values, notes } = autopilotSender(box);
  values["GROUND VELOCITY"] = 10;
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.deepEqual(keys, []);
  s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 2);
  assert.deepEqual(keys, []);
  assert.equal(
    s.setupState.get(),
    "Cockpit not set up: taxiing\nFor Aa - Bb: sent with a tap",
  );
  assert.ok(!notes.some((n) => n.startsWith("Cockpit not set up anew")));
  values["GROUND VELOCITY"] = 0;
  await poll(s);
  assert.deepEqual(keys, [3500]);
  assert.equal(s.setupStatus.get(), AP_SET);
});

test("Sender: a tap on Send while the set-up reads back starts it over: the one before says nothing", async () => {
  const box = { route: LEVEL_ROUTE, caught: {}, timers: [15000, 1000] };
  const { s, keys, logged } = autopilotSender(box);
  await poll(s);
  assert.deepEqual(keys, [3500]);
  const readBack = box.caught[2000];
  assert.equal(typeof readBack, "function");
  s.sendNewest();
  await settle();
  assert.deepEqual(keys, [3500, 3500]);
  readBack();
  await settle();
  assert.ok(
    saying(logged.log, "cockpit set-up for Aa - Bb gave way: it started over")
      .length > 0,
  );
  box.caught[2000]();
  await settle();
  assert.equal(s.setupStatus.get(), AP_SET);
});

test("Sender: a tap on Send while the set-up looks for its departure starts it over: the one before gives way, sets and loads nothing", async () => {
  const t = lookingSender();
  let fuelSets = 0;
  let fuel = t.values["FUEL TANK LEFT MAIN QUANTITY"];
  Object.defineProperty(t.values, "FUEL TANK LEFT MAIN QUANTITY", {
    configurable: true,
    get: () => fuel,
    set: (v) => {
      fuelSets++;
      fuel = v;
    },
  });
  await poll(t.s);
  assert.equal(t.box.searches, 3);
  assert.ok(t.s.setup.looking);
  // Tapped meanwhile: it starts over, and looks anew, as the one before
  // is done looking.
  t.s.sendNewest();
  await settle();
  assert.deepEqual(plain(t.all), []);
  t.release();
  await settle();
  // Set and loaded once, by the set-up after.
  assert.deepEqual(comEvents(t.all), COM_EVENTS);
  assert.equal(fuelSets, 1);
  assert.equal(fuel, 10);
  assert.ok(
    t.logged.log.includes(
      "[SkyDemonConnect] cockpit set-up for Aa - Bb gave way: it started over",
    ),
  );
  assert.match(t.s.setupStatus.get(), /^Cockpit set 01:00Z: /);
});

test("Sender: a tap on Send whose set-up sets while the flight's first still looks for its departure: that one gives way, and a route saved again is set again after", async () => {
  const t = lookingSender();
  await poll(t.s);
  assert.ok(t.s.setup.looking);
  // Tapped, its departure known: it sets at once.
  const facs = [0, 2, 3, 4, 1].map((i) => NAV_FACILITIES[i]);
  assert.equal(t.s.setUpAnew(NAV_ROUTE), true);
  t.s.setupWhy = "sent with a tap";
  t.s.setUp(NAV_ROUTE, facs, t.s.flight);
  await settle();
  assert.deepEqual(comEvents(t.all), COM_EVENTS);
  t.release();
  await settle();
  assert.deepEqual(comEvents(t.all), COM_EVENTS);
  assert.equal(t.s.setup.looking, false);
  // Saved again with another level: set again, as once a flight.
  t.box.route = Object.assign({}, NAV_ROUTE, {
    id: "n1",
    savedAt: NAV_ROUTE.savedAt + 60000,
    points: NAV_ROUTE.points.map((p, i) =>
      i > 0 && i < 4 ? Object.assign({}, p, { levelFt: 5500 }) : p,
    ),
  });
  await poll(t.s);
  assert.equal(t.values["AUTOPILOT ALTITUDE LOCK VAR:1"], 5500);
});

test("Sender: a tap on Send while the flight's first set-up looks for its departure, the power lost: the tap's sets up as the first, or a newer route once it came", async () => {
  // Tapped, or the route sent again by itself, as the first looks.
  for (const tap of [true, false]) {
    const t = lookingSender();
    await poll(t.s);
    assert.ok(t.s.setup.looking);
    t.box.caught = {};
    t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
    await poll(t.s);
    if (tap) {
      t.s.sendNewest();
    } else {
      t.s.setup.set(NAV_ROUTE, null, [], () => true, false, "sent again");
    }
    await settle();
    t.release();
    await settle();
    assert.deepEqual(plain(t.all), []);
    assert.equal(t.s.setup.over, false, "tap " + tap);
    // A newer route at the same start comes: it is set up.
    t.box.route = Object.assign({}, NAV_ROUTE, {
      id: "n2",
      savedAt: NAV_ROUTE.savedAt + 1,
    });
    await poll(t.s);
    await poll(t.s);
    t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
    await poll(t.s);
    stable(t.box);
    await poll(t.s);
    assert.deepEqual(comEvents(t.all), COM_EVENTS, "tap " + tap);
  }
});

test("Sender: a tap on Send of a route the plugin set up and then failed to load sets up, but not the fuel and payload, which the app has no record of", async () => {
  const done =
    "Cockpit set: ALT 4500, HDG 093\nFuel and payload, SkyDemon's: …";
  const box = {
    route: Object.assign({}, NAV_ROUTE, { cockpitSetupDone: done }),
    g1000: true,
    avionics: "G3000",
  };
  const { s, all, values, clock } = cockpitSender(box);
  await poll(s);
  assert.deepEqual(plain(all), []);
  // Failed for good: SkyDemonConnect leaves it to the app.
  box.g1000 = false;
  box.route = NAV_ROUTE;
  await pollGone(s, clock);
  values["FUEL TANK LEFT MAIN QUANTITY"] = 15;
  s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 1);
  assert.deepEqual(comEvents(all), COM_EVENTS);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 15);
  assert.ok(
    s.setupLines
      .get()
      .includes(
        "Fuel and payload not loaded: you may have changed them since the last set-up, so they stay",
      ),
    s.setupLines.get().join("\n"),
  );
});

test("Sender: after a route plugin's set-up, which left no record of the fuel and payload, a second tap keeps the pilot's too, and so does a load again", async () => {
  const box = {
    route: Object.assign({}, NAV_ROUTE, {
      cockpitSetupDone: "Cockpit set: ALT 4500, HDG 093",
    }),
    g1000: true,
    avionics: "G3000",
  };
  const { s, values, all, clock } = cockpitSender(box);
  await poll(s);
  // Failed for good: SkyDemonConnect leaves it to the app.
  box.g1000 = false;
  box.route = NAV_ROUTE;
  await pollGone(s, clock);
  values["FUEL TANK LEFT MAIN QUANTITY"] = 15;
  values["FUEL TOTAL QUANTITY"] = 25;
  const none =
    "Fuel and payload not loaded: you may have changed them since the last set-up, so they stay";
  s.sendNewest();
  await settle();
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 15);
  assert.ok(s.setupLines.get().includes(none), s.setupLines.get().join("\n"));
  const first = all.length;
  s.sendNewest();
  await settle();
  assert.ok(all.length > first);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 15);
  assert.ok(s.setupLines.get().includes(none), s.setupLines.get().join("\n"));
  // Saved again with other fuel: not loaded again by itself either.
  box.route = Object.assign({}, NAV_ROUTE, {
    id: "n3",
    savedAt: NAV_ROUTE.savedAt + 60000,
    loads: [
      { name: "Fuel", fuel: true, amount: 30 * 3.785411784 },
      { name: "Pilot & passenger", fuel: false, amount: 160 },
    ],
  });
  await poll(s);
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 15);
  assert.equal(
    s.resyncWhy,
    "SkyDemon's fuel and payload changed: not loaded again, you may have changed them since the last set-up, so they stay",
  );
});

test("Sender: a tap on Send after a set-up that loaded nothing keeps the fuel and payload the pilot changed since they were noted", async () => {
  const box = { route: NAV_ROUTE };
  const { s, values } = cockpitSender(box, { "ENG COMBUSTION:1": 1 });
  await poll(s);
  assert.ok(
    s.setupLines.get().includes("Fuel and payload not loaded: the engines run"),
  );
  // The engine off with the parking brake set: what it holds is noted.
  values["ENG COMBUSTION:1"] = 0;
  await poll(s);
  assert.notEqual(s.setup.loads, null);
  values["FUEL TANK LEFT MAIN QUANTITY"] = 15;
  values["FUEL TOTAL QUANTITY"] = 25;
  s.sendNewest();
  await settle();
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 15);
  assert.ok(
    s.setupLines
      .get()
      .some((l) =>
        l.startsWith("Fuel and payload not loaded: you changed them since"),
      ),
    s.setupLines.get().join("\n"),
  );
});

test("Sender: a tap on Send while the engines run after the app's set-up says so, and a tap once they are off loads the fuel and payload", async () => {
  const box = { route: NAV_ROUTE };
  const { s, values } = cockpitSender(box, { "ENG COMBUSTION:1": 1 });
  await poll(s);
  const before = values["FUEL TANK LEFT MAIN QUANTITY"];
  s.sendNewest();
  await settle();
  await poll(s);
  const lines = () => s.setupLines.get().join("\n");
  assert.ok(
    s.setupLines.get().includes("Fuel and payload not loaded: the engines run"),
    lines(),
  );
  values["ENG COMBUSTION:1"] = 0;
  await poll(s);
  s.sendNewest();
  await settle();
  assert.notEqual(values["FUEL TANK LEFT MAIN QUANTITY"], before, lines());
  assert.ok(
    !s.setupLines.get().some((l) => l.startsWith("Fuel and payload not")),
    lines(),
  );
});

test("Sender: a tap while the engines run, its set-up waiting for the avionics' power, keeps the fuel the pilot changed once they were off and the parking brake set", async () => {
  // Tapped once, or again as the first waits.
  for (const taps of [1, 2]) {
    const box = { route: NAV_ROUTE, caught: {}, timers: [15000, 1000, 2000] };
    const { s, values } = cockpitSender(box, { "ENG COMBUSTION:1": 1 });
    await poll(s);
    values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
    await poll(s);
    s.sendNewest();
    await settle();
    assert.ok(s.setup.waiting && s.setup.waiting.renew, "taps " + taps);
    // Parked: what it holds is noted, then the pilot's own fuel.
    values["ENG COMBUSTION:1"] = 0;
    await poll(s);
    assert.notEqual(s.setup.loads, null, "taps " + taps);
    values["FUEL TANK LEFT MAIN QUANTITY"] = 15;
    values["FUEL TOTAL QUANTITY"] = 25;
    await poll(s);
    if (taps === 2) {
      s.sendNewest();
      await settle();
    }
    values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
    await poll(s);
    stable(box);
    await poll(s);
    await settle();
    assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 15, "taps " + taps);
    assert.ok(
      s.setupLines
        .get()
        .some((l) =>
          l.startsWith("Fuel and payload not loaded: you changed them since"),
        ),
      "taps " + taps + "\n" + s.setupLines.get().join("\n"),
    );
  }
});

test("Sender: a tap while the engines run, which stop as its set-up looks for its departure, keeps the fuel the pilot added, with or without a poll meanwhile", async () => {
  for (const pollDuring of [false, true]) {
    const box = { route: NAV_ROUTE };
    const { s, values } = cockpitSender(box, { "ENG COMBUSTION:1": 1 });
    await poll(s);
    const setup = s.setup;
    const release = holdDeparture(setup);
    s.sendNewest();
    await settle();
    assert.ok(setup.lookingAnew, "poll " + pollDuring);
    values["ENG COMBUSTION:1"] = 0;
    if (pollDuring) {
      await poll(s);
    }
    values["FUEL TANK LEFT MAIN QUANTITY"] = 15;
    values["FUEL TOTAL QUANTITY"] = 25;
    if (pollDuring) {
      await poll(s);
    }
    release();
    await settle();
    const lines = s.setupLines.get().join("\n");
    // The record the set-up took, with the engines running, tells fuel
    // added as the pilot's, burnt or not: it stays, also as a route
    // saved again with other fuel comes.
    assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 15, lines);
    const fuel = fuelLines(s);
    assert.equal(fuel.length, 1, lines);
    assert.match(
      fuel[0],
      /^Fuel and payload not loaded: you changed them since \(/,
    );
    box.route = navSavedAgain(2, 30);
    await poll(s);
    await poll(s);
    assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 15);
    assert.match(
      s.loadReport,
      /^SkyDemon's fuel and payload changed: not loaded again, you changed them since \(/,
    );
  }
});

test("CockpitSetup: a flight's reset forgets a set-up's fuel and payload still being sent, and its end takes no record in the next flight", async () => {
  const { s } = cockpitSender({ route: NAV_ROUTE });
  const landed = s.setup.putLoadsIn();
  const done = s.setup.putting.done;
  s.setup.reset();
  assert.equal(s.setup.putting, null);
  await done;
  landed();
  assert.equal(s.setup.loads, null);
});

test("Sender: a tap while a set again of the app's set-up looks for its departure, the engines stopped and the parking brake set since that set-up, loads the fuel and payload by what the tap noted", async () => {
  const box = { route: NAV_ROUTE };
  const { s, values } = cockpitSender(box, {
    "ENG COMBUSTION:1": 1,
    "BRAKE PARKING POSITION": 0,
  });
  await poll(s);
  const release = holdDeparture(s.setup);
  box.route = navSavedAgain(1, 20);
  box.route.points = box.route.points.map((p, i) =>
    i === 1 ? Object.assign({}, p, { levelFt: 5500 }) : p,
  );
  await poll(s);
  assert.equal(s.setupsRunning, 1);
  values["ENG COMBUSTION:1"] = 0;
  values["BRAKE PARKING POSITION"] = 1;
  s.sendNewest();
  await settle();
  // A set again loads none: what the aircraft holds is noted at the
  // tap, as it would be with no set-up running.
  assert.notEqual(s.setup.loads, null);
  release();
  await settle();
  await poll(s);
  await poll(s);
  assert.deepEqual(plain(s.setupLines.get().filter((l) => /^Fuel/.test(l))), [
    "Fuel and payload, SkyDemon's: fuel 75.7 L (20.0 gal); payload on 2 stations",
  ]);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
});

test("Sender: a tap during a tap's set-up that loaded none, as the engines ran, keeps the fuel the pilot set once they stopped, as noted during its read back", async () => {
  const box = { route: NAV_ROUTE };
  const { s, values } = cockpitSender(box, { "ENG COMBUSTION:1": 1 });
  await poll(s);
  // The first tap's set-up waits out its read back.
  box.timers = box.timers.filter((t) => t !== 2000);
  box.caught = {};
  s.sendNewest();
  await settle();
  await poll(s);
  assert.equal(s.setup.applied, null);
  assert.equal(typeof box.caught[2000], "function");
  values["ENG COMBUSTION:1"] = 0;
  await poll(s);
  assert.notEqual(s.setup.loads, null);
  values["FUEL TANK LEFT MAIN QUANTITY"] = 15;
  values["FUEL TOTAL QUANTITY"] = 25;
  s.sendNewest();
  await settle();
  box.timers.push(2000);
  box.caught[2000]();
  await settle();
  await poll(s);
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 15);
  const fuel = fuelLines(s);
  assert.equal(fuel.length, 1);
  assert.match(
    fuel[0],
    /^Fuel and payload not loaded: you changed them since \(/,
  );
});

test("Sender: a change during the flight's first set-up's read back counts as its load's: a tap meanwhile waits for it, then loads", async () => {
  const box = { route: NAV_ROUTE, caught: {} };
  const { s, values } = cockpitSender(box);
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
  assert.equal(typeof box.caught[2000], "function");
  // In flight: not followed.
  assert.notEqual(s.setup.putting, null);
  values["FUEL TANK LEFT MAIN QUANTITY"] = 15;
  values["FUEL TOTAL QUANTITY"] = 25;
  await poll(s);
  assert.equal(s.setup.loads, null);
  s.sendNewest();
  await settle();
  // The tap's set-up waits for the read back.
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 15);
  box.timers.push(2000);
  box.caught[2000]();
  await settle();
  await poll(s);
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
  const fuel = s.setupLines.get().filter((l) => /^Fuel/.test(l));
  assert.equal(fuel.length, 1);
  assert.match(fuel[0], /^Fuel and payload, SkyDemon's: /);
});

test("Sender: a tap during a set-up's read back after it loaded, nothing changed, loads again, as does a tap and a route saved again after it", async () => {
  for (const start of [true, false]) {
    const box = { route: NAV_ROUTE };
    // The set-ups' read backs, held until released, all of them.
    const readBacks = [];
    const holdReadBacks = () => {
      box.timers = box.timers.filter((t) => t !== 2000);
      box.caught = {};
      Object.defineProperty(box.caught, 2000, {
        set: (fn) => {
          readBacks.push(fn);
        },
        get: () => readBacks[0],
      });
    };
    const releaseReadBacks = async () => {
      box.timers.push(2000);
      for (const fn of readBacks.splice(0)) {
        fn();
      }
      await settle();
    };
    const { s, values } = cockpitSender(
      box,
      start ? {} : { "ENG COMBUSTION:1": 1 },
    );
    if (start) {
      holdReadBacks();
    }
    await poll(s);
    if (!start) {
      // The set-up as the engines ran loaded none; noted once they are
      // off, tap 1 loads, its read back held.
      values["ENG COMBUSTION:1"] = 0;
      await poll(s);
      assert.notEqual(s.setup.loads, null);
      holdReadBacks();
      s.sendNewest();
      await settle();
      await poll(s);
    }
    assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10, "start " + start);
    assert.equal(readBacks.length, 1, "start " + start);
    // Tapped again during the read back, nothing changed.
    s.sendNewest();
    await settle();
    await poll(s);
    await releaseReadBacks();
    await poll(s);
    await poll(s);
    const fuel = () => s.setupLines.get().filter((l) => /^Fuel/.test(l));
    assert.deepEqual(plain(fuel()), [
      "Fuel and payload, SkyDemon's: fuel 75.7 L (20.0 gal); payload on 2 stations",
    ]);
    assert.equal(s.setupsRunning, 0, "start " + start);
    // A route saved again with other fuel, and a tap after it, load.
    box.route = navSavedAgain(2, 30);
    await poll(s);
    await poll(s);
    assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 15, "start " + start);
    s.sendNewest();
    await settle();
    await poll(s);
    await poll(s);
    assert.deepEqual(plain(fuel()), [
      "Fuel and payload, SkyDemon's: fuel 113.6 L (30.0 gal); payload on 2 stations",
    ]);
  }
});

test("Sender: a tap's set-up while Load still reads back what it put in waits for it, then loads; where it still runs after the wait, it loads none, and says so", async () => {
  for (const ends of [true, false]) {
    const box = { route: NAV_ROUTE, caught: {}, timers: [15000, 1000, 2000] };
    const { s, values } = cockpitSender(box);
    await poll(s);
    assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
    // Load put in other fuel, and reads it back still: once it ended,
    // what the aircraft holds is the record, as Loader tells it.
    let loaded = () => {};
    s.loader.loading = new Promise((r) => {
      loaded = r;
    });
    values["FUEL TANK LEFT MAIN QUANTITY"] = 12;
    values["FUEL TOTAL QUANTITY"] = 24;
    s.sendNewest();
    await settle();
    await poll(s);
    assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 12, "ends " + ends);
    assert.equal(typeof box.caught[12000], "function", "ends " + ends);
    if (ends) {
      s.setup.takeLoads();
      s.loader.loading = null;
      loaded();
    } else {
      box.caught[12000]();
    }
    await settle();
    await poll(s);
    const fuel = plain(s.setupLines.get().filter((l) => /^Fuel/.test(l)));
    if (ends) {
      assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
      assert.match(fuel[0], /^Fuel and payload, SkyDemon's: /);
    } else {
      assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 12);
      assert.deepEqual(fuel, [
        "Fuel and payload not loaded: the app was loading them just then, so what it put in stays",
      ]);
      loaded();
    }
  }
});

test("Sender: what the aircraft holds is noted as a set again looks for its departure, so that a fuel change of the pilot's meanwhile stays at a tap after it", async () => {
  const box = { route: NAV_ROUTE };
  const { s, values } = cockpitSender(box, { "ENG COMBUSTION:1": 1 });
  await poll(s);
  const release = holdDeparture(s.setup);
  box.route = navSavedAgain(1, 20);
  box.route.points = box.route.points.map((p, i) =>
    i === 1 ? Object.assign({}, p, { levelFt: 5500 }) : p,
  );
  await poll(s);
  assert.equal(s.setupsRunning, 1);
  values["ENG COMBUSTION:1"] = 0;
  await poll(s);
  assert.notEqual(s.setup.loads, null);
  values["FUEL TANK LEFT MAIN QUANTITY"] = 15;
  values["FUEL TOTAL QUANTITY"] = 25;
  release();
  await settle();
  await poll(s);
  s.sendNewest();
  await settle();
  await poll(s);
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 15);
  const fuel = s.setupLines.get().filter((l) => /^Fuel/.test(l));
  assert.equal(fuel.length, 1);
  assert.match(
    fuel[0],
    /^Fuel and payload not loaded: you changed them since \(/,
  );
});

test("Sender: fuel the pilot changed with the engines off but the parking brake off is theirs, at a tap after it, also right as the brake is set", async () => {
  for (const pollAfterBrake of [true, false]) {
    const box = { route: NAV_ROUTE };
    const { s, values } = cockpitSender(box, { "ENG COMBUSTION:1": 1 });
    summedTanks(values, 19.85);
    await poll(s);
    assert.deepEqual(fuelLines(s), [
      "Fuel and payload not loaded: the engines run",
    ]);
    values["ENG COMBUSTION:1"] = 0;
    values["BRAKE PARKING POSITION"] = 0;
    await poll(s);
    // Noted with the engines off: fuel burns no more.
    assert.deepEqual(recorded(s.setup), { gallons: 39.7, lbs: 0 });
    values["FUEL TANK LEFT MAIN QUANTITY"] = 7.5;
    values["FUEL TANK RIGHT MAIN QUANTITY"] = 7.5;
    await poll(s);
    values["BRAKE PARKING POSITION"] = 1;
    if (pollAfterBrake) {
      await poll(s);
    }
    s.sendNewest();
    await settle();
    await poll(s);
    await poll(s);
    const why = "poll " + pollAfterBrake;
    assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 7.5, why);
    assert.deepEqual(
      fuelLines(s),
      [
        "Fuel and payload not loaded: you changed them since (fuel 56.8 L, was 150.3 L)",
      ],
      why,
    );
  }
});

test("Sender: a double tap, the second before the first's fuel was answered, waits for it, then loads, as do a route saved again and a tap after it", async () => {
  const box = { route: NAV_ROUTE, caught: {}, timers: [15000, 1000, 2000] };
  // The waits of 10 s, e.g. of each set for its answer, all of them.
  const answers = [];
  Object.defineProperty(box.caught, 10000, {
    set: (fn) => {
      answers.push(fn);
    },
    get: () => answers[0],
  });
  const { s, values } = cockpitSender(box, { "ENG COMBUSTION:1": 1 });
  summedTanks(values, 19.85);
  await poll(s);
  values["ENG COMBUSTION:1"] = 0;
  await poll(s);
  assert.deepEqual(recorded(s.setup), { gallons: 39.7, lbs: 0 });
  // The first tap's fuel is taken but not answered.
  box.late = ["FUEL TANK LEFT MAIN QUANTITY"];
  s.sendNewest();
  await settle();
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
  assert.notEqual(s.setup.putting, null);
  // Not followed meanwhile: the app's own load.
  await poll(s);
  assert.deepEqual(recorded(s.setup), { gallons: 39.7, lbs: 0 });
  box.late = [];
  s.sendNewest();
  await settle();
  for (const fn of answers.splice(0)) {
    fn();
  }
  await settle();
  await poll(s);
  await poll(s);
  assert.deepEqual(fuelLines(s), [
    "Fuel and payload, SkyDemon's: fuel 75.7 L (20.0 gal); payload on 2 stations",
  ]);
  assert.equal(s.setup.putting, null);
  box.route = navSavedAgain(3, 30);
  await poll(s);
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 15, s.loadReport);
  s.sendNewest();
  await settle();
  await poll(s);
  await poll(s);
  assert.deepEqual(fuelLines(s), [
    "Fuel and payload, SkyDemon's: fuel 113.6 L (30.0 gal); payload on 2 stations",
  ]);
});

test("Sender: fuel a set-up put in that the aircraft didn't take, putting its own back, isn't the pilot's: a route saved again and a tap after it load", async () => {
  const box = { route: NAV_ROUTE, caught: {}, timers: [15000, 1000] };
  const { s, values } = cockpitSender(box);
  summedTanks(values, 19.85);
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
  // In flight until the read back: no record yet.
  assert.equal(s.setup.loads, null);
  assert.notEqual(s.setup.putting, null);
  values["FUEL TANK LEFT MAIN QUANTITY"] = 19.85;
  values["FUEL TANK RIGHT MAIN QUANTITY"] = 19.85;
  box.timers.push(2000);
  const fire = box.caught[2000];
  delete box.caught[2000];
  fire();
  await settle();
  await poll(s);
  await poll(s);
  assert.match(s.setupStatus.get(), /not taken: fuel and payload$/);
  assert.equal(s.loader.putIn, null);
  // Taken at its end, the aircraft's own.
  assert.deepEqual(recorded(s.setup), { gallons: 39.7, lbs: 352.7396192 });
  box.route = navSavedAgain(4, 30);
  await poll(s);
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 15);
  assert.equal(
    s.loadReport,
    "Fuel and payload loaded again at 01:00Z, changed in SkyDemon: fuel 113.6 L (30.0 gal); payload on 2 stations",
  );
  s.sendNewest();
  await settle();
  await poll(s);
  await poll(s);
  assert.deepEqual(fuelLines(s), [
    "Fuel and payload, SkyDemon's: fuel 113.6 L (30.0 gal); payload on 2 stations",
  ]);
});

test("Sender: what the aircraft holds as a set-up's read back ends is its load's, the aircraft's own fuel or payload put back, or a change of the pilot's then: a tap during it waits, then loads", async () => {
  for (const by of ["aircraft", "pilot", "payload"]) {
    const box = { route: NAV_ROUTE, caught: {}, timers: [15000, 1000] };
    const { s, values } = cockpitSender(box);
    summedTanks(values, 19.85);
    await poll(s);
    assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
    assert.equal(typeof box.caught[2000], "function");
    // During the read back: the aircraft's own fuel back, the pilot's,
    // or the aircraft's own payload back, its fuel taken.
    if (by === "payload") {
      for (const key of Object.keys(values)) {
        if (key.startsWith("PAYLOAD STATION WEIGHT:")) {
          values[key] = 0;
        }
      }
    } else {
      const left = by === "pilot" ? 7.5 : 19.85;
      values["FUEL TANK LEFT MAIN QUANTITY"] = left;
      values["FUEL TANK RIGHT MAIN QUANTITY"] = left;
    }
    s.sendNewest();
    await settle();
    box.timers.push(2000);
    const fire = box.caught[2000];
    delete box.caught[2000];
    fire();
    await settle();
    await poll(s);
    await poll(s);
    const why = "by " + by;
    assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10, why);
    assert.deepEqual(
      fuelLines(s),
      [
        "Fuel and payload, SkyDemon's: fuel 75.7 L (20.0 gal); payload on 2 stations",
      ],
      why,
    );
  }
});

test("Sender: a pilot's change after a set-up's read back, kept by a tap, stays the pilot's, also once set back to what the aircraft held before the set-up", async () => {
  const box = { route: NAV_ROUTE };
  const { s, values } = cockpitSender(box);
  summedTanks(values, 19.85);
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
  // After the read back: the pilot's 30 gal, then a tap.
  values["FUEL TANK LEFT MAIN QUANTITY"] = 15;
  values["FUEL TANK RIGHT MAIN QUANTITY"] = 15;
  s.sendNewest();
  await settle();
  await poll(s);
  await poll(s);
  assert.deepEqual(fuelLines(s), [
    "Fuel and payload not loaded: you changed them since (fuel 113.6 L, was 75.7 L)",
  ]);
  // The pilot's back to what the aircraft held before the set-up: still
  // the pilot's.
  values["FUEL TANK LEFT MAIN QUANTITY"] = 19.85;
  values["FUEL TANK RIGHT MAIN QUANTITY"] = 19.85;
  s.sendNewest();
  await settle();
  await poll(s);
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 19.85);
  assert.deepEqual(fuelLines(s), [
    "Fuel and payload not loaded: you changed them since (fuel 150.3 L, was 75.7 L)",
  ]);
});

test("Sender: a tap's set-up while a load again of a route saved again reads back waits for it, then loads; where it still runs after the wait, it loads none, and says the app was loading them", async () => {
  for (const ends of [true, false]) {
    const box = { route: NAV_ROUTE, caught: {}, timers: [15000, 2000] };
    const { s, values } = cockpitSender(box);
    summedTanks(values, 19.85);
    await poll(s);
    await poll(s);
    assert.notEqual(s.loader.putIn, null);
    box.route = navSavedAgain(5, 30);
    await poll(s);
    assert.ok(s.loader.loading && s.loader.again);
    assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 15);
    // The pilot's after the load again, which reads back still.
    values["FUEL TANK LEFT MAIN QUANTITY"] = 12;
    s.sendNewest();
    await settle();
    await poll(s);
    assert.equal(typeof box.caught[12000], "function");
    box.caught[ends ? 1000 : 12000]();
    await settle();
    await poll(s);
    await poll(s);
    if (ends) {
      // Its end took the record: what the aircraft held then.
      assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 15);
      assert.deepEqual(fuelLines(s), [
        "Fuel and payload, SkyDemon's: fuel 113.6 L (30.0 gal); payload on 2 stations",
      ]);
    } else {
      assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 12);
      assert.deepEqual(fuelLines(s), [
        "Fuel and payload not loaded: the app was loading them just then, so what it put in stays",
      ]);
    }
  }
});

test("Sender: a tap's set-up that would load none, as the route has no fuel or payload, says so, also where what the aircraft held wasn't noted", async () => {
  const route = Object.assign({}, NAV_ROUTE, { loads: [] });
  const box = { route };
  const { s, values } = cockpitSender(box, { "ENG COMBUSTION:1": 1 });
  await poll(s);
  const release = holdDeparture(s.setup);
  s.sendNewest();
  await settle();
  values["ENG COMBUSTION:1"] = 0;
  release();
  await settle();
  await poll(s);
  assert.deepEqual(plain(s.setupLines.get().filter((l) => /^Fuel/.test(l))), [
    "Fuel and payload not loaded: none in the route",
  ]);
});

test("Sender: a tap right as the engines stop, before a poll noted them off, loads the fuel and payload", async () => {
  const box = { route: NAV_ROUTE };
  const { s, values } = cockpitSender(box, { "ENG COMBUSTION:1": 1 });
  await poll(s);
  const before = values["FUEL TANK LEFT MAIN QUANTITY"];
  values["ENG COMBUSTION:1"] = 0;
  s.sendNewest();
  await settle();
  assert.notEqual(values["FUEL TANK LEFT MAIN QUANTITY"], before);
  assert.ok(
    !s.setupLines.get().some((l) => l.startsWith("Fuel and payload not")),
    s.setupLines.get().join("\n"),
  );
});

test("Sender: tapped twice while the set-up waits for the avionics' power, the fuel and payload the pilot changed stay", async () => {
  const box = { route: NAV_ROUTE, caught: {}, timers: [15000, 1000, 2000] };
  const { s, all, values } = cockpitSender(box, { "ENG COMBUSTION:1": 1 });
  await poll(s);
  const first = all.length;
  assert.ok(
    s.setupLines.get().includes("Fuel and payload not loaded: the engines run"),
  );
  // The engine off with the parking brake set: what it holds is noted.
  values["ENG COMBUSTION:1"] = 0;
  await poll(s);
  assert.notEqual(s.setup.loads, null);
  // The pilot's own fuel, then the avionics off.
  values["FUEL TANK LEFT MAIN QUANTITY"] = 15;
  values["FUEL TOTAL QUANTITY"] = 25;
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
  await poll(s);
  s.sendNewest();
  await settle();
  s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 3);
  assert.equal(all.length, first);
  // What was set up stays on the page while it waits.
  assert.ok(
    s.setupLines.get().includes("Fuel and payload not loaded: the engines run"),
  );
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await poll(s);
  stable(box);
  await poll(s);
  assert.ok(all.length > first);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 15);
  assert.ok(
    s.setupLines
      .get()
      .some((l) =>
        l.startsWith("Fuel and payload not loaded: you changed them since"),
      ),
    s.setupLines.get().join("\n"),
  );
});

test("Sender: a tap on Send whose set-up waits for the avionics' power gives up once the aircraft taxies or has flown: what was set up stays, a notification says why", async () => {
  // Waiting for the power, once the set-up ran: { box, t, state }.
  const waiting = async () => {
    const box = { route: LEVEL_ROUTE, caught: {}, timers: [15000, 1000, 2000] };
    const t = autopilotSender(box);
    await poll(t.s);
    assert.deepEqual(t.keys, [3500]);
    t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
    await poll(t.s);
    const state = t.s.setup.state;
    t.s.sendNewest();
    await settle();
    assert.equal(box.sent.length, 2);
    // What was set up stays meanwhile, on the page and in the log.
    assert.equal(t.s.setupStatus.get(), AP_SET);
    assert.equal(t.s.setup.state, state);
    assert.ok(
      t.logged.log.includes(
        "[SkyDemonConnect] cockpit set-up for Aa - Bb waits for the avionics' power to start over; what was set up stays until then",
      ),
    );
    return { box, t, state };
  };
  const anew = (t) =>
    t.notes.filter((n) => n.startsWith("Cockpit not set up anew"));

  // The pilot sets ALT 6000, the power comes back, the aircraft taxies,
  // and stops at the holding point, still at the route's start.
  {
    const { box, t, state } = await waiting();
    t.values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 6000;
    t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
    t.values["GROUND VELOCITY"] = 10;
    await poll(t.s);
    stable(box);
    await poll(t.s);
    assert.deepEqual(anew(t), ["Cockpit not set up anew: taxiing"]);
    t.values["GROUND VELOCITY"] = 0;
    await poll(t.s);
    await poll(t.s);
    assert.deepEqual(t.keys, [3500]);
    assert.equal(t.values["AUTOPILOT ALTITUDE LOCK VAR:1"], 6000);
    assert.equal(t.s.setupStatus.get(), AP_SET);
    assert.equal(t.s.setup.state, state);
    assert.deepEqual(anew(t), ["Cockpit not set up anew: taxiing"]);
  }

  // Flown before the power came: what was set up is still known.
  {
    const { box, t, state } = await waiting();
    t.s.seen = { flew: true, at: null };
    t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
    await poll(t.s);
    stable(box);
    await poll(t.s);
    assert.deepEqual(t.keys, [3500]);
    assert.deepEqual(anew(t), [
      "Cockpit not set up anew: the aircraft has flown",
    ]);
    assert.equal(t.s.setupStatus.get(), AP_SET);
    assert.equal(t.s.setup.state, state);
    assert.notEqual(t.s.setup.applied, null);
  }
});

test("Sender: a tap on Send whose set-up waits for the avionics' power gives up as no route is saved any more: not set up anew once it comes back", async () => {
  const box = { route: LEVEL_ROUTE, caught: {}, timers: [15000, 1000, 2000] };
  const t = autopilotSender(box);
  await poll(t.s);
  assert.deepEqual(t.keys, [3500]);
  t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
  await poll(t.s);
  t.s.sendNewest();
  await settle();
  assert.ok(t.s.setup.waiting && t.s.setup.waiting.renew);
  box.route = null;
  await poll(t.s);
  await poll(t.s);
  assert.equal(t.s.setup.waiting, null);
  assert.equal(t.s.setup.parked, null);
  // The pilot sets ALT 6000 and taxies meanwhile, and stops at the
  // start; then SkyDemonConnect has the route again.
  t.values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 6000;
  t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await poll(t.s);
  stable(box);
  t.values["GROUND VELOCITY"] = 10;
  await poll(t.s);
  t.values["GROUND VELOCITY"] = 0;
  await poll(t.s);
  box.route = LEVEL_ROUTE;
  await poll(t.s);
  await poll(t.s);
  assert.deepEqual(t.keys, [3500]);
  assert.equal(t.values["AUTOPILOT ALTITUDE LOCK VAR:1"], 6000);
  assert.deepEqual(
    t.notes.filter((n) => n.startsWith("Cockpit not set up anew")),
    ["Cockpit not set up anew: no route was saved any more"],
  );
});

test("Sender: a tap on Send whose set-up waits for the avionics' power sets up anew all the same while SkyDemonConnect doesn't answer", async () => {
  const box = { route: LEVEL_ROUTE, caught: {}, timers: [15000, 1000, 2000] };
  const t = autopilotSender(box);
  await poll(t.s);
  t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
  await poll(t.s);
  t.s.sendNewest();
  await settle();
  box.offline = true;
  for (let i = 0; i < 4; i++) {
    await poll(t.s);
  }
  assert.ok(t.s.setup.waiting && t.s.setup.waiting.renew);
  t.values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 6000;
  t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await poll(t.s);
  stable(box);
  await poll(t.s);
  assert.deepEqual(t.keys, [3500, 3500]);
  assert.ok(!t.notes.some((n) => n.startsWith("Cockpit not set up anew")));
});

test("Sender: tapped twice with the power on, after a set-up that loaded nothing, the fuel the pilot changed stays", async () => {
  // The second tap while the first's set-up reads back, or after.
  for (const during of [true, false]) {
    const box = {
      route: NAV_ROUTE,
      caught: {},
      timers: during ? [15000, 1000] : [15000, 1000, 2000],
    };
    const readBack = async () => {
      const f = box.caught[2000];
      delete box.caught[2000];
      if (f) {
        f();
        await settle();
      }
    };
    const { s, values } = cockpitSender(box, { "ENG COMBUSTION:1": 1 });
    await poll(s);
    await readBack();
    values["ENG COMBUSTION:1"] = 0;
    await poll(s);
    assert.notEqual(s.setup.loads, null);
    values["FUEL TANK LEFT MAIN QUANTITY"] = 15;
    values["FUEL TOTAL QUANTITY"] = 25;
    await poll(s);
    s.sendNewest();
    await settle();
    s.sendNewest();
    await settle();
    await readBack();
    await poll(s);
    await readBack();
    await poll(s);
    assert.equal(
      values["FUEL TANK LEFT MAIN QUANTITY"],
      15,
      "during " + during,
    );
    assert.ok(
      s.setupLines
        .get()
        .some((l) =>
          l.startsWith("Fuel and payload not loaded: you changed them since"),
        ),
      s.setupLines.get().join("\n"),
    );
  }

  // After a set-up that loaded them: the same, by what it put in.
  const box = { route: NAV_ROUTE, caught: {}, timers: [15000, 1000, 2000] };
  const { s, values } = cockpitSender(box);
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
  assert.notEqual(s.loader.putIn, null);
  values["FUEL TANK LEFT MAIN QUANTITY"] = 15;
  values["FUEL TOTAL QUANTITY"] = 25;
  await poll(s);
  s.sendNewest();
  await settle();
  s.sendNewest();
  await settle();
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 15);
});

test("Sender: a tap on Send with the set-up turned off doesn't set up anew, and says why only in the log", async () => {
  const box = { route: LEVEL_ROUTE, caught: {}, timers: [15000, 1000, 2000] };
  const { s, keys, values, notes, logged } = autopilotSender(box);
  await poll(s);
  assert.deepEqual(keys, [3500]);
  const said = "[SkyDemonConnect] Cockpit not set up anew: the set-up is off";
  // Off as tapped.
  s.setup.on = false;
  s.sendNewest();
  await settle();
  s.setup.on = true;
  assert.equal(box.sent.length, 2);
  assert.ok(logged.log.includes(said));
  // Turned off while it waits for the power.
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
  await poll(s);
  s.sendNewest();
  await settle();
  box.route = Object.assign({}, LEVEL_ROUTE, { cockpitSetup: false });
  await poll(s);
  await poll(s);
  assert.equal(s.setup.on, false);
  assert.equal(saying(logged.log, said).length, 2);
  box.route = LEVEL_ROUTE;
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await poll(s);
  stable(box);
  await poll(s);
  assert.deepEqual(keys, [3500]);
  assert.ok(!notes.some((n) => n.startsWith("Cockpit not set up anew")));
  assert.equal(s.setupStatus.get(), AP_SET);
});

test("Sender: a tap on Send while a set again of the route saved again reads back starts over: the set again says nothing", async () => {
  const box = { route: LEVEL_ROUTE, caught: {}, timers: [15000, 1000] };
  const { s, keys } = autopilotSender(box);
  await poll(s);
  box.caught[2000]();
  await settle();
  box.route = savedAgainRoute(1, 5500, 50);
  await poll(s);
  assert.deepEqual(keys, [3500, 5500]);
  const readBack = box.caught[2000];
  delete box.caught[2000];
  s.sendNewest();
  await settle();
  assert.deepEqual(keys, [3500, 5500, 5500]);
  readBack();
  await settle();
  assert.equal(s.setup.latest, null);
  assert.doesNotMatch(s.setup.state, /^Cockpit set again/);
  box.caught[2000]();
  await settle();
  assert.equal(s.setupStatus.get(), "Cockpit set 01:00Z: ALT 5500, HDG 090");
});

test("Sender: a tap on Send while the send by itself is queued sets up for the tap", async () => {
  let release;
  const box = {
    route: LEVEL_ROUTE,
    sendHeld: new Promise((resolve) => {
      release = resolve;
    }),
  };
  const { s, keys, logged } = autopilotSender(box);
  await poll(s);
  s.sendNewest();
  release();
  await settle();
  assert.equal(box.sent.length, 1);
  assert.deepEqual(keys, [3500]);
  assert.equal(
    saying(logged.log, "cockpit set-up for Aa - Bb: sent with a tap").length,
    1,
  );
});

test("Sender: a set-up without a record of the fuel and payload is of its flight: in the next one, a tap loads them", async () => {
  const box = {
    route: Object.assign({}, NAV_ROUTE, {
      cockpitSetupDone: "Cockpit set: ALT 4500, HDG 093",
      simFlight: 1,
    }),
    g1000: true,
    avionics: "G3000",
  };
  const { s, values, clock } = cockpitSender(box);
  await poll(s);
  box.g1000 = false;
  box.route = Object.assign({}, NAV_ROUTE, { simFlight: 1 });
  await pollGone(s, clock);
  s.sendNewest();
  await settle();
  // The aircraft's are the pilot's: no record of them.
  assert.equal(s.setup.loads.own.now, null);
  // What a tap of this flight left, none of the next's.
  s.setup.tap = { id: NAV_ROUTE.id, renew: {}, anew: true, plugin: true };
  s.setup.ownBack.set("COM ACTIVE FREQUENCY:2", [124.85]);
  // Restarted by the sim, the engine running: the set-up loads none.
  values["ENG COMBUSTION:1"] = 1;
  box.route = Object.assign({}, NAV_ROUTE, { simFlight: 2 });
  assert.equal(await poll(s), 0);
  await poll(s);
  await poll(s);
  // The new flight's set-up took its own record, nothing the pilot's.
  assert.equal(s.setup.loads.own, null);
  assert.equal(s.setup.tap, null);
  assert.equal(s.setup.ownBack.size, 0);
  values["ENG COMBUSTION:1"] = 0;
  await poll(s);
  const before = values["FUEL TANK LEFT MAIN QUANTITY"];
  s.sendNewest();
  await settle();
  assert.notEqual(values["FUEL TANK LEFT MAIN QUANTITY"], before);
  assert.ok(
    !s.setupLines.get().some((l) => l.startsWith("Fuel and payload not")),
    s.setupLines.get().join("\n"),
  );
});

test("Sender: a tap on Send while taxiing, after a route plugin set up and then failed to load the route, doesn't set up anew", async () => {
  const box = {
    route: Object.assign({}, NAV_ROUTE, {
      cockpitSetupDone: "Cockpit set: ALT 4500, HDG 093",
    }),
    g1000: true,
    avionics: "G3000",
  };
  const { s, all, values, notes, clock } = cockpitSender(box);
  await poll(s);
  box.g1000 = false;
  box.route = NAV_ROUTE;
  await pollGone(s, clock);
  values["GROUND VELOCITY"] = 10;
  s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 1);
  assert.deepEqual(plain(all), []);
  assert.equal(notes[notes.length - 1], "Cockpit not set up anew: taxiing");
  values["GROUND VELOCITY"] = 0;
  await poll(s);
  assert.deepEqual(plain(all), []);
});

test("Sender: a tap on Send after a route plugin's set-up, waiting for the avionics' power, gives up once the aircraft taxies: the plugin's set-up stays", async () => {
  const box = {
    route: Object.assign({}, NAV_ROUTE, {
      cockpitSetupDone: "Cockpit set: ALT 4500, HDG 093",
    }),
    g1000: true,
    avionics: "G3000",
    caught: {},
    timers: [15000, 1000, 2000],
  };
  const { s, all, values, notes, clock } = cockpitSender(box);
  await poll(s);
  box.g1000 = false;
  box.route = NAV_ROUTE;
  await pollGone(s, clock);
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
  await poll(s);
  s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 1);
  assert.ok(s.setup.waiting && s.setup.waiting.renew);
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  values["GROUND VELOCITY"] = 10;
  await poll(s);
  stable(box);
  await poll(s);
  assert.equal(notes[notes.length - 1], "Cockpit not set up anew: taxiing");
  values["GROUND VELOCITY"] = 0;
  await poll(s);
  await poll(s);
  assert.deepEqual(plain(all), []);
});

test("Sender: a tap on Send after a set-up gives up as the aircraft taxies, or the set-up is turned off, while it looks for its departure: what was set up stays", async () => {
  for (const late of ["taxiing", "off"]) {
    const box = { route: NAV_ROUTE };
    const t = cockpitSender(box);
    await poll(t.s);
    const first = plain(t.all);
    assert.deepEqual(comEvents(t.all), COM_EVENTS);
    const state = t.s.setup.state;
    // The tap's look for its departure holds until released.
    let release = () => {};
    const held = new Promise((r) => {
      release = r;
    });
    const setup = t.s.setup;
    const withDeparture = setup.withDeparture.bind(setup);
    setup.withDeparture = (w) => held.then(() => withDeparture(w));
    t.s.sendNewest();
    await settle();
    assert.ok(setup.lookingAnew, late);
    if (late === "taxiing") {
      t.values["GROUND VELOCITY"] = 10;
    } else {
      t.s.setup.on = false;
    }
    release();
    await settle();
    const why = late === "taxiing" ? "taxiing" : "the set-up is off";
    assert.ok(
      t.logged.log.includes(
        "[SkyDemonConnect] cockpit set-up for Aa - Bb not started over: " +
          why +
          "; what was set up stays",
      ),
      late + "\n" + t.logged.log.join("\n"),
    );
    assert.equal(t.s.setup.waiting, null, late);
    assert.equal(t.s.setup.state, state, late);
    assert.notEqual(t.s.setup.applied, null, late);
    t.values["GROUND VELOCITY"] = 0;
    t.s.setup.on = true;
    await poll(t.s);
    await poll(t.s);
    assert.deepEqual(plain(t.all), first, late);
  }
});

test("cockpit set-up: starting over forgets what was set up and the set again waiting, but keeps the record of the fuel and payload", async () => {
  const { s } = cockpitSender({ route: NAV_ROUTE });
  await poll(s);
  const setup = s.setup;
  assert.notEqual(setup.applied, null);
  setup.againFor = { w: { route: NAV_ROUTE }, current: () => true };
  setup.againWhy = "taxiing";
  const generation = setup.generation;
  const record = setup.loads;
  assert.notEqual(record, null);
  setup.startOver();
  assert.equal(setup.applied, null);
  assert.equal(setup.againFor, null);
  assert.equal(setup.againWhy, "");
  assert.equal(setup.generation, generation + 1);
  assert.equal(setup.loads, record);
});

test("Sender: a tap's set-up waiting for the avionics' power says so in the log once", async () => {
  const box = { route: LEVEL_ROUTE, caught: {}, timers: [15000, 1000, 2000] };
  const t = autopilotSender(box);
  await poll(t.s);
  t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
  await poll(t.s);
  t.s.sendNewest();
  await settle();
  await poll(t.s);
  await poll(t.s);
  await poll(t.s);
  const said =
    "[SkyDemonConnect] cockpit set-up for Aa - Bb waits for the avionics' power to start over; what was set up stays until then";
  assert.equal(t.logged.log.filter((l) => l === said).length, 1);
});

test("Sender: a second tap refused while the first waits for the avionics' power says why once", async () => {
  const box = { route: LEVEL_ROUTE, caught: {}, timers: [15000, 1000, 2000] };
  const { s, keys, values, notes } = autopilotSender(box);
  await poll(s);
  await settle();
  assert.deepEqual(keys, [3500]);
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
  await poll(s);
  s.sendNewest();
  await settle();
  assert.ok(s.setup.waiting && s.setup.waiting.renew);
  values["GROUND VELOCITY"] = 8;
  s.sendNewest();
  await settle();
  await poll(s);
  await poll(s);
  assert.deepEqual(
    notes.filter((n) => /not set up anew/.test(n)),
    ["Cockpit not set up anew: taxiing"],
  );
  // The first tap's is given up: nothing waits to start over.
  assert.equal(s.setup.waiting, null);
  assert.equal(s.setupStatus.get(), AP_SET);
});

for (const nothingBefore of [false, true]) {
  test(
    "Sender: a tap on Send in flight, on a route saved in flight, arms no set-up and notifies nothing" +
      (nothingBefore ? ", nothing set up before" : ""),
    async () => {
      const box = { route: LEVEL_ROUTE };
      const { s, keys, values, notes, logged } = autopilotSender(box);
      if (!nothingBefore) {
        await poll(s);
        await settle();
        assert.deepEqual(keys, [3500]);
      }
      values["SIM ON GROUND"] = 0;
      values["GROUND VELOCITY"] = 100;
      values["PLANE ALT ABOVE GROUND"] = 1000;
      values["PLANE LATITUDE"] = 50.1;
      await poll(s);
      values["PLANE LATITUDE"] = 50.2;
      await poll(s);
      assert.equal(s.seen.flew, true);
      box.route = Object.assign({}, LEVEL_ROUTE, {
        id: "r2",
        savedAt: LEVEL_ROUTE.savedAt + 60000,
      });
      await poll(s);
      const told = notes.length;
      const state = s.setup.state;
      s.sendNewest();
      await settle();
      await poll(s);
      assert.deepEqual(
        notes.slice(told).filter((n) => !/handed to the avionics/.test(n)),
        [],
      );
      assert.equal(s.setup.waiting, null);
      assert.equal(s.setup.tap, null);
      assert.equal(s.setup.state, state);
      assert.doesNotMatch(s.setupStatus.get(), /not set up/);
      assert.ok(
        logged.log.some((l) =>
          (nothingBefore
            ? /cockpit not set up with the tap: the aircraft has flown/
            : /set-up not started over with the tap: the aircraft has flown/
          ).test(l),
        ),
      );
    },
  );
}

test("Sender: a tap on Send away from the route's start arms no set-up, only the log says why", async () => {
  const box = { route: LEVEL_ROUTE };
  const { s, values, notes, logged } = autopilotSender(box);
  await poll(s);
  await settle();
  values["PLANE LATITUDE"] = 51;
  const told = notes.length;
  s.sendNewest();
  await settle();
  assert.deepEqual(notes.slice(told), ["EDAA-EDBB handed to the avionics"]);
  assert.equal(s.setup.waiting, null);
  assert.equal(s.setup.tap, null);
  assert.ok(
    logged.log.some((l) =>
      /not started over with the tap: not at the route's start/.test(l),
    ),
  );
});

test("Sender: a tap on Send on the takeoff run says that the aircraft is rolling, not that it isn't at the route's start", async () => {
  const box = { route: LEVEL_ROUTE };
  const { s, values, notes, logged } = autopilotSender(box);
  await poll(s);
  await settle();
  // A tap's set-up waits for the avionics' power: the next tap, as the
  // aircraft rolls, ends it, which the pilot is told.
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
  s.sendNewest();
  await settle();
  assert.ok(s.setup.waiting && s.setup.waiting.renew);
  values["GROUND VELOCITY"] = 45;
  s.sendNewest();
  await settle();
  assert.equal(
    notes[notes.length - 1],
    "Cockpit not set up anew: the aircraft is rolling",
  );
  assert.ok(
    logged.log.some((l) =>
      /not started over with the tap: the aircraft is rolling/.test(l),
    ),
  );
});

test("Sender: Load while a tap's set-up waits for the avionics' power is no change of the pilot's", async () => {
  const box = { route: LEVEL_ROUTE, caught: {}, timers: [15000, 1000, 2000] };
  const { s, values } = autopilotSender(box);
  values["ENG COMBUSTION:1"] = 0;
  values["BRAKE PARKING POSITION"] = 0;
  values["PAYLOAD STATION WEIGHT:1"] = 0;
  await poll(s);
  await settle();
  values["BRAKE PARKING POSITION"] = 1;
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
  await poll(s);
  s.sendNewest();
  await settle();
  await poll(s);
  assert.ok(s.setup.waiting && s.setup.waiting.renew);
  // Not offered by what the set-up before said: it sets up anew.
  assert.equal(s.loadNeeded(), null);
  await s.loadNewest();
  await settle();
  assert.ok(s.loader.putIn);
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await poll(s);
  const fire = box.caught[5000];
  delete box.caught[5000];
  if (fire) {
    fire();
  }
  await poll(s);
  await settle();
  const lines = s.setupLines.get().join("\n");
  assert.match(lines, /Fuel and payload/);
  assert.doesNotMatch(lines, /you changed them since/);
  assert.equal(s.loadNeeded(), null);
});

test("Sender: a tap on Send before any set-up, after Load, keeps the fuel the pilot changed since", async () => {
  const box = { route: LEVEL_ROUTE, caught: {}, timers: [15000, 1000, 2000] };
  const { s, values } = autopilotSender(box);
  values["ENG COMBUSTION:1"] = 0;
  values["BRAKE PARKING POSITION"] = 1;
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
  await poll(s);
  await settle();
  assert.ok(s.setup.waiting);
  assert.equal(s.setup.over, false);
  await s.loadNewest();
  await settle();
  assert.ok(s.loader.putIn);
  // The pilot's own fuel, then a tap.
  values["FUEL TANK LEFT MAIN QUANTITY"] = 15;
  values["FUEL TOTAL QUANTITY"] = 25;
  s.sendNewest();
  await settle();
  // Seen before the avionics' power comes, see CockpitSetup.booting.
  await poll(s);
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await poll(s);
  const fire = box.caught[5000];
  delete box.caught[5000];
  if (fire) {
    fire();
  }
  await poll(s);
  await settle();
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 15);
  assert.match(
    s.setupLines.get().join("\n"),
    /Fuel and payload not loaded: you changed them since/,
  );
});

test("Sender: a tap away from the route's start with nothing set up before waits as at the start, and sets up there", async () => {
  const box = { route: LEVEL_ROUTE };
  const { s, keys, values, notes } = autopilotSender(box);
  // E.g. as MSFS still places the aircraft as the flight starts.
  values["SIM ON GROUND"] = 0;
  await poll(s);
  await settle();
  assert.deepEqual(keys, []);
  s.sendNewest();
  await settle();
  assert.ok(s.setup.waiting);
  assert.match(s.setupState.get(), /not at the route's start/);
  values["SIM ON GROUND"] = 1;
  await poll(s);
  await settle();
  await poll(s);
  await settle();
  assert.deepEqual(keys, [3500]);
  assert.deepEqual(
    notes.filter((n) => /not set up/.test(n)),
    [],
  );
});

test("Sender: a tap refused keeps a tap's set-up waiting that keeps no earlier one, which sets up once it can", async () => {
  const box = { route: LEVEL_ROUTE, caught: {}, timers: [15000, 1000, 2000] };
  const { s, keys, values } = autopilotSender(box);
  await poll(s);
  await settle();
  assert.deepEqual(keys, [3500]);
  // As after a set-up aborted once it had sent values: over, nothing
  // applied, so that a tap's set-up keeps none.
  s.setup.applied = null;
  s.setup.done = false;
  s.showSetup("", [], null);
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
  await poll(s);
  s.sendNewest();
  await settle();
  await poll(s);
  assert.ok(s.setup.waiting && s.setup.waiting.renew);
  assert.equal(s.setup.keepsEarlier(), false);
  values["GROUND VELOCITY"] = 8;
  s.sendNewest();
  await settle();
  await poll(s);
  assert.ok(s.setup.waiting, "given up");
  values["GROUND VELOCITY"] = 0;
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  for (let i = 0; i < 4; i++) {
    await poll(s);
    const fire = box.caught[5000];
    delete box.caught[5000];
    if (fire) {
      fire();
    }
    await settle();
  }
  assert.equal(s.setup.waiting, null);
  assert.deepEqual(keys, [3500, 3500]);
});

test("Sender: a tap in flight gives up a tap's set-up waiting for the avionics' power, and says so once", async () => {
  const box = { route: LEVEL_ROUTE, caught: {}, timers: [15000, 1000, 2000] };
  const { s, keys, values, notes } = autopilotSender(box);
  await poll(s);
  await settle();
  assert.deepEqual(keys, [3500]);
  values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
  await poll(s);
  s.sendNewest();
  await settle();
  assert.ok(s.setup.waiting && s.setup.waiting.renew);
  s.seen = { flew: true, at: null };
  s.sendNewest();
  await settle();
  await poll(s);
  await poll(s);
  assert.equal(s.setup.waiting, null);
  assert.deepEqual(
    notes.filter((n) => /not set up anew/.test(n)),
    ["Cockpit not set up anew: the aircraft has flown"],
  );
});

test("Sender: a load again that loaded the fuel only in part, as the tanks hold less, leaves the record of what they hold: a tap after it loads", async () => {
  const box = { route: NAV_ROUTE };
  const { s, values } = cockpitSender(box);
  summedTanks(values, 19.85);
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
  // More than the tanks hold: filled, not all of it.
  box.route = navSavedAgain(6, 50);
  await poll(s);
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 20);
  assert.equal(s.loader.loading, null);
  assert.deepEqual(recorded(s.setup), { gallons: 40, lbs: 352.7396192 });
  assert.equal(s.setup.loads.own, null);
  s.sendNewest();
  await settle();
  await poll(s);
  const fuel = fuelLines(s);
  assert.deepEqual(fuel, [
    "Fuel and payload only partly loaded: fuel 151.4 L (40.0 gal), all its tanks hold, not the 189.3 L (50.0 gal) planned; payload on 2 stations",
  ]);
});

test("Sender: fuel or payload the pilot changed while the engines run after a set-up that loaded none stays at a tap once they are off, also payload moved between stations", async () => {
  for (const by of ["fuel", "payload", "moved"]) {
    const box = { route: NAV_ROUTE };
    const { s, values } = cockpitSender(box, {
      "ENG COMBUSTION:1": 1,
      "PAYLOAD STATION WEIGHT:1": 100,
      "PAYLOAD STATION WEIGHT:2": 0,
    });
    summedTanks(values, 10);
    await poll(s);
    assert.ok(fuelLines(s)[0].endsWith("the engines run"), by);
    // The record, taken with the engines running.
    assert.deepEqual(recorded(s.setup), { gallons: 20, lbs: 100 }, by);
    if (by === "fuel") {
      values["FUEL TANK LEFT MAIN QUANTITY"] = 15;
    } else if (by === "payload") {
      values["PAYLOAD STATION WEIGHT:2"] = 50;
    } else {
      values["PAYLOAD STATION WEIGHT:1"] = 0;
      values["PAYLOAD STATION WEIGHT:2"] = 100;
    }
    await poll(s);
    values["ENG COMBUSTION:1"] = 0;
    await poll(s);
    s.sendNewest();
    await settle();
    await poll(s);
    assert.equal(
      values["FUEL TANK LEFT MAIN QUANTITY"],
      by === "fuel" ? 15 : 10,
      by,
    );
    assert.equal(
      values["PAYLOAD STATION WEIGHT:2"],
      { fuel: 0, payload: 50, moved: 100 }[by],
      by,
    );
    assert.deepEqual(
      fuelLines(s),
      [
        "Fuel and payload not loaded: you changed them since (" +
          {
            fuel: "fuel 94.6 L, was 75.7 L",
            payload: "payload 68 kg, was 45 kg",
            moved: "payload moved between stations",
          }[by] +
          ")",
      ],
      by,
    );
  }
});

test("Sender: fuel the engines burnt after a set-up that loaded isn't the pilot's: a tap once they are off loads again", async () => {
  const box = { route: NAV_ROUTE };
  const { s, values } = cockpitSender(box);
  summedTanks(values, 19.85);
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
  values["ENG COMBUSTION:1"] = 1;
  await poll(s);
  for (const left of [9.8, 9.6, 9.5]) {
    values["FUEL TANK LEFT MAIN QUANTITY"] = left;
    await poll(s);
  }
  values["ENG COMBUSTION:1"] = 0;
  // The last of it, seen only with them off: still the engines'.
  values["FUEL TANK LEFT MAIN QUANTITY"] = 9;
  await poll(s);
  assert.deepEqual(recorded(s.setup), { gallons: 19, lbs: 352.7396192 });
  assert.equal(s.setup.loads.own, null);
  s.sendNewest();
  await settle();
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
  assert.deepEqual(fuelLines(s), [
    "Fuel and payload, SkyDemon's: fuel 75.7 L (20.0 gal); payload on 2 stations",
  ]);
});

test("Sender: with the engines off, fuel gone as slowly as an APU burns it in sim time is burnt, faster or while paused the pilot's", async () => {
  for (const by of ["apu", "drained", "paused"]) {
    const box = { route: NAV_ROUTE };
    const { s, values } = cockpitSender(box, { "E:SIMULATION TIME": 100 });
    summedTanks(values, 19.85);
    await poll(s);
    assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10, by);
    let t = 100;
    let left = 10;
    if (by === "apu") {
      // 0.1 gal each 2 s, 3 gal a minute, for 5 minutes: below the
      // tolerance at each look, far more than it in all.
      for (let i = 0; i < 150; i++) {
        t += 2;
        left -= 0.05;
        values["E:SIMULATION TIME"] = t;
        values["FUEL TANK LEFT MAIN QUANTITY"] = left;
        values["FUEL TANK RIGHT MAIN QUANTITY"] = left;
        await poll(s);
      }
    } else {
      // 5 gal in 2 s, or 1 gal while the sim stands still.
      values["E:SIMULATION TIME"] = by === "paused" ? t : t + 2;
      values["FUEL TANK LEFT MAIN QUANTITY"] = by === "paused" ? 9.5 : 7.5;
      values["FUEL TANK RIGHT MAIN QUANTITY"] = by === "paused" ? 9.5 : 7.5;
      await poll(s);
    }
    s.sendNewest();
    await settle();
    await poll(s);
    const fuel = fuelLines(s);
    assert.equal(fuel.length, 1, by);
    if (by === "apu") {
      assert.equal(s.setup.loads.own, null, by);
      assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10, by);
      assert.match(fuel[0], /^Fuel and payload, SkyDemon's: /, by);
    } else {
      assert.notEqual(values["FUEL TANK LEFT MAIN QUANTITY"], 10, by);
      assert.match(
        fuel[0],
        /^Fuel and payload not loaded: you changed them since \(fuel /,
        by,
      );
    }
  }
});

test("Sender: after a route plugin's set-up and a tap that kept the pilot's, Load takes the record: a tap after it loads", async () => {
  const box = {
    route: Object.assign({}, NAV_ROUTE, {
      cockpitSetupDone: "Cockpit set: ALT 4500, HDG 093",
    }),
    g1000: true,
    avionics: "G3000",
  };
  const { s, values, clock } = cockpitSender(box);
  await poll(s);
  box.g1000 = false;
  box.route = NAV_ROUTE;
  await pollGone(s, clock);
  values["FUEL TANK LEFT MAIN QUANTITY"] = 15;
  values["FUEL TOTAL QUANTITY"] = 25;
  s.sendNewest();
  await settle();
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 15);
  assert.equal(s.setup.loads.own.now, null);
  await s.loadNewest();
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
  assert.equal(s.setup.loads.own, null);
  values["FUEL TANK LEFT MAIN QUANTITY"] = 12;
  s.sendNewest();
  await settle();
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
  assert.deepEqual(fuelLines(s), [
    "Fuel and payload, SkyDemon's: fuel 75.7 L (20.0 gal); payload on 2 stations",
  ]);
});

test("Sender: Load before the flight's first set-up takes the record: a change of the pilot's after it stays as the set-up runs", async () => {
  for (const changed of [false, true]) {
    const box = { route: NAV_ROUTE, caught: {}, timers: [15000, 1000, 2000] };
    const { s, values } = cockpitSender(box, {
      "ELECTRICAL AVIONICS BUS VOLTAGE": 0,
    });
    await poll(s);
    assert.equal(s.setup.over, false);
    // Loaded by itself already, see CockpitSetup.loadEarly.
    assert.equal(s.setup.loads.own, null);
    values["FUEL TANK LEFT MAIN QUANTITY"] = 5;
    await s.loadNewest();
    assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
    assert.notEqual(s.setup.loads, null);
    if (changed) {
      values["FUEL TANK LEFT MAIN QUANTITY"] = 15;
      values["FUEL TOTAL QUANTITY"] = 25;
    }
    await poll(s);
    values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
    await poll(s);
    stable(box);
    await poll(s);
    await settle();
    assert.equal(s.setup.over, true);
    const fuel = fuelLines(s);
    assert.equal(fuel.length, 1, fuel.join("\n"));
    if (changed) {
      assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 15);
      assert.match(
        fuel[0],
        /^Fuel and payload not loaded: you changed them since \(/,
      );
    } else {
      assert.match(fuel[0], /^Fuel and payload, SkyDemon's: /);
    }
  }
});

test("Sender: with the engines off, a drain after a slow burn and minutes of looks is the pilot's: the time since the look before counts, not since the burn", async () => {
  const box = { route: NAV_ROUTE };
  const { s, values } = cockpitSender(box, { "E:SIMULATION TIME": 100 });
  summedTanks(values, 19.85);
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
  // A brief APU run: 0.1 gal.
  values["E:SIMULATION TIME"] = 101;
  values["FUEL TANK LEFT MAIN QUANTITY"] = 9.95;
  values["FUEL TANK RIGHT MAIN QUANTITY"] = 9.95;
  await poll(s);
  let t = 101;
  for (let i = 0; i < 5; i++) {
    t += 60;
    values["E:SIMULATION TIME"] = t;
    await poll(s);
  }
  // 5 gal drained.
  values["E:SIMULATION TIME"] = t + 3;
  values["FUEL TANK LEFT MAIN QUANTITY"] = 7.45;
  values["FUEL TANK RIGHT MAIN QUANTITY"] = 7.45;
  await poll(s);
  s.sendNewest();
  await settle();
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 7.45);
  assert.deepEqual(fuelLines(s), [
    "Fuel and payload not loaded: you changed them since (fuel 56.4 L, was 74.8 L)",
  ]);
});

test("Sender: a tap's set-up waits for a load before it starts over: should the aircraft taxi or the set-up be turned off meanwhile, what was set up stays, and a set again after it sets only what changed", async () => {
  for (const late of ["taxiing", "off"]) {
    const box = { route: NAV_ROUTE };
    const t = cockpitSender(box);
    await poll(t.s);
    const setup = t.s.setup;
    const state = setup.state;
    // Load reads back still.
    let loaded = () => {};
    t.s.loader.loading = new Promise((r) => {
      loaded = r;
    });
    t.s.sendNewest();
    await settle();
    assert.ok(setup.lookingAnew, late);
    if (late === "taxiing") {
      t.values["GROUND VELOCITY"] = 10;
    } else {
      setup.on = false;
    }
    t.s.loader.loading = null;
    loaded();
    await settle();
    const why = late === "taxiing" ? "taxiing" : "the set-up is off";
    assert.ok(
      t.logged.log.includes(
        "[SkyDemonConnect] cockpit set-up for Aa - Bb not started over: " +
          why +
          "; what was set up stays",
      ),
      late + "\n" + t.logged.log.join("\n"),
    );
    assert.equal(setup.over, true, late);
    assert.notEqual(setup.applied, null, late);
    assert.equal(setup.state, state, late);
    t.values["GROUND VELOCITY"] = 0;
    setup.on = true;
    await poll(t.s);
    // The pilot's COM1 standby, then the route saved again, its level
    // changed: only that is set again.
    t.values["COM STANDBY FREQUENCY:1"] = 122.5;
    const before = t.all.length;
    box.route = navSavedAgain(8, 20);
    box.route.points = box.route.points.map((p, i) =>
      i === 1 ? Object.assign({}, p, { levelFt: 5500 }) : p,
    );
    await poll(t.s);
    await poll(t.s);
    await settle();
    assert.deepEqual(
      plain(t.all.slice(before)),
      [["K:AP_ALT_VAR_SET_ENGLISH", 5500]],
      late,
    );
    assert.equal(t.values["COM STANDBY FREQUENCY:1"], 122.5, late);
  }
});

test("Sender: another count of payload stations, as the aircraft changed its layout, is the aircraft's: a tap after it loads", async () => {
  const box = { route: NAV_ROUTE };
  const { s, values } = cockpitSender(box, { "PAYLOAD STATION COUNT": 2 });
  await poll(s);
  assert.equal(s.setup.loads.stations.length, 2);
  values["PAYLOAD STATION COUNT"] = 3;
  values["PAYLOAD STATION WEIGHT:3"] = 0;
  await poll(s);
  assert.equal(s.setup.loads.stations.length, 3);
  assert.equal(s.setup.loads.own, null);
  s.sendNewest();
  await settle();
  await poll(s);
  const fuel = fuelLines(s);
  assert.equal(fuel.length, 1);
  assert.match(fuel[0], /^Fuel and payload, SkyDemon's: /);
});

test("Sender: a tap during the flight's first set-up's wait for a load takes over: it sets up once the load ended, also where the aircraft taxied meanwhile and stopped", async () => {
  for (const taxied of [false, true]) {
    const box = { route: null };
    const t = withoutAirport(cockpitSender(box));
    await poll(t.s);
    let loaded = () => {};
    t.s.loader.loading = new Promise((r) => {
      loaded = r;
    });
    box.route = NAV_ROUTE;
    await poll(t.s);
    assert.equal(t.s.setup.looking, true, "taxied " + taxied);
    t.s.sendNewest();
    await settle();
    if (taxied) {
      t.values["GROUND VELOCITY"] = 10;
    }
    t.s.setup.takeLoads();
    t.s.loader.loading = null;
    loaded();
    await settle();
    if (taxied) {
      t.values["GROUND VELOCITY"] = 0;
    }
    await poll(t.s);
    await poll(t.s);
    await settle();
    const log = t.logged.log.join("\n");
    assert.doesNotMatch(log, /not started over/, "taxied " + taxied);
    assert.notEqual(t.s.setup.applied, null, "taxied " + taxied);
    assert.deepEqual(comEvents(t.all), COM_EVENTS, "taxied " + taxied);
    assert.deepEqual(
      fuelLines(t.s),
      [
        "Fuel and payload, SkyDemon's: fuel 75.7 L (20.0 gal); payload on 2 stations",
      ],
      "taxied " + taxied + "\n" + log,
    );
  }
});

test("Sender: with the engines off, fuel drained in steps within the tolerance while the sim is paused adds up: the pilot's", async () => {
  const box = { route: NAV_ROUTE };
  const { s, values } = cockpitSender(box, { "E:SIMULATION TIME": 100 });
  summedTanks(values, 19.85);
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
  let left = 10;
  for (let i = 0; i < 10; i++) {
    left -= 0.095;
    values["FUEL TANK LEFT MAIN QUANTITY"] = left;
    values["FUEL TANK RIGHT MAIN QUANTITY"] = left;
    await poll(s);
  }
  s.sendNewest();
  await settle();
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], left);
  assert.match(
    fuelLines(s)[0],
    /^Fuel and payload not loaded: you changed them since \(fuel /,
  );
});

test("Sender: fuel taken out right before the engines start, seen first with them running, is the pilot's", async () => {
  const box = { route: NAV_ROUTE };
  const { s, values } = cockpitSender(box, { "E:SIMULATION TIME": 100 });
  summedTanks(values, 19.85);
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
  values["E:SIMULATION TIME"] = 103;
  values["FUEL TANK LEFT MAIN QUANTITY"] = 7.5;
  values["FUEL TANK RIGHT MAIN QUANTITY"] = 7.5;
  values["ENG COMBUSTION:1"] = 1;
  await poll(s);
  values["ENG COMBUSTION:1"] = 0;
  await poll(s);
  s.sendNewest();
  await settle();
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 7.5);
  assert.match(
    fuelLines(s)[0],
    /^Fuel and payload not loaded: you changed them since \(fuel /,
  );
});

test("Sender: a payload changed at a station both have, as the aircraft adds a station, is the pilot's", async () => {
  const box = { route: NAV_ROUTE };
  const { s, values } = cockpitSender(box, { "PAYLOAD STATION COUNT": 2 });
  await poll(s);
  const first = values["PAYLOAD STATION WEIGHT:1"];
  values["PAYLOAD STATION COUNT"] = 3;
  values["PAYLOAD STATION WEIGHT:3"] = 0;
  values["PAYLOAD STATION WEIGHT:1"] = first + 50;
  await poll(s);
  assert.equal(s.setup.loads.stations.length, 3);
  assert.notEqual(s.setup.loads.own, null);
  s.sendNewest();
  await settle();
  await poll(s);
  assert.equal(values["PAYLOAD STATION WEIGHT:1"], first + 50);
  assert.match(
    fuelLines(s)[0],
    /^Fuel and payload not loaded: you changed them since \(payload /,
  );
});

test("Sender: a payload change of the pilot's stays while the engines burn fuel after it: the reason names only the payload", async () => {
  const box = { route: NAV_ROUTE };
  const { s, values } = cockpitSender(box);
  summedTanks(values, 19.85);
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
  const first = values["PAYLOAD STATION WEIGHT:1"];
  values["PAYLOAD STATION WEIGHT:1"] = first + 20;
  await poll(s);
  values["ENG COMBUSTION:1"] = 1;
  await poll(s);
  values["FUEL TANK LEFT MAIN QUANTITY"] = 8.5;
  values["FUEL TANK RIGHT MAIN QUANTITY"] = 8.5;
  await poll(s);
  values["ENG COMBUSTION:1"] = 0;
  await poll(s);
  s.sendNewest();
  await settle();
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 8.5);
  const fuel = fuelLines(s);
  assert.equal(fuel.length, 1);
  assert.match(
    fuel[0],
    /^Fuel and payload not loaded: you changed them since \(payload [^,]+, was [^,]+\)$/,
  );
});
