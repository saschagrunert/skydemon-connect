/**
 * The example's flight with all its choices, as made with the page, see
 * internal/webplan/gensite: so it answers for picks before the Go part is
 * there, by the figures that has.
 */

/** @import { Choice, Flight, Question } from "../planner.d.ts" */
/** @import { DrawnFlight } from "../draw/types.d.ts" */

import { loaded } from "./load.js";
import { picksBeside } from "./planner.js";

/**
 * What a choice is called, which its question decides.
 *
 * @typedef {Pick<
 *   Choice,
 *   "id" | "name" | "short" | "sub" | "note" | "planned" | "plan" | "plain"
 * >} Row
 */

/**
 * example.json: each choice is one of rows and one of flown, by their
 * indexes, in the list of its question for the picks beside.
 *
 * @typedef {{
 *   flight: Flight,
 *   rows: Row[],
 *   flown: Omit<Choice, keyof Row>[],
 *   choices: Record<Question, Record<string, [number, number][]>>,
 * }} Sample
 */

/** @type {Promise<DrawnFlight | null> | null} */
let example = null;

/** Loads the example, null where it doesn't come: then the next call asks again. */
export const loadExample = () =>
  (example ??= loaded("example.json")
    .then(async (response) => drawnOf(await response.json()))
    .catch(() => (example = null)));

/**
 * The flight as the drawing takes it: the same picks give the same list, as
 * the Go part's do, see Planner.choices.
 *
 * @param {Sample} sample
 * @returns {DrawnFlight}
 */
function drawnOf({ flight, rows, flown, choices }) {
  /** @type {Map<string, Choice[]>} */
  const lists = new Map();
  return {
    ...flight,
    windOf: null,
    choices(question, picks) {
      const beside = picksBeside(flight, question, picks).join("|");
      const key = question + " " + beside;
      const list =
        lists.get(key) ??
        choices[question][beside].map(([row, by]) => ({
          ...rows[row],
          ...flown[by],
        }));
      lists.set(key, list);
      return list;
    },
  };
}
