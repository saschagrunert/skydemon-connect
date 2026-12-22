// Unit tests of the route plugin in the G3000 and the G3X Touch: see
// load.js. The G1000's are in route-plugin.test.js; the plugin is the
// same, but where avionicsOf tells the avionics apart.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { URL } = require("node:url");
const { load, simVar, plain, quietConsole } = require("./load.js");

/** The display's message element, as the plugin makes it. */
function display() {
  const el = { style: {}, textContent: "", appendChild: () => {} };
  return {
    el,
    document: {
      getElementById: () => (el.id ? el : null),
      createElement: () => el,
      body: { appendChild: () => {} },
    },
  };
}

// The framework's enums, as far as the lookups and loads use them.
const S = { Airport: "sA", Intersection: "sW", Vor: "sV", Ndb: "sN" };
const T = { Airport: "A", Intersection: "W", VOR: "V", NDB: "N", USR: "U" };
const BY_SEARCH = { sA: "A", sW: "W", sV: "V", sN: "N" };

/** A facility of type at a position: its ICAO string has ident. */
function fac(type, id, lat, lon) {
  return { icao: type + "ED    " + id.padEnd(5), lat, lon };
}

/** The sim's facility loader with facilities, see route-plugin.test.js. */
function facLoader(facilities) {
  return {
    startNearestSearchSession: (search) =>
      Promise.resolve({
        searchNearest: () =>
          Promise.resolve({
            added: facilities
              .filter((f) => f.icao[0] === BY_SEARCH[search])
              .map((f) => f.icao),
            removed: [],
          }),
      }),
    getFacility: (type, icao) => {
      const f = facilities.find((x) => x.icao === icao);
      return f ? Promise.resolve(f) : Promise.reject(new Error("none"));
    },
  };
}

// A route from EDAA to EDBB by a reporting point, and the sim's airports.
const ROUTE = {
  id: "r",
  name: "Aa - Bb",
  savedAt: 1,
  points: [
    { lat: 50, lon: 7, aerodrome: true, type: "Aerodrome" },
    { lat: 50, lon: 7.5, type: "ReportingPoint", levelFt: 3000 },
    { lat: 50, lon: 8, aerodrome: true, type: "Aerodrome" },
  ],
};
const AIRPORTS = [fac("A", "EDAA", 50, 7), fac("A", "EDBB", 50, 8)];
// On the ground at the route's start.
const AT_START = {
  "SIM ON GROUND": 1,
  "PLANE LATITUDE": 50,
  "PLANE LONGITUDE": 7,
};

/**
 * A Garmin FMS, as the G3000's and the G3X Touch's internal one: its
 * flight plan's enroute legs, the constraints set, the user waypoints
 * added, and its flight planner's handlers of events, by name.
 */
function garminFms() {
  const legs = [];
  const handlers = {};
  const plan = {
    segmentsOfType: (type) => (type === 2 ? [{ segmentIndex: 1, legs }] : []),
    legs: () => legs.values(),
    getBatchStack: () => undefined,
  };
  return {
    legs,
    handlers,
    constraints: [],
    users: [],
    isPrimary: true,
    facLoader: facLoader(AIRPORTS),
    hasPrimaryFlightPlan: () => true,
    getPrimaryFlightPlan: () => plan,
    addUserFacility(f) {
      this.users.push(f.icao);
    },
    removeUserFacility: () => {},
    setUserConstraintAdvanced(segment, leg, phase, desc, meters) {
      this.constraints.push([segment, leg, Math.round(meters / 0.3048)]);
    },
    flightPlanner: {
      onEvent: (name) => ({ handle: (fn) => (handlers[name] = fn) }),
    },
  };
}

/**
 * A route loader of the avionics, which loads the route's enroute legs
 * into fms's plan, unless refuse; loaders holds what each was made with,
 * routes the routes each loaded.
 */
function routeLoader(fmsOf, refuse) {
  const made = { loaders: [], routes: [] };
  made.Loader = class {
    constructor(fms, options) {
      made.loaders.push({ fms, options });
      this.fms = fms;
    }
    loadRoute(r) {
      made.routes.push(r);
      if (refuse) {
        return Promise.resolve(false);
      }
      for (const leg of r.enroute) {
        fmsOf(this.fms).legs.push({
          leg: { type: 1, fixIcao: leg.fixIcao.v1 },
        });
      }
      return Promise.resolve(true);
    }
  };
  return made;
}

/**
 * A message dialog of the GTC's or the G3X Touch's kind: requests holds
 * the inputs, answer(payload) answers the open request, and a request
 * ends the one before as cancelled, as theirs do. Opening it while open
 * throws, as the avionics do, that error with held set, and so does
 * opening it with broken set, that error.
 */
function messageDialog() {
  const d = { requests: [], opened: [], isOpen: false, resolve: null };
  d.entry = {
    ref: {
      request: (input) =>
        new Promise((resolve) => {
          if (d.resolve) {
            d.resolve({ wasCancelled: true });
          }
          d.resolve = resolve;
          d.requests.push(input);
        }),
    },
  };
  d.open = (...args) => {
    if (d.broken) {
      throw d.broken;
    }
    if (d.isOpen) {
      throw d.held || new Error("already open");
    }
    d.isOpen = true;
    d.opened.push(args);
    return d.entry;
  };
  d.answer = (payload) => {
    const resolve = d.resolve;
    d.resolve = null;
    d.isOpen = false;
    resolve({ wasCancelled: false, payload });
  };
  return d;
}

/**
 * The plugin's scope, with the SimVars given, its framework's AvionicsPlugin
 * keeping the binder, as the sdk's does, and the other globals given.
 */
function scope(values, globals) {
  const screen = display();
  const quiet = quietConsole();
  const out = load(
    "SkyDemonConnect/route-plugin.js",
    Object.assign(
      {
        console: quiet.console,
        document: screen.document,
        SimVar: simVar(values || {}),
        fetch: () => Promise.reject(new Error("not here")),
        msfssdk: {
          registerPlugin: () => {},
          AvionicsPlugin: class {
            constructor(binder) {
              this.binder = binder;
            }
          },
          FacilitySearchType: S,
          FacilityType: T,
          FlightPlanSegmentType: { Enroute: 2, Destination: 3 },
          FlightPlanRouteUtils: {
            emptyRoute: () => ({ enroute: [] }),
            emptyEnrouteLeg: () => ({ fixIcao: null }),
          },
          UserFacilityUtils: {
            createFromLatLon: (icao, lat, lon) => ({
              icao,
              icaoStruct: { v1: icao },
              lat,
              lon,
            }),
          },
        },
      },
      globals,
    ),
    [
      "SkyDemonConnectRoutePlugin",
      "avionicsOf",
      "dialogAsker",
      "syncedBatches",
      "idle",
      "hooksLine",
      "takeNotes",
      "DIALOG_TRIES",
      "ASK_RETRY_MS",
    ],
  );
  out.screen = screen.el;
  out.logged = quiet.logged;
  return out;
}

/**
 * A G3000 with the plugin installed in a GTC, gtc's parts over those of
 * the left one of the MFD, its own route loaded: { s, p, fms, dialog,
 * loader }. refuse: its route loader refuses the route.
 */
async function g3000(values, gtc, refuse, globals) {
  const fms = garminFms();
  const loader = routeLoader((f) => f, refuse);
  const dialog = messageDialog();
  const s = scope(
    values,
    Object.assign(
      { garminsdk: { GarminPrimaryFlightPlanRouteLoader: loader.Loader } },
      globals,
    ),
  );
  const binder = {
    fms,
    gtcService: Object.assign(
      { hasMfdMode: true, displayPaneControlIndex: 1, openPopup: dialog.open },
      gtc,
    ),
  };
  const p = new s.SkyDemonConnectRoutePlugin(binder);
  p.onInstalled();
  await new Promise((resolve) => setImmediate(resolve));
  p.ownLoaded = Promise.resolve();
  return { s, p, fms, dialog, loader };
}

/**
 * A G3X Touch with the plugin installed in its display, the first one
 * unless secondary, as g3000 does, without its framework's route loader
 * with noLoader, with an external navigator's flight plans with
 * external, and the other globals of globals; fms is the internal one,
 * g3xFms its G3XFms.
 */
async function g3x(values, opts) {
  const o = opts || {};
  const fms = garminFms();
  fms.isPrimary = !o.secondary;
  const g3xFms = { internalFms: fms };
  const loader = routeLoader((f) => f.internalFms, o.refuse);
  const dialog = messageDialog();
  const s = scope(
    values,
    Object.assign(
      {
        garminsdk: {},
        g3xtouch: o.noLoader
          ? {}
          : { G3XInternalPrimaryFlightPlanRouteLoader: loader.Loader },
      },
      o.globals,
    ),
  );
  const binder = {
    fms: g3xFms,
    uiService: { openMfdPopup: dialog.open },
    config: { fms: { externalFplSourceCount: o.external ? 1 : 0 } },
  };
  const p = new s.SkyDemonConnectRoutePlugin(binder);
  p.onInstalled();
  await new Promise((resolve) => setImmediate(resolve));
  p.ownLoaded = Promise.resolve();
  return { s, p, fms, g3xFms, dialog, loader };
}

