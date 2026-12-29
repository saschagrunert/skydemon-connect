// Unit tests of the heading bug, which both scripts set as the aircraft is
// lined up for takeoff and the route plugin on final, see HeadingBug. See
// load.js and efb-cockpit-helpers.js.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { plain, settle } = require("./load.js");
const { poll, simFac } = require("./efb-helpers.js");
const {
  NAV_FACILITIES,
  NAV_ROUTE,
  cockpitSender,
} = require("./efb-cockpit-helpers.js");

const BUG = "AUTOPILOT HEADING LOCK DIR:1";
const HDG = "AUTOPILOT HEADING LOCK";
const POWER = "ELECTRICAL AVIONICS BUS VOLTAGE";
const RAD = Math.PI / 180;
const FIELD = { lat: 50, lon: 7 };

/** Where ahead metres from from along the true course, off to its right, is. */
function at(course, ahead, off = 0, from = FIELD) {
  const [sin, cos] = [Math.sin(course * RAD), Math.cos(course * RAD)];
  const lat = from.lat + (ahead * cos - off * sin) / 6371008.8 / RAD;
  return {
    lat,
    lon:
      from.lon +
      (ahead * sin + off * cos) / 6371008.8 / RAD / Math.cos(lat * RAD),
  };
}

/** A runway as the sim has it, 1000 m by 30 m around FIELD but for more. */
const runway = (designation, direction, more) => ({
  latitude: FIELD.lat,
  longitude: FIELD.lon,
  designation,
  direction,
  length: 1000,
  width: 30,
  designatorCharPrimary: 0,
  designatorCharSecondary: 0,
  ...more,
});

// 3° west of variation: runway 25's magnetic heading is 247°.
const RUNWAY = runway("7-25", 64);
const [AT_07, AT_25] = [at(64, -450), at(244, -450)];

// The final of an approach to runway 25, from 5 NM out: its course is a
// degree off the runway's.
const FINAL = {
  key: "EDAA ILS 25",
  name: "ILS 25",
  at: at(245, -9260 - 500),
  course: 245,
  lengthM: 9260,
  magnetic: 248,
  missed: false,
};

/**
 * An aircraft on the ground at FIELD, beside runways, its avionics on, the
 * bug at 93°: stand puts it at p, heading nose, fly in the air alike, and
 * after looks s seconds, giving what was told of it. keys are the bug's key
 * events.
 */
function pilot(runways = [RUNWAY], values = {}, refused = [], more = {}) {
  const airport = Object.assign(simFac("A", "EDAA", 50, 7), { runways });
  const box = { route: null, facilities: [airport], state: "INGAME", ...more };
  const t = cockpitSender(
    box,
    { [BUG]: 93, "PLANE LONGITUDE": 7.01, "PLANE LATITUDE": 50, ...values },
    refused,
  );
  const { setup } = t.s;
  const { bug } = setup;
  bug.on = bug.mine = true;
  // Without a set-up waiting for its route.
  setup.on = false;
  const after = async (s) => {
    const told = [];
    for (let i = 0; i < s; i++) {
      t.clock.now += 1000;
      const trying = bug.look();
      told.push(trying && (await trying));
      await settle();
    }
    return plain(told.filter(Boolean).map((of) => of.line));
  };
  const put = (p, nose, air, set) =>
    Object.assign(t.values, {
      "PLANE LATITUDE": p.lat,
      "PLANE LONGITUDE": p.lon,
      "PLANE HEADING DEGREES TRUE": nose,
      "GPS GROUND TRUE TRACK": nose,
      "SIM ON GROUND": air ? 0 : 1,
      "ON ANY RUNWAY": 1,
      "GROUND VELOCITY": air ? 90 : 0,
      "PLANE ALT ABOVE GROUND": air ? 1500 : 0,
      ...set,
    });
  return Object.assign(t, {
    setup,
    bug,
    box,
    after,
    airport,
    stand: (p, nose, set) => put(p, nose, false, set),
    fly: (p, nose, set) => put(p, nose, true, set),
    keys: () =>
      plain(t.all.filter(([k]) => k === "K:HEADING_BUG_SET").map(([, v]) => v)),
  });
}

