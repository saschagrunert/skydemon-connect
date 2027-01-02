/**
 * The ground below the flight, in words, as the drawing has it as hills: a
 * hint, and no check, so nothing here says that an altitude is clear of it, and
 * the line above has the obstacles among what nobody has checked, of which the
 * page knows some in Germany and none elsewhere.
 */

/** @import { FuelUnit, Plan } from "../planner.d.ts" */

import { CLEAR } from "../draw/hills.js";
import { faultsOf, isBlown } from "../draw/scene.js";
import { pointText } from "../draw/words.js";
import { h } from "./dom.js";
import { dot } from "./parts.js";
import { isCounted } from "./picks.js";
import { groundState } from "./state.js";
import { cut, feet, unbroken } from "./text.js";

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
 * How high the ground or an obstacle is, how far the flight is above it where
 * that is the least, and whether that is low, null as long as the ground isn't
 * loaded.
 *
 * @param {Pick<Plan, "terrain" | "points"> &
 *   { flown: Pick<Plan["flown"], "levels"> }} plan
 */
export function terrainWords({ terrain, points, flown }) {
  const { highest, obstacle, tightest } = terrain;
  if (highest === null || !tightest) {
    return null;
  }
  const isEven = flown.levels.every((ft) => ft === flown.levels[0]);
  const { id, coded } = points[tightest.to];
  const leg = isEven ? "" : ` on the leg to ${cut(pointText({ id, coded }))}`;
  /** @type {(isObstacle: boolean) => string} */
  const nameOf = (isObstacle) => (isObstacle ? "obstacle" : "ground");
  return {
    isLow: tightest.above < CLEAR,
    ground: `Highest ${nameOf(obstacle)} within 5 NM: ${feet(highest)}.`,
    brief: `${tightest.above < 0 ? "Below" : "No higher than"} the highest ${nameOf(tightest.obstacle)}${leg}`,
    above: `${aboveWords(tightest.above)} the highest ${nameOf(tightest.obstacle)} within 5 NM${leg}.`,
  };
}

/**
 * The words of it: to be seen only of a low flight whose drawing has a worse
 * word to say, see sentenceOf, or none. It shows the rest, which a screen
 * reader says here.
 *
 * @param {Plan} plan
 * @param {FuelUnit} unit
 */
export function terrainLine(plan, unit) {
  const words = terrainWords(plan);
  if (!words) {
    return null;
  }
  const { ground, above } = words;
  const mark = groundState(plan);
  const faults = Object.entries(faultsOf(plan.flown, unit));
  const isSaid =
    isCounted(plan) &&
    !isBlown(plan.flown) &&
    faults.every(([what, forms]) => what === "little" || forms.length === 0);
  return mark && !isSaid
    ? [
        h("p", { class: "sr" }, ground),
        h(
          "p",
          { class: "terrain" },
          dot(mark),
          h("span", null, unbroken(above)),
        ),
      ]
    : h("p", { class: "sr" }, `${ground} ${above}`);
}
