/**
 * An aircraft in SkyDemon beside the same one in SimBrief, row by row:
 * what differs first, with by how much and why, then the rest.
 */

/** @import { AircraftPage, AircraftRow, Value } from "../planner.d.ts" */
/** @import { Child } from "./dom.js" */
/** @import { Room } from "./types.d.ts" */

import { h } from "./dom.js";
import { classes, dot } from "./parts.js";
import { altitudeText, listed, measure, signed, valueText } from "./text.js";

/**
 * What the rows are called: those of an altitude with it.
 *
 * @type {Record<AircraftRow["what"], (altitude: string) => string>}
 */
const NAMES = {
  type: () => "Type",
  registration: () => "Registration",
  "empty-weight": () => "Empty weight",
  "maximum-weight": () => "Maximum weight",
  "usable-fuel": () => "Usable fuel",
  cruise: (altitude) => "Cruise" + (altitude && ` at ${altitude}`),
  burn: () => "Burn in cruise",
  equipment: () => "Equipment",
  climb: (altitude) => "Climb" + (altitude && ` from sea level to ${altitude}`),
  descent: (altitude) => "Descent" + (altitude && ` from ${altitude}`),
  ceiling: () => "Ceiling",
  "seat-arms": () => "Seat arms",
  "tank-arms": () => "Tank arms",
  limits: () => "Balance limits",
};

/** @param {AircraftRow} row */
export const rowName = ({ what, levelFt }) =>
  NAMES[what](levelFt === null ? "" : altitudeText(levelFt, "ft"));

/**
 * Both side by side.
 *
 * @param {AircraftPage} page with both
 * @param {Room} room
 * @param {Child} limits what stands below the balance limits
 */
export function sideBySide({ rows, balance }, room, limits) {
  const of = (/** @type {AircraftRow["state"]} */ state) =>
    rows.filter((row) => row.state === state);
  const both = (/** @type {AircraftRow} */ row) => bothRow(row, room);
  return [
    group("Different", of("different").map(both), true),
    group("The same", of("same").map(both)),
    group("Only one of them knows", of("unknown").map(both)),
    skydemonsOwn(rows, balance, (row) =>
      h(
        "div",
        { class: "r whole" },
        name(row),
        value(row, "skydemon", false, null, noneOf(row, balance)),
        row.what === "limits" && limits,
      ),
    ),
  ];
}

/**
 * What SimBrief has no fields for, and what of it is still to be filled in
 * in SkyDemon, as of a starter aircraft.
 *
 * @param {AircraftRow[]} rows
 * @param {AircraftPage["balance"]} balance
 * @param {(row: AircraftRow) => Child} shown
 */
function skydemonsOwn(rows, balance, shown) {
  const own = rows.filter((row) => row.state === "only-skydemon");
  const empty = own.filter((row) => isEmpty(row, balance));
  const there = own.filter((row) => !empty.includes(row));
  return [
    group("Climb and balance", there.map(shown)),
    there.length > 0 &&
      h("p", { class: "fine" }, "SimBrief has no fields for these."),
    group("Still empty in SkyDemon", empty.map(shown)),
  ];
}

/**
 * Whether SkyDemon has a place for it, but nothing in it.
 *
 * @param {AircraftRow} row
 * @param {AircraftPage["balance"]} balance
 */
export const isEmpty = (row, balance) =>
  row.state === "only-skydemon" &&
  row.skydemon.length === 0 &&
  !isUnusable(row, balance);

/**
 * Whether they are balance limits that SkyDemon has, but which no arm can be
 * read of: why is said below them, see limitsPart.
 *
 * @param {AircraftRow} row
 * @param {AircraftPage["balance"]} balance
 */
const isUnusable = ({ what, skydemon }, balance) =>
  what === "limits" &&
  skydemon.length === 0 &&
  balance !== null &&
  balance.missing.every((one) => one.what !== "envelope");

/**
 * What stands for a value of SkyDemon's own that isn't there.
 *
 * @param {AircraftRow} row
 * @param {AircraftPage["balance"]} balance
 */
const noneOf = (row, balance) =>
  isUnusable(row, balance) ? "not usable here" : "not known";

/**
 * One of them alone. Of a plan alone, what SimBrief has no fields for isn't
 * shown: nothing of it is missing.
 *
 * @param {AircraftPage} page
 * @param {"skydemon" | "simbrief"} of whose
 * @param {Child} limits what stands below the balance limits
 */
export function alone({ rows, balance }, of, limits) {
  const one = (/** @type {AircraftRow} */ row) =>
    h(
      "div",
      { class: "r" },
      name(row),
      value(row, of, false, null, noneOf(row, balance)),
      row.what === "limits" && limits,
    );
  const shared = rows.filter((row) => row.state !== "only-skydemon");
  return of === "simbrief"
    ? group("From SimBrief", shared.map(one), true)
    : [
        group("From SkyDemon", shared.map(one), true),
        skydemonsOwn(rows, balance, one),
      ];
}

