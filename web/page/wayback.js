/**
 * The way back: the flight shown the other way around, as the next one of its
 * trip. The Go part makes a file of it, which is open then as any other: so
 * it is closed, kept, and opened again as these are.
 */

/** @import { Flight, Plan } from "../planner.d.ts" */
/** @import { App } from "./types.d.ts" */
/** @import { Child } from "./dom.js" */

import { seek } from "./air.js";
import { settleTaps } from "./frame.js";
import { noteMade } from "./last.js";
import { openRouteOf } from "./made.js";
import { link } from "./parts.js";
import {
  departureOf,
  flightOf,
  isCounted,
  picksOf,
  planOf,
  routeOf,
} from "./picks.js";
import { sourceOf } from "./session.js";

/**
 * Adds the way back, null where there can be none, see Flight.offersBack, and
 * for a flight without its aircraft, which the page asks for first.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 * @returns {Child}
 */
export const wayBack = (app, flight, plan) =>
  flight.offersBack && isCounted(plan)
    ? link(
        "way-back",
        "Add the way back",
        () => void addWayBack(app, flight, plan),
      )
    : null;

/**
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 */
async function addWayBack(app, flight, plan) {
  settleTaps(true);
  const made = await openRouteOf(
    app,
    "wayBack",
    {
      flight: flight.id,
      picks: picksOf(plan),
      departure: departureOf(app, flight, plan),
    },
    routeOf(flight, plan).file,
    "The way back couldn't be added.",
  );
  if (!made) {
    return;
  }
  const back = made.flight;
  const { aircraft, power, loads } = plan.picks;
  const isOther = aircraft !== back.planned.aircraft;
  if (isOther || loads) {
    // One that isn't the route's own is picked for all of a trip, and the same
    // people fly back, with the same fuel until the pilot says otherwise.
    app.flightState(back.id).picks = {
      ...(isOther && { aircraft, power }),
      ...(loads && { loads }),
    };
  }
  if (app.flightState(flight.id).air) {
    // Here already or not: the way there leaves as it is counted.
    void seek(app, back, { isSame: true });
  }
  app.go("plan", { flight: back.id });
}

/**
 * Has a flight that was just made have its way back at a time, in the same
 * aircraft, and shows nothing.
 *
 * @param {App} app
 * @param {string} id Flight.id
 * @param {number} departure
 * @returns {Promise<string>} the Flight.id of that, "" for none
 */
export async function makeWayBack(app, id, departure) {
  const flight = flightOf(app.state.list, id);
  if (!flight || !app.planner) {
    return "";
  }
  const picks = picksOf(planOf(app, flight, null));
  const arg = { flight: id, picks, departure: null };
  const { answer, bytes } = app.planner.make("wayBack", arg);
  const { opened } = await app.open([sourceOf(answer.name, bytes)]);
  noteMade(opened.map(({ file }) => file.id));
  const [back = ""] = opened[0]?.file.flights ?? [];
  if (flightOf(app.state.list, back)) {
    const did = app.flightState(back);
    const { aircraft } = picks;
    did.departure = departure;
    did.picks = aircraft ? { aircraft } : {};
  }
  return back;
}
