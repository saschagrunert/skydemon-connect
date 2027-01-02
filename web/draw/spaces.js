// The airspace on the way: each where the way goes through it, as high as it
// is, what the flight is in and needs a clearance for so that it stands out. A
// hint, as is the ground: nothing says that a way is clear of any.

/** @import { Choice, SpaceKind } from "../planner.d.ts" */
/**
 * @import {
 *   Box,
 *   Candidate,
 *   DrawnSpace,
 *   DrawnSpaces,
 *   Frame,
 *   Line,
 *   Shape,
 *   Sky,
 * } from "./types.d.ts"
 */
/** @import { Places } from "./places.js" */

import { belowFlags, isNarrow } from "./frame.js";
import { clamp, linesThrough } from "./geometry.js";
import { alongOf, perNM } from "./shape.js";
import { svg, text, through, widthOf } from "./svg.js";

/** What nobody has to ask for unless it is known to be active: else only the
 * large profile has room for it. */
const QUIET = new Set(["Q", "TRA"]);

/**
 * Whether an airspace has a dashed outline: where it is but now and then, or
 * not as the flight is there, or only about there.
 *
 * @param {DrawnSpace} space
 */
export const isDashed = ({ kind, asks, isAbout = false, isOff = false }) =>
  (QUIET.has(kind) && !asks) || isAbout || isOff;

/** What a flight by VFR can't be in, whoever it asks. */
const CLOSED = new Set(["P", "A"]);

/** What a kind is in words, for a screen reader, after "through". */
export const KINDS = /** @type {Record<DrawnSpace["kind"], string>} */ ({
  P: "a prohibited area",
  R: "a restricted area",
  A: "class A airspace",
  B: "class B airspace",
  C: "class C airspace",
  CTR: "a control zone",
  D: "class D airspace",
  RMZ: "a radio mandatory zone",
  TMZ: "a transponder mandatory zone",
  Q: "a danger area",
  TRA: "a reserved area",
  NOTAM: "the area of a NOTAM",
});

/**
 * The class of what stands for an airspace, by whether the flight is in it.
 *
 * @param {Pick<DrawnSpace, "kind" | "asks">} space
 */
export const spaceClass = ({ kind, asks }) =>
  asks ? (CLOSED.has(kind) ? "fd-closed" : "fd-asks") : "";

/**
 * All classes of what an airspace is drawn as.
 *
 * @param {DrawnSpace} space
 */
export const shapeClass = (space) => classOf("fd-space", space);

/**
 * @param {string} part
 * @param {DrawnSpace} space
 */
const classOf = (part, space) =>
  [
    part,
    isDashed(space) && "fd-at-times",
    space.kind === "NOTAM" && "fd-notam",
    spaceClass(space),
  ]
    .filter(Boolean)
    .join(" ");

/**
 * The outline of an airspace, px, within the sky: none where it isn't in it.
 *
 * @param {Pick<Sky, "y" | "sky" | "axis">} frame
 * @param {(nm: number) => number} xOf
 * @param {Pick<DrawnSpace, "nm" | "low" | "high">} space
 * @returns {[number, number][]}
 */
export function outlineOf({ y, sky, axis }, xOf, { nm, low, high }) {
  /** @type {(fts: number[]) => [number, number][]} */
  const along = (fts) =>
    fts.map((ft, i) => [xOf(nm[i]), clamp(y(ft), sky, axis)]);
  const [floor, ceiling] = [along(low), along(high)];
  return floor.some(([, bottom], i) => bottom - ceiling[i][1] >= 1)
    ? [...floor, ...ceiling.reverse()]
    : [];
}

/**
 * Says where a place so many NM from the start stands, px.
 *
 * @param {Sky} frame
 * @param {Choice} pick
 * @param {Shape | null} shape null where the aircraft isn't known
 * @returns {(nm: number) => number}
 */
function placeOf(frame, pick, shape) {
  const per = perNM(frame, pick);
  const along = shape && alongOf(pick, shape);
  return (nm) => frame.x(along ? along(nm)[0] : nm * per);
}

/**
 * The airspace in the sky, what the flight is in above the rest, as outlines
 * below the flags' words. On a phone only what the flight is in and has to ask
 * for: the large profile has the rest.
 *
 * @param {Frame} frame
 * @param {Choice} pick
 * @param {Shape | null} shape
 * @param {DrawnSpaces} spaces
 */
function outlinesOf(frame, pick, shape, { spaces }) {
  const xOf = placeOf(frame, pick, shape);
  const sky = { y: frame.y, sky: belowFlags(frame), axis: frame.axis };
  return spaces
    .filter(
      ({ kind, isQuiet = false, asks }) =>
        !isQuiet && (asks || (!QUIET.has(kind) && !isNarrow(frame))),
    )
    .sort((a, b) => Number(a.asks) - Number(b.asks))
    .map((space) => ({ space, outline: outlineOf(sky, xOf, space) }))
    .filter(({ outline }) => outline.length > 0);
}

/**
 * The airspace in the sky without its edges, which are cut for the words.
 *
 * @param {Frame} frame
 * @param {Choice} pick
 * @param {Shape | null} shape
 * @param {DrawnSpaces} spaces
 */
export const spaceElements = (frame, pick, shape, spaces) =>
  outlinesOf(frame, pick, shape, spaces).map(({ space, outline }) =>
    svg("path", {
      class: `${shapeClass(space)} fd-edgeless`,
      d: through(outline) + "Z",
    }),
  );

