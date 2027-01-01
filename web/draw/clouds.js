// The clouds in the sky: the forecast's along the way, each with a flat base
// and round tops, the ceiling reported at both airfields as a small cloud of
// its own, and the line of 0 °C.

/** @import { Choice, CloudBand, DrawnAir, ZeroLine } from "../planner.d.ts" */
/** @import { Box, Candidate, Frame, Shape, Sky } from "./types.d.ts" */
/** @import { Places } from "./places.js" */

import { isNarrow } from "./frame.js";
import { clamp } from "./geometry.js";
import { alongOf } from "./shape.js";
import { round, svg, through } from "./svg.js";

/** About how wide a round top is, px. */
const PUFF = 13;
/** How high one stands over a cloud's top, by its width. */
const BULGE = 0.28;

/** Half the width of an airfield's cloud, and its height, px. */
const HALF = 9;
const HEIGHT = 11;
/** That cloud over 0,0, the middle of its base. */
const CLOUD =
  "M-5.6 0a3.4 3.4 0 0 1-.6-6.7A4.6 4.6 0 0 1 2.6-8.2 3.9 3.9 0 0 1 5.9 0Z";

/**
 * The forecast's clouds.
 *
 * @param {Frame} frame
 * @param {Choice} pick
 * @param {Shape | null} shape null where the aircraft isn't known
 * @param {DrawnAir} air
 */
export function cloudElements(frame, pick, shape, { clouds }) {
  if (!shape) {
    return [];
  }
  return bandElements(frame, placeOf(frame, pick, shape), clouds);
}

/**
 * @param {Pick<Sky, "y" | "sky" | "axis">} frame
 * @param {(nm: number) => number} xOf
 * @param {CloudBand[]} clouds
 */
export function bandElements(frame, xOf, clouds) {
  const d = clouds.map((band) => cloudOf(frame, xOf, band)).join("");
  return d ? [svg("path", { class: "fd-cloud", d })] : [];
}

/**
 * The line of 0 °C, on a phone only in the large profile.
 *
 * @param {Frame} frame
 * @param {Choice} pick
 * @param {Shape | null} shape
 * @param {DrawnAir} air
 */
export const zeroElements = (frame, pick, shape, { zero }) =>
  shape && !isNarrow(frame)
    ? zeroRows(frame, placeOf(frame, pick, shape), zero, pick.dist).map((row) =>
        svg("path", { class: "fd-zero", d: through(row) }),
      )
    : [];

/**
 * Says where a place so many NM from the start stands, px.
 *
 * @param {Frame} frame
 * @param {Choice} pick
 * @param {Shape} shape
 * @returns {(nm: number) => number}
 */
function placeOf(frame, pick, shape) {
  const along = alongOf(pick, shape);
  return (nm) => frame.x(along(nm)[0]);
}

/**
 * The path around a cloud, as much of it as is in the sky: one that goes on
 * above it has no tops.
 *
 * @param {Pick<Sky, "y" | "sky" | "axis">} frame
 * @param {(nm: number) => number} xOf
 * @param {CloudBand} band
 */
function cloudOf(frame, xOf, { from, to, base, top }) {
  // Over the edge of the next one, so that no line is seen between them.
  const [left, right] = [xOf(from), xOf(to) + 0.5];
  const low = Math.min(frame.y(base), frame.axis);
  const high = Math.max(frame.y(top), frame.sky);
  if (high >= low - 1 || right - left < 1) {
    return "";
  }
  const count = Math.max(1, Math.round((right - left) / PUFF));
  const puff = (right - left) / count;
  const bulge = Math.min(puff * BULGE, low - high);
  const isWhole = frame.y(top) - bulge >= frame.sky;
  // The round tops end at its top, and are as wide as each other.
  const y = isWhole ? high + bulge : high;
  const tops = isWhole
    ? `q${round(puff / 2)} ${round(-2 * bulge)} ${round(puff)} 0`.repeat(count)
    : `H${round(right)}`;
  return `M${round(left)} ${round(low)}V${round(y)}${tops}V${round(low)}Z`;
}

/**
 * The edges of the pieces of the way that the line of 0 °C has the middles of,
 * NM: they lie side by side from the start to the end, so that each ends as far
 * behind its middle as it begins before it, see webplan's clouds.
 *
 * @param {number[]} nm
 * @param {number} dist
 */
function edgesOf(nm, dist) {
  const edges = [0];
  nm.forEach((middle, i) => {
    // The middles are rounded: no piece ends beyond the next one's.
    const end = clamp(2 * middle - edges[i], middle, nm[i + 1] ?? dist);
    edges.push(i === nm.length - 1 ? dist : end);
  });
  return edges;
}

