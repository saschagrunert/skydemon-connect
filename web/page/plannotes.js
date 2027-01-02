/**
 * What the plan page tells beside its figures: what is to be checked, and how
 * the runways are.
 */

/** @import { Flight, Note, Plan } from "../planner.d.ts" */
/** @import { App } from "./types.d.ts" */
/** @import { Child } from "./dom.js" */

import { h } from "./dom.js";
import { goToPart } from "./fold.js";
import { isOfSimBrief } from "./handover.js";
import { closuresOf, toNotams } from "./notams.js";
import { dot, forms, goes, tick } from "./parts.js";
import { isCounted } from "./picks.js";
import { runwaysLine } from "./runways.js";
import { pickedAt } from "./runwaysheet.js";
import { groundState, runwaysState } from "./state.js";
import { listed, weight as weightText } from "./text.js";
import { terrainWords } from "./terrain.js";
import { otherMaximum } from "./weight.js";

/** What a note of a SimBrief plan may only confirm: that its aircraft, its
 * power, its loads and its alternate were taken, as the page shows anyway. */
const SHOWN = new Set(["aircraft", "cruise", "fuel", "alternate"]);

/**
 * What to tell of a flight, what to check first, without what the box for
 * its missing aircraft says, and what the page shows anyway.
 *
 * @param {Flight} flight
 * @param {Plan} plan
 * @returns {Note[]}
 */
export function notesOf(flight, plan) {
  const said = isCounted(plan) ? null : missingNote(flight, plan);
  const isShown = (/** @type {Note} */ { code, check }) =>
    !check && SHOWN.has(code) && isOfSimBrief(flight, plan);
  const notes = [...maximumNote(plan), ...plan.notes].filter(
    // That of the runways has a line of its own.
    (note) => note !== said && note.code !== "runway" && !isShown(note),
  );
  return notes.sort((a, b) => Number(b.check) - Number(a.check));
}

/**
 * Which aircraft SimBrief planned with, where none here is it.
 *
 * @param {Flight} flight
 * @param {Plan} plan
 */
const missingNote = ({ unknown }, { notes }) =>
  unknown === "cruise" ? null : notes.find(({ code }) => code === "aircraft");

/**
 * What to check where SimBrief's aircraft may weigh more, or less. The Go
 * part has a longer note of its own where they are far apart.
 *
 * @param {Plan} plan
 * @returns {Note[]}
 */
function maximumNote({ weight, notes }) {
  if (notes.some(({ code }) => code === "weight")) {
    return [];
  }
  const other = weight && otherMaximum(weight);
  return weight?.maxKg && other
    ? [
        {
          code: "weight",
          text: `SimBrief's maximum is ${weightText(other)}, yours ${weightText(weight.maxKg)}`,
          check: true,
        },
      ]
    : [];
}

/**
 * What the note of the runways says in the one line of a phone: "EDKB 90 m
 * too short. EDFE tight.", and of several only which: "EDKB and EDEL too
 * short." The section below has by how much. What it says of the crosswind
 * stays, see runwaysLine.
 *
 * @param {string} text
 */
function brief(text) {
  const lacking = / is [\d,]+ m too short\. ?/;
  const parts = text.split(lacking);
  const rest = /** @type {string} */ (parts.pop());
  const short =
    parts.length > 1
      ? `${listed(parts)} too short. `
      : text.slice(0, text.length - rest.length).replace(" is ", " ");
  return short + rest.replace(/ (?:is|are) (?=(?:tight|too short)\.)/, " ");
}

/**
 * That the flight is below the ground, "" for not: first of the notes that are
 * there, which then have a line less. Where there are none only the drawing says
 * it, below itself, as no altitude picked may move the page.
 *
 * @param {App} app
 * @param {Plan} plan
 */
export function groundNote(app, plan) {
  // On a big screen it stands right beside them.
  return !app.room.big && groundState(plan) === "red"
    ? (terrainWords(plan)?.brief ?? "")
    : "";
}

/**
 * What comes before all notes: that an airfield or its runway is closed by a
 * NOTAM, with the way there.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 * @returns {Child[]}
 */
export function firstNotes(app, flight, plan) {
  /** @type {Map<string, string>} once where a flight starts and ends at one */
  const shut = new Map();
  closuresOf(app, flight, plan).forEach((words, i) => {
    if (words) {
      shut.set(plan.fields[i].airfield.id, words);
    }
  });
  return [...shut].map(([id, words]) =>
    h(
      "p",
      null,
      dot(),
      h("span", null, `${words} at ${id} `, toNotams(id, "barred")),
    ),
  );
}

/**
 * The line of the runways, above the notes, see runwaysLine.
 *
 * @param {App} app
 * @param {Flight} flight
 * @param {Plan} plan
 * @returns {Child}
 */
export function runwaysNote(app, flight, plan) {
  // A phone has a tile for it, where its aircraft is known.
  if (
    isCounted(plan)
      ? !app.room.big
      : !plan.fields.some(({ sums }) => sums.ends[0]?.needM)
  ) {
    return null;
  }
  const { text, less, least, mark } = runwaysLine(
    plan,
    (field) =>
      field.dry || (field.hint !== "" && pickedAt(app, field).state === ""),
  );
  // One that is closed isn't fine, see firstNotes.
  const isFine =
    runwaysState(plan) === "ok" &&
    closuresOf(app, flight, plan).every((words) => words === "");
  return h(
    "p",
    { class: "strip-line" },
    mark ? dot(mark) : isFine && tick(),
    h(
      "span",
      null,
      forms(app.room.tablet ? text : brief(text), brief(less)),
      h("span", { class: "tiny" }, brief(least)),
    ),
    goes("to-runways", "Runways", () => goToPart("runways")),
  );
}
