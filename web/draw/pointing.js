// The mouse, the finger and the keys on the sky, and on the fuel below it, to
// read out one place: a finger that slides along reads out, one that goes up
// or down scrolls the page.

/**
 * What of the drawing they need, all lengths in its own px.
 *
 * @typedef {{
 *   plot: SVGElement,
 *   bar: SVGElement,
 *   place(event: PointerEvent): { x: number, y: number },
 *   point(x: number, exact: boolean): void,
 *   leave(): void,
 *   at(): number | null,
 *   stops(): number[],
 *   minute(): number,
 *   lineAt(x: number, y: number): string | null,
 *   peek(id: string | null): void,
 *   take(id: string): void,
 * }} Sky
 */

/** How long a place stays read out once the finger is gone, ms. */
const LINGERS = 4000;
/** How far a finger goes until it slides, and still taps, px. */
const SLIDES = 6;
const TAPS = 10;

/**
 * Listens to the plot and the bar of the fuel, and returns what stops the one
 * timer they may have running.
 *
 * @param {Sky} sky
 * @returns {() => void}
 */
export function listenToPlot(sky) {
  const { plot, bar } = sky;
  listenToMouse(sky);
  const stop = listenToFinger(sky);
  // Else a press on the bar takes the focus off the plot, which ends it.
  bar.addEventListener("mousedown", (event) => event.preventDefault());
  plot.addEventListener("blur", sky.leave);
  plot.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      sky.leave();
      return;
    }
    const to = keyed(sky, event.key);
    if (to !== null) {
      event.preventDefault();
      stop();
      sky.point(to, event.key.startsWith("Arrow"));
    }
  });
  return stop;
}

/**
 * Listens to the plot and the bar alike.
 *
 * @param {Sky} sky
 * @param {"pointerdown" | "pointermove" | "pointerup" | "pointercancel" | "pointerleave"} type
 * @param {(event: PointerEvent, on: SVGElement) => void} act
 */
function onBoth({ plot, bar }, type, act) {
  for (const on of [plot, bar]) {
    on.addEventListener(type, (event) => act(event, on));
  }
}

/**
 * The mouse reads out where it is, and shows and picks the line it is on.
 *
 * @param {Sky} sky
 */
function listenToMouse(sky) {
  const { plot } = sky;
  /** @type {(type: "pointerdown" | "pointermove" | "pointerleave", act: (event: PointerEvent) => void) => void} */
  const on = (type, act) =>
    onBoth(sky, type, (event) => {
      if (event.pointerType === "mouse") {
        act(event);
      }
    });

  on("pointerdown", (event) => {
    const { x, y } = sky.place(event);
    const id = sky.lineAt(x, y);
    if (id) {
      sky.take(id);
    }
  });
  on("pointermove", (event) => {
    const { x, y } = sky.place(event);
    const id = sky.lineAt(x, y);
    sky.peek(id);
    plot.classList.toggle("fd-over", id !== null);
    sky.point(x, false);
  });
  on("pointerleave", () => {
    sky.peek(null);
    sky.leave();
  });
}

/**
 * A finger that taps or slides along reads out, for a while after it is
 * gone, too: what is returned stops that timer.
 *
 * @param {Sky} sky
 * @returns {() => void}
 */
function listenToFinger(sky) {
  let timer = 0;
  const stop = () => clearTimeout(timer);
  /** @type {{ id: number, x: number, y: number, slides: boolean } | null} */
  let finger = null;

  onBoth(sky, "pointerdown", (event) => {
    stop();
    if (event.pointerType !== "mouse") {
      const { pointerId: id, clientX: x, clientY: y } = event;
      finger = { id, x, y, slides: false };
    }
  });
  onBoth(sky, "pointermove", (event, on) => {
    if (finger?.id !== event.pointerId) {
      return;
    }
    const across = Math.abs(event.clientX - finger.x);
    const along = Math.abs(event.clientY - finger.y);
    if (!finger.slides && across > SLIDES && across > along) {
      finger.slides = true;
      on.setPointerCapture(event.pointerId);
    }
    if (finger.slides) {
      sky.point(sky.place(event).x, false);
    }
  });
  onBoth(sky, "pointerup", (event) => {
    if (event.pointerType === "mouse" || !finger) {
      return;
    }
    const far = Math.hypot(event.clientX - finger.x, event.clientY - finger.y);
    if (!finger.slides && far < TAPS) {
      sky.point(sky.place(event).x, false);
    }
    finger = null;
    stop();
    timer = setTimeout(sky.leave, LINGERS);
  });
  onBoth(sky, "pointercancel", () => {
    finger = null;
    sky.leave();
  });
  return stop;
}

/**
 * Where a key leads from the place read out, or from the start: the
 * arrows to the next whole minute, Page up and down to the next point.
 * null for a key that leads nowhere.
 *
 * @param {Sky} sky
 * @param {string} key
 * @returns {number | null}
 */
function keyed(sky, key) {
  const stops = sky.stops();
  const [first, last] = [stops[0], stops[stops.length - 1]];
  const x = sky.at() ?? first;
  const minute = sky.minute();
  /** @type {(by: number) => number} */
  const step = (by) => {
    const at = Math.round((x - first) / minute + by);
    return Math.min(last, Math.max(first, first + at * minute));
  };
  switch (key) {
    case "ArrowRight":
    case "ArrowUp":
      return step(1);
    case "ArrowLeft":
    case "ArrowDown":
      return step(-1);
    case "PageUp":
      return stops.find((stop) => stop > x + 1) ?? last;
    case "PageDown":
      return [...stops].reverse().find((stop) => stop < x - 1) ?? first;
    case "Home":
      return first;
    case "End":
      return last;
    default:
      return null;
  }
}
