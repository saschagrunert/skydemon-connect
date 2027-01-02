// The choices of the question asked: a row for each, or a key, as buttons
// of which one is on.

/** @import { Choice, FuelUnit, Ground, SpaceKind } from "../planner.d.ts" */
/** @import { Box, Frame, Scene } from "./types.d.ts" */

import { blocks } from "./flight.js";
import { groundMark, leastOver } from "./hills.js";
import { keyElements } from "./keys.js";
import { PHASES, ROW_PAD, blockFacts, rowElements } from "./rows.js";
import { spokenChoice } from "./scene.js";
import { nearGround } from "./sentence.js";
import { KINDS, markWidth, spaceMark } from "./spaces.js";
import { cut, svg, text, widthOf } from "./svg.js";
import { SIGN, throughWeather, weatherSign } from "./weather.js";
import { bad, plain } from "./words.js";

/** The room left and right of a name alone in a key, px. */
const NAME_PAD = 4;

/**
 * Whether the rows have more on top, as the lines in the sky. Keys have
 * more to the right.
 *
 * @param {Frame} frame
 * @param {Scene} scene
 */
export const isTopDown = ({ form }, { question }) =>
  form === "rows" && (question === "altitude" || question === "power");

/**
 * The choices in the order they stand in, with the place of each. None
 * without the aircraft where there is nothing to choose from.
 *
 * @param {Frame} frame
 * @param {Scene} scene
 * @returns {{ choice: Choice, box: Box }[]}
 */
export function optionBoxes(frame, scene) {
  let list = frame.rows || frame.keys || frame.blank ? scene.list : [];
  if (isTopDown(frame, scene)) {
    list = [...list].reverse();
  }
  return list.map((choice, i) => ({ choice, box: boxAt(frame, i) }));
}

/**
 * The place of the i-th choice.
 *
 * @param {Frame} frame
 * @param {number} i
 * @returns {Box}
 */
function boxAt(frame, i) {
  const { rows, keys, blank, options, width } = frame;
  if (rows) {
    const top = options + i * rows.pitch;
    return { left: 0, top, right: width, bottom: top + rows.pitch };
  }
  const { columns, width: wide, gap } = keys?.form ?? blank ?? NO_KEYS;
  const height = keys?.height ?? blank?.height ?? 0;
  const left = (i % columns) * (wide + gap);
  const top = options + Math.floor(i / columns) * (height + gap);
  return { left, top, right: left + wide, bottom: top + height };
}
const NO_KEYS = { columns: 1, width: 0, gap: 0 };

/**
 * The elements of the choices. Which one is on, markPick says.
 *
 * @param {Frame} frame
 * @param {Scene} scene
 * @param {FuelUnit} unit
 */
export const optionElements = (frame, scene, unit) =>
  optionBoxes(frame, scene).map(({ choice, box }) => {
    const { left, top, right, bottom } = box;
    const middle = (top + bottom) / 2;
    const slab = frame.rows?.slab ?? bottom - top;
    const area = { x: left, width: right - left };
    return svg(
      "g",
      { class: "fd-option", role: "radio", "data-id": choice.id },
      svg("rect", {
        ...area,
        class: "fd-area",
        y: top,
        height: bottom - top,
      }),
      svg("rect", {
        ...area,
        class: "fd-hit",
        y: middle - slab / 2,
        height: slab,
        rx: 8,
      }),
      ...contentOf(frame, scene, choice, unit, box),
      ...lowMarks(frame, box, middle - slab / 2),
      svg("g", {
        class: "fd-space-mark",
        transform: spaceAt(frame, scene, choice, box, middle - slab / 2),
      }),
      svg("g", { class: "fd-weather-mark" }),
    );
  });

/** Where the mark of a low choice is from the edge of its key, px: that of a row
 * is before its name, in the middle. */
const MARK_IN = 9;

/**
 * The marks of a choice that is low above the ground, or no higher than that,
 * of which markGround shows one: at the edge of its place, so that they take
 * no room from its words.
 *
 * @param {Frame} frame
 * @param {Box} box
 * @param {number} top of what is seen of its place
 */
function lowMarks(frame, { left, right }, top) {
  const at = frame.rows
    ? `translate(${left + 1} ${top + frame.rows.slab / 2})`
    : `translate(${right - MARK_IN} ${top + 1})`;
  return [
    svg(
      "g",
      { class: "fd-low-mark", transform: at },
      svg("path", { d: "M0-5.6 5.6 4.4H-5.6Z" }),
    ),
    svg(
      "g",
      { class: "fd-under-mark", transform: at },
      svg("circle", { r: 5.2 }),
      svg("path", { d: "M-2-2 2 2M2-2-2 2" }),
    ),
  ];
}

/**
 * Where the mark of the airspace is: behind an altitude in its row, which is a
 * short one. Else on the upper edge of the choice's place, beside the mark of the
 * ground, so that it covers none of its words.
 *
 * @param {Frame} frame
 * @param {Scene} scene
 * @param {Choice} choice
 * @param {Box} box
 * @param {number} top of what is seen of its place
 */
