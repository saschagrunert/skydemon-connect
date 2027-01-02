/**
 * Adds the forecast to the flight shown by itself, where the pilot has that
 * so, see always.js: one that has none, or only for a part of its trip, and
 * one whose forecast is old as the page is looked at, still or again. For the
 * same flights at the same time it asks once in 6 hours at most, whatever came
 * of it, never while nobody looks, and never for the example, nor for a flight
 * the pilot put back to still air.
 */

/** @import { Flight } from "../planner.d.ts" */
/** @import { App } from "./types.d.ts" */

import {
  OLD,
  REPLACED,
  countHere,
  fail,
  failureOf,
  isAsking,
  isOld,
  onItsWay,
  pickedTime,
  seek,
  stopWind,
  together,
  windsOf,
  windsRequest,
} from "./air.js";
import { isAlways } from "./always.js";
import { isLimited, waitFor } from "./budget.js";
import { flightOf } from "./picks.js";

/** How long a flight is shown before it is asked for, ms: not each one that
 * is only passed by. */
const PASSED = 300;
/** The same of a departure, which may be the next in a list of days. */
const PICKED = 1000;

/**
 * How long after its departure a flight may be on its way still, ms: about as
 * long as a small aircraft's fuel lasts.
 */
const FLOWN = 6 * 60 * 60_000;

const HOUR = 60 * 60_000;

/** At least as long the page stands between two looks at the clock, ms. */
const LEAST = 1000;

/**
 * How long until the flight shown has an older forecast to tell of, or leaves,
 * or is over, ms: null where the clock alone changes nothing.
 *
 * @param {App} app
 */
export function agesIn(app) {
  const { page, flight } = app.state;
  const air = page === "plan" ? app.state.flights[flight]?.air : null;
  const winds = air && app.winds(air.winds);
  if (!winds) {
    return null;
  }
  const now = Date.now();
  // Old it says so by the hour, see shortAge.
  const hours = Math.floor((now - winds.got) / HOUR) + 1;
  const older = winds.got + Math.max(OLD, hours * HOUR);
  const next = [older, air.departure, air.departure + FLOWN].filter(
    (at) => at > now,
  );
  return Math.max(LEAST, Math.min(...next) - now);
}

/** When it was asked for flights last, by signatureOf. */
const tried = /** @type {Map<string, { at: number }>} */ (new Map());

/** The flight shown while it waits for the answer for another one. */
let waits = "";

/**
 * Whether the forecast of a flight is on its way, or will be next.
 *
 * @param {string} flight Flight.id
 */
export const isComing = (flight) => isAsking(flight) || waits === flight;

/**
 * Adds what the flight shown lacks. It changes the state alone, before that is
 * drawn: what is here already is in the first figures there are.
 *
 * @param {App} app
 * @returns {boolean} whether nothing is to be said of what it lacks
 */
export function addByItself(app) {
  const { page, list, flight: id, busy } = app.state;
  const flight = flightOf(list, id);
  waits = "";
  if (isAlways() !== true && onItsWay()?.byItself) {
    // Turned off meanwhile: on again it may ask for that.
    stopWind(REPLACED);
  }
  if (!flight || page !== "plan" || busy !== "" || !isWanted(app, flight)) {
    return false;
  }
  if (isAsking(id)) {
    return true;
  }
  const lack = lackOf(app, flight);
  const isNow = lack !== "" && isDue(app, flight);
  if (lack === "all" && countHere(app, flight, !isNow || isLimited())) {
    return true;
  }
  if (isNow) {
    const other = onItsWay();
    if (other?.isSent) {
      // Its answer is worth having, and draws the page once it is here.
      waits = id;
      return true;
    }
    if (isLimited()) {
      fail([id], { code: "wind-limit", detail: "", departure: null });
    } else {
      add(app, flight, { isNewest: lack === "newer", ms: PASSED });
    }
  }
  return failureOf(id) !== null || isAsking(id);
}

/**
 * Asks for another departure than the flight has, picked in the sheet, where
 * none that is here is for that. It says whether it does.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {number} departure
 */
