// The limits of a balance in words, and which of them matters most: the
// same for the page, the drawing of the envelope and that of the flight.

/** @import { Balance, BalanceLimit, Breach, Choice, Margin } from "../planner.d.ts" */

import { number } from "./words.js";

/** @type {Record<BalanceLimit, string>} */
const BEYOND = {
  forward: "too far forward",
  aft: "too far aft",
  heavy: "too heavy",
  light: "too light",
};

/** @param {BalanceLimit} limit */
export const isMass = (limit) => limit === "heavy" || limit === "light";

/** @param {BalanceLimit} limit */
export const unitOf = (limit) => (isMass(limit) ? "kg" : "mm");

/**
 * What it is beyond a limit, e.g. "too far aft".
 *
 * @param {BalanceLimit} limit
 */
export const beyond = (limit) => BEYOND[limit];

/**
 * How far beyond a limit it is, e.g. "3 mm too far aft".
 *
 * @param {Pick<Breach, "limit" | "by">} breach
 */
export const beyondBy = ({ limit, by }) =>
  `${number(by)} ${unitOf(limit)} ${beyond(limit)}`;

/**
 * The nearer of the forward and the aft limit: how much more it may weigh
 * is told beside the weight.
 *
 * @param {Pick<Balance, "room">} balance of the states "inside" and "later"
 * @returns {Margin | undefined}
 */
export const nearest = ({ room }) => room.find(({ limit }) => !isMass(limit));

/**
 * A flight that is outside of its limits, or may be, in the few words beside
 * its weight: on their own, behind what else is wrong, where there is little
 * room, and in one word, which still tells one from the other. Null for any
 * other, and for more than the maximum weight alone, which is told there
 * already.
 *
 * @param {Pick<Choice, "balance" | "outside" | "takeoffKg" | "maxKg">} flown
 * @returns {{ alone: string, beside: string, short: string, least: string } | null}
 */
export function balanceWords(flown) {
  if (flown.balance === "tanks") {
    const words = "balance depends on the tanks";
    return {
      alone: words,
      beside: words,
      short: "balance unsure",
      least: "unsure",
    };
  }
  const breach = besideWeight(flown);
  if (!breach) {
    return null;
  }
  if (breach.limit === "heavy") {
    // It may be below its maximum weight.
    const words = `${number(breach.by)} kg over the balance limits`;
    return {
      alone: words,
      beside: words,
      short: "balance outside",
      least: "outside",
    };
  }
  const beside = beyondBy(breach);
  return {
    alone: `balance ${beside}`,
    beside,
    short: beyond(breach.limit),
    least: breach.limit,
  };
}

/**
 * What to tell of a flight outside beside its weight: the forward or the aft
 * limit, or the envelope's own highest or lowest mass. Null where it is
 * outside only by more than the maximum weight.
 *
 * @param {Pick<Choice, "outside" | "takeoffKg" | "maxKg">} flown
 * @returns {Breach | null}
 */
export function besideWeight({ outside, takeoffKg, maxKg }) {
  const own = outside.filter(({ tanks }) => !tanks);
  const arm = own.find(({ limit }) => !isMass(limit));
  const isTold = maxKg !== null && (takeoffKg ?? 0) > maxKg;
  const mass = own.find(({ limit }) => limit === "light" || !isTold);
  return arm ?? mass ?? null;
}
