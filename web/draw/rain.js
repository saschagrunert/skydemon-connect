// The rain radar over a map's chart: a picture for each time, of all of the map
// that Germany's weather service has, whose radars see some way beyond its
// borders. It is asked for a picture only as that one is to be seen.

/** @import { MapWorld } from "../planner.d.ts" */
/** @import { View } from "./view.js" */

import { html } from "./svg.js";

const HOST = "https://maps.dwd.de/geoserver/dwd/wms";
/** The one they say stands for the radar that is the best to look at. */
const LAYER = "dwd:Niederschlagsradar";
/** How wide the world is on Mercator's map, m. */
const WORLD = 40_075_016.686;
/** What they have a picture of, m there from its middle. */
const AREA = {
  west: 162_894,
  south: 5_729_950,
  east: 2_085_194,
  north: 7_602_217,
};
/** What a pixel is, m there: the radar has nothing finer. */
const PIXEL = 1000;
/** The least side of a picture, px. */
const LEAST = 64;
/** How long what is to be seen stays before it is asked for, ms. */
const STILL = 150;

/** @typedef {"coming" | "there" | "lost"} RainState */

/**
 * The times to show, ms: the one that is seen, the others to ask for, too, and
 * that of the newest radar, from which on they are a forecast.
 *
 * @typedef {{ at: number, others: number[], newest: number }} RainTimes
 */

/**
 * The part of a map that they have a picture of: its sides, m, and where it is,
 * as shares of the map.
 *
 * @param {MapWorld} world where the map is
 */
export function rainPart({ x, y, across, down }) {
  // Once around, for a map across 180°.
  const middle = x + across / 2 - 0.5;
  const left = (x - Math.round(middle) - 0.5) * WORLD;
  const top = (0.5 - y) * WORLD;
  const [wide, high] = [across * WORLD, down * WORLD];
  const west = Math.max(left, AREA.west);
  const east = Math.min(left + wide, AREA.east);
  const north = Math.min(top, AREA.north);
  const south = Math.max(top - high, AREA.south);
  return {
    sides: [west, south, east, north].map(Math.round),
    place: {
      left: (west - left) / wide,
      top: (top - north) / high,
      width: (east - west) / wide,
      height: (north - south) / high,
    },
  };
}

/**
 * The address of a picture.
 *
 * @param {number[]} sides as rainPart has them
 * @param {number} at its time, ms
 * @param {number} newest as RainTimes has it
 */
export function rainAddress(sides, at, newest) {
  const [west, south, east, north] = sides;
  const px = (/** @type {number} */ m) =>
    String(Math.max(Math.round(m / PIXEL), LEAST));
  return `${HOST}?${new URLSearchParams({
    service: "WMS",
    version: "1.3.0",
    request: "GetMap",
    layers: LAYER,
    styles: "",
    format: "image/png",
    transparent: "true",
    crs: "EPSG:3857",
    bbox: sides.join(),
    width: px(east - west),
    height: px(north - south),
    time: new Date(at).toISOString(),
    // Not theirs: what was a forecast isn't the radar once it is that time.
    newest: new Date(newest).toISOString(),
  })}`;
}

/** @typedef {{ image: HTMLImageElement, state: RainState }} Picture */

export class Rain {
  element = html("div", { class: "fd-rain" });
  /** By their addresses. */
  #pictures = /** @type {Map<string, Picture>} */ (new Map());
  /** The map and the newest radar they are of, "" for none. */
  #of = "";
  /** The address of the one to be seen, and whether all were asked for. */
  #seen = "";
  #hadAll = false;
  #timer = 0;
  #changed;

  /** @param {() => void} changed called as a picture came, or won't */
  constructor(changed) {
    this.#changed = changed;
  }

  /**
   * Shows the radar. What came stays as long as the map and the newest one are
   * the same. One that didn't is asked for again as it is looked for again, or
   * all are asked for.
   *
   * @param {MapWorld} world
   * @param {View} view
   * @param {RainTimes} times
   * @returns {RainState} what there is of the one to be seen
   */
  show(world, { x, y, share }, { at, others, newest }) {
    this.element.style.transform = `scale(${1 / share}) translate(${-x * 100}%, ${-y * 100}%)`;
    const { sides, place } = rainPart(world);
    const of = [...sides, newest].join();
    const seen = rainAddress(sides, at, newest);
    const hasAll = others.length > 0;
    if (hasAll ? !this.#hadAll : seen !== this.#seen) {
      this.forgive();
    }
    this.#seen = seen;
    this.#hadAll = hasAll;
    clearTimeout(this.#timer);
    const wanted = [at, ...others].map((t) => rainAddress(sides, t, newest));
    if (of !== this.#of || wanted.some((one) => !this.#pictures.has(one))) {
      // Not each that a slider passes, nor each size of a window.
      this.#timer = setTimeout(() => {
        if (of !== this.#of) {
          this.#clear();
          this.#of = of;
        }
        for (const address of wanted) {
          if (!this.#pictures.has(address)) {
            this.#ask(address, place);
          }
        }
        this.#mark();
      }, STILL);
    }
    this.#mark();
    return this.#pictures.get(seen)?.state ?? "coming";
  }

  /** Shows none. */
  hide() {
    clearTimeout(this.#timer);
    this.#clear();
  }

  /** Forgets what didn't come, so that the next show asks for it again. */
  forgive() {
    for (const [address, { image, state }] of this.#pictures) {
      if (state === "lost") {
        image.remove();
        this.#pictures.delete(address);
      }
    }
  }

  #clear() {
    this.#of = "";
    this.#pictures.clear();
    this.element.replaceChildren();
  }

  #mark() {
    for (const [address, { image }] of this.#pictures) {
      image.classList.toggle("fd-seen", address === this.#seen);
    }
  }

  /**
   * @param {string} address
   * @param {{ left: number, top: number, width: number, height: number }} place
   */
  #ask(address, place) {
    const image = html("img", { alt: "", draggable: "false" });
    for (const [side, part] of Object.entries(place)) {
      image.style.setProperty(side, `${part * 100}%`);
    }
    const picture = { image, state: /** @type {RainState} */ ("coming") };
    const tell = (/** @type {RainState} */ state) => {
      picture.state = state;
      if (this.#pictures.get(address) === picture) {
        this.#changed();
      }
    };
    image.addEventListener("load", () => tell("there"));
    image.addEventListener("error", () => tell("lost"));
    this.#pictures.set(address, picture);
    image.src = address;
    this.element.append(image);
  }
}
