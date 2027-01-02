/**
 * The head of the plan page: where the flight goes and when, in what aircraft,
 * and the way back to the plan.
 */

/** @import { Airfield, Flight, Plan } from "../planner.d.ts" */
/** @import { App } from "./types.d.ts" */
/** @import { Child } from "./dom.js" */

import { windsOf } from "./air.js";
import { alternateFact } from "./alternate.js";
import { PLANNED } from "./answers.js";
import { h } from "./dom.js";
import { isOfSimBrief } from "./handover.js";
import { keepAircraft } from "./keep.js";
import { namedCraft } from "./needbox.js";
import { classes, link, nb, sign } from "./parts.js";
import {
  aircraftOf,
  craftOf,
  departureOf,
  isCounted,
  landingOf,
  pickedName,
  routeOf,
  unpick,
} from "./picks.js";
import { unpickPower } from "./powers.js";
import { shortOf } from "./ready.js";
import { isByLink } from "./store.js";
import {
  clock,
  cut,
  dateOf,
  distance,
  fuel as fuelText,
  listed,
  shortClock,
  zuluAfter,
  zuluOfDay,
} from "./text.js";
import { openDeparture, windPart } from "./windsheet.js";

/**
 * The title, which may break after the first airfield.
 *
 * @param {Flight} flight
 * @returns {Child}
 */
export function breaking({ title, from, to }) {
  return from.coded && to.coded && title === `${from.id}-${to.id}`
    ? [`${from.id}-`, h("wbr"), to.id]
    : title;
}

/**
 * Where the flight goes, by the names of its airfields, behind what it is
 * from: "" where one has none.
 *
 * @param {Flight} flight
 */
export const namesOf = ({ from, to }) =>
  from.name && to.name && h("span", { class: "far" }, `, ${fromTo(from, to)}`);

/**
 * E.g. "Takeoff 14:00Z, landing 14:36Z" and "74 NM, VFR, via GIESN", below
 * the button of the forecast for then with what that has, and what SimBrief
 * itself has for a plan of its own, and the alternate, which a big screen has
 * beside this.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 * @param {Child} only what stands before it on a phone
 * @param {boolean} inHours see isInHours
 */
export function factsPart(app, flight, plan, only, inHours) {
  const route = routeOf(flight, plan);
  const own = simbriefFigures(flight, plan, inHours);
  const departure = departureWords(app, flight, plan);
  return h(
    "div",
    { class: "facts" },
    h(
      "div",
      { class: "line" },
      only,
      route.offBlocks !== null && departure,
      h(
        "p",
        { class: "trail" },
        distance(plan.flown.dist),
        h("span", { class: "rules" }, `, ${route.rules}`),
        plan.changed.includes("route") &&
          app.room.big &&
          `, ${viaWords(pickedName(app, flight, plan, "route"))}`,
      ),
      // A route without a time gets one with the forecast: behind the rest,
      // which stays where it is.
      route.offBlocks === null && departure,
      paperPart(app, flight, plan),
    ),
    isCounted(plan) && windPart(app, flight, plan),
    own.length > 0 &&
      h(
        "p",
        { class: "its" },
        `SimBrief plans ${listed(own)}, with its ${withWords(flight, plan)}`,
      ),
    !app.room.big && alternateFact(plan, route, flight.fuelUnit),
  );
}

/**
 * What only a sheet of paper needs, as nobody sees there when it was printed:
 * the date of the flight, and since when its forecast is known.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 */
function paperPart(app, flight, plan) {
  const at = departureOf(app, flight, plan);
  const winds = windsOf(app, flight.id);
  return (
    at !== null &&
    h(
      "p",
      { class: "paper" },
      dateOf(at),
      winds && `, forecast got ${zuluOfDay(winds.got, at)}`,
    )
  );
}

/**
 * When the flight leaves and lands: a SkyDemon route has its takeoff, a
 * SimBrief plan the time off blocks. With a wind it is the time that is for.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 */
function departureWords(app, flight, plan) {
  const at = departureOf(app, flight, plan);
  if (at === null) {
    return null;
  }
  const now = Date.now();
  const [when, hour] = zuluOfDay(at, now).split(", ");
  const lands = landingOf(app, flight, plan);
  const words = [
    isOfSimBrief(flight, plan)
      ? [
          h("span", { class: "called" }, "Off blocks"),
          // Where there is no room for that, see fitDeparture.
          h("span", { class: "off", "aria-hidden": "true" }, "Off"),
          "\u00a0",
        ]
      : [sign("takeoff"), h("span", { class: "sr" }, "Takeoff\u00a0")],
    h(
      "span",
      { class: "time" },
      when,
      hour && h("span", { class: "hour" }, `, ${hour}`),
    ),
  ];
  return h(
    "p",
    { class: "leaves" },
    isCounted(plan)
      ? h(
          "button",
          {
            type: "button",
            "data-do": "leaves",
            "aria-haspopup": "dialog",
            onclick: () => openDeparture(app),
          },
          words,
        )
      : words,
    lands !== null && landingPart(zuluAfter(lands, at, now)),
  );
}

/** @param {ReturnType<typeof zuluAfter>} time */
const landingPart = ({ words, isNext }) =>
  h(
    "span",
    { class: "lands" },
    h("span", { class: "sr" }, ", landing\u00a0"),
    sign("landing"),
    words,
    isNext && h("span", { class: "sr" }, " the next day"),
  );

