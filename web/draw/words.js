// Figures and names in words, and what is bold or a warning among them.

/** @import { Choice, ChoicePoint, FuelUnit } from "../planner.d.ts" */
/** @import { Money, Span, Words } from "./types.d.ts" */

const whole = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const tenths = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

/** @type {Record<FuelUnit, string>} */
const FUEL_UNITS = {
  L: "L",
  USG: "gal",
  IG: "imp gal",
  kg: "kg",
  lb: "lb",
};

/** A minus as wide as a plus. */
export const MINUS = "−";

/**
 * A whole number, e.g. "4,500", or "−60" of an arm ahead of the datum.
 *
 * @param {number} value
 */
export const number = (value) => {
  const text = whole.format(value);
  return text === "-0" ? "0" : text.replace("-", MINUS);
};

/**
 * A distance's number: whole, as on a chart, but for one below a mile,
 * e.g. "0.4".
 *
 * @param {number} nm
 */
export const miles = (nm) =>
  nm > 0 && nm < 1 ? tenths.format(nm) : number(nm);

/**
 * Fuel, e.g. "13.1 L".
 *
 * @param {number} value
 * @param {FuelUnit} unit
 */
export const fuelText = (value, unit) =>
  `${tenths.format(value)} ${FUEL_UNITS[unit]}`;

const moneys = /** @type {Map<string, Intl.NumberFormat>} */ (new Map());

/**
 * Money, e.g. "€126", "€98.50" or "CHF 126", without a currency "126".
 *
 * @param {number} value 0 or more
 * @param {Money} money
 */