test("avionicsOf: the G3000 by its GTC, the G3X Touch by its UI, the G1000 by its views", () => {
  const { avionicsOf } = scope();
  const g1000 = avionicsOf({ fms: {}, viewService: { open: () => null } });
  assert.deepEqual(
    [g1000.name, g1000.client, g1000.scope, g1000.altitudes, g1000.ask],
    ["G1000", "", "NXI", true, null],
  );
  const gtc = (hasMfdMode, side) =>
    avionicsOf({
      fms: {},
      gtcService: { hasMfdMode, displayPaneControlIndex: side },
    });
  const left = gtc(true, 1);
  assert.deepEqual(
    [left.name, left.client, left.scope, left.altitudes, left.elsewhere],
    ["G3000", "g3000", "G3K", true, true],
  );
  // Only the left GTC that controls the MFD loads the routes.
  assert.deepEqual(
    [left.here, gtc(true, 2).here, gtc(false, 1).here],
    [true, false, false],
  );
  const display = (isPrimary) =>
    avionicsOf({
      uiService: {},
      fms: { internalFms: { isPrimary } },
      config: { fms: { externalFplSourceCount: 0 } },
    });
  const first = display(true);
  assert.deepEqual(
    [first.name, first.client, first.scope, first.altitudes, first.elsewhere],
    ["G3X Touch", "g3x", "G3X", false, false],
  );
  assert.deepEqual([first.here, display(false).here], [true, false]);
});

/** The lines the plugin of scope s logged of its hooks. */
function hooks(s) {
  return s.logged.log.filter((l) => l.includes(" hooks: "));
}

// The G3000 GTC's parts the plugin uses beyond its typings, see
// avionicsOf.
const GTC_HOOKS = {
  activeControlMode: { get: () => "MFD" },
  selectedDisplayPane: { get: () => 1 },
  desiredDisplayPane: { get: () => 1 },
  activeView: { get: () => null },
  goBack: () => {},
};

test("onInstalled: each of the G3000's GTCs says once which of its hooks it found, not again with each poll", async () => {
  const net = { urls: [] };
  const fetch = (url) => net.fetch(url);
  const { s, p } = await g3000(IN_AIR, GTC_HOOKS, false, { fetch });
  const text =
    "dialog open (openPopup), dialog close (goBack), control mode" +
    " (activeControlMode), pane selected (selectedDisplayPane), pane" +
    " wanted (desiredDisplayPane): found";
  // For SkyDemonConnect's log, with the first request only.
  const notes = (url) => new URL(url).searchParams.getAll("notes");
  assert.deepEqual(notes(await pollWith(p, ROUTE, net)), ["hooks: " + text]);
  assert.deepEqual(notes(await pollWith(p, ROUTE, net)), []);
  assert.deepEqual(hooks(s), ["[SkyDemonConnect] G3000 hooks: " + text]);
  // The right GTC too, which loads no routes: in its console alone.
  const right = await g3000({}, { displayPaneControlIndex: 2 });
  assert.deepEqual(hooks(right.s), [
    "[SkyDemonConnect] G3000 hooks: dialog open (openPopup): found; dialog" +
      " close (goBack): not found, a question no longer valid stays open," +
      " its LOAD does nothing; control mode (activeControlMode): not found, one dialog for" +
      " all control modes; pane selected (selectedDisplayPane): not found," +
      " asks in the dialog of the pane wanted; pane wanted" +
      " (desiredDisplayPane): not found, with no pane selected, one dialog" +
      " for both panes",
  ]);
  assert.deepEqual(plain(right.s.takeNotes()), []);
  assert.deepEqual(right.s.logged.error, []);
});

test("onInstalled: the G3X Touch's displays say once which of their hooks they found", async () => {
  const first = await g3x({});
  const text =
    "dialog open (openMfdPopup): found; dialog close (closeMfdPopup): not" +
    " found, a question no longer valid stays open, its LOAD does nothing;" +
    " startup page (isInStartupPhase): not found, a question the startup" +
    " page closes counts as KEEP";
  assert.deepEqual(hooks(first.s), [
    "[SkyDemonConnect] G3X Touch hooks: " + text,
  ]);
  assert.deepEqual(plain(first.s.takeNotes()), ["hooks: " + text]);
  // The second display, in its console alone.
  const second = await g3x({}, { secondary: true });
  assert.deepEqual(hooks(second.s), hooks(first.s));
  assert.deepEqual(plain(second.s.takeNotes()), []);
  const { avionicsOf, hooksLine } = scope();
  const touch = avionicsOf({
    fms: { internalFms: { isPrimary: false } },
    uiService: {
      openMfdPopup: () => null,
      closeMfdPopup: () => true,
      isInStartupPhase: { get: () => false },
    },
  });
  assert.equal(
    hooksLine(touch.name, touch.hooks),
    "[SkyDemonConnect] G3X Touch hooks: dialog open (openMfdPopup), dialog" +
      " close (closeMfdPopup), startup page (isInStartupPhase): found",
  );
  const none = avionicsOf({ fms: { internalFms: {} }, uiService: {} });
  assert.equal(
    hooksLine(none.name, none.hooks),
    "[SkyDemonConnect] G3X Touch hooks: dialog open (openMfdPopup): not" +
      " found, no questions, the EFB app sends those routes with a tap;" +
      " dialog close (closeMfdPopup): not found, a question no longer valid" +
      " stays open, its LOAD does nothing; startup page (isInStartupPhase):" +
      " not found, a question the startup page closes counts as KEEP",
  );
});

test("avionicsOf: each sets its fuel totalizer by its own topic, synced, not cached", () => {
  const { avionicsOf } = scope();
  const published = [];
  const bus = {
    pub: (topic, data, sync, cached) =>
      published.push([topic, plain(data), sync, cached]),
  };
  const g1000 = avionicsOf({ fms: {}, viewService: { open: () => null } });
  const g3000 = avionicsOf({
    fms: {},
    gtcService: { hasMfdMode: true, displayPaneControlIndex: 1 },
  });
  const touch = avionicsOf({
    uiService: {},
    fms: { internalFms: { isPrimary: true } },
    config: { fms: { externalFplSourceCount: 0 } },
  });
  g1000.totalizer.set(bus, 66);
  g3000.totalizer.set(bus, 55.5);
  touch.totalizer.set(bus, 12);
  assert.deepEqual(published, [
    ["fuel_adjustment", { direction: "set", amount: 66 }, true, false],
    ["fuel_totalizer_set_remaining", 55.5, true, false],
    ["fuel_totalizer_set_remaining", 12, true, false],
  ]);
  // Each by its own figure of the fuel on board: the G1000's all of it,
  // as its fuel computer starts at, the others' the usable fuel, as the
  // G3000's FOB SYNC, but in the sim's new fuel system, whose total is
  // usable already.
  const sim = scope({
    "FUEL TOTAL QUANTITY": 20,
    "UNUSABLE FUEL TOTAL QUANTITY": 1.5,
  }).avionicsOf;
  const figures = () =>
    [
      sim({ fms: {}, viewService: { open: () => null } }),
      sim({
        fms: {},
        gtcService: { hasMfdMode: true, displayPaneControlIndex: 1 },
      }),
      sim({
        uiService: {},
        fms: { internalFms: { isPrimary: true } },
        config: { fms: { externalFplSourceCount: 0 } },
      }),
    ].map((a) => a.totalizer.gallons());
  assert.deepEqual(figures(), [20, 18.5, 18.5]);
  const newSystem = scope({
    "FUEL TOTAL QUANTITY": 20,
    "UNUSABLE FUEL TOTAL QUANTITY": 1.5,
    "NEW FUEL SYSTEM": 1,
  }).avionicsOf;
  assert.deepEqual(
    newSystem({
      fms: {},
      gtcService: { hasMfdMode: true, displayPaneControlIndex: 1 },
    }).totalizer.gallons(),
    20,
  );
  // Never below none.
  const empty = scope({
    "FUEL TOTAL QUANTITY": 1,
    "UNUSABLE FUEL TOTAL QUANTITY": 1.5,
  }).avionicsOf;
  assert.equal(
    empty({
      fms: {},
      gtcService: { hasMfdMode: true, displayPaneControlIndex: 1 },
    }).totalizer.gallons(),
    0,
  );
});

// An aircraft at ROUTE's start, its avionics powered, its engine off and
// its parking brake set, with two tanks of 20 gal, FUEL TOTAL QUANTITY
// theirs together, as the sim's.
function fuelCockpit(gallons) {
  const values = Object.assign({}, AT_START, {
    "ELECTRICAL AVIONICS BUS VOLTAGE": 28,
    "NUMBER OF ENGINES": 1,
    "BRAKE PARKING POSITION": 1,
    "FUEL TANK LEFT MAIN CAPACITY": 20,
    "FUEL TANK RIGHT MAIN CAPACITY": 20,
    "FUEL TANK LEFT MAIN QUANTITY": gallons,
    "FUEL TANK RIGHT MAIN QUANTITY": gallons,
  });
  Object.defineProperty(values, "FUEL TOTAL QUANTITY", {
    get: () =>
      values["FUEL TANK LEFT MAIN QUANTITY"] +
      values["FUEL TANK RIGHT MAIN QUANTITY"],
  });
  return values;
}

