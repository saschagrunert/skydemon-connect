// The words around the sky: the fuel of each phase, the heads of the
// columns, and how to read the figures.

/** @import { Choice, FuelUnit } from "../planner.d.ts" */
/** @import { Block, Frame, Phase, Scene, Span, Words } from "./types.d.ts" */

import { blocks, endOf, lasts, longestOf, phases } from "./flight.js";
import { clamp } from "./geometry.js";
import { PHASES, blockFacts, blockWords } from "./rows.js";
import { LINE_HEIGHT } from "./frame.js";
import { fittingLines, text, widthOf } from "./svg.js";
import { bold, fuelTail, fuelText, number, plain, rich } from "./words.js";

/** The gap between two phases' words, px. */
const PHASE_GAP = 12;

/**
 * The fuel of each phase in words, as they fit into a line: with the unit
 * behind each, or the last alone, or without the phases, which the blocks
 * below show.
 *
 * @param {Frame} frame
 * @param {Choice} pick
 * @param {FuelUnit} unit
 * @param {number} room
 */
function phaseWords({ small }, pick, unit, room) {
  const all = phases(pick);
  const tail = fuelTail(unit);
  /** @type {(fuel: string, isLast: boolean) => Span[]} */
  const once = (fuel, isLast) =>
    bold(isLast ? fuel : fuel.slice(0, -tail.length));
  /** @type {((phase: Phase, fuel: string, isLast: boolean) => Words)[]} */
  const forms = [
    (phase, fuel) => rich`${PHASES[phase]} ${bold(fuel)}`,
    (phase, fuel, isLast) => rich`${PHASES[phase]} ${once(fuel, isLast)}`,
    (_, fuel) => bold(fuel),
    (_, fuel, isLast) => once(fuel, isLast),
  ];
  const lines = forms.map((form) =>
    all.map(({ phase, fuel }, i) => {
      const words = form(phase, fuelText(fuel, unit), i === all.length - 1);
      return { phase, words, width: widthOf(words, small) };
    }),
  );
  const sized = lines.map((parts) => ({
    parts,
    width: parts.reduce(
      (sum, part) => sum + part.width + PHASE_GAP,
      -PHASE_GAP,
    ),
  }));
  return sized.find(({ width }) => width <= room) ?? sized[sized.length - 1];
}

/**
 * The fuel of each phase above the strip: the climb and the descent at its
 * ends, the cruise at its longest block. Above a short flight the words go
 * beyond its end.
 *
 * @param {Frame} frame
 * @param {Choice} pick
 * @param {FuelUnit} unit
 */
export function phaseElements(frame, pick, unit) {
  const { strip, small, left } = frame;
  if (!strip) {
    return [];
  }
  const room = frame.width - left - frame.right;
  const { parts, width: needs } = phaseWords(frame, pick, unit, room);
  const end = frame.x(lasts(pick));
  const right = Math.max(end, left + Math.min(needs, room));
  const long = longestOf(blocks(pick));
  const middle = long ? (frame.x(long.from) + frame.x(long.to)) / 2 : 0;
  return parts.map(({ phase, words, width }, i) => {
    const place = { x: left, anchor: "start" };
    if (phase === "descent") {
      Object.assign(place, { x: right, anchor: "end" });
    } else if (phase === "cruise") {
      const [before, after] = [parts[i - 1], parts[i + 1]];
      place.anchor = "middle";
      place.x = clamp(
        middle,
        left + (before ? before.width + PHASE_GAP : 0) + width / 2,
        right - (after ? after.width + PHASE_GAP : 0) - width / 2,
      );
    }
    return text(place.x, strip.words, words, {
      class: "fd-phase",
      "text-anchor": place.anchor,
      "font-size": small,
    });
  });
}

/**
 * What one block of the strip burns, above it in the place of the phases, as
 * much of it as there is room for: null where there is no strip.
 *
 * @param {Frame} frame
 * @param {Block | undefined} block
 * @param {FuelUnit} unit
 * @returns {{ words: Words, element: SVGElement } | null}
 */
