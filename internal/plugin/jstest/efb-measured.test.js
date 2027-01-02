// Unit tests of what the EFB app measures of a flight, see Measured: its
// summary after the landing, and the cruise, which it hands over to
// SkyDemonConnect. See load.js and efb-helpers.js.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { plain, settle } = require("./load.js");
const { app, landedLines, landingSaid, RATE } = require("./efb-helpers.js");

const PARKED = {
  "SIM ON GROUND": 1,
  "NUMBER OF ENGINES": 1,
  "ENG COMBUSTION:1": 0,
  "ENG FUEL FLOW GPH:1": 0,
  "GROUND VELOCITY": 0,
  "E:ZULU TIME": 36000,
  "PLANE LATITUDE": 50,
  "PLANE LONGITUDE": 7,
  "FUEL TOTAL QUANTITY": 40,
  "FUEL WEIGHT PER GALLON": 6,
  "INDICATED ALTITUDE": 500,
  "AIRSPEED TRUE": 0,
  "AIRSPEED INDICATED": 0,
  "PLANE TOUCHDOWN NORMAL VELOCITY": 0,
};

// From EDAA to EDBB, 38.6 NM, at 110 kt and 26 L/h, with 4 L to taxi.
const ROUTE = {
  id: "r",
  fuelUnit: "L",
  points: [
    { lat: 50, lon: 7, aerodrome: true },
    { lat: 50, lon: 8, aerodrome: true, levelFt: 5500 },
  ],
  performance: {
    cruise: "Normal",
    trueAirspeed: true,
    taxiFuel: 4,
    entries: [{ levelFt: 5500, kt: 110, burn: 26 }],
  },
};

/**
 * An aircraft flown second by second under a Tracker and Measured: fly has
 * it for sec seconds as set says, burning its fuel flow unless more.burn
 * says another, in gallons an hour, and moving east at its ground speed.
 * take hands it another route.
 */
function pilot(route, globals) {
  const values = Object.assign({}, PARKED);
  const scope = app(values, globals);
  const read = (name) => {
    if (!(name in values)) {
      return 0;
    }
    return values[name];
  };
  const tracker = new scope.Tracker(read);
  const measured = new scope.Measured(read);
  const details = (r) => ({
    route: r,
    legs: scope.legsOf(
      r,
      r.points.map(() => null),
    ),
  });
  let d = route ? details(route) : null;
  const take = (r) => {
    d = details(r);
  };
  const look = () => {
    tracker.tick(d ? d.route : null, null);
    measured.tick(tracker, d);
  };
  const fly = (sec, set, more) => {
    const o = Object.assign(
      {
        step: 1,
        looks: sec / ((more && more.step) || 1),
        burn: null,
        each: null,
      },
      more,
    );
    Object.assign(values, set);
    for (let t = 0; t < o.looks; t++) {
      const flow = o.burn === null ? values["ENG FUEL FLOW GPH:1"] : o.burn;
      values["E:ZULU TIME"] = (values["E:ZULU TIME"] + o.step) % 86400;
      values["FUEL TOTAL QUANTITY"] -= (flow * o.step) / 3600;
      values["PLANE LONGITUDE"] +=
        ((values["GROUND VELOCITY"] / 3600) * o.step) /
        (60.04 * Math.cos((50 * Math.PI) / 180));
      if (o.each) {
        o.each(t);
      }
      look();
    }
  };
  const flown = () => measured.flown.get();
  // What the page says of it, see landedHtml and landedLines, below its
  // title, without the head of the table and how the one landing was, which
  // landing says, see landingSaid, and what unfolds of its points.
  const lines = () =>
    landedLines(scope.landedHtml(tracker.times, null, flown()));
  const landing = () => landingSaid(lines());
  const text = () =>
    lines().filter(
      (line) =>
        !/^(Landed|\| Flown|Block time)/.test(line) &&
        !RATE.test(line) &&
        !/^(Very soft|Soft|Firm|Hard|Too hard)\b/.test(line),
    );
  const points = () =>
    landedLines(scope.pointsHtml(tracker.times.takeoff, flown()).more).slice(1);
  const largest = () =>
    scope
      .pointsHtml(tracker.times.takeoff, flown())
      .line.replace(/<[^>]*>/g, "");
  look();
  return {
    values,
    scope,
    tracker,
    measured,
    fly,
    take,
    flown,
    text,
    landing,
    points,
    largest,
  };
}

const START = { "ENG COMBUSTION:1": 1, "ENG FUEL FLOW GPH:1": 2 };
const TAXI = { "GROUND VELOCITY": 10 };
const CRUISE = {
  "SIM ON GROUND": 0,
  "PLANE ALT ABOVE GROUND": 5000,
  "GROUND VELOCITY": 118,
  "AIRSPEED TRUE": 118.2,
  "AIRSPEED INDICATED": 108,
  "INDICATED ALTITUDE": 5520,
  "ENG FUEL FLOW GPH:1": 8.2,
};
const LAND = {
  "SIM ON GROUND": 1,
  "GROUND VELOCITY": 50,
  "AIRSPEED TRUE": 50,
  "INDICATED ALTITUDE": 500,
  "ENG FUEL FLOW GPH:1": 2,
  "PLANE TOUCHDOWN NORMAL VELOCITY": -3,
};
const STOP = {
  "GROUND VELOCITY": 0,
  "ENG COMBUSTION:1": 0,
  "ENG FUEL FLOW GPH:1": 0,
};

const SOFT = "5 of 5 stars: Soft";
const TOUCHDOWN =
  "180 ft/min \u00b7 108 KIAS \u00b7 0 kt crosswind \u00b7 0 kt headwind";

/** Flies p from its stand to EDBB's runway, taxiing at its end. */
function flight(p) {
  p.fly(60, START);
  p.fly(120, TAXI);
  // 38.6 NM at 118 kt, less the taxi's 0.3.
  p.fly(1160, CRUISE);
  p.fly(5, LAND);
  p.fly(30, TAXI);
}

test("a flight is summed up after its landing, beside the route's plan", () => {
  const p = pilot(ROUTE);
  flight(p);
  // 1160 s, and 38.6 NM at 110 kt. The fuel used so far: 60 s and 120 s at
  // 2 gal/h, 1160 s at 8.2, 35 s at 2; planned 9.1 L of the leg and 4 L to
  // taxi. The cruise measured beside SkyDemon's own. 180 ft/min of 3 ft/s,
  // whatever its sign.
  const summed = () => [
    "Flight time | 0:19 | 0:21 | \u22122 min",
    "faster \u22122 min",
    "Fuel used L | 10.5 | 13.1 | \u22122.6",
    "4.0 of the plan is taxi fuel",
    "Distance NM | 38 | 39 | \u22121",
    "Cruise kt TAS | 118 | 110 | +8",
    "Fuel burn L/h | 31.0 | 26.0 | +5.0",
    "at 5,500 ft, over 19 min",
    "To plan with it, type 118 kt TAS and 31.0 L/h at 5,500 ft into" +
      " SkyDemon's cruise profile Normal",
  ];
  assert.deepEqual(p.text(), summed());
  assert.deepEqual(p.landing(), [SOFT, TOUCHDOWN]);
  const planned = plain(p.flown().planned);
  assert.ok(Math.abs(planned.sec - 1263) < 5, planned.sec);

  const before = p.values["FUEL TOTAL QUANTITY"];
  p.fly(5, STOP);
  assert.equal(p.values["FUEL TOTAL QUANTITY"], before);
  assert.deepEqual(p.text(), summed());

  // Refuelled at the stand, it stays; the next engine start begins anew.
  p.values["FUEL TOTAL QUANTITY"] = 40;
  p.fly(60, {});
  assert.deepEqual(p.text(), summed());
  p.fly(1, START);
  assert.equal(p.flown(), null);
  assert.deepEqual(p.text(), []);
});

test("the fuel used isn't said once fuel was added or taken out", () => {
  for (const [name, change] of [
    ["added", 5],
    ["taken out", -5],
  ]) {
    const p = pilot(ROUTE);
    p.fly(60, START);
    p.values["FUEL TOTAL QUANTITY"] += change;
    flight(p);
    p.fly(5, STOP);
    assert.match(p.text()[0], /^Flight time \| 0:19 \| 0:21 /);
    assert.doesNotMatch(p.text().join("\n"), /Fuel used/, name);
  }
  // Refuelled a little each second, as by a truck.
  const p = pilot(ROUTE);
  p.fly(60, START, { burn: -100 });
  flight(p);
  p.fly(5, STOP);
  assert.doesNotMatch(p.text().join("\n"), /Fuel used/);
});

test("the engine stopped in the air: the fuel used is told after the landing all the same", () => {
  const p = pilot(ROUTE);
  p.fly(10, START);
  p.fly(60, TAXI);
  p.fly(600, CRUISE);
  const off = { "ENG COMBUSTION:1": 0, "ENG FUEL FLOW GPH:1": 0 };
  p.fly(60, off);
  const used = 40 - p.values["FUEL TOTAL QUANTITY"];
  p.fly(5, Object.assign({}, LAND, off));
  p.fly(30, TAXI);
  assert.equal(p.tracker.times.engineStop, null);
  assert.ok(used > 1);
  assert.ok(Math.abs(p.flown().fuelGal - used) < 0.01, p.flown().fuelGal);
});

