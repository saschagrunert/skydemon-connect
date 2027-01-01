/**
 * The flights the browser keeps, as last.js has them written: what the page
 * knows of them, and each change of them in its turn.
 */

/** @import { Asked } from "./store.js" */
/** @import { LastFlight } from "./types.d.ts" */

import { isSameCraft } from "./carry.js";
import { fitting, isLast, sizeOf } from "./lastwords.js";
import { after } from "./pace.js";
import {
  changeFlights,
  countFlights,
  flightsCounted,
  flightsKept,
  idsInTab,
  isByLink,
  keepInTab,
} from "./store.js";

/** How long the browser may take to say what it has, ms: Safari may hang. */
const PATIENCE = 3000;

/** And to give one whole, ms: a hang mustn't hold up what the pilot opens. */
const PATIENCE_WHOLE = 10_000;

/** Those kept, without their files' contents, null until they are read. */
let all = /** @type {LastFlight[] | null} */ (null);
/** Whether this browser keeps them: false once it refused. */
let keeps = true;
/** Done once all is written that was to be, one after the other. */
let turn = /** @type {Promise<unknown>} */ (Promise.resolve());

let haveRead = () => {};
/** Done once those kept are known. */
export const readOnce = /** @type {Promise<void>} */ (
  new Promise((resolve) => {
    haveRead = resolve;
  })
);

/** Those kept, the one used last first, null for not known yet. */
export const keptLast = () => all;

/**
 * Whether the browser keeps the flights that are open, as far as the page
 * knows: not in the tab of a link.
 */
export const keepsFlights = () => keeps && !isByLink();

/**
 * How many are kept, null for not known yet: expected says how many there
 * were.
 */
export const lastCount = () => all?.length ?? null;
export const expected = () => flightsCounted();

/** Whether the start page has flights, or is about to. */
export const hasLast = () => (all ? all.length > 0 : expected() > 0);

/**
 * Reads those kept, also anew where another tab may have changed them. It
 * says whether the browser has any to do with them.
 */
export async function readLast() {
  await turn;
  const rows = await Promise.race([
    flightsKept(),
    after(PATIENCE).then(() => null),
  ]);
  if (rows) {
    know(rows.filter(isLast));
  }
  keeps = rows !== null;
  all ??= [];
  haveRead();
  return keeps;
}

/** Done once all changes so far are made. */
export const allWritten = () => turn;

/**
 * Notes whether the browser kept what it was given last: it says whether that
 * is another answer than before.
 *
 * @param {boolean} isKept
 */
export function nowKeeps(isKept) {
  const isOther = keeps !== isKept;
  keeps = isKept;
  return isOther;
}

/**
 * Notes that one isn't there any more.
 *
 * @param {string} id LastFlight.id
 */
export function missLast(id) {
  all = (all ?? []).filter((one) => one.id !== id);
}

/**
 * Notes those kept now, without the contents: the browser gives them in an
 * order of its own.
 *
 * @param {LastFlight[]} rows
 * @param {Asked} [asked]
 */
function know(rows, asked) {
  all = rows
    .map((one) => ({ ...one, files: one.files.map(lean) }))
    .sort((a, b) => b.used - a.used);
  countFlights(all.length, asked);
}

/** @param {LastFlight["files"][number]} file */
const lean = (file) => ({
  id: file.id,
  name: file.name,
  saved: file.saved,
  size: sizeOf(file),
});

/** How many of them are tried, one after the other, where there is no room. */
const FEWER = [undefined, undefined, 2, 1];
/** The same where all are to stay: twice, as Safari may refuse once. */
const ALL = [undefined, undefined];

/**
 * Changes those kept, in turn. Where there is no room for all, the oldest
 * go: not at the first refusal, as Safari loses its connection to them at
 * times. Nor do they, or any of another version of the page, as the pilot keeps
 * the tab of a link. It says whether that is done.
 *
 * @param {(before: LastFlight[]) => LastFlight[]} change
 * @param {Asked} [asked]
 */
export function changeLast(change, asked = false) {
  const isKeeping = typeof asked !== "boolean";
  const done = turn.then(async () => {
    for (const most of isKeeping ? ALL : FEWER) {
      const rows = await changeFlights(
        (before) => [
          ...fitting(change(before.filter(isLast)), most),
          ...(isKeeping ? before.filter((row) => !isLast(row)) : []),
        ],
        asked,
      );
      if (rows) {
        know(rows.filter(isLast), asked);
        return true;
      }
    }
    return false;
  });
  turn = done;
  return done;
}

/** @param {string} id LastFlight.id */
export const keptOf = (id) => all?.find((one) => one.id === id);

/**
 * One with its files' contents, null for one that isn't stored. The page
 * knows after it what is, as another tab may have forgotten others.
 *
 * @param {string} id LastFlight.id
 * @returns {Promise<LastFlight | null>}
 */
export async function wholeOf(id) {
  const rows = await Promise.race([
    turn.then(flightsKept),
    after(PATIENCE_WHOLE).then(() => null),
  ]);
  const whole = rows?.filter(isLast) ?? [];
  if (rows) {
    know(whole);
  }
  return whole.find((one) => one.id === id) ?? null;
}

/**
 * Whether one of those kept has an aircraft in its file.
 *
 * @param {{ name: string, registration: string }} craft
 */
export const isInLast = (craft) =>
  (all ?? []).some(({ flights }) =>
    flights.some(({ routes }) =>
      routes.some((route) => route.isWhole && isSameCraft(route, craft)),
    ),
  );

/** Under which the tab has closed, for after a reload. */
const CLOSED = "closed";
/** The files the pilot closed, by OpenFile.id, until they are open again. */
const closed = new Set(idsInTab(CLOSED));

/**
 * Notes files that the pilot closed: the browser's Back leads past them.
 *
 * @param {string[]} files OpenFile.id of each
 */
export function closedByPilot(files) {
  files.forEach((id) => closed.add(id));
  keepInTab(CLOSED, [...closed]);
}

/** @param {string[]} files OpenFile.id of each that is open */
export function openByNow(files) {
  if (files.filter((id) => closed.delete(id)).length > 0) {
    keepInTab(CLOSED, [...closed]);
  }
}

/**
 * The one kept that a flight is of, for the browser's Back, null for none
 * and for one the pilot closed.
 *
 * @param {string} flight Flight.id
 */
export const lastWith = (flight) =>
  (all ?? []).find(
    ({ files, flights }) =>
      flights.some(({ id }) => id === flight) &&
      !files.every(({ id }) => closed.has(id)),
  ) ?? null;
