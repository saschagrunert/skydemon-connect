// Unit tests of the EFB app's cockpit set-up of a route saved again at
// its start, or another from there: the set again, of what it changed,
// not of what the pilot changed since. See load.js and efb-helpers.js.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { plain, firstSet, settle } = require("./load.js");
const { app, simFac, poll } = require("./efb-helpers.js");
const {
  LEVEL_ROUTE,
  autopilotSender,
  savedAgainRoute,
  NAV_FACILITIES,
  NAV_ROUTE,
  summedTanks,
  navSavedAgain,
  cockpitSender,
  missingSender,
  comEvents,
  stable,
} = require("./efb-cockpit-helpers.js");

test("Sender: a route saved again at its start sets again what it changed of the set-up, not what the pilot changed since", async () => {
  const box = { route: LEVEL_ROUTE };
  const { s, keys, values, all, logged } = autopilotSender(box);
  await poll(s);
  assert.deepEqual(keys, [3500]);
  const headings = () => all.filter(([e]) => e === "K:HEADING_BUG_SET");

  // The level changed in SkyDemon: the autopilot's altitude set again,
  // the heading bug not.
  box.route = savedAgainRoute(1, 5500, 50);
  await poll(s);
  assert.deepEqual(keys, [3500, 5500]);
  assert.equal(headings().length, 1);
  assert.equal(
    s.setupStatus.get(),
    "Cockpit set again 01:00Z (the route changed): ALT 5500",
  );
  assert.deepEqual(plain(s.setupLines.get()), [
    "Autopilot altitude 5,500 ft: the route's first leg, changed with the route",
  ]);
  assert.match(
    logged.log.join("\n"),
    /cockpit set-up: Autopilot altitude 5,500 ft: the route's first leg, changed with the route/,
  );

  // Saved again unchanged, as another route ID: nothing, said in the
  // log.
  const n = all.length;
  box.route = Object.assign({}, box.route, {
    id: "r9",
    savedAt: box.route.savedAt + 30000,
  });
  await poll(s);
  assert.equal(all.length, n);
  assert.match(
    logged.log.join("\n"),
    /as the route changed: nothing it set up changed/,
  );

  // The pilot set the altitude since, the first leg changed too: the
  // pilot's altitude stays, the heading bug is set again.
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 7000;
  box.route = savedAgainRoute(2, 6500, 50.3);
  await poll(s);
  assert.deepEqual(keys, [3500, 5500]);
  assert.equal(headings().length, 2);
  const lines = s.setupLines.get();
  assert.ok(
    lines.includes(
      "ALT 7000 stays, not set to 6500: you changed it after the set-up",
    ),
    lines.join("\n"),
  );
  assert.ok(
    lines.some(
      (l) =>
        l.startsWith("Heading bug ") && l.endsWith(", changed with the route"),
    ),
  );
  assert.match(
    s.setupStatus.get(),
    /^Cockpit set again 01:00Z \(the route changed\): HDG /,
  );

  const m = all.length;
  // Once flown: nothing set again.
  s.seen.flew = true;
  box.route = savedAgainRoute(4, 2500, 50);
  await poll(s);
  assert.equal(all.length, m);
});

test("sameStart: a route of whatever file from the start of the one set up, not the airport alone", () => {
  const { sameStart } = app();
  const at = (lat) =>
    LEVEL_ROUTE.points.map((p, i) =>
      i === 0 ? Object.assign({}, p, { lat }) : p,
    );
  const route = (own) => Object.assign({}, LEVEL_ROUTE, own);
  assert.equal(sameStart(route({ id: "x" }), LEVEL_ROUTE), true);
  assert.equal(sameStart(route({ points: at(50.0005) }), LEVEL_ROUTE), true);
  assert.equal(sameStart(route({ points: at(50.002) }), LEVEL_ROUTE), false);
  assert.equal(
    sameStart(route({ name: "Cc - Dd", routeNumber: 2 }), LEVEL_ROUTE),
    true,
  );
  assert.equal(sameStart(route({ id: "airport:EDAA" }), LEVEL_ROUTE), false);
  assert.equal(sameStart(route({}), null), false);
});

test("Sender: another route from the same start sets again what it changes, not the heading bug the pilot turned", async () => {
  const box = { route: LEVEL_ROUTE };
  const { s, keys, values, all } = autopilotSender(box);
  await poll(s);
  assert.deepEqual(keys, [3500]);
  // To another destination, of another file, its first leg another way.
  const other = (minutes, feet, lat) =>
    Object.assign(savedAgainRoute(minutes, feet, lat), {
      name: "Aa - Cc",
      routeNumber: 2,
    });
  box.route = other(1, 2500, 50.3);
  await poll(s);
  assert.deepEqual(keys, [3500, 2500]);
  assert.match(
    s.setupStatus.get(),
    /^Cockpit set again 01:00Z \(the route changed\): ALT 2500, HDG /,
  );
  const headings = () => all.filter(([e]) => e === "K:HEADING_BUG_SET").length;
  assert.equal(headings(), 2);
  values["AUTOPILOT HEADING LOCK DIR:1"] = 180;
  box.route = other(2, 4500, 50);
  await poll(s);
  assert.deepEqual(keys, [3500, 2500, 4500]);
  assert.equal(headings(), 2);
  assert.ok(
    s.setupLines
      .get()
      .some((l) => l.startsWith("HDG 180 stays, not set to 090: ")),
    s.setupLines.get().join("\n"),
  );
});