test("no engine seen: the time beside the plan's, and no fuel used", () => {
  const p = pilot(ROUTE);
  p.fly(1170, CRUISE, { burn: 0 });
  p.fly(5, LAND, { burn: 0 });
  p.fly(30, TAXI, { burn: 0 });
  assert.equal(p.text()[0], "Flight time | 0:20 | 0:21 | \u22121 min");
  assert.doesNotMatch(p.text().join("\n"), /Fuel/);
  assert.equal(p.flown().route, ROUTE);
  assert.equal(p.flown().fuelGal, null);
});

test("without the route flown, the flight alone", () => {
  const p = pilot(null);
  flight(p);
  p.fly(5, STOP);
  assert.deepEqual(p.text(), [
    "Flight time 0:19",
    "Fuel used 10.5 L",
    "Distance 38 NM",
    "At 5,500 ft, over 19 min 118 kt TAS, 31.0 L/h",
  ]);

  // Landed elsewhere, the route planned another flight.
  const q = pilot(ROUTE);
  q.fly(60, START);
  q.fly(120, TAXI);
  q.fly(600, CRUISE);
  q.fly(10, LAND);
  q.fly(30, TAXI);
  assert.deepEqual(q.text(), [
    "Flight time 0:10",
    "Fuel used 5.6 L",
    "Distance 20 NM",
    "At 5,500 ft, over 10 min 118 kt TAS, 31.0 L/h" +
      " \u00b7 SkyDemon's Normal: 110 kt TAS, 26.0 L/h (6.9 gal/h)",
  ]);
  assert.equal(q.points().length, 0);

  // Taken off elsewhere, too.
  const r = pilot(ROUTE);
  r.values["PLANE LONGITUDE"] = 7.5;
  r.fly(60, START);
  r.fly(570, CRUISE);
  r.fly(5, LAND);
  r.fly(30, TAXI);
  assert.equal(r.text()[0], "Flight time 0:09");
});

test("another route in the air leaves the plan of the one taken off with, but of a round trip", () => {
  const next = Object.assign({}, ROUTE, {
    id: "next",
    points: ROUTE.points.slice().reverse(),
  });
  const run = (from, then) => {
    const p = pilot(from);
    p.fly(60, START);
    p.fly(120, TAXI);
    p.fly(600, CRUISE);
    p.take(then);
    p.fly(560, CRUISE);
    p.fly(5, LAND);
    p.fly(30, TAXI);
    p.fly(5, STOP);
    return p;
  };
  const p = run(ROUTE, next);
  assert.equal(p.flown().route.id, "r");
  assert.match(p.text()[0], /^Flight time \| 0:19 \| 0:21 /);
  // Landed elsewhere than the first one ends, or where it ends and began.
  const round = Object.assign({}, ROUTE, {
    id: "round",
    points: [ROUTE.points[0], { lat: 50, lon: 7.3 }, ROUTE.points[0]],
  });
  const elsewhere = run(round, next);
  assert.equal(elsewhere.flown().planned, null);
  assert.equal(elsewhere.flown().route.id, "next");
  const back = pilot(round);
  back.fly(60, START);
  back.fly(60, TAXI);
  back.fly(60, CRUISE);
  back.take(next);
  back.fly(5, LAND);
  back.fly(30, TAXI);
  assert.ok(back.flown());
  assert.equal(back.flown().planned, null);
});

test("the route taken off with, saved again in the air with another altitude, keeps the plan it had then", () => {
  const p = pilot(ROUTE);
  p.fly(10, START);
  p.fly(60, TAXI);
  p.fly(600, CRUISE);
  const again = Object.assign({}, ROUTE, {
    id: "r2",
    performance: Object.assign({}, ROUTE.performance, {
      entries: [{ levelFt: 5500, kt: 55, burn: 26 }],
    }),
  });
  p.take(again);
  p.fly(580, CRUISE);
  // The leg flown and its takeoff go on, the plan is the first one's.
  assert.equal(p.tracker.passed[0], p.tracker.times.takeoff);
  p.fly(5, LAND);
  p.fly(30, TAXI);
  assert.equal(Math.round(p.flown().planned.sec / 60), 21);
});

test("the next route's plan isn't shown beside the time of both flights", () => {
  const next = Object.assign({}, ROUTE, {
    id: "next",
    points: [
      { lat: 50, lon: 8, aerodrome: true },
      { lat: 50, lon: 8.5, aerodrome: true, levelFt: 5500 },
    ],
  });
  for (const [stand, first] of [
    // Too short for block times of its own: from the first takeoff on.
    [30, ["Flight time 0:31", "Fuel used 15.8 L"]],
    // A turnaround, the engines running.
    [
      600,
      [
        "Flight time | 0:10 | 0:11 | \u22121 min",
        "Fuel used L | 5.2 | 8.6 | \u22123.4",
      ],
    ],
  ]) {
    const p = pilot(ROUTE);
    flight(p);
    p.fly(stand, { "GROUND VELOCITY": 0 });
    p.take(next);
    p.fly(120, TAXI);
    p.fly(570, CRUISE);
    p.fly(5, LAND);
    p.fly(30, Object.assign({ "PLANE TOUCHDOWN NORMAL VELOCITY": 4 }, TAXI));
    p.fly(5, STOP);
    assert.equal(p.flown().route.id, "next");
    // Below the table of the landings, where there is one.
    const at = p.text().findIndex((line) => /^Flight time/.test(line));
    assert.deepEqual(p.text().slice(at, at + 2), first, stand + " s");
  }
});

test("a circuit by a route straight from an airport back to it is told alone, as that plans no way", () => {
  const round = Object.assign({}, ROUTE, {
    points: [ROUTE.points[0], ROUTE.points[0]],
  });
  const p = pilot(round);
  p.fly(60, START);
  p.fly(150, CRUISE);
  p.fly(150, { "GROUND VELOCITY": -118 });
  p.fly(5, LAND);
  p.fly(30, TAXI);
  assert.equal(p.measured.taken.route.id, "r");
  assert.equal(p.flown().planned, null);
  assert.equal(p.flown().points, null);
  assert.match(p.text().join(), /^Flight time 0:05,/);
});

test("in the units the route shows fuel in", () => {
  const p = pilot(Object.assign({}, ROUTE, { fuelShown: "USG" }));
  flight(p);
  p.fly(5, STOP);
  assert.deepEqual(
    p.text().filter((line) => / gal/.test(line)),
    [
      "Fuel used gal | 2.8 | 3.5 | \u22120.7",
      "Fuel burn gal/h | 8.2 | 6.9 | +1.3",
      "To plan with it, type 118 kt TAS and 8.2 gal/h at 5,500 ft into" +
        " SkyDemon's cruise profile Normal",
    ],
  );
  const ig = pilot(Object.assign({}, ROUTE, { fuelShown: "IG" }));
  flight(ig);
  assert.match(
    ig.text().join("\n"),
    /Fuel used IG \| 2\.3 \| 2\.9 \| \u22120\.6\n0\.9 of the plan is taxi fuel\nDistance/,
  );
  // kg, of 6 lb a gallon.
  const kg = pilot(Object.assign({}, ROUTE, { fuelUnit: "kg" }));
  flight(kg);
  assert.match(
    kg.text().join("\n"),
    /Fuel burn kg\/h \| 22\.3 \| 26\.0 \| \u22123\.7\nat 5,500 ft, over 19 min\n/,
  );
});

test("a touch and go sums nothing up, and the hardest touchdown of a bounce counts", () => {
  const p = pilot(ROUTE);
  p.fly(60, START);
  p.fly(120, TAXI);
  p.fly(600, CRUISE);
  // Rolls through at 50 kt.
  p.fly(20, LAND);
  assert.equal(p.flown(), null);
  p.fly(560, CRUISE);
  // A bounce: the harder touchdown is the one that counts, also where the
  // sim tells it a moment late.
  p.fly(2, LAND);
  p.fly(2, { "SIM ON GROUND": 0, "PLANE ALT ABOVE GROUND": 40 });
  p.fly(2, { "SIM ON GROUND": 1 });
  p.fly(1, TAXI);
  assert.equal(p.flown(), null);
  p.fly(10, { "PLANE TOUCHDOWN NORMAL VELOCITY": 4.5 });
  // From the takeoff to the last landing, as the block times: more than
  // the route planned.
  assert.ok(p.text().includes("Flight time 0:19"));
  assert.deepEqual(
    plain(p.flown().landings).map((l) => [l.ago, l.fpm]),
    [
      [584, 180],
      [0, 270],
    ],
  );

  // Stopped and taken off again: nothing, until the next landing.
  p.fly(60, CRUISE);
  assert.equal(p.flown(), null);

  // A bounce whose second touchdown the sim doesn't note keeps the first.
  p.fly(2, Object.assign({}, LAND, { "PLANE TOUCHDOWN NORMAL VELOCITY": -4 }));
  p.fly(2, { "SIM ON GROUND": 0, "PLANE ALT ABOVE GROUND": 10 });
  p.fly(10, { "SIM ON GROUND": 1 });
  p.fly(10, TAXI);
  assert.deepEqual(
    plain(p.flown().landings).map((l) => l.fpm),
    [180, 270, 240],
  );
});

