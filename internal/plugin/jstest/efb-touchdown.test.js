// Unit tests of where on a runway the EFB app says the aircraft touched
// down, see findSpot, and of how the landing went, see judged. See load.js and
// efb-helpers.js.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { plain, settle } = require("./load.js");
const {
  LiveSubject,
  app,
  landedLines,
  landingSaid,
} = require("./efb-helpers.js");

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
 * touchdowns, judges how the landings went, logged what the log on the PC gets
 * of them, and spot the last landing's. needed says what a landing needs, see FieldLooks.landings.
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
  const JUDGED = /^(\d of 5 stars: [^\u00b7]*?)(?: \u00b7 |$)/;
  // Of one landing its line, of several their table.
  const said = () =>
    landingSaid(page)
      .slice(1)
      .concat(
        page
          .map((line) => line.replace(JUDGED, ""))
          .filter((line) => /^(\d\d:|RWY)/.test(line)),
      );
  const judges = () =>
    landingSaid(page)
      .slice(0, 1)
      .concat(page.map((line) => (JUDGED.exec(line) || ["", ""])[1]))
      .filter((s) => s);
  const logged = () =>
    Array.from(scope.takeNotes()).filter((n) => n.startsWith("touchdown: "));
  const landings = () =>
    Array.from(scope.takeNotes()).filter((n) => n.startsWith("landing: "));
  const spot = () => {
    const { landings } = measured.flown.get();
    return landings[landings.length - 1].notes[0].spot;
  };
  return { fly, land, look, said, judges, logged, landings, spot, values };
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
    assert.match(line, /^180 ft\/min/, name);
    assert.equal((/RWY.* the threshold/.exec(line) || [""])[0], want, name);
  }
});

/** A runway end of there metres usable, with what a landing needs. */
const endOf = (there, needM = 0, rollM = 0) => ({
  availableM: there,
  needM,
  rollM,
});

