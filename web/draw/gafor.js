// The GAFOR on the map: the areas of Germany filled in the colour of their
// class, the routes of Austria and Switzerland as lines in it, and each with
// its number and class where there is room.

/** @import { Box, WayGafor } from "./types.d.ts" */

import { meets } from "./geometry.js";
import { round, svg, text, through, widthOf } from "./svg.js";

/** @typedef {[number, number]} Place */

/** The size of a label's words, px, and how far its box is around them. */
const SIZE = 11;
const [BESIDE, ABOVE] = [5, 3.5];
/** How many places across and down an area are tried for its label. */
const TRIES = 9;
/** How many of these, the furthest from the edge first. */
const MOST = 12;
/** The least an area or a route has in sight to have one, px. */
const LEAST = 34;
/** Where along a route, as shares of what is in sight of it. */
const ALONG = [0.5, 0.35, 0.65, 0.2, 0.8];

/** What a class is drawn in: its letter has the colour, see draw.css. */
export const classOf = (/** @type {string} */ name) =>
  `gafor-${name.charAt(0).toLowerCase()}`;

/**
 * What a map has names on, each where nothing else is, see Names in map.js.
 *
 * @typedef {{
 *   width: number,
 *   height: number,
 *   isFree: (box: Box) => boolean,
 *   taken: Box[],
 *   elements: Element[],
 * }} Names
 */

/**
 * Those in sight, the areas below the routes. Their labels go to the names.
 *
 * @param {WayGafor[]} places
 * @param {(place: { x: number, y: number }) => Place} at
 * @param {Names} names
 */
export function gaforOn(places, at, names) {
  const { width, height } = names;
  const shown = places
    .map((place) => ({ place, corners: place.corners.map(at) }))
    .filter(({ corners }) => {
      const box = boxOf(corners);
      return (
        box.left < width && box.right > 0 && box.top < height && box.bottom > 0
      );
    });
  const areas = shown.filter(({ place }) => place.isArea);
  const routes = shown.filter(({ place }) => !place.isArea);
  for (const { place, corners } of [...routes, ...areas]) {
    const spots = (place.isArea ? spotsIn : spotsOn)(corners, width, height);
    setLabel(place, spots, names);
  }
  /** @type {(name: string, one: (typeof shown)[0]) => SVGElement} */
  const line = (name, { place, corners }) =>
    svg("path", {
      class: `${name} ${classOf(place.class)}`,
      d: through(corners) + (place.isArea ? "Z" : ""),
    });
  return [
    ...areas.map((one) => line("fd-gafor-area", one)),
    ...routes.map((one) => line("fd-gafor-edge", one)),
    ...routes.map((one) => line("fd-gafor-route", one)),
  ];
}

/**
 * Sets the label of a place at the first of its spots that is free, or nowhere.
 *
 * @param {WayGafor} place
 * @param {Place[]} spots
 * @param {Names} names
 */
function setLabel({ nr, class: name }, spots, names) {
  const words = `${nr} ${name}`;
  const wide = widthOf(words, SIZE, true) / 2 + BESIDE;
  const high = SIZE / 2 + ABOVE;
  /** @type {(spot: Place) => Box} */
  const around = ([x, y]) => ({
    left: x - wide,
    top: y - high,
    right: x + wide,
    bottom: y + high,
  });
  const box = spots.map(around).find((one) => names.isFree(one));
  if (!box) {
    return;
  }
  names.taken.push(box);
  names.elements.push(
    svg(
      "g",
      { class: `fd-gafor-label ${classOf(name)}` },
      svg("rect", {
        x: round(box.left),
        y: round(box.top),
        width: round(2 * wide),
        height: 2 * high,
        rx: 4,
      }),
      text(box.left + BESIDE, box.top + high + SIZE * 0.36, words, {
        class: "fd-bold",
        "font-size": SIZE,
      }),
    ),
  );
}

/** @param {Place[]} places */
function boxOf(places) {
  const box = {
    left: Infinity,
    top: Infinity,
    right: -Infinity,
    bottom: -Infinity,
  };
  for (const [x, y] of places) {
    box.left = Math.min(box.left, x);
    box.top = Math.min(box.top, y);
    box.right = Math.max(box.right, x);
    box.bottom = Math.max(box.bottom, y);
  }
  return box;
}

/**
 * Places in what is in sight of an area, the furthest from its edge first.
 *
 * @param {Place[]} corners
 * @param {number} width
 * @param {number} height
 */
function spotsIn(corners, width, height) {
  const all = boxOf(corners);
  const [left, right] = [Math.max(all.left, 0), Math.min(all.right, width)];
  const [top, bottom] = [Math.max(all.top, 0), Math.min(all.bottom, height)];
  if (right - left < LEAST || bottom - top < LEAST / 2) {
    return [];
  }
  /** @type {{ spot: Place, far: number }[]} */
  const spots = [];
  for (let i = 0.5; i < TRIES; i++) {
    for (let j = 0.5; j < TRIES; j++) {
      const x = left + ((right - left) * i) / TRIES;
      const y = top + ((bottom - top) * j) / TRIES;
      if (isWithin(corners, x, y)) {
        const edge = Math.min(x - left, right - x, y - top, bottom - y);
        const far = corners.reduce(
          (least, [a, b]) => Math.min(least, Math.hypot(a - x, b - y)),
          edge,
        );
        spots.push({ spot: [x, y], far });
      }
    }
  }
  return spots
    .sort((a, b) => b.far - a.far)
    .slice(0, MOST)
    .map(({ spot }) => spot);
}

/**
 * Places on what is in sight of a route.
 *
 * @param {Place[]} corners
 * @param {number} width
 * @param {number} height
 */
function spotsOn(corners, width, height) {
  const sight = { left: 0, top: 0, right: width, bottom: height };
  /** @type {Place[]} */
  const seen = [];
  for (let i = 1; i < corners.length; i++) {
    const [[ax, ay], [bx, by]] = [corners[i - 1], corners[i]];
    const steps = Math.min(Math.ceil(Math.hypot(bx - ax, by - ay) / 6), 400);
    for (let n = 0; n < steps; n++) {
      const x = ax + ((bx - ax) * n) / steps;
      const y = ay + ((by - ay) * n) / steps;
      if (meets(sight, { left: x, top: y, right: x, bottom: y })) {
        seen.push([x, y]);
      }
    }
  }
  const box = boxOf(seen);
  return Math.max(box.right - box.left, box.bottom - box.top) < LEAST
    ? []
    : ALONG.map((share) => seen[Math.floor(seen.length * share)]);
}

/**
 * Whether a place is in an outline: a line from there to the east crosses it an
 * odd number of times then.
 *
 * @param {Place[]} corners
 * @param {number} x
 * @param {number} y
 */
export const isWithin = (corners, x, y) =>
  corners.reduce((isIn, [bx, by], i) => {
    const [ax, ay] = corners.at(i - 1) ?? [bx, by];
    return ay > y !== by > y && x < ax + ((y - ay) * (bx - ax)) / (by - ay)
      ? !isIn
      : isIn;
  }, false);
