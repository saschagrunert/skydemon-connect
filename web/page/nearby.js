/**
 * Airfields near the destination, on the fuel's card of a flight without an
 * alternate: how far each is, whether the fuel gets there with the reserves, and
 * how much runway it leaves. They are only told: the alternate is SkyDemon's to
 * plan.
 */

/** @import { FuelUnit, Nearby, Plan } from "../planner.d.ts" */
/** @import { Child } from "./dom.js" */
/** @import { GoingOn } from "./trip.js" */

import { isLittle } from "../draw/scene.js";
import { h, s } from "./dom.js";
import { dot, heard, sign, tick } from "./parts.js";
import { m } from "./runwaywords.js";
import { fuelState } from "./state.js";
import { distance, fuel as fuelText } from "./text.js";

/**
 * Null without any.
 *
 * @param {Plan} plan
 * @param {object} about see About of fuel.js
 * @param {FuelUnit} about.unit
 * @param {boolean} about.isWindy
 * @param {GoingOn | null} about.goingOn
 * @returns {Child}
 */
export function nearbyPart(plan, { unit, isWindy, goingOn }) {
  const { nearby } = plan;
  if (nearby.length === 0) {
    return null;
  }
  // Without refuelling a later flight has less than its own file says.
  const isSure = fuelState(plan) === "ok" && !goingOn;
  return h(
    "div",
    { class: "near" },
    h("h3", null, "Alternates nearby"),
    h(
      "ul",
      { class: "nearby" },
      nearby.map((one) => chip(one, unit, isSure)),
    ),
    h("p", { class: "fine" }, nearbyWords(nearby, isWindy)),
  );
}

/**
 * @param {Nearby} one
 * @param {FuelUnit} unit
 * @param {boolean} isSure whether the flight itself has enough, and nothing
 *   about its fuel is open
 */
function chip(one, unit, isSure) {
  const { airfield, nm, track, leftM, lengthM, tight } = one;
  const { value, than } = fuelOf(one);
  const isShort = than !== "" && value < 0;
  const isLow = isShort || isLittle(one);
  const size = fuelText(Math.abs(value), unit);
  return h(
    "li",
    null,
    h("b", null, airfield.id),
    h("span", { class: "called" }, h("bdi", null, airfield.name)),
    h("span", null, pointer(track), distance(nm)),
    h(
      "span",
      null,
      isLow ? dot() : than === "the minimum" && (isSure ? tick() : dot("open")),
      than
        ? heard(
            `${isShort ? "−" : "+"}${size}`,
            `${size} ${isShort ? "below" : "above"} ${than}`,
          )
        : size,
    ),
    h(
      "span",
      null,
      tight ? dot() : sign("landing"),
      leftM === null
        ? heard(m(lengthM), `runway ${m(lengthM)} long`)
        : heard(
            m(leftM),
            `${m(leftM)} of runway left${tight ? ", tight" : ""}`,
          ),
    ),
  );
}

/**
 * The figure of an airfield's fuel, and than what it is more, or less below 0:
 * "" for what it takes to get there, where nobody knows what is aboard.
 *
 * @param {Nearby} one
 */
const fuelOf = ({ spare, left, fuel }) =>
  spare !== null
    ? { value: spare, than: "the minimum" }
    : left !== null
      ? { value: left, than: "empty tanks" }
      : { value: fuel, than: "" };

/**
 * What the figures are, and what nobody has looked at.
 *
 * @param {Nearby[]} nearby
 * @param {boolean} isWindy whether the flight is counted in a forecast
 */
export function nearbyWords(nearby, isWindy) {
  const [first] = nearby;
  const fuel = {
    "the minimum": "Fuel above the minimum",
    "empty tanks": "Fuel left there",
    "": "Fuel to get there",
  }[fuelOf(first).than];
  const runway = first.leftM === null ? "length of the runway" : "runway left";
  const isStill = isWindy && nearby.some(({ wind }) => !wind);
  return (
    `${fuel}${isStill ? " in still air" : ""} and ${runway}, dry and without ` +
    "wind. Weather, airspace and permission aren't checked."
  );
}

/**
 * Which way it is, north up.
 *
 * @param {number} track
 */
const pointer = (track) =>
  s(
    "svg",
    { class: "pointer", viewBox: "0 0 16 16", "aria-hidden": "true" },
    s("path", {
      d: "M8 1.5 13 14 8 11.2 3 14z",
      transform: `rotate(${track} 8 8)`,
    }),
  );
