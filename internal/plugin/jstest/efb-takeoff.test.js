// Unit tests of how the EFB app judges a takeoff, see takeoffOf, by whole ones
// flown: the roll, the rotation, the lift-off and the climb to 500 ft; and of
// its line and its drawing in the summary. See final-flights.js.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { plain, settle } = require("./load.js");
const { LiveSubject, app, landedLines } = require("./efb-helpers.js");
const {
  FIELD,
  FIELD_FT,
  M_PER_NM,
  place,
  runway,
} = require("./final-flights.js");

const RAD = Math.PI / 180;
const ROOM = { w: 840, font: 28, scale: 1 };
// A handbook's, flaps up and set, and one that has a range.
const BOOK = [
  { flaps: false, fromKt: 69, toKt: 69 },
  { flaps: true, fromKt: 59, toKt: 59 },
];
const RANGE = [{ flaps: false, fromKt: 50, toKt: 60 }];

/** What a takeoff from 26 of runway() needs, as told before it. */
const NEEDS = {
  airport: "EDAA",
  end: {
    name: "26",
    surface: "asphalt",
    lengthM: 1400,
    thresholdM: 0,
    availableM: 1400,
    verdict: "ok",
    needM: 510,
    coolM: 0,
    rollM: 300,
    advisedM: 680,
  },
};

/**
 * An aircraft that takes off from 26 of runways, see off, whose handbook has
 * rotates, and ends the flight there, see down. taken is how the flight's
 * takeoff went, page the summary as HTML, and log what the PC's log gets.
 */
