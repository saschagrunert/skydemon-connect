/**
 * Whether a flight stays within its aircraft's balance limits: in words for
 * the card of its weight, see weight.js, and in few below the takeoff weight.
 */

/**
 * @import {
 *   AircraftBalance,
 *   Balance,
 *   BalanceMissing,
 *   Breach,
 *   Choice,
 *   FuelUnit,
 * } from "../planner.d.ts"
 */
/** @import { App } from "./types.d.ts" */
/** @import { Child } from "./dom.js" */
/** @import { Mark } from "./parts.js" */
/** @import { GoingOn } from "./trip.js" */

import { extentOf } from "../draw/envelope.js";
import { balanceWords, beyond, beyondBy, nearest } from "../draw/limits.js";
import { h } from "./dom.js";
import { dot, heard, roomy, tick } from "./parts.js";
import { clock, fuel, listed, number, unbroken } from "./text.js";

/**
 * What there is to say of a balance beside its picture.
 *
 * @typedef {object} Verdict
 * @property {Mark} mark what stands before it: red where it is outside,
 *   amber where that depends on the tanks
 * @property {string} first
 * @property {string} second "" for nothing more
 */

/**
 * What there is to tell beside how much more than the maximum it weighs. Not
 * that it is as much above the balance limits: more where these end below.
 *
 * @param {Breach[]} outside
 * @param {number} over kg, 0 for no more
 */
const besideOver = (outside, over) =>
  outside.filter(
    ({ limit, by }) => !(limit === "heavy" && Math.abs(by - over) < 1),
  );

/**
 * How it is with what the flight before leaves in the tanks, behind the
 * weight then, "" where nobody knows, or that says it.
 *
 * @param {GoingOn} goingOn
 * @param {FuelUnit} unit the flight's
 * @param {number} over see besideOver
 * @returns {{ words: string, mark: Verdict["mark"] | null }}
 */
export function goingOnWords({ balance, outside, room }, unit, over) {
  switch (balance) {
    case "inside":
      return { words: `balance inside${nearWords(room)}`, mark: null };
    case "later":
      return {
        words: `balance inside to landing, ${laterWords(outside[0], unit)}`,
        mark: "open",
      };
    case "tanks":
      return {
        words: `balance depends on which tank is used first, at worst ${outside.map(beyondBy).join(", or ")}`,
        mark: "amber",
      };
    case "outside": {
      const own = besideOver(outside, over).filter(({ tanks }) => !tanks);
      return {
        words: own.length > 0 ? `balance ${listed(own.map(beyondBy))}` : "",
        mark: "red",
      };
    }
  }
  return { words: "", mark: null };
}

/**
 * How far that is from its nearer limit, as no picture has it.
 *
 * @param {GoingOn["room"]} room
 */
function nearWords(room) {
  const near = nearest({ room });
  if (!near) {
    return "";
  }
  return near.by === 0
    ? `, on the ${near.limit} limit`
    : `, ${number(near.by)} mm from the ${near.limit} limit`;
}

/**
 * Whether it is outside, or may be.
 *
 * @param {Pick<Balance, "state"> | null} balance
 */
export const isLookedAt = (balance) =>
  balance?.state === "outside" || balance?.state === "tanks";

/**
 * What to say of a flight of so many minutes: nothing of one inside, as its
 * picture shows how far, nor again that it is over the maximum weight.
 *
 * @param {Balance} balance
 * @param {number} minutes
 * @param {FuelUnit} unit
 * @param {boolean} inHours as of clock
 * @param {number} over how much more than the maximum it weighs, which is
 *   told beside this, see besideOver
 * @returns {Verdict | null}
 */
export function verdictOf(balance, minutes, unit, inHours, over) {
  const { state, missing } = balance;
  const outside = besideOver(balance.outside, over);
  switch (state) {
    case "unknown":
      return {
        mark: "open",
        first: "Balance not checked.",
        second: reason(missing[0]),
      };
    case "later":
      return {
        mark: "open",
        first: `${capital(laterWords(outside[0], unit))}.`,
        second: "",
      };
    case "tanks":
    case "outside":
      if (outside.length === 0) {
        return null;
      }
      return outside.every(({ tanks }) => tanks)
        ? {
            mark: "amber",
            first: "Depends on which tank is used first",
            second: `At worst ${outside.map(beyondBy).join(", or ")}.`,
          }
        : {
            mark: "red",
            first: `Outside, ${beyondBy(outside[0])}`,
            second: [
              outsideWords(outside, minutes, inHours),
              endWords(balance.envelope, outside),
            ]
              .filter(Boolean)
              .join(" "),
          };
  }
  return null;
}

/**
 * When something is, e.g. "after 3 h 41 min".
 *
 * @param {number} min
 * @param {number} minutes the flight's
 * @param {boolean} inHours
 */
function whenWords(min, minutes, inHours) {
  if (min === 0) {
    return "at takeoff";
  }
  return min >= minutes ? "at landing" : `after ${clock(min, inHours)}`;
}

/**
 * Since when a flight is outside, and of what else: nobody knows until when,
 * see Breach.
 *
 * @param {Breach[]} outside
 * @param {number} minutes
 * @param {boolean} inHours
 */
