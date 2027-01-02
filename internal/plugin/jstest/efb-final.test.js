// Unit tests of how the EFB app judges an approach, see approachTo, by whole
// finals flown: down an ILS, a GPS approach and by eye; and of the stars of the
// approach and its landing together, and its drawing. See final-flights.js.
"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { plain } = require("./load.js");
const { app, landedLines } = require("./efb-helpers.js");
const {
  FIELD,
  FIELD_FT,
  dots,
  finals,
  gpsSays,
  ils,
  navSays,
  path,
  place,
  runway,
  wobble,
} = require("./final-flights.js");

const onILS = (sim) => finals([runway(1400, ils())], sim);
const byEye = (sim) => finals([runway()], sim);
const seeds = [1, 2, 3, 4, 5];
/** A swell of by dots around d metres before the threshold, wide metres long. */
const swell = (by, at, wide) => (d) =>
  by * Math.exp(-Math.pow((d - at) / wide, 2));

/** How the approach o went after the aircraft came from abeam: see finals. */
async function flownOn(flight, o) {
  await flight.away();
  await flight.fly(o);
  return plain(flight.flown());
}

/** Its stars and texts alone, null for none. */
async function said(flight, o) {
  const flown = await flownOn(flight, o);
  return flown && [flown.stars, flown.text, flown.more.join(" · ")];
}

const high = path(3);
const says = navSays();

test("an ILS flown by the autopilot is on the path, whatever the needles' signs", async () => {
  for (const [n, sign] of [
    [1, 1],
    [1, -1],
    [2, 1],
    [2, -1],
  ]) {
    const by = wobble(1, 0.2);
    const o = {
      high: (d, sec) => high(d) + dots(by(sec), d),
      right: (d, sec) => dots(by(sec), d, "course"),
      says: navSays(n, sign),
    };
    assert.deepEqual(await said(onILS(), o), [
      5,
      "ILS 26, on the path",
      "localizer within \u00bd dot \u00b7 glideslope within \u00bd dot",
    ]);
  }
});

test("an ILS flown well by hand has 4 or 5 stars, one all over it 3", async () => {
  for (const seed of seeds) {
    for (const [by, stars] of [
      [0.5, [5]],
      [1, [4, 5]],
      [1.6, [2, 3]],
    ]) {
      const up = wobble(seed, by);
      const aside = wobble(seed + 50, by, 90);
      const flown = await flownOn(onILS(), {
        high: (d, sec) => high(d) + dots(up(sec), d),
        right: (d, sec) => dots(aside(sec), d, "course"),
        says,
      });
      assert.ok(stars.includes(flown.stars), by + ": " + flown.text);
    }
  }
});

test("where an ILS was off, how far and when is told, the same by reversed needles", async () => {
  for (const [o, want] of [
    [
      { high: (d) => high(d) + dots(swell(1.4, 8600, 900)(d), d) },
      [
        4,
        "ILS 26, a bit high at first",
        "localizer within \u00bd dot \u00b7 glideslope up to 1.4 dots high",
      ],
    ],
    [
      { high: (d) => high(d) - dots(swell(1.8, 2600, 1500)(d), d) },
      [
        3,
        "ILS 26, low at the end",
        "localizer within \u00bd dot \u00b7 glideslope up to 1.8 dots low",
      ],
    ],
    [
      {
        high,
        right: (d) => -dots(swell(1.8, 5200, 1500)(d), d, "course"),
      },
      [
        3,
        "ILS 26, left in the middle",
        "localizer up to 1.8 dots left \u00b7 glideslope within \u00bd dot",
      ],
    ],
    [
      { high, right: (d) => dots(swell(1.3, 5200, 1500)(d), d, "course") },
      [
        3,
        "ILS 26, a bit right in the middle",
        "localizer up to 1.3 dots right \u00b7 glideslope within \u00bd dot",
      ],
    ],
    // Full deflection for a while, and that low.
    [
      { high, right: (d) => dots(swell(2.6, 8200, 1000)(d), d, "course") },
      [
        3,
        "ILS 26, far right at first",
        "localizer up to full deflection right \u00b7 glideslope within \u00bd dot",
      ],
    ],
    [
      { high: (d) => high(d) - dots(swell(2.6, 2000, 700)(d), d) },
      [
        2,
        "ILS 26, very low at the end",
        "localizer within \u00bd dot \u00b7 glideslope up to full deflection low",
      ],
    ],
    [
      { high: (d) => high(d) - dots(1.3, d) },
      [
        2,
        "ILS 26, a bit low",
        "localizer within \u00bd dot \u00b7 glideslope up to 1.3 dots low",
      ],
    ],
  ]) {
    for (const sign of [1, -1]) {
      const got = await said(
        onILS(),
        Object.assign({ says: navSays(1, sign) }, o),
      );
      assert.deepEqual(got, want);
    }
  }
});