/**
 * Its edges.
 *
 * @param {Frame} frame
 * @param {Choice} pick
 * @param {Shape | null} shape
 * @param {DrawnSpaces} spaces
 */
export const edgeElements = (frame, pick, shape, spaces) =>
  outlinesOf(frame, pick, shape, spaces).map(({ space, outline }) =>
    svg("path", {
      class: classOf("fd-bounds", space),
      d: through(outline) + "Z",
    }),
  );

/**
 * The same as lines, which the words of the sky rather keep clear of.
 *
 * @param {Frame} frame
 * @param {Choice} pick
 * @param {Shape | null} shape
 * @param {DrawnSpaces} spaces
 * @returns {Line[]}
 */
export const edgesOf = (frame, pick, shape, spaces) =>
  outlinesOf(frame, pick, shape, spaces).flatMap(({ outline }) =>
    linesThrough([...outline, outline[0]]),
  );

/**
 * Sets the kind of each airspace that the flight is in and has to ask for at
 * its line, where nothing else is: once for some of a kind in a row.
 *
 * @param {Places} places
 * @param {Choice} pick
 * @param {Shape | null} shape
 * @param {DrawnSpaces} spaces
 * @param {(box: Box) => number} hillCost see hills.js
 */
export function setSpaces(places, pick, shape, { spaces }, hillCost) {
  const { frame } = places;
  const { small } = frame;
  const xOf = placeOf(frame, pick, shape);
  for (const { kind, from, to, tops, floors } of rowsOf(spaces)) {
    const [left, right] = [xOf(from), xOf(to)];
    // Within its edges, or over both of a narrow one.
    const half = Math.max(9, widthOf(kind, small, true) / 2 + 2);
    const inset = Math.min(half, (right - left) / 2);
    /** @type {Candidate[]} */
    const candidates = [];
    // Within one of them, above the ground.
    const lowest = Math.max(...floors.map((ft) => frame.y(ft)));
    const bottom = Math.min(lowest, frame.axis) - 2;
    for (let x = left + inset; x <= right - inset; x += 4) {
      const top = Math.max(belowFlags(frame), ...tops.map((ft) => frame.y(ft)));
      for (let y = top + small; y < bottom; y += 5) {
        const box = places.boxOf(x, y, kind, small, true, "middle");
        candidates.push({
          cost: (x - left) / 60 + (y - top) / 60 + hillCost(box),
          ...{ x, y, words: kind, anchor: "middle" },
        });
      }
    }
    const of = `fd-in-space ${spaceClass({ kind, asks: true })} ${kind === "NOTAM" ? "fd-notam" : ""}`;
    places.place(candidates, { size: small, bold: true, of });
  }
}

/**
 * Where a flight is in airspace it has to ask for, in rows of one kind.
 *
 * @param {DrawnSpace[]} spaces
 */
function rowsOf(spaces) {
  /** @type {{ kind: DrawnSpace["kind"], from: number, to: number, tops: number[], floors: number[] }[]} */
  const rows = [];
  const parts = spaces
    .filter(({ asks }) => asks)
    .flatMap(({ kind, low, high, in: all }) =>
      all.map(([from, to]) => ({
        ...{ kind, from, to },
        tops: [Math.max(...high)],
        floors: [Math.min(...low)],
      })),
    )
    .sort((a, b) => a.from - b.from);
  for (const part of parts) {
    const row = rows.find(
      ({ kind, to }) => kind === part.kind && part.from <= to + 0.1,
    );
    if (row) {
      row.to = Math.max(row.to, part.to);
      row.tops.push(...part.tops);
      row.floors.push(...part.floors);
    } else {
      rows.push(part);
    }
  }
  return rows;
}

/** How high the mark of a choice is, px, and the size of its letters. */
const MARK = 14;
const LETTERS = 12;

/**
 * How wide the mark of a kind is, px.
 *
 * @param {SpaceKind} kind
 */
export const markWidth = (kind) =>
  Math.max(MARK, widthOf(kind, LETTERS, true) + 6);

/**
 * The mark of a choice that leads through airspace: its kind, as wide as it
 * takes, from 0 on or up to it.
 *
 * @param {SpaceKind} kind
 * @param {boolean} isOn
 */
export function spaceMark(kind, isOn) {
  const width = markWidth(kind);
  const x = isOn ? 0 : -width;
  return svg(
    "g",
    { class: spaceClass({ kind, asks: true }) },
    svg("rect", { ...{ x, y: -MARK / 2, width, height: MARK, rx: 4 } }),
    text(x + width / 2, LETTERS * 0.36, kind, {
      "text-anchor": "middle",
      "font-size": LETTERS,
    }),
  );
}

/**
 * What airspace a place of the flight is in, in words, "" for none.
 *
 * @param {DrawnSpaces} spaces
 * @param {number} nm
 */
export function spaceWords({ spaces }, nm) {
  const all = spaces.filter(({ in: parts }) =>
    parts.some(([from, to]) => nm >= from && nm <= to),
  );
  return all.length > 0
    ? `in ${[
        ...new Set(
          all.map(
            ({ kind, isOff, told }) =>
              KINDS[kind] +
              (isOff ? " that isn't active" : told ? ` ${told}` : ""),
          ),
        ),
      ].join(" and ")}`
    : "";
}
