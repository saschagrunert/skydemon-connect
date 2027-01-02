/**
 * What a sheet was typed into and then closed without its button: it is there
 * again as the sheet is opened for the same, with a way back to what counts.
 */

/** @import { App } from "./types.d.ts" */

import { h } from "./dom.js";
import { link } from "./parts.js";

/**
 * The fields of a sheet, for as long as the page is open.
 *
 * @template {{ wrong: string[] }} T
 */
export class Draft {
  /** What is typed, null for nothing. @type {T | null} */
  typed = null;
  /** What the fields were filled with at first. @type {T | null} */
  filled = null;
  /** Whether it is from before the sheet was opened last. */
  isBack = false;
  /** What it is of. */
  #of = "";

  /**
   * What the sheet begins with: what was typed before, where it is of the same
   * and that is as it was then, else what counts.
   *
   * @param {unknown[]} of what the sheet is of
   * @param {T} fresh the fields by what counts
   */
  open(of, fresh) {
    const now = JSON.stringify([of, fresh]);
    const { typed, filled } = this;
    this.isBack =
      now === this.#of &&
      JSON.stringify({ ...typed, wrong: [] }) !== JSON.stringify(filled);
    if (!this.isBack || !typed) {
      this.#of = now;
      this.#fill(fresh);
    } else {
      typed.wrong = [];
    }
  }

  /** @param {T} fresh */
  #fill(fresh) {
    this.filled = fresh;
    // Its own lists, too.
    this.typed = JSON.parse(JSON.stringify(fresh));
    this.isBack = false;
  }

  /** Forgets it: it counts now, or what counts is another. */
  drop() {
    this.#of = "";
  }

  /**
   * That it doesn't count yet, and the way back, null for what the pilot has
   * only just typed.
   *
   * @param {App} app
   * @param {string} words e.g. "Not applied yet."
   */
  backPart(app, words) {
    return (
      this.isBack &&
      h(
        "p",
        { class: "fine look unapplied" },
        `${words} `,
        link("undo-typed", "Undo", () => {
          if (this.filled) {
            this.#fill(this.filled);
          }
          app.draw();
        }),
      )
    );
  }
}
