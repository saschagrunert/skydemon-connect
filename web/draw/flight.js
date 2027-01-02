// The sums of a flight's drawing: its path, by the minute and by phase.

/** @import { Choice, PathPoint } from "../planner.d.ts" */
/** @import { Block, Level, Phase } from "./types.d.ts" */

import { clamp, lerp, tenth } from "./geometry.js";

// The columns of a PathPoint.
const NM = 0;
const FT = 1;
const MIN = 2;
const BURNED = 3;
const PHASE = 4;

/** How many places samples has in each third of the flight. */
const SAMPLES = 40;

/**
 * What is worked out of a path is kept beside it: it is asked for often.
 *
 * @type {WeakMap<object, Map<string, unknown>>}
 */
const kept = new WeakMap();

/**
 * make's answer for a choice, made once.
 *
 * @template T
 * @param {Choice} choice
 * @param {string} what
 * @param {() => T} make
 * @returns {T}
 */
function once(choice, what, make) {
  let all = kept.get(choice.path);
  if (!all) {
    kept.set(choice.path, (all = new Map()));
  }
  if (!all.has(what)) {
    all.set(what, make());
  }
  return /** @type {T} */ (all.get(what));
}

/**
 * The last place of a path.
 *
 * @param {Choice} choice
 */
export const endOf = (choice) => choice.path[choice.path.length - 1];

/**
 * How long a flight takes, to the second, 0 where nothing is counted, as in
 * too strong a wind.
 *
 * @param {Choice} choice
 */
export const lasts = (choice) =>
  choice.path.length > 0 ? endOf(choice)[MIN] : 0;

/**
 * Where a flight is once a column of its path has a value. A climb at the
 * start that takes no time, of an aircraft without figures for it, is
 * already done.
 *
 * @param {PathPoint[]} path
 * @param {0 | 2 | 3} column
 * @param {number} value
 */
function placeAt(path, column, value) {
  let i = 1;
  while (
    i < path.length - 1 &&
    (path[i][column] < value || path[i][column] === path[0][column])
  ) {
    i++;
  }
  const [a, b] = [path[i - 1], path[i]];
  const share = (value - a[column]) / (b[column] - a[column] || 1);
  /** @type {(of: 0 | 1 | 2 | 3) => number} */
  const between = (of) => lerp(a[of], b[of], clamp(share, 0, 1));
  return {
    nm: between(NM),
    ft: between(FT),
    min: between(MIN),
    burned: between(BURNED),
  };
}

/**
 * Where a flight is after so many minutes.
 *
 * @param {Choice} choice
 * @param {number} minutes
 */
export const atMinute = (choice, minutes) => placeAt(choice.path, MIN, minutes);

/**
 * Where a flight is after so many NM.
 *
 * @param {Choice} choice
 * @param {number} nm
 */
export const atDistance = (choice, nm) => placeAt(choice.path, NM, nm);

/**
 * The minute the usable fuel ends before the flight does, null where it
 * lasts.
 *
 * @param {Choice} choice
 */
export const emptyAt = (choice) =>
  choice.usable !== null && choice.left !== null && choice.left < 0
    ? placeAt(choice.path, BURNED, choice.usable).min
    : null;

/**
 * A flight's parts in one phase, in the order flown. Their fuel is rounded
 * so that it adds up to that of each phase, and so to the trip fuel shown:
 * the longest part of a phase takes the rest.
 *
 * @param {Choice} choice
 */
export const blocks = (choice) =>
  once(choice, "blocks", () => {
    /** @type {Block[]} */
    const all = [];
    choice.path.forEach((point, i) => {
      if (i === 0) {
        return;
      }
      const before = choice.path[i - 1];
      const last = all[all.length - 1];
      const fuel = point[BURNED] - before[BURNED];
      if (last && last.phase === point[PHASE]) {
        last.to = point[MIN];
        last.fuel += fuel;
        return;
      }
      const phase = point[PHASE];
      const burn = choice.burns ? choice.burns[phase] : 0;
      all.push({ phase, from: before[MIN], to: point[MIN], fuel, burn });
    });
    // Not the ones of a second or so, e.g. of the last ten feet.
    const seen = all.filter((block) => block.to - block.from > 0.02);
    for (const block of seen) {
      block.fuel = tenth(block.fuel);
    }
    for (const { phase, fuel } of phases(choice)) {
      const alike = seen.filter((block) => block.phase === phase);
      const longest = longerOf(alike);
      if (longest) {
        const sum = alike.reduce((total, block) => total + block.fuel, 0);
        longest.fuel = Math.max(0, tenth(longest.fuel + fuel - sum));
      }
    }
    return seen;
  });

/**
 * The index of the block a flight is in after so many minutes, of two there
 * the one that begins, -1 without any.
 *
 * @param {Choice} choice
 * @param {number} minutes
 */
export function blockAt(choice, minutes) {
  const all = blocks(choice);
  const at = all.findIndex(({ to }) => minutes < to - 1e-6);
  return at < 0 ? all.length - 1 : at;
}