/**
 * Rows below a head, nothing for none. The first ones' head is for a
 * screen reader alone: the columns' heads stand above them.
 *
 * @param {string} title
 * @param {Child[]} rows
 * @param {boolean} [first]
 */
const group = (title, rows, first = false) =>
  rows.length > 0 && [h("h3", { class: first ? "sr" : null }, title), rows];

/**
 * @param {AircraftRow} row
 * @param {Room} room
 */
function bothRow(row, room) {
  const differs = row.state === "different";
  // A PC has a column for it. Else it stands at SimBrief's value, and the
  // reason below.
  const inline = differs && !room.roomy;
  const [theirs, more] = inline ? parted(row) : [row, ""];
  return h(
    "div",
    { class: "r" },
    name(row),
    value(row, "skydemon", !room.big),
    value(theirs, "simbrief", !room.big, inline && badge(row)),
    differs &&
      h(
        "div",
        { class: "why" },
        room.roomy && badge(row),
        h("span", null, [more, reason(row)].filter(Boolean).join(", ")),
      ),
  );
}

/**
 * Why a value differs, or what that means. The maximum weight matters most:
 * SimBrief may plan with more than the aircraft may weigh.
 *
 * @param {AircraftRow} row
 */
const reason = (row) =>
  row.note || (isTooHeavy(row) ? "more than SkyDemon allows" : "");

/** @param {AircraftRow} row */
const isTooHeavy = ({ what, difference }) =>
  what === "maximum-weight" && (difference ?? 0) > 0;

/**
 * A row's name.
 *
 * @param {AircraftRow} row
 */
const name = (row) => h("div", { class: "k" }, rowName(row));

/**
 * SimBrief's side of a row that differs without its second value, which
 * goes down to the reason, as the difference takes its place. Of an
 * airspeed it is only that it is true, as SkyDemon's.
 *
 * @param {AircraftRow} row
 * @returns {[AircraftRow, string]}
 */
function parted(row) {
  const [first, ...rest] = row.simbrief;
  if (rest.length === 0 || row.what === "climb") {
    return [row, ""];
  }
  const more = row.what === "cruise" ? "" : rest.map(valueText).join(", ");
  return [{ ...row, simbrief: [first] }, more];
}

/**
 * A program's value: the figure, and small what else is told of it.
 *
 * @param {AircraftRow} row
 * @param {"skydemon" | "simbrief"} of
 * @param {boolean} narrow
 * @param {Child} [beside]
 * @param {string} [none] what stands for no value
 */
function value(row, of, narrow, beside = null, none = "not known") {
  const program = h(
    "span",
    { class: "sr" },
    of === "skydemon" ? "SkyDemon: " : "SimBrief: ",
  );
  if (row[of].length === 0) {
    return h("div", { class: "val none" }, program, none);
  }
  const [figure, small] = figures(row.what, row[of], narrow);
  const note = of === "simbrief" && row.state === "same" ? row.note : "";
  return h(
    "div",
    { class: "val" },
    program,
    h("span", null, figure),
    [small, note].filter(Boolean).map((text) => h("small", null, text)),
    beside,
  );
}

/**
 * Values in two texts: the figure, and what stands small beside it.
 *
 * @param {AircraftRow["what"]} what
 * @param {Value[]} values
 * @param {boolean} narrow
 * @returns {[string, string]}
 */
export function figures(what, values, narrow) {
  switch (what) {
    case "seat-arms":
    case "tank-arms":
      return [listed(values.map(figureOf)), measure(values[0]).unit];
    case "limits":
      return [values.map(figureOf).join(" to "), measure(values[0]).unit];
    case "climb":
    case "descent":
      return [values.map(valueText).join(", "), ""];
    default: {
      const [first, ...rest] = values.map(valueText);
      const small = rest.join(", ");
      // "true" is said by SkyDemon's column where there is room for it.
      return [first, narrow ? small.replace(/^true(, )?/, "") : small];
    }
  }
}

/** @param {Value} value */
const figureOf = (value) => measure(value).figure;

/**
 * By how much SimBrief's value differs.
 *
 * @param {AircraftRow} row
 */
function badge(row) {
  const { difference, skydemon } = row;
  const heavy = isTooHeavy(row);
  return h(
    "b",
    { class: classes("badge", heavy && "full") },
    !heavy && dot(),
    difference === null
      ? "differs"
      : signed(difference, (size) =>
          valueText({ number: size, unit: skydemon[0].unit, text: "" }),
        ),
  );
}
