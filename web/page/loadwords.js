/**
 * What is typed on the sheet of the fuel and the loads, and what that says of
 * too much weight.
 */

/** @import { FuelUnit, Loading } from "../planner.d.ts" */

import { fuel as fuelText, weight } from "./text.js";

/**
 * A figure typed, also as "95,5" or "95 L", null for what can't be one.
 *
 * @param {string} text
 * @param {number} most
 */
export function figureOf(text, most) {
  const plain = text
    .trim()
    .replace(/\s*[a-z]+\.?$/i, "")
    .replace(/^(\d{1,3}),(?=\d{3}$)/, "$1")
    .replace(",", ".");
  const value = /^(\d+\.?\d*|\.\d+)$/.test(plain) ? Number(plain) : NaN;
  return value >= 0 && value <= most ? value : null;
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
