// Unit tests of the autopilot's altitude in the EFB app's cockpit set-up:
// which it sets, by the key event at once or in steps, or by the KAS
// 297B's knob, and what it says where the aircraft doesn't take it. See
// load.js and efb-helpers.js.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { URL } = require("node:url");
const { altSteps, kasKnob, altHeld, settle } = require("./load.js");
const { ROUTE, poll, OFFERED } = require("./efb-helpers.js");
const {
  LEVEL_ROUTE,
  autopilotSender,
  AP_SET,
  NAV_ROUTE,
  cockpitSender,
} = require("./efb-cockpit-helpers.js");

// The TITLE of Black Square's Bonanza, as the KAS 297B's knob needs it,
// made up.
const KAS_TITLE = "Black Square Bonanza G36 Test";

test("Sender: a route sent by itself at its start sets up the cockpit, its autopilot's altitude, once a flight", async () => {
  const box = { route: LEVEL_ROUTE };
  const { s, keys, values } = autopilotSender(box);
  assert.equal(s.setupStatus.get(), "");
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.deepEqual(keys, [3500]);
  assert.equal(s.setupStatus.get(), AP_SET);
  assert.equal(s.setupWarn, false);
  assert.equal(
    s.setupLines.get()[1],
    "Heading bug 090°: the first leg's magnetic course, 090° true, variation 0°",
  );
  // Not set again by itself, so that what the pilot set since stays;
  // but with Send, which sets up anew, all of it.
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 6000;
  await poll(s);
  assert.deepEqual(keys, [3500]);
  s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 2);
  assert.deepEqual(keys, [3500, 3500]);
  assert.equal(s.setupStatus.get(), AP_SET);

  // Another route from the same start, of another file, sets again what
  // it changed, the rest stays.
  const next = Object.assign({}, LEVEL_ROUTE, {
    id: "r2",
    name: "Cc - Dd",
    points: LEVEL_ROUTE.points.map((p, i) =>
      i === 1 ? Object.assign({}, p, { levelFt: 6500, flightLevel: true }) : p,
    ),
  });
  box.route = next;
  await poll(s);
  assert.equal(box.sent.length, 3);
  assert.deepEqual(keys, [3500, 3500, 6500]);
  assert.equal(
    s.setupStatus.get(),
    "Cockpit set again 01:00Z (the route changed): ALT FL65",
  );

  // A new flight starts over: what it said goes, and it sets it again,
  // a flight level as one.
  box.route = LEVEL_ROUTE;
  await poll(s);
  assert.deepEqual(keys, [3500, 3500, 6500, 3500]);
  values["AUTOPILOT AVAILABLE"] = 0;
  box.route = next;
  box.state = 1;
  await poll(s);
  box.state = 3;
  await poll(s);
  assert.equal(box.sent.length, 5);
  values["AUTOPILOT AVAILABLE"] = 1;
  box.state = 1;
  await poll(s);
  assert.equal(s.setupStatus.get(), "");
  box.state = 3;
  await poll(s);
  assert.deepEqual(keys, [3500, 3500, 6500, 3500, 6500]);
  assert.equal(s.setupStatus.get(), "Cockpit set 01:00Z: ALT FL65, HDG 090");
});

test("Sender: cockpit set-up, the autopilot's altitude: not taken at first, set again by the KAS 297B's knob", async () => {
  // Its circuit off at the set-up, on by the recheck: the knob sets it.
  const box = {
    route: IFR_ROUTE,
    timers: [15000, 1000, 2000, 500, 50],
    caught: {},
  };
  const { s, values } = autopilotSender(box, true);
  kasKnob(values);
  values.TITLE = KAS_TITLE;
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 3500;
  await poll(s);
  assert.equal(
    s.setupStatus.get(),
    "Cockpit set 01:00Z: HDG 090; not taken: ALT",
  );
  values["CIRCUIT ON:61"] = 1;
  box.caught[10000]();
  await settle();
  assert.equal(values["AUTOPILOT ALTITUDE LOCK VAR:1"], 8000);
  box.caught[10000]();
  await settle();
  assert.equal(s.setupStatus.get(), "Cockpit set 01:00Z: ALT FL80, HDG 090");
  assert.equal(
    s.setupLines.get()[0],
    "Autopilot altitude FL80: the route's filed level (set again after the aircraft didn't take it at first) (KAS 297B, by its knob)",
  );
});

test("Sender: cockpit set-up, the autopilot's altitude: not taken at first, left between by the KAS 297B's knob when set again", async () => {
  // Its circuit on by the re-check, the hundreds not taken: 8500, said
  // so. Saved again at FL90 after it: set, as the aircraft still holds
  // what the knob left.
  const box = {
    route: IFR_ROUTE,
    timers: [15000, 1000, 2000, 500, 50],
    caught: {},
  };
  const { s, keys, values } = autopilotSender(box, true);
  const events = kasKnob(values);
  values.TITLE = KAS_TITLE;
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 3500;
  await poll(s);
  values["CIRCUIT ON:61"] = 1;
  Object.defineProperty(values, "H:kas297b_100_DEC", {
    configurable: true,
    set: () => {
      events.push("H:kas297b_100_DEC");
    },
  });
  box.caught[10000]();
  await settle();
  box.caught[10000]();
  await settle();
  assert.equal(values["AUTOPILOT ALTITUDE LOCK VAR:1"], 8500);
  assert.equal(
    s.setupStatus.get(),
    "Cockpit set 01:00Z: HDG 090; not taken: ALT",
  );
  assert.equal(
    s.setupLines.get()[0],
    "ALT not taken at first; set again, the KAS 297B's knob left it at 8500: not taken",
  );
  // Its hundreds taken again.
  kasKnob(values);
  box.route = Object.assign(ifrRoute(9000), {
    id: "f90",
    savedAt: IFR_ROUTE.savedAt + 60000,
  });
  await poll(s);
  // Sent twice at the set-up, as the first didn't move it, once by the
  // re-check, before its knob.
  assert.deepEqual(keys, [8000, 8000, 8000, 9000]);
  assert.equal(values["AUTOPILOT ALTITUDE LOCK VAR:1"], 9000);
  assert.doesNotMatch(s.setupLines.get().join("\n"), /you changed it/);
});

test("Sender: a route saved again at its start sets the autopilot's altitude again by the KAS 297B's knob", async () => {
  const box = { route: IFR_ROUTE, timers: [15000, 1000, 2000, 500, 50] };
  const { s, keys, values } = autopilotSender(box, true);
  const events = kasKnob(values);
  values.TITLE = KAS_TITLE;
  values["CIRCUIT ON:61"] = 1;
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 3500;
  await poll(s);
  assert.equal(values["AUTOPILOT ALTITUDE LOCK VAR:1"], 8000);
  events.length = 0;
  // FL80 to FL60, as the level changed in SkyDemon.
  box.route = Object.assign(ifrRoute(6000), {
    id: "r6",
    savedAt: IFR_ROUTE.savedAt + 60000,
  });
  await poll(s);
  assert.deepEqual(keys, [8000, 6000]);
  assert.deepEqual(events, Array(2).fill("H:kas297b_1000_DEC"));
  assert.equal(values["AUTOPILOT ALTITUDE LOCK VAR:1"], 6000);
  assert.equal(
    s.setupLines.get()[0],
    "Autopilot altitude FL60: the route's filed level, changed with the route (KAS 297B, by its knob)",
  );
  assert.equal(
    s.setupStatus.get(),
    "Cockpit set again 01:00Z (the route changed): ALT FL60",
  );
});

test("Sender: cockpit set-up, the autopilot's altitude: set whatever the aircraft held since the flight's first poll", async () => {
  const box = { route: null };
  const { s, keys, values, logged } = autopilotSender(box);
  await poll(s);
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 2500;
  box.route = LEVEL_ROUTE;
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.deepEqual(keys, [3500]);
  assert.equal(s.setupStatus.get(), AP_SET);
  assert.doesNotMatch(logged.log.join("\n"), /yours kept/);
});

