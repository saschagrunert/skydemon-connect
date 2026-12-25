// The choices of the question asked: a row for each, or a key, as buttons
// of which one is on.

/** @import { Choice, FuelUnit } from "../planner.d.ts" */
/** @import { Box, Frame, Scene } from "./types.d.ts" */

import { blocks } from "./flight.js";
import { keyElements } from "./keys.js";
import { PHASES, rowElements } from "./rows.js";
import { spokenChoice } from "./scene.js";
import { cut, svg, text } from "./svg.js";
import { clock, fuelText } from "./words.js";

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
 * The choices in the order they stand in, with the place of each: "Steps",
 * which is no altitude, above all others. None without the aircraft where
 * there is nothing to choose from.
 *
 * @param {Frame} frame
 * @param {Scene} scene
 * @returns {{ choice: Choice, box: Box }[]}
 */
export function optionBoxes(frame, scene) {
  let list = frame.rows || frame.keys || frame.blank ? scene.list : [];
  if (isTopDown(frame, scene)) {
    const reversed = [...list].reverse();
    list = [
      ...reversed.filter((choice) => choice.plain),
      ...reversed.filter((choice) => !choice.plain),
    ];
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
    );
  });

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
  const time = clock(Math.round(block.to - block.from), inHours);
  const fuel = fuelText(block.fuel, unit);
  const burn = fuelText(block.burn, unit);
  return `${choice.name}: ${phase} ${fuel} in ${time}, at ${burn}/h`;
}