/** pilot on final, where the avionics have FINAL. */
function arriving(values, refused) {
  const t = pilot([RUNWAY], values, refused);
  t.bug.final = () => t.final;
  t.final = FINAL;
  t.fly(at(245, 0, 0, FINAL.at), 245);
  return t;
}

const TO_25 = "Heading bug 247°, runway 25";
const TO_07 = "Heading bug 067°, runway 07";
const ON_FINAL = "Heading bug 248°, final of ILS 25";

test("lined up: the bug goes to the runway's magnetic heading, once, and stays as the pilot turns it", async () => {
  const t = pilot();
  assert.deepEqual(await t.after(30), [], "beside it");
  t.stand(AT_25, 244);
  assert.deepEqual(await t.after(10), [TO_25]);
  assert.deepEqual(t.keys(), [247]);
  assert.equal(t.bug.line, TO_25);
  t.values[BUG] = 120;
  assert.deepEqual(await t.after(60), []);
  // The takeoff, and as it climbs out.
  t.stand(at(244, 0), 244, { "GROUND VELOCITY": 60 });
  assert.deepEqual(await t.after(5), []);
  t.fly(at(244, 2000), 244);
  assert.deepEqual(await t.after(60), []);
  assert.deepEqual(t.keys(), [247]);
  // Only the bug.
  assert.deepEqual(plain(t.all.map(([k]) => k)), ["K:HEADING_BUG_SET"]);
});

test("lined up: standing for 3 looks, or rolling at 30 kt, within 10° of the runway and on its width", async () => {
  for (const [name, p, nose, more, want] of [
    ["rolling", AT_25, 244, { "GROUND VELOCITY": 31 }, [TO_25]],
    ["taxiing", AT_25, 244, { "GROUND VELOCITY": 15 }, []],
    ["9° off", AT_25, 253, {}, [TO_25]],
    ["11° off", AT_25, 255, {}, []],
    ["across", at(64, 0), 334, {}, []],
    ["the other way", AT_07, 64, {}, [TO_07]],
    ["over north", at(64, 0), 64 - 360, {}, [TO_07]],
    ["on its edge", at(244, -450, 14), 244, { "ON ANY RUNWAY": 0 }, []],
    ["on its shoulder", at(244, -450, 50), 244, {}, [TO_25]],
    ["beside it", at(244, -450, 70), 244, {}, []],
    ["short of it", at(244, -540), 244, {}, [TO_25]],
    ["the holding point", at(244, -600), 244, {}, []],
    ["slewing", AT_25, 244, { "IS SLEW ACTIVE": 1 }, []],
    ["no autopilot", AT_25, 244, { "AUTOPILOT AVAILABLE": 0 }, []],
  ]) {
    const t = pilot();
    await t.after(10);
    t.stand(p, nose, more);
    assert.deepEqual(await t.after(10), want, name);
  }
  const t = pilot();
  await t.after(10);
  t.stand(AT_25, 244);
  assert.deepEqual(await t.after(2), [], "2 looks");
});

test("lined up: of parallel runways the nearer, by its letter; none without its data, asked 3 times at most", async () => {
  const beside = at(334, 200);
  const [left, right] = [1, 2].map((letter) => ({
    designatorCharPrimary: letter,
    designatorCharSecondary: 3 - letter,
  }));
  const t = pilot([
    runway("7-25", 64, {
      ...left,
      latitude: beside.lat,
      longitude: beside.lon,
    }),
    runway("7-25", 64, right),
  ]);
  await t.after(10);
  t.stand(AT_25, 244);
  assert.deepEqual(await t.after(5), ["Heading bug 247°, runway 25L"]);

  const none = pilot([]);
  await none.after(10);
  none.stand(AT_25, 244);
  assert.deepEqual(await none.after(60), []);

  const down = pilot();
  await down.after(10);
  let asked = 0;
  down.setup.facLoader = () => ({
    startNearestSearchSession: () => {
      asked++;
      return Promise.reject(new Error("down"));
    },
    getFacility: () => Promise.reject(new Error("down")),
  });
  down.bug.field = null;
  down.setup.applied = null;
  down.stand(AT_25, 244);
  assert.deepEqual(await down.after(60), []);
  assert.ok(asked >= 1 && asked <= 3, asked + " searches");
});

