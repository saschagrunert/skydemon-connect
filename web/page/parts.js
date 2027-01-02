/**
 * The parts every page is made of: buttons, links, and the small signs
 * beside a text.
 */

/** @import { Child } from "./dom.js" */
/** @import { Notice } from "./types.d.ts" */

import { h, s } from "./dom.js";
import { isShort, unbroken } from "./text.js";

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
      // An app's address would leave an empty tab behind.
      target: options.href.startsWith("https:") ? "_blank" : undefined,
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
 * One that leads to a sheet, or to another place of the page, as its angle
 * says.
 *
 * @param {string} name
 * @param {Child} text
 * @param {(event: Event) => void} act
 */
export const goes = (name, text, act) => link(name, text, act, "goes");

/**
 * A link to another page, which isn't told this one's address.
 *
 * @param {string} href
 * @param {string} text
 */
export const away = (href, text) =>
  h("a", { href, target: "_blank", rel: "noopener noreferrer" }, text);

/**
 * The words of a button in full, and those for where it is one of two on a
 * phone, see .fl in style/frame.css.
 *
 * @param {Child} full
 * @param {Child} short
 */
export const forms = (full, short) => [
  h("span", { class: "fl" }, full),
  h("span", { class: "sl" }, short),
];

/**
 * Words that a small phone has no room for, and what it has in their place,
 * see .mx in style/words.css.
 *
 * @param {string} words
 * @param {string} [less]
 */
export const roomy = (words, less = "") => [
  h("span", { class: "mx" }, words),
  less && h("span", { class: "mn" }, less),
];

/**
 * Words with less room than they need, and what a screen reader says in
 * their place.
 *
 * @param {Child} shown
 * @param {string} said
 */
export const heard = (shown, said) => [
  h("span", { "aria-hidden": "true" }, shown),
  h("span", { class: "sr" }, said),
];

/**
 * What a button to SimBrief or SkyDemon is called where it is one of two on
 * a phone, on each page.
 *
 * @param {"SimBrief" | "SkyDemon"} name
 */
export const across = (name) => heard([roomy("To "), name], `To ${name}`);

/**
 * The browser's own field to pick files with. It lies over a button's words,
 * see .file in style/buttons.css, and so is what a finger touches: it opens
 * without a script, as those of index.html do before one has run. A hidden
 * one that a script clicks may open nothing on an iPhone. watchPicks of
 * files.js opens what is picked.
 *
 * It asks for no endings: iOS can't pick a file at all whose ending no app
 * of the device has told it of.
 *
 * @param {string} name as button's
 * @param {string} label the button's words, for a screen reader
 * @param {string} [flight] Flight.id of the one the file is for
 */
export const fileInput = (name, label, flight) =>
  h("input", {
    type: "file",
    multiple: true,
    // Or the browser says beside the mouse that no file is chosen.
    title: " ",
    "aria-label": label,
    "data-do": name,
    "data-flight": flight,
  });

/**
 * A button that opens files.
 *
 * @param {string} name
 * @param {string} text
 * @param {{ main?: boolean, label?: string, flight?: string }} [options] as
 *   button's and fileInput's
 */
export const fileButton = (name, text, { main, label, flight } = {}) =>
  h(
    "div",
    { class: classes("btn file", main && "main") },
    h("span", { "aria-hidden": "true" }, text),
    fileInput(name, label ?? text, flight),
  );

/**
 * The same, looking like a link.
 *
 * @param {string} name
 * @param {string} text
 */
export const fileLink = (name, text) =>
  h(
    "div",
    { class: "link file" },
    h("span", { "aria-hidden": "true" }, text),
    fileInput(name, text),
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
 * What stands before a text: an amber triangle for what to look at, a red
 * disc for what isn't enough or beyond a limit, an open ring for what to know.
 *
 * @typedef {"amber" | "red" | "open"} Mark
 */

/**
 * With "none" a grey disc, where there is nothing to say of the weather, which
 * never gets a tick.
 *
 * @param {Mark | "none"} [kind]
 */
export const dot = (kind = "amber") => h("i", { class: "dot " + kind });

/**
 * How a flight later in a trip is with what the one before it leaves: all
 * else on the page is of the fuel in the flight's own file.
 *
 * @param {string} after the title of the one before
 * @param {string} words
 * @param {Mark | null} [mark] what stands before it
 * @returns {Child}
 */
export const withoutRefuelling = (after, words, mark = null) => [
  mark && dot(mark),
  "Without refuelling after ",
  nb(after),
  ": ",
  unbroken(words),
];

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

/** The way of an aircraft off the ground, and onto it. */
const SIGNS = {
  takeoff: "M2 13.5h12M3 10.5 12 4M7.6 3.6 12 4l-.9 4.3",
  landing: "M2 13.5h12M3 3.5l8.6 6.6M7 10.4l4.6-.3-.6-4.5",
};

/** @param {keyof typeof SIGNS} name */
export const sign = (name) =>
  s(
    "svg",
    {
      class: "sign",
      width: 16,
      height: 16,
      viewBox: "0 0 16 16",
      "aria-hidden": "true",
    },
    s("path", { d: SIGNS[name] }),
  );

/**
 * Whether a notice only confirms what was done, so that it needn't stay: not
 * one that a flight lacks its wind, nor one with what to do next.
 *
 * @param {Notice} notice
 */
export const isBrief = ({ isFine, stays, before, more }) =>
  isFine === true && !stays && before === undefined && !more;

/**
 * What went wrong, or what there is to know, with the ways on.
 *
 * @param {Notice} notice
 * @param {(() => void) | null} close null for one that only its ways end
 */
export const noticeBox = (notice, close) =>
  h(
    "div",
    // Not "notice", as extensions take away what is called so.
    {
      class: classes("told", isBrief(notice) && "brief"),
      role: notice.isFine ? "status" : "alert",
    },
    notice.lines.map((line) =>
      h(
        "p",
        null,
        isBrief(notice) ? tick() : dot(notice.isFine ? "open" : "amber"),
        h("span", null, line),
      ),
    ),
    notice.more ? h("p", { class: "then" }, notice.more) : null,
    h(
      "div",
      { class: "ways" },
      notice.ways.map(({ label, act, href, isWaiting }) =>
        act
          ? Object.assign(link(label, label, act), { disabled: isWaiting })
          : h(
              "a",
              {
                class: "link",
                href,
                ...(href && { target: "_blank", rel: "noopener noreferrer" }),
              },
              h("span", null, label),
            ),
      ),
      close && link("close-notice", "Close", close),
    ),
  );

/**
 * The classes that are there, in one text.
 *
 * @param {(string | false | null | undefined)[]} names
 */
export const classes = (...names) => names.filter(Boolean).join(" ");
