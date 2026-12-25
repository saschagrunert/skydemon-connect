// An aircraft's envelope without a flight: the figures of its corners, and
// the empty aircraft in it.

/** @import { AircraftBalance, ArmAndMass, BalancePoint, Envelope } from "../planner.d.ts" */
/** @import { Box } from "./types.d.ts" */

import { SMALL, extentOf, upTo, words } from "./envelope.js";
import { clamp, meets } from "./geometry.js";
import { svg, through, widthOf } from "./svg.js";
import { number } from "./words.js";

/** One with limits to draw. @typedef {AircraftBalance & { envelope: Envelope }} Shape */

/** From its highest to its lowest mass at most, also by its width. */
const TALL = 210;
const SLOPE = 0.72;
/** Above the highest line, for half of its figure. */
const HEAD = 8;
/** What two figures need, above each other, and between them side by side. */
const LINE = 17;
const BESIDE = 8;
/** From the middle of the empty aircraft's dot to its words. */
const NEAR = 12;
/** How much higher the lowest mass is with an arm right below it. */
const LIFT = 6;

/**
 * The picture, so many px wide.
 *
 * @param {Shape} shape
 * @param {number} width
 */
export function cornersPicture({ envelope, empty }, width) {
  const { fore, aft, lowest, top } = extentOf(envelope);
  const corners = upTo(envelope.corners, top);

  // The empty aircraft may well be outside: no flight is that light.
  const dot = empty ?? { mm: fore, kg: top };
  const [first, last] = [Math.min(fore, dot.mm), Math.max(aft, dot.mm)];
  const [least, most] = [Math.min(lowest, dot.kg), Math.max(top, dot.kg)];
  const wide = (/** @type {string} */ text) => widthOf(text, SMALL);
  const massText = (/** @type {number} */ kg) => `${number(kg)} kg`;
  // The highest needn't be the widest, as a 1 is narrow.
  const gutter = Math.max(...corners.map(([, kg]) => wide(massText(kg))));
  const room = width - gutter - 8;
  const scaleX = (room - 2) / (last - first);
  const scaleY = (Math.min(TALL, room * SLOPE) - HEAD) / (most - least);
  const x = (/** @type {number} */ mm) => 1 + (mm - first) * scaleX;
  const y = (/** @type {number} */ kg) => HEAD + (most - kg) * scaleY;
  const foot = y(least) + (least < lowest ? HEAD : 0);

  const outline = `${through(corners.map(([mm, kg]) => [x(mm), y(kg)]))}Z`;
  // The first and the last begin and end at the envelope, but where it is too
  // narrow for both.
  const [foremost, rearmost] = [number(fore), `${number(aft)} mm`];
  const both = wide(foremost) + 2 * BESIDE + wide(rearmost);
  const from = Math.min(x(fore) - 1, width - both);
  const to = Math.max(x(aft) + 1, from + both);
  const boxOf = (/** @type {number} */ mm) => {
    const half = wide(number(mm)) / 2;
    return mm === fore
      ? [from, from + 2 * half]
      : mm === aft
        ? [to - wide(rearmost), to]
        : [x(mm) - half, x(mm) + half];
  };
  const arms = figuresOf(corners, 0, (mm, other) => {
    const [[left, right], [left2, right2]] = [boxOf(mm), boxOf(other)];
    return left2 - right >= BESIDE || left - right2 >= BESIDE;
  });
  const massX = x(aft) + 8;
  const lift = to > massX - 4 && foot - y(lowest) < LIFT ? LIFT : 0;
  const massY = (/** @type {number} */ kg) =>
    y(kg) - (kg === lowest ? lift : 0);
  const masses = figuresOf(
    corners,
    1,
    (kg, other) => Math.abs(massY(kg) - massY(other)) >= LINE,
  );
  const taken = masses.map(({ value }) => ({
    left: massX - 4,
    top: massY(value) - 7,
    right: massX + wide(massText(value)) + 4,
    bottom: massY(value) + 7,
  }));
  return {
    label: describe(corners, empty),
    height: foot + 36,
    // Of two too close to each other the inner one goes.
    elements: [
      svg("path", { class: "wb-fill", d: outline }),
      ...masses.map(({ value, ends: [from] }) =>
        grid([x(from), y(value)], [x(aft), y(value)]),
      ),
      ...arms.map(({ value, ends: [, from] }) =>
        grid([x(value), y(from)], [x(value), foot]),
      ),
      svg("path", { class: "wb-line", d: outline }),
      ...masses.map(({ value }) =>
        words(massX, massY(value), massText(value), PALE),
      ),
      ...arms.map(({ value }) =>
        words(
          boxOf(value)[0],
          foot + 12,
          value === aft ? rearmost : number(value),
          PALE,
        ),
      ),
      words(from, foot + 28, "forward", { class: "wb-dim" }),
      words(to, foot + 28, "aft", { class: "wb-dim", "text-anchor": "end" }),
      ...(empty
        ? emptyMark([x(empty.mm), y(empty.kg)], empty, room, width, taken)
        : []),
    ],
  };
}

