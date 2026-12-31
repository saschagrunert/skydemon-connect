// Unit tests of the runways the EFB app's page draws, with the way over them.
// See load.js and efb-helpers.js.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  app,
  checkDrawing,
  DRAWS,
  FLOWN,
  viewed,
  routeDetails,
  ROUTE,
} = require("./efb-helpers.js");

const scope = app();
const { fieldsHtml, runwayOf, runwayKeyHtml } = scope;

const SKY = "#55b4f2";
const AIR = "#2f6c98";
const RED = "#ff6b70";
const AMBER = "#ffc24a";
const WHITE = "#fff";
const UNUSED = "#31353d";

// The narrowest window, the EFB's narrowest page, a column and the tablet.
const ROOMS = [
  [252, 24, 0.5],
  [434, 24, 1],
  [556, 28, 1],
  [840, 28, 1],
].map(([w, font, scale]) => ({ w, font, scale }));
const WIDE = { w: 800, font: 28, scale: 1 };

/** 800 m of asphalt, of which 480 m are needed, 260 m of it on the ground. */
const end = (more) =>
  Object.assign(
    {
      name: "29",
      own: false,
      surface: "asphalt",
      about: "asphalt",
      lengthM: 800,
      thresholdM: 0,
      availableM: 800,
      headKt: 7,
      crossKt: -10,
      needM: 480,
      coolM: 0,
      rollM: 260,
      advisedM: 640,
      leftM: 320,
      verdict: "ok",
      reason: "",
      steps: [],
    },
    more,
  );
const NONE = { verdict: "none", needM: 0, rollM: 0, advisedM: 0 };

/** The first and the last x of a path of M and L. */
const across = (d) => {
  const x = [...d.matchAll(/[ML]([\d.-]+) /g)].map((m) => Number(m[1]));
  return [Math.min(...x), Math.max(...x)];
};
const drawn = (more, lands = false, room = WIDE) =>
  // Of this realm's arrays, for deepEqual.
  Array.from(runwayOf(end(more), lands, room).marks, ({ tag, at, words }) =>
    Object.assign({ tag, words, x: tag === "path" ? across(at.d) : at.x }, at),
  );
/** Where what is filled in colour lies, its air below the way left out. */
const filled = (marks, colour) =>
  marks
    .filter((m) => m.fill === colour && m["fill-opacity"] !== "0.22")
    .map((m) => m.x);
/** Where the lines of colour, width px wide, lie. */
const lined = (marks, colour, width) =>
  marks
    .filter((m) => m.stroke === colour && m["stroke-width"] === width)
    .map((m) => m.x);
const texts = (marks) =>
  marks.filter((m) => m.words && !m.stroke).map((m) => m.words[0][0]);

test("runwayOf: every state in every room keeps to its box, its texts apart", () => {
  const states = {
    ok: {},
    "roll unknown": { rollM: 0 },
    none: NONE,
    "none, most of it left out": Object.assign({ availableM: 50 }, NONE),
    "all of it left out": { availableM: 0, leftM: -480, verdict: "short" },
    grass: { surface: "grass", name: "25L" },
    unknown: { surface: "", name: "yours" },
    displaced: { lengthM: 1400, thresholdM: 270, availableM: 1130 },
    less: { availableM: 550 },
    tiny: { lengthM: 60, availableM: 60, leftM: -420, verdict: "short" },
    long: { lengthM: 3800, availableM: 3800 },
    "long, less, displaced": {
      lengthM: 3800,
      thresholdM: 300,
      availableM: 1100,
    },
    "all in the air": { rollM: 1 },
    "all on the ground": { rollM: 480 },
    "no metre": {
      lengthM: 0,
      availableM: 0,
      needM: 10,
      rollM: 5,
      advisedM: 20,
    },
  };
  for (const [name, more] of Object.entries(states)) {
    for (const room of ROOMS) {
      for (const lands of [false, true]) {
        const what = [name, room.w, lands ? "landing" : "takeoff"].join(", ");
        const drawing = runwayOf(end(more), lands, room);
        checkDrawing(scope, drawing, what);
        // As high in each, so that nothing moves.
        assert.deepEqual([drawing.h, drawing.scale], [88, room.scale], what);
      }
    }
  }
  // Whatever is left out, and wherever what is needed ends.
  for (const room of ROOMS) {
    for (let availableM = 0; availableM <= 1000; availableM += 50) {
      for (const needM of [50, 300, 900]) {
        const more = {
          lengthM: 1100,
          thresholdM: 100,
          availableM,
          needM,
          rollM: needM / 2,
          advisedM: Math.round(needM * 1.33),
        };
        for (const lands of [false, true]) {
          const what = [availableM, needM, room.w, lands].join(", ");
          checkDrawing(scope, runwayOf(end(more), lands, room), what);
        }
      }
    }
  }
});