test("lined up: not over the bug the pilot turned on the ground, but over the avionics' own as they start", async () => {
  const t = pilot();
  await t.after(20);
  // ATC's initial heading.
  t.values[BUG] = 180;
  await t.after(5);
  t.stand(AT_25, 244);
  assert.deepEqual(await t.after(30), []);
  assert.deepEqual(t.keys(), []);

  // Turned back, it is none.
  const back = pilot();
  await back.after(20);
  back.values[BUG] = 180;
  await back.after(5);
  back.values[BUG] = 93;
  back.stand(AT_25, 244);
  assert.deepEqual(await back.after(5), [TO_25]);

  // Lined up with the power off: once it lasted 5 s.
  const cold = pilot([RUNWAY], { [POWER]: 0 });
  cold.stand(AT_25, 244);
  await cold.after(20);
  cold.values[POWER] = 28;
  cold.values[BUG] = 1;
  assert.deepEqual(await cold.after(5), []);
  assert.deepEqual(await cold.after(5), [TO_25]);
});

test("lined up: not over the bug the pilot turned right after a set-up's showed, but over that, also shown late or rounded", async () => {
  for (const [name, reads, want] of [
    ["turned a second later", [110, 180], []],
    ["shown 2 s later", [93, 93, 110], [TO_25]],
    ["rounded", [109, 109, 109], [TO_25]],
  ]) {
    const t = pilot();
    await t.after(10);
    t.bug.sets([{ key: "hdg", want: 110 }]);
    for (const got of reads) {
      t.values[BUG] = got;
      await t.after(1);
    }
    await t.after(5);
    t.stand(AT_25, 244);
    assert.deepEqual(await t.after(10), want, name);
  }
});

test("lined up: it waits for a set-up that runs or whose bug is yet to show, standing also for one waiting", async () => {
  const lined = async (set) => {
    const t = pilot();
    await t.after(10);
    t.stand(AT_25, 244);
    set(t);
    return t;
  };
  const late = await lined((t) => t.bug.sets([{ key: "hdg", want: 110 }]));
  // Rolling, so that only the bug not shown yet holds it.
  late.values["GROUND VELOCITY"] = 40;
  assert.deepEqual(await late.after(2), []);
  late.values[BUG] = 110;
  assert.deepEqual(await late.after(2), [TO_25]);

  const runs = await lined((t) => (t.setup.runs = () => true));
  assert.deepEqual(await runs.after(10), []);
  runs.setup.runs = () => false;
  assert.deepEqual(await runs.after(1), [TO_25]);

  const waits = await lined((t) => {
    t.setup.on = true;
    t.setup.waiting = {};
  });
  assert.deepEqual(await waits.after(20), []);
  waits.values["GROUND VELOCITY"] = 40;
  assert.deepEqual(await waits.after(1), [TO_25]);
});

test("lined up: backtracked, the takeoff's direction wins, but not over the pilot's", async () => {
  const t = pilot();
  await t.after(10);
  t.stand(AT_25, 64);
  assert.deepEqual(await t.after(5), [TO_07]);
  t.stand(at(64, 400), 64, { "GROUND VELOCITY": 15 });
  await t.after(20);
  t.stand(at(64, 450), 150, { "GROUND VELOCITY": 5 });
  await t.after(5);
  t.stand(at(64, 450), 244);
  assert.deepEqual(await t.after(5), [TO_25]);
  assert.deepEqual(t.keys(), [67, 247]);

  // One the pilot turned after the first stays.
  t.values[BUG] = 200;
  await t.after(5);
  t.stand(AT_07, 64);
  assert.deepEqual(await t.after(10), []);
});

