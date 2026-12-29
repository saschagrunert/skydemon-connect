// Unit tests of the SID and the STAR of a SimBrief plan in the EFB app's
// pilot log, where the avionics tell no flight plan, see PlannedWay: whole
// flights, second by second, with the GPS's waypoints as a GTN has them.
// PlanLog's own are in plan-log.test.js, one flight with all of the app in the
// simulated flights, see plan.test.js there.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { load, simVar, quietConsole } = require("./load.js");

const START = 10 * 3600;
const RAD = Math.PI / 180;

/** The point nm from p along track, degrees true. */
const along = (p, track, nm) => ({
  lat: p.lat + (nm / 60) * Math.cos(track * RAD),
  lon: p.lon + ((nm / 60) * Math.sin(track * RAD)) / Math.cos(p.lat * RAD),
});

/** From a to b: track and nm. */
const between = (a, b) => {
  const east = (b.lon - a.lon) * Math.cos(a.lat * RAD) * 60;
  const north = (b.lat - a.lat) * 60;
  return {
    track: (Math.atan2(east, north) / RAD + 360) % 360,
    nm: Math.hypot(east, north),
  };
};

// Runway 20's SID leads south first, away from the route, which goes east; the
// STAR ends 9 NM north of the destination, for its runway 18.
const EDXA = { lat: 50.5, lon: 10 };
const XX510 = along(EDXA, 200, 6);
const XX511 = along(XX510, 110, 6);
const TESTA = along(XX511, 80, 12);
const MIDDA = along(TESTA, 90, 18);
const TESTO = along(MIDDA, 100, 15);
const TESTE = along(TESTO, 60, 8);
const TESTI = along(TESTE, 90, 8);
const EDXB = along(TESTI, 180, 9);
const CF18 = along(EDXB, 0, 5);

const point = (ident, at, more) =>
  Object.assign({ ident, name: "", type: "", levelFt: 5000 }, at, more);
const airport = { aerodrome: true, type: "aerodrome" };
const ROUTE = [
  point("EDXA", EDXA, airport),
  point("TESTA", TESTA),
  point("MIDDA", MIDDA),
  point("TESTO", TESTO),
  point("EDXB", EDXB, airport),
];

/** A way as SkyDemonConnect tells it, of { ident: position }. */
const way = (points) =>
  Object.entries(points)
    .map(([ident, p]) => `.${ident}_${p.lat.toFixed(4)}_${p.lon.toFixed(4)}`)
    .join("~");

const PLANNED = {
  sid: "TESTA1N",
  sidVia: "XX510",
  sidTo: "TESTA",
  sidPoints: way({ XX510, XX511, TESTA }),
  runway: "20",
  star: "TESTO3B",
  via: "TESTO",
  starTo: "TESTI",
  starPoints: way({ TESTO, TESTE, TESTI }),
  arrivalRunway: "18",
};

// All of the log's points, flown as planned.
const ALL = "XX510,XX511,TESTA,MIDDA,TESTO,TESTE,TESTI,EDXB".split(",");

/** html as text, a line to a row, but the gaps. */
const textOf = (html) =>
  html
    .replace(/<tr class="sdc-gap">.*?<\/tr>/g, "")
    .replace(/<\/tr>/g, "\n")
    .replace(/<\/td>|<\/div>/g, " | ")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;|\u00a0/g, " ")
    .replace(/[ |]*\|[ |]*/g, " | ")
    .replace(/ +/g, " ");

/**
 * An aircraft on the ground at the start of points, a route with procedures,
 * whose page is looked at each second. gps(prev, next) has the GPS name those,
 * stand(s) stands for s seconds, takeOff(track) does along track, fly(track,
 * nm) flies on, to(point) to one, up to 0.7 NM before, land() lands where it
 * is. sees is what the log had as the next point, one after the other, names()
 * the log's points, line(kind) what it says above the SID or the STAR, toGo()
 * how far the end is, rows(unfolded) all of it, said the log on the PC.
 */
