/**
 * The NOTAMs of a flight, and which areas on its way are active, for the pilot
 * who is signed in with EasyVFR, and never kept, see easyvfr.js. From the sign-in on the page gets those of the
 * flight shown by itself, for its route and days: once in 6 hours at most,
 * never while nobody looks, and never for the example. Before it, it asks for
 * nothing.
 */

/**
 * @import {
 *   Air,
 *   Flight,
 *   NotamArea,
 *   NotamPoint,
 *   PartialPicks,
 *   Plan,
 *   Spaces,
 * } from "../planner.d.ts"
 */
/** @import { DrawnSpace, DrawnSpaces } from "../draw/types.d.ts" */
/** @import { Areas, OnWay, Part } from "./activity.js" */
/** @import { App } from "./types.d.ts" */
/** @import { Child } from "./dom.js" */
/** @import { Area, NotamCode } from "./easyvfr.js" */
/** @import { Group, Item, Notam, Notams } from "./notamwords.js" */

import {
  KIND_WORDS,
  TYPES,
  areasIn,
  areasOnWay,
  areasToTell,
  partsOf as areaPartsOf,
  withActivity,
} from "./activity.js";
import { OLD } from "./air.js";
import { h } from "./dom.js";
import {
  NotamFailure,
  airspacesOf,
  briefingOf,
  cameBack,
  failureOf,
  isComingBack,
  isSignedIn,
  signIn,
  signOut,
} from "./easyvfr.js";
import { STOPPED } from "./fetch.js";
import { goTo } from "./fold.js";
import { areasOf, isDrawn } from "./notamareas.js";
import {
  WAY,
  closuresIn,
  daysOf,
  groupsOf,
  isApart,
  limitWords,
  notamsOf,
  onWay,
  partsOf,
  timeWords,
} from "./notamwords.js";
import { away, button, dot, goes, link, nb } from "./parts.js";
import { departureOf, landingOf, routeOf } from "./picks.js";
import { counted, inBrackets, listed, zulu, zuluOfDay } from "./text.js";

const HOUR = 60 * 60_000;

/** How far to each side of the route, and around the alternate, NM. */
const NEAR = 5;
/** The same of the areas, of which those count that it goes through. */
const NEXT_TO = 1;
/**
 * How long after the days of a flight areas are asked for, ms: one may leave
 * late, and pass some after midnight.
 */
const AFTER = 12 * HOUR;
/** The longest time EasyVFR takes, ms. */
const LONGEST = 7 * 24 * HOUR;
/** Up to where areas are asked for, ft: as high as the airspace drawn is. */
const HIGHEST = 19_500;

/** How long a flight is shown before it is asked for by itself, ms: not each
 * route or departure that is only passed by. */
const PASSED = 1000;

/**
 * The NOTAMs got for a flight.
 *
 * @typedef {object} Got
 * @property {Notams} notams
 * @property {Notam[]} drawn those whose areas are drawn
 * @property {{ notam: Notam, area: NotamArea }[]} areas
 * @property {Areas | AreasLack} restricted the areas that may be active
 * @property {Part[]} parts these as the Go part takes them
 * @property {NotamArea[]} outlines those of the NOTAMs as it does, and behind
 *   them those of parts
 */

/**
 * Why it isn't known which areas are active: "licence" where that isn't in the
 * pilot's, "coming" while it is on its way, or else why it didn't come.
 *
 * @typedef {"licence" | "coming" | NotamFailure} AreasLack
 */

/** By keyOf, for as long as the page is open. */
const got = /** @type {Map<string, Got>} */ (new Map());
/** When each was asked for last, by keyOf, in ms. */
const tried = /** @type {Map<string, number>} */ (new Map());
/** Why there are none, by keyOf. */
const failures = /** @type {Map<string, NotamFailure>} */ (new Map());
/** What is asked for now, null for nothing. */
let asking = /** @type {{ key: string, stop: AbortController } | null} */ (
  null
);
/** What will be, unless the pilot goes on before. */
let next = /** @type {{ key: string, timer: number } | null} */ (null);
/** Whether the pilot's licence has today's alone, as it said. */
let isTodayAlone = false;
/** The groups and their parts opened, for this visit: whichever flight is shown. */
const opened = /** @type {Set<string>} */ (new Set());

