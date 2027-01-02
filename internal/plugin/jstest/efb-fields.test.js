// Unit tests of what the EFB app's page says is needed to take off and to
// land: what is asked of SkyDemonConnect and when, what a tap changes, and
// how it is drawn. See load.js and efb-helpers.js.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { plain, settle, quietConsole } = require("./load.js");
const {
  app,
  response,
  viewed,
  routeDetails,
  ROUTE: SHORT,
} = require("./efb-helpers.js");

/** A runway as the sim's data has it, 800 m of asphalt. */
const runway = (designation, direction, more) =>
  Object.assign(
    {
      designation,
      direction,
      length: 800,
      surface: 4,
      designatorCharPrimary: 0,
      designatorCharSecondary: 0,
    },
    more,
  );

const airport = (id, lat, lon, ...runways) => ({
  icao: "A      " + id + " ",
  icaoStruct: { id },
  lat,
  lon,
  altitude: 90.4,
  runways,
});
const EDKB = airport(
  "EDKB",
  50.7689,
  7.1636,
  runway("11-29", 108.04, { primaryElevation: 58, secondaryElevation: 60.4 }),
);
const EDFE = airport(
  "EDFE",
  49.96,
  8.643,
  runway("08-26", 84, {
    length: 1400,
    surface: 1,
    secondaryThresholdLength: 96,
  }),
);

const ROUTE = {
  id: "r1",
  fuelUnit: "L",
  points: [
    { lat: 50.7689, lon: 7.1636, aerodrome: true, type: "Aerodrome" },
    { lat: 49.96, lon: 8.643, aerodrome: true, type: "Aerodrome" },
  ],
  airports: ["EDKB", "EDFE"],
  loads: [
    { name: "Pilot", fuel: false, amount: 80 },
    { name: "Fuel", fuel: true, amount: 100 },
  ],
  profile: { emptyKg: 800, fuelKgPerL: 0.72, fuelCapacity: 150 },
  aircraft: { name: "Test Trainer 172" },
  procedures: { runway: "", arrivalRunway: "8" },
};

