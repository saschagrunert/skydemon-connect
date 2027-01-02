/**
 * The legs: a line for each point, with the symbols of the drawing. A line
 * and its place in the drawing point at each other.
 */

/**
 * @import {
 *   Flight,
 *   LegWind,
 *   Plan,
 *   PlanPoint,
 *   PlanProcedure,
 *   PointKind,
 *   RoutePoint,
 * } from "../planner.d.ts"
 */
/** @import { Place } from "../draw/types.d.ts" */
/** @import { App, State } from "./types.d.ts" */
/** @import { Child } from "./dom.js" */

import { symbolParts } from "../draw/sky.js";
import { windText } from "../draw/words.js";
import { h, s } from "./dom.js";
import { classes, dot, heard } from "./parts.js";
import {
  altitudeText,
  fuelUnit,
  miles,
  number,
  shortClock,
  tenth,
} from "./text.js";

/**
 * The table: each leg's altitude, quieter where it is that of the leg before,
 * and below it the least one by the ground, amber where the leg is lower, the
 * elevations of the airfields, that of the first where it has no leg, and
 * the time since the takeoff, as in the EFB app's pilot log.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 * @param {boolean} inHours whether the flight's times are, see isInHours
 * @param {(nm: number | null) => void} probe has the drawing read out a
 *   place, null for none
 */
export function legsTable(app, flight, plan, inHours, probe) {
  const { points, procedures } = plan;
  const levels = points.some(({ leg }) => leg?.flightLevel);
  const isWindy = points.some(({ leg }) => leg?.wind);
  // Neither without an aircraft nor in too strong a wind.
  const isTimed = points.some(({ min }) => min !== null);
  const isLow = points.every(
    ({ leg }) => !leg || (leg.flightLevel && leg.levelFt < 10_000),
  );
  const isHigh = points.some(
    ({ leg }) => leg && !leg.flightLevel && leg.levelFt >= 10_000,
  );
  // Nobody may know what is in the tanks.
  const isFueled = points.some(({ left }) => left !== null);
  const columns = 3 + [isWindy, isTimed, isFueled].filter(Boolean).length;
  const table = h(
    "table",
    {
      // What of it needs room: figures of three digits, feet of five, and the
      // wind, but not a flight level of two.
      class: classes(
        "legs",
        isFueled && "full",
        isWindy && "windy",
        isLow && "low-levels",
        isHigh && "high",
        isLong(points.map(({ leg }) => leg?.nm)) && "long-nm",
        isLong(points.map(({ left }) => left)) && "long-left",
      ),
    },
    h(
      "thead",
      null,
      h(
        "tr",
        null,
        heading("point", "Point"),
        heading("alt", levels ? "Level" : "ft"),
        isWindy && heading("blows", "Wind"),
        heading("nm", "NM"),
        isTimed && heading("since", "Over"),
        isFueled && heading("left", `${fuelUnit(flight.fuelUnit)}\u00a0left`),
      ),
    ),
    h(
      "tbody",
      null,
      points.map((point, i) => {
        const before = points[i - 1];
        const begins = procedures.find(
          ({ kind }) => kind === point.procedure && kind !== before?.procedure,
        );
        return [
          begins && procedureLine(begins, columns, isLeft(points, i)),
          fisLines(point, columns, isLeft(points, i)),
          h(
            "tr",
            {
              "data-leg": i,
              class: classes(
                i === points.length - 1 && "end",
                point.extra && "extra",
                isLeft(points, i + 1) && "dashed",
              ),
            },
            cells(point, flight, { levels, isWindy, before, inHours }),
          ),
          fieldLine(point, columns, isLeft(points, i + 1)),
        ];
      }),
    ),
  );
  writeLeasts(table, points);
  pointAt(app, table, plan, probe);
  return table;
}

/**
 * Writes the least altitude of each leg by the ground into the table, once that
 * is loaded: amber where the leg is lower.
 *
 * @param {ParentNode} table
 * @param {PlanPoint[]} points
 */
export function writeLeasts(table, points) {
  const levels = points.some(({ leg }) => leg?.flightLevel);
  table.querySelectorAll("tr[data-leg] .alt").forEach((cell, i) => {
    const { leg } = points[i];
    cell.querySelector(".least")?.remove();
    if (leg && leg.leastFt !== null) {
      cell.insertBefore(
        h(
          "span",
          { class: classes("least", leg.heightFt < leg.leastFt && "low") },
          h(
            "span",
            { class: "sr" },
            "1,000\u00a0ft above the highest near it is\u00a0",
          ),
          h("span", { "aria-hidden": "true" }, "≥\u2009"),
          inFeet(leg.leastFt, levels),
        ),
        cell.querySelector(".field"),
      );
    }
  });
}

