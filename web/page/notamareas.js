/**
 * The areas of NOTAMs, to draw them on the map and in the drawing: which have
 * one worth that, and where it is. EasyVFR sends the outline of some, and of
 * others but a circle around what they are for, often a larger one than that.
 */

/** @import { NotamArea, NotamLimit, RouteMap } from "../planner.d.ts" */
/** @import { WayArea } from "../draw/types.d.ts" */
/** @import { Item, Notam } from "./notamwords.js" */

/** A corner: its longitude, as GeoJSON has it first, and its latitude. */
/** @typedef {[number, number]} Corner */

/** An outline, and those of the holes in it. */
/** @typedef {Corner[][]} Polygon */

/**
 * @typedef {object} Outlines
 * @property {Polygon[]} polygons
 * @property {boolean} isAbout whether it is but a circle around
 */

/** How deep collections of GeoJSON in collections are read. */
const DEEPEST = 3;
/** The fewest corners of an outline. */
const FEWEST = 3;
/**
 * How high a circle is at most to be drawn, in degrees of latitude, so 30 NM
 * around its middle: a larger one is of a region, and says nothing of where.
 */
const HIGHEST = 1;
const CIRCLE = 360;

/**
 * The outlines of a NOTAM's geometry, null for one without any: of points and
 * lines there is nothing within.
 *
 * @param {any} geometry GeoJSON, of which nothing is sure
 * @param {unknown} source where EasyVFR has it from
 * @returns {Outlines | null}
 */
export function outlinesOf(geometry, source) {
  const polygons = polygonsOf(geometry, DEEPEST);
  return polygons.length > 0
    ? { polygons, isAbout: String(source).startsWith("qline_circle") }
    : null;
}

/**
 * @param {any} geometry
 * @param {number} depth
 * @returns {Polygon[]}
 */
function polygonsOf(geometry, depth) {
  const { type, coordinates, geometries } = geometry ?? {};
  if (type === "GeometryCollection" && Array.isArray(geometries) && depth > 0) {
    return geometries.flatMap((one) => polygonsOf(one, depth - 1));
  }
  const all =
    type === "Polygon"
      ? [coordinates]
      : type === "MultiPolygon"
        ? coordinates
        : [];
  return (Array.isArray(all) ? all : []).flatMap((rings) => {
    const [outer, ...holes] = Array.isArray(rings) ? rings.map(ringOf) : [];
    return outer ? [[outer, ...holes.filter((ring) => ring !== null)]] : [];
  });
}

/**
 * A ring, null for one that is none: across 180° its longitudes go on beyond
 * that.
 *
 * @param {any} places
 * @returns {Corner[] | null}
 */
function ringOf(places) {
  if (!Array.isArray(places)) {
    return null;
  }
  /** @type {Corner[]} */
  const ring = [];
  for (const place of places) {
    const [lon, lat] = Array.isArray(place) ? place : [];
    if (
      !(typeof lon === "number" && Math.abs(lon) <= CIRCLE) ||
      !(typeof lat === "number" && Math.abs(lat) <= 90)
    ) {
      return null;
    }
    const before = ring.at(-1)?.[0] ?? lon;
    ring.push([lon + CIRCLE * Math.round((before - lon) / CIRCLE), lat]);
  }
  return ring.length >= FEWEST ? ring : null;
}

/** NOTAMs of airspace, by their Q-code: of its use, and of warnings. */
const AIRSPACE = /^Q[RW]/;
/** One that ends, or withdraws, what it is of. */
const OVER = /^Q..C(D|N)$/;
/** What EasyVFR calls one that has an area of its own. */
const GRAPHICAL = new Set(["area", "airspace"]);

/**
 * Whether the area of a NOTAM is drawn: where it is one of airspace, and says
 * where that is.
 *
 * @param {Notam} notam
 */
export function isDrawn({ code, format, outlines }) {
  if (!outlines || OVER.test(code)) {
    return false;
  }
  const lats = outlines.polygons.flat(2).map(([, lat]) => lat);
  // As little as the circle it is of is rounded to doesn't matter.
  const high = most(lats) - least(lats) - 0.01;
  return (
    (GRAPHICAL.has(format) || AIRSPACE.test(code)) &&
    (!outlines.isAbout || high <= HIGHEST)
  );
}

