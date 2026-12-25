/**
 * Long work beside a page that still draws and hears the pilot.
 */

/** How long the page may stand still at once, ms. */
const BREATH = 80;

/** @param {number} ms */
export const after = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * What to await after each part of a long work: where the page has stood
 * still for too long it calls step, e.g. to say how far it is, and gives
 * the browser its turn.
 */
export function breather() {
  let since = performance.now();
  return async (step = () => {}) => {
    if (performance.now() - since > BREATH) {
      step();
      await after(0);
      since = performance.now();
    }
  };
}

/** Done once the browser has drawn what stands, or doesn't as nobody looks. */
export const drawn = () =>
  Promise.race([
    new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve))),
    after(1000),
  ]);
