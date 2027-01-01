/**
 * What a finger, the mouse and the keys do on a picture in a sheet, as large as
 * the screen: they move it, and look closer, see draw/view.js. Where a finger
 * takes something on it, see Grip, that goes with it instead.
 */

/** What a tap on + does, and what a press of an arrow, as a share. */
export const STEP = 1.6;
const PUSH = 0.2;
/** How far a finger goes before it moves the picture instead of tapping, px. */
const SLOP = 5;
/** How much a px of the wheel looks closer. */
const WHEEL = 0.002;
/** How far a line of the wheel is where a browser counts these, px. */
const LINE = 30;
/** How much further than a wheel's two fingers on a trackpad go. */
const PINCH = 5;

/** @typedef {{ x: number, y: number }} Place as shares of what is seen */

/** @type {Place} */
export const MIDDLE = { x: 0.5, y: 0.5 };

/**
 * Something on the picture that a finger has taken.
 *
 * @typedef {object} Grip
 * @property {(to: Place) => void} move
 * @property {() => void} drop it is let go of there
 * @property {() => void} leave it is given up, as a second finger came
 * @property {() => void} tap it was let go of where it was taken
 */

/**
 * What to do: to look so many times closer, with what is at a place staying
 * there, or at what is further east and south, as shares of what is seen;
 * whether a double click is for something on the picture itself; and what a
 * finger takes at a place, null for the picture.
 *
 * @typedef {{
 *   zoom: (times: number, at?: Place) => void,
 *   move: (east: number, south: number) => void,
 *   isTaken?: (event: Event) => boolean,
 *   take?: (at: Place, event: PointerEvent) => Grip | null,
 * }} Acts
 */

export class Looking {
  /** The fingers on it, by their pointers, and how far they went, px. */
  #held = /** @type {Map<number, Place>} */ (new Map());
  #went = 0;
  #grip = /** @type {Grip | null} */ (null);
  #wasGrip = false;

  /**
   * @param {HTMLElement} element
   * @param {Acts} acts
   */
  constructor(element, acts) {
    this.element = element;
    this.acts = acts;
    const up = (/** @type {PointerEvent} */ { pointerId, type }) => {
      this.#held.delete(pointerId);
      this.#letGo(type === "pointerup");
    };
    element.addEventListener("pointerdown", (event) => this.#take(event));
    element.addEventListener("pointermove", (event) => this.#drag(event));
    element.addEventListener("pointerup", up);
    element.addEventListener("pointercancel", up);
    element.addEventListener(
      "wheel",
      (event) => {
        event.preventDefault();
        const by =
          event.deltaY *
          (event.deltaMode === 0 ? 1 : LINE) *
          // As browsers tell of these.
          (event.ctrlKey ? PINCH : 1);
        acts.zoom(Math.exp(-by * WHEEL), this.#placeOf(event));
      },
      { passive: false },
    );
    element.addEventListener("dblclick", (event) => {
      if (!acts.isTaken?.(event) && !this.#wasGrip) {
        acts.zoom(STEP, this.#placeOf(event));
      }
    });
    element.addEventListener("keydown", (event) => this.#press(event));
  }

  /** Whether the finger that was on it last moved it, so was no tap. */
  get hasMoved() {
    return this.#went > SLOP;
  }

  /** @param {KeyboardEvent} event */
  #press(event) {
    const { key, ctrlKey, metaKey, altKey } = event;
    const { move, zoom } = this.acts;
    const act = {
      ArrowLeft: () => move(-PUSH, 0),
      ArrowRight: () => move(PUSH, 0),
      ArrowUp: () => move(0, -PUSH),
      ArrowDown: () => move(0, PUSH),
      "+": () => zoom(STEP),
      "=": () => zoom(STEP),
      "-": () => zoom(1 / STEP),
    }[key];
    // With these the keys are the browser's own.
    if (act && !ctrlKey && !metaKey && !altKey) {
      event.preventDefault();
      act();
    }
  }

  /**
   * Where on it a finger is.
   *
   * @param {{ clientX: number, clientY: number }} event
   * @returns {Place}
   */
  #placeOf({ clientX, clientY }) {
    const { left, top, width, height } = this.element.getBoundingClientRect();
    return { x: (clientX - left) / width, y: (clientY - top) / height };
  }

  /** @param {PointerEvent} event */
  #take(event) {
    if (event.pointerType === "mouse" && event.button !== 0) {
      return;
    }
    const at = this.#placeOf(event);
    if (this.#held.size === 0) {
      this.#went = 0;
      this.#grip = this.acts.take?.(at, event) ?? null;
      this.#wasGrip = this.#grip !== null;
    } else {
      this.#leave();
    }
    this.#held.set(event.pointerId, at);
  }

  #leave() {
    this.#grip?.leave();
    this.#grip = null;
  }

  /** @param {boolean} isUp whether the finger was lifted, and not taken away */
  #letGo(isUp) {
    const grip = this.#grip;
    if (!isUp) {
      this.#leave();
    } else if (grip) {
      this.#grip = null;
      if (this.hasMoved) {
        grip.drop();
      } else {
        grip.tap();
      }
    }
  }

  /** @param {PointerEvent} event */
  #drag(event) {
    const { pointerId: id } = event;
    const from = this.#held.get(id);
    // Two at most: a third one changes nothing.
    if (!from || [...this.#held.keys()].indexOf(id) > 1) {
      return;
    }
    if (event.buttons === 0) {
      // It was let go of beside the picture.
      this.#held.delete(id);
      this.#leave();
      return;
    }
    const to = this.#placeOf(event);
    const { clientWidth: width, clientHeight: height } = this.element;
    const far = (/** @type {Place} */ a, /** @type {Place} */ b) =>
      Math.hypot((a.x - b.x) * width, (a.y - b.y) * height);
    this.#went += far(from, to);
    if (this.#went <= SLOP) {
      return;
    }
    // Not before: a tap would no longer be of what is below the finger.
    this.element.setPointerCapture(id);
    this.#held.set(id, to);
    if (this.#grip) {
      this.#grip.move(to);
      return;
    }
    const { move, zoom } = this.acts;
    const [other] = [...this.#held].filter(([one]) => one !== id);
    if (other) {
      // The other finger holds on to its place.
      const [, at] = other;
      const [before, now] = [far(from, at), far(to, at)];
      zoom(Math.max(now, 1) / Math.max(before, 1), {
        x: (to.x + at.x) / 2,
        y: (to.y + at.y) / 2,
      });
      move((from.x - to.x) / 2, (from.y - to.y) / 2);
    } else {
      move(from.x - to.x, from.y - to.y);
    }
  }
}
