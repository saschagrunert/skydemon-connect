/**
 * What the quick flight and the pasted route have in common: both are made by
 * the Go part in one of the pilot's aircraft, and opened as a file.
 */

/** @import { Aircraft } from "../planner.d.ts" */
/** @import { App, Notice } from "./types.d.ts" */
/** @import { Planner } from "./planner.js" */

import { isSameCraft } from "./carry.js";
import { fill, h } from "./dom.js";
import { settleTaps } from "./frame.js";
import { areKept, noteMade } from "./last.js";
import { keptLast } from "./lastkept.js";
import { LoadError } from "./load.js";
import { flightOf } from "./picks.js";
import { CallError } from "./planner.js";
import { sourceOf } from "./session.js";
import { endImport } from "./simbrief.js";
import { storedAircraft } from "./store.js";

/** How many aircraft the browser has stored, null until that is known. */
let stored = /** @type {number | null} */ (null);
/** The Aircraft.id picked, "" for the one flown last. */
let picked = "";

/**
 * Whether there is an aircraft to fly in.
 *
 * @param {App} app
 */
export function hasCraft(app) {
  if (stored === null) {
    stored = 0;
    void storedAircraft().then((all) => {
      stored = all.length;
      if (stored > 0 && app.state.page === "start") {
        app.drawLate();
      }
    });
  }
  return (app.isOwn ? app.state.list.aircraft.length : stored) > 0;
}

/**
 * Writes the aircraft in place, to pick one of several.
 *
 * @param {App} app
 * @param {Element} place
 * @param {string} name its data-do
 */
export function writeCraft(app, place, name) {
  // Not while the list is open, which would close it.
  if (place.contains(document.activeElement)) {
    return;
  }
  const crafts = app.isOwn ? app.state.list.aircraft : [];
  const now = craftOf(crafts);
  fill(
    place,
    crafts.length > 1
      ? h(
          "label",
          { class: "with" },
          "In",
          h(
            "span",
            { class: "pick" },
            h(
              "select",
              {
                "data-do": name,
                /** @param {Event} event */
                onchange: ({ target }) => {
                  picked = /** @type {HTMLSelectElement} */ (target).value;
                },
              },
              crafts.map((craft) =>
                h(
                  "option",
                  { value: craft.id, selected: craft === now },
                  craft.registration || craft.name,
                ),
              ),
            ),
          ),
        )
      : now && ["In ", now.registration || now.name],
  );
}

/**
 * The aircraft picked, else the one of the flight used last, else the first,
 * null without any.
 *
 * @param {Aircraft[]} crafts
 */
function craftOf(crafts) {
  const last = keptLast()?.[0]?.flights[0]?.routes[0];
  return (
    crafts.find(({ id }) => id === picked) ??
    crafts.find((craft) => last && isSameCraft(craft, last)) ??
    crafts[0] ??
    null
  );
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
      const more = `That is a mistake of this page (${String(error)}).`;
      notice = { lines: [failed], more, ways: [] };
    } else if (app.planner && error instanceof LoadError) {
      notice = app.nameless(error);
    } else {
      // Of the Go part itself app.js says so.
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
 * Makes it in the aircraft picked and opens it, and gives its Flight.id, "" for
 * none without an aircraft.
 *
 * @template {"quick" | "paste"} Name
 * @param {App} app
 * @param {Planner} planner
 * @param {Name} call
 * @param {Omit<import("../planner.d.ts").Calls[Name]["arg"], "aircraft">} what
 */
export async function openMade(app, planner, call, what) {
  const craft = craftOf(app.state.list.aircraft);
  if (!craft) {
    return "";
  }
  const arg = /** @type {import("../planner.d.ts").Calls[Name]["arg"]} */ ({
    ...what,
    aircraft: craft.id,
  });
  let made = planner.make(call, arg);
  if (made.answer.terrain.length > 0) {
    // Its altitude goes by the ground, but doesn't wait for that for long.
    await app.loadGround(made.answer.terrain);
    made = planner.make(call, arg);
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
