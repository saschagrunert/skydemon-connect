/**
 * The scenarios of the simulation's second tier: flights against the
 * real route server and flight tracker of SkyDemonConnect, see
 * sim_test.go, for what only they can show: which route of a plan of
 * several is handed out when, also after SkyDemonConnect started again,
 * which file's route is the newest, and what its answers tell of the
 * sim's flights and of the route plugin. Each is a function of the
 * session's world, by its name, flown in an aircraft with a G1000 unless
 * it says otherwise, see withoutRoutePlugin.
 */
"use strict";

const assert = require("node:assert/strict");
const { EDAA, EDBB, EDCC, airport, route } = require("./places.js");
const { along, GAME_STATES } = require("./sim.js");

// A plan of three flights in one file, as SkyDemon saves it: from EDAA
// to EDBB, back to EDAA, and on to EDCC.
const TOUR = [route(EDAA, EDBB), route(EDBB, EDAA), route(EDAA, EDCC)];

// One of two flights, neither from EDAA, where the sessions start.
const AWAY = [route(EDBB, EDCC), route(EDCC, EDBB)];

// What SkyDemonConnect logs as it hands out the next route of the plan,
// the aircraft stopped where it starts.
const NEXT = (n) =>
  "route " +
  n +
  " of 3 of Tour.flightplan, as the aircraft is on the ground at its start";

// What the MFD tells of a cockpit set up for a route, by its first leg's
// magnetic course, e.g. "259": from EDBB to EDAA it is 262° true, from
// EDAA to EDCC 351°, from EDBB to EDCC 306°, from EDCC to EDBB 125° and
// from EDAA to EDBB 081°, with a variation of 3° east.
const SET_UP = (course) =>
  new RegExp(
    "^SkyDemonConnect: Cockpit set: ALT 3000, HDG/CRS " + course + "\\b",
  );

/**
 * scenario, flown in an aircraft without a route plugin, where the EFB
 * app sends the routes: the others fly one with a G1000.
 */
function withoutRoutePlugin(scenario) {
  return Object.assign(scenario, { options: { avionics: null } });
}

/**
 * Flies the plan's first route, from the cold and dark aircraft at EDAA
 * to the stand at EDBB, and stops the engine there.
 */
async function flyFirst({ pilot, skyDemon }) {
  skyDemon.save(TOUR, { file: "Tour", ago: 3600 });
  await pilot.prepare();
  await pilot.depart(EDBB);
  await pilot.arrive(EDBB);
  await pilot.shutDown();
}

/**
 * Flies the plan's first route and picks its second, the way back, a few
 * minutes after the takeoff, which isn't loaded.
 */
async function pickedTheWayBack(world) {
  const { pilot, skyDemon, skyDemonConnect, cockpit } = world;
  skyDemon.save(TOUR.slice(0, 2), { file: "Two", ago: 3600 });
  await pilot.prepare();
  pilot.set({ "COM STANDBY FREQUENCY:1": 126.05 });
  await pilot.depart(EDBB);
  await pilot.flyTo(along(EDAA, 90, 4));
  skyDemonConnect.pick(2);
  await pilot.flyTo(along(EDAA, 90, 6));
  if (world.avionics) {
    pilot.answer("KEEP");
  }
  assert.equal(cockpit.read("COM STANDBY FREQUENCY:1"), 126.05);
  await pilot.arrive(EDBB);
  assert.equal(cockpit.read("COM STANDBY FREQUENCY:1"), 122.5);
  // Summed up as the flight out, flown to its end.
  const flown = world.efb.flown();
  assert.ok(flown.planned);
  assert.equal(flown.route.points.at(-1).lon, EDBB.lon);
}

/**
 * Sets up the cockpit for a route without fuel, and with a pilot of kg, 0
 * for a weight and balance nobody filled in in SkyDemon, which saves it as
 * 0 throughout: the aircraft keeps its own of what isn't planned, and the
 * page says so, by said.
 */
async function unfilled({ pilot, skyDemon, efb, cockpit }, kg, said) {
  const page = efb.open();
  const litres = cockpit.fuelLitres();
  const pilotKg = () =>
    Math.round(cockpit.read("PAYLOAD STATION WEIGHT:1") / 2.20462);
  const own = pilotKg();
  assert.ok(litres > 0 && own > 0 && own !== kg);
  const loads = [
    { name: "Main Tank", fuel: true, amount: 0 },
    { name: "Pilot", fuel: false, amount: kg },
    { name: "Front Passenger", fuel: false, amount: 0 },
  ];
  skyDemon.save(route(EDAA, EDBB, { loads }), { ago: 3600 });
  await pilot.stand(30);
  pilot.powerOn();
  await pilot.stand(60);
  assert.match(page.said("statusBar"), /^Route loaded, cockpit set/);
  assert.equal(cockpit.fuelLitres(), litres);
  assert.equal(pilotKg(), kg || own);
  const not = page.said("setupNot");
  assert.equal(not, "Not set: " + said + " (none in the route)");
  return page;
}

/**
 * Flies the first of a file's two routes, with the page in the browser's
 * window too: once landed, the flight summed up, and the next route as
 * SkyDemonConnect hands it out, with what then happens as the engine
 * stops.
 */
async function nextOfTheFile(world) {
  const { pilot, skyDemon, efb, cockpit, avionics: g1000 } = world;
  const browser = browserOf(world);
  const page = efb.open();
  const of = (litres) => ({
    loads: [
      { name: "Fuel", fuel: true, amount: litres },
      { name: "Pilot", fuel: false, amount: 80 },
    ],
  });
  skyDemon.save([route(EDAA, EDBB, of(100)), route(EDBB, EDCC, of(120))], {
    file: "Two",
    ago: 3600,
  });
  await pilot.prepare();
  browser.open();
  await pilot.depart(EDBB);
  await pilot.flyTo(EDBB);
  await pilot.land();
  // Summed up, the next one not handed out yet.
  await pilot.taxi(5);
  assert.match(page.said("landed"), /^Landed at EDBB /);
  assert.ok(!page.shown("nextRouteCard"));
  await pilot.taxi(40);
  const card =
    /^Next: EDBB-EDCC \| Route 2 of 2 \| 18 NM \| · \| 120\.0 L planned, [\d.]+ L on board/;
  // Not the fuel: of an aircraft SkyDemonConnect doesn't have, its unit
  // isn't known.
  const all = "the engine: the cockpit and payload are then set";
  assert.match(page.said("nextRouteCard"), card);
  assert.ok(page.said("nextRouteCard").endsWith(all));
  // Its pilot log took over: where it landed, the pilot still calls.
  assert.equal(page.said("taxiIn"), "RADIO 122.500 | STBY 1");
  assert.doesNotMatch(page.said("statusBar"), /waiting until/);
  browser.shows(page);
  await pilot.park();
  assert.equal(page.said("taxiIn"), "RADIO 122.500 | STBY 1");
  await pilot.shutDown();
  assert.equal(page.said("taxiIn"), "");
  assert.match(page.said("nextRouteCard"), card);
  assert.match(page.said("nextRouteCard"), / L on board$/);
  assert.equal(Math.round(cockpit.fuelLitres()), 109);
  if (g1000) {
    assert.deepEqual(g1000.flightPlan(), ["EDBB", "VRP01", "EDCC"]);
  } else {
    assert.deepEqual(efb.sent, ["EDAA VRP01 EDBB", "EDBB VRP01 EDCC"]);
  }
  browser.shows(page);
  pilot.startEngine();
  await pilot.stand(2);
  assert.ok(!page.shown("landedCard") && !page.shown("nextRouteCard"));
  browser.close();
}

// What shows or hides each button of the page, see view.js.
const AROUND = {
  file: "buttons",
  keep: "askButtons",
  load: "loadButtons",
  open: "openPart",
  plan: "buttons",
  replace: "askButtons",
  send: "sendButtons",
  setUp: "setUpButtons",
  use: "useButtons",
};

// The taps after which a route may go to the avionics, or the cockpit be
// set up, once more, see Monitor.occasion.
const OCCASIONS = [
  "answerSimBrief",
  "importSimBrief",
  "sendNewest",
  "setUpNow",
  "useFileRoute",
];

