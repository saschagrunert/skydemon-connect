/**
 * The NOTAMs of a flight, for the pilot who is signed in with EasyVFR, and
 * never kept, see easyvfr.js. From the sign-in on the page gets those of the
 * flight shown by itself, for its route and days: once in 6 hours at most,
 * never while nobody looks, and never for the example. Before it, it asks for
 * nothing.
 */

/** @import { Flight, NotamPoint, Plan } from "../planner.d.ts" */
/** @import { App } from "./types.d.ts" */
/** @import { Child } from "./dom.js" */
/** @import { Area, NotamCode, NotamFailure } from "./easyvfr.js" */
/** @import { Group, Item, Notams } from "./notamwords.js" */

import { OLD } from "./air.js";
import { h } from "./dom.js";
import {
  briefingOf,
  cameBack,
  failureOf,
  isComingBack,
  isSignedIn,
  signIn,
  signOut,
} from "./easyvfr.js";
import { STOPPED } from "./fetch.js";
import { daysOf, groupsOf, notamsOf, timeWords } from "./notamwords.js";
import { away, button, dot, link, nb } from "./parts.js";
import { departureOf, landingOf, routeOf } from "./picks.js";
import { counted, inBrackets, zulu, zuluOfDay } from "./text.js";

/** How far to each side of the route, and around the alternate, NM. */
const NEAR = 5;

/** How long a flight is shown before it is asked for by itself, ms: not each
 * route or departure that is only passed by. */
const PASSED = 1000;
const HOUR = 60 * 60_000;

/** The NOTAMs got, by keyOf, for as long as the page is open. */
const got = /** @type {Map<string, Notams>} */ (new Map());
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
/** The groups opened, for this visit: whichever flight is shown. */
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
 * @param {Plan} plan
 */
const wayOf = ({ planner }, flight, plan) =>
  planner?.ask("notamWay", {
    flight: flight.id,
    picks: { route: plan.picks.route },
  }) ?? null;

/**
 * What the NOTAMs of a flight are for: where it goes and its days, and the day they
 * are got on, in UTC.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 */
const keyOf = (app, flight, plan) =>
  JSON.stringify([
    wayOf(app, flight, plan),
    (!isTodayAlone && daysFor(app, flight, plan)?.to) || null,
    new Date().toISOString().slice(0, 10),
  ]);

/**
 * The part of the page with them.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 * @returns {Child}
 */
export function notamsPart(app, flight, plan) {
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
  const isToday = isTodayAlone && daysFor(app, flight, plan) !== null;
  const ask = () => void tapped(app, flight, plan);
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
      ? listPart(app, flight, plan, { notams: shown, isToday })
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
  if (isDueNow && wayOf(app, flight, plan)) {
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
  const { code = "", until = 0 } = failures.get(key) ?? {};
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
  const way = wayOf(app, flight, plan);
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
  const areas = [...ways, ...(alternate ? [[alternate]] : [])].map(areaOf);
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
    got.set(mine.key, notamsOf(briefings));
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
 * A way, or the place of a single point, as EasyVFR takes it.
 *
 * @param {NotamPoint[]} way
 */
const areaOf = (way) =>
  way.length > 1
    ? { type: "route", waypoints: way, corridorNm: NEAR }
    : { type: "circle", center: way[0], radiusNm: NEAR };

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
  limit: "You asked NOTAMbriefing.com too often. It takes more from",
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

/** When a flight is, undefined for one that is over: it has today's. */
const timesOf = (
  /** @type {App} */ app,
  /** @type {Flight} */ flight,
  /** @type {Plan} */ plan,
) => {
  const leaves = departureOf(app, flight, plan);
  const lands = landingOf(app, flight, plan);
  const isOver = (lands ?? leaves ?? 0) < Date.now() - HOUR;
  return isOver ? undefined : { leaves, lands };
};

/**
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 * @param {{ notams: Notams, isToday: boolean }} has isToday is whether they are
 *   today's for a flight of another day, as the pilot's licence has no others
 */
function listPart(app, flight, plan, { notams, isToday }) {
  const { all, isWhole, checked, source, link: page } = notams;
  const groups = groupsOf(
    all,
    plan,
    routeOf(flight, plan).rules === "VFR",
    isToday ? undefined : timesOf(app, flight, plan),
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
    h("div", { class: "groups" }, groups.map(groupPart)),
    h(
      "p",
      { class: "fine" },
      `Within ${NEAR}\u00a0NM of the route`,
      !Number.isNaN(checked) && `, as of ${zulu(checked)}`,
      ". The simulator doesn't know them. ",
      page && [away(page, "All on the map"), " "],
      away(source.url, source.text),
    ),
  ];
}

/** @param {Group} group */
function groupPart({ id, name, items, looks }) {
  const head = [
    h("b", null, name),
    looks.length > 0 &&
      h("span", { class: "looks" }, dot(), h("span", null, looks.join(", "))),
    h(
      "span",
      { class: "count" },
      h("span", { "aria-hidden": "true" }, items.length),
      h("span", { class: "sr" }, counted(items.length, "NOTAM")),
    ),
  ];
  if (items.length === 0) {
    return h("div", { class: "group none" }, head);
  }
  return h(
    "details",
    {
      class: "group",
      open: opened.has(id),
      /** @param {Event} event */
      ontoggle({ target }) {
        const { open } = /** @type {HTMLDetailsElement} */ (target);
        opened[open ? "add" : "delete"](id);
      },
    },
    h("summary", { "data-do": "notams-" + id }, head),
    h(
      "ul",
      null,
      items.map((item) => notamPart(item, id)),
    ),
  );
}

/**
 * @param {Item} item
 * @param {string} group its airfield is told already by that of the group
 */
function notamPart({ notam, look, isThen }, group) {
  const { number, places, text, schedule, limits, link: page } = notam;
  const facts = [timeWords(notam, Date.now()), schedule, limits].filter(
    Boolean,
  );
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
