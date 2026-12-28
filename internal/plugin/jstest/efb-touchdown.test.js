// Unit tests of where on a runway the EFB app says the aircraft touched
// down, see findSpot. See load.js and efb-helpers.js.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { plain, settle } = require("./load.js");
const { LiveSubject, app, landedLines } = require("./efb-helpers.js");

const RAD = Math.PI / 180;
const FIELD = { lat: 50, lon: 7 };

/** Where m metres along the true course, and beside to its right, is. */
function off(course, along, beside = 0, from = FIELD) {
  const [sin, cos] = [Math.sin(course * RAD), Math.cos(course * RAD)];
  const lat = (along * cos - beside * sin) / 6371008.8 / RAD;
  const lon = (along * sin + beside * cos) / 6371008.8 / RAD;
  return {
    lat: from.lat + lat,
    lon: from.lon + lon / Math.cos(from.lat * RAD),
  };
}

/** A runway 1000 m long as the sim has it, around FIELD unless more says. */
function runway(designation, direction, more) {
  return Object.assign(
    {
      latitude: FIELD.lat,
      longitude: FIELD.lon,
      designation,
      direction,
      length: 1000,
      primaryThresholdLength: 0,
      secondaryThresholdLength: 0,
      designatorCharPrimary: 0,
      designatorCharSecondary: 0,
    },
    more,
  );
}

const GLIDES = {
  "SIM ON GROUND": 0,
  "PLANE ALT ABOVE GROUND": 300,
  "GROUND VELOCITY": 70,
};

/**
 * An aircraft in the air near FIELD, whose runways are given, or an airport
 * lookup in their place. land has it touch down at at, where the sim notes
 * it unless more.noted says another place, at fps, on track, and look for
 * sec seconds; fly has it climb away; said is what the page says of the
 * touchdowns, logged what the log on the PC gets of them, and spot the last
 * landing's. needed says what a landing needs, see FieldLooks.landings.
 */
function pilot(runways, needed = () => []) {
  const airport = Array.isArray(runways)
    ? () => Promise.resolve({ icao: "A      EDAA ", runways })
    : runways;
  const values = {
    "NUMBER OF ENGINES": 1,
    "ENG COMBUSTION:1": 1,
    "E:ZULU TIME": 36000,
  };
  const scope = app(values);
  // As the sim: radians, unless asked for in degrees.
  const read = (name, unit) =>
    /TOUCHDOWN L|TITUDE$/.test(name) && unit !== "degrees"
      ? (values[name] || 0) * RAD
      : values[name] || 0;
  const tracker = new scope.Tracker(read);
  const measured = new scope.Measured(read, airport, needed);
  // The page as it is told of a change, as with the engine stopped nothing
  // else has it look.
  /** @type {string[]} */
  let page = [];
  measured.flown = LiveSubject.create(null);
  measured.flown.sub((flown) => {
    page = landedLines(scope.landedHtml(tracker.times, null, flown));
  });
  const look = async (sec, set) => {
    Object.assign(values, set);
    for (let s = 0; s < sec; s++) {
      values["E:ZULU TIME"]++;
      tracker.tick(null, null);
      measured.tick(tracker, null);
      await settle();
    }
  };
  const place = (at) => ({
    "PLANE LATITUDE": at.lat,
    "PLANE LONGITUDE": at.lon,
  });
  const fly = async () => {
    for (const m of [3000, 2000, 1000]) {
      await look(1, Object.assign({}, GLIDES, place(off(0, m))));
    }
  };
  const land = async (at, more) => {
    const o = Object.assign(
      { fps: 3, track: 260, noted: at, kt: 50, sec: 8 },
      more,
    );
    await look(
      o.sec,
      Object.assign(place(at), {
        "SIM ON GROUND": 1,
        "PLANE ALT ABOVE GROUND": 0,
        "GROUND VELOCITY": o.kt,
        "GPS GROUND TRUE TRACK": o.track,
        "PLANE TOUCHDOWN NORMAL VELOCITY": o.fps,
        "PLANE TOUCHDOWN LATITUDE": o.noted.lat,
        "PLANE TOUCHDOWN LONGITUDE": o.noted.lon,
      }),
    );
  };
  const said = () => page.filter((line) => /^(Touchdown|\d\d:|RWY)/.test(line));
  const logged = () =>
    Array.from(scope.takeNotes()).filter((n) => n.startsWith("touchdown: "));
  const spot = () => {
    const { landings } = measured.flown.get();
    return landings[landings.length - 1].notes[0].spot;
  };
  return { fly, land, look, said, logged, spot };
}

