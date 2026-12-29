// A weight and balance envelope in the page: with a flight in it, see
// gravity.js, or with the empty aircraft, see corners.js. It is as large as
// its place and the reader's text have it.

/** @import { Known, Stage } from "./gravity.js" */
/** @import { Shape } from "./corners.js" */
/** @import { Picture } from "./types.d.ts" */

import { cornersPicture } from "./corners.js";
import { gravityPicture } from "./gravity.js";
import { watchSize } from "./sizes.js";
import { forgetWidths, html, setAttributes, svg } from "./svg.js";

/** How long a flight takes from one pick to the next, ms, as in draw.js. */
const MOVES = 250;
/** The narrowest picture: where there is less, a large text gives way. */
const LEAST_WIDTH = 220;

/**
 * An aircraft's envelope in an element of the page, which it takes for its
 * own.
 *
 * @param {HTMLElement} el
 * @param {Shape} shape
 */
export function mountCorners(el, shape) {
  const place = new Place(el);
  place.show((width) => cornersPicture(shape, width));
  return { destroy: () => place.destroy() };
}

/**
 * A place for the envelope of a flight in an element of the page, which it
 * takes for its own. The marks have their masses there, and their arms, to
 * compare with SkyDemon's, while the mouse is over it, from tap to tap, and
 * with the focus.
 *
 * @param {HTMLElement} el
 */
export function mountGravity(el) {
  const place = new Place(el);
  let last = /** @type {Known | null} */ (null);
  /** The picture as it stands, also on its way to another. */
  let stage = /** @type {Stage | null} */ (null);
  let shown = "";
  let animation = 0;
  let hasArms = false;
  // For the keys, and to have its label read out then: a finger or the mouse
  // doesn't focus it, see .wb svg in draw.css.
  place.picture.tabIndex = 0;
  const listening = listen(el, (to) => {
    const has = to ?? !hasArms;
    if (has !== hasArms) {
      hasArms = has;
      place.again();
    }
  });
  return {
    /** @param {Known} balance */
    show(balance) {
      const key = JSON.stringify(balance);
      if (key === shown) {
        return;
      }
      shown = key;
      cancelAnimationFrame(animation);
      const from = last && canMove(last, balance) ? stage : null;
      const start = performance.now();
      last = balance;
      /** The picture of that, and the width it is laid out for. */
      let draw = /** @type {ReturnType<typeof gravityPicture> | null} */ (null);
      let wide = 0;
      const step = () => {
        const share = from
          ? Math.min(1, (performance.now() - start) / MOVES)
          : 1;
        // Fast at first, as the flight's own line.
        const way =
          from && share < 1 ? { from, share: 1 - (1 - share) ** 3 } : null;
        // On the way it is laid out once. In the end that is done whenever it
        // is drawn, e.g. for another font.
        if (!way) {
          draw = null;
        }
        place.show((width) => {
          const at =
            draw && wide === width ? draw : gravityPicture(balance, width);
          [draw, wide] = [way && at, width];
          const picture = at(way, hasArms);
          stage = picture.stage;
          return picture;
        }, draw !== null);
        if (share < 1) {
          animation = requestAnimationFrame(step);
        }
      };
      step();
    },
    destroy() {
      cancelAnimationFrame(animation);
      listening.abort();
      place.destroy();
    },
  };
}

/**
 * Has the mouse, a finger and the keys turn the masses in an envelope into
 * their arms, and back.
 *
 * @param {HTMLElement} el
 * @param {(hasArms: boolean | null) => void} turn null for the other of both
 */