test("in HDG mode it is left, and set once that is off; there already, no key event and no word", async () => {
  const t = pilot([RUNWAY], { [HDG]: 1 });
  await t.after(10);
  t.stand(AT_25, 244);
  assert.deepEqual(await t.after(30), []);
  t.values[HDG] = 0;
  assert.deepEqual(await t.after(5), [TO_25]);
  t.values[HDG] = 1;
  await t.after(5);
  t.values[HDG] = 0;
  assert.deepEqual(await t.after(5), []);
  assert.deepEqual(t.keys(), [247]);

  const there = pilot([RUNWAY], { [BUG]: 247.3 });
  await there.after(10);
  there.stand(AT_25, 244);
  assert.deepEqual(await there.after(10), []);
  assert.deepEqual(there.keys(), []);
});

test("rejected, it isn't set again on the same runway; landed, touching or stopping and going neither, but on the next takeoff", async () => {
  const t = pilot();
  await t.after(10);
  t.stand(AT_25, 244);
  assert.deepEqual(await t.after(5), [TO_25]);
  t.values[BUG] = 247;
  t.stand(at(244, 0), 244, { "GROUND VELOCITY": 50 });
  await t.after(5);
  t.values["GROUND VELOCITY"] = 0;
  assert.deepEqual(await t.after(10), []);

  t.fly(at(244, 3000), 244);
  t.values[BUG] = 30;
  await t.after(60);
  // The touchdown, in a crab, a full stop, and off again.
  t.stand(at(244, -300), 256, { "GROUND VELOCITY": 60 });
  await t.after(2);
  t.stand(at(244, 0), 244, { "GROUND VELOCITY": 40 });
  await t.after(5);
  t.values["GROUND VELOCITY"] = 0;
  assert.deepEqual(await t.after(20), []);
  t.fly(at(244, 3000), 244);
  await t.after(60);
  t.stand(at(244, 200), 244, { "GROUND VELOCITY": 50 });
  await t.after(5);
  // Off the runway, and back to it.
  t.stand(at(244, 300, 200), 334, { "GROUND VELOCITY": 10 });
  await t.after(20);
  t.stand(AT_25, 244);
  assert.deepEqual(await t.after(5), [TO_25]);
});

test("an aircraft that doesn't take it is told once, and not asked again", async () => {
  const t = pilot([RUNWAY], {}, ["K:HEADING_BUG_SET"]);
  await t.after(10);
  t.stand(AT_25, 244);
  assert.deepEqual(await t.after(60), [
    "Heading bug 247° not taken by this aircraft",
  ]);
  assert.deepEqual(t.keys(), [247]);
});

test("switched off, or left to the other script, nothing at takeoff; off before the first answer", async () => {
  for (const of of ["on", "mine"]) {
    const t = pilot();
    t.bug[of] = false;
    await t.after(10);
    t.stand(AT_25, 244);
    assert.deepEqual(await t.after(20), [], of);
    t.bug[of] = true;
    assert.deepEqual(await t.after(5), [TO_25], of);
  }
  const { s } = cockpitSender({ route: null, state: "INGAME" });
  assert.equal(s.setup.bug.on, false);
});

test("on final: the bug goes to the approach's course, once, and stays as the pilot turns it, also in HDG mode", async () => {
  const t = arriving();
  // Not the runway's, though the pilot had it turned in the air.
  t.values[BUG] = 310;
  assert.deepEqual(await t.after(4), []);
  assert.deepEqual(await t.after(10), [ON_FINAL]);
  assert.deepEqual(t.keys(), [248]);
  t.values[BUG] = 200;
  t.values[HDG] = 1;
  await t.after(10);
  t.values[HDG] = 0;
  assert.deepEqual(await t.after(20), []);
  assert.deepEqual(t.keys(), [248]);

  // Without an app of its own to set the takeoff's: the plugin's alone.
  const other = arriving();
  other.bug.mine = false;
  assert.deepEqual(await other.after(15), [ON_FINAL]);
});

test("on final: vectors in HDG mode until LOC captures, set once HDG is off", async () => {
  const t = arriving({ [HDG]: 1, [BUG]: 215 });
  t.fly(at(245, -3000, 3000, FINAL.at), 215);
  await t.after(20);
  t.fly(at(245, 2000, 0, FINAL.at), 245);
  assert.deepEqual(await t.after(20), []);
  assert.deepEqual(t.keys(), []);
  t.values[HDG] = 0;
  assert.deepEqual(await t.after(5), [ON_FINAL]);
});

