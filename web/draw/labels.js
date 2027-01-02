// All the words but those of the choices: in the sky each only where it
// touches nothing, the ones with the fewest places first.

/** @import { DrawnAir, Ground } from "../planner.d.ts" */
/** @import { DrawnFlight, DrawnPicks, DrawnSpaces, Frame, PointName, Scene, Shape, Words } from "./types.d.ts" */
/** @import { Gap } from "./altitudes.js" */

import { setAltitudes, setTop } from "./altitudes.js";
import { footElements, headElements, phaseElements } from "./captions.js";
import { setClock } from "./clock.js";
import { ceilingBoxes, setZero } from "./clouds.js";
import { addRoom } from "./control.js";
import { setTurns } from "./daylight.js";
import { flagElements } from "./flags.js";
import { hillCost, leastOver, setPeak } from "./hills.js";
import { lasts, lineOf } from "./flight.js";
import { LINE_HEIGHT, cornerOf, isNarrow } from "./frame.js";
import { linesThrough } from "./geometry.js";
import { setLineNames } from "./linenames.js";
import { nameElements } from "./names.js";
import { Places } from "./places.js";
import { sentenceOf } from "./sentence.js";
import { levelsOn, spotsOf } from "./shape.js";
import { dipOf } from "./slopes.js";
import {
  DOT_RADIUS,
  SYMBOL_RADIUS,
  hairline,
  placesOf,
  symbolScale,
  withLine,
} from "./sky.js";
import { edgesOf, setSpaces } from "./spaces.js";
import { fittingLines, text, widthOf } from "./svg.js";
import { setWeather } from "./weather.js";

/**
 * What the words stand among: the pick's line as it will be, the points
 * with a symbol, those with a name, the points of other routes, and the
 * room for the altitudes in their own line, the ground, the air, the airspace
 * and the ceilings, and whether the control has a button to add a file.
 *
 * @typedef {{
 *   shape: Shape | null,
 *   full: Set<number>,
 *   names: PointName[],
 *   dots: [number, number][],
 *   gaps: Gap[],
 *   ground: Ground,
 *   air: DrawnAir,
 *   spaces: DrawnSpaces,
 *   ceilings: (number | null)[],
 *   adds: boolean,
 * }} Surroundings
 */

/**
 * The words' elements, and the places taken in the sky.
 *
 * @param {Frame} frame
 * @param {DrawnFlight} flight
 * @param {Scene} scene
 * @param {DrawnPicks} picks
 * @param {Surroundings} around
 */
export function labelsOf(frame, flight, scene, picks, around) {
  const { pick } = scene;
  const { shape, full, names, gaps } = around;
  const unit = flight.fuelUnit;
  const spots = spotsOf(frame, pick, shape);
  const places = placesIn(frame, scene, spots, around);
  places.edges.push(...edgesOf(frame, pick, shape, around.spaces));
  /** @type {Element[]} */
  const words = nameElements(
    frame,
    pick.points,
    spots.map((spot) => spot.x),
    names,
  );
  if (shape) {
    words.push(flagElements({ places, frame, pick, shape, full }));
  }

  // The clock's figures come before the altitudes, which have more places.
  const last = shape ? lasts(pick) : frame.span;
  const axis = setClock(places, last, flight.known && !hasTime(scene));
  words.push(...places.words);
  setAltitudes(places, scene, markedSpots(spots, full), gaps);
  if (!pick.reached) {
    setTop(places, pick);
  }
  if (!isNarrow(frame)) {
    if (shape) {
      setLineNames(places, scene);
    }
    setPeak(places, pick, shape, around.ground);
  }
  const inHill = hillCost(frame, pick, shape, around.ground);
  setWeather(places, pick, shape, inHill);
  setSpaces(places, pick, shape, around.spaces, inHill);
  setTurns(places, around.air, inHill);
  setZero(places, pick, shape, around.air, inHill);
  places.sweep();

  const over = leastOver(pick, around.ground);
  const dip = dipOf(pick, around.ground);
  const forms = sentenceOf(flight, scene, picks, over, dip);
  const sentence = sentenceElements(frame, forms, around.adds);
  words.push(...sentence.elements, ...headElements(frame));
  let note = "";
  if (flight.known) {
    const foot = footElements(frame, scene, unit);
    words.push(
      ...(shape ? phaseElements(frame, pick, unit) : []),
      ...foot.elements,
    );
    note = foot.note;
  }
  return { places, axis, words, note, sentenceEnd: sentence.end };
}

