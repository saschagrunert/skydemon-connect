/**
 * The sheet a flight leaves the page by, but to SimBrief and SkyDemon: as a
 * link to this page, which holds all of it and of its trip, or its route alone,
 * as a flight plan for VATSIM or any other network, and as a route for
 * Navigraph Charts.
 */

/**
 * @import {
 *   Flight,
 *   FlightPlan,
 *   PartialPicks,
 *   Plan,
 *   Problem,
 *   SentFlight,
 *   Trip,
 * } from "../planner.d.ts"
 */
/** @import { App } from "./types.d.ts" */
/** @import { Child } from "./dom.js" */

import { toClipboard } from "./copy.js";
import { h, s } from "./dom.js";
import { shownOf } from "./lengthform.js";
import { titleOf } from "./lastwords.js";
import { endsOf, linkOf, routeLinkOf } from "./link.js";
import { away, button, dot, nb, tick } from "./parts.js";
import { flightOf, picksOf, tripOf } from "./picks.js";
import { CallError } from "./planner.js";
import { qrOf } from "./qr.js";
import { clock, counted, listed, weight, zulu, zuluOfDay } from "./text.js";

const LABEL = "Send or file";

/** What can be copied in the sheet. */
/** @typedef {"link" | "route" | "plan"} Copied */

/** What was done in the sheet since it was opened. */
let did = nothing();

function nothing() {
  return {
    /** When each was copied last. */
    copied: /** @type {Partial<Record<Copied, number>>} */ ({}),
    /** What was done last, for a screen reader. */
    said: "",
    /** Whether the browser refused to copy. */
    isRefused: false,
    /** Whether Charts' app, which a tap is to open, didn't come. */
    isAppless: false,
  };
}

/**
 * The button that opens the sheet, for the flight shown.
 *
 * @param {App} app
 */
export const sendButton = (app) =>
  button(
    "send",
    LABEL,
    () => {
      did = nothing();
      app.sheet(
        LABEL,
        () => panel(app),
        focusButton,
        () => did.said,
      );
    },
    { class: "quiet", small: "link, VATSIM, Navigraph Charts" },
  );

/** The button is another than the one the sheet was opened from. */
function focusButton() {
  const found = document.querySelector('[data-do="send"]');
  if (found instanceof HTMLElement) {
    found.focus({ preventScroll: true });
  }
}

/**
 * @param {App} app
 * @returns {Child}
 */
function panel(app) {
  const shown = shownOf(app);
  return (
    shown &&
    h(
      "div",
      { class: "panel sending" },
      h("h2", null, LABEL),
      linkPart(app, shown.flight, shown.plan),
      shortPart(app, shown.flight, shown.plan),
      planPart(app, shown.flight, shown.plan),
      routePart(app, shown.flight, shown.plan),
      did.isRefused &&
        h(
          "p",
          { class: "fine look" },
          dot(),
          "Not copied: your browser didn't allow it.",
        ),
    )
  );
}

/**
 * What a call of the Go part answers, or the problem it has that a pilot can
 * be told of.
 *
 * @template T
 * @param {() => T} call
 * @param {Problem["code"]} code of that
 * @returns {T | null}
 */
function answerOr(call, code) {
  try {
    return call();
  } catch (error) {
    if (error instanceof CallError && error.problem.code === code) {
      return null;
    }
    throw error;
  }
}

/**
 * Copies a text, in a tap, and shows that.
 *
 * @param {App} app
 * @param {Copied} what
 * @param {string} text
 * @param {string} said
 */
async function copy(app, what, text, said) {
  const isDone = await toClipboard(text);
  did.isRefused = !isDone;
  did.said = isDone ? said : "Not copied";
  if (isDone) {
    did.copied[what] = Date.now();
  }
  app.draw();
}

/**
 * What a button that copies is called: once it did, when that was.
 *
 * @param {Copied} what
 * @param {string} before
 * @param {string} after
 * @returns {Child}
 */
