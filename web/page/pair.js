/**
 * Two of the pilot's aircraft beside each other, at one altitude and at
 * powers that go together: what each does, and by how much the second one
 * differs.
 */

/** @import { AircraftPage, AircraftPair, Lack, PairRow, PairSide, PowerFigures, PowerGap, Value } from "../planner.d.ts" */
/** @import { Child } from "./dom.js" */
/** @import { Stepped } from "./performance.js" */
/** @import { App, Look } from "./types.d.ts" */

import { NOT_FILLED_IN } from "./cells.js";
import { fill, h } from "./dom.js";
import { classes, dot, goes, link, nb } from "./parts.js";
import {
  BLOCKS,
  NEAREST,
  STILL,
  beyond,
  block,
  changeNames,
  dash,
  endsOf,
  flatWords,
  fullWords,
  gapWords,
  highestOf,
  isLong,
  levelStepper,
  notEnough,
  powerName,
  powerOf,
  steady,
  stepper,
  toLookAt,
  tooHeavy,
  tooHigh,
} from "./performance.js";
import { flightOf } from "./picks.js";
import { clock, feet, signed, valueText } from "./text.js";

/** How high the higher block is, px. */
const HIGHEST = 28;

/** @type {Record<PairRow["what"], (altitude: string) => string>} */
const NAMES = {
  airspeed: () => "True airspeed",
  burn: () => "Burn",
  hundred: () => "100 NM take",
  full: () => "Full tanks last",
  climb: (altitude) => changeNames(altitude).climb,
  descent: (altitude) => changeNames(altitude).descent,
  ceiling: () => "Ceiling",
  "usable-fuel": () => "Usable fuel",
  payload: () => "Payload with full tanks, pilot included",
  "empty-weight": () => "Empty weight",
  "maximum-weight": () => "Maximum weight",
};

/** Those that follow neither the altitude nor the power, below a head. */
const FIXED = ["usable-fuel", "payload", "empty-weight", "maximum-weight"];

/**
 * Both, see Stepped.
 *
 * @param {App} app
 * @param {Look} look
 * @param {() => void} step
 * @returns {Stepped}
 */
export function pairPart(app, look, step) {
  const level = levelStepper(look, step);
  const power = stepper("power", "Power", ["Less", "More"]);
  const steps = h("div", null, level.element);
  const body = h("div");
  return {
    element: h(
      "section",
      { class: "cmp duo" },
      h("div", { class: "ph" }, h("h2", null, "Performance"), steps),
      body,
    ),
    show(page) {
      const { performance, pair } = page;
      if (!performance || !pair) {
        return;
      }
      const { powers } = performance;
      level.show(performance);
      steps.className = classes("dials", isLong(powers) && "stacked");
      if (powers.length > 1) {
        const to = (/** @type {string | null} */ name) =>
          name === null
            ? null
            : () => {
                look.power = name;
                step();
              };
        steps.append(power.element);
        power.show(
          powers.map(({ name }) => powerName(name)),
          powerName(pair.power ?? ""),
          powerOf(performance, pair.power),
          to(pair.lowerPower),
          to(pair.higherPower),
        );
      }
      fill(body, content(app, page, pair, look, step));
    },
  };
}

/**
 * One of the two.
 *
 * @typedef {object} Side
 * @property {"first" | "second"} of
 * @property {string} name what it is called
 * @property {Lack[]} lacks
 * @property {PowerFigures[]} powers all it has
 * @property {PowerFigures | null} power the one compared
 * @property {PowerGap[]} gaps
 * @property {number[]} levelsFt the altitudes it gets to
 * @property {number | null} payload with full tanks, below 0 for too heavy
 * @property {number | null} mostFt the highest it climbs to, null where that
 *   isn't below the altitude
 */

/**
 * @param {AircraftPage} page
 * @param {AircraftPair} pair
 * @returns {Side[]}
 */
