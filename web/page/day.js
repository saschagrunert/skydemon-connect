/**
 * The weather at an airfield by the forecast alone, as a strip of hours below its
 * compass: low cloud, rain and gusts, and when the flight is there. It has none of
 * the marks of a METAR or a TAF, as a model knows no ceiling and misses much of
 * the fog: see minima.js for these.
 */

/** @import { FieldDay, FieldHour, PlanField } from "../planner.d.ts" */
/** @import { Child } from "./dom.js" */

import { h, s } from "./dom.js";
import { percent } from "./gauge.js";
import { classes } from "./parts.js";
import { listed, number, zulu } from "./text.js";

const HOUR = 3600_000;

/** What fills a bar: heavy rain in an hour, mm, and a storm, kt. */
const [MOST_MM, MOST_KT] = [4, 40];

/** From how much low cloud on a screen reader is told of it, percent. */
const CLOUDY = 60;

/** The signs before the lanes. */
const SIGNS = {
  cloud:
    "M4.4 11.5a2.9 2.9 0 0 1-.2-5.8 4.1 4.1 0 0 1 7.9-.3 3.1 3.1 0 0 1-.3 6.1Z",
  rain: "M8 2c2.5 3.3 4 5.4 4 7.4a4 4 0 0 1-8 0C4 7.4 5.5 5.3 8 2Z",
  gust: "M2 6h7.5a2 2 0 1 0-2-2M2 9.5h10.5a2 2 0 1 1-2 2",
};

/**
 * @param {Pick<PlanField, "day" | "at">} field
 * @returns {Child}
 */
export function dayPart({ day, at }) {
  if (!day) {
    return null;
  }
  const { from, hours } = day;
  const share = (/** @type {number} */ ms) =>
    percent(ms - from, hours.length * HOUR);
  return h(
    "div",
    { class: "day", role: "img", "aria-label": dayWords(day) },
    lane("cloud", day, ({ low, fog, thunder }) => ({
      name: classes(fog && "fog", thunder && "storm"),
      share: fog ? 1 : (low ?? 0) / 100,
      words: [
        thunder && "thunderstorms",
        fog ? "fog" : low !== null && `low cloud ${low} %`,
      ]
        .filter(Boolean)
        .join(", "),
    })),
    lane(
      "rain",
      day,
      ({ rainMm }) => ({
        name: "",
        share: (rainMm ?? 0) / MOST_MM,
        words: rainMm !== null && `${rainMm.toFixed(1)} mm`,
      }),
      most(hours, "rainMm", (mm) => `${mm.toFixed(mm > 0 ? 1 : 0)}\u00a0mm`),
    ),
    lane(
      "gust",
      day,
      ({ gustKt }) => ({
        name: "",
        share: (gustKt ?? 0) / MOST_KT,
        words: gustKt !== null && `gusts ${gustKt} kt`,
      }),
      most(hours, "gustKt", (kt) => `${number(kt)}\u00a0kt`),
    ),
    h(
      "div",
      { class: "clocks" },
      hours.map((_, i) => {
        const time = new Date(from + i * HOUR);
        // Not where it would be cut.
        const isIn = i > 0 && i < hours.length - 1;
        return (
          isIn &&
          time.getUTCHours() % 6 === 0 &&
          h(
            "span",
            { style: { left: share(time.getTime()) } },
            `${time.toISOString().slice(11, 13)}Z`,
          )
        );
      }),
      at !== null && h("i", { class: "there", style: { left: share(at) } }),
    ),
  );
}

/**
 * @typedef {{ name: string, share: number, words: string | false }} Cell
 */

/**
 * A lane with its sign, a cell for each hour and, where it has some, the most of
 * them.
 *
 * @param {keyof typeof SIGNS} name
 * @param {FieldDay} day
 * @param {(hour: FieldHour) => Cell} cellOf
 * @param {string} [figure]
 */
const lane = (name, { from, hours }, cellOf, figure = "") => [
  s(
    "svg",
    { viewBox: "0 0 16 16", "aria-hidden": "true" },
    s("path", { d: SIGNS[name] }),
  ),
  h(
    "div",
    { class: "hours of-" + name },
    hours.map((hour, i) => {
      const cell = cellOf(hour);
      return h("i", {
        class: cell.name,
        title: cell.words && `${zulu(from + i * HOUR)} ${cell.words}`,
        style: { "--share": String(Math.min(cell.share, 1)) },
      });
    }),
  ),
  h("b", null, figure),
];

/**
 * The most of some hours, a dash where nobody knows any.
 *
 * @param {FieldHour[]} hours
 * @param {"rainMm" | "gustKt"} key
 * @param {(value: number) => string} text
 */
function most(hours, key, text) {
  const all = hours.flatMap((hour) => hour[key] ?? []);
  return all.length > 0 ? text(Math.max(...all)) : "–";
}

/**
 * All of it in words, for a screen reader.
 *
 * @param {FieldDay} day
 */
export function dayWords({ from, by, hours }) {
  const when = (/** @type {(hour: FieldHour) => boolean} */ is) =>
    listed(
      runsOf(hours.map(is)).map(
        ([a, b]) => `${zulu(from + a * HOUR)} to ${zulu(from + b * HOUR)}`,
      ),
    );
  const mm = most(hours, "rainMm", (value) => `${value.toFixed(1)} mm`);
  /** @type {[string, string, string][]} */
  const all = [
    ["thunderstorms", when(({ thunder }) => thunder), ""],
    ["fog", when(({ fog }) => fog), ""],
    ["low cloud", when(({ low }) => (low ?? 0) >= CLOUDY), ""],
    [
      "rain or snow",
      when(({ rainMm }) => (rainMm ?? 0) > 0),
      `, up to ${mm} an hour`,
    ],
  ];
  const gusts = most(hours, "gustKt", (kt) => `${number(kt)} kt`);
  return (
    `By ${listed(by)}, ${zulu(from)} to ${zulu(from + hours.length * HOUR)}: ` +
    [
      ...all
        .filter(([, times]) => times)
        .map(([what, times, more]) => `${what} ${times}${more}`),
      `gusts ${gusts === "–" ? "not known" : `up to ${gusts}`}`,
    ].join("; ")
  );
}

/**
 * From where to where a list is true, each end the first that isn't any more.
 *
 * @param {boolean[]} list
 * @returns {[number, number][]}
 */
function runsOf(list) {
  /** @type {[number, number][]} */
  const runs = [];
  list.forEach((is, i) => {
    const last = runs.at(-1);
    if (is && last?.[1] === i) {
      last[1] = i + 1;
    } else if (is) {
      runs.push([i, i + 1]);
    }
  });
  return runs;
}

/**
 * Whose the strips are, and what they don't tell, in an element for paper to
 * leave out.
 *
 * @param {Pick<PlanField, "day">[]} fields
 */
export function dayNote(fields) {
  const by = dayBy(fields);
  return by && h("span", { class: "day-note" }, by);
}

/**
 * That as text, "" without any.
 *
 * @param {Pick<PlanField, "day">[]} fields
 */
export function dayBy(fields) {
  const names = fields.flatMap(({ day }) => day?.by ?? []);
  return names.length > 0
    ? `Low cloud, rain and gusts by the hour: ${listed([...new Set(names)])}. A model knows no ceiling and misses much of the fog.`
    : "";
}