test("where the aircraft touched down: the runway, by the track, and how far past its threshold", async () => {
  const one = runway("8-26", 80);
  const past = (m, course = 260) => off(course, m - 500);
  const both = (/** @type {number} */ m) => ({
    primaryThresholdLength: 90,
    secondaryThresholdLength: m,
  });
  const left = off(260, 0, -50);
  // Along RWY 26, 284 m past its threshold, unless more says otherwise.
  for (const [name, want, more] of [
    ["to 10 m", "RWY 26, 280 m past the threshold"],
    [
      "the other way",
      "RWY 08, 280 m past the threshold",
      { at: past(284, 80), track: 75 },
    ],
    ["at it", "RWY 26, at the threshold", { at: past(4) }],
    ["short", "RWY 26, 40 m short of the threshold", { at: past(-42) }],
    [
      "past a displaced threshold",
      "RWY 26, 130 m past the threshold",
      { runways: [runway("8-26", 80, both(150))] },
    ],
    [
      "on the runway, short of one",
      "RWY 26, 100 m short of the threshold",
      { runways: [runway("8-26", 80, both(384))] },
    ],
    [
      "a long one",
      "RWY 26, 1,230 m past the threshold",
      { runways: [runway("8-26", 80, { length: 4000 })], at: off(260, -766) },
    ],
    [
      "beside it, as add-on scenery may have it",
      "RWY 26, 500 m past the threshold",
      { at: off(260, 0, 58) },
    ],
    ["too far beside it", "", { at: off(260, 0, 63) }],
    ["too far short of it", "", { at: past(-63) }],
    ["beyond it", "", { at: past(1010) }],
    ["across it", "", { track: 300 }],
    ["no runways", "", { runways: [] }],
    ["no airport", "", { runways: () => Promise.resolve(null) }],
    ["no answer", "", { runways: () => Promise.reject(new Error("late")) }],
    ["no threshold", "", { runways: [runway("8-26", 80, both(NaN))] }],
    [
      "the nearer of two side by side",
      "RWY 26L, 500 m past the threshold",
      {
        at: off(260, 0, -40),
        runways: [
          runway("8-26", 80, { designatorCharSecondary: 2 }),
          runway("8-26", 80, {
            designatorCharSecondary: 1,
            latitude: left.lat,
            longitude: left.lon,
          }),
        ],
      },
    ],
    ...[
      [runway("10-28", 100), one],
      [one, runway("10-28", 100)],
    ].map((runways) => [
      "the one it rolls along where two cross, though less off the other",
      "RWY 26, 510 m past the threshold",
      { runways, at: off(260, 10, 4), track: 263 },
    ]),
    ["not where the aircraft is", "", { at: past(850), noted: past(284) }],
    ["slower than a runway's track", "", { kt: 19 }],
    [
      "named by where it points",
      "RWY SW, 280 m past the threshold",
      { runways: [runway("NE-SW", 80)] },
    ],
    ...["", undefined, "8", "8-", "0-0", "8-41", "8-<i>"].map((name) => [
      "a runway without a name: " + name,
      "",
      { runways: [runway(name, 80)] },
    ]),
  ]) {
    const o = Object.assign({ runways: [one], at: past(284) }, more);
    const p = pilot(o.runways);
    await p.fly();
    await p.land(o.at, o);
    await p.look(4, { "GROUND VELOCITY": 10 });
    const [line, ...others] = p.said();
    assert.deepEqual(others, [], name);
    assert.match(line, /^Touchdown 180 ft\/min/, name);
    assert.equal((/RWY.* the threshold/.exec(line) || [""])[0], want, name);
  }
});