/**
 * The PC's browser with the EFB app's page in a window, see efbwindow:
 * open() opens it, close() closes it, and it asks SkyDemonConnect twice a
 * second for what to show. news is what it was told last, "down" while
 * SkyDemonConnect doesn't run. page is the page it shows, see efb's
 * window, null before the first. shows(page) fails unless it shows, in
 * each element of the page, what the EFB does in page, its own.
 *
 * tap(name) taps the button name on its page, one that shows, or, given an
 * attribute and its value, what in name has it, and sends the tap as
 * page.js does. went(id) is how the tap of that id, tap's, went: "sent"
 * while nobody told, "lost" where the EFB app didn't get it, "done", or
 * "changed" where that didn't do it.
 */
function browserOf({ clock, server, efb, monitor }) {
  const timers = clock.timers("the browser");
  let timer = null;
  let ids = 0;
  const browser = {
    news: "",
    page: null,
    ask() {
      const told = server.look();
      browser.news = told ? told.news : "down";
      if (told && told.page !== "" && browser.page) {
        browser.page.show(told.page);
      } else if (told && told.page !== "") {
        browser.page = efb.window(told.page);
      }
    },
    open() {
      browser.page = null;
      browser.ask();
      timer = timers.setInterval(browser.ask, 500);
    },
    close() {
      timers.clearInterval(timer);
    },
    tap(name, ...of) {
      const { page } = browser;
      assert.ok(page.shown(name) && page.shown(AROUND[name] || name), name);
      page.sent.length = 0;
      if (of.length > 0) {
        page.tapIn(name, ...of);
      } else {
        page.tap(name);
      }
      assert.equal(page.sent.length, 1, name);
      const what = page.sent[0].do;
      if (OCCASIONS.includes(what)) {
        monitor.occasion(what === "sendNewest", what === "setUpNow");
      }
      const id = "0000-" + String(ids++).padStart(4, "0");
      server.tap(id, page.sent[0]);
      return id;
    },
    went(id) {
      const told = browser.page.told().find((t) => t.id === id);
      if (told) {
        return told.done ? "done" : "changed";
      }
      const status = server.tapped(id);
      return status === 0 || status === 204 ? "sent" : "lost";
    },
    shows(page) {
      assert.equal(browser.news, "page");
      for (const name of page.names) {
        assert.equal(browser.page.shown(name), page.shown(name), name);
        assert.equal(browser.page.html(name), page.html(name), name);
      }
    },
  };
  return browser;
}

/**
 * A flight from EDAA to EDBB in which the pilot taps only in the browser's
 * window, each tap the page has, and what the window shows is all along
 * what the tablet does.
 */
async function tappedFlight(world) {
  const { pilot, skyDemon, skyDemonConnect, server, efb, cockpit } = world;
  const { avionics: g1000 } = world;
  const browser = browserOf(world);
  const page = efb.open();
  const does = async (...tap) => {
    const id = browser.tap(...tap);
    // Up to a second until the app hands over, and then its next, which
    // tells how it went.
    await pilot.stand(2);
    assert.equal(browser.went(id), "done", tap.join(" "));
    await pilot.stand(3);
    browser.shows(page);
  };
  const log = skyDemonConnect.log;

  // Cold and dark: the switches, off and on again.
  const registration = "D-EXXX";
  skyDemon.save(
    [route(EDAA, EDBB, { registration }), route(EDBB, EDAA, { registration })],
    { file: "Two", ago: 3600 },
  );
  pilot.set({
    "ATC ID": registration,
    "EMPTY WEIGHT": 1600,
    "MAX GROSS WEIGHT": 2550,
  });
  await pilot.stand(30);
  browser.open();
  await pilot.stand(5);
  const switches = [
    "setupSwitch",
    "loadsSwitch",
    "refuelSwitch",
    "nextSwitch",
    "bugSwitch",
  ];
  for (const name of switches) {
    await does(name);
    assert.match(browser.page.said(name), /\| Off/);
    await does(name);
    assert.match(browser.page.said(name), /\| On/);
  }
  // Four one after the other, as many as wait at most, see efbwindow's
  // maxTaps, which the app fetches at once.
  for (const state of [/\| Off/, /\| On/]) {
    const taps = switches.slice(0, 4).map((name) => ({
      name,
      id: browser.tap(name),
    }));
    await pilot.stand(5);
    for (const { name, id } of taps) {
      assert.equal(browser.went(id), "done", name);
      assert.match(browser.page.said(name), state);
    }
  }

  // Another route of the file, and back.
  await does("fileRoutes", "data-route", "2");
  await does("use");
  log.told(/route 2 of 2 of Two\.flightplan/);
  await does("fileRoutes", "data-route", "1");
  await does("use");
  log.told(/route 1 of 2 of Two\.flightplan/);

  // The forms, which open in the pilot's browser, and the aircraft.
  await does("file");
  log.told(/^opened in the browser: .*vatsim/);
  await does("plan");
  log.told(/^opened in the browser: .*simbrief/);
  await does("create");
  assert.match(browser.page.said("createLine"), /^Created on the PC at /);

  // SimBrief's plan, which the pilot then changes: kept, then replaced.
  server.latestPlan(route(EDAA, EDBB, { alternate: EDCC }));
  assert.ok(!browser.page.shown("openPart"));
  await does("import");
  assert.match(browser.page.said("importLine"), /^Saved SimBrief\.flightplan/);
  const mine = route(EDAA, EDBB);
  mine.levelFt += 1000;
  skyDemon.save(mine, { file: "SimBrief" });
  await pilot.stand(5);
  for (const [answer, said] of [
    ["keep", /^Kept yours/],
    ["replace", /^Replaced it/],
  ]) {
    await does("import");
    await does(answer);
    assert.match(browser.page.said("importLine"), said);
    // The one kept is the pilot's, not one just imported.
    assert.equal(browser.page.shown("openPart"), answer === "replace");
  }
  await does("open");
  log.told("opened in SkyDemon");
  assert.match(browser.page.said("openLine"), /^Handed to SkyDemon/);

  // Powered up: the route loaded and the cockpit set up by themselves, but
  // for the fuel, whose switch is off, then each again with a tap.
  skyDemon.save(
    route(EDAA, EDBB, {
      registration,
      loads: [{ name: "Fuel", fuel: true, amount: 100 }],
    }),
  );
  await does("loadsSwitch");
  await pilot.prepare();
  const loads = () => (g1000 ? g1000.loads : efb.sent.length);
  const loaded = loads();
  await does("send");
  assert.equal(loads(), loaded + 1);
  pilot.set({ "KOHLSMAN SETTING MB:1": 990 });
  await does("setUpAgain");
  await pilot.stand(20);
  assert.equal(cockpit.read("KOHLSMAN SETTING MB:1"), 1013);
  assert.notEqual(Math.round(cockpit.fuelLitres()), 100);
  await does("load");
  await pilot.stand(10);
  assert.equal(Math.round(cockpit.fuelLitres()), 100);

  // In flight, a frequency of the destination.
  await pilot.depart(EDBB);
  await pilot.flyTo(along(EDAA, 90, 5));
  browser.page.tapIn("log", "data-point", "2");
  page.tapIn("log", "data-point", "2");
  const id = browser.tap("log", "data-tune", "com 122.500");
  await pilot.flyTo(along(EDAA, 90, 6));
  assert.equal(browser.went(id), "done");
  assert.equal(cockpit.read("COM STANDBY FREQUENCY:1"), 122.5);
  browser.shows(page);
  // SkyDemon would take the focus from MSFS: opened on the ground only.
  assert.ok(!page.shown("openPart"));
  await pilot.arrive(EDBB);
  await pilot.shutDown();
  browser.shows(page);
  assert.ok(page.shown("openPart"));
}

