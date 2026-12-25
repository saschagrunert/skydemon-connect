// The clock below the sky: its axis, with minutes along it, or NM where the
// aircraft isn't known, and their figures.

/** @import { Frame, WordBox } from "./types.d.ts" */
/** @import { Places } from "./places.js" */

import { grown } from "./geometry.js";
import { round, svg, text, widthOf } from "./svg.js";

/**
 * The clock: its axis, and its figures, for which the words of the sky make
 * room, as those have more places. Every tick has its figure, or every
 * second one, and so on, but none is missing in between: only beside the
 * end of the flight there may be no room. Where not even one has room for
 * its unit there are none.
 *
 * @param {Places} places
 * @param {number} last where the pick ends, minutes or NM
 * @param {boolean} isBare whether there are no figures, as nobody knows any
 * @returns {SVGElement[]} the axis
 */
export function setClock(places, last, isBare) {
  const { frame } = places;
  const step = clockStep(frame);
  /** @type {ReturnType<typeof clockFace> | null} */
  let face = null;
  for (let every = 1; every <= 6 && !face && !isBare; every++) {
    face = clockFace(places, step, every, last);
  }
  if (!face) {
    return axisElements(frame, step, [], last);
  }
  for (const { box, words } of face.figures) {
    places.words.push(
      text(box.left, box.base, words, {
        class: "fd-d",
        "font-size": frame.small,
      }),
    );
    places.gaps.push(places.gapOf(box));
    places.taken.push(grown(box, 1));
    places.said.push(box);
    places.figures.push(box);
  }
  const ats = face.figures.map((figure) => figure.at);
  return axisElements(frame, step * face.every, ats, last);
}

/**
 * The clock with a figure at every so many steps, null where one between
 * two others has no room, or none has any for the unit, which stands once.
 *
 * @param {Places} places
 * @param {number} step
 * @param {number} every
 * @param {number} last
 */
function clockFace(places, step, every, last) {
  const { frame } = places;
  const blank = frame.form === "blank";
  const unit = blank ? " NM" : frame.inHours ? "" : " min";
  const y = frame.axis - 10;
  /** @type {{ at: number, words: string, box: WordBox }[]} */
  const figures = [];
  for (let at = step * every; at < frame.span; at += step * every) {
    const words = unit ? String(at) : hours(at);
    const box = places.boxOf(
      frame.x(at),
      y,
      words,
      frame.small,
      false,
      "middle",
    );
    figures.push({ at, words, box });
  }
  /** @type {(figure: { box: WordBox }) => boolean} */
  const isFree = ({ box }) =>
    places.isFree({ ...box, left: box.left - 2, right: box.right + 2 }, 2);
  const cut = figures.findIndex((figure) => !isFree(figure));
  const shown = cut < 0 ? figures : figures.slice(0, cut);
  const missing = cut < 0 ? 0 : (last - figures[cut].at) * frame.scaleX;
  const isTight = shown.some(
    ({ box }, i) => i > 0 && box.left - shown[i - 1].box.right < 6,
  );
  if (missing > 32 || isTight || !setUnit(places, shown, unit)) {
    return null;
  }
  return { every, figures: shown };
}

/**
 * Sets the unit behind the first figure with room for it, or, where none
 * has, behind one that makes room to its left, so that both together are over
 * its tick. Returns whether it stands.
 *
 * @param {Places} places
 * @param {{ words: string, box: WordBox }[]} figures
 * @param {string} unit
 */
function setUnit(places, figures, unit) {
  const { frame } = places;
  const width = widthOf(unit, frame.small);
  for (const before of [0, width / 2, width]) {
    for (const [i, figure] of figures.entries()) {
      const { box } = figure;
      const right = box.right + width - before;
      const wider = { ...box, left: box.left - before, right };
      const last = figures[i - 1]?.box.right ?? -6;
      const next = figures[i + 1]?.box.left ?? frame.width;
      const isBetween = last + 6 <= wider.left && right + 6 < next;
      if (isBetween && places.isFree(wider, 2)) {
        figure.words += unit;
        figure.box = wider;
        return true;
      }
    }
  }
  return false;
}

/**
 * Minutes on the clock of a long flight: "30 min", "1 h", "1 h 30", "2 h".
 *
 * @param {number} minutes
 */
const hours = (minutes) =>
  minutes < 60
    ? `${minutes} min`
    : `${Math.floor(minutes / 60)} h ${minutes % 60 || ""}`.trimEnd();

/**
 * How many minutes, or NM, lie between two figures of the clock at least.
 *
 * @param {Pick<Frame, "form" | "span" | "inHours">} frame
 */
export function clockStep({ form, span, inHours }) {
  if (form === "blank") {
    return [1, 2, 5, 10, 20, 50, 100].find((step) => span / step <= 6) ?? 200;
  }
  if (span <= 20) {
    return span <= 5 ? 1 : span <= 9 ? 2 : 5;
  }
  return span <= 100 && !inHours ? 10 : span <= 150 ? 30 : 60;
}

/**
 * The clock's axis: a long tick has its figure, a short one stands between
 * two, and there is none beside the ends of the flights.
 *
 * @param {Frame} frame
 * @param {number} long how much lies between two figures
 * @param {number[]} figures the ones that are there
 * @param {number} last the end of the pick
 */
function axisElements(frame, long, figures, last) {
  const { span, rows, scaleX } = frame;
  const step = clockStep(frame);
  // On a long flight a tick every ten minutes, as far as they stand apart.
  const tick =
    frame.form !== "blank" && step > 10
      ? ([10, 30].find((minutes) => minutes * scaleX >= 5) ?? step)
      : step;
  const y = Math.round(frame.axis);
  let axis = `M${frame.left} ${y + 0.5}H${round(frame.x(span))}`;
  let grid = "";
  for (let at = tick; at < span; at += tick) {
    const beside = [span, last].some((end) => Math.abs(at - end) < 5 / scaleX);
    const x = Math.round(frame.x(at)) + 0.5;
    if (!beside && (figures.includes(at) || tick < long)) {
      axis += `M${x} ${y}v${figures.includes(at) ? -6 : -3}`;
    }
  }
  // Behind the rows, too, only where a figure says which minute it is.
  if (rows) {
    const { field } = rows;
    for (const at of figures) {
      const x = Math.round(frame.x(at)) + 0.5;
      grid += `M${x} ${field.y - 1}V${field.y + field.height + 1}`;
    }
  }
  return [
    svg("path", { class: "fd-axis", d: axis }),
    grid !== "" && svg("path", { class: "fd-grid", d: grid }),
  ].filter((element) => element !== false);
}
