// Unit tests of the cruise flown beside the one planned: in flight, see
// Tracker.besidePlan, and before the next one, by what was measured, see
// cruise-before.js. See load.js and efb-helpers.js.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { URL } = require("node:url");
const { plain } = require("./load.js");
const {
  app,
  poll,
  response,
  routeDetails,
  ROUTE,
  routeSender,
  viewed,
} = require("./efb-helpers.js");

const PERFORMANCE = {
  cruise: "Normal",
  trueAirspeed: true,
  entries: [
    { levelFt: 0, kt: 100, burn: 30 },
    { levelFt: 10000, kt: 120, burn: 30 },
  ],
};
// 60 NM to the north at 5,000 ft: 110 kt and 30 L/h, 7.93 gal/h, planned.
const NORTH = {
  id: "r",
  name: "r",
  fuelUnit: "L",
  points: [
    { lat: 50, lon: 7 },
    { lat: 53, lon: 7, levelFt: 5000 },
  ],
  performance: PERFORMANCE,
  loads: [],
};
const PLAN_GAL = 30 / 3.785411784;

/** A Tracker in flight along NORTH: fly(seconds, sim's values). */
function tracked(more) {
  const route = Object.assign({}, NORTH, more);
  const state = {
    "E:ZULU TIME": 36000,
    "NUMBER OF ENGINES": 1,
    "ENG COMBUSTION:1": 1,
    "FUEL TOTAL QUANTITY": 40,
    "FUEL WEIGHT PER GALLON": 6,
    "PLANE LATITUDE": 50.1,
    "PLANE LONGITUDE": 7,
    "PLANE ALTITUDE": 5000,
    "PLANE ALT ABOVE GROUND": 4000,
    "GROUND VELOCITY": 110,
    "AIRSPEED TRUE": 112,
    "ENG FUEL FLOW GPH:1": PLAN_GAL,
  };
  const tracker = new (app().Tracker)((name) => state[name] || 0);
  const fly = (seconds, values) => {
    Object.assign(state, values);
    let live = null;
    for (let i = 0; i < seconds; i++) {
      state["E:ZULU TIME"]++;
      state["PLANE LATITUDE"] += 110 / 3600 / 60;
      live = tracker.tick(route).live;
    }
    return live.cruise;
  };
  return fly;
}

test("Tracker: the cruise planned beside the one flown after three minutes level, until the next climb or descent", () => {
  const fly = tracked();
  assert.equal(fly(170), null);
  const beside = fly(15);
  assert.ok(Math.abs(beside.tas - 112) < 0.1);
  assert.ok(Math.abs(beside.planTas - 110) < 0.1);
  assert.ok(Math.abs(beside.planFlow - PLAN_GAL) < 0.01);
  assert.equal(beside.over, false);
  // A bump of some seconds doesn't end it, a climb does.
  const climb = { "VERTICAL SPEED": 700 };
  assert.ok(fly(8, climb));
  assert.ok(fly(120, { "VERTICAL SPEED": 0 }));
  assert.equal(fly(40, climb), null);
  // At another level by what is planned there.
  const level = { "VERTICAL SPEED": 0, "PLANE ALTITUDE": 8000 };
  assert.equal(fly(60, level), null);
  assert.ok(Math.abs(fly(180).planTas - 116) < 0.1);
  assert.equal(fly(1, { "SIM ON GROUND": 1 }), null);
});

test("Tracker: the flow is much more than planned from 10 % on, until below 8 %", () => {
  const fly = tracked();
  const over = (share) =>
    fly(400, { "ENG FUEL FLOW GPH:1": share * PLAN_GAL }).over;
  assert.equal(over(1.09), false);
  assert.equal(over(1.12), true);
  assert.equal(over(1.09), true);
  assert.equal(over(1.07), false);
  assert.equal(over(0.7), false);
});

test("Tracker: nothing beside the cruise without a cruise profile", () => {
  assert.equal(tracked({ performance: null })(300), null);
});

/** A cruise kept: levels of [feet, kt, gal/h]. */
const kept = (...levels) => ({
  levels: levels.map(([altFt, kt, gph]) => ({ altFt, kt, gph, minutes: 12 })),
  lbsPerGallon: 6,
});

test("cruiseMeasured: the level nearest the one planned, beside the plan there", () => {
  const { cruiseMeasured } = app();
  const near = plain(
    cruiseMeasured(NORTH, kept([9000, 118, 8], [6000, 105, 9], [1000, 90, 8])),
  );
  assert.deepEqual(
    [near.altFt, near.tas, near.planTas, near.planBurn],
    [6000, 105, 112, 30],
  );
  assert.ok(Math.abs(near.burn - 34.07) < 0.01);
  const kg = Object.assign({}, NORTH, { fuelUnit: "kg" });
  const heavy = cruiseMeasured(kg, kept([6000, 105, 9]));
  assert.ok(Math.abs(heavy.burn - 24.49) < 0.01);
});