/**
 * Whether the file for SkyDemon hasn't got the leg to a point: it goes straight
 * between those of the SID or the STAR that it has.
 *
 * @param {PlanPoint[]} points
 * @param {number} i
 */
const isLeft = (points, i) =>
  Boolean(points[i]?.extra || (points[i] && points[i - 1]?.extra));

/**
 * The line above the points of a SID or a STAR of SimBrief's plan, e.g. "SID
 * LAVAA5 to BBBBB, runway 10R".
 *
 * @param {PlanProcedure} procedure
 * @param {number} columns
 * @param {boolean} dashed
 */
const procedureLine = ({ kind, name, ends, runway }, columns, dashed) =>
  h(
    "tr",
    { class: classes("by", dashed && "dashed") },
    h(
      "th",
      { colspan: columns, scope: "colgroup" },
      h("b", null, `${kind} ${name}`),
      ends && ` ${ends}`,
      runway && `, runway\u00a0${runway}`,
    ),
  );

/**
 * The stations of the FIS on the leg to a point, above its line, e.g. "Langen
 * Information 125.100 after 12 NM".
 *
 * @param {PlanPoint} point
 * @param {number} columns
 * @param {boolean} dashed
 */
const fisLines = ({ leg }, columns, dashed) =>
  leg?.fis.map(({ name, mhz, after }) =>
    radioLine(
      [
        name ? [`${name} `, tuned(mhz)] : "No FIS known",
        after > 0 && ` after\u00a0${miles(after)}\u00a0NM`,
      ],
      columns,
      dashed && "dashed",
    ),
  );

/**
 * The frequencies of an airfield, below its line.
 *
 * @param {PlanPoint} point
 * @param {number} columns
 * @param {boolean} dashed
 */
const fieldLine = ({ leg, radio }, columns, dashed) =>
  radio.length > 0 &&
  radioLine(
    radio.map(({ kind, mhz }) => [`${kind} `, tuned(mhz), " "]),
    columns,
    // The last point's: only the first has no leg to it.
    leg ? "end" : dashed && "dashed",
  );

/**
 * @param {Child} words
 * @param {number} columns
 * @param {string | false} way what its part of the line from symbol to symbol is
 */
const radioLine = (words, columns, way) =>
  h(
    "tr",
    { class: classes("by radio", way) },
    h(
      "th",
      { colspan: columns, role: "cell" },
      s(
        "svg",
        {
          class: "waves",
          width: 12,
          height: 12,
          viewBox: "0 0 12 12",
          "aria-hidden": "true",
        },
        s("path", {
          d: "M3.6 8.4a3.4 3.4 0 0 1 0-4.8M8.4 3.6a3.4 3.4 0 0 1 0 4.8",
        }),
        s("path", { d: "M1.8 10.2a6 6 0 0 1 0-8.4M10.2 1.8a6 6 0 0 1 0 8.4" }),
        s("circle", { cx: 6, cy: 6, r: 1 }),
      ),
      words,
    ),
  );

/** @param {string[]} mhz */
const tuned = (mhz) => h("b", null, mhz.join(" / "));

/**
 * Whether a plan has any frequency, and so what its legs say of them.
 *
 * @param {Plan} plan
 */
export const hasRadio = ({ points }) =>
  points.some(({ leg, radio }) => radio.length > 0 || leg?.fis.length);

/**
 * Whether a column has a figure of three digits.
 *
 * @param {(number | null | undefined)[]} figures
 */
const isLong = (figures) => figures.some((figure) => (figure ?? 0) >= 99.5);

/**
 * Whether the leg to a point is at another altitude than the one before it,
 * if there is one.
 *
 * @param {PlanPoint | undefined} before
 * @param {PlanPoint} point
 */
const isChange = (before, { leg }) =>
  leg !== null &&
  (before?.leg?.levelFt !== leg.levelFt ||
    before.leg.flightLevel !== leg.flightLevel);

/**
 * @param {string} name its column's class
 * @param {string} text
 */
const heading = (name, text) => h("th", { class: name, scope: "col" }, text);

