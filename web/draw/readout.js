// One place along the flight, read out while a mouse or a finger points at
// it, or as the arrow keys go along: its time, altitude, fuel and miles.

/** @import { Choice, ChoicePoint, FuelUnit } from "../planner.d.ts" */
/** @import { DrawnFlight, Frame, Reading, Shape, WordBox, Words } from "./types.d.ts" */

import { atMinute, lasts } from "./flight.js";
import { clamp } from "./geometry.js";
import { perNM, spotsOf } from "./shape.js";
import { round, svg, text, widthOf } from "./svg.js";
import {
  altitudeText,
  bold,
  capital,
  clock,
  fromText,
  fuelText,
  levelText,
  pointText,
  rich,
  shortClock,
  zeros,
} from "./words.js";
import { symbolScale } from "./sky.js";
import { windAt } from "./wind.js";

/** How near a point is meant, px, by a pointer and by the keys. */
const NEAR = 5;
const NEAR_KEYS = 0.6;

/**
 * What stands at a place of the flight.
 *
 * @param {Frame} frame
 * @param {DrawnFlight} flight
 * @param {Choice} pick
 * @param {Shape | null} shape
 * @param {number} x
 * @param {boolean} exact whether by the keys, a minute at a time
 * @returns {Reading}
 */
export function readingAt(frame, flight, pick, shape, x, exact) {
  const spots = spotsOf(frame, pick, shape);
  const far = spots.map((spot) => Math.abs(spot.x - x));
  const nearest = far.indexOf(Math.min(...far));
  const at = far[nearest] < (exact ? NEAR_KEYS : NEAR) ? nearest : -1;
  const value = ((at < 0 ? x : spots[at].x) - frame.left) / frame.scaleX;
  const point = at < 0 ? null : pick.points[at];
  const name = point ? pointName(point) : null;
  if (!shape) {
    return blankReading(frame, pick, { at, value, name, spots });
  }
  const place = atMinute(pick, clamp(value, 0, lasts(pick)));
  const left = pick.usable === null ? null : pick.usable - place.burned;
  const toGo = pick.dist - place.nm;
  const minutes = Math.round(place.min);
  // Between two altitudes feet, by the ten.
  const ft = Math.round(place.ft);
  const altitude = pick.heights.includes(ft)
    ? levelText(pick, ft)
    : altitudeText(Math.round(ft / 10) * 10, "ft");
  return {
    x: frame.x(place.min),
    y: frame.y(place.ft),
    at,
    words: [
      name
        ? rich`${name} ${bold(shortClock(minutes, frame.inHours))}`
        : bold(clock(minutes, frame.inHours)),
      bold(altitude),
      fuelWords(left, place.burned, flight.fuelUnit),
      rich`${bold(`${Math.round(toGo)} NM`)} to go`,
      ...(hasWind(frame, pick) ? [windWords(pick, place.min)] : []),
    ],
    place: {
      nm: place.nm,
      ft: place.ft,
      min: place.min,
      left,
      toGo,
      point: point?.id ?? null,
    },
  };
}

/**
 * Whether a reading has a column of the wind: only beside rows is there
 * room for it.
 *
 * @param {Frame} frame
 * @param {Choice} pick
 */
const hasWind = ({ rows }, { wind }) =>
  rows !== null && (wind?.at ?? []).length > 0;

/**
 * The wind at a place in level flight, e.g. "188°/8, 4 kt head": where it
 * is from, how strong, and what it gives or takes. "" in a climb or descent.
 *
 * @param {Choice} pick
 * @param {number} minutes
 * @returns {Words}
 */
function windWords(pick, minutes) {
  const wind = windAt(pick, minutes);
  if (!wind) {
    return "";
  }
  const by = Math.round(Math.abs(wind.tail));
  const from = `${fromText(wind.from)}/${Math.round(wind.kt)}`;
  return by === 0
    ? `${from}, no headwind`
    : rich`${from}, ${bold(`${by} kt`)} ${wind.tail > 0 ? "tail" : "head"}`;
}

/**
 * The fuel at a place: what is left, or short, or, where nobody knows what
 * is in the tanks, what is burned until there.
 *
 * @param {number | null} left
 * @param {number} burned
 * @param {FuelUnit} unit
 */
const fuelWords = (left, burned, unit) =>
  left === null
    ? rich`${bold(fuelText(burned, unit))} burned`
    : rich`${bold(fuelText(Math.abs(left), unit))} ${left < 0 ? "short" : "left"}`;

/**
 * A place where the aircraft isn't known: its miles and altitude alone.
 *
 * @param {Frame} frame
 * @param {Choice} pick
 * @param {{ at: number, value: number, name: string | null, spots: { x: number, ft: number }[] }} here
 * @returns {Reading}
 */
function blankReading(frame, pick, { at, value, name, spots }) {
  const per = perNM(frame, pick);
  const nm = clamp(value / per, 0, pick.dist);
  const next = pick.points.findIndex((point) => point.nm >= nm - 1e-6);
  const ft = pick.heights[Math.max(1, next) - 1];
  return {
    x: frame.x(nm * per),
    y: frame.y(at < 0 ? ft : spots[at].ft),
    at,
    words: [
      name ?? `${Math.round(nm)} NM`,
      bold(levelText(pick, ft)),
      rich`${bold(`${Math.round(pick.dist - nm)} NM`)} to go`,
    ],
    place: {
      nm,
      ft,
      min: null,
      left: null,
      toGo: pick.dist - nm,
      point: at < 0 ? null : pick.points[at].id,
    },
  };
}

