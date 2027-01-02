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
import { link } from "./parts.js";
import {
  departureOf,
  flightOf,
  isCounted,
  picksOf,
  planOf,
  routeOf,
} from "./picks.js";
import { CallError } from "./planner.js";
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
  const file = app.contentOf(routeOf(flight, plan).file);
  let source;
  try {
    const made = app.planner?.make("wayBack", {
      flight: flight.id,
      picks: picksOf(plan),
      departure: departureOf(app, flight, plan),
    });
    if (!made) {
      return;
    }
    // As old as the route it is made of.
    source = sourceOf(made.answer.name, made.bytes, file?.saved);
  } catch (error) {
    app.tell(notMade(error));
    return;
  }
  const { opened, wrong } = await app.open([source]);
  noteMade(opened.map(({ file }) => file.id));
  const [id = ""] = opened[0]?.file.flights ?? [];
  const back = flightOf(app.state.list, id);
  if (!back) {
    app.tell(notMade(wrong[0]?.problem?.code));
    return;
  }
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
 */
export async function makeWayBack(app, id, departure) {
  const flight = flightOf(app.state.list, id);
  if (!flight || !app.planner) {
    return;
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
}

/**
 * Why there is none.
 *
 * @param {unknown} error
 * @returns {import("./types.d.ts").Notice}
 */
const notMade = (error) => ({
  lines: ["The way back couldn't be added."],
  more:
    error instanceof CallError && error.problem.code === "changed"
      ? "Save the route in SkyDemon again, and open that one here."
      : `That is a mistake of this page (${String(error)}).`,
  ways: [],
});
