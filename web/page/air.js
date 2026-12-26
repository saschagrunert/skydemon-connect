/**
 * The air the flights are counted in: still, or the wind that is forecast
 * for their departure. A tap alone asks Open-Meteo for one, with an address
 * the Go part has just made. A trip's flights get theirs together, and none
 * keeps one that isn't for all of it: no two airs are ever compared.
 */

/**
 * @import {
 *   Air,
 *   Flight,
 *   Plan,
 *   Problem,
 *   Winds,
 *   WindsRequest,
 * } from "../planner.d.ts"
 */
/** @import { App, FlightState, Notice } from "./types.d.ts" */
/** @import { FetchCode } from "./fetch.js" */

import { unpressed } from "./device.js";
import { FetchFailure, STOPPED, answerOf } from "./fetch.js";
import { flightOf, tripOf } from "./picks.js";
import { CallError } from "./planner.js";

const MINUTE = 60_000;

/** From when on a forecast is old, ms: the GFS model runs every 6 hours. */
const OLD = 6 * 60 * MINUTE;

/** How far ahead a departure is asked for, ms, as the Go part has it. */
export const REACH = 7 * 24 * 60 * MINUTE;

/** The way to a forecast, null while none is asked for. */
let asking =
  /** @type {{ flights: string[], stop: AbortController } | null} */ (null);

/**
 * Why the last request brought no wind:
 *
 * - "ahead": no forecast reaches the departure, and nothing was asked.
 * - "far": the flight is too long for one, nor was anything asked.
 *
 * @typedef {object} Failure
 * @property {Problem["code"] | FetchCode | "ahead" | "far"} code
 * @property {string} detail what else is known of it, "" for nothing
 * @property {number | null} departure what was asked for, null for as before
 */

/** What to tell of it, until it is read. */
let failed = /** @type {{ flights: string[], failure: Failure } | null} */ (
  null
);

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
 * Whether the wind of a flight is on its way.
 *
 * @param {string} flight Flight.id
 */
export const isAsking = (flight) => asking?.flights.includes(flight) === true;

/**
 * Why no wind came for a flight, null where nothing failed.
 *
 * @param {string} flight Flight.id
 */
export const failureOf = (flight) =>
  failed?.flights.includes(flight) ? failed.failure : null;

