/**
 * The device the page is on: how much room there is, whether a finger
 * points, and how a file leaves the page.
 */

/** @import { Room } from "./types.d.ts" */

import { h } from "./dom.js";

// The same widths as in style.css. In em, so that a reader's large text
// gets the page of a smaller screen.
const TINY = matchMedia("(max-width: 17em)");
const NARROW = matchMedia("(max-width: 23em)");
const TABLET = matchMedia("(min-width: 45em)");
const BIG = matchMedia("(min-width: 64em)");
const ROOMY = matchMedia("(min-width: 85em)");
const TOUCH = matchMedia("(pointer: coarse)");
const PAPER = matchMedia("print");
// An iPad says that it is a Mac, which has no touch screen.
const APPLE = /iPhone|iPad|Macintosh/.test(navigator.userAgent);
// Not the other browsers of an iPhone or iPad, nor the page on its Home
// Screen, whose files may be elsewhere. One that asks for a PC's page has
// Safari's words, too, but after its own name.
const SAFARI = /Gecko\) Version\/[\d.]+ (Mobile\/\w+ )?Safari/.test(
  navigator.userAgent,
);

/** @type {Room} */
export const room = {
  get tiny() {
    return TINY.matches;
  },
  get narrow() {
    return NARROW.matches;
  },
  get tablet() {
    return TABLET.matches;
  },
  get big() {
    return BIG.matches;
  },
  get roomy() {
    return ROOMY.matches;
  },
  get touch() {
    return TOUCH.matches;
  },
  get apple() {
    return TOUCH.matches && APPLE;
  },
  get safari() {
    return TOUCH.matches && SAFARI;
  },
};

/**
 * Calls fn when room changes, e.g. as a tablet is turned, but not for the
 * width of a sheet of paper: a page made anew while it is printed loses what
 * has moved to a sheet the browser didn't count.
 *
 * @param {() => void} fn
 */
export function onRoomChange(fn) {
  const all = [TINY, NARROW, TABLET, BIG, ROOMY, TOUCH];
  const now = () => all.map(({ matches }) => matches).join();
  let drawn = now();
  const look = () => {
    if (!PAPER.matches && now() !== drawn) {
      drawn = now();
      fn();
    }
  };
  for (const media of all) {
    media.addEventListener("change", look);
  }
}

/** How long after a press its click may come, ms. */
const CLICKS = 100;
/** How long a press may last that is to be a click, ms. */
const LASTS = 2000;

/** What waits for the end of a press, and its timer, 0 without one. */
const waiting = /** @type {(() => void)[]} */ ([]);
let press = 0;

/** Hears of what the pilot presses, for unpressed. */
export function watchPresses() {
  const waits = (/** @type {number} */ ms) => () => {
    clearTimeout(press);
    press = setTimeout(() => {
      press = 0;
      for (const act of waiting.splice(0)) {
        act();
      }
    }, ms);
  };
  addEventListener("pointerdown", waits(LASTS), { capture: true });
  for (const end of ["pointerup", "pointercancel"]) {
    addEventListener(end, waits(CLICKS), { capture: true });
  }
}

/**
 * Draws something the pilot didn't ask for just now, e.g. names that came
 * late, but not while they press a button: made anew it would lose the
 * click.
 *
 * @param {() => void} draw
 */
export function unpressed(draw) {
  if (press === 0) {
    draw();
  } else {
    waiting.push(draw);
  }
}

/**
 * Saves a file, see App.save.
 *
 * @param {string} name
 * @param {Uint8Array} bytes
 */
export function save(name, bytes) {
  // Of no type in particular, so that no browser adds an ending of its own
  // to SkyDemon's. The bytes are never of memory that is shared, which a
  // Blob doesn't take.
  const blob = new Blob([/** @type {Uint8Array<ArrayBuffer>} */ (bytes)], {
    type: "application/octet-stream",
  });
  const url = URL.createObjectURL(blob);
  h("a", { href: url, download: name }).click();
  // The browser reads it after the click: some only once the pilot said
  // where to.
  setTimeout(() => URL.revokeObjectURL(url), 5 * 60_000);
}
