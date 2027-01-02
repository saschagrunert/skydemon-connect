// The altitudes of the pick, each at its level part, and how high a flight
// gets that doesn't reach its own.

/** @import { Choice } from "../planner.d.ts" */
/** @import { Candidate, Frame, Level, Scene } from "./types.d.ts" */
/** @import { Places } from "./places.js" */

import { atMinute, highestAt, lasts, levelsOf } from "./flight.js";
import { isNarrow } from "./frame.js";
import { clamp, crosses, isLevel, shared } from "./geometry.js";
import { levelsOn } from "./shape.js";
import { SYMBOL_RADIUS, symbolScale } from "./sky.js";
import { sharp, text, widthOf } from "./svg.js";
import { aboutFeet, levelText } from "./words.js";

/** @typedef {{ x: number, width: number } | null} Gap */

/** What stands behind an altitude in feet. */
const FEET = / ft$/;

/**
 * The words of a level part: its altitude, or, where that is none of the
 * route's, how high the aircraft gets.
 *
 * @param {Choice} choice
 * @param {Level} level
 */
const partText = (choice, { ft }) =>
  choice.heights.includes(ft) ? levelText(choice, ft) : aboutFeet(ft);

/**
 * The room for each altitude in its own line, where the aircraft isn't
 * known: in the widest gap between two points, null where none is wide
 * enough.
 *
 * @param {Frame} frame
 * @param {Choice} pick
 * @param {number[]} xs where the points stand
 * @returns {Gap[]}
 */
export const altitudeGaps = (frame, pick, xs) =>
  levelsOn(frame, pick).map((level) => {
    const width = widthOf(partText(pick, level), frame.size, true);
    const [from, to] = [frame.x(level.from), frame.x(level.to)];
    const inner = xs.filter((x) => x > from + 1 && x < to - 1);
    let [start, end] = [from, inner[0] ?? to];
    for (const [i, x] of inner.entries()) {
      const next = inner[i + 1] ?? to;
      if (next - x > end - start + 1) {
        [start, end] = [x, next];
      }
    }
    return end - start > width + 24 ? { x: (start + end) / 2, width } : null;
  });

/**
 * The altitude of each level part of the pick, at its line.
 *
 * @param {Places} places
 * @param {Scene} scene
 * @param {{ x: number, ft: number, full: boolean }[]} spots
 * @param {Gap[]} gaps the room for those that stand in their own line
 */
export function setAltitudes(places, scene, spots, gaps) {
  const { frame } = places;
  const levels = levelsOn(frame, scene.pick);
  const texts = levels.map((level) => partText(scene.pick, level));
  const start = places.mark();
  /** @type {(withUnit: boolean) => number} what they cost, 1000 without */
  const set = (withUnit) => {
    places.undo(start);
    const all = levels.map((level, i) => {
      const gap = gaps[i];
      if (gap) {
        setInLine(places, texts[i], gap, level.ft);
        return true;
      }
      const words = withUnit ? texts[i] : texts[i].replace(FEET, "");
      const isWindy = scene.windOf !== null && !isNarrow(frame);
      const candidates = altitudePlaces(places, levels, i, words, isWindy);
      for (const candidate of candidates) {
        candidate.cost += misplaced(places, scene, levels, i, spots, candidate);
      }
      return places.place(candidates, { size: frame.size, bold: true });
    });
    return all.every(Boolean) ? places.spent : 1000;
  };
  // All with their unit, or, where that finds no good places, all without.
  const long = set(true);
  if (!texts.some((words) => FEET.test(words))) {
    return;
  }
  const several = levels.length > 1;
  const tryShort = several
    ? frame.form !== "rows" || long >= 3 * levels.length
    : long > 4;
  if (tryShort && set(false) > long - 1 && !several) {
    set(true);
  }
}

/**
 * Sets an altitude in the gap of its own dashed line.
 *
 * @param {Places} places
 * @param {string} words
 * @param {{ x: number, width: number }} gap
 * @param {number} ft
 */
function setInLine(places, words, gap, ft) {
  const { frame } = places;
  const x = gap.x - gap.width / 2;
  const y = frame.y(ft) + frame.size * 0.36;
  const box = places.boxOf(x, y, words, frame.size, true);
  places.taken.push(box);
  places.said.push(box);
  places.late.push(text(x, y, words, { class: "fd-bold" }));
  places.lateGaps.push(places.gapOf(box));
}

