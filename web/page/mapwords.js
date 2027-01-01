/** What the small map and the large one have in common, but their drawing. */

/** @import { Flight, Plan, RouteMap } from "../planner.d.ts" */
/** @import { Box } from "../draw/types.d.ts" */
/** @import { View } from "../draw/view.js" */
/** @import { Attributes, Child } from "./dom.js" */
/** @import { App } from "./types.d.ts" */

import { isLeftFreer } from "../draw/view.js";
import { h, s } from "./dom.js";
import { STEP } from "./looking.js";
import { picksOf } from "./picks.js";
import { CallError } from "./planner.js";

/** How far from the edge of a map what is on it is, and its symbols, px. */
const APART = 16;

/**
 * What the routes are called, by their ids.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 * @returns {Map<string, string>}
 */
export function namesOf(app, flight, plan) {
  const { air } = app.flightState(flight.id);
  const choices =
    app.planner?.choices(flight, "route", picksOf(plan), air) ?? [];
  return new Map(choices.map(({ id, name }) => [id, name]));
}

/**
 * What a screen reader calls a map.
 *
 * @param {Flight} flight
 * @param {string} [route] what the route picked is called
 */
export function labelOf({ title }, route) {
  // A flight's only route is called as the flight itself.
  return `Map of ${title}${route && route !== title ? `, ${route}` : ""}`;
}

/**
 * Whether a tap was on another route, which picks that.
 *
 * @param {Event} event
 */
export const isOnRoute = ({ target }) =>
  target instanceof Element && target.closest(".fd-map-hit") !== null;

/**
 * Where what is on a map is, from its corner.
 *
 * @param {Element} map
 * @param {Element[]} things
 * @returns {Box[]}
 */
export function boxesIn(map, ...things) {
  const { left: west, top: north } = map.getBoundingClientRect();
  return things
    .map((thing) => thing.getBoundingClientRect())
    .filter(({ width }) => width > 0)
    .map(({ left, top, right, bottom }) => ({
      left: left - west,
      top: top - north,
      right: right - west,
      bottom: bottom - north,
    }));
}

/**
 * Puts the buttons of a map into its upper corner that covers less of the
 * routes, and what it says of its chart into its lower one.
 *
 * @param {RouteMap} map all of it
 * @param {HTMLElement} element
 * @param {HTMLElement} tools
 * @param {HTMLElement} note
 */
export function arrange(map, { clientWidth, clientHeight }, tools, note) {
  for (const [thing, isTop] of /** @type {const} */ ([
    [tools, true],
    [note, false],
  ])) {
    const size = {
      width: (thing.offsetWidth + APART) / clientWidth,
      height: (thing.offsetHeight + APART) / clientHeight,
    };
    const isLeft = isLeftFreer(map, size, isTop);
    thing.classList.toggle("on-left", isLeft);
    thing.classList.toggle("on-right", !isLeft);
  }
}

/**
 * A button on a map.
 *
 * @param {string} name as button's in parts.js
 * @param {Attributes} attributes
 * @param {Child} content
 */
export const mapButton = (name, attributes, content) =>
  h(
    "button",
    { type: "button", class: "on-map", "data-do": name, ...attributes },
    content,
  );

/**
 * The buttons that look closer, and that see more, and what says which of them
 * does nothing by now.
 *
 * @param {(times: number) => void} zoom so many times closer
 */
export function zoomButtons(zoom) {
  /** @type {(name: string, label: string, d: string, times: number) => HTMLElement} */
  const button = (name, label, d, times) =>
    mapButton(
      name,
      { "aria-label": label, onclick: () => zoom(times) },
      sign(d),
    );
  const closer = button("closer", "Look closer", "M8 3.5v9M3.5 8h9", STEP);
  const further = button("further", "See more", "M3.5 8h9", 1 / STEP);
  return {
    buttons: [closer, further],
    /** @type {(view: View, least: number) => void} */
    tell({ share }, least) {
      closer.setAttribute("aria-disabled", String(share <= least));
      further.setAttribute("aria-disabled", String(share >= 1));
    },
  };
}

/**
 * The sign of such a button.
 *
 * @param {string} d its path, on 16 by 16
 */
export const sign = (d) =>
  s(
    "svg",
    { width: 16, height: 16, viewBox: "0 0 16 16", "aria-hidden": "true" },
    s("path", { d }),
  );

/**
 * Draws a map at any time, also while its flight is closed for other files:
 * once these are open, the page is drawn with them.
 *
 * @param {() => void} draw
 */
export function unlessGone(draw) {
  try {
    draw();
  } catch (error) {
    if (!(error instanceof CallError && error.problem.code === "gone")) {
      throw error;
    }
  }
}
