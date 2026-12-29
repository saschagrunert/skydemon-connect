// Unit tests of the next VOR along the way, which both scripts put on NAV1's
// standby in flight, see NextVor; whole flights in simtest/nextvor.test.js.
// See load.js and efb-cockpit-helpers.js.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { plain } = require("./load.js");
const { simFac } = require("./efb-helpers.js");
const { cockpitSender } = require("./efb-cockpit-helpers.js");

const ACTIVE = "NAV ACTIVE FREQUENCY:1";
const STANDBY = "NAV STANDBY FREQUENCY:1";
const NAV2 = "NAV ACTIVE FREQUENCY:2";
const TAPPED = "L:SKYDEMONCONNECT_TAPPED_NAV1";
const STBY_KEY = "K:NAV1_STBY_SET_HZ";

const vor = (ident, freqMHz, lon, more) =>
  Object.assign(simFac("V", ident, 50, lon), { ident, freqMHz, ...more });
const [AAA, BBB, CCC] = [
  vor("AAA", 113.2, 7.5),
  vor("BBB", 114.3, 8),
  vor("CCC", 115.4, 8.5),
];
const at = (lon) => ({ lat: 50, lon });
const radio = ({ lon }) => ({ at: at(lon), radio: true });
const WAY = [{ at: at(7) }, radio(AAA), radio(BBB), radio(CCC), { at: at(9) }];

/**
 * An aircraft in flight along points, to the one numbered to, NAV1 on active
 * and standby, the stations those of the sim: { way, after, nav, flip, sets },
 * after(s) s seconds on, looked at each, a poll each third, and what was told.
 */
function pilot(points, to, [active, standby], stations = [AAA, BBB, CCC]) {
  const box = { route: null, facilities: stations, state: "INGAME" };
  const t = cockpitSender(box, { [ACTIVE]: active, [STANDBY]: standby });
  const { nextVor } = t.s.setup;
  const way = { points, to };
  nextVor.way = () => way;
  const after = async (s) => {
    const told = [];
    for (let i = 1; i <= s; i++) {
      t.clock.now += 1000;
      nextVor.look();
      if (i % 3 === 0) {
        told.push(await nextVor.tick(() => true));
      }
    }
    return plain(told.filter(Boolean));
  };
  const nav = () => [t.values[ACTIVE], t.values[STANDBY]];
  return Object.assign(t, {
    box,
    nextVor,
    way,
    after,
    nav,
    // Off the ground once the avionics' power lasted, so that the standby
    // isn't one of before.
    fly: async () => {
      assert.deepEqual(await after(30), []);
      Object.assign(t.values, { "SIM ON GROUND": 0, "GROUND VELOCITY": 90 });
    },
    flip: () => {
      [t.values[ACTIVE], t.values[STANDBY]] = nav().reverse();
    },
    sets: () => t.all.filter(([key]) => key === STBY_KEY).length,
  });
}

const told = (mhz, name) => [
  {
    line: `Next VOR: NAV1 standby ${mhz} ${name}`,
    summary: `Next VOR: STBY ${name} ${mhz}`,
    ok: true,
  },
];

test("NextVor: nothing on the ground, in flight the next ahead after 10 s, each once a flight", async () => {
  const t = pilot(WAY, 1, [117, 116]);
  await t.fly();
  assert.deepEqual(await t.after(9), []);
  assert.deepEqual(await t.after(6), told("113.20", "AAA"));
  t.way.to = 2;
  assert.deepEqual(await t.after(15), told("114.30", "BBB"));
  // Back to the one before, e.g. by a Direct-To: not again.
  t.way.to = 1;
  assert.deepEqual(await t.after(30), []);
  t.way.to = 4;
  assert.deepEqual(await t.after(30), []);
  assert.deepEqual([t.nav(), t.sets()], [[117, 114.3], 2]);
  // The next flight, and the sim's: the first standby seen in it, in the air,
  // is the pilot's.
  t.s.setup.nextFlight();
  t.way.to = 1;
  assert.deepEqual(await t.after(15), told("113.20", "AAA"));
  t.s.setup.reset();
  t.way.to = 2;
  assert.deepEqual(await t.after(30), []);
  assert.equal(t.sets(), 3);
});

