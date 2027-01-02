/**
 * The air the flights are counted in: still, or what is forecast for their
 * departure. Open-Meteo is asked for that at a tap, or as always.js has it,
 * with an address the Go part has just made. A trip's flights get theirs
 * together, and none keeps one that isn't for all of it: no two airs are
 * ever compared.
 */

/**
 * @import {
 *   Air,
 *   Flight,
 *   Problem,
 *   Winds,
 *   WindsRequest,
 * } from "../planner.d.ts"
 */
/** @import { App, FlightState, Notice } from "./types.d.ts" */
/** @import { Answer, FetchCode } from "./fetch.js" */

import { noteAdded } from "./always.js";
import { limit, spend } from "./budget.js";
import { unpressed } from "./device.js";
import { FetchFailure, STOPPED, answerOf } from "./fetch.js";
import { flightOf, tripOf } from "./picks.js";
import { after } from "./pace.js";
import { CallError } from "./planner.js";
import { newerAir } from "./sincewords.js";

const MINUTE = 60_000;

/**
 * How long a forecast may take that the rest does without, ms, once that is here:
 * the airfields' own, and for "Where to?" that on the ways there.
 */
export const BESIDE_PATIENCE = 5000;

/** From when on a forecast is old, ms: the GFS model runs every 6 hours. */
export const OLD = 6 * 60 * MINUTE;

/** How far ahead a departure is asked for, ms, as the Go part has it. */
export const REACH = 7 * 24 * 60 * MINUTE;

/**
 * The way to a forecast, null while none is asked for. byItself is whether
 * the page asks for it, not a tap, isSent whether it does by now, and since
 * when it was wanted, by the page's clock.
 *
 * @type {{
 *   flights: string[],
 *   stop: AbortController,
 *   byItself: boolean,
 *   isSent: boolean,
 *   since: number,
 * } | null}
 */
let asking = null;

/**
 * Another request takes the place of one that is on its way, or none does as
 * nobody wants it any more. The pilot didn't stop it.
 */
export const REPLACED = Symbol("replaced");

/**
 * Why no forecast came:
 *
 * - "ahead": none reaches the departure, and nothing was asked.
 * - "far": the flight is too long for one, nor was anything asked.
 * - "often": the page has asked for many by itself, see budget.js.
 *
 * @typedef {object} Failure
 * @property {Problem["code"] | FetchCode | "ahead" | "far" | "often"} code
 * @property {string} detail what else is known of it, "" for nothing
 * @property {number | null} departure what was asked for, null for as before
 */

/** What to tell of it, by Flight.id, until one came. */
const failures = /** @type {Map<string, Failure>} */ (new Map());

/** The flights whose wind went, which their page says once it is shown. */
const uncovered = /** @type {Map<string, "gone" | "less">} */ (new Map());

/** The list and the forecast all winds were checked with last, see checkAir. */
let checked = /** @type {unknown[]} */ ([]);

/** What a screen reader is told as it happens, and of which flights. */
let status = /** @type {{ flights: string[], words: string }} */ ({
  flights: [],
  words: "",
});

/**
 * What became of the wind of a flight, "" for nothing new.
 *
 * @param {string} flight Flight.id
 */
export const windStatus = (flight) =>
  status.flights.includes(flight) ? status.words : "";

/**
 * @param {string} [words]
 * @param {string[]} [flights] Flight.id
 */
function say(words = "", flights = []) {
  status = { flights, words };
}

/**
 * Whether the forecast of a flight is on its way.
 *
 * @param {string} flight Flight.id
 */
export const isAsking = (flight) => asking?.flights.includes(flight) === true;

/** What is on its way, see asking. */
export const onItsWay = () => asking;

/** Whether the page began to ask by itself within the last second. */
export const hasJustBegun = () =>
  asking?.byItself === true && performance.now() - asking.since < 1000;

/**
 * Why no forecast came for a flight, null where nothing failed.
 *
 * @param {string} flight Flight.id
 */
export const failureOf = (flight) => failures.get(flight) ?? null;

/**
 * Notes why none came, for all flights asked for together.
 *
 * @param {string[]} flights Flight.id
 * @param {Failure} failure
 */
