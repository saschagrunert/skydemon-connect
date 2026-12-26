/**
 * The date and the time in the pages of a test. Not by Playwright's
 * clock.setFixedTime: that takes the frames from the page too, so settled is
 * done before the browser has drawn anything. What waits for a time that
 * passes takes clock.install, with the time: without one it has the PC's.
 */

/**
 * When a test takes place that doesn't say, long after the example's flights:
 * at what time of what day it runs changes nothing. It must be past, or
 * clock.install starts later than told.
 */
export const TODAY = Date.parse("2026-12-01T12:00:00Z");

/** Has Date in a page be at a time, or, without one, later by so much. */
const setDate = ({ at, later }) => {
  const { Date } = globalThis;
  const now = () => at ?? Date.now() + later;
  globalThis.Date = class extends Date {
    constructor(...of) {
      super(...(of.length > 0 ? of : [now()]));
    }
    static now() {
      return now();
    }
  };
};

/**
 * Has the time stand still, from now on, in all pages of a browser's context,
 * also in those loaded anew.
 */
export async function dateIs(context, time) {
  const given = { at: Number(time) };
  await context.addInitScript(setDate, given);
  await Promise.all(
    context.pages().map((page) => page.evaluate(setDate, given)),
  );
}

/** Has the time go on from this one, in all pages opened later. */
export const dateFrom = (context, time) =>
  context.addInitScript(setDate, { later: time - Date.now() });
