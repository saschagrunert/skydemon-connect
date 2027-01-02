/**
 * What is picked: of which flight, of which trip, and in which names.
 */

/**
 * @import {
 *   Aircraft,
 *   Airfield,
 *   Change,
 *   FieldPick,
 *   FieldPicks,
 *   Flight,
 *   Listing,
 *   PartialPicks,
 *   Plan,
 *   PlanField,
 *   Question,
 *   Route,
 *   Trip,
 *   TripTotals,
 * } from "../planner.d.ts"
 */
/** @import { App, FlightState, State } from "./types.d.ts" */

import { isBlown } from "../draw/scene.js";
import { QUESTIONS } from "./planner.js";
import { fuel as fuelText, weight } from "./text.js";

const MINUTE = 60_000;

/**
 * The flight of an ID, null for one that isn't open any more.
 *
 * @param {Listing} list
 * @param {string} id Flight.id
 * @returns {Flight | null}
 */
export const flightOf = (list, id) =>
  list.flights.find((flight) => flight.id === id) ?? null;

/**
 * What stands behind the title of a flight for the simulator only, which may
 * be another's too: that of a SimBrief plan, or of a file made of one.
 *
 * @param {Flight} flight
 */
export const markOf = ({ simulatorOnly, routes }) =>
  simulatorOnly
    ? routes[0].source === "simbrief"
      ? " SimBrief"
      : " sim only"
    : "";

/**
 * The trip a flight is of, null for none.
 *
 * @param {Listing} list
 * @param {string} id Flight.id
 * @returns {Trip | null}
 */
export const tripOf = (list, id) =>
  list.trips.find(({ flights }) => flights.includes(id)) ?? null;

/**
 * The aircraft of an ID, null for one that isn't here.
 *
 * @param {Listing} list
 * @param {string} id Aircraft.id
 * @returns {Aircraft | null}
 */
export const aircraftOf = (list, id) =>
  list.aircraft.find((aircraft) => aircraft.id === id) ?? null;

/**
 * Flight.id of a flight and of the others of its trip, each once.
 *
 * @param {Listing} list
 * @param {string} flight Flight.id
 */
const tripFlights = (list, flight) =>
  new Set([flight, ...(tripOf(list, flight)?.flights ?? [])]);

/**
 * Picks an answer of a question for a flight. Another aircraft is picked
 * for its whole trip: nobody changes it on the way.
 *
 * @param {App} app
 * @param {string} flight Flight.id
 * @param {Question} question
 * @param {string} id Choice.id
 */
export function pickFor(app, flight, question, id) {
  const { list } = app.state;
  const all = question === "aircraft" ? tripFlights(list, flight) : [flight];
  for (const each of all) {
    const { picks } = app.flightState(each);
    if (flightOf(list, each)?.planned[question] === id) {
      delete picks[question];
    } else {
      picks[question] = id;
    }
  }
}

/**
 * Takes back all that is picked for a flight, its aircraft for the whole trip
 * as pickFor picked it: a flight of it that has none of its own is counted
 * with that of this one.
 *
 * @param {App} app
 * @param {string} flight Flight.id
 */
export function unpick(app, flight) {
  const { list } = app.state;
  const planned = flightOf(list, flight)?.planned.aircraft;
  const did = app.flightState(flight);
  if (did.picks.aircraft) {
    for (const each of tripFlights(list, flight)) {
      const { picks } = app.flightState(each);
      if (planned && !flightOf(list, each)?.planned.aircraft) {
        picks.aircraft = planned;
      } else {
        delete picks.aircraft;
      }
    }
  }
  did.picks = {};
}

/**
 * What is picked for the airfields of a flight, as the Go part takes it:
 * without what was picked for one that isn't its any more.
 *
 * @param {Flight} flight
 * @param {FlightState} did
 * @returns {FieldPicks}
 */
export function fieldPicks({ from, to, routes, planned }, { picks, fields }) {
  const id = picks.route ?? planned.route;
  const route = routes.find((one) => one.id === id) ?? routes[0];
  /**
   * @param {PlanField["role"]} role
   * @param {Airfield | null} airfield
   * @returns {FieldPick | null}
   */
  const pickOf = (role, airfield) => {
    const { at, end = "", state = "" } = fields[role] ?? {};
    return airfield && at === airfield.id ? { end, state } : null;
  };
  return {
    from: pickOf("from", from),
    to: pickOf("to", to),
    alternate: pickOf("alternate", route.alternate),
  };
}

/**
 * A flight of a trip that goes on with what the one before it left, by the
 * route it is flown by, null for any other. A file may fly the same way
 * twice, by two routes.
 *
 * @param {TripTotals | null} totals its trip's
 * @param {string} flight Flight.id
 * @param {string} route Route.id
 */
export const laterIn = (totals, flight, route) =>
  totals?.flights.find(
    (each) =>
      each.flight === flight &&
      each.after !== null &&
      each.picks.route === route,
  ) ?? null;

/**
 * All figures of a flight as picked, in the wind it is counted in, those of
 * its runways also with what it weighs without refuelling.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {TripTotals | null} totals its trip's
 * @param {PartialPicks} [picks] others than those of the page
 */
export function planOf(
  app,
  flight,
  totals,
  picks = app.flightState(flight.id).picks,
) {
  if (!app.planner) {
    throw new Error("no planner yet");
  }
  const did = app.flightState(flight.id);
  const { route = flight.planned.route } = picks;
  return app.planner.plan({
    flight: flight.id,
    picks,
    fields: fieldPicks(flight, did),
    goingOnKg: laterIn(totals, flight.id, route)?.takeoffKg ?? null,
    air: did.air,
    now: Date.now(),
  });
}