export function fail(flights, failure) {
  for (const flight of flights) {
    failures.set(flight, failure);
  }
  say(failure.code === "ahead" ? "" : "No forecast came", flights);
}

/**
 * Once it is read. One that left the flight in still air is told as long as
 * that is so.
 *
 * @param {App} app
 * @param {string} flight Flight.id
 */
export function forgetFailure(app, flight) {
  if (failures.has(flight) && app.flightState(flight).air) {
    failures.delete(flight);
    say();
  }
}

/**
 * The forecast a flight is counted in, null in still air.
 *
 * @param {App} app
 * @param {string} flight Flight.id
 * @returns {Winds | null}
 */
export function windsOf(app, flight) {
  const { air } = app.flightState(flight);
  return air && app.winds(air.winds);
}

/** @param {Winds} winds */
export const isOld = ({ got }) => Date.now() - got >= OLD;

/**
 * The first time a flight can leave now, as the Go part has it: in a quarter
 * of an hour, on five minutes.
 *
 * @param {number} now
 */
export const soonest = (now) =>
  Math.ceil((now + 15 * MINUTE) / (5 * MINUTE)) * 5 * MINUTE;

/**
 * The first time to offer for a flight without a wind: now, but for a later
 * one of a trip when that leaves by itself, after the ones before it.
 *
 * @param {App} app
 * @param {Flight} flight
 */
export function firstTime(app, flight) {
  const from = soonest(Date.now());
  const [id] = together(app, flight.id);
  const first = flightOf(app.state.list, id);
  if (!first || id === flight.id) {
    return from;
  }
  const leaves = app.flightState(id).departure ?? from;
  return windsRequest(app, first, leaves).departures[flight.id] ?? from;
}

/**
 * The flights of a trip, or one alone, that don't leave when the pilot has
 * picked, as that doesn't follow the one before any more: it counts again
 * once it does.
 *
 * @param {App} app
 * @param {Flight} flight
 * @returns {{ flight: Flight, picked: number, leaves: number }[]}
 */
export const setAside = (app, flight) =>
  together(app, flight.id).flatMap((id) => {
    const { air, departure: picked } = app.flightState(id);
    const other = flightOf(app.state.list, id);
    return other && air && picked !== null && isWaiting(picked, air)
      ? [{ flight: other, picked, leaves: air.departure }]
      : [];
  });

/**
 * Whether a departure the pilot has picked can still count, and doesn't.
 *
 * @param {number} picked
 * @param {Air} air
 */
const isWaiting = (picked, air) =>
  picked !== air.departure && picked >= Date.now();

/**
 * The flights whose wind is one's: those of its trip, or itself alone.
 *
 * @param {Pick<App, "state">} app
 * @param {string} flight Flight.id
 */
export const together = ({ state: { list } }, flight) => [
  ...new Set(tripOf(list, flight)?.flights ?? [flight]),
];

/**
 * What to ask for, by the Go part. Nothing is sent.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {number | null} [departure] another than so far
 * @param {boolean} [isSame] whether all leave as they are counted, also where
 *   another route was picked since
 * @returns {WindsRequest}
 */
export function windsRequest(app, flight, departure = null, isSame = false) {
  if (!app.planner) {
    throw new Error("no planner yet");
  }
  return app.planner.ask("windsRequest", {
    flight: flight.id,
    departures: ownTimes(app, flight, departure, isSame),
    now: Date.now(),
  });
}

/**
 * When the flights that leave together do so by the pilot, by Flight.id, as
 * WindsRequestArg.departures has it.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {number | null} [departure] as windsRequest's
 * @param {boolean} [isSame] as windsRequest's
 */
export function ownTimes(app, flight, departure = null, isSame = false) {
  const { list } = app.state;
  /** @type {Record<string, number>} */
  const departures = {};
  for (const id of together(app, flight.id)) {
    const at = flightOf(list, id);
    const did = app.flightState(id);
    const own =
      (id === flight.id ? departure : null) ??
      (isSame && did.air ? did.air.departure : null) ??
      did.departure ??
      (at && pickedTime(app, at));
    if (own !== null) {
      departures[id] = own;
    }
  }
  return departures;
}

/**
 * The time of the route picked, where it isn't that of the flight's first
 * one, which the Go part takes: the page shows the picked one's.
 *
 * @param {App} app
 * @param {Flight} flight
 */
