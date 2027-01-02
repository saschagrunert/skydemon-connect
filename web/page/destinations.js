/**
 * Where to fly to by the weather: a sheet of the start page that asks for the
 * airfield to leave from, the day and the time, how long to fly at most, and, for
 * who wants to be back, when to leave for home. A tap has the Go part pick the
 * airfields that the aircraft gets to and lands on, asks Open-Meteo about these,
 * and has the best come first. One of them is opened as a route of two airfields
 * is, see made.js, with its forecast for that time, and with the way back, if there
 * is one. Nothing is asked for before that tap.
 */

/** @import { Destination, Destinations, DestinationsArg } from "../planner.d.ts" */
/** @import { City } from "./destinationwords.js" */
/** @import { Child } from "./dom.js" */
/** @import { App } from "./types.d.ts" */

import {
  BESIDE_PATIENCE,
  OLD,
  REACH,
  answerBeside,
  failureBy,
  onItsWay,
  seek,
  soonest,
} from "./air.js";
import { limit, spend } from "./budget.js";
import { usualCountry } from "./country.js";
import { foundPart, uncertain } from "./destinationlist.js";
import {
  TIMES,
  citiesOf,
  foundWords,
  searchWords,
  timeText,
  whyWords,
} from "./destinationwords.js";
import { unpressed } from "./device.js";
import { find, h, refill } from "./dom.js";
import { STOPPED, answerOf } from "./fetch.js";
import { settleTaps, startSheet } from "./frame.js";
import { keptLast } from "./lastkept.js";
import { LoadError, load, tellMistake } from "./load.js";
import {
  craftName,
  craftPicked,
  craftsOf,
  goToMade,
  openMade,
  pickCraft,
} from "./made.js";
import { after } from "./pace.js";
import { button, dot, link } from "./parts.js";
import { readAs } from "./pastewords.js";
import { flightOf } from "./picks.js";
import { Suggestions } from "./suggest.js";
import { makeWayBack } from "./wayback.js";
import { select } from "./windsheet.js";
import {
  daysOf,
  failureWords,
  hereWords,
  sameHour,
  startOf,
  timesOf,
} from "./windwords.js";

/** What the sheet is called. */
const LABEL = "Where to?";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** How long nobody types until the airfield is read, in ms. */
const PAUSE = 250;

/**
 * On how many days one can take off, today's included: a flight is picked by its
 * weather here, which nobody knows well for later.
 */
const DAYS = 4;

/** How long one stays there if the pilot says no more than to fly back, ms. */
const STAY = 2 * HOUR;

/** How much later than looked for a flight may leave, by about the same weather, ms. */
const LATE = 30 * MINUTE;

/** An airfield's code as SkyDemon has one for none. */
const UNCODED = "ZZZZ";

/** What is picked, for as long as the page is open. */
const wanted = {
  from: "",
  /** The departure, 0 for the soonest there is. */
  departure: 0,
  /** When to leave for home, null for not at all. */
  back: /** @type {number | null} */ (null),
  minutes: 60,
};

/** @typedef {{ arg: DestinationsArg, got: Destinations, craft: string }} Found */

/** What is wrong with that, "" for nothing. */
let wrong = "";
/** The request that is on its way. */
let asking = /** @type {AbortController | null} */ (null);
/** Why the last search found nothing out, null where it did. */
let failure = /** @type {Child} */ (null);
/** What came last, with what it was asked by, and that aircraft's name. */
let last = /** @type {Found | null} */ (null);
/** Those to name on the map, the largest first, none until they are there. */
let cities = /** @type {City[]} */ ([]);
/** Whether the sheet has the form, and not what came. */
let isForm = true;

// ---- The airfield

/** The field and what was read in it, once made: a finger may be in it. */
let place = /** @type {HTMLElement | null} */ (null);
let points = /** @type {Suggestions | null} */ (null);
let pause = 0;

const fieldOf = () =>
  /** @type {HTMLInputElement} */ (find("#from-text", place ?? document));