function sidesOf({ skydemon, performance }, pair) {
  const { rows, above, second } = pair;
  const { powers = [], gaps = [], lacks = [] } = performance ?? {};
  const numberOf = (
    /** @type {PairRow["what"]} */ wanted,
    /** @type {"first" | "second"} */ of,
  ) => rows.find(({ what }) => what === wanted)?.[of].values[0]?.number ?? null;
  const side = (/** @type {"first" | "second"} */ of) => ({
    of,
    levelsFt: (performance?.levelsFt ?? []).filter(
      (ft, i) => i === 0 || ft <= (numberOf("ceiling", of) ?? ft),
    ),
    payload: numberOf("payload", of),
    mostFt: above.find((one) => one.of === of)?.mostFt ?? null,
  });
  const named = (
    /** @type {PowerFigures[]} */ all,
    /** @type {string | null} */ wanted,
  ) => all.find(({ name }) => name === wanted) ?? null;
  return [
    {
      ...side("first"),
      name: skydemon?.registration || skydemon?.name || "The first one",
      ...{ lacks, powers, gaps, power: named(powers, pair.power) },
    },
    {
      ...side("second"),
      name: second.registration || second.name || "The second one",
      lacks: pair.secondLacks,
      powers: pair.secondPowers,
      gaps: pair.secondGaps,
      power: named(pair.secondPowers, pair.secondPower),
    },
  ];
}

/**
 * What stands below the buttons. What a step changes of it keeps its room,
 * and the sentences are of all altitudes and powers.
 *
 * @param {App} app
 * @param {AircraftPage} page
 * @param {AircraftPair} pair
 * @param {Look} look
 * @param {() => void} step
 * @returns {Child}
 */
function content(app, page, pair, look, step) {
  const { performance, skydemon } = page;
  if (!performance) {
    return null;
  }
  const { rows, second, reachableFt } = pair;
  const { levelFt, levelsFt } = performance;
  const sides = sidesOf(page, pair);
  const both = sides.every(({ power }) => power !== null);
  const hasBlocks = both && performance.unit === pair.secondUnit;
  const row = (/** @type {PairRow} */ of) =>
    pairRow(of, {
      sides,
      levelFt,
      highestFt: highestOf(levelsFt),
      blocks: hasBlocks && of.what === "hundred" ? blocksOf(rows) : [],
      reach:
        reachableFt !== null &&
        link("reachable", `Compare at ${feet(reachableFt)}`, () => {
          look.levelFt = reachableFt;
          step();
        }),
    });
  const fixed = rows.filter(({ what }) => FIXED.includes(what));
  const fuel = rows.find(({ what }) => what === "usable-fuel");
  const flight = flightOf(app.state.list, app.state.flight);
  return [
    h(
      "div",
      { class: "r hd" },
      h("div", { class: "k" }),
      [skydemon, second].map(
        (one) =>
          one &&
          h(
            "div",
            null,
            h("h3", null, nb(one.registration || one.name)),
            one.registration && h("div", { class: "sub" }, one.name),
          ),
      ),
    ),
    tooHigh(performance, "flight", "the ceiling of both"),
    rows.filter((one) => !fixed.includes(one)).map(row),
    sides.map(climbWords),
    // Else its airspeed says so.
    sides.map(
      ({ name, power, mostFt }) =>
        !power &&
        mostFt !== null &&
        toLookAt(nb(name), ` climbs to ${feet(mostFt)} at most.`),
    ),
    sides.map(({ name, gaps }) => gapWords(gaps, nb(name))),
    h(
      "p",
      { class: "fine" },
      hasBlocks && `${BLOCKS} `,
      fullTanks(
        sides.filter(({ of, power }) => power && fuel?.[of].values.length),
      ),
      sides.map(({ name, powers }) => flatWords(powers, nb(name))),
      sides.some(({ powers, levelsFt: own }) =>
        powers.some((one) => endsOf(one, own).length > 0),
      ) && NEAREST,
    ),
    fixed.length > 0 && [
      h("h2", { class: "next" }, "Fuel and weight"),
      fixed.map(row),
    ],
    both &&
      flight?.questions.includes("aircraft") &&
      h(
        "p",
        { class: "more" },
        goes("fly-both", "Fly one route with both, on Plan", () => {
          app.flightState(flight.id).question = "aircraft";
          app.go("plan", { flight: flight.id });
        }),
      ),
  ];
}

