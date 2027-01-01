/**
 * The weather at the airfields against the pilot's own minima, as the Go part
 * has it, see FieldSky, and the two fields these are typed into. It marks what
 * is below, and never says that a flight can go.
 */

/** @import { Minima, Plan, PlanField } from "../planner.d.ts" */
/** @import { Child } from "./dom.js" */

import { alternateName } from "./alternate.js";
import { h } from "./dom.js";
import { textField } from "./lengthform.js";
import { dot, nb } from "./parts.js";

/**
 * The worst of a flight's airfields in a few words: "open" where nobody knows
 * of one of them, and nothing is marked at the others, nor on the way.
 *
 * @param {Pick<Plan, "fields" | "onWay">} plan
 * @returns {{ mark: "ok" | "amber" | "open", words: string, isOnWay?: boolean }}
 */
export function skyOf({ fields, onWay }) {
  const [first] = fields.filter(({ sky }) => sky.state === "look");
  if (first) {
    const { airfield, sky } = first;
    return {
      mark: "amber",
      words: `${alternateName(airfield)} ${sky.marks[0].words}`,
    };
  }
  const passed = onWay?.reports.find(({ sky }) => sky.state === "look");
  if (passed) {
    const { metar, sky } = passed;
    return {
      mark: "amber",
      words: `${metar.station} on the way ${sky.marks[0].words}`,
      isOnWay: true,
    };
  }
  return fields.some(({ sky }) => sky.state === "unknown")
    ? { mark: "open", words: "not known" }
    : { mark: "ok", words: "above your minima" };
}

/**
 * What is marked at an airfield, a line each: null for nothing.
 *
 * @param {Pick<PlanField, "sky">} field
 * @returns {Child}
 */
export const skyPart = ({ sky: { marks } }) =>
  marks.length > 0 &&
  h(
    "p",
    { class: "low-sky" },
    marks.map(({ words, than }) =>
      h(
        "span",
        { class: "says" },
        dot("amber"),
        h("b", null, words),
        than && [", ", nb(than)],
      ),
    ),
  );

// ---- What is typed

/** The least and the most of each, as Go has the most. */
const CEILING = [100, 10_000];
const VISIBILITY = [100, 10_000];

const METRES = 1000;

/**
 * What is typed as feet, also as "1,500 ft", null for what can't be a ceiling.
 *
 * @param {string} text
 */
export function ceilingOf(text) {
  const digits = text.trim().replace(/(\d)[,.\s](?=\d{3}(\D|$))/, "$1");
  return within(CEILING, Number(digits.replace(/\s*ft$/i, "") || NaN));
}

/**
 * What is typed as a visibility, in metres: "1.5", "1,5 km" and "1500 m" are
 * one. null for what can't be one.
 *
 * @param {string} text
 */
export function visibilityOf(text) {
  const [, digits = "", unit = ""] =
    /^\s*(\d+(?:[.,]\d+)?)\s*(km|m)?\s*$/i.exec(text) ?? [];
  const value = Number(digits.replace(",", ".") || NaN);
  const isMetres = unit.toLowerCase() === "m" || (!unit && value >= 100);
  return within(VISIBILITY, Math.round(isMetres ? value : value * METRES));
}

/**
 * @param {number[]} range
 * @param {number} value
 */
const within = ([least, most], value) =>
  Number.isInteger(value) && value >= least && value <= most ? value : null;

/**
 * The minima as typed.
 *
 * @typedef {{ ceiling: string, visibility: string, wrong: string[] }} MinimaTyped
 */

/**
 * The form's fields of the minima kept, "" for none.
 *
 * @param {Minima[]} minima
 */
export function minimaTyped(minima) {
  const { ceilingFt = 0, visibilityM = 0 } = minima.at(-1) ?? {};
  return {
    ceiling: ceilingFt > 0 ? String(ceilingFt) : "",
    visibility: visibilityM > 0 ? String(visibilityM / METRES) : "",
  };
}

/**
 * Those typed, to be kept, or which of them can't be.
 *
 * @param {Omit<MinimaTyped, "wrong">} typed
 * @returns {{ minima: Minima[], wrong: string[] }}
 */
export function minimaFrom({ ceiling, visibility }) {
  const ceilingFt = ceiling.trim() === "" ? 0 : ceilingOf(ceiling);
  const visibilityM = visibility.trim() === "" ? 0 : visibilityOf(visibility);
  const wrong = [
    ceilingFt === null ? "ceiling" : "",
    visibilityM === null ? "visibility" : "",
  ].filter(Boolean);
  const isAny = Boolean(ceilingFt || visibilityM);
  return {
    minima:
      wrong.length === 0 && isAny
        ? [{ ceilingFt: ceilingFt ?? 0, visibilityM: visibilityM ?? 0 }]
        : [],
    wrong,
  };
}

/**
 * The two fields, for every aircraft.
 *
 * @param {MinimaTyped} typed what is typed is noted there
 * @returns {Child}
 */
export const minimaFields = (typed) => [
  h("h3", null, "Your weather minima"),
  h(
    "div",
    { class: "grid" },
    textField({
      id: "own-ceiling",
      label: "Lowest ceiling",
      value: typed.ceiling,
      hear: (text) => {
        typed.ceiling = text;
      },
      wrong: typed.wrong.includes("ceiling") ? "100 to 10,000 ft, please." : "",
      unit: "ft",
      more: { inputmode: "numeric", placeholder: "1,500" },
    }),
    textField({
      id: "own-visibility",
      label: "Least visibility",
      value: typed.visibility,
      hear: (text) => {
        typed.visibility = text;
      },
      wrong: typed.wrong.includes("visibility") ? "0.1 to 10 km, please." : "",
      unit: "km",
      more: { inputmode: "decimal", placeholder: "5" },
    }),
  ),
  h(
    "p",
    { class: "fine for-all" },
    "Marks a METAR or TAF below them, for every aircraft. Left empty: 1,500\u00a0ft and 5\u00a0km for VFR.",
  ),
];
