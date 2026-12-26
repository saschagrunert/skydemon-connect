// Unit tests of the runways the EFB app's page draws, with the way over them.
// See load.js and efb-helpers.js.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  app,
  checkDrawing,
  DRAWS,
  viewed,
  routeDetails,
  ROUTE,
} = require("./efb-helpers.js");

const scope = app();
const { fieldsHtml, runwayOf, runwayKeyHtml } = scope;

const SKY = "#3aa0e0";
const AIR = "#3b75a1";
const RED = "#ff6060";
const AMBER = "#ffc040";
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
    .filter((m) => m.fill === colour && m["fill-opacity"] !== "0.16")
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
    marks.filter((m) => m.stroke === "#8b95a6" && m["stroke-width"] === 3);
  assert.equal(arrows(on).length, 1);
  assert.equal(arrows(out).length, 0);
  // There is told down to 10 m: nothing is left out of these.
  assert.deepEqual(filled(drawn({ lengthM: 809 }), UNUSED), []);
  assert.deepEqual(filled(drawn({ lengthM: 809 }, true), UNUSED), []);
});

test("runwayOf: one far longer than needed is cut before its end, what is left out in that part", () => {
  const card = "#2c2f36";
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
  assert.equal(svg.match(/<svg/g).length, 3);
  assert.doesNotMatch(svg, /sdc-rwy|data-w/);
  assert.doesNotMatch(bar, /<svg|sdc-keys/);
  assert.equal(bar.match(/class="sdc-rwy"/g).length, 3);
  assert.equal(said(svg), said(bar));
  // An alternate is landed at.
  const drawings = svg.match(/<svg.*?<\/svg>/g);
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

test("view: without SVG the runways are bars", () => {
  const { r } = shown(undefined);
  assert.match(r.fieldRows.instance.innerHTML, /sdc-rwy/);
  assert.doesNotMatch(r.fieldRows.instance.innerHTML, /<svg/);
});