export function pickedTime(app, flight) {
  const { route = flight.planned.route } = app.flightState(flight.id).picks;
  const { offBlocks } = flight.routes.find(({ id }) => id === route) ?? {};
  return offBlocks === flight.routes[0].offBlocks ? null : (offBlocks ?? null);
}

/**
 * How to get a forecast.
 *
 * @typedef {object} How
 * @property {number | null} [departure] another than so far
 * @property {boolean} [isNewest] whether to ask in any case
 * @property {boolean} [isSame] whether all leave as they are counted, see
 *   windsRequest: as for the newest one, unless said
 * @property {ByItself} [byItself] only of what the page asks by itself
 * @property {boolean} [isOnce] whether the tap isn't to have each later flight
 *   get its own, see always.js
 */

/**
 * How the page asks by itself.
 *
 * @typedef {object} ByItself
 * @property {(urls: string[]) => number} pause how long to wait before asking,
 *   ms, Infinity for not at all
 * @property {() => boolean} isWanted whether it is still to be asked then
 */

/**
 * What became of it: "lost" where the page was left before the answer came,
 * which stops it on a tablet, or before it was asked.
 *
 * @typedef {"came" | "failed" | "stopped" | "replaced" | "lost"} Outcome
 */

/**
 * Gets the forecast for a tap.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {How} [how]
 * @returns {Promise<boolean>} whether it failed, so that failureOf says why
 */
export async function getWind(app, flight, how) {
  const { outcome } = seek(app, flight, how);
  app.draw();
  return (await outcome) === "failed";
}

/**
 * Gets the forecast, without asking where one is here that is for all of the
 * flights and their airfields, and not old. A new request stops the last. What
 * it can say at once is in the state when it returns, and isn't drawn.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {How} [how]
 * @returns {{ flights: string[], outcome: Outcome | Promise<Outcome> }} for
 *   which flights, by Flight.id
 */
export function seek(app, flight, how = {}) {
  const { departure = null, isNewest = false } = how;
  const { isSame = isNewest && departure === null } = how;
  stopWind(REPLACED);
  const request = windsRequest(app, flight, departure, isSame);
  const { url, why, departures } = request;
  const flights = Object.keys(departures);
  for (const id of flights) {
    failures.delete(id);
  }
  say();
  if (why || url === null) {
    fail(flights, { code: why ?? "internal", detail: "", departure });
    return { flights, outcome: "failed" };
  }
  const winds = isNewest ? null : freshFor(app, request);
  if (winds) {
    if (!how.byItself && !how.isOnce) {
      noteAdded(app.state.example);
    }
    count(app, winds, request, flight, departure);
    return { flights, outcome: "came" };
  }
  return { flights, outcome: ask(app, flight, request, url, how) };
}

/**
 * The forecast that is here for all that is asked for, and not old, null for
 * none.
 *
 * @param {App} app
 * @param {WindsRequest} request
 * @param {boolean} [mayLack] whether one without the own air of some of the
 *   airfields does, where that can't be asked for
 */
function freshFor(app, { have, lacks }, mayLack = false) {
  const winds = have && (mayLack || !lacks) ? app.winds(have) : null;
  return winds && !isOld(winds) ? winds : null;
}

/**
 * Counts the forecast that is here for a flight, if there is one that is for
 * all it needs and not old. It says whether it does, and draws nothing.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {boolean} mayLack see freshFor
 */
export function countHere(app, flight, mayLack) {
  const request = windsRequest(app, flight);
  const winds = freshFor(app, request, mayLack);
  if (!winds) {
    return false;
  }
  count(app, winds, request, flight, null);
  return true;
}

/**
 * Asks Open-Meteo, and counts what comes, or else what is here without the own
 * air of some of the airfields.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {WindsRequest} request
 * @param {string} url its address
 * @param {How} how
 * @returns {Promise<Outcome>}
 */
