/**
 * A route as text becomes a flight: made by the Go part in one of the pilot's
 * aircraft, and opened as a file. So is a route made of one that is open.
 */

/** @import { Aircraft, Calls, Flight } from "../planner.d.ts" */
/** @import { App, Notice } from "./types.d.ts" */
/** @import { Planner } from "./planner.js" */

import { isSameCraft } from "./carry.js";
import { fill, h } from "./dom.js";
import { notMade } from "./errors.js";
import { settleTaps } from "./frame.js";
import { areKept, noteMade } from "./last.js";
import { keptLast } from "./lastkept.js";
import { LoadError, tellMistake } from "./load.js";
import { styled } from "./pace.js";
import { flightOf } from "./picks.js";
import { CallError } from "./planner.js";
import { READY, isReadyMade, shortOf } from "./ready.js";
import { sourceOf } from "./session.js";
import { endImport } from "./simbrief.js";
import { storedAircraft } from "./store.js";

/** How many of the pilot's own the browser has stored, null until known. */
let stored = /** @type {number | null} */ (null);
let isAsking = false;
/**
 * What is picked: an Aircraft.id, or the name of a ready-made one, "" for the
 * one flown last.
 */
let picked = "";

/**
 * Whether there is an aircraft of the pilot's own to fly in, null until that is
 * known: without one the ready-made ones are offered.
 *
 * @param {App} app
 */
export function hasCraft(app) {
  if (stored === null && !isAsking) {
    isAsking = true;
    void storedAircraft().then(async (all) => {
      stored = all.filter(
        ({ name }) => !isReadyMade(name.replace(/\.aircraft$/, "")),
      ).length;
      // To draw measures the page.
      await styled();
      if (app.state.page === "start") {
        app.drawLate();
      }
    });
  }
  if (app.isOwn) {
    return hasOwn(app.state.list.aircraft);
  }
  return stored === null ? null : stored > 0;
}

/** @param {Aircraft[]} crafts */
const hasOwn = (crafts) => crafts.some(({ name }) => !isReadyMade(name));

/**
 * Writes the aircraft in place, to pick one of several.
 *
 * @param {App} app
 * @param {Element} place
 */
export function writeCraft(app, place) {
  // Not while the list is open, which would close it.
  if (place.contains(document.activeElement)) {
    return;
  }
  const { crafts, now } = craftsOf(app);
  const one = crafts.find(({ id }) => id === now);
  fill(
    place,
    crafts.length > 1 ? pickOf(crafts, now) : one && ["In ", one.name],
  );
}

/**
 * The aircraft there are to pick from, and the id of the one picked, "" for none:
 * the pilot's own, or the ready-made ones.
 *
 * @param {App} app
 * @returns {{ crafts: { id: string, name: string }[], now: string }}
 */
export function craftsOf(app) {
  if (hasCraft(app) === false) {
    const crafts = READY.map((ready) => ({ id: ready, name: shortOf(ready) }));
    return { crafts, now: readyOf() };
  }
  const own = app.isOwn ? app.state.list.aircraft : [];
  const crafts = own.map(({ id, registration, name }) => ({
    ...{ id, name: registration || name },
  }));
  return { crafts, now: craftOf(own)?.id ?? "" };
}

/** Picks an aircraft. @param {string} id of craftsOf */
export function pickCraft(id) {
  picked = id;
}

/**
 * @param {{ id: string, name: string }[]} crafts
 * @param {string} now the id of the one picked
 */
const pickOf = (crafts, now) =>
  h(
    "label",
    { class: "with" },
    "In",
    h(
      "span",
      { class: "pick" },
      h(
        "select",
        {
          "data-do": "paste-aircraft",
          /** @param {Event} event */
          onchange: ({ target }) => {
            pickCraft(/** @type {HTMLSelectElement} */ (target).value);
          },
        },
        crafts.map(({ id, name }) =>
          h("option", { value: id, selected: id === now }, name),
        ),
      ),
    ),
  );

/** The route flown last, as its flight is kept. */
const lastRoute = () => keptLast()?.[0]?.flights[0]?.routes[0];

/** The name of the ready-made aircraft picked, else of the one used last. */
const readyOf = () =>
  [picked, lastRoute()?.name ?? ""].find(isReadyMade) ?? READY[0];

/**
 * The aircraft picked, else the one of the flight used last, else the first,
 * null without any.
 *
 * @param {Aircraft[]} crafts
 */
function craftOf(crafts) {
  const last = lastRoute();
  return (
    crafts.find(({ id }) => id === picked) ??
    crafts.find((craft) => last && isSameCraft(craft, last)) ??
    crafts[0] ??
    null
  );
}

/**
 * The aircraft picked, as PasteArg has it.
 *
 * @param {App} app
 */
