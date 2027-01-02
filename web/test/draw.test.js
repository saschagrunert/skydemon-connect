/**
 * What the drawing says and works out of a flight, without a browser: how
 * it looks, draw.browser.js tests.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { clockStep } from "../draw/clock.js";
import { cloudWords, zeroRows } from "../draw/clouds.js";
import { darkWords } from "../draw/daylight.js";
import {
  atDistance,
  atMinute,
  blockAt,
  blocks,
  emptyAt,
  lasts,
  levelsOf,
  lineOf,
  phases,
  samples,
} from "../draw/flight.js";
import { crosses, meets, spread } from "../draw/geometry.js";
import {
  bestAt,
  besidePlanned,
  costText,
  differenceText,
  factsOf,
  isInHours,
  moreCostText,
  sceneOf,
  spokenChoice,
  warningsOf,
} from "../draw/scene.js";
import { aboveGround, capsOf, hillCost, leastOver } from "../draw/hills.js";
import { groundText, turnOf } from "../draw/legwinds.js";
import { optionBoxes } from "../draw/options.js";
import { nearGround, sentenceOf } from "../draw/sentence.js";
import { alongOf, between, shapeOf } from "../draw/shape.js";
import { withLine } from "../draw/sky.js";
import { dipOf, lowAt, lowWords } from "../draw/slopes.js";
import {
  aboutFeet,
  altitudeText,
  clock,
  fuelText,
  levelText,
  number,
  plain,
  pointText,
  shiftWords,
  shortClock,
} from "../draw/words.js";
import {
  AIRCRAFT,
  EXTREMES,
  FLIGHTS,
  MARKS,
  WINDY,
  flightOf,
  leavingAt,
} from "./flights.js";

const ALL = { ...FLIGHTS, ...EXTREMES, ...WINDY };
const { vfr } = FLIGHTS;

/** Every choice of the flights whose aircraft is known, but for one that
 * gets nowhere in its wind. */
const choices = Object.entries(ALL)
  .filter(([, flight]) => flight.known)
  .flatMap(([name, flight]) =>
    flight.questions
      .flatMap((question) => flight.choices(question, {}))
      .filter(({ limit }) => limit !== "wind")
      .map((choice) => [`${name}, ${choice.name}`, choice]),
  );

const sum = (list) => list.reduce((total, { fuel }) => total + fuel, 0);
const near = (a, b, by = 1e-6) => Math.abs(a - b) <= by;

/** The longest form of the sentence of a flight. */
const sentence = (flight, question, picks = {}) =>
  plain(sentenceOf(flight, sceneOf(flight, question, picks), picks)[0]);

/** The longest warning of each choice of a question, "" for none. */
const warned = (flight, question) => {
  const { list } = sceneOf(flight, question, {});
  return list.map((one) => {
    const [words] = warningsOf(one, flight.fuelUnit, list);
    return words ? plain(words) : "";
  });
};

test("figures in words", () => {
  assert.equal(number(-1150), "\u22121,150");
  assert.equal(number(-0.4), "0");
  assert.equal(fuelText(13.06, "L"), "13.1 L");
  assert.equal(fuelText(1234, "lb"), "1,234.0 lb");
  assert.equal(fuelText(3, "USG"), "3.0 gal");
  assert.equal(fuelText(3, "IG"), "3.0 imp gal");
  assert.equal(altitudeText(4500, "ft"), "4,500 ft");
  assert.equal(altitudeText(9000, "FL"), "FL90");
  assert.equal(aboutFeet(4099), "about 4,000 ft");
  assert.equal(clock(59, true), "59 min");
  assert.equal(clock(60, true), "1 h 00 min");
  assert.equal(clock(105, true), "1 h 45 min");
  assert.equal(clock(98, false), "98 min");
  assert.equal(shortClock(604, true), "10 h 04");
});

test("points without a name", () => {
  const said = (id) => pointText({ id, coded: false });
  assert.deepEqual(["3", "Start", "End"].map(said), [
    "point 3",
    "the start",
    "the end",
  ]);
  // One may really be called so.
  assert.equal(pointText({ id: "3", coded: true }), "3");
  assert.equal(pointText({ id: "End", coded: true }), "End");
});

test("each altitude is in the unit of its own leg", () => {
  const { pick } = sceneOf(EXTREMES.mixed, "altitude", {});
  assert.deepEqual(
    [3500, 6500, 4500, 5000].map((ft) => levelText(pick, ft)),
    ["3,500 ft", "FL65", "4,500 ft", "5,000 ft"],
  );
});

test("the parts of a flight add up to what is shown", () => {
  for (const [name, choice] of choices) {
    assert.ok(near(sum(blocks(choice)), choice.trip), `${name}: the blocks`);
    assert.ok(near(sum(phases(choice)), choice.trip), `${name}: the phases`);
    const all = blocks(choice);
    for (const { phase, fuel } of phases(choice)) {
      const alike = all.filter((block) => block.phase === phase);
      assert.ok(near(sum(alike), fuel), `${name}: the ${phase}`);
    }
    assert.ok(
      all.every(({ fuel }) => fuel >= 0),
      name,
    );
    assert.equal(all[0].from, 0, name);
    // One of a second or so is left out.
    assert.ok(near(all[all.length - 1].to, lasts(choice), 0.03), name);
  }
  assert.deepEqual(phases(sceneOf(vfr, "altitude", {}).plan), [
    { phase: "climb", fuel: 4.2 },
    { phase: "cruise", fuel: 7.9 },
    { phase: "descent", fuel: 1 },
  ]);
});

test("a flight has a place at every minute and mile", () => {
  for (const [name, choice] of choices) {
    const end = lasts(choice);
    const { nm, burned, ft } = atMinute(choice, end);
    assert.ok(near(nm, choice.dist, 0.05), name);
    assert.ok(near(burned, choice.trip, 0.051), name);
    // Down to 1,000 ft above the field, but for an aircraft without a descent.
    assert.ok(ft <= choice.elev[1] + 1010 || !choice.burns.descent, name);
    assert.ok(near(atDistance(choice, choice.dist).min, end), name);
    const line = lineOf(choice);
    assert.ok(line.length <= choice.path.length, name);
    assert.deepEqual(line[line.length - 1], [end, choice.path.at(-1)[1]]);
    // As many places for each, or one couldn't move into the other.
    assert.equal(samples(choice).length, 123, name);
  }
});

test("the minute the tanks are empty", () => {
  assert.equal(emptyAt(sceneOf(vfr, "altitude", {}).pick), null);
  const { pick } = sceneOf(EXTREMES.short, "altitude", {});
  assert.ok(near(emptyAt(pick), 29.45, 0.01));
  assert.ok(near(atMinute(pick, emptyAt(pick)).burned, pick.usable));
});

test("the altitudes a flight stays at", () => {
  const altitudes = (flight, picks = {}) =>
    levelsOf(sceneOf(flight, "altitude", picks).pick).map(({ ft }) => ft);
  assert.deepEqual(altitudes(vfr), [4500]);
  assert.deepEqual(altitudes(FLIGHTS.steps), [1500, 2500, 4500, 5500, 3500]);
  assert.deepEqual(altitudes(FLIGHTS.missing), [4500]);
  assert.deepEqual(altitudes(FLIGHTS.short, { altitude: "5500" }), []);
});

test("the sentence says what follows from the figures", () => {
  const { steps, moved, beside, long, short, two, many, missing } = FLIGHTS;
  const cases = [
    [vfr, "altitude", {}, "2,500 to 7,500 ft: 12.2 to 14.8 L, 41 to 43 min"],
    [
      vfr,
      "altitude",
      { altitude: "7500", power: "75 %" },
      "7,500 ft at 75 %: 2.1 L more than planned, same time",
    ],
    [
      vfr,
      "route",
      {},
      "via SGB: 7 to 12 NM and 1.4 to 1.5 L less than the others",
    ],
    [
      vfr,
      "aircraft",
      { aircraft: "D-EYYY", altitude: "3500" },
      "D-EYYY at 3,500 ft: 7.9 L and 1 min more than planned",
    ],
    [
      vfr,
      "aircraft",
      { aircraft: "D-EYYY", route: "via KOBLN", altitude: "5500" },
      "D-EYYY via KOBLN, 1,000 ft higher: " +
        "12 NM, 11.4 L and 8 min more than planned",
    ],
    [vfr, "aircraft", {}, "D-EXXX: 8.1 L and 1 min less than D-EYYY"],
    [
      steps,
      "altitude",
      {},
      "Planned to +3,000 ft: 24.2 to 25.7 L, 1 h 19 to 1 h 20 min",
    ],
    [
      moved,
      "altitude",
      { altitude: "6500" },
      "+1,000 ft: 0.5 L and 1 min more than planned",
    ],
    [
      beside,
      "altitude",
      { route: "via KOBLN", altitude: "5500" },
      "+1,000 ft, via KOBLN: 12 NM, 2.8 L and 8 min more than planned",
    ],
    [
      moved,
      "power",
      { altitude: "3500", power: "75 %" },
      "75 %, 2,000 ft lower: 0.2 L more, 3 min less than planned",
    ],
    [two, "route", {}, "via SGB: 12 NM and 1.4 L less than via KOBLN"],
    [many, "aircraft", {}, "3 aircraft: 13.1 to 22.0 L, 41 to 42 min"],
    [long, "altitude", {}, "Little difference: 1.0 L and 4 min at most"],
    [
      short,
      "altitude",
      {},
      "4,500 and 5,500 ft: too high for 18 NM, about 4,000 ft at most",
    ],
    [missing, "altitude", {}, "Without its aircraft: no climb, times or fuel"],
  ];
  for (const [flight, question, picks, words] of cases) {
    assert.equal(sentence(flight, question, picks), words);
  }
});

