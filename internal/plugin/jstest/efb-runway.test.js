// Unit tests of the runway the wind favours, below the destination's METAR
// on the EFB app's page Flight: see load.js.
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { load, simVar, plain } = require("./load.js");

const { runwayEnds, metarWind, favouredRunway, metarHtml } = load(
  "efb_ui/efb_apps/SkyDemonConnect/SkyDemonConnect.js",
  {
    SimVar: simVar({}),
    msfssdk: { DisplayComponent: class {} },
    EFB_API: { use: () => {} },
  },
  ["runwayEnds", "metarWind", "favouredRunway", "metarHtml"],
);

/** A runway as the sim's data has it, of asphalt, 1400 m long. */
const runway = (designation, direction, more) =>
  Object.assign(
    {
      designation,
      direction,
      length: 1400,
      surface: 4,
      designatorCharPrimary: 0,
      designatorCharSecondary: 0,
    },
    more,
  );
const LEFT = { designatorCharPrimary: 1, designatorCharSecondary: 2 };
const RIGHT = { designatorCharPrimary: 2, designatorCharSecondary: 1 };

test("runwayEnds: each runway in both directions, by its name and its true course", () => {
  const ends = (...runways) =>
    plain(runwayEnds({ runways })).map((r) =>
      [r.name, r.course, r.m, r.surface].join(" "),
    );
  assert.deepEqual(ends(runway("8-26", 84.5, { length: 1403.6 })), [
    "08 84.5 1400 4",
    "26 264.5 1400 4",
  ]);
  // The first of a pair may be the higher number.
  assert.deepEqual(ends(runway("26-08", 264, LEFT)), [
    "26L 264 1400 4",
    "08R 84 1400 4",
  ]);
  // Its course, true, is off its name by the magnetic variation.
  assert.deepEqual(ends(runway("36", 25)), ["36 25 1400 4"]);
  // Each without its own displaced threshold.
  assert.deepEqual(
    ends(
      runway("08-26", 84, {
        primaryThresholdLength: 96,
        secondaryThresholdLength: 500,
      }),
    ),
    ["08 84 1300 4", "26 264 900 4"],
  );

  // Not closed, on water, a helipad or without a number, nor where the
  // names are the wrong way round, or the course isn't filled.
  const none = [
    { primaryClosed: true, secondaryClosed: true },
    { surface: 2 },
    { surface: 27 },
    { designatorCharPrimary: 4, designatorCharSecondary: 4 },
    { length: 30 },
    { length: undefined },
    { primaryThresholdLength: 1300, secondaryThresholdLength: 1300 },
    { direction: undefined },
    { direction: 0 },
    { designation: "0-0", direction: 4 },
    { designation: "37-55", direction: 10 },
    { designation: "N-S" },
    { designation: undefined },
    { designation: "26-08" },
  ];
  for (const more of none) {
    assert.deepEqual(ends(runway("08-26", 84, more)), [], JSON.stringify(more));
  }
  assert.deepEqual(ends(runway("08-26", 84, { primaryClosed: true })), [
    "26 264 1400 4",
  ]);
  assert.deepEqual(plain(runwayEnds(null)), []);
  assert.deepEqual(plain(runwayEnds({})), []);
});

test("runwayEnds: all of each runway, and how much it rises that way", () => {
  const ends = (more) =>
    plain(runwayEnds({ runways: [runway("08-26", 84, more)] })).map((r) => [
      r.lengthM,
      r.thresholdM,
      r.upPercent,
    ]);
  const heights = (from, to) => ({
    primaryElevation: from,
    secondaryElevation: to,
  });
  assert.deepEqual(
    ends(Object.assign({ secondaryThresholdLength: 96.4 }, heights(100, 107))),
    [
      [1400, 0, 0.5],
      [1400, 96, -0.5],
    ],
  );
  // Level, or one height for all of the field: not known.
  for (const more of [heights(100, 100), heights(100, NaN), {}]) {
    assert.deepEqual(
      ends(more).map((e) => e[2]),
      [null, null],
    );
  }
});

test("favouredRunway: as the package distances favours one, by its own cases", () => {
  const cases = JSON.parse(
    fs.readFileSync(
      path.join(__dirname, "../../distances/testdata/favoured.json"),
      "utf8",
    ),
  );
  assert.ok(cases.length > 0);
  for (const { what, wind, ends, favours, headKt, crossKt } of cases) {
    const f = favouredRunway(
      ends.map((e) => ({
        name: e.name,
        number: parseInt(e.name, 10),
        course: e.course,
        m: e.lengthM,
        surface: { grass: 1, asphalt: 4 }[e.surface],
      })),
      wind && { dir: wind.deg, kt: wind.kt },
    );
    assert.equal(f ? f.name : "", favours, what);
    if (f) {
      const { head, cross } = f.along;
      assert.deepEqual(
        [Math.round(head), Math.round(cross) + 0],
        [headKt, crossKt],
        what,
      );
    }
  }
});

test("metarWind: the METAR's wind, none for a variable one, or a trend's", () => {
  const wind = (text) => {
    const w = metarWind({ ident: "EDXX", name: "", text, m: 0 });
    return w && w.dir + "/" + w.kt.toFixed(1);
  };
  for (const [text, want] of [
    ["EDXX 151450Z 24009KT 9999 Q1018", "240/9.0"],
    ["METAR EDXX 151450Z AUTO 00512G25KT 330V040 9999", "5/12.0"],
    ["SPECI EDXX 151450Z COR 240112KT", "240/112.0"],
    ["EDXX 151450Z 24005MPS CAVOK", "240/9.7"],
    ["EDXX 24009KT", "240/9.0"],
    ["EDXX 151450Z VRB09KT 9999", null],
    ["EDXX 151450Z /////KT 9999 BECMG 24009KT", null],
    ["EDXX 151450Z 9999 TEMPO 24009KT", null],
    ["", null],
  ]) {
    assert.equal(wind(text), want, text);
  }
});

