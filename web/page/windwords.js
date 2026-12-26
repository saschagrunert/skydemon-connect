/**
 * What the page says of the forecast wind: on its button, in its sheet and
 * where none came.
 */

/** @import { Flight, Winds } from "../planner.d.ts" */
/** @import { Failure } from "./air.js" */

import { daysAhead, dayOf, zulu, zuluOfDay } from "./text.js";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Whose places Open-Meteo gets: docs/web.md and index.html say the same. */
const WHOSE = "near your routes and their alternates";

/** What Open-Meteo got, behind how many places. */
export const SENT = `${WHOSE}, to half a degree, the altitudes and the hours. Not your file.`;

/** What else comes with the wind, and what for. */
export const ALONG =
  "The temperature, the pressure and the rain at the ground come along, for the takeoff and the landing.";

/**
 * What the button is about:
 *
 * - "still": nothing is asked for, nor counted.
 * - "asking": the wind is on its way.
 * - "counted" and "old": it is counted, "old" for a forecast that is.
 * - "failed": none came, which isn't read yet.
 *
 * @typedef {"still" | "asking" | "counted" | "old" | "failed"} WindState
 */

/**
 * The button's words, and what a screen reader says instead, which can't see
 * that it is filled, nor what a tap does.
 *
 * @param {WindState} state
 * @param {string} age how old the forecast is
 * @param {boolean} big whether there is room for all
 * @returns {{ words: string, label: string }}
 */
export function buttonWords(state, age, big) {
  switch (state) {
    case "still":
      return { words: "Add wind", label: "Add the forecast wind" };
    case "asking":
      return {
        words: big ? "Getting wind" : "Asking",
        label: "Stop getting the wind",
      };
    case "counted":
      return {
        words: big ? "Forecast wind" : "Forecast",
        label: "Forecast wind, change or switch off",
      };
    case "old":
      return {
        words: big ? `Forecast wind, ${age}` : age,
        label: `Forecast wind, ${age}, change or switch off`,
      };
    case "failed":
      return {
        words: big ? "No wind came" : "No wind",
        label: "No wind came, see why",
      };
  }
}

/**
 * The age of a forecast, short enough for the button, e.g. "7 h old".
 *
 * @param {number} got
 * @param {number} now
 */
export function shortAge(got, now) {
  const past = Math.max(0, now - got);
  return past < 2 * DAY
    ? `${Math.floor(past / HOUR)}\u00a0h old`
    : `${Math.floor(past / DAY)} days old`;
}

/**
 * When a forecast came, e.g. "20 min ago".
 *
 * @param {number} got
 * @param {number} now
 */
export function agoWords(got, now) {
  const past = now - got;
  if (past < MINUTE) {
    return "just now";
  }
  if (past < 2 * DAY) {
    return past < HOUR
      ? `${Math.floor(past / MINUTE)}\u00a0min ago`
      : `${Math.floor(past / HOUR)}\u00a0h ago`;
  }
  return `${Math.floor(past / DAY)} days ago`;
}

/** What of a refusal's reason is told: it is somebody else's text. */
const REASON = 200;

/**
 * Why no wind came, and whether asking again may help.
 *
 * @param {Pick<Failure, "code" | "detail">} failure
 * @returns {{ text: string, again: boolean }}
 */
export function failureWords({ code, detail }) {
  const again = true;
  switch (code) {
    case "offline":
      return { text: "No connection.", again };
    case "late":
      return { text: "Open-Meteo doesn't answer.", again };
    case "unreachable":
      return {
        text: "Open-Meteo can't be reached from this page. It may be down, or a blocker in this browser keeps the page from it.",
        again,
      };
    case "wind-limit":
      return {
        text: "Open-Meteo takes no more requests from this connection for now. Try again later.",
        again,
      };
    case "wind-refused":
      return {
        text: detail
          ? `Open-Meteo refused: ${detail.slice(0, REASON)}`
          : "Open-Meteo refused.",
        again,
      };
    case "wind-answer":
    case "too-large":
      return {
        text: "Open-Meteo's answer can't be read. Reload the page, there may be a newer one.",
        again,
      };
    case "far":
      return {
        text: "This flight is too long for it: about 1,000\u00a0NM is the most.",
        again: false,
      };
    default:
      return {
        text: `The wind couldn't be counted. Reload the page and try again. (${detail || code})`,
        again,
      };
  }
}

/**
 * What the figures are in after none came.
 *
 * @param {Winds | null} winds the forecast that is counted
 */
export const staysWords = (winds) =>
  winds
    ? `The wind got at ${zulu(winds.got)} stays.`
    : "The figures stay in still air.";

/**
 * What to say of a departure no forecast reaches yet.
 *
 * @param {number} departure
 * @param {number} reach how far ahead one is asked for, ms
 */
export const aheadWords = (departure, reach) =>
  `No forecast reaches ${dayOf(departure)} yet: look again from ${dayOf(
    departure - reach + DAY,
  )} on, or take another day.`;