test("Sender: cockpit set-up, the autopilot's altitude: isn't set by Send once the aircraft has flown", async () => {
  // The send by itself at the start fails; a circuit, and back there.
  const box = { route: LEVEL_ROUTE, sendFails: true };
  const { s, keys, values } = autopilotSender(box);
  await poll(s);
  assert.deepEqual(box.sent, []);
  box.sendFails = false;
  Object.assign(values, { "SIM ON GROUND": 0, "GROUND VELOCITY": 90 });
  await poll(s);
  values["PLANE LATITUDE"] = 50.1;
  await poll(s);
  Object.assign(values, {
    "SIM ON GROUND": 1,
    "GROUND VELOCITY": 0,
    "PLANE LATITUDE": 50,
  });
  await poll(s);
  s.sendNewest();
  await settle();
  assert.equal(box.sent.length, 1);
  assert.deepEqual(keys, []);
  // Nor by a route saved there, sent by itself.
  box.route = Object.assign({}, LEVEL_ROUTE, { id: "r2" });
  await poll(s);
  assert.equal(box.sent.length, 2);
  assert.deepEqual(keys, []);
});

test("Sender: cockpit set-up, the autopilot's altitude: is the route's without a level of the first leg", async () => {
  const box = {
    route: Object.assign({}, ROUTE, { vfr: true, levelFt: 4500 }),
  };
  const { s, keys } = autopilotSender(box);
  await poll(s);
  assert.deepEqual(keys, [4500]);
  assert.equal(s.setupStatus.get(), "Cockpit set 01:00Z: ALT 4500, HDG 090");
  // Without either: nothing.
  const none = { route: Object.assign({}, ROUTE, { vfr: true }) };
  const t = autopilotSender(none);
  await poll(t.s);
  assert.equal(none.sent.length, 1);
  assert.deepEqual(t.keys, []);
  assert.equal(t.s.setupStatus.get(), "Cockpit set 01:00Z: HDG 090");
});

test("Sender: cockpit set-up, the autopilot's altitude: isn't set by Send away from the start, nor in the air", async () => {
  for (const where of [{ "SIM ON GROUND": 0 }, { "PLANE LONGITUDE": 6 }]) {
    const box = { route: LEVEL_ROUTE };
    const { s, keys, values } = autopilotSender(box);
    Object.assign(values, where);
    await poll(s);
    assert.equal(s.status.get(), OFFERED);
    s.sendNewest();
    await settle();
    assert.equal(box.sent.length, 1);
    assert.deepEqual(keys, []);
    assert.equal(s.setupStatus.get(), "");
  }
});

test("Sender: cockpit set-up, the autopilot's altitude: isn't set once the aircraft left the start during the send", async () => {
  let release;
  const box = {
    route: LEVEL_ROUTE,
    sendHeld: new Promise((resolve) => {
      release = resolve;
    }),
  };
  const { s, keys, values } = autopilotSender(box);
  await poll(s);
  // Made the pilot's, so that it goes all the same, and taxied away.
  s.sendNewest();
  values["GROUND VELOCITY"] = 40;
  release();
  await settle();
  assert.equal(box.sent.length, 1);
  assert.deepEqual(keys, []);
});

test("Sender: cockpit set-up, the autopilot's altitude: isn't set with an altitude hold engaged, nor without an autopilot", async () => {
  const box = { route: LEVEL_ROUTE };
  const { s, keys, values, logged } = autopilotSender(box);
  values["AUTOPILOT ALTITUDE LOCK"] = 1;
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.deepEqual(keys, []);
  assert.equal(s.setupStatus.get(), "Cockpit set 01:00Z: HDG 090");
  assert.match(logged.log.join("\n"), /altitude hold on/);

  const none = { route: LEVEL_ROUTE };
  const t = autopilotSender(none);
  t.values["AUTOPILOT AVAILABLE"] = 0;
  await poll(t.s);
  assert.equal(none.sent.length, 1);
  assert.deepEqual(t.keys, []);
});

test("Sender: cockpit set-up, the autopilot's altitude: not taken is said once a flight", async () => {
  const box = { route: LEVEL_ROUTE };
  const { s, keys, logged } = autopilotSender(box, true);
  await poll(s);
  // Sent once more, as the first didn't move it: no more.
  assert.deepEqual(keys, [3500, 3500]);
  assert.equal(
    s.setupStatus.get(),
    "Cockpit set 01:00Z: HDG 090; not taken: ALT",
  );
  assert.equal(s.setupWarn, true);
  assert.ok(
    logged.error.includes(
      "[SkyDemonConnect] cockpit set-up: ALT 0 unchanged by K:AP_ALT_VAR_SET_ENGLISH: 2 x, ALT now 0: stopped, 2 in a row didn't move it",
    ),
    logged.error.join("\n"),
  );
  assert.ok(
    s.setupLines
      .get()
      .includes("Autopilot altitude 3,500 ft not taken by this aircraft"),
  );
  assert.match(logged.error.join("\n"), /3,500 ft not taken by this aircraft/);
  box.route = Object.assign({}, LEVEL_ROUTE, { id: "r2" });
  await poll(s);
  assert.equal(box.sent.length, 2);
  assert.deepEqual(keys, [3500, 3500]);
});

test("Sender: cockpit set-up, the autopilot's altitude: is the route plugin's to set where it loads the routes", async () => {
  // It loads the routes: the app sends nothing, and sets nothing.
  const box = { route: LEVEL_ROUTE, g1000: true };
  const { s, keys } = autopilotSender(box);
  await poll(s);
  assert.deepEqual(box.sent, []);
  assert.deepEqual(keys, []);

  // It takes over while a send by itself, made the pilot's, still
  // goes: that send sets nothing either.
  let release;
  const held = {
    route: LEVEL_ROUTE,
    sendHeld: new Promise((resolve) => {
      release = resolve;
    }),
  };
  const t = autopilotSender(held);
  await poll(t.s);
  t.s.sendNewest();
  held.g1000 = true;
  await poll(t.s);
  release();
  await settle();
  assert.equal(held.sent.length, 1);
  assert.deepEqual(t.keys, []);
  assert.equal(t.s.setupStatus.get(), "");
});

// An IFR route filed at FL80, as a SimBrief import writes it: its legs
// at the route's level, Level="MSL", which SkyDemonConnect serves as the
// route's, and its first leg climbing by its end, at 4000 ft of its own.
const ifrRoute = (levelFt) =>
  Object.assign({}, ROUTE, {
    vfr: false,
    levelFt,
    flightLevel: true,
    points: ROUTE.points.map((p, i) =>
      i === 0
        ? p
        : Object.assign({}, p, {
            levelFt: i === 1 ? 4000 : levelFt,
            flightLevel: i !== 1,
          }),
    ),
  });
const IFR_ROUTE = ifrRoute(8000);

test("Sender: cockpit set-up, the autopilot's altitude: an IFR route's filed level, also SkyDemon's IFR+VFR", async () => {
  // SkyDemonConnect serves Rules="Mixed" as not VFR, as IFR: the
  // route's level, not its first leg's.
  for (const route of [
    IFR_ROUTE,
    Object.assign({}, IFR_ROUTE, { vfr: undefined }),
  ]) {
    const box = { route };
    const { s, keys, logged } = autopilotSender(box);
    await poll(s);
    assert.equal(box.sent.length, 1);
    assert.deepEqual(keys, [8000]);
    assert.equal(s.setupStatus.get(), "Cockpit set 01:00Z: ALT FL80, HDG 090");
    assert.equal(
      s.setupLines.get()[0],
      "Autopilot altitude FL80: the route's filed level",
    );
    assert.doesNotMatch(logged.log.join("\n"), /altitude not set/);
  }

  // In feet, its legs only at the route's level.
  const feet = Object.assign({}, ROUTE, {
    vfr: false,
    levelFt: 8000,
    points: ROUTE.points.map((p, i) =>
      i === 0 ? p : Object.assign({}, p, { levelFt: 8000 }),
    ),
  });
  const t = autopilotSender({ route: feet });
  await poll(t.s);
  assert.deepEqual(t.keys, [8000]);
  assert.equal(
    t.s.setupLines.get()[0],
    "Autopilot altitude 8,000 ft: the route's filed level",
  );
});

