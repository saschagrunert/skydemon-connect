/**
 * The sheet for what an hour of an aircraft costs the pilot, which counts
 * instead of what SkyDemon has, and for the price of its fuel where that
 * comes on top.
 */

/** @import { Aircraft, FuelPrice, Rate } from "../planner.d.ts" */
/** @import { App } from "./types.d.ts" */

import { isSameCraft } from "./carry.js";
import { h } from "./dom.js";
import { Draft } from "./draft.js";
import { settleTaps } from "./frame.js";
import {
  chip,
  focusField,
  foot,
  form,
  keepOwn,
  keptPart,
  submit,
  textField,
} from "./lengthform.js";
import {
  CURRENCIES,
  amountOf,
  amountText,
  fuelWord,
  hasLargePrices,
  symbolOf,
  usualPer,
} from "./money.js";
import { button, nb } from "./parts.js";

/** @typedef {Pick<Aircraft, "id" | "name" | "registration">} Craft */

/**
 * @typedef {object} RateTyped
 * @property {string} hourly
 * @property {boolean} withFuel
 * @property {string} price
 * @property {FuelPrice["per"]} per
 * @property {string} currency
 * @property {string[]} wrong which of the fields can't be
 */

const draft = /** @type {Draft<RateTyped>} */ (new Draft());

/**
 * What an aircraft costs, null where it isn't here any more.
 *
 * @param {App} app
 * @param {Craft} craft
 */
function rateOf({ planner, state }, { id }) {
  const isHere = state.list.aircraft.some((one) => one.id === id);
  const page =
    isHere &&
    planner?.ask("aircraft", {
      ...{ aircraft: id, file: "", flight: "", picks: {} },
      ...{ beside: "", levelFt: null, power: "" },
    });
  return page ? page.rate : null;
}

/**
 * Opens the form for what an aircraft costs.
 *
 * @param {App} app
 * @param {Craft} craft
 */
export function openRate(app, craft) {
  const rate = rateOf(app, craft);
  if (!rate) {
    return;
  }
  const { currency } = app;
  draft.open([craft.id], {
    hourly: typedOf(rate.hourly),
    withFuel: rate.withFuel,
    price: typedOf(rate.price),
    per: rate.price > 0 ? rate.per : usualPer(currency),
    currency,
    wrong: [],
  });
  app.sheet(
    "Cost of the aircraft",
    () => {
      const now = rateOf(app, craft);
      const { typed } = draft;
      return now && typed && ratePanel(app, craft, now, typed);
    },
    () => leave(app),
  );
}

/**
 * An amount as it stands in its field at first, "" for none.
 *
 * @param {number} value
 */
const typedOf = (value) => (value > 0 ? `${value}` : "");

/**
 * Goes on with the page, at the button the sheet was opened by.
 *
 * @param {App} app
 */
function leave(app) {
  app.draw();
  const found = document.querySelector('[data-do="rate"]');
  if (found instanceof HTMLElement) {
    found.focus({ preventScroll: true });
  }
}

/**
 * Keeps what an aircraft costs the pilot, null for what SkyDemon has, with a
 * price of its fuel, null for the one there is, and goes back to the page.
 *
 * @param {App} app
 * @param {Craft} craft
 * @param {Pick<Rate, "hourly" | "withFuel"> | null} own
 * @param {FuelPrice | null} price at 0 for none any more
 */
function change(app, craft, own, price) {
  const { name, registration } = craft;
  const isDone = keepOwn(app, ({ rates, prices, ...others }) => ({
    ...others,
    rates: [
      ...rates.filter((one) => !isSameCraft(one, craft)),
      ...(own ? [{ name, registration, ...own }] : []),
    ],
    prices: price
      ? [
          ...prices.filter(({ fuel }) => fuel !== price.fuel),
          ...(price.price > 0 ? [price] : []),
        ]
      : prices,
  }));
  if (!isDone) {
    app.draw();
    return;
  }
  draft.drop();
  settleTaps();
  app.closeSheet();
  leave(app);
}

/**
 * Keeps what is typed, or says what of it can't be.
 *
 * @param {App} app
 * @param {Craft} craft
 * @param {Rate} rate
 * @param {RateTyped} typed
 */
