/**
 * Has a row of a list follow a finger or the mouse to another place. The places
 * stay, as the legs between the points of a route do, and the others make room
 * as it passes them. Nothing of the page is drawn anew until it is let go of.
 */

/** From how far on it is moved, px: less is a tap. */
const MOVES = 5;
/** How near the edge of what scrolls the list goes on by itself, px. */
const EDGE = 56;
/** How far it does at most in each frame, px. */
const FASTEST = 12;

/**
 * @typedef {object} Drag
 * @property {HTMLElement[]} rows what moves, from the first place to the last
 * @property {number} at which of them is taken
 * @property {number} first the first place it may go to
 * @property {number} last
 * @property {HTMLElement} box what scrolls
 * @property {() => { top: number, bottom: number }} seen where the list is in
 *   sight, in the window
 * @property {() => void} taken it begins to move
 * @property {(to: number) => void} over it is above another place now
 * @property {(to: number) => void} drop it is let go of there, which is at where
 *   it was given up
 */

/**
 * Takes a row with the event that presses it. A tap moves nothing, and is left
 * to what is tapped.
 *
 * @param {PointerEvent} event
 * @param {Drag} drag
 */
export function dragRow(event, drag) {
  const { currentTarget: on } = event;
  if (on instanceof HTMLElement && event.isPrimary && event.button === 0) {
    new Dragged(event, on, drag).listen();
  }
}

/** A row that is pressed, until it is let go of. */
class Dragged {
  #done = new AbortController();
  #isMoving = false;
  #frame = 0;

  /**
   * @param {PointerEvent} event
   * @param {HTMLElement} on what is pressed
   * @param {Drag} drag
   */
  constructor({ pointerId, clientY }, on, drag) {
    this.pointerId = pointerId;
    this.on = on;
    this.drag = drag;
    this.row = drag.rows[drag.at];
    this.from = clientY;
    this.y = clientY;
    this.to = drag.at;
    this.scrolled = drag.box.scrollTop;
    /** The places, as they were. */
    this.tops = drag.rows.map((one) => one.getBoundingClientRect().top);
  }

  listen() {
    const { on, drag } = this;
    const { signal } = this.#done;
    // A quick mouse is beyond the row before it is taken.
    window.addEventListener("pointermove", (move) => this.#move(move), {
      signal,
    });
    window.addEventListener("pointerup", (up) => this.#let(up, this.to), {
      signal,
    });
    window.addEventListener(
      "pointercancel",
      (cancel) => this.#let(cancel, drag.at),
      { signal },
    );
    on.addEventListener(
      "lostpointercapture",
      // Not what a finger has on the button it pressed, until the row takes it.
      ({ target }) => target === on && this.#end(drag.at),
      { signal },
    );
    window.addEventListener(
      "keydown",
      (key) => {
        if (this.#isMoving && key.key === "Escape") {
          // Not for the sheet, which would close.
          key.preventDefault();
          key.stopPropagation();
          this.#end(drag.at);
        }
      },
      { capture: true, signal },
    );
  }

  /** @param {PointerEvent} move */
  #move({ pointerId, clientY, buttons }) {
    if (pointerId !== this.pointerId) {
      return;
    }
    if (!this.row.isConnected || !buttons) {
      // Drawn anew under the finger, or let go of outside the window.
      this.#end(this.drag.at);
      return;
    }
    this.y = clientY;
    if (!this.#isMoving) {
      if (Math.abs(clientY - this.from) < MOVES) {
        return;
      }
      this.#isMoving = true;
      this.on.setPointerCapture(pointerId);
      this.row.classList.add("taken");
      this.drag.taken();
      this.#frame = requestAnimationFrame(() => this.#scroll());
    }
    this.#place();
  }

  /** Puts the row where the finger is, and the others out of its way. */
  #place() {
    const { tops } = this;
    const { rows, at, first, last, box, over } = this.drag;
    const by = Math.min(
      Math.max(
        this.y - this.from + box.scrollTop - this.scrolled,
        tops[first] - tops[at],
      ),
      tops[last] - tops[at],
    );
    this.row.style.translate = `0 ${by}px`;
    const to = nearest(tops, tops[at] + by, first, last);
    if (to === this.to) {
      return;
    }
    this.to = to;
    rows.forEach((other, i) => {
      if (i !== at) {
        const goes = passed(i, at, to);
        other.style.translate = goes === i ? "" : `0 ${tops[goes] - tops[i]}px`;
      }
    });
    over(to);
  }

  /** Has the list go on while the finger is near its edge. */
  #scroll() {
    const { box, seen } = this.drag;
    const { top, bottom } = seen();
    const before = box.scrollTop;
    box.scrollTop += scrollBy(this.y, top, bottom);
    if (box.scrollTop !== before) {
      this.#place();
    }
    this.#frame = requestAnimationFrame(() => this.#scroll());
  }

  /**
   * @param {PointerEvent} event
   * @param {number} to
   */
  #let({ pointerId }, to) {
    if (pointerId === this.pointerId) {
      this.#end(to);
    }
  }

  /** @param {number} to */
  #end(to) {
    this.#done.abort();
    cancelAnimationFrame(this.#frame);
    if (!this.#isMoving) {
      return;
    }
    this.row.classList.remove("taken");
    for (const one of this.drag.rows) {
      one.style.translate = "";
    }
    withoutClick();
    this.drag.drop(to);
  }
}

/** The click that follows is of the drag, and no tap. */
function withoutClick() {
  const over = new AbortController();
  window.addEventListener(
    "click",
    (click) => {
      click.preventDefault();
      click.stopPropagation();
    },
    { capture: true, signal: over.signal },
  );
  setTimeout(() => over.abort());
}

/**
 * Where the one at i is as the one at from is at to: those between make room.
 *
 * @param {number} i
 * @param {number} from
 * @param {number} to
 */
export function passed(i, from, to) {
  if (i > from && i <= to) {
    return i - 1;
  }
  return i < from && i >= to ? i + 1 : i;
}

/**
 * Which place from the first to the last is the nearest to top.
 *
 * @param {number[]} tops
 * @param {number} top
 * @param {number} first
 * @param {number} last
 */
export function nearest(tops, top, first, last) {
  let best = first;
  for (let i = first; i <= last; i++) {
    if (Math.abs(tops[i] - top) < Math.abs(tops[best] - top)) {
      best = i;
    }
  }
  return best;
}

/**
 * How far the list goes on with a finger at y: the nearer the edge, the faster.
 *
 * @param {number} y
 * @param {number} top
 * @param {number} bottom
 */
export function scrollBy(y, top, bottom) {
  const above = top + EDGE - y;
  const below = y - (bottom - EDGE);
  const by = Math.min(Math.max(above, below, 0) / EDGE, 1) * FASTEST;
  return above > 0 ? -by : by;
}