function flight({ points = ROUTE, procedures = PLANNED } = {}) {
  const values = {
    "E:ZULU TIME": START,
    "E:SIMULATION TIME": 100,
    "SIM ON GROUND": 1,
    "PLANE LATITUDE": points[0].lat,
    "PLANE LONGITUDE": points[0].lon,
    "FUEL TOTAL QUANTITY": 50,
    "FUEL WEIGHT PER GALLON": 6,
    "ENG FUEL FLOW GPH:1": 12,
    "ENG COMBUSTION:1": 1,
    "GENERAL ENG COMBUSTION:1": 1,
    "NUMBER OF ENGINES": 1,
    "GPS WP PREV ID": "",
    "GPS WP NEXT ID": "",
  };
  const E = load(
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
    ["Tracker", "PlanLog", "PlannedWay", "legsOf", "routeHtml", "takeNotes"],
  );
  const detailsOf = (route) => {
    const names = route.points.map((p) => p.ident);
    const none = route.points.map(() => null);
    return { route, legs: E.legsOf(route, none, names), plan: null };
  };
  let tracker, log, planned;
  const start = () => {
    tracker = new E.Tracker((n) => (n in values ? values[n] : 0));
    log = new E.PlanLog();
    planned = new E.PlannedWay();
  };
  start();
  const f = {
    E,
    values,
    sees: [],
    d: detailsOf({
      id: "r1",
      name: "EDXA-EDXB",
      levelFt: 5000,
      fuelUnit: "L",
      points,
      procedures,
      airports: points.map((p) => (p.aerodrome ? p.ident : "")),
      loads: [{ name: "Fuel", fuel: true, amount: 190 }],
      performance: {
        cruise: "65%",
        trueAirspeed: true,
        entries: [{ levelFt: 0, kt: 120, burn: 45 }],
      },
    }),
    /** The route saved anew with more, e.g. other points. */
    saved: (more) => {
      f.d = detailsOf(Object.assign({}, f.d.route, more));
    },
  };
  const here = () => ({
    lat: values["PLANE LATITUDE"],
    lon: values["PLANE LONGITUDE"],
  });
  const tick = () => {
    values["E:ZULU TIME"]++;
    values["E:SIMULATION TIME"]++;
    const { route } = f.d;
    f.t = tracker.tick(
      route,
      route.points.map((p) => p.ident),
      (now) => {
        f.told = planned.look(route, tracker, log, now);
        const { text = "", procedures: p, sure } = f.told || {};
        return log.look(f.d, text, tracker, now, p, sure);
      },
      f.d.legs,
    );
    const next = f.next();
    if (next !== f.sees[f.sees.length - 1]) {
      f.sees.push(next);
    }
  };
  let track = 0;
  const step = (to) => {
    // A standard rate turn.
    const turn = ((to - track + 540) % 360) - 180;
    track = (track + Math.max(-3, Math.min(3, turn)) + 360) % 360;
    const at = along(here(), track, 130 / 3600);
    Object.assign(values, {
      "PLANE LATITUDE": at.lat,
      "PLANE LONGITUDE": at.lon,
      "GPS GROUND TRUE TRACK": track,
    });
    tick();
  };
  const shown = () => f.t.log || f.d;
  Object.assign(f, {
    here,
    /** The page loaded anew. */
    reload: () => {
      start();
      return f;
    },
    gps: (prev, next) => {
      values["GPS WP PREV ID"] = prev;
      values["GPS WP NEXT ID"] = next;
      return f;
    },
    stand: (seconds) => {
      for (let i = 0; i < seconds; i++) {
        tick();
      }
      return f;
    },
    takeOff: (to) => {
      track = to;
      Object.assign(values, {
        "SIM ON GROUND": 0,
        "PLANE ALT ABOVE GROUND": 3000,
        "GROUND VELOCITY": 130,
        "AIRSPEED TRUE": 130,
      });
      return f;
    },
    fly: (to, nm) => {
      for (let i = 0; i < (nm / 130) * 3600; i++) {
        step(to);
      }
      return f;
    },
    to: (at, within = 0.7) => {
      while (between(here(), at).nm > within) {
        step(between(here(), at).track);
      }
      return f;
    },
    land: () => {
      Object.assign(values, {
        "SIM ON GROUND": 1,
        "PLANE ALT ABOVE GROUND": 0,
        "GROUND VELOCITY": 20,
        "AIRSPEED TRUE": 0,
      });
      return f.stand(40);
    },
    names: () => {
      const { from, legs } = shown().legs;
      return [from, ...legs.map((l) => l.to)];
    },
    next: () => (f.t.live ? f.names()[f.t.live.legIndex] : ""),
    // The points the log has no time of, of those behind.
    untimed: () =>
      f
        .names()
        .filter((_, i) => i < f.t.live.legIndex && f.t.live.passed[i] === null),
    rows: (unfolded = null) =>
      textOf(E.routeHtml(shown(), f.t.live, null, null, unfolded)),
    line: (kind) =>
      f
        .rows()
        .split("\n")
        .filter((row) => new RegExp("^ *" + kind + " ").test(row))
        .map((row) => row.replace(/[ |]+$/, "").trim())
        .join("\n"),
    total: () => /(With|Total).*? NM/.exec(f.rows())[0],
    toGo: () => Math.round(f.t.live.at[f.names().length - 1].nm),
    notes: () =>
      Array.from(E.takeNotes()).filter((n) => n.startsWith("pilot log: ")),
  });
  return f;
}

