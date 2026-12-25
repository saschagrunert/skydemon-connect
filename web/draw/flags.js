// When to go down, and where the climb ends: flags on a pole at their
// place, above the sky.

/** @import { Choice } from "../planner.d.ts" */
/** @import { Block, Box, Frame, Shape, Words } from "./types.d.ts" */
/** @import { Places } from "./places.js" */

import { atDistance, atMinute, blocks, endOf } from "./flight.js";
import { clamp, crosses } from "./geometry.js";
import { spotsOf } from "./shape.js";
import { round, sharp, svg, text, widthOf } from "./svg.js";
import { bold, clock, levelText, pointText, rich } from "./words.js";

/** The gap between a pole and its words, px. */
const GAP = 9;
/** A descent of less feet than this one is none. */
const HARDLY = 100;

/**
 * What the flags need: the sky so far, the flight and its line, and the
 * points with a symbol, which a pole goes around.
 *
 * @typedef {{
 *   places: Places,
 *   frame: Frame,
 *   pick: Choice,
 *   shape: Shape,
 *   full: Set<number>,
 * }} Sky
 */

/**
 * The flags' elements. The one of the last descent always stands. On a PC
 * also the top of climb and the first way down, quietly, where there is
 * room.
 *
 * @param {Sky} sky
 */
export function flagElements(sky) {
  const { frame, pick } = sky;
  const all = blocks(pick);
  const downs = all.filter((block) => block.phase === "descent");
  const climbs = all.filter((block) => block.phase === "climb");
  const { elements, box } = descentFlag(sky, downs);
  if (frame.rows && downs.length > 1) {
    const words = firstDown(sky, downs);
    elements.push(...quietFlag(sky, downs[0].from, words, box));
  }
  if (frame.rows && climbs.length === 1 && pick.reached && pick.climbEnd) {
    const words = rich`Top of climb ${bold(clock(pick.climbEnd.min, frame.inHours))}`;
    elements.push(...quietFlag(sky, climbs[0].to, words, box));
  }
  return svg("g", { class: "fd-top" }, ...elements);
}

/**
 * Where the first way down of several leads, and when.
 *
 * @param {Sky} sky
 * @param {Block[]} downs
 */
function firstDown({ frame, pick }, downs) {
  const { ft } = atMinute(pick, downs[0].to);
  const at = bold(clock(Math.round(downs[0].from), frame.inHours));
  return rich`Down to ${levelText(pick, Math.round(ft))} at ${at}`;
}

/**
 * The flag of the last descent, right of its pole, else left of it, else
 * above it.
 *
 * @param {Sky} sky
 * @param {Block[]} downs
 * @returns {{ elements: SVGElement[], box: Box | null }}
 */
function descentFlag(sky, downs) {
  const { places, frame, pick } = sky;
  if (!pick.descent) {
    return { elements: [], box: null };
  }
  const { size, flag } = frame;
  const start = atDistance(pick, pick.dist - pick.descent.toGo);
  const [x, y] = [frame.x(start.min), frame.y(start.ft)];
  const forms = descentWords(sky, downs, x);
  const room = frame.width - GAP;
  const words =
    forms.find((form) => widthOf(form, size) < room) ?? forms[forms.length - 1];
  const width = widthOf(words, size);
  const right = x + GAP + width <= frame.width;
  const beside = right || x - GAP - width >= 0;
  const left = right ? x + GAP : x - GAP - width;
  const at = beside
    ? left
    : Math.max(0, clamp(x - width / 2, 0, frame.width - width));
  const top = beside ? flag - 10 : flag + 6;
  // Down to the line, but not through the symbol of a point that is there.
  const symbols = spotsOf(frame, pick, sky.shape)
    .filter((spot, i) => sky.full.has(i) && Math.abs(spot.x - x) < 9)
    .map((spot) => frame.y(spot.ft) - 9);
  const bottom = Math.min(y - 5, ...symbols);
  const box = places.boxOf(at, flag, words, size);
  places.taken.push(box);
  places.lines.push({ x1: x, y1: top, x2: x, y2: bottom });
  return { elements: [text(at, flag, words), pole(x, top, bottom)], box };
}

/**
 * What the flag of the last descent says, longest first.
 *
 * @param {Sky} sky
 * @param {Block[]} downs
 * @param {number} x where its pole stands
 * @returns {Words[]}
 */
function descentWords(sky, downs, x) {
  const { frame, pick } = sky;
  const { min, toGo } = pick.descent ?? { min: 0, toGo: 0 };
  const end = pointText(pick.points[pick.points.length - 1]);
  const down = atDistance(pick, pick.dist - toGo).ft - endOf(pick)[1];
  if (toGo < 0.1 || down < HARDLY) {
    return [`Level until ${end}`];
  }
  const at = bold(clock(min, frame.inHours));
  const nm = toGo < 1 ? toGo.toFixed(1) : String(Math.round(toGo));
  const before = rich`${bold(`${nm} NM`)} before ${end}`;
  const several = downs.length > 1;
  const go = several ? "Last descent" : "Descend";
  const forms = [
    rich`${go} at ${at}, ${before}`,
    rich`${go} ${before}`,
    before,
  ];
  // A shorter one, if that gives the first way down its flag, too.
  const short = [rich`Descend at ${at}, ${before}`, rich`Descend ${before}`];
  /** @type {(words: Words) => boolean} */
  const fits = (words) => x + GAP + widthOf(words, frame.size) <= frame.width;
  const first = several ? widthOf(firstDown(sky, downs), frame.size) : 0;
  if (
    frame.rows &&
    several &&
    !fits(forms[0]) &&
    frame.x(downs[0].from) - GAP - first >= 0
  ) {
    forms.unshift(...short.filter(fits));
  }
  return forms;
}

/**
 * A flag left of its pole, in quiet words, or none where it would touch
 * another.
 *
 * @param {Sky} sky
 * @param {number} minutes
 * @param {Words} words
 * @param {Box | null} descent the box of the last descent's words
 * @returns {SVGElement[]}
 */
function quietFlag(sky, minutes, words, descent) {
  const { places, frame, pick, shape, full } = sky;
  const x = frame.x(minutes);
  const y = frame.y(atMinute(pick, minutes).ft);
  const left = x - GAP - widthOf(words, frame.size);
  const box = places.boxOf(left, frame.flag, words, frame.size);
  const onSymbol = spotsOf(frame, pick, shape).some(
    (spot, i) =>
      full.has(i) &&
      Math.abs(spot.x - x) < 9 &&
      Math.abs(frame.y(spot.ft) - y) < 9,
  );
  const top = frame.flag - 10;
  const bottom = y - (onSymbol ? 13 : 5);
  const room = { left: x - 1, top, right: x + 1, bottom };
  if (
    left < 0 ||
    !places.isFree(box) ||
    places.lines.some((line) => crosses(line, room)) ||
    (descent && x > descent.left - 10 && x < descent.right + 10)
  ) {
    return [];
  }
  places.taken.push(box);
  places.lines.push({ x1: x, y1: top, x2: x, y2: bottom });
  return [
    text(left, frame.flag, words, { class: "fd-quiet" }),
    pole(x, top, bottom),
  ];
}

/** @type {(x: number, top: number, bottom: number) => SVGElement} */
const pole = (x, top, bottom) =>
  svg("path", { class: "fd-lead", d: `M${sharp(x)} ${top}V${round(bottom)}` });
