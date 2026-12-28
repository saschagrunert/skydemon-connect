/**
 * How much the page asks Open-Meteo by itself: at most half of what that
 * gives away, as others may share the pilot's connection. A request counts
 * there as one for each place and each ten values, those of each model. What
 * the pilot asks by a tap counts here too, but is never held back.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** Half of its 600 a minute and 5,000 an hour. */
const A_MINUTE = 300;
const AN_HOUR = 2500;

/** What was asked in the last hour, the oldest first. */
let asked = /** @type {{ at: number, count: number }[]} */ ([]);

/** Until when it takes no more, as it said. */
let limitedUntil = 0;

/**
 * As how many a request counts.
 *
 * @param {string} url
 */
export function countOf(url) {
  const { searchParams } = new URL(url);
  const [places, values, models] = ["latitude", "hourly", "models"].map(
    (name) => (searchParams.get(name) ?? "").split(",").length,
  );
  return places * Math.max(1, (values * models) / 10);
}

/** @param {string} url */
export function spend(url) {
  asked.push({ at: Date.now(), count: countOf(url) });
}

/** Notes that Open-Meteo takes no more for now. */
export function limit() {
  limitedUntil = Date.now() + HOUR;
}

/** Whether it said so within the hour. */
export const isLimited = () => Date.now() < limitedUntil;

/**
 * How long the page is to wait before it asks by itself, ms, Infinity where
 * it has asked for enough in this hour. One alone goes at once, however
 * large.
 *
 * @param {string[]} urls
 */
export function waitFor(urls) {
  const now = Date.now();
  const count = urls.reduce((all, url) => all + countOf(url), 0);
  asked = asked.filter(({ at }) => now - at < HOUR);
  const sum = (/** @type {typeof asked} */ some) =>
    some.reduce((all, one) => all + one.count, 0);
  if (asked.length > 0 && sum(asked) + count > AN_HOUR) {
    return Infinity;
  }
  const last = asked.filter(({ at }) => now - at < MINUTE);
  while (last.length > 0 && sum(last) + count > A_MINUTE) {
    const [{ at }] = last;
    last.shift();
    if (last.length === 0 || sum(last) + count <= A_MINUTE) {
      return at + MINUTE - now;
    }
  }
  return 0;
}
