/**
 * What the page makes of the GAFOR, and the words of it. It is this project's
 * own, see internal/gafor: the areas, the routes and the rules are the official
 * ones, the forecast is worked out from DWD's weather model, and the page has to
 * say so wherever it shows it.
 */

import { feet, zuluOfDay } from "./text.js";

/** An area of Germany, or a route of Austria or Switzerland. */
/**
 * @typedef {object} GaforPlace
 * @property {"DE" | "AT" | "CH"} country
 * @property {string} nr two digits
 * @property {string} name
 * @property {number} refFt the altitude its clouds are measured from
 * @property {[number, number][]} [ring] longitudes and latitudes of an area
 * @property {[number, number][]} [line] those of a route
 */

/**
 * How one can fly by sight there for a period, see gafor.Outlook.
 *
 * @typedef {object} Outlook
 * @property {string} class e.g. "D1"
 * @property {number | null} ceilingFt above refFt, null for none
 * @property {number} visibilityM 10,000 for all from there on
 * @property {string} weather e.g. "ISOL SHSN", "" for nothing
 */

/**
 * @typedef {object} Gafor
 * @property {number} run when the model's run began, in ms
 * @property {number} from when the first period does
 * @property {number} length how long each is, in ms
 * @property {number} count how many there are
 * @property {Map<string, Outlook[]>} places by country and number
 */

const HOUR = 60 * 60_000;
const CLASS = /^(?:[COX]|[DM][1-8]?)$/;
/** No more periods than these, whatever comes. */
const LONGEST = 100;

/**
 * The forecast that came, null for one that can't be read.
 *
 * @param {any} sent
 * @returns {Gafor | null}
 */
export function gaforOf(sent) {
  const { run, from, hours, places } = sent ?? {};
  const [began, first] = [Date.parse(run), Date.parse(from)];
  if (!(first >= began) || !(hours > 0) || typeof places !== "object") {
    return null;
  }
  /** @type {Map<string, Outlook[]>} */
  const all = new Map();
  for (const [id, periods] of Object.entries(places ?? {})) {
    if (!Array.isArray(periods) || !periods.every(isOutlook)) {
      return null;
    }
    all.set(id, periods);
  }
  const count = Math.min(
    LONGEST,
    ...[...all.values()].map(({ length }) => length),
  );
  return all.size > 0 && count > 0
    ? { run: began, from: first, length: hours * HOUR, count, places: all }
    : null;
}

/** @param {any} one */
const isOutlook = (one) =>
  CLASS.test(one?.class) &&
  (one.ceilingFt === null || Number.isFinite(one.ceilingFt)) &&
  Number.isFinite(one.visibilityM) &&
  typeof one.weather === "string";

/**
 * The period that a time is in, the first or the last for one before or after
 * all of them.
 *
 * @param {Gafor} gafor
 * @param {number} time
 */
export const periodAt = ({ from, length, count }, time) =>
  Math.min(Math.max(Math.floor((time - from) / length), 0), count - 1);

/**
 * Whether the forecast has a time.
 *
 * @param {Gafor} gafor
 * @param {number} time
 */
export const hasTime = ({ from, length, count }, time) =>
  time >= from && time < from + length * count;

/**
 * A period, e.g. "12–14Z", with its day where that isn't today.
 *
 * @param {Gafor} gafor
 * @param {number} period
 * @param {number} now
 */
export function periodWords({ from, length }, period, now) {
  const start = new Date(from + period * length);
  const hour = (/** @type {Date} */ time) =>
    String(time.getUTCHours()).padStart(2, "0");
  const words = `${hour(start)}–${hour(new Date(start.getTime() + length))}Z`;
  const isToday =
    start.toISOString().slice(0, 10) ===
    new Date(now).toISOString().slice(0, 10);
  const day = start.toLocaleDateString("en-GB", {
    weekday: "short",
    timeZone: "UTC",
  });
  return isToday ? words : `${day} ${words}`;
}

/** When the run began, e.g. "09:00Z". */
export const runWords = (
  /** @type {Gafor} */ { run },
  /** @type {number} */ now,
) => zuluOfDay(run, now);

/** The classes, the best first, by their letters. */
export const CLASSES = /** @type {const} */ ([
  ["C", "Clear"],
  ["O", "Open"],
  ["D", "Difficult"],
  ["M", "Marginal"],
  ["X", "Closed"],
]);

/** What a class is called, whatever its number. */
export const classWords = (/** @type {string} */ name) =>
  CLASSES.find(([letter]) => name.startsWith(letter))?.[1] ?? name;

const AMOUNTS = new Map([
  ["ISOL", "Isolated"],
  ["OCNL", "Occasional"],
  ["FRQ", "Widespread"],
]);
const WEATHER = new Map([
  ["TS", "thunderstorms"],
  ["FZRA", "freezing rain"],
  ["SN", "snow"],
  ["SHSN", "snow showers"],
  ["FG", "fog"],
  ["RA", "rain"],
  ["SHRA", "rain showers"],
  ["DZ", "drizzle"],
]);

/**
 * The weather in words, as it came where it isn't known.
 *
 * @param {string} sent
 */
export function weatherWords(sent) {
  const [amount, what] = sent.split(" ");
  const [much, words] = [AMOUNTS.get(amount), WEATHER.get(what)];
  return much && words ? `${much} ${words}` : sent;
}

/**
 * The clouds, by their altitude.
 *
 * @param {Outlook} outlook
 * @param {number} refFt
 */
export function cloudWords({ ceilingFt }, refFt) {
  if (ceilingFt === null) {
    return "None below 10,000 ft";
  }
  return ceilingFt < 0
    ? `Below ${feet(refFt)}, the reference`
    : `${feet(refFt + ceilingFt)}, ${feet(ceilingFt)} above the reference`;
}

/** How far one sees. */
export const visibilityWords = (/** @type {Outlook} */ { visibilityM: m }) =>
  m >= 10_000 ? "10 km or more" : `${(m / 1000).toFixed(1)} km`;

/**
 * The limits of the classes: what each row of the ceiling has for each column
 * of the visibility, the lowest first.
 *
 * @type {{ of: string, ft: string[], km: string[], rows: string[][] }[]}
 */
export const LIMITS = [
  {
    of: "Germany",
    km: ["0", "1.5", "5", "8", "10"],
    ft: ["5,000", "2,000", "1,000", "500", "0"],
    rows: [
      ["X", "M6", "D3", "O", "C"],
      ["X", "M6", "D3", "O", "O"],
      ["X", "M7", "D4", "D1", "D1"],
      ["X", "M8", "M5", "M2", "M2"],
      ["X", "X", "X", "X", "X"],
    ],
  },
  {
    of: "Austria, Switzerland",
    km: ["0", "2", "5", "8"],
    ft: ["2,000", "1,500", "1,000", "0"],
    rows: [
      ["X", "M", "D", "O"],
      ["X", "M", "D", "D"],
      ["X", "M", "M", "M"],
      ["X", "X", "X", "X"],
    ],
  },
];
