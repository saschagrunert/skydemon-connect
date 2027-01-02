/**
 * The start page: what the planner does, the ways in, and a button for an
 * example for a pilot without a file at hand. Its words stand in index.html,
 * so that it is there before any script has run. Once the pilot has opened
 * something it has their last flights instead of all that, see last.js.
 */

/** @import { App, View } from "./types.d.ts" */

import { fill, find, h, hold, refill } from "./dom.js";
import { openDestinations } from "./destinations.js";
import { closeFiles } from "./files.js";
import { folderPart } from "./folder.js";
import {
  bringLast,
  forgetLast,
  isOpeningLast,
  lastFlights,
  leaveLast,
} from "./last.js";
import { expected, keepsFlights, keptOf, lastCount } from "./lastkept.js";
import { linesOf } from "./lastwords.js";
import { tapLast } from "./linked.js";
import { pastePart } from "./paste.js";
import {
  endImport,
  importAsks,
  importLatest,
  importPart,
  isImporting,
} from "./simbrief.js";

/** The page as index.html has it: taken out of the page and put back. */
const section = find("#main .start");
const places = {
  todo: find(".todo", section),
  heard: find(".heard", section),
  ways: find(".do", section),
  // It stays, as its picker may be open since before the scripts ran.
  files: find(".do .file", section),
  import: find(".do [data-do=import]", section),
  example: find("[data-do=example]", section),
  whereTo: find("[data-do=where-to]", section),
  waits: find(".todo > [role=status]", section),
  text: find(".as-text", section),
};
/** What it holds for a pilot who is here for the first time. */
const first = {
  all: [...section.children],
  todo: [...places.todo.children],
};
/** What the example's button says while nobody has pressed it. */
const TRY = find("span", places.example).textContent;
/** The pilot's last flights. */
const flights = h("ul", { class: "last" });
const now = h(
  "section",
  { class: "now" },
  h("h1", null, "Your flights"),
  flights,
);
const AGAIN = [places.heard, now, ...first.all.slice(1)];

/**
 * @param {App} app
 * @returns {View}
 */
export function startView(app) {
  places.import.onclick = () => importLatest(app);
  places.example.onclick = () => void openExample(app);
  places.whereTo.onclick = () => openDestinations(app);
  for (const button of [places.import, places.example, places.whereTo]) {
    button.removeAttribute("disabled");
  }
  let wasAsking = importAsks();
  let wasImporting = isImporting();
  const update = () => {
    const isAsking = importAsks();
    places.files.classList.toggle("main", !isAsking);
    hold(places.ways, [places.files, importPart(app) ?? places.import]);
    const rows = flightRows(app);
    showLast(rows, pastePart(app), folderPart(app));
    // Not while files are being opened, which would take its place.
    const isBusy = app.state.busy !== "";
    // Nor beside a flight that is open, as that of a link, which has no row.
    places.example.hidden = isBusy || hasFlight(app);
    if (opening) {
      wait(app, waiting);
    }
    const hasGoneOn =
      (isAsking && !wasAsking) || (isImporting() && !wasImporting);
    if (isBusy || rows.length > 0 || hasGoneOn) {
      endOpening();
    }
    wasAsking = isAsking;
    wasImporting = isImporting();
    return true;
  };
  update();
  return {
    title: "",
    from: "",
    main: [section],
    acts: [],
    update,
    gone: () => {
      endImport();
      // It is made anew by a tap on Plan, which ends nothing.
      if (app.state.page !== "start") {
        endOpening();
        leaveLast();
      }
    },
  };
}

/** @param {App} app */
const hasFlight = ({ isOwn, state: { list } }) =>
  isOwn && list.flights.length > 0;

// ---- The last flights

/**
 * Has the page be that of a pilot who was here before, or, without rows,
 * that of one who wasn't, see .again in style/start.css.
 *
 * @param {Element[]} rows
 * @param {Element | null} text the form of a route as text, below the ways in
 * @param {Element | null} folder SkyDemon's Routes folder, below that
 */
function showLast(rows, text, folder) {
  const isAgain = rows.length > 0;
  const { classList } = document.documentElement;
  classList.toggle("again", isAgain);
  // As first.js had it until here.
  classList.remove("soon");
  fill(flights, rows);
  hold(section, isAgain ? AGAIN : first.all);
  const { example, heard, waits } = places;
  hold(places.todo, [
    ...first.todo.filter(
      (one) => !isAgain || ![example, heard, waits].some((its) => its === one),
    ),
    folder,
  ]);
  hold(places.text, [text]);
}