async function ask(app, flight, request, url, how) {
  const { departure = null, isNewest = false, byItself, isOnce } = how;
  const flights = Object.keys(request.departures);
  const stop = new AbortController();
  const { signal } = stop;
  const { fieldsUrl } = request;
  // The start page may be open by the time it comes.
  const { example } = app.state;
  const mine = {
    ...{ flights, stop, byItself: Boolean(byItself), isSent: !byItself },
    since: performance.now(),
  };
  asking = mine;
  const wasLeft = watchLeaving();
  try {
    if (byItself) {
      await waited(
        byItself.pause(fieldsUrl ? [url, fieldsUrl] : [url]),
        signal,
      );
      if (!byItself.isWanted()) {
        asking = null;
        return "lost";
      }
    }
    mine.isSent = true;
    spend(url);
    // An address of the Go part's stands for one host alone.
    const answer = await answerOf(url, stop, { redirect: "error" });
    signal.throwIfAborted();
    // One after the other: without the first the second is of no use.
    const fields =
      answer.status === 200 && fieldsUrl
        ? await answerBeside(fieldsUrl, signal, BESIDE_PATIENCE)
        : null;
    signal.throwIfAborted();
    const read = await app.readWinds(url, answer, fields);
    // The oldest forecast may be gone for it, also if this one isn't counted.
    checked = [];
    signal.throwIfAborted();
    unpressed(() => {
      if (!signal.aborted) {
        asking = null;
        if (!byItself && !isOnce) {
          noteAdded(example);
        }
        count(app, read, request, flight, departure);
        app.draw();
      }
    });
    return "came";
  } catch (error) {
    if (signal.aborted && signal.reason === STOPPED) {
      return "stopped";
    }
    if (signal.aborted && signal.reason === REPLACED) {
      return "replaced";
    }
    const failure = { ...failureBy(error), departure };
    if (failure.code === "wind-limit") {
      limit(failure.detail);
    }
    const isLost = mine.byItself && wasLeft() && error instanceof FetchFailure;
    return new Promise((resolve) => {
      unpressed(() => {
        if (asking !== mine) {
          resolve("replaced");
          return;
        }
        asking = null;
        const here = isNewest ? null : freshFor(app, request, true);
        resolve(
          isLost ? "lost" : doWithout(app, flight, request, failure, here),
        );
      });
    });
  } finally {
    wasLeft();
  }
}

/**
 * Counts the forecast that is here where none came, or notes why none did.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {WindsRequest} request
 * @param {Failure} failure
 * @param {Winds | null} here
 * @returns {Outcome}
 */
function doWithout(app, flight, request, failure, here) {
  if (here) {
    count(app, here, request, flight, failure.departure);
  } else {
    fail(Object.keys(request.departures), failure);
  }
  app.draw();
  return here ? "came" : "failed";
}

/**
 * Asks for a forecast that the other one does without: null where it doesn't come.
 *
 * @param {string} url
 * @param {AbortSignal} signal
 * @param {number} [patience] as answerOf's
 * @returns {Promise<{ url: string, answer: Answer } | null>}
 */
export async function answerBeside(url, signal, patience) {
  const stop = new AbortController();
  const stopToo = () => stop.abort(signal.reason);
  signal.addEventListener("abort", stopToo);
  try {
    spend(url);
    const answer = await answerOf(url, stop, { patience, redirect: "error" });
    if (answer.status === 429) {
      limit(new TextDecoder().decode(answer.bytes));
    }
    return { url, answer };
  } catch {
    return null;
  } finally {
    signal.removeEventListener("abort", stopToo);
  }
}

/**
 * Waits before the page asks by itself, but no longer than that may go on.
 *
 * @param {number} ms Infinity for not at all, as it has asked for enough
 * @param {AbortSignal} signal
 */
async function waited(ms, signal) {
  if (ms === Infinity) {
    throw new TooOften();
  }
  await Promise.race([
    after(ms),
    new Promise((resolve) => signal.addEventListener("abort", resolve)),
  ]);
  signal.throwIfAborted();
}

/** The page has asked for many by itself, see budget.js. */
class TooOften extends Error {}

/**
 * Watches whether the page is left, until the returned is asked, which says
 * so: a tablet stops its requests then.
 */
function watchLeaving() {
  let isLeft = document.hidden;
  const look = () => {
    isLeft ||= document.hidden;
  };
  document.addEventListener("visibilitychange", look);
  return () => {
    document.removeEventListener("visibilitychange", look);
    return isLeft;
  };
}