function spaceAt({ rows, size }, { question }, { name }, box, top) {
  if (!rows) {
    return `translate(${box.right - 2} ${top - 2})`;
  }
  return question === "altitude"
    ? `translate(${ROW_PAD + widthOf(name, size, true) + 8} ${top + rows.slab / 2})`
    : `translate(${box.left + 9} ${top})`;
}

/**
 * Where the sign of the worst weather is: behind an altitude in its row and the
 * mark of its airspace, where there is room before the wind. Else at the left
 * edge of the choice's place, across from the other marks, or below that of the
 * ground.
 *
 * @param {Frame} frame
 * @param {Scene} scene
 * @param {Choice} choice
 * @param {Box} box
 * @param {number} taken how wide the mark of the airspace is, 0 for none
 */
function signAt({ rows, size }, { question }, { name }, box, taken) {
  const { left, top, bottom } = box;
  if (!rows) {
    return `translate(${left + 9} ${top - 3})`;
  }
  const middle = (top + bottom) / 2;
  const edge = middle - rows.slab / 2;
  if (question !== "altitude") {
    return `translate(${left + 9 + (taken && taken + SIGN.x + 3)} ${edge})`;
  }
  const beside =
    ROW_PAD + widthOf(name, size, true) + 8 + (taken && taken + 5) + SIGN.x;
  return beside + SIGN.x <= (rows.wind?.left ?? 0)
    ? `translate(${beside} ${middle})`
    : `translate(${left + 1} ${edge + rows.slab - 4})`;
}

/**
 * Marks the choices that are low above the ground, those that lead through
 * airspace to ask for, once that is known, and those that run into weather, for
 * the eye and a screen reader.
 *
 * @param {Frame} frame
 * @param {Element} group
 * @param {Scene} scene
 * @param {FuelUnit} unit
 * @param {(choice: Choice) => Ground} groundOf
 * @param {(choice: Choice) => SpaceKind | null} worstOf
 */
export function markAround(frame, group, scene, unit, groundOf, worstOf) {
  const isRow = frame.rows !== null;
  for (const { choice, box } of optionBoxes(frame, scene)) {
    const option = [...group.children].find(
      (one) => one.getAttribute("data-id") === choice.id,
    );
    if (!option) {
      continue;
    }
    const over = leastOver(choice, groundOf(choice));
    const mark = groundMark(over?.above ?? null);
    option.classList.toggle("fd-is-under", mark === bad);
    option.classList.toggle("fd-is-low", Boolean(mark) && mark !== bad);
    const [, near = ""] = nearGround(over) ?? [];
    const worst = worstOf(choice);
    option
      .querySelector(".fd-space-mark")
      ?.replaceChildren(...(worst ? [spaceMark(worst, isRow)] : []));
    const sign = option.querySelector(".fd-weather-mark");
    const taken = worst ? markWidth(worst) : 0;
    sign?.setAttribute("transform", signAt(frame, scene, choice, box, taken));
    sign?.replaceChildren(
      ...choice.weather.slice(0, 1).map(({ kind }) => weatherSign(kind)),
    );
    const all = [
      spokenChoice(scene, choice, unit),
      plain(near),
      worst && `through ${KINDS[worst]}`,
      throughWeather(choice.weather),
    ];
    option.setAttribute("aria-label", all.filter(Boolean).join(", "));
  }
}

/**
 * What stands in a choice's place.
 *
 * @param {Frame} frame
 * @param {Scene} scene
 * @param {Choice} choice
 * @param {FuelUnit} unit
 * @param {Box} box
 */
function contentOf(frame, scene, choice, unit, { left, top, right, bottom }) {
  const middle = (top + bottom) / 2;
  if (frame.rows) {
    return rowElements(frame, frame.rows, scene, choice, unit, middle);
  }
  if (frame.keys) {
    return keyElements(frame.keys.form, scene, choice, unit, left, top);
  }
  const name = cut(choice.short, right - left - 2 * NAME_PAD, frame.size, true);
  return [
    text((left + right) / 2, middle + 5, name, {
      class: "fd-main",
      "text-anchor": "middle",
    }),
  ];
}

/**
 * Marks which of the choices is picked, for the eye and a screen reader.
 *
 * @param {Element} group
 * @param {Scene} scene
 * @param {FuelUnit} unit
 */
export function markPick(group, scene, unit) {
  for (const option of group.children) {
    const id = option.getAttribute("data-id");
    const choice = scene.list.find((one) => one.id === id);
    if (choice) {
      const on = choice === scene.pick;
      option.setAttribute("aria-checked", String(on));
      option.setAttribute("tabindex", on ? "0" : "-1");
      option.setAttribute("aria-label", spokenChoice(scene, choice, unit));
    }
  }
}

/**
 * What a block of a row says at the foot while the mouse is on it: its
 * fuel, its time and its burn an hour.
 *
 * @param {Choice} choice
 * @param {number} i the block's
 * @param {FuelUnit} unit
 * @param {boolean} inHours see Scene
 */
export function blockNote(choice, i, unit, inHours) {
  const block = blocks(choice)[i];
  if (!block) {
    return null;
  }
  const phase = PHASES[block.phase].toLowerCase();
  const { fuel, time, burn } = blockFacts(block, unit, inHours);
  return `${choice.name}: ${phase} ${fuel} in ${time}, at ${burn}`;
}