test("Sender: cockpit set-up, the autopilot's altitude: an IFR route is filed at its highest leg's level where none is at its own", async () => {
  // SkyDemon keeps the route's where the pilot changed all its legs.
  const route = Object.assign({}, IFR_ROUTE, {
    levelFt: 5000,
    flightLevel: false,
  });
  const { s, keys } = autopilotSender({ route });
  await poll(s);
  assert.deepEqual(keys, [8000]);
  assert.equal(
    s.setupLines.get()[0],
    "Autopilot altitude FL80: the route's filed level",
  );
});

test("Sender: cockpit set-up, the autopilot's altitude: not for an IFR route without a level, nor with an altitude hold", async () => {
  const box = { route: Object.assign({}, ROUTE, { vfr: false }) };
  const { s, keys, logged } = autopilotSender(box);
  await poll(s);
  assert.equal(box.sent.length, 1);
  assert.deepEqual(keys, []);
  assert.equal(s.setupStatus.get(), "Cockpit set 01:00Z: HDG 090");
  assert.match(
    logged.log.join("\n"),
    /Autopilot altitude not set: no altitude in the route/,
  );

  const held = autopilotSender({ route: IFR_ROUTE });
  held.values["AUTOPILOT ALTITUDE LOCK"] = 1;
  await poll(held.s);
  assert.deepEqual(held.keys, []);
  assert.match(
    held.logged.log.join("\n"),
    /Autopilot altitude not set: altitude hold on/,
  );
});

/** LEVEL_ROUTE with its first leg at feet. */
function legRoute(feet) {
  return Object.assign({}, LEVEL_ROUTE, {
    points: LEVEL_ROUTE.points.map((p, i) =>
      i === 1 ? Object.assign({}, p, { levelFt: feet }) : p,
    ),
  });
}

/** Lets a set-up of many key events, each read back by a timer, run. */
async function stepped() {
  for (let i = 0; i < 10; i++) {
    await settle();
  }
}

// The step lines the set-up logs of the preselector's key event.
const ALT_STEPS = /cockpit set-up: ALT \d+ (stepped|unchanged) by /;

test("Sender: cockpit set-up, the autopilot's altitude: sent once where the aircraft takes it as a set", async () => {
  const box = { route: legRoute(4500) };
  const { s, keys, values, logged } = autopilotSender(box);
  values["INDICATED ALTITUDE"] = 653;
  await poll(s);
  assert.deepEqual(keys, [4500]);
  assert.equal(values["AUTOPILOT ALTITUDE LOCK VAR:1"], 4500);
  assert.equal(s.setupStatus.get(), "Cockpit set 01:00Z: ALT 4500, HDG 090");
  assert.ok(
    !logged.log.concat(logged.error).some((l) => ALT_STEPS.test(l)),
    logged.log.join("\n"),
  );
});

test("Sender: cockpit set-up, the autopilot's altitude: sent again where the aircraft takes each as a step towards it", async () => {
  // A G1000 NXi just loaded, at 653 ft: its first step from there, to
  // 700, then by 1000 ft while more than 999 ft away, then by 100.
  const box = { route: legRoute(4500) };
  const { s, keys, values, logged } = autopilotSender(box);
  altSteps(values);
  values["INDICATED ALTITUDE"] = 653;
  const seen = [];
  const read = Object.getOwnPropertyDescriptor(
    values,
    "K:AP_ALT_VAR_SET_ENGLISH",
  ).set;
  Object.defineProperty(values, "K:AP_ALT_VAR_SET_ENGLISH", {
    configurable: true,
    set: (v) => {
      read(v);
      seen.push(values["AUTOPILOT ALTITUDE LOCK VAR:1"]);
    },
  });
  box.delays = [];
  await poll(s);
  await stepped();
  assert.deepEqual(keys, Array(12).fill(4500));
  // Read again once after each that moved it, but the last, at want.
  assert.equal(box.delays.filter((ms) => ms === 500).length, 11);
  assert.deepEqual(
    seen,
    [700, 1700, 2700, 3700, 3800, 3900, 4000, 4100, 4200, 4300, 4400, 4500],
  );
  assert.equal(s.setupStatus.get(), "Cockpit set 01:00Z: ALT 4500, HDG 090");
  assert.equal(
    s.setupLines.get()[0],
    "Autopilot altitude 4,500 ft: the route's first leg",
  );
  assert.ok(
    logged.log.includes(
      "[SkyDemonConnect] cockpit set-up: ALT 0 stepped by K:AP_ALT_VAR_SET_ENGLISH: 12 x, ALT now 4500",
    ),
    logged.log.join("\n"),
  );
  assert.doesNotMatch(logged.error.join("\n"), /ALT|Autopilot altitude/);

  // Down from 9000 ft, the G1000 at it already: by 1000 ft.
  const down = { route: legRoute(3000) };
  const d = autopilotSender(down);
  altSteps(d.values, true);
  d.values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 9000;
  await poll(d.s);
  await stepped();
  assert.deepEqual(d.keys, Array(6).fill(3000));
  assert.equal(d.values["AUTOPILOT ALTITUDE LOCK VAR:1"], 3000);
  assert.equal(d.s.setupStatus.get(), "Cockpit set 01:00Z: ALT 3000, HDG 090");
  assert.ok(
    d.logged.log.includes(
      "[SkyDemonConnect] cockpit set-up: ALT 9000 stepped by K:AP_ALT_VAR_SET_ENGLISH: 6 x, ALT now 3000",
    ),
    d.logged.log.join("\n"),
  );
});

test("Sender: cockpit set-up, the autopilot's altitude: stepped on where its first step went away from it", async () => {
  // Up from 1650 ft indicated, as the preselector held 0: 1700 first.
  const box = { route: legRoute(1500) };
  const { s, keys, values, logged } = autopilotSender(box);
  altSteps(values);
  values["INDICATED ALTITUDE"] = 1650;
  await poll(s);
  await stepped();
  assert.deepEqual(keys, Array(3).fill(1500));
  assert.equal(values["AUTOPILOT ALTITUDE LOCK VAR:1"], 1500);
  assert.equal(s.setupStatus.get(), "Cockpit set 01:00Z: ALT 1500, HDG 090");
  assert.ok(
    logged.log.includes(
      "[SkyDemonConnect] cockpit set-up: ALT 0 stepped by K:AP_ALT_VAR_SET_ENGLISH: 3 x, ALT now 1500",
    ),
    logged.log.join("\n"),
  );
});

