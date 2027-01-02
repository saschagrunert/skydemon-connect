/**
 * The weather on the way: the METARs of airports near it, as Plan.onWay has
 * them. They are marks on the map, a line below that, and all of them in a
 * sheet. Here as at the airfields nothing says that a flight can go.
 */

/** @import { Plan, WayReport } from "../planner.d.ts" */
/** @import { App } from "./types.d.ts" */
/** @import { Child } from "./dom.js" */

import { h } from "./dom.js";
import { shownOf } from "./lengthform.js";
import { skyPart } from "./minima.js";
import { dot, goes, nb } from "./parts.js";
import { isAsking, wayCame } from "./reports.js";
import { metarsBy, reportText, sentText } from "./reportwords.js";
import { zulu } from "./text.js";

const LABEL = "Weather on the way";

/** Those with something to look at. */
const marked = (/** @type {WayReport[]} */ reports) =>
  reports.filter(({ sky }) => sky.state === "look");

/**
 * The line below the map: what there is to look at, else how many METARs there
 * are. It has its place as soon as they are asked for.
 *
 * @param {App} app
 * @param {Pick<Plan, "onWay" | "asks">} plan
 * @returns {Child}
 */
export function wayLine(app, plan) {
  if (!plan.onWay) {
    return null;
  }
  const { reports } = plan.onWay;
  if (reports.length === 0) {
    if (isAsking("way")) {
      return "Getting METARs on the way";
    }
    return wayCame(plan) ? "No METAR on the way came" : null;
  }
  const [first, ...others] = marked(reports);
  const words = first
    ? `${first.metar.station} on the way: ${first.sky.marks[0].words}`
    : `${reports.length} ${reports.length > 1 ? "METARs" : "METAR"} on the way`;
  return [
    first && dot("amber"),
    goes(
      "on-way",
      [words, others.length > 0 && `, ${others.length} more`],
      () => openWay(app),
    ),
  ];
}

/**
 * Opens the sheet with all of them.
 *
 * @param {App} app
 */
export const openWay = (app) => app.sheet(LABEL, () => panel(app));

/**
 * @param {App} app
 * @returns {Child}
 */
function panel(app) {
  const reports = shownOf(app)?.plan.onWay?.reports ?? [];
  return h(
    "div",
    { class: "panel" },
    h("h2", null, LABEL),
    reports.length > 0
      ? h(
          "ol",
          { class: "on-way" },
          reports.map((one) => h("li", null, stationPart(one))),
        )
      : h("p", null, "There is none any more."),
    h(
      "p",
      { class: "fine" },
      "Of airports within 20\u00a0NM of your route, up to 3\u00a0hours ahead. ",
      metarsBy(),
    ),
  );
}

/**
 * All of one of them.
 *
 * @param {WayReport} report
 * @returns {Child}
 */
export const stationPart = (report) => [
  h("h3", null, report.metar.station, " ", nb(report.metar.name)),
  h(
    "p",
    { class: "where" },
    `After ${report.nm}\u00a0NM, about ${zulu(report.at)}, ${report.off}\u00a0NM off your route`,
  ),
  skyPart(report),
  h("p", { class: "report" }, reportText(report.metar)),
  sentText(report.metar),
];
