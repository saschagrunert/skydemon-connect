// The night on the flight's clock: the sky is shaded from sunset to sunrise,
// darker once the civil twilight is over, with the time of each of the two.

/** @import { DrawnAir } from "../planner.d.ts" */
/** @import { Box, Candidate, Frame } from "./types.d.ts" */
/** @import { Places } from "./places.js" */

import { round, sharp, svg } from "./svg.js";

/** How far its time stands from the line of a sunset, px. */
const BESIDE = 6;
/** What each side of it costs, where the time is then, and its anchor. */
const SIDES = /** @type {const} */ ([
  [0, BESIDE, "start"],
  [0.5, -BESIDE, "end"],
]);

/**
 * The shade over the sky.
 *
 * @param {Frame} frame
 * @param {DrawnAir} air
 */
export const nightElements = (frame, { dark }) =>
  dark
    .filter(({ from }) => from < frame.span)
    .map(({ from, to, deep }) =>
      svg("rect", {
        class: deep ? "fd-night" : "fd-dusk",
        x: round(frame.x(from)),
        y: frame.sky,
        width: round(frame.x(Math.min(to, frame.span)) - frame.x(from)),
        height: round(frame.axis - frame.sky),
      }),
    );

/**
 * A line where the sun sets or rises.
 *
 * @param {Frame} frame
 * @param {DrawnAir} air
 */
export const turnElements = (frame, { turns }) =>
  turns
    .filter(({ min }) => min < frame.span)
    .map(({ min }) =>
      svg("path", {
        class: "fd-turn",
        d: `M${sharp(frame.x(min))} ${frame.sky}V${Math.round(frame.axis)}`,
      }),
    );

/**
 * Sets the time of each sunset and sunrise beside its line, where nothing else
 * is.
 *
 * @param {Places} places
 * @param {DrawnAir} air
 * @param {(box: Box) => number} hillCost see hills.js
 */
export function setTurns(places, { turns }, hillCost) {
  const { frame } = places;
  const { small } = frame;
  for (const { min, at, rises } of turns) {
    if (min >= frame.span) {
      continue;
    }
    const x = frame.x(min);
    const time = new Date(at).toISOString().slice(11, 16);
    const words = `${rises ? "Sunrise" : "Sunset"} ${time}Z`;
    /** @type {Candidate[]} */
    const candidates = [];
    for (let y = frame.sky + small + 2; y < frame.axis; y += 4) {
      for (const [more, side, anchor] of SIDES) {
        const beside = x + side;
        const box = places.boxOf(beside, y, words, small, false, anchor);
        const cost = (y - frame.sky) / 40 + more + hillCost(box);
        candidates.push({ cost, x: beside, y, words, anchor });
      }
    }
    places.place(candidates, { size: small });
  }
}

/**
 * How dark it is after so many minutes, in words, "" by day.
 *
 * @param {DrawnAir} air
 * @param {number} minutes
 */
export function darkWords({ dark }, minutes) {
  const here = dark.find(({ from, to }) => minutes >= from && minutes <= to);
  return !here ? "" : here.deep ? "at night" : "in the twilight";
}