function copyWords(what, before, after) {
  const at = did.copied[what];
  return at === undefined
    ? before
    : [tick(), `${after} `, h("b", null, zulu(at))];
}

// ---- As a link

/** The most characters of a link: Safari on an iPhone cuts one pasted there. */
const LONGEST = 8192;

/**
 * A flight, or all of its trip, as a link, null where it can't be one.
 *
 * @param {App} app
 * @param {string} flight Flight.id
 * @param {Trip | null} trip
 * @param {Record<string, PartialPicks>} picks by Flight.id
 */
function linkTo({ planner }, flight, trip, picks) {
  const made = answerOr(
    () => planner?.make("send", { flight, trip: trip?.id ?? "", picks }),
    "changed",
  );
  return made ? { sent: made.answer, url: linkOf(made.bytes) } : null;
}

/**
 * The flight as a link, with the others of its trip where they fit in, below
 * who and what is in it: anybody who has it sees that.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 */
function linkPart(app, flight, plan) {
  const { list } = app.state;
  const trip = tripOf(list, flight.id);
  const ids = trip?.flights ?? [flight.id];
  const picks = Object.fromEntries(
    ids.map((id) => [id, app.flightState(id).picks]),
  );
  picks[flight.id] = picksOf(plan);
  const all = trip && linkTo(app, flight.id, trip, picks);
  const isAll = all !== null && all.url.length <= LONGEST;
  const made = isAll ? all : linkTo(app, flight.id, null, picks);
  if (!made) {
    return h(
      "p",
      { class: "fine look" },
      dot(),
      "This flight can't be sent as a link.",
    );
  }
  const { sent, url } = made;
  const title = isAll
    ? titleOf({
        flights: ids
          .flatMap((id) => flightOf(list, id) ?? [])
          .map(({ title, from, to }) => ({ title, from: from.id, to: to.id })),
      })
    : flight.title;
  const small = isAll ? counted(sent.flights, "flight") : "";
  const { touch } = app.room;
  const canShare = touch && "share" in navigator;
  return h(
    "section",
    null,
    seenPart(sent),
    trip &&
      !isAll &&
      h(
        "p",
        { class: "fine look" },
        dot(),
        `Only ${flight.title}: the ${ids.length} flights can't go in one link.`,
      ),
    canShare &&
      button(
        "share-link",
        "Send as a link",
        () => void share(app, "link", title, url),
        { main: true, small },
      ),
    button(
      "copy-link",
      copyWords("link", "Copy the link", "Link copied"),
      () => void copy(app, "link", url, "Link copied"),
      { main: !canShare, small: canShare ? "" : small },
    ),
    !sent.wholeAircraft &&
      h("p", { class: "fine" }, "It goes without the aircraft's figures."),
  );
}

/**
 * Hands the link to the device's share sheet, which says itself what comes
 * of it, but where there is none: then the link is copied.
 *
 * @param {App} app
 * @param {"link" | "route"} what
 * @param {string} title
 * @param {string} url
 */
async function share(app, what, title, url) {
  try {
    await navigator.share({ title, url });
  } catch (error) {
    // Closed by the pilot, or already open.
    const { name } = error instanceof Error ? error : new Error();
    if (name !== "AbortError" && name !== "InvalidStateError") {
      await copy(app, what, url, "Link copied");
    }
  }
}

/**
 * The route alone as a link, short enough for a QR code: on a PC that is there,
 * too, for the phone. Whoever opens it has it in an aircraft of their own.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 */
