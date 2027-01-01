/**
 * The pasted route, below the quick flight: a route another program has as
 * text, such as Navigraph Charts or a flight plan, opened in an aircraft kept
 * on this device. The Go part reads the text and makes the file. The page says
 * what it read before it opens that, and which words it left out, as nobody
 * would see afterwards that a point is missing.
 */

/** @import { RouteText } from "../planner.d.ts" */
/** @import { App } from "./types.d.ts" */

import { find, h, refill } from "./dom.js";
import { goToMade, hasCraft, openMade, writeCraft } from "./made.js";
import { dot } from "./parts.js";
import { readAs, rowsOf, unknownAs, wrongOf } from "./pastewords.js";

/** How long nobody types until the text is read, in ms. */
const PAUSE = 250;

/** What the pilot has pasted, for as long as the page is open. */
const paste = {
  text: "",
  /** What the page read in that, null until it did. */
  read: /** @type {RouteText | null} */ (null),
  /** What is wrong with it, once wanted, "" for nothing. */
  wrong: "",
  /** Whether the field was used: the rest of the form is there from then on. */
  isUsed: false,
  isBusy: false,
};

/** The form, once made: it stays, as a finger may be in it. */
let form = /** @type {HTMLFormElement | null} */ (null);
let pause = 0;

/**
 * The form for the start page, null without an aircraft to fly in.
 *
 * @param {App} app
 */
export function pastePart(app) {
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
        class: "quick paste",
        "aria-label": "Pasted route",
        onfocusin: () => void use(app),
        /** @param {Event} event */
        onsubmit: (event) => {
          event.preventDefault();
          void fly(app);
        },
      },
      h("textarea", {
        id: "paste-text",
        "aria-label": "Route as text, e.g. EDKB TAU EDFE",
        "aria-describedby": "paste-is paste-unknown",
        placeholder: "Or paste a route",
        rows: 1,
        autocomplete: "off",
        autocapitalize: "characters",
        autocorrect: "off",
        spellcheck: "false",
        enterkeyhint: "go",
        /** @param {Event} event */
        oninput: ({ target }) =>
          type(app, /** @type {HTMLTextAreaElement} */ (target).value),
        /** @param {KeyboardEvent} event */
        onkeydown: (event) => {
          if (event.key === "Enter" && !event.isComposing) {
            event.preventDefault();
            void fly(app);
          }
        },
      }),
      h(
        "button",
        { class: "btn", type: "submit", "data-do": "paste" },
        h("span", null, "Open route"),
      ),
      h("p", { class: "is", id: "paste-is", role: "status" }),
      h("p", { class: "is wrong", id: "paste-unknown", role: "status" }),
      h(
        "div",
        { class: "more" },
        h("div", { class: "in" }),
        h(
          "p",
          { class: "fine" },
          dot("open"),
          h("span", null, "Pasted route: airspace isn't checked"),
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
  const { text, read, wrong } = paste;
  const field = fieldOf(form);
  if (field.value !== text) {
    field.value = text;
  }
  field.rows = rowsOf(text);
  field.setAttribute("aria-invalid", String(wrong !== ""));
  const place = find("#paste-is", form);
  place.classList.toggle("wrong", wrong !== "");
  refill(place, wrong || (read && readAs(read)) || null);
  refill(find("#paste-unknown", form), (read && unknownAs(read)) || null);
  form.classList.toggle("touched", paste.isUsed);
  writeCraft(app, find(".in", form), "paste-aircraft");
}

/** @param {HTMLFormElement} form */
const fieldOf = (form) =>
  /** @type {HTMLTextAreaElement} */ (find("#paste-text", form));

/**
 * Has the pilot's own aircraft there as soon as the field is used, as the quick
 * flight has.
 *
 * @param {App} app
 */
async function use(app) {
  if (paste.isUsed && app.isOwn) {
    return;
  }
  paste.isUsed = true;
  app.draw();
  // Where the Go part didn't start app.js says so.
  await app.own().catch(() => {});
  app.draw();
}

/**
 * Takes what is typed or pasted, and reads it once that is over.
 *
 * @param {App} app
 * @param {string} text
 */
function type(app, text) {
  paste.text = text;
  paste.read = null;
  paste.wrong = "";
  app.draw();
  clearTimeout(pause);
  pause = window.setTimeout(() => {
    // A failure is told once the pilot wants the flight.
    void look(app).then(
      () => app.draw(),
      () => {},
    );
  }, PAUSE);
}

/**
 * Reads the text, which may have changed until the airfields are there.
 *
 * @param {App} app
 */
async function look(app) {
  const planner = await app.named();
  const { text } = paste;
  paste.read = text.trim() === "" ? null : planner.ask("routeText", { text });
  return planner;
}

/**
 * Makes the flight and goes there. Words left out that the page hasn't shown
 * yet stop it once: another tap opens the route without them.
 *
 * @param {App} app
 */
async function fly(app) {
  if (paste.isBusy) {
    return;
  }
  clearTimeout(pause);
  paste.isBusy = true;
  const isSeen = paste.read !== null;
  const isThere = await goToMade(app, {
    busy: "Opening the pasted route",
    open: async () => {
      const planner = await look(app);
      const { text, read } = paste;
      paste.wrong = wrongOf(read);
      const isNew = !isSeen && (read?.unknown.length ?? 0) > 0;
      return paste.wrong || isNew
        ? ""
        : openMade(app, planner, "paste", { text });
    },
    onBadCall: () => {
      paste.wrong = "Too near for a flight";
    },
    failed: "The pasted route couldn't be opened.",
  });
  paste.isBusy = false;
  if (isThere) {
    Object.assign(paste, { text: "", read: null, wrong: "", isUsed: false });
    return;
  }
  app.draw();
  if (form && paste.wrong) {
    fieldOf(form).focus();
  }
}