/** @param {number[]} all */
const most = (all) => all.reduce((a, b) => Math.max(a, b), -Infinity);
/** @param {number[]} all */
const least = (all) => all.reduce((a, b) => Math.min(a, b), Infinity);

// ---- On the map

/**
 * NOTAMs' areas as the map has them, those to look at above the others.
 *
 * @param {Pick<RouteMap, "world">} map
 * @param {Item[]} items
 * @returns {WayArea[]}
 */
export const areasOn = ({ world }, items) =>
  items
    .filter(({ notam }) => notam.outlines)
    .map(({ notam: { id, outlines }, look, isThen }) => ({
      id,
      isLook: look !== "" && isThen,
      isAbout: outlines?.isAbout === true,
      polygons: (outlines?.polygons ?? []).map((rings) =>
        ringsOn(world, rings),
      ),
    }))
    .sort((a, b) => Number(a.isLook) - Number(b.isLook));

/**
 * Rings, the outer one first, or a line, as shares of the map: all as many times
 * around the world as brings the middle of the first the closest to the map's.
 *
 * @param {RouteMap["world"]} world
 * @param {number[][][]} rings of longitudes and latitudes
 */
export function ringsOn(world, rings) {
  const easts = rings[0].map(([lon]) => lon / CIRCLE + 0.5);
  const middle = (least(easts) + most(easts)) / 2;
  const around = Math.round(world.x + world.across / 2 - middle);
  return rings.map((ring) =>
    ring.map(([lon, lat]) => ({
      x: (lon / CIRCLE + 0.5 + around - world.x) / world.across,
      y: (southOf(lat) - world.y) / world.down,
    })),
  );
}

/** The most of a latitude that Mercator's map has. */
const LAST = 85;

/**
 * How far south a latitude is on Mercator's map of the world, of that.
 *
 * @param {number} lat
 */
function southOf(lat) {
  const turn = (Math.min(Math.max(lat, -LAST), LAST) * Math.PI) / 180;
  return 0.5 - Math.asinh(Math.tan(turn)) / (2 * Math.PI);
}

/**
 * The areas that a place on the map is in, what is drawn above first.
 *
 * @param {WayArea[]} areas
 * @param {{ x: number, y: number }} place
 */
export const areasAt = (areas, { x, y }) =>
  areas
    .filter(({ polygons }) =>
      polygons.some(
        (rings) =>
          rings.flatMap((ring) =>
            ring.filter((b, i) => {
              const a = ring.at(i - 1) ?? b;
              return (
                a.y > y !== b.y > y &&
                x < a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y)
              );
            }),
          ).length %
            2 ===
          1,
      ),
    )
    .reverse();

// ---- On the way

/**
 * The areas as the Go part takes them, each with the NOTAM it is of. A hole in
 * one counts as a part of it.
 *
 * @param {Notam[]} notams
 * @returns {{ notam: Notam, area: NotamArea }[]}
 */
export const areasOf = (notams) =>
  notams.flatMap((notam) =>
    (notam.outlines?.polygons ?? []).map(([outer]) => ({
      notam,
      area: {
        corners: outer.map(([lon, lat]) => /** @type {Corner} */ ([lat, lon])),
        low: notam.low,
        high: notam.high,
      },
    })),
  );

/** What EasyVFR's numbers of what a limit is above are. */
const ABOVE = /** @type {Map<unknown, NotamLimit["of"]>} */ (
  new Map([
    [0, "ground"],
    [1, "sea"],
    [2, "level"],
  ])
);
/** What each of its units is in feet: metres, feet and flight levels. */
const LEVEL = 6;
const FEET = new Map([
  [0, 1 / 0.3048],
  [1, 1],
  [LEVEL, 100],
]);

/**
 * A limit, null for one that isn't told, or that nobody can read.
 *
 * @param {any} limit
 * @returns {NotamLimit | null}
 */
export function limitOf(limit) {
  const { value, unit, referenceDatum } = limit ?? {};
  const of = unit === LEVEL ? "level" : ABOVE.get(referenceDatum);
  const ft = value * (FEET.get(unit) ?? NaN);
  return of && typeof value === "number" && Number.isFinite(ft)
    ? { of, ft }
    : null;
}
