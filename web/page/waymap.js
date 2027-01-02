/**
 * The route on a map, to be changed there: a finger or the mouse drags a point
 * to another place, or a leg, which puts a point in, and a tap on a point has a
 * way to remove it. A point goes to what is known there, as an airfield or a
 * reporting point, else to that position. The sheet of routesheet.js has the
 * rest: what the route takes, Undo and Apply, and the same as a list.
 */

/** @import { Flight, MapPoint, Plan, RouteMap, RoutePoint } from "../planner.d.ts" */
/** @import { Grip, Place } from "./looking.js" */
/** @import { Stop } from "./routewords.js" */
/** @import { App } from "./types.d.ts" */

import { textScale } from "../draw/frame.js";
import { MapView } from "../draw/mapview.js";
import { watchSize } from "../draw/sizes.js";
import {
  around,
  leastShare,
  positionAt,
  seenAt,
  spotOf,
} from "../draw/view.js";
import { WHOSE, tellChart } from "./charted.js";
import { unpressed } from "./device.js";
import { h, refill } from "./dom.js";
import { stillSheet } from "./frame.js";
import { grabbed } from "./grab.js";
import { kindOf } from "./legs.js";
import { MapHands } from "./maphands.js";
import {
  arrange,
  boxesIn,
  mapButton,
  namesOf,
  unlessGone,
} from "./mapwords.js";
import { areasOn } from "./notamareas.js";
import { notamsOnMap } from "./notams.js";
import { routeOf } from "./picks.js";
import { putAt, putIn } from "./routewords.js";
import { marksOn } from "./waymarks.js";

/** How much wider or narrower it gets before Go frames it anew. */
const ASPECT_STEP = 0.02;
/** How many times as wide as the routes the map is at least, and at most. */
const [TIMES, MOST_TIMES] = [3, 48];
/** How near to a point the mouse has to be to take it, and a finger, px. */
const [MOUSE, FINGER] = [12, 24];
/** How near to the edge the map goes on under what is dragged, and how fast. */
const [EDGE, PUSH] = [0.06, 0.012];
/** What the route as changed is called on the map. */
const CHANGED = "changed";
/** How long what the route takes stays as it is while a point moves, ms. */
const TELLS = 150;

/**
 * What the sheet does as the route is changed here.
 *
 * @typedef {object} Sheet
 * @property {() => string} key gives the key of a point to put in
 * @property {(stops: Stop[]) => void} over the route is as these meanwhile
 * @property {(stops: Stop[]) => void} drop it is changed to these
 * @property {(key: string) => void} remove
 * @property {() => void} list shows it as a list
 */

/**
 * What is dragged: the point at i of stops, which a leg got put in.
 *
 * @typedef {object} Dragged
 * @property {number} i
 * @property {string} key
 * @property {boolean} isNew
 * @property {Place} off how far the point is from the finger
 * @property {Place} at where the finger is
 * @property {number} reach
 */

export class WayMap {
  #flight = /** @type {Flight | null} */ (null);
  #plan = /** @type {Plan | null} */ (null);
  #stops = /** @type {Stop[]} */ ([]);
  #map = /** @type {RouteMap | null} */ (null);
  #times = TIMES;
  /** Whether what is looked at is still to be found: all of the route. */
  #isNew = true;
  #frame = 0;
  #dragged = /** @type {Dragged | null} */ (null);
  /** Whether the finger last on it took something. */
  #took = false;
  /** The key of the point tapped or dragged last, "" for none. */
  #picked = "";
  #stopSizes = () => {};
  /** When the sheet was last told of the route as it is, and its next time. */
  #told = 0;
  #telling = 0;

