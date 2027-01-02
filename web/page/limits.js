/**
 * What the figures of a flight don't have in them, and what nobody has checked,
 * below the drawing.
 */

/** @import { Flight, Plan, Spaces } from "../planner.d.ts" */
/** @import { App } from "./types.d.ts" */
/** @import { Child } from "./dom.js" */

import { isBlown } from "../draw/scene.js";
import { alternateName, uncounted } from "./alternate.js";
import { some } from "./balance.js";
import { isComing } from "./byitself.js";
import { h } from "./dom.js";
import { fold } from "./fold.js";
import { forSimBrief } from "./handover.js";
import { nb } from "./parts.js";
import { isCounted, picksOf, routeOf } from "./picks.js";
import { cut, zuluOfDay } from "./text.js";

/**
 * Whether what is said of a flight is that of one with a forecast: also while
 * that is on its way, so that nothing moves for it.
 *
 * @param {App} app
 * @param {Flight} flight
 */
export const hasWindWords = (app, flight) =>
  app.flightState(flight.id).air !== null || isComing(flight.id);

/**
 * What the figures don't have in them, and what nobody has checked: folded but
 * for the latter, but on a big screen.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 * @param {Spaces | null} spaces
 * @param {boolean} hasNotams whether its NOTAMs came, whose areas the drawing
 *   has then
 * @param {number | null} activeAt as of when it has which areas are active, as
 *   paper doesn't get that again
 */
export const limitsPart = (app, flight, plan, spaces, hasNotams, activeAt) =>
  fold(app, "limits", {
    tag: "div",
    of: "limits",
    head: (open) =>
      !app.room.big && open(uncheckedWords(app, flight, plan, spaces)),
    more: limitsWords(
      app,
      flight,
      plan,
      spaces,
      activeAt !== null
        ? ` Active areas as of ${zuluOfDay(activeAt, Date.now())}.`
        : !hasNotams && spaces?.spaces.length
          ? BARE
          : "",
    ),
  });

/**
 * What nobody has checked.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 * @param {Spaces | null} spaces
 * @returns {Child}
 */
function uncheckedWords(app, flight, plan, spaces) {
  const isKnown = spaces?.known === true && spaces.gaps.length === 0;
  const isPartly = spaces?.known === true && spaces.spaces.length > 0;
  const balance = uncheckedBalance(app, flight, plan);
  return [
    "Not checked: ",
    balance && [balance, ", "],
    isCounted(plan) &&
      plan.fields.some(({ sums }) => !sums.ends[0]?.needM) &&
      "runways, ",
    // The ground, and the obstacles known, are no check of what stands on it.
    plan.terrain.highest === null ? "terrain" : "obstacles",
    !isKnown && (isPartly ? ", airspace on a part of the way" : ", airspace"),
    ".",
    // Nor is that a check.
    isKnown && " Airspace: a hint.",
  ];
}

/** What the airspace drawn lacks, until the pilot gets them. */
const BARE = " The airspace is without NOTAMs.";

/**
 * What the figures don't have in them.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 * @param {Spaces | null} spaces
 * @param {string} sky what there is to say of the airspace drawn
 * @returns {Child}
 */
function limitsWords(app, flight, plan, spaces, sky) {
  // With the reserves the alternate is counted, too, or a note tells of it.
  const isNeeded = plan.flown.needed !== null;
  const route = routeOf(flight, plan);
  const { alternate } = route;
  // Else it is what opens this.
  const unchecked = app.room.big
    ? uncheckedWords(app, flight, plan, spaces)
    : "";
  const isWindyNext = hasWindWords(app, flight);
  const left = [
    !isNeeded && "reserve",
    ...uncounted(plan.flown).map(({ brief }) => brief),
    // What the drawing's last line has no room for in the wind.
    isWindyNext ? "the last 1,000\u00a0ft" : "circuit",
  ];
  const checks = isCounted(plan)
    ? [
        `Not counted: ${left.filter(Boolean).join(", ")}`,
        !isNeeded &&
          alternate && [", alternate ", nb(alternateName(alternate))],
        ". ",
        unchecked,
        sky,
        " SkyDemon's own figures decide.",
      ]
    : [unchecked, sky];
  // A big screen has it at the button.
  const others = app.room.big
    ? ""
    : forSimBrief(app, flight, plan, isWindyNext);
  return [
    // What the drawing has no room for, see #fit of plan.js.
    h("p", { class: "reads" }),
    checks,
    // The space is for paper, which has them in one paragraph.
    others && [" ", h("br"), others],
  ];
}

/**
 * Whose balance isn't checked: "balance" for the flight's own, or, of the
 * choices beside it, e.g. "balance of D-EYYY", as their rows don't tell it.
 * Null where all are.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 * @returns {Child}
 */
function uncheckedBalance(app, flight, plan) {
  const { planner } = app;
  if (plan.balance?.state === "unknown" || isBlown(plan.flown)) {
    return "balance";
  }
  // As the drawing has it, see sceneOf: in still air no departure is asked for.
  const { question: asked, air } = app.flightState(flight.id);
  const question =
    (asked === "departure" && !air ? null : asked) ??
    flight.questions[0] ??
    null;
  // At another time it is as balanced.
  if (!planner || !question || question === "departure" || !isCounted(plan)) {
    return null;
  }
  const names = planner
    .choices(flight, question, picksOf(plan))
    .filter(({ balance }) => balance === "unknown")
    .map(({ name }) => cut(name));
  return names.length > 0 ? ["balance of ", nb(some(names))] : null;
}
