// Unit tests of the EFB app's pilot log by the avionics' flight plan, as
// the route plugin tells it, see PlanLog: see load.js. What the plugin
// tells is in avionics-plan.test.js, both in a flight in the simulated
// flights, see plan.test.js there.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { load, simVar, plain, quietConsole } = require("./load.js");
const { nextHtml } = require("./efb-helpers.js");

const START = 10 * 3600;

/** The EFB app's scope, with the sim's values. */
function app(values) {
  return load(
    "efb_ui/efb_apps/SkyDemonConnect/SkyDemonConnect.js",
    {
      console: quietConsole().console,
      SimVar: simVar(values),
      msfssdk: {
        DisplayComponent: class {},
        Subject: { create: () => ({}) },
        FacilityLoader: class {},
        FacilityRepository: { getRepository: () => ({}) },
      },
      EFB_API: { use: () => {} },
    },
    [
      "Tracker",
      "PlanLog",
      "legsOf",
      "routeHtml",
      "nextParts",
      "fuelAlert",
      "planOf",
      "proceduresOf",
      "partsOf",
    ],
  );
}

const point = (ident, lat, more) =>
  Object.assign(
    { ident, name: "", type: "", lat, lon: 10, levelFt: 4500 },
    more,
  );
const airport = { aerodrome: true, levelFt: 0, type: "aerodrome" };

// Due north, each leg 12 NM.
const NORTH = [
  point("EDAA", 50, airport),
  point("ALFA", 50.2),
  point("BRAVO", 50.4),
  point("EDBB", 50.6, airport),
];