function flight(o = {}) {
  const { runways = [runway(1400, null, { width: 30, surface: 4 })] } = o;
  const values = Object.assign(
    {
      "NUMBER OF ENGINES": 1,
      "ENG COMBUSTION:1": 1,
      "SIM ON GROUND": 1,
      "E:ZULU TIME": 36000,
      "PLANE ALTITUDE": FIELD_FT,
    },
    o.sim,
  );
  const scope = app(values);
  const read = (name) => (name in values ? values[name] : 0);
  const airport =
    o.airport || (() => Promise.resolve({ icao: "A      EDAA ", runways }));
  const tracker = new scope.Tracker(read);
  const measured = new scope.Measured(
    read,
    airport,
    () => [],
    () => ({ rotates: o.rotates || [], ends: [NEEDS] }),
  );
  let html = "";
  measured.flown = LiveSubject.create(null);
  measured.flown.sub((flown) => {
    html = scope.landedHtml(tracker.times, null, flown, o.bare ? null : ROOM);
  });
  const look = async (set, sec = 1) => {
    Object.assign(values, set);
    for (let s = 0; s < sec; s++) {
      values["E:ZULU TIME"]++;
      tracker.tick(null, null);
      measured.tick(tracker, null);
      await settle();
    }
  };
  // The runway's beginning, and where the aircraft is from there.
  const begin = place(FIELD, 80, runways.length ? runways[0].length / 2 : 0, 0);
  const at = { m: 0, right: 0 };
  /**
   * A second on at kt on track, off the runway's by turn degrees, ft up, the
   * nose up by nose.
   */
  const fly = (kt, ft, nose, turn = 0, more = {}) => {
    const step = (kt / 3600) * M_PER_NM;
    at.m += step * Math.cos(turn * RAD);
    at.right += step * Math.sin(turn * RAD);
    const p = place(begin, 260, at.m, at.right);
    return look(
      Object.assign(
        {
          "PLANE LATITUDE": p.lat,
          "PLANE LONGITUDE": p.lon,
          "PLANE ALTITUDE": FIELD_FT + ft,
          "PLANE ALT ABOVE GROUND": ft + 3,
          "GPS GROUND TRUE TRACK": 260 + turn,
          "GROUND VELOCITY": kt,
          "AIRSPEED INDICATED": kt,
          "PLANE PITCH DEGREES": -nose,
          "SIM ON GROUND": ft > 0 ? 0 : 1,
        },
        more,
      ),
    );
  };
  /**
   * Takes off from the stand of the runway's beginning, or start metres on:
   * gains 3 kt a second, rotates at rotate, lifts off at lift, is right(m)
   * beside the centre line in the roll, and climbs on turn(ft).
   */
  const off = async (t = {}) => {
    const { rotate = 69, lift = rotate + 5, right = () => 0 } = t;
    const { turn = () => 0, start = 0, back = 0 } = t;
    Object.assign(at, { m: start, right: right(0) });
    await fly(0, 0, 1);
    let kt = 0;
    const roll = async (/** @type {number} */ to) => {
      for (; kt < to; kt += 3) {
        at.right = right(at.m);
        await fly(kt, 0, kt >= rotate ? 4 + kt - rotate : 1);
      }
    };
    await roll(lift);
    for (let n = 0; n < back; n++) {
      await fly(kt, 2, 8);
      await fly(kt, 3, 8);
      await fly(kt, 0, 6);
      await fly(kt, 0, 6);
    }
    const up = t.up || ((/** @type {number} */ sec) => 12 * sec);
    for (let sec = 1; up(sec) < (t.to || 700); sec++) {
      await fly(Math.min(kt + sec, 95), up(sec), 8, turn(up(sec)), t.more);
    }
  };
  /** Comes back from somewhere else, on no final to judge, and lands. */
  const down = async () => {
    for (let s = 0; s < 8; s++) {
      const p = place(FIELD, 80, 4000 - 40 * s, 3000);
      await look({
        "PLANE LATITUDE": p.lat,
        "PLANE LONGITUDE": p.lon,
        "PLANE ALT ABOVE GROUND": 800 - 90 * s,
        "PLANE ALTITUDE": FIELD_FT + 800 - 90 * s,
        "GPS GROUND TRUE TRACK": 170,
        "GROUND VELOCITY": 70,
        "SIM ON GROUND": 0,
      });
    }
    const p = place(begin, 260, 200, 0);
    await look({
      "PLANE LATITUDE": p.lat,
      "PLANE LONGITUDE": p.lon,
      "PLANE ALT ABOVE GROUND": 0,
      "SIM ON GROUND": 1,
      "GPS GROUND TRUE TRACK": 260,
      "GROUND VELOCITY": 50,
      "PLANE TOUCHDOWN NORMAL VELOCITY": 2 + Math.random() / 1e6,
      "PLANE TOUCHDOWN LATITUDE": p.lat,
      "PLANE TOUCHDOWN LONGITUDE": p.lon,
    });
    await look({ "GROUND VELOCITY": 20 }, 8);
  };
  return {
    off,
    down,
    fly,
    look,
    values,
    taken: () => plain((measured.flown.get() || { takeoff: null }).takeoff),
    page: () => html,
    log: () =>
      Array.from(scope.takeNotes()).filter((n) => n.startsWith("takeoff: ")),
  };
}

/** How the takeoff t of a flight o went, null for none. */
async function flown(o, t) {
  const f = flight(o);
  await f.off(t);
  await f.down();
  return f.taken();
}

/** Its stars and its text alone. */
async function said(o, t) {
  const taken = await flown(o, t);
  return taken && [taken.stars, taken.text];
}

test("a takeoff along the centre line at the handbook's speed has five stars, with its speeds, its roll and the wind", async () => {
  const taken = await flown(
    { rotates: BOOK, sim: { "AMBIENT WIND VELOCITY": 0 } },
    { rotate: 69, lift: 75 },
  );
  assert.equal(taken.stars, 5);
  assert.equal(taken.text, "Straight, on speed");
  // The nose came up between two looks, and so did the wheels.
  const [rotated, off, book, ...wind] = taken.more;
  assert.match(rotated, /^rotated at 6[78] KIAS$/);
  assert.match(off, /^off at 7[34]$/);
  assert.equal(book, "handbook 69");
  assert.deepEqual(wind, ["0 kt crosswind", "0 kt headwind"]);
  // At 3 kt a second to 74 kt.
  assert.ok(Math.abs(taken.spot.m - 480) < 40, String(taken.spot.m));
  assert.ok(Math.abs(taken.spot.right) < 0.1);
  assert.equal(taken.spot.end.needM, 510);
});

