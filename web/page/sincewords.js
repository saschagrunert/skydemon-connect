/**
 * What changed in a flight since it was shown last, in words: as its file is
 * opened again, as it is opened from the last flights, and as a newer forecast
 * takes the place of the one it was counted in. The figures shown last are kept
 * with the flight.
 *
 * Only like is compared: what is of the same picks, and a flight in a forecast
 * not with one in still air.
 */

/** @import { Flight, FuelUnit, Plan } from "../planner.d.ts" */
/** @import { FlightState, Looked } from "./types.d.ts" */

import { alternateName } from "./alternate.js";
import { loadsKey } from "./picks.js";
import { runwayName } from "./runwaywords.js";
import { distance, fuel, signed, tenth } from "./text.js";

/** From how many minutes on a time is told as another one. */
const MINUTES = 2;

/** On the weight without the fuel, as both are rounded. */
const LOAD_KG = 2;

/** And from how much on what is left at the landing. */
const LEFT = /** @type {Record<FuelUnit, number>} */ ({
  L: 2,
  USG: 0.5,
  IG: 0.5,
  kg: 1.5,
  lb: 3,
});

/**
 * What the pilot did with a flight that its figures are by.
 *
 * @param {Pick<FlightState, "picks" | "fields">} did
 */
export const keyOf = ({ picks, fields = {} }) =>
  JSON.stringify([
    ...[picks.altitude, picks.power, picks.route, picks.aircraft],
    ...[fields.from, fields.to, fields.alternate].map(
      (field) => field && [field.at, field.end, field.state],
    ),
    // Last, and only with some: what was kept before there were any has none.
    ...(picks.loads ? [loadsKey(picks)] : []),
  ]);

/**
 * Takes over the figures of a flight to what it is now: opened again, its
 * picks have other IDs, but mean the same.
 *
 * @param {FlightState} before
 * @param {FlightState} now
 * @param {boolean} isNew whether to compare it from now on with what was shown
 *   of it last, where that was of the same picks
 */
export function carryLooks(before, now, isNew) {
  const { looked, since } = before;
  const key = keyOf(before);
  const moved = (/** @type {Looked} */ one) => ({ ...one, key: keyOf(now) });
  now.looked = isLooked(looked) && looked.key === key ? moved(looked) : null;
  // What is of other picks waits for these to be back.
  now.since = isNew
    ? now.looked
    : since?.key === key
      ? moved(since)
      : (since ?? null);
}

/**
 * Has a flight be compared with what its forecast before gave, as another one
 * for the same time takes its place: not one it was never shown in. A time
 * that is past is the same as the one it was moved on to, as changesOf has it.
 *
 * @param {FlightState} did still with the forecast before
 * @param {{ winds: string, departure: number }} air the other one
 * @param {number} [now]
 */
export function newerAir(did, air, now = Date.now()) {
  const { air: before, looked } = did;
  if (
    before &&
    before.winds !== air.winds &&
    (before.departure === air.departure || before.departure < now) &&
    looked?.key === keyOf(did) &&
    looked.got !== null &&
    !isUnread(did.since, looked)
  ) {
    did.since = looked;
  }
}

/**
 * Whether the line has something to say already with the picks shown: that
 * isn't lost. One of other picks gives way, as no forecast to come would say
 * anything before those are back.
 *
 * @param {Looked | null | undefined} since
 * @param {Looked} looked
 */
const isUnread = (since, looked) =>
  since?.key === looked.key && changesOf(since, looked).length > 0;

/**
 * Whether what a tab or the browser kept is one, also one of another version
 * of the page.
 *
 * @param {any} one
 * @returns {one is Looked}
 */
export const isLooked = (one) =>
  typeof one === "object" &&
  one !== null &&
  typeof one.key === "string" &&
  typeof one.level === "string" &&
  typeof one.unit === "string" &&
  typeof one.minima === "string" &&
  [one.at, one.nm].every(Number.isFinite) &&
  [one.got, one.leaves, one.minutes, one.left, one.aboard, one.loadKg].every(
    (value) => value === null || Number.isFinite(value),
  ) &&
  Array.isArray(one.fields) &&
  one.fields.every(
    (/** @type {any} */ field) =>
      typeof field?.name === "string" &&
      typeof field.runway === "string" &&
      typeof field.sky === "string" &&
      typeof field.marks === "string" &&
      Array.isArray(field.reports),
  );