test("the plan stays beside a flight with a bounce at its end", () => {
  const p = pilot(ROUTE);
  p.fly(60, START);
  p.fly(120, TAXI);
  p.fly(1160, CRUISE);
  p.fly(2, LAND);
  p.fly(3, { "SIM ON GROUND": 0, "PLANE ALT ABOVE GROUND": 40 });
  p.fly(5, LAND);
  p.fly(30, TAXI);
  assert.match(p.text()[0], /^Flight time \| 0:19 \| 0:21 /);
});

test("a skip on the takeoff run is no landing, one after a touch and go is", () => {
  const skip = (p) => {
    p.fly(2, { "SIM ON GROUND": 0, "PLANE ALT ABOVE GROUND": 3 });
    p.fly(3, {
      "SIM ON GROUND": 1,
      "PLANE ALT ABOVE GROUND": 0,
      "PLANE TOUCHDOWN NORMAL VELOCITY": -1,
    });
  };
  const p = pilot(ROUTE);
  p.fly(60, START);
  p.fly(120, TAXI);
  p.fly(10, { "GROUND VELOCITY": 55 });
  skip(p);
  skip(p);
  p.fly(1160, CRUISE);
  p.fly(5, LAND);
  p.fly(30, TAXI);
  assert.equal(p.flown().landings.length, 1);
  assert.match(p.text()[0], /^Flight time \| 0:20 \| 0:21 /);
  assert.notEqual(p.flown().points, null);

  // Nor on the next flight's, after a stand with the engine stopped.
  p.fly(300, STOP);
  p.fly(60, START);
  p.fly(60, TAXI);
  p.fly(10, { "GROUND VELOCITY": 55 });
  skip(p);
  p.fly(600, CRUISE);
  p.fly(5, LAND);
  p.fly(30, TAXI);
  assert.equal(p.flown().landings.length, 1);

  // Nor after a full stop and a taxi back: the landing before stays as it
  // was, also as the sim's clock is set on by by, meanwhile.
  for (const by of [0, 3600]) {
    const back = pilot(ROUTE);
    let set = 0;
    Object.defineProperty(back.values, "E:SIMULATION TIME", {
      get: () => back.values["E:ZULU TIME"] - set,
    });
    back.fly(60, START);
    back.fly(600, CRUISE);
    back.fly(5, LAND);
    back.fly(60, TAXI);
    back.fly(10, { "GROUND VELOCITY": 55 });
    skip(back);
    back.values["E:ZULU TIME"] += set = by;
    back.fly(600, CRUISE);
    back.fly(5, LAND);
    back.fly(30, TAXI);
    assert.deepEqual(
      plain(back.flown().landings).map((l) => [l.ago, l.fpm]),
      [
        [680, 180],
        [0, 180],
      ],
    );
  }

  // The aircraft had climbed away before: the touch and go counts.
  const go = pilot(ROUTE);
  go.fly(60, START);
  go.fly(120, TAXI);
  go.fly(600, CRUISE);
  go.fly(10, LAND);
  skip(go);
  go.fly(560, CRUISE);
  go.fly(5, LAND);
  go.fly(30, TAXI);
  assert.equal(go.flown().landings.length, 2);
  assert.equal(go.flown().planned, null);

  // Never climbed to 50 ft in a flight of some minutes, it is the landing.
  const low = pilot(null);
  low.fly(60, START);
  low.fly(10, { "GROUND VELOCITY": 55 });
  low.fly(120, Object.assign({}, CRUISE, { "PLANE ALT ABOVE GROUND": 40 }));
  low.fly(5, LAND);
  low.fly(30, TAXI);
  assert.equal(low.flown().landings.length, 1);
});

test("a takeoff rejected after a hop is none: the next is the flight's, and the taxi back is no flight time", () => {
  const p = pilot(ROUTE);
  const start = p.values["PLANE LONGITUDE"];
  p.fly(60, START);
  p.fly(120, TAXI);
  p.fly(10, { "GROUND VELOCITY": 55 });
  p.fly(4, { "SIM ON GROUND": 0, "PLANE ALT ABOVE GROUND": 20 });
  p.fly(5, LAND);
  assert.notEqual(p.tracker.times.takeoff, null);
  p.fly(30, Object.assign({ "PLANE ALT ABOVE GROUND": 0 }, TAXI));
  assert.equal(p.tracker.times.takeoff, null);
  assert.equal(p.tracker.times.landing, null);
  assert.equal(p.flown(), null);
  assert.deepEqual(plain(p.tracker.passed), [null, null]);
  p.fly(120, TAXI);
  p.values["PLANE LONGITUDE"] = start;
  p.fly(10, { "GROUND VELOCITY": 55 });
  const off = p.values["E:ZULU TIME"] + 1;
  p.fly(1160, CRUISE);
  p.fly(5, LAND);
  p.fly(30, TAXI);
  assert.equal(p.tracker.times.takeoff, off);
  assert.equal(p.flown().landings.length, 1);
  assert.match(p.text()[0], /^Flight time \| 0:19 \| 0:21 /);
  // From engine start, as a flight without a hop.
  assert.ok(p.flown().fuelGal > 2.6);
});

test("a flight first seen in the air, its takeoff told by SkyDemonConnect, has its times and its plan, not the fuel nor the way", () => {
  const seen = (told) => {
    const p = pilot(ROUTE);
    Object.assign(p.values, START, CRUISE);
    p.values["PLANE LONGITUDE"] = 7.2;
    p.tracker.reset();
    p.fly(5, {});
    for (const takeoff of [null, told, told]) {
      p.tracker.blocks.tookOff(takeoff && Object.assign({}, takeoff));
      p.fly(5, {});
    }
    return p;
  };
  const end = (p) => {
    p.fly(900, CRUISE);
    p.values["PLANE LONGITUDE"] = 8;
    p.fly(5, LAND);
    p.fly(30, TAXI);
    return p.text();
  };
  const at = { agoSec: 300, lat: 50, lon: 7, landings: 0 };
  const p = seen(at);
  // As of the look before it was told.
  const off = p.values["E:ZULU TIME"] - 10 - 300;
  assert.equal(p.tracker.times.takeoff, off);
  assert.equal(p.tracker.blocks.airStart, false);
  assert.deepEqual(plain(p.tracker.passed), [off, null]);
  assert.deepEqual(
    end(p).filter((line) => /^(Flight time|Fuel used|Distance)/.test(line)),
    ["Flight time | 0:20 | 0:21 | \u22121 min"],
  );
  assert.equal(p.flown().parts, null);
  assert.equal(p.flown().takeoff, null);
  assert.deepEqual(
    plain(p.flown().points).map(({ sec, gal }) => [sec, gal === null]),
    [
      [0, true],
      [p.tracker.times.landing - off, false],
    ],
  );

  // After circuits, or off another field, it isn't the route's time.
  for (const other of [{ landings: 1 }, { lat: 51 }]) {
    const q = seen(Object.assign({}, at, other));
    assert.equal(q.tracker.times.takeoff, off);
    assert.match(end(q)[0], /^Flight time 0:20/);
    assert.equal(q.flown().planned, null);
  }

  // One seen is as it is.
  const own = pilot(ROUTE);
  own.fly(60, START);
  own.fly(60, CRUISE);
  const { takeoff } = own.tracker.times;
  own.tracker.blocks.tookOff(at);
  assert.equal(own.tracker.times.takeoff, takeoff);
});

test("no touchdown without the sim's figure, no flight time without a takeoff", () => {
  const p = pilot(ROUTE);
  p.fly(60, START);
  p.fly(180, CRUISE);
  p.fly(10, Object.assign({}, LAND, { "PLANE TOUCHDOWN NORMAL VELOCITY": 0 }));
  p.fly(10, TAXI);
  assert.deepEqual(p.text(), [
    "Flight time 0:03",
    "Fuel used 1.7 L",
    "Distance 6 NM",
  ]);

  // Started in the air.
  const air = pilot(null);
  Object.assign(air.values, START, CRUISE);
  air.tracker.reset();
  air.fly(200, CRUISE);
  air.fly(10, LAND);
  air.fly(10, TAXI);
  air.fly(5, STOP);
  assert.deepEqual(air.text(), []);
  assert.deepEqual(air.landing(), [SOFT, TOUCHDOWN]);
});