/** Flies f along route, [ident, position] each, the GPS going on at each. */
function follow(f, ...route) {
  route.forEach(([ident, at], i) => {
    f.to(at);
    if (route[i + 1]) {
      f.gps(ident, route[i + 1][0]);
    }
  });
  return f;
}

const SID = Object.entries({ XX510, XX511 });
const ENROUTE = Object.entries({ TESTA, MIDDA, TESTO });
const STAR = Object.entries({ TESTE, TESTI });

/** Ready at the runway, the GPS as the pilot loaded it. */
const ready = (f, prev = "RW20", next = "XX510") => f.gps(prev, next).stand(20);

/** The same, on the way as planned to the end of the route's points. */
const enroute = (f = flight()) =>
  follow(ready(f).takeOff(200), ...SID, ...ENROUTE);

test("as planned: the log has the SID's and the STAR's points, and follows them as the GPS does", () => {
  const f = flight().stand(5);
  assert.deepEqual(f.names(), ["EDXA", ...ALL]);
  assert.equal(f.next(), "XX510");
  assert.equal(
    f.line("SID"),
    "SID TESTA1N to TESTA · runway 20 · SimBrief plan",
  );
  assert.equal(
    f.line("STAR"),
    "STAR TESTO3B via TESTO · runway 18 · SimBrief plan",
  );
  assert.equal(f.total(), "With the SimBrief plan's SID and STAR 82 NM");
  assert.match(f.rows(), /SkyDemon's plan 65 NM · /);
  // What the GPS flies to, before the takeoff only.
  ready(f);
  assert.equal(
    f.line("SID"),
    "SID TESTA1N to TESTA · runway 20 · SimBrief plan · GPS to XX510",
  );
  follow(f.takeOff(200), ...SID, ...ENROUTE.slice(0, 1));
  assert.doesNotMatch(f.rows(), /GPS/);
  follow(f, ...ENROUTE, ...STAR, ["RW18", EDXB]).land();
  assert.deepEqual(f.sees, ALL);
  assert.deepEqual(f.untimed(), []);
  assert.deepEqual(f.names(), ["EDXA", ...ALL]);
  assert.deepEqual(f.notes(), []);
});

test("the points planned are told as planned: dashed, in the colour of their part", () => {
  const f = flight().stand(5);
  const rows = f.E.routeHtml(f.t.log, f.t.live).split("<tr class=").slice(1);
  const dashed = rows
    .filter((row) => /^"[^"]*sdc-planned/.test(row))
    .map((row) => /^"([^"]*)"/.exec(row)[1].replace(" sdc-active", ""));
  assert.deepEqual(dashed, [
    "sdc-procedure sdc-sid sdc-planned",
    ...Array(3).fill("sdc-leg sdc-sid sdc-planned"),
    "sdc-procedure sdc-star sdc-planned",
    ...Array(3).fill("sdc-leg sdc-star sdc-planned"),
  ]);
});

test("a takeoff on the opposite runway, then back to the SID: nothing passed, skipped or left out meanwhile", () => {
  for (const [name, turn] of [
    ["round to the left", [290, 110, 200]],
    ["downwind along the first leg back", [110, 80, 200]],
    ["along the route first", [80, 260, 230]],
  ]) {
    const f = ready(flight()).takeOff(20).fly(20, 3);
    turn.forEach((track) => f.fly(track, 4));
    assert.deepEqual(f.sees, ["XX510"], name);
    follow(f, ...SID, ...ENROUTE, ...STAR, ["RW18", EDXB]).land();
    assert.deepEqual(f.sees, ALL, name);
    assert.deepEqual(f.untimed(), [], name);
    assert.deepEqual(f.notes(), [], name);
  }
});

