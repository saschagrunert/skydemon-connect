/**
 * The sheet a flight leaves the page by, but to SimBrief and SkyDemon: as a
 * link to this page, which holds all of it, and as a flight plan for VATSIM
 * or any other network.
 */

/**
 * @import {
 *   Flight,
 *   FlightPlan,
 *   Plan,
 *   Problem,
 *   SentFlight,
 * } from "../planner.d.ts"
 */
/** @import { App } from "./types.d.ts" */
/** @import { Child } from "./dom.js" */

import { toClipboard } from "./copy.js";
import { h } from "./dom.js";
import { shownOf } from "./lengthform.js";
import { linkOf } from "./link.js";
import { button, dot, nb, tick } from "./parts.js";
import { picksOf } from "./picks.js";
import { CallError } from "./planner.js";
import { clock, listed, weight, zulu, zuluOfDay } from "./text.js";

const LABEL = "Send or file";

/** What can be copied in the sheet. */
/** @typedef {"link" | "plan"} Copied */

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
    { class: "quiet", small: "as a link, on VATSIM" },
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
      planPart(app, shown.flight, shown.plan),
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

/**
 * The flight as a link, below who and what is in it: anybody who has it sees
 * that.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 */
function linkPart(app, flight, plan) {
  const made = answerOr(
    () =>
      app.planner?.make("send", {
        flight: flight.id,
        picks: picksOf(plan),
        fields: null,
        goingOnKg: null,
        air: null,
        now: Date.now(),
      }),
    "changed",
  );
  if (!made) {
    return h(
      "p",
      { class: "fine look" },
      dot(),
      "This flight can't be sent as a link.",
    );
  }
  const url = linkOf(made.bytes);
  const { touch } = app.room;
  const canShare = touch && "share" in navigator;
  return h(
    "section",
    null,
    seenPart(made.answer),
    canShare &&
      button(
        "share-link",
        "Send as a link",
        () => void share(app, flight.title, url),
        { main: true },
      ),
    button(
      "copy-link",
      copyWords("link", "Copy the link", "Link copied"),
      () => void copy(app, "link", url, "Link copied"),
      { main: !canShare },
    ),
    !made.answer.wholeAircraft &&
      h("p", { class: "fine" }, "It goes without the aircraft's figures."),
  );
}

/**
 * Hands the link to the device's share sheet, which says itself what comes
 * of it, but where there is none: then the link is copied.
 *
 * @param {App} app
 * @param {string} title
 * @param {string} url
 */
async function share(app, title, url) {
  try {
    await navigator.share({ title, url });
  } catch (error) {
    // Closed by the pilot, or already open.
    const { name } = error instanceof Error ? error : new Error();
    if (name !== "AbortError" && name !== "InvalidStateError") {
      await copy(app, "link", url, "Link copied");
    }
  }
}

/**
 * Who and what the link shows whoever has it, null for a SimBrief plan without
 * an aircraft, whose link has the route alone.
 *
 * @param {SentFlight} sent
 */
function seenPart({ aboard, registration }) {
  if (aboard.length === 0 && registration === "") {
    return null;
  }
  return h(
    "div",
    { class: "seen" },
    h(
      "p",
      null,
      dot(),
      h("span", null, "Whoever has the link sees the flight, with:"),
    ),
    h(
      "ul",
      null,
      registration && h("li", null, nb(registration)),
      aboard.map(({ name, kg }) =>
        h("li", null, h("bdi", null, name), " ", h("b", null, weight(kg))),
      ),
    ),
  );
}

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
  if (!made) {
    return h(
      "section",
      null,
      h("h3", null, "Flight plan"),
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
    h("h3", null, "Flight plan"),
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
