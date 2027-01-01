/**
 * The card of the weight and the balance: what makes the weight, against the
 * maximum, and where it has the flight in the aircraft's envelope. SimBrief's
 * own maximum stands beside it where it planned with another one.
 */

/** @import { FuelUnit, Plan, Weight } from "../planner.d.ts" */
/** @import { App } from "./types.d.ts" */
/** @import { Child } from "./dom.js" */
/** @import { Mark } from "./parts.js" */
/** @import { GoingOn } from "./trip.js" */

import { goingOnWords, reason, verdictOf } from "./balance.js";
import { nearest } from "../draw/limits.js";
import { h } from "./dom.js";
import { fold } from "./fold.js";
import { gauge, key, mark, percent, row } from "./gauge.js";
import { classes, dot, tick, withoutRefuelling } from "./parts.js";
import {
  fuel,
  number,
  signed,
  unbroken,
  weight as weightText,
} from "./text.js";

/** The colours of people and baggage, in turn. */
const GREYS = ["w2", "w3", "w4", "w5"];

/** @param {number} i */
const grey = (i) => GREYS[i % GREYS.length];

/** @param {{ takeoffKg: number | null, maxKg: number | null } | null} weight */
export const isTooHeavy = (weight) => overOf(weight) > 0;

/**
 * How much more than the maximum it is, in kg, 0 for no more.
 *
 * @param {{ takeoffKg: number | null, maxKg: number | null } | null} weight
 */
export const overOf = (weight) =>
  weight && weight.maxKg !== null
    ? Math.max(0, (weight.takeoffKg ?? 0) - weight.maxKg)
    : 0;

/**
 * What the card has beside the plan.
 *
 * @typedef {object} About
 * @property {FuelUnit} unit the flight's
 * @property {HTMLElement} picture the place of the envelope, see mountGravity
 * @property {string} change what to do where it is too heavy or outside, ""
 *   where the card leads there
 * @property {Child} load the way to change it, null where there is none
 * @property {boolean} inHours whether the flight's times are, see isInHours
 * @property {GoingOn | null} goingOn how it is without refuelling, see About
 *   of fuel.js
 */

/**
 * The card: first whether it is over a limit, then what makes the weight, and
 * the envelope, where that is known, with the weight at the takeoff and at the
 * landing.
 *
 * @param {App} app
 * @param {Plan} plan
 * @param {About} about
 * @returns {Child}
 */
export function weightCard(
  app,
  plan,
  { unit, picture, change, load, inHours, goingOn },
) {
  const { weight, balance, flown } = plan;
  if (!weight) {
    // The tile leads here as to the card that it is otherwise.
    return h(
      "section",
      { class: "card kg", "data-part": "weight" },
      h("h2", { tabindex: -1 }, "Weight and balance"),
      h(
        "p",
        { class: "fine look" },
        dot("open"),
        `Not checked. ${lacksWords(balance)}`,
      ),
    );
  }
  const over = overOf(weight);
  const verdict =
    balance && verdictOf(balance, flown.minutes ?? 0, unit, inHours, over);
  const isOut = verdict !== null && verdict.mark !== "open";
  const later = goingOn && goingOnPart(goingOn, unit);
  return fold(app, "weight", {
    tag: "section",
    of: "card kg",
    head: (open) => [
      h(
        "div",
        { class: "over" },
        h("h2", null, open("Weight and balance")),
        load,
      ),
      over > 0 && warningPart("red", `${weightText(over)} over the maximum`),
      isOut && warningPart(verdict.mark, verdict.first, verdict.second),
      (over > 0 || isOut) && change && h("p", { class: "fine" }, change),
      over === 0 && !isOut && insidePart(weight, balance),
      verdict?.mark === "open" &&
        h(
          "p",
          { class: "fine look" },
          dot("open"),
          unbroken([verdict.first, verdict.second].filter(Boolean).join(" ")),
        ),
      !app.room.big && later,
      bar(weight),
    ],
    more: [
      loadsPart(plan, weight),
      balance?.envelope && picture,
      // Last, where it moves nothing as it takes a line more.
      app.room.big && later,
      balance?.envelope?.lateral &&
        h("p", { class: "fine" }, "Arms across the aircraft aren't checked."),
    ],
  });
}

/**
 * That it is within the limits, by how much, as far as they are known.
 *
 * @param {Weight} weight
 * @param {Plan["balance"]} balance
 */
function insidePart({ takeoffKg, maxKg }, balance) {
  const near = balance && nearest(balance);
  if (maxKg === null) {
    return null;
  }
  const spare = maxKg - takeoffKg;
  return h(
    "p",
    { class: "verdict" },
    h(
      "b",
      null,
      balance?.state === "inside" && tick(),
      spare > 0
        ? `${weightText(spare)} below the maximum`
        : "Just at the maximum",
    ),
    near &&
      h(
        "span",
        null,
        near.by === 0
          ? `Balance on the ${near.limit} limit.`
          : `Balance inside, ${number(near.by)}\u00a0mm from the ${near.limit} limit.`,
      ),
  );
}

/** What no weight can be told without. */
const WEIGHS = new Set(["empty-weight", "fuel", "fuel-weight"]);

/**
 * Why no weight is known.
 *
 * @param {Plan["balance"]} balance
 */