/**
 * What full tanks of them last for, told once where it is the same of both.
 *
 * @param {Side[]} sides those that have a figure of it
 * @returns {Child}
 */
function fullTanks(sides) {
  const [one, other = one] = sides;
  if (!one) {
    return null;
  }
  if (fullWords(one.lacks) === fullWords(other.lacks)) {
    return `Full tanks: ${fullWords(one.lacks, STILL)}. `;
  }
  return [
    `Full tanks: ${STILL}. `,
    sides.map(({ name, lacks }) => [nb(name), `'s ${fullWords(lacks)}. `]),
  ];
}

/**
 * What a climb is counted with that nobody filled in: beside another one it
 * looks better, or worse, than it is.
 *
 * @param {Side} side
 */
function climbWords({ name, lacks }) {
  if (lacks.includes("ceiling")) {
    return toLookAt(
      nb(name),
      " has no ceiling in SkyDemon, so its climb rate at sea level is",
      " counted all the way up. The climb takes longer.",
    );
  }
  return (
    lacks.includes("ceiling-rate") &&
    toLookAt(
      nb(name),
      " has no climb rate at its ceiling in SkyDemon, so it is counted down",
      " to 0 there.",
    )
  );
}

/**
 * How long and how high the blocks of both are, as shares of the longer and
 * the higher one, null where one alone has them.
 *
 * @param {PairRow[]} rows
 * @returns {([number, number] | null)[]}
 */
function blocksOf(rows) {
  const sides = (/** @type {PairRow["what"]} */ what) => {
    const row = rows.find((one) => one.what === what);
    return row ? [row.first.values[0], row.second.values[0]] : [];
  };
  const [minutes, burns] = [sides("hundred"), sides("burn")];
  if ([...minutes, ...burns].filter((value) => value?.number).length < 4) {
    return [null, null];
  }
  const shares = (/** @type {Value[]} */ [a, b]) => {
    const most = Math.max(a.number ?? 0, b.number ?? 0);
    return [(a.number ?? 0) / most, (b.number ?? 0) / most];
  };
  const [long, high] = [shares(minutes), shares(burns)];
  return [
    [long[0], high[0]],
    [long[1], high[1]],
  ];
}

/**
 * A value of a row, e.g. "115 kt". What 100 NM take is in minutes from an
 * hour on, too, as of one aircraft alone.
 *
 * @param {PairRow["what"]} what
 * @param {Value} value
 */
const textOf = (what, value) =>
  what === "hundred" && value.unit === "min"
    ? clock(value.number ?? 0, false)
    : valueText(value);

/**
 * @param {PairRow} row
 * @param {object} at
 * @param {Side[]} at.sides
 * @param {number} at.levelFt
 * @param {number} at.highestFt that there is
 * @param {([number, number] | null)[]} at.blocks below the values, null for
 *   the room of one, empty for a row without
 * @param {Child} at.reach the way to an altitude both get to
 */
