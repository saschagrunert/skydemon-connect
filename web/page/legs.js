/**
 * The legs: a line for each point, with the symbols of the drawing. A line
 * and its place in the drawing point at each other.
 */

/** @import { Flight, Plan, PlanPoint, PointKind } from "../planner.d.ts" */
/** @import { Place } from "../draw/types.d.ts" */
/** @import { App } from "./types.d.ts" */
/** @import { Child } from "./dom.js" */

import { symbolParts } from "../draw/sky.js";
import { h, s } from "./dom.js";
import { classes } from "./parts.js";
import { isCounted } from "./picks.js";
import { altitudeText, fuelUnit, miles, number, tenth } from "./text.js";

/**
 * The table.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 * @param {(nm: number | null) => void} probe has the drawing read out a
 *   place, null for none
 */
export function legsTable(app, flight, plan, probe) {
  const { points } = plan;
  const levels = points.some(({ leg }) => leg?.flightLevel);
  // Nobody may know what is in the tanks.
  const isFueled = points.some(({ left }) => left !== null);
  const table = h(
    "table",
    { class: isFueled ? "legs full" : "legs" },
    h(
      "thead",
      null,
      h(
        "tr",
        null,
        ["Point", levels ? "Level" : "ft", "°T", "NM"].map(heading),
        isCounted(plan) && heading("min"),
        isFueled && heading(`${fuelUnit(flight.fuelUnit)} left`),
      ),
    ),
    h(
      "tbody",
      null,
      points.map((point, i) =>
        h(
          "tr",
          {
            "data-leg": i,
            class: classes(
              i === points.length - 1 && "end",
              point.leg?.levelAtEnd && "late",
            ),
          },
          cells(point, flight, levels),
        ),
      ),
    ),
  );
  pointAt(app, table, plan, probe);
  return table;
}

/** @param {string} text */
const heading = (text) => h("th", { scope: "col" }, text);

/**
 * The line of a point. data-u is the figure's unit, for a screen where the
 * table's head has no room, see style.css.
 *
 * @param {PlanPoint} point
 * @param {Flight} flight
 * @param {boolean} levels whether the column has flight levels
 * @returns {Child}
 */
function cells(point, flight, levels) {
  const { leg, min, left } = point;
  return [
    h(
      "td",
      null,
      symbol(point.kind),
      h("b", null, point.id),
      h("span", null, point.name || KINDS[point.kind]),
    ),
    h(
      "td",
      { "data-u": leg && !leg.flightLevel ? " ft" : "" },
      leg &&
        (leg.flightLevel
          ? altitudeText(leg.levelFt, "FL")
          : inFeet(leg.levelFt, levels)),
      leg?.levelAtEnd && h("span", null, "by its end"),
    ),
    h(
      "td",
      { "data-u": "°T" },
      leg && leg.nm > 0 && String(leg.track).padStart(3, "0"),
    ),
    h("td", { "data-u": " NM" }, leg && miles(leg.nm)),
    min !== null && h("td", { "data-u": " min" }, min),
    left !== null &&
      h(
        "td",
        { "data-u": ` ${fuelUnit(flight.fuelUnit)} left` },
        fuelLeft(left),
      ),
  ];
}

/**
 * An altitude in feet, with its unit among flight levels.
 *
 * @param {number} ft
 * @param {boolean} levels
 */
const inFeet = (ft, levels) => (levels ? altitudeText(ft, "ft") : number(ft));

/**
 * What is left over a point, in amber where there is nothing any more.
 *
 * @param {number} left
 * @returns {Child}
 */
const fuelLeft = (left) =>
  left < 0 ? [h("i", { class: "dot amber" }), "0"] : tenth(left);

/** What to call a point without a name. */
const KINDS = /** @type {Record<PointKind, string>} */ ({
  Aerodrome: "Aerodrome",
  "Radio aid": "Radio aid",
  "Reporting point": "Reporting point",
  Waypoint: "Waypoint",
  Town: "Town",
  "User waypoint": "Your own point",
});

/** @param {PointKind} kind */
const symbol = (kind) =>
  s(
    "svg",
    {
      class: "ic",
      width: 18,
      height: 18,
      viewBox: "-9 -9 18 18",
      "aria-hidden": "true",
    },
    symbolParts(kind),
  );

/**
 * Has a line of the table show its place in the drawing: while the mouse
 * is over it, or from tap to tap.
 *
 * @param {App} app
 * @param {HTMLElement} table
 * @param {Plan} plan
 * @param {(nm: number | null) => void} probe
 */
function pointAt(app, table, { flown }, probe) {
  /** @param {number} row the line's index, -1 for none */
  const show = (row) => {
    probe(row < 0 ? null : flown.points[row].nm);
    markLeg(table, row);
  };
  table.addEventListener("click", (event) => {
    const row = rowOf(event);
    if (row) {
      const isOn = row.classList.contains("on");
      show(isOn && app.room.touch ? -1 : Number(row.dataset.leg));
    }
  });
  table.addEventListener("pointerover", (event) => {
    if (event.pointerType === "mouse") {
      const row = rowOf(event);
      show(row ? Number(row.dataset.leg) : -1);
    }
  });
  table.addEventListener("pointerleave", (event) => {
    if (event.pointerType === "mouse") {
      show(-1);
    }
  });
}

/**
 * The line of the table an event is of, null for its head.
 *
 * @param {Event} event
 */
const rowOf = ({ target }) =>
  target instanceof Element
    ? /** @type {HTMLElement | null} */ (target.closest("tr[data-leg]"))
    : null;

/**
 * Marks the line of a point, and no other.
 *
 * @param {ParentNode} table
 * @param {number} row the line's index, -1 for none
 */
export function markLeg(table, row) {
  table.querySelectorAll("tbody tr").forEach((line, i) => {
    line.classList.toggle("on", i === row);
  });
}

/**
 * The line for a place the drawing reads out: that of the point there, or
 * of the leg it is on, -1 for no place.
 *
 * @param {Plan} plan
 * @param {Place | null} place
 */
export function legAt({ flown }, place) {
  if (!place) {
    return -1;
  }
  // The place is finer than the points' distances.
  const near = place.point === null ? 0 : 0.05;
  return flown.points.findIndex(({ nm }) => nm >= place.nm - near);
}
