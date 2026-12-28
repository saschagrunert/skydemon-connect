/**
 * Whether each flight of the pilot's gets its forecast by itself: from the
 * first one on they added by a tap on this device, until they turn that off,
 * which is for good. Before that tap nothing is ever sent.
 */

import { keepAlways, keptAlways } from "./store.js";

/** What the browser didn't keep: it holds until the page is closed. */
let unkept = /** @type {boolean | null} */ (null);

/**
 * Whether it does, null while the pilot never added one. It is read each
 * time, as another tab may have changed it.
 */
export const isAlways = () => keptAlways() ?? unkept;

/** Whether the browser doesn't keep it. */
export const isUnkept = () => keptAlways() === null && unkept !== null;

/** @param {boolean} isOn */
export function setAlways(isOn) {
  unkept = keepAlways(isOn) ? null : isOn;
}

/**
 * Has it be so from the first forecast on that the pilot added: not one tried
 * in the example, nor where they said no before.
 *
 * @param {boolean} inExample
 */
export function noteAdded(inExample) {
  if (!inExample && isAlways() === null) {
    setAlways(true);
  }
}

/** Has it be as before the first one, also where the browser kept nothing. */
export function forgetAlways() {
  keepAlways(null);
  unkept = null;
}
