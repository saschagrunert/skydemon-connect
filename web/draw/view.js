// The part of a map that is looked at, and the tiles of a chart below it. Such
// tiles are squares of Mercator's map of the world: on each level twice as many
// across as on the one before, from the one of level 0 on.

/** @import { MapWorld, RouteMap } from "../planner.d.ts" */

import { clamp, lerp } from "./geometry.js";

/**
 * A part of a map: where its north-western corner is, and how wide it is, as
 * shares of the map. It is as much of the map's height as of its width.
 *
 * @typedef {{ x: number, y: number, share: number }} View
 */

/** @type {View} */
export const WHOLE = { x: 0, y: 0, share: 1 };

/** How wide a tile is where it is shown as large as it is made for, px. */
const TILE = 256;
/** The levels the chart has with what a pilot looks for. */
const [FIRST, LAST] = [7, 12];
/**
 * How much smaller than made for the tiles of the first one are shown: there
 * are none of a level before. Its words are too small by then, its borders and
 * airspaces not, and it takes a phone's small map 45 tiles at most, some 3 MB.
 */
const LEAST = 0.2;
/** How much larger those of the last one are at most: blurred, but read. */
const MOST = 2;

/**
 * A view within the map.
 *
 * @param {View} view
 * @returns {View}
 */
const within = ({ x, y, share }) => ({
  x: clamp(x, 0, 1 - share),
  y: clamp(y, 0, 1 - share),
  share,
});

/**
 * A view from closer or from further away: what is at a place stays there.
 *
 * @param {View} view
 * @param {number} times how much closer
 * @param {{ x: number, y: number }} at as shares of what is seen
 * @param {number} least the smallest share, see leastShare
 */
export function zoomed(view, times, at, least) {
  const share = clamp(view.share / times, least, 1);
  return within({
    x: view.x + at.x * (view.share - share),
    y: view.y + at.y * (view.share - share),
    share,
  });
}

/**
 * A view of what is further east and south, by shares of what is seen.
 *
 * @param {View} view
 * @param {number} east
 * @param {number} south
 */
export const moved = (view, east, south) =>
  within({
    ...view,
    x: view.x + east * view.share,
    y: view.y + south * view.share,
  });

/**
 * The smallest share of a map to look at: closer, its chart has no more.
 *
 * @param {MapWorld} world
 * @param {number} width of the map on the page, px
 */
export const leastShare = (world, width) =>
  Math.min(1, width / (TILE * MOST * 2 ** LAST * world.across));

/**
 * Where a place of a map is in a view, as shares of that.
 *
 * @template {{ x: number, y: number }} T
 * @param {T} place
 * @param {View} view
 * @returns {T}
 */
export const seenAt = (place, view) => ({
  ...place,
  x: (place.x - view.x) / view.share,
  y: (place.y - view.y) / view.share,
});

/**
 * Where a position is on a map, as shares of it, see MapWorld: less than 0 or
 * more than 1 beside it.
 *
 * @param {MapWorld} world
 * @param {{ lat: number, lon: number }} position
 */
export function spotOf(world, { lat, lon }) {
  const north = Math.asinh(Math.tan((lat * Math.PI) / 180)) / (2 * Math.PI);
  // The short way round, as seen from its middle.
  const east = (lon + 180) / 360 - world.x - world.across / 2;
  return {
    x: (east - Math.round(east)) / world.across + 0.5,
    y: (0.5 - north - world.y) / world.down,
  };
}

/**
 * The position of a place on a map, the other way around.
 *
 * @param {MapWorld} world
 * @param {{ x: number, y: number }} place
 */
export function positionAt(world, { x, y }) {
  const north = 0.5 - world.y - y * world.down;
  const east = world.x + x * world.across;
  return {
    lat: (Math.atan(Math.sinh(north * 2 * Math.PI)) * 180) / Math.PI,
    lon: (east - Math.floor(east)) * 360 - 180,
  };
}

/** How much of a view is free beside what it is of, at each side. */
const MARGIN = 0.14;

/**
 * The view of all of some places of a map.
 *
 * @param {{ x: number, y: number }[]} places
 * @param {number} least as zoomed has it
 */
