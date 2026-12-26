/**
 * The weight's card: what makes it, against the maximum. SimBrief's own
 * maximum stands beside it where it planned with another one.
 */

/** @import { Plan, Weight } from "../planner.d.ts" */
/** @import { Child } from "./dom.js" */
/** @import { GoingOn } from "./trip.js" */

import { h } from "./dom.js";
import { gauge, key, mark, percent, row } from "./gauge.js";
import { dot, withoutRefuelling } from "./parts.js";
import { fuel, number, signed, weight as weightText } from "./text.js";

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
 * @param {Plan} plan
 * @param {string} change what to do where it is too heavy
 * @param {GoingOn | null} goingOn how it is without refuelling, see About of
 *   fuel.js
 * @returns {Child}
 */
export function weightCard({ weight, fuel: tanks }, change, goingOn) {
  if (!weight) {
    return h(
      "section",
      { class: "card kg" },
      h("h2", null, "Takeoff weight"),
      h(
        "p",
        { class: "fine" },
        "SkyDemon doesn't say what the aircraft or its fuel weighs.",
      ),
    );
  }
  const { emptyKg, loads, fuelKg, takeoffKg, landingKg } = weight;
  const over = overOf(weight);
  // What taxiing takes is gone by the takeoff. In too strong a wind the fuel
  // is only a part of the weight.
  const atTakeoff =
    tanks && fuel(Math.max(0, tanks.tanks - tanks.taxi), tanks.unit);
  return h(
    "section",
    { class: "card kg" },
    h("h2", null, "Takeoff weight"),
    bar(weight),
    h(
      "ul",
      { class: "rows" },
      row([key("w1"), "Empty"], [weightText(emptyKg)]),
      loads.map(({ name, kg }, i) =>
        row([key(grey(i)), name], [weightText(kg)]),
      ),
      row(
        // Its colours in the bar: without a landing there is but one.
        [
          key(landingKg === null ? "rest" : "mixed"),
          atTakeoff ? `Fuel, ${atTakeoff}` : "Fuel",
        ],
        [weightText(fuelKg)],
      ),
      row("Takeoff", [weightText(takeoffKg)], "sum"),
      over > 0 && row([dot(), "Over the maximum"], [weightText(over)]),
      landingKg !== null && row("At landing", [weightText(landingKg)], "soft"),
    ),
    over > 0 && h("p", { class: "fine" }, change),
    goingOn && goingOnPart(goingOn),
  );
}

/**
 * What it weighs with what the flight before leaves in the tanks.
 *
 * @param {GoingOn} goingOn
 * @returns {Child}
 */
function goingOnPart(goingOn) {
  const { after, isEmpty, takeoffKg } = goingOn;
  const over = overOf(goingOn);
  const words = [
    isEmpty ? NOTHING_LEFT : weightText(takeoffKg ?? 0),
    over > 0 && `, ${weightText(over)} over the maximum`,
  ];
  return (
    (isEmpty || takeoffKg !== null) &&
    h(
      "p",
      { class: over > 0 ? "fine look" : "fine" },
      withoutRefuelling(
        after,
        `${words.filter(Boolean).join("")}.`,
        over > 0 ? "amber" : null,
      ),
    )
  );
}

/** What there is to say of a flight whose fuel is gone before it. */
export const NOTHING_LEFT = "no fuel left";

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
