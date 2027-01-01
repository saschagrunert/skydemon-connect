/**
 * Takes what the pilot did along to what is open now. A file opened again
 * with other contents has another ID, and so have its routes and its
 * aircraft, and a flight has the ID of its first route: without this a
 * route put right, or the first of several closed, would be a flight the
 * pilot has done nothing with.
 */

/** @import { Aircraft, Flight, Listing, PartialPicks, Plan } from "../planner.d.ts" */
/** @import { App, FilesOpened, FlightState } from "./types.d.ts" */

import { aircraftOf, flownKey, picksOf, routeOf } from "./picks.js";
import { carryLooks } from "./sincewords.js";

/**
 * Puts what is open now into the state, with the pilot's picks, the flight
 * shown and the aircraft shown of what was open before.
 *
 * @param {App} app
 * @param {Listing} now
 * @param {FilesOpened["replaced"]} versions the files that are gone, and
 *   those in their places
 * @returns {string} the aircraft picked for the flight shown, where that
 *   can't fly it any more, "" where nothing is lost
 */
export function carryOver({ state, planner }, now, versions) {
  const replaced = placesOf(versions);
  const { list: before, flights: did } = state;
  const { flight: shown, aircraft } = state;
  const flown = flownKey(state);
  let lost = "";
  state.list = now;
  // A SimBrief plan's aircraft has the plan's ID, and none of its own.
  const idNow = (/** @type {string} */ id) =>
    sameCraft(before, now, id)?.id ?? id;
  state.aircraft = idNow(aircraft);
  for (const [id, look] of Object.entries(state.looks)) {
    look.beside &&= idNow(look.beside);
    if (idNow(id) !== id) {
      delete state.looks[id];
      // Not where the pilot looked at the version that stays, too.
      state.looks[idNow(id)] ??= look;
    }
  }
  /** @type {Record<string, FlightState>} */
  const carried = {};
  for (const flight of before.flights) {
    const to = nowOf(flight, now, replaced);
    if (to && flight.id === shown) {
      state.flight = to.id;
    }
    if (planner && to && did[flight.id] && !carried[to.id]) {
      const { picks, power, question, fields, air, departure, isStill } =
        did[flight.id];
      const { simbrief, skydemon } = did[flight.id];
      // Those that mean nothing any more are gone by asking, and those that
      // are as planned now.
      const wanted = {
        ...picks,
        route: picks.route && routeNow(picks.route, replaced),
        aircraft: craftNow(before, now, planner, to, picks),
      };
      if (picks.aircraft && !wanted.aircraft && flight.id === shown) {
        const craft = aircraftOf(before, picks.aircraft);
        lost = craft?.registration || craft?.name || "";
      }
      let plan = planOf(planner, to.id, wanted);
      const isSameWay = to.id === flight.id && wanted.route === picks.route;
      // How far the steps of another route than the first are moved counts
      // from the first one's altitude: with another first, or in a newer file
      // that may have them moved, the same pick would move them otherwise.
      if (picks.route && !isSameWay && isInSteps(plan)) {
        plan = planOf(planner, to.id, { ...wanted, altitude: undefined });
      }
      // What was handed over was of the route and the aircraft as they were.
      const isSame =
        isSameWay &&
        ["", to.planned.aircraft].includes(flight.planned.aircraft);
      const { route = flight.planned.route } = picks;
      const own = flight.routes.find(({ id }) => id === route)?.offBlocks;
      carried[to.id] = {
        question,
        picks: {
          ...(isSameWay && levelElsewhere(planner, to, wanted)),
          ...picksOf(plan),
        },
        power,
        fields,
        // Where that wind isn't for all of it, checkAir in air.js says so.
        air,
        departure,
        isStill,
        // Only where so: Keep may store this before a draw has checkAir drop it.
        ...(own !== routeOf(to, plan).offBlocks && { isMoved: true }),
        simbrief: isSame ? simbrief : null,
        skydemon: isSame ? skydemon : null,
      };
      // Not in another aircraft than the one before.
      if (!picks.aircraft || wanted.aircraft) {
        const isNew = flight.routes.some(({ file }) => replaced.has(file));
        carryLooks(did[flight.id], carried[to.id], isNew);
      }
    }
    // One opened again is as planned.
    delete did[flight.id];
  }
  Object.assign(did, carried);
  for (const look of Object.values(state.looks)) {
    if (look.of === flown) {
      look.of = flownKey(state);
    }
  }
  return lost;
}

/**
 * The altitude picked, where a route can be flown at it: the plan lacks it
 * where the picked one has it as its own, or can't be moved to it.
 *
 * @param {NonNullable<App["planner"]>} planner
 * @param {Flight} flight
 * @param {{ [one in keyof PartialPicks]: PartialPicks[one] | undefined }} picks
 * @returns {PartialPicks}
 */
function levelElsewhere(planner, flight, { altitude, aircraft }) {
  if (!altitude || altitude === flight.planned.altitude) {
    return {};
  }
  const isThere = flight.routes.some(({ id: route }) =>
    planner
      .choices(flight, "altitude", { route, ...(aircraft && { aircraft }) })
      .some(({ id }) => id === altitude),
  );
  return isThere ? { altitude } : {};
}

