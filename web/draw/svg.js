// What the drawing is made of: elements of SVG and HTML, never by a text
// of HTML, so that a name of a pilot's file is only ever a text.

/** @import { Words } from "./types.d.ts" */

import { spans } from "./words.js";

/**
 * The attributes of an element. A number is rounded to a tenth of a px,
 * one left undefined, null or false isn't set.
 *
 * @typedef {Record<string, string | number | boolean | null | undefined>} Attributes
 */

/** @typedef {Element | string | null | undefined | false} Child */

/**
 * A number as it stands in an attribute.
 *
 * @param {number} value
 */
export const round = (value) => Number(value.toFixed(1));

/**
 * @template {Element} T
 * @param {T} element
 * @param {Attributes} attributes
 * @param {Child[]} children
 * @returns {T}
 */
function filled(element, attributes, children) {
  setAttributes(element, attributes);
  element.append(
    ...children.filter(
      (child) => child !== null && child !== undefined && child !== false,
    ),
  );
  return element;
}

/**
 * Sets the attributes of an element.
 *
 * @param {Element} element
 * @param {Attributes} attributes
 */
export function setAttributes(element, attributes) {
  for (const [name, value] of Object.entries(attributes)) {
    if (value === undefined || value === null || value === false) {
      continue;
    }
    element.setAttribute(
      name,
      String(typeof value === "number" ? round(value) : value),
    );
  }
}

/**
 * An element of SVG.
 *
 * @template {keyof SVGElementTagNameMap} T
 * @param {T} tag
 * @param {Attributes} [attributes]
 * @param {Child[]} children
 */
export const svg = (tag, attributes = {}, ...children) =>
  filled(
    document.createElementNS("http://www.w3.org/2000/svg", tag),
    attributes,
    children,
  );

/**
 * An element of HTML.
 *
 * @template {keyof HTMLElementTagNameMap} T
 * @param {T} tag
 * @param {Attributes} [attributes]
 * @param {Child[]} children
 */
export const html = (tag, attributes = {}, ...children) =>
  filled(document.createElement(tag), attributes, children);

/**
 * Words at a place, y their baseline.
 *
 * @param {number} x
 * @param {number} y
 * @param {Words} words
 * @param {Attributes} [attributes] e.g. their class, text-anchor and size
 */
export const text = (x, y, words, attributes = {}) =>
  svg(
    "text",
    { x, y, ...attributes },
    ...spans(words).map(({ text: words, as }) =>
      as ? svg("tspan", { class: `fd-${as}`, dy: RAISED[as] }, words) : words,
    ),
  );

/**
 * The mark of a warning, or a ring, is as large as the page's, and in the
 * middle of the figures behind it: raised, and they are set down again.
 *
 * @type {Partial<Record<string, string>>}
 */
const RAISED = {
  warning: "-0.09em",
  bad: "-0.09em",
  open: "-0.09em",
  clear: "0.068em",
};
/** The spans that are such marks. */
const MARKS = new Set(["warning", "bad", "open"]);
const MARK_SIZE = 0.76;

/**
 * The path through places, each x and y, "" for none.
 *
 * @param {[number, number][]} places
 */
export const through = (places) =>
  places
    .map(([x, y], i) => `${i === 0 ? "M" : "L"}${round(x)} ${round(y)}`)
    .join("");

/**
 * The px between lines that are sharp: the middle of the px x is in.
 *
 * @param {number} x
 */
export const sharp = (x) => Math.round(x - 0.5) + 0.5;

// The words are measured before they are set, by the same font. Bold ones
// among others have a wider space, so that a figure stands close to its
// unit, and a mark is smaller: see .fd-bold and .fd-warning in
// draw.css.
const FAMILY = "Inter, system-ui, sans-serif";
const BOLD_SPACE = 0.06;

/** @type {CanvasRenderingContext2D | null} */
let pen = null;
/** @type {Map<string, number>} */
const measured = new Map();

/** Forgets all widths, once the font itself is there. */
export const forgetWidths = () => measured.clear();

/**
 * How wide words are, px.
 *
 * @param {Words} words
 * @param {number} size their size, px
 * @param {boolean} [allBold]
 */
export function widthOf(words, size, allBold = false) {
  let width = 0;
  for (const span of spans(words)) {
    const weight =
      allBold || span.as === "bold" || span.as === "bad" ? 700 : 400;
    const px = MARKS.has(span.as) ? size * MARK_SIZE : size;
    const font = `${weight} ${px}px ${FAMILY}`;
    const spaces = span.as === "bold" ? span.text.split(" ").length - 1 : 0;
    width += spanWidth(span.text, font) + spaces * size * BOLD_SPACE;
  }
  return width;
}

