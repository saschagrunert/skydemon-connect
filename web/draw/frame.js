// Where everything of the drawing stands: what the width and the question
// give, and no pick changes, so that a pick never moves the page. Only the
// clock of a phone is the pick's.

/** @import { Choice } from "../planner.d.ts" */
/** @import { Asked, Box, DrawnFlight, DrawnPicks, Frame, KeyForm, Scene } from "./types.d.ts" */

import { lasts } from "./flight.js";
import { clamp } from "./geometry.js";
import { KEY_LINE, hasCostLine, keyForm, keyLines } from "./keys.js";
import { rowColumns } from "./rows.js";
import { everyList, pickOf } from "./scene.js";
import { widthOf } from "./svg.js";

/** The size of a finger's target, px, and so the height of the control. */
const FINGER = 44;
/** The narrowest drawing with a row for each choice. */
const ROWS_WIDTH = 700;
/**
 * The least width of a question in the control, else it has two lines: all five
 * of them stand beside each other on the smallest phone.
 */
const ASK_WIDTH = 57;
/** Below this width, that of a large text, sentences have two lines. */
const WORDS_WIDTH = 280;
/** The height of a line of words. */
export const LINE_HEIGHT = 17;
/** The space between two keys without the aircraft. */
const BLANK_GAP = 4;

/** How high the line of the winds is, see legWinds, px. */
const WIND_LINE = 21;

/** @typedef {{ question: Asked, list: Choice[], picks: DrawnPicks }[]} Lists */

/** The narrowest drawing: where there is less, a large text gives way. */
const LEAST_WIDTH = 156;

/**
 * How many times larger than usual the reader's text is, as their browser
 * says, at most twice.
 *
 * @param {number} px the width there is
 */
export function textScale(px) {
  const root = getComputedStyle(document.documentElement);
  const most = clamp(px / LEAST_WIDTH, 1, 2);
  return clamp(parseFloat(root.fontSize) / 16 || 1, 1, most);
}

/**
 * Whether a drawing is as narrow as a phone's: its sky has only the pick's line,
 * the ground, the clouds and the airspace in the way, and the profile opened
 * large the rest.
 *
 * @param {Pick<Frame, "width">} frame
 */
export const isNarrow = ({ width }) => width < ROWS_WIDTH;

/**
 * The frame of a flight in a page's element.
 *
 * @param {DrawnFlight} flight
 * @param {Scene} scene
 * @param {DrawnPicks} picks
 * @param {{ px: number, touch: boolean, adds: boolean }} room how wide the
 *   element is, whether a finger points, and whether the control has a
 *   button to add a file
 * @returns {Frame}
 */
export function frameOf(flight, scene, picks, { px, touch, adds }) {
  const lists = everyList(flight, picks);
  const scale = textScale(px);
  const width = Math.max(LEAST_WIDTH, Math.round(px / scale));
  const asRows = flight.known && width >= ROWS_WIDTH;
  const drawn = [...scene.list, scene.plan];
  const top = Math.max(
    ...[scene.plan, ...lists.flatMap(({ list }) => list)].map((c) => c.top),
  );
  /** @type {Frame} */
  const frame = {
    form: !flight.known ? "blank" : asRows ? "rows" : "keys",
    scale,
    width,
    height: 0,
    size: asRows ? 14 : 13,
    small: asRows ? 13 : 12,
    left: 9.5,
    right: 9.5,
    // The clock follows, see setSpan.
    span: 1,
    inHours: scene.inHours,
    scaleX: 1,
    scaleY: 1,
    base: baseOf(drawn),
    // The fields stand clear of their clock.
    clear: flight.known ? 6 : 9,
    top,
    axis: 0,
    names: 0,
    wind: null,
    flag: 0,
    sky: 0,
    ask: { y: 0, height: 0, width: 0, wraps: false },
    say: 0,
    foot: 0,
    lines: 1,
    options: 0,
    rows: null,
    keys: null,
    blank: null,
    strip: null,
    thick: 1,
    x: (minutes) => frame.left + minutes * frame.scaleX,
    y: (ft) => frame.axis - frame.clear - (ft - frame.base) * frame.scaleY,
  };
  if (frame.form === "rows") {
    placeRows(frame, flight, scene, lists, touch);
  } else if (frame.form === "keys") {
    // While altitudes are asked for no pick changes the route: only its own
    // count, the first, as another's may need more lines of keys.
    const own = lists.find(({ question }) => question === "altitude");
    const all = lists.filter(
      (asked) =>
        asked === own ||
        asked.question !== "altitude" ||
        scene.question !== "altitude",
    );
    placeKeys(frame, flight, scene, picks, all, lists, adds);
  } else {
    placeBlank(frame, flight, scene);
  }
  setSpan(frame, scene);
  return frame;
}

