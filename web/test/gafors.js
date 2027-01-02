/** The GAFOR that the tests answer with, of all its places, made up. */
import { readFile } from "node:fs/promises";
import { answered } from "./pilot.js";

const FORECAST =
  "https://raw.githubusercontent.com/saschagrunert/skydemon-connect/gafor/gafor.json";

export const asksForGafor = (request) => request.url() === FORECAST;

const file = new URL("../gafor/places.json", import.meta.url);
const places = JSON.parse(await readFile(file, "utf8"));

/** One that nothing is wrong with. */
export const FINE = {
  ...{ class: "C", ceilingFt: null, visibilityM: 10_000, weather: "" },
};
/** One that is closed. */
export const SHUT = {
  ...{ class: "X", ceilingFt: -200, visibilityM: 900, weather: "FRQ FG" },
};

/**
 * What the branch has: some periods of 2 hours for each place, all fine but
 * those that others has by the place's id.
 *
 * @param {string} from when the first one begins
 * @param {Record<string, object[]>} [others]
 */
export const gaforFrom = (from, others = {}, count = 23) => ({
  run: new Date(Date.parse(from) - 2 * 3600_000).toISOString(),
  from,
  hours: 2,
  places: Object.fromEntries(
    places.map(({ country, nr }) => {
      const id = country + nr;
      const all = Array.from(
        { length: count },
        (_, i) => others[id]?.[i] ?? FINE,
      );
      return [id, all];
    }),
  ),
});

/** What there is for the tests that aren't about it. */
export const ALL_FINE = answered(
  JSON.stringify(gaforFrom("2026-06-20T12:00:00Z")),
);