function pairRow(row, { sides, levelFt, highestFt, blocks, reach }) {
  const { what, second, differences } = row;
  const by = differences.map((difference, i) =>
    difference === null
      ? ""
      : signed(difference, (number) =>
          textOf(what, { number, unit: second.values[i].unit, text: "" }),
        ),
  );
  const name = NAMES[what];
  return h(
    "div",
    { class: "r" },
    h(
      "div",
      { class: "k" },
      steady(name(feet(levelFt)), [name(feet(highestFt))]),
    ),
    sides.map((side, i) => {
      const itsBy = side.of === "second" ? by : [];
      return h(
        "div",
        { class: "cv" },
        // Whose it is, else said by its column.
        h("span", { class: "sr" }, `${side.name}: `),
        what === "airspeed" && side.power
          ? airspeed(row[side.of], side, levelFt, highestFt, itsBy, reach)
          : figures(what, row[side.of], itsBy),
        i in blocks &&
          h(
            "div",
            { class: "bx" },
            blocks[i] && block(blocks[i][0], blocks[i][1], HIGHEST),
          ),
      );
    }),
    // A PC has a column for it, and only there it is, see .by in aircraft.css.
    h(
      "div",
      { class: "wd" },
      by.map((words, i) => line(i, words || "\u00a0")),
    ),
    what === "full" &&
      sides.map((side) => tooHeavy(side.payload, nb(side.name))),
  );
}

/**
 * The airspeed of a side, with the name of its power, and from or up to where
 * SkyDemon has that if the altitude is beyond it. Above its ceiling it is
 * that, and the way to an altitude it gets to.
 *
 * @param {PairSide} values
 * @param {Side} side
 * @param {number} levelFt
 * @param {number} highestFt
 * @param {string[]} by
 * @param {Child} reach
 */
function airspeed({ values }, side, levelFt, highestFt, by, reach) {
  const { powers, power, levelsFt, mostFt } = side;
  const of = (
    /** @type {PowerFigures} */ { name },
    /** @type {string} */ figure,
    /** @type {string | undefined} */ end,
  ) => [
    line(0, figure, by[0]),
    name && line(1, powerName(name)),
    end && line(2, [dot(), end]),
  ];
  const above = (/** @type {number} */ ft, /** @type {Child} */ way) => [
    // On the line of the other one's figure.
    line(0, h("small", null, dot(), `climbs to ${feet(ft)}`)),
    way && line(1, way),
  ];
  return steady(
    mostFt !== null
      ? above(mostFt, reach)
      : power && of(power, valueText(values[0]), beyond(power, levelFt)),
    [
      ...powers.map((one) => of(one, "–", endsOf(one, levelsFt)[0])),
      highestOf(levelsFt) < highestFt &&
        above(highestFt, `Compare at ${feet(highestFt)}`),
    ],
  );
}

/**
 * The figures of a side, the first in large, and why there are none.
 *
 * @param {PairRow["what"]} what
 * @param {PairSide} side
 * @param {string[]} by what each value differs by
 */
function figures(what, { values, why }, by) {
  const [first, ...rest] = values;
  if (!first) {
    return [
      line(0, missing(why)),
      why === "not-enough" && line(1, notEnough()),
      // As high as with its figures.
      why === "above-ceiling" && line(1, "\u00a0"),
    ];
  }
  const isNone = what === "payload" && (first.number ?? 0) < 0;
  return [
    line(0, isNone ? "none" : textOf(what, first), by[0]),
    isNone && line(1, [dot("red"), `${valueText(positive(first))} too heavy`]),
    rest.map((value, i) => line(i + 1, valueText(value), by[i + 1])),
  ];
}

/** @param {Value} value below 0 */
const positive = (value) => ({ ...value, number: -(value.number ?? 0) });

/**
 * A figure, the first of them in large, and what it differs by.
 *
 * @param {number} i
 * @param {Child} value
 * @param {string} [by]
 */
const line = (i, value, by) =>
  h(
    "div",
    { class: i === 0 ? "ln" : "ln less" },
    h("span", null, value),
    by && h("span", { class: "by" }, by),
  );

/** @param {PairSide["why"]} why */
function missing(why) {
  switch (why) {
    case "not-filled-in":
      return h("span", { class: "none" }, NOT_FILLED_IN);
    case "above-ceiling":
      return dash("above its ceiling");
    case "not-enough":
      return dash();
    default:
      return dash("not known");
  }
}
