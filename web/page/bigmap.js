/**
 * The map in its sheet, as large as the screen: a finger or the mouse moves it,
 * two fingers, the wheel and the keys look closer.
 */

/** @import { Flight, Plan, RouteMap } from "../planner.d.ts" */
/** @import { WayMark } from "../draw/types.d.ts" */
/** @import { App } from "./types.d.ts" */

import { textScale } from "../draw/frame.js";
import { MapView } from "../draw/mapview.js";
import { watchSize } from "../draw/sizes.js";
import { WHOLE, leastShare, moved, seenAt, zoomed } from "../draw/view.js";
import { chartSwitch, creditPart, isCharted, tellChart } from "./charted.js";
import { h, refill } from "./dom.js";
import { Looking, MIDDLE } from "./looking.js";
import {
  arrange,
  boxesIn,
  isOnRoute,
  labelOf,
  namesOf,
  unlessGone,
  zoomButtons,
} from "./mapwords.js";
import { nb } from "./parts.js";
import { stationPart } from "./onway.js";
import { routeOf } from "./picks.js";
import { marksOn } from "./waymarks.js";

/** How much wider or narrower it gets before Go frames it anew. */
const ASPECT_STEP = 0.02;

export class BigMap {
  #map = /** @type {RouteMap | null} */ (null);
  #look = WHOLE;
  /** The smallest share there is to look at, once it is drawn. */
  #least = 1;
  #frame = 0;
  #leaving = new AbortController();
  /** The airport whose weather is read, "" for none. */
  #read = "";

  /**
   * Opens it, all of the map in sight.
   *
   * @param {App} app
   * @param {Flight} flight
   * @param {Plan} plan
   * @param {() => void} closed
   */
  constructor(app, flight, plan, closed) {
    this.app = app;
    this.flight = flight;
    this.plan = plan;
    this.closed = closed;
    this.view = new MapView(() => this.#tellChart());
    this.map = this.view.element;
    this.map.tabIndex = 0;
    this.map.setAttribute("role", "img");
    this.looking = new Looking(this.map, {
      zoom: (times, at) => this.#zoom(times, at),
      move: (east, south) => this.#move(east, south),
      isTaken: isOnRoute,
    });
    this.map.addEventListener("click", (event) => {
      if (this.#read && !this.looking.hasMoved && !isOnRoute(event)) {
        this.#read = "";
        this.#drawSoon();
      }
    });
    addEventListener(
      "online",
      () => {
        this.view.chart.forgive();
        this.#drawSoon();
      },
      { signal: this.#leaving.signal },
    );
    this.chart = chartSwitch(app, "chart-large");
    this.zooms = zoomButtons((times) => this.#zoom(times));
    this.tools = h(
      "div",
      { class: "map-tools" },
      ...[this.chart, ...this.zooms.buttons],
    );
    this.note = h("p", { class: "chart-note", hidden: true });
    this.station = h("div", {
      class: "map-station",
      "aria-live": "polite",
      hidden: true,
    });
    this.credit = creditPart();
    this.element = h(
      "div",
      { class: "panel big-map" },
      h("h2", null, nb(flight.title)),
      h(
        "div",
        { class: "map-frame" },
        this.map,
        this.tools,
        this.note,
        this.station,
      ),
      this.credit,
    );
    app.sheet(
      "Map",
      () => this.element,
      () => this.#close(),
    );
    this.stopSizes = watchSize(this.map, () => {
      if (this.map.isConnected) {
        this.#drawSoon();
      } else {
        this.#close();
      }
    });
    this.#draw();
  }

  /**
   * Shows the flight as picked.
   *
   * @param {Flight} flight
   * @param {Plan} plan
   */
  show(flight, plan) {
    this.flight = flight;
    this.plan = plan;
    this.#draw();
  }

  #close() {
    this.stopSizes();
    this.#leaving.abort();
    cancelAnimationFrame(this.#frame);
    this.view.chart.hide();
    this.closed();
  }

  #drawSoon() {
    cancelAnimationFrame(this.#frame);
    this.#frame = requestAnimationFrame(() => unlessGone(() => this.#draw()));
  }

  #draw() {
    const { app, flight, plan, map: element } = this;
    const { clientWidth: width, clientHeight: height } = element;
    if (!app.planner || !width || !height) {
      return;
    }
    const aspect = Math.round(width / height / ASPECT_STEP) * ASPECT_STEP;
    const map = app.planner.map(flight, aspect);
    this.#map = map;
    app.fetchTerrain(map.files);
    this.#least = leastShare(map.world, width);
    // A window that got smaller may have it closer than there is.
    this.#look = zoomed(this.#look, 1, MIDDLE, this.#least);
    const picked = routeOf(flight, plan).id;
    const names = namesOf(app, flight, plan);
    const charted = isCharted();
    element.setAttribute("aria-label", labelOf(flight, names.get(picked)));
    this.chart.setAttribute("aria-pressed", String(charted));
    this.zooms.tell(this.#look, this.#least);
    // The map stays as large as it is without that.
    this.credit.classList.toggle("unseen", !charted);
    const marks = marksOn(map, plan);
    this.#tellStation(marks);
    this.view.show(
      map,
      this.#look,
      {
        ...{ width, height, scale: textScale(width), charted, picked, marks },
        nameOf: (route) => names.get(route) ?? "",
        pick: (route) => {
          // Not by the click of a finger that moved the map.
          if (!this.looking.hasMoved) {
            app.pick("route", route);
            app.draw();
          }
        },
        read: (station) => {
          if (!this.looking.hasMoved) {
            this.#read = station === this.#read ? "" : station;
            this.#draw();
          }
        },
        taken: () => boxesIn(element, this.tools, this.note, this.station),
      },
      () => this.#tellChart(),
    );
  }

  /**
   * Shows the weather of the airport tapped, in the half of the map it isn't in.
   *
   * @param {WayMark[]} marks
   */
  #tellStation(marks) {
    const report = this.plan.onWay?.reports.find(
      ({ metar }) => metar.station === this.#read,
    );
    const mark = marks.find(({ id, isOwn }) => id === this.#read && !isOwn);
    this.station.hidden = !report || !mark;
    if (report && mark) {
      refill(this.station, stationPart(report));
      const isLow = seenAt(mark, this.#look).y > 0.5;
      this.station.classList.toggle("on-top", isLow);
    }
  }

  #tellChart() {
    // Whose it is stands below it.
    tellChart(this.note, this.view.chart.state, {
      far: "Look closer for the chart",
    });
    if (this.#map) {
      arrange(this.#map, this.map, this.tools, this.note);
    }
  }

  /**
   * Looks closer, or from further away.
   *
   * @param {number} times
   * @param {import("./looking.js").Place} [at] what stays where it is
   */
  #zoom(times, at = MIDDLE) {
    this.#look = zoomed(this.#look, times, at, this.#least);
    this.#drawSoon();
  }

  /**
   * @param {number} east
   * @param {number} south
   */
  #move(east, south) {
    this.#look = moved(this.#look, east, south);
    this.#drawSoon();
  }
}
