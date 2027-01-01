/**
 * What the fuel's and the weight's card have in common: a bar of parts to
 * scale, and rows of a name and its figures.
 */

/** @import { Child } from "./dom.js" */

import { h } from "./dom.js";

/**
 * A part of a bar.
 *
 * @typedef {object} Segment
 * @property {string} class its colour, see style/cards.css
 * @property {number} size in what the bar is of
 */

/**
 * A bar, its parts one after the other. marks stand on it at their places,
 * see mark.
 *
 * @param {object} bar
 * @param {string} bar.label what it says, for a screen reader
 * @param {string} [bar.class]
 * @param {number} bar.whole the size of all its width
 * @param {Segment[]} bar.parts
 * @param {Child} [bar.marks]
 */
export const gauge = ({ label, class: more = "", whole, parts, marks }) =>
  h(
    "div",
    { class: `gauge ${more}`, role: "img", "aria-label": label },
    h(
      "div",
      { class: "segs" },
      parts
        .filter(({ size }) => size > 0)
        .map((part) =>
          h("i", {
            class: part.class,
            style: { width: percent(part.size, whole) },
          }),
        ),
    ),
    marks,
  );

/**
 * Something at a place of a bar.
 *
 * @param {number} at
 * @param {number} whole
 * @param {string | null} more classes
 * @param {Child[]} words
 */
export const mark = (at, whole, more, ...words) =>
  h(
    "i",
    { class: more, style: { left: percent(at, whole) } },
    words.length > 0 && h("em", null, words),
  );

/**
 * @param {number} part
 * @param {number} whole
 */
export const percent = (part, whole) => `${((part / whole) * 100).toFixed(2)}%`;

/**
 * A row: a name and its figures.
 *
 * @param {Child} name
 * @param {string[]} figures
 * @param {string} [more] classes
 */
export const row = (name, figures, more) =>
  h(
    "li",
    { class: more },
    h("span", null, name),
    figures.map((figure) => h("span", null, figure)),
  );

/**
 * The colour of a row in its bar.
 *
 * @param {string} name a Segment's class
 */
export const key = (name) => h("i", { class: `key ${name}` });
