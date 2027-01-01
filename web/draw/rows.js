// The choices as rows, each on the flight's own clock, on a PC or a tablet.

/** @import { Choice, FuelUnit } from "../planner.d.ts" */
/** @import { Block, Frame, RowsFrame, Scene, Words } from "./types.d.ts" */

import { blockElements } from "./blocks.js";
import { blocks, emptyAt } from "./flight.js";
import {
  costText,
  differenceText,
  factsOf,
  hasCosts,
  isBlown,
  isTooHigh,
  moreCostText,
  warningsOf,
} from "./scene.js";
import { commonForm, cut, formAt, svg, text, widthOf } from "./svg.js";
import { markWidth, windMark } from "./wind.js";
import { clock, fuelText, plain, rich, zeros } from "./words.js";

/** How far the words of a row stand from its edge, px. */
export const ROW_PAD = 12;
/** The space between two columns of figures. */
const COLUMN_GAP = 20;
/** The space between the wind and the flight's clock, px. */
const WIND_GAP = 28;
/** The least width of the wind, so that it stands below its head, px. */
const LEAST_MARK = 46;
/** The least width of the flight's clock beside a note of the choices. */
const CLOCK_WIDTH = 300;
/**
 * The size of the words within a block, and the least height for them, in
 * one that is only outlined, too.
 */
const BLOCK_SIZE = 12;
const BLOCK_HEIGHT = 11;
const OUTLINE_HEIGHT = 15;
export const PHASES = { climb: "Climb", cruise: "Cruise", descent: "Descent" };

/**
 * The columns left and right of the rows, by what stands in them for any
 * pick, and the space they take on both sides of the clock.
 *
 * @param {number} width the drawing's
 * @param {{ size: number, small: number }} sizes of the words
 * @param {FuelUnit} unit
 * @param {Scene} scene
 * @param {Choice[][]} lists the choices of every question
 * @returns {{ left: number, right: number, columns: RowsFrame }}
 */
export function rowColumns(width, { size, small }, unit, scene, lists) {
  const all = lists.flat();
  /** @type {(words: Words, bold?: boolean) => number} */
  const large = (words, bold) => widthOf(zeros(words), size, bold);
  /** @type {(words: Words) => number} */
  const quiet = (words) => widthOf(zeros(words), small);
  /** @type {(widths: number[]) => number} */
  const widest = (widths) => Math.max(0, ...widths);

  // A name's second line says as much as its column has room for.
  const subRoom = Math.min(132, width * 0.13);
  /** @type {(list: Choice[]) => number} */
  const subForm = (list) =>
    commonForm(
      list.map((choice) => choice.sub),
      (words) => quiet(words) <= subRoom,
    );
  const names = lists.flatMap((list) =>
    list.flatMap((choice) => [
      large(choice.name, true),
      quiet(formAt(choice.sub, subForm(list))),
    ]),
  );
  const name = Math.min(width * 0.22, widest(names));
  const mark =
    scene.windOf === null
      ? 0
      : widest([...all.map((choice) => markWidth(choice, size)), LEAST_MARK]);
  const wind = mark && {
    left: ROW_PAD + name + 14,
    right: ROW_PAD + name + 14 + mark,
  };
  const left =
    Math.round(wind ? wind.right + WIND_GAP : ROW_PAD + name + 18) + 0.5;

  const last = widest([
    widthOf("planned", small),
    large(`+${fuelText(10, unit)}`),
    ...all.map((choice) =>
      isTooHigh(scene, choice) ? 0 : large(differenceText(scene, choice, unit)),
    ),
  ]);
  const trips = all.map((choice) => large(tripText(choice, unit), true));
  const times = all.map((choice) => large(timeText(scene, choice), true));
  const beside =
    last + widest([...trips, widthOf("Trip fuel", small)]) + 2 * COLUMN_GAP;
  const figures = widest(times) + beside + ROW_PAD + 24;

  // Facts are a second line below the figures. A warning has a column of
  // its own beside them, so that each row stays one line to compare.
  const { list } = scene;
  const isApart = list.every((choice) => choice.note.length === 0);
  /** @type {(costs: number) => { note: (choice: Choice) => Words, widestNote: number }} */
  const notesBeside = (costs) => {
    const beyond = isApart ? figures + costs + COLUMN_GAP : 30;
    const room = width - left - beyond - CLOCK_WIDTH;
    const note = noteForm(list, unit, quiet, room);
    const widestNote = widest(list.map((choice) => quiet(note(choice))));
    return { note, widestNote };
  };
  const { cost, costs, note, widestNote } = costColumns(
    scene,
    all,
    large,
    notesBeside,
  );
  const warnings = isApart && widestNote > 0 ? widestNote + COLUMN_GAP : 0;
  const end = width - ROW_PAD - warnings;
  const difference = end - costs;
  return {
    left,
    right: Math.max(figures + costs + warnings, isApart ? 0 : widestNote + 30),
    columns: {
      field: { y: 0, height: 0 },
      pitch: 0,
      slab: 0,
      sub: subForm(list),
      name,
      wind: wind || null,
      time: difference - beside,
      trip: difference - last - COLUMN_GAP,
      difference,
      cost: cost && { figure: end - cost.more, difference: end },
      warning: warnings > 0 ? end + COLUMN_GAP : null,
      note,
    },
  };
}