test("in the wind the sentence says what is quickest and burns least", () => {
  const { helped, hindered, gale, storm } = WINDY;
  /** A long flight by its wind, kt with it at an altitude. */
  const blown = (wind) =>
    flightOf({
      wind,
      usable: 300,
      routes: { direct: ["EDKB:A:0 EDFE:A:300", 4500] },
    });
  const only = (winds) => blown((ft) => winds[ft] ?? 0);
  const cases = [
    // Each is best at one of the two.
    [
      helped,
      "altitude",
      {},
      "Quickest: 6,500 ft, 34 min. Least fuel: 2,500 ft, 10.7 L",
    ],
    [hindered, "power", {}, "Quickest: 75 %, 49 min. Least fuel: 55 %, 15.3 L"],
    // One is best at both: another than the plan's, and the plan's.
    [
      hindered,
      "altitude",
      {},
      "2,500 ft is quickest and burns least: " +
        "4 min and 2.2 L less than planned",
    ],
    [
      only({ 4500: 25 }),
      "altitude",
      {},
      "4,500 ft, as planned, is quickest and burns least",
    ],
    // The quickest burns hardly more than the least.
    [
      only({ 2500: 24, 3500: 25 }),
      "altitude",
      {},
      "3,500 ft is quickest: 27 min and 7.8 L less than planned",
    ],
    // Nothing is worth it.
    [
      only({ 2500: 5, 3500: 17, 4500: 20, 5500: 21 }),
      "altitude",
      {},
      "No other altitude saves more than 1 min",
    ],
    // In the same time all is told as in still air.
    [helped, "aircraft", {}, "D-EXXX: 6.8 L less than D-EYYY, same time"],
    // A pick is told beside the plan, as ever.
    [
      hindered,
      "altitude",
      { altitude: "2500" },
      "2,500 ft: 2.2 L and 4 min less than planned",
    ],
    // Too strong for some, or for the pick.
    [gale, "altitude", {}, "5,500, 6,500, 7,500 ft: too strong a wind"],
    [gale, "altitude", { altitude: "6500" }, "6,500 ft: too strong a wind"],
    [storm, "altitude", {}, "4,500 ft: too strong a wind"],
    [storm, "power", {}, "65 %: too strong a wind"],
    [
      gale,
      "altitude",
      { route: "via KOBLN", altitude: "6500" },
      "+2,000 ft: too strong a wind",
    ],
  ];
  for (const [flight, question, picks, words] of cases) {
    assert.equal(sentence(flight, question, picks), words);
  }
});

test("each form of the sentence in the wind is true by the figures", () => {
  // Winds of many kinds, so that each of its branches is come by.
  const winds = [-30, -12, 0, 9, 24, 45].flatMap((low) =>
    [-20, -6, 0, 5, 18, 40].map(
      (more) => (ft) => Math.round(low + (more * (ft - 2500)) / 3000),
    ),
  );
  let count = 0;
  for (const wind of winds) {
    for (const nm of [60, 260]) {
      const flight = flightOf({
        wind,
        usable: 300,
        aircraft: ["D-EXXX", "D-EYYY"],
        routes: {
          direct: [`EDKB:A:0 EDFE:A:${nm}`, 4500],
          "via SGB": [`EDKB:A:0 SGB:V:31 EDFE:A:${nm - 25}`, 3500],
        },
      });
      for (const question of flight.questions) {
        const scene = sceneOf(flight, question, {});
        const reached = scene.list.filter((one) => one.reached);
        const least = (what) => Math.min(...reached.map((one) => one[what]));
        const named = (name) => scene.list.find((one) => one.name === name);
        for (const form of sentenceOf(flight, scene, {})) {
          const words = plain(form);
          assert.doesNotMatch(words, /object|undefined|null|NaN| {2}|[−-]\d/);
          const quickest =
            /^Quickest: ([^,.]+(?:,\d+ ft)?)[,.]/.exec(words)?.[1] ??
            /^(.+?)(?:, as planned,)? is quickest/.exec(words)?.[1];
          if (quickest) {
            count++;
            assert.equal(named(quickest).minutes, least("minutes"), words);
          }
          const thriftiest =
            /Least fuel: ([^,.]+(?:,\d+ ft)?)(?:,|$)/.exec(words)?.[1] ??
            /^(.+?)(?:, as planned,)? is quickest and burns least/.exec(
              words,
            )?.[1];
          if (thriftiest) {
            assert.ok(near(named(thriftiest).trip, least("trip")), words);
          }
          const saves = /saves more than (\d+) min/.exec(words)?.[1];
          if (saves) {
            const { plan } = scene;
            assert.equal(plan.minutes - least("minutes"), Number(saves), words);
          }
          const alone = /^([^:]+(?: ft| %)) burns least/.exec(words)?.[1];
          if (alone) {
            assert.ok(near(named(alone).trip, least("trip")), words);
            assert.equal(named(alone).minutes, scene.plan.minutes, words);
          }
          // No range runs backwards by a minute, which says nothing.
          const range = /(\d+) to (\d+) min/.exec(words);
          assert.ok(!range || range[1] - range[2] !== 1, words);
        }
      }
    }
  }
  assert.ok(count > 200, `only ${count} sentences`);
});

test("in the wind a shorter sentence is no less true", () => {
  /** @type {(wind: (ft: number) => number) => any} */
  const sceneIn = (wind) => {
    const flight = flightOf({
      wind,
      routes: { direct: ["EDKB:A:0 EDFE:A:74", 4500] },
    });
    return [flight, sceneOf(flight, "altitude", {})];
  };
  const forms = (flight, scene) => sentenceOf(flight, scene, {}).map(plain);
  // It is too strong up there, not for the plan.
  const [flight, scene] = sceneIn((ft) => (ft > 5000 ? -130 : -35));
  assert.deepEqual(forms(flight, scene), [
    "5,500, 6,500, 7,500 ft: too strong a wind",
    "From 5,500 ft: too strong a wind",
  ]);
  const list = [...scene.list.slice(0, -1), scene.list[0]];
  assert.deepEqual(forms(flight, { ...scene, list }), [
    "5,500 and 6,500 ft: too strong a wind",
  ]);
  // As quick as planned.
  assert.deepEqual(
    forms(...sceneIn((ft) => ({ 2500: -20, 3500: 1.5 })[ft] ?? 0)),
    [
      "3,500 ft burns least: 0.6 L less than planned, same time",
      "3,500 ft burns least: 0.6 L less",
      "3,500 ft burns least",
    ],
  );
  // A minute less at the top is none the wrong way round.
  assert.match(
    forms(...sceneIn((ft) => (ft - 2500) / 500)).join(),
    /^2,500 to 7,500 ft: \S+ to \S+ L, 40 to 41 min/,
  );
});