/** html as text, its rows line by line, but the gaps, its cells apart. */
const textOf = (html) =>
  html
    .replace(/<tr class="sdc-gap">.*?<\/tr>/g, "")
    .replace(/<\/tr>/g, "\n")
    .replace(/<\/td>|<\/div>/g, " | ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;|\u00a0/g, " ")
    .replace(/[ |]*\|[ |]*/g, " | ")
    .replace(/ +/g, " ");

/**
 * A flight of points, SkyDemon's route r1, in the air at EDAA at 100 kt with
 * 30 gallons, burning 8 an hour, with a wind from the west: at(lat, lon)
 * moves the aircraft there, a second later, plan(text, procedures) is what
 * the plugin tells from then on, both returning the tracker's tick, and land() lands
 * there. page() is the pilot log's rows, next() the card Next. performance
 * is more of the route's, and fields the elevations of its ends, see legsOf.
 */
function flight(points = NORTH, { fuel = 30, performance, fields } = {}) {
  const values = {
    "E:ZULU TIME": START,
    "E:SIMULATION TIME": 100,
    "GROUND VELOCITY": 0,
    "SIM ON GROUND": 1,
    "PLANE ALT ABOVE GROUND": 0,
    "PLANE LATITUDE": points[0].lat,
    "PLANE LONGITUDE": points[0].lon,
    "FUEL TOTAL QUANTITY": fuel,
    "FUEL WEIGHT PER GALLON": 6,
    // 100 kt over the ground to the north, across the wind.
    "AIRSPEED TRUE": 100.5,
    "AMBIENT WIND DIRECTION": 270,
    "AMBIENT WIND VELOCITY": 10,
    "GPS GROUND TRUE TRACK": 0,
    "ENG FUEL FLOW GPH:1": 8,
    "ENG COMBUSTION:1": 1,
    "GENERAL ENG COMBUSTION:1": 1,
    "NUMBER OF ENGINES": 1,
  };
  const E = app(values);
  const route = {
    id: "r1",
    name: "EDAA-EDBB",
    levelFt: 4500,
    fuelUnit: "L",
    points,
    airports: points.map((p) => (p.aerodrome ? p.ident : "")),
    loads: [{ name: "Fuel", fuel: true, amount: 20 }],
    performance: Object.assign(
      {
        cruise: "65%",
        trueAirspeed: true,
        entries: [
          { levelFt: 0, kt: 100, burn: 8 },
          { levelFt: 10000, kt: 100, burn: 8 },
        ],
      },
      performance,
    ),
  };
  const names = points.map((p) => p.ident);
  const d = {
    route,
    legs: E.legsOf(
      route,
      points.map(() => null),
      names,
      fields,
    ),
    plan: null,
  };
  const tracker = new E.Tracker((n) => (n in values ? values[n] : 0));
  const log = new E.PlanLog();
  const f = { E, d, values, tracker, text: "", procedures: "", t: null };
  const tick = () => {
    values["E:ZULU TIME"]++;
    values["E:SIMULATION TIME"]++;
    f.t = tracker.tick(
      f.d.route,
      names,
      (now) => log.look(f.d, f.text, tracker, now, f.procedures),
      fields,
    );
    return f.t;
  };
  Object.assign(f, {
    tick,
    plan: (text, procedures = "") => {
      Object.assign(f, { text, procedures });
      return tick();
    },
    at: (lat, lon = 10) => {
      values["PLANE LATITUDE"] = lat;
      values["PLANE LONGITUDE"] = lon;
      return tick();
    },
    takeOff: () => {
      for (let i = 0; i < 3; i++) {
        tick();
      }
      Object.assign(values, {
        "SIM ON GROUND": 0,
        "PLANE ALT ABOVE GROUND": 3000,
        "GROUND VELOCITY": 100,
      });
      for (let i = 0; i < 40; i++) {
        values["PLANE LATITUDE"] += 0.0005;
        tick();
      }
      return f;
    },
    land: () => {
      Object.assign(values, {
        "SIM ON GROUND": 1,
        "PLANE ALT ABOVE GROUND": 0,
        "GROUND VELOCITY": 20,
      });
      for (let i = 0; i < 40; i++) {
        tick();
      }
      return f.t;
    },
    shown: () => f.t.log || f.d,
    // The fuel planned, grey there, as "2.9 plan".
    page: () =>
      textOf(
        E.routeHtml(f.shown(), f.t.live).replace(
          /<span class="sdc-dim">([-\d.]+)<\/span>/g,
          "$1 plan",
        ),
      ),
    next: () => textOf(nextHtml(E, f.shown(), f.t.live)),
    // The names of the log's points, and the one flown to.
    names: () => {
      const legs = f.shown().legs;
      return [legs.from].concat(legs.legs.map((l) => l.to));
    },
    flownTo: () => f.names()[f.t.live.legIndex],
  });
  return f;
}

/** The row of page of the point name, "" without. */
const rowOf = (page, name) =>
  page.split("\n").find((row) => new RegExp("^ *" + name + "\\b").test(row)) ||
  "";

const APPROACH =
  "r1~2~~3_ILS 36~0-2~.TAGIL_50.5000_10.2000_h~.OSPAK_50.5500_10.1000~3_50.5900_10.0100";

test("planOf reads what the route plugin tells, and nothing odd", () => {
  const { planOf } = app({});
  const plan = plain(planOf(APPROACH));
  assert.equal(plan.route, "r1");
  assert.equal(plan.to, 2);
  assert.deepEqual(plan.approach, { at: 3, name: "ILS 36" });
  assert.deepEqual(
    plan.points.map((p) => [p.key, p.index, p.mark, p.at && p.at.lat]),
    [
      ["#0", 0, "", null],
      ["#1", 1, "", null],
      ["#2", 2, "", null],
      ["TAGIL", null, "h", 50.5],
      ["OSPAK", null, "", 50.55],
      ["#3", 3, "", 50.59],
    ],
  );
  // One that comes twice, a ZZ1 with digits, one marked, and south-west.
  assert.deepEqual(
    plain(planOf("r1~1~d~~0~.12_-50.0_-7.5~.12_1.0_2.0_v~1_t")).points.map(
      (p) => [p.key, p.name, p.mark, p.at],
    ),
    [
      ["#0", "", "", null],
      ["12", "12", "", { lat: -50, lon: -7.5 }],
      ["12'", "12", "v", { lat: 1, lon: 2 }],
      ["#1", "", "t", null],
    ],
  );
  for (const odd of [
    "",
    "r1",
    "r1~1~~",
    "r1~1~~~0",
    "~1~~~0-3",
    // The point flown to.
    "r1~0~~~0-3",
    "r1~4~~~0-3",
    "r1~x~~~0-3",
    "r1~~~~0-3",
    // The way there, and the approach.
    "r1~1~x~~0-3",
    "r1~1~~4_ILS~0-3",
    "r1~1~~ILS~0-3",
    // The points: the start, one twice, too many, and what is none.
    "r1~1~~~1-3",
    "r1~1~~~0-3~2",
    "r1~1~~~0-150",
    "r1~1~~~0~.TAGIL~1",
    "r1~1~~~0~TAGIL_50.0_10.0~1",
    "r1~1~~~0~.TAGIL_90.1_10.0~1",
    "r1~1~~~0~.TAGIL_50.0_180.1~1",
    "r1~1~~~0~.TAGIL_50.0_10.0_x~1",
    "r1~1~~~0~.<b>_50.0_10.0~1",
    "r1~1~~~0~~1",
  ]) {
    assert.equal(planOf(odd), null, odd);
  }
});

test("the log is SkyDemon's without a text, and with one odd or of another route", () => {
  const f = flight().takeOff();
  for (const text of ["", "odd", "r2~1~~~0~2", "r1~1~~~0~4"]) {
    assert.equal(f.plan(text).log, null, text);
    assert.equal(f.t.live.routeId, "r1");
    assert.match(f.page(), /Total 36 NM · 22 min · 2\.9 L/);
  }
});

test("an approach: its points before the destination, which keeps its plan", () => {
  const f = flight().takeOff();
  f.at(50.1);
  const planned = rowOf(f.page(), "EDBB").match(/([\d.]+) plan/)[1];
  f.at(50.3);
  const { log } = f.plan(APPROACH);
  assert.deepEqual(plain(f.names()), [
    "EDAA",
    "ALFA",
    "BRAVO",
    "TAGIL",
    "OSPAK",
    "EDBB",
  ]);
  const page = f.page();
  const rows = page.split("\n").map((row) => row.trim().split(" ")[0]);
  assert.deepEqual(rows.slice(1, 8), [
    "EDAA",
    "ALFA",
    "BRAVO",
    "Approach",
    "TAGIL",
    "OSPAK",
    "EDBB",
  ]);
  assert.match(page, /Approach ILS 36/);
  // Estimates alone, and no altitude.
  assert.match(
    rowOf(page, "TAGIL"),
    /TAGIL Hold: time not counted \| 0\d\d \| 10 \| 10:09Z 9 min \| [\d.]+ \|/,
  );
  // To TAGIL with the wind from the west behind, from there into it.
  const { at } = f.t.live;
  const kt = (i) =>
    Math.round(
      ((at[i].nm - at[i - 1].nm) / (at[i].ete - at[i - 1].ete)) * 3600,
    );
  assert.deepEqual([kt(3), kt(4), kt(5)], [108, 92, 92]);
  assert.doesNotMatch(rowOf(page, "TAGIL"), /plan|4,500/);
  assert.match(
    rowOf(page, "EDBB"),
    new RegExp(" [\\d.]+ " + planned + " plan"),
  );
  assert.match(
    page,
    /Avionics' flight plan 43 NM SkyDemon's plan 36 NM · 22 min · 2\.9 L/,
  );
  // At the runway, as the avionics have it.
  assert.equal(log.route.points[5].lat, 50.59);
  assert.match(f.next(), /Next BRAVO/);
  assert.match(f.next(), /plan 4,500 ft/);
  assert.match(f.next(), /EDBB 25 NM \| \d+ min · 10:\d\dZ/);
  // The name late, or none: the line all the same.
  f.plan(APPROACH.replace("ILS 36", ""));
  assert.match(f.page(), /\n Approach \| *\n/);
  assert.equal(f.t.log.route.id, log.route.id);
});

test("its line stays above the points still shown once its first is passed", () => {
  const f = flight().takeOff();
  f.plan(APPROACH.replace("r1~2", "r1~4"));
  const folded = textOf(
    f.E.routeHtml(f.t.log, f.t.live, null, null, false),
  ).split("\n");
  assert.match(folded[1], /4 points passed, TAGIL/);
  assert.match(folded[2], /Approach ILS 36/);
  assert.match(folded[3], /OSPAK/);
  const whole = textOf(f.E.routeHtml(f.t.log, f.t.live, null, null, true));
  assert.match(whole, /BRAVO.*\n Approach ILS 36 \| *\n TAGIL/);
});

test("proceduresOf reads the SID and the STAR the route plugin tells, and nothing odd", () => {
  const { proceduresOf } = app({});
  const read = (text) => plain(proceduresOf(text));
  // Those SimBrief planned alone have more, see planned-way.test.js.
  const loaded = { planned: "", gps: "", from: "" };
  const sid = {
    kind: "SID",
    at: 1,
    end: 2,
    name: "LAVAA5",
    fix: "BBBBB",
    runway: "10R",
    ...loaded,
  };
  const star = {
    kind: "STAR",
    at: 4,
    end: 4,
    name: "",
    fix: "",
    runway: "",
    ...loaded,
  };
  assert.deepEqual(read("r1~1_2_LAVAA5_BBBBB_10R~4_4___"), {
    route: "r1",
    loaded: [sid, star],
    limits: [],
  });
  // The approach behind them is left unread, as an older EFB app does.
  const behind = "~~nf_50.0000_8.0000_____________EDBB_26_ILS 26";
  assert.deepEqual(read("r1~1_2_LAVAA5_BBBBB_10R~4_4___" + behind), {
    route: "r1",
    loaded: [sid, star],
    limits: [],
  });
  assert.deepEqual(read("r1~~4_4___").loaded, [star]);
  assert.deepEqual(read("r1~1_2_LAVAA5_BBBBB_10R~").loaded, [sid]);
  for (const [behind, more] of [
    ["_p", { planned: "p" }],
    ["_x", { planned: "x" }],
    ["_pXX148", { planned: "p", gps: "XX148" }],
    ["_pXX148_RW10L", { planned: "p", gps: "XX148", from: "RW10L" }],
  ]) {
    assert.deepEqual(read("r1~1_2_LAVAA5_BBBBB_10R" + behind + "~").loaded, [
      Object.assign({}, sid, more),
    ]);
  }
  for (const odd of [
    "",
    "r1",
    "r1~~",
    "r1~0_2_LAVAA5_BBBBB_10R~",
    "r1~1_2_LAVAA5_BBBBB~x_4___",
    "r1~1_2_LAVAA5_BB BB_10R~",
    "r1~1_2_LAVAA5_BBBBB_10R_y~",
    "r1~1_2_LAVAA5_BBBBB_10R_pXX 48~",
    "r1~1_2_LAVAA5_BBBBB_10R_pXX148_RW10L_~",
  ]) {
    assert.deepEqual(read(odd).loaded, [], odd);
  }
});

test("a SID and a STAR: a line above the points of each, until its last is folded", () => {
  const f = flight().takeOff();
  const plan = (to, procedures) =>
    f.plan(
      "r1~" +
        to +
        "~~5_ILS 36~0~.KILOA_50.1000_10.0000~1-2~.LIMAB_50.5000_10.0000~3_50.5900_10.0000",
      procedures,
    );
  const PROCEDURES = "r1~1_2_COLA1A_ALFA_36~3_4_VOLA2B_BRAVO_36";
  // The first words of the rows between the headings and the totals.
  const rows = (unfolded) =>
    textOf(f.E.routeHtml(f.t.log, f.t.live, null, null, unfolded))
      .split("\n")
      .slice(1, -2)
      .map((row) => /^[ |]*(\d point|\w+)/.exec(row)[1]);
  const { log } = plan(1, PROCEDURES);
  const page = f.page();
  assert.match(page, /\n SID COLA1A to ALFA · runway 36 \| *\n KILOA/);
  assert.match(page, /\n STAR VOLA2B via BRAVO · runway 36 \| *\n BRAVO/);
  const all = "EDAA,SID,KILOA,ALFA,STAR,BRAVO,LIMAB,Approach,EDBB".split(",");
  assert.deepEqual(rows(false), all);
  for (const [to, ...folded] of [
    [2, "2 point", ...all.slice(1, 2), ...all.slice(3)],
    [3, "3 point", ...all.slice(4)],
    [4, "4 point", "STAR", ...all.slice(6)],
    [5, "5 point", "Approach", "EDBB"],
  ]) {
    plan(to, PROCEDURES);
    assert.deepEqual(rows(false), folded);
    // Unfolded all are there, as in the log over.
    assert.deepEqual(rows(true).slice(1), all);
    assert.deepEqual(rows(null), all);
  }
  // Named later, or no longer: the same rows, those opened stay open.
  plan(1, "r1~1_2___~3_4___");
  assert.match(f.page(), /\n SID \| *\n KILOA/);
  assert.equal(f.t.log.route.id, log.route.id);
  // Neither of another route, nor past the log's end.
  for (const none of [PROCEDURES.replace("r1", "r2"), "r1~~9_9_X1_Y_", ""]) {
    plan(1, none);
    assert.doesNotMatch(f.page(), /SID|STAR/);
  }
});

test("proceduresOf reads the limits behind them, and nothing odd", () => {
  const { proceduresOf } = app({});
  const read = (text) => plain(proceduresOf(text));
  const level = (ft, flightLevel = false) => ({ ft, flightLevel });
  const at = (over, under, kind, kt) => ({
    over,
    under,
    speed: kind ? { kind, kt } : null,
  });
  const { route, loaded, limits } = read(
    "r1~1_2_LAVAA5_BBBBB_10R~~1a300_2o500ku250_4bF120-900_10uF100ka210_5ko160",
  );
  assert.equal(route, "r1");
  assert.equal(loaded.length, 1);
  assert.deepEqual(limits[1], at(level(3000), level(3000)));
  assert.deepEqual(limits[2], at(level(5000), null, "u", 250));
  assert.deepEqual(limits[4], at(level(9000), level(12000, true)));
  assert.deepEqual(limits[5], at(null, null, "o", 160));
  assert.deepEqual(limits[10], at(null, level(10000, true), "a", 210));
  assert.equal(limits.filter(Boolean).length, 5);
  // Without a SID and a STAR, of an approach alone.
  assert.deepEqual(read("r1~~~3a200").limits[3], at(level(2000), level(2000)));
  // An odd one costs no other.
  for (const odd of [
    "1",
    "a300",
    "1x300",
    "1a",
    "1a300-200",
    "1b300",
    "1b300-",
    "1a-300",
    "1aNaN",
    "1a300k250",
    "1a300kb250",
    "1a300ku",
    "1a300ku250x",
    "1000a300",
    "<b>",
    "",
  ]) {
    const all = read("r1~~~" + odd + "_2a300").limits;
    assert.deepEqual(all.filter(Boolean), [at(level(3000), level(3000))], odd);
  }
  assert.deepEqual(read("r1~~~").limits, []);
});

test("the limits: with a chart's lines where no altitude is planned, else in words", () => {
  const f = flight().takeOff();
  const plan = (limits) =>
    f.plan(
      "r1~1~~5_ILS 36~0~.KILOA_50.1000_10.0000~1-2~.LIMAB_50.5000_10.0000_h~3_50.5900_10.0000",
      "r1~1_2_COLA1A_ALFA_36~3_4_VOLA2B_BRAVO_36" + limits,
    );
  const html = (open) =>
    f.E.routeHtml(f.t.log, f.t.live, open).replace(/\u00a0/g, " ");
  const cell = (at) =>
    html()
      .split('data-point="' + at + '"')[1]
      .split("<td")[2]
      .replace(/<\/td>$/, "");
  plan("");
  const bare = f.page();
  const empty = cell(1);
  assert.doesNotMatch(html(), /sdc-limit|aria-label/);

  const line = (cls, text) =>
    '<div class="sdc-limit"><span class="' +
    cls +
    '">' +
    text +
    "</span></div>";
  const speed = (text) => '<div class="sdc-pos">' + text + "</div>";
  for (const [limit, words, lines] of [
    ["o500", "At or above 5,000 ft", line("sdc-floor", "5,000")],
    ["u400", "At or below 4,000 ft", line("sdc-ceiling", "4,000")],
    ["a300", "At 3,000 ft", line("sdc-ceiling sdc-floor", "3,000")],
    [
      "bF120-900ku250",
      "Between 9,000 ft and FL120, 250 kt or less",
      line("sdc-ceiling", "FL120") +
        line("sdc-floor", "9,000") +
        speed("250 kt"),
    ],
    [
      "aF100ka210",
      "At FL100, at 210 kt",
      line("sdc-ceiling sdc-floor", "FL100") + speed("210 kt"),
    ],
    ["ko160", "160 kt or more", speed("min 160 kt")],
  ]) {
    plan("~1" + limit + "_4" + limit);
    for (const at of [1, 4]) {
      assert.equal(
        cell(at),
        ' class="sdc-limits" aria-label="' + words + '">' + lines,
        limit,
      );
    }
    // Not below the point too, whose words stay clear of the column.
    assert.match(html(), /<td class="sdc-to sdc-beside">KILOA<\/td>/);
    // In words once tapped open, before all else known of the point.
    const said = textOf(html(4)).split("\n");
    const more = said[said.findIndex((row) => /^ *LIMAB/.test(row)) + 1];
    assert.ok(
      more.trim().startsWith(words.replace(", ", " · ") + " · TAS"),
      more,
    );
  }

  // Where an altitude is planned, that stays, the limit is below the point.
  plan("~2o400ku250_3b500-300_0a100");
  assert.match(
    rowOf(f.page(), "ALFA"),
    /^ *ALFA At or above 4,000 ft · 250 kt or less \| 4,500 \|/,
  );
  assert.match(
    rowOf(f.page(), "BRAVO"),
    /^ *BRAVO Between 3,000 ft and 5,000 ft \| 4,500 \|/,
  );
  assert.doesNotMatch(html(), /sdc-limit|sdc-beside/);
  assert.equal((html(2).match(/At or above/g) || []).length, 1);
  // Neither of another route, nor of a point past the log's.
  f.plan(f.text, "r2~~~1o500");
  assert.doesNotMatch(html(), /aria-label/);
  plan("~40o500");
  assert.equal(f.page(), bare);
  assert.equal(cell(1), empty);
});

test("the parts of the flight: their class on each row, none on a route's without", () => {
  const f = flight().takeOff();
  const classes = (unfolded) =>
    Array.from(
      f.E.routeHtml(f.t.log || f.d, f.t.live, null, null, unfolded).matchAll(
        /<tr class="(sdc-(?:leg|procedure)[^"]*)"/g,
      ),
      ([, cls]) => cls.replace(/sdc-/g, ""),
    );
  assert.deepEqual(classes(), ["leg", "leg active", "leg", "leg"]);
  assert.deepEqual(plain(f.E.partsOf(f.d)), ["", "", "", ""]);
  const plan = (to) =>
    f.plan(
      "r1~" +
        to +
        "~~4_ILS 36~0~.KILOA_50.1000_10.0000~1-2~.LIMAB_50.5000_10.0000~3_50.5900_10.0000",
      "r1~1_1_COLA1A_ALFA_36~3_4_VOLA2B_BRAVO_36",
    );
  plan(1);
  // LIMAB, where the STAR ends and the approach begins, is that's.
  assert.deepEqual(plain(f.E.partsOf(f.t.log)), [
    "",
    "sid",
    "",
    "star",
    "approach",
    "approach",
  ]);
  assert.deepEqual(classes(), [
    "leg",
    "procedure sid",
    "leg sid active",
    "leg",
    "procedure star",
    "leg star",
    "procedure approach",
    "leg approach",
    "leg approach",
  ]);
  plan(4);
  // On the STAR still, whose last point it is.
  assert.deepEqual(classes(false), [
    "procedure star",
    "procedure approach",
    "leg approach active",
    "leg approach",
  ]);
  assert.deepEqual(classes(true).slice(0, 3), [
    "leg passed",
    "procedure sid",
    "leg sid passed",
  ]);
});