test("without the handbook's speeds they are told, not judged", async () => {
  for (const rotates of [[], [BOOK[1]]]) {
    const taken = await flown({ rotates }, { rotate: 90, lift: 99 });
    assert.deepEqual([taken.stars, taken.text], [5, "Straight"]);
    assert.match(taken.more[0], /^rotated at \d+ KIAS$/);
    assert.doesNotMatch(taken.more.join(), /handbook/);
  }
});

test("too slow or too fast costs stars, by the flaps set or up, and within the handbook's range none", async () => {
  const set = { "FLAPS HANDLE INDEX": 1 };
  for (const [name, o, t, stars, text] of [
    ["a bit slow", {}, { rotate: 66 }, 5, /^Straight, on speed$/],
    ["slow", {}, { rotate: 63 }, 4, /^Rotated [678] kt early$/],
    ["far too slow", {}, { rotate: 57 }, 3, /^Rotated 1[234] kt early$/],
    ["right with the flaps set", { sim: set }, { rotate: 60 }, 5, /on speed/],
    ["a bit fast", {}, { rotate: 78 }, 5, /^Straight, on speed$/],
    ["fast", {}, { rotate: 84 }, 4, /^Rotated 1[2345] kt late$/],
    ["held down", {}, { rotate: 72, lift: 90 }, 4, /^Lifted off \d+ kt late$/],
    ["low in the range", { rotates: RANGE }, { rotate: 51 }, 5, /on speed/],
    ["high in the range", { rotates: RANGE }, { rotate: 66 }, 5, /on speed/],
  ]) {
    const taken = await flown({ rotates: BOOK, ...o }, t);
    assert.match(taken.text, text, name);
    assert.equal(taken.stars, stars, name);
  }
  const taken = await flown({ rotates: RANGE }, { rotate: 54 });
  assert.equal(taken.more[2], "handbook 50\u201360");
});

test("on grass the nose may come up early, the wheels not", async () => {
  const runways = [runway(1400, null, { width: 30, surface: 1 })];
  const o = { rotates: BOOK, runways };
  // Where the sim's surface counts, as nothing else was told.
  const grass = Object.assign({}, NEEDS.end, { surface: "grass" });
  const was = NEEDS.end;
  NEEDS.end = grass;
  try {
    assert.deepEqual(await said(o, { rotate: 45, lift: 69 }), [
      5,
      "Straight, on speed",
    ]);
    const [stars, text] = await said(o, { rotate: 45, lift: 57 });
    assert.equal(stars, 3);
    assert.match(text, /^Lifted off 1[1-4] kt early$/);
  } finally {
    NEEDS.end = was;
  }
  const [stars, text] = await said({ rotates: BOOK }, { rotate: 45, lift: 69 });
  assert.equal(stars, 3);
  assert.match(text, /^Rotated 2\d kt early$/);
});

test("the furthest off the centre line in the roll counts, not only where it lifted off", async () => {
  const swerve = (/** @type {number} */ by) => (/** @type {number} */ m) =>
    by * Math.exp(-Math.pow((m - 200) / 80, 2));
  let taken = await flown({}, { right: swerve(-9) });
  assert.deepEqual([taken.stars, taken.text], [4, "Well left of centre"]);
  assert.ok(Math.abs(taken.spot.right + 9) < 1, String(taken.spot.right));
  taken = await flown({}, { right: swerve(4) });
  assert.deepEqual([taken.stars, taken.text], [5, "Straight"]);
  assert.ok(Math.abs(taken.spot.right - 4) < 1);
  // Before it is as fast, lining up, nothing counts.
  taken = await flown({}, { right: (m) => (m < 40 ? 12 : 0) });
  assert.equal(taken.stars, 5);
  // Nor without a width, or on water.
  for (const more of [{}, { width: 30, surface: 2 }]) {
    const runways = [runway(1400, null, more)];
    taken = await flown({ runways }, { right: swerve(-12) });
    assert.equal(taken.stars, 5);
  }
});