test("on final: only on its course, near it, below 5000 ft above the ground, not climbing", async () => {
  for (const [name, p, nose, more, want] of [
    ["4 NM before the fix", [-7400, 0], 245, {}, [ON_FINAL]],
    ["6 NM before it", [-11100, 0], 245, {}, []],
    ["past its end", [9400, 0], 245, {}, []],
    ["14° off", [0, 0], 259, {}, [ON_FINAL]],
    ["16° off", [0, 0], 261, {}, []],
    ["0.4 NM beside", [0, 740], 245, {}, [ON_FINAL]],
    ["0.6 NM beside", [0, 1110], 245, {}, []],
    ["crossing it", [0, 0], 335, {}, []],
    ["outbound", [0, 0], 65, {}, []],
    ["high", [0, 0], 245, { "PLANE ALT ABOVE GROUND": 5100 }, []],
    ["climbing", [0, 0], 245, { "VERTICAL SPEED": 700 }, []],
    ["slewing", [0, 0], 245, { "IS SLEW ACTIVE": 1 }, []],
  ]) {
    const t = arriving();
    t.fly(at(245, ...p, FINAL.at), nose, more);
    assert.deepEqual(await t.after(10), want, name);
  }
  const none = arriving();
  none.final = null;
  assert.deepEqual(await none.after(20), []);
});

test("a go-around leaves it, and the next final, or that of another approach, counts anew", async () => {
  const t = arriving();
  assert.deepEqual(await t.after(10), [ON_FINAL]);
  t.values[BUG] = 200;
  t.final = { ...FINAL, missed: true };
  assert.deepEqual(await t.after(20), []);
  t.final = FINAL;
  t.fly(at(245, 0, 0, FINAL.at), 245);
  assert.deepEqual(await t.after(10), [ON_FINAL]);
  // Round the circuit, no missed approach flown.
  t.values[BUG] = 200;
  t.fly(at(245, 0, 4000, FINAL.at), 65);
  await t.after(5);
  t.fly(at(245, 0, 0, FINAL.at), 245);
  assert.deepEqual(await t.after(10), [ON_FINAL]);
  t.final = { ...FINAL, key: "EDAA RNAV 25", name: "", magnetic: 247 };
  assert.deepEqual(await t.after(10), ["Heading bug 247°, final"]);
});

test("a new flight, or a paused sim, whose looks stop, sets nothing by itself", async () => {
  const t = pilot();
  await t.after(10);
  t.stand(AT_25, 244);
  t.bug.look();
  t.bug.reset();
  assert.deepEqual(t.keys(), []);
  assert.equal(t.bug.line, "");
  assert.equal(t.bug.mine, false);

  // Left as it is read back: that flight's isn't told.
  const left = pilot();
  await left.after(10);
  left.stand(AT_25, 244, { "GROUND VELOCITY": 15 });
  await left.after(5);
  left.values["GROUND VELOCITY"] = 40;
  left.clock.now += 1000;
  const trying = left.bug.look();
  assert.ok(trying);
  left.bug.reset();
  assert.equal(await trying, null);
  assert.deepEqual(left.keys(), [247]);
  assert.equal(left.bug.line, "");
});

const AIRPORT = Object.assign({}, NAV_FACILITIES[0], { runways: [RUNWAY] });
const HEADINGS = (all) =>
  plain(all.filter(([k]) => k === "K:HEADING_BUG_SET").map(([, v]) => v));

/**
 * cockpitSender's of NAV_ROUTE, whose departure has RUNWAY: moved, 1 km from
 * it, or, with on, lined up on runway 25.
 */
