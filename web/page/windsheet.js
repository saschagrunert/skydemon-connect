/**
 * The button that adds the forecast, what that has, beside it, and the sheet
 * behind it: when the flight leaves, whose forecast it is, why none came, and
 * whether each flight gets its own by itself.
 */

/** @import { Flight, Plan, Route, Winds } from "../planner.d.ts" */
/** @import { Child } from "./dom.js" */
/** @import { App } from "./types.d.ts" */
/** @import { WindState } from "./windwords.js" */

import {
  REACH,
  changeDeparture,
  failureOf,
  firstTime,
  forgetFailure,
  getWind,
  giveUp,
  hasJustBegun,
  isAsking,
  isOld,
  onItsWay,
  setAside,
  soonest,
  toStillAir,
  windStatus,
  windsOf,
  windsRequest,
} from "./air.js";
import { isAlways, isUnkept, setAlways } from "./always.js";
import { addFor, isComing } from "./byitself.js";
import { h, s } from "./dom.js";
import { settleTaps } from "./frame.js";
import { away, button, classes, dot, link } from "./parts.js";
import { flightOf, planOf } from "./picks.js";
import { askedWords, hasReports } from "./reportwords.js";
import { zuluOfDay } from "./text.js";
import { outOfOrder } from "./trip.js";
import {
  agoWords,
  aheadBrief,
  aheadWords,
  asideWords,
  buttonWords,
  daysOf,
  departureNotes,
  failureWords,
  hereWords,
  modelRows,
  ownWords,
  sameHour,
  sentWords,
  shortAge,
  skyParts,
  startOf,
  staysWords,
  timesOf,
} from "./windwords.js";

/** Where the forecast is from. */
export const OPEN_METEO = "https://open-meteo.com/";
/** The licence of its data, and of others'. */
export const CC_BY = "https://creativecommons.org/licenses/by/4.0/";

/** What the sheet is called. */
const LABEL = "Departure and forecast";

/** How long after the tap that asks a second one is of the same, ms. */
const TWICE = 500;

/** What the buttons beside the time move it by, and what it is then on, ms. */
const STEP = 5 * 60_000;

/** When the last tap was that asked. */
let tapped = -Infinity;

/**
 * The departure picked in the sheet, "now" for the soonest, whose wind has to
 * be asked for: null for the one that is counted.
 */
let wanted = /** @type {number | "now" | null} */ (null);

/** Which of the page's buttons opened the sheet, and has the focus after it. */
let opener = "wind";

// ---- The button, and what stands beside it

/**
 * @param {App} app
 * @param {string} flight Flight.id
 * @returns {WindState}
 */
function stateOf(app, flight) {
  if (isComing(flight)) {
    return "asking";
  }
  const winds = windsOf(app, flight);
  if (winds) {
    return isOld(winds) ? "old" : "counted";
  }
  const failure = failureOf(flight);
  if (!failure) {
    return "still";
  }
  return failure.code === "ahead" ? "ahead" : "failed";
}

/**
 * The one button of the forecast, and what there is to say of it in a line,
 * which is always there: the page below stays where it is as one comes.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 */
export function windPart(app, flight, plan) {
  const state = stateOf(app, flight.id);
  const winds = windsOf(app, flight.id);
  const { words, label } = buttonWords(
    state,
    winds ? shortAge(winds.got, Date.now()) : "",
  );
  return h(
    "div",
    { class: "outlook" },
    h(
      "button",
      {
        type: "button",
        class: classes("wind", state === "counted" && "on"),
        "data-do": "wind",
        "data-wind": state,
        "aria-label": label,
        onclick: () => tap(app, flight),
      },
      h("span", null, sign(), words),
    ),
    winds ? skyLine(plan) : withoutLine(app, flight, state),
    againLink(app, flight),
  );
}

/** The sun behind a cloud, the sign of a forecast. */
const sign = () =>
  s(
    "svg",
    { width: 18, height: 14, viewBox: "0 0 18 14", "aria-hidden": "true" },
    s("path", {
      d: "M5.6 12.8a2.7 2.7 0 0 1-.2-5.4 4 4 0 0 1 7.7-.5 3 3 0 0 1 .5 5.9Z",
    }),
    s("path", {
      d: "M10.1 3.4a2.9 2.9 0 0 1 5.2 2.5M12.6.7v-.1M16.7 2.4l.1-.1M9 1.8l-.1-.1",
    }),
  );

/**
 * Words that a line without room for all has not.
 *
 * @param {string} words
 */
const more = (words) => h("span", { class: "wordy" }, words);

/**
 * What the forecast has, in few words, and in fewer where a line has no room,
 * see fitSky.
 *
 * @param {Plan} plan
 */
const skyLine = (plan) =>
  h(
    "p",
    { class: "sky" },
    skyParts(plan).map(({ of, before, words, behind }, i) =>
      h(
        "span",
        { class: `in-${of}` },
        i > 0 && ", ",
        before && more(before),
        words,
        behind && more(behind),
      ),
    ),
  );

