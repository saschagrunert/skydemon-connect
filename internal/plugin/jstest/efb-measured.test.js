// Unit tests of what the EFB app measures of a flight, see Measured: its
// summary after the landing, and the cruise, which it hands over to
// SkyDemonConnect. See load.js and efb-helpers.js.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { plain, settle } = require("./load.js");
const { app } = require("./efb-helpers.js");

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
  // What the page says of it, see landedHtml: the flight's figures on one
  // line, without the block times, then a line for each altitude of the
  // cruise, and the hint.
  const text = () => {
    const [flight, cruise = ""] = scope
      .landedHtml(tracker.times, null, flown())
      .replace(/Block time.*?sdc-figure">/, "")
      .replace(/<div class="sdc-rule">.*?(?=<div class="sdc-head">|$)/, "")
      .replace(/<span class="sdc-sep">[^<]*<\/span>/g, ". ")
      .replace(/&#39;/g, "'")
      .split('<div class="sdc-head">Cruise measured</div>');
    const figures = (html) =>
      html
        .split('<div class="sdc-figure">')
        .slice(1)
        .map((f) => {
          const [label, value, note] = f
            .replace('<div class="sdc-hint">', "</div>".repeat(4))
            .split("</div>")
            .map((t) => t.replace(/<[^>]*>/g, ""));
          return label + " " + value + (note ? " (" + note + ")" : "");
        });
    const hint = /<div class="sdc-hint">([^<]*)</.exec(cruise);
    return [figures(flight).join("|")]
      .concat(figures(cruise))
      .concat(hint ? [hint[1]] : []);
  };
  look();
  return { values, scope, tracker, measured, fly, take, flown, text };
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
  // Not the fuel yet, before the engines stop. 1160 s, and 38.6 NM at 110
  // kt; 180 ft/min of 3 ft/s, whatever its sign.
  assert.equal(
    p.text()[0],
    "Flight time 0:19 (planned 0:21)|Touchdown 180 ft/min",
  );
  const planned = plain(p.flown().planned);
  assert.ok(Math.abs(planned.sec - 1263) < 5, planned.sec);

  const before = p.values["FUEL TOTAL QUANTITY"];
  p.fly(5, STOP);
  assert.equal(p.values["FUEL TOTAL QUANTITY"], before);
  // 60 s and 120 s at 2 gal/h, 1160 s at 8.2, 35 s at 2; planned 9.1 L of
  // the leg and 4 L to taxi.
  assert.equal(
    p.text()[0],
    "Flight time 0:19 (planned 0:21)|Fuel used 10.5 L (planned 13.1 L)|Touchdown 180 ft/min",
  );

  // Refuelled at the stand, it stays; the next engine start begins anew.
  p.values["FUEL TOTAL QUANTITY"] = 40;
  p.fly(60, {});
  assert.match(p.text()[0], /Fuel used 10\.5 L /);
  p.fly(1, START);
  assert.equal(p.flown(), null);
  assert.deepEqual(p.text(), [""]);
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
    assert.equal(
      p.text()[0],
      "Flight time 0:19 (planned 0:21)|Touchdown 180 ft/min",
      name,
    );
  }
  // Refuelled a little each second, as by a truck.
  const p = pilot(ROUTE);
  p.fly(60, START, { burn: -100 });
  flight(p);
  p.fly(5, STOP);
  assert.doesNotMatch(p.text()[0], /Fuel used/);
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
  assert.equal(p.text()[0].split("|")[0], "Flight time 0:20 (planned 0:21)");
  assert.equal(p.flown().route, ROUTE);
  assert.equal(p.flown().fuelGal, null);
});

test("without the route flown, the flight alone, in litres and gallons", () => {
  const p = pilot(null);
  flight(p);
  p.fly(5, STOP);
  assert.equal(
    p.text()[0],
    "Flight time 0:19|Fuel used 10.5 L (2.8 gal)|Touchdown 180 ft/min",
  );

  // Landed elsewhere, the route planned another flight.
  const q = pilot(ROUTE);
  q.fly(60, START);
  q.fly(120, TAXI);
  q.fly(600, CRUISE);
  q.fly(10, LAND);
  q.fly(30, TAXI);
  assert.equal(q.text()[0], "Flight time 0:10|Touchdown 180 ft/min");

  // Taken off elsewhere, too.
  const r = pilot(ROUTE);
  r.values["PLANE LONGITUDE"] = 7.5;
  r.fly(60, START);
  r.fly(570, CRUISE);
  r.fly(5, LAND);
  r.fly(30, TAXI);
  assert.equal(r.text()[0], "Flight time 0:10|Touchdown 180 ft/min");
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
  assert.match(p.text()[0], /^Flight time 0:19 \(planned 0:21\)\|/);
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
    [30, "Flight time 0:32|Fuel used 15.8 L (4.2 gal)|Touchdown 240 ft/min"],
    // A turnaround, the engines running.
    [
      600,
      "Flight time 0:10 (planned 0:11)|Fuel used 5.2 L (planned 8.6 L)|Touchdown 240 ft/min",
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
    assert.equal(p.text()[0], first, stand + " s");
  }
});

