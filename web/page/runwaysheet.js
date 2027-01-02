/**
 * The sheet with the runways of an airfield: which one is taken, its
 * condition and how its figure comes about, and the pilot's own runway.
 */

/**
 * @import {
 *   EndSums,
 *   MyRunway,
 *   PlanField,
 * } from "../planner.d.ts"
 */
/** @import { App, FieldPicked } from "./types.d.ts" */
/** @import { Child } from "./dom.js" */

import { alternateName } from "./alternate.js";
import { compass, galePart } from "./compass.js";
import { h } from "./dom.js";
import { freeSheet, holdSheet, settleTaps } from "./frame.js";
import {
  chip,
  focusField,
  form,
  keepOwn,
  keptPart,
  leave,
  lengthField,
  metresOf,
  RANGE,
  shownOf,
  submit,
  textField,
  twoButtons,
} from "./lengthform.js";
import { button, classes, dot, link, nb } from "./parts.js";
import { countedWords } from "./reportwords.js";
import {
  GROUNDS,
  hintWords,
  isDeclaredLess,
  isOverCross,
  leftWords,
  m,
  needed,
  otherCross,
  otherWind,
  runwayName,
  sentence,
  startOf,
  tailDot,
  windAt,
  windWords,
} from "./runwaywords.js";
import { counted, number, signed, unbroken } from "./text.js";
import { farWords } from "./windwords.js";

// ---- What is picked

/** @type {Omit<FieldPicked, "at">} */
const NOTHING = { end: "", state: "" };

/**
 * What is picked for an airfield, "" for nothing.
 *
 * @param {App} app
 * @param {Pick<PlanField, "role" | "airfield">} field
 */
export function pickedAt(app, { role, airfield }) {
  const picked = app.flightState(app.state.flight).fields[role];
  return picked?.at === airfield.id ? picked : NOTHING;
}

/**
 * @param {App} app
 * @param {PlanField} field
 * @param {Partial<typeof NOTHING>} change
 */
function pick(app, field, change) {
  const { fields } = app.flightState(app.state.flight);
  const next = { ...pickedAt(app, field), ...change };
  if (next.end || next.state) {
    fields[field.role] = { ...next, at: field.airfield.id };
  } else {
    delete fields[field.role];
  }
  holdSheet();
  app.draw();
}

// ---- The runway of an airfield

/** How many runways are listed at first where there are more. */
const FEW = 4;

/**
 * What the sheet shows: of which airfield, whether all of its runways, and
 * the pilot's own one as it is being typed in, null for the list.
 */
const sheet = {
  role: /** @type {PlanField["role"]} */ ("from"),
  isAll: false,
  own: /** @type {RunwayTyped | null} */ (null),
};

/**
 * @typedef {object} RunwayTyped
 * @property {string} length
 * @property {string} name
 * @property {MyRunway["surface"]} surface
 * @property {"" | "length" | "name"} wrong what can't be
 */

/**
 * Opens the runways of an airfield.
 *
 * @param {App} app
 * @param {PlanField["role"]} role
 */
export function openRunway(app, role) {
  const field = fieldOf(app, role);
  if (!field) {
    return;
  }
  const { sums } = field;
  Object.assign(sheet, { role, isAll: false });
  // Without any there is only this to do.
  sheet.own = sums.ends.length === 0 ? typedOf(app, field) : null;
  app.sheet(
    `Runway at ${alternateName(field.airfield)}`,
    () => {
      const now = fieldOf(app, sheet.role);
      return (
        now && (sheet.own ? typePanel(app, now, sheet.own) : list(app, now))
      );
    },
    () => leave(app, "runway-" + sheet.role),
    () => heard(app),
  );
}

/**
 * @param {App} app
 * @param {PlanField["role"]} role
 */
const fieldOf = (app, role) =>
  shownOf(app)?.plan.fields.find((field) => field.role === role) ?? null;

/**
 * What a screen reader is told as something is picked: the sheet covers the
 * page's own words.
 *
 * @param {App} app
 */
function heard(app) {
  const field = sheet.own ? null : fieldOf(app, sheet.role);
  const end = field?.sums.ends[0];
  return field && end
    ? `${runwayName(end)}: ${end.needM > 0 ? `needs ${needed(end, " to ")} of ${m(end.availableM)}, ${leftOf(end)}` : unbroken(end.reason)}${isOverCross(field) ? ", crosswind over your limit" : ""}`
    : "";
}

/** @param {EndSums} end */
const leftOf = (end) => `${m(Math.abs(end.leftM))} ${leftWords(end)}`;