/** @param {App} app */
function makePlace(app) {
  const suggestions = new Suggestions(
    "from-points",
    fieldOf,
    async (before, after) =>
      (await app.named())
        .ask("suggest", { before, after, country: usualCountry() })
        .found.filter(({ point }) => point.kind === "Aerodrome"),
    (text) => type(app, text),
  );
  points = suggestions;
  return h(
    "div",
    { class: "from" },
    h("label", { for: "from-text" }, "From"),
    h("p", { class: "is", id: "from-is", role: "status" }),
    h("input", {
      ...{ id: "from-text", type: "text", "data-do": "from" },
      ...{ placeholder: "Airfield, e.g. EDKB", autocomplete: "off" },
      ...{ autocapitalize: "characters", autocorrect: "off" },
      ...{ spellcheck: "false", enterkeyhint: "search", value: wanted.from },
      ...{ "aria-describedby": "from-is", "aria-autocomplete": "list" },
      "aria-controls": suggestions.element.id,
      /** @param {Event} event */
      oninput: (event) => {
        type(app, /** @type {HTMLInputElement} */ (event.target).value);
        suggestions.typed(event);
      },
      onblur: () => suggestions.close(),
      /** @param {KeyboardEvent} event */
      onkeydown: (event) => {
        if (suggestions.key(event)) {
          event.preventDefault();
        } else if (event.key === "Enter" && !event.isComposing) {
          event.preventDefault();
          void search(app);
        }
      },
    }),
    suggestions.element,
  );
}

/**
 * Takes what is typed, and says what that is once it is over.
 *
 * @param {App} app
 * @param {string} text
 */
function type(app, text) {
  wanted.from = text;
  say("");
  clearTimeout(pause);
  pause = window.setTimeout(() => void read(app), PAUSE);
}

/** @param {App} app */
async function read(app) {
  const text = wanted.from;
  // A failure is told once the pilot looks for some.
  const planner = await app.named().catch(tellMistake);
  if (planner && text.trim() !== "" && text === wanted.from && !wrong) {
    const all = planner.ask("routeText", { text });
    say(all.points.length === 1 ? readAs(all) : "");
  }
}

/**
 * Has below the field what was read in it, or what is wrong.
 *
 * @param {string} words
 * @param {boolean} [isWrong]
 */
function say(words, isWrong = false) {
  wrong = isWrong ? words : "";
  if (place) {
    const line = find("#from-is", place);
    line.classList.toggle("wrong", isWrong);
    refill(line, words || null);
    fieldOf().setAttribute("aria-invalid", String(isWrong));
  }
}

// ---- The sheet

/** @param {App} app */
export function openDestinations(app) {
  if (!wanted.from) {
    const from = keptLast()?.[0]?.flights[0]?.from ?? "";
    wanted.from = from === UNCODED ? "" : from;
  }
  place ??= makePlace(app);
  fieldOf().value = wanted.from;
  failure = null;
  app.fetchNames();
  app.sheet(
    LABEL,
    () => panel(app),
    () => {
      stop();
      app.draw();
    },
    () => {
      const found = shown();
      return found ? foundWords(found.got.found.length) : "";
    },
  );
  // The pilot's own aircraft, as for a route as text, see paste.js. Where the
  // Go part didn't start app.js says so.
  void app.own().then(() => {
    // The flight would be another aircraft's.
    isForm ||= last !== null && craftName(app, last.arg) === "";
    app.draw();
  }, tellMistake);
  void read(app);
}

/**
 * What the sheet has in place of the form, null for that: what was found, as long as
 * that flight can still be flown, and its weather isn't old.
 */
const shown = () => (last && !isForm && !isOver(last.arg) ? last : null);

/** @param {DestinationsArg} arg */
const isOver = ({ departure, now }) =>
  Date.now() >= departure + LATE || Date.now() - now >= OLD;

/**
 * @param {App} app
 * @returns {Child}
 */
function panel(app) {
  const found = shown();
  return h(
    "div",
    { class: "panel windy destinations" },
    h("h2", null, LABEL),
    found ? foundOf(app, found) : formOf(app),
  );
}

/**
 * @param {App} app
 * @param {Found} found
 */