test("another runway in the GPS with the same SID: told, not judged", () => {
  const f = ready(flight(), "RW02");
  assert.equal(
    f.line("SID"),
    "SID TESTA1N to TESTA · runway 20 · SimBrief plan · GPS from RW02 to XX510",
  );
  assert.deepEqual(f.names(), ["EDXA", ...ALL]);
  const eight = (runway, gps) =>
    ready(
      flight({ procedures: Object.assign({}, PLANNED, { runway }) }),
      gps,
    ).line("SID");
  assert.match(eight("8L", "RW08L"), /SimBrief plan · GPS to XX510$/);
  assert.match(eight("08L", "RW08R"), /GPS from RW08R to XX510$/);
  // Not known, none is another.
  assert.match(eight("", "RW02"), /TESTA · SimBrief plan · GPS to XX510$/);
});

test("another SID loaded: its points go, at the stand too, and come back with the planned one", () => {
  const f = ready(flight()).gps("RW08", "XX710").stand(3);
  // As the GTN loads it, or it is only looked at.
  assert.deepEqual(f.names(), ["EDXA", ...ALL]);
  f.gps("RW20", "XX510").stand(20).gps("RW08", "XX710").stand(9);
  assert.deepEqual(f.names(), ["EDXA", ...ALL]);
  f.stand(2);
  assert.deepEqual(f.names(), ["EDXA", ...ALL.slice(2)]);
  assert.equal(f.next(), "TESTA");
  assert.equal(
    f.line("SID"),
    "SID TESTA1N · SimBrief plan, not followed · GPS to XX710",
  );
  assert.equal(f.total(), "With the SimBrief plan's STAR 74 NM");
  assert.doesNotMatch(f.E.routeHtml(f.t.log, f.t.live), /sdc-sid/);
  assert.deepEqual(f.notes(), [
    "pilot log: leaves out SimBrief's SID TESTA1N: the GPS flies to XX710",
  ]);
  f.gps("RW20", "XX510").stand(1);
  assert.deepEqual(f.names(), ["EDXA", ...ALL]);
  assert.deepEqual(f.notes(), ["pilot log: has SimBrief's SID TESTA1N again"]);
  // The GTN emptied: it isn't known.
  f.gps("RW08", "XX710").stand(12).gps("EDXA", "").stand(9);
  assert.equal(f.line("SID"), "SID TESTA1N · SimBrief plan, not followed");
  f.stand(3);
  assert.deepEqual(f.names(), ["EDXA", ...ALL]);

  // Flown, by two fixes of its own and one of the plan's end.
  f.gps("RW08", "XX710").stand(20).takeOff(80).fly(80, 5);
  f.gps("XX710", "XX711").fly(100, 5);
  assert.match(f.line("SID"), /not followed · GPS to XX711$/);
  f.gps("XX711", "TESTA").to(TESTA).gps("TESTA", "MIDDA").fly(90, 2);
  // The STAR stays, judged on its own.
  assert.deepEqual(f.names(), ["EDXA", ...ALL.slice(2)]);
  assert.equal(f.next(), "MIDDA");
  // Folded with the points passed, there again unfolded, without the GPS's.
  assert.doesNotMatch(f.rows(false), /SID TESTA1N/);
  assert.match(f.rows(true), /SID TESTA1N · SimBrief plan, not followed \|/);
  follow(f, ...ENROUTE.slice(1), ...STAR, ["RW18", EDXB]);
  assert.deepEqual(f.sees.slice(-6), ALL.slice(2));
});

test("no SID loaded: its points are what to load, until the takeoff", () => {
  const f = ready(flight(), "EDXA", "TESTA");
  assert.match(f.line("SID"), /SimBrief plan · GPS to TESTA$/);
  assert.equal(f.next(), "XX510");
  f.takeOff(110).fly(110, 0.2);
  assert.equal(f.next(), "TESTA");
  assert.equal(
    f.line("SID"),
    "SID TESTA1N · SimBrief plan, not followed · GPS to TESTA",
  );
});

test("a Direct-To past the SID: the points flown stay, the others go", () => {
  const f = ready(flight()).takeOff(200).to(XX510).gps("", "TESTA");
  f.fly(100, 0.2);
  assert.equal(f.next(), "TESTA");
  f.fly(100, 0.5);
  assert.deepEqual(f.names(), ["EDXA", "XX510", ...ALL.slice(2)]);
  assert.deepEqual(f.untimed(), []);
  assert.equal(
    f.line("SID"),
    "SID TESTA1N to TESTA · runway 20 · SimBrief plan\n" +
      "SID TESTA1N · SimBrief plan, not followed after XX510 · GPS to TESTA",
  );
  // Before any of them, and to a later point of the route.
  const g = ready(flight()).takeOff(200).fly(200, 2).gps("USER", "MIDDA");
  g.fly(100, 2);
  assert.equal(g.next(), "MIDDA");
  assert.deepEqual(g.names(), ["EDXA", ...ALL.slice(2)]);
});