/**
 * The line of a point. data-u is the figure's unit, for a screen where the
 * table's head has no room, but for an altitude's, see inFeet, and data-name
 * what the second line begins with where the first cuts it, see style/legs.css.
 * What a point with a code is stands there only for a screen reader: its
 * symbol tells the others. The point is what each figure of the line is of.
 *
 * @param {PlanPoint} point
 * @param {Flight} flight
 * @param {object} its
 * @param {boolean} its.levels whether the column has flight levels
 * @param {boolean} its.isWindy whether there is a column of the wind
 * @param {PlanPoint | undefined} its.before the point before it
 * @param {boolean} its.inHours as of clock
 * @returns {Child}
 */
function cells(point, flight, { levels, isWindy, before, inHours }) {
  const { leg, fieldFt, min, left } = point;
  const isOther = isChange(before, point);
  return [
    h(
      "td",
      { class: "point", role: "rowheader" },
      symbol(point.kind),
      h("b", null, point.id),
      point.name
        ? h("span", { "data-name": point.id, class: "named" }, point.name)
        : h(
            "span",
            {
              "data-name": point.id,
              class: isCode(point) && "known sr",
            },
            kindOf(point),
          ),
    ),
    h(
      "td",
      { class: classes("alt", leg && !isOther && "as-before"), "data-u": "" },
      leg && [
        // A takeoff climbs from there anyway.
        isOther &&
          before?.leg &&
          leg.levelAtEnd &&
          lateSign(leg.levelFt > before.leg.levelFt),
        leg.flightLevel
          ? altitudeText(leg.levelFt, "FL")
          : inFeet(leg.levelFt, levels),
        isOther &&
          before?.leg &&
          leg.levelAtEnd &&
          h("small", { class: "sr" }, " from its start"),
      ],
      fieldFt !== null &&
        h(
          "span",
          { class: "field" },
          h("span", { class: "elev" }, heard("elev.\u00a0", "Elevation\u00a0")),
          inFeet(fieldFt, levels),
        ),
    ),
    isWindy &&
      h("td", { class: "blows", "data-u": "" }, leg?.wind && windOf(leg.wind)),
    h("td", { class: "nm", "data-u": " NM" }, leg && miles(leg.nm)),
    min !== null &&
      h(
        "td",
        { class: "since", "data-u": "" },
        leg && `+${shortClock(min, inHours)}`,
      ),
    left !== null &&
      h(
        "td",
        { class: "left", "data-u": ` ${fuelUnit(flight.fuelUnit)} left` },
        fuelLeft(left),
      ),
  ];
}

/**
 * Before the altitude of a leg that begins with the climb or the descent to it:
 * else that is over by then.
 *
 * @param {boolean} isUp
 */
const lateSign = (isUp) =>
  s(
    "svg",
    {
      class: "slope",
      width: 11,
      height: 9,
      viewBox: "0 0 11 9",
      "aria-hidden": "true",
    },
    s("path", { d: isUp ? "M1 8 5 1.5H10" : "M1 1 5 7.5H10" }),
  );

/**
 * The wind along a leg: how many knots it gives, to the right, or takes, to
 * the left, and below that where it is from and how strong.
 *
 * @param {LegWind} wind
 * @returns {Child}
 */
const windOf = ({ tail, ...wind }) => [
  Math.abs(tail) > 1 &&
    s(
      "svg",
      {
        class: tail > 0 ? "tail" : "against",
        width: 7,
        height: 9,
        viewBox: "0 0 7 9",
        "aria-hidden": "true",
      },
      s("path", { d: tail > 0 ? "M7 4.5 0 0V9Z" : "M0 4.5 7 0V9Z" }),
    ),
  number(Math.abs(tail)),
  h(
    "span",
    { class: "sr" },
    tail > 0 ? " kt tail" : tail < 0 ? " kt head" : " kt",
  ),
  h("span", null, windText(wind)),
];

/**
 * An altitude in feet, with its unit among flight levels where there is room,
 * and where the table's head has none, see style/legs.css: there it is right
 * behind the figure, whatever stands below that.
 *
 * @param {number} ft
 * @param {boolean} levels
 * @returns {Child}
 */
const inFeet = (ft, levels) => [
  number(ft),
  h("small", { class: classes("unit", !levels && "headed") }, " ft"),
];