/**
 * A point's name at the head of the readout, e.g. "EDFE" or "Point 3".
 *
 * @param {ChoicePoint} point
 */
function pointName(point) {
  if (point.coded) {
    return point.id.length > 14 ? point.id.slice(0, 13) + "…" : point.id;
  }
  const words = pointText(point).replace(/^the /, "");
  return capital(words)[0].text;
}

/**
 * The widest the words of a reading get, so that they keep their places
 * while a finger slides along.
 *
 * @param {Frame} frame
 * @param {DrawnFlight} flight
 * @param {Choice} pick
 * @returns {Words[]}
 */
function widestReading(frame, flight, pick) {
  const names = pick.points.map(pointName);
  const name = names.reduce((a, b) =>
    widthOf(b, 13) > widthOf(a, 13) ? b : a,
  );
  const toGo = rich`${bold(`${Math.round(pick.dist)} NM`)} to go`;
  if (pick.path.length === 0) {
    const isInFeet = pick.levelUnits.includes("ft");
    const altitude = isInFeet ? altitudeText(frame.top, "ft") : "FL000";
    return [`${name} `, bold(altitude), toGo].map(zeros);
  }
  // The most at the start, the least, or the most short, at the end.
  const fuels = [pick.usable, pick.left].map((left) =>
    zeros(fuelWords(left, pick.trip ?? 0, flight.fuelUnit)),
  );
  const [first, last] = fuels.map((words) => widthOf(words, 13));
  return [
    rich`${name} ${bold(shortClock(Math.round(frame.span), frame.inHours))}`,
    bold(altitudeText(frame.top, "ft")),
    fuels[last > first ? 1 : 0],
    toGo,
    ...(hasWind(frame, pick) ? [rich`000°/00, ${bold("00 kt")} head`] : []),
  ].map(zeros);
}

/** The index of the wind among the columns, the last one. */
const WIND = 4;
/** The least gap between two columns of a reading, px, and the widest. */
const COLUMN_GAP = 7;
const WIDE_GAP = 28;

/**
 * The columns of a reading as they fit into a room, in a smaller size where
 * they must. With a large text the wind gives way, then the miles to go,
 * then the altitude, which the sky shows, too, and at last the fuel.
 *
 * @param {Words[]} widest
 * @param {number} usual their usual size
 * @param {number} room
 */
function readingColumns(widest, usual, room) {
  const all = widest.map((_, i) => i);
  const calm = all.slice(0, WIND);
  const last = calm.length - 1;
  const forms = [
    { shown: all, size: usual },
    { shown: all, size: 12 },
    ...(all.length > WIND ? [{ shown: calm, size: usual }] : []),
    { shown: calm, size: 12 },
    { shown: calm.filter((i) => i !== last), size: 12 },
    { shown: calm.filter((i) => i !== last && i !== 1), size: 12 },
    { shown: [0], size: 12 },
  ].map(({ shown, size }) => {
    const widths = shown.map((i) => widthOf(widest[i], size));
    const free = room - widths.reduce((a, b) => a + b, 0);
    const gap = Math.min(WIDE_GAP, free / Math.max(1, shown.length - 1));
    return { shown, size, widths, gap };
  });
  return forms.find(({ gap }) => gap >= COLUMN_GAP) ?? forms[forms.length - 1];
}

/**
 * The words of a reading in columns from left on, and where they end.
 *
 * @param {Frame} frame
 * @param {DrawnFlight} flight
 * @param {Choice} pick
 * @param {Words[]} words
 * @param {number} left
 */
export function readoutWords(frame, flight, pick, words, left) {
  const y = frame.rows ? frame.say : frame.flag;
  const { shown, size, widths, gap } = readingColumns(
    widestReading(frame, flight, pick),
    frame.size,
    frame.width - left,
  );
  let x = left;
  const elements = shown.map((column, i) => {
    const element = text(x, y, words[column], {
      class: "fd-read",
      "font-size": size === frame.size ? null : size,
    });
    x += widths[i] + gap;
    return element;
  });
  return { elements, right: x - gap };
}

/**
 * The line through a place, from the sky to the clock, but not through the
 * flight's own line or a word, a dot where there is no symbol, and a notch
 * at the pick's blocks.
 *
 * @param {Frame} frame
 * @param {Reading} reading
 * @param {{ said: WordBox[], hasSymbol: boolean, foot: number | null }} around
 *   the words of the sky, whether the point there has a symbol, and where
 *   the pick's blocks end
 */
export function pointerElements(frame, { x, y }, { said, hasSymbol, foot }) {
  const at = Math.round(x) + 0.5;
  const free = 10 * symbolScale(frame);
  const holes = [
    { from: y - free, to: y + free },
    ...said
      .filter((word) => word.left - 3 < x && word.right + 3 > x)
      .map((word) => ({ from: word.top - 3, to: word.bottom + 3 })),
  ].sort((a, b) => a.from - b.from);
  let line = "";
  let from = frame.sky + (frame.rows ? 6 : 2);
  for (const hole of [...holes, { from: frame.axis, to: Infinity }]) {
    if (hole.from > from + (hole.to === Infinity ? 0 : 1)) {
      line += `M${at} ${round(from)}V${round(hole.from)}`;
    }
    from = Math.max(from, hole.to);
  }
  return [
    svg("path", { d: line }),
    ...(hasSymbol
      ? []
      : [svg("circle", { class: "fd-dot", cx: x, cy: y, r: 5 })]),
    ...(foot === null
      ? []
      : [
          svg("path", {
            class: "fd-notch",
            d: `M${round(x - 5)} ${round(foot)}h10l-5-6Z`,
          }),
        ]),
  ];
}