/**
 * Sets how long the clock is, for the pick.
 *
 * @param {Frame} frame
 * @param {Scene} scene
 */
export function setSpan(frame, scene) {
  frame.span = spanOf(frame, scene, scene.pick);
  frame.scaleX = (frame.width - frame.left - frame.right) / frame.span;
}

/**
 * How long the clock is once a choice is picked, minutes or NM. Rows share it
 * with the sky, so it is as long as the longest of the plan and the choices,
 * whichever is picked. Above keys, which have bars of their own, the pick alone
 * goes from end to end, and what lasts longer runs off the right edge.
 *
 * @param {Pick<Frame, "form">} frame
 * @param {Pick<Scene, "list" | "plan">} scene
 * @param {Choice} choice
 */
export function spanOf({ form }, { list, plan }, choice) {
  const own = form === "keys" ? lasts(choice) : 0;
  /** @type {(one: Choice) => number} */
  const long = form === "blank" ? ({ dist }) => dist : lasts;
  // Where the wind is too strong for all of them, no clock is shown.
  return own || Math.max(...[...list, plan].map(long)) || 60;
}

/**
 * The altitude the sky begins at: sea level, but where both fields are
 * high, e.g. in the mountains, a thousand feet or two below the lower one.
 *
 * @param {Choice[]} drawn
 */
function baseOf(drawn) {
  const lowest = Math.min(...drawn.flatMap((choice) => choice.elev));
  return Math.max(0, Math.floor(lowest / 1000 - 1) * 1000);
}

/**
 * Sets how high the sky is, px, and what follows from that.
 *
 * @param {Frame} frame
 * @param {number} above the px above it
 * @param {number} height
 */
function placeSky(frame, above, height) {
  frame.scaleY = height / Math.max(frame.top - frame.base, 1);
  frame.axis = above + frame.clear + (frame.top - frame.base) * frame.scaleY;
}

/**
 * The most any of choices burns an hour, 1 where that isn't known.
 *
 * @param {Choice[]} choices
 */
const mostBurn = (choices) =>
  Math.max(
    0,
    ...choices.flatMap((choice) => Object.values(choice.burns ?? {})),
  ) || 1;

/**
 * A row for each choice, below the sky, on its clock.
 *
 * @param {Frame} frame
 * @param {DrawnFlight} flight
 * @param {Scene} scene
 * @param {Lists} lists
 * @param {boolean} touch
 */
