/**
 * The button that adds the forecast wind, and the sheet behind it: when the
 * flight leaves, whose forecast it is, and why none came.
 */

/** @import { Flight, Route, Winds } from "../planner.d.ts" */
/** @import { App } from "./types.d.ts" */
/** @import { WindState } from "./windwords.js" */

import {
  REACH,
  changeDeparture,
  failureOf,
  firstTime,
  forgetFailure,
  getWind,
  isAsking,
  isOld,
  setAside,
  soonest,
  stopWind,
  toStillAir,
  windStatus,
  windsOf,
  windsRequest,
} from "./air.js";
import { h, s } from "./dom.js";
import { settleTaps } from "./frame.js";
import { button, classes, dot } from "./parts.js";
import { flightOf } from "./picks.js";
import { counted, zuluOfDay } from "./text.js";
import { outOfOrder } from "./trip.js";
import {
  ALONG,
  SENT,
  agoWords,
  aheadWords,
  asideWords,
  buttonWords,
  daysOf,
  departureNotes,
  failureWords,
  hereWords,
  ownWords,
  sameHour,
  shortAge,
  startOf,
  staysWords,
  timesOf,
} from "./windwords.js";

/** Where the forecast is from. */
export const OPEN_METEO = "https://open-meteo.com/";

/** What the sheet is called. */
const LABEL = "Departure and wind";

/** How long after the tap that asks a second one is of the same, ms. */
const TWICE = 500;

/** When the last tap was that asked. */
let tapped = -Infinity;

/**
 * The departure picked in the sheet, "now" for the soonest, whose wind has to
 * be asked for: null for the one that is counted.
 */
let wanted = /** @type {number | "now" | null} */ (null);

// ---- The button

/**
 * @param {App} app
 * @param {string} flight Flight.id
 * @returns {WindState}
 */
function stateOf(app, flight) {
  if (isAsking(flight)) {
    return "asking";
  }
  const winds = windsOf(app, flight);
  if (winds) {
    return isOld(winds) ? "old" : "counted";
  }
  const failure = failureOf(flight);
  return failure && failure.code !== "ahead" ? "failed" : "still";
}

/**
 * The one button of the wind.
 *
 * @param {App} app
 * @param {Flight} flight
 */
export function windButton(app, flight) {
  const state = stateOf(app, flight.id);
  const winds = windsOf(app, flight.id);
  const age = winds ? shortAge(winds.got, Date.now()) : "";
  const { words, label } = buttonWords(state, age, app.room.big);
  return h(
    "button",
    {
      type: "button",
      class: classes("wind", state === "counted" && "on"),
      "data-do": "wind",
      "data-wind": state,
      "aria-label": label,
      onclick: () => tap(app, flight),
    },
    h("span", null, gusts(), words),
  );
}

/** Three gusts, the sign of the wind. */
const gusts = () =>
  s(
    "svg",
    { width: 16, height: 12, viewBox: "0 0 16 12", "aria-hidden": "true" },
    s("path", { d: "M1 4.2H9.6A2 2 0 1 0 7.8 1.3" }),
    s("path", { d: "M1 7.4H13A2 2 0 1 1 11.2 10.4" }),
  );

/**
 * @param {App} app
 * @param {Flight} flight
 */
function tap(app, flight) {
  const state = stateOf(app, flight.id);
  if (state === "still") {
    tapped = performance.now();
    void ask(app, flight);
  } else if (performance.now() - tapped < TWICE) {
    // The second of a double click, which is for the button it was.
  } else if (state === "asking") {
    stopWind();
    app.draw();
  } else {
    openWind(app);
  }
}

/**
 * Has the wind added to the flight shown, as a tap on the button does.
 *
 * @param {App} app
 */
export function addWind(app) {
  const flight = flightOf(app.state.list, app.state.flight);
  // The second of a double click is no other wish.
  if (flight && !isAsking(flight.id)) {
    void ask(app, flight);
  }
}

/**
 * Asks for the wind, and says in the sheet why none came, but not where the
 * pilot is at something else: then the button says that there is none.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Parameters<typeof getWind>[2]} [how]
 */
async function ask(app, flight, how) {
  const hasFailed = await getWind(app, flight, how);
  const { page, flight: shown } = app.state;
  const isTyping = document.activeElement?.matches('input[type="text"]');
  if (
    hasFailed &&
    page === "plan" &&
    failureOf(shown) &&
    app.sheetOpen() === "" &&
    !isTyping
  ) {
    openWind(app);
  }
}

// ---- The sheet

