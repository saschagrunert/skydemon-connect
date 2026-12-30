/**
 * The ground below the flight, in words, as the drawing has it as hills: a
 * hint, and no check, so nothing here says that an altitude is clear of it, and
 * the line above still has the terrain among what nobody has checked.
 */

/** @import { Plan } from "../planner.d.ts" */

import { pointText } from "../draw/words.js";
import { h } from "./dom.js";
import { dot } from "./parts.js";
import { cut, feet, unbroken } from "./text.js";

/** The least above the ground that isn't low, as hills.js has it, ft. */
const CLEAR = 1000;

/**
 * How far an altitude is above the ground, e.g. "Only 600 ft above".
 *
 * @param {number} above
 */
function aboveWords(above) {
  if (above === 0) {
    return "No higher than";
  }
  if (above < 0) {
    return `${feet(-above)} below`;
  }
  return `${above < CLEAR ? "Only " : ""}${feet(above)} above`;
}

/**
 * How high the ground is, how far the flight is above it where it is the least,
 * and whether that is low, null as long as the ground isn't loaded.
 *
 * @param {Pick<Plan, "terrain" | "points"> &
 *   { flown: Pick<Plan["flown"], "levels"> }} plan
 */
export function terrainWords({ terrain, points, flown }) {
  const { highest, tightest } = terrain;
  if (highest === null || !tightest) {
    return null;
  }
  const isEven = flown.levels.every((ft) => ft === flown.levels[0]);
  const { id, coded } = points[tightest.to];
  const leg = isEven ? "" : ` on the leg to ${cut(pointText({ id, coded }))}`;
  return {
    isLow: tightest.above < CLEAR,
    ground: `Highest ground within 5 NM: ${feet(highest)}.`,
    above: `${aboveWords(tightest.above)} the highest ground within 5 NM${leg}.`,
  };
}

/**
 * The words of it: to be seen only of a low flight, as the drawing shows the
 * rest, which a screen reader says here.
 *
 * @param {Plan} plan
 */
export function terrainLine(plan) {
  const words = terrainWords(plan);
  if (!words) {
    return null;
  }
  const { isLow, ground, above } = words;
  return [
    h("p", { class: "sr" }, isLow ? ground : `${ground} ${above}`),
    isLow &&
      h("p", { class: "terrain" }, dot(), h("span", null, unbroken(above))),
  ];
}