module.exports = {
  // The EFB app starts only as the pilot opens the tablet in the air: when it
  // took off, SkyDemonConnect tells.
  "the EFB app started in flight": withoutRoutePlugin(async (world) => {
    const { pilot, skyDemon } = world;
    skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
    await pilot.prepare();
    await pilot.depart(EDBB);
    const { takeoff } = world.efb.times();
    await pilot.flyTo(along(EDAA, 90, 6));
    world.reloadEfb();
    const page = world.efb.open();
    await pilot.flyTo(along(EDAA, 90, 10));
    const told = world.efb.times().takeoff;
    assert.ok(Math.abs(told - takeoff) <= 2, told + " for " + takeoff);
    await pilot.arrive(EDBB);
    assert.match(
      page.said("landed"),
      /^Landed at EDBB .*Flight time \| 0:\d\d/,
    );
    assert.ok(!page.said("landed").includes("Fuel used"));
  }),

  // Each next route is handed out once the flight before it is over, and
  // loads by itself. The cockpit is set up once the engine is stopped.
  "three routes": async (world) => {
    const { pilot, skyDemon, skyDemonConnect, avionics: g1000, efb } = world;
    skyDemon.save(TOUR, { file: "Tour", ago: 3600 });
    await pilot.prepare();
    g1000.mfd.told("EDAA-EDBB loaded");
    // SkyDemonConnect hands what the G1000's set-up did on to the EFB
    // app, whose page tells it, each set-up at its own time: the session
    // starts at 00:00Z.
    efb.setup.told(/^The G1000: Cockpit set 00:00Z: ALT 3000, /);
    // So it does what the G1000 did with the route, and logs it.
    efb.status.told("The G1000: EDAA-EDBB loaded");
    skyDemonConnect.log.told(
      'route: the G1000 on "Tour (route 1 of 3)": loaded: EDAA-EDBB loaded',
    );
    await pilot.depart(EDBB);
    await pilot.arrive(EDBB);

    // Twenty seconds after it slowed down at EDBB, the flight is over:
    // the second route is handed out, and loads while taxiing in.
    skyDemonConnect.log.told(NEXT(2));
    g1000.mfd.told("EDBB-EDAA loaded");
    g1000.mfd.toldNoMore(/^SkyDemonConnect: Cockpit set/);
    await pilot.shutDown();
    g1000.mfd.told(SET_UP("259"));
    efb.setup.told(/^The G1000: Cockpit set 00:10Z: ALT 3000, HDG\/CRS 259\b/);

    await pilot.depart(EDAA);
    await pilot.arrive(EDAA);
    skyDemonConnect.log.told(NEXT(3));
    g1000.mfd.told("EDAA-EDCC loaded");
    g1000.mfd.toldNoMore(/^SkyDemonConnect: Cockpit set/);
    await pilot.shutDown();
    g1000.mfd.told(SET_UP("348"));
    efb.setup.told(/^The G1000: Cockpit set 00:21Z: ALT 3000, HDG\/CRS 348\b/);
    assert.deepEqual(g1000.flightPlan(), ["EDAA", "VRP01", "EDCC"]);
    assert.equal(g1000.loads, 3);
  },

  // The five scenarios that follow restart SkyDemonConnect, each at one
  // moment, by the times its steps take: which of the two scripts asks
  // first after a restart depends on it. Each asks what that moment of
  // the flight hands out; the first tier flies a restart on the ground
  // at several moments, see down.test.js.
  //
  // SkyDemonConnect started again would hand out the file's first route.
  // In flight on the second, the avionics hold that one: it hands out
  // the second, and nothing is loaded in the air.
  "three routes, restarted in flight": async (world) => {
    const { pilot, skyDemonConnect, avionics: g1000 } = world;
    await flyFirst(world);
    await pilot.depart(EDAA);
    await pilot.flyTo(along(EDBB, 270, 6));
    skyDemonConnect.restart();
    await pilot.arrive(EDAA);
    await pilot.shutDown();

    skyDemonConnect.log.told(
      /route 2 of 3 of Tour\.flightplan, as the (G1000|EFB) holds it, started in flight/,
    );
    skyDemonConnect.log.told(NEXT(3));
    assert.equal(g1000.inAir, 0);
    assert.deepEqual(g1000.flightPlan(), ["EDAA", "VRP01", "EDCC"]);
    assert.equal(g1000.loads, 3);
  },

  // Back at EDAA, where the first and the third route start, the
  // avionics hold the second, which ends there. It is the route flown:
  // the third follows it, and the first isn't handed out again.
  "three routes, restarted 5 s after the landing": async (world) => {
    const { pilot, skyDemonConnect, avionics: g1000, efb } = world;
    await flyFirst(world);
    await pilot.depart(EDAA);
    await pilot.flyTo(EDAA);
    await pilot.land();
    await pilot.taxi(5);
    skyDemonConnect.restart();
    await pilot.taxi(35);
    await pilot.park();
    await pilot.shutDown();

    skyDemonConnect.log.told(
      /route 2 of 3 of Tour\.flightplan, as the (G1000|EFB) holds it, at its end/,
    );
    skyDemonConnect.log.told(NEXT(3));
    assert.equal(g1000.mfd.count("EDAA-EDBB loaded"), 1);
    g1000.mfd.told("EDAA-EDCC loaded");
    g1000.mfd.told(SET_UP("348"));
    assert.deepEqual(g1000.flightPlan(), ["EDAA", "VRP01", "EDCC"]);
    assert.deepEqual(efb.sent, []);
  },

  // A minute after the landing, the avionics hold the third already.
  "three routes, restarted 60 s after the landing": async (world) => {
    const { pilot, skyDemonConnect, avionics: g1000 } = world;
    await flyFirst(world);
    await pilot.depart(EDAA);
    await pilot.arrive(EDAA);
    skyDemonConnect.log.told(NEXT(3));
    skyDemonConnect.restart();
    await pilot.shutDown();

    skyDemonConnect.log.told(
      /route 3 of 3 of Tour\.flightplan, as the (G1000|EFB) holds it, at its start/,
    );
    g1000.mfd.told(SET_UP("348"));
    assert.deepEqual(g1000.flightPlan(), ["EDAA", "VRP01", "EDCC"]);
    assert.equal(g1000.loads, 3);
  },

  // At a stop flown to twice, the avionics hold the way home already: the
  // one flown from there before, the file's first from EDBB, isn't handed
  // out again.
  "four routes, restarted at a stop flown to twice": async (world) => {
    const { pilot, skyDemon, skyDemonConnect, avionics: g1000 } = world;
    skyDemon.save(
      [
        route(EDAA, EDBB),
        route(EDBB, EDCC),
        route(EDCC, EDBB),
        route(EDBB, EDAA),
      ],
      { file: "Tour", ago: 3600 },
    );
    await pilot.prepare();
    for (const to of [EDBB, EDCC, EDBB]) {
      await pilot.depart(to);
      await pilot.arrive(to);
      await pilot.shutDown();
    }
    assert.equal(g1000.loads, 4);
    skyDemonConnect.restart();
    await pilot.stand(60);

    skyDemonConnect.log.told(
      /route 4 of 4 of Tour\.flightplan, as the (G1000|EFB) holds it, at its start/,
    );
    assert.deepEqual(g1000.flightPlan(), ["EDBB", "VRP01", "EDAA"]);
    assert.equal(g1000.loads, 4);
  },

  // In the turnaround stand, the G1000 loaded the route on, with 100 L
  // of fuel, and set up the cockpit; the pilot set the altimeter and
  // took fuel out since. SkyDemonConnect started again hasn't heard of
  // the G1000 yet as the EFB app asks first: the app waits for it, and
  // sends nothing and sets up nothing.
  "restarted in the turnaround stand": async (world) => {
    const { pilot, skyDemon, skyDemonConnect, avionics: g1000 } = world;
    const { efb, cockpit } = world;
    skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
    await pilot.prepare();
    await pilot.depart(EDBB);
    await pilot.flyTo(along(EDAA, 90, 6));
    skyDemon.save(
      route(EDBB, EDCC, { loads: [{ name: "Fuel", fuel: true, amount: 100 }] }),
    );
    await pilot.flyTo(along(EDAA, 90, 8));
    pilot.answer("CLR");
    await pilot.arrive(EDBB);
    // After the set-up's read again 10 s later, which would take the
    // pilot's altimeter for one the aircraft put back.
    await pilot.shutDown(20);
    g1000.mfd.told(SET_UP("303"));
    pilot.set({ "KOHLSMAN SETTING MB:1": 1021 });
    pilot.set({
      "FUEL TANK LEFT MAIN QUANTITY": 10,
      "FUEL TANK RIGHT MAIN QUANTITY": 10,
    });
    await pilot.stand(10);
    const keys = cockpit.keys.length;
    const litres = cockpit.fuelLitres();
    await pilot.stand(31);

    skyDemonConnect.restart();
    await pilot.stand(120);

    assert.match(efb.status.last, /^The G1000: ED\w\w-ED\w\w loaded$/);
    assert.equal(g1000.loads, 2);
    assert.deepEqual(efb.sent, []);
    assert.equal(cockpit.keys.length, keys);
    assert.equal(cockpit.read("KOHLSMAN SETTING MB:1"), 1021);
    assert.equal(cockpit.fuelLitres(), litres);
  },

  // The plan saved again in SkyDemon in flight, unchanged, is the same
  // file anew: the route flown stays the one handed out.
  "three routes, saved again in flight": async (world) => {
    const { pilot, skyDemon, skyDemonConnect, avionics: g1000 } = world;
    await flyFirst(world);
    await pilot.depart(EDAA);
    await pilot.flyTo(along(EDBB, 270, 6));
    skyDemon.save(TOUR, { file: "Tour" });
    await pilot.arrive(EDAA);
    await pilot.shutDown();

    skyDemonConnect.log.told(NEXT(3));
    assert.equal(g1000.question(), "");
    assert.equal(g1000.inAir, 0);
    assert.deepEqual(g1000.flightPlan(), ["EDAA", "VRP01", "EDCC"]);
    assert.equal(g1000.loads, 3);
  },

  // SimBrief's plan has the alternate EDCC, and the pilot extended it in
  // SkyDemon by the flight after it, from the destination: that is handed
  // out at EDBB, as of any plan of several. The alternate changed in
  // SkyDemon in flight is no other route for the avionics.
  "SimBrief's plan with an alternate, extended": async (world) => {
    const { pilot, skyDemon, skyDemonConnect, avionics: g1000, efb } = world;
    const plan = route(EDAA, EDBB, { alternate: EDCC });
    const page = efb.open();
    const back = route(EDBB, EDAA, { levelFt: 4000 });
    skyDemonConnect.importPlan(plan);
    skyDemon.save([plan, back], { file: "SimBrief", ago: 3600 });
    await pilot.prepare();
    g1000.mfd.told("EDAA-EDBB loaded");
    // Named by the route's ends, which nothing says again right below.
    assert.match(page.said("planHead"), /^EDAA-EDBB \| Distance \|/);
    assert.match(page.said("log"), /^EDAA-EDBB \|/);
    await pilot.depart(EDBB);
    skyDemon.save([route(EDAA, EDBB, { alternate: EDAA }), back], {
      file: "SimBrief",
    });
    await pilot.flyTo(along(EDAA, 90, 6));
    assert.match(page.said("planHead"), /^EDAA-EDBB \| Distance \|/);
    await pilot.arrive(EDBB);
    assert.equal(g1000.question(), "");
    assert.equal(g1000.inAir, 0);
    await pilot.shutDown();

    skyDemonConnect.log.told(
      "route 2 of 2 of SimBrief.flightplan, as the aircraft is on the " +
        "ground at its start",
    );
    g1000.mfd.told("EDBB-EDAA loaded");
    g1000.mfd.told(/^SkyDemonConnect: Cockpit set: ALT 4000, /);
    assert.deepEqual(g1000.flightPlan(), ["EDBB", "VRP01", "EDAA"]);
    assert.equal(g1000.loads, 2);
    assert.match(page.said("planHead"), /^EDBB-EDAA \| Distance \|/);
  },

  // A new plan of SimBrief's, which SkyDemonConnect imports by itself,
  // counts as one the pilot imports: it loads before the takeoff in place
  // of the route loaded, also after a tap on Load, and at the stand after
  // the landing, whose summary stays, for the next flight.
  "SimBrief's new plans by themselves": async (world) => {
    const { pilot, skyDemon, skyDemonConnect, avionics: g1000 } = world;
    const { efb, monitor } = world;
    const page = efb.open();
    const load = async () => {
      monitor.occasion(true);
      page.tap("send");
      await pilot.stand(10);
    };
    skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
    await pilot.prepare();
    await load();
    assert.deepEqual(g1000.flightPlan(), ["EDAA", "VRP01", "EDBB"]);
    skyDemonConnect.importPlan(route(EDAA, EDCC));
    await pilot.stand(30);
    assert.deepEqual(g1000.flightPlan(), ["EDAA", "VRP01", "EDCC"]);
    assert.equal(g1000.question(), "");

    await pilot.depart(EDCC);
    await pilot.arrive(EDCC);
    for (const [to, told] of [
      [EDBB, SET_UP("122")],
      [EDAA, "Cockpit set again: HDG/CRS 168"],
    ]) {
      const next = ["EDCC", "VRP01", to.code];
      skyDemonConnect.importPlan(route(EDCC, to));
      await pilot.stand(30);
      assert.deepEqual(g1000.flightPlan(), next);
      assert.match(page.said("landed"), /^Landed at EDCC /);
      assert.match(page.said("nextRouteCard"), /^Next: EDCC-/);
      await pilot.shutDown();
      g1000.mfd.told(told);
      await load();
      assert.deepEqual(g1000.flightPlan(), next);
      assert.match(page.said("landed"), /^Landed at EDCC /);
    }
    assert.equal(g1000.inAir, 0);
  },

  // The page tells where MSFS has no airfield, and the nearest, from the
  // plan on and in flight, also in the browser, until a route is saved
  // whose start, destination and alternate it has.
  "to an airfield that MSFS doesn't have": async (world) => {
    const { pilot, skyDemon, skyDemonConnect, server, efb } = world;
    const strip = airport("EDZZ", "Zz", 50.1, 7.3, []);
    const none =
      "MSFS has no airfield at the destination, the nearest is EDBB, 6.3 NM";
    const page = efb.open();
    const browser = browserOf(world);
    const tells = () =>
      [page, browser.page].map((p) => p.said("planHead").includes(none));
    server.wholeWorld();
    skyDemon.save(route(EDAA, strip, { alternate: EDBB }), { ago: 3600 });
    await pilot.prepare();
    browser.open();
    await pilot.stand(5);
    assert.deepEqual(tells(), [true, true]);
    await pilot.depart(strip);
    await pilot.flyTo(along(EDAA, 60, 6));
    assert.deepEqual(tells(), [true, true]);
    skyDemon.save(route(EDAA, EDBB, { alternate: EDCC }));
    await skyDemonConnect.asked("EFB");
    await pilot.world.run(3);
    assert.deepEqual(tells(), [false, false]);
  },

  // The Plan page tells which routes of the file were flown, also once it is
  // saved again, and the Flight page looks back at the first flight, on the
  // tablet and in the browser each by itself: a tap there is none of the app's.
  "three routes, looked back at": async (world) => {
    const { pilot, skyDemon, skyDemonConnect, avionics: g1000, efb } = world;
    const page = efb.open();
    const browser = browserOf(world);
    const routes = () =>
      [...page.html("fileRoutes").matchAll(/sdc-hint">([^<]*)</g)].map(
        (m) => m[1],
      );
    await flyFirst(world);
    assert.deepEqual(routes(), ["Flown", "In the avionics", "Not in use"]);
    await pilot.depart(EDAA);
    browser.open();
    await pilot.stand(5);
    browser.shows(page);
    browser.page.tapIn("flights", "data-flight", "1");
    assert.match(browser.page.said("landed"), /^Landed at EDBB/);
    assert.equal(page.said("landed"), "");
    assert.deepEqual(browser.page.sent, []);
    await pilot.stand(3);
    assert.match(browser.page.said("landed"), /^Landed at EDBB/);
    page.tapIn("flights", "data-flight", "1");
    await pilot.stand(3);
    browser.shows(page);

    // The third starts where the second ends.
    skyDemon.save(TOUR, { file: "Tour" });
    await pilot.arrive(EDAA);
    assert.match(browser.page.said("landed"), /^Landed at EDAA/);
    await pilot.shutDown();
    skyDemonConnect.log.told(NEXT(3));
    assert.equal(g1000.loads, 3);
    assert.deepEqual(routes(), ["Flown", "Flown", "In the avionics"]);
    await pilot.stand(3);
    browser.shows(page);
  },

  // A round trip turned back from early ends where it ends as planned, and
  // isn't flown all the same; the whole of it is.
  "two routes, the first a round trip": async (world) => {
    const { pilot, skyDemon, skyDemonConnect, efb } = world;
    const page = efb.open();
    const first = () => /sdc-hint">([^<]*)</.exec(page.html("fileRoutes"))[1];
    const plan = [route(EDAA, EDAA), route(EDAA, EDBB)];
    skyDemon.save(plan, { file: "Round", ago: 3600 });
    await pilot.prepare();
    for (const [to, says] of [
      [along(EDAA, 45, 3), "Not in use"],
      [along(EDAA, 45, 6.5), "Flown"],
    ]) {
      await pilot.depart(to);
      await pilot.flyTo(to);
      await pilot.arrive(EDAA);
      await pilot.shutDown();
      skyDemonConnect.pick(2);
      await pilot.stand(20);
      assert.equal(first(), says);
      skyDemonConnect.pick(1);
      await pilot.stand(20);
    }
  },

  // The plan saved in SkyDemon with its last route selected: the routes
  // are flown in the plan's order all the same, also saved so in flight.
  "three routes, the last selected in SkyDemon": async (world) => {
    const { pilot, skyDemon, skyDemonConnect, avionics: g1000 } = world;
    const selected = [
      ...TOUR.slice(0, 2),
      Object.assign({}, TOUR[2], { selected: true }),
    ];
    skyDemon.save(selected, { file: "Tour", ago: 3600 });
    await pilot.prepare();
    assert.deepEqual(g1000.flightPlan(), ["EDAA", "VRP01", "EDBB"]);
    await pilot.depart(EDBB);
    skyDemon.save(selected, { file: "Tour" });
    await pilot.arrive(EDBB);
    assert.equal(g1000.question(), "");
    await pilot.shutDown();
    skyDemonConnect.log.told(NEXT(2));
    assert.deepEqual(g1000.flightPlan(), ["EDBB", "VRP01", "EDAA"]);
    await pilot.depart(EDAA);
    await pilot.arrive(EDAA);
    await pilot.shutDown();
    skyDemonConnect.log.told(NEXT(3));
    assert.deepEqual(g1000.flightPlan(), ["EDAA", "VRP01", "EDCC"]);
    assert.equal(g1000.loads, 3);
    assert.equal(g1000.inAir, 0);
  },

  // At EDAA, where the plan's first and third route start, the pilot
  // picks the third: it loads by itself, as one saved there does, and
  // stays through the flight, though the first starts there too.
  "three routes, the third picked at the stand": async (world) => {
    const { pilot, skyDemon, skyDemonConnect, avionics: g1000, efb } = world;
    skyDemon.save(TOUR, { file: "Tour", ago: 3600 });
    await pilot.prepare();
    g1000.mfd.told("EDAA-EDBB loaded");
    skyDemonConnect.pick(3);
    await pilot.stand(30);

    skyDemonConnect.log.told("route 3 of 3 of Tour.flightplan, picked in");
    g1000.log.told("Tour: loaded by itself, at its start");
    g1000.mfd.told("EDAA-EDCC loaded");
    await pilot.depart(EDCC);
    await pilot.arrive(EDCC);
    await pilot.shutDown();
    assert.deepEqual(g1000.flightPlan(), ["EDAA", "VRP01", "EDCC"]);
    assert.equal(g1000.loads, 2);
    assert.equal(g1000.inAir, 0);
    assert.deepEqual(efb.sent, []);
  },

  // Picked where it doesn't start, a route is asked about, though its
  // file was saved before the flight; also picked anew, however it was
  // answered, or once its flight plan was deleted.
  "three routes, the second picked where it doesn't start": async (world) => {
    const { pilot, skyDemon, skyDemonConnect, avionics: g1000 } = world;
    skyDemon.save(TOUR, { file: "Tour", ago: 3600 });
    await pilot.prepare();
    skyDemonConnect.pick(2);
    await pilot.stand(30);
    assert.match(g1000.question(), /^Load the SkyDemon route EDBB-EDAA\?/);
    pilot.answer("KEEP");
    await pilot.stand(30);
    assert.equal(g1000.question(), "");
    skyDemonConnect.pick(1);
    await pilot.stand(10);
    skyDemonConnect.pick(2);
    await pilot.stand(30);
    assert.match(g1000.question(), /^Load the SkyDemon route EDBB-EDAA\?/);
    pilot.answer("KEEP");
    await pilot.stand(30);
    assert.equal(g1000.question(), "");

    // The one handed out already, after KEEP, CLR, and once deleted.
    for (const answer of ["CLR", "LOAD", "LOAD"]) {
      skyDemonConnect.pick(2);
      await pilot.stand(30);
      assert.match(g1000.question(), /^Load the SkyDemon route EDBB-EDAA\?/);
      pilot.answer(answer);
      await pilot.stand(30);
      assert.equal(g1000.question(), "");
      if (answer === "LOAD") {
        assert.deepEqual(g1000.flightPlan(), ["EDBB", "VRP01", "EDAA"]);
        pilot.deletePlan();
      }
    }
    assert.equal(g1000.loads, 3);
  },

  // A file saved before the flight, its routes from elsewhere: the one
  // handed out is no route for the flight, until the pilot picks it.
  "three routes, the one handed out picked away from its start": async (
    world,
  ) => {
    const { pilot, skyDemon, skyDemonConnect, avionics: g1000 } = world;
    skyDemon.save(AWAY, { file: "Tour", ago: 3600 });
    await pilot.prepare();
    g1000.mfd.told(
      /^SkyDemonConnect: No route for this flight: EDBB-EDCC starts /,
    );
    assert.equal(g1000.loads, 0);
    skyDemonConnect.pick(1);
    await pilot.stand(30);
    assert.match(g1000.question(), /^Load the SkyDemon route EDBB-EDCC\?/);
    pilot.answer("LOAD");
    await pilot.stand(30);
    assert.equal(g1000.loads, 1);
  },

  // Picked where it doesn't start and asked about, a route goes by itself
  // once MSFS moved the aircraft to its start, its question closed; the
  // EFB app's page and the log say each.
  "two routes, one picked away from its start, then there": async (world) => {
    const { pilot, skyDemon, skyDemonConnect, avionics: g1000, efb } = world;
    skyDemon.save(AWAY, { file: "Tour", ago: 3600 });
    await pilot.prepare();
    skyDemonConnect.pick(2);
    await pilot.stand(30);
    assert.match(g1000.question(), /^Load the SkyDemon route EDCC-EDBB\?/);
    assert.match(
      efb.status.last,
      /^The G1000 asks whether to load EDCC-EDBB: answer LOAD or KEEP on the MFD$/,
    );
    skyDemonConnect.log.told(
      'route: the G1000 on "Tour (route 2 of 2)": asks LOAD or KEEP',
    );
    assert.equal(g1000.loads, 0);

    world.msfs.move(EDCC);
    await pilot.stand(30);
    assert.equal(g1000.question(), "");
    assert.deepEqual(g1000.flightPlan(), ["EDCC", "VRP01", "EDBB"]);
    assert.equal(g1000.loads, 1);
    assert.match(efb.status.last, /^The G1000: EDCC-EDBB loaded$/);
    g1000.mfd.told(SET_UP("122"));
  },

  // The same answered with KEEP, picked again and answered with KEEP once
  // more, SkyDemonConnect not running as the aircraft gets there: started
  // again it knows no pick, but hands out the route the avionics hold,
  // which is asked about again there, and LOAD loads it.
  "two routes, one picked again after KEEP, then at its start, SkyDemonConnect restarted meanwhile":
    async (world) => {
      const { pilot, skyDemon, skyDemonConnect, avionics: g1000, efb } = world;
      skyDemon.save(AWAY, { file: "Tour", ago: 3600 });
      await pilot.prepare();
      for (let i = 0; i < 2; i++) {
        skyDemonConnect.pick(2);
        await pilot.stand(30);
        assert.match(g1000.question(), /^Load the SkyDemon route EDCC-EDBB\?/);
        pilot.answer("KEEP");
        await pilot.stand(30);
        assert.equal(g1000.question(), "");
        assert.match(
          efb.status.last,
          /^EDCC-EDBB not loaded: you chose KEEP or closed the question\./,
        );
      }

      g1000.log.expectError("SkyDemonConnect isn't answering");
      skyDemonConnect.quit();
      await pilot.stand(30);
      world.msfs.move(EDCC);
      await pilot.stand(60);
      assert.equal(g1000.loads, 0);
      assert.equal(g1000.question(), "");
      skyDemonConnect.start();
      await pilot.stand(60);
      assert.match(g1000.question(), /^Load the SkyDemon route EDCC-EDBB\?/);
      assert.equal(g1000.loads, 0);
      pilot.answer("LOAD");
      await pilot.stand(30);
      assert.equal(g1000.loads, 1);
      assert.match(efb.status.last, /^The G1000: EDCC-EDBB loaded$/);
      g1000.mfd.told(SET_UP("122"));
    },

  // Another route picked at the stand by mistake, then the right one:
  // the other's question goes. The one still in the avionics isn't loaded
  // again, but the cockpit is set up for it once there is power; deleted,
  // or another that starts there, it loads by itself.
  "three routes, another picked at the stand by mistake": async (world) => {
    const { pilot, skyDemon, skyDemonConnect, avionics: g1000 } = world;
    skyDemon.save(TOUR, { file: "Tour", ago: 3600 });
    await pilot.stand(30);
    assert.equal(g1000.loads, 1);

    const mistaken = async () => {
      skyDemonConnect.pick(2);
      await pilot.stand(10);
      assert.match(g1000.question(), /^Load the SkyDemon route EDBB-EDAA\?/);
    };
    await mistaken();
    skyDemonConnect.pick(1);
    await pilot.stand(10);
    assert.equal(g1000.question(), "");
    g1000.log.told("EDAA-EDBB: picked, the flight plan is that already");
    pilot.powerOn();
    await pilot.stand(30);
    g1000.mfd.told(SET_UP("078"));
    assert.equal(g1000.loads, 1);

    // Picked once more, nothing; once deleted, loaded.
    skyDemonConnect.pick(1);
    await pilot.stand(10);
    assert.equal(g1000.loads, 1);
    pilot.deletePlan();
    skyDemonConnect.pick(1);
    await pilot.stand(10);
    assert.deepEqual(g1000.flightPlan(), ["EDAA", "VRP01", "EDBB"]);
    assert.equal(g1000.loads, 2);

    await mistaken();
    skyDemonConnect.pick(3);
    await pilot.stand(10);
    assert.equal(g1000.question(), "");
    assert.deepEqual(g1000.flightPlan(), ["EDAA", "VRP01", "EDCC"]);
    assert.equal(g1000.loads, 3);
  },

  // Another route picked in flight by mistake, then the one flown again:
  // that one is in the avionics, so its question goes, and none comes.
  "three routes, the one flown picked again": async (world) => {
    const { pilot, skyDemon, skyDemonConnect, avionics: g1000 } = world;
    skyDemon.save(TOUR, { file: "Tour", ago: 3600 });
    await pilot.prepare();
    await pilot.depart(EDBB);
    await pilot.flyTo(along(EDAA, 0, 6));
    skyDemonConnect.pick(2);
    await pilot.flyTo(along(EDAA, 0, 7));
    assert.match(g1000.question(), /^Load the SkyDemon route EDBB-EDAA\?/);
    skyDemonConnect.pick(1);
    await pilot.flyTo(along(EDAA, 0, 8));
    assert.equal(g1000.question(), "");
    g1000.log.told("EDAA-EDBB: picked, the flight plan is that already");
    assert.deepEqual(g1000.flightPlan(), ["EDAA", "VRP01", "EDBB"]);
    assert.equal(g1000.loads, 1);
  },

  // Both taps between two requests of the G1000's, in either order: it
  // does both, the load first. The route saved the day before starts
  // elsewhere, so the airport is set up, whose QNH the pilot changed.
  "Load in the G1000 and Set up the cockpit now, tapped within a second":
    async (world) => {
      const { pilot, skyDemon, skyDemonConnect, avionics: g1000 } = world;
      const { efb, cockpit } = world;
      skyDemon.save(route(EDBB, EDCC), { ago: 86400 });
      await pilot.prepare();
      const taps = [() => pilot.tapLoad(), () => pilot.tapSetUp()];
      for (const [n, both] of [taps, taps.slice().reverse()].entries()) {
        pilot.set({ "KOHLSMAN SETTING MB:1": 990 });
        await skyDemonConnect.asked("G1000");
        await pilot.stand(0.5);
        both[0]();
        await pilot.stand(1.2);
        both[1]();
        await pilot.stand(20);
        assert.deepEqual(g1000.flightPlan(), ["EDBB", "VRP01", "EDCC"]);
        assert.equal(g1000.loads, n + 1);
        assert.equal(cockpit.read("KOHLSMAN SETTING MB:1"), 1013);
        assert.equal(efb.status.last, "The G1000: EDBB-EDCC loaded");
      }
    },

  // Without a route plugin, the EFB app sends a route picked at its start
  // by itself, but not the one it sent last again, and offers one picked
  // in flight, for a tap on Send.
  "without a route plugin, routes picked": withoutRoutePlugin(async (world) => {
    const { pilot, skyDemon, skyDemonConnect, efb } = world;
    skyDemon.save(TOUR, { file: "Tour", ago: 3600 });
    await pilot.prepare();
    for (const number of [1, 2, 1]) {
      skyDemonConnect.pick(number);
      await pilot.stand(10);
    }
    assert.match(efb.status.last, /^Handed to the avionics at /);
    assert.deepEqual(efb.sent, ["EDAA VRP01 EDBB"]);
    skyDemonConnect.pick(3);
    await pilot.stand(30);
    assert.deepEqual(efb.sent, ["EDAA VRP01 EDBB", "EDAA VRP01 EDCC"]);

    await pilot.depart(EDCC);
    await pilot.flyTo(along(EDAA, 0, 6));
    skyDemonConnect.pick(1);
    await pilot.flyTo(along(EDAA, 0, 7));
    efb.status.told("Route picked: the avionics still have the old one");
    assert.equal(efb.sent.length, 2);

    // Back to the one sent: the page says so, not to send it.
    skyDemonConnect.pick(3);
    await pilot.flyTo(along(EDAA, 0, 8));
    assert.match(efb.status.last, /^Handed to the avionics at /);
    skyDemonConnect.pick(1);
    await pilot.flyTo(along(EDAA, 0, 9));
    pilot.tapSend();
    await pilot.flyTo(EDBB);
    assert.equal(efb.sent[2], "EDAA VRP01 EDBB");
    assert.equal(efb.inAir, 1);
  }),

  // The way back picked on the way out, and not loaded: the arrival is
  // still preset at the destination flown to, not at the airport left.
  "the way back picked in flight": pickedTheWayBack,
  "without a route plugin, the way back picked in flight": withoutRoutePlugin(
    (world) => pickedTheWayBack(world),
  ),

  // The newest file's route is the one handed out: a route saved at the
  // stand, where it starts, loads by itself, and the cockpit is set up
  // for it. Each set-up, the airport's alone before it too, as the avionics
  // are on again, is one in SkyDemonConnect's log, and on the EFB app's
  // page at its own time; that it waited for that is in the log too.
  "a route saved at the stand": async (world) => {
    const { pilot, skyDemon, skyDemonConnect, avionics: g1000, efb } = world;
    const setUp = (summary) =>
      new RegExp(
        "^route: the G1000 set up the cockpit; the EFB app shows what it did: " +
          summary,
      );
    skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
    await pilot.prepare();
    await pilot.depart(EDBB);
    await pilot.arrive(EDBB);
    await pilot.shutDown();
    g1000.mfd.told("EDAA-EDBB flown. Next: save a route in SkyDemon");
    skyDemonConnect.log.told(
      /the G1000's cockpit set-up: nothing set after the landing, your newest route starts 14 NM away; /,
    );
    skyDemonConnect.log.never("Cockpit set: QNH 1013, COM UNICOM/GUARD");
    await pilot.powerAgain();
    skyDemonConnect.log.told(setUp("Cockpit set: QNH 1013, COM UNICOM/GUARD"));
    efb.setup.told("The G1000: Cockpit set 00:12Z: QNH 1013, COM UNICOM/GUARD");

    skyDemon.save(route(EDBB, EDCC));
    await pilot.stand(30);

    g1000.log.told("Bb - Cc: loaded by itself, at its start");
    g1000.mfd.told("EDBB-EDCC loaded");
    g1000.mfd.told(SET_UP("303"));
    skyDemonConnect.log.told(setUp("Cockpit set: ALT 3000, HDG/CRS 303"));
    efb.setup.told(/^The G1000: Cockpit set 00:12Z: ALT 3000, HDG\/CRS 303\b/);
    assert.deepEqual(g1000.flightPlan(), ["EDBB", "VRP01", "EDCC"]);
  },

  // A radio that puts back a frequency of its own right after the cockpit
  // set-up set it, as a GTN booting does, takes it set again at the read
  // again: the same set-up, logged as set up once, then checked again,
  // and on the EFB app's page at its time.
  "a frequency the radio put back": async (world) => {
    const { pilot, skyDemon, skyDemonConnect, avionics: g1000, efb } = world;
    skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
    await pilot.stand(30);
    pilot.powerOn();
    for (let i = 0; i < 600; i++) {
      await pilot.stand(0.1);
      if (world.sim.vars["COM ACTIVE FREQUENCY:1"] === 121.9) {
        world.sim.vars["COM ACTIVE FREQUENCY:1"] = 124;
        break;
      }
    }
    await pilot.stand(90);

    g1000.mfd.told(
      "Cockpit set: ALT 3000, HDG/CRS 078, QNH 1013, COM GND/ATIS, XPDR 7000",
    );
    skyDemonConnect.log.told(
      /^route: the G1000's cockpit set-up, checked again: Cockpit set: .*, COM GND\/ATIS, XPDR 7000 \|/,
    );
    assert.equal(skyDemonConnect.log.count(/ set up the cockpit; /), 1);
    efb.setup.told(
      /^The G1000: Cockpit set 00:00Z: .*, COM GND\/ATIS, XPDR 7000$/,
    );
    assert.equal(efb.setup.count(/^The G1000: Cockpit set 00:00Z: /), 2);
  },

  // SkyDemonConnect tells when a route was saved, by its file's time. One
  // saved before the flight that starts elsewhere is no route for it:
  // neither script takes it for one saved during the flight, which the
  // G1000 would ask about.
  "a route saved the day before that starts elsewhere": async (world) => {
    const { pilot, skyDemon, avionics: g1000, efb } = world;
    skyDemon.save(route(EDBB, EDCC), { ago: 86400 });
    await pilot.prepare();

    g1000.mfd.told("No route for this flight: EDBB-EDCC starts 14 NM away");
    efb.status.told(
      "No route for this flight: your newest, EDBB-EDCC, starts 14 NM away. To use it, tap Load in the G1000",
    );
    assert.equal(g1000.question(), "");
    assert.equal(g1000.loads, 0);
  },

  // A plan of two flights from EDAA, a round trip and one on to EDBB.
  // After the landing, SkyDemonConnect hands out the second as the route
  // that follows the first. It loads by itself, and the cockpit is set
  // up for it once the engine is stopped, though it starts where the
  // aircraft took off, as the route just flown does.
  "a round trip, then the next route from the same airport": async (world) => {
    const { pilot, skyDemon, skyDemonConnect, avionics: g1000 } = world;
    const page = world.efb.open();
    skyDemon.save([route(EDAA, EDAA), route(EDAA, EDBB)], {
      file: "Two",
      ago: 3600,
    });
    await pilot.prepare();
    g1000.mfd.told("EDAA-EDAA loaded");
    await pilot.depart(EDBB);
    await pilot.flyTo(along(EDAA, 45, 6));
    await pilot.flyTo(EDAA);
    await pilot.land();
    await pilot.taxi(40);
    // The page says so before.
    assert.match(
      page.said("nextRouteCard"),
      /^Next: EDAA-EDBB .* and stop the engine: the cockpit is then set$/,
    );
    await pilot.park();
    await pilot.shutDown();

    skyDemonConnect.log.told(
      "route 2 of 2 of Two.flightplan, as the aircraft is on the ground at its start",
    );
    g1000.mfd.told("EDAA-EDBB loaded");
    g1000.mfd.told(SET_UP("078"));
    assert.deepEqual(g1000.flightPlan(), ["EDAA", "VRP01", "EDBB"]);
    assert.equal(g1000.loads, 2);
  },

  // SkyDemonConnect counts the flights MSFS starts, and its answers tell
  // which one the sim is in: a flight MSFS restarts in the air is a new
  // one for both scripts, as at the first start.
  "a flight MSFS restarts": async (world) => {
    const { pilot, skyDemon, skyDemonConnect, msfs, efb } = world;
    const g1000 = world.avionics;
    skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
    await pilot.prepare();
    await pilot.depart(EDBB);
    await pilot.flyTo(along(EDAA, 90, 6));
    msfs.restartFlight();
    await pilot.prepare();

    g1000.log.told(/restarted the flight/);
    efb.log.told(/restarted the flight/);
    skyDemonConnect.log.told("the EFB is in its flight 2");
    assert.equal(g1000.mfd.count("EDAA-EDBB loaded"), 2);
    assert.equal(g1000.loads, 2);
    assert.equal(efb.times().takeoff, null);
  },

  // Without a route plugin, the EFB app alone asks SkyDemonConnect: it
  // sends the route by itself at its start, and at the destination, as the
  // route starts elsewhere, the airport sets up alone once the avionics are
  // on again.
  "without a route plugin, a flight with one route": withoutRoutePlugin(
    async (world) => {
      const { pilot, skyDemon, skyDemonConnect, efb, cockpit } = world;
      skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
      await pilot.prepare();
      skyDemonConnect.log.told('"Aa - Bb", 3 points, for the EFB');
      efb.notifications.told("EDAA-EDBB handed to the avionics");
      efb.setup.told(/^Cockpit set \d\d:\d\dZ: ALT 3000, HDG\/CRS 078/);
      await pilot.depart(EDBB);
      await pilot.arrive(EDBB);
      await pilot.shutDown();

      efb.status.told(
        "EDAA-EDBB flown. For the next flight, save its route in SkyDemon",
      );
      skyDemonConnect.log.told(
        /the EFB's cockpit set-up: nothing set after the landing, your newest route starts 14 NM away; /,
      );
      assert.equal(cockpit.read("COM ACTIVE FREQUENCY:1"), 121.9);
      await pilot.powerAgain();
      efb.log.told(
        "cockpit set-up for EDBB, without a route: after the landing, the avionics on again",
      );
      assert.equal(cockpit.read("COM ACTIVE FREQUENCY:1"), 122.5);
      assert.deepEqual(efb.sent, ["EDAA VRP01 EDBB"]);
      skyDemonConnect.log.never("the G1000");
    },
  ),

  // The EFB app's page in a window of the PC's browser: it shows what the
  // EFB does all through the flight, also opened again and after a restart
  // of SkyDemonConnect, and says so once the EFB app is silent. The EFB
  // app hands its page over only while a window is open: before the first
  // and after each is closed, it does nothing more than without one.
  "the page in a window of the browser": async (world) => {
    const { pilot, skyDemon, skyDemonConnect, server, efb, clock } = world;
    const browser = browserOf(world);
    const handed = () => server.pages.length;
    const page = efb.open();
    skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
    await pilot.prepare();
    assert.equal(handed(), 0);

    // Opened at the stand: the page is there within the EFB app's next
    // question for the route.
    browser.open();
    assert.equal(browser.news, "waiting");
    await pilot.stand(5);
    browser.shows(page);
    assert.match(browser.page.said("statusBar"), /EDAA-EDBB|Route loaded/);

    await pilot.depart(EDBB);
    browser.shows(page);
    // Once a second.
    const before = [clock.seconds(), handed()];
    await pilot.flyTo(along(EDAA, 90, 5));
    browser.shows(page);
    const each = (handed() - before[1]) / (clock.seconds() - before[0]);
    assert.ok(each > 0.9 && each < 1.1, each + " a second");

    // The start's details, opened there and on the EFB, close in both as
    // the point after the start is passed, 7 NM from it.
    const open = (at) => at.said("log").includes("118.3");
    for (const at of [browser.page, page]) {
      at.tapIn("log", "data-point", "0");
      assert.ok(open(at));
    }
    await pilot.flyTo(along(EDAA, 90, 6));
    assert.ok(open(browser.page));
    browser.shows(page);
    await pilot.flyTo(along(EDAA, 90, 8));
    assert.ok(!open(browser.page));
    assert.match(browser.page.said("log"), /2 points passed/);
    browser.shows(page);

    // Those passed unfold there alone.
    browser.page.tapIn("log", "data-passed", "2");
    await pilot.flyTo(along(EDAA, 90, 8.2));
    assert.match(browser.page.said("log"), /VRP01/);
    browser.page.tapIn("log", "data-passed", "2");
    browser.shows(page);

    // Closed in flight: within the answer that tells so, none more.
    browser.close();
    await pilot.flyTo(along(EDAA, 90, 8.6));
    const closed = handed();
    await pilot.flyTo(along(EDAA, 90, 9.5));
    assert.equal(handed(), closed);

    // Opened again, also over a restart of SkyDemonConnect.
    browser.open();
    await pilot.flyTo(along(EDAA, 90, 10));
    browser.shows(page);
    skyDemonConnect.quit();
    await pilot.flyTo(along(EDAA, 90, 10.2));
    assert.equal(browser.news, "down");
    skyDemonConnect.start();
    await pilot.flyTo(along(EDAA, 90, 11.5));
    browser.shows(page);

    await pilot.arrive(EDBB);
    await pilot.shutDown();
    browser.shows(page);
    assert.notEqual(browser.page.said("landed"), "");
    browser.close();
    // What the page of a route shows is far below what is taken.
    assert.ok(Math.max(...server.pages) < 100000);
    // Not taken at times: as the window was closed, or its SkyDemonConnect
    // quit.
    skyDemonConnect.log.never("isn't taken");
  },

  // All of a flight tapped in the browser's window alone, never on the
  // tablet, with a G1000 and without a route plugin.
  "a flight tapped in the browser": tappedFlight,
  "a flight tapped in the browser, without a route plugin": withoutRoutePlugin(
    (world) => tappedFlight(world),
  ),

  // The next route of a file on the page after the landing, on the tablet
  // and in the browser's window.
  "the next route of a file": nextOfTheFile,
  "the next route of a file, without a route plugin": withoutRoutePlugin(
    (world) => nextOfTheFile(world),
  ),

  // The payload changed after the landing, which the route plugin leaves
  // then: the page doesn't say that it is set.
  "the payload changed before the next route": async (world) => {
    const { pilot, skyDemon, efb, cockpit } = world;
    const page = efb.open();
    const loads = [{ name: "Pilot", fuel: false, amount: 80 }];
    skyDemon.save(
      [route(EDAA, EDBB, { loads }), route(EDBB, EDCC, { loads })],
      { file: "Two", ago: 3600 },
    );
    await pilot.prepare();
    await pilot.depart(EDBB);
    await pilot.flyTo(EDBB);
    await pilot.land();
    await pilot.taxi(40);
    const says = (what) =>
      assert.ok(page.said("nextRouteCard").endsWith(": the cockpit " + what));
    says("and payload are then set");
    pilot.set({ "PAYLOAD STATION WEIGHT:1": 150 });
    await pilot.taxi(12);
    says("is then set");
    await pilot.park();
    await pilot.shutDown();
    assert.equal(cockpit.read("PAYLOAD STATION WEIGHT:1"), 150);
  },

  // Routes whose weight and balance nobody filled in in SkyDemon, or only
  // the seats.
  "a route of no fuel and payload, then saved with some": async (world) => {
    const { pilot, skyDemon } = world;
    const page = await unfilled(world, 0, "fuel and payload");
    const loads = [{ name: "Pilot", fuel: false, amount: 95 }];
    skyDemon.save(route(EDAA, EDBB, { loads }));
    await pilot.stand(30);
    const why = "SkyDemon's fuel and payload changed since the set-up";
    assert.equal(page.tells("loadedLine"), why);
    assert.equal(page.tells("needLine"), why);
    assert.match(page.said("statusBar"), /^Route loaded, cockpit set/);
  },
  "a route of no fuel, then saved with some and loaded, without a route plugin":
    withoutRoutePlugin(async (world) => {
      const { pilot, skyDemon, efb, cockpit } = world;
      const page = await unfilled(world, 95, "fuel");
      const browser = browserOf(world);
      browser.open();
      // By itself it loads the payload alone, as the fuel's unit isn't known.
      efb.log.expectError(/only partly loaded again/);
      const loads = [
        { name: "Main Tank", fuel: true, amount: 75 },
        { name: "Pilot", fuel: false, amount: 95 },
      ];
      skyDemon.save(route(EDAA, EDBB, { loads }));
      await pilot.stand(30);
      page.tap("load");
      await pilot.stand(15);
      assert.equal(Math.round(cockpit.fuelLitres()), 75);
      assert.doesNotMatch(page.said("setupNot"), /none in the route/);
      browser.shows(page);
      browser.close();
    }),

  // Another payload saved as the G1000 sets up the cockpit, which loads the
  // one it began with: SkyDemonConnect hands on which that was, also once it
  // was started again.
  "another payload saved as the G1000 sets up": async (world) => {
    const { pilot, skyDemon, skyDemonConnect, efb, cockpit } = world;
    const page = efb.open();
    const planned = (kg) =>
      route(EDAA, EDBB, {
        loads: [{ name: "Pilot", fuel: false, amount: kg }],
      });
    const aboard = () =>
      Math.round(cockpit.read("PAYLOAD STATION WEIGHT:1") / 2.20462);
    const why = "SkyDemon's fuel and payload changed since the set-up";
    skyDemon.save(planned(80), { ago: 3600 });
    await pilot.stand(30);
    pilot.powerOn();
    await pilot.stand(8);
    skyDemon.save(planned(95));
    await pilot.stand(40);
    assert.equal(aboard(), 80);
    assert.match(page.said("statusBar"), /^Route loaded, cockpit set/);
    assert.equal(page.tells("needLine"), why);
    assert.ok(page.shown("needButtons"));
    skyDemonConnect.restart();
    await pilot.stand(30);
    assert.equal(page.tells("needLine"), why);
    page.tap("loadHere");
    await pilot.stand(15);
    assert.equal(aboard(), 95);
    assert.equal(page.said("needLine"), "");
  },

  // The avionics' flight plan once the pilot changed it: SkyDemonConnect
  // hands it on to the pilot log, also as soon as it was started again.
  "a point removed in the avionics": async (world) => {
    const { pilot, skyDemon, skyDemonConnect, avionics: g1000, efb } = world;
    const page = efb.open();
    skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
    await pilot.prepare();
    await pilot.depart(EDBB);
    assert.match(page.said("log"), /VRP01 .*Total 14 NM/);
    g1000.loadApproach("ILS 36", [
      Object.assign({ ident: "OSPAK" }, along(EDBB, 190, 3)),
    ]);
    g1000.remove("VRP01");
    await world.run(25);
    const follows = () => {
      const log = page.said("log");
      assert.doesNotMatch(log, /VRP01/);
      assert.match(log, /\| Approach \| ILS 36 \| OSPAK \| /);
      assert.match(
        log,
        /Avionics' flight plan \d+ NM \| SkyDemon's plan 14 NM/,
      );
    };
    follows();
    skyDemonConnect.restart();
    for (let s = 0; s < 40; s += 4) {
      await world.run(4);
      follows();
    }
  },

  // Taps that must not act: those the EFB app doesn't fetch in time, as
  // between flights or while SkyDemonConnect is quit, and those on a page
  // that changed meanwhile.
  "taps in the browser that come too late": async (world) => {
    const { pilot, skyDemon, skyDemonConnect, avionics: g1000 } = world;
    const { server, sim, efb } = world;
    const browser = browserOf(world);
    skyDemon.save(route(EDAA, EDBB), { ago: 3600 });
    await pilot.prepare();
    browser.open();
    await pilot.stand(5);
    const { loads } = g1000;

    // Another route came since the window showed this one: its Send isn't
    // of that.
    skyDemon.save(route(EDAA, EDCC));
    await skyDemonConnect.asked("EFB");
    let id = browser.tap("send");
    await pilot.stand(3);
    assert.equal(browser.went(id), "changed");
    await pilot.stand(20);
    assert.deepEqual(g1000.flightPlan(), ["EDAA", "VRP01", "EDCC"]);
    assert.equal(g1000.loads, loads + 1);

    // In MSFS's menu, the app hands over nothing, and a tap from before is
    // dropped after 5 s, not done as the pilot flies on.
    const stillOn = () => {
      assert.match(browser.page.said("loadsSwitch"), /\| On/);
      assert.equal(efb.open().said("loadsSwitch").includes("| On"), true);
    };
    sim.setState(GAME_STATES.mainmenu);
    id = browser.tap("loadsSwitch");
    await pilot.stand(4);
    assert.equal(browser.went(id), "sent");
    await pilot.stand(3);
    assert.equal(browser.went(id), "lost");
    sim.setState(GAME_STATES.ingame);
    await pilot.stand(30);
    stillOn();

    // Nor is one done from right before SkyDemonConnect was started again,
    // nor one on the page from before it was.
    id = browser.tap("loadsSwitch");
    skyDemonConnect.restart();
    const old = browser.page.sent[0];
    server.tap("0000-aaaa", old);
    await pilot.stand(20);
    assert.equal(browser.went(id), "lost");
    assert.equal(browser.went("0000-aaaa"), "lost");
    stillOn();

    // The window still open is served again, and its taps count.
    id = browser.tap("loadsSwitch");
    await pilot.stand(3);
    assert.equal(browser.went(id), "done");
    assert.match(browser.page.said("loadsSwitch"), /\| Off/);
  },
};
