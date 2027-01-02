/**
 * The sheet for what the pilot loads otherwise than the route: the fuel, the
 * people and the baggage. What these make of the flight stands above them and
 * follows as they are typed: the page has them only once they are applied.
 */

/**
 * @import {
 *   Flight,
 *   FuelUnit,
 *   LoadPicks,
 *   Loading,
 *   Plan,
 * } from "../planner.d.ts"
 */
/** @import { App } from "./types.d.ts" */
/** @import { Child } from "./dom.js" */

import { balanceWords } from "../draw/limits.js";
import { fill, h, refill } from "./dom.js";
import { Draft } from "./draft.js";
import { settleTaps } from "./frame.js";
import {
  chip,
  focusField,
  foot,
  form,
  leave,
  shownOf,
  submit,
  textField,
} from "./lengthform.js";
import { figureOf, hintOf } from "./loadwords.js";
import { button, classes, dot, goes, nb } from "./parts.js";
import { craftOf, planOf } from "./picks.js";
import { isReadyMade } from "./ready.js";
import { fuel as fuelText, fuelUnit, tenth } from "./text.js";
import { loadTiles } from "./tiles.js";
import { tripTotals } from "./trip.js";
import { overOf } from "./weight.js";

/** The most a place takes, kg, as Go has it. */
const MOST_KG = 9999;

/**
 * @typedef {object} LoadsTyped
 * @property {string} fuel
 * @property {string[]} kg by the places of Loading
 * @property {string[]} wrong the fields that can't be, by their IDs
 */

const draft = /** @type {Draft<LoadsTyped>} */ (new Draft());

const FUEL = "load-fuel";
const placeId = (/** @type {number} */ i) => `load-${i}`;

/**
 * The way to the sheet on a card: null where nothing of it can be loaded, as
 * into a plan of SimBrief's, or fuel into an aircraft without tanks.
 *
 * @param {App} app
 * @param {Plan} plan
 * @param {"fuel" | "weight"} card
 * @returns {Child}
 */
export function loadLink(app, { loading }, card) {
  const isThere =
    loading &&
    (loading.hasTanks || (card === "weight" && loading.places.length > 0));
  const what = card === "fuel" ? " the fuel" : " the loading";
  const name = `load-${card}`;
  return (
    isThere &&
    goes(name, ["Change", h("span", { class: "sr" }, what)], () =>
      openLoads(app, name),
    )
  );
}

/**
 * A figure as it stands in its field at first.
 *
 * @param {number | null} value
 */
const typedOf = (value) => (value === null ? "" : `${value}`);

/**
 * Opens the sheet for the flight shown.
 *
 * @param {App} app
 * @param {string} from the button's data-do
 */
function openLoads(app, from) {
  const shown = shownOf(app);
  if (!shown?.plan.loading) {
    return;
  }
  const { flight, plan } = shown;
  const { places, tanks } = shown.plan.loading;
  const { name, registration } = craftOf(app, flight, plan);
  const names = places.map(({ name }) => name);
  draft.open([flight.id, name, registration, names], {
    fuel: typedOf(tanks),
    kg: places.map(({ kg }) => typedOf(kg)),
    wrong: [],
  });
  const parts = {
    summary: h("div", { class: "sums", "aria-live": "polite" }),
    fillings: h("div", { class: "fillings" }),
  };
  app.sheet(
    "Fuel and loading",
    () => {
      const now = shownOf(app);
      const { typed } = draft;
      // Another aircraft may have come meanwhile, with other places.
      return now?.plan.loading &&
        flight.id === now.flight.id &&
        typed?.kg.length === now.plan.loading.places.length
        ? loadsPanel({
            ...{ app, ...now, loading: now.plan.loading, typed, from },
            ...parts,
          })
        : null;
    },
    () => leave(app, from),
  );
}

/**
 * What the sheet is of.
 *
 * @typedef {object} Of
 * @property {App} app
 * @property {Flight} flight
 * @property {Plan} plan the flight as the page has it
 * @property {Loading} loading
 * @property {LoadsTyped} typed
 * @property {string} from the button that opened it, by its data-do
 * @property {HTMLElement} summary what it makes of the flight, kept as the
 *   fillings are, so that these follow while a field stays as it is typed in
 * @property {HTMLElement} fillings
 */

/**
 * What is typed as picks, null where a field can't be, and which these are.
 *
 * @param {Of} of
 * @returns {{ loads: LoadPicks | null, wrong: string[] }}
 */
function loadsOf({ app, flight, plan, loading, typed }) {
  const { places, hasTanks, tanks, full, kgPerUnit } = loading;
  const { name, registration } = craftOf(app, flight, plan);
  const wrong = [];
  // One nobody has touched stays: a file may have more than the tanks hold, or
  // nobody may know what is in them.
  const fuel =
    typed.fuel === typedOf(tanks)
      ? tanks
      : figureOf(
          typed.fuel,
          full ?? Number.MAX_VALUE,
          flight.fuelUnit,
          kgPerUnit,
        );
  if (hasTanks && fuel === null && typed.fuel !== typedOf(tanks)) {
    wrong.push(FUEL);
  }
  const payload = places.map(({ name }, i) => {
    // An empty field is an empty seat.
    const text = typed.kg[i].trim() || "0";
    const kg = figureOf(text, MOST_KG, "kg", 1, Math.round);
    if (kg === null) {
      wrong.push(placeId(i));
    }
    return { name, kg: Math.round(kg ?? 0) };
  });
  return {
    loads: wrong.length > 0 ? null : { name, registration, fuel, payload },
    wrong,
  };
}

/**
 * The flight with other loads, and all else as picked.
 *
 * @param {Of} of
 * @param {LoadPicks} loads
 */
