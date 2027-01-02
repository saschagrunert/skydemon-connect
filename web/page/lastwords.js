/**
 * The pilot's last flights in words and numbers: which files belong
 * together, how many are kept, and what the start page calls them. last.js
 * keeps them.
 */

/** @import { Listing } from "../planner.d.ts" */
/** @import { LastFlight } from "./types.d.ts" */

import { shortOf } from "./ready.js";
import { counted, distance, listed } from "./text.js";

/** The most that are kept: a row each on a phone's first screen. */
const MOST = 5;

/** The most their files may have in all, bytes: a SimBrief plan has up to 8 MB. */
const LARGEST = 20 * 2 ** 20;

/** The most airfields of a trip to name. */
const PLACES = 5;

/**
 * The files that belong together, by OpenFile.id: those with routes of one
 * flight, or of one trip. Aircraft alone aren't among them.
 *
 * @param {Pick<Listing, "files" | "flights" | "trips">} list
 */
export function groupsOf({ files, flights, trips }) {
  const filesOf = (/** @type {Listing["flights"][number]} */ { routes }) =>
    routes.map(({ file }) => file);
  /** @type {string[][]} */
  let groups = [];
  for (const joined of [
    ...flights.map(filesOf),
    ...trips.map((trip) =>
      flights.filter(({ id }) => trip.flights.includes(id)).flatMap(filesOf),
    ),
  ]) {
    const isIn = (/** @type {string[]} */ group) =>
      group.some((id) => joined.includes(id));
    const all = new Set([...groups.filter(isIn).flat(), ...joined]);
    groups = [...groups.filter((group) => !isIn(group)), [...all]];
  }
  const order = files.map(({ id }) => id);
  return groups
    .map((group) => order.filter((id) => group.includes(id)))
    .sort(([a], [b]) => order.indexOf(a) - order.indexOf(b));
}

/**
 * LastFlight.id of files: the same whichever was opened first.
 *
 * @param {string[]} files OpenFile.id of each
 */
export const idOf = (files) => [...files].sort().join(" ");

/**
 * What stays of one kept without some of its files, none where nothing does.
 *
 * @param {LastFlight} last
 * @param {(file: string) => boolean} isGone
 * @returns {LastFlight[]}
 */
export function without(last, isGone) {
  const files = last.files.filter(({ id }) => !isGone(id));
  if (files.length === last.files.length) {
    return [last];
  }
  /** @type {LastFlight["did"]} */
  const did = {};
  const flights = last.flights.flatMap((flight) => {
    const routes = flight.routes.filter(({ file }) => !isGone(file));
    if (routes.length === 0) {
      return [];
    }
    // It has its ID of its first route: with that gone it has another's.
    const id = routes[0] === flight.routes[0] ? flight.id : routes[0].id;
    if (last.did[flight.id]) {
      const { picks, ...rest } = last.did[flight.id];
      const { route, ...others } = picks ?? {};
      const isHere = routes.some((one) => one.id === route);
      did[id] = { ...rest, picks: isHere ? picks : others };
    }
    return [{ ...flight, id, routes }];
  });
  // Nor does a way back by itself: with one tap it is made again.
  if (flights.every(({ routes }) => routes.every(({ wayBack }) => wayBack))) {
    return [];
  }
  const isShown = flights.some(({ id }) => id === last.shown);
  return [
    {
      ...last,
      ...{ id: idOf(files.map(({ id }) => id)), files, flights, did },
      shown: isShown ? last.shown : flights[0].id,
    },
  ];
}

/**
 * Those kept with others in the place of the versions of them kept before:
 * what was kept with a file that is open otherwise now stays by itself.
 *
 * @param {LastFlight[]} before
 * @param {LastFlight[]} now
 * @param {Set<string>} gone OpenFile.id of the files others took the place of
 */
export function withOthers(before, now, gone) {
  const here = new Set(now.flatMap(({ files }) => files.map(({ id }) => id)));
  return [
    ...now,
    ...before.flatMap((one) =>
      without(one, (file) => here.has(file) || gone.has(file)),
    ),
  ];
}

/**
 * Those there is room for, the one used last first: that always.
 *
 * @param {LastFlight[]} all with their files' contents, or how large those are
 * @param {number} [most]
 */
export function fitting(all, most = MOST) {
  let size = 0;
  const sorted = [...all].sort((a, b) => b.used - a.used);
  return sorted.filter(({ files }, i) => {
    size += files.reduce((sum, file) => sum + sizeOf(file), 0);
    return i === 0 || (i < most && size <= LARGEST);
  });
}

/** @param {LastFlight["files"][number]} file */
export const sizeOf = ({ bytes, size = 0 }) => bytes?.length ?? size;

/**
 * Whether what is stored is one that this version of the page can take. What
 * the pilot did with it takeBack of last.js looks at.
 *
 * @param {any} row
 * @returns {row is LastFlight}
 */
export const isLast = (row) =>
  typeof row?.id === "string" &&
  Number.isFinite(row.used) &&
  typeof row.shown === "string" &&
  isObject(row.did) &&
  isObject(row.crafts) &&
  isList(
    row.files,
    (file) =>
      typeof file.id === "string" &&
      typeof file.name === "string" &&
      file.bytes instanceof Uint8Array,
  ) &&
  isList(
    row.flights,
    (flight) =>
      typeof flight.id === "string" &&
      typeof flight.title === "string" &&
      isList(
        flight.routes,
        (route) =>
          typeof route.file === "string" &&
          typeof route.nm === "number" &&
          typeof route.name === "string" &&
          typeof route.registration === "string",
      ),
  );