function outsideWords(outside, minutes, inHours) {
  const [{ min }, ...others] = outside;
  const since = min ? whenWords(min, minutes, inHours) : "from the start";
  const own = others.filter(({ tanks }) => !tanks);
  const byTanks = others.filter(({ tanks }) => tanks);
  return [
    others.length > 0 ? `${capital(since)}.` : `Past the limit ${since}.`,
    own.length > 0 && `Also ${listed(own.map(beyondBy))}.`,
    byTanks.length > 0 && `By the tanks also ${listed(byTanks.map(beyondBy))}.`,
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * Where the limits end of a flight that is too heavy for them, where that
 * isn't the maximum weight the page has beside it, else "".
 *
 * @param {Balance["envelope"]} envelope
 * @param {Breach[]} outside
 */
function endWords(envelope, outside) {
  if (!envelope || !outside.some(({ limit }) => limit === "heavy")) {
    return "";
  }
  const { highest } = extentOf(envelope);
  return envelope.maxKg === null || envelope.maxKg > highest
    ? `The balance limits end at ${number(highest)} kg.`
    : "";
}

/**
 * What a flight that lands inside gets out of later.
 *
 * @param {Breach} breach
 * @param {FuelUnit} unit
 */
function laterWords({ limit, left, tanks }, unit) {
  const when =
    left >= 0.05
      ? `once less than ${fuel(left, unit)} are left`
      : "with the last of the fuel";
  return `${beyond(limit)} ${when}${tanks ? ", if one tank is used first" : ""}`;
}

/** @param {string} words */
const capital = (words) => words.slice(0, 1).toUpperCase() + words.slice(1);

/** How many places a reason names. */
const NAMED = 3;

/**
 * Why a balance isn't known.
 *
 * @param {BalanceMissing} missing
 */
export function reason({ what, places }) {
  switch (what) {
    case "envelope":
      return "The aircraft has no balance limits in SkyDemon.";
    case "envelope-type":
      return "Its balance limits aren't set by arm and weight in SkyDemon.";
    case "corners":
      return "Its balance limits in SkyDemon aren't complete.";
    case "crossing":
      return "The lines of its balance limits cross in SkyDemon.";
    case "maximum":
      return "Its maximum weight is below all of its balance limits in SkyDemon.";
    case "empty-weight":
      return "SkyDemon has no empty weight for the aircraft.";
    case "empty-arm":
      return "SkyDemon has no arm for the empty aircraft.";
    case "fuel":
      return "Nobody knows what is in the tanks.";
    case "fuel-weight":
      return "SkyDemon doesn't say what the fuel weighs.";
    case "arms":
      return `SkyDemon has no arm for ${some(places) || "some places"}.`;
    case "pilot":
      return "Nobody is aboard: set the pilot's weight in SkyDemon.";
    case "places":
      return places.length > 0
        ? `Nobody knows where ${some(places)} ${places.length > 1 ? "go" : "goes"} in this aircraft.`
        : "SimBrief doesn't say where people and baggage are.";
  }
}

/**
 * Names, but not more than have room, e.g. "A, B, C and 2 more".
 *
 * @param {string[]} names
 */
export const some = (names) =>
  names.length > NAMED + 1
    ? `${names.slice(0, NAMED).join(", ")} and ${names.length - NAMED} more`
    : listed(names);

/**
 * What a flight's balance is checked by: the aircraft's envelope, and what no
 * flight's can be checked without.
 *
 * @param {AircraftBalance | null} balance
 * @param {HTMLElement} picture the place of the envelope, see mountCorners
 * @returns {Child}
 */
export function limitsPart(balance, picture) {
  const missing = balance?.missing ?? [];
  return [
    balance?.envelope && picture,
    missing.length > 0 &&
      h("p", { class: "fine" }, missing.map(reason).join(" ")),
  ];
}

/**
 * The balance in the few words below the takeoff weight, fewer where that has
 * a narrow column: there is always a line, so that no pick moves the page.
 * Aloud it is only read where there is something to look at.
 *
 * @param {App} app
 * @param {Choice} flown
 * @returns {Child}
 */
export function balanceLine({ room }, flown) {
  const { full, short, least, mark } = briefly(flown);
  const shown = least === short ? short : roomy(short, least);
  const isFine = mark === null || mark === "open";
  return h(
    "span",
    { class: "s", "aria-live": isFine ? "off" : null },
    mark && dot(mark),
    room.big && flown.balance === "inside" && tick(),
    room.big ? full : short === full ? shown : heard(shown, full),
  );
}

/**
 * In full, on a phone, and on a small one, where a second line of it would
 * have a pick move the page.
 *
 * @param {Choice} flown
 * @returns {{ full: string, short: string, least: string, mark: Verdict["mark"] | null }}
 */
function briefly(flown) {
  const alike = (/** @type {string} */ words) => ({
    full: words,
    short: words,
    least: words,
    mark: null,
  });
  switch (flown.balance) {
    // In too strong a wind: without an aircraft there is no line.
    case null:
    case "unknown":
      return { ...alike("balance not checked"), least: "balance unknown" };
    case "inside":
      return alike("balance inside");
    case "later":
      return {
        full: "balance inside to landing",
        short: "inside to landing",
        least: "inside for now",
        mark: "open",
      };
  }
  // More than the maximum weight stands above it.
  const { alone, short } = balanceWords(flown) ?? {
    alone: "balance outside",
    short: "balance outside",
  };
  const mark = flown.balance === "tanks" ? "amber" : "red";
  return { full: unbroken(alone), short, least: short, mark };
}