test("the times to go: to the next point with seconds, as its card, which run on evenly as the list takes over; to the others in whole minutes, as hours from an hour on", () => {
  const f = flight().takeOff();
  // The time to go of the point flown to, in seconds, the same in both.
  const next = () => {
    const [text] = /\d+:\d\d min(?= to go)/.exec(f.next());
    const row = rowOf(f.page(), f.flownTo());
    assert.ok(row.includes("Z " + text + " |"), text + " in " + row);
    const [min, sec] = text.split(" ")[0].split(":");
    return Number(min) * 60 + Number(sec);
  };
  // Due north, each second, in gusts of some knots.
  let lat = f.values["PLANE LATITUDE"];
  let was = 0;
  const fly = (text, seconds) => {
    f.text = text;
    for (let s = 0; s < seconds; s++) {
      const gs = 100 + 3 * Math.sin(lat * 5000);
      f.values["GROUND VELOCITY"] = gs;
      f.at((lat += gs / 3600 / 60));
      const now = next();
      if (was > 0) {
        assert.ok(was - now >= 0 && was - now <= 2, was + " to " + now);
      }
      was = now;
    }
  };
  fly("", 30);
  // The same next point, on from SkyDemon's log to the avionics' and back.
  const far = "r1~1~~3_~0-2~.TAGIL_50.5000_10.2000_h~.FARAW_52.5000_10.2000~3";
  fly(far, 60);
  assert.equal(f.flownTo(), "ALFA");
  const page = f.page();
  assert.match(rowOf(page, "TAGIL"), /\d\dZ 1\d min \|/);
  assert.match(rowOf(page, "FARAW"), /\d\dZ 1 h 3\d min \|/);
  assert.match(rowOf(page, "EDBB"), /\d\dZ 2 h \d\d min \|/);
  fly("", 30);
  assert.equal(f.t.log, null);
  // By a Direct-To to one of the avionics' own: right at once, at 103 kt,
  // as that is a little with the wind.
  f.plan(far.replace("r1~1~~", "r1~3~d~"));
  assert.equal(f.flownTo(), "TAGIL");
  const nm = f.t.live.at[3].nm;
  assert.ok(Math.abs(next() / ((nm / 103) * 3600) - 1) < 0.01, f.next());
});

test("points added, removed and in another order", () => {
  const f = flight().takeOff();
  const today = f.page();
  f.plan("r1~1~~~0~2~.KRESO_50.5000_10.2000~3");
  let page = f.page();
  assert.equal(rowOf(page, "ALFA"), "");
  assert.match(rowOf(page, "KRESO"), /10:\d\dZ/);
  const planOf = (of, name) =>
    (rowOf(of, name).match(/[\d.]+ plan/) || [""])[0];
  assert.notEqual(planOf(page, "BRAVO"), "");
  assert.equal(planOf(page, "BRAVO"), planOf(today, "BRAVO"));
  // BRAVO now comes before ALFA, after which it was planned.
  f.plan("r1~1~~~0~2~1~3");
  page = f.page();
  assert.equal(planOf(page, "BRAVO"), "");
  assert.equal(planOf(page, "ALFA"), planOf(today, "ALFA"));
  assert.equal(planOf(page, "EDBB"), planOf(today, "EDBB"));
});

