/**
 * The sheet for the pilot's own figures of an aircraft: its distances, as its
 * handbook has them for one weight, which count instead of those known here,
 * and the most crosswind the pilot wants with it. Below stand the pilot's
 * weather minima, which are for all aircraft.
 */

/** @import { Known, Minima, OwnOf } from "../planner.d.ts" */
/** @import { App } from "./types.d.ts" */

import { isSameCraft } from "./carry.js";
import { h } from "./dom.js";
import { Draft } from "./draft.js";
import { settleTaps } from "./frame.js";
import {
  focusField,
  foot,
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
} from "./lengthform.js";
import { minimaFields, minimaFrom, minimaTyped } from "./minima.js";
import { button, nb } from "./parts.js";
import { aircraftOf, craftOf } from "./picks.js";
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

/**
 * The aircraft whose figures they are, with those known.
 *
 * @typedef {object} CraftOwn
 * @property {Pick<OwnOf, "name" | "registration">} craft
 * @property {Known} known
 * @property {number} crossLimitKt
 */

const draft = /** @type {Draft<DistancesTyped>} */ (new Draft());

/**
 * Only what the pilot changed is kept: of the rest another tab may have kept
 * other figures since the sheet opened.
 *
 * @param {DistancesTyped} typed
 * @param {Exclude<keyof DistancesTyped, "wrong">} field
 */
const isChanged = (typed, field) => typed[field] !== draft.filled?.[field];

const TASKS = /** @type {const} */ ([
  ["takeoff", "takeoffM", "Takeoff over 50\u00a0ft"],
  ["landing", "landingM", "Landing from 50\u00a0ft"],
]);

/**
 * Opens the form for the pilot's own figures of the aircraft flown.
 *
 * @param {App} app
 */
export const openOwn = (app) =>
  openFigures(app, () => {
    const shown = shownOf(app);
    return (
      shown && {
        craft: craftOf(app, shown.flight, shown.plan),
        known: shown.plan.known,
        crossLimitKt: shown.plan.crossLimitKt,
      }
    );
  });

/**
 * The same of an aircraft on its own page.
 *
 * @param {App} app
 * @param {string} id Aircraft.id
 */
export const openOwnOf = (app, id) =>
  openFigures(app, () => {
    const craft = aircraftOf(app.state.list, id);
    const page =
      craft &&
      app.planner?.ask("aircraft", {
        ...{ aircraft: id, file: "", flight: "", picks: {} },
        ...{ beside: "", levelFt: null, power: "" },
      });
    return craft && page?.known
      ? { craft, known: page.known, crossLimitKt: page.crossLimitKt }
      : null;
  });

/**
 * @param {App} app
 * @param {() => CraftOwn | null} ask asks anew, null once it is gone
 */
function openFigures(app, ask) {
  const shown = ask();
  if (!shown) {
    return;
  }
  const { craft, crossLimitKt, known } = shown;
  const { own, book } = known;
  const text = (/** @type {number} */ figure) =>
    figure > 0 ? String(figure) : "";
  draft.open([craft.name, craft.registration], {
    takeoff: text(own.takeoffM || book.takeoffM),
    landing: text(own.landingM || book.landingM),
    cross: text(crossLimitKt),
    ...minimaTyped(app.mine().minima),
    wrong: [],
  });
  app.sheet(
    "Your own figures",
    () => {
      const now = ask();
      const { typed } = draft;
      return now && typed && ownPanel(app, now, typed);
    },
    () => leave(app, "own"),
  );
}

/**
 * Keeps the pilot's own figures of an aircraft, 0 for one there is none
 * of, and goes back to the page. What isn't said stays as it is kept.
 *
 * @param {App} app
 * @param {Pick<OwnOf, "name" | "registration">} craft
 * @param {Partial<Omit<OwnOf, "name" | "registration">>} next
 * @param {Minima[]} [minima] those of all aircraft
 */
function change(app, { name, registration }, next, minima) {
  const isDone = keepOwn(app, ({ distances, ...others }) => {
    const isIts = (/** @type {OwnOf} */ one) =>
      isSameCraft(one, { name, registration });
    const {
      takeoffM = 0,
      landingM = 0,
      crossLimitKt = 0,
    } = { ...distances.find(isIts), ...next };
    return {
      distances: [
        ...distances.filter((one) => !isIts(one)),
        ...(takeoffM > 0 || landingM > 0 || crossLimitKt > 0
          ? [{ name, registration, takeoffM, landingM, crossLimitKt }]
          : []),
      ],
      ...others,
      ...(minima && { minima }),
    };
  });
  if (!isDone) {
    app.draw();
    return;
  }
  draft.drop();
  settleTaps();
  app.closeSheet();
  leave(app, "own");
}

/**
 * The distances and the limit as typed, 0 for none, without what the pilot
 * left as it was, and which of them can't be one.
 *
 * @param {DistancesTyped} typed
 * @param {Known["book"]} book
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
      ...(isChanged(typed, "takeoff") && { takeoffM: takeoffM ?? 0 }),
      ...(isChanged(typed, "landing") && { landingM: landingM ?? 0 }),
      ...(isChanged(typed, "cross") && { crossLimitKt: cross ?? 0 }),
    },
    wrong: ["takeoff", "landing", "cross"].filter(
      (_, i) => [takeoffM, landingM, cross][i] === null,
    ),
  };
}

/**
 * @param {App} app
 * @param {CraftOwn} shown
 * @param {DistancesTyped} typed
 */
function ownPanel(app, { craft, known, crossLimitKt }, typed) {
  const { by, maxKg, book, own } = known;
  // It may have none at the maximum weight, but for less.
  const hasBook = by !== "";
  const hasFigure = book.takeoffM > 0 || book.landingM > 0;
  const hasOwn = own.takeoffM > 0 || own.landingM > 0;
  const keep = () => {
    const { minima, wrong } = minimaFrom(typed);
    const figures = figuresFrom(typed, book);
    typed.wrong = [...figures.wrong, ...wrong];
    if (typed.wrong.length > 0) {
      app.draw();
      focusField("own-" + typed.wrong[0]);
      return;
    }
    const isOther =
      isChanged(typed, "ceiling") || isChanged(typed, "visibility");
    change(app, craft, figures.next, isOther ? minima : undefined);
  };
  return form(
    "own",
    keep,
    h("h2", null, "Your figures for ", nb(craft.registration || craft.name)),
    h(
      "p",
      { class: "lead" },
      hasBook
        ? `${by}, ${hasFigure ? "unless you enter another one" : `which has none at ${weightText(maxKg)}`}. One of yours counts with general rules for the rest.`
        : "No handbook of this aircraft is here. Enter what yours says: general rules do the rest.",
    ),
    draft.backPart(app, "Not kept yet."),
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
    keptPart(app),
    foot(
      submit("keep-own", "Keep"),
      (hasOwn || (!hasBook && crossLimitKt > 0)) &&
        // The handbook's distances: the limit isn't one of them.
        button("drop-own", hasBook ? "Use the handbook" : "Remove them", () =>
          change(app, craft, {
            takeoffM: 0,
            landingM: 0,
            ...(!hasBook && { crossLimitKt: 0 }),
          }),
        ),
    ),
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
