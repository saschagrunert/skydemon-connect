/**
 * Airfields near the destination, on the fuel's card of a flight without an
 * alternate: how far each is, whether the fuel gets there with the reserves, and
 * how much runway it leaves. They are only told: the alternate is SkyDemon's to
 * plan.
 */

/** @import { FuelUnit, Nearby, NearbyWeather, Plan } from "../planner.d.ts" */
/** @import { App } from "./types.d.ts" */
/** @import { Child } from "./dom.js" */
/** @import { GoingOn } from "./trip.js" */

import { isLittle } from "../draw/scene.js";
import { h, s } from "./dom.js";
import { nearFacts } from "./facts.js";
import { shownOf } from "./lengthform.js";
import { skyPart } from "./minima.js";
import { classes, dot, goes, heard, nb, sign, tick } from "./parts.js";
import { metarsBy, reportText, sentText } from "./reportwords.js";
import { m, sentence } from "./runwaywords.js";
import { fuelState } from "./state.js";
import { distance, fuel as fuelText, listed, zulu } from "./text.js";

/** What the sheet with their reports is called. */
const LABEL = "Weather nearby";

/**
 * Null without any.
 *
 * @param {App} app
 * @param {Plan} plan
 * @param {object} about see About of fuel.js
 * @param {FuelUnit} about.unit
 * @param {boolean} about.isWindy
 * @param {GoingOn | null} about.goingOn
 * @returns {Child}
 */
export function nearbyPart(app, plan, { unit, isWindy, goingOn }) {
  const { nearby } = plan;
  if (nearby.length === 0) {
    return null;
  }
  // Without refuelling a later flight has less than its own file says.
  const isSure = fuelState(plan) === "ok" && !goingOn;
  // The row has its place before the reports come, and is there for all.
  const isAired = hasWeather(nearby);
  return h(
    "div",
    { class: "near" },
    h("h3", null, "Alternates nearby"),
    h(
      "ul",
      { class: classes("nearby", isAired && "aired-too") },
      nearby.map((one) =>
        chip(app, one, unit, isSure, isAired && skyOf(one.weather)),
      ),
    ),
    isAired &&
      h(
        "p",
        { class: "reports-there" },
        goes("nearby-weather", "METAR and TAF there", () =>
          app.sheet(LABEL, () => panel(app)),
        ),
      ),
    h("p", { class: "fine" }, nearbyWords(nearby, isWindy)),
  );
}

/**
 * @param {App} app
 * @param {Nearby} one
 * @param {FuelUnit} unit
 * @param {boolean} isSure whether the flight itself has enough, and nothing
 *   about its fuel is open
 * @param {Child} sky its weather, in a row of its own
 */
function chip(app, one, unit, isSure, sky) {
  const { airfield, facts, nm, track, leftM, lengthM, tight } = one;
  const { value, than } = fuelOf(one);
  const isShort = than !== "" && value < 0;
  const isLow = isShort || isLittle(one);
  const size = fuelText(Math.abs(value), unit);
  return h(
    "li",
    null,
    h("b", null, airfield.id),
    h("span", { class: "called" }, h("bdi", null, airfield.name)),
    h("span", null, pointer(track), distance(nm)),
    h(
      "span",
      null,
      isLow ? dot() : than === "the minimum" && (isSure ? tick() : dot("open")),
      than
        ? heard(
            `${isShort ? "−" : "+"}${size}`,
            `${size} ${isShort ? "below" : "above"} ${than}`,
          )
        : size,
    ),
    h(
      "span",
      null,
      tight ? dot() : sign("landing"),
      leftM === null
        ? heard(m(lengthM), `runway ${m(lengthM)} long`)
        : heard(
            m(leftM),
            `${m(leftM)} of runway left${tight ? ", tight" : ""}`,
          ),
    ),
    sky,
    facts && nearFacts(app, airfield, facts),
  );
}

/** @param {Nearby[]} nearby */
const hasWeather = (nearby) => nearby.some(({ weather }) => weather !== null);

