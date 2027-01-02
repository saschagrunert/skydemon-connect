/** What the sheet "Where to?" says, and where its map has each, see destinations.js. */

/** @import { Destination, DestinationPlace, DestinationsWhy, DestinationWeather, Mark } from "../planner.d.ts" */

import { shortClock } from "../draw/words.js";
import { dayOf, listed, zuluOfDay } from "./text.js";

/** The flying times to pick from, in minutes. */
export const TIMES = [30, 45, 60, 75, 90, 120, 150, 180, 210, 240];

/** @param {number} minutes */
export const timeText = (minutes) => shortClock(minutes, minutes >= 60);

/**
 * What was looked for, in a line.
 *
 * @param {object} search
 * @param {string} search.from Airfield.id
 * @param {number} search.departure
 * @param {number | null} search.back
 * @param {number} search.minutes
 * @param {number} now
 */
export const searchWords = ({ from, departure, back, minutes }, now) =>
  [
    `${from}, ${zuluOfDay(departure, now)}`,
    `up to ${timeText(minutes)}`,
    back !== null && `back ${zuluOfDay(back, now)}`,
  ]
    .filter(Boolean)
    .join(", ");

/**
 * Why nothing was looked for.
 *
 * @param {DestinationsWhy} why
 * @param {string} from as typed
 * @param {number} reach how far ahead a forecast is asked for, ms
 * @param {number} now
 */
export const whyWords = (why, from, reach, now) =>
  ({
    from:
      from.trim() === ""
        ? "Type the airfield you leave from"
        : `No airfield here is called ${from.trim()}`,
    ahead: `The forecast ends on ${dayOf(now + reach)}`,
    cruise: "This aircraft has no cruise to count with",
    none: "No airfield that far has a paved runway long enough",
  })[why];

/** What a sky is called. */
const SKIES = {
  clear: "clear",
  part: "some cloud",
  cloudy: "cloudy",
  fog: "fog",
  rain: "rain",
  snow: "snow",
  storm: "thunderstorms",
  "": "weather not known",
};

/** @param {Pick<DestinationWeather, "sky"> | null} weather */
export const skyWords = (weather) => SKIES[weather?.sky ?? ""];

/**
 * A mark as it stands in a line of its own.
 *
 * @param {Pick<Mark, "words">} mark
 */
export function markWords({ words }) {
  const text = words.join(" ");
  return text.slice(0, 1).toUpperCase() + text.slice(1);
}

/** What is heard once they are there. @param {number} count */
export const foundWords = (count) =>
  count === 0
    ? "No destination found"
    : `${count} destination${count === 1 ? "" : "s"} found`;

/**
 * Whose weather it is, and what nobody has looked at.
 *
 * @param {string[]} by the models
 * @param {boolean} isWindy whether the flights are counted in the wind
 * @param {boolean} isLeft whether the runways are what is left of them
 */
export const checkWords = (by, isWindy, isLeft) =>
  `${isLeft ? "Runway left" : "Length of the runway"} in metres. ` +
  `Weather by ${listed(by)}${isWindy ? "" : ", the flights in still air"}. ` +
  "A model knows no ceiling and misses much of the fog. " +
  "Airspace and NOTAMs aren't checked.";

// ---- The map

/** How large the map is drawn, and how far its places stay from its edge. */
export const MAP = { width: 340, height: 220, edge: 20 };

/** How far off its rings may be, NM. */
const RINGS = [10, 25, 50, 100, 200, 500];

/** @typedef {{ x: number, y: number }} Spot */

/**
 * Where the places are on a map as large as they allow, north up.
 *
 * @param {Pick<DestinationPlace, "lat" | "lon">} home
 * @param {Pick<DestinationPlace, "lat" | "lon">[]} places
 * @returns {{
 *   home: Spot, spots: Spot[], ring: Spot & { nm: number, r: number },
 *   sides: number[],
 * }} the ring with where its name stands, and the map's west, south, east and
 *   north, in degrees: beyond 180 for one across that
 */
export function laidOut(home, places) {
  const wide = Math.cos((home.lat * Math.PI) / 180);
  // In NM from home, to the east and to the south.
  const away = places.map(({ lat, lon }) => ({
    x: (((lon - home.lon + 540) % 360) - 180) * 60 * wide,
    y: (home.lat - lat) * 60,
  }));
  const range = (/** @type {"x" | "y"} */ key) => {
    const all = [0, ...away.map((one) => one[key])];
    return [Math.min(...all), Math.max(...all)];
  };
  const [[west, east], [north, south]] = [range("x"), range("y")];
  const { width, height, edge } = MAP;
  const scale = Math.min(
    (width - 2 * edge) / Math.max(east - west, 1),
    (height - 2 * edge) / Math.max(south - north, 1),
  );
  const at = (/** @type {Spot} */ { x, y }) => ({
    x: width / 2 + (x - (west + east) / 2) * scale,
    y: height / 2 + (y - (north + south) / 2) * scale,
  });
  const farthest = Math.max(...away.map(({ x, y }) => Math.hypot(x, y)), 1);
  const nm = Math.max(RINGS[0], ...RINGS.filter((ring) => ring <= farthest));
  const middle = at({ x: 0, y: 0 });
  const spots = away.map(at);
  const r = nm * scale;
  const lon = (/** @type {number} */ x) =>
    home.lon + (x - middle.x) / scale / 60 / wide;
  const lat = (/** @type {number} */ y) =>
    home.lat - (y - middle.y) / scale / 60;
  const sides = [lon(0), lat(height), lon(width), lat(0)];
  return {
    sides,
    home: middle,
    spots,
    ring: { nm, r, ...roomOn(middle, r, spots) },
  };
}