const PALE = { class: "wb-pale" };

/**
 * The arms, of axis 0, or the masses, of axis 1, that have a corner, each
 * with the first and the last of its corners by the other axis. One without
 * room beside those before it, or the last, isn't among them, but the outer
 * ones always are.
 *
 * @param {ArmAndMass[]} corners
 * @param {0 | 1} axis
 * @param {(value: number, other: number) => boolean} fit whether the figures
 *   of two have room beside each other
 */
function figuresOf(corners, axis, fit) {
  const all = [...new Set(corners.map((one) => one[axis]))];
  all.sort((a, b) => a - b);
  const [first, last] = [all[0], all[all.length - 1]];
  const kept = [first];
  for (const value of all.slice(1, -1)) {
    if (fit(kept[kept.length - 1], value) && fit(value, last)) {
      kept.push(value);
    }
  }
  kept.push(last);
  return kept.map((value) => {
    const others = corners
      .filter((one) => one[axis] === value)
      .map((one) => one[1 - axis]);
    return { value, ends: [Math.min(...others), Math.max(...others)] };
  });
}

/**
 * @param {[number, number]} from
 * @param {[number, number]} to
 */
const grid = (from, to) =>
  svg("path", { class: "wb-grid", d: through([from, to]) });

/**
 * The dot of the empty aircraft, its words where there is room for them:
 * beside it, or above it, there also where the masses else are.
 *
 * @param {[number, number]} at
 * @param {BalancePoint} empty
 * @param {number} room up to the masses at the right
 * @param {number} width
 * @param {Box[]} taken where the masses are
 */
function emptyMark([x, y], { mm, kg }, room, width, taken) {
  const figures = `${number(kg)} kg, ${number(mm)} mm`;
  const long = widthOf(`Empty ${figures}`, SMALL);
  const text = [
    svg("tspan", { class: "wb-name" }, "Empty"),
    svg("tspan", {}, ` ${figures}`),
  ];
  const dot = svg("circle", { class: "wb-dot", cx: x, cy: y, r: 5.5 });
  const above = (/** @type {number} */ most) =>
    clamp(x - long / 2, 4, most - long);
  /** @type {[number, number][]} */
  const places = [
    [x + NEAR, y],
    [x - NEAR - long, y],
    [above(room - 4), y - 16],
    [above(width), y - 16],
  ];
  const [left, middle] =
    places.find(([from, at], i) => {
      const box = {
        left: from,
        top: at - 7,
        right: from + long,
        bottom: at + 7,
      };
      return (
        from >= 4 &&
        box.right <= (i < 3 ? room - 4 : width) &&
        !taken.some((other) => meets(box, other))
      );
    }) ?? places[2];
  return [dot, words(left, middle, text, { class: "wb-halo" })];
}

/**
 * The picture for who doesn't see it.
 *
 * @param {ArmAndMass[]} corners
 * @param {BalancePoint | null} empty
 */
function describe(corners, empty) {
  const all = corners.map(([mm, kg]) => `${number(mm)} mm at ${number(kg)} kg`);
  const dot = empty
    ? ` The empty aircraft is at ${number(empty.mm)} mm and ${number(empty.kg)} kg.`
    : "";
  return `The envelope: its corners are ${all.join(", ")}.${dot}`;
}
