/**
 * What the page says of runways and of what is needed on them, in the
 * section and in its sheets alike.
 */

/**
 * @import {
 *   CountedWind,
 *   EndSums,
 *   FieldPick,
 *   FieldWind,
 *   Plan,
 *   PlanField,
 * } from "../planner.d.ts"
 */
/** @import { Child } from "./dom.js" */

import { fromText, isGusty } from "../draw/words.js";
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
 * The same beside an airfield's figures, where its METAR and TAF stand below:
 * short.
 *
 * @param {Pick<PlanField, "hint" | "sums">} field
 */
export const briefHint = ({ hint, sums }) =>
  sums.ends[0]?.needM ? `${hint.split(" ")[0]}, counted dry.` : hint;

/**
 * The wind that counts on a runway of an airfield, without any there the
 * model's, null for not known.
 *
 * @param {Pick<PlanField, "air" | "counted" | "sums">} field
 * @param {EndSums} [end] the one taken without
 * @returns {CountedWind | null}
 */
export const windAt = ({ air, counted, sums }, end = sums.ends[0]) =>
  counted[sums.ends.indexOf(end)] ?? (air && { ...air.wind, by: air.model });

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

/** Lengths this near to each other are one, m. */
const SAME_M = 15;

/**
 * Whether less of a runway is declared than it has: a takeoff's distance may
 * begin at the displaced threshold then.
 *
 * @param {PlanField["role"]} role
 * @param {EndSums} end
 */
export const isDeclaredLess = (
  role,
  { own, lengthM, thresholdM, availableM },
) => !own && availableM < lengthM - (role === "from" ? 0 : thresholdM) - SAME_M;

/**
 * Where on the runway the distance begins: a takeoff has all of it, also what is
 * before a displaced threshold, unless no more is declared than what is behind it.
 *
 * @param {PlanField["role"]} role
 * @param {EndSums} end
 */
export const startOf = (role, end) =>
  role !== "from" ||
  (isDeclaredLess(role, end) &&
    Math.abs(end.lengthM - end.thresholdM - end.availableM) < SAME_M)
    ? end.thresholdM
    : 0;

/**
 * Where on the runway ends what there is for it: at its end, or before that where
 * less of it is declared.
 *
 * @param {PlanField["role"]} role
 * @param {EndSums} end
 */
export function limitOf(role, end) {
  const limit = startOf(role, end) + end.availableM;
  return isDeclaredLess(role, end) && limit < end.lengthM - SAME_M
    ? limit
    : end.lengthM;
}

/**
 * The wind along a runway and across it, null for not known, e.g. "10 kt
 * headwind, 6 from the right, 10 in gusts": the gusts where they are told,
 * and blow more across it. What is from the side has a dot where it is over
 * the pilot's limit, and says so.
 *
 * @param {Pick<PlanField, "air" | "counted" | "sums" | "crossGustKt" | "overCross">} field
 * @param {EndSums} end one of its runways
 * @param {Child} over what is said then, see overWords
 * @returns {Child}
 */
export function windWords(field, end, over) {
  const { headKt, crossKt } = end;
  const wind = windAt(field, end);
  const isOver = field.overCross[field.sums.ends.indexOf(end)] === "";
  if (wind?.from === null) {
    const isGust = isOver && (wind.gustKt ?? 0) > wind.kt;
    return [
      isOver && dot("amber"),
      anySide(wind),
      isGust && [", ", nb(`${number(wind.gustKt ?? 0)} in gusts`)],
      isOver && over,
    ];
  }
  if (headKt === null || crossKt === null) {
    return null;
  }
  const gustKt = field.crossGustKt[field.sums.ends.indexOf(end)] ?? 0;
  const [across, most] = [crossKt, gustKt].map(Math.abs);
  const isMore = wind !== null && (isGusty(wind) || isOver) && most > across;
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
        isOver && dot("amber"),
        beside.map((part, i) => [i > 0 && ", ", nb(part || "")]),
        isOver && over,
      ),
  ].filter(Boolean);
  return parts.length === 0
    ? "no wind"
    : parts.map((part, i) => [i > 0 && ", ", part]);
}