/**
 * The days a flight is to be asked for, null for what is left of today.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 */
const daysFor = (app, flight, plan) =>
  daysOf(
    departureOf(app, flight, plan),
    landingOf(app, flight, plan),
    Date.now(),
  );

/**
 * Where a flight goes, by the route picked, null before the Go part is there.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {string} [route]
 */
const wayOf = ({ planner }, flight, route) =>
  planner?.ask("notamWay", { flight: flight.id, picks: { route } }) ?? null;

/**
 * What the NOTAMs of a flight are for: where it goes and its days, and the day they
 * are got on, in UTC.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 * @param {string} [route] another one than that picked
 */
const keyOf = (app, flight, plan, route = plan.picks.route) =>
  JSON.stringify([
    wayOf(app, flight, route),
    (!isTodayAlone && daysFor(app, flight, plan)?.to) || null,
    new Date().toISOString().slice(0, 10),
  ]);

/**
 * What was got for a flight, undefined for nothing.
 *
 * @param {Parameters<typeof keyOf>} of
 */
const gotFor = (...of) => (got.size > 0 ? got.get(keyOf(...of)) : undefined);

/**
 * The part of the page with them.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 * @param {PartialPicks} picks as the Go part takes them
 * @param {Air | null} air
 * @returns {Child}
 */
export function notamsPart(app, flight, plan, picks, air) {
  const came = cameBack(flight.id);
  const key = keyOf(app, flight, plan);
  if (came === true) {
    void get(app, flight, plan);
  } else if (came) {
    failures.set(key, came);
  } else {
    getByItself(app, flight, plan, key);
  }
  const isBusy =
    asking?.key === key || next?.key === key || isComingBack(flight.id);
  const shown = got.get(key);
  const failure = failures.get(key);
  const isToday = areTodays(app, flight, plan);
  const ask = () => void tapped(app, flight, plan);
  const areas = shown && areasGroup(app, flight, plan, picks, air, shown);
  const isWhole = areasOnWayOf(app, flight, plan, picks, air).isWhole;
  return [
    h(
      "div",
      { class: "over" },
      h("h2", null, "NOTAMs"),
      shown && !isBusy && link("notams-again", "Get them again", ask),
    ),
    isBusy
      ? h("p", { class: "getting", role: "status" }, "Getting NOTAMs")
      : failure && failurePart(failure),
    shown
      ? listPart(app, flight, plan, { ...shown, isToday, isWhole, areas })
      : !isBusy && [
          button("notams", "Get NOTAMs", ask, {
            small: isSignedIn() ? null : "with a free EasyVFR account",
          }),
          h(
            "p",
            { class: "fine" },
            "The real ones, by NOTAMbriefing.com",
            isSignedIn()
              ? "."
              : ", which then gets the route of each flight you open, until you sign out.",
          ),
        ],
    isSignedIn() && link("notams-out", "Sign out of EasyVFR", () => leave(app)),
  ];
}

/**
 * Gets them, or has the pilot sign in first.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 */
async function tapped(app, flight, plan) {
  if (isSignedIn()) {
    await get(app, flight, plan);
    return;
  }
  const key = keyOf(app, flight, plan);
  failures.delete(key);
  try {
    await signIn(flight.id);
  } catch (error) {
    failures.set(key, failureOf(error));
    app.draw();
  }
}

/**
 * Gets them without a tap, in a moment, where the pilot is signed in and still
 * looks at the same flight then.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 * @param {string} key
 */
function getByItself(app, flight, plan, key) {
  const isWanted = () =>
    isSignedIn() &&
    !app.state.example &&
    !document.hidden &&
    app.state.page === "plan" &&
    app.state.flight === flight.id;
  const isDueNow = isWanted() && isDue(key) && asking?.key !== key;
  if (isDueNow && next?.key === key) {
    return;
  }
  clearTimeout(next?.timer);
  next = null;
  if (isDueNow && wayOf(app, flight, plan.picks.route)) {
    const timer = setTimeout(() => {
      next = null;
      if (isWanted()) {
        void get(app, flight, plan);
      } else {
        app.drawLate();
      }
    }, PASSED);
    next = { key, timer };
  }
}

/**
 * Whether it wasn't asked for in the last 6 hours, but for want of a
 * connection that is there again, or of EasyVFR's leave that it has given by
 * now.
 *
 * @param {string} key
 */