test("a landing in stars: its rate, its place on the runway and a bounce, and the crosswind only told", () => {
  const { judged } = app();
  /** A landing at fpm, m past the threshold of end. */
  const at = (fpm, m = null, end = endOf(1400), more = {}) => ({
    fpm,
    cross: 0,
    notes: [
      { spot: m === null ? null : { m, end, zoned: true }, bounced: false },
    ],
    ...more,
  });
  const zone = ", in the touchdown zone";
  const late = ", past the touchdown zone";
  for (const [l, stars, text] of [
    [at(70, 160), 5, "Very soft" + zone],
    [at(100.4, 0), 5, "Very soft" + zone],
    [at(100.6, -4), 5, "Soft" + zone],
    [at(150), 5, "Soft"],
    // As shown, 200 ft/min, and 201.
    [at(200.4, 160), 5, "Soft" + zone],
    [at(200.6, 160), 4, "Firm" + zone],
    [at(300.4, 160), 4, "Firm" + zone],
    [at(300.6, 160), 3, "Hard" + zone],
    [at(500.4, 160), 3, "Hard" + zone],
    [at(500.6, 160), 2, "Too hard" + zone],
    [at(1500), 2, "Too hard"],
    // The first third of 1,400 m, to 10 m.
    [at(70, 474), 5, "Very soft" + zone],
    [at(70, 476), 4, "Very soft" + late],
    [at(70, -5.1), 4, "Very soft, short of the threshold"],
    // The first 900 m of a long one.
    [at(70, 900, endOf(3800)), 5, "Very soft" + zone],
    [at(70, 910, endOf(3800)), 4, "Very soft" + late],
    // 300 m of a short one, but no more than half.
    [at(70, 300, endOf(700)), 5, "Very soft" + zone],
    [at(70, 310, endOf(700)), 4, "Very soft" + late],
    [at(70, 200, endOf(400)), 5, "Very soft" + zone],
    [at(70, 210, endOf(400)), 4, "Very soft" + late],
    // As far as the figures have it in the air, with the roll left.
    [at(70, 340, endOf(700, 620, 280)), 5, "Very soft" + zone],
    [at(70, 350, endOf(700, 620, 280)), 4, "Very soft" + late],
    [at(70, 310, endOf(550, 700, 250)), 4, "Very soft" + late],
    [at(70, 300, endOf(550, 700, 250)), 5, "Very soft" + zone],
    // Where its figure doesn't say what is on the ground.
    [at(70, 310, endOf(700, 620, 0)), 4, "Very soft" + late],
  ]) {
    assert.deepEqual(plain(judged(l)), { stars, text }, JSON.stringify(l));
  }

  const notes = (m, ...bounced) =>
    bounced.map((b, i) => ({
      spot: i > 0 ? null : { m, end: endOf(1400), zoned: true },
      bounced: b,
    }));
  const cross = (kt) => ({ cross: kt });
  for (const [fpm, more, stars, text] of [
    [70, { notes: notes(420, false, true) }, 4, "Very soft, bounced once"],
    [270, { notes: notes(420, false, true) }, 3, "Firm, bounced once"],
    [
      270,
      { notes: notes(420, false, true, false, true) },
      3,
      "Firm, bounced twice",
    ],
    [
      320,
      { notes: notes(700, false, true, true, true) },
      1,
      "Hard" + late + ", bounced 3 times",
    ],
    // Never below one.
    [
      900,
      { notes: notes(700, false, true) },
      1,
      "Too hard" + late + ", bounced once",
    ],
    [150, cross(11.4), 5, "Soft"],
    [150, cross(11.5), 5, "Soft in 12 kt of crosswind"],
    [
      70,
      Object.assign(cross(15), { notes: notes(160, false) }),
      5,
      "Very soft in 15 kt of crosswind" + zone,
    ],
    [
      270,
      Object.assign(cross(25), { notes: notes(160, false, true) }),
      3,
      "Firm in 25 kt of crosswind, bounced once",
    ],
    [150, cross(null), 5, "Soft"],
    // On water, or a helicopter's.
    [
      150,
      {
        notes: [
          { spot: { m: 1200, end: endOf(1400), zoned: false }, bounced: false },
        ],
      },
      5,
      "Soft",
    ],
  ]) {
    assert.deepEqual(
      plain(judged(at(fpm, null, undefined, more))),
      { stars, text },
      text,
    );
  }
  assert.equal(judged(at(null, 160)), null);
  // Beside its place only a miss of the zone is told.
  assert.equal(judged(at(270, 160), true).text, "Firm");
  assert.equal(judged(at(270, 480), true).text, "Firm" + late);
});

