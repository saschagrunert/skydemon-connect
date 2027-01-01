/**
 * The small map of the plan page: where the flight's routes go, see
 * draw/map.js. It marks the place the drawing above reads out, and a tap opens
 * it large.
 */

/** @import { Flight, Plan, RouteMap } from "../planner.d.ts" */
/** @import { App } from "./types.d.ts" */

import { textScale } from "../draw/frame.js";
import { placeAt } from "../draw/map.js";
import { MapView } from "../draw/mapview.js";
import { watchSize } from "../draw/sizes.js";
import { LARGE } from "../draw/stage.js";
import { WHOLE } from "../draw/view.js";
import { BigMap } from "./bigmap.js";
import { WHOSE, chartSwitch, isCharted, tellChart } from "./charted.js";
import { h, refill } from "./dom.js";
import {
  arrange,
  boxesIn,
  isOnRoute,
  labelOf,
  mapButton,
  namesOf,
  sign,
  unlessGone,
} from "./mapwords.js";
import { areasOn } from "./notamareas.js";
import { notamsOnMap } from "./notams.js";
import { wayLine } from "./onway.js";
import { routeOf } from "./picks.js";
import { marksOn } from "./waymarks.js";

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
  /** The large one while that is open. */
  #large = /** @type {BigMap | null} */ (null);
  #tellOnline = () => {
    this.view.chart.forgive();
    this.#drawAnew();
  };

  /** @param {App} app */
  constructor(app) {
    this.app = app;
    this.view = new MapView(() => this.#tellChart());
    this.frame = this.view.element;
    // Over the lines, so that they needn't be drawn anew as it moves.
    this.mark = h("i", { class: "fd-map-at", hidden: true });
    this.frame.append(this.mark);
    this.frame.addEventListener("click", (event) => {
      if (!isOnRoute(event)) {
        this.#open();
      }
    });
    this.chart = chartSwitch(app, "chart");
    this.tools = h(
      "div",
      { class: "map-tools" },
      this.chart,
      mapButton(
        "map",
        { "aria-label": "Open the map large", onclick: () => this.#open() },
        sign(LARGE),
      ),
    );
    this.note = h("p", { class: "chart-note", hidden: true });
    this.way = h("p", { class: "way-line" });
    this.element = h(
      "section",
      { class: "map" },
      h("div", { class: "map-frame" }, this.frame, this.tools, this.note),
      this.way,
    );
  }

  /** Draws it once it has a size, and whenever that changes. */
  shown() {
    this.#stopSizes = watchSize(this.frame, () =>
      requestAnimationFrame(() => this.#drawAgain()),
    );
    // Its names are as wide as measured.
    void document.fonts.ready.then(() => this.#drawAnew());
    addEventListener("online", this.#tellOnline);
  }

  gone() {
    this.#stopSizes?.();
    this.#stopSizes = null;
    removeEventListener("online", this.#tellOnline);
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
    refill(this.way, wayLine(this.app, plan));
    this.#draw();
    this.#large?.show(flight, plan);
  }

  #drawAnew() {
    this.#drawn = "";
    this.#drawAgain();
  }

  /** Draws it at any time, see unlessGone. */
  #drawAgain() {
    unlessGone(() => this.#draw());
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
    const names = namesOf(this.app, flight, plan);
    // As many times larger as the reader's text is, as the drawing above.
    const scale = textScale(width);
    const charted = isCharted();
    const marks = marksOn(map, plan);
    const areas = areasOn(map, notamsOnMap(this.app, flight, plan));
    const key = JSON.stringify([
      ...[width, height, scale, picked, charted, marks],
      areas,
      ...names,
    ]);
    if (map === this.#map && key === this.#drawn) {
      return;
    }
    this.#map = map;
    this.#drawn = key;
    this.frame.setAttribute("role", "img");
    this.frame.setAttribute("aria-label", labelOf(flight, names.get(picked)));
    this.chart.setAttribute("aria-pressed", String(charted));
    this.view.show(
      map,
      WHOLE,
      {
        ...{ width, height, scale, charted, picked, marks },
        areas,
        nameOf: (route) => names.get(route) ?? "",
        pick: (route) => {
          this.app.pick("route", route);
          this.app.draw();
        },
        taken: () => boxesIn(this.frame, this.tools, this.note),
      },
      () => this.#tellChart(),
    );
    // On another route it is elsewhere.
    this.point(this.#at);
  }

  #tellChart() {
    tellChart(this.note, this.view.chart.state, {
      far: "Open it for the chart",
      there: WHOSE,
    });
    if (this.#map) {
      arrange(this.#map, this.frame, this.tools, this.note);
    }
  }

  /** Opens it large. */
  #open() {
    if (this.#flight && this.#plan) {
      this.#large = new BigMap(this.app, this.#flight, this.#plan, () => {
        this.#large = null;
      });
    }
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
