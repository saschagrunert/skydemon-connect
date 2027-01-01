/**
 * The quick flight: the direct line between two airfields by their codes, in
 * an aircraft kept on this device, to see about what it takes before SkyDemon
 * has a route. The Go part makes a file of it, as of a way back, so it is
 * opened, kept and closed as any other. Nobody looked at the airspace on its
 * way: that stands here, and as a note with the flight, see Route.direct.
 */

/** @import { QuickEnds } from "../planner.d.ts" */
/** @import { App } from "./types.d.ts" */

import { find, h, refill } from "./dom.js";
import { goToMade, hasCraft, openMade, writeCraft } from "./made.js";
import { dot } from "./parts.js";

/** @typedef {"from" | "to"} End */

/** @type {{ end: End, label: string }[]} */
const ENDS = [
  { end: "from", label: "From" },
  { end: "to", label: "To" },
];

/** The shortest code of an airfield. */
const SHORTEST = 3;

/** What the pilot has typed and picked, for as long as the page is open. */
const quick = {
  from: "",
  to: "",
  /** What is wrong with a field, "" for nothing. */
  wrong: { from: "", to: "" },
  /** The airfields of the codes, null while nobody knows them. */
  ends: /** @type {QuickEnds | null} */ (null),
  /** Whether a field was used: the rest of the form is there from then on. */
  isUsed: false,
  isBusy: false,
};

/** The form, once made: it stays, as a finger may be in it. */
let form = /** @type {HTMLFormElement | null} */ (null);

/**
 * The form for the start page, null without an aircraft to fly in.
 *
 * @param {App} app
 */
export function quickPart(app) {
  if (!hasCraft(app)) {
    return null;
  }
  form ??= made(app);
  write(app, form);
  return form;
}

/** @param {App} app */
function made(app) {
  return /** @type {HTMLFormElement} */ (
    h(
      "form",
      {
        class: "quick",
        "aria-label": "Quick flight",
        onfocusin: () => void use(app),
        /** @param {Event} event */
        onsubmit: (event) => {
          event.preventDefault();
          const { from, to } = fieldsOf(event);
          if (quick.to === "" && document.activeElement === from) {
            // The keyboard's next.
            to.focus();
            return;
          }
          void fly(app);
        },
      },
      ENDS.map(({ end, label }) => [
        end === "to" && h("span", { class: "on", "aria-hidden": "true" }, "→"),
        h("input", {
          type: "text",
          id: `quick-${end}`,
          "aria-label": `${label}, an airfield's code`,
          "aria-describedby": `quick-${end}-is`,
          placeholder: label,
          maxlength: 8,
          autocomplete: "off",
          autocapitalize: "characters",
          autocorrect: "off",
          spellcheck: "false",
          enterkeyhint: end === "from" ? "next" : "go",
          /** @param {Event} event */
          oninput: ({ target }) =>
            void type(app, end, /** @type {HTMLInputElement} */ (target).value),
        }),
      ]),
      h(
        "button",
        { class: "btn", type: "submit", "data-do": "quick" },
        h("span", null, "Quick flight"),
      ),
      ENDS.map(({ end }) =>
        h("p", { class: "is", id: `quick-${end}-is`, role: "status" }),
      ),
      h(
        "div",
        { class: "more" },
        h("div", { class: "in" }),
        h(
          "p",
          { class: "fine" },
          dot("open"),
          h("span", null, "Direct line: airspace isn't checked"),
        ),
      ),
    )
  );
}

/**
 * Writes what may have changed.
 *
 * @param {App} app
 * @param {HTMLFormElement} form
 */