test("a climb is planned where SkyDemon has it, also with a point added on its leg, from and to the elevations of the route's own ends", () => {
  const performance = {
    climbFpm: 500,
    climbKias: 60,
    climbBurn: 12,
    descentFpm: 500,
    descentKias: 90,
    descentBurn: 5,
  };
  const fields = {
    fromFt: 1200,
    toFt: 1400,
    fromKnown: true,
    toKnown: true,
  };
  const minutes = (legs) => legs.legs.map((l) => (l.sec / 60).toFixed(1));
  // Up to 4,500 ft before BRAVO's leg, or from its start on.
  for (const [levelAtEnd, toAlfa] of [
    [false, "9.6"],
    [true, "8.2"],
  ]) {
    const points = NORTH.slice();
    points[1] = point("ALFA", 50.2, { levelFt: 2500 });
    points[2] = point("BRAVO", 50.4, { levelAtEnd });
    const f = flight(points, { performance, fields }).takeOff();
    const planned = minutes(f.d.legs);
    assert.equal(planned[0], toAlfa);
    f.plan("r1~1~~~0~1~.KRESO_50.3000_10.0000~2~3");
    const { legs } = f.t.log;
    assert.deepEqual([legs.fromFt, legs.toFt], [1200, 1400]);
    assert.deepEqual([legs.fromKnown, legs.toKnown], [true, true]);
    assert.equal(minutes(legs)[0], toAlfa);
    assert.ok(Math.abs(legs.sec - f.d.legs.sec) < 1, String(legs.sec));
    // Another airport's elevation isn't known, so the estimate there is
    // the same whatever the destination's.
    const elsewhere = "r1~1~~3_~0-2~.EDZZ_50.6500_10.1000";
    f.plan(elsewhere);
    const { fromFt, toFt, fromKnown, toKnown } = f.t.log.legs;
    assert.deepEqual([fromFt, toFt], [1200, 0]);
    assert.deepEqual([fromKnown, toKnown], [true, false]);
    const low = { performance, fields: { fromFt: 1200, toFt: 0 } };
    const other = flight(points, low).takeOff();
    other.plan("r1~1~~~0~1~.KRESO_50.3000_10.0000~2~3");
    other.plan(elsewhere);
    assert.equal(f.t.live.at[3].ete, other.t.live.at[3].ete);
  }
});

test("an approach at another airport: the log ends there, without a plan", () => {
  const f = flight().takeOff();
  f.plan("r1~1~~3_~0-2~.OSPAK_50.5500_10.1000~.EDZZ_50.6500_10.1000");
  assert.match(f.next(), /\| EDZZ 39 NM \|/);
  assert.doesNotMatch(f.next(), /left [+\u2212]/);
  assert.equal(rowOf(f.page(), "EDBB"), "");
});

test("the alternate is counted on from where the log ends, and gone where that is it", () => {
  const f = flight();
  f.d.route.alternate = { code: "EDZZ", lat: 50.65, lon: 10.1, levelFt: 0 };
  f.takeOff();
  assert.match(f.next(), /Alternate EDZZ · 4\.8 NM on · \d+\.\d L left there/);
  f.plan("r1~1~~3_~0-2~.EDYY_50.4500_10.1000");
  assert.match(f.next(), /Alternate EDZZ · 12 NM on · \d+\.\d L left there/);
  f.plan("r1~1~d~~0~.EDZZ_50.6500_10.1000");
  assert.doesNotMatch(f.next(), /Alternate/);
});

test("the alternate is there from the taxi on, also on a route without a point between", () => {
  for (const points of [NORTH, [NORTH[0], NORTH[3]]]) {
    const f = flight(points);
    f.d.route.alternate = { code: "EDZZ", lat: 50.65, lon: 10.1, levelFt: 0 };
    for (const kt of [5, 100]) {
      f.values["GROUND VELOCITY"] = kt;
      f.tick();
      assert.match(
        f.next(),
        /Alternate EDZZ · 4\.8 NM on /,
        points.length + ":" + kt,
      );
    }
  }
});

test("a Direct-To on the route: from the aircraft, the points left out untimed", () => {
  const f = flight().takeOff();
  f.at(50.05, 9.8);
  const { live } = f.plan("r1~2~d~~0-3");
  assert.equal(f.flownTo(), "BRAVO");
  assert.equal(live.passed[1], null);
  // To the north-east against a wind from the west, not due north as the leg
  // from ALFA.
  assert.ok(live.heading.deg > 10 && live.heading.deg < 20, live.heading.deg);
  // The points are still the route's.
  assert.match(f.page(), /Total 36 NM/);
  // The same way, but no Direct-To.
  assert.ok(f.plan("r1~2~~~0-3").live.heading.deg > 340);
});

test("vectors: neither a track nor a heading, the distance in a straight line", () => {
  const f = flight().takeOff();
  f.at(50.3);
  const text = "r1~3~~3_ILS 36~0-2~.OSPAK_50.5000_10.0000_v~3_50.5900_10.0100";
  assert.equal(f.plan(text).live.heading, null);
  assert.match(f.next(), /Next OSPAK \| *12 NM \| 7:12 min to go \|/);
  assert.doesNotMatch(f.next(), /HDG|TRK/);
  assert.match(
    rowOf(f.page(), "OSPAK"),
    /Vectors: counted as a straight line \| 10:\d\dZ/,
  );
  // With a Direct-To there, the pilot steers.
  f.plan(text.replace("~3~~", "~3~d~"));
  assert.match(f.next(), /HDG/);
});

test("the procedure turn's mark", () => {
  const f = flight().takeOff();
  f.plan("r1~1~~~0-1~2_t~3");
  assert.match(rowOf(f.page(), "BRAVO"), /Procedure turn: time not counted/);
});

test("each point's time, SkyDemon's by the tracker, the others as nearest", () => {
  const f = flight().takeOff();
  f.plan("r1~1~~~0~.KRESO_50.1000_10.0000~1-3");
  const times = [];
  for (let lat = 50; lat < 50.3; lat += 0.01) {
    f.at(lat);
    times.push([f.values["E:ZULU TIME"], lat]);
    if (lat > 50.12 && lat < 50.13) {
      f.plan("r1~2~~~0~.KRESO_50.1000_10.0000~1-3");
    }
  }
  const { live } = f.plan("r1~3~~~0~.KRESO_50.1000_10.0000~1-3");
  assert.doesNotMatch(rowOf(f.page(), "KRESO"), /4,500/);
  const [atd, kreso, alfa, ...rest] = live.passed;
  const near = (lat) => times.find((t) => Math.abs(t[1] - lat) < 0.005)[0];
  assert.ok(atd > START && atd < START + 100);
  assert.equal(kreso, near(50.1));
  assert.equal(alfa, near(50.2));
  assert.deepEqual(plain(rest), [null, null]);
  // The clock set: it moves with it.
  f.values["E:ZULU TIME"] += 3600;
  assert.equal(f.tick().live.passed[1], kreso + 3600);
  // A leg back, e.g. for a second approach: no longer passed.
  assert.deepEqual(
    plain(f.plan("r1~1~~~0~.KRESO_50.1000_10.0000~1-3").live.passed.slice(1)),
    [null, null, null, null],
  );
  // On from there without it, it stays without a time, as does the same
  // point in another route.
  assert.equal(
    f.plan("r1~2~~~0~.KRESO_50.1000_10.0000~1-3").live.passed[1],
    null,
  );
  f.plan("r1~1~~~0~.KRESO_50.1000_10.0000~1-3");
  f.at(50.1);
  f.at(50.15);
  assert.notEqual(
    f.plan("r1~2~~~0~.KRESO_50.1000_10.0000~1-3").live.passed[1],
    null,
  );
  f.d = Object.assign({}, f.d, {
    route: Object.assign({}, f.d.route, { id: "r2" }),
  });
  assert.equal(
    f.plan("r2~2~~~0~.KRESO_50.1000_10.0000~1-3").live.passed[1],
    null,
  );
});

test("out and back: the point come to again keeps its own time", () => {
  const f = flight([
    NORTH[0],
    point("ALFA", 50.2),
    point("BRAVO", 50.4),
    point("ALFA", 50.2),
    NORTH[0],
  ]).takeOff();
  const to = (n) => f.plan("r1~" + n + "~~~0-1~.KRESO_50.3000_10.0000~2-4");
  to(1);
  f.at(50.2);
  const out = f.values["E:ZULU TIME"];
  f.at(50.25);
  to(2);
  f.at(50.3);
  to(3);
  f.at(50.4);
  to(4);
  assert.equal(f.t.live.passed[1], out);
  assert.equal(f.t.live.passed[4], null);
});

