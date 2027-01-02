// The ground along the flight, as hills below its line, and what stands on them:
// the highest within a few NM of each place, as Ground has it.

/** @import { Choice, Ground } from "../planner.d.ts" */
/** @import { Box, Candidate, Shape, Sky } from "./types.d.ts" */
/** @import { Places } from "./places.js" */

import { clamp, lerp } from "./geometry.js";
import { alongOf, perNM } from "./shape.js";
import { svg, through } from "./svg.js";
import { bad, number, warning } from "./words.js";

/** The least above the ground that isn't low, ft. */
export const CLEAR = 1000;

/** How far a place of the ground may be from a point it is at, NM. */
const AT_POINT = 0.06;

/** What a word of the sky costs all in the hills, see hillCost. */
const IN_HILL = 4;

/**
 * The highest a choice gets, down to a hundred feet, as it is only about as
 * high as that, Infinity where it reaches its altitudes.
 *
 * @param {Choice} pick
 */
const mostOf = (pick) =>
  pick.reached ? Infinity : Math.floor(pick.top / 100) * 100;

/**
 * How far a choice's altitudes are above the ground, or an obstacle on it, where
 * that is the least, ft, below 0 that is higher, null as long as nobody knows it:
 * as Go has it of the flight as picked, see TerrainLeg.
 *
 * @param {Choice} choice
 * @param {Ground} ground of its route
 */
export const aboveGround = (choice, ground) =>
  leastOver(choice, ground)?.above ?? null;

/**
 * The same with whether it is an obstacle, and nothing of the ground as high.
 *
 * @param {Choice} choice
 * @param {Ground} ground of its route
 */
export function leastOver(choice, { nm, ft, hills }) {
  const { points, heights } = choice;
  const most = mostOf(choice);
  const all = heights.flatMap((height, i) =>
    ft
      .map((top, k) => ({
        above: Math.min(height, most) - top,
        isObstacle: top > (hills[k] ?? top),
      }))
      .filter(
        (_, k) =>
          nm[k] >= points[i].nm - AT_POINT &&
          nm[k] <= points[i + 1].nm + AT_POINT,
      ),
  );
  // Not all as arguments: a call takes only so many, and a link may bring a
  // route of any length.
  return all.length > 0
    ? all.reduce((least, one) =>
        one.above < least.above ||
        (one.above === least.above && !one.isObstacle)
          ? one
          : least,
      )
    : null;
}

/**
 * How high the ground alone is at each of its places.
 *
 * @param {Ground} ground
 */
export const hillsOf = ({ ft, hills }) => (hills.length > 0 ? hills : ft);

/**
 * The mark of a flight so far above the ground, null for none: a hint, which
 * never says that an altitude is clear.
 *
 * @param {number | null} above
 */
export const groundMark = (above) =>
  above === null || above >= CLEAR ? null : above > 0 ? warning : bad;

/**
 * A mountain before the height of the highest hill, or an obstacle as charts
 * have it.
 */
const PEAK = "▲ ";
const MAST = "Λ ";

/**
 * The hills, the obstacles on them, and in amber what of them is less than CLEAR
 * below the altitude of the leg above it, or how high the flight gets below
 * that, in red what is as high as that, or higher.
 *
 * @param {Sky} frame
 * @param {Choice} pick
 * @param {Shape | null} shape null where the aircraft isn't known
 * @param {Ground} ground
 */
export function hillElements(frame, pick, shape, ground) {
  const tops = topsOf(frame, pick, shape, ground);
  if (tops.length === 0) {
    return [];
  }
  const most = mostOf(pick);
  /** @type {(less: number) => ReturnType<typeof capsOf>} */
  const capsFrom = (less) =>
    pick.heights.flatMap((height, i) => {
      const [from, to] = [pick.points[i].nm, pick.points[i + 1].nm];
      const over = tops.filter(
        (_, k) => ground.nm[k] >= from && ground.nm[k] <= to,
      );
      const low = frame.y(Math.min(height, most) - less);
      return capsOf(over, clamp(low, frame.sky, frame.axis));
    });
  // The hill is torn off where it is higher than the sky.
  const torn = tornTops(frame, tops);
  const hasMasts = ground.hills.length > 0;
  const hills = hasMasts
    ? topsOf(frame, pick, shape, { ...ground, ft: hillsOf(ground) })
    : tops;
  return [
    ...(hasMasts
      ? [svg("path", { class: "fd-masts", d: areaOf(tops, frame.axis) })]
      : []),
    svg("path", { d: areaOf(hills, frame.axis) }),
    // Not where it is as low as the axis, whose line that is.
    ...capsOf(hills, frame.axis).map(({ row }) =>
      svg("path", { class: "fd-rim", d: through(row) }),
    ),
    ...capsFrom(CLEAR).flatMap(({ y, row }) => [
      svg("path", { class: "fd-steep", d: areaOf(row, y) }),
      svg("path", { class: "fd-ridge", d: through(row) }),
    ]),
    ...capsFrom(0).flatMap(({ y, row }) => [
      svg("path", { class: "fd-under", d: areaOf(row, y) }),
      svg("path", { class: "fd-ridge fd-over", d: through(row) }),
    ]),
    ...torn.map((d) => svg("path", { class: "fd-torn", d })),
  ];
}

