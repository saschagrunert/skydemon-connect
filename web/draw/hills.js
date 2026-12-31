// The ground along the flight, as hills below its line: the highest within a
// few NM of each place, as Ground has it.

/** @import { Choice, Ground } from "../planner.d.ts" */
/** @import { Candidate, Frame, Shape } from "./types.d.ts" */
/** @import { Places } from "./places.js" */

import { clamp, lerp } from "./geometry.js";
import { alongOf, perNM } from "./shape.js";
import { svg, through } from "./svg.js";
import { number } from "./words.js";

/** The least above the ground that isn't low, as terrain.js has it, ft. */
export const CLEAR = 1000;

/** A mountain before the height of the highest hill. */
const PEAK = "▲ ";

/**
 * The hills, and in amber what of them is less than CLEAR below the altitude
 * of the leg above it, or how high the flight gets below that.
 *
 * @param {Frame} frame
 * @param {Choice} pick
 * @param {Shape | null} shape null where the aircraft isn't known
 * @param {Ground} ground
 */
export function hillElements(frame, pick, shape, ground) {
  const tops = topsOf(frame, pick, shape, ground);
  if (tops.length === 0) {
    return [];
  }
  const most = pick.reached ? Infinity : Math.floor(pick.top / 100) * 100;
  const caps = pick.levels.flatMap((level, i) => {
    const [from, to] = [pick.points[i].nm, pick.points[i + 1].nm];
    const over = tops.filter(
      (_, k) => ground.nm[k] >= from && ground.nm[k] <= to,
    );
    const low = frame.y(Math.min(level, most) - CLEAR);
    return capsOf(over, clamp(low, frame.sky, frame.axis));
  });
  return [
    svg("path", { d: areaOf(tops, frame.axis) }),
    ...caps.flatMap(({ y, row }) => [
      svg("path", { class: "fd-steep", d: areaOf(row, y) }),
      svg("path", { class: "fd-ridge", d: through(row) }),
    ]),
  ];
}

/**
 * The outline of the hills, px: within the sky, whose height is that of the
 * altitudes.
 *
 * @param {Frame} frame
 * @param {Choice} pick
 * @param {Shape | null} shape
 * @param {Ground} ground
 * @returns {[number, number][]}
 */
function topsOf(frame, pick, shape, { nm, ft }) {
  const per = perNM(frame, pick);
  const along = shape && alongOf(pick, shape);
  return nm.map((far, i) => [
    frame.x(along ? along(far)[0] : far * per),
    clamp(frame.y(ft[i]), frame.sky, frame.axis),
  ]);
}

/**
 * The path around what is between an outline and a height.
 *
 * @param {[number, number][]} tops
 * @param {number} y
 */
const areaOf = (tops, y) =>
  through([[tops[0][0], y], ...tops, [tops[tops.length - 1][0], y]]) + "Z";

/**
 * The parts of an outline above a height.
 *
 * @param {[number, number][]} tops
 * @param {number} y
 */
export function capsOf(tops, y) {
  /** @type {{ y: number, row: [number, number][] }[]} */
  const caps = [];
  tops.forEach((top, i) => {
    const before = tops[i - 1];
    const [isIn, wasIn] = [top[1] < y, before?.[1] < y];
    if (isIn && !wasIn) {
      caps.push({ y, row: before ? [crossing(before, top, y)] : [] });
    }
    if (isIn) {
      caps[caps.length - 1].row.push(top);
    } else if (wasIn) {
      caps[caps.length - 1].row.push(crossing(before, top, y));
    }
  });
  return caps;
}

/** @type {(a: [number, number], b: [number, number], y: number) => [number, number]} */
const crossing = ([x1, y1], [x2, y2], y) => [
  lerp(x1, x2, (y - y1) / (y2 - y1)),
  y,
];

/**
 * Sets the height of the highest hill at it, where nothing else is.
 *
 * @param {Places} places
 * @param {Choice} pick
 * @param {Shape | null} shape
 * @param {Ground} ground
 */
export function setPeak(places, pick, shape, ground) {
  const { frame } = places;
  const { small } = frame;
  const most = Math.max(...ground.ft);
  const first = ground.ft.indexOf(most);
  if (most <= 0 || first < 0) {
    return;
  }
  let last = first;
  while (ground.ft[last + 1] === most) {
    last++;
  }
  const tops = topsOf(frame, pick, shape, ground);
  const [from, y] = tops[first];
  const [to] = tops[last];
  const words = `${PEAK}${number(most)} ft`;
  /** @type {Candidate[]} */
  const candidates = [];
  // Rather right below its top than on it, else deeper in the hill, and rather
  // in its middle.
  const rows = [
    [0, y + small + 2],
    [1, y - 4],
  ];
  for (let base = y + small + 8; base < frame.axis; base += 6) {
    rows.push([2 + (base - y) / 40, base]);
  }
  for (const [cost, base] of rows) {
    for (let px = -40; px <= 40; px += 4) {
      const x = clamp((from + to) / 2 + px, from - 20, to + 20);
      candidates.push({
        cost: cost + Math.abs(px) / 40,
        x,
        y: base,
        words,
        anchor: "middle",
      });
    }
  }
  places.place(candidates, { size: small });
}