/**
 * The days a flight can leave on, each with a time of it.
 *
 * @param {number} from the first time there is
 * @param {number} to when there is none any more
 * @param {number} shown a time whose day is there in any case
 * @param {number} now
 * @returns {{ day: number, words: string }[]}
 */
export function daysOf(from, to, shown, now) {
  const days = new Set([startOf(shown)]);
  for (let day = startOf(from); day < to; day += DAY) {
    days.add(day);
  }
  return [...days]
    .sort((a, b) => a - b)
    .map((day) => ({ day, words: dayName(day, now) }));
}

/** The day a time is of. @param {number} ms */
export const startOf = (ms) => Math.floor(ms / DAY) * DAY;

/**
 * @param {number} day
 * @param {number} now
 */
const dayName = (day, now) =>
  (isElsewhere(now)
    ? null
    : { 0: "Today", 1: "Tomorrow" }[daysAhead(day, now)]) ?? dayOf(day);

/**
 * Whether the device's clock has another day now than UTC, e.g. in the
 * evening in America: then nobody knows which one "Today" is.
 *
 * @param {number} now
 */
function isElsewhere(now) {
  const at = new Date(now);
  return at.getDate() !== at.getUTCDate();
}

/**
 * When a route leaves by itself, with its day where another one is picked.
 *
 * @param {number} own
 * @param {number} shown the departure picked
 * @param {number} now
 */
export function ownWords(own, shown, now) {
  if (startOf(own) === startOf(shown) || daysAhead(own, now) !== 0) {
    return zuluOfDay(own, now);
  }
  return isElsewhere(now)
    ? `${dayOf(own)}, ${zulu(own)}`
    : `today\u00a0${zulu(own)}`;
}

/**
 * That a flight of a trip doesn't leave when the pilot has picked.
 *
 * @param {{ flight: Pick<Flight, "title">, picked: number, leaves: number }} aside
 * @param {number} now
 */
export function asideWords({ flight, picked, leaves }, now) {
  const [first, other] = [leaves, picked].map((ms) => {
    const at = daysAhead(ms, now) === 0 ? "at " : "";
    return at + zuluOfDay(ms, now);
  });
  return `${flight.title} leaves ${first}, not ${other} as picked.`;
}

/**
 * The times a flight can leave at on a day: now, each hour, when it is
 * planned, and the time shown, whatever that is.
 *
 * @param {number} day
 * @param {object} which
 * @param {number} which.from now, or shortly after
 * @param {number} which.to when there is none any more
 * @param {number} which.shown
 * @param {number | null} which.planned
 * @returns {{ time: number, words: string }[]}
 */
export function timesOf(day, { from, to, shown, planned }) {
  const hours = Array.from({ length: 24 }, (_, i) => day + i * HOUR);
  const all = new Set(hours.filter((time) => time > from && time < to));
  for (const time of [from, shown, planned ?? shown]) {
    const isShown = time === shown;
    if (startOf(time) === day && (isShown || (time >= from && time < to))) {
      all.add(time);
    }
  }
  return [...all]
    .sort((a, b) => a - b)
    .map((time) => ({
      time,
      words:
        time === planned
          ? `${zulu(time)}, planned`
          : time === from
            ? `Now, ${zulu(time)}`
            : zulu(time),
    }));
}

/**
 * The same hour of another day, or what comes next to it.
 *
 * @param {number} shown
 * @param {number} day
 * @param {{ time: number }[]} times those of the day
 */
export function sameHour(shown, day, times) {
  const wanted = day + (shown - startOf(shown));
  return times.reduce((best, one) =>
    Math.abs(one.time - wanted) < Math.abs(best.time - wanted) ? one : best,
  ).time;
}

/**
 * A time on the device's clock, e.g. "16:00", with its day there where that
 * isn't today.
 *
 * @param {number} ms
 * @param {number} now
 */
export function hereWords(ms, now) {
  const at = new Date(ms);
  const time = at.toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
  });
  return at.toDateString() === new Date(now).toDateString()
    ? time
    : `${at.toLocaleDateString("en-GB", { weekday: "short" })}\u00a0${time}`;
}

/** Of how far ahead a forecast is still sure to change, ms. */
const FAR_AHEAD = 3 * DAY;

/**
 * What to know of a departure, a line each.
 *
 * @param {number} departure
 * @param {number} now
 * @param {object} route
 * @param {string} route.planned its own departure, "" for none
 * @param {boolean} route.isPast whether that is past
 * @param {boolean} route.isKept whether another file or page has that still
 * @returns {string[]}
 */
export function departureNotes(departure, now, route) {
  const { planned, isPast, isKept } = route;
  const notes = [
    planned && isPast && `The route's own departure, ${planned}, is past.`,
    planned &&
      !isPast &&
      isKept &&
      `SkyDemon's file keeps its own departure, ${planned}.`,
    departure - now > FAR_AHEAD &&
      "More than 3 days ahead: the forecast will still change.",
  ];
  return notes.flatMap((note) => note || []);
}