function foundOf(app, { arg, got, craft }) {
  const { back, now } = arg;
  return [
    h(
      "p",
      { class: "asked" },
      h(
        "span",
        null,
        searchWords({ ...arg, from: got.home.airfield.id }, craft, Date.now()),
      ),
      link("change", "Change", () => {
        isForm = true;
        app.draw();
        startSheet();
      }),
    ),
    foundPart(
      app,
      got,
      back !== null && back >= sureUntil(now),
      cities,
      (one) => void take(app, arg, got, one),
    ),
  ];
}

/**
 * The departure, and the flight back, as they can be by now.
 *
 * @param {number} now
 */
function times(now) {
  const from = soonest(now);
  const departure = Math.max(wanted.departure, from);
  const { back, minutes } = wanted;
  return {
    from,
    departure,
    back: back && Math.max(back, soonestBack(departure, minutes)),
  };
}

/**
 * Until when one can take off: the flight back may be later, by a forecast that is
 * uncertain then.
 *
 * @param {number} now
 */
const sureUntil = (now) => startOf(now) + DAYS * 24 * HOUR;

/**
 * The first time to leave for home: as the longest flight there has landed, on
 * five minutes.
 *
 * @param {number} departure
 * @param {number} minutes
 */
const soonestBack = (departure, minutes) =>
  Math.ceil((departure + minutes * MINUTE) / (5 * MINUTE)) * 5 * MINUTE;

/**
 * @param {App} app
 * @returns {Child}
 */
function formOf(app) {
  const now = Date.now();
  const isBusy = asking !== null;
  const change = (/** @type {Partial<typeof wanted>} */ to) => {
    Object.assign(wanted, to);
    app.draw();
  };
  return [
    place,
    h(
      "div",
      { class: "choices" },
      outPart(now, isBusy, change),
      backPart(now, isBusy, change),
      select("destination-minutes", "Fly up to", {
        options: TIMES.map((minutes) => [minutes, timeText(minutes)]),
        ...{ shown: wanted.minutes, isBusy },
        pick: (minutes) => change({ minutes }),
      }),
      craftPart(app, isBusy),
    ),
    failure &&
      h("p", { class: "note", role: "alert" }, dot(), h("span", null, failure)),
    isBusy
      ? button("find", "Looking at the weather", () => stop(app), {
          ...{ small: "Stop", label: "Stop looking at the weather" },
        })
      : button("find", "Find destinations", () => void search(app), {
          main: true,
        }),
    h(
      "p",
      { class: "fine" },
      "Airfields with a paved runway long enough for the aircraft, the best weather first.",
    ),
  ];
}

/** @typedef {(to: Partial<typeof wanted>) => void} Change */

/**
 * When to leave: the day, and the time with what it is on the device's clock.
 *
 * @param {number} now
 * @param {boolean} isBusy
 * @param {Change} change
 * @returns {Child}
 */
function outPart(now, isBusy, change) {
  const { from, departure } = times(now);
  const to = sureUntil(now);
  const which = { from, to, shown: departure, planned: null };
  return [
    select("destination-day", "Takeoff", {
      options: daysOf(from, to, departure, now).map(optionOf),
      ...{ shown: startOf(departure), isBusy },
      pick: (day) =>
        change({ departure: sameHour(departure, day, timesOf(day, which)) }),
    }),
    select("destination-time", hereLabel("Takeoff at, ", departure, now), {
      options: timesOf(startOf(departure), which).map(timeOption),
      ...{ shown: departure, isBusy },
      pick: (departure) => change({ departure }),
    }),
  ];
}

/**
 * Whether to fly back, and when, likewise.
 *
 * @param {number} now
 * @param {boolean} isBusy
 * @param {Change} change
 * @returns {Child}
 */
function backPart(now, isBusy, change) {
  const { departure, back } = times(now);
  const first = soonestBack(departure, wanted.minutes);
  const shown = back ?? Math.ceil((first + STAY) / HOUR) * HOUR;
  const which = { from: first, to: now + REACH, shown, planned: null };
  return [
    select("destination-back", "Flight back", {
      options: [
        [0, "None"],
        ...daysOf(first, which.to, back ?? first, now).map(optionOf),
      ],
      ...{ shown: back === null ? 0 : startOf(back), isBusy },
      pick: (day) =>
        change({
          back: day === 0 ? null : sameHour(shown, day, backTimes(day, which)),
        }),
    }),
    back !== null &&
      select("destination-back-time", hereLabel("Back at, ", back, now), {
        options: backTimes(startOf(back), which).map(timeOption),
        ...{ shown: back, isBusy },
        pick: (back) => change({ back }),
      }),
    back !== null &&
      back >= sureUntil(now) &&
      h("div", { class: "far-off" }, uncertain()),
  ];
}