/**
 * Has p, of fuelCockpit's aircraft, set up the cockpit for ROUTE with
 * SkyDemon's fuel, gal of it, its power as lasted, and returns its
 * lines and what its binder's bus got published.
 */
async function fuelSetUp(p, gal, shown) {
  const published = [];
  p.binder.bus = {
    pub: (topic, data, sync, cached) =>
      published.push([topic, data, sync, cached]),
  };
  p.setup.stable = true;
  const route = Object.assign({}, ROUTE, {
    fuelUnit: "L",
    fuelShown: shown,
    loads: [{ name: "Fuel", fuel: true, amount: gal * 3.785411784 }],
  });
  const told = await p.setup.set(route, AIRPORTS[0], [], () => true, false);
  return { lines: told.lines, published };
}

// Timers that fire the set-up's read back, 2 s after it set.
const READ_BACK = {
  setTimeout: (fn, ms) => (ms === 2000 ? setImmediate(fn) : null),
  clearTimeout: () => {},
};

test("the G3000's and the G3X Touch's fuel totalizer is set to the usable fuel on board, also where the tanks held SkyDemon's fuel already", async () => {
  for (const [make, name] of [
    [(v) => g3000(v, {}, false, READ_BACK), "G3000"],
    [(v) => g3x(v, { globals: READ_BACK }), "G3X Touch"],
  ]) {
    // Loaded: 30 gal before, 20 gal now, 1 gal of it unusable.
    const values = fuelCockpit(15);
    values["UNUSABLE FUEL TOTAL QUANTITY"] = 1;
    const loaded = await make(values);
    const a = await fuelSetUp(loaded.p, 20, "USG");
    assert.deepEqual(
      a.published,
      [["fuel_totalizer_set_remaining", 19, true, false]],
      name,
    );
    assert.ok(
      a.lines.includes(
        name + " fuel totalizer set to 19.0 gal: the usable fuel on board",
      ),
      a.lines.join("\n"),
    );

    // Held already: set all the same, as theirs starts at none.
    const held = await make(fuelCockpit(10));
    const b = await fuelSetUp(held.p, 20, "L");
    assert.deepEqual(
      b.published,
      [["fuel_totalizer_set_remaining", 20, true, false]],
      name,
    );
    assert.ok(
      b.lines.includes(
        name +
          " fuel totalizer set to 75.7 L (20.0 gal): the usable fuel on board",
      ),
      b.lines.join("\n"),
    );

    // Not taken: none.
    const kept = fuelCockpit(15);
    const stuck = await make(kept);
    Object.defineProperty(kept, "FUEL TANK LEFT MAIN QUANTITY", {
      get: () => 15,
      set: () => {},
    });
    const c = await fuelSetUp(stuck.p, 20, "USG");
    assert.deepEqual(c.published, [], name);
    assert.ok(!c.lines.some((l) => l.includes("fuel totalizer")), name);

    // Skipped, the parking brake off: none.
    const brake = fuelCockpit(10);
    brake["BRAKE PARKING POSITION"] = 0;
    const off = await make(brake);
    const d = await fuelSetUp(off.p, 20, "USG");
    assert.deepEqual(d.published, [], name);
    assert.ok(
      d.lines.includes("Fuel and payload not loaded: the parking brake is off"),
      d.lines.join("\n"),
    );
  }
});

test("the G3000's and the G3X Touch's plugin set their fuel totalizer by their binder's bus", async () => {
  for (const make of [g3000, g3x]) {
    const { p } = await make({});
    const published = [];
    p.binder.bus = {
      pub: (topic, data, sync, cached) =>
        published.push([topic, data, sync, cached]),
    };
    const t = p.fuelTotalizer();
    assert.equal(t.name, make === g3000 ? "G3000" : "G3X Touch");
    t.set(40);
    assert.deepEqual(published, [
      ["fuel_totalizer_set_remaining", 40, true, false],
    ]);
  }
});

/**
 * An event bus of the avionics: what is published on it, [topic, data,
 * sync, cached], in published, its subscribers' handlers by topic, and
 * emit(topic, data), which publishes data to them, cached, as the
 * framework's.
 */
function fuelBus() {
  const published = [];
  const handlers = {};
  const cached = {};
  return {
    published,
    handlers,
    emit(topic, data) {
      cached[topic] = data;
      for (const fn of handlers[topic] || []) {
        fn(data);
      }
    },
    bus: {
      pub: (topic, data, sync, keep) =>
        published.push([topic, data, sync, keep]),
      getSubscriber: () => ({
        on: (topic) => ({
          handle: (fn) => {
            (handlers[topic] = handlers[topic] || []).push(fn);
            if (topic in cached) {
              fn(cached[topic]);
            }
          },
        }),
      }),
    },
  };
}

/**
 * The G3000's common part, wtg3000common, as far as its Weight and Fuel
 * user settings: set holds each setting set, [name, value], and buses
 * the buses their manager was asked for by.
 */
function weightFuel() {
  const set = [];
  const buses = [];
  return {
    set,
    buses,
    global: {
      WeightFuelUserSettings: {
        getManager: (bus) => {
          buses.push(bus);
          return {
            getSetting: (name) => ({
              set value(v) {
                set.push([name, v]);
              },
            }),
          };
        },
      },
    },
  };
}

/** What sets the G3000's or the G3X Touch's totalizer to gallons. */
function remaining(gallons) {
  return ["fuel_totalizer_set_remaining", gallons, true, false];
}

/** The fuel on board in pounds the G3000 is set to, as gallons do. */
function fob(gallons) {
  return ["weightFuelInitialFob", gallons * 6.7];
}

/**
 * Has p look at the fuel on board n times, as its timer does, see
 * lookFuel, and what follows run.
 */
async function looks(p, n) {
  for (let i = 0; i < n; i++) {
    p.lookFuel();
    await new Promise((resolve) => setImmediate(resolve));
  }
}

/** The lines s's plugin logged of a fuel totalizer. */
function totalizerLines(s) {
  return s.logged.log.filter((l) => l.includes("fuel totalizer"));
}

test("the G3000's set-up sets its fuel on board for its weights too, in pounds, as its FOB SYNC does", async () => {
  const wf = weightFuel();
  const values = fuelCockpit(15);
  values["UNUSABLE FUEL TOTAL QUANTITY"] = 1;
  const { p } = await g3000(
    values,
    {},
    false,
    Object.assign({ wtg3000common: wf.global }, READ_BACK),
  );
  const a = await fuelSetUp(p, 20, "USG");
  assert.deepEqual(a.published, [remaining(19)]);
  assert.deepEqual(wf.set, [fob(19)]);
  assert.deepEqual(wf.buses, [p.binder.bus]);
  assert.ok(
    a.lines.includes(
      "G3000 fuel totalizer and fuel on board set to 19.0 gal: the usable fuel on board",
    ),
    a.lines.join("\n"),
  );
});