test("Sender: another route from the same start without an altitude or an NDB says once that the set-up's stay, not the altitude the pilot changed", async () => {
  // To EDBB direct, its first leg as before, without altitudes.
  const direct = (n) =>
    Object.assign({}, NAV_ROUTE, {
      id: "d" + n,
      name: "Aa - Dd",
      savedAt: NAV_ROUTE.savedAt + n * 60000,
      points: NAV_ROUTE.points
        .filter((p) => p.lon !== 7.5)
        .map((p) => Object.assign({}, p, { levelFt: 0 })),
    });
  for (const own of [false, true]) {
    const box = { route: NAV_ROUTE };
    const { s, keys, values } = cockpitSender(box);
    await poll(s);
    assert.deepEqual(keys, [4500]);
    if (own) {
      values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 6000;
    }
    box.route = direct(1);
    await poll(s);
    const stays = () => s.setupLines.get().filter((l) => /^A.* stays/.test(l));
    assert.deepEqual(plain(stays()), [
      ...(own ? [] : ["ALT 4500 stays: no altitude on the route now"]),
      "ADF 340.5 stays: no NDB on the route now",
    ]);
    // Saved again unchanged: nothing said again.
    const latest = s.setup.latest;
    box.route = direct(2);
    await poll(s);
    assert.equal(s.setup.latest, latest);
    // An altitude after all: set, over the set-up's alone.
    box.route = Object.assign(savedAgainRoute(3, 5500, 50), { name: "Aa" });
    await poll(s);
    assert.deepEqual(keys, own ? [4500] : [4500, 5500]);
  }
});

test("Sender: a route saved again with an altitude or an NDB it didn't have sets them, not over what the pilot changed since", async () => {
  const ALT = "AUTOPILOT ALTITUDE LOCK VAR:1";
  const ADF = "ADF STANDBY FREQUENCY:1";
  const without = Object.assign({}, NAV_ROUTE, {
    levelFt: 0,
    points: NAV_ROUTE.points
      .filter((p) => p.lon !== 7.5)
      .map((p) => Object.assign({}, p, { levelFt: 0 })),
  });
  for (const own of [false, true]) {
    const box = { route: without };
    const { s, keys, values } = cockpitSender(box, {
      [ALT]: 10000,
      [ADF]: 200,
    });
    await poll(s);
    const lines = () => plain(s.setupLines.get());
    assert.deepEqual(keys, []);
    assert.ok(
      lines().includes("Autopilot altitude not set: no altitude in the route"),
    );
    assert.ok(lines().includes("ADF not set: no NDB on the route"));
    if (own) {
      values[ALT] = 7700;
      values[ADF] = 300;
    }
    box.route = navSavedAgain(1, 20);
    await poll(s);
    assert.deepEqual(keys, own ? [] : [4500]);
    assert.equal(values[ADF], own ? 300 : 340.5);
    assert.deepEqual(
      lines().filter((l) => /^A/.test(l)),
      own
        ? [
            "ALT 7700 stays, not set to 4500: changed after the set-up",
            "ADF 300.0 stays, not set to 340.5: changed after the set-up",
          ]
        : [
            "Autopilot altitude 4,500 ft: the route's first leg, changed with the route",
            "ADF standby 340.5 DR: the route's first NDB, changed with the route",
          ],
    );
  }
});

test("Sender: an altitude left out as the route got one, for an altitude hold, stays out as it is saved again", async () => {
  // Its first leg alone at feet, none in another place either.
  const at = (minutes, feet) =>
    Object.assign(savedAgainRoute(minutes, feet, 50), { levelFt: 0 });
  const box = { route: at(1, 0) };
  const { s, keys, values } = autopilotSender(box);
  await poll(s);
  values["AUTOPILOT ALTITUDE LOCK"] = 1;
  box.route = at(2, 5500);
  await poll(s);
  values["AUTOPILOT ALTITUDE LOCK"] = 0;
  box.route = at(3, 6500);
  await poll(s);
  assert.deepEqual(keys, []);
});

test("Sender: another route from the same start that comes while a tap's set-up of the one before looks for its departure is set, not that one over it", async () => {
  // The first set-up read back, or, reading, before that.
  for (const reading of [false, true]) {
    const box = { route: LEVEL_ROUTE };
    if (reading) {
      box.caught = {};
    }
    const { s, keys, notes } = autopilotSender(box);
    let release = () => {};
    const held = new Promise((r) => {
      release = r;
    });
    const departure = s.setup.withDeparture;
    s.setup.withDeparture = async function (w) {
      if (w.renew) {
        await held;
      }
      return departure.call(this, w);
    };
    await poll(s);
    assert.equal(!s.setup.applied, reading);
    const read = reading ? box.caught[2000] : () => {};
    s.sendNewest();
    box.route = savedAgainRoute(1, 5500, 50);
    await poll(s);
    release();
    await settle();
    read();
    await settle();
    await poll(s);
    assert.deepEqual(keys, [3500, 5500], String(reading));
    assert.ok(
      notes.includes("Cockpit not set up anew: another route came"),
      notes.join("\n"),
    );
  }
});

