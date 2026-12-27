// Unit tests of the frequency called next, which both scripts put on COM1's
// standby once COM1's active is one of the field's, see NextCall. See
// load.js and efb-cockpit-helpers.js.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { plain } = require("./load.js");
const { poll, simFac } = require("./efb-helpers.js");
const { cockpitSender } = require("./efb-cockpit-helpers.js");

const ACTIVE = "COM ACTIVE FREQUENCY:1";
const STANDBY = "COM STANDBY FREQUENCY:1";
const TAPPED = "L:SKYDEMONCONNECT_TAPPED_COM1";

// The sim's kinds of frequency.
const [GND, TWR, DEL, APP, DEP, FSS, CTAF] = [5, 6, 7, 8, 9, 11, 4];

/** An airport of the sim's, its frequencies each [type, MHz, name]. */
const field = (code, lon, ...of) =>
  Object.assign(simFac("A", code, 50, lon), {
    frequencies: of.map(([type, freqMHz, name = ""]) => ({
      type,
      freqMHz,
      name,
    })),
  });

const FULL = [
  [DEL, 121.855, "DELIVERY"],
  [GND, 121.705, "APRON"],
  [GND, 121.905, "GROUND"],
  [TWR, 118.705, "TOWER"],
  [DEP, 125.155, "DEPARTURE"],
  [APP, 120.855, "APPROACH"],
  [FSS, 128.955, "LANGEN INFORMATION"],
];

const point = (lon, more) => ({
  lat: 50,
  lon,
  type: "Aerodrome",
  aerodrome: true,
  ...more,
});

/** A VFR route from 7° E to lon, 1° of which are 38.6 NM. */
const to = (lon, more = {}) => ({
  id: "r" + lon,
  name: "Aa - Bb",
  vfr: true,
  loads: [],
  points: [
    point(7),
    { lat: 50, lon: (7 + lon) / 2, type: "ReportingPoint" },
    point(lon),
  ],
  ...more,
});

/**
 * An aircraft at 7° E, its avionics on, COM1 on active and standby, with
 * the airports given, by which the pilot flies route, null for none:
 * { on, flip, tune, tap, fly, after, keys, ... }, after(s) s seconds on,
 * each looked at, a poll each third, and what was told in them.
 */
function pilot(airports, route, [active, standby], values = {}, refused = []) {
  const box = { route, facilities: airports, state: "INGAME" };
  const t = cockpitSender(
    box,
    { [ACTIVE]: active, [STANDBY]: standby, ...values },
    refused,
  );
  const { setup } = t.s;
  const { next } = setup;
  setup.fisAt = async () => t.fis || null;
  const keys = () => plain(t.all.map(([k, v]) => [k, v / 1e6]));
  const after = async (s) => {
    const told = [];
    for (let i = 1; i <= s; i++) {
      t.clock.now += 1000;
      next.look();
      if (i % 3 === 0) {
        told.push(await next.tick(t.route, t.s.tracker.blocks, () => true));
      }
    }
    return plain(told.filter(Boolean));
  };
  return Object.assign(t, {
    route,
    setup,
    next,
    keys,
    after,
    flip: () => {
      [t.values[ACTIVE], t.values[STANDBY]] = [
        t.values[STANDBY],
        t.values[ACTIVE],
      ];
    },
    com: () => [t.values[ACTIVE], t.values[STANDBY]],
    fly: (lon, more) =>
      Object.assign(t.values, {
        "SIM ON GROUND": 0,
        "PLANE LONGITUDE": lon,
        ...more,
      }),
  });
}

const line = (what) => [
  {
    line: "Next call: COM1 standby " + what[0],
    summary: "Next call: STBY " + what[1],
    ok: true,
  },
];
const GROUND = line(["Ground 121.905", "GND 121.905"]);
const TOWER = line(["Tower 118.705", "TWR 118.705"]);
const FIS = line(["FIS 128.955 of the sim's airport data", "FIS 128.955"]);