/**
 * The figures of a flight as they are shown.
 *
 * @param {Flight} flight
 * @param {Plan} plan
 * @param {{ got: number | null, leaves: number | null, key: string }} by the
 *   forecast, and the picks
 * @param {number} now
 * @returns {Looked}
 */
export const lookedOf = (flight, plan, { got, leaves, key }, now) => ({
  ...{ at: got ?? now, got, leaves, key },
  nm: plan.flown.dist,
  level: plan.flown.name,
  unit: flight.fuelUnit,
  minutes: plan.flown.minutes,
  left: plan.flown.left,
  aboard: plan.fuel?.tanks ?? null,
  minima: [plan.minima.ceilingFt, plan.minima.visibilityM].join("/"),
  loadKg: plan.weight && plan.weight.takeoffKg - plan.weight.fuelKg,
  fields: plan.fields.map(({ airfield, sums, sky, metar, taf }) => ({
    name: airfield.coded || airfield.name ? alternateName(airfield) : "",
    runway: sums.ends[0]?.name ?? "",
    sky: sky.state,
    marks: sky.marks.map(({ words }) => words).join(", "),
    reports: [metar?.counts && "METAR", taf?.counts && "TAF"].filter(
      (one) => typeof one === "string",
    ),
  })),
});

/**
 * What changed from one look to the next, each in a few words, none where that
 * is little.
 *
 * @param {Looked} was
 * @param {Looked} is
 * @returns {string[]}
 */
export function changesOf(was, is) {
  const isSameUnit = was.unit === is.unit;
  const unit = /** @type {FuelUnit} */ (is.unit);
  /** @type {(a: number | null, b: number | null) => number} */
  const more = (a, b) => (a === null || b === null ? 0 : b - a);
  const nm = Math.round(is.nm) - Math.round(was.nm);
  const aboard = isSameUnit ? tenthOf(more(was.aboard, is.aboard)) : 0;
  const load = more(was.loadKg, is.loadKg);
  // Another departure to come is the pilot's own doing, not the forecast's.
  const isSameTime =
    was.leaves === is.leaves || (was.leaves !== null && was.leaves < is.at);
  const isLike = (was.got === null) === (is.got === null) && isSameTime;
  const minutes = isLike ? more(was.minutes, is.minutes) : 0;
  // Else it is by what is aboard.
  const left =
    isLike && isSameUnit && aboard === 0 ? tenthOf(more(was.left, is.left)) : 0;
  return [
    Math.abs(minutes) >= MINUTES && `${signed(minutes)} min`,
    Math.abs(left) >= LEFT[unit] &&
      `${signed(left, (value) => fuel(value, unit))} left`,
    aboard !== 0 &&
      `${fuel(is.aboard ?? 0, unit)} aboard, ${signed(aboard, tenth)}`,
    Math.abs(load) >= LOAD_KG && `${signed(load)} kg load`,
    was.level !== is.level && `${is.level}, was ${was.level}`,
    nm !== 0 && `${distance(is.nm)}, ${signed(nm)}`,
    ...(isLike && is.got !== null ? fieldChanges(was, is) : []),
  ].filter((one) => typeof one === "string");
}

/** @param {number} value */
const tenthOf = (value) => Math.round(value * 10) / 10;

/**
 * What changed at the airfields: the runway, and what there is to look at in
 * the weather.
 *
 * @param {Looked} was
 * @param {Looked} is
 */
function fieldChanges(was, is) {
  // Else it is the pilot who has others now, not the weather.
  const isSame = was.minima === is.minima;
  const all = is.fields.flatMap(({ name, runway, sky, marks, reports }, i) => {
    const before = was.fields[i];
    if (!before || name === "" || before.name !== name) {
      return [];
    }
    return [
      runway &&
        before.runway &&
        runway !== before.runway &&
        `${name} ${lower(runwayName({ name: runway }))}, was ${before.runway}`,
      isSame &&
        sky === "look" &&
        before.sky !== "unknown" &&
        marks !== before.marks &&
        `${name}: ${marks}`,
      isSame &&
        sky === "fine" &&
        before.sky === "look" &&
        // Not where the report that had it is only not here.
        before.reports.every((one) => reports.includes(one)) &&
        `${name}: was ${before.marks}`,
    ].filter((one) => typeof one === "string" && one !== "");
  });
  return [...new Set(all)];
}

/** @param {string} words */
const lower = (words) => words.slice(0, 1).toLowerCase() + words.slice(1);