function shortPart(app, flight, plan) {
  const { text } = app.planner?.ask("shortRoute", {
    flight: flight.id,
    picks: picksOf(plan),
  }) ?? { text: "" };
  if (!text) {
    return null;
  }
  const url = routeLinkOf(text);
  // Not the flight's title, which may be what the pilot called its file.
  const title = endsOf(text);
  const { touch } = app.room;
  const small = "no people, no aircraft";
  return h(
    "section",
    null,
    headingOf(app, flight, "Route only"),
    touch && "share" in navigator
      ? button(
          "share-route",
          "Send the route",
          () => void share(app, "route", title, url),
          { small },
        )
      : button(
          "copy-route",
          copyWords("route", "Copy the route link", "Route link copied"),
          () => void copy(app, "route", url, "Route link copied"),
          { small },
        ),
    !touch && codeOf(url),
  );
}

/** How many modules of light a QR code has around it. */
const QUIET = 4;

/**
 * A link as a QR code, null where it is too long for one.
 *
 * @param {string} url
 */
function codeOf(url) {
  const rows = qrOf(url);
  if (!rows) {
    return null;
  }
  const side = rows.length + 2 * QUIET;
  // A bar for each dark run of a row.
  const bars = rows.flatMap((row, y) =>
    [
      ...row
        .map((dark) => (dark ? "1" : "0"))
        .join("")
        .matchAll(/1+/g),
    ].map(
      ({ 0: run, index }) =>
        `M${index + QUIET} ${y + QUIET}h${run.length}v1h-${run.length}z`,
    ),
  );
  return h(
    "p",
    { class: "code" },
    s(
      "svg",
      {
        viewBox: `0 0 ${side} ${side}`,
        role: "img",
        "aria-label": "QR code of the route link",
      },
      s("path", { d: bars.join("") }),
    ),
    h("span", null, "Or scan it with your phone"),
  );
}

/**
 * Who and what the link shows whoever has it, null for a SimBrief plan without
 * an aircraft, whose link has the route alone.
 *
 * @param {SentFlight} sent
 */
function seenPart({ flights, aboard, registrations }) {
  if (aboard.length === 0 && registrations.length === 0) {
    return null;
  }
  const what =
    flights === 1
      ? "the flight"
      : flights === 2
        ? "both flights"
        : `all ${flights} flights`;
  return h(
    "div",
    { class: "seen" },
    h(
      "p",
      null,
      dot(),
      h("span", null, `Whoever has the link sees ${what}, with:`),
    ),
    h(
      "ul",
      null,
      registrations.map((name) => h("li", null, nb(name))),
      aboard.map(({ name, kg }) =>
        h("li", null, h("bdi", null, name), " ", h("b", null, weight(kg))),
      ),
    ),
  );
}

/**
 * The heading of a part with the flight shown alone: above it may be all of a
 * trip.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {string} what
 */
const headingOf = (app, flight, what) =>
  h(
    "h3",
    null,
    tripOf(app.state.list, flight.id)
      ? [`${what} of `, nb(flight.title)]
      : what,
  );

// ---- As a flight plan

/**
 * The flight plan: VATSIM's form filled in, and the ICAO message.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 */
function planPart(app, flight, plan) {
  const ask = () =>
    answerOr(
      () =>
        app.planner?.ask("flightPlan", {
          flight: flight.id,
          picks: picksOf(plan),
          air: app.flightState(flight.id).air,
          now: Date.now(),
        }) ?? null,
      "no-callsign",
    );
  const made = ask();
  const heading = headingOf(app, flight, "Flight plan");
  if (!made) {
    return h(
      "section",
      null,
      heading,
      h(
        "p",
        { class: "fine look" },
        dot(),
        "It needs the aircraft's registration, of at most 7 letters and digits.",
      ),
    );
  }
  return h(
    "section",
    null,
    heading,
    made.vatsim === null
      ? h(
          "p",
          { class: "fine look" },
          dot(),
          "This route is too long for VATSIM's form.",
        )
      : button(
          "vatsim",
          "File on VATSIM",
          // The time to leave is asked anew, as in SimBrief's link.
          ({ currentTarget }) => {
            const now = ask()?.vatsim;
            if (now && currentTarget instanceof Element) {
              currentTarget.setAttribute("href", now);
            }
          },
          { href: made.vatsim, small: leavesWords(made) },
        ),
    button(
      "copy-plan",
      copyWords("plan", "Copy the ICAO flight plan", "Flight plan copied"),
      () => {
        const { message } = ask() ?? made;
        void copy(app, "plan", message, "Flight plan copied");
      },
      { small: typeWords(made) || "for IVAO and others" },
    ),
    notesOf(made, plan).map((text) => h("p", { class: "fine" }, text)),
  );
}