function isDue(key) {
  const at = tried.get(key);
  const lack = got.get(key)?.restricted;
  const failure =
    failures.get(key) ?? (lack instanceof NotamFailure ? lack : null);
  const { code = "", until = 0 } = failure ?? {};
  return (
    at === undefined ||
    Date.now() - at >= OLD ||
    (code === "offline" && navigator.onLine) ||
    (code === "limit" && Date.now() > until)
  );
}

/**
 * Asks for the NOTAMs of a flight, in place of those of another one that are
 * on their way.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 */
async function get(app, flight, plan) {
  const way = wayOf(app, flight, plan.picks.route);
  const key = keyOf(app, flight, plan);
  if (!way || asking?.key === key) {
    return;
  }
  asking?.stop.abort(STOPPED);
  const mine = { key, stop: new AbortController() };
  asking = mine;
  tried.set(key, Date.now());
  failures.delete(key);
  const days = isTodayAlone ? null : daysFor(app, flight, plan);
  const { ways, alternate } = way;
  const areas = [...ways, ...(alternate ? [[alternate]] : [])].map((way) =>
    areaOf(way, NEAR),
  );
  const all = (/** @type {Omit<Area, "area">} */ when) =>
    Promise.all(areas.map((area) => briefingOf({ area, ...when }, mine.stop)));
  // After this turn, as it may be one that draws the page.
  await Promise.resolve();
  app.drawLate();
  try {
    const time = days && {
      from: new Date(days.from).toISOString(),
      to: new Date(days.to).toISOString(),
    };
    const briefings = await all(time ? { time } : {}).catch((error) => {
      if (!time || asking !== mine || failureOf(error).code !== "licence") {
        throw error;
      }
      isTodayAlone = true;
      mine.key = keyOf(app, flight, plan);
      tried.set(mine.key, Date.now());
      return all({});
    });
    mine.stop.signal.throwIfAborted();
    const notams = notamsOf(briefings);
    // A free account has them without when they are active, which says nothing.
    const isLive = briefings.every(({ meta }) => meta?.scope === "dynam");
    const before = got.get(mine.key)?.restricted ?? "coming";
    const known = isLacking(before) ? "coming" : before;
    got.set(mine.key, gotOf(notams, isLive ? known : "licence"));
    if (isLive) {
      app.drawLate();
      const restricted = await areasFor(ways, days, mine.stop);
      mine.stop.signal.throwIfAborted();
      got.set(mine.key, gotOf(notams, restricted));
      if (restricted instanceof NotamFailure && document.hidden) {
        tried.delete(mine.key);
      }
    }
  } catch (error) {
    if (asking === mine) {
      failures.set(mine.key, failureOf(error));
    }
    if (asking !== mine || document.hidden) {
      // Not to its end: it is asked for again once the flight is shown.
      tried.delete(mine.key);
    }
  } finally {
    // One of several that failed ends the others.
    mine.stop.abort(STOPPED);
    if (asking === mine) {
      asking = null;
    }
    app.drawLate();
  }
}

/**
 * @param {Notams} notams
 * @param {Got["restricted"]} restricted
 * @returns {Got}
 */
function gotOf(notams, restricted) {
  const drawn = notams.all.filter(isDrawn);
  const areas = areasOf(drawn);
  const parts = areaPartsOf(allOf(restricted));
  const outlines = [
    ...areas.map(({ area }) => area),
    ...parts.map(({ outline }) => outline),
  ];
  return { notams, drawn, areas, restricted, parts, outlines };
}

/** The areas, none where they are lacking. */
const allOf = (/** @type {Got["restricted"]} */ restricted) =>
  isLacking(restricted) ? [] : restricted.all;

/** @type {(restricted: Got["restricted"]) => restricted is AreasLack} */
const isLacking = (restricted) =>
  typeof restricted === "string" || restricted instanceof NotamFailure;

/**
 * The restricted areas on the ways of a flight. Without them its NOTAMs are
 * there all the same.
 *
 * @param {NotamPoint[][]} ways
 * @param {ReturnType<typeof daysFor>} days
 * @param {AbortController} stop
 * @returns {Promise<Areas | NotamFailure>}
 */