test("nothing low above the ground or short of fuel is called the best", () => {
  /** A hill after more than half of the way. */
  const hill = (ft) => [
    [0, 197],
    [0.6, ft],
    [1, 384],
  ];
  const direct = ["EDKB:A:0 EDFE:A:74", 4500];
  /** A wind against the flight that is the weaker the lower. */
  const down = (ft) => Math.round(-6 - ft / 250);
  const up = (ft) => Math.round(-40 + ft / 250);
  const blown = (wind, more) => flightOf({ wind, routes: { direct }, ...more });
  /** What the sentence says, and what the keys of the best say. */
  const said = (flight, question = "altitude") => {
    const scene = sceneOf(flight, question, {});
    const over = leastOver(scene.pick, flight.ground({}));
    const best = scene.list
      .map((one) => [one.name, bestAt(scene, one, flight.fuelUnit)])
      .filter(([, at]) => at);
    return [plain(sentenceOf(flight, scene, {}, over)[0]), best.flat().join()];
  };
  const lowest =
    "2,500 ft is quickest and burns least: 4 min and 2.2 L less than planned";
  /** Nothing of a best: only from where to where the figures go. */
  const range = "2,500 to 7,500 ft: 14.3 to 20.8 L, 48 to 59 min";
  /** One with the flight that is the stronger the higher. */
  const tail = (ft) => Math.round(ft / 100);
  /** One against it that is a little weaker just above the plan. */
  const dip = (lowest) => (ft) =>
    ({ 2500: lowest, 3500: -25, 5500: -14, 6500: -30, 7500: -40 })[ft] ?? -20;
  /** One that is weak at the top, and against the lowest as said. */
  const calm = (lowest) => (ft) =>
    ({ 2500: lowest, 6500: -22, 7500: 0 })[ft] ?? -30;
  const cases = [
    // As long as nobody knows the ground.
    [blown(down), lowest, "2,500 ft,fuel"],
    // The lowest has the triangle and saves the most, as its figures say: the
    // next one has the key's word, and the sentence none of a best.
    [blown(down, { hills: hill(1600) }), range, "3,500 ft,fuel"],
    // One has the cross and one the triangle, and both are quicker than the
    // plan, which is the best of the rest.
    [blown(down, { hills: hill(2900) }), range, ""],
    // Those that are low save nothing: the best of the rest is that of all.
    [
      blown(tail, { hills: hill(2900) }),
      "7,500 ft is quickest: 3 min less, 0.1 L more than planned",
      "7,500 ft,time",
    ],
    // Hardly anything is saved, but by the lowest, which has the triangle.
    [
      blown(dip(-40), { hills: hill(1600) }),
      "No other altitude saves more than 1 min or 0.1 L",
      "3,500 ft,fuel,5,500 ft,time",
    ],
    [
      blown(dip(-5), { hills: hill(1600) }),
      "2,500 to 7,500 ft: 13.5 to 20.4 L, 44 to 59 min",
      "3,500 ft,fuel,5,500 ft,time",
    ],
    // One is the quickest and another burns the least, but for the lowest.
    [
      blown(calm(-40), { hills: hill(1600) }),
      "Quickest: 7,500 ft, 55 min. Least fuel: 3,500 ft, 18.1 L",
      "3,500 ft,fuel,7,500 ft,time",
    ],
    [
      blown(calm(-5), { hills: hill(1600) }),
      "2,500 to 7,500 ft: 14.1 to 20.2 L, 46 to 59 min",
      "3,500 ft,fuel,7,500 ft,time",
    ],
    // All are low, as the pick is.
    [
      blown(down, { hills: hill(9000) }),
      "4,500 ft below the highest ground within 5 NM",
      "",
    ],
    // The one that burns least is low, and the quickest hardly quicker.
    [
      blown(up),
      "Quickest: 6,500 ft, 54 min. Least fuel: 2,500 ft, 17.7 L",
      "2,500 ft,fuel,6,500 ft,time",
    ],
    [
      blown(up, { hills: hill(2900) }),
      "2,500 to 7,500 ft: 17.7 to 19.4 L, 58 to 54 min",
      "6,500 ft,time",
    ],
    // The lowest has the triangle and burns the least, but is the slowest.
    [
      blown(up, { hills: hill(1600) }),
      "2,500 to 7,500 ft: 17.7 to 19.4 L, 58 to 54 min",
      "3,500 ft,fuel,6,500 ft,time",
    ],
  ];
  for (const [flight, words, best] of cases) {
    assert.deepEqual(said(flight), [words, best]);
  }

  // The quickest power is short of fuel, and the others have little left.
  const tanks = (usable) => said(blown(down, { usable }), "power");
  assert.deepEqual(tanks(null), [
    "Quickest: 75 %, 49 min. Least fuel: 55 %, 15.3 L",
    "55 %,fuel,75 %,time",
  ]);
  assert.deepEqual(tanks(17), ["55 to 75 %: 15.3 to 17.3 L, 54 to 49 min", ""]);
  // Only the quickest is short of its reserves: it burns the most.
  assert.deepEqual(tanks(25), [
    "55 to 75 %: 15.3 to 17.3 L, 54 to 49 min",
    "55 %,fuel",
  ]);

  // A route has its own ground: of a low one only how long it is.
  const routes = { direct, low: ["EDKB:A:0 SGB:V:40 EDFE:A:36", 2500] };
  const ways = (more) => said(flightOf({ routes, ...more }), "route");
  assert.deepEqual(ways({ wind: down }), [
    "low is quickest and burns least: 3 min and 1.9 L less than planned",
    "low,fuel",
  ]);
  assert.deepEqual(ways({}), [
    "direct is the shortest, low burns least: 0.6 L less",
    "low,fuel",
  ]);
  const shortest = "direct is the shortest: 2 NM less than low";
  assert.deepEqual(ways({ wind: down, hills: hill(2000) }), [shortest, ""]);
  assert.deepEqual(ways({ hills: hill(2000) }), [shortest, ""]);
  // Nor of one that is too heavy, in the wind as in still air.
  const loads = [{}, { takeoffKg: 1200 }];
  assert.deepEqual(ways({ wind: down, loads }), [shortest, ""]);
  assert.deepEqual(ways({ loads }), [shortest, ""]);

  // Between the two a third one burns less than the shortest: it is said to
  // burn the least only as long as the low one's figures don't say otherwise.
  const three = {
    direct,
    mid: ["EDKB:A:0 COL:V:38 EDFE:A:37", 3500],
    low: routes.low,
  };
  const of3 = (more) => said(flightOf({ routes: three, ...more }), "route");
  assert.deepEqual(of3({ hills: hill(1400) }), [
    "direct is the shortest, low burns least: 0.6 L less",
    "low,fuel",
  ]);
  assert.deepEqual(of3({ hills: hill(2000) }), [shortest, "mid,fuel"]);
  assert.deepEqual(of3({ wind: down, hills: hill(2000) }), [
    shortest,
    "mid,fuel",
  ]);
  // A low one that is the longest and saves nothing takes nothing back.
  const far = { ...three, low: ["EDKB:A:0 SGB:V:45 EDFE:A:40", 2500] };
  assert.deepEqual(
    said(flightOf({ routes: far, hills: hill(2000) }), "route"),
    ["direct is the shortest, mid burns least: 0.3 L less", "mid,fuel"],
  );
});

test("altitudes with hardly a difference", () => {
  const between = (levels, fuelUnit) => {
    const routes = { direct: ["EDKB:A:0 EDFE:A:74", levels[0]] };
    return sentence(flightOf({ levels, fuelUnit, routes }), "altitude");
  };
  assert.equal(between([4400, 4600]), "Little difference: 0.1 L, same time");
  assert.equal(between([4500, 4600]), "No difference in time or fuel");
  assert.equal(
    between([9000, 9300], "USG"),
    "Little difference: 1 min, same fuel",
  );
});

test("a flight that can't be flown says so before all else", () => {
  const { short, heavy, never } = EXTREMES;
  assert.equal(
    sentence(short, "altitude"),
    "3.1 L short: empty after 29 min, 23 NM before EDFE",
  );
  // One that can be flown is compared again.
  assert.match(
    sentence(short, "aircraft", { aircraft: "D-EYYY" }),
    /^D-EYYY: 8\.1 L and 1 min more than planned$/,
  );
  assert.equal(
    sentence(heavy, "altitude"),
    "11.1 L short: empty after 4 min, 12 kg over maximum",
  );
  assert.equal(
    sentence(never, "altitude"),
    "6,500 ft: too high for 18 NM, about 4,100 ft at most",
  );
});

