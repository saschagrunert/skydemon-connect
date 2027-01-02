/**
 * What the sheets of the takeoff and the landing have in common: a form for
 * lengths and distances, and what is kept of them.
 */

/** @import { Mine } from "../planner.d.ts" */
/** @import { App } from "./types.d.ts" */
/** @import { Child } from "./dom.js" */

import { h } from "./dom.js";
import { classes, dot } from "./parts.js";
import { flightOf, planOf } from "./picks.js";
import { askToStay, isByLink, keepsMine } from "./store.js";
import { tripTotals } from "./trip.js";

/**
 * The flight shown with its plan, null where it is closed.
 *
 * @param {App} app
 */
export function shownOf(app) {
  const flight = flightOf(app.state.list, app.state.flight);
  return (
    flight && { flight, plan: planOf(app, flight, tripTotals(app, flight)) }
  );
}

/**
 * Goes on with the page, at the button the sheet was opened by.
 *
 * @param {App} app
 * @param {string} name its data-do
 */
export function leave(app, name) {
  app.draw();
  const found = document.querySelector(`main [data-do="${name}"]`);
  if (found instanceof HTMLElement) {
    found.focus({ preventScroll: true });
  }
}

// ---- What is typed

/** The least and the most a length or a distance can be, m, as Go has it. */
const [LEAST, MOST] = [50, 5000];

export const RANGE = `${LEAST} to ${MOST.toLocaleString("en-US")} m, please.`;

/**
 * What is typed as metres, also as "1,200" or "480 m", null for what can't
 * be a length.
 *
 * @param {string} text
 */
export function metresOf(text) {
  const digits = text.replace(/(\d)[,.\s](?=\d{3}(\D|$))/, "$1");
  const metres = Number(digits.replace(/\s*m$/i, "").trim() || NaN);
  return Number.isInteger(metres) && metres >= LEAST && metres <= MOST
    ? metres
    : null;
}

/** The most of a limit for the crosswind, kt, as Go has it. */
const MOST_KT = 99;

export const RANGE_KT = `1 to ${MOST_KT}\u00a0kt, please.`;

/**
 * What is typed as knots, also as "15 kt", null for what can't be a limit.
 *
 * @param {string} text
 */
export function knotsOf(text) {
  const knots = Number(text.replace(/\s*(kt|kts|kn)$/i, "").trim() || NaN);
  return Number.isInteger(knots) && knots >= 1 && knots <= MOST_KT
    ? knots
    : null;
}

/**
 * How long what is typed in stays.
 *
 * @param {App} app
 */
export function keptPart({ state: { example } }) {
  if (example || keepsMine()) {
    return h(
      "p",
      { class: "fine" },
      example
        ? "In the example it counts until you close or reload this page."
        : isByLink()
          ? "It counts in this tab. It is kept once you tap Keep on the page."
          : "Kept in this browser.",
    );
  }
  return h(
    "p",
    { class: "unkept", role: "alert" },
    dot(),
    h(
      "span",
      null,
      "Kept only until you close or reload this page: this browser keeps no more.",
    ),
  );
}

/**
 * Changes the pilot's own distances or runways. It says whether the form is
 * done with: not where it said that they are kept and the browser then had no
 * room for them, or nobody would hear of it.
 *
 * @param {App} app
 * @param {(mine: Mine) => Mine} change
 */
export function keepOwn(app, change) {
  const isPromised = keepsMine();
  if (isPromised && app.isOwn) {
    askToStay();
  }
  return app.changeMine(change) || !isPromised;
}

/** @param {string} id */
export function focusField(id) {
  const found = document.getElementById(id);
  if (found instanceof HTMLInputElement) {
    found.focus();
    found.select();
  }
}

/**
 * @param {string} name a class
 * @param {() => void} act
 * @param {Child[]} children
 */
export const form = (name, act, ...children) =>
  h(
    "form",
    {
      class: "panel " + name,
      novalidate: true,
      /** @param {Event} event */
      onsubmit: (event) => {
        event.preventDefault();
        act();
      },
    },
    children,
  );

/**
 * @param {string} name
 * @param {string} words
 */
export const submit = (name, words) =>
  h(
    "button",
    { class: "btn main", type: "submit", "data-do": name },
    h("span", null, words),
  );

/** @param {Child[]} buttons */
export const twoButtons = (...buttons) => h("div", { class: "two" }, buttons);

/**
 * The same at the foot of a sheet, where they stay in sight, see style/forms.css.
 *
 * @param {Child[]} buttons
 */
export const foot = (...buttons) => h("div", { class: "two foot" }, buttons);

/**
 * @typedef {object} TextField
 * @property {string} id
 * @property {string} label
 * @property {string} value
 * @property {(text: string) => void} hear
 * @property {string} wrong why it can't be, "" where it can
 * @property {string} [note]
 * @property {string} [unit]
 * @property {Record<string, unknown>} [more] attributes
 */

/** @param {TextField} field */
export const textField = ({
  id,
  label,
  value,
  hear,
  wrong,
  note,
  unit,
  more,
}) =>
  h(
    "div",
    { class: "typed" },
    h("label", { for: id }, label),
    h(
      "span",
      { class: classes("meters", unit && "of") },
      h("input", {
        id,
        type: "text",
        autocomplete: "off",
        autocorrect: "off",
        spellcheck: "false",
        value,
        "aria-invalid": wrong !== "" && "true",
        "aria-describedby": (wrong || note) && `${id}-says`,
        /** @param {Event} event */
        oninput: ({ target }) =>
          hear(/** @type {HTMLInputElement} */ (target).value),
        ...more,
      }),
      unit && h("i", { "aria-hidden": "true" }, unit),
    ),
    (wrong || note) &&
      h(
        "small",
        { id: `${id}-says`, class: wrong && "wrong" },
        wrong && dot(),
        wrong || note,
      ),
  );

/** @param {Omit<TextField, "unit" | "more">} field */
export const lengthField = (field) =>
  textField({ ...field, unit: "m", more: { inputmode: "numeric" } });

/**
 * @param {string} name
 * @param {string} value
 * @param {Child} words
 * @param {boolean} isPicked
 * @param {() => void} act
 */
export const chip = (name, value, words, isPicked, act) =>
  h(
    "label",
    { class: "chip" },
    h("input", {
      type: "radio",
      name,
      value,
      checked: isPicked,
      onchange: act,
    }),
    h("span", null, words),
  );