test("on the ground before the takeoff: the list, its first leg flown", () => {
  const f = flight();
  f.values["ENG COMBUSTION:1"] = 0;
  f.values["GENERAL ENG COMBUSTION:1"] = 0;
  f.values["ENG FUEL FLOW GPH:1"] = 0;
  let t = f.plan("r1~3~~~0~2~.KRESO_50.5000_10.2000~3");
  // Without the live log yet: when each is passed after the takeoff.
  assert.equal(t.live, null);
  assert.match(rowOf(f.page(), "KRESO"), /\| \+20 min \|/);
  assert.match(rowOf(f.page(), "KRESO"), /^ KRESO \| +0\d\d \| 10 /);
  f.values["ENG COMBUSTION:1"] = 1;
  f.values["GENERAL ENG COMBUSTION:1"] = 1;
  t = f.tick();
  assert.equal(t.live.legIndex, 1);
});

test("the fuel warning is of the log shown", () => {
  // Enough for 36 NM and the reserve, not for 200.
  const f = flight(NORTH, { fuel: 10 }).takeOff();
  assert.equal(f.t.live.low, "");
  f.plan("r1~1~~~0~.KRESO_50.1000_10.0000~1-2~.FARAW_52.5000_10.0000~3");
  for (let i = 0; i < 120; i++) {
    f.tick();
  }
  assert.notEqual(f.t.live.low, "");
  assert.match(
    app({}).fuelAlert(f.shown(), f.t.live).text,
    /usable fuel left at EDBB$/,
  );
});

test("a Direct-To off the route flown over and left: SkyDemon's log until the avionics fly elsewhere", () => {
  const f = flight().takeOff();
  const off = "r1~2~o~~0-1~.OFFRT_50.2000_10.3000~2-3";
  f.plan(off);
  assert.equal(f.flownTo(), "OFFRT");
  f.at(50.2, 10.29);
  f.at(50.2, 10.33);
  assert.equal(f.flownTo(), "OFFRT");
  f.at(50.25, 10.33);
  assert.equal(f.t.log, null);
  assert.equal(f.t.live.routeId, "r1");
  f.at(50.2, 10.3);
  assert.equal(f.t.log, null);
  // To another, and by a Direct-To the avionics go on after.
  f.plan("r1~2~~~0-1~.OFFRT_50.2000_10.3000~2-3");
  f.plan("r1~3~~~0-1~.OFFRT_50.2000_10.3000~2-3");
  assert.equal(f.flownTo(), "BRAVO");
  // An airport ends the log, and stays.
  f.plan("r1~2~o~~0-1~.EDZZ_50.2000_10.3000");
  f.at(50.2, 10.3);
  f.at(50.3, 10.3);
  assert.equal(f.flownTo(), "EDZZ");
});

test("one given just past its point is flown on to, however far the aircraft goes before it turns back", () => {
  const f = flight().takeOff();
  f.at(50.3);
  f.plan("r1~2~o~~0-1~.OFFRT_50.2800_10.0000~2-3");
  f.at(50.299);
  f.at(50.35);
  assert.equal(f.flownTo(), "OFFRT");
  f.at(50.28);
  assert.equal(f.flownTo(), "OFFRT");
  // Flown over and left then.
  f.at(50.35);
  assert.equal(f.t.log, null);
});

test("landed at the end, the log stays as it is, its last time the landing", () => {
  const f = flight().takeOff();
  f.plan(APPROACH);
  f.at(50.5, 10.2);
  f.at(50.55, 10.1);
  f.at(50.59, 10.01);
  f.plan(APPROACH.replace("r1~2", "r1~5"));
  f.land();
  const landing = f.tracker.times.landing;
  assert.equal(typeof landing, "number");
  assert.equal(f.t.live.passed[5], landing);
  const page = f.page();
  // Whatever the avionics have then, e.g. emptied with their power.
  for (const text of ["", "r1~1~~~0~2"]) {
    f.plan(text);
    assert.equal(f.t.live.passed.length, 6);
    assert.equal(rowOf(f.page(), "EDBB"), rowOf(page, "EDBB"));
  }
  // But for the sim's clock set, with which its times move.
  const { passed } = f.t.live;
  f.values["E:ZULU TIME"] += 3 * 3600;
  f.tick();
  assert.equal(f.tracker.times.landing, landing + 3 * 3600);
  assert.deepEqual(
    plain(f.t.live.passed),
    plain(passed).map((at) => at && at + 3 * 3600),
  );
});

test("nor does a flight plan changed after the landing change SkyDemon's log", () => {
  const f = flight().takeOff();
  f.at(50.2);
  f.at(50.4);
  f.at(50.5);
  f.at(50.6);
  f.land();
  assert.equal(f.plan("r1~1~~~0~2").log, null);
});

test("landed where the log ends: over once the aircraft was away from there", () => {
  const round = [NORTH[0], point("ALFA", 50.2), NORTH[0]];
  const text = "r1~2~~~0-1~.KRESO_50.1000_10.2000~2";
  for (const away of [false, true]) {
    const f = flight(round).takeOff();
    f.plan(text);
    if (away) {
      f.at(50.2);
      f.at(50.01);
    }
    f.land();
    assert.equal(typeof f.t.live.passed[3], away ? "number" : "object");
    // On the ground again, on to the next: the log flown stays.
    f.plan("r1~1~~~0-1~2");
    assert.equal(f.t.live.passed.length, away ? 4 : 3);
  }
});

test("landed elsewhere, the destination has no time", () => {
  const f = flight().takeOff();
  f.plan("r1~1~~~0~3");
  f.at(50.2, 10.5);
  f.land();
  assert.deepEqual(plain(f.t.live.passed.slice(1)), [null]);
});

test("the comparison's tracker is the same with the log as without", () => {
  const fly = (text) => {
    const f = flight().takeOff();
    f.text = text;
    for (let lat = 50; lat < 50.6; lat += 0.02) {
      f.at(lat);
    }
    f.land();
    return plain([
      f.tracker.passed,
      f.tracker.legIndex,
      f.tracker.routeId,
      f.tracker.times,
    ]);
  };
  assert.deepEqual(fly(APPROACH), fly(""));
});

test("the log's details stay the same ones while its points do", () => {
  const f = flight().takeOff();
  const { log } = f.plan(APPROACH);
  assert.equal(f.plan(APPROACH.replace("r1~2", "r1~3")).log, log);
  // Names that came late are taken.
  f.d = Object.assign({}, f.d);
  assert.notEqual(f.tick().log, log);
  assert.equal(f.t.log.route.id, log.route.id);
});

// NORTH, its last leg at the cruise altitude too, as SkyDemon has it.
const LEVEL = [...NORTH.slice(0, 3), point("EDBB", 50.6, { aerodrome: true })];
// Its approach: vectors to the final approach fix OSPAK, 6 NM short of the
// runway, flown to.
const VECTORED =
  "r1~3~~2_ILS 36~0-1~.TAGIL_50.4000_10.1000~.OSPAK_50.5000_10.0000_v~3_50.6000_10.0000";

/** Flies f straight to each of points, { lat, lon }, in turn, at 120 kt. */
function flies(f, ...points) {
  const k = Math.cos((50.5 * Math.PI) / 180);
  for (const [lat, lon] of points) {
    const from = f.where || [f.values["PLANE LATITUDE"], 10];
    const [north, east] = [(lat - from[0]) * 60, (lon - from[1]) * 60 * k];
    const steps = Math.ceil(Math.hypot(north, east) * 30);
    f.values["GPS GROUND TRUE TRACK"] =
      ((Math.atan2(east, north) * 180) / Math.PI + 360) % 360;
    for (let s = 1; s <= steps; s++) {
      f.at(
        from[0] + ((lat - from[0]) * s) / steps,
        from[1] + ((lon - from[1]) * s) / steps,
      );
    }
    f.where = [lat, lon];
  }
  return f;
}

test("suspended over the final approach fix, the log goes on to the destination by itself", () => {
  const f = flight(LEVEL).takeOff();
  f.plan(VECTORED);
  flies(f, [50.45, 9.95], [50.47, 10], [50.499, 10]);
  assert.equal(f.flownTo(), "OSPAK");
  flies(f, [50.52, 10]);
  assert.equal(f.flownTo(), "EDBB");
  assert.match(f.next(), /Next EDBB/);
  assert.match(f.next(), /\| 4\.8 NM \|/);
  assert.match(rowOf(f.page(), "OSPAK"), /\| 10:\d\dZ \|/);
  // SkyDemon's cruise altitude is none on final, its fuel is.
  assert.doesNotMatch(f.next(), /plan 4,500/);
  assert.match(f.next(), / L left \+95\.0 \|/);
  assert.doesNotMatch(rowOf(f.page(), "EDBB"), /4,500/);
  flies(f, [50.599, 10]);
  f.land();
  assert.equal(f.t.live.passed[4], f.tracker.times.landing);
});