async function areasFor(ways, days, stop) {
  const now = Date.now();
  // From today's start on, as one may be asked for that has left.
  const today = new Date(now).setUTCHours(0, 0, 0, 0);
  const from = Math.max(today, (days?.from ?? 0) - HOUR);
  const last = days?.to ?? today + 24 * HOUR;
  const asked = { from, to: Math.min(last + AFTER, from + LONGEST) };
  const time = {
    from: new Date(asked.from).toISOString(),
    to: new Date(asked.to).toISOString(),
  };
  // Its own, as an answer that is late would end what the NOTAMs go by.
  const own = new AbortController();
  const end = () => own.abort(stop.signal.reason);
  stop.signal.addEventListener("abort", end);
  const which = { types: TYPES, maxFt: HIGHEST };
  try {
    return areasIn(
      await Promise.all(
        ways.map((way) =>
          airspacesOf({ area: areaOf(way, NEXT_TO), time }, which, own),
        ),
      ),
      asked,
    );
  } catch (error) {
    stop.signal.throwIfAborted();
    return failureOf(error);
  } finally {
    stop.signal.removeEventListener("abort", end);
    // One of several that failed ends the others.
    own.abort(STOPPED);
  }
}

/**
 * A way, or the place of a single point, as EasyVFR takes it.
 *
 * @param {NotamPoint[]} way
 * @param {number} near how far around it, NM
 */
const areaOf = (way, near) =>
  way.length > 1
    ? { type: "route", waypoints: way, corridorNm: near }
    : { type: "circle", center: way[0], radiusNm: near };

// ---- On the map and in the drawing

/**
 * The NOTAMs whose areas are on the map: not those that don't concern the
 * flight, see groupsOf.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 * @returns {Item[]}
 */
export function notamsOnMap(app, flight, plan) {
  const { drawn } = gotFor(app, flight, plan) ?? { drawn: [] };
  const isVFR = routeOf(flight, plan).rules === "VFR";
  const times = timesOf(app, flight, plan);
  return drawn
    .filter((notam) => !isApart(notam, plan, isVFR))
    .map((notam) => onWay(notam, times));
}

/**
 * The areas of the NOTAMs on the way of a flight, as high as they are: what it
 * is above or below is there, too, as another altitude may be picked.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 * @param {PartialPicks} picks
 * @param {Air | null} air
 * @returns {DrawnSpace[]}
 */
export function notamSpaces(app, flight, plan, picks, air) {
  const picked = picks.route ?? flight.planned.route;
  const has = gotFor(app, flight, plan, picked);
  if (!has || has.areas.length === 0 || !app.planner) {
    return [];
  }
  const isVFR = rulesOf(flight, picks) === "VFR";
  const { spaces } = app.planner.notamSpaces(
    flight,
    ...[picks, air, has.outlines],
  );
  const times = timesOf(app, flight, plan);
  return spaces.flatMap(({ area, ...space }) => {
    // Behind them are the areas.
    if (area >= has.areas.length) {
      return [];
    }
    const { notam } = has.areas[area];
    const { number, limits, outlines } = notam;
    const { look, isThen } = onWay(notam, times);
    const isLook = look !== "" && isThen;
    if (isVFR && notam.isForIFR) {
      return [];
    }
    return {
      ...space,
      kind: "NOTAM",
      name: number,
      floor: limits[0],
      ceiling: limits[1],
      asks: isLook && space.in.length > 0,
      isQuiet: !isLook,
      isAbout: outlines?.isAbout === true,
    };
  });
}

/**
 * The rules of the route picked.
 *
 * @param {Flight} flight
 * @param {PartialPicks} picks
 */
const rulesOf = (flight, { route = flight.planned.route }) =>
  flight.routes.find(({ id }) => id === route)?.rules;

/**
 * The areas on the way of a flight that may be active.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 * @param {PartialPicks} picks
 * @param {Air | null} air
 * @returns {{ areas: OnWay[], isWhole: boolean }} isWhole is false as long as
 *   the ground isn't read that some are above
 */
function areasOnWayOf(app, flight, plan, picks, air) {
  const has = gotFor(app, flight, plan, picks.route ?? flight.planned.route);
  if (!has || has.parts.length === 0 || !app.planner) {
    return { areas: [], isWhole: true };
  }
  const first = has.areas.length;
  const { spaces, lacks } = app.planner.notamSpaces(
    flight,
    ...[picks, air, has.outlines],
  );
  const areas = areasOnWay(
    has.parts,
    spaces
      .filter(({ area }) => area >= first)
      .map((space) => ({ ...space, area: space.area - first })),
    timesOf(app, flight, plan)?.leaves ?? null,
  );
  return { areas, isWhole: lacks.every((area) => area < first) };
}