test("a moment's wobble costs nothing", async () => {
  const flown = await flownOn(onILS(), {
    high: (d) => high(d) + dots(swell(1.3, 3000, 120)(d), d),
    says,
  });
  assert.equal(flown.stars, 5, flown.text);
});

test("an ILS joined late, far out or low, counts from where it was joined", async () => {
  // From the side, on it above 1,000 ft, or only below.
  const from = (/** @type {number} */ m) => ({
    high,
    right: (d) => (d > m ? (d - m) * 0.4 : 0),
    says,
  });
  assert.deepEqual((await said(onILS(), from(5900))).slice(0, 2), [
    5,
    "ILS 26, on the path",
  ]);
  assert.deepEqual((await said(onILS(), from(4500))).slice(0, 2), [
    2,
    "ILS 26, far right at first",
  ]);
  // Never on it: from 1,000 ft on.
  const never = {
    high,
    right: (d) => -dots(1.6, d, "course"),
    says,
  };
  assert.deepEqual((await said(onILS(), never)).slice(0, 2), [
    2,
    "ILS 26, left",
  ]);
});

test("a flight straight to the runway: its climb is no part of the approach", async () => {
  const flight = onILS();
  await flight.fly({
    nm: 14,
    // Up through the glidepath's height far out, then down on it.
    high: (d) => Math.min(high(d), Math.max(5, (26000 - d) * 0.12), 900),
    says,
  });
  assert.equal(plain(flight.flown()).text, "ILS 26, on the path");
  assert.match(flight.log()[0], / straight from 29\d\d ft, /);
});

test("a go-around is forgotten, the approach after it counts", async () => {
  const flight = onILS();
  await flight.away();
  await flight.fly({
    high: (d) => high(d) - dots(1.7, d),
    says,
    stop: 60,
  });
  assert.equal(
    (await flownOn(flight, { high, says })).text,
    "ILS 26, on the path",
  );
  assert.equal(flight.landings().length, 1);
});

test("each touch and go has its own approach", async () => {
  const flight = byEye();
  const off = (d) => path(3.4, 150)(d) - swell(42, 2000, 700)(d);
  await flight.away();
  await flight.fly({ nm: 2, high: off, goes: true });
  await flownOn(flight, { nm: 2, high: path(3.4, 150), down: 300 });
  const stars = flight.landings().map((l) => l.notes[0].spot.flown.stars);
  assert.equal(stars.length, 2);
  assert.ok(stars[0] < 4, String(stars[0]));
  assert.equal(stars[1], 5);
  const lines = landedLines(flight.page());
  assert.ok(
    lines.some((l) => l.includes("2 landings, stars for the last")),
    lines.join("\n"),
  );
  assert.equal(lines.filter((l) => /By eye/.test(l)).length, 2);
  assert.equal(flight.page().split("The approach from the side").length, 2);
});

test("of parallel ILSs the one of the runway landed on is told", async () => {
  // 26L 200 m to the south, whose ILS nothing received.
  const beside = (north, letters) => ({
    latitude: 50 + north / 111195,
    designatorCharPrimary: letters[0],
    designatorCharSecondary: letters[1],
  });
  const other = ils(1400, { freqMHz: 111.9 });
  const flight = finals([
    runway(1400, ils(), beside(0, [1, 2])),
    runway(1400, other, beside(-203, [2, 1])),
  ]);
  assert.deepEqual((await said(flight, { high, says })).slice(0, 2), [
    5,
    "ILS 26R, on the path",
  ]);
});

test("add-on scenery's runway beside the sim's, and a rounded angle, cost nothing", async () => {
  // The needles lead to one 25 m to the left, 60 m nearer and 8 m higher.
  const flown = await flownOn(onILS(), {
    high: (d) => high(d - 60) + 8,
    right: (d) => -25 + dots(0.2 * Math.sin(d / 900), d, "course"),
    says: ({ d, h, right }) => says({ d: d - 60, h: h - 8, right: right + 25 }),
  });
  assert.equal(flown.stars, 5, JSON.stringify(flown.more));
});