test("fuel watch: the G3000's fuel totalizer and fuel on board are set as its avionics' power comes on, after a change on the ground, and after each power cycle", async () => {
  const wf = weightFuel();
  const values = fuelCockpit(15);
  values["UNUSABLE FUEL TOTAL QUANTITY"] = 1;
  const { s, p } = await g3000(values, {}, false, {
    wtg3000common: wf.global,
  });
  const b = fuelBus();
  // As its client starts: no power state yet, none set.
  b.emit("avionics_global_power", { previous: undefined, current: undefined });
  p.binder.bus = b.bus;
  await looks(p, 3);
  assert.deepEqual(b.published, []);
  // Its handshake with the avionics' power on, as the MFD sets both to
  // none: set once the fuel is the same at the next look.
  b.emit("avionics_global_power", { previous: undefined, current: true });
  await looks(p, 1);
  assert.deepEqual(b.published, []);
  await looks(p, 1);
  assert.deepEqual(b.published, [remaining(29)]);
  assert.deepEqual(wf.set, [fob(29)]);
  await looks(p, 3);
  assert.deepEqual(b.published, [remaining(29)]);
  // Listened to once, not at each look.
  assert.equal(b.handlers.avionics_global_power.length, 1);

  // Loaded on the ground: 19 gal usable.
  values["FUEL TANK LEFT MAIN QUANTITY"] = 10;
  values["FUEL TANK RIGHT MAIN QUANTITY"] = 10;
  await looks(p, 2);
  assert.deepEqual(b.published, [remaining(29), remaining(19)]);
  assert.deepEqual(wf.set, [fob(29), fob(19)]);

  // A power cycle of its avionics sets both back to none: set again
  // after the power-on, none while off, also where the fuel changed.
  b.emit("avionics_global_power", { previous: true, current: false });
  values["FUEL TANK LEFT MAIN QUANTITY"] = 12;
  values["FUEL TANK RIGHT MAIN QUANTITY"] = 12;
  await looks(p, 3);
  assert.equal(b.published.length, 2);
  b.emit("avionics_global_power", { previous: false, current: true });
  await looks(p, 2);
  assert.deepEqual(b.published, [remaining(29), remaining(19), remaining(23)]);
  assert.deepEqual(wf.set, [fob(29), fob(19), fob(23)]);
  // Not again for an event that tells it on still.
  b.emit("avionics_global_power", { previous: true, current: true });
  await looks(p, 2);
  assert.equal(b.published.length, 3);

  // A power cycle with an engine running, or in the air, left no burn
  // to keep: set once it settled, the engines' burn not holding it up,
  // once only, though the fuel drops on.
  for (const [name, value, back] of [
    ["ENG COMBUSTION:1", 1, 0],
    ["SIM ON GROUND", 0, 1],
  ]) {
    values[name] = value;
    b.emit("avionics_global_power", { previous: true, current: false });
    b.emit("avionics_global_power", { previous: false, current: true });
    await looks(p, 1);
    assert.equal(b.published.length, 3, name);
    values["FUEL TANK LEFT MAIN QUANTITY"] -= 0.2;
    await looks(p, 1);
    assert.deepEqual(b.published.slice(3), [remaining(22.8)], name);
    values["FUEL TANK LEFT MAIN QUANTITY"] -= 0.5;
    await looks(p, 3);
    // Back on the ground, the engines off: what they burnt stays
    // counted.
    values[name] = back;
    await looks(p, 3);
    assert.equal(b.published.length, 4, name);
    b.published.pop();
    values["FUEL TANK LEFT MAIN QUANTITY"] = 12;
    await looks(p, 2);
    b.published.splice(3);
  }
  assert.deepEqual(totalizerLines(s).slice(0, 3), [
    "[SkyDemonConnect] G3000 fuel totalizer and fuel on board set to 29.0 gal: the usable fuel on board, as the avionics' power came on",
    "[SkyDemonConnect] G3000 fuel totalizer and fuel on board set to 19.0 gal: the usable fuel on board changed on the ground",
    "[SkyDemonConnect] G3000 fuel totalizer and fuel on board set to 23.0 gal: the usable fuel on board, as the avionics' power came on",
  ]);
  assert.deepEqual(
    s.logged.error.filter((l) => l.includes("fuel")),
    [],
  );
});

test("fuel watch: a G3000 power-on while a set-up runs leaves the totalizer to its set, else sets it once the set-up ended", async () => {
  const wf = weightFuel();
  const values = fuelCockpit(15);
  values["UNUSABLE FUEL TOTAL QUANTITY"] = 1;
  const { p } = await g3000(values, {}, false, {
    wtg3000common: wf.global,
  });
  const b = fuelBus();
  p.binder.bus = b.bus;
  b.emit("avionics_global_power", { previous: undefined, current: true });
  await looks(p, 2);
  assert.deepEqual(b.published, [remaining(29)]);
  // A power cycle as a set-up runs, which sets the totalizer itself.
  p.setupRuns++;
  b.emit("avionics_global_power", { previous: true, current: false });
  b.emit("avionics_global_power", { previous: false, current: true });
  await looks(p, 3);
  assert.deepEqual(b.published, [remaining(29)]);
  const t = /** @type {any} */ (p.fuelTotalizer());
  t.set(t.gallons());
  p.setupRuns--;
  await looks(p, 3);
  assert.deepEqual(b.published, [remaining(29), remaining(29)]);
  // One that sets none, e.g. without fuel planned: the watch sets it
  // once it ended.
  p.setupRuns++;
  b.emit("avionics_global_power", { previous: true, current: false });
  b.emit("avionics_global_power", { previous: false, current: true });
  await looks(p, 3);
  assert.equal(b.published.length, 2);
  p.setupRuns--;
  await looks(p, 3);
  assert.deepEqual(b.published, [remaining(29), remaining(29), remaining(29)]);
});

test("the G3000's fuel totalizer is set also where its fuel on board fails to set, which is logged", async () => {
  const values = fuelCockpit(15);
  const failing = {
    WeightFuelUserSettings: {
      getManager: () => ({
        getSetting: () => {
          throw new Error("no such setting");
        },
      }),
    },
  };
  const { s, p } = await g3000(values, {}, false, {
    wtg3000common: failing,
  });
  const b = fuelBus();
  p.binder.bus = b.bus;
  await looks(p, 2);
  assert.deepEqual(b.published, [remaining(30)]);
  assert.deepEqual(s.logged.error, [
    "[SkyDemonConnect] G3000 fuel on board not set, its fuel totalizer is: no such setting",
  ]);
  assert.deepEqual(totalizerLines(s), [
    "[SkyDemonConnect] G3000 fuel totalizer set to 30.0 gal: the usable fuel on board, as it starts at none",
  ]);
  await looks(p, 2);
  assert.equal(b.published.length, 1);
});

test("fuel watch: the G3000's fuel totalizer alone where the framework has no Weight and Fuel settings", async () => {
  const values = fuelCockpit(15);
  const { s, p } = await g3000(values);
  const b = fuelBus();
  p.binder.bus = b.bus;
  await looks(p, 2);
  assert.deepEqual(b.published, [remaining(30)]);
  assert.deepEqual(totalizerLines(s), [
    "[SkyDemonConnect] G3000 fuel totalizer set to 30.0 gal: the usable fuel on board, as it starts at none",
  ]);
});

test("fuel watch: a start with an engine running or in the air sets the G3000's and the G3X Touch's totalizer once, at none, and never again after landing", async () => {
  for (const [name, value] of [
    ["ENG COMBUSTION:1", 1],
    ["SIM ON GROUND", 0],
  ]) {
    for (const make of ["G3000", "G3X Touch"]) {
      const values = fuelCockpit(15);
      values[name] = value;
      const b = fuelBus();
      const { s, p } =
        make === "G3000" ? await g3000(values) : await g3x(values);
      // The G3000's power on as its first look sees it.
      b.emit("avionics_global_power", { previous: undefined, current: true });
      p.binder.bus = b.bus;
      // Set once the fuel settled, though the engine burns it.
      await looks(p, 1);
      values["FUEL TANK LEFT MAIN QUANTITY"] -= 0.3;
      await looks(p, 1);
      assert.deepEqual(b.published, [remaining(29.7)], make + ", " + name);
      // The flight's burn, then the engine off on the ground: kept.
      for (let i = 0; i < 10; i++) {
        values["FUEL TANK LEFT MAIN QUANTITY"] -= 1;
        await looks(p, 1);
      }
      values[name] = name === "SIM ON GROUND" ? 1 : 0;
      await looks(p, 3);
      assert.equal(b.published.length, 1, make + ", " + name);
      assert.equal(totalizerLines(s).length, 1, make + ", " + name);
    }
  }
});

test("fuel watch: a G3X Touch with an external navigator follows the fuel on board by itself, as its first display only", async () => {
  const timers = [];
  // blockTimers: the timers of BLOCKS_MS, by which a plugin that loads
  // the routes looks at the aircraft for its block times.
  const blockTimers = [];
  const clock = {
    setTimeout: (fn, ms) => {
      if (ms === 3000) {
        timers.push(fn);
      }
      if (ms === 1000) {
        blockTimers.push(fn);
      }
      return 0;
    },
    clearTimeout: () => {},
  };
  const values = fuelCockpit(15);
  const { s, p } = await g3x(values, { external: true, globals: clock });
  const b = fuelBus();
  p.binder.bus = b.bus;
  const looks = (n) => {
    for (let i = 0; i < n; i++) {
      /** @type {() => void} */ (timers.shift())();
    }
  };
  looks(2);
  assert.deepEqual(b.published, [remaining(30)]);
  // The EFB app's set-up, or its Load.
  values["FUEL TANK LEFT MAIN QUANTITY"] = 12;
  values["FUEL TANK RIGHT MAIN QUANTITY"] = 12;
  looks(3);
  assert.deepEqual(b.published, [remaining(30), remaining(24)]);
  assert.deepEqual(totalizerLines(s), [
    "[SkyDemonConnect] G3X Touch fuel totalizer set to 30.0 gal: the usable fuel on board, as it starts at none",
    "[SkyDemonConnect] G3X Touch fuel totalizer set to 24.0 gal: the usable fuel on board changed on the ground",
  ]);

  // Not its second display, nor a G3000 GTC other than the left of the
  // MFD: their instrument's isn't the totalizer.
  timers.length = 0;
  await g3x(fuelCockpit(15), {
    external: true,
    secondary: true,
    globals: clock,
  });
  await g3000(fuelCockpit(15), { displayPaneControlIndex: 2 }, false, clock);
  assert.equal(timers.length, 0);
  // None of the three loads the routes, so none looks at the aircraft
  // for its block times: only an instrument that does, e.g. the G3000's
  // left GTC of the MFD.
  assert.equal(blockTimers.length, 0);
  await g3000(fuelCockpit(15), undefined, false, clock);
  assert.equal(blockTimers.length, 1);
});

