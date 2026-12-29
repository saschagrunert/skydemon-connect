/**
 * The power the pilot flies an aircraft with: the one picked last under Power
 * and left so, which the browser keeps and the next SimBrief plan with that
 * aircraft gets, see MyPower. One that is taken back was only a look, unless
 * a file for SkyDemon was saved with it.
 */

/** @import { Aircraft } from "../planner.d.ts" */
/** @import { App } from "./types.d.ts" */

import { isSameCraft } from "./carry.js";
import { aircraftOf, flightOf, pickFor } from "./picks.js";

/** @typedef {Pick<Aircraft, "name" | "registration">} Craft */

/**
 * The power kept for an aircraft, "" for none.
 *
 * @param {App} app
 * @param {Craft} craft
 */
const keptFor = (app, craft) =>
  app.mine().powers.find((one) => isSameCraft(one, craft))?.power ?? "";

/**
 * @param {App} app
 * @param {Craft} craft
 * @param {string} power "" for none any more
 */
const keep = (app, { name, registration }, power) =>
  app.changeMine(({ powers, ...others }) => ({
    ...others,
    powers: [
      ...powers.filter((one) => !isSameCraft(one, { name, registration })),
      ...(power ? [{ name, registration, power }] : []),
    ],
  }));

/**
 * Picks a power for a flight, see pickFor, and keeps it for the aircraft the
 * flight is in.
 *
 * @param {App} app
 * @param {string} flight Flight.id
 * @param {string} id Choice.id
 */
export function pickPower(app, flight, id) {
  const { list } = app.state;
  const { planned } = flightOf(list, flight) ?? {};
  const wasPicked = isPicked(app, flight);
  const did = app.flightState(flight);
  const craft = aircraftOf(list, did.picks.aircraft ?? planned?.aircraft ?? "");
  pickFor(app, flight, "power", id);
  if (!craft) {
    return;
  }
  const { name, registration } = craft;
  if (!wasPicked || !did.power || !isSameCraft(did.power, craft)) {
    did.power = {
      ...{ name, registration, power: "" },
      before: keptFor(app, craft),
    };
  }
  if (did.picks.power) {
    did.power.power = id;
    keep(app, craft, id);
  } else {
    restore(app, flight);
  }
}

/**
 * Takes back the power picked for a flight, before its picks are gone. One a
 * plan made since has anyway is none.
 *
 * @param {App} app
 * @param {string} flight Flight.id
 */
export function unpickPower(app, flight) {
  if (isPicked(app, flight)) {
    restore(app, flight);
  }
}

/**
 * Has the power a flight is saved with stay, also where the pilot goes back to
 * the plan after.
 *
 * @param {App} app
 * @param {string} flight Flight.id
 */
export function savedPower(app, flight) {
  const { power } = app.flightState(flight);
  if (power && isPicked(app, flight)) {
    power.before = power.power;
  }
}

/**
 * Whether a flight has another power than planned.
 *
 * @param {App} app
 * @param {string} flight Flight.id
 */
function isPicked(app, flight) {
  const planned = flightOf(app.state.list, flight)?.planned.power;
  return (app.flightState(flight).picks.power ?? planned) !== planned;
}

/**
 * Has the aircraft have the power again that was kept for it before, but
 * where another was picked since, on another flight.
 *
 * @param {App} app
 * @param {string} flight Flight.id
 */
function restore(app, flight) {
  const did = app.flightState(flight);
  const { power } = did;
  did.power = null;
  if (power && keptFor(app, power) === power.power) {
    keep(app, power, power.before);
  }
}