/** @param {App} app */
function openWind(app) {
  wanted = null;
  app.sheet(
    LABEL,
    () => panel(app),
    () => {
      forgetFailure();
      app.draw();
      focusButton();
    },
    () => heard(app),
  );
}

/** What is said for another time than the one whose wind is here. */
const NOT_HERE = "The forecast for then isn't here yet.";

/**
 * What a screen reader is told in the sheet, as that covers what the page
 * tells it: which time a wind was counted for, or that it isn't here yet.
 *
 * @param {App} app
 */
function heard(app) {
  const flight = flightOf(app.state.list, app.state.flight);
  if (!flight || isAsking(flight.id) || failureOf(flight.id)) {
    return "";
  }
  const { air } = app.flightState(flight.id);
  if (!air || !isCountedTime(air.departure)) {
    return wanted === null ? "" : NOT_HERE;
  }
  const words = windStatus(flight.id);
  return words && `${words} for ${zuluOfDay(air.departure, Date.now())}`;
}

/**
 * Whether the sheet is about a time a wind is counted for.
 *
 * @param {number} departure
 */
const isCountedTime = (departure) => wanted === null || wanted === departure;

/** The button is another than the one the sheet was opened from. */
function focusButton() {
  const found = document.querySelector('[data-do="wind"]');
  if (found instanceof HTMLElement) {
    found.focus({ preventScroll: true });
  }
}

/**
 * Closes the sheet, as what goes on is to be seen on the page.
 *
 * @param {App} app
 */
function leave(app) {
  settleTaps();
  forgetFailure();
  app.closeSheet();
}

/** @param {App} app */
function panel(app) {
  const flight = flightOf(app.state.list, app.state.flight);
  if (!flight) {
    return null;
  }
  const failure = failureOf(flight.id);
  return failure && failure.code !== "ahead"
    ? failurePanel(app, flight, failure)
    : departurePanel(app, flight);
}

/**
 * Why no wind came.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {NonNullable<ReturnType<typeof failureOf>>} failure
 */
function failurePanel(app, flight, failure) {
  const { text, again } = failureWords(failure);
  const winds = windsOf(app, flight.id);
  return h(
    "div",
    { class: "panel windy" },
    h("h2", null, "No wind came"),
    h(
      "div",
      { class: "failed", role: "alert" },
      h("p", null, dot(), h("span", null, text)),
      h("p", null, staysWords(winds)),
    ),
    again &&
      button(
        "wind-get",
        "Try again",
        () => {
          const { departure } = failure;
          if (winds) {
            settleTaps();
          } else {
            leave(app);
          }
          void ask(app, flight, { departure, isNewest: true });
          focusButton();
        },
        { main: true },
      ),
  );
}

/**
 * When the flight leaves, and the forecast for it.
 *
 * @param {App} app
 * @param {Flight} flight
 */
function departurePanel(app, flight) {
  const now = Date.now();
  const winds = windsOf(app, flight.id);
  const { air } = app.flightState(flight.id);
  const isWanted = !winds || !air || !isCountedTime(air.departure);
  const shown = isWanted ? wantedTime(app, flight, now) : air.departure;
  const isAhead = failureOf(flight.id)?.code === "ahead";
  const notes = isAhead
    ? [aheadWords(tooFar(app, flight) ?? shown, REACH)]
    : [
        ...notesOf(ownRoute(app, flight), shown, now),
        ...(isWanted
          ? [NOT_HERE]
          : [
              ...setAside(app, flight).map((one) => asideWords(one, now)),
              ...outOfOrder(app, flight.id),
            ]),
      ];
  return h(
    "div",
    { class: "panel windy" },
    h("h2", null, LABEL),
    timeSelects(app, flight, shown, now),
    notes.map((text) =>
      h("p", { class: "note" }, dot("open"), h("span", null, text)),
    ),
    winds && !isWanted && sourceWords(winds, now),
    h(
      "div",
      { class: "two" },
      getButton(app, flight, winds, isWanted ? shown : null),
      winds &&
        button("wind-off", "Back to still air", () => {
          leave(app);
          toStillAir(app, flight);
          focusButton();
        }),
    ),
    h(
      "p",
      { class: "fine" },
      "SkyDemon, SimBrief and MSFS have winds of their own, so theirs differ.",
    ),
  );
}

/**
 * The time in the sheet whose wind has to be asked for.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {number} now
 */
function wantedTime(app, flight, now) {
  if (wanted === null) {
    return firstTime(app, flight);
  }
  return wanted === "now" ? soonest(now) : wanted;
}

/**
 * The departure that no forecast reaches yet.
 *
 * @param {App} app
 * @param {Flight} flight
 */