function departing(on, box = {}) {
  const spot = on ? AT_25 : at(334, 1000);
  const t = cockpitSender(
    Object.assign(box, {
      route: NAV_ROUTE,
      facilities: [AIRPORT, ...NAV_FACILITIES.slice(1)],
    }),
    {
      "PLANE LATITUDE": spot.lat,
      "PLANE LONGITUDE": spot.lon,
      "PLANE HEADING DEGREES TRUE": 244,
      "ON ANY RUNWAY": on ? 1 : 0,
    },
  );
  t.box = box;
  t.notices = [];
  t.s.notify = (text, style) =>
    text.includes("Heading") && t.notices.push([text, style]);
  t.lineUp = () =>
    Object.assign(t.values, {
      "PLANE LATITUDE": AT_25.lat,
      "PLANE LONGITUDE": AT_25.lon,
      "ON ANY RUNWAY": 1,
    });
  t.look = async (n) => {
    for (let i = 0; i < n; i++) {
      t.clock.now += 1000;
      await t.s.sayHeadingBug();
      await settle();
    }
  };
  return t;
}

test("Sender: set up lined up, the bug goes to the runway's heading, not the first leg's course, the courses as ever", async () => {
  const t = departing(true);
  await poll(t.s);
  assert.deepEqual(HEADINGS(t.all), [247]);
  assert.deepEqual(
    plain(t.s.setupLines.get()).filter((l) =>
      /^(Heading|NAV\d course)/.test(l),
    ),
    [
      "Heading bug 247°: runway 25's magnetic heading, 244° true, variation 3° W",
      "NAV1 course 093°: the leg to INN's magnetic course, 090° true, variation 3° W",
      "NAV2 course 093°: the leg to LEG's magnetic course, 090° true, variation 3° W",
    ],
  );
  assert.match(
    t.s.setupStatus.get(),
    /: ALT 4500, HDG 247, CRS1 093, CRS2 093, /,
  );
  // The takeoff's moment is done with it.
  await poll(t.s);
  await t.look(20);
  assert.deepEqual(HEADINGS(t.all), [247]);
  assert.deepEqual(t.notices, []);
  // Saved again with another first leg, it stays the runway's.
  t.box.route = Object.assign({}, NAV_ROUTE, {
    id: "r2",
    savedAt: NAV_ROUTE.savedAt + 60000,
    points: NAV_ROUTE.points.map((p, i) =>
      i === 1 ? Object.assign({}, p, { lat: 50.2 }) : p,
    ),
  });
  await poll(t.s);
  assert.deepEqual(HEADINGS(t.all), [247]);

  // Switched off, the first leg's as before.
  const off = departing(true);
  off.box.route = Object.assign({}, NAV_ROUTE, { cockpitBug: false });
  await poll(off.s);
  await poll(off.s);
  await off.look(10);
  assert.deepEqual(HEADINGS(off.all), [93]);
});

test("Sender: lined up after the set-up, the app sets the bug, notifies and shows it; no set again puts the first leg's back", async () => {
  const t = departing(false);
  await poll(t.s);
  await poll(t.s);
  assert.deepEqual(HEADINGS(t.all), [93]);
  await t.look(10);
  assert.equal(t.s.bugSaid.get(), "");
  t.lineUp();
  await t.look(5);
  assert.deepEqual(HEADINGS(t.all), [93, 247]);
  assert.deepEqual(plain(t.notices), [[TO_25, "info"]]);
  assert.equal(t.s.bugSaid.get(), TO_25);
  t.box.route = Object.assign({}, NAV_ROUTE, {
    id: "r2",
    savedAt: NAV_ROUTE.savedAt + 60000,
    points: NAV_ROUTE.points.map((p, i) =>
      i === 1 ? Object.assign({}, p, { lat: 50.2 }) : p,
    ),
  });
  await poll(t.s);
  await t.look(5);
  assert.deepEqual(HEADINGS(t.all), [93, 247]);
  assert.equal(t.s.bugSaid.get(), TO_25);
});

const COURSES = (all) =>
  plain(all.filter(([k]) => k === "K:VOR1_SET").map(([, v]) => v));
const REFUSED = { get: () => 93, set: () => {} };

/** departing's set up without a VOR on NAV1, so that its course may go too. */
async function byHand(values = {}, box = {}) {
  const t = departing(false, box);
  // Its points without the VORs, NAV_ROUTE's first leg's course the same.
  t.box.facilities = [AIRPORT];
  t.s.notify = (text, style) =>
    /Heading|NAV1/.test(text) && t.notices.push([text, style]);
  Object.assign(t.values, values);
  await poll(t.s);
  await poll(t.s);
  await t.look(10);
  assert.deepEqual(COURSES(t.all), [93]);
  return t;
}

