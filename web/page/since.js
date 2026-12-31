/**
 * The line of what changed in a flight since the pilot looked at it before,
 * and the figures noted for the next time, see sincewords.js. Those of before
 * are what is compared with, until the next such time, or until the pilot has
 * read it. With other picks the line isn't seen.
 */

/** @import { Flight, Plan } from "../planner.d.ts" */
/** @import { App, FlightState, Looked } from "./types.d.ts" */
/** @import { Child } from "./dom.js" */

import { windsOf } from "./air.js";
import { isComing } from "./byitself.js";
import { h } from "./dom.js";
import { dayBefore } from "./lastwords.js";
import { link, nb } from "./parts.js";
import { changesOf, keyOf, lookedOf } from "./sincewords.js";
import { zulu } from "./text.js";

/** Whether the figures shown last changed since app.js asked. */
let isAnew = false;

/** Says so, once: they are to be kept then. */
export function hasLooked() {
  const was = isAnew;
  isAnew = false;
  return was;
}

/** What the line said last, by Flight.id, for its place while it isn't seen. */
const saidLast = /** @type {Map<string, string[]>} */ (new Map());

/**
 * The line below the figures, null for nothing to say. It also notes the
 * figures for the next time.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 * @returns {Child}
 */
export function sincePart(app, flight, plan) {
  const did = app.flightState(flight.id);
  const now = Date.now();
  const key = keyOf(did);
  const got = windsOf(app, flight.id)?.got ?? null;
  const leaves = got === null ? null : (did.air?.departure ?? null);
  const is = lookedOf(flight, plan, { got, leaves, key }, now);
  const { since } = did;
  note(did, is, isComing(flight.id));
  if (!since) {
    saidLast.delete(flight.id);
    return null;
  }
  const isSeen = since.key === key;
  if (isSeen) {
    saidLast.set(flight.id, changesOf(since, is));
  }
  const changes = saidLast.get(flight.id) ?? [];
  return (
    changes.length > 0 &&
    h(
      "p",
      { class: isSeen ? "differs" : "differs unseen" },
      h("span", { class: "when" }, `Since ${whenOf(since.at, now)}`),
      changes.map((words) => [" ", h("b", null, nb(words))]),
      " ",
      link("since-read", "OK", () => {
        did.since = null;
        app.draw();
      }),
    )
  );
}

/**
 * Notes the figures shown. Those in still air for the moment don't take the
 * place of those in a forecast, nor does weather that isn't here yet.
 *
 * @param {FlightState} did
 * @param {Looked} is
 * @param {boolean} isWaiting whether its forecast is on its way
 */
function note(did, is, isWaiting) {
  const { looked } = did;
  if (is.got === null && (isWaiting || (looked?.got && !did.isStill))) {
    return;
  }
  const next = {
    ...is,
    fields: is.fields.map((field, i) => {
      const before = looked?.fields[i];
      return field.sky === "unknown" && before?.name === field.name
        ? { ...before, runway: field.runway }
        : field;
    }),
  };
  const text = (/** @type {Looked} */ one) => JSON.stringify({ ...one, at: 0 });
  if (!looked || text(looked) !== text(next)) {
    did.looked = next;
    isAnew = true;
  }
}

/**
 * When that was, e.g. "09:10Z", or the day before today.
 *
 * @param {number} at
 * @param {number} now
 */
function whenOf(at, now) {
  const day = dayBefore(at, now);
  return day === "today" ? zulu(at) : day;
}
