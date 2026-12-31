/**
 * The small map of the plan page: where the flight's routes go, see
 * draw/map.js. It marks the place the drawing above reads out.
 */

/** @import { Flight, Plan, RouteMap } from "../planner.d.ts" */
/** @import { App } from "./types.d.ts" */

import { textScale } from "../draw/frame.js";
import { groundElement, mapElement, placeAt } from "../draw/map.js";
import { watchSize } from "../draw/sizes.js";
import { setAttributes } from "../draw/svg.js";
import { fill, h } from "./dom.js";
import { picksOf, routeOf } from "./picks.js";
import { CallError } from "./planner.js";

/** How much wider or narrower it gets before Go frames it anew. */
const ASPECT_STEP = 0.1;

export class MapPart {
  #flight = /** @type {Flight | null} */ (null);
  #plan = /** @type {Plan | null} */ (null);
  /** What is drawn, by all it depends on, "" for nothing. */
  #drawn = "";
  #map = /** @type {RouteMap | null} */ (null);
  /** The place marked, NM from the start, null for none. */
  #at = /** @type {number | null} */ (null);
  #stopSizes = /** @type {(() => void) | null} */ (null);

  /** @param {App} app */
  constructor(app) {
    this.app = app;
    this.ground = h("div");
    this.lines = h("div");
    // Over the lines, so that they needn't be drawn anew as it moves.
    this.mark = h("i", { class: "fd-map-at", hidden: true });
    this.frame = h("div", { class: "fd fd-map" }, this.ground, this.lines);
    this.frame.append(this.mark);
    this.element = h("section", { class: "map" }, this.frame);
  }

  /** Draws it once it has a size, and whenever that changes. */
  shown() {
    this.#stopSizes = watchSize(this.frame, () =>
      requestAnimationFrame(() => this.#drawAgain()),
    );
    void document.fonts.ready.then(() => {
      // Its names are as wide as measured.
      this.#drawn = "";
      this.#drawAgain();
    });
  }

  gone() {
    this.#stopSizes?.();
    this.#stopSizes = null;
  }

  /**
   * Shows the flight as picked.
   *
   * @param {Flight} flight
   * @param {Plan} plan
   */
  show(flight, plan) {
    this.#flight = flight;
    this.#plan = plan;
    this.#draw();
  }

  /** Draws it at any time, also while its flight is closed for other files. */
  #drawAgain() {
    try {
      this.#draw();
    } catch (error) {
      // Once these are open, the page is drawn with them.
      if (!(error instanceof CallError && error.problem.code === "gone")) {
        throw error;
      }
    }
  }

  #draw() {
    const { clientWidth: width, clientHeight: height } = this.frame;
    const [flight, plan, { planner }] = [this.#flight, this.#plan, this.app];
    if (!flight || !plan || !planner || !width || !height) {
      return;
    }
    const aspect = Math.round(width / height / ASPECT_STEP) * ASPECT_STEP;
    const map = planner.map(flight, aspect);
    if (plan.terrain.files.length === 0) {
      // What is below the flight comes first.
      this.app.fetchTerrain(map.files);
    }
    const picked = routeOf(flight, plan).id;
    const names = this.#names(flight, plan);
    // As many times larger as the reader's text is, as the drawing above.
    const scale = textScale(width);
    const key = JSON.stringify([width, height, scale, picked, [...names]]);
    if (map === this.#map && key === this.#drawn) {
      return;
    }
    if (map !== this.#map) {
      fill(this.ground, map.ground && groundElement(map.ground));
    }
    this.#map = map;
    this.#drawn = key;
    this.frame.setAttribute("role", "img");
    // A flight's only route is called as the flight itself.
    const own = names.get(picked) ?? "";
    const called = own && own !== flight.title ? `, ${own}` : "";
    this.frame.setAttribute("aria-label", `Map of ${flight.title}${called}`);
    const lines = mapElement(map, {
      width: width / scale,
      height: height / scale,
      picked,
      nameOf: (route) => names.get(route) ?? "",
      pick: (route) => {
        this.app.pick("route", route);
        this.app.draw();
      },
    });
    setAttributes(lines, { width, height });
    fill(this.lines, lines);
    // On another route it is elsewhere.
    this.point(this.#at);
  }

  /**
   * What the routes are called, by their ids.
   *
   * @param {Flight} flight
   * @param {Plan} plan
   * @returns {Map<string, string>}
   */
  #names(flight, plan) {
    const { air } = this.app.flightState(flight.id);
    const choices =
      this.app.planner?.choices(flight, "route", picksOf(plan), air) ?? [];
    return new Map(choices.map(({ id, name }) => [id, name]));
  }

  /**
   * Marks a place of the route picked.
   *
   * @param {number | null} nm from its start, null for none
   */
  point(nm) {
    this.#at = nm;
    const [flight, plan] = [this.#flight, this.#plan];
    const picked = flight && plan && routeOf(flight, plan).id;
    const route = this.#map?.routes.find(({ id }) => id === picked);
    this.mark.hidden = nm === null || !route;
    if (nm !== null && route) {
      const { x, y } = placeAt(route.points, nm);
      this.mark.style.left = `${x * 100}%`;
      this.mark.style.top = `${y * 100}%`;
    }
  }
}
