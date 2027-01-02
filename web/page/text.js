/**
 * Figures, units and times in the page's words. Those of the drawing are
 * the same, so they are its own, see draw/words.js.
 */

/** @import { BurnUnit, FuelUnit, PerFuelUnit, Plan, Value } from "../planner.d.ts" */

import {
  MINUS,
  altitudeText,
  clock,
  fuelTail,
  miles,
  number,
  shortClock,
} from "../draw/words.js";

export { altitudeText, clock, miles, number, shortClock };

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/**
 * A figure and its unit, for the page to set them apart.
 *
 * @typedef {{ figure: string, unit: string }} Measure
 */

/**
 * The name of a unit of fuel, e.g. "L" or "gal".
 *
 * @param {FuelUnit} unit
 */
export const fuelUnit = (unit) => fuelTail(unit).trim();

/**
 * A number to a tenth, e.g. "1,204.5".
 *
 * @param {number} value
 */
export const tenth = (value) =>
  value.toLocaleString("en-US", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });

/**
 * Fuel, e.g. "57.9 L", its unit kept on the line.
 *
 * @param {number} value
 * @param {FuelUnit} unit
 */
export const fuel = (value, unit) => `${tenth(value)}\u00a0${fuelUnit(unit)}`;

/**
 * A weight, e.g. "1,057 kg".
 *
 * @param {number} kg
 */
export const weight = (kg) => `${number(kg)}\u00a0kg`;

/**
 * An altitude within the page's text, e.g. "4,500 ft", its unit kept on the
 * line.
 *
 * @param {number} ft
 */
export const feet = (ft) => `${number(ft)}\u00a0ft`;

/**
 * A distance within the page's text, e.g. "74 NM".
 *
 * @param {number} nm
 */
export const distance = (nm) => `${miles(nm)}\u00a0NM`;

/**
 * A difference with its sign, e.g. "+1" or "−0.5".
 *
 * @param {number} value
 * @param {(value: number) => string} [text] how the number is written
 */
export function signed(value, text = number) {
  const size = text(Math.abs(value));
  if (value === 0) {
    return "±" + size;
  }
  return (value > 0 ? "+" : MINUS) + size;
}

/**
 * A time of day, e.g. "13:42Z".
 *
 * @param {number} ms
 */
export function zulu(ms) {
  const at = new Date(ms);
  return `${two(at.getUTCHours())}:${two(at.getUTCMinutes())}Z`;
}

/**
 * How many days a time is after today, in UTC: -1 for yesterday.
 *
 * @param {number} ms
 * @param {number} now
 */
export const daysAhead = (ms, now) =>
  Math.floor(ms / DAY) - Math.floor(now / DAY);

/**
 * A time of a day, which it names where that isn't today: "Sat 14:00Z"
 * within the next days, else "20 Jun, 14:00Z", as a route planned long ago
 * still has the time of then.
 *
 * @param {number} ms
 * @param {number} now
 */
export function zuluOfDay(ms, now) {
  const days = daysAhead(ms, now);
  if (days === 0) {
    return zulu(ms);
  }
  if (days > 0 && days < 7) {
    return `${WEEKDAYS[new Date(ms).getUTCDay()]}\u00a0${zulu(ms)}`;
  }
  const day = new Date(ms).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
    ...(Math.abs(ms - now) > 300 * DAY ? { year: "numeric" } : {}),
  });
  return `${day.replaceAll(" ", "\u00a0")}, ${zulu(ms)}`;
}

/**
 * The time of day a flight lands, behind that of its takeoff, see zuluOfDay:
 * with its day only where one would take it for another. isNext is that it is
 * the day after, and nothing says so.
 *
 * @param {number} ms
 * @param {number} from when it took off
 * @param {number} now
 */
export function zuluAfter(ms, from, now) {
  const days = daysAhead(ms, from);
  const isPlain = days === 0 || (daysAhead(from, now) === 0 && ms - from < DAY);
  const words = isPlain ? zulu(ms) : zuluOfDay(ms, now);
  return { words, isNext: days === 1 && words === zulu(ms) };
}

/**
 * A day with its year, e.g. "20 Jun 2026".
 *
 * @param {number} ms
 */
export const dateOf = (ms) =>
  new Date(ms)
    .toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    })
    .replaceAll(" ", "\u00a0");

/**
 * A day within the next week, e.g. "Sat 20 Jun".
 *
 * @param {number} ms
 */
export const dayOf = (ms) =>
  [
    WEEKDAYS[new Date(ms).getUTCDay()],
    new Date(ms).toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
      timeZone: "UTC",
    }),
  ]
    .join(" ")
    .replaceAll(" ", "\u00a0");

