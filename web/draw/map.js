// A small map of a flight's routes, north up: the route picked in the
// drawing's blue, the others as hairlines, over the ground, with the airfields
// around. Its coasts are as coarse as the cells of the ground, and it has no
// airspace.

/** @import { MapField, MapGround, MapPoint, RouteMap } from "../planner.d.ts" */
/** @import { Box, Line } from "./types.d.ts" */

import { clamp, crosses, grown, lerp, meets } from "./geometry.js";
import { symbolParts } from "./sky.js";
import { cut, html, round, svg, text, through, widthOf } from "./svg.js";

/** The size of the names, px, and that of the ends' own. */
const SMALL = 12;
const ENDS = 13;
/** The longest a name gets, px. */
const LONGEST = 96;
/** How far a name is from what it is of, px. */
const APART = 9;
/** How large the symbols are, of those of the drawing. */
const SCALE = 0.8;
/** The px between two symbols of points, at least. */
const SYMBOL_GAP = 13;

/** Lengths of the scale, NM: the longest that takes less than a quarter. */
const SCALES = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000];

/**
 * The colours of the ground, for a light page as for a dark one, as they let it
 * through: the highest hill has all of LAND, the lowest valley a little of it.
 */
const LAND = [176, 142, 98];
const SEA = [58, 130, 190];
const SEA_ALPHA = 0.3;
const [VALLEY, HILL] = [0.06, 0.62];
/** What counts as high at least above the lowest, ft: flat country is flat. */
const LEAST_RISE = 1500;

/**
 * The ground: a pixel for each of its places, which the browser smooths.
 *
 * @param {MapGround} ground
 */
export function groundElement({ across, ft }) {
  const down = ft.length / across;
  const canvas = html("canvas", {
    class: "fd-ground",
    width: across,
    height: down,
  });
  const pen = canvas.getContext("2d");
  if (!pen) {
    return canvas;
  }
  const image = pen.createImageData(across, down);
  shades(ft).forEach((shade, i) => image.data.set(shade, i * 4));
  pen.putImageData(image, 0, 0);
  return canvas;
}

/**
 * The colour of each place of the ground: red, green, blue and alpha to 255.
 *
 * @param {number[]} ft
 */
export function shades(ft) {
  const land = ft.filter((one) => one > 0);
  const lowest = land.reduce((a, b) => Math.min(a, b), Infinity);
  const highest = land.reduce((a, b) => Math.max(a, b), 0);
  const rise = Math.max(highest - lowest, LEAST_RISE);
  return ft.map((one) =>
    one === 0
      ? [...SEA, Math.round(SEA_ALPHA * 255)]
      : [...LAND, Math.round(lerp(VALLEY, HILL, (one - lowest) / rise) * 255)],
  );
}

/**
 * The map over its ground.
 *
 * @param {RouteMap} map
 * @param {{
 *   width: number,
 *   height: number,
 *   picked: string,
 *   nameOf: (route: string) => string,
 *   pick: (route: string) => void,
 * }} how its size, the route picked, and what a tap on another one does
 */