/**
 * What to say in still air: why, and before the first tap that it has later
 * flights get theirs, too.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {WindState} state
 * @returns {Child}
 */
function withoutLine(app, flight, state) {
  const line = (/** @type {Child[]} */ ...words) =>
    h("p", { class: "sky" }, words);
  const failure = failureOf(flight.id);
  if (state === "asking") {
    return line("Still air until it is here");
  }
  if (failure?.code === "ahead") {
    return line(aheadBrief(tooFar(app, flight) ?? Date.now()));
  }
  if (failure) {
    const [who, what] = failureWords(failure).brief;
    return line(h("span", { class: "in-why" }, who && more(who), what));
  }
  const flights = h("span", { class: "in-all" }, " flights");
  return isAlways() === null && !app.state.example
    ? line(more("Still air. "), "Once added, all", flights, " get it")
    : line("Still air");
}

/**
 * Asks again after none came, also for one that is counted: the button says
 * how old that is.
 *
 * @param {App} app
 * @param {Flight} flight
 */
function againLink(app, flight) {
  const failure = failureOf(flight.id);
  if (!failure || failure.code === "ahead" || !failureWords(failure).again) {
    return null;
  }
  const { departure } = failure;
  return link("wind-again", "Try again", () => {
    void ask(app, flight, { departure, isNewest: true });
  });
}

/** In which order a line without room for all has less. */
const FEWER = ["fewer", "fewest", "barest"];

/**
 * Has what stands beside the button fit in its line: first without the words
 * it can be told without, then without the pressure, then the temperature, or
 * why there is none, which the sheet has. With a large text it takes the lines
 * it needs.
 *
 * @param {HTMLElement} head
 */
export function fitSky(head) {
  const line = head.querySelector(".sky");
  const all = line?.parentElement;
  if (!line || !all) {
    return;
  }
  const isCut = () =>
    [line, all].some((one) => one.scrollWidth > one.clientWidth);
  line.classList.remove(...FEWER, "wraps");
  for (const fewer of FEWER) {
    if (!isCut()) {
      return;
    }
    line.classList.add(fewer);
  }
  line.classList.toggle("wraps", isCut());
}

/**
 * @param {App} app
 * @param {Flight} flight
 */
function tap(app, flight) {
  const state = stateOf(app, flight.id);
  if (state === "still") {
    tapped = performance.now();
    void ask(app, flight);
  } else if (performance.now() - tapped < TWICE || hasJustBegun()) {
    // The second of a double click, or a tap to add what the page began to add
    // by itself just then: it is for the button it was.
  } else if (state === "asking") {
    giveUp(app, flight);
    app.draw();
  } else {
    openWind(app);
  }
}

/**
 * Has the forecast added to the flight shown, as a tap on the button does.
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
 * Asks for the forecast. Why none came the page says beside the button, or the
 * sheet where that is open: it opens by itself only to have another day
 * picked, where none reaches the departure, but not where the pilot is at
 * something else.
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
    failureOf(shown)?.code === "ahead" &&
    app.sheetOpen() === "" &&
    !isTyping
  ) {
    openWind(app);
  }
}

// ---- The sheet

/**
 * Opens it from the time the flight leaves at: for another one, so that it
 * doesn't begin with why no forecast came.
 *
 * @param {App} app
 */
export function openDeparture(app) {
  forgetFailure(app, app.state.flight);
  openWind(app, "leaves");
}

/**
 * @param {App} app
 * @param {string} [from] the button's name
 */
function openWind(app, from = "wind") {
  wanted = null;
  opener = from;
  app.sheet(
    LABEL,
    () => panel(app),
    () => {
      forgetFailure(app, app.state.flight);
      app.draw();
      focusButton();
    },
    () => heard(app),
  );
}

/** What is said for another time than the one whose forecast is here. */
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
  return (
    words &&
    [
      `${words} for ${zuluOfDay(air.departure, Date.now())}`,
      ...daylightOf(app, flight),
    ].join(". ")
  );
}

/**
 * Whether the sheet is about a time a wind is counted for.
 *
 * @param {number} departure
 */
const isCountedTime = (departure) => wanted === null || wanted === departure;

/** The button is another than the one the sheet was opened from. */
function focusButton() {
  const found =
    document.querySelector(`[data-do="${opener}"]`) ??
    document.querySelector('[data-do="wind"]');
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
  forgetFailure(app, app.state.flight);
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
 * Why no forecast came.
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
    h("h2", null, "No forecast came"),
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
    alwaysPart(app),
  );
}

/**
 * What the plan says of a takeoff or a landing in the dark, as here is where
 * its time is picked.
 *
 * @param {App} app
 * @param {Flight} flight
 */
