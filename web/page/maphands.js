/**
 * What is looked at of a map as large as its sheet, by the fingers, the mouse and
 * the keys on it, see looking.js, and its buttons.
 */

/** @import { View } from "../draw/view.js" */
/** @import { Grip, Place } from "./looking.js" */

import { WHOLE, moved, zoomed } from "../draw/view.js";
import { Looking, MIDDLE } from "./looking.js";
import { isOnRoute, zoomButtons } from "./mapwords.js";

export class MapHands {
  /** The part of the map that is looked at. */
  look = /** @type {View} */ (WHOLE);
  /** The smallest share there is to look at, once the map is drawn. */
  #least = 1;

  /**
   * @param {HTMLElement} map
   * @param {() => void} changed what is looked at is another part
   * @param {(at: Place, event: PointerEvent) => Grip | null} [take] what a finger
   *   takes there, null for the map itself
   */
  constructor(map, changed, take) {
    this.changed = changed;
    this.looking = new Looking(map, {
      zoom: (times, at) => this.zoom(times, at),
      move: (east, south) => this.move(east, south),
      isTaken: isOnRoute,
      take,
    });
    this.zooms = zoomButtons((times) => this.zoom(times));
  }

  /** Whether the last finger on it only tapped, and didn't move the map. */
  get isTap() {
    return !this.looking.hasMoved;
  }

  /**
   * Looks closer, or from further away.
   *
   * @param {number} times
   * @param {Place} [at] what stays where it is
   */
  zoom(times, at = MIDDLE) {
    this.look = zoomed(this.look, times, at, this.#least);
    this.changed();
  }

  /**
   * @param {number} east
   * @param {number} south
   */
  move(east, south) {
    this.look = moved(this.look, east, south);
    this.changed();
  }

  /**
   * Has it look no closer than there is, as in a window that got smaller, and
   * its buttons say so: to be called with each draw.
   *
   * @param {number} least
   */
  hold(least) {
    this.#least = least;
    this.look = zoomed(this.look, 1, MIDDLE, least);
    this.zooms.tell(this.look, least);
  }
}