/**
 * The weather at one of them, marked as that on the way is: what is below the
 * minima, a disc where nothing of it is, and a ring where nobody knows.
 *
 * @param {NearbyWeather | null} weather
 */
function skyOf(weather) {
  const { state, marks } = weather?.sky ?? { state: "unknown", marks: [] };
  const [first] = marks;
  const said = {
    look: marks.map(({ words }) => words).join(", "),
    fine: "weather not below the minima",
    unknown: "weather not known",
  }[state];
  const kind = /** @type {const} */ ({
    look: "amber",
    fine: "none",
    unknown: "open",
  })[state];
  return h(
    "span",
    null,
    dot(kind),
    // "thunderstorm" has no room.
    heard(
      first ? first.words.split(" ")[0].replace("thunder", "") : "weather",
      said,
    ),
  );
}

/**
 * The reports of all of them.
 *
 * @param {App} app
 * @returns {Child}
 */
function panel(app) {
  const nearby = shownOf(app)?.plan.nearby ?? [];
  return h(
    "div",
    { class: "panel" },
    h("h2", null, LABEL),
    hasWeather(nearby)
      ? h(
          "ol",
          { class: "on-way" },
          nearby.map((one) => h("li", null, weatherPart(one))),
        )
      : h("p", null, "There is none any more."),
    h("p", { class: "fine" }, metarsBy(true)),
  );
}

/**
 * @param {Nearby} one
 * @returns {Child}
 */
function weatherPart({ airfield, weather }) {
  const reports = [weather?.metar, weather?.taf].flatMap((one) => one ?? []);
  const [first] = reports;
  const from =
    first && first.nm !== null
      ? `, by ${first.name || first.station} ${distance(first.nm)} from there`
      : "";
  return [
    h("h3", null, airfield.id, " ", nb(airfield.name)),
    weather && h("p", { class: "where" }, `About ${zulu(weather.at)}${from}`),
    weather && skyPart(weather),
    reports.length > 0
      ? reports.map((report) => [
          h("p", { class: "report" }, reportText(report)),
          sentText(report),
        ])
      : h("p", null, dot("open"), "No METAR or TAF"),
  ];
}

/**
 * The figure of an airfield's fuel, and than what it is more, or less below 0:
 * "" for what it takes to get there, where nobody knows what is aboard.
 *
 * @param {Nearby} one
 */
const fuelOf = ({ spare, left, fuel }) =>
  spare !== null
    ? { value: spare, than: "the minimum" }
    : left !== null
      ? { value: left, than: "empty tanks" }
      : { value: fuel, than: "" };

/**
 * What the figures are, and what nobody has looked at.
 *
 * @param {Nearby[]} nearby
 * @param {boolean} isWindy whether the flight is counted in a forecast
 */
export function nearbyWords(nearby, isWindy) {
  const [first] = nearby;
  const fuel = {
    "the minimum": "Fuel above the minimum",
    "empty tanks": "Fuel left there",
    "": "Fuel to get there",
  }[fuelOf(first).than];
  const runway = first.leftM === null ? "length of the runway" : "runway left";
  const isKnown = nearby.every(({ facts }) => facts?.hours?.words);
  const isStill = isWindy && nearby.some(({ wind }) => !wind);
  const all = [
    !hasWeather(nearby) && "weather",
    "airspace",
    !isKnown && "permission",
  ].filter((one) => one !== false);
  const unchecked = `${listed(all)} ${all.length > 1 ? "aren't" : "isn't"} checked`;
  return (
    `${fuel}${isStill ? " in still air" : ""} and ${runway}, dry and without ` +
    `wind. ${sentence(unchecked)}`
  );
}

/**
 * Which way it is, north up.
 *
 * @param {number} track
 */
export const pointer = (track) =>
  s(
    "svg",
    { class: "pointer", viewBox: "0 0 16 16", "aria-hidden": "true" },
    s("path", {
      d: "M8 1.5 13 14 8 11.2 3 14z",
      transform: `rotate(${track} 8 8)`,
    }),
  );