test("an altitude the flight doesn't get to is told with its reason", () => {
  const { ceiling, hop } = EXTREMES;
  assert.equal(
    sentence(ceiling, "altitude"),
    "5,500 and 6,500 ft: above the aircraft's ceiling, " +
      "about 5,200 ft at most",
  );
  assert.equal(
    sentence(ceiling, "altitude", { altitude: "6500" }),
    "6,500 ft: above the aircraft's ceiling, about 5,200 ft at most",
  );
  assert.match(
    sentence(hop, "altitude"),
    /^9,500 ft: too high for such a short leg, about [\d,]+ ft at most$/,
  );
  // One picked, by the altitude of its leg.
  assert.match(
    sentence(hop, "altitude", { altitude: "10500" }),
    /^10,500 ft: too high for such a short leg, about [\d,]+ ft at most$/,
  );
  // Nor, as it is at that altitude for one leg only, by all of its miles
  // where these are too few, too.
  assert.match(
    sentence(
      flightOf({
        routes: {
          "via ECHO": [
            "EDKB:A:0 ECHO:R:7 FOXTROT:R:7 EDKX:A:6",
            [2500, 9500, 2500],
          ],
        },
      }),
      "altitude",
    ),
    /^9,500 ft: too high for such a short leg, about [\d,]+ ft at most$/,
  );
  // All that are too high for a leg are told, whether they are for all of the
  // way, too, or not.
  assert.equal(
    sentence(
      flightOf({
        routes: {
          "via ECHO": [
            "EDKB:A:0 ECHO:R:12 FOXTROT:R:12 EDKX:A:12",
            [2500, 5500, 2500],
          ],
        },
      }),
      "altitude",
    ).replace(/[\d,]+ ft at most$/, "…"),
    "+1,000, +2,000, +3,000 ft: too high for such a short leg, about …",
  );
  // The highest, 12,500 ft, is too high for all of the way, too.
  const { list } = sceneOf(hop, "altitude", {});
  assert.deepEqual(
    list.map(({ name, limit }) => [name, limit]),
    [
      ["−1,000 ft", null],
      ["Steps", "leg"],
      ["+1,000 ft", "leg"],
      ["+2,000 ft", "leg"],
      ["+3,000 ft", "distance"],
    ],
  );
});

test("steps that are moved have words of their own", () => {
  assert.equal(shiftWords("+1,000 ft"), "1,000 ft higher");
  assert.equal(shiftWords("\u22122,000 ft"), "2,000 ft lower");
  assert.equal(shiftWords("Steps"), null);
  assert.equal(shiftWords("FL90"), null);

  const spoken = (flight, question) => {
    const scene = sceneOf(flight, question, {});
    return scene.list.map((one) => spokenChoice(scene, one, "L"));
  };
  const all = spoken(FLIGHTS.moved, "altitude");
  assert.match(all[0], /^2,000 ft lower, 1,500 to 3,500 ft, 48 min, /);
  assert.match(all[2], /^Steps, planned, 3,500 to 5,500 ft, 48 min, /);
  assert.match(all[3], /^1,000 ft higher, 4,500 to 6,500 ft, 49 min, /);
  // Another question's names may begin or be joined so.
  const own = AIRCRAFT["D-EXXX"];
  const cruise = { ...own.cruise, "+1": own.cruise["75 %"] };
  const signed = flightOf({
    hangar: { "D-EXXX": { ...own, cruise } },
    routes: { direct: ["EDKB:A:0 EDFE:A:74", 4500] },
  });
  const scene = sceneOf(signed, "power", { power: "+1" });
  const one = { ...scene.pick, sub: ["115 kt\u201316.7 L/h"] };
  assert.match(spokenChoice(scene, one, "L"), /^\+1, .*115 kt\u201316\.7 L\/h/);
});

test("only the plan of a route in steps has a line beside the pick's", () => {
  const lines = (flight, question, picks = {}, width = 1000) => {
    const scene = sceneOf(flight, question, picks);
    // As if none of them were picked.
    return withLine({ width }, { ...scene, pick: null }, scene.list).map(
      ({ name }) => name,
    );
  };
  const { moved, beside } = FLIGHTS;
  assert.deepEqual(lines(moved, "altitude"), ["Steps"]);
  // Beside another route that is the plan none of its own is.
  assert.deepEqual(lines(beside, "altitude", { route: "via KOBLN" }), []);
  assert.equal(lines(beside, "altitude").length, 6);
  assert.equal(lines(moved, "power").length, 3);
  assert.equal(lines(moved, "route").length, 2);

  // A phone has room for the plan's alone.
  assert.deepEqual(lines(moved, "altitude", {}, 390), ["Steps"]);
  assert.deepEqual(lines(beside, "altitude", {}, 390).length, 1);
  assert.deepEqual(lines(moved, "power", {}, 390).length, 1);
  const { list, pick } = sceneOf(moved, "altitude", {});
  assert.deepEqual(withLine({ width: 1000 }, { pick }, [pick]), []);
  assert.ok(list.includes(pick));
});

test("steps stand at their place among the altitudes", () => {
  const { list } = sceneOf(FLIGHTS.moved, "altitude", {});
  assert.deepEqual(
    list.map(({ short, sub }) => [short, ...sub].join(" ")),
    [
      "\u22122,000 1,500\u20133,500 ft 1,500\u20133,500",
      "\u22121,000 2,500\u20134,500 ft 2,500\u20134,500",
      "Steps 3,500\u20135,500 ft 3,500\u20135,500",
      "+1,000 4,500\u20136,500 ft 4,500\u20136,500",
      "+2,000 5,500\u20137,500 ft 5,500\u20137,500",
      "+3,000 6,500\u20138,500 ft 6,500\u20138,500",
    ],
  );
  // More is on top, as in the sky.
  const frame = { form: "rows", rows: { pitch: 40 }, options: 0, width: 720 };
  const scene = sceneOf(FLIGHTS.moved, "altitude", {});
  assert.deepEqual(
    optionBoxes(frame, scene).map(({ choice }) => choice),
    [...list].reverse(),
  );
});

test("a unit stands once behind altitudes of one unit alone", () => {
  assert.match(sentence(FLIGHTS.ifr, "altitude"), /^FL50 to FL110: /);
  assert.match(
    sentence(EXTREMES.transition, "altitude"),
    /^3,000 ft to FL90: /,
  );
});

test("a flight with a lent aircraft is as planned by nobody", () => {
  const { lent, lentOne } = EXTREMES;
  assert.equal(
    sentence(lent, "aircraft"),
    "D-EXXX: 8.1 L and 1 min less than D-EYYY",
  );
  assert.equal(sentence(lentOne, "aircraft"), "D-EXXX: 13.1 L, 41 min");
  const scene = sceneOf(lent, "aircraft", { aircraft: "D-EYYY" });
  assert.deepEqual(
    scene.list.map((one) => differenceText(scene, one, "L")),
    ["", "+8.1 L"],
  );
  const [own, other] = scene.list.map((one) => spokenChoice(scene, one, "L"));
  assert.doesNotMatch(own, /than|same|planned/);
  assert.match(other, /, 21\.2 L, 8\.1 L more than D-EXXX, /);
  assert.equal(
    sentence(lent, "altitude", { altitude: "6500" }),
    "6,500 ft: 1.1 L and 1 min more than 4,500 ft",
  );
});

test("less than half an hour left is marked, in a choice as in a note", () => {
  const spoken = (flight, question) => {
    const scene = sceneOf(flight, question, {});
    return scene.list.map((one) => spokenChoice(scene, one, flight.fuelUnit));
  };
  const marked = (flight, question) => {
    const { list } = sceneOf(flight, question, {});
    return list.map((one) => warningsOf(one, flight.fuelUnit, list)[0]);
  };
  const { barely, scarce } = EXTREMES;
  assert.match(spoken(barely, "altitude")[2], /, planned, .*, 1 min left$/);
  assert.deepEqual(marked(FLIGHTS.vfr, "altitude").filter(Boolean), []);
  // The one that lasts for just that isn't.
  assert.deepEqual(
    marked(scarce, "altitude").map((words) => words && plain(words)),
    [
      undefined,
      undefined,
      "28 min left",
      "27 min left",
      "25 min left",
      "22 min left",
    ],
  );
});

test("fuel that lasts, but not with the reserves, is below the minimum", () => {
  const { lacking, lackingAndHeavy } = EXTREMES;
  assert.deepEqual(warned(lacking, "altitude"), [
    "",
    "",
    "",
    "0.2 L below minimum",
    "0.8 L below minimum",
    "1.4 L below minimum",
  ]);
  // It says so rather than for how long it lasts, however short that is.
  const forms = (flight, question) =>
    sceneOf(flight, question, {}).list.map((one, _, list) =>
      warningsOf(one, flight.fuelUnit, list).map((words) => plain(words)),
    );
  assert.deepEqual(forms(lacking, "altitude")[5], [
    "1.4 L below minimum",
    "1.4 L below min.",
    "below min.",
    "below",
  ]);
  assert.equal(
    sentence(lacking, "altitude", { altitude: "7500" }),
    "1.4 L below minimum: not enough for all of the holding",
  );
  const scene = sceneOf(lackingAndHeavy, "altitude", {});
  assert.deepEqual(
    sentenceOf(lackingAndHeavy, scene, {}).map((words) => plain(words)),
    [
      "13.1 L below minimum, 12 kg over maximum",
      "13.1 L below min., 12 kg over",
      "13.1 L below minimum: not enough for all of the holding",
      "13.1 L below minimum",
    ],
  );
});

