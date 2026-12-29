// The line below the points' names: the wind on the legs, each an arrow as it
// blows over a piece of the flight's line, which goes to the right, and the
// wind at the ground at both airfields.

/** @import { Choice, FieldWind } from "../planner.d.ts" */
/** @import { Frame, PointName } from "./types.d.ts" */

import { round, svg, text, widthOf } from "./svg.js";
import { windClass } from "./wind.js";
import { isGusty, windText } from "./words.js";

/** How long the piece of the flight's line is, px. */
const WAY = 26;
/** How long an arrow is, px: the longest from so many knots on. */
const [SHORT, LONG, FULL] = [12, 21, 40];
/** The space between a piece and its words, and between two legs, px. */
const [BESIDE, GAP] = [5, 10];
/** How far a leg stays from the landing's wind, px, with words or without. */
const [NEAR_END, FAR_END] = [14, 24];

/**
 * @typedef {object} LegPart
 * @property {number} a where the leg begins, px
 * @property {number} b
 * @property {{ tail: number, from: number, kt: number }} wind
 * @property {number} track
 * @property {string} words
 * @property {number} whole how wide it is with them, px
 */

/**
 * The wind at an airfield, e.g. "280°/12 G20".
 *
 * @param {FieldWind} wind
 */
export const groundText = (wind) =>
  windText(wind) + (isGusty(wind) ? ` G${wind.gustKt}` : "");

/**
 * How far an arrow that points to the right is turned, degrees clockwise, so
 * that it blows onto a flight to the right as the wind does onto its track.
 *
 * @param {number} from
 * @param {number} track
 */
export const turnOf = (from, track) => (from - track + 540) % 360;

/**
 * The line. Where there is little room the words of the legs give way, then
 * their arrows: the table of the legs has them all. The gusts never do, as a
 * wind without them reads as if there were none.
 *
 * @param {Frame} frame
 * @param {Choice} pick
 * @param {number[]} xs where its points are, px
 * @param {PointName[]} names
 * @returns {SVGElement[]}
 */
export function legWinds(frame, pick, xs, names) {
  const { small, width, wind: y } = frame;
  if (y === null) {
    return [];
  }
  const last = xs.length - 1;
  /** @type {(i: number) => { x: number, half: number }} */
  const nameAt = (i) =>
    names.find(({ at }) => at === i) ?? { x: xs[i], half: 0 };
  /** @type {SVGElement[]} */
  const elements = [];

  // The airfields first, each below its name and flush with that.
  let [start, end] = [0, width];
  const [off, on] = pick.ground;
  if (off) {
    const words = groundText(off);
    const wide = widthOf(words, small);
    const { x, half } = nameAt(0);
    const left = Math.max(0, Math.min(x - half, width - wide));
    const how = { class: "fd-air", "font-size": small };
    elements.push(text(left, y, words, how));
    start = left + wide + GAP;
  }
  if (on) {
    const words = groundText(on);
    const wide = widthOf(words, small);
    const { x, half } = nameAt(last);
    const right = Math.min(width, Math.max(x + half, wide));
    if (right - wide >= start) {
      const how = { class: "fd-air fd-end", "font-size": small };
      elements.push(text(right, y, words, how));
      end = right - wide;
    }
  }

  const size = frame.form === "rows" ? 1.08 : 1;
  const way = WAY * size;
  const legs = pick.points.slice(1).flatMap(({ wind, track }, i) => {
    const words = wind ? windText(wind) : "";
    const [a, b] = [nameAt(i).x, nameAt(i + 1).x];
    const whole = way + BESIDE + widthOf(words, small);
    return wind && track !== null ? [{ a, b, wind, track, words, whole }] : [];
  });
  /** What has its place already. @type {{ leg: LegPart, x: number, wide: number }[]} */
  const placed = [];
  /** @type {(hasWords: boolean) => number} */
  const least = (hasWords) => end - (hasWords ? NEAR_END : FAR_END);
  // Within its own leg, with its words or else alone.
  for (const hasWords of [true, false]) {
    for (const leg of legs.filter((one) => !isIn(placed, one))) {
      const wide = hasWords ? leg.whole : way;
      const left = Math.max(leg.a + GAP / 2, start);
      const right = Math.min(leg.b - GAP / 2, least(hasWords));
      if (right - left >= wide) {
        const middle = (leg.a + leg.b - wide) / 2;
        const x = Math.min(right - wide, Math.max(left, middle));
        placed.push({ leg, x, wide });
      }
    }
  }
  // Of the legs too short for it as many as have room, the piece on its leg.
  for (const leg of legs.filter((one) => !isIn(placed, one))) {
    const x = (leg.a + leg.b - way) / 2;
    const wide = leg.whole;
    const isFree = placed.every(
      (one) => x + wide + GAP <= one.x || x >= one.x + one.wide + GAP,
    );
    if (x >= start && x + wide <= least(true) && isFree) {
      placed.push({ leg, x, wide });
    }
  }
  for (const { leg, x, wide } of placed) {
    elements.push(...legElements(leg, x, y, { small, size, wide }));
  }
  return elements;
}

/** @type {(placed: { leg: LegPart }[], leg: LegPart) => boolean} */
const isIn = (placed, leg) => placed.some((one) => one.leg === leg);

/**
 * @param {LegPart} leg
 * @param {number} left
 * @param {number} y
 * @param {{ small: number, size: number, wide: number }} how
 */
function legElements({ wind, track, words, whole }, left, y, how) {
  const { small, size, wide } = how;
  const way = WAY * size;
  const [x, middle] = [left + way / 2, y - small * 0.36];
  return [
    svg("path", {
      class: "fd-way",
      d: `M${round(left + 1.25)} ${round(middle)}h${round(way - 2.5)}`,
    }),
    blowing(x, middle, wind, track, size),
    ...(wide === whole
      ? [
          text(left + way + BESIDE, y, words, {
            class: "fd-pale",
            "font-size": small,
          }),
        ]
      : []),
  ];
}

/**
 * The arrow around a place, a dot where there is no wind.
 *
 * @param {number} x
 * @param {number} y
 * @param {LegPart["wind"]} wind
 * @param {number} track
 * @param {number} size
 */
function blowing(x, y, { tail, from, kt }, track, size) {
  if (kt < 1) {
    return svg("circle", {
      class: "fd-wind fd-calm fd-turned",
      ...{ cx: round(x), cy: round(y), r: 2 },
    });
  }
  const half = ((SHORT + (LONG - SHORT) * Math.min(1, kt / FULL)) * size) / 2;
  const [head, high, thick] = [7.5 * size, 4.4 * size, 1.3 * size].map(round);
  const neck = round(half - head);
  return svg("path", {
    class: `fd-wind ${windClass(tail)} fd-turned`,
    transform: `translate(${round(x)} ${round(y)}) rotate(${turnOf(from, track)})`,
    d: `M${round(-half)}-.4L${neck} ${-thick}V${-high}L${round(half)} 0L${neck} ${high}V${thick}L${round(-half)} .4Z`,
  });
}