export function addFor(app, flight, departure) {
  if (!isWanted(app, flight) || isLimited()) {
    return false;
  }
  add(app, flight, { departure, isNewest: true, ms: PICKED });
  return true;
}

/**
 * Whether the page may ask for a flight at all. One whose aircraft isn't here
 * has no figures to count in it.
 *
 * @param {App} app
 * @param {Flight} flight
 */
const isWanted = (app, flight) =>
  isAlways() === true &&
  !app.state.example &&
  !document.hidden &&
  (flight.known || app.flightState(flight.id).picks.aircraft !== undefined) &&
  !together(app, flight.id).some((id) => app.state.flights[id]?.isStill);

/**
 * What a flight lacks: "all" for a forecast, also for the others of its trip,
 * but for those too far from it for one, "newer" for a newer one, but not
 * while it may be on its way: then it keeps what it is flown by. "" for
 * nothing.
 *
 * @param {App} app
 * @param {Flight} flight
 */
function lackOf(app, flight) {
  const winds = windsOf(app, flight.id);
  const { air } = app.flightState(flight.id);
  if (winds && air && isOld(winds)) {
    const past = Date.now() - air.departure;
    return past < 0 || past >= FLOWN ? "newer" : "";
  }
  const hasAll = (/** @type {string[]} */ flights) =>
    flights.every((one) => app.state.flights[one]?.air);
  return hasAll(together(app, flight.id)) ||
    (air && hasAll(Object.keys(windsRequest(app, flight).departures)))
    ? ""
    : "all";
}

/**
 * Whether it wasn't asked for in the last 6 hours, but for want of a
 * connection that is there again.
 *
 * @param {App} app
 * @param {Flight} flight
 */
function isDue(app, flight) {
  const last = tried.get(signatureOf(app, flight.id, flight.id));
  const isBack = failureOf(flight.id)?.code === "offline" && navigator.onLine;
  return isBack || !last || Date.now() - last.at >= OLD;
}

/**
 * What tells a request from another one: the flight, all routes of it and of
 * the others of its trip, and when these are to leave.
 *
 * @param {App} app
 * @param {string} id Flight.id
 * @param {string} shown Flight.id of any of its trip
 */
const signatureOf = (app, id, shown) =>
  JSON.stringify([
    id,
    together(app, shown).map((each) => {
      const flight = flightOf(app.state.list, each);
      return [
        flight?.routes.map((route) => route.id),
        app.state.flights[each]?.departure ??
          (flight && pickedTime(app, flight)),
      ];
    }),
  ]);

/**
 * @param {App} app
 * @param {Flight} flight
 * @param {{ departure?: number, isNewest: boolean, ms: number }} how ms is how
 *   long to wait at least
 */
function add(app, flight, { ms, ...how }) {
  const its = signatureOf(app, flight.id, flight.id);
  const { flights, outcome } = seek(app, flight, {
    ...how,
    byItself: {
      pause: (urls) => Math.max(ms, waitFor(urls)),
      isWanted: () => isShown(app, flight.id, its),
    },
  });
  const signatures = flights.map((id) => signatureOf(app, id, flight.id));
  const mine = { at: Date.now() };
  for (const each of signatures) {
    tried.set(each, mine);
  }
  void Promise.resolve(outcome).then((what) => {
    if (what === "lost" || (what === "replaced" && !isAsking(flight.id))) {
      // Not asked, or not to its end: it is, once the flight is shown again.
      // A tap that asks for the same one counts as that.
      for (const each of signatures) {
        if (tried.get(each) === mine) {
          tried.delete(each);
        }
      }
      if (what === "lost" && !document.hidden) {
        app.draw();
      }
    }
  });
}

/**
 * Whether a flight is still what the pilot looks at, and leaves as it did,
 * after the wait before it is asked for: it may be turned off by then, too,
 * also in another tab.
 *
 * @param {App} app
 * @param {string} id Flight.id
 * @param {string} its its signature
 */
function isShown(app, id, its) {
  const flight = flightOf(app.state.list, id);
  return (
    flight !== null &&
    app.state.page === "plan" &&
    app.state.flight === id &&
    isWanted(app, flight) &&
    signatureOf(app, id, id) === its
  );
}