/**
 * A row for each of the last flights. As long as nobody knows them, there is
 * an empty one for each there was, so that nothing moves as they come.
 *
 * @param {App} app
 */
function flightRows(app) {
  const all = lastFlights(app);
  const { isReopening } = app;
  if (all.length === 0 && (isReopening || lastCount() === null)) {
    // One in a browser that keeps none. app.js has its line in the first.
    const length = lastCount() === null ? expected() : 0;
    return Array.from(
      { length: Math.max(length, isReopening ? 1 : 0) },
      (_, i) =>
        h(
          "li",
          null,
          h(
            "div",
            { class: "flight" },
            isReopening && i === 0 && h("span", { class: "coming" }),
          ),
        ),
    );
  }
  const lines = linesOf(
    all.map(({ last }) => last),
    Date.now(),
  );
  return all.map((one, i) => flightRow(app, one, lines[i]));
}

/**
 * @param {App} app
 * @param {ReturnType<typeof lastFlights>[number]} one
 * @param {ReturnType<typeof linesOf>[number]} line
 */
function flightRow(app, { last, isGone }, { title, about }) {
  const act = (
    /** @type {string} */ name,
    /** @type {string} */ words,
    /** @type {() => void} */ onclick,
  ) =>
    h(
      "button",
      {
        type: "button",
        class: "link",
        "data-do": `${name} ${last.id}`,
        "aria-label": `${words} ${title}`,
        onclick,
      },
      h("span", null, words),
    );
  if (isGone) {
    return h(
      "li",
      { class: "gone" },
      h(
        "p",
        { class: "flight", role: "status" },
        h("b", null, title),
        h("span", null, "Forgotten on this device"),
      ),
      act("bring", "Undo", () => void bringLast(app, last)),
    );
  }
  return h(
    "li",
    null,
    h(
      "button",
      {
        type: "button",
        class: "flight",
        "data-do": "show " + last.id,
        onclick: () => tapLast(app, last),
      },
      h("b", null, title),
      isOpeningLast(last.id)
        ? h("span", { class: "coming" })
        : h("span", null, about),
    ),
    keepsFlights() || keptOf(last.id)
      ? act("forget-flight", "Forget", () => void forgetLast(app, last))
      : act("close", "Close", () =>
          closeFiles(
            app,
            last.files.map(({ id }) => id),
          ),
        ),
  );
}

// ---- The example

/** How long its button says only that it loads, ms. */
const PATIENCE = 10_000;

/**
 * The example's flight as it is being opened, by the timer that says so where
 * it takes long, 0 if it isn't.
 */
let opening = 0;
/** What its button says meanwhile. */
let waiting = "";

/** For the page to wait for it. */
export const isOpeningExample = () => opening !== 0;

/** Once it is open, or can't be, or the pilot went on to something else. */
function endOpening() {
  clearTimeout(opening);
  opening = 0;
  say("");
}

/**
 * Has the example's button say what it waits for, for a screen reader, too.
 *
 * @param {string} words "" once it doesn't wait
 */
function say(words) {
  waiting = words;
  places.example.classList.toggle("waits", words !== "");
  fill(find("span", places.example), words || TRY);
  refill(places.waits, words || null);
}

/**
 * As say, with how much of what it waits for came: too often for a screen
 * reader.
 *
 * @param {App} app
 * @param {string} words
 */
function wait({ comes }, words) {
  say(words);
  if (comes) {
    find("span", places.example).append(
      h("span", { "aria-hidden": "true" }, `, ${comes}`),
    );
  }
}

/**
 * Opens the example as a pilot's own flight, once the Go part is there.
 *
 * @param {App} app
 */
async function openExample(app) {
  if (opening) {
    return;
  }
  const mine = setTimeout(
    () => wait(app, "Still loading, longer than usual"),
    PATIENCE,
  );
  opening = mine;
  wait(app, "Loading");
  const planner = await app.example().catch((error) => {
    if (opening === mine) {
      endOpening();
      app.tell(app.noExample(error));
    }
    return null;
  });
  // Not once the pilot went on to something else.
  if (opening !== mine) {
    return;
  }
  endOpening();
  if (!planner) {
    // They have a flight open by now.
    app.draw();
    return;
  }
  app.state.list = planner.ask("list", {});
  app.state.example = true;
  const [{ id }] = app.state.list.flights;
  app.go("plan", { flight: id });
}
