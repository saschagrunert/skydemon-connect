// The numbers, boxes and lines of the drawing.

/** @import { Box, Line } from "./types.d.ts" */

/**
 * The value between a and b, by share: a at 0, b at 1.
 *
 * @param {number} a
 * @param {number} b
 * @param {number} share
 */
export const lerp = (a, b, share) => a + (b - a) * share;

/**
 * value, at least least, at most most, which wins.
 *
 * @param {number} value
 * @param {number} least
 * @param {number} most
 */
export const clamp = (value, least, most) =>
  Math.min(most, Math.max(least, value));

/**
 * To a tenth, as fuel is shown.
 *
 * @param {number} value
 */
export const tenth = (value) => Math.round(value * 10) / 10;

/**
 * box, larger by px on all sides.
 *
 * @param {Box} box
 * @param {number} px
 * @returns {Box}
 */
export const grown = (box, px) => ({
  left: box.left - px,
  top: box.top - px,
  right: box.right + px,
  bottom: box.bottom + px,
});

/**
 * Whether two boxes overlap.
 *
 * @param {Box} a
 * @param {Box} b
 */
export const meets = (a, b) =>
  a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

/**
 * Whether a line is level: most are.
 *
 * @param {Line} line
 */
export const isLevel = (line) => line.y1 === line.y2;

/**
 * How far a place is from a line, which ends at its ends.
 *
 * @param {Line} line
 * @param {number} x
 * @param {number} y
 */
export function offLine({ x1, y1, x2, y2 }, x, y) {
  const [dx, dy] = [x2 - x1, y2 - y1];
  const all = dx * dx + dy * dy;
  const share =
    all > 0 ? clamp(((x - x1) * dx + (y - y1) * dy) / all, 0, 1) : 0;
  return Math.hypot(x - lerp(x1, x2, share), y - lerp(y1, y2, share));
}

/**
 * Whether a line touches a box.
 *
 * @param {Line} line
 * @param {Box} box
 */
export function crosses({ x1, y1, x2, y2 }, { left, top, right, bottom }) {
  if (
    Math.max(x1, x2) < left ||
    Math.min(x1, x2) > right ||
    Math.max(y1, y2) < top ||
    Math.min(y1, y2) > bottom
  ) {
    return false;
  }
  /** @type {(x: number, y: number) => boolean} */
  const inside = (x, y) => x >= left && x <= right && y >= top && y <= bottom;
  if (x1 === x2 || y1 === y2 || inside(x1, y1) || inside(x2, y2)) {
    return true;
  }
  // A slanted one touches it unless all corners are on one side of it.
  /** @type {(x: number, y: number) => boolean} */
  const side = (x, y) => (x2 - x1) * (y - y1) > (y2 - y1) * (x - x1);
  const first = side(left, top);
  return (
    side(right, top) !== first ||
    side(left, bottom) !== first ||
    side(right, bottom) !== first
  );
}

/**
 * The lines between places in a row.
 *
 * @param {[number, number][]} row
 * @returns {Line[]}
 */
export const linesThrough = (row) =>
  row.slice(1).map(([x2, y2], i) => {
    const [x1, y1] = row[i];
    return { x1, y1, x2, y2 };
  });

/**
 * How much of a level line lies above or below a box, px.
 *
 * @param {Line} line
 * @param {Box} box
 */
export const shared = (line, box) =>
  Math.min(box.right, Math.max(line.x1, line.x2)) -
  Math.max(box.left, Math.min(line.x1, line.x2));

/**
 * Pushes things that stand in a row apart, until there is gap between each
 * two, as far as from and to allow: x is a thing's middle, half its width.
 *
 * @template {{ x: number, half: number }} T
 * @param {T[]} things
 * @param {number} gap
 * @param {number} from
 * @param {number} to
 */
export function spread(things, gap, from, to) {
  for (const thing of things) {
    thing.x = clamp(thing.x, from + thing.half, to - thing.half);
  }
  // Each round moves two too close by half of what is missing: a push goes
  // on to the next ones in the rounds after, which end once none is.
  for (let round = 0, moved = true; moved && round < 200; round++) {
    moved = false;
    for (let i = 1; i < things.length; i++) {
      const [a, b] = [things[i - 1], things[i]];
      const missing = a.half + b.half + gap - (b.x - a.x);
      if (missing > 0.1) {
        moved = true;
        a.x = Math.max(from + a.half, a.x - missing / 2);
        b.x = Math.min(to - b.half, b.x + missing / 2);
      }
    }
  }
}