const tooFar = (app, flight) => windsRequest(app, flight).departures[flight.id];

/**
 * The route picked, whose own departure it is.
 *
 * @param {App} app
 * @param {Flight} flight
 */
function ownRoute(app, { id, planned, routes }) {
  const { route = planned.route } = app.flightState(id).picks;
  return routes.find((one) => one.id === route) ?? routes[0];
}

/** @type {(own: Route, shown: number, now: number) => string[]} */
const notesOf = ({ source, offBlocks }, shown, now) =>
  departureNotes(shown, now, {
    planned: offBlocks === null ? "" : ownWords(offBlocks, shown, now),
    isPast: (offBlocks ?? 0) < now,
    isKept: source === "skydemon" && offBlocks !== shown,
  });

/**
 * The day and the time to leave.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {number} shown
 * @param {number} now
 */
function timeSelects(app, flight, shown, now) {
  const [from, to] = [soonest(now), now + REACH];
  const { source, offBlocks } = ownRoute(app, flight);
  const which = { from, to, shown, planned: offBlocks };
  const day = startOf(shown);
  const isBusy = isAsking(flight.id);
  const change = (/** @type {number} */ departure) => {
    wanted = departure === from ? "now" : departure;
    if (changeDeparture(app, flight, departure)) {
      wanted = null;
    }
    app.draw();
  };
  return h(
    "div",
    { class: "when" },
    select("wind-day", source === "simbrief" ? "Off blocks" : "Takeoff", {
      options: daysOf(from, to, shown, now).map((one) => [one.day, one.words]),
      shown: day,
      isBusy,
      pick: (to) => change(sameHour(shown, to, timesOf(to, which))),
    }),
    select("wind-time", `At, ${hereWords(shown, now)} here`, {
      options: timesOf(day, which).map(({ time, words }) => [time, words]),
      shown,
      isBusy,
      pick: change,
    }),
  );
}

/**
 * The button that asks for a forecast, and stops that.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Winds | null} winds what is counted
 * @param {number | null} to the departure picked, null for the one counted
 */
function getButton(app, flight, winds, to) {
  if (isAsking(flight.id)) {
    return button("wind-get", "Getting wind", () => stop(app), {
      small: "Stop",
      label: "Stop getting the wind",
    });
  }
  const get = () => {
    // The sheet may be open for long, and a time in it past by now.
    const departure = to === null ? null : Math.max(to, soonest(Date.now()));
    wanted = departure;
    if (winds) {
      settleTaps();
    } else {
      leave(app);
    }
    void ask(app, flight, { departure, isNewest: true });
    if (!winds) {
      focusButton();
    }
  };
  return button(
    "wind-get",
    to === null ? "Get the newest" : "Get this wind",
    get,
    { main: to !== null || (winds !== null && isOld(winds)) },
  );
}

/** @param {App} app */
function stop(app) {
  settleTaps();
  stopWind();
  app.draw();
}

/**
 * A choice of a time, which the device shows its own way.
 *
 * @param {string} name as button's
 * @param {string} label
 * @param {object} of
 * @param {[number, string][]} of.options
 * @param {number} of.shown
 * @param {boolean} of.isBusy whether nothing can be picked: what is asked
 *   for would close its list as it comes
 * @param {(value: number) => void} of.pick
 */
const select = (name, label, { options, shown, isBusy, pick }) =>
  h(
    "label",
    null,
    h("span", null, label),
    h(
      "select",
      {
        "data-do": name,
        disabled: isBusy,
        onchange: (/** @type {Event} */ { target }) =>
          pick(Number(/** @type {HTMLSelectElement} */ (target).value)),
      },
      options.map(([value, words]) =>
        h("option", { value, selected: value === shown }, words),
      ),
    ),
  );

/**
 * Whose forecast it is, how old, and what was sent for it.
 *
 * @param {Winds} winds
 * @param {number} now
 */
const sourceWords = ({ got, places }, now) =>
  h(
    "p",
    { class: "of" },
    h("b", null, "Forecast of the GFS model"),
    `, got ${agoWords(got, now)} from `,
    away(OPEN_METEO, "Open-Meteo"),
    `. It was sent ${counted(places, "place")} ${SENT} Weather data by Open-Meteo.com, `,
    away("https://creativecommons.org/licenses/by/4.0/", "CC\u00a0BY\u00a04.0"),
    `, counted for your route. ${ALONG}`,
  );

/**
 * A link to another page, which isn't told this one's address.
 *
 * @param {string} href
 * @param {string} text
 */
export const away = (href, text) =>
  h("a", { href, target: "_blank", rel: "noopener noreferrer" }, text);