export function mapElement(map, { width, height, picked, nameOf, pick }) {
  /** @type {(place: { x: number, y: number }) => [number, number]} */
  const at = ({ x, y }) => [x * width, y * height];
  const own = map.routes.find(({ id }) => id === picked) ?? map.routes[0];
  const others = map.routes.filter((route) => route !== own);
  const names = new Names(width, height);
  const ends = [own.points[0], own.points[own.points.length - 1]];

  const symbols = withSymbols(own.points, at);
  names.lines.push(...linesOf(own.points.map(at)));
  for (const point of [...map.fields, ...symbols]) {
    names.taken.push(around(at(point), 7));
  }
  const scale = scaleOf(map.nm, width, height, names);

  // Its ends first, then the alternates.
  const named = map.fields.filter(({ coded }) => coded);
  const isEnd = named.map((field) => ends.some((end) => isSame(end, field)));
  named.forEach((field, i) => {
    if (isEnd[i]) {
      names.set(at(field), field.id, ENDS, "fd-bold");
    }
  });
  named.forEach((field, i) => {
    if (!isEnd[i]) {
      names.set(at(field), field.id, SMALL, "fd-pale");
    }
  });
  // Along its line, where it is the furthest from the picked one.
  for (const { id, points } of others) {
    names.setAlong(points.map(at), nameOf(id));
  }
  for (const point of symbols) {
    if (point.coded) {
      names.set(at(point), point.id, SMALL, "fd-pale");
    }
  }
  const shown = map.others.filter(({ coded }) => coded);
  for (const field of shown) {
    names.set(at(field), field.id, SMALL, "fd-d");
  }

  return svg(
    "svg",
    { width, height, viewBox: `0 0 ${round(width)} ${round(height)}` },
    ...map.others.map((field) => fieldElement(field, at(field), 3)),
    ...others.map(({ points }) =>
      svg("path", { class: "fd-hair fd-few", d: through(points.map(at)) }),
    ),
    svg("path", { class: "fd-line fd-edge", d: through(own.points.map(at)) }),
    svg("path", { class: "fd-line", d: through(own.points.map(at)) }),
    ...symbols.map(({ kind, ...point }) => {
      const [x, y] = at(point);
      return svg(
        "g",
        {
          class: "fd-symbol",
          transform: `translate(${round(x)} ${round(y)}) scale(${SCALE})`,
        },
        ...symbolParts(kind),
      );
    }),
    ...map.fields.map((field) => fieldElement(field, at(field), 5)),
    scale,
    ...names.elements,
    // Above all else, for the finger.
    ...others.map(({ id, points }) => {
      const hit = svg("path", {
        class: "fd-map-hit",
        d: through(points.map(at)),
      });
      hit.addEventListener("click", () => pick(id));
      return hit;
    }),
  );
}

/**
 * Where a place of a route is, so many NM from its start, as shares of the map.
 *
 * @param {MapPoint[]} points
 * @param {number} nm
 */
export function placeAt(points, nm) {
  const before = points.filter((point) => point.nm < nm).length;
  const next = clamp(before, 1, points.length - 1);
  const [a, b] = [points[next - 1], points[next]];
  const share = b.nm > a.nm ? clamp((nm - a.nm) / (b.nm - a.nm), 0, 1) : 0;
  return { x: lerp(a.x, b.x, share), y: lerp(a.y, b.y, share) };
}

/**
 * Whether two places on the map are about the same.
 *
 * @param {{ x: number, y: number }} a
 * @param {{ x: number, y: number }} b
 */
const isSame = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) < 0.02;

/**
 * The points of a route with room for their symbol, not its ends, which are
 * airfields: one with a name before one without.
 *
 * @param {MapPoint[]} points
 * @param {(place: MapPoint) => [number, number]} at
 */
function withSymbols(points, at) {
  /** @type {[number, number][]} */
  const taken = [at(points[0]), at(points[points.length - 1])];
  /** @type {MapPoint[]} */
  const out = [];
  const inner = points.slice(1, -1).filter(({ extra }) => !extra);
  for (const point of [
    ...inner.filter(({ coded }) => coded),
    ...inner.filter(({ coded }) => !coded),
  ]) {
    const [x, y] = at(point);
    if (taken.every(([a, b]) => Math.hypot(a - x, b - y) >= SYMBOL_GAP)) {
      taken.push([x, y]);
      out.push(point);
    }
  }
  return out;
}

/**
 * An airfield as on a chart: a ring, with its runways through it.
 *
 * @param {MapField} field
 * @param {[number, number]} place
 * @param {number} radius
 */
function fieldElement({ courses }, [x, y], radius) {
  const isOwn = radius > 4;
  const reach = radius + (isOwn ? 3.5 : 0);
  const runways = courses.map((course) => {
    const turn = (course * Math.PI) / 180;
    const [dx, dy] = [Math.sin(turn) * reach, -Math.cos(turn) * reach];
    return `M${round(-dx)} ${round(-dy)}L${round(dx)} ${round(dy)}`;
  });
  return svg(
    "g",
    {
      class: isOwn ? "fd-symbol fd-field" : "fd-field fd-far",
      transform: `translate(${round(x)} ${round(y)})`,
    },
    svg("circle", { r: radius }),
    runways.length > 0 && svg("path", { d: runways.join("") }),
  );
}

/**
 * How long some NM are, in a corner where nothing else is, null without one.
 *
 * @param {number} nm how wide the map is
 * @param {number} width
 * @param {number} height
 * @param {Names} names
 */