function keep(app, craft, rate, typed) {
  const { withFuel, per, currency } = typed;
  // One nobody has touched stays as it is: "180.125" is no 180,125.
  /** @type {(text: string, before: number, isLarge: boolean) => number | null} */
  const amount = (text, before, isLarge) =>
    text === typedOf(before) ? before : amountOf(text, isLarge);
  const hourly = amount(typed.hourly, rate.hourly, true);
  const price = withFuel
    ? 0
    : amount(typed.price, rate.price, hasLargePrices(currency));
  typed.wrong = [];
  if (hourly === null) {
    typed.wrong.push("hourly");
  }
  if (price === null) {
    typed.wrong.push("price");
  }
  if (hourly === null || price === null) {
    app.draw();
    focusField("rate-" + typed.wrong[0]);
    return;
  }
  // Also the usual one: abroad, 240 euros are no 240 pounds.
  app.changeCurrency(currency);
  const isSkyDemons =
    hourly === rate.skydemon && withFuel === rate.skydemonWithFuel;
  change(
    app,
    craft,
    hourly > 0 && !isSkyDemons ? { hourly, withFuel } : null,
    withFuel ? null : { fuel: rate.fuel, price, per },
  );
}

const WRONG = "An amount, please.";

/**
 * @param {App} app
 * @param {Craft} craft
 * @param {Rate} rate
 * @param {RateTyped} typed
 */
function ratePanel(app, craft, rate, typed) {
  const { own, skydemon } = rate;
  const symbol = symbolOf(typed.currency);
  return form(
    "rate",
    () => keep(app, craft, rate, typed),
    h("h2", null, "Cost of ", nb(craft.registration || craft.name)),
    h(
      "p",
      { class: "lead" },
      "It counts for the flight time alone, without taxi.",
    ),
    draft.backPart(app, "Not kept yet."),
    h(
      "div",
      { class: "grid" },
      textField({
        id: "rate-hourly",
        label: "An hour of flight",
        value: typed.hourly,
        hear: (text) => {
          typed.hourly = text;
        },
        wrong: typed.wrong.includes("hourly") ? WRONG : "",
        note:
          own && skydemon > 0
            ? `Yours. SkyDemon has ${amountText(skydemon, app.currency)}.`
            : "",
        unit: symbol,
        more: { inputmode: "decimal" },
      }),
      currencyPart(app, typed),
    ),
    h(
      "div",
      { class: "chips", role: "radiogroup", "aria-label": "The fuel" },
      [true, false].map((withFuel) =>
        chip(
          "with-fuel",
          String(withFuel),
          withFuel ? "Fuel included" : "Fuel extra",
          typed.withFuel === withFuel,
          () => {
            typed.withFuel = withFuel;
            app.draw();
          },
        ),
      ),
    ),
    !typed.withFuel && pricePart(rate, typed, symbol),
    keptPart(app),
    foot(
      submit("keep-rate", "Keep"),
      own &&
        button("drop-rate", skydemon > 0 ? "Use SkyDemon's" : "Remove it", () =>
          change(app, craft, null, null),
        ),
    ),
  );
}

/**
 * The currency, for all that is said of money here.
 *
 * @param {App} app
 * @param {RateTyped} typed
 */
const currencyPart = (app, typed) =>
  selectField(
    "rate-currency",
    "Currency",
    ["", ...CURRENCIES].map((one) => [one, one || "None"]),
    typed.currency,
    (value) => {
      typed.currency = value;
      app.draw();
    },
  );

/**
 * The price of its fuel, which all aircraft with the same have.
 *
 * @param {Rate} rate
 * @param {RateTyped} typed
 * @param {string} symbol
 */
const pricePart = ({ fuel }, typed, symbol) =>
  h(
    "div",
    { class: "grid" },
    textField({
      id: "rate-price",
      label: `Price of ${fuel ? fuelWord(fuel) : "its fuel"}`,
      value: typed.price,
      hear: (text) => {
        typed.price = text;
      },
      wrong: typed.wrong.includes("price") ? WRONG : "",
      unit: symbol,
      more: { inputmode: "decimal" },
    }),
    selectField("rate-per", "Per", UNITS, typed.per, (value) => {
      typed.per = value === "USG" ? "USG" : "L";
    }),
  );

const UNITS = [
  ["L", "litre"],
  ["USG", "US gallon"],
];

/**
 * A field to pick one of a list.
 *
 * @param {string} id
 * @param {string} label
 * @param {string[][]} options each its value and its words
 * @param {string} picked
 * @param {(value: string) => void} hear
 */
function selectField(id, label, options, picked, hear) {
  const list = h(
    "select",
    { id, onchange: () => hear(list.value) },
    options.map(([value, words]) =>
      h("option", { value, selected: value === picked }, words),
    ),
  );
  return h("div", { class: "typed" }, h("label", { for: id }, label), list);
}
