/**
 * The sheet for the pilot's own distances of an aircraft, as its handbook
 * has them for one weight, which count instead of those known here.
 */

/** @import { Flight, OwnOf, Plan } from "../planner.d.ts" */
/** @import { App } from "./types.d.ts" */

import { isSameCraft } from "./carry.js";
import { h } from "./dom.js";
import { settleTaps } from "./frame.js";
import {
  focusField,
  form,
  keepOwn,
  keptPart,
  leave,
  lengthField,
  metresOf,
  RANGE,
  shownOf,
  submit,
  twoButtons,
} from "./lengthform.js";
import { button, nb } from "./parts.js";
import { craftName, craftOf } from "./picks.js";
import { m } from "./runwaywords.js";
import { weight as weightText } from "./text.js";

/**
 * @typedef {object} DistancesTyped
 * @property {string} takeoff
 * @property {string} landing
 * @property {string[]} wrong which of them can't be
 */

let typed = /** @type {DistancesTyped | null} */ (null);

const TASKS = /** @type {const} */ ([
  ["takeoff", "takeoffM", "Takeoff over 50\u00a0ft"],
  ["landing", "landingM", "Landing from 50\u00a0ft"],
]);

/**
 * Opens the form for the pilot's own distances of the aircraft flown.
 *
 * @param {App} app
 */
export function openOwn(app) {
  const shown = shownOf(app);
  if (!shown) {
    return;
  }
  const { own, book } = shown.plan.known;
  const text = (/** @type {number} */ metres) =>
    metres > 0 ? String(metres) : "";
  typed = {
    takeoff: text(own.takeoffM || book.takeoffM),
    landing: text(own.landingM || book.landingM),
    wrong: [],
  };
  app.sheet(
    "Your own distances",
    () => {
      const now = shownOf(app);
      return now && typed && ownPanel(app, now, typed);
    },
    () => leave(app, "own"),
  );
}

/**
 * Keeps the pilot's own distances of an aircraft, 0 for one there is none
 * of, and goes back to the page.
 *
 * @param {App} app
 * @param {Pick<OwnOf, "name" | "registration">} craft
 * @param {Pick<OwnOf, "takeoffM" | "landingM">} next
 */
function change(app, { name, registration }, next) {
  const isDone = keepOwn(app, ({ distances, ...others }) => ({
    distances: [
      ...distances.filter((one) => !isSameCraft(one, { name, registration })),
      ...(next.takeoffM > 0 || next.landingM > 0
        ? [{ name, registration, ...next }]
        : []),
    ],
    ...others,
  }));
  if (!isDone) {
    app.draw();
    return;
  }
  settleTaps();
  app.closeSheet();
  leave(app, "own");
}

/**
 * @param {App} app
 * @param {{ flight: Flight, plan: Plan }} shown
 * @param {DistancesTyped} typed
 */
function ownPanel(app, { flight, plan }, typed) {
  const { by, maxKg, book, own } = plan.known;
  // It may have none at the maximum weight, but for less.
  const hasBook = by !== "";
  const hasFigure = book.takeoffM > 0 || book.landingM > 0;
  const hasOwn = own.takeoffM > 0 || own.landingM > 0;
  const craft = craftOf(app, flight, plan);
  const keep = () => {
    const [takeoffM, landingM] = TASKS.map(([task, key]) => {
      const text = typed[task].trim();
      const metres = text === "" ? 0 : metresOf(text);
      // One left as it was stays the handbook's, with all its table has.
      return metres === book[key] ? 0 : metres;
    });
    typed.wrong = TASKS.map(([task]) => task).filter(
      (_, i) => [takeoffM, landingM][i] === null,
    );
    if (takeoffM === null || landingM === null) {
      app.draw();
      focusField("own-" + typed.wrong[0]);
      return;
    }
    change(app, craft, { takeoffM, landingM });
  };
  return form(
    "own",
    keep,
    h("h2", null, "Distances of ", nb(craftName(app, flight, plan))),
    h(
      "p",
      { class: "lead" },
      hasBook
        ? `${by}, ${hasFigure ? "unless you enter another one" : `which has none at ${weightText(maxKg)}`}. One of yours counts with general rules for the rest.`
        : "No handbook of this aircraft is here. Enter what yours says: general rules do the rest.",
    ),
    h(
      "div",
      { class: "grid" },
      TASKS.map(([task, key, label]) =>
        lengthField({
          id: "own-" + task,
          label,
          value: typed[task],
          hear: (text) => {
            typed[task] = text;
          },
          wrong: typed.wrong.includes(task) ? RANGE : "",
          note:
            own[key] > 0 && book[key] > 0
              ? `Yours. The handbook has ${m(book[key])}.`
              : hasFigure && book[key] === 0
                ? `The handbook has none at ${weightText(maxKg)}.`
                : "",
        }),
      ),
    ),
    h(
      "p",
      { class: "at-what" },
      "At ",
      h("b", null, maxKg > 0 ? weightText(maxKg) : "the maximum weight"),
      ", sea level, 15\u00a0°C, no wind, paved, dry and level.",
    ),
    twoButtons(
      submit("keep-own", "Keep"),
      hasOwn &&
        button("drop-own", hasBook ? "Use the handbook" : "Remove them", () =>
          change(app, craft, { takeoffM: 0, landingM: 0 }),
        ),
    ),
    keptPart(app),
  );
}