test("the G3000's plugin runs in the left GTC of the MFD only, asking as the G3000", async () => {
  const { p } = await g3000({});
  assert.match(p.url, /\/route\?plugin=.*&client=g3000$/);
  assert.equal(p.version, "v2");
  // The GTC asks for these.
  assert.equal(p.onInit(), undefined);
  assert.equal(p.registerGtcViews(), undefined);
  assert.equal(p.getKnobStateOverrides(), null);
  assert.equal(p.getLabelBarHandlers(), null);
  assert.equal(p.onGtcInteractionEvent({}), false);

  const right = await g3000({}, { displayPaneControlIndex: 2 });
  assert.equal(right.p.url, undefined);
  assert.match(right.s.logged.log.join("\n"), /not run here.*G3000/);
});

test("the G3X Touch's plugin runs in its first display only, with its route loader", async () => {
  const { p } = await g3x({});
  assert.match(p.url, /&client=g3x$/);
  assert.equal(p.version, "v2");
  assert.equal(p.fms(), p.binder.fms.internalFms);

  const second = await g3x({}, { secondary: true });
  assert.equal(second.p.url, undefined);
  const none = await g3x({}, { noLoader: true });
  assert.equal(none.p.url, undefined);
  assert.match(none.s.logged.error.join("\n"), /no route loader in the G3X/);
});

test("loadNow: the G3000 gets our user waypoints in its scope, and the altitudes", async () => {
  const { s, p, fms, loader } = await g3000(AT_START);
  p.lastId = "r";
  await p.loadNow(ROUTE, true);
  assert.equal(s.screen.textContent, "SkyDemonConnect: EDAA-EDBB loaded");
  assert.deepEqual(fms.users, ["USDG3K VRP01"]);
  assert.equal(loader.loaders[0].fms, fms);
  assert.deepEqual(plain(loader.loaders[0].options), {
    allowRnpArApproaches: false,
  });
  assert.deepEqual(
    loader.routes[0].enroute.map((l) => l.fixIcao.v1),
    ["USDG3K VRP01"],
  );
  assert.deepEqual(fms.constraints, [[1, 0, 3000]]);
});

test("loadNow: the G3X Touch's loader gets its G3XFms, the route no altitudes", async () => {
  const { s, p, fms, g3xFms, loader } = await g3x(AT_START);
  p.lastId = "r";
  await p.loadNow(ROUTE, true);
  assert.equal(s.screen.textContent, "SkyDemonConnect: EDAA-EDBB loaded");
  assert.deepEqual(fms.users, ["USDG3X VRP01"]);
  assert.equal(loader.loaders[0].fms, g3xFms);
  assert.deepEqual(fms.legs.length, 1);
  assert.deepEqual(fms.constraints, []);
});

test("loadNow: a refused route names the avionics, and fits a line", async () => {
  for (const [avionics, make] of [
    ["G3000", () => g3000(AT_START, {}, true)],
    ["G3X Touch", () => g3x(AT_START, { refuse: true })],
  ]) {
    const { s, p } = await make();
    p.lastId = "r";
    await p.loadNow(ROUTE, true);
    const text =
      "SkyDemonConnect: EDAA-EDBB not loaded (" +
      avionics +
      " refused it), trying again";
    assert.equal(s.screen.textContent, text);
    assert.ok(text.length <= 75, text);
  }
});

test("ask: the GTC's dialog asks once, the latest route's answer loads", async () => {
  const { p, dialog } = await g3000({});
  const loaded = [];
  p.load = (route) => loaded.push(route.id);
  p.ask({ id: "a", name: "A" });
  p.ask({ id: "b", name: "B" });
  // Opened once: the second question asks in the same dialog.
  assert.deepEqual(dialog.opened, [["MessageDialog1"]]);
  assert.deepEqual(plain(dialog.requests[1]), {
    message: "Load the SkyDemon route B?\nIt replaces the active flight plan.",
    showRejectButton: true,
    acceptButtonLabel: "LOAD",
    rejectButtonLabel: "KEEP",
  });
  dialog.answer(true);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(loaded, ["b"]);
  assert.equal(p.pending, null);

  // Answered, it opens anew; KEEP loads nothing.
  p.ask({ id: "c", name: "C" });
  assert.equal(dialog.opened.length, 2);
  dialog.answer(false);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(loaded, ["b"]);
  assert.equal(p.pending, null);
});

test("ask: a question the avionics can't ask leaves nothing pending", async () => {
  const { p } = await g3000({});
  p.avionics.ask = () => {
    throw new Error("no GTC");
  };
  assert.throws(() => p.ask({ id: "a", name: "A" }), /no GTC/);
  assert.equal(p.pending, null);
});

test("ask: a dialog whose request fails later is asked again, unless asked anew meanwhile", async () => {
  const { s, p, dialog } = await g3000({});
  const loaded = [];
  p.load = (route) => loaded.push(route.id);
  dialog.entry.ref.request = () =>
    Promise.reject(new TypeError("x is undefined"));
  p.lastId = "a";
  p.ask({ id: "a", name: "A", savedAt: 1 });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(
    s.screen.textContent,
    "SkyDemonConnect: A not offered (G3000 error), trying again",
  );
  assert.equal(p.pending, null);
  // Asked again at the next poll, not failed to load.
  assert.equal(p.isNew({ id: "a", name: "A", savedAt: 1 }), true);
  assert.doesNotMatch(p.pollUrl(), /&failed=/);
  assert.deepEqual(loaded, []);

  // A question replaced meanwhile fails nothing.
  s.screen.textContent = "";
  dialog.isOpen = false;
  let reject;
  dialog.entry.ref.request = () =>
    new Promise((_, r) => {
      reject = r;
    });
  p.lastId = "b";
  p.ask({ id: "b", name: "B", savedAt: 1 });
  const first = reject;
  p.ask({ id: "c", name: "C", savedAt: 1 });
  first(new Error("replaced"));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(s.screen.textContent, "");
  assert.equal(p.pending.id, "c");
});

test("ask: the G3X Touch asks in its MFD's overlay", async () => {
  const { p, dialog } = await g3x({});
  const loaded = [];
  p.load = (route) => loaded.push(route.id);
  p.ask({ id: "a", name: "A" });
  assert.deepEqual(dialog.opened, [["Overlay", "MessageDialog1"]]);
  dialog.answer(true);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(loaded, ["a"]);
});

test("dialogAsker: a dialog that doesn't open throws, busy where the avionics' own question holds it, and opens anew next time", async () => {
  const { dialogAsker } = scope();
  const dialog = messageDialog();
  dialog.isOpen = true;
  const ask = dialogAsker(dialog.open);
  assert.throws(
    () => ask("?"),
    (e) => e.busy === true && /a question of its own/.test(e.message),
  );
  dialog.isOpen = false;
  const answer = ask("?");
  assert.equal(dialog.opened.length, 1);
  dialog.answer(true);
  assert.equal(await answer, true);

  // A request that throws, as of a dead dialog, frees it too.
  let opens = 0;
  const dead = dialogAsker(() => {
    opens++;
    return {
      ref: {
        request: () => {
          throw new Error("dead");
        },
      },
    };
  });
  assert.throws(() => dead("?"), /dead/);
  assert.throws(() => dead("?"), /dead/);
  assert.equal(opens, 2);
});

test("dialogAsker: another error of its open is taken as busy DIALOG_TRIES times in a row, then thrown as it is", async () => {
  const { dialogAsker, DIALOG_TRIES } = scope();
  assert.equal(DIALOG_TRIES, 5);
  const dialog = messageDialog();
  const ask = dialogAsker(dialog.open);
  // Worded otherwise, e.g. after an update of the avionics.
  dialog.isOpen = true;
  dialog.held = new Error("the popup is in use");
  const busy = (e) =>
    e.busy === true &&
    e.why === "the popup is in use" &&
    /a question of its own/.test(e.message);
  for (let i = 0; i < DIALOG_TRIES; i++) {
    assert.throws(() => ask("?"), busy);
  }
  assert.throws(
    () => ask("?"),
    (e) => e === dialog.held && e.busy === undefined,
  );
  // Said already open, it is still busy, also past the bound.
  dialog.held = null;
  assert.throws(
    () => ask("?"),
    (e) => e.busy === true && e.why === "",
  );
  // An open that works starts the count anew.
  dialog.isOpen = false;
  const answer = ask("?");
  dialog.answer(true);
  assert.equal(await answer, true);
  dialog.isOpen = true;
  dialog.held = new Error("the popup is in use");
  assert.throws(() => ask("?"), busy);
});

