/**
 * Asks metars.eu for the METARs and TAFs that a flight in its forecast lacks,
 * see Plan.asks: after the forecast, which doesn't wait for them, and without a
 * word of what goes wrong but in the one line below, as the page is whole
 * without them.
 *
 * What comes makes the runways' part higher and may change its figures, so it
 * isn't counted, nor shown, while that is in sight, but once it isn't, or at a
 * tap: until then all figures are the ones before, then all are the new ones.
 */

/** @import { Flight, Plan, ReportAsk } from "../planner.d.ts" */
/** @import { Answer } from "./fetch.js" */
/** @import { App } from "./types.d.ts" */
/** @import { Child } from "./dom.js" */

import { windsOf } from "./air.js";
import { isAlways } from "./always.js";
import { unpressed } from "./device.js";
import { h } from "./dom.js";
import { answerOf } from "./fetch.js";
import { settleTaps } from "./frame.js";
import { goes } from "./parts.js";
import { flightOf, planOf } from "./picks.js";
import { CallError } from "./planner.js";

/** How long an answer may take, ms: it mostly takes half a second. */
const PATIENCE = 5000;

/**
 * How long nothing is asked for after one that failed, ms, nor again for what
 * waits to be shown, and how long after a forecast that came by a tap.
 */
const REST = 10 * 60_000;

/** The largest answer read, as the Go part has it: real ones have a few KB. */
const LARGEST = 128 * 1024;

/**
 * What came for an address, and when.
 *
 * @typedef {{ ask: ReportAsk, answer: Answer, got: number }} Came
 */

/** The addresses asked. */
const coming = /** @type {Set<string>} */ (new Set());
/** What came and isn't counted yet. */
let held = /** @type {Came[]} */ ([]);
/** Until when nothing is asked for, after a failure. */
let restsUntil = 0;
/** Whether the line is there, see reportsLine. */
let hasLine = false;

/** The runways' part, while its page is shown, and what ends with that. */
let section = /** @type {HTMLElement | null} */ (null);
let ends = new AbortController();
/** Has that looked at once more, whether it is in sight: see watchReports. */
let lookAgain = () => {};

/** Has what is above it count as in sight, too: else what is below it moves. */
const ABOVE = "99999px 0px 0px 0px";

/**
 * Notes where the reports are shown, once that is on the page.
 *
 * @param {App} app
 * @param {HTMLElement} runways
 */
export function watchReports(app, runways) {
  section = runways;
  ends = new AbortController();
  const { signal } = ends;
  const leaves = new IntersectionObserver(
    // The newest: a slow device tells of several at once.
    (all) => !all.at(-1)?.isIntersecting && show(app),
    { rootMargin: ABOVE },
  );
  leaves.observe(runways);
  // It tells of each change from one frame to the next: where the runways come
  // and go between two of a slow device, of none. Anew, it tells of the next
  // frame whatever that has.
  lookAgain = () => {
    leaves.unobserve(runways);
    leaves.observe(runways);
  };
  signal.addEventListener("abort", () => leaves.disconnect());
  // Of a sheet, which was over all of it.
  document.addEventListener("close", () => show(app), {
    capture: true,
    signal,
  });
}

/**
 * Counts what came as the page goes: that moves nothing any more.
 *
 * @param {App} app
 */
export function leaveReports(app) {
  count(app);
  ends.abort();
  lookAgain = () => {};
  section = null;
  hasLine = false;
}

/** Whether a change of the runways' part would move what is in sight. */
const isSeen = () =>
  !document.hidden &&
  ((section?.getBoundingClientRect().top ?? Infinity) < window.innerHeight ||
    document.querySelector("dialog[open]") !== null);

/**
 * Asks for what a flight lacks, as it is drawn: nothing that is on its way, or
 * waits to be shown.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 */
export function askReports(app, flight, plan) {
  const now = Date.now();
  if (now < restsUntil || !isWanted(app, flight.id, now)) {
    return;
  }
  for (const ask of plan.asks) {
    const isNewer = isShown(plan, ask);
    const waits = held.find((one) => one.ask.url === ask.url);
    // Where each airfield has one, it is only whether a nearer station has.
    hasLine ||= !isNewer && plan.fields.some((field) => !field[ask.kind]);
    if (!coming.has(ask.url) && (!waits || now - waits.got > REST)) {
      void get(app, ask, isNewer);
    }
  }
}

