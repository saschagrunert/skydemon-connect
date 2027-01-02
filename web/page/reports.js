/**
 * Asks metars.eu for the METARs and TAFs that a flight in its forecast lacks,
 * see Plan.asks: after the forecast, which doesn't wait for them, and without a
 * word of what goes wrong but in the one line below, as the page is whole
 * without them.
 *
 * What comes makes the runways' part higher and may change its figures, so it
 * isn't counted, nor shown, while that is in sight, but once it isn't, or at a
 * tap: until then all figures are the ones before, then all are the new ones.
 * What is of the way or the alternates nearby alone, see onway.js and nearby.js,
 * changes no figure and moves nothing, so it is shown as it comes.
 */

/** @import { AskedFor, Flight, Plan, ReportAsk } from "../planner.d.ts" */
/** @import { Answer } from "./fetch.js" */
/** @import { App } from "./types.d.ts" */
/** @import { Child } from "./dom.js" */

import { windsOf } from "./air.js";
import { isAlways } from "./always.js";
import { unpressed } from "./device.js";
import { h } from "./dom.js";
import { answerOf } from "./fetch.js";
import { settleTaps } from "./frame.js";
import { goes, link } from "./parts.js";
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

/**
 * What is asked for, by its address, and whether an older one of the same is on
 * the page, see isShown. An airfield may come to lack what was asked for
 * something else alone: it is the airfield's from then on.
 */
const coming =
  /** @type {Map<string, { ask: ReportAsk, isNewer: boolean }>} */ (new Map());
/** What came and isn't counted yet. */
let held = /** @type {Came[]} */ ([]);
/** Until when nothing is asked for each, after a failure. */
const restsUntil = { field: 0, way: 0, nearby: 0 };
/** Whether the line is there, see reportsLine. */
let hasLine = false;
/** For which flight the pilot tapped "Try again" last, and when. */
let tapped = { flight: "", at: 0 };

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

/**
 * Whether any is on its way.
 *
 * @param {AskedFor} what what for
 */
export const isAsking = (what) =>
  [...coming.values()].some(({ ask }) => ask.for === what);

/**
 * Whether those of the way were asked for, where none is on its way: else the
 * page didn't ask, as offline, and can't tell whether there are any.
 *
 * @param {Pick<Plan, "asks">} plan
 */
export const wayCame = ({ asks }) =>
  Date.now() < restsUntil.way || !asks.some((ask) => ask.for === "way");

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
  // Also of a page made anew, while others of those it asked for are on their
  // way still: the line then waits for these, see reportsLine and show.
  hasLine ||= isMissed(plan) && isAsking("field");
  if (!isWanted(app, flight.id, now)) {
    return;
  }
  for (const ask of plan.asks.filter((one) => now >= restsUntil[one.for])) {
    const isOfField = ask.for === "field";
    const isNewer = isOfField && isShown(plan, ask);
    const waits = held.find((one) => one.ask.url === ask.url);
    // Where each airfield has one, it is only whether a nearer station has.
    hasLine ||=
      isOfField && !isNewer && plan.fields.some((field) => !field[ask.kind]);
    if (coming.has(ask.url)) {
      if (isOfField) {
        coming.set(ask.url, { ask, isNewer });
      }
    } else if (!waits || now - waits.got > REST) {
      coming.set(ask.url, { ask, isNewer });
      void get(app, ask);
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
    ((isAlways() === true && !app.state.example) ||
      now - winds.got < REST ||
      (tapped.flight === flight && now - tapped.at < REST))
  );
}

/**
 * Asks once more for all that didn't come, at a tap.
 *
 * @param {App} app
 * @param {string} flight Flight.id
 */
function askAgain(app, flight) {
  settleTaps();
  if (navigator.onLine) {
    Object.assign(restsUntil, { field: 0, way: 0, nearby: 0 });
    tapped = { flight, at: Date.now() };
  }
  app.draw();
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
 * @param {ReportAsk} asked
 */
async function get(app, asked) {
  const { url } = asked;
  const now = () => coming.get(url) ?? { ask: asked, isNewer: false };
  /** @type {boolean} */
  let isOfField;
  try {
    const answer = await answerOf(url, new AbortController(), {
      patience: PATIENCE,
      // Its answers are where they are asked for.
      redirect: "error",
    });
    const { ask, isNewer } = now();
    isOfField = ask.for === "field";
    const what = whatOf(answer, ask);
    const came = { ask, answer, got: Date.now() };
    if (what === "wrong") {
      rest(ask);
    } else if (!isOfField || (what === "none" && !isNewer)) {
      // None changes nothing to be seen, and the next station may have one.
      app.readReport(came.ask, came.answer, came.got);
    } else {
      held = [...held.filter((one) => one.ask.url !== ask.url), came];
    }
  } catch {
    isOfField = now().ask.for === "field";
    rest(now().ask);
  } finally {
    coming.delete(url);
  }
  const { page, list, flight: id } = app.state;
  const flight = page === "plan" ? flightOf(list, id) : null;
  if (!flight || !section) {
    count(app);
    return;
  }
  askReports(app, flight, planOf(app, flight, null));
  if (asked.for !== "field") {
    showAll(app, asked.for);
  }
  if (isOfField && !isAsking("field")) {
    show(app);
    if (held.length > 0) {
      lookAgain();
    }
  }
}

/**
 * Draws the page once all there is for the way, or for the alternates nearby, is
 * here, or didn't come.
 *
 * @param {App} app
 * @param {AskedFor} what
 */
function showAll(app, what) {
  if (!isAsking(what)) {
    unpressed(() => section !== null && app.draw());
  }
}

/**
 * Has nothing be asked for: what is wrong once is so for all of them. But what
 * is wrong with one of the way, or of an alternate nearby, keeps only these from
 * theirs, as they are many at once and the airfields count more.
 *
 * @param {ReportAsk} ask the one that failed
 */
function rest(ask) {
  const until = Date.now() + REST;
  restsUntil[ask.for] = until;
  if (ask.for === "field") {
    restsUntil.way = until;
    restsUntil.nearby = until;
  }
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
      rest(ask);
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
 * Whether an airfield lacks a report since none came for a while: also where
 * that was for another flight, as nothing is asked for this one then.
 *
 * @param {Plan} plan
 */
const isMissed = ({ asks, fields }) =>
  Date.now() < restsUntil.field &&
  asks.some(
    (ask) => ask.for === "field" && fields.some((field) => !field[ask.kind]),
  );

/**
 * The line above the airfields, while none of what was asked for is shown: it
 * has its place from the draw on that asks, and as long as it is in sight, or
 * as nothing is asked for since none came.
 *
 * @param {App} app
 * @param {Plan} plan
 * @returns {Child}
 */
export function reportsLine(app, plan) {
  const { fields, flight } = plan;
  const isLate = isMissed(plan);
  if (!hasLine && !isLate) {
    return null;
  }
  const isAny = fields.some(({ metar, taf }) => metar ?? taf);
  return h(
    "p",
    { class: "reporting" },
    isAsking("field")
      ? "Getting METAR and TAF"
      : held.length > 0
        ? goes("reports", "Show METAR and TAF", () => {
            settleTaps();
            show(app, true);
          })
        : [
            `No ${isAny ? "other " : ""}METAR or TAF came`,
            isLate &&
              link("reports-again", "Try again", () => askAgain(app, flight)),
          ],
  );
}