/**
 * What is known of the areas on the way, whatever altitude the flight is at: it
 * is another one where any choice's marks may be.
 *
 * @param {Parameters<typeof areasOnWayOf>} of
 */
export const activityKey = (...of) =>
  areasOnWayOf(...of).areas.map(({ area, spaces }) => [
    area.id,
    spaces.map(({ state }) => state),
  ]);

/**
 * As of when the areas drawn are active or not, null where that isn't known.
 *
 * @param {Parameters<typeof areasOnWayOf>} of
 */
export function activeAsOf(...of) {
  const [app, flight, plan, picks] = of;
  const has = gotFor(app, flight, plan, picks.route);
  const checked = has?.notams.checked ?? NaN;
  return !Number.isNaN(checked) && areasOnWayOf(...of).areas.length > 0
    ? checked
    : null;
}

/**
 * The airspace on the way of a flight, with which of it is active.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 * @param {PartialPicks} picks
 * @param {Air | null} air
 * @param {Spaces} spaces
 * @returns {DrawnSpaces}
 */
export const activeSpaces = (app, flight, plan, picks, air, spaces) =>
  withActivity(
    spaces,
    areasOnWayOf(app, flight, plan, picks, air).areas,
    rulesOf(flight, picks) === "IFR",
  );

/**
 * Some NOTAMs in full, for the large map.
 *
 * @param {Item[]} items
 * @param {string[]} ids which of them
 * @returns {Child}
 */
export const notamsRead = (items, ids) =>
  h(
    "ul",
    { class: "notams-here" },
    ids.flatMap((id) =>
      items.filter(({ notam }) => notam.id === id).map((one) => notamPart(one)),
    ),
  );

/**
 * What closes the airfields of a flight by its NOTAMs, by the fields of its
 * plan, "" for nothing: none where they aren't here.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 */
export function closuresOf(app, flight, plan) {
  const has = gotFor(app, flight, plan);
  if (!has) {
    return [];
  }
  const isVFR = routeOf(flight, plan).rules === "VFR";
  const times = timesOf(app, flight, plan);
  return closuresIn(
    groupsOf(has.notams.all, plan, isVFR, times),
    plan.fields,
    isVFR,
  );
}

/**
 * The way to the NOTAMs of an airfield, which are open then.
 *
 * @param {string} id the airfield's
 * @param {string} from where it is on the page, for its name
 */
export const toNotams = (id, from) =>
  goes(`${from}-${id}`, "NOTAM", () => {
    const summary = document.querySelector(`[data-do="notams-${id}"]`);
    const group = summary?.closest("details");
    if (group && summary) {
      group.open = true;
      goTo(group, summary);
    }
  });

/**
 * Whose those of a flight are, null where there are none.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 */
export const notamsSource = (app, flight, plan) =>
  gotFor(app, flight, plan)?.notams.source ?? null;

/**
 * Whose they are, where they are drawn.
 *
 * @param {boolean} [isActive] whether what is active is told, too
 */
export const notamsCredit = (isActive = false) => [
  isActive ? "NOTAMs and active areas © " : "NOTAMs © ",
  away("https://notambriefing.com", "EasyVFR · NOTAMbriefing.com"),
];

// ---- What is shown

/** What to say of each failure, and what helps. */
const WORDS = /** @type {Record<NotamCode, string>} */ ({
  offline: "No NOTAMs: this device is offline.",
  late: "NOTAMbriefing.com didn't answer in time.",
  unreachable: "NOTAMbriefing.com can't be reached.",
  "signed-out": "EasyVFR wants you to sign in again.",
  denied: "You weren't signed in",
  large: "This route is too long for NOTAMbriefing.com.",
  licence: "Your EasyVFR account doesn't have these NOTAMs.",
  limit: "NOTAMbriefing.com takes no more requests until",
  busy: "NOTAMbriefing.com can't answer just now. Try again in a minute.",
  answer: "NOTAMbriefing.com didn't send any NOTAMs",
});

