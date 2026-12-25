/**
 * How much a program knows of a flight, in the drawing's own terms: the
 * line above, its blocks below, one for each phase, as high as its burn.
 * What isn't known is dashed, or only an outline.
 */

/** @import { AircraftPage } from "../planner.d.ts" */

import { h, s } from "./dom.js";

/**
 * The burn an hour of each phase, null where it isn't known.
 *
 * @typedef {{ climb: number | null, cruise: number | null, descent: number | null }} Known
 */

// A flight of 100 by 40, climbing for a fifth of it: a scheme, stretched to
// the width there is. The end is 1,000 ft above the field, as in the
// drawing, and then down to it.
const GROUND = 40;
const LINES = {
  climb: "M2 40 6 32 10.5 24 15.5 16 21.5 8",
  cruise: "M21.5 8H88",
  descent: "M88 8 98 31V40",
};
/** Where the blocks begin and end. */
const BLOCKS = { climb: [2.5, 21], cruise: [22, 87.5], descent: [88.5, 97.5] };
/** How high a block is at most, and at least, to be seen as one. */
const HIGHEST = 18;
const LOWEST = 5;

/** The blocks' middle, below the ground. */
const MIDDLE = 57;

const PHASES = /** @type {const} */ (["climb", "cruise", "descent"]);

/**
 * What a program knows of the page's aircraft. Of SimBrief's a plan has the
 * cruise alone.
 *
 * @param {Pick<AircraftPage, "rows" | "performance">} page
 * @param {"skydemon" | "simbrief"} of whose
 * @returns {Known}
 */
export function knownOf({ rows, performance }, of) {
  const burn = rows.find((row) => row.what === "burn")?.[of][0];
  const own = of === "skydemon" ? performance : null;
  return {
    cruise: burn?.number ?? null,
    climb: own?.climb?.burnSeaLevel ?? null,
    descent: own?.descent?.burn ?? null,
  };
}

/**
 * The drawing. Both of a comparison take the same most, the highest burn of
 * all, so that a higher block is a higher burn.
 *
 * @param {Known} known
 * @param {number} most
 */
export function mini(known, most) {
  return h(
    "div",
    { class: "mini", "aria-hidden": "true" },
    s(
      "svg",
      { viewBox: "0 0 100 70", preserveAspectRatio: "none" },
      s("path", { class: "floor", d: `M0 ${GROUND}H100` }),
      PHASES.map((phase) => phaseParts(phase, known[phase], most)),
    ),
    h("span", null, wordsFor(known)),
  );
}

/**
 * @param {typeof PHASES[number]} phase
 * @param {number | null} burn
 * @param {number} most
 */
function phaseParts(phase, burn, most) {
  const [from, to] = BLOCKS[phase];
  const height =
    burn === null
      ? HIGHEST / 2
      : Math.max(LOWEST, (HIGHEST * burn) / (most || burn));
  return [
    s("path", { class: burn === null ? "gap" : "known", d: LINES[phase] }),
    s("rect", {
      class: `${burn === null ? "none" : "full"} ${phase}`,
      x: from,
      y: MIDDLE - height / 2,
      width: to - from,
      height,
      // As the drawing's, where the picture is as wide as it gets.
      rx: 0.9,
      ry: 2,
    }),
  ];
}

/** @param {Known} known */
function wordsFor({ climb, cruise, descent }) {
  if (cruise === null) {
    return "nothing yet";
  }
  if (climb === null && descent === null) {
    return "only the cruise";
  }
  return climb === null
    ? "no climb"
    : descent === null
      ? "no descent"
      : "the whole flight";
}

/**
 * The highest burn of several.
 *
 * @param {Known[]} all
 */
export const highest = (...all) =>
  Math.max(...all.flatMap((known) => Object.values(known).map((n) => n ?? 0)));
