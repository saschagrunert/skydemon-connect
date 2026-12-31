/**
 * What an aircraft's page has of it in SkyDemon beside its performance: a
 * figure below its name, several beside each other.
 */

/** @import { AircraftBalance, AircraftPage, AircraftTanks, AircraftWeights, Value } from "../planner.d.ts" */
/** @import { App } from "./types.d.ts" */
/** @import { Child } from "./dom.js" */

import { limitsPart } from "./balance.js";
import { openOwnOf } from "./distancesheet.js";
import { h } from "./dom.js";
import { classes, dot, link, nb } from "./parts.js";
import { m } from "./runwaywords.js";
import { listed, number, tenth, valueText, weight } from "./text.js";

/** What stands for what SkyDemon has a place for, but nothing in it. */
export const NOT_FILLED_IN = "not filled in";

/**
 * A figure below its name.
 *
 * @param {string} name
 * @param {Child} figure null for one nobody filled in
 * @param {Child} [small] below it
 */
export const cell = (name, figure, small) =>
  h(
    "div",
    null,
    h("dt", null, name),
    h(
      "dd",
      null,
      figure === null
        ? h("span", { class: "none" }, NOT_FILLED_IN)
        : h("b", null, figure),
      small && h("small", null, small),
    ),
  );

/**
 * Several of them, nothing for none.
 *
 * @param {Child[]} parts
 * @param {string} [more] more classes
 */
export function cells(parts, more) {
  const there = parts.filter(Boolean);
  return there.length > 0 && h("dl", { class: classes("cells", more) }, there);
}

/**
 * A part of the page.
 *
 * @param {string} title
 * @param {Child[]} parts
 */
export const section = (title, ...parts) =>
  h("section", { class: "sec" }, h("h2", null, title), parts);

/**
 * What its fuel is set to. Nothing is worked out of the reserves here: the
 * names are SkyDemon's.
 *
 * @param {AircraftTanks} tanks
 */
export function fuelPart({ usable, capacity, unusable, taxi, ...reserves }) {
  const { holdingMin, finalMin, contingencyPercent, landing } = reserves;
  const has =
    holdingMin > 0 ||
    finalMin > 0 ||
    contingencyPercent > 0 ||
    landing.length > 0;
  return section(
    "Fuel",
    cells([
      cell("Usable", first(usable), usable.slice(1).map(valueText)),
      unusable.length > 0 &&
        cell(
          "Unusable",
          first(unusable),
          capacity.length > 0 && `of ${valueText(capacity[0])}`,
        ),
      cell("Taxi fuel", first(taxi)),
      holdingMin > 0 && cell("Holding", minutes(holdingMin)),
      finalMin > 0 && cell("Final reserve", minutes(finalMin)),
      contingencyPercent > 0 &&
        cell("Contingency", percent(contingencyPercent), "of the trip"),
      landing.length > 0 && cell("Landing fuel", first(landing)),
    ]),
    !has && h("p", { class: "fine" }, "No reserves are set in SkyDemon."),
  );
}

/** @param {number} of whole, or to a tenth as SkyDemon has it */
const percent = (of) =>
  `${Number.isInteger(of) ? number(of) : tenth(of)}\u00a0%`;

/** @param {Value[]} values */
const first = (values) => (values.length > 0 ? valueText(values[0]) : null);

/** @param {number} min */
const minutes = (min) => valueText({ number: min, unit: "min", text: "" });

/**
 * Its weights, and what a flight's balance is checked by.
 *
 * @param {AircraftWeights} weights
 * @param {AircraftBalance | null} balance
 * @param {HTMLElement} picture the place of the envelope, see mountCorners
 */
export function weightsPart(weights, balance, picture) {
  const { empty, maximum, payload, seatArms, tankArms } = weights;
  return h(
    "section",
    { class: classes("sec wbs", balance?.envelope && "drawn") },
    h("h2", null, "Weight and balance"),
    cells(
      [
        cell("Empty", empty && weight(empty)),
        cell("Maximum", maximum && weight(maximum)),
        payload !== null && payloadCell(payload),
      ],
      "sum",
    ),
    limitsPart(balance, picture),
    cells(
      [
        seatArms.length > 0 && cell("Seat arms", ...arms(seatArms)),
        tankArms.length > 0 && cell("Tank arms", ...arms(tankArms)),
      ],
      "arms",
    ),
  );
}

/** @param {number} kg below 0 for that much too heavy */
const payloadCell = (kg) =>
  kg < 0
    ? cell("Payload", "none", [
        dot("red"),
        `full tanks are ${weight(-kg)} too heavy`,
      ])
    : cell("Payload", weight(kg), "with full tanks, pilot included");

/**
 * @param {number[]} all
 * @returns {[string, string]}
 */
const arms = (all) => [listed(all.map(number)), "mm"];

/**
 * What it needs of a runway, and the most crosswind the pilot wants with it.
 *
 * @param {App} app
 * @param {AircraftPage} page
 */
export function fieldsPart(app, { skydemon, known, crossLimitKt }) {
  if (!skydemon || !known) {
    return null;
  }
  const { own, book } = known;
  const need = (
    /** @type {string} */ name,
    /** @type {"takeoffM" | "landingM"} */ of,
  ) =>
    cell(
      name,
      own[of] || book[of] ? m(own[of] || book[of]) : null,
      own[of] > 0 ? "yours" : book[of] > 0 && "over 50\u00a0ft",
    );
  const hasAny = own.takeoffM + own.landingM + crossLimitKt > 0 || known.by;
  return section(
    "Takeoff and landing",
    cells([
      need("Takeoff", "takeoffM"),
      need("Landing", "landingM"),
      cell(
        "Most crosswind",
        crossLimitKt > 0 ? `${crossLimitKt}\u00a0kt` : null,
      ),
    ]),
    link("own", hasAny ? "Change" : "Enter them", () =>
      openOwnOf(app, skydemon.id),
    ),
  );
}

/**
 * What a flight plan says of it.
 *
 * @param {AircraftPage} page
 */
export function flightPlanPart({ rows }) {
  const of = (/** @type {string} */ what) =>
    first(rows.find((row) => row.what === what)?.skydemon ?? []);
  const registration = of("registration");
  return section(
    "For the flight plan",
    cells([
      cell("Type", of("type")),
      cell("Registration", registration && nb(registration)),
      cell("Equipment", of("equipment")),
    ]),
  );
}