function write(app, form) {
  for (const { end } of ENDS) {
    const wrong = quick.wrong[end];
    const field = fieldOf(form, end);
    if (field.value.trim().toUpperCase() !== quick[end]) {
      field.value = quick[end];
    }
    field.setAttribute("aria-invalid", String(wrong !== ""));
    const place = find(`#quick-${end}-is`, form);
    place.classList.toggle("wrong", wrong !== "");
    refill(place, wrong || (quick.ends?.[end]?.name ?? null));
  }
  form.classList.toggle("touched", quick.isUsed);
  writeCraft(app, find(".in", form), "quick-aircraft");
}

/**
 * @param {HTMLFormElement} form
 * @param {End} end
 */
const fieldOf = (form, end) =>
  /** @type {HTMLInputElement} */ (find(`#quick-${end}`, form));

/** @param {Event} event of the form */
function fieldsOf({ currentTarget }) {
  const form = /** @type {HTMLFormElement} */ (currentTarget);
  return { from: fieldOf(form, "from"), to: fieldOf(form, "to") };
}

/**
 * Has the pilot's own aircraft there as soon as a field is used: an example
 * open behind the start page is closed by that.
 *
 * @param {App} app
 */
async function use(app) {
  if (quick.isUsed && app.isOwn) {
    return;
  }
  quick.isUsed = true;
  app.draw();
  // Where the Go part didn't start app.js says so.
  await app.own().catch(() => {});
  app.draw();
}

/**
 * Takes what is typed, and says which airfields it means as soon as they are
 * known: nothing is wrong until the pilot is done.
 *
 * @param {App} app
 * @param {End} end
 * @param {string} text
 */
async function type(app, end, text) {
  const { from, to } = quick;
  quick[end] = text.trim().toUpperCase();
  if (quick.from === from && quick.to === to) {
    return;
  }
  quick.wrong[end] = "";
  if (quick.ends?.from && quick.ends.to) {
    // What was wrong is of the two together.
    quick.wrong.to = "";
  }
  if (quick.ends) {
    quick.ends = { ...quick.ends, [end]: null };
  }
  app.draw();
  if (quick[end].length >= SHORTEST) {
    // A failure is told once the pilot wants the flight.
    await look(app).catch(() => {});
    app.draw();
  }
}

/**
 * Looks the codes up. Of two asked for at once the last one counts.
 *
 * @param {App} app
 */
async function look(app) {
  const planner = await app.named();
  const { from, to } = quick;
  quick.ends = planner.ask("quickEnds", { from, to });
  return planner;
}

/**
 * Notes what is wrong with the codes, and says whether nothing is.
 *
 * @param {QuickEnds | null} ends
 */
function check(ends) {
  for (const { end } of ENDS) {
    quick.wrong[end] = ends?.[end]
      ? ""
      : quick[end] === ""
        ? "Which airfield?"
        : `No airfield ${quick[end]}`;
  }
  if (ends?.from && ends.from.id === ends.to?.id) {
    quick.wrong.to = "The same airfield";
  }
  return ENDS.every(({ end }) => quick.wrong[end] === "");
}

/**
 * Makes the flight and goes there, in place of what is open, as for one of the
 * last flights.
 *
 * @param {App} app
 */
async function fly(app) {
  if (quick.isBusy) {
    return;
  }
  quick.isBusy = true;
  const isThere = await goToMade(app, {
    busy: "Planning the quick flight",
    open: () => open(app),
    onBadCall: () => {
      quick.wrong.to = "Too near for a flight";
    },
    failed: "The quick flight couldn't be planned.",
  });
  quick.isBusy = false;
  if (isThere) {
    Object.assign(quick, { from: "", to: "", ends: null, isUsed: false });
    return;
  }
  app.draw();
  const wrong = ENDS.find(({ end }) => quick.wrong[end] !== "");
  if (form && wrong) {
    fieldOf(form, wrong.end).focus();
  }
}

/**
 * Opens it, and gives its Flight.id, "" where a code is none.
 *
 * @param {App} app
 */
async function open(app) {
  const planner = await look(app);
  const { from, to, ends } = quick;
  return check(ends) ? openMade(app, planner, "quick", { from, to }) : "";
}