/**
 * Whether the same is picked in both, whichever way it is said.
 *
 * @param {PartialPicks} a
 * @param {PartialPicks} b
 */
export const samePicks = (a, b) =>
  QUESTIONS.every((question) => a[question] === b[question]) &&
  loadsKey(a) === loadsKey(b);

/**
 * What is loaded otherwise than in the route, to compare it, "" for nothing.
 *
 * @param {PartialPicks} picks
 */
export const loadsKey = ({ loads }) =>
  loads
    ? JSON.stringify([
        ...[loads.name, loads.registration, loads.fuel],
        ...loads.payload.map(({ name, kg }) => [name, kg]),
      ])
    : "";

/**
 * Picks that were kept, without those of a question, or loads, that are none:
 * another version of the page may have had them otherwise, and Go refuses these.
 *
 * @param {{ loads?: any, [question: string]: unknown }} kept
 * @returns {PartialPicks}
 */
export function soundPicks({ loads, ...kept }) {
  /** @type {PartialPicks} */
  const picks = {};
  for (const question of QUESTIONS) {
    const id = kept[question];
    if (typeof id === "string") {
      picks[question] = id;
    }
  }
  const isSound =
    typeof loads === "object" &&
    loads !== null &&
    typeof loads.name === "string" &&
    typeof loads.registration === "string" &&
    (loads.fuel === null || Number.isFinite(loads.fuel)) &&
    Array.isArray(loads.payload) &&
    loads.payload.every(
      (/** @type {any} */ one) =>
        typeof one === "object" &&
        one !== null &&
        typeof one.name === "string" &&
        Number.isInteger(one.kg),
    );
  if (!isSound) {
    return picks;
  }
  const { name, registration, fuel, payload } = loads;
  const own = payload.map(
    (/** @type {{ name: string, kg: number }} */ one) => ({
      name: one.name,
      kg: one.kg,
    }),
  );
  return { ...picks, loads: { name, registration, fuel, payload: own } };
}

/**
 * The picks of a plan as taken, without those that are as planned.
 *
 * @param {Plan} plan
 * @returns {PartialPicks}
 */
export const picksOf = ({ changed, picks }) =>
  Object.fromEntries(changed.map((question) => [question, picks[question]]));

/**
 * What is flown on the plan page, for telling whether that is another flight
 * by now, or picked otherwise.
 *
 * @param {State} state
 */
export function flownKey({ flight, flights }) {
  const picks = flights[flight]?.picks ?? {};
  const { altitude, power, route, aircraft } = picks;
  const loads = loadsKey(picks);
  return JSON.stringify([flight, altitude, power, route, aircraft, loads]);
}

/**
 * What is picked of a question, as the drawing names it, e.g. "6,500 ft"
 * or "via GIESN", or of the loads, e.g. "95 L, 160 kg aboard".
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 * @param {Change} question
 */
export function pickedName(app, flight, plan, question) {
  if (question === "loads") {
    const { fuel = null, payload = [] } = plan.picks.loads ?? {};
    const kg = payload.reduce((sum, one) => sum + one.kg, 0);
    return [
      fuel !== null && fuelText(fuel, flight.fuelUnit).replace(".0", ""),
      payload.length > 0 && `${weight(kg)} aboard`,
    ]
      .filter(Boolean)
      .join(", ");
  }
  if (question === "altitude") {
    return plan.flown.name;
  }
  const id = plan.picks[question];
  const { air } = app.flightState(flight.id);
  const choices =
    app.planner?.choices(flight, question, picksOf(plan), air) ?? [];
  return choices.find((choice) => choice.id === id)?.name ?? id;
}

/**
 * Whether the aircraft is known, so that there are a time and a fuel: the
 * flight's own, or another one it is counted with, as its own isn't here.
 * In too strong a wind there are none all the same.
 *
 * @param {Plan} plan
 */
export const isCounted = ({ flown }) =>
  flown.minutes !== null || isBlown(flown);

/**
 * What to call the aircraft a flight is flown in, its registration first,
 * "" where nothing is known of it.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 */
export function craftName(app, flight, plan) {
  const { name, registration } = craftOf(app, flight, plan);
  return registration || name;
}

/**
 * The aircraft a flight is flown in, or what its route calls it.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 * @returns {Pick<Aircraft, "name" | "registration" | "type" | "kept"> &
 *   { id: string }}
 */
export function craftOf(app, flight, plan) {
  const found = aircraftOf(app.state.list, plan.picks.aircraft);
  const named = routeOf(flight, plan).aircraft;
  return found ?? { ...named, id: "", type: "", kept: "no" };
}

/**
 * The route picked.
 *
 * @param {Flight} flight
 * @param {Plan} plan
 */
export const routeOf = (flight, plan) =>
  flight.routes.find(({ id }) => id === plan.picks.route) ?? flight.routes[0];

/**
 * Whether the page made a route: then SkyDemon hasn't got it.
 *
 * @param {Route} route
 */
export const isMade = ({ wayBack, direct, changed, pasted }) =>
  wayBack || direct || changed || pasted;

/**
 * When a flight leaves: as its wind is for, else by the route picked, null
 * where neither says so.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 */
export const departureOf = (app, flight, plan) =>
  app.flightState(flight.id).air?.departure ?? routeOf(flight, plan).offBlocks;

/**
 * When a flight lands, to the minute of the time shown, as PlanField.at has it
 * in a forecast: null where nobody knows. A SimBrief plan has the time off
 * blocks only, and not how long it taxies.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 */
export function landingOf(app, flight, plan) {
  const leaves = departureOf(app, flight, plan);
  const { minutes } = plan.flown;
  const isKnown = routeOf(flight, plan).source === "skydemon";
  return isKnown && leaves !== null && minutes !== null
    ? leaves + minutes * MINUTE
    : null;
}