/**
 * What is left over a point, marked where there is nothing any more, and
 * without its tenths where there is no room for them, see style/legs.css.
 *
 * @param {number} left
 * @returns {Child}
 */
const fuelLeft = (left) =>
  left < 0
    ? [dot("red"), "0"]
    : [
        h("b", { class: "tenths" }, tenth(left)),
        h("b", { class: "whole" }, number(Math.round(left))),
      ];

/**
 * The points of a plan without a name. That of a town comes a while after
 * its route, see Listing.towns, unless none came before.
 *
 * @param {State} state
 * @param {PlanPoint[]} points
 */
export const unnamed = ({ list, townless }, points) =>
  points.filter(
    ({ coded, kind }) => !coded && (kind !== "Town" || !list.towns || townless),
  );

/**
 * Has a name too long for its cell stand in full below, as those of airfields
 * do beside their codes, and what has a word too long for the room there below
 * all of the line.
 *
 * @param {HTMLElement} legs
 */
export function fitNames(legs) {
  /** @type {NodeListOf<HTMLElement>} */
  const all = legs.querySelectorAll("tr[data-leg]");
  const rows = [...all];
  rows.forEach((row) => row.classList.remove("clipped", "under"));
  // Measured all at once, as each change has the table laid out anew.
  const isCut = rows.map((row) => {
    const name = row.querySelector("b");
    return name !== null && name.scrollWidth > name.clientWidth;
  });
  rows.forEach((row, i) => {
    row.classList.toggle("clipped", isCut[i]);
    row.querySelector(".known")?.classList.toggle("sr", !isCut[i]);
  });
  const names = rows.map((row) =>
    row.querySelector("td:first-child > span:not(.sr)"),
  );
  const isUnder = names.map(
    // The first has no leg, and so the room beside it, too.
    (name, i) => i > 0 && name !== null && name.scrollWidth > name.clientWidth,
  );
  rows.forEach((row, i) => row.classList.toggle("under", isUnder[i]));
  const heights = names.map((name) => name?.clientHeight ?? 0);
  rows.forEach((row, i) =>
    row.style.setProperty("--under", isUnder[i] ? `${heights[i]}px` : null),
  );
}

/**
 * Whether a point is called by a code, whose symbol tells what it is, and not
 * by a name of a town's or the pilot's own.
 *
 * @param {PlanPoint} point
 */
const isCode = ({ coded, id, kind }) =>
  coded && kind !== "Town" && kind !== "User waypoint" && /^[A-Z\d]+$/.test(id);

/**
 * What to call a point without a name, e.g. "Waypoint near Limburg".
 *
 * @param {Pick<PlanPoint, "kind" | "near">} point
 */
export const kindOf = ({ kind, near }) =>
  near ? `${KINDS[kind]} near ${near}` : KINDS[kind];

/** @see kindOf */
const KINDS = /** @type {Record<PointKind, string>} */ ({
  Aerodrome: "Aerodrome",
  "Radio aid": "Radio aid",
  "Reporting point": "Reporting point",
  Waypoint: "Waypoint",
  Town: "Town",
  "User waypoint": "Your own point",
});

/** @param {PointKind} kind */
export const symbol = (kind) =>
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
 * What a point is called, and what it is where it has no name beside its code.
 *
 * @param {RoutePoint} point
 * @param {string} [near] see PlanPoint.near
 */
export const called = ({ id, name, kind }, near = "") =>
  h(
    "span",
    { class: "called" },
    h("b", null, id),
    " ",
    h("small", null, name || kindOf({ kind, near })),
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
      const isOn = row.classList.contains("on") && app.room.touch;
      show(isOn ? -1 : Number(row.dataset.leg));
      if (!isOn) {
        showReading(row);
      }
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
 * Has what the drawing reads out be seen, where that is a little above the
 * screen: not where the line tapped would leave it below for that.
 *
 * @param {HTMLElement} row
 */
function showReading(row) {
  const reading = document.querySelector(".hero .fd-readout");
  const bar = document.querySelector(".bar");
  if (!reading) {
    return;
  }
  const above = 8 - reading.getBoundingClientRect().top;
  const below =
    window.innerHeight -
    (bar?.clientHeight ?? 0) -
    row.getBoundingClientRect().bottom;
  if (above > 0 && above <= below) {
    window.scrollBy({ top: -above });
  }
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
  table.querySelectorAll("tr[data-leg]").forEach((line, i) => {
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