test("it goes on point by point, each with its time, and tells how far the destination is", () => {
  const f = flight(LEVEL).takeOff();
  // Still at the initial fix, by no vectors.
  f.plan(VECTORED.replace("r1~3", "r1~2").replace("10.1000", "10.0000"));
  const times = [];
  for (const [name, lat] of [
    ["TAGIL", 50.4],
    ["OSPAK", 50.5],
  ]) {
    flies(f, [lat - 0.001, 10]);
    assert.equal(f.flownTo(), name);
    flies(f, [lat, 10]);
    times.push(f.values["E:ZULU TIME"]);
    // Not before the avionics had the time to go on themselves.
    flies(f, [lat + 0.008, 10]);
    assert.equal(f.flownTo(), name);
    flies(f, [lat + 0.009, 10]);
    assert.notEqual(f.flownTo(), name);
  }
  assert.equal(f.flownTo(), "EDBB");
  const { at, passed } = f.t.live;
  assert.deepEqual(plain(passed.slice(2)), [...times, null]);
  assert.deepEqual(plain(at.slice(0, 4)), [null, null, null, null]);
  assert.ok(Math.abs(at[4].nm - 5.46) < 0.05, at[4].nm);
  // Past it on their own, the avionics say the same.
  f.plan(VECTORED.replace("r1~3", "r1~4"));
  assert.equal(f.flownTo(), "EDBB");
  assert.deepEqual(plain(f.t.live.passed.slice(2)), [...times, null]);
});

test("joined inside the final approach fix, it goes on too, the fix without a time", () => {
  // From the west onto final 3 NM short of the runway, the leg to the fix
  // counted from a point north of it: vectors fly none.
  const f = flight(LEVEL).takeOff();
  f.plan(VECTORED.replace("50.4000_10.1000", "50.7000_10.1000"));
  flies(f, [50.54, 9.9], [50.55, 9.999]);
  assert.equal(f.flownTo(), "OSPAK");
  flies(f, [50.56, 10]);
  assert.equal(f.flownTo(), "EDBB");
  assert.equal(f.t.live.passed[3], null);
  assert.equal(
    (rowOf(f.page(), "OSPAK").match(/\d\d:\d\dZ/) || [])[0],
    undefined,
  );
});

test("not vectored, it joins a leg after the fix as SkyDemon's route does, 3 NM along it", () => {
  // Onto final 4 and 6 NM inside OSPAK, never near it, the leg to it from
  // the north and along final.
  for (const [tagil, lat] of [
    ["50.7000_10.1000", 50.4667],
    ["50.3000_10.0000", 50.5],
  ]) {
    const f = flight(LEVEL).takeOff();
    f.plan(
      VECTORED.replace("50.4000_10.1000", tagil)
        .replace("50.5000", "50.4000")
        .replace("_v", ""),
    );
    flies(f, [50.46, 9.9], [lat, 9.999], [lat + 0.045, 10]);
    assert.equal(f.flownTo(), "OSPAK", tagil);
    flies(f, [lat + 0.055, 10]);
    assert.equal(f.flownTo(), "EDBB", tagil);
    assert.equal(f.t.live.passed[3], null);
  }
  // But past TAGIL 1 NM beside it, on the leg after it again: 0.5 NM.
  const past = flight(LEVEL).takeOff();
  past.plan(VECTORED.replace("r1~3", "r1~2").replace("10.1000", "10.0000"));
  flies(past, [50.39, 10.026], [50.405, 10.026], [50.425, 10]);
  assert.equal(past.flownTo(), "TAGIL");
  flies(past, [50.427, 10]);
  assert.equal(past.flownTo(), "OSPAK");
  assert.equal(typeof past.t.live.passed[2], "number");
  // The leg to KRESO comes from the west, and final is flown some metres
  // short of its end.
  const beside = flight(LEVEL).takeOff();
  beside.plan(
    "r1~2~~1_ILS 36~0~.TAGIL_50.4333_9.8000~.KRESO_50.4333_10.0000~.OSPAK_50.5000_10.0000~3_50.6000_10.0000",
  );
  flies(beside, [50.43, 9.9], [50.48, 9.93], [50.4833, 9.9995]);
  flies(beside, [50.57, 9.9995]);
  assert.equal(beside.flownTo(), "EDBB");
});

test("another flight plan after points it went on past: on from those still in it", () => {
  const f = flight(LEVEL).takeOff();
  const text = VECTORED.replace("r1~3", "r1~2").replace("10.1000", "10.0000");
  f.plan(text);
  flies(f, [50.52, 10]);
  assert.equal(f.flownTo(), "EDBB");
  // OSPAK replaced by a point farther on.
  f.plan(text.replace("OSPAK_50.5000", "KRESO_50.5500"));
  assert.equal(f.flownTo(), "KRESO");
  assert.equal(typeof f.t.live.passed[2], "number");
  flies(f, [50.56, 10]);
  assert.equal(f.flownTo(), "EDBB");
});

test("beside the leg it goes on once along it for 3 NM, not on a way across it", () => {
  const beside = flight(LEVEL).takeOff();
  beside.plan(VECTORED);
  flies(beside, [50.45, 10.02], [50.545, 10.02]);
  assert.equal(beside.flownTo(), "OSPAK");
  flies(beside, [50.555, 10.02]);
  assert.equal(beside.flownTo(), "EDBB");
  // Twice for less, off to the side in between.
  const twice = flight(LEVEL).takeOff();
  twice.plan(VECTORED);
  flies(twice, [50.45, 10.03], [50.52, 10.03], [50.52, 10.1], [50.55, 10.1]);
  flies(twice, [50.55, 10.03], [50.58, 10.03]);
  assert.equal(twice.flownTo(), "OSPAK");
  // Vectored: downwind, a base leg across final, and an orbit there.
  const across = flight(LEVEL).takeOff();
  across.plan(VECTORED);
  const orbit = [0, 1, 2, 3, 4].map((n) => [
    50.55 + 0.008 * Math.sin((n * Math.PI) / 2),
    10.04 + 0.012 * Math.cos((n * Math.PI) / 2),
  ]);
  flies(across, [50.3, 10.3], [50.65, 10.3], [50.65, 10.05], [50.56, 10.05]);
  flies(across, ...orbit, [50.55, 9.95]);
  flies(across, [50.52, 10.02], [50.49, 9.98], [50.49, 10]);
  assert.equal(across.flownTo(), "OSPAK");
  flies(across, [50.51, 10]);
  assert.equal(across.flownTo(), "EDBB");
});

test("where the avionics hold or turn, or a Direct-To ends, it doesn't", () => {
  for (const [text, name] of [
    [VECTORED.replace("_v", "_h"), "OSPAK"],
    [VECTORED.replace("_v", "_t"), "OSPAK"],
    [VECTORED.replace("r1~3~", "r1~3~o").replace("_v", ""), "OSPAK"],
    // The point past which it went on by itself comes before a hold.
    [
      VECTORED.replace("r1~3", "r1~2")
        .replace("10.1000", "10.0000")
        .replace("_v", "_h"),
      "OSPAK",
    ],
  ]) {
    const f = flight(LEVEL).takeOff();
    f.plan(text);
    flies(f, [50.52, 10]);
    assert.equal(f.flownTo(), name, text);
  }
  // After a Direct-To on the route the avionics go on, so it does, with the
  // heading of the leg then, not from the aircraft beside it.
  const [direct, not] = ["d", ""].map((how) => {
    const f = flight(LEVEL).takeOff();
    f.plan(VECTORED.replace("r1~3~", "r1~3~" + how));
    flies(f, [50.499, 10]);
    assert.equal(f.flownTo(), "OSPAK");
    flies(f, [50.52, 10], [50.55, 10.01]);
    assert.equal(f.flownTo(), "EDBB");
    return f.t.live.heading;
  });
  assert.deepEqual(plain(direct), plain(not));
});

test("the avionics' next point counts again as they fly to another, or to the same by a Direct-To", () => {
  const past = () => {
    const f = flight(LEVEL).takeOff();
    f.plan(VECTORED);
    flies(f, [50.56, 10]);
    assert.equal(f.flownTo(), "EDBB");
    return f;
  };
  for (const [text, name] of [
    // A leg activated again, and the same point by a Direct-To, behind.
    [VECTORED.replace("r1~3", "r1~2"), "TAGIL"],
    [VECTORED.replace("r1~3", "r1~1"), "ALFA"],
    [VECTORED.replace("r1~3~", "r1~3~d"), "OSPAK"],
    [VECTORED.replace("r1~3~", "r1~3~o"), "OSPAK"],
    // Others from there on, and the point it went on to the last one now.
    ["r1~2~~~0-1~.KRESO_50.7000_10.0000~3", "KRESO"],
    ["r1~3~~2_~0-1~.TAGIL_50.4000_10.1000~.OSPAK_50.5000_10.0000_v", "OSPAK"],
  ]) {
    const f = past();
    f.plan(text);
    assert.equal(f.flownTo(), name, text);
    assert.equal(f.t.live.passed[f.t.live.legIndex], null);
    // Also while the aircraft still flies along the leg after it.
    flies(f, [50.58, 10]);
    assert.equal(f.flownTo(), name, text);
  }
});

