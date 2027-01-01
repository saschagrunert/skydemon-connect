/**
 * What is typed on the sheet of the fuel and the loads, and what that says of
 * too much weight.
 */

/** @import { FuelUnit, Loading } from "../planner.d.ts" */

import { tenth } from "../draw/geometry.js";
import { fuel as fuelText, weight } from "./text.js";

/**
 * What pilots call the units of fuel and weight, in small letters without dots
 * and spaces.
 *
 * @type {[RegExp, FuelUnit][]}
 */
const UNITS = [
  [/^(l|lt|ltr|lit(er|re)s?)$/, "L"],
  [/^(usg|(us)?gal(s|lons?)?)$/, "USG"],
  [/^(ig|imp(erial)?gal(s|lons?)?)$/, "IG"],
  [/^(kgs?|kilos?|kilogram(me)?s?)$/, "kg"],
  [/^(lbs?|pounds?)$/, "lb"],
];

/** Litres in a unit of volume, and kg in one of mass, as Go has them. */
const LITRES = new Map([
  ["L", 1],
  ["USG", 3.785411784],
  ["IG", 4.54609],
]);
const KG = new Map([
  ["kg", 1],
  ["lb", 0.45359237],
]);

/**
 * How many of a field's unit are in one typed, null where nobody knows, as of
 * litres in a field of kg.
 *
 * @param {FuelUnit} from
 * @param {FuelUnit} to the field's
 * @param {number} kgPerUnit what one of the field's weighs, 0 for not known
 */
function perTyped(from, to, kgPerUnit) {
  const [litres, ofLitres] = [LITRES.get(from), LITRES.get(to)];
  if (litres && ofLitres) {
    return litres / ofLitres;
  }
  const kg = KG.get(from);
  const each = KG.get(to) ?? kgPerUnit;
  return kg && each > 0 ? kg / each : null;
}

/**
 * A figure typed, also as "95,5" or "95 L", null for what can't be one. With
 * another unit, as "40 gal" in a field of litres, it is made the field's and
 * rounded as the page has it; a unit that can't be is none.
 *
 * @param {string} text
 * @param {number} most
 * @param {FuelUnit} unit the field's
 * @param {number} [kgPerUnit] what one of it weighs, 0 for not known
 * @param {(value: number) => number} [round]
 */
export function figureOf(text, most, unit, kgPerUnit = 0, round = tenth) {
  const [, figure, name] = /** @type {RegExpExecArray} */ (
    /^(.*?)\s*([a-z][a-z. ]*)?$/is.exec(text.trim())
  );
  const plain = figure.replace(/^(\d{1,3}),(?=\d{3}$)/, "$1").replace(",", ".");
  const value = /^(\d+\.?\d*|\.\d+)$/.test(plain) ? Number(plain) : NaN;
  const from = name === undefined ? unit : unitOf(name, unit);
  const per = from && (from === unit ? 1 : perTyped(from, unit, kgPerUnit));
  if (!per || Number.isNaN(value)) {
    return null;
  }
  const amount = per === 1 ? value : round(value * per);
  if (amount <= most) {
    return amount;
  }
  // Full tanks typed in another unit are a little more than they hold, once
  // that is rounded.
  return per !== 1 && value <= tenth(most / per) ? most : null;
}

/**
 * The unit called so, undefined for none of fuel or weight. Gallons are those
 * of the field, where it has any.
 *
 * @param {string} name
 * @param {FuelUnit} unit the field's
 */
function unitOf(name, unit) {
  const called = name.toLowerCase().replace(/[. ]/g, "");
  const found = UNITS.find(([names]) => names.test(called))?.[1];
  return unit === "IG" && called.startsWith("gal") && found ? "IG" : found;
}

/**
 * What to do about a flight that is too heavy, or whose tanks are too small, ""
 * for any other.
 *
 * @param {number} over how much more than the maximum it weighs, kg
 * @param {Loading} loading
 * @param {FuelUnit} unit
 */
export function hintOf(over, { full, least, most, kgPerUnit }, unit) {
  if (least !== null && full !== null && least > full) {
    return `Needs ${fuelText(least, unit)}, the tanks hold ${fuelText(full, unit)}.`;
  }
  if (over === 0) {
    return "";
  }
  if (most === null) {
    return `${weight(over)} over the maximum.`;
  }
  if (most < (least ?? 0)) {
    const kg = weight(Math.ceil(((least ?? 0) - most) * kgPerUnit));
    return `${kg} too much, even ${least === null ? "without fuel" : "with the minimum fuel"}.`;
  }
  return least === null
    ? `Fits with ${fuelText(most, unit)} of fuel.`
    : `Fits with ${fuelText(most, unit)} of fuel, ${fuelText(most - least, unit)} above the minimum.`;
}