test("Sender: a set again done looking for its departure sets nothing once the aircraft taxies, the set-up is off or another route came", async () => {
  for (const [what, since] of [
    ["none", () => {}],
    ["taxiing", (t) => (t.values["GROUND VELOCITY"] = 10)],
    ["off", (t) => (t.s.setup.on = false)],
    [
      "another route",
      (t) => {
        const points = NAV_ROUTE.points.slice(1);
        const other = { ...NAV_ROUTE, id: "o", points };
        t.s.setup.set(other, null, [], () => true, false);
      },
    ],
  ]) {
    let release = () => {};
    // No airport at the start, so that each looks for it: searches 1 to 3
    // are the set-up's and its route's, 4 and 5 the saved one's, 6 the set
    // again's.
    const box = {
      route: NAV_ROUTE,
      misses: Infinity,
      holdAt: 6,
      release: new Promise((r) => {
        release = r;
      }),
    };
    const t = missingSender(box);
    await poll(t.s);
    assert.deepEqual(t.keys, [4500], what);
    box.route = {
      ...navSavedAgain(1, 20),
      points: NAV_ROUTE.points.map((p, i) =>
        i === 1 ? { ...p, levelFt: 5500 } : p,
      ),
    };
    await poll(t.s);
    assert.equal(box.searches, 6, what);
    since(t);
    release();
    await settle();
    assert.deepEqual(t.keys, what === "none" ? [4500, 5500] : [4500], what);
  }
});

test("Sender: a route saved again within the set-up's read again is set again, which that read leaves alone", async () => {
  const box = { route: LEVEL_ROUTE, caught: {} };
  box.timers = [15000, 1000, 2000];
  const { s, keys, logged } = autopilotSender(box);
  await poll(s);
  assert.deepEqual(keys, [3500]);
  const first = box.caught[10000];
  delete box.caught[10000];
  box.route = savedAgainRoute(1, 5500, 50);
  await poll(s);
  assert.deepEqual(keys, [3500, 5500]);
  // The set-up's read again, 10 s after it: ALT is the set again's.
  first();
  await settle();
  assert.deepEqual(keys, [3500, 5500]);
  assert.doesNotMatch(logged.log.join("\n"), /went back/);
  // The set again's own read again: unchanged, nothing more said.
  box.caught[10000]();
  await settle();
  assert.equal(
    s.setupStatus.get(),
    "Cockpit set again 01:00Z (the route changed): ALT 5500",
  );
});

