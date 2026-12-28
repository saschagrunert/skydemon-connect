// The control above the choices: the questions, each with what is picked
// for it, and the way to one more file to compare with. It is HTML, which
// lays out and cuts its words by itself.

/** @import { Choice, Question } from "../planner.d.ts" */
/** @import { Frame } from "./types.d.ts" */

import { QUESTIONS } from "./scene.js";
import { html, widthOf } from "./svg.js";

const ADD = ["Add a route", "or aircraft"];

/**
 * The buttons of the control, the questions in a group of their own.
 *
 * @param {{ question: Question, pick: Choice }[]} picks what is picked for
 *   each question
 * @param {Question} asked
 * @param {((label: string) => HTMLElement)} [adds] makes the field that
 *   opens another file, where one can be added, see Options
 */
export function controlElements(picks, asked, adds) {
  const buttons = picks.map(({ question, pick }) => {
    const on = question === asked;
    return html(
      "button",
      {
        type: "button",
        role: "radio",
        "aria-checked": String(on),
        tabindex: on ? 0 : -1,
        "data-question": question,
      },
      html("span", {}, QUESTIONS[question]),
      html("i", { class: pick.planned ? null : "fd-new" }, pick.name),
    );
  });
  const questions = html(
    "div",
    { class: "fd-questions", role: "radiogroup", "aria-label": "Compare" },
    ...buttons,
  );
  questions.hidden = picks.length < 2;
  if (!adds) {
    return [questions];
  }
  const [first, second] = ADD;
  const add = html(
    "div",
    // In two lines until fitAdd, so that the questions are measured beside
    // what a phone shows.
    { class: "fd-add fd-two" },
    html(
      "div",
      { "aria-hidden": "true" },
      html("span", {}, first),
      " ",
      html("span", {}, second),
    ),
    adds(ADD.join(" ")),
  );
  return [questions, add];
}

/**
 * Fits the button for another file, beside the sentence of a PC, into the
 * room right of that: in one line, in two, or not at all.
 *
 * @param {Frame} frame
 * @param {HTMLElement} add
 * @param {number} right where the sentence ends
 */
export function fitAdd(frame, add, right) {
  /** @type {(words: string) => boolean} */
  const fits = (words) => right + addRoom(words) <= frame.width;
  add.classList.toggle("fd-two", !frame.rows || !fits(ADD.join(" ")));
  add.hidden = frame.rows !== null && !fits(ADD[0]);
}

/**
 * The room the button for a file needs at the right of the sentence, px, at
 * least that in two lines.
 */
export const addRoom = (words = ADD[0]) => 24 + widthOf(words, 13);
