/**
 * The METAR and the TAF of an airfield below its compass: what they say in
 * plain words, by the Go part, and at a tap their texts as sent. These are
 * another's texts, and are only ever set as text.
 */

/** @import { FieldReport, PlanField } from "../planner.d.ts" */
/** @import { Child } from "./dom.js" */

import { h } from "./dom.js";
import { away, dot } from "./parts.js";
import { listed, zulu } from "./text.js";

/** Whose they are. */
const METARS_EU = "https://metars.eu/";

/** Those opened, by the airfield and what happens there, for this visit. */
const opened = /** @type {Set<string>} */ (new Set());

/**
 * The reports to show at an airfield, those of one station together.
 *
 * @param {PlanField} field
 */
const reportsOf = ({ metar, taf }) => [metar, taf].flatMap((one) => one ?? []);

/** @param {PlanField[]} fields */
export const hasReports = (fields) =>
  fields.some((field) => reportsOf(field).length > 0);

/**
 * The reports of an airfield, closed as long as nobody opened them.
 *
 * @param {PlanField} field
 */
export function reportsPart(field) {
  const all = reportsOf(field);
  if (all.length === 0) {
    return null;
  }
  const { role, airfield } = field;
  const place = `${role} ${airfield.id}`;
  return h(
    "details",
    {
      class: "reports",
      open: opened.has(place),
      /** @param {Event} event */
      ontoggle({ target }) {
        const { open } = /** @type {HTMLDetailsElement} */ (target);
        opened[open ? "add" : "delete"](place);
      },
    },
    h(
      "summary",
      { "data-do": "reports-" + role },
      all.map((report, i) => [
        report.station !== all[i - 1]?.station && whereLine(report),
        h("span", { class: "report" }, reportText(report), " "),
      ]),
      h("span", { class: "sr" }, "As sent"),
    ),
    h(
      "div",
      { class: "sent" },
      all.map(({ sent }) =>
        h(
          "p",
          null,
          sent.map(({ text, now }) => [
            h(
              "span",
              { class: now && "now" },
              now &&
                field.at !== null &&
                h("span", { class: "sr" }, `At ${zulu(field.at)}: `),
              text,
            ),
            " ",
          ]),
        ),
      ),
    ),
  );
}

/**
 * What a report says, in plain words.
 *
 * @param {FieldReport} report
 * @returns {Child}
 */
export const reportText = ({ head, said }) => [
  h("span", { class: "which" }, `${head}: `),
  factsOf(said),
];

/**
 * A METAR as sent.
 *
 * @param {FieldReport} report
 */
export const sentText = ({ sent }) =>
  h("p", { class: "as-sent" }, sent.map(({ text }) => text).join(" "));

/**
 * What a report says of now, each fact by itself, and behind them what it
 * says of later, or doesn't tell. What only has a meaning with the fact before
 * it stays with that, as gusts do.
 *
 * @param {string} said
 */
function factsOf(said) {
  const [now, ...later] = said.split(/\. (?=[A-Z])/);
  const facts = now.split(/, (?!gusts |\d{3}° to )/);
  return [
    h(
      "span",
      { class: "facts-now" },
      facts.map((fact, i) => [
        i > 0 && h("span", { class: "sr comma" }, ", "),
        h("span", { class: "fact" }, fact),
      ]),
    ),
    later.length > 0 && [
      h("span", { class: "sr comma" }, ". "),
      " ",
      later.join(". "),
    ],
  ];
}

/**
 * Whose a report is, where the airfield has none of its own.
 *
 * @param {FieldReport} report
 */
const whereLine = ({ station, name, nm, counts }) =>
  nm !== null &&
  h(
    "span",
    { class: "where" },
    `${name ? `${name} (${station})` : station}, ${nm}\u00a0NM away`,
    !counts && ", not counted",
    " ",
  );

/**
 * What a report's wind changes: that it counts, being worse than the model's,
 * that another one has too much crosswind, and that one may need more for a
 * time, or have that.
 *
 * @param {PlanField} field
 * @param {Child} other see otherCross
 * @returns {Child}
 */
export function worseWords({ worse, forATime, crossForATime }, other) {
  const [first, ...later] = [worse, forATime, crossForATime].map(
    (one) =>
      one &&
      h(
        "span",
        { class: "says" },
        dot(one.clear ? "amber" : "open"),
        one.words,
      ),
  );
  return [first, other && h("span", { class: "says" }, other), later];
}

/** What the bar beside a part of a TAF is, only seen while one is open. */
export const barKey = (/** @type {PlanField[]} */ fields) =>
  fields.some(({ taf }) => taf?.sent.some(({ now }) => now)) && [
    h(
      "span",
      { class: "now-key" },
      h("i"),
      "TAF at the takeoff or the landing",
    ),
    " ",
  ];

/** Whose the reports are. */
export const whoseReports = () => ["NOAA, by ", away(METARS_EU, "metars.eu")];

/**
 * What of the reports isn't as elsewhere on the page.
 *
 * @param {PlanField[]} fields
 * @returns {Child}
 */
export const reportNote = (fields) =>
  hasReports(fields) && "METAR and TAF: clouds above ground.";

/**
 * Whose the METARs are, and the TAFs where there are some.
 *
 * @param {boolean} [hasTAF]
 * @returns {Child[]}
 */
export const metarsBy = (hasTAF = false) => [
  `METARs ${hasTAF ? "and TAFs " : ""}of `,
  whoseReports(),
  ", clouds above ground.",
];

/**
 * By what the figures of an airfield's runways are, "" for the model alone.
 *
 * @param {PlanField} field
 */
export function countedWords({ air, metar, taf }) {
  const all = [
    taf?.counts && "the TAF",
    metar?.counts && "a METAR of about that time",
  ].filter((one) => typeof one === "string");
  return air && all.length > 0
    ? `Each runway counts the ${all.length > 1 ? "worst" : "worse"} of ${listed([air.model, ...all])}.`
    : "";
}

/**
 * Whom METARs and TAFs are asked of, and with what.
 *
 * @returns {Child}
 */
export const askedWords = () => [
  "METAR and TAF are from ",
  away(METARS_EU, "metars.eu"),
  ", which has them from NOAA. It gets the codes of your airfields and alternates, and of airports near them and your route.",
];