test("a Direct-To to a later point of the SID: those left out are passed, without a time", () => {
  const f = ready(flight()).takeOff(200).fly(200, 2).gps("", "XX511").stand(1);
  assert.equal(f.next(), "XX511");
  follow(f, ...SID.slice(1), ...ENROUTE);
  assert.deepEqual(f.untimed(), ["XX510"]);
  assert.deepEqual(f.names(), ["EDXA", ...ALL]);
});

test("another STAR from the same fix: its points go 10 s after the GPS flies elsewhere", () => {
  const TESTU = along(TESTO, 130, 9);
  const TESTR = along(TESTU, 90, 8);
  const f = enroute();
  assert.equal(f.next(), "TESTO");
  assert.equal(f.toGo(), 26);
  f.gps("TESTO", "TESTU").to(TESTU, 7);
  assert.equal(f.next(), "EDXB");
  assert.deepEqual(f.names().slice(-3), ["MIDDA", "TESTO", "EDXB"]);
  assert.equal(
    f.line("STAR"),
    "STAR TESTO3B · SimBrief plan, not followed · GPS to TESTU",
  );
  assert.equal(f.total(), "With the SimBrief plan's SID 73 NM");
  f.to(TESTU).gps("TESTU", "TESTR").to(TESTR).gps("TESTR", "RW36").to(EDXB);
  f.land();
  assert.deepEqual(f.untimed(), []);
  assert.match(f.line("STAR"), /not followed/);
  assert.deepEqual(f.notes(), [
    "pilot log: leaves out SimBrief's STAR TESTO3B: the GPS flies to TESTU",
  ]);
  // Given the planned one back, it is there at once.
  const g = enroute().gps("TESTO", "TESTU").fly(100, 2);
  assert.equal(g.next(), "EDXB");
  g.gps("USER", "TESTE").to(TESTE, 5);
  assert.equal(g.next(), "TESTE");
  assert.equal(g.names().length, 9);
});

test("vectors on the STAR change nothing, an approach's fix does, unless the STAR is flown", () => {
  const f = follow(enroute().gps("TESTO", "TESTE"), ...STAR.slice(0, 1));
  f.gps("TESTE", "TESTI").fly(90, 0.7);
  for (const unknown of ["USR", "USER", "1350FT", "INTERC", "D280A", ""]) {
    f.gps("", unknown).fly(90, 0.7);
    assert.equal(f.next(), "TESTI", unknown);
  }
  f.gps("USER", "CF18").fly(120, 0.2);
  assert.equal(f.next(), "TESTI");
  f.fly(120, 1);
  assert.equal(f.next(), "EDXB");
  assert.deepEqual(f.names().slice(-3), ["TESTO", "TESTE", "EDXB"]);
  assert.match(f.line("STAR"), /not followed after TESTE · GPS to CF18$/);

  // From its last point on nothing is left out, nor said.
  const g = follow(enroute().gps("TESTO", "TESTE"), ...STAR);
  g.gps("TESTI", "CF18").to(CF18).gps("CF18", "RW18").to(EDXB).land();
  assert.deepEqual(g.sees, ALL);
  assert.match(g.line("STAR"), /^STAR .* · SimBrief plan$/);
  assert.deepEqual(g.notes(), []);
});

test("from the route straight to an approach: the STAR goes on the leg before it already", () => {
  const IAF = along(EDXB, 200, 9);
  const f = follow(ready(flight()).takeOff(200), ...SID, ENROUTE[0]);
  f.gps("TESTA", "MIDDA").to(MIDDA);
  f.gps("", "APPRA").to(IAF, 25);
  assert.equal(f.next(), "TESTO");
  assert.match(f.line("STAR"), /not followed · GPS to APPRA$/);
  f.gps("APPRA", "CF18").fly(110, 1);
  assert.match(f.line("STAR"), /GPS to CF18$/);
  // Back to where it begins after all.
  f.gps("", "TESTO").to(TESTO, 5);
  assert.equal(f.names().length, 9);

  // On from the route's own point one may be on the way to the next: only
  // off that leg it is elsewhere.
  const g = follow(
    ready(flight()).takeOff(200),
    ...SID,
    ...ENROUTE.slice(0, 2),
  );
  g.gps("MIDDA", "EXTRA").to(TESTO, 5);
  assert.match(g.line("STAR"), /runway 18 · SimBrief plan$/);
  g.fly(190, 5);
  assert.match(g.line("STAR"), /not followed · GPS to EXTRA$/);
});

