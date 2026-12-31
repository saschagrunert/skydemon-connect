/**
 * The sheet for the pilot's own figures of an aircraft: its distances, as its
 * handbook has them for one weight, which count instead of those known here,
 * and the most crosswind the pilot wants with it. Below stand the pilot's
 * weather minima, which are for all aircraft.
 */

/** @import { Flight, Minima, OwnOf, Plan } from "../planner.d.ts" */
/** @import { App } from "./types.d.ts" */

import { isSameCraft } from "./carry.js";
import { h } from "./dom.js";
import { settleTaps } from "./frame.js";
import {
  focusField,
  form,
  keepOwn,
  keptPart,
  knotsOf,
  leave,
  lengthField,
  metresOf,
  RANGE,
  RANGE_KT,
  shownOf,
  submit,
  textField,
  twoButtons,
} from "./lengthform.js";
import { minimaFields, minimaFrom, minimaTyped } from "./minima.js";
import { button, nb } from "./parts.js";
import { craftName, craftOf } from "./picks.js";
import { m } from "./runwaywords.js";
import { weight as weightText } from "./text.js";

/**
 * @typedef {object} DistancesTyped
 * @property {string} takeoff
 * @property {string} landing
 * @property {string} cross
 * @property {string} ceiling
 * @property {string} visibility
 * @property {string[]} wrong which of them can't be
 */

let typed = /** @type {DistancesTyped | null} */ (null);

const TASKS = /** @type {const} */ ([
  ["takeoff", "takeoffM", "Takeoff over 50\u00a0ft"],
  ["landing", "landingM", "Landing from 50\u00a0ft"],
]);

/**
 * Opens the form for the pilot's own figures of the aircraft flown.
 *
 * @param {App} app
 */
export function openOwn(app) {
  const shown = shownOf(app);
  if (!shown) {
    return;
  }
  const { crossLimitKt, known } = shown.plan;
  const { own, book } = known;
  const text = (/** @type {number} */ figure) =>
    figure > 0 ? String(figure) : "";
  typed = {
    takeoff: text(own.takeoffM || book.takeoffM),
    landing: text(own.landingM || book.landingM),
    cross: text(crossLimitKt),
    ...minimaTyped(app.mine().minima),
    wrong: [],
  };
  app.sheet(
    "Your own figures",
    () => {
      const now = shownOf(app);
      return now && typed && ownPanel(app, now, typed);
    },
    () => leave(app, "own"),
  );
}

/**
 * Keeps the pilot's own figures of an aircraft, 0 for one there is none
 * of, and goes back to the page.
 *
 * @param {App} app
 * @param {Pick<OwnOf, "name" | "registration">} craft
 * @param {Omit<OwnOf, "name" | "registration">} next
 * @param {Minima[]} [minima] those of all aircraft, as they are if not said
 */
function change(app, { name, registration }, next, minima) {
  const isDone = keepOwn(app, ({ distances, ...others }) => ({
    distances: [
      ...distances.filter((one) => !isSameCraft(one, { name, registration })),
      ...(next.takeoffM > 0 || next.landingM > 0 || next.crossLimitKt > 0
        ? [{ name, registration, ...next }]
        : []),
    ],
    ...others,
    ...(minima && { minima }),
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
 * The distances and the limit as typed, 0 for none, and which of them can't be
 * one.
 *
 * @param {DistancesTyped} typed
 * @param {Plan["known"]["book"]} book
 */
function figuresFrom(typed, book) {
  const [takeoffM, landingM] = TASKS.map(([task, key]) => {
    const text = typed[task].trim();
    const metres = text === "" ? 0 : metresOf(text);
    // One left as it was stays the handbook's, with all its table has.
    return metres === book[key] ? 0 : metres;
  });
  const cross = typed.cross.trim() === "" ? 0 : knotsOf(typed.cross);
  return {
    next: {
      takeoffM: takeoffM ?? 0,
      landingM: landingM ?? 0,
      crossLimitKt: cross ?? 0,
    },
    wrong: ["takeoff", "landing", "cross"].filter(
      (_, i) => [takeoffM, landingM, cross][i] === null,
    ),
  };
}

/**
 * @param {App} app
 * @param {{ flight: Flight, plan: Plan }} shown
 * @param {DistancesTyped} typed
 */
function ownPanel(app, { flight, plan }, typed) {
  const { crossLimitKt, known } = plan;
  const { by, maxKg, book, own } = known;
  // It may have none at the maximum weight, but for less.
  const hasBook = by !== "";
  const hasFigure = book.takeoffM > 0 || book.landingM > 0;
  const hasOwn = own.takeoffM > 0 || own.landingM > 0;
  const craft = craftOf(app, flight, plan);
  const keep = () => {
    const { minima, wrong } = minimaFrom(typed);
    const figures = figuresFrom(typed, book);
    typed.wrong = [...figures.wrong, ...wrong];
    if (typed.wrong.length > 0) {
      app.draw();
      focusField("own-" + typed.wrong[0]);
      return;
    }
    change(app, craft, figures.next, minima);
  };
  return form(
    "own",
    keep,
    h("h2", null, "Your figures for ", nb(craftName(app, flight, plan))),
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
    crossField(typed),
    minimaFields(typed),
    twoButtons(
      submit("keep-own", "Keep"),
      (hasOwn || (!hasBook && crossLimitKt > 0)) &&
        // The handbook's distances: the limit isn't one of them.
        button("drop-own", hasBook ? "Use the handbook" : "Remove them", () =>
          change(app, craft, {
            takeoffM: 0,
            landingM: 0,
            crossLimitKt: hasBook ? crossLimitKt : 0,
          }),
        ),
    ),
    keptPart(app),
  );
}

/** @param {DistancesTyped} typed */
const crossField = (typed) =>
  h(
    "div",
    { class: "crossed" },
    textField({
      id: "own-cross",
      label: "Most crosswind",
      value: typed.cross,
      hear: (text) => {
        typed.cross = text;
      },
      wrong: typed.wrong.includes("cross") ? RANGE_KT : "",
      note: "Marks a runway with more. Your own limit, or the handbook's demonstrated one.",
      unit: "kt",
      more: { inputmode: "numeric" },
    }),
  );
