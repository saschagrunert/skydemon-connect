// The wind of a flight: arrows with it or against it, as long as the wind
// is strong, in the place of the other altitudes' lines, and the same as a
// number beside each choice.

/** @import { Choice } from "../planner.d.ts" */
/** @import { Block, Box, Frame, Scene, Sky } from "./types.d.ts" */

import { atMinute, blocks } from "./flight.js";
import { round, svg, text, widthOf } from "./svg.js";

/** From how many knots on an arrow is as long as its column. */
const FULL = 40;
/** Below so many there is no telling which way a wind helps. */
const CALM = 1.5;

/** How wide the columns are that the arrows stand in, px. */
const COLUMNS = { rows: 48, keys: 33, blank: 33 };
/** The space between two arrows in a row, px. */
const APART = 8;
/** How far an arrow stands from the ends of its level part, px. */
const FROM_END = 9;
/** How far a column's middle is from the ends of a level part, at least. */
const SHARE = 0.36;
/** How far the pick's own rather move than give way to a symbol, px. */
const MOVES = [0, 7, -7, 12, -12, 17, -17];

/** @type {(tail: number) => string} */
export const windClass = (tail) =>
  Math.abs(tail) < CALM ? "fd-calm" : tail > 0 ? "fd-tail" : "fd-headwind";

/**
 * Whether the lines of the other choices are made of their wind: among the
 * altitudes, as other routes cross each other, and arrows on them, too.
 *
 * @param {Scene} scene
 */
export const isWindy = ({ question, windOf }) =>
  question === "altitude" && windOf !== null;

/**
 * The wind at a place of a level part: of the nearest place of that part
 * whose wind is known, as the next one may be at another altitude.
 *
 * @param {Choice} choice
 * @param {Block} block the level part
 * @param {number} nm
 * @returns {{ tail: number, from: number, kt: number } | null}
 */
function windIn(choice, block, nm) {
  const start = atMinute(choice, block.from).nm - 0.1;
  const end = atMinute(choice, block.to).nm + 0.1;
  const here = (choice.wind?.at ?? []).filter(
    ([at]) => at >= start && at <= end,
  );
  if (here.length === 0) {
    return null;
  }
  const [, tail, from, kt] = here.reduce((a, b) =>
    Math.abs(b[0] - nm) < Math.abs(a[0] - nm) ? b : a,
  );
  return { tail, from, kt };
}

/**
 * The wind after so many minutes, null but in level flight.
 *
 * @param {Choice} choice
 * @param {number} minutes
 */
export function windAt(choice, minutes) {
  const block = blocks(choice).find(
    ({ phase, from, to }) =>
      phase === "cruise" && minutes >= from && minutes <= to,
  );
  return block ? windIn(choice, block, atMinute(choice, minutes).nm) : null;
}

/**
 * An arrow around a place: its shaft tapers off to where it comes from. On
 * the pick's own line that is as thick as the line.
 *
 * @param {{ x: number, y: number }} place
 * @param {number} tail kt with the flight, below 0 against it
 * @param {{ most: number, size: number, isOwn: boolean }} how the length of
 *   the longest, and how many times as large as drawn it is
 * @returns {{ box: Box, element: SVGElement }}
 */
function arrow({ x, y }, tail, { most, size, isOwn }) {
  const of = `fd-wind ${windClass(tail)} ${isOwn ? "fd-own" : "fd-other"}`;
  if (Math.abs(tail) < CALM) {
    const r = (isOwn ? 2.6 : 1.6) * size;
    return {
      box: { left: x - r, right: x + r, top: y - r, bottom: y + r },
      element: svg("circle", { class: of, cx: x, cy: y, r }),
    };
  }
  const way = Math.sign(tail);
  const head = (isOwn ? 8 : 6.5) * size;
  const high = (isOwn ? 5.2 : 3.7) * size;
  const thick = (isOwn ? 1.7 : 1.1) * size;
  const end = isOwn ? thick / 2 : 0.15;
  const share = Math.min(1, Math.abs(tail) / FULL);
  const half = Math.max(head + 1.5, share * most) / 2;
  const [back, front] = [x - way * half, x + way * half];
  const neck = front - way * head;
  const d =
    `M${round(back)} ${round(y - end)}L${round(neck)} ${round(y - thick)}` +
    `V${round(y - high)}L${round(front)} ${round(y)}` +
    `L${round(neck)} ${round(y + high)}V${round(y + thick)}` +
    `L${round(back)} ${round(y + end)}Z`;
  return {
    box: { left: x - half, right: x + half, top: y - high, bottom: y + high },
    element: svg("path", { class: of, d }),
  };
}