/**
 * Whether any choice shown has a time, which the wind may leave none.
 *
 * @param {Scene} scene
 */
const hasTime = ({ pick, others }) =>
  [pick, ...others].some(({ path }) => path.length > 0);

/** @type {(spots: { x: number, ft: number }[], full: Set<number>) => { x: number, ft: number, full: boolean }[]} */
const markedSpots = (spots, full) =>
  spots.map((spot, i) => ({ ...spot, full: full.has(i) }));

/** The space between the control and the sentence beside it, px. */
const BESIDE_ASK = 20;

/**
 * Where the sentence and the readout begin: on a PC beside the control.
 *
 * @param {Frame} frame
 */
export const sentenceStart = ({ rows, ask }) =>
  rows && ask.width > 0 ? ask.width + BESIDE_ASK : 0;

/**
 * The sentence, and where it ends. On a PC it rather says less than having
 * the button for a file go.
 *
 * @param {Frame} frame
 * @param {Words[]} forms
 * @param {boolean} adds
 */
function sentenceElements(frame, forms, adds) {
  const { rows, size, width, say, lines } = frame;
  const from = sentenceStart(frame);
  const room = width - from;
  const least = rows && adds ? room - addRoom() : room;
  const short = forms.find((words) => widthOf(words, size) <= least);
  const words =
    rows && short ? [short] : fittingLines(forms, room, size, lines);
  return {
    elements: words.map((line, i) =>
      text(from, say + i * LINE_HEIGHT, line, { class: "fd-say" }),
    ),
    end: from + Math.max(...words.map((line) => widthOf(line, size))),
  };
}

/**
 * The lines and dots the words of the sky keep clear of, or may cut.
 *
 * @param {Frame} frame
 * @param {Scene} scene
 * @param {{ x: number, ft: number }[]} spots the points of the pick
 * @param {Surroundings} around
 */
function placesIn(frame, scene, spots, { shape, full, dots, ceilings }) {
  const { pick, question, others } = scene;
  const places = new Places(frame);
  const square = (
    /** @type {number} */ x,
    /** @type {number} */ y,
    /** @type {number} */ half,
  ) => ({ left: x - half, top: y - half, right: x + half, bottom: y + half });
  spots.forEach(({ x, ft }, i) => {
    const half = full.has(i) ? SYMBOL_RADIUS * symbolScale(frame) : 4;
    places.taken.push(square(x, frame.y(ft), half));
  });
  places.taken.push(...dots.map(([x, y]) => square(x, y, DOT_RADIUS)));
  places.taken.push(...ceilingBoxes(frame, shape, ceilings), cornerOf(frame));

  const ground = frame.axis - 3;
  places.lines.push({ x1: 0, y1: ground, x2: frame.width, y2: ground });
  // In a gap of the plan's line a word would seem to name the plan.
  const each = question === "route" || question === "aircraft" ? 6 : 3;
  for (const choice of withLine(frame, scene, others)) {
    const cost = choice.plan ? 14 : each;
    for (const line of linesThrough(hairline(frame, scene, choice))) {
      places.hairlines.push({ ...line, cost, choice });
    }
  }
  if (pick.path.length > 0) {
    const whole = placesOf(frame, lineOf(pick));
    places.lines.push(...linesThrough(whole));
    const [x, y] = whole[whole.length - 1];
    places.lines.push({ x1: x, y1: y, x2: x, y2: frame.axis });
  } else {
    for (const level of levelsOn(frame, pick)) {
      const y = frame.y(level.ft);
      const [x1, x2] = [frame.x(level.from), frame.x(level.to)];
      places.lines.push({ x1, y1: y, x2, y2: y });
    }
  }
  return places;
}