  /**
   * @param {App} app
   * @param {Sheet} sheet
   */
  constructor(app, sheet) {
    this.app = app;
    this.sheet = sheet;
    this.view = new MapView(() => this.#tellChart(), unpressed);
    this.map = this.view.element;
    this.map.tabIndex = 0;
    this.map.setAttribute("role", "img");
    this.hands = new MapHands(
      this.map,
      () => this.#drawSoon(),
      (at, event) => this.#take(at, event),
    );
    this.map.addEventListener("click", () => {
      if (this.hands.isTap && !this.#took && this.#picked) {
        this.#picked = "";
        this.#drawSoon();
      }
    });
    this.tools = h(
      "div",
      { class: "map-tools" },
      ...this.hands.zooms.buttons,
      mapButton("route-list", { onclick: sheet.list }, "List"),
    );
    this.note = h("p", { class: "chart-note", hidden: true });
    this.point = h("div", { class: "map-station map-point" });
    this.element = h(
      "div",
      { class: "map-frame" },
      this.map,
      this.tools,
      this.note,
      this.point,
    );
  }

  /** Watches its size, and looks at all of the route. */
  open() {
    this.#isNew = true;
    this.#stopSizes();
    this.#stopSizes = watchSize(this.map, () => {
      if (this.map.isConnected) {
        this.#drawSoon();
      } else {
        this.#close();
      }
    });
  }

  #close() {
    this.#stopSizes();
    this.#dragged = null;
    clearTimeout(this.#telling);
    cancelAnimationFrame(this.#frame);
    this.view.chart.hide();
  }

  /**
   * Shows the route as changed.
   *
   * @param {Flight} flight
   * @param {Plan} plan
   * @param {Stop[]} stops
   */
  show(flight, plan, stops) {
    this.#flight = flight;
    this.#plan = plan;
    this.#stops = stops;
    this.#drawSoon();
  }

  #drawSoon() {
    cancelAnimationFrame(this.#frame);
    this.#frame = requestAnimationFrame(() => unlessGone(() => this.#draw()));
  }

  /**
   * The map, as many times as wide as all of the route needs, and where its
   * points are.
   *
   * @param {Flight} flight
   * @param {number} aspect
   * @param {Stop[]} stops
   */
  #mapFor(flight, aspect, stops) {
    for (;;) {
      const map = this.app.planner?.map(flight, aspect, this.#times);
      if (!map) {
        return null;
      }
      const spots = stops.map(({ point }) => spotOf(map.world, point));
      const isOut = spots.some(
        ({ x, y }) => Math.min(x, y) < 0 || Math.max(x, y) > 1,
      );
      if (!isOut || !this.#isNew || this.#times >= MOST_TIMES) {
        return { map, spots };
      }
      this.#times *= 2;
    }
  }

  #draw() {
    const { app, hands, map: element } = this;
    const [flight, plan] = [this.#flight, this.#plan];
    const { clientWidth: width, clientHeight: height } = element;
    if (!flight || !plan || !width || !height) {
      return;
    }
    const aspect = Math.round(width / height / ASPECT_STEP) * ASPECT_STEP;
    const stops = this.#stopsNow();
    const found = this.#mapFor(flight, aspect, stops);
    if (!found) {
      return;
    }
    const { map, spots } = found;
    this.#map = map;
    app.fetchTerrain(map.files);
    const least = leastShare(map.world, width);
    if (this.#isNew) {
      this.#isNew = false;
      hands.look = around(spots, least);
    }
    hands.hold(least);
    const own = routeOf(flight, plan).id;
    const names = namesOf(app, flight, plan);
    element.setAttribute("aria-label", `Map of ${flight.title}, as changed`);
    const marks = marksOn(map, plan);
    const points = stops.map(({ point }, i) => mapPoint(point, spots[i]));
    const i = stops.findIndex(({ key }) => key === this.#picked);
    this.#tellPoint(stops, i, spots);
    this.view.show(
      { ...map, routes: [{ id: CHANGED, points }, ...map.routes] },
      hands.look,
      {
        ...{ width, height, scale: textScale(width), marks },
        // What the way may have to go around.
        areas: areasOn(map, notamsOnMap(app, flight, plan)),
        picked: CHANGED,
        held: i,
        nameOf: (route) => (route === own ? "" : (names.get(route) ?? "")),
        taken: () => boxesIn(element, this.tools, this.note, this.point),
      },
      () => this.#tellChart(),
    );
    this.#goOn();
  }

  /** Moves the map on below a point that is dragged to its edge. */
  #goOn() {
    const at = this.#dragged?.at;
    if (at) {
      const push = (/** @type {number} */ one) =>
        one < EDGE ? -PUSH : one > 1 - EDGE ? PUSH : 0;
      const before = this.hands.look;
      const [east, south] = [push(at.x), push(at.y)];
      if (east || south) {
        this.hands.move(east, south);
        const { x, y } = this.hands.look;
        if (x === before.x && y === before.y) {
          // It is at its end.
          cancelAnimationFrame(this.#frame);
        }
      }
    }
  }

  /**
   * The stops, with what is dragged where it is now: what the route takes so is
   * told, too.
   */
  #stopsNow() {
    const dragged = this.#dragged;
    const stops = dragged && this.#stopsWith(dragged);
    if (stops) {
      this.#tellSheet(stops);
    }
    return stops ?? this.#stops;
  }

  /**
   * Has the sheet say what the route takes: not for each frame, as that is most
   * of the work.
   *
   * @param {Stop[]} stops
   */
  #tellSheet(stops) {
    clearTimeout(this.#telling);
    const waits = this.#told + TELLS - performance.now();
    if (waits > 0) {
      this.#telling = window.setTimeout(() => this.#tellSheet(stops), waits);
      return;
    }
    this.sheet.over(stops);
    this.#told = performance.now();
  }

  /**
   * @param {Dragged} dragged
   * @returns {Stop[]}
   */
  #stopsWith({ i, key, isNew, off, at, reach }) {
    const map = this.#map;
    if (!map || !this.app.planner) {
      return this.#stops;
    }
    const { x, y, share } = this.hands.look;
    const place = positionAt(map.world, {
      x: x + (at.x + off.x) * share,
      y: y + (at.y + off.y) * share,
    });
    const nm = ((map.nm * share) / this.map.clientWidth) * reach;
    const point = this.app.planner.ask("pointAt", { ...place, nm });
    return isNew
      ? putIn(this.#stops, i, key, point)
      : putAt(this.#stops, i, point);
  }

  /**
   * @param {Place} at
   * @param {PointerEvent} event
   * @returns {Grip | null}
   */
  #take(at, { pointerType }) {
    const map = this.#map;
    this.#took = false;
    if (!map) {
      return null;
    }
    const { clientWidth: width, clientHeight: height } = this.map;
    const seen = this.#stops.map(({ point }) =>
      seenAt(spotOf(map.world, point), this.hands.look),
    );
    const px = (/** @type {Place} */ { x, y }) => ({
      x: x * width,
      y: y * height,
    });
    const reach = pointerType === "mouse" ? MOUSE : FINGER;
    const found = grabbed(seen.map(px), px(at), reach);
    if (!found) {
      return null;
    }
    this.#took = true;
    const { i, isLeg } = found;
    const before = this.#picked;
    let key = isLeg ? "" : this.#stops[i].key;
    const off = isLeg
      ? { x: 0, y: 0 }
      : { x: seen[i].x - at.x, y: seen[i].y - at.y };
    const leave = () => {
      this.#dragged = null;
      clearTimeout(this.#telling);
      stillSheet(false);
      this.#picked = before;
      this.sheet.over(this.#stops);
      this.#drawSoon();
    };
    return {
      move: (to) => {
        // Drawn anew, it would be lost to the finger.
        stillSheet(true);
        key ||= this.sheet.key();
        this.#picked = key;
        this.#dragged = { i, key, isNew: isLeg, off, at: to, reach };
        this.#drawSoon();
      },
      drop: () => {
        const stops = this.#dragged && this.#stopsWith(this.#dragged);
        if (!stops || isTwice(stops, i)) {
          leave();
          return;
        }
        this.#dragged = null;
        clearTimeout(this.#telling);
        stillSheet(false);
        this.sheet.drop(stops);
      },
      leave,
      tap: () => {
        this.#picked = before === key ? "" : key;
        this.#drawSoon();
      },
    };
  }

  /**
   * Says what the point picked is, in the half of the map it isn't in, and how
   * the route is changed here as long as it wasn't.
   *
   * @param {Stop[]} stops
   * @param {number} i -1 for none
   * @param {Place[]} spots
   */
  #tellPoint(stops, i, spots) {
    const stop = stops[i];
    this.point.hidden = false;
    this.point.classList.toggle(
      "on-top",
      i >= 0 && seenAt(spots[i], this.hands.look).y > 0.5,
    );
    if (!stop) {
      refill(this.point, h("p", null, HINT));
      return;
    }
    const { key, point } = stop;
    refill(this.point, [
      h(
        "p",
        null,
        h("b", null, point.id),
        " ",
        h("small", null, point.name || kindOf({ kind: point.kind, near: "" })),
      ),
      h(
        "button",
        {
          type: "button",
          class: "link",
          "data-do": "remove-point",
          onclick: () => {
            this.#picked = "";
            this.sheet.remove(key);
          },
        },
        "Remove",
        h("span", { class: "sr" }, ` ${point.id}`),
      ),
    ]);
  }

  #tellChart() {
    tellChart(this.note, this.view.chart.state, {
      far: "Look closer for the chart",
      there: WHOSE,
    });
    if (this.#map) {
      arrange(this.#map, this.map, this.tools, this.note);
    }
  }
}

const HINT = "Drag a point, or a leg to put one in.";

/** How near two points are one, in degrees: some 200 m. */
const ONE = 0.002;

/**
 * Whether the point at i is the one before or behind it, which SkyDemon may have
 * a little elsewhere.
 *
 * @param {Stop[]} stops
 * @param {number} i
 */
const isTwice = (stops, i) =>
  [stops[i - 1], stops[i + 1]].some(
    ({ point: { lat, lon } }) =>
      Math.hypot(lat - stops[i].point.lat, lon - stops[i].point.lon) < ONE,
  );

/**
 * @param {RoutePoint} point
 * @param {Place} spot
 * @returns {MapPoint}
 */
const mapPoint = ({ id, coded, kind }, spot) => ({
  ...{ ...spot, id, coded, kind },
  nm: 0,
  extra: false,
});
