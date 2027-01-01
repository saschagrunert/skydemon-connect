/**
 * The departures that are compared, all in the forecast the flight is counted
 * in: the whole hours around one, which stays the same while the pilot picks
 * among them. The Go part says which there are, see Calls.hours.
 */

/** @import { Air, Flight, Hours, PartialPicks } from "../planner.d.ts" */
/** @import { App } from "./types.d.ts" */

import { changeDeparture, countAt, ownTimes } from "./air.js";
import { fieldPicks } from "./picks.js";
import { QUESTIONS } from "./planner.js";

/**
 * The departure that the others are around, by Flight.id, with the forecast it
 * is in.
 */
const arounds = /** @type {Map<string, Air>} */ (new Map());

/**
 * The departures to compare for a flight, null in still air.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {PartialPicks} picks
 * @param {number | null} goingOnKg see FlightArg
 * @returns {Hours | null}
 */
export function hoursOf(app, flight, picks, goingOnKg) {
  const { planner } = app;
  const did = app.flightState(flight.id);
  const { air } = did;
  if (!planner || !air) {
    return null;
  }
  const departures = ownTimes(app, flight);
  delete departures[flight.id];
  // Without those that are as planned, which are the same said otherwise.
  const { planned } = flight;
  const others = { ...picks };
  for (const question of QUESTIONS) {
    if (others[question] === planned[question]) {
      delete others[question];
    }
  }
  /** @param {Air} around */
  const hoursAround = (around) =>
    planner.hours({
      flight: flight.id,
      picks: others,
      fields: fieldPicks(flight, { ...did, picks }),
      goingOnKg,
      air: around,
      departures,
    });
  const before = arounds.get(flight.id);
  let hours = before?.winds === air.winds ? hoursAround(before) : null;
  if (!hours || !(air.departure in hours.departures)) {
    arounds.set(flight.id, air);
    hours = hoursAround(air);
  }
  return hours;
}

/**
 * Has a flight leave at one of them, and the others of its trip with it.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Hours | null} hours as they were shown
 * @param {string} id Choice.id
 * @returns {boolean} false where the forecast isn't for that
 */
export function leaveAt(app, flight, hours, id) {
  const departures = hours?.departures[id];
  if (!departures) {
    return changeDeparture(app, flight, Number(id));
  }
  countAt(app, flight, departures);
  return true;
}