test("settling back and sinking cost a star each, a flicker of the ground flag none", async () => {
  assert.deepEqual(await said({}, { back: 1 }), [4, "Settled back once"]);
  assert.deepEqual(await said({}, { back: 2 }), [4, "Settled back twice"]);
  const dips = (/** @type {number} */ sec) =>
    sec < 5 ? 10 * sec : sec < 8 ? 40 - 5 * (sec - 4) : 12 * (sec - 5);
  assert.deepEqual(await said({}, { up: dips }), [
    4,
    "Sank after the lift-off",
  ]);
  // Once 100 ft up it may level off, e.g. for the flaps.
  const levels = (/** @type {number} */ sec) =>
    sec < 15 ? 12 * sec : sec < 20 ? 160 : 12 * (sec - 6);
  assert.deepEqual(await said({}, { up: levels }), [5, "Straight"]);
  const f = flight();
  await f.fly(0, 0, 1);
  for (const [kt, ft] of [
    [30, 0],
    [40, 0],
    [45, 1],
    [50, 0],
    [55, 0],
  ]) {
    await f.fly(kt, ft, 1);
  }
  for (let sec = 1; sec < 60; sec++) {
    await f.fly(70, 12 * sec, 8);
  }
  await f.down();
  assert.deepEqual([f.taken().stars, f.taken().text], [5, "Straight"]);
});

test("the runway's track counts until 500 ft, with room for some drift", async () => {
  for (const [name, turn, stars, text] of [
    ["drift", () => 8, 5, "Straight"],
    ["more", () => -14, 4, "14\u00b0 left of the runway's track"],
    [
      "turned at 300 ft",
      (ft) => Math.max(0, Math.min(90, (ft - 300) / 2)),
      3,
      /^\d\d\u00b0 right of the runway's track$/,
    ],
    ["turned at 500 ft", (ft) => (ft > 500 ? 90 : 0), 5, "Straight"],
    ["a gust", (ft) => (ft > 200 && ft < 225 ? 15 : 0), 5, "Straight"],
  ]) {
    const [got, how] = await said({}, { turn });
    assert.equal(got, stars, name);
    if (typeof text === "string") {
      assert.equal(how, text, name);
    } else {
      assert.match(how, text, name);
    }
  }
});

test("all of it together leaves a star, each fault told", async () => {
  const taken = await flown(
    { rotates: BOOK },
    { rotate: 54, back: 1, right: () => 12, turn: () => 30 },
  );
  assert.equal(taken.stars, 1);
  assert.match(
    taken.text,
    /^Well right of centre, rotated 1\d kt early, settled back once, 30\u00b0 right of the runway's track$/,
  );
});

test("the roll begins where the aircraft was lined up, and what there was from there on", async () => {
  const taken = await flown({}, { start: 400, rotate: 60 });
  assert.ok(Math.abs(taken.spot.end.availableM - 1000) <= 10);
  assert.ok(Math.abs(taken.spot.m - 370) < 40, String(taken.spot.m));

  // From the taxiway onto it without a stop: from the turn on.
  const f = flight();
  for (let m = 0; m < 6; m++) {
    const p = place(FIELD, 260, -700 + 100, 60 - 10 * m);
    await f.look({
      "PLANE LATITUDE": p.lat,
      "PLANE LONGITUDE": p.lon,
      "GPS GROUND TRUE TRACK": 170,
      "GROUND VELOCITY": 18,
      "AIRSPEED INDICATED": 18,
    });
  }
  // The harness goes on 100 m past the beginning.
  await f.fly((100 / M_PER_NM) * 3600, 0, 1);
  for (let kt = 20; kt < 66; kt += 3) {
    await f.fly(kt, 0, 1);
  }
  for (let sec = 1; sec < 60; sec++) {
    await f.fly(75, 12 * sec, 8);
  }
  await f.down();
  assert.equal(f.taken().stars, 5);
  assert.ok(Math.abs(f.taken().spot.end.availableM - 1300) <= 100);
});

test("no takeoff is told where none can be judged: a helicopter, a glider, no runway, a slew, a flight begun in the air", async () => {
  for (const o of [
    { sim: { CATEGORY: "Helicopter" } },
    { sim: { "NUMBER OF ENGINES": 0 } },
    { runways: [] },
    { airport: () => Promise.resolve(null) },
    { airport: () => Promise.reject(new Error("late")) },
  ]) {
    assert.equal(await flown(o, {}), null);
  }
  assert.equal(await flown({}, { more: { "IS SLEW ACTIVE": 1 } }), null);

  const f = flight({ sim: { "SIM ON GROUND": 0, "GROUND VELOCITY": 90 } });
  await f.down();
  assert.equal(f.taken(), null);
  assert.deepEqual(f.log(), []);
});