/**
 * @param {string} text
 * @param {string} font
 */
function spanWidth(text, font) {
  const key = `${font} ${text}`;
  let width = measured.get(key);
  if (width === undefined) {
    pen ??= document.createElement("canvas").getContext("2d");
    if (!pen) {
      return text.length * 7;
    }
    pen.font = font;
    pen.textRendering = "geometricPrecision";
    width = pen.measureText(text).width;
    measured.set(key, width);
  }
  return width;
}

/**
 * text as it is, or, wider than most, its beginning with an ellipsis.
 *
 * @param {string} text
 * @param {number} most px
 * @param {number} size
 * @param {boolean} [allBold]
 */
export function cut(text, most, size, allBold = false) {
  if (widthOf(text, size, allBold) <= most) {
    return text;
  }
  const letters = [...text];
  while (letters.length > 1) {
    letters.pop();
    // Not after a sign either, e.g. "Reichenbach/".
    const shorter = letters.join("").replace(/[\s/(,.-]+$/, "") + "…";
    if (widthOf(shorter, size, allBold) <= most) {
      return shorter;
    }
  }
  return "…";
}

/**
 * The first of words that is no wider than most, else the last one.
 *
 * @template {Words} T
 * @param {T[]} forms
 * @param {number} most px
 * @param {number} size
 * @param {boolean} [allBold]
 * @returns {T}
 */
export const firstFitting = (forms, most, size, allBold = false) =>
  forms.find((words) => widthOf(words, size, allBold) <= most) ??
  forms[forms.length - 1];

/** What stays with the word before it, and what with the one behind it. */
const UNIT = /^(L|imp|gal|kg|lb|NM|mm|min|ft|h|%)(?![a-z])/;
const HEAD = /(^|\s)([▲⊗○]|\d+ h)$/;

/**
 * Words in as many lines as they need, broken at a space, but not between
 * a figure and its unit.
 *
 * @param {Words} words
 * @param {number} most px
 * @param {number} size
 * @returns {Words[]}
 */
function linesOf(words, most, size) {
  const all = plainText(words);
  /** @type {(from: number, to: number) => Words} */
  const part = (from, to) => {
    let at = 0;
    return spans(words)
      .map((span) => {
        const start = at;
        at += span.text.length;
        const text = span.text.slice(
          Math.max(0, from - start),
          Math.max(0, to - start),
        );
        return { ...span, text };
      })
      .filter((span) => span.text !== "");
  };
  /** @type {Words[]} */
  const lines = [];
  let from = 0;
  let to = 0;
  for (let at = 1; at <= all.length; at++) {
    const isEnd =
      at === all.length ||
      (all[at] === " " &&
        !UNIT.test(all.slice(at + 1)) &&
        !HEAD.test(all.slice(0, at)));
    if (!isEnd) {
      continue;
    }
    if (to > from && widthOf(part(from, at), size) > most) {
      lines.push(part(from, to));
      from = to + 1;
    }
    to = at;
  }
  return [...lines, part(from, all.length)];
}

/** @param {Words} words */
const plainText = (words) =>
  spans(words)
    .map((span) => span.text)
    .join("");

/**
 * The first of words that fits into so many lines, else the last one, line
 * by line.
 *
 * @param {Words[]} forms
 * @param {number} most px
 * @param {number} size
 * @param {number} count the lines there are
 * @returns {Words[]}
 */
export function fittingLines(forms, most, size, count) {
  if (count === 1) {
    return [firstFitting(forms, most, size)];
  }
  const all = forms.map((words) => linesOf(words, most, size));
  return all.find((lines) => lines.length <= count) ?? all[all.length - 1];
}

/**
 * One of the forms of a text, the shortest where it has fewer, "" where it
 * has none.
 *
 * @template {Words} T
 * @param {T[]} forms longest first
 * @param {number} i
 * @returns {T | ""}
 */
export const formAt = (forms, i) => forms[Math.min(i, forms.length - 1)] ?? "";

/**
 * The index of the longest form that fits for all of a list's texts, so
 * that they are alike, else of the shortest.
 *
 * @param {Words[][]} texts each one's forms, longest first
 * @param {(form: Words, i: number) => boolean} fits i is the text's
 */
export function commonForm(texts, fits) {
  const last = Math.max(0, ...texts.map((forms) => forms.length - 1));
  for (let form = 0; form < last; form++) {
    if (texts.every((forms, i) => fits(formAt(forms, form), i))) {
      return form;
    }
  }
  return last;
}