/**
 * What a time is here, as the label of its list, which stands beside that of the
 * day it goes with.
 *
 * @param {string} what it is for, for a screen reader
 * @param {number} time
 * @param {number} now
 * @returns {Child}
 */
const hereLabel = (what, time, now) => [
  h("span", { class: "sr" }, what),
  `${hereWords(time, now)} here`,
];

/**
 * The aircraft: a list, or the only one there is.
 *
 * @param {App} app
 * @param {boolean} isBusy
 * @returns {Child}
 */
function craftPart(app, isBusy) {
  const { crafts, now } = craftsOf(app);
  const shown = crafts.findIndex(({ id }) => id === now);
  return crafts.length > 1
    ? select("destination-aircraft", "Aircraft", {
        options: crafts.map(({ name }, i) => [i, name]),
        ...{ shown, isBusy },
        pick: (i) => pickCraft(crafts[i].id),
      })
    : crafts.length === 1 &&
        h(
          "div",
          { class: "only-one" },
          h("span", null, "Aircraft"),
          h("b", null, crafts[0].name),
        );
}

/** @type {(one: { day: number, words: string }) => [number, string]} */
const optionOf = ({ day, words }) => [day, words];
/** @type {(one: { time: number, words: string }) => [number, string]} */
const timeOption = ({ time, words }) => [time, words];

/**
 * The times to leave for home at: the first is none of "now".
 *
 * @param {number} day
 * @param {Parameters<typeof timesOf>[1]} which
 */
const backTimes = (day, which) =>
  timesOf(day, which).map(({ time, words }) => ({
    time,
    words: words.replace("Now, ", ""),
  }));

// ---- The search

/**
 * Ends the request that is on its way.
 *
 * @param {App} [app] draws it, if given
 */
function stop(app) {
  asking?.abort(STOPPED);
  asking = null;
  app?.draw();
}

/** @param {App} app */
async function search(app) {
  clearTimeout(pause);
  points?.close();
  if (asking) {
    return;
  }
  settleTaps();
  const mine = new AbortController();
  asking = mine;
  failure = null;
  if (wrong) {
    say("");
  }
  app.draw();
  try {
    const found = await ask(app, mine);
    if (mine.signal.aborted) {
      return;
    }
    if (found) {
      last = found;
      isForm = false;
      say(found.got.home.airfield.name);
    }
  } catch (error) {
    if (mine.signal.aborted && mine.signal.reason === STOPPED) {
      return;
    }
    failure = told(app, error);
  }
  asking = null;
  app.draw();
  if (shown()) {
    startSheet();
  } else if (wrong) {
    fieldOf().focus();
  }
}

/**
 * What to say of an error on the way: a file of the page may not have come, too.
 *
 * @param {App} app
 * @param {unknown} error
 * @returns {Child}
 */
function told(app, error) {
  const notice = error instanceof LoadError ? app.nameless(error) : null;
  if (notice) {
    return [notice.lines, " ", notice.more];
  }
  const why = failureBy(error);
  if (why.code === "wind-limit") {
    limit(why.detail);
  }
  return failureWords(why).text;
}

/**
 * Asks for the weather, and has the Go part find the best by it: null where
 * there is nothing to ask for, which the sheet then says.
 *
 * @param {App} app
 * @param {AbortController} mine
 */