test("Sender: NAV1's course goes with the bug to the runway, one word for both, or for each as the aircraft took it", async () => {
  const COURSE = "NAV1 course 247°, runway 25";
  const not = (what) => what + " not taken by this aircraft";
  for (const [name, set, sets, told, page] of [
    [
      "both",
      () => {},
      [247],
      ["Heading bug and course 247°, runway 25", "info"],
      [TO_25, COURSE],
    ],
    [
      "the course refused",
      (t) => Object.defineProperty(t.values, "NAV OBS:1", REFUSED),
      [247],
      [TO_25 + "; " + not("NAV1 course 247°"), "warning"],
      [TO_25, not("NAV1 course 247°")],
    ],
    [
      "both refused",
      (t) => {
        Object.defineProperty(t.values, "NAV OBS:1", REFUSED);
        Object.defineProperty(t.values, BUG, REFUSED);
      },
      [247],
      [not("Heading bug and course 247°"), "warning"],
      [not("Heading bug 247°"), not("NAV1 course 247°")],
    ],
    [
      "the course there already",
      (t) => (t.values["NAV OBS:1"] = 247),
      [],
      [TO_25, "info"],
      [TO_25, ""],
    ],
    [
      "the bug there already",
      (t) => (t.values[BUG] = 247),
      [],
      undefined,
      ["", ""],
    ],
    [
      "the course the pilot's",
      (t) => (t.values["NAV OBS:1"] = 300),
      [],
      [TO_25, "info"],
      [TO_25, ""],
    ],
  ]) {
    const t = await byHand();
    set(t);
    await t.look(1);
    t.lineUp();
    await t.look(6);
    assert.deepEqual(COURSES(t.all).slice(1), sets, name);
    assert.deepEqual(plain(t.notices), told ? [told] : [], name);
    assert.deepEqual([t.s.bugSaid.get(), t.s.courseSaid.get()], page, name);
  }
});

test("Sender: set up lined up, NAV1's course goes to the runway's heading with the bug, NAV2's to the first leg's", async () => {
  const t = departing(true);
  t.box.facilities = [AIRPORT];
  await poll(t.s);
  await poll(t.s);
  assert.deepEqual(COURSES(t.all), [247]);
  assert.ok(
    t.s.setupLines
      .get()
      .includes(
        "NAV1 course 247°: runway 25's magnetic heading, 244° true, variation 3° W",
      ),
  );
  assert.match(t.s.setupStatus.get(), /, HDG\/CRS1 247, CRS2 093, /);
});

/** Has t fly the GPS's leg between idents due east, 5 NM a leg. */
function legTo(t, prev, next, set) {
  const ends = { A: 7, B: 7.2, C: 7.4, D: 7.6 };
  t.values["GPS WP PREV ID"] = prev;
  t.values["GPS WP NEXT ID"] = next;
  Object.assign(t.values, {
    "SIM ON GROUND": 0,
    "ON ANY RUNWAY": 0,
    "GROUND VELOCITY": 90,
    "PLANE ALT ABOVE GROUND": 1000,
    "PLANE LATITUDE": 50,
    "PLANE LONGITUDE": ends[prev] + 0.05,
    "GPS GROUND TRUE TRACK": 100,
    "GPS DRIVES NAV1": 1,
    "GPS WP PREV LAT": 50,
    "GPS WP PREV LON": ends[prev],
    "GPS WP NEXT LAT": 50,
    "GPS WP NEXT LON": ends[next],
    "GPS WP DESIRED TRACK": 93,
    ...set,
  });
}

test("Sender: in flight a course not taken is told once, and left for the flight", async () => {
  const t = await byHand({ "NAV OBS:1": 120 });
  legTo(t, "A", "B", { "GPS WP DESIRED TRACK": 95 });
  Object.defineProperty(t.values, "NAV OBS:1", REFUSED);
  await t.look(20);
  // Turned by the pilot, as it reads, before the first leg: the next.
  legTo(t, "B", "C", { "GPS WP DESIRED TRACK": 97 });
  await t.look(20);
  legTo(t, "C", "D", { "GPS WP DESIRED TRACK": 96 });
  await t.look(20);
  assert.equal(COURSES(t.all).length, 2);
  assert.deepEqual(plain(t.notices), [[t.s.courseSaid.get(), "warning"]]);
  assert.match(
    t.s.courseSaid.get(),
    /^NAV1 course 09\d° not taken by this aircraft$/,
  );
});