test("as flown with a GTN: a Direct-To to where the STAR begins, that named again for 25 s long after, and the approach in the place of the STAR's rest", () => {
  const f = ready(flight(), "EDXA", "").gps("RW20", "XX510").stand(20);
  f.takeOff(20).fly(20, 3).fly(290, 2).fly(200, 6);
  follow(f, ...SID, ENROUTE[0]);
  // The log goes on from the SID's end before the GPS does.
  f.fly(90, 2);
  assert.equal(f.next(), "MIDDA");
  f.gps("TESTA", "MIDDA").to(MIDDA).gps("MIDDA", "TESTO").fly(100, 3);
  f.gps("", "TESTO").to(TESTO).gps("TESTO", "TESTE").to(TESTE);
  f.gps("TESTE", "TESTI").to(TESTI, 5);
  assert.equal(f.next(), "TESTI");
  const seen = f.sees.length;
  f.gps("", "TESTO").stand(25);
  assert.equal(f.sees.length, seen);
  // A STAR's point flown long ago neither, as it isn't ahead.
  f.gps("", "TESTE").stand(25);
  assert.equal(f.sees.length, seen);
  f.gps("CI18Z", "APPRA").fly(120, 1).gps("APPRA", "RW18").to(EDXB).land();
  assert.deepEqual(f.sees, ALL);
  assert.deepEqual(f.untimed(), []);
  assert.deepEqual(f.names().slice(-3), ["TESTO", "TESTE", "EDXB"]);
  assert.match(f.line("STAR"), /not followed after TESTE · GPS to RW18$/);
});

test("back to a point: next again once the aircraft flies to it", () => {
  const f = follow(enroute().gps("TESTO", "TESTE"), ...STAR.slice(0, 1));
  f.gps("TESTE", "TESTI").fly(90, 5).gps("", "TESTE").fly(90, 0.5);
  assert.equal(f.next(), "TESTI");
  f.to(TESTE, 3);
  assert.equal(f.next(), "TESTE");
  follow(f, ...STAR, ["RW18", EDXB]);
  assert.deepEqual(f.sees.slice(-5), [
    "TESTE",
    "TESTI",
    "TESTE",
    "TESTI",
    "EDXB",
  ]);
});

test("a GPS that tells nothing: by the position alone, left out where the aircraft never flies there", () => {
  const f = flight().stand(20).takeOff(200);
  [...SID, ...ENROUTE, ...STAR].forEach(([, at]) => f.to(at));
  f.to(EDXB).land();
  assert.deepEqual(f.sees, ALL);
  assert.deepEqual(f.untimed(), []);

  // North about, away from the SID: gone after a minute more than 5 NM off
  // it, back once the aircraft flies along it.
  const g = flight().stand(20).takeOff(20).fly(20, 6);
  assert.equal(g.next(), "XX510");
  g.fly(20, 2.5);
  assert.equal(g.next(), "TESTA");
  assert.equal(g.line("SID"), "SID TESTA1N · SimBrief plan, not followed");
  assert.deepEqual(g.notes(), [
    "pilot log: leaves out SimBrief's SID TESTA1N: flown elsewhere",
  ]);
  g.to(along(XX511, 290, 3)).fly(110, 1.5);
  assert.equal(g.names().length, 9);
});

test("a GPS that stays at a point: the log goes on by itself", () => {
  // Suspended at the first, flown over.
  const f = ready(flight()).takeOff(200);
  [...SID, ...ENROUTE, ...STAR].forEach(([, at]) => f.to(at));
  f.to(EDXB).land();
  assert.deepEqual(f.sees, ALL);
  // Never near it: on once the aircraft is on the route.
  const g = ready(flight()).takeOff(80).to(TESTA).to(MIDDA, 9);
  assert.equal(g.next(), "MIDDA");
  g.to(MIDDA).to(TESTO).to(TESTE, 3);
  assert.equal(g.next(), "TESTE");
});