/**
 * Gives up the request that is on its way.
 *
 * @param {symbol} [why]
 */
export function stopWind(why = STOPPED) {
  asking?.stop.abort(why);
  asking = null;
}

/**
 * The same for the pilot: a flight that has no forecast then gets none by
 * itself either.
 *
 * @param {App} app
 * @param {Flight} flight
 */
export function giveUp(app, { id }) {
  const did = app.flightState(id);
  did.isStill = !did.air;
  if (isAsking(id)) {
    stopWind();
  }
}

/**
 * Counts a forecast for all flights that were asked for together.
 *
 * @param {App} app
 * @param {Pick<Winds, "id">} winds
 * @param {Pick<WindsRequest, "departures">} request
 * @param {Flight} flight the one shown
 * @param {number | null} departure what the pilot wanted for it
 */
function count(app, { id }, { departures }, flight, departure) {
  // It is for the flights as they were asked for: another route may have come
  // since, also while a press had this wait.
  checked = [];
  for (const [each, at] of Object.entries(departures)) {
    failures.delete(each);
    // Closed meanwhile: its state would be there again.
    if (flightOf(app.state.list, each)) {
      const did = app.flightState(each);
      const air = { winds: id, departure: at };
      newerAir(did, air);
      did.air = air;
      did.isStill = false;
      if (each === flight.id && departure !== null) {
        did.departure = at;
      } else if (
        did.departure !== at &&
        !isWaiting(did.departure ?? 0, did.air)
      ) {
        // It is past. One that isn't in the order flown stays, see setAside.
        did.departure = null;
      }
      uncovered.delete(each);
    }
  }
  leaveBehind(app, flight.id, departures);
  const { notice } = app.state;
  if (notice?.before !== undefined) {
    // It said that the figures are in still air.
    app.state.notice = notice.before;
  }
  say("Forecast counted", Object.keys(departures));
}

/**
 * Puts the flights of a trip that a forecast was too short for back to still
 * air where they would now leave out of the order flown, on another day's
 * wind.
 *
 * @param {App} app
 * @param {string} flight Flight.id of one it is for
 * @param {Record<string, number>} departures of all it is for
 */
function leaveBehind(app, flight, departures) {
  const trip = together(app, flight);
  for (const [i, id] of trip.entries()) {
    const did = app.flightState(id);
    if (did.air && !(id in departures)) {
      const isLater = i > trip.indexOf(flight);
      if (isLater !== did.air.departure > departures[flight]) {
        withoutAir(did, id, "less");
      }
    }
  }
}

/**
 * What went wrong, of an error on the way.
 *
 * @param {unknown} error
 * @returns {Omit<Failure, "departure">}
 */
export function failureBy(error) {
  if (error instanceof FetchFailure) {
    return { code: error.code, detail: "" };
  }
  if (error instanceof CallError) {
    return { code: error.problem.code, detail: error.problem.detail };
  }
  if (error instanceof TooOften) {
    return { code: "often", detail: "" };
  }
  return { code: "internal", detail: String(error) };
}

/**
 * Counts the wind for another departure, where a forecast is here that is
 * for all of it then, of whatever age: the sheet says that. It draws nothing.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {number} departure
 * @returns {boolean} false where it has to be asked for
 */
export function changeDeparture(app, flight, departure) {
  const request = windsRequest(app, flight, departure);
  const winds = request.have ? app.winds(request.have) : null;
  if (!winds) {
    return false;
  }
  stopWind(REPLACED);
  count(app, winds, request, flight, departure);
  return true;
}

/**
 * Counts the same forecast for other departures, for which it is there.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Record<string, number>} departures of all that leave together, by
 *   Flight.id, as Hours.departures has them
 */
export function countAt(app, flight, departures) {
  const { air } = app.flightState(flight.id);
  if (air) {
    stopWind(REPLACED);
    const departure = departures[flight.id];
    count(app, { id: air.winds }, { departures }, flight, departure);
  }
}

/**
 * Back to still air, for all flights that got the wind together. The
 * forecast stays, for the next tap: by itself it isn't added again.
 *
 * @param {App} app
 * @param {Flight} flight
 */