/**
 * How old something is, e.g. "12 minutes old".
 *
 * @param {number} ms when it was made
 * @param {number} now
 */
export function age(ms, now) {
  const past = Math.max(0, now - ms);
  const [size, name] =
    past < HOUR
      ? [MINUTE, "minute"]
      : past < 2 * DAY
        ? [HOUR, "hour"]
        : [DAY, "day"];
  return `${counted(Math.max(1, Math.floor(past / size)), name)} old`;
}

/**
 * A number of things, e.g. "3 routes" or "1 route".
 *
 * @param {number} count
 * @param {string} name of one
 */
export const counted = (count, name) =>
  `${number(count)} ${name}${count === 1 ? "" : "s"}`;

/**
 * Names in a sentence, e.g. "A, B and C".
 *
 * @param {string[]} names
 */
export function listed(names) {
  if (names.length < 2) {
    return names.join("");
  }
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/**
 * What else is known of a failure, behind the sentence that tells of it:
 * for whoever helps the pilot with it.
 *
 * @param {string} detail
 */
export const inBrackets = (detail) => (detail ? ` (${detail})` : "");

/** How many characters of a name a button has room for. */
const SHORT = 24;

/**
 * Whether a name fits into a button: a pilot's own may be any length.
 *
 * @param {string} name
 */
export const isShort = (name) => name.length <= SHORT;

/**
 * A name cut to what fits into a button.
 *
 * @param {string} name
 */
export const cut = (name) =>
  isShort(name) ? name : name.slice(0, SHORT - 1).trimEnd() + "…";

/**
 * A value of the Go part's as a figure and its unit, see Value.
 *
 * @param {Value} value
 * @returns {Measure}
 */
export function measure({ number: amount, unit, text }) {
  if (amount === null) {
    return { figure: text, unit: "" };
  }
  switch (unit) {
    case "min":
      return { figure: clock(amount, true), unit: "" };
    case "kt":
    case "ft":
    case "NM":
      return { figure: number(amount), unit };
    case "":
      return { figure: number(amount), unit: "" };
    case "NM/L":
    case "NM/USG":
    case "NM/IG":
    case "NM/kg":
    case "NM/lb":
      return milesPerFuel(amount, unit);
    default:
      return amountOfFuel(amount, unit);
  }
}

/**
 * How far the aircraft gets with a unit of fuel: a hundredth where a tenth
 * says little, see PowerFigures.perUnit.
 *
 * @param {number} amount
 * @param {PerFuelUnit} unit
 */
function milesPerFuel(amount, unit) {
  const [miles, of] = /** @type {[string, FuelUnit]} */ (unit.split("/"));
  return {
    figure: amount < 2 ? amount.toFixed(2) : tenth(amount),
    unit: `${miles}/${fuelUnit(of)}`,
  };
}

/**
 * Fuel, a burn, or a weight, which has no unit of its own: whole where it
 * is, as weights are, else to a tenth.
 *
 * @param {number} amount
 * @param {FuelUnit | BurnUnit} unit
 */
function amountOfFuel(amount, unit) {
  const [of, per] = /** @type {[FuelUnit, string | undefined]} */ (
    unit.split("/")
  );
  const mass = of === "kg" || of === "lb";
  return {
    figure: mass && Number.isInteger(amount) ? number(amount) : tenth(amount),
    unit: fuelUnit(of) + (per ? "/" + per : ""),
  };
}

/**
 * A value of the Go part's in one text, e.g. "119 kt".
 *
 * @param {Value} value
 */
export function valueText(value) {
  const { figure, unit } = measure(value);
  return unit ? `${figure}\u00a0${unit}` : figure;
}

/**
 * What is short of fuel, or left of it, e.g. "3.0 L short".
 *
 * @param {Pick<Plan["flown"], "left">} flown
 * @param {FuelUnit} unit
 */
export const shortOf = ({ left }, unit) => `${fuel(-(left ?? 0), unit)} short`;

/** A space between a figure and its unit. */
const BEFORE_UNIT =
  /(\d) (?=(?:ft|kg|lb|L|gal|imp gal|NM|kt|mm|min|h|m|°C)\b)/g;

/**
 * A text whose figures stay on a line with their units, as one of the Go
 * part's.
 *
 * @param {string} text
 */
export const unbroken = (text) => text.replace(BEFORE_UNIT, "$1\u00a0");

/**
 * Words as they begin a sentence or a line.
 *
 * @param {string} words
 */
export const capital = (words) =>
  words.slice(0, 1).toUpperCase() + words.slice(1);

/** @param {number} value */
const two = (value) => String(value).padStart(2, "0");
