/**
 * The start page: what the planner does, the ways in, and an example to
 * try. Its words stand in index.html, so that it is there before any
 * script has run. In the example's place stands what is open, once the
 * pilot has opened something.
 */

/** @import { PartialPicks, Question } from "../planner.d.ts" */
/** @import { Drawing, DrawnFlight } from "../draw/types.d.ts" */
/** @import { App, View } from "./types.d.ts" */
/** @import { Session } from "./session.js" */

import { mount } from "../draw.js";
import { pickOf } from "../draw/scene.js";
import { figures } from "./answers.js";
import { room, unpressed } from "./device.js";
import { fill, find, h, hold } from "./dom.js";
import { loadExample } from "./example.js";
import { closeFlight, closedWith } from "./files.js";
import { endImport, importAsks, importLatest, importPart } from "./simbrief.js";
import { distance } from "./text.js";
import { sourceOf } from "./trip.js";

/** The page as index.html has it: taken out of the page and put back. */
const section = find("#main .start");
const places = {
  ways: find(".do", section),
  // It stays, as its picker may be open since before the scripts ran.
  files: find(".do .file", section),
  import: find(".do [data-do=import]", section),
  demo: find(".demo", section),
  answers: find(".demo .trio", section),
  draw: find(".demo .draw", section),
  open: find(".demo [data-do=example]", section),
};
/** Stands in the demo's place while the pilot has flights open. */
const now = h("section", { class: "now" });

/**
 * @param {App} app
 * @param {Session} session
 * @returns {View}
 */
export function startView(app, session) {
  places.import.onclick = () => importLatest(app);
  places.import.removeAttribute("disabled");
  /** @type {Demo | null} */
  let demo = null;
  let wasAsking = importAsks();
  const update = () => {
    const isAsking = importAsks();
    places.files.classList.toggle("main", !isAsking);
    hold(places.ways, [places.files, importPart(app) ?? places.import]);
    // Files that are being opened take the example's place.
    const isBusy = app.state.busy !== "";
    places.open.hidden = isBusy;
    const isOpen = app.state.list.flights.length > 0 && !session.isExample;
    if (isBusy || isOpen || (isAsking && !wasAsking)) {
      endOpening();
    }
    wasAsking = isAsking;
    if (isOpen) {
      demo?.end();
      demo = null;
      fill(now, openNow(app));
      places.demo.replaceWith(now);
    } else {
      now.replaceWith(places.demo);
    }
    return true;
  };
  update();
  return {
    title: "",
    from: "",
    main: [section],
    acts: [],
    shown: () => {
      if (places.demo.isConnected) {
        demo = new Demo(app);
      }
    },
    update: () => {
      update();
      if (places.demo.isConnected) {
        demo ??= new Demo(app);
      }
      return true;
    },
    gone: () => {
      endImport();
      demo?.end();
      if (app.state.page !== "start") {
        endOpening();
      } else if (opening) {
        opening.isAgain = true;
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

/** How long the example stands as planned before it shows a pick, ms. */
const PAUSE = 1200;

/** Whether it has shown that already: once is enough. */
let hasShown = false;

/**
 * The example as it is being opened, null if it isn't: demo is the drawing
 * that has what is picked. The start page may be made anew meanwhile, as by
 * a tap on Plan, then isAgain is true and demo the new one.
 *
 * @type {{ demo: Demo, isAgain: boolean } | null}
 */
let opening = null;

/** For the page to wait for it, see opening. */
export const exampleOpening = () => opening;

/** Once it is open, or can't be, or the pilot went on to something else. */
function endOpening() {
  if (opening) {
    opening = null;
    sayOpening();
  }
}

/** Has the example's button say whether it is being opened. */
function sayOpening() {
  places.open.ariaBusy = opening ? "true" : null;
  find("span", places.open).textContent = opening ? "Loading" : "Open it";
}

/** The example's drawing, as long as the start page is shown. */
class Demo {
  #drawing = /** @type {Drawing | null} */ (null);
  #flight = /** @type {DrawnFlight | null} */ (null);
  #question = /** @type {Question | null} */ (null);
  #picks = /** @type {PartialPicks} */ ({});
  /** Whether the pilot has touched it: then it does nothing by itself. */
  #touched = false;
  #ended = false;
  #sight = /** @type {IntersectionObserver | null} */ (null);

  /** @param {App} app */
  constructor(app) {
    this.app = app;
    places.open.onclick = () => void this.#open();
    places.open.removeAttribute("disabled");
    if (opening) {
      // As the pilot left it.
      this.#question = opening.demo.#question;
      this.#picks = opening.demo.#picks;
      this.#touched = opening.demo.#touched;
      opening.demo = this;
    }
    void this.#begin();
  }

  end() {
    this.#ended = true;
    this.#sight?.disconnect();
    this.#drawing?.destroy();
    this.#drawing = null;
  }

  async #begin() {
    const flight = await loadExample();
    if (this.#ended) {
      return;
    }
    // Without its figures there is nothing to try.
    places.demo.hidden = flight === null;
    if (flight) {
      this.#show(flight);
    }
  }

  /** @param {DrawnFlight} flight */
  #show(flight) {
    this.#flight = flight;
    this.#drawing = mount(places.draw, flight, {
      question: this.#question ?? undefined,
      picks: this.#picks,
      onPick: (question, id) => {
        this.#touched = true;
        this.#picks[question] = id;
        this.#write();
      },
      onQuestion: (question) => {
        this.#touched = true;
        this.#question = question;
      },
    });
    this.#write();
    this.#watch();
  }

  /** Writes the answers for what is picked. */
  #write() {
    const flight = this.#flight;
    if (flight) {
      const list = flight.choices("altitude", this.#picks);
      const flown = pickOf(list, this.#picks.altitude);
      fill(places.answers, figures(flown, flight.fuelUnit));
    }
  }

  /** Has it show what a pick does, once it is seen and left alone. */
  #watch() {
    const isStill = matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (hasShown || isStill || importAsks() || this.app.state.notice) {
      return;
    }
    this.#sight = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          this.#sight?.disconnect();
          setTimeout(() => unpressed(() => this.#pickHigher()), PAUSE);
        }
      },
      { threshold: room.tablet ? 0.5 : 0.25 },
    );
    this.#sight.observe(places.draw);
  }

  /** Picks an altitude two above the planned one. */
  #pickHigher() {
    if (this.#ended || this.#touched || !this.#flight) {
      return;
    }
    const list = this.#flight.choices("altitude", {});
    const higher = list[list.findIndex(({ planned }) => planned) + 2];
    if (higher) {
      hasShown = true;
      this.#picks = { altitude: higher.id };
      this.#drawing?.update({ picks: this.#picks });
      this.#write();
    }
  }

  /**
   * Opens it as a pilot's own flight, as they left it, once the Go part is
   * there.
   */
  async #open() {
    const { app } = this;
    if (opening) {
      return;
    }
    const mine = { demo: /** @type {Demo} */ (this), isAgain: false };
    opening = mine;
    sayOpening();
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
    const { demo } = mine;
    app.state.list = planner.ask("list", {});
    app.state.example = true;
    const [{ id }] = app.state.list.flights;
    app.state.flights[id] = {
      question: demo.#question,
      picks: demo.#touched ? { ...demo.#picks } : {},
      simbrief: null,
      skydemon: null,
      air: null,
      departure: null,
    };
    app.go("plan", { flight: id });
  }
}
