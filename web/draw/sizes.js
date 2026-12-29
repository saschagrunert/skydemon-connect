// How large an element is, told as it changes.

/**
 * Tells of an element's size: once, and whenever it changes. Not before the
 * next frame, still ahead of what the browser tells in that: one that comes
 * while it tells of others, as Safari may have a file read just then, can be
 * too late for it, which it takes for a loop, and an error.
 *
 * @param {Element} element
 * @param {() => void} tell
 * @returns {() => void} what ends it
 */
export function watchSize(element, tell) {
  const sizes = new ResizeObserver(tell);
  const frame = requestAnimationFrame(() => sizes.observe(element));
  return () => {
    cancelAnimationFrame(frame);
    sizes.disconnect();
  };
}