test("Sender: with NAV1 on a VOR of the route the course goes along the GPS's legs while the CDI is on GPS, and back to that VOR's as it goes to NAV1", async () => {
  const t = departing(false);
  await poll(t.s);
  await poll(t.s);
  assert.deepEqual(COURSES(t.all), [93]);
  assert.equal(t.values["NAV ACTIVE FREQUENCY:1"], 115);
  // The CDI on NAV1: the VOR's, also lined up.
  t.lineUp();
  await t.look(10);
  assert.deepEqual(COURSES(t.all), [93]);
  assert.deepEqual(plain(t.notices), [[TO_25, "info"]]);
  legTo(t, "A", "B", { "GPS WP DESIRED TRACK": 96 });
  await t.look(20);
  assert.deepEqual(COURSES(t.all), [93, 96]);
  t.values["GPS DRIVES NAV1"] = 0;
  await t.look(20);
  assert.deepEqual(COURSES(t.all), [93, 96, 93]);
  assert.equal(t.s.courseSaid.get(), "NAV1 course 093°, leg to the VOR INN");
  t.values["GPS DRIVES NAV1"] = 1;
  await t.look(20);
  assert.deepEqual(COURSES(t.all), [93, 96, 93, 96]);
  // One tapped on the page, not of the route: no course of it is known.
  t.values["NAV ACTIVE FREQUENCY:1"] = 110.4;
  t.s.setup.takeOwn("nav1s", 110.4);
  legTo(t, "B", "C", { "GPS WP DESIRED TRACK": 94 });
  await t.look(20);
  t.values["GPS DRIVES NAV1"] = 0;
  await t.look(20);
  assert.deepEqual(COURSES(t.all), [93, 96, 93, 96, 94]);
  assert.deepEqual(plain(t.notices), [[TO_25, "info"]]);
});

test("Sender: a VOR's course not taken as the CDI goes to NAV1 is told, and the course left for the flight", async () => {
  const t = departing(false);
  t.s.notify = (text, style) =>
    /NAV1/.test(text) && t.notices.push([text, style]);
  await poll(t.s);
  await poll(t.s);
  await t.look(1);
  legTo(t, "A", "B", { "GPS WP DESIRED TRACK": 96 });
  await t.look(20);
  Object.defineProperty(t.values, "NAV OBS:1", { get: () => 96, set() {} });
  t.values["GPS DRIVES NAV1"] = 0;
  await t.look(20);
  t.values["GPS DRIVES NAV1"] = 1;
  legTo(t, "B", "C", { "GPS WP DESIRED TRACK": 95 });
  await t.look(20);
  assert.deepEqual(COURSES(t.all), [93, 96, 93]);
  assert.deepEqual(plain(t.notices).slice(-1), [
    ["NAV1 course 093° not taken by this aircraft", "warning"],
  ]);
});

test("Sender: not taken is notified as a warning; what a route plugin set is told once a line, the app setting nothing", async () => {
  const t = departing(false);
  await poll(t.s);
  await poll(t.s);
  await t.look(10);
  Object.defineProperty(t.values, BUG, { get: () => 93, set: () => {} });
  t.lineUp();
  await t.look(5);
  assert.deepEqual(plain(t.notices), [
    ["Heading bug 247° not taken by this aircraft", "warning"],
  ]);

  const p = departing(true, { g1000: true });
  p.box.route = Object.assign({}, NAV_ROUTE, { cockpitBugDone: ON_FINAL });
  await poll(p.s);
  await poll(p.s);
  await p.look(20);
  assert.deepEqual(HEADINGS(p.all), []);
  assert.equal(p.s.bugSaid.get(), ON_FINAL);
  assert.deepEqual(plain(p.notices), [["The G1000: " + ON_FINAL, "info"]]);
});
