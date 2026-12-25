/**
 * The start page: what the planner does, the ways in, and a link to an
 * example for a pilot without a file at hand. Its words stand in index.html,
 * so that it is there before any script has run. In the link's place stands
 * what is open, once the pilot has opened something.
 */

/** @import { App, View } from "./types.d.ts" */
/** @import { Session } from "./session.js" */

import { fill, find, h, hold, refill } from "./dom.js";
import { closeFlight, closedWith } from "./files.js";
import {
  endImport,
  importAsks,
  importLatest,
  importPart,
  isImporting,
} from "./simbrief.js";
import { distance } from "./text.js";
import { sourceOf } from "./trip.js";

/** The page as index.html has it: taken out of the page and put back. */
const section = find("#main .start");
const places = {
  ways: find(".do", section),
  // It stays, as its picker may be open since before the scripts ran.
  files: find(".do .file", section),
  import: find(".do [data-do=import]", section),
  example: find("[data-do=example]", section),
  waits: find(".todo > [role=status]", section),
};
/** What the example's link says while nobody has pressed it. */
const TRY = find("span", places.example).textContent;
/** Stands in the link's place while the pilot has flights open. */
const now = h("section", { class: "now" });
/** What it holds before they are open again, with app.js's line of it. */
const coming = [h("h2", null, "Open now"), h("div", { class: "coming" })];

/**
 * @param {App} app
 * @param {Session} session
 * @returns {View}
 */
export function startView(app, session) {
  places.import.onclick = () => importLatest(app);
  places.example.onclick = () => void openExample(app);
  for (const button of [places.import, places.example]) {
    button.removeAttribute("disabled");
  }
  let wasAsking = importAsks();
  let wasImporting = isImporting();
  const update = () => {
    const isAsking = importAsks();
    places.files.classList.toggle("main", !isAsking);
    hold(places.ways, [places.files, importPart(app) ?? places.import]);
    // Not while files are being opened, which would take its place.
    const isBusy = app.state.busy !== "";
    places.example.hidden = isBusy;
    const isOpen = app.state.list.flights.length > 0 && !session.isExample;
    const hasGoneOn =
      (isAsking && !wasAsking) || (isImporting() && !wasImporting);
    if (isBusy || isOpen || hasGoneOn) {
      endOpening();
    }
    wasAsking = isAsking;
    wasImporting = isImporting();
    if (isOpen) {
      fill(now, openNow(app));
      places.example.replaceWith(now);
    } else if (app.isReopening) {
      hold(now, coming);
      places.example.replaceWith(now);
    } else {
      now.replaceWith(places.example);
    }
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
      }
    },
  };
}

// ---- What is open

/** @param {App} app */
const openNow = (app) => [
  h("h2", null, "Open now"),
  h(
    "ul",
    null,
    app.state.list.flights.map((flight) => {
      const { what, name } = closedWith(app, flight);
      return h(
        "li",
        null,
        h(
          "button",
          {
            type: "button",
            class: "flight",
            "data-do": "show " + flight.id,
            onclick: () => app.go("plan", { flight: flight.id }),
          },
          h("b", null, flight.title),
          h(
            "span",
            null,
            `${distance(flight.routes[0].nm)}, `,
            sourceOf(app, flight, [flight]),
          ),
        ),
        h(
          "button",
          {
            type: "button",
            class: "link",
            "data-do": "close " + flight.id,
            "aria-label": `Close ${name}`,
            onclick: () => closeFlight(app, flight.id),
          },
          h("span", null, ["Close", what].filter(Boolean).join(" ")),
        ),
      );
    }),
  ),
];

// ---- The example

/** How long its link says only that it loads, ms. */
const PATIENCE = 10_000;

/**
 * The example's flight as it is being opened, by the timer that says so where
 * it takes long, 0 if it isn't.
 */
let opening = 0;

/** For the page to wait for it. */
export const isOpeningExample = () => opening !== 0;

/** Once it is open, or can't be, or the pilot went on to something else. */
function endOpening() {
  clearTimeout(opening);
  opening = 0;
  say("");
}

/**
 * Has the example's link say what it waits for, for a screen reader, too.
 *
 * @param {string} words "" once it doesn't wait
 */
function say(words) {
  places.example.classList.toggle("waits", words !== "");
  fill(find("span", places.example), words || TRY);
  refill(places.waits, words || null);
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
    () => say("Still loading, longer than usual"),
    PATIENCE,
  );
  opening = mine;
  say("Loading");
  const planner = await app.example().catch((error) => {
    if (opening === mine) {
      endOpening();
      app.tell(app.noExample(error));
    }
    return null;
  });
  // Not once the pilot went on to something else.
  if (!planner || opening !== mine) {
    return;
  }
  endOpening();
  app.state.list = planner.ask("list", {});
  app.state.example = true;
  const [{ id }] = app.state.list.flights;
  app.go("plan", { flight: id });
}