test("a choice less is known of says so beside others", () => {
  const { unread, unset, lacking } = EXTREMES;
  assert.deepEqual(warned(unread, "route"), [
    "1.1 L below minimum",
    "without alternate",
    "no reserve set",
  ]);
  const forms = (flight, question) => {
    const { list } = sceneOf(flight, question, {});
    return list.map((one) => {
      const facts = factsOf(one, flight.fuelUnit, list);
      return facts?.left ?? warningsOf(one, flight.fuelUnit, list);
    });
  };
  const [, lost] = forms(unread, "route");
  assert.deepEqual(lost.map(plain), [
    "without alternate",
    "without alternate",
    "unclear",
  ]);
  // Its ring only tells: nothing is wrong.
  assert.equal(lost[0][0].as, "open");
  assert.deepEqual(
    forms(unset, "aircraft").map(([words]) => plain(words)),
    ["46.9 L, 2 h 49 min left", "no reserve set"],
  );
  const scene = sceneOf(unread, "route", {});
  assert.match(
    spokenChoice(scene, scene.list[1], "L"),
    /more than planned, without alternate$/,
  );
  // Said of all alike it would tell none apart.
  for (const question of ["altitude", "power"]) {
    const picks = { route: "via KOBLN" };
    const { list } = sceneOf(unread, question, picks);
    assert.deepEqual(
      list.flatMap((one) => warningsOf(one, "L", list).map(plain)),
      [],
    );
  }
  assert.ok(!warned(lacking, "altitude").includes("without alternate"));

  // Beside a fault it comes last, and is counted.
  const list = sceneOf(unread, "route", {}).list.map((one, i) =>
    i === 1 ? { ...one, takeoffKg: 1162, maxKg: 1150 } : one,
  );
  assert.deepEqual(warningsOf(list[1], "L", list).map(plain), [
    "12 kg over maximum, without alternate",
    "12 kg over maximum, without alternate",
    "12 kg over maximum, unclear",
    "over, unclear",
    "over, 1 more",
  ]);
});

test("a flight outside of its balance limits is marked as one too heavy", () => {
  const { aft, aftOne, aftAndHeavy, byTanks } = EXTREMES;
  const spoken = (flight, question) => {
    const scene = sceneOf(flight, question, {});
    return scene.list.map((one) => spokenChoice(scene, one, flight.fuelUnit));
  };
  const marked = (flight, question) => {
    const { list } = sceneOf(flight, question, {});
    return list.flatMap((one) =>
      warningsOf(one, flight.fuelUnit, list).slice(0, 1).map(plain),
    );
  };
  assert.equal(sentence(aft, "aircraft"), "balance 116 mm too far aft");
  assert.match(
    spoken(aft, "aircraft")[0],
    /3 h 28 min left, 116 mm too far aft$/,
  );
  assert.match(spoken(aft, "aircraft")[1], /left, 81 kg below maximum$/);
  assert.match(
    spoken(aftAndHeavy, "aircraft")[0],
    /11\.1 L short, 12 kg over maximum, 116 mm too far aft$/,
  );
  assert.equal(
    sentence(aftAndHeavy, "altitude"),
    "11.1 L short: empty after 4 min, 12 kg over maximum, " +
      "116 mm too far aft",
  );
  // What stands for all of them the sentence says once.
  assert.equal(sentence(aftOne, "altitude"), "balance 116 mm too far aft");
  assert.deepEqual(marked(aftOne, "altitude"), []);
  // Nobody knows it, so it isn't what the sentence is about.
  assert.match(
    spoken(byTanks, "aircraft")[0],
    /3 h 28 min left, balance depends on the tanks$/,
  );
  assert.match(sentence(byTanks, "aircraft"), /^D-EXXX: 8\.1 L and 1 min less/);
});

test("routes with other loads each tell how they are out of balance", () => {
  const { apart, aftBoth, aftAlike, tanksBoth } = EXTREMES;
  assert.deepEqual(warned(apart, "route"), [
    "17 kg over maximum",
    "29 mm too far aft",
  ]);
  // The sentence is about the one that is picked.
  assert.equal(sentence(apart, "altitude"), "17 kg over maximum weight");
  assert.deepEqual(warned(aftBoth, "route"), [
    "2 mm too far aft",
    "29 mm too far aft",
  ]);
  assert.deepEqual(warned(aftAlike, "route"), ["", ""]);
  assert.equal(sentence(aftAlike, "route"), "balance 2 mm too far aft");
  assert.deepEqual(warned(tanksBoth, "route"), ["", ""]);
  assert.equal(sentence(tanksBoth, "route"), "balance depends on the tanks");
});

test("the sentence tells of both faults, too, however little room it has", () => {
  const scene = sceneOf(EXTREMES.aftAndOver, "altitude", {});
  assert.ok(warned(EXTREMES.aftAndOver, "altitude").every((one) => !one));
  assert.deepEqual(
    sentenceOf(EXTREMES.aftAndOver, scene, {}).map((words) => plain(words)),
    [
      "55 kg over maximum, 32 mm too far aft",
      "55 kg over, 32 mm too far aft",
      "55 kg over, too far aft",
    ],
  );
});

test("a choice with two faults tells of both, however little room it has", () => {
  const { list } = sceneOf(EXTREMES.aftAndHeavy, "aircraft", {});
  const [short, fine] = list.map((one) =>
    warningsOf(one, "L", list).map((words) => plain(words)),
  );
  assert.deepEqual(fine, []);
  assert.deepEqual(short, [
    "11.1 L short, 12 kg over maximum, 116 mm too far aft",
    "11.1 L short, 12 kg over, too far aft",
    "11.1 L short, over, aft",
    "short, over, aft",
    "short, 2 more",
  ]);
});

const { crosswind: CROSS, dark: DARK, short: SHORT } = MARKS;

test("the departures are compared as what else is picked", () => {
  const flight = leavingAt();
  assert.equal(
    sentence(flight, "departure"),
    "15:00Z is quickest and burns least: 3 min and 1.0 L less than planned",
  );
  assert.equal(
    sentence(flight, "departure", { departure: "2" }),
    "15:00Z: 1.0 L and 3 min less than planned",
  );
  // The other questions are of the wind then, and say which that is.
  const { windOf } = sceneOf(flight, "altitude", { departure: "3" });
  assert.equal(windOf, "16:00Z");
  assert.equal(sceneOf(flight, "altitude", {}).windOf, "14:00Z");
});

test("without a departure of its own the flight is compared with one", () => {
  const flight = leavingAt();
  for (const hour of flight.choices("departure", {})) {
    Object.assign(hour, { plan: false, planned: false });
  }
  const scene = sceneOf(flight, "departure", { departure: "2" });
  const of = (choice) => {
    const { time, fuel } = besidePlanned(scene, choice, "L");
    return [time.words, fuel.words];
  };
  const [first, , third] = scene.list;
  assert.equal(scene.plan, first);
  assert.deepEqual(of(first), ["38 min", fuelText(first.trip, "L")]);
  assert.deepEqual(of(third), ["−6 min", "−2.1 L"]);
});

test("a departure says what there is to look at at the airfields", () => {
  const flight = leavingAt([[], [], [CROSS, DARK], [DARK, SHORT]]);
  const { list } = sceneOf(flight, "departure", {});
  const [fine, , windy, short] = list.map((one) =>
    warningsOf(one, "L", list).map((words) => plain(words)),
  );
  assert.deepEqual(fine, []);
  assert.deepEqual(windy, [
    "crosswind at EDFE, lands after sunset",
    "crosswind at EDFE, in the dark",
    "crosswind at EDFE, dark",
    "cross, dark",
    "cross, 1 more",
    "cross +1",
  ]);
  // What is only to know comes last.
  assert.equal(short[0], "EDKB too short, lands after sunset");
  assert.deepEqual(
    sentenceOf(
      flight,
      sceneOf(flight, "departure", { departure: "2" }),
      {},
    ).map((words) => plain(words)),
    [
      "Crosswind at EDFE, lands after sunset",
      "Crosswind, in the dark",
      "Cross, dark",
    ],
  );
  const scene = sceneOf(flight, "departure", {});
  assert.match(
    spokenChoice(scene, list[2], "L"),
    /^15:00Z, .*crosswind at EDFE, lands after sunset/,
  );
});