test("NextCall: VFR, Delivery, Apron, Ground, Tower and the FIS, each 10 s after the flip, once", async () => {
  const t = pilot([field("EDAA", 7, ...FULL)], to(9), [121.855, 121.705]);
  assert.deepEqual(await t.after(30), []);
  for (const [told, com] of [
    [GROUND, [121.705, 121.905]],
    [TOWER, [121.905, 118.705]],
    [FIS, [118.705, 128.955]],
  ]) {
    t.flip();
    // Not before 10 s of it, by a poll each 3 s.
    assert.deepEqual(await t.after(9), []);
    assert.deepEqual(await t.after(6), told);
    assert.deepEqual(t.com(), com);
    assert.deepEqual(await t.after(30), []);
  }
  // The FIS is the last.
  t.flip();
  assert.deepEqual(await t.after(30), []);
  assert.deepEqual(t.com(), [128.955, 118.705]);
  // Only COM1's standby was ever set.
  assert.deepEqual(t.keys(), [
    ["K:COM_STBY_RADIO_SET_HZ", 121.905],
    ["K:COM_STBY_RADIO_SET_HZ", 118.705],
    ["K:COM_STBY_RADIO_SET_HZ", 128.955],
  ]);
});

test("NextCall: IFR, the Departure radar after the Tower, its Approach without one", async () => {
  const ifr = to(9, { vfr: false });
  const t = pilot([field("EDAA", 7, ...FULL)], ifr, [121.905, 118.705]);
  await t.after(6);
  t.flip();
  assert.deepEqual(
    await t.after(15),
    line(["Departure 125.155", "DEP 125.155"]),
  );
  const none = pilot(
    [field("EDAA", 7, ...FULL.filter((f) => f[0] !== DEP))],
    ifr,
    [121.905, 118.705],
  );
  await none.after(6);
  none.flip();
  assert.deepEqual(
    await none.after(15),
    line(["Approach 120.855", "APP 120.855"]),
  );
});

test("NextCall: flipped back within 10 s, nothing, and nothing twice, however often flipped", async () => {
  const t = pilot([field("EDAA", 7, ...FULL)], to(9), [121.905, 118.705]);
  await t.after(6);
  t.flip();
  assert.deepEqual(await t.after(8), []);
  t.flip();
  assert.deepEqual(await t.after(40), []);
  assert.deepEqual(t.com(), [121.905, 118.705]);
  t.flip();
  assert.deepEqual(await t.after(15), FIS);
  // The pilot takes the Ground back, and the Tower again.
  t.values[STANDBY] = 121.905;
  await t.after(3);
  for (let i = 0; i < 4; i++) {
    t.flip();
    assert.deepEqual(await t.after(20), []);
  }
  assert.deepEqual(t.com(), [118.705, 121.905]);
  assert.equal(t.keys().length, 1);
});

test("NextCall: a station missing is skipped, one frequency of two counts once, also as 8.33 kHz names it", async () => {
  // No Ground nor Apron.
  const t = pilot(
    [field("EDAA", 7, FULL[0], FULL[3])],
    to(9),
    [122.8, 121.855],
  );
  await t.after(6);
  t.flip();
  assert.deepEqual(await t.after(15), TOWER);
  // The Ground on the Tower's, once by its 25 kHz name.
  const one = pilot(
    [field("EDAA", 7, FULL[0], [GND, 118.7], FULL[3], FULL[6])],
    to(9),
    [121.855, 118.7],
  );
  await one.after(6);
  one.flip();
  assert.deepEqual(await one.after(15), FIS);
});

test("NextCall: a frequency on a COM radio already isn't set, nor on an aircraft without COM1", async () => {
  const t = pilot([field("EDAA", 7, ...FULL)], to(9), [121.905, 118.705], {
    "COM ACTIVE FREQUENCY:2": 128.955,
  });
  await t.after(6);
  t.flip();
  assert.deepEqual(await t.after(20), []);
  assert.deepEqual(t.com(), [118.705, 121.905]);
  const none = pilot([field("EDAA", 7, ...FULL)], to(9), [121.905, 118.705], {
    "COM AVAILABLE:1": 0,
  });
  await none.after(6);
  none.flip();
  assert.deepEqual(await none.after(20), []);
});