test("a flight after a long stand, the engines running, has its own fuel", () => {
  // The sim's clock set meanwhile, in the second taxi, or not.
  for (const hours of [0, 1, -1]) {
    const p = pilot(null);
    let sim = 1000;
    const each = () => {
      p.values["E:SIMULATION TIME"] = sim += 1;
    };
    flight(p);
    assert.ok(p.flown());
    // On blocks for ten minutes, then off again, the engines running.
    p.fly(600, { "GROUND VELOCITY": 0 }, { each });
    const off = p.values["FUEL TOTAL QUANTITY"];
    p.fly(60, TAXI, { each });
    p.values["E:ZULU TIME"] += hours * 3600;
    p.fly(60, TAXI, { each });
    assert.ok(p.flown());
    p.fly(600, CRUISE, { each });
    assert.equal(p.flown(), null);
    p.fly(10, LAND, { each });
    p.fly(30, TAXI, { each });
    p.fly(5, STOP, { each });
    const used = off - p.values["FUEL TOTAL QUANTITY"];
    // As the page shows it, to 0.1 L.
    assert.ok(Math.abs(p.flown().fuelGal - used) < 0.03, p.flown().fuelGal);
    // The engines' fuel flow over the same seconds, the takeoff's too.
    const { fuelGal, flowGal } = p.flown();
    assert.ok(Math.abs(flowGal - fuelGal) < 1e-6, flowGal + " " + fuelGal);
    assert.equal(p.text()[0], "Flight time 0:10");
  }
});

test("the cruise is compared in the airspeed SkyDemon's profile has, of the altitude held longest", () => {
  const ias = Object.assign({}, ROUTE.performance, { trueAirspeed: false });
  const p = pilot(Object.assign({}, ROUTE, { performance: ias }));
  p.fly(60, START);
  p.fly(120, TAXI);
  p.fly(400, Object.assign({}, CRUISE, { "INDICATED ALTITUDE": 3500 }));
  p.fly(760, CRUISE);
  p.fly(5, LAND);
  p.fly(30, TAXI);
  assert.equal(p.flown().levels.length, 2);
  const said = p.text().join("\n");
  assert.match(said, /\nCruise KIAS \| 108 \| 110 \| \u22122\n/);
  assert.match(said, /\nat 5,500 ft, over 12 min\n/);
  assert.match(said, /type 108 KIAS and 31\.0 L\/h at 5,500 ft into/);
  assert.doesNotMatch(said, /3,500 ft/);
});

// The route by a point at its middle, 19.3 NM to each of the two.
const BY = Object.assign({}, ROUTE, {
  points: [
    ROUTE.points[0],
    { lat: 50, lon: 7.5, name: "MID", levelFt: 5500 },
    ROUTE.points[1],
  ],
});
// At the speed planned, in still air.
const STEADY = Object.assign({}, CRUISE, {
  "GROUND VELOCITY": 110,
  "AIRSPEED TRUE": 110,
});

/** The aircraft at a speed over the ground and through the air. */
function at(gs, tas, more) {
  return Object.assign(
    {},
    CRUISE,
    { "GROUND VELOCITY": gs, "AIRSPEED TRUE": tas, "VERTICAL SPEED": 0 },
    more,
  );
}

/** Has p fly on east as set says to lon. */
function flyTo(p, lon, set) {
  p.fly(1, set);
  while (p.values["PLANE LONGITUDE"] < lon) {
    p.fly(1, {});
  }
}

/** p flown off its route by way seconds north, and as many back. */
function detour(p, way) {
  for (const by of [1, -1]) {
    p.fly(way, STEADY, {
      each: () => {
        const nm = p.values["GROUND VELOCITY"] / 3600;
        p.values["PLANE LONGITUDE"] -=
          nm / (60.04 * Math.cos((50 * Math.PI) / 180));
        p.values["PLANE LATITUDE"] += (by * nm) / 60;
      },
    });
  }
}

/** A flight by BY from the runway at EDAA, as way flies it, to EDBB's. */
function split(way, route = BY) {
  const p = pilot(route);
  p.fly(60, START);
  way(p);
  p.fly(5, LAND);
  p.fly(30, TAXI);
  return p;
}

test("why a flight took longer or shorter: each cause alone, and together as many minutes as the difference shown", () => {
  const CLIMB = at(70, 70, { "VERTICAL SPEED": 500 });
  const cases = [
    ["as planned", (p) => flyTo(p, 8, STEADY), "0", ""],
    ["headwind", (p) => flyTo(p, 8, at(90, 110)), "+5 min", "headwind +5 min"],
    [
      "tailwind",
      (p) => flyTo(p, 8, at(130, 110)),
      "\u22123 min",
      "tailwind \u22123 min",
    ],
    [
      "a longer way",
      (p) => {
        flyTo(p, 7.2, STEADY);
        detour(p, 90);
        flyTo(p, 8, STEADY);
      },
      "+3 min",
      "longer way +3 min",
    ],
    [
      "a slow climb",
      (p) => {
        p.fly(500, CLIMB);
        flyTo(p, 8, STEADY);
      },
      "+3 min",
      "climb +3 min",
    ],
    ["slower", (p) => flyTo(p, 8, at(95, 95)), "+3 min", "slower +3 min"],
    [
      "faster",
      (p) => flyTo(p, 8, at(130, 130)),
      "\u22123 min",
      "faster \u22123 min",
    ],
    // One minute isn't told, two are.
    ["a minute", (p) => flyTo(p, 8, at(105, 105)), "+1 min", ""],
    ["two", (p) => flyTo(p, 8, at(100, 100)), "+2 min", "slower +2 min"],
    [
      "all",
      (p) => {
        p.fly(500, at(55, 70, { "VERTICAL SPEED": 500 }));
        detour(p, 60);
        flyTo(p, 8, at(85, 100));
      },
      "+11 min",
      "headwind +4 min \u00b7 climb +3 min \u00b7 longer way +2 min \u00b7 slower +2 min",
    ],
    [
      "against each other",
      (p) => {
        p.fly(500, CLIMB);
        flyTo(p, 8, at(160, 130));
      },
      "\u22122 min",
      "tailwind \u22123 min \u00b7 climb +2 min \u00b7 faster \u22121 min",
    ],
  ];
  for (const [name, way, differs, why] of cases) {
    const p = split(way);
    const [first, next] = p.text();
    assert.equal(first.split(" | ")[3], differs, name);
    assert.equal(/ min/.test(next) ? next : "", why, name);
    if (why) {
      const n = (t) => Number(t.replace("\u2212", "-").match(/[+-]\d+/)[0]);
      const sum = why.split("\u00b7").reduce((a, t) => a + n(t), 0);
      assert.equal(sum, n(differs), name);
    }
    // In seconds, too: they are the whole of it.
    const { wind, way: longer, climb, speed, paused } = p.flown().parts;
    assert.equal(paused, 0, name);
    const { takeoff, landing } = p.tracker.times;
    assert.ok(
      Math.abs(
        wind +
          longer +
          climb +
          speed -
          (landing - takeoff - p.flown().planned.sec),
      ) < 1e-6,
      name,
    );
  }
});

test("why a flight with its climb planned took longer or shorter: climbing only by what it took more or less than that", () => {
  // To 5,500 ft in 11 minutes, for which the cruise needs less than 7.5.
  const climbing = Object.assign({}, BY, {
    performance: Object.assign({}, BY.performance, {
      climbFpm: 500,
      climbFpmCeiling: 500,
      climbKias: 70,
      climbBurn: 30,
      climbBurnCeiling: 30,
      ceilingFt: 15000,
    }),
  });
  const CLIMB = at(73.8, 73.8, { "VERTICAL SPEED": 500 });
  const climbed = (sec, kt) => (p) => {
    p.fly(sec, CLIMB);
    flyTo(p, 8, at(kt, kt));
  };
  for (const [way, differs, why, before] of [
    [climbed(660, 110), "0", "", "climb +4 min"],
    [
      climbed(660, 95),
      "+2 min",
      "slower +2 min",
      "climb +4 min · slower +2 min",
    ],
    [climbed(1100, 110), "+2 min", "climb +2 min", "climb +6 min"],
    [climbed(0, 110), "\u22124 min", "climb \u22124 min", ""],
  ]) {
    const p = split(way, climbing);
    const [time, cause] = p.text();
    assert.equal(time.split(" | ")[3], differs);
    assert.equal(/ min/.test(cause) ? cause : "", why);
    // As without a climb in the plan.
    const [, then] = split(way).text();
    assert.equal(/ min/.test(then) ? then : "", before);
    const { parts, planned } = p.flown();
    const { takeoff, landing } = p.tracker.times;
    const off = landing - takeoff - planned.sec;
    const sum = parts.wind + parts.way + parts.climb + parts.speed;
    assert.ok(Math.abs(sum - off) < 1e-6, sum + " s of " + off);
  }
  // The same at each point: all of the climb is on the way to the first.
  const p = split((q) => {
    q.fly(1100, at(55, 55, { "VERTICAL SPEED": 500 }));
    flyTo(q, 8, at(110, 110));
  }, climbing);
  assert.match(p.largest(), / largest \+5 min, to /);
  assert.equal(p.points()[2], "climb +5 min");
});