test("needles that lead nowhere, or stand still, are not believed: the data are", async () => {
  // Dead needles of the ILS tuned, and the aircraft low.
  const dead = ({ d, h, right }) =>
    Object.assign(navSays()({ d, h, right }), {
      "NAV RADIAL ERROR:1": 0,
      "NAV GLIDE SLOPE ERROR:1": 0,
    });
  const flight = onILS();
  const got = await said(flight, {
    high: (d) => high(d) - dots(1.3, d),
    says: dead,
  });
  assert.deepEqual(got.slice(0, 2), [2, "ILS 26, a bit low"]);
  assert.match(
    flight.log()[0],
    /^approach to RWY 26: straight from \d+ ft, [\d.]+ NM; NAV1 110\.30, its ILS, localizer needle none, glideslope needle none; 2 stars: ILS 26, a bit low, /,
  );
});

test("a glideslope too high in the sim: from the usual path up to its needle is right", async () => {
  // Its station up metres higher than the runway's threshold, as on a slope.
  const above =
    (up, deg = 3, sign = 1) =>
    (p) =>
      Object.assign(says(p), {
        "NAV GLIDE SLOPE ERROR:1":
          sign *
          ((Math.atan((p.h - up) / Math.max(p.d + 290, 1)) * 180) / Math.PI -
            deg),
      });
  const wobbles = (up) => (d, sec) =>
    high(d) + up + dots(0.4 * Math.sin(sec / 9), d);
  const flown = async (up, o, deg) => {
    const flight = onILS();
    const got = await flownOn(flight, { says: above(up, deg), ...o });
    return { got, log: flight.log()[0], page: flight.page() };
  };
  // Down the needle, the usual path, and between the two.
  for (const by of [29, 0, 15]) {
    const { got, log, page } = await flown(29, { high: wobbles(by) });
    assert.deepEqual(
      [got.stars, got.text, got.more[1]],
      [5, "ILS 26, on the path", "glideslope within \u00bd dot"],
      String(by),
    );
    assert.match(
      log,
      /glideslope needle 3\.0\u00b0, 4[45] m over the threshold, too high: from the usual path up to it is right; 5 stars/,
    );
    assert.doesNotMatch(page, /farther off/);
    assert.doesNotMatch(page, /NaN|undefined|Infinity/);
  }
  // Between the two by a steady hand, where the needle by the wrong sign draws
  // a way straight enough too, nearer the usual one.
  for (const [by, sign] of [
    [10, 1],
    [20, 1],
    [10, -1],
    [20, -1],
  ]) {
    const steady = wobble(3, 0.1);
    const { got, log } = await flown(29, {
      high: (d, sec) => high(d) + by + dots(steady(sec), d),
      says: above(29, 3, sign),
    });
    assert.match(log, /needle 3\.0\u00b0, 44 m over the threshold, too high/);
    assert.deepEqual([got.stars, got.text], [5, "ILS 26, on the path"]);
  }
  // Beyond the two the dots count, from the nearer one.
  const off = async (by) =>
    (await flown(29, { high: (d) => high(d) + by(d) })).got;
  const over = await off((d) => 29 + dots(1.3, d + 550));
  assert.deepEqual([over.stars, over.text], [2, "ILS 26, a bit high"]);
  assert.match(over.more[1], /^glideslope up to 1\.3 dots high$/);
  const under = await off((d) => -dots(1.3, d));
  assert.deepEqual([under.stars, under.text], [2, "ILS 26, a bit low"]);
  // Up to 200 ft over the threshold, and only as steep as the data have it.
  for (const [up, deg] of [
    [50, 3],
    [29, 3.5],
  ]) {
    const steep = path(deg);
    const o = { high: (d, sec) => steep(d) + up + 4 * Math.sin(sec / 9) };
    const { got, log } = await flown(up, o, deg);
    assert.match(log, /glideslope needle 3\.[05]\u00b0, \d\d m .*, not taken;/);
    assert.ok(got.stars < 5, got.text);
  }
});