test("a landing in stars: clearly off the centre line costs one more, by the runway's width, and is told", () => {
  const { judged, besideText } = app();
  const zone = ", in the touchdown zone";
  const late = ", past the touchdown zone";
  const spotAt = (right, widthM, more) =>
    Object.assign(
      { m: 160, end: endOf(1400), right, widthM, zoned: true },
      more,
    );
  for (const [right, widthM, stars, text, beside] of [
    [0, 45, 5, "Soft" + zone, "on the centre line"],
    [-0.9, 45, 5, "Soft" + zone, "on the centre line"],
    [1, 45, 5, "Soft" + zone, "1 m right of centre"],
    // A quarter of 45 m, to a metre as shown.
    [-11.4, 45, 5, "Soft" + zone, "11 m left of centre"],
    [-11.6, 45, 4, "Soft, well left of centre", "12 m left of centre"],
    [11.6, 45, 4, "Soft, well right of centre", "12 m right of centre"],
    [14.9, 60, 5, "Soft" + zone, "15 m right of centre"],
    [15.6, 60, 4, "Soft, well right of centre", "16 m right of centre"],
    // At least 5 m, however narrow.
    [5.4, 20, 5, "Soft" + zone, "5 m right of centre"],
    [5.4, 9, 5, "Soft" + zone, "5 m right of centre"],
    [-5.6, 9, 4, "Soft, well left of centre", "6 m left of centre"],
    // No width known.
    [-40, 0, 5, "Soft" + zone, "40 m left of centre"],
  ]) {
    const spot = spotAt(right, widthM);
    const l = { fpm: 150, cross: 0, notes: [{ spot, bounced: false }] };
    const what = right + " m of " + widthM;
    assert.deepEqual(plain(judged(l)), { stars, text }, what);
    assert.equal(besideText(spot), beside, what);
  }
  // With all else, each a star of its own, and never below one.
  const all = (fpm, bounced, brief) =>
    judged(
      {
        fpm,
        cross: 0,
        notes: [
          { spot: spotAt(-20, 30, { m: 700 }), bounced: false },
          { spot: null, bounced },
        ],
      },
      brief,
    );
  assert.deepEqual(plain(all(150, false)), {
    stars: 3,
    text: "Soft" + late + ", well left of centre",
  });
  // Of several landings with how far, as nothing else there tells it.
  assert.deepEqual(plain(all(150, false, true)), {
    stars: 3,
    text: "Soft" + late + ", 20 m left of centre",
  });
  assert.deepEqual(plain(all(320, true)), {
    stars: 1,
    text: "Hard" + late + ", well left of centre, bounced once",
  });
  // On water, or of a helicopter.
  const water = spotAt(-20, 30, { zoned: false });
  const notes = [{ spot: water, bounced: false }];
  assert.equal(judged({ fpm: 150, cross: 0, notes }).stars, 5);
  assert.equal(besideText(water), "");
});

test("how far off the centre line it first touched down, left and right as the pilot lands, either way", async () => {
  const wide = { width: 30 };
  /** Along course, beside metres to its right, unless more says otherwise. */
  const landed = async (course, beside, more = wide, values = {}) => {
    const p = pilot([runway("8-26", 80, more)]);
    Object.assign(p.values, values);
    await p.fly();
    await p.land(off(course, -300, beside), { track: course, sec: 1 });
    // The aircraft settles on its wheels, on the other side and nearer.
    await p.land(off(course, -280, -beside / 2), { track: course, fps: 0.02 });
    await p.look(4, { "GROUND VELOCITY": 10 });
    const [, place, far] = p.said()[0].split(" · ");
    return [p.judges()[0], place, far];
  };
  const good = "5 of 5 stars: Soft, in the touchdown zone";
  const wellOff = "4 of 5 stars: Soft, well ";
  const on26 = "RWY 26, 200 m past the threshold";
  const on08 = "RWY 08, 200 m past the threshold";
  for (const [course, beside, want, place, far, more, values] of [
    [260, -3, good, on26, "3 m left of centre"],
    [80, 3, good, on08, "3 m right of centre"],
    [260, 0.4, good, on26, "on the centre line"],
    [260, -12, wellOff + "left of centre", on26, "12 m left of centre"],
    [260, 12, wellOff + "right of centre", on26, "12 m right of centre"],
    [80, -12, wellOff + "left of centre", on08, "12 m left of centre"],
    [80, 12, wellOff + "right of centre", on08, "12 m right of centre"],
    [80, 12, good, on08, "12 m right of centre", { width: 60 }],
    ...[{}, { width: 0 }, { width: NaN }].map((more) => [
      ...[80, 12, good, on08, "12 m right of centre", more],
    ]),
    // Neither a centre line there: the wind is next.
    [
      ...[260, 12, "5 of 5 stars: Soft", on26, "0 kt crosswind"],
      { width: 30, surface: 2 },
    ],
    [
      ...[260, 12, "5 of 5 stars: Soft", on26, "0 kt crosswind"],
      wide,
      { CATEGORY: "Helicopter" },
    ],
  ]) {
    const what = JSON.stringify([course, beside, more, values]);
    assert.deepEqual(
      await landed(course, beside, more, values),
      [want, place, far],
      what,
    );
  }
  // Of several, how far only where it cost a star.
  const p = pilot([runway("8-26", 80, wide)]);
  for (const beside of [-3, -12]) {
    await p.fly();
    await p.land(off(260, -300, beside), { fps: 3 + beside / 20 });
  }
  await p.look(4, { "GROUND VELOCITY": 10 });
  assert.deepEqual(p.judges(), [
    "5 of 5 stars: Soft",
    "4 of 5 stars: Soft, 12 m left of centre",
  ]);
  assert.deepEqual(
    p.said().filter((line) => /^RWY/.test(line)),
    [on26, on26],
  );
});

