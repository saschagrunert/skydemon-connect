/**
 * The alternate: which one, how far on from the destination, and what the
 * way there takes, beside the flight's other facts and on the fuel's card.
 */

/** @import { Airfield, Choice, FuelUnit, Plan, Route } from "../planner.d.ts" */
/** @import { Child } from "./dom.js" */

import { UNCOUNTED } from "../draw/scene.js";
import { h } from "./dom.js";
import { nb } from "./parts.js";
import { clock, distance, fuel, listed } from "./text.js";

/**
 * Whether the route has none, rather than one that a note tells is left out.
 *
 * @param {Plan} plan
 * @param {Pick<Route, "alternate">} route
 */
export const isWithout = ({ flown }, { alternate }) =>
  !alternate && !flown.uncounted.includes("alternate");

/**
 * What to call an alternate: its code or its name, else as a point of the
 * legs the place it is near, and only without one its position.
 *
 * @param {Airfield} alternate
 */
export const alternateName = ({ id, coded, name, near }) =>
  coded ? id : name || (near ? `near ${near}` : id);

/**
 * A part that belongs to the flight, but isn't counted: what it is called in
 * the fewest words, in a verdict, and in a sentence.
 *
 * @typedef {{ brief: string, name: string, way: string }} Uncounted
 */

/** @type {Record<Choice["uncounted"][number], Omit<Uncounted, "brief">>} */
const PARTS = {
  procedures: { name: "SID/STAR", way: "the way of a SID and a STAR" },
  SID: { name: "its SID", way: "the way of the SID" },
  STAR: { name: "its STAR", way: "the way of the STAR" },
  climb: { name: "its climb", way: "the climb" },
  alternate: { name: "the alternate", way: "the way to the alternate" },
};

/**
 * The parts the figures are without.
 *
 * @param {Pick<Choice, "uncounted">} flown
 * @returns {Uncounted[]}
 */
export const uncounted = (flown) =>
  flown.uncounted.map((one) => ({ brief: UNCOUNTED[one], ...PARTS[one] }));

/**
 * That they aren't counted, "" for none.
 *
 * @param {Uncounted[]} without
 */
export const uncountedWords = (without) =>
  without.length > 0
    ? `${listed(without.map(({ way }) => way))} ${without.length > 1 ? "aren't" : "isn't"} counted.`
    : "";

/**
 * How long the way there takes and what it burns, as counted here, else as
 * SimBrief has it for a plan of its own: that is of the aircraft it planned
 * with, and says nothing of another one.
 *
 * @param {Plan} plan
 * @param {Route} route
 * @param {FuelUnit} unit
 * @returns {string[]}
 */
function takes({ flown: { needed }, changed }, route, unit) {
  const simbrief = changed.includes("aircraft") ? null : route.simbrief;
  const minutes = needed?.alternate?.minutes ?? simbrief?.alternateMinutes;
  const burned = needed?.alternate ? needed.diversion : simbrief?.diversion;
  return [
    typeof minutes === "number" ? clock(minutes, true) : "",
    typeof burned === "number" ? fuel(burned, unit) : "",
  ].filter(Boolean);
}

/**
 * The alternate beside the flight's other facts, in a line of its own: null
 * without one.
 *
 * @param {Plan} plan
 * @param {Route} route
 * @param {FuelUnit} unit
 * @returns {Child}
 */
export function alternateFact(plan, route, unit) {
  const { alternate, onward } = route;
  if (!alternate) {
    return null;
  }
  const { coded, name } = alternate;
  const more = takes(plan, route, unit);
  const isTheirs = more.length > 0 && !plan.flown.needed;
  return h(
    "p",
    { class: "alternate" },
    "Alternate ",
    nb(alternateName(alternate)),
    coded && name && h("span", { class: "field" }, " ", h("bdi", null, name)),
    `, ${distance(onward ?? 0)}`,
    h(
      "span",
      // A position, or the name of a place, nearly fills a phone's line.
      { class: !coded && !name && "takes" },
      ["", ...more].join(", "),
      isTheirs && " by SimBrief",
    ),
  );
}

/**
 * Leaves the name of the alternate to the card where the line of its other
 * facts has no room for it, or, of one without either, the time and the fuel.
 *
 * @param {HTMLElement} head
 */
export function fitAlternate(head) {
  const line = head.querySelector(".alternate");
  line?.classList.remove("short", "least");
  for (const less of ["short", "least"]) {
    if (line && line.scrollWidth > line.clientWidth) {
      line.classList.add(less);
    }
  }
}

/**
 * The alternate on the fuel's card where the way there isn't counted: seen
 * only where the line at the top had no room for all of it, see .echo in
 * style/head.css.
 *
 * @param {Plan} plan
 * @param {Route} route
 * @param {FuelUnit} unit
 * @returns {Child}
 */
export function alternateWords(plan, route, unit) {
  const { alternate, onward, simbrief } = route;
  if (!alternate) {
    return (
      isWithout(plan, route) &&
      h("p", { class: "fine" }, "No alternate planned.")
    );
  }
  const its = simbrief ? takes(plan, route, unit) : [];
  return h(
    "p",
    { class: "fine look echo" },
    "Alternate ",
    nb(alternateName(alternate)),
    alternate.coded && alternate.name && [", ", h("bdi", null, alternate.name)],
    `, ${distance(onward ?? 0)} on`,
    its.length > 0 && `: SimBrief plans ${its.join(" and ")} there`,
    ".",
  );
}
