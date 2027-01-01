/** What the start page says of a pasted route: see paste.js. */

/** @import { RouteText } from "../planner.d.ts" */

import { distance, listed } from "./text.js";

/** How many points stand there by their codes. */
const MOST_POINTS = 5;
/** How many words that weren't known stand there. */
const MOST_WORDS = 8;
/** About how many letters have room in a line of the field, and its lines. */
const LETTERS = 20;
const MOST_ROWS = 6;

/**
 * What was read: "EDKB → TAU → E (EDFE) → EDFE, 75 NM", of a longer one its ends
 * alone, "" for nothing. A reporting point has the airfield it is for beside it,
 * as each has an E.
 *
 * @param {RouteText} read
 */
export function readAs({ points, nm }) {
  const ids = points.map(({ id, kind, name }) =>
    kind === "Reporting point" && name ? `${id} (${name})` : id,
  );
  const shown =
    ids.length > MOST_POINTS
      ? [ids[0], `${ids.length - 2} points`, ids[ids.length - 1]]
      : ids;
  return shown.length < 2
    ? shown.join("")
    : `${shown.join(" → ")}, ${distance(nm)}`;
}

/**
 * The words that are no point known here, "" for none.
 *
 * @param {RouteText} read
 */
export function unknownAs({ unknown }) {
  const more = unknown.length - MOST_WORDS;
  const shown =
    more > 1 ? [...unknown.slice(0, MOST_WORDS), `${more} more`] : unknown;
  return unknown.length > 0 ? `Not known, left out: ${listed(shown)}` : "";
}

/**
 * Why no flight can be made of it, "" where one can.
 *
 * @param {RouteText | null} read null for an empty text
 */
export function wrongOf(read) {
  if (!read) {
    return "Which route?";
  }
  if (!read.whole) {
    return "It has to start and end at a place known here.";
  }
  return read.points.length < 2 ? "A route needs two places." : "";
}

/**
 * How many lines the field has for a text.
 *
 * @param {string} text
 */
export const rowsOf = (text) =>
  Math.min(
    MOST_ROWS,
    text
      .split("\n")
      .reduce(
        (sum, line) => sum + Math.max(1, Math.ceil(line.length / LETTERS)),
        0,
      ),
  );