test("runwayOf: a takeoff rolls first, a landing comes from the air", () => {
  const out = drawn({});
  assert.deepEqual(filled(out, SKY), [[0, 260]]);
  assert.deepEqual(filled(out, AIR), [[260, 480]]);
  const on = drawn({}, true);
  assert.deepEqual(filled(on, AIR), [[0, 220]]);
  assert.deepEqual(filled(on, SKY), [[220, 480]]);
  for (const marks of [out, on]) {
    assert.deepEqual(lined(marks, SKY, 5), [[0, 480]]);
    // What is advised beyond it ends in a tick, on the runway in white.
    assert.deepEqual(filled(marks, WHITE)[0], [637, 640]);
    assert.deepEqual([filled(marks, RED), filled(marks, AMBER)], [[], []]);
    assert.deepEqual(texts(marks), ["29", "50 ft"]);
  }
  // Nobody knows where it leaves the ground: one part, a straight way.
  const some = drawn({ rollM: 0 });
  assert.deepEqual([filled(some, SKY), filled(some, AIR)], [[], [[0, 480]]]);
  const [way] = some.filter((m) => m.stroke === SKY);
  assert.equal(way.d, "M0 35L480 7");
  const [down] = drawn({ rollM: 0 }, true).filter((m) => m.stroke === SKY);
  assert.equal(down.d, "M0 7L480 35");
});

test("runwayOf: what lies past the runway's end is amber, what is needed there red, the way over it too", () => {
  const tight = drawn({ needM: 700, advisedM: 1000, verdict: "tight" });
  assert.deepEqual(filled(tight, RED), []);
  assert.deepEqual(
    lined(tight, AMBER, 3).map((x) => x.map(Math.round)),
    [[640, 800]],
  );
  assert.deepEqual(lined(tight, SKY, 5), [[0, 560]]);
  const short = drawn({ needM: 900, advisedM: 1000, verdict: "short" });
  assert.deepEqual(filled(short, RED), [[640, 720]]);
  assert.deepEqual(lined(short, SKY, 5), [[0, 640]]);
  assert.deepEqual(lined(short, RED, 5), [[640, 720]]);
  assert.deepEqual(filled(short, AMBER), [[797, 800]]);
  // The runway's end.
  assert.ok(filled(short, WHITE).some(([a, b]) => a === 635 && b === 640));
});

test("runwayOf: what is no part of the runway is dark: before an intersection, or before the threshold and at the far end", () => {
  const out = drawn({ availableM: 640, needM: 400, rollM: 200, advisedM: 520 });
  assert.deepEqual(filled(out, UNUSED), [[0, 160]]);
  assert.deepEqual(filled(out, SKY), [[160, 360]]);
  const on = drawn(
    {
      thresholdM: 160,
      availableM: 480,
      needM: 300,
      rollM: 100,
      advisedM: 430,
    },
    true,
  );
  assert.deepEqual(filled(on, UNUSED), [
    [0, 160],
    [640, 800],
  ]);
  assert.deepEqual(filled(on, AIR), [[160, 360]]);
  // Its arrows: before the threshold alone.
  const arrows = (marks) =>
    marks.filter((m) => m.stroke === "#8791a2" && m["stroke-width"] === 3);
  assert.equal(arrows(on).length, 1);
  assert.equal(arrows(out).length, 0);
  // There is told down to 10 m: nothing is left out of these.
  assert.deepEqual(filled(drawn({ lengthM: 809 }), UNUSED), []);
  assert.deepEqual(filled(drawn({ lengthM: 809 }, true), UNUSED), []);
});