test("an active pause in the air is told as that: no way flown, whatever the speeds say", () => {
  const run = (sec, set) =>
    split((p) => {
      flyTo(p, 7.7, STEADY);
      const lon = p.values["PLANE LONGITUDE"];
      p.fly(sec, set, {
        each: () => (p.values["PLANE LONGITUDE"] = lon),
      });
      flyTo(p, 8, Object.assign({}, STEADY, { "VERTICAL SPEED": 0 }));
    });
  const flown = (p) => p.text().find((line) => /^Distance/.test(line));
  const without = run(0, {});
  assert.equal(flown(without), "Distance NM | 39 | 39 | 0");
  for (const set of [
    {},
    { "VERTICAL SPEED": 500 },
    { "GROUND VELOCITY": 0, "AIRSPEED TRUE": 0 },
  ]) {
    const p = run(600, set);
    assert.deepEqual(p.text().slice(0, 2), [
      "Flight time | 0:31 | 0:21 | +10 min",
      "paused +10 min",
    ]);
    assert.equal(flown(p), flown(without));
    assert.match(p.points().pop(), /^paused \+10 min/);
  }
});

test("a part nothing was flown of gets none of the minutes left over", () => {
  const { scope } = pilot(null);
  const said = (parts, by) =>
    scope
      .splitHtml(
        Object.assign(
          { wind: 0, way: 0, climb: 0, speed: 0, paused: 0 },
          parts,
        ),
        by,
      )
      .replace(/<[^>]*>/g, "");
  assert.equal(said({ wind: -1, way: -1, speed: 100 }, 2), "slower +2 min");
  assert.equal(said({ speed: 60 }, 2), "slower +2 min");
  // Nor any where one isn't known, e.g. to an older EFB app.
  assert.equal(said({ speed: 60, paused: undefined }, 2), "");
  // Nothing to share them among.
  assert.equal(said({}, 2), "");
});

test("point by point: the time over each, the fuel there, and why the way to it took longer", () => {
  const p = split((q) => {
    flyTo(q, 7.5, at(105, 105));
    flyTo(q, 8, at(80, 110));
  });
  // Planned over the middle 10.5 min after the takeoff, and 21 at the end.
  assert.deepEqual(p.points(), [
    "N5000.0 E00700.0 | 10:01Z / takeoff |  | 151.3",
    "N5000.0 E00730.0 / MID | 10:11Z / 10:11Z | 0 | 145.7",
    "N5000.0 E00800.0 | 10:26Z / 10:21Z | +5 | 138.1",
    "headwind +4 min \u00b7 longer way +1 min",
  ]);
  assert.match(p.largest(), /^Point by point largest \+5 min, to /);
  // Within a minute of the plan, no way is the largest.
  assert.equal(split((q) => flyTo(q, 8, STEADY)).largest(), "Point by point");
});

test("a point not passed has no time, and the way to it counts with the next one's", () => {
  const p = split((q) => {
    flyTo(q, 7.3, STEADY);
    // Around the middle one, 4 NM north of it.
    q.values["PLANE LATITUDE"] += 4 / 60;
    flyTo(q, 7.7, at(80, 110));
    q.values["PLANE LATITUDE"] -= 4 / 60;
    flyTo(q, 8, STEADY);
  });
  const [, mid, end, why] = p.points();
  assert.match(mid, /MID \| \u2013 \/ 10:1[12]Z \| {2}\| \u2013/);
  assert.match(end, /\| \+3 \|/);
  assert.equal(why, "headwind +3 min");
  assert.equal(p.text()[1], "headwind +3 min");
});

test("a point whose corner is cut is known as passed only 3 NM on, and has its fuel and what made its difference all the same", () => {
  // North from the middle on, 18 NM.
  const route = Object.assign({}, BY, {
    points: BY.points.map((q, i) =>
      i === 2 ? Object.assign({}, q, { lat: 50.3, lon: 7.5 }) : q,
    ),
  });
  let told = null;
  const p = split((q) => {
    // 1 NM before it.
    flyTo(q, 7.474, at(80, 110));
    const lon = q.values["PLANE LONGITUDE"];
    q.fly(810, at(80, 110), {
      each: () => {
        q.values["PLANE LONGITUDE"] = lon;
        q.values["PLANE LATITUDE"] += 80 / 3600 / 60;
        if (told === null && q.tracker.passed[1]) {
          told = q.values["E:ZULU TIME"] - q.tracker.passed[1];
        }
      },
    });
  }, route);
  assert.ok(told > 60, String(told));
  const [, mid, why] = p.points();
  assert.match(mid, /MID \| 10:14Z \/ 10:11Z \| \+3 \| 144\.\d$/);
  assert.equal(why, "headwind +3 min");
});

test("the flight not looked at for a while: no distance and no split, but the times", () => {
  const run = (step) =>
    split((q) => {
      flyTo(q, 7.2, STEADY);
      q.fly(step, {}, { step });
      flyTo(q, 8, at(80, 110));
    });
  const seen = run(30);
  assert.match(seen.text().join("\n"), /headwind \+.*\n[^]*Distance/);
  const p = run(31);
  assert.match(p.text()[0], /^Flight time \| .* \| \+\d min$/);
  assert.doesNotMatch(p.text().join("\n"), /headwind \+|Distance/);
  assert.match(p.points()[2], /\| \+\d \|/);
  assert.doesNotMatch(p.points().join("\n"), /headwind/);
});

test("a speed that isn't a number at one look: no distance and no split of that flight, but of the next", () => {
  for (const name of ["AIRSPEED TRUE", "GROUND VELOCITY"]) {
    const p = split((q) => {
      flyTo(q, 7.2, STEADY);
      q.fly(1, {}, { each: () => (q.values[name] = NaN) });
      flyTo(q, 8, at(80, 110));
    });
    assert.match(p.text()[0], /^Flight time \| .* \| \+\d min$/, name);
    assert.doesNotMatch(p.text().join("\n"), /headwind \+|Distance/, name);
    assert.doesNotMatch(p.points().join("\n"), /headwind/, name);
    // Another from where the first began.
    p.fly(60, STOP);
    p.values["PLANE LONGITUDE"] = 7;
    p.fly(60, START);
    flyTo(p, 8, at(80, 110));
    p.fly(5, LAND);
    p.fly(30, TAXI);
    assert.match(p.text().join("\n"), /\nDistance NM \| 39 /, name);
  }
});

test("the sim's clock set in flight, also a second before a point is passed, changes nothing of the summary but its times", () => {
  const run = (hours, when) => {
    let sim = 1000;
    const p = pilot(BY);
    const each = () => {
      p.values["E:SIMULATION TIME"] = sim += 1;
    };
    p.fly(60, START, { each });
    p.fly(when, STEADY, { each });
    p.values["E:ZULU TIME"] += hours * 3600;
    p.fly(700 - when, at(80, 110), { each });
    p.fly(900, STEADY, { each });
    while (p.values["PLANE LONGITUDE"] < 8) {
      p.fly(1, {}, { each });
    }
    p.fly(5, LAND, { each });
    p.fly(30, TAXI, { each });
    return p;
  };
  for (const when of [300, 632, 640]) {
    const as = run(0, when);
    const set = run(2, when);
    assert.deepEqual(set.text(), as.text(), when);
    const later = (line) =>
      line.replace(/1(\d):/g, (_, h) => "1" + (Number(h) + 2) + ":");
    assert.deepEqual(set.points(), as.points().map(later), when);
  }
});

test("a route saved again in the air: its points are those of the one taken off with, unless it lacks one", () => {
  const run = (points) => {
    const p = pilot(BY);
    p.fly(60, START);
    flyTo(p, 7.3, STEADY);
    p.take(Object.assign({}, BY, { id: "again", points }));
    flyTo(p, 7.52, STEADY);
    flyTo(p, 8, at(80, 110));
    p.fly(5, LAND);
    p.fly(30, TAXI);
    return p;
  };
  const [from, mid, end] = BY.points;
  const as = run(BY.points);
  assert.match(as.points()[1], /\| 10:11Z \/ 10:12Z \| \u22121 \|/);
  assert.match(as.points()[2], /\| \+4 \|/);
  // One more in it.
  const more = { lat: 50, lon: 7.7, levelFt: 5500 };
  assert.deepEqual(run([from, mid, more, end]).points(), as.points());
  // Another in place of the middle one: no points, the flight's own.
  const other = run([from, more, end]);
  assert.deepEqual(other.points(), []);
  assert.equal(other.text()[1], "headwind +4 min");
});

test("the fuel used counts on until the engine stops, and is told anew only as a tenth of it changes", () => {
  const p = pilot(ROUTE);
  const sets = [];
  const { flown } = p.measured;
  const set = flown.set;
  flown.set = (v) => {
    if (v !== flown.get()) {
      sets.push(v);
    }
    set(v);
  };
  flight(p);
  const row = () => p.text().find((line) => /^Fuel used/.test(line));
  const first = row();
  const n = sets.length;
  // 0.1 L in 48 s at 2 gal/h, 0.1 gal in 180.
  p.fly(180, { "GROUND VELOCITY": 0 });
  assert.notEqual(row(), first);
  assert.ok(sets.length > n && sets.length <= n + 6, sets.length - n);
  p.fly(1, STOP);
  const stopped = p.flown();
  p.values["FUEL TOTAL QUANTITY"] = 40;
  p.fly(60, {});
  assert.equal(p.flown(), stopped);
  // Fuel added before the engine stops: not known any more.
  const q = pilot(ROUTE);
  flight(q);
  assert.notEqual(q.flown().fuelGal, null);
  q.values["FUEL TOTAL QUANTITY"] += 5;
  q.fly(5, {});
  assert.equal(q.flown().fuelGal, null);
});