/**
 * Where the altitude of a level part may stand: above or below it, beside
 * it at the ends of the way, or away from it with a leader.
 *
 * @param {Places} places
 * @param {Level[]} levels
 * @param {number} i the part
 * @param {string} words
 * @param {boolean} isWindy whether the wind's arrows are on the part, and
 *   around it: rather than among them the word stands before the first
 * @returns {Candidate[]}
 */
function altitudePlaces({ frame, hairlines }, levels, i, words, isWindy) {
  const { size } = frame;
  const width = widthOf(words, size, true);
  const y = frame.y(levels[i].ft);
  const [a, b] = [frame.x(levels[i].from), frame.x(levels[i].to)];
  const symbol = SYMBOL_RADIUS * symbolScale(frame) + 4.2;
  /** @type {Candidate[]} */
  const list = [];
  /** @type {(cost: number, x: number, y: number) => void} */
  const add = (cost, x, at) =>
    void list.push({ cost, x, y: at, words, anchor: "start" });

  // Where a hairline just above begins, a word leaves no stub of it.
  const starts = hairlines
    .filter((line) => isLevel(line) && line.y1 < y && line.y1 > y - 30)
    .map((line) => Math.min(line.x1, line.x2) + 5);
  const to = Math.max(a, b - width);
  const along = starts.filter((x) => x >= a - 2 && x <= to);
  for (let x = a - 2; x <= to; x += 4) {
    along.push(x);
  }
  const among = isWindy && i === 0 ? 3 : 0;
  for (const [at, cost] of [
    [y - (isWindy ? 8 : 6), 0],
    [y - 9, 0.5],
    [y - symbol - size * 0.22, 0.9],
    [y + size + 3, 2],
    [y + size + 6, 2.6],
    [y + symbol + size * 0.76, 2.8],
  ]) {
    for (const x of along) {
      const beyond = x + width > b ? 1.5 : 0;
      add(among + cost + Math.abs(x - a - 8) * 0.012 + beyond, x, at);
    }
    for (let x = a - width - 6; b - width < a && x < a - 2; x += 3) {
      add(cost + (x < b - width ? 3 : 1.5), x, at);
    }
  }

  // Left of the first climb's end, right of the last descent's start.
  for (const px of [8, 12, 18, 26, 5.5]) {
    for (const dy of [3, 0, -4, -8]) {
      const cost = px * 0.02 - dy * 0.02;
      const at = y + dy;
      if (i === 0) {
        list.push({
          cost: (px < 8 ? 2.5 : 2.2) + cost,
          x: a - px,
          y: at,
          words,
          anchor: "end",
        });
      }
      if (i === levels.length - 1) {
        // In the wind it stays where it was in still air, at the climb.
        add((isWindy && i === 0 ? 4.6 : 2.6) + cost, b + px, at);
      }
    }
  }
  list.push(...awayPlaces(frame, { a, b, y }, words, width));
  return list;
}

/**
 * The places of an altitude away from its level part, with a leader to it.
 *
 * @param {Frame} frame
 * @param {{ a: number, b: number, y: number }} part from a to b, at y
 * @param {string} words
 * @param {number} width
 */
function awayPlaces({ size }, { a, b, y }, words, width) {
  /** @type {Candidate[]} */
  const list = [];
  const middle = (a + b) / 2;
  for (const side of [1, -1]) {
    for (const px of [18, 24, 30, 38, 46, 54]) {
      const at = side > 0 ? y + px : y - px + size * 0.7;
      const end = side > 0 ? at - size * 0.76 - 2 : at + 4;
      for (let x = a - width - 30; x <= b + 30; x += 4) {
        const under = clamp(middle, x + 4, x + width - 4);
        const to = sharp(clamp(under, a, b));
        if (to < x + 2 || to > x + width - 2) {
          continue;
        }
        const cost = 10 + px * 0.1 + Math.abs(x + width / 2 - middle) * 0.03;
        const leader = { x1: to, y1: y + side * 3, x2: to, y2: end };
        list.push({ cost, x, y: at, words, anchor: "start", leader });
      }
    }
  }
  return list;
}