test("Sender: a route saved again within the read again sets its level where the old one wasn't taken, never the old", async () => {
  // The autopilot ignores its first two sets, as it boots, the set-up's
  // and the one sent again: ALT not taken.
  const box = { route: LEVEL_ROUTE, caught: {} };
  box.timers = [15000, 1000, 2000, 500];
  const { s, keys, values } = autopilotSender(box);
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 2000;
  firstSet(values, "K:AP_ALT_VAR_SET_ENGLISH", () => {}, 2);
  await poll(s);
  assert.equal(
    s.setupStatus.get(),
    "Cockpit set 01:00Z: HDG 090; not taken: ALT",
  );
  const first = box.caught[10000];
  delete box.caught[10000];
  // Saved again at 5500 ft before the set-up's read again: set, and
  // that read leaves it alone.
  box.route = savedAgainRoute(1, 5500, 50);
  await poll(s);
  assert.deepEqual(keys, [3500, 3500, 5500]);
  assert.equal(
    s.setupStatus.get(),
    "Cockpit set again 01:00Z (the route changed): ALT 5500",
  );
  first();
  await settle();
  assert.deepEqual(keys, [3500, 3500, 5500]);
  assert.equal(values["AUTOPILOT ALTITUDE LOCK VAR:1"], 5500);
  assert.doesNotMatch(s.setup.state, /didn't take it at first/);

  // Moved by the aircraft itself before the read again, e.g. as it
  // boots, then saved again: it stays, said neutrally, not as the
  // pilot's, and the read again leaves it to the set again.
  const moved = { route: LEVEL_ROUTE, caught: {} };
  moved.timers = [15000, 1000, 2000, 500];
  const m = autopilotSender(moved);
  m.values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 2000;
  firstSet(m.values, "K:AP_ALT_VAR_SET_ENGLISH", () => {}, 2);
  await poll(m.s);
  const movedFirst = moved.caught[10000];
  delete moved.caught[10000];
  m.values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 4000;
  moved.route = savedAgainRoute(1, 5500, 50);
  await poll(m.s);
  assert.deepEqual(m.keys, [3500, 3500]);
  const movedLines = m.s.setupLines.get();
  assert.ok(
    movedLines.includes(
      "ALT 4000 stays, not set to 5500: changed after the set-up",
    ),
    movedLines.join("\n"),
  );
  assert.doesNotMatch(movedLines.join("\n"), /you changed it/);
  movedFirst();
  await settle();
  assert.deepEqual(m.keys, [3500, 3500]);

  // Never taken, saved again after the read again: the new level is
  // set, as one the aircraft still holds as it was read; not where the
  // pilot changed it since. Each sent twice, the second as the first
  // didn't move it.
  for (const pilot of [false, true]) {
    const late = { route: LEVEL_ROUTE, caught: {} };
    late.timers = [15000, 1000, 2000, 500];
    const t = autopilotSender(late, true);
    await poll(t.s);
    late.caught[10000]();
    await settle();
    late.caught[10000]();
    await settle();
    assert.deepEqual(t.keys, Array(4).fill(3500));
    assert.match(t.s.setupStatus.get(), /; not taken: ALT$/);
    if (pilot) {
      t.values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 7000;
    }
    late.route = savedAgainRoute(1, 5500, 50);
    await poll(t.s);
    if (pilot) {
      assert.deepEqual(t.keys, Array(4).fill(3500));
      assert.ok(
        t.s.setupLines
          .get()
          .includes(
            "ALT 7000 stays, not set to 5500: changed after the set-up",
          ),
      );
    } else {
      assert.deepEqual(t.keys, Array(4).fill(3500).concat(5500, 5500));
      assert.equal(
        t.s.setupStatus.get(),
        "Cockpit set again 01:00Z (the route changed): not taken: ALT",
      );
    }
  }
});

test("Sender: a route saved again sets its level over one changed meanwhile, never the old, and over what the re-check left", async () => {
  // ALT read back at a third value, the aircraft's after it was taken:
  // changed meanwhile. Saved again before the re-check: the new level
  // is set, the old one never.
  const box = { route: LEVEL_ROUTE, caught: {} };
  box.timers = [15000, 1000];
  const { s, keys, values } = autopilotSender(box);
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 2000;
  await poll(s);
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 6000;
  box.caught[2000]();
  await settle();
  assert.ok(
    s.setupLines
      .get()
      .includes("Autopilot altitude 3,500 ft: changed to 6,000 ft meanwhile"),
  );
  const first = box.caught[10000];
  delete box.caught[10000];
  box.route = savedAgainRoute(1, 5500, 50);
  await poll(s);
  box.caught[2000]();
  await settle();
  assert.deepEqual(keys, [3500, 5500]);
  first();
  await settle();
  assert.deepEqual(keys, [3500, 5500]);
  assert.equal(values["AUTOPILOT ALTITUDE LOCK VAR:1"], 5500);

  // Put back while taxiing, not set again: a save after it, stopped,
  // sets the new level, as the aircraft still holds what it put back.
  const taxi = { route: LEVEL_ROUTE, caught: {} };
  taxi.timers = [15000, 1000, 2000];
  const t = autopilotSender(taxi);
  await poll(t.s);
  t.values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 2000;
  t.values["GROUND VELOCITY"] = 8;
  taxi.caught[10000]();
  await settle();
  assert.match(t.s.setupStatus.get(), /; not taken: ALT$/);
  t.values["GROUND VELOCITY"] = 0;
  taxi.route = savedAgainRoute(1, 5500, 50);
  await poll(t.s);
  assert.deepEqual(t.keys, [3500, 5500]);
  assert.doesNotMatch(t.s.setupLines.get().join("\n"), /you changed it/);
});

test("Sender: a set again's read again says what didn't stay, as a set again", async () => {
  const box = { route: LEVEL_ROUTE, caught: {} };
  box.timers = [15000, 1000, 2000];
  const { s, keys, values } = autopilotSender(box);
  await poll(s);
  delete box.caught[10000];
  box.route = savedAgainRoute(1, 5500, 50);
  await poll(s);
  assert.deepEqual(keys, [3500, 5500]);
  // The aircraft puts back what it held, also when set again.
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 3500;
  box.caught[10000]();
  await settle();
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 3500;
  box.caught[10000]();
  await settle();
  assert.deepEqual(keys, [3500, 5500, 5500]);
  assert.equal(
    s.setupStatus.get(),
    "Cockpit set again 01:00Z (the route changed): not taken: ALT",
  );
  // What was set before it is still told.
  assert.match(s.setupEarlier[0], /^Autopilot altitude 3,500 ft/);
  assert.equal(
    s.setup.state.split("\n")[0],
    "Cockpit set again; not taken: ALT",
  );
});

test("Sender: a route saved again during a set again is set again after it, by what that set", async () => {
  const box = { route: LEVEL_ROUTE, caught: {} };
  box.timers = [15000, 1000];
  const { s, keys } = autopilotSender(box);
  await poll(s);
  box.caught[2000]();
  await settle();
  assert.deepEqual(keys, [3500]);
  // Saved again, and once more while that set again reads back.
  box.route = savedAgainRoute(1, 5500, 50);
  await poll(s);
  assert.deepEqual(keys, [3500, 5500]);
  box.route = savedAgainRoute(2, 6500, 50);
  await poll(s);
  assert.deepEqual(keys, [3500, 5500]);
  box.caught[2000]();
  await settle();
  assert.deepEqual(keys, [3500, 5500, 6500]);
  box.caught[2000]();
  await settle();
  const lines = s.setupLines.get();
  assert.ok(!lines.some((l) => / stays, /.test(l)), lines.join("\n"));
  assert.equal(
    s.setupStatus.get(),
    "Cockpit set again 01:00Z (the route changed): ALT 6500",
  );
});

test("Sender: a route saved again while taxiing or with the set-up off is set again once both end, before the aircraft has flown", async () => {
  const box = { route: LEVEL_ROUTE };
  const { s, keys, values } = autopilotSender(box);
  await poll(s);
  const saved = savedAgainRoute(1, 5500, 50);
  box.route = Object.assign({}, saved, { cockpitSetup: false });
  await poll(s);
  await poll(s);
  assert.deepEqual(keys, [3500]);
  // On again: at the next poll after the answer that says so.
  box.route = saved;
  await poll(s);
  await poll(s);
  assert.deepEqual(keys, [3500, 5500]);
  // Taxiing slowly, then stopped.
  values["GROUND VELOCITY"] = 10;
  box.route = savedAgainRoute(2, 6500, 50);
  await poll(s);
  assert.deepEqual(keys, [3500, 5500]);
  values["GROUND VELOCITY"] = 0;
  await poll(s);
  assert.deepEqual(keys, [3500, 5500, 6500]);
  // Flown meanwhile: given up.
  values["GROUND VELOCITY"] = 10;
  box.route = savedAgainRoute(3, 7500, 50);
  await poll(s);
  s.seen.flew = true;
  values["GROUND VELOCITY"] = 0;
  await poll(s);
  assert.deepEqual(keys, [3500, 5500, 6500]);
});

test("Sender: a save again with only the rules changed in SkyDemon says so, of COM1's standby too", async () => {
  const box = {
    route: NAV_ROUTE,
    facilities: [
      Object.assign(simFac("A", "EDAA", 50, 7), {
        frequencies: [
          { type: 8, freqMHz: 120.4, name: "APPROACH" },
          { type: 11, freqMHz: 124.4, name: "" },
          { type: 6, freqMHz: 118.1, name: "TOWER" },
        ],
      }),
    ].concat(NAV_FACILITIES.slice(1)),
  };
  const { s, values } = cockpitSender(box);
  await poll(s);
  assert.equal(values["COM STANDBY FREQUENCY:1"], 124.4);
  box.route = Object.assign(navSavedAgain(1, 20), { vfr: false });
  await poll(s);
  await settle();
  assert.equal(values["COM STANDBY FREQUENCY:1"], 120.4);
  assert.ok(
    s.setupLines
      .get()
      .includes(
        "COM1 standby Approach 120.400: EDAA's, of the sim's airport data, changed with the route",
      ),
    s.setupLines.get().join("\n"),
  );
  assert.match(
    s.setupStatus.get(),
    /^Cockpit set again 01:00Z \(the route changed\)/,
  );

  // The rules and the ATIS changed: COM alone on the summary, still
  // SkyDemon's.
  const frequencies = [
    { type: 1, freqMHz: 123.13, name: "ATIS" },
    { type: 8, freqMHz: 120.4, name: "APPROACH" },
    { type: 11, freqMHz: 124.4, name: "" },
    { type: 6, freqMHz: 118.1, name: "TOWER" },
  ];
  const both = {
    route: NAV_ROUTE,
    facilities: [
      Object.assign(simFac("A", "EDAA", 50, 7), { frequencies }),
    ].concat(NAV_FACILITIES.slice(1)),
  };
  const t = cockpitSender(both);
  await poll(t.s);
  frequencies.shift();
  both.route = Object.assign(navSavedAgain(1, 20), { vfr: false });
  await poll(t.s);
  await settle();
  assert.equal(
    t.s.setupStatus.get(),
    "Cockpit set again 01:00Z (the route changed): COM GUARD",
  );
  assert.deepEqual(
    plain(t.s.setupLines.get()).filter((l) => l.startsWith("COM")),
    [
      "COM2 guard 121.500, changed in the sim",
      "COM1 standby Approach 120.400: EDAA's, of the sim's airport data, changed with the route",
    ],
  );
});

test("Sender: a VFR route saved as IFR at a field with neither Tower nor Ground puts Delivery on COM1, and says the route changed it", async () => {
  const box = {
    route: NAV_ROUTE,
    facilities: [
      Object.assign(simFac("A", "EDAA", 50, 7), {
        frequencies: [
          { type: 7, freqMHz: 121.7, name: "CLEARANCE" },
          { type: 4, freqMHz: 122.8, name: "CTAF" },
        ],
      }),
    ].concat(NAV_FACILITIES.slice(1)),
  };
  const { s, values } = cockpitSender(box);
  await poll(s);
  const radio = () => [
    values["COM ACTIVE FREQUENCY:1"],
    values["COM STANDBY FREQUENCY:1"],
  ];
  assert.deepEqual(radio(), [122.8, 121.7]);
  box.route = Object.assign(navSavedAgain(1, 20), { vfr: false });
  await poll(s);
  await settle();
  assert.deepEqual(radio(), [121.7, 122.8]);
  const of = ": EDAA's, of the sim's airport data, changed with the route";
  assert.deepEqual(
    plain(s.setupLines.get()).filter((l) => l.startsWith("COM")),
    ["COM1 Delivery 121.700" + of, "COM1 standby CTAF 122.800" + of],
  );
});

test("Sender: a save again leaves COM2's active the pilot tuned, as the ATIS went from the sim's data, and its standby", async () => {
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
  values["COM ACTIVE FREQUENCY:2"] = 119.0;
  frequencies.shift();
  all.length = 0;
  box.route = navSavedAgain(1, 20);
  await poll(s);
  await settle();
  assert.deepEqual(
    comEvents(all).filter(([e]) => /^K:COM2_/.test(e)),
    [],
  );
  assert.equal(values["COM ACTIVE FREQUENCY:2"], 119.0);
  assert.equal(values["COM STANDBY FREQUENCY:2"], 121.5);
  assert.deepEqual(
    plain(s.setupLines.get()).filter((l) => l.startsWith("COM2")),
    ["COM2 119.000 stays, not set to 121.500: you changed it after the set-up"],
  );
});

test("Sender: a save again that sets only what the sim's airport data changed says so on the status line", async () => {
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
  frequencies.shift();
  all.length = 0;
  box.route = navSavedAgain(1, 20);
  await poll(s);
  await settle();
  assert.deepEqual(
    comEvents(all).filter(([e]) => /^K:COM2_/.test(e)),
    [["K:COM2_RADIO_SET_HZ", 121500000]],
  );
  assert.equal(values["COM ACTIVE FREQUENCY:2"], 121.5);
  assert.equal(
    s.setupStatus.get(),
    "Cockpit set again 01:00Z (changed in the sim): COM GUARD",
  );
  assert.deepEqual(plain(s.setupLines.get()), [
    "COM2 guard 121.500, changed in the sim",
  ]);
});

test("Sender: a save again's status line says the sim's data changed by what it set again alone, as the route plugin's", async () => {
  const run = async (before, level) => {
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
    const t = cockpitSender(box);
    await poll(t.s);
    before(t.values);
    frequencies.shift();
    box.route = navSavedAgain(1, 20);
    box.route.points = box.route.points.map((p) =>
      p.levelFt ? Object.assign({}, p, { levelFt: level }) : p,
    );
    await poll(t.s);
    await settle();
    return t;
  };
  // The altitude kept as the pilot's, guard set: of the sim's data.
  const alt = await run((v) => {
    v["AUTOPILOT ALTITUDE LOCK VAR:1"] = 6000;
  }, 5500);
  assert.equal(
    alt.s.setupStatus.get(),
    "Cockpit set again 01:00Z (changed in the sim): COM GUARD",
  );
  assert.deepEqual(plain(alt.s.setupLines.get()), [
    "COM2 guard 121.500, changed in the sim",
    "ALT 6000 stays, not set to 5500: you changed it after the set-up",
  ]);
  // COM2 alone, kept as the pilot's: nothing set again, of SkyDemon's.
  const com = await run((v) => {
    v["COM ACTIVE FREQUENCY:2"] = 119.0;
  }, 4500);
  assert.equal(
    com.s.setupStatus.get(),
    "Cockpit set again 01:00Z (the route changed): nothing set",
  );
  assert.deepEqual(plain(com.s.setupLines.get()), [
    "COM2 119.000 stays, not set to 121.500: you changed it after the set-up",
  ]);
});

test("Sender: a save again that sets only a COM standby, which the summary doesn't name, says nothing set, as the route plugin's", async () => {
  const frequencies = [
    { type: 1, freqMHz: 123.13, name: "ATIS" },
    { type: 7, freqMHz: 121.855, name: "DELIVERY" },
    { type: 5, freqMHz: 121.9, name: "GROUND" },
  ];
  const box = {
    route: NAV_ROUTE,
    facilities: [
      Object.assign(simFac("A", "EDAA", 50, 7), { frequencies }),
    ].concat(NAV_FACILITIES.slice(1)),
  };
  const { s, all, values } = cockpitSender(box);
  await poll(s);
  frequencies[2] = { type: 5, freqMHz: 121.8, name: "GROUND" };
  all.length = 0;
  box.route = navSavedAgain(1, 20);
  await poll(s);
  await settle();
  assert.deepEqual(comEvents(all), [["K:COM_STBY_RADIO_SET_HZ", 121800000]]);
  assert.equal(values["COM STANDBY FREQUENCY:1"], 121.8);
  assert.deepEqual(plain(s.setupLines.get()), [
    "COM1 standby Ground 121.800: EDAA's, of the sim's airport data, changed in the sim",
  ]);
  assert.equal(
    s.setupStatus.get(),
    "Cockpit set again 01:00Z (the route changed): nothing set",
  );
});

test("Sender: a save again's read again tells the cause as the save again did", async () => {
  for (const vfr of [true, false]) {
    const frequencies = [
      { type: 1, freqMHz: 123.13, name: "ATIS" },
      { type: 8, freqMHz: 120.4, name: "APPROACH" },
      { type: 11, freqMHz: 124.4, name: "" },
      { type: 6, freqMHz: 118.1, name: "TOWER" },
    ];
    const box = {
      route: NAV_ROUTE,
      caught: {},
      timers: [15000, 1000, 2000],
      facilities: [
        Object.assign(simFac("A", "EDAA", 50, 7), { frequencies }),
      ].concat(NAV_FACILITIES.slice(1)),
    };
    const { s, values } = cockpitSender(box);
    await poll(s);
    delete box.caught[10000];
    // Guard not taken at first, as the radio boots: set again by the
    // read again.
    firstSet(values, "K:COM2_RADIO_SET_HZ", () => {});
    frequencies.shift();
    box.route = Object.assign(navSavedAgain(1, 20), { vfr });
    await poll(s);
    await settle();
    const cause = vfr ? "(changed in the sim)" : "(the route changed)";
    assert.equal(
      s.setupStatus.get(),
      "Cockpit set again 01:00Z " + cause + ": not taken: COM2",
    );
    // Read again, set again, and read once more.
    for (let i = 0; i < 2 && box.caught[10000]; i++) {
      const next = box.caught[10000];
      delete box.caught[10000];
      next();
      await settle();
    }
    assert.equal(values["COM ACTIVE FREQUENCY:2"], 121.5);
    assert.equal(
      s.setupStatus.get(),
      "Cockpit set again 01:00Z " + cause + ": COM GUARD",
    );
  }
});

test("cockpit set-up: a read again of a set-up a set again replaced since leaves the set again's summary", async () => {
  const box = { route: NAV_ROUTE, urls: [], caught: {} };
  box.timers = [15000, 1000, 2000];
  const { s, values } = cockpitSender(box);
  await poll(s);
  const first = box.caught[10000];
  delete box.caught[10000];
  // Saved again with a new level within the set-up's read again.
  box.route = Object.assign({}, NAV_ROUTE, {
    id: "n1",
    savedAt: NAV_ROUTE.savedAt + 60000,
    points: NAV_ROUTE.points.map((p, i) =>
      i > 0 && i < 4 ? Object.assign({}, p, { levelFt: 5500 }) : p,
    ),
  });
  await poll(s);
  assert.equal(values["AUTOPILOT ALTITUDE LOCK VAR:1"], 5500);
  const head = s.setup.state.split("\n")[0];
  assert.match(head, /^Cockpit set again: ALT 5500/);
  delete box.caught[10000];
  // The GTN puts back COM1 as it boots: the set-up's read again sets it
  // again, but its summary, of the ALT it had set, isn't shown.
  values["COM ACTIVE FREQUENCY:1"] = 124.85;
  first();
  await settle();
  box.caught[10000]();
  await settle();
  assert.equal(values["AUTOPILOT ALTITUDE LOCK VAR:1"], 5500);
  assert.equal(s.setup.state.split("\n")[0], head);
  assert.match(s.setupStatus.get(), /^Cockpit set again 01:00Z/);
});

test("cockpit set-up: a set again that keeps only the pilot's values says so as a set again", async () => {
  const box = { route: LEVEL_ROUTE };
  const { s, values } = autopilotSender(box);
  await poll(s);
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 7000;
  box.route = savedAgainRoute(1, 5500, 50);
  await poll(s);
  assert.equal(
    s.setup.state,
    "Cockpit set again: nothing set\n" +
      "ALT 7000 stays, not set to 5500: you changed it after the set-up",
  );
  assert.equal(
    s.setupStatus.get(),
    "Cockpit set again 01:00Z (the route changed): nothing set",
  );
});

test("cockpit set-up: a set again waiting is forgotten as another route takes over", async () => {
  const box = { route: LEVEL_ROUTE };
  const { s, keys, values } = autopilotSender(box);
  await poll(s);
  values["GROUND VELOCITY"] = 10;
  box.route = savedAgainRoute(1, 5500, 50);
  await poll(s);
  assert.deepEqual(keys, [3500]);
  assert.notEqual(s.setup.againFor, null);
  // Of another route: kept.
  s.setup.forget(Object.assign({}, LEVEL_ROUTE, { id: "other" }));
  assert.notEqual(s.setup.againFor, null);
  s.setup.forget();
  assert.equal(s.setup.againFor, null);
  values["GROUND VELOCITY"] = 0;
  await poll(s);
  assert.deepEqual(keys, [3500]);
});

test("cockpit set-up: a value a set again kept as the pilot's stays for the flight, also by the set-up's read again", async () => {
  const box = { route: LEVEL_ROUTE, caught: {} };
  box.timers = [15000, 1000, 2000];
  const { s, keys, values } = autopilotSender(box);
  await poll(s);
  assert.deepEqual(keys, [3500]);
  const first = box.caught[10000];
  delete box.caught[10000];
  // The pilot sets ALT within the set-up's read again, then saves the
  // route again with another level.
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 7000;
  box.route = savedAgainRoute(1, 5500, 50);
  await poll(s);
  assert.deepEqual(keys, [3500]);
  first();
  await settle();
  assert.deepEqual(keys, [3500]);
  assert.equal(values["AUTOPILOT ALTITUDE LOCK VAR:1"], 7000);
  // Saved again once more: the pilot's still, said no more.
  box.route = savedAgainRoute(2, 6500, 50);
  await poll(s);
  assert.deepEqual(keys, [3500]);
  assert.equal(
    s.setup.state,
    "Cockpit set again: nothing set\n" +
      "ALT 7000 stays, not set to 5500: you changed it after the set-up",
  );
});

test("cockpit set-up: a set again queued gives up as a route from elsewhere comes", async () => {
  const box = { route: LEVEL_ROUTE, caught: {} };
  box.timers = [15000, 1000];
  const { s, keys } = autopilotSender(box);
  await poll(s);
  box.caught[2000]();
  await settle();
  box.route = savedAgainRoute(1, 5500, 50);
  await poll(s);
  assert.deepEqual(keys, [3500, 5500]);
  // Queued behind the one running, then a route from elsewhere.
  box.route = savedAgainRoute(2, 6500, 50);
  await poll(s);
  s.setup.set(
    Object.assign({}, LEVEL_ROUTE, {
      id: "other",
      name: "Other",
      points: LEVEL_ROUTE.points.slice(1),
    }),
    null,
    [],
    () => true,
    false,
  );
  box.caught[2000]();
  await settle();
  assert.deepEqual(keys, [3500, 5500]);
});

test("cockpit set-up: the route saved again set up once more keeps its set again waiting", async () => {
  const box = { route: LEVEL_ROUTE };
  const { s, keys, values } = autopilotSender(box);
  await poll(s);
  values["GROUND VELOCITY"] = 10;
  const saved = savedAgainRoute(1, 5500, 50);
  box.route = saved;
  await poll(s);
  assert.notEqual(s.setup.againFor, null);
  assert.equal(await s.setup.set(saved, null, [], () => true, false), null);
  assert.notEqual(s.setup.againFor, null);
  values["GROUND VELOCITY"] = 0;
  await poll(s);
  assert.deepEqual(keys, [3500, 5500]);
});

test("Sender: a route saved again while a set-up's load reads back waits for its end, then loads again", async () => {
  const box = { route: NAV_ROUTE, caught: {}, timers: [15000, 1000] };
  const { s, values } = cockpitSender(box);
  summedTanks(values, 19.85);
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
  assert.equal(typeof box.caught[2000], "function");
  box.route = navSavedAgain(7, 30);
  await poll(s);
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 10);
  assert.equal(s.resyncFor, null);
  box.timers.push(2000);
  box.caught[2000]();
  await settle();
  await poll(s);
  await poll(s);
  assert.equal(values["FUEL TANK LEFT MAIN QUANTITY"], 15);
  assert.equal(
    s.loadReport,
    "Fuel and payload loaded again at 01:00Z, changed in SkyDemon: fuel 113.6 L (30.0 gal); payload on 2 stations",
  );
});