test("the fuel flow is told where the tanks lost over 10 % more or less, and then nothing to type into the cruise profile", () => {
  const run = (share, route = ROUTE) => {
    const p = pilot(route);
    const burn = (set) => ({ burn: set["ENG FUEL FLOW GPH:1"] * share });
    p.fly(60, START, burn(START));
    p.fly(1160, CRUISE, burn(CRUISE));
    p.fly(5, LAND, burn(LAND));
    p.fly(30, TAXI, burn(LAND));
    return p.text().join("\n");
  };
  for (const share of [0.91, 1.09]) {
    assert.doesNotMatch(run(share), /tanks/, share);
    assert.match(run(share), /To plan with it/, share);
  }
  for (const share of [0.89, 1.11]) {
    assert.match(
      run(share),
      /\nWhat the tanks lost: the fuel flow says 10\.[12] L \(2\.7 gal\)\n/,
      share,
    );
    assert.match(
      run(share),
      /\nBy the tanks: the fuel flow says 31\.0 L\/h \(8\.2 gal\/h\)$/,
      share,
    );
    assert.doesNotMatch(run(share), /To plan with it/, share);
  }
  // In its own unit alone where that is US gallons.
  assert.match(
    run(1.2, Object.assign({}, ROUTE, { fuelShown: "USG" })),
    /the fuel flow says 2\.7 gal\n[^]*the fuel flow says 8\.2 gal\/h$/,
  );
  // Also of a flight by no route.
  assert.match(
    run(1.2, null),
    /\nFuel used .*What the tanks lost: [^]*By the tanks: the fuel flow says/,
  );
  // Under half of the flow, no cruise is measured: the fuel used says why.
  const half = run(0.4);
  assert.match(half, /What the tanks lost: the fuel flow says/);
  assert.doesNotMatch(half, /Cruise|Fuel burn/);
  // A sim without a fuel flow says nothing against the tanks.
  const p = pilot(ROUTE);
  const none = { "ENG FUEL FLOW GPH:1": 0 };
  p.fly(60, Object.assign({}, START, none), { burn: 2 });
  p.fly(1160, Object.assign({}, CRUISE, none), { burn: 8.2 });
  p.fly(35, Object.assign({}, LAND, none), { burn: 2 });
  p.fly(5, TAXI);
  assert.match(p.text().join("\n"), /Fuel used/);
  assert.doesNotMatch(p.text().join("\n"), /tanks/);
});

test("the fuel flow against the tanks stands at the fuel used, in the table and without one", () => {
  for (const [route, want] of [
    [
      ROUTE,
      /<tr><td>Fuel used .*?<\/tr><tr[^>]*><td colspan="4" class="sdc-warn">What the tanks lost: /,
    ],
    [
      null,
      /Fuel used<\/div>(?:(?!sdc-figure).)*<span class="sdc-warn">What the tanks lost: /,
    ],
  ]) {
    const p = pilot(route);
    p.fly(60, START);
    p.fly(1160, CRUISE, { burn: 10 });
    p.fly(5, LAND);
    p.fly(30, TAXI);
    const html = p.scope.landedHtml(p.tracker.times, null, p.flown());
    assert.match(html, want);
    assert.equal(html.split("What the tanks lost").length, 2);
  }
});

test("each row's difference is that of the values as shown, also of a planned one between two tenths", () => {
  // 31.15 is just below it as a number, and shows as 31.1.
  for (const burn of [31.15, 30.85, 26.05, 28.45]) {
    const entries = [{ levelFt: 5500, kt: 110, burn }];
    const performance = Object.assign({}, ROUTE.performance, { entries });
    const p = pilot(Object.assign({}, ROUTE, { performance }));
    flight(p);
    const row = p.text().find((line) => /^Fuel burn/.test(line));
    const [, flown, plan, by] = row
      .split(" | ")
      .map((text) => Number(text.replace("\u2212", "-")));
    assert.equal((flown - plan).toFixed(1), by.toFixed(1), row);
  }
});

test("what to type into the cruise profile only where the cruise is over 3 % or 5 % off it", () => {
  const run = (kt, gph) => {
    const p = pilot(ROUTE);
    p.fly(60, START);
    p.fly(1200, at(kt, kt, { "ENG FUEL FLOW GPH:1": gph }));
    p.fly(5, LAND);
    p.fly(30, TAXI);
    return p.text().find((line) => /^To plan/.test(line)) || "";
  };
  // 110 kt and 26 L/h, which are 6.87 gal/h.
  assert.equal(run(113.2, 6.87), "");
  assert.equal(run(110, 7.2), "");
  assert.equal(
    run(113.4, 6.87),
    "To plan with it, type 113 kt TAS and 26.0 L/h at 5,500 ft into SkyDemon's cruise profile Normal",
  );
  assert.match(run(106.6, 6.87), /type 107 kt TAS/);
  assert.match(run(110, 7.23), /and 27\.4 L\/h/);
  assert.match(run(110, 6.5), /and 24\.6 L\/h/);
});

