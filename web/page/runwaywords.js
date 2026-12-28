/**
 * What the page says of runways and of what is needed on them, in the
 * section and in its sheets alike.
 */

/** @import { EndSums, FieldPick, FieldWind, PlanField } from "../planner.d.ts" */
/** @import { Child } from "./dom.js" */

import { isGusty } from "../draw/words.js";
import { h, s } from "./dom.js";
import { number } from "./text.js";

/** What can be on a runway, as the Go part has it, by what it is called. */
export const GROUNDS =
  /** @type {[Exclude<FieldPick["state"], "">, string][]} */ ([
    ["dry", "Dry"],
    ["wet", "Wet"],
    ["water", "Water or slush"],
    ["wetsnow", "Wet snow"],
    ["drysnow", "Dry snow"],
  ]);

/**
 * A length, or a distance.
 *
 * @param {number} metres
 */
export const m = (metres) => `${number(metres)}\u00a0m`;

/**
 * What is needed on a runway, from a cooler day's to a hot one's where the
 * temperature isn't known.
 *
 * @param {Pick<EndSums, "coolM" | "needM">} end
 * @param {string} [to] " to " where it is read aloud
 */
export const needed = ({ coolM, needM }, to = "–") =>
  `${coolM > 0 ? number(coolM) + to : ""}${m(needM)}`;

/** @param {string} words */
export const sentence = (words) =>
  `${words.slice(0, 1).toUpperCase()}${words.slice(1)}.`;

/** @param {Pick<EndSums, "name">} end */
export const runwayName = ({ name }) =>
  name === "yours" ? "Your runway" : `Runway ${name}`.trim();

/** @param {Pick<EndSums, "leftM">} end */
export const leftWords = ({ leftM }) => (leftM < 0 ? "too short" : "left");

/**
 * What falls at an airfield by the forecast, and what the figures are for
 * as long as the pilot hasn't set the runway's condition.
 *
 * @param {Pick<PlanField, "hint" | "sums">} field
 * @param {FieldPick["state"]} state
 */
export const hintWords = ({ hint, sums }, state) =>
  hint && !state && sums.ends[0]?.needM
    ? `${hint.replace(/\.$/, "")}, but the figures are for a dry runway.`
    : hint;

/**
 * What EndSums.about says of a runway, with the condition the pilot set to be
 * seen.
 *
 * @param {Pick<EndSums, "about" | "own">} end
 * @param {FieldPick["state"]} [state]
 * @returns {Child}
 */
export function aboutWords({ about, own }, state) {
  const on = GROUNDS.find(([id]) => id === state)?.[1].toLowerCase();
  return [
    own && "yours, ",
    about
      .split(", ")
      .map((part, i) => [
        i > 0 && ", ",
        part === on ? h("b", null, part) : part,
      ]),
  ];
}

/**
 * The wind along a runway, null for not known, with an arrow as it blows
 * onto one that is flown to the right.
 *
 * @param {Pick<EndSums, "headKt" | "crossKt">} end
 * @returns {Child}
 */
export function windWords({ headKt, crossKt }) {
  if (headKt === null || crossKt === null) {
    return null;
  }
  const across = Math.abs(crossKt);
  const from = `from the ${crossKt > 0 ? "right" : "left"}`;
  if (headKt === 0) {
    return across === 0
      ? "no wind"
      : [arrow(headKt, crossKt), `${number(across)}\u00a0kt ${from}`];
  }
  return h(
    "span",
    { class: headKt < 0 && "behind" },
    h(
      "span",
      { class: "nb" },
      arrow(headKt, crossKt),
      `${number(Math.abs(headKt))}\u00a0kt ${headKt > 0 ? "headwind" : "tailwind"}`,
    ),
    across > 0 && [
      ", ",
      h("span", { class: "nb" }, `${number(across)} ${from}`),
    ],
  );
}

/**
 * The gusts behind a wind, where they are told, or not known.
 *
 * @param {FieldWind} wind
 * @returns {Child}
 */
export const gustWords = (wind) =>
  (wind.gustKt === null || isGusty(wind)) && [
    ", ",
    h("span", { class: "nb" }, `gusts ${wind.gustKt ?? "not known"}`),
  ];

/**
 * @param {number} headKt
 * @param {number} crossKt
 */
const arrow = (headKt, crossKt) =>
  s(
    "svg",
    { class: "blow", viewBox: "0 0 14 14", "aria-hidden": "true" },
    s("path", {
      transform: `rotate(${((Math.atan2(crossKt, headKt) * 180) / Math.PI).toFixed()} 7 7)`,
      d: "M12.5 7H2M5.6 3.2 1.6 7l4 3.8",
    }),
  );