test("vectors to final activated on final, past the fix: it stays past it, with the time it was flown over", () => {
  // The avionics were at the runway, at the fix before, or at the airport
  // they put before the approach, or the log went past both by itself.
  const before = VECTORED.replace("r1~3", "r1~2");
  for (const [text, then] of [
    [VECTORED, VECTORED.replace("r1~3", "r1~4")],
    [before, before],
    [
      VECTORED.replace("r1~3", "r1~2")
        .replace("~2_ILS", "~3_ILS")
        .replace("0-1~", "0-1~.EDBB_50.6100_10.0000~"),
    ],
    [before.replace("10.1000", "10.0000")],
  ]) {
    for (const nm of [0.3, 1, 1.8]) {
      const f = flight(LEVEL).takeOff();
      f.plan(text);
      flies(f, [50.5, 10]);
      const over = f.values["E:ZULU TIME"];
      f.plan(then || text);
      flies(f, [50.5 + nm / 60, 10]);
      f.plan(VECTORED);
      assert.equal(f.flownTo(), "EDBB", text + " " + nm);
      assert.ok(Math.abs(f.t.live.passed[3] - over) <= 1, text + " " + nm);
      flies(f, [50.599, 10]);
      assert.equal(f.flownTo(), "EDBB");
    }
  }
  // Just short of the fix it is next, on final too.
  const short = flight(LEVEL).takeOff();
  short.plan(before);
  flies(short, [50.495, 10]);
  short.plan(VECTORED);
  assert.equal(short.flownTo(), "OSPAK");
  // Beside final as well, for 3 NM along it.
  const f = flight(LEVEL).takeOff();
  f.plan(VECTORED.replace("r1~3", "r1~4"));
  flies(f, [50.5, 10.02], [50.52, 10.02]);
  f.plan(VECTORED);
  flies(f, [50.565, 10.02]);
  assert.equal(f.flownTo(), "OSPAK");
  flies(f, [50.575, 10.02]);
  assert.equal(f.flownTo(), "EDBB");
});

test("the leg to a fix behind activated: it stays past one it went past by itself, else that is next for 3 NM", () => {
  const leg = VECTORED.replace("_v", "");
  const f = flight(LEVEL).takeOff();
  f.plan(leg.replace("r1~3", "r1~2").replace("10.1000", "10.0000"));
  flies(f, [50.54, 10]);
  assert.equal(f.flownTo(), "EDBB");
  const over = f.t.live.passed[3];
  f.plan(leg.replace("10.1000", "10.0000"));
  assert.equal(f.flownTo(), "EDBB");
  assert.equal(f.t.live.passed[3], over);
  // Turned back since, it is the one the avionics fly to.
  const back = flight(LEVEL).takeOff();
  back.plan(leg.replace("r1~3", "r1~2").replace("10.1000", "10.0000"));
  flies(back, [50.58, 10], [50.58, 10.06], [50.55, 10.06]);
  assert.equal(back.flownTo(), "EDBB");
  back.plan(leg.replace("10.1000", "10.0000"));
  assert.equal(back.flownTo(), "OSPAK");
  // Neither the avionics nor the log had gone past the fix.
  const on = flight(LEVEL).takeOff();
  on.plan(leg.replace("r1~3", "r1~2"));
  flies(on, [50.503, 10]);
  on.plan(leg);
  assert.equal(on.flownTo(), "OSPAK");
  flies(on, [50.515, 10]);
  assert.equal(on.flownTo(), "EDBB");
  // The avionics back from the next leg, or a Direct-To, also to a fix they
  // didn't fly to before: the pilot may turn back too. The fix has no time
  // then: the aircraft only flew away from it since.
  for (const [was, text] of [
    ["r1~4", leg],
    ["r1~2", leg.replace("r1~3~", "r1~3~d")],
  ]) {
    const again = flight(LEVEL).takeOff();
    again.plan(leg.replace("r1~3", was));
    flies(again, [50.505, 10]);
    again.plan(text);
    flies(again, [50.55, 10]);
    assert.equal(again.flownTo(), "OSPAK", text);
    flies(again, [50.56, 10]);
    assert.equal(again.flownTo(), "EDBB", text);
    assert.equal(again.t.live.passed[3], null, text);
  }
});

test("another approach: the fix is next again once the aircraft is before it, flown past again on final", () => {
  // Suspended all the time, broken off 1 and 3 NM short of the runway, and
  // vectors to final activated again past the runway.
  for (const [off, told] of [
    [50.583, false],
    [50.55, false],
    [50.61, true],
  ]) {
    const f = flight(LEVEL).takeOff();
    f.plan(VECTORED);
    flies(f, [50.59, 10]);
    const first = f.t.live.passed[3];
    assert.equal(typeof first, "number");
    flies(f, [off, 10]);
    if (told) {
      f.plan(VECTORED.replace("r1~3", "r1~4"));
      f.plan(VECTORED);
      assert.equal(f.flownTo(), "OSPAK");
    }
    flies(f, [off, 10.08], [50.51, 10.08]);
    assert.equal(f.flownTo(), told ? "OSPAK" : "EDBB");
    // Abeam the fix, on the way out.
    flies(f, [50.492, 10.08]);
    assert.equal(f.flownTo(), "OSPAK");
    assert.equal(f.t.live.passed[3], null);
    flies(f, [50.492, 10], [50.5, 10]);
    const over = f.values["E:ZULU TIME"];
    assert.equal(f.flownTo(), "OSPAK");
    flies(f, [50.51, 10]);
    assert.equal(f.flownTo(), "EDBB");
    assert.ok(Math.abs(f.t.live.passed[3] - over) <= 1);
  }
  // With a step-down fix, to which it had gone on.
  const f = flight(LEVEL).takeOff();
  f.plan(
    "r1~2~~2_RNAV~0-1~.OSPAK_50.5000_10.0000_v~.KRESO_50.5500_10.0000~3_50.6000_10.0000",
  );
  flies(f, [50.53, 10]);
  assert.equal(f.flownTo(), "KRESO");
  flies(f, [50.53, 10.08], [50.49, 10.08]);
  assert.equal(f.flownTo(), "OSPAK");
  // Joined inside the fix, beside final, farther from KRESO than before:
  // only the times of this approach count.
  flies(f, [50.535, 10.08], [50.54, 10.04], [50.55, 10.04]);
  const abeam = f.values["E:ZULU TIME"];
  flies(f, [50.593, 10.04]);
  assert.equal(f.flownTo(), "EDBB");
  assert.equal(f.t.live.passed[2], null);
  assert.ok(Math.abs(f.t.live.passed[3] - abeam) <= 1);
});

test("the approach activated again from a fix behind, then broken off: that is next once turned round", () => {
  // At the initial fix beside final, south-east of the final approach fix or
  // straight west of it, or by a Direct-To to it. Activated before and past
  // the final approach fix, which is flown over all the same: on to the
  // destination, flown to for a missed approach.
  for (const [how, tagil] of [
    ["", "50.4000_10.1000"],
    ["d", "50.4000_10.1000"],
    ["", "50.5000_9.9000"],
  ]) {
    for (const lat of [50.445, 50.47, 50.52]) {
      const f = flight(LEVEL).takeOff();
      const leg = VECTORED.replace("50.4000_10.1000", tagil).replace("_v", "");
      f.plan(leg);
      flies(f, [lat, 10]);
      f.plan(leg.replace("r1~3~", "r1~2~" + how));
      assert.equal(f.flownTo(), "TAGIL");
      flies(f, [50.59, 10]);
      assert.equal(f.flownTo(), "EDBB");
      flies(f, [50.61, 10], [50.615, 10.08]);
      assert.equal(f.flownTo(), "EDBB");
      for (const [to, lon] of [
        [50.59, 10.083],
        [50.5, 10.095],
        [50.42, 10.105],
      ]) {
        flies(f, [to, lon]);
        assert.equal(f.flownTo(), "TAGIL", [how, tagil, lat, to].join());
      }
      assert.equal(f.t.live.passed[2], null);
      assert.equal(f.t.live.passed[3], null);
    }
  }
});

test("vectors to final activated again on final, then broken off: their fix is next once turned round", () => {
  // The avionics had gone on past the fix, or the log first.
  for (const [on, lat] of [
    [50.5, 50.533],
    [50.52, 50.567],
  ]) {
    const f = flight(LEVEL).takeOff();
    f.plan(VECTORED);
    flies(f, [on, 10]);
    f.plan(VECTORED.replace("r1~3", "r1~4"));
    flies(f, [lat, 10]);
    f.plan(VECTORED);
    flies(f, [50.61, 10]);
    assert.equal(f.flownTo(), "EDBB");
    flies(f, [50.61, 9.95], [50.605, 9.94]);
    assert.equal(f.flownTo(), "OSPAK");
    assert.equal(f.t.live.passed[3], null);
    flies(f, [50.49, 9.95], [50.49, 10], [50.5, 10]);
    assert.equal(f.flownTo(), "OSPAK");
    const over = f.values["E:ZULU TIME"];
    flies(f, [50.51, 10]);
    assert.equal(f.flownTo(), "EDBB");
    assert.ok(Math.abs(f.t.live.passed[3] - over) <= 1);
  }
});

