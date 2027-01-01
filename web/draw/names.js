// The names of the points in one row below the clock, and the miles
// between them.

/** @import { Choice, ChoicePoint } from "../planner.d.ts" */
/** @import { Frame, PointName, Scene } from "./types.d.ts" */

import { spanOf } from "./frame.js";
import { spread } from "./geometry.js";
import { shapeOf, spotsOf } from "./shape.js";
import { CROWD } from "./sky.js";
import { cut, round, sharp, svg, text, widthOf } from "./svg.js";
import { miles } from "./words.js";

/** How far a point may be beside its name, px. */
const BESIDE = 14;
/** The gap between two names, px, and the least one. */
const GAP = 9;
const LEAST_GAP = 8;
/** The widest name, px: a longer one is cut. */
const WIDEST = 110;

/**
 * The names that have room, each near its point. In a crowd the ones that
 * are closest together stay out, those of points without a name, and of a
 * SID's or a STAR's, before all others, and among very many all of those: the
 * table of legs has them.
 *
 * @param {Frame} frame
 * @param {Scene} scene
 * @returns {PointName[]}
 */
export function pointNames(frame, scene) {
  const { pick } = scene;
  const { points } = pick;
  const words = points.map((point) => nameOf(frame, point));
  /** @type {(xs: number[], ids: number[]) => PointName[] | null} */
  const fitted = (xs, ids) => {
    const names = ids.map((at) => ({ at, ...words[at], x: xs[at] }));
    spread(names, GAP, rowStart(frame), rowEnd(frame));
    const fits = names.every(({ at, x, half }, i) => {
      const before = names[i - 1];
      return (
        Math.abs(x - xs[at]) <= half + BESIDE &&
        (!before || x - before.x >= half + before.half + LEAST_GAP)
      );
    });
    return fits || ids.length < 3 ? names : null;
  };

  const same = sameWay(scene);
  const places = same.map((choice) => placesOf(frame, scene, choice));
  let ids = points.map((_, i) => i);
  let crowded = places.find((xs) => !fitted(xs, ids));
  if (crowded && points.length > CROWD) {
    ids = ids.filter((i) => isEnd(points, i) || isNamed(points[i]));
    crowded = places.find((xs) => !fitted(xs, ids));
  }
  while (crowded) {
    const out = closest(crowded, ids, points);
    ids = ids.filter((i) => i !== out);
    crowded = places.find((xs) => !fitted(xs, ids));
  }
  return fitted(places[same.indexOf(pick)], ids) ?? [];
}

/**
 * The choices of the pick's route, it too: a name that has room in one but
 * not in another would come and go with a pick.
 *
 * @param {Scene} scene
 */
function sameWay({ pick, list }) {
  /** @type {(choice: Choice) => string} */
  const way = (choice) =>
    choice.points.map((point) => `${point.id} ${point.nm}`).join();
  return list.filter((choice) => way(choice) === way(pick));
}

/**
 * Where the points of a choice stand once it is picked.
 *
 * @param {Frame} frame
 * @param {Scene} scene
 * @param {Choice} choice
 */
function placesOf(frame, scene, choice) {
  if (choice.path.length === 0) {
    // From end to end as it is, see perNM.
    return spotsOf(frame, choice, null).map(({ x }) => x);
  }
  const longer = frame.span / spanOf(frame, scene, choice);
  return spotsOf(frame, choice, shapeOf(frame, choice)).map(
    ({ x }) => frame.left + (x - frame.left) * longer,
  );
}

/** What a point with a name has ahead of one without, more than any room, px. */
const NAMED = 10_000;

/** @type {(points: ChoicePoint[], i: number) => boolean} */
const isEnd = (points, i) => i === 0 || i === points.length - 1;

/**
 * Whether a point has a name to keep, not one of a SID or a STAR alone.
 *
 * @param {ChoicePoint} point
 */
const isNamed = ({ coded, extra }) => coded && !extra;

/**
 * The point that stands closest to its neighbours among ids: one without a
 * name, or of a SID or a STAR, before all others, and a radio aid last, as many
 * a route is named by one.
 *
 * @param {number[]} xs
 * @param {number[]} ids
 * @param {ChoicePoint[]} points
 */
function closest(xs, ids, points) {
  let [out, least] = [ids[1], Infinity];
  for (let k = 1; k < ids.length - 1; k++) {
    const room =
      Math.min(xs[ids[k]] - xs[ids[k - 1]], xs[ids[k + 1]] - xs[ids[k]]) +
      (isNamed(points[ids[k]]) ? NAMED : 0) +
      (points[ids[k]].kind === "Radio aid" ? 6 : 0);
    if (room < least) {
      [out, least] = [ids[k], room];
    }
  }
  return out;
}

/**
 * How a point is called in the row.
 *
 * @param {Frame} frame
 * @param {ChoicePoint} point
 */
function nameOf(frame, point) {
  const quiet = !isNamed(point);
  const size = quiet ? frame.small : frame.size;
  const bold = isBold(point);
  const words = cut(point.id, WIDEST, size, bold);
  return { words, quiet, half: widthOf(words, size, bold) / 2 };
}

/** @param {ChoicePoint} point */
const isBold = (point) => point.kind === "Aerodrome" && point.coded;

/**
 * Where the names may start: not below the head of the wind's column.
 *
 * @param {Frame} frame
 */
const rowStart = ({ rows }) => (rows?.wind ? rows.wind.right + 12 : 0);

/**
 * Where the row ends: before the head of the first column of figures.
 *
 * @param {Frame} frame
 */
const rowEnd = (frame) =>
  frame.rows
    ? frame.rows.time - widthOf("Time", frame.small) - 24
    : frame.width;

/**
 * The elements of the names, each with a line to its point, and of the
 * miles between two neighbours, where there is room.
 *
 * @param {Frame} frame
 * @param {ChoicePoint[]} points
 * @param {number[]} xs where the points stand
 * @param {PointName[]} names
 */
export function nameElements(frame, points, xs, names) {
  const middle = { "text-anchor": "middle" };
  const elements = names.flatMap(({ at, words, quiet, x, half }) => [
    text(x, frame.names, words, {
      class: quiet ? "fd-d" : isBold(points[at]) ? "fd-bold" : null,
      ...middle,
      "font-size": quiet ? frame.small : null,
    }),
    svg("path", { class: "fd-lead", d: tie(frame, xs[at], x, half) }),
  ]);
  if (frame.rows) {
    names.forEach((name, i) => {
      const before = names[i - 1];
      if (!before || name.at !== before.at + 1) {
        return;
      }
      const from = before.x + before.half;
      const to = name.x - name.half;
      const words = `${miles(points[name.at].leg)} NM`;
      if (widthOf(words, frame.small) + 14 <= to - from) {
        elements.push(
          text((from + to) / 2, frame.names, words, {
            class: "fd-d",
            ...middle,
            "font-size": frame.small,
          }),
        );
      }
    });
  }
  return elements;
}

/**
 * The short line from a point down to its name, upright where the name
 * stands below it.
 *
 * @param {Frame} frame
 * @param {number} x the point's
 * @param {number} middle the name's
 * @param {number} half
 */
function tie(frame, x, middle, half) {
  const top = Math.round(frame.axis) + 1;
  // To the middle of a name that is hardly wider than the line.
  const room = Math.max(half - 4, 0);
  const to = Math.min(Math.max(x, middle - room), middle + room);
  return Math.abs(to - x) < 1.5
    ? `M${sharp(x)} ${top}V${top + 9}`
    : `M${round(x)} ${top}L${round(to)} ${top + 9}`;
}
