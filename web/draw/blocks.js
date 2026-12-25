// The blocks of a flight: each as long as its phase and as thick as the
// engine burns, so that its area is its fuel.

/** @import { Block, Frame } from "./types.d.ts" */

import { svg } from "./svg.js";

/** The gap between two blocks, px, which counts to the first one's. */
const GAP = 2;

/**
 * The elements of blocks around the middle of a row. From the minute dry on
 * the tanks are empty: that fuel is only outlined.
 *
 * @param {Frame} frame
 * @param {Block[]} list
 * @param {number} middle
 * @param {number} dry
 */
export function blockElements(frame, list, middle, dry) {
  return list.flatMap((block, i) => {
    const height = block.burn * frame.thick;
    const from = frame.x(block.from);
    const to = frame.x(block.to) - (i === list.length - 1 ? 0 : GAP);
    const end = Math.max(from + 1, to);
    /** @type {(x1: number, x2: number, missing: boolean) => SVGElement} */
    const part = (x1, x2, missing) => {
      // An outline is drawn on both sides of its edge: within the block.
      const inset = missing ? 0.75 : 0;
      const width = Math.max(1, x2 - x1 - 2 * inset);
      return svg("rect", {
        class: `fd-fuel fd-${block.phase}${missing ? " fd-missing" : ""}`,
        "data-block": i,
        x: x1 + inset,
        y: middle - height / 2 + inset,
        width,
        height: Math.max(0.5, height - 2 * inset),
        rx: Math.min(2, width / 2),
      });
    };
    const empty = frame.x(dry);
    if (empty >= end) {
      return [part(from, end, false)];
    }
    if (empty <= from + 1) {
      return [part(from, end, true)];
    }
    return [part(from, empty, false), part(empty, end, true)];
  });
}