test("Sender: cockpit set-up, the autopilot's altitude: steps stopped short are not taken, not changed meanwhile", async () => {
  // Steps taken until 2700, the key event dropped from then on: once
  // more, then no more.
  const box = { route: legRoute(4500) };
  const { s, keys, values, logged } = autopilotSender(box);
  altSteps(values);
  values["INDICATED ALTITUDE"] = 653;
  const step = Object.getOwnPropertyDescriptor(
    values,
    "K:AP_ALT_VAR_SET_ENGLISH",
  ).set;
  Object.defineProperty(values, "K:AP_ALT_VAR_SET_ENGLISH", {
    configurable: true,
    set: (v) => {
      if (keys.length < 3) {
        step(v);
      } else {
        keys.push(v);
      }
    },
  });
  await poll(s);
  await stepped();
  assert.deepEqual(keys, Array(5).fill(4500));
  assert.equal(values["AUTOPILOT ALTITUDE LOCK VAR:1"], 2700);
  assert.equal(
    s.setupStatus.get(),
    "Cockpit set 01:00Z: HDG 090; not taken: ALT",
  );
  assert.equal(
    s.setupLines.get()[0],
    "Autopilot altitude 4,500 ft not taken by this aircraft",
  );
  assert.ok(
    logged.error.includes(
      "[SkyDemonConnect] cockpit set-up: ALT 0 stepped by K:AP_ALT_VAR_SET_ENGLISH: 5 x, ALT now 2700: stopped, 2 in a row didn't move it",
    ),
    logged.error.join("\n"),
  );
});

test("Sender: cockpit set-up, the autopilot's altitude: steps stop after the thousands between and 12 more", async () => {
  // Each key event 100 ft up, whatever was sent: 100 at first, 3,400 ft
  // short, so 4 and 12 sent.
  const box = { route: legRoute(3500) };
  const { s, keys, values, logged } = autopilotSender(box);
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 0;
  Object.defineProperty(values, "K:AP_ALT_VAR_SET_ENGLISH", {
    configurable: true,
    set: (v) => {
      keys.push(v);
      values["AUTOPILOT ALTITUDE LOCK VAR:1"] += 100;
    },
  });
  await poll(s);
  await stepped();
  assert.deepEqual(keys, Array(16).fill(3500));
  assert.equal(values["AUTOPILOT ALTITUDE LOCK VAR:1"], 1600);
  assert.match(s.setupStatus.get(), /; not taken: ALT$/);
  assert.ok(
    logged.error.includes(
      "[SkyDemonConnect] cockpit set-up: ALT 0 stepped by K:AP_ALT_VAR_SET_ENGLISH: 16 x, ALT now 1600: stopped, 16 sent",
    ),
    logged.error.join("\n"),
  );

  // Read as none, NaN: not as moved, so sent once more only.
  const none = { route: legRoute(3500) };
  const n = autopilotSender(none);
  Object.defineProperty(n.values, "K:AP_ALT_VAR_SET_ENGLISH", {
    configurable: true,
    set: (v) => {
      n.keys.push(v);
      n.values["AUTOPILOT ALTITUDE LOCK VAR:1"] = NaN;
    },
  });
  await poll(n.s);
  await stepped();
  assert.deepEqual(n.keys, [3500, 3500]);
});

test("Sender: cockpit set-up, the autopilot's altitude: steps stop once the flight is left", async () => {
  const box = { route: legRoute(4500) };
  const { s, keys, values, logged } = autopilotSender(box);
  altSteps(values);
  values["INDICATED ALTITUDE"] = 653;
  const step = Object.getOwnPropertyDescriptor(
    values,
    "K:AP_ALT_VAR_SET_ENGLISH",
  ).set;
  // The flight left at the third.
  Object.defineProperty(values, "K:AP_ALT_VAR_SET_ENGLISH", {
    configurable: true,
    set: (v) => {
      step(v);
      if (keys.length === 3) {
        box.state = 1;
      }
    },
  });
  box.delays = [];
  await poll(s);
  await stepped();
  assert.deepEqual(keys, Array(3).fill(4500));
  // Not short, not an error: as a tap's set-up taking over.
  assert.ok(
    logged.log.includes(
      "[SkyDemonConnect] cockpit set-up: ALT 0 stepped by K:AP_ALT_VAR_SET_ENGLISH: 3 x, ALT now 2700: stopped, the set-up ended",
    ),
    logged.log.join("\n"),
  );
  assert.ok(!logged.error.some((l) => ALT_STEPS.test(l)));
  // Read after the first two, not after the third, the flight left.
  assert.equal(box.delays.filter((ms) => ms === 500).length, 2);
});

test("Sender: cockpit set-up, the autopilot's altitude: steps on past a key event dropped now and then", async () => {
  // The third and the sixth dropped, as within a step's lock.
  const box = { route: legRoute(4500) };
  const { s, keys, values, logged } = autopilotSender(box);
  altSteps(values);
  values["INDICATED ALTITUDE"] = 653;
  const step = Object.getOwnPropertyDescriptor(
    values,
    "K:AP_ALT_VAR_SET_ENGLISH",
  ).set;
  Object.defineProperty(values, "K:AP_ALT_VAR_SET_ENGLISH", {
    configurable: true,
    set: (v) => {
      if ([2, 5].includes(keys.length)) {
        keys.push(v);
      } else {
        step(v);
      }
    },
  });
  await poll(s);
  await stepped();
  assert.deepEqual(keys, Array(14).fill(4500));
  assert.equal(s.setupStatus.get(), "Cockpit set 01:00Z: ALT 4500, HDG 090");
  assert.ok(
    logged.log.includes(
      "[SkyDemonConnect] cockpit set-up: ALT 0 stepped by K:AP_ALT_VAR_SET_ENGLISH: 14 x, ALT now 4500",
    ),
    logged.log.join("\n"),
  );
});

test("Sender: cockpit set-up, the autopilot's altitude: steps stop at a key event refused or without an answer", async () => {
  // Refused: not sent again.
  const box = { route: legRoute(4500), refused: ["K:AP_ALT_VAR_SET_ENGLISH"] };
  const { s, logged } = autopilotSender(box);
  await poll(s);
  await stepped();
  assert.equal(
    logged.error.filter((l) =>
      l.startsWith("[SkyDemonConnect] K:AP_ALT_VAR_SET_ENGLISH: "),
    ).length,
    1,
  );
  assert.match(s.setupStatus.get(), /; not taken: ALT$/);

  // Without an answer, after its step: no more, short.
  const late = {
    route: legRoute(4500),
    late: ["K:AP_ALT_VAR_SET_ENGLISH"],
    timers: [15000, 1000, 2000, 500, 10000],
  };
  const t = autopilotSender(late);
  altSteps(t.values);
  t.values["INDICATED ALTITUDE"] = 653;
  await poll(t.s);
  await stepped();
  assert.ok(
    t.logged.error.includes(
      "[SkyDemonConnect] cockpit set-up: ALT 0 stepped by K:AP_ALT_VAR_SET_ENGLISH: 1 x, ALT now 700: stopped, one got no answer",
    ),
    t.logged.error.join("\n"),
  );
});

test("Sender: cockpit set-up, the autopilot's altitude: one read as none before it is moved from by the first step", async () => {
  // Black Square's Bonanza, its selector read as none, NaN, the key
  // event taken as steps: no knob, as the key event moved it.
  const box = { route: legRoute(4500) };
  const { s, keys, values } = autopilotSender(box);
  altSteps(values);
  const events = kasKnob(values);
  values.TITLE = KAS_TITLE;
  values["CIRCUIT ON:61"] = 1;
  values["INDICATED ALTITUDE"] = 653;
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = NaN;
  await poll(s);
  await stepped();
  assert.deepEqual(keys, Array(12).fill(4500));
  assert.deepEqual(events, []);
  assert.equal(values["AUTOPILOT ALTITUDE LOCK VAR:1"], 4500);
});

test("Sender: cockpit set-up, the autopilot's altitude: no KAS 297B knob once the flight is left at a key event that didn't move it", async () => {
  const box = { route: IFR_ROUTE, timers: [15000, 1000, 2000, 500, 50] };
  const { s, keys, values, logged } = autopilotSender(box);
  const events = kasKnob(values);
  values.TITLE = KAS_TITLE;
  values["CIRCUIT ON:61"] = 1;
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 3500;
  Object.defineProperty(values, "K:AP_ALT_VAR_SET_ENGLISH", {
    configurable: true,
    set: (v) => {
      keys.push(v);
      box.state = 1;
    },
  });
  await poll(s);
  for (let i = 0; i < 4; i++) {
    await settle();
  }
  assert.deepEqual(keys, [8000]);
  assert.deepEqual(events, []);
  assert.ok(
    !logged.log.concat(logged.error).some((l) => /KAS 297B: /.test(l)),
    logged.error.join("\n"),
  );
});

