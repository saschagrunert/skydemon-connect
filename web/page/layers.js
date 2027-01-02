/**
 * What the large map has over its chart: the GAFOR and the rain radar. Each is
 * on, wherever a flight has it, until the pilot switches it off, which is for
 * good, until they switch it on again.
 */

/** @import { RouteMap } from "../planner.d.ts" */

import { positionAt } from "../draw/view.js";
import { keepLayersOff, keptLayersOff } from "./store.js";

/** @typedef {"gafor" | "rain"} Layer */

/** What the browser didn't keep: it holds until the page is closed. */
let unkept = /** @type {Layer[] | null} */ (null);

/** Those switched off. */
const switchedOff = () => unkept ?? keptLayersOff();

/**
 * Whether the pilot has it on. It is read each time, as another tab may have
 * changed it.
 *
 * @param {Layer} layer
 */
export const isLayerOn = (layer) => !switchedOff().includes(layer);

/**
 * @param {Layer} layer
 * @param {boolean} isOn
 */
export function setLayer(layer, isOn) {
  const others = switchedOff().filter((one) => one !== layer);
  const off = isOn ? others : [...others, layer];
  unkept = keepLayersOff(off) ? null : off;
}

/** Has all be on, as at first, also where the browser kept nothing. */
export function forgetLayers() {
  keepLayersOff([]);
  unkept = null;
}

/** In how many parts a leg is looked at: each is short beside an area. */
const PARTS = 32;

/**
 * Whether some of a flight's way is in an area, in degrees.
 *
 * @param {RouteMap} map
 * @param {{ south: number, north: number, west: number, east: number }} area
 */
export function isIn({ world, routes }, { south, north, west, east }) {
  const has = (/** @type {{ x: number, y: number }} */ place) => {
    const { lat, lon } = positionAt(world, place);
    return lat > south && lat < north && lon > west && lon < east;
  };
  return routes.some(({ points }) =>
    points.some((to, i) => {
      const from = points[i - 1] ?? to;
      return Array.from({ length: PARTS }, (_, part) => part / PARTS).some(
        (share) =>
          has({
            x: to.x + (from.x - to.x) * share,
            y: to.y + (from.y - to.y) * share,
          }),
      );
    }),
  );
}
