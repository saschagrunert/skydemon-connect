/**
 * Whether the maps have the aeronautical chart below: only once the pilot
 * turned that on, on this device, until they turn it off. Before that nothing
 * is asked of who has the chart.
 */

/** @import { ChartState } from "../draw/chart.js" */
/** @import { App } from "./types.d.ts" */

import { h } from "./dom.js";
import { mapButton } from "./mapwords.js";
import { away } from "./parts.js";
import { keepCharted, keptCharted } from "./store.js";

/** Whose chart it is, and where its mistakes are told, as they ask for. */
const OWNER = "https://www.openflightmaps.org/";
const MISTAKES =
  "https://docs.google.com/a/openflightmaps.org/forms/d/e/1FAIpQLSeBiqRbqioUaAp6H-FUtYMFduLGQmzOm1G3Dxyh2XALl5r3Nw/viewform";

/** Whose it is, in short. */
export const WHOSE = "© open flightmaps, OpenStreetMap";

/** What the browser didn't keep: it holds until the page is closed. */
let unkept = false;

/** Read each time, as another tab may have changed it. */
export const isCharted = () => keptCharted() || unkept;

/** @param {boolean} isOn */
export function setCharted(isOn) {
  unkept = !keepCharted(isOn) && isOn;
}

/**
 * The switch of the chart, on a map.
 *
 * @param {App} app
 * @param {string} name as button's in parts.js
 */
export const chartSwitch = (app, name) =>
  mapButton(
    name,
    {
      "aria-label": "Aeronautical chart",
      onclick: () => {
        setCharted(!isCharted());
        app.draw();
      },
    },
    "Chart",
  );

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

/** Whose the chart is, in full, and what it isn't for. */
export const creditPart = () =>
  h(
    "p",
    { class: "fine credit" },
    "© ",
    away(OWNER, "open flightmaps"),
    ", © ",
    away("https://www.openstreetmap.org/copyright", "OpenStreetMap"),
    " contributors, NASA. Not to navigate by. ",
    away(MISTAKES, "Report a mistake"),
  );