function placeRows(frame, flight, scene, lists, touch) {
  const { list, plan } = scene;
  const all = lists.map((asked) => asked.list);
  const { left, right, columns } = rowColumns(
    frame.width,
    frame,
    flight.fuelUnit,
    scene,
    all,
  );
  frame.left = left;
  frame.right = right;
  frame.rows = columns;
  frame.ask = { y: 0, height: FINGER, width: 0, wraps: false };
  frame.say = 27;
  frame.flag = FINGER + 26;
  frame.sky = FINGER + 4;
  // The sky gives the winds their line, so that a forecast moves nothing.
  const windy = scene.windOf === null ? 0 : WIND_LINE;
  placeSky(frame, frame.flag + 14, 144 - windy);
  frame.names = frame.axis + 25;
  frame.wind = windy ? frame.names + windy : null;
  // The rows of all questions stand in one field, in its middle, so that it
  // is as high whatever is asked.
  const most = Math.max(...all.map((rows) => rows.length));
  /** @type {(rows: Choice[]) => number} */
  const leastPitch = (rows) => {
    const two = rows.some((row) => row.sub.length + row.note.length > 0);
    return touch ? FINGER : two ? 40 : most > 6 ? 32 : 34;
  };
  const heights = all.map((rows) => rows.length * leastPitch(rows));
  const below = (frame.wind ?? frame.names) + 13;
  const field = { y: below, height: Math.max(...heights) };
  const pitch = clamp(field.height / list.length, leastPitch(list), 84);
  const slab = Math.min(pitch, 48);
  Object.assign(columns, { field, pitch, slab });
  frame.options = field.y + (field.height - list.length * pitch) / 2;
  // As thick as the plan's climb gives it, unless a row is too low.
  const climb = plan.burns?.climb || mostBurn([plan]);
  frame.thick = Math.min(26 / climb, (slab - 6) / mostBurn(list));
  frame.foot = field.y + field.height + 22;
  frame.height = frame.foot + 6;
}

/**
 * Keys side by side where there is no width for rows, as on a phone: the
 * strip with the pick's blocks, the control and the sentence stand between
 * the sky and them.
 *
 * @param {Frame} frame
 * @param {DrawnFlight} flight
 * @param {Scene} scene
 * @param {DrawnPicks} picks
 * @param {Lists} lists those that count for how high the keys are
 * @param {Lists} every also the altitudes of the other routes
 * @param {boolean} adds
 */
function placeKeys(frame, flight, scene, picks, lists, every, adds) {
  frame.flag = 12;
  frame.sky = 16;
  // The sky gives the winds their line, see placeRows.
  const windy = scene.windOf === null ? 0 : WIND_LINE;
  placeSky(frame, 23, 99 - windy);
  frame.names = frame.axis + 22;
  const most = mostBurn(lists.flatMap(({ list }) => list));
  frame.thick = Math.min(30 / (scene.plan.burns?.climb || most), 36 / most);
  frame.wind = windy ? frame.names + windy : null;
  const words = (frame.wind ?? frame.names) + 23;
  const strip = {
    words,
    y: words + 6,
    height: Math.max(28, most * frame.thick),
  };
  frame.strip = strip;
  placeAsk(frame, flight, strip.y + strip.height + 12, adds);
  frame.say = frame.ask.y + frame.ask.height + 21;
  frame.lines = frame.width < WORDS_WIDTH ? 2 : 1;
  const further = (frame.lines - 1) * LINE_HEIGHT;
  // The marks on the upper edges of the keys stay clear of the sentence.
  frame.options = frame.say + further + 16;

  // The keys of the questions with one line of them are all as high where
  // that takes no more than a line of words, so that the page stays as it is
  // from one question to the other. Else they end below their own last line:
  // more room there would look like something missing.
  const unit = flight.fuelUnit;
  /** @type {(question: Asked) => number} */
  const linesOf = (question) =>
    Math.max(
      ...lists
        .filter((asked) => asked.question === question)
        .map((asked) => keyLines(frame.width, { ...scene, ...asked }, unit)),
    );
  /** @type {(asked: Lists[0]) => KeyForm} */
  const formOf = (asked) => {
    const lines = linesOf(asked.question);
    return keyForm(frame.width, { ...scene, ...asked }, unit, lines);
  };
  const lines = linesOf(scene.question);
  // Whether the other questions have costs may change with the aircraft
  // picked: they count as for the planned one, so that no pick moves the page.
  const { id } = pickOf(scene.list, undefined);
  const priced = everyList(flight, { ...picks, [scene.question]: id });
  /** @type {(question: Asked) => { bare: number, height: number }} */
  const heightsOf = (question) => {
    /** @type {(asked: Lists[0]) => boolean} */
    const isAsked = (asked) => asked.question === question;
    const all = lists.filter(isAsked).map((asked) => formOf(asked).height);
    const bare = Math.max(...all);
    const costs = [...priced, ...lists]
      .filter(isAsked)
      .some((asked) =>
        hasCostLine({ ...scene, ...asked }, formOf(asked).stacked),
      );
    return { bare, height: bare + KEY_LINE * Number(costs) };
  };
  const alike = [...new Set(lists.map(({ question }) => question))]
    .filter((question) => linesOf(question) === 1)
    .map(heightsOf);
  const highest = Math.max(...alike.map(({ height }) => height));
  const lowest = Math.min(...alike.map(({ height }) => height));
  // Nor do keys without costs get an empty line because another question's
  // have them, unless the altitudes of another route need as much: the page
  // would move from one question to the other.
  const isShort =
    alike.some(({ bare, height }) => bare === height) &&
    alike.every(({ bare }) => bare < highest) &&
    every.every(
      (asked) =>
        asked.question !== "altitude" || formOf(asked).height < highest,
    );
  const isSame = lines === 1 && highest - lowest <= KEY_LINE && !isShort;
  const height = isSame ? highest : heightsOf(scene.question).height;
  const form = formOf(scene);
  frame.keys = { form, height, lines };
  frame.height = frame.options + lines * (height + form.gap) - form.gap + 1;
}

