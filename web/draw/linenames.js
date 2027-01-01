// The names of the lines that aren't the pick's.

/** @import { Choice } from "../planner.d.ts" */
/** @import { Candidate, Frame, Scene } from "./types.d.ts" */
/** @import { Places } from "./places.js" */

import { atMinute, lasts, levelsOf, slopesOf } from "./flight.js";
import { clamp } from "./geometry.js";
import { farFrom, isWhole } from "./sky.js";
import { cut, widthOf } from "./svg.js";

/**
 * The name of the plan at its line, and of a route or an aircraft that
 * isn't picked.
 *
 * @param {Places} places
 * @param {Scene} scene
 */
export function setLineNames(places, scene) {
  const { question, others } = scene;
  const named = question === "route" || question === "aircraft";
  const list = [...others].sort((a, b) => Number(b.plan) - Number(a.plan));
  for (const choice of list) {
    if (choice.plan || named) {
      places.place(namePlaces(places, scene, choice), {
        size: places.frame.small,
        own: choice,
        names: true,
      });
    }
  }
}

/** How far above the axis the clock's figures reach, with some space, px. */
const CLOCK_ROW = 26;

/** The widest name of a line, px: it stands in full in its row or key. */
const LINE_NAME = 120;

/**
 * Where the name of a line may stand: along its level parts, or beside its
 * climbs and descents.
 *
 * @param {Places} places
 * @param {Scene} scene
 * @param {Choice} choice
 * @returns {Candidate[]}
 */
function namePlaces({ frame }, scene, choice) {
  if (choice.path.length === 0) {
    return [];
  }
  const { small } = frame;
  const levels = levelsOf(choice);
  /** @type {Candidate[]} */
  const list = [];
  /** @type {[string, number][]} */
  const forms = choice.plan ? [["planned", 0]] : lineNames(choice);
  for (const [name, less] of forms) {
    const words = cut(name, LINE_NAME, small);
    const width = widthOf(words, small);
    /** @type {(cost: number, x: number, y: number, left?: boolean) => void} */
    const add = (cost, x, y, left) =>
      void list.push({
        cost: cost + less,
        x,
        y,
        words,
        anchor: left ? "end" : "start",
      });
    for (const level of levels) {
      const y = frame.y(level.ft);
      const a = frame.x(level.from);
      const b = Math.min(frame.x(level.to), frame.width);
      for (let x = a + 4; x <= b - width - 2; x += 5) {
        const joint = shares(frame, scene, choice, x + width / 2, y);
        const cost = joint + Math.abs((x - a) / (b - a) - 0.7) * 0.5;
        add(cost, x, y - 7);
        // Closer to it, where the next level is close.
        add(cost + 0.1, x, y - 5);
        add(cost + 0.1, x, y - 4);
        add(cost + 0.5, x, y + small + 2);
      }
    }
    const last = levels[levels.length - 1];
    if (last) {
      const [x, y] = [frame.x(last.to), frame.y(last.ft)];
      const joint = shares(frame, scene, choice, x, y) * 0.5;
      for (const px of [0, 6, 12]) {
        add(1 + joint + px * 0.02, x - 6 + px, y - 7);
      }
    }
    for (const slope of slopesOf(choice)) {
      const [x, y] = [frame.x(slope.min), frame.y(slope.ft)];
      const joint = shares(frame, scene, choice, x, y);
      add(1.2 + joint, x + (slope.up ? -9 : 9), y - 1, slope.up);
      // Not in the row of the clock's figures: it would read as one.
      if (y + 10 < frame.axis - CLOCK_ROW) {
        add(1.6 + joint, x + (slope.up ? 10 : -10), y + 10, !slope.up);
      }
    }
  }
  return list;
}

/**
 * A choice's name for its line, and how much worse a shorter one is: a
 * route by its point alone.
 *
 * @param {Choice} choice
 * @returns {[string, number][]}
 */
const lineNames = ({ name }) => [
  [name, 0],
  [name.replace(/^via /, ""), 5],
];

/**
 * What is against a name at a place of its line where others fly too: it
 * says nothing there. The farther the pick is, the better.
 *
 * @param {Frame} frame
 * @param {Scene} scene
 * @param {Choice} choice
 * @param {number} x
 * @param {number} y
 */
function shares(frame, scene, choice, x, y) {
  const { pick, others } = scene;
  /** @type {(other: Choice) => boolean} */
  const isNear = (other) =>
    x <= frame.x(lasts(other)) && farFrom(frame, other, x, y) < 5;
  let cost = 8;
  if (pick.path.length > 0 && !isNear(pick)) {
    const at = clamp((x - frame.left) / frame.scaleX, 0, lasts(pick));
    const away = Math.abs(frame.y(atMinute(pick, at).ft) - y);
    cost = -Math.min(20, away) * 0.03;
  }
  for (const other of others) {
    if (other !== choice && isWhole(scene, other) && isNear(other)) {
      cost += other.plan ? 9 : choice.plan ? 1 : 4;
    }
  }
  return cost;
}
