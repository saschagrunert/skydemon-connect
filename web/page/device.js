/**
 * The device the page is on: how much room there is, whether a finger
 * points, and how a file leaves the page.
 */

/** @import { Room } from "./types.d.ts" */

import { h } from "./dom.js";

// The same widths as in style.css. In em, so that a reader's large text
// gets the page of a smaller screen.
const TABLET = matchMedia("(min-width: 45em)");
const BIG = matchMedia("(min-width: 64em)");
const ROOMY = matchMedia("(min-width: 85em)");
const TOUCH = matchMedia("(pointer: coarse)");
const PAPER = matchMedia("print");

/** @type {Room} */
export const room = {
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
};

/**
 * Calls fn when room changes, e.g. as a tablet is turned, but not for the
 * width of a sheet of paper: a page made anew while it is printed loses what
 * has moved to a sheet the browser didn't count.
 *
 * @param {() => void} fn
 */
export function onRoomChange(fn) {
  const all = [TABLET, BIG, ROOMY, TOUCH];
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

/** The height a phone's browser leaves below which the page is dense, px. */
const LOW = 780;

/**
 * Marks a low window for style.css: the bar is one row there, so that the
 * drawing stays free. It is asked again only when the width changes, as a
 * phone's browser changes the height while it is scrolled.
 */
export function watchHeight() {
  let width = 0;
  const look = () => {
    if (innerWidth === width) {
      return;
    }
    width = innerWidth;
    document.documentElement.classList.toggle(
      "low",
      !room.tablet && innerHeight <= LOW,
    );
  };
  look();
  addEventListener("resize", look);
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
 * Hands a file over by a download.
 *
 * @param {string} name
 * @param {Uint8Array} bytes
 */
function save(name, bytes) {
  const url = URL.createObjectURL(blobOf(bytes));
  h("a", { href: url, download: name }).click();
  // The browser reads it after the click: some only once the pilot said
  // where to.
  setTimeout(() => URL.revokeObjectURL(url), 5 * 60_000);
}

/**
 * Whether the device's share sheet takes a file of the name, and a finger
 * is there for it. Chrome's takes none of SkyDemon's: it knows a few
 * endings only.
 *
 * @param {string} name
 */
export function shares(name) {
  try {
    const file = fileOf(name, new Uint8Array([32]));
    return room.touch && navigator.canShare?.({ files: [file] }) === true;
  } catch {
    return false;
  }
}

/**
 * Hands a file over, see App.hand.
 *
 * @param {string} name
 * @param {Uint8Array} bytes
 * @param {"shared" | "saved"} how
 * @returns {Promise<"shared" | "saved" | "">}
 */
export async function hand(name, bytes, how) {
  if (how === "shared") {
    try {
      await navigator.share({ files: [fileOf(name, bytes)] });
      return "shared";
    } catch (error) {
      if (error instanceof DOMException && NOTHING.has(error.name)) {
        return "";
      }
      // It said it could and then didn't: a download works everywhere.
    }
  }
  save(name, bytes);
  return "saved";
}

/** The browser's words for a share that is none, but no failure either. */
const NOTHING = new Set([
  // The pilot closed the sheet.
  "AbortError",
  // It is still open, of a tap before.
  "InvalidStateError",
]);

/**
 * Of no type in particular, so that no browser adds an ending of its own
 * to SkyDemon's.
 */
const TYPE = "application/octet-stream";

/** @param {Uint8Array} bytes */
const blobOf = (bytes) => new Blob([plain(bytes)], { type: TYPE });

/**
 * @param {string} name
 * @param {Uint8Array} bytes
 */
const fileOf = (name, bytes) => new File([plain(bytes)], name, { type: TYPE });

/**
 * bytes as a Blob takes them: never of memory that is shared.
 *
 * @param {Uint8Array} bytes
 */
const plain = (bytes) => /** @type {Uint8Array<ArrayBuffer>} */ (bytes);