test("the times of a flight have one form", () => {
  const { hours } = FLIGHTS;
  /** Whether those of choices of so many minutes are in hours. */
  const areInHours = (minutes, simbrief = null) =>
    isInHours(
      {
        questions: ["altitude"],
        choices: () => minutes.map((each) => ({ minutes: each })),
        routes: [{ simbrief: simbrief && { minutes: simbrief } }],
      },
      {},
    );
  assert.ok(areInHours([61, 60, 104], 77));
  assert.ok(!areInHours([58, 104]), "none is 0 h 58");
  assert.ok(!areInHours([61, 104], 58), "nor SimBrief's");
  assert.ok(!areInHours([null]), "of an unknown aircraft");

  for (const question of hours.questions) {
    const scene = sceneOf(hours, question, {});
    const all = [
      sentence(hours, question),
      ...scene.list.map((one) => spokenChoice(scene, one, "L")),
    ];
    for (const words of all) {
      assert.doesNotMatch(words, /(?<!h )\b\d\d+ min(?! more| less)/);
    }
  }
  assert.match(sentence(hours, "altitude"), /, 1 h 39 to 1 h 40 min$/);
});

test("without any fuel at the takeoff, or without knowing of it", () => {
  const { taxied, untold } = EXTREMES;
  assert.equal(
    sentence(taxied, "altitude"),
    "15.1 L short: empty at the takeoff",
  );
  assert.equal(emptyAt(sceneOf(taxied, "altitude", {}).pick), 0);
  const { pick } = sceneOf(untold, "altitude", {});
  assert.equal(emptyAt(pick), null);
  assert.equal(
    sentence(untold, "altitude"),
    "2,500 to 7,500 ft: 12.2 to 14.8 L, 41 to 43 min",
  );
});

test("a screen reader hears a choice whole", () => {
  const spoken = (flight, question) => {
    const scene = sceneOf(flight, question, {});
    return scene.list.map((one) => spokenChoice(scene, one, flight.fuelUnit));
  };
  assert.equal(
    spoken(vfr, "altitude")[0],
    "2,500 ft, 41 min, 12.2 L, 0.9 L less than planned",
  );
  assert.deepEqual(spoken(EXTREMES.heavy, "aircraft").slice(0, 2), [
    "D-EXXX, planned, Diamond DA40D, 41 min, 13.1 L, 11.1 L short, " +
      "12 kg over maximum",
    "D-EYYY, Cessna 172, 42 min, 21.2 L, 8.1 L more than planned, " +
      "88.8 L, 3 h 04 min left, 81 kg below maximum",
  ]);
  assert.equal(
    spoken(FLIGHTS.short, "altitude")[4],
    "5,500 ft, 12 min, 4.7 L, too high for 18 NM, about 4,000 ft at most",
  );
  assert.equal(spoken(FLIGHTS.missing, "altitude")[2], "4,500 ft, planned");
});

test("costs are written alike, and beside the plan's as shown", () => {
  const costs = (flight, question) => {
    const scene = sceneOf(flight, question, {});
    return scene.list.map((one) =>
      [costText(scene, one), moreCostText(scene, one)]
        .filter(Boolean)
        .join(" ")
        .replace("\u00a0", " "),
    );
  };
  assert.deepEqual(costs(FLIGHTS.costs, "aircraft"), ["€123", "€113 −€10"]);
  // €122.90 and €126.10 are €123 and €126.
  assert.deepEqual(costs(FLIGHTS.costs, "altitude").slice(2), [
    "€123",
    "€126 +€3",
    "€126 +€3",
    "€129 +€6",
  ]);
  // A currency in letters says it once, and one without a rate nothing.
  assert.deepEqual(costs(EXTREMES.dear, "aircraft"), [
    "CHF 1,633",
    "",
    "CHF 383 −1,250",
  ]);
  // Below a hundred all have their cents, and here no currency.
  assert.deepEqual(costs(EXTREMES.cheap, "aircraft"), [
    "64.92",
    "77.00 +12.08",
  ]);
  assert.deepEqual(costs(WINDY.costly, "altitude").slice(-2), ["", ""]);
  // Nothing is compared with a plan without one.
  assert.deepEqual(costs(EXTREMES.unrated, "aircraft"), ["", "€113"]);
  // Without any rate there are none.
  assert.deepEqual(costs(vfr, "aircraft"), ["", ""]);
});

test("a screen reader hears what a choice costs", () => {
  const spoken = (flight, question) => {
    const scene = sceneOf(flight, question, {});
    return scene.list.map((one) => spokenChoice(scene, one, "L"));
  };
  const [first, second] = spoken(FLIGHTS.costs, "aircraft");
  assert.match(first, /, 13\.1 L, cost €123, /);
  assert.match(second, /, 8\.1 L more than planned, cost €113, €10 less, /);
  assert.match(
    spoken(FLIGHTS.costs, "altitude")[0],
    /, cost €123, the same cost as planned$/,
  );
  // One without a rate says nothing of it.
  const [, unrated] = spoken(EXTREMES.dear, "aircraft");
  assert.doesNotMatch(unrated, /cost/);
  assert.match(spoken(EXTREMES.unrated, "aircraft")[1], /, cost €113, /);
});

test("a screen reader hears the wind of a choice", () => {
  const spoken = (flight) => {
    const scene = sceneOf(flight, "altitude", {});
    return scene.list.map((one) => spokenChoice(scene, one, "L"));
  };
  assert.equal(
    spoken(WINDY.helped)[4],
    "6,500 ft, 30 kt tailwind, 34 min, 11.6 L, 0.6 L more than planned",
  );
  assert.equal(
    spoken(WINDY.hindered)[2],
    "4,500 ft, planned, 24 kt headwind, 52 min, 16.5 L",
  );
  const calm = flightOf({
    wind: () => 0,
    routes: { direct: ["EDKB:A:0 EDFE:A:74", 4500] },
  });
  assert.match(spoken(calm)[0], /^2,500 ft, no head or tail wind, 41 min, /);
  assert.equal(spoken(WINDY.gale)[5], "7,500 ft, too strong a wind");
});

test("differences are of the figures shown", () => {
  for (const [name, flight] of Object.entries(ALL)) {
    for (const question of flight.known ? flight.questions : []) {
      const scene = sceneOf(flight, question, {});
      if (scene.plan.reached) {
        assert.equal(differenceText(scene, scene.plan, flight.fuelUnit), "");
      }
      const others = scene.list.filter(
        (one) => one.reached && one !== scene.plan,
      );
      for (const choice of others) {
        const [, sign, figure] = differenceText(
          scene,
          choice,
          flight.fuelUnit,
        ).match(/^([+−±])([\d.]+) /);
        const more = Number(figure) * (sign === "−" ? -1 : 1);
        assert.ok(near(scene.plan.trip + more, choice.trip), name);
      }
    }
  }
});

test("the clock has few figures, however long the flight", () => {
  for (const span of [4, 11, 41, 62, 99, 101, 149, 260, 480]) {
    const figures =
      span / clockStep({ form: "rows", span, inHours: span >= 60 });
    assert.ok(figures >= 1.6 && figures <= 10, `${span} min: ${figures}`);
  }
  assert.equal(clockStep({ form: "blank", span: 74, inHours: false }), 20);
});

test("lines and boxes that touch", () => {
  const box = { left: 10, top: 10, right: 20, bottom: 20 };
  const line = (x1, y1, x2, y2) => crosses({ x1, y1, x2, y2 }, box);
  assert.ok(line(0, 15, 30, 15));
  assert.ok(line(0, 0, 30, 30));
  assert.ok(line(12, 12, 13, 13), "within it");
  assert.ok(!line(0, 5, 30, 5));
  assert.ok(!line(0, 12, 12, 0), "past its corner");
  assert.ok(meets(box, { left: 19, top: 19, right: 30, bottom: 30 }));
  assert.ok(!meets(box, { left: 21, top: 10, right: 30, bottom: 20 }));
});

test("names spread along the clock keep apart and within it", () => {
  const names = [
    { x: 5, half: 10 },
    { x: 8, half: 10 },
    { x: 95, half: 10 },
  ];
  spread(names, 4, 0, 100);
  const [a, b, c] = names;
  assert.ok(a.x - a.half >= -1e-6 && c.x + c.half <= 100 + 1e-6);
  assert.ok(b.x - a.x >= 23.9 && c.x - b.x >= 23.9);
});

