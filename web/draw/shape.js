// The pick's line and blocks as they stand, or on their way to another
// pick's: one flight changes into the next within a quarter of a second.

/** @import { Choice } from "../planner.d.ts" */
/** @import { Block, Frame, Shape, Sky } from "./types.d.ts" */

import {
  atDistance,
  blocks,
  emptyAt,
  lasts,
  levelsOf,
  samples,
} from "./flight.js";
import { clamp, lerp } from "./geometry.js";

/**
 * The shape of a flight as it stands.
 *
 * @param {Frame} frame
 * @param {Choice} choice
 * @returns {Shape}
 */
export function shapeOf(frame, choice) {
  const end = lasts(choice);
  return {
    scaleX: frame.scaleX,
    left: frame.left,
    line: samples(choice),
    strip: blocks(choice),
    dry: emptyAt(choice) ?? end,
    end,
  };
}

/**
 * The shape between two, at a share of the way, in the second one's scale:
 * it begins where the first one stands, also where the clock moves.
 *
 * @param {Shape} from
 * @param {Shape} to
 * @param {number} share
 * @returns {Shape}
 */
export function between(from, to, share) {
  /** @type {(minutes: number) => number} */
  const moved = (minutes) =>
    (from.left + minutes * from.scaleX - to.left) / to.scaleX;
  /** @type {(a: number, b: number) => number} */
  const minute = (a, b) => lerp(moved(a), b, share);
  /** @type {(a: Block, b: Block) => Block} */
  const block = (a, b) => ({
    ...b,
    from: minute(a.from, b.from),
    to: minute(a.to, b.to),
    burn: lerp(a.burn, b.burn, share),
  });
  // Where the phases aren't the same, the blocks change at half the way.
  const alike =
    from.strip.length === to.strip.length &&
    from.strip.every((one, i) => one.phase === to.strip[i].phase);
  const strip = alike
    ? from.strip.map((one, i) => block(one, to.strip[i]))
    : share < 0.5
      ? from.strip.map((one) => ({
          ...one,
          from: moved(one.from),
          to: moved(one.to),
        }))
      : to.strip;
  return {
    scaleX: to.scaleX,
    left: to.left,
    line: from.line.map(([minutes, ft], i) => [
      minute(minutes, to.line[i][0]),
      lerp(ft, to.line[i][1], share),
    ]),
    strip,
    dry: minute(from.dry, to.dry),
    end: minute(from.end, to.end),
  };
}

/**
 * How much of the clock a NM of a flight without minutes is: one of its NM
 * where the aircraft isn't known, else, of a flight the wind is too strong
 * for, so much that it goes from end to end of the others' clock.
 *
 * @param {Sky} frame
 * @param {Choice} choice
 */
export const perNM = (frame, { dist }) =>
  frame.form === "blank" ? 1 : frame.span / (dist || 1);

/**
 * The parts of a flight at one altitude, by the clock.
 *
 * @param {Frame} frame
 * @param {Choice} choice
 */
export function levelsOn(frame, choice) {
  const per = choice.path.length > 0 ? 1 : perNM(frame, choice);
  return levelsOf(choice).map(({ ft, from, to }) => ({
    ft,
    from: from * per,
    to: to * per,
  }));
}

/**
 * Where the points of a flight stand on its line as it is.
 *
 * @param {Frame} frame
 * @param {Choice} choice
 * @param {Shape | null} shape null where the aircraft isn't known
 * @returns {{ x: number, ft: number }[]}
 */
export function spotsOf(frame, choice, shape) {
  const last = choice.points.length - 1;
  if (!shape) {
    const per = perNM(frame, choice);
    return choice.points.map((point, i) => ({
      x: frame.x(point.nm * per),
      ft:
        i === 0 || i === last
          ? choice.elev[i === 0 ? 0 : 1]
          : choice.heights[i - 1],
    }));
  }
  const { line } = shape;
  const along = alongOf(choice, shape);
  return choice.points.map((point, i) => {
    if (i === 0) {
      return { x: frame.x(line[0][0]), ft: choice.elev[0] };
    }
    if (i === last) {
      return { x: frame.x(line[line.length - 1][0]), ft: choice.elev[1] };
    }
    const [minutes, ft] = along(point.nm);
    return { x: frame.x(minutes), ft };
  });
}

/**
 * Says where on a flight's line as it is a place so many NM from the start is,
 * in minutes and feet: between the same two samples as on the line where it
 * will stand.
 *
 * @param {Choice} choice
 * @param {Shape} shape
 * @returns {(nm: number) => [number, number]}
 */
export function alongOf(choice, { line }) {
  const goal = samples(choice);
  return (nm) => {
    const { min } = atDistance(choice, nm);
    let k = 1;
    while (k < goal.length - 1 && goal[k][0] < min) {
      k++;
    }
    const [a, b] = [goal[k - 1][0], goal[k][0]];
    const share = clamp((min - a) / (b - a || 1), 0, 1);
    return [
      lerp(line[k - 1][0], line[k][0], share),
      lerp(line[k - 1][1], line[k][1], share),
    ];
  };
}

/**
 * A line in two parts, before and after a minute.
 *
 * @param {[number, number][]} line minutes and feet
 * @param {number} minutes
 */
export function splitLine(line, minutes) {
  const at = line.findIndex((place) => place[0] >= minutes);
  if (at <= 0) {
    return { before: line, after: [] };
  }
  const [a, b] = [line[at - 1], line[at]];
  const share = (minutes - a[0]) / (b[0] - a[0] || 1);
  /** @type {[number, number]} */
  const place = [minutes, lerp(a[1], b[1], share)];
  return {
    before: [...line.slice(0, at), place],
    after: [place, ...line.slice(at)],
  };
}