/** @param {NotamFailure} failure */
function failurePart({ code, detail, until }) {
  const words = {
    denied: `${WORDS.denied}${inBrackets(detail)}.`,
    answer: `${WORDS.answer}${inBrackets(detail)}.`,
    limit: `${WORDS.limit} ${zuluOfDay(until, Date.now())}.`,
  };
  return h(
    "p",
    { class: "failed", role: "alert" },
    dot(),
    h("span", null, { ...WORDS, ...words }[code]),
  );
}

/** Signs the pilot out, and forgets what came for them. @param {App} app */
function leave(app) {
  asking?.stop.abort(STOPPED);
  asking = null;
  signOut();
  isTodayAlone = false;
  for (const each of [got, tried, failures]) {
    each.clear();
  }
  app.draw();
}

/**
 * Whether those got are today's for a flight of another day, as the pilot's
 * licence has no others.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 */
const areTodays = (app, flight, plan) =>
  isTodayAlone && daysFor(app, flight, plan) !== null;

/** When a flight is, undefined where that says nothing: with today's, as one
 * that is over has, too. */
const timesOf = (
  /** @type {App} */ app,
  /** @type {Flight} */ flight,
  /** @type {Plan} */ plan,
) => {
  const leaves = departureOf(app, flight, plan);
  const lands = landingOf(app, flight, plan);
  const isOver = (lands ?? leaves ?? 0) < Date.now() - HOUR;
  return isOver || areTodays(app, flight, plan) ? undefined : { leaves, lands };
};

/**
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 * @param {{
 *   notams: Notams,
 *   restricted: Got["restricted"],
 *   isToday: boolean,
 *   isWhole: boolean,
 *   areas: Child,
 * }} has isToday is whether they are today's for a flight of another day, as the
 *   pilot's licence has no others, and isWhole whether all areas are placed
 */
function listPart(app, flight, plan, has) {
  const { notams, restricted, isToday, areas } = has;
  const { all, checked, source, link: page } = notams;
  const isWhole =
    has.isWhole &&
    notams.isWhole &&
    (isLacking(restricted) || restricted.isWhole);
  const groups = groupsOf(
    all,
    plan,
    routeOf(flight, plan).rules === "VFR",
    timesOf(app, flight, plan),
  );
  return [
    (isToday || !isWhole) &&
      h(
        "p",
        { class: "failed" },
        dot(),
        h(
          "span",
          null,
          [
            !isWhole &&
              "Some are missing here. Look on NOTAMbriefing.com, too.",
            isToday && "These are today's: other days need EasyVFR Live.",
          ]
            .filter(Boolean)
            .join(" "),
        ),
      ),
    h(
      "div",
      { class: "groups" },
      // Before the NOTAMs on the way, of which some are of them.
      groups.map((group) => [group.id === WAY && areas, groupPart(group)]),
    ),
    h(
      "p",
      { class: "fine" },
      `Within ${NEAR}\u00a0NM of the route`,
      !Number.isNaN(checked) && `, as of ${zulu(checked)}`,
      ". The simulator doesn't know them. ",
      // Theirs are to be named, which the page's foot has in full.
      page
        ? away(page, "All on NOTAMbriefing.com")
        : away(source.url, "NOTAMbriefing.com"),
    ),
  ];
}

/** What the areas are called, and the kinds of them that are told. */
const AREAS = "Restricted and danger areas";
const RESTRICTED = new Set(["P", "R", "Q", "TRA"]);

/**
 * The areas on the way, those active as the flight is there first. Without any
 * there is nothing of them, as nobody can say that there are none. Nor is there
 * where openAIP has none for a pilot whose licence doesn't have their times.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 * @param {PartialPicks} picks
 * @param {Air | null} air
 * @param {Got} has
 * @returns {Child}
 */