test("dialogAsker: the count of another error starts anew for each route as saved, and with a close", () => {
  const { dialogAsker, DIALOG_TRIES } = scope();
  const dialog = messageDialog();
  const ask = dialogAsker(dialog.open);
  dialog.isOpen = true;
  dialog.held = new Error("the popup is in use");
  const busy = (e) => e.busy === true;
  const given = (e) => e === dialog.held;
  for (let i = 0; i < DIALOG_TRIES; i++) {
    assert.throws(() => ask("?", "a@1"), busy);
  }
  assert.throws(() => ask("?", "a@1"), given);
  // Tried again as failed: at once.
  assert.throws(() => ask("?", "a@1"), given);
  // Saved again, or a newer route: tried as often again.
  for (let i = 0; i < DIALOG_TRIES; i++) {
    assert.throws(() => ask("?", "a@2"), busy);
  }
  assert.throws(() => ask("?", "a@2"), given);
  // A new flight closes what is open: tried as often again too.
  ask.close();
  for (let i = 0; i < DIALOG_TRIES; i++) {
    assert.throws(() => ask("?", "a@2"), busy);
  }
  assert.throws(() => ask("?", "a@2"), given);
});

test("dialogAsker: without the avionics' open, each question fails at once", () => {
  const { dialogAsker, avionicsOf } = scope();
  const ask = dialogAsker(null);
  assert.throws(
    () => ask("?", "a@1"),
    (e) => e.busy === undefined && /no dialog to ask in/.test(e.message),
  );
  const gtc = avionicsOf({
    fms: {},
    gtcService: { hasMfdMode: true, displayPaneControlIndex: 1 },
  });
  assert.throws(() => gtc.ask("?", "a@1"), /no dialog to ask in/);
  const touch = avionicsOf({ fms: { internalFms: {} }, uiService: {} });
  assert.throws(() => touch.ask("?", "a@1"), /no dialog to ask in/);
});

// In the air, away from any route's start.
const IN_AIR = {
  "SIM ON GROUND": 0,
  "PLANE LATITUDE": 51,
  "PLANE LONGITUDE": 9,
};

/**
 * Has p, of g3000 or g3x whose fetch is net's, poll SkyDemonConnect,
 * which answers with route: the request's URL.
 */
async function pollWith(p, route, net) {
  net.fetch = (url) => {
    net.urls.push(url);
    return Promise.resolve({
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: () => Promise.resolve(JSON.stringify(route)),
    });
  };
  await p.pollOnce();
  await new Promise((resolve) => setImmediate(resolve));
  return net.urls[net.urls.length - 1];
}

test("ask: a G3000 without a dialog the plugin knows can't ask at all: the route fails, for the EFB app to send", async () => {
  const net = { urls: [] };
  const { s, p } = await g3000(IN_AIR, {}, false, {
    fetch: (url) => net.fetch(url),
  });
  p.askFrom = 0;
  p.avionics.ask = Object.assign(s.dialogAsker(null), { close: () => 0 });
  const route = Object.assign({}, ROUTE, { savedAt: p.startedAt + 1 });
  await pollWith(p, route, net);
  await pollWith(p, route, net);
  assert.equal(
    s.logged.error.at(-1),
    "[SkyDemonConnect] EDAA-EDBB not offered: tap Send to avionics in the EFB",
  );
  assert.match(await pollWith(p, route, net), /&failed=r&/);
});

for (const [name, make] of [
  ["G3000", (values, fetch) => g3000(values, {}, false, { fetch })],
  ["G3X Touch", (values, fetch) => g3x(values, { globals: { fetch } })],
]) {
  test(
    "ask: the " +
      name +
      "'s own question open in the dialog, ours waits until it is closed, failing nothing",
    async () => {
      const net = { urls: [] };
      const { s, p, dialog } = await make(IN_AIR, (url) => net.fetch(url));
      p.askFrom = 0;
      // Saved during the flight.
      const route = Object.assign({}, ROUTE, { savedAt: p.startedAt + 1 });
      dialog.isOpen = true;
      for (let i = 0; i < 3; i++) {
        const url = await pollWith(p, route, net);
        assert.doesNotMatch(url, /&failed=/);
      }
      assert.equal(p.failedSave, null);
      assert.deepEqual(dialog.opened, []);
      assert.doesNotMatch(s.screen.textContent, /not offered/);
      const deferred = s.logged.log.filter((l) =>
        l.includes(": not asked yet, the " + name + " asks a question"),
      );
      assert.equal(deferred.length, 1, s.logged.log.join("\n"));
      assert.ok(!s.logged.log.some((l) => l.includes(": asked about")));
      assert.deepEqual(s.logged.error, []);
      // Closed: asked with the next answer.
      dialog.isOpen = false;
      await pollWith(p, route, net);
      assert.equal(dialog.opened.length, 1);
      assert.match(
        dialog.requests[0].message,
        /^Load the SkyDemon route EDAA-EDBB\?/,
      );
      assert.ok(s.logged.log.some((l) => l.includes("EDAA-EDBB: asked about")));
    },
  );

  test(
    "ask: the " +
      name +
      "'s own question open in a dialog that says so otherwise, ours is tried again, and asked once it is closed",
    async () => {
      const net = { urls: [] };
      const { s, p, dialog } = await make(IN_AIR, (url) => net.fetch(url));
      p.askFrom = 0;
      // Saved during the flight.
      const route = Object.assign({}, ROUTE, { savedAt: p.startedAt + 1 });
      dialog.isOpen = true;
      dialog.held = new Error("the view is in use");
      for (let i = 0; i < s.DIALOG_TRIES; i++) {
        const url = await pollWith(p, route, net);
        assert.doesNotMatch(url, /&failed=/);
      }
      assert.equal(p.failedSave, null);
      assert.deepEqual(s.logged.error, []);
      assert.doesNotMatch(s.screen.textContent, /not offered/);
      const deferred = s.logged.log.filter((l) =>
        l.includes(": not asked yet"),
      );
      assert.equal(deferred.length, 1, deferred.join("\n"));
      assert.ok(
        deferred[0].startsWith(
          "[SkyDemonConnect] EDAA-EDBB: not asked yet, the " +
            name +
            "'s dialog didn't open (the view is in use), tried again, ",
        ),
        deferred[0],
      );
      // Closed: asked with the next answer.
      dialog.isOpen = false;
      await pollWith(p, route, net);
      assert.equal(dialog.opened.length, 1);
      assert.ok(s.logged.log.some((l) => l.includes("EDAA-EDBB: asked about")));
      assert.deepEqual(s.logged.error, []);
    },
  );

  test(
    "ask: the " +
      name +
      "'s dialog failing otherwise as a poll asks is tried again DIALOG_TRIES times, then once more, then every ASK_RETRY_MS, never failing the route",
    async () => {
      const net = { urls: [] };
      const { s, p, dialog } = await make(IN_AIR, (url) => net.fetch(url));
      p.askFrom = 0;
      // Saved during the flight.
      const route = Object.assign({}, ROUTE, { savedAt: p.startedAt + 1 });
      dialog.broken = new TypeError("x is undefined");
      const not =
        "[SkyDemonConnect] EDAA-EDBB not offered (" + name + " error)";
      for (let i = 0; i < s.DIALOG_TRIES; i++) {
        await pollWith(p, route, net);
      }
      assert.deepEqual(s.logged.error, []);
      assert.equal(p.failedSave, null);
      await pollWith(p, route, net);
      assert.deepEqual(s.logged.error, [
        "[SkyDemonConnect] x is undefined",
        not + ", trying again",
      ]);
      await pollWith(p, route, net);
      const again = ["[SkyDemonConnect] x is undefined", not + ", again"];
      assert.deepEqual(s.logged.error.slice(2), again);
      // Not before it is due.
      await pollWith(p, route, net);
      assert.deepEqual(s.logged.error.slice(2), again);
      assert.ok(p.askFailed.at > Date.now() + s.ASK_RETRY_MS - 5000);
      p.askFailed.at = Date.now();
      await pollWith(p, route, net);
      assert.equal(s.logged.error.length, 6);
      // The route didn't fail to load: the EFB app isn't to send it.
      assert.equal(p.failedSave, null);
      assert.doesNotMatch(await pollWith(p, route, net), /&failed=/);
      assert.equal(p.deferred, null);
      // It opens again: asked, answered with KEEP, done.
      dialog.broken = null;
      p.askFailed.at = Date.now();
      await pollWith(p, route, net);
      assert.equal(dialog.opened.length, 1);
      dialog.answer(false);
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(p.askFailed, null);
      await pollWith(p, route, net);
      assert.equal(dialog.opened.length, 1);
    },
  );

  test(
    "loadNow: at the start over another plan, the " +
      name +
      "'s own question open, the load asks once it is closed, failing nothing",
    async () => {
      const { s, p, fms, dialog } = await make(AT_START);
      // A flight plan typed in.
      fms.legs.push({ leg: { type: 1, fixIcao: "WED    XYZ  " } });
      p.ownPlan = "";
      dialog.isOpen = true;
      p.lastId = "r";
      await p.loadNow(ROUTE, true);
      assert.deepEqual(dialog.opened, []);
      assert.equal(p.failedSave, null);
      assert.doesNotMatch(s.screen.textContent, /not loaded/);
      assert.equal(p.deferred, "r");
      assert.equal(p.askNext, "r");
      assert.equal(p.lastId, null);
      assert.ok(
        s.logged.log.some((l) =>
          l.includes(
            "EDAA-EDBB: not asked yet, the " + name + " asks a question",
          ),
        ),
      );
      // Closed: the next answer's offer asks, as the load would have.
      dialog.isOpen = false;
      assert.equal(p.isNew(ROUTE), true);
      p.lastId = "r";
      await p.offer(ROUTE, false);
      assert.equal(dialog.opened.length, 1);
      assert.ok(
        s.logged.log.some((l) =>
          l.includes(
            "EDAA-EDBB: asked about, the " + name + "'s question closed",
          ),
        ),
      );
    },
  );
}

