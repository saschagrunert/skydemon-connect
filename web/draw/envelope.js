// The shape of a weight and balance envelope: what its limits are at a mass,
// and which of its lines is one of them. A place is [mm, kg], as the corners
// are. The figures beside it are the Go part's: here it is only drawn.

/** @import { ArmAndMass, BalanceLimit, Envelope } from "../planner.d.ts" */
/** @import { Attributes } from "./svg.js" */

import { clamp, lerp } from "./geometry.js";
import { isMass } from "./limits.js";
import { svg } from "./svg.js";

/** The foremost and the rearmost arm at a mass. @typedef {[number, number]} Span */

/** The size of the words beside an envelope. */
export const SMALL = 13;

/**
 * Words of that size.
 *
 * @param {number} x
 * @param {number} y the middle of its small letters
 * @param {string | Element[]} content
 * @param {Attributes} [attributes]
 */
export const words = (x, y, content, attributes = {}) =>
  svg(
    "text",
    { x, y: y + SMALL * 0.36, "font-size": SMALL, ...attributes },
    ...(typeof content === "string" ? [content] : content),
  );

/**
 * From where to where an envelope goes, and its top: the aircraft's maximum
 * weight where that is below the highest corner.
 *
 * @param {Envelope} envelope
 */
export function extentOf({ corners, maxKg }) {
  const arms = corners.map(([mm]) => mm);
  const masses = corners.map(([, kg]) => kg);
  const [lowest, highest] = [Math.min(...masses), Math.max(...masses)];
  return {
    fore: Math.min(...arms),
    aft: Math.max(...arms),
    lowest,
    highest,
    top: clamp(maxKg ?? highest, lowest, highest),
  };
}

/**
 * The limits at a place's mass: of an envelope with a hollow, which has more
 * than two there, those the place is between, or is nearest to.
 *
 * @param {ArmAndMass[]} corners
 * @param {ArmAndMass} place at a mass the envelope has
 * @returns {Span}
 */
export function limitsAt(corners, [mm, kg]) {
  const beyond = (/** @type {Span} */ [fore, aft]) =>
    Math.max(fore - mm, mm - aft);
  return spansAt(corners, kg).reduce((best, one) =>
    beyond(one) < beyond(best) ? one : best,
  );
}

/**
 * All limits at a mass. Where a line is level, as at a step, they are those
 * just above and those just below it.
 *
 * @param {ArmAndMass[]} corners
 * @param {number} kg
 * @returns {Span[]}
 */
function spansAt(corners, kg) {
  const above = /** @type {number[]} */ ([]);
  const below = /** @type {number[]} */ ([]);
  corners.forEach((one, i) => {
    const next = corners[(i + 1) % corners.length];
    const [low, high] = one[1] < next[1] ? [one, next] : [next, one];
    const arm = lerp(low[0], high[0], (kg - low[1]) / (high[1] - low[1]));
    if (low[1] <= kg && kg < high[1]) {
      above.push(arm);
    }
    if (low[1] < kg && kg <= high[1]) {
      below.push(arm);
    }
  });
  // Into the envelope by one line and out of it by the next.
  return [above, below].flatMap((arms) => {
    arms.sort((a, b) => a - b);
    return arms.flatMap((arm, i) =>
      i % 2 === 1 ? [/** @type {Span} */ ([arms[i - 1], arm])] : [],
    );
  });
}

/**
 * An envelope up to a mass.
 *
 * @param {ArmAndMass[]} corners
 * @param {number} top
 * @returns {ArmAndMass[]}
 */
export const upTo = (corners, top) =>
  corners.flatMap((one, i) => {
    const next = corners[(i + 1) % corners.length];
    const own = one[1] <= top ? [one] : [];
    if (one[1] <= top === next[1] <= top) {
      return own;
    }
    const share = (top - one[1]) / (next[1] - one[1]);
    return [...own, [lerp(one[0], next[0], share), top]];
  });

/**
 * The line of a limit, from corner to corner as far as it is that limit's,
 * steps and all: of several, the one at a place, which is on it.
 *
 * @param {ArmAndMass[]} corners
 * @param {BalanceLimit} limit
 * @param {ArmAndMass} place
 * @returns {ArmAndMass[]}
 */
export function lineOf(corners, limit, place) {
  if (isMass(limit)) {
    return limitsAt(corners, place).map((mm) => [mm, place[1]]);
  }
  const count = corners.length;
  const corner = (/** @type {number} */ i) => corners[(i + count) % count];
  // Which way round the corners go: on one side of it their masses rise.
  const turn = corners.reduce((sum, [mm, kg], i) => {
    const [mm2, kg2] = corner(i + 1);
    return sum + mm * kg2 - mm2 * kg;
  }, 0);
  const way = turn > 0 === (limit === "aft") ? 1 : -1;
  const rises = (/** @type {number} */ i) =>
    way * (corner(i + 1)[1] - corner(i)[1]);
  const away = (/** @type {number} */ i) => {
    const [[mm, kg], [mm2, kg2]] = [corner(i), corner(i + 1)];
    return place[1] < Math.min(kg, kg2) || place[1] > Math.max(kg, kg2)
      ? Infinity
      : Math.abs(lerp(mm, mm2, (place[1] - kg) / (kg2 - kg)) - place[0]);
  };
  const own = corners.map((_, i) => i).filter((i) => rises(i) > 0);
  if (own.length === 0) {
    return [];
  }
  let from = own.reduce((best, i) => (away(i) < away(best) ? i : best));
  let to = from;
  while (rises(from - 1) >= 0) {
    from--;
  }
  while (rises(to + 1) >= 0) {
    to++;
  }
  // A level line at an end of it is the top or the foot.
  while (rises(from) === 0) {
    from++;
  }
  while (rises(to) === 0) {
    to--;
  }
  return Array.from({ length: to - from + 2 }, (_, i) => corner(from + i));
}