test("a SID that leads around its end: on it until that is flown over", () => {
  const XX512 = along(TESTA, 90, 7);
  const f = flight({
    procedures: Object.assign({}, PLANNED, {
      sidPoints: way({ XX510, XX512, TESTA }),
    }),
  });
  ready(f).takeOff(200).to(XX510).gps("XX510", "XX512");
  // By where it ends, 3 NM beside.
  f.to(along(TESTA, 180, 3))
    .to(XX512)
    .gps("XX512", "TESTA")
    .to(TESTA);
  f.gps("TESTA", "MIDDA").to(MIDDA);
  assert.deepEqual(f.sees, ["XX510", "XX512", "TESTA", "MIDDA"]);
  assert.deepEqual(f.untimed(), []);
});

test("a round trip that comes back over the SID's end: that is next twice", () => {
  const TURNA = along(MIDDA, 0, 10);
  const f = flight({
    points: [
      ROUTE[0],
      point("TESTA", TESTA),
      point("MIDDA", MIDDA),
      point("TURNA", TURNA),
      point("TESTA", TESTA),
      ROUTE[0],
    ],
    procedures: Object.assign({}, PLANNED, { star: "", starPoints: "" }),
  });
  assert.equal(f.stand(1).total(), "With the SimBrief plan's SID 89 NM");
  const back = Object.entries({ MIDDA, TURNA, TESTA });
  follow(ready(f).takeOff(200), ...SID, ENROUTE[0], ...back, ["EDXA", EDXA]);
  f.land();
  assert.deepEqual(
    f.sees,
    "XX510,XX511,TESTA,MIDDA,TURNA,TESTA,EDXA".split(","),
  );
});

test("a point of the same name in both: each has its own time", () => {
  const f = flight({
    procedures: Object.assign({}, PLANNED, {
      sidPoints: way({ TESTV: XX510, XX511, TESTA }),
      starPoints: way({ TESTO, TESTV: TESTE, TESTI }),
    }),
  });
  ready(f, "RW20", "TESTV").takeOff(200);
  follow(f, ["TESTV", XX510], SID[1], ...ENROUTE, ["TESTV", TESTE], STAR[1]);
  assert.deepEqual(
    f.sees,
    "TESTV,XX511,TESTA,MIDDA,TESTO,TESTV,TESTI".split(","),
  );
  const { passed } = f.t.live;
  assert.ok(passed[6] - passed[1] > 1000);
});

test("landed elsewhere: the STAR goes, the log ends where it was", () => {
  const EDXC = along(MIDDA, 180, 20);
  const f = follow(
    ready(flight()).takeOff(200),
    ...SID,
    ...ENROUTE.slice(0, 2),
  );
  f.gps("USER", "EDXC").to(EDXC, 8).gps("CF24", "RW24").to(EDXC).land();
  assert.match(f.line("STAR"), /not followed · GPS to RW24$/);
  assert.equal(f.next(), "TESTO");
});

test("a SID that is vectors alone: its line above the route's first point", () => {
  const f = flight({
    procedures: Object.assign({}, PLANNED, {
      sidPoints: way({ TESTA }),
      starPoints: "",
    }),
  });
  ready(f, "RW08", "");
  assert.equal(
    f.line("SID"),
    "SID TESTA1N to TESTA · runway 20 · SimBrief plan",
  );
  assert.equal(f.total(), "Total 65 NM");
  // Nothing to leave out, so nothing to say.
  f.takeOff(80).gps("RW08", "XX710").fly(80, 3);
  assert.equal(
    f.line("SID"),
    "SID TESTA1N to TESTA · runway 20 · SimBrief plan",
  );
});