test("half the way to another pick a line is halfway there in all", () => {
  const { barely } = EXTREMES;
  const all = barely.choices("altitude", {});
  // The clock of the second one is twice as wide, and begins elsewhere.
  const from = shapeOf({ scaleX: 10, left: 60 }, all[0]);
  const to = shapeOf({ scaleX: 20, left: 40 }, all[all.length - 1]);
  const half = between(from, to, 0.5);
  /** @type {(a: number, b: number) => number} */
  const middle = (a, b) => ((60 + a * 10 + 40 + b * 20) / 2 - 40) / 20;
  assert.ok(near(half.end, middle(from.end, to.end)));
  assert.ok(near(half.dry, middle(from.dry, to.dry)));
  assert.notEqual(half.dry, half.end);
  const [minutes, ft] = half.line.at(-1);
  const [was, will] = [from.line.at(-1), to.line.at(-1)];
  assert.ok(near(minutes, middle(was[0], will[0])));
  assert.equal(ft, (was[1] + will[1]) / 2);
  assert.ok(near(half.strip[0].to, middle(from.strip[0].to, to.strip[0].to)));
  // At once it stands where the first one did, to the px.
  const start = between(from, to, 0);
  /** @type {(minutes: number, of: { scaleX: number, left: number }) => number} */
  const px = (minutes, { scaleX, left }) => left + minutes * scaleX;
  for (const [i, [minutes]] of start.line.entries()) {
    const was = px(from.line[i][0], from);
    assert.ok(Math.abs(px(minutes, start) - was) < 1e-9, `${i}: ${was} px`);
  }
});

test("the arrow of a leg blows onto a flight to the right as onto its track", () => {
  // Turned clockwise from pointing to the right.
  for (const [from, track, turn, blows] of [
    [120, 120, 180, "from ahead: to the left"],
    [300, 120, 0, "from behind: to the right"],
    [210, 120, 270, "from the right: up"],
    [30, 120, 90, "from the left: down"],
    [270, 120, 330, "from behind on the right: to the right and up"],
    [340, 20, 140, "from ahead on the left, over north: to the left and down"],
    [10, 350, 200, "from ahead on the right, over north: to the left and up"],
  ]) {
    assert.equal(turnOf(from, track), turn, blows);
  }
});

test("a wind at the ground says its gusts where they are 5 kt more", () => {
  const wind = (kt, gustKt, from = 280) => ({ from, kt, gustKt });
  for (const [one, words] of [
    [wind(12, 20), "280°/12 G20"],
    [wind(12, 17), "280°/12 G17"],
    [wind(12, 16), "280°/12"],
    [wind(12, null), "280°/12"],
    [wind(9, null, 4), "360°/9"],
    [wind(9, null, 84), "080°/9"],
    [wind(0, 3), "calm"],
    [wind(0, 8), "calm G8"],
  ]) {
    assert.equal(groundText(one), words);
  }
});

test("each minute is in the block that is flown then", () => {
  for (const [name, choice] of choices) {
    const all = blocks(choice);
    all.forEach(({ from, to }, i) => {
      assert.equal(blockAt(choice, from), i, `${name}: the start of ${i}`);
      assert.equal(blockAt(choice, (from + to) / 2), i, `${name}: in ${i}`);
    });
    const last = all.length - 1;
    assert.equal(blockAt(choice, 0), 0, name);
    assert.equal(blockAt(choice, lasts(choice)), last, name);
    assert.equal(blockAt(choice, lasts(choice) + 5), last, name);
  }
});

test("what of the hills is above a height ends on their outline", () => {
  /** @type {[number, number][]} */
  const tops = [
    [0, 10],
    [10, 30],
    [20, 50],
    [30, 30],
    [40, 30],
    [50, 10],
  ];
  assert.deepEqual(capsOf(tops, 20), [
    {
      y: 20,
      row: [
        [0, 10],
        [5, 20],
      ],
    },
    {
      y: 20,
      row: [
        [45, 20],
        [50, 10],
      ],
    },
  ]);
  assert.deepEqual(capsOf(tops, 10), []);
  assert.deepEqual(capsOf(tops, 60), [{ y: 60, row: tops }]);
  assert.deepEqual(capsOf([], 10), []);
});

test("only the climb and the descent are low by the hills", () => {
  const { morning } = FLIGHTS;
  const pick = morning.choices("altitude", {}).find(({ planned }) => planned);
  const ground = morning.ground({});
  /** Each way it is, with its altitudes there: 10 a minute. */
  const lows = (hills) => {
    const found = [];
    for (let i = 0; i <= lasts(pick) * 10; i++) {
      const low = lowAt(pick, hills, i / 10);
      const { ft } = atMinute(pick, i / 10);
      const phase = blocks(pick)[blockAt(pick, i / 10)].phase;
      const last = found[found.length - 1];
      if (last?.low === low && last.phase === phase) {
        last.to = ft;
      } else {
        found.push({ low, phase, from: ft, to: ft });
      }
    }
    return found.filter(({ low }) => low);
  };
  const all = lows(ground);
  assert.deepEqual(
    [...new Set(all.map(({ phase, low }) => `${phase} ${low}`))].sort(),
    ["climb near", "climb under", "descent near", "descent under"],
  );
  // Beside the airfield, in the circuit, nothing is near.
  for (const { phase, low, from, to } of all) {
    const field = pick.elev[phase === "climb" ? 0 : 1];
    assert.ok(Math.min(from, to) >= field + 1000, `${phase} ${low}`);
  }

  // Not over flat ground, nor without any.
  const flat = { nm: [0, pick.dist], ft: [197, 384], hills: [] };
  assert.deepEqual([lows(flat), lows({ nm: [], ft: [], hills: [] })], [[], []]);
  // Of a field whose elevation isn't known the ground counts.
  const strip = { nm: [0, pick.dist], ft: [2500, 2500], hills: [] };
  const unknown = { ...pick, elev: [0, 0] };
  assert.equal(lowAt(unknown, strip, 5), null);
  // In level flight the hills say it.
  const high = {
    nm: [0, 0.5, pick.dist - 0.5, pick.dist],
    ft: [197, 9000, 9000, 384],
    hills: [],
  };
  assert.deepEqual(
    lows(high).map(({ phase }) => phase),
    ["climb", "descent"],
  );
  assert.equal(lowWords(pick, high, 1), "");
  assert.equal(lowWords(pick, high, 3), "below the hills");
  assert.equal(lowWords(pick, high, lasts(pick) / 2), "");
  assert.equal(lowWords(pick, high, lasts(pick) + 9), "");
});

test("a climb is near to hills by its height above them and its airfield", () => {
  const planned = (flight) =>
    flight.choices("altitude", {}).find((one) => one.planned);
  /**
   * How low a flight is at a minute over ground so many ft below it there:
   * that at the start is as high as the airfield, or as said.
   */
  const lowOver = (pick, minutes, clear, start = pick.elev[0]) => {
    const { nm, ft } = atMinute(pick, minutes);
    const ground = {
      nm: [0, nm, pick.dist],
      ft: [start, ft - clear, pick.elev[1]],
      hills: [],
    };
    return lowAt(pick, ground, minutes);
  };
  /** The minute of a block at which the flight is at an altitude. */
  const minuteAt = (pick, { from, to }, ft) => {
    const rises = atMinute(pick, to).ft > atMinute(pick, from).ft;
    for (let minutes = from; minutes <= to; minutes += 0.02) {
      if (atMinute(pick, minutes).ft >= ft === rises) {
        return minutes;
      }
    }
    throw new Error(`never at ${ft} ft`);
  };

  const pick = planned(vfr);
  const [climb] = blocks(pick);
  const descent = blocks(pick).at(-1);
  assert.deepEqual([climb.phase, descent.phase], ["climb", "descent"]);
  for (const [block, field] of [
    [climb, pick.elev[0]],
    [descent, pick.elev[1]],
  ]) {
    // High above the airfield less than 1,000 ft are near, and no more.
    const high = minuteAt(pick, block, field + 3000);
    assert.equal(lowOver(pick, high, 1100), null);
    assert.equal(lowOver(pick, high, 900), "near");
    assert.equal(lowOver(pick, high, 0), "near");
    assert.equal(lowOver(pick, high, -100), "under");
    // At 1,500 ft above it only less than half of that.
    const half = minuteAt(pick, block, field + 1500);
    assert.equal(lowOver(pick, half, 900), null);
    assert.equal(lowOver(pick, half, 600), "near");
    assert.equal(lowOver(pick, half, -100), "under");
  }
  // In the circuit nothing is said, whatever the ground: the descent ends
  // above it.
  const circuit = minuteAt(pick, climb, pick.elev[0] + 800);
  assert.equal(lowOver(pick, circuit, -100), null);

  // A climb from one altitude to the next has no airfield below it: however
  // high the ground at the start is, less than 1,000 ft are near.
  const steps = planned(FLIGHTS.steps);
  const step = blocks(steps).find(
    (block, i) => i > 0 && block.phase === "climb",
  );
  const between = (step.from + step.to) / 2;
  const there = atMinute(steps, between).ft;
  for (const start of [steps.elev[0], there - 1200, there - 500]) {
    assert.equal(lowOver(steps, between, 900, start), "near", String(start));
    assert.equal(lowOver(steps, between, 1100, start), null, String(start));
  }
});