function scaleOf(nm, width, height, names) {
  const least = SCALES.filter((one) => one / nm < 0.25);
  const length = least[least.length - 1] ?? SCALES[0];
  const px = (length / nm) * width;
  const words = `${length} NM`;
  const all = px + 6 + widthOf(words, SMALL);
  for (const [x, y] of [
    [width - all - 10, height - 10],
    [10, height - 10],
    [width - all - 10, 18],
    [10, 18],
  ]) {
    const box = { left: x, top: y - SMALL, right: x + all, bottom: y + 3 };
    if (names.isFree(box)) {
      names.taken.push(box);
      return svg(
        "g",
        { class: "fd-scale" },
        svg("path", { d: `M${round(x)} ${y - 7}v5h${round(px)}v-5` }),
        text(x + px + 6, y, words, { class: "fd-d", "font-size": SMALL }),
      );
    }
  }
  return null;
}

/** @type {(place: [number, number], px: number) => Box} */
const around = ([x, y], px) =>
  grown({ left: x, top: y, right: x, bottom: y }, px);

/**
 * The lines from place to place.
 *
 * @param {[number, number][]} places
 * @returns {Line[]}
 */
const linesOf = (places) =>
  places
    .slice(1)
    .map(([x2, y2], i) => ({ x1: places[i][0], y1: places[i][1], x2, y2 }));

/** The names on the map, each only where it touches nothing. */
class Names {
  /** The boxes nothing may touch, and the lines. */
  taken = /** @type {Box[]} */ ([]);
  lines = /** @type {Line[]} */ ([]);
  elements = /** @type {Element[]} */ ([]);

  /**
   * @param {number} width
   * @param {number} height
   */
  constructor(width, height) {
    this.width = width;
    this.height = height;
  }

  /** @param {Box} box */
  isFree(box) {
    return (
      box.left >= 3 &&
      box.top >= 1 &&
      box.right <= this.width - 3 &&
      box.bottom <= this.height - 1 &&
      !this.taken.some((other) => meets(grown(box, 1), other)) &&
      !this.lines.some((line) => crosses(line, grown(box, 2)))
    );
  }

  /**
   * Sets a name beside a place, or nowhere where none is free.
   *
   * @param {[number, number]} place
   * @param {string} words
   * @param {number} size
   * @param {string} as its class
   */
  set([x, y], words, size, as) {
    const name = cut(words, LONGEST, size, as === "fd-bold");
    const wide = widthOf(name, size, as === "fd-bold");
    const beside = APART + wide / 2;
    // Right and left of it, then above and below, and at its corners.
    for (const [across, down] of [
      [beside, 0],
      [-beside, 0],
      [0, -1],
      [0, 1],
      [wide / 2, -1],
      [-wide / 2, -1],
      [wide / 2, 1],
      [-wide / 2, 1],
    ]) {
      const left = x + across - wide / 2;
      // A capital letter is 0.72 of its size high, and others go below it.
      const apart = APART + (down < 0 ? 3 : 1) + size * 0.36;
      const base = y + size * 0.36 + down * apart;
      const box = {
        left,
        top: base - size * 0.76,
        right: left + wide,
        bottom: base + size * 0.22,
      };
      if (this.isFree(box)) {
        this.taken.push(box);
        this.elements.push(
          text(left, base, name, { class: as, "font-size": size }),
        );
        return true;
      }
    }
    return false;
  }

  /**
   * Sets the name of another route beside its line, where that is the furthest
   * from the picked one's.
   *
   * @param {[number, number][]} places
   * @param {string} words
   */
  setAlong(places, words) {
    const spots = linesOf(places).flatMap(({ x1, y1, x2, y2 }) =>
      [0.1, 0.3, 0.5, 0.7, 0.9].map((share) => {
        const x = lerp(x1, x2, share);
        const y = lerp(y1, y2, share);
        const far = Math.min(...this.lines.map((line) => farFrom(line, x, y)));
        return { x, y, far };
      }),
    );
    spots.sort((a, b) => b.far - a.far);
    // On the picked route's own line it would name that.
    spots.some(
      ({ x, y, far }) =>
        far > APART && this.set([x, y], words, SMALL, "fd-pale"),
    );
  }
}

/**
 * How far a place is from a line, px.
 *
 * @param {Line} line
 * @param {number} x
 * @param {number} y
 */
function farFrom({ x1, y1, x2, y2 }, x, y) {
  const [dx, dy] = [x2 - x1, y2 - y1];
  const all = dx * dx + dy * dy;
  const share =
    all > 0 ? clamp(((x - x1) * dx + (y - y1) * dy) / all, 0, 1) : 0;
  return Math.hypot(x - lerp(x1, x2, share), y - lerp(y1, y2, share));
}
