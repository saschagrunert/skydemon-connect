// The aeronautical chart below a map: the tiles of open flightmaps, the ground
// and what is on it below the airspace, as on that one's own page. What doesn't
// come is left out, so that the map's own ground is seen there.

/** @import { MapWorld } from "../planner.d.ts" */
/** @import { Tile, View } from "./view.js" */

import { withoutBeyond } from "./holes.js";
import { html } from "./svg.js";
import { placeOf, tilesOf } from "./view.js";

/** Its newest edition, without a key: "latest" is that of today. */
const HOST = "https://nwy-tiles-api.prod.newaydata.com/tiles/";
const LAYERS = [
  { layer: "base", ending: "jpg" },
  { layer: "aero", ending: "png" },
];

/** The level whose tiles have the airfields, but not their names. */
const NAMELESS = 8;

/** How long a view stays before the tiles it lacks are asked for, ms. */
const STILL = 150;

/**
 * What is seen of the chart:
 *
 * - "off": it isn't asked for.
 * - "far": nothing, as the view is from too far away.
 * - "coming": nothing yet.
 * - "there": at least a part.
 * - "none": nothing, as the chart has nothing there.
 * - "lost": nothing, as it didn't come.
 *
 * @typedef {"off" | "far" | "coming" | "there" | "none" | "lost"} ChartState
 */

/**
 * The tiles of a level that were asked for.
 *
 * @typedef {{ element: HTMLElement, tiles: Map<string, Asked> }} Level
 */

/** @typedef {{ left: number, top: number, width: number, height: number }} Place */

/**
 * A tile that was asked for: how many of its layers are on their way, how many
 * are there, and whether one didn't come. There may be nothing of a layer.
 *
 * @typedef {{ tile: Tile, element: HTMLElement, open: number, there: number, failed: boolean }} Asked
 */

export class Chart {
  element = html("div", { class: "fd-chart" });
  /** @type {ChartState} */
  state = "off";
  /** Whether it shows the airfields, and nowhere their names. */
  isNameless = false;
  /** By their numbers, the one shown last at the end. */
  #levels = /** @type {Map<number, Level>} */ (new Map());
  /** Those of the view, null for none. */
  #tiles = /** @type {Tile[] | null} */ (null);
  /** Where a tile is in the view. */
  #place = /** @type {(tile: Tile) => Place | null} */ (() => null);
  #timer = 0;
  #changed;

  /** @param {() => void} changed called as state changes later on */
  constructor(changed) {
    this.#changed = changed;
  }