/**
 * The address of a picture of a map's ground: the sea, rivers and mountains of
 * Natural Earth with the borders on it, by Germany's weather service.
 *
 * @param {number[]} sides as laidOut has them
 */
export const groundOf = (sides) =>
  `https://maps.dwd.de/geoserver/dwd/wms?${new URLSearchParams({
    service: "WMS",
    version: "1.3.0",
    request: "GetMap",
    layers: "dwd:Natural_Earth_Map,dwd:Laender",
    styles: ",Laender_schwarz",
    // Or a small map is of squares.
    interpolations: "bicubic",
    format: "image/jpeg",
    crs: "CRS:84",
    bbox: sides.map((side) => side.toFixed(4)).join(),
    width: String(2 * MAP.width),
    height: String(2 * MAP.height),
  })}`;

/** How many cities are named at most. */
const CITIES = 8;
/** How wide a letter of a city's name is about, and how high, see .city. */
const LETTER = { width: 6, height: 11 };

/** @typedef {{ name: string, lat: number, lon: number }} City */
/** @typedef {{ x: number, y: number, wide: number, high: number }} Box its middle, and half its sides */

/**
 * The cities of web/cities.txt, the largest first.
 *
 * @param {string} text
 * @returns {City[]}
 */
export const citiesOf = (text) =>
  text
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [name, lat, lon] = line.split("\t");
      return { name, lat: Number(lat), lon: Number(lon) };
    });

/**
 * Where the names of the largest cities of a map stand: each at its place, or right
 * below or above that, clear of all else.
 *
 * @param {City[]} cities the largest first
 * @param {number[]} sides as laidOut has them
 * @param {Box[]} taken
 * @returns {(Spot & { name: string })[]}
 */
export function named(cities, [west, south, east, north], taken) {
  const { width, height } = MAP;
  const boxes = [...taken];
  const out = [];
  for (const { name, lat, lon } of cities) {
    // Once around, for a map across 180°.
    const turned = (((lon - west) % 360) + 360) % 360;
    const x = (turned / (east - west)) * width;
    const y = ((north - lat) / (north - south)) * height;
    if (x > width || y < 0 || y > height) {
      continue;
    }
    const wide = (name.length * LETTER.width) / 2;
    const high = LETTER.height / 2;
    const line = LETTER.height + 2;
    const box = [0, line, -line]
      .map((by) => ({ x, y: y + by, wide, high }))
      .find(
        (one) =>
          one.x - wide > 4 &&
          one.x + wide < width - 4 &&
          one.y - high > 4 &&
          one.y + high < height - 4 &&
          !boxes.some((other) => overlap(one, other)),
      );
    if (box) {
      boxes.push(box);
      out.push({ name, x: box.x, y: box.y });
    }
    if (out.length === CITIES) {
      break;
    }
  }
  return out;
}

/**
 * @param {Box} a
 * @param {Box} b
 */
const overlap = (a, b) =>
  Math.abs(a.x - b.x) < a.wide + b.wide + 2 &&
  Math.abs(a.y - b.y) < a.high + b.high + 2;

/**
 * Moves those apart that are nearer to each other than they may be.
 *
 * @param {Spot[]} spots
 * @param {number} least
 */
export function spread(spots, least) {
  const out = spots.map((spot) => ({ ...spot }));
  for (let round = 0; round < 8; round++) {
    for (const [i, a] of out.entries()) {
      for (const b of out.slice(i + 1)) {
        const far = Math.hypot(b.x - a.x, b.y - a.y);
        const lack = (least - far) / 2;
        if (lack > 0) {
          // Two at the same place go to the sides.
          const [x, y] = far ? [(b.x - a.x) / far, (b.y - a.y) / far] : [1, 0];
          Object.assign(a, { x: a.x - x * lack, y: a.y - y * lack });
          Object.assign(b, { x: b.x + x * lack, y: b.y + y * lack });
        }
      }
    }
  }
  return out;
}

/**
 * Where a ring has the most room for its name.
 *
 * @param {Spot} middle
 * @param {number} r
 * @param {Spot[]} spots
 */
function roomOn(middle, r, spots) {
  const { width, height, edge } = MAP;
  const all = Array.from({ length: 24 }, (_, i) => {
    const angle = (i * Math.PI) / 12;
    const x = middle.x + r * Math.sin(angle);
    const y = middle.y - r * Math.cos(angle);
    const isIn =
      x > 1.5 * edge &&
      x < width - 1.5 * edge &&
      y > edge / 2 &&
      y < height - edge / 2;
    const room = Math.min(...spots.map((s) => Math.hypot(s.x - x, s.y - y)));
    return { x, y, room: isIn ? room : -1 };
  });
  const { x, y } = all.reduce((best, one) =>
    one.room > best.room ? one : best,
  );
  return { x, y };
}