test("needles that hardly move, as in another unit, don't make the way flown the path", async () => {
  const off = {
    high: (d) => high(d) - dots(1.3, d),
    right: (d) => dots(1.2, d, "course"),
  };
  const less = (/** @type {any} */ says, /** @type {RegExp} */ name) => (p) => {
    const all = says(p);
    for (const k of Object.keys(all).filter((n) => name.test(n))) {
      all[k] /= 57.3;
    }
    return all;
  };
  const flight = onILS();
  const flown = await said(flight, { ...off, says: less(says, /ERROR/) });
  assert.deepEqual(flown, [
    2,
    "ILS 26, a bit low",
    "localizer up to 1.2 dots right \u00b7 glideslope up to 1.3 dots low",
  ]);
  assert.equal(flight.log()[0].split(", not taken").length, 3);
  const gps = await flownOn(byEye(), {
    high: off.high,
    says: less(gpsSays(), /VERTICAL ERROR/),
  });
  assert.deepEqual([gps.stars, gps.text], [2, "GPS approach 26, a bit low"]);
});

test("a VOR, a localizer alone and an ILS of elsewhere are no ILS", async () => {
  const o = { nm: 2.5, high: path(3.2, 150) };
  const eye = "By eye, steady 3.2\u00b0";
  // A VOR's radial, without a glideslope.
  const vor = ({ d }) => ({
    "NAV ACTIVE FREQUENCY:1": 114.6,
    "NAV RADIAL ERROR:1": d / 1000,
  });
  const elsewhere = ({ sec }) => ({
    "NAV ACTIVE FREQUENCY:1": 109.5,
    "NAV HAS LOCALIZER:1": 1,
    "NAV HAS GLIDE SLOPE:1": 1,
    "NAV RADIAL ERROR:1": 2 + Math.sin(sec / 7),
    "NAV GLIDE SLOPE ERROR:1": 1 + Math.cos(sec / 5),
  });
  for (const says of [vor, elsewhere]) {
    const flight = onILS();
    assert.equal((await flownOn(flight, Object.assign({ says }, o))).text, eye);
  }
});

test("a GPS approach with a glidepath is told as one, whatever its signs", async () => {
  for (const sign of [1, -1]) {
    const flown = await said(byEye(), {
      high: (d) => path(3, 286)(d) - dots(swell(1.5, 6000, 1500)(d), d),
      says: gpsSays(3, sign),
    });
    assert.deepEqual(flown, [
      3,
      "GPS approach 26, a bit low in the middle",
      "course within \u00bd dot \u00b7 glidepath up to 1.5 dots low",
    ]);
  }
});

test("as far off all the way, a GPS with reversed signs is told on the right side", async () => {
  for (const sign of [1, -1]) {
    const flown = await said(byEye(), {
      high: (d) => path(3.5, 245)(d) - dots(1.3, d),
      right: (d) => -dots(0.8, d, "course"),
      says: gpsSays(3.5, sign),
    });
    assert.deepEqual(flown, [
      2,
      "GPS approach 26, a bit low",
      "course within 1 dot \u00b7 glidepath up to 1.4 dots low",
    ]);
  }
});

test("a GPS that leads to the runway without a glidepath: down its own path", async () => {
  const o = {
    high: path(3.5, 200),
    says: () => ({ "GPS WP NEXT ID": "RW26", "GPS DRIVES NAV1": 1 }),
  };
  assert.deepEqual(await said(byEye(), o), [
    5,
    "GPS approach 26, on the path",
    "course within \u00bd dot \u00b7 descent within \u00bc\u00b0",
  ]);
});

test("one order settles what it was: an ILS shown, else the GPS that leads there", async () => {
  const both = (on) => (p) =>
    Object.assign(navSays()(p), gpsSays()(p), { "GPS DRIVES NAV1": on });
  for (const [on, text] of [
    [0, "ILS 26, on the path"],
    [1, "GPS approach 26, on the path"],
  ]) {
    const flown = await flownOn(onILS(), { high, says: both(on) });
    assert.equal(flown.text, text);
  }
});

test("by eye a steady way down is right at any usual angle, to the threshold or past it", async () => {
  for (const [deg, from, text] of [
    [3, 0, "By eye, steady 3.0\u00b0 to the threshold"],
    [3.4, 150, "By eye, steady 3.4\u00b0"],
    [5, 200, "By eye, steady 5.0\u00b0"],
    [2.5, 100, "By eye, steady 2.5\u00b0"],
  ]) {
    const flown = await flownOn(byEye(), { nm: 2.5, high: path(deg, from) });
    assert.deepEqual([flown.stars, flown.text], [5, text]);
  }
});

