/**
 * What the page says of the forecast: on its button, beside that, in its
 * sheet and where none came.
 */

/** @import { FieldAir, Flight, Plan, PlanField, Winds } from "../planner.d.ts" */
/** @import { Failure } from "./air.js" */

import { isBlown } from "../draw/scene.js";
import { alternateName } from "./alternate.js";
import {
  counted,
  daysAhead,
  dayOf,
  listed,
  number,
  zulu,
  zuluOfDay,
} from "./text.js";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * What Open-Meteo gets: docs/web.md and index.html say the same.
 *
 * @param {number} places how many near the routes
 */
export const sentWords = (places) =>
  `your airfields and alternates, to a tenth of a degree, so it can tell which they are, and ${counted(places, "place")} near your routes, to half a degree, the altitudes and the hours. Not your file.`;

/** The model of the wind on the way, and how wide its cells are there, km. */
const WAY = { model: "GFS", km: 25 };

/** How far the place of the half degree's wind may be from an airfield. */
const FAR = "up to 20\u00a0NM off";

/** @typedef {Pick<PlanField, "air" | "airfield">[]} Fields */

/** @param {Fields} fields */
const airs = (fields) => fields.flatMap(({ air }) => air ?? []);

/**
 * The forecast of all airfields where they have the same model, null where
 * they have several, or one has none.
 *
 * @param {Fields} fields
 * @returns {FieldAir | null}
 */
function oneModel(fields) {
  const [first] = airs(fields);
  return first &&
    fields.every(
      ({ air }) => air?.model === first.model && air.near === first.near,
    )
    ? first
    : null;
}

/** What creditWords mostly says, to keep its place. */
export const USUAL_CREDIT = `: ${WAY.model} on the way, ICON-D2 at the airfields.`;

/**
 * Whose models count, behind "Weather data by Open-Meteo.com".
 *
 * @param {Fields} fields
 */
export function creditWords(fields) {
  if (airs(fields).every(({ model }) => model === WAY.model)) {
    return `: ${WAY.model}.`;
  }
  const one = oneModel(fields);
  const there = one
    ? [`${one.model} at the airfields`]
    : byModel(fields).map(({ air, names }) => `${air.model} at ${names}`);
  return `: ${WAY.model} on the way, ${there.join(", ")}.`;
}

/**
 * The airfields by their model, in the order flown.
 *
 * @param {Fields} fields
 * @returns {{ air: FieldAir, names: string }[]}
 */
function byModel(fields) {
  const groups =
    /** @type {Map<string, { air: FieldAir, names: Set<string> }>} */ (
      new Map()
    );
  for (const { air, airfield } of fields) {
    if (air) {
      const key = `${air.model} ${air.near}`;
      const group = groups.get(key) ?? { air, names: new Set() };
      group.names.add(alternateName(airfield));
      groups.set(key, group);
    }
  }
  return [...groups.values()].map(({ air, names }) => ({
    air,
    names: listed([...names]),
  }));
}

/**
 * That the wind at the runways is that of the nearest half degree, "" where
 * each airfield has its own.
 *
 * @param {Fields} fields
 */
export const farWords = (fields) =>
  airs(fields).some(({ near }) => !near)
    ? `The wind of ${WAY.model} is for a place ${FAR}.`
    : "";

/**
 * The models, for the sheet: where, which, and what is known of it.
 *
 * @param {Fields} fields
 * @returns {{ where: string, model: string, about: string }[]}
 */
export function modelRows(fields) {
  const one = oneModel(fields);
  return [
    { where: "On the way", model: WAY.model, about: `, ${WAY.km}\u00a0km` },
    ...byModel(fields).map(({ air, names }) => ({
      where: one ? "At the airfields" : `At ${names}`,
      model: air.model,
      about: air.near ? `, ${air.km}\u00a0km, by ${air.by}` : `, ${FAR}`,
    })),
  ];
}

/**
 * What the button is about:
 *
 * - "still": nothing is asked for, nor counted.
 * - "asking": the forecast is on its way.
 * - "counted" and "old": it is counted, "old" for one that is.
 * - "failed" and "ahead": none came, or none reaches the departure yet.
 *
 * @typedef {"still" | "asking" | "counted" | "old" | "failed" | "ahead"} WindState
 */

/**
 * The button's words, and what a screen reader says instead, which can't see
 * that it is filled, nor what a tap does.
 *
 * @param {WindState} state
 * @param {string} age how old the forecast is
 * @returns {{ words: string, label: string }}
 */
