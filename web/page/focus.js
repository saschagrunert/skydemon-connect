/**
 * Keeps the reader's place while the page makes its elements anew.
 */

import { room } from "./device.js";

/**
 * Has change make elements anew, with the page scrolled to where it was
 * and the focus back on the element that stands in the same one's place,
 * or else on what comes next. A drawing that stays, as with every pick,
 * stays under the finger too, however many lines come or go above it, but
 * for a notice that comes: that is to be seen. Likewise the headline of a page
 * without one, also where it is made anew.
 *
 * @param {() => void} change
 */
export function keepingPlace(change) {
  const { scrollX, scrollY } = window;
  const { activeElement: before } = document;
  const caret = caretOf(before);
  const drawing = document.querySelector(".hero") ?? headline();
  const [above, notice] = [topOf(drawing), noticeHeight()];
  change();
  // Where the page is made anew its headline is another element.
  const title = drawing && headline();
  const isAgain = title?.textContent === drawing?.textContent;
  const now = drawing?.isConnected ? drawing : isAgain ? title : null;
  const { all, linked } = noticeHeight();
  // That of a link's tab was there already where it says more now.
  const more = notice.linked > 0 ? Math.max(0, linked - notice.linked) : 0;
  const stays = now && all - more <= notice.all;
  const moved = stays ? topOf(now) - above : 0;
  if (moved !== 0 || window.scrollY !== scrollY) {
    window.scrollTo(scrollX, scrollY + moved);
  }
  if (!before || before === document.body || !isLost()) {
    return;
  }
  for (const selector of [placeOf(before), nextOf(before), "dialog[open]"]) {
    if (focusOn(selector)) {
      const { activeElement: now } = document;
      if (caret && caretOf(now)) {
        /** @type {HTMLInputElement} */ (now).setSelectionRange(...caret);
      }
      return;
    }
  }
  focusTitle();
}

/**
 * Has a page that was gone to start at its headline, as one that is loaded
 * starts at its top: a screen reader reads it, and the keys go on from it.
 */
export function focusTitle() {
  const title = document.querySelector("#main h1");
  if (title instanceof HTMLElement) {
    title.tabIndex = -1;
    title.focus({ preventScroll: true });
  }
}

/**
 * Has what the keys come to stand clear of the bar at the foot: Safari
 * heeds scroll-padding, see style/base.css, only where it is told to scroll.
 */
export function watchKeys() {
  document.addEventListener("focusin", ({ target }) => {
    // Not for a finger, or the page moves under it before its click, nor
    // for a page's headline, see focusTitle: go and Back scroll by themselves.
    if (target instanceof Element && target.matches(":focus-visible:not(h1)")) {
      target.scrollIntoView({ block: "nearest" });
    }
  });
}

const headline = () => document.querySelector("#main h1");

/**
 * How far down the page an element begins, px.
 *
 * @param {Element | null} element
 */
const topOf = (element) =>
  element ? element.getBoundingClientRect().top + window.scrollY : 0;

const noticeHeight = () => {
  const all = document.querySelector("#main .heard")?.clientHeight ?? 0;
  const linked = document.querySelector("#main .heard .told.linked");
  return { all, linked: linked?.clientHeight ?? 0 };
};

/**
 * What is selected in a field of text, from where to where, null in any
 * other element: without it a pilot's next letter would come first.
 *
 * @param {Element | null} element
 * @returns {[number, number] | null}
 */
function caretOf(element) {
  if (!(element instanceof HTMLInputElement)) {
    return null;
  }
  const { selectionStart: from, selectionEnd: to } = element;
  return from === null || to === null ? null : [from, to];
}

/** Whether nothing has the focus. */
const isLost = () =>
  document.activeElement === null || document.activeElement === document.body;

/**
 * Gives the focus to the one element of a selector that is shown: the bar
 * and the right column have the same buttons. It says whether there is one, also
 * for a list that a finger picks from, which is left without.
 *
 * @param {string} selector "" for none
 */
function focusOn(selector) {
  const all = selector ? document.querySelectorAll(selector) : [];
  for (const found of all) {
    if (found.getClientRects().length > 0) {
      // An iPhone would open its list, which the pilot has just picked from.
      if (room.touch && found.matches("select")) {
        return true;
      }
      /** @type {HTMLElement | SVGElement} */ (found).focus({
        preventScroll: true,
      });
      return !isLost();
    }
  }
  return false;
}

/**
 * The selector of what takes the place of an element: that of the same
 * data-do, id, or name and value.
 *
 * @param {Element} element
 */
function placeOf(element) {
  const act = element.getAttribute("data-do");
  if (act) {
    return `[data-do="${CSS.escape(act)}"]`;
  }
  if (element.id) {
    return "#" + CSS.escape(element.id);
  }
  const name = element.getAttribute("name");
  const value = element.getAttribute("value");
  return name && value !== null
    ? `[name="${CSS.escape(name)}"][value="${CSS.escape(value)}"]`
    : "";
}

/**
 * The selector of what to go on with after what a button did that is gone
 * by that, where it isn't the page's headline: a flight just forgotten has
 * the way back in its place, and the other way round.
 *
 * @param {Element} button
 */
function nextOf(button) {
  const act = button.getAttribute("data-do") ?? "";
  if (act === "undo") {
    return '.hero .fd-option[aria-checked="true"]';
  }
  const [name, ...of] = act.split(" ");
  const other = { "forget-flight": "bring", bring: "forget-flight" }[name];
  return other ? `[data-do="${CSS.escape([other, ...of].join(" "))}"]` : "";
}