test("NextCall: a standby the pilot tuned or tapped stays, the former active and SkyDemonConnect's own don't", async () => {
  const at = () =>
    pilot([field("EDAA", 7, ...FULL)], to(9), [121.905, 118.705]);
  // Tuned after the flip.
  const tuned = at();
  await tuned.after(6);
  tuned.flip();
  await tuned.after(3);
  tuned.values[STANDBY] = 122.805;
  assert.deepEqual(await tuned.after(30), []);
  assert.equal(tuned.values[STANDBY], 122.805);
  // Tuned before, the active changed without a flip, as an ATC program
  // tunes it: still the pilot's.
  const before = at();
  await before.after(6);
  before.values[STANDBY] = 122.805;
  await before.after(3);
  before.values[ACTIVE] = 118.705;
  assert.deepEqual(await before.after(30), []);
  // Not tuned since the start: replaced.
  const same = at();
  await same.after(6);
  same.values[ACTIVE] = 118.705;
  same.values[STANDBY] = 121.905;
  assert.deepEqual(await same.after(15), FIS);
  // Tapped, though it was there already.
  const tapped = at();
  await tapped.after(6);
  tapped.flip();
  await tapped.after(3);
  tapped.values[TAPPED] = 121.905;
  assert.deepEqual(await tapped.after(30), []);
  assert.equal(tapped.values[STANDBY], 121.905);
  // Chosen, flipped to and back, soon or later, e.g. as nobody answers there
  // or it is an ATIS: the pilot's still.
  for (const s of [5, 40]) {
    const over = at();
    await over.after(6);
    over.flip();
    await over.after(3);
    over.values[STANDBY] = 122.805;
    await over.after(12);
    for (let i = 0; i < 3; i++) {
      over.flip();
      assert.deepEqual(await over.after(s), []);
      over.flip();
      assert.deepEqual(await over.after(s), []);
      assert.deepEqual(over.com(), [118.705, 122.805]);
    }
  }
  // Tapped again after a set-up forgot it, and set it too.
  const again = at();
  again.values[TAPPED] = 122.805;
  await again.after(6);
  again.values[STANDBY] = 122.805;
  again.values[TAPPED] = 0;
  await again.after(3);
  again.next.chosen = false;
  again.values[TAPPED] = 122.805;
  await again.after(3);
  again.values[ACTIVE] = 118.705;
  assert.deepEqual(await again.after(30), []);
  // What SkyDemonConnect sets isn't the pilot's.
  const own = at();
  await own.after(6);
  own.next.sets([{ key: "com1s", want: 119.305 }]);
  own.values[STANDBY] = 119.3;
  await own.after(3);
  own.values[ACTIVE] = 118.705;
  assert.deepEqual(await own.after(15), FIS);
});

test("NextCall: nothing in the seconds after the avionics' power came, as the radios restore theirs", async () => {
  const t = pilot([field("EDAA", 7, ...FULL)], to(9), [121.905, 118.705]);
  await t.after(6);
  t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
  await t.after(3);
  t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  await t.after(2);
  t.flip();
  assert.deepEqual(await t.after(40), []);
  // Nor does one from before the power went.
  t.flip();
  await t.after(3);
  t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 0;
  assert.deepEqual(await t.after(20), []);
  t.values["ELECTRICAL AVIONICS BUS VOLTAGE"] = 28;
  t.flip();
  assert.deepEqual(await t.after(40), []);
  // The standby restored isn't the pilot's either.
  t.flip();
  assert.deepEqual(await t.after(15), []);
  t.flip();
  assert.deepEqual(await t.after(15), FIS);
});

