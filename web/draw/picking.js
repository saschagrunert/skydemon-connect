// The mouse and the keys on the choices and on the control: each is a
// group of buttons of which one is on, so the arrows go from one to the
// next, and Tab past the group.

/** @import { Question } from "../planner.d.ts" */
/** @import { Frame, Scene } from "./types.d.ts" */

import { clamp } from "./geometry.js";
import { isTopDown } from "./options.js";

/**
 * @param {Event} event
 * @param {string} selector
 */
const closest = (event, selector) =>
  event.target instanceof Element ? event.target.closest(selector) : null;

/** @param {Element | null} element */
const idOf = (element) => element?.getAttribute("data-id") ?? null;

/**
 * Listens to the choices.
 *
 * @param {SVGElement} group
 * @param {{
 *   shown(): { frame: Frame, scene: Scene },
 *   take(id: string): void,
 *   peek(id: string | null, block: number | null): void,
 * }} on peek is told which one the mouse is on, and on which of its blocks
 */
export function listenToChoices(group, { shown, take, peek }) {
  group.addEventListener("click", (event) => {
    const id = idOf(closest(event, ".fd-option"));
    if (id !== null) {
      take(id);
    }
  });
  group.addEventListener("pointerover", (event) => {
    if (event.pointerType === "mouse") {
      const block = closest(event, ".fd-fuel")?.getAttribute("data-block");
      peek(idOf(closest(event, ".fd-option")), block ? Number(block) : null);
    }
  });
  group.addEventListener("pointerleave", () => peek(null, null));
  group.addEventListener("keydown", (event) => {
    const { frame, scene } = shown();
    const all = [...group.children];
    const at = all.findIndex((one) => idOf(one) === scene.pick.id);
    const isPressed = event.key === " " || event.key === "Enter";
    const to = isPressed
      ? closest(event, ".fd-option")
      : all[keyedChoice(frame, scene, event.key, at, all.length)];
    const id = idOf(to ?? null);
    if (id === null) {
      return;
    }
    event.preventDefault();
    take(id);
    // The elements may be other ones now.
    const now = [...group.children].find((one) => idOf(one) === id);
    if (now instanceof SVGElement) {
      now.focus();
    }
  });
}

/**
 * The index of the choice a key leads to, -1 for none: up and right are
 * always higher, or the next one.
 *
 * @param {Frame} frame
 * @param {Scene} scene
 * @param {string} key
 * @param {number} at
 * @param {number} count
 */
function keyedChoice(frame, scene, key, at, count) {
  // Among several lines of keys up and down lead to the one above, below.
  const columns = frame.keys?.form.columns ?? frame.blank?.columns ?? 1;
  const inLines = !frame.rows && columns < count;
  const next = isTopDown(frame, scene) ? -1 : 1;
  const below = inLines ? columns : frame.rows ? 1 : -1;
  switch (key) {
    case "ArrowRight":
      return clamp(at + next, 0, count - 1);
    case "ArrowLeft":
      return clamp(at - next, 0, count - 1);
    case "ArrowDown":
      return inLines && at + below >= count
        ? at
        : clamp(at + below, 0, count - 1);
    case "ArrowUp":
      return inLines && at < below ? at : clamp(at - below, 0, count - 1);
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return -1;
  }
}

/**
 * Listens to the control.
 *
 * @param {HTMLElement} ask
 * @param {{ turn(question: Question): void, add(): void }} on
 */
export function listenToControl(ask, { turn, add }) {
  /** @param {Element | null} button */
  const questionOf = (button) =>
    /** @type {Question | null} */ (
      button?.getAttribute("data-question") ?? null
    );
  ask.addEventListener("click", (event) => {
    const button = closest(event, "button");
    const question = questionOf(button);
    if (question) {
      turn(question);
    } else if (button) {
      add();
    }
  });
  ask.addEventListener("keydown", (event) => {
    const on = closest(event, "[data-question]");
    const step = STEPS[event.key];
    if (!on || !step) {
      return;
    }
    event.preventDefault();
    const all = [...ask.querySelectorAll("[data-question]")];
    const to = all[(all.indexOf(on) + step + all.length) % all.length];
    const question = questionOf(to);
    if (question) {
      turn(question);
    }
  });
}

/** @type {Record<string, number>} */
const STEPS = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