test("runwayOf: one far longer than needed is cut before its end, what is left out in that part", () => {
  const card = "#2a2e37";
  const long = drawn({ lengthM: 3800, availableM: 3800 });
  assert.equal(filled(long, card).length, 1);
  // What is advised is as long as on one 2.2 times as long.
  assert.deepEqual(filled(long, SKY), [[0, 147.7]]);
  assert.ok(filled(long, WHITE).some(([a, b]) => a === 795 && b === 800));
  assert.equal(filled(drawn({ lengthM: 1400 }), card).length, 0);
  // It ends where the pilot has it end, before the gap.
  const less = drawn({ lengthM: 3800, availableM: 1400 }, true);
  assert.equal(filled(less, card).length, 1);
  const [, till] = filled(less, WHITE).find(([a, b]) => b - a === 5);
  assert.ok(till <= filled(less, card)[0][0] + 0.1, String(till));
  assert.deepEqual(filled(less, UNUSED)[0], [till, 800]);
});

test("runwayOf: without a figure the runway alone, by its surface", () => {
  const bare = drawn(NONE);
  assert.deepEqual(texts(bare), ["29"]);
  for (const colour of [SKY, AIR, RED, AMBER]) {
    assert.deepEqual(filled(bare, colour), []);
    assert.ok(!bare.some((m) => m.stroke === colour));
  }
  const GRASS = "#3d5434";
  const MOWN = "#47603c";
  const dashed = (marks) => marks.filter((m) => m["stroke-dasharray"]).length;
  // Nothing says what lies below snow and ice, which the page also has where
  // rain freezes: neither grass nor the bars of a paved one's threshold.
  for (const [surface, grass, dashes, bars] of [
    ["asphalt", 0, 0, 1],
    ["paved", 0, 0, 1],
    ["concrete", 0, 0, 1],
    ["grass", 1, 0, 0],
    ["gravel", 1, 0, 0],
    ["snow", 0, 0, 0],
    ["ice", 0, 0, 0],
    ["", 0, 1, 1],
  ]) {
    const marks = drawn(Object.assign({ surface }, NONE));
    assert.equal(filled(marks, GRASS).length, grass, surface);
    assert.equal(filled(marks, MOWN).length, grass, surface);
    assert.equal(dashed(marks), dashes, surface);
    assert.equal(lined(marks, WHITE, 3.5).length, bars, surface);
  }
  assert.equal(runwayOf(end(NONE), true, WIDE).label, "Runway 29");
  assert.equal(
    runwayOf(end(), true, WIDE).label,
    "Runway 29: needs 480 of 800 m",
  );
  // Drawn as the hot day's.
  const range = runwayOf(end({ coolM: 420 }), true, WIDE);
  assert.equal(range.label, "Runway 29: needs 420 to 480 of 800 m");
  assert.deepEqual(range.marks, runwayOf(end(), true, WIDE).marks);
});

test("runwayOf: its number stands on the runway, also where little of it is there", () => {
  const nameOf = (more, lands) =>
    drawn(more, lands).find((m) => m.words && !m.stroke).x;
  assert.equal(nameOf({}), 30);
  assert.equal(nameOf({ surface: "grass" }), 12);
  // Before the intersection, where the rest is too short for it.
  const less = { availableM: 50, leftM: -430, verdict: "short" };
  assert.ok(nameOf(less) < (750 / 1390) * 800 - 40);
  // Behind the end the pilot sets for a landing.
  assert.ok(nameOf(less, true) > (50 / 800) * 800);
  // Before it too on a long runway, where it would hide where the aircraft
  // leaves the ground, or, that not known, the end of what is needed.
  const long = { lengthM: 3800, availableM: 2800 };
  const start = filled(drawn(long), UNUSED)[0][1];
  assert.ok(nameOf(long) > 26 && nameOf(long) < start - 40);
  const some = Object.assign({}, long, { needM: 100, rollM: 0 });
  assert.ok(nameOf(some) < filled(drawn(some), UNUSED)[0][1] - 40);
  // Not where the ground part has room for it, nor on a landing.
  const wide = { lengthM: 1000, availableM: 800 };
  assert.equal(nameOf(wide), 160 + 30);
  const straight = Object.assign({}, wide, { rollM: 0 });
  assert.equal(nameOf(straight), 160 + 30);
  const on = { lengthM: 3800, thresholdM: 1000, availableM: 2800 };
  assert.ok(nameOf(on, true) > filled(drawn(on, true), UNUSED)[0][1]);
});

