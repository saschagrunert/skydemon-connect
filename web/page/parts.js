/**
 * The parts every page is made of: buttons, links, and the small signs
 * beside a text.
 */

/** @import { Child } from "./dom.js" */
/** @import { Notice } from "./types.d.ts" */

import { h, s } from "./dom.js";
import { isShort } from "./text.js";

/**
 * A button of the page.
 *
 * @typedef {object} ButtonOptions
 * @property {Child} [small] a second line, e.g. what it is done with
 * @property {boolean} [main] whether it is the one to press: blue
 * @property {string} [class] more classes
 * @property {string} [label] what a screen reader says instead of the text
 * @property {string} [href] an address: then it is a link in a new tab
 */

/**
 * A button. name tells it from the page's others: with the same name it
 * has the focus again after a draw.
 *
 * @param {string} name
 * @param {Child} text
 * @param {(event: Event) => void} act
 * @param {ButtonOptions} [options]
 */
export function button(name, text, act, options = {}) {
  const attributes = {
    class: classes("btn", options.main && "main", options.class),
    "data-do": name,
    "aria-label": options.label,
    onclick: act,
  };
  const content = [
    h("span", null, text),
    options.small ? h("small", null, options.small) : null,
  ];
  if (options.href === undefined) {
    return h("button", { ...attributes, type: "button" }, content);
  }
  return h(
    "a",
    {
      ...attributes,
      href: options.href,
      target: "_blank",
      // SimBrief's page is told neither this one's address nor its window.
      rel: "noopener noreferrer",
    },
    content,
  );
}

/**
 * A button that looks like a link: a step that is there, but not the one
 * to press.
 *
 * @param {string} name
 * @param {Child} text
 * @param {(event: Event) => void} act
 * @param {string} [more] more classes
 */
export const link = (name, text, act, more) =>
  h(
    "button",
    {
      class: classes("link", more),
      type: "button",
      "data-do": name,
      onclick: act,
    },
    h("span", null, text),
  );

/**
 * A text that stays on one line, e.g. a registration. A longer one breaks
 * where it must: a file's name may be wider than a phone.
 *
 * @param {Child[]} text
 */
export const nb = (...text) =>
  h("span", { class: classes("nb", !isShort(text.join("")) && "own") }, text);

/**
 * A dot before a text: amber for what to look at, open for what to know.
 *
 * @param {"amber" | "open"} [kind]
 */
export const dot = (kind = "amber") => h("i", { class: "dot " + kind });

/** A tick, for what was really done. */
export const tick = () =>
  s(
    "svg",
    {
      class: "ok",
      width: 16,
      height: 16,
      viewBox: "0 0 16 16",
      "aria-hidden": "true",
    },
    s("path", { d: "M2.5 8.5 6.4 12.3 13.5 4.2" }),
  );

/**
 * What went wrong, or what there is to know, with the ways on.
 *
 * @param {Notice} notice
 * @param {() => void} close
 */
export const noticeBox = (notice, close) =>
  h(
    "div",
    { class: "notice", role: notice.isFine ? "status" : "alert" },
    notice.lines.map((line) =>
      h(
        "p",
        null,
        dot(notice.isFine ? "open" : "amber"),
        h("span", null, line),
      ),
    ),
    notice.more ? h("p", { class: "then" }, notice.more) : null,
    h(
      "div",
      { class: "ways" },
      notice.ways.map(({ label, act }) => link(label, label, act)),
      link("close-notice", "Close", close),
    ),
  );

/**
 * The classes that are there, in one text.
 *
 * @param {(string | false | null | undefined)[]} names
 */
export const classes = (...names) => names.filter(Boolean).join(" ");
