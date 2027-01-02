/**
 * The points that the word at the cursor may become, below the field for a route
 * as text while it is typed. They lie over what is below, so nothing moves with
 * each letter, and a tap leaves the field its focus, so a phone's keyboard stays.
 * What is pasted is whole, and has none. The arrow keys pick one for Enter, which
 * is for the flight else.
 */

/** @import { Suggestion } from "../planner.d.ts" */

import { fill, h } from "./dom.js";
import { called, symbol } from "./legs.js";
import { distance } from "./text.js";

/** How long nobody types until they are looked for, in ms. */
const PAUSE = 120;
/** What an input is by that is typed, letter by letter. */
const TYPED = /^(?:insertText|insertCompositionText|delete)/;
/** Whether what is behind the cursor parts it from the next word already. */
const APART = /^[\s,;]/;
/** The room left below them, px. */
const ROOM = 8;

export class Suggestions {
  /** Their list, which is there always. */
  element;
  /** @type {Suggestion[]} */
  #found = [];
  /** Which one the keys are on, -1 for none. */
  #on = -1;
  #pause = 0;
  /** @type {() => HTMLTextAreaElement | HTMLInputElement} */
  #field;
  /** @type {(before: string, after: string) => Promise<Suggestion[]>} */
  #ask;
  /** @type {(text: string) => void} */
  #take;

  /**
   * @param {string} id of their list
   * @param {() => HTMLTextAreaElement | HTMLInputElement} field
   * @param {(before: string, after: string) => Promise<Suggestion[]>} ask
   * @param {(text: string) => void} take has a text that stands in the field as
   *   if it were typed
   */
  constructor(id, field, ask, take) {
    this.element = h("ul", {
      ...{ class: "suggest", id, role: "listbox" },
      ...{ "aria-label": "Points", hidden: true },
    });
    this.#field = field;
    this.#ask = ask;
    this.#take = take;
    // Else the field would lose its focus, and with it the keyboard.
    this.element.addEventListener("mousedown", (event) =>
      event.preventDefault(),
    );
  }

  /**
   * Looks for them once nobody types.
   *
   * @param {Event} event the field's input
   */
  typed(event) {
    clearTimeout(this.#pause);
    if (!TYPED.test(/** @type {InputEvent} */ (event).inputType ?? "")) {
      this.close();
      return;
    }
    this.#pause = window.setTimeout(() => {
      // Without the airfields there are none: that is told with the flight.
      void this.#look().catch(() => this.close());
    }, PAUSE);
  }

  async #look() {
    const { value, selectionStart: at, selectionEnd: end } = this.#field();
    const found =
      at !== null && at === end
        ? await this.#ask(value.slice(0, at), value.slice(at))
        : [];
    const now = this.#field();
    // It may have gone on until the airfields were there.
    if (
      now.value === value &&
      now.selectionStart === at &&
      document.activeElement === now
    ) {
      this.#show(found);
    }
  }

  /** Shows none, also of those looked for. */
  close() {
    clearTimeout(this.#pause);
    this.#show([]);
  }

  /** @param {number} i */
  #idOf = (i) => `${this.element.id}-${i}`;

  /** @param {Suggestion[]} found */
  #show(found) {
    this.#found = found;
    fill(this.element, found.map(this.#row));
    this.element.hidden = found.length === 0;
    this.#mark(-1);
    if (found.length > 0) {
      this.#clear();
    }
  }

  /**
   * @param {Suggestion} one
   * @param {number} i
   */
  #row = (one, i) =>
    h(
      "li",
      { id: this.#idOf(i), role: "option", onclick: () => this.#put(one) },
      symbol(one.point.kind),
      called(one.point),
      one.point.nm > 0 && h("span", { class: "away" }, distance(one.point.nm)),
    );

  /**
   * Has the word be one of them, and the cursor where the next word begins.
   *
   * @param {Suggestion} one
   */
  #put({ before }) {
    const field = this.#field();
    const after = field.value.slice(field.selectionStart ?? undefined);
    const start = APART.test(after) ? before : `${before} `;
    field.value = start + after;
    field.setSelectionRange(start.length, start.length);
    this.close();
    this.#take(field.value);
  }

  /** @param {number} i */
  #mark(i) {
    this.#on = i;
    [...this.element.children].forEach((row, k) =>
      row.setAttribute("aria-selected", String(k === i)),
    );
    const field = this.#field();
    if (i < 0) {
      field.removeAttribute("aria-activedescendant");
    } else {
      field.setAttribute("aria-activedescendant", this.#idOf(i));
    }
  }

  /**
   * Takes a key that is for them, and says whether it was.
   *
   * @param {KeyboardEvent} event
   */
  key({ key, isComposing }) {
    const count = this.#found.length;
    if (isComposing || count === 0) {
      return false;
    }
    switch (key) {
      case "ArrowDown":
        this.#mark(this.#on + 1 < count ? this.#on + 1 : -1);
        return true;
      case "ArrowUp":
        this.#mark(this.#on < 0 ? count - 1 : this.#on - 1);
        return true;
      case "Escape":
        this.close();
        return true;
      case "Enter":
        if (this.#on < 0) {
          return false;
        }
        this.#put(this.#found[this.#on]);
        return true;
      default:
        return false;
    }
  }

  /**
   * Scrolls the page where they are behind a phone's keyboard, or behind the
   * row at the foot, but never the field out of sight.
   */
  #clear() {
    const { offsetTop: top = 0, height = innerHeight } =
      window.visualViewport ?? {};
    const foot = document.querySelector(".bar")?.getBoundingClientRect().top;
    const end = Math.min(top + height, foot ?? Infinity) - ROOM;
    const behind = this.element.getBoundingClientRect().bottom - end;
    const above = this.#field().getBoundingClientRect().top - top - ROOM;
    if (behind > 0 && above > 0) {
      window.scrollBy({ top: Math.min(behind, above) });
    }
  }
}
