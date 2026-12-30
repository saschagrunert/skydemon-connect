/**
 * The ground below the flight, under the altitudes to pick: a hint, and no
 * check, so nothing here says that an altitude is clear of it, and the line
 * above still has the terrain among what nobody has checked.
 */

/** @import { Plan, TerrainLeg } from "../planner.d.ts" */

import { altitudeText, pointText } from "../draw/words.js";
import { h } from "./dom.js";
import { dot } from "./parts.js";
import { cut, feet, listed, unbroken } from "./text.js";

/** The least above the ground that isn't low, as the Go part has it, ft. */
const CLEAR = 1000;

/** @param {TerrainLeg} leg */
const levelOf = ({ levelFt, flightLevel }) =>
  altitudeText(levelFt, flightLevel ? "FL" : "ft");

/**
 * How far an altitude is above the ground, e.g. "only 600 ft above".
 *
 * @param {number} above
 */
function aboveWords(above) {
  if (above === 0) {
    return "no higher than";
  }
  if (above < 0) {
    return `${feet(-above)} below`;
  }
  return `${above < CLEAR ? "only " : ""}${feet(above)} above`;
}

/**
 * What to say of the ground, and whether the altitude picked is low above it,
 * null as long as the ground isn't loaded.
 *
 * @param {Pick<Plan, "terrain" | "points"> &
 *   { flown: Pick<Plan["flown"], "levels"> }} plan
 */
export function terrainWords({ terrain, points, flown }) {
  const { highest, tightest, low } = terrain;
  if (!highest || !tightest) {
    return null;
  }
  const isLow = tightest.above < CLEAR;
  const isEven = flown.levels.every((ft) => ft === flown.levels[0]);
  /** @param {TerrainLeg} leg */
  const legTo = ({ to }) => {
    const { id, coded } = points[to];
    return `the leg to ${cut(pointText({ id, coded }))}`;
  };
  const above = aboveWords(tightest.above);
  const others = listed(low);
  return {
    isLow,
    text: [
      `Highest ground within 5 NM: ${feet(highest.ft)}, on ${legTo(highest)}.`,
      tightest.to === highest.to
        ? `${levelOf(tightest)}${isEven ? "" : " there"} is ${above} it.`
        : `On ${legTo(tightest)}, ${levelOf(tightest)} is ${above} its highest ground, ${feet(tightest.ft)}.`,
      others &&
        `${isLow ? "Also less" : "Less"} than ${feet(CLEAR)} above ${isEven ? "it" : "the ground on a leg"}: ${others}.`,
      "Masts, cables, the climb and the descent aren't looked at.",
    ]
      .filter(Boolean)
      .join(" "),
  };
}

/**
 * The line of it.
 *
 * @param {Plan} plan
 */
export function terrainLine(plan) {
  const words = terrainWords(plan);
  return (
    words &&
    h(
      "p",
      { class: words.isLow ? "terrain low" : "terrain" },
      words.isLow && dot(),
      h("span", null, unbroken(words.text)),
    )
  );
}