test("Sender: cockpit set-up, the autopilot's altitude: by the KAS 297B's knob where a later key event didn't move it", async () => {
  // Its first key event moved the selector, from 3500 to 4500, the next
  // didn't: the knob from there.
  const box = { route: IFR_ROUTE, timers: [15000, 1000, 2000, 500, 50] };
  const { s, keys, values, logged } = autopilotSender(box);
  const events = kasKnob(values);
  values.TITLE = KAS_TITLE;
  values["CIRCUIT ON:61"] = 1;
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 3500;
  Object.defineProperty(values, "K:AP_ALT_VAR_SET_ENGLISH", {
    configurable: true,
    set: (v) => {
      keys.push(v);
      if (keys.length === 1) {
        values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 4500;
      }
    },
  });
  await poll(s);
  for (let i = 0; i < 4; i++) {
    await settle();
  }
  assert.deepEqual(keys, [8000, 8000]);
  assert.deepEqual(
    events,
    Array(4)
      .fill("H:kas297b_1000_INC")
      .concat(Array(5).fill("H:kas297b_100_DEC")),
  );
  assert.equal(values["AUTOPILOT ALTITUDE LOCK VAR:1"], 8000);
  assert.equal(
    s.setupLines.get()[0],
    "Autopilot altitude FL80: the route's filed level (KAS 297B, by its knob)",
  );
  assert.ok(
    logged.log.includes(
      "[SkyDemonConnect] cockpit set-up: ALT 3500 stepped by K:AP_ALT_VAR_SET_ENGLISH: 2 x, ALT now 4500",
    ),
    logged.log.join("\n"),
  );
});

test("Sender: cockpit set-up, the autopilot's altitude: steps in metres back and forth around it are taken at the nearest", async () => {
  // A G1000 NXi's PFD in metres: 50 m steps, 164 ft, around 4,500 ft,
  // 4429 and 4593: the nearer, 4429.
  const box = { route: legRoute(4500) };
  const { s, keys, values, logged } = autopilotSender(box);
  altSteps(values, false, true);
  values["INDICATED ALTITUDE"] = 653;
  await poll(s);
  await stepped();
  assert.equal(keys.length, 8);
  assert.equal(Math.round(values["AUTOPILOT ALTITUDE LOCK VAR:1"]), 4429);
  assert.equal(s.setupStatus.get(), "Cockpit set 01:00Z: ALT 4500, HDG 090");
  assert.equal(
    s.setupLines.get()[0],
    "Autopilot altitude 4,500 ft: the route's first leg (taken as 4429)",
  );
  assert.ok(
    logged.log.includes(
      "[SkyDemonConnect] cockpit set-up: ALT 0 stepped by K:AP_ALT_VAR_SET_ENGLISH: 8 x, ALT now 4429: the nearest of its steps to 4500",
    ),
    logged.log.join("\n"),
  );

  // 3,300 ft, past by the 500 m step to 3937, then down to 3281: within
  // its tolerance, taken.
  const past = { route: legRoute(3300) };
  const p = autopilotSender(past);
  altSteps(p.values, false, true);
  p.values["INDICATED ALTITUDE"] = 653;
  await poll(p.s);
  await stepped();
  assert.equal(Math.round(p.values["AUTOPILOT ALTITUDE LOCK VAR:1"]), 3281);
  assert.equal(
    p.s.setupLines.get()[0],
    "Autopilot altitude 3,300 ft: the route's first leg",
  );

  // 4,700 ft: back from 4757 to 4593, the farther, at its second visit:
  // sent once more, to the nearer.
  const far = { route: legRoute(4700) };
  const f = autopilotSender(far);
  altSteps(f.values, false, true);
  f.values["INDICATED ALTITUDE"] = 653;
  await poll(f.s);
  await stepped();
  assert.equal(f.keys.length, 10);
  assert.equal(Math.round(f.values["AUTOPILOT ALTITUDE LOCK VAR:1"]), 4757);
  assert.equal(
    f.s.setupLines.get()[0],
    "Autopilot altitude 4,700 ft: the route's first leg (taken as 4757)",
  );

  // That one more dropped: left at the farther, 4593, not taken.
  const dropped = { route: legRoute(4700) };
  const d = autopilotSender(dropped);
  altSteps(d.values, false, true);
  d.values["INDICATED ALTITUDE"] = 653;
  const step = Object.getOwnPropertyDescriptor(
    d.values,
    "K:AP_ALT_VAR_SET_ENGLISH",
  ).set;
  Object.defineProperty(d.values, "K:AP_ALT_VAR_SET_ENGLISH", {
    configurable: true,
    set: (v) => {
      if (d.keys.length === 9) {
        d.keys.push(v);
      } else {
        step(v);
      }
    },
  });
  await poll(d.s);
  await stepped();
  assert.equal(d.keys.length, 10);
  assert.equal(Math.round(d.values["AUTOPILOT ALTITUDE LOCK VAR:1"]), 4593);
  assert.match(d.s.setupStatus.get(), /; not taken: ALT$/);
  assert.equal(
    d.s.setupLines.get()[0],
    "Autopilot altitude 4,700 ft not taken by this aircraft",
  );
  // What the aircraft holds goes to the log, not in the line.
  assert.match(
    d.logged.error.join("\n"),
    /cockpit set-up: ALT 4700, the aircraft holds: indicated altitude /,
  );
  assert.ok(
    d.logged.error.includes(
      "[SkyDemonConnect] cockpit set-up: ALT 0 stepped by K:AP_ALT_VAR_SET_ENGLISH: 10 x, ALT now 4593: stopped, it went back and forth",
    ),
    d.logged.error.join("\n"),
  );

  // Back and forth not either side of it: not taken.
  const odd = { route: legRoute(4500) };
  const o = autopilotSender(odd);
  o.values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 0;
  Object.defineProperty(o.values, "K:AP_ALT_VAR_SET_ENGLISH", {
    configurable: true,
    set: (v) => {
      o.keys.push(v);
      o.values["AUTOPILOT ALTITUDE LOCK VAR:1"] =
        o.values["AUTOPILOT ALTITUDE LOCK VAR:1"] === 1000 ? 2000 : 1000;
    },
  });
  await poll(o.s);
  await stepped();
  assert.equal(o.keys.length, 3);
  assert.match(o.s.setupStatus.get(), /; not taken: ALT$/);
  assert.ok(
    o.logged.error.includes(
      "[SkyDemonConnect] cockpit set-up: ALT 0 stepped by K:AP_ALT_VAR_SET_ENGLISH: 3 x, ALT now 1000: stopped, it went back and forth",
    ),
    o.logged.error.join("\n"),
  );
});

test("Sender: cockpit set-up, the autopilot's altitude: at most 60 sent, whatever the first read", async () => {
  // Read as 1,000,000 ft after the first, 100 ft down with each after.
  const box = { route: legRoute(4500) };
  const { s, keys, values } = autopilotSender(box);
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 0;
  Object.defineProperty(values, "K:AP_ALT_VAR_SET_ENGLISH", {
    configurable: true,
    set: (v) => {
      keys.push(v);
      values["AUTOPILOT ALTITUDE LOCK VAR:1"] =
        keys.length === 1 ? 1e6 : values["AUTOPILOT ALTITUDE LOCK VAR:1"] - 100;
    },
  });
  await poll(s);
  for (let i = 0; i < 6; i++) {
    await stepped();
  }
  assert.equal(keys.length, 60);
  assert.match(s.setupStatus.get(), /; not taken: ALT$/);
});

