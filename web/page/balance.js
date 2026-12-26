/**
 * Whether a flight stays within its aircraft's balance limits: the card with
 * the envelope, and the few words below the takeoff weight.
 */

/**
 * @import {
 *   AircraftBalance,
 *   Balance,
 *   BalanceMissing,
 *   BalancePoint,
 *   Breach,
 *   Choice,
 *   FuelUnit,
 *   Plan,
 * } from "../planner.d.ts"
 */
/** @import { App } from "./types.d.ts" */
/** @import { Child } from "./dom.js" */
/** @import { GoingOn } from "./trip.js" */

import { extentOf } from "../draw/envelope.js";
import { balanceWords, beyond, beyondBy, nearest } from "../draw/limits.js";
import { h } from "./dom.js";
import { key, row } from "./gauge.js";
import { dot, heard, roomy, withoutRefuelling } from "./parts.js";
import { clock, fuel, listed, number, unbroken, weight } from "./text.js";
import { NOTHING_LEFT } from "./weight.js";

/**
 * What is said of a balance: the verdict, and what there is to know of it.
 *
 * @typedef {object} Verdict
 * @property {"amber" | "open" | null} mark the dot before it
 * @property {string} first
 * @property {string} second
 */

/**
 * The card. Of a balance nobody knows it is the reason alone.
 *
 * @param {Plan} plan
 * @param {FuelUnit} unit
 * @param {HTMLElement} picture the place of the envelope, see mountGravity
 * @param {string} change what to do where it is outside, "" where that is
 *   said
 * @param {boolean} inHours whether the flight's times are, see isInHours
 * @param {GoingOn | null} goingOn how it is without refuelling, see About of
 *   fuel.js
 * @returns {Child}
 */
export function balanceCard(
  { balance, flown },
  unit,
  picture,
  change,
  inHours,
  goingOn,
) {
  if (!balance) {
    return null;
  }
  const { envelope, takeoff, landing, noFuel } = balance;
  const { mark, first, second } = verdictOf(
    balance,
    flown.minutes ?? 0,
    unit,
    inHours,
  );
  return h(
    "section",
    { class: "card balance" },
    h("h2", null, "Balance"),
    h(
      "p",
      { class: "verdict" },
      h("b", null, mark && dot(mark), unbroken(first)),
      h("span", null, unbroken(second)),
    ),
    envelope &&
      takeoff &&
      landing &&
      noFuel && [
        picture,
        h(
          "ul",
          { class: "rows three" },
          place("at-takeoff", "Takeoff", takeoff),
          place("at-landing", "Landing", landing),
          place("dry", "No fuel", noFuel, "soft"),
        ),
      ],
    isLookedAt(balance) && change && h("p", { class: "fine" }, change),
    envelope && goingOn && goingOnPart(goingOn, unit),
    envelope?.lateral &&
      h("p", { class: "fine" }, "Arms across the aircraft aren't checked."),
  );
}

/**
 * How it is with what the flight before leaves in the tanks: below the
 * figures, as each pick may have it longer or shorter.
 *
 * @param {GoingOn} goingOn
 * @param {FuelUnit} unit the flight's
 * @returns {Child}
 */
function goingOnPart({ after, isEmpty, balance, outside, room }, unit) {
  /** @type {(words: string, mark?: Verdict["mark"]) => Child} */
  const say = (words, mark) =>
    h(
      "p",
      { class: mark === "amber" ? "fine look" : "fine" },
      withoutRefuelling(after, `${words}.`, mark),
    );
  switch (isEmpty ? "empty" : balance) {
    case "empty":
      return say(NOTHING_LEFT);
    case "inside":
      return say(`inside, ${nearWords({ room })}`);
    case "later":
      return say(`inside to landing, ${laterWords(outside[0], unit)}`, "open");
    case "tanks":
      return say(
        `depends on which tank is used first, at worst ${outside.map(beyondBy).join(", or ")}`,
        "amber",
      );
    case "outside": {
      const own = outside.filter(({ tanks }) => !tanks);
      return say(`outside, ${listed(own.map(beyondBy))}`, "amber");
    }
  }
  return null;
}

/**
 * Whether it is outside, or may be.
 *
 * @param {Pick<Balance, "state"> | null} balance
 */
export const isLookedAt = (balance) =>
  balance?.state === "outside" || balance?.state === "tanks";

/**
 * @param {string} name its key's class
 * @param {string} words
 * @param {BalancePoint} point
 * @param {string} [more]
 */
const place = (name, words, { mm, kg }, more) =>
  row([key(name), words], [`${number(mm)}\u00a0mm`, weight(kg)], more);

/**
 * The verdict of a flight of so many minutes.
 *
 * @param {Balance} balance
 * @param {number} minutes
 * @param {FuelUnit} unit
 * @param {boolean} inHours as of clock
 * @returns {Verdict}
 */
export function verdictOf(balance, minutes, unit, inHours) {
  const { state, missing, outside } = balance;
  const [worst] = outside;
  switch (state) {
    case "unknown":
      return { mark: "open", first: "Not checked", second: reason(missing[0]) };
    case "tanks":
      return {
        mark: "amber",
        first: "Depends on which tank is used first",
        second: `At worst ${outside.map(beyondBy).join(", or ")}.`,
      };
    case "outside":
      return {
        mark: "amber",
        first: `Outside, ${beyondBy(worst)}`,
        second: [outsideWords(outside, minutes, inHours), endWords(balance)]
          .filter(Boolean)
          .join(" "),
      };
  }
  return {
    mark: state === "later" ? "open" : null,
    first: `Inside, ${nearWords(balance)}`,
    second:
      state === "later"
        ? `${capital(laterWords(worst, unit))}.`
        : `Takeoff to landing, nearest ${whenWords(nearest(balance)?.min ?? 0, minutes, inHours)}.`,
  };
}

/** @param {Pick<Balance, "room">} balance */
function nearWords(balance) {
  const near = nearest(balance);
  if (!near) {
    return "";
  }
  return near.by === 0
    ? `on the ${near.limit} limit`
    : `${number(near.by)} mm from the ${near.limit} limit`;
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
 * @param {Balance} balance
 */
function endWords({ envelope, outside }) {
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
  const isFine = mark !== "amber";
  return h(
    "span",
    { class: "s", "aria-live": isFine ? "off" : null },
    mark && dot(mark),
    room.big ? full : short === full ? shown : heard(shown, full),
  );
}

/**
 * In full, on a phone, and on a small one, where a second line of it would
 * have a pick move the page.
 *
 * @param {Choice} flown
 * @returns {{ full: string, short: string, least: string, mark: Verdict["mark"] }}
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
  return { full: unbroken(alone), short, least: short, mark: "amber" };
}