  /**
   * Shows the chart of a view: what is there of it at once, the rest as it
   * comes.
   *
   * @param {MapWorld} world where the map is
   * @param {View} view
   * @param {number} width of the view on the page, px
   * @param {number} height
   */
  show(world, view, width, height) {
    const tiles = tilesOf(world, view, width);
    clearTimeout(this.#timer);
    if (!tiles) {
      this.#clear();
      this.#note("far");
      return;
    }
    this.#tiles = tiles;
    this.#place = (tile) => placeOf(tile, world, view, width, height);
    const { level } = tiles[0];
    const isFirst = this.#levels.size === 0;
    this.#move();
    const now = this.#levels.get(level) ?? {
      element: html("div"),
      tiles: new Map(),
    };
    // Above those of the levels before, which stay until it is complete.
    if (this.element.lastChild !== now.element) {
      this.element.append(now.element);
      this.#levels.delete(level);
      this.#levels.set(level, now);
    }
    const lacks = tiles.some(({ key }) => !now.tiles.has(key));
    if (isFirst) {
      this.#ask();
    } else if (lacks) {
      this.#timer = setTimeout(() => {
        this.#ask();
        this.#tell();
      }, STILL);
    }
    this.#note();
  }

  /** Shows none. */
  hide() {
    clearTimeout(this.#timer);
    this.#clear();
    this.#note("off");
  }

  /** Forgets what didn't come, so that the next show asks for it again. */
  forgive() {
    for (const { tiles } of this.#levels.values()) {
      for (const [key, { element, failed }] of tiles) {
        if (failed) {
          element.remove();
          tiles.delete(key);
        }
      }
    }
  }

  #clear() {
    this.#levels.clear();
    this.#tiles = null;
    this.element.replaceChildren();
  }

  /** Moves all tiles to where they are now, and takes out those that aren't. */
  #move() {
    for (const { tiles } of this.#levels.values()) {
      for (const [key, { element, tile }] of tiles) {
        const place = this.#place(tile);
        if (place) {
          put(element, place);
        } else {
          element.remove();
          tiles.delete(key);
        }
      }
    }
  }

  /** Asks for the tiles that the view lacks. */
  #ask() {
    const level = this.#tiles && this.#levels.get(this.#tiles[0].level);
    for (const tile of (level && this.#tiles) ?? []) {
      if (level && !level.tiles.has(tile.key)) {
        const asked = this.#askFor(tile);
        level.tiles.set(tile.key, asked);
        level.element.append(asked.element);
      }
    }
  }

  /**
   * @param {Tile} tile
   * @returns {Asked}
   */
  #askFor(tile) {
    const element = html("div");
    const asked = {
      tile,
      element,
      open: LAYERS.length,
      there: 0,
      failed: false,
    };
    const place = this.#place(tile);
    if (place) {
      put(element, place);
    }
    const { level, east, south } = tile;
    const count = 2 ** level;
    // Once around, for a map across 180°.
    const x = ((east % count) + count) % count;
    for (const { layer, ending } of LAYERS) {
      const image = html("img", { alt: "", draggable: "false" });
      // Or its pixels couldn't be looked at.
      image.crossOrigin = "anonymous";
      image.addEventListener("load", () => {
        asked.open--;
        const shown = withoutBeyond(image);
        if (shown) {
          asked.there++;
          image.replaceWith(shown);
        } else {
          image.remove();
        }
        this.#tell();
      });
      image.addEventListener("error", () => {
        image.remove();
        asked.open--;
        asked.failed = true;
        this.#tell();
      });
      image.src = `${HOST}${level}/${x}/${south}.${ending}?path=latest/${layer}/latest`;
      element.append(image);
    }
    return asked;
  }

  /** Notes that a tile came, or won't. */
  #tell() {
    const [first] = this.#tiles ?? [];
    if (!first) {
      return;
    }
    const now = this.#levels.get(first.level);
    const isComplete = this.#tiles?.every(
      ({ key }) => now?.tiles.get(key)?.open === 0,
    );
    if (isComplete) {
      for (const [level, { element }] of this.#levels) {
        if (level !== first.level) {
          element.remove();
          this.#levels.delete(level);
        }
      }
    }
    const { state, isNameless } = this;
    this.#note();
    if (this.state !== state || this.isNameless !== isNameless) {
      this.#changed();
    }
  }

  /** @param {ChartState} [state] */
  #note(state = this.#stateNow()) {
    this.state = state;
    const seen = [...this.#levels]
      .filter(([, { tiles }]) =>
        [...tiles.values()].some(({ there }) => there > 0),
      )
      .map(([level]) => level);
    this.isNameless = Math.max(0, ...seen) === NAMELESS;
  }

  /** @returns {ChartState} */
  #stateNow() {
    const all = [...this.#levels.values()].flatMap(({ tiles }) => [
      ...tiles.values(),
    ]);
    if (all.some(({ there }) => there > 0)) {
      return "there";
    }
    const level = this.#tiles && this.#levels.get(this.#tiles[0].level);
    const now = this.#tiles?.map(({ key }) => level?.tiles.get(key)) ?? [];
    if (now.some((asked) => asked?.open !== 0)) {
      return "coming";
    }
    return now.some((asked) => asked?.failed) ? "lost" : "none";
  }
}

/**
 * @param {HTMLElement} element
 * @param {Place} place
 */
function put({ style }, { left, top, width, height }) {
  style.left = `${left}px`;
  style.top = `${top}px`;
  style.width = `${width}px`;
  style.height = `${height}px`;
}