/** @param {FlightPlan} made */
const leavesWords = ({ departure, withoutAlternate }) =>
  `leaves ${zuluOfDay(departure, Date.now())}` +
  (withoutAlternate ? ", fill in the alternate" : "");

/**
 * What the pilot types in beside a message that was copied, as that has no
 * place for it: "" before.
 *
 * @param {FlightPlan} made
 */
function typeWords({ enduranceMin, aboard }) {
  const values = [
    enduranceMin !== null && `endurance ${clock(enduranceMin, true)}`,
    aboard !== null && `${aboard} aboard`,
  ].filter((value) => value !== false);
  return did.copied.plan === undefined || values.length === 0
    ? ""
    : `type in ${listed(values)}`;
}

/**
 * What the flight plan lacks.
 *
 * @param {FlightPlan} made
 * @param {Plan} plan
 */
const notesOf = ({ missing }, { procedures }) => [
  ...(missing.length > 0 ? [`Not known: ${listed(missing)}.`] : []),
  ...(procedures.length > 0
    ? ["Without airways, SID and STAR: SimBrief's own prefile has these."]
    : []),
];

// ---- As a route

const CHARTS = "Open in Navigraph Charts";

/** How long a device gets to open an app, and how late a timer may be. */
const APP_MS = 2000;
const LATE_MS = 5000;

/**
 * Sees whether Charts' app opens, as a page can't ask if there is one: then the
 * page is out of sight, or its timer late, as the device had stopped it. Else
 * the sheet gets the way without the app. It may come while the browser still
 * asks whether to open the app, and goes as that opens.
 *
 * @param {App} app
 */
function waitForApp(app) {
  const mine = did;
  const since = performance.now();
  /** @param {boolean} isAppless */
  const show = (isAppless) => {
    // The sheet may be closed by now, or opened anew.
    if (mine === did && did.isAppless !== isAppless) {
      did.isAppless = isAppless;
      did.said = isAppless ? "Not opened" : "";
      app.draw();
    }
  };
  const timer = setTimeout(() => {
    if (!document.hidden && performance.now() - since < APP_MS + LATE_MS) {
      show(true);
    }
  }, APP_MS);
  document.addEventListener(
    "visibilitychange",
    () => {
      clearTimeout(timer);
      show(false);
    },
    { once: true },
  );
}

/**
 * The route for Navigraph Charts, which a flight without a registration has
 * too.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 */
function routePart(app, flight, plan) {
  const made = app.planner?.ask("chartsRoute", {
    flight: flight.id,
    picks: picksOf(plan),
  });
  return (
    made &&
    h(
      "section",
      null,
      headingOf(app, flight, "Route"),
      app.room.touch
        ? button("charts", CHARTS, () => waitForApp(app), {
            href: made.app,
            small: "its app",
          })
        : button("charts", CHARTS, () => {}, {
            href: made.url,
            small: "in the browser",
          }),
      did.isAppless &&
        h(
          "p",
          { class: "fine" },
          "Not opened? ",
          away(made.url, "Open it in the browser"),
        ),
      !made.coded &&
        h(
          "p",
          { class: "fine look" },
          dot(),
          "Charts may not take it, as an end has no code.",
        ),
      plan.procedures.length > 0 &&
        h(
          "p",
          { class: "fine" },
          "Without airways, SID and STAR: Charts' own SimBrief import has these.",
        ),
    )
  );
}