test("of a bounce the rate is the hardest touch's and the place the first one's, never one noted before", async () => {
  const p = pilot([runway("8-26", 80)]);
  const at = (m) => off(260, m - 500);
  const hop = { "SIM ON GROUND": 0, "PLANE ALT ABOVE GROUND": 10 };
  await p.fly();
  // A bounce, the second noted elsewhere, and later, than the first.
  await p.land(at(100), { sec: 2 });
  await p.look(2, hop);
  await p.land(at(200), { fps: 1, noted: at(190) });
  // A touch and go with a bounce the sim doesn't note keeps the first.
  await p.fly();
  await p.land(at(300), { sec: 2 });
  await p.look(2, hop);
  await p.land(at(400), { noted: at(300) });
  // A rate without a place of its own: near, but the landing's before.
  await p.fly();
  await p.land(at(350), { fps: 2, noted: at(300) });
  // The same of a bounce's second, the harder one.
  await p.fly();
  await p.land(at(600), { sec: 2 });
  await p.look(2, hop);
  await p.land(at(700), { fps: 4, noted: at(600) });
  // MSFS moved the aircraft to the ground: neither a rate nor a place.
  await p.fly();
  await p.look(8, {
    "SIM ON GROUND": 1,
    "PLANE ALT ABOVE GROUND": 0,
    "PLANE LATITUDE": at(500).lat,
    "PLANE LONGITUDE": at(500).lon,
    "PLANE TOUCHDOWN LATITUDE": at(500).lat,
  });
  // No rate, though it changed, and a place of its own.
  await p.fly();
  await p.land(at(450), { fps: 0 });
  await p.look(4, { "GROUND VELOCITY": 10 });
  assert.deepEqual(
    p.said().map((line) => line.replace(/^\d\d:\d\dZ \| ([^ ]*) .*/, "$1")),
    [
      "180",
      "RWY 26, 100 m past the threshold",
      "180",
      "RWY 26, 300 m past the threshold",
      "120",
      "240",
      "RWY 26, 600 m past the threshold",
      "\u2013",
      "\u2013",
    ],
  );
});

test("the sim notes the aircraft as it settles once more: the landing keeps its first touch, its speed and its wind, and the later one's place only without its own", async () => {
  /** @type {((there?: boolean) => void)[]} */
  const found = [];
  const fac = { icao: "A      EDAA ", runways: [runway("8-26", 80)] };
  const p = pilot(
    () =>
      new Promise((done) =>
        found.push((there = true) => done(there ? fac : null)),
      ),
  );
  const at = (/** @type {number} */ m) => off(260, m - 500);
  const answer = async (/** @type {number} */ i, there = true) => {
    found[i](there);
    await settle();
  };
  const [note] = [/^Touchdown ([\d,]+) ft\/min · (?:RWY 26, (\d+) m)?/];
  const said = () => (note.exec(p.said()[0]) || []).slice(1);
  const settles = async (/** @type {number} */ first, fps, later) => {
    await p.look(1, { "AIRSPEED INDICATED": 62 });
    await p.land(at(first), { fps, sec: 1 });
    // Not in the air since, at least at no look.
    await p.land(at(first + 20), { fps: later, sec: 8 });
    await p.look(4, { "GROUND VELOCITY": 10, "AIRSPEED INDICATED": 5 });
  };
  await p.fly();
  await settles(280, 1.5, 0.02);
  assert.match(p.said()[0], /^Touchdown 90 ft\/min · 62 KIAS/);
  // The later one's is found first: only until the first one's is.
  await answer(1);
  assert.deepEqual(said(), ["90", "300"]);
  await answer(0);
  assert.deepEqual(said(), ["90", "280"]);

  // The harder one after the first, whose airport isn't found.
  const q = pilot(
    () =>
      new Promise((done) =>
        found.push((there = true) => done(there ? fac : null)),
      ),
  );
  found.length = 0;
  await q.fly();
  await q.land(at(100), { fps: 1, sec: 1 });
  await q.land(at(120), { fps: 4 });
  await q.look(4, { "GROUND VELOCITY": 10 });
  await answer(0, false);
  assert.match(q.said()[0], /^Touchdown 240 ft\/min · 0 kt/);
  await answer(1);
  assert.match(q.said()[0], /^Touchdown 240 ft\/min · RWY 26, 120 m past/);
});