test("by eye a normal hand's wobble has 4 or 5 stars", async () => {
  for (const seed of seeds) {
    for (const by of [0.6, 1]) {
      const up = wobble(seed, by, 30);
      const flown = await flownOn(byEye(), {
        nm: 2.2,
        high: (d, sec) => path(3.2, 150)(d) + dots(up(sec), d - 140),
      });
      assert.ok(flown.stars >= 4, by + ": " + flown.text);
    }
  }
});

test("by eye low costs more than high, and flat is told as it was", async () => {
  const off = (by) => (d) => path(3.4, 150)(d) + swell(by, 2200, 420)(d);
  const low = await flownOn(byEye(), { nm: 2.5, high: off(-27) });
  const above = await flownOn(byEye(), { nm: 2.5, high: off(27) });
  assert.match(low.text, /^By eye, (a bit )?low in the middle$/);
  assert.ok(low.stars < above.stars, low.stars + " " + above.stars);
  assert.deepEqual(await said(byEye(), { nm: 3, high: path(1.9, 100) }), [
    2,
    "By eye, flat at 1.9\u00b0",
    "up to 0.8\u00b0 low \u00b7 from 500 ft",
  ]);
  // So flat that it was below 500 ft over 3 NM out.
  const flattest = await flownOn(byEye(), { nm: 6, high: path(1.4, 100) });
  assert.deepEqual(
    [flattest.stars, flattest.text],
    [1, "By eye, flat at 1.4\u00b0"],
  );
  assert.deepEqual(await said(byEye(), { nm: 2, high: path(7, 100) }), [
    2,
    "By eye, steep at 7.0\u00b0",
    "from 1,100 ft",
  ]);
});

test("by eye a final joined high from a circuit costs a star at most", async () => {
  const flown = await flownOn(byEye(), {
    nm: 1.6,
    high: (d) => path(3.2, 150)(d) + (d > 1700 ? (d - 1700) * 0.06 : 0),
    right: (d) => (d > 2200 ? (d - 2200) * 0.15 : 0),
  });
  assert.ok(flown.stars >= 4, flown.text);
});

test("a short runway is aimed at nearer its threshold", async () => {
  const flight = finals([runway(700)]);
  // Well past the 150 m that count there, so high all the way.
  const flown = await flownOn(flight, { nm: 2, high: path(3.3, 330) });
  assert.ok(flown.stars >= 4, flown.text);
  assert.ok(flown.path.from <= 150, String(flown.path.from));
});

test("by eye the short final of a circuit counts, from the turn onto it", async () => {
  const turned = (at) => (d) => (d > at ? Math.pow(d - at, 2) / 400 : 0);
  const o = { nm: 0.9, high: path(3.4, 150) };
  assert.deepEqual(
    await said(byEye(), Object.assign({ right: turned(1300) }, o)),
    [
      5,
      "By eye, steady 3.4\u00b0",
      "descent within \u00bc\u00b0 \u00b7 from 300 ft",
    ],
  );
  const low = await flownOn(byEye(), {
    nm: 0.9,
    high: (d) => path(3.4, 150)(d) + swell(-22, 700, 200)(d),
    right: turned(1300),
  });
  assert.ok(low.stars < 5, low.text);
  assert.match(low.text, /low/);
  // Turned onto below 200 ft it can't be told.
  const late = Object.assign({ right: turned(500) }, o);
  assert.equal(await flownOn(byEye(), late), null);
  // Nor one left and joined again that low.
  const aside = {
    nm: 2.5,
    high: path(3.2, 150),
    right: (d) => 200 / (1 + Math.exp((1200 - d) / 60)),
  };
  assert.equal(await flownOn(byEye(), aside), null);
});

test("by eye a circuit's altitude may be held through the turn, to some metres", async () => {
  for (const seed of seeds) {
    const up = wobble(seed, 2, 30);
    const flown = await flownOn(byEye(), {
      nm: 1.05,
      high: (d, sec) => Math.min(90 + up(sec), path(3.5, 200)(d)),
      right: (d) => (d > 1550 ? Math.pow(d - 1550, 2) / 400 : 0),
    });
    assert.ok(flown && flown.stars >= 3, seed + ": " + (flown && flown.text));
  }
});