test("in the units the route shows fuel in", () => {
  const p = pilot(Object.assign({}, ROUTE, { fuelShown: "USG" }));
  flight(p);
  p.fly(5, STOP);
  assert.match(p.text()[0], /Fuel used 2\.8 gal \(planned 3\.5 gal\)/);
  assert.match(
    p.text()[1],
    /^At 5,500 ft, over 19 min 118 kt TAS, 8\.2 gal\/h \(SkyDemon's Normal: 110 kt TAS, 6\.9 gal\/h\)$/,
  );
});

test("a touch and go sums nothing up, and the last touchdown counts", () => {
  const p = pilot(ROUTE);
  p.fly(60, START);
  p.fly(120, TAXI);
  p.fly(600, CRUISE);
  // Rolls through at 50 kt.
  p.fly(20, LAND);
  assert.equal(p.flown(), null);
  p.fly(560, CRUISE);
  // A bounce: the second touchdown is the one that counts, also where the
  // sim tells it a moment late.
  p.fly(2, LAND);
  p.fly(2, { "SIM ON GROUND": 0 });
  p.fly(2, { "SIM ON GROUND": 1 });
  p.fly(1, TAXI);
  assert.equal(p.flown(), null);
  p.fly(10, { "PLANE TOUCHDOWN NORMAL VELOCITY": 1.5 });
  // From the takeoff to the last landing, as the block times: more than
  // the route planned.
  assert.equal(p.text()[0], "Flight time 0:20|Touchdown 90 ft/min");

  // Stopped and taken off again: nothing, until the next landing.
  p.fly(60, CRUISE);
  assert.equal(p.flown(), null);

  // A bounce whose second touchdown the sim doesn't note keeps the first.
  p.fly(2, Object.assign({}, LAND, { "PLANE TOUCHDOWN NORMAL VELOCITY": -4 }));
  p.fly(2, { "SIM ON GROUND": 0, "PLANE ALT ABOVE GROUND": 10 });
  p.fly(10, { "SIM ON GROUND": 1 });
  p.fly(10, TAXI);
  assert.match(p.text()[0], /Touchdown 240 ft\/min$/);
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
  assert.match(p.text()[0], /^Flight time 0:19 \(planned 0:21\)\|/);
});

test("no touchdown without the sim's figure, no flight time without a takeoff", () => {
  const p = pilot(ROUTE);
  p.fly(60, START);
  p.fly(180, CRUISE);
  p.fly(10, Object.assign({}, LAND, { "PLANE TOUCHDOWN NORMAL VELOCITY": 0 }));
  p.fly(10, TAXI);
  assert.deepEqual(p.text(), ["Flight time 0:03"]);

  // Started in the air.
  const air = pilot(null);
  Object.assign(air.values, START, CRUISE);
  air.tracker.reset();
  air.fly(200, CRUISE);
  air.fly(10, LAND);
  air.fly(10, TAXI);
  air.fly(5, STOP);
  assert.deepEqual(air.text(), ["Touchdown 180 ft/min"]);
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
    assert.ok(Math.abs(p.flown().fuelGal - used) < 0.01, p.flown().fuelGal);
    assert.match(p.text()[0], /^Flight time 0:10\|/);
  }
});

test("steady cruise is measured, beside SkyDemon's own", () => {
  const p = pilot(ROUTE);
  flight(p);
  assert.deepEqual(p.text().slice(1), [
    "At 5,500 ft, over 19 min 118 kt TAS, 31.0 L/h (8.2 gal/h)" +
      " (SkyDemon's Normal: 110 kt TAS, 26.0 L/h (6.9 gal/h))",
    "For the weight, power and temperature flown. To plan with it, type" +
      " it into the cruise profile of your SkyDemon aircraft.",
  ]);

  // By the tanks, not the engines' fuel flow, which it says where it is off.
  const q = pilot(null);
  q.fly(60, START);
  q.fly(1160, CRUISE, { burn: 10 });
  q.fly(10, LAND);
  q.fly(10, TAXI);
  assert.equal(
    q.text()[1],
    "At 5,500 ft, over 19 min 118 kt TAS, 37.9 L/h (10.0 gal/h)" +
      " (by the tanks; the fuel flow says 31.0 L/h (8.2 gal/h))",
  );

  // With the gallons also of a route in kg: 26 kg/h of 6 lb a gallon.
  const kg = pilot(Object.assign({}, ROUTE, { fuelUnit: "kg" }));
  flight(kg);
  assert.equal(
    kg.text()[1],
    "At 5,500 ft, over 19 min 118 kt TAS, 22.3 kg/h (8.2 gal/h)" +
      " (SkyDemon's Normal: 110 kt TAS, 26.0 kg/h)",
  );

  // In the airspeed SkyDemon's profile has.
  const ias = Object.assign({}, ROUTE.performance, { trueAirspeed: false });
  const r = pilot(Object.assign({}, ROUTE, { performance: ias }));
  flight(r);
  assert.match(
    r.text()[1],
    /^At 5,500 ft, over 19 min 108 KIAS, .* \(SkyDemon's Normal: 110 KIAS,/,
  );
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
