/**
 * What the page says of runways and of what is needed on them, in the
 * section and in its sheets alike.
 */

/** @import { EndSums, FieldPick, FieldWind, PlanField } from "../planner.d.ts" */
/** @import { Child } from "./dom.js" */

import { isGusty } from "../draw/words.js";
import { h } from "./dom.js";
import { dot, nb } from "./parts.js";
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
 * The wind along a runway and across it, null for not known, e.g. "10 kt
 * headwind, 6 from the right, 10 in gusts": the gusts where they are told,
 * and blow more across it.
 *
 * @param {Pick<PlanField, "air" | "sums" | "crossGustKt">} field
 * @param {EndSums} end one of its runways
 * @returns {Child}
 */
export function windWords({ air, sums, crossGustKt }, end) {
  const { headKt, crossKt } = end;
  if (headKt === null || crossKt === null) {
    return null;
  }
  const gustKt = crossGustKt[sums.ends.indexOf(end)] ?? 0;
  const [across, most] = [crossKt, gustKt].map(Math.abs);
  const isMore = air !== null && isGusty(air.wind) && most > across;
  const from = `from the ${(crossKt || gustKt) > 0 ? "right" : "left"}`;
  const unit = headKt === 0 ? "\u00a0kt" : "";
  const along = headKt > 0 ? "headwind" : "tailwind";
  const beside = [
    across > 0 && `${number(across)}${unit} ${from}`,
    isMore && `${number(most)}${across > 0 ? "" : ` ${from}`} in gusts`,
  ].filter(Boolean);
  // The line rather breaks between the two than within what is from the side.
  const parts = [
    headKt !== 0 && nb(`${number(Math.abs(headKt))}\u00a0kt ${along}`),
    beside.length > 0 &&
      h(
        "span",
        { class: "beside" },
        beside.map((part, i) => [i > 0 && ", ", nb(part || "")]),
      ),
  ].filter(Boolean);
  return parts.length === 0
    ? "no wind"
    : parts.map((part, i) => [i > 0 && ", ", part]);
}

/**
 * What a tailwind has before its words, as it takes more runway.
 *
 * @param {Pick<EndSums, "headKt">} end
 */
export const tailDot = ({ headKt }) => (headKt ?? 0) < 0 && dot("amber");

/**
 * The gusts behind a wind, where they are told, or not known.
 *
 * @param {FieldWind} wind
 * @returns {Child}
 */
export const gustWords = (wind) =>
  (wind.gustKt === null || isGusty(wind)) && [
    ", ",
    nb(`gusts ${wind.gustKt ?? "not known"}`),
  ];
