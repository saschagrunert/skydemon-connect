/**
 * What a flight costs beside its other figures, and what it is made of, with
 * the way to change the rate.
 */

/** @import { Choice, Flight, FuelUnit, Plan, Rate } from "../planner.d.ts" */
/** @import { App } from "./types.d.ts" */
/** @import { Child } from "./dom.js" */
/** @import { Money } from "../draw/types.d.ts" */

import { WHOLE_FROM, isBlown } from "../draw/scene.js";
import { moneyText, moreMoney, moreMoneyText } from "../draw/words.js";
import { cell, cells, section } from "./cells.js";
import { openRate } from "./costsheet.js";
import { h } from "./dom.js";
import { dot, link, nb } from "./parts.js";
import {
  FUELS,
  amountText,
  fuelWord,
  hourText,
  lacksPrice,
  priceText,
} from "./money.js";
import { craftName, craftOf } from "./picks.js";
import { clock, fuel as fuelText, unbroken } from "./text.js";

const INCLUDED = "fuel included";

/** The most letters a phone has room for below the time. */
const LINE_LETTERS = 11;

/**
 * The line below the time: what the flight costs, and against the plan once
 * it is another one, where there is room. null without a cost.
 *
 * @param {App} app
 * @param {Choice} flown
 * @param {number | null} planned what it costs as planned, null where that is
 *   this flight, or isn't known
 * @param {Money | null} money
 */
export function costLine({ room }, { cost }, planned, money) {
  if (cost === null || !money) {
    return null;
  }
  const text = totalText(cost, money);
  const more =
    planned === null
      ? ""
      : `, ${moreMoneyText(moreMoney(cost, planned, money), money)}`;
  const hasRoom = room.tablet || (text + more).length <= LINE_LETTERS;
  return h("span", { class: "s" }, text, hasRoom && more);
}

/**
 * A cost where nothing else says what it is: without a currency in a word.
 *
 * @param {number} cost
 * @param {Money} money
 */
const totalText = (cost, money) =>
  (money.currency ? "" : "cost ") + moneyText(cost, money);

/**
 * What all flights of a trip cost, "" where that isn't known.
 *
 * @param {number | null} cost
 * @param {string} currency
 */
export const tripCost = (cost, currency) =>
  cost === null ? "" : totalText(cost, { currency, whole: cost >= WHOLE_FROM });

/**
 * The card, null where neither this aircraft nor another one of the flight
 * has a rate: it is entered on the aircraft's page then.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 * @param {Money | null} money
 * @param {boolean} inHours see isInHours
 * @returns {Child}
 */
export function costCard(app, flight, plan, money, inHours) {
  const { rate, flown } = plan;
  if (!rate || (!money && rate.hourly <= 0)) {
    return null;
  }
  const { first, second, act } = costWords(app, plan, money, inHours, {
    unit: flight.fuelUnit,
    craft: craftName(app, flight, plan),
  });
  return h(
    "section",
    { class: "card cost" },
    h(
      "div",
      { class: "over" },
      h("h2", null, "Cost"),
      link("rate", act, () => openRate(app, craftOf(app, flight, plan))),
    ),
    h(
      "p",
      { class: "verdict" },
      h(
        "b",
        null,
        flown.cost === null && !isBlown(flown) && dot("open"),
        first,
      ),
      second && h("span", null, second),
    ),
  );
}

/**
 * @param {App} app
 * @param {Plan} plan
 * @param {Money | null} money
 * @param {boolean} inHours
 * @param {{ unit: FuelUnit, craft: string }} about
 * @returns {{ first: Child, second: Child, act: string }}
 */
function costWords({ currency }, plan, money, inHours, { unit, craft }) {
  const { fuel, flown } = plan;
  const rate = /** @type {Rate} */ (plan.rate);
  const { hourly, withFuel } = rate;
  if (hourly <= 0) {
    return { first: ["No rate for ", nb(craft)], second: "", act: "Enter it" };
  }
  const anHour = hourText(hourly, currency);
  if (lacksPrice(rate)) {
    return {
      first: "No fuel price",
      second: unbroken(`${anHour} without fuel.`),
      act: "Enter it",
    };
  }
  const act = "Change";
  if (flown.cost === null || !money) {
    return { first: anHour, second: withFuel ? INCLUDED : "without fuel", act };
  }
  const time = `${clock(flown.minutes ?? 0, inHours)} at ${anHour}`;
  // It is known, and counted, also where nobody knows what is in the tanks.
  const taxi = (fuel ?? flown.needed)?.taxi ?? 0;
  const used = `${fuelText(taxi + (flown.trip ?? 0), unit)} of ${fuelWord(rate.fuel)}`;
  return {
    first: moneyText(flown.cost, money),
    second: unbroken(
      withFuel
        ? `${time}, ${INCLUDED}`
        : `${time}, and ${used}${taxi > 0 ? " with taxi" : ""} at ${priceText(rate, currency)}`,
    ),
    act,
  };
}

/**
 * What an hour of an aircraft costs, on its page.
 *
 * @param {App} app
 * @param {import("./costsheet.js").Craft} craft
 * @param {Rate} rate
 */
export function costPart(app, craft, rate) {
  const { currency } = app;
  const { hourly, withFuel, own, skydemon, fuel, price } = rate;
  const has = hourly > 0;
  /** @type {(name: string, value: number, withFuel: boolean) => Child} */
  const anHour = (name, value, withFuel) =>
    cell(
      name,
      value > 0 ? amountText(value, currency) : null,
      value > 0 && (withFuel ? INCLUDED : "without fuel"),
    );
  return section(
    "Cost",
    cells([
      anHour("An hour", hourly, withFuel),
      has &&
        !withFuel &&
        cell(
          fuel ? FUELS[fuel] : "Its fuel",
          price > 0 ? priceText(rate, currency) : null,
        ),
      own &&
        skydemon > 0 &&
        anHour("In SkyDemon", skydemon, rate.skydemonWithFuel),
    ]),
    link("rate", has ? "Change" : "Enter it", () => openRate(app, craft)),
  );
}