test("a climb out along a later leg, over the airport: turned round, the first point is next again", () => {
  // TAGIL 9 NM south, OSPAK 11 NM north, from there south-east to KRESO.
  const out = () => {
    const f = flight(LEVEL).takeOff();
    f.plan(
      "r1~1~~~0~.TAGIL_49.8500_10.0000~.OSPAK_50.1833_10.0000~.KRESO_50.1000_10.2300~3",
    );
    flies(f, [50.06, 10]);
    assert.equal(f.flownTo(), "TAGIL");
    flies(f, [50.075, 10]);
    assert.equal(f.flownTo(), "OSPAK");
    return f;
  };
  const f = out();
  flies(f, [50.075, 10.03], [50.07, 10.03]);
  assert.equal(f.flownTo(), "TAGIL");
  flies(f, [49.87, 10]);
  assert.equal(f.flownTo(), "TAGIL");
  // Flown on along the route, a sharp turn onto its next leg is none back.
  const on = out();
  flies(on, [50.1833, 10], [50.181, 10.006]);
  assert.equal(on.flownTo(), "OSPAK");
  flies(on, [50.1667, 10.046]);
  assert.equal(on.flownTo(), "KRESO");
});

test("a fix twice, flown over outbound and on final: the point outbound is next in between", () => {
  const f = flight(LEVEL).takeOff();
  f.plan(
    "r1~1~~1_VOR 36~0~.TAGIL_50.5333_10.0000~.KRESO_50.4500_10.0000~.TAGIL_50.5333_10.0000~3_50.6000_10.0000",
  );
  // Turned outbound past it, still along final.
  flies(f, [50.5333, 10]);
  const over = f.values["E:ZULU TIME"];
  flies(f, [50.546, 10]);
  assert.equal(f.t.live.legIndex, 1);
  flies(f, [50.546, 10.02], [50.53, 10.01], [50.52, 10], [50.51, 10]);
  assert.equal(f.flownTo(), "KRESO");
  assert.ok(Math.abs(f.t.live.passed[1] - over) <= 1);
  flies(f, [50.45, 10], [50.445, 10.02], [50.455, 10.01], [50.47, 10]);
  flies(f, [50.5, 10]);
  assert.equal(f.t.live.legIndex, 3);
  flies(f, [50.545, 10]);
  assert.equal(f.flownTo(), "EDBB");
});

test("a fix come to along the leg of a later one isn't passed before it is", () => {
  // Along final to TAGIL overhead, from where the approach goes out.
  for (const mark of ["", "_v"]) {
    const f = flight(LEVEL).takeOff();
    f.plan(
      "r1~2~~2_VOR 36~0-1~.TAGIL_50.5500_10.0000" +
        mark +
        "~.KRESO_50.3000_10.1000~.OSPAK_50.4000_10.0000~3_50.6000_10.0000",
    );
    flies(f, [50.41, 10], [50.5, 10], [50.5499, 10]);
    assert.equal(f.flownTo(), "TAGIL", mark);
  }
  // Nor are the points in between cut off where the last leg comes back over
  // the one after ALFA.
  const f = flight(LEVEL).takeOff();
  f.plan(
    "r1~1~~~0-1~.TAGIL_50.3500_10.0000~.KRESO_50.3500_10.1000~.OSPAK_50.1000_10.0000~3",
  );
  flies(f, [50.22, 10]);
  assert.equal(f.flownTo(), "TAGIL");
});

test("a circuit inside the fix, or on past the airport: the destination stays next", () => {
  const f = flight(LEVEL).takeOff();
  f.plan(VECTORED);
  flies(f, [50.61, 10], [50.61, 10.05], [50.53, 10.05], [50.53, 10]);
  assert.equal(f.flownTo(), "EDBB");
  flies(f, [50.75, 10]);
  assert.equal(f.flownTo(), "EDBB");
});

test("a hold flown by hand over a fix, suspended: the fix stays next", () => {
  const f = flight(NORTH).takeOff();
  f.plan("r1~2~~3_ILS 36~0-2~.TAGIL_50.5500_10.0000~3");
  flies(f, [50.399, 10]);
  for (let n = 0; n < 3; n++) {
    for (const to of [
      [50.4, 10],
      [50.404, 10.004],
      [50.406, 10.012],
      [50.404, 10.025],
      [50.4, 10.03],
      [50.37, 10.03],
      [50.365, 10.015],
      [50.37, 10],
      [50.399, 10],
    ]) {
      flies(f, to);
      assert.equal(f.flownTo(), "BRAVO", to.join());
    }
  }
  // By standard-rate turns at 120 and 150 kt, begun up to 6 s late.
  for (const [radius, late] of [
    [0.64, 0],
    [0.64, 0.2],
    [0.8, 0],
    [0.8, 0.15],
  ]) {
    const turn = (lat, side) =>
      Array.from({ length: 31 }, (_, n) => {
        const angle = (n * 6 * Math.PI) / 180;
        const east = radius * (1 - side * Math.cos(angle));
        return [
          lat + (side * radius * Math.sin(angle)) / 60,
          10 + east / 60 / Math.cos((50.5 * Math.PI) / 180),
        ];
      });
    for (let n = 0; n < 2; n++) {
      for (const to of [
        [50.4, 10],
        ...turn(50.4 + late / 60, 1),
        ...turn(50.37, -1),
      ]) {
        flies(f, to);
        assert.equal(f.flownTo(), "BRAVO", [radius, late, ...to].join());
      }
    }
  }
  // Later still: on, but back at the fix as the aircraft is before it.
  flies(f, [50.41, 10]);
  assert.equal(f.flownTo(), "TAGIL");
  flies(f, [50.41, 10.03], [50.39, 10.03]);
  assert.equal(f.flownTo(), "BRAVO");
  flies(f, [50.37, 10], [50.41, 10]);
  assert.equal(f.flownTo(), "TAGIL");
});

test("points close together, flown past beside: on to the leg the aircraft is on", () => {
  for (const [nm, name] of [
    [0.3, "BRAVO"],
    [1, "BRAVO"],
    [1.9, "BRAVO"],
    // Too far off to be along them, until it is on the route again.
    [2.3, "ALFA"],
  ]) {
    const f = flight(LEVEL).takeOff();
    f.plan("r1~1~~~0-1~.TAGIL_50.2167_10.0~.OSPAK_50.2333_10.0~2-3");
    const lon = 10 + nm / 60 / 0.64;
    flies(f, [50.1, lon], [50.32, lon]);
    assert.equal(f.flownTo(), name, String(nm));
    flies(f, [50.33, 10], [50.39, 10]);
    assert.equal(f.flownTo(), "BRAVO", String(nm));
    // Those it came near have their times.
    const { at, passed } = f.t.live;
    assert.equal(
      at[4],
      at.find((a) => a),
    );
    assert.equal(typeof passed[2], nm < 2 ? "number" : "object");
    assert.equal(typeof passed[3], nm < 2 ? "number" : "object");
  }
});

test("the same text again after none: on from where the log was", () => {
  for (const text of [VECTORED, VECTORED.replace("r1~3~", "r1~3~d")]) {
    const f = flight(LEVEL).takeOff();
    f.plan(text);
    flies(f, [50.53, 10]);
    const { passed } = f.t.live;
    assert.equal(f.plan("").log, null);
    flies(f, [50.54, 10]);
    f.plan(text);
    assert.equal(f.flownTo(), "EDBB", text);
    assert.equal(f.t.live.passed[3], passed[3]);
  }
});

test("an approach back to the airport just taken off from begins at its fix", () => {
  // Off north, vectors to final from the south activated on the climb out.
  const round = [
    point("EDAA", 50.6, { aerodrome: true }),
    point("ALFA", 50.8),
    point("EDAA", 50.6, { aerodrome: true }),
  ];
  const f = flight(round);
  f.plan("r1~2~~2_ILS 36~0-1~.OSPAK_50.5000_10.0000_v~2_50.5950_10.0000");
  f.takeOff();
  f.where = [f.values["PLANE LATITUDE"], 10];
  assert.equal(f.flownTo(), "OSPAK");
  flies(f, [50.66, 10], [50.66, 10.08], [50.48, 10.08], [50.48, 10]);
  assert.equal(f.flownTo(), "OSPAK");
  flies(f, [50.51, 10]);
  assert.equal(f.t.live.legIndex, 3);
});

test("the destination keeps its altitude without an approach's points before it", () => {
  const f = flight(LEVEL).takeOff();
  for (const [text, altitude] of [
    ["r1~1~~~0~2~3", true],
    ["r1~1~~3_ILS 36~0-2~3_50.5900_10.0000", true],
    // It begins at the route's last point, which keeps its own.
    ["r1~1~~2_ILS 36~0-2~3_50.5900_10.0000", false],
    [VECTORED, false],
  ]) {
    f.plan(text);
    const page = f.page();
    assert.equal(/4,500/.test(rowOf(page, "EDBB")), altitude, text);
    assert.match(rowOf(page, text === VECTORED ? "ALFA" : "BRAVO"), /4,500/);
    assert.match(rowOf(page, "EDBB"), /[\d.]+ plan/);
  }
});
