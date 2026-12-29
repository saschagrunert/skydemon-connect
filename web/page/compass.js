/**
 * The wind at an airfield, on a small compass: the runway as it lies, the
 * aircraft on it, and the wind as it blows onto that. North is up. The words
 * beside it say the same, so a screen reader isn't told of it.
 */

/** @import { CountedWind, EndSums, PlanField } from "../planner.d.ts" */

import { fromText } from "../draw/words.js";
import { h, s } from "./dom.js";
import { classes } from "./parts.js";
import { anySide, gustWords } from "./runwaywords.js";
import { number } from "./text.js";

/** Its middle, and how far from there its ring is, px. */
const [X, Y, RING] = [36, 41, 29];
/** From how many knots on the arrow is as long as it gets. */
const FULL = 30;
/** How long it is, px, at least and at most, and beside the N, which stays free. */
const [SHORT, LONG, NORTH] = [13, 25, 12];
/** How far from the middle it ends, where the aircraft is, px. */
const NEAR = 12.5;

/** An aircraft from above, flown up. */
const PLANE =
  "M0-9C1-9 1.4-7.6 1.4-6V-2.9L9 .5V2.5L1.4 1.1V5.5L3.9 7.3V8.7L0 7.9-3.9 8.7V7.3L-1.4 5.5V1.1L-9 2.5V.5L-1.4-2.9V-6C-1.4-7.6-1-9 0-9Z";

/** The ring's ticks, each 30°, but for the N. */
const TICKS = Array.from({ length: 11 }, (_, i) => {
  const by = ((i + 1) * Math.PI) / 6;
  const long = i % 3 === 2 ? 4.5 : 2.5;
  const at = (/** @type {number} */ r) =>
    `${(X + r * Math.sin(by)).toFixed(1)} ${(Y - r * Math.cos(by)).toFixed(1)}`;
  return `M${at(RING)}L${at(RING - long)}`;
}).join("");

/**
 * With the runway taken. Without one, or without its course, the wind blows
 * over the middle, and one from any side isn't drawn.
 *
 * @param {PlanField} field
 * @param {Pick<CountedWind, "from" | "kt">} wind
 */
export function compass({ course, sums }, { from, kt }) {
  /** @type {EndSums | undefined} */
  const end = sums.ends[0];
  const isTail = (end?.headKt ?? 0) < 0;
  const isGrass = end?.surface === "grass";
  const isNorth = from !== null && Math.min(from, 360 - from) < 20;
  const long = SHORT + (LONG - SHORT) * Math.min(1, kt / FULL);
  const length = course === null ? long + 8 : isNorth ? NORTH : long;
  const tip = course === null ? Y + length / 2 : Y - NEAR;
  return s(
    "svg",
    { class: "compass", viewBox: "6 7 60 64", "aria-hidden": "true" },
    s("circle", { class: "ring", cx: X, cy: Y, r: RING }),
    s("path", { class: "ring", d: TICKS }),
    s("path", { class: "gap", d: `M${X - 6} ${Y - RING}h12` }),
    s("text", { x: X, y: Y - RING + 3.8 }, "N"),
    course !== null && [
      s(
        "g",
        {
          class: classes("lies", isGrass && "green"),
          transform: `rotate(${course} ${X} ${Y})`,
        },
        s("rect", { x: X - 5, y: Y - 23, width: 10, height: 46, rx: 1 }),
        s("path", { class: "mid", d: `M${X} ${Y + 15}V${Y - 21}` }),
        s("path", {
          class: "keys",
          d: `M${X - 3.3} ${Y + 21}v-3.5m2.2 0v3.5m2.2 0v-3.5m2.2 0v3.5`,
        }),
      ),
      s("path", {
        class: "plane",
        transform: `translate(${X} ${Y}) rotate(${course})`,
        d: PLANE,
      }),
    ],
    kt > 0 &&
      from !== null &&
      s("path", {
        class: classes("gust", isTail && "behind"),
        transform: `rotate(${from} ${X} ${Y})`,
        d: `M${X} ${tip}L${X - 5.4} ${tip - 9}H${X - 1.7}L${X - 0.6} ${tip - length}H${X + 0.6}L${X + 1.7} ${tip - 9}H${X + 5.4}Z`,
      }),
  );
}

/**
 * The wind in words, and whose it is, e.g. "280° 12 kt, gusts 20 ICON-D2".
 *
 * @param {CountedWind} wind
 */
export const galePart = (wind) =>
  h(
    "p",
    { class: "gale" },
    h(
      "b",
      { class: "nb" },
      wind.kt === 0
        ? "Calm"
        : wind.from === null
          ? anySide(wind)
          : `${fromText(wind.from)} ${number(wind.kt)}\u00a0kt`,
    ),
    gustWords(wind),
    // Wider than a space, and gone where the line breaks.
    "\u2002",
    h("span", { class: "by nb" }, wind.by),
  );
