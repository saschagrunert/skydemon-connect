/**
 * An aircraft in SkyDemon beside the same one in SimBrief, row by row:
 * what differs first, with by how much and why, then the rest.
 */

/** @import { AircraftPage, AircraftRow, Value } from "../planner.d.ts" */
/** @import { Child } from "./dom.js" */
/** @import { Look, Room } from "./types.d.ts" */

import { h } from "./dom.js";
import { classes, dot } from "./parts.js";
import { altitudeText, signed, valueText } from "./text.js";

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
  "taxi-fuel": () => "Taxi fuel",
  cruise: (altitude) => "Cruise" + (altitude && ` at ${altitude}`),
  burn: () => "Burn in cruise",
  equipment: () => "Equipment",
};

/** @param {AircraftRow} row */
export const rowName = ({ what, levelFt }) =>
  NAMES[what](levelFt === null ? "" : altitudeText(levelFt, "ft"));

/**
 * Both side by side. What is the same, or about, stands folded: that it is,
 * says enough.
 *
 * @param {AircraftPage} page with both
 * @param {Room} room
 * @param {Look} look
 */
export function sideBySide({ rows }, room, look) {
  const of = (/** @type {AircraftRow["state"]} */ state) =>
    rows.filter((row) => row.state === state).map((row) => bothRow(row, room));
  return [
    group("Different", of("different"), true),
    samePart(of("same"), of("about"), look),
    group("Only one of them knows", of("unknown")),
  ];
}

/**
 * How many are the same, and how many about.
 *
 * @param {number} same
 * @param {number} about
 */
export function sameWords(same, about) {
  const are = (/** @type {number} */ count) => (count === 1 ? "is" : "are");
  if (about === 0) {
    return `${same} ${are(same)} the same`;
  }
  return same === 0
    ? `${about} ${are(about)} about the same`
    : `${same} ${are(same)} the same, ${about} about the same`;
}

/**
 * @param {Child[]} same
 * @param {Child[]} about
 * @param {Look} look
 */
function samePart(same, about, look) {
  if (same.length + about.length === 0) {
    return null;
  }
  const part = h(
    "details",
    {
      class: "same",
      open: look.same,
      ontoggle: () => {
        look.same = part.open;
      },
    },
    h("summary", { "data-do": "same" }, sameWords(same.length, about.length)),
    same,
    about,
  );
  return part;
}

/**
 * SimBrief's alone.
 *
 * @param {AircraftPage} page
 */
export const alone = ({ rows }) =>
  group(
    "From SimBrief",
    rows.map((row) =>
      h("div", { class: "r" }, name(row), value(row, "simbrief", false)),
    ),
    true,
  );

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
  if (rest.length === 0) {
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
 */
function value(row, of, narrow, beside = null) {
  const program = h(
    "span",
    { class: "sr" },
    of === "skydemon" ? "SkyDemon: " : "SimBrief: ",
  );
  if (row[of].length === 0) {
    return h("div", { class: "val none" }, program, "not known");
  }
  const [figure, small] = figures(row[of], narrow);
  const more = { same: row.note, about: differenceText(row) };
  const note =
    of === "simbrief" && (row.state === "same" || row.state === "about")
      ? more[row.state]
      : "";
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
 * @param {Value[]} values
 * @param {boolean} narrow
 * @returns {[string, string]}
 */
export function figures(values, narrow) {
  const [first, ...rest] = values.map(valueText);
  const small = rest.join(", ");
  // "true" is said by SkyDemon's column where there is room for it.
  return [first, narrow ? small.replace(/^true(, )?/, "") : small];
}

/**
 * By how much SimBrief's value differs, e.g. "+2 kt".
 *
 * @param {AircraftRow} row
 */
const differenceText = ({ difference, skydemon }) =>
  difference === null
    ? "differs"
    : signed(difference, (size) =>
        valueText({ number: size, unit: skydemon[0].unit, text: "" }),
      );

/**
 * The same, marked.
 *
 * @param {AircraftRow} row
 */
function badge(row) {
  const heavy = isTooHeavy(row);
  return h(
    "b",
    { class: classes("badge", heavy && "full") },
    !heavy && dot(),
    differenceText(row),
  );
}