async function ask(app, mine) {
  const planner = await app.named();
  const now = Date.now();
  const { departure, back } = times(now);
  const { from, minutes } = wanted;
  const craft = craftPicked(app);
  const arg = { from, ...craft, departure, back, minutes, now };
  let asked = planner.ask("destinationsRequest", arg);
  if (asked.terrain.length > 0) {
    // As for a route that is made, see openMade.
    await app.loadGround(asked.terrain);
    asked = planner.ask("destinationsRequest", arg);
  }
  const { why, fieldsUrl, wayUrl } = asked;
  if (why || !fieldsUrl || !wayUrl) {
    say(whyWords(why ?? "none", from, REACH, now), true);
    return null;
  }
  mine.signal.throwIfAborted();
  void nameCities(app);
  const { fields, way } = await answersTo(fieldsUrl, wayUrl, mine);
  mine.signal.throwIfAborted();
  const bytes = new Uint8Array(fields.bytes.length + (way?.bytes.length ?? 0));
  bytes.set(fields.bytes);
  bytes.set(way?.bytes ?? [], fields.bytes.length);
  const got = planner.ask(
    "destinations",
    {
      ...{ search: arg, fieldsStatus: fields.status },
      ...{ fieldsSize: fields.bytes.length, wayStatus: way?.status ?? 0 },
    },
    bytes,
  );
  return { arg, got, craft: craftName(app, craft) };
}

/**
 * Has the cities on the map. What was found doesn't wait for them, and is as
 * well without them.
 *
 * @param {App} app
 */
async function nameCities(app) {
  if (cities.length > 0) {
    return;
  }
  const bytes = await load("cities.txt").catch(tellMistake);
  if (bytes) {
    cities = citiesOf(new TextDecoder().decode(bytes));
    unpressed(() => shown() && app.draw());
  }
}

/**
 * The weather at the airfields, and that on the ways there, null where it doesn't
 * come in time: the flights are counted in still air without.
 *
 * @param {string} fieldsUrl
 * @param {string} wayUrl
 * @param {AbortController} mine
 */
async function answersTo(fieldsUrl, wayUrl, mine) {
  const stop = new AbortController();
  mine.signal.addEventListener("abort", () => stop.abort(STOPPED));
  const way = answerBeside(wayUrl, stop.signal);
  try {
    spend(fieldsUrl);
    // An address of the Go part's stands for one host alone.
    const fields = await answerOf(fieldsUrl, mine, { redirect: "error" });
    const late = after(BESIDE_PATIENCE).then(() => null);
    const there =
      fields.status === 200 ? await Promise.race([way, late]) : null;
    return { fields, way: there?.answer ?? null };
  } finally {
    stop.abort(STOPPED);
  }
}

// ---- What is taken

/**
 * Opens the flight there, and back, each at its time.
 *
 * @param {App} app
 * @param {DestinationsArg} arg
 * @param {Destinations} got
 * @param {Destination} one
 */
async function take(app, arg, { home }, { place: { airfield } }) {
  if (isOver(arg)) {
    // While the sheet was open: it has the form now.
    app.draw();
    startSheet();
    return;
  }
  app.closeSheet();
  const departure = Math.max(arg.departure, soonest(Date.now()));
  const backAt = Math.max(arg.back ?? 0, departure);
  let made = "";
  let back = "";
  const isThere = await goToMade(app, {
    busy: "Planning the route",
    open: async () => {
      const planner = await app.named();
      const text = `${home.airfield.id} ${airfield.id}`;
      made = await openMade(app, planner, text, arg);
      app.flightState(made).departure = departure;
      if (arg.back !== null) {
        // Else the page offers it on the flight's own.
        back = await makeWayBack(app, made, backAt).catch(() => "");
      }
      return made;
    },
    onBadCall: () => {},
    failed: "The route couldn't be planned.",
  });
  const flight = flightOf(app.state.list, made);
  if (isThere && flight) {
    // It was found by its forecast.
    const { flights, outcome } = seek(app, flight, { departure, isOnce: true });
    if (back && !flights.includes(back)) {
      void seekBack(app, back, backAt, outcome);
    }
  }
  app.draw();
}

/**
 * Seeks the forecast of a flight back that is too long after the one there for one
 * of both, once that has its own.
 *
 * @param {App} app
 * @param {string} id Flight.id
 * @param {number} departure
 * @param {ReturnType<typeof seek>["outcome"]} there what became of the other one's
 */
async function seekBack(app, id, departure, there) {
  if ((await there) === "came") {
    unpressed(() => {
      const flight = flightOf(app.state.list, id);
      // Unless the pilot has gone on to another one.
      if (flight && !onItsWay()) {
        seek(app, flight, { departure, isOnce: true });
        app.draw();
      }
    });
  }
}