test("a takeoff given up isn't the flight's, the next one is, and a touch and go's neither", async () => {
  const f = flight();
  // Off for a moment, and down again to a stop.
  await f.off({ rotate: 54, to: 30 });
  await f.fly(50, 0, 1);
  await f.fly(25, 0, 1);
  await f.fly(0, 0, 1);
  await f.off({ right: () => 9 });
  await f.down();
  assert.deepEqual(
    [f.taken().stars, f.taken().text],
    [4, "Well right of centre"],
  );
  // Rolling on after the landing, straight.
  await f.off({});
  await f.down();
  assert.equal(f.taken().text, "Well right of centre");
  assert.equal(f.log().length, 1);
});

test("a pause in the climb changes nothing", async () => {
  const f = flight();
  await f.fly(0, 0, 1);
  for (let kt = 3; kt < 72; kt += 3) {
    await f.fly(kt, 0, 1);
  }
  await f.fly(75, 10, 8, 4);
  await f.look({}, 200);
  for (let sec = 1; sec < 50; sec++) {
    await f.fly(80, 10 + 12 * sec, 8, sec > 15 && sec < 40 ? 15 : 0);
  }
  await f.down();
  assert.equal(f.taken().text, "15\u00b0 right of the runway's track");
});

test("the log says what was seen", async () => {
  const f = flight({ rotates: BOOK });
  await f.off({ right: () => -2 });
  assert.match(
    f.log().join("\n"),
    /^takeoff: RWY 26 of EDAA: 5 stars: Straight, on speed, rotated at \d\d KIAS, off at \d\d, handbook 69, .*; \d+ m rolled, up to 2\.0 m left of the centre line; flaps up, nose -?\d+\.\d\u00b0 at \d+, /,
  );
  const lost = flight({ runways: [] });
  await lost.off();
  assert.deepEqual(lost.log(), ["takeoff: from no runway known"]);
});

test("the summary has the takeoff first, its stars in those beside the title, and its runway drawn", async () => {
  const f = flight({ rotates: BOOK });
  await f.off({ right: () => 2, turn: () => 14 });
  await f.down();
  const html = f.page();
  const lines = landedLines(html);
  const at = (/** @type {RegExp} */ re) => lines.findIndex((l) => re.test(l));
  assert.ok(at(/^Takeoff/) > 0 && at(/^Takeoff/) < at(/^Landing/), html);
  // Of 4 and 5, no approach judged.
  assert.match(html, /aria-label="4 and a half of 5 stars"/);
  assert.match(html, /<div class="sdc-label">Takeoff at EDAA<\/div>/);
  assert.match(
    html,
    /aria-label="Runway 26: needs 510 of 1,400 m, rolled 4\d0 m, up to 2 m right of centre"/,
  );
  assert.match(
    html,
    /Calculated: 300\u00a0m on the ground, 510\u00a0m to\u00a050\u00a0ft</,
  );
  // What its parts are is told once, though the landing's has no figures.
  assert.equal(html.split("advised beyond it").length - 1, 1);

  const bare = flight({ bare: true });
  await bare.off();
  await bare.down();
  assert.match(
    landedLines(bare.page()).join("\n"),
    /Takeoff 5 of 5 stars: Straight/,
  );
  assert.doesNotMatch(bare.page(), /<svg|Calculated/);
});

test("of several landings the takeoff has its line, and the stars beside the title are the last landing's", async () => {
  const f = flight();
  await f.off({ turn: () => 40 });
  await f.down();
  await f.off({});
  await f.down();
  assert.match(f.page(), /2 landings, stars for the last/);
  assert.match(f.page(), /40\u00b0 right of the runway/);
  assert.match(
    f.page(),
    /<div class="sdc-rated">.*?aria-label="5 of 5 stars".*?<\/div>/,
  );
});