test("cruiseMeasured: none far off the level planned, without a profile, or of another aircraft", () => {
  const { cruiseMeasured } = app();
  const bare = Object.assign({}, NORTH, { performance: null });
  assert.equal(cruiseMeasured(NORTH, null), null);
  assert.equal(cruiseMeasured(bare, kept([5000, 105, 8])), null);
  assert.equal(cruiseMeasured(NORTH, kept([7100, 105, 8])), null);
  assert.ok(cruiseMeasured(NORTH, kept([7000, 105, 8])));
  assert.equal(cruiseMeasured(NORTH, kept([5000, 240, 8])), null);
  assert.equal(cruiseMeasured(NORTH, kept([5000, 105, 40])), null);
  assert.equal(cruiseMeasured(NORTH, kept([5000, 105, 2])), null);
});

/** NORTH with litres of fuel, as the page has it. 180 NM: 49.1 L. */
const withFuel = (scope, litres) =>
  routeDetails(
    scope,
    Object.assign({}, NORTH, {
      loads: [{ name: "Fuel", fuel: true, amount: litres }],
    }),
  );

test("measuredLow: only where the fuel gets too low by what was measured", () => {
  const scope = app();
  const { cruiseMeasured, measuredLow } = scope;
  const low = (litres, ...level) => {
    const d = withFuel(scope, litres);
    return measuredLow(d, cruiseMeasured(d.route, kept(level)));
  };
  // 30 min take 15 L: with 67 L the plan leaves 18.
  const less = "With the cruise measured: less than 30 min of usable fuel left";
  assert.ok(low(67, 5000, 110, 9).startsWith(less));
  assert.ok(low(67, 5000, 95, 7.93).startsWith(less));
  assert.match(low(52, 5000, 95, 9), /: no usable fuel left at /);
  // As planned, or better, or too little already by the plan.
  assert.equal(low(67, 5000, 110, 7.93), "");
  assert.equal(low(67, 5000, 120, 7), "");
  assert.equal(low(100, 5000, 110, 9), "");
  assert.equal(low(60, 5000, 110, 8), "");
  assert.equal(measuredLow(withFuel(scope, 67), null), "");
});

test("view: the cruise measured below the one planned on the page Plan, in amber beside the fuel where that gets too low", () => {
  const { scope, sender, r } = viewed();
  const text = (ref) =>
    r[ref].instance.innerHTML.replace(/<[^>]*>/g, "").replace(/\u00a0/g, " ");
  sender.details.set(withFuel(scope, 100));
  assert.ok(!text("aboutMore").includes("Measured"));
  sender.cruiseKept.set(kept([6000, 105, 9]));
  const line = "Measured 105 kt TAS · 34.1 L/h at 6,000 ft; planned 112 · 30.0";
  assert.ok(text("aboutMore").includes(line), text("aboutMore"));
  assert.ok(!r.aboutMore.instance.innerHTML.includes("sdc-warn"));
  assert.ok(!text("fuelHead").includes("measured"));
  sender.details.set(withFuel(scope, 67));
  assert.ok(r.aboutMore.instance.innerHTML.includes('sdc-warn">Measured'));
  assert.match(text("fuelHead"), /With the cruise measured: less than 30 min/);
});

test("Sender: the cruise kept is asked for once for each aircraft, and again once a flight's was kept", async () => {
  const asked = [];
  const levels = [{ altFt: 5000, kt: 105, gph: 8, minutes: 12 }];
  const box = {
    route: ROUTE,
    kept: (url) => {
      const title = new URL(url).searchParams.get("title");
      asked.push(title);
      return Promise.resolve(
        response(200, { title, levels: title === "New" ? [] : levels }),
      );
    },
  };
  const { s, values, clock } = routeSender(box);
  Object.assign(values, {
    TITLE: "Test & Trainer",
    "FUEL WEIGHT PER GALLON": 6,
  });
  await poll(s);
  await poll(s);
  assert.deepEqual(asked, ["Test & Trainer"]);
  assert.deepEqual(plain(s.cruiseKept.get()), { levels, lbsPerGallon: 6 });
  s.measured.keeper.kept++;
  await poll(s);
  assert.equal(asked.length, 2);
  // Another aircraft, of which nothing was measured.
  values.TITLE = "New";
  await poll(s);
  assert.equal(asked.length, 3);
  assert.equal(s.cruiseKept.get(), null);
  values.TITLE = "";
  await poll(s);
  assert.equal(asked.length, 3);
  // One that fails is asked for again, and what was known stays meanwhile.
  values.TITLE = "Test & Trainer";
  await poll(s);
  const answer = box.kept;
  box.kept = (url) => {
    answer(url);
    return Promise.resolve(response(503, "can't be read"));
  };
  s.measured.keeper.kept++;
  await poll(s);
  await poll(s);
  assert.equal(asked.length, 5);
  assert.ok(s.cruiseKept.get());
  clock.now += 31000;
  await poll(s);
  assert.equal(asked.length, 6);
});

test("Sender: a SkyDemonConnect that doesn't know the cruise kept is asked once", async () => {
  let asked = 0;
  const box = {
    route: ROUTE,
    kept: () => {
      asked++;
      return Promise.resolve(response(405, "method not allowed"));
    },
  };
  const { s, values, clock, logged } = routeSender(box);
  values.TITLE = "T";
  await poll(s);
  clock.now += 3600000;
  await poll(s);
  assert.equal(asked, 1);
  assert.equal(s.cruiseKept.get(), null);
  assert.equal(
    logged.log.filter((line) => line.includes("no cruise measured before"))
      .length,
    1,
  );
});
