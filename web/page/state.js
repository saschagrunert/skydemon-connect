/**
 * How a flight stands, in four states: each part of it, for the tiles of a
 * phone, and the worst of them, for the button of a flight that isn't shown.
 */

/** @import { Plan } from "../planner.d.ts" */
/** @import { Mark } from "./parts.js" */

import { belowMinimum, isBlown, isLittle } from "../draw/scene.js";
import { CLEAR } from "../draw/hills.js";
import { isTooHeavy } from "./weight.js";

/**
 * Red for not enough or beyond a limit, amber for what to look at, open for
 * what isn't known or checked in full, and "ok" for what is.
 *
 * @typedef {Mark | "ok"} State
 */

/**
 * Whether the fuel is enough with the reserves, as enoughOf of fuel.js has it.
 *
 * @param {Pick<Plan, "flown" | "fuel">} plan
 * @returns {State}
 */
export function fuelState({ flown, fuel }) {
  const { left, needed, uncounted } = flown;
  if ((left ?? 0) < 0 || belowMinimum(flown) > 0) {
    return "red";
  }
  if (isLittle(flown)) {
    return "amber";
  }
  const isSaid = fuel?.from === "route" || fuel?.from === "picked";
  const isKnown = left !== null && needed?.reserve && isSaid;
  return isKnown && uncounted.length === 0 ? "ok" : "open";
}

/**
 * Whether the weight and the balance are within their limits.
 *
 * @param {Pick<Plan, "weight" | "balance">} plan
 * @returns {State}
 */
export function weightState({ weight, balance }) {
  if (isTooHeavy(weight) || balance?.state === "outside") {
    return "red";
  }
  if (balance?.state === "tanks") {
    return "amber";
  }
  const isKnown = weight && weight.maxKg !== null;
  return isKnown && balance?.state === "inside" ? "ok" : "open";
}

/**
 * Whether the runways are long enough, and the wind on them within limits: the
 * note of them says what isn't.
 *
 * @param {Pick<Plan, "fields" | "notes">} plan
 * @returns {State}
 */
export function runwaysState({ fields, notes }) {
  const taken = fields.map(({ sums }) => sums.ends[0]);
  if (taken.some((end) => end?.verdict === "short")) {
    return "red";
  }
  if (notes.some(({ code }) => code === "runway")) {
    return "amber";
  }
  const isKnown = fields.every(
    ({ sums, dry, hint }, i) =>
      taken[i]?.needM && sums.assumed.length === 0 && !dry && hint === "",
  );
  return isKnown ? "ok" : "open";
}

/**
 * Whether the flight is low above the highest ground, or no higher, null for
 * neither, as nothing calls an altitude clear of it, and for not known.
 *
 * @param {Pick<Plan, "terrain">} plan
 * @returns {Mark | null}
 */
export function groundState({ terrain: { tightest } }) {
  if (!tightest || tightest.above >= CLEAR) {
    return null;
  }
  return tightest.above <= 0 ? "red" : "amber";
}

/**
 * The worst of a flight, null for nothing to look at.
 *
 * @param {Plan} plan
 * @returns {"red" | "amber" | null}
 */
export function worstOf(plan) {
  const { flown, notes } = plan;
  const all = [
    isBlown(flown) ? "red" : null,
    fuelState(plan),
    weightState(plan),
    runwaysState(plan),
    groundState(plan),
    notes.some(({ check }) => check) ? "amber" : null,
  ];
  return all.includes("red") ? "red" : all.includes("amber") ? "amber" : null;
}
