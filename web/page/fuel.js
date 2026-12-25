/**
 * The fuel's card: what is used, what is left, and for how long.
 */

/** @import { Fuel, Plan } from "../planner.d.ts" */
/** @import { Child } from "./dom.js" */

import { pointText } from "../draw/words.js";
import { h } from "./dom.js";
import { gauge, key, mark, row } from "./gauge.js";
import { dot } from "./parts.js";
import { clock, distance, fuel as fuelText, tenth } from "./text.js";

/**
 * @param {Plan} plan
 * @param {Fuel} fuel
 * @param {string} craft what to call the aircraft
 * @param {string} change what to do where it is short, "" where that is said
 * @param {boolean} inHours whether the flight's times are, see isInHours
 */
export const fuelCard = (plan, fuel, craft, change, inHours) =>
  h(
    "section",
    { class: "card oil" },
    h("h2", null, "Fuel"),
    bar(fuel),
    h("ul", { class: "rows three" }, rows(fuel)),
    fuel.empty && emptyLine(plan, fuel, fuel.empty, inHours),
    fuel.left < 0 && change && h("p", { class: "fine" }, change),
    h("p", { class: "fine" }, tanksWords(fuel, craft)),
  );

/** @param {Fuel} fuel */
function bar(fuel) {
  const { unit, usable, taxi, trip, left } = fuel;
  if (left < 0) {
    return gauge({
      label: `${fuelText(-left, unit)} short`,
      class: "bare",
      whole: taxi + trip,
      parts: [
        { class: "used", size: usable - taxi },
        { class: "lack", size: -left },
        { class: "taxi", size: Math.min(usable, taxi) },
      ],
    });
  }
  const marks = hours(fuel);
  return gauge({
    label: `${tenth(left)} of ${fuelText(usable, unit)} left at landing`,
    class: marks.length > 0 ? "" : "bare",
    whole: usable,
    parts: [
      { class: "rest", size: left },
      { class: "used", size: trip },
      { class: "taxi", size: taxi },
    ],
    marks,
  });
}

/** How far apart two marks are at least, of the bar's width. */
const APART = 0.13;

/**
 * Marks of whole hours in cruise on what is left, not more than have room.
 *
 * @param {Fuel} fuel
 */
function hours({ usable, left, burn }) {
  const step = [1, 2, 3, 4, 6, 12].find(
    (every) => (every * burn) / usable >= APART,
  );
  const marks = [];
  if (step) {
    for (let hour = step; hour * burn < left; hour += step) {
      marks.push(mark(hour * burn, usable, null, `${hour} h`));
    }
  }
  return marks;
}

/** @param {Fuel} fuel */
function rows(fuel) {
  const { unit, usable, taxi, trip, left, other } = fuel;
  const inTenths = (/** @type {number} */ value) => Math.round(value * 10) / 10;
  const inOther = (/** @type {number} */ value) =>
    inTenths(value * fuel.otherPerUnit);
  // They add up as the figures beside them do: what is in the tanks stays
  // the same with every pick, so the trip is what the others make.
  const [start, taxied, rest] = [usable, taxi, left].map(inOther);
  const used = inTenths(start - taxied - rest);
  const beside = (/** @type {number} */ value) => fuelText(value, other);
  /** @type {(name: string, words: string, figures: number[]) => Child} */
  const less = (name, words, [value, others]) =>
    row(
      [key(name), words],
      ["−" + fuelText(value, unit), "−" + beside(others)],
    );
  return [
    row("At start", [fuelText(usable, unit), beside(start)]),
    taxi > 0 && less("taxi", "Taxi", [taxi, taxied]),
    less("used", "Trip", [trip, used]),
    left < 0
      ? row(
          [key("lack"), "Short"],
          [fuelText(-left, unit), beside(-rest)],
          "sum",
        )
      : row(
          [key("rest"), "At landing"],
          [fuelText(left, unit), beside(rest)],
          "sum",
        ),
  ];
}

/**
 * Where the tanks are empty.
 *
 * @param {Plan} plan
 * @param {Fuel} fuel
 * @param {NonNullable<Fuel["empty"]>} empty
 * @param {boolean} inHours
 */
const emptyLine = ({ points }, { usable, taxi }, { min, toGo }, inHours) =>
  h(
    "p",
    { class: "fine look" },
    dot(),
    usable <= taxi
      ? "Empty at the takeoff."
      : `Empty after ${clock(min, inHours)}, ${distance(toGo)} before ` +
          `${pointText(points[points.length - 1])}.`,
  );

/**
 * What is in the tanks, and what of it nobody can use.
 *
 * @param {Fuel} fuel
 * @param {string} craft
 * @returns {Child}
 */
function tanksWords({ unit, tanks, unusable, from }, craft) {
  const whose = {
    route: "",
    usual: craft ? `${craft}'s usual fuel in SkyDemon. ` : "",
    full: "Counted with full tanks. ",
  }[from];
  return [
    whose,
    `${fuelText(tanks, unit)} in the tanks`,
    unusable > 0 && tanks > 0
      ? `, ${tanks > unusable ? fuelText(unusable, unit) : "all"} of it unusable.`
      : ".",
  ];
}
