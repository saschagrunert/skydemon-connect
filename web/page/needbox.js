/**
 * The box of a flight whose aircraft isn't here: what is missing for time and
 * fuel, and what brings it.
 */

/** @import { Flight, Plan } from "../planner.d.ts" */
/** @import { App } from "./types.d.ts" */
/** @import { Child } from "./dom.js" */

import { h } from "./dom.js";
import { focusTitle } from "./focus.js";
import {
  AIRCRAFT_FOLDER,
  isDone,
  isOfSimBrief,
  openCraft,
} from "./handover.js";
import { classes, dot, link, nb } from "./parts.js";
import { aircraftOf, picksOf, routeOf } from "./picks.js";

/**
 * What is missing for time and fuel, what brings it, and which aircraft
 * here can stand in for it.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 */
export function needBox(app, flight, plan) {
  const others = flight.questions.includes("aircraft")
    ? (app.planner?.choices(flight, "aircraft", picksOf(plan)) ?? [])
    : [];
  // SimBrief's plan has its own time and fuel, so that is only to know.
  const isKnown = flight.unknown !== "cruise" && isOfSimBrief(flight, plan);
  return h(
    "div",
    { class: classes("need", isKnown && "plain") },
    h(
      "div",
      null,
      h(
        "p",
        null,
        dot(isKnown ? "open" : "amber"),
        h("span", null, needWords(app, flight, plan)),
      ),
      others.length > 0 &&
        h(
          "p",
          { class: "or" },
          h("span", null, "Or count it with"),
          others.map(({ id, name }) =>
            link("count-" + id, nameBeside(app, flight, plan, id, name), () => {
              app.pick("aircraft", id);
              app.draw();
              focusTitle();
            }),
          ),
        ),
    ),
    app.room.big && openCraft(app, flight, !isDone(app, flight, plan)),
  );
}

/**
 * What to call an aircraft that can stand in for the missing one: one of the
 * same registration but another type by that, as it isn't the missing one.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 * @param {string} id Aircraft.id
 * @param {string} name Choice.name
 */
function nameBeside({ state }, flight, plan, id, name) {
  const { registration } = routeOf(flight, plan).aircraft;
  const other = aircraftOf(state.list, id);
  return registration !== "" &&
    other?.registration.toUpperCase() === registration.toUpperCase()
    ? other.name || name
    : name;
}

/**
 * Which aircraft is missing, and where the pilot finds it: on a PC in its
 * file, on a tablet by sharing it or any route of it.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 * @returns {Child}
 */
function needWords({ room }, flight, plan) {
  const craft = namedCraft(flight, plan);
  if (flight.unknown === "cruise") {
    return [
      craft || "The aircraft",
      " has no cruise speed and burn in SkyDemon. Fill them in there, then ",
      room.touch
        ? "share the route or the aircraft again, and open it here."
        : `open its file from ${AIRCRAFT_FOLDER}.`,
    ];
  }
  if (isOfSimBrief(flight, plan)) {
    return craft
      ? [craft, " isn't here: its file brings time, fuel and weight."]
      : "The aircraft's file brings time, fuel and weight.";
  }
  const who = craft
    ? ["The route is for ", craft, ", which isn't here yet."]
    : "The route doesn't say which aircraft it is for.";
  return [
    who,
    " For time, fuel and weight, ",
    room.touch
      ? `share ${craft ? "this" : "your"} aircraft or a route of it from SkyDemon, and open it here.`
      : `open ${craft ? "its" : "your aircraft's"} file from ${AIRCRAFT_FOLDER}.`,
  ];
}

/**
 * What the route calls its aircraft, "" for nothing.
 *
 * @param {Flight} flight
 * @param {Plan} plan
 * @returns {Child}
 */
export function namedCraft(flight, plan) {
  const { name, registration } = routeOf(flight, plan).aircraft;
  return registration
    ? [nb(registration), name && [", ", h("bdi", null, name)]]
    : name && h("bdi", null, name);
}