test("Sender: cockpit set-up, the autopilot's altitude: a long climb by steps holds back neither the fuel nor the radios' read back", async () => {
  // FL250 from 653 ft, its steps held: the fuel's and the radios' read
  // back come 2 s after their own sets, not after the steps.
  const level = Object.assign({}, NAV_ROUTE, {
    points: NAV_ROUTE.points.map((p) =>
      p.levelFt ? Object.assign({}, p, { levelFt: 25000 }) : p,
    ),
  });
  const box = { route: level, caught: {}, timers: [15000, 1000] };
  const { s, keys, values } = cockpitSender(box);
  altSteps(values);
  values["INDICATED ALTITUDE"] = 653;
  await poll(s);
  assert.deepEqual(keys, [25000]);
  assert.notEqual(s.setup.putting, null);
  // The read back of all but the altitude, one wait: the load ends.
  box.caught[2000]();
  await settle();
  assert.equal(s.setup.putting, null);
  // Fuel taken out after its read back: not the load's, told as read.
  values["FUEL TANK LEFT MAIN QUANTITY"] = 1;
  // A GTN puts back its own COM1 meanwhile, the steps still running.
  values["COM ACTIVE FREQUENCY:1"] = 118;
  box.timers.push(500);
  box.caught[500]();
  await stepped();
  assert.equal(values["AUTOPILOT ALTITUDE LOCK VAR:1"], 25000);
  box.caught[2000]();
  await settle();
  const lines = s.setupLines.get();
  assert.ok(
    lines.includes("Autopilot altitude 25,000 ft: the route's first leg"),
    lines.join("\n"),
  );
  // COM1 read back as set, before the GTN put back its own.
  assert.ok(
    lines.some((l) => /^COM1 Delivery 121\.855: /.test(l)),
    lines.join("\n"),
  );
  assert.match(lines.join("\n"), /^Fuel and payload, SkyDemon's: /m);
  // The re-check, its set again and its read.
  box.caught[10000]();
  await settle();
  box.caught[10000]();
  await settle();
  assert.ok(
    s.setupLines
      .get()
      .some((l) =>
        /^COM1 Delivery 121\.855: .*\(set again after it changed to 118\.000\)$/.test(
          l,
        ),
      ),
    s.setupLines.get().join("\n"),
  );

  // Tapped as the first set-up steps on: its set-up loads, as the first
  // one's load ended.
  const tap = { route: level, caught: {}, timers: [15000, 1000, 2000] };
  const t = cockpitSender(tap);
  altSteps(t.values);
  t.values["INDICATED ALTITUDE"] = 653;
  await poll(t.s);
  await settle();
  assert.equal(t.s.setup.putting, null);
  t.s.sendNewest();
  await settle();
  tap.timers.push(500);
  tap.caught[500]();
  for (let i = 0; i < 3; i++) {
    await stepped();
  }
  assert.equal(tap.sent.length, 2);
  assert.equal(t.values["AUTOPILOT ALTITUDE LOCK VAR:1"], 25000);
  const fuel = t.s.setupLines.get().filter((l) => /^Fuel/.test(l));
  assert.equal(fuel.length, 1, t.s.setupLines.get().join("\n"));
  assert.match(fuel[0], /^Fuel and payload, SkyDemon's: /);
});

test("Sender: cockpit set-up, the autopilot's altitude: the re-check steps it again, put back or short at first", async () => {
  // Taken by steps, then put back to 2000 by the aircraft, as the
  // C182T's G1000 did: set again by steps.
  const box = { route: legRoute(4500), caught: {} };
  box.timers = [15000, 1000, 2000, 500];
  const { s, keys, values } = autopilotSender(box);
  altSteps(values);
  values["INDICATED ALTITUDE"] = 653;
  await poll(s);
  await stepped();
  assert.equal(keys.length, 12);
  assert.equal(s.setupStatus.get(), "Cockpit set 01:00Z: ALT 4500, HDG 090");
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 2000;
  box.caught[10000]();
  await stepped();
  // 3000, 4000, then 4100 to 4500.
  assert.equal(keys.length, 12 + 7);
  assert.equal(values["AUTOPILOT ALTITUDE LOCK VAR:1"], 4500);
  box.caught[10000]();
  await stepped();
  assert.equal(s.setupStatus.get(), "Cockpit set 01:00Z: ALT 4500, HDG 090");
  assert.equal(
    s.setupLines.get()[0],
    "Autopilot altitude 4,500 ft: the route's first leg (set again after it changed to 2000)",
  );

  // Short at first, the key event dropped from 2700 on: the re-check's
  // steps take it on from there.
  const short = { route: legRoute(4500), caught: {} };
  short.timers = [15000, 1000, 2000, 500];
  const t = autopilotSender(short);
  altSteps(t.values);
  t.values["INDICATED ALTITUDE"] = 653;
  const step = Object.getOwnPropertyDescriptor(
    t.values,
    "K:AP_ALT_VAR_SET_ENGLISH",
  ).set;
  let drop = true;
  Object.defineProperty(t.values, "K:AP_ALT_VAR_SET_ENGLISH", {
    configurable: true,
    set: (v) => {
      if (drop && t.keys.length >= 3) {
        t.keys.push(v);
      } else {
        step(v);
      }
    },
  });
  await poll(t.s);
  await stepped();
  assert.match(t.s.setupStatus.get(), /; not taken: ALT$/);
  drop = false;
  short.caught[10000]();
  await stepped();
  assert.equal(t.values["AUTOPILOT ALTITUDE LOCK VAR:1"], 4500);
  short.caught[10000]();
  await stepped();
  assert.equal(t.s.setupStatus.get(), "Cockpit set 01:00Z: ALT 4500, HDG 090");
  assert.equal(
    t.s.setupLines.get()[0],
    "Autopilot altitude 4,500 ft: the route's first leg (set again after the aircraft didn't take it at first)",
  );

  // Put back, its steps stopping short when set again: said so.
  const back = { route: legRoute(4500), caught: {} };
  back.timers = [15000, 1000, 2000, 500];
  const b = autopilotSender(back);
  altSteps(b.values);
  b.values["INDICATED ALTITUDE"] = 653;
  const bstep = Object.getOwnPropertyDescriptor(
    b.values,
    "K:AP_ALT_VAR_SET_ENGLISH",
  ).set;
  let stop = Infinity;
  Object.defineProperty(b.values, "K:AP_ALT_VAR_SET_ENGLISH", {
    configurable: true,
    set: (v) => {
      if (b.keys.length >= stop) {
        b.keys.push(v);
      } else {
        bstep(v);
      }
    },
  });
  await poll(b.s);
  await stepped();
  assert.equal(b.s.setupStatus.get(), "Cockpit set 01:00Z: ALT 4500, HDG 090");
  b.values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 2000;
  // Two steps taken, to 4000, none after.
  stop = b.keys.length + 2;
  back.caught[10000]();
  await stepped();
  back.caught[10000]();
  await stepped();
  assert.equal(b.values["AUTOPILOT ALTITUDE LOCK VAR:1"], 4000);
  assert.match(b.s.setupStatus.get(), /; not taken: ALT$/);
  assert.equal(
    b.s.setupLines.get()[0],
    "ALT went back to 2000 after it was set; set again, its key event's steps left it at 4000: not taken",
  );

  // Short at first, and short again when set again: said so too.
  const twice = { route: legRoute(4500), caught: {} };
  twice.timers = [15000, 1000, 2000, 500];
  const w = autopilotSender(twice);
  altSteps(w.values);
  w.values["INDICATED ALTITUDE"] = 653;
  const wstep = Object.getOwnPropertyDescriptor(
    w.values,
    "K:AP_ALT_VAR_SET_ENGLISH",
  ).set;
  let upTo = 3;
  Object.defineProperty(w.values, "K:AP_ALT_VAR_SET_ENGLISH", {
    configurable: true,
    set: (v) => {
      if (w.keys.length >= upTo) {
        w.keys.push(v);
      } else {
        wstep(v);
      }
    },
  });
  await poll(w.s);
  await stepped();
  assert.match(w.s.setupStatus.get(), /; not taken: ALT$/);
  const first = w.values["AUTOPILOT ALTITUDE LOCK VAR:1"];
  // One step more, none after.
  upTo = w.keys.length + 1;
  twice.caught[10000]();
  await stepped();
  twice.caught[10000]();
  await stepped();
  assert.ok(w.values["AUTOPILOT ALTITUDE LOCK VAR:1"] > first);
  assert.match(w.s.setupStatus.get(), /; not taken: ALT$/);
  assert.equal(
    w.s.setupLines.get()[0],
    "ALT not taken at first; set again, its key event's steps left it at " +
      w.values["AUTOPILOT ALTITUDE LOCK VAR:1"] +
      ": not taken",
  );
});

test("Sender: cockpit set-up, the autopilot's altitude: by the KAS 297B's knob where the key event doesn't take", async () => {
  // Black Square's Bonanza: its circuit on, its self-test off, its
  // selector at 3500, which the key event leaves as it is.
  const box = { route: IFR_ROUTE, timers: [15000, 1000, 2000, 500, 50] };
  const { s, keys, values, logged } = autopilotSender(box, true);
  const events = kasKnob(values);
  values.TITLE = KAS_TITLE;
  values["CIRCUIT ON:61"] = 1;
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 3500;
  await poll(s);
  assert.deepEqual(keys, [8000]);
  // The thousands up, the hundreds down within the thousand it had.
  assert.deepEqual(
    events,
    Array(5)
      .fill("H:kas297b_1000_INC")
      .concat(Array(5).fill("H:kas297b_100_DEC")),
  );
  assert.equal(values["AUTOPILOT ALTITUDE LOCK VAR:1"], 8000);
  assert.equal(s.setupStatus.get(), "Cockpit set 01:00Z: ALT FL80, HDG 090");
  assert.equal(
    s.setupLines.get()[0],
    "Autopilot altitude FL80: the route's filed level (KAS 297B, by its knob)",
  );
  assert.match(
    logged.log.join("\n"),
    /KAS 297B: ALT 3500 unchanged by K:AP_ALT_VAR_SET_ENGLISH, its knob turned 5 x H:kas297b_1000_INC, 5 x H:kas297b_100_DEC: ALT now 8000/,
  );
});

test("Sender: cockpit set-up, the autopilot's altitude: no KAS 297B knob turned in another aircraft, in its self-test, without its circuit, or where the key event took", async () => {
  for (const [title, circuit, selfTest, ignores] of [
    // An airliner of its own altitude selector, circuit 61 on.
    ["Airbus A320neo", 1, 0, true],
    [KAS_TITLE, 1, 1, true],
    [KAS_TITLE, 0, 0, true],
    [KAS_TITLE, 1, 0, false],
  ]) {
    const box = { route: IFR_ROUTE, timers: [15000, 1000, 2000, 500, 50] };
    const { s, keys, values } = autopilotSender(box, ignores);
    const events = kasKnob(values);
    values.TITLE = title;
    values["CIRCUIT ON:61"] = circuit;
    values["L:var_AutopilotTest"] = selfTest;
    values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 3500;
    await poll(s);
    // Not taken, sent once more, as the first didn't move it.
    assert.deepEqual(keys, ignores ? [8000, 8000] : [8000]);
    assert.deepEqual(events, []);
    assert.equal(
      s.setupLines.get()[0],
      ignores
        ? "Autopilot altitude FL80 not taken by this aircraft"
        : "Autopilot altitude FL80: the route's filed level",
    );
  }
});

test("Sender: cockpit set-up, the autopilot's altitude: no KAS 297B knob turned where the key event shows late", async () => {
  // The Bonanza's selector shows the key event's 8000 only at the third
  // read after it, a second and a half later.
  const box = { route: IFR_ROUTE, timers: [15000, 1000, 2000, 500, 50] };
  const { s, keys, values } = autopilotSender(box, true);
  const events = kasKnob(values);
  values.TITLE = KAS_TITLE;
  values["CIRCUIT ON:61"] = 1;
  let reads = 0;
  Object.defineProperty(values, "AUTOPILOT ALTITUDE LOCK VAR:1", {
    configurable: true,
    get: () => (keys.length > 0 && ++reads >= 3 ? 8000 : 3500),
    set: () => {},
  });
  await poll(s);
  assert.deepEqual(keys, [8000]);
  assert.deepEqual(events, []);
  assert.equal(
    s.setupLines.get()[0],
    "Autopilot altitude FL80: the route's filed level",
  );
});

test("Sender: cockpit set-up, the autopilot's altitude: the KAS 297B's knob stops where the selector doesn't move by its thousands", async () => {
  const box = {
    route: IFR_ROUTE,
    timers: [15000, 1000, 2000, 500, 50],
    urls: [],
  };
  const { s, keys, values, logged } = autopilotSender(box, true);
  const events = kasKnob(values);
  // Its H events taken, but the selector read stays.
  for (const event of ["H:kas297b_1000_INC", "H:kas297b_100_DEC"]) {
    Object.defineProperty(values, event, {
      configurable: true,
      set: () => {
        events.push(event);
      },
    });
  }
  values.TITLE = KAS_TITLE;
  values["CIRCUIT ON:61"] = 1;
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 3500;
  await poll(s);
  assert.deepEqual(keys, [8000]);
  assert.deepEqual(events, Array(5).fill("H:kas297b_1000_INC"));
  assert.equal(
    s.setupLines.get()[0],
    "Autopilot altitude FL80 not taken by this aircraft",
  );
  assert.match(
    logged.error.join("\n"),
    /KAS 297B: ALT 3500 unchanged by K:AP_ALT_VAR_SET_ENGLISH, its knob turned 5 x H:kas297b_1000_INC, the selector didn't move by 5000 ft: no hundreds turned: ALT now 3500/,
  );
  // To SkyDemonConnect's log with the next request, and what the
  // aircraft holds, once: again with the one after a request it didn't
  // answer.
  box.offline = true;
  await poll(s);
  box.offline = false;
  await poll(s);
  await poll(s);
  const notes = box.urls.map((u) => new URL(u).searchParams.get("notes") || "");
  assert.equal(notes[0], "");
  assert.match(
    notes[1],
    /^KAS 297B: ALT 3500 unchanged by K:AP_ALT_VAR_SET_ENGLISH, .*: ALT now 3500$/m,
  );
  assert.match(
    notes[1],
    /^ALT 8000, the aircraft holds: indicated altitude 0 ft, AUTOPILOT ALTITUDE LOCK VAR:1 3500 ft, /m,
  );
  assert.equal(notes[2], notes[1]);
  assert.ok(
    logged.error.includes(altHeld(8000, 3500)),
    logged.error.join("\n"),
  );
  assert.equal(notes[3], "");
});

test("Sender: cockpit set-up, the autopilot's altitude: the KAS 297B's knob stops once the flight is left", async () => {
  const box = { route: IFR_ROUTE, timers: [15000, 1000, 2000, 500, 50] };
  const { s, values, logged } = autopilotSender(box, true);
  const events = kasKnob(values);
  // The flight left at the second click.
  const inc = Object.getOwnPropertyDescriptor(values, "H:kas297b_1000_INC");
  Object.defineProperty(values, "H:kas297b_1000_INC", {
    configurable: true,
    set: (v) => {
      inc.set(v);
      if (events.length === 2) {
        box.state = 1;
      }
    },
  });
  values.TITLE = KAS_TITLE;
  values["CIRCUIT ON:61"] = 1;
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 3500;
  await poll(s);
  assert.deepEqual(events, Array(2).fill("H:kas297b_1000_INC"));
  assert.match(
    logged.error.join("\n"),
    /its knob turned 2 x H:kas297b_1000_INC, stopped, the set-up ended/,
  );
});

test("Sender: cockpit set-up, the autopilot's altitude: not taken where the KAS 297B's knob left it between", async () => {
  // The thousands taken, the hundreds not: neither as it was nor as
  // wanted, not the pilot's.
  const box = { route: IFR_ROUTE, timers: [15000, 1000, 2000, 500, 50] };
  const { s, values, logged } = autopilotSender(box, true);
  const events = kasKnob(values);
  Object.defineProperty(values, "H:kas297b_100_DEC", {
    configurable: true,
    set: () => {
      events.push("H:kas297b_100_DEC");
    },
  });
  values.TITLE = KAS_TITLE;
  values["CIRCUIT ON:61"] = 1;
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 3500;
  await poll(s);
  assert.equal(values["AUTOPILOT ALTITUDE LOCK VAR:1"], 8500);
  assert.equal(
    s.setupStatus.get(),
    "Cockpit set 01:00Z: HDG 090; not taken: ALT",
  );
  assert.equal(s.setupWarn, true);
  assert.equal(
    s.setupLines.get()[0],
    "Autopilot altitude FL80 not taken by this aircraft (KAS 297B, by its knob)",
  );
  assert.match(
    logged.error.join("\n"),
    /cockpit set-up: Autopilot altitude FL80 not taken by this aircraft \(KAS 297B, by its knob\)/,
  );
  assert.doesNotMatch(logged.log.join("\n"), /meanwhile/);
});

test("Sender: cockpit set-up, the autopilot's altitude: not taken where the KAS 297B's knob, set again, left it between", async () => {
  const box = {
    route: IFR_ROUTE,
    timers: [15000, 1000, 2000, 500, 50],
    caught: {},
  };
  const { s, values, logged } = autopilotSender(box, true);
  const events = kasKnob(values);
  values.TITLE = KAS_TITLE;
  values["CIRCUIT ON:61"] = 1;
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 3500;
  await poll(s);
  assert.equal(s.setupStatus.get(), "Cockpit set 01:00Z: ALT FL80, HDG 090");
  // The aircraft puts back its 3500; set again, the hundreds don't take.
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 3500;
  Object.defineProperty(values, "H:kas297b_100_DEC", {
    configurable: true,
    set: () => {
      events.push("H:kas297b_100_DEC");
    },
  });
  box.caught[10000]();
  await settle();
  assert.equal(values["AUTOPILOT ALTITUDE LOCK VAR:1"], 8500);
  box.caught[10000]();
  await settle();
  const line =
    "ALT went back to 3500 after it was set; set again, the KAS 297B's knob left it at 8500: not taken";
  assert.equal(
    s.setupStatus.get(),
    "Cockpit set 01:00Z: HDG 090; not taken: ALT",
  );
  assert.equal(s.setupWarn, true);
  assert.equal(s.setupLines.get()[0], line);
  assert.ok(logged.error.includes("[SkyDemonConnect] cockpit set-up: " + line));
  assert.doesNotMatch(logged.log.join("\n"), /yours kept/);
});

test("Sender: cockpit set-up, the autopilot's altitude: a KAS 297B click without an answer may have clicked", async () => {
  // Its first click taken, but not answered in 10 s: the knob stops,
  // and the selector left between is not taken, not the pilot's.
  const box = {
    route: IFR_ROUTE,
    timers: [15000, 1000, 2000, 500, 50, 10000],
    late: ["H:kas297b_1000_INC"],
  };
  const { s, values, logged } = autopilotSender(box, true);
  const events = kasKnob(values);
  values.TITLE = KAS_TITLE;
  values["CIRCUIT ON:61"] = 1;
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 3500;
  await poll(s);
  await settle();
  // Its 10 s pass at once here: the recheck sets it again, once, and
  // the knob stops again at its click without an answer.
  assert.deepEqual(events, Array(2).fill("H:kas297b_1000_INC"));
  assert.equal(values["AUTOPILOT ALTITUDE LOCK VAR:1"], 5500);
  assert.equal(s.setupWarn, true);
  // Left between again, at 5500, said so.
  assert.equal(
    s.setupLines.get()[0],
    "ALT not taken at first; set again, the KAS 297B's knob left it at 5500: not taken",
  );
  assert.match(
    logged.error.join("\n"),
    /its knob turned 0 x H:kas297b_1000_INC, stopped, a click got no answer: ALT now 4500/,
  );
});

test("Sender: cockpit set-up, the autopilot's altitude: put back again after the KAS 297B's knob set it again, the aircraft's", async () => {
  const box = {
    route: IFR_ROUTE,
    timers: [15000, 1000, 2000, 500, 50],
    caught: {},
  };
  const { s, values } = autopilotSender(box, true);
  kasKnob(values);
  values.TITLE = KAS_TITLE;
  values["CIRCUIT ON:61"] = 1;
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 3500;
  await poll(s);
  // Put back, set again by the knob, put back again: the aircraft keeps
  // its own, not the knob's doing.
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 3500;
  box.caught[10000]();
  await settle();
  assert.equal(values["AUTOPILOT ALTITUDE LOCK VAR:1"], 8000);
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 3500;
  box.caught[10000]();
  await settle();
  assert.equal(
    s.setupLines.get()[0],
    "ALT went back to 3500 after it was set, also when set again: the aircraft's autopilot keeps its own",
  );
  assert.equal(s.setupWarn, true);
});

test("Sender: cockpit set-up, the autopilot's altitude: changed meanwhile where the KAS 297B's knob didn't click", async () => {
  // Its first click refused, as the pilot dials 5000: the knob turned
  // nothing, the value changed meanwhile, neither taken nor not.
  const box = { route: IFR_ROUTE, timers: [15000, 1000, 2000, 500, 50] };
  const { s, values, logged } = autopilotSender(box, true);
  kasKnob(values);
  Object.defineProperty(values, "H:kas297b_1000_INC", {
    configurable: true,
    set: () => {
      values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 5000;
      throw new Error("refused");
    },
  });
  values.TITLE = KAS_TITLE;
  values["CIRCUIT ON:61"] = 1;
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 3500;
  await poll(s);
  assert.equal(s.setupStatus.get(), "Cockpit set 01:00Z: HDG 090");
  assert.equal(s.setupWarn, false);
  const line = "Autopilot altitude FL80: changed to FL50 meanwhile";
  assert.equal(s.setupLines.get()[0], line);
  assert.ok(logged.log.includes("[SkyDemonConnect] cockpit set-up: " + line));
});

test("Sender: cockpit set-up, the autopilot's altitude: the KAS 297B's knob stops at a click without an answer", async () => {
  const box = {
    route: IFR_ROUTE,
    timers: [15000, 1000, 2000, 500, 50, 10000],
    slow: ["H:kas297b_1000_INC"],
  };
  const { s, values, logged } = autopilotSender(box, true);
  const events = kasKnob(values);
  values.TITLE = KAS_TITLE;
  values["CIRCUIT ON:61"] = 1;
  values["AUTOPILOT ALTITUDE LOCK VAR:1"] = 3500;
  await poll(s);
  await settle();
  assert.deepEqual(events, []);
  const errors = logged.error.join("\n");
  // Sent once, not 5 times, each 10 s; once more as the recheck sets it
  // again, its 10 s passing at once here.
  assert.equal(
    errors.split("H:kas297b_1000_INC: no answer in 10 s").length - 1,
    2,
  );
  assert.match(
    errors,
    /its knob turned 0 x H:kas297b_1000_INC, stopped, a click got no answer: ALT now 3500/,
  );
  assert.equal(
    s.setupLines.get()[0],
    "Autopilot altitude FL80 not taken by this aircraft",
  );
});
