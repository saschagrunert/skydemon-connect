/**
 * The three answers a pilot looks for first: how long, how much fuel is
 * left, how heavy. On the plan page as on the start page's example.
 */

/** @import { Choice, FuelUnit } from "../planner.d.ts" */
/** @import { App } from "./types.d.ts" */
/** @import { Child } from "./dom.js" */

import { isBlown, isLittle, whyTooHigh } from "../draw/scene.js";
import { IN_HOURS, plain } from "../draw/words.js";
import { balanceLine } from "./balance.js";
import { h } from "./dom.js";
import { dot } from "./parts.js";
import {
  clock,
  fuel,
  fuelUnit,
  number,
  shortOf,
  signed,
  tenth,
  weight,
} from "./text.js";

/**
 * An answer: its name, the figure, and what it means below it.
 *
 * @param {string} label
 * @param {Child} figure
 * @param {Child} [more]
 * @param {{ of?: string, last?: Child }} [rest] the class of that, and a
 *   second line below it, as it is
 */
const answer = (label, figure, more, { of = "s", last } = {}) =>
  h(
    "div",
    { class: "num" },
    h("span", { class: "l" }, label),
    h("span", { class: "v" }, figure),
    more === undefined ? null : h("span", { class: of }, more),
    last,
  );

/**
 * A figure with its unit, set smaller.
 *
 * @param {string | number} value
 * @param {string} unit
 * @returns {Child}
 */
const figure = (value, unit) => [value, h("small", null, ` ${unit}`)];

/**
 * How long, e.g. "41 min" or "2 h 27 min", on a phone "2 h 27", as on the
 * drawing's clock: its column has no room for more.
 *
 * @param {number} minutes
 * @returns {Child}
 */
function timeFigure(minutes) {
  if (minutes < IN_HOURS) {
    return figure(minutes, "min");
  }
  return [
    Math.floor(minutes / 60),
    h("small", null, " h "),
    String(minutes % 60).padStart(2, "0"),
    h("small", { class: "mins" }, " min"),
  ];
}

/** What stands for a figure that nobody knows. */
const UNKNOWN = "not known";
/** And for the time of a flight that gets nowhere. */
const NONE = "none";

/**
 * The figures alone.
 *
 * @param {Choice} flown
 * @param {FuelUnit} unit
 */
export const figures = (flown, unit) => [
  answer("Time", timeFigure(flown.minutes ?? 0)),
  answer("Left at landing", leftFigure(flown, unit)),
  answer("Takeoff weight", weightFigure(flown)),
];

/**
 * The figures, and what each means: against the plan, for how long, and
 * against the maximum, with the balance below that.
 *
 * @param {App} app
 * @param {Choice} flown
 * @param {number | null} planned the minutes as planned, null where that
 *   is this very flight
 * @param {FuelUnit} unit
 * @param {Child} basis what stands below the time of that flight, e.g. "as
 *   planned"
 */
export function answers(app, flown, planned, unit, basis) {
  const mass = answer(
    "Takeoff weight",
    weightFigure(flown),
    weightWords(app, flown),
    { last: balanceLine(app, flown) },
  );
  if (isBlown(flown)) {
    const why = [dot(), plain(whyTooHigh(flown))];
    return [
      // On a line: there is nothing below the next figure.
      answer("Time", h("i", null, NONE), why, { of: "s whole" }),
      answer("Left at landing", h("i", null, UNKNOWN)),
      mass,
    ];
  }
  if (flown.minutes === null) {
    return ["Time", "Left at landing", "Takeoff weight"].map((label) =>
      answer(label, h("i", null, UNKNOWN)),
    );
  }
  return [
    answer(
      "Time",
      timeFigure(flown.minutes),
      planned === null ? basis : againstPlan(app, flown.minutes, planned),
    ),
    answer("Left at landing", leftFigure(flown, unit), leftWords(flown, unit)),
    mass,
  ];
}

/**
 * @param {Choice} flown
 * @param {FuelUnit} unit
 */
const leftFigure = ({ left }, unit) =>
  left === null
    ? h("i", null, UNKNOWN)
    : figure(left > 0 ? tenth(left) : 0, fuelUnit(unit));

/** @param {Choice} flown */
const weightFigure = ({ takeoffKg }) =>
  takeoffKg === null ? h("i", null, UNKNOWN) : figure(number(takeoffKg), "kg");

/**
 * @param {App} app
 * @param {number} minutes
 * @param {number} planned
 */
function againstPlan({ room }, minutes, planned) {
  if (minutes === planned) {
    return room.big ? "the same time" : "same time";
  }
  return `${signed(minutes - planned)} min`;
}

/**
 * How long what is left lasts, marked where that is less than any reserve,
 * or, where nobody knows what is in the tanks, what the flight burns.
 *
 * @param {Choice} flown
 * @param {FuelUnit} unit
 * @returns {Child}
 */
function leftWords({ left, leftMin, trip }, unit) {
  if (left === null) {
    return `burns ${fuel(trip ?? 0, unit)}`;
  }
  if (left < 0) {
    return [dot(), shortOf({ left }, unit)];
  }
  const lasts = `for ${clock(leftMin ?? 0)}`;
  return isLittle({ left, leftMin }) ? [dot(), "only ", lasts] : lasts;
}

/**
 * @param {App} app
 * @param {Choice} flown
 * @returns {Child}
 */
function weightWords({ room }, { takeoffKg, maxKg }) {
  if (takeoffKg === null) {
    return "not in SkyDemon";
  }
  if (maxKg === null) {
    return "no maximum known";
  }
  const over = takeoffKg - maxKg;
  const than = room.big
    ? "the maximum"
    : [
        "max",
        h("span", { class: "mx" }, "imum"),
        h("span", { class: "mn" }, "."),
      ];
  if (over > 0) {
    return [dot(), weight(over), " over ", than];
  }
  return over === 0 ? ["at ", than] : [weight(-over), " below ", than];
}
