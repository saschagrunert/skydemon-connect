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
import { nb } from "./parts.js";
import { stationPart } from "./onway.js";
import { routeOf } from "./picks.js";
import { marksOn } from "./waymarks.js";

/** How much wider or narrower it gets before Go frames it anew. */
const ASPECT_STEP = 0.02;
/** What a tap on + does, and what a press of an arrow, as a share. */
const STEP = 1.6;
const PUSH = 0.2;
/** How far a finger goes before it moves the map instead of tapping it, px. */
const SLOP = 5;
/** How much a px of the wheel looks closer. */
const WHEEL = 0.002;
/** How far a line of the wheel is where a browser counts these, px. */
const LINE = 30;
/** How much further than a wheel's two fingers on a trackpad go. */
const PINCH = 5;

const MIDDLE = { x: 0.5, y: 0.5 };

export class BigMap {
  #map = /** @type {RouteMap | null} */ (null);
  #look = WHOLE;
  /** The smallest share there is to look at, once it is drawn. */
  #least = 1;
  #frame = 0;
  #leaving = new AbortController();
  /** The fingers on it, by their pointers, and how far they went, px. */
  #held = /** @type {Map<number, { x: number, y: number }>} */ (new Map());
  #went = 0;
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
    this.#listen();
    this.chart = chartSwitch(app, "chart-large");
    this.closer = zoomButton("closer", "Look closer", "M8 3.5v9M3.5 8h9", () =>
      this.#zoom(STEP),
    );
    this.further = zoomButton("further", "See more", "M3.5 8h9", () =>
      this.#zoom(1 / STEP),
    );
    this.tools = h(
      "div",
      { class: "map-tools" },
      ...[this.chart, this.closer, this.further],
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
    const { share } = this.#look;
    this.chart.setAttribute("aria-pressed", String(charted));
    this.closer.setAttribute("aria-disabled", String(share <= this.#least));
    this.further.setAttribute("aria-disabled", String(share >= 1));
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
          if (this.#went <= SLOP) {
            app.pick("route", route);
            app.draw();
          }
        },
        read: (station) => {
          if (this.#went <= SLOP) {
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
   * @param {{ x: number, y: number }} [at] what stays where it is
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

  #listen() {
    const { map } = this;
    const { signal } = this.#leaving;
    const up = (/** @type {PointerEvent} */ { pointerId }) => {
      this.#held.delete(pointerId);
    };
    map.addEventListener("pointerdown", (event) => this.#take(event));
    map.addEventListener("pointermove", (event) => this.#drag(event));
    map.addEventListener("pointerup", up);
    map.addEventListener("pointercancel", up);
    map.addEventListener(
      "wheel",
      (event) => {
        event.preventDefault();
        const by =
          event.deltaY *
          (event.deltaMode === 0 ? 1 : LINE) *
          // As browsers tell of these.
          (event.ctrlKey ? PINCH : 1);
        this.#zoom(Math.exp(-by * WHEEL), this.#placeOf(event));
      },
      { passive: false },
    );
    map.addEventListener("click", (event) => {
      if (this.#read && this.#went <= SLOP && !isOnRoute(event)) {
        this.#read = "";
        this.#drawSoon();
      }
    });
    map.addEventListener("dblclick", (event) => {
      if (!isOnRoute(event)) {
        this.#zoom(STEP, this.#placeOf(event));
      }
    });
    map.addEventListener("keydown", (event) => this.#press(event));
    addEventListener(
      "online",
      () => {
        this.view.chart.forgive();
        this.#drawSoon();
      },
      { signal },
    );
  }

  /** @param {KeyboardEvent} event */
  #press(event) {
    const { key, ctrlKey, metaKey, altKey } = event;
    const act = {
      ArrowLeft: () => this.#move(-PUSH, 0),
      ArrowRight: () => this.#move(PUSH, 0),
      ArrowUp: () => this.#move(0, -PUSH),
      ArrowDown: () => this.#move(0, PUSH),
      "+": () => this.#zoom(STEP),
      "=": () => this.#zoom(STEP),
      "-": () => this.#zoom(1 / STEP),
    }[key];
    // With these the keys are the browser's own.
    if (act && !ctrlKey && !metaKey && !altKey) {
      event.preventDefault();
      act();
    }
  }

  /**
   * Where on the map a finger is, as shares of it.
   *
   * @param {{ clientX: number, clientY: number }} event
   */
  #placeOf({ clientX, clientY }) {
    const { left, top, width, height } = this.map.getBoundingClientRect();
    return { x: (clientX - left) / width, y: (clientY - top) / height };
  }

  /** @param {PointerEvent} event */
  #take(event) {
    if (event.pointerType === "mouse" && event.button !== 0) {
      return;
    }
    if (this.#held.size === 0) {
      this.#went = 0;
    }
    this.#held.set(event.pointerId, this.#placeOf(event));
  }

  /** @param {PointerEvent} event */
  #drag(event) {
    const { pointerId: id } = event;
    const from = this.#held.get(id);
    // Two at most: a third one changes nothing.
    if (!from || [...this.#held.keys()].indexOf(id) > 1) {
      return;
    }
    if (event.buttons === 0) {
      // It was let go of beside the map.
      this.#held.delete(id);
      return;
    }
    const to = this.#placeOf(event);
    const { clientWidth: width, clientHeight: height } = this.map;
    const far = (
      /** @type {{ x: number, y: number }} */ a,
      /** @type {{ x: number, y: number }} */ b,
    ) => Math.hypot((a.x - b.x) * width, (a.y - b.y) * height);
    this.#went += far(from, to);
    if (this.#went <= SLOP) {
      return;
    }
    // Not before: a tap would no longer be of what is below the finger.
    this.map.setPointerCapture(id);
    this.#held.set(id, to);
    const [other] = [...this.#held].filter(([one]) => one !== id);
    if (other) {
      // The other finger holds on to its place.
      const [, at] = other;
      const [before, now] = [far(from, at), far(to, at)];
      this.#zoom(Math.max(now, 1) / Math.max(before, 1), {
        x: (to.x + at.x) / 2,
        y: (to.y + at.y) / 2,
      });
      this.#move((from.x - to.x) / 2, (from.y - to.y) / 2);
    } else {
      this.#move(from.x - to.x, from.y - to.y);
    }
  }
}

/**
 * @param {string} name
 * @param {string} label
 * @param {string} d its sign
 * @param {() => void} act
 */
const zoomButton = (name, label, d, act) =>
  mapButton(name, { "aria-label": label, onclick: act }, sign(d));