export function burnElement(frame, block, unit) {
  const { strip, small, left, right, width, inHours } = frame;
  if (!strip || !block) {
    return null;
  }
  const { fuel, time, burn } = blockFacts(block, unit, inHours);
  const phase = PHASES[block.phase];
  const forms = [
    rich`${phase} ${bold(fuel)} in ${time}, at ${burn}`,
    rich`${phase} ${bold(fuel)} in ${time}`,
    rich`${phase} ${bold(fuel)}`,
    bold(fuel),
  ];
  const room = width - left - right;
  const words =
    forms.find((form) => widthOf(form, small) <= room) ??
    forms[forms.length - 1];
  const half = widthOf(words, small) / 2;
  const middle = (frame.x(block.from) + frame.x(block.to)) / 2;
  const x = clamp(
    middle,
    left + half,
    Math.max(left + half, width - right - half),
  );
  return {
    words,
    element: text(x, strip.words, words, {
      class: "fd-burn",
      "text-anchor": "middle",
      "font-size": small,
    }),
  };
}

/** How high a row is at least of so few that they stand apart, px. */
const APART = 60;

/**
 * The heads of the columns of figures, level with the points' names, or, of
 * few rows, right above the first.
 *
 * @param {Frame} frame
 */
export function headElements(frame) {
  const { rows, options, small } = frame;
  const names = frame.wind ?? frame.names;
  const y =
    rows && rows.pitch > APART
      ? Math.max(names, options + (rows.pitch - rows.slab) / 2 - 9)
      : names;
  const attributes = {
    class: "fd-d",
    "text-anchor": "end",
    "font-size": small,
  };
  return rows
    ? [
        ...(rows.wind ? [text(rows.wind.right, y, "Wind", attributes)] : []),
        text(rows.time, y, "Time", attributes),
        text(rows.trip, y, "Trip fuel", attributes),
        ...(rows.cost ? [text(rows.cost.figure, y, "Cost", attributes)] : []),
      ]
    : [];
}

/**
 * How to read the figures, at the foot, and on a PC the fuel of each phase
 * where a block is too small for its own. Below keys, where there is the least
 * room, the page says it in its own words, see Drawing.unsaid.
 *
 * @param {Frame} frame
 * @param {Scene} scene
 * @param {FuelUnit} unit
 */
export function footElements(frame, { pick, others, windOf }, unit) {
  const isBlown = [pick, ...others].every(({ path }) => path.length === 0);
  const { small, width, lines } = frame;
  const forms = isBlown ? [`Wind for ${windOf}.`] : footForms(pick, windOf);
  if (frame.keys) {
    return { note: plain(forms[0]), elements: [] };
  }
  /** @type {string} */
  let sums = "";
  if (frame.rows && blockWords(frame, pick, unit).includes(null)) {
    sums = phases(pick)
      .map(({ phase, fuel }, i) => {
        const name = i === 0 ? PHASES[phase] : phase;
        return `${name} ${fuelText(fuel, unit)}`;
      })
      .join(", ");
  }
  const room = width - (sums ? widthOf(sums, small) + 24 : 0);
  const notes = fittingLines(forms, room, small, lines);
  // As large as the page's words, which go on below it, where it fits.
  const isLarge = !frame.rows && widthOf(notes[0], frame.size) <= room;
  const elements = notes.map((line, i) =>
    // The page looks for the last line, to go on below it.
    text(0, frame.foot + i * LINE_HEIGHT, line, {
      class: i === notes.length - 1 ? "fd-foot fd-d" : "fd-d",
      "font-size": isLarge && notes.length === 1 ? frame.size : small,
    }),
  );
  if (sums) {
    elements.push(
      text(width, frame.foot, sums, {
        class: "fd-sums fd-d",
        "text-anchor": "end",
        "font-size": small,
      }),
    );
  }
  return { note: plain(notes[0]), elements };
}

/**
 * What is counted, longest first: down to a height above the last field,
 * or above the sea where the field's elevation isn't known, so 0.
 *
 * @param {Choice} pick
 * @param {string | null} windOf see Scene
 */
function footForms(pick, windOf) {
  const arrows = "Arrows to the left: headwind.";
  const short = [
    `Wind for ${windOf}. ${arrows}`,
    `Wind for ${windOf}. Left: headwind.`,
  ];
  if (pick.path.length === 0) {
    return short;
  }
  const above = Math.round((endOf(pick)[1] - pick.elev[1]) / 10) * 10;
  const last = pick.points[pick.points.length - 1];
  const field = last.coded ? last.id : "the last field";
  const over = `${number(above)} ft above ${pick.elev[1] ? field : "sea level"}`;
  if (windOf !== null) {
    return [
      `Wind for ${windOf}, to ${over}. ${arrows} Area of a block: its fuel.`,
      ...short,
    ];
  }
  return [
    `Time in still air, down to ${over}. The area of a block is its fuel.`,
    `Still air, to ${over}. Area of a block: its fuel.`,
    `Still air, to ${over}. Area: fuel.`,
  ];
}