export function moneyText(value, { currency, whole: isWhole }) {
  const key = currency + isWhole;
  const format =
    moneys.get(key) ??
    new Intl.NumberFormat("en-US", {
      ...(currency && {
        style: "currency",
        currency,
        currencyDisplay: "narrowSymbol",
      }),
      // A currency has its own hundredths, or none, as yen.
      ...(isWhole
        ? { minimumFractionDigits: 0, maximumFractionDigits: 0 }
        : !currency && { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
    });
  moneys.set(key, format);
  return format.format(value);
}

/**
 * How much more one costs than the other, below 0 less, as both are
 * written.
 *
 * @param {number} cost
 * @param {number} than
 * @param {Money} money
 */
export function moreMoney(cost, than, { whole: isWhole }) {
  const fine = isWhole ? 1 : 100;
  return (Math.round(cost * fine) - Math.round(than * fine)) / fine;
}

/**
 * That difference with its sign, e.g. "+€12": a currency in letters stands
 * with what it differs from.
 *
 * @param {number} more
 * @param {Money} money
 */
export function moreMoneyText(more, money) {
  const text = moneyText(Math.abs(more), money);
  const sign = more < 0 ? MINUS : more > 0 ? "+" : "±";
  return sign + (/^\p{L}/u.test(text) ? text.replace(/^\D+/, "") : text);
}

/**
 * What stands behind the number in fuelText, e.g. " L".
 *
 * @param {FuelUnit} unit
 */
export const fuelTail = (unit) => ` ${FUEL_UNITS[unit]}`;

/**
 * An altitude, e.g. "4,500 ft" or "FL90".
 *
 * @param {number} ft
 * @param {"ft" | "FL"} unit
 */
export const altitudeText = (ft, unit) =>
  unit === "FL" ? `FL${Math.round(ft / 100)}` : `${number(ft)} ft`;

/**
 * An altitude of a flight as the first leg at it has it, in feet where none
 * is planned at it, e.g. the aircraft's ceiling.
 *
 * @param {Pick<Choice, "levels" | "levelUnits" | "heights">} choice
 * @param {number} ft as it is drawn: a flight level's is its height by the QNH
 */
export function levelText({ levels, levelUnits, heights }, ft) {
  const leg = heights.indexOf(ft);
  return leg < 0
    ? altitudeText(ft, "ft")
    : altitudeText(levels[leg], levelUnits[leg]);
}

/**
 * An altitude that is the highest a flight gets, down to a hundred: it is
 * nothing to fly by the foot.
 *
 * @param {number} ft
 */
export const aboutFeet = (ft) =>
  `about ${number(Math.floor(ft / 100) * 100)} ft`;

/** The minutes of an hour: less is never in hours. */
export const HOUR = 60;

/** How much more than the wind its gusts are that are told, kt. */
const GUSTY = 5;

/** @param {{ kt: number, gustKt: number | null }} wind */
export const isGusty = ({ kt, gustKt }) =>
  gustKt !== null && gustKt - kt >= GUSTY;

/**
 * Where a wind is from, to ten degrees, as a METAR has it: "010°" to "360°".
 *
 * @param {number} deg
 */
export const fromText = (deg) =>
  `${String(Math.round(deg / 10) * 10 || 360).padStart(3, "0")}°`;

/**
 * A wind in short, e.g. "270°/25".
 *
 * @param {{ from: number, kt: number }} wind
 */
export const windText = ({ from, kt }) =>
  kt === 0 ? "calm" : `${fromText(from)}/${kt}`;

/**
 * Minutes, e.g. "41 min" or "1 h 45 min".
 *
 * @param {number} minutes
 * @param {boolean} inHours of a time of a flight, whether its times are in
 *   hours, see isInHours, else true
 */
export const clock = (minutes, inHours) =>
  shortClock(minutes, inHours) + (inHours && minutes >= HOUR ? " min" : "");

/**
 * Minutes where there is little room, e.g. "41 min" or "1 h 45".
 *
 * @param {number} minutes
 * @param {boolean} inHours as of clock
 */
export const shortClock = (minutes, inHours) =>
  inHours && minutes >= HOUR
    ? `${Math.floor(minutes / HOUR)} h ${String(minutes % HOUR).padStart(2, "0")}`
    : `${minutes} min`;

/**
 * A point within a sentence, e.g. "EDFE", or, of one nobody knows a name
 * of, "point 3" or "the end": see PlanPoint.id.
 *
 * @param {Pick<ChoicePoint, "id" | "coded">} point
 */
export function pointText({ id, coded }) {
  if (coded) {
    return id;
  }
  return /^\d/.test(id) ? `point ${id}` : `the ${id.toLowerCase()}`;
}

/**
 * Bold words, for a template of rich.
 *
 * @param {string} text
 * @returns {Span[]}
 */
export const bold = (text) => [{ text, as: "bold" }];

/**
 * What stands before a warning, before what isn't enough, and before what is
 * only to know, each with a space that doesn't break: of a shape of its own,
 * as the page's marks, so that none is told by its colour alone.
 */
const MARKS = { warning: "▲\u2002", bad: "⊗\u2002", open: "○\u2002" };

/** @typedef {(text: string) => Span[]} Marked */

/**
 * A warning, for a template of rich: only its mark is amber.
 *
 * @type {Marked}
 */
export const warning = (text) => [
  { text: MARKS.warning, as: "warning" },
  { text, as: "clear" },
];

/**
 * What isn't enough, or beyond a limit, for a template of rich: its mark is
 * red.
 *
 * @type {Marked}
 */
export const bad = (text) => [
  { text: MARKS.bad, as: "bad" },
  { text, as: "clear" },
];

/**
 * What is to know of a figure that is right, for a template of rich.
 *
 * @type {Marked}
 */
export const known = (text) => [
  { text: MARKS.open, as: "open" },
  { text, as: "clear" },
];

/**
 * A template of words of which some are bold: rich`at ${bold("37 min")}`.
 *
 * @param {TemplateStringsArray} strings
 * @param {Words[]} values
 * @returns {Span[]}
 */
export const rich = (strings, ...values) =>
  strings
    .flatMap((text, i) => [
      ...spans(text),
      ...(i < values.length ? spans(values[i]) : []),
    ])
    .filter((span) => span.text !== "");

/**
 * The spans of words, one for a plain text.
 *
 * @param {Words} words
 * @returns {Span[]}
 */
export const spans = (words) =>
  typeof words === "string" ? [{ text: words, as: "" }] : words;

/**
 * Words as a plain text, e.g. for a screen reader.
 *
 * @param {Words} words
 */
export const plain = (words) =>
  spans(words)
    .filter(({ as }) => !(as in MARKS))
    .map((span) => span.text)
    .join("");

/**
 * words with the texts of its spans changed.
 *
 * @param {Words} words
 * @param {(text: string, i: number) => string} change
 * @returns {Span[]}
 */
const changed = (words, change) =>
  spans(words).map((span, i) => ({ ...span, text: change(span.text, i) }));

/**
 * How much higher or lower a choice of altitudes is, in words, e.g.
 * "1,000 ft higher" for "+1,000 ft", null for another name.
 *
 * @param {string} name
 */
export function shiftWords(name) {
  const [, sign, by] = /^([+\u2212])(.+)$/.exec(name) ?? [];
  return by ? `${by} ${sign === "+" ? "higher" : "lower"}` : null;
}

/**
 * words that begin a sentence.
 *
 * @param {Words} words
 */
export const capital = (words) =>
  changed(words, (text, i) =>
    i === 0 ? text.replace(/^[a-z]/, (letter) => letter.toUpperCase()) : text,
  );

/**
 * words with every digit a 0, which are as wide as all of them: figures
 * that change with a pick keep their place.
 *
 * @param {Words} words
 */
export const zeros = (words) =>
  changed(words, (text) => text.replace(/\d/g, "0"));
