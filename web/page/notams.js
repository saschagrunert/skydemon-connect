/**
 * The NOTAMs of a flight, got at a tap: for the pilot who is signed in with
 * EasyVFR, and never kept, see easyvfr.js. A flight has those of the route and
 * the days it was asked for, and with another one it says that it has none.
 */

/** @import { Flight, NotamPoint, Plan } from "../planner.d.ts" */
/** @import { App } from "./types.d.ts" */
/** @import { Child } from "./dom.js" */
/** @import { Area, NotamCode, NotamFailure } from "./easyvfr.js" */
/** @import { Group, Notam, Notams } from "./notamwords.js" */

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
import {
  daysOf,
  groupsOf,
  lookWords,
  notamsOf,
  timeWords,
} from "./notamwords.js";
import { away, button, dot, link, nb } from "./parts.js";
import { departureOf, landingOf, routeOf } from "./picks.js";
import { counted, inBrackets, zulu, zuluOfDay } from "./text.js";

/** How far to each side of the route, and around the alternate, NM. */
const NEAR = 5;

/**
 * The NOTAMs got for a flight.
 *
 * @typedef {object} Got
 * @property {string} key for what, see keyOf
 * @property {Notams} notams
 * @property {boolean} isToday whether they are today's for a flight of another
 *   day, as the pilot's licence has no others
 */

/** By Flight.id, for as long as the page is open. */
const got = /** @type {Map<string, Got>} */ (new Map());
/** What is asked for now, null for nothing. */
let asking = /** @type {{ flight: string, stop: AbortController } | null} */ (
  null
);
/** Why there are none, by Flight.id. */
const failures = /** @type {Map<string, NotamFailure>} */ (new Map());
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
    daysFor(app, flight, plan)?.to ?? null,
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
  if (came === true) {
    void get(app, flight, plan);
  } else if (came) {
    failures.set(flight.id, came);
  }
  const isBusy = asking?.flight === flight.id || isComingBack(flight.id);
  const has = got.get(flight.id);
  const shown = has && has.key === keyOf(app, flight, plan) ? has : null;
  const failure = failures.get(flight.id);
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
      ? listPart(app, flight, plan, shown)
      : !isBusy && [
          button("notams", "Get NOTAMs", ask, {
            small: isSignedIn() ? null : "with a free EasyVFR account",
          }),
          h(
            "p",
            { class: "fine" },
            "The real ones, by NOTAMbriefing.com, which gets the route.",
          ),
        ],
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
  failures.delete(flight.id);
  try {
    await signIn(flight.id);
  } catch (error) {
    failures.set(flight.id, failureOf(error));
    app.draw();
  }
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
  if (!way || asking?.flight === flight.id) {
    return;
  }
  asking?.stop.abort(STOPPED);
  const mine = { flight: flight.id, stop: new AbortController() };
  asking = mine;
  failures.delete(flight.id);
  const key = keyOf(app, flight, plan);
  const days = daysFor(app, flight, plan);
  const { ways, alternate } = way;
  const areas = [...ways, ...(alternate ? [[alternate]] : [])].map(areaOf);
  const all = (/** @type {Omit<Area, "area">} */ when) =>
    Promise.all(areas.map((area) => briefingOf({ area, ...when }, mine.stop)));
  // After this turn, as it may be one that draws the page.
  await Promise.resolve();
  app.drawLate();
  try {
    let isToday = false;
    const time = days && {
      from: new Date(days.from).toISOString(),
      to: new Date(days.to).toISOString(),
    };
    const briefings = await all(time ? { time } : {}).catch((error) => {
      if (!time || failureOf(error).code !== "licence") {
        throw error;
      }
      isToday = true;
      return all({});
    });
    mine.stop.signal.throwIfAborted();
    got.set(flight.id, { key, notams: notamsOf(briefings), isToday });
  } catch (error) {
    if (asking === mine) {
      failures.set(flight.id, failureOf(error));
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

/**
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 * @param {Got} has
 */
function listPart(app, flight, plan, { notams, isToday }) {
  const { all, isWhole, checked, source, link: page } = notams;
  const isVFR = routeOf(flight, plan).rules === "VFR";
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
    h("div", { class: "groups" }, groupsOf(all, plan, isVFR).map(groupPart)),
    h(
      "p",
      { class: "fine" },
      `Within ${NEAR}\u00a0NM of the route`,
      !Number.isNaN(checked) && `, as of ${zulu(checked)}`,
      ". The simulator doesn't know them. ",
      page && [away(page, "All on the map"), " "],
      away(source.url, source.text),
    ),
    link("notams-out", "Sign out of EasyVFR", () => {
      asking?.stop.abort(STOPPED);
      asking = null;
      signOut();
      got.clear();
      failures.clear();
      app.draw();
    }),
  ];
}

/** @param {Group} group */
function groupPart({ id, name, notams, looks }) {
  const head = [
    h("b", null, name),
    looks.length > 0 &&
      h("span", { class: "looks" }, dot(), h("span", null, looks.join(", "))),
    h(
      "span",
      { class: "count" },
      h("span", { "aria-hidden": "true" }, notams.length),
      h("span", { class: "sr" }, counted(notams.length, "NOTAM")),
    ),
  ];
  if (notams.length === 0) {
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
      notams.map((notam) => notamPart(notam, id)),
    ),
  );
}

/**
 * @param {Notam} notam
 * @param {string} group its airfield is told already by that of the group
 */
function notamPart(notam, group) {
  const { number, places, text, schedule, limits, link: page } = notam;
  const look = lookWords(notam);
  const facts = [timeWords(notam, Date.now()), schedule, limits].filter(
    Boolean,
  );
  return h(
    "li",
    null,
    h(
      "p",
      { class: "which" },
      look && [dot(), h("b", null, look), " "],
      places.join() !== group && [nb(places.join(" ")), " "],
      page ? away(page, number) : nb(number),
    ),
    h("p", { class: "text" }, text),
    facts.length > 0 && h("p", { class: "when" }, facts.join(" · ")),
  );
}
