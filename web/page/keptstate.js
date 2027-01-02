/**
 * What the tab and the browser kept of what the pilot did, as far as this
 * version of the page can take it: another one may have written it, and the Go
 * part refuses what it doesn't know, again after each reload.
 */

/** @import { Air } from "../planner.d.ts" */
/** @import { Done, FieldPicked, FlightState, Look } from "./types.d.ts" */

import { soundPicks } from "./picks.js";
import { QUESTIONS } from "./planner.js";
import { isLooked } from "./sincewords.js";

/** @typedef {Record<string, unknown>} Kept */

/**
 * @param {unknown} one
 * @returns {one is Kept}
 */
const isObject = (one) =>
  typeof one === "object" && one !== null && !Array.isArray(one);

/** @type {(one: unknown) => one is string} */
const isText = (one) => typeof one === "string";

/**
 * @param {unknown} one
 * @returns {one is number}
 */
const isNumber = (one) => typeof one === "number" && Number.isFinite(one);

/**
 * The entries of an object that are as they should be, none of anything else.
 *
 * @template T
 * @param {unknown} all
 * @param {(one: unknown) => one is T} isOne
 * @returns {Record<string, T>}
 */
function soundOnes(all, isOne) {
  /** @type {Record<string, T>} */
  const out = {};
  for (const [name, one] of Object.entries(isObject(all) ? all : {})) {
    if (isOne(one)) {
      out[name] = one;
    }
  }
  return out;
}

/**
 * What the pilot did with flights, by Flight.id.
 *
 * @param {unknown} kept
 * @returns {Record<string, FlightState>}
 */
export function soundFlights(kept) {
  /** @type {Record<string, FlightState>} */
  const flights = {};
  for (const [id, did] of Object.entries(soundOnes(kept, isObject))) {
    const { question, picks, power, fields, air, departure, isStill } = did;
    const { simbrief, skydemon, looked, since } = did;
    if (isObject(picks)) {
      flights[id] = {
        question: isAsked(question) ? question : null,
        picks: soundPicks(picks),
        power: soundPower(power),
        fields: soundOnes(fields, isField),
        air: soundAir(air),
        departure: isNumber(departure) ? departure : null,
        isStill: isStill === true,
        simbrief: soundDone(simbrief),
        skydemon: soundDone(skydemon),
        looked: isLooked(looked) ? looked : null,
        since: isLooked(since) ? since : null,
      };
    }
  }
  return flights;
}

/**
 * How the aircraft are shown, by Aircraft.id.
 *
 * @param {unknown} kept
 */
export const soundLooks = (kept) => soundOnes(kept, isLook);

/**
 * @param {unknown} one
 * @returns {one is NonNullable<FlightState["question"]>}
 */
const isAsked = (one) =>
  /** @type {unknown[]} */ ([...QUESTIONS, "departure"]).includes(one);

/**
 * @param {unknown} kept
 * @returns {FlightState["power"]}
 */
function soundPower(kept) {
  const { name, registration, power, before } = isObject(kept) ? kept : {};
  return isText(name) && isText(registration) && isText(power) && isText(before)
    ? { name, registration, power, before }
    : null;
}

/**
 * @param {unknown} one
 * @returns {one is FieldPicked}
 */
const isField = (one) =>
  isObject(one) && [one.at, one.end, one.state].every(isText);

/**
 * @param {unknown} kept
 * @returns {Air | null}
 */
function soundAir(kept) {
  const { winds, departure } = isObject(kept) ? kept : {};
  return isText(winds) && isNumber(departure) ? { winds, departure } : null;
}

/**
 * A hand-over, null for none.
 *
 * @param {unknown} one
 * @returns {Done | null}
 */
const soundDone = (one) =>
  isObject(one) && isNumber(one.at) && isObject(one.picks) && isText(one.name)
    ? { .../** @type {any} */ (one), picks: soundPicks(one.picks) }
    : null;

/**
 * @param {unknown} one
 * @returns {one is Look}
 */
const isLook = (one) =>
  isObject(one) &&
  (one.beside === null || isText(one.beside)) &&
  isText(one.of) &&
  (one.levelFt === null || isNumber(one.levelFt)) &&
  isText(one.power) &&
  typeof one.all === "boolean" &&
  typeof one.same === "boolean";