test("Sender: a route saved again with the avionics off sets again once their power lasted, over what they started with, not over the pilot's", async () => {
  const BUS = "ELECTRICAL AVIONICS BUS VOLTAGE";
  const ALT = "AUTOPILOT ALTITUDE LOCK VAR:1";
  const BUG = "AUTOPILOT HEADING LOCK DIR:1";
  // since: what the aircraft holds once the avionics are off, booted, as
  // they started, after, once that has lasted; then what the route saved
  // again leaves there, and whether another saved after it is set.
  const PILOT = "you changed it after the set-up";
  for (const [name, { since, booted, after, want, stays, before }] of [
    ["kept", { want: 5500 }],
    ["booted", { booted: 100, want: 5500 }],
    ["booted before the save", { booted: 100, want: 5500, before: true }],
    ["the pilot's in the dark", { since: 7000, want: 7000, stays: 7000 }],
    [
      "the pilot's in the dark, then booted",
      { since: 7000, booted: 100, want: 100, stays: 100 },
    ],
    [
      "the pilot's after they started",
      { booted: 100, after: 7000, want: 7000, stays: 7000 },
    ],
  ]) {
    const box = {
      route: LEVEL_ROUTE,
      caught: {},
      timers: [15000, 1000, 2000, 500],
    };
    const { s, keys, values, all, logged } = autopilotSender(box);
    await poll(s);
    assert.deepEqual(keys, [3500], name);
    values[BUS] = 0;
    await poll(s);
    if (since) {
      values[ALT] = since;
      await poll(s);
    }
    const save = async () => {
      box.route = savedAgainRoute(1, 5500, 50.3);
      await poll(s);
    };
    const n = all.length;
    if (!before) {
      await save();
      await poll(s);
      // Nothing without power, and the page says what is to come.
      assert.equal(all.length, n, name);
      assert.match(
        logged.log.join("\n"),
        /as the route changed: waits, for the avionics' power to last/,
      );
      assert.equal(s.steps.get().again, true, name);
      assert.match(
        s.setupState.get(),
        /^Cockpit set-up waits for the avionics' power, to set again what the route changed\n/,
      );
      assert.equal(
        /Autopilot altitude 5,500 ft: /.test(s.setupState.get()),
        !since,
        name,
      );
    }
    values[BUS] = 28;
    if (booted) {
      values[ALT] = booted;
    }
    await poll(s);
    assert.equal(all.length, n, name);
    stable(box);
    if (after) {
      values[ALT] = after;
    }
    if (before) {
      await save();
    }
    await poll(s);
    assert.equal(values[ALT], want, name);
    assert.notEqual(values[BUG], 90, name);
    assert.equal(s.steps.get(), null, name);
    assert.equal(s.setupState.get(), "", name);
    const lines = s.setupLines.get();
    assert.equal(
      lines.find((l) => /^ALT .* stays/.test(l)),
      stays && "ALT " + stays + " stays, not set to 5500: " + PILOT,
      name,
    );
    if (stays) {
      continue;
    }
    // By what this set, whatever the avionics had before.
    box.route = savedAgainRoute(2, 100, 50.3);
    await poll(s);
    assert.equal(values[ALT], 100, name);
    box.route = savedAgainRoute(3, 6500, 50.3);
    await poll(s);
    assert.equal(values[ALT], 6500, name);
  }
});