/** Why it is this runway. */
const WHY = {
  picked: "You picked it.",
  own: "It is your own.",
  planned: "SimBrief plans it.",
  wind: "The wind favours it.",
  longest: "It is the longest.",
  ahead: "It has more of the wind from ahead.",
  "": "",
};

/**
 * The runways to pick from, the condition of the one taken, and its sum.
 *
 * @param {App} app
 * @param {PlanField} field
 */
function list(app, field) {
  const { airfield, sums, code } = field;
  const [taken] = sums.ends;
  const all = inOrder(sums.ends);
  const shown = sheet.isAll || all.length <= FEW + 2 ? all : fewOf(field);
  const hasOwn = all.some(({ own }) => own);
  // Without a reason its name alone says something only beside a compass.
  const hasLead = taken && (sums.why !== "" || windAt(field) !== null);
  return h(
    "div",
    { class: "panel strips" },
    h("h2", null, "Runway at ", nb(alternateName(airfield))),
    airPart(field, hasLead && whyPart(app, field, taken)),
    h(
      "div",
      { class: "all-ends", role: "radiogroup", "aria-label": "Runway" },
      shown.map((end) =>
        endRow(field, end, end === taken, () =>
          pick(app, field, { end: end.name }),
        ),
      ),
    ),
    h(
      "div",
      { class: "others" },
      shown.length < all.length &&
        link(
          "all-runways",
          `${counted(all.length - shown.length, "more runway")}`,
          () => {
            sheet.isAll = true;
            freeSheet();
            app.draw();
          },
        ),
      code &&
        link(
          "own-runway",
          hasOwn ? "Change yours" : "Enter another one",
          () => {
            settleTaps();
            sheet.own = typedOf(app, field);
            freeSheet();
            app.draw();
          },
        ),
    ),
    groundPart(app, field),
    taken && taken.steps.length > 0 && sumPart(field, taken),
    h(
      "p",
      { class: "fine" },
      [
        field.air && "Directions are true, not magnetic.",
        farWords([field]),
        all.length > 0 && countedWords(field),
        taken?.needM && sums.source && sentence(sums.source),
        taken?.needM && sums.assumed.map(sentence).join(" "),
        field.role === "from" &&
          taken &&
          taken.thresholdM > 0 &&
          !taken.own &&
          startOf("from", taken) === 0 &&
          `The ${m(taken.thresholdM)} before the displaced threshold count for a takeoff. That is right with arrows on them, not with chevrons or crosses.`,
        all.some((end) => isDeclaredLess(field.role, end)) &&
          "Where less of a runway is declared, that counts.",
        all.some(({ own }) => !own) &&
          "Length, displaced thresholds, surface and slope are by OurAirports and DFS, which lack some: check them in the AIP.",
      ]
        .filter(Boolean)
        .join(" "),
    ),
  );
}

/**
 * The wind with its compass, beside why it is this runway.
 *
 * @param {PlanField} field
 * @param {Child} lead
 */
function airPart(field, lead) {
  const wind = windAt(field);
  return wind
    ? h(
        "div",
        { class: "aired" },
        compass(field, wind),
        h(
          "div",
          null,
          galePart(wind),
          field.changes && h("p", { class: "note" }, field.changes),
          lead,
        ),
      )
    : lead;
}

/**
 * @param {App} app
 * @param {PlanField} field
 * @param {EndSums} taken
 */
const whyPart = (app, field, taken) =>
  h(
    "p",
    { class: "lead" },
    `${runwayName(taken)}. ${WHY[field.sums.why]}`.trimEnd(),
    field.sums.why === "picked" && [
      " ",
      link("runway-auto", "Choose for me", () => pick(app, field, { end: "" })),
    ],
  );

/**
 * The runway's condition, with what the forecast has to say.
 *
 * @param {App} app
 * @param {PlanField} field
 */
function groundPart(app, field) {
  const { state } = pickedAt(app, field);
  const hint = hintWords(field, state);
  // With rain or snow forecast, that it is dry is for the pilot to say.
  const unsaid = hint ? "" : "dry";
  return [
    h("h3", { id: "on-it" }, "Runway condition"),
    hint && h("p", { class: "note" }, dot("open"), h("span", null, hint)),
    h(
      "div",
      { class: "chips", role: "radiogroup", "aria-labelledby": "on-it" },
      GROUNDS.map(([id, words]) =>
        chip("ground", id, words, id === (state || unsaid), () =>
          pick(app, field, { state: id === unsaid ? "" : id }),
        ),
      ),
    ),
  ];
}

/**
 * The runways by their numbers, so that a pick moves none: the one taken
 * comes first from the Go part.
 *
 * @param {EndSums[]} ends
 */