test("syncedBatches: another instrument's open batch of the primary plan", () => {
  const { syncedBatches } = scope();
  const fms = garminFms();
  const busy = syncedBatches(fms);
  const opened = fms.handlers.fplBatchOpened;
  const closed = fms.handlers.fplBatchClosed;
  opened({ isSynced: false, planIndex: 0, batch: { uuid: "own" } });
  opened({ isSynced: true, planIndex: 1, batch: { uuid: "other plan" } });
  assert.equal(busy(), false);
  opened({ isSynced: true, planIndex: 0, batch: { uuid: "a" } });
  assert.equal(busy(), true);
  closed({ isSynced: true, planIndex: 0, batch: { uuid: "a" } });
  assert.equal(busy(), false);
  assert.equal(syncedBatches({})(), false);
});

test("idle: also waits while busy, and the G3000's loads wait for its MFD", async () => {
  const s = scope(
    {},
    {
      setTimeout: (fn) => setImmediate(fn),
      clearTimeout: () => {},
    },
  );
  const fms = garminFms();
  let asked = 0;
  await s.idle(fms, () => ++asked < 3);
  assert.equal(asked, 3);

  const gtc = await g3000({});
  gtc.fms.handlers.fplBatchOpened({
    isSynced: true,
    planIndex: 0,
    batch: { uuid: "a" },
  });
  assert.equal(gtc.p.busy(), true);
  const display = await g3x({});
  assert.equal(display.p.busy(), false);
});

test("a G3X Touch with an external navigator leaves the routes to the EFB app", async () => {
  const { avionicsOf } = scope();
  const external = avionicsOf({
    uiService: {},
    fms: { internalFms: { isPrimary: true } },
    config: { fms: { externalFplSourceCount: 2 } },
  });
  assert.equal(external.name, "G3X Touch");
  assert.equal(external.here, false);

  const { p, s } = await g3x({}, { external: true });
  assert.equal(p.url, undefined);
  assert.match(s.logged.log.join("\n"), /not run here: .*another navigator/);
});

test("avionicsOf: a binder of none of them is none, the plugin not run", () => {
  const { avionicsOf } = scope();
  const views = { open: () => null };
  for (const binder of [
    undefined,
    {},
    { fms: {} },
    // A UI without the G3X Touch's FMS, also with views.
    { uiService: {} },
    { uiService: {}, fms: {} },
    { uiService: {}, fms: {}, viewService: views },
    // A GTC or display whose service an update renamed.
    { fms: {}, gtcService2: {} },
    { fms: { internalFms: { isPrimary: true } }, uiService2: {} },
    // Views that open nothing.
    { fms: {}, viewService: {} },
  ]) {
    assert.equal(avionicsOf(binder), null, JSON.stringify(binder));
  }

  const s = scope();
  const p = new s.SkyDemonConnectRoutePlugin({ fms: garminFms() });
  p.onInstalled();
  assert.equal(p.url, undefined);
  assert.match(
    s.logged.error.join("\n"),
    /avionics not known, plugin not run: the EFB app sends the routes/,
  );
});

