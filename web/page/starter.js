/**
 * To SkyDemon: a starter aircraft of what a SimBrief plan tells, for the
 * simulator only. What the plan doesn't have stays empty, and the page
 * says what that is: nothing of it is guessed.
 */

/** @import { AircraftPage, AircraftRow, Starter } from "../planner.d.ts" */
/** @import { App } from "./types.d.ts" */

import { h } from "./dom.js";
import { AIRCRAFT_FOLDER } from "./handover.js";
import { button, link, tick } from "./parts.js";
import { CallError } from "./planner.js";
import { listed, zulu } from "./text.js";

/**
 * What a starter has or lacks.
 *
 * @typedef {AircraftRow["what"] | Starter["empty"][number]} What
 */

/** What became of the starters, by OpenFile.id of their plans. */
const handed = /** @type {Map<string, { how: string, at: number }>} */ (
  new Map()
);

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
          handOver(app, file, made.name, !own),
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
 * The buttons that hand the file over, and what came of it. SkyDemon on a
 * tablet takes an aircraft from its cloud, so a share sheet is only a way
 * to the PC.
 *
 * @param {App} app
 * @param {string} file
 * @param {string} name
 * @param {boolean} main whether it is what the page is for
 */
function handOver(app, file, name, main) {
  const done = handed.get(file);
  const options = { main: main && !done };
  /** @param {"shared" | "saved"} how */
  const act = (how) => () => void hand(app, file, how);
  return [
    done && saidDone(app, done),
    app.shares(name)
      ? [
          button(
            "starter-share",
            done ? "Send it again" : "Send it to your PC",
            act("shared"),
            options,
          ),
          link("starter-save", "Save the file instead", act("saved"), "save"),
        ]
      : button(
          "starter-save",
          done ? "Save again" : "Save starter aircraft",
          act("saved"),
          options,
        ),
  ];
}

/**
 * What was done, and what comes next.
 *
 * @param {App} app
 * @param {{ how: string, at: number }} done
 */
const saidDone = ({ room }, { how, at }) =>
  h(
    "div",
    { class: "done", role: "status" },
    h("p", null, tick(), h("span", null, `${how} `, h("b", null, zulu(at)))),
    h(
      "p",
      { class: "next" },
      room.touch
        ? `On your PC, put it into ${AIRCRAFT_FOLDER}, and start SkyDemon again. Then choose Save to Cloud there, and Load from Cloud here.`
        : `Put it into ${AIRCRAFT_FOLDER}, and start SkyDemon again.`,
      " Fill in what is empty before you use its weight and balance.",
    ),
  );

/**
 * Makes the file and hands it over, in a tap.
 *
 * @param {App} app
 * @param {string} file
 * @param {"shared" | "saved"} how
 */
async function hand(app, file, how) {
  if (!app.planner) {
    return;
  }
  const { answer, bytes } = app.planner.make("starter", { file });
  const done = await app.hand(answer.name, bytes, how);
  if (done) {
    handed.set(file, {
      how: done === "shared" ? "Sent" : "Saved",
      at: Date.now(),
    });
    app.draw();
  }
}
