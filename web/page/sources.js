/**
 * Whose the data of a flight is, in one line at the foot of the plan page that
 * opens at a tap. What to beware of stands where the data is.
 */

/** @import { Plan } from "../planner.d.ts" */
/** @import { App } from "./types.d.ts" */
/** @import { Child } from "./dom.js" */

import { LICENCE, OPENAIP } from "./bigprofile.js";
import { chartOwners } from "./charted.js";
import { h } from "./dom.js";
import { fold } from "./fold.js";
import { addressOf } from "./load.js";
import { away, classes, nb } from "./parts.js";
import { rainCredit } from "./rain.js";
import { hasReports, whoseReports } from "./reportwords.js";
import { CC_BY, OPEN_METEO } from "./windsheet.js";
import { creditWords } from "./windwords.js";

/** @typedef {{ text: string, url: string }} Source */

/**
 * @param {App} app
 * @param {Plan} plan
 * @param {boolean} isWindy whether the flight is counted in a forecast
 * @param {Source | null} notams whose those shown are, null for none
 */
export const sourcesPart = (app, plan, isWindy, notams) =>
  fold(app, "sources", {
    tag: "div",
    of: "",
    isAlways: true,
    head: (open) => open("Sources"),
    more: h("dl", null, rowsOf(plan, isWindy, notams).map(row)),
  });

/**
 * Whose something is. What a sheet of paper doesn't have needs no source there.
 *
 * @typedef {{ what: string, whose: Child, isPrinted?: boolean }} Row
 */

/** @param {Row} row */
const row = ({ what, whose, isPrinted = true }) =>
  h(
    "div",
    { class: classes(!isPrinted && "unprinted") },
    h("dt", null, what),
    h("dd", null, whose),
  );

/** The licence that several are under. */
const byLicence = () => [", ", away(CC_BY, "CC\u00a0BY\u00a04.0")];

/**
 * @param {Plan} plan
 * @param {boolean} isWindy
 * @param {Source | null} notams
 * @returns {Row[]}
 */
function rowsOf({ fields, points, onWay }, isWindy, notams) {
  /** @type {(Row | false)[]} */
  const rows = [
    isWindy && {
      what: "Weather data",
      whose: [
        away(OPEN_METEO, "Open-Meteo.com"),
        // A name like ICON-D2 stays on one line.
        creditWords(fields)
          .split(/(ICON-\w+)/)
          .map((some, i) => (i % 2 ? nb(some) : some)),
        byLicence(),
      ],
    },
    (hasReports(fields) || Boolean(onWay?.reports.length)) && {
      what: "METAR and TAF",
      whose: whoseReports(),
    },
    notams !== null && {
      what: "NOTAMs",
      whose: away(notams.url, notams.text),
      isPrinted: false,
    },
    {
      what: "Airspace, frequencies, reporting points",
      whose: [
        "© ",
        away(OPENAIP, "openAIP"),
        ", ",
        away(LICENCE, "CC\u00a0BY-NC\u00a04.0"),
      ],
    },
    {
      what: "Obstacles, IFR waypoints",
      whose: ["© ", away("https://aip.dfs.de/datasets/", "DFS"), byLicence()],
    },
    { what: "Chart", whose: chartOwners(), isPrinted: false },
    { what: "Rain radar", whose: rainCredit(), isPrinted: false },
    {
      what: "GAFOR",
      whose: [
        "calculated by SkyDemonConnect, not official, from ICON-D2 ",
        rainCredit(),
      ],
      isPrinted: false,
    },
    {
      what: "Airfields, runways",
      whose: away("https://ourairports.com", "OurAirports"),
      isPrinted: false,
    },
    points.some(({ kind }) => kind === "Town") && {
      what: "Towns",
      whose: ["© ", away("https://www.geonames.org", "GeoNames"), byLicence()],
    },
    {
      what: "Ground",
      whose: ["Copernicus DEM, ", away(addressOf("notice.txt"), "its notice")],
      isPrinted: false,
    },
  ];
  return rows.filter((one) => one !== false);
}