export function buttonWords(state, age) {
  switch (state) {
    case "still":
      return {
        words: "Add forecast",
        label: "Add forecast: wind, gusts, temperature, pressure and rain",
      };
    case "asking":
      return { words: "Getting it", label: "Getting it, stop the forecast" };
    case "counted":
      return { words: "Forecast", label: "Forecast, change or switch off" };
    case "old":
      return {
        words: age,
        label: `Forecast, ${age}, change or switch off`,
      };
    case "failed":
      return { words: "No forecast", label: "No forecast came, see why" };
    case "ahead":
      return { words: "No forecast", label: "No forecast yet, see why" };
  }
}

/**
 * A part of what is said beside the button: before and behind are what only a
 * wide line has room for.
 *
 * @typedef {{ of: "wind" | "temp" | "qnh" | "rain", before?: string, words: string, behind?: string }} SkyPart
 */

/**
 * What the forecast has for a flight: the wind along its level part, the air
 * at the takeoff, and where it rains or snows. Each only as far as it is
 * known.
 *
 * @param {Pick<Plan, "flown" | "fields">} plan
 * @returns {SkyPart[]}
 */
export function skyParts({ flown, fields }) {
  /** @type {SkyPart[]} */
  const parts = [];
  const tail = flown.wind?.tail ?? null;
  if (isBlown(flown)) {
    parts.push({ of: "wind", words: "wind too strong" });
  } else if (tail !== null) {
    const kt = Math.round(tail);
    const words = `${number(Math.abs(kt))}\u00a0kt ${kt > 0 ? "tail" : "head"}`;
    parts.push(
      kt === 0
        ? { of: "wind", words: "no headwind" }
        : { of: "wind", words, behind: "wind" },
    );
  }
  const { tempC = null, qnh = null } =
    fields.find(({ role }) => role === "from") ?? {};
  if (tempC !== null) {
    const words = `${number(tempC)}\u00a0°C`;
    parts.push({ of: "temp", before: "takeoff at ", words });
  }
  if (qnh !== null) {
    parts.push({ of: "qnh", words: `QNH\u00a0${qnh}` });
  }
  for (const what of ["Snow", "Rain"]) {
    const where = fields.filter(({ hint }) => hint.startsWith(what));
    if (where.length > 0) {
      const names = where.map(({ airfield }) => airfield.id);
      const behind = ` at ${listed([...new Set(names)])}`;
      parts.push({ of: "rain", words: what.toLowerCase(), behind });
    }
  }
  return parts;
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
 * Why no forecast came, and whether asking again may help. brief is that in a
 * line: who, which it can be told without, and what.
 *
 * @param {Pick<Failure, "code" | "detail">} failure
 * @returns {{ text: string, again: boolean, brief: [string, string] }}
 */
export function failureWords({ code, detail }) {
  const again = true;
  switch (code) {
    case "offline":
      return { text: "No connection.", brief: ["", "No connection"], again };
    case "late":
      return {
        text: "Open-Meteo doesn't answer.",
        brief: ["Open-Meteo ", "doesn't answer"],
        again,
      };
    case "unreachable":
      return {
        text: "Open-Meteo can't be reached from this page. It may be down, or a blocker in this browser keeps the page from it.",
        brief: ["Open-Meteo ", "can't be reached"],
        again,
      };
    case "wind-limit":
      return {
        text: "Open-Meteo takes no more requests from this connection for now. Try again later.",
        brief: ["Open-Meteo's ", "limit is reached"],
        again,
      };
    case "often":
      return {
        text: "This page has asked for many forecasts within the hour. It asks for this one at a tap.",
        brief: ["Many ", "asked for just now"],
        again,
      };
    case "wind-refused":
      return {
        text: detail
          ? `Open-Meteo refused: ${detail.slice(0, REASON)}`
          : "Open-Meteo refused.",
        brief: ["Open-Meteo ", "refused"],
        again,
      };
    case "wind-answer":
    case "too-large":
      return {
        text: "Open-Meteo's answer can't be read. Reload the page, there may be a newer one.",
        brief: ["The answer ", "can't be read"],
        again,
      };
    case "far":
      return {
        text: "This flight is too long for it: about 1,000\u00a0NM is the most.",
        brief: ["The flight is ", "too long for it"],
        again: false,
      };
    default:
      return {
        text: `The forecast couldn't be counted. Reload the page and try again. (${detail || code})`,
        brief: ["It ", "couldn't be counted"],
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
    ? `The forecast got at ${zulu(winds.got)} stays.`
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
 * The same in a line, beside the button that says that there is none.
 *
 * @param {number} departure
 */
export const aheadBrief = (departure) => `yet for ${dayOf(departure)}`;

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
