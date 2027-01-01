/**
 * The parts of the plan page that a phone and an upright tablet have folded:
 * of each what matters stands, and the rest opens at a tap. A big screen has
 * all of it open but for what hardly anybody reads, and paper has all, see
 * .folded in style/buttons.css.
 */

/** @import { App } from "./types.d.ts" */
/** @import { Child } from "./dom.js" */

import { h } from "./dom.js";
import { classes } from "./parts.js";

/** Those opened, for this visit: whichever flight is shown. */
const opened = /** @type {Set<string>} */ (new Set());

/**
 * What stands on a part, and what is folded away below it.
 *
 * @param {App} app
 * @param {string} name tells it from the page's others
 * @param {object} part
 * @param {"div" | "section"} part.tag
 * @param {string} part.of its classes
 * @param {(open: (words: Child) => Child) => Child} part.head what stands on
 *   it: open makes a button of the words that open the rest
 * @param {Child} part.more
 * @param {boolean} [part.isAlways] whether a big screen has it folded, too
 */
export function fold(app, name, { tag, of, head, more, isAlways = false }) {
  if (app.room.big && !isAlways) {
    return h(tag, { class: of, "data-part": name }, head(plain), more);
  }
  const isOpen = opened.has(name);
  /** @type {(words: Child) => Child} */
  const open = (words) =>
    h(
      "button",
      {
        type: "button",
        class: "unfold",
        "data-do": "fold-" + name,
        "aria-expanded": String(isOpen),
        onclick: () => setOpen(element, name, !opened.has(name)),
      },
      h("span", null, words),
    );
  const element = h(
    tag,
    { class: classes(of, !isOpen && "folded"), "data-part": name },
    head(open),
    h("div", { class: "folds" }, more),
  );
  return element;
}

/** @param {Child} words */
const plain = (words) => words;

/**
 * Opens a part, or folds it, without a draw: nothing else changes.
 *
 * @param {Element} element
 * @param {string} name
 * @param {boolean} isOpen
 */
function setOpen(element, name, isOpen) {
  opened[isOpen ? "add" : "delete"](name);
  element.classList.toggle("folded", !isOpen);
  element
    .querySelector(`[data-do="fold-${name}"]`)
    ?.setAttribute("aria-expanded", String(isOpen));
}

/**
 * Goes to a part of the page and opens it, for what leads there.
 *
 * @param {string} name
 */
export function goToPart(name) {
  const element = document.querySelector(`[data-part="${name}"]`);
  if (!element) {
    return;
  }
  // Not one of a part within it.
  const button = element.querySelector(`[data-do="fold-${name}"]`);
  if (button) {
    setOpen(element, name, true);
  }
  goTo(element, button ?? element.querySelector("[tabindex]"));
}

/**
 * Scrolls to an element, and has the keys and a screen reader go on there.
 *
 * @param {Element} element
 * @param {Element | null} focused
 */
export function goTo(element, focused) {
  const isCalm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (focused instanceof HTMLElement) {
    focused.focus({ preventScroll: true });
  }
  element.scrollIntoView({ behavior: isCalm ? "auto" : "smooth" });
}