/**
 * From what to what the crosswind is by the models, where they disagree: behind
 * the one that counts, or by itself.
 *
 * @param {Pick<PlanField, "spread">} field
 * @param {boolean} isBehind
 * @returns {Child}
 */
export const acrossWords = ({ spread: { across } }, isBehind) =>
  across.length > 0 &&
  h(
    "span",
    { class: "by-model" },
    isBehind && ", ",
    nb(
      `${across[0]} to ${across[1]}${isBehind ? "" : "\u00a0kt"} across by model`,
    ),
  );

/**
 * The crosswind on a runway over the pilot's limit by another wind than that of
 * windWords, null for none.
 *
 * @param {Pick<PlanField, "sums" | "overCross">} field
 * @param {EndSums | undefined} end
 * @param {Child} over see windWords
 * @returns {Child}
 */
export function otherCross({ sums, overCross }, end, over) {
  const words = end && overCross[sums.ends.indexOf(end)];
  return words ? [dot("amber"), words, over] : null;
}

/**
 * Whether there is more crosswind on a runway than the pilot wants.
 *
 * @param {Pick<PlanField, "sums" | "overCross">} field
 * @param {EndSums} [end] the one taken without
 */
export const isOverCross = ({ sums, overCross }, end = sums.ends[0]) =>
  typeof overCross[sums.ends.indexOf(end)] === "string";

/**
 * What stands behind such a crosswind.
 *
 * @param {Pick<Plan, "crossLimitKt">} plan
 */
export const overWords = ({ crossLimitKt }) => [
  ", ",
  nb(`over your ${crossLimitKt}\u00a0kt`),
];

/**
 * A wind in words, e.g. "280° 12 kt".
 *
 * @param {number} from
 * @param {number} kt
 */
export const blowText = (from, kt) => `${fromText(from)} ${number(kt)}\u00a0kt`;

/**
 * Which wind counts on a runway, where that is another one than on the one
 * taken, beside the compass, e.g. ", in 270° 12 kt ICON-D2": whose it is only
 * where that differs, too.
 *
 * @param {Pick<PlanField, "air" | "counted" | "sums">} field
 * @param {EndSums} end
 * @returns {Child}
 */
export function otherWind(field, end) {
  const [wind, taken] = [windAt(field, end), windAt(field)];
  // Without its course no wind counts on it.
  if (!wind || !taken || end.headKt === null) {
    return null;
  }
  const { from, kt, by } = wind;
  const isOthers = by !== taken.by;
  if (!isOthers && from === taken.from && kt === taken.kt) {
    return null;
  }
  // Another one is said by the words before it.
  const isSaid = kt === 0 || from === null;
  return [
    !isSaid && [", ", nb(`in ${blowText(from, kt)}`)],
    isOthers && [isSaid ? ", " : " ", nb(by)],
  ];
}

/**
 * A wind without a direction of its own.
 *
 * @param {Pick<CountedWind, "kt">} wind
 */
export const anySide = ({ kt }) => nb(`${number(kt)}\u00a0kt from any side`);

/**
 * From how many knots on a tailwind is one to look at, as FAVOURS_KT of the
 * EFB app's runway.js: what is needed counts less of it, too.
 */
const TAIL_KT = 5;

/**
 * Whether a runway has such a tailwind.
 *
 * @param {Pick<EndSums, "headKt">} end
 */
export const isTail = ({ headKt }) => (headKt ?? 0) <= -TAIL_KT;

/**
 * What it has before its words.
 *
 * @param {Pick<EndSums, "headKt">} end
 */
export const tailDot = (end) => isTail(end) && dot("amber");

/**
 * The gusts behind a wind, where they are told, or not known.
 *
 * @param {Pick<FieldWind, "kt" | "gustKt">} wind
 * @returns {Child}
 */
export const gustWords = (wind) =>
  (wind.gustKt === null || isGusty(wind)) && [
    ", ",
    nb(`gusts ${wind.gustKt ?? "not known"}`),
  ];