test("by eye a turn onto a circuit's final may go too far first", async () => {
  // Through the runway's direction to 30\u00b0 off it, and back.
  const flown = await flownOn(byEye(), {
    nm: 0.95,
    high: path(3.4, 150),
    right: (d) => {
      const past = Math.max(0, d - 1000);
      return past * 0.58 - Math.pow(past / 27, 2) * 1.05;
    },
  });
  assert.equal(flown.text, "By eye, steady 3.4\u00b0");
});

test("an altitude held at 1,000 ft, up to 30 ft off it, isn't the approach yet", async () => {
  const up = wobble(2, 9, 60);
  const flown = await flownOn(onILS(), {
    nm: 5,
    kt: 90,
    high: (d, sec) => Math.min(311 + up(sec), high(d)),
    says,
  });
  assert.deepEqual([flown.stars, flown.text], [5, "ILS 26, on the path"]);
});

test("by eye a usual angle to far down the runway is told as high, not steep", async () => {
  const flown = await flownOn(byEye(), { nm: 2, high: path(6, 500) });
  assert.match(flown.text, /high/);
});

test("by eye a short steep final is told as steep, not low where it flares", async () => {
  for (const deg of [7, 8]) {
    const flown = await flownOn(byEye(), {
      nm: 0.7,
      high: path(deg, 50),
      right: (d) => (d > 900 ? Math.pow(d - 900, 2) / 400 : 0),
    });
    assert.equal(flown.text, "By eye, steep at " + deg + ".0\u00b0");
  }
});

test("a final not seen from 500 ft on has no stars, the landing its own", async () => {
  const flight = byEye();
  assert.equal(await flownOn(flight, { nm: 1.1, high: path(3, 200) }), null);
  assert.match(flight.log()[0], /; not judged$/);
  const page = flight.page();
  assert.doesNotMatch(page, /Approach|from the side/);
  assert.equal(page.split("of 5 stars").length, 2);
});

test("no verdict on a way that isn't straight, seen whole or an aeroplane's", async () => {
  const o = { nm: 2.5, high: path(3.2, 150) };
  // A curve to the last 200 ft.
  const curved = Object.assign({}, o, {
    right: (d) => (d > 600 ? Math.pow(d - 600, 2) / 900 : 0),
  });
  assert.equal(await flownOn(byEye(), curved), null, "curved");
  const at = (h, then) =>
    Object.assign({}, o, {
      then: async (now) => {
        if (now.h < h && now.h > h - 4) {
          await then(now);
        }
      },
    });
  // The page asleep, or the sim's time jumped.
  const asleep = at(100, async ({ values }) => {
    values["E:ZULU TIME"] += 40;
  });
  assert.equal(await flownOn(byEye(), asleep), null, "asleep");
  // Or that until the aircraft was on the ground.
  const dozed = onILS();
  await dozed.away();
  await dozed.fly({ high, says, then: ({ h }) => h < 100 });
  dozed.values["E:ZULU TIME"] += 40;
  await dozed.touch(250);
  assert.equal(plain(dozed.flown()), null, "asleep to the touchdown");
  const slewed = at(100, ({ look }) =>
    look({ "IS SLEW ACTIVE": 1 }).then(() => look({ "IS SLEW ACTIVE": 0 })),
  );
  assert.equal(await flownOn(byEye(), slewed), null, "slewed");
  const glider = byEye({ "NUMBER OF ENGINES": 0 });
  assert.equal(await flownOn(glider, o), null, "glider");
  const helicopter = byEye({ CATEGORY: "Helicopter" });
  assert.equal(await flownOn(helicopter, o), null, "helicopter");
});

test("missing data are no approach, never an error", async () => {
  const o = { nm: 2.5, high: path(3.2, 150) };
  for (const [name, sim] of [
    ["no track", { "GPS GROUND TRUE TRACK": NaN }],
    ["no altitude", { "PLANE ALTITUDE": NaN }],
  ]) {
    const flown = await flownOn(byEye(), Object.assign({ says: () => sim }, o));
    assert.equal(flown, null, name);
  }
  // Radios that say nothing, and an ILS without its angle.
  const bare = finals([runway(1400, { freqMHz: 110.3 })]);
  const nothing = () => ({
    "NAV HAS LOCALIZER:1": undefined,
    "NAV ACTIVE FREQUENCY:1": undefined,
  });
  assert.equal(
    (await flownOn(bare, Object.assign({ says: nothing }, o))).stars,
    5,
  );
});