export function toStillAir(app, flight) {
  if (isAsking(flight.id)) {
    stopWind();
  }
  say();
  for (const id of together(app, flight.id)) {
    Object.assign(app.flightState(id), {
      ...{ air: null, departure: null, isStill: true },
    });
    uncovered.delete(id);
    failures.delete(id);
  }
  app.draw();
}

/**
 * Counts the wind of flights for the time their route leaves now, see
 * FlightState.isMoved, where a forecast is here for that, else puts them back
 * to still air.
 *
 * @param {App} app
 * @param {Flight} flight
 */
function follow(app, flight) {
  const { flights } = app.state;
  const { have, departures } = windsRequest(app, flight);
  for (const id of together(app, flight.id)) {
    const did = flights[id];
    if (did?.air && have && id in departures) {
      did.air = { winds: have, departure: departures[id] };
    } else if (did?.air) {
      withoutAir(did, id, "less");
    }
  }
}

/**
 * @param {FlightState} did
 * @param {string} flight Flight.id
 * @param {"gone" | "less"} lack
 */
function withoutAir(did, flight, lack) {
  did.air = null;
  uncovered.set(flight, lack);
  if (status.flights.includes(flight)) {
    say();
  }
}

/**
 * Puts all flights back to still air whose wind isn't for all of them any
 * more, as with a route opened later: with what flew with them, as two airs
 * can't be compared.
 *
 * @param {App} app
 */
export function checkAir(app) {
  const { planner, state } = app;
  const { list, flights } = state;
  if (asking && !asking.flights.some((id) => flightOf(list, id))) {
    stopWind(REPLACED);
  }
  if (planner && checked[0] !== list) {
    checked = [list];
    for (const flight of list.flights) {
      const did = flights[flight.id];
      if (did?.isMoved && did.air && did.departure !== did.air.departure) {
        follow(app, flight);
      }
      delete did?.isMoved;
    }
    for (const { id } of list.flights) {
      const air = flights[id]?.air;
      const lack = air && lackOf(app, id, air);
      if (lack) {
        for (const each of together(app, id)) {
          if (flights[each]?.air) {
            withoutAir(flights[each], each, lack);
          }
        }
      }
    }
  }
}

/**
 * Has a notice say so of the flight shown, unless it is getting another one
 * by itself.
 *
 * @param {App} app
 * @param {boolean} isComing
 * @param {() => void} getAgain what its button does
 */
export function tellLack({ state }, isComing, getAgain) {
  const { page, flight: shown } = state;
  const lack = uncovered.get(shown);
  // What is said once files are opened would take the place of it.
  if (page === "plan" && lack && state.busy === "") {
    uncovered.delete(shown);
    if (!isComing) {
      state.notice = withLack(state.notice, lack, getAgain);
    }
  }
}

/**
 * What a wind lacks for a flight: "gone" for a forecast that isn't here any
 * more, "less" for one that isn't for all of the flight, "" for nothing.
 *
 * @param {App} app
 * @param {string} flight Flight.id
 * @param {Air} air
 */
function lackOf(app, flight, air) {
  if (!app.winds(air.winds)) {
    return "gone";
  }
  try {
    const { picks } = app.flightState(flight);
    const now = Date.now();
    app.planner?.ask("plan", {
      flight,
      picks,
      fields: null,
      goingOnKg: null,
      air,
      now,
    });
  } catch (error) {
    if (error instanceof CallError && error.problem.code === "wind-gone") {
      return "less";
    }
    throw error;
  }
  return "";
}

/**
 * What to say of it, with what the page says already, e.g. of the file that
 * was opened.
 *
 * @param {Notice | null} notice
 * @param {"gone" | "less"} lack
 * @param {() => void} getAgain
 * @returns {Notice}
 */
function withLack(notice, lack, getAgain) {
  const { lines = [], more = "", ways = [] } = notice ?? {};
  const anew = notice?.anew;
  return {
    before: notice,
    isFine: notice ? notice.isFine : true,
    lines: [
      ...lines,
      (lack === "less"
        ? "The forecast doesn't cover all of this flight now."
        : "The forecast isn't here any more.") +
        " The figures are in still air.",
    ],
    more,
    ways: [...ways, { label: "Add forecast", act: getAgain }],
    anew: anew && (() => withLack(anew(), lack, getAgain)),
  };
}
