// What of the forecast's weather a flight runs into: clouds, ice, showers and
// thunderstorms, each as an amber sign on a choice and on the flight's line. A
// hint of one coarse model: nothing says that a way is free of it.

/** @import { Choice, Weather, WeatherKind } from "../planner.d.ts" */
/** @import { Box, Frame, Shape } from "./types.d.ts" */
/** @import { Places } from "./places.js" */

import { alongOf } from "./shape.js";
import { round, svg } from "./svg.js";

/** What each is called beside its sign, and after "through". */
export const WEATHER =
  /** @type {Record<WeatherKind, { name: string, spoken: string }>} */ ({
    thunder: { name: "Thunderstorms", spoken: "thunderstorms" },
    ice: { name: "Ice", spoken: "clouds with ice" },
    showers: { name: "Showers", spoken: "showers" },
    cloud: { name: "Cloud", spoken: "clouds" },
  });

/** Half the width of a sign, and half its height, px. */
export const SIGN = { x: 8, y: 7.5 };

/** A cloud above what falls of it, its base at 0. */
const ABOVE =
  "M-4.8 0.6a3.3 3.3 0 0 1-.5-6.5A4.6 4.6 0 0 1 3.2-6.4 3.6 3.6 0 0 1 4.9.6Z";

/** @type {Record<WeatherKind, { cloud?: string, lines?: string, bolt?: string }>} */
const SIGNS = {
  thunder: { cloud: ABOVE, bolt: "M1.4 1.2-2.6 5H-.4L-1.6 8.2 2.8 3.9H.5Z" },
  ice: {
    lines:
      "M0-6.8V6.8M-5.9-3.4 5.9 3.4M-5.9 3.4 5.9-3.4M-2-5.6 0-3.8 2-5.6" +
      "M-2 5.6 0 3.8 2 5.6",
  },
  showers: {
    cloud: ABOVE,
    lines: "M-3 2.8-4 5.8M.6 2.8-.4 5.8M4.2 2.8 3.2 5.8",
  },
  cloud: {
    cloud:
      "M-5.4 4.4a3.8 3.8 0 0 1-.6-7.5A5.2 5.2 0 0 1 3.5-3.7 4.1 4.1 0 0 1 5.5 4.4Z",
  },
};

/**
 * The sign of a kind of weather, its middle at a place, with a rim of the page's
 * colour around it.
 *
 * @param {WeatherKind} kind
 * @param {number} [x]
 * @param {number} [y]
 */
export function weatherSign(kind, x = 0, y = 0) {
  const { cloud, lines, bolt } = SIGNS[kind];
  return svg(
    "g",
    {
      class: "fd-weather",
      transform: x || y ? `translate(${round(x)} ${round(y)})` : null,
    },
    ...(lines
      ? [
          svg("path", { class: "fd-rim-of", d: lines }),
          svg("path", { class: "fd-stroke", d: lines }),
        ]
      : []),
    ...[cloud, bolt].map((d) => d && svg("path", { d })).filter((one) => !!one),
  );
}

/**
 * What a flight runs into, in words after "through", "" for nothing.
 *
 * @param {Weather[]} weather
 */
export const throughWeather = (weather) =>
  weather.length > 0
    ? `through ${weather.map(({ kind }) => WEATHER[kind].spoken).join(" and ")} by the forecast`
    : "";

/**
 * What of it is at a place so many NM from the start, in words, "" for nothing.
 *
 * @param {Choice} choice
 * @param {number} nm
 */
export const weatherWords = ({ weather }, nm) => {
  const all = weather.filter((one) =>
    one.in.some(([from, to]) => nm >= from && nm <= to),
  );
  return all.length > 0
    ? `in ${all.map(({ kind }) => WEATHER[kind].spoken).join(" and ")} by the forecast`
    : "";
};

/** From so many px on between two of a kind each has a sign. */
const APART = 56;

/**
 * Where the signs belong: one in the middle of each stretch, of short ones close
 * to each other one for all.
 *
 * @param {Weather[]} weather
 * @param {(nm: number) => number} xOf
 * @returns {{ kind: WeatherKind, left: number, right: number }[]}
 */
export const stretchesOf = (weather, xOf) =>
  weather.flatMap(({ kind, in: parts }) => {
    /** @type {{ kind: WeatherKind, left: number, right: number }[]} */
    const rows = [];
    for (const [from, to] of parts) {
      const [left, right] = [xOf(from), xOf(to)];
      const last = rows[rows.length - 1];
      if (last && left - last.right < APART) {
        last.right = right;
      } else {
        rows.push({ kind, left, right });
      }
    }
    return rows;
  });

/**
 * The places of a sign at a stretch of the line, the best first: in its middle,
 * close above the line, else below it or along.
 *
 * @param {{ left: number, right: number }} stretch
 * @param {(x: number) => number} lineAt how high the line is there, px
 * @returns {{ x: number, y: number }[]}
 */
export function signPlaces({ left, right }, lineAt) {
  const middle = (left + right) / 2;
  const half = Math.max((right - left) / 2, SIGN.x);
  const list = [];
  for (let by = 0; by <= half; by += 5) {
    for (const x of by === 0 ? [middle] : [middle - by, middle + by]) {
      for (const off of [-15, 15, -24, 24]) {
        list.push({
          x,
          y: lineAt(x) + off,
          cost: by / 30 + Math.abs(off) / 12,
        });
      }
    }
  }
  return list.sort((a, b) => a.cost - b.cost);
}

/**
 * The room a sign takes.
 *
 * @param {{ x: number, y: number }} place
 * @returns {Box}
 */
export const signBox = ({ x, y }) => ({
  ...{ left: x - SIGN.x, right: x + SIGN.x },
  ...{ top: y - SIGN.y, bottom: y + SIGN.y },
});

/**
 * Sets the signs at the pick's line, each where nothing else is.
 *
 * @param {Places} places
 * @param {Choice} pick
 * @param {Shape | null} shape null where the aircraft isn't known
 * @param {(box: Box) => number} hillCost see hills.js
 */
export function setWeather(places, pick, shape, hillCost) {
  if (!shape) {
    return;
  }
  const { frame } = places;
  const along = alongOf(pick, shape);
  const line = placesOn(frame, shape);
  for (const { kind, ...stretch } of stretchesOf(pick.weather, (nm) =>
    frame.x(along(nm)[0]),
  )) {
    const free = signPlaces(stretch, line).filter((place) => {
      const box = signBox(place);
      return (
        box.top > frame.sky &&
        box.bottom < frame.axis - 3 &&
        places.isFree(box, 2)
      );
    });
    const best =
      free.find((place) => hillCost(signBox(place)) === 0) ?? free[0];
    if (best) {
      const box = signBox(best);
      places.taken.push(box);
      places.lateGaps.push(box);
      places.late.push(weatherSign(kind, best.x, best.y));
    }
  }
}

/**
 * Says how high the line is, px.
 *
 * @param {Frame} frame
 * @param {Shape} shape
 * @returns {(x: number) => number}
 */
function placesOn(frame, { line }) {
  const all = line.map(([minutes, ft]) => [frame.x(minutes), frame.y(ft)]);
  return (x) => {
    const i = all.findIndex(([at]) => at >= x);
    if (i <= 0) {
      return all[i < 0 ? all.length - 1 : 0][1];
    }
    const [[x1, y1], [x2, y2]] = [all[i - 1], all[i]];
    return y1 + ((y2 - y1) * (x - x1)) / (x2 - x1 || 1);
  };
}