/**
 * The longest cruise of a flight's blocks, the first of two as long. Where
 * it has none, the longest of its first phase, the climb.
 *
 * @param {Block[]} all
 */
export function longestOf(all) {
  const cruise = all.find((block) => block.phase === "cruise");
  const phase = (cruise ?? all[0])?.phase;
  return longerOf(all.filter((block) => block.phase === phase));
}

/**
 * The longest of some blocks, the first of two as long, null for none.
 *
 * @param {Block[]} some
 */
const longerOf = (some) =>
  some.reduce(
    (/** @type {Block | null} */ most, block) =>
      most && most.to - most.from >= block.to - block.from ? most : block,
    null,
  );

/**
 * The fuel of each phase a flight has, rounded so that it adds up to the
 * trip fuel shown: the cruise takes the rest.
 *
 * @param {Choice} choice
 */
export const phases = (choice) =>
  once(choice, "phases", () => {
    /** @type {Record<Phase, number>} */
    const exact = { climb: 0, cruise: 0, descent: 0 };
    choice.path.forEach((point, i) => {
      if (i > 0) {
        exact[point[PHASE]] += point[BURNED] - choice.path[i - 1][BURNED];
      }
    });
    const names = /** @type {Phase[]} */ (["climb", "cruise", "descent"]);
    /** @type {{ phase: Phase, fuel: number }[]} */
    const parts = names
      .map((phase) => ({ phase, fuel: tenth(exact[phase]) }))
      .filter((part) => part.fuel > 0);
    const rest = parts.find((part) => part.phase === "cruise") ?? parts[0];
    if (rest) {
      const sum = parts.reduce((total, part) => total + part.fuel, 0);
      rest.fuel = tenth(rest.fuel + (choice.trip ?? 0) - sum);
    }
    return parts;
  });

/**
 * The parts of a flight that stay at one altitude, by its minutes, or by
 * its NM where it has no path.
 *
 * @param {Choice} choice
 */
export function levelsOf(choice) {
  /** @type {Level[]} */
  const levels = [];
  /** @type {(ft: number, from: number, to: number) => void} */
  const add = (ft, from, to) => {
    const last = levels[levels.length - 1];
    if (last && last.ft === ft) {
      last.to = to;
    } else {
      levels.push({ ft, from, to });
    }
  };
  choice.path.forEach((point, i) => {
    if (i > 0 && point[PHASE] === "cruise") {
      add(point[FT], choice.path[i - 1][MIN], point[MIN]);
    }
  });
  if (choice.path.length === 0) {
    choice.points.forEach((point, i) => {
      if (i > 0) {
        add(choice.heights[i - 1], choice.points[i - 1].nm, point.nm);
      }
    });
  }
  return levels;
}

/**
 * Places along a flight's line, minutes and feet, as many for each: a
 * third of them for the climb, the cruise and the descent, so that one
 * flight changes into another corner by corner.
 *
 * @param {Choice} choice
 */
export const samples = (choice) =>
  once(choice, "samples", () => {
    const all = blocks(choice);
    const end = lasts(choice);
    const last = all[all.length - 1];
    let [climbed, down] = [end / 3, (end * 2) / 3];
    if (all.length > 0 && all.length <= 3 && all[0].phase === "climb") {
      climbed = all[0].to;
      down = last.phase === "descent" ? last.from : end;
    }
    /** @type {[number, number][]} */
    const places = [];
    for (const [from, to] of [
      [0, climbed],
      [climbed, down],
      [down, end],
    ]) {
      for (let i = 0; i <= SAMPLES; i++) {
        const place = atMinute(choice, lerp(from, to, i / SAMPLES));
        places.push([place.min, place.ft]);
      }
    }
    return places;
  });

/**
 * A choice's line, minutes and feet, without the places within a level
 * part. toDescent ends it where the last descent starts.
 *
 * @param {Choice} choice
 * @param {boolean} [toDescent]
 * @returns {[number, number][]}
 */
export function lineOf(choice, toDescent = false) {
  let path = choice.path;
  if (toDescent) {
    let end = path.length;
    while (end > 0 && path[end - 1][PHASE] === "descent") {
      end--;
    }
    path = path.slice(0, end);
  }
  return path
    .filter(
      (point, i) =>
        i === 0 ||
        i === path.length - 1 ||
        point[FT] !== path[i - 1][FT] ||
        point[FT] !== path[i + 1][FT],
    )
    .map((point) => [point[MIN], point[FT]]);
}

/**
 * The minute a flight is at its highest, for the first time.
 *
 * @param {Choice} choice
 */
export function highestAt(choice) {
  const top = Math.max(...choice.path.map((point) => point[FT]));
  return choice.path.find((point) => point[FT] > top - 0.5)?.[MIN] ?? 0;
}

/**
 * The places of a flight's climbs and descents, as they are.
 *
 * @param {Choice} choice
 */
export const slopesOf = (choice) =>
  choice.path
    .filter((point) => point[PHASE] !== "cruise")
    .map((point) => ({
      min: point[MIN],
      ft: point[FT],
      up: point[PHASE] === "climb",
    }));
