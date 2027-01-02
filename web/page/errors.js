/**
 * An error nobody thought of, e.g. of a browser we haven't tried: it is said
 * where the page says all else, so that a tap isn't without an answer, and a
 * pilot can send a picture of it. Before the page stands ../first.js hears
 * of errors.
 */

/** @import { Notice, Way } from "./types.d.ts" */

import { LoadError, RELOAD, addressOf, version } from "./load.js";
import { CallError } from "./planner.js";
import { inBrackets } from "./text.js";

/**
 * The form to report it, with the page's version, which only its head has.
 * The words themselves are for the pilot to send.
 *
 * @returns {Way}
 */
function report() {
  const form = new URLSearchParams({
    template: "planner.yml",
    version: version(),
  });
  return { label: "Report it", href: `${ISSUES}/new?${form}` };
}

const ISSUES = "https://github.com/saschagrunert/skydemon-connect/issues";

/** How many letters of the browser's words are enough. */
const ENOUGH = 160;

/**
 * Tells of each such error once.
 *
 * @param {(notice: Notice) => void} tell
 */
export function watchErrors(tell) {
  const told = new Set();
  const hear = (/** @type {unknown} */ error) => {
    // What couldn't be loaded has words of its own, see notLoaded.
    if (error instanceof LoadError || !isOurs(error)) {
      return;
    }
    const words = wordsOf(error);
    if (!told.has(words)) {
      told.add(words);
      tell({
        lines: [`Something on this page went wrong${inBrackets(words)}.`],
        more: "",
        ways: [RELOAD, report()],
      });
    }
  };
  addEventListener("error", ({ error }) => {
    // Without one it is only a remark of the browser's.
    if (error) {
      hear(error);
    }
  });
  addEventListener("unhandledrejection", ({ reason }) => hear(reason));
}

/** @type {Notice} */
const STOPPED = {
  lines: ["What you tap on this page doesn't get there."],
  more: "An extension of your browser may stop it. Open the page in another browser, or turn the extension off, then reload.",
  // A link, as no button would hear of a tap.
  ways: [{ label: "Reload the page", href: "" }],
};

/** How long a tap may last, and its click take, ms. */
const TAP = 300;
const CLICK = 500;

/**
 * Tells of taps that something else in the browser stops on their way to
 * what was tapped: the page would seem dead.
 *
 * @param {(notice: Notice) => void} tell
 */
export function watchTaps(tell) {
  const hear = (/** @type {Event} */ { target }) => {
    let came = false;
    const arrive = () => {
      came = true;
    };
    target?.addEventListener("click", arrive, { capture: true, once: true });
    setTimeout(() => {
      if (!came) {
        tell(STOPPED);
      }
    });
  };
  addEventListener("click", hear, { capture: true });
  missClicks(() => tell(STOPPED));
}

/**
 * Tells of clicks that are stopped before the page hears of any: once two
 * taps had none. A single one may be none to the browser either, e.g. of a
 * finger that stops the page as it scrolls, so it takes two without that
 * between them. With the first click all is well.
 *
 * @param {() => void} tell
 */
function missClicks(tell) {
  const heard = new AbortController();
  const options = { capture: true, signal: heard.signal };
  /** When the press began, and how many were taps. */
  let since = 0;
  let taps = 0;
  addEventListener("click", () => heard.abort(), options);
  addEventListener(
    "scroll",
    () => {
      taps = 0;
    },
    options,
  );
  addEventListener(
    "pointerdown",
    ({ timeStamp }) => {
      since = timeStamp;
    },
    options,
  );
  addEventListener(
    "pointerup",
    ({ target, button, timeStamp }) => {
      const isTap =
        button === 0 &&
        timeStamp - since < TAP &&
        target instanceof Element &&
        target.closest("a, button:enabled, input") !== null;
      taps += isTap ? 1 : 0;
      if (isTap && taps === 2) {
        setTimeout(() => heard.signal.aborted || tell(), CLICK);
      }
    },
    options,
  );
}

/**
 * A script in an error's stack, as Safari and as Chrome write it. That of
 * the app around the page has no address in Safari: "name@" is all. What
 * Safari says is native code is nobody's.
 */
const SCRIPT = /@(?!\[native code\])|^\s*at /m;

/**
 * Whether the page's own scripts had a part in an error, as far as it says:
 * one of an extension or of the app around the page is none of the pilot's.
 *
 * @param {unknown} error
 */
export function isOurs(error) {
  const stack = (error instanceof Error && error.stack) || "";
  return !SCRIPT.test(stack) || stack.includes(addressOf(""));
}

/**
 * What a browser says of an error, without what it quotes, which may be of a
 * pilot's file. The Go part's own words may be, too, but not its code.
 *
 * @param {unknown} error
 */
export function wordsOf(error) {
  const words = error instanceof CallError ? error.problem.code : String(error);
  return words.replace(/"[^]*"|"[^]*$/, "…").slice(0, ENOUGH);
}

/**
 * Why a file couldn't be made of a route that is open.
 *
 * @param {string} line what there isn't without it
 * @param {unknown} error a CallError, or what else came of it
 * @returns {Notice}
 */
export const notMade = (line, error) => ({
  lines: [line],
  more: isChanged(error)
    ? "Save the route in SkyDemon again, and open that one here."
    : `That is a mistake of this page (${String(error)}).`,
  ways: [],
});

/**
 * Whether a file wasn't made as it didn't read back as it should, see Problem.
 *
 * @param {unknown} error
 */
export const isChanged = (error) =>
  error instanceof CallError && error.problem.code === "changed";