test("NextCall: at a field without a Tower the FIS, openAIP's with its credit, and inbound nothing", async () => {
  const radio = [CTAF, 122.505, "BBBB RADIO"];
  const t = pilot(
    [field("EDAA", 7, radio), field("EDBB", 9, radio, [APP, 120.855])],
    to(9),
    [118, 122.505],
  );
  t.fis = { mhz: 126.955, what: "FIS", part: "", name: "", from: "openAIP" };
  await t.after(6);
  t.flip();
  assert.deepEqual(
    await t.after(15),
    line([
      "FIS 126.955 of openAIP (www.openaip.net, CC BY-NC 4.0)",
      "FIS 126.955",
    ]),
  );
  t.fly(8.5);
  await t.after(6);
  t.values[ACTIVE] = 120.855;
  assert.deepEqual(await t.after(15), line(["CTAF 122.505", "CTAF 122.505"]));
  t.flip();
  assert.deepEqual(await t.after(30), []);
  assert.deepEqual(t.com(), [122.505, 120.855]);
});

test("NextCall: inbound the Tower, the Ground and the Apron, once until the turnaround, also after a missed approach", async () => {
  const t = pilot(
    [field("EDAA", 7, ...FULL), field("EDBB", 9, ...FULL)],
    to(9),
    [128.955, 120.855],
  );
  t.fly(8);
  await t.after(6);
  // Not near yet: neither field's.
  t.flip();
  assert.deepEqual(await t.after(30), []);
  // Near, the Approach tuned already counts from there.
  t.fly(8.5);
  assert.deepEqual(await t.after(3), []);
  assert.deepEqual(await t.after(15), TOWER);
  t.flip();
  assert.deepEqual(await t.after(15), GROUND);
  // Missed: the Approach again, and the Tower.
  t.values[STANDBY] = 120.855;
  await t.after(3);
  t.flip();
  assert.deepEqual(await t.after(30), []);
  t.flip();
  assert.deepEqual(await t.after(30), []);
  assert.equal(t.values[STANDBY], 120.855);
  // Landed: the Ground, and the Apron.
  t.fly(9, { "SIM ON GROUND": 1 });
  t.values[STANDBY] = 121.905;
  await t.after(3);
  t.flip();
  assert.deepEqual(await t.after(15), line(["Apron 121.705", "APRON 121.705"]));
  // The next flight, from there: the departure's again.
  t.setup.nextFlight();
  t.route = Object.assign(to(9), {
    points: [point(9), point(7)],
  });
  t.values[STANDBY] = 121.855;
  await t.after(3);
  t.flip();
  await t.after(15);
  t.flip();
  assert.equal(t.next.side, "departure");
  t.values[ACTIVE] = 121.705;
  assert.deepEqual(await t.after(15), GROUND);
});

test("NextCall: neither field's on the way, nor the start's once far from it", async () => {
  const t = pilot([field("EDAA", 7, ...FULL)], to(9), [121.905, 118.705]);
  await t.after(6);
  t.fly(7.2);
  await t.after(3);
  t.flip();
  assert.deepEqual(await t.after(30), []);
  // Nor back near it.
  t.fly(7.01);
  t.flip();
  assert.deepEqual(await t.after(30), []);
});

test("NextCall: diverted, the alternate's near it, the destination's first", async () => {
  const alt = [
    [TWR, 119.105],
    [GND, 121.605],
  ];
  const t = pilot(
    [
      field("EDAA", 7, ...FULL),
      field("EDBB", 9, ...FULL),
      field("EDCC", 8.4, ...alt),
    ],
    to(9, { alternate: { code: "EDCC", lat: 50, lon: 8.4 } }),
    [120.855, 119.105],
  );
  t.fly(8.3);
  await t.after(12);
  t.flip();
  assert.deepEqual(await t.after(15), line(["Ground 121.605", "GND 121.605"]));
  t.values[ACTIVE] = 118.705;
  assert.deepEqual(await t.after(15), GROUND);
});