test("its runway, as it is drawn: what the landing needed as told by the touchdown, of that end at that airport, else its length alone", async () => {
  const of = (name, needM, airport = "EDAA") => ({
    airport,
    end: { name, verdict: "ok", needM },
  });
  const told = [of("26", 900, "EDBB"), of("08", 300), of("26", 400)];
  const one = runway("8-26", 80, { surface: 4, secondaryThresholdLength: 150 });
  let needed = told;
  /** @type {() => void} */
  let found = () => {};
  const p = pilot(
    () =>
      new Promise((done) => {
        found = () => done({ icao: "A      EDAA ", runways: [one] });
      }),
    () => needed,
  );
  const landing = async (/** @type {number} */ fps) => {
    await p.fly();
    await p.land(off(260, -198 - fps), { fps });
    // Another answer before the airport is found, e.g. of the next route.
    needed = [of("26", 1)];
    found();
    await settle();
    await p.look(4, { "GROUND VELOCITY": 10 });
    return p.spot();
  };
  const spot = await landing(2);
  assert.equal(spot.airport, "EDAA");
  assert.equal(spot.end, told[2].end);
  assert.equal(Math.round(spot.m), 150);
  needed = told.slice(0, 2);
  assert.deepEqual(plain((await landing(3)).end), {
    name: "26",
    surface: "asphalt",
    lengthM: 1000,
    thresholdM: 150,
    availableM: 850,
    verdict: "none",
    needM: 0,
    coolM: 0,
    rollM: 0,
    advisedM: 0,
  });
});

test("the airport found late: the summary has the place once it is, a touch and go too", async () => {
  /** @type {(() => void)[]} */
  const found = [];
  const fac = { icao: "A      EDAA ", runways: [runway("8-26", 80)] };
  const p = pilot(() => new Promise((done) => found.push(() => done(fac))));
  await p.fly();
  await p.land(off(260, 0));
  await p.fly();
  await p.land(off(260, 100), { fps: 2 });
  await p.look(4, { "GROUND VELOCITY": 10 });
  assert.equal(p.said().length, 2);
  for (const [i, m] of ["500", "600"].entries()) {
    found[i]();
    await settle();
    assert.equal(p.said().length, 3 + i);
    assert.equal(p.said()[1 + 2 * i], "RWY 26, " + m + " m past the threshold");
  }
});

test("what the sim notes once the summary is shown isn't of that landing, on the next takeoff run neither", async () => {
  /** @type {(() => void)[]} */
  const found = [];
  const fac = { icao: "A      EDAA ", runways: [runway("8-26", 80)] };
  const p = pilot(() => new Promise((done) => found.push(() => done(fac))));
  const at = (/** @type {number} */ m) => off(260, m - 500);
  const said = () =>
    p.said().map((line) => line.replace(/^\d\d:\d\dZ \| ([^ ]*) .*/, "$1"));
  const first = /^Touchdown 180 ft\/min · RWY 26, 200 m past the threshold/;
  await p.fly();
  await p.land(at(200));
  await p.look(4, { "GROUND VELOCITY": 28 });
  assert.match(said()[0], /^Touchdown 180 ft\/min · 0 kt/);
  // A wheel's bump, before the airport of the touchdown is found.
  await p.land(at(360), { fps: 0.4, kt: 25, sec: 1 });
  assert.match(said()[0], /^Touchdown 180 ft\/min · 0 kt/);
  for (const done of found) {
    done();
    await settle();
    assert.match(said()[0], first);
  }
  // Taxied back, another on the takeoff run, on the ground still.
  await p.look(20, { "GROUND VELOCITY": 10 });
  await p.land(at(30), { fps: 0.5, kt: 25, sec: 1 });
  found[2]();
  await settle();
  assert.match(said()[0], first);
  await p.fly();
  await p.land(at(250), { fps: 2 });
  found[3]();
  await p.look(4, { "GROUND VELOCITY": 10 });
  assert.deepEqual(said(), [
    "180",
    "RWY 26, 200 m past the threshold",
    "120",
    "RWY 26, 250 m past the threshold",
  ]);
});

test("the log on the PC has what the sim noted of each touchdown, and what came of it, the first three of a landing", async () => {
  const p = pilot([runway("8-26", 80)]);
  await p.fly();
  assert.deepEqual(p.logged(), []);
  await p.land(off(260, -216, 4), { noted: off(260, -230, 3), fps: -3 });
  assert.deepEqual(p.logged(), [
    "touchdown: the sim notes -180 ft/min at 50.00039 7.00316, the aircraft" +
      " at 50.00037 7.00297, 50 kt on track 260: RWY 26 of EDAA, 270 m past" +
      " its threshold, 3 m beside its centre line",
  ]);
  // As each wheel of a rough ride might be.
  for (const fps of [1, 2, 3, 4]) {
    await p.land(off(260, 0), { fps, sec: 1 });
  }
  assert.equal(p.logged().length, 2);
  await p.fly();
  await p.land(off(260, 0), { fps: 5, noted: { lat: 0, lon: 0 } });
  assert.match(p.logged()[0], / at 0\.00000 0\.00000, .*: not where the/);
});