test("Sender: a set again waiting for the avionics' power is the newest route's, and none once the first is back or the aircraft has flown", async () => {
  const start = async () => {
    const box = {
      route: LEVEL_ROUTE,
      caught: {},
      timers: [15000, 1000, 2000, 500],
    };
    const t = autopilotSender(box);
    await poll(t.s);
    t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
    box.route = savedAgainRoute(1, 5500, 50);
    await poll(t.s);
    assert.match(t.s.setupState.get(), /altitude 5,500 ft/);
    const on = async () => {
      t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
      await poll(t.s);
      stable(box);
      await poll(t.s);
    };
    return Object.assign(t, { box, on });
  };
  const a = await start();
  a.box.route = savedAgainRoute(2, 6500, 50);
  await poll(a.s);
  assert.match(a.s.setupState.get(), /altitude 6,500 ft/);
  await a.on();
  assert.deepEqual(a.keys, [3500, 6500]);

  const b = await start();
  b.box.route = savedAgainRoute(2, 3500, 50);
  await poll(b.s);
  assert.equal(b.s.setupState.get(), "");
  assert.equal(b.s.steps.get(), null);
  await b.on();
  assert.deepEqual(b.keys, [3500]);

  const c = await start();
  c.s.seen.flew = true;
  await poll(c.s);
  assert.equal(c.s.setupState.get(), "");
  await c.on();
  assert.deepEqual(c.keys, [3500]);
  assert.match(
    c.logged.log.join("\n"),
    /as the route changed: not set again, the aircraft has flown/,
  );

  // Told once, and nothing where the set-up wouldn't run at all.
  const d = await start();
  await poll(d.s);
  await poll(d.s);
  assert.equal(d.logged.log.join("\n").split(": waits, for").length, 2);
  d.values["GROUND VELOCITY"] = 10;
  await poll(d.s);
  assert.equal(d.s.setupState.get(), "");
  d.values["GROUND VELOCITY"] = 0;
  await poll(d.s);
  assert.match(d.s.setupState.get(), /altitude 5,500 ft/);
  d.s.setup.forget(null);
  assert.equal(d.s.setup.pending(), "");

  // The first route's back while the one between is still looked at: that
  // one doesn't wait in its place.
  const e = await start();
  for (const [n, feet] of [
    [2, 6500],
    [3, 3500],
  ]) {
    e.s.setup.set(savedAgainRoute(n, feet, 50), null, [], () => true, false);
  }
  await settle();
  assert.equal(e.s.setup.pending(), "");
  await e.on();
  assert.deepEqual(e.keys, [3500]);

  // Set up anew with a tap meanwhile: all of it, once.
  const f = await start();
  f.s.setUpNow();
  await poll(f.s);
  await f.on();
  await poll(f.s);
  assert.deepEqual(f.keys, [3500, 5500]);
  assert.equal(f.s.setupState.get(), "");
});