test("the touchdown's rate on a scale of soft, firm and hard, its needle at the end above that", () => {
  const { rateHtml } = app();
  const scale = (fpm) => {
    const html = rateHtml({ fpm });
    return [
      /sdc-value">([^ ]*) /.exec(html)[1],
      /sdc-needle" data-w="([\d.]*)"/.exec(html)[1],
      ...Array.from(
        html.matchAll(/sdc-zone\d" data-w="([\d.]*)">([^<]*)</g),
        (m) => m[2] + " " + m[1],
      ),
    ];
  };
  const zones = ["soft 33.33", "firm 16.67", "hard 33.33", " 16.67"];
  assert.deepEqual(scale(150), ["150", "25.00", ...zones]);
  assert.deepEqual(scale(900), ["900", "100.00", ...zones]);
  assert.equal(rateHtml({ fpm: null }), "");
});

test("the stars drawn: the others as outlines, in words for a screen reader, or alone where the engine draws none", () => {
  const { starsHtml } = app();
  const html = starsHtml(4, { w: 840, font: 28, scale: 0.5 });
  assert.match(html, /^<svg class="sdc-stars" viewBox="0 0 132 24" /);
  assert.match(html, / role="img" aria-label="4 of 5 stars">/);
  const fills = Array.from(
    html.matchAll(/ stroke="([^"]*)".*? fill="([^"]*)"/g),
  );
  assert.deepEqual(
    fills.map((m) => m.slice(1).join()),
    ["#fff,#fff", "#fff,#fff", "#fff,#fff", "#fff,#fff", "#8791a2,none"],
  );
  assert.equal(
    starsHtml(1, null),
    '<span class="sdc-stars">1 of 5 stars</span>',
  );
});

test("a bounce is a touch after a second in the air, or some seconds after another, not one as the aircraft settles on its wheels", async () => {
  const at = (/** @type {number} */ m) => off(260, m - 500);
  const hop = { "SIM ON GROUND": 0, "PLANE ALT ABOVE GROUND": 6 };
  /** Lands at 180 ft/min, then as steps say: in the air, null on the ground, or a touch. */
  const landed = async (steps, values = {}) => {
    const p = pilot([runway("8-26", 80)]);
    Object.assign(p.values, values);
    await p.fly();
    await p.land(at(200), { sec: 1 });
    let m = 200;
    for (const [sec, fps] of steps) {
      if (fps === undefined) {
        await p.look(sec, hop);
      } else if (fps === null) {
        await p.look(sec);
      } else {
        await p.land(at((m += 20)), { sec, fps });
      }
    }
    await p.look(8, { "GROUND VELOCITY": 10 });
    return p.judges()[0];
  };
  const good = "5 of 5 stars: Soft, in the touchdown zone";
  const once = "4 of 5 stars: Soft, bounced once";
  for (const [name, want, steps, values] of [
    ["none", good, []],
    // As seen in the sim, 0.9 s after the first.
    ["settling, not seen in the air", good, [[1, 0.02]]],
    ["settling harder", good, [[1, 2]]],
    // As on a flight from EDSB to EDFM, 3 s and 65 m after the first.
    [
      "a small one between two looks",
      once,
      [
        [2, null],
        [1, 2.93],
      ],
    ],
    ["seen in the air at one look", once, [[1], [1, 2]]],
    ["the same, but settling", good, [[1], [1, 0.8]]],
    [
      "a bump of the roll",
      good,
      [
        [7, null],
        [1, 2],
      ],
    ],
    ["a second in the air", once, [[2], [1, 2]]],
    ["longer, then settling", once, [[4], [1, 2], [1, 0.02]]],
    ["set down again after it", good, [[3], [1, 0.02]]],
    ["the sim notes no touch after it", good, [[3], [1, 3]]],
    ["twice", "4 of 5 stars: Soft, bounced twice", [[2], [1, 2], [2], [1, 1]]],
    ["harder then", "3 of 5 stars: Firm, bounced once", [[2], [1, 4]]],
    [
      "a helicopter",
      "5 of 5 stars: Soft",
      [[2], [1, 2]],
      { CATEGORY: "Helicopter" },
    ],
    ["an aeroplane", once, [[2], [1, 2]], { CATEGORY: "airplane" }],
  ]) {
    assert.equal(await landed(steps, values), want, name);
  }
  // A touch and go's, then a landing of its own: each has its stars.
  const p = pilot([runway("8-26", 80)]);
  await p.fly();
  await p.land(at(200), { sec: 2 });
  await p.look(3, hop);
  await p.land(at(300), { fps: 1, sec: 2 });
  await p.fly();
  await p.land(at(450), { fps: 5.5 });
  await p.look(4, { "GROUND VELOCITY": 10 });
  assert.deepEqual(p.judges(), [
    "4 of 5 stars: Soft, bounced once",
    "2 of 5 stars: Hard, past the touchdown zone",
  ]);
});

test("on water, and of a helicopter, the place on the runway isn't judged", async () => {
  for (const [more, values] of [
    [{ surface: 2 }, {}],
    [{ surface: 4 }, { CATEGORY: "Helicopter" }],
  ]) {
    const p = pilot([runway("8-26", 80, more)]);
    Object.assign(p.values, values);
    await p.fly();
    await p.land(off(260, 400));
    await p.look(4, { "GROUND VELOCITY": 10 });
    assert.deepEqual(p.judges(), ["5 of 5 stars: Soft"]);
    assert.match(p.said()[0], /RWY 26, 900 m past the threshold/);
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
  const [note] = [/^([\d,]+) ft\/min · (?:RWY 26, (\d+) m)?/];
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
  assert.match(p.said()[0], /^90 ft\/min · 62 KIAS/);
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
  assert.match(q.said()[0], /^240 ft\/min · 0 kt/);
  await answer(1);
  assert.match(q.said()[0], /^240 ft\/min · RWY 26, 120 m past/);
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
  const first = /^180 ft\/min · RWY 26, 200 m past the threshold/;
  await p.fly();
  await p.land(at(200));
  await p.look(4, { "GROUND VELOCITY": 28 });
  assert.match(said()[0], /^180 ft\/min · 0 kt/);
  // A wheel's bump, before the airport of the touchdown is found.
  await p.land(at(360), { fps: 0.4, kt: 25, sec: 1 });
  assert.match(said()[0], /^180 ft\/min · 0 kt/);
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
      " its threshold, 3.0 m right of its centre line, no width",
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

test("the log on the PC has each landing's stars once, with its touches and how long it was up between them", async () => {
  const p = pilot([runway("8-26", 80)]);
  await p.fly();
  await p.land(off(260, -430), { fps: 3.5 });
  await p.fly();
  await p.land(off(260, -420), { fps: 1.9, sec: 2 });
  await p.look(3, { "SIM ON GROUND": 0, "PLANE ALT ABOVE GROUND": 3 });
  await p.land(off(260, -260), { fps: 1.5, sec: 20, kt: 20 });
  await p.look(5);
  const logged = p.landings();
  assert.deepEqual(logged, [
    "landing: RWY 26 of EDAA: 4 stars: Firm, in the touchdown zone;" +
      " touched down at 210 ft/min",
    "landing: RWY 26 of EDAA: 4 stars: Soft, bounced once;" +
      " touched down at 114 ft/min; 90 ft/min after 5 s, in the air for 2 s," +
      " a bounce",
  ]);
  assert.deepEqual(p.landings(), []);
});
