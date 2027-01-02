// The names of the high ground in the large profile: the mountains that make it
// as high as it is, and the passes that the flight leads over.

/** @import { Ground, PeakName } from "../planner.d.ts" */
/** @import { Words } from "./profile.js" */

import { hillsOf } from "./hills.js";
import { round, svg, text, widthOf } from "./svg.js";
import { number } from "./words.js";

/** The size of the words, and how high a line of them is, px. */
const SIZE = 12;
const LINE = 15;
/** One name for so many px of the width: more are a tangle. */
const ROOM = 110;
/** What makes the highest ground may be that far off it: NM, and ft. */
const NEAR = { nm: 2.5, ft: 300 };

/**
 * The mountain that is the highest ground, null where none has a name.
 *
 * @param {PeakName[]} peaks
 * @param {Ground} ground
 * @param {{ first: number, last: number }} highest from which of its places to
 *   which
 */
export function highestOf(peaks, ground, { first, last }) {
  const ft = hillsOf(ground)[first];
  const near = peaks.filter(
    (one) =>
      !one.pass &&
      one.nm >= ground.nm[first] - NEAR.nm &&
      one.nm <= ground.nm[last] + NEAR.nm &&
      Math.abs(one.ft - ft) <= NEAR.ft,
  );
  return near.reduce(
    (/** @type {PeakName | null} */ high, one) =>
      high && high.ft >= one.ft ? high : one,
    null,
  );
}

/**
 * The names beside that one, the best known passes and the highest mountains
 * first, as many as there is room for: more of them the closer one looks. A pass
 * has its sign at its own height, a mountain its name below the top.
 *
 * @param {{ x: (nm: number) => number, y: (ft: number) => number, width: number, height: number }} frame
 * @param {Ground} ground
 * @param {PeakName[]} peaks without the one that the highest ground has
 * @param {Pick<Words, "takes">} words
 */
export function peakNames({ x, y, width, height }, ground, peaks, words) {
  const seen = peaks.filter(({ nm }) => x(nm) > 0 && x(nm) < width);
  /** @type {(pass: boolean) => PeakName[]} */
  const some = (pass) =>
    seen
      .filter((one) => one.pass === pass)
      .sort((a, b) => (pass ? b.names - a.names : 0) || b.ft - a.ft);
  const [passes, mountains] = [some(true), some(false)];
  // In turns, so that neither leaves the other without room.
  const order = seen
    .map((_, i) => [passes[i], mountains[i]])
    .flat()
    .filter(Boolean);
  let left = Math.floor(width / ROOM);
  /** @type {Element[]} */
  const out = [];
  for (const one of order) {
    if (left === 0) {
      break;
    }
    const at = x(one.nm);
    const drawn =
      y(one.ft) < height - LINE &&
      (one.pass
        ? passElements(at, y(one.ft), one, words)
        : mountainElements(at, y(heightAt(ground, one.nm)), one, words));
    if (drawn) {
      out.push(...drawn);
      left--;
    }
  }
  return out;
}

/**
 * How high the ground is at a place of the way, as it is drawn.
 *
 * @param {Ground} ground
 * @param {number} nm
 */
function heightAt(ground, nm) {
  const hills = hillsOf(ground);
  const i = ground.nm.findIndex((one) => one >= nm);
  return hills[i < 0 ? hills.length - 1 : i];
}

/**
 * @param {number} x
 * @param {number} y
 * @param {string} words
 */
const nameAt = (x, y, words) =>
  text(x, y + SIZE - 1, words, { class: "fd-d fd-halo", "font-size": SIZE });

/**
 * @param {number} x
 * @param {number} y of the ground there
 * @param {PeakName} peak
 * @param {Pick<Words, "takes">} words
 */
function mountainElements(x, y, { name }, words) {
  const wide = widthOf(name, SIZE);
  for (const down of [4, 20, 36]) {
    for (const by of [0, 14, -14, 28, -28]) {
      const left = x + by - wide / 2;
      if (words.takes(left, y + down, wide, LINE)) {
        return [nameAt(left, y + down, name)];
      }
    }
  }
  return null;
}

/** The sign of a pass, as on a map: the way through between two slopes. */
const PASS = "M-5-5Q-1 0-5 5M5-5Q1 0 5 5";

/**
 * @param {number} x
 * @param {number} y
 * @param {PeakName} peak
 * @param {Pick<Words, "takes">} words
 */
function passElements(x, y, { name, ft }, words) {
  for (const label of [`${name}, ${number(ft)} ft`, name]) {
    const wide = widthOf(label, SIZE);
    const [beside, below] = [y - LINE / 2, y + 6];
    const middle = x - wide / 2;
    /** The sign's place and that of the words are free together. */
    for (const { left, top, room, high } of [
      { left: x + 10, top: beside, room: [x - 6, wide + 16], high: LINE },
      {
        left: x - wide - 10,
        top: beside,
        room: [x - wide - 10, wide + 16],
        high: LINE,
      },
      { left: middle, top: below, room: [middle, wide], high: LINE + 12 },
    ]) {
      if (words.takes(room[0], top === below ? y - 6 : top, room[1], high)) {
        return [
          svg("path", {
            class: "fd-pass",
            d: PASS,
            transform: `translate(${round(x)} ${round(y)})`,
          }),
          nameAt(left, top, label),
        ];
      }
    }
  }
  return null;
}
