/**
 * To SkyDemon: a starter aircraft of what a SimBrief plan tells, for the
 * simulator only. What the plan doesn't have stays empty, and the page
 * says what that is: nothing of it is guessed.
 */

/** @import { AircraftPage, AircraftRow, Starter } from "../planner.d.ts" */
/** @import { App } from "./types.d.ts" */

import { h } from "./dom.js";
import { AIRCRAFT_FOLDER, whereSaved } from "./handover.js";
import { button, tick } from "./parts.js";
import { CallError } from "./planner.js";
import { listed, zulu } from "./text.js";

/**
 * What a starter has or lacks.
 *
 * @typedef {AircraftRow["what"] | Starter["empty"][number]} What
 */

/** When the starters were saved, by OpenFile.id of their plans. */
const saved = /** @type {Map<string, number>} */ (new Map());
/** Those of them that went to the device's share sheet, see Saved. */
const shared = /** @type {Set<string>} */ (new Set());

/**
 * What is in it, or isn't, in words. Two of the same words are said once:
 * a starter has both weights, or its cruise with the burn.
 *
 * @type {Record<What, string>}
 */
const WORDS = {
  type: "type",
  registration: "registration",
  "empty-weight": "weights",
  "maximum-weight": "weights",
  "usable-fuel": "usable fuel",
  "taxi-fuel": "taxi fuel",
  "fuel-type": "kind of fuel",
  cruise: "cruise",
  burn: "cruise",
  equipment: "equipment",
  climb: "climb",
  descent: "descent",
  ceiling: "ceiling",
  "seat-arms": "seat arms",
  "tank-arms": "tank arms",
  limits: "balance limits",
};

/** One that is missing alone, where the other of its words is there. */
const ONE = /** @type {Partial<Record<What, string>>} */ ({
  "empty-weight": "empty weight",
  "maximum-weight": "maximum weight",
  burn: "burn in cruise",
});

/**
 * What the starter aircraft has, what it hasn't, and the file.
 *
 * @param {App} app
 * @param {AircraftPage} page with SimBrief's aircraft
 */
export function starterPanel(app, page) {
  const file = page.simbrief?.file ?? "";
  const made = starterOf(app, file);
  const own = page.skydemon;
  return h(
    "div",
    { class: "panel" },
    h("h2", null, "To SkyDemon"),
    made
      ? [
          h(
            "p",
            { class: "lead" },
            "A starter aircraft from SimBrief's values, for the simulator only. ",
            "It is called ",
            h("bdi", null, aircraftName(made, page)),
            ".",
            own && [
              " Your own ",
              h("bdi", null, own.name || own.registration),
              " stays beside it.",
            ],
          ),
          contents(made),
          saving(app, file, !own),
        ]
      : h(
          "p",
          { class: "lead" },
          "This SimBrief plan has no fuel flow in cruise, so no aircraft can be made of it.",
        ),
  );
}

/**
 * The starter of a plan, null for one no aircraft can be made of.
 *
 * @param {App} app
 * @param {string} file
 */
function starterOf(app, file) {
  try {
    return app.planner?.ask("starter", { file }) ?? null;
  } catch (error) {
    if (error instanceof CallError) {
      return null;
    }
    throw error;
  }
}

/**
 * What SkyDemon will call it: the file's name without its registration, as
 * the page shows that already.
 *
 * @param {Starter} starter
 * @param {AircraftPage} page
 */
function aircraftName({ name }, { simbrief }) {
  const whole = name.replace(/\.aircraft$/i, "");
  const last = ` (${simbrief?.registration})`;
  return whole.endsWith(last) ? whole.slice(0, -last.length) : whole;
}

/**
 * What is in it, and what the pilot fills in. The kind of fuel is neither:
 * SkyDemon takes no aircraft without one, so the file has the usual one.
 *
 * @param {Starter} starter
 */
function contents(starter) {
  const there = starter.filled.map(({ what }) => what);
  const empty = starter.empty.filter((what) => what !== "fuel-type");
  return h(
    "dl",
    { class: "fill" },
    h(
      "div",
      null,
      h("dt", null, "Filled in"),
      h("dd", null, sentence(there, empty)),
    ),
    h(
      "div",
      { class: "no" },
      h("dt", null, "Left empty"),
      h("dd", null, sentence(empty, there), ": take them from the handbook"),
    ),
    empty.length < starter.empty.length &&
      h(
        "div",
        { class: "no" },
        h("dt", null, "Kind of fuel"),
        h("dd", null, "Set to AvGas 100LL: change it if yours takes another"),
      ),
  );
}

/**
 * What is there, in words, e.g. "Type, registration, weights and cruise".
 *
 * @param {What[]} these
 * @param {What[]} others
 */
export function sentence(these, others) {
  const names = these.map((what) =>
    others.some((other) => WORDS[other] === WORDS[what])
      ? (ONE[what] ?? WORDS[what])
      : WORDS[what],
  );
  const text = listed([...new Set(names)]);
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * The button that saves the file, and what came of it.
 *
 * @param {App} app
 * @param {string} file
 * @param {boolean} main whether it is what the page is for
 */
function saving(app, file, main) {
  const at = saved.get(file);
  return [
    at !== undefined && saidDone(app, at, shared.has(file)),
    button(
      "starter-save",
      at === undefined ? "Save starter aircraft" : "Save again",
      () => save(app, file),
      { main: main && at === undefined },
    ),
  ];
}

/**
 * What was done, and what comes next: SkyDemon on a tablet takes an
 * aircraft from its cloud alone, where one on a PC puts it. An iPhone or
 * iPad sends the file as openSaved has it, but not to SkyDemon there. One
 * that went to the share sheet may be on its way to the PC by now.
 *
 * @param {App} app
 * @param {number} at
 * @param {boolean} sent whether it went to the share sheet
 */
const saidDone = (app, at, sent) =>
  h(
    "div",
    { class: "done", role: "status" },
    h(
      "p",
      null,
      tick(),
      h("span", null, sent ? "Shared " : "Saved ", h("b", null, zulu(at))),
    ),
    h(
      "p",
      { class: "next" },
      app.room.touch
        ? `${sent ? "Get it" : `${whereSaved(app)}, ${app.room.apple ? "tap it, then the share icon," : "choose it"} and send it`} to your PC. There, put it into ${AIRCRAFT_FOLDER}, start SkyDemon again, and choose Save to Cloud. Then choose Load from Cloud here.`
        : `Put it into ${AIRCRAFT_FOLDER}, and start SkyDemon again.`,
      " Fill in what is empty before you use its weight and balance.",
    ),
  );

/**
 * Makes the file and saves it.
 *
 * @param {App} app
 * @param {string} file
 */
function save(app, file) {
  if (!app.planner) {
    return;
  }
  const { answer, bytes } = app.planner.make("starter", { file });
  void app.save(answer.name, bytes).then((how) => {
    if (how === "") {
      return;
    }
    saved.set(file, Date.now());
    shared[how === "shared" ? "add" : "delete"](file);
    app.draw();
  });
}
