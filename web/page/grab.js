/** What of a route on a map a finger takes, see waymap.js. */

import { clamp } from "../draw/geometry.js";

/** How near to a leg a finger has to be, of how near to a point. */
const LEG = 0.6;

/** @typedef {{ x: number, y: number }} Spot px on the map */

/**
 * The point that a finger takes, by its place in the route, or the leg to that
 * one, null for neither: the nearest point within reach, else the nearest leg.
 * The ends can't be taken, and right at one a leg can't either.
 *
 * @param {Spot[]} points
 * @param {Spot} at
 * @param {number} reach px
 * @returns {{ i: number, isLeg: boolean } | null}
 */
export function grabbed(points, at, reach) {
  const far = points.map(({ x, y }) => Math.hypot(x - at.x, y - at.y));
  const last = points.length - 1;
  const inner = nearest(far.slice(1, last), reach);
  if (inner >= 0) {
    return { i: inner + 1, isLeg: false };
  }
  if (Math.min(far[0], far[last]) <= reach) {
    return null;
  }
  const leg = nearest(
    points.slice(1).map((to, i) => farFrom(points[i], to, at)),
    reach * LEG,
  );
  return leg >= 0 ? { i: leg + 1, isLeg: true } : null;
}

/**
 * Which is the least, and within reach, -1 for none.
 *
 * @param {number[]} all
 * @param {number} reach
 */
function nearest(all, reach) {
  const least = Math.min(...all);
  return least <= reach ? all.indexOf(least) : -1;
}

/**
 * How far a place is from a leg.
 *
 * @param {Spot} from
 * @param {Spot} to
 * @param {Spot} at
 */
function farFrom(from, to, at) {
  const [dx, dy] = [to.x - from.x, to.y - from.y];
  const all = dx * dx + dy * dy;
  const share =
    all > 0
      ? clamp(((at.x - from.x) * dx + (at.y - from.y) * dy) / all, 0, 1)
      : 0;
  return Math.hypot(from.x + share * dx - at.x, from.y + share * dy - at.y);
}
