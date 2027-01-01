/**
 * The map in its sheet, as large as the screen: a finger or the mouse moves it,
 * two fingers, the wheel and the keys look closer.
 */

/** @import { Flight, Plan, RouteMap } from "../planner.d.ts" */
/** @import { WayArea, WayMark } from "../draw/types.d.ts" */
/** @import { Item } from "./notamwords.js" */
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
import { areasAt, areasOn } from "./notamareas.js";
import { notamsCredit, notamsOnMap, notamsRead } from "./notams.js";
import { stationPart } from "./onway.js";
import { nb } from "./parts.js";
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
  /** The NOTAMs' areas on it. */
  #areas = /** @type {WayArea[]} */ ([]);
  /** The place whose NOTAMs are read, as shares of the map, null for none. */
  #place = /** @type {{ x: number, y: number } | null} */ (null);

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
      if (!this.looking.hasMoved && !isOnRoute(event)) {
        this.#tap(event);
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
    this.whose = h("p", { class: "fine whose-areas" });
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
      this.whose,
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
    const notams = notamsOnMap(app, flight, plan);
    this.#areas = areasOn(map, notams);
    this.#tellRead(marks, notams);
    refill(this.whose, this.#areas.length > 0 && notamsCredit());
    this.view.show(
      map,
      this.#look,
      {
        ...{ width, height, scale: textScale(width), charted, picked, marks },
        areas: this.#areas,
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
            this.#place = null;
            this.#draw();
          }
        },
        taken: () => boxesIn(element, this.tools, this.note, this.station),
      },
      () => this.#tellChart(),
    );
  }

  /**
   * Reads the NOTAMs whose areas are at the place tapped: none where it has
   * none, or those that are read already.
   *
   * @param {MouseEvent} event
   */
  #tap({ clientX, clientY }) {
    const { left, top, width, height } = this.map.getBoundingClientRect();
    const { x, y, share } = this.#look;
    const place = {
      x: x + ((clientX - left) / width) * share,
      y: y + ((clientY - top) / height) * share,
    };
    const read = this.#place ? this.#idsAt(this.#place) : [];
    this.#read = "";
    this.#place = this.#idsAt(place).join() === read.join() ? null : place;
    this.#drawSoon();
  }

  /** @param {{ x: number, y: number }} place */
  #idsAt(place) {
    return areasAt(this.#areas, place).map(({ id }) => id);
  }

  /**
   * Shows the weather of the airport tapped, or the NOTAMs of the place, in the
   * half of the map that isn't in.
   *
   * @param {WayMark[]} marks
   * @param {Item[]} notams
   */
  #tellRead(marks, notams) {
    const report = this.plan.onWay?.reports.find(
      ({ metar }) => metar.station === this.#read,
    );
    const mark = marks.find(({ id, isOwn }) => id === this.#read && !isOwn);
    const ids = this.#place ? this.#idsAt(this.#place) : [];
    const place = mark ?? (ids.length > 0 ? this.#place : null);
    const parts =
      report && mark
        ? stationPart(report)
        : ids.length > 0 && notamsRead(notams, ids);
    this.station.hidden = !place || !parts;
    if (place && parts) {
      refill(this.station, parts);
      const isLow = seenAt(place, this.#look).y > 0.5;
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