export function around(places, least) {
  const [xs, ys] = [places.map(({ x }) => x), places.map(({ y }) => y)];
  const [west, east] = [Math.min(...xs), Math.max(...xs)];
  const [north, south] = [Math.min(...ys), Math.max(...ys)];
  const wide = Math.max(east - west, south - north) / (1 - 2 * MARGIN);
  const share = clamp(wide, least, 1);
  return within({
    x: (west + east - share) / 2,
    y: (north + south - share) / 2,
    share,
  });
}

/**
 * A map as it is seen: its places are shares of the view then, less than 0 or
 * more than 1 for those outside.
 *
 * @param {RouteMap} map
 * @param {View} view
 * @returns {RouteMap}
 */
export function seen(map, view) {
  /** @type {<T extends { x: number, y: number }>(place: T) => T} */
  const at = (place) => seenAt(place, view);
  return {
    ...map,
    nm: map.nm * view.share,
    routes: map.routes.map((route) => ({
      ...route,
      points: route.points.map(at),
    })),
    fields: map.fields.map(at),
    others: map.others.map(at),
  };
}

/**
 * A tile: its level, how far east and south it is there, and its key. East may
 * be outside of the world, for a map across 180°.
 *
 * @typedef {{ key: string, level: number, east: number, south: number }} Tile
 */

/**
 * The tiles of the chart below a view, null for one from too far away.
 *
 * @param {MapWorld} world where the map is
 * @param {View} view
 * @param {number} width of the view on the page, px
 * @returns {Tile[] | null}
 */
export function tilesOf(world, view, width) {
  const { west, north, across, down } = partOf(world, view);
  const zoom = Math.log2(width / (TILE * across));
  if (zoom < FIRST + Math.log2(LEAST)) {
    return null;
  }
  const level = clamp(Math.floor(zoom), FIRST, LAST);
  const count = 2 ** level;
  /** @type {Tile[]} */
  const tiles = [];
  const [right, low] = [(west + across) * count, (north + down) * count];
  for (let south = Math.floor(north * count); south < low; south++) {
    for (let east = Math.floor(west * count); east < right; east++) {
      if (south >= 0 && south < count) {
        tiles.push({ key: `${level}/${east}/${south}`, level, east, south });
      }
    }
  }
  return tiles;
}

/**
 * Where a tile is on the page, px, null for one outside of the view.
 *
 * @param {Tile} tile
 * @param {MapWorld} world
 * @param {View} view
 * @param {number} width
 * @param {number} height
 */
export function placeOf({ level, east, south }, world, view, width, height) {
  const { west, north, across, down } = partOf(world, view);
  // To whole px, so that no gap is seen between two.
  const [left, right] = [east, east + 1].map((x) =>
    Math.round(((x / 2 ** level - west) / across) * width),
  );
  const [top, bottom] = [south, south + 1].map((y) =>
    Math.round(((y / 2 ** level - north) / down) * height),
  );
  return right > 0 && bottom > 0 && left < width && top < height
    ? { left, top, width: right - left, height: bottom - top }
    : null;
}

/**
 * The part of the world that a view has.
 *
 * @param {MapWorld} world
 * @param {View} view
 */
const partOf = (world, { x, y, share }) => ({
  west: world.x + x * world.across,
  north: world.y + y * world.down,
  across: world.across * share,
  down: world.down * share,
});

/** How many places of a leg are looked at, see isLeftFreer. */
const STEPS = 12;
/** How much more an airfield counts than such a place. */
const FIELD = 20;

/**
 * Whether what is on a map covers less of all its routes and their airfields in
 * a left corner than in the right one: these go to any side.
 *
 * @param {RouteMap} map
 * @param {{ width: number, height: number }} size of that, as shares of the map
 * @param {boolean} isTop whether in an upper corner
 */
export function isLeftFreer({ routes, fields }, { width, height }, isTop) {
  /** @type {(place: { x: number, y: number }) => number} */
  const side = ({ x, y }) =>
    (isTop ? y : 1 - y) > height ? 0 : x < width ? 1 : x > 1 - width ? -1 : 0;
  const places = routes.flatMap(({ points }) =>
    points.slice(1).flatMap((b, i) =>
      Array.from({ length: STEPS }, (_, step) => ({
        x: lerp(points[i].x, b.x, step / STEPS),
        y: lerp(points[i].y, b.y, step / STEPS),
      })),
    ),
  );
  // Less than nothing where the right one covers more.
  const covered =
    places.reduce((sum, place) => sum + side(place), 0) +
    fields.reduce((sum, place) => sum + side(place) * FIELD, 0);
  return covered < 0;
}