test("NextCall: flipped to, off and to again, the 10 s start over, and the next call still comes", async () => {
  const t = pilot([field("EDAA", 7, ...FULL)], to(9), [121.855, 122.805]);
  await t.after(6);
  t.values[ACTIVE] = 121.905;
  await t.after(5);
  // To another and back, both within the 10 s.
  t.values[STANDBY] = 121.855;
  await t.after(1);
  t.next.chosen = false;
  t.flip();
  await t.after(3);
  t.flip();
  assert.deepEqual(await t.after(8), []);
  assert.deepEqual(await t.after(6), TOWER);
});

test("NextCall: past the alternate on the way out nothing, once at the destination also farther from it than from the start", async () => {
  const alt = [
    [APP, 119.505],
    [TWR, 119.105],
    [GND, 121.605],
  ];
  const t = pilot(
    [
      field("EDAA", 7, ...FULL),
      field("EDBB", 8, ...FULL),
      field("EDCC", 7.4, ...alt),
    ],
    to(8, { alternate: { code: "EDCC", lat: 50, lon: 7.4 } }),
    [128.955, 119.505],
  );
  t.fly(7.14);
  await t.after(6);
  t.flip();
  assert.deepEqual(await t.after(30), []);
  // Back towards the start after the aircraft was at the destination.
  t.fly(7.9);
  await t.after(6);
  t.fly(7.14);
  await t.after(6);
  t.values[ACTIVE] = 119.105;
  assert.deepEqual(await t.after(15), line(["Ground 121.605", "GND 121.605"]));
});

test("NextCall: the radar of the alternate leaves the arrival preset, and that of both is the nearer one's after the destination", async () => {
  const alt = [
    [APP, 119.505],
    [TWR, 119.105],
    [GND, 121.605],
  ];
  const ends = (...of) => [
    field("EDAA", 7, ...FULL),
    field("EDBB", 9, ...FULL.slice(0, 4), ...of),
    field("EDCC", 8.7, ...alt),
  ];
  const away = to(9, { alternate: { code: "EDCC", lat: 50, lon: 8.7 } });
  // On the alternate's radar as the arrival begins, beside the way there.
  const t = pilot(ends([APP, 120.855]), away, [128.955, 119.505]);
  t.fly(7.8);
  await t.after(6);
  t.flip();
  await t.after(15);
  t.next.sets([{ key: "com1s", want: 120.855 }]);
  t.values[STANDBY] = 120.855;
  t.fly(8.5);
  assert.deepEqual(await t.after(40), []);
  assert.deepEqual(t.com(), [119.505, 120.855]);

  // One radar for both: the destination's Tower, then the alternate's.
  const one = pilot(ends([APP, 119.505]), away, [128.955, 119.505]);
  one.fly(8.6);
  await one.after(6);
  one.flip();
  assert.deepEqual(await one.after(15), TOWER);
  one.fly(8.99);
  await one.after(3);
  one.values[ACTIVE] = 118.705;
  await one.after(3);
  one.values[STANDBY] = 119.505;
  one.fly(8.8);
  await one.after(3);
  one.flip();
  assert.deepEqual(await one.after(15), line(["Tower 119.105", "TWR 119.105"]));
});

test("NextCall: the start as the alternate, on the way out nothing, home again its Tower", async () => {
  const t = pilot(
    [field("EDAA", 7, ...FULL), field("EDBB", 9, ...FULL)],
    to(9, { alternate: { code: "EDAA", lat: 50, lon: 7 } }),
    [118.705, 125.155],
  );
  await t.after(6);
  t.fly(7.05);
  await t.after(3);
  t.flip();
  t.fly(7.2);
  await t.after(3);
  t.values[ACTIVE] = 120.855;
  assert.deepEqual(await t.after(30), []);
  t.fly(7.6);
  await t.after(3);
  t.values[ACTIVE] = 128.955;
  await t.after(3);
  t.fly(7.4);
  t.values[ACTIVE] = 120.855;
  assert.deepEqual(await t.after(15), []);
  assert.deepEqual(t.com(), [120.855, 118.705]);
  t.values[STANDBY] = 128.955;
  await t.after(3);
  t.values[ACTIVE] = 118.705;
  t.values[STANDBY] = 120.855;
  assert.deepEqual(await t.after(15), GROUND);
});