/**
 * The parts of the line of 0 °C in the sky: each from where its first piece of
 * the way begins to where its last one ends, at their middles as high as there.
 *
 * @param {Pick<Frame, "y" | "sky" | "axis">} frame
 * @param {(nm: number) => number} xOf
 * @param {ZeroLine} zero
 * @param {number} dist
 */
export function zeroRows(frame, xOf, { nm, ft }, dist) {
  const edges = edgesOf(nm, dist);
  /** Where each piece has it, px, null for one that isn't in the sky. */
  const ys = ft.map((height) => {
    const y = height === null ? -Infinity : frame.y(height);
    return y < frame.sky || y > frame.axis ? null : y;
  });
  /** @type {[number, number][][]} */
  const rows = [];
  nm.forEach((far, i) => {
    const y = ys[i];
    if (y === null) {
      return;
    }
    if (i === 0 || ys[i - 1] === null) {
      rows.push([[xOf(edges[i]), y]]);
    }
    const row = rows[rows.length - 1];
    row.push([xOf(far), y]);
    if (i === nm.length - 1 || ys[i + 1] === null) {
      row.push([xOf(edges[i + 1]), y]);
    }
  });
  return rows;
}

/** The words of the line of 0 °C. */
export const ZERO = "0 °C";

/**
 * Sets the words of the line of 0 °C at it, rather at one of its ends, where
 * nothing else is.
 *
 * @param {Places} places
 * @param {Choice} pick
 * @param {Shape | null} shape
 * @param {DrawnAir} air
 * @param {(box: Box) => number} hillCost see hills.js
 */
export function setZero(places, pick, shape, { zero }, hillCost) {
  const { frame } = places;
  if (!shape || isNarrow(frame)) {
    return;
  }
  const { small } = frame;
  const xOf = placeOf(frame, pick, shape);
  /** @type {Candidate[]} */
  const candidates = [];
  for (const row of zeroRows(frame, xOf, zero, pick.dist)) {
    row.slice(1).forEach(([to, last], i) => {
      const [from, first] = row[i];
      for (let x = from; x <= to; x += 6) {
        const y = first + ((last - first) * (x - from)) / (to - from || 1);
        const end = Math.min(x - row[0][0], row[row.length - 1][0] - x) / 60;
        for (const [more, base] of [
          [0, y - 4],
          [0.3, y + small + 1],
        ]) {
          const box = places.boxOf(x, base, ZERO, small, false, "middle");
          const cost = end + more + hillCost(box);
          candidates.push({ cost, x, y: base, words: ZERO, anchor: "middle" });
        }
      }
    });
  }
  places.place(candidates, { size: small });
}

/**
 * Where the small clouds of the ceilings stand, their middles and bases, px:
 * none for one above the drawing.
 *
 * @param {Frame} frame
 * @param {Shape | null} shape
 * @param {(number | null)[]} ceilings ft above the sea, at the start and the
 *   end
 */
function ceilingPlaces(frame, shape, ceilings) {
  if (!shape) {
    return [];
  }
  return ceilings.flatMap((ft, i) => {
    const y = ft === null ? -Infinity : frame.y(ft);
    const x = frame.x(i === 0 ? 0 : shape.end);
    return y - HEIGHT < frame.sky || y > frame.axis
      ? []
      : [{ x: clamp(x, HALF, frame.width - HALF), y }];
  });
}

/**
 * The small clouds at the ceilings.
 *
 * @param {Frame} frame
 * @param {Shape | null} shape
 * @param {(number | null)[]} ceilings see ceilingPlaces
 */
export const ceilingElements = (frame, shape, ceilings) =>
  ceilingPlaces(frame, shape, ceilings).map(({ x, y }) =>
    svg(
      "g",
      {
        class: "fd-ceiling",
        transform: `translate(${round(x)} ${round(y)})`,
      },
      svg("path", { d: CLOUD }),
      svg("path", { class: "fd-base", d: `M${-HALF} 0H${HALF}` }),
    ),
  );

/**
 * The room they take, which no word may.
 *
 * @param {Frame} frame
 * @param {Shape | null} shape
 * @param {(number | null)[]} ceilings see ceilingPlaces
 * @returns {Box[]}
 */
export const ceilingBoxes = (frame, shape, ceilings) =>
  ceilingPlaces(frame, shape, ceilings).map(({ x, y }) => ({
    left: x - HALF,
    top: y - HEIGHT,
    right: x + HALF,
    bottom: y + 1,
  }));

/**
 * Whether a place is in the forecast's clouds, in words, "" for not.
 *
 * @param {DrawnAir} air
 * @param {number} nm
 * @param {number} ft
 */
export const cloudWords = ({ clouds }, nm, ft) =>
  clouds.some(
    ({ from, to, base, top }) =>
      nm >= from && nm <= to && ft >= base && ft <= top,
  )
    ? "in clouds by the forecast"
    : "";