/**
 * Where a minute of a flight stands, px, and which one is at a place.
 *
 * @typedef {{ xOf: (minutes: number) => number, minuteAt: (x: number) => number }} Clock
 */

/**
 * The drawing's own clock.
 *
 * @param {Frame} frame
 * @returns {Clock}
 */
export const clockOf = ({ x, left, scaleX }) => ({
  xOf: x,
  minuteAt: (at) => (at - left) / scaleX,
});

/**
 * The arrows of a choice on its level parts, in the same columns for all,
 * so that they stand above each other. One of the pick's that is too short
 * for a column has its arrow in its middle: without one it would seem calm.
 *
 * @param {Pick<Sky, "form" | "y"> & { left: number, width: number }} frame left is
 *   where the flight begins
 * @param {Clock} clock
 * @param {Choice} choice
 * @param {(box: Box) => boolean} isFree whether nothing else is there
 * @param {boolean} [isOwn] whether they are on the pick's line
 * @returns {SVGElement[]}
 */
export function windElements(frame, clock, choice, isFree, isOwn = false) {
  const { xOf, minuteAt } = clock;
  const step = COLUMNS[frame.form];
  const size = frame.form === "rows" ? 1 : 0.86;
  const how = { most: step - APART, size, isOwn };
  /** @type {SVGElement[]} */
  const elements = [];
  for (const block of blocks(choice)) {
    if (block.phase !== "cruise") {
      continue;
    }
    const a = xOf(block.from);
    const b = Math.min(xOf(block.to), frame.width);
    /** @type {(x: number, isWithin: (box: Box) => boolean) => boolean} */
    const blow = (x, isWithin) =>
      (isOwn ? MOVES : [0]).some((by) => {
        const at = x + by;
        if (at < a + FROM_END || at > b - FROM_END) {
          return false;
        }
        const { nm, ft } = atMinute(choice, minuteAt(at));
        const wind = windIn(choice, block, nm);
        const one = wind && arrow({ x: at, y: frame.y(ft) }, wind.tail, how);
        if (!one || !isWithin(one.box) || !isFree(one.box)) {
          return false;
        }
        elements.push(one.element);
        return true;
      });
    const before = elements.length;
    // None before what is in sight.
    const from = Math.max(a + step * SHARE, 0);
    const first = Math.ceil((from - frame.left) / step - 0.5);
    for (
      let x = frame.left + (Math.max(0, first) + 0.5) * step;
      x < b - step * SHARE;
      x += step
    ) {
      blow(x, () => true);
    }
    if (isOwn && elements.length === before) {
      blow((a + b) / 2, ({ left, right }) => left >= a && right <= b);
    }
  }
  return elements;
}

// ---- The number of a choice

/** The width of the arrow before the number, with the space behind, px. */
const SIGN = 11;

/**
 * The number, e.g. "15 kt", without its unit where there is no room.
 *
 * @param {number} tail
 * @param {boolean} [hasUnit]
 */
const markText = (tail, hasUnit = true) =>
  `${Math.abs(tail)}${hasUnit ? " kt" : ""}`;

/**
 * How wide windMark is, 0 for a choice without a wind.
 *
 * @param {Choice} choice
 * @param {number} size
 * @param {boolean} [hasUnit]
 */
export function markWidth({ wind }, size, hasUnit) {
  const tail = wind?.tail ?? null;
  return tail === null
    ? 0
    : SIGN + widthOf(markText(tail, hasUnit), size, true);
}

/**
 * The wind of a choice on average: an arrow, or a dot in calm air, then how
 * many knots it gives or takes. Nothing without level flight.
 *
 * @param {Choice} choice
 * @param {number} left
 * @param {number | null} right the edge the number ends at, null for one
 *   right behind the arrow
 * @param {number} y the baseline
 * @param {{ size: number, of: string, hasUnit?: boolean }} words of is the
 *   number's class
 * @returns {SVGElement[]}
 */
export function windMark({ wind }, left, right, y, { size, of, hasUnit }) {
  const tail = wind?.tail ?? null;
  if (tail === null) {
    return [];
  }
  const middle = y - size * 0.36;
  const way = Math.sign(tail);
  const place = { class: of, "font-size": size };
  const words = markText(tail, hasUnit);
  return [
    right === null
      ? text(left + SIGN, y, words, place)
      : text(right, y, words, { ...place, "text-anchor": "end" }),
    Math.abs(tail) < CALM
      ? svg("circle", {
          class: "fd-wind fd-calm",
          cx: left + 3.5,
          cy: middle,
          r: 1.6,
        })
      : svg("path", {
          class: `fd-wind ${windClass(tail)}`,
          d: `M${round(way > 0 ? left + 7 : left)} ${round(middle)}l${-way * 7}-4.4v8.8Z`,
        }),
  ];
}
