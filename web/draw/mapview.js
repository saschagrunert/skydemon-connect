// A map on the page, as much of it as is looked at: the ground, the chart over
// that where it is there, the rain radar over both where it is asked for, and
// the lines and the names above all.

/** @import { RouteMap } from "../planner.d.ts" */
/** @import { Box, WayArea, WayGafor, WayMark } from "./types.d.ts" */
/** @import { View } from "./view.js" */

import { Chart } from "./chart.js";
import { groundElement, mapElement } from "./map.js";
import { Rain } from "./rain.js";
import { html, setAttributes } from "./svg.js";
import { seen, seenAt } from "./view.js";

/**
 * How it is drawn: its size on the page, how many times larger its names are
 * than made for, and as mapElement has it.
 *
 * @typedef {{
 *   width: number,
 *   height: number,
 *   scale: number,
 *   picked: string,
 *   nameOf: (route: string) => string,
 *   pick?: (route: string) => void,
 *   held?: number,
 *   marks: WayMark[],
 *   areas: WayArea[],
 *   gafor?: WayGafor[],
 *   read?: (station: string) => void,
 *   taken: () => Box[],
 * }} How
 */

export class MapView {
  #ground = html("div", { class: "fd-land" });
  #lines = html("div");
  #map = /** @type {RouteMap | null} */ (null);
  #drawLines = () => {};

  /**
   * @param {() => void} changed called as the chart's state changes later
   * @param {(draw: () => void) => void} late draws what the pilot didn't ask for
   *   just now: a route drawn anew while it is pressed would lose its click
   * @param {() => void} [rained] called as a picture of the radar came, or won't
   */
  constructor(changed, late, rained = () => {}) {
    this.rain = new Rain(rained);
    this.chart = new Chart(() =>
      late(() => {
        // What else is on the page of it comes first: names stay clear of that.
        changed();
        this.#drawLines();
      }),
    );
    this.element = html(
      "div",
      { class: "fd fd-map" },
      this.#ground,
      this.chart.element,
      this.rain.element,
      this.#lines,
    );
  }

  /**
   * @param {RouteMap} map
   * @param {View} view
   * @param {How} how
   * @param {() => void} [before] called before its names are set
   */
  show(map, view, how, before = () => {}) {
    const { width, height, scale } = how;
    if (map !== this.#map) {
      this.#map = map;
      this.#ground.replaceChildren(
        ...(map.ground ? [groundElement(map.ground)] : []),
      );
    }
    const { x, y, share } = view;
    this.#ground.style.transform = `scale(${1 / share}) translate(${-x * 100}%, ${-y * 100}%)`;
    this.chart.show(map.world, view, width, height);
    const part = seen(map, view);
    this.#drawLines = () => {
      // The chart is light on any page, and has the other airfields itself: as
      // far away as a phone's large map begins without their names.
      const { state, isNameless } = this.chart;
      const isCharted = state === "there";
      this.element.classList.toggle("fd-charted", isCharted);
      const hasOthers = isCharted && !isNameless;
      const lines = mapElement(hasOthers ? { ...part, others: [] } : part, {
        ...how,
        isCharted,
        width: width / scale,
        height: height / scale,
        marks: how.marks.map((mark) => seenAt(mark, view)),
        areas: how.areas.map((area) => ({
          ...area,
          polygons: area.polygons.map((rings) =>
            rings.map((ring) => ring.map((corner) => seenAt(corner, view))),
          ),
        })),
        gafor: how.gafor?.map((place) => ({
          ...place,
          corners: place.corners.map((corner) => seenAt(corner, view)),
        })),
        taken: how.taken().map(({ left, top, right, bottom }) => ({
          left: left / scale,
          top: top / scale,
          right: right / scale,
          bottom: bottom / scale,
        })),
      });
      setAttributes(lines, { width, height });
      this.#lines.replaceChildren(lines);
    };
    before();
    this.#drawLines();
  }
}