test("NextCall: the next route of a plan from the field landed at, without a turnaround, has its departure's calls", async () => {
  const t = pilot(
    [field("EDAA", 7, ...FULL), field("EDBB", 9, ...FULL)],
    to(9),
    [121.905, 118.705],
  );
  t.fly(8.9);
  await t.after(6);
  t.fly(9, { "SIM ON GROUND": 1 });
  t.route = { ...to(9, { id: "next" }), points: [point(9), point(11)] };
  await t.after(6);
  t.flip();
  assert.deepEqual(await t.after(15), FIS);
});

test("NextCall: in the circuit nothing after the Tower, home from farther the field's as inbound", async () => {
  const round = (lon) =>
    to(7, { points: [point(7), { lat: 50, lon }, point(7)] });
  const near = pilot(
    [field("EDAA", 7, ...FULL)],
    round(7.05),
    [121.905, 118.705],
  );
  await near.after(6);
  near.flip();
  assert.deepEqual(await near.after(30), []);
  assert.deepEqual(near.com(), [118.705, 121.905]);

  const far = pilot(
    [field("EDAA", 7, ...FULL)],
    round(7.5),
    [121.905, 118.705],
  );
  await far.after(6);
  far.flip();
  assert.deepEqual(await far.after(15), FIS);
  far.fly(7.3);
  assert.deepEqual(await far.after(30), []);
  far.flip();
  await far.after(15);
  far.flip();
  assert.deepEqual(await far.after(15), GROUND);
});

test("NextCall: without a route at the airport set up alone, off by its switch, on again", async () => {
  const at = field("EDAA", 7, ...FULL);
  const t = pilot([at], null, [121.905, 118.705]);
  await t.after(6);
  t.flip();
  assert.deepEqual(await t.after(30), []);
  t.flip();
  await t.after(3);
  t.setup.setupRoute = to(9, { id: "airport:EDAA", points: [point(7)] });
  t.next.on = false;
  t.flip();
  assert.deepEqual(await t.after(12), []);
  t.next.on = true;
  assert.deepEqual(await t.after(3), FIS);
});

test("NextCall: not taken is said, not set again; the set-up's reads again leave both sides", async () => {
  const t = pilot([field("EDAA", 7, ...FULL)], to(9), [121.905, 118.705], {}, [
    "K:COM_STBY_RADIO_SET_HZ",
  ]);
  const step = (key, want) => [key, { key, want, result: "set" }];
  t.setup.applied = {
    steps: new Map([step("com1", 121.905), step("com1s", 118.705)]),
  };
  await t.after(6);
  t.flip();
  assert.deepEqual(await t.after(15), [
    {
      line: "Next call: COM1 standby FIS 128.955 not taken by this aircraft",
      summary: "Next call: FIS 128.955; not taken: COM1 STBY",
      ok: false,
    },
  ]);
  assert.deepEqual(await t.after(60), []);
  assert.deepEqual(
    [...t.setup.applied.steps.values()].map((s) => s.result),
    ["kept", "kept"],
  );
});

test("NextCall: flipped to before it was read back, nothing is told of it", async () => {
  const t = pilot([field("EDAA", 7, ...FULL)], to(9), [121.905, 118.705]);
  await t.after(6);
  t.values[ACTIVE] = 118.705;
  const { set } = t.next;
  t.next.set = async (...args) => {
    const told = set.apply(t.next, args);
    while (t.values[STANDBY] !== 128.955) {
      await null;
    }
    t.flip();
    return told;
  };
  assert.deepEqual(await t.after(15), []);
  assert.deepEqual(t.com(), [128.955, 118.705]);
  assert.equal(t.keys().length, 1);
});

