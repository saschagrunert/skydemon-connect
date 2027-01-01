/**
 * The points of a route as its sheet changes them, and the altitudes typed
 * there: see routesheet.js.
 */

/** @import { RoutePoint } from "../planner.d.ts" */

import { number } from "./text.js";

/**
 * A point of the sheet: key tells it from the others wherever it moves, and
 * text is the altitude of the leg to it as it is typed.
 *
 * @typedef {object} Stop
 * @property {string} key
 * @property {RoutePoint} point
 * @property {string} text
 */

/** @typedef {Pick<RoutePoint, "levelFt" | "flightLevel">} Level */

/** The highest flight level, as Go has it. */
const MOST_FL = 999;
/** What is typed without its unit is a flight level below this, else feet. */
const LEAST_FT = 500;

export const LEVELS = "In ft or as FL95, please.";

/**
 * An altitude as its field has it, without the unit of feet, which stands
 * beside it: "" for none.
 *
 * @param {Level} level
 */
export const levelText = ({ levelFt, flightLevel }) =>
  levelFt === 0
    ? ""
    : flightLevel
      ? `FL${Math.round(levelFt / 100)}`
      : number(levelFt);

/**
 * An altitude typed, "4500", "4,500 ft", "FL95", or "95" alone, as the keys for
 * figures have no letters: null for what can't be one, and 0 for nothing, which
 * is that of the leg before.
 *
 * @param {string} text
 * @returns {Level | null}
 */
export function levelOf(text) {
  const plain = text.trim().replace(/(\d)[,.\s](?=\d{3}(\D|$))/, "$1");
  if (plain === "") {
    return { levelFt: 0, flightLevel: false };
  }
  const [, before, figure, after] =
    /^(fl)?\s*(\d{1,5})\s*(ft)?$/i.exec(plain) ?? [];
  const value = Number(figure);
  if (!value || (before && after)) {
    return null;
  }
  const flightLevel = before ? true : !after && value < LEAST_FT;
  const levelFt = flightLevel ? value * 100 : value;
  return levelFt >= LEAST_FT && levelFt <= MOST_FL * 100
    ? { levelFt, flightLevel }
    : null;
}

/**
 * A point at the altitude typed for it: one nobody has touched stays as it is,
 * and null is for what can't be one.
 *
 * @param {Stop} stop
 * @returns {RoutePoint | null}
 */
export function typedPoint({ point, text }) {
  if (text === levelText(point)) {
    return point;
  }
  const level = levelOf(text);
  return level && { ...point, ...level };
}

/**
 * The stops with the one at i before its neighbour, or behind it. The altitudes
 * are the legs', so they stay where they are.
 *
 * @param {Stop[]} stops
 * @param {number} i
 * @param {-1 | 1} by
 */
export function moved(stops, i, by) {
  const all = [...stops];
  all[i] = atLegOf(stops[i + by], stops[i]);
  all[i + by] = atLegOf(stops[i], stops[i + by]);
  return all;
}

/**
 * The stops with the one at i at another place, and those between one on.
 *
 * @param {Stop[]} stops
 * @param {number} i
 * @param {number} to
 */
export function movedTo(stops, i, to) {
  const by = to < i ? -1 : 1;
  let all = stops;
  for (let at = i; at !== to; at += by) {
    all = moved(all, at, by);
  }
  return all;
}

/**
 * @param {Stop} stop
 * @param {Stop} place
 * @returns {Stop} stop on the leg of place
 */
const atLegOf = ({ key, point }, { text, point: { ...leg } }) => ({
  key,
  text,
  point: {
    ...point,
    levelFt: leg.levelFt,
    flightLevel: leg.flightLevel,
    levelAtEnd: leg.levelAtEnd,
  },
});

/**
 * The stops with another point in the place of the one at i.
 *
 * @param {Stop[]} stops
 * @param {number} i
 * @param {RoutePoint} point
 */
export function putAt(stops, i, point) {
  const all = [...stops];
  all[i] = atLegOf({ key: stops[i].key, point, text: "" }, stops[i]);
  return all;
}

/**
 * The stops with a point put in before the one at i: the leg goes on there at
 * the altitude it had, so a change to that is over by then.
 *
 * @param {Stop[]} stops
 * @param {number} i
 * @param {string} key
 * @param {RoutePoint} point
 */
export function putIn(stops, i, key, point) {
  const next = stops[i];
  return [
    ...stops.slice(0, i),
    atLegOf({ key, point, text: "" }, next),
    { ...next, point: { ...next.point, levelAtEnd: false } },
    ...stops.slice(i + 1),
  ];
}