test("the sim's clock standing for a look keeps the approach", async () => {
  const flown = await flownOn(byEye(), {
    nm: 2.5,
    high: path(3.2, 150),
    then: ({ sec, values }) => {
      values["E:ZULU TIME"] -= sec % 20 === 7 ? 1 : 0;
    },
  });
  assert.equal(flown && flown.stars, 5);
});

test("up again from the runway, the next touchdown has no approach of its own", async () => {
  const flight = byEye();
  await flight.away();
  await flight.fly({ nm: 2.5, high: path(3.2, 150), goes: true });
  // A leap to 60 ft, at 65 kt.
  for (const [m, ft] of [
    [310, 20],
    [345, 60],
    [380, 30],
    [415, 8],
  ]) {
    const at = place(FIELD, 260, m - 700, 0);
    await flight.look({
      "PLANE LATITUDE": at.lat,
      "PLANE LONGITUDE": at.lon,
      "PLANE ALTITUDE": FIELD_FT + ft,
      "PLANE ALT ABOVE GROUND": ft,
      "SIM ON GROUND": 0,
      "GROUND VELOCITY": 65,
    });
  }
  await flight.touch(450);
  const flown = flight.landings().map((l) => !!l.notes[0].spot.flown);
  assert.deepEqual(plain(flown), [true, false]);
});

test("a pause keeps the approach", async () => {
  let paused = false;
  const flown = await flownOn(byEye(), {
    nm: 2.5,
    high: path(3.2, 150),
    then: async ({ h, look }) => {
      if (!paused && h < 120) {
        paused = true;
        // An active pause: the time runs, the aircraft stands.
        await look({}, 20);
      }
    },
  });
  assert.equal(flown && flown.stars, 5);
});

test("both together have their mean, at most a star more than the worse", () => {
  const { overall } = app();
  for (const [approach, landing, want] of [
    [5, 5, 5],
    [4, 5, 4.5],
    [3, 4, 3.5],
    [5, 3, 4],
    [2, 5, 3],
    [5, 1, 2],
    [1, 1, 1],
    [null, 4, 4],
  ]) {
    assert.equal(overall(approach, landing), want);
    if (approach !== null) {
      assert.equal(overall(landing, approach), want);
    }
  }
  // With the takeoff's before them.
  assert.equal(overall(4, 4, 3), 3.5);
  assert.equal(overall(5, 5, 4), 4.5);
  assert.equal(overall(1, 5, 5), 2);
  assert.equal(overall(null, null, 4), 4);
  assert.equal(overall(3, null, 4), 3.5);
});

test("half a star is half filled, and told in words", () => {
  const { starsHtml } = app();
  const html = starsHtml(3.5, { w: 840, font: 28, scale: 1 });
  assert.match(html, /aria-label="3 and a half of 5 stars"/);
  // Three whole, one half on its outline, and an outline.
  assert.equal(html.split('fill="none"').length - 1, 2);
  assert.equal(html.split("<path").length - 1, 6);
  assert.match(starsHtml(4.5, null), />4 and a half of 5 stars</);
});

test("the summary has the stars of both beside its title, and each below", async () => {
  const flight = onILS();
  await flownOn(flight, {
    high: (d) => high(d) + dots(swell(1.4, 8600, 900)(d), d),
    says,
  });
  const page = flight.page();
  assert.deepEqual(
    Array.from(page.matchAll(/aria-label="([^"]* of 5 stars)"/g), (m) => m[1]),
    ["4 and a half of 5 stars", "4 of 5 stars", "5 of 5 stars"],
  );
  assert.match(
    page,
    /aria-label="The approach from the side and from above, from 5\.\d NM: localizer within \u00bd dot, glideslope up to 1\.4 dots high"/,
  );
  // What was off by more than a dot is told apart, and said to be.
  assert.match(page, /farther off/);
  for (const n of [/NaN/, /undefined/, /Infinity/]) {
    assert.doesNotMatch(page, n);
  }
});

