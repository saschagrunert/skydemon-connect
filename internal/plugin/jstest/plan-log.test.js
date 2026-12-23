// Unit tests of the EFB app's pilot log by the avionics' flight plan, as
// the route plugin tells it, see PlanLog: see load.js. What the plugin
// tells is in avionics-plan.test.js, both in a flight in the simulated
// flights, see plan.test.js there.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { load, simVar, plain, quietConsole } = require("./load.js");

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
    ["Tracker", "PlanLog", "legsOf", "routeHtml", "nextHtml", "planOf"],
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

/** html as text, its rows line by line, its cells apart. */
const textOf = (html) =>
  html
    .replace(/<\/tr>/g, "\n")
    .replace(/<\/td>|<\/div>/g, " | ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;|\u00a0/g, " ")
    .replace(/[ |]*\|[ |]*/g, " | ")
    .replace(/ +/g, " ");

/**
 * A flight of points, SkyDemon's route r1, in the air at EDAA at 100 kt with
 * 30 gallons, burning 8 an hour, with a wind from the west: at(lat, lon)
 * moves the aircraft there, a second later, plan(text) is what the plugin
 * tells from then on, both returning the tracker's tick, and land() lands
 * there. page() is the pilot log's rows, next() the card Next.
 */
function flight(points = NORTH, { fuel = 30 } = {}) {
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
    "AIRSPEED TRUE": 100,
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
    performance: {
      cruise: "65%",
      trueAirspeed: true,
      entries: [
        { levelFt: 0, kt: 100, burn: 8 },
        { levelFt: 10000, kt: 100, burn: 8 },
      ],
    },
  };
  const names = points.map((p) => p.ident);
  const d = {
    route,
    legs: E.legsOf(
      route,
      points.map(() => null),
      names,
    ),
    plan: null,
  };
  const tracker = new E.Tracker((n) => (n in values ? values[n] : 0));
  const log = new E.PlanLog();
  const f = { E, d, values, tracker, text: "", t: null };
  const tick = () => {
    values["E:ZULU TIME"]++;
    values["E:SIMULATION TIME"]++;
    f.t = tracker.tick(f.d.route, names, (now) =>
      log.look(f.d, f.text, tracker, now),
    );
    return f.t;
  };
  Object.assign(f, {
    tick,
    plan: (text) => {
      f.text = text;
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
        "AMBIENT WIND DIRECTION": 270,
        "AMBIENT WIND VELOCITY": 10,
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
    page: () => textOf(E.routeHtml(f.shown(), f.t.live)),
    next: () => textOf(E.nextHtml(f.shown(), f.t.live)),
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
    /TAGIL Hold: time not counted \| 0\d\d \| 10 \| 10:10Z 9 min \| [\d.]+ est/,
  );
  assert.doesNotMatch(rowOf(page, "TAGIL"), /plan|4,500/);
  assert.match(rowOf(page, "EDBB"), new RegExp(" est " + planned + " plan"));
  assert.match(
    page,
    /Avionics' flight plan 43 NM SkyDemon's plan 36 NM · 22 min · 2\.9 L/,
  );
  // At the runway, as the avionics have it.
  assert.equal(log.route.points[5].lat, 50.59);
  assert.match(f.next(), /Next BRAVO/);
  assert.match(f.next(), /plan 4,500 ft/);
  assert.match(f.next(), /EDBB · 25 NM · 10:\d\dZ/);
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
  assert.match(rowOf(page, "FARAW"), /\d\dZ 1:3\d h \|/);
  assert.match(rowOf(page, "EDBB"), /\d\dZ 2:\d\d h \|/);
  fly("", 30);
  assert.equal(f.t.log, null);
  // By a Direct-To to one of the avionics' own: right at once.
  f.plan(far.replace("r1~1~~", "r1~3~d~"));
  assert.equal(f.flownTo(), "TAGIL");
  const nm = f.t.live.at[3].nm;
  assert.ok(Math.abs(next() / ((nm / 100) * 3600) - 1) < 0.02, f.next());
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

test("an approach at another airport: the log ends there, without a plan", () => {
  const f = flight().takeOff();
  f.plan("r1~1~~3_~0-2~.OSPAK_50.5500_10.1000~.EDZZ_50.6500_10.1000");
  assert.match(f.next(), /\| EDZZ · /);
  assert.doesNotMatch(f.next(), /\(plan/);
  assert.equal(rowOf(f.page(), "EDBB"), "");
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
  assert.match(f.next(), /usable fuel left there/);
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