/**
 * The columns of the costs, and what the rows say beside them. How the costs
 * compare goes where a warning says more without it.
 *
 * @template {{ widestNote: number }} Notes
 * @param {Scene} scene
 * @param {Choice[]} all
 * @param {(words: Words, bold?: boolean) => number} widthOf
 * @param {(costs: number) => Notes} notesBeside by the width of the columns
 *   with a gap before each
 * @returns {Notes & { cost: { more: number } | null, costs: number }} more
 *   is the width of the second one with its gap
 */
function costColumns(scene, all, widthOf, notesBeside) {
  if (!hasCosts(scene.list)) {
    return { ...notesBeside(0), cost: null, costs: 0 };
  }
  const widest = (/** @type {number[]} */ ...widths) => Math.max(0, ...widths);
  const figure =
    widest(
      widthOf("Cost"),
      ...all.map((choice) => widthOf(costText(scene, choice), true)),
    ) + COLUMN_GAP;
  const last = widest(
    ...all.map((choice) => widthOf(moreCostText(scene, choice))),
  );
  const more = last && last + COLUMN_GAP;
  const [whole, less] = [notesBeside(figure + more), notesBeside(figure)];
  return whole.widestNote < less.widestNote
    ? { ...less, cost: { more: 0 }, costs: figure }
    : { ...whole, cost: { more }, costs: figure + more };
}

/**
 * What a row says beside its figures, or in its second line: what is wrong
 * with the choice, or its facts. Those that say the same but for the figure
 * are alike, as long as fits for all of them: so a row with two faults has
 * none of the others say less. Where one needs more than there is room for,
 * the others have as much.
 *
 * @param {Choice[]} list
 * @param {FuelUnit} unit
 * @param {(words: Words) => number} width of the words, px
 * @param {number} room px
 * @returns {(choice: Choice) => Words}
 */
function noteForm(list, unit, width, room) {
  /** @type {(choice: Choice) => Words[]} */
  const forms = (choice) => {
    const facts = factsOf(choice, unit, list);
    if (!facts) {
      return warningsOf(choice, unit, list);
    }
    const { left, mass } = facts;
    const [longest, ...shorter] = mass;
    // The weight gets shorter once all else is as short as it can be.
    return longest
      ? [
          ...left.map((words) => rich`${words}, ${longest}`),
          ...shorter.map((words) => rich`${left[left.length - 1]}, ${words}`),
        ]
      : left;
  };
  /** @type {(choice: Choice) => string} */
  const kindOf = (choice) =>
    factsOf(choice, unit, list)
      ? ""
      : plain(forms(choice)[0] ?? "").replace(/[\d.,]+/g, "");
  /** @type {(choice: Choice, most: number) => Words} */
  const within = (choice, most) => {
    const alike = list.filter((other) => kindOf(other) === kindOf(choice));
    const fits = (/** @type {Words} */ words) => width(words) <= most;
    return formAt(forms(choice), commonForm(alike.map(forms), fits));
  };
  const widest = Math.max(...list.map((choice) => width(within(choice, room))));
  return (choice) => within(choice, widest);
}

/**
 * A block's fuel, its time and its burn an hour, each in words.
 *
 * @param {Block} block
 * @param {FuelUnit} unit
 * @param {boolean} inHours see Scene
 * @returns {{ fuel: string, time: string, burn: string }}
 */
export function blockFacts(block, unit, inHours) {
  const minutes = Math.round(block.to - block.from);
  return {
    fuel:
      block.fuel > 0 ? fuelText(block.fuel, unit) : `< ${fuelText(0.1, unit)}`,
    time: minutes > 0 ? clock(minutes, inHours) : "< 1 min",
    burn: `${fuelText(block.burn, unit)}/h`,
  };
}

/** @type {(scene: Scene, choice: Choice) => string} */
const timeText = ({ inHours }, choice) => clock(choice.minutes ?? 0, inHours);
/** @type {(choice: Choice, unit: FuelUnit) => string} */
const tripText = (choice, unit) => fuelText(choice.trip ?? 0, unit);

/**
 * The words of each of a flight's blocks, as far as they fit into it, and
 * their middle, null where none do. A block within which the tanks empty has
 * none: what is held is less than its figure.
 *
 * @param {Frame} frame
 * @param {Choice} choice
 * @param {FuelUnit} unit
 */