test("the drawing of an approach by eye has no way from above, nor amber where none was off", async () => {
  const flight = byEye();
  const flown = await flownOn(flight, { nm: 2.5, high: path(3.2, 150) });
  assert.equal(flown.course, null);
  assert.ok(flown.way.length <= 60, String(flown.way.length));
  const page = flight.page();
  assert.match(page, /aria-label="The approach from the side, from 2\.\d NM/);
  assert.match(page, /within \u00bd\u00b0/);
  assert.doesNotMatch(page, /farther off/);
});

test("the log has what was found of an approach, once a landing", async () => {
  const flight = onILS();
  const right = (d) => dots(0.1 * Math.sin(d / 900), d, "course");
  await flownOn(flight, { high, right, says });
  const log = flight.log();
  assert.equal(log.length, 1);
  assert.match(
    log[0],
    /^approach to RWY 26: straight from 19\d\d ft, 6\.0 NM; NAV1 110\.30, its ILS, localizer needle [\d.-]+\u00b0, -?\d m beside the threshold, glideslope needle 3\.0\u00b0, 15 m over the threshold; 5 stars: ILS 26, on the path, localizer within \u00bd dot, glideslope within \u00bd dot$/,
  );
});

/** An ILS flown well at kias, with book the handbook's speed, and sim. */
const atSpeed = (kias, book, sim = {}) =>
  said(
    finals(
      [runway(1400, ils())],
      { "FLAPS HANDLE PERCENT": 1, ...sim },
      book && { setting: "flaps LDG", ...book },
    ),
    {
      high,
      says: (/** @type {any} */ p) => ({
        ...says(p),
        // The flare and what was before it count for nothing.
        "AIRSPEED INDICATED":
          p.h > 60 || p.h < 14
            ? 120
            : typeof kias === "number"
              ? kias
              : kias(p),
      }),
    },
  );
const BOOK = { fromKt: 71, toKt: 71 };
const SIDES = "localizer within \u00bd dot \u00b7 glideslope within \u00bd dot";

test("the speed on final costs stars off the handbook's, slow more than fast, and is told", async () => {
  for (const [kias, stars, how] of [
    [71, 5, ""],
    [66, 5, ""],
    [65, 4, ", 6 kt slow"],
    [61, 4, ", 10 kt slow"],
    [60, 3, ", 11 kt slow"],
    [76, 5, ""],
    [79, 4, ", 8 kt fast"],
    [86, 4, ", 15 kt fast"],
    [87, 3, ", 16 kt fast"],
  ]) {
    assert.deepEqual(await atSpeed(kias, BOOK), [
      stars,
      "ILS 26, on the path" + how,
      SIDES + " \u00b7 final " + kias + " KIAS \u00b7 handbook 71",
    ]);
  }
});

test("the speed on final is a mean, so that a gust costs nothing", async () => {
  const gusty = ({ h }) => (h > 18 && h < 23 ? 84 : 71);
  const [stars, , more] = await atSpeed(gusty, BOOK);
  assert.equal(stars, 5);
  assert.match(more, /final 7[2-5] KIAS/);
});

test("within the handbook's range nothing is off, beyond it from its ends", async () => {
  const range = { fromKt: 60, toKt: 70 };
  for (const [kias, text] of [
    [60, "on the path"],
    [70, "on the path"],
    [54, "on the path, 6 kt slow"],
    [76, "on the path, 6 kt fast"],
  ]) {
    const [, how, more] = await atSpeed(kias, range);
    assert.equal(how, "ILS 26, " + text);
    assert.match(more, /handbook 60\u201370$/);
  }
});

test("half of a headwind may be flown faster, up to 10 kt, a tailwind not", async () => {
  for (const [kias, dir, kt, stars] of [
    [84, 260, 16, 5],
    [85, 260, 16, 4],
    [86, 260, 40, 5],
    [87, 260, 40, 4],
    [77, 80, 16, 4],
    // Nor slower.
    [65, 260, 16, 4],
  ]) {
    const wind = { "AMBIENT WIND DIRECTION": dir, "AMBIENT WIND VELOCITY": kt };
    const [got, text] = await atSpeed(kias, BOOK, wind);
    assert.equal(got, stars, kias + " in " + kt + ": " + text);
  }
});

test("without the handbook's speed, or with other flaps, that on final is only told", async () => {
  const told = [5, "ILS 26, on the path", SIDES + " \u00b7 final 90 KIAS"];
  assert.deepEqual(await atSpeed(90, null), told);
  for (const flaps of [0, 0.5]) {
    const sim = { "FLAPS HANDLE PERCENT": flaps };
    assert.deepEqual(await atSpeed(90, BOOK, sim), told);
  }
});