const inOrder = (ends) =>
  [...ends].sort(
    (a, b) =>
      Number(b.own) - Number(a.own) ||
      (a.name < b.name ? -1 : Number(a.name > b.name)),
  );

/**
 * Those of many to show at first: the one taken, the pilot's own, the best
 * in this wind, and those with the most wind from ahead, else the longest.
 * Their condition changes neither.
 *
 * @param {PlanField} field
 */
function fewOf({ best: favoured, sums }) {
  const [taken, ...others] = sums.ends;
  const best = others.sort(
    (a, b) =>
      Number(b.own) - Number(a.own) ||
      Number(b.name === favoured) - Number(a.name === favoured) ||
      (b.headKt ?? 0) - (a.headKt ?? 0) ||
      b.lengthM - a.lengthM,
  );
  return inOrder([taken, ...best.slice(0, FEW - 1)]);
}

/**
 * A runway to pick, with how much of it there is to land on.
 *
 * @param {PlanField} field
 * @param {EndSums} end
 * @param {boolean} isTaken
 * @param {() => void} act
 */
function endRow(field, end, isTaken, act) {
  const { role, best } = field;
  const { name, own, lengthM, thresholdM, availableM, surface } = end;
  const { needM, verdict } = end;
  const over = h("span", { class: "sr" }, ", over your limit for crosswind");
  const other = otherCross(field, end, over);
  const isNamed = name !== "" && name !== "yours";
  const long =
    (role !== "from" && thresholdM > 0) || isDeclaredLess(role, end)
      ? `${number(availableM)} of ${m(lengthM)}`
      : m(lengthM);
  const what = `${long} ${surface || "surface not known"}${own ? ", yours" : ""}`;
  return h(
    "label",
    { class: "strip-of" },
    h("input", {
      type: "radio",
      name: "runway",
      value: name,
      checked: isTaken,
      // One without a number can't be told from another such one.
      disabled: name === "",
      onchange: act,
    }),
    h(
      "b",
      null,
      h("span", { class: "end" }, isNamed ? name : "?"),
      isNamed &&
        name === best &&
        h("small", null, "best", h("span", { class: "sr" }, " in this wind")),
    ),
    h(
      "span",
      { class: "made" },
      what,
      h(
        "small",
        null,
        tailDot(end),
        windWords(field, end, over),
        otherWind(field, end),
      ),
      other && h("small", null, other),
    ),
    needM > 0
      ? h(
          "span",
          { class: classes("to", verdict === "short" && "lacking") },
          h(
            "b",
            null,
            verdict !== "ok" && dot(verdict === "short" ? "red" : "amber"),
            m(Math.abs(end.leftM)),
          ),
          h(
            "small",
            null,
            verdict === "tight" ? "left, tight" : leftWords(end),
          ),
        )
      : h("small", { class: "why" }, unbroken(end.reason)),
  );
}

/**
 * How the figure comes about, line by line, up to what is left.
 *
 * @param {PlanField} field
 * @param {EndSums} end
 */
function sumPart({ role }, end) {
  const { steps, thresholdM, availableM } = end;
  return [
    h("h3", null, "What it needs"),
    h(
      "ul",
      { class: "tally" },
      steps.map(({ text, m: metres, total }) =>
        line(
          unbroken(text),
          total ? m(metres) : `${signed(metres)}\u00a0m`,
          total && "all",
        ),
      ),
      line(
        isDeclaredLess(role, end)
          ? "Declared"
          : role !== "from" && thresholdM > 0
            ? "There is, from the threshold on"
            : "There is",
        m(availableM),
        "all",
      ),
    ),
  ];
}

/**
 * @param {string} words
 * @param {string} figure
 * @param {string | false} more
 */
const line = (words, figure, more) =>
  h("li", { class: more }, h("span", null, words), h("b", null, figure));

// ---- The pilot's own runway

/** What it can be of. */
const SURFACES = /** @type {[MyRunway["surface"], string][]} */ ([
  ["paved", "Paved"],
  ["grass", "Grass"],
  ["", "Not known"],
  ["snow", "Snow or ice"],
]);

/** @param {EndSums | undefined} end */
const isSnowy = (end) => end?.surface === "snow" || end?.surface === "ice";

/**
 * What the form starts with: the pilot's own runway, else the one taken, as
 * a runway is often only shorter than it is told here.
 *
 * @param {App} app
 * @param {PlanField} field
 * @returns {RunwayTyped}
 */
