/**
 * The three answers a pilot looks for first: how long, how much fuel is
 * left, how heavy.
 */

/** @import { Choice, FuelUnit } from "../planner.d.ts" */
/** @import { App } from "./types.d.ts" */
/** @import { Child } from "./dom.js" */

import { belowMinimum, isBlown, isLittle, whyTooHigh } from "../draw/scene.js";
import { HOUR, plain } from "../draw/words.js";
import { balanceLine } from "./balance.js";
import { h } from "./dom.js";
import { dot, heard, roomy, tick } from "./parts.js";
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
 * @param {boolean} inHours whether the flight's times are, see isInHours
 * @returns {Child}
 */
function timeFigure(minutes, inHours) {
  if (!inHours) {
    return figure(minutes, "min");
  }
  return [
    Math.floor(minutes / HOUR),
    h("small", null, " h "),
    String(minutes % HOUR).padStart(2, "0"),
    h("small", { class: "mins" }, " min"),
  ];
}

/** What stands below the time of a flight that is as SkyDemon has it. */
export const PLANNED = "as planned";

/** What stands for a figure that nobody knows. */
const UNKNOWN = "not known";
/** And for the time of a flight that gets nowhere. */
const NONE = "none";

/**
 * The figures, and what each means: against the plan, for how long and
 * against the minimum with the reserves, and against the maximum, with the
 * balance below that.
 *
 * @param {App} app
 * @param {Choice} flown
 * @param {number | null} planned the minutes as planned, null where that
 *   is this very flight
 * @param {FuelUnit} unit
 * @param {Child} basis what stands below the time of that flight, e.g. "as
 *   planned"
 * @param {boolean} inHours as of timeFigure
 * @param {Child} minimum see minimumLine
 * @param {Child} cost see costLine in cost.js
 */
export function answers(
  app,
  flown,
  planned,
  unit,
  basis,
  inHours,
  minimum,
  cost,
) {
  const { big } = app.room;
  const isOver = (flown.takeoffKg ?? 0) > (flown.maxKg ?? Infinity);
  const isOut = flown.balance === "outside" || flown.balance === "tanks";
  const balance = balanceLine(app, flown);
  const mass = answer(
    "Takeoff weight",
    weightFigure(flown),
    // The tiles below the numbers have the rest, but on a big screen.
    big || isOver || !isOut ? weightWords(app, flown) : undefined,
    { last: (big || (isOut && !isOver)) && balance },
  );
  if (isBlown(flown)) {
    const why = [dot("red"), plain(whyTooHigh(flown))];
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
  const time =
    planned === null ? basis : againstPlan(app, flown.minutes, planned);
  // That it is as planned says nothing: what it costs has its line then.
  const isPlain = !big && time === PLANNED && cost;
  const isBelow = (flown.left ?? 0) >= 0 && belowMinimum(flown) > 0;
  return [
    answer(
      "Time",
      timeFigure(flown.minutes, inHours),
      isPlain ? undefined : time,
      { last: (big || isPlain) && cost },
    ),
    answer(
      "Left at landing",
      leftFigure(flown, unit),
      big || !isBelow ? leftWords(app, flown, unit) : undefined,
      { last: (big || isBelow) && minimum },
    ),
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
 * How long what is left lasts, marked where that is little, but for one that
 * minimumLine marks, or, where nobody knows what is in the tanks, what the
 * flight burns.
 *
 * @param {App} app
 * @param {Choice} flown
 * @param {FuelUnit} unit
 * @returns {Child}
 */
function leftWords({ room }, flown, unit) {
  const { left, leftMin, trip } = flown;
  if (left === null) {
    return `burns ${fuel(trip ?? 0, unit)}`;
  }
  if (left < 0) {
    const short = shortOf({ left }, unit);
    // The longest unit has no room, and stands right above it.
    return [
      dot("red"),
      room.big || fuelUnit(unit).length <= 3
        ? short
        : heard(`${tenth(-left)} short`, short),
    ];
  }
  const lasts = `for ${clock(leftMin ?? 0, true)}`;
  return isLittle(flown)
    ? [belowMinimum(flown) === 0 && dot(), "only ", lasts]
    : lasts;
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
  const than = room.big ? "the maximum" : ["max", roomy("imum", ".")];
  // The narrowest have no room for the unit, which stands right above it.
  const by = room.big
    ? weight(Math.abs(over))
    : [
        number(Math.abs(over)),
        h("span", { class: "kg" }, "\u00a0kg"),
        h("span", { class: "sr unit" }, "\u00a0kg"),
      ];
  if (over > 0) {
    return [dot("red"), by, " over ", than];
  }
  // A small screen has its tiles for that.
  return over === 0 ? ["at ", than] : [room.big && tick(), by, " below ", than];
}