/**
 * What it costs that an altitude's place would name something else: above
 * or below another part, beyond a line with a name, or at a point of
 * another altitude.
 *
 * @param {Places} places
 * @param {Scene} scene
 * @param {Level[]} levels
 * @param {number} i
 * @param {{ x: number, ft: number, full: boolean }[]} spots
 * @param {Candidate} candidate
 */
function misplaced(places, scene, levels, i, spots, candidate) {
  const { frame } = places;
  const { x, y, words, anchor, leader } = candidate;
  const width = widthOf(words, frame.size, true);
  const left = anchor === "end" ? x - width : x;
  const right = left + width;
  const { ft } = levels[i];
  let cost = 0;
  const atOther = levels.some(
    (level) =>
      level.ft !== ft &&
      frame.x(level.from) < right - 4 &&
      frame.x(level.to) > left + 4 &&
      Math.abs(frame.y(level.ft) - y + 5) < 34,
  );
  cost += atOther ? 7 : 0;
  const middle = left + width / 2;
  if (!leader && isBeyond(places, scene, middle, frame.y(ft), y, width)) {
    cost += 10;
  }
  // Beyond the climb of the others it would seem to be of that.
  const above = y < frame.y(ft);
  const between = {
    left,
    right,
    top: above ? y + 2 : frame.y(ft) + 2,
    bottom: above ? frame.y(ft) - 2 : y - frame.size,
  };
  const isBehind =
    !leader &&
    places.hairlines.some((line) => !isLevel(line) && crosses(line, between));
  cost += isBehind ? 3 : 0;
  const atPoint = spots.some(
    (spot) =>
      spot.full &&
      Math.abs(spot.ft - ft) > 50 &&
      spot.x > left - 4 &&
      spot.x < right + 4 &&
      Math.abs(frame.y(spot.ft) - (y - 5)) < 25,
  );
  cost += atPoint ? 5 : 0;
  return cost;
}

/**
 * Whether a word stands beyond a line with a name, seen from its own.
 *
 * @param {Places} places
 * @param {Scene} scene
 * @param {number} x the word's middle
 * @param {number} from the y of its own line
 * @param {number} to the word's baseline
 * @param {number} width
 */
function isBeyond({ frame, hairlines }, scene, x, from, to, width) {
  /** @type {(y: number) => boolean} */
  const between = (y) =>
    to < from
      ? y < from - 2 && y > to - 1
      : y > from + 2 && y < to - frame.size * 0.7 + 1;
  const { question, pick, plan } = scene;
  const box = { left: x - width / 2, right: x + width / 2, top: 0, bottom: 0 };
  if (
    (question === "route" || question === "aircraft") &&
    hairlines.some(
      (line) =>
        isLevel(line) && between(line.y1) && shared(line, box) > width * 0.4,
    )
  ) {
    return true;
  }
  const minutes = (x - frame.left) / frame.scaleX;
  return (
    pick !== plan &&
    plan.path.length > 0 &&
    minutes >= 0 &&
    minutes <= lasts(plan) &&
    between(frame.y(atMinute(plan, minutes).ft))
  );
}

/**
 * How high a flight gets that doesn't reach its altitude, at that place,
 * but where it stays there, which setAltitudes says.
 *
 * @param {Places} places
 * @param {Choice} pick
 */
export function setTop(places, pick) {
  if (
    pick.path.length === 0 ||
    levelsOf(pick).some(({ ft }) => ft >= pick.top)
  ) {
    return;
  }
  const { frame } = places;
  const x = frame.x(highestAt(pick));
  const y = frame.y(pick.top);
  const most = aboutFeet(pick.top);
  /** @type {Candidate[]} */
  const list = [];
  for (const [words, less] of /** @type {[string, number][]} */ ([
    [most, 0],
    [most.replace(FEET, ""), 5],
  ])) {
    list.push(
      { cost: less, x, y: y - 9, words, anchor: "middle" },
      { cost: less + 1, x, y: y + frame.size + 14, words, anchor: "middle" },
    );
    for (const px of [16, 24, 32, 42, 54]) {
      const cost = less + 2 + px * 0.02;
      list.push(
        { cost, x: x + px, y: y + 3, words, anchor: "start" },
        { cost, x: x - px, y: y + 3, words, anchor: "end" },
      );
    }
  }
  places.place(list, { size: frame.size, bold: true });
}