function typedOf(app, { code, sums }) {
  const own = ownRunway(app, code);
  if (own) {
    const { name, surface, lengthM } = own;
    return { name, surface, length: String(lengthM), wrong: "" };
  }
  /** @type {EndSums | undefined} */
  const end = sums.ends[0];
  const isHard = ["asphalt", "concrete", "paved"].includes(end?.surface ?? "");
  return {
    name: end?.name ?? "",
    length: end ? String(end.lengthM) : "",
    // There is no figure for snow or ice: as not known it would count as grass.
    surface: isSnowy(end)
      ? "snow"
      : isHard
        ? "paved"
        : end?.surface === "grass"
          ? "grass"
          : "",
    wrong: "",
  };
}

/**
 * @param {App} app
 * @param {string} code
 */
const ownRunway = (app, code) =>
  app.mine().runways.find((one) => one.code === code) ?? null;

/** A runway's number, as the Go part takes it. */
const NUMBER = /^(0?[1-9]|[12]\d|3[0-6])[A-Z]?$/;

/**
 * Keeps the pilot's own runway of the airfield, or takes it away with null,
 * and shows the list again, where there is one.
 *
 * @param {App} app
 * @param {PlanField} field
 * @param {MyRunway | null} mine
 */
function change(app, field, mine) {
  const { code } = field;
  const isDone = keepOwn(app, ({ runways, ...others }) => ({
    ...others,
    runways: [
      ...runways.filter((one) => one.code !== code),
      ...(mine ? [mine] : []),
    ],
  }));
  // Another one picked before gives way to it.
  pick(app, field, { end: "" });
  if (isDone) {
    toList(app);
  }
}

/**
 * From the form back to the list, or out of the sheet where that is empty.
 *
 * @param {App} app
 */
function toList(app) {
  settleTaps();
  freeSheet();
  sheet.own = null;
  if (fieldOf(app, sheet.role)?.sums.ends.length) {
    app.draw();
  } else {
    app.closeSheet();
    leave(app, "runway-" + sheet.role);
  }
}

/**
 * Keeps what is typed, or says what of it can't be.
 *
 * @param {App} app
 * @param {PlanField} field
 * @param {RunwayTyped} typed
 */
function keep(app, field, typed) {
  const { surface } = typed;
  const name = typed.name.trim().toUpperCase();
  const lengthM = metresOf(typed.length);
  const isNamed = name === "" || NUMBER.test(name);
  typed.wrong = lengthM === null ? "length" : isNamed ? "" : "name";
  if (lengthM === null || typed.wrong) {
    app.draw();
    focusField("own-" + typed.wrong);
  } else {
    change(app, field, { code: field.code, name, lengthM, surface });
  }
}

/**
 * The form for the pilot's own runway.
 *
 * @param {App} app
 * @param {PlanField} field
 * @param {RunwayTyped} typed
 */
function typePanel(app, field, typed) {
  const { airfield, code } = field;
  const isKept = ownRunway(app, code) !== null;
  return form(
    "strips",
    () => keep(app, field, typed),
    h("h2", null, "Your runway at ", nb(alternateName(airfield))),
    h(
      "p",
      { class: "lead" },
      "For one that isn't listed, or that is shorter than listed. It counts for every flight from or to here.",
    ),
    h(
      "div",
      { class: "grid" },
      lengthField({
        id: "own-length",
        label: "Length",
        value: typed.length,
        hear: (text) => {
          typed.length = text;
        },
        wrong: typed.wrong === "length" ? RANGE : "",
      }),
      textField({
        id: "own-name",
        label: "Number, for the wind",
        value: typed.name,
        hear: (text) => {
          typed.name = text;
        },
        wrong: typed.wrong === "name" ? "As 08 or 26L, or none." : "",
        more: {
          maxlength: 3,
          placeholder: "e.g. 08",
          autocapitalize: "characters",
        },
      }),
    ),
    h("h3", { id: "made-of" }, "Surface"),
    h(
      "div",
      { class: "chips", role: "radiogroup", "aria-labelledby": "made-of" },
      // Snow or ice only where the runway is listed as such.
      SURFACES.filter(
        ([id]) => id !== "snow" || field.sums.ends.some(isSnowy),
      ).map(([id, words]) =>
        chip("surface", id, words, id === typed.surface, () => {
          typed.surface = id;
        }),
      ),
    ),
    twoButtons(
      submit("keep-runway", "Keep"),
      isKept
        ? button("drop-runway", "Remove it", () => change(app, field, null))
        : button("back-runway", "Back", () => toList(app)),
    ),
    h(
      "p",
      { class: "fine" },
      "For a landing, a displaced threshold listed for this number is taken off: one that isn't listed, take off yourself. A surface not known counts as grass.",
    ),
    keptPart(app),
  );
}