/**
 * Where the control stands, between the sky and the choices, and in how
 * many lines.
 *
 * @param {Frame} frame
 * @param {DrawnFlight} flight
 * @param {number} y
 * @param {boolean} adds
 */
function placeAsk(frame, flight, y, adds) {
  const count = flight.questions.length;
  // With a large text they stand below each other, two and two.
  const wraps = (count + Number(adds)) * ASK_WIDTH > frame.width;
  const lines = wraps ? Math.ceil(count / 2) + Number(adds) : 1;
  const height = count > 1 || adds ? FINGER * lines : 0;
  frame.ask = { y, height, width: 0, wraps };
}

/**
 * Without the aircraft: the way, its altitudes, and a key for each choice
 * of two or more. The sentence stands above, and makes room for the readout.
 *
 * @param {Frame} frame
 * @param {DrawnFlight} flight
 * @param {Scene} scene
 */
function placeBlank(frame, flight, scene) {
  frame.flag = 12;
  frame.say = 12;
  frame.sky = 16;
  placeSky(frame, 31, isNarrow(frame) ? 64 : 92);
  frame.names = frame.axis + 22;
  placeAsk(frame, flight, frame.names + 16, false);
  frame.options = frame.ask.y + (frame.ask.height && frame.ask.height + 12);
  const count = scene.list.length;
  if (count === 1) {
    // Nothing to choose from, and its altitude stands in the sky.
    frame.height = frame.options;
    return;
  }
  const names = scene.list.map((choice) => widthOf(choice.short, 13) + 10);
  const least = Math.min(Math.max(FINGER, ...names), 160);
  const most = Math.floor((frame.width + BLANK_GAP) / (least + BLANK_GAP));
  const lines = Math.ceil(count / clamp(most, 1, count));
  const columns = Math.ceil(count / lines);
  frame.blank = {
    columns,
    width: (frame.width - BLANK_GAP * (columns - 1)) / columns,
    gap: BLANK_GAP,
    height: FINGER,
  };
  frame.height = frame.options + lines * (FINGER + BLANK_GAP) - BLANK_GAP + 1;
}

/**
 * Where the sky begins below the flags above it, which stand in it on a PC.
 *
 * @param {Pick<Frame, "sky" | "flag">} frame
 */
export const belowFlags = ({ sky, flag }) => Math.max(sky, flag + 6);

/** How wide and high the button that opens the profile large is, px. */
const LARGE = 28;

/**
 * Where that button is: in the corner of the sky, below the words above it.
 *
 * @param {Frame} frame
 * @returns {Box}
 */
export function cornerOf(frame) {
  const { width } = frame;
  const top = belowFlags(frame) + 2;
  return { left: width - LARGE, top, right: width, bottom: top + LARGE };
}