/** @param {unknown} value */
const isObject = (value) => typeof value === "object" && value !== null;

/**
 * @param {unknown} value
 * @param {(one: any) => boolean} isOne
 */
const isList = (value, isOne) =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.every((one) => isObject(one) && isOne(one));

// ---- In words

/**
 * What one is called: "EDKB-EDFE", a trip by its airfields, e.g.
 * "EDKB-EDFE-EDKB", others that belong together by the first ones.
 *
 * @param {{ flights: Pick<LastFlight["flights"][number], "title" | "from" | "to">[] }} last
 */
export function titleOf({ flights }) {
  const [first] = flights;
  const isWay = flights.every(
    ({ title, from, to }, i) =>
      title === `${from}-${to}` && (i === 0 || from === flights[i - 1].to),
  );
  if (flights.length === 1 || !isWay) {
    const [, second] = flights;
    return flights.length < 3
      ? listed(flights.map(({ title }) => title))
      : `${first.title}, ${second.title} and ${flights.length - 2} more`;
  }
  const places = [first.from, ...flights.map(({ to }) => to)];
  return places.length > PLACES
    ? [...places.slice(0, PLACES - 2), "…", ...places.slice(-1)].join("-")
    : places.join("-");
}

/**
 * What stands below that: the aircraft it is flown in, how far or by how
 * many routes, and the day its file is of, e.g.
 * "D-EXXX, 74 NM, saved yesterday": the line between two airfields has "direct
 * line", and another route of a text "text route".
 *
 * @param {LastFlight} last
 * @param {number} now
 */
export function aboutOf({ flights, did, crafts, files }, now) {
  const routes = flights.flatMap((flight) => flight.routes);
  const isPlan = routes.every(({ source }) => source === "simbrief");
  const names = flights.map((flight) => {
    const { picks } = did[flight.id] ?? {};
    const route = flight.routes.find(({ id }) => id === picks?.route);
    const craft = crafts[picks?.aircraft ?? ""] ?? route ?? flight.routes[0];
    return craft.registration || shortOf(craft.name);
  });
  const days = daysOf(files, now);
  const isSimulator = flights[0].simulatorOnly && !isPlan;
  const whole = (/** @type {string | false} */ words) =>
    words && words.replaceAll(" ", "\u00a0");
  return [
    whole(
      isPlan &&
        (routes.length > 1
          ? counted(routes.length, "SimBrief plan")
          : "SimBrief plan"),
    ),
    whole(isSimulator && "simulator only"),
    listed([...new Set(names)].filter(Boolean)),
    routes.every(({ direct }) => direct) && whole("direct line"),
    routes.every(({ pasted }) => pasted) && whole("text route"),
    routes.length === 1 && distance(routes[0].nm),
    whole(routes.length > 1 && !isPlan && counted(routes.length, "route")),
    days && `${isPlan ? "made" : "saved"}\u00a0${days}`,
  ]
    .filter(Boolean)
    .join(", ");
}

/**
 * What each of several is called, and what stands below that: with the names
 * of its files where two would say the same.
 *
 * @param {LastFlight[]} all
 * @param {number} now
 */
export function linesOf(all, now) {
  const lines = all.map((last) => [titleOf(last), aboutOf(last, now)]);
  const same = (/** @type {string[]} */ line) =>
    lines.filter((other) => other.join() === line.join()).length > 1;
  return lines.map((line, i) => {
    const names = all[i].files.map(({ name }) => name).filter(Boolean);
    const [title, about] = line;
    return {
      title,
      about: same(line) ? [about, ...names].join(", ") : about,
    };
  });
}

const DAY = 24 * 60 * 60_000;

/**
 * When files were saved, "" where that isn't known: the first and the last
 * day where they are of several, as one may be older than SkyDemon's though
 * another is new, e.g. "Sun 14 Jun to yesterday", with each day unbroken.
 *
 * @param {{ saved?: number | null }[]} files
 * @param {number} now
 */
export function daysOf(files, now) {
  const all = files.flatMap(({ saved }) => saved || []).sort((a, b) => a - b);
  const [first, last] = [all.at(0), all.at(-1)].map((at) =>
    at ? dayBefore(at, now).replaceAll(" ", "\u00a0") : "",
  );
  return first === last ? first : `${first} to\u00a0${last}`;
}

/**
 * The day of a time that is past, as the pilot's calendar has it: "today",
 * "yesterday", "Sat 20 Jun" or, of long ago, "20 Jun 2025". One ahead, of a
 * clock that is wrong, is today's.
 *
 * @param {number} ms
 * @param {number} now
 */
export function dayBefore(ms, now) {
  const dayOf = (/** @type {number} */ at) => {
    const date = new Date(at);
    return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY;
  };
  const days = dayOf(now) - dayOf(ms);
  if (days < 2) {
    return days < 1 ? "today" : "yesterday";
  }
  const date = new Date(ms);
  const day = date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    ...(days > 300 && { year: "numeric" }),
  });
  const weekday = date.toLocaleDateString("en-GB", { weekday: "short" });
  return days > 300 ? day : `${weekday} ${day}`;
}