const daylightOf = (app, flight) =>
  planOf(app, flight, null)
    .notes.filter(({ code }) => code === "daylight")
    .map(({ text }) => text);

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
              ...daylightOf(app, flight),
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
    winds && !isWanted && sourceWords(winds, planOf(app, flight, null), now),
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
    alwaysPart(app),
    h(
      "p",
      { class: "fine" },
      "SkyDemon, SimBrief and MSFS have winds of their own, so theirs differ.",
    ),
  );
}

/**
 * The switch that has each flight get its forecast by itself. The example
 * has none, as it never does.
 *
 * @param {App} app
 */
const alwaysPart = (app) =>
  !app.state.example &&
  h(
    "label",
    { class: "always" },
    h(
      "span",
      null,
      h("b", null, "Always add the forecast"),
      h(
        "small",
        null,
        "Every flight you open gets it by itself, with METAR and TAF, and a newer one when you come back after 6\u00a0hours. Off, it comes only when you tap.",
        isUnkept() &&
          " This browser keeps that only until you close or reload the page.",
      ),
    ),
    h("input", {
      type: "checkbox",
      role: "switch",
      "data-do": "wind-always",
      "aria-label": "Always add the forecast",
      checked: isAlways() === true,
      /** @param {Event} event */
      onchange: ({ target }) => {
        setAlways(/** @type {HTMLInputElement} */ (target).checked);
        app.draw();
      },
    }),
  );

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
 * The day and the time to leave, and a little earlier or later.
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
  const earlier = Math.ceil(shown / STEP - 1) * STEP;
  const later = Math.max(from, Math.floor(shown / STEP + 1) * STEP);
  const isBusy = onItsWay()?.byItself === false && isAsking(flight.id);
  const change = (/** @type {number} */ departure) => {
    wanted = departure === from ? "now" : departure;
    if (changeDeparture(app, flight, departure)) {
      wanted = null;
    } else if (addFor(app, flight, departure)) {
      // As it is asked for: the soonest is a later one by the time it comes.
      wanted = departure;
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
    h(
      "div",
      { class: "stepped" },
      stepButton("earlier", earlier >= from && earlier, isBusy, change),
      select("wind-time", `At, ${hereWords(shown, now)} here`, {
        options: timesOf(day, which).map(({ time, words }) => [time, words]),
        shown,
        isBusy,
        pick: change,
      }),
      stepButton("later", later < to && later, isBusy, change),
    ),
  );
}

/**
 * A button beside the time.
 *
 * @param {"earlier" | "later"} way
 * @param {number | false} time where it leads, false for nowhere
 * @param {boolean} isBusy
 * @param {(time: number) => void} change
 */
const stepButton = (way, time, isBusy, change) =>
  h(
    "button",
    {
      type: "button",
      class: "btn",
      "data-do": `wind-${way}`,
      "aria-label": `5 minutes ${way}`,
      // Not disabled, or it would lose the focus there.
      "aria-disabled": time === false || isBusy ? "true" : null,
      onclick: () => time !== false && !isBusy && change(time),
    },
    way === "earlier" ? "−" : "+",
  );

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
    return button("wind-get", "Getting the forecast", () => stop(app, flight), {
      small: "Stop",
      label: "Stop getting the forecast",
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
    to === null ? "Get the newest" : "Get this forecast",
    get,
    { main: to !== null || (winds !== null && isOld(winds)) },
  );
}

/**
 * @param {App} app
 * @param {Flight} flight
 */
function stop(app, flight) {
  settleTaps();
  giveUp(app, flight);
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
export const select = (name, label, { options, shown, isBusy, pick }) =>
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

/** Whether the pilot has it open, for the sheet as it is drawn anew. */
let isSentOpen = false;

/**
 * Whose forecast it is and how old, and what was sent for it, at a tap.
 *
 * @param {Winds} winds
 * @param {Pick<Plan, "fields" | "asks">} plan
 * @param {number} now
 */
const sourceWords = ({ got, places }, { fields, asks }, now) => [
  h(
    "dl",
    { class: "models" },
    modelRows(fields).map(({ where, model, about }) =>
      h(
        "div",
        null,
        h("dt", null, where),
        h("dd", null, h("b", null, model), about),
      ),
    ),
  ),
  h(
    "p",
    { class: "of" },
    fields.some(({ air }) => air?.near === false) &&
      "The airfields' own forecast didn't come. ",
    "Weather data by ",
    away(OPEN_METEO, "Open-Meteo.com"),
    ", ",
    away(CC_BY, "CC\u00a0BY\u00a04.0"),
    `, got ${agoWords(got, now)}, counted for your route.`,
  ),
  h(
    "details",
    {
      class: "same given",
      open: isSentOpen,
      /** @param {Event} event */
      ontoggle({ target }) {
        isSentOpen = /** @type {HTMLDetailsElement} */ (target).open;
      },
    },
    h("summary", { "data-do": "wind-sent" }, "What was sent"),
    h("p", { class: "of" }, `Open-Meteo got ${sentWords(places)}`),
    (asks.length > 0 || hasReports(fields)) &&
      h("p", { class: "of" }, askedWords()),
  ),
];