test("only where SkyDemon's route still has the ends: each on its own", () => {
  const names = (points, procedures) => {
    const f = flight({ points, procedures }).stand(3);
    return f.told ? f.names().join() : "";
  };
  const moved = (i, nm) =>
    ROUTE.map((p, k) => (k === i ? Object.assign({}, p, along(p, 45, nm)) : p));
  const all = ["EDXA", ...ALL].join();
  assert.equal(names(moved(1, 0.9)), all);
  assert.equal(names(moved(1, 1.1)), all.replace("XX510,XX511,", ""));
  assert.equal(names(moved(3, 0.9)), all);
  assert.equal(names(moved(3, 1.1)), all.replace("TESTE,TESTI,", ""));
  // One more point before the SID's end is the pilot's way there.
  const more = [ROUTE[0], point("OWNPT", XX511), ...ROUTE.slice(1)];
  assert.doesNotMatch(names(more), /XX510/);
  // Nothing left between the airports, no points told, or odd ones.
  assert.equal(names([ROUTE[0], ROUTE[4]]), "");
  for (const odd of [
    undefined,
    {},
    { sid: "TESTA1N", sidTo: "TESTA" },
    { sidPoints: "TESTA", starPoints: PLANNED.starPoints + "~" },
    { sidPoints: ".TE<TA_50.1_10.1", starPoints: ".TESTO_x_y" },
  ]) {
    assert.equal(names(ROUTE, odd || {}), "", JSON.stringify(odd));
  }
  // The route and they, of more points than the log takes.
  const many = Array.from({ length: 147 }, (_, i) =>
    point("P" + i, along(MIDDA, 90, i / 20)),
  );
  const long = [...ROUTE.slice(0, 2), ...many, ...ROUTE.slice(3)];
  assert.equal(names(long), "");
  assert.match(names([...long.slice(0, 3), ...long.slice(8)]), /XX510/);
});

test("the route saved anew in flight: on by the GPS, and without the SID where it no longer ends there", () => {
  const f = follow(ready(flight()).takeOff(200), SID[0]).gps("XX510", "XX511");
  f.fly(110, 2);
  f.saved({ id: "r2", levelFt: 6000 });
  f.fly(110, 1);
  assert.equal(f.next(), "XX511");
  f.saved({ id: "r3", points: [ROUTE[0], ...ROUTE.slice(2)] });
  f.fly(110, 1);
  assert.equal(f.next(), "MIDDA");
  assert.equal(f.line("SID"), "");
  assert.match(f.line("STAR"), /SimBrief plan$/);
});

test("the route saved anew, or the page loaded anew, past the SID: not told as not followed, unless that was known", () => {
  const extra = [
    ...ROUTE.slice(0, 3),
    point("EXTRA", along(MIDDA, 95, 7)),
    ...ROUTE.slice(3),
  ];
  const past = () =>
    follow(ready(flight()).takeOff(200), ...SID, ...ENROUTE.slice(0, 2));
  const saved = past();
  saved.saved({ id: "r2", points: extra });
  for (const f of [saved, past().reload()]) {
    f.fly(100, 1.5);
    assert.deepEqual(f.names().slice(1, 4), ALL.slice(0, 3));
    assert.deepEqual(f.notes(), []);
  }
  // Another SID flown: also after that its points don't come back.
  const g = ready(flight(), "RW08", "XX710").takeOff(80).fly(80, 9);
  g.gps("XX710", "TESTA").to(TESTA).gps("TESTA", "MIDDA").to(MIDDA, 9);
  g.saved({ id: "r2", points: extra });
  g.fly(90, 1.5);
  assert.deepEqual(g.names().slice(0, 3), ["EDXA", "TESTA", "MIDDA"]);
});

test("on the STAR, off the route and not known to be on its last leg: on by the GPS, never back", () => {
  // It leads far around, away from SkyDemon's way.
  const XX801 = along(TESTO, 0, 12);
  const XX802 = along(XX801, 90, 14);
  const points = { XX801, XX802 };
  const procedures = Object.assign({}, PLANNED, {
    starPoints: way(Object.assign({ TESTO }, points)),
  });
  const f = enroute(flight({ procedures })).gps("TESTO", "XX801").to(XX801);
  f.gps("XX801", "XX802").fly(90, 3).reload().fly(90, 1);
  const seen = f.sees.length;
  assert.equal(f.next(), "XX802");
  f.to(XX802).gps("XX802", "EDXB").to(EDXB).land();
  assert.deepEqual(f.sees.slice(seen), ["EDXB"]);
  assert.deepEqual(f.notes(), []);
});

test("the sim's clock set by hand: no wait gets longer or shorter by it", () => {
  const f = ready(flight()).gps("RW08", "XX710").stand(5);
  f.values["E:ZULU TIME"] += 7200;
  f.stand(3);
  assert.equal(f.next(), "XX510");
  f.stand(4);
  assert.equal(f.next(), "TESTA");
  // Past midnight.
  f.values["E:ZULU TIME"] = 86394;
  f.gps("RW20", "XX510").stand(3).gps("RW08", "XX710").stand(2);
  f.values["E:ZULU TIME"] = 0;
  f.stand(4);
  assert.equal(f.next(), "XX510");
  f.stand(8);
  assert.equal(f.next(), "TESTA");
});
