/**
 * The aeronautical chart below the maps: whose it is, and what a map says where
 * it has none.
 */

/** @import { ChartState } from "../draw/chart.js" */

import { h } from "./dom.js";
import { away } from "./parts.js";

/** Whose chart it is, and where its mistakes are told, as they ask for. */
const OWNER = "https://www.openflightmaps.org/";
const MISTAKES =
  "https://docs.google.com/a/openflightmaps.org/forms/d/e/1FAIpQLSeBiqRbqioUaAp6H-FUtYMFduLGQmzOm1G3Dxyh2XALl5r3Nw/viewform";

/** Whose it is, in short. */
export const WHOSE = "© open flightmaps, OpenStreetMap";

/**
 * What a map says of its chart, or why none is seen.
 *
 * @param {HTMLElement} element
 * @param {ChartState} state
 * @param {{ far: string, there?: string }} words what to do where it is seen
 *   from too far away, and what it says of one that is there
 */
export function tellChart(element, state, { far, there = "" }) {
  const words = {
    off: "",
    coming: "",
    far,
    there,
    none: "No chart here",
    lost: "The chart didn't come",
  }[state];
  element.classList.toggle("whose", words === there);
  element.hidden = words === "";
  element.textContent = words;
}

/** Whose the chart is, in full. */
export const chartOwners = () => [
  "© ",
  away(OWNER, "open flightmaps"),
  ", © ",
  away("https://www.openstreetmap.org/copyright", "OpenStreetMap"),
  " contributors, NASA",
];

/** The same below the large map, and what it isn't for. */
export const creditPart = () =>
  h(
    "p",
    { class: "fine credit" },
    chartOwners(),
    ". Not to navigate by. ",
    away(MISTAKES, "Report a mistake"),
  );