/**
 * Whether the page may ask for them at all: with a forecast that comes by
 * itself at any time, else as a part of the tap for that.
 *
 * @param {App} app
 * @param {string} flight Flight.id
 * @param {number} now
 */
function isWanted(app, flight, now) {
  const winds = windsOf(app, flight);
  return (
    winds !== null &&
    !document.hidden &&
    navigator.onLine &&
    ((isAlways() === true && !app.state.example) || now - winds.got < REST)
  );
}

/**
 * Whether an older one of the same is on the page.
 *
 * @param {Plan} plan
 * @param {ReportAsk} ask
 */
const isShown = ({ fields }, { kind, station }) =>
  fields.some((field) => field[kind]?.station === station);

/**
 * @param {App} app
 * @param {ReportAsk} ask
 * @param {boolean} isNewer see isShown
 */
async function get(app, ask, isNewer) {
  coming.add(ask.url);
  try {
    const answer = await answerOf(ask.url, new AbortController(), {
      patience: PATIENCE,
      // Its answers are where they are asked for.
      redirect: "error",
    });
    const what = whatOf(answer, ask);
    const came = { ask, answer, got: Date.now() };
    if (what === "wrong") {
      rest();
    } else if (what === "none" && !isNewer) {
      // It changes nothing to be seen, and the next station may have one.
      app.readReport(came.ask, came.answer, came.got);
    } else {
      held = [...held.filter((one) => one.ask.url !== ask.url), came];
    }
  } catch {
    rest();
  } finally {
    coming.delete(ask.url);
  }
  const { page, list, flight: id } = app.state;
  const flight = page === "plan" ? flightOf(list, id) : null;
  if (!flight || !section) {
    count(app);
    return;
  }
  askReports(app, flight, planOf(app, flight, null));
  if (coming.size === 0) {
    show(app);
    if (held.length > 0) {
      lookAgain();
    }
  }
}

/** Has nothing be asked for: what is wrong once is so for all of them. */
function rest() {
  restsUntil = Date.now() + REST;
}

/**
 * What an answer is, before the Go part reads it: "none" also for a station
 * whose list is empty.
 *
 * @param {Answer} answer
 * @param {ReportAsk} ask
 * @returns {"some" | "none" | "wrong"}
 */
function whatOf({ status, bytes }, { station }) {
  if (status !== 200) {
    return status === 404 ? "none" : "wrong";
  }
  if (bytes.length > LARGEST) {
    return "wrong";
  }
  try {
    const all = JSON.parse(new TextDecoder().decode(bytes));
    if (Array.isArray(all) && all.length === 0) {
      return "none";
    }
    return all[0].station === station ? "some" : "wrong";
  } catch {
    return "wrong";
  }
}

/**
 * Has the Go part read what came, for the next plan.
 *
 * @param {App} app
 */
function count(app) {
  const all = held;
  held = [];
  for (const { ask, answer, got } of all) {
    try {
      app.readReport(ask, answer, got);
    } catch (error) {
      if (!(error instanceof CallError)) {
        throw error;
      }
      rest();
    }
  }
}

/**
 * Draws the page with what came, or, while that is in sight, only the line
 * that says that it is here.
 *
 * @param {App} app
 * @param {boolean} [isTapped]
 */
function show(app, isTapped = false) {
  unpressed(() => {
    const isFree = isTapped || !isSeen();
    if (section === null || (!hasLine && (held.length === 0 || !isFree))) {
      return;
    }
    if (isFree) {
      count(app);
      // The draw has it again where more is asked for.
      hasLine = false;
    }
    app.draw();
    if (isTapped) {
      // Its link is gone, and they are what it was for.
      const [first] = /** @type {NodeListOf<HTMLElement>} */ (
        document.querySelectorAll(".reports summary")
      );
      first?.focus({ preventScroll: true });
    }
  });
}

/**
 * The line above the airfields, while none of what was asked for is shown: it
 * has its place from the draw on that asks, and as long as it is in sight.
 *
 * @param {App} app
 * @param {Plan} plan
 * @returns {Child}
 */
export function reportsLine(app, { fields }) {
  if (!hasLine) {
    return null;
  }
  const isAny = fields.some(({ metar, taf }) => metar ?? taf);
  return h(
    "p",
    { class: "reporting" },
    coming.size > 0
      ? "Getting METAR and TAF"
      : held.length > 0
        ? goes("reports", "Show METAR and TAF", () => {
            settleTaps();
            show(app, true);
          })
        : `No ${isAny ? "other " : ""}METAR or TAF came`,
  );
}