const lacksWords = (balance) =>
  balance?.missing
    .filter(({ what }) => WEIGHS.has(what))
    .map(reason)
    .join(" ") || "SkyDemon doesn't say what the aircraft or its fuel weighs.";

/**
 * What is over a limit, or may be.
 *
 * @param {Mark} mark
 * @param {string} first
 * @param {string} [second]
 */
const warningPart = (mark, first, second) =>
  h(
    "p",
    { class: classes("verdict", mark) },
    h("b", null, dot(mark), unbroken(first)),
    second && h("span", null, unbroken(second)),
  );

/**
 * What makes the weight, and what that is, where no envelope has it.
 *
 * @param {Plan} plan
 * @param {Weight} weight
 */
function loadsPart({ fuel: tanks, balance }, weight) {
  const { emptyKg, loads, fuelKg, takeoffKg, landingKg } = weight;
  // What taxiing takes is gone by the takeoff. In too strong a wind the fuel
  // is only a part of the weight.
  const atTakeoff =
    tanks && fuel(Math.max(0, tanks.tanks - tanks.taxi), tanks.unit);
  return h(
    "ul",
    { class: "rows" },
    row([key("w1"), "Empty"], [weightText(emptyKg)]),
    loads.map(({ name, kg }, i) => row([key(grey(i)), name], [weightText(kg)])),
    row(
      // Its colours in the bar: without a landing there is but one.
      [
        key(landingKg === null ? "rest" : "mixed"),
        atTakeoff ? `Fuel at takeoff, ${atTakeoff}` : "Fuel at takeoff",
      ],
      [weightText(fuelKg)],
    ),
    !balance?.envelope && [
      row("Takeoff", [weightText(takeoffKg)], "sum"),
      landingKg !== null && row("Landing", [weightText(landingKg)], "soft"),
    ],
  );
}

/**
 * What it weighs with what the flight before leaves in the tanks, and how its
 * balance is.
 *
 * @param {GoingOn} goingOn
 * @param {FuelUnit} unit the flight's
 * @returns {Child}
 */
function goingOnPart(goingOn, unit) {
  const { after, isEmpty, takeoffKg } = goingOn;
  if (isEmpty) {
    return h("p", { class: "fine" }, withoutRefuelling(after, "no fuel left."));
  }
  const over = overOf(goingOn);
  const balance = goingOnWords(goingOn, unit, over);
  const words = [
    takeoffKg !== null && weightText(takeoffKg),
    over > 0 && `${weightText(over)} over the maximum`,
    balance.words,
  ].filter(Boolean);
  const mark = over > 0 ? "red" : balance.mark;
  return (
    words.length > 0 &&
    h(
      "p",
      { class: mark && mark !== "open" ? "fine look" : "fine" },
      withoutRefuelling(after, `${words.join(", ")}.`, mark),
    )
  );
}

/**
 * SimBrief's maximum where it is another than the aircraft's, else null.
 * One in pounds is never the same to the last digit.
 *
 * @param {Pick<Weight, "maxKg" | "simbriefMaxKg">} weight
 */
export const otherMaximum = ({ maxKg, simbriefMaxKg }) =>
  simbriefMaxKg !== null &&
  maxKg !== null &&
  Math.abs(simbriefMaxKg - maxKg) < 1
    ? null
    : simbriefMaxKg;

/** @param {Weight} weight */
function bar({
  emptyKg,
  loads,
  fuelKg,
  takeoffKg,
  maxKg,
  simbriefMaxKg,
  landingKg,
}) {
  const simbrief = otherMaximum({ maxKg, simbriefMaxKg });
  const whole = Math.max(takeoffKg, maxKg ?? 0, simbrief ?? 0);
  // With more fuel used than there is, all of it.
  const trip = Math.min(fuelKg, takeoffKg - (landingKg ?? takeoffKg));
  return gauge({
    label:
      maxKg === null
        ? weightText(takeoffKg)
        : `${number(takeoffKg)} of ${weightText(maxKg)}`,
    class: [
      "w",
      simbrief !== null && maxKg !== null ? "both" : "",
      maxKg === null ? "bare" : "",
    ].join(" "),
    whole,
    parts: [
      { class: "w1", size: emptyKg },
      ...loads.map(({ kg }, i) => ({ class: grey(i), size: kg })),
      { class: "rest", size: fuelKg - trip },
      { class: "used", size: trip },
    ],
    marks: maxKg !== null && [
      takeoffKg > maxKg && overPart(takeoffKg, maxKg, whole),
      mark(
        maxKg,
        whole,
        "max",
        simbrief === null ? "maximum " : "SkyDemon ",
        number(maxKg),
      ),
      simbrief !== null &&
        mark(
          simbrief,
          whole,
          "max sim",
          `SimBrief ${number(simbrief)} `,
          h("b", { class: "badge full" }, signed(simbrief - maxKg), "\u00a0kg"),
        ),
    ],
  });
}

/**
 * The part of the bar that is over the maximum.
 *
 * @param {number} takeoffKg
 * @param {number} maxKg
 * @param {number} whole
 */
const overPart = (takeoffKg, maxKg, whole) =>
  h("i", {
    class: "lack",
    style: {
      left: percent(maxKg, whole),
      width: percent(takeoffKg - maxKg, whole),
    },
  });