test("NextCall: while a set-up runs, a flip counts once it ended, another change doesn't", async () => {
  for (const [active, told] of [
    [118.705, FIS],
    [121.705, []],
  ]) {
    const t = pilot([field("EDAA", 7, ...FULL)], to(9), [121.905, 118.705]);
    await t.after(6);
    let runs = true;
    t.setup.runs = () => runs;
    t.flip();
    t.values[ACTIVE] = active;
    assert.deepEqual(await t.after(15), []);
    runs = false;
    assert.deepEqual(await t.after(15), told);
  }
});

test("NextCall: one on standby already as the radio rounded it isn't set again", async () => {
  const at = field("EDAA", 7, [GND, 121.91], [TWR, 118.71], FULL[6]);
  const t = pilot([at], to(9), [121.9, 118.7]);
  await t.after(6);
  t.flip();
  await t.after(3);
  t.flip();
  assert.deepEqual(await t.after(30), []);
  assert.deepEqual(t.keys(), []);
});

test("NextCall: one tapped before the script loaded, on standby still, stays", async () => {
  const t = pilot([field("EDAA", 7, ...FULL)], to(9), [121.905, 122.805], {
    [TAPPED]: 122.805,
  });
  await t.after(6);
  t.values[ACTIVE] = 118.705;
  assert.deepEqual(await t.after(30), []);
  assert.deepEqual(t.com(), [118.705, 122.805]);
});

test("NextCall: a radio of 25 kHz steps, and a lookup the sim didn't answer, tried again", async () => {
  const at = field("EDAA", 7, [GND, 121.91], [TWR, 118.71], FULL[6]);
  const t = pilot([at], to(9), [121.905, 118.7]);
  await t.after(6);
  t.flip();
  assert.deepEqual(await t.after(15), FIS);

  const box = pilot([], to(9), [121.905, 118.705]);
  await box.after(6);
  box.flip();
  box.setup.facLoader = () => null;
  assert.deepEqual(await box.after(15), []);
  const found = pilot([field("EDAA", 7, ...FULL)], to(9), [1, 1]);
  box.setup.facLoader = found.setup.facLoader;
  assert.deepEqual(await box.after(3), FIS);
});

test("NextCall: a script loaded in flight repeats nothing, and takes the standby for the pilot's until a flip", async () => {
  const fields = [field("EDAA", 7, ...FULL), field("EDBB", 9, ...FULL)];
  const t = pilot(fields, to(9), [118.705, 122.805], {
    "SIM ON GROUND": 0,
    "PLANE LONGITUDE": 8.5,
  });
  assert.deepEqual(await t.after(60), []);
  t.values[ACTIVE] = 120.855;
  assert.deepEqual(await t.after(30), []);
  assert.deepEqual(t.com(), [120.855, 122.805]);
  t.values[STANDBY] = 118.705;
  await t.after(3);
  t.flip();
  assert.deepEqual(await t.after(15), GROUND);
});

test("Sender: the next call by the app while no route plugin loads the routes, an EFB notification, a warning where not taken", async () => {
  const box = { route: to(9), facilities: [], g1000: true };
  const { s } = cockpitSender(box, {});
  const ticked = [];
  let told = null;
  s.setup.next.tick = (route) => {
    ticked.push(route && route.id);
    return Promise.resolve(told);
  };
  const shown = [];
  s.notify = (text, style) => shown.push([text, style]);
  await poll(s);
  await poll(s);
  assert.deepEqual(ticked, []);
  box.g1000 = false;
  s.avionics = false;
  s.settleUntil = 0;
  told = { line: "Next call: a", summary: "", ok: true };
  await poll(s);
  told = { line: "Next call: b", summary: "", ok: false };
  await poll(s);
  assert.deepEqual([...new Set(ticked)], ["r9"]);
  const next = shown.filter(([text]) => text.startsWith("Next call: "));
  assert.deepEqual(next, [
    ["Next call: a", "info"],
    ["Next call: b", "warning"],
  ]);
});
