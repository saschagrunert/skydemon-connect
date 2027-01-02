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
import { leastShare, seenAt } from "../draw/view.js";
import { creditPart, tellChart } from "./charted.js";
import { unpressed } from "./device.js";
import { h, refill } from "./dom.js";
import { MapHands } from "./maphands.js";
import {
  arrange,
  boxesIn,
  isOnRoute,
  labelOf,
  mapButton,
  namesOf,
  unlessGone,
} from "./mapwords.js";
import { GaforLayer, gaforFor } from "./gafor.js";
import { areasAt, areasOn } from "./notamareas.js";
import { notamsCredit, notamsOnMap, notamsRead } from "./notams.js";
import { stationPart } from "./onway.js";
import { nb } from "./parts.js";
import { departureOf, routeOf } from "./picks.js";
import { RainBar, hasRain } from "./rain.js";
import { canChange, openRoute } from "./routesheet.js";
import { marksOn } from "./waymarks.js";

/** How much wider or narrower it gets before Go frames it anew. */
const ASPECT_STEP = 0.02;

export class BigMap {
  #map = /** @type {RouteMap | null} */ (null);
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
    this.view = new MapView(
      () => this.#tellChart(),
      unpressed,
      () => this.#drawRain(),
    );
    this.rain = new RainBar(
      () => this.#drawSoon(),
      () => this.#drawLate(),
      () => this.#drawRain(),
    );
    this.map = this.view.element;
    this.map.tabIndex = 0;
    this.map.setAttribute("role", "img");
    this.hands = new MapHands(this.map, () => this.#drawSoon());
    this.#listen();
    this.change = mapButton(
      "change-on-map",
      {
        "aria-label": "Change the route",
        onclick: () => {
          this.#close();
          openRoute(app, true);
        },
      },
      "Change",
    );
    this.gafor = this.#gaforLayer();
    this.tools = h(
      "div",
      { class: "map-tools" },
      ...this.hands.zooms.buttons,
      this.rain.button,
      this.gafor.button,
      this.change,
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
      this.rain.element,
      this.gafor.bar,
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

  #gaforLayer() {
    return new GaforLayer(
      () => departureOf(this.app, this.flight, this.plan),
      () => this.#drawSoon(),
      () => this.#drawLate(),
      () => {
        this.#read = "";
        this.#place = null;
      },
    );
  }

  #close() {
    this.stopSizes();
    this.#leaving.abort();
    cancelAnimationFrame(this.#frame);
    this.view.chart.hide();
    this.rain.close();
    this.view.rain.hide();
    this.gafor.close();
    this.closed();
  }

  #drawSoon() {
    cancelAnimationFrame(this.#frame);
    this.#frame = requestAnimationFrame(() => unlessGone(() => this.#draw()));
  }

  /** The same for what the pilot didn't do, see unpressed. */
  #drawLate() {
    unpressed(() => this.#drawSoon());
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
    this.hands.hold(leastShare(map.world, width));
    this.rain.offer(hasRain(app, flight, plan, map));
    this.gafor.offer(gaforFor(app, flight, plan, map));
    const notams = notamsOnMap(app, flight, plan);
    this.#areas = areasOn(map, notams);
    refill(this.whose, this.#areas.length > 0 && notamsCredit());
    if (element.clientWidth !== width || element.clientHeight !== height) {
      // By what came below it: one of this size would be asked for in vain.
      this.#drawSoon();
      return;
    }
    this.#drawRain();
    element.classList.toggle("fd-rainy", this.rain.isOn);
    const picked = routeOf(flight, plan).id;
    const names = namesOf(app, flight, plan);
    element.setAttribute("aria-label", labelOf(flight, names.get(picked)));
    this.change.hidden = !canChange(app, flight, plan);
    const marks = marksOn(map, plan);
    this.#tellRead(marks, notams);
    this.view.show(
      map,
      this.hands.look,
      {
        ...{ width, height, scale: textScale(width), picked, marks },
        areas: this.#areas,
        gafor: this.gafor.on(map),
        nameOf: (route) => names.get(route) ?? "",
        pick: (route) => {
          // Not by the click of a finger that moved the map.
          if (this.hands.isTap) {
            app.pick("route", route);
            app.draw();
          }
        },
        read: (station) => {
          if (this.hands.isTap) {
            this.#read = station === this.#read ? "" : station;
            this.#place = null;
            this.gafor.forget();
            this.#draw();
          }
        },
        taken: () => boxesIn(element, this.tools, this.note, this.station),
      },
      () => this.#tellChart(),
    );
  }

  /** Shows the radar below its lines, where it is on. */
  #drawRain() {
    const { rain, view } = this;
    if (rain.isOn && this.#map) {
      const { world } = this.#map;
      rain.tell(view.rain.show(world, this.hands.look, rain.times));
    } else {
      view.rain.hide();
    }
  }

  /**
   * Reads the NOTAMs whose areas are at the place tapped: none where it has
   * none, or those that are read already.
   *
   * @param {MouseEvent} event
   */
  #tap({ clientX, clientY }) {
    const { left, top, width, height } = this.map.getBoundingClientRect();
    const { x, y, share } = this.hands.look;
    const place = {
      x: x + ((clientX - left) / width) * share,
      y: y + ((clientY - top) / height) * share,
    };
    const read = this.#place ? this.#idsAt(this.#place) : [];
    const ids = this.#idsAt(place);
    this.#read = "";
    this.#place = null;
    // Of a NOTAM's area the NOTAM, and with the next tap the GAFOR below it.
    if (ids.length > 0 && ids.join() !== read.join()) {
      this.#place = place;
      this.gafor.forget();
    } else if (this.gafor.tap(place, width / share, height / share)) {
      this.#place = place;
    }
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
    const gafor = this.gafor.part();
    const parts =
      report && mark
        ? stationPart(report)
        : (gafor ?? (ids.length > 0 && notamsRead(notams, ids)));
    const place = mark ?? this.#place;
    this.station.hidden = !parts;
    if (parts) {
      refill(this.station, parts);
      const isLow = place !== null && seenAt(place, this.hands.look).y > 0.5;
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

  #listen() {
    this.map.addEventListener("click", (event) => {
      if (this.hands.isTap && !isOnRoute(event)) {
        this.#tap(event);
      }
    });
    addEventListener(
      "online",
      () => {
        this.view.chart.forgive();
        this.view.rain.forgive();
        this.gafor.again();
        this.#drawLate();
      },
      { signal: this.#leaving.signal },
    );
  }
}