export function craftPicked({ state: { list } }) {
  const crafts = list.aircraft;
  const aircraft = hasOwn(crafts) ? (craftOf(crafts)?.id ?? "") : "";
  return { aircraft, ready: aircraft ? "" : readyOf() };
}

/**
 * What an aircraft is called that craftPicked gave, "" where it isn't here any more.
 *
 * @param {App} app
 * @param {ReturnType<typeof craftPicked>} craft
 */
export function craftName({ state: { list } }, { aircraft, ready }) {
  const own = list.aircraft.find(({ id }) => id === aircraft);
  return aircraft ? own?.registration || own?.name || "" : shortOf(ready);
}

/**
 * Has a flight made and goes there, in place of what is open, as for one of the
 * last flights. It says whether it is there: else the page isn't drawn yet.
 *
 * @param {App} app
 * @param {object} how
 * @param {string} how.busy what the page says meanwhile
 * @param {() => Promise<string>} how.open opens it, see openMade, "" for none
 * @param {() => void} how.onBadCall notes why what was asked for can't be made
 * @param {string} how.failed what the page says of a mistake of its own
 */
export async function goToMade(app, { busy, open, onBadCall, failed }) {
  settleTaps();
  app.state.notice = null;
  app.wait(busy);
  app.draw();
  /** @type {Notice | null} */
  let notice = null;
  let flight = "";
  try {
    flight = await open();
  } catch (error) {
    if (error instanceof CallError && error.problem.code === "bad-call") {
      onBadCall();
    } else if (error instanceof CallError) {
      notice = notMade(failed, error);
    } else if (app.planner && error instanceof LoadError) {
      notice = app.nameless(error);
    } else {
      // Of the Go part itself app.js says so.
      tellMistake(error);
      notice = app.state.notice;
    }
  }
  if (app.state.busy === busy) {
    app.wait("");
  }
  if (flight && app.state.page === "start") {
    endImport();
    app.go("plan", { flight });
    return true;
  }
  if (notice) {
    app.tell(notice);
  }
  return false;
}

/**
 * Makes it and opens it, and gives its Flight.id.
 *
 * @param {App} app
 * @param {Planner} planner
 * @param {string} text
 * @param {ReturnType<typeof craftPicked>} [craft] another than the one picked
 */
export async function openMade(app, planner, text, craft = craftPicked(app)) {
  const arg = { text, aircraft: craft.aircraft, ready: craft.ready };
  let made = planner.make("paste", arg);
  if (made.answer.terrain.length > 0) {
    // Its altitude goes by the ground, but doesn't wait for that for long.
    await app.loadGround(made.answer.terrain);
    made = planner.make("paste", arg);
  }
  const { opened, wrong } = await app.open(
    [sourceOf(made.answer.name, made.bytes)],
    () => {},
    areKept,
  );
  noteMade(opened.map(({ file }) => file.id));
  const [file] = opened;
  const flight = flightOf(app.state.list, file?.file.flights[0] ?? "");
  if (!flight) {
    throw new CallError(
      wrong[0]?.problem ?? {
        ...{ code: "internal", detail: "not open", file: "", max: null },
      },
    );
  }
  // As asked for, whatever was picked when it was open before. Beside the
  // pilot's own route it isn't the planned one.
  const route = flight.routes.find((one) => one.file === file.file.id);
  const { planned } = flight;
  app.flightState(flight.id).picks = {
    ...(route && route.id !== planned.route && { route: route.id }),
    ...(route?.aircraft.id &&
      route.aircraft.id !== planned.aircraft && {
        aircraft: route.aircraft.id,
      }),
  };
  return flight.id;
}

/**
 * Has the Go part make a route of one that is open, the way back or one changed,
 * and opens it beside that. It gives the flight it is of, or says why there is
 * none, and gives null.
 *
 * @template {"wayBack" | "reroute"} N
 * @param {App} app
 * @param {N} name
 * @param {Calls[N]["arg"]} arg
 * @param {string} of OpenFile.id of the one it is made of
 * @param {string} failed what the page says where it can't be
 * @returns {Promise<{ flight: Flight, file: string } | null>}
 */
export async function openRouteOf(app, name, arg, of, failed) {
  let source;
  try {
    const made = app.planner?.make(name, arg);
    if (!made) {
      return null;
    }
    // As old as the route it is made of.
    source = sourceOf(made.answer.name, made.bytes, app.contentOf(of)?.saved);
  } catch (error) {
    app.tell(notMade(failed, error));
    return null;
  }
  const { opened, wrong } = await app.open([source]);
  noteMade(opened.map(({ file }) => file.id));
  const file = opened[0]?.file;
  const flight = flightOf(app.state.list, file?.flights[0] ?? "");
  if (!file || !flight) {
    app.tell(notMade(failed, wrong[0]?.problem?.code));
    return null;
  }
  return { flight, file: file.id };
}