/** An answer's end by name, 800 m of asphalt of which 480 m are needed. */
const end = (name, more) =>
  Object.assign(
    {
      name,
      own: false,
      surface: "asphalt",
      about: "asphalt, 0.3 % down",
      ground: "asphalt",
      slope: "0.3 % down",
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
const sums = (...ends) => ({
  why: "wind",
  ends,
  assumed: [],
  by: "By a handbook",
  source: "A handbook",
  reason: "",
});
const ANSWER = {
  known: {
    by: "By a handbook",
    maxKg: 1111,
    book: { takeoffM: 650, landingM: 0 },
    own: { takeoffM: 0, landingM: 0 },
  },
  from: sums(end("29"), end("11", { headKt: -7, crossKt: 10 })),
  to: sums(end("26"), end("08")),
  alternate: null,
};

/**
 * The FieldLooks of a page on the ground at EDKB, the engines off, ROUTE
 * the route that counts: box.answer answers its asks, a body or a status,
 * or a promise of one. { box, looks, asked, look, at }, asked the bodies
 * sent, look() lets a second pass, and at(ms) more of them.
 */
function looking(more) {
  const box = Object.assign({ answer: ANSWER, metars: {}, route: ROUTE }, more);
  const values = Object.assign(
    {
      "SIM ON GROUND": 1,
      "PLANE LATITUDE": 50.7689,
      "PLANE LONGITUDE": 7.1636,
      "AMBIENT TEMPERATURE": 12.4,
      "SEA LEVEL PRESSURE": 1018.4,
      "AMBIENT WIND DIRECTION": 241,
      "AMBIENT WIND VELOCITY": 9.3,
    },
    box.values,
  );
  const asked = [];
  const timers = [];
  const { console, logged } = quietConsole();
  let now = 1e12;
  const scope = app(values, {
    console,
    Date: { now: () => now },
    setTimeout: (fn, ms) => timers.push({ fn, ms }),
    clearTimeout: (n) => (timers[n - 1] = null),
    fetch: async (url, init) => {
      assert.equal(String(url).replace(/[?&].*/, ""), LOCAL + "/distances");
      assert.equal(init.headers["Skydemonconnect-File"], "1");
      asked.push(JSON.parse(init.body));
      const answer = await box.answer;
      return typeof answer === "number"
        ? response(answer, "why not")
        : response(200, answer);
    },
  });
  const sender = {
    ready: () => box.ready || false,
    flight: 1,
    route: box.route,
    facs: { id: box.route.id, result: { facs: box.facs || [EDKB, EDFE] } },
    times: { get: () => box.times || NO_TIMES },
    // What the block times keep besides, see Blocks.
    tracker: {
      blocks: {
        ground: null,
        nextOffBlocks: null,
        airStart: false,
      },
    },
    // Whether the aircraft taxies in, see TaxiIn.
    taxiing: {
      get due() {
        return !!box.taxiesIn;
      },
    },
    weather: {
      nearest: (p) =>
        typeof box.near === "function" ? box.near(p) : box.near || null,
    },
    facLoader: {
      getMetar: async (fac) => box.metars[fac.icaoStruct.id] || null,
    },
  };
  const looks = new scope.FieldLooks(sender);
  const details = {
    route: box.route,
    legs: { from: "EDKB", legs: [{ to: "EDFE" }], fuel: 40 },
  };
  const at = async (ms) => {
    now += ms;
    looks.look(details, box.live || null, box.approach);
    await settle();
  };
  return {
    box,
    scope,
    looks,
    sender,
    asked,
    values,
    logged,
    at,
    look: () => at(1000),
    /** Has the pilot save the next route, r2, while this one is flown. */
    saveNext: () => {
      sender.route = Object.assign({}, box.route, { id: "r2" });
      sender.facs = { id: "r2", result: { facs: [EDFE, EDKB] } };
    },
    /** Has the route of id be the newest, which counts from now on. */
    next: async (id) => {
      sender.route = Object.assign({}, box.route, { id });
      sender.facs.id = id;
      details.route = sender.route;
      await at(1000);
    },
    /** Lets the last tap on an own figure be over. */
    over: async () => {
      now += 1500;
      timers.filter((t) => t && t.ms === 1500).forEach((t) => t.fn());
      await settle();
    },
  };
}
const LOCAL = "http://127.0.0.1:49080";
const NO_TIMES = {
  offBlocks: null,
  takeoff: null,
  landing: null,
  onBlocks: null,
};

/** A METAR as the framework has it. */
const metar = (icao, text, more) =>
  Object.assign(
    { icao, metarString: text, temp: 14, altimeterQ: 1016, phenomena: [] },
    more,
  );

test("fields: what is asked for: the runways, the air, and the masses SkyDemon plans with", async () => {
  const t = looking({
    metars: {
      EDFE: metar("EDFE", "EDFE 151450Z 24009KT 9999 14/08 Q1016", {
        phenomena: [{ phenom: 15 }],
      }),
    },
  });
  await t.look();
  await t.at(10000);
  const [ask] = t.asked.slice(-1);
  assert.deepEqual(ask, {
    route: "r1",
    own: null,
    from: {
      op: "takeoff",
      kg: 952,
      elevationFt: 297,
      qnh: 1018,
      tempC: 12,
      wind: { deg: 240, kt: 9 },
      state: "dry",
      ends: [
        {
          name: "11",
          course: 108,
          lengthM: 800,
          thresholdM: 0,
          surface: "asphalt",
          upPercent: 0.3,
          own: false,
        },
        {
          name: "29",
          course: 288,
          lengthM: 800,
          thresholdM: 0,
          surface: "asphalt",
          upPercent: -0.3,
          own: false,
        },
      ],
      pick: "",
      planned: "",
      lessM: 0,
    },
    to: {
      op: "landing",
      // Less the trip's 40 l.
      kg: 923,
      elevationFt: 297,
      qnh: 1016,
      tempC: 14,
      wind: { deg: 240, kt: 9 },
      state: "wet",
      ends: ask.to.ends,
      pick: "",
      planned: "08",
      lessM: 0,
    },
    alternate: null,
  });
  assert.deepEqual(
    ask.to.ends.map((e) => [e.name, e.surface, e.thresholdM, e.upPercent]),
    [
      ["08", "grass", 0, null],
      ["26", "grass", 96, null],
    ],
  );
  const { rows, now, named } = plain(t.looks.shown.get());
  assert.deepEqual(
    rows.map((r) => r && [r.name, r.op, r.state, r.why, r.note]),
    [
      ["EDKB", "takeoff", "dry", "", ""],
      ["EDFE", "landing", "wet", "rain", ""],
      null,
    ],
  );
  assert.deepEqual(now, []);
  assert.equal(named, true);
});

test("fields: the alternate is asked for again where the sim didn't answer, but not where it has none", async () => {
  const EDFZ = airport("EDFZ", 49.97, 8.15, runway("07-25", 75));
  /** How often it was asked in two minutes, and whether it is there. */
  const asked = async (answer, none = false) => {
    const t = looking({
      route: Object.assign({}, ROUTE, {
        alternate: { lat: 49.97, lon: 8.15, code: "EDFZ" },
      }),
    });
    let n = 0;
    Object.assign(t.sender.facLoader, {
      // By its code, then by a search.
      getFacility: async () => {
        const found = answer(++n);
        if (!found) {
          throw new Error("none");
        }
        return found;
      },
      startNearestSearchSession: async () => ({
        searchNearest: async () => {
          if (!none) {
            throw new Error("busy");
          }
          return { added: [], removed: [] };
        },
      }),
    });
    for (let i = 0; i < 24; i++) {
      await t.at(5000);
    }
    return [n, !!t.looks.places[2]];
  };
  const late = (from) => (n) => (n < from ? null : EDFZ);
  assert.deepEqual(await asked(late(1)), [1, true]);
  assert.deepEqual(await asked(late(3)), [3, true]);
  assert.deepEqual(await asked(late(4)), [3, false]);
  assert.deepEqual(await asked(late(2), true), [1, false]);
});

test("fields: without a METAR of its own, the air is the nearest station's, which is named", async () => {
  const text = "EDDF 151450Z AUTO 25011KT 9999 M02/M05 Q1009 NOSIG";
  const t = looking({ near: { ident: "EDDF", name: "", text, m: 11112 } });
  await t.look();
  const { from, to } = t.asked[0];
  assert.deepEqual(
    [to.wind, to.tempC, to.qnh, to.state],
    [{ deg: 250, kt: 11 }, -2, 1009, "dry"],
  );
  // The sim's own where the aircraft stands.
  assert.deepEqual([from.tempC, from.qnh], [12, 1018]);
  const notes = plain(t.looks.shown.get().rows).map((r) => r && r.note);
  assert.deepEqual(notes, [
    "Wind of METAR EDDF, 6 NM",
    "Wind, temperature and QNH of METAR EDDF, 6 NM",
    null,
  ]);
});

test("fields: what falls there wets the runway or covers it, not what is in the vicinity or comes and goes", () => {
  const { fallenOf } = looking().scope;
  const of = (temp, ...phenomena) => {
    const f = fallenOf(phenomena, temp);
    return f && (f.why === "ice" ? "ice" : f.state);
  };
  assert.equal(of(5, { phenom: 15 }), "wet");
  assert.equal(of(5, { phenom: 4 }), "wet");
  assert.equal(of(1, { phenom: 15 }, { phenom: 19 }), "wetsnow");
  assert.equal(of(null, { phenom: 19 }), "wetsnow");
  assert.equal(of(-3, { phenom: 17 }), "drysnow");
  assert.equal(of(5, { phenom: 15, vicinity: true }), null);
  assert.equal(of(5, { phenom: 15, tempo: true }), null);
  assert.equal(of(5, { phenom: 1 }), null);
  // Showers of snow are snow, showers alone rain.
  assert.equal(of(-2, { phenom: 18 }, { phenom: 19 }), "drysnow");
  assert.equal(of(1, { phenom: 18 }, { phenom: 19 }), "wetsnow");
  assert.equal(of(-2, { phenom: 18 }, { phenom: 15 }, { phenom: 19 }), "ice");
  assert.equal(of(-2, { phenom: 18 }), "ice");
  assert.equal(of(5, { phenom: 18 }), "wet");
  // Rain that freezes is ice, and hail, small hail and ice pellets lie there
  // as snow does, whatever falls with them.
  assert.equal(of(1, { phenom: 15, freezing: true }), "ice");
  assert.equal(of(1, { phenom: 4, freezing: true }, { phenom: 12 }), "ice");
  assert.equal(of(-1, { phenom: 15 }, { phenom: 19 }), "ice");
  assert.equal(of(0, { phenom: 15 }), "wet");
  for (const phenom of [8, 9, 12]) {
    assert.equal(of(5, { phenom }), "wetsnow");
    assert.equal(of(-5, { phenom: 15, tempo: true }, { phenom }), "wetsnow");
  }
  // Freezing fog is no rain.
  assert.equal(of(-2, { phenom: 6, freezing: true }), null);
});

test("fields: where rain freezes, there is no figure, until the pilot says what lies there", async () => {
  const t = looking({
    metars: {
      EDFE: metar("EDFE", "EDFE 151450Z 24009KT 9999 FZRA M01/M02 Q1016", {
        temp: -1,
        phenomena: [{ phenom: 15, freezing: true }],
      }),
    },
  });
  // The sim's own, where the aircraft stands.
  t.values["AMBIENT TEMPERATURE"] = -3;
  t.values["AMBIENT PRECIP STATE"] = 4;
  await t.look();
  await t.at(10000);
  const last = () => t.asked[t.asked.length - 1];
  const surfaces = (f) => [...new Set(f.ends.map((e) => e.surface))].join();
  assert.equal(surfaces(last().from), "ice");
  assert.equal(surfaces(last().to), "ice");
  const row = t.looks.shown.get().rows[0];
  assert.deepEqual([row.state, row.why], ["", "ice"]);
  const html = t.scope.fieldsHtml({ rows: [row] }, [0], 0);
  assert.match(html, /On it: ice, as rain freezes there</);
  assert.ok(!/sdc-picked" data-field="0 is/.test(html));
  t.looks.pick("0 is wet");
  await settle();
  assert.equal(surfaces(last().from), "asphalt");
  assert.equal(last().from.state, "wet");
  assert.equal(surfaces(last().to), "ice");
  // Rain at 0 °C wets it.
  t.looks.pick("0 is wet");
  await settle();
  t.values["AMBIENT TEMPERATURE"] = 0;
  await t.at(10000);
  assert.deepEqual(
    [surfaces(last().from), last().from.state],
    ["asphalt", "wet"],
  );
});

test("fields: a runway of any hard surface of the sim is paved, never unknown", () => {
  const { distancesEnds, SURFACES, WATER } = app();
  const end = (/** @type {number} */ surface) =>
    distancesEnds([
      { name: "26", course: 260, lengthM: 800, thresholdM: 0, surface },
    ])[0].surface;
  // The hard ones of the SDK's RunwayUtils, but ice.
  for (const hard of [0, 4, 10, 16, 17, 18, 19, 20, 23, 32]) {
    assert.match(end(hard), /^(concrete|asphalt|paved)$/, String(hard));
  }
  assert.equal(end(32), "paved");
  assert.equal(end(12), "earth");
  assert.equal(end(13), "", "coral");
  assert.ok(WATER.every((w) => !(w in SURFACES)));
});

test("fields: the log has the sim's number of a surface that isn't known", async () => {
  const strange = airport(
    "EDKB",
    50.7689,
    7.1636,
    runway("11-29", 108, { surface: 40 }),
  );
  const t = looking({ facs: [strange, EDFE] });
  await t.look();
  // Once, though looked up anew.
  t.sender.facs = {
    id: "r1",
    result: { facs: [Object.assign({}, strange), EDFE] },
  };
  await t.look();
  const notes = Array.from(t.scope.takeNotes());
  assert.deepEqual(
    notes.filter((n) => n.startsWith("surface")),
    ["surface not known at EDKB: 11 has 40, 29 has 40"],
  );
});

test("fields: the mass goes out to the kilogram, at once where it is more, once 10 kg are burnt where it is less", async () => {
  const t = looking({ times: Object.assign({}, NO_TIMES, { offBlocks: 1 }) });
  const at = async (kg) => {
    t.values["TOTAL WEIGHT"] = kg * 2.20462262;
    await t.at(10000);
    return t.asked[t.asked.length - 1].from.kg;
  };
  await t.look();
  // A full aircraft isn't one above its table.
  assert.equal(await at(1157), 1157);
  assert.equal(await at(1154), 1157);
  assert.equal(await at(1148), 1157);
  assert.equal(await at(1147), 1147);
  assert.equal(await at(1148), 1148);
  assert.equal(await at(1154), 1154);
  // One above it is within it as soon as it is.
  const none = { verdict: "none", needM: 0 };
  t.box.answer = Object.assign({}, ANSWER, {
    from: sums(end("29", none), end("11", none)),
  });
  assert.equal(await at(1158), 1158);
  assert.equal(await at(1157), 1157);
});

test("fields: the start counts as the engine runs with the cockpit set too, not before", async () => {
  const t = looking();
  t.values["PLANE LATITUDE"] = 50.7689;
  const now = () => plain(t.looks.shown.get().now);
  await t.look();
  assert.deepEqual(now(), []);
  // See Sender.ready.
  t.box.ready = true;
  await t.at(10000);
  assert.deepEqual(now(), [0]);
});

test("fields: asked again only where something changed, every 10 s at most", async () => {
  const t = looking();
  await t.look();
  assert.equal(t.asked.length, 1);
  await t.at(60000);
  assert.equal(t.asked.length, 1);
  // A tenth of a degree is no change.
  t.values["AMBIENT TEMPERATURE"] = 12.1;
  await t.look();
  assert.equal(t.asked.length, 1);
  t.values["AMBIENT TEMPERATURE"] = 13;
  await t.look();
  assert.equal(t.asked.length, 2);
  t.values["AMBIENT TEMPERATURE"] = 14;
  await t.look();
  assert.equal(t.asked.length, 2);
  await t.at(9000);
  assert.equal(t.asked.length, 3);
  assert.equal(t.asked[2].from.tempC, 14);
});

test("fields: a SkyDemonConnect that doesn't know the question isn't asked again, and nothing shows", async () => {
  const t = looking({ answer: 404 });
  await t.look();
  t.box.answer = ANSWER;
  t.values["AMBIENT TEMPERATURE"] = 20;
  await t.at(600000);
  assert.equal(t.asked.length, 1);
  assert.equal(t.looks.shown.get(), null);
  // But for the next route.
  await t.next("r2");
  assert.equal(t.asked.length, 2);
  assert.equal(t.looks.shown.get().route, "r2");
});

test("fields: the last answer stays while none comes, and one refused isn't asked for so again", async () => {
  const t = looking();
  await t.look();
  // Another route is the newest by now: asked again.
  t.box.answer = 409;
  t.values["AMBIENT TEMPERATURE"] = 20;
  await t.at(10000);
  await t.at(10000);
  assert.equal(t.asked.length, 3);
  t.box.answer = 400;
  await t.at(10000);
  await t.at(10000);
  assert.equal(t.asked.length, 4);
  assert.match(t.logged.log.join("\n"), /distances: refused: why not/);
  // No answer at all: after a minute.
  t.box.answer = Promise.reject(new Error("gone"));
  t.box.answer.catch(() => {});
  t.values["AMBIENT TEMPERATURE"] = 21;
  await t.at(10000);
  await t.at(59000);
  assert.equal(t.asked.length, 5);
  assert.equal(t.looks.shown.get().rows[0].sums.ends[0].needM, 480);
  await t.at(1000);
  assert.equal(t.asked.length, 6);
});

test("fields: what the landings need, by the airport and the runway end, for the flight's summary", async () => {
  const t = looking();
  assert.deepEqual(plain(t.looks.landings()), []);
  await t.look();
  const ends = plain(t.looks.landings());
  assert.deepEqual(
    ends.map((l) => [l.airport, l.end.name, l.end.needM]),
    [
      ["EDFE", "26", 480],
      ["EDFE", "08", 480],
    ],
  );
  // What is drawn of it alone.
  assert.deepEqual(Object.keys(ends[0].end).sort(), [
    "advisedM",
    "availableM",
    "coolM",
    "lengthM",
    "name",
    "needM",
    "rollM",
    "surface",
    "thresholdM",
    "verdict",
  ]);
  // Nor, as on the page, what is too old: nothing answered twice since.
  t.box.answer = Promise.reject(new Error("gone"));
  t.box.answer.catch(() => {});
  t.values["AMBIENT TEMPERATURE"] = 20;
  await t.at(10000);
  assert.equal(t.looks.landings().length, 2);
  await t.at(60000);
  assert.deepEqual(plain(t.looks.landings()), []);
});

test("fields: what the takeoff needs and the speeds to rotate at, for the flight's summary", async () => {
  const t = looking();
  const none = { rotates: [], ends: [] };
  assert.deepEqual(plain(t.looks.leaving()), none);
  const rotates = [{ flaps: true, fromKt: 55, toKt: 59 }];
  t.box.answer = Object.assign({}, ANSWER, { rotates });
  await t.look();
  const { ends, ...more } = plain(t.looks.leaving());
  assert.deepEqual(more, { rotates });
  assert.deepEqual(
    ends.map((l) => [l.airport, l.end.name, l.end.needM]),
    [
      ["EDKB", "29", 480],
      ["EDKB", "11", 480],
    ],
  );
  t.box.answer = Promise.reject(new Error("gone"));
  t.box.answer.catch(() => {});
  t.values["AMBIENT TEMPERATURE"] = 20;
  await t.at(10000);
  await t.at(60000);
  assert.deepEqual(plain(t.looks.leaving()), none);
});

test("fields: an answer for the route before comes too late", async () => {
  const t = looking();
  let answer;
  t.box.answer = new Promise((resolve) => (answer = resolve));
  await t.look();
  assert.equal(t.asked.length, 1);
  const first = answer;
  t.box.answer = new Promise(() => {});
  // The next one's is asked for, and not there yet.
  await t.next("r2");
  assert.equal(t.asked.length, 2);
  first(ANSWER);
  await settle();
  assert.equal(t.looks.shown.get(), null);
});

test("fields: the start stays as it was once the aircraft took off, and the landing's mass is what burning the rest leaves", async () => {
  const t = looking();
  await t.look();
  t.values["SIM ON GROUND"] = 0;
  t.values["TOTAL WEIGHT"] = 940 * 2.20462262;
  t.values["AMBIENT TEMPERATURE"] = 3;
  t.box.times = Object.assign({}, NO_TIMES, { offBlocks: 1, takeoff: 2 });
  // The next route saved in flight changes nothing.
  t.saveNext();
  t.box.live = { fob: 30, lbsPerGallon: 6, at: [{ fuel: 30 }, { fuel: 20 }] };
  await t.at(10000);
  const [before, after] = t.asked;
  assert.equal(after.route, "r1");
  assert.deepEqual(after.from, before.from);
  // 10 gallons of 6 lb.
  assert.equal(after.to.kg, 913);
  // Near the destination, its fields count.
  t.values["PLANE LATITUDE"] = 49.99;
  t.values["PLANE LONGITUDE"] = 8.6;
  await t.at(10000);
  assert.deepEqual(plain(t.looks.shown.get().now), [1]);
  assert.equal(t.asked.length, 3);
  // Landed, that stays too.
  t.box.times = Object.assign({}, t.box.times, { landing: 3 });
  t.values["SIM ON GROUND"] = 1;
  t.values["TOTAL WEIGHT"] = 800 * 2.20462262;
  await t.at(10000);
  assert.equal(t.asked.length, 3);
});

/** Has t of looking take off and fly near EDFE, 1000 ft above it. */
async function fliesNear(t) {
  t.box.times = Object.assign({}, NO_TIMES, { offBlocks: 1, takeoff: 2 });
  Object.assign(t.values, {
    "SIM ON GROUND": 0,
    "PLANE ALTITUDE": 1300,
    "PLANE LATITUDE": 49.99,
    "PLANE LONGITUDE": 8.6,
  });
  await t.at(10000);
}
/** Has it land there, and then stop its engines on blocks. */
async function parksThere(t) {
  t.values["SIM ON GROUND"] = 1;
  t.box.times = Object.assign({}, t.box.times, { landing: 3 });
  await t.at(10000);
  t.sender.tracker.blocks.ground = { landing: 1, stayed: true, turned: true };
  await t.at(10000);
}

test("fields: a route flown stays as flown, parked at its end, until the aircraft is at its start again or goes on another flight", async () => {
  const t = looking();
  await t.look();
  t.looks.pick("0 rwy 11");
  await settle();
  await fliesNear(t);
  const flown = t.asked[t.asked.length - 1];
  await parksThere(t);
  assert.equal(t.asked[t.asked.length - 1], flown);
  assert.deepEqual(flown.from.wind, { deg: 240, kt: 9 });
  assert.equal(flown.from.pick, "11");
  // Engines started for another flight, and off the ground for a moment.
  t.box.times = NO_TIMES;
  t.values["TOTAL WEIGHT"] = 700 * 2.20462262;
  await t.at(10000);
  t.values["SIM ON GROUND"] = 0;
  await t.at(10000);
  t.values["SIM ON GROUND"] = 1;
  await t.at(10000);
  assert.equal(t.asked[t.asked.length - 1], flown);
  t.values["PLANE LATITUDE"] = 50.7689;
  t.values["PLANE LONGITUDE"] = 7.1636;
  await t.at(10000);
  const again = t.asked[t.asked.length - 1];
  assert.deepEqual([again.from.pick, again.from.wind.kt], ["", 9]);
  assert.equal(again.to.wind, null);

  // On by the same route from where it was parked, off blocks or, as a glider
  // has none, in the air: by what it weighs now.
  for (const times of [{ offBlocks: 5 }, { takeoff: 6 }]) {
    const on = looking();
    await on.look();
    await fliesNear(on);
    on.looks.pick("1 rwy 08");
    await settle();
    await parksThere(on);
    assert.equal(on.asked[on.asked.length - 1].to.pick, "08");
    on.values["TOTAL WEIGHT"] = 700 * 2.20462262;
    on.values["SIM ON GROUND"] = times.takeoff ? 0 : 1;
    on.sender.tracker.blocks.ground = null;
    on.box.times = Object.assign({}, NO_TIMES, times);
    await on.at(10000);
    const { from, to } = on.asked[on.asked.length - 1];
    assert.equal(to.pick, "");
    assert.equal(from.kg, times.takeoff ? 952 : 700);
  }
});

test("fields: a landing without a METAR has the wind at the aircraft, in flight near the field and not far above it, by 3 kt steps", async () => {
  const t = looking();
  const last = () => t.asked[t.asked.length - 1].to.wind;
  const nearby = () => t.looks.shown.get().rows[1].nearby;
  await t.look();
  assert.deepEqual([last(), nearby()], [null, false]);
  t.values["PLANE ALTITUDE"] = 1300;
  t.values["SIM ON GROUND"] = 0;
  t.box.times = Object.assign({}, NO_TIMES, { offBlocks: 1, takeoff: 2 });
  await t.at(10000);
  assert.equal(last(), null);
  await fliesNear(t);
  assert.deepEqual([last(), nearby()], [{ deg: 240, kt: 9 }, true].map(plain));
  for (const [dir, kt, deg, was] of [
    [250, 11, 240, 9],
    [250, 13, 250, 13],
    [265, 13, 270, 13],
  ]) {
    t.values["AMBIENT WIND DIRECTION"] = dir;
    t.values["AMBIENT WIND VELOCITY"] = kt;
    await t.at(10000);
    assert.deepEqual(last(), { deg, kt: was });
  }
  // Not too high above it, nor away from it again; on the ground it is the
  // one from before.
  t.values["PLANE ALTITUDE"] = 4000;
  await t.at(10000);
  assert.equal(last(), null);
  t.values["PLANE ALTITUDE"] = 1300;
  await t.at(10000);
  assert.equal(last().kt, 13);
  t.values["PLANE LATITUDE"] = 50.3;
  await t.at(10000);
  assert.deepEqual([last(), nearby()], [null, false]);
  await fliesNear(t);
  t.values["AMBIENT WIND VELOCITY"] = 40;
  await parksThere(t);
  assert.equal(last().kt, 13);
});

test("fields: near a field with a METAR its wind is the METAR's, none where that has none", async () => {
  for (const [wind, want] of [
    ["29008KT", { deg: 290, kt: 8 }],
    ["VRB02KT", null],
  ]) {
    const metars = { EDFE: metar("EDFE", "EDFE 011150Z " + wind) };
    const t = looking({ metars });
    await t.look();
    await fliesNear(t);
    assert.deepEqual(t.asked[t.asked.length - 1].to.wind, want);
    assert.equal(t.looks.shown.get().rows[1].nearby, false);
  }
});

test("fields: a wind as in flight is told beside the figure, on the page Flight too", () => {
  const { fieldsHtml } = looking().scope;
  const says = (nearby, inFlight) => {
    const to = Object.assign(sums(end("26")), {
      assumed: ["pressure not known, 1013 hPa counted"],
    });
    const row = {
      name: "EDFE",
      op: "landing",
      state: "dry",
      why: "",
      lessM: 0,
      note: "",
      nearby,
      sums: to,
    };
    const html = fieldsHtml(
      { rows: [null, row, null] },
      [1],
      null,
      null,
      inFlight,
      null,
    );
    return (/<div class="sdc-hint">(.*?)<\/div>/.exec(html) || ["", ""])[1]
      .replace(/<[^>]*>/g, "")
      .replace(/\u00a0/g, " ");
  };
  const near = "Wind as in flight near it";
  const rest = "ressure not known, 1013 hPa counted.";
  assert.equal(says(true, false), near + "; p" + rest);
  assert.equal(says(false, false), "P" + rest);
  assert.equal(says(true, true), near + ".");
  assert.doesNotMatch(says(false, true), /ind|ressure/);
});

test("fields: while taxiing out the landing's mass is less the planned burn, as at the stand", async () => {
  const t = looking();
  await t.look();
  t.values["TOTAL WEIGHT"] = 940 * 2.20462262;
  await t.at(10000);
  const { kg } = t.asked[t.asked.length - 1].to;
  t.box.times = Object.assign({}, NO_TIMES, { offBlocks: 1 });
  // Too slow for the live log to know what is burned until there.
  t.box.live = { fob: 30, lbsPerGallon: 6, at: [null, { fuel: null }] };
  t.values["TOTAL WEIGHT"] = 939 * 2.20462262;
  await t.at(10000);
  const taxiing = t.asked[t.asked.length - 1];
  assert.equal(taxiing.from.kg, 939);
  assert.equal(taxiing.from.kg - taxiing.to.kg, t.asked[0].from.kg - kg);
});

test("fields: the way back's landing mass, while taxiing in, is less its planned burn", async () => {
  const t = looking();
  t.values["TOTAL WEIGHT"] = 952 * 2.20462262;
  await t.look();
  const { from, to } = t.asked[0];
  t.box.times = Object.assign({}, NO_TIMES, {
    offBlocks: 1,
    takeoff: 2,
    landing: 3,
  });
  await t.next("r2");
  const back = t.asked[t.asked.length - 1];
  assert.equal(t.asked.length, 2);
  assert.ok(from.kg > to.kg);
  assert.equal(back.from.kg - back.to.kg, from.kg - to.kg);
});

test("fields: on a diversion the alternate counts within 30 NM of it, by what the aircraft weighs, wherever the destination is", async () => {
  const alternate = airport("EDFZ", 49.97, 8.15, runway("07-25", 75));
  const t = looking({
    answer: Object.assign({}, ANSWER, { alternate: sums(end("25")) }),
  });
  await t.look();
  t.looks.place(2, alternate, "EDFZ");
  t.values["SIM ON GROUND"] = 0;
  t.values["TOTAL WEIGHT"] = 940 * 2.20462262;
  t.box.times = Object.assign({}, NO_TIMES, { offBlocks: 1, takeoff: 2 });
  const live = {
    fob: 30,
    lbsPerGallon: 6,
    legIndex: 1,
    at: [null, { fuel: 20, nm: 60 }],
  };
  const now = () => plain(t.looks.shown.get().now);
  const last = () => t.asked[t.asked.length - 1];
  // Not yet diverted, by the destination's weight.
  t.box.live = Object.assign({ alternate: { fuel: 15, low: "" } }, live);
  await t.at(10000);
  assert.equal(last().alternate.kg, 913);
  assert.deepEqual(now(), []);
  t.box.live = Object.assign(
    { alternate: { fuel: 25, low: "", to: { nm: 31 } } },
    live,
  );
  await t.at(10000);
  assert.equal(last().alternate.kg, 940);
  assert.equal(last().to.kg, 913);
  assert.deepEqual(now(), []);
  t.box.live.alternate.to.nm = 29;
  await t.look();
  assert.deepEqual(now(), [2]);
  // The destination too while that is near.
  t.values["PLANE LATITUDE"] = 49.99;
  t.values["PLANE LONGITUDE"] = 8.6;
  await t.look();
  assert.deepEqual(now(), [2, 1]);
  // Down there, it no longer counts.
  t.values["SIM ON GROUND"] = 1;
  await t.look();
  assert.deepEqual(now(), []);
});

test("fields: the start is called from the engine start to the takeoff, near it, then the destination, or the alternate on a diversion, until the engines stop on blocks", async () => {
  const alternate = airport("EDFZ", 49.97, 8.15, runway("07-25", 75));
  alternate.frequencies = [{ type: 6, freqMHz: 119.355, name: "" }];
  // Also of a SkyDemonConnect that knows no distances.
  for (const answer of [ANSWER, 404]) {
    const t = looking({ answer });
    const called = async () => {
      await t.look();
      const c = plain(t.looks.called.get());
      return c && c.of;
    };
    const live = { fob: 30, lbsPerGallon: 6, legIndex: 1, at: [null, null] };
    assert.equal(await called(), null);
    t.box.live = live;
    assert.equal(await called(), "start");
    t.values["PLANE LATITUDE"] = 51;
    assert.equal(await called(), null);
    t.values["PLANE LATITUDE"] = 50.7689;
    t.box.times = Object.assign({}, NO_TIMES, { offBlocks: 1 });
    assert.equal(await called(), "start");
    t.values["SIM ON GROUND"] = 0;
    assert.equal(await called(), "start", "over a bump");
    t.box.times = Object.assign({}, NO_TIMES, { offBlocks: 1, takeoff: 2 });
    assert.equal(await called(), null);
    t.values["PLANE LATITUDE"] = 49.99;
    t.values["PLANE LONGITUDE"] = 8.6;
    assert.equal(await called(), "end");
    const to = { nm: 20 };
    t.box.live = Object.assign({ alternate: { fuel: 25, low: "", to } }, live);
    // Not yet found in the sim.
    assert.equal(await called(), "end");
    t.looks.place(2, alternate, "EDFZ");
    assert.equal(await called(), "alternate");
    assert.deepEqual(plain(t.looks.called.get()), {
      of: "alternate",
      name: "EDFZ",
      info: "TWR 119.355 · 297 ft",
    });
    // Farther out too, and where the avionics' plan ends there.
    to.nm = 40;
    assert.equal(await called(), "alternate");
    t.box.live = Object.assign({}, live, {
      endsAtAlternate: true,
      at: [null, { nm: 40, fuel: 9 }],
    });
    assert.equal(await called(), "alternate");
    t.box.live = live;
    assert.equal(await called(), "end");
    t.values["SIM ON GROUND"] = 1;
    t.box.times = Object.assign({}, t.box.times, { landing: 3 });
    const { blocks } = t.sender.tracker;
    blocks.ground = { landing: 1, stayed: true, turned: false };
    assert.equal(await called(), "end");
    // The engine stopped on the way to the stand.
    t.box.live = null;
    assert.equal(await called(), "end");
    // Clear of the runway, to call the Ground.
    t.box.times = Object.assign({}, t.box.times, { onBlocks: 4 });
    assert.equal(await called(), "end");
    // Started again, which starts the times anew.
    t.box.times = NO_TIMES;
    t.box.live = live;
    assert.equal(await called(), "end");
    // Not below those the page has above all, nor the start's of a route
    // from there.
    t.box.taxiesIn = true;
    assert.equal(await called(), null);
    t.values["PLANE LATITUDE"] = 50.7689;
    t.values["PLANE LONGITUDE"] = 7.1636;
    assert.equal(await called(), null);
    t.box.taxiesIn = false;
    assert.equal(await called(), "start");
    t.values["PLANE LATITUDE"] = 49.99;
    t.values["PLANE LONGITUDE"] = 8.6;
    blocks.ground = { landing: 1, stayed: true, turned: true };
    assert.equal(await called(), null);
    blocks.ground = null;
    assert.equal(await called(), null);
    await t.next("r9");
    assert.equal(t.looks.called.get(), null);
  }
});

/** What the route plugin tells of an approach to runway at airport. */
const approachTo = (runway, airport = "EDFE") =>
  `ga_50.0000_8.0000_________${airport}_${runway}_RNAV`;

test("fields: the landing's runway is that of the approach loaded, ahead of SimBrief's, but not one of a circling approach, of another airport or one the sim doesn't have there", async () => {
  const t = looking();
  await t.look();
  t.looks.place(2, airport("EDFZ", 49.97, 8.15, runway("07-25", 75)), "EDFZ");
  const last = () => t.asked[t.asked.length - 1];
  for (const [approach, to, alternate] of [
    ["", "08", ""],
    [approachTo("26"), "26", ""],
    // By which avionics it is flown visually, without a card.
    ["va_0.0_0.0_________EDFE_26_", "26", ""],
    [approachTo("08"), "08", ""],
    [approachTo(""), "08", ""],
    [approachTo("26L"), "08", ""],
    [approachTo("36"), "08", ""],
    [approachTo("26", "EDKB"), "08", ""],
    [approachTo("29", "EDKB"), "08", ""],
    [approachTo("25", "EDFZ"), "08", "25"],
    ["", "08", ""],
  ]) {
    t.box.approach = approach;
    await t.at(10000);
    const { from, to: end, alternate: other } = last();
    assert.deepEqual(
      [from.planned, end.planned, other.planned],
      ["", to, alternate],
      approach,
    );
  }
  // Down there, it stays that of the landing.
  t.box.approach = approachTo("26");
  t.values["SIM ON GROUND"] = 0;
  t.box.times = Object.assign({}, NO_TIMES, { offBlocks: 1, takeoff: 2 });
  await t.at(10000);
  t.values["SIM ON GROUND"] = 1;
  t.box.times = Object.assign({}, t.box.times, { landing: 3 });
  t.box.approach = "";
  await t.at(10000);
  assert.equal(last().to.planned, "26");
});

test("fields: an approach loaded for another runway is newer than the pilot's pick, the same again isn't", async () => {
  const to = sums(end("08"), end("26"));
  const t = looking({ answer: Object.assign({}, ANSWER, { to }) });
  const asks = async (approach) => {
    t.box.approach = approach;
    await t.at(10000);
    const { pick, lessM, planned } = t.asked[t.asked.length - 1].to;
    return [pick, lessM, planned];
  };
  await t.look();
  t.looks.pick("1 rwy 08");
  t.looks.pick("1 less 50");
  assert.deepEqual(await asks(""), ["08", 50, "08"]);
  // The one picked.
  assert.deepEqual(await asks(approachTo("08")), ["08", 50, "08"]);
  assert.deepEqual(await asks(approachTo("26")), ["", 0, "26"]);
  t.looks.pick("1 rwy 08");
  assert.deepEqual(await asks(approachTo("26")), ["08", 0, "26"]);
  // Another, circling, or none for a while, as the avionics load.
  assert.deepEqual(await asks(approachTo("")), ["08", 0, "08"]);
  assert.deepEqual(await asks(""), ["08", 0, "08"]);
  assert.deepEqual(await asks(approachTo("26")), ["08", 0, "26"]);
});

test("fields: whose runway it is, and in amber a tailwind of 5 kt or more on one planned, with the one the wind favours", async () => {
  const says = async (why, headKt, approach, wind = "24009KT", more) => {
    const text = "EDFE 151450Z " + wind + " 9999 14/08 Q1016";
    const to = Object.assign(sums(end("08", { headKt, ...more }), end("26")), {
      why,
    });
    const t = looking({
      answer: Object.assign({}, ANSWER, { to }),
      metars: { EDFE: metar("EDFE", text) },
      approach,
    });
    await t.look();
    await t.at(10000);
    const html = t.scope.fieldsHtml(t.looks.shown.get(), [1], 1, null);
    const [, label] = /"sdc-label">(Runway[^<]*)</.exec(html);
    const [, amber] =
      /sdc-alert sdc-warn"><span class="sdc-mark warn"><\/span>([^<]*)</.exec(
        html,
      ) || [];
    return [label, amber || ""];
  };
  const tail = "Tailwind: the wind favours 26";
  const loaded = "Runway, of the approach loaded";
  const simBrief = "Runway, as SimBrief plans it";
  assert.deepEqual(await says("planned", -5, approachTo("08")), [loaded, tail]);
  assert.deepEqual(await says("planned", -4, approachTo("08")), [loaded, ""]);
  assert.deepEqual(await says("planned", 8, approachTo("08")), [loaded, ""]);
  assert.deepEqual(await says("planned", -8, ""), [simBrief, tail]);
  assert.deepEqual(await says("picked", -8, approachTo("08")), [
    "Runway, your pick",
    "",
  ]);
  // Of the only runway: a label says nothing where nothing is to be said.
  for (const [why, label] of [
    ["longest", "Runway, the longest"],
    ["ahead", "Runway, more of the wind from ahead"],
    ["", "Runway"],
  ]) {
    assert.deepEqual(await says(why, 2, ""), [label, ""]);
  }
  // Its hint names the tailwind already.
  const beyond = { verdict: "none", reason: "Tailwind beyond the handbook" };
  assert.deepEqual(
    await says("planned", -9, approachTo("08"), "24009KT", beyond),
    [loaded, "The wind favours 26"],
  );
  // The figures of the one planned before, until the answer for this one.
  const t = looking({
    answer: Object.assign({}, ANSWER, {
      to: Object.assign(sums(end("08", { headKt: -9 }), end("26")), {
        why: "planned",
      }),
    }),
    metars: { EDFE: metar("EDFE", "EDFE 151450Z 26009KT 9999") },
    approach: approachTo("08"),
  });
  await t.look();
  await t.at(10000);
  const told = () => {
    const { sums: of, loaded, against } = t.looks.shown.get().rows[1];
    return [of.ends[0].name, loaded, against];
  };
  assert.deepEqual(told(), ["08", true, tail]);
  t.box.answer = 0;
  t.box.approach = approachTo("26");
  t.box.metars.EDFE = metar("EDFE", "EDFE 151520Z 08009KT 9999");
  await t.at(300000);
  await t.at(10000);
  assert.deepEqual(told(), ["08", false, tail]);
  // Without a wind, nothing.
  assert.deepEqual(await says("planned", null, approachTo("08"), "/////KT"), [
    loaded,
    "",
  ]);
});

test("fields: one METAR: the start's until the takeoff, then the destination's, or the alternate's on the way there; another station's by its name; without, the nearest to the aircraft", async () => {
  const report = " 151450Z 24009KT 9999 14/08 Q1016";
  const near = (ident, m) => ({ ident, name: "", text: ident + report, m });
  const alternate = airport("EDFZ", 49.97, 8.15, runway("07-25", 75));
  // Also of a SkyDemonConnect that knows no distances.
  for (const answer of [ANSWER, 404]) {
    const t = looking({
      answer,
      metars: {
        EDKB: metar("EDDK", "EDDK" + report),
        EDFE: metar("EDFE", "EDFE" + report),
      },
      near: (p) => (p === alternate ? near("EDFZ", 0) : near("EDHERE", 9)),
    });
    EDFE.name = "Egelsbach";
    const live = { fob: 30, lbsPerGallon: 6, legIndex: 1, at: [null, null] };
    t.box.live = live;
    const d = { route: ROUTE, legs: { from: "EDKB", legs: [{ to: "EDFE" }] } };
    const told = (of = d) => {
      const m = plain(t.looks.metar(of, t.box.live));
      return m && [m.ident, m.name, m.of, m.at];
    };
    // Not looked at yet, and without a route.
    assert.deepEqual(told(), ["EDHERE", "", undefined, undefined]);
    await t.look();
    await t.look();
    assert.deepEqual(told(null), ["EDHERE", "", undefined, undefined]);
    assert.deepEqual(told(), ["EDDK", "", "EDKB", 0]);
    // Elsewhere before a takeoff, e.g. where a diversion ended.
    const [start] = ROUTE.points;
    t.values["PLANE LATITUDE"] = start.lat + 0.2;
    assert.equal(told()[0], "EDHERE");
    t.values["PLANE LATITUDE"] = start.lat;
    t.values["SIM ON GROUND"] = 0;
    t.box.times = Object.assign({}, NO_TIMES, { offBlocks: 1, takeoff: 2 });
    await t.look();
    assert.deepEqual(told(), ["EDFE", "Egelsbach", "", 1]);
    // Near it, the runway its wind favours.
    const favourable = () => {
      const m = t.looks.metar(d, t.box.live);
      return (t.looks.favourable(m) || []).map((r) => r.name);
    };
    assert.deepEqual(plain(favourable()), []);
    t.values["PLANE LATITUDE"] = 49.99;
    t.values["PLANE LONGITUDE"] = 8.6;
    assert.deepEqual(plain(favourable()), ["08", "26"]);
    // Diverted, before it is found, and then.
    t.box.live = Object.assign(
      { alternate: { fuel: 25, low: "", to: { nm: 40 } } },
      live,
    );
    await t.look();
    assert.equal(told()[0], "EDHERE");
    t.looks.place(2, alternate, "EDFZ");
    assert.deepEqual(told(), ["EDFZ", "", "", 2]);
    // By a Direct-To in the avionics, whose plan ends there.
    t.box.live = Object.assign({}, live, {
      endsAtAlternate: true,
      at: [null, { nm: 20, fuel: 9 }],
    });
    await t.look();
    assert.deepEqual(told(), ["EDFZ", "", "", 2]);
    assert.deepEqual(plain(favourable()), ["07", "25"]);
    // Before it is found, another station's by its name.
    t.looks.places[2] = null;
    t.box.near = (p) => (p.code === "EDFZ" ? near("EDDF", 9) : null);
    d.route = Object.assign({}, ROUTE, {
      alternate: { code: "EDFZ", lat: 49.97, lon: 8.15 },
    });
    assert.deepEqual(told(), ["EDDF", "", "EDFZ", 2]);
    d.route = ROUTE;
    // None at all.
    t.box.near = null;
    assert.equal(told(), null);
    t.box.live = live;
    t.values["SIM ON GROUND"] = 1;
    t.box.times = Object.assign({}, t.box.times, { landing: 3 });
    await t.look();
    assert.deepEqual(told(), ["EDFE", "Egelsbach", "", 1]);
    assert.deepEqual(plain(favourable()), []);
    // The same once the engines stopped there.
    t.sender.tracker.blocks.ground = { landing: 3, stayed: true, turned: true };
    assert.deepEqual(told(), ["EDFE", "Egelsbach", "", 1]);
    // Down where the route starts, as the next one does, before a turnaround.
    const [{ lat, lon }] = ROUTE.points;
    t.values["PLANE LATITUDE"] = lat;
    t.values["PLANE LONGITUDE"] = lon;
    assert.deepEqual(told(), ["EDDK", "", "EDKB", 0]);
    delete EDFE.name;
  }
});

test("fields: another station's METAR counts within 30 NM of the field, without its distance where that isn't known", async () => {
  for (const [place, want] of [
    [{ lat: 50.2, lon: 8.643, name: "Near" }, "Near (EDXX), 14 NM from it"],
    [null, "EDXX"],
    [{ lat: 50.5, lon: 8.643, name: "Far" }, null],
  ]) {
    const report = "EDXX 151450Z 24009KT 9999 14/08 Q1016";
    const t = looking({
      metars: { EDFE: metar("EDXX", report) },
      times: Object.assign({}, NO_TIMES, { offBlocks: 1, takeoff: 2 }),
      values: { "SIM ON GROUND": 0 },
    });
    t.sender.facLoader.getFacility = async () => place;
    await t.look();
    await t.at(10000);
    const live = { fob: 30, lbsPerGallon: 6, legIndex: 1, at: [null, null] };
    const d = { route: ROUTE, legs: { from: "EDKB", legs: [{ to: "EDFE" }] } };
    const m = t.looks.metar(d, live);
    assert.equal(m && t.scope.metarHead(m).station, want);
    // The wind too, which picks the runway.
    assert.equal(!!t.asked[t.asked.length - 1].to.wind, want !== null);
  }
});

test("fields: the METAR stands below its field, by the station only where that is another", () => {
  const { fieldsHtml } = looking().scope;
  const row = (name) => ({
    name,
    op: "landing",
    state: "dry",
    why: "",
    lessM: 0,
    note: "",
    sums: sums(end("26")),
  });
  const says = (metar, at = 1) => {
    const f = { rows: [null, row("EDFE"), row("EDFZ")] };
    const html = fieldsHtml(f, [1, 2], null, null, true, {
      ident: "EDFE",
      name: "EGELSBACH",
      text: "EDFE 24009KT",
      m: 0,
      at,
      of: "",
      ...metar,
    });
    const rows = html.split('<div class="sdc-field">').slice(1);
    return rows.map((one) => {
      const [, text] = /<div class="sdc-metar">(.*?)<\/div>/.exec(one) || [];
      return (text || "").replace(/<[^>]*>/g, "").replace(/\u00a0/g, " ");
    });
  };
  assert.deepEqual(says(), ["METAR 24009KT", ""]);
  assert.deepEqual(says({ text: "SPECI EDFE <4009KT" }), [
    "SPECI &lt;4009KT",
    "",
  ]);
  const other = { ident: "EDDF", name: "FRANKFURT/MAIN", of: "EDFZ" };
  assert.deepEqual(says({ ...other, m: 17 * 1852, text: "EDDF 25011KT" }, 2), [
    "",
    "METAR EDDF, 17 NM 25011KT",
  ]);
  assert.deepEqual(says({}, 0), ["", ""]);
});

test("fields: off the ground for a moment without a takeoff, as the aircraft settles, changes nothing", async () => {
  const t = looking();
  await t.look();
  t.values["TOTAL WEIGHT"] = 700 * 2.20462262;
  t.values["SIM ON GROUND"] = 0;
  await t.at(10000);
  t.values["SIM ON GROUND"] = 1;
  await t.at(10000);
  assert.equal(t.asked.length, 1);
  // The start still goes on with the aircraft.
  t.box.times = Object.assign({}, NO_TIMES, { offBlocks: 1 });
  t.values["TOTAL WEIGHT"] = 1000 * 2.20462262;
  await t.at(10000);
  assert.equal(t.asked[1].from.kg, 1000);
  assert.deepEqual(plain(t.looks.shown.get().now), [0]);
});

test("fields: the next flight of the same route starts anew, without what was picked, refuelled or with the engines kept running", async () => {
  for (const [name, over, taxi] of [
    [
      "refuelled",
      { ground: { landing: 1, stayed: true, turned: true } },
      { times: { offBlocks: 5 } },
    ],
    ["held", { nextOffBlocks: 5 }, {}],
  ]) {
    const t = looking({ times: Object.assign({}, NO_TIMES, { offBlocks: 1 }) });
    const { blocks } = t.sender.tracker;
    const first = { offBlocks: 1, takeoff: 2, landing: 3 };
    t.values["TOTAL WEIGHT"] = 910 * 2.20462262;
    await t.look();
    t.looks.pick("0 rwy 11");
    t.looks.pick("0 is wet");
    await settle();
    t.values["SIM ON GROUND"] = 0;
    t.box.times = Object.assign({}, NO_TIMES, first, { landing: null });
    await t.at(10000);
    t.values["SIM ON GROUND"] = 1;
    t.box.times = Object.assign({}, NO_TIMES, first);
    await t.at(10000);
    assert.deepEqual(plain(t.looks.shown.get().now), [], name);
    t.values["TOTAL WEIGHT"] = 1100 * 2.20462262;
    await t.at(10000);
    const last = () => t.asked[t.asked.length - 1].from;
    assert.deepEqual([last().kg, last().pick], [910, "11"], name);

    Object.assign(blocks, over);
    await t.at(10000);
    if (taxi.times) {
      t.box.times = Object.assign({}, NO_TIMES, taxi.times);
    }
    await t.at(10000);
    assert.deepEqual(
      [last().kg, last().pick, last().state],
      [1100, "", "dry"],
      name,
    );
    assert.deepEqual(plain(t.looks.shown.get().now), [0], name);
  }
});

test("fields: of an aircraft without figures, only the page Plan says so", async () => {
  const none = Object.assign(sums(), { by: "", reason: "No distances known" });
  const t = looking({
    times: Object.assign({}, NO_TIMES, { offBlocks: 1 }),
    answer: Object.assign({}, ANSWER, { from: none }),
  });
  await t.look();
  const { rows, now } = plain(t.looks.shown.get());
  assert.equal(rows[0].sums.reason, "No distances known");
  assert.deepEqual(now, []);
});

test("fields: an answer too old isn't on the page Flight, and none stays of a route SkyDemonConnect no longer knows", async () => {
  const t = looking({ times: Object.assign({}, NO_TIMES, { offBlocks: 1 }) });
  await t.look();
  const now = () => plain(t.looks.shown.get().now);
  t.box.answer = Promise.reject(new Error("gone"));
  t.box.answer.catch(() => {});
  t.values["AMBIENT TEMPERATURE"] = 20;
  await t.at(10000);
  assert.deepEqual(now(), [0]);
  await t.at(60000);
  assert.deepEqual(now(), []);
  assert.ok(t.looks.shown.get().rows[0]);
  t.box.answer = ANSWER;
  await t.at(60000);
  assert.deepEqual(now(), [0]);

  t.saveNext();
  t.box.answer = 409;
  t.values["AMBIENT TEMPERATURE"] = 25;
  await t.at(10000);
  assert.equal(t.looks.shown.get(), null);
  const asked = t.asked.length;
  await t.at(50000);
  assert.equal(t.asked.length, asked);
  t.box.answer = ANSWER;
  await t.at(10000);
  assert.ok(t.looks.shown.get());
});

test("fields: what a window sees picked is the runway taken, which a step of its length holds on to", async () => {
  const t = looking();
  await t.look();
  const seen = () => plain(t.looks.seen()[0]);
  assert.deepEqual(seen(), ["29", ""]);
  t.looks.pick("0 less 100");
  assert.deepEqual(seen(), ["29", ""]);
  await settle();
  assert.equal(t.asked[t.asked.length - 1].from.lessM, 100);
  t.looks.pick("0 rwy 11");
  assert.deepEqual(seen(), ["11", ""]);
});

test("fields: from off blocks to the takeoff, the start counts", async () => {
  const t = looking({ times: Object.assign({}, NO_TIMES, { offBlocks: 1 }) });
  await t.look();
  assert.deepEqual(plain(t.looks.shown.get().now), [0]);
});

test("fields: a tap picks a runway, what lies on it and less of it, asked for at once", async () => {
  const t = looking();
  await t.look();
  const last = async (...taps) => {
    taps.forEach((of) => t.looks.pick(of));
    await settle();
    const { pick, state, lessM } = t.asked[t.asked.length - 1].from;
    return [pick, state, lessM];
  };
  assert.deepEqual(await last("0 rwy 11"), ["11", "dry", 0]);
  assert.equal(t.asked.length, 2);
  // Again, it is no longer picked.
  assert.deepEqual(await last("0 rwy 11"), ["", "dry", 0]);
  assert.deepEqual(await last("0 is wet"), ["", "wet", 0]);
  assert.equal(t.looks.shown.get().rows[0].why, "picked");
  assert.deepEqual(await last("0 is wet"), ["", "dry", 0]);
  // Less of the runway taken holds on to it.
  assert.deepEqual(await last("0 less 50"), ["29", "dry", 50]);
  assert.deepEqual(await last("0 less -50", "0 less -50"), ["29", "dry", 0]);
  // Taps while an ask is under way go out together after it.
  const asked = t.asked.length;
  assert.deepEqual(await last("0 less 50", "0 less 50", "0 less 50"), [
    "29",
    "dry",
    150,
  ]);
  assert.equal(t.asked.length, asked + 2);
  for (let i = 0; i < 20; i++) {
    t.looks.pick("0 less 50");
  }
  await settle();
  const [most] = await last("0 less 50").then((got) => got.slice(2));
  assert.ok(most > 150 && most < 800, String(most));
  // Another runway starts whole.
  assert.deepEqual(await last("0 rwy 11"), ["11", "dry", 0]);
  // Neither the picks of another field, nor what the page doesn't have.
  assert.equal(t.asked[t.asked.length - 1].to.pick, "");
  for (const of of [
    "0 rwy 07",
    "2 rwy 11",
    "0 is ice",
    "0 less 9",
    "0 less 60",
    "0 less 1050",
    "own takeoff 5",
    "",
    "x",
  ]) {
    assert.equal(t.looks.offers(of), false, of);
    t.looks.pick(of);
  }
  assert.deepEqual(await last(), ["11", "dry", 0]);
});

test("fields: the pilot's own figures are kept 1.5 s after the last tap, each alone", async () => {
  const t = looking();
  await t.look();
  t.looks.pick("own takeoff 10");
  t.looks.pick("own takeoff 100");
  assert.deepEqual(plain(t.looks.shown.get().own), {
    takeoffM: 760,
    landingM: 0,
  });
  await t.look();
  assert.equal(t.asked.length, 1);
  await t.over();
  assert.equal(t.asked.length, 2);
  assert.deepEqual(t.asked[1].own, { takeoffM: 760, landingM: 0 });
  assert.equal(t.looks.shown.get().own, null);
  // Without a handbook's, from 500 m, never below 50.
  for (let i = 0; i < 6; i++) {
    t.looks.pick("own landing -100");
  }
  await t.over();
  assert.deepEqual(t.asked[2].own, { takeoffM: 0, landingM: 50 });
  t.looks.pick("own book");
  await t.over();
  assert.deepEqual(t.asked[3].own, { takeoffM: 0, landingM: 0 });
});

test("fields: the most crosswind the pilot wants is tapped, kept beside the distances, and marks each runway over it", async () => {
  const t = looking({
    answer: { ...ANSWER, crossLimitKt: 0 },
    metars: { EDKB: metar("EDKB", "EDKB 151450Z 24010G16KT 9999") },
  });
  await t.look();
  await t.at(10000);
  const shown = () => plain(t.looks.shown.get());
  const overs = () => shown().rows.map((row) => (row && row.over) || null);
  assert.deepEqual(overs(), [null, null, null]);
  // From 10 kt on, in steps, within 1 and 99, as tapped at once.
  for (const [tap, want] of [
    ["own cross -1", 9],
    ["own cross 5", 14],
    ["own cross 200", 99],
    ["own cross -1000", 1],
    ["own cross 8", 9],
  ]) {
    assert.ok(t.looks.offers(tap));
    t.looks.pick(tap);
    assert.deepEqual(shown().own, {
      takeoffM: 0,
      landingM: 0,
      crossLimitKt: want,
    });
  }
  // EDKB's by its METAR, with its gusts; EDFE's has none.
  const cross = (side, more) => "crosswind 10 kt " + side + more;
  assert.deepEqual(overs(), [
    {
      29: cross("left", ", 12 in gusts, over your 9"),
      11: cross("right", ", 12 in gusts, over your 9"),
    },
    {
      26: cross("left", ", over your 9"),
      "08": cross("left", ", over your 9"),
    },
    null,
  ]);
  // As SkyDemonConnect keeps it from now on.
  t.box.answer = { ...ANSWER, crossLimitKt: 9 };
  await t.over();
  const { own, crossLimitKt } = t.asked[t.asked.length - 1];
  assert.deepEqual([own, crossLimitKt], [{ takeoffM: 0, landingM: 0 }, 9]);
  // The handbook's distances again leave it.
  t.looks.pick("own book");
  assert.equal(shown().own.crossLimitKt, 9);
  await t.over();
  assert.deepEqual([shown().own, shown().crossLimitKt], [null, 9]);
  assert.ok(overs()[0][29]);
  const html = t.scope.ownHtml(t.looks.shown.get());
  assert.match(html, />9\u00a0kt</);
  t.looks.pick("own anycross");
  assert.deepEqual(overs(), [null, null, null]);
  assert.equal(shown().own.crossLimitKt, 0);
  const none = t.scope.ownHtml(t.looks.shown.get());
  assert.match(none, />no limit</);
  assert.doesNotMatch(none, /anycross/);
  // None of an older SkyDemonConnect, which would refuse it.
  const old = looking();
  await old.look();
  old.looks.pick("own takeoff 10");
  await old.over();
  assert.ok(!("crossLimitKt" in old.asked[1]));
  assert.doesNotMatch(old.scope.ownHtml(old.looks.shown.get()), /own cross/);
});

test("fields: where the sim's wind counts for a METAR without a direction, the crosswind is that one's", async () => {
  const limit = { ...ANSWER, crossLimitKt: 9 };
  const over = async (wind) => {
    const metars = { EDKB: metar("EDKB", "EDKB 151450Z " + wind) };
    const t = looking({ answer: limit, metars });
    await t.look();
    await t.at(10000);
    return plain(t.looks.shown.get()).rows[0].over;
  };
  assert.match((await over("VRB05KT"))[29], /^crosswind 10 kt left, over your/);
  assert.match((await over("24010G16KT"))[29], /12 in gusts/);
});

test("fields: too much crosswind is amber below the runway taken, and in the picks of the others", () => {
  const { fieldsHtml, plannedAlert } = looking().scope;
  const row = (over) => ({
    name: "EDFE",
    op: "landing",
    state: "dry",
    why: "",
    lessM: 0,
    note: "",
    over,
    sums: sums(end("26"), end("08")),
  });
  const says = (over, open = null) => {
    const html = fieldsHtml({ rows: [null, row(over)] }, [1], open, null);
    return Array.from(
      html.matchAll(/sdc-alert sdc-warn">.*?<\/span>(.*?)<\/div>/g),
      ([, text]) => plain(text).replace(/\u00a0/g, " "),
    );
  };
  const over = "crosswind 10 kt left, over your 9";
  assert.deepEqual(says(undefined), []);
  assert.deepEqual(says({ 26: over }), ["Crosswind 10 kt left, over your 9"]);
  assert.deepEqual(says({ "08": over }, 1), []);
  const picks = fieldsHtml({ rows: [null, row({ "08": over })] }, [1], 1, null);
  assert.deepEqual(
    Array.from(
      picks.matchAll(/sdc-name">(\d\d)<\/span> <span class="sdc-warn">/g),
      ([, name]) => name,
    ),
    ["08"],
  );
  // On the page Plan's status line, too.
  const d = { route: { id: "r1", points: [], loads: [] }, legs: { legs: [] } };
  d.left = [null];
  const alert = plannedAlert(
    d,
    { route: "r1", rows: [null, row({ 26: over }), null] },
    null,
  );
  assert.deepEqual(
    [alert.mark, alert.text, alert.part],
    ["warn", "EDFE runway 26: " + over, "fieldsCard"],
  );
});

test("fields: where nobody has a figure yet there is none to see", () => {
  const { ownHtml } = looking().scope;
  const known = (takeoffM, landingM) => ({
    ...ANSWER.known,
    book: { takeoffM, landingM },
  });
  const said = (more) =>
    Array.from(
      ownHtml({ named: true, own: null, said: "", ...more }).matchAll(
        /<div class="(sdc-here[^"]*)">([^<]*)</g,
      ),
      ([, cls, text]) => [cls, plain(text).replace(/\u00a0/g, " ")],
    );
  assert.deepEqual(said({ known: known(650, 0) }), [
    ["sdc-here sdc-dim", "650 m"],
    ["sdc-here sdc-dim", "none"],
  ]);
  assert.deepEqual(
    said({ known: known(0, 0), own: { takeoffM: 0, landingM: 510 } }),
    [
      ["sdc-here sdc-dim", "none"],
      ["sdc-here", "510 m"],
    ],
  );
});

test("fields: own figures that aren't kept say why, and go out again after a minute", async () => {
  const t = looking();
  await t.look();
  t.box.answer = 429;
  t.looks.pick("own takeoff 10");
  await t.over();
  const { own, said } = plain(t.looks.shown.get());
  assert.deepEqual([own.takeoffM, said], [660, "why not"]);
  t.box.answer = ANSWER;
  await t.at(30000);
  assert.ok(t.asked.slice(2).every((a) => a.own === null));
  await t.at(30000);
  assert.equal(t.asked[t.asked.length - 1].own.takeoffM, 660);
  assert.equal(t.looks.shown.get().said, "");
});

test("fields: only what lies past the runway's end is coloured", () => {
  const { runwayHtml } = looking().scope;
  const parts = (more, lands) =>
    Array.from(
      runwayHtml(end("29", more), !!lands)
        .split('<div class="sdc-needs">')[1]
        .split('<div class="sdc-edge"')[0]
        .matchAll(/<div(?: class="([^"]*)")? data-w="([^"]*)">/g),
      ([, cls, w]) => [cls || "", Number(w)],
    );
  assert.deepEqual(parts({}), [
    ["", 32.5],
    ["sdc-air", 27.5],
    ["sdc-spare", 20],
  ]);
  // It lands from the air.
  assert.deepEqual(parts({}, true)[0], ["sdc-air", 27.5]);
  assert.deepEqual(parts({ needM: 700, advisedM: 1000, verdict: "tight" }), [
    ["", 26],
    ["sdc-air", 44],
    ["sdc-spare", 10],
    ["sdc-spare sdc-past", 20],
  ]);
  assert.deepEqual(parts({ needM: 900, advisedM: 1000, verdict: "short" }), [
    ["", 26],
    ["sdc-air", 54],
    ["sdc-air sdc-past sdc-need", 10],
    ["sdc-spare sdc-past", 10],
  ]);
  assert.ok(
    !runwayHtml(end("29", { verdict: "none" }), false).includes("sdc-needs"),
  );
  for (const [surface, cls] of [
    ["asphalt", "sdc-strip"],
    ["grass", "sdc-strip sdc-soft"],
    ["ice", "sdc-strip"],
    ["", "sdc-strip sdc-unknown"],
  ]) {
    assert.ok(
      runwayHtml(end("29", { surface }), false).includes(`class="${cls}"`),
      surface,
    );
  }
});

test("fields: what the page says of each verdict, and of an aircraft without figures, escaped", () => {
  const { fieldsHtml } = looking().scope;
  const says = (sums, more) => {
    const row = { name: "<EDKB", op: "takeoff", state: "dry", why: "" };
    const rows = [Object.assign(row, { lessM: 0, note: "", sums }, more)];
    return fieldsHtml({ rows }, [0], null)
      .replace(/<\/div>|<\/span>/g, " ")
      .replace(/<[^>]*>/g, "")
      .replace(/&nbsp;|\u00a0/g, " ")
      .replace(/ +/g, " ")
      .trim();
  };
  const tail = " A guide: your handbook and the AIP decide.";
  assert.equal(
    says(sums(end("29"))),
    "&lt;EDKB takeoff, asphalt, 0.3 % down 320 m left 29" +
      " Needs 480 of 800 m 7 kt head \u00b7 10 left" +
      tail,
  );
  assert.match(
    says(sums(end("29", { verdict: "tight", availableM: 550, leftM: 70 })), {
      lessM: 250,
    }),
    /Tight, 70 m left 29 Needs 480 of 550 m, 250 m left out 7 kt/,
  );
  assert.match(
    says(sums(end("29", { verdict: "short", needM: 810, leftM: -10 }))),
    /down 10 m too short 29 Needs 810 of 800 m 7 kt/,
  );
  // The temperature not known; an older SkyDemonConnect doesn't tell coolM.
  const hot = { verdict: "short", needM: 1650, leftM: -850 };
  assert.match(
    says(sums(end("29", Object.assign({ coolM: 1550 }, hot)))),
    /850 m too short 29 Needs 1,550\u20131,650 of 800 m 7 kt/,
  );
  assert.match(
    says(sums(end("29", Object.assign({ coolM: undefined }, hot)))),
    /850 m too short 29 Needs 1,650 of 800 m 7 kt/,
  );
  const none = { verdict: "none", needM: 0 };
  assert.match(
    says(sums(end("29", Object.assign({ reason: "Too hot" }, none)))),
    /down No figure 29 800 m there 7 kt head \u00b7 10 left Too hot A/,
  );
  // Once for all fields, not for each.
  const reason = "No distances known for a <b>: enter your own";
  const unknown = Object.assign(sums(end("29", none)), { by: "", reason });
  assert.match(
    says(unknown),
    /No figure 29 800 m there .* left No distances known for a &lt;b&gt;: enter your own\.$/,
  );
  assert.equal(
    says(Object.assign(sums(), { reason: "No runway known" })),
    "&lt;EDKB takeoff No runway known" + tail,
  );
});

test("fields: the wind on a runway is drawn as an arrow the way it blows over it, in words, and nowhere where it isn't known", () => {
  const { windOnHtml } = looking().scope;
  const ROOM = { w: 840, font: 28, scale: 0.5 };
  // Where the arrow's point is of its middle, 1 as far as it reaches.
  const blows = (headKt, crossKt, room = ROOM) => {
    const html = windOnHtml(end("29", { headKt, crossKt }), room);
    const words = html.replace(/<[^>]*>/g, "").replace(/\u00a0/g, " ");
    const mid = Number(/viewBox="0 0 (\d+) /.exec(html)?.[1]) / 2;
    const to = /d="M[\d.]+ [\d.]+L([\d.]+) ([\d.]+)"/.exec(html);
    const at = to && to.slice(1).map((v) => Math.round((v - mid) / 1.2) / 10);
    return at ? [words, ...at.map((v) => v + 0)] : [words];
  };
  // The aircraft goes to the right in the drawing: a headwind blows left, one
  // from the left down.
  assert.deepEqual(blows(10, 0), ["10 kt head", -1, 0]);
  assert.deepEqual(blows(-4, 0), ["4 kt tail", 1, 0]);
  assert.deepEqual(blows(0, -6), ["6 kt left", 0, 1]);
  assert.deepEqual(blows(0, 6), ["6 kt right", 0, -1]);
  assert.deepEqual(blows(8, -6), ["8 kt head · 6 left", -0.8, 0.6]);
  assert.deepEqual(blows(0.2, 0.1), ["no wind"]);
  assert.deepEqual(blows(8, -6, null), ["8 kt head · 6 left"]);
  assert.deepEqual(blows(null, null), [""]);
});

test("fields: opened, the runways stand in the order of their numbers, with their whole length", () => {
  const { fieldsHtml } = looking().scope;
  const row = {
    name: "EDFE",
    op: "landing",
    state: "wet",
    why: "rain",
    lessM: 0,
    note: "",
    sums: sums(
      end("26", { thresholdM: 100, availableM: 500 }),
      end("08", { reason: "Tailwind beyond the handbook" }),
    ),
  };
  const html = fieldsHtml({ rows: [row] }, [0], 0).replace(/\u00a0/g, " ");
  const buttons = Array.from(
    html.matchAll(/class="([^"]*)" data-field="([^"]*)"/g),
    ([, cls, of]) => of + (cls.includes("sdc-picked") ? " picked" : ""),
  );
  assert.deepEqual(buttons, [
    "0 rwy 08",
    "0 rwy 26 picked",
    "0 is dry",
    "0 is wet picked",
    "0 is water",
    "0 is wetsnow",
    "0 is drysnow",
    "0 less 50",
    "0 less -50",
  ]);
  assert.match(html, />700 m asphalt</);
  assert.match(html, /Runway, the wind favours 26</);
  assert.match(html, /On it, as it rains there</);
});

test("fields: a runway's slope is in its line, apart to hide it where there is no room, and in what a tap opens; one not known only there", () => {
  const { scope } = looking();
  const row = (more) => ({
    name: "EDFE",
    op: "landing",
    state: "dry",
    why: "",
    lessM: 0,
    note: "",
    sums: sums(end("26", more)),
  });
  const says = (more, open) =>
    scope.fieldsHtml({ rows: [row(more)] }, [0], open).replace(/\u00a0/g, " ");
  const line = (html) => html.slice(0, html.indexOf("sdc-wind"));
  for (const [slope, inLine, opened] of [
    ["0.3 % down", ", 0.3 % down", "Slope: 0.3 % down"],
    ["level", ", level", "Slope: level"],
    ["", "", "Slope: not known, none counted"],
  ]) {
    const more = { ground: "asphalt, wet", slope };
    const html = says(more, null);
    assert.match(line(html), /landing, asphalt, wet/);
    assert.equal(
      line(html).includes('<span class="sdc-slope">' + inLine + "</span>"),
      inLine !== "",
      slope,
    );
    assert.ok(!html.includes("not known"));
    assert.ok(!html.includes("Slope:"));
    assert.ok(says(more, 0).includes(">" + opened + "</div>"), slope);
  }
  const { STYLE } = scope;
  assert.match(
    STYLE,
    /\.sdc-narrow \.sdc-slope, \.skydemon-connect \.sdc-wide \.sdc-slope \{ display: none; \}/,
  );
});

test("fields: on the way in only the field to land at is drawn, the other a line of what is left, until opened", () => {
  const { fieldsHtml } = looking().scope;
  const row = (name, op, over) => ({
    name,
    op,
    state: "dry",
    why: "",
    lessM: 0,
    note: "",
    sums: sums(end("26", over)),
  });
  const f = {
    rows: [null, row("EDFE", "landing"), row("EDFZ", "alternate")],
  };
  const shown = (places, open, inFlight) =>
    fieldsHtml(f, places, open, null, inFlight)
      .split('<div class="sdc-field">')
      .slice(1)
      .map((html) => [
        />(\w+)<\/span> <span/.exec(html)[1],
        html.includes("sdc-rwy"),
        html.includes("Needs"),
        html.includes("kt head"),
      ]);
  // In flight what is needed is below a tap, the wind isn't.
  const drawn = (name, open = false) => [name, true, open, true];
  const line = (name) => [name, false, false, false];
  assert.deepEqual(shown([1, 2], null, true), [drawn("EDFE"), line("EDFZ")]);
  // Diverted there, the destination.
  assert.deepEqual(shown([2, 1], null, true), [drawn("EDFZ"), line("EDFE")]);
  assert.deepEqual(shown([1, 2], 2, true), [
    drawn("EDFE"),
    drawn("EDFZ", true),
  ]);
  // All of them, with what is needed, on the page Plan.
  assert.deepEqual(shown([1, 2], null), [
    drawn("EDFE", true),
    drawn("EDFZ", true),
  ]);
  // In the colour of its verdict, with its mark.
  for (const [verdict, leftM, cls, mark, text] of [
    ["ok", 440, " sdc-fine", " ok", "440 m left"],
    ["tight", 40, " sdc-alert sdc-warn", " warn", "Tight, 40 m left"],
    ["short", -90, " sdc-alert sdc-low", " bad", "90 m too short"],
    ["none", 0, " sdc-dim", "", "No figure"],
  ]) {
    const said = `sdc-rest${cls}"><span class="sdc-mark${mark}"></span>${text}<`;
    f.rows[2] = row("EDFZ", "alternate", { verdict, leftM });
    const html = fieldsHtml(f, [1, 2], null, null, true);
    assert.ok(html.replace(/\u00a0/g, " ").includes(said), verdict);
  }
});

test("fields: the page Plan shows all of the route shown, Flight those that count now, a tap opens one, and none changes during a tap", () => {
  const { scope, sender, view, r, timers } = viewed();
  const row = (name, op) => ({
    name,
    op,
    state: "dry",
    why: "",
    lessM: 0,
    note: "",
    sums: ANSWER.from,
  });
  const f = {
    route: SHORT.id,
    rows: [row("EDAA", "takeoff"), row("EDBB", "landing"), null],
    now: [],
    known: ANSWER.known,
    own: null,
    named: true,
    said: "",
  };
  const { fieldRows, fieldNow, fieldsCard, ownMore } = r;
  const names = (ref) =>
    [...ref.instance.innerHTML.matchAll(/sdc-to">(\w+)</g)].map((m) => m[1]);
  const opened = () => fieldRows.instance.innerHTML.includes("On it");
  const hidden = (ref) => ref.instance.style.display === "none";
  assert.ok(hidden(fieldsCard) && hidden(fieldNow));
  sender.details.set(routeDetails(scope, SHORT));
  sender.fields.set(f);
  assert.deepEqual(names(fieldRows), ["EDAA", "EDBB"]);
  assert.ok(!hidden(fieldsCard) && hidden(fieldNow) && !opened());
  const winds = () =>
    (fieldNow.instance.innerHTML.match(/kt.head/g) || []).length;
  sender.fields.set(Object.assign({}, f, { now: [1, 0] }));
  assert.deepEqual(names(fieldNow), ["EDBB", "EDAA"]);
  assert.equal(winds(), 1);
  sender.fields.set(Object.assign({}, f, { now: [1] }));
  assert.deepEqual(names(fieldNow), ["EDBB"]);
  assert.ok(!hidden(fieldNow));

  const on = (attribute, value) => ({
    target: { getAttribute: (n) => (n === attribute ? value : null) },
  });
  const picked = [];
  sender.pickField = (of) => picked.push(of);
  fieldsCard.instance.listeners.click(on("data-row", "0"));
  assert.ok(opened());
  fieldsCard.instance.listeners.click(on("data-field", "0 is wet"));
  assert.ok(opened());
  assert.deepEqual(picked, ["0 is wet"]);

  // What comes during a tap shows after its click.
  const root = r.root.instance;
  root.listeners.mousedown();
  sender.fields.set(Object.assign({}, f, { rows: [f.rows[0], null, null] }));
  assert.deepEqual(names(fieldRows), ["EDAA", "EDBB"]);
  root.listeners.mouseup();
  timers[timers.length - 1][0]();
  assert.deepEqual(names(fieldRows), ["EDAA"]);
  fieldsCard.instance.listeners.click(on("data-row", "0"));
  assert.ok(!opened());

  // The pilot's own, with the buttons of an aircraft that has a name.
  assert.match(ownMore.instance.innerHTML, /data-field="own takeoff -100"/);
  sender.fields.set(Object.assign({}, f, { named: false }));
  assert.equal(ownMore.instance.innerHTML, "");
  // In two columns the other cards make room for them.
  root.clientWidth = 1280;
  view.measure();
  const { planRight, flightRight, importCard, metarCard } = r;
  const has = (column, card) =>
    column.instance.children.includes(card.instance);
  assert.ok(!has(planRight, importCard));
  assert.ok(!has(flightRight, metarCard));
  sender.fields.set(Object.assign({}, f, { now: [1] }));
  assert.ok(has(flightRight, metarCard));
  // Of another route than the one shown, none, and the others stay where they
  // are for its own, until no route is shown.
  sender.fields.set(Object.assign({}, f, { route: "r9" }));
  assert.ok(hidden(fieldsCard));
  assert.ok(!has(planRight, importCard));
  sender.details.set(null);
  assert.ok(has(planRight, importCard));
});

test("fields: the handbook's speed stands beside the wind on the page Flight, with its flaps, on Plan once opened", async () => {
  const rotates = [
    { setting: "", flaps: false, fromKt: 50, toKt: 60 },
    { setting: "flaps 20", flaps: true, fromKt: 45, toKt: 60 },
  ];
  const to = { setting: "full flaps", fromKt: 72, toKt: 72 };
  const t = looking({
    answer: { ...ANSWER, rotates, finals: { to, alternate: null } },
  });
  await t.look();
  const shown = t.looks.shown.get();
  assert.deepEqual(plain(shown.rows.map((row) => row && row.speed)), [
    { setting: "flaps 20", what: "rotate", kt: "45\u201360" },
    { setting: "full flaps", what: "final", kt: "72" },
    null,
  ]);
  const said = (at, open, inFlight) =>
    t.scope
      .fieldsHtml(shown, [at], open, null, inFlight)
      .replace(/<[^>]*>/g, "")
      .replace(/\u00a0/g, " ");
  assert.match(
    said(0, null, true),
    /7 kt head · 10 leftFlaps 20 · rotate 45\u201360 KIAS/,
  );
  assert.match(said(1, null, true), /Full flaps · final 72 KIAS/);
  assert.match(said(1, 1, true), /Full flaps · final 72 KIAS/);
  assert.match(said(1, 1, false), /Full flaps · final 72 KIAS/);
  assert.doesNotMatch(said(1, null, false), /KIAS/);
  // For the flight's summary, each landing with its own.
  assert.deepEqual(
    plain(t.looks.landings()).map((l) => [l.airport, l.final]),
    [
      ["EDFE", to],
      ["EDFE", to],
    ],
  );
});

test("fields: an older SkyDemonConnect tells no speeds to show", async () => {
  const rotates = [{ flaps: true, fromKt: 45, toKt: 60 }];
  const t = looking({ answer: { ...ANSWER, rotates } });
  await t.look();
  const { rows } = t.looks.shown.get();
  assert.deepEqual(plain(rows.map((row) => row && row.speed)), [
    null,
    null,
    null,
  ]);
  assert.equal(t.looks.landings()[0].final, null);
});

const ILS_26 = {
  icao: "VEDEDFEIFSW ",
  freqMHz: 110.3,
  hasGlideslope: true,
  glideslopeAngle: 3,
  localizerCourse: 257.6,
};

/** In the air 5 NM from EDFE, flying west, its runway with ils26 and ils08. */
async function arriving(ils26, ils08, more = {}) {
  const [r] = EDFE.runways;
  const ils = { primaryILSFrequency: ils08, secondaryILSFrequency: ils26 };
  const fac = { ...EDFE, runways: [{ ...r, ...ils }] };
  const { vfr = true, nav = [], ...values } = more;
  const t = looking({
    route: { ...ROUTE, vfr },
    facs: [EDKB, fac],
    times: { ...NO_TIMES, offBlocks: 1, takeoff: 2 },
    values: {
      "SIM ON GROUND": 0,
      "PLANE LATITUDE": 49.97,
      "PLANE LONGITUDE": 8.77,
      "GPS GROUND TRUE TRACK": 264,
      "GROUND VELOCITY": 119.6,
      ...values,
    },
  });
  t.sender.radios = { get: () => t.radios };
  t.radios = { com: [], nav };
  await t.look();
  await t.look();
  return t;
}

test("fields: the ILS a NAV radio is on shows as the aircraft arrives, with its rate down", async () => {
  for (const nav of [
    [["110.30", "113.00"]],
    [
      ["113.00", "114.00"],
      ["", "110.30"],
    ],
  ]) {
    const t = await arriving(ILS_26, { freqMHz: 0 }, { nav });
    const shown = t.looks.ils();
    assert.deepEqual(
      [shown.name, shown.airport, shown.freq, shown.ident],
      ["ILS 26", "EDFE", "110.30", "IFSW"],
    );
    assert.deepEqual([shown.course, shown.path], ["258", "3.0"]);
    assert.deepEqual(plain(shown.down), { kt: 120, fpm: 640 });
    // As the page has it: no minimums, which nobody knows, and nothing missed.
    const html = t.scope.approachHtml(shown, null, null);
    assert.match(html, /data-tune="nav 110\.30"/);
    assert.equal(
      html
        .replace(/<[^>]*>/g, "|")
        .replace(/\u00a0/g, " ")
        .replace(/[|\s]*\|[|\s]*/g, "|"),
      "|ILS 26|EDFE|110.30 IFSW|Course|258°M|Glidepath|3.0°|At 120 kt|640 ft/min|",
    );
    // The same as the aircraft flies on, so that the page isn't made anew.
    t.values["PLANE LONGITUDE"] = 8.76;
    assert.deepEqual(plain(t.looks.ils()), plain(shown));
    t.values["SIM ON GROUND"] = 1;
    assert.equal(t.looks.ils(), null);
  }
});

test("fields: an ILS no radio is on shows for an IFR route alone, that of the runway shown", async () => {
  const both = [ILS_26, { ...ILS_26, freqMHz: 111.5, icao: "VEDEDFEIFSE " }];
  assert.equal((await arriving(...both)).looks.ils(), null);
  const t = await arriving(...both, { vfr: false });
  assert.equal(t.looks.ils().name, "ILS 26");
  // The one tuned goes before it.
  t.radios.nav = [["111.50", ""]];
  assert.equal(t.looks.ils().name, "ILS 08");
  // Another runway than the one shown has none to tell of.
  const other = await arriving({ freqMHz: 0 }, both[1], { vfr: false });
  assert.equal(other.looks.ils(), null);
});

test("fields: of two ILSs of a frequency it is that of the runway shown, else the one ahead", async () => {
  const nav = [["110.30", ""]];
  const t = await arriving(ILS_26, ILS_26, { nav });
  assert.equal(t.looks.ils().name, "ILS 26");
  t.looks.told = null;
  assert.equal(t.looks.ils().name, "ILS 26");
  t.values["GPS GROUND TRUE TRACK"] = 80;
  assert.equal(t.looks.ils().name, "ILS 08");
});

test("fields: a localizer alone has no way down, and an ILS with odd data shows what is right of it", async () => {
  const nav = [["110.30", ""]];
  const loc = await arriving({ ...ILS_26, hasGlideslope: false }, null, {
    nav,
  });
  const { name, path, down } = loc.looks.ils();
  assert.deepEqual([name, path, down], ["LOC 26", "", null]);
  assert.doesNotMatch(
    loc.scope.approachHtml(loc.looks.ils(), null, null),
    /Minimums|Glidepath|ft\/min/,
  );
  const odd = await arriving(
    {
      freqMHz: 110.3,
      hasGlideslope: true,
      glideslopeAngle: 0,
      localizerCourse: -1,
    },
    undefined,
    { nav },
  );
  const shown = odd.looks.ils();
  assert.deepEqual(
    [shown.name, shown.ident, shown.course, shown.path],
    ["LOC 26", "", "", ""],
  );
});