/** Once that is read. */
export function forgetFailure() {
  if (failed) {
    failed = null;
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
 * @param {App} app
 * @param {string} flight Flight.id
 */
const together = ({ state: { list } }, flight) => [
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
  return app.planner.ask("windsRequest", {
    flight: flight.id,
    departures,
    now: Date.now(),
  });
}

/**
 * The time of the route picked, where it isn't that of the flight's first
 * one, which the Go part takes: the page shows the picked one's.
 *
 * @param {App} app
 * @param {Flight} flight
 */
function pickedTime(app, flight) {
  const { route = flight.planned.route } = app.flightState(flight.id).picks;
  const { offBlocks } = flight.routes.find(({ id }) => id === route) ?? {};
  return offBlocks === flight.routes[0].offBlocks ? null : (offBlocks ?? null);
}

/**
 * Gets the wind, for a tap: without asking where a forecast is here that is
 * for all of the flights and not old. A new request stops the last.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {object} [how]
 * @param {number | null} [how.departure] another than so far
 * @param {boolean} [how.isNewest] whether to ask in any case
 * @returns {Promise<boolean>} whether it failed, so that failureOf says why
 */
export async function getWind(app, flight, how = {}) {
  const { departure = null, isNewest = false } = how;
  stopWind();
  failed = null;
  say();
  const isSame = isNewest && departure === null;
  const request = windsRequest(app, flight, departure, isSame);
  const { url, why, have, departures } = request;
  const flights = Object.keys(departures);
  if (why || url === null) {
    fail(app, flights, { code: why ?? "internal", detail: "", departure });
    return true;
  }
  const winds = have ? app.winds(have) : null;
  if (winds && !isNewest && !isOld(winds)) {
    count(app, winds, request, flight, departure);
    return false;
  }

  const stop = new AbortController();
  asking = { flights, stop };
  app.draw();
  try {
    // An address of the Go part's stands for one host alone.
    const answer = await answerOf(url, stop, { redirect: "error" });
    stop.signal.throwIfAborted();
    const read = await app.readWinds(url, answer);
    // The oldest forecast may be gone for it, also if this one isn't counted.
    checked = [];
    stop.signal.throwIfAborted();
    unpressed(() => {
      if (!stop.signal.aborted) {
        asking = null;
        count(app, read, request, flight, departure);
      }
    });
    return false;
  } catch (error) {
    if (stop.signal.aborted && stop.signal.reason === STOPPED) {
      return false;
    }
    const failure = { ...failureBy(error), departure };
    return new Promise((resolve) => {
      unpressed(() => {
        const isLast = asking?.stop === stop;
        if (isLast) {
          asking = null;
          fail(app, flights, failure);
        }
        resolve(isLast);
      });
    });
  }
}

/** Gives up the request that is on its way. */
export function stopWind() {
  asking?.stop.abort(STOPPED);
  asking = null;
}

/**
 * Counts a forecast's wind for all flights that were asked for together.
 *
 * @param {App} app
 * @param {Winds} winds
 * @param {WindsRequest} request
 * @param {Flight} flight the one shown
 * @param {number | null} departure what the pilot wanted for it
 */
function count(app, { id }, { departures }, flight, departure) {
  // It is for the flights as they were asked for: another route may have come
  // since, also while a press had this wait.
  checked = [];
  for (const [each, at] of Object.entries(departures)) {
    // Closed meanwhile: its state would be there again.
    if (flightOf(app.state.list, each)) {
      const did = app.flightState(each);
      did.air = { winds: id, departure: at };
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
  const { notice } = app.state;
  if (notice?.before !== undefined) {
    // It said that the figures are in still air.
    app.state.notice = notice.before;
  }
  say("Forecast wind counted", Object.keys(departures));
  app.draw();
}

/**
 * @param {App} app
 * @param {string[]} flights
 * @param {Failure} failure
 */
function fail(app, flights, failure) {
  failed = { flights, failure };
  say(failure.code === "ahead" ? "" : "No wind came", flights);
  app.draw();
}

/**
 * What went wrong, of an error on the way.
 *
 * @param {unknown} error
 * @returns {Omit<Failure, "departure">}
 */
function failureBy(error) {
  if (error instanceof FetchFailure) {
    return { code: error.code, detail: "" };
  }
  if (error instanceof CallError) {
    return { code: error.problem.code, detail: error.problem.detail };
  }
  return { code: "internal", detail: String(error) };
}

/**
 * Counts the wind for another departure, where a forecast is here that is
 * for all of it then, of whatever age: the sheet says that.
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
  stopWind();
  failed = null;
  count(app, winds, request, flight, departure);
  return true;
}

/**
 * Back to still air, for all flights that got the wind together. The
 * forecast stays, for the next tap.
 *
 * @param {App} app
 * @param {Flight} flight
 */
export function toStillAir(app, flight) {
  stopWind();
  say();
  for (const id of together(app, flight.id)) {
    Object.assign(app.flightState(id), { air: null, departure: null });
    uncovered.delete(id);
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
 * can't be compared. It has the notice for the flight shown.
 *
 * @param {App} app
 * @param {() => void} getAgain what its button does
 */
export function checkAir(app, getAgain) {
  const { planner, state } = app;
  const { list, flights, page, flight: shown } = state;
  if (asking && !asking.flights.some((id) => flightOf(list, id))) {
    stopWind();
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
  const lack = uncovered.get(shown);
  // What is said once files are opened would take the place of it.
  if (page === "plan" && lack && state.busy === "") {
    uncovered.delete(shown);
    state.notice = withLack(state.notice, lack, getAgain);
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
        ? "The wind doesn't cover all of this flight now."
        : "The forecast isn't here any more.") +
        " The figures are in still air.",
    ],
    more,
    ways: [...ways, { label: "Add wind", act: getAgain }],
    anew: anew && (() => withLack(anew(), lack, getAgain)),
  };
}