function listen(el, turn) {
  const listening = new AbortController();
  const { signal } = listening;
  /** @type {(type: string, act: (event: Event) => void) => void} */
  const on = (type, act) => el.addEventListener(type, act, { signal });
  const typeOf = (/** @type {Event} */ event) =>
    /** @type {PointerEvent} */ (event).pointerType;
  /** What is pressed there, which Safari's click doesn't tell. */
  let pressed = "";
  on("pointerenter", (event) => typeOf(event) === "mouse" && turn(true));
  on("pointerleave", (event) => typeOf(event) === "mouse" && turn(false));
  on("pointerdown", (event) => {
    pressed = typeOf(event);
  });
  on("pointercancel", () => {
    pressed = "";
  });
  on("click", () => {
    if (pressed !== "mouse") {
      turn(null);
    }
    pressed = "";
  });
  on("focusin", () => turn(true));
  on("focusout", () => turn(false));
  document.addEventListener(
    "pointerdown",
    ({ target }) => !el.contains(/** @type {Node} */ (target)) && turn(false),
    { signal },
  );
  return listening;
}

/** The states a flight can move in, or from one to another of them. */
const MOVING = new Set(["inside", "later", "outside"]);

/**
 * Whether a flight moves to where another one is: only in the envelope of
 * the same aircraft, and not for a reader who wants nothing to move.
 *
 * @param {Known} from
 * @param {Known} to
 */
const canMove = (from, to) =>
  MOVING.has(from.state) &&
  MOVING.has(to.state) &&
  JSON.stringify(from.envelope) === JSON.stringify(to.envelope) &&
  !matchMedia("(prefers-reduced-motion: reduce)").matches;

class Place {
  #paint = /** @type {((width: number) => Picture) | null} */ (null);
  /** The width and the reader's text it is drawn for, px. */
  #drawn = /** @type {[width: number, text: number]} */ ([0, 0]);

  /** @param {HTMLElement} el */
  constructor(el) {
    this.el = el;
    this.picture = svg("svg", { role: "img" });
    this.ruler = html("span", { class: "wb-size", "aria-hidden": "true" });
    el.classList.add("wb");
    el.replaceChildren(this.picture, this.ruler);
    // Of the ruler, not of el, whose height is the picture's.
    this.stopSizes = watchSize(this.ruler, () => {
      const [width, text] = this.#room();
      if (width !== this.#drawn[0] || text !== this.#drawn[1]) {
        this.#draw();
      }
    });
    void document.fonts.ready.then(() => {
      forgetWidths();
      this.#draw();
    });
  }

  destroy() {
    this.stopSizes();
    this.#paint = null;
    this.el.replaceChildren();
    this.el.classList.remove("wb");
  }

  /**
   * Shows a picture, drawn for the room there is: now, and whenever that
   * changes.
   *
   * @param {(width: number) => Picture} paint
   * @param {boolean} [again] whether it is the next one of a movement: to
   *   ask for the room each time takes longer than all else, and one that
   *   changes meanwhile is heard of
   */
  show(paint, again = false) {
    this.#paint = paint;
    this.#draw(again ? this.#drawn : this.#room());
  }

  /** Shows the last one anew. */
  again() {
    this.#draw(this.#drawn);
  }

  /** @returns {[width: number, text: number]} */
  #room() {
    const { fontSize } = getComputedStyle(document.documentElement);
    return [this.el.clientWidth, parseFloat(fontSize) || 16];
  }

  /** @param {[width: number, text: number]} [size] */
  #draw(size = this.#room()) {
    const [width, text] = size;
    this.#drawn = size;
    // Out of the page there is no room yet.
    if (!this.#paint || width === 0) {
      return;
    }
    const scale = Math.min(text / 16, width / LEAST_WIDTH);
    let picture;
    try {
      picture = this.#paint(width / scale);
    } catch (error) {
      // The words and the figures beside it say the same: nothing else of
      // the page is to stop for it.
      this.picture.replaceChildren();
      setAttributes(this.picture, { height: 0, "aria-label": "" });
      window.reportError(error);
      return;
    }
    const { label, elements, height } = picture;
    setAttributes(this.picture, {
      width,
      height: height * scale,
      "aria-label": label,
    });
    this.picture.setAttribute("viewBox", `0 0 ${width / scale} ${height}`);
    this.picture.replaceChildren(...elements);
  }
}