export function blockWords(frame, choice, unit) {
  const all = blocks(choice);
  const dry = emptyAt(choice) ?? Infinity;
  return all.map((block) => {
    const isMissing = dry <= block.from;
    const isCut = !isMissing && dry < block.to;
    const from = frame.x(block.from);
    const width = frame.x(block.to) - from - 2;
    const least = isMissing ? OUTLINE_HEIGHT : BLOCK_HEIGHT;
    if (isCut || block.burn * frame.thick < least) {
      return null;
    }
    const fuel = fuelText(block.fuel, unit);
    const alone =
      all.filter((other) => other.phase === block.phase).length === 1;
    const forms = alone ? [`${PHASES[block.phase]} ${fuel}`, fuel] : [fuel];
    const words = forms.find(
      (form) => widthOf(form, BLOCK_SIZE, true) <= width - 10,
    );
    return words ? { words, middle: from + width / 2, isMissing } : null;
  });
}

/**
 * What a row shows, around its middle.
 *
 * @param {Frame} frame
 * @param {RowsFrame} columns
 * @param {Scene} scene
 * @param {Choice} choice
 * @param {FuelUnit} unit
 * @param {number} middle
 */
export function rowElements(frame, columns, scene, choice, unit, middle) {
  const { small } = frame;
  const all = blocks(choice);
  const off = isTooHigh(scene, choice);
  const main = off ? "fd-main fd-off" : "fd-main";
  // A name has a short hyphen, unlike a figure's minus.
  const noted = choice.note.length > 0;
  const named = noted || scene.question === "route";
  const sub = formAt(choice.sub, columns.sub);
  const note = columns.note(choice);
  const isBelow = note.length > 0 && columns.warning === null;
  const figures = middle + (isBelow ? -4 : 5);
  const end = { "text-anchor": "end" };
  /** @type {(x: number, words: string, of?: string) => SVGElement} */
  const figure = (x, words, of = main) =>
    text(x, figures, words, { class: of, ...end });
  /** @type {(words: string, of: string, size?: number) => SVGElement} */
  const last = (words, of, size) =>
    text(columns.difference, figures, words, {
      class: of,
      ...end,
      "font-size": size,
    });
  return [
    text(
      ROW_PAD,
      middle + (sub ? -4 : 5),
      cut(choice.name, columns.name + 6, frame.size, true),
      { class: named ? `${main} fd-id` : main },
    ),
    sub &&
      text(ROW_PAD, middle + 13, cut(sub, columns.name + 6, small), {
        class: noted ? "fd-d fd-id" : "fd-d",
        "font-size": small,
      }),
    note.length > 0 &&
      text(
        columns.warning ?? columns.cost?.difference ?? columns.difference,
        middle + (isBelow ? 13 : 5),
        note,
        { class: "fd-d", ...(isBelow ? end : {}), "font-size": small },
      ),
    ...(columns.wind
      ? windMark(choice, columns.wind.left, columns.wind.right, middle + 5, {
          size: frame.size,
          of: "fd-main",
        })
      : []),
    ...blockElements(frame, all, middle, emptyAt(choice) ?? Infinity),
    svg("g", { class: "fd-in" }, ...blockTexts(frame, choice, unit, middle)),
    !isBlown(choice) && figure(columns.time, timeText(scene, choice)),
    !isBlown(choice) && figure(columns.trip, tripText(choice, unit)),
    choice.plan && !isBlown(choice)
      ? last("planned", "fd-tag", small)
      : last(
          differenceText(scene, choice, unit),
          "fd-d",
          off ? small : undefined,
        ),
    ...costElements(columns, scene, choice, figure),
  ];
}

/**
 * What a row's choice costs, and how that compares.
 *
 * @param {RowsFrame} columns
 * @param {Scene} scene
 * @param {Choice} choice
 * @param {(x: number, words: string, of?: string) => SVGElement} figure
 */
function costElements({ cost }, scene, choice, figure) {
  const words = costText(scene, choice);
  const more = moreCostText(scene, choice);
  const hasRoom = cost && cost.difference > cost.figure;
  return cost && words
    ? [
        figure(cost.figure, words),
        hasRoom && more && figure(cost.difference, more, "fd-d"),
      ]
    : [];
}

/**
 * The words in the blocks, which are seen where the row is picked.
 *
 * @param {Frame} frame
 * @param {Choice} choice
 * @param {FuelUnit} unit
 * @param {number} middle
 */
function blockTexts(frame, choice, unit, middle) {
  const all = blocks(choice);
  return blockWords(frame, choice, unit).map(
    (inside, i) =>
      inside &&
      all[i].fuel > 0 &&
      text(inside.middle, middle + BLOCK_SIZE * 0.36, inside.words, {
        class: inside.isMissing && "fd-missing",
        "text-anchor": "middle",
        "font-size": BLOCK_SIZE,
      }),
  );
}