test("words of the sky cost more the deeper they are in the hills", () => {
  /** 10 px for each NM and 1,000 ft: hills for 10 NM, and lower ground. */
  const frame = { sky: 0, axis: 100, span: 200, x: (px) => px };
  frame.y = (ft) => 100 - ft / 100;
  const pick = { dist: 20 };
  const shape = null;
  const inHill = hillCost(frame, pick, shape, {
    nm: [0, 10, 10.1, 20],
    ft: [5000, 5000, 1000, 1000],
    hills: [],
  });
  const at = (left, top) =>
    inHill({ left, right: left + 20, top, bottom: top + 10 });
  assert.equal(at(20, 30), 0, "above them");
  assert.equal(at(20, 45), at(20, 60) / 2, "half in them");
  assert.ok(at(20, 60) > 1, "in them");
  assert.equal(at(20, 80), at(20, 60), "deep in them");
  assert.equal(at(150, 60), 0, "beside them");
  // Without the ground there is none.
  const flat = hillCost(frame, pick, shape, { nm: [], ft: [], hills: [] });
  assert.equal(flat({ left: 0, right: 20, top: 60, bottom: 70 }), 0);
});

test("the line of 0 °C goes from edge to edge of its pieces of the way", () => {
  /** A sky from 10,000 ft down to the sea, a px for each 100 ft and NM. */
  const frame = { sky: 0, axis: 100, y: (ft) => 100 - ft / 100 };
  /** The rows of a line, by the middles of its pieces and how high it is. */
  const rows = (zero, dist = 100) =>
    zeroRows(
      frame,
      (nm) => nm,
      { nm: zero.map(([nm]) => nm), ft: zero.map(([, ft]) => ft) },
      dist,
    );
  const out = 12000;
  // All of the way, with a bend at each middle.
  assert.deepEqual(rows([[25, 7000]]), [
    [
      [0, 30],
      [25, 30],
      [100, 30],
    ],
  ]);
  assert.deepEqual(
    rows([
      [10, 7000],
      [30, 6000],
      [70, 5000],
    ]),
    [
      [
        [0, 30],
        [10, 30],
        [30, 40],
        [70, 50],
        [100, 50],
      ],
    ],
  );
  // A piece alone in the sky has its line, from where it begins to its end.
  assert.deepEqual(
    rows([
      [10, out],
      [30, out],
      [50, 7300],
      [70, null],
      [90, out],
    ]),
    [
      [
        [40, 27],
        [50, 27],
        [60, 27],
      ],
    ],
  );
  // It ends where its piece does, and begins there, not at the middles: the
  // pieces are as long as they are, here 50, 10 and 40 NM.
  assert.deepEqual(
    rows([
      [25, 7000],
      [55, out],
      [80, 5000],
    ]),
    [
      [
        [0, 30],
        [25, 30],
        [50, 30],
      ],
      [
        [60, 50],
        [80, 50],
        [100, 50],
      ],
    ],
  );
  // Rounded middles put no edge beyond the middle of the next piece.
  assert.deepEqual(
    rows([
      [10, 7000],
      [15, out],
      [60, out],
    ]),
    [
      [
        [0, 30],
        [10, 30],
        [15, 30],
      ],
    ],
  );
  assert.deepEqual(rows([]), []);
});

test("a place in the clouds or at night is told as one", () => {
  const air = {
    dark: [
      { from: 10, to: 20, deep: false },
      { from: 20, to: 40, deep: true },
    ],
    clouds: [{ from: 5, to: 9, base: 2000, top: 3000 }],
  };
  assert.deepEqual(
    [9, 10, 20, 21, 41].map((minutes) => darkWords(air, minutes)),
    ["", "in the twilight", "in the twilight", "at night", ""],
  );
  assert.deepEqual(
    [
      [4, 2500],
      [5, 2000],
      [9, 3000],
      [7, 3001],
      [7, 1999],
    ].map(([nm, ft]) => cloudWords(air, nm, ft) !== ""),
    [false, true, true, false, false],
  );
});

test("a place along the way moves with the line", () => {
  const frame = { scaleX: 6, left: 9.5 };
  const [low, high] = ["2500", "7500"].map((id) =>
    vfr.choices("altitude", {}).find((choice) => choice.id === id),
  );
  const [from, to] = [shapeOf(frame, low), shapeOf(frame, high)];
  const nm = low.dist / 2;
  const at = (shape) => alongOf(high, shape)(nm);
  assert.ok(near(at(to)[0], atDistance(high, nm).min, 0.01));
  assert.ok(near(at(to)[1], 7500, 1));
  const half = at(between(from, to, 0.5));
  assert.ok(half[1] > 2500 && half[1] < 7500, String(half));
  assert.deepEqual(at(between(from, to, 1)), at(to));
});

test("an obstacle is told only where it is higher than the ground", () => {
  const choice = {
    points: [{ nm: 0 }, { nm: 30 }],
    heights: [3000],
    reached: true,
  };
  const over = (ft, hills) =>
    leastOver(choice, { nm: [0, 10, 20, 30], ft, hills });
  const said = (ft, hills) => plain(nearGround(over(ft, hills))?.[0] ?? "");

  const ground = [100, 2400, 900, 100];
  assert.deepEqual(over(ground, []), { above: 600, isObstacle: false });
  assert.match(said(ground, []), /Only 600 ft above the highest ground /);
  const masts = [100, 2600, 900, 100];
  assert.deepEqual(over(masts, ground), { above: 400, isObstacle: true });
  assert.match(said(masts, ground), /Only 400 ft above the highest obstacle /);
  // Of those as high the ground.
  const even = [100, 2400, 2400, 100];
  const before = [100, 900, 2400, 100];
  assert.deepEqual(over(even, before), { above: 600, isObstacle: false });
  assert.deepEqual(over([100, 2400, 2400, 100], ground), {
    above: 600,
    isObstacle: false,
  });
  // A climb gets past obstacles at their height: only hills count there.
  const pick = vfr.choices("altitude", {}).find((one) => one.planned);
  const beside = { nm: [0, 5, pick.dist], ft: [197, 9000, 384] };
  assert.equal(lowAt(pick, { ...beside, hills: [] }, 3), "under");
  assert.equal(lowAt(pick, { ...beside, hills: [197, 200, 384] }, 3), null);
});

test("a long way below the hills in the descent is said, a short one not", () => {
  const scene = sceneOf(vfr, "altitude", { altitude: "7500" });
  const { pick } = scene;
  // Hills nearly up to the airfield, from so many NM before it on.
  const before = (nm) => {
    const from = pick.dist - nm;
    const to = pick.dist - 1;
    const ft = [197, 197, 9000, 9000, 384];
    return { nm: [0, from - 0.1, from, to, to + 0.1], ft, hills: [] };
  };
  const said = (dip) =>
    sentenceOf(vfr, scene, { altitude: "7500" }, null, dip).map(plain);
  const dip = dipOf(pick, before(12));
  assert.equal(dip.phase, "descent");
  assert.ok(dip.nm > 6 && dip.nm < 12, String(dip.nm));
  assert.deepEqual(said(dip), [
    `Below the hills for ${Math.round(dip.nm)} NM of the descent`,
    "Below the hills in the descent",
    "Below the hills",
  ]);
  assert.equal(dipOf(pick, before(5)), null);
  // Without the aircraft nothing is known of it.
  assert.equal(dipOf({ ...pick, path: [] }, before(12)), null);
  assert.doesNotMatch(said(null)[0], /hills/);
  // The altitude itself counts first.
  const over = { above: -300, isObstacle: false };
  const [first] = sentenceOf(vfr, scene, {}, over, dip);
  assert.match(plain(first), /^300 ft below the highest ground/);
});

test("the ground below a route of any length is looked at", () => {
  const count = 300_000;
  const nm = Array.from({ length: count }, (_, i) => i / 1000);
  const ft = nm.map(() => 100);
  ft[count / 2] = 900;
  const choice = {
    points: [{ nm: 0 }, { nm: 300 }],
    heights: [2000],
    reached: true,
  };
  assert.equal(aboveGround(choice, { nm, ft, hills: [] }), 1100);
});