/** How wide and how high a tooth of a hill's torn edge is, px. */
const TOOTH = { width: 5, height: 4 };

/**
 * The jagged edges of what is higher than the sky, which is cut off there:
 * without them it looks like a plateau.
 *
 * @param {Sky} frame
 * @param {[number, number][]} tops
 */
function tornTops({ sky }, tops) {
  /** @type {[number, number][]} */
  const spans = [];
  tops.forEach(([x, y], i) => {
    if (y > sky) {
      return;
    }
    if (i > 0 && tops[i - 1][1] <= sky) {
      spans[spans.length - 1][1] = x;
    } else {
      spans.push([x, x]);
    }
  });
  return spans
    .filter(([from, to]) => to - from >= 2 * TOOTH.width)
    .map(([from, to]) => {
      const count = Math.round((to - from) / TOOTH.width);
      /** @type {[number, number][]} */
      const teeth = Array.from({ length: count + 1 }, (_, i) => [
        lerp(from, to, i / count),
        sky + (i % 2) * TOOTH.height,
      ]);
      return areaOf(teeth, sky - TOOTH.height / 2);
    });
}

/**
 * The outline of the hills and their obstacles, px: within the sky, whose
 * height is that of the altitudes.
 *
 * @param {Sky} frame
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
 * Says what words of the sky cost more the deeper they are in the hills: they
 * are harder to read there, and seem to be of the ground.
 *
 * @param {Sky} frame
 * @param {Choice} pick
 * @param {Shape | null} shape
 * @param {Ground} ground
 * @returns {(box: Box) => number}
 */
export function hillCost(frame, pick, shape, ground) {
  const tops = topsOf(frame, pick, shape, ground);
  return ({ left, right, top, bottom }) => {
    const highest = tops.reduce((high, [x, y], i) => {
      const [before, first] = tops[i - 1] ?? [x, y];
      return before < right && x > left ? Math.min(high, first, y) : high;
    }, bottom);
    return IN_HILL * clamp((bottom - highest) / (bottom - top), 0, 1);
  };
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
 * The highest of the ground, or what stands on it: from which of its places to
 * which, how it is told, and the class of that, null where nobody knows it.
 *
 * @param {Choice} pick
 * @param {Ground} ground
 */
export function peakOf(pick, ground) {
  const most = ground.ft.reduce((high, ft) => Math.max(high, ft), 0);
  const first = ground.ft.indexOf(most);
  if (most <= 0) {
    return null;
  }
  let last = first;
  while (ground.ft[last + 1] === most) {
    last++;
  }
  const isHill = hillsOf(ground).includes(most);
  return {
    ...{ first, last, isHill },
    words: `${isHill ? PEAK : MAST}${number(most)} ft`,
    of: classes(groundMark(aboveGround(pick, ground))),
  };
}

/**
 * Sets the height of the highest hill at it, where nothing else is, or as
 * near to that as there is room: it is always told. It has the mark's colour
 * where the flight is low there.
 *
 * @param {Places} places
 * @param {Choice} pick
 * @param {Shape | null} shape
 * @param {Ground} ground
 */
export function setPeak(places, pick, shape, ground) {
  const { frame } = places;
  const { small } = frame;
  const peak = peakOf(pick, ground);
  if (!peak) {
    return;
  }
  const tops = topsOf(frame, pick, shape, ground);
  const { first, last, words, of } = peak;
  const [from, y] = tops[first];
  const [to] = tops[last];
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
  if (places.place(candidates, { size: small, of })) {
    return;
  }
  // Rather beside the hill than nowhere, and rather across a line than that.
  const middle = (from + to) / 2;
  const anywhere = () => {
    /** @type {Candidate[]} */
    const all = [];
    for (let base = frame.sky + small + 2; base < frame.axis; base += 4) {
      for (let px = 0; px <= frame.width / 2; px += 6) {
        for (const x of [middle - px, middle + px]) {
          // Up in the sky it would seem to be of an altitude there.
          const off = base < y ? (y - base) / 10 : (base - y) / 40;
          const cost = px / 20 + off;
          all.push({ cost, x, y: base, words, anchor: "middle" });
        }
      }
    }
    return all;
  };
  if (!places.place(anywhere(), { size: small, of })) {
    places.place(anywhere(), { size: small, of, crosses: true });
  }
}

/**
 * The class of the highest hill's height by the mark of the flight above it.
 *
 * @param {ReturnType<typeof groundMark>} mark
 */
const classes = (mark) =>
  `fd-peak${mark === bad ? " fd-over" : mark ? " fd-near" : ""}`;