/**
 * Whether a flight has several altitudes.
 *
 * @param {Plan} plan
 */
export const isInSteps = ({ flown }) => new Set(flown.levels).size > 1;

/**
 * A flight as picked, but for what isn't known any more.
 *
 * @param {NonNullable<App["planner"]>} planner
 * @param {string} flight Flight.id
 * @param {{ [one in keyof PartialPicks]: PartialPicks[one] | undefined }} picks
 */
export const planOf = (planner, flight, picks) =>
  planner.ask("plan", {
    flight,
    picks: /** @type {PartialPicks} */ (
      Object.fromEntries(Object.entries(picks).filter(([, one]) => one))
    ),
    fields: null,
    goingOnKg: null,
    air: null,
    now: Date.now(),
  });

/**
 * Whether the Go part doesn't know something any more that was open before,
 * so that it can't be asked about it.
 *
 * @param {Listing} before
 * @param {Listing} now
 */
export const isGone = (before, now) =>
  /** @type {const} */ (["files", "flights", "trips", "aircraft"]).some(
    (kind) => {
      const ids = new Set(now[kind].map(({ id }) => id));
      return before[kind].some(({ id }) => !ids.has(id));
    },
  );

/**
 * A flight as it was before files were opened, null for one that wasn't.
 *
 * @param {Pick<FilesOpened, "before" | "list" | "replaced">} files
 * @param {string} id Flight.id it has now
 */
export function flightBefore({ before, list, replaced }, id) {
  const places = placesOf(replaced);
  return (
    before.flights.find((flight) => nowOf(flight, list, places)?.id === id) ??
    null
  );
}

/**
 * OpenFile.id of each file that is gone, and of the one that is in its place
 * at last: of several of a name opened at once each takes that of the one
 * before it, which may be the one it began with.
 *
 * @param {FilesOpened["replaced"]} versions
 */
function placesOf(versions) {
  /** @type {Map<string, string>} */
  const places = new Map();
  for (const { was, now } of versions) {
    for (const [file, last] of places) {
      if (last === was) {
        places.set(file, now);
      }
    }
    places.set(was, now);
  }
  return places;
}

/**
 * The flight that has a route of one before, its first if that is there,
 * null for none.
 *
 * @param {Flight} flight
 * @param {Listing} now
 * @param {Map<string, string>} replaced
 */
function nowOf(flight, now, replaced) {
  for (const { id } of flight.routes) {
    const route = routeNow(id, replaced);
    const found = now.flights.find(({ routes }) =>
      routes.some((one) => one.id === route),
    );
    if (found) {
      return found;
    }
  }
  return null;
}

/**
 * The ID a route has now: its number in the file that is in the place of
 * its own.
 *
 * @param {string} id Route.id
 * @param {Map<string, string>} replaced
 */
function routeNow(id, replaced) {
  const at = id.lastIndexOf(".");
  const file = id.slice(0, at);
  return (replaced.get(file) ?? file) + id.slice(at);
}

/**
 * The aircraft picked for a flight, by the ID it has now: the version of it
 * the flight can be flown in.
 *
 * @param {Listing} before
 * @param {Listing} now
 * @param {NonNullable<App["planner"]>} planner
 * @param {Flight} flight
 * @param {PartialPicks} picks
 */
function craftNow(before, now, planner, flight, { aircraft }) {
  if (!aircraft) {
    return undefined;
  }
  const choices = planner.choices(flight, "aircraft", {}).map(({ id }) => id);
  return choices.includes(aircraft)
    ? aircraft
    : sameCraft(before, now, aircraft, choices)?.id;
}

/**
 * The aircraft of an ID, or the version of it that is there now.
 *
 * @param {Listing} before
 * @param {Listing} now
 * @param {string} id Aircraft.id
 * @param {string[]} [among] those to look among, all where not said
 */
function sameCraft(before, now, id, among) {
  const craft = aircraftOf(before, id);
  const there = now.aircraft.filter((one) => among?.includes(one.id) ?? true);
  return (
    there.find((one) => one.id === id) ??
    there.find((one) => craft !== null && isSameCraft(one, craft))
  );
}

/** What means something else in a RegExp. */
const MEANT = /[\\^$.*+?()[\]{}|/]/g;

/**
 * Whether two texts are the same but for their case, as Go's EqualFold has it,
 * to which the sign for kelvin is a K: toUpperCase knows others.
 *
 * @param {string} a
 * @param {string} b
 */
const isFolded = (a, b) =>
  new RegExp(`^${a.replace(MEANT, "\\$&")}$`, "iu").test(b);

/**
 * Whether two are one aircraft, also in two versions, as the Go part tells,
 * see same of session.go: of the same name and registration.
 *
 * @param {Pick<Aircraft, "name" | "registration">} a
 * @param {Pick<Aircraft, "name" | "registration">} b
 */
export const isSameCraft = (a, b) =>
  a.name + a.registration !== "" &&
  a.name === b.name &&
  isFolded(a.registration, b.registration);