function loaded({ app, flight }, loads) {
  const { picks } = app.flightState(flight.id);
  return planOf(app, flight, tripTotals(app, flight), { ...picks, loads });
}

/**
 * Writes what follows from what is typed: while that can't be, what followed
 * last, paler.
 *
 * @param {Of} of
 */
function count(of) {
  const { flight, typed, summary, fillings } = of;
  const { loads } = loadsOf(of);
  summary.classList.toggle("old", loads === null);
  if (!loads) {
    return;
  }
  const plan = loaded(of, loads);
  const { loading } = plan;
  const unit = flight.fuelUnit;
  refill(summary, [
    loadTiles(flight, plan),
    loading && hintPart(plan, loading, unit),
  ]);
  const fillTo = (/** @type {number} */ amount) => {
    typed.fuel = typedOf(amount);
    const field = document.getElementById(FUEL);
    if (field instanceof HTMLInputElement) {
      field.value = typed.fuel;
    }
    count(of);
    // It is another one now, and the keys go on there.
    const now = fillings.querySelector(":checked");
    if (now instanceof HTMLElement) {
      now.focus({ preventScroll: true });
    }
  };
  fill(fillings, loading && fillingsPart(loading, unit, loads.fuel, fillTo));
}

/**
 * Takes what is typed, or says what of it can't be.
 *
 * @param {Of} of
 */
function apply(of) {
  const { loads, wrong } = loadsOf(of);
  of.typed.wrong = wrong;
  if (!loads) {
    of.app.draw();
    focusField(wrong[0]);
    return;
  }
  // As Go takes them: none where they are the route's again.
  change(of, loaded(of, loads).picks.loads);
}

/**
 * Has the page count with other loads, null for the route's.
 *
 * @param {Of} of
 * @param {LoadPicks | null} loads
 */
function change({ app, flight, from }, loads) {
  const { picks } = app.flightState(flight.id);
  if (loads) {
    picks.loads = loads;
  } else {
    delete picks.loads;
  }
  draft.drop();
  settleTaps();
  app.closeSheet();
  leave(app, from);
}

/** @param {Of} of */
function loadsPanel(of) {
  const { app, flight, plan, loading, typed } = of;
  const { name, registration } = craftOf(app, flight, plan);
  count(of);
  return form(
    "loads",
    () => apply(of),
    h("h2", null, "Loading of ", nb(registration || name)),
    of.summary,
    draft.backPart(app, "Not applied yet."),
    loading.hasTanks &&
      h("div", { class: "filled" }, fuelField(of), of.fillings),
    h(
      "div",
      { class: "grid" },
      loading.places.map(({ name }, i) =>
        textField({
          id: placeId(i),
          label: name,
          value: typed.kg[i],
          hear(text) {
            typed.kg[i] = text;
            count(of);
          },
          wrong: typed.wrong.includes(placeId(i))
            ? "A weight in kg, please."
            : "",
          unit: "kg",
          more: { inputmode: "numeric" },
        }),
      ),
    ),
    foot(
      submit("apply-loads", "Apply"),
      app.flightState(flight.id).picks.loads &&
        button(
          "drop-loads",
          isReadyMade(name) ? "As before" : "As in SkyDemon",
          () => change(of, null),
        ),
    ),
  );
}

/** @param {Of} of */
function fuelField(of) {
  const { flight, loading, typed } = of;
  const { full } = loading;
  const unit = flight.fuelUnit;
  const range =
    full === null
      ? "An amount, please."
      : `0 to ${fuelText(full, unit)}, please.`;
  return textField({
    id: FUEL,
    label: "Fuel in all tanks",
    value: typed.fuel,
    hear(text) {
      typed.fuel = text;
      count(of);
    },
    wrong: typed.wrong.includes(FUEL) ? range : "",
    unit: fuelUnit(unit),
    more: { inputmode: "decimal" },
  });
}

/**
 * The amounts a pilot fills up to, with what the flight needs first, and what
 * the maximum weight leaves only where that is less than the tanks hold.
 *
 * @param {Loading} loading
 * @param {FuelUnit} unit
 * @param {number | null} fuel what is typed
 * @param {(amount: number) => void} fill
 */
function fillingsPart({ full, least, most }, unit, fuel, fill) {
  const isLimit =
    most !== null &&
    most > 0 &&
    most >= (least ?? 0) &&
    most < (full ?? Infinity);
  /** @type {[string, string, number | null, boolean][]} */
  const all = [
    [
      "least",
      "Minimum needed",
      least,
      least !== null && least <= (full ?? Infinity),
    ],
    ["most", "Up to max. weight", most, isLimit],
    ["full", "Full tanks", full, full !== null],
  ];
  return h(
    "div",
    { class: "chips", role: "radiogroup", "aria-label": "Fill up to" },
    all.map(([id, words, amount, isThere]) =>
      amount !== null && isThere
        ? chip(
            "filling",
            id,
            [words, " ", h("b", null, fuelText(amount, unit))],
            fuel !== null && tenth(fuel) === tenth(amount),
            () => fill(amount),
          )
        : null,
    ),
  );
}

/**
 * What to do about a flight that is too heavy, or whose tanks are too small,
 * else which way it is out of its balance: its line stays, also for nothing.
 *
 * @param {Plan} plan
 * @param {Loading} loading
 * @param {FuelUnit} unit
 */
function hintPart({ weight: mass, flown }, loading, unit) {
  const what = hintOf(overOf(mass), loading, unit);
  const tilt = what ? "" : (balanceWords(flown)?.alone ?? "");
  const words = what || tilt.slice(0, 1).toUpperCase() + tilt.slice(1);
  return h(
    "p",
    { class: classes("fine look", !words && "unseen") },
    words && dot(!what && flown.balance === "tanks" ? "amber" : "red"),
    words || "\u00a0",
  );
}