test("NextVor: flipped to one ahead, the one after it; one a NAV radio has isn't set again", async () => {
  const t = pilot(WAY, 1, [113.2, 114.3]);
  await t.fly();
  assert.deepEqual(await t.after(30), []);
  t.flip();
  assert.deepEqual(await t.after(15), told("115.40", "CCC"));
  assert.deepEqual(t.nav(), [114.3, 115.4]);

  const u = pilot(WAY, 2, [113.2, 116]);
  u.values[NAV2] = 114.3;
  await u.fly();
  assert.deepEqual(await u.after(30), []);
  assert.equal(u.sets(), 0);
  // Without a NAV2 what is read of it counts for nothing.
  const v = pilot(WAY, 2, [113.2, 116]);
  Object.assign(v.values, { [NAV2]: 114.3, "NAV AVAILABLE:2": 0 });
  await v.fly();
  assert.deepEqual(await v.after(15), told("114.30", "BBB"));
});

test("NextVor: a standby tapped, also the one there, or on a localizer stays; none with NAV1 on a localizer", async () => {
  const t = pilot(WAY, 1, [117, 116]);
  await t.fly();
  t.values[TAPPED] = 116;
  assert.deepEqual(await t.after(30), []);
  t.values[STANDBY] = 111.95;
  assert.deepEqual(await t.after(30), []);
  t.flip();
  assert.deepEqual(await t.after(30), []);
  assert.equal(t.sets(), 0);
  // 108.20 is a VOR's.
  t.values[ACTIVE] = 108.2;
  assert.deepEqual(await t.after(30), told("113.20", "AAA"));
  // One there since the start, nobody's choice.
  const u = pilot(WAY, 1, [117, 110.3]);
  await u.fly();
  assert.deepEqual(await u.after(30), []);
  assert.equal(u.sets(), 0);
});

test("NextVor: a localizer NAV1 only was on from the start is no approach's, unless received", async () => {
  const t = pilot(WAY, 1, [110.5, 116]);
  await t.fly();
  t.values["NAV HAS LOCALIZER:1"] = 1;
  assert.deepEqual(await t.after(30), []);
  t.values["NAV HAS LOCALIZER:1"] = 0;
  assert.deepEqual(await t.after(15), told("113.20", "AAA"));
  assert.deepEqual(t.nav(), [110.5, 113.2]);
});

test("NextVor: which stations count: a radio aid of the route's, one by its ident or its ICAO, with a frequency known", async () => {
  const first = async (point, stations) => {
    const t = pilot([WAY[0], point, WAY[4]], 1, [117, 116], stations);
    await t.fly();
    return (await t.after(15)).map((x) => x.summary);
  };
  const aaa = ["Next VOR: STBY AAA 113.20"];
  assert.deepEqual(await first(radio(AAA)), aaa);
  assert.deepEqual(await first({ at: at(7.5), ident: "AAA" }), aaa);
  assert.deepEqual(await first({ at: null, icao: AAA.icao }), aaa);
  // Another beside it, none there, none asked for, and one without.
  assert.deepEqual(await first({ at: at(7.5), ident: "ABC" }), []);
  assert.deepEqual(await first({ at: at(7.7), radio: true }), []);
  assert.deepEqual(await first({ at: at(7.5), ident: "" }), []);
  assert.deepEqual(await first(radio(AAA), [vor("AAA", 0, 7.5)]), []);
});

test("NextVor: a sim that doesn't answer is asked again, three times, then the station is left out", async () => {
  const t = pilot(WAY, 1, [117, 116]);
  await t.fly();
  t.box.vorDown = true;
  assert.deepEqual(await t.after(3), []);
  t.box.vorDown = false;
  assert.deepEqual(await t.after(15), told("113.20", "AAA"));

  const u = pilot([...WAY.slice(0, 2), WAY[4]], 1, [117, 116]);
  await u.fly();
  u.box.vorDown = true;
  assert.deepEqual(await u.after(9), []);
  u.box.vorDown = false;
  assert.deepEqual(await u.after(30), []);
});

test("NextVor: off by the next call's switch, without a way, and while a set-up runs", async () => {
  const t = pilot(WAY, 1, [117, 116]);
  await t.fly();
  t.s.setup.next.on = false;
  assert.deepEqual(await t.after(30), []);
  t.s.setup.next.on = true;
  const { way } = t.nextVor;
  t.nextVor.way = () => null;
  assert.deepEqual(await t.after(30), []);
  t.nextVor.way = way;
  const { runs } = t.s.setup;
  t.s.setup.runs = () => true;
  assert.deepEqual(await t.after(30), []);
  t.s.setup.runs = runs;
  assert.deepEqual(await t.after(15), told("113.20", "AAA"));
});