const row = (more, op = "takeoff") => ({
  name: "EDKB",
  op,
  state: "dry",
  why: "",
  lessM: 0,
  note: "",
  sums: {
    why: "wind",
    ends: [end(more)],
    assumed: [],
    by: "By a handbook",
    source: "",
    reason: "",
  },
});

test("fieldsHtml: drawn where the engine draws, else the bar, with the same words", () => {
  const f = { rows: [row(), row({}, "landing"), row({}, "alternate")] };
  const said = (html) =>
    html
      .replace(/<svg.*?<\/svg>/g, "")
      .replace(/<div class="sdc-number">.*?<\/div>/g, "")
      .replace(/<[^>]*>/g, "");
  const svg = fieldsHtml(f, [0, 1, 2], null, WIDE);
  const bar = fieldsHtml(f, [0, 1, 2], null, null);
  assert.equal(svg.match(/<svg class="sdc-drawing/g).length, 3);
  // The wind's arrow, as the runway lies there.
  assert.equal(svg.match(/<svg class="sdc-blows"/g).length, 3);
  assert.doesNotMatch(svg, /sdc-rwy|data-w/);
  assert.doesNotMatch(bar, /<svg|sdc-keys/);
  assert.equal(bar.match(/class="sdc-rwy"/g).length, 3);
  assert.equal(said(svg), said(bar));
  // An alternate is landed at.
  const drawings = svg.match(/<svg class="sdc-drawing.*?<\/svg>/g);
  assert.notEqual(drawings[0], drawings[1]);
  assert.equal(drawings[1], drawings[2]);
});

test("fieldsHtml: an opened row says what the colours are, one without a figure and the bar don't", () => {
  const keys = (more, room = WIDE) =>
    [
      ...fieldsHtml({ rows: [row(more)] }, [0], 0, room).matchAll(
        /class="sdc-key".*?<span>(.*?)<\/span>/g,
      ),
    ].map((m) => m[1].replace(/\u00a0/g, " "));
  assert.deepEqual(keys({}), [
    "on the ground",
    "in the air, below 50 ft",
    "advised beyond it",
  ]);
  assert.deepEqual(keys({ rollM: 0 }), [
    "ground and air, to 50 ft",
    "advised beyond it",
  ]);
  assert.deepEqual(keys(NONE), []);
  assert.deepEqual(keys({}, null), []);
  assert.doesNotMatch(
    fieldsHtml({ rows: [row()] }, [0], null, WIDE),
    /sdc-key/,
  );
  assert.doesNotMatch(runwayKeyHtml(end()), /style=|id=/);
});

/** The paths of the aircraft drawn, and where its line is, in px. */
const planes = (marks) => marks.filter((m) => m.transform);
const line = (marks, colour) =>
  marks
    .filter((m) => m.stroke === colour && m["stroke-width"] === 3)
    .filter((m) => m.x[0] === m.x[1])
    .map((m) => m.x[0]);
const touchedAt = (more, ...touched) =>
  Array.from(runwayOf(end(more), true, WIDE, touched).marks, (m) =>
    Object.assign({ words: m.words }, m.at, {
      x: m.tag === "path" ? across(m.at.d) : m.at.x,
    }),
  );
const told = (marks) =>
  marks
    .filter((m) => m.words && !m.stroke)
    .map((m) => m.words.map((w) => w[0]).join(""));

test("runwayOf: where the aircraft touched down is marked on the same drawing, and told below it", () => {
  const marks = touchedAt({}, 150);
  // Planned at 220 m, a px each.
  assert.deepEqual(filled(marks, AIR), [[0, 220]]);
  assert.deepEqual(line(marks, WHITE), [150]);
  assert.equal(planes(marks).length, 2);
  assert.match(planes(marks)[1].transform, /^translate\(150 35\)/);
  assert.deepEqual(told(marks), ["29", "50 ft", "150 m past the threshold"]);
  const drawing = runwayOf(end(), true, WIDE, [150]);
  assert.equal(drawing.h, 116);
  assert.equal(
    drawing.label,
    "Runway 29: needs 480 of 800 m, touched down 150 m past the threshold",
  );
  // Without "50 ft" where the aircraft is drawn over it.
  assert.deepEqual(told(touchedAt({}, 40)), ["29", "40 m past the threshold"]);
  // Without one, nothing of it.
  assert.deepEqual(planes(touchedAt({})), []);
  assert.equal(runwayOf(end(), true, WIDE).h, 88);
  for (const [m, words] of [
    [-42, "40 m short of the threshold"],
    [4, "At the threshold"],
    [1234, "1,230 m past the threshold"],
  ]) {
    const long = { lengthM: 1400, availableM: 1400 };
    assert.equal(told(touchedAt(long, m)).pop(), words);
  }
  // In the narrowest window, for which that is too long.
  const [last] = runwayOf(end(), true, ROOMS[0], [-42]).marks.slice(-1);
  assert.equal(last.words.map((w) => w[0]).join(""), "40 m short");
  // Beside its centre line too, in the narrowest window shorter.
  const besides = (/** @type {number} */ m, room, beside) => {
    const drawn = runwayOf(end(), true, room, [m], beside);
    assert.ok(drawn.label.endsWith(" the threshold, " + beside), drawn.label);
    const { words } = drawn.marks[drawn.marks.length - 1];
    return words.map((w) => w[0]).join("");
  };
  for (const [m, room, beside, words] of [
    [
      ...[284, WIDE, "3 m left of centre"],
      "280 m past the threshold · 3 m left of centre",
    ],
    [284, ROOMS[1], "3 m left of centre", "280 m past · 3 m left of centre"],
    [284, ROOMS[0], "12 m right of centre", "280 m · 12 m right"],
    [284, ROOMS[0], "on the centre line", "280 m · on centre"],
    [4, ROOMS[0], "12 m right of centre", "At the threshold"],
  ]) {
    assert.equal(besides(m, room, beside), words);
  }
  // The number stays right behind the mark, whatever the pixels round to.
  for (let m = 200; m < 1000; m += 7) {
    const bare = end({ verdict: "none", lengthM: 3800, availableM: 3800 });
    const drawn = runwayOf(bare, true, ROOMS[0], [m]);
    const name = drawn.marks.find((k) => k.words && k.words[0][0] === "29");
    assert.ok(name.at.x < ROOMS[0].w / 2, m + " m: " + name.at.x);
  }
});

test("runwayOf: of several landings the last one is the aircraft, those before dots, its number clear of it", () => {
  const nameOf = (...touched) =>
    touchedAt({}, ...touched).find((m) => m.words && m.words[0][0] === "29").x;
  const marks = touchedAt({}, 40, 300, 90);
  assert.deepEqual(line(marks, WHITE), [90]);
  assert.deepEqual(
    marks.filter((m) => m.r).map((m) => [m.cx, m.cy, m.fill]),
    [
      [40, 84, "#c6ccd7"],
      [300, 84, "#c6ccd7"],
    ],
  );
  assert.equal(planes(marks).length, 2);
  assert.equal(told(marks).pop(), "90 m past the threshold");
  // The number is at the threshold, or right behind the last touchdown.
  assert.equal(nameOf(40, 300), nameOf());
  assert.equal(nameOf(40, 300), 30);
  assert.equal(nameOf(300, 40), 56);
});

test("runwayOf: where the aircraft touched down is on the runway before its gap, or short of where it begins", () => {
  const card = "#2a2e37";
  const long = { lengthM: 3800, availableM: 3800 };
  for (const m of [280, 1500, 2600, 3300, 3700]) {
    const marks = touchedAt(long, m);
    const [at] = line(marks, WHITE);
    const gap = filled(marks, card).find(([a, b]) => b - a === 24);
    assert.ok(at <= (gap ? gap[0] - 14 : 800), m + ": " + at + ", " + gap);
    assert.equal(!!gap, m < 3500, String(m));
  }
  // The gap is where it is without it, as long as it is clear of it.
  assert.deepEqual(
    filled(touchedAt(long, 280), AIR),
    filled(touchedAt(long), AIR),
  );
  // 50 m short of a runway that begins at the threshold: 850 m in 800 px.
  const short = touchedAt({}, -50);
  assert.deepEqual(filled(short, AIR)[0].map(Math.round), [47, 254]);
  assert.deepEqual(line(short, WHITE), [4]);
  // On it, short of a displaced threshold.
  const displaced = { thresholdM: 160, availableM: 640 };
  const on = touchedAt(displaced, -60);
  assert.deepEqual(filled(on, UNUSED)[0], [0, 160]);
  assert.ok(line(on, WHITE).includes(100));
});

const FAR_OFF = "60 m right of centre";

test("runwayOf: the runway ahead has each touchdown as far beside the centre line as it was, to scale", () => {
  const drawn = (m, beside, across, room = WIDE) =>
    runwayOf(end(), true, room, m, beside, across);
  const dots = (...of) =>
    Array.from(drawn(...of).marks)
      .filter(({ tag }) => tag === "circle")
      .map(({ at }) => [Math.round(at.cx), at.cy, at.fill]);
  const by = (share, isFar = false) => ({ share, isFar });
  const beside = "3 m left of centre";
  // Its middle is at 712 px, and there it is 138.8 px wide.
  assert.deepEqual(dots([150], beside, [by(0)]), [[712, 133.2, WHITE]]);
  assert.deepEqual(dots([150], beside, [by(-0.25)]), [[677, 133.2, WHITE]]);
  assert.deepEqual(dots([150], beside, [by(0.25, true)]), [
    [747, 133.2, "#ffc24a"],
  ]);
  // Beside the runway, on its edge.
  assert.deepEqual(dots([150], beside, [by(-3, true)]), [
    [643, 133.2, "#ffc24a"],
  ]);
  // Those before are on the edge of the other, too.
  assert.deepEqual(dots([40, 300, 150], beside, [by(0.25), null, by(-0.25)]), [
    [40, 84, "#c6ccd7"],
    [300, 84, "#c6ccd7"],
    [747, 133.2, "#c6ccd7"],
    [677, 133.2, WHITE],
  ]);
  assert.equal(drawn([150], beside, [by(0)]).h, 150);
  // There is none where that isn't known, nor without room for the words.
  assert.deepEqual(dots([150], "", [null]), []);
  assert.equal(drawn([150], beside, [null]).h, 116);
  assert.deepEqual(dots([284], beside, [by(0)], ROOMS[0]), []);
  // The words keep clear of it, at the runway's far end, too.
  const [told] = drawn([700], beside, [by(0)]).marks.filter(
    (m) => m.words && m.words[0][0] === "700 m",
  );
  const wide = told.words.reduce(
    (sum, [text, , isBold]) =>
      sum + scope.wideAs(text, told.at["font-size"], isBold),
    0,
  );
  assert.ok(told.at.x + wide <= 800 - 176 - 20 + 0.01, `${told.at.x + wide}`);
  // It is of what the runway is of.
  const ahead = (surface) =>
    runwayOf(end({ surface }), true, WIDE, [150], beside, [by(0)]).marks.filter(
      ({ tag, at }) => tag === "path" && /^M624 150|L624 150/.test(at.d),
    );
  assert.equal(ahead("grass")[0].at.fill, "#3d5434");
  assert.equal(ahead("asphalt")[0].at.fill, "#3c4350");
  // They tell in short how far beside where there is less room.
  const words = (room) => {
    const text = drawn([284], beside, [by(0)], room).marks.find(
      (m) => m.words && m.words[0][0] === "280 m",
    );
    return text.words.map(([part]) => part).join("");
  };
  assert.equal(words(WIDE), "280 m past the threshold · 3 m left of centre");
  assert.equal(words(ROOMS[1]), "280 m past · 3 m left");
});

test("runwayOf: marked wherever, every drawing keeps to its box, its texts apart", () => {
  for (const [name, more] of Object.entries({
    ok: {},
    none: NONE,
    grass: { surface: "grass", name: "25L" },
    displaced: { lengthM: 1400, thresholdM: 270, availableM: 1130 },
    tiny: { lengthM: 160, availableM: 160, leftM: -320, verdict: "short" },
    long: { lengthM: 3800, availableM: 3800 },
    "long, none": Object.assign({}, NONE, { lengthM: 3800, availableM: 3800 }),
    less: { availableM: 550 },
  })) {
    const { lengthM, thresholdM } = end(more);
    for (const room of ROOMS) {
      for (let i = 0; i <= 40; i++) {
        const m = (i / 40) * (lengthM + 60) - 60 - thresholdM;
        for (const touched of [[m], [100, m], [0, 60, 110, 230, 310, 20, m]]) {
          const what = [name, room.w, touched].join(", ");
          for (const beside of ["", "on the centre line", FAR_OFF]) {
            const across = touched.map((_, i) => ({
              share: (i % 3) / 2 - 0.5,
              isFar: i % 2 === 0,
            }));
            for (const of of [[], beside ? across : []]) {
              const drawing = runwayOf(
                ...[end(more), true, room, touched, beside, of],
              );
              checkDrawing(scope, drawing, what + beside);
            }
          }
        }
      }
    }
  }
});

/** A page that shows two fields, 936 px wide, by an engine as document. */
function shown(document) {
  const v = viewed({}, { document });
  v.r.main.instance.clientWidth = 888;
  v.r.root.instance.clientWidth = 936;
  v.sender.details.set(routeDetails(v.scope, ROUTE));
  const f = {
    route: ROUTE.id,
    rows: [row(), row({}, "landing"), null],
    now: [1],
    known: {
      by: "",
      maxKg: 1111,
      book: { takeoffM: 0, landingM: 0 },
      own: { takeoffM: 0, landingM: 0 },
    },
    own: null,
    named: true,
    said: "",
  };
  v.sender.fields.set(f);
  v.view.measure();
  return Object.assign(v, { f });
}

test("view: the runways on both pages, as wide as their card, written only where they changed", () => {
  const { r, sender, view, f } = shown(DRAWS);
  for (const [ref, count] of [
    [r.fieldRows, 2],
    [r.fieldNow, 1],
  ]) {
    const { innerHTML } = ref.instance;
    assert.equal(innerHTML.match(/viewBox="0 0 840 88"/g).length, count);
  }
  let writes = 0;
  let html = r.fieldRows.instance.innerHTML;
  Object.defineProperty(r.fieldRows.instance, "innerHTML", {
    get: () => html,
    set: (v) => {
      writes++;
      html = v;
    },
  });
  sender.fields.set(Object.assign({}, f));
  view.measure();
  assert.equal(writes, 0);
  sender.fields.set(
    Object.assign({}, f, { rows: [row({ needM: 490 }), f.rows[1], null] }),
  );
  assert.equal(writes, 1);
  // Another width draws them anew.
  r.main.instance.clientWidth = 482;
  r.root.instance.clientWidth = 530;
  view.measure();
  assert.equal(writes, 2);
  assert.match(html, /viewBox="0 0 434 88"/);
});

test("view: a landing on the page Flight, drawn where the engine draws, else told, anew at another width", () => {
  /** Landings, each { m, end, airport } where it touched down. */
  const landed = (v, ...at) => {
    const s = v.sender;
    s.times.set(Object.assign({}, s.times.get(), { landing: 6000 }));
    const landings = at.map((spot, i) =>
      Object.assign({}, FLOWN.landings[0], {
        ago: (at.length - 1 - i) * 600,
        fpm: 160,
        notes: [
          {
            spot: spot && Object.assign({ airport: "EDKB", end: end() }, spot),
          },
        ],
      }),
    );
    s.flown.set(Object.assign({}, FLOWN, { landings }));
    v.view.showTimes();
    return v.r.landed.instance.innerHTML;
  };
  const v = shown(DRAWS);
  const one = landed(v, { m: 280 });
  assert.match(one, /viewBox="0 0 840 116"/);
  assert.match(one, /touched down 280 m past the threshold/);
  // Beside how far, how far off the centre line, once.
  const beside = { m: 280, right: -3.2, widthM: 30, zoned: true };
  const besides = landed(v, beside);
  assert.match(besides, /280 m past the threshold, 3 m left of centre/);
  assert.match(besides, /past the threshold · 3\sm left of centre</);
  assert.equal(besides.match(/left of/g).length, 2);
  // 3.2 m of 30 left of the middle, white; far off it amber, and none without
  // a width, or on water.
  const dot = (html) =>
    /<circle[^>]*cx="([\d.]+)"[^>]*fill="([^"]*)"/.exec(html)?.slice(1);
  assert.deepEqual(dot(besides), ["737.2", "#fff"]);
  const but = (of) => landed(v, Object.assign({}, beside, of));
  assert.deepEqual(dot(but({ right: 12 })), ["807.5", "#ffc24a"]);
  assert.equal(dot(but({ widthM: 0 })), undefined);
  assert.equal(dot(but({ zoned: false })), undefined);
  assert.match(
    landed(v, { m: 280, end: end({ coolM: 420 }) }),
    />Calculated: needs 420\u2013480 of\s800\sm</,
  );
  assert.match(one, /class="sdc-value">160\s<span class="sdc-label">ft\/min</);
  assert.match(one, />Calculated: needs 480 of\s800\sm</);
  assert.match(one, />on the ground<.*>in the air, below/);
  assert.doesNotMatch(one, /RWY/);
  v.r.main.instance.clientWidth = 482;
  v.r.root.instance.clientWidth = 530;
  v.view.measure();
  assert.match(v.r.landed.instance.innerHTML, /viewBox="0 0 434 116"/);
  // The last landing's runway, with those before on it alone.
  const svg = (html) =>
    (/<svg class="sdc-drawing.*?<\/svg>/.exec(html) || [])[0];
  const other = { m: 100, end: end({ name: "11" }) };
  const last = { m: 300 };
  const [alone, ...more] = [
    [last],
    [other, last],
    [{ m: 90, airport: "EDFE" }, last],
    [null, last],
  ].map((at) => svg(landed(v, ...at)));
  assert.ok(alone);
  more.forEach((html) => assert.equal(html, alone));
  assert.notEqual(svg(landed(v, { m: 100 }, last)), alone);
  // The table tells each.
  assert.match(
    landed(v, { m: 100 }, last),
    /RWY\s29, 100\sm past.*RWY\s29, 300\sm past/,
  );
  assert.equal(svg(landed(v, last, null)), undefined);
  const flat = landed(v, { m: 280, end: end({ rollM: 0 }) });
  assert.match(flat, />Calculated: .*>ground and air, to 50\sft</);
  // Of an aircraft without figures the runway alone.
  const bare = landed(v, { m: 300, end: end(NONE) });
  assert.match(bare, /touched down 300 m/);
  assert.doesNotMatch(bare, /needs|on the ground/);

  const text = landed(shown(undefined), { m: 280 });
  assert.match(text, /RWY\s29, 280\sm past the threshold/);
  assert.doesNotMatch(text, /<svg|needs|centre/);
  const told = landed(shown(undefined), beside);
  assert.match(told, /past the threshold<.*>3\sm left of centre</);
});

test("view: without SVG the runways are bars", () => {
  const { r } = shown(undefined);
  assert.match(r.fieldRows.instance.innerHTML, /sdc-rwy/);
  assert.doesNotMatch(r.fieldRows.instance.innerHTML, /<svg/);
});