function areasGroup(app, flight, plan, picks, air, { restricted }) {
  if (isLacking(restricted)) {
    const spaces = app.planner?.spaces(flight, picks, air).spaces ?? [];
    const why =
      restricted === "coming"
        ? "On their way"
        : restricted !== "licence"
          ? "Not known now: get them again"
          : spaces.some(({ kind }) => RESTRICTED.has(kind)) &&
            "With EasyVFR Live: when they are active";
    return why && h("div", { class: "group none" }, whosePart(AREAS, why));
  }
  const areas = areasToTell(
    areasOnWayOf(app, flight, plan, picks, air).areas,
    plan.flown.heights,
  );
  if (areas.length === 0) {
    return null;
  }
  const looks = areas.filter(({ isLook }) => isLook);
  const [first, ...others] = looks.map(({ area }) => area.code || area.name);
  return folding(
    "areas",
    "group",
    [
      whosePart(
        AREAS,
        first !== undefined && [
          dot(),
          h(
            "span",
            null,
            others.length > 0
              ? `${listed([first, ...others].slice(0, 2))}${others.length > 1 ? ` +${others.length - 1}` : ""}`
              : `${first} ${looks[0].words}`,
          ),
        ],
      ),
      countPart(areas, "area"),
    ],
    h("ul", null, areas.map(areaPart)),
  );
}

/** @param {OnWay} one */
function areaPart({ area, isIn, isLook, words }) {
  const { kind, name, limits, link: page } = area;
  const facts = [
    KIND_WORDS[kind],
    limitWords(limits),
    !isIn && "not at your altitude",
  ].filter(Boolean);
  return h(
    "li",
    null,
    h(
      "p",
      { class: "which" },
      isIn && dot(isLook ? "amber" : "open"),
      h("b", null, page ? away(page, name) : name),
      ` ${words}`,
    ),
    h("p", { class: "when" }, facts.join(" · ")),
  );
}

/** @param {Group} group */
function groupPart(group) {
  const { id, name, items, looks } = group;
  const head = [
    whosePart(
      name,
      looks.length > 0 && [dot(), h("span", null, looks.join(", "))],
    ),
    countPart(items, "NOTAM"),
  ];
  if (items.length === 0) {
    return h("div", { class: "group none" }, head);
  }
  const { first, kinds } = partsOf(group);
  return folding(id, "group", head, [
    first.length > 0 &&
      h(
        "ul",
        null,
        first.map((item) => notamPart(item, id)),
      ),
    kinds.map((kind) =>
      folding(
        `${id}-${kind.id}`,
        "kind",
        [whosePart(kind.name, null, "span"), countPart(kind.items, "NOTAM")],
        h(
          "ul",
          null,
          kind.items.map((item) => notamPart(item, id)),
        ),
      ),
    ),
  ]);
}

/**
 * What the count is of, and why to look at it.
 *
 * @param {string} name
 * @param {Child} looks
 * @param {"b" | "span"} [tag] of the name
 */
const whosePart = (name, looks, tag = "b") =>
  h(
    "span",
    { class: "of-group" },
    h(tag, null, name),
    looks && h("span", { class: "looks" }, looks),
  );

/**
 * @param {unknown[]} items
 * @param {string} name what each is
 */
const countPart = ({ length }, name) =>
  h(
    "span",
    { class: "count" },
    h("span", { "aria-hidden": "true" }, length),
    h("span", { class: "sr" }, counted(length, name)),
  );

/**
 * What a tap opens, which stays so as the page is drawn anew.
 *
 * @param {string} id
 * @param {string} of its class
 * @param {Child} head
 * @param {Child} more
 */
const folding = (id, of, head, more) =>
  h(
    "details",
    {
      class: of,
      open: opened.has(id),
      /** @param {Event} event */
      ontoggle({ target }) {
        const { open } = /** @type {HTMLDetailsElement} */ (target);
        opened[open ? "add" : "delete"](id);
      },
    },
    h("summary", { "data-do": "notams-" + id }, head),
    more,
  );

/**
 * @param {Item} item
 * @param {string} [group] its airfield is told already by that of the group
 */
function notamPart({ notam, look, isThen }, group = "") {
  const { number, places, text, schedule, limits, link: page } = notam;
  const facts = [
    timeWords(notam, Date.now()),
    schedule,
    limitWords(limits),
  ].filter(Boolean);
  return h(
    "li",
    null,
    h(
      "p",
      { class: "which" },
      look && [
        dot(isThen ? "amber" : "open"),
        h("b", null, look),
        !isThen && ", not while you are there",
        " ",
      ],
      places.join() !== group && [nb(places.join(" ")), " "],
      page ? away(page, number) : nb(number),
    ),
    h("p", { class: "text" }, text),
    facts.length > 0 && h("p", { class: "when" }, facts.join(" · ")),
  );
}
