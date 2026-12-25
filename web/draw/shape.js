// The pick's line and blocks as they stand, or on their way to another
// pick's: one flight changes into the next within a quarter of a second.

/** @import { Choice } from "../planner.d.ts" */
/** @import { Block, Frame, Shape } from "./types.d.ts" */

import { atDistance, blocks, emptyAt, lasts, samples } from "./flight.js";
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
    line: samples(choice),
    strip: blocks(choice),
    dry: emptyAt(choice) ?? end,
    end,
  };
}

/**
 * The shape between two, at a share of the way, in the second one's scale.
 *
 * @param {Shape} from
 * @param {Shape} to
 * @param {number} share
 * @returns {Shape}
 */
export function between(from, to, share) {
  /** @type {(a: number, b: number) => number} */
  const minute = (a, b) =>
    lerp(a * from.scaleX, b * to.scaleX, share) / to.scaleX;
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
          from: (one.from * from.scaleX) / to.scaleX,
          to: (one.to * from.scaleX) / to.scaleX,
        }))
      : to.strip;
  return {
    scaleX: to.scaleX,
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
    return choice.points.map((point, i) => ({
      x: frame.x(point.nm),
      ft:
        i === 0 || i === last
          ? choice.elev[i === 0 ? 0 : 1]
          : choice.levels[i - 1],
    }));
  }
  const { line } = shape;
  const goal = samples(choice);
  return choice.points.map((point, i) => {
    if (i === 0) {
      return { x: frame.x(line[0][0]), ft: choice.elev[0] };
    }
    if (i === last) {
      return { x: frame.x(line[line.length - 1][0]), ft: choice.elev[1] };
    }
    // Between the same two samples as on the line where it will stand.
    const { min } = atDistance(choice, point.nm);
    let k = 1;
    while (k < goal.length - 1 && goal[k][0] < min) {
      k++;
    }
    const [a, b] = [goal[k - 1][0], goal[k][0]];
    const share = clamp((min - a) / (b - a || 1), 0, 1);
    return {
      x: frame.x(lerp(line[k - 1][0], line[k][0], share)),
      ft: lerp(line[k - 1][1], line[k][1], share),
    };
  });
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
