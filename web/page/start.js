/**
 * The start page: what the planner does, the ways in, and an example to
 * try. Its words stand in index.html, so that it is there before any
 * script has run. In the example's place stands what is open, once the
 * pilot has opened something.
 */

/** @import { Choice, Flight, PartialPicks, Question } from "../planner.d.ts" */
/** @import { Drawing, DrawnFlight } from "../draw/types.d.ts" */
/** @import { App, View } from "./types.d.ts" */
/** @import { Session } from "./session.js" */

import { mount } from "../draw.js";
import { figures } from "./answers.js";
import { room } from "./device.js";
import { fill, find, h } from "./dom.js";
import { closeFlight, closedWith } from "./files.js";
import { button } from "./parts.js";
import { addressOf, notLoaded } from "./load.js";
import { endImport, importAsks, importPart } from "./simbrief.js";
import { distance } from "./text.js";
import { sourceOf } from "./trip.js";

/** The page as index.html has it: taken out of the page and put back. */
const section = find("#main .start");
const places = {
  todo: find(".todo", section),
  ways: find(".do", section),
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
  // The scripts came, so nothing is late.
  section.querySelector(".first-late")?.remove();
  /** @type {Demo | null} */
  let demo = null;
  const update = () => {
    fill(
      places.ways,
      button("open", "Open SkyDemon files", () => app.pickFiles(), {
        main: !importAsks(),
        small: "routes and aircraft, one or several",
      }),
      importPart(app),
    );
    // Files that are being opened take the example's place.
    places.open.hidden = app.state.busy !== "";
    const isOpen = app.state.list.flights.length > 0 && !session.isExample;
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
        demo = new Demo(app, session);
      }
    },
    update: () => {
      update();
      if (places.demo.isConnected) {
        demo ??= new Demo(app, session);
        demo.update();
      }
      return true;
    },
    gone: () => {
      endImport();
      demo?.end();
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

/**
 * The example as made with the page, see gensite: its flight, the choices
 * of each question with all others as planned, and the altitudes of each
 * route, for the most of which the drawing keeps room.
 *
 * @typedef {{
 *   flight: Flight,
 *   choices: Record<Question, Choice[]>,
 *   altitudes: Record<string, Choice[]>,
 * }} Sample
 */

/** @type {Promise<Sample | null> | null} */
let sample = null;

/** Loads the example's figures, null where they don't come. */
const loadSample = () =>
  (sample ??= fetch(addressOf("example.json"))
    .then((response) => (response.ok ? response.json() : null))
    .catch(() => null));

/** How long the example stands as planned before it shows a pick, ms. */
const PAUSE = 1200;

/** Whether it has shown that already: once is enough. */
let hasShown = false;

/** The example's drawing, as long as the start page is shown. */
class Demo {
  #drawing = /** @type {Drawing | null} */ (null);
  #flight = /** @type {DrawnFlight | null} */ (null);
  /** The choices of each question as shown last. */
  #choices = /** @type {Partial<Record<Question, Choice[]>>} */ ({});
  #question = /** @type {Question | null} */ (null);
  #picks = /** @type {PartialPicks} */ ({});
  /** Whether the pilot has touched it: then it does nothing by itself. */
  #touched = false;
  #ended = false;
  #sight = /** @type {IntersectionObserver | null} */ (null);

  /**
   * @param {App} app
   * @param {Session} session
   */
  constructor(app, session) {
    this.app = app;
    this.session = session;
    places.open.onclick = () => void this.#open();
    void this.#begin();
  }

  /**
   * Has the example again, where the page closed it for a file that then
   * couldn't be opened.
   */
  update() {
    if (!this.app.state.busy && !places.draw.inert && !this.session.isExample) {
      void this.#begin();
    }
  }

  end() {
    this.#ended = true;
    this.#sight?.disconnect();
    this.#drawing?.destroy();
    this.#drawing = null;
  }

  /** Shows it, first as a picture, until the Go part answers for picks. */
  async #begin() {
    places.draw.inert = true;
    const made = await loadSample();
    if (this.#ended) {
      return;
    }
    if (made && !this.#drawing) {
      this.#choices = { ...made.choices };
      this.#show({
        ...made.flight,
        choices: (question, { route = "" }) =>
          (question === "altitude" && made.altitudes[route]) ||
          made.choices[question],
      });
    }
    try {
      const planner = await this.session.example();
      const flight = planner?.ask("list", {}).flights[0];
      if (this.#ended || !planner || !flight) {
        return;
      }
      const { choices } = planner.drawn(flight);
      this.#show({
        ...flight,
        choices: (question, picks) => {
          // Not once the pilot's own files took its place.
          if (this.session.isExample) {
            this.#choices[question] = choices(question, picks);
          }
          return this.#choices[question] ?? [];
        },
      });
      places.draw.inert = false;
    } catch {
      // It stays a picture. "Open it" says what is wrong.
    }
  }

  /** @param {DrawnFlight} flight */
  #show(flight) {
    this.#flight = flight;
    if (this.#drawing) {
      this.#drawing.update({ flight });
    } else {
      this.#drawing = mount(places.draw, flight, {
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
      this.#watch();
    }
    this.#write();
  }

  /** Writes the answers for what is picked. */
  #write() {
    const flight = this.#flight;
    if (!flight) {
      return;
    }
    const list = flight.choices("altitude", this.#picks);
    const id = this.#picks.altitude ?? flight.planned.altitude;
    const flown = list.find((choice) => choice.id === id) ?? list[0];
    fill(places.answers, figures(flown, flight.fuelUnit));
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
          setTimeout(() => this.#pickHigher(), PAUSE);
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

  /** Opens it as a pilot's own flight, as they left it. */
  async #open() {
    const { app, session } = this;
    places.open.setAttribute("aria-busy", "true");
    try {
      const planner = await session.example();
      if (!planner) {
        return;
      }
      app.state.list = planner.ask("list", {});
      app.state.example = true;
      const [{ id }] = app.state.list.flights;
      app.state.flights[id] = {
        question: this.#question,
        picks: this.#touched ? { ...this.#picks } : {},
        simbrief: null,
        skydemon: null,
      };
      app.go("plan", { flight: id });
    } catch (error) {
      app.state.notice = notLoaded("The example couldn't be loaded.", error);
      app.draw();
    } finally {
      places.open.removeAttribute("aria-busy");
    }
  }
}