/**
 * The name of a route within a sentence: "via GIESN", "direct", or that of
 * its file, which may be any word.
 *
 * @param {string} name
 */
const viaWords = (name) =>
  /^(via |direct\b|route )/.test(name) ? name : `route ${name}`;

/**
 * What SimBrief's figures have and the page's don't: with its own way also the
 * procedures whose points it doesn't tell, which make that longer.
 *
 * @param {Flight} flight
 * @param {Plan} plan
 */
function withWords(flight, plan) {
  const { nm, procedures } = routeOf(flight, plan).simbrief ?? {};
  return listed([...((nm && procedures) || []), "wind"]);
}

/**
 * SimBrief's own way, time and fuel of a plan of its own, as far as it has
 * them, and the way only where it isn't the route's.
 *
 * @param {Flight} flight
 * @param {Plan} plan
 * @param {boolean} inHours
 */
function simbriefFigures(flight, plan, inHours) {
  const { nm, minutes, trip } = routeOf(flight, plan).simbrief ?? {};
  return [
    nm ? distance(nm) : "",
    typeof minutes === "number" ? clock(minutes, inHours) : "",
    typeof trip === "number" ? fuelText(trip, flight.fuelUnit) : "",
  ].filter(Boolean);
}

/**
 * Where a flight goes, both of whose airfields have a name.
 *
 * @param {Airfield} from
 * @param {Airfield} to
 */
const fromTo = (from, to) =>
  from.id === to.id
    ? `round flight from ${from.name}`
    : `${from.name} to ${to.name}`;

/**
 * What the time of a flight as planned is: SkyDemon's own, but not that of a
 * SimBrief plan, nor of another aircraft or power than the route's, which is
 * only this page's. In the wind it is what it would be without.
 *
 * @param {Flight} flight
 * @param {Plan} plan
 * @param {boolean} inHours see isInHours
 * @returns {Child}
 */
export function basisWords(flight, plan, inHours) {
  if (plan.still) {
    const time = shortClock(plan.still.minutes, inHours);
    // Less than an hour beside a time in hours keeps its unit.
    const still = inHours ? time : time.replace(/ min$/, "");
    // A phone has no room for all of it behind hours, nor a small one ever.
    const inside = h("span", { class: inHours ? "mins" : "ample" }, " in");
    // The narrowest has one line for it, which behind hours has less room.
    return [
      nb(still),
      inside,
      h("span", { class: "windless" }, " still\u00a0air"),
      inHours && h("span", { class: "calm" }, " calm"),
    ];
  }
  if (!flight.known || isOfSimBrief(flight, plan)) {
    return "in still air";
  }
  return flight.otherPower ? `at ${cut(plan.picks.power)}` : PLANNED;
}

/**
 * The way back to the plan: of a flight counted with another aircraft than
 * its own first to that one as planned, then to none. Its place is kept
 * while nothing is picked, or a pick would move the drawing: on a phone
 * beside the title, as the line of the aircraft has no room for it.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 */
export const undo = (app, flight, plan) =>
  link(
    "undo",
    "Back to the plan",
    () => {
      unpickPower(app, flight.id);
      if (!flight.known && plan.changed.length > 1) {
        const { aircraft } = plan.picks;
        app.flightState(flight.id).picks = { aircraft };
      } else {
        unpick(app, flight.id);
      }
      app.draw();
    },
    plan.changed.length > 0 ? "" : "unseen",
  );

/**
 * The aircraft: another one is picked in the drawing.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 */
export function craftLine(app, flight, plan) {
  const { id, name, registration } = craftOf(app, flight, plan);
  const { list, example } = app.state;
  const own = flight.known ? null : namedCraft(flight, plan);
  const isOther = aircraftOf(list, flight.planned.aircraft)?.kept === "other";
  const filling = fillingWords(plan);
  return h(
    "div",
    { class: "craft" },
    h(
      "p",
      null,
      // The first to go where a line has no room for all.
      h(
        "bdi",
        { class: classes(registration && filling && "model") },
        // The flight says that it is for the simulator.
        flight.simulatorOnly ? shortOf(name) : name,
      ),
      name && registration && " ",
      nb(registration, filling),
    ),
    // On a big screen the line has room for all, and nothing is behind it but
    // what the device keeps, which it would push into the next one.
    (app.room.big ? plan.changed.length > 0 || isOther : app.room.tablet) &&
      undo(app, flight, plan),
    own &&
      h(
        "p",
        { class: "other" },
        "Planned for ",
        own,
        flight.unknown === "cruise"
          ? ", which has no cruise in SkyDemon."
          : ", which isn't here.",
      ),
    isOther &&
      !example &&
      h(
        "p",
        {
          // Its place is kept, or picking another one would move the page.
          class: classes("other", id !== flight.planned.aircraft && "unseen"),
        },
        "This device keeps it with other values. ",
        // Those of the tab of a link are kept with the tab.
        !isByLink() &&
          link("keep-these", "Keep these values instead", () => {
            void keepAircraft(app, id);
          }),
      ),
  );
}

/**
 * What is in the tanks where that isn't the route's fuel, as in another
 * aircraft: the figures are of that. The fuel's card says how much.
 *
 * @param {Plan} plan
 */
const fillingWords = ({ changed, fuel }) =>
  changed.includes("aircraft") && fuel
    ? { route: "", picked: "", usual: ", usual fuel", full: ", full tanks" }[
        fuel.from
      ]
    : "";