test("avionicsOf: a G3X Touch whose config doesn't tell its navigators leaves the routes to the EFB app", () => {
  const { avionicsOf } = scope();
  for (const config of [undefined, {}, { fms: {} }]) {
    const display = avionicsOf({
      uiService: {},
      fms: { internalFms: { isPrimary: true } },
      config,
    });
    assert.equal(display.name, "G3X Touch");
    assert.equal(display.here, false);
    assert.match(display.why, /doesn't tell .* another navigator/);
  }
});

test("a G3000 without the Garmin route loader doesn't run", async () => {
  const { p, s } = await g3000({}, {}, false, { garminsdk: {} });
  assert.equal(p.url, undefined);
  assert.match(s.logged.error.join("\n"), /no route loader in the G3000/);
});

test("dialogAsker: closed is told from KEEP, as which the plugin takes it, and answered without LOAD is KEEP", async () => {
  const { dialogAsker } = scope();
  const dialog = messageDialog();
  const ask = dialogAsker(dialog.open);
  const closed = ask("?");
  const resolve = dialog.resolve;
  dialog.resolve = null;
  dialog.isOpen = false;
  resolve({ wasCancelled: true });
  assert.equal(await closed, null);
  const none = ask("?");
  dialog.answer(undefined);
  assert.equal(await none, false);

  // In the plugin: the latest question closed loads nothing.
  const { p, dialog: gtcDialog } = await g3000({});
  const loaded = [];
  p.load = (route) => loaded.push(route.id);
  p.ask({ id: "a", name: "A" });
  const close = gtcDialog.resolve;
  gtcDialog.resolve = null;
  close({ wasCancelled: true });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(loaded, []);
  assert.equal(p.pending, null);
});

test("a flight left closes the G3000's and the G3X Touch's question, the GTC's where shown, as KEEP: the next opens anew", async () => {
  let active = null;
  let backs = 0;
  const gtc = {
    activeView: { get: () => active },
    goBack: () => {
      backs++;
      active = null;
      const resolve = dialog.resolve;
      dialog.resolve = null;
      dialog.isOpen = false;
      resolve({ wasCancelled: true });
    },
  };
  const { p, s, dialog } = await g3000({}, gtc);
  const loaded = [];
  p.load = (route) => loaded.push(route.id);
  // Not shown, e.g. another page over it: it stays.
  p.ask({ id: "a", name: "A" });
  p.leaveFlight();
  assert.equal(backs, 0);
  assert.equal(dialog.isOpen, true);
  // Shown: closed.
  active = dialog.entry;
  p.ask({ id: "b", name: "B" });
  p.leaveFlight();
  await new Promise((r) => setImmediate(r));
  assert.equal(backs, 1);
  assert.deepEqual(loaded, []);
  assert.ok(
    s.logged.log.includes(
      "[SkyDemonConnect] the question of the flight before closed",
    ),
  );
  p.ask({ id: "c", name: "C" });
  assert.equal(dialog.opened.length, 2);

  // The G3X Touch's, by its UI service, which finds it by its view.
  const t = await g3x({});
  /** @type {((popup: any) => boolean)[]} */
  const filters = [];
  t.p.binder.uiService.closeMfdPopup = (filter) => {
    filters.push(filter);
    const resolve = t.dialog.resolve;
    t.dialog.resolve = null;
    t.dialog.isOpen = false;
    resolve({ wasCancelled: true });
    return true;
  };
  t.p.load = (route) => loaded.push(route.id);
  t.p.ask({ id: "d", name: "D" });
  t.p.leaveFlight();
  await new Promise((r) => setImmediate(r));
  assert.equal(filters.length, 1);
  assert.equal(filters[0]({ ref: t.dialog.entry.ref }), true);
  assert.equal(filters[0]({ ref: {} }), false);
  assert.deepEqual(loaded, []);
  // None open: nothing closed.
  t.p.leaveFlight();
  assert.equal(filters.length, 1);
});

// Whole power cycles are in ../simtest/power.test.js.
for (const [name, make] of [
  ["G3000", (values, fetch) => g3000(values, {}, false, { fetch })],
  ["G3X Touch", (values, fetch) => g3x(values, { globals: { fetch } })],
]) {
  /**
   * The avionics with the route loaded at its start, and power(on), which
   * switches theirs: a cached topic, first told as the plugin asks.
   */
  const atStartLoaded = async () => {
    const net = { urls: [] };
    const made = await make(Object.assign({}, AT_START), (url) =>
      net.fetch(url),
    );
    const { p, fms, loader } = made;
    p.askFrom = 0;
    const b = fuelBus();
    p.binder.bus = b.bus;
    let was;
    const power = (on) => {
      b.emit("avionics_global_power", { previous: was, current: on });
      was = on;
    };
    power(true);
    const poll = async (route = ROUTE) => {
      const url = await pollWith(p, route, net);
      await p.loads;
      return url;
    };
    await poll();
    assert.equal(loader.routes.length, 1);
    assert.equal(fms.legs.length, 1);
    return Object.assign(made, { net, power, poll });
  };

  test(
    "power: the " +
      name +
      "'s flight plan emptied with its power loads again once at the route's start, also a moment later",
    async () => {
      const { s, p, net, fms, loader, power, poll } = await atStartLoaded();
      power(false);
      // Not emptied yet.
      await poll();
      assert.equal(loader.routes.length, 1);
      fms.legs.length = 0;
      await poll();
      assert.equal(loader.routes.length, 2);
      assert.equal(fms.legs.length, 1);
      for (let i = 0; i < 3; i++) {
        assert.match(await poll(), /&routeState=loaded&/);
      }
      power(true);
      await poll();
      assert.equal(loader.routes.length, 2);
      // Nor twice where the load takes longer than an answer.
      power(false);
      fms.legs.length = 0;
      const load = loader.Loader.prototype.loadRoute;
      let go = () => {};
      loader.Loader.prototype.loadRoute = async function (r) {
        await new Promise((resolve) => (go = resolve));
        return load.call(this, r);
      };
      await pollWith(p, ROUTE, net);
      await pollWith(p, ROUTE, net);
      await pollWith(p, ROUTE, net);
      loader.Loader.prototype.loadRoute = load;
      go();
      await p.loads;
      await poll();
      assert.equal(loader.routes.length, 3);
      power(true);
      await poll();
      // One the pilot deletes with the power on isn't loaded again.
      fms.legs.length = 0;
      for (let i = 0; i < 3; i++) {
        await poll();
      }
      power(false);
      await poll();
      assert.equal(loader.routes.length, 3);
      assert.deepEqual(s.logged.error, []);
    },
  );

  test(
    "power: a moment without power that leaves the " +
      name +
      "'s flight plan has nothing loaded again, nor the pilot's deleting it later",
    async () => {
      const { fms, loader, power, poll } = await atStartLoaded();
      power(false);
      power(true);
      await poll();
      fms.legs.length = 0;
      await poll();
      await poll();
      assert.equal(loader.routes.length, 1);
    },
  );

  test(
    "power: a route the " +
      name +
      " refused for good isn't tried again as its flight plan is emptied",
    async () => {
      const { p, fms, loader, power, poll } = await atStartLoaded();
      p.failedSave = Object.assign(
        { id: "r", savedAt: 1, key: "r@1" },
        { loadFailed: true, why: "x" },
      );
      p.tells(ROUTE, "failed", "x");
      power(false);
      fms.legs.length = 0;
      assert.match(await poll(), /&routeState=failed&/);
      assert.match(await poll(), /&routeState=failed&/);
      assert.equal(loader.routes.length, 1);
    },
  );
}

test("power: the G3X Touch's question closed by its startup page is asked again, one the pilot closes is KEEP", async () => {
  const net = { urls: [] };
  const { p, dialog } = await g3x(IN_AIR, {
    globals: { fetch: (url) => net.fetch(url) },
  });
  p.askFrom = 0;
  let starting = false;
  p.binder.uiService.isInStartupPhase = { get: () => starting };
  const route = Object.assign({}, ROUTE, { savedAt: p.startedAt + 1 });
  const close = async () => {
    const resolve = dialog.resolve;
    dialog.resolve = null;
    dialog.isOpen = false;
    resolve({ wasCancelled: true });
    await new Promise((done) => setImmediate(done));
  };
  await pollWith(p, route, net);
  assert.equal(dialog.requests.length, 1);
  // As the display goes off, whatever the power of the others.
  starting = true;
  await close();
  assert.match(await pollWith(p, route, net), /&routeState=asked&/);
  assert.equal(dialog.requests.length, 2);
  // As the pilot leaves the startup page.
  starting = false;
  await close();
  await pollWith(p, route, net);
  assert.equal(dialog.requests.length, 3);
  assert.equal(p.declined, null);
  // By the pilot.
  await close();
  await pollWith(p, route, net);
  assert.match(await pollWith(p, route, net), /&routeState=kept&/);
  assert.equal(dialog.requests.length, 3);
});

test("dialogAsker: a question replaced keeps the dialog open for the next", async () => {
  const { dialogAsker } = scope();
  const dialog = messageDialog();
  const ask = dialogAsker(dialog.open);
  const a = ask("A");
  ask("B");
  // A's end, as B replaced it, doesn't free the dialog B still holds.
  assert.equal(await a, null);
  ask("C");
  assert.equal(dialog.opened.length, 1);
  assert.deepEqual(
    dialog.requests.map((r) => r.message),
    ["A", "B", "C"],
  );
});

test("ask: a GTC changed to another control mode asks in that mode's stack", async () => {
  let mode = "MFD";
  const dialogs = new Map();
  const opened = [];
  const gtc = {
    activeControlMode: { get: () => mode },
    selectedDisplayPane: { get: () => 1 },
    openPopup: (key) => {
      opened.push(mode);
      if (!dialogs.has(mode)) {
        dialogs.set(mode, messageDialog());
      }
      return dialogs.get(mode).open(key);
    },
  };
  const { p } = await g3000({}, gtc);
  const loaded = [];
  p.load = (route) => loaded.push(route.id);
  p.ask({ id: "a", name: "A" });
  mode = "PFD";
  p.ask({ id: "b", name: "B" });
  assert.deepEqual(opened, ["MFD", "PFD"]);
  // The MFD mode's question is the one before: it loads nothing more.
  dialogs.get("MFD").answer(true);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(loaded, []);
  dialogs.get("PFD").answer(true);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(loaded, ["b"]);
  // Back in the MFD mode its dialog is closed: it opens anew there.
  mode = "MFD";
  p.ask({ id: "c", name: "C" });
  assert.deepEqual(opened, ["MFD", "PFD", "MFD"]);
});

test("syncedBatches: ended by the plan deleted, after 60 s, and by clear", () => {
  const clock = { now: 0 };
  const { syncedBatches } = scope({}, { Date: { now: () => clock.now } });
  const fms = garminFms();
  const busy = syncedBatches(fms);
  const open = (uuid) =>
    fms.handlers.fplBatchOpened({
      isSynced: true,
      planIndex: 0,
      batch: { uuid },
    });
  open("a");
  fms.handlers.fplDeleted({ planIndex: 1 });
  assert.equal(busy(), true);
  fms.handlers.fplDeleted({ planIndex: 0 });
  assert.equal(busy(), false);

  open("b");
  clock.now = 60000;
  assert.equal(busy(), true);
  clock.now = 60001;
  assert.equal(busy(), false);

  open("c");
  busy.clear();
  assert.equal(busy(), false);
});

test("a new flight ends the batches the G3000's MFD left open", async () => {
  const { p, fms } = await g3000({});
  fms.handlers.fplBatchOpened({
    isSynced: true,
    planIndex: 0,
    batch: { uuid: "a" },
  });
  assert.equal(p.busy(), true);
  p.newFlight();
  assert.equal(p.busy(), false);
});

test("ask: without the GTC's desiredDisplayPane, e.g. after an update, the questions while no pane is selected share one dialog, without an error at each poll", async () => {
  const net = { urls: [] };
  const dialog = messageDialog();
  const opened = [];
  const gtc = Object.assign({}, GTC_HOOKS, {
    selectedDisplayPane: { get: () => -1 },
    desiredDisplayPane: undefined,
    openPopup: (key) => {
      opened.push(key);
      return dialog.open(key);
    },
  });
  const { s, p } = await g3000(IN_AIR, gtc, false, {
    fetch: (url) => net.fetch(url),
  });
  p.askFrom = 0;
  // Three routes saved during the flight, one after the other.
  for (const id of ["a", "b", "c"]) {
    const route = Object.assign({}, ROUTE, { id, savedAt: p.startedAt + 1 });
    await pollWith(p, route, net);
  }
  assert.deepEqual(opened, ["MessageDialog1"]);
  assert.equal(dialog.requests.length, 3);
  assert.deepEqual(s.logged.error, []);
  assert.deepEqual(hooks(s), [
    "[SkyDemonConnect] G3000 hooks: dialog open (openPopup), dialog close" +
      " (goBack), control mode (activeControlMode), pane selected" +
      " (selectedDisplayPane): found; pane wanted (desiredDisplayPane): not" +
      " found, with no pane selected, one dialog for both panes",
  ]);
});

test("ask: the GTC's MFD mode has a dialog for each pane, the one wanted while none is selected", async () => {
  let selected = 1;
  let desired = 1;
  const dialogs = new Map();
  const opened = [];
  const gtc = {
    activeControlMode: { get: () => "MFD" },
    selectedDisplayPane: { get: () => selected },
    desiredDisplayPane: { get: () => desired },
    openPopup: (key) => {
      opened.push(desired);
      if (!dialogs.has(desired)) {
        dialogs.set(desired, messageDialog());
      }
      return dialogs.get(desired).open(key);
    },
  };
  const { p } = await g3000({}, gtc);
  p.load = () => {};
  p.ask({ id: "a", name: "A" });
  selected = desired = 2;
  p.ask({ id: "b", name: "B" });
  assert.deepEqual(opened, [1, 2]);
  // No pane selected, e.g. with the GTC asleep: the pane it still controls.
  selected = -1;
  p.ask({ id: "c", name: "C" });
  assert.deepEqual(opened, [1, 2]);
  assert.equal(dialogs.get(2).requests.length, 2);
});