test("favouredRunway: the runway with the most wind from ahead, its parts, length and surface", () => {
  // As the page has them, the wind's parts by its arrows' titles.
  const says = (dir, kt, ...runways) => {
    const f = favouredRunway(runwayEnds({ runways }), { dir, kt });
    if (!f) {
      return "";
    }
    const { head, cross } = plain(f.along);
    const across = Math.round(Math.abs(cross));
    return (
      `${f.name}: ${Math.round(head)} kt ahead, ` +
      (across ? `${across} from the ${cross < 0 ? "left" : "right"}, ` : "") +
      `${f.m} m ${f.surface}`
    ).trim();
  };
  const only = runway("08-26", 84);
  assert.equal(
    says(240, 10, only),
    "26: 9 kt ahead, 4 from the left, 1400 m asphalt",
  );
  assert.equal(
    says(290, 10, only),
    "26: 9 kt ahead, 4 from the right, 1400 m asphalt",
  );
  assert.equal(says(84, 10, only), "08: 10 kt ahead, 1400 m asphalt");
  // Too little of it, none, or straight across.
  assert.equal(says(84, 5, only), "08: 5 kt ahead, 1400 m asphalt");
  assert.equal(says(84, 4.9, only), "");
  assert.equal(says(174, 20, only), "");
  assert.equal(favouredRunway(runwayEnds({ runways: [only] }), null), null);
  assert.equal(says(240, 10), "");

  // A longer one within 3 kt of the best, and a quarter of it, as 3 of 6 kt
  // isn't nearly the same, else the best.
  const cross = runway("02-20", 24, { length: 600, surface: 1 });
  const grass = ", 600 m grass";
  assert.equal(
    says(230, 10, cross, only),
    "26: 8 kt ahead, 6 from the left, 1400 m asphalt",
  );
  assert.equal(
    says(226, 20, cross, only),
    "26: 16 kt ahead, 12 from the left, 1400 m asphalt",
  );
  assert.equal(
    says(223, 20, cross, only),
    "20: 19 kt ahead, 7 from the right" + grass,
  );
  const east = runway("09-27", 90);
  assert.equal(
    says(90, 6, runway("04-22", 43, { length: 3000 }), east),
    "09: 6 kt ahead, 1400 m asphalt",
  );
  assert.equal(
    says(90, 6, runway("05-23", 50, { length: 3000 }), east),
    "05: 5 kt ahead, 4 from the right, 3000 m asphalt",
  );
  // Not for the crosswind of one that is hardly longer, up to a tenth.
  const into = runway("06-24", 60);
  assert.equal(
    says(240, 20, into, runway("08-26", 85, { length: 1550 })),
    "24: 20 kt ahead, 1400 m asphalt",
  );
  assert.equal(
    says(240, 20, into, runway("08-26", 85, { length: 1560 })),
    "26: 18 kt ahead, 8 from the left, 1560 m asphalt",
  );

  // Parallel ones together where they are the same, else the longest, also
  // where the other is a hair more into the wind.
  const left = runway("08-26", 84, LEFT);
  const right = runway("08-26", 84.2, RIGHT);
  const ahead = ": 10 kt ahead, 1400 m asphalt";
  assert.equal(says(264, 10, left, right), "26L/26R" + ahead);
  for (const more of [{ length: 1200 }, { surface: 1 }]) {
    const other = Object.assign({}, right, more);
    assert.equal(says(264, 10, left, other), "26R" + ahead);
  }
  const shorter = Object.assign({}, right, { length: 1300 });
  assert.equal(says(264.2, 10, left, shorter), "26R" + ahead);
  // Not one that crosses it.
  const crossing = runway("05-23", 54);
  assert.equal(says(264, 10, only, crossing), "26" + ahead);
  // Nothing of a surface it doesn't know.
  assert.equal(
    says(264, 10, runway("08-26", 84, { surface: 254 })),
    "26: 10 kt ahead, 1400 m",
  );
});

test("metarHtml: which runway the wind favours below the METAR's text, with the wind's parts as arrows", () => {
  const says = (favours) =>
    metarHtml({ ident: "EDXX", name: "", text: "EDXX 24009KT", m: 0, favours })
      .split('<div><span class="sdc-name">24009KT</span></div>')[1]
      .replace(/\u00a0/g, " ");
  const part = (title, to, kt) =>
    `<span title="${title} ${kt} kt">` +
    `<span class="sdc-arrow sdc-${to}"></span>${kt}</span>`;
  assert.equal(
    says({
      name: "26",
      along: { head: 9.1, cross: -3.7 },
      m: 1400,
      surface: "asphalt",
    }),
    '<div>Wind favours RWY 26: <span class="sdc-wind">' +
      part("Headwind", "down", 9) +
      " " +
      part("From left", "right", 4) +
      " kt</span>, 1,400 m asphalt</div>",
  );
  assert.equal(
    says({
      name: "<26L/26R",
      along: { head: 12, cross: 0.4 },
      m: 800,
      surface: "",
    }),
    '<div>Wind favours RWY &lt;26L/26R: <span class="sdc-wind">' +
      part("Headwind", "down", 12) +
      " kt</span>, 800 m</div>",
  );
  assert.equal(says(null), "");
});