test("the cruise profile flown, where another than planned with fits: what to type into that one, or that nothing is", () => {
  const profile = (cruise, kt, burn, trueAirspeed = true) => ({
    cruise,
    trueAirspeed,
    entries: [{ levelFt: 0, kt, burn }],
  });
  // Flown at 118 kt true, 108 indicated, and 8.2 gal/h, 31.0 L/h, planned as
  // more says; the hint without what to type, and what that is into.
  const said = (others, more) => {
    const performance = Object.assign({}, ROUTE.performance, { others }, more);
    const p = pilot(Object.assign({}, ROUTE, { performance }));
    flight(p);
    const line = p.text().find((l) => /^(You flew|To plan)/.test(l)) || "";
    // Its number and the percent sign stay on one line.
    assert.doesNotMatch(line, / %/);
    return line
      .replaceAll("\u00a0", " ")
      .replace(/type .* into SkyDemon's cruise profile/, "type");
  };
  const typed = (name) => "To plan with it, type " + name;
  const flew = (name, at = "at about") =>
    "You flew " + at + " " + name + ", planned with Normal. ";
  const fits = "Plan with the one flown: its figures fit, nothing to type";
  const SLOW = profile("55 %", 100, 22);
  for (const [name, want, others, more] of [
    ["no others", typed("Normal"), undefined],
    ["none that fits", typed("Normal"), [SLOW, profile("90 %", 125, 36)]],
    ["one that fits", flew("75 %") + fits, [SLOW, profile("75 %", 117, 30.5)]],
    [
      "one whose speed is off",
      flew("75 %") + typed("75 %"),
      [profile("75 %", 114, 30.5)],
    ],
    [
      "one whose burn is off, but far less than the planned one's",
      flew("75 %") + typed("75 %"),
      [profile("75 %", 118, 28.8)],
    ],
    [
      "one hardly nearer than the planned one",
      typed("Normal"),
      [profile("75 %", 118, 34.5)],
    ],
    [
      "by a word",
      flew("Fast", "about as with") + fits,
      [profile("Fast", 117, 30.5)],
    ],
    [
      "by indicated airspeed",
      flew("75 %") + fits,
      [profile("75 %", 107, 30.5, false)],
    ],
    [
      "an indicated airspeed that is a true one's",
      flew("75 %") + typed("75 %"),
      [profile("75 %", 113, 30.5, false)],
    ],
    // Flown as fast as planned, only the sim's aircraft burns more.
    [
      "the burn of one, the speed of the planned one",
      typed("Normal"),
      [profile("75 %", 128, 31)],
      { entries: [{ levelFt: 0, kt: 118, burn: 26 }] },
    ],
    [
      "twins of nearly the same burn: by the speed",
      flew("75 % (23)") + fits,
      [profile("75 % (25)", 112, 31), profile("75 % (23)", 118, 30.7)],
    ],
    [
      "twins of the same figures: the first",
      flew("75 % (25)") + fits,
      [profile("75 % (25)", 117, 31), profile("75 % (23)", 117, 31)],
    ],
    [
      "a twin of the planned one, which fits",
      "",
      [profile("75 %", 118, 31)],
      { entries: [{ levelFt: 0, kt: 117, burn: 30 }] },
    ],
    [
      "without airspeeds",
      flew("75 %") + fits,
      [profile("75 %", 0, 31)],
      { entries: [{ levelFt: 0, kt: 0, burn: 26 }] },
    ],
    [
      "planned without a burn",
      typed("Normal"),
      [profile("75 %", 118, 31)],
      {
        entries: [{ levelFt: 0, kt: 110, burn: 0 }],
      },
    ],
    [
      "without entries",
      typed("Normal"),
      [{ cruise: "75 %", trueAirspeed: true, entries: null }],
    ],
  ]) {
    assert.equal(said(others, more), want, name);
  }
  // As typed, each in its own unit.
  const performance = Object.assign({}, ROUTE.performance, {
    others: [profile("<i>", 102, 30, false)],
  });
  const p = pilot(Object.assign({}, ROUTE, { performance }));
  flight(p);
  assert.equal(
    p.text().find((l) => /^You flew/.test(l)),
    "You flew about as with &lt;i&gt;, planned with Normal. To plan with it," +
      " type 108 KIAS and 31.0 L/h at 5,500 ft into SkyDemon's cruise profile &lt;i&gt;",
  );
  // Nor any where the fuel flow says another burn than the tanks.
  const off = pilot(Object.assign({}, ROUTE, { performance }));
  off.fly(60, START);
  off.fly(1160, CRUISE, { burn: 10 });
  off.fly(5, LAND);
  off.fly(30, TAXI);
  assert.doesNotMatch(off.text().join(), /You flew|To plan/);
});

/** Lands p with the wind given, rolling at gs on track. */
function touch(p, wind, more) {
  p.fly(
    8,
    Object.assign(
      {},
      LAND,
      {
        "PLANE ALT ABOVE GROUND": 0,
        "AMBIENT WIND DIRECTION": wind[0],
        "AMBIENT WIND VELOCITY": wind[1],
        "GPS GROUND TRUE TRACK": 270,
      },
      more,
    ),
  );
}

test("the touchdown: its speed right before it, the wind across from either side and from ahead or behind", () => {
  const land = (wind, more) => {
    const p = pilot(null);
    p.fly(10, START);
    p.fly(120, CRUISE);
    p.fly(5, { "AIRSPEED INDICATED": 58.4, "PLANE ALT ABOVE GROUND": 8 });
    // The indicated airspeed falls as it brakes.
    touch(p, wind, Object.assign({ "AIRSPEED INDICATED": 40 }, more));
    p.fly(10, TAXI);
    return p.landing()[1];
  };
  const said = (rest) => "180 ft/min \u00b7 58 KIAS" + rest;
  const across = " \u00b7 6 kt crosswind \u00b7 10 kt ";
  assert.equal(land([300, 12]), said(across + "headwind"));
  assert.equal(land([240, 12]), said(across + "headwind"));
  assert.equal(land([120, 12]), said(across + "tailwind"));
  // Straight down, e.g. a helicopter: its way isn't a runway's.
  assert.equal(land([300, 12], { "GROUND VELOCITY": 19 }), said(""));
  // What the sim doesn't say is left out.
  assert.equal(land([300, NaN]), said(""));
  assert.equal(land([300, 12], { "GPS GROUND TRUE TRACK": null }), said(""));
});

test("several landings, each with its touchdown, the latest eight, a bounce being one", () => {
  const circuits = (n, last) => {
    const p = pilot(ROUTE);
    p.fly(10, START);
    for (let i = 0; i < n; i++) {
      p.fly(300, Object.assign({}, CRUISE, { "INDICATED ALTITUDE": 1500 }));
      p.fly(5, { "AIRSPEED INDICATED": 50 + i, "PLANE ALT ABOVE GROUND": 8 });
      touch(p, i === 0 ? [120, 12] : [300, 12], {
        "PLANE TOUCHDOWN NORMAL VELOCITY": -(i + 1),
      });
    }
    if (last) {
      last(p);
    }
    p.fly(10, TAXI);
    return p;
  };
  const p = circuits(4);
  const lines = p.text();
  const from = lines.indexOf("Landings");
  const table = lines.slice(
    from + 1,
    lines.findIndex((line) => /^Flight time/.test(line)),
  );
  assert.deepEqual(table, [
    "| Touchdown / ft/min | Speed / KIAS | Crosswind / kt | Headwind / kt",
    "10:05Z | 60 | 50 | 6 | \u221210",
    "5 of 5 stars: Very soft",
    "10:10Z | 120 | 51 | 6 | 10",
    SOFT,
    "10:15Z | 180 | 52 | 6 | 10",
    SOFT,
    "10:20Z | 240 | 53 | 6 | 10",
    "4 of 5 stars: Firm",
  ]);
  assert.equal(from, 0);
  assert.doesNotMatch(lines.join("\n"), /planned/);
  assert.equal(p.flown().planned, null);
  const html = p.scope.landedHtml(p.tracker.times, null, p.flown());
  assert.match(html, /4 landings/);
  // Each unit as wide as its cell, see .sdc-pos in style.css.
  assert.match(html, /<td>Speed<div class="sdc-pos">KIAS<\/div><\/td>/);
  assert.doesNotMatch(html, /<td>[^<]*<div>/);

  // The sim's clock set on an hour in the last: all their times with it.
  const set = circuits(4, (q) => {
    let by = 0;
    Object.defineProperty(q.values, "E:SIMULATION TIME", {
      get: () => q.values["E:ZULU TIME"] - by,
    });
    q.fly(1, {});
    q.values["E:ZULU TIME"] += by = 3600;
    q.fly(1, {});
  });
  assert.deepEqual(
    set.text().slice(from + 2),
    lines.slice(from + 2).map((line) => line.replace(/^10/, "11")),
  );

  // It bounced on the last: one landing, with its hardest touchdown, and the
  // speed and the wind of its first.
  const b = circuits(2, (q) => {
    q.fly(2, {
      "SIM ON GROUND": 0,
      "PLANE ALT ABOVE GROUND": 20,
      "AIRSPEED INDICATED": 44,
    });
    q.fly(8, {
      "SIM ON GROUND": 1,
      "AMBIENT WIND DIRECTION": 120,
      "PLANE TOUCHDOWN NORMAL VELOCITY": -5,
    });
  });
  assert.deepEqual(
    plain(b.flown().landings).map((l) => [l.fpm, l.kias, Math.round(l.head)]),
    [
      [60, 50, -10],
      [300, 51, 10],
    ],
  );

  assert.ok(b.text().includes("3 of 5 stars: Firm, bounced once"));

  const ten = circuits(10);
  assert.equal(ten.flown().landings.length, 10);
  const rows = ten.text().filter((line) => /^\d\d:\d\dZ/.test(line));
  assert.equal(rows.length, 8);
  assert.match(rows[7], /\| 600 \| 59 /);

  // A value the sim lacks.
  const none = circuits(2, (q) => {
    q.fly(100, CRUISE);
    q.fly(5, { "AIRSPEED INDICATED": NaN, "PLANE ALT ABOVE GROUND": 8 });
    touch(q, [300, NaN]);
  });
  const landed = none.text().filter((line) => /^\d\d:\d\dZ/.test(line));
  assert.match(landed.at(-1), /Z \| 180 \| \u2013 \| \u2013 \| \u2013$/);
});

test("MSFS's unlimited fuel leaves the time, the way and the touchdown in the table", () => {
  const p = pilot(BY);
  p.values["UNLIMITED FUEL"] = 1;
  p.fly(60, START, { burn: 0 });
  flyTo(p, 8, Object.assign({}, STEADY, { "ENG FUEL FLOW GPH:1": 8 }));
  p.fly(5, LAND);
  p.fly(30, TAXI);
  assert.deepEqual(p.text(), [
    "Flight time | 0:21 | 0:21 | 0",
    "Distance NM | 39 | 39 | 0",
  ]);
  for (const line of p.points()) {
    assert.match(line, /\| \u2013/);
  }
});

/** What is measured of cruise flown as fly has it, a level a line. */
function cruiseOf(fly) {
  const p = pilot(null);
  p.fly(60, START);
  fly(p);
  p.fly(10, LAND);
  p.fly(10, TAXI);
  return plain(p.flown().levels).map(
    (l) =>
      l.altFt +
      " ft " +
      Math.round(l.kt) +
      " kt " +
      l.gph.toFixed(1) +
      " gal/h " +
      l.minutes +
      " min",
  );
}

test("cruise is measured only where it is steady for five minutes", () => {
  const alt = "INDICATED ALTITUDE";
  const kt = "AIRSPEED TRUE";
  // Not of four and a half minutes, nor of what is left of a minute.
  assert.deepEqual(
    cruiseOf((p) => p.fly(270, CRUISE)),
    [],
  );
  assert.deepEqual(
    cruiseOf((p) => p.fly(310, CRUISE)),
    ["5500 ft 118 kt 8.2 gal/h 5 min"],
  );
  // Nor in a climb, however slow, or while it gathers speed.
  assert.deepEqual(
    cruiseOf((p) =>
      p.fly(1200, CRUISE, { each: () => (p.values[alt] += 60 / 60) }),
    ),
    [],
  );
  assert.deepEqual(
    cruiseOf((p) => {
      p.fly(300, CRUISE, { each: (t) => (p.values[kt] = 70 + t / 6.25) });
      p.fly(300, CRUISE);
    }),
    ["5500 ft 118 kt 8.2 gal/h 5 min"],
  );
  // A power setting changed starts anew.
  assert.deepEqual(
    cruiseOf((p) => {
      p.fly(240, CRUISE);
      p.fly(240, Object.assign({}, CRUISE, { "ENG FUEL FLOW GPH:1": 6 }));
    }),
    [],
  );
  // Gusts and a hand-flown altitude don't.
  assert.deepEqual(
    cruiseOf((p) =>
      p.fly(600, CRUISE, {
        each: (t) => {
          p.values[kt] = 118 + 5 * Math.sin(t / 5);
          p.values[alt] = 5500 + 80 * Math.sin(t / 40);
        },
      }),
    ),
    ["5500 ft 118 kt 8.2 gal/h 10 min"],
  );
});

test("each altitude cruised at is measured, once, by its longest stretch", () => {
  assert.deepEqual(
    cruiseOf((p) => {
      p.fly(600, CRUISE);
      p.fly(480, Object.assign({}, CRUISE, { "INDICATED ALTITUDE": 9500 }));
      p.fly(60, CRUISE, { each: () => (p.values["INDICATED ALTITUDE"] -= 60) });
      p.fly(
        360,
        Object.assign({}, CRUISE, {
          "INDICATED ALTITUDE": 5400,
          "AIRSPEED TRUE": 100,
        }),
      );
    }),
    ["5500 ft 118 kt 8.2 gal/h 10 min", "9500 ft 118 kt 8.2 gal/h 8 min"],
  );
});

test("cruise below sea level isn't measured, nor does it keep others from it", () => {
  assert.deepEqual(
    cruiseOf((p) => {
      p.fly(600, Object.assign({}, CRUISE, { "INDICATED ALTITUDE": -100 }));
      p.fly(480, Object.assign({}, CRUISE, { "INDICATED ALTITUDE": 3000 }));
    }),
    ["3000 ft 118 kt 8.2 gal/h 8 min"],
  );
});

test("of more than 8 altitudes the ones held longest are measured", () => {
  const levels = cruiseOf((p) => {
    for (let ft = 2500; ft <= 9500; ft += 1000) {
      // The second one the shortest.
      const sec = ft === 3500 ? 300 : 360;
      p.fly(sec, Object.assign({}, CRUISE, { "INDICATED ALTITUDE": ft }));
    }
    p.fly(3600, Object.assign({}, CRUISE, { "INDICATED ALTITUDE": 11500 }));
  });
  assert.deepEqual(
    levels.map((l) => l.replace(/ ft.* gal\/h/, " ft")),
    [
      "2500 ft 6 min",
      "4500 ft 6 min",
      "5500 ft 6 min",
      "6500 ft 6 min",
      "7500 ft 6 min",
      "8500 ft 6 min",
      "9500 ft 6 min",
      "11500 ft 60 min",
    ],
  );
});

test("an active pause is no cruise, however long, but doesn't end one", () => {
  // The sim's clock, the speeds and the tanks go on, the aircraft stands.
  const pause = (p, sec) => {
    const lon = p.values["PLANE LONGITUDE"];
    p.fly(sec, {}, { each: () => (p.values["PLANE LONGITUDE"] = lon) });
  };
  assert.deepEqual(
    cruiseOf((p) => {
      for (let ft = 1000; ft < 2200; ft += 10) {
        p.fly(1, Object.assign({}, CRUISE, { "INDICATED ALTITUDE": ft }));
      }
      pause(p, 400);
      p.fly(360, CRUISE);
    }),
    ["5500 ft 118 kt 8.2 gal/h 6 min"],
  );
  assert.deepEqual(
    cruiseOf((p) => {
      p.fly(181, CRUISE);
      pause(p, 400);
      p.fly(181, CRUISE);
    }),
    ["5500 ft 118 kt 8.2 gal/h 6 min"],
  );
});

test("a pause adds nothing to the cruise, nor does a clock set", () => {
  assert.deepEqual(
    cruiseOf((p) => {
      p.fly(240, CRUISE);
      p.fly(0, CRUISE, { step: 0, looks: 600 });
    }),
    [],
  );
  // The sim's time of day set an hour on, after four minutes and again
  // after four.
  const set = (hours) =>
    cruiseOf((p) => {
      let sim = 1000;
      const each = () => {
        p.values["E:SIMULATION TIME"] = sim += 1;
      };
      p.fly(240, CRUISE, { each });
      p.values["E:ZULU TIME"] += hours * 3600;
      p.fly(240, CRUISE, { each });
    });
  assert.deepEqual(set(0), ["5500 ft 118 kt 8.2 gal/h 8 min"]);
  assert.deepEqual(set(1), set(0));
  assert.deepEqual(set(-1), set(0));
});

test("unlimited fuel, no fuel and a wild fuel flow measure nothing", () => {
  assert.deepEqual(
    cruiseOf((p) => p.fly(900, CRUISE, { burn: 0 })),
    [],
  );
  assert.deepEqual(
    cruiseOf((p) => p.fly(900, CRUISE, { burn: 30 })),
    [],
  );
  assert.deepEqual(
    cruiseOf((p) => {
      p.fly(240, CRUISE);
      p.values["FUEL TOTAL QUANTITY"] += 10;
      p.fly(270, CRUISE);
    }),
    [],
  );
  assert.deepEqual(
    cruiseOf((p) => {
      p.fly(240, CRUISE);
      p.values["FUEL TOTAL QUANTITY"] -= 10;
      p.fly(270, CRUISE);
    }),
    [],
  );
});

test("MSFS's unlimited fuel, also for a while, leaves out the fuel used and the cruise it was on in", () => {
  // On for these seconds of the cruise, in which the tanks still fall a
  // little, as some aircraft's do.
  for (const [from, to, levels] of [
    [0, 1160, 0],
    [0, 60, 1],
    [500, 560, 1],
  ]) {
    const p = pilot(ROUTE);
    p.fly(60, START);
    p.fly(120, TAXI);
    p.fly(1160, CRUISE, {
      each: (t) => {
        p.values["UNLIMITED FUEL"] = t >= from && t < to ? 1 : 0;
      },
    });
    p.values["UNLIMITED FUEL"] = 0;
    p.fly(5, LAND);
    p.fly(30, TAXI);
    p.fly(5, STOP);
    const what = from + " to " + to;
    assert.equal(p.flown().fuelGal, null, what);
    assert.equal(p.flown().levels.length, levels, what);
    for (const l of p.flown().levels) {
      assert.ok(Math.abs(l.gph - 8.2) < 0.01, what + ": " + l.gph);
    }
  }
});

test("cruise is measured by the sim's time, at a faster rate and past midnight", () => {
  assert.deepEqual(
    cruiseOf((p) => {
      p.values["E:ZULU TIME"] = 86000;
      p.fly(1200, CRUISE, { step: 8 });
    }),
    ["5500 ft 118 kt 8.2 gal/h 19 min"],
  );
});

/** SkyDemonConnect answering each request with the next of answers. */
function connect(answers) {
  const asked = [];
  let now = 1000000;
  return {
    asked,
    later: (ms) => {
      now += ms;
    },
    globals: {
      Date: class extends Date {
        static now() {
          return now;
        }
      },
      fetch: (url, options) => {
        asked.push({ url, options });
        const status = answers.length > 1 ? answers.shift() : answers[0];
        if (status === 0) {
          return Promise.reject(new TypeError("Failed to fetch"));
        }
        return Promise.resolve({
          ok: status === 204,
          status,
          headers: { get: () => null },
          text: () => Promise.resolve(status === 204 ? "" : "no"),
        });
      },
    },
  };
}

test("the cruise measured goes to SkyDemonConnect once landed", async () => {
  const net = connect([204]);
  const p = pilot(ROUTE, net.globals);
  p.values.TITLE = "Test Trainer";
  flight(p);
  await settle();
  p.fly(5, STOP);
  net.later(3600000);
  p.fly(120, {});
  await settle();
  assert.equal(net.asked.length, 1);
  const { url, options } = net.asked[0];
  assert.match(url, /^http:\/\/127\.0\.0\.1:49080\/measured(\?|$)/);
  assert.equal(options.method, "POST");
  assert.equal(options.headers["Skydemonconnect-File"], "1");
  const body = JSON.parse(options.body);
  assert.equal(body.title, "Test Trainer");
  assert.equal(body.levels.length, 1);
  assert.deepEqual(Object.keys(body.levels[0]), [
    "altFt",
    "kt",
    "gph",
    "minutes",
  ]);
  assert.equal(body.levels[0].altFt, 5500);

  // Nothing measured, nothing sent.
  const quiet = connect([204]);
  const q = pilot(ROUTE, quiet.globals);
  q.fly(60, START);
  q.fly(120, CRUISE);
  q.fly(10, LAND);
  q.fly(10, TAXI);
  await settle();
  assert.equal(quiet.asked.length, 0);
});

test("the cruise measured is sent again until it is taken, a few times", async () => {
  const minutes = async (p, net, n) => {
    for (let i = 0; i < n; i++) {
      await settle();
      net.later(60000);
      p.fly(1, {});
    }
    await settle();
  };
  for (const [name, answers, want] of [
    ["no answer, then taken", [0, 503, 429, 204], 4],
    ["never answers", [0], 10],
    // As from an older SkyDemonConnect.
    ["refused", [404], 1],
  ]) {
    const net = connect(answers);
    const p = pilot(ROUTE, net.globals);
    flight(p);
    // Not again within the minute.
    for (let i = 0; i < 3; i++) {
      await settle();
      p.fly(1, {});
    }
    await settle();
    assert.equal(net.asked.length, 1, name);
    await minutes(p, net, 20);
    assert.equal(net.asked.length, want, name);
  }
});
